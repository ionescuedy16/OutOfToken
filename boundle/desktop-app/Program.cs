using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BoundleDesktop
{
    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private static void EnableHighDpi()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
                if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
                {
                    SetProcessDPIAware();
                }
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        [STAThread]
        private static void Main()
        {
            EnableHighDpi();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    internal sealed class MainForm : Form
    {
        private const string AppUrl = "http://localhost:5173/";
        private const int AppPort = 5173;

        private readonly WebView2 _webView;
        private readonly Panel _splashPanel;
        private readonly Label _statusLabel;
        private Process _spawnedServer;

        public MainForm()
        {
            Text = "Boundle";
            Width = 1380;
            Height = 860;
            MinimumSize = new Size(960, 640);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(246, 245, 239); // #F6F5EF

            try
            {
                string icoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Boundle.ico");
                if (File.Exists(icoPath))
                {
                    Icon = new Icon(icoPath);
                }
            }
            catch
            {
                // Ignore icon load errors
            }

            _webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(246, 245, 239),
                Visible = false
            };

            _splashPanel = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = Color.FromArgb(246, 245, 239)
            };

            var titleLabel = new Label
            {
                Text = "Boundle",
                Font = new Font("Segoe UI", 24f, FontStyle.Bold),
                ForeColor = Color.FromArgb(20, 20, 20),
                AutoSize = false,
                TextAlign = ContentAlignment.BottomCenter,
                Dock = DockStyle.Top,
                Height = 360
            };

            _statusLabel = new Label
            {
                Text = "Connecting to Boundle workspace...",
                Font = new Font("Segoe UI", 10.5f, FontStyle.Regular),
                ForeColor = Color.FromArgb(98, 98, 94),
                AutoSize = false,
                TextAlign = ContentAlignment.TopCenter,
                Dock = DockStyle.Fill,
                Padding = new Padding(0, 12, 0, 0)
            };

            _splashPanel.Controls.Add(_statusLabel);
            _splashPanel.Controls.Add(titleLabel);

            Controls.Add(_webView);
            Controls.Add(_splashPanel);

            Load += OnFormLoad;
            FormClosing += OnFormClosing;
        }

        private async void OnFormLoad(object sender, EventArgs e)
        {
            try
            {
                if (!IsPortOpen("127.0.0.1", AppPort))
                {
                    string root = FindProjectRoot();
                    bool needsInstall = !string.IsNullOrEmpty(root) && !Directory.Exists(Path.Combine(root, "node_modules"));
                    _statusLabel.Text = needsInstall
                        ? "First launch: installing Boundle dependencies (1-2 min)..."
                        : "Starting Boundle local server (port 5173)...";
                    TryStartLocalServer();
                    bool ready = await WaitForPortAsync("127.0.0.1", AppPort, needsInstall ? 180000 : 30000);
                    if (!ready)
                    {
                        _statusLabel.Text = "Could not reach http://localhost:5173. Ensure Node.js 20+ is installed or run Start-Boundle-Suite.bat.";
                        return;
                    }
                }

                _statusLabel.Text = "Loading Boundle interface...";
                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Boundle",
                    "WebView2"
                );
                Directory.CreateDirectory(userDataDir);

                var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                await _webView.EnsureCoreWebView2Async(env);

                _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
                _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;
                _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;

                _webView.CoreWebView2.NewWindowRequested += (s, args) =>
                {
                    if (!string.IsNullOrWhiteSpace(args.Uri) &&
                        !args.Uri.StartsWith("http://localhost:5173", StringComparison.OrdinalIgnoreCase) &&
                        !args.Uri.StartsWith("http://127.0.0.1:5173", StringComparison.OrdinalIgnoreCase))
                    {
                        args.Handled = true;
                        try
                        {
                            Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true });
                        }
                        catch
                        {
                            // Ignore external browser errors
                        }
                    }
                };

                _webView.NavigationCompleted += (s, args) =>
                {
                    _webView.Visible = true;
                    _splashPanel.Visible = false;
                };

                _webView.Source = new Uri(AppUrl);
            }
            catch (Exception ex)
            {
                _statusLabel.Text = "Startup error: " + ex.Message;
            }
        }

        private string FindProjectRoot()
        {
            string envDir = Environment.GetEnvironmentVariable("BOUNDLE_WORKSPACE_DIR");
            if (!string.IsNullOrWhiteSpace(envDir) &&
                File.Exists(Path.Combine(envDir.Trim(), "package.json")))
            {
                return envDir.Trim();
            }

            string pathHintFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "workspace.path");
            if (File.Exists(pathHintFile))
            {
                try
                {
                    string hinted = File.ReadAllText(pathHintFile).Trim();
                    if (!string.IsNullOrWhiteSpace(hinted) &&
                        File.Exists(Path.Combine(hinted, "package.json")))
                    {
                        return hinted;
                    }
                }
                catch
                {
                    // Ignore hint file errors
                }
            }

            string dir = AppDomain.CurrentDomain.BaseDirectory;
            for (int i = 0; i < 6 && !string.IsNullOrEmpty(dir); i++)
            {
                if (File.Exists(Path.Combine(dir, "package.json")) &&
                    File.Exists(Path.Combine(dir, "vite.config.ts")))
                {
                    return dir;
                }
                var parent = Directory.GetParent(dir);
                dir = parent != null ? parent.FullName : null;
            }
            return null;
        }

        private void TryStartLocalServer()
        {
            try
            {
                string root = FindProjectRoot();
                if (string.IsNullOrEmpty(root)) return;

                bool needsInstall = !Directory.Exists(Path.Combine(root, "node_modules"));
                string cmdArgs = needsInstall
                    ? "/c npm.cmd install --legacy-peer-deps && npm.cmd run dev -- --host 0.0.0.0 --port 5173"
                    : "/c npm.cmd run dev -- --host 0.0.0.0 --port 5173";

                var psi = new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = cmdArgs,
                    WorkingDirectory = root,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };

                // Wire bundled CanvasGate Studio portable Python automatically when installed via Boundle Suite
                string suitePy = Path.GetFullPath(Path.Combine(
                    AppDomain.CurrentDomain.BaseDirectory,
                    "..",
                    "CanvasGate Studio",
                    "runtime",
                    "python.exe"));
                if (File.Exists(suitePy))
                {
                    psi.EnvironmentVariables["CANVASGATE_PYTHON"] = suitePy;
                }

                _spawnedServer = Process.Start(psi);
            }
            catch
            {
                // Ignore spawn failures; wait loop will report cleanly
            }
        }

        private static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (var client = new TcpClient())
                {
                    var result = client.BeginConnect(host, port, null, null);
                    bool ok = result.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(350));
                    if (!ok) return false;
                    client.EndConnect(result);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static async Task<bool> WaitForPortAsync(string host, int port, int timeoutMs)
        {
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (IsPortOpen(host, port)) return true;
                await Task.Delay(350);
            }
            return false;
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            try
            {
                if (_spawnedServer != null && !_spawnedServer.HasExited)
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = "taskkill.exe",
                        Arguments = "/PID " + _spawnedServer.Id + " /T /F",
                        UseShellExecute = false,
                        CreateNoWindow = true
                    });
                }
            }
            catch
            {
                // Ignore cleanup errors
            }
        }
    }
}
