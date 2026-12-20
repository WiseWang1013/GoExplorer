/**
 * Go 下载服务的生命周期管理 + HTTP 客户端封装
 *
 * 多版本共存：打包版每个实例启动时独占一个空闲端口（优先 18765/18766/18775/18776，
 * 被占用则顺延），绝不复用其它安装实例的下载服务，避免多个版本之间互相干扰。
 */
const { spawn } = require('child_process');
const net = require('net');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { getConfig } = require('./config');
const { VARIANT } = require('./variant');

// 打包版本按架构区分首选端口（仅作首选，实际端口会探测空闲）
function defaultPort() {
  if (VARIANT.version) {
    return 18765 + (VARIANT.arch === 'ia32' ? 1 : 0);
  }
  return 18765;
}
const PREFERRED_PORT = Number(process.env.GOEXPLORER_PORT) || defaultPort();
let PORT = PREFERRED_PORT;

function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    const done = (ok) => { try { srv.close(() => resolve(ok)); } catch (_) { resolve(ok); } };
    srv.once('error', () => resolve(false));
    srv.once('listening', () => done(true));
    try { srv.listen(port, '127.0.0.1'); } catch (_) { resolve(false); }
  });
}

/** 从 start 开始找一个空闲端口；都被占用则让系统分配临时端口 */
async function pickFreePort(start, tries = 30) {
  for (let p = start; p < start + tries && p < 65535; p++) {
    if (await canListen(p)) return p;
  }
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

class DownloadService {
  constructor() {
    this.proc = null;
    this.port = PORT;
    this.base = `http://127.0.0.1:${this.port}`;
  }

  /** 启动 Go 服务：打包版必须独占自己的端口；开发模式(未打包)允许复用已有实例 */
  async start() {
    if (!VARIANT.version) {
      const alive = await this.health();
      if (alive) {
        console.log('[下载服务] 复用已运行实例');
        return true;
      }
      return this._spawn(PREFERRED_PORT, 1);
    }
    // 多实例同时启动时端口探测可能撞车：占用失败会自动换下一个端口重试
    for (let attempt = 0; attempt < 8; attempt++) {
      const port = await pickFreePort(PREFERRED_PORT + attempt * 2 + attempt);
      this.port = port;
      PORT = port;
      this.base = `http://127.0.0.1:${port}`;
      if (await this._spawn(port, attempt === 0 ? 24 : 16)) return true;
      this.stop();
      await new Promise((r) => setTimeout(r, 200));
    }
    console.error('[下载服务] 多次尝试仍无法启动');
    return false;
  }

  async _spawn(port, polls) {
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
        GOEXPLORER_PORT: String(port),
        GOEXPLORER_DOWNLOAD_DIR: cfg.downloadDir,
        GOEXPLORER_CONNECTIONS: String(cfg.connections),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc.stdout.on('data', (d) => console.log('[Go]', d.toString().trim()));
    this.proc.stderr.on('data', (d) => console.warn('[Go ERR]', d.toString().trim()));

    for (let i = 0; i < polls; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (this.proc.exitCode !== null) break;
      if (await this.health()) {
        // 必须是本实例拉起的 Go 服务在监听（防止端口被其它实例抢占后误判健康）
        if (this.proc.exitCode === null) {
          console.log(`[下载服务] 启动成功（端口 ${this.port}）`);
          return true;
        }
        break;
      }
    }
    return false;
  }

  stop() {
    if (this.proc && this.proc.exitCode === null) {
      this.proc.kill();
      this.proc = null;
    }
  }

  /**
   * 本地 HTTP 请求：用 Node 原生 http 模块实现（Electron 22 的 Node 16 没有全局 fetch，
   * 不能依赖 fetch / AbortSignal.timeout，否则 Win7 / 32 位版本会连不上自己的下载服务）
   */
  _request(pathname, { method = 'GET', headers = {}, body = null, timeout = 2500 } = {}) {
    return new Promise((resolve, reject) => {
      let u;
      try { u = new URL(`${this.base}${pathname}`); } catch (e) { return reject(e); }
      const req = http.request({
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers,
        timeout,
      }, (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      });
      req.on('timeout', () => { try { req.destroy(new Error('timeout')); } catch (_) {} });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  async health() {
    try {
      const res = await this._request('/api/health', { timeout: 600 });
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  async api(pathname, options = {}) {
    const body = options.body != null ? String(options.body) : null;
    const res = await this._request(pathname, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body,
    });
    let data = {};
    try { data = JSON.parse(res.text) || {}; } catch (_) { data = {}; }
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
  history() { return this.api('/api/history'); }
  removeHistory(id) { return this.api(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  clearHistory(beforeMs) {
    const q = beforeMs ? `?before=${encodeURIComponent(String(beforeMs))}` : '';
    return this.api(`/api/history${q}`, { method: 'DELETE' });
  }
  getConfig() { return this.api('/api/config'); }
  setConfig(cfg) {
    return this.api('/api/config', { method: 'PUT', body: JSON.stringify(cfg) });
  }
}

module.exports = { DownloadService, PORT };
