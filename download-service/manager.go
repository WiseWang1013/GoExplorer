package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Manager 管理所有下载任务
type Manager struct {
	mu          sync.RWMutex
	downloads   map[string]*Download
	history     []HistoryEntry
	historyPath string
	cfg         Config
	metaDir     string
	client      *http.Client
}

// NewManager 创建下载管理器，并加载历史（断点续传）任务
func NewManager(cfg Config) (*Manager, error) {
	abs, err := filepath.Abs(cfg.DownloadDir)
	if err != nil {
		return nil, err
	}
	cfg.DownloadDir = abs
	if err := os.MkdirAll(abs, 0755); err != nil {
		return nil, err
	}
	metaDir := filepath.Join(abs, ".goexplorer")
	if err := os.MkdirAll(metaDir, 0755); err != nil {
		return nil, err
	}

	m := &Manager{
		downloads:   make(map[string]*Download),
		historyPath: filepath.Join(metaDir, "history.json"),
		cfg:         cfg,
		metaDir:     metaDir,
		client: &http.Client{
			Transport: &http.Transport{
				MaxIdleConnsPerHost: 32,
				IdleConnTimeout:     90 * time.Second,
			},
		},
	}
	m.loadHistory()
	m.loadDownloadHistory()
	return m, nil
}

// ---------- 下载记录（历史） ----------

func (m *Manager) loadDownloadHistory() {
	data, err := os.ReadFile(m.historyPath)
	if err != nil {
		return
	}
	var list []HistoryEntry
	if json.Unmarshal(data, &list) == nil {
		m.history = list
	}
}

func (m *Manager) persistHistoryLocked() {
	data, err := json.Marshal(m.history)
	if err != nil {
		return
	}
	tmp := m.historyPath + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err == nil {
		_ = os.Rename(tmp, m.historyPath)
	}
}

// recordHistory 写入/更新一条下载记录（同一任务 ID 覆盖），落盘持久化
func (m *Manager) recordHistory(d *Download, status DownloadStatus, errMsg string) {
	d.mu.Lock()
	entry := HistoryEntry{
		ID: d.ID, URL: d.URL, Filename: d.Filename, SavePath: d.SavePath,
		TotalSize: d.TotalSize, Status: status, Error: errMsg, CreatedAt: d.CreatedAt,
		IsTorrent: d.IsTorrent,
	}
	if d.CompletedAt != nil {
		entry.CompletedAt = *d.CompletedAt
	} else {
		entry.CompletedAt = time.Now()
	}
	d.mu.Unlock()

	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.history {
		if m.history[i].ID == entry.ID {
			m.history = append(m.history[:i], m.history[i+1:]...)
			break
		}
	}
	m.history = append([]HistoryEntry{entry}, m.history...)
	if len(m.history) > 1000 {
		m.history = m.history[:1000]
	}
	m.persistHistoryLocked()
}

// History 返回下载记录（新的在前）
func (m *Manager) History() []HistoryEntry {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]HistoryEntry, len(m.history))
	copy(out, m.history)
	sort.SliceStable(out, func(i, j int) bool { return out[i].CompletedAt.After(out[j].CompletedAt) })
	return out
}

// RemoveHistory 删除单条下载记录
func (m *Manager) RemoveHistory(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.history {
		if m.history[i].ID == id {
			m.history = append(m.history[:i], m.history[i+1:]...)
			m.persistHistoryLocked()
			return true
		}
	}
	return false
}

// ClearHistory 清空下载记录；cutoff>0 时只删除 cutoff 之前的记录
func (m *Manager) ClearHistory(cutoffMs int64) int {
	m.mu.Lock()
	defer m.mu.Unlock()
	if cutoffMs <= 0 {
		n := len(m.history)
		m.history = nil
		m.persistHistoryLocked()
		return n
	}
	kept := make([]HistoryEntry, 0, len(m.history))
	for _, e := range m.history {
		if e.CompletedAt.UnixMilli() > cutoffMs {
			kept = append(kept, e)
		}
	}
	n := len(m.history) - len(kept)
	m.history = kept
	if n > 0 {
		m.persistHistoryLocked()
	}
	return n
}

// loadHistory 从磁盘恢复未完成的下载（暂停状态），等待用户手动恢复
func (m *Manager) loadHistory() {
	entries, err := os.ReadDir(m.metaDir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(m.metaDir, e.Name()))
		if err != nil {
			continue
		}
		var meta metaFile
		if json.Unmarshal(data, &meta) != nil {
			continue
		}
		tmpPath := meta.SavePath + ".part"
		fi, err := os.Stat(tmpPath)
		if err != nil {
			continue // 临时文件不存在，丢弃该元数据
		}
		// 校验断点是否自洽：分段进度超过段长、总进度超过文件大小或临时文件比目标文件还大，
		// 说明是被写坏的断点（旧版首段越界 bug 会留下这类脏数据），直接清理，不再续传。
		if !validMeta(&meta, fi.Size()) {
			_ = os.Remove(filepath.Join(m.metaDir, e.Name()))
			_ = os.Remove(tmpPath)
			continue
		}
		ctx, cancel := context.WithCancel(context.Background())
		d := &Download{
			ID: meta.ID, URL: meta.URL, Filename: meta.Filename,
			SavePath: meta.SavePath, TotalSize: meta.TotalSize,
			Connections: meta.Connections, Chunks: meta.Chunks,
			CreatedAt: meta.CreatedAt, Status: StatusPaused,
			ctx: ctx, cancel: cancel, tmpPath: tmpPath,
			metaPath: filepath.Join(m.metaDir, e.Name()), supportsRange: true,
		}
		d.chunkDone = make([]atomic.Int64, len(meta.Chunks))
		for i, c := range meta.Chunks {
			d.chunkDone[i].Store(c.Downloaded)
			d.totalDone.Add(c.Downloaded)
		}
		m.downloads[meta.ID] = d
	}
	log.Printf("[历史任务] 恢复 %d 个可续传任务", len(m.downloads))
}

// validMeta 判断断点元数据是否自洽：分段进度不超过段长，总进度不超过文件大小，
// 临时文件不超过目标大小，且分块覆盖 [0, TotalSize-1]。
func validMeta(meta *metaFile, partSize int64) bool {
	if len(meta.Chunks) == 0 {
		return false
	}
	var sum int64
	for _, c := range meta.Chunks {
		if c.Start < 0 || c.Downloaded < 0 {
			return false
		}
		if c.End >= c.Start {
			if c.Downloaded > c.End-c.Start+1 {
				return false
			}
		} else if c.End >= 0 {
			return false // End<Start 且不属于“未知总大小”（End=-1）
		}
		sum += c.Downloaded
	}
	if meta.TotalSize > 0 {
		last := meta.Chunks[len(meta.Chunks)-1]
		if last.End != meta.TotalSize-1 || sum > meta.TotalSize || partSize > meta.TotalSize {
			return false
		}
	}
	return true
}

// newID 生成随机任务 ID
func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// illegalChars Windows 文件名非法字符
var illegalChars = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]`)

func sanitizeFilename(name string) string {
	name = strings.TrimSpace(name)
	name = illegalChars.ReplaceAllString(name, "_")
	name = strings.Trim(name, ". ")
	if name == "" {
		name = "download"
	}
	if len(name) > 180 {
		name = name[:180]
	}
	return name
}

// filenameFromResponse 依次从 Content-Disposition / URL 路径推断文件名
func filenameFromResponse(resp *http.Response, u *url.URL) string {
	cd := resp.Header.Get("Content-Disposition")
	if cd != "" {
		if _, params, err := mime.ParseMediaType(cd); err == nil {
			if name := params["filename*"]; name != "" {
				lower := strings.ToLower(name)
				if strings.HasPrefix(lower, "utf-8''") {
					if decoded, err := url.PathUnescape(name[7:]); err == nil {
						return decoded
					}
				}
			}
			if name := params["filename"]; name != "" {
				return name
			}
		}
	}
	base := filepath.Base(u.Path)
	if base == "" || base == "." || base == "/" {
		return "download"
	}
	if decoded, err := url.QueryUnescape(base); err == nil {
		return decoded
	}
	return base
}

// uniquePath 避免覆盖已有文件
func uniquePath(dir, name string) string {
	path := filepath.Join(dir, name)
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return path
	}
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 1; i < 1000; i++ {
		path = filepath.Join(dir, fmt.Sprintf("%s(%d)%s", base, i, ext))
		if _, err := os.Stat(path); os.IsNotExist(err) {
			return path
		}
	}
	return filepath.Join(dir, fmt.Sprintf("%s-%d%s", base, time.Now().UnixNano(), ext))
}

// buildChunks 根据文件大小和连接数切分 Range 分段
func buildChunks(total int64, connections int, chunkSizeMB int64, supportsRange bool) []Chunk {
	minChunk := chunkSizeMB * 1024 * 1024
	if !supportsRange || total <= 0 || total <= minChunk {
		return []Chunk{{Index: 0, Start: 0, End: total - 1}}
	}
	n := int(total / minChunk)
	if n > connections {
		n = connections
	}
	if n < 1 {
		n = 1
	}
	size := total / int64(n)
	chunks := make([]Chunk, n)
	for i := 0; i < n; i++ {
		chunks[i] = Chunk{Index: i, Start: int64(i) * size, End: int64(i+1)*size - 1}
	}
	chunks[n-1].End = total - 1
	return chunks
}

// resolveDir 解析本次任务的目标保存目录（留空则用默认下载目录）
func (m *Manager) resolveDir(saveDir string) (string, error) {
	if strings.TrimSpace(saveDir) == "" {
		return m.cfg.DownloadDir, nil
	}
	abs, err := filepath.Abs(saveDir)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0755); err != nil {
		return "", err
	}
	return abs, nil
}

// Create 新建下载任务（saveDir 非空时保存到指定目录）
func (m *Manager) Create(rawURL, filename string, connections int, saveDir string) (*Download, error) {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Scheme == "" {
		return nil, fmt.Errorf("无效的 URL")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, fmt.Errorf("仅支持 http/https 协议")
	}
	if connections < 1 {
		connections = m.cfg.MaxConnections
	}
	if connections > 32 {
		connections = 32
	}

	// HEAD 探测文件大小与 Range 支持
	req, _ := http.NewRequest("HEAD", rawURL, nil)
	req.Header.Set("User-Agent", "GoExplorer/0.1")
	resp, err := m.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("无法连接服务器: %w", err)
	}
	total := resp.ContentLength
	acceptRanges := strings.Contains(strings.ToLower(resp.Header.Get("Accept-Ranges")), "bytes")
	if filename == "" {
		filename = filenameFromResponse(resp, parsed)
	}
	resp.Body.Close()
	filename = sanitizeFilename(filename)
	dir, err := m.resolveDir(saveDir)
	if err != nil {
		return nil, fmt.Errorf("无法创建保存目录: %w", err)
	}

	savePath := uniquePath(dir, filename)
	tmpPath := savePath + ".part"
	chunks := buildChunks(total, connections, int64(m.cfg.ChunkSizeMB), acceptRanges)
	id := newID()
	ctx, cancel := context.WithCancel(context.Background())

	d := &Download{
		ID: id, URL: rawURL, Filename: filepath.Base(savePath), SavePath: savePath,
		TotalSize: total, Status: StatusQueued, Connections: len(chunks), Chunks: chunks,
		CreatedAt: time.Now(), ctx: ctx, cancel: cancel,
		chunkDone: make([]atomic.Int64, len(chunks)), tmpPath: tmpPath,
		metaPath: filepath.Join(m.metaDir, id+".json"), supportsRange: acceptRanges,
	}
	m.mu.Lock()
	m.downloads[id] = d
	m.mu.Unlock()
	m.saveMeta(d)
	go m.run(d)
	return d, nil
}

// CreateInline 保存一段内存中的二进制数据（data:/blob: 图片等），直接记为已完成任务，
// 让这类来源也能出现在浏览器的下载面板里，而不是退回系统“另存为”对话框。
func (m *Manager) CreateInline(rawURL, filename, dataBase64, saveDir string) (*Download, error) {
	payload := strings.TrimSpace(dataBase64)
	if i := strings.Index(payload, ","); i >= 0 {
		payload = payload[i+1:]
	}
	data, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		data, err = base64.RawStdEncoding.DecodeString(payload)
	}
	if err != nil {
		return nil, fmt.Errorf("内联数据解码失败")
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("内联数据为空")
	}
	filename = sanitizeFilename(filename)
	if filename == "" || filename == "download" {
		filename = fmt.Sprintf("image-%d", time.Now().UnixMilli())
	}
	dir, err := m.resolveDir(saveDir)
	if err != nil {
		return nil, fmt.Errorf("无法创建保存目录: %v", err)
	}
	savePath := uniquePath(dir, filename)
	if err := os.WriteFile(savePath, data, 0644); err != nil {
		return nil, fmt.Errorf("写入文件失败: %v", err)
	}
	displayURL := rawURL
	if len(displayURL) > 120 {
		displayURL = displayURL[:120]
	}
	id := newID()
	now := time.Now()
	d := &Download{
		ID: id, URL: displayURL, Filename: filepath.Base(savePath), SavePath: savePath,
		TotalSize: int64(len(data)), Status: StatusCompleted, Connections: 1,
		Chunks:    []Chunk{{Index: 0, Start: 0, End: int64(len(data)) - 1}},
		CreatedAt: now, CompletedAt: &now,
	}
	d.chunkDone = make([]atomic.Int64, 1)
	d.chunkDone[0].Store(int64(len(data)))
	d.totalDone.Store(int64(len(data)))
	m.recordHistory(d, StatusCompleted, "")
	log.Printf("[内联保存] %s (%d 字节)", d.Filename, len(data))
	return d, nil
}

// detach 把已经结束的任务移出进行中列表（历史记录保留在 history.json）
func (m *Manager) detach(id string) {
	m.mu.Lock()
	delete(m.downloads, id)
	m.mu.Unlock()
}

// run 执行下载（分块并发 + 进度统计 + 完成后落地）；磁力任务转入 BT 下载流程
func (m *Manager) run(d *Download) {
	if d.IsTorrent {
		m.runTorrent(d, filepath.Dir(d.SavePath))
		return
	}
	f, err := os.OpenFile(d.tmpPath, os.O_CREATE|os.O_RDWR, 0644)
	if err != nil {
		m.fail(d, err)
		return
	}
	if d.TotalSize > 0 {
		if err := f.Truncate(d.TotalSize); err != nil {
			f.Close()
			m.fail(d, err)
			return
		}
	}

	d.mu.Lock()
	d.Status = StatusDownloading
	d.mu.Unlock()

	stopStats := make(chan struct{})
	go m.statsLoop(d, stopStats)

	var wg sync.WaitGroup
	errCh := make(chan error, len(d.Chunks))
	for _, c := range d.Chunks {
		wg.Add(1)
		go func(chunk Chunk) {
			defer wg.Done()
			if err := m.downloadChunk(d, f, chunk); err != nil {
				select {
				case errCh <- err:
				default:
				}
			}
		}(c)
	}
	wg.Wait()
	close(stopStats)
	f.Close()

	select {
	case err := <-errCh:
		if err == context.Canceled || strings.Contains(err.Error(), "canceled") {
			return
		}
		m.fail(d, err)
		return
	default:
	}

	// 校验每段是否真正完成（防止服务器提前关闭连接）
	for i, c := range d.Chunks {
		if d.chunkDone[i].Load() < c.End-c.Start+1 {
			m.fail(d, fmt.Errorf("分段 %d 未完成，请重试", i))
			return
		}
	}

	if err := os.Rename(d.tmpPath, d.SavePath); err != nil {
		m.fail(d, err)
		return
	}
	_ = os.Remove(d.metaPath)
	d.mu.Lock()
	d.Status = StatusCompleted
	now := time.Now()
	d.CompletedAt = &now
	d.Speed = 0
	d.mu.Unlock()
	m.recordHistory(d, StatusCompleted, "")
	m.detach(d.ID)
	log.Printf("[下载完成] %s", d.Filename)
}

// downloadChunk 下载单个分段，使用 WriteAt 并发写不同区间（无锁安全）
func (m *Manager) downloadChunk(d *Download, f *os.File, chunk Chunk) error {
	already := d.chunkDone[chunk.Index].Load()
	start := chunk.Start + already
	if start > chunk.End {
		return nil
	}
	// 本段还需接收的字节数；未知总大小（End<0）时填 -1 表示不限
	remaining := int64(-1)
	if chunk.End >= start {
		remaining = chunk.End - start + 1
	}

	req, err := http.NewRequestWithContext(d.ctx, http.MethodGet, d.URL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "GoExplorer/0.1")
	req.Header.Set("Accept-Encoding", "identity")
	// 只要分段区间有效就显式带上 Range（包括首段 0 起点）：否则服务器会返回 200 全量响应，
	// 首段会把整个文件都收进来，导致已下载字节远超文件大小、分段互相覆盖。
	if chunk.End >= 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, chunk.End))
	}

	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return fmt.Errorf("HTTP 状态码 %d", resp.StatusCode)
	}
	// 服务器忽略 Range 返回 200 时，跳过已下载部分（兼容断点续传与不支持 Range 的服务器）
	if resp.StatusCode == http.StatusOK && start > 0 {
		if _, err := io.CopyN(io.Discard, resp.Body, start); err != nil {
			return err
		}
	}

	// 硬性截断到本段结束位置：即使服务器返回了超出请求范围的数据（200 全量 / 206 越界），
	// 也只读取属于这段的字节，避免把后续分段覆盖掉或让进度计数超过文件总大小。
	var body io.Reader = resp.Body
	if remaining >= 0 {
		body = io.LimitReader(resp.Body, remaining)
	}

	buf := make([]byte, 128*1024)
	offset := start
	for {
		n, readErr := body.Read(buf)
		if n > 0 {
			if _, werr := f.WriteAt(buf[:n], offset); werr != nil {
				return werr
			}
			offset += int64(n)
			d.chunkDone[chunk.Index].Add(int64(n))
			d.totalDone.Add(int64(n))
		}
		if readErr != nil {
			if readErr == io.EOF {
				return nil
			}
			return readErr
		}
	}
}

// statsLoop 每 500ms 计算速度并持久化断点元数据
func (m *Manager) statsLoop(d *Download, stop <-chan struct{}) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	last := d.totalDone.Load()
	for {
		select {
		case <-stop:
			return
		case <-d.ctx.Done():
			return
		case <-ticker.C:
			cur := d.totalDone.Load()
			speed := (cur - last) * 2
			last = cur
			d.mu.Lock()
			d.Speed = speed
			d.mu.Unlock()
			m.saveMeta(d)
		}
	}
}

// saveMeta 落盘断点元数据
func (m *Manager) saveMeta(d *Download) {
	chunks := make([]Chunk, len(d.Chunks))
	copy(chunks, d.Chunks)
	for i := range chunks {
		chunks[i].Downloaded = d.chunkDone[i].Load()
	}
	meta := metaFile{
		ID: d.ID, URL: d.URL, Filename: d.Filename, SavePath: d.SavePath,
		TotalSize: d.TotalSize, Connections: len(d.Chunks), Chunks: chunks, CreatedAt: d.CreatedAt,
	}
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return
	}
	tmp := d.metaPath + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err == nil {
		_ = os.Rename(tmp, d.metaPath)
	}
}

func (m *Manager) fail(d *Download, err error) {
	d.mu.Lock()
	d.Status = StatusError
	d.Error = err.Error()
	d.Speed = 0
	d.mu.Unlock()
	// 失败任务进入下载记录供重试/删除，不再停留在进行中列表；同时清理半成品与断点元数据
	_ = os.Remove(d.tmpPath)
	_ = os.Remove(d.metaPath)
	m.recordHistory(d, StatusError, err.Error())
	m.detach(d.ID)
	log.Printf("[下载失败] %s: %v", d.Filename, err)
}

func (m *Manager) get(id string) *Download {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.downloads[id]
}

// Pause 暂停下载（保存断点）
func (m *Manager) Pause(id string) error {
	d := m.get(id)
	if d == nil {
		return fmt.Errorf("任务不存在")
	}
	d.mu.Lock()
	if d.Status != StatusDownloading && d.Status != StatusQueued {
		d.mu.Unlock()
		return fmt.Errorf("当前状态无法暂停")
	}
	d.Status = StatusPaused
	d.cancel()
	d.mu.Unlock()
	m.saveMeta(d)
	return nil
}

// Resume 从断点恢复下载
func (m *Manager) Resume(id string) error {
	d := m.get(id)
	if d == nil {
		return fmt.Errorf("任务不存在")
	}
	d.mu.Lock()
	if d.Status != StatusPaused && d.Status != StatusError {
		d.mu.Unlock()
		return fmt.Errorf("当前状态无法恢复")
	}
	d.ctx, d.cancel = context.WithCancel(context.Background())
	d.Status = StatusQueued
	d.Error = ""
	d.mu.Unlock()
	go m.run(d)
	return nil
}

// Cancel 取消并删除临时文件
func (m *Manager) Cancel(id string) error {
	d := m.get(id)
	if d == nil {
		return fmt.Errorf("任务不存在")
	}
	d.mu.Lock()
	d.Status = StatusCanceled
	d.cancel()
	d.mu.Unlock()
	_ = os.Remove(d.tmpPath)
	_ = os.Remove(d.metaPath)
	if d.IsTorrent && d.torrentDir != "" {
		_ = os.RemoveAll(d.torrentDir)
	}
	m.recordHistory(d, StatusCanceled, "")
	m.detach(id)
	return nil
}

// List 按创建时间倒序返回所有任务快照
func (m *Manager) List() []DownloadView {
	m.mu.RLock()
	ids := make([]string, 0, len(m.downloads))
	for id := range m.downloads {
		ids = append(ids, id)
	}
	m.mu.RUnlock()
	sort.Slice(ids, func(i, j int) bool {
		return m.downloads[ids[i]].CreatedAt.After(m.downloads[ids[j]].CreatedAt)
	})
	out := make([]DownloadView, 0, len(ids))
	for _, id := range ids {
		if d := m.get(id); d != nil {
			out = append(out, d.Snapshot())
		}
	}
	return out
}

// Get 返回单个任务快照
func (m *Manager) Get(id string) (DownloadView, bool) {
	d := m.get(id)
	if d == nil {
		return DownloadView{}, false
	}
	return d.Snapshot(), true
}

// Config 返回当前配置
func (m *Manager) Config() Config {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.cfg
}

// SetConfig 更新配置（下载目录变更需重启生效）
func (m *Manager) SetConfig(cfg Config) error {
	if cfg.MaxConnections < 1 || cfg.MaxConnections > 32 {
		return fmt.Errorf("连接数须在 1-32 之间")
	}
	if cfg.ChunkSizeMB < 1 || cfg.ChunkSizeMB > 128 {
		return fmt.Errorf("分块大小须在 1-128MB 之间")
	}
	dir, err := filepath.Abs(cfg.DownloadDir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	m.mu.Lock()
	m.cfg.DownloadDir = dir
	m.cfg.MaxConnections = cfg.MaxConnections
	m.cfg.ChunkSizeMB = cfg.ChunkSizeMB
	m.mu.Unlock()
	return nil
}
