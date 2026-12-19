/**
 * 搜索引擎注册表
 * 规则：预置尽量多的主流/隐私搜索引擎；明确排除 360、搜狗、2345。
 * 每个引擎用 %s 作为查询词占位符，由 buildSearchURL 统一编码替换。
 */
const SEARCH_ENGINES = [
  { id: 'bing',       name: '必应',        nameEn: 'Bing',         url: 'https://www.bing.com/search?q=%s',                    icon: 'B',  color: '#00809d' },
  { id: 'google',     name: '谷歌',        nameEn: 'Google',       url: 'https://www.google.com/search?q=%s',                  icon: 'G',  color: '#4285f4' },
  { id: 'duckduckgo', name: 'DuckDuckGo',  nameEn: 'DuckDuckGo',   url: 'https://duckduckgo.com/?q=%s',                        icon: 'D',  color: '#de5833' },
  { id: 'baidu',      name: '百度',        nameEn: 'Baidu',        url: 'https://www.baidu.com/s?wd=%s',                       icon: '百', color: '#2932e1' },
  { id: 'brave',      name: 'Brave 搜索',  nameEn: 'Brave Search', url: 'https://search.brave.com/search?q=%s',                icon: 'Br', color: '#fb542b' },
  { id: 'yandex',     name: 'Yandex',      nameEn: 'Yandex',       url: 'https://yandex.com/search/?text=%s',                  icon: 'Y',  color: '#fc3f1d' },
  { id: 'yahoo',      name: 'Yahoo',       nameEn: 'Yahoo',        url: 'https://search.yahoo.com/search?p=%s',                icon: 'Y!', color: '#6001d2' },
  { id: 'ecosia',     name: 'Ecosia',      nameEn: 'Ecosia',       url: 'https://www.ecosia.org/search?q=%s',                  icon: 'E',  color: '#0f9d58' },
  { id: 'startpage',  name: 'Startpage',   nameEn: 'Startpage',    url: 'https://www.startpage.com/sp/search?query=%s',        icon: 'S',  color: '#3288d4' },
  { id: 'qwant',      name: 'Qwant',       nameEn: 'Qwant',        url: 'https://www.qwant.com/?q=%s',                         icon: 'Q',  color: '#1c62b9' },
  { id: 'mojeek',     name: 'Mojeek',      nameEn: 'Mojeek',       url: 'https://www.mojeek.com/search?q=%s',                  icon: 'M',  color: '#2c8872' },
  { id: 'searx',      name: 'SearXNG',     nameEn: 'SearXNG',      url: 'https://searx.be/search?q=%s',                       icon: 'SX', color: '#6366f1' },
  { id: 'wikipedia',  name: '维基百科',    nameEn: 'Wikipedia',    url: 'https://zh.wikipedia.org/w/index.php?search=%s',      icon: 'W',  color: '#4a4a4a' },
  { id: 'bing-cn',    name: '必应中国',    nameEn: 'Bing China',   url: 'https://cn.bing.com/search?q=%s',                     icon: 'B',  color: '#0f7fa6' },
];

const DEFAULT_ENGINE_ID = 'bing';

function getEngine(id) {
  return SEARCH_ENGINES.find((e) => e.id === id) || SEARCH_ENGINES[0];
}

/** 把用户输入编码后填入引擎 URL；若输入已是网址则原样返回 */
function buildSearchURL(input, engineId) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return '';
  // 已经是完整网址
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])/i.test(trimmed)) return 'http://' + trimmed;
  // 看起来像域名（含点且无空格）
  if (/^[^\s]+\.[^\s]+$/.test(trimmed)) return 'https://' + trimmed;
  const engine = getEngine(engineId);
  return engine.url.replace('%s', encodeURIComponent(trimmed));
}

module.exports = { SEARCH_ENGINES, DEFAULT_ENGINE_ID, getEngine, buildSearchURL };
