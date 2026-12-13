using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace BoundleSetup
{
    internal static class Program
    {
        private const string AppName = "Boundle";
        private const string AppVersion = "1.0.0";
        private const string Publisher = "Boundle Studio";
        private const string PayloadResourceName = "Boundle.payload.zip";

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
                    AppName);

            if (silent)
            {
                try
                {
                    InstallEngine.RunInstall(defaultDir, true, true, null);
                    return 0;
                }
                catch
                {
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm(defaultDir));
            return 0;
        }

        internal static class InstallEngine
        {
            public static void RunInstall(
                string installDir,
                bool createDesktopShortcut,
                bool createStartMenuShortcut,
                Action<int, string> onProgress)
            {
                Action<int, string> report = (pct, msg) =>
                {
                    if (onProgress != null) onProgress(pct, msg);
                };

                report(10, "Se pregătește directorul de instalare...");
                Directory.CreateDirectory(installDir);

                // Stop any running Boundle.exe cleanly before overwriting
                foreach (var proc in Process.GetProcessesByName("Boundle"))
                {
                    try
                    {
                        proc.Kill();
                        proc.WaitForExit(2000);
                    }
                    catch { }
                }

                report(30, "Se extrag fișierele aplicației Boundle (x64)...");
                var asm = Assembly.GetExecutingAssembly();
                using (Stream resStream = asm.GetManifestResourceStream(PayloadResourceName))
                {
                    if (resStream == null)
                    {
                        throw new InvalidOperationException("Pachetul intern al aplicației lipsește din installer.");
                    }

                    using (var archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                    {
                        int total = Math.Max(1, archive.Entries.Count);
                        int idx = 0;
                        foreach (var entry in archive.Entries)
                        {
                            idx++;
                            string destPath = Path.Combine(installDir, entry.FullName);
                            if (string.IsNullOrEmpty(entry.Name))
                            {
                                Directory.CreateDirectory(destPath);
                                continue;
                            }
                            string parent = Path.GetDirectoryName(destPath);
                            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                            entry.ExtractToFile(destPath, true);
                            int pct = 30 + (int)((idx * 45.0) / total);
                            report(pct, "Instalare: " + entry.Name);
                        }
                    }
                }

                string exePath = Path.Combine(installDir, "Boundle.exe");
                string icoPath = Path.Combine(installDir, "Boundle.ico");

                report(80, "Se creează uninstaller-ul...");
                string uninstallBat = Path.Combine(installDir, "Uninstall.bat");
                WriteUninstallerScript(uninstallBat, installDir);

                if (createDesktopShortcut)
                {
                    report(86, "Se creează scurtătura pe Desktop...");
                    string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    CreateShortcut(Path.Combine(desktop, AppName + ".lnk"), exePath, installDir, icoPath);
                }

                if (createStartMenuShortcut)
                {
                    report(92, "Se adaugă în Start Menu...");
                    string startMenuDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                        AppName);
                    Directory.CreateDirectory(startMenuDir);
                    CreateShortcut(Path.Combine(startMenuDir, AppName + ".lnk"), exePath, installDir, icoPath);
                    CreateShortcut(
                        Path.Combine(startMenuDir, "Dezinstalează Boundle.lnk"),
                        uninstallBat,
                        installDir,
                        icoPath);
                }

                report(96, "Se înregistrează în Windows Apps & Features...");
                RegisterUninstallEntry(installDir, exePath, icoPath, uninstallBat);

                report(100, "Instalare completă!");
            }

            private static void WriteUninstallerScript(string batPath, string installDir)
            {
                string desktopLnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    AppName + ".lnk");
                string startMenuDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    AppName);

                string script =
                    "@echo off\r\n" +
                    "echo Dezinstalare Boundle...\r\n" +
                    "taskkill /IM Boundle.exe /F >nul 2>&1\r\n" +
                    "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Boundle\" /f >nul 2>&1\r\n" +
                    "if exist \"" + desktopLnk + "\" del /F /Q \"" + desktopLnk + "\" >nul 2>&1\r\n" +
                    "if exist \"" + startMenuDir + "\" rmdir /S /Q \"" + startMenuDir + "\" >nul 2>&1\r\n" +
                    "echo Boundle a fost dezinstalat.\r\n" +
                    "start /b \"\" cmd /c \"ping 127.0.0.1 -n 2 >nul & rmdir /S /Q \\\"" + installDir + "\\\"\"\r\n" +
                    "exit /b 0\r\n";

                File.WriteAllText(batPath, script);
            }

            private static void CreateShortcut(string lnkPath, string targetPath, string workingDir, string iconPath)
            {
                try
                {
                    Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                    if (shellType == null) return;
                    dynamic shell = Activator.CreateInstance(shellType);
                    dynamic shortcut = shell.CreateShortcut(lnkPath);
                    shortcut.TargetPath = targetPath;
                    shortcut.WorkingDirectory = workingDir;
                    shortcut.Description = "Boundle Desktop";
                    if (File.Exists(iconPath))
                    {
                        shortcut.IconLocation = iconPath + ",0";
                    }
                    shortcut.Save();
                }
                catch
                {
                    // Ignore COM shortcut errors
                }
            }

            private static void RegisterUninstallEntry(
                string installDir,
                string exePath,
                string icoPath,
                string uninstallBat)
            {
                try
                {
                    using (var key = Registry.CurrentUser.CreateSubKey(
                        @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Boundle"))
                    {
                        if (key == null) return;
                        key.SetValue("DisplayName", AppName);
                        key.SetValue("DisplayVersion", AppVersion);
                        key.SetValue("Publisher", Publisher);
                        key.SetValue("InstallLocation", installDir);
                        key.SetValue("DisplayIcon", File.Exists(icoPath) ? icoPath : exePath);
                        key.SetValue("UninstallString", "\"" + uninstallBat + "\"");
                        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
                catch
                {
                    // Ignore registry errors
                }
            }
        }

        internal sealed class SetupForm : Form
        {
            private readonly TextBox _dirBox;
            private readonly CheckBox _chkDesktop;
            private readonly CheckBox _chkStartMenu;
            private readonly CheckBox _chkLaunch;
            private readonly ProgressBar _progressBar;
            private readonly Label _statusLabel;
            private readonly Button _installBtn;
            private readonly Button _browseBtn;
            private readonly Button _cancelBtn;
            private bool _installed;

            public SetupForm(string defaultDir)
            {
                AutoScaleDimensions = new SizeF(96f, 96f);
                AutoScaleMode = AutoScaleMode.Dpi;
                Text = "Boundle Setup (Windows x64)";
                ClientSize = new Size(520, 385);
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                StartPosition = FormStartPosition.CenterScreen;
                BackColor = Color.FromArgb(246, 245, 239); // #F6F5EF
                ForeColor = Color.FromArgb(20, 20, 20);    // #141414

                try
                {
                    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                }
                catch { }

                var headerPanel = new Panel
                {
                    Dock = DockStyle.Top,
                    Height = 84,
                    BackColor = Color.White,
                    Padding = new Padding(24, 18, 24, 14)
                };

                var titleLabel = new Label
                {
                    Text = "Boundle",
                    Font = new Font("Segoe UI", 18f, FontStyle.Bold),
                    ForeColor = Color.FromArgb(20, 20, 20),
                    AutoSize = true,
                    Location = new Point(24, 16)
                };

                var subLabel = new Label
                {
                    Text = "Instalare aplicație Windows x64 · v1.0.0",
                    Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
                    ForeColor = Color.FromArgb(98, 98, 94),
                    AutoSize = true,
                    Location = new Point(26, 50)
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
                    Text = "Folder de instalare:",
                    Font = new Font("Segoe UI", 9f, FontStyle.Bold),
                    Location = new Point(26, 104),
                    AutoSize = true
                };
                Controls.Add(dirLabel);

                _dirBox = new TextBox
                {
                    Text = defaultDir,
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(26, 126),
                    Width = 378
                };
                Controls.Add(_dirBox);

                _browseBtn = new Button
                {
                    Text = "Alege...",
                    Font = new Font("Segoe UI", 9f),
                    Location = new Point(412, 125),
                    Size = new Size(82, 26),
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

                _chkDesktop = new CheckBox
                {
                    Text = "Creează scurtătură pe Desktop",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(26, 170),
                    AutoSize = true
                };
                Controls.Add(_chkDesktop);

                _chkStartMenu = new CheckBox
                {
                    Text = "Adaugă în Start Menu și Apps & Features",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(26, 198),
                    AutoSize = true
                };
                Controls.Add(_chkStartMenu);

                _chkLaunch = new CheckBox
                {
                    Text = "Pornește Boundle imediat după instalare",
                    Checked = true,
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(26, 226),
                    AutoSize = true
                };
                Controls.Add(_chkLaunch);

                _statusLabel = new Label
                {
                    Text = "Gata de instalare (fără privilegii de administrator necesare).",
                    Font = new Font("Segoe UI", 8.8f),
                    ForeColor = Color.FromArgb(98, 98, 94),
                    Location = new Point(26, 268),
                    Size = new Size(468, 20)
                };
                Controls.Add(_statusLabel);

                _progressBar = new ProgressBar
                {
                    Location = new Point(26, 292),
                    Size = new Size(468, 16),
                    Minimum = 0,
                    Maximum = 100,
                    Value = 0
                };
                Controls.Add(_progressBar);

                _cancelBtn = new Button
                {
                    Text = "Anulează",
                    Font = new Font("Segoe UI", 9.5f),
                    Location = new Point(296, 332),
                    Size = new Size(92, 34),
                    BackColor = Color.White,
                    FlatStyle = FlatStyle.Flat
                };
                _cancelBtn.FlatAppearance.BorderColor = Color.FromArgb(215, 214, 206);
                _cancelBtn.Click += (s, e) => Close();
                Controls.Add(_cancelBtn);

                _installBtn = new Button
                {
                    Text = "Instalează",
                    Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                    Location = new Point(396, 332),
                    Size = new Size(98, 34),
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
                    if (_chkLaunch.Checked)
                    {
                        string exePath = Path.Combine(_dirBox.Text.Trim(), "Boundle.exe");
                        if (File.Exists(exePath))
                        {
                            try
                            {
                                Process.Start(new ProcessStartInfo(exePath)
                                {
                                    WorkingDirectory = _dirBox.Text.Trim(),
                                    UseShellExecute = true
                                });
                            }
                            catch { }
                        }
                    }
                    Close();
                    return;
                }

                string targetDir = _dirBox.Text.Trim();
                if (string.IsNullOrWhiteSpace(targetDir))
                {
                    MessageBox.Show(this, "Alege un folder valid de instalare.", "Boundle Setup",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                _installBtn.Enabled = false;
                _browseBtn.Enabled = false;
                _dirBox.Enabled = false;
                _chkDesktop.Enabled = false;
                _chkStartMenu.Enabled = false;
                _cancelBtn.Enabled = false;

                bool desktop = _chkDesktop.Checked;
                bool startMenu = _chkStartMenu.Checked;

                try
                {
                    await Task.Run(() =>
                    {
                        InstallEngine.RunInstall(targetDir, desktop, startMenu, (pct, msg) =>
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
                    MessageBox.Show(this, "Instalarea a eșuat:\n" + ex.Message, "Boundle Setup",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    _installBtn.Enabled = true;
                    _browseBtn.Enabled = true;
                    _dirBox.Enabled = true;
                    _chkDesktop.Enabled = true;
                    _chkStartMenu.Enabled = true;
                    _cancelBtn.Enabled = true;
                }
            }
        }
    }
}
