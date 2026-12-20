/**
 * 安全桥接层：仅暴露白名单 API，渲染进程无法直接访问 Node/Electron
 */
const { contextBridge, ipcRenderer } = require('electron');

const send = (ch, payload) => ipcRenderer.send(ch, payload);
const call = (ch, payload) => ipcRenderer.invoke(ch, payload);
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
  pauseDownload: (id) => call('download:pause', id),
  resumeDownload: (id) => call('download:resume', id),
  cancelDownload: (id) => call('download:cancel', id),
  openDownload: (id) => call('download:open', id),
  getDownloadConfig: () => call('download:config'),
  onDownloadChanged: (cb) => listen('download:changed', cb),
  onSaveAsk: (cb) => listen('download:ask', cb),
  answerSave: (choice) => call('download:save-choice', choice),

  // 系统
  openExternal: (url) => send('shell:open-external', url),
  chooseDir: () => call('dialog:choose-dir'),
});
