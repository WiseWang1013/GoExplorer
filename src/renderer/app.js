/**
 * Go Explorer 渲染进程逻辑
 * 设计原则：事件绑定与状态监听最先建立、且互不依赖；任何单点数据失败都不影响按钮可用性。
 */
const api = window.goExplorer;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let tabs = [];
let activeId = null;
let searchEngines = [];
let defaultEngine = 'bing';
let config = {};
let localeDict = {};
let downloadTimer = null;
let overlayOn = false;
let popupMode = ''; // 当前打开的浮动菜单：'' | 'engine' | 'ext'
let currentBookmarked = false;
let currentZoom = 1;
let currentFullscreen = false;

function warn(...args) { try { console.warn('[UI]', ...args); } catch (_) {} }

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmtSize(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

// ---------- i18n ----------
function t(key, ...args) {
  let text = localeDict[key] || key;
  args.forEach((a, i) => { text = text.replace(`{${i}}`, a); });
  return text;
}

function applyI18n() {
  $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  try { if (typeof refreshPluginViews === 'function') refreshPluginViews(); } catch (_) { /* ignore */ }
}

// ---------- 面板遮罩：隐藏原生 BrowserView，避免设置/下载面板被网页盖住 ----------
function setOverlay(on) {
  const next = !!on;
  if (next === overlayOn) return;
  overlayOn = next;
  try { api.setOverlay(next); } catch (e) { warn('overlay 通知失败', e.message); }
}

function isHidden(sel) {
  const el = $(sel);
  return !el || el.classList.contains('hidden');
}

// ---------- 初始化 ----------
function init() {
  if (!api) {
    document.body.insertAdjacentHTML('afterbegin',
      '<div style="position:fixed;inset:0;z-index:999;display:grid;place-items:center;background:#fff;color:#c5221f;font:14px sans-serif">桥接层加载失败，请重启应用</div>');
    return;
  }

  // 1) 事件绑定：同步执行，不依赖任何异步数据
  try { bindEvents(); } catch (e) { warn('事件绑定异常', e.message); }

  // 2) 状态监听：独立注册，任一失败不影响其他
  try { api.onTabs((state) => {
    tabs = (state && state.tabs) || [];
    activeId = state && state.activeId;
    renderTabs();
  }); } catch (e) { warn('onTabs 失败', e.message); }
  try { api.onNav((state) => { if (state) updateNav(state); }); } catch (e) { warn('onNav 失败', e.message); }
  try { api.onDownloadChanged(() => {
    if (!isHidden('#download-panel')) { refreshDownloads(); refreshDownloadHistory(); }
    const dot = $('#download-dot'); if (dot) dot.classList.remove('hidden');
  }); } catch (e) { warn('onDownloadChanged 失败', e.message); }
  try { api.onZoom((state) => { if (state) applyZoomState(state); }); } catch (e) { warn('onZoom 失败', e.message); }
  try { api.onFullscreen((state) => { if (state) applyFullscreenState(state); }); } catch (e) { warn('onFullscreen 失败', e.message); }
  try { api.onOverlayReset(() => { syncOverlayReset(); }); } catch (e) { warn('onOverlayReset 失败', e.message); }
  try { api.onBookmarksChanged(() => { refreshBookmarksUI(); }); } catch (e) { warn('onBookmarksChanged 失败', e.message); }
  try { api.onHistoryChanged(() => {
    if (isSectionActive('history')) loadHistoryList();
    if (isSectionActive('privacy')) refreshPrivacyStats();
  }); } catch (e) { warn('onHistoryChanged 失败', e.message); }
  try { api.onSaveAsk((info) => {
    openDownloadPanel();
    showSaveAsk(info && info.filename);
  }); } catch (e) { warn('onSaveAsk 失败', e.message); }
  try { api.onFocusAddress(() => { const o = $('#omnibox'); if (o) { o.focus(); o.select(); } }); } catch (e) {}
  try { api.onToast((msg) => { if (msg) showToast(String(msg)); }); } catch (e) { warn('onToast 失败', e.message); }
  try {
    api.onPopupState((st) => {
      popupMode = st && st.open ? String(st.mode || '') : '';
      const eb = $('#btn-extensions');
      if (eb) { eb.classList.toggle('open', popupMode === 'ext'); eb.setAttribute('aria-expanded', popupMode === 'ext' ? 'true' : 'false'); }
      const et = $('#engine-trigger');
      if (et) { et.classList.toggle('open', popupMode === 'engine'); et.setAttribute('aria-expanded', popupMode === 'engine' ? 'true' : 'false'); }
    });
  } catch (e) { warn('onPopupState 失败', e.message); }
  try { api.onPopupEvent((ev) => { if (ev) handlePopupEvent(ev); }); } catch (e) { warn('onPopupEvent 失败', e.message); }

  // 3) 数据加载：逐步容错，任何一步失败都不阻断后续步骤
  (async () => {
    try { config = await api.getConfig(); } catch (e) { config = {}; warn('getConfig', e.message); }
    try { localeDict = await api.getLocaleDict(); } catch (e) { warn('getLocaleDict', e.message); }
    try { applyI18n(); applyTheme(); } catch (e) { warn('主题/文案', e.message); }

    defaultEngine = config.defaultSearchEngine || 'bing';
    try { searchEngines = await api.getSearchEngines(); } catch (e) { searchEngines = []; warn('getSearchEngines', e.message); }
    try { renderEngineSelect(); renderSearchEngines(); refreshSettings(); } catch (e) { warn('渲染设置', e.message); }

    try {
      const kinfo = await api.getKernelInfo();
      renderKernelCard(kinfo);
    } catch (e) { warn('getKernelInfo', e.message); }

    try {
      api.onUpdateState(applyUpdateState);
      const b = $('#check-update-btn');
      if (b) b.addEventListener('click', async () => {
        const el = $('#update-status');
        if (el) el.textContent = t('settings.updateChecking') || '正在检查更新…';
        try { applyUpdateState(await api.checkUpdate()); } catch (e) { if (el) el.textContent = t('settings.updateFailed'); }
      });
      try { applyUpdateState(await api.getUpdateState()); } catch (_) {}
    } catch (e) { warn('更新设置', e.message); }

    try {
      const list = await api.listTabs();
      tabs = list || [];
      renderTabs();
    } catch (e) { warn('listTabs', e.message); }

    // 插件系统：先恢复已安装插件（含工具栏按钮），插件商店在打开设置→插件时加载
    try {
      api.onPluginsChanged((rt) => { applyPluginRuntime(rt); });
      api.onPluginSettings((ev) => handlePluginSettingsEvent(ev));
      await loadPlugins();
    } catch (e) { warn('插件初始化失败', e.message); }
  })().catch((e) => warn('初始化未完成', e.message));
}

// ---------- 主题 ----------
function applyTheme() {
  let theme = config.theme || 'light';
  if (theme === 'system') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.body.classList.toggle('theme-dark', theme === 'dark');
}

// ---------- 标签 ----------
function renderTabs() {
  const box = $('#tabs');
  if (!box) return;
  box.innerHTML = '';
  tabs.forEach((tab) => {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === activeId ? ' active' : '');
    el.title = tab.title || tab.url;
    const initial = (tab.title || 'G').trim().slice(0, 1).toUpperCase() || 'G';
    const iconHtml = tab.favicon
      ? `<img class="favicon site-icon" src="${escapeHtml(tab.favicon)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='grid'"><span class="favicon" style="display:none">${escapeHtml(initial)}</span>`
      : `<span class="favicon">${escapeHtml(initial)}</span>`;
    el.innerHTML = `${iconHtml}<span class="title">${escapeHtml(tab.title || t('tab.new'))}</span><span class="close" title="${escapeHtml(t('tab.close'))}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></span>`;
    el.addEventListener('click', (e) => {
      if (e.target.closest('.close')) api.closeTab(tab.id);
      else api.switchTab(tab.id);
    });
    box.appendChild(el);
  });
}

function updateNav(state) {
  activeId = state.id;
  renderTabs();
  const omni = $('#omnibox');
  if (omni && document.activeElement !== omni) {
    omni.value = state.url && state.url !== 'about:newtab' ? state.url : '';
  }
  const back = $('#btn-back'), forward = $('#btn-forward');
  if (back) back.disabled = !state.canBack;
  if (forward) forward.disabled = !state.canForward;
  const reloadBtn = $('#btn-reload');
  if (!reloadBtn) return;
  reloadBtn.title = t(state.loading ? 'nav.stop' : 'nav.reload');
  reloadBtn.innerHTML = state.loading
    ? '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 10-2.34 5.66M20 4v7h-7"/></svg>';
  reloadBtn.onclick = state.loading ? () => api.stop() : () => api.reload();
  updateStar(state.bookmarked, state.url);
  if (typeof state.zoom === 'number') {
    applyZoomState({ zoom: state.zoom, percent: Math.round(state.zoom * 100), fullscreen: state.fullscreen });
  }
  if (typeof state.fullscreen === 'boolean') applyFullscreenState({ fullscreen: state.fullscreen });
}

function updateStar(bookmarked, url) {
  const star = $('#btn-star');
  if (!star) return;
  let on = !!bookmarked;
  // 导航事件缺失 marked 字段时，按本地缓存兜底
  if (on === false && url && currentBookmarked && star.dataset.url === url) on = true;
  currentBookmarked = on;
  const httpUrl = /^https?:/i.test(url || '');
  if (url) star.dataset.url = url;
  star.disabled = !httpUrl;
  star.classList.toggle('on', on && httpUrl);
  star.title = on ? t('menu.context.removeBookmark') : t('menu.context.addBookmark');
}

function applyZoomState(state) {
  const z = state && typeof state.zoom === 'number' ? state.zoom : 1;
  currentZoom = z;
  const badge = $('#zoom-badge');
  if (!badge) return;
  const pct = Math.round(z * 100);
  if (Math.abs(z - 1) < 0.001) {
    badge.classList.add('hidden');
  } else {
    badge.classList.remove('hidden');
    badge.textContent = `${pct}%`;
  }
  badge.title = t('zoom.reset', pct);
}

function applyFullscreenState(state) {
  currentFullscreen = !!(state && state.fullscreen);
  const btn = $('#btn-fullscreen');
  if (btn) btn.classList.toggle('on', currentFullscreen);
}

async function onStarClick() {
  let cur = null;
  try { cur = await api.currentBookmark(); } catch (e) { warn('currentBookmark', e.message); }
  if (!cur || !/^https?:/i.test(cur.url || '')) { showToast(t('bookmarks.empty')); return; }
  if (cur.bookmarked) {
    try {
      const list = await api.listBookmarks();
      const hit = (list || []).find((x) => x.url === cur.url);
      if (hit) await api.removeBookmark(hit.id);
      currentBookmarked = false;
      updateStar(false, cur.url);
      showToast(t('bookmarks.removed'));
      refreshBookmarksUI();
    } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
  } else {
    try {
      const r = await api.addBookmark(cur.url, cur.title || cur.url);
      if (r && r.ok) {
        currentBookmarked = true;
        updateStar(true, cur.url);
        showToast(t('bookmarks.added'));
        refreshBookmarksUI();
      } else if (r && r.error) showToast(r.error);
    } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
  }
}

function isSectionActive(name) {
  const sec = document.querySelector(`.sp-section[data-section="${name}"]`);
  return !!(sec && sec.classList.contains('active')) && !isHidden('#settings-panel');
}

// 主进程复位遮罩（切换/新建标签时）：同步隐藏所有面板
function syncOverlayReset() {
  overlayOn = false;
  const ids = ['#settings-overlay', '#settings-panel', '#download-panel', '#bookmarks-panel'];
  ids.forEach((sel) => { const el = $(sel); if (el) el.classList.add('hidden'); });
  try { if (api && popupMode) api.closePopup(); } catch (_) { /* ignore */ }
  try { closePluginViewer(true); } catch (_) { /* ignore */ }
  hideSaveAsk();
  clearInterval(downloadTimer);
  downloadTimer = null;
}

// 时间显示：今天 HH:MM / 昨天 HH:MM / YYYY-MM-DD HH:MM
function fmtTime(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= day0) return `${t('history.today') || '今天'} ${hm}`;
  if (ts >= day0 - 86400000) return `${t('history.yesterday') || '昨天'} ${hm}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

// ---------- 搜索引擎 ----------
function engineIconSrc(e) {
  return '../../assets/engines/' + encodeURIComponent(e.icon || 'bing.png');
}

function engineBadgeHtml(e) {
  return `<img class="eng-ic" src="${engineIconSrc(e)}" alt="" draggable="false">`;
}

function renderEngineSelect() {
  updateBadge();
}

async function setDefaultEngine(id) {
  if (!searchEngines.some((e) => e.id === id)) return;
  defaultEngine = id;
  config.defaultSearchEngine = id;
  try { await api.setConfig({ defaultSearchEngine: id }); } catch (e) { warn('保存默认搜索引擎失败', e.message); }
  renderEngineSelect();
  renderSearchEngines();
}

function updateBadge() {
  const e = searchEngines.find((x) => x.id === defaultEngine) || searchEngines[0];
  if (!e) return;
  const badge = $('#engine-badge');
  if (!badge) return;
  badge.src = engineIconSrc(e);
  const trigger = $('#engine-trigger');
  if (trigger) trigger.title = `${t('settings.defaultSearch')}：${e.name}`;
}

function closeEngineMenu() {
  // 关闭任意浮动菜单窗口（引擎下拉 / 插件菜单）
  try { if (api && popupMode) api.closePopup(); } catch (_) {}
}

function toggleEngineMenu() {
  const trigger = $('#engine-trigger');
  if (!trigger) return;
  const r = trigger.getBoundingClientRect();
  const payload = {
    right: r.right,
    bottom: r.bottom,
    dark: document.body.classList.contains('theme-dark'),
    height: Math.min(500, searchEngines.length * 40 + 16),
    items: searchEngines.map((e) => ({ id: e.id, name: e.name, icon: e.icon, selected: e.id === defaultEngine })),
  };
  try { api.togglePopup({ mode: 'engine', payload }); } catch (e) { warn('打开搜索引擎菜单失败', e.message); }
}

function renderSearchEngines() {
  const grid = $('#set-engines');
  if (!grid) return;
  grid.innerHTML = searchEngines.map((e) => `
    <div class="engine-card ${e.id === defaultEngine ? 'selected' : ''}" data-id="${e.id}" title="${escapeHtml(e.url)}">
      <img class="badge" src="${engineIconSrc(e)}" alt="" draggable="false">
      <span class="ename">${escapeHtml(e.name)}</span>
      <svg class="check" viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>
    </div>`).join('');
  grid.querySelectorAll('.engine-card').forEach((el) => {
    el.addEventListener('click', () => setDefaultEngine(el.dataset.id));
  });
}

// ==================== 收藏夹 ====================
const STAR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';
const TRASH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
const CLOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

function closeBookmarksPanel() {
  const panel = $('#bookmarks-panel');
  if (panel) panel.classList.add('hidden');
  if (isHidden('#settings-panel') && isHidden('#download-panel') && isHidden('#ext-panel')) setOverlay(false);
}

function openBookmarksPanel() {
  closeSettings();
  closeDownloadPanel();
  closeExtPanel(true);
  closeEngineMenu(true);
  const panel = $('#bookmarks-panel');
  if (!panel) return;
  panel.classList.remove('hidden');
  setOverlay(true);
  renderBookmarksPanel();
}

function toggleBookmarksPanel() {
  if (!isHidden('#bookmarks-panel')) { closeBookmarksPanel(); return; }
  openBookmarksPanel();
}

async function renderBookmarksPanel() {
  const box = $('#bookmarks-list');
  if (!box) return;
  const q = ($('#bm-panel-search') && $('#bm-panel-search').value.trim()) || '';
  let list = [];
  try { list = await api.listBookmarks(q); } catch (e) { warn('listBookmarks', e.message); list = []; }
  const countEl = $('#bookmarks-count');
  if (countEl) countEl.textContent = t('bookmarks.count', (list || []).length);
  if (!list || !list.length) {
    box.innerHTML = `<div class="bm-empty">${escapeHtml(t('bookmarks.empty'))}</div>`;
    return;
  }
  box.innerHTML = list.map((b) => {
    const initial = (b.title || b.url || '?').trim().slice(0, 1).toUpperCase() || '?';
    return `<div class="bm-item" data-id="${escapeHtml(b.id)}" data-url="${escapeHtml(b.url)}" title="${escapeHtml(b.url)}">
      <span class="bm-fav">${escapeHtml(initial)}</span>
      <div class="bm-info">
        <div class="bm-title">${escapeHtml(b.title || b.url)}</div>
        <div class="bm-url">${escapeHtml(b.url)}</div>
      </div>
      <button class="bm-del" data-bm-del="${escapeHtml(b.id)}" title="${escapeHtml(t('bookmarks.remove'))}">${TRASH_SVG}</button>
    </div>`;
  }).join('');
  box.querySelectorAll('.bm-item').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-bm-del]')) return;
      const url = el.dataset.url;
      closeBookmarksPanel();
      if (url) api.go(url);
    });
  });
  box.querySelectorAll('[data-bm-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await api.removeBookmark(btn.dataset.bmDel);
        showToast(t('bookmarks.removed'));
        refreshBookmarksUI();
      } catch (err) { showToast(t('download.failed') + ': ' + err.message); }
    });
  });
}

async function clearAllBookmarks() {
  if (!confirm(t('bookmarks.clearConfirm'))) return;
  try {
    await api.clearBookmarks();
    showToast(t('bookmarks.removed') || '');
    refreshBookmarksUI();
  } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
}

function refreshBookmarksUI() {
  if (!isHidden('#bookmarks-panel')) renderBookmarksPanel();
  if (isSectionActive('bookmarks')) loadBookmarkManager();
  if (isSectionActive('privacy')) refreshPrivacyStats();
}

async function refreshStar() {
  try {
    const cur = await api.currentBookmark();
    if (cur) updateStar(cur.bookmarked, cur.url);
  } catch (e) { /* ignore */ }
}

// ---------- 设置：收藏夹管理 ----------
async function loadBookmarkManager() {
  const box = $('#bmgr-list');
  if (!box) return;
  const q = ($('#bmgr-search') && $('#bmgr-search').value.trim()) || '';
  let list = [];
  try { list = await api.listBookmarks(q); } catch (e) { warn('bookmarks manager', e.message); list = []; }
  const countEl = $('#bmgr-count');
  if (countEl) countEl.textContent = t('bookmarks.count', (list || []).length);
  if (!list || !list.length) {
    box.innerHTML = `<div class="rec-empty">${escapeHtml(t('bookmarks.empty'))}</div>`;
    return;
  }
  box.innerHTML = list.map((b) => {
    const initial = (b.title || b.url || '?').trim().slice(0, 1).toUpperCase() || '?';
    return `<div class="rec-item" data-id="${escapeHtml(b.id)}">
      <span class="rec-icon">${escapeHtml(initial)}</span>
      <div class="rec-main" data-bm-open="${escapeHtml(b.id)}" data-url="${escapeHtml(b.url)}" title="${escapeHtml(b.url)}">
        <div class="rec-title">${escapeHtml(b.title || b.url)}</div>
        <div class="rec-url">${escapeHtml(b.url)}</div>
      </div>
      <button class="rec-del" data-bm-del="${escapeHtml(b.id)}">${escapeHtml(t('history.remove'))}</button>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-bm-open]').forEach((el) => {
    el.addEventListener('click', () => { const url = el.dataset.url; if (url) { api.go(url); } });
  });
  box.querySelectorAll('[data-bm-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.removeBookmark(btn.dataset.bmDel);
        showToast(t('bookmarks.removed'));
        refreshBookmarksUI();
      } catch (err) { showToast(t('download.failed') + ': ' + err.message); }
    });
  });
}

// ==================== 历史记录 ====================
async function loadHistoryList() {
  const box = $('#history-list');
  if (!box) return;
  const q = ($('#history-search') && $('#history-search').value.trim()) || '';
  let list = [];
  try { list = await api.listHistory(q, 500); } catch (e) { warn('history list', e.message); list = []; }
  const countEl = $('#history-count');
  if (countEl) countEl.textContent = t('history.count', (list || []).length);
  if (!list || !list.length) {
    box.innerHTML = `<div class="rec-empty">${escapeHtml(t('history.empty'))}</div>`;
    return;
  }
  const now = new Date();
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groupOf = (ts) => {
    if (ts >= day0) return t('history.today');
    if (ts >= day0 - 86400000) return t('history.yesterday');
    return t('history.earlier');
  };
  const groups = {};
  const order = [];
  list.forEach((h) => {
    const g = groupOf(new Date(h.visitedAt).getTime() || 0);
    if (!groups[g]) { groups[g] = []; order.push(g); }
    groups[g].push(h);
  });
  box.innerHTML = order.map((g) => `<div class="rec-group">${escapeHtml(g)}</div>` + groups[g].map((h) => `
    <div class="rec-item">
      <span class="rec-icon">${CLOCK_SVG}</span>
      <div class="rec-main" data-hist-open="${escapeHtml(h.id)}" data-url="${escapeHtml(h.url)}" title="${escapeHtml(h.url)}">
        <div class="rec-title">${escapeHtml(h.title || h.url)}</div>
        <div class="rec-url">${escapeHtml(h.url)}</div>
      </div>
      <span class="rec-time">${escapeHtml(fmtTime(new Date(h.visitedAt).getTime() || 0).slice(-5))}</span>
      <button class="rec-del" data-hist-del="${escapeHtml(h.id)}">${escapeHtml(t('history.remove'))}</button>
    </div>`).join('')).join('');
  box.querySelectorAll('[data-hist-open]').forEach((el) => {
    el.addEventListener('click', () => { const url = el.dataset.url; if (url) api.go(url); });
  });
  box.querySelectorAll('[data-hist-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.removeHistory(btn.dataset.histDel);
        showToast(t('history.removed'));
        loadHistoryList();
      } catch (err) { showToast(t('download.failed') + ': ' + err.message); }
    });
  });
}

// ==================== 下载记录 ====================
async function refreshDownloadHistory() {
  const box = $('#download-history-list');
  if (!box) return;
  let list = [];
  try { list = await api.listDownloadHistory(); } catch (e) { list = []; }
  if (!list || !list.length) {
    box.innerHTML = `<div class="dl-empty">${escapeHtml(t('download.historyEmpty'))}</div>`;
    return;
  }
  box.innerHTML = list.map((d) => {
    const st = t('download.status.' + (d.status || 'completed')) || d.status || '';
    const ts = d.completedAt || d.createdAt;
    const meta = [st, fmtSize(d.totalSize), ts ? fmtTime(new Date(ts).getTime()) : ''].filter(Boolean).join(' · ');
    return `<div class="dl-hist-item" data-id="${escapeHtml(d.id)}" title="${escapeHtml(d.savePath || d.url || '')}">
      <div class="dl-hist-main">
        <div class="dl-hist-name">${escapeHtml(d.filename || d.url || d.id)}${d.isTorrent ? `<span class="dl-tag">${escapeHtml(t('download.torrent'))}</span>` : ''}</div>
        <div class="dl-hist-meta">${escapeHtml(meta)}${d.savePath ? ' · ' + escapeHtml(t('download.savedTo')) + ' ' + escapeHtml(d.savePath) : ''}</div>
      </div>
      <div class="dl-hist-actions">
        ${d.status === 'completed' && d.savePath ? `<button data-act="open" data-id="${escapeHtml(d.id)}">${escapeHtml(t('download.action.openFile'))}</button>` : ''}
        <button data-act="del" data-id="${escapeHtml(d.id)}">${escapeHtml(t('download.action.deleteRecord'))}</button>
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const { act, id } = btn.dataset;
      try {
        if (act === 'open') {
          const r = await api.openDownload(id);
          if (r && r.ok === false && r.error) showToast(r.error);
        } else if (act === 'del') {
          await api.removeDownloadHistory(id);
          showToast(t('download.recordRemoved'));
        }
      } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
      refreshDownloadHistory();
    });
  });
}

// ==================== 清除浏览数据 ====================
function readClearOptions() {
  const val = (sel) => { const el = $(sel); return !!(el && el.checked); };
  return {
    range: ($('#clear-range') && $('#clear-range').value) || 'all',
    history: val('#clear-history'),
    downloads: val('#clear-downloads'),
    bookmarks: val('#clear-bookmarks'),
    cookies: val('#clear-cookies'),
    cache: val('#clear-cache'),
  };
}

async function refreshPrivacyStats() {
  const el = $('#privacy-stats');
  if (!el) return;
  try {
    const s = await api.privacyStats();
    el.textContent = t('privacy.stats', s.history || 0, s.downloads || 0, s.bookmarks || 0);
  } catch (e) { warn('privacyStats', e.message); }
}

async function runClearBrowsingData() {
  const opts = readClearOptions();
  if (!opts.history && !opts.downloads && !opts.bookmarks && !opts.cookies && !opts.cache) {
    showToast(t('privacy.noneSelected'));
    return;
  }
  const btn = $('#clear-now-btn');
  if (btn) btn.disabled = true;
  try {
    const res = await api.clearBrowsingData(opts);
    if (res && res.ok) showToast(t('privacy.done'));
    else if (res && res.empty) showToast(t('privacy.noneSelected'));
    // canceled: 用户取消，不做提示
  } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
  if (btn) btn.disabled = false;
  refreshPrivacyStats();
  if (isSectionActive('history')) loadHistoryList();
  if (isSectionActive('bookmarks')) loadBookmarkManager();
  refreshDownloads();
  refreshDownloadHistory();
  refreshStar();
  if (!isHidden('#bookmarks-panel')) renderBookmarksPanel();
}

// ---------- 关于页：内嵌内核卡片 ----------
const KERNEL_ICONS = {
  chromium: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.6"/><path d="M12 3a9 9 0 019 9h-5.4M3 12a9 9 0 009 9l2.7-4.7M21 12a9 9 0 01-9 9"/></svg>',
  webview2: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 8.5h18M12.5 11l-2.2 3.4h3.4l-2.2 3.4"/></svg>',
};

function renderKernelCard(info) {
  const box = $('#kernel-card');
  if (!box || !info) return;
  const zh = !String((config && config.language) || 'zh-CN').toLowerCase().startsWith('en');
  const icon = KERNEL_ICONS[info.kernel] || KERNEL_ICONS.chromium;
  const tag = zh ? (info.tagZh || t('settings.kernelTag')) : (info.tagEn || t('settings.kernelTag'));
  const desc = zh ? info.descZh : info.descEn;
  box.innerHTML = `<div class="kc-icon kc-${escapeHtml(info.kernel)}">${icon}</div>
    <div class="kc-body">
      <div class="kc-title"><span>${escapeHtml(info.name || '')}</span><span class="tag on">${escapeHtml(tag || '')}</span></div>
      <div class="kc-engine">${escapeHtml(info.engine || '')}</div>
      <div class="kc-desc">${escapeHtml(desc || '')}</div>
      <div class="kc-meta">${escapeHtml(info.detail || '')}</div>
    </div>`;
}

function applyUpdateState(s) {
  const el = $('#update-status');
  if (!el || !s) return;
  let txt = '';
  switch (s.status) {
    case 'checking': txt = t('settings.updateChecking') || '正在检查更新…'; break;
    case 'uptodate': txt = s.message || ''; break;
    case 'downloading': txt = `发现新版本 v${s.latest}，正在下载对应版本… ${s.progress || 0}%`; break;
    case 'extracting': txt = `新版本 v${s.latest} 下载完成，正在解压…`; break;
    case 'applying': txt = s.message || `新版本 v${s.latest} 已就绪，正在重启完成更新…`; break;
    case 'error': txt = s.message || t('settings.updateFailed'); break;
    case 'unsupported': txt = s.message || ''; break;
    default: txt = '';
  }
  el.textContent = txt || t('settings.updateIdle');
}

// ---------- 设置面板 ----------
function openSettings() {
  closeDownloadPanel();
  closeExtPanel(true);
  closeEngineMenu(true);
  const bm = $('#bookmarks-panel'); if (bm) bm.classList.add('hidden');
  const ov = $('#settings-overlay'), panel = $('#settings-panel');
  if (!ov || !panel) return;
  ov.classList.remove('hidden');
  panel.classList.remove('hidden');
  setOverlay(true);
  refreshSettings();
  refreshPrivacyStats();
  const active = document.querySelector('.sp-nav-item.active');
  if (active) switchSection(active.dataset.section);
}

function closeSettings() {
  const ov = $('#settings-overlay'), panel = $('#settings-panel');
  if (ov) ov.classList.add('hidden');
  if (panel) panel.classList.add('hidden');
  if (isHidden('#download-panel') && isHidden('#bookmarks-panel') && isHidden('#ext-panel')) setOverlay(false);
}

function refreshSettings() {
  (async () => {
    try { config = await api.getConfig(); } catch (e) {}
    const setVal = (sel, v) => { const el = $(sel); if (el) el.value = v; };
    setVal('#set-language', config.language || 'zh-CN');
    setVal('#set-theme', config.theme || 'light');
    setVal('#set-connections', config.connections || 8);
    setVal('#set-chunk-size', config.chunkSizeMB || 2);
    const dirEl = $('#set-download-dir');
    if (dirEl) dirEl.textContent = config.downloadDir || '';

    const home = config.homepage || 'about:newtab';
    if (home === 'about:newtab') {
      setVal('#set-homepage-mode', 'newtab');
      const row = $('#homepage-url-row'); if (row) row.style.display = 'none';
    } else {
      setVal('#set-homepage-mode', 'custom');
      const row = $('#homepage-url-row'); if (row) row.style.display = '';
      setVal('#set-homepage-url', home);
    }
  })().catch((e) => warn('刷新设置失败', e.message));
}

function switchSection(name) {
  $$('.sp-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.section === name));
  $$('.sp-section').forEach((s) => s.classList.toggle('active', s.dataset.section === name));
  if (name === 'plugins') {
    if (!pluginCatalogLoaded && !pluginCatalogLoading) loadPluginCatalog(false);
    renderInstalledPlugins();
  } else if (name === 'history') {
    loadHistoryList();
  } else if (name === 'bookmarks') {
    loadBookmarkManager();
  } else if (name === 'privacy') {
    refreshPrivacyStats();
  }
}

// ---------- 下载 ----------
async function refreshDownloads() {
  const box = $('#download-list');
  if (!box) return;
  let list;
  try { list = await api.listDownloads(); } catch (e) {
    box.innerHTML = `<div class="dl-empty">${escapeHtml(t('download.empty'))}</div>`;
    return;
  }
  if (!list || !list.length) {
    box.innerHTML = `<div class="dl-empty">${escapeHtml(t('download.empty'))}<br><span style="font-size:11px">${escapeHtml(t('download.emptyHint'))}</span></div>`;
    return;
  }
  box.innerHTML = list.map((d) => {
    const isTorrent = !!d.isTorrent;
    const fetching = isTorrent && !(d.totalSize > 0) && (d.status === 'downloading' || d.status === 'queued');
    const pct = d.totalSize > 0 ? Math.min(100, Math.round((d.downloaded / d.totalSize) * 100)) : 0;
    const extra = d.status === 'downloading' ? ` · ${fmtSize(d.speed)}/s` : '';
    const detail = d.status === 'error' ? ` · ${escapeHtml(d.error || '')}` : '';
    const statusLabel = fetching ? t('download.torrentMeta') : t('download.status.' + d.status);
    const sizeText = fetching ? fmtSize(d.downloaded || 0) : `${fmtSize(d.downloaded)} / ${fmtSize(d.totalSize)}`;
    let actions = '';
    if (d.status === 'downloading' || d.status === 'queued') actions = `<button data-act="pause" data-id="${d.id}">${escapeHtml(t('download.action.pause'))}</button>`;
    else if (d.status === 'paused' || d.status === 'error') actions = `<button data-act="resume" data-id="${d.id}">${escapeHtml(t('download.action.resume'))}</button>`;
    if (d.status === 'completed') actions += `<button data-act="open" data-id="${d.id}">${escapeHtml(t('download.action.open'))}</button>`;
    actions += `<button data-act="cancel" data-id="${d.id}">${escapeHtml(t('download.action.cancel'))}</button>`;
    return `<div class="dl-item">
      <div class="dl-top"><span class="dl-name" title="${escapeHtml(d.savePath)}">${escapeHtml(d.filename)}${isTorrent ? `<span class="dl-tag">${escapeHtml(t('download.torrent'))}</span>` : ''}</span><span class="dl-size">${sizeText}</span></div>
      <div class="dl-status"><span>${escapeHtml(statusLabel)}${extra}${detail}</span><span>${fetching ? '' : pct + '%'}</span></div>
      <div class="dl-bar${fetching ? ' indeterminate' : ''}"><i style="width:${pct}%;background:${d.status === 'error' ? '#ea4335' : 'var(--accent)'}"></i></div>
      <div class="dl-actions">${actions}</div>
    </div>`;
  }).join('');

  box.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const { act, id } = btn.dataset;
      try {
        if (act === 'pause') await api.pauseDownload(id);
        else if (act === 'resume') await api.resumeDownload(id);
        else if (act === 'cancel') await api.cancelDownload(id);
        else if (act === 'open') await api.openDownload(id);
        refreshDownloads();
      } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
    });
  });
}

// ---------- 下载面板：自动粘贴链接并下载 ----------
function isDownloadable(text) {
  return /^(https?:\/\/|magnet:\?)\S+$/i.test((text || '').trim());
}

async function autoPasteLink(silent) {
  const input = $('#dl-url-input');
  if (!input) return;
  try {
    const text = await api.readClipboard();
    const url = (text || '').trim();
    if (isDownloadable(url)) {
      input.value = url;
      if (!silent) showToast(t('toast.pasted'));
    } else if (!silent) {
      showToast(t('toast.needUrl'));
    }
  } catch (e) { warn('读取剪贴板', e.message); }
}

async function startLinkDownload() {
  const input = $('#dl-url-input');
  if (!input) return;
  const url = input.value.trim();
  if (!isDownloadable(url)) { showToast(t('toast.needUrl')); return; }
  try {
    await api.startDownload(url);
    input.value = '';
    showToast(t('toast.downloadStarted'));
    refreshDownloads();
  } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
}

function closeDownloadPanel() {
  const panel = $('#download-panel');
  if (panel) panel.classList.add('hidden');
  // 关闭面板时取消未决的保存询问
  const ask = $('#save-ask');
  if (ask && !ask.classList.contains('hidden')) {
    ask.classList.add('hidden');
    try { api.answerSave('cancel'); } catch (_) { /* ignore */ }
  }
  clearInterval(downloadTimer);
  downloadTimer = null;
  if (isHidden('#settings-panel') && isHidden('#bookmarks-panel') && isHidden('#ext-panel')) setOverlay(false);
}

// 打开下载面板（不切换：面板已打开时保持）
function openDownloadPanel() {
  // 面板互斥
  const ov = $('#settings-overlay'), sp = $('#settings-panel'), bm = $('#bookmarks-panel');
  if (ov) ov.classList.add('hidden');
  if (sp) sp.classList.add('hidden');
  if (bm) bm.classList.add('hidden');
  closeExtPanel(true);
  closeEngineMenu(true);
  const panel = $('#download-panel');
  if (!panel) return;
  panel.classList.remove('hidden');
  const dot = $('#download-dot'); if (dot) dot.classList.add('hidden');
  setOverlay(true);
  autoPasteLink(true);   // 打开面板时自动读取剪贴板里的链接
  refreshDownloads();
  refreshDownloadHistory();
  clearInterval(downloadTimer);
  let tick = 0;
  downloadTimer = setInterval(() => {
    if (isHidden('#download-panel')) { clearInterval(downloadTimer); downloadTimer = null; return; }
    refreshDownloads();
    if ((++tick % 3) === 0) refreshDownloadHistory();
  }, 1000);
}

function toggleDownloadPanel() {
  if (!isHidden('#download-panel')) { closeDownloadPanel(); return; }
  openDownloadPanel();
}

// ---------- 保存方式询问（打开 / 另存为 / 保存） ----------
function showSaveAsk(filename) {
  const box = $('#save-ask');
  if (!box) return;
  const nameEl = $('#save-ask-name');
  if (nameEl) nameEl.textContent = filename || t('download.ask.unknownName') || '';
  box.classList.remove('hidden');
}

function hideSaveAsk() {
  const box = $('#save-ask');
  if (box) box.classList.add('hidden');
}

async function answerSave(choice) {
  hideSaveAsk();
  try {
    const res = await api.answerSave(choice);
    if (res && res.ok) {
      showToast(t('toast.downloadSaved'));
      refreshDownloads();
    }
  } catch (e) {
    showToast(t('download.failed') + ': ' + e.message);
  }
}

// ---------- 事件绑定（同步、最先执行） ----------
// 安全绑定：元素缺失只告警，绝不中断后续绑定
function on(sel, evt, fn) {
  const el = $(sel);
  if (!el) { warn('缺少元素', sel); return; }
  el.addEventListener(evt, fn);
}

function bindEvents() {
  // 标签与导航
  on('#new-tab', 'click', () => api.newTab());
  // 插件查看器关闭：按钮 + Esc
  on('#pv-close', 'click', () => closePluginViewer());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeViewer) { e.preventDefault(); closePluginViewer(); }
  });
  on('#btn-back', 'click', () => api.back());
  on('#btn-forward', 'click', () => api.forward());
  on('#btn-home', 'click', () => api.home());
  on('#btn-reload', 'click', () => api.reload());

  const box = $('#omnibox');
  if (box) {
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { api.go(box.value); box.blur(); }
      if (e.key === 'Escape') { box.value = ''; box.blur(); }
    });
    box.addEventListener('focus', () => box.select());
  }
  on('#engine-trigger', 'click', (e) => { e.stopPropagation(); toggleEngineMenu(); });

  // 插件菜单（Edge 风格浮动窗口）
  on('#btn-extensions', 'click', (e) => { e.stopPropagation(); toggleExtPanel(); });

  // 下载按钮
  on('#btn-download', 'click', toggleDownloadPanel);
  on('#download-close', 'click', closeDownloadPanel);
  on('#btn-bookmarks', 'click', toggleBookmarksPanel);
  on('#bookmarks-close', 'click', closeBookmarksPanel);
  const bmSearch = $('#bm-panel-search');
  if (bmSearch) bmSearch.addEventListener('input', () => {
    clearTimeout(bmSearch._t);
    bmSearch._t = setTimeout(renderBookmarksPanel, 180);
  });
  on('#bookmarks-clear', 'click', clearAllBookmarks);
  on('#btn-star', 'click', onStarClick);
  on('#zoom-badge', 'click', () => { api.setZoom('reset'); showToast(t('toast.zoomReset')); });
  on('#btn-fullscreen', 'click', () => { try { api.toggleFullscreen(); } catch (e) { warn(e.message); } });
  on('#dl-history-clear', 'click', async () => {
    if (!confirm(t('download.historyClearConfirm'))) return;
    try {
      await api.clearDownloadHistory(0);
      showToast(t('download.historyCleared'));
      refreshDownloadHistory();
    } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
  });

  // 设置：历史记录 / 收藏夹 / 清除浏览数据
  const hSearch = $('#history-search');
  if (hSearch) hSearch.addEventListener('input', () => {
    clearTimeout(hSearch._t);
    hSearch._t = setTimeout(loadHistoryList, 180);
  });
  on('#history-clear', 'click', async () => {
    if (!confirm(t('history.clearConfirm'))) return;
    try {
      await api.clearHistory();
      showToast(t('history.cleared'));
      loadHistoryList();
      refreshPrivacyStats();
    } catch (e) { showToast(t('download.failed') + ': ' + e.message); }
  });
  const bSearch = $('#bmgr-search');
  if (bSearch) bSearch.addEventListener('input', () => {
    clearTimeout(bSearch._t);
    bSearch._t = setTimeout(loadBookmarkManager, 180);
  });
  on('#bmgr-clear', 'click', clearAllBookmarks);
  on('#clear-now-btn', 'click', runClearBrowsingData);
  on('#open-download-dir', 'click', async () => {
    try {
      const list = await api.listDownloads();
      if (list && list.length) api.openDownload(list[0].id);
    } catch (e) { warn('打开下载目录', e.message); }
  });
  on('#dl-paste-btn', 'click', () => autoPasteLink(false));
  on('#dl-start-btn', 'click', startLinkDownload);
  on('#save-ask-open', 'click', () => answerSave('open'));
  on('#save-ask-saveas', 'click', () => answerSave('saveAs'));
  on('#save-ask-save', 'click', () => answerSave('save'));
  on('#save-ask-cancel', 'click', () => answerSave('cancel'));
  const dlInput = $('#dl-url-input');
  if (dlInput) dlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startLinkDownload();
  });

  // 设置按钮
  on('#btn-settings', 'click', () => {
    if (isHidden('#settings-panel')) openSettings(); else closeSettings();
  });
  on('#settings-close', 'click', closeSettings);
  on('#settings-overlay', 'click', closeSettings);

  // 设置项
  $$('.sp-nav-item').forEach((b) => b.addEventListener('click', () => switchSection(b.dataset.section)));

  on('#set-language', 'change', async (e) => {
    try {
      await api.setConfig({ language: e.target.value });
      config.language = e.target.value;
      localeDict = await api.getLocaleDict();
      applyI18n();
      refreshSettings();
    } catch (err) { warn('切换语言', err.message); }
  });

  on('#set-theme', 'change', async (e) => {
    try {
      await api.setConfig({ theme: e.target.value });
      config.theme = e.target.value;
      applyTheme();
    } catch (err) { warn('切换主题', err.message); }
  });

  on('#set-homepage-mode', 'change', async (e) => {
    const mode = e.target.value;
    if (mode === 'newtab') {
      const row = $('#homepage-url-row'); if (row) row.style.display = 'none';
      try { await api.setConfig({ homepage: 'about:newtab' }); } catch (err) { warn(err.message); }
      config.homepage = 'about:newtab';
    } else {
      const row = $('#homepage-url-row'); if (row) row.style.display = '';
    }
  });
  on('#set-homepage-url', 'change', async (e) => {
    let url = e.target.value.trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    try { await api.setConfig({ homepage: url || 'about:newtab' }); } catch (err) { warn(err.message); }
    config.homepage = url || 'about:newtab';
  });

  on('#set-connections', 'change', async (e) => {
    const n = Math.max(1, Math.min(32, parseInt(e.target.value, 10) || 8));
    e.target.value = n;
    try { await api.setConfig({ connections: n }); } catch (err) { warn(err.message); }
  });
  on('#set-chunk-size', 'change', async (e) => {
    const n = Math.max(1, Math.min(128, parseInt(e.target.value, 10) || 2));
    e.target.value = n;
    try { await api.setConfig({ chunkSizeMB: n }); } catch (err) { warn(err.message); }
  });

  on('#set-choose-dir', 'click', async () => {
    try {
      const dir = await api.chooseDir();
      if (dir) {
        await api.setConfig({ downloadDir: dir });
        config.downloadDir = dir;
        const el = $('#set-download-dir'); if (el) el.textContent = dir;
      }
    } catch (e) { warn('选择目录', e.message); }
  });

  on('#set-reset', 'click', async () => {
    if (!confirm(t('settings.resetConfirm'))) return;
    try {
      await api.setConfig({
        language: 'zh-CN', theme: 'light', defaultSearchEngine: 'bing',
        homepage: 'about:newtab', connections: 8, chunkSizeMB: 2,
      });
    } catch (e) { warn(e.message); }
    location.reload();
  });

  // 窗口控制
  on('#win-min', 'click', () => api.minimize());
  on('#win-max', 'click', () => api.maximize());
  on('#win-close', 'click', () => api.close());

  // 插件商店：下载源、搜索、刷新
  on('#plugin-source', 'change', async (e) => {
    try { await api.setPluginSource(e.target.value); } catch (err) { warn('保存插件下载源失败', err.message); }
    loadPluginCatalog(true);
  });
  on('#plugin-refresh-btn', 'click', () => loadPluginCatalog(true));
  const pSearch = $('#plugin-search');
  if (pSearch) pSearch.addEventListener('input', () => {
    clearTimeout(pSearch._t);
    pSearch._t = setTimeout(renderStoreList, 180);
  });

  // 点击面板外部关闭（不含按钮与面板本身；设置面板有独立遮罩）
  document.addEventListener('mousedown', (e) => {
    if (e.target.closest('#settings-panel') || e.target.closest('#btn-settings') || e.target.closest('#settings-overlay')) return;
    if (!isHidden('#download-panel') && !e.target.closest('#download-panel') && !e.target.closest('#btn-download')) {
      closeDownloadPanel();
    }
    if (!isHidden('#bookmarks-panel') && !e.target.closest('#bookmarks-panel') && !e.target.closest('#btn-bookmarks')) {
      closeBookmarksPanel();
    }
  });
}

function showToast(msg) {
  let toast = $('#toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.display = 'block';
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toast.style.display = 'none'; }, 2200);
}

// ==================== 插件系统（渲染进程） ====================
// 插件包 = plugin.json（清单）+ main.js（入口）。入口代码在浏览器 UI 渲染进程中执行，
// 通过受限的 api 对象使用工具栏按钮、标签页、剪贴板、通知、页面样式与插件设置。
let pluginRuntime = { source: 'auto', plugins: [], installed: [], lastError: '' };
let pluginCatalogAll = [];
let pluginCatalogInfo = { ok: false, provider: '', base: '', updatedAt: '', errors: [], error: '' };
let pluginCatalogLoaded = false;
let pluginCatalogLoading = false;
let pluginInstallingId = '';
const pluginSettingListeners = {}; // pluginId -> [fn]
const pluginToolbar = {}; // pluginId -> { icon, title, onClick, btn }  插件注册的工具栏动作
const EXT_PIN_KEY = 'ge.ext.pinned';
let pinnedPlugins = [];
try { pinnedPlugins = JSON.parse(localStorage.getItem(EXT_PIN_KEY) || '[]'); } catch (_) { pinnedPlugins = []; }
if (!Array.isArray(pinnedPlugins)) pinnedPlugins = [];

// 所有应用/插件/界面默认图标统一为 Go Explorer 标志（assets/logo.png）
const PLUGIN_DEFAULT_ICON = '<img class="ge-default-icon" src="../../assets/logo.png" alt="" draggable="false">';

function isZh() {
  return !String((config && config.language) || 'zh-CN').toLowerCase().startsWith('en');
}

function sanitizeSvg(svg) {
  let s = String(svg || '').trim();
  if (!s || s.length > 4000 || !/^<svg[\s>]/i.test(s)) return '';
  return s.replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

function pluginIcon(manifest) {
  const svg = manifest && manifest.icon ? sanitizeSvg(manifest.icon) : '';
  return svg || PLUGIN_DEFAULT_ICON;
}

function pluginName(m) { return (isZh() ? (m.name || m.nameEn) : (m.nameEn || m.name)) || m.id; }
function pluginDesc(m) { return (isZh() ? (m.description || m.descriptionEn) : (m.descriptionEn || m.description)) || ''; }

function installedEntry(id) {
  return (pluginRuntime.installed || []).find((x) => x.manifest.id === id) || null;
}

function addPluginButton(pid, opts) {
  const o = opts || {};
  const old = pluginToolbar[pid];
  if (old && old.btn && old.btn.parentNode) old.btn.parentNode.removeChild(old.btn);
  const btn = document.createElement('button');
  btn.className = 'icon-btn plugin-btn';
  btn.dataset.plugin = pid;
  btn.title = String(o.title || pid);
  btn.innerHTML = sanitizeSvg(o.icon) || PLUGIN_DEFAULT_ICON;
  btn.addEventListener('click', async () => {
    try {
      if (typeof o.onClick === 'function') await o.onClick();
    } catch (e) {
      warn('插件按钮出错 ' + pid, e && e.message);
      showToast(t('plugins.failed', (e && e.message) || String(e)));
    }
  });
  pluginToolbar[pid] = { icon: o.icon || '', title: String(o.title || pid), onClick: typeof o.onClick === 'function' ? o.onClick : null, btn };
  syncPinnedButtons();
  renderExtPanel();
  return {
    remove() {
      if (pluginToolbar[pid] && pluginToolbar[pid].btn === btn) delete pluginToolbar[pid];
      try { btn.remove(); } catch (_) {}
      syncPinnedButtons();
      renderExtPanel();
    },
    setTitle(title) { if (title != null) btn.title = String(title); },
    setActive(on) { btn.classList.toggle('active', !!on); },
  };
}

// ==================== 插件菜单（Edge 风格扩展面板） ====================
function savePinnedPlugins() {
  try { localStorage.setItem(EXT_PIN_KEY, JSON.stringify(pinnedPlugins)); } catch (_) {}
}

function syncPinnedButtons() {
  const box = $('#plugin-buttons');
  if (!box) return;
  // 把已固定插件的按钮挂到工具栏，其余收进统一插件菜单
  for (const pid of Object.keys(pluginToolbar)) {
    const b = pluginToolbar[pid] && pluginToolbar[pid].btn;
    if (!b) continue;
    if (pinnedPlugins.indexOf(pid) >= 0) {
      if (b.parentNode !== box) box.appendChild(b);
    } else if (b.parentNode) {
      b.parentNode.removeChild(b);
    }
  }
}

const PIN_SVG = '<svg viewBox="0 0 24 24"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V16a1 1 0 001 1h12a1 1 0 001-1v-.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V7a1 1 0 011-1 2 2 0 000-4H8a2 2 0 000 4 1 1 0 011 1z"/></svg>';

function togglePin(pid) {
  const i = pinnedPlugins.indexOf(pid);
  if (i >= 0) pinnedPlugins.splice(i, 1);
  else pinnedPlugins.push(pid);
  savePinnedPlugins();
  syncPinnedButtons();
  renderExtPanel();
}

async function runPluginAction(pid) {
  const tb = pluginToolbar[pid];
  if (!tb || typeof tb.onClick !== 'function') return;
  try { await tb.onClick(); } catch (e) {
    warn('插件按钮出错 ' + pid, e && e.message);
    showToast(t('plugins.failed', (e && e.message) || String(e)));
  }
}

function buildExtPayload() {
  const installed = (pluginRuntime.installed || []);
  const items = installed.map((it) => {
    const m = it.manifest;
    const id = String(m.id);
    const tb = pluginToolbar[id];
    // 优先使用插件自带图标，其次用插件注册按钮时的图标，最后回退到统一的 Ge 标志
    const icon = (m.icon && sanitizeSvg(m.icon)) || (tb && tb.icon && sanitizeSvg(tb.icon)) || PLUGIN_DEFAULT_ICON;
    return {
      id,
      name: pluginName(m),
      desc: pluginDesc(m) || '',
      icon,
      pinned: pinnedPlugins.indexOf(id) >= 0,
    };
  });
  return {
    dark: document.body.classList.contains('theme-dark'),
    height: Math.min(520, Math.max(140, 16 + Math.max(items.length, 1) * 40 + 88)),
    items,
    texts: {
      manage: t('ext.manage'),
      getMore: t('ext.getMore'),
      empty: t('ext.empty'),
      pin: t('ext.pin'),
      unpin: t('ext.unpin'),
    },
  };
}

function renderExtPanel() {
  if (popupMode !== 'ext') return;
  try { api.updateExtPopup(buildExtPayload()); } catch (_) { /* ignore */ }
}

function openExtPanel() {
  const btn = $('#btn-extensions');
  if (!btn) return;
  if (!isHidden('#settings-panel')) closeSettings();
  if (!isHidden('#download-panel')) closeDownloadPanel();
  if (!isHidden('#bookmarks-panel')) closeBookmarksPanel();
  if (popupMode === 'engine') closeEngineMenu();
  const r = btn.getBoundingClientRect();
  const payload = Object.assign(buildExtPayload(), { right: r.right, bottom: r.bottom });
  try { api.togglePopup({ mode: 'ext', payload }); } catch (e) { warn('打开插件菜单失败', e.message); }
}

function closeExtPanel(silent) {
  try { if (api && popupMode) api.closePopup(); } catch (_) { /* ignore */ }
}

function toggleExtPanel() {
  if (popupMode === 'ext') { try { api.closePopup(); } catch (_) { /* ignore */ } return; }
  openExtPanel();
}

function handlePopupEvent(ev) {
  const type = String(ev.type || '');
  if (type === 'pick-engine') {
    setDefaultEngine(String(ev.id || ''));
    return;
  }
  if (type === 'ext-pin') {
    togglePin(String(ev.id || ''));
    return;
  }
  if (type === 'ext-action') {
    const id = String(ev.id || '');
    if (!pluginToolbar[id]) { openSettings(); switchSection('plugins'); return; }
    runPluginAction(id);
    return;
  }
  if (type === 'ext-manage' || type === 'ext-store') {
    openSettings();
    switchSection('plugins');
    if (type === 'ext-store') {
      const sec = document.querySelector('.sp-section[data-section="plugins"]');
      if (sec) sec.scrollTop = 0;
      const ps = $('#plugin-search');
      if (ps) { try { ps.focus(); ps.scrollIntoView({ block: 'center' }); } catch (_) {} }
    }
  }
}

// ==================== 插件查看器（查看类插件的统一展示壳） ====================
// 插件通过 api.viewer.open() 打开一个覆盖工具栏以下区域的查看容器，在容器 root 内自行构建界面，
// 可复用 styles.css 中 pv-bar / pv-btn / pv-info / pv-body / pv-pane / pv-pre / pv-checker 等公共类。
let activeViewer = null; // { pid, onClose, el }

function closePluginViewer(silent) {
  const cur = activeViewer;
  if (!cur) return;
  activeViewer = null;
  try { if (typeof cur.onClose === 'function') cur.onClose(); } catch (e) { warn('查看器关闭回调出错', e && e.message); }
  const el = $('#plugin-viewer');
  if (el) el.classList.add('hidden');
  const root = $('#pv-root'); if (root) root.innerHTML = '';
  const icon = $('#pv-icon'); if (icon) icon.innerHTML = '';
  const sub = $('#pv-sub'); if (sub) sub.textContent = '';
  if (!silent && isHidden('#settings-panel') && isHidden('#download-panel') && isHidden('#bookmarks-panel')) setOverlay(false);
}

function openPluginViewer(pid, opts) {
  const o = opts || {};
  if (activeViewer) closePluginViewer(true);
  // 关闭其它面板，避免互相遮挡
  if (!isHidden('#settings-panel')) closeSettings();
  if (!isHidden('#bookmarks-panel')) closeBookmarksPanel();
  if (!isHidden('#download-panel')) closeDownloadPanel();
  const el = $('#plugin-viewer');
  if (!el) return null;
  activeViewer = { pid, onClose: typeof o.onClose === 'function' ? o.onClose : null };
  const iconEl = $('#pv-icon'); if (iconEl) iconEl.innerHTML = sanitizeSvg(o.icon) || PLUGIN_DEFAULT_ICON;
  const titleEl = $('#pv-title'); if (titleEl) titleEl.textContent = String(o.title || '查看器');
  const subEl = $('#pv-sub'); if (subEl) subEl.textContent = String(o.subtitle || '');
  const root = $('#pv-root');
  if (root) root.innerHTML = '';
  el.classList.remove('hidden');
  setOverlay(true);
  return {
    root,
    setTitle: (text) => { if (titleEl) titleEl.textContent = String(text == null ? '' : text); },
    setSubtitle: (text) => { if (subEl) subEl.textContent = String(text == null ? '' : text); },
    setIcon: (svg) => { if (iconEl) iconEl.innerHTML = sanitizeSvg(svg) || PLUGIN_DEFAULT_ICON; },
    close: () => { if (activeViewer && activeViewer.pid === pid) closePluginViewer(); },
    isOpen: () => !!(activeViewer && activeViewer.pid === pid),
  };
}

function createPluginApi(manifest) {
  const pid = manifest.id;
  const apiObj = {
    plugin: { id: pid, version: manifest.version, name: pluginName(manifest), manifest },
    settings: {
      get: async () => {
        const inst = installedEntry(pid);
        return (inst && inst.settings) ? Object.assign({}, inst.settings) : {};
      },
      set: async (patch) => {
        const r = await api.setPluginSetting(pid, null, patch || {});
        if (!r || !r.ok) throw new Error((r && r.error) || '保存设置失败');
        return r.settings || {};
      },
      onChange: (cb) => {
        if (typeof cb !== 'function') return () => {};
        if (!pluginSettingListeners[pid]) pluginSettingListeners[pid] = [];
        pluginSettingListeners[pid].push(cb);
        return () => {
          pluginSettingListeners[pid] = (pluginSettingListeners[pid] || []).filter((f) => f !== cb);
        };
      },
    },
    toolbar: {
      addButton: (o) => addPluginButton(pid, o),
    },
    tabs: {
      getActive: async () => {
        const cur = tabs.find((x) => x.id === activeId);
        return cur ? { id: cur.id, title: cur.title || '', url: cur.url || '' } : null;
      },
      list: async () => tabs.map((x) => ({ id: x.id, title: x.title || '', url: x.url || '' })),
      create: (url) => { api.newTab(url || undefined); },
    },
    clipboard: {
      write: (text) => { try { api.writeClipboard(String(text == null ? '' : text)); } catch (_) {} },
      read: () => api.readClipboard(),
    },
    notify: (text) => showToast(String(text == null ? '' : text)),
    styles: {
      setPageCSS: (css) => { api.setPluginPageCSS(pid, String(css == null ? '' : css)).catch(() => {}); },
    },
    viewer: {
      // 弹出系统文件选择框并读取文件：{ ok, name, ext, size, mime, dataUrl, text } 或 { canceled: true }
      pickFile: (opts) => api.pickFile(opts || {}),
      // 打开查看器容器：返回 { root, setTitle, setSubtitle, setIcon, close, isOpen }
      open: (opts) => openPluginViewer(pid, opts || {}),
    },
  };
  return apiObj;
}

function applyPluginRuntime(rt) {
  pluginRuntime = rt && typeof rt === 'object' ? rt : { source: 'auto', plugins: [], installed: [] };
  const box = $('#plugin-buttons');
  if (box) box.innerHTML = '';
  for (const k of Object.keys(pluginToolbar)) delete pluginToolbar[k];
  for (const p of (pluginRuntime.plugins || [])) {
    try {
      // 插件入口在渲染进程内以受限 api 对象运行
      const fn = new Function('api', String(p.code || ''));
      fn(createPluginApi(p.manifest));
    } catch (e) {
      warn('插件加载失败 ' + (p.manifest && p.manifest.id), e && e.message);
      showToast(t('plugins.failed', (p.manifest && p.manifest.name || '') + ': ' + ((e && e.message) || e)));
    }
  }
  syncPinnedButtons();
  renderExtPanel();
  const srcSel = $('#plugin-source');
  if (srcSel && pluginRuntime.source) srcSel.value = pluginRuntime.source;
  renderInstalledPlugins();
  renderStoreList();
}

function handlePluginSettingsEvent(ev) {
  if (!ev || !ev.id) return;
  const inst = installedEntry(ev.id);
  if (inst) inst.settings = ev.settings || inst.settings;
  for (const p of (pluginRuntime.plugins || [])) {
    if (p.manifest.id === ev.id) p.settings = ev.settings || p.settings;
  }
  const list = pluginSettingListeners[ev.id] || [];
  for (const cb of list) {
    try { cb(ev.settings || {}, ev.key, ev.value); } catch (e) { warn('插件设置回调出错', e.message); }
  }
}

async function loadPlugins() {
  try {
    const rt = await api.getPluginsRuntime();
    applyPluginRuntime(rt);
  } catch (e) { warn('读取插件失败', e.message); }
}

async function loadPluginCatalog(refresh) {
  if (pluginCatalogLoading) return;
  pluginCatalogLoading = true;
  const status = $('#plugin-store-status');
  if (status) { status.classList.remove('error'); status.textContent = t('plugins.loading'); }
  const source = ($('#plugin-source') && $('#plugin-source').value) || 'auto';
  const query = ($('#plugin-search') && $('#plugin-search').value.trim()) || '';
  try {
    const r = await api.getPluginCatalog({ source, query, refresh: !!refresh });
    pluginCatalogInfo = r || { ok: false, plugins: [], error: 'no response' };
    pluginCatalogAll = (r && r.plugins) || [];
    pluginCatalogLoaded = true;
  } catch (e) {
    pluginCatalogInfo = { ok: false, plugins: [], error: e.message || String(e) };
    pluginCatalogAll = [];
  }
  pluginCatalogLoading = false;
  if (status) {
    if (pluginCatalogInfo.ok) {
      status.classList.remove('error');
      const prov = pluginCatalogInfo.provider === 'github' ? 'GitHub' : 'Gitee';
      const n = pluginCatalogAll.length;
      status.textContent = `${t('plugins.from', prov)} · ${n} ${isZh() ? '个插件' : (n === 1 ? 'plugin' : 'plugins')}${pluginCatalogInfo.updatedAt ? ' · ' + pluginCatalogInfo.updatedAt : ''}`;
    } else {
      status.classList.add('error');
      status.textContent = t('plugins.loadError', pluginCatalogInfo.error || '');
    }
  }
  renderStoreList();
}

function storeMatchesQuery(p, q) {
  if (!q) return true;
  const hay = [p.id, p.name, p.nameEn, p.description, p.descriptionEn, (p.tags || []).join(' ')].join(' ').toLowerCase();
  return hay.includes(q.toLowerCase());
}

function renderStoreList() {
  const box = $('#plugin-store-list');
  if (!box) return;
  const q = ($('#plugin-search') && $('#plugin-search').value.trim()) || '';
  const items = pluginCatalogAll.filter((p) => storeMatchesQuery(p, q));
  if (!pluginCatalogLoaded) { box.innerHTML = ''; return; }
  if (!items.length) {
    box.innerHTML = `<div class="plugin-empty">${escapeHtml(pluginCatalogInfo.ok ? t('plugins.empty') : (pluginCatalogInfo.error || ''))}</div>`;
    return;
  }
  box.innerHTML = items.map((p) => {
    const name = isZh() ? (p.name || p.nameEn) : (p.nameEn || p.name);
    const desc = isZh() ? (p.description || p.descriptionEn) : (p.descriptionEn || p.description);
    const tags = (p.tags || []).slice(0, 4).map((x) => `<span class="tag">${escapeHtml(x)}</span>`).join('');
    let action = '';
    if (pluginInstallingId === p.id) action = `<button class="btn primary sm" disabled>${escapeHtml(t('plugins.installing'))}</button>`;
    else if (p.hasUpdate) action = `<button class="btn primary sm" data-op="install" data-id="${escapeHtml(p.id)}">${escapeHtml(t('plugins.update', p.version))}</button>`;
    else if (p.installed) action = `<button class="btn sm" disabled>${escapeHtml(t('plugins.installed'))}</button>`;
    else action = `<button class="btn primary sm" data-op="install" data-id="${escapeHtml(p.id)}">${escapeHtml(t('plugins.install'))}</button>`;
    const sizeTxt = p.size ? fmtSize(p.size) : '';
    return `<div class="plugin-card">
      <span class="p-icon">${sanitizeSvg(p.icon) || PLUGIN_DEFAULT_ICON}</span>
      <div class="p-body">
        <div class="p-title">${escapeHtml(name)}<span class="p-ver">v${escapeHtml(p.version)}</span>${tags}</div>
        <div class="p-desc">${escapeHtml(desc || '')}</div>
        <div class="p-meta">${p.author ? escapeHtml((isZh() ? '作者 ' : 'by ') + p.author) + ' · ' : ''}${escapeHtml(p.provider === 'github' ? 'GitHub' : 'Gitee')}${sizeTxt ? ' · ' + sizeTxt : ''}</div>
      </div>
      <div class="p-actions">${action}</div>
    </div>`;
  }).join('');
  box.querySelectorAll('button[data-op="install"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = pluginCatalogAll.find((x) => x.id === btn.dataset.id);
      if (item) installPluginFlow(item);
    });
  });
}

async function installPluginFlow(item) {
  if (pluginInstallingId) return;
  pluginInstallingId = item.id;
  renderStoreList();
  let r;
  try {
    r = await api.installPlugin({ id: item.id, base: item.base });
  } catch (e) { r = { ok: false, error: e.message || String(e) }; }
  pluginInstallingId = '';
  if (r && r.ok) {
    const wasUpdate = !!item.installed;
    item.installed = true;
    item.installedVersion = r.version || item.version;
    item.hasUpdate = false;
    item.enabled = true;
    showToast(wasUpdate ? t('plugins.updateOk', r.version || item.version) : t('plugins.installOk', pluginName(item)));
  } else {
    showToast(t('plugins.installFail', (r && r.error) || ''));
  }
  renderStoreList();
  renderInstalledPlugins();
}

function refreshPluginViews() {
  renderInstalledPlugins();
  renderStoreList();
}

function renderInstalledPlugins() {
  const box = $('#plugin-installed-list');
  if (!box) return;
  const installed = pluginRuntime.installed || [];
  if (!installed.length) {
    box.innerHTML = `<div class="plugin-empty">${escapeHtml(t('plugins.noInstalled'))}</div>`;
    return;
  }
  box.innerHTML = installed.map((it) => {
    const m = it.manifest;
    const id = escapeHtml(m.id);
    const name = escapeHtml(pluginName(m));
    const settingsHtml = (m.settings || []).length
      ? `<div class="plugin-settings">${m.settings.map((def) => pluginSettingRowHtml(m, def, it.settings || {})).join('')}</div>`
      : `<div class="plugin-nosettings">${escapeHtml(t('plugins.noSettings'))}</div>`;
    return `<div class="plugin-item" data-plugin="${id}">
      <div class="plugin-item-head">
        <span class="p-icon">${pluginIcon(m)}</span>
        <div class="p-body">
          <div class="p-title">${name}<span class="p-ver">v${escapeHtml(m.version)}</span><span class="tag${it.enabled ? ' on' : ''}">${escapeHtml(it.enabled ? t('plugins.enabled') : t('plugins.disabled'))}</span></div>
          <div class="p-sub">${escapeHtml(pluginDesc(m) || '')}</div>
        </div>
        <div class="p-actions">
          <span class="plugin-switch${it.enabled ? ' on' : ''}" data-op="toggle" data-id="${id}" title="${escapeHtml(it.enabled ? t('plugins.disabled') : t('plugins.enabled'))}"></span>
          <button class="btn" data-op="uninstall" data-id="${id}">${escapeHtml(t('plugins.uninstall'))}</button>
        </div>
      </div>
      ${settingsHtml}
    </div>`;
  }).join('');

  box.querySelectorAll('[data-op="toggle"]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = el.dataset.id;
      const inst = installedEntry(id);
      if (!inst) return;
      const r = await api.setPluginEnabled(id, !inst.enabled);
      if (r && !r.ok) showToast(r.error || '');
    });
  });
  box.querySelectorAll('[data-op="uninstall"]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = el.dataset.id;
      const inst = installedEntry(id);
      if (!inst) return;
      if (!confirm(t('plugins.uninstallConfirm', pluginName(inst.manifest)))) return;
      const r = await api.uninstallPlugin(id);
      if (r && r.ok) showToast(t('plugins.uninstallOk', pluginName(inst.manifest)));
      else showToast((r && r.error) || '');
    });
  });
  box.querySelectorAll('[data-setting-plugin]').forEach((el) => {
    const pid = el.dataset.settingPlugin;
    const key = el.dataset.settingKey;
    const type = el.dataset.settingType;
    const evt = (type === 'boolean' || type === 'select') ? 'change' : 'change';
    el.addEventListener(evt, async () => {
      let val;
      if (type === 'boolean') val = el.value === 'true';
      else if (type === 'number') val = Number(el.value);
      else val = el.value;
      const r = await api.setPluginSetting(pid, key, val);
      if (!r || !r.ok) {
        showToast((r && r.error) || '');
        return;
      }
      const inst = installedEntry(pid);
      if (inst) inst.settings = r.settings;
      const p = (pluginRuntime.plugins || []).find((x) => x.manifest.id === pid);
      if (p) p.settings = r.settings;
    });
  });
}

function pluginSettingRowHtml(manifest, def, settings) {
  const zh = isZh();
  const id = escapeHtml(manifest.id);
  const key = escapeHtml(def.key);
  const label = escapeHtml(zh ? (def.label || def.labelEn || def.key) : (def.labelEn || def.label || def.key));
  const hint = escapeHtml(zh ? (def.hint || def.hintEn || '') : (def.hintEn || def.hint || ''));
  const cur = Object.prototype.hasOwnProperty.call(settings, def.key) ? settings[def.key] : def.default;
  let control = '';
  if (def.type === 'boolean') {
    control = `<select class="control short" data-setting-plugin="${id}" data-setting-key="${key}" data-setting-type="boolean">
      <option value="true"${cur ? ' selected' : ''}>${escapeHtml(zh ? '开启' : 'On')}</option>
      <option value="false"${!cur ? ' selected' : ''}>${escapeHtml(zh ? '关闭' : 'Off')}</option>
    </select>`;
  } else if (def.type === 'number') {
    const min = typeof def.min === 'number' ? ` min="${def.min}"` : '';
    const max = typeof def.max === 'number' ? ` max="${def.max}"` : '';
    control = `<input class="control short" type="number"${min}${max} value="${escapeHtml(String(cur == null ? '' : cur))}" data-setting-plugin="${id}" data-setting-key="${key}" data-setting-type="number">`;
  } else if (def.type === 'select') {
    const opts = (def.options || []).map((o) => `<option value="${escapeHtml(o.value)}"${String(o.value) === String(cur) ? ' selected' : ''}>${escapeHtml(zh ? (o.label || o.labelEn) : (o.labelEn || o.label))}</option>`).join('');
    control = `<select class="control" data-setting-plugin="${id}" data-setting-key="${key}" data-setting-type="select">${opts}</select>`;
  } else if (def.type === 'textarea') {
    control = `<textarea class="control" data-setting-plugin="${id}" data-setting-key="${key}" data-setting-type="textarea">${escapeHtml(cur == null ? '' : cur)}</textarea>`;
  } else {
    control = `<input class="control" type="text" value="${escapeHtml(cur == null ? '' : cur)}" data-setting-plugin="${id}" data-setting-key="${key}" data-setting-type="text">`;
  }
  return `<div class="setting-row">
    <div class="setting-info"><div class="setting-label">${label}</div>${hint ? `<div class="setting-hint">${hint}</div>` : ''}</div>
    ${control}
  </div>`;
}

init();
