/**
 * 新标签页专用桥接：仅暴露快捷方式读写与配置读取
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('newtabAPI', {
  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  setShortcuts: (shortcuts) => ipcRenderer.invoke('shortcuts:set', shortcuts),
  getConfig: () => ipcRenderer.invoke('config:get'),
});
