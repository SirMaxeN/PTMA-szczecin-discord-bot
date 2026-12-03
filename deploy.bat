@echo off
setlocal
echo This deploys the current project files to the configured production bot.
choice /C YN /N /M "Deploy to production? [Y/N] "
if errorlevel 2 goto cancelled
if not errorlevel 1 goto cancelled

"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "%~dp0scripts\deploy.ps1"
set "deploy_exit=%ERRORLEVEL%"
if not "%deploy_exit%"=="0" echo Deployment did not complete successfully. See the output above.
pause
exit /b %deploy_exit%

:cancelled
echo Deployment cancelled.
exit /b 0
