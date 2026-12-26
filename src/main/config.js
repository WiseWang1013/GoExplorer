/**
 * 应用配置持久化（存放于 Electron userData/config.json）
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { DEFAULT_ENGINE_ID } = require('../shared/search-engines');
const { DEFAULT_SHORTCUTS } = require('../shared/newtab-template');

const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');

const DEFAULTS = {
  defaultSearchEngine: DEFAULT_ENGINE_ID, // 默认搜索引擎
  homepage: 'about:newtab',               // 主页（默认打开内嵌新标签页）
  downloadDir: path.join(app.getPath('userData'), 'downloads'), // 下载目录
  connections: 8,                          // 单任务下载连接数
  autoOpenTypes: [],                       // 下载完成后自动打开的文件类型（如 [".pdf"]）
  defaultEngine: 'chromium',               // 渲染引擎（仅内嵌 Chromium）
  theme: 'light',                          // 界面主题: light / dark / system
  language: 'zh-CN',                       // 界面语言: zh-CN / en-US
  shortcuts: DEFAULT_SHORTCUTS,            // 新标签页自定义快捷方式
};

let cache = null;

function loadConfig() {
  if (cache) return cache;
  let needWrite = false;
  try {
    const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    cache = { ...DEFAULTS, ...data };
    // 迁移旧版本配置：早期默认主页是必应，现统一改为内嵌新标签页
    if (cache.homepage === 'https://www.bing.com') {
      cache.homepage = DEFAULTS.homepage;
      needWrite = true;
    }
  } catch (_) {
    cache = { ...DEFAULTS };
    needWrite = true;
  }
  if (needWrite) {
    try {
      fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(cache, null, 2), 'utf8');
    } catch (e) {
      console.warn('[配置] 写入默认配置失败:', e.message);
    }
  }
  return cache;
}

function getConfig() {
  return { ...loadConfig() };
}

function saveConfig(patch) {
  cache = { ...loadConfig(), ...patch };
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cache, null, 2), 'utf8');
  } catch (e) {
    console.warn('[配置] 保存配置失败:', e.message);
  }
  return { ...cache };
}

module.exports = { loadConfig, getConfig, saveConfig, CONFIG_FILE };
