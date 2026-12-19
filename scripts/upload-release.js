/**
 * 将 dist-packages 下的变体包、manifest 与安装向导上传到 GitHub / Gitee Releases
 * 凭据在运行时从 git credential fill 读取，不落盘、不打印。
 * 用法：node scripts/upload-release.js [--only=github|gitee]
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist-packages');
const TAG = 'v1.0.0-beta.1';
const GH_REPO = 'WiseWang1013/GoExplorer';
const GT_REPO = 'WiseWang1013/go-explorer';
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.split('=')[1] : 'all';

const RELEASE_BODY = `# Go Explorer 1.0.0 Beta (v1.0.0-beta.1)

多架构 × 多内核的 Windows 浏览器测试版，每个包都自带对应内核，不依赖电脑上已装的浏览器。

## 包含内容

| 文件 | 平台 | 内核 | 说明 |
|---|---|---|---|
| \`GoExplorer-Setup-1.0.0-beta.1.exe\` | 统一安装向导 | — | 选平台 + 选内核 → 在线下载对应包 → 安装 / 卸载 |
| \`GoExplorer-1.0.0-beta.1-win-x64-chromium.zip\` | x64（Win10/11） | Blink (Chromium) | Electron 45 内嵌内核 |
| \`GoExplorer-1.0.0-beta.1-win-x64-firefox.zip\` | x64（Win10/11） | Gecko (Firefox) | 内置 Firefox ESR 便携内核 |
| \`GoExplorer-1.0.0-beta.1-win-x64-webview2.zip\` | x64（Win10/11） | Edge WebView2 | 约 1MB 原生外壳 + 系统运行时 |
| \`GoExplorer-1.0.0-beta.1-win-x86-chromium.zip\` | x86 32 位（Win7~Win11） | Blink (Chromium) | Electron 22 内嵌内核 |
| \`GoExplorer-1.0.0-beta.1-win-x86-firefox.zip\` | x86 32 位（Win7~Win11） | Gecko (Firefox) | 内置 Firefox ESR 32 位 |
| \`GoExplorer-1.0.0-beta.1-win-x86-webview2.zip\` | x86 32 位（Win10/11） | Edge WebView2 | 轻量外壳 |
| \`GoExplorer-1.0.0-beta.1-win7x64-chromium.zip\` | Win7/8 64 位 | Blink (Chromium) | Electron 22 旧系统兼容 |
| \`GoExplorer-1.0.0-beta.1-win7x64-firefox.zip\` | Win7/8 64 位 | Gecko (Firefox) | 内置 Firefox ESR 115 |
| \`manifest.json\` | — | — | 版本清单（文件名 / 大小 / SHA-256） |

## 使用方式

1. 下载 \`GoExplorer-Setup-1.0.0-beta.1.exe\`（约 101MB），双击运行；
2. 选择运行平台（x64 / x86 / Win7-x64 兼容）与渲染内核（Chromium / Firefox / WebView2）；
3. 点击「下载并安装」，安装程序从 GitHub / Gitee Releases 自动下载对应 zip，校验 SHA-256 后解压；
4. 卸载：安装向导顶部切到「卸载」选择已安装版本，或使用安装目录里的 \`Uninstall Go Explorer.cmd\`，或从 Windows“已安装的应用”卸载。

## 说明

- 全部包均小于 1GB（最大 280MB）。
- x86 32 位与 Win7/8 兼容包使用 Electron 22.3.27（最后支持 Win7/8 且仍提供 32 位构建的版本）。
- WebView2 版依赖系统 WebView2 运行时（Win11 内置，Win10 可安装），Win7/8 不提供该内核。
- 打包版数据保存在各自安装目录的 \`data/\` 下（便携式，不写系统盘用户目录）。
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

function fileList() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
  const names = Object.values(manifest.packages).map((p) => p.file);
  const setup = fs.readdirSync(DIST).find((f) => /^GoExplorer-Setup-.*\.exe$/.test(f));
  if (setup) names.push(setup);
  names.push('manifest.json');
  return names.map((name) => ({ name, file: path.join(DIST, name) }));
}

async function uploadGitHub() {
  const token = cred('github.com');
  const auth = ['-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json'];
  console.log('\n[GitHub] 获取/创建 Release…');
  let res = curlJson([...auth, `https://api.github.com/repos/${GH_REPO}/releases/tags/${TAG}`]);
  let rel = res.data;
  if (!rel || !rel.id) {
    const body = JSON.stringify({ tag_name: TAG, name: 'Go Explorer 1.0.0 Beta', body: RELEASE_BODY, prerelease: true, draft: false });
    const r = curlJson([...auth, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', body, `https://api.github.com/repos/${GH_REPO}/releases`]);
    rel = r.data;
    if (!rel || !rel.id) throw new Error('GitHub 创建 release 失败: ' + r.out.slice(0, 300));
  } else {
    // 更新说明文字
    const body = JSON.stringify({ body: RELEASE_BODY });
    curl([...auth, '-X', 'PATCH', '-H', 'Content-Type: application/json', '-d', body, `https://api.github.com/repos/${GH_REPO}/releases/${rel.id}`]);
  }
  console.log('[GitHub] Release:', rel.html_url);
  const existing = new Map((rel.assets || []).map((a) => [a.name, a.id]));
  const results = [];
  for (const { name, file } of fileList()) {
    const size = fs.statSync(file).size;
    if (existing.has(name)) {
      // 已存在同名资产：删除后重传，保证是最新构建
      curl([...auth, '-X', 'DELETE', `https://api.github.com/repos/${GH_REPO}/releases/assets/${existing.get(name)}`]);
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

async function uploadGitee() {
  const token = cred('gitee.com');
  const base = `https://gitee.com/api/v5/repos/${GT_REPO}/releases?access_token=${encodeURIComponent(token)}`;
  console.log('\n[Gitee] 获取/创建 Release…');
  let list = curlJson([base]);
  let rel = Array.isArray(list.data) ? list.data.find((r) => r.tag_name === TAG) : null;
  if (!rel) {
    const r = curlJson([
      '-X', 'POST', `https://gitee.com/api/v5/repos/${GT_REPO}/releases`,
      '--data-urlencode', `access_token=${token}`,
      '--data-urlencode', `tag_name=${TAG}`,
      '--data-urlencode', 'name=Go Explorer 1.0.0 Beta',
      '--data-urlencode', `body=${RELEASE_BODY}`,
      '--data-urlencode', 'prerelease=true',
      '--data-urlencode', 'target_commitish=main',
    ]);
    rel = r.data;
    if (!rel || !rel.id) throw new Error('Gitee 创建 release 失败: ' + (r.out || r.err).slice(0, 300));
  }
  console.log('[Gitee] Release id:', rel.id, 'tag:', rel.tag_name);
  const existing = new Map((rel.assets || []).map((a) => [a.name, a]));
  const results = [];
  for (const { name, file } of fileList()) {
    const size = fs.statSync(file).size;
    if (existing.has(name) && existing.get(name).id) {
      const af = existing.get(name);
      // 尝试删除已存在的旧附件（接口失败则忽略）
      curl(['-X', 'DELETE', `https://gitee.com/api/v5/repos/${GT_REPO}/releases/${rel.id}/attach_files/${af.id}?access_token=${encodeURIComponent(token)}`]);
    }
    process.stdout.write(`[Gitee] 上传 ${name} (${(size / 1048576).toFixed(1)}MB)… `);
    const t0 = Date.now();
    const r = curl(['-X', 'POST', `https://gitee.com/api/v5/repos/${GT_REPO}/releases/${rel.id}/attach_files`,
      '-F', `access_token=${token}`, '-F', `file=@${file}`], { maxBuffer: 16 * 1024 * 1024 });
    let j = null;
    try { j = JSON.parse(r.out); } catch (_) {}
    if (j && (j.id || j.attach_file)) {
      const af = j.attach_file || j;
      console.log(`OK ${(size / 1048576 / ((Date.now() - t0) / 1000)).toFixed(1)}MB/s`);
      results.push({ name, id: af.id, url: af.browser_download_url || af.download_url || '', size });
    } else {
      console.log('失败: ' + (r.out || r.err).slice(0, 200));
      results.push({ name, error: (r.out || r.err).slice(0, 200) });
    }
  }
  return { release: rel.html_url || `https://gitee.com/${GT_REPO}/releases/tag/${TAG}`, tag: TAG, assets: results };
}

(async () => {
  const out = { at: new Date().toISOString(), tag: TAG };
  if (only === 'all' || only === 'github') out.github = await uploadGitHub();
  if (only === 'all' || only === 'gitee') out.gitee = await uploadGitee();
  fs.writeFileSync(path.join(ROOT, 'build-cache', `upload-result-${only}.json`), JSON.stringify(out, null, 2));
  console.log('\n完成。结果已写入 build-cache/upload-result-' + only + '.json');
})().catch((err) => { console.error('[upload] 失败:', err.message || err); process.exit(1); });
