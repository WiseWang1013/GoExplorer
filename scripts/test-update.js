/**
 * 自动更新端到端自测（默认 win-x64-chromium）：
 *   1. 用安装向导安装指定变体到 build-cache/test-update/<id>
 *   2. 把 resources/variant.json 的 version 改成一个较旧的版本号（模拟旧版本客户端）
 *   3. 在 data/ 放一个用户数据标记文件，验证更新后保留
 *   4. 启动浏览器：启动 6 秒后自动向 Gitee/GitHub 检查更新 → 发现新版 → 自动下载匹配当前内核/架构的包
 *      → SHA-256 校验 → 解压 → 退出 → 助手覆盖程序文件（保留 data）→ 自动重启
 *   5. 校验：variant.json 版本已变为最新版本、data 标记仍在、更新临时目录已清理、新进程在运行
 *
 * 用法：node scripts/test-update.js [variantId] [fakeOldVersion]
 * 前提：线上 Release 已有对应的 manifest 与安装包（先运行 upload-release.js）
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const setupExe = path.join(ROOT, 'installer', 'dist', 'win-unpacked', 'Go Explorer Setup.exe');
const id = process.argv[2] || 'win-x64-chromium';
const fakeOld = process.argv[3] || '1.0.0-alpha.0';
const TEST_ROOT = path.join(ROOT, 'build-cache', 'test-update');
const dir = path.join(TEST_ROOT, id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanEnv() {
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete env[k];
  return env;
}

function runSetup(extraEnv, timeoutMs = 300000) {
  return new Promise((resolve) => {
    const child = spawn(setupExe, [], {
      env: { ...cleanEnv(), GOEXPLORER_PKG_BASE: 'http://127.0.0.1:8899', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} resolve({ code: -1, out: out + ' [TIMEOUT]' }); }, timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

function procsUnder(d) {
  const q = d.replace(/'/g, "''");
  const r = spawnSync('powershell', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${q}*' } | ForEach-Object { "$($_.ProcessId)|$($_.Name)|$($_.ExecutablePath)" }`],
    { windowsHide: true, timeout: 15000, encoding: 'utf8' });
  const out = (r.stdout || '').trim();
  return out ? out.split(/\r?\n/).filter(Boolean).map((l) => { const [pid, name, exe] = l.split('|'); return { pid: Number(pid), name, exe }; }) : [];
}

function killDir(d) {
  const q = d.replace(/'/g, "''");
  try {
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${q}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { windowsHide: true, timeout: 12000 });
  } catch (_) {}
}

function readVersion(d) {
  try { return JSON.parse(fs.readFileSync(path.join(d, 'resources', 'variant.json'), 'utf8')).version; } catch (_) { return null; }
}

(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist-packages', 'manifest.json'), 'utf8'));
  const latest = manifest.version;
  console.log(`[更新测试] 变体 ${id}，模拟旧版本 v${fakeOld} → 期望更新到 v${latest}`);

  // 清理旧测试残留
  killDir(dir);
  await sleep(600);
  try { fs.rmSync(TEST_ROOT, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(TEST_ROOT, { recursive: true });

  // 1. 安装
  const inst = await runSetup({ GOEXPLORER_SETUP_TEST: `${id}|${dir}` });
  if (!(inst.code === 0 && /\[setup-test\] OK/.test(inst.out) && fs.existsSync(path.join(dir, 'Go Explorer.exe')))) {
    console.log('安装失败：' + inst.out.slice(-400));
    process.exit(1);
  }
  console.log('[1] 安装完成，原始版本 v' + readVersion(dir));

  // 2. 模拟旧版本
  const vfile = path.join(dir, 'resources', 'variant.json');
  const vjson = JSON.parse(fs.readFileSync(vfile, 'utf8'));
  vjson.version = fakeOld;
  fs.writeFileSync(vfile, JSON.stringify(vjson, null, 2));
  // 3. 用户数据标记
  const marker = path.join(dir, 'data', 'update-keep-marker.txt');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, 'keep-me-' + Date.now());
  const markerText = fs.readFileSync(marker, 'utf8');
  console.log(`[2] 已把客户端版本改为 v${fakeOld} 并写入 data 标记文件`);

  // 4. 启动，等待自动检查 → 下载 → 解压 → 覆盖 → 重启
  console.log('[3] 启动浏览器，等待自动检查更新（最长 240s）…');
  const child = spawn(path.join(dir, 'Go Explorer.exe'), [], { cwd: dir, env: cleanEnv(), stdio: 'ignore' });
  const t0 = Date.now();
  let updatedAt = 0;
  while (Date.now() - t0 < 240000) {
    await sleep(2500);
    const v = readVersion(dir);
    const procs = procsUnder(dir);
    if (v === latest && fs.existsSync(marker) && procs.length > 0) { updatedAt = Date.now(); break; }
    if (Date.now() - t0 > 10000 && procs.length === 0 && v !== latest) {
      console.log('  ! 进程全部退出且版本未变化，可能更新失败');
      break;
    }
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const vAfter = readVersion(dir);
  const markerKept = fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === markerText;
  const procs = procsUnder(dir);
  const updateRoot = path.join(TEST_ROOT, `.goexplorer-update-${latest}`);
  const tempCleaned = !fs.existsSync(updateRoot);

  console.log(`[4] 结果（${secs}s）：版本 v${vAfter}，data 标记保留=${markerKept}，更新临时目录已清理=${tempCleaned}，运行中进程=${procs.length}`);

  const ok = vAfter === latest && markerKept && procs.length > 0;
  // 清理：卸载（会先结束正在运行的进程）
  const un = await runSetup({ GOEXPLORER_SETUP_UNINSTALL_TEST: dir });
  const cleaned = un.code === 0 && /\[setup-uninstall-test\] OK/.test(un.out) && !fs.existsSync(dir);
  if (!cleaned) { killDir(dir); await sleep(800); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
  try { if (updateRoot && fs.existsSync(updateRoot)) fs.rmSync(updateRoot, { recursive: true, force: true }); } catch (_) {}
  try { fs.rmSync(TEST_ROOT, { recursive: true, force: true }); } catch (_) {}
  console.log(`[5] 测试后卸载清理：${cleaned ? 'OK' : '失败（已强制清理）'}`);

  const report = { id, from: fakeOld, to: vAfter, expected: latest, seconds: Number(secs), markerKept, tempCleaned, running: procs.length, ok, cleaned };
  fs.writeFileSync(path.join(ROOT, 'build-cache', 'test-update-report.json'), JSON.stringify(report, null, 2));
  console.log(ok ? '\n自动更新端到端测试通过 ✅ ' + JSON.stringify(report) : '\n自动更新测试失败 ❌ ' + JSON.stringify(report));
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
