/**
 * 全变体端到端自测：
 * 对 manifest 中每个变体执行 安装(在线下载+校验+解压) → 启动冒烟 → 卸载 → 校验清理干净
 * 运行前需启动本地下载源：python -m http.server 8899 --directory dist-packages
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const setupExe = path.join(ROOT, 'installer', 'dist', 'win-unpacked', 'Go Explorer Setup.exe');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist-packages', 'manifest.json'), 'utf8'));
const TEST_ROOT = path.join(ROOT, 'build-cache', 'test-all');
const BASE = process.env.GOEXPLORER_PKG_BASE || 'http://127.0.0.1:8899';
const only = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanEnv() {
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete env[k];
  return env;
}

function runSetup(extraEnv, timeoutMs = 300000) {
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

function killDirProcesses(dir) {
  const q = dir.replace(/'/g, "''");
  try {
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${q}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ], { windowsHide: true, timeout: 12000 });
  } catch (_) { /* ignore */ }
}

function portFor(id) {
  if (id.includes('firefox')) return id.includes('x86') ? 18776 : 18775;
  return id.includes('x86') ? 18766 : 18765;
}

async function health(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) });
    return r.ok;
  } catch (_) { return false; }
}

function countProcsUnder(dir, name) {
  const q = dir.replace(/'/g, "''");
  try {
    const r = spawnSync('powershell', ['-NoProfile', '-Command',
      `(Get-CimInstance Win32_Process -Filter "Name='${name}'" | Where-Object { $_.ExecutablePath -like '${q}*' } | Measure-Object).Count`,
    ], { windowsHide: true, timeout: 10000, encoding: 'utf8' });
    return parseInt((r.stdout || '').trim(), 10) || 0;
  } catch (_) { return 0; }
}

async function smoke(id, dir) {
  const exe = path.join(dir, 'Go Explorer.exe');
  const isWv2 = id.includes('webview2');
  const child = spawn(exe, [], { cwd: dir, env: cleanEnv(), stdio: 'ignore' });
  let exited = false;
  child.on('exit', () => { exited = true; });
  await sleep(6000);
  const res = { alive: !exited };
  if (res.alive) {
    if (!isWv2) {
      let ok = false;
      for (let i = 0; i < 12 && !ok; i++) { ok = await health(portFor(id)); if (!ok) await sleep(300); }
      res.goService = ok;
    } else {
      res.wv2Shell = true;
    }
    if (id.includes('firefox')) {
      const ff = path.join(dir, 'resources', 'runtime', 'firefox', 'firefox.exe');
      const profile = path.join(dir, 'data', 'firefox-profile');
      fs.mkdirSync(profile, { recursive: true });
      fs.writeFileSync(path.join(profile, 'user.js'), 'user_pref("browser.shell.checkDefaultBrowser", false);\n');
      // Firefox 启动器进程会立刻退出（真正浏览器是它拉起的子进程），
      // 因此不能看 child 的退出码，要按目录检查是否真有 Gecko 进程存活。
      spawn(ff, ['-profile', profile, '-new-window', 'about:blank'], { cwd: path.dirname(ff), env: cleanEnv(), stdio: 'ignore' });
      await sleep(5500);
      res.firefoxPathOk = fs.existsSync(ff);
      res.firefoxProcs = countProcsUnder(dir, 'firefox.exe');
      res.firefoxRuntime = res.firefoxProcs > 0;
    }
  }
  // 不主动结束进程：紧接着的卸载步骤将验证“卸载时自动结束正在运行的程序（含内置 Firefox）”
  return res;
}

(async () => {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  const ids = Object.keys(manifest.packages).filter((id) => !only.length || only.includes(id));
  const report = [];
  let failed = 0;
  for (const id of ids) {
    const dir = path.join(TEST_ROOT, id.replace(/[^\w.-]/g, '_'));
    fs.rmSync(dir, { recursive: true, force: true });
    const started = Date.now();
    process.stdout.write(`\n[测试] ${id} 安装中… `);
    const inst = await runSetup({ GOEXPLORER_SETUP_TEST: `${id}|${dir}` });
    const installOk = inst.code === 0 && /\[setup-test\] OK/.test(inst.out) && fs.existsSync(path.join(dir, 'Go Explorer.exe'));
    if (!installOk) {
      failed++;
      console.log('安装失败');
      console.log(inst.out.split('\n').filter((l) => /setup-test|ERROR|Error/.test(l)).join('\n'));
      report.push({ id, install: false, out: inst.out.slice(-500) });
      continue;
    }
    console.log(`安装 OK (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    process.stdout.write(`[测试] ${id} 启动冒烟… `);
    const smokeRes = await smoke(id, dir);
    const smokeOk = smokeRes.alive && (smokeRes.goService !== false) && (smokeRes.firefoxRuntime !== false);
    console.log(smokeOk ? 'OK ' + JSON.stringify(smokeRes) : '失败 ' + JSON.stringify(smokeRes));

    process.stdout.write(`[测试] ${id} 卸载… `);
    const un = await runSetup({ GOEXPLORER_SETUP_UNINSTALL_TEST: dir });
    const uninstallOk = un.code === 0 && /\[setup-uninstall-test\] OK/.test(un.out) && !fs.existsSync(dir);
    console.log(uninstallOk ? 'OK（目录已清除）' : '失败 ' + un.out.trim().slice(-200));

    if (!uninstallOk) {
      killDirProcesses(dir);
      await sleep(800);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
    if (!smokeOk || !uninstallOk) failed++;
    report.push({ id, install: true, smoke: smokeRes, smokeOk, uninstallOk, seconds: ((Date.now() - started) / 1000).toFixed(1) });
  }
  console.log('\n===== 测试汇总 =====');
  for (const r of report) {
    console.log(`${r.id.padEnd(22)} 安装:${r.install ? '✓' : '✗'}  启动:${r.smokeOk === undefined ? '-' : r.smokeOk ? '✓' : '✗'}  卸载:${r.uninstallOk ? '✓' : '✗'}  ${r.smoke ? JSON.stringify(r.smoke) : ''}`);
  }
  fs.writeFileSync(path.join(ROOT, 'build-cache', 'test-report.json'), JSON.stringify(report, null, 2));
  console.log(failed ? `\n有 ${failed} 个变体测试失败` : '\n全部变体测试通过 ✅');
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
