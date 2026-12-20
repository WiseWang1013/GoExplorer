/**
 * 浏览器插件框架 — 主进程
 *
 * 插件仓库（GitHub / Gitee 双源，用户可在插件商店里自选下载源）：
 *   https://gitee.com/WiseWang1013/go-explorer-plugins
 *   https://github.com/WiseWang1013/go-explorer-plugins
 * 仓库根目录提供 registry.json（插件清单），插件包为 zip（含 plugin.json + main.js + 资源）。
 *
 * 安装位置：<userData>/plugins/<id>/，状态保存在 <userData>/plugins-state.json
 * 打包版 userData 即 <安装目录>/data，不写系统盘用户目录。
 *
 * 兼容 Electron 22（Node 16）：不使用全局 fetch，统一用 http/https 模块。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { extractZipFile } = require('./zip');

const PLUGIN_REPO = 'WiseWang1013/go-explorer-plugins';
const PROVIDER_BASES = {
  gitee: [`https://gitee.com/${PLUGIN_REPO}/raw/main`],
  github: [`https://cdn.jsdelivr.net/gh/${PLUGIN_REPO}@main`, `https://raw.githubusercontent.com/${PLUGIN_REPO}/main`, `https://github.com/${PLUGIN_REPO}/raw/main`],
};
const SOURCE_ORDER = { auto: ['gitee', 'github'], gitee: ['gitee'], github: ['github'] };
const PROVIDER_LABEL = { gitee: 'Gitee', github: 'GitHub' };
const MAX_PLUGIN_ZIP = 8 * 1024 * 1024;
const MAX_CODE_BYTES = 512 * 1024;
const REGISTRY_TTL = 60 * 1000;
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,47}$/;

const state = {
  ready: false,
  root: '',
  stateFile: '',
  source: 'auto',
  enabled: {},
  settings: {},
  pageCss: {},          // pluginId -> css
  tabs: new Set(),      // 已接入的网页 webContents
  inserted: new WeakMap(), // wc -> { pluginId: cssKey }
  registryCache: new Map(), // base -> { at, registry }
  hooks: { getUserData: null, onChange: null, onSettings: null },
  lastError: '',
};

// ---------- 基础 ----------
function ensureRoot() {
  if (state.ready) return;
  let base = '';
  try {
    if (state.hooks.getUserData) base = state.hooks.getUserData();
  } catch (_) { /* ignore */ }
  if (!base) base = process.env.GOEXPLORER_PLUGIN_DIR || path.join(process.cwd(), 'data');
  state.root = path.join(base, 'plugins');
  state.stateFile = path.join(base, 'plugins-state.json');
  fs.mkdirSync(state.root, { recursive: true });
  loadState();
  state.ready = true;
}

function loadState() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(state.stateFile, 'utf8')) || {}; } catch (_) { /* 首次 */ }
  if (SOURCE_ORDER[saved.source]) state.source = saved.source;
  state.enabled = (saved.enabled && typeof saved.enabled === 'object') ? saved.enabled : {};
  state.settings = (saved.settings && typeof saved.settings === 'object') ? saved.settings : {};
}

function saveState() {
  try {
    fs.mkdirSync(path.dirname(state.stateFile), { recursive: true });
    fs.writeFileSync(state.stateFile, JSON.stringify({
      source: state.source,
      enabled: state.enabled,
      settings: state.settings,
    }, null, 2), 'utf8');
  } catch (e) {
    console.warn('[插件] 保存状态失败:', e.message);
  }
}

function init(opts) {
  state.hooks = Object.assign({}, state.hooks, opts || {});
  ensureRoot();
}

function sanitizeSvg(svg) {
  let s = String(svg || '').trim();
  if (!s || s.length > 4000) return '';
  if (!/^<svg[\s>]/i.test(s)) return '';
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[\s\S]*$/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
  return s;
}

function normalizeId(id) {
  const v = String(id || '').trim();
  if (!ID_RE.test(v)) throw new Error('无效的插件 ID');
  return v;
}

function normalizeSettings(manifest, saved) {
  const out = {};
  const schema = Array.isArray(manifest.settings) ? manifest.settings : [];
  const src = saved && typeof saved === 'object' ? saved : {};
  for (const def of schema) {
    if (!def || typeof def.key !== 'string' || !/^[a-zA-Z0-9_.-]{1,40}$/.test(def.key)) continue;
    const type = ['text', 'textarea', 'number', 'boolean', 'select'].includes(def.type) ? def.type : 'text';
    let val = Object.prototype.hasOwnProperty.call(src, def.key) ? src[def.key] : def.default;
    if (type === 'boolean') val = !!val;
    else if (type === 'number') {
      val = Number(val);
      if (!isFinite(val)) val = Number(def.default) || 0;
      if (typeof def.min === 'number' && val < def.min) val = def.min;
      if (typeof def.max === 'number' && val > def.max) val = def.max;
    } else if (type === 'select') {
      const opts = Array.isArray(def.options) ? def.options.map((o) => (o && typeof o === 'object') ? String(o.value) : String(o)) : [];
      val = val == null ? '' : String(val);
      if (opts.length && !opts.includes(val)) val = opts.includes(String(def.default)) ? String(def.default) : opts[0];
    } else {
      val = val == null ? '' : String(val);
      if (val.length > 2000) val = val.slice(0, 2000);
    }
    out[def.key] = val;
  }
  return out;
}

/** 校验并规范化插件清单 */
function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('plugin.json 格式错误');
  const id = normalizeId(raw.id);
  const name = String(raw.name || '').trim().slice(0, 60);
  if (!name) throw new Error('插件缺少名称');
  const version = String(raw.version || '').trim();
  if (!/^\d+\.\d+(\.\d+)?([-.][0-9A-Za-z.]+)?$/.test(version)) throw new Error('插件缺少有效版本号');
  const main = String(raw.main || 'main.js').replace(/\\/g, '/');
  if (!/^[A-Za-z0-9._/-]{1,80}$/.test(main) || main.includes('..')) throw new Error('插件入口文件无效');
  const settings = [];
  if (Array.isArray(raw.settings)) {
    for (const s of raw.settings.slice(0, 30)) {
      if (!s || typeof s.key !== 'string' || !/^[a-zA-Z0-9_.-]{1,40}$/.test(s.key)) continue;
      const def = {
        key: s.key,
        label: String(s.label || s.key).slice(0, 60),
        labelEn: String(s.labelEn || s.label || s.key).slice(0, 60),
        type: ['text', 'textarea', 'number', 'boolean', 'select'].includes(s.type) ? s.type : 'text',
        default: s.default,
        hint: String(s.hint || '').slice(0, 160),
        hintEn: String(s.hintEn || s.hint || '').slice(0, 160),
      };
      if (def.type === 'select' && Array.isArray(s.options)) {
        def.options = s.options.slice(0, 20).map((o) => (o && typeof o === 'object')
          ? { value: String(o.value), label: String(o.label || o.value), labelEn: String(o.labelEn || o.label || o.value) }
          : { value: String(o), label: String(o), labelEn: String(o) });
      }
      if (typeof s.min === 'number') def.min = s.min;
      if (typeof s.max === 'number') def.max = s.max;
      settings.push(def);
    }
  }
  const permissions = Array.isArray(raw.permissions)
    ? raw.permissions.map((x) => String(x)).filter((x) => ['toolbar', 'tabs', 'clipboard', 'page-style', 'notifications', 'settings'].includes(x))
    : [];
  return {
    id,
    name,
    nameEn: String(raw.nameEn || raw.name || '').trim().slice(0, 60),
    version,
    description: String(raw.description || '').slice(0, 240),
    descriptionEn: String(raw.descriptionEn || raw.description || '').slice(0, 240),
    author: String(raw.author || '').slice(0, 60),
    homepage: String(raw.homepage || '').slice(0, 200),
    icon: sanitizeSvg(raw.icon),
    tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 8).map((x) => String(x).slice(0, 20)) : [],
    minAppVersion: String(raw.minAppVersion || '').slice(0, 20),
    main,
    settings,
    permissions,
  };
}

// ---------- 网络（http/https 直连，支持重定向） ----------
function httpGetBuffer(url, opts = {}) {
  const timeout = opts.timeout || 25000;
  const maxBytes = opts.maxBytes || MAX_PLUGIN_ZIP;
  const maxRedirects = opts.maxRedirects == null ? 6 : opts.maxRedirects;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => { if (!settled) { settled = true; reject(err); } };
    const go = (target, left) => {
      let u;
      try { u = new URL(target); } catch (_) { return fail(new Error('无效的地址: ' + target)); }
      if (!/^https?:$/.test(u.protocol)) return fail(new Error('仅支持 http/https 地址'));
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: 'GET',
        headers: {
          'User-Agent': 'GoExplorer/1.0',
          'Accept': '*/*',
          'Accept-Encoding': 'identity',
          'Connection': 'close',
        },
        timeout,
      }, (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          if (left <= 0) return fail(new Error('重定向次数过多'));
          let next = res.headers.location;
          try { next = new URL(next, target).toString(); } catch (_) { /* keep */ }
          return go(next, left - 1);
        }
        if (code !== 200) {
          res.resume();
          return fail(new Error('HTTP ' + code));
        }
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total > maxBytes) {
            try { req.destroy(); } catch (_) {}
            return fail(new Error('文件超过大小限制'));
          }
          chunks.push(c);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve(Buffer.concat(chunks));
        });
        res.on('error', (e) => fail(new Error('读取响应失败: ' + (e.message || e))));
      });
      req.on('timeout', () => { try { req.destroy(new Error('请求超时')); } catch (_) {} });
      req.on('error', (e) => fail(new Error(e.message || String(e))));
      req.end();
    };
    go(url, maxRedirects);
  });
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// ---------- 插件仓库 / 商店 ----------
async function fetchRegistry(base, refresh) {
  const cached = state.registryCache.get(base);
  if (!refresh && cached && Date.now() - cached.at < REGISTRY_TTL) return cached.registry;
  const buf = await httpGetBuffer(`${base}/registry.json?t=${Date.now()}`, { timeout: 15000, maxBytes: 2 * 1024 * 1024 });
  let reg;
  try { reg = JSON.parse(buf.toString('utf8')); } catch (_) { throw new Error('registry.json 不是有效的 JSON'); }
  const list = Array.isArray(reg.plugins) ? reg.plugins : [];
  const plugins = [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    if (!ID_RE.test(String(p.id || ''))) continue;
    if (!p.file || typeof p.file !== 'string') continue;
    plugins.push({
      id: String(p.id),
      name: String(p.name || p.id).slice(0, 60),
      nameEn: String(p.nameEn || p.name || p.id).slice(0, 60),
      version: String(p.version || '0.0.0'),
      description: String(p.description || '').slice(0, 240),
      descriptionEn: String(p.descriptionEn || p.description || '').slice(0, 240),
      author: String(p.author || '').slice(0, 60),
      tags: Array.isArray(p.tags) ? p.tags.map((x) => String(x).slice(0, 20)) : [],
      icon: sanitizeSvg(p.icon),
      file: String(p.file),
      size: Number(p.size) || 0,
      sha256: String(p.sha256 || '').toLowerCase(),
    });
  }
  const registry = { schema: reg.schema || 1, updatedAt: reg.updatedAt || '', plugins };
  state.registryCache.set(base, { at: Date.now(), registry });
  return registry;
}

function installedManifests() {
  ensureRoot();
  const out = [];
  let names = [];
  try { names = fs.readdirSync(state.root); } catch (_) { return out; }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const dir = path.join(state.root, name);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      const raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
      const manifest = normalizeManifest(raw);
      if (manifest.id !== name) continue;
      out.push({ manifest, dir, enabled: state.enabled[manifest.id] !== false });
    } catch (_) { /* 跳过损坏目录 */ }
  }
  out.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  return out;
}

function buildRuntime() {
  ensureRoot();
  const installed = [];
  const plugins = [];
  for (const it of installedManifests()) {
    const m = it.manifest;
    let code = '';
    if (it.enabled) {
      try {
        const mainPath = path.join(it.dir, m.main.split('/').join(path.sep));
        const st = fs.statSync(mainPath);
        if (st.size <= MAX_CODE_BYTES) code = fs.readFileSync(mainPath, 'utf8');
        else state.lastError = `${m.id}: 入口文件过大`;
      } catch (e) {
        state.lastError = `${m.id}: 缺少入口文件 ${m.main}`;
      }
    }
    const settings = normalizeSettings(m, state.settings[m.id]);
    state.settings[m.id] = settings;
    installed.push({
      manifest: m,
      enabled: it.enabled,
      settings,
    });
    if (it.enabled && code) plugins.push({ manifest: m, code, settings });
  }
  return { source: state.source, plugins, installed, lastError: state.lastError };
}

function emitChanged() {
  if (state.hooks.onChange) {
    try { state.hooks.onChange(buildRuntime()); } catch (_) { /* ignore */ }
  }
}

function mergeCatalogItem(item, base, provider, local) {
  const hit = local.find((x) => x.manifest.id === item.id);
  return {
    ...item,
    provider,
    base,
    installed: !!hit,
    installedVersion: hit ? hit.manifest.version : '',
    enabled: hit ? hit.enabled : false,
    hasUpdate: !!hit && compareVersions(item.version, hit.manifest.version) > 0,
  };
}

function compareVersions(a, b) {
  const pa = String(a || '').split(/[.\-+]/).map((x) => parseInt(x, 10)).map((n) => (isFinite(n) ? n : 0));
  const pb = String(b || '').split(/[.\-+]/).map((x) => parseInt(x, 10)).map((n) => (isFinite(n) ? n : 0));
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** 插件商店：按当前/指定下载源拉取 registry.json 并支持关键词过滤 */
async function listCatalog(opts = {}) {
  ensureRoot();
  const source = SOURCE_ORDER[opts.source] ? opts.source : state.source;
  const providers = SOURCE_ORDER[source] || SOURCE_ORDER.auto;
  const query = String(opts.query || '').trim().toLowerCase();
  const local = installedManifests();
  const errors = [];
  for (const provider of providers) {
    for (const base of (PROVIDER_BASES[provider] || [])) {
      try {
        const reg = await fetchRegistry(base, !!opts.refresh);
        let items = reg.plugins.map((p) => mergeCatalogItem(p, base, provider, local));
        if (query) {
          items = items.filter((p) => [p.id, p.name, p.nameEn, p.description, p.descriptionEn, (p.tags || []).join(' ')]
            .join(' ').toLowerCase().includes(query));
        }
        return { ok: true, source, provider, base, updatedAt: reg.updatedAt, plugins: items, errors };
      } catch (e) {
        errors.push(`${PROVIDER_LABEL[provider]}: ${e.message}`);
      }
    }
  }
  return { ok: false, source, plugins: [], errors, error: errors.join('；') || '无法连接插件仓库' };
}

async function resolveEntry(id, base) {
  const pluginId = normalizeId(id);
  const bases = [];
  if (base) bases.push(String(base).replace(/\/+$/, ''));
  for (const src of SOURCE_ORDER[state.source] || SOURCE_ORDER.auto) {
    for (const b of (PROVIDER_BASES[src] || [])) if (!bases.includes(b)) bases.push(b);
  }
  const errors = [];
  for (const b of bases) {
    try {
      const reg = await fetchRegistry(b, true);
      const entry = reg.plugins.find((p) => p.id === pluginId);
      if (entry) return { entry, base: b };
      errors.push(`${b}: 仓库中没有 ${pluginId}`);
    } catch (e) { errors.push(`${b}: ${e.message}`); }
  }
  throw new Error('找不到插件：' + (errors[0] || pluginId));
}

function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch (_) { /* 忽略 */ }
}

/** 安装（或更新）插件：下载 → SHA-256 校验 → 解压校验 → 替换安装目录 */
async function install(opts) {
  ensureRoot();
  const id = normalizeId(typeof opts === 'string' ? opts : opts && opts.id);
  const base = typeof opts === 'object' && opts ? opts.base : '';
  const { entry, base: useBase } = await resolveEntry(id, base);
  if (!entry.file || entry.file.includes('..')) throw new Error('插件包路径无效');
  const url = `${useBase}/${entry.file.split('/').map(encodeURIComponent).join('/')}`;
  const buf = await httpGetBuffer(url, { timeout: 30000, maxBytes: MAX_PLUGIN_ZIP });
  if (entry.size && buf.length !== entry.size) throw new Error(`插件包大小不符 (${buf.length}/${entry.size})`);
  if (entry.sha256 && sha256Hex(buf) !== entry.sha256) throw new Error('插件包 SHA-256 校验失败');
  if (buf.length > MAX_PLUGIN_ZIP) throw new Error('插件包过大');

  const stamp = `${Date.now()}-${process.pid}`;
  const tmpZip = path.join(state.root, `.tmp-${id}-${stamp}.zip`);
  const tmpDir = path.join(state.root, `.tmp-${id}-${stamp}`);
  const destDir = path.join(state.root, id);
  try {
    fs.writeFileSync(tmpZip, buf);
    extractZipFile(tmpZip, tmpDir);
    let rawManifest;
    try { rawManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'plugin.json'), 'utf8')); }
    catch (_) { throw new Error('插件包缺少有效的 plugin.json'); }
    const manifest = normalizeManifest(rawManifest);
    if (manifest.id !== id) throw new Error('插件清单 ID 与下载的插件不一致');
    const mainPath = path.join(tmpDir, manifest.main.split('/').join(path.sep));
    if (!fs.existsSync(mainPath)) throw new Error('插件包缺少入口文件: ' + manifest.main);
    // 写入规范化后的清单，避免渲染层读到脏数据
    fs.writeFileSync(path.join(tmpDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');
    if (fs.existsSync(destDir)) rmrf(destDir);
    fs.renameSync(tmpDir, destDir);
    state.enabled[id] = true;
    if (!state.settings[id]) state.settings[id] = normalizeSettings(manifest, {});
    state.settings[id] = normalizeSettings(manifest, state.settings[id]);
    saveState();
    emitChanged();
    return { ok: true, id, version: manifest.version };
  } finally {
    rmrf(tmpZip);
    if (fs.existsSync(tmpDir)) rmrf(tmpDir);
  }
}

function uninstall(id) {
  ensureRoot();
  const pid = normalizeId(id);
  const dir = path.join(state.root, pid);
  if (fs.existsSync(dir)) {
    // 可执行插件可能被占用：先尝试直接删，失败重试
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* retry */ }
      if (!fs.existsSync(dir)) break;
    }
    if (fs.existsSync(dir)) throw new Error('插件文件被占用，请稍后重试');
  }
  delete state.enabled[pid];
  delete state.settings[pid];
  delete state.pageCss[pid];
  applyPageCssAll();
  saveState();
  emitChanged();
  return { ok: true, id: pid };
}

function setEnabled(id, on) {
  ensureRoot();
  const pid = normalizeId(id);
  const dir = path.join(state.root, pid);
  if (!fs.existsSync(path.join(dir, 'plugin.json'))) throw new Error('插件未安装');
  state.enabled[pid] = !!on;
  if (!on) {
    // 停用时移除该插件注入的页面样式
    delete state.pageCss[pid];
    applyPageCssAll();
  }
  saveState();
  emitChanged();
  return { ok: true, id: pid, enabled: !!on };
}

function setSource(source) {
  ensureRoot();
  if (!SOURCE_ORDER[source]) throw new Error('无效的下载源');
  state.source = source;
  saveState();
  return { ok: true, source };
}

function setSetting(id, key, value) {
  ensureRoot();
  const pid = normalizeId(id);
  const item = installedManifests().find((x) => x.manifest.id === pid);
  if (!item) throw new Error('插件未安装');
  const m = item.manifest;
  const current = normalizeSettings(m, state.settings[pid]);
  let next = current;
  if (key == null || key === '') {
    if (!value || typeof value !== 'object') throw new Error('设置值无效');
    next = normalizeSettings(m, Object.assign({}, current, value));
  } else {
    const k = String(key);
    next = normalizeSettings(m, Object.assign({}, current, { [k]: value }));
  }
  state.settings[pid] = next;
  saveState();
  const changed = {};
  for (const k of Object.keys(next)) if (next[k] !== current[k]) changed[k] = next[k];
  if (state.hooks.onSettings) {
    try { state.hooks.onSettings({ id: pid, key: key == null ? '' : String(key), value: changed, settings: next }); } catch (_) {}
  }
  return { ok: true, id: pid, settings: next };
}

// ---------- 页面样式注入（api.styles.setPageCSS） ----------
function applyPageCssTo(wc) {
  if (!wc || wc.isDestroyed()) return;
  let url = '';
  try { url = wc.getURL() || ''; } catch (_) { return; }
  if (/^(data|devtools|chrome|file):/i.test(url)) return;
  const map = {};
  for (const pid of Object.keys(state.pageCss)) {
    const css = state.pageCss[pid];
    if (!css) continue;
    try {
      wc.insertCSS(css).then((k) => { if (k) map[pid] = k; }).catch(() => {});
    } catch (_) { /* ignore */ }
  }
  state.inserted.set(wc, map);
}

function applyPageCssAll() {
  for (const wc of Array.from(state.tabs)) {
    if (!wc || wc.isDestroyed()) { state.tabs.delete(wc); continue; }
    const prev = state.inserted.get(wc) || {};
    for (const pid of Object.keys(prev)) {
      try { wc.removeInsertedCSS(prev[pid]).catch(() => {}); } catch (_) {}
    }
    state.inserted.delete(wc);
    applyPageCssTo(wc);
  }
}

function setPageCSS(id, css) {
  const pid = normalizeId(id);
  const text = String(css == null ? '' : css);
  if (text.length > 100 * 1024) throw new Error('样式过大');
  if (text) state.pageCss[pid] = text; else delete state.pageCss[pid];
  applyPageCssAll();
  return { ok: true };
}

function attachTab(wc) {
  if (!wc) return;
  ensureRoot();
  state.tabs.add(wc);
  try {
    wc.once('destroyed', () => { state.tabs.delete(wc); state.inserted.delete(wc); });
    wc.on('dom-ready', () => applyPageCssTo(wc));
  } catch (_) { /* ignore */ }
}

function getRuntime() {
  return buildRuntime();
}

module.exports = {
  PLUGIN_REPO,
  PROVIDER_BASES,
  init,
  getRuntime,
  listCatalog,
  install,
  uninstall,
  setEnabled,
  setSource,
  setSetting,
  setPageCSS,
  attachTab,
};
