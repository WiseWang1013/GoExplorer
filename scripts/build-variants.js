/**
 * Chromium 三变体构建脚本
 *
 * 产出（dist-packages/）：
 *   GoExplorer-<version>-win-x64-chromium.zip    标准版 x64（Electron 45 / Win10-11 64 位）
 *   GoExplorer-<version>-win-x86-chromium.zip    轻量版 x86（Electron 22 ia32 / Win7-11 32 位）
 *   GoExplorer-<version>-win7x64-chromium.zip    兼容版 x64（Electron 22 x64 / Win7-8.1 64 位）
 *   manifest.json （供安装向导 / 自动更新使用）
 *
 * 所有内核均为 Chromium（Electron 内嵌 Blink），不再构建 Firefox / WebView2。
 * 缓存/临时文件全部放项目目录内（build-cache），构建完自动清理 build-out 与临时文件，不占多余空间。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const CACHE = path.join(ROOT, 'build-cache');
const OUT = path.join(ROOT, 'build-out');
const DIST = path.join(ROOT, 'dist-packages');
const Z7 = path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe');

const KERNEL_NAME = { chromium: 'Blink (Chromium)' };

// 三种类型：标准版 x64 / 轻量版 x86 / 兼容版 x64（老系统 Win7–8.1）
const VARIANTS = [
  { id: 'win-x64-chromium', platform: 'win-x64', kernel: 'chromium', electron: '45.8.2', arch: 'x64', edition: 'standard' },
  { id: 'win-x86-chromium', platform: 'win-x86', kernel: 'chromium', electron: '22.3.27', arch: 'ia32', edition: 'lite', go: 'bin/goexplorer-download-x86.exe' },
  { id: 'win7x64-chromium', platform: 'win7x64', kernel: 'chromium', electron: '22.3.27', arch: 'x64', edition: 'compat' },
];

function loadEnv() {
  const proxyKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy'];
  const env = { ...process.env };
  for (const k of proxyKeys) delete env[k]; // 构建期直连更快更稳
  env.ELECTRON_CACHE = path.join(CACHE, 'electron-cache');
  env.ELECTRON_BUILDER_CACHE = path.join(CACHE, 'eb-cache');
  // electron-builder 的辅助二进制（winCodeSign 等）走国内镜像，避免直连 GitHub 失败
  env.ELECTRON_BUILDER_BINARIES_MIRROR = process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/';
  env.TEMP = path.join(CACHE, 'tmp');
  env.TMP = path.join(CACHE, 'tmp');
  return env;
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`命令失败 (${r.status}): ${cmd} ${args.join(' ')}`);
}

/** 直接删除旧产物目录（不保留 stale 副本，避免磁盘被历次构建撑爆） */
function cleanDir(dir) {
  if (!fs.existsSync(dir)) return;
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (_) {
    try { spawnSync('cmd.exe', ['/c', 'rd', '/s', '/q', dir.replace(/\//g, '\\')], { windowsHide: true }); } catch (_) {}
  }
}

async function zipDir(srcDir, zipPath) {
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  run(Z7, ['a', '-tzip', '-mx=5', zipPath, '*'], { cwd: srcDir });
}

function writeVariantJson(v) {
  const dir = path.join(ROOT, 'build', 'variants', v.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'variant.json'), JSON.stringify({
    kernel: v.kernel,
    flavor: v.kernel,
    engineName: KERNEL_NAME[v.kernel],
    arch: v.arch || 'x64',
    platform: v.platform,
    edition: v.edition,
    version: VERSION,
  }, null, 2) + '\n');
  return dir;
}

async function buildElectronVariant(v) {
  const { build, Platform, Arch } = require('electron-builder');
  const vdir = writeVariantJson(v);
  const outDir = path.join(OUT, v.id);
  cleanDir(outDir);
  const extraResources = [
    { from: path.join(vdir, 'variant.json'), to: 'variant.json' },
    { from: path.join(ROOT, v.go || 'bin/goexplorer-download.exe'), to: 'bin/goexplorer-download.exe' },
    // 自动更新解压组件（按架构选 7za，保证 32 位系统也能用）
    { from: path.join(ROOT, 'node_modules', '7zip-bin', 'win', v.arch === 'ia32' ? 'ia32' : 'x64', '7za.exe'), to: '7za.exe' },
  ];

  const config = {
    appId: 'com.goexplorer.app',
    productName: 'Go Explorer',
    asar: true,
    npmRebuild: false,
    compression: 'normal',
    directories: { output: outDir, buildResources: path.join(ROOT, 'assets') },
    files: ['src/**/*', 'assets/**/*'],
    extraResources,
    electronVersion: v.electron,
    electronDownload: { mirror: 'https://npmmirror.com/mirrors/electron/' },
    win: { icon: path.join(ROOT, 'assets', 'app.ico'), target: [{ target: 'dir', arch: [v.arch] }] },
  };
  console.log(`\n===== 构建 ${v.id}（Electron ${v.electron} / ${v.arch} / Chromium 内核 / ${v.edition}）=====`);
  await build({
    targets: Platform.WINDOWS.createTarget('dir', v.arch === 'ia32' ? Arch.ia32 : Arch.x64),
    config,
    publish: 'never',
  });
  const unpacked = path.join(outDir, v.arch === 'ia32' ? 'win-ia32-unpacked' : 'win-unpacked');
  if (!fs.existsSync(unpacked)) throw new Error('未找到解包目录: ' + unpacked);
  const zipName = `GoExplorer-${VERSION}-${v.id}.zip`;
  await zipDir(unpacked, path.join(DIST, zipName));
  return zipName;
}

async function main() {
  const only = process.argv.slice(2);
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(DIST, { recursive: true });
  fs.mkdirSync(path.join(CACHE, 'tmp'), { recursive: true });
  process.env = { ...loadEnv() };

  const targets = only.length ? VARIANTS.filter((v) => only.includes(v.id)) : VARIANTS;
  const manifestFile = path.join(CACHE, 'manifest-partial.json');
  const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : { version: VERSION, packages: {} };
  // 只保留当前仍存在的变体（旧条目自动剔除）
  const validIds = new Set(VARIANTS.map((v) => v.id));
  manifest.packages = manifest.packages || {};
  for (const k of Object.keys(manifest.packages)) if (!validIds.has(k)) delete manifest.packages[k];

  for (const v of targets) {
    const zipName = await buildElectronVariant(v);
    const zipPath = path.join(DIST, zipName);
    const size = fs.statSync(zipPath).size;
    manifest.packages[v.id] = {
      file: zipName,
      size,
      sha256: await sha256(zipPath),
      platform: v.platform,
      kernel: v.kernel,
      engineName: KERNEL_NAME[v.kernel],
      edition: v.edition,
    };
    manifest.version = VERSION;
    fs.writeFileSync(path.join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`  ✓ ${zipName}  ${(size / 1048576).toFixed(1)} MB`);
    // 默认构建完即删中间目录（保留 x64 的 build-out 可用 GOEXPLORER_KEEP_OUT=1 关闭）
    if (!process.env.GOEXPLORER_KEEP_OUT) cleanDir(path.join(OUT, v.id));
  }
  // 清掉 dist-packages 里不再属于当前清单的旧包
  const keepFiles = new Set(Object.values(manifest.packages).map((p) => p.file));
  for (const f of fs.readdirSync(DIST)) {
    if (/\.zip$/i.test(f) && !keepFiles.has(f)) {
      try { fs.unlinkSync(path.join(DIST, f)); console.log('  - 清理旧包 ' + f); } catch (_) {}
    }
  }
  console.log('\n全部完成。manifest.json 已更新。');
}

main().catch((err) => {
  console.error('\n[构建失败]', err.message || err);
  process.exit(1);
});
