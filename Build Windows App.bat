@echo off
setlocal
cd /d "%~dp0"

where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to build the Windows application.
  echo Install Node.js 18 or newer, then double-click this file again.
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

if not exist "node_modules\electron-builder\package.json" (
  echo Installing build dependencies...
  call npm.cmd install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)

call npm.cmd run dist:win
if errorlevel 1 (
  echo.
  echo The Windows installer could not be built. Review the error above.
  pause
  exit /b 1
)

echo.
echo Windows installer created in the dist folder.
pause
