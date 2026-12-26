package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
)

var manager *Manager

func main() {
	cfg := DefaultConfig()
	// 允许通过环境变量覆盖（Electron 主进程启动时注入）
	if dir := os.Getenv("GOEXPLORER_DOWNLOAD_DIR"); dir != "" {
		cfg.DownloadDir = dir
	}
	if n, err := strconv.Atoi(os.Getenv("GOEXPLORER_CONNECTIONS")); err == nil && n > 0 {
		cfg.MaxConnections = n
	}
	port := os.Getenv("GOEXPLORER_PORT")
	if port == "" {
		port = "18765"
	}

	var err error
	manager, err = NewManager(cfg)
	if err != nil {
		log.Fatalf("初始化下载服务失败: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", handleHealth)
	mux.HandleFunc("GET /api/config", handleGetConfig)
	mux.HandleFunc("PUT /api/config", handlePutConfig)
	mux.HandleFunc("GET /api/downloads", handleList)
	mux.HandleFunc("POST /api/downloads", handleCreate)
	mux.HandleFunc("POST /api/downloads/inline", handleCreateInline)
	mux.HandleFunc("GET /api/downloads/{id}", handleGet)
	mux.HandleFunc("POST /api/downloads/{id}/pause", handlePause)
	mux.HandleFunc("POST /api/downloads/{id}/resume", handleResume)
	mux.HandleFunc("DELETE /api/downloads/{id}", handleCancel)
	mux.HandleFunc("POST /api/downloads/{id}/open", handleOpen)
	mux.HandleFunc("GET /api/history", handleHistory)
	mux.HandleFunc("DELETE /api/history", handleClearHistory)
	mux.HandleFunc("DELETE /api/history/{id}", handleRemoveHistory)

	handler := withCORS(mux)
	addr := "127.0.0.1:" + port
	log.Printf("Go Explorer 下载服务已启动: http://%s", addr)
	log.Printf("下载目录: %s", manager.Config().DownloadDir)
	if err := http.ListenAndServe(addr, handler); err != nil {
		log.Fatalf("服务异常退出: %v", err)
	}
}

// withCORS 允许本地 Electron 页面跨域访问 API
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, code int, v interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "goexplorer-download"})
}

func handleGetConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, manager.Config())
}

func handlePutConfig(w http.ResponseWriter, r *http.Request) {
	var cfg Config
	if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
		writeError(w, http.StatusBadRequest, "参数格式错误")
		return
	}
	if err := manager.SetConfig(cfg); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, manager.Config())
}

func handleList(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, manager.List())
}

func handleGet(w http.ResponseWriter, r *http.Request) {
	d, ok := manager.Get(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "任务不存在")
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func handleCreate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL         string `json:"url"`
		Filename    string `json:"filename"`
		Connections int    `json:"connections"`
		SaveDir     string `json:"saveDir"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "参数格式错误")
		return
	}
	var d *Download
	var err error
	if isMagnet(req.URL) {
		// 磁力链接走 BitTorrent 下载分支
		d, err = manager.CreateTorrent(req.URL, req.Filename, req.SaveDir)
	} else {
		d, err = manager.Create(req.URL, req.Filename, req.Connections, req.SaveDir)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, d.Snapshot())
}

// handleCreateInline 保存 data:/blob: 等内存数据（图片另存为等场景），统一进入下载列表
func handleCreateInline(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL        string `json:"url"`
		Filename   string `json:"filename"`
		DataBase64 string `json:"dataBase64"`
		SaveDir    string `json:"saveDir"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "参数格式错误")
		return
	}
	d, err := manager.CreateInline(req.URL, req.Filename, req.DataBase64, req.SaveDir)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, d.Snapshot())
}

func handlePause(w http.ResponseWriter, r *http.Request) {
	if err := manager.Pause(r.PathValue("id")); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handleResume(w http.ResponseWriter, r *http.Request) {
	if err := manager.Resume(r.PathValue("id")); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handleCancel(w http.ResponseWriter, r *http.Request) {
	if err := manager.Cancel(r.PathValue("id")); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// handleOpen 在系统文件管理器中打开文件所在目录
func handleOpen(w http.ResponseWriter, r *http.Request) {
	d, ok := manager.Get(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "任务不存在")
		return
	}
	dir := filepath.Dir(d.SavePath)
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer", dir)
	case "darwin":
		cmd = exec.Command("open", dir)
	default:
		cmd = exec.Command("xdg-open", dir)
	}
	if err := cmd.Start(); err != nil {
		writeError(w, http.StatusInternalServerError, fmt.Sprintf("打开目录失败: %v", err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// ---------- 下载历史记录 ----------

func handleHistory(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, manager.History())
}

func handleRemoveHistory(w http.ResponseWriter, r *http.Request) {
	if !manager.RemoveHistory(r.PathValue("id")) {
		writeError(w, http.StatusNotFound, "记录不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// handleClearHistory 清空历史；带 before=<unixMilli> 时只删除该时间之前的记录
func handleClearHistory(w http.ResponseWriter, r *http.Request) {
	var cutoff int64
	if v := r.URL.Query().Get("before"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			cutoff = n
		}
	}
	n := manager.ClearHistory(cutoff)
	writeJSON(w, http.StatusOK, map[string]interface{}{"status": "ok", "removed": n})
}
