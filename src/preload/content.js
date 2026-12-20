/**
 * 普通网页 / 错误页的最小桥接：仅暴露“重新加载当前标签页”，不向网页暴露任何浏览器内部能力
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('goExplorerPage', {
  retry: () => ipcRenderer.send('page:retry'),
});
