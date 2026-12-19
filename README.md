# Go Explorer

一个简洁、轻量的浏览器：**Chromium(Blink) 内核 + Go 驱动的高速下载服务**。

界面仿 Chrome 风格，追求简洁；下载采用多连接 Range 分块并行 + 断点续传，是本项目重点打磨的能力。

**标签页图标**使用网站自己声明的 favicon（`<link rel="icon">`，通过 `page-favicon-updated` 事件获取），与 Chrome 一致；网站未提供时自动回退为首字母图标。新标签页快捷方式同理使用各站点官方 favicon。

---

## 一、技术选型与架构

| 层 | 技术 | 说明 |
|---|---|---|
| 浏览器内核 | Electron 45 内置 Chromium（Blink） | 内嵌渲染，标签页用 `BrowserView` 实现 |
| 界面 | HTML + CSS + JavaScript | 仿 Chrome 的标签栏 / 地址栏 / 下载面板 |
| 下载服务 | Go 1.27（纯标准库） | 独立进程，多连接分块并行、断点续传、暂停/恢复 |
| 引擎调度 | JavaScript | 内嵌 Blink（Chromium 版本）；WebView2 版本为 .NET 轻量外壳 |

**进程模型：**

```
┌──────────────────────────────────────────────┐
│  Electron 主进程 (Node.js)                    │
│  ├─ 窗口 / 标签页 (BrowserView × N)           │
│  ├─ 自动更新器 (updater)                      │
│  └─ IPC 桥接 (preload contextBridge)         │
├──────────────────────────────────────────────┤
│  渲染进程 (UI, Chrome 风格)                   │
└──────────────────────┬───────────────────────┘
                       │ HTTP 127.0.0.1:18765
┌──────────────────────▼───────────────────────┐
│  Go 下载服务 (独立 EXE, ~7.5MB)               │
│  ├─ Range 分块并行  ├─ 断点续传 (.part)        │
│  ├─ 暂停/恢复/取消  ├─ 进度/速度实时统计        │
│  └─ 历史持久化      └─ CORS                    │
└──────────────────────────────────────────────┘
```

---

## 二、关于"多内核"的说明

- **Chromium(Blink)**：真正内嵌的浏览内核（Electron 内嵌 Blink），标签页都在它上面渲染，是主推版本。
- **Edge WebView2**：约 0.3 MB 的 .NET 原生外壳 + 系统 WebView2 运行时（Win11 内置），极致轻量，作为可选变体提供。
- **Firefox(Gecko)**：经过评估已**下线**。Gecko 是独立的多进程渲染引擎，无法真正塞进 Electron 窗口内（之前的方案只能另开内置 Gecko 窗口），不符合"内核内嵌在浏览器里"的定位，因此自 1.0.0 Beta 起不再构建、不再在安装向导中提供，相关代码与运行时已移除。

1.0.0 Beta 提供 **Chromium × 3 平台 + WebView2 × 2 平台** 共 5 个变体，每个安装包都自带（或使用系统内置的）对应内核，不依赖用户电脑上已装的浏览器。

---

## 三、搜索引擎

地址栏支持直接输入关键词搜索，可在地址栏右侧下拉框或菜单中切换默认搜索引擎，预置 14 个：

> 必应、谷歌、DuckDuckGo、百度、Brave Search、Yandex、Yahoo、Ecosia、Startpage、Qwant、Mojeek、SearXNG、维基百科、必应中国

**按要求未加入 360、搜狗、2345。** 引擎清单与 URL 模板见 `src/shared/search-engines.js`，加新引擎只需往数组里加一项。

---

## 三·补、界面、设置与语言

- **默认新标签页内嵌在 EXE 中**：HTML 以字符串模板形式写在 `src/shared/newtab-template.js`，运行时用 `data:` URL 加载，**不依赖外部 HTML 文件**，启动即打开，和普通浏览器一致。
  - 快捷方式使用各网站官方 favicon（必应、谷歌、GitHub、B站、知乎等）。
  - 点击右下角「自定义」可进入编辑模式，**添加/删除快捷方式**，配置持久化到 `config.json`。
- **界面语言可切换**：设置 → 常规 → 界面语言，支持 简体中文 / English，切换即时生效。字典在 `src/shared/i18n.js`。
- **设置面板**：右侧滑出式正常弹窗（带遮罩），风格与整体统一，分六类：常规、搜索引擎、下载、外观、渲染引擎、关于。
  - 常规：界面语言、启动页（新标签页 / 自定义网址）
  - 搜索引擎：卡片式选择默认引擎
  - 下载：下载目录、并行连接数、分块大小
  - 外观：主题（浅色 / 深色 / 跟随系统）
  - 渲染引擎：查看各引擎状态，外部引擎可"打开当前页"
- **图标**：全站统一使用线性描边 SVG（stroke 风格），克制简洁；应用图标为用户提供的毛笔"Go"字，已转多尺寸 ICO（`assets/app.ico`）。

---

## 四、快速开始

### 环境要求
- Node.js 18+（本次验证用 22）
- Go 1.21+（本次验证用 1.27）
- Windows 10/11（也兼容 macOS / Linux，改下 EXE 路径即可）

### 运行
```bash
cd D:/app/GoExplorer
npm install          # 首次安装依赖
npm start            # 自动编译 Go 服务并启动浏览器
```

`npm start` 会检测 `bin/` 下有无 Go 服务，没有则自动编译，再拉起 Electron。

### 单独构建 Go 服务
```bash
npm run build:go     # 输出到 bin/goexplorer-download.exe（-ldflags="-s -w" 去调试符号）
```

---

## 五、打包为 EXE（体积目标 < 1GB）

配置已写入 `package.json`（`build` 字段），图标指向 `assets/app.ico`，一键打包：

```bash
npm run dist        # 编译 Go 服务 + electron-builder 打包 NSIS 安装包
```

产物在 `dist/` 目录，安装后桌面快捷方式、任务栏、窗口图标都是用户提供的毛笔"Go"图标。

**关于"把图标写进 exe"**：不要用 `rcedit` 去改 `node_modules/electron/dist/electron.exe` 的图标——会破坏其资源布局导致 `Invalid file descriptor to ICU data` 错误无法启动。正确做法是：
- 开发运行时通过 `BrowserWindow.icon` 设置图标（窗口/任务栏正确显示）；
- 正式独立 exe 用 `electron-builder` 打包，它会正确把图标嵌入产物。

体积控制要点：
1. `asar: true` + `compression: "maximum"` 压缩应用代码。
2. Go 服务用 `-ldflags="-s -w"` 去掉符号表和调试信息（已从 12MB 降到 7.5MB）。
3. 新标签页 HTML 内嵌在 JS 字符串里（约 8KB），无需额外文件。
4. 不把开发依赖打进包体；产物 NSIS 安装包通常 **100–150MB**，远低于 1GB。

---

## 六、下载功能细节

| 能力 | 实现 |
|---|---|
| 加速 | HEAD 探测文件大小与 `Accept-Ranges`，按连接数切成 N 段，每段独立 goroutine 用 `WriteAt` 写不同文件区间（无锁并发） |
| 断点续传 | 每 500ms 把每段进度写入 `.goexplorer/<id>.json`，临时文件为 `<文件名>.part`；重启自动恢复为"已暂停"状态 |
| 暂停/恢复 | `context.CancelFunc` 取消各段请求；恢复时按已下载字节重发 Range 请求 |
| 兼容处理 | 服务器忽略 Range 返回 200 时，自动 `io.CopyN(io.Discard)` 跳过已下载部分 |
| 速率 | 每 500ms 采样计算实时速度 |
| 文件名 | 解析 `Content-Disposition`（含 RFC5987 `filename*`），清洗非法字符，自动避让重名 |
| API | REST 风格，`127.0.0.1:18765`，CORS 已开放 |

**怎么发起下载（三条入口）：**
1. 网页触发的下载（`<a download>`、附件响应）由 `session.on('will-download')` 拦截，转交 Go 服务。
2. **右键 / 长按图片 → 「图片另存为…」**：下载面板自动弹出并询问保存方式，三选一——**打开**（存到默认下载目录，完成后用系统默认程序打开）、**另存为…**（弹系统保存对话框自选目录和文件名）、**保存**（直接存到系统「下载」文件夹）；同菜单还有「复制图片地址」「在新标签页中打开图片」。
3. **下载面板底部「粘贴下载链接 → 下载」**：打开面板时自动读取系统剪贴板，若为 `http(s)` 链接就自动填入输入框；可点「粘贴」手动刷新，点「下载」或按回车提交。

**所有来源统一进浏览器下载面板（禁止 `webContents.downloadURL`）：**
- `http(s)://` → Go 分块并行下载（`POST /api/downloads`）。
- `data:` → 主进程解析（base64 / UTF-8）后交给 `POST /api/downloads/inline`，Go 直接落盘并记一条 `completed` 任务。
- `blob:` → 通过页内脚本 `fetch(blobUrl)` 读成 base64 再走同一内联接口（blob 只在页面上下文有效，主进程读不到）。
- `will-download` 对**所有协议**都 `preventDefault()` 并转交 `createDownload`，这样 `<a download>`、图片右击另存都不会再弹出系统“另存为”对话框；出错时用应用自己的错误弹窗提示。
- 文件名推断：`MIME` → 扩展名（png/jpg/gif/webp/svg/bmp/ico/avif 等），清洗非法字符并自动避让重名。
- 自定义保存目录：`POST /api/downloads` 与 `/api/downloads/inline` 均支持 `saveDir` 参数（留空用默认下载目录）；「打开 / 保存 / 另存为」通过它落到不同位置。
- 新建标签页行为：`createTab` 对所有非首个标签调用 `switchTab(id)` 立即激活（＋、Ctrl+T、`window.open` 均符合正常浏览器逻辑）。

已知局限：需要登录 Cookie 的下载（如网盘）由独立 Go 进程发起，不带浏览器会话 Cookie，可能失败——这类场景可考虑后续把 Cookie 从 Electron 会话传给 Go 服务。

---

## 七、快捷键与操作

| 操作 | 快捷键 |
|---|---|
| 新建标签 | `Ctrl + T` |
| 关闭标签 | `Ctrl + W` |
| 聚焦地址栏 | `Ctrl + L` |
| 刷新 / 停止 | `Ctrl + R` |
| 后退 / 前进 | `Alt + ←` / `Alt + →` |
| 主页 | `Ctrl + Home` |

右键页面可：后退/前进/刷新、新标签打开链接、搜索选中文本、**用其他引擎打开**、检查元素。
右键 / 长按图片可：**图片另存为…**、复制图片地址、在新标签页中打开图片。

---

## 八、项目结构

```
D:/app/GoExplorer/
├── package.json              # Electron 依赖与脚本
├── go.mod                    # Go 模块（纯标准库，无第三方依赖）
├── .npmrc                    # npm 镜像加速配置
├── src/
│   ├── main/                 # Electron 主进程
│   │   ├── index.js          # 窗口/标签/导航/IPC/生命周期
│   │   ├── config.js         # 配置持久化
│   │   ├── engine-manager.js # 引擎检测与调度
│   │   └── download-service.js # Go 服务生命周期 + HTTP 客户端
│   ├── preload/index.js      # 安全桥接（contextBridge）
│   ├── preload/newtab.js     # 新标签页专用桥接（快捷方式读写）
│   ├── renderer/             # UI（Chrome 风格）
│   │   ├── index.html / styles.css / app.js
│   │   └── error.html        # 错误页
│   └── shared/
│       ├── search-engines.js # 搜索引擎注册表
│       ├── newtab-template.js# 内嵌新标签页 HTML 模板（打进 EXE）
│       └── i18n.js           # 多语言字典（中/英）
├── download-service/         # Go 下载服务
│   ├── main.go               # HTTP API 路由
│   ├── manager.go            # 下载核心逻辑
│   └── types.go              # 数据结构
├── assets/app.ico            # 应用图标（用户提供的毛笔 Go 字，多尺寸）
├── scripts/
│   ├── start.js              # 启动编排
│   └── make-icon.js          # PNG→ICO 生成脚本
├── bin/                      # 编译产物（gitignore）
└── downloads/                # 默认下载目录（gitignore）
```

---

## 九、风险与常见坑（dev / prod）

**开发（dev）：**
- 首次 `npm install` 若 Electron 二进制没下载，进 `node_modules/electron` 执行 `node install.js`（已配 `.npmrc` 镜像）。
- 端口 `18765` 被占用时，Go 服务启动失败；`npm start` 会复用已运行实例，注意关掉旧进程。
- 下载服务未启动时，浏览器 UI 仍可浏览，但下载面板会报错——看控制台 `Go ERR`。

**生产（prod）：**
- 打包时务必把 `bin/goexplorer-download.exe` 纳入 `files`，否则用户下载功能不可用。
- Go 服务只监听 `127.0.0.1`，不暴露局域网，安全。
- 下载目录默认在 `userData/downloads`，首次运行自动创建；改目录需重启 Go 服务才完全生效。
- UI 用 `contextIsolation: true` + 白名单桥接，网页无法直接访问 Node API。

**改动 UI 时必须知道的三条约束（本次「按钮点不开」的根因）：**
1. `BrowserView` 是原生子窗口，层级高于渲染进程 DOM，`z-index` 再大也盖不过它。设置/下载面板超出 84px 工具栏的部分会被网页遮住。因此面板打开时渲染层发 `ui:overlay`，主进程把当前 `BrowserView` 的 bounds 缩到 0，关闭时恢复。**新增任何浮层都要复用 `setOverlay()`。**
2. `#tabbar` / `#addressbar` 是 `-webkit-app-region: drag`（无边框窗口靠它拖动）。其中任何可点击元素都必须显式声明 `-webkit-app-region: no-drag`，否则点击会被 Chromium 当作拖窗口，**DOM 收不到 click**。`.icon-btn`（下载/设置）曾漏掉这条，这是「设置和下载点不开」的直接原因。注意：`el.click()` 模拟点击测不出这个问题，必须用真实系统鼠标事件验证。
3. 事件绑定与状态监听必须在任何异步数据加载之前完成，且各步独立 `try/catch`。渲染层 `init()` 曾因调用未定义的 `renderSettings()` 中断，导致 `onTabs/onNav/onDownloadChanged` 与 `listTabs()` 全部未注册，表现为「搜不了、标签跳不了、按钮没反应」。事件绑定统一走 `on(sel, evt, fn)` 安全 helper，元素缺失只告警不中断。

**改完代码必须重启应用**：Electron 窗口加载的是启动那一刻的 HTML/CSS/JS，磁盘上后续修改不会自动生效。

---

## 十、验证记录

- Go 服务：`go build -ldflags="-s -w"` 通过，产物 7.5MB。
- API：`/api/health`、`/api/config`、`POST /api/downloads` 均正常响应。
- 分块：29MB 文件切成 8 段（每段约 3.6MB，边界无重叠），并行下载中进度正常递增。
- 暂停/续传：暂停后状态 `paused` 且进度保留，恢复后从断点继续；断点元数据 JSON 正常落盘。
- JS 语法：所有 `.js` 文件通过 `node --check`。
- 端到端：`electron.exe .` 启动成功，多进程正常运行，自动创建 `userData/config.json`（默认引擎 bing、8 连接），并自动拉起 Go 下载服务（`/api/health` 正常）。
- 界面：离屏截图确认 Chrome 风格标签栏 / 地址栏 / 搜索引擎徽章 / 下载面板渲染正确；favicon 采用网站自身声明图标 + 首字母回退。
- 内嵌新标签页：data URL 加载成功（14KB），网站真实 favicon 正常显示，自定义按钮可用。
- 设置面板：右侧滑出 + 遮罩 + 六类设置，中英文字典完整渲染，主题切换生效。
- 按钮 bug 修复验证：在 API 全部不可用的极端场景下，设置/下载/新建标签/关闭按钮事件依然绑定成功（离屏自动检查 4/4 通过）。
- 真实交互验证：加载真实 UI + 真实 preload + mock 主进程 IPC，模拟点击每一个按钮，**18/18 全部通过**——涵盖设置面板开合与分类切换、语言切换文案更新、下载面板开合、新建/切换标签、地址栏回车搜索、导航按钮、主进程推送标签状态后 UI 更新。
- 端到端重启验证：`npm start` 后 Electron 多进程 + Go 下载服务正常，`/api/health` 正常，启动日志无报错。
- 面板/按钮新增功能：真实 UI + mock IPC 交互验证 **9/9 通过**（自动粘贴剪贴板链接、点下载提交正确 URL、回车下载、手动粘贴、无效链接拦截、文案本地化、面板控件齐全）。
- 图片下载链路：提交 `https://www.bing.com/favicon.ico` 到 Go 服务，任务 `completed`，4286 字节完整落盘。
- 图标：用户 PNG 转 7 尺寸 ICO（35KB）；`BrowserWindow.icon` 已设置；`npm run dist` 可打出带图标的独立 exe。
- 注意 1：当前执行环境注入了 `ELECTRON_RUN_AS_NODE=1`，直接 `electron.exe .` 会报 `app undefined`；`npm start` 脚本已清除该变量。
- 注意 2：不要用 rcedit 改 electron.exe 图标（会触发 ICU 报错），图标请在 BrowserWindow 设置或用 electron-builder 打包。
- 图片另存为修复验证：`POST /api/downloads/inline` 保存 1x1 PNG 成功（69/70 字节落盘、状态 `completed`）；端到端走真实 `will-download` 拦截，`data:image/png` 与页面 `<a download>` 的 `blob:` 图片均生成 `completed` 任务进入下载列表（`download.png` / `blob-image.png`，来源 `data:image/png` / `blob`），不再出现系统“另存为”对话框。
- 保存询问验证：真实 renderer + preload + mock IPC，`download:ask` 触发下载面板自动打开、询问卡片显示文件名、文案无 raw key 泄漏；依次点击「打开 / 另存为 / 保存 / 取消」提交的 choice 依次为 `open / saveAs / save / cancel`，关闭面板亦自动取消未决询问。
- 自定义目录验证：Go 服务 `POST /api/downloads/inline` 带 `saveDir` 保存成功（文件写入指定目录，默认目录不受影响）。
- 新标签页激活验证：真实主进程 E2E，点「＋」后标签数 1→2 且 `activeIndex=1`、再点变 3 且 `activeIndex=2`、点第一个标签切回 `activeIndex=0`，`passed=true`。
- 演示录制：`demo/GoExplorer-operation-demo.mp4`（59s / 1280x800 / 含字幕与操作轨迹）。设置 `GOEXPLORER_DEMO=1 GOEXPLORER_DEMO_OUT=<输出目录> GOEXPLORER_PORT=18766` 启动即自动演示并用 `capturePage` 逐帧采集（`src/main/demo.js`，独立 userData 与端口，不读写正常用户配置，锁屏下也可采集）。

---

## 十一、1.0.0 Beta：多架构版本、全新安装向导与自动更新

自 `1.0.0-beta.1` 起，提供 **Chromium（内嵌 Blink）** 与 **Edge WebView2（轻量外壳）** 两种内核，覆盖 x64 / x86(32 位) / Win7-8 兼容平台，共 5 个变体；**每个包都自带对应内核**，不依赖用户电脑上已装的浏览器。配套全新的统一安装向导（安装 + 卸载），浏览器内置自动更新。

### 版本矩阵（`dist-packages/`，全部 < 1GB）

| 文件 | 平台 | 内核 | 大小 | 说明 |
|---|---|---|---|---|
| `GoExplorer-Setup-1.0.0-beta.1.exe` | 统一安装向导 | — | ~93 MB | 选系统/内核 → 在线下载 → 安装 / 卸载 |
| `GoExplorer-1.0.0-beta.1-win-x64-chromium.zip` | x64（Win10/11） | Blink (Chromium) | ~154 MB | Electron 45 内嵌内核 |
| `GoExplorer-1.0.0-beta.1-win-x64-webview2.zip` | x64（Win10/11） | Edge WebView2 | 0.3 MB | .NET Framework WinForms 外壳 + 系统 WebView2 运行时 |
| `GoExplorer-1.0.0-beta.1-win-x86-chromium.zip` | x86 32 位（Win7~Win11） | Blink (Chromium) | ~91 MB | Electron 22.3.27 ia32 |
| `GoExplorer-1.0.0-beta.1-win-x86-webview2.zip` | x86 32 位（Win10/11） | Edge WebView2 | 0.3 MB | 轻量外壳 |
| `GoExplorer-1.0.0-beta.1-win7x64-chromium.zip` | Win7/8 64 位 | Blink (Chromium) | ~97 MB | Electron 22.3.27 x64 |
| `manifest.json` | — | — | ~1.5 KB | 文件名 / 大小 / SHA-256 |

说明：Electron 45 已不提供 32 位 Windows 构建，因此 x86 与 Win7/8 包采用最后支持 Win7/8 且仍提供 ia32 的 Electron 22.3.27。WebView2 版依赖系统 WebView2 运行时（Win11 内置、Win10 可装），Win7/8 不提供该内核（安装向导自动禁用并标注"不支持"）。Firefox(Gecko) 版本已下线。

### 代码结构变更

- `src/main/variant.js`：读取 `resources/variant.json`（打包时写入 `kernel/arch/platform/version`），内核仅 `chromium` / `webview2`。
- `src/main/index.js`：打包版把 `userData` 指向安装目录 `data/`（便携化，不写 C 盘用户目录）；`kernel:info` 供设置 → 关于页显示当前版本内嵌内核（图标 + 引擎信息）。移除了 Firefox 外壳跳转逻辑与外部引擎列表。
- `src/main/updater.js`：**自动更新**。启动 6 秒后自动检查 Gitee / GitHub 最新 Release 的 `manifest.json`（Node `https` 直连，不经过系统代理，带连接/卡死/龟速保护），按语义化版本比较；发现新版本时自动选择当前变体（`manifest.packages["<platform>-<kernel>"]`）对应的安装包，Gitee 大包按分卷下载拼接，校验 SHA-256 → `7za.exe` 解压到 `<安装目录父级>/.goexplorer-update-<版本>/stage` → 启动隐藏 PowerShell 助手等待退出后用 `robocopy /MIR /XD data` 覆盖程序文件（保留 `data/` 用户数据）并重新启动，随后清理临时目录。设置 → 关于 → 软件更新可查看状态/手动检查（IPC：`update:check` / `update:state` / 事件 `update:state`）。测试开关：`GOEXPLORER_NO_UPDATE=1` 关闭自动检查，`GOEXPLORER_DEMO=1` 演示模式不检查。
- `src/main/download-service.js`：Go 下载服务从 `resources/bin/goexplorer-download.exe` 解析；打包版启动时探测空闲端口（首选 Chromium x64 18765 / x86 18766，被占用则顺延重试），每个实例独占自己的服务进程，多版本同时运行互不干扰；本地 HTTP 请求用 Node 原生 `http` 模块实现（兼容 Electron 22 的 Node 16，无全局 `fetch`）。
- `src/renderer/`：设置页移除「渲染引擎」，改为在「关于」内展示「内嵌内核」卡片与「软件更新」卡片。
- `src/webview2/GoExplorer.WebView2/`：WebView2 原生外壳（C# WinForms，`net48` + `Microsoft.Web.WebView2 1.0.4314.35`），WebView2 数据放程序目录 `data/webview2/EBWebView`（便携）。
- `scripts/build-variants.js`：一键生成全部 5 个变体 zip 与 `manifest.json`（Electron 版经 electron-builder `dir` 构建后 7za 压缩，附带按架构选择的 `7za.exe` 供自动更新解压；WebView2 版 `dotnet build` 后打包）。
- `scripts/build-setup.js`：复制 manifest / 图标 / 7za 并打包统一安装向导到 `dist-packages/`。
- `scripts/test-variants.js`：全变体端到端自测（真实走安装向导的下载 → 校验 → 解压 → 启动冒烟 → 卸载）。
- `scripts/test-coexist.js`：多版本共存自测（同时安装多个变体并同时启动，校验独立 `data/` 与独立下载服务端口，卸载其一不影响其余）。
- `scripts/test-update.js`：自动更新端到端自测（模拟旧版本客户端，验证自动检查 → 下载对应包 → 校验 → 覆盖 → 重启 → 保留 `data/`）。
- `installer/`：统一安装向导（Electron portable）。

### 统一安装向导（全新设计）

- **界面**：浅蓝灰底 + 白色圆角卡片 + 渐变蓝主色，三步式清晰布局 —— ① 选择系统（x64 / x86 32 位 / Win7 8 兼容，卡片带图标与适用系统说明）→ ② 选择内核（Chromium「推荐」/ WebView2「极致轻量」，显示预计大小；当前平台不支持的组合自动置灰并标注原因）→ ③ 安装位置与下载源（默认 `D:\Go Explorer\<内核 平台>`，可浏览修改；底部小提示说明只写入所选目录、多版本互不干扰）。底部固定显示"已选：内核 · 平台 · 大小"摘要与桌面快捷方式 / 开始菜单两个勾选项，右侧主按钮「下载并安装」。
- **进度页**：下载 → 校验 → 解压 三段步骤条 + 大号百分比 + 进度条 + 已下载/总大小/实时速度，可取消。
- **完成页**：绿色对勾动画、安装路径、可选立即启动、完成按钮。
- **安装 / 卸载**：顶部胶囊切换。卸载页列出已安装版本（扫描默认根目录 + 历史记录），支持"选择安装目录…"；卸载时结束该目录所有进程 → 删除桌面与开始菜单快捷方式（开始菜单目录空了则一并移除）→ 删除注册表项 → 重试删除安装目录。
- **下载源**：`installer/sources.js` 依次尝试 Gitee 主仓 → GitHub（均支持自定义下载源输入框）；Gitee 单附件 100MB 上限：大包自动切分 `.part01/.part02…`（92MB/卷），安装向导与自动更新均支持分卷下载拼接并做整体 SHA-256 校验。直连下载（`no-proxy-server`），单源 15 秒无数据或速度过低自动切换下一源。
- **独立卸载入口**：安装目录内生成 `Uninstall Go Explorer.cmd`，并登记 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\GoExplorer-<variant>`，可在 Windows“已安装的应用”中卸载。
- **自动化验证钩子**：`GOEXPLORER_SETUP_TEST="<variant>|<dir>"`、`GOEXPLORER_SETUP_UNINSTALL_TEST="<dir>"`、`GOEXPLORER_SETUP_SHOT="<png>"`、`GOEXPLORER_PKG_BASE="<url>"`、`GOEXPLORER_SETUP_DEMO_OUT` / `GOEXPLORER_SETUP_DEMO_DIR`（演示录制）。

### 下载源与仓库

- GitHub：https://github.com/WiseWang1013/GoExplorer （Release `v1.0.0-beta.1`）
- Gitee：https://gitee.com/WiseWang1013/go-explorer （发行版 `v1.0.0-beta.1`，含分卷附件）
- 安装向导与自动更新的默认下载源顺序：Gitee 主仓 → GitHub。

### 1.0.0-beta.1 验证记录

- 构建：5 个变体 zip + manifest + 安装向导全部产出；单个包最大约 154 MB（远小于 1GB），5 个包 + 安装向导合计约 436 MB，可完整放入 Gitee 单仓库 1GB 配额。
- 端到端全量测试（`scripts/test-variants.js`，本地源经真实安装向导下载/校验/解压）：**5/5 通过** —— 安装成功、Electron 变体 Go 下载服务 `/api/health` 正常、WebView2 外壳进程存活、运行中卸载目录清除干净。
- 多版本共存测试（`scripts/test-coexist.js`）：同时安装并启动多个变体，各自 `data/` 独立、下载服务端口互不相同，卸载其中一个不影响其余。
- 自动更新测试（`scripts/test-update.js`）：旧版本客户端启动后自动从 Gitee 下载当前变体对应的新版本包（分卷拼接 + SHA-256 校验），解压覆盖后自动重启，版本号更新且 `data/` 用户数据保留。
- Gitee 分卷下载：真实从 Gitee 分卷下载拼接 + SHA-256 校验通过。
- 清理：Firefox 版本相关的安装包、运行时、桌面与开始菜单快捷方式、`%APPDATA%/Mozilla`、`%LOCALAPPDATA%/Mozilla` 残留均已清除。
