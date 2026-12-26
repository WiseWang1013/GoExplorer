/**
 * 自动更新（检查 → 自动匹配当前内核/架构版本 → 下载 → 校验 → 解压 → 重启生效）
 *
 * 更新源：Gitee 与 GitHub 最新 Release 中的 manifest.json（与安装向导使用同一份清单）
 * 网络请求走 Node https 直连（不经过系统代理），Gitee 优先且大包自动按分卷下载拼接。
 * 更新包解压到安装目录旁的 .goexplorer-update-<版本>/stage，退出后由独立助手进程（应用自身以
 * Node 模式运行，不依赖 PowerShell）用 robocopy 覆盖程序文件（保留 data 用户数据）并重新启动。
 */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { spawn } = require('child_process');
const { VARIANT } = require('./variant');

const GH_REPO = 'WiseWang1013/GoExplorer';
const GT_REPO = 'WiseWang1013/go-explorer';
const UA = 'GoExplorer-Updater/1.0';
const GITEE_DIRECT_LIMIT = 100000000;
const GITEE_CHUNK = 92000000;
const STALL_MS = 15000;
const SLOW_MS = 15000;
const SLOW_BPS = 15000;

let getWin = () => null;
let busy = false;
let state = { status: 'idle', current: VARIANT.version || '', latest: '', source: '', progress: 0, message: '' };

function init(opts) { getWin = (opts && opts.getWin) || getWin; }
function getState() { return { ...state }; }

/** 诊断日志：写到 <userData>/update.log（即安装目录 data/update.log），便于排查更新问题 */
function log(line) {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'update.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch (_) { /* ignore */ }
}

function sendState(patch) {
  const prevStatus = state.status;
  const prevMsg = state.message;
  Object.assign(state, patch);
  if (state.status !== prevStatus || state.message !== prevMsg) {
    log(`state=${state.status} latest=${state.latest || '-'} source=${state.source || '-'} msg=${state.message || ''}`);
  }
  try {
    const w = getWin();
    if (w && !w.isDestroyed()) w.webContents.send('update:state', { ...state });
  } catch (_) { /* ignore */ }
}

function variantId() {
  return `${VARIANT.platform || 'win-x64'}-${VARIANT.kernel}`;
}

/** 语义化版本比较：remote 比 local 新返回 true（支持 1.0.0-beta.2 预发布号） */
function semverNewer(remote, local) {
  const parse = (v) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(v || '').trim());
    if (!m) return null;
    return { nums: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split('.') : [] };
  };
  const a = parse(remote), b = parse(local);
  if (!a) return false;
  if (!b) return true;
  for (let i = 0; i < 3; i++) if (a.nums[i] !== b.nums[i]) return a.nums[i] > b.nums[i];
  if (!a.pre.length && b.pre.length) return true;
  if (a.pre.length && !b.pre.length) return false;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined) return false;
    if (y === undefined) return true;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) { if (+x !== +y) return +x > +y; }
    else if (x !== y) return String(x) > String(y);
  }
  return false;
}

/** 直连 HTTPS GET：支持缓冲返回 / 写入文件 / 流式回调；带连接超时、卡死与龟速保护、自动跟随重定向 */
function httpGet(url, opts = {}) {
  return new Promise((resolve, reject) => {
    let done = false;
    let redirects = 0;
    let timer = null;
    let activeFd = null;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (activeFd !== null) { try { fs.closeSync(activeFd); } catch (_) {} activeFd = null; }
      if (err) reject(err); else resolve(val);
    };
    const request = (u) => {
      let req;
      try { req = https.get(u, { headers: { 'User-Agent': UA, Accept: '*/*' } }); } catch (e) { return finish(e); }
      const connTimer = setTimeout(() => { try { req.destroy(new Error('连接超时')); } catch (_) {} finish(new Error('连接超时')); }, STALL_MS);
      req.on('error', (e) => { clearTimeout(connTimer); finish(e); });
      req.on('response', (res) => {
        clearTimeout(connTimer);
        const code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location && redirects < 6) {
          redirects++;
          res.resume();
          return request(new URL(res.headers.location, u).toString());
        }
        if (code !== 200 && code !== 206) { res.resume(); return finish(new Error('HTTP ' + code)); }
        const total = Number(res.headers['content-length']) || 0;
        let chunks = null;
        if (opts.toFile) {
          try { activeFd = fs.openSync(opts.toFile, 'w'); } catch (e) { res.resume(); return finish(e); }
        } else if (!opts.write) {
          chunks = [];
        }
        let got = 0;
        const t0 = Date.now();
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => { try { res.destroy(new Error('下载超时')); } catch (_) {} finish(new Error('下载超时')); }, STALL_MS);
        };
        arm();
        res.on('data', (chunk) => {
          if (done) return;
          arm();
          if (opts.isCanceled && opts.isCanceled()) { try { res.destroy(); } catch (_) {} return finish(new Error('CANCELED')); }
          try {
            if (activeFd !== null) fs.writeSync(activeFd, chunk);
            else if (opts.write) opts.write(chunk);
            else chunks.push(chunk);
          } catch (e) { try { res.destroy(); } catch (_) {} return finish(e); }
          got += chunk.length;
          if (opts.onProgress) { try { opts.onProgress(got, total); } catch (_) {} }
          const ms = Date.now() - t0;
          if (ms > SLOW_MS && got / (ms / 1000) < SLOW_BPS) { try { res.destroy(); } catch (_) {} finish(new Error('下载速度过慢')); }
        });
        res.on('error', (e) => finish(e));
        res.on('end', () => {
          if (activeFd !== null) { try { fs.closeSync(activeFd); } catch (_) {} activeFd = null; }
          if (opts.toFile) finish(null, { got, total });
          else if (opts.write) finish(null, { got, total });
          else finish(null, Buffer.concat(chunks || []));
        });
      });
    };
    request(url);
  });
}

async function fetchJson(url) {
  const buf = await httpGet(url);
  return JSON.parse(buf.toString('utf8'));
}

/** 获取所有可用更新源上的最新版本清单，按版本号取最高 */
async function fetchLatestManifest() {
  const manifests = [];
  // Gitee 最新 Release
  try {
    const rel = await fetchJson(`https://gitee.com/api/v5/repos/${GT_REPO}/releases/latest`);
    if (rel && rel.tag_name) {
      const base = `https://gitee.com/${GT_REPO}/releases/download/${rel.tag_name}`;
      try {
        const m = await fetchJson(`${base}/manifest.json`);
        if (m && m.version) manifests.push({ source: 'gitee', tag: rel.tag_name, base, manifest: m });
      } catch (e) { log(`gitee manifest 获取失败: ${e.message || e}`); }
    } else log('gitee releases/latest 无 tag_name');
  } catch (e) { log(`gitee releases/latest 失败: ${e.message || e}`); }
  // GitHub 最新 Release（包含预发布版）
  try {
    const arr = await fetchJson(`https://api.github.com/repos/${GH_REPO}/releases?per_page=3`);
    const rel = Array.isArray(arr) ? arr.find((r) => r && !r.draft && r.tag_name) : null;
    if (rel && rel.tag_name) {
      const base = `https://github.com/${GH_REPO}/releases/download/${rel.tag_name}`;
      try {
        const m = await fetchJson(`${base}/manifest.json`);
        if (m && m.version) manifests.push({ source: 'github', tag: rel.tag_name, base, manifest: m });
      } catch (e) { log(`github manifest 获取失败: ${e.message || e}`); }
    } else log('github releases 无可用 tag_name');
  } catch (e) { log(`github releases 失败: ${e.message || e}`); }
  if (!manifests.length) return null;
  // 多个源都有时取版本更新的；版本相同优先 Gitee（下载快）
  manifests.sort((a, b) => {
    if (semverNewer(a.manifest.version, b.manifest.version)) return -1;
    if (semverNewer(b.manifest.version, a.manifest.version)) return 1;
    return a.source === 'gitee' ? -1 : 1;
  });
  return manifests[0];
}

function isGiteeBase(base) { return /gitee\.com/i.test(base); }

/** 下载当前变体安装包（Gitee 大包自动按分卷 part01… 拼接），同时计算 SHA-256 */
async function downloadPkg(base, pkg, dest, onProgress) {
  const size = Number(pkg.size) || 0;
  const useParts = isGiteeBase(base) && size > GITEE_DIRECT_LIMIT;
  const n = useParts ? Math.ceil(size / GITEE_CHUNK) : 1;
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(dest, 'w');
  let written = 0;
  try {
    for (let i = 0; i < n; i++) {
      const name = n > 1 ? `${pkg.file}.part${String(i + 1).padStart(2, '0')}` : pkg.file;
      const r = await httpGet(`${base}/${encodeURIComponent(name)}`, {
        write: (chunk) => { fs.writeSync(fd, chunk); hash.update(chunk); written += chunk.length; },
        onProgress: (got) => { if (onProgress) onProgress(written, size || written); },
      });
      if (n > 1 && r.got === 0) throw new Error(`分片 ${i + 1}/${n} 为空`);
    }
    fs.fsyncSync(fd);
  } finally {
    try { fs.closeSync(fd); } catch (_) {}
  }
  if (onProgress) onProgress(written, size || written);
  return { size: written, sha256: hash.digest('hex') };
}

function sevenZipPath() {
  const cands = [];
  if (process.resourcesPath) cands.push(path.join(process.resourcesPath, '7za.exe'));
  cands.push(path.join(__dirname, '..', '..', 'node_modules', '7zip-bin', 'win', process.arch === 'ia32' ? 'ia32' : 'x64', '7za.exe'));
  return cands.find((p) => fs.existsSync(p)) || null;
}

function extractZip(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    const z7 = sevenZipPath();
    if (!z7) return reject(new Error('缺少解压组件 7za.exe'));
    fs.mkdirSync(destDir, { recursive: true });
    const child = spawn(z7, ['x', '-y', `-o${destDir}`, zipPath], { windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error('解压失败 (7za ' + code + ') ' + err.slice(0, 120))));
  });
}

/**
 * 退出后由独立助手进程完成文件替换（保留 data 目录）并重新启动。
 * 助手用应用自身以 Node 模式运行（ELECTRON_RUN_AS_NODE=1），不依赖 PowerShell，
 * 在受限 / 精简系统上同样可用。
 */
const APPLY_HELPER_SRC = [
  "const fs = require('fs');",
  "const path = require('path');",
  "const { spawnSync, spawn } = require('child_process');",
  "const args = process.argv.slice(2);",
  "const pid = Number(args[0]) || 0;",
  "const stageDir = args[1];",
  "const installDir = args[2];",
  "const cleanupDir = args[3];",
  "const logFile = path.join(installDir, 'data', 'update-apply.log');",
  "function log(s) { try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, '[' + new Date().toISOString() + '] ' + s + '\\n'); } catch (_) {} }",
  "function sleep(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { const t = Date.now(); while (Date.now() - t < ms) {} } }",
  "function alive(p) {",
  "  if (!p) return false;",
  "  try {",
  "    const r = spawnSync('tasklist', ['/FI', 'PID eq ' + p, '/NH'], { encoding: 'utf8', windowsHide: true });",
  "    if (r && typeof r.stdout === 'string') return r.stdout.indexOf(String(p)) !== -1;",
  "  } catch (_) {}",
  "  try { process.kill(p, 0); return true; } catch (_) { return false; }",
  "}",
  "log('更新助手启动 pid=' + pid + ' stage=' + stageDir);",
  "const t0 = Date.now();",
  "while (pid && alive(pid) && Date.now() - t0 < 30000) sleep(400);",
  "sleep(1500);",
  "const robocopy = path.join(process.env.SystemRoot || 'C:\\\\Windows', 'System32', 'robocopy.exe');",
  "let rc = -1;",
  "for (let i = 0; i < 8; i++) {",
  "  try {",
  "    const r = spawnSync(robocopy, [stageDir, installDir, '/MIR', '/XD', 'data', '/XF', '.goexplorer-install.json', '.goexplorer-setup.exe', 'Uninstall Go Explorer.cmd', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { encoding: 'utf8', windowsHide: true });",
  "    rc = r.status;",
  "    log('robocopy try=' + (i + 1) + ' rc=' + rc + ' ' + String((r.stdout || '') + (r.stderr || '')).replace(/\\s+/g, ' ').slice(0, 200));",
  "  } catch (e) { log('robocopy 异常: ' + (e && e.message || e)); }",
  "  if (rc >= 0 && rc <= 7) break;",
  "  rc = -1;",
  "  sleep(1500);",
  "}",
  "const exe = path.join(installDir, 'Go Explorer.exe');",
  "if (fs.existsSync(exe)) {",
  "  const env2 = Object.assign({}, process.env);",
  "  delete env2.ELECTRON_RUN_AS_NODE; delete env2.NODE_OPTIONS; delete env2.GOEXPLORER_UPDATE_HELPER;",
  "  try {",
  "    const c = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: installDir, env: env2, windowsHide: false });",
  "    c.unref();",
  "    log('已重新启动新版本');",
  "  } catch (e) { log('启动失败: ' + (e && e.message || e)); }",
  "} else log('未找到可执行文件: ' + exe);",
  "sleep(2500);",
  "for (let i = 0; i < 8; i++) {",
  "  try { fs.rmSync(cleanupDir, { recursive: true, force: true }); } catch (_) {}",
  "  if (!fs.existsSync(cleanupDir)) break;",
  "  sleep(800);",
  "}",
  "log('清理临时目录 exists=' + fs.existsSync(cleanupDir));",
].join('\n');

function launchApplyHelper(stageDir, installDir, pid, cleanupDir) {
  const scriptPath = path.join(cleanupDir, 'apply-helper.js');
  fs.writeFileSync(scriptPath, APPLY_HELPER_SRC, 'utf8');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', GOEXPLORER_UPDATE_HELPER: '1' };
  delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, [scriptPath, String(Number(pid) || 0), stageDir, installDir, cleanupDir], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: cleanupDir,
    env,
  });
  child.unref();
}

/**
 * 检查更新；发现新版本时自动下载当前版本对应的包并更新。
 * 返回值为最新状态对象：
 *   status: idle | checking | uptodate | downloading | extracting | applying | error | unsupported
 */
async function check(opts = {}) {
  if (busy) return { ...state };
  if (!VARIANT.version || !app.isPackaged) {
    sendState({ status: 'unsupported', current: VARIANT.version || '', message: '开发模式不检查更新' });
    return { ...state };
  }
  busy = true;
  try {
    sendState({ status: 'checking', current: VARIANT.version, progress: 0, message: '', latest: '', source: '' });
    const found = await fetchLatestManifest();
    if (!found) {
      sendState({ status: 'error', message: '检查更新失败：无法连接更新服务器' });
      return { ...state };
    }
    const { source, tag, manifest, base } = found;
    sendState({ latest: manifest.version, source });
    if (!semverNewer(manifest.version, VARIANT.version)) {
      sendState({ status: 'uptodate', message: `已是最新版本 v${VARIANT.version}` });
      return { ...state };
    }
    const vid = variantId();
    const pkg = manifest.packages && manifest.packages[vid];
    if (!pkg) {
      sendState({ status: 'error', message: `新版本 v${manifest.version} 暂未提供当前版本（${vid}）的安装包` });
      return { ...state };
    }
    // 候选下载源：清单来源优先，其次 Gitee 主仓 / GitHub，失败自动切换
    const gtMain = `https://gitee.com/${GT_REPO}/releases/download/${tag}`;
    const ghBase = `https://github.com/${GH_REPO}/releases/download/${tag}`;
    const bases = [];
    for (const b of [base, gtMain, ghBase]) if (b && !bases.includes(b)) bases.push(b);

    const installDir = path.dirname(app.getPath('exe'));
    const updateRoot = path.join(path.dirname(installDir), `.goexplorer-update-${manifest.version}`);
    fs.mkdirSync(updateRoot, { recursive: true });
    const zipPath = path.join(updateRoot, pkg.file);
    let ok = false;
    let lastErr = null;
    for (const b of bases) {
      try {
        sendState({ status: 'downloading', progress: 0, source: isGiteeBase(b) ? 'gitee' : 'github', message: `发现新版本 v${manifest.version}，正在下载…` });
        try { fs.unlinkSync(zipPath); } catch (_) {}
        const res = await downloadPkg(b, pkg, zipPath, (written, size) => {
          sendState({ status: 'downloading', progress: Math.max(1, Math.min(99, Math.round(written / (size || 1) * 90))), got: written, total: size });
        });
        if (pkg.size && res.size !== Number(pkg.size)) throw new Error(`文件大小不符 (${res.size}/${pkg.size})`);
        if (pkg.sha256 && res.sha256 !== pkg.sha256) throw new Error('SHA-256 校验失败');
        ok = true;
        break;
      } catch (e) {
        lastErr = e;
        log(`从 ${isGiteeBase(b) ? 'gitee' : 'github'} 下载失败: ${e.message || e}`);
        try { fs.unlinkSync(zipPath); } catch (_) {}
      }
    }
    if (!ok) {
      sendState({ status: 'error', message: '下载更新失败：' + ((lastErr && lastErr.message) || '未知错误') });
      return { ...state };
    }
    sendState({ status: 'extracting', progress: 95, message: `新版本 v${manifest.version} 下载完成，正在解压…` });
    const stageDir = path.join(updateRoot, 'stage');
    await extractZip(zipPath, stageDir);
    if (!fs.existsSync(path.join(stageDir, 'Go Explorer.exe'))) throw new Error('更新包内容不完整');
    sendState({ status: 'applying', progress: 100, message: `新版本 v${manifest.version} 已就绪，正在重启完成更新…` });
    await new Promise((r) => setTimeout(r, 1500));
    launchApplyHelper(stageDir, installDir, process.pid, updateRoot);
    log(`已启动更新助手: stage=${stageDir} install=${installDir} oldPid=${process.pid}`);
    setTimeout(() => { try { app.quit(); } catch (_) {} }, 350);
    return { ...state };
  } catch (err) {
    log('check 异常: ' + ((err && err.stack) || err));
    sendState({ status: 'error', message: '检查更新失败：' + ((err && err.message) || String(err)) });
    return { ...state };
  } finally {
    busy = false;
  }
}

module.exports = { init, check, getState, semverNewer, variantId };
