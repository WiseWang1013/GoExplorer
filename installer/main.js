/**
 * Go Explorer 统一安装向导 — 主进程
 *
 * 流程：用户选择 平台(x64 / x86 / Win7-x64) + 内核(Chromium / Firefox / WebView2)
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

let MANIFEST = { version: '', packages: {} };
try { MANIFEST = require('./manifest.json'); } catch (_) { /* 空清单 */ }
const { SOURCES } = require('./sources');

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

async function downloadToFile(url, filePath, onProgress, isCanceled) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const hash = crypto.createHash('sha256');
  const f = fs.createWriteStream(filePath);
  let got = 0;
  const start = Date.now();
  let last = 0;
  try {
    for await (const chunk of res.body) {
      if (isCanceled && isCanceled()) throw new Error('CANCELED');
      f.write(chunk);
      hash.update(chunk);
      got += chunk.length;
      const now = Date.now();
      if (now - last >= 120) {
        last = now;
        onProgress({ got, total, speed: got / Math.max(0.001, (now - start) / 1000) });
      }
    }
  } finally {
    await new Promise((resolve) => f.end(resolve));
  }
  onProgress({ got, total: total || got, speed: got / Math.max(0.001, (Date.now() - start) / 1000) });
  return { sha256: hash.digest('hex'), size: got };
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

async function runInstall({ variant, dir, desktopShortcut, source }) {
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
  if (process.env.GOEXPLORER_PKG_BASE) bases.push(process.env.GOEXPLORER_PKG_BASE.replace(/\/+$/, ''));
  for (const s of SOURCES) if (!bases.includes(s)) bases.push(s);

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
      const url = `${base}/${encodeURIComponent(pkg.file)}`;
      try {
        sendProgress({ phase: 'connecting', url });
        const partPath = zipPath + '.part';
        const res = await downloadToFile(url, partPath, (p) => {
          sendProgress({ phase: 'download', ...p, url });
        }, () => job && job.canceled);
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
        lastErr = err;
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

  let shortcutPath = null;
  if (desktopShortcut) {
    try {
      const labelParts = [];
      if (variant.includes('firefox')) labelParts.push('Firefox');
      else if (variant.includes('webview2')) labelParts.push('WebView2');
      if (variant.startsWith('win7x64')) labelParts.push('Win7');
      else if (variant.includes('x86')) labelParts.push('x86');
      else labelParts.push('x64');
      const name = `Go Explorer (${labelParts.join(' · ')}).lnk`;
      shortcutPath = path.join(app.getPath('desktop'), name);
      shell.writeShortcutLink(shortcutPath, 'create', {
        target: exePath,
        cwd: installDir,
        icon: exePath,
        iconIndex: 0,
        description: 'Go Explorer',
      });
    } catch (e) {
      shortcutPath = null;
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
      installedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(installDir, '.goexplorer-install.json'), JSON.stringify(record, null, 2), 'utf8');
    writeUninstaller(record);
    registerUninstall(record);
    rememberInstall(installDir);
  } catch (_) { /* 卸载入口写入失败不影响安装 */ }

  sendProgress({ phase: 'done', percent: 100 });
  return { ok: true, exePath, dir: installDir, shortcutPath };
}

function variantLabel(variant) {
  const k = variant.includes('firefox') ? 'Firefox' : variant.includes('webview2') ? 'WebView2' : 'Chromium';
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
    // 结束该目录下的所有进程：含 Go Explorer.exe、内置 Firefox 子进程、以及
    // 命令行引用了该目录的 WebView2(msedgewebview2.exe) 子进程（排除本 PowerShell 自身）
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (($_.ExecutablePath -like '${q(target)}*') -or ($_.CommandLine -like '*${q(target)}*')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ], { windowsHide: true, timeout: 12000 });
  } catch (_) { /* ignore */ }

  if (rec.shortcutPath) {
    try { if (fs.existsSync(rec.shortcutPath)) fs.unlinkSync(rec.shortcutPath); } catch (_) { /* ignore */ }
  }
  try { spawnSync('reg', ['delete', regKey(rec.variant || path.basename(target)), '/f'], { windowsHide: true }); } catch (_) { /* ignore */ }

  // 等待 WebView2 / Firefox 等子进程完全退出释放文件锁，重试删除目录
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
    defaultRoot: defaultInstallRoot(),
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
