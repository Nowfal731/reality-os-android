@echo off
echo Starting REALITY OS Full-Stack Server (FastAPI + SQLite + Web HUD)...
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8765
pause
