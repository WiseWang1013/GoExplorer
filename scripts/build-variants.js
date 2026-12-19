/**
 * 多架构 / 多内核变体构建脚本
 *
 * 产出（dist-packages/）：
 *   GoExplorer-<version>-win-x64-chromium.zip
 *   GoExplorer-<version>-win-x64-firefox.zip
 *   GoExplorer-<version>-win-x64-webview2.zip
 *   GoExplorer-<version>-win-x86-chromium.zip
 *   GoExplorer-<version>-win-x86-firefox.zip
 *   GoExplorer-<version>-win-x86-webview2.zip
 *   GoExplorer-<version>-win7x64-chromium.zip
 *   GoExplorer-<version>-win7x64-firefox.zip
 *   manifest.json （供统一安装向导在线下载）
 *
 * 所有缓存/临时文件都放项目目录内（build-cache / build-out / dist-packages），不写 C 盘。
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

const KERNEL_NAME = {
  chromium: 'Blink (Chromium)',
  firefox: 'Gecko (Firefox)',
  webview2: 'Edge WebView2',
};

const VARIANTS = [
  { id: 'win-x64-chromium', platform: 'win-x64', kernel: 'chromium', electron: '45.8.2', arch: 'x64' },
  { id: 'win-x64-firefox', platform: 'win-x64', kernel: 'firefox', electron: '45.8.2', arch: 'x64', firefox: 'runtime/firefox-x64' },
  { id: 'win-x64-webview2', platform: 'win-x64', kernel: 'webview2', native: 'webview2' },
  { id: 'win-x86-chromium', platform: 'win-x86', kernel: 'chromium', electron: '22.3.27', arch: 'ia32', go: 'bin/goexplorer-download-x86.exe' },
  { id: 'win-x86-firefox', platform: 'win-x86', kernel: 'firefox', electron: '22.3.27', arch: 'ia32', go: 'bin/goexplorer-download-x86.exe', firefox: 'runtime/firefox-x86' },
  { id: 'win-x86-webview2', platform: 'win-x86', kernel: 'webview2', native: 'webview2' },
  { id: 'win7x64-chromium', platform: 'win7x64', kernel: 'chromium', electron: '22.3.27', arch: 'x64' },
  { id: 'win7x64-firefox', platform: 'win7x64', kernel: 'firefox', electron: '22.3.27', arch: 'x64', firefox: 'runtime/firefox-esr115-x64' },
];

function loadEnv() {
  const proxyKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy'];
  const env = { ...process.env };
  for (const k of proxyKeys) delete env[k]; // 构建期直连更快更稳
  env.ELECTRON_CACHE = path.join(CACHE, 'electron-cache');
  env.ELECTRON_BUILDER_CACHE = path.join(CACHE, 'eb-cache');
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
    arch: v.arch || (v.native === 'webview2' ? (v.id.includes('x86') ? 'ia32' : 'x64') : 'x64'),
    platform: v.platform,
    version: VERSION,
  }, null, 2) + '\n');
  return dir;
}

async function buildElectronVariant(v) {
  const { build, Platform, Arch } = require('electron-builder');
  const vdir = writeVariantJson(v);
  const outDir = path.join(OUT, v.id);
  fs.rmSync(outDir, { recursive: true, force: true });
  const extraResources = [
    { from: path.join(vdir, 'variant.json'), to: 'variant.json' },
    { from: path.join(ROOT, v.go || 'bin/goexplorer-download.exe'), to: 'bin/goexplorer-download.exe' },
  ];
  if (v.firefox) extraResources.push({ from: path.join(ROOT, v.firefox), to: 'runtime/firefox' });

  const config = {
    appId: 'com.goexplorer.app',
    productName: 'Go Explorer',
    asar: true,
    npmRebuild: false,
    compression: 'normal',
    directories: { output: outDir, buildResources: path.join(ROOT, 'assets') },
    files: ['src/**/*', 'assets/**/*', '!src/webview2/**'],
    extraResources,
    electronVersion: v.electron,
    electronDownload: { mirror: 'https://npmmirror.com/mirrors/electron/' },
    win: { icon: path.join(ROOT, 'assets', 'app.ico'), target: [{ target: 'dir', arch: [v.arch] }] },
  };
  console.log(`\n===== 构建 ${v.id}（Electron ${v.electron} / ${v.arch} / ${v.kernel}）=====`);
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

async function buildWebview2Variant(v) {
  const plat = v.id.includes('x86') ? 'x86' : 'x64';
  const projDir = path.join(ROOT, 'src', 'webview2', 'GoExplorer.WebView2');
  console.log(`\n===== 构建 ${v.id}（.NET WinForms + WebView2 / ${plat}）=====`);
  run('dotnet', ['build', '-c', 'Release', `-p:Platform=${plat}`, '--nologo'], {
    cwd: projDir,
    env: loadEnv(),
  });
  const binDir = path.join(projDir, 'bin', plat, 'Release', 'net48');
  const stage = path.join(OUT, v.id, 'app');
  fs.rmSync(path.join(OUT, v.id), { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const keep = ['Go Explorer.exe', 'Go Explorer.exe.config', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll'];
  for (const f of keep) {
    const src = path.join(binDir, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(stage, f));
    else console.log('  [跳过缺失]', f);
  }
  const zipName = `GoExplorer-${VERSION}-${v.id}.zip`;
  await zipDir(stage, path.join(DIST, zipName));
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

  for (const v of targets) {
    let zipName;
    if (v.native === 'webview2') zipName = await buildWebview2Variant(v);
    else zipName = await buildElectronVariant(v);
    const zipPath = path.join(DIST, zipName);
    const size = fs.statSync(zipPath).size;
    manifest.packages[v.id] = {
      file: zipName,
      size,
      sha256: await sha256(zipPath),
      platform: v.platform,
      kernel: v.kernel,
      engineName: KERNEL_NAME[v.kernel],
    };
    manifest.version = VERSION;
    fs.writeFileSync(path.join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`  ✓ ${zipName}  ${(size / 1048576).toFixed(1)} MB`);
  }
  console.log('\n全部完成。manifest.json 已更新。');
}

main().catch((err) => {
  console.error('\n[构建失败]', err.message || err);
  process.exit(1);
});
