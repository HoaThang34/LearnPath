@echo off
chcp 65001 >nul

set "ROOT=%~dp0"

echo [1/3] Build frontend (ban production, tai nhanh qua ngrok)...
pushd "%ROOT%frontend"
call npm run build
if errorlevel 1 (
  echo Build frontend that bai.
  popd
  pause
  exit /b 1
)
popd

echo [2/3] Khoi dong backend va frontend preview...
start "" /b cmd /c "cd /d "%ROOT%backend" && npm start"
start "" /b cmd /c "cd /d "%ROOT%frontend" && npm run preview"

echo [3/3] Mo ngrok...
ngrok http 5173
