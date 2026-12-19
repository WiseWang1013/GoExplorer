using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace GoExplorer
{
    internal sealed class MainForm : Form
    {
        private static readonly Color TabBar = Color.FromArgb(0xde, 0xe1, 0xe6);
        private static readonly Color Toolbar = Color.White;
        private static readonly Color TextColor = Color.FromArgb(0x20, 0x21, 0x24);
        private static readonly Color Muted = Color.FromArgb(0x5f, 0x63, 0x68);
        private static readonly Color Border = Color.FromArgb(0xda, 0xdc, 0xe0);
        private static readonly Color Accent = Color.FromArgb(0x1a, 0x73, 0xe8);
        private static readonly Color Hover = Color.FromArgb(0xe8, 0xea, 0xed);

        private readonly WebView2 _web = new WebView2();
        private readonly Panel _titleBar = new Panel();
        private readonly Panel _toolbar = new Panel();
        private readonly Panel _addrBox = new Panel();
        private readonly TextBox _addr = new TextBox();
        private readonly FlowLayoutPanel _navFlow = new FlowLayoutPanel();
        private readonly FlowLayoutPanel _rightFlow = new FlowLayoutPanel();
        private Button _btnBack, _btnForward, _btnReload, _btnHome, _btnDownloads, _btnAbout;
        private Button _btnMin, _btnMax, _btnClose;
        private readonly Label _lblTitle = new Label();
        private readonly Label _lblKernel = new Label();
        private bool _showingNewTab = true;
        private bool _initialized;
        private string _newTabHtml;

        private const int WM_NCHITTEST = 0x84;
        private const int HTCLIENT = 1, HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14, HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17;
        private const int RESIZE_BORDER = 6;

        public MainForm()
        {
            Text = "Go Explorer";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(1240, 800);
            MinimumSize = new Size(820, 540);
            BackColor = Toolbar;
            Font = new Font("Segoe UI", 9f);
            DoubleBuffered = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            BuildLayout();
            Load += async (s, e) => await InitWebViewAsync();
        }

        private Button GlyphButton(string glyph, string tip, int size = 34)
        {
            var b = new Button
            {
                Text = glyph,
                Font = new Font("Segoe MDL2 Assets", 11f),
                FlatStyle = FlatStyle.Flat,
                Size = new Size(size, size),
                TabStop = false,
                Cursor = Cursors.Hand,
                ForeColor = Muted,
                BackColor = Toolbar,
                TextAlign = ContentAlignment.MiddleCenter,
                Margin = new Padding(0, 0, 4, 0),
            };
            b.FlatAppearance.BorderSize = 0;
            b.FlatAppearance.MouseOverBackColor = Hover;
            b.FlatAppearance.MouseDownBackColor = Border;
            var tt = new ToolTip();
            tt.SetToolTip(b, tip);
            b.MouseEnter += (s, e) => { if (b.Enabled) b.ForeColor = TextColor; };
            b.MouseLeave += (s, e) => { b.ForeColor = b.Enabled ? Muted : Color.FromArgb(0xbd, 0xc1, 0xc6); };
            return b;
        }

        private void BuildLayout()
        {
            var root = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                ColumnCount = 1,
                RowCount = 3,
                Margin = Padding.Empty,
                Padding = Padding.Empty,
                BackColor = Toolbar,
            };
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 38));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));

            // ---- 标题栏 ----
            _titleBar.Dock = DockStyle.Fill;
            _titleBar.BackColor = TabBar;
            _titleBar.Margin = Padding.Empty;
            _titleBar.MouseDown += TitleDragMouseDown;
            _titleBar.MouseDoubleClick += (s, e) => ToggleMaximize();

            _lblTitle.Text = "Go Explorer";
            _lblTitle.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _lblTitle.ForeColor = TextColor;
            _lblTitle.AutoSize = true;
            _lblTitle.Location = new Point(14, 10);
            _lblTitle.MouseDown += TitleDragMouseDown;
            _lblTitle.MouseDoubleClick += (s, e) => ToggleMaximize();

            _lblKernel.Text = "WebView2 内核 · Edge 轻量版";
            _lblKernel.Font = new Font("Segoe UI", 8.5f);
            _lblKernel.ForeColor = Muted;
            _lblKernel.AutoSize = true;
            _lblKernel.Location = new Point(112, 12);
            _lblKernel.MouseDown += TitleDragMouseDown;
            _lblKernel.MouseDoubleClick += (s, e) => ToggleMaximize();

            _btnMin = WinButton("\uE921", false);
            _btnMax = WinButton("\uE922", false);
            _btnClose = WinButton("\uE8BB", true);
            _btnMin.Click += (s, e) => WindowState = FormWindowState.Minimized;
            _btnMax.Click += (s, e) => ToggleMaximize();
            _btnClose.Click += (s, e) => Close();
            _titleBar.Controls.AddRange(new Control[] { _lblTitle, _lblKernel, _btnMin, _btnMax, _btnClose });
            _titleBar.Resize += (s, e) => LayoutTitleButtons();

            // ---- 工具栏 ----
            _toolbar.Dock = DockStyle.Fill;
            _toolbar.BackColor = Toolbar;
            _toolbar.Margin = Padding.Empty;
            _toolbar.Paint += (s, e) =>
            {
                using (var pen = new Pen(Color.FromArgb(0xee, 0xef, 0xf1)))
                    e.Graphics.DrawLine(pen, 0, _toolbar.Height - 1, _toolbar.Width, _toolbar.Height - 1);
            };

            _navFlow.AutoSize = true;
            _navFlow.AutoSizeMode = AutoSizeMode.GrowAndShrink;
            _navFlow.Location = new Point(8, 5);
            _navFlow.WrapContents = false;
            _navFlow.BackColor = Toolbar;
            _navFlow.Margin = Padding.Empty;

            _btnBack = GlyphButton("\uE72B", "后退 (Alt+←)");
            _btnForward = GlyphButton("\uE72A", "前进 (Alt+→)");
            _btnReload = GlyphButton("\uE72C", "刷新 (F5)");
            _btnHome = GlyphButton("\uE80F", "主页 / 新标签页 (Alt+Home)");
            _btnBack.Click += (s, e) => { if (_web.CoreWebView2 != null && _web.CoreWebView2.CanGoBack) _web.CoreWebView2.GoBack(); };
            _btnForward.Click += (s, e) => { if (_web.CoreWebView2 != null && _web.CoreWebView2.CanGoForward) _web.CoreWebView2.GoForward(); };
            _btnReload.Click += (s, e) => Reload();
            _btnHome.Click += (s, e) => NavigateToNewTab();
            _navFlow.Controls.AddRange(new Control[] { _btnBack, _btnForward, _btnReload, _btnHome });

            _addrBox.BackColor = Color.White;
            _addrBox.Margin = Padding.Empty;
            _addrBox.Paint += PaintAddressBox;
            _addrBox.Resize += (s, e) => LayoutAddress();

            _addr.BorderStyle = BorderStyle.None;
            _addr.Font = new Font("Segoe UI", 10.5f);
            _addr.ForeColor = TextColor;
            _addr.BackColor = Color.White;
            _addr.Enter += (s, e) => { _addrBox.Invalidate(); _addr.SelectAll(); };
            _addr.Leave += (s, e) => _addrBox.Invalidate();
            _addr.KeyDown += AddrKeyDown;
            _addr.TextChanged += (s, e) => _addrBox.Invalidate();
            _addrBox.Controls.Add(_addr);

            _rightFlow.AutoSize = true;
            _rightFlow.AutoSizeMode = AutoSizeMode.GrowAndShrink;
            _rightFlow.Location = new Point(1000, 5);
            _rightFlow.WrapContents = false;
            _rightFlow.BackColor = Toolbar;
            _rightFlow.Margin = Padding.Empty;

            _btnDownloads = GlyphButton("\uE896", "打开下载文件夹");
            _btnAbout = GlyphButton("\uE713", "关于 / 内核信息");
            _btnDownloads.Click += (s, e) => OpenDownloadsFolder();
            _btnAbout.Click += (s, e) => ShowAbout();
            _rightFlow.Controls.AddRange(new Control[] { _btnDownloads, _btnAbout });

            _toolbar.Controls.AddRange(new Control[] { _navFlow, _addrBox, _rightFlow });
            _toolbar.Resize += (s, e) => LayoutToolbar();

            // ---- 网页视图 ----
            _web.Dock = DockStyle.Fill;
            _web.DefaultBackgroundColor = Color.White;
            _web.CoreWebView2InitializationCompleted += (s, e) => { };

            root.Controls.Add(_titleBar, 0, 0);
            root.Controls.Add(_toolbar, 0, 1);
            root.Controls.Add(_web, 0, 2);
            Controls.Add(root);

            _toolbar.Resize += (s, e) => LayoutToolbar();
            LayoutTitleButtons();
            LayoutToolbar();
        }

        private Button WinButton(string glyph, bool close)
        {
            var b = new Button
            {
                Text = glyph,
                Font = new Font("Segoe MDL2 Assets", 9f),
                FlatStyle = FlatStyle.Flat,
                Size = new Size(44, 38),
                TabStop = false,
                ForeColor = TextColor,
                BackColor = TabBar,
            };
            b.FlatAppearance.BorderSize = 0;
            b.FlatAppearance.MouseOverBackColor = close ? Color.FromArgb(0xe8, 0x11, 0x23) : Hover;
            if (close)
            {
                b.MouseEnter += (s, e) => b.ForeColor = Color.White;
                b.MouseLeave += (s, e) => b.ForeColor = TextColor;
            }
            return b;
        }

        private void LayoutTitleButtons()
        {
            int x = _titleBar.ClientSize.Width - 44;
            _btnClose.Location = new Point(x, 0);
            _btnMax.Location = new Point(x - 44, 0);
            _btnMin.Location = new Point(x - 88, 0);
        }

        private void LayoutToolbar()
        {
            int w = _toolbar.ClientSize.Width;
            _navFlow.Location = new Point(8, 5);
            int rightW = _rightFlow.PreferredSize.Width;
            _rightFlow.Location = new Point(w - rightW - 8, 5);
            int left = _navFlow.Location.X + _navFlow.Width + 6;
            int right = _rightFlow.Location.X - 6;
            _addrBox.SetBounds(left, 6, Math.Max(120, right - left), 32);
        }

        private void LayoutAddress()
        {
            _addr.SetBounds(16, 7, Math.Max(40, _addrBox.ClientSize.Width - 32), 18);
        }

        private void PaintAddressBox(object sender, PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new Rectangle(0, 0, _addrBox.Width - 1, _addrBox.Height - 1);
            using (var path = RoundRect(rect, 16))
            using (var pen = new Pen(_addr.Focused ? Accent : Border, _addr.Focused ? 1.6f : 1f))
            using (var fill = new SolidBrush(Color.White))
            {
                g.FillPath(fill, path);
                g.DrawPath(pen, path);
            }
            if (_addr.TextLength == 0)
            {
                TextRenderer.DrawText(g, "搜索或输入网址", _addr.Font,
                    new Point(16, 7), Color.FromArgb(0x9a, 0xa0, 0xa6));
            }
        }

        private static GraphicsPath RoundRect(Rectangle r, int radius)
        {
            int d = radius * 2;
            var p = new GraphicsPath();
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        private void TitleDragMouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            if (e.Clicks == 2) { ToggleMaximize(); return; }
            ReleaseCapture();
            SendMessage(Handle, 0xA1, (IntPtr)0x2, IntPtr.Zero);
        }

        private void ToggleMaximize()
        {
            WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
            _btnMax.Text = WindowState == FormWindowState.Maximized ? "\uE923" : "\uE922";
        }

        private async System.Threading.Tasks.Task InitWebViewAsync()
        {
            try
            {
                // 所有数据放在程序目录下（便携式），不写入 C 盘用户目录
                string dataDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data", "webview2");
                Directory.CreateDirectory(dataDir);
                var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
                await _web.EnsureCoreWebView2Async(env);
                var core = _web.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsZoomControlEnabled = true;

                core.WebMessageReceived += Core_WebMessageReceived;
                core.SourceChanged += (s, e) => UpdateAddressBar();
                core.HistoryChanged += (s, e) => UpdateNavButtons();
                core.NavigationCompleted += (s, e) => { UpdateNavButtons(); UpdateAddressBar(); };
                core.NewWindowRequested += (s, e) => { e.Handled = true; NavigateUrl(e.Uri); };
                core.DownloadStarting += Core_DownloadStarting;
                core.DocumentTitleChanged += (s, e) =>
                {
                    Text = string.IsNullOrEmpty(core.DocumentTitle) ? "Go Explorer" : core.DocumentTitle + " - Go Explorer";
                };
                _initialized = true;
                NavigateToNewTab();
            }
            catch (WebView2RuntimeNotFoundException)
            {
                var res = MessageBox.Show(this,
                    "未检测到 Microsoft Edge WebView2 运行时。\r\n\r\nWebView2 内核版依赖系统自带的 WebView2 运行时（Win11 已内置，Win10 可通过 Windows 更新获取）。\r\n是否打开微软官方下载页面？",
                    "Go Explorer", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                if (res == DialogResult.Yes)
                {
                    try { System.Diagnostics.Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703"); } catch { }
                }
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "WebView2 初始化失败：\r\n" + ex.Message, "Go Explorer", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        private string NewTabHtml
        {
            get
            {
                if (_newTabHtml != null) return _newTabHtml;
                using (var s = typeof(MainForm).Assembly.GetManifestResourceStream("GoExplorer.newtab.html"))
                using (var r = new StreamReader(s))
                    _newTabHtml = r.ReadToEnd();
                return _newTabHtml;
            }
        }

        private void NavigateToNewTab()
        {
            if (!_initialized) return;
            _showingNewTab = true;
            _web.CoreWebView2.NavigateToString(NewTabHtml);
            _addr.Text = "";
            UpdateAddressBar();
            UpdateNavButtons();
        }

        private void NavigateUrl(string url)
        {
            if (!_initialized || string.IsNullOrWhiteSpace(url)) return;
            if (url == "about:newtab") { NavigateToNewTab(); return; }
            _showingNewTab = false;
            _web.CoreWebView2.Navigate(url);
        }

        private string NormalizeInput(string raw)
        {
            string v = (raw ?? "").Trim();
            if (v.Length == 0) return "";
            if (v.Equals("about:newtab", StringComparison.OrdinalIgnoreCase)) return "about:newtab";
            if (System.Text.RegularExpressions.Regex.IsMatch(v, @"^(https?|file|about):", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return v;
            if (!v.Contains(" ") && v.Contains(".")) return "https://" + v;
            return "https://www.bing.com/search?q=" + Uri.EscapeDataString(v);
        }

        private void AddrKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                string url = NormalizeInput(_addr.Text);
                if (url.Length == 0) return;
                if (url == "about:newtab") NavigateToNewTab(); else NavigateUrl(url);
                _web.Focus();
            }
            else if (e.KeyCode == Keys.Escape)
            {
                UpdateAddressBar();
                _web.Focus();
            }
        }

        private void UpdateAddressBar()
        {
            if (_web.CoreWebView2 == null) return;
            if (_showingNewTab) { _addr.Text = ""; return; }
            string src = _web.CoreWebView2.Source ?? "";
            if (src == "about:blank") return;
            if (!_addr.Focused) _addr.Text = src;
        }

        private void UpdateNavButtons()
        {
            var core = _web.CoreWebView2;
            bool back = core != null && core.CanGoBack;
            bool fwd = core != null && core.CanGoForward;
            SetNavEnabled(_btnBack, back);
            SetNavEnabled(_btnForward, fwd);
        }

        private void SetNavEnabled(Button b, bool on)
        {
            b.Enabled = on;
            b.ForeColor = on ? Muted : Color.FromArgb(0xbd, 0xc1, 0xc6);
        }

        private void Core_WebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string msg = e.TryGetWebMessageAsString();
                if (string.IsNullOrEmpty(msg)) return;
                // 形如 {"type":"nav","url":"..."}
                int i = msg.IndexOf("\"url\"", StringComparison.Ordinal);
                if (i < 0) return;
                int q1 = msg.IndexOf('"', msg.IndexOf(':', i) + 1);
                if (q1 < 0) return;
                var sb = new System.Text.StringBuilder();
                for (int k = q1 + 1; k < msg.Length; k++)
                {
                    char c = msg[k];
                    if (c == '\\' && k + 1 < msg.Length) { sb.Append(msg[++k]); continue; }
                    if (c == '"') break;
                    sb.Append(c);
                }
                string url = sb.ToString();
                if (url.StartsWith("http", StringComparison.OrdinalIgnoreCase)) NavigateUrl(url);
            }
            catch { }
        }

        private void Core_DownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                Directory.CreateDirectory(dir);
                string name = Path.GetFileName(e.ResultFilePath);
                if (string.IsNullOrEmpty(name)) name = "download";
                string target = Path.Combine(dir, name);
                string stem = Path.GetFileNameWithoutExtension(name);
                string ext = Path.GetExtension(name);
                int n = 1;
                while (File.Exists(target)) target = Path.Combine(dir, stem + " (" + n++ + ")" + ext);
                e.ResultFilePath = target;
            }
            catch { }
        }

        private void Reload()
        {
            if (!_initialized) return;
            if (_showingNewTab) NavigateToNewTab();
            else _web.CoreWebView2.Reload();
        }

        private void OpenDownloadsFolder()
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                Directory.CreateDirectory(dir);
                System.Diagnostics.Process.Start("explorer.exe", dir);
            }
            catch { }
        }

        private void ShowAbout()
        {
            MessageBox.Show(this,
                "Go Explorer 1.0.0 Beta（WebView2 内核版）\r\n\r\n渲染内核：Microsoft Edge WebView2（系统运行时）\r\n外壳：.NET Framework WinForms 轻量外壳\r\n搜索：必应 / 可在新标签页快捷方式进入其他引擎\r\n\r\n纯便携：配置保存在程序目录 data 文件夹。",
                "关于 Go Explorer", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == (Keys.Control | Keys.L)) { _addr.Focus(); return true; }
            if (keyData == (Keys.Control | Keys.T)) { NavigateToNewTab(); return true; }
            if (keyData == Keys.F5) { Reload(); return true; }
            if (keyData == (Keys.Control | Keys.R)) { Reload(); return true; }
            if (keyData == (Keys.Alt | Keys.Left)) { if (_web.CoreWebView2 != null && _web.CoreWebView2.CanGoBack) _web.CoreWebView2.GoBack(); return true; }
            if (keyData == (Keys.Alt | Keys.Right)) { if (_web.CoreWebView2 != null && _web.CoreWebView2.CanGoForward) _web.CoreWebView2.GoForward(); return true; }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal)
            {
                base.WndProc(ref m);
                if ((int)m.Result == HTCLIENT)
                {
                    Point p = PointToClient(new Point(m.LParam.ToInt32() & 0xffff, (m.LParam.ToInt32() >> 16) & 0xffff));
                    bool left = p.X <= RESIZE_BORDER, right = p.X >= ClientSize.Width - RESIZE_BORDER;
                    bool top = p.Y <= RESIZE_BORDER, bottom = p.Y >= ClientSize.Height - RESIZE_BORDER;
                    if (left && top) m.Result = (IntPtr)HTTOPLEFT;
                    else if (right && top) m.Result = (IntPtr)HTTOPRIGHT;
                    else if (left && bottom) m.Result = (IntPtr)HTBOTTOMLEFT;
                    else if (right && bottom) m.Result = (IntPtr)HTBOTTOMRIGHT;
                    else if (left) m.Result = (IntPtr)HTLEFT;
                    else if (right) m.Result = (IntPtr)HTRIGHT;
                    else if (top) m.Result = (IntPtr)HTTOP;
                    else if (bottom) m.Result = (IntPtr)HTBOTTOM;
                }
                return;
            }
            base.WndProc(ref m);
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    }
}
