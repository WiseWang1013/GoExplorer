using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;

namespace GoExplorerSetup
{
    // ===================== 主题 / 绘制工具 =====================
    public static class T
    {
        public static readonly Color Ink = Color.FromArgb(20, 30, 48);
        public static readonly Color Sub = Color.FromArgb(92, 106, 128);
        public static readonly Color Muted = Color.FromArgb(148, 160, 178);
        public static readonly Color Primary = Color.FromArgb(37, 99, 235);
        public static readonly Color PrimaryDark = Color.FromArgb(29, 78, 216);
        public static readonly Color PrimarySoft = Color.FromArgb(238, 244, 255);
        public static readonly Color Line = Color.FromArgb(222, 230, 242);
        public static readonly Color LineSoft = Color.FromArgb(236, 241, 248);
        public static readonly Color Ok = Color.FromArgb(22, 163, 74);
        public static readonly Color OkSoft = Color.FromArgb(220, 252, 231);
        public static readonly Color Danger = Color.FromArgb(220, 38, 38);
        public static readonly Color DangerDark = Color.FromArgb(185, 28, 28);
        public static readonly Color DangerSoft = Color.FromArgb(254, 242, 242);
        public static readonly Color BgTop = Color.FromArgb(244, 248, 255);
        public static readonly Color BgBottom = Color.FromArgb(228, 237, 250);

        public static readonly string FontName = PickFont();

        static string PickFont()
        {
            try
            {
                using (var ifc = new InstalledFontCollection())
                {
                    var names = new List<string>();
                    foreach (var f in ifc.Families) names.Add(f.Name);
                    string[] want = { "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", "Microsoft Sans Serif" };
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
            return new Font(FontName, px, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
        }

        public static readonly Font FTitle = F(21, true);
        public static readonly Font FH2 = F(16, true);
        public static readonly Font FBody = F(13, false);
        public static readonly Font FBodyB = F(13, true);
        public static readonly Font FSmall = F(12, false);
        public static readonly Font FSmallB = F(12, true);
        public static readonly Font FTiny = F(11, false);
        public static readonly Font FBtn = F(14, true);
        public static readonly Font FBig = F(42, true);
        public static readonly Font FCardTitle = F(15, true);
        public static readonly Font FCardIcon = F(16, true);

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

        public static void Logo(Graphics g, Rectangle r)
        {
            var old = g.SmoothingMode;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int rad = Math.Max(6, r.Width / 4);
            using (var path = Round(r, rad))
            using (var b = new LinearGradientBrush(new Rectangle(r.X - 1, r.Y - 1, r.Width + 2, r.Height + 2),
                Color.FromArgb(59, 130, 246), Color.FromArgb(29, 78, 216), 55f))
                g.FillPath(b, path);
            using (var f = new Font(FontName, r.Height * 0.54f, FontStyle.Bold, GraphicsUnit.Pixel))
                Txt(g, "G", f, Color.White, new Rectangle(r.X, r.Y - 1, r.Width, r.Height), ContentAlignment.MiddleCenter, false);
            g.SmoothingMode = old;
        }
    }

    // ===================== 圆角按钮 =====================
    public class FlatButton : Control
    {
        public enum K { Primary, Secondary, Ghost, Danger }
        public K Kind = K.Primary;
        bool hover, down;

        public FlatButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            TabStop = false;
            Font = T.FBtn;
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { down = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            Color bg, fg, bd = Color.Transparent;
            if (Kind == K.Primary) { bg = down ? T.PrimaryDark : (hover ? T.PrimaryDark : T.Primary); fg = Color.White; }
            else if (Kind == K.Danger) { bg = down ? T.DangerDark : (hover ? T.DangerDark : T.Danger); fg = Color.White; }
            else if (Kind == K.Secondary) { bg = down ? Color.FromArgb(235, 241, 250) : (hover ? Color.FromArgb(245, 249, 255) : Color.White); fg = T.Ink; bd = T.Line; }
            else { bg = down ? Color.FromArgb(226, 236, 250) : (hover ? Color.FromArgb(235, 242, 252) : Color.Transparent); fg = T.Sub; }
            if (!Enabled)
            {
                if (Kind == K.Primary || Kind == K.Danger) { bg = Color.FromArgb(190, 203, 222); fg = Color.White; }
                else { bg = Color.FromArgb(241, 245, 250); fg = T.Muted; bd = T.LineSoft; }
            }
            int rad = Math.Min(12, Height / 2);
            if (bg != Color.Transparent) T.FillRound(g, r, rad, bg);
            if (bd != Color.Transparent) T.StrokeRound(g, r, rad, bd, 1f);
            var tr = new Rectangle(4, 0, Width - 8, Height - 1);
            T.Txt(g, Text, Font, fg, tr, ContentAlignment.MiddleCenter, false);
        }
    }

    // ===================== 自绘复选框 =====================
    public class NiceCheck : Control
    {
        bool hover;
        public bool Checked;
        public NiceCheck()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            Font = T.FSmall;
            Height = 24;
            TabStop = false;
        }

        public void SetText(string s)
        {
            Text = s;
            Width = 28 + TextRenderer.MeasureText(s, Font).Width;
            Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { Checked = !Checked; Invalidate(); base.OnMouseDown(e); base.OnClick(EventArgs.Empty); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var box = new Rectangle(0, (Height - 18) / 2, 18, 18);
            if (Checked)
            {
                T.FillRound(g, box, 5, T.Primary);
                T.Tick(g, new RectangleF(box.X + 2, box.Y + 1, box.Width - 4, box.Height - 2), Color.White, 2f);
            }
            else
            {
                T.FillRound(g, box, 5, Color.White);
                T.StrokeRound(g, new Rectangle(box.X, box.Y, box.Width - 1, box.Height - 1), 5, hover ? T.Primary : Color.FromArgb(196, 207, 224), 1.4f);
            }
            T.Txt(g, Text, Font, T.Ink, new Rectangle(26, 0, Math.Max(10, Width - 26), Height), ContentAlignment.MiddleLeft, false);
        }
    }

    // ===================== 版本卡片 =====================
    public class VariantCard : Control
    {
        public PkgInfo Pkg;
        public bool Zh = true;
        public bool Selected;
        public bool Dim;
        bool hover;

        public VariantCard()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            Size = new Size(200, 132);
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }

        string SizeLabel()
        {
            if (Pkg == null) return "";
            return (Zh ? "安装包 " : "Package ") + AppInfo.FormatMB(Pkg.Size);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            if (Pkg == null) return;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            bool on = Selected;
            Color bg = on ? T.PrimarySoft : (hover && !Dim ? Color.FromArgb(250, 252, 255) : Color.White);
            T.FillRound(g, r, 14, bg);
            if (on) T.StrokeRound(g, new Rectangle(0, 0, Width - 1, Height - 1), 14, T.Primary, 2f);
            else T.StrokeRound(g, r, 14, hover && !Dim ? Color.FromArgb(190, 208, 236) : T.Line, 1f);

            // 图标
            var ic = new Rectangle(16, 16, 38, 38);
            Color c1, c2;
            if (Pkg.Edition == "lite") { c1 = Color.FromArgb(14, 165, 233); c2 = Color.FromArgb(3, 105, 161); }
            else if (Pkg.Edition == "compat") { c1 = Color.FromArgb(99, 102, 241); c2 = Color.FromArgb(67, 56, 202); }
            else { c1 = Color.FromArgb(59, 130, 246); c2 = Color.FromArgb(29, 78, 216); }
            using (var path = T.Round(ic, 10))
            using (var b = new LinearGradientBrush(new Rectangle(ic.X - 1, ic.Y - 1, ic.Width + 2, ic.Height + 2), c1, c2, 50f))
                g.FillPath(b, path);
            T.Txt(g, Pkg.IconText(), T.FCardIcon, Color.White, new Rectangle(ic.X, ic.Y - 1, ic.Width, ic.Height), ContentAlignment.MiddleCenter, false);

            // 标题
            T.Txt(g, Pkg.Title(Zh), T.FCardTitle, T.Ink, new Rectangle(64, 17, Width - 96, 24), ContentAlignment.MiddleLeft, false);
            // 平台小字
            string tag = Pkg.Edition == "compat" ? "Win7/8/8.1" : (Pkg.Edition == "lite" ? "x86 32-bit" : "x64");
            T.Txt(g, tag, T.FTiny, T.Muted, new Rectangle(64, 40, Width - 90, 16), ContentAlignment.MiddleLeft, false);

            // 选中标记
            var ck = new Rectangle(Width - 34, 15, 20, 20);
            if (on)
            {
                using (var b = new SolidBrush(T.Primary)) g.FillEllipse(b, ck);
                T.Tick(g, new RectangleF(ck.X + 3, ck.Y + 3, ck.Width - 6, ck.Height - 6), Color.White, 2f);
            }
            else
            {
                using (var p = new Pen(Color.FromArgb(203, 213, 225), 1.5f)) g.DrawEllipse(p, ck.X, ck.Y, ck.Width - 1, ck.Height - 1);
            }

            // 描述
            T.Txt(g, Pkg.Subtitle(Zh), T.FTiny, T.Sub, new Rectangle(16, 64, Width - 30, 40), ContentAlignment.TopLeft, true);

            // 底部大小
            T.Txt(g, SizeLabel(), T.FSmallB, on ? T.Primary : T.Sub, new Rectangle(16, Height - 27, Width - 32, 18), ContentAlignment.MiddleLeft, false);
        }
    }

    // ===================== 分段标签（安装 / 卸载） =====================
    public class TabsBar : Control
    {
        public string[] Items = new string[] { "安装", "卸载" };
        public int SelectedIndex = 0;
        public event Action<int> Changed;
        bool hover;
        int hoverIndex = -1;

        public TabsBar()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
            Size = new Size(196, 34);
        }

        int HitIndex(int x) { return x < Width / 2 ? 0 : 1; }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            int i = HitIndex(e.X);
            if (i != hoverIndex) { hoverIndex = i; hover = true; Invalidate(); }
            base.OnMouseMove(e);
        }
        protected override void OnMouseLeave(EventArgs e) { hover = false; hoverIndex = -1; Invalidate(); base.OnMouseLeave(e); }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (!Enabled) return;
            int i = HitIndex(e.X);
            if (i != SelectedIndex)
            {
                SelectedIndex = i;
                Invalidate();
                if (Changed != null) Changed(i);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            T.FillRound(g, r, Height / 2, Color.FromArgb(224, 233, 247));
            int half = Width / 2;
            for (int i = 0; i < 2 && i < Items.Length; i++)
            {
                var seg = new Rectangle(i == 0 ? 3 : half + 1, 3, half - 4, Height - 7);
                bool on = i == SelectedIndex;
                if (on)
                {
                    T.FillRound(g, seg, seg.Height / 2, Color.White);
                    T.StrokeRound(g, seg, seg.Height / 2, Color.FromArgb(214, 226, 244), 1f);
                }
                Color fg = !Enabled ? T.Muted : (on ? T.Primary : (hover && hoverIndex == i ? T.Ink : T.Sub));
                T.Txt(g, Items[i], on ? T.FSmallB : T.FSmall, fg, seg, ContentAlignment.MiddleCenter, false);
            }
        }
    }

    // ===================== 进度条 =====================
    public class ProgressEx : Control
    {
        int val;
        public int Value
        {
            get { return val; }
            set { int v = Math.Max(0, Math.Min(100, value)); if (v != val) { val = v; Invalidate(); } }
        }
        public ProgressEx()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Height = 10;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var track = new Rectangle(0, 0, Width, Height);
            T.FillRound(g, track, Height / 2, Color.FromArgb(226, 234, 246));
            if (val <= 0) return;
            int w = Math.Max(Height, Width * val / 100);
            var fill = new Rectangle(0, 0, w, Height);
            using (var path = T.Round(fill, Height / 2))
            using (var b = new LinearGradientBrush(new Rectangle(0, 0, Math.Max(2, Width), Height), T.Primary, Color.FromArgb(96, 165, 250), 0f))
                g.FillPath(b, path);
        }
    }

    // ===================== 白色圆角卡片面板 =====================
    public class CardPanel : Panel
    {
        public CardPanel()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, Width - 1, Height - 1);
            using (var path = T.Round(r, 18))
            {
                using (var b = new SolidBrush(Color.White)) g.FillPath(b, path);
                using (var p = new Pen(Color.FromArgb(226, 234, 246))) g.DrawPath(p, path);
            }
        }
    }

    // ===================== 完成页对勾徽标 =====================
    public class DoneBadge : Control
    {
        public bool Ok = true;
        public DoneBadge()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Size = new Size(64, 64);
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var c = new Rectangle(0, 0, Width - 1, Height - 1);
            using (var b = new SolidBrush(Ok ? T.OkSoft : T.DangerSoft)) g.FillEllipse(b, c);
            if (Ok) T.Tick(g, new RectangleF(17, 18, 30, 26), T.Ok, 4f);
            else
            {
                using (var p = new Pen(T.Danger, 3.6f))
                {
                    p.StartCap = LineCap.Round; p.EndCap = LineCap.Round;
                    g.DrawLine(p, 22, 22, 42, 42);
                    g.DrawLine(p, 42, 22, 22, 42);
                }
            }
        }
    }

    // ===================== 确认对话框 =====================
    public class ConfirmDialog : Form
    {
        public ConfirmDialog(bool zh, string title, string message, string okText, string cancelText)
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterParent;
            ClientSize = new Size(408, 214);
            BackColor = Color.White;
            ShowInTaskbar = false;
            DoubleBuffered = true;
            Font = T.FBody;

            var lblT = new Label();
            lblT.Text = title; lblT.Font = T.FH2; lblT.ForeColor = T.Ink; lblT.AutoSize = true; lblT.Location = new Point(26, 24);
            var lblM = new Label();
            lblM.Text = message; lblM.Font = T.FBody; lblM.ForeColor = T.Sub; lblM.Location = new Point(26, 64); lblM.Size = new Size(356, 70);
            var ok = new FlatButton();
            ok.Text = okText; ok.Kind = FlatButton.K.Danger; ok.Font = T.FSmallB; ok.Size = new Size(120, 38); ok.Location = new Point(262, 150);
            ok.Click += delegate { DialogResult = DialogResult.OK; Close(); };
            var cancel = new FlatButton();
            cancel.Text = cancelText; cancel.Kind = FlatButton.K.Secondary; cancel.Font = T.FSmallB; cancel.Size = new Size(100, 38); cancel.Location = new Point(150, 150);
            cancel.Click += delegate { DialogResult = DialogResult.Cancel; Close(); };
            Controls.Add(lblT); Controls.Add(lblM); Controls.Add(cancel); Controls.Add(ok);
            AcceptButton = null;
            CancelButton = null;
            KeyPreview = true;
            KeyDown += delegate(object s, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) { DialogResult = DialogResult.Cancel; Close(); } };
            Load += delegate
            {
                try { Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 28, 28)); } catch (Exception) { }
            };
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (var p = new Pen(Color.FromArgb(222, 230, 242))) e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
        }
        [System.Runtime.InteropServices.DllImport("gdi32.dll")]
        static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
    }
}
