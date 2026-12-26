/**
 * 普通网页 / 错误页的最小桥接：仅暴露“重新加载当前标签页”与 magnet 链接转交下载，不向网页暴露任何浏览器内部能力
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('goExplorerPage', {
  retry: () => ipcRenderer.send('page:retry'),
});

// 网页里点击 magnet: 链接时交给浏览器下载服务，而不是弹系统外部协议或毫无反应
function forwardMagnet(e) {
  try {
    var el = e.target;
    while (el && el !== document && !(el.tagName === 'A' && el.getAttribute)) el = el.parentNode;
    if (!el || el.tagName !== 'A') return;
    var href = el.getAttribute('href') || '';
    if (/^magnet:\?/i.test(href)) {
      e.preventDefault();
      e.stopPropagation();
      ipcRenderer.send('download:magnet', href);
    }
  } catch (_) { /* ignore */ }
}
window.addEventListener('click', forwardMagnet, true);
window.addEventListener('auxclick', forwardMagnet, true);
