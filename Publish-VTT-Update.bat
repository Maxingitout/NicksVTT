@echo off
setlocal EnableExtensions
title Nick's VTT guided release
cd /d "%~dp0"

:menu
cls
echo ============================================================
echo                 Nick's VTT guided release
echo ============================================================
echo  1. Check Git, live server, and update feed only
echo  2. Publish patch update  (0.6.0 to 0.6.1)
echo  3. Publish minor update  (0.6.0 to 0.7.0)
echo  4. Publish major update  (0.6.0 to 1.0.0)
echo  5. Publish a version number I choose
echo  6. Retry publishing the already built installer
echo  7. Exit
echo.
choice /C 1234567 /N /M "Choose an option [1-7]: "
set "selection=%errorlevel%"
if "%selection%"=="7" exit /b 0
if "%selection%"=="1" set "mode=check"
if "%selection%"=="2" set "mode=patch"
if "%selection%"=="3" set "mode=minor"
if "%selection%"=="4" set "mode=major"
if "%selection%"=="5" set "mode=custom"
if "%selection%"=="6" set "mode=retry"
set "requestedVersion="
if "%selection%"=="5" set /P "requestedVersion=Enter version (for example 0.6.1): "
set "VTT_REQUESTED_VERSION=%requestedVersion%"
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\publish-vtt-update.ps1" -Mode "%mode%"
set "result=%errorlevel%"
echo.
if not "%result%"=="0" echo Release stopped. Review the message above.
pause
goto menu
