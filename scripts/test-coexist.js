/**
 * 多版本共存自测：
 * 同时安装多个变体 → 全部同时启动 → 校验各自独立数据目录、独立 Go 下载服务端口（互不冲突/不复用）
 * → 卸载其中一个不影响其余 → 全部卸载清理干净
 *
 * 用法：node scripts/test-coexist.js [variantId ...]
 * 默认测试：win-x64-chromium win7x64-chromium win-x86-chromium win-x64-webview2
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const setupExe = path.join(ROOT, 'installer', 'dist', 'win-unpacked', 'Go Explorer Setup.exe');
const TEST_ROOT = path.join(ROOT, 'build-cache', 'test-coexist');
const BASE = process.env.GOEXPLORER_PKG_BASE || 'http://127.0.0.1:8899';
const DEFAULT_IDS = ['win-x64-chromium', 'win7x64-chromium', 'win-x86-chromium', 'win-x64-webview2'];
const ids = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_IDS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanEnv() {
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete env[k];
  return env;
}

function runSetup(extraEnv, timeoutMs = 420000) {
  return new Promise((resolve) => {
    const child = spawn(setupExe, [], {
      env: { ...cleanEnv(), GOEXPLORER_PKG_BASE: BASE, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} resolve({ code: -1, out: out + ' [TIMEOUT]' }); }, timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

function ps(script) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15000, encoding: 'utf8' });
  return (r.stdout || '').trim();
}

function procsUnder(dir) {
  const q = dir.replace(/'/g, "''");
  const out = ps(`Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${q}*' } | ForEach-Object { "$($_.ProcessId)|$($_.Name)|$($_.ExecutablePath)" }`);
  return out ? out.split(/\r?\n/).filter(Boolean).map((l) => { const [pid, name, exe] = l.split('|'); return { pid: Number(pid), name, exe }; }) : [];
}

function wv2ProcsUnder(dir) {
  const q = dir.replace(/'/g, "''");
  const out = ps(`Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*${q}*' } | ForEach-Object { $_.ProcessId }`);
  return out ? out.split(/\r?\n/).filter(Boolean).length : 0;
}

function listenPorts(pid) {
  const out = ps(`Get-NetTCPConnection -State Listen -OwningProcess ${pid} -ErrorAction SilentlyContinue | ForEach-Object { $_.LocalPort }`);
  return out ? out.split(/\r?\n/).map((x) => parseInt(x, 10)).filter((n) => n > 0) : [];
}

async function health(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1200) });
    return r.ok;
  } catch (_) { return false; }
}

function killDir(dir) {
  const q = dir.replace(/'/g, "''");
  try {
    ps(`Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (($_.ExecutablePath -like '${q}*') -or ($_.CommandLine -like '*${q}*')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`);
  } catch (_) { /* ignore */ }
}

const report = { ids, startedAt: new Date().toISOString(), steps: {}, ok: true };
function fail(step, msg) {
  report.ok = false;
  report.steps[step] = report.steps[step] || [];
  report.steps[step].push('FAIL: ' + msg);
  console.log('  ✗ ' + msg);
}
function ok(step, msg) {
  report.steps[step] = report.steps[step] || [];
  report.steps[step].push('OK: ' + msg);
  console.log('  ✓ ' + msg);
}

(async () => {
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  const dirs = {};

  // 1. 依次安装多个版本到同一个根目录（验证安装互不覆盖）
  console.log('\n[1] 安装多个版本到同一根目录…');
  for (const id of ids) {
    const dir = path.join(TEST_ROOT, id);
    dirs[id] = dir;
    const r = await runSetup({ GOEXPLORER_SETUP_TEST: `${id}|${dir}` });
    const good = r.code === 0 && /\[setup-test\] OK/.test(r.out) && fs.existsSync(path.join(dir, 'Go Explorer.exe'));
    if (good) ok('install', `${id} → ${dir}`);
    else { fail('install', `${id} 安装失败 ${r.out.slice(-200)}`); continue; }
  }

  // 2. 全部同时启动
  console.log('\n[2] 同时启动全部已安装版本…');
  const children = {};
  for (const id of ids) {
    if (!dirs[id] || !fs.existsSync(path.join(dirs[id], 'Go Explorer.exe'))) continue;
    const child = spawn(path.join(dirs[id], 'Go Explorer.exe'), [], { cwd: dirs[id], env: cleanEnv(), stdio: 'ignore' });
    children[id] = child;
    if (id.includes('firefox')) {
      // Firefox 内核：外壳启动后由内置 Gecko 运行时打开窗口（与应用内跳转时行为一致）
      const ff = path.join(dirs[id], 'resources', 'runtime', 'firefox', 'firefox.exe');
      const profile = path.join(dirs[id], 'data', 'firefox-profile');
      fs.mkdirSync(profile, { recursive: true });
      fs.writeFileSync(path.join(profile, 'user.js'), 'user_pref("browser.shell.checkDefaultBrowser", false);\n');
      setTimeout(() => {
        try { spawn(ff, ['-profile', profile, '-new-window', 'about:blank'], { cwd: path.dirname(ff), env: cleanEnv(), stdio: 'ignore' }); } catch (_) {}
      }, 2500);
    }
    await sleep(700);
  }
  await sleep(9000);

  // 3. 并发运行检查
  console.log('\n[3] 并发运行状态检查…');
  const ports = {};
  for (const id of ids) {
    const dir = dirs[id];
    if (!dir || !fs.existsSync(dir)) continue;
    const procs = procsUnder(dir);
    const alive = (children[id] && children[id].exitCode === null) || procs.length > 0;
    if (alive) ok('running', `${id} 运行中（目录内进程 ${procs.length} 个）`);
    else { fail('running', `${id} 未在运行`); continue; }
    const isWv2 = id.includes('webview2');
    const isFf = id.includes('firefox');
    if (fs.existsSync(path.join(dir, 'data')) && fs.statSync(path.join(dir, 'data')).isDirectory()) ok('isolation', `${id} 启动后数据写入本目录 data/（不写系统盘用户目录）`);
    else fail('isolation', `${id} 缺少独立 data/ 目录`);
    if (isFf) {
      const ffCount = procs.filter((p) => p.name.toLowerCase() === 'firefox.exe').length;
      if (ffCount > 0) ok('kernel', `${id} 内置 Firefox 进程 ${ffCount} 个`);
      else fail('kernel', `${id} 未发现内置 Firefox 进程`);
      if (fs.existsSync(path.join(dir, 'data', 'firefox-profile'))) ok('isolation', `${id} 独立 Firefox 配置目录 data/firefox-profile`);
      else fail('isolation', `${id} 缺少独立 firefox-profile`);
    }
    if (isWv2) {
      const n = wv2ProcsUnder(dir);
      if (n > 0) ok('kernel', `${id} WebView2 子进程 ${n} 个（命令行指向本安装目录）`);
      else fail('kernel', `${id} 未发现 WebView2 子进程`);
      if (fs.existsSync(path.join(dir, 'data', 'webview2'))) ok('isolation', `${id} 独立 WebView2 数据目录 data/webview2`);
      else fail('isolation', `${id} 缺少 data/webview2`);
    } else {
      const svc = procs.find((p) => p.name.toLowerCase() === 'goexplorer-download.exe');
      if (!svc) { fail('service', `${id} 未发现自身 Go 下载服务进程`); continue; }
      let ps = listenPorts(svc.pid);
      let port = 0;
      for (let i = 0; i < 10 && !port; i++) {
        ps = listenPorts(svc.pid);
        for (const p of ps) if (await health(p)) { port = p; break; }
        if (!port) await sleep(400);
      }
      if (port) {
        ports[id] = port;
        ok('service', `${id} 独立下载服务 端口 ${port} 健康`);
      } else fail('service', `${id} 下载服务无健康端口（pid ${svc.pid}）`);
    }
  }
  const portVals = Object.values(ports);
  if (new Set(portVals).size === portVals.length) ok('ports', `全部下载服务端口互不相同：${JSON.stringify(ports)}`);
  else fail('ports', `端口冲突：${JSON.stringify(ports)}`);
  report.ports = ports;

  // 4. 卸载其中一个，其余不受影响
  console.log('\n[4] 卸载其中一个版本，检查其余版本不受影响…');
  const firstId = ids[0];
  if (dirs[firstId] && fs.existsSync(dirs[firstId])) {
    const u = await runSetup({ GOEXPLORER_SETUP_UNINSTALL_TEST: dirs[firstId] });
    if (u.code === 0 && /\[setup-uninstall-test\] OK/.test(u.out) && !fs.existsSync(dirs[firstId])) ok('uninstall-one', `${firstId} 已卸载并清除目录`);
    else fail('uninstall-one', `${firstId} 卸载失败 ${u.out.slice(-200)}`);
    await sleep(800);
    for (const id of ids.slice(1)) {
      if (!dirs[id] || !fs.existsSync(dirs[id])) continue;
      const procs = procsUnder(dirs[id]);
      if (procs.length > 0) ok('unaffected', `${id} 仍在运行（${procs.length} 个进程）`);
      else fail('unaffected', `${id} 因其它版本卸载而被影响`);
      if (ports[id] && await health(ports[id])) ok('unaffected', `${id} 下载服务仍健康（端口 ${ports[id]}）`);
      else if (!id.includes('webview2')) fail('unaffected', `${id} 下载服务异常`);
    }
  }

  // 5. 全部卸载清理
  console.log('\n[5] 卸载剩余全部版本…');
  for (const id of ids) {
    const dir = dirs[id];
    if (!dir || !fs.existsSync(dir)) continue;
    const u = await runSetup({ GOEXPLORER_SETUP_UNINSTALL_TEST: dir });
    if (u.code === 0 && /\[setup-uninstall-test\] OK/.test(u.out) && !fs.existsSync(dir)) ok('uninstall-rest', `${id} 已卸载（目录已清除）`);
    else {
      fail('uninstall-rest', `${id} 卸载失败 ${u.out.slice(-200)}`);
      killDir(dir);
      await sleep(800);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
  }
  for (const id of ids) for (const c of [children[id]]) { try { if (c && c.exitCode === null) c.kill(); } catch (_) {} }
  try { fs.rmSync(TEST_ROOT, { recursive: true, force: true }); } catch (_) {}

  report.endedAt = new Date().toISOString();
  fs.writeFileSync(path.join(ROOT, 'build-cache', 'test-coexist-report.json'), JSON.stringify(report, null, 2));
  console.log(report.ok ? '\n多版本共存测试全部通过 ✅' : '\n多版本共存测试存在问题 ❌');
  process.exit(report.ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
