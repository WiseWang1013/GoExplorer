package main

import (
	"bytes"
	"crypto/sha256"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func newTestManager(t *testing.T) *Manager {
	t.Helper()
	m, err := NewManager(Config{DownloadDir: t.TempDir(), MaxConnections: 4, ChunkSizeMB: 2})
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return m
}

// waitTask 轮询任务直到结束；期间只要出现“已下载大于总大小”立即失败。
func waitTask(t *testing.T, m *Manager, id string, timeout time.Duration) DownloadView {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if v, ok := m.Get(id); ok {
			if v.TotalSize > 0 && v.Downloaded > v.TotalSize {
				t.Fatalf("下载进度越界: %d / %d", v.Downloaded, v.TotalSize)
			}
			for _, c := range v.Chunks {
				if c.End >= c.Start && c.Downloaded > c.End-c.Start+1 {
					t.Fatalf("分段 %d 进度越界: %d > %d", c.Index, c.Downloaded, c.End-c.Start+1)
				}
			}
			if v.Status == StatusCompleted || v.Status == StatusError || v.Status == StatusCanceled {
				return v
			}
		} else {
			for _, h := range m.History() {
				if h.ID == id {
					return DownloadView{ID: h.ID, Filename: h.Filename, SavePath: h.SavePath, TotalSize: h.TotalSize, Status: h.Status, Error: h.Error}
				}
			}
			t.Fatalf("任务 %s 已消失但历史里也没有记录", id)
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("等待任务 %s 超时", id)
	return DownloadView{}
}

func makePayload(n int) []byte {
	p := make([]byte, n)
	for i := range p {
		p[i] = byte(i*31 + i>>8 + i>>16)
	}
	return p
}

// 多连接分块下载：首段也必须带 Range，否则服务器返回 200 全量，已下载字节会超过文件大小。
func TestDownloadMultiChunkExactProgress(t *testing.T) {
	payload := makePayload(12 * 1024 * 1024) // 12MB → 4 段 × 3MB
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.ServeContent(w, r, "big.bin", time.Unix(0, 0), bytes.NewReader(payload))
	}))
	defer srv.Close()

	m := newTestManager(t)
	job, err := m.Create(srv.URL+"/big.bin", "big.bin", 4, "")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if len(job.Chunks) != 4 {
		t.Fatalf("应切成 4 段，实际 %d 段", len(job.Chunks))
	}
	v := waitTask(t, m, job.ID, 20*time.Second)
	if v.Status != StatusCompleted {
		t.Fatalf("任务未完成: status=%s err=%s", v.Status, v.Error)
	}
	got, err := os.ReadFile(filepath.Join(m.cfg.DownloadDir, "big.bin"))
	if err != nil {
		t.Fatalf("读取下载文件失败: %v", err)
	}
	if sha256.Sum256(got) != sha256.Sum256(payload) {
		t.Fatalf("文件内容与源不一致（长度 %d / %d）", len(got), len(payload))
	}
}

// 服务器不支持 Range（总是返回 200 全量）：单连接下载也要正确截断到文件大小。
func TestDownloadNoRangeSupport(t *testing.T) {
	payload := makePayload(3*1024*1024 + 123)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Accept-Ranges", "none")
		w.Header().Set("Content-Length", strconv.Itoa(len(payload)))
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write(payload)
		}
	}))
	defer srv.Close()

	m := newTestManager(t)
	job, err := m.Create(srv.URL+"/plain.bin", "plain.bin", 4, "")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if len(job.Chunks) != 1 {
		t.Fatalf("不支持 Range 时应为单段，实际 %d 段", len(job.Chunks))
	}
	v := waitTask(t, m, job.ID, 20*time.Second)
	if v.Status != StatusCompleted {
		t.Fatalf("任务未完成: status=%s err=%s", v.Status, v.Error)
	}
	got, err := os.ReadFile(filepath.Join(m.cfg.DownloadDir, "plain.bin"))
	if err != nil {
		t.Fatalf("读取下载文件失败: %v", err)
	}
	if sha256.Sum256(got) != sha256.Sum256(payload) {
		t.Fatalf("文件内容与源不一致（长度 %d / %d）", len(got), len(payload))
	}
}

// 断点元数据校验：旧版首段越界留下的脏数据必须被识别并清理。
func TestValidMetaRejectsCorrupt(t *testing.T) {
	good := &metaFile{TotalSize: 100, Chunks: []Chunk{
		{Index: 0, Start: 0, End: 49, Downloaded: 50},
		{Index: 1, Start: 50, End: 99, Downloaded: 0},
	}}
	if !validMeta(good, 100) {
		t.Fatal("正常断点应判为有效")
	}

	chunkOver := &metaFile{TotalSize: 100, Chunks: []Chunk{
		{Index: 0, Start: 0, End: 49, Downloaded: 80},
		{Index: 1, Start: 50, End: 99, Downloaded: 0},
	}}
	if validMeta(chunkOver, 100) {
		t.Fatal("分段进度超过段长应判为无效")
	}

	partOver := &metaFile{TotalSize: 100, Chunks: []Chunk{
		{Index: 0, Start: 0, End: 49, Downloaded: 50},
		{Index: 1, Start: 50, End: 99, Downloaded: 50},
	}}
	if validMeta(partOver, 120) {
		t.Fatal("临时文件大于目标文件应判为无效")
	}
	if !validMeta(partOver, 100) {
		t.Fatal("已下满但临时文件大小正常的断点应判为有效")
	}

	unknown := &metaFile{TotalSize: -1, Chunks: []Chunk{{Index: 0, Start: 0, End: -1, Downloaded: 1024}}}
	if !validMeta(unknown, 1024) {
		t.Fatal("未知总大小的断点应判为有效")
	}
}
