/**
 * 新标签页专用桥接：仅暴露快捷方式读写与配置读取
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('newtabAPI', {
  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  setShortcuts: (shortcuts) => ipcRenderer.invoke('shortcuts:set', shortcuts),
  getConfig: () => ipcRenderer.invoke('config:get'),
  openGame: () => ipcRenderer.send('game:open'),
  // 搜索/地址输入统一交给主进程导航：实时读取当前默认搜索引擎，避免把引擎固化在 data URL 里
  go: (input) => ipcRenderer.send('nav:go', input),
});
// 错误页复用新标签页 preload 时也能“重新加载此标签”
contextBridge.exposeInMainWorld('goExplorerPage', {
  retry: () => ipcRenderer.send('page:retry'),
});
