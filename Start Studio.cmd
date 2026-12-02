@echo off
setlocal
cd /d "%~dp0"
set "studioShell=powershell.exe"
where pwsh.exe >nul 2>nul
if not errorlevel 1 set "studioShell=pwsh.exe"
"%studioShell%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
set "studioExit=%ERRORLEVEL%"
if not "%studioExit%"=="0" if "%~1"=="" pause
exit /b %studioExit%
