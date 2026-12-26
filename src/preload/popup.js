/**
 * 弹出菜单窗口（搜索引擎下拉 / 插件菜单）的预加载桥接
 * 该窗口只负责显示与把用户选择回传给主进程，不直接访问 Node。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gePopup', {
  send: (type, payload) => ipcRenderer.send('popup:event', Object.assign({ type: String(type || '') }, payload || {})),
});
