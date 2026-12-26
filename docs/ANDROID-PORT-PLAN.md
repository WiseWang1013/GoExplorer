# Go Explorer 安卓版可行方案

> 文档版本：v1.0（2026-12-26）
> 对应桌面版：Go Explorer 1.0.0-beta.5（Electron 45 / Chromium，Win x64 / x86 / Win7 x64）
> 适用范围：Android 手机 / 平板，单机本地浏览器（非云浏览器）
> 结论：**可行**。推荐「原生 Kotlin 外壳 + Android System WebView（Chromium 内核）+ 复用现有 Web 资产与 Go 下载核心」的路线，先做 MVP 再逐级补齐插件与磁力下载。

---

## 1. 结论摘要（先看这里）

| 问题 | 结论 |
|---|---|
| 能不能做安卓版？ | 能。Electron 不支持 Android，但桌面版 80% 的“内容型资产”（搜索引擎表、图标、新标签页、查看器插件、JSON 数据格式、Go 下载核心）可以复用 |
| 推荐技术路线 | **Kotlin + Jetpack Compose 原生外壳 + Android System WebView 多标签**（内核为 Chromium/Blink，和桌面版同源） |
| 为什么不用 Electron / CEF / 自编译 Chromium | Electron 无 Android 版；CEF 安卓版早已停更；自编译 Chromium 是专业浏览器团队量级的工作，不适合当前规模 |
| 为什么不选 GeckoView | GeckoView 是完整引擎且支持 WebExtension，但内核不是 Chromium、包体 +40MB、需要自己维护引擎更新；只作为“必须原生扩展体系”时的备选 |
| 下载 / 磁力怎么做 | 第一步 Kotlin(OkHttp) 做 HTTP 多线程下载；磁力复用现有 Go 代码（`anacrolix/torrent`，纯 Go 无 CGO），用 `gomobile bind` 打成 AAR 集成 |
| 插件能不能用 | 能。现有 8 个查看类插件的逻辑都在 JS/HTML 层，可直接放到 WebView 查看器壳里运行；宿主 `api.*` 用 Kotlin 桥接实现 |
| 数据放哪里 | 用户数据（配置/书签/历史/插件/下载）全部放应用专属外部目录 `Android/data/com.goexplorer.app/files/data/`，结构与桌面版 `data/` 一致，支持 zip 导出导入；**注意：WebView 内核自己的缓存/配置由 Android 强制放在系统沙盒内，无法迁移（详见 §5.5）** |
| 安装包多大 | 预估 arm64 单 ABI 约 12–25 MB（不含 Go 库）或 25–40 MB（含 Go 磁力库，可裁剪） |
| 周期 | MVP（可日常上网）约 5–6 周；对齐桌面主要功能约 10–13 周（1 名 Android + 0.5 名前端/JS + 0.5 名 Go） |

---

## 2. 现状盘点：桌面上有什么、安卓能复用多少

| 桌面模块 | 位置 | 安卓复用度 | 复用方式 |
|---|---|---|---|
| 31 个搜索引擎 + `buildSearchURL` | `src/shared/search-engines.js` | ★★★★★ 直接复用 | 抽成平台无关的 `search-engines.json`，Kotlin 与 JS 共用；图标 `assets/engines/` 直接打包进 assets |
| 品牌图标 | `D:\GoExplorer.png` / `assets/app.ico` | ★★★★★ | 脚本生成 Android 自适应图标（mipmap anydpi + 各密度 PNG）+ 启动页图标 |
| 界面配色 / 设计 token | `src/renderer/styles.css` | ★★★★ | 变量表映射到 Compose `ColorScheme`（浅/深两套，跟随系统或浏览器主题） |
| i18n 文案 | `src/shared/i18n.js` | ★★★★ | 导出为 JSON（zh/en），Compose `strings.xml` 或运行时读取 JSON |
| 新标签页模板 | `src/shared/newtab-template.js` | ★★★★ | 在 WebView 里用 `WebViewAssetLoader` 加载；搜索跳转走 JS 桥实时取默认引擎 |
| 数据格式 | `data/config.json`、`bookmarks.json`、`history.json`、`downloads.json`、`plugins-state.json` | ★★★★★ | 字段完全兼容，可直接导入桌面版 `data/` 做迁移/备份 |
| 插件包格式与仓库 | `plugin.json` + zip、`registry.json`、`go-explorer-plugins` | ★★★★ | 包格式、校验、安装流程照搬；`api.*` 需要 Android 桥接层 |
| 8 个查看类插件 | `view-html/pdf/svg/image/markdown/json/text/media` | ★★★★ | 它们只用 `api.viewer.open/pickFile` + DOM 渲染，放进 Android 的 `viewer.html` 容器即可运行（PDF 用 pdf.js，媒体用 `<video>/<audio>`） |
| 插件 `copy-link-md` / `page-dark` | 同上 | ★★★★ | `navigator.clipboard` 需桥接；`page-dark` 注入 CSS 到当前页可用 `evaluateJavascript` |
| Go 下载服务 | `download-service/`（REST + 多线程 + magnet） | ★★★☆ | HTTP 下载能力可先 Kotlin 重写（更省事）；磁力（`anacrolix/torrent`）用 `gomobile bind` 复用 |
| Electron 主进程 | `src/main/index.js`、`plugins.js`、`zip.js`、`updater.js` | ★ 不可复用 | Android 原生重写（窗口/标签/弹窗/下载/插件宿主/更新） |
| 原生安装向导 | `installer/native` | — | Android 不需要，改为 APK 安装 + 应用内更新 |
| 自动更新 | `updater.js` + Release manifest | ★★★ | 复用“检查 Release 附件 + 校验 sha256”的思路，下载 APK 后调系统安装器 |

**一句话**：桌面版是“Chromium + HTML 界面 + JS 插件 + Go 下载”，安卓版是“WebView(Chromium) + 原生界面 + 同一套 JS 插件 + 同一套 Go 下载核心”，产品逻辑和数据可以延续，只有“外壳”换掉。

---

## 3. 技术路线对比与选型

| 方案 | 内核 | 开发成本 | 与桌面同源 | 插件/扩展 | 包体 | 主要风险 | 结论 |
|---|---|---|---|---|---|---|---|
| **A. 原生外壳 + System WebView** | 系统 WebView（Chromium/Blink） | 中 | 高（Blink + 同套 JS 插件） | 自研 JS 插件体系（现成） | 12–40 MB | 低端机 WebView 版本旧；无系统级扩展 | **推荐** |
| B. GeckoView | Gecko | 中高 | 低（非 Chromium） | 可用 WebExtension，但现有插件不兼容 | +40–60 MB | 需自管引擎更新；现有插件体系要重写 | 备选 |
| C. Capacitor / Cordova 套壳 | System WebView | 低 | 中 | 弱，多 WebView/多标签管理别扭 | 小 | 浏览器级交互（多标签、地址栏、下载、弹窗）难做 | 不采用 |
| D. 自编译 Chromium for Android | Chromium | 极高 | 最高 | 可做 Chrome 级产品 | 100 MB+ | 需要长期跟进 Chromium 安全更新，非小团队可承受 | 不采用 |
| E. Electron / CEF 套壳 | — | — | — | — | — | Electron 无 Android 版；CEF 安卓版已废弃 | 不可行 |

**选 A 的理由**：Android System WebView 由系统/Play 商店持续更新（本就是 Chromium/Blink），和桌面版渲染行为一致；不额外带引擎，包体小；`WebView` 提供导航、文件选择、下载监听、权限请求、多窗口、渲染进程崩溃回调等浏览器需要的全部入口；我们需要的“插件、查看器、新标签页”都是 HTML/JS 资产，天然复用。

**需要提前知道的取舍**：
1. WebView **不支持 Chrome 扩展**，我们的插件体系继续走“自己宿主 + JS 注入”，不承诺 Chrome 网上应用店扩展。
2. WebView 没有内置 PDF 阅读器，正好由 `view-pdf` 插件（pdf.js）补齐。
3. 无法像 Electron 那样在主进程里用 CDP 全权操控每个页面；调试用 `WebView.setWebContentsDebuggingEnabled(true)` + `chrome://inspect` / adb。
4. 系统 WebView 版本碎片化：低端/老设备可能停留在较旧 Chromium，需要设最低 WebView 版本门槛与降级提示。

---

## 4. 总体架构

```
┌──────────────────────────── App（单 Activity + 若干 Dialog/Overlay）────────────────────────────┐
│  UI 层（Kotlin + Jetpack Compose）                                                                │
│  TabStrip（标签条/标签抽屉）  Toolbar（后退/前进/刷新/主页）  Omnibox（地址栏 + 搜索）              │
│  EnginePopup（搜索引擎浮层：31 项，原色图标，跟随浅/深主题）                                       │
│  PluginPopup（Edge 风格拼图面板：固定/动作/管理/更多）  Downloads / Settings / Bookmarks / History│
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│  BrowserCore（Kotlin）                                                                            │
│  TabManager（Tab 模型、WebView 池、生命周期、会话恢复）                                            │
│  WebViewClient / WebChromeClient 适配器（导航、错误页、文件选择、权限、新窗口、全屏视频）           │
│  OmniboxController（输入判定：URL / 搜索 / 关键词）   ThemeController   ShortcutController        │
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│  Bridge 层                                                                                        │
│  BaseJsBridge（@JavascriptInterface 白名单）   WebMessage 通道   PluginHost（隐藏 WebView 跑插件宿主）│
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│  Services 层                                                                                      │
│  ConfigStore  BookmarkStore  HistoryStore  SessionStore  PluginManager（registry/zip/sha256）      │
│  DownloadEngine（Kotlin OkHttp；Phase 3 接入 gomobile Go 库处理 magnet）                           │
│  UpdateChecker（GitHub/Gitee Release → APK 下载 + 校验 + 安装）                                    │
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│  Platform 适配                                                                                    │
│  SAF（文件选择/保存/导出）  MediaStore（保存到系统下载）  ForegroundService（下载/磁力）            │
│  Notification（下载进度、更新）  Intent Filter（http/https/magnet/VIEW）  FileProvider            │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
                 │                                                   │
                 ▼                                                   ▼
   assets/web/newtab.html + viewer.html + plugin-host.html      data/ 目录（与桌面同构）
   assets/shared/search-engines.json + engines/*.png            config.json / bookmarks.json / history.json
   assets/plugins/...（或运行时安装到 data/plugins）             plugins/ / downloads/ / downloads.json / sessions.json
```

### 4.1 Electron → Android 对照表

| 桌面（Electron） | 安卓（Kotlin） | 说明 |
|---|---|---|
| `BrowserWindow`（主窗口） | 单 `MainActivity`（`singleTask`） | 多窗口/分屏用系统多任务 |
| `WebContentsView`（每个标签一个） | 每个标签一个 `WebView`（放 `FrameLayout` 切显隐） | 上限建议 16–24 个，超出回收最久未用标签 |
| `popup.html` 独立无边框 `BrowserWindow` | `PopupWindow`（锚定按钮）或 `Dialog` | 原生实现，天然不会被 WebView 遮挡，也不影响页面显示 |
| `preload` + `ipcMain` / `contextBridge` | `@JavascriptInterface` 白名单桥 + `WebMessage` | 仅暴露必要方法；禁止 `addJavascriptInterface` 任意对象 |
| `app.setPath('userData', data/)` | `getExternalFilesDir(null)/data` | 见 §5.5 |
| `dialog.showOpenDialog` | `ACTION_OPEN_DOCUMENT`（SAF）+ `WebChromeClient.onShowFileChooser` | 页面 `<input type=file>` 也走这里 |
| `shell.openPath` / 打开下载文件 | `Intent.ACTION_VIEW` + `FileProvider` | 需要 `FLAG_GRANT_READ_URI_PERMISSION` |
| `download-service.exe`（Go HTTP 服务） | Kotlin `DownloadEngine`；磁力用 gomobile AAR | 本地不再需要常驻 exe |
| `autoUpdater` / 覆盖安装 | `UpdateChecker` + 下载 APK + 系统安装器 | 需要 `REQUEST_INSTALL_PACKAGES` |
| 崩溃自愈（重建 WebContentsView） | `WebViewClient.onRenderProcessGone` → 重建该标签 WebView | API 26+，与桌面思路一致 |
| 插件 `plugins.js`（主进程） | `PluginManager` + `PluginHost` WebView | 包格式与仓库协议不变 |

---

## 5. 模块设计

### 5.1 标签页与页面生命周期

- 数据模型 `Tab(id, webView, title, url, favicon, backForward, isActive, lastUsedAt)`。
- 单 Activity；页面区用 `FrameLayout` 叠加所有 WebView，切换标签只切 `visibility`；后台标签 `onPause()` + `pauseTimers` 仅全局慎用（会停掉所有页面定时器，改用单页 `onPause` + `evaluateJavascript('document.hidden')` 即可）。
- 新建标签：新标签页（`https://appassets.androidplatform.net/assets/newtab.html`）；输入地址/搜索走 `OmniboxController`。
- `target="_blank"` / `window.open`：`setSupportMultipleWindows(true)` + `WebChromeClient.onCreateWindow` → 新建标签并返回 `WebView`（或在同页打开，做成设置项）。
- 返回键：先关弹层/查看器 → 再 `webView.canGoBack()` → 否则二次确认退出。
- 会话恢复：`sessions.json` 记录标签 URL/标题/选中项，冷启动恢复（设置项可关）。
- 崩溃自愈：`onRenderProcessGone` 返回 `true` 并重建该标签的 WebView，恢复 URL；10 秒内同标签崩溃超过 3 次则显示内置错误页（同桌面逻辑）。
- 横竖屏/折叠屏：`configChanges` 自行处理，避免重建 Activity 造成页面重载；可加平板双栏（标签栏 + 内容区）。

### 5.2 地址栏与搜索引擎选择器

- **单一数据源**：新增脚本 `scripts/export-shared.js`，从 `src/shared/search-engines.js` 生成 `android/app/src/main/assets/shared/search-engines.json`（id/name/nameEn/url/icon），并把 `assets/engines/*` 复制到 Android assets；桌面构建前也跑一遍，保证 31 个引擎和图标不会两处漂移。
- `InputResolver`（Kotlin 重写 `buildSearchURL` 规则，并加单元测试对齐 JS 版）：`http(s)://` 原样、`localhost/127.0.0.1` 补 `http://`、形如域名的补 `https://`、其余按默认引擎拼接（`%s` 用 UTF-8 编码）。
- 地址栏交互：未聚焦显示当前页 URL（可折叠 host），聚焦全选；输入时显示“搜索建议/历史/书签”下拉（先历史+书签，后续可接引擎 suggest API）；有独立“搜索词”与“网址”图标提示。
- 引擎按钮：显示当前默认引擎的**官方原色图标**（`assets/engines/<icon>`）；点击弹 `PopupWindow`（宽约 280dp、圆角 14dp、阴影、可滚动、当前项高亮打勾），条目为 原色图标 + 名称 + 勾选，颜色取主题 token，浅/深色自动切换。点选后写入 `config.json` 并同步徽标，不重开页面。
- 新标签页中间搜索框：经 `window.goExplorerBridge.search(q)` 走宿主实时读取默认引擎，避免桌面版曾出现的“旧标签页仍用旧引擎”问题。

### 5.3 页面引擎适配（WebView 细节）

| 能力 | 实现 |
|---|---|
| 标题 / 图标 / 进度 | `onReceivedTitle` / `onReceivedIcon`（favicon 缓存到内存 LRU，不写磁盘也可） / `onProgressChanged` |
| 地址变化 | `doUpdateVisitedHistory`、`onPageStarted/Finished`，同步 Omnibox 与历史记录 |
| 错误页 | `onReceivedError`（主框架）+ `onReceivedHttpError`（≥400 可显示内置错误页，带“重试/离线小游戏”入口，复用桌面 `error.html` 风格） |
| 自定义 scheme | `shouldOverrideUrlLoading`：`magnet:` → 磁力下载确认弹窗；`intent://` → 解析后交给系统；`mailto/tel` → 外部应用；未知 scheme 提示 |
| 文件上传 | `onShowFileChooser` → `ACTION_OPEN_DOCUMENT`（支持多选、`accept` 类型映射） |
| 权限 | `onPermissionRequest`（摄像头/麦克风/地理位置）→ 运行时权限申请 + 记住选择（按站点存 `config.json` 或 `site-permissions.json`） |
| 弹窗 | `onJsAlert/Confirm/Prompt` → Material 对话框；`onJsBeforeUnload` 自定义确认 |
| 新窗口 | `onCreateWindow` → 新标签 |
| 全屏视频 | `onShowCustomView` / `onHideCustomView` + 横屏 |
| 证书错误 | `onReceivedSslError` 默认取消，提供“返回安全页”，不提供“继续访问” |
| 下载 | `setDownloadListener((url, ua, disposition, mime, len) => …)`，附 `CookieManager.getInstance().getCookie(url)` 与 UA 交给 `DownloadEngine`（带登录态的下载才可用） |
| 深色网页 | `androidx.webkit.WebSettingsCompat.setAlgorithmicDarkeningAllowed`（按 WebView 版本降级），仅对未声明 `color-scheme` 的页面生效 |
| 自动填充/密码 | 第一版不接；如需可接入 Google 自动填充（WebView 原生支持）或后续自建 |
| 无痕模式 | 可后置：独立 WebView + `clearHistory/clearCache`，不做也明确写明 |
| 调试 | debug 构建启用 `WebView.setWebContentsDebuggingEnabled(true)`；release 关闭 |

**安全基线**：关闭 `setAllowFileAccess`、`setAllowFileAccessFromFileURLs`、`setAllowUniversalAccessFromFileURLs`；只加载 `https` 与 `appassets.androidplatform.net`；JS 桥只暴露白名单方法，并对入参做类型/长度校验；页面 JS 调不到本地文件系统；`data/` 只通过 SAF 显式授权访问。

### 5.4 新标签页与内置页

- `WebViewAssetLoader` 把 `assets/web/` 映射为 `https://appassets.androidplatform.net/assets/...`，获得正常 origin（localStorage 可持久化、相对路径可用、`file://` 限制绕开）。
- 直接复用 `newtab-template.js` 的 HTML/CSS/JS：搜索框、快捷方式、壁纸/主题、离线小游戏入口；差异点：
  - 搜索提交调 `GoExplorerBridge.search(q)`（宿主按当前默认引擎打开新页或当前页）。
  - 快捷方式读取 `config.json.shortcuts`。
  - `data:text/html` 在 WebView 里同样可用，但内置页统一走 `appassets` 更好维护。
- 错误页 `error.html`、离线小游戏 `offline-game.html` 原样复用（纯静态）。

### 5.5 数据与目录（沿用“不写系统用户目录”的约定）

**用户数据目录**：`context.getExternalFilesDir(null)/data` →
`/storage/emulated/0/Android/data/com.goexplorer.app/files/data/`

```
data/
├─ config.json            # 与桌面同字段：defaultSearchEngine/homepage/downloadDir/connections/theme/language/shortcuts
├─ bookmarks.json
├─ history.json
├─ downloads.json         # 下载/磁力任务记录（含状态、进度、保存路径）
├─ sessions.json          # 上次打开的标签
├─ plugins/               # 已安装插件（每个插件一个目录：plugin.json/main.js/content.js/icon）
├─ plugins-state.json     # 启用状态、source、设置
└─ downloads/             # 默认下载目录（可在设置里改到 SAF 选的目录）
```

- **不申请宽泛存储权限**：`Android/data/<pkg>` 属于应用专属目录，App 可自由读写；Android 11+ 第三方文件管理器直接浏览该目录受限，但仍可通过 USB/`adb` 访问；给用户提供「导出数据包（zip）」与「导入数据包」走 SAF，可保存到任意位置。另提供设置项「另存到系统下载目录」（MediaStore `Downloads`，无需权限，Android 10+）。
- **与桌面互通**：`config.json`、`bookmarks.json`、`history.json`、`downloads.json` 保持同构；Android 版可一键导入桌面导出的 `data.zip`（只取上述文件 + `plugins/`），反向亦然。`config.downloadDir` 在 Android 上是内容 URI 或绝对路径，导入时若路径不可用则回退默认目录。
- **必须如实说明的例外**：Android 强制应用沙箱，**WebView 引擎自身的 profile / HTTP 缓存 / Cookie / LocalStorage / Service Worker 数据位于系统管理的 `/data/data/com.goexplorer.app/app_webview/`**，第三方应用无法把这些目录改到 `files/data/`（除非 root 或改系统 WebView 实现）。这与“Go Explorer 的应用数据与下载都在 `data/`”不冲突的部分：**配置、书签、历史、插件、下载文件、任务记录全在 `data/`**；引擎内部的透明缓存属于系统沙箱，Android 不允许迁移。文档与设置页会明确标注这一点，避免误解。
- 备份策略：`data/` 内 JSON 用“写临时文件 + rename”原子写，避免断电损坏；历史记录上限 5000 条滚动裁剪（同桌面）。

### 5.6 插件系统（重点复用）

**包格式不变**：`plugin.json`（id/name/version/description/icon/permissions/settings/…）+ `main.js` + 可选 `content.js`，zip 打包；目录结构与桌面 `data/plugins/<id>/` 相同，可从同一 `go-explorer-plugins` 仓库安装。

**宿主实现**：
1. `PluginManager`（Kotlin）：拉取 `registry.json`（GitHub / Gitee / jsDelivr 多源回退，逻辑照搬 `plugins.js`）、下载 zip、`sha256` 校验、解压到 `data/plugins/`、版本比较、启停、卸载、更新；保留“来源 source”概念。
2. `PluginHost`（一个不显示的 `WebView`，加载 `appassets/.../plugin-host.html`）：为每个启用插件执行 `main.js`，提供与桌面同名的 `api` 对象（JS shim），底层调用 `GoExplorerBridge.pluginCall(pluginId, method, payloadJson)` 到 Kotlin。
3. 插件按钮：`api.ui.addButton({ icon, title, onClick })` 登记到 `PluginManager`；UI 只展示“已固定”的插件到工具栏，其余收进拼图 `PluginPopup`（与桌面 beta.2 的 Edge 风格一致；`localStorage['ge.ext.pinned']` 改为 `plugins-state.json.pinned`，导入时兼容读取）。
4. `content.js`：按 `matches` 在标签 `onPageFinished` 后 `evaluateJavascript` 注入（IIFE，带 `pluginId` 隔离作用域）；`api.ui.addStyle(css)` 注入 `<style>`，移除时可重载页面或记录 style id。
5. 查看器：`api.viewer.open({title, subtitle, icon})` → 打开 `ViewerActivity`（或全屏 Dialog），内含 `viewer.html` + 一个 `WebView`，插件 JS 在其中构建 `pv-*` 界面；`api.viewer.pickFile` → SAF 选择 → 返回 `{ok, name, size, text}`（文本类）或 `dataUrl`（二进制类，按需限制大小，例如 32MB 上限后再走流式）。现有 8 个查看器插件几乎原样可用。
6. `api.*` 覆盖范围（按优先级）：
   - **P0（8 个查看器 + copy-link-md + page-dark 需要）**：`viewer.open/pickFile`、`ui.addButton/addStyle`、`notify`、`clipboard.writeText/readText`、`tabs.active/query`、`storage.get/set`（插件级 JSON 文件）、`config.getDefaultEngine`、`i18n`。
   - **P1**：`downloads.list/add`、`bookmarks.*`、`history.*`、`tabs.create/navigate`、`page.eval`（仅当前页）、`theme.get`。
   - **P2**：`fs` 类能力默认不提供（安全与 scoped storage 限制），提供 `saf.pickDirectory` 由用户授权后再读。
7. 与桌面的差异：插件里依赖 Electron / Node 专属 API（`require('electron')`、`window.goExplorer` 之外的 Node 模块）的代码在 Android 不可用，需要在 `docs/PLUGIN-GUIDE.md` 增加 Android 兼容说明；manifest 可加 `"platforms": ["desktop","android"]` 供商店过滤。

### 5.7 下载与磁力

**Phase A：HTTP/HTTPS 下载（Kotlin，MVP 内完成）**
- `DownloadEngine`：OkHttp + Range 分段（默认 8 连接，读 `config.connections`）、断点续传（`.part` + 元数据）、暂停/继续/取消、重试退避、重定向与 Cookie/UA 透传、文件名解析（`Content-Disposition` + 安全字符过滤）。
- 调度：`ForegroundService`（`foregroundServiceType="dataSync"`）承载进行中任务 + 常驻通知（进度、暂停/取消按钮）；Android 13+ 申请 `POST_NOTIFICATIONS`；Android 14+ 声明 `FOREGROUND_SERVICE_DATA_SYNC` 权限；Android 15 对 `dataSync` 前台服务有 6 小时/24h 运行上限，长任务需说明或提供“大文件/磁力”独立策略。
- 下载来源：页面 `DownloadListener`、地址栏直接下载、长按链接“下载链接”、磁力链接（Phase B）。保存位置：默认 `data/downloads`，可选 SAF 目录或系统下载目录（MediaStore）。
- 完成后：通知“打开”，用 `FileProvider` + `Intent.ACTION_VIEW`（按 MIME 匹配），未知类型给“选择应用打开”。
- 下载页：进行中/已完成/失败分栏，支持重试、打开、删除记录、清空；`downloads.json` 与桌面同构。

**Phase B：磁力 / BitTorrent（复用 Go）**
- 现有 `download-service` 使用 `github.com/anacrolix/torrent`（**纯 Go**，无 CGO），可交叉编译到 `android/arm64` 与 `android/arm`。
- 改造方式：
  1. 把 `download-service` 重构为 `internal/engine` 包 + 两个入口：`cmd/goexplorer-download`（保持 Windows exe 现状）与 `mobile` 包。
  2. `mobile` 包只暴露 `gomobile` 友好的接口：`Start(configJson string) error`、`Request(method, path, bodyJson string) (respJson string)`、`SetListener(l)`（或用轮询）；内部仍复用 `Manager` 的 REST/JSON 语义，尽量少改业务。
  3. `gomobile bind -target=android/arm64,android/arm -androidapi 26 -ldflags="-s -w"` 产出 `downloadservice.aar`；Gradle 引入并放在 `:download-go` 模块。
- 运行形态：**同进程 SDK 调用**（推荐，避免本地 HTTP 端口与额外保活）；`Application` 启动时 `Start`，任务事件经回调/轮询写入 `downloads.json` 与通知。
- 存储：`config.DataDir = data/downloads`（或用户 SAF 目录的本地映射不可用时回退默认）；需要保持足够的后台时间 → 磁力任务也在 `ForegroundService` 内运行，并引导用户关闭电池优化（`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 或设置页跳转，不强制）。
- `magnet:` 处理：Manifest 给 `MainActivity` 加 `magnet` scheme 的 `VIEW` intent-filter；收到后弹“磁力下载确认”（显示 dn、大小未知），确认 → 建任务；同时处理浏览器页面内 `magnet:` 链接（`shouldOverrideUrlLoading`）。
- 风险预案：若 `gomobile` 与 `anacrolix/torrent` 在 Android 上遇到编译/运行时问题（例如 UDP/DHT 在部分 ROM 上被限制、Go 版本要求过新），降级方案为：磁力先做“外部调用”（`Intent` 交给用户已装的下载器）并在后续迭代再攻克内置；不阻塞 MVP 发布。

### 5.8 更新与分发

- **构建**：Gradle（Kotlin DSL）+ JDK 17，`minSdk 26`（Android 8.0，保证 `onRenderProcessGone` 等 API 可用）、`targetSdk` 取当期最新（35/36）；`versionName` 与桌面同步（如 `1.0.0-beta.3`），`versionCode` 单调递增（如 `1000003` 规则）。
- **ABI**：默认只发 `arm64-v8a`（覆盖绝大多数设备）；`armeabi-v7a` 可选（老设备），使用 ABI split 或 productFlavor 分别出包，避免 universal 包过大。包名建议 `com.goexplorer.app`（与 `package.json` 的 `appId` 一致）。
- **签名**：生成 release keystore（`keytool`），**离线备份**（丢失将无法覆盖升级）；CI 用 Secrets 注入；APK 用 v2/v3 签名。
- **分发**：GitHub Release + Gitee Release 放 `GoExplorer-Android-<version>-arm64-v8a.apk`（预计 <100MB，Gitee 无需分卷）；Release 说明和现有桌面附件并存。后期如需上架应用商店再补隐私政策、浏览器类别声明（Android 10+ 可申请默认浏览器角色 `RoleManager.ROLE_BROWSER`，需 http/https + BROWSABLE intent-filter；作为可选功能“设为默认浏览器”）。
- **应用内更新**：复刻桌面思路——请求 GitHub/Gitee Release API 取最新 tag + APK 附件 + `manifest.json` 里的 android 段（新增 `android` 字段：versionCode/abi/url/sha256/size）；比对 `versionCode`；下载到 `data/` 后校验 sha256 → `FileProvider` 授权 → `ACTION_VIEW`（`application/vnd.android.package-archive`）；Android 8+ 需要用户授权「安装未知应用」。
- **CI**：GitHub Actions（ubuntu-latest，`setup-java 17`、`android-actions/setup-android`、gradle cache）；Go 库用 `gomobile` 在 CI 构建（或本地构建产物入库 Release，不入源码）；桌面构建流程不动。

### 5.9 权限清单

| 权限 | 用途 | 说明 |
|---|---|---|
| `INTERNET` / `ACCESS_NETWORK_STATE` | 上网、下载 | 必需 |
| `POST_NOTIFICATIONS` | 下载进度/完成通知 | Android 13+ 运行时申请，拒绝则降级为应用内提示 |
| `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_DATA_SYNC` | 后台下载/磁力 | Android 14+ 需声明类型 |
| `REQUEST_INSTALL_PACKAGES` | 应用内更新安装 APK | 仅更新功能需要，可引导手动安装则可不申请 |
| `ACCESS_COARSE/FINE_LOCATION` | 网页定位（可选） | 仅在网页请求且用户同意时申请；不申请也行（拒绝定位请求） |
| `CAMERA` / `RECORD_AUDIO` | 网页摄像头/麦克风 | 同上，按需运行时申请 |
| `VIBRATE` | 触感反馈（可选） | — |
| `WAKE_LOCK` | 磁力/下载防休眠（可选） | 配合前台服务 |

**不申请**：`READ_EXTERNAL_STORAGE` / `WRITE_EXTERNAL_STORAGE` / `MANAGE_EXTERNAL_STORAGE` / `READ_MEDIA_*`（全部走 SAF 或 MediaStore）。`android:usesCleartextTraffic="false"`（仅允许 `localhost` 例外，如需要）。

---

## 6. 功能对照与分期（Parity Matrix）

| 功能 | 桌面 beta.2 | Android MVP（v0.1） | Android 完整版（v1.0） |
|---|---|---|---|
| 多标签 / 地址栏 / 前进后退刷新主页 | ✅ | ✅ | ✅ |
| 31 个搜索引擎 + 原色图标 + 主题跟随 | ✅ | ✅ | ✅ |
| 新标签页（搜索框、快捷方式、离线小游戏） | ✅ | ✅ | ✅ |
| 书签 / 历史 / 设置 / 深色主题 / 中英文 | ✅ | ✅ | ✅ |
| 数据 JSON 结构与 `data/` 目录 | ✅ | ✅ | ✅（桌面 zip 导入导出） |
| 网页下载（多线程、暂停续传） | ✅（Go 服务） | ✅（Kotlin OkHttp，8 线程） | ✅ |
| 磁力 / BT 下载 | ✅（Go anacrolix） | ⛔（可先外部调起） | ✅（gomobile Go 库） |
| 插件框架 + 拼图插件面板 + 插件仓库 | ✅ | 🟡 只读已安装 / 基础启停 | ✅ 完整安装/更新/固定/设置 |
| 8 个查看器插件（HTML/PDF/SVG/图片/MD/JSON/文本/音视频） | ✅ | ⛔（M2 做） | ✅ |
| `copy-link-md`、`page-dark` | ✅ | ✅（M2 一起） | ✅ |
| 崩溃自愈 | ✅ | ✅ | ✅ |
| 自动更新 | ✅ | ⛔ | ✅（APK 内更新） |
| 设为默认浏览器 / 接收外部链接 | — | 🟡 接收 VIEW intent | ✅（RoleManager 可选） |
| 桌面↔安卓数据互导 | — | ⛔ | ✅（zip） |
| 扩展（Chrome 商店） | ⛔ | ⛔ | ⛔（明确不支持） |

图例：✅ 完成 / 🟡 部分 / ⛔ 本阶段不做

---

## 7. 里程碑与排期估算

> 假设：1 名熟悉 Android 的开发者为主，前端/JS 0.5 人、Go 0.5 人配合；不含上架商店流程。

| 阶段 | 内容 | 产出 | 估算 |
|---|---|---|---|
| **M0 技术验证 PoC** | 空工程跑通：多 WebView 标签 + Omnibox + 引擎 Popup + newtab(appassets) + 主题 + 图标；验证 `onRenderProcessGone` 重建 | 可交互 Demo APK | 1 周 |
| **M1 MVP** | 标签/导航/地址栏/搜索/书签/历史/设置/深色/数据目录/下载(Kotlin)/错误页/崩溃自愈 | 可日常上网的 `v0.1.0-beta` APK | 3–4 周 |
| **M2 插件与查看器** | PluginManager + PluginHost + 拼图面板 + 8 个查看器 + copy-link-md/page-dark + 插件仓库拉取 | 功能对齐的 `v0.5.0-beta` | 2–3 周 |
| **M3 磁力 / Go 核心 / 数据互导** | 拆分 Go 模块 + gomobile AAR + 磁力 UI + zip 导入导出 + 通知/前台服务完善 | `v1.0.0-beta`（功能对齐） | 2–3 周 |
| **M4 打磨与发布** | 应用内更新、64K/混淆/体积优化、多机型兼容测试、签名、Release 与 CI、文档（用户手册 + 插件安卓兼容说明） | 正式 beta 发布 | 1–2 周 |
| **合计** | | | **9–13 周**（单人全包约 3–4 个月；并行可压缩到 6–8 周） |

**最快可用节奏**：M0+M1 结束（约 5 周）即可发“能用的安卓浏览器测试版”；插件和磁力随后两次增量更新。

### 7.1 Android 工程目录建议（`android/` 置于主仓库内）

```
GoExplorer/
├─ android/
│  ├─ settings.gradle.kts / build.gradle.kts / gradle.properties
│  ├─ gradle/libs.versions.toml
│  ├─ app/                         # 单模块起步，稳定后再拆 :core :plugin :download
│  │  ├─ build.gradle.kts
│  │  └─ src/main/
│  │     ├─ AndroidManifest.xml
│  │     ├─ java/com/goexplorer/app/
│  │     │  ├─ MainActivity.kt
│  │     │  ├─ browser/    (TabManager, WebViewClientExt, OmniboxController, ErrorPage)
│  │     │  ├─ ui/         (Compose: Toolbar, TabStrip, EnginePopup, PluginPopup, Settings…)
│  │     │  ├─ bridge/     (GoExplorerBridge, PluginBridge, NewTabBridge)
│  │     │  ├─ data/       (ConfigStore, BookmarkStore, HistoryStore, SessionStore, AppPaths)
│  │     │  ├─ plugins/    (PluginManager, PluginHost, Zip, RegistryClient)
│  │     │  ├─ download/   (DownloadEngine, DownloadService, Notifications, GoBridge)
│  │     │  ├─ update/     (UpdateChecker, ApkInstaller)
│  │     │  └─ util/
│  │     ├─ assets/
│  │     │  ├─ shared/search-engines.json      # 由脚本从桌面 JS 生成
│  │     │  ├─ engines/*.png|svg               # 同步 assets/engines
│  │     │  └─ web/newtab.html viewer.html plugin-host.html error.html offline-game.html
│  │     └─ res/ (mipmap-anydpi-v26/ic_launcher.xml, mipmap-*/ic_launcher.png, values/…)
│  └─ scripts/ (export-shared, make-icons 等 Node 脚本也可放主 scripts/)
├─ scripts/
│  ├─ export-android-assets.js     # 生成 engines json + 复制图标 + 生成 mipmap
│  └─ build-android.js             # 封装 gradlew assembleRelease + 重命名 + sha256 + 更新 manifest
└─ docs/ANDROID-PORT-PLAN.md       # 本文档
```

### 7.2 依赖清单（建议，均为当前主流稳定方案）

- Kotlin 2.x、Jetpack Compose（BOM）、Material 3、Navigation-Compose（或自管页面栈）
- `androidx.webkit`（WebViewAssetLoader、WebSettingsCompat、WebViewFeature）
- OkHttp 4.x、kotlinx.serialization（JSON）、kotlinx.coroutines
- Lifecycle / ViewModel、Foreground Service + NotificationCompat
- 测试：JUnit5、kotlinx-coroutines-test、AndroidX Test / Espresso（关键流程）、Robolectric（可选）
- Go：`golang.org/x/mobile/cmd/gomobile`（M3 引入）
- 图标/资源：Android Studio Image Asset 或脚本生成（源：`D:\GoExplorer.png` → 512 前景 + 纯色/渐变背景自适应图标）

---

## 8. 风险与对策

| 风险 | 影响 | 概率 | 对策 |
|---|---|---|---|
| 低端机/老 ROM 的 System WebView 版本过旧 | 新 CSS/JS 不可用、页面异常 | 中 | 设置最低 WebView 版本（如 Chromium ≥ 100），低于则提示更新 WebView；内置错误页；测试覆盖 Android 8–15 |
| WebView 渲染进程崩溃（内存不足/驱动问题） | 页面白屏 | 中 | `onRenderProcessGone` 重建 WebView（同桌面自愈）；限制常驻标签数；及时 `destroy()` 关闭标签 |
| WebView 无法像 Electron 一样由我们完全掌控引擎缓存位置 | 与“不写 AppData”约定有出入 | 确定 | 文档与设置页明确说明：用户数据全在 `data/`，仅引擎内部缓存在系统沙箱；提供“退出时清除缓存”选项 |
| Android 14/15 前台服务与后台限制（dataSync 6h 上限、省电策略杀进程） | 长时下载/磁力中断 | 高 | 前台服务 + 通知；引导关闭电池优化；磁力任务可断点恢复；说明部分 ROM 会限制后台 |
| `gomobile` + `anacrolix/torrent` 在 Android 编译或 UDP/DHT 受限 | 磁力不可用 | 中 | M3 先做 PoC；失败则先提供 magnet 外部调起并延后内置；内核可替换（如 libtorrent4j）但需评估体积与许可证 |
| 插件 API 与桌面不完全一致 | 老插件在 Android 报错 | 中 | `PLUGIN-GUIDE.md` 增加平台差异表；`api` 做特性检测与 polyfill；商店按 `platforms` 过滤；查看器类优先保证 |
| SAF / scoped storage 使用户不习惯“下载在 Android/data 里” | 用户找不到文件 | 中 | 默认下载到 `data/downloads` 并显示路径；提供“另存到系统下载”；下载完成通知可直接打开；提供数据导出 zip |
| 系统杀后台 / 旋转重建导致状态丢失 | 标签重载 | 中 | `configChanges` 自处理；`onSaveInstanceState` 保存标签；`sessions.json` 恢复；WebView `saveState` |
| 签名密钥丢失 | 无法覆盖升级 | 低/致命 | 离线双备份 + 密码管理器；CI Secrets；文档记录 |
| 第三方应用商店/Play 上架政策（浏览器类、下载器类） | 上架延迟 | 低 | 先 GitHub/Gitee 侧载发布；上架前准备隐私政策、权限说明、目标 API 合规 |
| WebView 无内置 PDF 预览，部分下载/打开 PDF 体验差 | 用户困惑 | 中 | `view-pdf` 插件接管 PDF 链接/下载后打开；文件管理器打开走外部 PDF 应用 |
| 调试与自动化测试弱于 Electron（无 CDP 全控） | 回归成本 | 中 | debug 开启 WebView 远程调试 + `adb forward` + Chrome DevTools；UI 用 Espresso；核心逻辑纯 Kotlin 单测 |

---

## 9. 验证与测试计划

**单元测试（JVM，无设备）**
- `InputResolver` 与桌面 `buildSearchURL` 用同一批用例（URL/域名/localhost/中文/空格/端口/IPv6/非法输入）做一致性验证。
- `ConfigStore/BookmarkStore/HistoryStore` JSON 读写与桌面样例文件双向兼容。
- `PluginManager` manifest 校验、版本比较、zip 路径穿越防护（`../`）。
- `DownloadEngine` Range 解析、断点续传、文件名清理（本地 mock server）。

**设备测试（Android 8 / 10 / 12 / 13 / 14 / 15 各至少一台真机，或 Firebase Test Lab / 云真机）**
- 首启 → 新标签 → 地址栏搜词（切 31 个引擎验证 URL 与徽标）→ 打开网页 → 多标签切换 → `target=_blank` → 返回键 → 会话恢复。
- 文件上传（SAF）、网页摄像头/定位授权、JS 弹窗、全屏视频、下载（含 Cookie 鉴权文件）、暂停/续传/完成打开。
- 深色/浅色切换、横竖屏/折叠屏、输入法遮挡、低内存后台回收、WebView 渲染进程被杀（`adb shell am kill` 或开发者选项“不保留活动”）后的自愈。
- 插件：从仓库安装 8 个查看器 + copy-link-md + page-dark，逐个打开样本文件（html/pdf/svg/png/md/json/txt/wav/mp4），断网/坏 zip/旧版本拒绝。
- 磁力：magnet 链接进入确认框、开始/暂停/取消、通知控制、前台切后台 10 分钟仍继续（视 ROM）、已完成文件可打开。

**验收标准（MVP）**
1. 冷启动 ≤ 2s（中端机），首屏新标签可用；
2. 任意页面崩溃后 2s 内自动恢复或显示错误页，不出现永久白屏；
3. 31 个引擎搜索结果 URL 与桌面版逐项一致，引擎菜单不遮挡页面、弹窗打开时页面保持可见；
4. 数据写入 `Android/data/com.goexplorer.app/files/data/`，卸载/清数据前 `%`（系统 AppData 概念）不出现任何 Go Explorer 文件；
5. 下载 100MB 文件可暂停/续传，完成后能从通知打开；
6. 无崩溃（Monkey 测试 1 小时 0 crash）。

---

## 10. 需要你拍板的决策点

| # | 决策 | 建议默认 | 影响 |
|---|---|---|---|
| 1 | 包名 | `com.goexplorer.app`（与桌面 appId 一致） | 发布后不可改，先行确认 |
| 2 | 最低系统版本 | Android 8.0（API 26） | 覆盖率 vs 兼容成本；API 26 才有 `onRenderProcessGone` |
| 3 | 分发方式 | GitHub + Gitee APK 侧载（后期可上架） | 决定是否先准备隐私政策/商店合规 |
| 4 | 是否接受 WebView 内部缓存必须在系统沙箱 | 接受并在文档/设置页说明 | 若坚持全部可迁移，只能放弃 System WebView（成本剧增） |
| 5 | 磁力下载优先级 | 放到 M3（MVP 前可外部调起） | 若必须首批支持，M1 周期 +2 周且需先做 gomobile PoC |
| 6 | 插件范围 | M2 先保证 8 个查看器 + copy-link-md + page-dark | 其他插件逐个适配 |
| 7 | 是否需要桌面↔安卓数据互导 | 需要，M3 提供 zip 导入导出 | 约 3–5 人日 |
| 8 | ABI | 首发 `arm64-v8a`，`armeabi-v7a` 次之 | 决定包体与构建配置 |
| 9 | 是否做“设为默认浏览器” | 可选，放 M4 | 需补 intent-filter 与 RoleManager 流程 |

---

## 11. 开工前第一批任务（可直接照做）

1. `scripts/export-android-assets.js`：从 `src/shared/search-engines.js` 导出 `search-engines.json`；复制 `assets/engines/`；从 `D:\GoExplorer.png` 生成 Android mipmap 与自适应图标。
2. 新建 `android/` Gradle 工程（Compose + `androidx.webkit`），跑通 M0 PoC 的 5 个页面：新标签、搜索、网页、引擎弹窗、设置。
3. 定义 Kotlin 数据模型（`Config`、`Bookmark`、`HistoryEntry`、`DownloadTask`、`PluginManifest`），先写 JSON 读写与桌面样例文件的单测。
4. WebView 适配器 MVP：`BridgeWebViewClient` / `BridgeWebChromeClient` / `TabManager` / `ErrorPage`。
5. 按 M1 清单推进，出第一个可安装 APK 后发你试用。

---

## 12. 附：关键接口草图（便于评审，非最终代码）

```kotlin
// 数据路径（对应桌面 APP_DATA_DIR）
object AppPaths {
    fun dataDir(ctx: Context): File = File(ctx.getExternalFilesDir(null), "data").apply { mkdirs() }
    fun downloadsDir(ctx: Context): File = File(dataDir(ctx), "downloads").apply { mkdirs() }
    fun pluginsDir(ctx: Context): File = File(dataDir(ctx), "plugins").apply { mkdirs() }
}

// JS 桥（仅白名单方法，全部走 Dispatchers.IO + 主线程回投）
class GoExplorerBridge(private val host: BrowserHost) {
    @JavascriptInterface fun getConfig(): String
    @JavascriptInterface fun setConfig(patchJson: String): String
    @JavascriptInterface fun search(query: String)
    @JavascriptInterface fun openUrl(url: String)
    @JavascriptInterface fun getEngines(): String           // [{id,name,url,icon}]
    @JavascriptInterface fun setDefaultEngine(id: String)
    @JavascriptInterface fun viewerPickFile(optsJson: String): String  // 异步回调通过 window.__geCb
    @JavascriptInterface fun viewerOpened(resultJson: String)
    @JavascriptInterface fun pluginCall(pluginId: String, method: String, payloadJson: String): String
}

// Go 磁力库边界（gomobile 友好，仅 string/bytes）
// package mobile
// func Start(configJson string) error
// func Request(method, path, bodyJson string) (string, error)   // 复用现有 REST 语义
// func Stop()
```

---

*本文档为方案设计，不包含实现代码；如确认第 10 节决策点，即可从第 11 节开始实施。*
