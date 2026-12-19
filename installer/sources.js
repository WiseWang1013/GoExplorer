/**
 * 安装包下载源配置
 * 优先顺序：--source= / GOEXPLORER_PKG_BASE 环境变量 → 下面的 SOURCES 依次尝试
 * 每个 base 下应能访问 manifest 中列出的 zip 文件（同一目录平铺）。
 */
const SOURCES = [
  'https://github.com/WiseWang1013/GoExplorer/releases/download/v1.0.0-beta.1',
  'https://gitee.com/WiseWang1013/go-explorer/releases/download/v1.0.0-beta.1',
];

module.exports = { SOURCES };
