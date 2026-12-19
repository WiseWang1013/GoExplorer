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
    if (!isHidden('#download-panel')) refreshDownloads();
    const dot = $('#download-dot'); if (dot) dot.classList.remove('hidden');
  }); } catch (e) { warn('onDownloadChanged 失败', e.message); }
  try { api.onSaveAsk((info) => {
    openDownloadPanel();
    showSaveAsk(info && info.filename);
  }); } catch (e) { warn('onSaveAsk 失败', e.message); }
  try { api.onFocusAddress(() => { const o = $('#omnibox'); if (o) { o.focus(); o.select(); } }); } catch (e) {}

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
}

// ---------- 搜索引擎 ----------
function renderEngineSelect() {
  const sel = $('#engine-select');
  if (!sel) return;
  sel.innerHTML = searchEngines.map((e) => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('');
  sel.value = defaultEngine;
  updateBadge();
}

function updateBadge() {
  const e = searchEngines.find((x) => x.id === defaultEngine) || searchEngines[0];
  if (!e) return;
  const badge = $('#engine-badge');
  if (!badge) return;
  badge.textContent = e.icon;
  badge.style.background = e.color;
}

function renderSearchEngines() {
  const grid = $('#set-engines');
  if (!grid) return;
  grid.innerHTML = searchEngines.map((e) => `
    <div class="engine-card ${e.id === defaultEngine ? 'selected' : ''}" data-id="${e.id}" title="${escapeHtml(e.url)}">
      <span class="badge" style="background:${e.color}">${escapeHtml(e.icon)}</span>
      <span class="ename">${escapeHtml(e.name)}</span>
      <svg class="check" viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>
    </div>`).join('');
  grid.querySelectorAll('.engine-card').forEach((el) => {
    el.addEventListener('click', async () => {
      defaultEngine = el.dataset.id;
      try { await api.setConfig({ defaultSearchEngine: defaultEngine }); } catch (e) { warn(e.message); }
      config.defaultSearchEngine = defaultEngine;
      renderSearchEngines();
      renderEngineSelect();
    });
  });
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
  const ov = $('#settings-overlay'), panel = $('#settings-panel');
  if (!ov || !panel) return;
  ov.classList.remove('hidden');
  panel.classList.remove('hidden');
  setOverlay(true);
  refreshSettings();
}

function closeSettings() {
  const ov = $('#settings-overlay'), panel = $('#settings-panel');
  if (ov) ov.classList.add('hidden');
  if (panel) panel.classList.add('hidden');
  setOverlay(false);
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
    const pct = d.totalSize > 0 ? Math.min(100, Math.round((d.downloaded / d.totalSize) * 100)) : 0;
    const extra = d.status === 'downloading' ? ` · ${fmtSize(d.speed)}/s` : '';
    const detail = d.status === 'error' ? ` · ${escapeHtml(d.error || '')}` : '';
    let actions = '';
    if (d.status === 'downloading' || d.status === 'queued') actions = `<button data-act="pause" data-id="${d.id}">${escapeHtml(t('download.action.pause'))}</button>`;
    else if (d.status === 'paused' || d.status === 'error') actions = `<button data-act="resume" data-id="${d.id}">${escapeHtml(t('download.action.resume'))}</button>`;
    if (d.status === 'completed') actions += `<button data-act="open" data-id="${d.id}">${escapeHtml(t('download.action.open'))}</button>`;
    actions += `<button data-act="cancel" data-id="${d.id}">${escapeHtml(t('download.action.cancel'))}</button>`;
    return `<div class="dl-item">
      <div class="dl-top"><span class="dl-name" title="${escapeHtml(d.savePath)}">${escapeHtml(d.filename)}</span><span class="dl-size">${fmtSize(d.downloaded)} / ${fmtSize(d.totalSize)}</span></div>
      <div class="dl-status"><span>${escapeHtml(t('download.status.' + d.status))}${extra}${detail}</span><span>${pct}%</span></div>
      <div class="dl-bar"><i style="width:${pct}%;background:${d.status === 'error' ? '#ea4335' : 'var(--accent)'}"></i></div>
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
  return /^https?:\/\/\S+$/i.test((text || '').trim());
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
  setOverlay(false);
}

// 打开下载面板（不切换：面板已打开时保持）
function openDownloadPanel() {
  // 两个面板互斥
  const ov = $('#settings-overlay'), sp = $('#settings-panel');
  if (ov) ov.classList.add('hidden');
  if (sp) sp.classList.add('hidden');
  const panel = $('#download-panel');
  if (!panel) return;
  panel.classList.remove('hidden');
  const dot = $('#download-dot'); if (dot) dot.classList.add('hidden');
  setOverlay(true);
  autoPasteLink(true);   // 打开面板时自动读取剪贴板里的链接
  refreshDownloads();
  clearInterval(downloadTimer);
  downloadTimer = setInterval(() => {
    if (isHidden('#download-panel')) { clearInterval(downloadTimer); downloadTimer = null; return; }
    refreshDownloads();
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
  on('#engine-select', 'change', (e) => {
    defaultEngine = e.target.value;
    api.setConfig({ defaultSearchEngine: defaultEngine }).catch(() => {});
    config.defaultSearchEngine = defaultEngine;
    renderSearchEngines();
    updateBadge();
  });

  // 下载按钮
  on('#btn-download', 'click', toggleDownloadPanel);
  on('#download-close', 'click', closeDownloadPanel);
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

  // 点击面板外部关闭（不含按钮与面板本身）
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('#download-panel') && !e.target.closest('#btn-download')
        && !e.target.closest('#settings-panel') && !e.target.closest('#btn-settings')) {
      if (!isHidden('#download-panel')) closeDownloadPanel();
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

init();
