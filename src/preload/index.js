/**
 * 安全桥接层：仅暴露白名单 API，渲染进程无法直接访问 Node/Electron
 */
const { contextBridge, ipcRenderer } = require('electron');

const send = (ch, payload) => ipcRenderer.send(ch, payload);
const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const listen = (ch, cb) => ipcRenderer.on(ch, (_e, value) => cb(value));

contextBridge.exposeInMainWorld('goExplorer', {
  // UI 遮罩（面板开合时通知主进程隐藏/恢复网页视图）
  setOverlay: (on) => send('ui:overlay', on),

  // 窗口控制
  minimize: () => send('app:minimize'),
  maximize: () => send('app:maximize'),
  close: () => send('app:close'),

  // 标签页
  newTab: (url) => send('tab:new', url),
  closeTab: (id) => send('tab:close', id),
  switchTab: (id) => send('tab:switch', id),
  listTabs: () => call('tabs:list'),
  onTabs: (cb) => listen('tabs:state', cb),
  onNav: (cb) => listen('nav:state', cb),

  // 导航
  go: (input) => send('nav:go', input),
  back: () => send('nav:back'),
  forward: () => send('nav:forward'),
  reload: () => send('nav:reload'),
  stop: () => send('nav:stop'),
  home: () => send('nav:home'),
  onFocusAddress: (cb) => listen('ui:focus-address', cb),

  // 配置与搜索引擎
  getConfig: () => call('config:get'),
  setConfig: (patch) => call('config:set', patch),
  getSearchEngines: () => call('search:engines'),
  getDefaultEngine: () => call('search:default'),

  // i18n
  getLocaleDict: () => call('i18n:dict'),

  // 当前版本内嵌内核信息（关于页展示）
  getKernelInfo: () => call('kernel:info'),

  // 自动更新
  checkUpdate: () => call('update:check'),
  getUpdateState: () => call('update:state'),
  onUpdateState: (cb) => listen('update:state', cb),

  // 浮动菜单窗口（搜索引擎下拉 / 插件菜单 / 下载面板，独立小窗浮在网页上方）
  togglePopup: (req) => send('popup:toggle', req),
  openPopup: (req) => send('popup:open', req),
  closePopup: () => send('popup:close'),
  updateExtPopup: (payload) => send('popup:update', payload),
  onPopupState: (cb) => listen('ui:popup-state', cb),
  onPopupEvent: (cb) => listen('ui:popup-event', cb),

  // 插件
  getPluginsRuntime: () => call('plugins:runtime'),
  getPluginCatalog: (opts) => call('plugins:catalog', opts),
  installPlugin: (opts) => call('plugins:install', opts),
  uninstallPlugin: (id) => call('plugins:uninstall', id),
  setPluginEnabled: (id, on) => ipcRenderer.invoke('plugins:set-enabled', id, on),
  setPluginSource: (source) => call('plugins:set-source', source),
  setPluginSetting: (id, key, value) => ipcRenderer.invoke('plugins:set-setting', id, key, value),
  setPluginPageCSS: (id, css) => ipcRenderer.invoke('plugins:set-page-css', id, css),
  onPluginsChanged: (cb) => listen('plugins:changed', cb),
  onPluginSettings: (cb) => listen('plugins:settings', cb),

  // 下载
  readClipboard: () => call('clipboard:read'),
  writeClipboard: (text) => send('clipboard:write', text),
  listDownloads: () => call('download:list'),
  startDownload: (url) => call('download:start', url),
  startDownloadWithChoice: (url) => call('download:start-choice', url),
  redownload: (payload) => call('download:redownload', payload),
  pauseDownload: (id) => call('download:pause', id),
  resumeDownload: (id) => call('download:resume', id),
  cancelDownload: (id) => call('download:cancel', id),
  openDownload: (id) => call('download:open', id),
  openDownloadFile: (id) => call('download:open-file', id),
  showDownloadInFolder: (id) => call('download:show-in-folder', id),
  deleteDownloadFile: (id) => call('download:delete-file', id),
  openDownloadFolder: () => call('download:open-folder'),
  setAutoOpenType: (ext, on) => call('download:set-auto-open', ext, on),
  getDownloadConfig: () => call('download:config'),
  onDownloadChanged: (cb) => listen('download:changed', cb),
  onDownloadStarted: (cb) => listen('download:started', cb),
  onSaveAsk: (cb) => listen('download:ask', cb),
  answerSave: (choice) => call('download:save-choice', choice),

  // 系统
  openExternal: (url) => send('shell:open-external', url),
  chooseDir: () => call('dialog:choose-dir'),

  // 缩放 / 全屏 / 遮罩复位
  getZoom: () => call('zoom:get'),
  setZoom: (action) => send('zoom:set', action),
  toggleFullscreen: () => send('window:toggle-fullscreen'),
  getWindowState: () => call('window:state'),
  onZoom: (cb) => listen('ui:zoom', cb),
  onFullscreen: (cb) => listen('ui:fullscreen', cb),
  onOverlayReset: (cb) => listen('ui:overlay-reset', cb),

  // 收藏夹
  listBookmarks: (query) => call('bookmarks:list', query),
  addBookmark: (url, title) => call('bookmarks:add', url, title),
  removeBookmark: (id) => call('bookmarks:remove', id),
  updateBookmark: (id, patch) => call('bookmarks:update', id, patch),
  clearBookmarks: () => call('bookmarks:clear'),
  currentBookmark: () => call('bookmarks:current'),
  onBookmarksChanged: (cb) => listen('bookmarks:changed', cb),

  // 历史记录
  listHistory: (query, limit) => call('history:list', query, limit),
  removeHistory: (id) => call('history:remove', id),
  clearHistory: () => call('history:clear'),
  onHistoryChanged: (cb) => listen('history:changed', cb),

  // 下载记录
  listDownloadHistory: () => call('download:history'),
  removeDownloadHistory: (id) => call('download:history-remove', id),
  clearDownloadHistory: (beforeMs) => call('download:history-clear', beforeMs || 0),

  // 清除浏览数据（含确认框，由主进程弹原生对话框）
  clearBrowsingData: (opts) => call('privacy:clear', opts),
  privacyStats: () => call('privacy:stats'),

  // 内置小游戏
  openGame: () => send('game:open'),

  // 查看类插件：选择本地文件（主进程弹系统文件选择框并读取）
  pickFile: (opts) => call('dialog:pick-file', opts),
  // 主进程轻提示
  onToast: (cb) => listen('ui:toast', cb),
});
