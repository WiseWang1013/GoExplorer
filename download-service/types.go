package main

import (
	"context"
	"sync"
	"sync/atomic"
	"time"
)

// DownloadStatus 下载任务状态
type DownloadStatus string

const (
	StatusQueued      DownloadStatus = "queued"      // 队列中
	StatusDownloading DownloadStatus = "downloading" // 下载中
	StatusPaused      DownloadStatus = "paused"      // 已暂停
	StatusCompleted   DownloadStatus = "completed"   // 已完成
	StatusError       DownloadStatus = "error"       // 出错
	StatusCanceled    DownloadStatus = "canceled"    // 已取消
)

// Chunk 表示一个下载分段（Range 分块并行）
type Chunk struct {
	Index      int   `json:"index"`
	Start      int64 `json:"start"`      // 区间起始字节（含）
	End        int64 `json:"end"`        // 区间结束字节（含）
	Downloaded int64 `json:"downloaded"` // 该段已完成字节数
}

// DownloadView 对外暴露的下载任务视图（纯数据，用于 JSON 序列化，不含任何锁）
type DownloadView struct {
	ID          string         `json:"id"`
	URL         string         `json:"url"`
	Filename    string         `json:"filename"`
	SavePath    string         `json:"savePath"`
	TotalSize   int64          `json:"totalSize"`
	Downloaded  int64          `json:"downloaded"`
	Speed       int64          `json:"speed"` // 字节/秒
	Status      DownloadStatus `json:"status"`
	Connections int            `json:"connections"`
	Chunks      []Chunk        `json:"chunks,omitempty"`
	Error       string         `json:"error,omitempty"`
	CreatedAt   time.Time      `json:"createdAt"`
	CompletedAt *time.Time     `json:"completedAt,omitempty"`
	IsTorrent   bool           `json:"isTorrent,omitempty"`
}

// HistoryEntry 下载历史记录（持久化到 .goexplorer/history.json，可在下载记录里删除）
type HistoryEntry struct {
	ID          string         `json:"id"`
	URL         string         `json:"url"`
	Filename    string         `json:"filename"`
	SavePath    string         `json:"savePath"`
	TotalSize   int64          `json:"totalSize"`
	Status      DownloadStatus `json:"status"`
	Error       string         `json:"error,omitempty"`
	CreatedAt   time.Time      `json:"createdAt"`
	CompletedAt time.Time      `json:"completedAt"`
	IsTorrent   bool           `json:"isTorrent,omitempty"`
}

// Download 内部任务结构（含锁与运行时字段，永不直接序列化）
type Download struct {
	ID          string
	URL         string
	Filename    string
	SavePath    string
	TotalSize   int64
	Speed       int64
	Status      DownloadStatus
	Connections int
	Chunks      []Chunk
	Error       string
	CreatedAt   time.Time
	CompletedAt *time.Time

	mu            sync.Mutex
	ctx           context.Context
	cancel        context.CancelFunc
	chunkDone     []atomic.Int64 // 每段进度（原子计数，避免锁竞争）
	totalDone     atomic.Int64
	tmpPath       string
	metaPath      string
	supportsRange bool
	IsTorrent     bool   // 磁力（BitTorrent）任务
	torrentDir    string // BT 临时数据目录（<metaDir>/torrent-<id>）
}

// metaFile 断点续传元数据（落盘到 .goexplorer/<id>.json）
type metaFile struct {
	ID          string    `json:"id"`
	URL         string    `json:"url"`
	Filename    string    `json:"filename"`
	SavePath    string    `json:"savePath"`
	TotalSize   int64     `json:"totalSize"`
	Connections int       `json:"connections"`
	Chunks      []Chunk   `json:"chunks"`
	CreatedAt   time.Time `json:"createdAt"`
}

// Config 下载服务配置
type Config struct {
	DownloadDir    string `json:"downloadDir"`    // 下载目录
	MaxConnections int    `json:"maxConnections"` // 单任务最大连接数
	ChunkSizeMB    int    `json:"chunkSizeMB"`    // 每段最小尺寸（MB）
}

// DefaultConfig 默认配置
func DefaultConfig() Config {
	return Config{
		DownloadDir:    "downloads",
		MaxConnections: 8,
		ChunkSizeMB:    2,
	}
}

// Snapshot 生成对外视图（在锁内读取，返回纯数据，杜绝 copylock）
func (d *Download) Snapshot() DownloadView {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := DownloadView{
		ID: d.ID, URL: d.URL, Filename: d.Filename, SavePath: d.SavePath,
		TotalSize: d.TotalSize, Downloaded: d.totalDone.Load(), Speed: d.Speed,
		Status: d.Status, Connections: d.Connections, Error: d.Error,
		CreatedAt: d.CreatedAt, CompletedAt: d.CompletedAt, IsTorrent: d.IsTorrent,
	}
	out.Chunks = make([]Chunk, len(d.Chunks))
	copy(out.Chunks, d.Chunks)
	for i := range out.Chunks {
		out.Chunks[i].Downloaded = d.chunkDone[i].Load()
	}
	return out
}
