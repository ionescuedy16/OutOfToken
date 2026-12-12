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

## Start with live research (Soundcharts + history + OpenAI)

The primary workflow uses three sources: Soundcharts for structured streaming data, the Romanian festival CSVs in `data/`, and OpenAI Responses web search for cited public evidence. It needs no LM Studio, Docker, WSL or extra servers. The default **HYBRID** mode calls OpenAI only for local-market gaps that Soundcharts and the archive leave open, and it caches every answer in SQLite.

**Once**

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
```

**Terminal 1 · backend.** Keys live only in this terminal. Never put them in frontend variables, files or Git.

```powershell
$env:CROWDOS_OFFLINE = '0'
$env:CROWDOS_RESEARCH_CONTACT = 'your-team-email@example.org'
$env:OPENAI_API_KEY = Read-Host 'OpenAI API key' -MaskInput
$env:CROWDOS_RESEARCH_MODE = 'hybrid'
$env:CROWDOS_OPENAI_MODEL = 'gpt-6.1-terra'
$env:CROWDOS_OPENAI_MAX_WEB_SEARCHES = '5'
$env:CROWDOS_OPENAI_MAX_OUTPUT_TOKENS = '2500'
$env:CROWDOS_OPENAI_TIMEOUT = '120'
$env:CROWDOS_OPENAI_BUDGET_USD = '5'
# Soundcharts (approved credentials). Prefer client credentials; legacy app ID and key also work.
$env:CROWDOS_SOUNDCHARTS_APPROVED = '1'
$env:SOUNDCHARTS_CLIENT_ID = Read-Host 'Soundcharts client ID'
$env:SOUNDCHARTS_CLIENT_SECRET = Read-Host 'Soundcharts client secret' -MaskInput
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

`gpt-5-mini` was shut down on 2026-12-11. OpenAI lists `gpt-6.1-terra` as its replacement, and a configured `gpt-5-mini` is mapped to it automatically. Set `CROWDOS_OPENAI_MODEL = 'gpt-6-luna'` for lower token cost.

**Terminal 2 · frontend**

```powershell
npm.cmd --prefix frontend run dev
```

In **Artist Intelligence**, choose a research mode, search for an artist or paste a Spotify artist URL, then select **Research**. The page shows the six research stages, the status of each provider, identity evidence with a **Confirm this identity** action, data-quality warnings, cited sources, the last research time, cache status and the estimated OpenAI cost. A request ends with a result, a clear error or a timeout after 210 seconds. Partial results are returned when one provider fails.

| Mode | Sources | OpenAI requests |
| --- | --- | --- |
| QUICK | Soundcharts and historical records | None |
| HYBRID (default) | Soundcharts, history, then OpenAI for open local-market gaps | Only when gaps remain; answers are cached for 7 days |
| AI RESEARCH | History plus OpenAI web search every time a profile is not cached | Always on a cache miss |
| LOCAL | Optional Qwen3.5-4B pipeline (see below) | None |

**Live verification** (Terminal 1 variables set). The run is bounded by `--budget` and the persistent ledger:

```powershell
.\.venv\Scripts\python.exe scripts/openai_research_check.py --budget 1 --artist sc:11e81bcd-6ed9-eb76-9c69-a0369fe50396 --artist RAVA --artist Oscar --artist INNA --artist "Travis Scott"
```

Names with several matches print their candidates and are skipped. Re-run them with the exact `sc:<uuid>` or with `--spotify <url>`.

### Optional LOCAL mode (LM Studio)

LOCAL mode keeps the earlier keyless pipeline: DDGS (Wikipedia backend), approved pages, Trafilatura and Qwen3.5-4B. Install its extras and start LM Studio with thinking turned off:

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-local.txt
.\.venv\Scripts\python.exe -m playwright install chromium
lms server start --port 1234
lms load qwen3.5-4b --context-length 8192
$env:CROWDOS_SITE_POLICIES = 'data/site_policies.hackathon.json'   # backend terminal
.\.venv\Scripts\python.exe scripts/lmstudio_check.py
```

Select **Local** in Artist Intelligence. Organizer source URLs are used in this mode only.

## Research the Romanian festival market

Artist Intelligence starts with the festival country from Ticket Forecast. Search the artist and review the ranked matches, then choose the exact identity. **Romanian Market Intelligence** shows national monthly listeners and audience share when sourced, followed by city figures, chart ranks, search interest, demographics, appearances, and evidence. Expand **Global audience and other markets** for worldwide metrics. The history archive also supplies clearly labeled lineup identities when live providers are unavailable.

The **ESTIMATED** relevance score uses a weighted average of available local evidence. Expand its calculation to see the inputs, source reliability, and coverage. Streaming figures and the score have separate meanings. Soundcharts' Spotify country plots cover the provider's top cities, and missing country rows leave the national fields unavailable.

The three Romanian festival CSVs in `data/` load on backend startup. Set `CROWDOS_FESTIVAL_HISTORY_DIR` to point to a different copy. Edition attendance and sales appear under the festival edition, with their original qualifiers. For local chart ranks or Google Trends history, set `CROWDOS_MARKET_OBSERVATIONS_CSV` to a normalized organizer CSV. The schema and source rules are in [DATA_SOURCES.md](DATA_SOURCES.md).

Add a researched artist to Ticket Forecast and compare lineups. **Unconstrained total ticket demand** includes existing sales plus modeled demand before the inventory ceiling. **Inventory-constrained ticket sales** applies the ceiling. The forecast lists which artists use modeled prior strength because national reach is unavailable.

Run the eight-artist check from the backend terminal with the live provider and LM Studio settings above. It uses a fresh SQLite database and prints dates, sources, durations, model calls, missing evidence, and forecast results. [Verification results](PROJECT_STATE.md#romania-first-verification)

```powershell
.\.venv\Scripts\python.exe scripts/research_e2e.py
```

## Walk through the demo

Open **Overview → Create demo festival**, name the festival, and create the seeded workspace. Search for **Neon Tide**, then choose the fictional Romanian electronic duo. Use **Ticket Forecast → Compare lineups**, **Lineup Optimizer → Regenerate schedule**, and **Crowd Simulation → Play**. Open **AI Copilot** for a grounded brief. [Four-minute demo script](DEMO_SCRIPT.md)

## Verify

The full backend suite includes LOCAL-mode tests, so install `backend/requirements-local.txt` first. Mocked OpenAI tests make no network calls.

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
- OpenAI findings are ESTIMATED with validation status `cited_quote`. Each URL was returned by OpenAI web search and each quote contains the literal number, but CROWDOS does not re-download the page. Live OpenAI verification needs your `OPENAI_API_KEY` and is still pending (see PROJECT_STATE.md).
- LOCAL mode finds genres, labels and appearances on Wikipedia but rarely finds audience metrics. DuckDuckGo, Mojeek and Startpage returned CAPTCHAs on our network.
- Live provider access depends on networking, credentials, and source permission. The offline Copilot uses deterministic tool routing. Soundcharts is integrated and activates when approved credentials are configured; a production plan is required for Spotify listener counts and audience geography.
- The local API is designed for a trusted demo. Authentication and multi-user hosting are unfinished.
- Final browser interaction verification remains open. See the QA report for the exact coverage and blocker.

[Project state](PROJECT_STATE.md) · [Data sources](DATA_SOURCES.md) · [Model assumptions](MODEL_ASSUMPTIONS.md)
