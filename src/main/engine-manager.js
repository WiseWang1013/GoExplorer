/**
 * 渲染引擎管理
 *
 * 现实约束：Blink(Chromium) 与 Gecko(Firefox) 是两套独立进程模型，
 * 无法在同一个 Electron 窗口内同时内嵌。因此：
 *   - chromium：Electron 内嵌渲染（Blink）
 *   - firefox ：优先使用安装包内置的 Firefox 便携运行时（Gecko），
 *               不依赖用户电脑已安装的浏览器；未内置时回退到系统 Firefox
 *   - 其他外部引擎：检测系统已安装浏览器，提供"用其他引擎打开当前页面"
 *
 * 架构上预留 register() 接口，未来可接入 CEF / GeckoView 等内嵌适配器。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
let app = null;
try { ({ app } = require('electron')); } catch (_) { /* 测试环境 */ }

const LA = path.join(os.homedir(), 'AppData', 'Local');
const PF = 'C:\\Program Files';
const PF86 = 'C:\\Program Files (x86)';

function bundledFirefoxPath() {
  const candidates = [];
  if (process.env.GOEXPLORER_FIREFOX_EXE) candidates.push(process.env.GOEXPLORER_FIREFOX_EXE);
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'runtime', 'firefox', 'firefox.exe'));
  candidates.push(path.join(__dirname, '..', '..', 'runtime', 'firefox', 'firefox.exe'));
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// 候选外部引擎：检测安装路径后标记为可用
const EXTERNAL_CANDIDATES = [
  {
    id: 'firefox', name: 'Firefox', kernel: 'Gecko',
    desc: 'Mozilla Gecko 内核',
    paths: [
      path.join(PF, 'Mozilla Firefox', 'firefox.exe'),
      path.join(PF86, 'Mozilla Firefox', 'firefox.exe'),
      path.join(LA, 'Mozilla Firefox', 'firefox.exe'),
    ],
  },
  {
    id: 'chrome', name: 'Chrome', kernel: 'Blink',
    desc: 'Google Chromium 内核',
    paths: [
      path.join(PF, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(PF86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(LA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ],
  },
  {
    id: 'edge', name: 'Edge', kernel: 'Blink',
    desc: 'Microsoft Edge（Chromium）',
    paths: [
      path.join(PF86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(PF, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ],
  },
  {
    id: 'brave', name: 'Brave', kernel: 'Blink',
    desc: 'Brave（Chromium）',
    paths: [
      path.join(PF, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(LA, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ],
  },
  {
    id: 'vivaldi', name: 'Vivaldi', kernel: 'Blink',
    desc: 'Vivaldi（Chromium）',
    paths: [
      path.join(PF, 'Vivaldi', 'Application', 'vivaldi.exe'),
      path.join(LA, 'Vivaldi', 'Application', 'vivaldi.exe'),
    ],
  },
  {
    id: 'opera', name: 'Opera', kernel: 'Blink',
    desc: 'Opera（Chromium）',
    paths: [
      path.join(PF, 'Opera', 'opera.exe'),
      path.join(LA, 'Programs', 'Opera', 'opera.exe'),
    ],
  },
  {
    id: 'webkit', name: 'WebKit 兼容层', kernel: 'WebKit',
    desc: '若系统存在 QtWebKit / Safari 可通过自定义路径接入',
    paths: [], // 由用户在设置里补充
  },
];

class EngineManager {
  constructor() {
    this.engines = new Map();
    // 内嵌 Chromium（Electron / Blink）
    this.engines.set('chromium', {
      id: 'chromium', name: 'Chromium', kernel: 'Blink',
      type: 'embedded', available: true, exe: null,
      desc: '内嵌引擎 · Electron 提供',
    });
    this._detectExternal();
  }

  _detectExternal() {
    for (const c of EXTERNAL_CANDIDATES) {
      let exe = c.paths.find((p) => p && fs.existsSync(p)) || null;
      let bundled = false;
      // Firefox 版安装包内置 Gecko 运行时，优先于系统安装的 Firefox
      if (c.id === 'firefox') {
        const bf = bundledFirefoxPath();
        if (bf) { exe = bf; bundled = true; }
      }
      this.engines.set(c.id, {
        id: c.id, name: bundled ? 'Firefox（内置）' : c.name, kernel: c.kernel,
        type: 'external', available: !!exe, exe, bundled,
        desc: bundled ? '内置 Gecko 内核 · 随安装包提供，不依赖系统浏览器' : c.desc,
      });
    }
  }

  /** 注册自定义引擎（预留扩展点，例如未来的内嵌 Gecko 适配器） */
  register(engine) {
    if (!engine || !engine.id) throw new Error('引擎缺少 id');
    this.engines.set(engine.id, engine);
  }

  list() {
    return Array.from(this.engines.values()).map((e) => ({ ...e }));
  }

  get(id) {
    return this.engines.get(id) || null;
  }

  /** Firefox 使用独立 profile，避免污染用户自己的 Firefox 配置 */
  _firefoxProfileDir() {
    const base = app && app.getPath ? app.getPath('userData') : path.join(os.tmpdir(), 'goexplorer');
    const dir = path.join(base, 'firefox-profile');
    try {
      fs.mkdirSync(dir, { recursive: true });
      const prefs = path.join(dir, 'user.js');
      if (!fs.existsSync(prefs)) {
        const lang = String(process.env.GOEXPLORER_LANG || '').startsWith('en') ? 'en-US' : 'zh-CN';
        fs.writeFileSync(prefs, [
          'user_pref("browser.shell.checkDefaultBrowser", false);',
          'user_pref("browser.aboutwelcome.enabled", false);',
          'user_pref("browser.startup.homepage_override.mstone", "ignore");',
          'user_pref("browser.startup.page", 0);',
          'user_pref("browser.tabs.warnOnClose", false);',
          'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
          'user_pref("toolkit.telemetry.enabled", false);',
          `user_pref("intl.locale.requested", "${lang}");`,
          'user_pref("browser.download.useDownloadDir", true);',
        ].join('\n') + '\n', 'utf8');
      }
      return dir;
    } catch (e) {
      console.warn('[引擎] 准备 Firefox 配置目录失败:', e.message);
      return null;
    }
  }

  /** 用外部引擎打开 URL；返回是否成功发起 */
  openExternal(url, engineId) {
    const engine = this.get(engineId);
    if (!engine || engine.type !== 'external' || !engine.available) return false;
    try {
      let args = [url];
      if (engine.id === 'firefox') {
        const profile = this._firefoxProfileDir();
        args = profile ? ['-profile', profile, '-new-window', url] : ['-new-window', url];
      }
      const child = spawn(engine.exe, args, {
        detached: true,
        stdio: 'ignore',
        cwd: path.dirname(engine.exe),
      });
      child.unref();
      return true;
    } catch (e) {
      console.warn('[引擎] 启动外部引擎失败:', e.message);
      return false;
    }
  }
}

module.exports = { EngineManager };
