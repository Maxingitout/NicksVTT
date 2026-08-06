@echo off
setlocal
title Stop Nick's VTT
cd /d "%~dp0"

if exist ".cloudflared.pid" (
  powershell.exe -NoProfile -Command "$id=Get-Content -LiteralPath '.cloudflared.pid' -ErrorAction SilentlyContinue; $process=Get-Process -Id $id -ErrorAction SilentlyContinue; if ($process -and $process.Path -eq 'C:\cloudflared\cloudflared.exe') { Stop-Process -Id $process.Id -Force }"
  del /q ".cloudflared.pid" >nul 2>&1
)

docker compose -f docker-compose.live.yml down
if errorlevel 1 (
  echo The Docker containers could not be stopped.
  pause
  exit /b 1
)

echo The VTT containers and background tunnel have been stopped.
pause
