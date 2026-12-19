/**
 * Go 下载服务的生命周期管理 + HTTP 客户端封装
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { getConfig } = require('./config');
const { VARIANT } = require('./variant');

// 打包版本按内核/架构区分端口，避免同时安装多个版本时复用错下载服务实例
function defaultPort() {
  if (VARIANT.version) {
    const base = VARIANT.kernel === 'firefox' ? 18775 : 18765;
    return base + (VARIANT.arch === 'ia32' ? 1 : 0);
  }
  return 18765;
}
const PORT = Number(process.env.GOEXPLORER_PORT) || defaultPort();
const BASE = `http://127.0.0.1:${PORT}`;

class DownloadService {
  constructor() {
    this.proc = null;
    this.base = BASE;
  }

  /** 启动 Go 服务（若已有实例在监听则复用） */
  async start() {
    const alive = await this.health();
    if (alive) {
      console.log('[下载服务] 复用已运行实例');
      return true;
    }
    const candidates = [];
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'bin', 'goexplorer-download.exe'));
    candidates.push(path.join(__dirname, '..', '..', 'bin', 'goexplorer-download.exe'));
    const exe = candidates.find((p) => fs.existsSync(p));
    if (!exe) {
      console.error('[下载服务] 未找到 bin/goexplorer-download.exe，请先运行 npm run build:go');
      return false;
    }
    const cfg = getConfig();
    this.proc = spawn(exe, [], {
      env: {
        ...process.env,
        GOEXPLORER_PORT: String(PORT),
        GOEXPLORER_DOWNLOAD_DIR: cfg.downloadDir,
        GOEXPLORER_CONNECTIONS: String(cfg.connections),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc.stdout.on('data', (d) => console.log('[Go]', d.toString().trim()));
    this.proc.stderr.on('data', (d) => console.warn('[Go ERR]', d.toString().trim()));

    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (await this.health()) {
        console.log('[下载服务] 启动成功');
        return true;
      }
      if (this.proc.exitCode !== null) break;
    }
    console.error('[下载服务] 启动超时');
    return false;
  }

  stop() {
    if (this.proc && this.proc.exitCode === null) {
      this.proc.kill();
      this.proc = null;
    }
  }

  async health() {
    try {
      const res = await fetch(`${this.base}/api/health`, { signal: AbortSignal.timeout(600) });
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  async api(pathname, options = {}) {
    const res = await fetch(`${this.base}${pathname}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  list() { return this.api('/api/downloads'); }
  get(id) { return this.api(`/api/downloads/${encodeURIComponent(id)}`); }
  create(payload) {
    return this.api('/api/downloads', { method: 'POST', body: JSON.stringify(payload) });
  }
  createInline(payload) {
    return this.api('/api/downloads/inline', { method: 'POST', body: JSON.stringify(payload) });
  }
  pause(id) { return this.api(`/api/downloads/${id}/pause`, { method: 'POST' }); }
  resume(id) { return this.api(`/api/downloads/${id}/resume`, { method: 'POST' }); }
  cancel(id) { return this.api(`/api/downloads/${id}`, { method: 'DELETE' }); }
  open(id) { return this.api(`/api/downloads/${id}/open`, { method: 'POST' }); }
  getConfig() { return this.api('/api/config'); }
  setConfig(cfg) {
    return this.api('/api/config', { method: 'PUT', body: JSON.stringify(cfg) });
  }
}

module.exports = { DownloadService, PORT };
