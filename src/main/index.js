/**
 * Go Explorer 主进程
 * 职责：窗口 / 标签页 / 导航 / IPC / 下载服务 / 引擎调度
 */
const { app, BrowserWindow, BrowserView, ipcMain, session, Menu, shell, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
// 打包版本：配置与下载数据放在安装目录 data 下（便携化，不往 C 盘用户目录写东西）
if (app.isPackaged && !process.env.GOEXPLORER_DEMO) {
  try {
    const dataDir = path.join(path.dirname(app.getPath('exe')), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.W_OK);
    app.setPath('userData', dataDir);
  } catch (_) { /* 安装目录不可写时回退默认位置 */ }
}
// 演示录制模式：独立用户目录 / 端口，避免影响正常实例与用户配置
if (process.env.GOEXPLORER_DEMO) {
  try {
    app.setPath('userData', process.env.GOEXPLORER_DEMO_DIR || path.join(app.getPath('temp'), 'goexplorer-demo'));
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('disable-renderer-backgrounding');
    app.commandLine.appendSwitch('disable-background-timer-throttling');
    app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  } catch (_) { /* ignore */ }
}
const { getConfig, saveConfig } = require('./config');
const { VARIANT } = require('./variant');
const { DownloadService } = require('./download-service');
const updater = require('./updater');
const plugins = require('./plugins');
const { SEARCH_ENGINES, DEFAULT_ENGINE_ID, getEngine, buildSearchURL } = require('../shared/search-engines');
const i18n = require('../shared/i18n');
const { buildNewTabDataURL } = require('../shared/newtab-template');

// 启动时应用已保存的语言
i18n.setLocale(getConfig().language || 'zh-CN');

const TOOLBAR_HEIGHT = 84; // 标签栏 40 + 地址栏 44，与 CSS 保持一致

let mainWindow = null;
let tabs = [];          // { id, view, title, url, loading }
let activeId = null;
let seq = 0;
let overlayActive = false; // 设置/下载面板打开时，隐藏原生 BrowserView 避免遮挡 UI
let pendingSave = null;    // 等待用户在下载面板选择保存方式的请求 { url, wc, filename }

const downloads = new DownloadService();

function newId() { return `t${++seq}-${Date.now().toString(36)}`; }
function getTab(id) { return tabs.find((t) => t.id === id) || null; }
function getActive() { return getTab(activeId); }

// Electron 45+ 推荐 navigationHistory，旧版本回退到 canGoBack/canGoForward
function canGo(wc, dir) {
  try {
    const nh = wc.navigationHistory;
    if (nh && typeof nh[dir] === 'function') return nh[dir]();
  } catch (_) { /* ignore */ }
  return dir === 'canGoBack' ? wc.canGoBack() : wc.canGoForward();
}

// ---------- 窗口 ----------
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 760,
    minHeight: 520,
    frame: false,             // 自定义 Chrome 风格标题栏
    show: false,
    icon: path.join(__dirname, '..', '..', 'assets', 'app.ico'), // 窗口与任务栏图标
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('resize', () => updateBounds());
  mainWindow.on('closed', () => { mainWindow = null; });

  // 统一处理应用内所有新窗口请求 -> 转为新标签
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      createTab(url);
      return { action: 'deny' };
    });
    attachInputShortcuts(contents);
  });

  setupDownloadInterceptor();
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

// ---------- 标签页 ----------
function createTab(url) {
  const id = newId();
  const isNewTab = !url;
  const view = new BrowserView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 新标签页注入专用桥接，用于自定义快捷方式；普通网页不注入
      preload: isNewTab ? path.join(__dirname, '..', 'preload', 'newtab.js') : undefined,
    },
  });
  const tab = { id, view, title: '新标签页', url: url || 'about:newtab', loading: false, favicon: null };
  plugins.attachTab(view.webContents);

  // 网站通过 <link rel="icon"> 声明的 favicon，取尺寸最大的一个
  view.webContents.on('page-favicon-updated', (_e, favicons) => {
    if (!favicons || !favicons.length) return;
    tab.favicon = favicons[favicons.length - 1];
    notifyTabs();
  });

  view.webContents.on('did-start-loading', () => { tab.loading = true; notifyTabs(); notifyNav(); });
  view.webContents.on('did-stop-loading', () => { tab.loading = false; notifyTabs(); notifyNav(); });
  view.webContents.on('did-navigate', (_e, u) => {
    // 内嵌新标签页是 data: URL，不暴露到地址栏
    tab.url = u.startsWith('data:') ? 'about:newtab' : u;
    notifyTabs(); notifyNav();
  });
  view.webContents.on('did-navigate-in-page', (_e, u) => {
    if (u.startsWith('data:')) return;
    tab.url = u; notifyTabs(); notifyNav();
  });
  view.webContents.on('page-title-updated', (_e, title) => { tab.title = title; notifyTabs(); notifyNav(); });
  view.webContents.on('did-fail-load', (_e, code, desc, u) => {
    if (code === -3) return; // 用户主动取消
    tab.loading = false;
    view.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'error.html'), {
      query: { url: u, code: String(code), desc },
    });
    notifyTabs();
  });
  view.webContents.on('context-menu', (_e, params) => showContextMenu(view, params));

  tabs.push(tab);
  if (tabs.length === 1) {
    activeId = id;
    mainWindow.addBrowserView(view);
    updateBounds();
  } else {
    // 正常浏览器行为：新建标签页（＋、Ctrl+T、window.open）立即激活到前台
    switchTab(id);
  }
  if (url) {
    view.webContents.loadURL(url);
  } else {
    // 新标签页 HTML 内嵌在 EXE 中（data: URL），不依赖外部文件
    const cfg = getConfig();
    const engine = getEngine(cfg.defaultSearchEngine);
    view.webContents.loadURL(buildNewTabDataURL({
      shortcuts: cfg.shortcuts,
      engineUrl: engine.url,
      locale: cfg.language,
      theme: cfg.theme,
    }));
  }
  notifyTabs();
  notifyNav();
  return id;
}

function switchTab(id) {
  const tab = getTab(id);
  if (!tab || id === activeId) return;
  const prev = getActive();
  if (prev) mainWindow.removeBrowserView(prev.view);
  activeId = id;
  mainWindow.addBrowserView(tab.view);
  updateBounds();
  notifyTabs();
  notifyNav();
}

function closeTab(id) {
  const idx = tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = tabs[idx];
  if (tab.id === activeId) mainWindow.removeBrowserView(tab.view);
  tab.view.webContents.destroy();
  tabs.splice(idx, 1);
  if (tabs.length === 0) {
    activeId = null;
    createTab();
    return;
  }
  if (activeId === id) {
    const next = tabs[Math.min(idx, tabs.length - 1)];
    activeId = null;
    switchTab(next.id);
  } else {
    notifyTabs();
  }
}

function updateBounds() {
  if (!mainWindow) return;
  const tab = getActive();
  if (!tab) return;
  const [w, h] = mainWindow.getSize();
  // BrowserView 是原生子窗口，层级高于渲染进程 DOM。面板打开时把它缩到 0，
  // 否则设置面板/下载面板超出工具栏的部分会被网页遮住，表现为「点不开」。
  if (overlayActive) {
    tab.view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width: 0, height: 0 });
  } else {
    tab.view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width: w, height: Math.max(0, h - TOOLBAR_HEIGHT) });
  }
}

function setOverlay(on) {
  const next = !!on;
  if (next === overlayActive) return;
  overlayActive = next;
  updateBounds();
}

function navigate(input) {
  const tab = getActive();
  if (!tab || !input) return;
  const cfg = getConfig();
  // 主页设为新标签页时，加载内嵌模板而非 about:newtab
  if (input === 'about:newtab') {
    const engine = getEngine(cfg.defaultSearchEngine);
    tab.view.webContents.loadURL(buildNewTabDataURL({
      shortcuts: cfg.shortcuts, engineUrl: engine.url,
      locale: cfg.language, theme: cfg.theme,
    }));
    return;
  }
  const target = buildSearchURL(input, cfg.defaultSearchEngine);
  if (target) tab.view.webContents.loadURL(target);
}

// ---------- 通知渲染进程 ----------
function notifyTabs() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('tabs:state', {
    tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, loading: t.loading, favicon: t.favicon })),
    activeId,
  });
}

function notifyNav() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const tab = getActive();
  if (!tab) return;
  const wc = tab.view.webContents;
  mainWindow.webContents.send('nav:state', {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    canBack: canGo(wc, 'canGoBack'),
    canForward: canGo(wc, 'canGoForward'),
  });
}

// ---------- 右键菜单 ----------
function showContextMenu(view, params) {
  const targetUrl = params.linkURL || params.srcURL || params.pageURL;
  const template = [
    { label: i18n.t('menu.context.back'), enabled: canGo(view.webContents, 'canGoBack'), click: () => view.webContents.goBack() },
    { label: i18n.t('menu.context.forward'), enabled: canGo(view.webContents, 'canGoForward'), click: () => view.webContents.goForward() },
    { label: i18n.t('menu.context.reload'), click: () => view.webContents.reload() },
    { type: 'separator' },
  ];
  if (params.linkURL) {
    template.push({ label: i18n.t('menu.context.openNewTab'), click: () => createTab(params.linkURL) });
    template.push({ label: i18n.t('menu.context.copyLink'), click: () => clipboardWriteText(params.linkURL) });
  }
  // 长按/右键图片：图片另存为、复制图片地址、新标签打开
  if (params.mediaType === 'image' && params.srcURL) {
    template.push({ type: 'separator' });
    template.push({
      label: i18n.t('menu.context.saveImage'),
      click: () => requestSave(params.srcURL, view.webContents).catch(reportDownloadError),
    });
    template.push({ label: i18n.t('menu.context.copyImageUrl'), click: () => clipboardWriteText(params.srcURL) });
    template.push({ label: i18n.t('menu.context.openImageNewTab'), click: () => createTab(params.srcURL) });
  }
  if (params.selectionText) {
    template.push({ label: i18n.t('menu.context.copy'), click: () => clipboardWriteText(params.selectionText) });
    template.push({
      label: `${i18n.t('menu.context.searchSelection')} "${params.selectionText.slice(0, 20)}"`,
      click: () => navigate(params.selectionText),
    });
  }
  template.push({ type: 'separator' });
  template.push({ label: i18n.t('menu.context.inspect'), click: () => view.webContents.openDevTools({ mode: 'detach' }) });
  Menu.buildFromTemplate(template).popup();
}

function clipboardWriteText(text) {
  clipboard.writeText(text);
}

// 统一下载入口：所有来源都走浏览器自己的下载面板（Go 服务 + 列表记录），
// 绝不再调用 webContents.downloadURL（那会退回系统“另存为”对话框）。
// - http(s):  Go 分块并行下载
// - data:    主进程解码后交给 Go 内联保存
// - blob:    通过页面脚本读成 base64 后交给 Go 内联保存
const MIME_EXT = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/pjpeg': '.jpg',
  'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/bmp': '.bmp',
  'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico', 'image/avif': '.avif',
  'image/tiff': '.tif', 'image/heic': '.heic',
};
const KNOWN_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif', '.tif', '.tiff', '.pdf', '.zip', '.txt', '.mp4', '.mp3']);

function extFromMime(mime) {
  return MIME_EXT[String(mime || '').toLowerCase()] || '';
}

function normalizeFilename(name, ext) {
  let n = String(name || '').trim().replace(/[\\/:*?"<>|]/g, '_');
  if (!n || n.length > 80) n = `image-${Date.now()}`;
  if (ext && !KNOWN_EXT.has(path.extname(n).toLowerCase())) n += ext;
  return n;
}

function parseDataURL(dataUrl) {
  const m = /^data:([^,]*),([\s\S]*)$/i.exec(dataUrl);
  if (!m) return null;
  const meta = m[1] || '';
  const isB64 = /;\s*base64\s*$/i.test(meta);
  const mime = (meta.split(';')[0] || 'application/octet-stream').trim().toLowerCase();
  try {
    const buf = isB64 ? Buffer.from(m[2], 'base64') : Buffer.from(decodeURIComponent(m[2]), 'utf8');
    return buf.length ? { mime, buffer: buf } : null;
  } catch (_) {
    return null;
  }
}

function readBlobAsBase64(wc, blobUrl) {
  const code = `(async () => {
    const res = await fetch(${JSON.stringify(blobUrl)});
    const blob = await res.blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return { type: blob.type || '', base64: btoa(bin) };
  })()`;
  return wc.executeJavaScript(code, true);
}

async function createDownload(url, filename, wc, opts = {}) {
  if (!url) throw new Error('无效的下载地址');
  const src = wc || getActive()?.view.webContents;
  if (wc && wc.isDestroyed && wc.isDestroyed()) throw new Error('原页面已关闭，请重新另存为');
  const saveDir = opts.dir || undefined;
  let task;
  if (/^https?:\/\//i.test(url)) {
    task = await downloads.create({ url, filename: filename || undefined, saveDir });
  } else if (/^data:/i.test(url)) {
    const parsed = parseDataURL(url);
    if (!parsed) throw new Error('图片数据无法解析');
    const name = normalizeFilename(filename, extFromMime(parsed.mime));
    task = await downloads.createInline({ url: `data:${parsed.mime}`, filename: name, dataBase64: parsed.buffer.toString('base64'), saveDir });
  } else if (/^blob:/i.test(url)) {
    if (!src) throw new Error('无法访问页面中的图片数据');
    const res = await readBlobAsBase64(src, url);
    if (!res || !res.base64) throw new Error('读取图片数据失败');
    const name = normalizeFilename(filename, extFromMime(res.type));
    task = await downloads.createInline({ url: 'blob', filename: name, dataBase64: res.base64, saveDir });
  } else {
    throw new Error('不支持的链接类型');
  }
  mainWindow?.webContents.send('download:changed');
  if (opts.openAfter) openWhenDone(task);
  return task;
}

// 下载完成后用系统默认程序打开（「打开」选项）
function openWhenDone(task) {
  if (!task || !task.id) return;
  const openIt = (p) => { if (p) shell.openPath(p).catch((e) => console.warn('[下载] 打开文件失败:', e.message)); };
  if (task.status === 'completed') { openIt(task.savePath); return; }
  let tries = 0;
  const timer = setInterval(async () => {
    if (++tries > 1200) { clearInterval(timer); return; } // ~10 分钟后放弃
    try {
      const cur = await downloads.get(task.id);
      if (cur.status === 'completed') { clearInterval(timer); openIt(cur.savePath); }
      else if (cur.status === 'error' || cur.status === 'canceled') clearInterval(timer);
    } catch (_) { clearInterval(timer); }
  }, 500);
}

// 建议文件名（仅用于展示 / 另存为对话框默认名）
async function suggestFilename(url, wc) {
  if (/^data:/i.test(url)) {
    const p = parseDataURL(url);
    return `image${extFromMime(p && p.mime) || '.png'}`;
  }
  if (/^blob:/i.test(url)) {
    try {
      const info = await wc.executeJavaScript(
        `(async () => { const r = await fetch(${JSON.stringify(url)}); const b = await r.blob(); return { type: b.type || '' }; })()`, true);
      return `image${extFromMime(info && info.type) || '.png'}`;
    } catch (_) { return 'image.png'; }
  }
  try {
    const u = new URL(url);
    const base = decodeURIComponent(path.posix.basename(u.pathname || ''));
    if (base && KNOWN_EXT.has(path.extname(base).toLowerCase())) return normalizeFilename(base, '');
  } catch (_) { /* ignore */ }
  return '';
}

// 用户从菜单点「图片另存为…」：先弹出下载面板询问「打开 / 另存为 / 保存」
async function requestSave(url, wc) {
  if (!url) return;
  const filename = await suggestFilename(url, wc).catch(() => '');
  pendingSave = { url, wc, filename };
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    mainWindow.webContents.send('download:ask', { filename: filename || '' });
  }
}

function reportDownloadError(err) {
  dialog.showMessageBox(mainWindow, {
    type: 'error', title: '下载失败', message: '无法开始下载', detail: err.message,
  });
}

// ---------- 快捷键 ----------
function attachInputShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    const mod = input.control || input.meta;
    const key = (input.key || '').toLowerCase();
    if (!mod && !input.alt) return;
    if (mod && key === 't') { createTab(); event.preventDefault(); }
    else if (mod && key === 'w') { if (activeId) closeTab(activeId); event.preventDefault(); }
    else if (mod && key === 'l') { mainWindow?.webContents.send('ui:focus-address'); event.preventDefault(); }
    else if (mod && key === 'r') { getActive()?.view.webContents.reload(); event.preventDefault(); }
    else if (mod && key === 'home') { navigate(getConfig().homepage); event.preventDefault(); }
    else if (input.alt && input.key === 'ArrowLeft') { getActive()?.view.webContents.goBack(); event.preventDefault(); }
    else if (input.alt && input.key === 'ArrowRight') { getActive()?.view.webContents.goForward(); event.preventDefault(); }
  });
}

// ---------- 下载拦截 ----------
function setupDownloadInterceptor() {
  // 网页触发的一切下载（<a download>、附件响应、图片等）都拦截下来，统一走浏览器下载面板
  session.defaultSession.on('will-download', (event, item, webContents) => {
    const url = item.getURL();
    const filename = item.getFilename();
    event.preventDefault();
    createDownload(url, filename, webContents).catch((err) => {
      console.warn('[下载] 提交任务失败:', err.message);
      reportDownloadError(err);
    });
  });
}

// ---------- IPC ----------
function registerIPC() {
  // UI 遮罩状态（用于隐藏原生 BrowserView）
  ipcMain.on('ui:overlay', (_e, on) => setOverlay(on));

  // 窗口控制
  ipcMain.on('app:minimize', () => mainWindow?.minimize());
  ipcMain.on('app:maximize', () => {
    if (!mainWindow) return;
    mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  });
  ipcMain.on('app:close', () => mainWindow?.close());

  // 标签
  ipcMain.on('tab:new', (_e, url) => createTab(url));
  ipcMain.on('tab:close', (_e, id) => closeTab(id));
  ipcMain.on('tab:switch', (_e, id) => switchTab(id));
  ipcMain.handle('tabs:list', () => tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, loading: t.loading, favicon: t.favicon })));

  // 导航
  ipcMain.on('nav:go', (_e, input) => navigate(input));
  ipcMain.on('nav:back', () => getActive()?.view.webContents.goBack());
  ipcMain.on('nav:forward', () => getActive()?.view.webContents.goForward());
  ipcMain.on('nav:reload', () => getActive()?.view.webContents.reload());
  ipcMain.on('nav:stop', () => getActive()?.view.webContents.stop());
  ipcMain.on('nav:home', () => navigate(getConfig().homepage));

  // 配置 / 搜索引擎
  ipcMain.handle('config:get', () => getConfig());
  ipcMain.handle('config:set', (_e, patch) => {
    const cfg = saveConfig(patch);
    if (patch.language) i18n.setLocale(patch.language);
    if (cfg.downloadDir || cfg.connections || cfg.chunkSizeMB) {
      downloads.setConfig({ downloadDir: cfg.downloadDir, maxConnections: cfg.connections, chunkSizeMB: cfg.chunkSizeMB || 2 })
        .catch((e) => console.warn('[配置] 同步下载服务失败:', e.message));
    }
    return cfg;
  });

  // 新标签页自定义快捷方式
  ipcMain.handle('shortcuts:get', () => getConfig().shortcuts);
  ipcMain.handle('shortcuts:set', (_e, shortcuts) => {
    saveConfig({ shortcuts });
    return shortcuts;
  });

  // i18n 文案（供渲染进程按需取用）
  ipcMain.handle('i18n:locale', () => i18n.getLocale());
  ipcMain.handle('i18n:t', (_e, key, args) => i18n.t(key, ...(args || [])));
  ipcMain.handle('i18n:dict', () => i18n.getDict());
  ipcMain.handle('search:engines', () => SEARCH_ENGINES);
  ipcMain.handle('update:check', () => updater.check({ auto: false }));
  ipcMain.handle('update:state', () => updater.getState());
  ipcMain.handle('search:default', () => getConfig().defaultSearchEngine || DEFAULT_ENGINE_ID);

  // 关于页：当前版本内嵌内核信息（均为 Chromium 内嵌内核，按 variant.json 区分架构/版本）
  ipcMain.handle('kernel:info', () => {
    const arch = VARIANT.arch === 'ia32' ? 'x86' : (VARIANT.arch || process.arch || 'x64');
    const editionZh = VARIANT.platform === 'win-x86' ? '轻量版 x86'
      : (VARIANT.platform === 'win7x64' ? '兼容版 x64（Win7 / 8 / 8.1）' : '标准版 x64');
    const editionEn = VARIANT.platform === 'win-x86' ? 'Lite x86'
      : (VARIANT.platform === 'win7x64' ? 'Compatible x64 (Win7 / 8 / 8.1)' : 'Standard x64');
    return {
      kernel: 'chromium', name: 'Chromium', engine: 'Blink (Chromium)', arch,
      tagZh: '内嵌 Blink', tagEn: 'Embedded Blink',
      descZh: `${editionZh} · Electron 内嵌 Blink 渲染内核：标签页、下载面板、新标签页、插件与设置全部原生集成在同一个窗口内。`,
      descEn: `${editionEn} · Blink rendering kernel embedded in Electron: tabs, downloads, new tab, plugins and settings are native in one window.`,
      detail: `Chromium ${process.versions.chrome || ''} · Electron ${process.versions.electron || ''} · ${arch}`,
      appVersion: app.getVersion(),
    };
  });

  // 剪贴板（下载面板自动粘贴链接）
  ipcMain.handle('clipboard:read', () => {
    try { return clipboard.readText(); } catch (_) { return ''; }
  });
  ipcMain.on('clipboard:write', (_e, text) => {
    try { clipboard.writeText(String(text == null ? '' : text)); } catch (_) {}
  });

  // 插件（商店 / 运行时 / 设置）
  ipcMain.handle('plugins:runtime', () => plugins.getRuntime());
  ipcMain.handle('plugins:catalog', (_e, opts) => plugins.listCatalog(opts || {}));
  ipcMain.handle('plugins:install', async (_e, opts) => {
    try { return await plugins.install(opts); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('plugins:uninstall', (_e, id) => {
    try { return plugins.uninstall(id); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('plugins:set-enabled', (_e, id, on) => {
    try { return plugins.setEnabled(id, on); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('plugins:set-source', (_e, source) => {
    try { return plugins.setSource(source); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('plugins:set-setting', (_e, id, key, value) => {
    try { return plugins.setSetting(id, key, value); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('plugins:set-page-css', (_e, id, css) => {
    try { return plugins.setPageCSS(id, css); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  // 下载
  ipcMain.handle('download:list', () => downloads.list().catch(() => []));
  ipcMain.handle('download:start', (_e, url) => createDownload(url));
  // 「打开 / 另存为 / 保存」选择
  ipcMain.handle('download:save-choice', async (_e, choice) => {
    const req = pendingSave;
    pendingSave = null;
    if (!req) return { ok: false, canceled: true };
    let dir;
    let filename = req.filename || undefined;
    let openAfter = false;
    if (choice === 'open') {
      // 打开：存到默认下载目录，完成后用系统默认程序打开
      dir = getConfig().downloadDir;
      openAfter = true;
    } else if (choice === 'save') {
      // 保存：直接存到系统「下载」文件夹
      dir = app.getPath('downloads');
    } else if (choice === 'saveAs') {
      // 另存为：弹系统保存对话框自选位置（含文件名）
      const defName = req.filename || 'download';
      const res = await dialog.showSaveDialog(mainWindow, {
        title: i18n.t('download.saveDialogTitle'),
        defaultPath: path.join(getConfig().downloadDir, defName),
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      dir = path.dirname(res.filePath);
      filename = path.basename(res.filePath);
    } else {
      return { ok: false, canceled: true };
    }
    try {
      await createDownload(req.url, filename, req.wc, { dir, openAfter });
      return { ok: true };
    } catch (err) {
      reportDownloadError(err);
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('download:pause', (_e, id) => downloads.pause(id));
  ipcMain.handle('download:resume', (_e, id) => downloads.resume(id));
  ipcMain.handle('download:cancel', (_e, id) => downloads.cancel(id));
  ipcMain.handle('download:open', (_e, id) => downloads.open(id));
  ipcMain.handle('download:config', () => downloads.getConfig().catch(() => null));

  // 系统
  ipcMain.on('shell:open-external', (_e, url) => shell.openExternal(url));
  ipcMain.handle('dialog:choose-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });
}

// ---------- 生命周期 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.goexplorer.app');
    }
    Menu.setApplicationMenu(null);
    registerIPC();
    await downloads.start();
    plugins.init({
      getUserData: () => app.getPath('userData'),
      onChange: (rt) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('plugins:changed', rt); },
      onSettings: (ev) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('plugins:settings', ev); },
    });
    createWindow();
    updater.init({ getWin: () => mainWindow });
    createTab();
    // 启动后自动检查更新：有新版时自动下载当前版本对应的包并更新（可用 GOEXPLORER_NO_UPDATE=1 关闭）
    if (app.isPackaged && VARIANT.version && !process.env.GOEXPLORER_DEMO && !process.env.GOEXPLORER_NO_UPDATE) {
      setTimeout(() => { updater.check({ auto: true }).catch(() => {}); }, 6000);
    }
    if (process.env.GOEXPLORER_DEMO && process.env.GOEXPLORER_DEMO_OUT) {
      require('./demo').run({
        getWin: () => mainWindow,
        getActive,
        getOverlay: () => overlayActive,
        createTab, switchTab, closeTab, navigate, getConfig,
        clipboard,
      }).catch((err) => { console.error('[demo] 录制失败:', err); app.quit(); });
    }
    // 自动化 UI 测试钩子（仅显式设置环境变量时生效）：在界面渲染进程里执行指定脚本并截图
    if (process.env.GOEXPLORER_UI_TEST_SCRIPT) {
      setTimeout(async () => {
        try {
          const code = fs.readFileSync(process.env.GOEXPLORER_UI_TEST_SCRIPT, 'utf8');
          const res = await mainWindow.webContents.executeJavaScript(code, true);
          console.log('[ui-test] RESULT ' + JSON.stringify(res));
          try {
            const at = getActive();
            if (at) {
              const page = await at.view.webContents.executeJavaScript('({ title: document.title, filter: getComputedStyle(document.documentElement).filter, bg: getComputedStyle(document.documentElement).backgroundColor, imgFilter: (document.querySelector("img") ? getComputedStyle(document.querySelector("img")).filter : "") })');
              console.log('[ui-test] PAGE ' + JSON.stringify(page));
            }
          } catch (_) { /* ignore */ }
          if (process.env.GOEXPLORER_UI_TEST_SHOT) {
            const img = await mainWindow.webContents.capturePage();
            fs.writeFileSync(process.env.GOEXPLORER_UI_TEST_SHOT, img.toPNG());
            console.log('[ui-test] SHOT ' + process.env.GOEXPLORER_UI_TEST_SHOT);
          }
        } catch (e) {
          console.log('[ui-test] ERROR ' + (e && e.stack ? e.stack : e));
        }
        app.exit(0);
      }, Number(process.env.GOEXPLORER_UI_TEST_DELAY || 3000));
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
        createTab();
      }
    });
  });

  app.on('before-quit', () => downloads.stop());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
