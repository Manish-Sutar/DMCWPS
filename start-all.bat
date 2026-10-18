@echo off
REM Opens three windows: ML service, backend, frontend. Run setup steps from README.md once first.
start "DMWPS ML" cmd /k "cd /d %~dp0ml-service && call venv\Scripts\activate && uvicorn app:app --host 127.0.0.1 --port 8000"
start "DMWPS Backend" cmd /k "cd /d %~dp0backend && npm start"
start "DMWPS Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"
