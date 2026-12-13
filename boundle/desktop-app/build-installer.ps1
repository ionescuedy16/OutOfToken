$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $scriptDir
$appDistDir = Join-Path $scriptDir "dist\Boundle"
$installerOut = Join-Path $scriptDir "dist\BoundleSetup-x64.exe"
$payloadZip = Join-Path $scriptDir "dist\payload.zip"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

# 1. Build the latest x64 Boundle.exe + WebView2 DLLs + Boundle.ico
& (Join-Path $scriptDir "build.ps1")
if ($LASTEXITCODE -ne 0) {
  throw "build.ps1 failed"
}

# 2. Save workspace path hint so installed Boundle.exe can auto-start Vite if needed
Set-Content -Path (Join-Path $appDistDir "workspace.path") -Value $rootDir -NoNewline -Encoding UTF8

# 3. Package dist\Boundle into payload.zip
if (Test-Path $payloadZip) { Remove-Item $payloadZip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $appDistDir,
  $payloadZip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

# 4. Compile single-file x64 Windows Setup Wizard with embedded payload.zip
$icoPath = Join-Path $appDistDir "Boundle.ico"
$manifestPath = Join-Path $scriptDir "app.manifest"
$args = @(
  "/nologo",
  "/target:winexe",
  "/platform:x64",
  "/optimize+",
  "/out:$installerOut",
  "/r:System.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  "/r:System.IO.Compression.dll",
  "/r:System.IO.Compression.FileSystem.dll",
  "/r:Microsoft.CSharp.dll",
  "/resource:$payloadZip,Boundle.payload.zip",
  (Join-Path $scriptDir "Setup.cs")
)
if (Test-Path $icoPath) {
  $args += "/win32icon:$icoPath"
}
if (Test-Path $manifestPath) {
  $args += "/win32manifest:$manifestPath"
}

& $csc @args
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed building BoundleSetup-x64.exe with exit code $LASTEXITCODE"
}

Remove-Item $payloadZip -Force -ErrorAction SilentlyContinue

Write-Output "Built Windows x64 Setup Installer: $installerOut"
Get-Item $installerOut | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize
