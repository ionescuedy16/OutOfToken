# Stops the processes started by start-dev.ps1 (and their child processes).
$root = Split-Path -Parent $PSScriptRoot
$pidFile = "$root\.logs\pids.txt"
if (-not (Test-Path $pidFile)) { Write-Output 'No pids file; nothing to stop.'; exit 0 }
foreach ($p in Get-Content $pidFile) {
  if ($p -match '^\d+$') { & taskkill.exe /PID $p /T /F 2>$null | Out-Null }
}
Remove-Item $pidFile
Write-Output 'Stopped.'
