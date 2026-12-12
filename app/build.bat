@echo off
title Stage Command - build the installer
cd /d "%~dp0"
echo.
echo ==============================================
echo   Stage Command - building the Windows installer
echo ==============================================
echo.

where npm >nul 2>&1
if %errorlevel%==0 goto haveNode

echo Node.js was not found. Installing it now...
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
if %errorlevel% neq 0 (
  echo.
  echo Could not install Node.js automatically.
  echo Please install it from https://nodejs.org ^(the green LTS button^),
  echo then close this window and run this file again.
  pause
  exit /b 1
)
echo.
echo Node.js installed. Close this window and run build.bat again
echo so Windows picks it up.
pause
exit /b 0

:haveNode
echo Using:
call node -v
call npm -v
echo.
echo Step 1 of 2: downloading the build tools. This can take a few minutes.
call npm install electron@latest --save-dev
call npm install
if %errorlevel% neq 0 goto failed
call npm install-scripts approve electron >nul 2>&1
call npm install >nul 2>&1
echo.
echo Step 2 of 2: building the installer...
call npm run dist
if %errorlevel% neq 0 goto failed
echo.
echo ==============================================
echo   Done. Your installer is in the dist folder.
echo ==============================================
start "" "%~dp0dist"
pause
exit /b 0

:failed
echo.
echo The build did not finish.
echo If it mentioned symbolic links, close this window, right-click
echo build.bat and choose "Run as administrator", then try again.
pause
exit /b 1
