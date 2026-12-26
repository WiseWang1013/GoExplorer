/**
 * Go Explorer 下载界面公共模块
 * 浮动下载面板（popup.html）与全屏下载管理页（index.html）共用：
 * 文件类型图标、分类、状态文案、列表数据合并、右键菜单。
 * 设计语言与主界面一致：线性描边图标、圆角卡片、CSS 变量主题。
 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtSize(bytes) {
    if (!bytes || bytes < 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, n = bytes;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return n.toFixed(i ? 1 : 0) + ' ' + units[i];
  }

  function extOf(name) {
    const m = /\.([A-Za-z0-9]{1,6})$/.exec(String(name || ''));
    return m ? ('.' + m[1].toLowerCase()) : '';
  }

  // 扩展名 → 分类（全屏下载页左侧分类）
  const EXT_CAT = {};
  function mapCat(cat, list) {
    list.split(/\s+/).forEach(function (e) { if (e) EXT_CAT[e] = cat; });
  }
  mapCat('image', 'jpg jpeg jpe png gif webp bmp svg ico avif tif tiff heic heif psd raw cr2 nef dng');
  mapCat('video', 'mp4 mkv avi mov wmv flv webm m4v mpg mpeg 3gp rmvb rm vob ts m2ts mts ogv');
  mapCat('audio', 'mp3 wav flac aac ogg m4a wma opus mid midi ape aiff aif amr');
  mapCat('docs', 'pdf doc docx odt rtf txt md markdown log tex epub mobi azw3 chm djvu');
  mapCat('sheets', 'xls xlsx xlsm xlsb csv tsv ods numbers');
  mapCat('slides', 'ppt pptx pptm pps ppsx odp key');
  mapCat('archive', 'zip rar 7z tar gz tgz bz2 tbz xz txz zst cab lz lzma arj ace');
  mapCat('program', 'exe msi msix msixbundle appx apk apks xapk dmg pkg deb rpm appimage bat cmd ps1 vbs vbe reg jar com scr lnk');
  mapCat('disc', 'iso img vhd vhdx vmdk cue nrg mdf toast');
  mapCat('torrent', 'torrent');
  mapCat('code', 'html htm xhtml css scss sass less js mjs cjs jsx ts tsx json jsonl xml yml yaml toml ini conf cfg py pyw java class c h cpp cc cxx hpp cs go rs php rb pl lua sh bash zsh fish sql vue svelte swift kt kts dart r m ajax asp aspx jsp');
  mapCat('font', 'ttf otf woff woff2 eot');

  // 扩展名 → 图标类型（比分类更细：如文档类下分 pdf / doc / txt / ebook）
  const EXT_KIND = {
    pdf: 'pdf',
    doc: 'doc', docx: 'doc', odt: 'doc', rtf: 'doc', tex: 'doc', wps: 'doc', pages: 'doc',
    txt: 'txt', md: 'txt', markdown: 'txt', log: 'txt', ini: 'txt', conf: 'txt', cfg: 'txt',
    epub: 'ebook', mobi: 'ebook', azw3: 'ebook', chm: 'ebook', djvu: 'ebook', fb2: 'ebook',
    apk: 'apk', apks: 'apk', xapk: 'apk',
    bat: 'script', cmd: 'script', ps1: 'script', vbs: 'script', vbe: 'script', reg: 'script', sh: 'script', bash: 'script', zsh: 'script', lnk: 'script',
    dmg: 'app', pkg: 'app', deb: 'app', rpm: 'app', appimage: 'app', jar: 'app', com: 'app',
  };

  const DEFAULT_KIND = {
    image: 'image', video: 'video', audio: 'audio', docs: 'doc', sheets: 'xls', slides: 'ppt',
    archive: 'archive', program: 'exe', disc: 'disc', torrent: 'magnet', code: 'code', font: 'font', other: 'other',
  };

  function kindOf(ext, isTorrent) {
    if (isTorrent) return 'magnet';
    const e = String(ext || '').replace(/^\./, '').toLowerCase();
    if (!e) return 'other';
    if (EXT_KIND[e]) return EXT_KIND[e];
    return DEFAULT_KIND[EXT_CAT[e]] || 'other';
  }

  function catOf(item) {
    if (!item) return 'other';
    if (item.isTorrent) return 'torrent';
    if (/^magnet:/i.test(String(item.url || ''))) return 'torrent';
    // 本地已保存的 .torrent 种子文件归为磁力/种子类
    const ext = String(item.ext || item._ext || extOf(item.filename || '')).replace(/^\./, '').toLowerCase();
    if (!ext) return 'other';
    if (EXT_CAT[ext]) return EXT_CAT[ext];
    // 无扩展名的已下载文件：按原有 _kind 兜底
    if (item._kind && item._kind !== 'other') {
      for (const k in DEFAULT_KIND) { if (DEFAULT_KIND[k] === item._kind) return k; }
      if (item._kind === 'pdf' || item._kind === 'txt' || item._kind === 'ebook') return 'docs';
    }
    return 'other';
  }

  // 分类定义：status 组按状态筛，type 组按文件类型筛
  const CATS = [
    { id: 'all', group: 'status', icon: 'download', label: 'download.cat.all' },
    { id: 'active', group: 'status', icon: 'progress', label: 'download.cat.active' },
    { id: 'failed', group: 'status', icon: 'alert', label: 'download.cat.failed' },
    { id: 'image', group: 'type', icon: 'image', label: 'download.cat.image' },
    { id: 'video', group: 'type', icon: 'video', label: 'download.cat.video' },
    { id: 'audio', group: 'type', icon: 'audio', label: 'download.cat.audio' },
    { id: 'docs', group: 'type', icon: 'doc', label: 'download.cat.docs' },
    { id: 'sheets', group: 'type', icon: 'xls', label: 'download.cat.sheets' },
    { id: 'slides', group: 'type', icon: 'ppt', label: 'download.cat.slides' },
    { id: 'archive', group: 'type', icon: 'archive', label: 'download.cat.archive' },
    { id: 'program', group: 'type', icon: 'exe', label: 'download.cat.program' },
    { id: 'disc', group: 'type', icon: 'disc', label: 'download.cat.disc' },
    { id: 'torrent', group: 'type', icon: 'magnet', label: 'download.cat.torrent' },
    { id: 'code', group: 'type', icon: 'code', label: 'download.cat.code' },
    { id: 'font', group: 'type', icon: 'font', label: 'download.cat.font' },
    { id: 'other', group: 'type', icon: 'other', label: 'download.cat.other' },
  ];

  // 文件类型图标（24 网格线性图形，置于着色圆角方块中）
  const GLYPHS = {
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.4"/><circle cx="8.6" cy="9.6" r="1.5"/><path d="M3.8 16.2l4.7-4.2 3.3 2.9 2.6-2.2 5.8 5"/>',
    video: '<rect x="3" y="5" width="18" height="14" rx="2.6"/><path d="M10.2 9.3l4.8 2.7-4.8 2.7z"/>',
    audio: '<path d="M9.5 17.2V6.3l9-1.8v10.7"/><circle cx="7.3" cy="17.2" r="2.2"/><circle cx="16.3" cy="15.2" r="2.2"/>',
    pdf: '<path d="M6 3h8l4.5 4.5V21H6z"/><path d="M14 3v4.5h4.5"/><text x="12" y="17.4" text-anchor="middle" font-size="5.2" font-weight="700" font-family="Segoe UI, Arial, sans-serif" fill="currentColor" stroke="none">PDF</text>',
    doc: '<path d="M6 3h8l4.5 4.5V21H6z"/><path d="M14 3v4.5h4.5"/><path d="M9 12h6M9 15h6M9 18h3.5"/>',
    txt: '<path d="M5 5.5h14M5 9.7h14M5 13.9h14M5 18.1h9"/>',
    xls: '<rect x="4" y="4.5" width="16" height="15" rx="2.2"/><path d="M4 9.5h16M4 14.5h16M9.5 4.5v15M14.5 4.5v15"/>',
    ppt: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M12 16v3.5M8.5 19.5h7"/><path d="M8.7 12.5V9.6M12 12.5V8.4M15.3 12.5v-2"/>',
    ebook: '<path d="M12 6.6C10.4 5.2 8.4 4.6 4.8 4.6v13.2c3.6 0 5.6.6 7.2 2 1.6-1.4 3.6-2 7.2-2V4.6c-3.6 0-5.6.6-7.2 2z"/><path d="M12 6.6v13.2"/>',
    archive: '<rect x="3.5" y="4" width="17" height="4.6" rx="1.4"/><path d="M5.4 8.6V19a1.5 1.5 0 001.5 1.5h10.2a1.5 1.5 0 001.5-1.5V8.6"/><path d="M10 12.2h4"/>',
    exe: '<path d="M12 3.2l8 4.3v8.9L12 20.8l-8-4.4V7.5z"/><path d="M4.2 7.6l7.8 4.3 7.8-4.3M12 11.9v8.8"/>',
    app: '<path d="M12 3v9M8.6 8.6L12 12l3.4-3.4"/><path d="M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3"/>',
    script: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><path d="M7.5 9.5l3 2.5-3 2.5M12.5 15h4"/>',
    apk: '<rect x="6.5" y="3" width="11" height="18" rx="2.2"/><path d="M10.5 17.6h3"/><path d="M12 7v5.4M9.8 10.2L12 12.4l2.2-2.2"/>',
    disc: '<circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="2.6"/><path d="M12 3.6a8.4 8.4 0 016 2.5"/>',
    magnet: '<path d="M6 4v8a6 6 0 0012 0V4"/><path d="M9.6 4v8a2.4 2.4 0 004.8 0V4"/><path d="M6 4h3.6M14.4 4H18"/>',
    code: '<path d="M9 8l-4 4 4 4M15 8l4 4-4 4M13.2 5.8l-2.4 12.4"/>',
    font: '<path d="M5.5 19L11 5h2l5.5 14"/><path d="M7.8 14h8.4"/>',
    other: '<path d="M6 3h8l4.5 4.5V21H6z"/><path d="M14 3v4.5h4.5"/>',
  };

  function glyphSvg(kind) {
    return '<svg viewBox="0 0 24 24">' + (GLYPHS[kind] || GLYPHS.other) + '</svg>';
  }

  // 文件图标：带分类着色的圆角方块 + 专用图形
  function fileIcon(nameOrItem, isTorrent) {
    let kind = 'other';
    if (nameOrItem && typeof nameOrItem === 'object') {
      const it = nameOrItem;
      kind = it._kind || (it.isTorrent || isTorrent ? 'magnet' : kindOf(it.ext || it._ext || extOf(it.filename || ''), false));
    } else {
      kind = kindOf(extOf(nameOrItem || ''), !!isTorrent);
      if (isTorrent) kind = 'magnet';
    }
    return '<span class="dl-ic" data-kind="' + esc(kind) + '" aria-hidden="true">' + glyphSvg(kind) + '</span>';
  }

  // 界面线性图标（菜单 / 按钮 / 导航）
  const UI_ICONS = {
    open: '<path d="M14 3h7v7M21 3l-9 9"/><path d="M10 5H5a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2v-5"/>',
    check: '<path d="M5 12l5 5L20 6"/>',
    folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    retry: '<path d="M20 11a8 8 0 10-2.3 6.1M20 5v6h-6"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    remove: '<path d="M6 6l12 12M18 6L6 18"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    play: '<path d="M8 5l11 7-11 7V5z"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
    more: '<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    back: '<path d="M15 18l-6-6 6-6"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.6M12 16.3h.01"/>',
    progress: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  };

  function menuIcon(name) {
    return '<svg viewBox="0 0 24 24">' + (UI_ICONS[name] || '') + '</svg>';
  }

  function navIcon(cat) {
    const c = typeof cat === 'string' ? CATS.find(function (x) { return x.id === cat; }) : cat;
    if (!c) return '';
    if (GLYPHS[c.icon]) return glyphSvg(c.icon);
    return menuIcon(c.icon);
  }

  function urlCopyable(url) {
    return /^(https?:|magnet:)/i.test(String(url || ''));
  }

  function isActiveStatus(s) { return s === 'downloading' || s === 'queued' || s === 'paused'; }
  function isFailedStatus(s) { return s === 'error' || s === 'canceled'; }

  function mergeItems(active, history) {
    const map = new Map();
    (active || []).forEach(function (d) { if (d && d.id) map.set(d.id, Object.assign({}, d, { _stage: 'active' })); });
    (history || []).forEach(function (d) {
      if (!d || !d.id) return;
      if (!map.has(d.id)) map.set(d.id, Object.assign({}, d, { _stage: 'history' }));
    });
    const items = Array.from(map.values());
    items.forEach(function (d) {
      d._active = isActiveStatus(d.status);
      const ts = d._active ? d.createdAt : (d.completedAt || d.createdAt);
      d._ts = ts ? (new Date(ts).getTime() || 0) : 0;
      d._exists = !!d.exists;
      d._ext = d.ext || extOf(d.filename);
      d._kind = (d.isTorrent || /^magnet:/i.test(String(d.url || ''))) ? 'magnet' : kindOf(d._ext, false);
      d._cat = catOf(d);
    });
    items.sort(function (a, b) { return b._ts - a._ts; });
    return items;
  }

  function matchCat(item, cat) {
    if (!cat || cat === 'all') return true;
    if (cat === 'active') return !!item._active;
    if (cat === 'failed') return !item._active && isFailedStatus(item.status || 'completed');
    return item._cat === cat;
  }

  function statusText(d, t) {
    if (!d) return '';
    const fetching = d.isTorrent && !(d.totalSize > 0) && (d.status === 'downloading' || d.status === 'queued');
    if (fetching) return t('download.torrentMeta');
    return t('download.status.' + d.status) || d.status || '';
  }

  // 右键菜单条目（浮动面板与全屏页共用）
  function buildMenu(item, t, autoTypes) {
    const entries = [];
    const auto = Array.isArray(autoTypes) ? autoTypes : [];
    if (item._active) {
      entries.push(item.status === 'paused'
        ? { act: 'resume', icon: 'play', label: t('download.action.resume') }
        : { act: 'pause', icon: 'pause', label: t('download.action.pause') });
      if (urlCopyable(item.url)) entries.push({ act: 'copy-link', icon: 'link', label: t('download.menu.copyLink') });
      entries.push({ sep: true });
      entries.push({ act: 'cancel', icon: 'remove', label: t('download.menu.cancel'), danger: true });
      return entries;
    }
    if (item.status === 'completed') {
      if (item._exists) {
        entries.push({ act: 'open', icon: 'open', label: t('download.menu.openFile') });
        if (item._ext) {
          entries.push({ act: 'toggle-auto', icon: '', label: t('download.menu.alwaysOpen'), checked: auto.indexOf(item._ext) >= 0 });
        }
        entries.push({ sep: true });
        entries.push({ act: 'folder', icon: 'folder', label: t('download.menu.showInFolder') });
      }
      if (urlCopyable(item.url)) {
        entries.push({ act: 'copy-link', icon: 'link', label: t('download.menu.copyLink') });
        entries.push({ act: 'redownload', icon: 'retry', label: t('download.menu.redownload') });
      }
      entries.push({ sep: true });
      if (item._exists) entries.push({ act: 'delete-file', icon: 'trash', label: t('download.menu.deleteFile'), danger: true });
      entries.push({ act: 'remove', icon: 'remove', label: t('download.menu.removeFromList') });
      return entries;
    }
    if (urlCopyable(item.url)) {
      entries.push({ act: 'redownload', icon: 'retry', label: t('download.menu.redownload') });
      entries.push({ act: 'copy-link', icon: 'link', label: t('download.menu.copyLink') });
      entries.push({ sep: true });
    }
    entries.push({ act: 'remove', icon: 'remove', label: t('download.menu.removeFromList') });
    return entries;
  }

  function renderMenu(entries) {
    return entries.map(function (e) {
      if (e.sep) return '<div class="dl-menu-sep"></div>';
      let icon = '';
      if (e.act === 'toggle-auto') icon = e.checked ? menuIcon('check') : '';
      else if (e.icon) icon = menuIcon(e.icon);
      return '<button class="dl-menu-item' + (e.danger ? ' danger' : '') + (e.checked ? ' checked' : '') + '" data-menu-act="' + esc(e.act) + '">' +
        '<span class="dl-menu-ic">' + icon + '</span><span class="dl-menu-label">' + esc(e.label) + '</span></button>';
    }).join('');
  }

  // 浮动面板紧凑行
  function renderCompactRow(d, t) {
    const isTorrent = !!d.isTorrent || d._kind === 'magnet';
    const tag = isTorrent ? '<span class="dl-tag">' + esc(t('download.torrent')) + '</span>' : '';
    const name = esc(d.filename || d.url || d.id);
    const idAttr = esc(d.id);
    const icon = fileIcon(d);
    if (d._active) {
      const fetching = isTorrent && !(d.totalSize > 0) && (d.status === 'downloading' || d.status === 'queued');
      const pct = d.totalSize > 0 ? Math.min(100, Math.round(((d.downloaded || 0) / d.totalSize) * 100)) : 0;
      const statusLabel = statusText(d, t);
      const speed = d.status === 'downloading' && !fetching ? ' · ' + fmtSize(d.speed || 0) + '/s' : '';
      const doneBytes = d.totalSize > 0 ? Math.min(d.downloaded || 0, d.totalSize) : (d.downloaded || 0);
      const sizeText = fetching ? fmtSize(d.downloaded || 0) : fmtSize(doneBytes) + ' / ' + fmtSize(d.totalSize || 0);
      const paused = d.status === 'paused';
      return '<div class="dl-row dl-row-active' + (paused ? ' is-paused' : '') + '" data-id="' + idAttr + '">' +
        icon +
        '<div class="dl-main">' +
          '<div class="dl-name" title="' + esc(d.savePath || d.filename || '') + '">' + name + tag + '</div>' +
          '<div class="dl-sub"><span class="dl-status-text">' + esc(statusLabel) + speed + (pct ? ' · ' + pct + '%' : '') + '</span><span class="dl-meta-text">' + esc(sizeText) + '</span></div>' +
          '<div class="dl-progress' + (fetching ? ' indeterminate' : '') + '"><i style="width:' + pct + '%"></i></div>' +
        '</div>' +
        '<div class="dl-row-actions">' +
          (paused
            ? '<button class="dl-row-btn" data-row-act="resume" data-id="' + idAttr + '" title="' + esc(t('download.action.resume')) + '">' + menuIcon('play') + '</button>'
            : '<button class="dl-row-btn" data-row-act="pause" data-id="' + idAttr + '" title="' + esc(t('download.action.pause')) + '">' + menuIcon('pause') + '</button>') +
          '<button class="dl-row-btn" data-row-act="cancel" data-id="' + idAttr + '" title="' + esc(t('download.action.cancel')) + '">' + menuIcon('remove') + '</button>' +
        '</div>' +
      '</div>';
    }
    const status = d.status || 'completed';
    const exists = d._exists;
    const canRedownload = urlCopyable(d.url);
    let sub = '';
    let actions = '';
    if (status === 'completed') {
      if (exists) {
        sub = '<button class="dl-link-btn" data-row-act="open" data-id="' + idAttr + '">' + esc(t('download.menu.openFile')) + '</button>';
        actions = '<button class="dl-row-btn" data-row-act="folder" data-id="' + idAttr + '" title="' + esc(t('download.menu.showInFolder')) + '">' + menuIcon('folder') + '</button>' +
          '<button class="dl-row-btn danger" data-row-act="delete-file" data-id="' + idAttr + '" title="' + esc(t('download.menu.deleteFile')) + '">' + menuIcon('trash') + '</button>';
      } else {
        sub = '<span class="dl-muted-text">' + esc(t('download.fileMissing')) + '</span>';
        actions = '<button class="dl-row-btn danger" data-row-act="remove" data-id="' + idAttr + '" title="' + esc(t('download.menu.removeFromList')) + '">' + menuIcon('remove') + '</button>';
      }
    } else if (status === 'error') {
      const err = d.error ? ' · ' + esc(d.error) : '';
      sub = '<span class="dl-error-text">' + esc(t('download.status.error')) + '</span>' + err +
        (canRedownload ? ' · <button class="dl-link-btn" data-row-act="redownload" data-id="' + idAttr + '">' + esc(t('download.retry')) + '</button>' : '');
      actions = (canRedownload ? '<button class="dl-row-btn" data-row-act="redownload" data-id="' + idAttr + '" title="' + esc(t('download.retry')) + '">' + menuIcon('retry') + '</button>' : '') +
        '<button class="dl-row-btn danger" data-row-act="remove" data-id="' + idAttr + '" title="' + esc(t('download.menu.removeFromList')) + '">' + menuIcon('remove') + '</button>';
    } else {
      sub = '<span class="dl-muted-text">' + esc(t('download.status.canceled')) + '</span>' +
        (canRedownload ? ' · <button class="dl-link-btn" data-row-act="redownload" data-id="' + idAttr + '">' + esc(t('download.menu.redownload')) + '</button>' : '');
      actions = '<button class="dl-row-btn danger" data-row-act="remove" data-id="' + idAttr + '" title="' + esc(t('download.menu.removeFromList')) + '">' + menuIcon('remove') + '</button>';
    }
    const title = d.savePath ? (d.filename || '') + '\n' + d.savePath : (d.url || d.filename || '');
    return '<div class="dl-row' + (exists ? '' : ' is-missing') + '" data-id="' + idAttr + '">' +
      icon +
      '<div class="dl-main">' +
        '<div class="dl-name" title="' + esc(title) + '">' + name + tag + '</div>' +
        '<div class="dl-sub">' + sub + '</div>' +
      '</div>' +
      '<div class="dl-row-actions">' + actions + '</div>' +
    '</div>';
  }

  window.GEDL = {
    esc: esc,
    fmtSize: fmtSize,
    extOf: extOf,
    kindOf: kindOf,
    catOf: catOf,
    CATS: CATS,
    glyphSvg: glyphSvg,
    fileIcon: fileIcon,
    menuIcon: menuIcon,
    navIcon: navIcon,
    urlCopyable: urlCopyable,
    isActiveStatus: isActiveStatus,
    isFailedStatus: isFailedStatus,
    mergeItems: mergeItems,
    matchCat: matchCat,
    statusText: statusText,
    buildMenu: buildMenu,
    renderMenu: renderMenu,
    renderCompactRow: renderCompactRow,
  };
})();
