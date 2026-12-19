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
const TAG = 'v1.0.0-beta.1';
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

const RELEASE_BODY = `# Go Explorer 1.0.0 Beta (v1.0.0-beta.1)

多架构的 Windows 浏览器测试版，每个包都自带内核，不依赖电脑上已装的浏览器。

## 包含内容

| 文件 | 平台 | 内核 | 说明 |
|---|---|---|---|
| \`GoExplorer-Setup-1.0.0-beta.1.exe\` | 统一安装向导 | — | 选平台 + 选内核 → 在线下载对应包 → 安装 / 卸载 |
| \`GoExplorer-1.0.0-beta.1-win-x64-chromium.zip\` | x64（Win10/11） | Blink (Chromium) | Electron 45 内嵌内核（推荐） |
| \`GoExplorer-1.0.0-beta.1-win-x64-webview2.zip\` | x64（Win10/11） | Edge WebView2 | 约 1 MB 原生外壳 + 系统运行时 |
| \`GoExplorer-1.0.0-beta.1-win-x86-chromium.zip\` | x86 32 位（Win7~Win11） | Blink (Chromium) | Electron 22 内嵌内核 |
| \`GoExplorer-1.0.0-beta.1-win-x86-webview2.zip\` | x86 32 位（Win10/11） | Edge WebView2 | 轻量外壳 |
| \`GoExplorer-1.0.0-beta.1-win7x64-chromium.zip\` | Win7/8 64 位 | Blink (Chromium) | Electron 22 旧系统兼容 |
| \`manifest.json\` | — | — | 版本清单（文件名 / 大小 / SHA-256） |

> Gitee 附件单文件限制 100MB：超过 100MB 的包在 Gitee 上以 \`*.zip.part01\`、\`*.zip.part02\`… 分卷形式提供（每个 92MB），安装向导与浏览器自动更新会自动从 Gitee 下载分卷并拼接、校验 SHA-256 后解压；也可以直接从 GitHub 下载全量文件。

## 使用方式

1. 下载 \`GoExplorer-Setup-1.0.0-beta.1.exe\`（约 93MB），双击运行；
2. 选择运行平台（x64 / x86 / Win7-x64 兼容）与渲染内核（Chromium / WebView2）；
3. 点击「下载并安装」，安装程序优先从 Gitee、其次从 GitHub 自动下载对应包（Gitee 大包自动分卷下载拼接），校验 SHA-256 后解压；
4. 卸载：安装向导顶部切到「卸载」选择已安装版本，或使用安装目录里的 \`Uninstall Go Explorer.cmd\`，或从 Windows“已安装的应用”卸载。

## 说明

- 全部包均小于 1GB（最大 155MB），Firefox 内核版本已下线。
- x86 32 位与 Win7/8 兼容包使用 Electron 22.3.27（最后支持 Win7/8 且仍提供 32 位构建的版本）。
- WebView2 版依赖系统 WebView2 运行时（Win11 内置，Win10 可安装），Win7/8 不提供该内核。
- 打包版数据保存在各自安装目录的 \`data/\` 下（便携式，不写系统盘用户目录）。
- 浏览器内置自动更新（设置 → 关于 → 软件更新）：启动自动检查 Gitee / GitHub 最新 Release，自动匹配当前内核与架构的安装包，下载校验后静默替换并重启，保留 data 用户数据。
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
  let list = names.map((name) => ({ name, file: path.join(DIST, name) }));
  // 可选：只处理指定文件（逗号分隔），用于只重传安装向导等增量同步
  const onlyFiles = (process.env.UPLOAD_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (onlyFiles.length) list = list.filter((x) => onlyFiles.includes(x.name));
  return list;
}

function allFileNames() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
  const names = Object.values(manifest.packages).map((p) => p.file);
  const setup = fs.readdirSync(DIST).find((f) => /^GoExplorer-Setup-.*\.exe$/.test(f));
  if (setup) names.push(setup);
  names.push('manifest.json');
  return new Set(names);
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
  fs.mkdirSync(PARTS_DIR, { recursive: true });
  const dest = path.join(PARTS_DIR, part.name);
  try {
    if (fs.existsSync(dest) && fs.statSync(dest).size === part.size) {
      // 校验首尾字节防陈旧
      const fd = fs.openSync(part.src, 'r'); const buf = Buffer.alloc(16);
      const fd2 = fs.openSync(dest, 'r'); const buf2 = Buffer.alloc(16);
      fs.readSync(fd, buf, 0, 16, part.offset); fs.readSync(fd2, buf2, 0, 16, 0);
      fs.readSync(fd, buf, 0, 16, part.offset + part.size - 16); fs.readSync(fd2, buf2, 0, 16, part.size - 16);
      fs.closeSync(fd); fs.closeSync(fd2);
      if (buf.equals(buf2)) return dest;
    }
  } catch (_) { /* 重新切 */ }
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
  const desired = new Set(plans.flatMap((p) => p.items.map((it) => it.name)));
  const entryNames = entries.map((e) => e.name);

  // 清理：--clean-gitee 清空全部旧附件（配额已满时重新布局）；否则只清过期的相关附件
  for (const a of attach) {
    const n = a.name || '';
    const related = n.endsWith('.part') || /\.part\d+$/.test(n) || entryNames.some((en) => n === en || n.startsWith(en + '.part'));
    const shouldDelete = cleanGitee ? true : (related && (!desired.has(n) || forceGitee));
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
    const entries = fileList();
    out.gitee = await uploadGiteeRepo(GT_REPO, '主仓', entries);
  }
  fs.writeFileSync(path.join(ROOT, 'build-cache', `upload-result-${only}.json`), JSON.stringify(out, null, 2));
  console.log('\n完成。结果已写入 build-cache/upload-result-' + only + '.json');
})().catch((err) => { console.error('[upload] 失败:', err.message || err); process.exit(1); });
