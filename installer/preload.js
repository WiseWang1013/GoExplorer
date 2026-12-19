/**
 * Go Explorer 统一安装向导（受限桥接）
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('setup', {
  info: () => ipcRenderer.invoke('setup:info'),
  chooseDir: (current) => ipcRenderer.invoke('setup:choose-dir', current),
  install: (opts) => ipcRenderer.invoke('setup:install', opts),
  listInstalled: () => ipcRenderer.invoke('setup:list-installed'),
  uninstall: (dir) => ipcRenderer.invoke('setup:uninstall', dir),
  cancel: () => ipcRenderer.send('setup:cancel'),
  launch: (exePath, dir) => ipcRenderer.invoke('setup:launch', { exePath, dir }),
  minimize: () => ipcRenderer.send('win:minimize'),
  close: () => ipcRenderer.send('win:close'),
  onProgress: (cb) => ipcRenderer.on('setup:progress', (_e, p) => cb(p)),
});
