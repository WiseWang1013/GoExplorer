using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace GoExplorerSetup
{
    // ===================== 主题：与浏览器界面一致的 Chromium 浅色配色 =====================
    public static class T
    {
        public const int WinW = 560, WinH = 457, TitleH = 40, CW = 558, CH = 416;  // 逻辑像素，按 S 缩放

        public static readonly Color Ink = Color.FromArgb(32, 33, 36);           // #202124
        public static readonly Color Sub = Color.FromArgb(95, 99, 104);          // #5f6368
        public static readonly Color Muted = Color.FromArgb(128, 134, 139);      // #80868b
        public static readonly Color Accent = Color.FromArgb(26, 115, 232);      // #1a73e8
        public static readonly Color AccentDark = Color.FromArgb(23, 101, 204);  // #1765cc
        public static readonly Color AccentSoft = Color.FromArgb(232, 240, 254); // #e8f0fe
        public static readonly Color Line = Color.FromArgb(218, 220, 224);       // #dadce0
        public static readonly Color LineHover = Color.FromArgb(189, 193, 198);  // #bdc1c6
        public static readonly Color Hover = Color.FromArgb(232, 234, 237);      // #e8eaed
        public static readonly Color Active = Color.FromArgb(241, 243, 244);     // #f1f3f4
        public static readonly Color Tabbar = Color.FromArgb(222, 225, 230);     // #dee1e6
        public static readonly Color Ok = Color.FromArgb(24, 128, 56);           // #188038
        public static readonly Color OkSoft = Color.FromArgb(230, 244, 234);     // #e6f4ea
        public static readonly Color Danger = Color.FromArgb(217, 48, 37);       // #d93025
        public static readonly Color DangerDark = Color.FromArgb(197, 34, 31);   // #c5221f
        public static readonly Color DangerSoft = Color.FromArgb(252, 232, 230); // #fce8e6

        public static readonly string FontName = PickFont();

        // 高清屏（125% / 150% / 200%）按系统 DPI 等比缩放，保持文字与线条清晰无锯齿
        public static readonly float S = DetectScale();
        static float DetectScale()
        {
            try
            {
                using (var g = Graphics.FromHwnd(IntPtr.Zero))
                {
                    float d = g.DpiX / 96f;
                    if (d < 1f) d = 1f;
                    if (d > 3f) d = 3f;
                    return d;
                }
            }
            catch (Exception) { return 1f; }
        }
        public static int P(float v) { return (int)Math.Round(v * S); }
        public static float PF(float v) { return v * S; }

        static string PickFont()
        {
            try
            {
                using (var ifc = new InstalledFontCollection())
                {
                    var names = new List<string>();
                    foreach (var f in ifc.Families) names.Add(f.Name);
                    string[] want = { "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", "SimSun", "Microsoft Sans Serif" };
                    foreach (var w in want)
                        foreach (var n in names)
                            if (string.Equals(w, n, StringComparison.OrdinalIgnoreCase)) return n;
                }
            }
            catch (Exception) { }
            return "Microsoft Sans Serif";
        }

        public static Font F(float px, bool bold)
        {
            return new Font(FontName, px * S, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
        }

        public static readonly Font FTitle = F(18f, true);
        public static readonly Font FTab = F(12f, false);
        public static readonly Font FLang = F(11.5f, true);
        public static readonly Font FBtn = F(13f, true);
        public static readonly Font FBtnSm = F(12f, false);
        public static readonly Font FRow = F(13f, true);
        public static readonly Font FRowSub = F(11.5f, false);
        public static readonly Font FBody = F(12.5f, false);
        public static readonly Font FSmall = F(11.5f, false);
        public static readonly Font FSmallB = F(11.5f, true);
        public static readonly Font FTiny = F(11f, false);
        public static readonly Font FInput = F(12.5f, false);
        public static readonly Font FMenu = F(12.5f, false);
        public static readonly Font FMenuB = F(12.5f, true);

        public static GraphicsPath Round(Rectangle r, int radius)
        {
            var p = new GraphicsPath();
            if (radius <= 0) { p.AddRectangle(r); return p; }
            int d = radius * 2;
            if (d > r.Width) d = r.Width;
            if (d > r.Height) d = r.Height;
            if (d <= 0) { p.AddRectangle(r); return p; }
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        /// <summary>只有上方两个圆角（浏览器标签页形状）</summary>
        public static GraphicsPath RoundTop(Rectangle r, int radius)
        {
            var p = new GraphicsPath();
            int d = radius * 2;
            if (d > r.Width) d = r.Width;
            if (d > r.Height) d = r.Height;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddLine(r.Right, r.Y + d / 2, r.Right, r.Bottom);
            p.AddLine(r.Right, r.Bottom, r.X, r.Bottom);
            p.AddLine(r.X, r.Bottom, r.X, r.Y + d / 2);
            p.CloseFigure();
            return p;
        }

        public static void FillRound(Graphics g, Rectangle r, int radius, Color c)
        {
            using (var p = Round(r, radius)) using (var b = new SolidBrush(c)) g.FillPath(b, p);
        }

        public static void StrokeRound(Graphics g, Rectangle r, int radius, Color c, float w)
        {
            using (var p = Round(r, radius)) using (var pen = new Pen(c, w)) g.DrawPath(pen, p);
        }

        public static void Txt(Graphics g, string s, Font f, Color c, Rectangle r, ContentAlignment a, bool wrap)
        {
            if (string.IsNullOrEmpty(s)) return;
            TextFormatFlags flags = TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding;
            switch (a)
            {
                case ContentAlignment.TopLeft: flags |= TextFormatFlags.Left | TextFormatFlags.Top; break;
                case ContentAlignment.TopCenter: flags |= TextFormatFlags.HorizontalCenter | TextFormatFlags.Top; break;
                case ContentAlignment.TopRight: flags |= TextFormatFlags.Right | TextFormatFlags.Top; break;
                case ContentAlignment.MiddleLeft: flags |= TextFormatFlags.Left | TextFormatFlags.VerticalCenter; break;
                case ContentAlignment.MiddleCenter: flags |= TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter; break;
                case ContentAlignment.MiddleRight: flags |= TextFormatFlags.Right | TextFormatFlags.VerticalCenter; break;
                case ContentAlignment.BottomLeft: flags |= TextFormatFlags.Left | TextFormatFlags.Bottom; break;
                case ContentAlignment.BottomRight: flags |= TextFormatFlags.Right | TextFormatFlags.Bottom; break;
                default: flags |= TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter; break;
            }
            if (wrap) flags |= TextFormatFlags.WordBreak;
            else flags |= TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis;
            TextRenderer.DrawText(g, s, f, r, c, flags);
        }

        public static void Tick(Graphics g, RectangleF r, Color c, float w)
        {
            using (var p = new Pen(c, w))
            {
                p.StartCap = LineCap.Round; p.EndCap = LineCap.Round; p.LineJoin = LineJoin.Round;
                PointF[] pts = {
                    new PointF(r.X + r.Width * 0.16f, r.Y + r.Height * 0.54f),
                    new PointF(r.X + r.Width * 0.42f, r.Y + r.Height * 0.78f),
                    new PointF(r.X + r.Width * 0.86f, r.Y + r.Height * 0.26f)
                };
                g.DrawLines(p, pts);
            }
        }

        static Image logoImg;
        static bool logoLoaded;

        /// <summary>统一应用图标：assets/logo.png（Ge 手写标志）</summary>
        public static Image LogoImage
        {
            get
            {
                if (!logoLoaded)
                {
                    logoLoaded = true;
                    try
                    {
                        using (var s = typeof(T).Assembly.GetManifestResourceStream("logo.png"))
                            if (s != null) logoImg = Image.FromStream(s);
                    }
                    catch (Exception) { }
                }
                return logoImg;
            }
        }

        /// <summary>应用徽标：与浏览器标签页 favicon 同款（蓝色圆角方块 + 白色 G）</summary>
        public static void Logo(Graphics g, Rectangle r)
        {
            var img = LogoImage;
            if (img != null)
            {
                var oi = g.InterpolationMode;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(img, r);
                g.InterpolationMode = oi;
                return;
            }
            var old = g.SmoothingMode;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int rad = Math.Max(3, r.Width * 26 / 100);
            using (var path = Round(r, rad))
            using (var b = new SolidBrush(Accent))
                g.FillPath(b, path);
            using (var f = new Font(FontName, r.Height * (r.Width <= 20 ? 0.64f : 0.56f), FontStyle.Bold, GraphicsUnit.Pixel))
                Txt(g, "G", f, Color.White, new Rectangle(r.X, r.Y - 1, r.Width, r.Height), ContentAlignment.MiddleCenter, false);
            g.SmoothingMode = old;
        }

        [DllImport("gdi32.dll")]
        public static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);

        public static void RoundForm(Form f, int radius)
        {
            try
            {
                if (f.Width <= 0 || f.Height <= 0) return;
                f.Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, f.Width + 1, f.Height + 1, radius, radius));
            }
            catch (Exception) { }
        }
    }

    // ===================== 双缓冲白底面板 =====================
    public class BufferedPanel : Panel
    {
        public BufferedPanel()
        {
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = Color.White;
        }
    }

    // ===================== 圆角按钮 =====================
    public class RoundButton : Control
    {
        public enum Kind { Primary, Secondary, Danger, Ghost }
        public Kind Style = Kind.Secondary;
        public int Radius = 8;
        bool hover, down;

        public RoundButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            TabStop = false;
            Font = T.FBtnSm;
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { if (e.Button == MouseButtons.Left) { down = true; Invalidate(); } base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            Color bg = Color.Transparent, fg = T.Ink, bd = Color.Transparent;
            if (Style == Kind.Primary)
            {
                bg = !Enabled ? Color.FromArgb(218, 220, 224) : (down || hover ? T.AccentDark : T.Accent);
                fg = Color.White;
            }
            else if (Style == Kind.Secondary)
            {
                bg = !Enabled ? Color.White : (down ? T.Hover : (hover ? T.Active : Color.White));
                bd = Enabled ? T.Line : Color.FromArgb(232, 234, 237);
                fg = Enabled ? T.Ink : T.Muted;
            }
            else if (Style == Kind.Danger)
            {
                bg = !Enabled ? Color.White : (down ? Color.FromArgb(250, 214, 211) : (hover ? T.DangerSoft : Color.White));
                bd = Enabled ? T.Danger : T.Line;
                fg = Enabled ? T.Danger : T.Muted;
            }
            else
            {
                bg = down || hover ? T.AccentSoft : Color.Transparent;
                fg = Enabled ? T.Accent : T.Muted;
            }
            if (bg != Color.Transparent) T.FillRound(g, r, Radius, bg);
            if (bd != Color.Transparent) T.StrokeRound(g, r, Radius, bd, 1f);
            T.Txt(g, Text, Font, fg, new Rectangle(2, 0, Width - 4, Height), ContentAlignment.MiddleCenter, false);
        }
    }

    // ===================== 标题栏按钮（最小化 / 关闭 / 语言） =====================
    public class CapButton : Control
    {
        public bool IsClose;
        public bool IsText;
        bool hover;

        public CapButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = T.Tabbar;
            Cursor = Cursors.Hand;
            TabStop = false;
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); }
        protected override void OnEnabledChanged(EventArgs e) { if (!Enabled) hover = false; Invalidate(); base.OnEnabledChanged(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            using (var b = new SolidBrush(T.Tabbar)) g.FillRectangle(b, 0, 0, Width, Height);
            if (IsText)
            {
                if (hover && Enabled) T.FillRound(g, new Rectangle(0, 0, Width - 1, Height - 1), T.P(6), Color.FromArgb(26, 0, 0, 0));
                T.Txt(g, Text, Font, !Enabled ? T.Muted : (hover ? T.Ink : T.Sub), new Rectangle(0, 0, Width, Height), ContentAlignment.MiddleCenter, false);
                return;
            }
            g.SmoothingMode = SmoothingMode.AntiAlias;
            if (hover)
            {
                Color hb = IsClose ? Color.FromArgb(232, 17, 35) : Color.FromArgb(26, 0, 0, 0);
                using (var b = new SolidBrush(hb)) g.FillRectangle(b, 0, 0, Width, Height);
            }
            float cx = Width / 2f, cy = Height / 2f;
            float sc = T.S;
            using (var p = new Pen(hover && IsClose ? Color.White : T.Sub, 1.3f * sc))
            {
                p.StartCap = LineCap.Round; p.EndCap = LineCap.Round;
                if (IsClose)
                {
                    float d = 5.5f * sc;
                    g.DrawLine(p, cx - d, cy - d, cx + d, cy + d);
                    g.DrawLine(p, cx + d, cy - d, cx - d, cy + d);
                }
                else { float d = 6f * sc; g.DrawLine(p, cx - d, cy, cx + d, cy); }
            }
        }
    }

    // ===================== 分段标签（安装 / 卸载） =====================
    public class SegmentTabs : Control
    {
        public string[] Items = new string[] { "安装", "卸载" };
        public int SelectedIndex = 0;
        public event Action<int> Changed;
        int hoverIndex = -1;
        bool hover;

        public SegmentTabs()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Cursor = Cursors.Hand;
            TabStop = false;
            Size = new Size(128, 30);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            int i = e.X < Width / 2 ? 0 : 1;
            if (i != hoverIndex || !hover) { hover = true; hoverIndex = i; Invalidate(); }
            base.OnMouseMove(e);
        }
        protected override void OnMouseLeave(EventArgs e) { hover = false; hoverIndex = -1; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (!Enabled) return;
            int i = e.X < Width / 2 ? 0 : 1;
            if (i != SelectedIndex)
            {
                SelectedIndex = i;
                Invalidate();
                if (Changed != null) Changed(i);
            }
        }
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int inset = T.P(3), gap = T.P(2);
            T.FillRound(g, new Rectangle(0, 0, Width - 1, Height - 1), T.P(9), T.Active);
            int segW = (Width - inset * 2 - gap) / 2;
            for (int i = 0; i < 2 && i < Items.Length; i++)
            {
                var seg = new Rectangle(inset + i * (segW + gap), inset, segW, Height - inset * 2 - 1);
                bool on = i == SelectedIndex;
                if (on)
                {
                    T.FillRound(g, seg, T.P(7), Color.White);
                    T.StrokeRound(g, seg, T.P(7), T.Line, 1f);
                }
                else if (hover && hoverIndex == i && Enabled)
                {
                    using (var p = T.Round(seg, T.P(7)))
                    using (var b = new SolidBrush(Color.FromArgb(12, 0, 0, 0))) g.FillPath(b, p);
                }
                Color fg = !Enabled ? T.Muted : (on ? T.Accent : (hover && hoverIndex == i ? T.Ink : T.Sub));
                T.Txt(g, Items[i], on ? T.FSmallB : T.FSmall, fg, seg, ContentAlignment.MiddleCenter, false);
            }
        }
    }

    // ===================== 版本选择行 =====================
    public class ChoiceRow : Control
    {
        public PkgInfo Pkg;
        public bool Zh = true;
        public bool Selected;
        public bool Dim;
        public event Action<ChoiceRow> Picked;
        bool hover;

        public ChoiceRow()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Cursor = Cursors.Hand;
            TabStop = false;
            Size = new Size(510, 42);
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (Dim) return;
            if (!Selected)
            {
                Selected = true;
                Invalidate();
                if (Picked != null) Picked(this);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            if (Pkg == null) return;
            float k = T.S;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            Color bg = Selected ? T.AccentSoft : ((hover && !Dim) ? T.Active : Color.White);
            T.FillRound(g, r, T.P(10), bg);
            if (Selected) T.StrokeRound(g, r, T.P(10), T.Accent, 1.4f * k);
            else T.StrokeRound(g, r, T.P(10), (hover && !Dim) ? T.LineHover : T.Line, 1f * k);

            // 单选圆点
            float cx = 22f * k, cy = Height / 2f;
            float rr = 8f * k, rd = 4f * k;
            if (Selected)
            {
                using (var p = new Pen(T.Accent, 1.8f * k)) g.DrawEllipse(p, cx - rr, cy - rr, rr * 2, rr * 2);
                using (var b = new SolidBrush(T.Accent)) g.FillEllipse(b, cx - rd, cy - rd, rd * 2, rd * 2);
            }
            else
            {
                using (var p = new Pen(Dim ? T.Line : Color.FromArgb(95, 99, 104), 1.4f * k)) g.DrawEllipse(p, cx - rr, cy - rr, rr * 2, rr * 2);
            }

            string title = Pkg.Title(Zh);
            string sub = Pkg.Subtitle(Zh);
            string size = (Zh ? "安装包 " : "Package ") + AppInfo.FormatMB(Pkg.Size);
            int tw = TextRenderer.MeasureText(title, T.FRow).Width;
            int sw = TextRenderer.MeasureText(size, T.FSmall).Width;
            var tc = Dim ? T.Muted : T.Ink;
            var sc = Dim ? T.Muted : T.Sub;
            int tx = T.P(42);
            T.Txt(g, title, T.FRow, tc, new Rectangle(tx, 0, tw + T.P(4), Height), ContentAlignment.MiddleLeft, false);
            int subX = tx + tw + T.P(12);
            T.Txt(g, sub, T.FRowSub, sc, new Rectangle(subX, 0, Math.Max(10, Width - subX - sw - T.P(30)), Height), ContentAlignment.MiddleLeft, false);
            T.Txt(g, size, T.FSmall, Selected ? T.Accent : sc, new Rectangle(Width - T.P(14) - sw - T.P(2), 0, sw + T.P(2), Height), ContentAlignment.MiddleRight, false);
        }
    }

    // ===================== 自绘复选框 =====================
    public class CheckBox2 : Control
    {
        bool hover;
        public bool Checked;
        public event Action Changed;

        public CheckBox2()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            Font = T.FBody;
            Height = 22;
            TabStop = false;
        }

        public void SetText(string s)
        {
            Text = s;
            Width = T.P(24) + TextRenderer.MeasureText(s, Font).Width + T.P(6);
            Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            Checked = !Checked;
            Invalidate();
            if (Changed != null) Changed();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float k = T.S;
            int bs = T.P(16);
            var box = new Rectangle(0, (Height - bs) / 2, bs, bs);
            if (Checked)
            {
                T.FillRound(g, box, T.P(4), T.Accent);
                T.Tick(g, new RectangleF(box.X + T.PF(2), box.Y + T.PF(2), T.PF(12), T.PF(11)), Color.White, 1.8f * k);
            }
            else
            {
                T.FillRound(g, box, T.P(4), Color.White);
                T.StrokeRound(g, new Rectangle(box.X, box.Y, box.Width - 1, box.Height - 1), T.P(4), hover ? T.Accent : T.Sub, 1.4f * k);
            }
            T.Txt(g, Text, Font, T.Ink, new Rectangle(T.P(24), 0, Math.Max(10, Width - T.P(24)), Height), ContentAlignment.MiddleLeft, false);
        }
    }

    // ===================== 细进度条 =====================
    public class ThinBar : Control
    {
        int val;
        public int Value
        {
            get { return val; }
            set { int v = Math.Max(0, Math.Min(100, value)); if (v != val) { val = v; Invalidate(); } }
        }
        public bool Indeterminate;
        float phase;

        public ThinBar()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Height = 4;
        }

        public void StepAnim()
        {
            if (!Indeterminate) return;
            phase += 0.03f;
            if (phase > 1f) phase -= 1f;
            Invalidate();
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int rad = Math.Max(1, Height / 2);
            var track = new Rectangle(0, 0, Width - 1, Height - 1);
            using (var path = T.Round(track, rad))
            {
                using (var b = new SolidBrush(T.Hover)) g.FillPath(b, path);
                if (Indeterminate)
                {
                    g.SetClip(path);
                    int seg = Math.Max(T.P(56), Width / 4);
                    int x = (int)(-seg + phase * (Width + seg));
                    T.FillRound(g, new Rectangle(x, 0, seg, Height), rad, T.Accent);
                    g.ResetClip();
                }
                else if (val > 0)
                {
                    g.SetClip(path);
                    int w = Math.Max(Height, Width * val / 100);
                    T.FillRound(g, new Rectangle(0, 0, w, Height), rad, T.Accent);
                    g.ResetClip();
                }
            }
        }
    }

    // ===================== 圆角输入框 =====================
    public class RoundInput : Control
    {
        public readonly TextBox Box;
        bool hover;

        public RoundInput()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Size = new Size(200, 30);
            Box = new TextBox();
            Box.BorderStyle = BorderStyle.None;
            Box.BackColor = Color.White;
            Box.ForeColor = T.Ink;
            Box.Font = T.FInput;
            Box.GotFocus += delegate { Invalidate(); };
            Box.LostFocus += delegate { Invalidate(); };
            Box.MouseEnter += delegate { hover = true; Invalidate(); };
            Box.MouseLeave += delegate { hover = false; Invalidate(); };
            Controls.Add(Box);
        }

        public override string Text
        {
            get { return Box.Text; }
            set { Box.Text = value; }
        }

        protected override void OnResize(EventArgs e) { base.OnResize(e); LayoutBox(); }
        void LayoutBox()
        {
            if (Box == null || Box.IsDisposed) return;
            Box.Location = new Point(T.P(10), Math.Max(0, (Height - Box.PreferredHeight) / 2));
            Box.Size = new Size(Math.Max(10, Width - T.P(20)), Box.PreferredHeight);
        }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); Box.Focus(); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            T.FillRound(g, r, T.P(8), Color.White);
            bool foc = Box.Focused;
            T.StrokeRound(g, r, T.P(8), foc ? T.Accent : (hover ? T.LineHover : T.Line), (foc ? 1.6f : 1f) * T.S);
        }
    }

    // ===================== 下拉框（白底圆角 + 简洁菜单） =====================
    public class MenuColors : ProfessionalColorTable
    {
        public override Color MenuBorder { get { return Color.Transparent; } }
        public override Color MenuItemBorder { get { return Color.Transparent; } }
        public override Color MenuItemSelected { get { return T.Active; } }
        public override Color ToolStripDropDownBackground { get { return Color.White; } }
        public override Color ImageMarginGradientBegin { get { return Color.White; } }
        public override Color ImageMarginGradientMiddle { get { return Color.White; } }
        public override Color ImageMarginGradientEnd { get { return Color.White; } }
        public override Color MenuStripGradientBegin { get { return Color.White; } }
        public override Color MenuStripGradientEnd { get { return Color.White; } }
        public override Color SeparatorDark { get { return T.Line; } }
        public override Color SeparatorLight { get { return Color.White; } }
    }

    public class MenuRenderer : ToolStripProfessionalRenderer
    {
        public MenuRenderer() : base(new MenuColors()) { RoundedEdges = false; }
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
        {
            using (var b = new SolidBrush(Color.White)) e.Graphics.FillRectangle(b, e.AffectedBounds);
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) { }
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            if (!e.Item.Selected) return;
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            T.FillRound(g, new Rectangle(T.P(2), 1, e.Item.Width - T.P(5), e.Item.Height - 3), T.P(6), T.Active);
        }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            e.TextColor = T.Ink;
            base.OnRenderItemText(e);
        }
    }

    public class SelectBox : Control
    {
        public string[] Items = new string[0];
        public int SelectedIndex = 0;
        public bool Dimmed;
        public event Action<int> Changed;
        bool open, hover;
        ContextMenuStrip menu;

        public SelectBox()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Cursor = Cursors.Hand;
            TabStop = false;
            Size = new Size(216, 30);
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left || Dimmed) return;
            OpenMenu();
        }

        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        void OpenMenu()
        {
            if (Items.Length == 0) return;
            open = true;
            Invalidate();
            menu = new ContextMenuStrip();
            menu.Renderer = new MenuRenderer();
            menu.ShowImageMargin = false;
            menu.ShowCheckMargin = false;
            menu.BackColor = Color.White;
            menu.Padding = new Padding(T.P(3), T.P(5), T.P(3), T.P(5));
            int maxW = Width;
            for (int i = 0; i < Items.Length; i++)
            {
                int tw = TextRenderer.MeasureText(Items[i], T.FMenu).Width;
                if (tw + T.P(40) > maxW) maxW = tw + T.P(40);
            }
            for (int i = 0; i < Items.Length; i++)
            {
                int idx = i;
                var it = new ToolStripMenuItem(Items[i]);
                it.AutoSize = false;
                it.Size = new Size(maxW - T.P(6), T.P(30));
                it.Padding = new Padding(T.P(8), 0, T.P(8), 0);
                it.Font = i == SelectedIndex ? T.FMenuB : T.FMenu;
                it.ForeColor = T.Ink;
                it.Click += delegate
                {
                    if (SelectedIndex != idx)
                    {
                        SelectedIndex = idx;
                        Invalidate();
                        if (Changed != null) Changed(idx);
                    }
                };
                menu.Items.Add(it);
            }
            menu.Closed += delegate { open = false; Invalidate(); };
            menu.Opened += delegate
            {
                try { menu.Region = Region.FromHrgn(T.CreateRoundRectRgn(0, 0, menu.Width + 1, menu.Height + 1, T.P(14), T.P(14))); }
                catch (Exception) { }
            };
            menu.Show(this, new Point(0, Height + 2));
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            float k = T.S;
            T.FillRound(g, r, T.P(8), Dimmed ? T.Active : Color.White);
            Color bd = Dimmed ? Color.FromArgb(232, 234, 237) : (open ? T.Accent : (hover && Enabled ? T.LineHover : T.Line));
            T.StrokeRound(g, r, T.P(8), bd, (open && !Dimmed ? 1.6f : 1f) * k);
            string cur = (SelectedIndex >= 0 && SelectedIndex < Items.Length) ? Items[SelectedIndex] : "";
            T.Txt(g, cur, T.FInput, Dimmed ? T.Sub : T.Ink, new Rectangle(T.P(10), 0, Width - T.P(34), Height), ContentAlignment.MiddleLeft, false);
            if (!Dimmed)
            {
                float cx = Width - 17f * k, cy = Height / 2f;
                using (var p = new Pen(T.Sub, 1.4f * k))
                {
                    p.StartCap = LineCap.Round; p.EndCap = LineCap.Round; p.LineJoin = LineJoin.Round;
                    g.DrawLines(p, new PointF[] { new PointF(cx - 4.5f * k, cy - 2f * k), new PointF(cx, cy + 2.5f * k), new PointF(cx + 4.5f * k, cy - 2f * k) });
                }
            }
        }
    }

    // ===================== 已安装项 =====================
    public class InstallRow : Control
    {
        public readonly RoundButton Btn;
        public InstallRecord Rec;
        public string TitleText = "";
        public string SubText = "";
        bool hover;

        public InstallRow()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Size = new Size(490, 54);
            Btn = new RoundButton();
            Btn.Style = RoundButton.Kind.Danger;
            Btn.Font = T.FSmallB;
            Btn.Size = new Size(66, 28);
            Controls.Add(Btn);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (Btn != null) Btn.Location = new Point(Width - T.P(12) - Btn.Width, (Height - Btn.Height) / 2);
        }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            T.FillRound(g, r, T.P(10), hover ? T.Active : Color.White);
            T.StrokeRound(g, r, T.P(10), hover ? T.LineHover : T.Line, T.S);
            int textW = Width - T.P(14) - Btn.Width - T.P(18);
            T.Txt(g, TitleText, T.FRow, T.Ink, new Rectangle(T.P(14), T.P(8), textW, T.P(20)), ContentAlignment.MiddleLeft, false);
            T.Txt(g, SubText, T.FTiny, T.Sub, new Rectangle(T.P(14), T.P(28), textW, T.P(18)), ContentAlignment.MiddleLeft, false);
        }
    }

    // ===================== 完成徽标 =====================
    public class Badge : Control
    {
        public bool Ok = true;

        public Badge()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.White;
            Size = new Size(56, 56);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int d = Math.Min(Width, Height);
            using (var b = new SolidBrush(Ok ? T.OkSoft : T.DangerSoft)) g.FillEllipse(b, 0, 0, d - 1, d - 1);
            if (Ok) T.Tick(g, new RectangleF(d * 0.27f, d * 0.28f, d * 0.47f, d * 0.41f), T.Ok, Math.Max(2.6f, d * 0.062f));
            else
            {
                float w = Math.Max(2.4f, d * 0.06f);
                using (var p = new Pen(T.Danger, w))
                {
                    p.StartCap = LineCap.Round; p.EndCap = LineCap.Round;
                    g.DrawLine(p, d * 0.34f, d * 0.34f, d * 0.66f, d * 0.66f);
                    g.DrawLine(p, d * 0.66f, d * 0.34f, d * 0.34f, d * 0.66f);
                }
            }
        }
    }

    // ===================== 确认对话框 =====================
    public class ConfirmDialog : Form
    {
        public ConfirmDialog(string title, string message, string okText, string cancelText)
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterParent;
            ClientSize = new Size(T.P(396), T.P(196));
            BackColor = Color.White;
            ShowInTaskbar = false;
            DoubleBuffered = true;
            Font = T.FBody;

            var lblT = new Label();
            lblT.Text = title; lblT.Font = T.F(15f, true); lblT.ForeColor = T.Ink; lblT.BackColor = Color.White;
            lblT.AutoSize = false; lblT.UseMnemonic = false; lblT.Location = new Point(T.P(24), T.P(22)); lblT.Size = new Size(T.P(348), T.P(24));
            lblT.TextAlign = ContentAlignment.MiddleLeft;

            var lblM = new Label();
            lblM.Text = message; lblM.Font = T.FBody; lblM.ForeColor = T.Sub; lblM.BackColor = Color.White;
            lblM.UseMnemonic = false; lblM.Location = new Point(T.P(24), T.P(54)); lblM.Size = new Size(T.P(348), T.P(76));

            var cancel = new RoundButton();
            cancel.Style = RoundButton.Kind.Secondary;
            cancel.Text = cancelText; cancel.Font = T.FBtnSm;
            cancel.Size = new Size(T.P(80), T.P(34)); cancel.Location = new Point(T.P(396 - 24 - 92 - 8 - 80), T.P(142));
            cancel.Click += delegate { DialogResult = DialogResult.Cancel; Close(); };

            var ok = new RoundButton();
            ok.Style = RoundButton.Kind.Danger;
            ok.Text = okText; ok.Font = T.FBtnSm;
            ok.Size = new Size(T.P(92), T.P(34)); ok.Location = new Point(T.P(396 - 24 - 92), T.P(142));
            ok.Click += delegate { DialogResult = DialogResult.OK; Close(); };

            Controls.Add(lblT); Controls.Add(lblM); Controls.Add(cancel); Controls.Add(ok);
            AcceptButton = null;
            CancelButton = null;
            KeyPreview = true;
            KeyDown += delegate(object s, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.Escape) { DialogResult = DialogResult.Cancel; Close(); }
            };
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
                return cp;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            e.Graphics.SmoothingMode = SmoothingMode.None;
            using (var p = new Pen(T.Line, 1f)) e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
        }
    }
}
