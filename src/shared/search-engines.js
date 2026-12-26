/**
 * 搜索引擎注册表
 * 规则：预置尽量多的主流/隐私搜索引擎；明确排除 360、搜狗、2345。
 * 每个引擎用 %s 作为查询词占位符，由 buildSearchURL 统一编码替换。
 * icon 为 assets/engines/ 下的官方原色小图标文件名。
 */
const SEARCH_ENGINES = [
  { id: 'google',      name: 'Google',            nameEn: 'Google',            url: 'https://www.google.com/search?q=%s',                   icon: 'google.png' },
  { id: 'bing',        name: 'Microsoft Bing',    nameEn: 'Microsoft Bing',    url: 'https://www.bing.com/search?q=%s',                     icon: 'bing.png' },
  { id: 'duckduckgo',  name: 'DuckDuckGo',        nameEn: 'DuckDuckGo',        url: 'https://duckduckgo.com/?q=%s',                         icon: 'duckduckgo.png' },
  { id: 'brave',       name: 'Brave',             nameEn: 'Brave',             url: 'https://search.brave.com/search?q=%s',                 icon: 'brave.png' },
  { id: 'yahoo',       name: 'Yahoo!',            nameEn: 'Yahoo!',            url: 'https://search.yahoo.com/search?p=%s',                 icon: 'yahoo.png' },
  { id: 'yandex',      name: 'Yandex',            nameEn: 'Yandex',            url: 'https://yandex.com/search/?text=%s',                   icon: 'yandex.png' },
  { id: 'baidu',       name: '百度',              nameEn: 'Baidu',             url: 'https://www.baidu.com/s?wd=%s',                        icon: 'baidu.png' },
  { id: 'coccoc',      name: 'Cốc Cốc',           nameEn: 'Cốc Cốc',           url: 'https://coccoc.com/search?query=%s',                   icon: 'coccoc.png' },
  { id: 'daum',        name: 'Daum',              nameEn: 'Daum',              url: 'https://search.daum.net/search?w=tot&q=%s',            icon: 'daum.png' },
  { id: 'ecosia',      name: 'Ecosia',            nameEn: 'Ecosia',            url: 'https://www.ecosia.org/search?q=%s',                   icon: 'ecosia.png' },
  { id: 'freespoke',   name: 'Freespoke',         nameEn: 'Freespoke',         url: 'https://freespoke.com/search?q=%s',                    icon: 'freespoke.svg' },
  { id: 'infocom',     name: 'Info.com',          nameEn: 'Info.com',          url: 'https://www.info.com/serp?q=%s',                       icon: 'infocom.svg' },
  { id: 'kagi',        name: 'Kagi',              nameEn: 'Kagi',              url: 'https://kagi.com/search?q=%s',                         icon: 'kagi.png' },
  { id: 'karma',       name: 'Karma Search',      nameEn: 'Karma Search',      url: 'https://karmasearch.org/?q=%s',                        icon: 'karma.png' },
  { id: 'lilo',        name: 'Lilo',              nameEn: 'Lilo',              url: 'https://search.lilo.org/?q=%s',                        icon: 'lilo.png' },
  { id: 'mojeek',      name: 'Mojeek',            nameEn: 'Mojeek',            url: 'https://www.mojeek.com/search?q=%s',                   icon: 'mojeek.png' },
  { id: 'nona',        name: 'Nona',              nameEn: 'Nona',              url: 'https://www.nona.de/?q=%s',                            icon: 'nona.png' },
  { id: 'oceanhero',   name: 'OceanHero',         nameEn: 'OceanHero',         url: 'https://oceanhero.today/search?q=%s',                  icon: 'oceanhero.png' },
  { id: 'perplexity',  name: 'Perplexity',        nameEn: 'Perplexity',        url: 'https://www.perplexity.ai/search?q=%s',                icon: 'perplexity.png' },
  { id: 'privacywall', name: 'PrivacyWall',       nameEn: 'PrivacyWall',       url: 'https://www.privacywall.org/search/secure/?q=%s',      icon: 'privacywall.png' },
  { id: 'quendu',      name: 'Quendu.com',        nameEn: 'Quendu.com',        url: 'https://www.quendu.com/?q=%s',                         icon: 'quendu.png' },
  { id: 'qwant',       name: 'Qwant',             nameEn: 'Qwant',             url: 'https://www.qwant.com/?q=%s',                          icon: 'qwant.png' },
  { id: 'seznam',      name: 'Seznam.cz',         nameEn: 'Seznam.cz',         url: 'https://search.seznam.cz/?q=%s',                       icon: 'seznam.png' },
  { id: 'startpage',   name: 'Startpage',         nameEn: 'Startpage',         url: 'https://www.startpage.com/sp/search?query=%s',         icon: 'startpage.png' },
  { id: 'wwf',         name: 'WWF Panda Search',  nameEn: 'WWF Panda Search',  url: 'https://panda-search.org/en/index.php?q=%s',           icon: 'wwf.png' },
  { id: 'yep',         name: 'Yep',               nameEn: 'Yep',               url: 'https://yep.com/web?q=%s',                             icon: 'yep.png' },
  { id: 'you',         name: 'You.com',           nameEn: 'You.com',           url: 'https://you.com/search?q=%s',                          icon: 'you.png' },
  { id: 'naver',       name: '네이버',            nameEn: 'Naver',             url: 'https://search.naver.com/search.naver?query=%s',       icon: 'naver.png' },
  { id: 'searx',       name: 'SearXNG',           nameEn: 'SearXNG',           url: 'https://searx.be/search?q=%s',                         icon: 'searx.png' },
  { id: 'wikipedia',   name: '维基百科',          nameEn: 'Wikipedia',         url: 'https://zh.wikipedia.org/w/index.php?search=%s',       icon: 'wikipedia.png' },
  { id: 'bing-cn',     name: '必应中国',          nameEn: 'Bing China',        url: 'https://cn.bing.com/search?q=%s',                      icon: 'bing-cn.png' },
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
