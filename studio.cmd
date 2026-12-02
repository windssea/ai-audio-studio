@echo off
setlocal
"%~dp0.venv\Scripts\python.exe" "%~dp0scripts\studio.py" %*
exit /b %ERRORLEVEL%
