"""
FastAPI Backend & Web HUD Server for REALITY OS.

Serves:
  - REST API endpoints (/api/health, /api/zones, /api/objects, /api/history,
    /api/logs, /api/query, /api/frame/sync, /api/simulator/run,
    /api/objects/{track_id}/toggle, /api/reset, /api/export)
  - Full-stack Frontend Web HUD & PWA assets from /frontend
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .database import SpatialMemoryDB
from .vision_engine import CentroidTracker, run_benchmark_180_frames

START_TIME = time.time()
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

db = SpatialMemoryDB()
tracker = CentroidTracker(db=db)

app = FastAPI(
    title="REALITY OS — Spatial Intelligence API",
    version="2.0.0",
    description="Full-stack Spatial Memory, Centroid Tracking, and Natural-Language Query Engine",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class DetectionItem(BaseModel):
    id: Optional[str] = None
    track_id: Optional[str] = None
    label: str
    x: float
    y: float
    w: float
    h: float
    conf: float = Field(default=0.90, ge=0.0, le=1.0)


class FrameSyncRequest(BaseModel):
    frame_idx: int = Field(default=0, ge=0)
    detections: List[DetectionItem] = Field(default_factory=list)


class QueryRequest(BaseModel):
    q: str = Field(..., min_length=1)


@app.on_event("startup")
def seed_initial_state() -> None:
    if not db.get_objects():
        run_benchmark_180_frames(db, tracker)


@app.get("/api/health")
def health() -> Dict[str, Any]:
    objs = db.get_objects()
    return {
        "status": "online",
        "engine": "REALITY OS FastAPI + OpenCV + SQLite",
        "database": db.db_path.name,
        "uptime_seconds": round(time.time() - START_TIME, 1),
        "tracked": len(objs),
        "active": sum(1 for o in objs if o["status"] == "ACTIVE"),
        "last_seen": sum(1 for o in objs if o["status"] == "LAST_SEEN"),
        "zones": len(db.get_zones()),
    }


@app.get("/api/zones")
def get_zones() -> Dict[str, Any]:
    return {"zones": db.get_zones()}


@app.get("/api/objects")
def get_objects() -> Dict[str, Any]:
    objs = db.get_objects()
    return {
        "tracked": len(objs),
        "active": sum(1 for o in objs if o["status"] == "ACTIVE"),
        "last_seen": sum(1 for o in objs if o["status"] == "LAST_SEEN"),
        "zones": len(db.get_zones()),
        "objects": objs,
    }


@app.get("/api/history")
def get_history(limit: int = Query(default=50, ge=1, le=500)) -> Dict[str, Any]:
    return {"history": db.get_history(limit=limit)}


@app.get("/api/logs")
def get_logs(limit: int = Query(default=50, ge=1, le=200)) -> Dict[str, Any]:
    return {"query_logs": db.get_query_logs(limit=limit)}


@app.get("/api/query")
def query_get(q: str = Query(..., min_length=1)) -> Dict[str, Any]:
    return db.query_natural_language(q)


@app.post("/api/query")
def query_post(payload: QueryRequest) -> Dict[str, Any]:
    return db.query_natural_language(payload.q)


@app.post("/api/frame/sync")
def sync_frame(payload: FrameSyncRequest) -> Dict[str, Any]:
    dets = [d.model_dump() for d in payload.detections]
    summary = tracker.update(dets, payload.frame_idx)
    return {
        **summary,
        "objects": db.get_objects(),
    }


@app.post("/api/simulator/run")
def run_simulator_benchmark() -> Dict[str, Any]:
    return run_benchmark_180_frames(db, tracker)


@app.post("/api/objects/{track_id}/toggle")
def toggle_object(track_id: str) -> Dict[str, Any]:
    updated = db.toggle_object_status(track_id)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Track ID {track_id} not found")
    return {"object": updated, "objects": db.get_objects()}


@app.post("/api/reset")
def reset_database() -> Dict[str, Any]:
    db.reset()
    tracker.clear_trails()
    return {"status": "reset", "objects": []}


@app.get("/api/export")
def export_database() -> JSONResponse:
    return JSONResponse(content=db.export_snapshot())


# Serve Frontend Web HUD & PWA assets
if FRONTEND_DIR.exists():
    @app.get("/")
    def serve_index() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "index.html")

    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8765"))
    uvicorn.run("backend.main:app", host="0.0.0.0", port=port, reload=False)
