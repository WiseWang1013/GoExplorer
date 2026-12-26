/**
 * 浮动菜单窗口（搜索引擎下拉 / 插件菜单 / 下载面板）的预加载桥接
 * 沙箱预加载不支持相对 require，这里只暴露下载面板需要的白名单 API（与主窗口 window.goExplorer 同名同参），
 * 另外提供 gePopup.send 把菜单事件回传给主进程。
 */
const { contextBridge, ipcRenderer } = require('electron');

const send = (ch, payload) => ipcRenderer.send(ch, payload);
const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const listen = (ch, cb) => ipcRenderer.on(ch, (_e, value) => cb(value));

contextBridge.exposeInMainWorld('goExplorer', {
  getConfig: () => call('config:get'),
  getLocaleDict: () => call('i18n:dict'),
  readClipboard: () => call('clipboard:read'),
  writeClipboard: (text) => send('clipboard:write', text),

  listDownloads: () => call('download:list'),
  listDownloadHistory: () => call('download:history'),
  startDownload: (url) => call('download:start', url),
  startDownloadWithChoice: (url) => call('download:start-choice', url),
  redownload: (payload) => call('download:redownload', payload),
  pauseDownload: (id) => call('download:pause', id),
  resumeDownload: (id) => call('download:resume', id),
  cancelDownload: (id) => call('download:cancel', id),
  openDownloadFile: (id) => call('download:open-file', id),
  showDownloadInFolder: (id) => call('download:show-in-folder', id),
  deleteDownloadFile: (id) => call('download:delete-file', id),
  openDownloadFolder: () => call('download:open-folder'),
  setAutoOpenType: (ext, on) => call('download:set-auto-open', ext, on),
  removeDownloadHistory: (id) => call('download:history-remove', id),
  clearDownloadHistory: (beforeMs) => call('download:history-clear', beforeMs || 0),
  answerSave: (choice) => call('download:save-choice', choice),
  onDownloadChanged: (cb) => listen('download:changed', cb),
  onDownloadStarted: (cb) => listen('download:started', cb),
  onSaveAsk: (cb) => listen('download:ask', cb),
});

contextBridge.exposeInMainWorld('gePopup', {
  send: (type, payload) => ipcRenderer.send('popup:event', Object.assign({ type: String(type || '') }, payload || {})),
});
