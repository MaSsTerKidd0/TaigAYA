@echo off
setlocal
"%~dp0runtime\node.exe" "%~dp0docker\taiga-local.cjs" %*
set "TAIGAYA_EXIT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %TAIGAYA_EXIT%
