@echo off
title Al-Ahad Enterprise
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and open this file again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Setting up for the first time. This needs the internet and can take a few minutes.
  call npm ci || goto failed
)
if not exist dist\index.html (
  call npm run build || goto failed
)
node scripts\launch.ts
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo The shop could not start. The reason is shown above.
pause
exit /b 1
