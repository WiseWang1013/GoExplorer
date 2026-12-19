/**
 * 启动脚本：确保 Go 下载服务已编译，然后启动 Electron
 */
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const goExe = path.join(root, 'bin', 'goexplorer-download.exe');
// 开发/运行统一使用通用 electron.exe（稳定），自定义图标通过 BrowserWindow.icon 设置。
// 注意：不要用 rcedit 改 electron.exe 的图标——会破坏其资源布局导致 ICU 报错无法启动。
// 真正带图标的独立 exe 请用 electron-builder 打包（见 README）。
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');

if (!fs.existsSync(goExe)) {
  console.log('[启动] 首次运行，正在编译 Go 下载服务…');
  fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
  execSync('go build -ldflags="-s -w" -o bin/goexplorer-download.exe ./download-service', {
    cwd: root, stdio: 'inherit', shell: true,
  });
}
if (!fs.existsSync(electronExe)) {
  console.error('[启动] 未找到 Electron，请先运行 npm install');
  process.exit(1);
}

// 清除可能导致 Electron 退化为纯 Node 模式的环境变量（某些 IDE/Agent 环境会注入）
const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;
delete cleanEnv.NODE_OPTIONS;

const child = spawn(electronExe, [root], {
  cwd: root, stdio: 'inherit', windowsHide: false, env: cleanEnv,
});
child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (err) => {
  console.error('[启动] Electron 启动失败:', err.message);
  process.exit(1);
});
