/**
 * 内核变体信息
 *
 * 每个安装包只内置一种内核，打包时写入 resources/variant.json：
 *   - chromium : Electron 内嵌 Blink 内核（默认）
 *   - firefox  : 内置 Firefox 便携运行时（Gecko 内核）
 *   - webview2 : 独立原生外壳（不经过本文件，由 src/webview2 提供）
 * 开发时可用环境变量 GOEXPLORER_KERNEL=firefox 模拟。
 */
const fs = require('fs');
const path = require('path');

const KERNELS = ['chromium', 'firefox', 'webview2'];

function loadVariant() {
  let fromFile = {};
  try {
    const file = process.resourcesPath ? path.join(process.resourcesPath, 'variant.json') : null;
    if (file && fs.existsSync(file)) fromFile = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
  } catch (_) { /* 使用默认值 */ }
  const envKernel = String(process.env.GOEXPLORER_KERNEL || '').trim().toLowerCase();
  const kernel = KERNELS.includes(envKernel)
    ? envKernel
    : (KERNELS.includes(fromFile.kernel) ? fromFile.kernel : 'chromium');
  return {
    kernel,
    engineName: fromFile.engineName || (kernel === 'firefox' ? 'Gecko (Firefox)' : kernel === 'webview2' ? 'Edge WebView2' : 'Blink (Chromium)'),
    arch: fromFile.arch || process.arch,
    flavor: fromFile.flavor || kernel,
    version: fromFile.version || '',
  };
}

const VARIANT = loadVariant();

module.exports = {
  VARIANT,
  KERNELS,
  /** 是否为内置 Firefox 内核的外壳版本（网页交给内置 Gecko 打开） */
  isFirefoxKernel: VARIANT.kernel === 'firefox',
};
