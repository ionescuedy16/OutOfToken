@echo off
setlocal EnableDelayedExpansion

cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] Python virtualenv not found at ".venv\Scripts\python.exe".
    echo Run: python -m venv .venv ^&^& .venv\Scripts\python.exe -m pip install -r backend\requirements.txt
    pause
    exit /b 1
)

if not exist "frontend\node_modules" (
    echo [ERROR] Frontend dependencies not found at "frontend\node_modules".
    echo Run: npm.cmd --prefix frontend ci
    pause
    exit /b 1
)

REM Load optional .env file from project root (keys stay in backend process only)
if exist ".env" (
    echo Loading environment variables from .env ...
    for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
        set "line=%%A"
        if not "!line!"=="" if not "!line:~0,1!"=="#" (
            set "%%A=%%B"
        )
    )
)

REM Force live mode (real data)
set "CROWDOS_OFFLINE=0"
if "%CROWDOS_RESEARCH_CONTACT%"=="" set "CROWDOS_RESEARCH_CONTACT=crowdos-local@example.com"

echo Starting CROWDOS backend (LIVE MODE - real data) on http://127.0.0.1:8000 ...
start "CROWDOS Backend (LIVE)" cmd /k "cd /d ""%~dp0"" && .venv\Scripts\python.exe -m uvicorn backend.main:app --reload --reload-dir backend --host 127.0.0.1 --port 8000"

echo Starting CROWDOS frontend on http://localhost:5173 ...
start "CROWDOS Frontend" cmd /k "cd /d ""%~dp0"" && npm.cmd --prefix frontend run dev"

echo Waiting for servers to start...
timeout /t 3 /nobreak >nul
start "" "http://localhost:5173"

echo.
echo CROWDOS is starting in LIVE mode in separate windows. Close those windows to stop the servers.
endlocal
