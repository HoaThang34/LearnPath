@echo off
chcp 65001 >nul

set "ROOT=%~dp0"

start "" /b cmd /c "cd /d "%ROOT%backend" && npm run dev"
start "" /b cmd /c "cd /d "%ROOT%frontend" && npm run dev"
ngrok http 5173