# REALITY OS — Full-Stack Spatial Intelligence App (Frontend + FastAPI Backend + SQLite + Android)

Complete B.Tech CSE project implementation of **REALITY OS — Turn Your Room Into a Digital Interface**, combining:

- **Backend (`backend/`):** Python **FastAPI** REST API + **OpenCV** multi-feature detector + Euclidean **CentroidTracker** (`95 px` radius, 35-frame trajectory buffer, `ACTIVE` → `LAST_SEEN` occlusion survival).
- **Storage (`data/spatial_memory.db`):** Real **SQLite 3** relational database with 4 normalized tables (`spatial_zones`, `objects`, `detection_history`, `query_logs`).
- **Frontend (`frontend/`):** Responsive dark-mode **Spatial Intelligence HUD** (`index.html`, `styles.css`, `app.js`, PWA `manifest.json`, `sw.js`, launcher icons) with live mobile camera detection, 180-frame Room Simulator, touch drag-and-drop, SQLite inspector, and natural-language queries (`"Where is my phone?"`).
- **Android APK & Cloud Deployment:** Ready for **1-click Render.com deployment** (`render.yaml` / `Dockerfile`) and automated **Android APK builds** via GitHub Actions (`.github/workflows/build-android.yml`).

## 1. Run Locally on Windows (Demo on PC + Mobile on Same Wi-Fi)

```powershell
pip install -r requirements.txt
uvicorn backend.main:app --host 0.0.0.0 --port 8765
```

- Open on PC: `http://localhost:8765`
- Open API Docs (Swagger): `http://localhost:8765/docs`
- Open on your Android phone (same Wi-Fi): `http://<YOUR_PC_IP>:8765`

Or double-click **`run_local.bat`**.

## 2. Deploy Free to the Cloud (Render.com)

1. Go to [render.com](https://render.com) → **New +** → **Blueprint** (or **Web Service**).
2. Connect your GitHub repository (`Nowfal731/reality-os-android`).
3. Render automatically reads `render.yaml`, installs `requirements.txt`, and deploys your live HTTPS URL (e.g., `https://reality-os-fullstack.onrender.com`).
4. Open that HTTPS URL on your phone — **Live Camera** works immediately and persists directly to the backend **SQLite** database!

## 3. Download Android APK from GitHub Actions

1. Open the **Actions** tab on GitHub and click the latest **Build REALITY OS Android APK** run.
2. Under **Artifacts**, download **`REALITY-OS-debug-apk`**, unzip, and install `app-debug.apk`.
3. Inside the Android app, tap the top-right **DB** status pill to paste your Render HTTPS URL so the native Android app syncs live with your FastAPI + SQLite backend.

## 4. Run Automated Verification Tests (TC-01 to TC-05)

```powershell
python -m tests.test_pipeline
```
