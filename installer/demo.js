/**
 * 安装向导操作演示自动录制
 * 仅在 GOEXPLORER_SETUP_DEMO_OUT 设置时由主进程加载：
 *   GOEXPLORER_SETUP_DEMO_OUT=<帧输出目录>  GOEXPLORER_SETUP_DEMO_DIR=<演示安装根目录>
 * 用 webContents.capturePage 逐帧采集界面 + 字幕 + 光标轨迹，交由 compose 脚本合成 MP4。
 */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports.run = async function run({ win }) {
  const outDir = process.env.GOEXPLORER_SETUP_DEMO_OUT;
  fs.mkdirSync(outDir, { recursive: true });
  const js = (code) => win.webContents.executeJavaScript(code, true).catch(() => null);

  const state = { caption: 'Go Explorer 1.0.0 Beta', cursor: { x: 500, y: 420 } };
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
        const w = win;
        if (!w || w.isDestroyed()) break;
        const img = await w.webContents.capturePage();
        if (img && !img.isEmpty()) {
          const id = String(n).padStart(5, '0');
          fs.writeFileSync(path.join(outDir, `u_${id}.png`), img.toPNG());
          const sz = img.getSize();
          if (!sizes) {
            const css = await js('({ w: window.innerWidth, h: window.innerHeight })');
            sizes = { ui: { width: sz.width, height: sz.height }, css: css || { w: 960, h: 700 }, view: null };
          }
          frames.push({
            i: n,
            t: Date.now() - start,
            panel: false,
            hasView: false,
            caption: state.caption,
            cursor: [Math.round(state.cursor.x), Math.round(state.cursor.y)],
          });
          n++;
        }
      } catch (_) { /* 单帧失败忽略 */ }
      await sleep(Math.max(10, 70 - (Date.now() - t0)));
    }
    fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify({ sizes, frames }, null, 1));
  })();

  // ---------- 操作辅助 ----------
  async function moveTo(x, y, dur = 280) {
    const from = { ...state.cursor };
    const steps = Math.max(1, Math.round(dur / 30));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      state.cursor = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
      await sleep(30);
    }
  }

  async function rectOf(sel) {
    return js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  }

  async function click(sel, opts = {}) {
    const r = await rectOf(sel);
    if (!r) { console.warn('[setup-demo] 未找到元素:', sel); return false; }
    await moveTo(r.x, r.y, opts.move != null ? opts.move : 280);
    await sleep(opts.wait != null ? opts.wait : 140);
    await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) el.click(); })()`);
    await sleep(opts.after != null ? opts.after : 260);
    return true;
  }

  async function waitFor(sel, timeout = 240000, interval = 150) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await js(`!!document.querySelector(${JSON.stringify(sel)})`)) return true;
      await sleep(interval);
    }
    return false;
  }

  const CAP = {
    intro: '① Go Explorer 1.0.0 Beta · 一个安装向导：选系统、选内核，在线下载安装，也能一键卸载',
    kernel: '② 两种内核按需选：Chromium（内置 Blink，推荐）· WebView2（极致轻量）',
    arch: '③ 三种平台覆盖广：x64 · x86 32 位（Win7~Win11 通用）· Win7/8 兼容 x64',
    dl: '④ 点击「下载并安装」：自动从 Gitee / GitHub 拉取对应版本，超过 100MB 的包在 Gitee 上分卷下载并自动拼接',
    verify: '⑤ SHA-256 校验通过 → 自动解压到安装目录（全部在所选目录内完成，不写系统盘）',
    done: '⑥ 安装完成！每个版本自带内核，不依赖电脑上已装的浏览器',
    uninstallList: '⑦ 切到「卸载」页：自动列出已安装的版本',
    uninstallAction: '⑧ 选中版本 → 「卸载所选」：结束进程、删除程序文件、安装记录、桌面与开始菜单快捷方式',
    uninstallDone: '⑨ 卸载完成，目录已清除干净',
    outro: 'Go Explorer 1.0.0 Beta · 多架构 × 双内核 · 一个安装向导搞定安装与卸载',
  };

  // ---------- 演示流程 ----------
  try {
    await sleep(1600);
    state.caption = CAP.intro;
    await sleep(2600);

    // 展示两张内核卡片：WebView2 → Chromium（选回 Chromium 以演示真实下载）
    state.caption = CAP.kernel;
    await click('#kernel-cards .card[data-kernel="webview2"]', { after: 1400 });
    await click('#kernel-cards .card[data-kernel="chromium"]', { after: 700 });

    // 展示平台卡片：x86 → win7x64 → x64（选回 x64 以演示真实下载）
    state.caption = CAP.arch;
    await click('#arch-cards .card[data-arch="win-x86"]', { after: 1200 });
    await click('#arch-cards .card[data-arch="win7x64"]', { after: 1200 });
    await click('#arch-cards .card[data-arch="win-x64"]', { after: 800 });

    state.caption = CAP.dl;
    await click('#install-btn', { after: 500 });
    await waitFor('#step-progress.active', 8000);

    // 下载中：等到真正开始有进度
    for (let i = 0; i < 200; i++) {
      const pct = await js("(() => { const el = document.querySelector('#p-percent'); return el ? el.textContent : ''; })()");
      if (pct && pct !== '0%') break;
      await sleep(100);
    }
    await sleep(2200);

    // 等待解压/校验阶段 → 再等待完成
    let verifySet = false;
    const tw = Date.now();
    while (Date.now() - tw < 240000) {
      const st = await js("(() => { const d = document.querySelector('#step-done'); if (d && d.classList.contains('active')) return 'done'; const pd = document.querySelector('#p-detail'); const p = document.querySelector('#p-title'); return ((p && p.textContent) || '') + '|' + ((pd && pd.textContent) || ''); })()");
      if (st === 'done') break;
      if (!verifySet && /解压|extract/i.test(st || '')) { state.caption = CAP.verify; verifySet = true; }
      await sleep(150);
    }
    state.caption = CAP.done;
    await sleep(1800);

    // 取消勾选「立即启动」，点完成回到选择页
    await click('#launch-check', { after: 500 });
    await click('#finish-btn', { after: 900 });
    await waitFor('#step-choose.active', 5000);

    // 卸载演示
    state.caption = CAP.uninstallList;
    await click('.mode-tab[data-mode="uninstall"]', { after: 1100 });
    await waitFor('#installed-list .card', 6000);
    await sleep(1400);
    state.caption = CAP.uninstallAction;
    await click('#installed-list .card', { after: 1100 });
    await click('#uninstall-btn', { after: 600 });
    // 等待卸载完成（列表清空且出现 ok-box）
    for (let i = 0; i < 150; i++) {
      const ok = await js("(() => { const b = document.querySelector('#ok-box'); return b && !b.classList.contains('hidden'); })()");
      if (ok) break;
      await sleep(150);
    }
    state.caption = CAP.uninstallDone;
    await sleep(2400);
    state.caption = CAP.outro;
    await sleep(2600);
  } catch (err) {
    console.error('[setup-demo] 流程异常:', err && err.message);
  }

  running = false;
  await captureLoop;
  console.log('[setup-demo] 录制完成，帧数:', frames.length);
  await sleep(200);
  app.quit();
};
