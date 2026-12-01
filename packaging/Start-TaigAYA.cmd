@echo off
setlocal
"%~dp0runtime\node.exe" --use-system-ca --disable-warning=ExperimentalWarning --env-file="%~dp0taigaya.env" "%~dp0server.js"
set "TAIGAYA_EXIT=%ERRORLEVEL%"
if not "%TAIGAYA_EXIT%"=="0" pause
exit /b %TAIGAYA_EXIT%
