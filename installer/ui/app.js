/* Go Explorer 安装向导 — 渲染逻辑（安装 / 卸载） */
(function () {
  'use strict';

  const I18N = {
    'zh-CN': {
      'title.sub': '安装向导',
      'title.min': '最小化',
      'title.close': '关闭',
      'choose.title': '安装 Go Explorer',
      'choose.subtitle': '选好系统和内核，剩下的交给我们：自动下载、自动安装。',
      'choose.platform': '选择系统',
      'choose.platformHint': '按电脑系统选择，不确定就选第一个',
      'choose.kernel': '选择内核',
      'choose.kernelHint': '每个版本自带内核，无需另装浏览器',
      'choose.tip': '安装过程只会写入上面的安装位置，不往系统盘写文件；每个版本相互独立，可同时安装多个版本、互不干扰。',
      'choose.location': '安装位置',
      'choose.locationHint': '默认放在空间较大的磁盘，可自行修改',
      'choose.dir': '安装到',
      'choose.browse': '浏览…',
      'choose.source': '下载源',
      'choose.sourcePlaceholder': '自动选择（Gitee / GitHub 优先），也可粘贴自定义镜像地址',
      'source.auto': '自动选择（Gitee 优先，失败自动切换 GitHub）',
      'source.gitee': 'Gitee（国内较快）',
      'source.github': 'GitHub',
      'choose.shortcut': '创建桌面快捷方式',
      'choose.startmenu': '添加到开始菜单',
      'choose.install': '下载并安装',
      'mode.install': '安装',
      'mode.uninstall': '卸载',
      'uninstall.listTitle': '已安装的版本',
      'uninstall.hint': '选中要卸载的版本，再点右下角「卸载所选」',
      'uninstall.empty': '还没有安装任何版本。安装完成后会显示在这里；也可以点“选择安装目录…”手动定位卸载。',
      'uninstall.browse': '选择安装目录…',
      'uninstall.refresh': '刷新',
      'uninstall.action': '卸载所选',
      'uninstall.selectFirst': '请先选择一个已安装的版本',
      'uninstall.done': '已卸载：',
      'foot.selected': '已选：',
      'progress.cancel': '取消',
      'progress.connecting': '正在连接下载源…',
      'progress.downloading': '正在下载',
      'progress.verifying': '正在校验文件完整性…',
      'progress.extracting': '正在解压到安装目录…',
      'progress.cached': '已找到本地缓存安装包，跳过下载',
      'progress.canceling': '正在取消…',
      'progress.stepDownload': '下载',
      'progress.stepVerify': '校验',
      'progress.stepExtract': '解压',
      'done.title': '安装完成',
      'done.subtitle': 'Go Explorer 已准备就绪',
      'done.launch': '立即启动 Go Explorer',
      'done.finish': '完成',
      'done.hint': '之后可在本向导的「卸载」页、安装目录里的 Uninstall 脚本或 Windows“已安装的应用”中卸载。',
      'err.prefix': '操作失败：',
      'size.about': '约 {size} MB',
    },
    'en-US': {
      'title.sub': 'Setup',
      'title.min': 'Minimize',
      'title.close': 'Close',
      'choose.title': 'Install Go Explorer',
      'choose.subtitle': 'Pick your system and kernel — setup downloads and installs everything automatically.',
      'choose.platform': 'Choose your system',
      'choose.platformHint': 'Not sure? Keep the first one.',
      'choose.kernel': 'Choose a kernel',
      'choose.kernelHint': 'Each edition bundles its own kernel — no extra browser needed.',
      'choose.tip': 'Setup only writes to the install location above, never to your system drive. Editions are fully independent and can be installed side by side.',
      'choose.location': 'Install location',
      'choose.locationHint': 'Defaults to a drive with more free space.',
      'choose.dir': 'Install to',
      'choose.browse': 'Browse…',
      'choose.source': 'Download source',
      'choose.sourcePlaceholder': 'Automatic (Gitee / GitHub first) or a custom mirror URL',
      'source.auto': 'Automatic (Gitee first, fallback to GitHub)',
      'source.gitee': 'Gitee',
      'source.github': 'GitHub',
      'choose.shortcut': 'Create desktop shortcut',
      'choose.startmenu': 'Add Start Menu shortcut',
      'choose.install': 'Download & install',
      'mode.install': 'Install',
      'mode.uninstall': 'Uninstall',
      'uninstall.listTitle': 'Installed editions',
      'uninstall.hint': 'Select an edition, then click “Uninstall selected”.',
      'uninstall.empty': 'Nothing installed yet. Installed editions will appear here, or use “Choose install folder…” to locate one.',
      'uninstall.browse': 'Choose install folder…',
      'uninstall.refresh': 'Refresh',
      'uninstall.action': 'Uninstall selected',
      'uninstall.selectFirst': 'Select an installed edition first',
      'uninstall.done': 'Uninstalled: ',
      'foot.selected': 'Selected: ',
      'progress.cancel': 'Cancel',
      'progress.connecting': 'Connecting to download source…',
      'progress.downloading': 'Downloading',
      'progress.verifying': 'Verifying file integrity…',
      'progress.extracting': 'Extracting to install folder…',
      'progress.cached': 'Using cached package, skipping download',
      'progress.canceling': 'Canceling…',
      'progress.stepDownload': 'Download',
      'progress.stepVerify': 'Verify',
      'progress.stepExtract': 'Extract',
      'done.title': 'Installation complete',
      'done.subtitle': 'Go Explorer is ready to go',
      'done.launch': 'Launch Go Explorer now',
      'done.finish': 'Finish',
      'done.hint': 'You can uninstall later from the Uninstall tab, the Uninstall script in the install folder, or Windows Installed apps.',
      'err.prefix': 'Failed: ',
      'size.about': '~{size} MB',
    },
  };

  const ICONS = {
    x64: '<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16.5V20"/></svg>',
    x86: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9.5 3.5v2M14.5 3.5v2M9.5 18.5v2M14.5 18.5v2M3.5 9.5h2M3.5 14.5h2M18.5 9.5h2M18.5 14.5h2"/></svg>',
    win7x64: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17M7 6.7h.01M9.6 6.7h.01"/></svg>',
    chromium: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.4"/><path d="M12 3.5a8.5 8.5 0 018.5 8.5h-5.1M3.5 12a8.5 8.5 0 008.5 8.5l2.6-4.5M20.5 12a8.5 8.5 0 01-8.5 8.5"/></svg>',
    webview2: '<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 8.5h18M12.5 11l-2.2 3.4h3.4l-2.2 3.4"/></svg>',
  };

  const ARCHS = [
    {
      key: 'win-x64', folder: 'x64', icon: ICONS.x64,
      title: { 'zh-CN': 'x64 · 64 位', 'en-US': 'x64 · 64-bit' },
      sub: { 'zh-CN': 'Windows 10 / 11（推荐）', 'en-US': 'Windows 10 / 11 (recommended)' },
    },
    {
      key: 'win-x86', folder: 'x86', icon: ICONS.x86,
      title: { 'zh-CN': 'x86 · 32 位', 'en-US': 'x86 · 32-bit' },
      sub: { 'zh-CN': 'Windows 7 / 8 / 10 / 11 通用', 'en-US': 'Works on Windows 7 / 8 / 10 / 11' },
    },
    {
      key: 'win7x64', folder: 'Win7 x64', icon: ICONS.win7x64,
      title: { 'zh-CN': 'Win7 / 8 兼容', 'en-US': 'Win7 / 8 legacy' },
      sub: { 'zh-CN': '64 位旧系统（Win7 / 8 / 8.1）', 'en-US': '64-bit Windows 7 / 8 / 8.1' },
    },
  ];

  const KERNELS = [
    {
      key: 'chromium', name: 'Chromium', icon: ICONS.chromium,
      tag: { 'zh-CN': '推荐', 'en-US': 'Recommended' }, hot: true,
      sub: { 'zh-CN': '内置 Blink 内核，功能完整：标签页、下载面板、新标签页全都有', 'en-US': 'Bundled Blink kernel · full tab bar, download panel and new tab' },
    },
    {
      key: 'webview2', name: 'WebView2', icon: ICONS.webview2,
      tag: { 'zh-CN': '极致轻量', 'en-US': 'Ultra light' }, hot: false,
      sub: { 'zh-CN': '约 1 MB 原生外壳 + 系统 WebView2 运行时（Win11 内置）', 'en-US': '~1 MB native shell + system WebView2 runtime (built into Win11)' },
    },
  ];

  const state = {
    info: null,
    lang: 'zh-CN',
    mode: 'install',
    arch: 'win-x64',
    kernel: 'chromium',
    dirTouched: false,
    installDir: '',
    installing: false,
    result: null,
    installed: [],
    selectedInstall: null,
    uninstalling: false,
  };

  const $ = (id) => document.getElementById(id);
  const t = (key) => (I18N[state.lang] && I18N[state.lang][key]) || I18N['zh-CN'][key] || key;

  function variantKey() { return `${state.arch}-${state.kernel}`; }
  function pkgFor(arch, kernel) {
    const pkgs = (state.info && state.info.packages) || {};
    return pkgs[`${arch}-${kernel}`] || null;
  }
  function fmtMB(bytes) {
    if (!bytes && bytes !== 0) return '0 MB';
    const mb = bytes / 1048576;
    return mb >= 100 ? mb.toFixed(0) + ' MB' : mb.toFixed(1) + ' MB';
  }
  function fmtSizeCompact(bytes) {
    const mb = bytes / 1048576;
    return mb >= 100 ? Math.round(mb) : mb.toFixed(1);
  }

  function applyStaticI18n() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.title = t(el.getAttribute('data-i18n-title'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = t(el.getAttribute('data-i18n-placeholder'));
    });
    $('lang-btn').textContent = state.lang === 'zh-CN' ? 'EN' : '中文';
    renderSources();
  }

  /** 下载源下拉框：自动 / Gitee / GitHub（由主进程提供的 SOURCES 生成，用户自己选） */
  function renderSources() {
    const sel = $('source-select');
    if (!sel) return;
    const srcs = (state.info && Array.isArray(state.info.sources) && state.info.sources) || [];
    const gitee = srcs.find((u) => /gitee\.com/i.test(u)) || '';
    const github = srcs.find((u) => /github\.com/i.test(u)) || '';
    const prev = sel.value;
    const opts = [['', t('source.auto')]];
    if (gitee) opts.push([gitee, t('source.gitee')]);
    if (github) opts.push([github, t('source.github')]);
    sel.innerHTML = '';
    for (const [val, label] of opts) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      sel.appendChild(o);
    }
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
  }

  function defaultFolder() {
    const arch = ARCHS.find((a) => a.key === state.arch) || ARCHS[0];
    const kernel = KERNELS.find((k) => k.key === state.kernel) || KERNELS[0];
    return `${kernel.name} ${arch.folder}`;
  }
  function updateDefaultDir() {
    if (state.dirTouched) return;
    const root = (state.info && state.info.defaultRoot) || 'D:\\Go Explorer';
    state.installDir = `${root.replace(/[\\/]+$/, '')}\\${defaultFolder()}`;
    $('dir-input').value = state.installDir;
  }

  function updateSummary() {
    const el = $('foot-summary');
    if (!el) return;
    if (state.mode !== 'install') { el.textContent = ''; return; }
    const a = ARCHS.find((x) => x.key === state.arch);
    const k = KERNELS.find((x) => x.key === state.kernel);
    const pkg = pkgFor(state.arch, state.kernel);
    const sizeTxt = pkg ? t('size.about').replace('{size}', fmtSizeCompact(pkg.size)) : '';
    const parts = [];
    if (k) parts.push(k.name);
    if (a) parts.push(a.title[state.lang]);
    if (sizeTxt) parts.push(sizeTxt);
    el.innerHTML = `${t('foot.selected')}<b>${parts.join(' · ')}</b>`;
  }

  function renderArchCards() {
    const wrap = $('arch-cards');
    wrap.innerHTML = '';
    for (const a of ARCHS) {
      const archAvail = KERNELS.some((k) => pkgFor(a.key, k.key));
      const el = document.createElement('div');
      el.className = 'card' + (state.arch === a.key ? ' selected' : '') + (archAvail ? '' : ' disabled');
      el.dataset.arch = a.key;
      el.innerHTML = `
        <span class="card-icon">${a.icon}</span>
        <span class="card-body">
          <span class="card-title">${a.title[state.lang]}${archAvail ? '' : `<span class="tag">${state.lang === 'zh-CN' ? '暂未提供' : 'Unavailable'}</span>`}</span>
          <span class="card-sub">${a.sub[state.lang]}</span>
        </span>
        <span class="card-check"></span>`;
      if (!archAvail) { wrap.appendChild(el); continue; }
      el.addEventListener('click', () => {
        if (state.arch === a.key) return;
        state.arch = a.key;
        ensureKernelAvailable();
        renderArchCards();
        renderKernelCards();
        updateDefaultDir();
        updateSummary();
        hideMsg();
      });
      wrap.appendChild(el);
    }
  }

  function ensureKernelAvailable() {
    if (!pkgFor(state.arch, state.kernel)) {
      const first = KERNELS.find((k) => pkgFor(state.arch, k.key));
      if (first) state.kernel = first.key;
    }
  }

  function renderKernelCards() {
    const wrap = $('kernel-cards');
    wrap.innerHTML = '';
    for (const k of KERNELS) {
      const pkg = pkgFor(state.arch, k.key);
      const available = !!pkg;
      const el = document.createElement('div');
      el.className = 'card' + (state.kernel === k.key ? ' selected' : '') + (available ? '' : ' disabled');
      el.dataset.kernel = k.key;
      let sub = k.sub[state.lang];
      if (!available) {
        sub = state.lang === 'zh-CN'
          ? '当前版本未提供该内核（仅提供 Chromium x64）'
          : 'Not offered in this release (Chromium x64 only)';
      }
      const sizeLine = available ? `<span class="card-meta"><span class="card-size">${t('size.about').replace('{size}', fmtSizeCompact(pkg.size))}</span></span>` : '';
      el.innerHTML = `
        <span class="card-icon">${k.icon}</span>
        <span class="card-body">
          <span class="card-title">${k.name}<span class="tag${k.hot ? ' hot' : ''}">${available ? k.tag[state.lang] : (state.lang === 'zh-CN' ? '不支持' : 'Unavailable')}</span></span>
          <span class="card-sub">${sub}</span>
          ${sizeLine}
        </span>
        <span class="card-check"></span>`;
      if (available) {
        el.addEventListener('click', () => {
          if (state.kernel === k.key) return;
          state.kernel = k.key;
          renderArchCards();
          renderKernelCards();
          updateDefaultDir();
          updateSummary();
          hideMsg();
        });
      }
      wrap.appendChild(el);
    }
  }

  function showStep(name) {
    document.querySelectorAll('.step').forEach((s) => s.classList.remove('active'));
    $(`step-${name}`).classList.add('active');
  }
  function showError(msg) {
    $('ok-box').classList.add('hidden');
    const box = $('err-box');
    box.textContent = t('err.prefix') + msg;
    box.classList.remove('hidden');
  }
  function showOk(msg) {
    $('err-box').classList.add('hidden');
    const box = $('ok-box');
    box.textContent = msg;
    box.classList.remove('hidden');
  }
  function hideMsg() {
    $('err-box').classList.add('hidden');
    $('ok-box').classList.add('hidden');
  }

  function setBar(pct) {
    const p = Math.max(0, Math.min(100, pct));
    $('bar-fill').style.width = p + '%';
    $('p-percent').textContent = Math.round(p) + '%';
  }

  /** 进度步骤条：active = 当前阶段，done = 已完成 */
  function setTrack(phase) {
    const order = ['download', 'verify', 'extract'];
    const idx = phase === 'connecting' || phase === 'download' ? 0 : phase === 'verify' ? 1 : phase === 'extract' ? 2 : phase === 'done' ? 3 : 0;
    order.forEach((name, i) => {
      const el = $(`st-${name}`);
      if (!el) return;
      el.classList.toggle('done', i < idx);
      el.classList.toggle('active', i === idx);
    });
  }

  function applyProgress(p) {
    const kernelMeta = KERNELS.find((k) => k.key === state.kernel);
    const archMeta = ARCHS.find((a) => a.key === state.arch);
    const label = `${kernelMeta ? kernelMeta.name : ''} · ${archMeta ? archMeta.title[state.lang] : ''}`;
    const pkg = pkgFor(state.arch, state.kernel);
    $('p-title').textContent = `${t('progress.downloading')} ${label}`;
    $('p-file').textContent = pkg ? pkg.file : '';
    setTrack(p.phase);
    if (p.phase === 'connecting') {
      $('p-status').textContent = `${t('progress.connecting')} ${p.url || ''}`;
      setBar(0);
      $('p-detail').textContent = '';
    } else if (p.phase === 'download') {
      const pct = p.total ? (p.got / p.total) * 100 : 0;
      setBar(pct);
      const speed = p.speed ? ` · ${fmtMB(p.speed)}/s` : '';
      $('p-detail').textContent = `${fmtMB(p.got)} / ${p.total ? fmtMB(p.total) : '?'}${speed}`;
      $('p-status').textContent = p.cached ? t('progress.cached') : (p.url || '');
    } else if (p.phase === 'verify') {
      setBar(100);
      $('p-status').textContent = t('progress.verifying');
    } else if (p.phase === 'extract') {
      setBar(p.percent || 0);
      $('p-detail').textContent = t('progress.extracting');
      $('p-status').textContent = state.installDir;
    } else if (p.phase === 'done') {
      setBar(100);
    }
  }

  async function startInstall() {
    if (state.installing) return;
    hideMsg();
    if (!pkgFor(state.arch, state.kernel)) { showError('variant not available'); return; }
    if (!state.installDir) { showError('install dir empty'); return; }
    state.installing = true;
    $('install-btn').disabled = true;
    setBar(0);
    $('p-detail').textContent = '';
    $('p-status').textContent = '';
    setTrack('connecting');
    showStep('progress');
    const res = await window.setup.install({
      variant: variantKey(),
      dir: state.installDir,
      desktopShortcut: $('shortcut-check').checked,
      startMenuShortcut: $('startmenu-check').checked,
      source: $('source-select') ? $('source-select').value : '',
    });
    state.installing = false;
    $('install-btn').disabled = false;
    if (res && res.ok) {
      state.result = res;
      $('done-path').textContent = res.dir;
      showStep('done');
    } else if (res && res.canceled) {
      $('cancel-btn').textContent = t('progress.cancel');
      showStep('choose');
    } else {
      $('cancel-btn').textContent = t('progress.cancel');
      showStep('choose');
      setMode('install');
      showError((res && res.error) || 'unknown error');
    }
  }

  // ---------- 卸载 ----------
  async function loadInstalled() {
    try { state.installed = (await window.setup.listInstalled()) || []; } catch (_) { state.installed = []; }
    if (state.selectedInstall && !state.installed.some((i) => i.dir === state.selectedInstall)) state.selectedInstall = null;
    renderInstalled();
  }

  function kernelOfVariant(variant) {
    if (String(variant).includes('webview2')) return 'webview2';
    return 'chromium';
  }

  function renderInstalled() {
    const wrap = $('installed-list');
    wrap.innerHTML = '';
    if (!state.installed.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = t('uninstall.empty');
      wrap.appendChild(empty);
    } else {
      for (const item of state.installed) {
        const el = document.createElement('div');
        el.className = 'card' + (state.selectedInstall === item.dir ? ' selected' : '');
        el.dataset.dir = item.dir;
        const iconKey = kernelOfVariant(item.variant);
        const icon = ICONS[iconKey] || ICONS.chromium;
        el.innerHTML = `
          <span class="card-icon">${icon}</span>
          <span class="card-body">
            <span class="card-title">${item.label || item.variant || 'Go Explorer'}<span class="tag">${item.version || ''}</span></span>
            <span class="card-sub">${item.dir}</span>
          </span>
          <span class="card-check"></span>`;
        el.addEventListener('click', () => {
          state.selectedInstall = item.dir;
          renderInstalled();
          hideMsg();
        });
        wrap.appendChild(el);
      }
    }
    $('uninstall-btn').disabled = !state.selectedInstall;
  }

  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    $('pane-install').classList.toggle('active', mode === 'install');
    $('pane-uninstall').classList.toggle('active', mode === 'uninstall');
    $('install-btn').classList.toggle('hidden', mode !== 'install');
    $('foot-checks').classList.toggle('hidden', mode !== 'install');
    $('uninstall-btn').classList.toggle('hidden', mode !== 'uninstall');
    hideMsg();
    updateSummary();
    if (mode === 'uninstall') loadInstalled();
  }

  async function startUninstall() {
    if (state.uninstalling) return;
    if (!state.selectedInstall) { showError(t('uninstall.selectFirst')); return; }
    hideMsg();
    state.uninstalling = true;
    $('uninstall-btn').disabled = true;
    const dir = state.selectedInstall;
    const res = await window.setup.uninstall(dir);
    state.uninstalling = false;
    if (res && res.ok) {
      state.selectedInstall = null;
      await loadInstalled();
      showOk(t('uninstall.done') + dir);
    } else if (res && res.canceled) {
      renderInstalled();
    } else {
      renderInstalled();
      showError((res && res.error) || 'unknown error');
    }
  }

  async function boot() {
    try {
      state.info = await window.setup.info();
    } catch (_) {
      state.info = { version: '1.0.0-beta.1', packages: {}, defaultRoot: 'D:\\Go Explorer' };
    }
    const rawVer = state.info.version || '1.0.0-beta.1';
    const ver = /beta/i.test(rawVer) ? rawVer.replace(/-?beta(\.\d+)?/i, ' Beta').trim() : rawVer + ' Beta';
    $('ver-pill').textContent = ver;

    state.arch = 'win-x64';
    state.kernel = 'chromium';
    ensureKernelAvailable();

    applyStaticI18n();
    renderArchCards();
    renderKernelCards();
    updateDefaultDir();
    updateSummary();

    $('browse-btn').addEventListener('click', async () => {
      const picked = await window.setup.chooseDir(state.installDir);
      if (picked) {
        state.installDir = picked;
        state.dirTouched = true;
        $('dir-input').value = picked;
      }
    });
    $('install-btn').addEventListener('click', startInstall);
    $('uninstall-btn').addEventListener('click', startUninstall);
    $('refresh-btn').addEventListener('click', () => { hideMsg(); loadInstalled(); });
    $('browse-uninstall-btn').addEventListener('click', async () => {
      hideMsg();
      const picked = await window.setup.chooseDir((state.info && state.info.defaultRoot) || 'D:\\');
      if (!picked) return;
      state.uninstalling = true;
      $('uninstall-btn').disabled = true;
      const res = await window.setup.uninstall(picked);
      state.uninstalling = false;
      await loadInstalled();
      if (res && res.ok) showOk(t('uninstall.done') + picked);
      else if (res && !res.canceled) showError(res.error || 'unknown error');
      else renderInstalled();
    });
    $('cancel-btn').addEventListener('click', () => {
      if (!state.installing) { showStep('choose'); return; }
      $('cancel-btn').textContent = t('progress.canceling');
      window.setup.cancel();
    });
    $('finish-btn').addEventListener('click', async () => {
      if ($('launch-check').checked && state.result) {
        await window.setup.launch(state.result.exePath, state.result.dir);
      }
      window.setup.close();
    });
    document.querySelectorAll('.mode-tab').forEach((b) => {
      b.addEventListener('click', () => setMode(b.dataset.mode));
    });
    $('lang-btn').addEventListener('click', () => {
      state.lang = state.lang === 'zh-CN' ? 'en-US' : 'zh-CN';
      $('cancel-btn').textContent = t('progress.cancel');
      applyStaticI18n();
      renderArchCards();
      renderKernelCards();
      renderInstalled();
      updateSummary();
      hideMsg();
    });
    $('min-btn').addEventListener('click', () => window.setup.minimize());
    $('close-btn').addEventListener('click', () => window.setup.close());
    $('dir-input').addEventListener('focus', (e) => e.target.blur());
    window.setup.onProgress(applyProgress);

    // 调试定位：?arch=win-x86&kernel=webview2&mode=uninstall
    const q = new URLSearchParams(location.search);
    if (q.get('arch') && ARCHS.some((a) => a.key === q.get('arch'))) state.arch = q.get('arch');
    if (q.get('kernel') && KERNELS.some((k) => k.key === q.get('kernel'))) state.kernel = q.get('kernel');
    ensureKernelAvailable();
    renderArchCards();
    renderKernelCards();
    updateDefaultDir();
    updateSummary();
    if (q.get('source') && $('source-select')) {
      const want = q.get('source').toLowerCase();
      const sel = $('source-select');
      const hit = Array.from(sel.options).find((o) => o.value && (o.value.toLowerCase().includes(want) || (want === 'gitee' && /gitee/i.test(o.value)) || (want === 'github' && /github/i.test(o.value))));
      if (hit) sel.value = hit.value;
    }
    if (q.get('mode') === 'uninstall') setMode('uninstall');
  }

  boot();
})();
