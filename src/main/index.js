/**
 * Go Explorer 主进程
 * 职责：窗口 / 标签页 / 导航 / IPC / 下载服务 / 引擎调度
 * 兼容：Electron 45（x64 标准版，WebContentsView）与 Electron 22（x86 轻量版 / Win7 兼容版，BrowserView）
 */
const electron = require('electron');
const { app, BrowserWindow, BrowserView, ipcMain, session, Menu, shell, dialog, clipboard } = electron;
const WebContentsView = electron.WebContentsView; // Electron 22 上为 undefined
const USE_WCV = typeof WebContentsView === 'function';
const path = require('path');
const fs = require('fs');
// 便携化数据目录：所有用户数据与缓存（配置、书签、历史、插件、Local Storage、Cache、下载等）
// 一律放在应用自身目录下的 data 中，不往 AppData / C 盘用户目录写入任何内容。
//   · 打包版：<安装目录>/data
//   · 源码运行：<源码根目录>/data
const APP_DATA_DIR = app.isPackaged
  ? path.join(path.dirname(app.getPath('exe')), 'data')
  : path.join(__dirname, '..', '..', 'data');
if (!process.env.GOEXPLORER_DEMO) {
  try { fs.mkdirSync(APP_DATA_DIR, { recursive: true }); } catch (_) { /* ignore */ }
  app.setPath('userData', APP_DATA_DIR);
  try { app.setPath('sessionData', APP_DATA_DIR); } catch (_) { /* Electron 旧版本无此路径项 */ }
  try { app.setPath('crashDumps', path.join(APP_DATA_DIR, 'crashDumps')); } catch (_) { /* ignore */ }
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
const history = require('./history');
const bookmarks = require('./bookmarks');
const { SEARCH_ENGINES, DEFAULT_ENGINE_ID, getEngine, buildSearchURL } = require('../shared/search-engines');
const i18n = require('../shared/i18n');
const { buildNewTabDataURL } = require('../shared/newtab-template');

// 启动时应用已保存的语言
i18n.setLocale(getConfig().language || 'zh-CN');

const TOOLBAR_HEIGHT = 84; // 标签栏 40 + 地址栏 44，与 CSS 保持一致
const GAME_CODE_RE = /^goexplore>_<game$/i;          // 彩蛋口令：输入后当前页变成离线小游戏
const GAME_URL = 'goexplorer://game';
const ZOOM_LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const ERROR_PAGE_NAME = 'error.html';

let mainWindow = null;
let tabs = [];          // { id, view, wc, title, url, loading, favicon, zoom, isNewTab, game, error, errorUrl, crashed }
let activeId = null;
let seq = 0;
let overlayActive = false; // 设置/下载面板打开时，隐藏原生网页视图避免遮挡 UI
let popupWin = null; // 浮动菜单窗口（搜索引擎下拉 / 插件菜单），独立小窗浮在网页之上，不隐藏页面
let popupMode = ''; // 'engine' | 'ext' | 'download'
let popupLastClosedMode = '';
let popupLastClosedAt = 0;
let pendingSave = null;    // 等待用户在下载面板选择保存方式的请求 { url, wc, filename }

const downloads = new DownloadService();

function newId() { return `t${++seq}-${Date.now().toString(36)}`; }
function getTab(id) { return tabs.find((t) => t.id === id) || null; }
function getActive() { return getTab(activeId); }

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  if (popupWin && !popupWin.isDestroyed() && !popupWin.webContents.isDestroyed()) {
    popupWin.webContents.send(channel, payload);
  }
}
function broadcastTabs() {
  broadcast('tabs:state', {
    tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, loading: t.loading, favicon: t.favicon })),
    activeId,
  });
}
function broadcastHistory() { broadcast('history:changed'); }
function broadcastBookmarks() { broadcast('bookmarks:changed'); }
function toast(text) { broadcast('ui:toast', String(text == null ? '' : text)); }

// 把 magnet 链接交给下载服务（地址栏 / 搜索框 / 网页链接 / 新窗口请求统一入口）
function startMagnetDownload(url) {
  const raw = String(url || '').trim();
  if (!/^magnet:\?/i.test(raw)) return;
  createDownload(raw).then(() => {
    toast(i18n.t('toast.magnetAdded') || '已添加磁力下载任务');
  }).catch((err) => {
    console.warn('[磁力] 添加失败:', err && err.message);
    toast((i18n.t('toast.magnetFailed') || '磁力链接无效') + '：' + ((err && err.message) || ''));
  });
}

// Electron 45+ 推荐 navigationHistory，旧版本回退到 canGoBack/canGoForward
function canGo(wc, dir) {
  try {
    const nh = wc.navigationHistory;
    if (nh && typeof nh[dir] === 'function') return nh[dir]();
  } catch (_) { /* ignore */ }
  return dir === 'canGoBack' ? wc.canGoBack() : wc.canGoForward();
}

// ---------- 原生视图（WebContentsView / BrowserView 自适应） ----------
function createView(preload) {
  const webPreferences = { contextIsolation: true, nodeIntegration: false, sandbox: false, zoomFactor: 1 };
  if (preload) webPreferences.preload = preload;
  const view = USE_WCV ? new WebContentsView({ webPreferences }) : new BrowserView({ webPreferences });
  try { view.setBackgroundColor('#ffffff'); } catch (_) { /* ignore */ }
  return view;
}
function attachView(view) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (USE_WCV) mainWindow.contentView.addChildView(view);
    else mainWindow.addBrowserView(view);
  } catch (e) { console.warn('[视图] 挂载失败:', e.message); }
}
function detachView(view) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (USE_WCV) mainWindow.contentView.removeChildView(view);
    else mainWindow.removeBrowserView(view);
  } catch (_) { /* ignore */ }
}
function destroyView(view) {
  try {
    if (view.webContents && !view.webContents.isDestroyed()) {
      if (typeof view.webContents.close === 'function') view.webContents.close();
      else view.webContents.destroy();
    }
  } catch (_) { /* ignore */ }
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
    icon: path.join(__dirname, '..', '..', 'assets', 'app.ico'), // 统一 Ge 标志
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      plugins: true, // 启用 Chromium 内置 PDF 阅读器（查看类插件使用）
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('resize', () => { closePopup(); updateBounds(); });
  mainWindow.on('move', () => { closePopup(); });
  mainWindow.on('minimize', () => { closePopup(); });
  mainWindow.on('maximize', () => { closePopup(); updateBounds(); });
  mainWindow.on('unmaximize', () => { closePopup(); updateBounds(); });
  mainWindow.on('enter-full-screen', () => { closePopup(); updateBounds(); notifyFullscreen(); });
  mainWindow.on('leave-full-screen', () => { closePopup(); updateBounds(); notifyFullscreen(); });
  mainWindow.on('closed', () => { closePopup(); mainWindow = null; });

  setupDownloadInterceptor();
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

// 统一处理所有 webContents 的新窗口请求与快捷键（只注册一次）
function setupContentsHooks() {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (url && /^magnet:\?/i.test(url)) startMagnetDownload(url);
      else if (url) createTab(url);
      return { action: 'deny' };
    });
    attachInputShortcuts(contents);
  });
}

// ---------- 标签页 ----------
function newTabDataURL() {
  const cfg = getConfig();
  const engine = getEngine(cfg.defaultSearchEngine);
  return buildNewTabDataURL({ shortcuts: cfg.shortcuts, engineUrl: engine.url, locale: cfg.language, theme: cfg.theme });
}

function safeLoadURL(wc, url) {
  try {
    const p = wc.loadURL(url);
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        const msg = String((err && err.message) || err);
        if (/ERR_ABORTED|\(-3\)/i.test(msg)) return; // 被新导航打断，正常现象
        console.warn('[导航] 加载失败:', url, msg);
      });
    }
  } catch (e) {
    console.warn('[导航] 加载异常:', url, e.message);
  }
}

function loadNewTab(tab) {
  tab.isNewTab = true; tab.game = false; tab.error = false; tab.errorUrl = ''; tab.internalRetries = 0;
  tab.url = 'about:newtab';
  safeLoadURL(tab.wc, newTabDataURL());
}

function loadGame(tab) {
  tab.isNewTab = false; tab.game = true; tab.error = false; tab.errorUrl = ''; tab.internalRetries = 0;
  tab.title = '小球闯迷宫';
  tab.url = GAME_URL;
  tab.zoom = 1;
  applyZoom(tab);
  const file = path.join(__dirname, '..', 'renderer', 'offline-game.html');
  try {
    const p = tab.wc.loadFile(file);
    if (p && p.catch) p.catch((err) => console.warn('[小游戏] 加载失败:', err.message));
  } catch (e) { console.warn('[小游戏] 加载异常:', e.message); }
  notifyTabs(); notifyNav();
}

function createTab(url, opts) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  opts = opts || {};
  // 磁力链接不在标签页里打开，直接交给下载服务
  if (url && /^magnet:\?/i.test(String(url).trim())) { startMagnetDownload(String(url).trim()); return null; }
  if (!opts.keepOverlay) resetOverlay();
  const id = newId();
  const isNewTab = !url;
  const view = createView(isNewTab ? path.join(__dirname, '..', 'preload', 'newtab.js') : path.join(__dirname, '..', 'preload', 'content.js'));
  const wc = view.webContents;
  const tab = {
    id, view, wc,
    title: isNewTab ? '新标签页' : '加载中…',
    url: url || 'about:newtab',
    loading: false, favicon: null, zoom: 1,
    isNewTab, game: false, error: false, errorUrl: '', crashed: 0, crashAt: 0, dead: false, internalRetries: 0, recreatedOnFail: false,
  };
  try { plugins.attachTab(wc); } catch (e) { console.warn('[插件] 挂载失败:', e.message); }
  bindTabEvents(tab);
  tabs.push(tab);
  if (tabs.length === 1) {
    activeId = id;
    attachView(view);
    updateBounds();
  } else {
    switchTab(id);
  }
  if (url) {
    if (isGameCode(url)) loadGame(tab);
    else { tab.isNewTab = false; safeLoadURL(wc, normalizeTarget(url)); }
  } else {
    loadNewTab(tab);
  }
  notifyTabs();
  notifyNav();
  if (url) notifyZoom();
  return id;
}

function isGameCode(input) {
  return GAME_CODE_RE.test(String(input || '').trim());
}

function normalizeTarget(url) {
  const raw = String(url || '').trim();
  if (/^(https?|file|data|about|magnet):/i.test(raw)) return raw;
  if (/^(localhost|127\.0\.0\.1|\[::1\])/i.test(raw)) return 'http://' + raw;
  if (/^[^\s]+\.[^\s]+$/.test(raw)) return 'https://' + raw;
  return buildSearchURL(raw, getConfig().defaultSearchEngine);
}

function bindTabEvents(tab) {
  const wc = tab.wc;
  // 事件只对“当前绑定且仍存活”的 webContents 生效；崩溃重建视图后旧 wc 的残余事件一律忽略
  const alive = () => tabs.includes(tab) && tab.wc === wc && !wc.isDestroyed();

  // 网站声明的 favicon，取尺寸最大的一个
  wc.on('page-favicon-updated', (_e, favicons) => {
    if (!favicons || !favicons.length) return;
    tab.favicon = favicons[favicons.length - 1];
    notifyTabs();
  });

  wc.on('did-start-loading', () => { if (!alive()) return; tab.loading = true; notifyTabs(); notifyNav(); });

  // 网页内直接跳转到 magnet: 链接（兜底；正常由 content.js 的点击拦截处理）
  wc.on('will-navigate', (e, u) => {
    if (!alive()) return;
    if (/^magnet:\?/i.test(String(u || ''))) {
      e.preventDefault();
      startMagnetDownload(String(u));
    }
  });
  wc.on('did-stop-loading', () => { if (!alive()) return; tab.loading = false; notifyTabs(); notifyNav(); });

  wc.on('did-navigate', (_e, u) => {
    if (!alive()) return;
    if (String(u).includes('/' + ERROR_PAGE_NAME)) {
      // 错误页：地址栏仍显示原来的网址
      tab.error = true;
      tab.url = tab.errorUrl || tab.url;
      notifyTabs(); notifyNav();
      return;
    }
    tab.error = false;
    if (String(u).startsWith('data:')) {
      tab.url = 'about:newtab'; tab.isNewTab = true;
    } else {
      tab.url = u;
      tab.isNewTab = false;
      tab.game = /offline-game\.html/i.test(u);
      if (/^https?:/i.test(u)) { history.add(u, tab.title); broadcastHistory(); }
    }
    applyZoom(tab);
    notifyTabs(); notifyNav();
  });

  wc.on('did-navigate-in-page', (_e, u, isMainFrame) => {
    if (!alive()) return;
    if (isMainFrame === false) return;
    if (String(u).startsWith('data:') || String(u).includes('/' + ERROR_PAGE_NAME)) return;
    tab.url = u;
    if (/^https?:/i.test(u)) { history.add(u, tab.title); broadcastHistory(); }
    notifyTabs(); notifyNav();
  });

  wc.on('page-title-updated', (_e, title) => {
    if (!alive()) return;
    if (tab.error) return; // 错误页不覆盖标签标题
    tab.title = title || tab.title;
    if (/^https?:/i.test(tab.url) && history.updateTitle(tab.url, title)) broadcastHistory();
    notifyTabs(); notifyNav();
  });

  wc.on('did-fail-load', (_e, code, desc, validatedURL, isMainFrame) => {
    if (!alive()) return;
    if (isMainFrame === false) return;          // 子框架（广告/内嵌）失败不影响整页
    if (code === -3 || code === -20) return;    // 用户取消 / 被客户端拦截
    const u = String(validatedURL || '');
    if (!u || /^(devtools:|chrome:|about:)/i.test(u)) return;
    if (u.includes('/' + ERROR_PAGE_NAME)) return; // 错误页自身失败不再递归
    if (tab.error) return;                      // 已经是错误页，避免循环
    if (/^(data:|file:)/i.test(u)) {
      // 内置页面（新标签页 / 离线小游戏 / 错误页）加载失败：短延迟重试，仍失败则重建视图
      retryInternalLoad(tab, wc, u, code, desc);
      return;
    }
    showTabError(tab, code, desc, u);
  });

  wc.on('did-finish-load', () => {
    if (!alive()) return;
    if (!tab.error) { tab.internalRetries = 0; tab.recreatedOnFail = false; }
    applyZoom(tab);
    if (tab.id === activeId) updateBounds(); // 保证当前标签视图尺寸正确
    notifyNav();
  });

  // 渲染进程异常退出（崩溃）自愈：重建该标签的 WebContentsView（而不是往已经死掉的 webContents 上重载），
  // 连续多次崩溃则停止重试并显示错误页，避免无限崩溃循环。
  wc.on('render-process-gone', (_e, details) => {
    if (!tabs.includes(tab) || tab.wc !== wc) return;
    const reason = details && details.reason;
    if (reason === 'clean-exit') return;
    console.warn('[标签] 渲染进程退出:', tab.id, reason, details && details.exitCode);
    const now = Date.now();
    if (!tab.crashAt || now - tab.crashAt > 10000) tab.crashed = 0; // 10 秒内连续崩溃才累计
    tab.crashAt = now;
    tab.crashed = (tab.crashed || 0) + 1;
    tab.dead = true;
    if (tab.crashed > 3) {
      tab.crashed = 0; tab.dead = false;
      setTimeout(() => {
        if (!tabs.includes(tab) || tab.wc !== wc) return;
        const target = tab.game ? GAME_URL : (tab.errorUrl || tab.url || 'about:newtab');
        showTabError(tab, -2, '渲染进程异常退出', target);
      }, 150);
      return;
    }
    setTimeout(() => {
      if (!tabs.includes(tab) || tab.wc !== wc) return;
      recreateTabView(tab);
      tab.dead = false;
      tab.internalRetries = 0;
      if (tab.isNewTab) { loadNewTab(tab); notifyTabs(); notifyNav(); }
      else if (tab.game) loadGame(tab);
      else if (tab.error && tab.errorUrl) showTabError(tab, -2, '渲染进程异常退出', tab.errorUrl);
      else if (/^https?:/i.test(tab.url)) safeLoadURL(tab.wc, tab.url);
      else { loadNewTab(tab); notifyTabs(); notifyNav(); }
    }, 250);
  });

  // Ctrl + 滚轮缩放
  wc.on('zoom-changed', (_e, dir) => {
    if (!alive()) return;
    zoomBy(tab, dir === 'in' ? 1 : -1);
  });

  wc.on('context-menu', (_e, params) => showContextMenu(tab, params));
}

// 重建标签页的原生视图（用于渲染进程崩溃后的自愈）
function recreateTabView(tab) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const wasActive = tab.id === activeId;
  const oldView = tab.view;
  const preload = path.join(__dirname, '..', 'preload', tab.isNewTab ? 'newtab.js' : 'content.js');
  const view = createView(preload);
  const wc = view.webContents;
  tab.view = view;
  tab.wc = wc;
  try { plugins.attachTab(wc); } catch (e) { console.warn('[插件] 重挂失败:', e.message); }
  bindTabEvents(tab);
  try { wc.setZoomFactor(tab.zoom || 1); } catch (_) { /* ignore */ }
  if (wasActive) detachView(oldView);
  if (wasActive) attachView(view);
  updateBounds();
  destroyView(oldView);
}

// 内置页面（新标签页 / 离线小游戏）加载失败：短延迟重试，随后重建视图重试，仍失败则显示错误页
function retryInternalLoad(tab, wc, u, code, desc) {
  if (tab.dead || !tabs.includes(tab) || tab.wc !== wc) return;
  tab.internalRetries = (tab.internalRetries || 0) + 1;
  const attempt = tab.internalRetries;
  if (attempt > 2) {
    if (!tab.recreatedOnFail) {
      tab.recreatedOnFail = true;
      tab.error = false;
      recreateTabView(tab);
      if (tab.game) loadGame(tab);
      else { loadNewTab(tab); notifyTabs(); notifyNav(); }
      return;
    }
    tab.recreatedOnFail = false;
    showTabError(tab, code, desc, tab.game ? GAME_URL : 'about:newtab');
    return;
  }
  setTimeout(() => {
    if (!tabs.includes(tab) || tab.wc !== wc || wc.isDestroyed() || tab.dead) return;
    if (tab.game) loadGame(tab);
    else { loadNewTab(tab); notifyTabs(); notifyNav(); }
  }, 300 * attempt);
}

function showTabError(tab, code, desc, url) {
  tab.error = true; tab.errorUrl = url || tab.url; tab.title = '无法访问此网站'; tab.loading = false;
  tab.internalRetries = 0; tab.recreatedOnFail = false;
  try {
    const p = tab.wc.loadFile(path.join(__dirname, '..', 'renderer', ERROR_PAGE_NAME), {
      query: { url: String(url || ''), code: String(code), desc: String(desc || '') },
    });
    if (p && p.catch) p.catch(() => {});
  } catch (_) { /* ignore */ }
  notifyTabs(); notifyNav();
}

function switchTab(id) {
  const tab = getTab(id);
  if (!tab || id === activeId) return;
  const prev = getActive();
  if (prev) detachView(prev.view);
  activeId = id;
  attachView(tab.view);
  updateBounds();
  applyZoom(tab);
  notifyTabs();
  notifyNav();
  notifyZoom();
}

function closeTab(id) {
  const idx = tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = tabs[idx];
  const wasActive = tab.id === activeId;
  if (wasActive) detachView(tab.view);
  destroyView(tab.view);
  tabs.splice(idx, 1);
  if (tabs.length === 0) {
    activeId = null;
    createTab();
    return;
  }
  if (wasActive) {
    const next = tabs[Math.min(idx, tabs.length - 1)];
    activeId = null;
    switchTab(next.id);
  } else {
    notifyTabs();
  }
}

function updateBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [w, h] = mainWindow.getSize();
  // BrowserView / WebContentsView 是原生子窗口，层级高于渲染进程 DOM。面板打开时缩到 0，
  // 否则设置面板/下载面板会被网页遮住；所有标签统一设置，切换标签时尺寸始终正确。
  const b = overlayActive
    ? { x: 0, y: TOOLBAR_HEIGHT, width: 0, height: 0 }
    : { x: 0, y: TOOLBAR_HEIGHT, width: Math.max(0, w), height: Math.max(0, h - TOOLBAR_HEIGHT) };
  for (const t of tabs) {
    try { t.view.setBounds(b); } catch (_) { /* ignore */ }
  }
}

function setOverlay(on) {
  const next = !!on;
  if (next === overlayActive) return;
  overlayActive = next;
  updateBounds();
}

// 由主进程主动收起面板（新建/切换标签、地址栏导航、打开小游戏时），避免遮罩状态与视图可见性错位
function resetOverlay() {
  closePopup();
  if (!overlayActive) return;
  overlayActive = false;
  updateBounds();
  broadcast('ui:overlay-reset');
}

// ---------- 浮动菜单窗口（独立小窗，页面保持可见，不被原生网页视图遮挡） ----------
function notifyPopupState() {
  broadcast('ui:popup-state', { mode: popupWin ? popupMode : '', open: !!popupWin });
}

// 浮动窗口尺寸：搜索引擎下拉 / 插件菜单 / 下载面板
const POPUP_WIDTH = { engine: 284, ext: 336, download: 404 };
function normalizePopupMode(m) { return m === 'ext' || m === 'download' ? m : 'engine'; }
function clampPopupHeight(mode, h) {
  const n = Math.round(Number(h) || 0);
  if (mode === 'download') return Math.max(160, Math.min(660, n || 480));
  return Math.max(72, Math.min(540, n || (mode === 'ext' ? 420 : 500)));
}

function closePopup() {
  const w = popupWin;
  if (!w) return;
  const mode = popupMode;
  popupWin = null;
  popupMode = '';
  // 关闭下载面板时放弃未决的保存询问
  if (mode === 'download' && pendingSave) pendingSave = null;
  popupLastClosedMode = mode;
  popupLastClosedAt = Date.now();
  try { if (!w.isDestroyed()) w.close(); } catch (_) { /* ignore */ }
  notifyPopupState();
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus(); } catch (_) { /* ignore */ }
}

function openPopup(mode, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (popupWin) closePopup();
  const p = Object.assign({}, payload || {});
  const width = POPUP_WIDTH[mode] || 284;
  const height = clampPopupHeight(mode, p.height);
  const mb = mainWindow.getContentBounds();
  const wa = electron.screen.getDisplayMatching(mb).workArea;
  let x = Math.round(mb.x + Number(p.right || mb.width) - width);
  let y = Math.round(mb.y + Number(p.bottom || 84) + 6);
  x = Math.min(Math.max(x, wa.x + 8), wa.x + wa.width - width - 8);
  y = Math.min(Math.max(y, wa.y + 8), wa.y + wa.height - height - 8);
  let win;
  try {
    win = new BrowserWindow({
      parent: mainWindow, x, y, width, height, frame: false, transparent: true, backgroundColor: '#00000000',
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, hasShadow: false, show: false,
      webPreferences: { preload: path.join(__dirname, '..', 'preload', 'popup.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    });
  } catch (e) { console.warn('[popup] 创建菜单窗口失败:', e.message); return; }
  popupWin = win;
  popupMode = mode;
  try { win.setMenu && win.setMenu(null); } catch (_) {}
  win.loadFile(path.join(__dirname, '..', 'renderer', 'popup.html'));
  let shown = false;
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (win.isDestroyed()) return;
      try { win.webContents.executeJavaScript('window.__popupRender && window.__popupRender(' + JSON.stringify(Object.assign({ mode }, p)) + ')').catch(() => {}); } catch (_) {}
      if (!shown) { shown = true; try { win.show(); win.focus(); } catch (_) {} notifyPopupState(); }
    }, 0);
  });
  win.on('blur', () => { if (popupWin === win) closePopup(); });
  win.on('closed', () => {
    if (popupWin === win) {
      const m = popupMode;
      popupWin = null; popupMode = '';
      popupLastClosedMode = m; popupLastClosedAt = Date.now();
      notifyPopupState();
    }
  });
  notifyPopupState();
}

function updatePopup(mode, payload) {
  if (!popupWin || popupMode !== mode || !payload || popupWin.isDestroyed()) return;
  const fn = mode === 'download' ? '__popupUpdate' : '__popupRender';
  try {
    popupWin.webContents.executeJavaScript('window.' + fn + ' && window.' + fn + '(' + JSON.stringify(Object.assign({ mode }, payload)) + ')').catch(() => {});
  } catch (_) {}
}

// 下载面板按内容自适应高度（保持顶部位置，底部不超出屏幕）
function resizePopup(height) {
  const w = popupWin;
  if (!w || w.isDestroyed() || popupMode !== 'download') return;
  const h = clampPopupHeight('download', height);
  let b;
  try { b = w.getBounds(); } catch (_) { return; }
  if (Math.abs(b.height - h) < 2) return;
  let y = b.y;
  try {
    const wa = electron.screen.getDisplayMatching(b).workArea;
    if (y + h > wa.y + wa.height - 8) y = Math.max(wa.y + 8, wa.y + wa.height - h - 8);
  } catch (_) { /* ignore */ }
  try { w.setBounds({ x: b.x, y, width: b.width, height: h }); } catch (_) { /* ignore */ }
}

// ---------- 缩放 / 全屏 ----------
function applyZoom(tab) {
  try { tab.wc.setZoomFactor(tab.zoom || 1); } catch (_) { /* ignore */ }
}
function nearestZoomIndex(z) {
  let best = 0, diff = Infinity;
  ZOOM_LEVELS.forEach((v, i) => { const d = Math.abs(v - z); if (d < diff) { diff = d; best = i; } });
  return best;
}
function setTabZoom(tab, z) {
  if (!tab) return;
  const factor = Math.min(5, Math.max(0.25, Math.round(Number(z) * 100) / 100 || 1));
  tab.zoom = factor;
  applyZoom(tab);
  notifyZoom();
  notifyNav();
}
function zoomBy(tab, dir) {
  if (!tab) return;
  const i = nearestZoomIndex(tab.zoom || 1);
  const nextIdx = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, i + dir));
  setTabZoom(tab, ZOOM_LEVELS[nextIdx]);
}
function toggleFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
}
function notifyFullscreen() {
  const on = !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen());
  broadcast('ui:fullscreen', { fullscreen: on });
}
function notifyZoom() {
  const tab = getActive();
  broadcast('ui:zoom', { zoom: tab ? tab.zoom : 1, percent: Math.round((tab ? tab.zoom : 1) * 100), fullscreen: !!(mainWindow && mainWindow.isFullScreen()) });
}

function reloadTab(t) {
  if (!t || !t.wc || t.wc.isDestroyed()) return;
  if (t.error) {
    const u = t.errorUrl || t.url;
    t.error = false;
    if (isGameCode(u) || u === GAME_URL) { loadGame(t); return; }
    if (!u || u === 'about:newtab') { loadNewTab(t); notifyTabs(); notifyNav(); return; }
    safeLoadURL(t.wc, u);
    return;
  }
  try { t.wc.reload(); } catch (_) { /* ignore */ }
}

function navigate(input) {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) return;
  const tab = getActive();
  if (!tab) return;
  resetOverlay();
  if (isGameCode(raw)) { loadGame(tab); return; }
  // 磁力链接：不导航，直接交给下载服务开始 BT 下载
  if (/^magnet:\?/i.test(raw)) { startMagnetDownload(raw); return; }
  if (raw === 'about:newtab') { loadNewTab(tab); notifyTabs(); notifyNav(); return; }
  if (/^goexplorer:\/\/game\/?$/i.test(raw)) { loadGame(tab); return; }
  const target = normalizeTarget(raw);
  if (!target) return;
  tab.isNewTab = false;
  safeLoadURL(tab.wc, target);
}

// ---------- 通知渲染进程 ----------
function notifyTabs() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  broadcastTabs();
}

function notifyNav() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const tab = getActive();
  if (!tab) return;
  const wc = tab.wc;
  let canBack = false, canForward = false;
  try { canBack = canGo(wc, 'canGoBack'); canForward = canGo(wc, 'canGoForward'); } catch (_) {}
  mainWindow.webContents.send('nav:state', {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    canBack,
    canForward,
    zoom: tab.zoom || 1,
    fullscreen: !!(mainWindow && mainWindow.isFullScreen()),
    bookmarked: /^https?:/i.test(tab.url) ? !!bookmarks.find(tab.url) : false,
  });
}

// ---------- 右键菜单 ----------
function showContextMenu(tab, params) {
  const wc = tab.wc;
  const template = [
    { label: i18n.t('menu.context.back'), enabled: canGo(wc, 'canGoBack'), click: () => wc.goBack() },
    { label: i18n.t('menu.context.forward'), enabled: canGo(wc, 'canGoForward'), click: () => wc.goForward() },
    { label: i18n.t('menu.context.reload'), click: () => wc.reload() },
    { type: 'separator' },
  ];
  if (params.linkURL) {
    template.push({ label: i18n.t('menu.context.openNewTab'), click: () => createTab(params.linkURL) });
    template.push({ label: i18n.t('menu.context.copyLink'), click: () => clipboardWriteText(params.linkURL) });
  }
  if (params.mediaType === 'image' && params.srcURL) {
    template.push({ type: 'separator' });
    template.push({
      label: i18n.t('menu.context.saveImage'),
      click: () => requestSave(params.srcURL, wc).catch(reportDownloadError),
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
  if (/^https?:/i.test(tab.url)) {
    const added = !!bookmarks.find(tab.url);
    template.push({
      label: added ? i18n.t('menu.context.removeBookmark') : i18n.t('menu.context.addBookmark'),
      click: () => {
        if (added) { const b = bookmarks.find(tab.url); if (b) { bookmarks.remove(b.id); broadcastBookmarks(); notifyNav(); } }
        else { bookmarks.add(tab.url, tab.title); broadcastBookmarks(); notifyNav(); }
      },
    });
    template.push({ type: 'separator' });
  }
  template.push({ label: i18n.t('menu.context.inspect'), click: () => wc.openDevTools({ mode: 'detach' }) });
  Menu.buildFromTemplate(template).popup();
}

function clipboardWriteText(text) {
  clipboard.writeText(text);
}

// ---------- 下载 ----------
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
  const src = wc || getActive()?.wc;
  if (wc && wc.isDestroyed && wc.isDestroyed()) throw new Error('原页面已关闭，请重新另存为');
  const saveDir = opts.dir || undefined;
  let task;
  if (/^https?:\/\//i.test(url)) {
    task = await downloads.create({ url, filename: filename || undefined, saveDir });
  } else if (/^magnet:\?/i.test(url)) {
    // 磁力链接（BitTorrent）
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
  broadcast('download:changed');
  if (opts.notify !== false) broadcast('download:started', { id: task.id });
  watchDownloadCompletion(task, { openAfter: !!opts.openAfter });
  return task;
}

// 把下载记录补上文件存在状态与扩展名，供界面决定可用操作
function decorateDownload(rec) {
  if (!rec || typeof rec !== 'object') return rec;
  const savePath = rec.savePath || '';
  let exists = false;
  try { exists = !!savePath && fs.existsSync(savePath); } catch (_) { exists = false; }
  const ext = (path.extname(rec.filename || '') || '').toLowerCase();
  return { ...rec, exists, ext };
}

// 监听任务结束：按需打开文件（「打开」选项）或命中「始终打开这种类型的文件」
function watchDownloadCompletion(task, opts = {}) {
  if (!task || !task.id) return;
  const maybeOpen = (rec) => {
    if (!rec || !rec.savePath) return;
    const ext = (path.extname(rec.filename || '') || '').toLowerCase();
    const auto = Array.isArray(getConfig().autoOpenTypes) ? getConfig().autoOpenTypes : [];
    const shouldOpen = opts.openAfter || (ext && auto.includes(ext));
    if (!shouldOpen) return;
    if (opts.openAfter && !fs.existsSync(rec.savePath)) return;
    shell.openPath(rec.savePath).catch((e) => console.warn('[下载] 打开文件失败:', e.message));
  };
  if (task.status === 'completed') { maybeOpen(task); return; }
  let tries = 0;
  const timer = setInterval(async () => {
    if (++tries > 7200) { clearInterval(timer); return; }
    try {
      let cur = null;
      try { cur = await downloads.get(task.id); } catch (_) { /* 可能已移入历史 */ }
      if (cur) {
        if (cur.status === 'completed') { clearInterval(timer); maybeOpen(cur); }
        else if (cur.status === 'error' || cur.status === 'canceled') clearInterval(timer);
        return;
      }
      const hist = await downloads.history();
      const rec = (hist || []).find((r) => r.id === task.id);
      clearInterval(timer);
      if (rec && rec.status === 'completed') maybeOpen(rec);
    } catch (_) { clearInterval(timer); }
  }, 500);
}

async function resolveDownload(id) {
  if (!id) return null;
  try {
    const cur = await downloads.get(id);
    if (cur && cur.id) return cur;
  } catch (_) { /* 可能已移入历史 */ }
  try {
    const hist = await downloads.history();
    const rec = (hist || []).find((r) => r.id === id);
    if (rec) return rec;
  } catch (_) { /* ignore */ }
  return null;
}

// 打开下载记录 / 任务对应的文件
async function openDownloadTarget(id) {
  const rec = await resolveDownload(id);
  const savePath = rec && rec.savePath;
  if (!savePath) return { ok: false, error: i18n.t('download.error.noFile') || '找不到下载的文件' };
  try {
    if (!fs.existsSync(savePath)) return { ok: false, missing: true, error: i18n.t('download.error.missing') || '文件已被移动或删除' };
    const err = await shell.openPath(savePath);
    return { ok: !err, error: err || '' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 在系统文件管理器中定位文件（文件不存在时退回到所在目录）
async function showDownloadInFolder(id) {
  const rec = await resolveDownload(id);
  const savePath = rec && rec.savePath;
  if (!savePath) return { ok: false, error: i18n.t('download.error.noFile') || '找不到下载的文件' };
  try {
    if (fs.existsSync(savePath)) {
      shell.showItemInFolder(savePath);
      return { ok: true };
    }
    const dir = path.dirname(savePath);
    if (fs.existsSync(dir)) {
      const err = await shell.openPath(dir);
      return { ok: !err, error: err || '' };
    }
    return { ok: false, missing: true, error: i18n.t('download.error.missing') || '文件已被移动或删除' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 删除已下载的文件并移除记录（文件先放入回收站，失败再直接删除）
async function deleteDownloadFile(id) {
  const rec = await resolveDownload(id);
  if (!rec) return { ok: false, error: i18n.t('download.error.noRecord') || '下载记录不存在' };
  const savePath = rec.savePath || '';
  try {
    if (savePath && fs.existsSync(savePath)) {
      try {
        await shell.trashItem(savePath);
      } catch (_) {
        fs.unlinkSync(savePath);
      }
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
  try {
    const r = await downloads.removeHistory(id);
    broadcast('download:changed');
    return { ok: true, removed: !!(r && r.removed) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 读取下载记录，供删除/重试等操作回查
async function downloadHistoryList() {
  try { return (await downloads.history()).map(decorateDownload); } catch (_) { return []; }
}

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

// 用户选择「另存为…」/ 手动输入链接 / 重新下载：先弹出下载面板询问「打开 / 另存为 / 保存」
async function requestSave(url, wc, filenameOverride, opts = {}) {
  if (!url) return;
  let filename = filenameOverride || '';
  if (!filename && !opts.keepServerName) filename = await suggestFilename(url, wc).catch(() => '');
  let displayName = filename || opts.displayName || '';
  if (!displayName) {
    try {
      const base = decodeURIComponent(path.posix.basename(new URL(url).pathname || ''));
      displayName = base && base !== '/' ? base : '';
    } catch (_) { displayName = ''; }
  }
  pendingSave = { url, wc, filename, displayName };
  const askInfo = { filename: displayName, mode: opts.mode || 'image' };
  // 下载面板（浮动窗口）已打开时直接问它，避免主页抢占焦点导致弹窗关闭
  if (popupWin && !popupWin.isDestroyed() && popupMode === 'download') {
    try { popupWin.webContents.send('download:ask', askInfo); return; } catch (_) { /* ignore */ }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    mainWindow.webContents.send('download:ask', askInfo);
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
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    const key = String(input.key || '');
    const lower = key.toLowerCase();
    const active = getActive();

    // 全屏
    if (key === 'F11' && !mod && !input.alt && !input.shift) {
      event.preventDefault(); toggleFullscreen(); return;
    }
    if (key === 'Escape' && mainWindow.isFullScreen() && !mod) {
      event.preventDefault(); mainWindow.setFullScreen(false); return;
    }
    if (key === 'F5' || (mod && lower === 'r')) {
      if (active) active.wc.reload();
      event.preventDefault(); return;
    }
    if (mod && !input.alt && lower === 't') { createTab(); event.preventDefault(); return; }
    if (mod && !input.alt && lower === 'w') { if (activeId) closeTab(activeId); event.preventDefault(); return; }
    if (mod && !input.alt && lower === 'l') { broadcast('ui:focus-address'); event.preventDefault(); return; }
    if (mod && !input.alt && lower === 'd') {
      if (active && /^https?:/i.test(active.url)) {
        const added = bookmarks.add(active.url, active.title);
        if (added && added.ok) { broadcastBookmarks(); notifyNav(); }
      }
      event.preventDefault(); return;
    }
    if (mod && !input.alt && (key === '=' || key === '+' || key === 'Add')) { zoomBy(active, 1); event.preventDefault(); return; }
    if (mod && !input.alt && (key === '-' || key === '_' || key === 'Subtract')) { zoomBy(active, -1); event.preventDefault(); return; }
    if (mod && !input.alt && (key === '0' || key === 'Numpad0')) { setTabZoom(active, 1); event.preventDefault(); return; }
    if (mod && !input.alt && lower === 'home') { navigate(getConfig().homepage); event.preventDefault(); return; }
    if (mod && !input.alt && !input.shift && /^[1-8]$/.test(key)) {
      const t = tabs[Number(key) - 1]; if (t) switchTab(t.id);
      event.preventDefault(); return;
    }
    if (mod && !input.alt && key === '9') {
      const t = tabs[tabs.length - 1]; if (t) switchTab(t.id);
      event.preventDefault(); return;
    }
    if (mod && key === 'Tab') {
      if (tabs.length > 1) {
        const i = tabs.findIndex((t) => t.id === activeId);
        const n = (i + (input.shift ? -1 : 1) + tabs.length) % tabs.length;
        switchTab(tabs[n].id);
      }
      event.preventDefault(); return;
    }
    if (input.alt && !mod && key === 'ArrowLeft') { if (active) active.wc.goBack(); event.preventDefault(); return; }
    if (input.alt && !mod && key === 'ArrowRight') { if (active) active.wc.goForward(); event.preventDefault(); return; }
  });
}

// ---------- 下载拦截 ----------
function setupDownloadInterceptor() {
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

// ---------- 清除浏览数据 ----------
function cutoffForRange(range) {
  const now = Date.now();
  switch (range) {
    case 'hour': return now - 3600 * 1000;
    case 'day': return now - 24 * 3600 * 1000;
    case 'week': return now - 7 * 24 * 3600 * 1000;
    default: return 0; // 全部时间
  }
}

async function clearBrowsingData(opts) {
  const o = opts || {};
  const range = o.range || 'all';
  const cutoff = cutoffForRange(range);
  const en = i18n.getLocale() === 'en-US';
  const labels = [];
  if (o.history) labels.push(en ? 'Browsing history' : '浏览历史记录');
  if (o.downloads) labels.push(en ? 'Download history' : '下载记录');
  if (o.bookmarks) labels.push(en ? 'Bookmarks' : '收藏夹');
  if (o.cookies) labels.push(en ? 'Cookies and site data' : 'Cookie 和站点数据');
  if (o.cache) labels.push(en ? 'Cached files' : '缓存的图片和文件');
  if (!labels.length) return { ok: false, canceled: true, empty: true };

  const res = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: [i18n.t('privacy.clearBtn'), i18n.t('common.cancel')],
    defaultId: 1,
    cancelId: 1,
    title: i18n.t('privacy.title'),
    message: i18n.t('privacy.confirmTitle'),
    detail: labels.map((x) => '· ' + x).join('\n') + (range === 'all'
      ? (en ? '\n\nTime range: All time' : '\n\n时间范围：全部时间')
      : (en ? '\n\nOnly history / downloads in the selected time range are cleared (cookies and cache are always cleared in full).' : '\n\n仅清除所选时间范围内的历史与下载记录（Cookie 与缓存始终全部清除）。')),
  });
  if (res.response !== 0) return { ok: false, canceled: true };

  const counts = {};
  if (o.history) counts.history = history.clearRange(cutoff);
  if (o.downloads) {
    try { const r = await downloads.clearHistory(cutoff); counts.downloads = (r && r.removed) || 0; } catch (_) { counts.downloads = 0; }
  }
  if (o.bookmarks) counts.bookmarks = bookmarks.clear();
  if (o.cookies) {
    try {
      await session.defaultSession.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'cachestorage', 'serviceworkers', 'shadercache', 'filesystem', 'appcache'] });
      counts.cookies = true;
    } catch (_) { counts.cookies = false; }
  }
  if (o.cache) {
    try { await session.defaultSession.clearCache(); counts.cache = true; } catch (_) { counts.cache = false; }
  }
  broadcastHistory(); broadcastBookmarks(); broadcast('download:changed');
  notifyNav();
  return { ok: true, counts };
}

// ---------- IPC ----------
function registerIPC() {
  // UI 遮罩状态（用于隐藏原生网页视图）
  ipcMain.on('ui:overlay', (_e, on) => setOverlay(on));

  // 浮动菜单窗口（搜索引擎 / 插件菜单）
  ipcMain.on('popup:toggle', (_e, req) => {
    const mode = normalizePopupMode(req && req.mode);
    if (popupWin) {
      if (popupMode === mode) { closePopup(); return; }
      closePopup();
    } else if (mode === popupLastClosedMode && Date.now() - popupLastClosedAt < 300) {
      // 点击触发按钮时：先因失焦关闭再触发 click，避免刚关闭又立刻重新打开
      return;
    }
    openPopup(mode, (req && req.payload) || {});
  });
  // 打开（不切换）浮动窗口：已打开时原地更新内容，用于新下载 / 保存询问等主进程侧触发的场景
  ipcMain.on('popup:open', (_e, req) => {
    const mode = normalizePopupMode(req && req.mode);
    const payload = (req && req.payload) || {};
    if (popupWin && popupMode === mode) { updatePopup(mode, payload); return; }
    openPopup(mode, payload);
  });
  ipcMain.on('popup:close', () => closePopup());
  ipcMain.on('popup:update', (_e, payload) => updatePopup('ext', payload));
  ipcMain.on('popup:event', (_e, ev) => {
    if (!ev || !ev.type) return;
    const type = String(ev.type);
    if (type === 'close') { closePopup(); return; }
    if (type === 'resize') { resizePopup(ev.height); return; }
    if (type === 'ext-pin') { broadcast('ui:popup-event', { type, id: ev.id, mode: popupMode }); return; }
    const mode = popupMode;
    if (popupWin) closePopup();
    broadcast('ui:popup-event', { type, id: ev.id, mode });
  });

  // 窗口控制
  ipcMain.on('app:minimize', () => mainWindow?.minimize());
  ipcMain.on('app:maximize', () => {
    if (!mainWindow) return;
    mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  });
  ipcMain.on('app:close', () => mainWindow?.close());
  ipcMain.on('window:toggle-fullscreen', () => toggleFullscreen());
  ipcMain.handle('window:state', () => ({ fullscreen: !!(mainWindow && mainWindow.isFullScreen()), maximized: !!(mainWindow && mainWindow.isMaximized()) }));

  // 缩放
  ipcMain.handle('zoom:get', () => { const t = getActive(); return { zoom: t ? t.zoom : 1, percent: Math.round((t ? t.zoom : 1) * 100), fullscreen: !!(mainWindow && mainWindow.isFullScreen()) }; });
  ipcMain.on('zoom:set', (_e, action) => {
    const tab = getActive();
    if (!tab) return;
    if (action === 'in') zoomBy(tab, 1);
    else if (action === 'out') zoomBy(tab, -1);
    else if (action === 'reset') setTabZoom(tab, 1);
    else if (typeof action === 'number' && isFinite(action)) setTabZoom(tab, action);
  });

  // 标签
  ipcMain.on('tab:new', (_e, url) => createTab(url));
  ipcMain.on('tab:close', (_e, id) => closeTab(id));
  ipcMain.on('tab:switch', (_e, id) => { resetOverlay(); switchTab(id); });
  ipcMain.handle('tabs:list', () => tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, loading: t.loading, favicon: t.favicon })));

  // 导航
  ipcMain.on('nav:go', (_e, input) => navigate(input));
  ipcMain.on('nav:back', () => { const t = getActive(); if (t) try { t.wc.goBack(); } catch (_) {} });
  ipcMain.on('nav:forward', () => { const t = getActive(); if (t) try { t.wc.goForward(); } catch (_) {} });
  ipcMain.on('nav:reload', () => reloadTab(getActive()));
  ipcMain.on('page:retry', (e) => {
    const tab = tabs.find((t) => t.wc && !t.wc.isDestroyed() && t.wc.id === e.sender.id);
    if (tab) reloadTab(tab);
  });
  ipcMain.on('nav:stop', () => { const t = getActive(); if (t) try { t.wc.stop(); } catch (_) {} });
  ipcMain.on('nav:home', () => navigate(getConfig().homepage));

  // 彩蛋小游戏：新标签页搜索框输入口令时由渲染进程触发
  ipcMain.on('game:open', () => { const t = getActive(); if (t) { resetOverlay(); loadGame(t); } });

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

  // 收藏夹
  ipcMain.handle('bookmarks:list', (_e, query) => bookmarks.list(query));
  ipcMain.handle('bookmarks:add', (_e, url, title) => {
    const res = bookmarks.add(url, title);
    if (res && res.ok) broadcastBookmarks();
    notifyNav();
    return res;
  });
  ipcMain.handle('bookmarks:remove', (_e, id) => {
    const ok = bookmarks.remove(id);
    if (ok) broadcastBookmarks();
    notifyNav();
    return { ok };
  });
  ipcMain.handle('bookmarks:update', (_e, id, patch) => {
    const item = bookmarks.update(id, patch);
    if (item) broadcastBookmarks();
    return item;
  });
  ipcMain.handle('bookmarks:clear', () => {
    const n = bookmarks.clear();
    broadcastBookmarks(); notifyNav();
    return { ok: true, removed: n };
  });
  ipcMain.handle('bookmarks:current', () => {
    const t = getActive();
    return t ? { url: t.url, title: t.title, bookmarked: !!bookmarks.find(t.url) } : null;
  });

  // 历史记录
  ipcMain.handle('history:list', (_e, query, limit) => history.list(query, limit));
  ipcMain.handle('history:remove', (_e, id) => {
    const ok = history.remove(id);
    if (ok) broadcastHistory();
    return { ok };
  });
  ipcMain.handle('history:clear', () => {
    const n = history.clearRange(0);
    broadcastHistory();
    return { ok: true, removed: n };
  });

  // 关于页：当前版本内嵌内核信息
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
  ipcMain.handle('clipboard:read', () => { try { return clipboard.readText(); } catch (_) { return ''; } });
  ipcMain.on('clipboard:write', (_e, text) => { try { clipboard.writeText(String(text == null ? '' : text)); } catch (_) {} });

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
  ipcMain.handle('download:list', async () => {
    const list = await downloads.list().catch(() => []);
    return (list || []).map(decorateDownload);
  });
  ipcMain.handle('download:history', () => downloadHistoryList());
  ipcMain.handle('download:history-remove', async (_e, id) => {
    try { await downloads.removeHistory(id); broadcast('download:changed'); return { ok: true }; } catch (err) {
      if (/记录不存在/.test(err.message || '')) return { ok: true };
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('download:history-clear', async (_e, beforeMs) => {
    try { const r = await downloads.clearHistory(beforeMs || 0); broadcast('download:changed'); return r; } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('download:start', (_e, url) => createDownload(url));
  // 面板里手动输入链接：HTTP(S) 先询问保存方式，磁力直接开始
  ipcMain.handle('download:start-choice', async (_e, url) => {
    const raw = String(url || '').trim();
    if (!raw) return { ok: false, error: '无效的下载地址' };
    if (/^magnet:\?/i.test(raw)) {
      try { await createDownload(raw, undefined, null, { notify: false }); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
    }
    await requestSave(raw, null, '', { mode: 'manual', keepServerName: true });
    return { ok: true };
  });
  // 重新下载：同样询问保存方式
  ipcMain.handle('download:redownload', async (_e, payload) => {
    const url = String((payload && payload.url) || '').trim();
    if (!url) return { ok: false, error: '该记录没有可用的下载链接' };
    if (/^magnet:\?/i.test(url)) {
      try { await createDownload(url, undefined, null, { notify: false }); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
    }
    await requestSave(url, null, (payload && payload.filename) || '', { mode: 'redownload' });
    return { ok: true };
  });
  ipcMain.on('download:magnet', (_e, url) => startMagnetDownload(url));
  // 「打开 / 另存为 / 保存」选择
  ipcMain.handle('download:save-choice', async (_e, choice) => {
    const req = pendingSave;
    pendingSave = null;
    if (!req) return { ok: false, canceled: true };
    let dir;
    let filename = req.filename || undefined;
    let openAfter = false;
    if (choice === 'open') {
      dir = getConfig().downloadDir;
      openAfter = true;
    } else if (choice === 'save') {
      dir = app.getPath('downloads');
    } else if (choice === 'saveAs') {
      const defName = req.displayName || req.filename || 'download';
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
  ipcMain.handle('download:open', (_e, id) => openDownloadTarget(id));
  ipcMain.handle('download:open-file', (_e, id) => openDownloadTarget(id));
  ipcMain.handle('download:show-in-folder', (_e, id) => showDownloadInFolder(id));
  ipcMain.handle('download:delete-file', (_e, id) => deleteDownloadFile(id));
  ipcMain.handle('download:open-folder', async () => {
    try {
      const dir = getConfig().downloadDir;
      fs.mkdirSync(dir, { recursive: true });
      const err = await shell.openPath(dir);
      return { ok: !err, error: err || '' };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('download:set-auto-open', (_e, ext, on) => {
    const e = String(ext || '').toLowerCase();
    if (!/^\.[a-z0-9]{1,15}$/.test(e)) return { ok: false, error: '无效的文件类型' };
    const set = new Set((getConfig().autoOpenTypes || []).map((x) => String(x).toLowerCase()));
    if (on) set.add(e); else set.delete(e);
    const list = Array.from(set);
    saveConfig({ autoOpenTypes: list });
    return { ok: true, autoOpenTypes: list };
  });
  ipcMain.handle('download:config', () => downloads.getConfig().catch(() => null));

  // 清除浏览数据
  ipcMain.handle('privacy:clear', (_e, opts) => clearBrowsingData(opts));
  ipcMain.handle('privacy:stats', async () => {
    const hCount = history.list('').length;
    let dCount = 0;
    try { dCount = (await downloads.history()).length; } catch (_) {}
    return { history: hCount, downloads: dCount, bookmarks: bookmarks.list('').length };
  });

  // 系统
  ipcMain.on('shell:open-external', (_e, url) => shell.openExternal(url));
  ipcMain.handle('dialog:choose-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });

  // 查看类插件：选择本地文件并读取内容（返回 dataUrl 供预览、文本内容供源码/文本查看）
  ipcMain.handle('dialog:pick-file', async (_e, opts) => {
    const o = opts || {};
    let filePath = '';
    if (process.env.GOEXPLORER_PICK_FILE) {
      // 自动化测试钩子：跳过系统文件对话框，直接读取指定路径（也可以是目录：按扩展名自动挑选文件）
      filePath = process.env.GOEXPLORER_PICK_FILE;
      try {
        if (fs.statSync(filePath).isDirectory()) {
          const allowed = (Array.isArray(o.extensions) ? o.extensions : [])
            .map((x) => String(x || '').replace(/^\./, '').toLowerCase());
          const hit = fs.readdirSync(filePath).find((n) => allowed.indexOf(path.extname(n).slice(1).toLowerCase()) >= 0);
          if (hit) filePath = path.join(filePath, hit);
        }
      } catch (_) { /* ignore */ }
    } else {
      const exts = (Array.isArray(o.extensions) ? o.extensions : [])
        .map((x) => String(x || '').replace(/^\./, '').toLowerCase()).filter(Boolean);
      const filters = [];
      if (exts.length) filters.push({ name: o.label || i18n.t('viewer.fileFilter') || '支持的文件', extensions: exts });
      filters.push({ name: i18n.t('viewer.allFiles') || '所有文件', extensions: ['*'] });
      const res = await dialog.showOpenDialog(mainWindow, {
        title: o.title || i18n.t('viewer.pickTitle') || '选择要查看的文件',
        properties: ['openFile'],
        filters,
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
      filePath = res.filePaths[0];
    }
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile()) return { ok: false, error: i18n.t('viewer.notFile') || '不是有效的文件' };
      const maxBytes = Math.min(Math.max(Number(o.maxBytes) || 32 * 1024 * 1024, 1024), 256 * 1024 * 1024);
      if (st.size > maxBytes) {
        return { ok: false, error: i18n.t('viewer.tooLarge', (maxBytes / 1024 / 1024).toFixed(0), (st.size / 1024 / 1024).toFixed(1)) || '文件过大' };
      }
      const name = path.basename(filePath);
      const ext = path.extname(name).slice(1).toLowerCase();
      const mime = VIEWER_EXT_MIME[ext] || 'application/octet-stream';
      const buf = fs.readFileSync(filePath);
      const isText = VIEWER_TEXT_EXTS.has(ext) || /^text\//i.test(mime);
      return {
        ok: true, name, ext, size: st.size, mime,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        text: isText ? buf.toString('utf8') : undefined,
      };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  });
}

// 查看类插件读取本地文件时用到的扩展名 → MIME 映射
const VIEWER_EXT_MIME = {
  html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml',
  css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
  xml: 'application/xml', svg: 'image/svg+xml', md: 'text/markdown', markdown: 'text/markdown',
  txt: 'text/plain', log: 'text/plain', ini: 'text/plain', conf: 'text/plain', cfg: 'text/plain',
  yaml: 'text/plain', yml: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values',
  ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', py: 'text/plain', java: 'text/plain',
  c: 'text/plain', h: 'text/plain', cpp: 'text/plain', hpp: 'text/plain', cs: 'text/plain',
  go: 'text/plain', rs: 'text/plain', php: 'text/plain', rb: 'text/plain', sh: 'text/plain',
  bat: 'text/plain', cmd: 'text/plain', ps1: 'text/plain', sql: 'text/plain', toml: 'text/plain',
  pdf: 'application/pdf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
  mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
};
const VIEWER_TEXT_EXTS = new Set(['html', 'htm', 'xhtml', 'css', 'js', 'mjs', 'json', 'xml', 'svg', 'md', 'markdown',
  'txt', 'log', 'ini', 'conf', 'cfg', 'yaml', 'yml', 'csv', 'tsv', 'ts', 'tsx', 'jsx', 'py', 'java',
  'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'sh', 'bat', 'cmd', 'ps1', 'sql', 'toml']);

// ---------- 生命周期 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('child-process-gone', (_e, details) => {
    if (!details) return;
    if (details.type === 'GPU' || details.type === 'Utility') {
      console.warn('[进程] 子进程退出:', details.type, details.reason, details.exitCode);
    }
  });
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
    setupContentsHooks();
    registerIPC();
    await downloads.start();
    plugins.init({
      getUserData: () => app.getPath('userData'),
      onChange: (rt) => broadcast('plugins:changed', rt),
      onSettings: (ev) => broadcast('plugins:settings', ev),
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
    // 自动化 UI 测试钩子（仅显式设置环境变量时生效）
    if (process.env.GOEXPLORER_UI_TEST_SCRIPT) {
      setTimeout(async () => {
        try {
          const code = fs.readFileSync(process.env.GOEXPLORER_UI_TEST_SCRIPT, 'utf8');
          const res = await mainWindow.webContents.executeJavaScript(code, true);
          console.log('[ui-test] RESULT ' + JSON.stringify(res));
          try {
            const at = getActive();
            if (at) {
              const page = await at.wc.executeJavaScript('({ title: document.title, filter: getComputedStyle(document.documentElement).filter, bg: getComputedStyle(document.documentElement).backgroundColor, imgFilter: (document.querySelector("img") ? getComputedStyle(document.querySelector("img")).filter : "") })');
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

  app.on('before-quit', () => { try { downloads.stop(); } catch (_) {} });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
