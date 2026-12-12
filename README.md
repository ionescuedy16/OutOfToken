# CROWDOS

**Experience your festival before it happens.**  
Team OutOfToken · Hackathon release

CROWDOS combines artist evidence, audience affinity, ticket forecasts, constrained scheduling, a crowd digital twin, and a planning copilot. The bundled offline demo uses fictional artists, a fictional festival market, and deterministic model outputs.

## Start the offline demo

Use Python 3.11+ and Node 22.12+. Install dependencies before going offline. Run the commands from the project root.

**Terminal 1**

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
$env:CROWDOS_OFFLINE = '1'
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

**Terminal 2**

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Open [CROWDOS](http://localhost:5173). After installation, run only the server commands and set the offline flag in the backend terminal. The demo requires no API keys. For authorized provider access, turn offline mode off and configure the backend process using [.env.example](.env.example). Keep credentials out of the frontend environment.

## Walk through the demo

Open **Overview → Create demo festival**, name the festival, and create the seeded workspace. Search for **Neon Tide**, then choose the fictional Romanian electronic duo. Use **Ticket Forecast → Compare lineups**, **Lineup Optimizer → Regenerate schedule**, and **Crowd Simulation → Play**. Open **AI Copilot** for a grounded brief. [Four-minute demo script](DEMO_SCRIPT.md)

## Verify

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe scripts/qa_smoke.py
.\.venv\Scripts\python.exe scripts/qa_smoke.py --without-key
```

The smoke test starts its own loopback services and uses a temporary festival and research database. [Final QA report](QA_REPORT.md)

## Known limitations

- The release has one local festival workspace. Creating a demo replaces its venue settings and preserves research and historical imports. Scenario drafts live in the current browser session.
- Demo observations are synthetic. Ticket forecasts are heuristic, and the low/base/high scenarios are sensitivity cases. The crowd simulator supports schedule comparison only and has no physical crowd-safety validation.
- Live provider access depends on networking, credentials, and source permission. The offline Copilot uses deterministic tool routing. Soundcharts is integrated and activates when approved credentials are configured; a production plan is required for Spotify listener counts and audience geography.
- The local API is designed for a trusted demo. Authentication and multi-user hosting are unfinished.
- Final browser interaction verification remains open. See the QA report for the exact coverage and blocker.

[Project state](PROJECT_STATE.md) · [Data sources](DATA_SOURCES.md) · [Model assumptions](MODEL_ASSUMPTIONS.md)
