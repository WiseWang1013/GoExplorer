/**
 * 新标签页内嵌模板
 * 直接以字符串形式打进 EXE，运行时用 data: URL 加载，不依赖外部 HTML 文件。
 * 支持用户自定义快捷方式（配置存于 config.json）。
 */
const i18n = require('./i18n');
const fs = require('fs');
const path = require('path');

// 界面统一默认图标：Go Explorer 的 Ge 标志（assets/logo.png，内联为 data URL）
let LOGO_DATA = '';
try { LOGO_DATA = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'logo.png')).toString('base64'); } catch (_) { LOGO_DATA = ''; }

// 默认快捷方式（用户未自定义时使用）
const DEFAULT_SHORTCUTS = [
  { name: '必应', url: 'https://www.bing.com', icon: 'https://www.bing.com/favicon.ico', letter: 'B', color: '#00809d' },
  { name: '谷歌', url: 'https://www.google.com', icon: 'https://www.google.com/favicon.ico', letter: 'G', color: '#4285f4' },
  { name: 'GitHub', url: 'https://github.com', icon: 'https://github.com/favicon.ico', letter: 'GH', color: '#24292e' },
  { name: 'MDN', url: 'https://developer.mozilla.org', icon: 'https://developer.mozilla.org/favicon.ico', letter: 'M', color: '#000' },
  { name: '哔哩哔哩', url: 'https://www.bilibili.com', icon: 'https://www.bilibili.com/favicon.ico', letter: 'B', color: '#fb7299' },
  { name: '知乎', url: 'https://www.zhihu.com', icon: 'https://www.zhihu.com/favicon.ico', letter: '知', color: '#0066ff' },
  { name: 'Hacker News', url: 'https://news.ycombinator.com', icon: 'https://news.ycombinator.com/favicon.ico', letter: 'Y', color: '#ff6600' },
  { name: 'Stack Overflow', url: 'https://stackoverflow.com', icon: 'https://stackoverflow.com/favicon.ico', letter: 'SO', color: '#f48024' },
];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/** 生成新标签页完整 HTML 字符串 */
function buildNewTabHTML(options) {
  const { shortcuts, engineUrl, locale, theme } = options || {};
  i18n.setLocale(locale || 'zh-CN');
  const t = i18n.t;
  const items = Array.isArray(shortcuts) && shortcuts.length ? shortcuts : DEFAULT_SHORTCUTS;
  const dark = theme === 'dark';
  const isZh = (locale || 'zh-CN').startsWith('zh');

  // 快捷方式卡片数据（注入到页面脚本，避免页面内再拼接可能产生的转义问题）
  const dataJSON = JSON.stringify(items).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="${esc(locale || 'zh-CN')}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(t('tab.new'))}</title>
<style>
  *{box-sizing:border-box}
  :root{
    --bg:${dark ? '#202124' : '#ffffff'};
    --text:${dark ? '#e8eaed' : '#202124'};
    --muted:${dark ? '#9aa0a6' : '#5f6368'};
    --circle:${dark ? '#303134' : '#f1f3f4'};
    --circle-hover:${dark ? '#3c4043' : '#e8eaed'};
    --border:${dark ? '#5f6368' : '#dfe1e5'};
    --accent:#1a73e8;
  }
  html,body{margin:0;height:100%}
  body{
    display:flex;flex-direction:column;align-items:center;
    padding-top:14vh;background:var(--bg);color:var(--text);
    font-family:"Segoe UI","Microsoft YaHei",Roboto,sans-serif;
    -webkit-user-select:none;user-select:none;
  }
  .logo{font-size:42px;font-weight:300;letter-spacing:-1px;margin-bottom:28px}
  .logo b{color:var(--accent);font-weight:600}
  .brand-mark{width:46px;height:46px;object-fit:contain;margin-bottom:12px;opacity:.88}
  .search{width:min(600px,80vw)}
  .search-box{
    display:flex;align-items:center;height:46px;border:1px solid var(--border);
    border-radius:24px;padding:0 18px;transition:box-shadow .2s,border-color .2s;
  }
  .search-box:focus-within{box-shadow:0 2px 10px rgba(0,0,0,.12);border-color:transparent}
  .search-box svg{width:18px;height:18px;fill:var(--muted);flex:none}
  .search-box input{
    flex:1;height:100%;border:none;outline:none;padding:0 12px;
    font-size:15px;background:transparent;color:var(--text);
  }
  .hint{color:var(--muted);font-size:12px;text-align:center;margin-top:14px}
  .shortcuts{
    display:grid;grid-template-columns:repeat(4,90px);gap:18px;margin-top:46px;
    max-width:min(600px,80vw);
  }
  .shortcut{text-align:center;text-decoration:none;color:var(--text);position:relative}
  .shortcut .circle{
    width:58px;height:58px;border-radius:50%;background:var(--circle);
    display:grid;place-items:center;margin:0 auto 8px;font-size:20px;font-weight:600;
    transition:background .15s,transform .15s;overflow:hidden;position:relative;
  }
  .shortcut .circle img{width:34px;height:34px;object-fit:contain}
  .shortcut:hover .circle{background:var(--circle-hover);transform:translateY(-2px)}
  .shortcut .label{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .shortcut .del{
    display:none;position:absolute;top:-4px;right:6px;width:20px;height:20px;
    border-radius:50%;background:#ea4335;color:#fff;font-size:12px;line-height:20px;
    text-align:center;cursor:pointer;z-index:2;
  }
  body.edit-mode .shortcut .del{display:block}
  .edit-bar{margin-top:36px;display:none;gap:10px;align-items:center}
  body.edit-mode .edit-bar{display:flex}
  .edit-btn{
    border:1px solid var(--border);background:var(--bg);color:var(--text);
    padding:8px 16px;border-radius:18px;cursor:pointer;font-size:13px;
  }
  .edit-btn:hover{background:var(--circle-hover)}
  .edit-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  .edit-input{
    border:1px solid var(--border);background:var(--bg);color:var(--text);
    padding:8px 12px;border-radius:8px;font-size:13px;outline:none;width:150px;
  }
  .customize{
    position:fixed;bottom:24px;right:28px;border:none;background:transparent;
    color:var(--muted);cursor:pointer;font-size:12px;display:flex;
    align-items:center;gap:6px;padding:6px 10px;border-radius:16px;
  }
  .customize:hover{background:var(--circle-hover)}
  .customize svg{width:15px;height:15px;fill:currentColor}
</style>
</head>
<body>
  ${LOGO_DATA ? `<img class="brand-mark" src="${LOGO_DATA}" alt="" style="${dark ? 'filter:invert(1);' : ''}">` : ''}
  <div class="logo">Go <b>Explorer</b></div>
  <form class="search" id="search-form">
    <div class="search-box">
      <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
      <input id="q" type="text" placeholder="${esc(t('nav.searchOrUrl'))}" autocomplete="off" autofocus>
    </div>
  </form>
  <div class="hint">${esc(isZh ? '点击右下角「自定义」可添加常用网站' : 'Click \"Customize\" below to add your sites')}</div>

  <div class="shortcuts" id="shortcuts"></div>

  <div class="edit-bar" id="edit-bar">
    <input class="edit-input" id="new-name" placeholder="${esc(isZh ? '名称' : 'Name')}">
    <input class="edit-input" id="new-url" placeholder="${esc(isZh ? '网址' : 'URL')}">
    <button class="edit-btn" id="add-btn">${esc(isZh ? '添加' : 'Add')}</button>
    <button class="edit-btn primary" id="done-btn">${esc(isZh ? '完成' : 'Done')}</button>
  </div>

  <button class="customize" id="customize-btn" title="${esc(isZh ? '自定义快捷方式' : 'Customize shortcuts')}">
    <svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
    <span>${esc(isZh ? '自定义' : 'Customize')}</span>
  </button>

<script>
  (function () {
    var engineTemplate = ${JSON.stringify(engineUrl || 'https://www.bing.com/search?q=%s')};
    var items = ${dataJSON};
    var api = window.newtabAPI || {};
    var box = document.getElementById('shortcuts');

    function render() {
      box.innerHTML = items.map(function (s, i) {
        var favicon = s.icon || ('https://' + hostOf(s.url) + '/favicon.ico');
        var letter = s.letter || (s.name || 'G').trim().slice(0, 1).toUpperCase();
        return '<a class="shortcut" href="' + esc(s.url) + '" title="' + esc(s.name) + '">' +
          '<div class="circle" style="color:' + esc(s.color || '#5f6368') + '">' +
            '<img src="' + esc(favicon) + '" alt="" onerror="this.style.display=\\'none\\';this.nextElementSibling.style.display=\\'block\\'">' +
            '<span style="display:none">' + esc(letter) + '</span>' +
          '</div>' +
          '<div class="label">' + esc(s.name) + '</div>' +
          '<span class="del" data-index="' + i + '" title="">&times;</span>' +
        '</a>';
      }).join('');
      box.querySelectorAll('.del').forEach(function (el) {
        el.addEventListener('click', function (e) {
          e.preventDefault();
          items.splice(parseInt(el.dataset.index, 10), 1);
          save(); render();
        });
      });
    }
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
      });
    }
    function hostOf(url) {
      try { return new URL(url).hostname; } catch (e) { return ''; }
    }
    function save() {
      if (api.setShortcuts) api.setShortcuts(items);
    }

    document.getElementById('search-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var q = document.getElementById('q').value.trim();
      if (!q) return;
      // 彩蛋口令：在当前页直接打开内嵌小游戏
      if (/^goexplore>_<game$/i.test(q)) { if (api.openGame) api.openGame(); return; }
      // 优先交给主进程导航：实时读取当前默认搜索引擎，与地址栏完全一致。
      // 这样用户在设置里改了引擎后，新标签页搜索框也能立刻用新引擎，而不是固化在 data URL 里的旧引擎。
      if (api.go) {
        api.go(q);
        return;
      }
      // 回退：旧版 preload 无 go 桥接时，本地实时拉取配置再拼 URL（仍不使用固化的 engineTemplate）
      var target = q;
      if (!/^https?:\\/\\//i.test(q)) {
        target = /^[^\\s]+\\.[^\\s]+$/.test(q)
          ? 'https://' + q
          : engineTemplate.replace('%s', encodeURIComponent(q));
      }
      location.href = target;
    });

    var editing = false;
    document.getElementById('customize-btn').addEventListener('click', function () {
      editing = !editing;
      document.body.classList.toggle('edit-mode', editing);
    });
    document.getElementById('done-btn').addEventListener('click', function () {
      editing = false;
      document.body.classList.remove('edit-mode');
    });
    document.getElementById('add-btn').addEventListener('click', function () {
      var name = document.getElementById('new-name').value.trim();
      var url = document.getElementById('new-url').value.trim();
      if (!name || !url) return;
      if (!/^https?:\\/\\//i.test(url)) url = 'https://' + url;
      var host = hostOf(url);
      items.push({
        name: name, url: url, icon: 'https://' + host + '/favicon.ico',
        letter: name.slice(0, 1).toUpperCase(), color: '#5f6368'
      });
      document.getElementById('new-name').value = '';
      document.getElementById('new-url').value = '';
      save(); render();
    });

    render();
  })();
</script>
</body>
</html>`;
}

/** 生成 data: URL，供 BrowserView.loadURL 使用 */
function buildNewTabDataURL(options) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(buildNewTabHTML(options));
}

module.exports = { DEFAULT_SHORTCUTS, buildNewTabHTML, buildNewTabDataURL };
