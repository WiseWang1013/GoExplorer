using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Timer = System.Windows.Forms.Timer;
using System.Windows.Forms;

namespace GoExplorerSetup
{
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
        bool busy;
        bool uninstallMode;
        bool applying;
        bool closingAuto;

        // ---------- 控件 ----------
        FlatButton btnLang, btnMin, btnClose, btnAction, btnBrowse, btnRefresh, btnDone, btnCancel, btnRetry, btnPBack;
        TabsBar tabs;
        CardPanel pageInstall, pageProgress, pageDone, pageUninstall;
        VariantCard[] cards = new VariantCard[0];
        Label lblChoose, lblOffline, lblSrc, lblSrcHint, lblDir, lblInfo, lblStatus;
        ComboBox cmbSource;
        TextBox txtDir;
        NiceCheck chkDesktop, chkStart, chkLaunch;

        Label lblPTitle, lblPSub, lblPct, lblPDetail, lblPSteps, lblPErr;
        ProgressEx prog;

        Label lblDTitle, lblDPath;
        DoneBadge badge;

        Label lblUTitle, lblUSub, lblUEmpty;
        Panel listPanel;

        // ---------- 运行期 ----------
        Thread worker;
        DownloadJob job;
        volatile ProgressInfo lastProgress;
        Timer uiTimer;
        int animVal = 8, animDir = 1;
        string lastError = "";

        // ---------- 测试钩子 ----------
        string shotRoot = "";
        string autoMode = "";
        bool capturedProg, capturedExtract;

        [DllImport("gdi32.dll")]
        static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
        [DllImport("user32.dll")]
        static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool bRedraw);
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
            }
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
            ClientSize = new Size(720, 600);
            DoubleBuffered = true;
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = T.BgBottom;
            Font = T.FSmall;
            KeyPreview = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            BuildUi();
            ApplyTexts();
            ShowPage("install");

            uiTimer = new Timer();
            uiTimer.Interval = 120;
            uiTimer.Tick += delegate { OnUiTimer(); };
            uiTimer.Start();

            FormClosing += delegate(object s, FormClosingEventArgs e)
            {
                if (job != null) job.Canceled = true;
            };
            Shown += delegate { StartTestHarness(); };
        }

        string cmdDir = "";
        string installDir = "";

        // ===================== 构建界面 =====================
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

        FlatButton MkBtn(string text, FlatButton.K kind, int x, int y, int w, int h, Font f)
        {
            var b = new FlatButton();
            b.Kind = kind;
            b.Text = text;
            b.Location = new Point(x, y);
            b.Size = new Size(w, h);
            b.Font = f;
            return b;
        }

        void BuildUi()
        {
            // Hero 右上角
            btnLang = MkBtn("EN", FlatButton.K.Secondary, 596, 28, 56, 28, T.FTiny);
            btnLang.Click += delegate
            {
                if (busy) return;
                zh = !zh;
                ApplyTexts();
                if (page == "uninstall") RefreshUninstallList();
                Invalidate(true);
            };
            btnMin = MkBtn("—", FlatButton.K.Ghost, 658, 28, 28, 28, T.FBodyB);
            btnMin.Click += delegate { WindowState = FormWindowState.Minimized; };
            btnClose = MkBtn("×", FlatButton.K.Ghost, 688, 28, 26, 28, T.FH2);
            btnClose.Click += delegate { Close(); };
            Controls.Add(btnLang); Controls.Add(btnMin); Controls.Add(btnClose);

            // 标签页
            tabs = new TabsBar();
            tabs.Location = new Point(28, 92);
            tabs.Size = new Size(196, 34);
            tabs.Changed += delegate(int idx)
            {
                if (busy) return;
                tab = idx == 0 ? "install" : "uninstall";
                ShowPage(tab);
            };
            Controls.Add(tabs);

            // ============ 安装页 ============
            pageInstall = new CardPanel();
            pageInstall.Location = new Point(24, 138);
            pageInstall.Size = new Size(672, 386);
            Controls.Add(pageInstall);

            lblChoose = MkLabel("", T.FH2, T.Ink, 24, 20, 300, 24);
            lblOffline = MkLabel("", T.FSmallB, T.Primary, 360, 22, 288, 22);
            lblOffline.TextAlign = ContentAlignment.MiddleRight;
            pageInstall.Controls.Add(lblChoose);
            pageInstall.Controls.Add(lblOffline);

            cards = new VariantCard[variants.Count];
            for (int i = 0; i < variants.Count; i++)
            {
                var c = new VariantCard();
                c.Pkg = AppInfo.GetPkg(variants[i]);
                c.Zh = zh;
                c.Location = new Point(24 + i * 212, 50);
                c.Size = new Size(200, 132);
                c.Selected = variants[i] == selectedVariant;
                c.Dim = offline != null && variants[i] != offline.Variant;
                string vid = variants[i];
                c.Click += delegate
                {
                    if (busy || offline != null) return;
                    selectedVariant = vid;
                    foreach (var cc in cards) { cc.Selected = cc.Pkg != null && cc.Pkg.Id == vid; cc.Invalidate(); }
                };
                pageInstall.Controls.Add(c);
                cards[i] = c;
            }

            lblSrc = MkLabel("", T.FBody, T.Sub, 24, 197, 70, 26);
            lblSrc.TextAlign = ContentAlignment.MiddleLeft;
            pageInstall.Controls.Add(lblSrc);

            cmbSource = new ComboBox();
            cmbSource.DropDownStyle = ComboBoxStyle.DropDownList;
            cmbSource.Font = T.FSmall;
            cmbSource.Location = new Point(94, 198);
            cmbSource.Size = new Size(250, 26);
            cmbSource.SelectedIndexChanged += delegate
            {
                if (applying) return;
                int i = cmbSource.SelectedIndex;
                source = i == 1 ? "gitee" : (i == 2 ? "github" : "auto");
            };
            pageInstall.Controls.Add(cmbSource);

            lblSrcHint = MkLabel("", T.FTiny, T.Muted, 356, 196, 292, 32);
            pageInstall.Controls.Add(lblSrcHint);

            lblDir = MkLabel("", T.FBody, T.Sub, 24, 238, 70, 28);
            lblDir.TextAlign = ContentAlignment.MiddleLeft;
            pageInstall.Controls.Add(lblDir);

            txtDir = new TextBox();
            txtDir.Font = T.FBody;
            txtDir.BorderStyle = BorderStyle.FixedSingle;
            txtDir.Location = new Point(94, 240);
            txtDir.Size = new Size(440, 26);
            txtDir.Text = installDir;
            pageInstall.Controls.Add(txtDir);

            btnBrowse = MkBtn("", FlatButton.K.Secondary, 544, 238, 100, 30, T.FSmallB);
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

            chkDesktop = new NiceCheck();
            chkDesktop.Checked = true;
            chkDesktop.Location = new Point(94, 280);
            pageInstall.Controls.Add(chkDesktop);
            chkStart = new NiceCheck();
            chkStart.Checked = true;
            chkStart.Location = new Point(330, 280);
            pageInstall.Controls.Add(chkStart);

            lblInfo = MkLabel("", T.FTiny, T.Muted, 24, 308, 624, 18);
            pageInstall.Controls.Add(lblInfo);

            lblStatus = MkLabel("", T.FSmall, T.Muted, 24, 330, 420, 40);
            pageInstall.Controls.Add(lblStatus);

            btnAction = MkBtn("", FlatButton.K.Primary, 452, 322, 196, 44, T.FBtn);
            btnAction.Click += delegate { StartInstall(); };
            pageInstall.Controls.Add(btnAction);

            // ============ 进度页 ============
            pageProgress = new CardPanel();
            pageProgress.Location = new Point(24, 138);
            pageProgress.Size = new Size(672, 386);
            pageProgress.Visible = false;
            Controls.Add(pageProgress);

            lblPTitle = MkLabel("", T.FH2, T.Ink, 24, 24, 624, 28);
            lblPSub = MkLabel("", T.FSmall, T.Sub, 24, 56, 624, 20);
            lblPct = MkLabel("0%", T.FBig, T.Ink, 0, 88, 672, 64);
            lblPct.TextAlign = ContentAlignment.MiddleCenter;
            lblPDetail = MkLabel("", T.FSmall, T.Sub, 24, 158, 624, 22);
            lblPDetail.TextAlign = ContentAlignment.MiddleCenter;
            lblPDetail.AutoEllipsis = true;
            prog = new ProgressEx();
            prog.Location = new Point(56, 194);
            prog.Size = new Size(560, 10);
            lblPSteps = MkLabel("", T.FSmall, T.Muted, 24, 222, 624, 22);
            lblPSteps.TextAlign = ContentAlignment.MiddleCenter;
            lblPErr = MkLabel("", T.FSmall, T.Danger, 40, 246, 592, 56);
            lblPErr.TextAlign = ContentAlignment.MiddleCenter;
            lblPErr.Visible = false;
            btnCancel = MkBtn("", FlatButton.K.Secondary, 266, 322, 140, 42, T.FSmallB);
            btnCancel.Click += delegate
            {
                if (job != null) job.Canceled = true;
                btnCancel.Enabled = false;
                btnCancel.Text = L("正在取消…", "Canceling…");
            };
            btnRetry = MkBtn("", FlatButton.K.Primary, 196, 322, 136, 42, T.FSmallB);
            btnRetry.Visible = false;
            btnRetry.Click += delegate
            {
                if (uninstallMode) StartUninstall(uninstallDir, resultLabel);
                else StartInstall();
            };
            btnPBack = MkBtn("", FlatButton.K.Secondary, 340, 322, 136, 42, T.FSmallB);
            btnPBack.Visible = false;
            btnPBack.Click += delegate
            {
                busy = false;
                if (uninstallMode) { tab = "uninstall"; ShowPage("uninstall"); }
                else { tab = "install"; ShowPage("install"); }
            };
            pageProgress.Controls.Add(lblPTitle); pageProgress.Controls.Add(lblPSub);
            pageProgress.Controls.Add(lblPct); pageProgress.Controls.Add(lblPDetail);
            pageProgress.Controls.Add(prog); pageProgress.Controls.Add(lblPSteps);
            pageProgress.Controls.Add(lblPErr);
            pageProgress.Controls.Add(btnCancel); pageProgress.Controls.Add(btnRetry); pageProgress.Controls.Add(btnPBack);

            // ============ 完成页 ============
            pageDone = new CardPanel();
            pageDone.Location = new Point(24, 138);
            pageDone.Size = new Size(672, 386);
            pageDone.Visible = false;
            Controls.Add(pageDone);
            badge = new DoneBadge();
            badge.Location = new Point(304, 42);
            pageDone.Controls.Add(badge);

            lblDTitle = MkLabel("", T.FTitle, T.Ink, 24, 122, 624, 32);
            lblDTitle.TextAlign = ContentAlignment.MiddleCenter;
            lblDPath = MkLabel("", T.FSmall, T.Sub, 40, 160, 592, 44);
            lblDPath.TextAlign = ContentAlignment.MiddleCenter;
            chkLaunch = new NiceCheck();
            chkLaunch.Checked = true;
            chkLaunch.Location = new Point(250, 220);
            btnDone = MkBtn("", FlatButton.K.Primary, 246, 322, 180, 44, T.FBtn);
            btnDone.Click += delegate { FinishDone(); };
            pageDone.Controls.Add(lblDTitle); pageDone.Controls.Add(lblDPath);
            pageDone.Controls.Add(chkLaunch); pageDone.Controls.Add(btnDone);

            // ============ 卸载页 ============
            pageUninstall = new CardPanel();
            pageUninstall.Location = new Point(24, 138);
            pageUninstall.Size = new Size(672, 386);
            pageUninstall.Visible = false;
            Controls.Add(pageUninstall);

            lblUTitle = MkLabel("", T.FCardTitle, T.Ink, 24, 20, 500, 24);
            lblUSub = MkLabel("", T.FTiny, T.Muted, 24, 48, 624, 20);
            listPanel = new Panel();
            listPanel.Location = new Point(24, 80);
            listPanel.Size = new Size(624, 226);
            listPanel.BackColor = Color.White;
            listPanel.AutoScroll = true;
            lblUEmpty = MkLabel("", T.FBody, T.Muted, 24, 160, 624, 30);
            lblUEmpty.TextAlign = ContentAlignment.MiddleCenter;
            lblUEmpty.Visible = false;
            btnRefresh = MkBtn("", FlatButton.K.Secondary, 24, 322, 124, 42, T.FSmallB);
            btnRefresh.Click += delegate { RefreshUninstallList(); };
            pageUninstall.Controls.Add(lblUTitle); pageUninstall.Controls.Add(lblUSub);
            pageUninstall.Controls.Add(listPanel); pageUninstall.Controls.Add(lblUEmpty); pageUninstall.Controls.Add(btnRefresh);
        }

        string resultLabel = "";

        // ===================== 文案 =====================
        string L(string zhText, string enText) { return zh ? zhText : enText; }

        void ApplyTexts()
        {
            applying = true;
            btnLang.Text = zh ? "EN" : "中文";
            tabs.Items = new string[] { L("安装", "Install"), L("卸载", "Uninstall") };
            tabs.Invalidate();

            // 安装页
            lblChoose.Text = L("选择版本", "Choose edition");
            if (offline != null)
            {
                var p = AppInfo.GetPkg(offline.Variant);
                lblOffline.Text = L("离线安装包 · 无需联网", "Offline package · No network needed");
                lblOffline.Visible = true;
            }
            else lblOffline.Visible = false;

            foreach (var c in cards) { c.Zh = zh; c.Invalidate(); }

            applying = true;
            cmbSource.Items.Clear();
            if (offline != null)
            {
                cmbSource.Items.Add(L("离线安装包（已内置安装文件）", "Offline package (built-in files)"));
                cmbSource.SelectedIndex = 0;
                cmbSource.Enabled = false;
            }
            else
            {
                cmbSource.Items.Add(L("自动选择（先 Gitee，失败切 GitHub）", "Auto (Gitee first, then GitHub)"));
                cmbSource.Items.Add(L("Gitee 国内源", "Gitee"));
                cmbSource.Items.Add("GitHub");
                cmbSource.Enabled = true;
                cmbSource.SelectedIndex = source == "gitee" ? 1 : (source == "github" ? 2 : 0);
            }
            applying = false;

            lblSrc.Text = L("下载源", "Source");
            lblSrc.Enabled = offline == null;
            if (offline != null)
                lblSrcHint.Text = L("安装包已内嵌在安装向导中，全程无需联网。", "Package is embedded in this setup, no network needed.");
            else
                lblSrcHint.Text = L("自动模式先走 Gitee，过慢或失败会自动切换到 GitHub。", "Auto tries Gitee first and falls back to GitHub if slow or failing.");
            lblSrcHint.ForeColor = offline != null ? T.Primary : T.Muted;
            lblDir.Text = L("安装位置", "Location");
            btnBrowse.Text = L("浏览…", "Browse…");
            chkDesktop.SetText(L("创建桌面快捷方式", "Desktop shortcut"));
            chkStart.SetText(L("添加到开始菜单", "Start menu entry"));
            chkDesktop.Location = new Point(94, 280);
            chkStart.Location = new Point(330, 280);

            var pkg = AppInfo.GetPkg(selectedVariant);
            string kernel = pkg != null && pkg.EngineName != "" ? pkg.EngineName : "Blink (Chromium)";
            lblInfo.Text = L("内核：" + kernel + " · 自动创建卸载入口 · 无需管理员权限", "Kernel: " + kernel + " · Uninstall entry created · No admin rights required");
            if (offline != null) btnAction.Text = L("立即安装", "Install now");
            else btnAction.Text = L("下载并安装", "Download & Install");
            if (lblStatus.ForeColor != T.Danger) SetStatus(DefaultStatus(), false);

            // 进度页
            btnCancel.Text = L("取消安装", "Cancel");
            btnRetry.Text = L("重试", "Retry");
            btnPBack.Text = L("返回", "Back");

            // 完成页
            chkLaunch.SetText(L("立即启动 Go Explorer", "Launch Go Explorer now"));
            chkLaunch.Location = new Point((672 - chkLaunch.Width) / 2, 220);
            btnDone.Text = L("完成", "Done");
            RefreshDoneTexts();

            // 卸载页
            lblUTitle.Text = L("已安装的版本", "Installed editions");
            lblUSub.Text = L("卸载会删除对应安装目录内的全部文件（包括浏览器数据、插件）以及快捷方式。", "Uninstalling removes the whole install folder (including browser data and plugins) and shortcuts.");
            lblUEmpty.Text = L("未检测到已安装的 Go Explorer", "No installed Go Explorer found");
            btnRefresh.Text = L("刷新列表", "Refresh");
            btnLang.Enabled = !busy;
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
                lblDTitle.Text = L("安装完成", "Installation complete");
                lblDPath.Text = L("已安装到：", "Installed to: ") + "\n" + resultDir;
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
            if (name == "uninstall") RefreshUninstallList();
            Invalidate(true);
        }

        // ===================== 绘制 =====================
        protected override void OnPaintBackground(PaintEventArgs e)
        {
            using (var b = new LinearGradientBrush(new Rectangle(0, 0, Math.Max(2, Width), Math.Max(2, Height)), T.BgTop, T.BgBottom, 90f))
                e.Graphics.FillRectangle(b, ClientRectangle);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            T.Logo(g, new Rectangle(28, 28, 46, 46));
            string title = L("Go Explorer 安装向导", "Go Explorer Setup");
            T.Txt(g, title, T.FTitle, T.Ink, new Rectangle(86, 22, 460, 32), ContentAlignment.MiddleLeft, false);
            int tw = TextRenderer.MeasureText(title, T.FTitle).Width;
            // 版本胶囊
            string ver = AppInfo.FormatPill(AppInfo.Version);
            var pill = new Rectangle(86 + tw + 4, 27, Math.Max(60, TextRenderer.MeasureText(ver, T.FTiny).Width + 18), 22);
            T.FillRound(g, pill, 11, T.PrimarySoft);
            T.Txt(g, ver, T.FTiny, T.Primary, pill, ContentAlignment.MiddleCenter, false);
            T.Txt(g, L("Chromium 内核 · 安装向导支持 Windows XP – 11", "Chromium kernel · Setup supports Windows XP – 11"),
                T.FSmall, T.Sub, new Rectangle(86, 56, 500, 20), ContentAlignment.MiddleLeft, false);

            // 页脚
            T.Txt(g, L("Go Explorer · 轻量、快速的 Chromium 浏览器", "Go Explorer · A lightweight Chromium browser"),
                T.FTiny, T.Muted, new Rectangle(30, 548, 420, 20), ContentAlignment.MiddleLeft, false);
            T.Txt(g, L("安装无需管理员权限 · 可随时在「卸载」中移除", "No admin rights needed · Remove anytime via Uninstall"),
                T.FTiny, T.Muted, new Rectangle(330, 548, 360, 20), ContentAlignment.MiddleRight, false);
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
            try
            {
                if (Width <= 0 || Height <= 0) return;
                Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 30, 30));
            }
            catch (Exception) { }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left && e.Y < 130)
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
            // 当前离线/本机测试默认根目录下没有时也不隐藏历史记录
            lblUEmpty.Visible = list.Count == 0;
            listPanel.Visible = list.Count > 0;
            int y = 0;
            foreach (var rec0 in list)
            {
                InstallRecord rec = rec0;
                var row = new Panel();
                row.BackColor = Color.FromArgb(246, 249, 254);
                row.Location = new Point(0, y);
                row.Size = new Size(600, 64);
                string disp = DisplayLabel(rec);
                var l1 = MkLabel(disp + (rec.Version != "" ? "  ·  v" + rec.Version : ""), T.FBodyB, T.Ink, 14, 9, 420, 22);
                var l2 = MkLabel(rec.Dir, T.FTiny, T.Sub, 14, 34, 430, 18);
                l2.AutoEllipsis = true;
                var b = new FlatButton();
                b.Kind = FlatButton.K.Danger;
                b.Text = L("卸载", "Uninstall");
                b.Font = T.FSmallB;
                b.Size = new Size(76, 32);
                b.Location = new Point(600 - 90, 16);
                b.Click += delegate { ConfirmUninstall(rec); };
                row.Controls.Add(l1); row.Controls.Add(l2); row.Controls.Add(b);
                listPanel.Controls.Add(row);
                y += 72;
            }
            listPanel.ResumeLayout();
            if (list.Count == 0) listPanel.Height = 1;
        }

        string DisplayLabel(InstallRecord rec)
        {
            var pkg = AppInfo.GetPkg(rec.Variant);
            if (pkg != null) return pkg.Label(zh);
            return rec.Label != "" ? rec.Label : rec.Variant;
        }

        void ConfirmUninstall(InstallRecord rec)
        {
            if (busy) return;
            string lbl = DisplayLabel(rec);
            string title = L("卸载 " + lbl + "？", "Uninstall " + lbl + "?");
            string msg = L("将删除目录 " + rec.Dir + " 中的全部文件（包括浏览器数据与已安装插件），并移除快捷方式和卸载入口。此操作不可恢复。",
                "This will permanently delete " + rec.Dir + " (including browser data and installed plugins), shortcuts and the uninstall entry.");
            using (var dlg = new ConfirmDialog(zh, title, msg, L("确认卸载", "Uninstall"), L("取消", "Cancel")))
            {
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    resultLabel = lbl;
                    StartUninstall(rec.Dir, resultLabel);
                }
            }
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
                    resultExe = exe;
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
            lblPTitle.Text = L("正在安装 · ", "Installing · ") + pkg.Title(zh);
            lblPSub.Text = L("安装到 ", "Installing to ") + installDir;
            lblPct.Text = "0%";
            lblPct.Visible = true;
            lblPDetail.Text = L("正在准备…", "Preparing…");
            lblPSteps.Text = "";
            prog.Value = 0;
            prog.Visible = true;
            lblPErr.Visible = false;
            btnCancel.Visible = true;
            btnCancel.Enabled = true;
            btnCancel.Text = L("取消安装", "Cancel");
            btnRetry.Visible = false;
            btnPBack.Visible = false;
            btnLang.Enabled = false;
        }

        void Post(Action a)
        {
            if (IsDisposed) return;
            try { BeginInvoke(a); } catch (Exception) { }
        }

        string PhaseText(string ph)
        {
            if (ph == "connecting") return L("连接", "Connect");
            if (ph == "download") return L("下载", "Download");
            if (ph == "verify") return L("校验", "Verify");
            if (ph == "extract") return L("解压", "Extract");
            return ph;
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

        // 进度回调只由 UI 定时器读取，避免跨线程刷新闪烁

        void OnInstallSuccess(string exe)
        {
            busy = false;
            job = null;
            doneMode = "install";
            lastError = "";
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
            ShowProgressError(L("安装失败", "Installation failed"), msg, false);
            if (shotRoot != "" && (autoMode == "error" || autoMode == "install"))
            {
                var t = new Timer(); t.Interval = 400;
                t.Tick += delegate { t.Stop(); Shot(autoMode == "error" ? "02-error.png" : "02-failed.png"); FinishAuto(); };
                t.Start();
            }
        }

        void ShowProgressError(string title, string msg, bool uninst)
        {
            lblPTitle.Text = title;
            lblPct.Text = "";
            lblPDetail.Text = "";
            lblPSteps.Text = "";
            lblPErr.Text = msg;
            lblPErr.Visible = true;
            btnCancel.Visible = false;
            btnRetry.Visible = true;
            btnPBack.Visible = true;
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
            lblPTitle.Text = L("正在卸载 · ", "Uninstalling · ") + resultLabel;
            lblPSub.Text = uninstallDir;
            lblPct.Text = "";
            lblPct.Visible = true;
            lblPDetail.Text = "";
            lblPSteps.Text = L("正在移除程序文件、快捷方式与注册表项…", "Removing program files, shortcuts and registry entries…");
            lblPErr.Visible = false;
            prog.Visible = true;
            prog.Value = 8;
            animVal = 8; animDir = 1;
            btnCancel.Visible = false;
            btnRetry.Visible = false;
            btnPBack.Visible = false;
            btnLang.Enabled = false;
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
            ShowProgressError(L("卸载失败", "Uninstall failed"), msg, true);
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
            if (autoMode == "install")
            {
                Shot("01-install.png");
                StartInstall();
                return;
            }
            if (autoMode == "pages")
            {
                Shot("01-install.png");
                tab = "uninstall"; tabs.SelectedIndex = 1; ShowPage("uninstall");
                var u = new Timer(); u.Interval = 350;
                u.Tick += delegate(object s, EventArgs e) { ((Timer)s).Stop(); Shot("02-uninstall.png"); FinishAuto(); };
                u.Start();
                return;
            }
            if (autoMode == "uninstall")
            {
                tab = "uninstall"; tabs.SelectedIndex = 1; ShowPage("uninstall");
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
