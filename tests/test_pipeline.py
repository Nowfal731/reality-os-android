"""End-to-end verification suite for REALITY OS Full-Stack Backend + SQLite + OpenCV."""

from pathlib import Path
import tempfile
from fastapi.testclient import TestClient

from backend.database import SpatialMemoryDB
from backend.vision_engine import CentroidTracker, run_benchmark_180_frames
import backend.main as main_mod


def run_all_tests() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        test_db_path = Path(tmpdir) / "test_spatial_memory.db"
        test_db = SpatialMemoryDB(test_db_path)
        test_tracker = CentroidTracker(db=test_db)

        # Point FastAPI app to isolated test DB
        main_mod.db = test_db
        main_mod.tracker = test_tracker
        client = TestClient(main_mod.app)

        # TC-01 & TC-02 & TC-03 & TC-04: 180-frame OpenCV benchmark + occlusion survival
        r_bench = client.post("/api/simulator/run")
        assert r_bench.status_code == 200, r_bench.text
        bench = r_bench.json()
        assert bench["frames_processed"] == 180
        assert bench["tracked_count"] == 6
        assert bench["active_count"] == 5
        assert bench["last_seen_count"] == 1

        # Verify Smartphone (ID-06) froze at Frame 125 in Side-Table (1119, 563)
        objs = {o["track_id"]: o for o in bench["objects"]}
        phone = objs["ID-06"]
        assert phone["label"] == "Smartphone"
        assert phone["status"] == "LAST_SEEN"
        assert phone["zone_name"] == "Side-Table"
        assert phone["last_frame"] == 125
        assert (phone["last_x"], phone["last_y"]) == (1119, 563)

        # TC-05: Natural-language query via FastAPI + SQLite
        r_q = client.get("/api/query", params={"q": "Where is my phone?"})
        assert r_q.status_code == 200
        qdata = r_q.json()
        assert qdata["found"] is True
        assert qdata["matched_label"] == "Smartphone"
        assert "Side-Table" in qdata["response_text"]
        assert "1119, 563" in qdata["response_text"]

        # Verify /api/health, /api/zones, /api/objects, /api/history, /api/logs, /api/export
        assert client.get("/api/health").json()["status"] == "online"
        assert len(client.get("/api/zones").json()["zones"]) == 5
        assert client.get("/api/objects").json()["tracked"] == 6
        assert len(client.get("/api/history?limit=20").json()["history"]) > 0
        assert len(client.get("/api/logs").json()["query_logs"]) >= 1
        assert client.get("/api/export").status_code == 200

        # Verify /api/frame/sync updates SQLite
        r_sync = client.post(
            "/api/frame/sync",
            json={
                "frame_idx": 185,
                "detections": [
                    {"id": "ID-06", "label": "Smartphone", "x": 1071, "y": 513, "w": 96, "h": 100, "conf": 0.94}
                ],
            },
        )
        assert r_sync.status_code == 200
        synced_objs = {o["track_id"]: o for o in r_sync.json()["objects"]}
        assert synced_objs["ID-06"]["status"] == "ACTIVE"

        # Verify frontend index.html is served at /
        r_root = client.get("/")
        assert r_root.status_code == 200
        assert "REALITY OS" in r_root.text

        print(
            f"ALL TESTS PASSED: 180 frames @ {bench['avg_fps']} FPS | "
            f"Query latency: {qdata['latency_ms']} ms | "
            f"ID-06 frozen at ({phone['last_x']}, {phone['last_y']}) F{phone['last_frame']}"
        )


if __name__ == "__main__":
    run_all_tests()
