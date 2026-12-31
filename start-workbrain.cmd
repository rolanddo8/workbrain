@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22.13 or newer is required. Install Node.js, then reopen this file.
  pause
  exit /b 1
)
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:8787"
node server.mjs
pause
