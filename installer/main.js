/**
 * Go Explorer 统一安装向导 — 主进程
 *
 * 流程：用户选择 平台(x64 / x86 / Win7-x64) + 内核(Chromium / WebView2)
 *      → 在线下载对应变体包（GitHub / Gitee / 自定义下载源，自动切换）
 *      → 校验 SHA-256 → 7za 解压到安装目录 → 创建桌面快捷方式 → 启动
 *
 * 所有下载缓存 / 临时文件放在安装目录旁的 .goexplorer-cache 中（随安装目录所在盘），
 * 不往系统盘用户目录写东西。
 */
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

// 下载走直连：不经过系统代理（系统代理/加速器常把大文件下载卡死或限速），
// Gitee 优先、GitHub 备选，全部在安装向导内自行控制超时与切换。
try { app.commandLine.appendSwitch('no-proxy-server'); } catch (_) {}

let MANIFEST = { version: '', packages: {} };
try { MANIFEST = require('./manifest.json'); } catch (_) { /* 空清单 */ }
const { SOURCES, GITEE_DIRECT_LIMIT, GITEE_CHUNK } = require('./sources');

// 单源下载保护：15s 无新数据视为卡死；超过 15s 平均速度仍低于 20KB/s 视为该源不可用，切换到下一个源
const STALL_MS = 15000;
const SLOW_WINDOW_MS = 15000;
const SLOW_BPS = 20000;

let win = null;
let job = null; // { canceled }

function sendProgress(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('setup:progress', payload);
}

function defaultInstallRoot() {
  // 优先使用 D 盘，其次 E/F…，都没有才落到用户目录
  for (const d of ['D', 'E', 'F', 'G']) {
    try { if (fs.existsSync(`${d}:\\`)) return `${d}:\\Go Explorer`; } catch (_) {}
  }
  return path.join(process.env.LOCALAPPDATA || os.homedir(), 'Programs', 'Go Explorer');
}

function sevenZipPath() {
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, '7za.exe'));
  candidates.push(path.join(__dirname, 'vendor', '7za.exe'));
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}

function isGiteeBase(base) {
  return /(^|\.)gitee\.com/i.test(base);
}

/** Gitee 上大包的切块数量（整包直传为 1） */
function giteePartCount(pkg) {
  const size = Number(pkg && pkg.size) || 0;
  return size > GITEE_DIRECT_LIMIT ? Math.ceil(size / GITEE_CHUNK) : 1;
}

function giteePartName(file, i, n) {
  return n > 1 ? `${file}.part${String(i + 1).padStart(2, '0')}` : file;
}

/** 流式拉取单个 URL，带卡死/龟速保护 */
async function fetchStream(url, onChunk, isCanceled) {
  const ac = new AbortController();
  let timer = null;
  let slowAbort = false;
  let timedOut = false;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timedOut = true; try { ac.abort(); } catch (_) {} }, STALL_MS);
  };
  arm();
  try {
    const res = await fetch(url, { redirect: 'follow', signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const start = Date.now();
    let got = 0;
    for await (const chunk of res.body) {
      arm();
      if (isCanceled && isCanceled()) throw new Error('CANCELED');
      onChunk(chunk);
      got += chunk.length;
      const ms = Date.now() - start;
      if (ms > SLOW_WINDOW_MS && got / (ms / 1000) < SLOW_BPS) {
        slowAbort = true;
        try { ac.abort(); } catch (_) {}
      }
    }
    return { got };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      if (isCanceled && isCanceled()) throw new Error('CANCELED');
      if (slowAbort) throw new Error('下载速度过慢，切换下载源');
      if (timedOut) throw new Error('下载超时，切换下载源');
      throw new Error('下载中断，切换下载源');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 从某个下载源下载完整包到 partPath：
 * - 普通源（GitHub/自定义）：整包一次下载
 * - Gitee 且包超过 100MB：按 GITEE_CHUNK 切成的 part01… 顺序下载并拼接，最后做整体 SHA-256
 */
async function downloadFromBase(base, pkg, partPath, isCanceled) {
  const n = isGiteeBase(base) ? giteePartCount(pkg) : 1;
  const expectTotal = Number(pkg.size) || 0;
  const fd = fs.openSync(partPath, 'w');
  const hash = crypto.createHash('sha256');
  const t0 = Date.now();
  let written = 0;
  let last = 0;
  try {
    for (let i = 0; i < n; i++) {
      const name = giteePartName(pkg.file, i, n);
      const url = `${base}/${encodeURIComponent(name)}`;
      sendProgress({ phase: 'connecting', url });
      const expect = n > 1 ? Math.min(GITEE_CHUNK, expectTotal - i * GITEE_CHUNK) : 0;
      const r = await fetchStream(url, (chunk) => {
        fs.writeSync(fd, chunk);
        hash.update(chunk);
        written += chunk.length;
        const now = Date.now();
        if (now - last >= 120) {
          last = now;
          sendProgress({
            phase: 'download', got: written, total: expectTotal || written,
            speed: written / Math.max(0.001, (now - t0) / 1000), url,
            part: n > 1 ? `${i + 1}/${n}` : undefined,
          });
        }
      }, isCanceled);
      if (n > 1 && r.got !== expect) throw new Error(`分片 ${i + 1}/${n} 大小不符 (${r.got}/${expect})`);
    }
    fs.fsyncSync(fd);
  } finally {
    try { fs.closeSync(fd); } catch (_) {}
  }
  sendProgress({
    phase: 'download', got: written, total: expectTotal || written,
    speed: written / Math.max(0.001, (Date.now() - t0) / 1000),
    part: n > 1 ? `${n}/${n}` : undefined,
  });
  return { sha256: hash.digest('hex'), size: written };
}

function extractZip(zipPath, destDir, isCanceled) {
  return new Promise((resolve, reject) => {
    const z7 = sevenZipPath();
    fs.mkdirSync(destDir, { recursive: true });
    const child = spawn(z7, ['x', '-y', '-bsp1', `-o${destDir}`, zipPath], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    const timer = setInterval(() => {
      if (isCanceled && isCanceled()) { try { child.kill(); } catch (_) {} }
      const m = out.match(/(\d{1,3})%/g);
      if (m) {
        const pct = Math.min(99, parseInt(m[m.length - 1], 10));
        sendProgress({ phase: 'extract', percent: pct });
      }
    }, 250);
    child.on('error', (err) => { clearInterval(timer); reject(err); });
    child.on('close', (code) => {
      clearInterval(timer);
      if (isCanceled && isCanceled()) return reject(new Error('CANCELED'));
      if (code === 0) resolve();
      else reject(new Error('解压失败 (7za code ' + code + ')'));
    });
  });
}

async function runInstall({ variant, dir, desktopShortcut, startMenuShortcut, source }) {
  const pkg = MANIFEST.packages && MANIFEST.packages[variant];
  if (!pkg) throw new Error('未知的版本变体：' + variant);
  if (!dir) throw new Error('请选择安装位置');
  const installDir = path.resolve(dir);
  const cacheDir = path.join(path.dirname(installDir), '.goexplorer-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const zipPath = path.join(cacheDir, pkg.file);

  const bases = [];
  const custom = (source || '').trim().replace(/\/+$/, '');
  if (custom) bases.push(custom);
  if (process.env.GOEXPLORER_PKG_BASE) {
    const envBase = process.env.GOEXPLORER_PKG_BASE.replace(/\/+$/, '');
    if (!bases.includes(envBase)) bases.push(envBase);
  }
  for (const s of SOURCES) if (!bases.includes(s)) bases.push(s);
  if (process.env.GOEXPLORER_SETUP_TEST) console.log('[setup-test] 下载源: ' + bases.join(' , '));

  let ready = false;
  // 本地已有且校验通过则跳过下载
  if (fs.existsSync(zipPath) && pkg.sha256) {
    try {
      const localHash = await sha256File(zipPath);
      if (localHash === pkg.sha256) {
        ready = true;
        sendProgress({ phase: 'download', percent: 100, got: pkg.size, total: pkg.size, speed: 0, cached: true });
      }
    } catch (_) { /* 重新下载 */ }
  }

  if (!ready) {
    let lastErr = null;
    for (const base of bases) {
      const partPath = zipPath + '.part';
      try {
        sendProgress({ phase: 'connecting', url: base });
        try { fs.unlinkSync(partPath); } catch (_) {}
        const res = await downloadFromBase(base, pkg, partPath, () => job && job.canceled);
        if (pkg.size && res.size !== pkg.size) {
          try { fs.unlinkSync(partPath); } catch (_) {}
          throw new Error(`文件大小不符 (${res.size}/${pkg.size})`);
        }
        if (pkg.sha256 && res.sha256 !== pkg.sha256) {
          try { fs.unlinkSync(partPath); } catch (_) {}
          throw new Error('文件校验失败（SHA-256 不匹配）');
        }
        fs.renameSync(partPath, zipPath);
        sendProgress({ phase: 'verify', percent: 100 });
        lastErr = null;
        ready = true;
        break;
      } catch (err) {
        try { fs.unlinkSync(partPath); } catch (_) {}
        lastErr = err;
        if (process.env.GOEXPLORER_SETUP_TEST) console.log(`[setup-test] 源 ${base} 失败: ${err.message}`);
        if (err.message === 'CANCELED' || err.message === '文件校验失败（SHA-256 不匹配）') break;
        // 尝试下一个下载源
      }
    }
    if (!ready) {
      if (lastErr && lastErr.message === 'CANCELED') throw lastErr;
      throw new Error('下载失败：' + (lastErr ? lastErr.message : '未知错误'));
    }
  }

  sendProgress({ phase: 'extract', percent: 0 });
  await extractZip(zipPath, installDir, () => job && job.canceled);

  const exePath = path.join(installDir, 'Go Explorer.exe');
  if (!fs.existsSync(exePath)) throw new Error('安装包内容不完整：未找到 Go Explorer.exe');

  const linkName = shortcutFileName(variant);
  const linkOpts = {
    target: exePath,
    cwd: installDir,
    icon: exePath,
    iconIndex: 0,
    description: `Go Explorer (${variantLabel(variant)})`,
  };
  let shortcutPath = null;
  if (desktopShortcut) {
    try {
      shortcutPath = path.join(app.getPath('desktop'), linkName);
      shell.writeShortcutLink(shortcutPath, 'create', linkOpts);
    } catch (e) {
      shortcutPath = null;
    }
  }
  // 开始菜单快捷方式：统一放在「开始菜单 > 程序 > Go Explorer」文件夹，多版本各自独立、互不覆盖
  let startMenuShortcutPath = null;
  let startMenuDir = null;
  if (startMenuShortcut) {
    try {
      const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Go Explorer');
      fs.mkdirSync(programs, { recursive: true });
      startMenuDir = programs;
      startMenuShortcutPath = path.join(programs, linkName);
      shell.writeShortcutLink(startMenuShortcutPath, 'create', linkOpts);
    } catch (e) {
      startMenuShortcutPath = null;
      startMenuDir = null;
    }
  }

  // 清理下载缓存，避免占用空间
  try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch (_) {}

  // 安装记录 + 卸载入口（安装向导「卸载」页、安装目录 Uninstall 脚本、系统已安装应用列表）
  try {
    const record = {
      variant,
      label: variantLabel(variant),
      version: MANIFEST.version || '',
      dir: installDir,
      exePath,
      shortcutPath: shortcutPath || '',
      startMenuShortcut: startMenuShortcutPath || '',
      startMenuDir: startMenuDir || '',
      installedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(installDir, '.goexplorer-install.json'), JSON.stringify(record, null, 2), 'utf8');
    writeUninstaller(record);
    registerUninstall(record);
    rememberInstall(installDir);
  } catch (_) { /* 卸载入口写入失败不影响安装 */ }

  sendProgress({ phase: 'done', percent: 100 });
  return { ok: true, exePath, dir: installDir, shortcutPath, startMenuShortcutPath };
}

function shortcutFileName(variant) {
  const parts = [];
  if (variant.includes('webview2')) parts.push('WebView2');
  if (variant.startsWith('win7x64')) parts.push('Win7');
  else if (variant.includes('x86')) parts.push('x86');
  else parts.push('x64');
  return `Go Explorer (${parts.join(' · ')}).lnk`;
}

function variantLabel(variant) {
  const k = variant.includes('webview2') ? 'WebView2' : 'Chromium';
  const a = variant.startsWith('win7x64') ? 'Win7 x64' : variant.includes('x86') ? 'x86' : 'x64';
  return `${k} · ${a}`;
}

function regKey(variant) {
  return `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GoExplorer-${variant}`;
}

/** 在 Windows“已安装的应用”里登记卸载入口 */
function registerUninstall(record) {
  try {
    const add = (v, d) => spawnSync('reg', ['add', regKey(record.variant), '/v', v, '/d', String(d), '/f'], { windowsHide: true });
    add('DisplayName', `Go Explorer (${record.label})`);
    add('DisplayVersion', record.version || '1.0.0-beta.1');
    add('Publisher', 'Go Explorer');
    add('InstallLocation', record.dir);
    add('DisplayIcon', record.exePath);
    add('UninstallString', `cmd /c "${path.join(record.dir, 'Uninstall Go Explorer.cmd')}"`);
    add('NoModify', '1');
    add('NoRepair', '1');
  } catch (_) { /* 注册表不可写时仍可通过安装向导卸载 */ }
}

/** 在安装目录生成独立卸载脚本（编码后的 PowerShell，避免路径引号问题） */
function writeUninstaller(record) {
  const q = (s) => String(s || '').replace(/'/g, "''");
  const ps = [
    `$d='${q(record.dir)}'`,
    `$s='${q(record.shortcutPath || '')}'`,
    `if($s -and (Test-Path -LiteralPath $s)){Remove-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue}`,
    `$s2='${q(record.startMenuShortcut || '')}'`,
    `if($s2 -and (Test-Path -LiteralPath $s2)){Remove-Item -LiteralPath $s2 -Force -ErrorAction SilentlyContinue; $p2=Split-Path -Parent $s2; if($p2 -and (Test-Path -LiteralPath $p2) -and -not (Get-ChildItem -LiteralPath $p2 -Force)){Remove-Item -LiteralPath $p2 -Force -ErrorAction SilentlyContinue}}`,
    `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (($_.ExecutablePath -like ($d + '*')) -or ($_.CommandLine -like ('*' + $d + '*'))) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    `Start-Sleep -Milliseconds 1200`,
    `Start-Process cmd.exe -ArgumentList ('/c timeout /t 2 /nobreak >nul & rmdir /s /q "' + $d + '"') -WindowStyle Hidden`,
  ].join('; ');
  const b64 = Buffer.from(ps, 'utf16le').toString('base64');
  const cmd = [
    '@echo off',
    `reg delete "${regKey(record.variant)}" /f >nul 2>&1`,
    `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${b64}`,
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(record.dir, 'Uninstall Go Explorer.cmd'), cmd, 'utf8');
}

function historyFile() {
  return path.join(defaultInstallRoot(), '.installed.json');
}

function rememberInstall(dir) {
  try {
    fs.mkdirSync(path.dirname(historyFile()), { recursive: true });
    const list = fs.existsSync(historyFile()) ? JSON.parse(fs.readFileSync(historyFile(), 'utf8')) : [];
    if (!list.includes(dir)) list.push(dir);
    fs.writeFileSync(historyFile(), JSON.stringify(list, null, 2));
  } catch (_) { /* ignore */ }
}

function forgetInstall(dir) {
  try {
    const list = fs.existsSync(historyFile()) ? JSON.parse(fs.readFileSync(historyFile(), 'utf8')) : [];
    const next = list.filter((d) => path.resolve(d) !== path.resolve(dir));
    fs.writeFileSync(historyFile(), JSON.stringify(next, null, 2));
  } catch (_) { /* ignore */ }
}

/** 枚举已安装的版本（扫描默认根目录 + 历史安装记录） */
function scanInstalled() {
  const dirs = new Set();
  const scanRoot = (root, depth) => {
    if (!root || depth < 0) return;
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of names) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(root, ent.name);
      if (fs.existsSync(path.join(dir, '.goexplorer-install.json'))) dirs.add(dir);
      else if (depth > 0) scanRoot(dir, depth - 1);
    }
  };
  scanRoot(defaultInstallRoot(), 2);
  try {
    const list = JSON.parse(fs.readFileSync(historyFile(), 'utf8'));
    for (const d of list) if (fs.existsSync(path.join(d, '.goexplorer-install.json'))) dirs.add(path.resolve(d));
  } catch (_) { /* ignore */ }
  const out = [];
  for (const dir of dirs) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(dir, '.goexplorer-install.json'), 'utf8'));
      let size = 0;
      try { size = fs.statSync(path.join(dir, 'Go Explorer.exe')).size; } catch (_) {}
      out.push({ ...rec, dir });
    } catch (_) { /* skip broken record */ }
  }
  return out;
}

/** 卸载：结束该目录下的进程 → 删快捷方式 → 删注册表项 → 删目录 */
async function runUninstall(dir) {
  const target = path.resolve(dir);
  const recFile = path.join(target, '.goexplorer-install.json');
  if (!fs.existsSync(recFile) || !fs.existsSync(path.join(target, 'Go Explorer.exe'))) {
    throw new Error('所选目录不是有效的 Go Explorer 安装目录');
  }
  let rec = {};
  try { rec = JSON.parse(fs.readFileSync(recFile, 'utf8')); } catch (_) { /* ignore */ }

  const q = (s) => String(s || '').replace(/'/g, "''");
  try {
    // 结束该目录下的所有进程：含 Go Explorer.exe、以及
    // 命令行引用了该目录的 WebView2(msedgewebview2.exe) 子进程（排除本 PowerShell 自身）
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (($_.ExecutablePath -like '${q(target)}*') -or ($_.CommandLine -like '*${q(target)}*')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ], { windowsHide: true, timeout: 12000 });
  } catch (_) { /* ignore */ }

  if (rec.shortcutPath) {
    try { if (fs.existsSync(rec.shortcutPath)) fs.unlinkSync(rec.shortcutPath); } catch (_) { /* ignore */ }
  }
  // 清理开始菜单快捷方式；该文件夹（Go Explorer）空了就一并移除，其它版本仍在时保留
  if (rec.startMenuShortcut) {
    try {
      if (fs.existsSync(rec.startMenuShortcut)) fs.unlinkSync(rec.startMenuShortcut);
      const smDir = rec.startMenuDir || path.dirname(rec.startMenuShortcut);
      if (smDir && fs.existsSync(smDir) && fs.readdirSync(smDir).length === 0) fs.rmdirSync(smDir);
    } catch (_) { /* ignore */ }
  }
  try { spawnSync('reg', ['delete', regKey(rec.variant || path.basename(target)), '/f'], { windowsHide: true }); } catch (_) { /* ignore */ }

  // 等待 WebView2 等子进程完全退出释放文件锁，重试删除目录
  let lastErr = null;
  for (let i = 0; i < 15; i++) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
      lastErr = null;
    } catch (e) { lastErr = e; }
    if (!fs.existsSync(target)) break;
    await new Promise((r) => setTimeout(r, 600));
  }
  if (fs.existsSync(target)) {
    throw new Error('部分文件被占用，未能完全删除，请关闭相关程序后重试' + (lastErr ? ` (${lastErr.code || lastErr.message})` : ''));
  }
  forgetInstall(target);
  return { ok: true, dir: target };
}

function createWindow() {
  win = new BrowserWindow({
    width: 960,
    height: 700,
    resizable: false,
    frame: false,
    show: false,
    backgroundColor: '#ffffff',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  ipcMain.handle('setup:info', () => ({
    version: MANIFEST.version || app.getVersion(),
    packages: MANIFEST.packages || {},
    defaultRoot: process.env.GOEXPLORER_SETUP_DEMO_DIR || defaultInstallRoot(),
    sources: SOURCES,
    appVersion: app.getVersion(),
  }));

  ipcMain.handle('setup:choose-dir', async (_e, current) => {
    const res = await dialog.showOpenDialog(win, {
      title: '选择安装位置',
      defaultPath: current || defaultInstallRoot(),
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('setup:install', async (_e, opts) => {
    job = { canceled: false };
    try {
      return await runInstall(opts || {});
    } catch (err) {
      if (err.message === 'CANCELED') return { ok: false, canceled: true };
      return { ok: false, error: err.message || String(err) };
    } finally {
      job = null;
    }
  });

  ipcMain.on('setup:cancel', () => { if (job) job.canceled = true; });

  ipcMain.handle('setup:list-installed', () => scanInstalled());

  ipcMain.handle('setup:uninstall', async (_e, dir) => {
    try {
      const target = path.resolve(String(dir || ''));
      // 录制演示时跳过人工确认弹窗，其余场景必须确认
      if (!process.env.GOEXPLORER_SETUP_DEMO_OUT) {
        const ask = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: ['取消', '卸载'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: '卸载 Go Explorer',
          message: '确定要卸载这个版本的 Go Explorer 吗？',
          detail: `${target}\n\n将删除程序文件、安装记录和桌面快捷方式，无法恢复。`,
        });
        if (ask.response !== 1) return { ok: false, canceled: true };
      }
      job = { canceled: false };
      const res = await runUninstall(target);
      return res;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('setup:launch', (_e, { exePath, dir }) => {
    try {
      if (!exePath || !fs.existsSync(exePath)) return { ok: false, error: '未找到程序' };
      const child = spawn(exePath, [], { detached: true, stdio: 'ignore', cwd: dir || path.dirname(exePath) });
      child.unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.on('win:minimize', () => win && win.minimize());
  ipcMain.on('win:close', () => app.quit());

  createWindow();

  // 演示录制模式：自动驱动界面走完「演示」→「安装」→「卸载」流程并逐帧截图
  if (process.env.GOEXPLORER_SETUP_DEMO_OUT && win) {
    const startDemo = () => setTimeout(() => {
      require('./demo').run({ win }).catch((err) => {
        console.error('[setup-demo] 启动失败:', err);
        app.exit(1);
      });
    }, 300);
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', startDemo);
    else startDemo();
  }

  // 自动化验证钩子（仅在显式设置环境变量时生效）：
  //   GOEXPLORER_SETUP_TEST="variant|dir" 直接走一遍真实下载/校验/解压流程后退出
  //   GOEXPLORER_SETUP_SHOT="<png路径>"   截取当前界面用于验收
  if (process.env.GOEXPLORER_SETUP_TEST) {
    const [variant, dir] = process.env.GOEXPLORER_SETUP_TEST.split('|');
    setTimeout(async () => {
      if (win) win.hide();
      job = { canceled: false };
      let out;
      try {
        out = await runInstall({ variant, dir, desktopShortcut: false, source: process.env.GOEXPLORER_PKG_BASE || '' });
        console.log('[setup-test] OK ' + JSON.stringify(out));
      } catch (err) {
        console.log('[setup-test] ERROR ' + err.message);
      }
      app.exit(out ? 0 : 1);
    }, 600);
  } else if (process.env.GOEXPLORER_SETUP_UNINSTALL_TEST) {
    const dir = process.env.GOEXPLORER_SETUP_UNINSTALL_TEST;
    setTimeout(async () => {
      if (win) win.hide();
      try {
        const out = await runUninstall(dir);
        console.log('[setup-uninstall-test] OK ' + JSON.stringify(out));
        app.exit(0);
      } catch (err) {
        console.log('[setup-uninstall-test] ERROR ' + err.message);
        app.exit(1);
      }
    }, 500);
  } else if (process.env.GOEXPLORER_SETUP_SHOT && win) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(process.env.GOEXPLORER_SETUP_SHOT, img.toPNG());
          console.log('[setup-shot] saved ' + process.env.GOEXPLORER_SETUP_SHOT);
        } catch (e) { console.log('[setup-shot] ERROR ' + e.message); }
        app.exit(0);
      }, 1200);
    });
  }
});

app.on('window-all-closed', () => app.quit());
