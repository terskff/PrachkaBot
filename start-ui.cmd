@echo off
setlocal
cd /d "%~dp0"
set "LAUNDRY_NODE=node"
where node >nul 2>nul
if errorlevel 1 (
  set "LAUNDRY_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
)
if not exist "node_modules\vite\bin\vite.js" (
  echo Dependencies are missing. Install them with npm ci first.
  pause
  exit /b 1
)
echo Local UI preview: http://127.0.0.1:5175/
echo No deployment. Press Ctrl+C to stop.
"%LAUNDRY_NODE%" scripts\start-local.mjs
if errorlevel 1 pause
