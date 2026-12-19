/**
 * 演示操作自动录制（仅在 GOEXPLORER_DEMO=1 且设置 GOEXPLORER_DEMO_OUT 时由主进程加载）
 * 用 webContents.capturePage 逐帧采集界面层与网页视图，附带字幕与光标轨迹，交由外部合成 MP4。
 */
const { app, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports.run = async function run(ctx) {
  const outDir = process.env.GOEXPLORER_DEMO_OUT;
  fs.mkdirSync(outDir, { recursive: true });
  const getWin = ctx.getWin;
  const js = (code) => {
    try {
      const w = getWin();
      if (!w || w.isDestroyed()) return Promise.resolve(null);
      return w.webContents.executeJavaScript(code, true).catch(() => null);
    } catch (_) { return Promise.resolve(null); }
  };

  const state = { caption: 'Go Explorer', cursor: { x: 1200, y: 40 } };
  const frames = [];
  let running = true;
  let sizes = null;

  // ---------- 逐帧采集 ----------
  const captureLoop = (async () => {
    const start = Date.now();
    let n = 0;
    while (running) {
      const t0 = Date.now();
      try {
        let panelOpen = false;
        const flag = await js("(() => { const d = document.querySelector('#download-panel'); const s = document.querySelector('#settings-panel'); return (!(d && d.classList.contains('hidden'))) || (!(s && s.classList.contains('hidden'))); })()");
        panelOpen = !!flag;
        const w = getWin();
        if (!w || w.isDestroyed()) break;
        const tab = ctx.getActive();
        const uiP = w.webContents.capturePage();
        const canView = !panelOpen && tab && tab.view && !tab.view.webContents.isDestroyed();
        const vP = canView ? tab.view.webContents.capturePage().catch(() => null) : Promise.resolve(null);
        const [ui, v] = await Promise.all([uiP, vP]);
        if (ui && !ui.isEmpty()) {
          const id = String(n).padStart(5, '0');
          fs.writeFileSync(path.join(outDir, `u_${id}.png`), ui.toPNG());
          const uiSize = ui.getSize();
          let hasView = false;
          let viewSize = null;
          if (v && !v.isEmpty()) {
            viewSize = v.getSize();
            if (viewSize.width > 4 && viewSize.height > 4) {
              fs.writeFileSync(path.join(outDir, `v_${id}.png`), v.toPNG());
              hasView = true;
            }
          }
          if (!sizes) sizes = { ui: uiSize, view: viewSize };
          frames.push({
            i: n,
            t: Date.now() - start,
            panel: panelOpen,
            hasView,
            caption: state.caption,
            cursor: [Math.round(state.cursor.x), Math.round(state.cursor.y)],
          });
          n++;
        }
      } catch (_) { /* 单帧失败忽略 */ }
      await sleep(Math.max(20, 80 - (Date.now() - t0)));
    }
    fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify({ sizes, frames }, null, 1));
  })();

  // ---------- 操作辅助 ----------
  async function moveTo(x, y, dur = 260) {
    const from = { ...state.cursor };
    const steps = Math.max(1, Math.round(dur / 30));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      state.cursor = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
      await sleep(30);
    }
  }

  async function click(sel, opts = {}) {
    const r = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    if (!r) { console.warn('[demo] 未找到元素:', sel); return false; }
    await moveTo(r.x, r.y);
    await sleep(opts.wait != null ? opts.wait : 130);
    await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) el.click(); })()`);
    await sleep(opts.after != null ? opts.after : 230);
    return true;
  }

  async function setText(sel, text, perMs = 110) {
    for (let i = 1; i <= text.length; i++) {
      await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) { el.focus(); el.value = ${JSON.stringify(text.slice(0, i))}; el.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
      await sleep(perMs);
    }
  }

  async function setSelect(sel, value) {
    await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) { el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
    await sleep(300);
  }

  async function waitViewLoaded(timeout = 9000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const tab = ctx.getActive();
      if (tab && tab.view && !tab.view.webContents.isDestroyed()) {
        try {
          if (!tab.view.webContents.isLoading()) {
            await sleep(450);
            if (!tab.view.webContents.isLoading()) return true;
          }
        } catch (_) { /* ignore */ }
      }
      await sleep(150);
    }
    return false;
  }

  // ---------- 演示流程 ----------
  try {
    await sleep(2200);
    state.caption = '① 启动默认打开内嵌新标签页 · 简洁、清爽';

    // 搜索：点地址栏 → 输入关键词 → 回车
    await sleep(1200);
    state.caption = '② 地址栏输入关键词，回车即用所选搜索引擎';
    await click('#omnibox');
    await setText('#omnibox', 'Go语言', 130);
    await sleep(350);
    await js("document.querySelector('#omnibox').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))");
    await sleep(350);
    state.caption = '③ 内置 Chromium 内核 · 真实网页渲染';
    await waitViewLoaded(9000);
    await sleep(1400);

    // 下载面板：自动读取剪贴板链接 → 一键下载
    const demoUrl = 'https://speed.cloudflare.com/__down?bytes=60000000';
    try { clipboard.writeText(demoUrl); } catch (_) {}
    state.caption = '④ 点击下载 → 打开下载面板（原生网页视图自动让位，不被遮挡）';
    await click('#btn-download');
    await sleep(1300);
    state.caption = '⑤ 自动识别剪贴板里的下载链接，点「下载」交给 Go 服务';
    // 若系统剪贴板在锁屏会话下不可读，则直接填入链接，保证演示完整
    const filled = await js("(() => { const el = document.querySelector('#dl-url-input'); return el ? el.value : ''; })()");
    if (!filled) await setText('#dl-url-input', demoUrl, 15);
    await sleep(1400);
    await click('#dl-start-btn', { after: 300 });
    await sleep(2000);
    state.caption = '⑥ Go 多连接分块并行下载 · 实时进度与速度';
    await sleep(2600);
    state.caption = '⑥ 下载完成自动入库 · 可暂停 / 续传 / 打开文件夹';
    await sleep(1800);

    // 图片另存为询问
    await js("showSaveAsk('wallpaper-4k.png')");
    state.caption = '⑦ 图片「另存为」先询问：打开 / 另存为… / 保存';
    await sleep(2700);
    await click('#save-ask-cancel');
    await sleep(500);

    state.caption = '⑧ 关闭下载面板，回到网页';
    await click('#download-close');
    await sleep(900);

    // 设置面板
    state.caption = '⑨ 设置：侧滑卡片式面板，风格与整体统一';
    await click('#btn-settings');
    await sleep(1600);
    state.caption = '⑩ 搜索引擎：内置 15+ 常用引擎（已排除 360/搜狗/2345）';
    await click('.sp-nav-item[data-section="search"]');
    await sleep(1700);
    state.caption = '⑪ 外观：浅色 / 深色 / 跟随系统 即时切换';
    await click('.sp-nav-item[data-section="appearance"]');
    await sleep(650);
    await setSelect('#set-theme', 'dark');
    await sleep(1200);
    await setSelect('#set-theme', 'light');
    await sleep(800);
    state.caption = '⑫ 界面语言：简体中文 ↔ English 一键切换';
    await click('.sp-nav-item[data-section="general"]');
    await sleep(550);
    await setSelect('#set-language', 'en-US');
    await sleep(1900);
    await setSelect('#set-language', 'zh-CN');
    await sleep(1200);
    state.caption = '⑬ 渲染引擎：Chromium 内嵌 + 本机 Chrome / Edge / Firefox';
    await click('.sp-nav-item[data-section="engine"]');
    await sleep(1700);

    // 新建标签页立即激活
    state.caption = '⑭ 关闭设置，点「＋」新建标签页并立即激活到前台';
    await click('#settings-close');
    await sleep(700);
    await click('#new-tab');
    await sleep(2300);
    state.caption = '⑮ 新标签页：快捷方式可自定义，图标取自网站自身 favicon';
    await sleep(2000);

    state.caption = 'Go Explorer · 简洁 · 轻量 · 多内核 · 高速下载';
    await sleep(1800);
  } catch (err) {
    console.error('[demo] 流程异常:', err && err.message);
  }

  running = false;
  await captureLoop;
  console.log('[demo] 录制完成，帧数:', frames.length);
  await sleep(200);
  app.quit();
};
