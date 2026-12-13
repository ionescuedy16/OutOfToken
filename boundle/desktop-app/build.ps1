$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $scriptDir
$outDir = Join-Path $scriptDir "dist\Boundle"
$wv2Source = "C:\Users\Erik\AppData\Local\Programs\CanvasGate Studio"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $csc)) {
  throw "csc.exe not found at $csc"
}
if (-not (Test-Path (Join-Path $wv2Source "Microsoft.Web.WebView2.WinForms.dll"))) {
  throw "WebView2 runtime DLLs not found in $wv2Source"
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null

# Copy WebView2 DLLs
foreach ($dll in @(
  "Microsoft.Web.WebView2.Core.dll",
  "Microsoft.Web.WebView2.WinForms.dll",
  "WebView2Loader.dll"
)) {
  Copy-Item (Join-Path $wv2Source $dll) -Destination (Join-Path $outDir $dll) -Force
}

# Copy app config
Copy-Item (Join-Path $scriptDir "Boundle.exe.config") -Destination (Join-Path $outDir "Boundle.exe.config") -Force

# Generate crisp 256x256 Boundle.ico from public/boundle-logo.png for High-DPI (2.5K/4K) screens
$logoPng = Join-Path $rootDir "public\boundle-logo.png"
$icoPath = Join-Path $outDir "Boundle.ico"
if (Test-Path $logoPng) {
  Add-Type -AssemblyName System.Drawing
  $src = [System.Drawing.Image]::FromFile($logoPng)
  $bmp = New-Object System.Drawing.Bitmap 256, 256
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::FromArgb(246, 245, 239))
  $ratio = [Math]::Min(220.0 / $src.Width, 220.0 / $src.Height)
  $w = [int]($src.Width * $ratio)
  $h = [int]($src.Height * $ratio)
  $g.DrawImage($src, [int]((256 - $w) / 2), [int]((256 - $h) / 2), $w, $h)
  $g.Dispose()
  $src.Dispose()

  # Write single-frame 256x256 PNG-encoded ICO (width/height = 0 means 256 in ICO spec)
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngBytes = $ms.ToArray()
  $ms.Dispose()
  $bmp.Dispose()

  $fs = [System.IO.File]::Create($icoPath)
  $bw = New-Object System.IO.BinaryWriter($fs)
  $bw.Write([UInt16]0)        # reserved
  $bw.Write([UInt16]1)        # ICO type
  $bw.Write([UInt16]1)        # 1 image
  $bw.Write([byte]0)          # width (0 = 256px)
  $bw.Write([byte]0)          # height (0 = 256px)
  $bw.Write([byte]0)          # colors
  $bw.Write([byte]0)          # reserved
  $bw.Write([UInt16]1)        # planes
  $bw.Write([UInt16]32)       # bpp
  $bw.Write([UInt32]$pngBytes.Length)
  $bw.Write([UInt32]22)       # offset
  $bw.Write($pngBytes)
  $bw.Close()
  $fs.Close()
}

$exePath = Join-Path $outDir "Boundle.exe"
$wvCore = Join-Path $outDir "Microsoft.Web.WebView2.Core.dll"
$wvWinForms = Join-Path $outDir "Microsoft.Web.WebView2.WinForms.dll"
$manifestPath = Join-Path $scriptDir "app.manifest"

$args = @(
  "/nologo",
  "/target:winexe",
  "/platform:x64",
  "/optimize+",
  "/out:$exePath",
  "/r:System.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  "/r:$wvCore",
  "/r:$wvWinForms",
  (Join-Path $scriptDir "Program.cs")
)
if (Test-Path $icoPath) {
  $args += "/win32icon:$icoPath"
}
if (Test-Path $manifestPath) {
  $args += "/win32manifest:$manifestPath"
}

& $csc @args
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

Write-Output "Built native Windows desktop app: $exePath"
Get-ChildItem $outDir | Select-Object Name, Length | Format-Table -AutoSize
