/**
 * 内核变体信息
 *
 * 自 1.0.0-beta 起只提供 Chromium（Electron 内嵌 Blink）内核：
 *   - win-x64-chromium    : 标准版 x64（Electron 45 / Chromium 内嵌，Win10/11 64 位）
 *   - win-x86-chromium    : 轻量版 x86（Electron 22 ia32，Win7~Win11 32 位）
 *   - win7x64-chromium    : 兼容版 x64（Electron 22 x64，Win7 / 8 / 8.1 64 位）
 * 打包时写入 resources/variant.json。
 */
const fs = require('fs');
const path = require('path');

const KERNELS = ['chromium'];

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
    platform: fromFile.platform || 'win-x64',
    engineName: fromFile.engineName || 'Blink (Chromium)',
    arch: fromFile.arch || process.arch,
    flavor: fromFile.flavor || kernel,
    version: fromFile.version || '',
    edition: fromFile.edition || '',
  };
}

const VARIANT = loadVariant();

module.exports = { VARIANT, KERNELS };
