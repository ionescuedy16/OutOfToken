# Starts the CROWDOS API (FastAPI, :8002) and the frontend dev server (Vite, :5175) in the background.
# Logs: .logs\api.*.log and .logs\web.*.log. Stop with scripts\stop-dev.ps1.
param([string]$EditorToken = $env:CROWDOS_EDITOR_TOKEN)
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force "$root\.logs" | Out-Null
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$env:PYTHONIOENCODING = 'utf-8'
if ($EditorToken) { $env:CROWDOS_EDITOR_TOKEN = $EditorToken }

$api = Start-Process -FilePath "$root\backend\.venv\Scripts\python.exe" `
  -ArgumentList '-m', 'uvicorn', 'crowdos.main:app', '--host', '127.0.0.1', '--port', '8002' `
  -WorkingDirectory "$root\backend" -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput "$root\.logs\api.out.log" -RedirectStandardError "$root\.logs\api.err.log"
$web = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npx.cmd vite --port 5175 --strictPort' `
  -WorkingDirectory "$root\frontend" -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput "$root\.logs\web.out.log" -RedirectStandardError "$root\.logs\web.err.log"
"$($api.Id)`n$($web.Id)" | Set-Content "$root\.logs\pids.txt"
Write-Output "API pid $($api.Id), web pid $($web.Id). Open http://localhost:5175"

