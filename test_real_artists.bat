@echo off
setlocal EnableDelayedExpansion

cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] Python virtualenv not found at ".venv\Scripts\python.exe".
    pause
    exit /b 1
)

echo Checking if backend is running on http://127.0.0.1:8000 ...
powershell -NoProfile -Command "try { $null = Invoke-RestMethod 'http://127.0.0.1:8000/api/health'; exit 0 } catch { exit 1 }"
if errorlevel 1 (
    echo Backend is not running. Starting CROWDOS in LIVE mode first...
    call "%~dp0start.bat"
    echo Waiting 5 seconds for backend to become ready...
    timeout /t 5 /nobreak >nul
)

set "ARTISTS=%~1"
if "%ARTISTS%"=="" (
    set /p "ARTISTS=Enter real artists separated by commas (default: BTS, Dua Lipa, Fred again..): "
)
if "%ARTISTS%"=="" set "ARTISTS=BTS, Dua Lipa, Fred again.."

echo.
echo ========================================================================
echo  Testing CROWDOS Live Search for: %ARTISTS%
echo ========================================================================
echo.

powershell -NoProfile -Command ^
  "$names = '%ARTISTS%'.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' }; " ^
  "foreach ($name in $names) { " ^
  "  Write-Host ('--- Searching: ' + $name + ' ---') -ForegroundColor Cyan; " ^
  "  $q = [uri]::EscapeDataString($name); " ^
  "  try { " ^
  "    $res = Invoke-RestMethod -Method Get -Uri ('http://127.0.0.1:8000/api/artists/search?name=' + $q); " ^
  "    $res.candidates | Select-Object -First 3 name, country, kind, disambiguation, id | Format-Table -AutoSize " ^
  "  } catch { Write-Host ('Error: ' + $_.Exception.Message) -ForegroundColor Red } " ^
  "}"

echo Open http://localhost:5173/#optimizer to select these real artists and optimize your lineup directly!
pause
endlocal
