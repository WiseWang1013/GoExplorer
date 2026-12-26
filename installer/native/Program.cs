using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace GoExplorerSetup
{
    static class Program
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool MoveFileEx(string lpExistingFileName, string lpNewFileName, int dwFlags);

        static bool IsInside(string file, string dir)
        {
            try
            {
                string a = Path.GetFullPath(file);
                string b = Path.GetFullPath(dir);
                if (!b.EndsWith("\\")) b += "\\";
                return a.StartsWith(b, StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception) { return false; }
        }

        /// <summary>临时卸载副本运行结束后：延迟删除自身（cmd 延时删除 + 重启后删除兜底）</summary>
        static void ScheduleSelfDelete()
        {
            try
            {
                string self = EmbeddedPayload.SelfExePath();
                string temp = Path.GetTempPath();
                if (!self.StartsWith(temp, StringComparison.OrdinalIgnoreCase)) return;
                try { MoveFileEx(self, null, 4); } catch (Exception) { }
                var psi = new ProcessStartInfo();
                psi.FileName = "cmd.exe";
                psi.Arguments = "/c ping -n 3 127.0.0.1 >nul & del /f /q \"" + self + "\"";
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch (Exception) { }
        }

        /// <summary>清理自更新产生的临时向导副本：当前运行的临时副本登记重启后删除，过期副本直接删除</summary>
        static void CleanupTempInstallers()
        {
            try
            {
                string self = EmbeddedPayload.SelfExePath();
                string temp = Path.GetTempPath();
                if (IsInside(self, temp) && Path.GetFileName(self).StartsWith("GoExplorerSetup-", StringComparison.OrdinalIgnoreCase))
                {
                    try { MoveFileEx(self, null, 4); } catch (Exception) { }
                }
                string dir = Path.Combine(temp, "GoExplorerSetupTemp");
                if (!Directory.Exists(dir)) return;
                string selfFull = "";
                try { selfFull = Path.GetFullPath(self); } catch (Exception) { }
                foreach (var f in Directory.GetFiles(dir, "GoExplorerSetup-*.exe"))
                {
                    try
                    {
                        if (selfFull != "" && string.Equals(Path.GetFullPath(f), selfFull, StringComparison.OrdinalIgnoreCase)) continue;
                        if (DateTime.UtcNow - File.GetLastWriteTimeUtc(f) > TimeSpan.FromHours(12)) File.Delete(f);
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
        }

        [STAThread]
        static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            CleanupTempInstallers();

            // ---- 命令行：/uninstall "<dir>"  |  /install <variant> "<dir>" [source] [--no-shortcuts] ----
            string mode = "";
            string dir = "";
            string variant = "";
            string source = "";
            bool shortcuts = true;
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (string.Equals(a, "/uninstall", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--uninstall", StringComparison.OrdinalIgnoreCase))
                {
                    mode = "uninstall";
                    if (i + 1 < args.Length && !args[i + 1].StartsWith("/") && !args[i + 1].StartsWith("--")) dir = args[++i];
                }
                else if (string.Equals(a, "/install", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--install", StringComparison.OrdinalIgnoreCase))
                {
                    mode = "install";
                    if (i + 1 < args.Length) variant = args[++i];
                    if (i + 1 < args.Length) dir = args[++i];
                    if (i + 1 < args.Length && !args[i + 1].StartsWith("/") && !args[i + 1].StartsWith("--")) source = args[++i];
                }
                else if (string.Equals(a, "--no-shortcuts", StringComparison.OrdinalIgnoreCase)) shortcuts = false;
            }

            if (mode == "uninstall")
            {
                if (dir == "")
                {
                    // 从安装目录直接调用但未带目录时：用自身所在目录
                    string selfDir = Path.GetDirectoryName(EmbeddedPayload.SelfExePath());
                    if (File.Exists(Path.Combine(selfDir, "Go Explorer.exe")) && File.Exists(Path.Combine(selfDir, ".goexplorer-install.json")))
                        dir = selfDir;
                }
                if (dir == "")
                {
                    MessageBox.Show("未指定要卸载的安装目录。\n\n用法：GoExplorerSetup.exe /uninstall \"D:\\Go Explorer\"", "Go Explorer",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return 2;
                }
                try
                {
                    string self = EmbeddedPayload.SelfExePath();
                    // 从安装目录内的 .goexplorer-setup.exe（或 Uninstall cmd）调用时：
                    // 自身文件正被占用无法删除安装目录，先复制到 %TEMP% 再让临时副本执行卸载
                    if (IsInside(self, dir))
                    {
                        string tmp = Path.Combine(Path.GetTempPath(), "GoExplorerUninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
                        File.Copy(self, tmp, true);
                        var psi = new ProcessStartInfo();
                        psi.FileName = tmp;
                        psi.Arguments = "/uninstall \"" + dir + "\"";
                        psi.UseShellExecute = false;
                        Process.Start(psi);
                        return 0;
                    }
                    Installer.RunUninstall(dir);
                    ScheduleSelfDelete();
                    return 0;
                }
                catch (Exception ex)
                {
                    MessageBox.Show("卸载失败：" + ex.Message, "Go Explorer", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
            }

            if (mode == "install")
            {
                if (variant == "" || dir == "")
                {
                    MessageBox.Show("用法：GoExplorerSetup.exe /install <variant> \"<dir>\" [source]", "Go Explorer", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return 2;
                }
                try
                {
                    var offline = EmbeddedPayload.Detect();
                    string exe = Installer.RunInstall(variant, dir, shortcuts, shortcuts, source, (offline != null && offline.Variant == variant) ? offline : null, null, null);
                    Console.WriteLine("OK " + exe);
                    return 0;
                }
                catch (Exception ex)
                {
                    MessageBox.Show("安装失败：" + ex.Message, "Go Explorer", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
            }

            Application.Run(new MainForm());
            // 自更新后运行的是 %TEMP% 下的副本：正常退出时自行清理，避免临时目录堆积
            ScheduleSelfDelete();
            return 0;
        }
    }
}
