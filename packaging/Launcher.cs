// Build with the .NET Framework 4 compiler included with Windows.
// Only the application is unpacked. The user's Library is never a target.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

[assembly: AssemblyTitle("命定之诗")]
[assembly: AssemblyProduct("POEM OF DESTINY")]
[assembly: AssemblyCompany("Poem of Destiny")]
[assembly: AssemblyDescription("命定之诗 · Windows 独立版")]
[assembly: AssemblyVersion("1.0.0.14")]
[assembly: AssemblyFileVersion("1.0.0.14")]

internal static class Launcher
{
    const string Product = "PoemOfDestiny";
    const string DisplayName = "命定之诗";
    const string Marker = ".pod-complete";
    static readonly string[] Required = {
        Product + ".exe", "pod-release.json", @"resources\app\runtime\node.exe",
        @"resources\app\desktop\main.cjs", @"resources\app\dist\ui\index.html",
        @"resources\app\dist\agy\mcp-server.js", @"resources\app\dist\pod\codex-plugin.js",
        @"resources\app\dist\pod\antigravity-plugin.js", @"resources\app\desktop\antigravity.cjs"
    };

    static bool Ready(string dir)
    {
        string marker = Path.Combine(dir, Marker);
        if (!File.Exists(marker) || File.ReadAllText(marker) != Payload.Id) return false;
        foreach (string file in Required)
        {
            FileInfo info = new FileInfo(Path.Combine(dir, file));
            if (!info.Exists || info.Length == 0) return false;
        }
        return true;
    }

    static void Expand(string stage, Action<int> progress)
    {
        string root = Path.GetFullPath(stage) + Path.DirectorySeparatorChar;
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("pod.zip"))
        {
            if (stream == null) throw new InvalidDataException("没有找到运行环境。");
            using (SHA256 sha = SHA256.Create())
            {
                string digest = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                if (digest != Payload.Id) throw new InvalidDataException("安装包不完整，请重新复制。");
            }
            stream.Position = 0;
            using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                long total = 0, done = 0;
                foreach (ZipArchiveEntry item in archive.Entries) total += item.Length;
                byte[] buffer = new byte[131072];
                foreach (ZipArchiveEntry item in archive.Entries)
                {
                    string name = item.FullName.Replace('/', '\\');
                    string file = Path.GetFullPath(Path.Combine(root, name));
                    if (Path.IsPathRooted(name) || name.Contains(":") ||
                        !file.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("运行环境中有无效路径。");
                    if (name.EndsWith("\\")) { Directory.CreateDirectory(file); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    using (Stream input = item.Open())
                    using (FileStream output = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        int count;
                        while ((count = input.Read(buffer, 0, buffer.Length)) != 0)
                        {
                            output.Write(buffer, 0, count);
                            done += count;
                            progress((int)(done * 100L / total));
                        }
                        if (output.Length != item.Length) throw new InvalidDataException("文件长度不正确。");
                    }
                }
            }
        }
        File.WriteAllText(Path.Combine(stage, Marker), Payload.Id);
        if (!Ready(stage)) throw new InvalidDataException("运行环境未能完整展开。");
    }

    static string Prepare(string home, bool quiet)
    {
        string versions = Path.Combine(home, "Versions");
        string target = Path.Combine(versions, Payload.Id.Substring(0, 16));
        if (Ready(target)) return target;
        Directory.CreateDirectory(versions);
        string stage = Path.Combine(versions, "new-" + Guid.NewGuid().ToString("N").Substring(0, 16));
        Directory.CreateDirectory(stage);
        Form window = null;
        ProgressBar bar = null;
        try
        {
            if (!quiet)
            {
                Application.EnableVisualStyles();
                window = new Form {
                    Text = DisplayName, ClientSize = new Size(430, 110), StartPosition = FormStartPosition.CenterScreen,
                    ControlBox = false, FormBorderStyle = FormBorderStyle.FixedDialog, BackColor = Color.FromArgb(14, 25, 49),
                    ForeColor = Color.FromArgb(242, 219, 169), Font = new Font("Microsoft YaHei UI", 10),
                    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath)
                };
                window.Controls.Add(new Label { Left = 20, Top = 20, AutoSize = true, Text = "正在准备命定之诗，完成后将自动打开" });
                bar = new ProgressBar { Left = 24, Top = 63, Width = 380, Height = 12 };
                window.Controls.Add(bar);
                window.Show();
                Application.DoEvents();
            }
            Stopwatch timer = Stopwatch.StartNew();
            Expand(stage, delegate(int percent) {
                if (bar != null && timer.ElapsedMilliseconds >= 50)
                {
                    bar.Value = percent;
                    Application.DoEvents();
                    timer.Restart();
                }
            });
            // Multiple double clicks may prepare the same build in parallel.
            // Only publish a finished copy. Keep damaged installs for recovery.
            if (Ready(target)) return target;
            if (Directory.Exists(target))
            {
                string backup = target + ".old-" + Guid.NewGuid().ToString("N").Substring(0, 8);
                if (!Ready(target)) Directory.Move(target, backup);
            }
            try { Directory.Move(stage, target); }
            catch (IOException) { if (!Ready(target)) throw; }
            return target;
        }
        finally
        {
            if (window != null) window.Dispose();
            // Only clean the temporary directory created for this invocation.
            try {
                if (Directory.Exists(stage) && Path.GetDirectoryName(Path.GetFullPath(stage)) == Path.GetFullPath(versions)
                    && (File.GetAttributes(stage) & FileAttributes.ReparsePoint) == 0)
                    Directory.Delete(stage, true);
            } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool hidden = Array.IndexOf(args, "--start-minimized") >= 0;
        bool extract = Array.IndexOf(args, "--extract-only") >= 0;
        try
        {
            string data = Environment.GetEnvironmentVariable("POD_HOME");
            string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (String.IsNullOrWhiteSpace(local)) local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string home = Path.GetFullPath(String.IsNullOrWhiteSpace(data) ? Path.Combine(local, Product) : data.Trim());
            string folder = Prepare(home, hidden || extract);
            if (!extract)
            {
                ProcessStartInfo info = new ProcessStartInfo(Path.Combine(folder, Product + ".exe"));
                info.UseShellExecute = false;
                info.WorkingDirectory = folder;
                info.EnvironmentVariables["POD_HOME"] = home;
                if (hidden) info.Arguments = "--start-minimized";
                using (Process started = Process.Start(info)) { if (started == null) return 1; }
            }
            return 0;
        }
        catch (Exception err)
        {
            if (!hidden && !extract) MessageBox.Show("无法启动命定之诗。\r\n" + err.Message,
                DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(err.ToString());
            return 1;
        }
    }
}
