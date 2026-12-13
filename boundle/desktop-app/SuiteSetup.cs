using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace BoundleSuiteSetup
{
    internal static class Program
    {
        private const string SuiteName = "Boundle & CanvasGate Suite";
        private const string AppVersion = "1.0.0";
        private const string Publisher = "Team OutOfToken";
        private const string FooterMagic = "BNDLZIP1";

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private static void EnableHighDpi()
        {
            try
            {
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
        private static int Main(string[] args)
        {
            EnableHighDpi();

            bool silent = false;
            string customDir = null;
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (a.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    customDir = a.Substring(3).Trim('"');
                }
            }

            string defaultDir = !string.IsNullOrWhiteSpace(customDir)
                ? customDir
                : Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Programs",
                    "Boundle Suite");

            if (silent)
            {
                try
                {
                    var opts = new InstallOptions
                    {
                        InstallDir = defaultDir,
                        InstallBoundle = true,
                        InstallCanvasGate = true,
                        InstallWorkflows = true,
                        CreateDesktopShortcuts = true,
                        CreateStartMenuShortcuts = true
                    };
                    SuiteInstallEngine.RunInstall(opts, null);
                    return 0;
                }
                catch
                {
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SuiteSetupForm(defaultDir));
            return 0;
        }

        internal sealed class InstallOptions
        {
            public string InstallDir;
            public bool InstallBoundle;
            public bool InstallCanvasGate;
            public bool InstallWorkflows;
            public bool CreateDesktopShortcuts;
            public bool CreateStartMenuShortcuts;
        }

        /// <summary>Read-only seekable slice over the appended ZIP payload inside the .exe.</summary>
        internal sealed class SubStream : Stream
        {
            private readonly Stream _baseStream;
            private readonly long _offset;
            private readonly long _length;
            private long _position;

            public SubStream(Stream baseStream, long offset, long length)
            {
                _baseStream = baseStream;
                _offset = offset;
                _length = length;
                _position = 0;
                _baseStream.Seek(_offset, SeekOrigin.Begin);
            }

            public override bool CanRead { get { return true; } }
            public override bool CanSeek { get { return true; } }
            public override bool CanWrite { get { return false; } }
            public override long Length { get { return _length; } }

            public override long Position
            {
                get { return _position; }
                set { Seek(value, SeekOrigin.Begin); }
            }

            public override int Read(byte[] buffer, int offset, int count)
            {
                long remaining = _length - _position;
                if (remaining <= 0) return 0;
                if (count > remaining) count = (int)remaining;
                _baseStream.Seek(_offset + _position, SeekOrigin.Begin);
                int read = _baseStream.Read(buffer, offset, count);
                _position += read;
                return read;
            }

            public override long Seek(long offset, SeekOrigin origin)
            {
                long next = _position;
                if (origin == SeekOrigin.Begin) next = offset;
                else if (origin == SeekOrigin.Current) next = _position + offset;
                else if (origin == SeekOrigin.End) next = _length + offset;
                if (next < 0) next = 0;
                if (next > _length) next = _length;
                _position = next;
                _baseStream.Seek(_offset + _position, SeekOrigin.Begin);
                return _position;
            }

            public override void Flush() { }
            public override void SetLength(long value) { throw new NotSupportedException(); }
            public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
        }

        internal static class SuiteInstallEngine
        {
            private static bool ShouldExtractEntry(string entryFullName, InstallOptions opts)
            {
                string norm = entryFullName.Replace('\\', '/');
                if (norm.StartsWith("CanvasGate Studio/", StringComparison.OrdinalIgnoreCase))
                {
                    return opts.InstallCanvasGate;
                }
                if (norm.StartsWith("workflows/", StringComparison.OrdinalIgnoreCase))
                {
                    return opts.InstallWorkflows;
                }
                if (norm.StartsWith("Boundle/", StringComparison.OrdinalIgnoreCase) ||
                    norm.StartsWith("app/", StringComparison.OrdinalIgnoreCase))
                {
                    return opts.InstallBoundle;
                }
                return true;
            }

            public static void RunInstall(InstallOptions opts, Action<int, string> onProgress)
            {
                Action<int, string> report = (pct, msg) =>
                {
                    if (onProgress != null) onProgress(pct, msg);
                };

                string installDir = opts.InstallDir;
                report(2, "Se pregătește folderul de instalare...");
                Directory.CreateDirectory(installDir);

                // Stop running Boundle or CanvasGate Studio before updating files
                foreach (string procName in new[] { "Boundle", "CanvasGate Studio" })
                {
                    foreach (var proc in Process.GetProcessesByName(procName))
                    {
                        try
                        {
                            proc.Kill();
                            proc.WaitForExit(2000);
                        }
                        catch { }
                    }
                }

                string selfPath = Application.ExecutablePath;
                using (var fs = new FileStream(selfPath, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    if (fs.Length < 16)
                    {
                        throw new InvalidOperationException("Installer invalid: lipsește pachetul atașat.");
                    }

                    fs.Seek(-16, SeekOrigin.End);
                    byte[] footer = new byte[16];
                    fs.Read(footer, 0, 16);
                    long payloadOffset = BitConverter.ToInt64(footer, 0);
                    string magic = Encoding.ASCII.GetString(footer, 8, 8);
                    if (magic != FooterMagic || payloadOffset <= 0 || payloadOffset >= fs.Length - 16)
                    {
                        throw new InvalidOperationException("Semnătura arhivei interne lipsește sau este coruptă.");
                    }

                    long payloadLength = (fs.Length - 16) - payloadOffset;
                    report(5, "Se deschide arhiva Boundle & CanvasGate Suite...");

                    using (var sub = new SubStream(fs, payloadOffset, payloadLength))
                    using (var archive = new ZipArchive(sub, ZipArchiveMode.Read))
                    {
                        int total = Math.Max(1, archive.Entries.Count);
                        int extracted = 0;
                        int lastPct = 5;

                        foreach (var entry in archive.Entries)
                        {
                            extracted++;
                            if (!ShouldExtractEntry(entry.FullName, opts)) continue;

                            string relativePath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                            string destPath = Path.Combine(installDir, relativePath);

                            // Protect against Zip Slip
                            string fullInstall = Path.GetFullPath(installDir);
                            string fullDest = Path.GetFullPath(destPath);
                            if (!fullDest.StartsWith(fullInstall, StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }

                            if (string.IsNullOrEmpty(entry.Name))
                            {
                                Directory.CreateDirectory(fullDest);
                                continue;
                            }

                            string parent = Path.GetDirectoryName(fullDest);
                            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                            entry.ExtractToFile(fullDest, true);

                            int pct = 6 + (int)((extracted * 82.0) / total);
                            if (pct != lastPct || extracted == total)
                            {
                                lastPct = pct;
                                report(pct, string.Format("Extragere ({0}/{1}): {2}", extracted, total, entry.Name));
                            }
                        }
                    }
                }

                string boundleAppDir = Path.Combine(installDir, "app", "boundle");
                string boundleBinDir = Path.Combine(installDir, "Boundle");
                string boundleExe = Path.Combine(boundleBinDir, "Boundle.exe");
                string boundleIco = Path.Combine(boundleBinDir, "Boundle.ico");
                string cgDir = Path.Combine(installDir, "CanvasGate Studio");
                string cgExe = Path.Combine(cgDir, "CanvasGate Studio.exe");
                string workflowsDir = Path.Combine(installDir, "workflows");

                if (opts.InstallBoundle && Directory.Exists(boundleBinDir))
                {
                    report(90, "Se configurează căile workspace & Python CanvasGate...");
                    File.WriteAllText(
                        Path.Combine(boundleBinDir, "workspace.path"),
                        boundleAppDir,
                        new UTF8Encoding(false));
                }

                // Pre-configure CanvasGate Studio to automatically open the unified workflows vault on first launch (ZERO manual import!)
                if (opts.InstallWorkflows && Directory.Exists(workflowsDir))
                {
                    report(91, "Se pre-încarcă toate workflow-urile direct în CanvasGate Studio...");
                    try
                    {
                        string cgAppData = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "CanvasGateStudio");
                        Directory.CreateDirectory(cgAppData);
                        File.WriteAllText(
                            Path.Combine(cgAppData, "vault.txt"),
                            workflowsDir,
                            new UTF8Encoding(false));
                    }
                    catch { }
                }

                report(92, "Se generează launcher-ul și uninstaller-ul...");
                WriteSuiteLauncher(installDir, boundleExe, boundleAppDir, cgDir);
                string uninstallBat = Path.Combine(installDir, "Uninstall.bat");
                WriteUninstaller(uninstallBat, installDir);

                if (opts.CreateDesktopShortcuts)
                {
                    report(95, "Se creează scurtăturile pe Desktop...");
                    string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    if (opts.InstallBoundle && File.Exists(boundleExe))
                    {
                        CreateShortcut(Path.Combine(desktop, "Boundle.lnk"), boundleExe, boundleBinDir, boundleIco, "Boundle Desktop");
                    }
                    if (opts.InstallCanvasGate && File.Exists(cgExe))
                    {
                        CreateShortcut(Path.Combine(desktop, "CanvasGate Studio.lnk"), cgExe, cgDir, cgExe, "CanvasGate Studio");
                    }
                    if (opts.InstallWorkflows && Directory.Exists(workflowsDir))
                    {
                        CreateShortcut(Path.Combine(desktop, "Boundle Workflows.lnk"), workflowsDir, workflowsDir, null, "All Boundle & CanvasGate .canvas Workflows");
                    }
                }

                if (opts.CreateStartMenuShortcuts)
                {
                    report(97, "Se adaugă în Start Menu și Windows Apps & Features...");
                    string startMenuDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                        SuiteName);
                    Directory.CreateDirectory(startMenuDir);

                    if (opts.InstallBoundle && File.Exists(boundleExe))
                    {
                        CreateShortcut(Path.Combine(startMenuDir, "Boundle.lnk"), boundleExe, boundleBinDir, boundleIco, "Boundle Desktop");
                        CreateShortcut(Path.Combine(startMenuDir, "Start Boundle Suite.lnk"), Path.Combine(installDir, "Start-Boundle-Suite.bat"), installDir, boundleIco, "Start Boundle Desktop + Boundle GO");
                    }
                    if (opts.InstallCanvasGate && File.Exists(cgExe))
                    {
                        CreateShortcut(Path.Combine(startMenuDir, "CanvasGate Studio.lnk"), cgExe, cgDir, cgExe, "CanvasGate Studio");
                    }
                    if (opts.InstallWorkflows && Directory.Exists(workflowsDir))
                    {
                        CreateShortcut(Path.Combine(startMenuDir, "Workflows (.canvas).lnk"), workflowsDir, workflowsDir, null, "All .canvas Workflows");
                    }
                    CreateShortcut(Path.Combine(startMenuDir, "Dezinstalează Boundle Suite.lnk"), uninstallBat, installDir, boundleIco, "Uninstall Boundle & CanvasGate Suite");

                    RegisterUninstallEntry(installDir, boundleExe, boundleIco, uninstallBat);
                }

                report(100, "Instalare completă! Boundle, CanvasGate Studio și toate workflow-urile sunt pregătite.");
            }

            private static void WriteSuiteLauncher(string installDir, string boundleExe, string boundleAppDir, string cgDir)
            {
                string runtimeDir = Path.Combine(cgDir, "runtime");
                string mobileDir = Path.Combine(boundleAppDir, "bundleforge-mobile");
                string script =
                    "@echo off\r\n" +
                    "setlocal\r\n" +
                    "if exist \"" + runtimeDir + "\\python.exe\" set \"PATH=" + runtimeDir + ";%PATH%\"\r\n" +
                    "if exist \"" + runtimeDir + "\\python.exe\" set \"CANVASGATE_PYTHON=" + runtimeDir + "\\python.exe\"\r\n" +
                    "echo ============================================================\r\n" +
                    "echo   Boundle ^& CanvasGate Suite Launcher\r\n" +
                    "echo ============================================================\r\n" +
                    "if not exist \"" + boundleAppDir + "\\node_modules\" (\r\n" +
                    "  echo [1/3] Prima pornire: se instaleaza dependintele Boundle Desktop...\r\n" +
                    "  pushd \"" + boundleAppDir + "\"\r\n" +
                    "  call npm.cmd install --legacy-peer-deps\r\n" +
                    "  popd\r\n" +
                    ")\r\n" +
                    "if not exist \"" + mobileDir + "\\node_modules\" (\r\n" +
                    "  echo [2/3] Prima pornire: se instaleaza dependintele Boundle GO Mobile...\r\n" +
                    "  pushd \"" + mobileDir + "\"\r\n" +
                    "  call npm.cmd install\r\n" +
                    "  popd\r\n" +
                    ")\r\n" +
                    "echo [3/3] Pornire Boundle Desktop (:5173) si Boundle GO Mobile (:5174)...\r\n" +
                    "start \"Boundle Desktop Server\" /MIN cmd /c \"cd /d \\\"" + boundleAppDir + "\\\" && npm.cmd run dev -- --host 0.0.0.0 --port 5173\"\r\n" +
                    "start \"Boundle GO Mobile Server\" /MIN cmd /c \"cd /d \\\"" + mobileDir + "\\\" && npm.cmd run dev -- --host 0.0.0.0 --port 5174\"\r\n" +
                    "timeout /t 2 /nobreak >nul\r\n" +
                    "if exist \"" + boundleExe + "\" start \"\" \"" + boundleExe + "\"\r\n" +
                    "endlocal\r\n";

                File.WriteAllText(Path.Combine(installDir, "Start-Boundle-Suite.bat"), script);
            }

            private static void WriteUninstaller(string batPath, string installDir)
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string startMenuDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    SuiteName);

                string script =
                    "@echo off\r\n" +
                    "echo Dezinstalare Boundle ^& CanvasGate Suite...\r\n" +
                    "taskkill /IM Boundle.exe /F >nul 2>&1\r\n" +
                    "taskkill /IM \"CanvasGate Studio.exe\" /F >nul 2>&1\r\n" +
                    "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BoundleSuite\" /f >nul 2>&1\r\n" +
                    "del /F /Q \"" + Path.Combine(desktop, "Boundle.lnk") + "\" >nul 2>&1\r\n" +
                    "del /F /Q \"" + Path.Combine(desktop, "CanvasGate Studio.lnk") + "\" >nul 2>&1\r\n" +
                    "del /F /Q \"" + Path.Combine(desktop, "Boundle Workflows.lnk") + "\" >nul 2>&1\r\n" +
                    "if exist \"" + startMenuDir + "\" rmdir /S /Q \"" + startMenuDir + "\" >nul 2>&1\r\n" +
                    "echo Dezinstalare finalizata.\r\n" +
                    "start /b \"\" cmd /c \"ping 127.0.0.1 -n 2 >nul & rmdir /S /Q \\\"" + installDir + "\\\"\"\r\n" +
                    "exit /b 0\r\n";

                File.WriteAllText(batPath, script);
            }

            private static void CreateShortcut(string lnkPath, string targetPath, string workingDir, string iconPath, string desc)
            {
                try
                {
                    Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                    if (shellType == null) return;
                    dynamic shell = Activator.CreateInstance(shellType);
                    dynamic shortcut = shell.CreateShortcut(lnkPath);
                    shortcut.TargetPath = targetPath;
                    shortcut.WorkingDirectory = workingDir;
                    shortcut.Description = desc;
                    if (!string.IsNullOrEmpty(iconPath) && File.Exists(iconPath))
                    {
                        shortcut.IconLocation = iconPath + ",0";
                    }
                    shortcut.Save();
                }
                catch { }
            }

            private static void RegisterUninstallEntry(string installDir, string exePath, string icoPath, string uninstallBat)
            {
                try
                {
                    using (var key = Registry.CurrentUser.CreateSubKey(
                        @"Software\Microsoft\Windows\CurrentVersion\Uninstall\BoundleSuite"))
                    {
                        if (key == null) return;
                        key.SetValue("DisplayName", SuiteName);
                        key.SetValue("DisplayVersion", AppVersion);
                        key.SetValue("Publisher", Publisher);
                        key.SetValue("InstallLocation", installDir);
                        key.SetValue("DisplayIcon", File.Exists(icoPath) ? icoPath : exePath);
                        key.SetValue("UninstallString", "\"" + uninstallBat + "\"");
                        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
                catch { }
            }
        }

        internal sealed class SuiteSetupForm : Form
        {
            private readonly TextBox _dirBox;
            private readonly CheckBox _chkBoundle;
            private readonly CheckBox _chkCanvasGate;
            private readonly CheckBox _chkWorkflows;
            private readonly CheckBox _chkDesktop;
            private readonly CheckBox _chkStartMenu;
            private readonly CheckBox _chkOpenAfter;
            private readonly ProgressBar _progressBar;
            private readonly Label _statusLabel;
            private readonly Button _installBtn;
            private readonly Button _browseBtn;
            private readonly Button _cancelBtn;
            private bool _installed;

            public SuiteSetupForm(string defaultDir)
            {
                AutoScaleDimensions = new SizeF(96f, 96f);
                AutoScaleMode = AutoScaleMode.Dpi;
                Text = "Boundle & CanvasGate Suite Setup (Windows x64)";
                ClientSize = new Size(580, 485);
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                StartPosition = FormStartPosition.CenterScreen;
                BackColor = Color.FromArgb(246, 245, 239);
                ForeColor = Color.FromArgb(20, 20, 20);

                try
                {
                    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                }
                catch { }

                var headerPanel = new Panel
                {
                    Dock = DockStyle.Top,
                    Height = 88,
                    BackColor = Color.White
                };

                var titleLabel = new Label
                {
                    Text = "Boundle & CanvasGate Suite",
                    Font = new Font("Segoe UI", 17.5f, FontStyle.Bold),
                    ForeColor = Color.FromArgb(20, 20, 20),
                    AutoSize = true,
                    Location = new Point(24, 15)
                };

                var subLabel = new Label
                {
                    Text = "All-in-One Windows x64 Installer · Boundle + Boundle GO + CanvasGate Studio + Toate Workflow-urile",
                    Font = new Font("Segoe UI", 8.8f),
                    ForeColor = Color.FromArgb(98, 98, 94),
                    AutoSize = true,
                    Location = new Point(26, 52)
                };

                var divider = new Panel
                {
                    Dock = DockStyle.Bottom,
                    Height = 1,
                    BackColor = Color.FromArgb(231, 230, 224)
                };

                headerPanel.Controls.Add(titleLabel);
                headerPanel.Controls.Add(subLabel);
                headerPanel.Controls.Add(divider);
                Controls.Add(headerPanel);

                var dirLabel = new Label
                {
                    Text = "Folder de instalare (fără privilegii de administrator):",
                    Font = new Font("Segoe UI", 9f, FontStyle.Bold),
                    Location = new Point(24, 106),
                    AutoSize = true
                };
                Controls.Add(dirLabel);

                _dirBox = new TextBox
                {
                    Text = defaultDir,
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(24, 128),
                    Width = 438
                };
                Controls.Add(_dirBox);

                _browseBtn = new Button
                {
                    Text = "Alege...",
                    Font = new Font("Segoe UI", 9f),
                    Location = new Point(470, 127),
                    Size = new Size(86, 26),
                    BackColor = Color.White,
                    FlatStyle = FlatStyle.Flat
                };
                _browseBtn.FlatAppearance.BorderColor = Color.FromArgb(215, 214, 206);
                _browseBtn.Click += (s, e) =>
                {
                    using (var dlg = new FolderBrowserDialog())
                    {
                        dlg.SelectedPath = _dirBox.Text;
                        if (dlg.ShowDialog(this) == DialogResult.OK)
                        {
                            _dirBox.Text = dlg.SelectedPath;
                        }
                    }
                };
                Controls.Add(_browseBtn);

                var compLabel = new Label
                {
                    Text = "Componente incluse:",
                    Font = new Font("Segoe UI", 9f, FontStyle.Bold),
                    Location = new Point(24, 168),
                    AutoSize = true
                };
                Controls.Add(compLabel);

                _chkBoundle = new CheckBox
                {
                    Text = "Boundle Desktop (.exe High-DPI) + Boundle GO Mobile + Backend & NIBIRU 3D Data",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.2f),
                    Location = new Point(24, 192),
                    AutoSize = true
                };
                Controls.Add(_chkBoundle);

                _chkCanvasGate = new CheckBox
                {
                    Text = "CanvasGate Studio Desktop + Python 3.14 Portable Runtime (0 apeluri LLM)",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.2f),
                    Location = new Point(24, 218),
                    AutoSize = true
                };
                Controls.Add(_chkCanvasGate);

                _chkWorkflows = new CheckBox
                {
                    Text = "Toate Workflow-urile .canvas (BeachPlease, BibleChat, BundleForge, Hybrid & Examples)",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.2f),
                    Location = new Point(24, 244),
                    AutoSize = true
                };
                Controls.Add(_chkWorkflows);

                var sepLine = new Panel
                {
                    Location = new Point(24, 276),
                    Size = new Size(532, 1),
                    BackColor = Color.FromArgb(226, 225, 218)
                };
                Controls.Add(sepLine);

                _chkDesktop = new CheckBox
                {
                    Text = "Creează scurtături pe Desktop (Boundle, CanvasGate Studio, Workflows)",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.2f),
                    Location = new Point(24, 288),
                    AutoSize = true
                };
                Controls.Add(_chkDesktop);

                _chkStartMenu = new CheckBox
                {
                    Text = "Adaugă în Start Menu și Windows Apps & Features (cu Uninstaller)",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.2f),
                    Location = new Point(24, 314),
                    AutoSize = true
                };
                Controls.Add(_chkStartMenu);

                _chkOpenAfter = new CheckBox
                {
                    Text = "Deschide folderul de instalare & CanvasGate Studio la final",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.2f),
                    Location = new Point(24, 340),
                    AutoSize = true
                };
                Controls.Add(_chkOpenAfter);

                _statusLabel = new Label
                {
                    Text = "Gata de instalare completă All-in-One.",
                    Font = new Font("Segoe UI", 8.6f),
                    ForeColor = Color.FromArgb(98, 98, 94),
                    Location = new Point(24, 378),
                    Size = new Size(532, 20)
                };
                Controls.Add(_statusLabel);

                _progressBar = new ProgressBar
                {
                    Location = new Point(24, 402),
                    Size = new Size(532, 16),
                    Minimum = 0,
                    Maximum = 100,
                    Value = 0
                };
                Controls.Add(_progressBar);

                _cancelBtn = new Button
                {
                    Text = "Anulează",
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(352, 434),
                    Size = new Size(96, 34),
                    BackColor = Color.White,
                    FlatStyle = FlatStyle.Flat
                };
                _cancelBtn.FlatAppearance.BorderColor = Color.FromArgb(215, 214, 206);
                _cancelBtn.Click += (s, e) => Close();
                Controls.Add(_cancelBtn);

                _installBtn = new Button
                {
                    Text = "Instalează Tot",
                    Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                    Location = new Point(456, 434),
                    Size = new Size(100, 34),
                    BackColor = Color.FromArgb(20, 20, 20),
                    ForeColor = Color.White,
                    FlatStyle = FlatStyle.Flat
                };
                _installBtn.FlatAppearance.BorderSize = 0;
                _installBtn.Click += OnInstallClick;
                Controls.Add(_installBtn);
            }

            private async void OnInstallClick(object sender, EventArgs e)
            {
                if (_installed)
                {
                    if (_chkOpenAfter.Checked)
                    {
                        string dir = _dirBox.Text.Trim();
                        string cgExe = Path.Combine(dir, "CanvasGate Studio", "CanvasGate Studio.exe");
                        try
                        {
                            Process.Start(new ProcessStartInfo("explorer.exe", "\"" + dir + "\"") { UseShellExecute = true });
                            if (File.Exists(cgExe))
                            {
                                Process.Start(new ProcessStartInfo(cgExe)
                                {
                                    WorkingDirectory = Path.GetDirectoryName(cgExe),
                                    UseShellExecute = true
                                });
                            }
                        }
                        catch { }
                    }
                    Close();
                    return;
                }

                string targetDir = _dirBox.Text.Trim();
                if (string.IsNullOrWhiteSpace(targetDir))
                {
                    MessageBox.Show(this, "Alege un folder valid de instalare.", "Boundle Suite Setup",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                if (!_chkBoundle.Checked && !_chkCanvasGate.Checked && !_chkWorkflows.Checked)
                {
                    MessageBox.Show(this, "Selectează cel puțin o componentă de instalat.", "Boundle Suite Setup",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                _installBtn.Enabled = false;
                _browseBtn.Enabled = false;
                _dirBox.Enabled = false;
                _chkBoundle.Enabled = false;
                _chkCanvasGate.Enabled = false;
                _chkWorkflows.Enabled = false;
                _chkDesktop.Enabled = false;
                _chkStartMenu.Enabled = false;
                _cancelBtn.Enabled = false;

                var opts = new InstallOptions
                {
                    InstallDir = targetDir,
                    InstallBoundle = _chkBoundle.Checked,
                    InstallCanvasGate = _chkCanvasGate.Checked,
                    InstallWorkflows = _chkWorkflows.Checked,
                    CreateDesktopShortcuts = _chkDesktop.Checked,
                    CreateStartMenuShortcuts = _chkStartMenu.Checked
                };

                try
                {
                    await Task.Run(() =>
                    {
                        SuiteInstallEngine.RunInstall(opts, (pct, msg) =>
                        {
                            BeginInvoke((Action)(() =>
                            {
                                _progressBar.Value = Math.Max(0, Math.Min(100, pct));
                                _statusLabel.Text = msg;
                            }));
                        });
                    });

                    _installed = true;
                    _installBtn.Text = "Finalizare";
                    _installBtn.Enabled = true;
                    _cancelBtn.Visible = false;
                }
                catch (Exception ex)
                {
                    _statusLabel.Text = "Eroare: " + ex.Message;
                    MessageBox.Show(this, "Instalarea a eșuat:\n" + ex.Message, "Boundle Suite Setup",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    _installBtn.Enabled = true;
                    _browseBtn.Enabled = true;
                    _dirBox.Enabled = true;
                    _chkBoundle.Enabled = true;
                    _chkCanvasGate.Enabled = true;
                    _chkWorkflows.Enabled = true;
                    _chkDesktop.Enabled = true;
                    _chkStartMenu.Enabled = true;
                    _cancelBtn.Enabled = true;
                }
            }
        }
    }
}
