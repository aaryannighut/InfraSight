@echo off
echo ========================================================
echo Starting INFRASIGHT FastAPI Backend on https://localhost:8000
echo ========================================================
cd /d "%~dp0backend"
.\.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000 --ssl-keyfile key.pem --ssl-certfile cert.pem
pause
