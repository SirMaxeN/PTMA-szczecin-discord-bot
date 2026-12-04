@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%~dp0scripts\rollback.ps1"
set "rollback_exit=%ERRORLEVEL%"
if not "%rollback_exit%"=="0" echo Rollback did not complete successfully. See the output above.
pause
exit /b %rollback_exit%
