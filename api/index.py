import os
os.environ.setdefault("REALITY_OS_DB_PATH", "/tmp/spatial_memory.db")
from backend.main import app, db, tracker
from backend.vision_engine import run_benchmark_180_frames
if not db.get_objects():
    run_benchmark_180_frames(db, tracker)
