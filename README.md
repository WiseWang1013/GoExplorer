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

## 二、关于内核与版本（全部 Chromium 内核）

自 1.0.0 Beta 起**所有版本统一采用 Chromium（Blink）内核**（Electron 内嵌），每个安装包自带内核，不依赖电脑上已装的浏览器。提供三种类型，同时满足新老系统：

| 类型 | 变体 ID | 内核 / 运行时 | 适用系统 |
|---|---|---|---|
| 标准版 x64 | `win-x64-chromium` | Electron 45.8.2（Blink / Chromium） | Windows 10 / 11 64 位，性能最好 |
| 轻量版 x86 | `win-x86-chromium` | Electron 22.3.27（32 位，Blink / Chromium） | Windows 7 ~ 11（32 位老电脑） |
| 兼容版 x64 | `win7x64-chromium` | Electron 22.3.27（64 位，Blink / Chromium） | Windows 7 / 8 / 8.1 老系统优化 |

- **Edge WebView2**、**Firefox(Gecko)（含旧 `src/webview2`、`src/firefox` 外壳）均已下线并清理**，不再构建与分发。
- **安装向导**：原生 .NET 4.0 WinForms 单文件程序（约 0.9MB），**兼容 Windows XP 一直到 Windows 11**，不需要管理员权限；提供联网版（按所选下载源在线下载）与离线版（内嵌完整 zip，无需联网）。
- **插件系统**：内置插件商店（设置 → 插件），自动搜索 GitHub / Gitee 插件仓库（`WiseWang1013/go-explorer-plugins`），可自选下载源；插件以「内嵌」方式接入浏览器（工具栏按钮、页面样式、剪贴板、查看器等），插件设置自动整合进浏览器设置页；插件框架与规范见该仓库 `docs/PLUGIN-SPEC.md`。工具栏上的插件入口统一收拢为一个 **Edge 风格插件菜单**（拼图按钮 → 浮动面板列出已安装插件，可点击运行、固定到工具栏、进入管理 / 获取更多插件），不再每个插件占一个工具栏图标；页面保持可见。
- **便携数据目录**：配置、书签、历史、下载、插件、Local Storage、Cache 等**全部数据与缓存只存放在应用目录的 `data/` 下**（打包版 `<安装目录>/data`，源码运行 `<项目根>/data`），不向 `AppData` 或用户目录写入任何内容。
- **图标**：全部应用图标（EXE、窗口 / 任务栏、安装向导、快捷方式、新标签页与界面 Logo）统一使用用户提供的 `D:/GoExplorer.png`（手写 “Ge” 标识）。

---

## 三、搜索引擎

地址栏支持直接输入关键词搜索；地址栏右侧的引擎图标按钮可弹出**独立浮动菜单**选择搜索引擎（页面内容保持显示、不会被遮挡或隐藏，配色跟随浏览器浅色 / 深色主题），每一项都显示该引擎自己的官方原色图标（`assets/engines/`）。预置 31 个引擎：

> Google、Microsoft Bing、DuckDuckGo、Brave、Yahoo!、Yandex、百度、Cốc Cốc、Daum、Ecosia、Freespoke、Info.com、Kagi、Karma Search、Lilo、Mojeek、Nona、OceanHero、Perplexity、PrivacyWall、Quendu.com、Qwant、Seznam.cz、Startpage、WWF Panda Search、Yep、You.com、네이버、SearXNG、维基百科、必应中国

**按要求未加入 360、搜狗、2345。** 引擎清单与 URL 模板见 `src/shared/search-engines.js`，加新引擎只需往数组里加一项并把图标放进 `assets/engines/`。

---

## 三·补、界面、设置与语言

- **默认新标签页内嵌在 EXE 中**：HTML 以字符串模板形式写在 `src/shared/newtab-template.js`，运行时用 `data:` URL 加载，**不依赖外部 HTML 文件**，启动即打开，和普通浏览器一致。
  - 快捷方式使用各网站官方 favicon（必应、谷歌、GitHub、B站、知乎等）。
  - 点击右下角「自定义」可进入编辑模式，**添加/删除快捷方式**，配置持久化到 `config.json`。
- **界面语言可切换**：设置 → 常规 → 界面语言，支持 简体中文 / English，切换即时生效。字典在 `src/shared/i18n.js`。
- **设置面板**：右侧滑出式正常弹窗（带遮罩），风格与整体统一，分六类：常规、搜索引擎、下载、外观、插件、关于。
  - 常规：界面语言、启动页（新标签页 / 自定义网址）
  - 搜索引擎：卡片式选择默认引擎
  - 下载：下载目录、并行连接数、分块大小
  - 外观：主题（浅色 / 深色 / 跟随系统）
  - 插件：内置插件商店（搜索 + 下载源选择：自动 / Gitee / GitHub；安装 / 更新）+ 已安装插件的启用开关、卸载与插件自带设置项
  - 关于：内嵌内核信息、软件更新
- **图标**：界面控件统一使用线性描边 SVG（stroke 风格），克制简洁；应用图标统一为用户提供的 “Ge” 标识（`D:/GoExplorer.png` → `assets/app.ico` / `assets/icon.png` / `assets/logo.png`）。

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
| 全屏 | `F11`（`Esc` 退出全屏） |
| 网页放大 / 缩小 | `Ctrl + =` / `Ctrl + -`（或 `Ctrl + 滚轮`） |
| 重置网页缩放 | `Ctrl + 0`（或点击地址栏右侧缩放徽章） |
| 收藏当前页 | `Ctrl + D` |
| 切换标签 | `Ctrl + Tab` / `Ctrl + 1…8` / `Ctrl + 9` |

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
│   │   ├── engine-manager.js # 内核/变体信息
│   │   ├── plugins.js        # 插件框架：商店目录、下载校验、安装/卸载、设置、页面 CSS 注入
│   │   ├── zip.js            # 零依赖 ZIP 读取/解压（安装插件）
│   │   ├── updater.js        # 自动更新（Gitee / GitHub Release）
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
├── installer/native/         # 原生安装向导（.NET 4.0 WinForms，XP–11 通用，产物约 0.9MB）
│   ├── Core.cs               # 清单解析、下载/分卷/缓存、SHA-256、解压、快捷方式、卸载、离线内嵌
│   ├── Ui.cs / MainForm.cs   # 安装/卸载界面（版本卡片、下载源下拉、进度、完成、卸载列表）
│   └── Program.cs            # 入口 + /install、/uninstall 命令行
├── assets/app.ico            # 应用图标（用户提供的毛笔 Go 字，多尺寸）
├── scripts/
│   ├── start.js              # 启动编排
│   ├── build-variants.js     # 构建三个 Chromium 变体 zip + manifest.json
│   ├── build-setup.js        # 编译原生向导 + 生成联网版 / 离线版安装包
│   ├── upload-release.js     # 上传 GitHub / Gitee Release（Gitee 自动分卷）
│   └── make-icon.js          # PNG→ICO 生成脚本
├── D:/app/go-explorer-plugins/  # 插件仓库（独立 git 仓库：规范、schema、打包工具、示例插件、registry）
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

## 十一、1.0.0 Beta：三版本 Chromium、原生安装向导、插件系统与自动更新

自 `1.0.0-beta.1` 起**全部版本统一采用 Chromium（Blink）内核**，分为三种类型；配套约 0.9MB 的原生安装向导（联网版 + 离线版，Windows XP – 11 通用）、内置插件商店（GitHub / Gitee 双仓库）与浏览器自动更新。

### 版本矩阵（`dist-packages/`）

| 文件 | 平台 | 内核 | 大小 | 说明 |
|---|---|---|---|---|
| `GoExplorer-Setup-1.0.0-beta.1.exe` | 统一安装向导（联网版） | — | ~0.9 MB | 选版本 + 选下载源 → 在线下载 → 安装 / 卸载；XP–11 通用 |
| `GoExplorer-Setup-1.0.0-beta.1-Offline-x64.exe` | 标准版 x64 离线包 | 内嵌 zip | ~156 MB | 无需联网直接安装 |
| `GoExplorer-Setup-1.0.0-beta.1-Offline-x86.exe` | 轻量版 x86 离线包 | 内嵌 zip | ~93 MB | 无需联网直接安装 |
| `GoExplorer-Setup-1.0.0-beta.1-Offline-Win7x64.exe` | 兼容版 x64 离线包 | 内嵌 zip | ~98 MB | 无需联网直接安装 |
| `GoExplorer-1.0.0-beta.1-win-x64-chromium.zip` | 标准版 x64（Win10/11） | Blink (Chromium) | ~155 MB | Electron 45.8.2 内嵌内核 |
| `GoExplorer-1.0.0-beta.1-win-x86-chromium.zip` | 轻量版 x86（Win7–11） | Blink (Chromium) | ~92 MB | Electron 22.3.27 32 位 |
| `GoExplorer-1.0.0-beta.1-win7x64-chromium.zip` | 兼容版 x64（Win7/8/8.1） | Blink (Chromium) | ~98 MB | Electron 22.3.27 64 位 |
| `manifest.json` | — | — | <1 KB | 文件名 / 大小 / SHA-256 / platform / kernel / engineName / edition |

### 插件系统（内置插件商店）

- 插件仓库：GitHub `WiseWang1013/go-explorer-plugins` + Gitee `WiseWang1013/go-explorer-plugins`（公开，纯静态文件直链）。
- 仓库内容：`registry.json`（商店目录：id/名称/版本/描述/标签/图标/大小/SHA-256）、`dist/<id>-<version>.zip`（每个插件一个 zip：`plugin.json` + `main.js`）、`docs/PLUGIN-SPEC.md`（完整规范与 API）、`schema/plugin.schema.json`、`tools/pack.js`（零依赖打包/校验工具）、`plugins/template/`（新插件模板）、示例插件 `copy-link-md`（复制为 Markdown 链接）与 `page-dark`（网页深色模式）。
- 主进程 `src/main/plugins.js`：下载源映射（Gitee raw / GitHub jsDelivr CDN → raw → github raw），目录 60s TTL 缓存；安装时下载 zip → 校验大小与 SHA-256 → 解压到 `<userData>/plugins/<id>/` → 规范化 `plugin.json`；支持卸载、启用/停用、插件设置（含联动回调）与页面 CSS 注入（`webContents.insertCSS`，dom-ready 自动重注）。`src/main/zip.js` 为无第三方依赖的 ZIP 读取/解压（store + deflate，防路径穿越）。
- 渲染层 `src/renderer/app.js`：设置 → 插件页集成商店（搜索、下载源下拉：自动 / Gitee / GitHub、刷新、卡片列表带「安装 / 已安装 / 更新」）与已安装列表（启用开关、卸载、按 `plugin.json` 的 `settings` schema 自动生成设置控件）；插件入口 `main.js` 以 `new Function('api', code)` 注入 `api`：`plugin`、`settings(get/set/onChange)`、`toolbar.addButton`（工具栏按钮）、`tabs`、`clipboard`、`notify`、`styles.setPageCSS`。示例插件装的工具栏按钮会显示在地址栏右侧 `#plugin-buttons` 区域。
- 插件设置持久化在 `<userData>/plugins-state.json`，版本变化后商店卡片出现「更新」。

### 原生安装向导（installer/native，.NET 4.0 WinForms）

- **界面**：浅蓝渐变底 + 白色圆角卡片 + 蓝色主色。顶部应用图标、标题、版本胶囊、语言切换（中文/English）、最小化/关闭；胶囊标签页「安装 / 卸载」。
- **安装页**：三张版本卡片（图标 + 标题 + 适用系统 + 安装包大小 + 选中标记）；下载源下拉（自动先 Gitee 后 GitHub / Gitee / GitHub）；安装位置文本框 + 浏览；桌面快捷方式 / 开始菜单勾选；底部提示与主按钮「下载并安装」（离线版显示「立即安装」与「离线安装包 · 无需联网」，下拉置灰）。
- **进度页**：大号百分比、进度条、步骤条（下载 → 校验 → 解压）、详情行（已下载/总大小 · 实时速度 · 分卷 · 源）、取消安装；失败时显示原因与「重试 / 返回」。
- **完成页**：绿色对勾徽标、安装路径、「立即启动 Go Explorer」勾选与「完成」。
- **卸载页**：扫描已安装版本（默认根目录 + 子目录 + 历史记录 + 注册表）列出，点击「卸载」弹自绘确认框；卸载时结束占用进程 → 删除桌面/开始菜单快捷方式 → 删除注册表项 → 重试删除目录。
- **下载逻辑（Core.cs）**：纯 `HttpWebRequest` 直连（无代理），单源连接/读取 15s 超时，15s 窗口平均速度 <12KB/s 自动切换下一源；Gitee 超过 100MB 的包按 92MB 分卷（`file.partNN`）依次下载拼接并校验分片大小；整体校验 SHA-256；解压用内嵌的 7za（ia32，兼容 32/64 位系统），可取消；下载缓存放在安装目录父级 `.goexplorer-cache`，成功后清理。
- **离线安装包**：在联网版向导 exe 尾部追加 zip 与 80 字节 Footer（64 字节 variant + int64LE zip 长度 + magic `GOEXOFF1`），安装时直接从自身读取 zip；安装目录里的卸载副本只复制向导本体（剥离内嵌 zip），不浪费空间。
- **卸载入口**：安装目录生成 `Uninstall Go Explorer.cmd` 与隐藏的 `.goexplorer-setup.exe`（约 0.9MB），并登记 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\GoExplorer-<variant>`；从安装目录内调用卸载时会先把自身复制到 `%TEMP%` 再执行，避免自锁导致目录删不掉。
- **自更新（联网版）**：向导启动时在后台扫描 Gitee / GitHub 仓库的最新 Release 并比较版本号；发现新版本自动下载新版联网向导，校验后切换到新版向导（保留已选版本、下载源、安装位置、快捷方式选项与页签；若此前已点「下载并安装」则自动继续），下载失败时回退为直接用最新版本清单原地安装；离线版不联网检查，`/no-selfupdate` 或 `GOEXPLORER_SETUP_NO_UPDATE=1` 可跳过；临时副本退出后自动清理。安装页右上角实时显示检查 / 下载 / 已是最新 / 已切换状态。
- **已安装版本检测**：除 `.goexplorer-install.json` 外，只要目录内有 `Go Explorer.exe` 且有 `resources/app.asar` 或 `resources/variant.json` 也视为有效安装，缺少记录时从 `resources/variant.json` 还原版本号与变体（兼容自动更新覆盖或手动解压的目录）；扫描范围含默认根目录及子目录、各固定磁盘根目录、`%LOCALAPPDATA%\Programs`、`%APPDATA%`、桌面 / 开始菜单快捷方式、历史记录与注册表。浏览器自更新（`robocopy /MIR`）已排除 `.goexplorer-install.json`、`.goexplorer-setup.exe`、`Uninstall Go Explorer.cmd`，升级后卸载入口与检测记录不再丢失。
- **命令行**：`GoExplorerSetup.exe /uninstall "<dir>"`、`/install <variant> "<dir>" [source] [--no-shortcuts]`、`/variant`、`/dir`、`/source`、`/lang en|zh`、`/no-selfupdate`、`/autostart`、`/no-desktop`、`/no-start`、`/tab install|uninstall`。
- **自动化验证钩子**：`GOEXPLORER_SETUP_AUTO=install|uninstall|pages|error|watch`、`GOEXPLORER_SETUP_AUTO_QUIT_MS`、`GOEXPLORER_SETUP_SHOT_DIR`（分阶段截图 01-install / 02-progress / 02b-extract / 03-done / 02-error 等；`watch` 模式输出 `watch.log` 记录自更新状态变化）、`GOEXPLORER_SETUP_UNINSTALL_DIR`、`GOEXPLORER_PKG_BASE`（本地源，如 `http://127.0.0.1:8902`）、`GOEXPLORER_SETUP_SOURCE`、`GOEXPLORER_SETUP_LANG`、`GOEXPLORER_SETUP_NO_UPDATE=1`（跳过自更新）、`GOEXPLORER_SETUP_FORCE_FALLBACK=1`（模拟新版向导下载失败以验证回退）。
- **构建**：`node scripts/build-setup.js` 编译 native 并生成联网版与三个离线版（自动校验大小）；`scripts/upload-release.js` 负责上传两端 Release（Gitee 超 100MB 自动分卷；离线版仅在 GitHub 提供完整文件，Gitee 只传可直装的离线 x86 与联网版向导）。

### 下载源与仓库

- 主程序 GitHub：https://github.com/WiseWang1013/GoExplorer （Release `v1.0.0-beta.1`）
- 主程序 Gitee：https://gitee.com/WiseWang1013/go-explorer （发行版 `v1.0.0-beta.1`）
- 插件仓库 GitHub：https://github.com/WiseWang1013/go-explorer-plugins
- 插件仓库 Gitee：https://gitee.com/WiseWang1013/go-explorer-plugins
- 插件商店源顺序：Gitee raw → GitHub jsDelivr CDN → GitHub raw → github.com/raw；安装向导与自动更新默认源顺序：Gitee → GitHub。

### 1.0.0-beta.1 验证记录

- 变体构建：`node scripts/build-variants.js` 一次产出 `win-x64-chromium`（155MB）、`win-x86-chromium`（92MB）、`win7x64-chromium`（98MB）三个 zip 与 `manifest.json`；旧变体与 `build-out` 自动清理。
- 插件端到端（UI 自动化）：设置 → 插件从 Gitee 拉取目录（2 个插件）→ 安装 `copy-link-md` 与 `page-dark` → 工具栏出现两个插件按钮 → 点按钮复制 HTML 链接到剪贴板 → 修改插件设置（格式 / 深色强度）即时生效 → 深色模式注入页面（`filter: invert(0.9) hue-rotate(180deg)`、背景 `#111`）→ 停用/启用/卸载正常。
- 插件打包：`node tools/pack.js` 生成 2 个 zip + `registry.json`，`--check` 校验通过；仓库已推送 GitHub / Gitee 并设为公开。
- 原生向导界面截图：安装页（中文 / 英文 / 离线版）、进度页、解压页、完成页、卸载列表页、卸载完成页均渲染正常。
- 向导端到端（本地源 127.0.0.1:8902）：`/variant win-x86-chromium /dir ...` 在线下载 → SHA-256 校验 → 解压 → 桌面/开始菜单快捷方式 → 安装记录 → 启动卸载清理（目录、快捷方式、开始菜单目录均删除）。
- 离线包端到端：`Offline-x86.exe` 不设任何网络源，直接「离线包直装」完成安装；安装目录内 `.goexplorer-setup.exe` 仅 0.9MB（已剥离内嵌 zip）；通过安装目录里的 `.goexplorer-setup.exe /uninstall` 完成自卸载。
- 打包版冒烟：已安装的 x86 版启动 → 设置 → 插件从 Gitee 拉取 2 个插件卡片 → 运行时插件列表与工具栏区域正常。

---

## 十二、1.0.0-beta.1 更新：浏览功能补全、离线小游戏、图标统一与安装向导重写（2026-12-20）

### 浏览器常规功能
- **全屏 / 网页缩放**：工具栏全屏按钮与 `F11` 切换窗口全屏；`Ctrl + =` / `Ctrl + -` / `Ctrl + 滚轮` / 地址栏缩放徽章按 25%–500% 调整**当前标签页网页内容**缩放（不是窗口最大化），`Ctrl + 0` 或点击徽章恢复 100%，徽章仅非 100% 时显示。
- **收藏夹**：地址栏星标一键收藏 / 取消；工具栏收藏面板支持搜索、打开、单条删除与清空；设置 → 收藏夹可搜索、删除、清空。
- **历史记录**：访问的 http(s) 页面自动按日期（今天 / 昨天 / 更早）记录；设置 → 历史记录可搜索、单条删除、清空。
- **下载记录**：下载面板与设置中均可查看历史下载（今天 / 昨天 / 日期），已完成任务可「打开」文件，支持单条删除与清空。
- **清除浏览数据**：设置 → 隐私与安全，可选时间范围（过去 1 小时 / 24 小时 / 7 天 / 全部）与数据类型（历史记录、下载记录、收藏夹、Cookie 和站点数据、缓存的图片和文件），确认后清除并刷新统计（历史 / 下载 / 收藏数量）。
- **新标签页**：顶部显示 Ge 标志（`assets/logo.png` 内联进 `data:` 页面，深色主题自动反色）；搜索框输入 `GoExplore>_<Game` 或地址栏输入口令即可把当前页变成内嵌离线小游戏。

### 断网离线小游戏（`src/renderer/offline-game.html`，非插件）
- 内嵌于浏览器，简约风格与浏览器一致；支持简单 / 普通 / 困难三档、皮肤、排行榜与成就（本地存储 `xqmz_*`），可删除单条成绩或清空。
- **触控模式**：页内按钮一键切换「触控 / 键鼠」；触控模式下左下角出现《我的世界》式方向键方块，支持鼠标 / 触控操作。
- **断网页嵌入**：打不开的 http(s) 页面显示浏览器错误页（`error.html`），错误页提供「离线小游戏 · 小球闯迷宫」按钮，以 iframe 就地嵌入游戏，可关闭返回错误页。

### 图标统一
- 全部默认图标（窗口、任务栏、应用 exe、桌面 / 开始菜单快捷方式、安装向导、新标签页品牌标、插件默认图标）统一为用户提供的 `D:/GoExplorer.png`（黑白手写 "Ge"）；由 `scripts/make-icon.js` 生成 256×256 方图多尺寸 `assets/app.ico`、`assets/icon.png`、`installer/icon.ico` 与 `assets/logo.png`。

### 安装向导重写（`installer/native`）
- 改为**直角矩形**窗口与控件，按系统 DPI 等比缩放（字体 / 线条 / 控件不再位图拉伸发虚），嵌入 `assets/logo.png` 作为 Ge 标志。
- 界面与操作逻辑对齐浏览器：顶部标题栏（图标 + 标题 + 版本胶囊 + 语言切换 + 最小化 / 关闭）、胶囊标签页（安装 / 卸载）、更紧凑的版本卡片与下载源 / 安装位置 / 快捷方式选项、进度页与完成页；卸载列表改为统一行控件。保留自动更新与离线包直装逻辑。

### 渲染进程崩溃自愈（修复空白标签页）
- `render-process-gone` 自愈改为**重建该标签页的 WebContentsView**（而不是向已死亡的 webContents 反复 `loadURL`），并限制 10 秒内连续崩溃次数（超过 3 次显示错误页），彻底杜绝「崩溃 → 重载失败 → 再崩溃」的死循环。
- 内置页面（新标签页 / 离线小游戏）加载失败时短延迟重试并自动重建视图一次；错误页「重新加载」按失败 URL 重新导航（`src/preload/content.js` 仅暴露最小化的 `goExplorerPage.retry` 桥接），地址栏输入与网页搜索跳转保持正常。
