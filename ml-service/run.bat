@echo off
REM Starts the ML service on 127.0.0.1:8000 (run from the ml-service folder, venv activated)
uvicorn app:app --host 127.0.0.1 --port 8000
