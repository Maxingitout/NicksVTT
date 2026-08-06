@echo off
setlocal
title Nick's VTT Launcher
cd /d "%~dp0"

set "CLOUDFLARED_EXE=C:\cloudflared\cloudflared.exe"
set "TUNNEL_CONFIG=%~dp0cloudflared-config.yml"
set "TUNNEL_PID=%~dp0.cloudflared.pid"
set "TUNNEL_LOG_DIR=%~dp0logs"

echo [1/4] Checking required programs...
where docker >nul 2>&1
if errorlevel 1 (
  echo ERROR: Docker was not found. Start or install Docker Desktop, then try again.
  pause
  exit /b 1
)
if not exist "%CLOUDFLARED_EXE%" (
  echo ERROR: cloudflared was not found at %CLOUDFLARED_EXE%.
  pause
  exit /b 1
)
if not exist "%TUNNEL_CONFIG%" (
  echo ERROR: Tunnel configuration is missing: %TUNNEL_CONFIG%
  pause
  exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
  echo Docker Desktop is not running. Attempting to start it...
  if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
  for /l %%I in (1,1,60) do (
    docker info >nul 2>&1 && goto docker_ready
    timeout /t 2 /nobreak >nul
  )
  echo ERROR: Docker did not become ready within two minutes.
  pause
  exit /b 1
)

:docker_ready
echo [2/4] Starting the live-update VTT containers...
docker compose -f docker-compose.live.yml up -d --build
if errorlevel 1 (
  echo ERROR: Docker could not start the live-update VTT.
  pause
  exit /b 1
)

echo [3/4] Waiting for http://127.0.0.1:8080 ...
for /l %%I in (1,1,30) do (
  curl.exe --fail --silent --output NUL http://127.0.0.1:8080/ && goto vtt_ready
  timeout /t 1 /nobreak >nul
)
echo ERROR: The VTT containers started, but the website did not respond.
pause
exit /b 1

:vtt_ready

echo [4/4] Starting the Cloudflare tunnel...
if exist "%TUNNEL_PID%" (
  powershell.exe -NoProfile -Command "$id=Get-Content -LiteralPath '%TUNNEL_PID%' -ErrorAction SilentlyContinue; $process=Get-Process -Id $id -ErrorAction SilentlyContinue; if ($process -and $process.Path -eq '%CLOUDFLARED_EXE%') { Stop-Process -Id $process.Id -Force }"
  del /q "%TUNNEL_PID%" >nul 2>&1
)
tasklist /FI "IMAGENAME eq cloudflared.exe" 2>nul | find /I "cloudflared.exe" >nul
if not errorlevel 1 (
  echo Stopping the older Cloudflared Windows service...
  powershell.exe -NoProfile -Command "Start-Process sc.exe -Verb RunAs -ArgumentList 'stop Cloudflared' -Wait"
  for /l %%I in (1,1,15) do (
    tasklist /FI "IMAGENAME eq cloudflared.exe" 2^>nul | find /I "cloudflared.exe" ^>nul || goto old_tunnel_stopped
    timeout /t 1 /nobreak >nul
  )
  echo ERROR: The existing Cloudflared process could not be stopped.
  pause
  exit /b 2
)

:old_tunnel_stopped
if not exist "%TUNNEL_LOG_DIR%" mkdir "%TUNNEL_LOG_DIR%"
powershell.exe -NoProfile -Command "$process=Start-Process -FilePath '%CLOUDFLARED_EXE%' -ArgumentList @('tunnel','--config','%TUNNEL_CONFIG%','run') -WindowStyle Hidden -RedirectStandardOutput '%TUNNEL_LOG_DIR%\cloudflared-output.log' -RedirectStandardError '%TUNNEL_LOG_DIR%\cloudflared-error.log' -PassThru; Set-Content -LiteralPath '%TUNNEL_PID%' -Value $process.Id"
if errorlevel 1 (
  echo ERROR: The Cloudflare tunnel could not be started.
  pause
  exit /b 3
)
timeout /t 3 /nobreak >nul
start "" "https://vtt.nicks-vtt.com"

echo.
echo VTT launched successfully.
echo Local:  http://localhost:8080
echo Public: https://vtt.nicks-vtt.com
echo The Cloudflare tunnel is running silently in the background.
echo Webpage and server code changes are watched automatically.
echo Tunnel logs: %TUNNEL_LOG_DIR%
exit /b 0
