"""
SQLite 3 Spatial Memory Storage Layer for REALITY OS.

Implements the four normalized relational tables:
  1. spatial_zones      - 5 calibrated room zone bounding boxes
  2. objects            - authoritative ACTIVE / LAST_SEEN object state
  3. detection_history  - temporal trajectory samples (every 5th frame)
  4. query_logs         - natural-language query audit & SQL latency (ms)
"""

from __future__ import annotations

import os
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_DB_PATH = Path(
    os.environ.get(
        "REALITY_OS_DB_PATH",
        str(Path(__file__).resolve().parent.parent / "data" / "spatial_memory.db"),
    )
)

DEFAULT_ZONES = [
    (1, "Desk-Left", 40, 300, 540, 700),
    (2, "Desk-Center", 541, 300, 775, 700),
    (3, "Desk-Right", 776, 300, 995, 700),
    (4, "Side-Table", 996, 300, 1260, 700),
    (5, "Bookshelf", 40, 20, 1260, 299),
]

SYNONYM_MAP = {
    "phone": "Smartphone",
    "smartphone": "Smartphone",
    "mobile": "Smartphone",
    "cell": "Smartphone",
    "iphone": "Smartphone",
    "galaxy": "Smartphone",
    "laptop": "Laptop",
    "macbook": "Laptop",
    "computer": "Laptop",
    "pc": "Laptop",
    "notebook": "Notebook",
    "book": "Notebook",
    "diary": "Notebook",
    "pad": "Notebook",
    "bottle": "Water Bottle",
    "water": "Water Bottle",
    "flask": "Water Bottle",
    "thermos": "Water Bottle",
    "keys": "Keys",
    "key": "Keys",
    "keychain": "Keys",
    "mug": "Coffee Mug",
    "cup": "Coffee Mug",
    "coffee": "Coffee Mug",
    "tea": "Coffee Mug",
}


class SpatialMemoryDB:
    """Thread-safe SQLite 3 spatial memory manager."""

    def __init__(self, db_path: Optional[Path | str] = None) -> None:
        self.db_path = Path(db_path) if db_path else DEFAULT_DB_PATH
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def _connect(self):
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self._connect() as conn:
            cur = conn.cursor()
            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS spatial_zones (
                    zone_id INTEGER PRIMARY KEY,
                    zone_name TEXT UNIQUE NOT NULL,
                    x_min INTEGER NOT NULL,
                    y_min INTEGER NOT NULL,
                    x_max INTEGER NOT NULL,
                    y_max INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS objects (
                    object_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    track_id TEXT UNIQUE NOT NULL,
                    label TEXT NOT NULL,
                    last_x INTEGER NOT NULL,
                    last_y INTEGER NOT NULL,
                    bbox_x INTEGER NOT NULL,
                    bbox_y INTEGER NOT NULL,
                    bbox_w INTEGER NOT NULL,
                    bbox_h INTEGER NOT NULL,
                    zone_name TEXT NOT NULL,
                    confidence REAL NOT NULL DEFAULT 0.90,
                    last_frame INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'ACTIVE',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS detection_history (
                    det_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    frame_idx INTEGER NOT NULL,
                    track_id TEXT NOT NULL,
                    label TEXT NOT NULL,
                    centroid_x INTEGER NOT NULL,
                    centroid_y INTEGER NOT NULL,
                    zone_name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS query_logs (
                    query_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    query_text TEXT NOT NULL,
                    matched_label TEXT NOT NULL,
                    response_text TEXT NOT NULL,
                    latency_ms REAL NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_objects_label ON objects(label);
                CREATE INDEX IF NOT EXISTS idx_objects_status ON objects(status);
                CREATE INDEX IF NOT EXISTS idx_history_frame ON detection_history(frame_idx);
                """
            )
            cur.executemany(
                """
                INSERT OR IGNORE INTO spatial_zones
                    (zone_id, zone_name, x_min, y_min, x_max, y_max)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                DEFAULT_ZONES,
            )

    def reset(self) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM objects")
            conn.execute("DELETE FROM detection_history")
            conn.execute("DELETE FROM query_logs")

    def get_zones(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT zone_id, zone_name, x_min, y_min, x_max, y_max FROM spatial_zones ORDER BY zone_id"
            ).fetchall()
            return [dict(r) for r in rows]

    def map_zone(self, cx: int, cy: int) -> str:
        for z in self.get_zones():
            if z["x_min"] <= cx <= z["x_max"] and z["y_min"] <= cy <= z["y_max"]:
                return z["zone_name"]
        return "Desk-Center"

    def upsert_object(
        self,
        track_id: str,
        label: str,
        last_x: int,
        last_y: int,
        bbox_x: int,
        bbox_y: int,
        bbox_w: int,
        bbox_h: int,
        zone_name: str,
        confidence: float,
        last_frame: int,
        status: str = "ACTIVE",
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO objects (
                    track_id, label, last_x, last_y,
                    bbox_x, bbox_y, bbox_w, bbox_h,
                    zone_name, confidence, last_frame, status, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(track_id) DO UPDATE SET
                    label = excluded.label,
                    last_x = excluded.last_x,
                    last_y = excluded.last_y,
                    bbox_x = excluded.bbox_x,
                    bbox_y = excluded.bbox_y,
                    bbox_w = excluded.bbox_w,
                    bbox_h = excluded.bbox_h,
                    zone_name = excluded.zone_name,
                    confidence = excluded.confidence,
                    last_frame = excluded.last_frame,
                    status = excluded.status,
                    updated_at = excluded.updated_at
                """,
                (
                    track_id,
                    label,
                    int(last_x),
                    int(last_y),
                    int(bbox_x),
                    int(bbox_y),
                    int(bbox_w),
                    int(bbox_h),
                    zone_name,
                    float(confidence),
                    int(last_frame),
                    status,
                    now,
                ),
            )

    def mark_missing_as_last_seen(self, active_track_ids: set[str]) -> List[str]:
        now = datetime.now(timezone.utc).isoformat()
        transitioned: List[str] = []
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT track_id, label FROM objects WHERE status = 'ACTIVE'"
            ).fetchall()
            for r in rows:
                if r["track_id"] not in active_track_ids:
                    conn.execute(
                        "UPDATE objects SET status = 'LAST_SEEN', updated_at = ? WHERE track_id = ?",
                        (now, r["track_id"]),
                    )
                    transitioned.append(r["track_id"])
        return transitioned

    def toggle_object_status(self, track_id: str) -> Optional[Dict[str, Any]]:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM objects WHERE track_id = ?", (track_id,)
            ).fetchone()
            if not row:
                return None
            new_status = "LAST_SEEN" if row["status"] == "ACTIVE" else "ACTIVE"
            conn.execute(
                "UPDATE objects SET status = ?, updated_at = ? WHERE track_id = ?",
                (new_status, now, track_id),
            )
            updated = conn.execute(
                "SELECT * FROM objects WHERE track_id = ?", (track_id,)
            ).fetchone()
            return dict(updated) if updated else None

    def record_history(
        self,
        frame_idx: int,
        track_id: str,
        label: str,
        centroid_x: int,
        centroid_y: int,
        zone_name: str,
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO detection_history
                    (frame_idx, track_id, label, centroid_x, centroid_y, zone_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (int(frame_idx), track_id, label, int(centroid_x), int(centroid_y), zone_name, now),
            )
            # Keep history bounded for long-running sessions
            conn.execute(
                """
                DELETE FROM detection_history
                WHERE det_id NOT IN (
                    SELECT det_id FROM detection_history ORDER BY det_id DESC LIMIT 600
                )
                """
            )

    def get_objects(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM objects ORDER BY track_id ASC"
            ).fetchall()
            return [dict(r) for r in rows]

    def get_history(self, limit: int = 50) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM detection_history ORDER BY det_id DESC LIMIT ?",
                (max(1, min(limit, 500)),),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_query_logs(self, limit: int = 50) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM query_logs ORDER BY query_id DESC LIMIT ?",
                (max(1, min(limit, 200)),),
            ).fetchall()
            return [dict(r) for r in rows]

    def query_natural_language(self, query_text: str) -> Dict[str, Any]:
        t0 = time.perf_counter()
        cleaned = "".join(ch if ch.isalnum() or ch.isspace() else " " for ch in query_text.lower())
        tokens = [tok for tok in cleaned.split() if tok]

        target_label: Optional[str] = None
        for tok in tokens:
            if tok in SYNONYM_MAP:
                target_label = SYNONYM_MAP[tok]
                break

        with self._connect() as conn:
            row = None
            if target_label:
                row = conn.execute(
                    "SELECT * FROM objects WHERE LOWER(label) = LOWER(?) ORDER BY last_frame DESC LIMIT 1",
                    (target_label,),
                ).fetchone()
            else:
                all_rows = conn.execute("SELECT * FROM objects").fetchall()
                for candidate in all_rows:
                    if candidate["label"].lower() in cleaned:
                        row = candidate
                        break

            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

            if row:
                rec = dict(row)
                conf_pct = round(rec["confidence"] * 100)
                if rec["status"] == "ACTIVE":
                    response_text = (
                        f"{rec['label']} (Track {rec['track_id']}) is currently ACTIVE in zone "
                        f"{rec['zone_name']} at coordinates ({rec['last_x']}, {rec['last_y']}) "
                        f"on Frame {rec['last_frame']} ({conf_pct}% confidence)."
                    )
                else:
                    response_text = (
                        f"{rec['label']} (Track {rec['track_id']}) was last seen (now occluded/removed) "
                        f"in zone {rec['zone_name']} at coordinates ({rec['last_x']}, {rec['last_y']}) "
                        f"on Frame {rec['last_frame']} ({conf_pct}% confidence)."
                    )
                matched_label = rec["label"]
            else:
                rec = None
                matched_label = "NONE"
                response_text = (
                    f'No spatial record found matching "{query_text}". '
                    "Try asking about Smartphone, Keys, Laptop, Notebook, Water Bottle, or Coffee Mug."
                )

            now = datetime.now(timezone.utc).isoformat()
            conn.execute(
                """
                INSERT INTO query_logs (query_text, matched_label, response_text, latency_ms, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (query_text, matched_label, response_text, latency_ms, now),
            )

        return {
            "query": query_text,
            "matched_label": matched_label,
            "found": rec is not None,
            "object": rec,
            "response_text": response_text,
            "latency_ms": latency_ms,
        }

    def export_snapshot(self) -> Dict[str, Any]:
        return {
            "database": str(self.db_path.name),
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "spatial_zones": self.get_zones(),
            "objects": self.get_objects(),
            "detection_history": self.get_history(limit=200),
            "query_logs": self.get_query_logs(limit=100),
        }
