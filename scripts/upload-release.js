/**
 * 将 dist-packages 下的变体包、manifest 与安装向导上传到 GitHub / Gitee Releases
 * 凭据在运行时从 git credential fill 读取，不落盘、不打印。
 *
 * Gitee 单附件上限 100MB：超过 GITEE_DIRECT_LIMIT 的文件自动切成 GITEE_CHUNK 大小的
 * `.part01/.part02…` 分卷上传（安装向导会按同名规则下载拼接），因此两个常量必须与
 * installer/sources.js 保持一致。
 *
 * Gitee 单仓库附件总配额 1GB：Firefox 内核版本已下线，目前仅 5 个变体（Chromium ×3 + WebView2 ×2）
 * 加上安装向导约 460MB，全部可以放在主仓 WiseWang1013/go-explorer 中。
 *
 * 用法：node scripts/upload-release.js [--only=github|gitee] [--force-github] [--force-gitee] [--clean-gitee] [--prune-github]
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist-packages');
const PARTS_DIR = path.join(ROOT, 'build-cache', 'gitee-parts');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const TAG = 'v' + VERSION;
const GH_REPO = 'WiseWang1013/GoExplorer';
const GT_REPO = 'WiseWang1013/go-explorer';
const GITEE_DIRECT_LIMIT = 100000000;
const GITEE_CHUNK = 92000000;

const argv = process.argv.slice(2);
const onlyArg = argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.split('=')[1] : 'all';
const forceGithub = argv.includes('--force-github');
const forceGitee = argv.includes('--force-gitee');
const cleanGitee = argv.includes('--clean-gitee');
const pruneGithub = argv.includes('--prune-github');

const RELEASE_BODY = `# Go Explorer 1.0.0 Beta (v${VERSION})

多架构的 Windows 浏览器测试版，全部采用 **Chromium（Blink）内核**，每个包都自带内核，不依赖电脑上已装的浏览器。

## 包含内容

| 文件 | 平台 | 内核 | 说明 |
|---|---|---|---|
| \`GoExplorer-Setup-${VERSION}.exe\` | 统一安装向导（联网版，约 0.9MB） | — | 自选 Gitee / GitHub 下载源，在线下载所选版本并安装 / 卸载，**支持 Windows XP – 11** |
| \`GoExplorer-Setup-${VERSION}-Offline-x64.exe\` | 标准版 x64 离线安装包（约 162MB） | Chromium | **无需联网**，双击即可离线安装标准版 |
| \`GoExplorer-Setup-${VERSION}-Offline-x86.exe\` | 轻量版 x86 离线安装包（约 99MB） | Chromium | 无需联网，适合老旧 32 位电脑 |
| \`GoExplorer-Setup-${VERSION}-Offline-Win7x64.exe\` | 兼容版 x64 离线安装包（约 104MB） | Chromium | 无需联网，专为 Windows 7 / 8 / 8.1 优化 |
| \`GoExplorer-${VERSION}-win-x64-chromium.zip\` | 标准版 x64（Win10 / 11） | Blink (Chromium) | 免安装压缩包（Electron 45.8.2 内嵌内核） |
| \`GoExplorer-${VERSION}-win-x86-chromium.zip\` | 轻量版 x86（Win7 ~ 11） | Blink (Chromium) | 32 位，体积更小（Electron 22.3.27） |
| \`GoExplorer-${VERSION}-win7x64-chromium.zip\` | 兼容版 x64（Win7 / 8 / 8.1） | Blink (Chromium) | 老系统兼容包（Electron 22.3.27） |
| \`manifest.json\` | — | — | 版本清单（文件名 / 大小 / SHA-256 / 平台 / 内核 / 版本类型） |

## 三种版本

- **标准版 x64**：Windows 10 / 11 64 位首选，性能最好；
- **轻量版 x86**：Windows 7 ~ 11 的 32 位系统或老电脑；
- **兼容版 x64**：Windows 7 / 8 / 8.1 64 位老系统专用。

三个版本都是 Chromium 内核；安装向导是一个约 0.9MB 的原生 Windows 程序，**从 Windows XP 到 Windows 11 都可以运行**，安装不需要管理员权限（默认装到 D:\\Go Explorer 或当前用户目录）。

## 插件系统（内置插件商店）

- 浏览器内置插件商店（设置 → 插件），自动搜索 GitHub / Gitee 插件仓库，可自选下载源；
- 插件仓库：[GitHub WiseWang1013/go-explorer-plugins](https://github.com/WiseWang1013/go-explorer-plugins) · [Gitee WiseWang1013/go-explorer-plugins](https://gitee.com/WiseWang1013/go-explorer-plugins)；
- 插件安装后以「内嵌」方式接入浏览器（工具栏按钮、页面样式、剪贴板等），插件设置自动整合进浏览器「设置 → 插件」，支持启用 / 停用 / 卸载；
- 当前插件（10 个）：**复制为 Markdown 链接**、**网页深色模式**，以及 8 个查看类插件 —— **HTML / PDF / SVG / 图片 / Markdown / JSON / 文本·代码 / 音视频** 查看器；
- 插件规范与模板见仓库 \`docs/PLUGIN-SPEC.md\` 和 \`plugins/template/\`。

## 1.0.0-beta.6 更新（大文件下载修复）

- **修复大文件（超过分块大小，如系统镜像、游戏安装包）用多连接下载时进度超过 100%、已下载字节大于文件大小的问题**：首段请求未带 \`Range\` 头，服务器返回 200 全量响应，首段把整个文件都收了进来，与其他分段叠加导致「13.6 GB / 8.5 GB」这类异常，且会覆盖其它分段的写入。
- 现在所有分段（含首段）都显式请求各自的 \`Range\` 区间，并把读取硬性截断到本段结束位置：即使服务器忽略 \`Range\` 或返回越界数据，也只会写入本段字节；不支持 \`Range\` 的服务器仍回退单连接完整下载。
- 断点续传增加自洽校验：分段进度超过段长、临时文件大于目标文件等被旧版写坏的断点会在启动时自动清理，不再带着脏数据续传。
- 下载面板与全屏下载页的「已下载 / 总大小」显示不会超过总大小。
- 继续 Beta：版本号由 1.0.0-beta.5 递增至 1.0.0-beta.6，已装用户可通过「设置 → 关于 → 软件更新」自动升级（保留 data 用户数据）。

## 1.0.0-beta.5 更新（联网版安装向导自更新）

- **联网版安装向导会自己检查并更新到最新版本**：向导启动时在后台扫描仓库最新 Release（Gitee / GitHub，取版本号更高者），读取该版本清单并比较版本号；
- 发现新版本时自动下载新版联网向导（优先 Gitee，失败自动切 GitHub；校验 PE 文件与体积，拒绝离线大包），下载完成后切换到新版向导并关闭旧窗口；已选择的版本、下载源、安装位置、桌面 / 开始菜单选项以及「安装 / 卸载」页签原样带过去，若此前已点了「下载并安装」则新版向导自动继续安装；
- 下载新版向导失败时不会卡住安装：直接把当前向导切换到最新版本清单（版本号 + 新安装包的地址与 SHA-256），点「下载并安装」即可装到最新版；
- 离线版安装包不联网检查；\`/no-selfupdate\` 或环境变量 \`GOEXPLORER_SETUP_NO_UPDATE=1\` 可跳过自更新；自更新产生的 \`%TEMP%\\GoExplorerSetupTemp\\\` 临时副本退出后自动清理；
- 安装页右上角实时显示更新状态（正在检查最新版本 / 发现新版本正在更新 / 已是最新版本 / 已自动切换到最新版本 / 未能检查更新），底部提示同步显示下载进度百分比；
- 继续 Beta：版本号由 1.0.0-beta.4 递增至 1.0.0-beta.5，已装用户可通过「设置 → 关于 → 软件更新」自动升级（保留 data 用户数据）。

## 1.0.0-beta.4 更新（下载界面重做）

- **下载面板改为独立浮动小窗**：点击工具栏下载按钮弹出，网页内容保持可见，不再出现「弹出下载面板后页面变成空白」。
- **新增 Edge 风格全屏下载管理页**：在下载弹窗右上角「⋯ → 打开下载界面」进入；左侧按状态（全部 / 进行中 / 未完成）与文件类型（图片、视频、音频、文档、表格、演示文稿、压缩包、程序与安装包、磁盘镜像、磁力与种子、网页与代码、字体、其他）分类并带计数，右侧按 今天 / 昨天 / 最近 7 天 / 更早 分组，支持搜索、打开下载文件夹、清空下载记录。
- **每种文件格式都有专用线性图标**（20 套，浅色 / 深色主题自适应）：图片、视频、音频、PDF、Word 文档、纯文本、表格、演示文稿、电子书、压缩包、安装程序、应用、脚本、APK、磁盘镜像、磁力、代码、字体等，不再使用统一的扩展名文字徽标。
- **下载任务生命周期修正**：完成后自动从「进行中」移出并归档到下载记录；失败 / 取消时清理半成品与断点数据、磁力临时目录随取消彻底清理。
- **两种界面交互一致**：暂停 / 继续 / 取消、复制下载链接、重新下载、在文件夹中显示、始终打开这种类型的文件、删除文件（移入回收站）、从列表中删除、搜索过滤、保存方式询问（打开 / 另存为 / 保存 / 取消）。
- 继续 Beta：版本号由 1.0.0-beta.3 递增至 1.0.0-beta.4，已装用户可通过「设置 → 关于 → 软件更新」自动升级（保留 data 用户数据）。

## 1.0.0-beta.3 更新（磁力下载修复版）

- **磁力下载更稳更快**：下载过程中允许上传已获取的分片，恢复 BitTorrent 的 tit-for-tat 交换（完成后仍立即停止做种，不长期占用上行）。
- **追加 8 个公共 Tracker**：无 \`tr\` 参数的磁力不再只靠 DHT 找种子，实测种子元数据获取从偶发 90 秒超时缩短到 2～3 秒。
- **不再预分配整文件**：改用经典文件 IO 替代 mmap 存储，新建 7GB 磁力任务不再瞬间占满磁盘，只按实际收到的分片写入。
- **取消 / 暂停后不再残留数 GB 临时文件**：清理放到 BT 客户端关闭、文件句柄释放之后执行；暂停保留分片用于断点续传，取消则彻底清理；恢复磁力任务正确走 BT 而非 HTTP 分片下载。
- 继续 Beta：版本号由 1.0.0-beta.2 递增至 1.0.0-beta.3，已装用户可通过「设置 → 关于 → 软件更新」自动升级（保留 data 用户数据）。

## 1.0.0-beta.2 更新

- **下载支持磁力链接（magnet:）**：地址栏 / 新标签页搜索框粘贴 magnet:?xt=urn:btih:… 回车，或点击网页里的磁力链接，都会交给内置下载服务走 BitTorrent 下载；下载面板显示「磁力」标记、解析种子信息、进度 / 速度，可暂停 / 继续 / 移除，完成后文件自动整理到下载目录；支持单文件与多文件种子。
- **新增 8 个查看类插件**（在插件商店安装）：HTML 文件查看器、PDF 阅读器、SVG 矢量图查看器、图片查看器、Markdown 阅读器、JSON 查看器、文本 / 代码查看器、音视频播放器；统一使用浏览器内置「插件查看器」覆盖层，风格与浏览器一致。
- 插件框架新增 api.viewer（pickFile 读取用户选择的本地文件、open 打开查看器容器），插件仓库同步更新规范与《插件开发指南》。
- 继续 Beta：版本号由 1.0.0-beta.1 递增至 1.0.0-beta.2。

## 使用方式

1. 联网安装：下载 \`GoExplorer-Setup-${VERSION}.exe\`（约 0.9MB），选择版本与下载源（自动 / Gitee / GitHub），点击「下载并安装」；向导启动时会自动检查仓库最新版本，发现新版会自动更新向导本身再继续安装；
2. 离线安装：下载对应离线安装包（\`...-Offline-*.exe\`），双击后直接点「立即安装」，全程无需联网；
3. 卸载：安装向导顶部切到「卸载」选择已安装版本，或使用安装目录里的 \`Uninstall Go Explorer.cmd\`，或从 Windows“已安装的应用”卸载。

> **Gitee 附件说明**：Gitee 单文件限制 100MB。超过 100MB 的 zip 在 Gitee 上以 \`*.zip.part01\`、\`*.zip.part02\`… 分卷提供（安装向导会自动下载分卷并拼接、校验 SHA-256）；x64 与 Win7x64 离线安装包超过 100MB，**请到 GitHub 下载完整离线包**，Gitee 上提供在线安装向导（0.9MB）与三个变体的分卷 zip。

## 说明

- 打包版数据保存在各自安装目录的 \`data/\` 下（便携式，不写系统盘用户目录）；
- 浏览器内置自动更新（设置 → 关于 → 软件更新）：启动自动检查 Gitee / GitHub 最新 Release，自动匹配当前内核与架构的安装包下载校验后静默替换并重启，保留 data 用户数据；
- 源码仓库：[GitHub WiseWang1013/GoExplorer](https://github.com/WiseWang1013/GoExplorer) · [Gitee WiseWang1013/go-explorer](https://gitee.com/WiseWang1013/go-explorer)。
`;

function cred(host) {
  const r = spawnSync('git', ['credential', 'fill'], { input: `protocol=https\nhost=${host}\n\n`, encoding: 'utf8' });
  const m = /(?:^|\n)password=(.*?)(?:\n|$)/.exec(r.stdout || '');
  if (!m) throw new Error('无法从 git credential 获取 ' + host + ' 凭据');
  return m[1];
}

function curl(args, opts = {}) {
  const r = spawnSync('curl', ['-sS', '-x', '', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error) throw r.error;
  return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
}

function curlJson(args) {
  const r = curl(args);
  let data = null;
  try { data = JSON.parse(r.out); } catch (_) { /* 非 JSON */ }
  return { ...r, data };
}

/** 发布清单：manifest 中的 3 个变体 zip + manifest.json + 联网版向导 + 全部离线版向导 */
function collectFiles() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
  const names = Object.values(manifest.packages).map((p) => p.file);
  const setups = fs.readdirSync(DIST)
    .filter((f) => /^GoExplorer-Setup-.*\.exe$/.test(f))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
  for (const s of setups) if (!names.includes(s)) names.push(s);
  names.push('manifest.json');
  return names.map((name) => ({ name, file: path.join(DIST, name) }));
}

function fileList(includeAll = false) {
  let list = collectFiles();
  // 可选：只处理指定文件（逗号分隔），用于只重传安装向导等增量同步
  const onlyFiles = (process.env.UPLOAD_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!includeAll && onlyFiles.length) list = list.filter((x) => onlyFiles.includes(x.name));
  return list;
}

/** Gitee 附件：超过 100MB 的离线安装包无法直接提供（分卷 exe 用户无法直接运行），只传可直装的文件 */
function giteeFileList(includeAll = false) {
  return fileList(includeAll).filter((e) => {
    if (!/-Offline-.*\.exe$/i.test(e.name)) return true;
    return fs.statSync(e.file).size <= GITEE_DIRECT_LIMIT;
  });
}

function allFileNames() {
  return new Set(collectFiles().map((x) => x.name));
}

async function uploadGitHub() {
  const token = cred('github.com');
  const auth = ['-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json'];
  console.log('\n[GitHub] 获取/创建 Release…');
  const res = curlJson([...auth, `https://api.github.com/repos/${GH_REPO}/releases/tags/${TAG}`]);
  let rel = res.data;
  if (!rel || !rel.id) {
    const body = JSON.stringify({ tag_name: TAG, name: 'Go Explorer 1.0.0 Beta', body: RELEASE_BODY, prerelease: true, draft: false });
    const r = curlJson([...auth, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', body, `https://api.github.com/repos/${GH_REPO}/releases`]);
    rel = r.data;
    if (!rel || !rel.id) throw new Error('GitHub 创建 release 失败: ' + r.out.slice(0, 300));
  } else {
    const body = JSON.stringify({ body: RELEASE_BODY });
    curl([...auth, '-X', 'PATCH', '-H', 'Content-Type: application/json', '-d', body, `https://api.github.com/repos/${GH_REPO}/releases/${rel.id}`]);
  }
  console.log('[GitHub] Release:', rel.html_url);
  const existing = new Map((rel.assets || []).map((a) => [a.name, a]));
  // 清理已下线/多余的旧附件（如已删除的 Firefox 版本包）
  if (pruneGithub) {
    const keep = allFileNames();
    for (const a of rel.assets || []) {
      if (!keep.has(a.name)) {
        curl([...auth, '-X', 'DELETE', `https://api.github.com/repos/${GH_REPO}/releases/assets/${a.id}`]);
        existing.delete(a.name);
        console.log(`[GitHub] 清理旧附件 ${a.name}`);
      }
    }
  }
  const results = [];
  for (const { name, file } of fileList()) {
    const size = fs.statSync(file).size;
    const old = existing.get(name);
    if (old && old.state === 'uploaded' && old.size === size && old.browser_download_url && !forceGithub && name !== 'manifest.json') {
      console.log(`[GitHub] 跳过（已是最新）${name}`);
      results.push({ name, id: old.id, browser_download_url: old.browser_download_url, size, skipped: true });
      continue;
    }
    if (old) {
      curl([...auth, '-X', 'DELETE', `https://api.github.com/repos/${GH_REPO}/releases/assets/${old.id}`]);
    }
    process.stdout.write(`[GitHub] 上传 ${name} (${(size / 1048576).toFixed(1)}MB)… `);
    const t0 = Date.now();
    const r = curl([...auth, '-H', 'Content-Type: application/octet-stream', '--data-binary', '@' + file,
      `https://uploads.github.com/repos/${GH_REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`], { maxBuffer: 16 * 1024 * 1024 });
    let j = null;
    try { j = JSON.parse(r.out); } catch (_) {}
    if (j && j.id) {
      console.log(`OK ${(size / 1048576 / ((Date.now() - t0) / 1000)).toFixed(1)}MB/s`);
      results.push({ name, id: j.id, browser_download_url: j.browser_download_url, size });
    } else {
      console.log('失败: ' + (r.out || r.err).slice(0, 200));
      results.push({ name, error: (r.out || r.err).slice(0, 200) });
    }
  }
  return { release: rel.html_url, tag: TAG, assets: results };
}

/** 按 Gitee 100MB 限制把文件切成整包或分卷方案 */
function giteePlan(entry) {
  const size = fs.statSync(entry.file).size;
  if (size <= GITEE_DIRECT_LIMIT) return [{ name: entry.name, file: entry.file, size }];
  const parts = [];
  for (let off = 0, i = 0; off < size; off += GITEE_CHUNK, i++) {
    const len = Math.min(GITEE_CHUNK, size - off);
    parts.push({ name: `${entry.name}.part${String(i + 1).padStart(2, '0')}`, src: entry.file, offset: off, size: len });
  }
  return parts;
}

/** 把分卷从原文件切出来（放在项目 build-cache/gitee-parts，不写系统盘） */
function materializePart(part) {
  // 每次都从当前包重新切分，避免旧的同名分卷（上一次构建残留）被误用导致线上分卷内容不一致
  fs.mkdirSync(PARTS_DIR, { recursive: true });
  const dest = path.join(PARTS_DIR, part.name);
  const inFd = fs.openSync(part.src, 'r');
  const outFd = fs.openSync(dest, 'w');
  const buf = Buffer.alloc(8 * 1024 * 1024);
  let left = part.size, pos = part.offset;
  while (left > 0) {
    const n = fs.readSync(inFd, buf, 0, Math.min(buf.length, left), pos);
    if (n <= 0) break;
    fs.writeSync(outFd, buf, 0, n);
    pos += n; left -= n;
  }
  fs.closeSync(inFd);
  fs.closeSync(outFd);
  if (left !== 0) throw new Error(`切分失败：${part.name}`);
  return dest;
}

function waitSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 列出某 release 的全部附件（含 id 与 size） */
function listAttachFiles(apiBase, relId, token) {
  const all = [];
  const seen = new Set();
  for (let page = 1; page <= 10; page++) {
    const r = curlJson([`${apiBase}/releases/${relId}/attach_files?access_token=${encodeURIComponent(token)}&per_page=100&page=${page}`]);
    if (!Array.isArray(r.data) || !r.data.length) break;
    let added = 0;
    for (const a of r.data) {
      if (a && a.id && !seen.has(a.id)) { seen.add(a.id); all.push(a); added++; }
    }
    if (!added) break;
  }
  return all;
}

async function uploadGiteeRepo(repo, label, entries) {
  if (!entries.length) return { release: '', tag: TAG, assets: [] };
  const token = cred('gitee.com');
  const apiBase = `https://gitee.com/api/v5/repos/${repo}`;
  const uploadUrl = `${apiBase}/releases/`;
  console.log(`\n[Gitee/${label}] 仓库 ${repo}，获取/创建 Release…`);
  const list = curlJson([`${apiBase}/releases?access_token=${encodeURIComponent(token)}`]);
  let rel = Array.isArray(list.data) ? list.data.find((r) => r.tag_name === TAG) : null;
  if (!rel) {
    const mk = () => curlJson([
      '-X', 'POST', `${apiBase}/releases`,
      '--data-urlencode', `access_token=${token}`,
      '--data-urlencode', `tag_name=${TAG}`,
      '--data-urlencode', 'name=Go Explorer 1.0.0 Beta',
      '--data-urlencode', `body=${RELEASE_BODY}`,
      '--data-urlencode', 'prerelease=true',
      '--data-urlencode', 'target_commitish=main',
    ]);
    let r = mk();
    if (!r.data || !r.data.id) {
      // 空仓库没法直接建 release：先写一个 README 初始化 main 分支
      console.log(`[Gitee/${label}] 初始化空仓库…`);
      const b64 = Buffer.from(`# Go Explorer Release Assets\n\nGo Explorer 安装包附件仓库（Gitee 主仓附件配额溢出分流）。\n\n安装包请到 [go-explorer Releases](https://gitee.com/${GT_REPO}/releases) 下载。\n`, 'utf8').toString('base64');
      curl([
        '-X', 'POST', `${apiBase}/contents/README.md`,
        '--data-urlencode', `access_token=${token}`,
        '--data-urlencode', 'content=' + b64,
        '--data-urlencode', 'message=init',
        '--data-urlencode', 'branch=main',
      ]);
      waitSleep(1500);
      r = mk();
    }
    rel = r.data;
    if (!rel || !rel.id) throw new Error(`Gitee/${label} 创建 release 失败: ` + (r.out || r.err || '').slice(0, 300));
  }
  console.log(`[Gitee/${label}] Release id: ${rel.id}，tag: ${rel.tag_name}`);

  // 列出全部现有附件（带 id）
  const attach = listAttachFiles(apiBase, rel.id, token);
  const usedMb = attach.reduce((s, a) => s + (Number(a.size) || 0), 0) / 1048576;
  console.log(`[Gitee/${label}] 现有附件 ${attach.length} 个，占用 ${usedMb.toFixed(1)}MB`);

  const plans = entries.map((entry) => ({ entry, items: giteePlan(entry) }));
  // 期望附件按完整 Gitee 清单计算（UPLOAD_ONLY 增量上传时不能把本次没选中的附件当成过期清理掉）
  const fullEntries = giteeFileList(true);
  const desired = new Set(fullEntries.flatMap((e) => giteePlan(e).map((it) => it.name)));
  const entryNames = fullEntries.map((e) => e.name);
  const selNames = entries.map((e) => e.name);
  const belongsTo = (n, names) => names.some((en) => n === en || n.startsWith(en + '.part'));

  // 清理：--clean-gitee 清空全部旧附件（配额已满时重新布局）；
  // 否则：① 完整清单里已不存在的过期附件删除；② --force-gitee 只重传本次选中的文件（UPLOAD_ONLY 增量上传不会误删其它附件）
  for (const a of attach) {
    const n = a.name || '';
    const shouldDelete = cleanGitee ? true : ((belongsTo(n, entryNames) && !desired.has(n)) || (belongsTo(n, selNames) && forceGitee));
    if (!shouldDelete) continue;
    const del = curl(['-X', 'DELETE', `${uploadUrl}${rel.id}/attach_files/${a.id}?access_token=${encodeURIComponent(token)}`]);
    const ok = !/"message"/.test(del.out);
    console.log(`[Gitee/${label}] 清理旧附件 ${n}… ${ok ? 'OK' : '跳过(' + del.out.slice(0, 80) + ')'}`);
    if (ok) waitSleep(150);
  }

  // 重新拉取清理后的附件表，避免同名重复
  const remain = listAttachFiles(apiBase, rel.id, token);
  const existing = new Map(remain.map((a) => [a.name, a]));

  const results = [];
  for (const { items } of plans) {
    for (const it of items) {
      if (existing.has(it.name) && !forceGitee) {
        console.log(`[Gitee/${label}] 跳过（已存在）${it.name}`);
        results.push({ name: it.name, size: it.size, url: existing.get(it.name).browser_download_url, skipped: true });
        continue;
      }
      const uploadFile = it.src ? materializePart(it) : it.file;
      process.stdout.write(`[Gitee/${label}] 上传 ${it.name} (${(it.size / 1048576).toFixed(1)}MB)… `);
      const t0 = Date.now();
      let done = false;
      let lastMsg = '';
      // Gitee 偶发卡住：25s 内速度低于 30KB/s 或超过 300s 就中止重试，最多 4 次
      for (let attempt = 1; attempt <= 4 && !done; attempt++) {
        const r = curl(['-X', 'POST', `${uploadUrl}${rel.id}/attach_files`,
          '-F', `access_token=${token}`, '-F', `file=@${uploadFile}`,
          '--max-time', '300', '--speed-limit', '30000', '--speed-time', '25'], { maxBuffer: 16 * 1024 * 1024 });
        let j = null;
        try { j = JSON.parse(r.out); } catch (_) {}
        if (j && (j.id || j.attach_file)) {
          const af = j.attach_file || j;
          done = true;
          console.log(`OK ${(it.size / 1048576 / ((Date.now() - t0) / 1000)).toFixed(1)}MB/s` + (attempt > 1 ? `（第 ${attempt} 次重试成功）` : ''));
          results.push({ name: it.name, id: af.id, size: it.size, url: af.browser_download_url || af.download_url || '' });
          existing.set(it.name, af);
        } else {
          lastMsg = (r.out || r.err || 'unknown').slice(0, 200);
          if (/超出限制|验证失败|配额/.test(lastMsg)) break; // 业务拒绝不再重试
          if (attempt < 4) {
            console.log(`中断（${(r.err || lastMsg).slice(0, 60)}），2s 后重试 ${attempt}/3…`);
            waitSleep(2000);
          }
        }
      }
      if (!done) {
        console.log('失败: ' + lastMsg);
        results.push({ name: it.name, error: lastMsg });
      }
    }
  }
  return { release: rel.html_url || `https://gitee.com/${repo}/releases/tag/${TAG}`, tag: TAG, repo, assets: results };
}

(async () => {
  const out = { at: new Date().toISOString(), tag: TAG };
  if (only === 'all' || only === 'github') out.github = await uploadGitHub();
  if (only === 'all' || only === 'gitee') {
    const entries = giteeFileList();
    out.gitee = await uploadGiteeRepo(GT_REPO, '主仓', entries);
  }
  fs.writeFileSync(path.join(ROOT, 'build-cache', `upload-result-${only}.json`), JSON.stringify(out, null, 2));
  console.log('\n完成。结果已写入 build-cache/upload-result-' + only + '.json');
})().catch((err) => { console.error('[upload] 失败:', err.message || err); process.exit(1); });
