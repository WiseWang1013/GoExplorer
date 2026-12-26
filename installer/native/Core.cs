using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

namespace GoExplorerSetup
{
    // ===================== 极简 JSON 解析（仅 manifest / 安装记录） =====================
    public static class MiniJson
    {
        public static object Parse(string s)
        {
            int i = 0;
            return ParseValue(s ?? "", ref i);
        }

        static void SkipWs(string s, ref int i)
        {
            while (i < s.Length && char.IsWhiteSpace(s[i])) i++;
        }

        static object ParseValue(string s, ref int i)
        {
            SkipWs(s, ref i);
            if (i >= s.Length) return null;
            char c = s[i];
            if (c == '{')
            {
                var d = new Dictionary<string, object>();
                i++;
                SkipWs(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; return d; }
                while (i < s.Length)
                {
                    SkipWs(s, ref i);
                    string key = ParseString(s, ref i);
                    SkipWs(s, ref i);
                    if (i < s.Length && s[i] == ':') i++;
                    object val = ParseValue(s, ref i);
                    d[key] = val;
                    SkipWs(s, ref i);
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    if (i < s.Length && s[i] == '}') { i++; break; }
                    break;
                }
                return d;
            }
            if (c == '[')
            {
                var list = new List<object>();
                i++;
                SkipWs(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; return list; }
                while (i < s.Length)
                {
                    list.Add(ParseValue(s, ref i));
                    SkipWs(s, ref i);
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    if (i < s.Length && s[i] == ']') { i++; break; }
                    break;
                }
                return list;
            }
            if (c == '"') return ParseString(s, ref i);
            if (s.Length - i >= 4 && string.CompareOrdinal(s, i, "true", 0, 4) == 0) { i += 4; return true; }
            if (s.Length - i >= 5 && string.CompareOrdinal(s, i, "false", 0, 5) == 0) { i += 5; return false; }
            if (s.Length - i >= 4 && string.CompareOrdinal(s, i, "null", 0, 4) == 0) { i += 4; return null; }
            int start = i;
            while (i < s.Length && (char.IsDigit(s[i]) || s[i] == '-' || s[i] == '+' || s[i] == '.' || s[i] == 'e' || s[i] == 'E')) i++;
            if (i == start) { i++; return null; }
            double num;
            double.TryParse(s.Substring(start, i - start), NumberStyles.Float, CultureInfo.InvariantCulture, out num);
            return num;
        }

        static string ParseString(string s, ref int i)
        {
            var sb = new StringBuilder();
            if (i < s.Length && s[i] == '"') i++;
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') break;
                if (c == '\\' && i < s.Length)
                {
                    char e = s[i++];
                    if (e == 'n') sb.Append('\n');
                    else if (e == 'r') sb.Append('\r');
                    else if (e == 't') sb.Append('\t');
                    else if (e == 'b') sb.Append('\b');
                    else if (e == 'f') sb.Append('\f');
                    else if (e == 'u' && i + 4 <= s.Length)
                    {
                        int code;
                        int.TryParse(s.Substring(i, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code);
                        sb.Append((char)code);
                        i += 4;
                    }
                    else sb.Append(e);
                }
                else sb.Append(c);
            }
            return sb.ToString();
        }

        public static string Quote(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (char c in (s ?? ""))
            {
                if (c == '"') sb.Append("\\\"");
                else if (c == '\\') sb.Append("\\\\");
                else if (c == '\n') sb.Append("\\n");
                else if (c == '\r') sb.Append("\\r");
                else if (c == '\t') sb.Append("\\t");
                else sb.Append(c);
            }
            sb.Append("\"");
            return sb.ToString();
        }

        public static Dictionary<string, object> AsDict(object o) { return o as Dictionary<string, object>; }
        public static string Str(Dictionary<string, object> d, string k)
        {
            if (d == null) return "";
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return "";
            return Convert.ToString(v, CultureInfo.InvariantCulture) ?? "";
        }
    }

    // ===================== 数据模型 =====================
    public class PkgInfo
    {
        public string Id = "";
        public string File = "";
        public long Size;
        public string Sha256 = "";
        public string Platform = "";
        public string Kernel = "";
        public string EngineName = "";
        public string Edition = "";

        public string Title(bool zh)
        {
            if (Edition == "standard") return zh ? "标准版 x64" : "Standard x64";
            if (Edition == "lite") return zh ? "轻量版 x86" : "Lite x86";
            if (Edition == "compat") return zh ? "兼容版 x64" : "Compatible x64";
            return zh ? "标准版" : "Standard";
        }

        public string Subtitle(bool zh)
        {
            if (Edition == "standard") return zh ? "Win10 / 11 · 64 位 · 性能最好" : "Win10 / 11 · 64-bit · Best performance";
            if (Edition == "lite") return zh ? "Win7 ~ 11 · 32 位 · 老电脑也能装" : "Win7 – 11 · 32-bit · For older PCs";
            if (Edition == "compat") return zh ? "Win7 / 8 / 8.1 · 64 位 · 老系统优化" : "Win7 / 8 / 8.1 · 64-bit · Legacy systems";
            return "";
        }

        public string IconText()
        {
            if (Edition == "standard") return "64";
            if (Edition == "lite") return "32";
            return "旧";
        }

        public string LinkTag()
        {
            if (Edition == "standard") return "x64";
            if (Edition == "lite") return "x86";
            if (Edition == "compat") return "Win7 x64";
            return "app";
        }

        public string ShortcutName() { return "Go Explorer (" + LinkTag() + ").lnk"; }

        public string Label(bool zh)
        {
            return Title(zh) + " · " + (zh ? "Chromium 内核" : "Chromium kernel");
        }
    }

    public class ProgressInfo
    {
        public string Phase = "";       // connecting / download / verify / extract
        public long Got;
        public long Total;
        public double Speed;            // bytes/s
        public string Detail = "";
        public int Percent;
        public string Part = "";
        public string Source = "";
        public bool Cached;
    }

    public class DownloadJob
    {
        public volatile bool Canceled;
    }

    public class InstallRecord
    {
        public string Variant = "";
        public string Label = "";
        public string Edition = "";
        public string Version = "";
        public string Dir = "";
        public string ExePath = "";
        public string ShortcutPath = "";
        public string StartMenuShortcut = "";
        public string StartMenuDir = "";
        public string InstalledAt = "";
    }

    // ===================== 应用/清单信息 =====================
    public static class AppInfo
    {
        public const string AppTitle = "Go Explorer";
        public static string Version = "1.0.0-beta.5";
        public static string Tag = "";               // 远端最新版本标签（形如 v1.0.0-beta.5），为空时由 Version 推导
        public static Dictionary<string, PkgInfo> Packages = new Dictionary<string, PkgInfo>();
        public static readonly string[] VariantOrder = { "win-x64-chromium", "win-x86-chromium", "win7x64-chromium" };

        public const long GiteeDirectLimit = 100000000;
        public const long GiteeChunk = 92000000;

        static bool loaded;
        public static void EnsureLoaded()
        {
            if (loaded) return;
            loaded = true;
            try
            {
                using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("manifest.json"))
                {
                    if (s == null) return;
                    using (var r = new StreamReader(s, Encoding.UTF8))
                    {
                        string v;
                        Dictionary<string, PkgInfo> pkgs;
                        if (ManifestParser.Parse(r.ReadToEnd(), out v, out pkgs))
                        {
                            if (v.Length > 0) Version = v;
                            Packages = pkgs;
                        }
                    }
                }
            }
            catch (Exception e) { Console.Error.WriteLine("[manifest] " + e.Message); }
        }

        /// <summary>切换到仓库里的最新版本（安装向导自更新不可用时的回退：直接使用最新清单下载安装包）</summary>
        public static void ApplyRelease(ReleaseInfo rel)
        {
            if (rel == null) return;
            if (rel.Version.Length > 0) Version = rel.Version;
            Tag = rel.Tag ?? "";
            if (rel.Packages != null && rel.Packages.Count > 0) Packages = rel.Packages;
        }

        public static PkgInfo GetPkg(string variant)
        {
            EnsureLoaded();
            PkgInfo p;
            Packages.TryGetValue(variant ?? "", out p);
            return p;
        }

        public static string ReleaseTag() { return Tag != "" ? Tag : "v" + Version; }

        public static string GiteeBase()
        {
            return "https://gitee.com/WiseWang1013/go-explorer/releases/download/" + ReleaseTag();
        }

        public static string GithubBase()
        {
            return "https://github.com/WiseWang1013/GoExplorer/releases/download/" + ReleaseTag();
        }

        public static string FormatPill(string version)
        {
            string s = Regex.Replace(version ?? "", @"-?(alpha|beta|rc|delta)(\.\d+)?", " $1", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"\s+", " ").Trim();
            if (s.Length > 0) s = char.ToUpper(s[0]) + s.Substring(1);
            return s;
        }

        public static string FormatMB(long bytes)
        {
            double mb = bytes / 1048576.0;
            if (mb >= 100) return ((int)Math.Round(mb)) + " MB";
            return mb.ToString("0.#", CultureInfo.InvariantCulture) + " MB";
        }
    }

    // ===================== 清单解析 =====================
    public static class ManifestParser
    {
        public static bool Parse(string json, out string version, out Dictionary<string, PkgInfo> packages)
        {
            version = "";
            packages = new Dictionary<string, PkgInfo>();
            try
            {
                var root = MiniJson.AsDict(MiniJson.Parse(json ?? ""));
                if (root == null) return false;
                version = MiniJson.Str(root, "version");
                object pk;
                if (root.TryGetValue("packages", out pk))
                {
                    var pkgs = MiniJson.AsDict(pk);
                    if (pkgs != null)
                    {
                        foreach (var kv in pkgs)
                        {
                            var d = MiniJson.AsDict(kv.Value);
                            if (d == null) continue;
                            var p = new PkgInfo();
                            p.Id = kv.Key;
                            p.File = MiniJson.Str(d, "file");
                            double sz;
                            if (d.ContainsKey("size") && d["size"] != null) double.TryParse(Convert.ToString(d["size"], CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out sz); else sz = 0;
                            p.Size = (long)sz;
                            p.Sha256 = MiniJson.Str(d, "sha256");
                            p.Platform = MiniJson.Str(d, "platform");
                            p.Kernel = MiniJson.Str(d, "kernel");
                            p.EngineName = MiniJson.Str(d, "engineName");
                            p.Edition = MiniJson.Str(d, "edition");
                            if (p.Edition.Length == 0)
                            {
                                if (kv.Key.Contains("x86")) p.Edition = "lite";
                                else if (kv.Key.StartsWith("win7")) p.Edition = "compat";
                                else p.Edition = "standard";
                            }
                            packages[p.Id] = p;
                        }
                    }
                }
                return version.Length > 0 || packages.Count > 0;
            }
            catch (Exception) { return false; }
        }
    }

    // ===================== 在线安装向导：最新版本检测 =====================
    public class ReleaseInfo
    {
        public string Source = "";       // 提供清单的来源：gitee / github
        public string Tag = "";
        public string Version = "";
        public string GiteeBase = "";
        public string GithubBase = "";
        public Dictionary<string, PkgInfo> Packages = new Dictionary<string, PkgInfo>();
    }

    public static class ReleaseFinder
    {
        const string GT_REPO = "WiseWang1013/go-explorer";
        const string GH_REPO = "WiseWang1013/GoExplorer";
        public const string UserAgent = "GoExplorerSetup/1.2";
        const int TimeoutMs = 12000;

        /// <summary>直连 HTTPS GET 文本（不走系统代理，与下载/自动更新一致）</summary>
        public static string HttpGetText(string url)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Proxy = null;
            req.Timeout = TimeoutMs;
            req.ReadWriteTimeout = TimeoutMs;
            req.AllowAutoRedirect = true;
            req.MaximumAutomaticRedirections = 8;
            req.UserAgent = UserAgent;
            req.KeepAlive = false;
            req.Accept = "*/*";
            using (var resp = (HttpWebResponse)req.GetResponse())
            {
                if ((int)resp.StatusCode != 200) throw new Exception("HTTP " + (int)resp.StatusCode);
                using (var rs = resp.GetResponseStream())
                using (var sr = new StreamReader(rs, Encoding.UTF8))
                    return sr.ReadToEnd();
            }
        }

        static ReleaseInfo Build(string source, string tag, string giteeBase, string githubBase, Action<string> log)
        {
            if (tag == "") return null;
            ReleaseInfo r = null;
            // 清单优先从 Gitee 取（同一版本两端清单一致，Gitee 直连更快），失败再试 GitHub
            string[] bases = new string[] { giteeBase, githubBase };
            foreach (var b in bases)
            {
                try
                {
                    string txt = HttpGetText(b + "/manifest.json");
                    string ver;
                    Dictionary<string, PkgInfo> pkgs;
                    if (!ManifestParser.Parse(txt, out ver, out pkgs) || ver.Length == 0) continue;
                    r = new ReleaseInfo();
                    r.Source = source;
                    r.Tag = tag;
                    r.Version = ver;
                    r.Packages = pkgs;
                    r.GiteeBase = giteeBase;
                    r.GithubBase = githubBase;
                    return r;
                }
                catch (Exception e) { if (log != null) log(source + " manifest 获取失败: " + e.Message); }
            }
            return null;
        }

        static ReleaseInfo TryGitee(Action<string> log)
        {
            string tag = "";
            try
            {
                string txt = HttpGetText("https://gitee.com/api/v5/repos/" + GT_REPO + "/releases/latest");
                tag = MiniJson.Str(MiniJson.AsDict(MiniJson.Parse(txt)), "tag_name");
            }
            catch (Exception e) { if (log != null) log("gitee releases/latest 失败: " + e.Message); return null; }
            if (tag == "") return null;
            return Build("gitee", tag,
                "https://gitee.com/" + GT_REPO + "/releases/download/" + tag,
                "https://github.com/" + GH_REPO + "/releases/download/" + tag, log);
        }

        static ReleaseInfo TryGithub(Action<string> log)
        {
            string tag = "";
            try
            {
                string txt = HttpGetText("https://api.github.com/repos/" + GH_REPO + "/releases?per_page=5");
                var arr = MiniJson.Parse(txt) as List<object>;
                if (arr != null)
                {
                    foreach (var o in arr)
                    {
                        var d = MiniJson.AsDict(o);
                        if (d == null) continue;
                        object dr;
                        if (d.TryGetValue("draft", out dr) && dr is bool && (bool)dr) continue;
                        string t = MiniJson.Str(d, "tag_name");
                        if (t != "") { tag = t; break; }
                    }
                }
            }
            catch (Exception e) { if (log != null) log("github releases 失败: " + e.Message); return null; }
            if (tag == "") return null;
            return Build("github", tag,
                "https://gitee.com/" + GT_REPO + "/releases/download/" + tag,
                "https://github.com/" + GH_REPO + "/releases/download/" + tag, log);
        }

        /// <summary>扫描 Gitee / GitHub 仓库的最新 Release，取版本号最高的清单；全部失败返回 null</summary>
        public static ReleaseInfo FindLatest(Action<string> log)
        {
            // 两个站点并行查询，总耗时取决于较慢的一方，避免串行叠加等待
            ReleaseInfo g = null, h = null;
            var tg = new Thread(delegate() { try { g = TryGitee(log); } catch (Exception) { } });
            var th = new Thread(delegate() { try { h = TryGithub(log); } catch (Exception) { } });
            tg.IsBackground = true;
            th.IsBackground = true;
            tg.Start();
            th.Start();
            tg.Join(25000);
            th.Join(25000);
            var cands = new List<ReleaseInfo>();
            if (g != null) cands.Add(g);
            if (h != null) cands.Add(h);
            if (cands.Count == 0) return null;
            var best = cands[0];
            foreach (var c in cands)
                if (SemverNewer(c.Version, best.Version)) best = c;
            return best;
        }

        static bool ParseVer(string raw, out int[] nums, out string[] pre)
        {
            nums = new int[3];
            pre = new string[0];
            string s = (raw ?? "").Trim();
            Match m = Regex.Match(s, @"^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?");
            if (!m.Success) return false;
            nums[0] = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
            nums[1] = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
            nums[2] = int.Parse(m.Groups[3].Value, CultureInfo.InvariantCulture);
            if (m.Groups[4].Success && m.Groups[4].Value.Length > 0) pre = m.Groups[4].Value.Split('.');
            return true;
        }

        /// <summary>remote 是否比 local 新（支持 1.0.0-beta.2 预发布号，规则与浏览器端自动更新一致）</summary>
        public static bool SemverNewer(string remote, string local)
        {
            int[] a, b;
            string[] ap, bp;
            if (!ParseVer(remote, out a, out ap)) return false;
            if (!ParseVer(local, out b, out bp)) return true;
            for (int i = 0; i < 3; i++) if (a[i] != b[i]) return a[i] > b[i];
            if (ap.Length == 0 && bp.Length > 0) return true;
            if (ap.Length > 0 && bp.Length == 0) return false;
            int n = Math.Max(ap.Length, bp.Length);
            for (int i = 0; i < n; i++)
            {
                if (i >= ap.Length) return false;
                if (i >= bp.Length) return true;
                string x = ap[i], y = bp[i];
                bool nx = Regex.IsMatch(x, @"^\d+$"), ny = Regex.IsMatch(y, @"^\d+$");
                if (nx && ny)
                {
                    int ix = int.Parse(x, CultureInfo.InvariantCulture), iy = int.Parse(y, CultureInfo.InvariantCulture);
                    if (ix != iy) return ix > iy;
                }
                else if (x != y) return string.CompareOrdinal(x, y) > 0;
            }
            return false;
        }
    }

    // ===================== 在线安装向导：自更新（下载新版联网版向导） =====================
    public static class SetupUpdater
    {
        public static string SetupFileName(string version) { return "GoExplorer-Setup-" + version + ".exe"; }

        static void DownloadOne(string url, string dest, DownloadJob job, Action<long, long> onProgress)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Proxy = null;
            req.Timeout = 15000;
            req.ReadWriteTimeout = 15000;
            req.AllowAutoRedirect = true;
            req.MaximumAutomaticRedirections = 10;
            req.UserAgent = ReleaseFinder.UserAgent;
            req.KeepAlive = false;
            req.Accept = "*/*";
            using (var resp = (HttpWebResponse)req.GetResponse())
            {
                if ((int)resp.StatusCode != 200) throw new Exception("HTTP " + (int)resp.StatusCode);
                long total = resp.ContentLength;
                using (var rs = resp.GetResponseStream())
                using (var fs = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    byte[] buf = new byte[65536];
                    long got = 0;
                    int read;
                    while ((read = rs.Read(buf, 0, buf.Length)) > 0)
                    {
                        if (job != null && job.Canceled) throw new OperationCanceledException();
                        fs.Write(buf, 0, read);
                        got += read;
                        if (onProgress != null) onProgress(got, total);
                    }
                }
            }
        }

        /// <summary>按源顺序下载新版联网安装向导到 dest，校验为有效 PE 且不是内嵌离线包的版本</summary>
        public static void DownloadSetup(ReleaseInfo rel, string dest, DownloadJob job, Action<long, long> onProgress)
        {
            var bases = new List<string>();
            if (!string.IsNullOrEmpty(rel.GiteeBase)) bases.Add(rel.GiteeBase.TrimEnd('/'));
            if (!string.IsNullOrEmpty(rel.GithubBase) && !bases.Contains(rel.GithubBase.TrimEnd('/'))) bases.Add(rel.GithubBase.TrimEnd('/'));
            string extra = (Environment.GetEnvironmentVariable("GOEXPLORER_PKG_BASE") ?? "").Trim().TrimEnd('/');
            if (extra.Length > 0 && !bases.Contains(extra)) bases.Add(extra);
            string name = SetupFileName(rel.Version);
            string lastErr = "";
            foreach (var b in bases)
            {
                if (job != null && job.Canceled) throw new OperationCanceledException();
                string part = dest + ".part";
                try
                {
                    try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
                    DownloadOne(b + "/" + Uri.EscapeDataString(name), part, job, onProgress);
                    long len = new FileInfo(part).Length;
                    if (len < 100000) throw new Exception("安装向导文件过小");
                    if (len > 40L * 1024 * 1024) throw new Exception("不是联网版安装向导");
                    byte[] head = new byte[2];
                    using (var fs = File.OpenRead(part)) fs.Read(head, 0, 2);
                    if (head[0] != (byte)'M' || head[1] != (byte)'Z') throw new Exception("安装向导文件无效");
                    byte[] tail = new byte[8];
                    using (var fs = File.OpenRead(part)) { fs.Seek(-8, SeekOrigin.End); fs.Read(tail, 0, 8); }
                    if (Encoding.ASCII.GetString(tail) == "GOEXOFF1") throw new Exception("不是联网版安装向导");
                    if (File.Exists(dest)) File.Delete(dest);
                    File.Move(part, dest);
                    return;
                }
                catch (OperationCanceledException)
                {
                    try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
                    throw;
                }
                catch (Exception ex)
                {
                    lastErr = ex.Message;
                    try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
                    if (job != null && job.Canceled) throw new OperationCanceledException();
                }
            }
            throw new Exception(string.IsNullOrEmpty(lastErr) ? "没有可用的下载源" : lastErr);
        }
    }

    // ===================== 离线安装包内嵌数据 =====================
    public class EmbeddedPayload
    {
        public string Variant = "";
        public long ZipOffset;
        public long ZipLength;
        static readonly byte[] Magic = Encoding.ASCII.GetBytes("GOEXOFF1");
        public const int FooterSize = 80; // 64 字节 variant + 8 字节长度 + 8 字节 magic

        public static string SelfExePath()
        {
            try { return Assembly.GetExecutingAssembly().Location; } catch (Exception) { }
            return Process.GetCurrentProcess().MainModule.FileName;
        }

        public static EmbeddedPayload Detect()
        {
            try
            {
                string exe = SelfExePath();
                using (var fs = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    if (fs.Length < FooterSize + 1024) return null;
                    fs.Seek(-FooterSize, SeekOrigin.End);
                    byte[] buf = new byte[FooterSize];
                    int n = fs.Read(buf, 0, FooterSize);
                    if (n != FooterSize) return null;
                    for (int i = 0; i < 8; i++) if (buf[72 + i] != Magic[i]) return null;
                    long len = BitConverter.ToInt64(buf, 64);
                    if (len <= 0 || len + FooterSize > fs.Length) return null;
                    string variant = Encoding.ASCII.GetString(buf, 0, 64).TrimEnd('\0');
                    var p = new EmbeddedPayload();
                    p.Variant = variant;
                    p.ZipLength = len;
                    p.ZipOffset = fs.Length - FooterSize - len;
                    return p;
                }
            }
            catch (Exception) { return null; }
        }

        public void ExtractTo(string destZip, Action<long, long> onProgress)
        {
            string exe = SelfExePath();
            using (var src = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var dst = new FileStream(destZip, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                src.Seek(ZipOffset, SeekOrigin.Begin);
                byte[] buf = new byte[262144];
                long left = ZipLength, done = 0;
                while (left > 0)
                {
                    int want = (int)Math.Min(buf.Length, left);
                    int n = src.Read(buf, 0, want);
                    if (n <= 0) break;
                    dst.Write(buf, 0, n);
                    left -= n; done += n;
                    if (onProgress != null) onProgress(done, ZipLength);
                }
                if (left != 0) throw new Exception("离线安装包数据不完整，请重新下载");
            }
        }
    }

    // ===================== 安装/卸载核心逻辑 =====================
    public static class Installer
    {
        static Installer()
        {
            // Gitee / GitHub 需要 TLS 1.2；在 .NET 4.0（XP）上该枚举值不存在，忽略异常保持默认
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768;
            }
            catch (Exception)
            {
                try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; } catch (Exception) { }
            }
            try { ServicePointManager.DefaultConnectionLimit = 8; } catch (Exception) { }
        }

        public static string DefaultInstallRoot()
        {
            try
            {
                string[] drives = { "D", "E", "F", "G" };
                foreach (var d in drives)
                {
                    if (Directory.Exists(d + ":\\")) return d + ":\\Go Explorer";
                }
            }
            catch (Exception) { }
            try
            {
                string la = Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if (!string.IsNullOrEmpty(la)) return Path.Combine(Path.Combine(la, "Programs"), "Go Explorer");
                string ad = Environment.GetEnvironmentVariable("APPDATA");
                if (!string.IsNullOrEmpty(ad)) return Path.Combine(ad, "Go Explorer");
            }
            catch (Exception) { }
            return @"C:\Go Explorer";
        }

        public static string HistoryFile()
        {
            // 安装记录不再写入 AppData：统一放到 ProgramData\Go Explorer 下
            string pd = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
            string baseDir = !string.IsNullOrEmpty(pd) ? Path.Combine(pd, "Go Explorer") : DefaultInstallRoot();
            return Path.Combine(baseDir, "installed-dirs.txt");
        }

        static void RememberInstall(string dir)
        {
            try
            {
                string f = HistoryFile();
                Directory.CreateDirectory(Path.GetDirectoryName(f));
                var list = new List<string>();
                if (File.Exists(f))
                {
                    foreach (var l in File.ReadAllLines(f)) if (l.Trim().Length > 0) list.Add(l.Trim());
                }
                if (!ContainsPath(list, dir)) list.Add(dir);
                File.WriteAllLines(f, list.ToArray(), Encoding.UTF8);
            }
            catch (Exception) { }
        }

        static void ForgetInstall(string dir)
        {
            try
            {
                string f = HistoryFile();
                if (!File.Exists(f)) return;
                var list = new List<string>();
                foreach (var l in File.ReadAllLines(f))
                {
                    string t = l.Trim();
                    if (t.Length > 0 && !SamePath(t, dir)) list.Add(t);
                }
                File.WriteAllLines(f, list.ToArray(), Encoding.UTF8);
            }
            catch (Exception) { }
        }

        static bool ContainsPath(List<string> list, string dir)
        {
            foreach (var x in list) if (SamePath(x, dir)) return true;
            return false;
        }

        public static bool SamePath(string a, string b)
        {
            try { return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); }
            catch (Exception) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
        }

        static string RegKey(string variant)
        {
            return @"Software\Microsoft\Windows\CurrentVersion\Uninstall\GoExplorer-" + variant;
        }

        static string NormalizeDir(string dir)
        {
            string d = (dir ?? "").Trim().Trim('"').TrimEnd('\\', '/');
            if (d.Length == 0) throw new Exception("请选择安装位置");
            if (d.EndsWith(":.")) d = d.Substring(0, d.Length - 1); // 处理 "D:\." 这种传入
            return Path.GetFullPath(d);
        }

        static string CacheDirFor(string installDir)
        {
            string trimmed = installDir.TrimEnd('\\');
            string parent = Path.GetDirectoryName(trimmed);
            if (string.IsNullOrEmpty(parent)) parent = Path.GetTempPath();
            return Path.Combine(parent, ".goexplorer-cache");
        }

        static byte[] ReadResource(string name)
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (s == null) return null;
                using (var ms = new MemoryStream())
                {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = s.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n);
                    return ms.ToArray();
                }
            }
        }

        static string EnsureSevenZip(string cacheDir)
        {
            string z = Path.Combine(cacheDir, "7za.exe");
            byte[] data = ReadResource("7za.exe");
            if (data == null) throw new Exception("安装向导缺少解压组件");
            if (!File.Exists(z) || new FileInfo(z).Length != data.Length) File.WriteAllBytes(z, data);
            return z;
        }

        public static string Sha256File(string path)
        {
            using (var sha = SHA256.Create())
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                byte[] hash = sha.ComputeHash(fs);
                var sb = new StringBuilder(64);
                foreach (var b in hash) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        static string PartName(string file, int index, int count)
        {
            if (count <= 1) return file;
            return file + ".part" + (index + 1).ToString("00");
        }

        static int GiteePartCount(PkgInfo pkg, string baseUrl)
        {
            if (baseUrl.IndexOf("gitee.com", StringComparison.OrdinalIgnoreCase) < 0) return 1;
            if (pkg.Size <= AppInfo.GiteeDirectLimit) return 1;
            return (int)Math.Ceiling((double)pkg.Size / AppInfo.GiteeChunk);
        }

        /// <summary>从单个下载源下载完整包（Gitee 大包自动分卷拼接）到 partPath</summary>
        static void DownloadFromBase(string baseUrl, PkgInfo pkg, string partPath, DownloadJob job, Action<ProgressInfo> cb)
        {
            baseUrl = baseUrl.TrimEnd('/');
            int n = GiteePartCount(pkg, baseUrl);
            long totalExpected = pkg.Size;
            long written = 0;
            long t0 = DateTime.UtcNow.Ticks;
            string lastReport = "";
            using (var fs = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                for (int i = 0; i < n; i++)
                {
                    if (job != null && job.Canceled) throw new OperationCanceledException();
                    string name = PartName(pkg.File, i, n);
                    string url = baseUrl + "/" + Uri.EscapeDataString(name);
                    if (cb != null) cb(new ProgressInfo() { Phase = "connecting", Source = baseUrl, Got = written, Total = totalExpected, Part = n > 1 ? (i + 1) + "/" + n : "" });
                    var req = (HttpWebRequest)WebRequest.Create(url);
                    req.Proxy = null;
                    req.Timeout = 15000;
                    req.ReadWriteTimeout = 15000;
                    req.AllowAutoRedirect = true;
                    req.MaximumAutomaticRedirections = 8;
                    req.UserAgent = "GoExplorerSetup/1.1";
                    req.KeepAlive = false;
                    req.Accept = "*/*";
                    long partGot = 0;
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    {
                        if ((int)resp.StatusCode != 200) throw new Exception("HTTP " + (int)resp.StatusCode);
                        using (var rs = resp.GetResponseStream())
                        {
                            byte[] buf = new byte[65536];
                            int read;
                            long winStart = DateTime.UtcNow.Ticks;
                            long winBytes = 0;
                            while ((read = rs.Read(buf, 0, buf.Length)) > 0)
                            {
                                if (job != null && job.Canceled) throw new OperationCanceledException();
                                fs.Write(buf, 0, read);
                                written += read; partGot += read; winBytes += read;
                                long now = DateTime.UtcNow.Ticks;
                                double winSec = (now - winStart) / (double)TimeSpan.TicksPerSecond;
                                // 龟速保护：15 秒窗口平均速度 < 12KB/s 且已经下载了一段时间 → 立刻切源
                                if (winSec >= 15.0 && (winBytes / winSec) < 12288.0 && written < totalExpected)
                                {
                                    throw new Exception("下载速度过慢，切换下载源");
                                }
                                string key = (written / (256 * 1024)).ToString() + "/" + (DateTime.UtcNow.Ticks / (150 * TimeSpan.TicksPerMillisecond));
                                if (cb != null && key != lastReport)
                                {
                                    lastReport = key;
                                    double sec = Math.Max(0.05, (now - t0) / (double)TimeSpan.TicksPerSecond);
                                    cb(new ProgressInfo()
                                    {
                                        Phase = "download",
                                        Got = written,
                                        Total = totalExpected > 0 ? totalExpected : written,
                                        Speed = written / sec,
                                        Part = n > 1 ? (i + 1) + "/" + n : "",
                                        Source = baseUrl,
                                        Percent = totalExpected > 0 ? (int)Math.Min(100, written * 100 / totalExpected) : 0
                                    });
                                }
                            }
                        }
                    }
                    if (n > 1)
                    {
                        long expect = Math.Min(AppInfo.GiteeChunk, pkg.Size - (long)i * AppInfo.GiteeChunk);
                        if (partGot != expect) throw new Exception("分片 " + (i + 1) + "/" + n + " 大小不符");
                    }
                    if (job != null && job.Canceled) throw new OperationCanceledException();
                }
            }
            if (pkg.Size > 0 && written != pkg.Size) throw new Exception("文件大小不符（" + written + "/" + pkg.Size + "）");
        }

        static void ExtractZip(string zipPath, string installDir, string cacheDir, DownloadJob job, Action<ProgressInfo> cb)
        {
            string z7 = EnsureSevenZip(cacheDir);
            var psi = new ProcessStartInfo();
            psi.FileName = z7;
            psi.Arguments = "x -y -bsp1 -o\"" + installDir + "\" \"" + zipPath + "\"";
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.WorkingDirectory = installDir;
            var sb = new StringBuilder();
            using (var p = new Process())
            {
                p.StartInfo = psi;
                p.Start();
                var reader = p.StandardOutput;
                char[] buf = new char[512];
                int n;
                string tail = "";
                while ((n = reader.Read(buf, 0, buf.Length)) > 0)
                {
                    if (job != null && job.Canceled) { try { p.Kill(); } catch (Exception) { } throw new OperationCanceledException(); }
                    string text = new string(buf, 0, n);
                    sb.Append(text);
                    if (sb.Length > 6000) sb.Remove(0, sb.Length - 3000);
                    tail += text;
                    MatchCollection ms = Regex.Matches(tail, @"(\d{1,3})%");
                    if (ms.Count > 0)
                    {
                        int pct;
                        int.TryParse(ms[ms.Count - 1].Groups[1].Value, out pct);
                        if (cb != null) cb(new ProgressInfo() { Phase = "extract", Percent = Math.Min(100, pct) });
                        tail = "";
                    }
                    else if (tail.Length > 200) tail = tail.Substring(tail.Length - 50);
                }
                // 读掉 stderr 防止阻塞
                try { p.StandardError.ReadToEnd(); } catch (Exception) { }
                p.WaitForExit();
                if (p.ExitCode != 0) throw new Exception("解压失败（7za code " + p.ExitCode + "）");
            }
        }

        static void CreateShortcut(string lnkPath, string target, string workDir, string icon, string desc)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(lnkPath));
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                object shell = Activator.CreateInstance(shellType);
                object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = sc.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { target });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workDir });
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { icon + ",0" });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
            }
            catch (Exception) { /* 快捷方式失败不影响安装 */ }
        }

        static string DesktopDir()
        {
            return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        }

        static string ProgramsDir()
        {
            string ad = Environment.GetEnvironmentVariable("APPDATA");
            if (!string.IsNullOrEmpty(ad)) return Path.Combine(ad, @"Microsoft\Windows\Start Menu\Programs");
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs));
        }

        static string WriteInstallRecord(InstallRecord r)
        {
            var sb = new StringBuilder();
            sb.Append("{\n");
            sb.Append("  \"variant\": ").Append(MiniJson.Quote(r.Variant)).Append(",\n");
            sb.Append("  \"label\": ").Append(MiniJson.Quote(r.Label)).Append(",\n");
            sb.Append("  \"edition\": ").Append(MiniJson.Quote(r.Edition)).Append(",\n");
            sb.Append("  \"version\": ").Append(MiniJson.Quote(r.Version)).Append(",\n");
            sb.Append("  \"dir\": ").Append(MiniJson.Quote(r.Dir)).Append(",\n");
            sb.Append("  \"exePath\": ").Append(MiniJson.Quote(r.ExePath)).Append(",\n");
            sb.Append("  \"shortcutPath\": ").Append(MiniJson.Quote(r.ShortcutPath)).Append(",\n");
            sb.Append("  \"startMenuShortcut\": ").Append(MiniJson.Quote(r.StartMenuShortcut)).Append(",\n");
            sb.Append("  \"startMenuDir\": ").Append(MiniJson.Quote(r.StartMenuDir)).Append(",\n");
            sb.Append("  \"installedAt\": ").Append(MiniJson.Quote(r.InstalledAt)).Append("\n");
            sb.Append("}\n");
            return sb.ToString();
        }

        static void WriteUninstaller(InstallRecord rec)
        {
            // 复制一份安装向导到安装目录（隐藏名），卸载脚本 / 注册表都调用它
            try
            {
                string self = EmbeddedPayload.SelfExePath();
                string copy = Path.Combine(rec.Dir, ".goexplorer-setup.exe");
                // 离线版安装包尾部内嵌了完整 zip：复制时只保留向导本体（前 ZipOffset 字节），避免把 100~160MB 安装包再复制进安装目录
                EmbeddedPayload emb = EmbeddedPayload.Detect();
                long total = new FileInfo(self).Length;
                long keep = (emb != null && emb.ZipOffset > 1024 && emb.ZipOffset <= total) ? emb.ZipOffset : total;
                using (var fin = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (var fout = new FileStream(copy, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    byte[] buf = new byte[262144];
                    long left = keep;
                    while (left > 0)
                    {
                        int n = fin.Read(buf, 0, (int)Math.Min(buf.Length, left));
                        if (n <= 0) break;
                        fout.Write(buf, 0, n);
                        left -= n;
                    }
                }
                File.SetAttributes(copy, FileAttributes.Hidden);
            }
            catch (Exception) { }
            string cmd = "@echo off\r\n" +
                "start \"\" \"%~dp0.goexplorer-setup.exe\" /uninstall \"%~dp0.\"\r\n";
            try { File.WriteAllText(Path.Combine(rec.Dir, "Uninstall Go Explorer.cmd"), cmd, Encoding.Default); } catch (Exception) { }
        }

        static void RegisterUninstall(InstallRecord rec)
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RegKey(rec.Variant)))
                {
                    if (k == null) return;
                    string ver = rec.Version;
                    k.SetValue("DisplayName", "Go Explorer (" + rec.Label + ")");
                    k.SetValue("DisplayVersion", ver);
                    k.SetValue("Publisher", "Go Explorer");
                    k.SetValue("InstallLocation", rec.Dir);
                    k.SetValue("DisplayIcon", rec.ExePath);
                    k.SetValue("UninstallString", "\"" + Path.Combine(rec.Dir, ".goexplorer-setup.exe") + "\" /uninstall \"" + rec.Dir + "\"");
                    k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            catch (Exception) { }
        }

        public static List<string> BuildBases(string source)
        {
            var bases = new List<string>();
            string custom = (source ?? "").Trim();
            if (custom.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || custom.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                bases.Add(custom.TrimEnd('/'));
            string env = (Environment.GetEnvironmentVariable("GOEXPLORER_PKG_BASE") ?? "").Trim();
            if (env.Length > 0 && !ContainsBase(bases, env)) bases.Add(env.TrimEnd('/'));
            bool wantGitee = string.IsNullOrEmpty(custom) || custom == "auto" || custom == "gitee";
            bool wantGithub = string.IsNullOrEmpty(custom) || custom == "auto" || custom == "github";
            if (custom.StartsWith("http", StringComparison.OrdinalIgnoreCase)) { wantGitee = false; wantGithub = false; }
            if (wantGitee && !ContainsBase(bases, AppInfo.GiteeBase())) bases.Add(AppInfo.GiteeBase());
            if (wantGithub && !ContainsBase(bases, AppInfo.GithubBase())) bases.Add(AppInfo.GithubBase());
            return bases;
        }

        static bool ContainsBase(List<string> list, string b)
        {
            foreach (var x in list) if (string.Equals(x.TrimEnd('/'), b.TrimEnd('/'), StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        /// <summary>
        /// 执行完整安装：得到 zip（内嵌离线 / 本地缓存 / 在线下载）→ 校验 SHA-256 → 解压 → 快捷方式 → 安装记录。
        /// 返回 exePath。
        /// </summary>
        public static string RunInstall(string variant, string dir, bool desktopShortcut, bool startMenuShortcut, string source,
            EmbeddedPayload offline, DownloadJob job, Action<ProgressInfo> cb)
        {
            AppInfo.EnsureLoaded();
            PkgInfo pkg = AppInfo.GetPkg(variant);
            if (pkg == null) throw new Exception("未知的版本：" + variant);
            if (string.IsNullOrEmpty(pkg.File)) throw new Exception("清单缺少安装包信息");
            string installDir = NormalizeDir(dir);
            string cacheDir = CacheDirFor(installDir);
            Directory.CreateDirectory(cacheDir);
            Directory.CreateDirectory(installDir);
            string zipPath = Path.Combine(cacheDir, pkg.File);
            bool ready = false;

            // 1) 离线安装包：直接从自身取出内置 zip
            if (offline != null && offline.Variant == variant)
            {
                string part = zipPath + ".part";
                try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
                if (cb != null) cb(new ProgressInfo() { Phase = "download", Got = 0, Total = pkg.Size, Percent = 0, Detail = "offline" });
                long totalLen = offline.ZipLength;
                offline.ExtractTo(part, delegate(long got, long len)
                {
                    if (job != null && job.Canceled) throw new OperationCanceledException();
                    if (cb != null) cb(new ProgressInfo() { Phase = "download", Got = got, Total = totalLen, Percent = totalLen > 0 ? (int)(got * 100 / totalLen) : 100, Detail = "offline", Cached = true });
                });
                if (File.Exists(zipPath)) File.Delete(zipPath);
                File.Move(part, zipPath);
                ready = true;
            }

            // 2) 本地缓存校验（上次下载残留且校验通过）
            if (!ready && File.Exists(zipPath) && pkg.Size > 0 && new FileInfo(zipPath).Length == pkg.Size)
            {
                try
                {
                    if (cb != null) cb(new ProgressInfo() { Phase = "verify", Percent = 100, Detail = "cache" });
                    if (string.Equals(Sha256File(zipPath), pkg.Sha256, StringComparison.OrdinalIgnoreCase))
                    {
                        ready = true;
                        if (cb != null) cb(new ProgressInfo() { Phase = "download", Got = pkg.Size, Total = pkg.Size, Percent = 100, Cached = true });
                    }
                }
                catch (Exception) { }
            }

            // 3) 在线下载：按下载源顺序逐个尝试
            if (!ready)
            {
                List<string> bases = BuildBases(source);
                string lastErr = "";
                foreach (var b in bases)
                {
                    if (job != null && job.Canceled) throw new OperationCanceledException();
                    string part = zipPath + ".part";
                    try
                    {
                        try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
                        DownloadFromBase(b, pkg, part, job, cb);
                        if (cb != null) cb(new ProgressInfo() { Phase = "verify", Percent = 0, Source = b });
                        string hash = Sha256File(part);
                        if (!string.IsNullOrEmpty(pkg.Sha256) && !string.Equals(hash, pkg.Sha256, StringComparison.OrdinalIgnoreCase))
                            throw new Exception("文件校验失败（SHA-256 不匹配）");
                        if (File.Exists(zipPath)) File.Delete(zipPath);
                        File.Move(part, zipPath);
                        if (cb != null) cb(new ProgressInfo() { Phase = "verify", Percent = 100, Source = b });
                        ready = true;
                        lastErr = "";
                        break;
                    }
                    catch (OperationCanceledException) { throw; }
                    catch (Exception ex)
                    {
                        lastErr = ex.Message;
                        try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
                        if (job != null && job.Canceled) throw new OperationCanceledException();
                        // 校验失败说明所有源都不可信或源数据有问题，直接报错；其余错误换下一个源
                        if (ex.Message.StartsWith("文件校验失败")) throw;
                    }
                }
                if (!ready) throw new Exception(string.IsNullOrEmpty(lastErr) ? "没有可用的下载源" : lastErr);
            }

            // 4) 解压
            if (cb != null) cb(new ProgressInfo() { Phase = "extract", Percent = 0 });
            ExtractZip(zipPath, installDir, cacheDir, job, cb);
            string exePath = Path.Combine(installDir, "Go Explorer.exe");
            if (!File.Exists(exePath)) throw new Exception("安装包内容不完整：未找到 Go Explorer.exe");

            // 5) 快捷方式
            string linkName = pkg.ShortcutName();
            string linkOptsDesc = "Go Explorer (" + pkg.Title(false) + ")";
            string shortcutPath = "";
            if (desktopShortcut)
            {
                try
                {
                    shortcutPath = Path.Combine(DesktopDir(), linkName);
                    CreateShortcut(shortcutPath, exePath, installDir, exePath, linkOptsDesc);
                }
                catch (Exception) { shortcutPath = ""; }
            }
            string smDir = "";
            string smShortcut = "";
            if (startMenuShortcut)
            {
                try
                {
                    smDir = Path.Combine(ProgramsDir(), "Go Explorer");
                    Directory.CreateDirectory(smDir);
                    smShortcut = Path.Combine(smDir, linkName);
                    CreateShortcut(smShortcut, exePath, installDir, exePath, linkOptsDesc);
                }
                catch (Exception) { smDir = ""; smShortcut = ""; }
            }

            // 6) 清理下载缓存
            try { if (File.Exists(zipPath)) File.Delete(zipPath); } catch (Exception) { }
            try { string z7 = Path.Combine(cacheDir, "7za.exe"); if (File.Exists(z7)) File.Delete(z7); } catch (Exception) { }
            try
            {
                if (Directory.Exists(cacheDir) && Directory.GetFileSystemEntries(cacheDir).Length == 0) Directory.Delete(cacheDir);
            }
            catch (Exception) { }

            // 7) 安装记录 + 卸载入口 + 注册表
            var rec = new InstallRecord();
            rec.Variant = pkg.Id;
            rec.Label = pkg.Label(false);
            rec.Edition = pkg.Edition;
            rec.Version = AppInfo.Version;
            rec.Dir = installDir;
            rec.ExePath = exePath;
            rec.ShortcutPath = shortcutPath;
            rec.StartMenuShortcut = smShortcut;
            rec.StartMenuDir = smDir;
            rec.InstalledAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
            try { File.WriteAllText(Path.Combine(installDir, ".goexplorer-install.json"), WriteInstallRecord(rec), new UTF8Encoding(false)); } catch (Exception) { }
            WriteUninstaller(rec);
            RegisterUninstall(rec);
            RememberInstall(installDir);

            if (cb != null) cb(new ProgressInfo() { Phase = "done", Percent = 100 });
            return exePath;
        }

        // ---------- 卸载 ----------
        public static InstallRecord ReadRecord(string dir)
        {
            try
            {
                string f = Path.Combine(dir, ".goexplorer-install.json");
                if (!File.Exists(f)) return null;
                var d = MiniJson.AsDict(MiniJson.Parse(File.ReadAllText(f, Encoding.UTF8)));
                if (d == null) return null;
                var r = new InstallRecord();
                r.Variant = MiniJson.Str(d, "variant");
                r.Label = MiniJson.Str(d, "label");
                r.Edition = MiniJson.Str(d, "edition");
                r.Version = MiniJson.Str(d, "version");
                r.Dir = MiniJson.Str(d, "dir");
                r.ExePath = MiniJson.Str(d, "exePath");
                r.ShortcutPath = MiniJson.Str(d, "shortcutPath");
                r.StartMenuShortcut = MiniJson.Str(d, "startMenuShortcut");
                r.StartMenuDir = MiniJson.Str(d, "startMenuDir");
                r.InstalledAt = MiniJson.Str(d, "installedAt");
                return r;
            }
            catch (Exception) { return null; }
        }

        /// <summary>目录是否为 Go Explorer 安装目录：有主程序，并且有安装记录或 resources 下的应用包（兼容自更新覆盖 / 手动解压后缺少记录文件的安装）</summary>
        public static bool LooksInstalled(string dir)
        {
            try
            {
                if (string.IsNullOrEmpty(dir)) return false;
                if (!File.Exists(Path.Combine(dir, "Go Explorer.exe"))) return false;
                if (File.Exists(Path.Combine(dir, ".goexplorer-install.json"))) return true;
                return File.Exists(Path.Combine(dir, "resources", "app.asar")) || File.Exists(Path.Combine(dir, "resources", "variant.json"));
            }
            catch (Exception) { return false; }
        }

        /// <summary>读取快捷方式 (.lnk) 指向的目标路径，失败返回空串</summary>
        static string ResolveShortcutTarget(string lnk)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return "";
                object shell = Activator.CreateInstance(shellType);
                object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnk });
                if (sc == null) return "";
                object tp = sc.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, sc, null);
                return Convert.ToString(tp ?? "");
            }
            catch (Exception) { return ""; }
        }

        /// <summary>删除桌面 / 开始菜单中指向 target 目录的 Go Explorer 快捷方式（没有安装记录时兜底）</summary>
        static void DeleteShortcutsTo(string target)
        {
            try
            {
                var lnkDirs = new List<string>();
                var smDirs = new List<string>();
                string desktop = DesktopDir();
                if (!string.IsNullOrEmpty(desktop)) lnkDirs.Add(desktop);
                string pd = ProgramsDir();
                if (!string.IsNullOrEmpty(pd))
                {
                    string d1 = Path.Combine(pd, "Go Explorer");
                    if (Directory.Exists(d1)) { lnkDirs.Add(d1); smDirs.Add(d1); }
                }
                string cp = Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms);
                if (!string.IsNullOrEmpty(cp))
                {
                    string d2 = Path.Combine(cp, "Go Explorer");
                    if (Directory.Exists(d2)) { lnkDirs.Add(d2); smDirs.Add(d2); }
                }
                foreach (var dir in lnkDirs)
                {
                    if (!Directory.Exists(dir)) continue;
                    foreach (var lnk in Directory.GetFiles(dir, "*.lnk"))
                    {
                        try
                        {
                            string t = ResolveShortcutTarget(lnk);
                            if (t == "") continue;
                            if (!SamePath(Path.GetDirectoryName(t) ?? "", target)) continue;
                            File.Delete(lnk);
                        }
                        catch (Exception) { }
                    }
                }
                // 开始菜单里的 Go Explorer 文件夹清空后删除
                foreach (var smGo in smDirs)
                {
                    try
                    {
                        if (Directory.Exists(smGo) && Directory.GetFileSystemEntries(smGo).Length == 0) Directory.Delete(smGo);
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
        }

        /// <summary>由安装目录得到安装记录：优先读 .goexplorer-install.json，缺失时从 resources/variant.json 还原版本与变体</summary>
        public static InstallRecord RecordFromDir(string dir)
        {
            InstallRecord r = ReadRecord(dir);
            if (r == null)
            {
                r = new InstallRecord();
                r.Dir = dir;
                r.ExePath = Path.Combine(dir, "Go Explorer.exe");
                try
                {
                    string vf = Path.Combine(dir, "resources", "variant.json");
                    if (File.Exists(vf))
                    {
                        var d = MiniJson.AsDict(MiniJson.Parse(File.ReadAllText(vf, Encoding.UTF8)));
                        if (d != null)
                        {
                            string platform = MiniJson.Str(d, "platform");
                            string kernel = MiniJson.Str(d, "kernel");
                            if (kernel == "") kernel = "chromium";
                            if (platform != "") r.Variant = platform + "-" + kernel;
                            r.Edition = MiniJson.Str(d, "edition");
                            r.Version = MiniJson.Str(d, "version");
                        }
                    }
                }
                catch (Exception) { }
            }
            if (string.IsNullOrEmpty(r.Dir)) r.Dir = dir;
            if (string.IsNullOrEmpty(r.ExePath)) r.ExePath = Path.Combine(dir, "Go Explorer.exe");
            return r;
        }

        public static List<InstallRecord> ScanInstalled()
        {
            var dirs = new List<string>();
            var seen = new List<string>();
            Action<string> add = delegate(string d)
            {
                if (string.IsNullOrEmpty(d)) return;
                string full;
                try { full = Path.GetFullPath(d.Trim().Trim('"')); } catch (Exception) { return; }
                full = full.TrimEnd('\\', '/');
                if (full.Length < 3) return;
                if (ContainsPath(seen, full)) return;
                if (!LooksInstalled(full)) return;
                seen.Add(full);
                dirs.Add(full);
            };
            // 默认根目录 + 一级 / 二级子目录
            try
            {
                string root = DefaultInstallRoot();
                if (Directory.Exists(root))
                {
                    add(root);
                    foreach (var sub in Directory.GetDirectories(root))
                    {
                        if (Path.GetFileName(sub).StartsWith(".")) continue;
                        add(sub);
                        try { foreach (var sub2 in Directory.GetDirectories(sub)) add(sub2); } catch (Exception) { }
                    }
                }
            }
            catch (Exception) { }
            // 各固定磁盘根目录下的 Go Explorer
            try
            {
                foreach (var drv in DriveInfo.GetDrives())
                {
                    if (drv.DriveType != DriveType.Fixed) continue;
                    try { add(Path.Combine(drv.RootDirectory.FullName, "Go Explorer")); } catch (Exception) { }
                }
            }
            catch (Exception) { }
            // 当前用户常见位置：%LOCALAPPDATA%\\Programs\\Go Explorer、%APPDATA%\\Go Explorer
            try
            {
                string la = Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if (!string.IsNullOrEmpty(la))
                {
                    string pbase = Path.Combine(la, "Programs");
                    add(Path.Combine(pbase, "Go Explorer"));
                    try { foreach (var sub in Directory.GetDirectories(pbase)) add(sub); } catch (Exception) { }
                }
                string ad = Environment.GetEnvironmentVariable("APPDATA");
                if (!string.IsNullOrEmpty(ad)) add(Path.Combine(ad, "Go Explorer"));
            }
            catch (Exception) { }
            // 桌面 / 开始菜单里指向 Go Explorer 的快捷方式（装在自定义目录时也能列出）
            try
            {
                string desktop = DesktopDir();
                if (!string.IsNullOrEmpty(desktop) && Directory.Exists(desktop))
                {
                    foreach (var lnk in Directory.GetFiles(desktop, "Go Explorer*.lnk"))
                    {
                        string t = ResolveShortcutTarget(lnk);
                        if (t != "") add(Path.GetDirectoryName(t) ?? "");
                    }
                }
                foreach (var smRoot in new string[] { ProgramsDir(), Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms) })
                {
                    if (string.IsNullOrEmpty(smRoot) || !Directory.Exists(smRoot)) continue;
                    string smGo = Path.Combine(smRoot, "Go Explorer");
                    if (Directory.Exists(smGo))
                    {
                        foreach (var lnk in Directory.GetFiles(smGo, "*.lnk"))
                        {
                            string t = ResolveShortcutTarget(lnk);
                            if (t != "") add(Path.GetDirectoryName(t) ?? "");
                        }
                    }
                    foreach (var lnk in Directory.GetFiles(smRoot, "Go Explorer*.lnk"))
                    {
                        string t = ResolveShortcutTarget(lnk);
                        if (t != "") add(Path.GetDirectoryName(t) ?? "");
                    }
                }
            }
            catch (Exception) { }
            // 历史安装记录
            try
            {
                string hf = HistoryFile();
                if (File.Exists(hf))
                {
                    foreach (var l in File.ReadAllLines(hf)) if (l.Trim().Length > 0) add(l.Trim());
                }
            }
            catch (Exception) { }
            // 注册表记录（兜底：用户移动过安装目录也能列出）
            try
            {
                using (var root = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall"))
                {
                    if (root != null)
                    {
                        foreach (var name in root.GetSubKeyNames())
                        {
                            if (!name.StartsWith("GoExplorer-")) continue;
                            using (var k = root.OpenSubKey(name))
                            {
                                if (k == null) continue;
                                string loc = Convert.ToString(k.GetValue("InstallLocation") ?? "");
                                if (loc.Length > 0) add(loc);
                            }
                        }
                    }
                }
            }
            catch (Exception) { }
            var list = new List<InstallRecord>();
            foreach (var d in dirs) list.Add(RecordFromDir(d));
            list.Sort(delegate(InstallRecord a, InstallRecord b) { return string.Compare(a.Label + a.Variant, b.Label + b.Variant, StringComparison.OrdinalIgnoreCase); });
            return list;
        }

        static void KillProcessesUnder(string dir)
        {
            string prefix = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
            int self = Process.GetCurrentProcess().Id;
            try
            {
                foreach (var p in Process.GetProcesses())
                {
                    try
                    {
                        if (p.Id == self) continue;
                        string path = null;
                        try { path = p.MainModule.FileName; } catch (Exception) { continue; }
                        if (path != null && path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        {
                            try { p.Kill(); p.WaitForExit(3000); } catch (Exception) { }
                        }
                    }
                    catch (Exception) { }
                    finally { try { p.Dispose(); } catch (Exception) { } }
                }
            }
            catch (Exception) { }
        }

        public static void RunUninstall(string dir)
        {
            string target = NormalizeDir(dir);
            if (!LooksInstalled(target))
                throw new Exception("所选目录不是有效的 Go Explorer 安装目录");
            InstallRecord rec = RecordFromDir(target);
            // 结束该目录下运行的进程
            KillProcessesUnder(target);
            Thread.Sleep(900);
            KillProcessesUnder(target);
            Thread.Sleep(400);
            // 快捷方式
            if (!string.IsNullOrEmpty(rec.ShortcutPath)) { try { if (File.Exists(rec.ShortcutPath)) File.Delete(rec.ShortcutPath); } catch (Exception) { } }
            if (!string.IsNullOrEmpty(rec.StartMenuShortcut))
            {
                try { if (File.Exists(rec.StartMenuShortcut)) File.Delete(rec.StartMenuShortcut); } catch (Exception) { }
                try
                {
                    string smDir = !string.IsNullOrEmpty(rec.StartMenuDir) ? rec.StartMenuDir : Path.GetDirectoryName(rec.StartMenuShortcut);
                    if (!string.IsNullOrEmpty(smDir) && Directory.Exists(smDir) && Directory.GetFileSystemEntries(smDir).Length == 0) Directory.Delete(smDir);
                }
                catch (Exception) { }
            }
            // 没有安装记录（自更新覆盖 / 手动解压）时：按快捷方式实际指向清理桌面与开始菜单里的入口
            DeleteShortcutsTo(target);
            // 注册表
            try
            {
                string variant = !string.IsNullOrEmpty(rec.Variant) ? rec.Variant : Path.GetFileName(target);
                Registry.CurrentUser.DeleteSubKeyTree(RegKey(variant), false);
            }
            catch (Exception) { }
            // 删除安装目录（重试等待文件锁释放）
            Exception last = null;
            for (int i = 0; i < 16; i++)
            {
                try
                {
                    if (Directory.Exists(target)) Directory.Delete(target, true);
                    last = null;
                }
                catch (Exception e) { last = e; }
                if (!Directory.Exists(target)) break;
                Thread.Sleep(500);
            }
            if (Directory.Exists(target))
                throw new Exception("部分文件被占用，未能完全删除，请关闭 Go Explorer 后重试" + (last != null ? "（" + last.Message + "）" : ""));
            ForgetInstall(target);
        }
    }
}
