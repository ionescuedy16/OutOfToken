# CROWDOS · NIBIRU 3D digital twin

Crowd-planning simulation with an interactive 3D reconstruction of the NIBIRU resort (Costinești, Romania).
This is a planning simulation, not a certified crowd-safety assessment or live tracking. See `DATA_SOURCES.md`.

## Requirements
- Node.js 20+ (tested with 26)
- Python 3.12

## Setup
```powershell
cd backend;  python -m venv .venv; .venv\Scripts\pip install -r requirements.txt; cd ..
cd frontend; npm install; cd ..
```

## Run
```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-dev.ps1 -EditorToken <choose-a-token>
# open http://localhost:5173   (API on http://127.0.0.1:8000, proxied under /api)
powershell -ExecutionPolicy Bypass -File scripts\stop-dev.ps1
```
Edit Map requires the editor token. Without `-EditorToken`, the API prints a one-off token in `.logs\api.err.log`.

## Test
```powershell
cd backend; .venv\Scripts\python -m pytest -q
cd frontend; npm run build
cd tools\e2e; npm install; node shot.mjs out; node flows.mjs flows   # needs Microsoft Edge and the dev servers running
```

After changing the reference layout or the sample lineup, refresh the offline fallback:
`backend\.venv\Scripts\python backend\scripts\export_reference.py`.

## Controls
- Drag to rotate, right-drag to pan, scroll to zoom. On touch: one finger rotates, two fingers pan and zoom.
- Top bar: 3D / Top / Ground / Reset views, day-night (auto follows simulated time), 2D map, fullscreen, Scenarios, Edit Map, graphics preset.
- Click a zone for details. Search flies to a zone. The timeline at the bottom plays, pauses, restarts and scrubs at 1–20x.
