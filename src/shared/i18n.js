/**
 * 界面多语言字典
 * 语言包：zh-CN（简体中文）/ en-US（English）
 * 用法：t('settings.title') 获取当前语言文案
 */
const LOCALES = {
  'zh-CN': {
    'app.name': 'Go Explorer',
    '通用.最小化': '最小化',
    '通用.最大化': '最大化',
    '通用.关闭': '关闭',
    'tab.new': '新标签页',
    'tab.close': '关闭标签页',
    'nav.back': '后退',
    'nav.forward': '前进',
    'nav.reload': '刷新',
    'nav.stop': '停止加载',
    'nav.home': '主页',
    'nav.searchOrUrl': '搜索或输入网址',
    'btn.download': '下载',
    'btn.settings': '设置',

    'download.title': '下载',
    'download.empty': '暂无下载任务',
    'download.emptyHint': '下载将自动出现在这里',
    'download.openFolder': '打开下载文件夹',
    'download.pastePlaceholder': '粘贴下载链接，或输入网址',
    'download.paste': '粘贴',
    'download.start': '下载',
    'download.pasteHint': '打开此面板时会自动读取剪贴板中的链接',
    'toast.downloadStarted': '已开始下载',
    'toast.needUrl': '请先粘贴或输入有效的 http(s) 链接',
    'toast.pasted': '已粘贴剪贴板链接',
    'download.status.queued': '队列中',
    'download.status.downloading': '下载中',
    'download.status.paused': '已暂停',
    'download.status.completed': '已完成',
    'download.status.error': '失败',
    'download.status.canceled': '已取消',
    'download.action.pause': '暂停',
    'download.action.resume': '继续',
    'download.action.cancel': '移除',
    'download.action.open': '打开文件夹',
    'download.failed': '操作失败',
    'download.ask.title': '如何保存这张图片？',
    'download.ask.open': '打开',
    'download.ask.saveAs': '另存为…',
    'download.ask.save': '保存',
    'download.ask.cancel': '取消',
    'download.ask.hint': '打开：存到默认下载位置并打开 · 另存为：自选保存位置 · 保存：存到系统“下载”文件夹',
    'download.saveDialogTitle': '图片另存为',
    'download.ask.unknownName': '图片文件',
    'toast.downloadSaved': '已保存',

    'settings.title': '设置',
    'settings.searchPlaceholder': '搜索设置',
    'settings.general': '常规',
    'settings.search': '搜索引擎',
    'settings.download': '下载',
    'settings.appearance': '外观',
    'settings.engine': '渲染引擎',
    'settings.about': '关于',

    'settings.homepage': '启动页',
    'settings.homepageHint': '启动或点击主页按钮时打开的页面',
    'settings.homepage.newtab': '新标签页',
    'settings.homepage.custom': '自定义网址',
    'settings.defaultSearch': '默认搜索引擎',
    'settings.defaultSearchHint': '在地址栏输入关键词时使用的搜索引擎',
    'settings.language': '界面语言',
    'settings.languageHint': '更改后界面立即生效',

    'settings.downloadDir': '下载位置',
    'settings.downloadDirHint': '文件保存的默认目录',
    'settings.chooseDir': '更改位置',
    'settings.connections': '并行连接数',
    'settings.connectionsHint': '下载时的最大分块连接数，越大通常越快',
    'settings.chunkSize': '分块大小 (MB)',
    'settings.chunkSizeHint': '每个下载分块的最小体积',

    'settings.theme': '主题',
    'settings.themeHint': '选择界面的明暗风格',
    'settings.theme.light': '浅色',
    'settings.theme.dark': '深色',
    'settings.theme.system': '跟随系统',

    'settings.engineHint': 'Chromium 为内嵌内核；其他引擎将在系统中打开当前页面',
    'settings.engine.embedded': '内嵌',
    'settings.engine.available': '可用',
    'settings.engine.missing': '未安装',
    'settings.engine.openHere': '用它打开当前页',

    'settings.version': '版本',
    'settings.kernel': '内嵌内核',
    'settings.kernelTag': '内嵌',
    'settings.update': '软件更新',
    'settings.updateTitle': '自动检查更新',
    'settings.updateTag': '自动',
    'settings.updateIdle': '启动时自动检查 Gitee / GitHub 上的新版本，并自动下载当前版本对应的包完成更新',
    'settings.updateChecking': '正在检查更新…',
    'settings.updateFailed': '检查更新失败，请稍后重试',
    'settings.checkUpdate': '检查更新',
    'settings.aboutText': '简洁、快速的浏览器：每个版本自带内核、开箱即用，不依赖系统已装的浏览器。',
    'settings.reset': '恢复默认设置',
    'settings.resetConfirm': '确定恢复所有设置为默认值吗？',

    'menu.context.back': '返回',
    'menu.context.forward': '前进',
    'menu.context.reload': '重新加载',
    'menu.context.openNewTab': '在新标签页中打开链接',
    'menu.context.copyLink': '复制链接地址',
    'menu.context.saveImage': '图片另存为…',
    'menu.context.copyImageUrl': '复制图片地址',
    'menu.context.openImageNewTab': '在新标签页中打开图片',
    'menu.context.copy': '复制',
    'menu.context.searchSelection': '搜索选中文本',
    'menu.context.openWithEngine': '用其他引擎打开此页面',
    'menu.context.inspect': '检查元素',

    'error.title': '无法访问此网站',
    'error.hint': '请检查网络连接，或确认网址是否正确。',
    'error.code': '错误代码',
    'toast.openedWith': '已用 {0} 打开当前页面',
    'toast.launchFailed': '启动失败',
    'toast.saved': '设置已保存',
  },

  'en-US': {
    'app.name': 'Go Explorer',
    '通用.最小化': 'Minimize',
    '通用.最大化': 'Maximize',
    '通用.关闭': 'Close',
    'tab.new': 'New Tab',
    'tab.close': 'Close tab',
    'nav.back': 'Back',
    'nav.forward': 'Forward',
    'nav.reload': 'Reload',
    'nav.stop': 'Stop loading',
    'nav.home': 'Home',
    'nav.searchOrUrl': 'Search or enter address',
    'btn.download': 'Downloads',
    'btn.settings': 'Settings',

    'download.title': 'Downloads',
    'download.empty': 'No downloads yet',
    'download.emptyHint': 'Your downloads will appear here',
    'download.openFolder': 'Open downloads folder',
    'download.pastePlaceholder': 'Paste a download link or enter a URL',
    'download.paste': 'Paste',
    'download.start': 'Download',
    'download.pasteHint': 'Links in your clipboard are read automatically',
    'toast.downloadStarted': 'Download started',
    'toast.needUrl': 'Paste or enter a valid http(s) link first',
    'toast.pasted': 'Clipboard link pasted',
    'download.status.queued': 'Queued',
    'download.status.downloading': 'Downloading',
    'download.status.paused': 'Paused',
    'download.status.completed': 'Completed',
    'download.status.error': 'Failed',
    'download.status.canceled': 'Canceled',
    'download.action.pause': 'Pause',
    'download.action.resume': 'Resume',
    'download.action.cancel': 'Remove',
    'download.action.open': 'Open folder',
    'download.failed': 'Operation failed',
    'download.ask.title': 'How do you want to save this image?',
    'download.ask.open': 'Open',
    'download.ask.saveAs': 'Save as…',
    'download.ask.save': 'Save',
    'download.ask.cancel': 'Cancel',
    'download.ask.hint': 'Open: save to the default folder and open · Save as: choose a location · Save: save to the system Downloads folder',
    'download.saveDialogTitle': 'Save image as',
    'download.ask.unknownName': 'Image file',
    'toast.downloadSaved': 'Saved',

    'settings.title': 'Settings',
    'settings.searchPlaceholder': 'Search settings',
    'settings.general': 'General',
    'settings.search': 'Search engine',
    'settings.download': 'Downloads',
    'settings.appearance': 'Appearance',
    'settings.engine': 'Rendering engine',
    'settings.about': 'About',

    'settings.homepage': 'Startup page',
    'settings.homepageHint': 'Page to open on startup or when Home is clicked',
    'settings.homepage.newtab': 'New Tab',
    'settings.homepage.custom': 'Custom URL',
    'settings.defaultSearch': 'Default search engine',
    'settings.defaultSearchHint': 'Engine used when typing keywords in the address bar',
    'settings.language': 'Interface language',
    'settings.languageHint': 'Changes take effect immediately',

    'settings.downloadDir': 'Download location',
    'settings.downloadDirHint': 'Default folder for saved files',
    'settings.chooseDir': 'Change location',
    'settings.connections': 'Parallel connections',
    'settings.connectionsHint': 'Max chunk connections while downloading; higher is usually faster',
    'settings.chunkSize': 'Chunk size (MB)',
    'settings.chunkSizeHint': 'Minimum size of each download chunk',

    'settings.theme': 'Theme',
    'settings.themeHint': 'Choose the light or dark look of the interface',
    'settings.theme.light': 'Light',
    'settings.theme.dark': 'Dark',
    'settings.theme.system': 'Follow system',

    'settings.engineHint': 'Chromium is embedded; other engines open the current page in your system',
    'settings.engine.embedded': 'Embedded',
    'settings.engine.available': 'Installed',
    'settings.engine.missing': 'Not installed',
    'settings.engine.openHere': 'Open current page',

    'settings.version': 'Version',
    'settings.kernel': 'Embedded kernel',
    'settings.kernelTag': 'Embedded',
    'settings.update': 'Software update',
    'settings.updateTitle': 'Automatic updates',
    'settings.updateTag': 'Auto',
    'settings.updateIdle': 'Checks Gitee / GitHub for new versions on startup and automatically downloads the matching package for this edition',
    'settings.updateChecking': 'Checking for updates…',
    'settings.updateFailed': 'Update check failed, please try again later',
    'settings.checkUpdate': 'Check for updates',
    'settings.aboutText': 'A clean, fast browser: every edition ships with its own kernel and works out of the box.',
    'settings.reset': 'Reset to defaults',
    'settings.resetConfirm': 'Reset all settings to defaults?',

    'menu.context.back': 'Back',
    'menu.context.forward': 'Forward',
    'menu.context.reload': 'Reload',
    'menu.context.openNewTab': 'Open link in new tab',
    'menu.context.copyLink': 'Copy link address',
    'menu.context.saveImage': 'Save image as...',
    'menu.context.copyImageUrl': 'Copy image address',
    'menu.context.openImageNewTab': 'Open image in new tab',
    'menu.context.copy': 'Copy',
    'menu.context.searchSelection': 'Search for selected text',
    'menu.context.openWithEngine': 'Open page with another engine',
    'menu.context.inspect': 'Inspect',

    'error.title': 'This site can’t be reached',
    'error.hint': 'Check your connection and make sure the address is correct.',
    'error.code': 'Error code',
    'toast.openedWith': 'Opened current page with {0}',
    'toast.launchFailed': 'Failed to launch',
    'toast.saved': 'Settings saved',
  },
};

let currentLocale = 'zh-CN';

function setLocale(locale) {
  currentLocale = LOCALES[locale] ? locale : 'zh-CN';
}

function getLocale() {
  return currentLocale;
}

function t(key, ...args) {
  const dict = LOCALES[currentLocale] || LOCALES['zh-CN'];
  let text = dict[key] || LOCALES['zh-CN'][key] || key;
  args.forEach((a, i) => { text = text.replace(`{${i}}`, a); });
  return text;
}

function supportedLocales() {
  return [
    { id: 'zh-CN', name: '简体中文' },
    { id: 'en-US', name: 'English' },
  ];
}

function getDict() {
  return { ...(LOCALES[currentLocale] || LOCALES['zh-CN']) };
}

module.exports = { LOCALES, setLocale, getLocale, t, supportedLocales, getDict };
