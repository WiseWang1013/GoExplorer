/**
 * 构建统一安装向导（portable EXE）并复制到 dist-packages/
 * 所有缓存都在项目目录内（build-cache/），不写 C 盘。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const INST = path.join(ROOT, 'installer');
const CACHE = path.join(ROOT, 'build-cache');

function cp(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function main() {
  // 1. 准备安装器内嵌资源
  const manifestSrc = path.join(ROOT, 'dist-packages', 'manifest.json');
  if (!fs.existsSync(manifestSrc)) throw new Error('缺少 dist-packages/manifest.json，请先运行 npm run build:variants');
  cp(manifestSrc, path.join(INST, 'manifest.json'));
  cp(path.join(ROOT, 'assets', 'app.ico'), path.join(INST, 'icon.ico'));
  cp(path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'), path.join(INST, 'vendor', '7za.exe'));

  // 2. electron-builder 打包 portable exe（使用项目内缓存）
  const env = { ...process.env };
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete env[k];
  env.ELECTRON_CACHE = path.join(CACHE, 'electron-cache');
  env.ELECTRON_BUILDER_CACHE = path.join(CACHE, 'eb-cache');
  env.TEMP = path.join(CACHE, 'tmp');
  env.TMP = path.join(CACHE, 'tmp');
  fs.mkdirSync(env.TEMP, { recursive: true });

  const cli = path.join(ROOT, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
  const r = spawnSync(process.execPath, [cli, '--win', 'portable', '--x64'], { cwd: INST, env, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('electron-builder 失败');

  // 3. 复制安装包到发布目录
  const pkg = require(path.join(INST, 'package.json'));
  const exeName = `GoExplorer-Setup-${pkg.version}.exe`;
  cp(path.join(INST, 'dist', exeName), path.join(ROOT, 'dist-packages', exeName));
  console.log(`\n✓ ${exeName} → dist-packages/`);
}

try { main(); } catch (e) { console.error('[build-setup]', e.message); process.exit(1); }
