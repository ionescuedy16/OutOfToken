$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$boundleDir = Split-Path -Parent $scriptDir
$repoRoot = Split-Path -Parent $boundleDir
$distDir = Join-Path $scriptDir "dist"
$stageDir = Join-Path $distDir "suite-staging"
$payloadZip = Join-Path $distDir "suite-payload.zip"
$stubExe = Join-Path $distDir "SuiteSetupStub.exe"
$finalExe = Join-Path $distDir "BoundleSuiteSetup-x64.exe"
$cgStudioSrc = "C:\Users\Erik\AppData\Local\Programs\CanvasGate Studio"
$cgExamplesSrc = "C:\Users\Erik\Documents\ChatGPT\logiobs\examples\vault"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $cgStudioSrc)) {
  throw "CanvasGate Studio not found at $cgStudioSrc"
}

# Helper to copy directory cleanly excluding heavy/secret/cache directories
function Copy-CleanTree {
  param(
    [string]$Source,
    [string]$Destination,
    [string[]]$ExcludeDirs = @("node_modules", ".git", ".venv", "__pycache__", ".pytest_cache", "target", ".bundleforge", ".canvasgate", "suite-staging"),
    [string[]]$ExcludeFiles = @(".env", ".env.local", "*.log", "suite-payload.zip", "BoundleSuiteSetup-x64.exe", "SuiteSetupStub.exe")
  )
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  $args = @($Source, $Destination, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NC", "/NS", "/NP")
  if ($ExcludeDirs.Count -gt 0) { $args += "/XD"; $args += $ExcludeDirs }
  if ($ExcludeFiles.Count -gt 0) { $args += "/XF"; $args += $ExcludeFiles }
  & robocopy @args | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "robocopy failed ($LASTEXITCODE) copying $Source -> $Destination"
  }
}

Write-Output "=== [1/5] Preparing clean suite staging folder ==="
if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

# 1. Native High-DPI Boundle.exe + WebView2 DLLs + Boundle.ico
Write-Output "=== [2/5] Staging Boundle Native App, Web Apps, Backend & Data ==="
Copy-CleanTree -Source (Join-Path $distDir "Boundle") -Destination (Join-Path $stageDir "Boundle")

# 2. Full Boundle + Boundle GO + CanvasGate-BundleForge (clean, no node_modules, no .env.local, no runtime logs)
Copy-CleanTree `
  -Source $boundleDir `
  -Destination (Join-Path $stageDir "app\boundle") `
  -ExcludeDirs @("node_modules", ".git", ".bundleforge", ".canvasgate", "target", "suite-staging", "src-tauri") `
  -ExcludeFiles @(".env", ".env.local", "*.log", "BoundleSuiteSetup-x64.exe", "suite-payload.zip", "SuiteSetupStub.exe")

# 3. Backend (FastAPI Research, Pareto Optimizer, NIBIRU 3D Digital Twin) + Data
if (Test-Path (Join-Path $repoRoot "backend")) {
  Copy-CleanTree -Source (Join-Path $repoRoot "backend") -Destination (Join-Path $stageDir "app\backend")
}
if (Test-Path (Join-Path $repoRoot "data")) {
  Copy-CleanTree -Source (Join-Path $repoRoot "data") -Destination (Join-Path $stageDir "app\data")
}

# 4. Complete CanvasGate Studio Desktop App + Portable Python 3.14 Engine
Write-Output "=== [3/5] Staging CanvasGate Studio + Portable Python 3.14 Engine ==="
Copy-CleanTree `
  -Source $cgStudioSrc `
  -Destination (Join-Path $stageDir "CanvasGate Studio") `
  -ExcludeDirs @("__pycache__") `
  -ExcludeFiles @("Uninstall.exe")

# 5. Unified Self-Contained CanvasGate Vault (ALL Boundle workflows + input/idea.md + context/ + Examples/ at root of workflows/)
Write-Output "=== [4/5] Staging Unified CanvasGate Workflows Vault (Zero-Import Ready) ==="
Copy-CleanTree `
  -Source (Join-Path $boundleDir "canvasgate-bundleforge") `
  -Destination (Join-Path $stageDir "workflows") `
  -ExcludeDirs @(".canvasgate", "__pycache__")

if (Test-Path $cgExamplesSrc) {
  Copy-CleanTree `
    -Source $cgExamplesSrc `
    -Destination (Join-Path $stageDir "workflows\Examples") `
    -ExcludeDirs @(".canvasgate", "Runs", "__pycache__")
}

# Compress staged suite into suite-payload.zip
Write-Output "=== [5/5] Compressing suite payload & compiling BoundleSuiteSetup-x64.exe ==="
if (Test-Path $payloadZip) { Remove-Item $payloadZip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stageDir,
  $payloadZip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

$icoPath = Join-Path $distDir "Boundle\Boundle.ico"
$manifestPath = Join-Path $scriptDir "app.manifest"
$cscArgs = @(
  "/nologo",
  "/target:winexe",
  "/platform:x64",
  "/optimize+",
  "/out:$stubExe",
  "/r:System.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  "/r:System.IO.Compression.dll",
  "/r:System.IO.Compression.FileSystem.dll",
  "/r:Microsoft.CSharp.dll",
  (Join-Path $scriptDir "SuiteSetup.cs")
)
if (Test-Path $icoPath) { $cscArgs += "/win32icon:$icoPath" }
if (Test-Path $manifestPath) { $cscArgs += "/win32manifest:$manifestPath" }

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed compiling SuiteSetup.cs ($LASTEXITCODE)"
}

# Assemble final self-extracting EXE: [SuiteSetupStub.exe][suite-payload.zip][Int64 offset][ASCII "BNDLZIP1"]
if (Test-Path $finalExe) { Remove-Item $finalExe -Force }
$outStream = [System.IO.File]::Create($finalExe)
try {
  $stubBytes = [System.IO.File]::ReadAllBytes($stubExe)
  $outStream.Write($stubBytes, 0, $stubBytes.Length)
  [Int64]$payloadOffset = $outStream.Position

  $zipStream = [System.IO.File]::OpenRead($payloadZip)
  try {
    $zipStream.CopyTo($outStream)
  } finally {
    $zipStream.Dispose()
  }

  $offsetBytes = [BitConverter]::GetBytes($payloadOffset)
  $magicBytes = [System.Text.Encoding]::ASCII.GetBytes("BNDLZIP1")
  $outStream.Write($offsetBytes, 0, 8)
  $outStream.Write($magicBytes, 0, 8)
} finally {
  $outStream.Dispose()
}

# Cleanup staging intermediates
Remove-Item $stageDir -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $payloadZip -Force -ErrorAction SilentlyContinue
Remove-Item $stubExe -Force -ErrorAction SilentlyContinue

# Also copy to workspace root for immediate 1-click access
Copy-Item $finalExe "c:\Users\Erik\Documents\ChatGPT\hackstage\BoundleSuiteSetup-x64.exe" -Force

$info = Get-Item $finalExe
$mb = [Math]::Round($info.Length / 1MB, 2)
Write-Output "SUCCESS! Built All-in-One Windows x64 Suite Installer:"
Write-Output "  $finalExe ($mb MB)"
Write-Output "  c:\Users\Erik\Documents\ChatGPT\hackstage\BoundleSuiteSetup-x64.exe ($mb MB)"
