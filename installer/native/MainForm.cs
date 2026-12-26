using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Timer = System.Windows.Forms.Timer;
using System.Windows.Forms;

namespace GoExplorerSetup
{
    // Go Explorer 安装向导：与浏览器一致的浅色简约界面（560×457 圆角无边框窗口）
    public class MainForm : Form
    {
        // ---------- 状态 ----------
        bool zh = true;
        EmbeddedPayload offline;
        List<string> variants = new List<string>();
        string selectedVariant = "win-x64-chromium";
        string source = "auto";
        string customSource = "";
        string page = "install";          // install / uninstall / progress / done
        string tab = "install";
        string doneMode = "install";      // install / uninstall
        string resultDir = "";
        string resultExe = "";
        string uninstallDir = "";
        string resultLabel = "";
        string cmdDir = "";
        string installDir = "";
        bool busy;
        bool uninstallMode;
        bool applying;
        bool closingAuto;
        string lastError = "";

        // ---------- 在线向导自更新 ----------
        Label lblUpdate;
        bool noSelfUpdate;
        bool autoStart;
        string startTab = "";
        bool deskDefault = true, startDefault = true;
        bool checkDone;
        bool pendingInstall;
        volatile string updState = "idle";   // idle / checking / found / uptodate / fallback / failed / handover
        volatile string updLatest = "";
        volatile int setupPct = 0;
        DownloadJob setupJob;
        ReleaseInfo latestRelease;

        // ---------- 标题栏 ----------
        CapButton btnLang, btnMin, btnClose;
        SegmentTabs tabs;

        // ---------- 页面 ----------
        BufferedPanel pageInstall, pageProgress, pageDone, pageUninstall;
        ChoiceRow[] cards = new ChoiceRow[0];
        Label lblChoose, lblOffline, lblSrc, lblSrcHint, lblDir, lblInfo, lblStatus;
        SelectBox cmbSource;
        RoundInput txtDir;
        CheckBox2 chkDesktop, chkStart, chkLaunch;
        RoundButton btnAction, btnBrowse;

        Label lblPTitle, lblPSub, lblPct, lblPDetail, lblPSteps, lblPErr;
        ThinBar prog;
        RoundButton btnCancel, btnRetry, btnPBack;

        Label lblDTitle, lblDPath;
        Badge badge;
        RoundButton btnDone;

        Label lblUTitle, lblUSub, lblUEmpty;
        Panel listPanel;
        RoundButton btnRefresh;

        Font fBig = T.F(40f, true);

        // ---------- 运行期 ----------
        Thread worker;
        DownloadJob job;
        volatile ProgressInfo lastProgress;
        Timer uiTimer;
        int animVal = 8, animDir = 1;

        // ---------- 测试钩子 ----------
        string shotRoot = "";
        string autoMode = "";
        bool capturedProg, capturedExtract;

        [DllImport("user32.dll")]
        static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        // ===================== 初始化 =====================
        public MainForm()
        {
            AppInfo.EnsureLoaded();
            offline = EmbeddedPayload.Detect();
            foreach (var v in AppInfo.VariantOrder)
            {
                if (AppInfo.Packages.ContainsKey(v)) variants.Add(v);
            }
            if (offline != null)
            {
                if (offline.Variant != "" && AppInfo.Packages.ContainsKey(offline.Variant) && !variants.Contains(offline.Variant))
                    variants.Insert(0, offline.Variant);
                if (AppInfo.Packages.ContainsKey(offline.Variant)) selectedVariant = offline.Variant;
            }

            // 语言与命令行
            zh = Thread.CurrentThread.CurrentUICulture.TwoLetterISOLanguageName == "zh";
            string envLang = Env("GOEXPLORER_SETUP_LANG");
            if (envLang != "") zh = !envLang.ToLowerInvariant().StartsWith("en");
            string[] args = Environment.GetCommandLineArgs();
            for (int i = 1; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "/lang" && i + 1 < args.Length) zh = !args[++i].ToLowerInvariant().StartsWith("en");
                else if (a.StartsWith("/lang=", StringComparison.OrdinalIgnoreCase)) zh = !a.Substring(6).ToLowerInvariant().StartsWith("en");
                else if (a == "/variant" && i + 1 < args.Length) { string v = args[++i]; if (AppInfo.Packages.ContainsKey(v)) selectedVariant = v; }
                else if (a == "/source" && i + 1 < args.Length) source = args[++i];
                else if (a == "/dir" && i + 1 < args.Length) cmdDir = args[++i];
                else if (a == "/no-selfupdate") noSelfUpdate = true;
                else if (a == "/autostart") autoStart = true;
                else if (a == "/no-desktop") deskDefault = false;
                else if (a == "/no-start") startDefault = false;
                else if (a == "/tab" && i + 1 < args.Length) startTab = args[++i];
            }
            if (Env("GOEXPLORER_SETUP_NO_UPDATE") == "1") noSelfUpdate = true;
            string envSource = Env("GOEXPLORER_SETUP_SOURCE");
            if (envSource != "")
            {
                if (envSource == "auto" || envSource == "gitee" || envSource == "github") source = envSource;
                else customSource = envSource;
            }
            string envVar = Env("GOEXPLORER_SETUP_VARIANT");
            if (envVar != "" && AppInfo.Packages.ContainsKey(envVar)) selectedVariant = envVar;
            if (offline != null) selectedVariant = offline.Variant;

            installDir = cmdDir != "" ? cmdDir : Installer.DefaultInstallRoot();

            // 窗体
            Text = "Go Explorer Setup";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(T.P(T.CW), T.P(T.TitleH + T.CH));
            DoubleBuffered = true;
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = Color.White;
            Font = T.FSmall;
            KeyPreview = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            BuildUi();
            ScaleTree(this);
            ApplyTexts();
            chkDesktop.Checked = deskDefault;
            chkStart.Checked = startDefault;
            ShowPage("install");
            if (string.Equals(startTab, "uninstall", StringComparison.OrdinalIgnoreCase))
            {
                tab = "uninstall";
                ShowPage("uninstall");
            }

            uiTimer = new Timer();
            uiTimer.Interval = 120;
            uiTimer.Tick += delegate { OnUiTimer(); };
            uiTimer.Start();

            FormClosing += delegate(object s, FormClosingEventArgs e)
            {
                if (job != null) job.Canceled = true;
            };
            Shown += delegate { StartTestHarness(); OnShownStartup(); };
        }

        // ===================== 构建界面 =====================
        // 按系统 DPI 统一缩放所有控件的位置与尺寸（逻辑像素 → 物理像素）
        void ScaleTree(Control root)
        {
            if (T.S == 1f) return;
            foreach (Control c in root.Controls)
            {
                c.Location = new Point(T.P(c.Location.X), T.P(c.Location.Y));
                c.Size = new Size(T.P(c.Width), T.P(c.Height));
                ScaleTree(c);
            }
        }

        Label MkLabel(string text, Font f, Color c, int x, int y, int w, int h)
        {
            var l = new Label();
            l.Text = text;
            l.Font = f;
            l.ForeColor = c;
            l.BackColor = Color.Transparent;
            l.Location = new Point(x, y);
            l.Size = new Size(w, h);
            l.UseMnemonic = false;
            return l;
        }

        RoundButton MkBtn(string text, RoundButton.Kind kind, int x, int y, int w, int h, Font f)
        {
            var b = new RoundButton();
            b.Style = kind;
            b.Text = text;
            b.Location = new Point(x, y);
            b.Size = new Size(w, h);
            b.Font = f;
            return b;
        }

        BufferedPanel MkPage()
        {
            var p = new BufferedPanel();
            p.Location = new Point(0, T.TitleH);
            p.Size = new Size(T.CW, T.CH);
            p.Visible = false;
            Controls.Add(p);
            return p;
        }

        void BuildUi()
        {
            int cx = 28;              // 左右边距
            int cw = T.CW - cx * 2;   // 内容宽度 502

            // ---------- 标题栏：语言 / 最小化 / 关闭 ----------
            btnLang = new CapButton();
            btnLang.IsText = true;
            btnLang.Font = T.FTiny;
            btnLang.Text = "EN";
            btnLang.Size = new Size(40, 30);
            btnLang.Location = new Point(T.CW - 96, 5);
            btnLang.Click += delegate
            {
                if (busy) return;
                zh = !zh;
                ApplyTexts();
                if (page == "uninstall") RefreshUninstallList();
                Invalidate(true);
            };
            btnMin = new CapButton();
            btnMin.Size = new Size(28, 30);
            btnMin.Location = new Point(T.CW - 56, 5);
            btnMin.Click += delegate { WindowState = FormWindowState.Minimized; };
            btnClose = new CapButton();
            btnClose.IsClose = true;
            btnClose.Size = new Size(28, 30);
            btnClose.Location = new Point(T.CW - 28, 5);
            btnClose.Click += delegate { Close(); };
            Controls.Add(btnLang); Controls.Add(btnMin); Controls.Add(btnClose);

            // 安装 / 卸载 分段
            tabs = new SegmentTabs();
            tabs.Location = new Point(188, 5);
            tabs.Size = new Size(128, 30);
            tabs.Changed += delegate(int idx)
            {
                if (busy) { tabs.SelectedIndex = tab == "uninstall" ? 1 : 0; tabs.Invalidate(); return; }
                tab = idx == 0 ? "install" : "uninstall";
                ShowPage(tab);
            };
            Controls.Add(tabs);

            // ============ 安装页 ============
            pageInstall = MkPage();

            lblChoose = MkLabel("", T.F(15f, true), T.Ink, cx, 16, 220, 24);
            lblOffline = MkLabel("", T.FSmallB, T.Accent, cx + 200, 18, cw - 200, 22);
            lblOffline.TextAlign = ContentAlignment.MiddleRight;
            lblUpdate = MkLabel("", T.FSmallB, T.Muted, cx + 170, 18, cw - 170, 22);
            lblUpdate.TextAlign = ContentAlignment.MiddleRight;
            pageInstall.Controls.Add(lblChoose);
            pageInstall.Controls.Add(lblOffline);
            pageInstall.Controls.Add(lblUpdate);

            cards = new ChoiceRow[variants.Count];
            for (int i = 0; i < variants.Count; i++)
            {
                var c = new ChoiceRow();
                c.Pkg = AppInfo.GetPkg(variants[i]);
                c.Zh = zh;
                c.Location = new Point(cx, 48 + i * 48);
                c.Size = new Size(cw, 42);
                c.Selected = variants[i] == selectedVariant;
                c.Dim = offline != null && variants[i] != offline.Variant;
                c.Picked += delegate(ChoiceRow row)
                {
                    if (busy || offline != null) return;
                    selectedVariant = row.Pkg.Id;
                    foreach (var cc in cards)
                    {
                        cc.Selected = cc.Pkg != null && cc.Pkg.Id == selectedVariant;
                        cc.Invalidate();
                    }
                };
                pageInstall.Controls.Add(c);
                cards[i] = c;
            }

            // 下载源
            lblSrc = MkLabel("", T.FBody, T.Sub, cx, 204, 60, 30);
            lblSrc.TextAlign = ContentAlignment.MiddleLeft;
            pageInstall.Controls.Add(lblSrc);

            cmbSource = new SelectBox();
            cmbSource.Location = new Point(90, 204);
            cmbSource.Size = new Size(240, 30);
            cmbSource.Changed += delegate(int i)
            {
                if (applying) return;
                source = i == 1 ? "gitee" : (i == 2 ? "github" : "auto");
            };
            pageInstall.Controls.Add(cmbSource);

            lblSrcHint = MkLabel("", T.FTiny, T.Muted, 344, 198, 186, 42);
            pageInstall.Controls.Add(lblSrcHint);

            // 安装位置
            lblDir = MkLabel("", T.FBody, T.Sub, cx, 244, 60, 30);
            lblDir.TextAlign = ContentAlignment.MiddleLeft;
            pageInstall.Controls.Add(lblDir);

            txtDir = new RoundInput();
            txtDir.Location = new Point(90, 244);
            txtDir.Size = new Size(374, 30);
            txtDir.Text = installDir;
            pageInstall.Controls.Add(txtDir);

            btnBrowse = MkBtn("", RoundButton.Kind.Secondary, 470, 244, 60, 30, T.FSmall);
            btnBrowse.Click += delegate
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    dlg.ShowNewFolderButton = true;
                    dlg.Description = L("选择 Go Explorer 的安装位置", "Choose where to install Go Explorer");
                    string cur = txtDir.Text.Trim();
                    try { if (Directory.Exists(cur)) dlg.SelectedPath = cur; } catch (Exception) { }
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        string p = dlg.SelectedPath;
                        txtDir.Text = Path.Combine(p, "Go Explorer");
                        SetStatus("", false);
                    }
                }
            };
            pageInstall.Controls.Add(btnBrowse);

            // 快捷方式
            chkDesktop = new CheckBox2();
            chkDesktop.Checked = true;
            chkDesktop.Location = new Point(90, 286);
            pageInstall.Controls.Add(chkDesktop);
            chkStart = new CheckBox2();
            chkStart.Checked = true;
            chkStart.Location = new Point(300, 286);
            pageInstall.Controls.Add(chkStart);

            lblInfo = MkLabel("", T.FTiny, T.Muted, 90, 314, cw - 62, 18);
            pageInstall.Controls.Add(lblInfo);

            lblStatus = MkLabel("", T.FSmall, T.Muted, cx, 340, 320, 46);
            pageInstall.Controls.Add(lblStatus);

            btnAction = MkBtn("", RoundButton.Kind.Primary, T.CW - cx - 180, 348, 180, 40, T.FBtn);
            btnAction.Click += delegate { StartInstall(); };
            pageInstall.Controls.Add(btnAction);

            // ============ 进度页 ============
            pageProgress = MkPage();

            lblPTitle = MkLabel("", T.F(15f, true), T.Ink, cx, 50, cw, 26);
            lblPSub = MkLabel("", T.FSmall, T.Sub, cx, 80, cw, 20);
            lblPct = MkLabel("0%", fBig, T.Ink, 0, 108, T.CW, 66);
            lblPct.TextAlign = ContentAlignment.MiddleCenter;
            lblPDetail = MkLabel("", T.FSmall, T.Sub, 24, 204, T.CW - 48, 20);
            lblPDetail.TextAlign = ContentAlignment.MiddleCenter;
            lblPDetail.AutoEllipsis = true;
            prog = new ThinBar();
            prog.Location = new Point(70, 190);
            prog.Size = new Size(T.CW - 140, 6);
            lblPSteps = MkLabel("", T.FTiny, T.Muted, cx, 230, cw, 20);
            lblPSteps.TextAlign = ContentAlignment.MiddleCenter;
            lblPErr = MkLabel("", T.FSmall, T.Danger, 44, 250, T.CW - 88, 56);
            lblPErr.TextAlign = ContentAlignment.MiddleCenter;
            lblPErr.Visible = false;
            btnCancel = MkBtn("", RoundButton.Kind.Secondary, (T.CW - 140) / 2, 348, 140, 38, T.FSmallB);
            btnCancel.Click += delegate
            {
                if (job != null) job.Canceled = true;
                btnCancel.Enabled = false;
                btnCancel.Text = L("正在取消…", "Canceling…");
            };
            btnRetry = MkBtn("", RoundButton.Kind.Primary, 152, 348, 122, 38, T.FSmallB);
            btnRetry.Visible = false;
            btnRetry.Click += delegate
            {
                if (uninstallMode) StartUninstall(uninstallDir, resultLabel);
                else StartInstall();
            };
            btnPBack = MkBtn("", RoundButton.Kind.Secondary, 284, 348, 122, 38, T.FSmallB);
            btnPBack.Visible = false;
            btnPBack.Click += delegate
            {
                busy = false;
                tab = uninstallMode ? "uninstall" : "install";
                tabs.SelectedIndex = uninstallMode ? 1 : 0;
                tabs.Invalidate();
                ShowPage(tab);
            };
            pageProgress.Controls.Add(lblPTitle); pageProgress.Controls.Add(lblPSub);
            pageProgress.Controls.Add(lblPct); pageProgress.Controls.Add(lblPDetail);
            pageProgress.Controls.Add(prog); pageProgress.Controls.Add(lblPSteps);
            pageProgress.Controls.Add(lblPErr);
            pageProgress.Controls.Add(btnCancel); pageProgress.Controls.Add(btnRetry); pageProgress.Controls.Add(btnPBack);

            // ============ 完成页 ============
            pageDone = MkPage();
            badge = new Badge();
            badge.Location = new Point((T.CW - 56) / 2, 62);
            pageDone.Controls.Add(badge);

            lblDTitle = MkLabel("", T.FTitle, T.Ink, cx, 136, cw, 32);
            lblDTitle.TextAlign = ContentAlignment.MiddleCenter;
            lblDPath = MkLabel("", T.FSmall, T.Sub, 44, 176, T.CW - 88, 48);
            lblDPath.TextAlign = ContentAlignment.MiddleCenter;
            chkLaunch = new CheckBox2();
            chkLaunch.Checked = true;
            chkLaunch.Location = new Point(120, 236);
            pageDone.Controls.Add(lblDTitle); pageDone.Controls.Add(lblDPath);
            pageDone.Controls.Add(chkLaunch);
            btnDone = MkBtn("", RoundButton.Kind.Primary, (T.CW - 160) / 2, 348, 160, 40, T.FBtn);
            btnDone.Click += delegate { FinishDone(); };
            pageDone.Controls.Add(btnDone);

            // ============ 卸载页 ============
            pageUninstall = MkPage();

            lblUTitle = MkLabel("", T.F(15f, true), T.Ink, cx, 16, 400, 24);
            lblUSub = MkLabel("", T.FTiny, T.Muted, cx, 44, cw, 34);
            listPanel = new Panel();
            listPanel.Location = new Point(cx, 88);
            listPanel.Size = new Size(cw, 234);
            listPanel.BackColor = Color.White;
            listPanel.AutoScroll = true;
            lblUEmpty = MkLabel("", T.FBody, T.Muted, cx, 186, cw, 30);
            lblUEmpty.TextAlign = ContentAlignment.MiddleCenter;
            lblUEmpty.Visible = false;
            btnRefresh = MkBtn("", RoundButton.Kind.Secondary, cx, 352, 112, 36, T.FSmallB);
            btnRefresh.Click += delegate { RefreshUninstallList(); };
            pageUninstall.Controls.Add(lblUTitle); pageUninstall.Controls.Add(lblUSub);
            pageUninstall.Controls.Add(listPanel); pageUninstall.Controls.Add(lblUEmpty); pageUninstall.Controls.Add(btnRefresh);
        }

        // ===================== 文案 =====================
        string L(string zhText, string enText) { return zh ? zhText : enText; }

        void ApplyTexts()
        {
            applying = true;
            btnLang.Text = zh ? "EN" : "中文";
            btnLang.Invalidate();
            tabs.Items = new string[] { L("安装", "Install"), L("卸载", "Uninstall") };
            tabs.Invalidate();

            // 安装页
            lblChoose.Text = L("选择版本", "Choose edition");
            if (offline != null)
            {
                lblOffline.Text = L("离线安装包 · 无需联网", "Offline package · No network needed");
                lblOffline.Visible = true;
            }
            else lblOffline.Visible = false;

            foreach (var c in cards) { c.Zh = zh; c.Invalidate(); }

            if (offline != null)
            {
                cmbSource.Items = new string[] { L("离线安装包（已内置安装文件）", "Offline package (built-in files)") };
                cmbSource.SelectedIndex = 0;
                cmbSource.Dimmed = true;
                cmbSource.Enabled = false;
            }
            else
            {
                cmbSource.Items = new string[] {
                    L("自动选择（Gitee 优先）", "Auto (Gitee first)"),
                    L("Gitee 国内源", "Gitee"),
                    "GitHub"
                };
                cmbSource.SelectedIndex = source == "gitee" ? 1 : (source == "github" ? 2 : 0);
                cmbSource.Dimmed = false;
                cmbSource.Enabled = true;
            }
            cmbSource.Invalidate();
            applying = false;

            lblSrc.Text = L("下载源", "Source");
            lblSrc.Enabled = offline == null;
            lblSrc.ForeColor = offline == null ? T.Sub : T.Muted;
            if (offline != null)
                lblSrcHint.Text = L("安装包已内嵌在安装向导中，全程无需联网。", "Package is embedded in this setup, no network needed.");
            else
                lblSrcHint.Text = L("自动模式先走 Gitee，过慢或失败会自动切换到 GitHub。", "Auto tries Gitee first and falls back to GitHub.");
            lblSrcHint.ForeColor = offline != null ? T.Accent : T.Muted;

            lblDir.Text = L("安装位置", "Location");
            btnBrowse.Text = L("浏览…", "Browse…");
            chkDesktop.SetText(L("创建桌面快捷方式", "Desktop shortcut"));
            chkStart.SetText(L("添加到开始菜单", "Start menu entry"));

            var pkg = AppInfo.GetPkg(selectedVariant);
            string kernel = pkg != null && pkg.EngineName != "" ? pkg.EngineName : "Blink (Chromium)";
            lblInfo.Text = L("内核：" + kernel + " · 自动创建卸载入口 · 无需管理员权限", "Kernel: " + kernel + " · Uninstall entry created · No admin rights needed");
            btnAction.Text = offline != null ? L("立即安装", "Install now") : L("下载并安装", "Download & Install");
            if (lblStatus.ForeColor != T.Danger) SetStatus(DefaultStatus(), false);

            // 进度页
            btnCancel.Text = L("取消安装", "Cancel");
            btnCancel.Location = new Point((T.P(T.CW) - btnCancel.Width) / 2, T.P(348));
            btnRetry.Text = L("重试", "Retry");
            btnPBack.Text = L("返回", "Back");

            // 完成页
            chkLaunch.SetText(L("立即启动 Go Explorer", "Launch Go Explorer now"));
            chkLaunch.Location = new Point((T.P(T.CW) - chkLaunch.Width) / 2, T.P(236));
            btnDone.Text = L("完成", "Done");
            RefreshDoneTexts();

            // 卸载页
            lblUTitle.Text = L("已安装的版本", "Installed editions");
            lblUSub.Text = L("卸载会删除对应安装目录内的全部文件（包括浏览器数据、插件）以及快捷方式。", "Uninstalling removes the whole install folder (including browser data and plugins) and shortcuts.");
            lblUEmpty.Text = L("未检测到已安装的 Go Explorer", "No installed Go Explorer found");
            btnRefresh.Text = L("刷新列表", "Refresh");
            btnLang.Enabled = !busy;
            RefreshUpdateLabel();
            if (updState == "checking") SetStatus(L("正在检查最新版本…", "Checking for the latest version…"), false);
            else if (updState == "found") UpdateDownloadStatus();
            Invalidate();
        }

        string DefaultStatus()
        {
            if (offline != null) return L("点击「立即安装」开始安装，全程无需联网。", "Click Install now — no internet connection required.");
            return L("建议：Windows 10 / 11 选标准版；老旧 32 位电脑选轻量版；Win7 / 8 / 8.1 选兼容版。",
                "Tip: Windows 10/11 → Standard; older 32-bit PCs → Lite; Windows 7/8/8.1 → Compatible.");
        }

        void RefreshDoneTexts()
        {
            badge.Ok = lastError == "";
            badge.Invalidate();
            if (doneMode == "uninstall")
            {
                lblDTitle.Text = lastError == "" ? L("卸载完成", "Uninstalled") : L("卸载失败", "Uninstall failed");
                lblDPath.Text = lastError == "" ? L("已从 " + resultDir + " 移除 Go Explorer。", "Go Explorer was removed from " + resultDir + ".") : lastError;
                chkLaunch.Visible = false;
            }
            else
            {
                lblDTitle.Text = lastError == "" ? L("安装完成", "Installation complete") : L("安装失败", "Installation failed");
                lblDPath.Text = lastError == "" ? (L("已安装到：", "Installed to: ") + "\r\n" + resultDir) : lastError;
                chkLaunch.Visible = true;
            }
        }

        void SetStatus(string s, bool error)
        {
            lblStatus.Text = s;
            lblStatus.ForeColor = error ? T.Danger : T.Muted;
        }

        void ShowPage(string name)
        {
            page = name;
            pageInstall.Visible = name == "install";
            pageProgress.Visible = name == "progress";
            pageDone.Visible = name == "done";
            pageUninstall.Visible = name == "uninstall";
            tabs.Visible = name == "install" || name == "uninstall";
            tabs.Enabled = !busy;
            tabs.SelectedIndex = name == "uninstall" ? 1 : 0;
            if (name == "uninstall") RefreshUninstallList();
            Invalidate(true);
        }

        // ===================== 窗体外框与标题栏 =====================
        protected override void OnPaintBackground(PaintEventArgs e)
        {
            e.Graphics.Clear(Color.White);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            // 标题栏底色（矩形直角，无锯齿）
            int th = T.P(T.TitleH);
            g.SmoothingMode = SmoothingMode.None;
            using (var b = new SolidBrush(T.Tabbar)) g.FillRectangle(b, 0, 0, ClientSize.Width, th);
            using (var p = new Pen(T.Line, 1f)) g.DrawLine(p, 0, th - 1, ClientSize.Width, th - 1);

            // 统一图标（Ge 标志）
            T.Logo(g, new Rectangle(T.P(12), T.P(9), T.P(22), T.P(22)));
            string title = L("Go Explorer 安装向导", "Go Explorer Setup");
            T.Txt(g, title, T.FTab, T.Ink, new Rectangle(T.P(42), 0, T.P(146), th), ContentAlignment.MiddleLeft, false);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            ApplyRegion();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyRegion();
        }

        void ApplyRegion()
        {
            // 保持矩形窗口：不设置圆角 Region，避免圆角边缘出现锯齿
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left && e.Y < T.P(T.TitleH))
            {
                try { ReleaseCapture(); SendMessage(Handle, 0xA1, 0x2, 0); } catch (Exception) { }
            }
        }

        // ===================== 卸载列表 =====================
        void RefreshUninstallList()
        {
            listPanel.SuspendLayout();
            listPanel.Controls.Clear();
            List<InstallRecord> list;
            try { list = Installer.ScanInstalled(); } catch (Exception) { list = new List<InstallRecord>(); }
            lblUEmpty.Visible = list.Count == 0;
            listPanel.Visible = list.Count > 0;
            int y = 0;
            int rowW = listPanel.ClientSize.Width - 4;
            foreach (var rec0 in list)
            {
                InstallRecord rec = rec0;
                var row = new InstallRow();
                row.Rec = rec;
                row.TitleText = DisplayLabel(rec) + (rec.Version != "" ? "  ·  v" + rec.Version : "");
                row.SubText = rec.Dir;
                row.Btn.Text = L("卸载", "Uninstall");
                row.Btn.Size = new Size(T.P(66), T.P(28));
                row.Size = new Size(rowW, T.P(56));
                row.Location = new Point(0, y);
                row.Btn.Click += delegate { ConfirmUninstall(rec); };
                listPanel.Controls.Add(row);
                y += T.P(62);
            }
            listPanel.ResumeLayout();
        }

        string DisplayLabel(InstallRecord rec)
        {
            var pkg = AppInfo.GetPkg(rec.Variant);
            if (pkg != null) return pkg.Label(zh);
            if (rec.Label != "") return rec.Label;
            string v = rec.Variant;
            if (v.StartsWith("win-x64")) return L("标准版 · Chromium 内核", "Standard · Chromium");
            if (v.StartsWith("win-x86")) return L("轻量版 · Chromium 内核", "Lite · Chromium");
            if (v.StartsWith("win7x64")) return L("兼容版 · Chromium 内核", "Compatible · Chromium");
            return "Go Explorer";
        }

        void ConfirmUninstall(InstallRecord rec)
        {
            if (busy) return;
            string lbl = DisplayLabel(rec);
            string title = L("卸载 " + lbl + "？", "Uninstall " + lbl + "?");
            string msg = L("将删除目录 " + rec.Dir + " 中的全部文件（包括浏览器数据与已安装插件），并移除快捷方式和卸载入口。此操作不可恢复。",
                "This will permanently delete " + rec.Dir + " (including browser data and installed plugins), shortcuts and the uninstall entry.");
            using (var dlg = new ConfirmDialog(title, msg, L("确认卸载", "Uninstall"), L("取消", "Cancel")))
            {
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    resultLabel = lbl;
                    StartUninstall(rec.Dir, resultLabel);
                }
            }
        }

        // ===================== 在线向导自更新（扫描仓库 → 最新版本 → 自动下载新版向导） =====================
        void OnShownStartup()
        {
            if (autoStart) pendingInstall = true;
            if (offline == null && !noSelfUpdate)
            {
                StartUpdateCheck();
                return;
            }
            checkDone = true;
            RefreshUpdateLabel();
            if (pendingInstall)
            {
                pendingInstall = false;
                var t = new Timer();
                t.Interval = 320;
                t.Tick += delegate(object s, EventArgs e) { ((Timer)s).Stop(); if (!busy && page == "install") StartInstall(); };
                t.Start();
            }
        }

        void RefreshUpdateLabel()
        {
            if (lblUpdate == null) return;
            string st = updState;
            if (offline != null || st == "idle" || st == "handover")
            {
                lblUpdate.Text = "";
                lblUpdate.Visible = false;
                return;
            }
            lblUpdate.Visible = true;
            string text = "";
            Color col = T.Muted;
            if (st == "checking") text = L("正在检查最新版本…", "Checking latest version…");
            else if (st == "found")
            {
                text = L("发现新版本 v" + updLatest + "，正在更新安装向导…", "New version v" + updLatest + " — updating installer…");
                col = T.Accent;
            }
            else if (st == "uptodate") text = L("已是最新版本 · v" + AppInfo.Version, "Up to date · v" + AppInfo.Version);
            else if (st == "fallback")
            {
                text = L("已自动切换到最新版本 v" + AppInfo.Version, "Switched to latest v" + AppInfo.Version);
                col = T.Accent;
            }
            else if (st == "failed") text = L("未能检查更新 · 使用 v" + AppInfo.Version, "Update check failed · using v" + AppInfo.Version);
            lblUpdate.Text = text;
            lblUpdate.ForeColor = col;
            lblUpdate.Invalidate();
        }

        void UpdateDownloadStatus()
        {
            int pct = setupPct;
            string s = pct > 0
                ? L("正在下载新版安装向导 v" + updLatest + "… " + pct + "%", "Downloading the new installer v" + updLatest + "… " + pct + "%")
                : L("正在下载新版安装向导 v" + updLatest + "…", "Downloading the new installer v" + updLatest + "…");
            if (lblStatus.Text != s) SetStatus(s, false);
        }

        void StartUpdateCheck()
        {
            updState = "checking";
            RefreshUpdateLabel();
            SetStatus(L("正在检查最新版本…", "Checking for the latest version…"), false);
            var th = new Thread(delegate()
            {
                ReleaseInfo rel = null;
                try { rel = ReleaseFinder.FindLatest(null); }
                catch (Exception) { rel = null; }
                Post(delegate { OnUpdateChecked(rel); });
            });
            th.IsBackground = true;
            th.Start();
        }

        void OnUpdateChecked(ReleaseInfo rel)
        {
            if (IsDisposed || closingAuto || updState != "checking") return;
            bool newer = rel != null && ReleaseFinder.SemverNewer(rel.Version, AppInfo.Version);
            if (!newer)
            {
                updState = rel == null ? "failed" : "uptodate";
                checkDone = true;
                RefreshUpdateLabel();
                SetStatus(DefaultStatus(), false);
                if (pendingInstall) { pendingInstall = false; StartInstall(); }
                return;
            }
            latestRelease = rel;
            updLatest = rel.Version;
            setupPct = 0;
            updState = "found";
            RefreshUpdateLabel();
            UpdateDownloadStatus();
            setupJob = new DownloadJob();
            DownloadJob job = setupJob;
            var th = new Thread(delegate()
            {
                string dir = Path.Combine(Path.GetTempPath(), "GoExplorerSetupTemp");
                string dest = "";
                try
                {
                    Directory.CreateDirectory(dir);
                    dest = Path.Combine(dir, "GoExplorerSetup-" + rel.Version + "-" + Guid.NewGuid().ToString("N").Substring(0, 6) + ".exe");
                    if (Env("GOEXPLORER_SETUP_FORCE_FALLBACK") == "1") throw new Exception("simulated download failure");
                    SetupUpdater.DownloadSetup(rel, dest, job, delegate(long got, long total)
                    {
                        if (total > 0) setupPct = (int)Math.Min(100, got * 100 / total);
                    });
                    Post(delegate { OnSetupDownloaded(rel, dest); });
                }
                catch (OperationCanceledException)
                {
                    try { if (dest != "" && File.Exists(dest)) File.Delete(dest); } catch (Exception) { }
                }
                catch (Exception ex)
                {
                    string msg = ex.Message;
                    Post(delegate { OnSetupDownloadFailed(rel, msg); });
                }
            });
            th.IsBackground = true;
            th.Start();
        }

        void OnSetupDownloaded(ReleaseInfo rel, string exePath)
        {
            if (IsDisposed || closingAuto || updState != "found") return;
            bool auto = pendingInstall;
            try
            {
                LaunchNewSetup(exePath, auto);
            }
            catch (Exception ex)
            {
                OnSetupDownloadFailed(rel, ex.Message);
                return;
            }
            updState = "handover";
            checkDone = true;
            pendingInstall = false;
            SetStatus(L("正在启动新版安装向导…", "Starting the new installer…"), false);
            var t = new Timer();
            t.Interval = 260;
            t.Tick += delegate(object s, EventArgs e)
            {
                ((Timer)s).Stop();
                try { Close(); } catch (Exception) { }
                try { Application.Exit(); } catch (Exception) { }
            };
            t.Start();
        }

        void LaunchNewSetup(string exePath, bool autoInstall)
        {
            var sb = new StringBuilder();
            sb.Append("/no-selfupdate");
            sb.Append(" /lang ").Append(zh ? "zh" : "en");
            sb.Append(" /variant ").Append(selectedVariant);
            string src = customSource != "" ? customSource : source;
            if (src != "") sb.Append(" /source ").Append(src.IndexOf(' ') >= 0 ? "\"" + src + "\"" : src);
            string dir = txtDir.Text.Trim();
            if (dir.Length > 0) sb.Append(" /dir \"").Append(dir.TrimEnd('\\')).Append("\"");
            if (!chkDesktop.Checked) sb.Append(" /no-desktop");
            if (!chkStart.Checked) sb.Append(" /no-start");
            if (page == "uninstall" || tab == "uninstall") sb.Append(" /tab uninstall");
            if (autoInstall) sb.Append(" /autostart");
            var psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.Arguments = sb.ToString();
            psi.WorkingDirectory = Path.GetDirectoryName(exePath);
            psi.UseShellExecute = false;
            Process.Start(psi);
        }

        void OnSetupDownloadFailed(ReleaseInfo rel, string msg)
        {
            if (IsDisposed || closingAuto) return;
            // 回退：直接把当前向导切换到最新版本清单，用最新版本的下载地址与校验值安装
            try
            {
                AppInfo.ApplyRelease(rel);
                foreach (var c in cards)
                {
                    if (c.Pkg == null) continue;
                    var np = AppInfo.GetPkg(c.Pkg.Id);
                    if (np != null) c.Pkg = np;
                    c.Invalidate();
                }
            }
            catch (Exception) { }
            updState = "fallback";
            checkDone = true;
            RefreshUpdateLabel();
            SetStatus(L("已切换到最新版本 v" + rel.Version + "，点击「下载并安装」即可。", "Switched to the latest version v" + rel.Version + " — click Download & Install."), false);
            if (pendingInstall) { pendingInstall = false; StartInstall(); }
        }

        // ===================== 安装流程 =====================
        void StartInstall()
        {
            if (busy) return;
            var pkg = AppInfo.GetPkg(selectedVariant);
            if (pkg == null) { SetStatus(L("请选择一个版本", "Please choose an edition"), true); return; }
            string dir = txtDir.Text.Trim();
            if (dir.Length == 0) { SetStatus(L("请填写安装位置", "Please enter an install folder"), true); return; }
            if (dir.Length <= 3 && dir.EndsWith(":\\")) { SetStatus(L("不能直接安装到磁盘根目录，请指定一个子文件夹", "Cannot install directly to a drive root, choose a subfolder"), true); return; }
            try { installDir = Path.GetFullPath(dir); } catch (Exception) { installDir = dir; }
            if (offline == null && !checkDone)
            {
                pendingInstall = true;
                SetStatus(L("正在检查最新版本，完成后将自动开始安装…", "Checking the latest version — installation will start automatically…"), false);
                return;
            }
            resultDir = installDir;
            resultLabel = pkg.Title(zh);
            lastError = "";
            job = new DownloadJob();
            lastProgress = null;
            capturedProg = false; capturedExtract = false;

            bool isOffline = offline != null && offline.Variant == selectedVariant;
            bool useDesk = chkDesktop.Checked, useStart = chkStart.Checked;
            string effSource = customSource != "" ? customSource : source;

            SetupProgress(pkg, isOffline);
            ShowPage("progress");

            worker = new Thread(delegate()
            {
                try
                {
                    string exe = Installer.RunInstall(selectedVariant, dir, useDesk, useStart, effSource, isOffline ? offline : null, job,
                        delegate(ProgressInfo pi) { lastProgress = pi; });
                    Post(delegate { OnInstallSuccess(exe); });
                }
                catch (OperationCanceledException)
                {
                    Post(delegate { OnInstallCanceled(); });
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                    Post(delegate { OnInstallFailed(ex.Message); });
                }
            });
            worker.IsBackground = true;
            worker.Start();
        }

        void SetupProgress(PkgInfo pkg, bool isOffline)
        {
            uninstallMode = false;
            busy = true;
            page = "progress";
            lblPTitle.Text = L("正在安装 · ", "Installing · ") + pkg.Title(zh);
            lblPSub.Text = L("安装到 ", "Installing to ") + installDir;
            lblPct.Text = "0%";
            lblPct.Visible = true;
            lblPDetail.Text = L("正在准备…", "Preparing…");
            lblPSteps.Text = "";
            prog.Visible = true;
            prog.Indeterminate = false;
            prog.Value = 0;
            lblPErr.Visible = false;
            btnCancel.Visible = true;
            btnCancel.Enabled = true;
            btnCancel.Text = L("取消安装", "Cancel");
            btnRetry.Visible = false;
            btnPBack.Visible = false;
            btnLang.Enabled = false;
            tabs.Enabled = false;
        }

        void Post(Action a)
        {
            if (IsDisposed) return;
            try { BeginInvoke(a); } catch (Exception) { }
        }

        string StepsText(string ph)
        {
            int idx = ph == "verify" ? 1 : (ph == "extract" ? 2 : 0);
            string[] names = new string[] { L("下载", "Download"), L("校验", "Verify"), L("解压", "Extract") };
            string s = "";
            for (int i = 0; i < 3; i++)
            {
                string mark = i < idx ? "✓" : (i == idx ? "●" : "○");
                s += mark + " " + names[i] + (i < 2 ? "     " : "");
            }
            return s;
        }

        string SourceLabel(string src)
        {
            if (string.IsNullOrEmpty(src)) return "";
            string low = src.ToLowerInvariant();
            if (low.Contains("gitee")) return "Gitee";
            if (low.Contains("github")) return "GitHub";
            if (low.Contains("127.0.0.1") || low.Contains("localhost")) return L("本地源", "Local");
            try { return new Uri(src).Host; } catch (Exception) { return src; }
        }

        string FmtMB(long bytes)
        {
            double mb = bytes / 1048576.0;
            if (mb >= 100) return ((int)Math.Round(mb)) + " MB";
            return mb.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " MB";
        }

        string SpeedText(double bps)
        {
            if (bps <= 0) return "";
            if (bps >= 1048576.0) return (bps / 1048576.0).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " MB/s";
            return Math.Max(1, (int)(bps / 1024.0)) + " KB/s";
        }

        string DetailText(ProgressInfo p)
        {
            if (p == null) return "";
            string src = SourceLabel(p.Source);
            if (p.Phase == "connecting") return L("正在连接 ", "Connecting to ") + src + " …";
            if (p.Phase == "download")
            {
                string amount = FmtMB(p.Got) + " / " + FmtMB(p.Total);
                if (p.Cached && p.Detail == "offline") return L("离线包直装 · ", "Offline package · ") + amount;
                if (p.Detail == "cache") return L("使用本地缓存 · ", "Using local cache · ") + amount;
                string s = amount;
                string sp = SpeedText(p.Speed);
                if (sp != "") s += "  ·  " + sp;
                if (p.Part != "") s += L("  ·  分卷 ", "  ·  part ") + p.Part;
                if (src != "") s += "  ·  " + src;
                return s;
            }
            if (p.Phase == "verify") return L("正在校验文件完整性（SHA-256）…", "Verifying file integrity (SHA-256)…");
            if (p.Phase == "extract") return L("正在解压安装文件…", "Extracting files…");
            if (p.Phase == "done") return L("即将完成…", "Finishing…");
            return "";
        }

        void OnUiTimer()
        {
            if (updState == "found") UpdateDownloadStatus();
            if (!busy || page != "progress") return;
            if (uninstallMode)
            {
                animVal += animDir * 7;
                if (animVal >= 94) { animVal = 94; animDir = -1; }
                if (animVal <= 6) { animVal = 6; animDir = 1; }
                prog.Value = animVal;
                return;
            }
            var p = lastProgress;
            if (p == null) return;
            int pct = p.Percent;
            if (pct < 0) pct = 0;
            if (pct > 100) pct = 100;
            lblPct.Text = pct + "%";
            prog.Value = pct;
            lblPSteps.Text = StepsText(p.Phase);
            lblPDetail.Text = DetailText(p);

            if (shotRoot != "" && autoMode == "install")
            {
                if (!capturedProg && p.Phase == "download" && p.Got > 0)
                {
                    capturedProg = true;
                    Shot("02-progress.png");
                }
                if (!capturedExtract && p.Phase == "extract")
                {
                    capturedExtract = true;
                    Shot("02b-extract.png");
                }
            }
        }

        void OnInstallSuccess(string exe)
        {
            busy = false;
            job = null;
            doneMode = "install";
            lastError = "";
            resultExe = exe;
            RefreshDoneTexts();
            ShowPage("done");
            if (shotRoot != "" && autoMode == "install")
            {
                var t = new Timer(); t.Interval = 400;
                t.Tick += delegate { t.Stop(); Shot("03-done.png"); FinishAuto(); };
                t.Start();
            }
        }

        void OnInstallCanceled()
        {
            busy = false;
            job = null;
            tab = "install";
            ShowPage("install");
            SetStatus(L("已取消安装。", "Installation canceled."), false);
        }

        void OnInstallFailed(string msg)
        {
            busy = false;
            job = null;
            ShowProgressError(L("安装失败", "Installation failed"), msg);
            if (shotRoot != "" && (autoMode == "error" || autoMode == "install"))
            {
                var t = new Timer(); t.Interval = 400;
                t.Tick += delegate { t.Stop(); Shot(autoMode == "error" ? "02-error.png" : "02-failed.png"); FinishAuto(); };
                t.Start();
            }
        }

        void ShowProgressError(string title, string msg)
        {
            lblPTitle.Text = title;
            lblPct.Text = "";
            lblPDetail.Text = "";
            lblPSteps.Text = "";
            lblPErr.Text = msg;
            lblPErr.Visible = true;
            prog.Visible = false;
            btnCancel.Visible = false;
            btnRetry.Visible = true;
            btnRetry.Location = new Point(152, 348);
            btnPBack.Visible = true;
            btnPBack.Location = new Point(284, 348);
            btnLang.Enabled = true;
        }

        // ===================== 卸载流程 =====================
        void StartUninstall(string dir, string label)
        {
            if (busy) return;
            uninstallDir = dir;
            resultDir = dir;
            resultLabel = label;
            if (resultLabel == "")
            {
                try { var r = Installer.ReadRecord(Path.GetFullPath(dir)); if (r != null) resultLabel = DisplayLabel(r); } catch (Exception) { }
            }
            if (resultLabel == "") resultLabel = Path.GetFileName(dir.TrimEnd('\\'));
            lastError = "";
            uninstallMode = true;
            busy = true;
            job = null;
            SetupProgressForUninstall();
            ShowPage("progress");
            if (autoMode == "uninstall" && shotRoot != "") Shot("02-unprogress.png");

            worker = new Thread(delegate()
            {
                try
                {
                    Installer.RunUninstall(dir);
                    Post(delegate { OnUninstallSuccess(); });
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                    Post(delegate { OnUninstallFailed(ex.Message); });
                }
            });
            worker.IsBackground = true;
            worker.Start();
        }

        void SetupProgressForUninstall()
        {
            page = "progress";
            lblPTitle.Text = L("正在卸载 · ", "Uninstalling · ") + resultLabel;
            lblPSub.Text = uninstallDir;
            lblPct.Text = "";
            lblPct.Visible = true;
            lblPDetail.Text = "";
            lblPSteps.Text = L("正在移除程序文件、快捷方式与注册表项…", "Removing program files, shortcuts and registry entries…");
            lblPErr.Visible = false;
            prog.Visible = true;
            prog.Indeterminate = false;
            prog.Value = 8;
            animVal = 8; animDir = 1;
            btnCancel.Visible = false;
            btnRetry.Visible = false;
            btnPBack.Visible = false;
            btnLang.Enabled = false;
            tabs.Enabled = false;
        }

        void OnUninstallSuccess()
        {
            busy = false;
            doneMode = "uninstall";
            lastError = "";
            RefreshDoneTexts();
            ShowPage("done");
            if (shotRoot != "" && autoMode == "uninstall")
            {
                var t = new Timer(); t.Interval = 400;
                t.Tick += delegate { t.Stop(); Shot("03-undone.png"); FinishAuto(); };
                t.Start();
            }
        }

        void OnUninstallFailed(string msg)
        {
            busy = false;
            ShowProgressError(L("卸载失败", "Uninstall failed"), msg);
        }

        // ===================== 完成 =====================
        void FinishDone()
        {
            if (doneMode == "install" && chkLaunch.Checked && resultExe != "" && File.Exists(resultExe))
            {
                try
                {
                    var psi = new ProcessStartInfo();
                    psi.FileName = resultExe;
                    psi.WorkingDirectory = resultDir;
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                }
                catch (Exception) { }
            }
            Close();
        }

        // ===================== 测试钩子 =====================
        static string Env(string name)
        {
            try { return (Environment.GetEnvironmentVariable(name) ?? "").Trim(); } catch (Exception) { return ""; }
        }

        void StartTestHarness()
        {
            shotRoot = Env("GOEXPLORER_SETUP_SHOT_DIR");
            autoMode = Env("GOEXPLORER_SETUP_AUTO").ToLowerInvariant();
            int quitMs = 0;
            int.TryParse(Env("GOEXPLORER_SETUP_AUTO_QUIT_MS"), out quitMs);
            if (quitMs > 0)
            {
                var q = new Timer();
                q.Interval = quitMs;
                q.Tick += delegate(object s, EventArgs e) { ((Timer)s).Stop(); FinishAuto(); };
                q.Start();
            }
            if (shotRoot == "" && autoMode == "") return;
            var t = new Timer();
            t.Interval = 550;
            t.Tick += delegate(object s, EventArgs e)
            {
                ((Timer)s).Stop();
                RunAutoStep();
            };
            t.Start();
        }

        void RunAutoStep()
        {
            if (autoMode == "watch")
            {
                Shot("watch-start.png");
                int pid = Process.GetCurrentProcess().Id;
                int seq = 0;
                string last = "";
                var wt = new Timer();
                wt.Interval = 120;
                wt.Tick += delegate(object s, EventArgs e)
                {
                    string key = updState + "|" + lblStatus.Text + "|" + lblUpdate.Text;
                    if (key == last) return;
                    last = key;
                    seq++;
                    try
                    {
                        File.AppendAllText(Path.Combine(shotRoot, "watch.log"),
                            DateTime.Now.ToString("HH:mm:ss.fff") + " pid=" + pid + " state=" + updState + " size=" + Width + "x" + Height + " vis=" + Visible + " ws=" + WindowState + " status=" + lblStatus.Text + " upd=" + lblUpdate.Text + "\n");
                    }
                    catch (Exception) { }
                    Shot("watch-" + pid + "-" + seq + "-" + updState + ".png");
                };
                wt.Start();
                return;
            }
            if (autoMode == "install")
            {
                Shot("01-install.png");
                StartInstall();
                return;
            }
            if (autoMode == "pages")
            {
                Shot("01-install.png");
                tab = "uninstall";
                ShowPage("uninstall");
                var u = new Timer(); u.Interval = 350;
                u.Tick += delegate(object s, EventArgs e) { ((Timer)s).Stop(); Shot("02-uninstall.png"); FinishAuto(); };
                u.Start();
                return;
            }
            if (autoMode == "uninstall")
            {
                tab = "uninstall";
                ShowPage("uninstall");
                Shot("01-uninstall.png");
                string udir = Env("GOEXPLORER_SETUP_UNINSTALL_DIR");
                if (udir != "")
                {
                    var u = new Timer(); u.Interval = 550;
                    u.Tick += delegate(object s, EventArgs e) { ((Timer)s).Stop(); StartUninstall(udir, ""); };
                    u.Start();
                }
                else FinishAuto();
                return;
            }
            if (autoMode == "error")
            {
                Shot("01-install.png");
                StartInstall();
                return;
            }
            FinishAuto();
        }

        void FinishAuto()
        {
            if (closingAuto) return;
            closingAuto = true;
            var t = new Timer();
            t.Interval = 450;
            t.Tick += delegate(object s, EventArgs e)
            {
                ((Timer)s).Stop();
                try { Close(); } catch (Exception) { }
                try { Application.Exit(); } catch (Exception) { }
            };
            t.Start();
        }

        void Shot(string name)
        {
            if (shotRoot == "") return;
            try
            {
                Directory.CreateDirectory(shotRoot);
                using (var bmp = new Bitmap(Width, Height))
                {
                    DrawToBitmap(bmp, new Rectangle(0, 0, Width, Height));
                    bmp.Save(Path.Combine(shotRoot, name), System.Drawing.Imaging.ImageFormat.Png);
                }
            }
            catch (Exception ex)
            {
                try { File.AppendAllText(Path.Combine(shotRoot, "shot-errors.txt"), name + ": " + ex + "\n"); } catch (Exception) { }
            }
        }
    }
}
