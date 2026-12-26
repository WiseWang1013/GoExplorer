/**
 * 安装包下载源配置
 * 优先顺序：--source= / GOEXPLORER_PKG_BASE 环境变量 → 下面的 SOURCES 依次尝试
 * 每个 base 下应能访问 manifest 中列出的 zip 文件（同一目录平铺）。
 *
 * 目前仅提供 Chromium 与 WebView2 两种内核（共 5 个变体，总体积约 460MB，未超过 Gitee 1GB 配额）。
 * Gitee 附件有 100MB 单文件上限：超过该大小的包在 Gitee 上按 GITEE_CHUNK 字节切块，
 * 命名为 `<文件名>.part01`、`.part02`…；安装向导下载后按顺序拼接并做整体 SHA-256 校验。
 */
const GITEE_DIRECT_LIMIT = 100000000; // 单文件不超过此大小则整包直传 Gitee
const GITEE_CHUNK = 92000000; // 大文件切块大小（字节），需与 scripts/upload-release.js 保持一致

const SOURCES = [
  'https://gitee.com/WiseWang1013/go-explorer/releases/download/v1.0.0-beta.4',
  'https://github.com/WiseWang1013/GoExplorer/releases/download/v1.0.0-beta.4',
];

module.exports = { SOURCES, GITEE_DIRECT_LIMIT, GITEE_CHUNK };
