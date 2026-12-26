package main

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/anacrolix/torrent"
)

// ---------- 磁力链接（BitTorrent / magnet:）支持 ----------

func isMagnet(raw string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(raw)), "magnet:")
}

// magnetDisplayName 取磁力链接里的 dn（显示名称）参数，作为元数据获取前的临时文件名
func magnetDisplayName(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	if dn := strings.TrimSpace(u.Query().Get("dn")); dn != "" {
		return dn
	}
	return ""
}

// validateMagnet 校验 magnet 链接至少包含一个 info hash（urn:btih: 或 urn:btmh:）
func validateMagnet(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || !strings.EqualFold(u.Scheme, "magnet") {
		return fmt.Errorf("无效的磁力链接")
	}
	ok := false
	for _, xt := range u.Query()["xt"] {
		low := strings.ToLower(strings.TrimSpace(xt))
		for _, p := range []string{"urn:btih:", "urn:btmh:"} {
			if !strings.HasPrefix(low, p) {
				continue
			}
			v := low[len(p):]
			if p == "urn:btih:" {
				hex40 := len(v) == 40 && regexp.MustCompile(`^[0-9a-f]{40}$`).MatchString(v)
				b32 := len(v) == 32 && regexp.MustCompile(`^[a-z2-7]{32}$`).MatchString(v)
				if hex40 || b32 {
					ok = true
				}
			} else if len(v) >= 32 {
				ok = true
			}
		}
		if ok {
			break
		}
	}
	if !ok {
		return fmt.Errorf("磁力链接缺少有效的种子指纹（xt=urn:btih:40位十六进制或32位Base32）")
	}
	return nil
}

func randomPort() int {
	b := make([]byte, 2)
	_, _ = rand.Read(b)
	return 20000 + int(binary.BigEndian.Uint16(b))%30000
}

// CreateTorrent 新建磁力下载任务：立即返回，后台解析种子元数据并下载
func (m *Manager) CreateTorrent(rawURL, filename, saveDir string) (*Download, error) {
	raw := strings.TrimSpace(rawURL)
	if err := validateMagnet(raw); err != nil {
		return nil, err
	}
	if strings.TrimSpace(filename) == "" {
		filename = magnetDisplayName(raw)
	}
	if strings.TrimSpace(filename) == "" {
		filename = "磁力下载"
	}
	filename = sanitizeFilename(filename)
	dir, err := m.resolveDir(saveDir)
	if err != nil {
		return nil, fmt.Errorf("无法创建保存目录: %w", err)
	}
	id := newID()
	ctx, cancel := context.WithCancel(context.Background())
	d := &Download{
		ID: id, URL: raw, Filename: filename,
		SavePath:   filepath.Join(dir, filename),
		Status:     StatusQueued,
		Connections: m.cfg.MaxConnections,
		CreatedAt:  time.Now(),
		ctx:        ctx, cancel: cancel,
		IsTorrent:  true,
		torrentDir: filepath.Join(m.metaDir, "torrent-"+id),
		metaPath:   filepath.Join(m.metaDir, id+".json"),
	}
	if err := os.MkdirAll(d.torrentDir, 0755); err != nil {
		return nil, fmt.Errorf("无法创建临时目录: %w", err)
	}
	m.mu.Lock()
	m.downloads[id] = d
	m.mu.Unlock()
	log.Printf("[磁力任务] %s %s", id, filename)
	go m.runTorrent(d, dir)
	return d, nil
}

// runTorrent 磁力任务调度：解析元数据 → 下载 → 落盘到下载目录，并维护状态与历史
func (m *Manager) runTorrent(d *Download, dir string) {
	d.mu.Lock()
	if d.Status == StatusQueued {
		d.Status = StatusDownloading
	}
	d.mu.Unlock()

	stopStats := make(chan struct{})
	go m.torrentStatsLoop(d, stopStats)

	err := m.torrentDownload(d, dir)
	close(stopStats)

	if err != nil {
		if d.ctx.Err() != nil || err == context.Canceled || strings.Contains(err.Error(), "canceled") {
			return // 已暂停或已取消，状态由 Pause / Cancel 设置
		}
		m.failTorrent(d, err)
		return
	}

	_ = os.RemoveAll(d.torrentDir)
	_ = os.Remove(d.metaPath)
	d.mu.Lock()
	d.Status = StatusCompleted
	now := time.Now()
	d.CompletedAt = &now
	d.Speed = 0
	d.mu.Unlock()
	m.recordHistory(d, StatusCompleted, "")
	log.Printf("[磁力完成] %s → %s", d.Filename, d.SavePath)
}

// failTorrent 标记磁力任务失败并写入下载记录
func (m *Manager) failTorrent(d *Download, err error) {
	_ = os.RemoveAll(d.torrentDir)
	_ = os.Remove(d.metaPath)
	d.mu.Lock()
	d.Status = StatusError
	d.Error = err.Error()
	d.Speed = 0
	d.mu.Unlock()
	m.recordHistory(d, StatusError, err.Error())
	log.Printf("[磁力失败] %s: %v", d.Filename, err)
}

// torrentStatsLoop 每 500ms 按已完成字节差计算下载速度
func (m *Manager) torrentStatsLoop(d *Download, stop <-chan struct{}) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	last := d.totalDone.Load()
	for {
		select {
		case <-stop:
			d.mu.Lock()
			d.Speed = 0
			d.mu.Unlock()
			return
		case <-d.ctx.Done():
			return
		case <-ticker.C:
			cur := d.totalDone.Load()
			speed := (cur - last) * 2
			if speed < 0 {
				speed = 0
			}
			last = cur
			d.mu.Lock()
			d.Speed = speed
			d.mu.Unlock()
		}
	}
}

// torrentDownload 实际的 BT 下载流程（支持暂停后恢复：重新加入磁力会校验已落盘的旧分片）
func (m *Manager) torrentDownload(d *Download, dir string) error {
	ctx := d.ctx
	cfg := torrent.NewDefaultClientConfig()
	cfg.DataDir = d.torrentDir
	cfg.NoUpload = true          // 不做种，仅下载
	cfg.Seed = false
	cfg.DisableIPv6 = true       // 不少家用网络 IPv6 不通，禁用可加快连接
	cfg.NoDefaultPortForwarding = true
	cfg.ListenPort = randomPort()

	cl, err := torrent.NewClient(cfg)
	if err != nil {
		return fmt.Errorf("初始化磁力客户端失败: %w", err)
	}
	defer cl.Close()

	t, err := cl.AddMagnet(d.URL)
	if err != nil {
		return fmt.Errorf("磁力链接无效: %w", err)
	}

	// 1) 等待种子元数据（DHT / Tracker / 磁力缓存）
	select {
	case <-t.GotInfo():
	case <-ctx.Done():
		t.Drop()
		return context.Canceled
	case <-time.After(120 * time.Second):
		t.Drop()
		return fmt.Errorf("获取种子信息超时（未找到可用节点，请检查网络或稍后重试）")
	}

	info := t.Info()
	if info == nil {
		t.Drop()
		return fmt.Errorf("种子信息无效")
	}
	name := sanitizeFilename(t.Name())
	if name == "" || name == "." {
		name = d.Filename
	}
	total := t.Length()
	savePath := uniquePath(dir, name)

	d.mu.Lock()
	d.Filename = filepath.Base(savePath)
	d.SavePath = savePath
	d.TotalSize = total
	d.mu.Unlock()

	// 2) 下载全部分片
	t.DownloadAll()
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			t.Drop()
			return context.Canceled
		case <-ticker.C:
			done := t.BytesCompleted()
			d.totalDone.Store(done)
			if total > 0 && done >= total {
				goto finished
			}
		}
	}

finished:
	// 3) 把临时目录中的文件移动到下载目录
	if err := m.moveTorrentFiles(d, t, dir); err != nil {
		return err
	}
	d.totalDone.Store(d.TotalSize)
	return nil
}

// moveTorrentFiles 把 BT 临时目录里的单文件或文件夹移动到最终保存路径
func (m *Manager) moveTorrentFiles(d *Download, t *torrent.Torrent, dir string) error {
	src := filepath.Join(d.torrentDir, t.Name())
	if _, err := os.Stat(src); err != nil {
		// 有些情况（单文件 / 名称被规范化）临时目录下只有一个顶层条目
		entries, rerr := os.ReadDir(d.torrentDir)
		if rerr != nil || len(entries) == 0 {
			return fmt.Errorf("下载数据缺失，无法保存文件")
		}
		src = filepath.Join(d.torrentDir, entries[0].Name())
	}
	d.mu.Lock()
	dest := d.SavePath
	d.mu.Unlock()
	if dest == "" {
		dest = uniquePath(dir, filepath.Base(src))
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0755); err != nil {
		return fmt.Errorf("创建保存目录失败: %w", err)
	}
	if err := os.Rename(src, dest); err != nil {
		return fmt.Errorf("保存文件失败: %w", err)
	}
	return nil
}
