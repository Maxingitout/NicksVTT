@echo off
setlocal
set "publisher=%~dp0..\VTT-DnD-Docker\Publish-VTT-Update.bat"
if not exist "%publisher%" (
  echo Could not find the guided publisher at:
  echo %publisher%
  echo Keep the VTT App and VTT-DnD-Docker folders together under D:\Projects.
  pause
  exit /b 1
)
call "%publisher%"
exit /b %errorlevel%
