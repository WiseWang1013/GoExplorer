/**
 * 构建原生安装向导（.NET 4.0 WinForms，Windows XP – 11 通用，~0.9MB）
 * 并生成：
 *   1) 联网版：GoExplorer-Setup-<version>.exe              —— 在线按所选下载源下载安装包
 *   2) 离线版：GoExplorer-Setup-<version>-Offline-<tag>.exe —— 在向导尾部内嵌对应 zip，全程无需联网
 *
 * 离线包格式（见 installer/native/Core.cs · EmbeddedPayload）：
 *   [向导 exe 本体][zip 原始字节][Footer 80 字节]
 *   Footer = 64 字节 variant(ASCII, \0 填充) + 8 字节 int64LE zip 长度 + 8 字节 magic "GOEXOFF1"
 *
 * 用法：node scripts/build-setup.js [--online-only] [--offline-only] [--variants=win-x64-chromium,...]
 * 所有缓存都在项目目录内，不写系统盘。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const NATIVE = path.join(ROOT, 'installer', 'native');
const DIST = path.join(ROOT, 'dist-packages');
const CACHE = path.join(ROOT, 'build-cache');

const argv = process.argv.slice(2);
const onlineOnly = argv.includes('--online-only');
const offlineOnly = argv.includes('--offline-only');
const vArg = argv.find((a) => a.startsWith('--variants='));
const onlyVariants = vArg ? vArg.split('=')[1].split(',').map((s) => s.trim()).filter(Boolean) : null;

const TAG = { 'win-x64-chromium': 'x64', 'win-x86-chromium': 'x86', 'win7x64-chromium': 'Win7x64' };

function buildNative() {
  const outDir = path.join(NATIVE, 'bin');
  const env = { ...process.env };
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete env[k];
  console.log('[setup] 编译原生安装向导（net40 WinForms）…');
  const r = spawnSync('dotnet', ['build', '-c', 'Release', '-o', outDir, '--nologo', '-v', 'q'], { cwd: NATIVE, env, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('dotnet build 失败');
  const exe = path.join(outDir, 'GoExplorerSetup.exe');
  if (!fs.existsSync(exe)) throw new Error('未找到编译产物 ' + exe);
  return exe;
}

/** 生成离线版 exe：base exe + zip + 80 字节 footer */
function packOffline(baseExe, zipPath, variant, dest) {
  const zipSize = fs.statSync(zipPath).size;
  const footer = Buffer.alloc(80);
  footer.write(variant, 0, 64, 'ascii');
  footer.writeBigInt64LE(BigInt(zipSize), 64);
  footer.write('GOEXOFF1', 72, 'ascii');

  const outFd = fs.openSync(dest, 'w');
  try {
    // 1) 向导本体（<1MB，直接读入）
    fs.writeSync(outFd, fs.readFileSync(baseExe));
    // 2) 原始 zip 字节（流式拷贝，低内存）
    const inFd = fs.openSync(zipPath, 'r');
    try {
      const buf = Buffer.alloc(4 * 1024 * 1024);
      let left = zipSize, pos = 0;
      while (left > 0) {
        const n = fs.readSync(inFd, buf, 0, Math.min(buf.length, left), pos);
        if (n <= 0) break;
        fs.writeSync(outFd, buf, 0, n);
        pos += n; left -= n;
      }
      if (left !== 0) throw new Error('读取安装包失败 ' + zipPath);
    } finally { fs.closeSync(inFd); }
    // 3) footer
    fs.writeSync(outFd, footer);
  } finally { fs.closeSync(outFd); }

  const expect = fs.statSync(baseExe).size + zipSize + 80;
  const actual = fs.statSync(dest).size;
  if (actual !== expect) throw new Error(`离线包大小异常：${actual} ≠ ${expect}`);
}

function main() {
  const manifestPath = path.join(DIST, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('缺少 dist-packages/manifest.json，请先运行 npm run build:variants');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const version = manifest.version;

  const built = buildNative();
  const baseExe = path.join(DIST, `GoExplorer-Setup-${version}.exe`);
  fs.mkdirSync(DIST, { recursive: true });
  fs.copyFileSync(built, baseExe);
  console.log(`\n✓ 联网版 ${path.basename(baseExe)} (${(fs.statSync(baseExe).size / 1048576).toFixed(2)} MB) → dist-packages/`);

  if (onlineOnly) return;

  for (const [id, pkg] of Object.entries(manifest.packages)) {
    if (onlyVariants && !onlyVariants.includes(id)) continue;
    const tag = TAG[id] || pkg.edition || id;
    const zipPath = path.join(DIST, pkg.file);
    if (!fs.existsSync(zipPath)) throw new Error(`缺少安装包 ${pkg.file}，请先运行 npm run build:variants`);
    const zipSize = fs.statSync(zipPath).size;
    if (pkg.size && pkg.size !== zipSize) throw new Error(`${pkg.file} 大小与 manifest 不一致（${zipSize} ≠ ${pkg.size}）`);
    const dest = path.join(DIST, `GoExplorer-Setup-${version}-Offline-${tag}.exe`);
    console.log(`[setup] 生成离线版 ${path.basename(dest)}（内置 ${pkg.file}，${(zipSize / 1048576).toFixed(1)} MB）…`);
    packOffline(baseExe, zipPath, id, dest);
    console.log(`✓ 离线版 ${path.basename(dest)} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB，变体 ${tag}) → dist-packages/`);
  }
}

try { main(); } catch (e) { console.error('[build-setup]', e.message || e); process.exit(1); }
