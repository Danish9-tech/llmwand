@echo off
setlocal
cd /d "%~dp0\.."

echo Starting LLMWand Middle Bridge...
start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:4100"

if exist "dist\server.js" (
  node dist\server.js
) else (
  npm run start
)
