# OutOfToken — Boundle, Boundle GO & CROWDOS Festival Intelligence

**Team OutOfToken · Hackathon Release**

This repository combines two integrated platforms:
1. **[Boundle & Boundle GO](boundle/README.md)** (`boundle/`) — AI-powered Idea-to-Bundle platform (Desktop + Mobile) with real invite-only accounts, department RBAC (plus a shared `Other` department), live local LLM switching (**Gemma 4** / **Qwen 3.5** via LM Studio), **Idea Graph & Deep Research**, Admin **Statistici**, and deterministic governance powered by **[CanvasGate Studio](https://github.com/erikconst/CanvasGate)**.
2. **CROWDOS Festival Intelligence Backend** (`backend/`, `data/`) — Multi-provider **Artist Research** (**Soundcharts**, **OpenAI Web Research**, **Local Researcher DDGS + LM Studio**, **MusicBrainz**, **Romanian Festival Archive**) and **Pareto Lineup Optimizer**, integrated natively into Boundle as **`(plus)`** modules on the **Beach, Please! / Global Stage** workspace.

---

## Repository Layout

| Path | Description |
| --- | --- |
| `boundle/` | **Boundle** Desktop app (React + TypeScript + Vite), auth server (`server/auth.ts`), shared sync (`server/sharedState.ts`), Deep Research (`server/deepResearch.ts`), and **CanvasGate** workflows (`canvasgate-bundleforge/`) |
| `boundle/bundleforge-mobile/` | **Boundle GO** standalone mobile companion app (synced live with desktop accounts, ideas, votes & Monitor) |
| `backend/` | FastAPI backend (`:8000`) for **Artist Research `(plus)`**, **Lineup Optimizer `(plus)`**, and festival simulation |
| `data/` | Festival historical datasets and site policies (`site_policies.hackathon.json`) |

---

## Quick Start

### 1. Start Boundle (Desktop — `http://localhost:5173`)
```powershell
cd boundle
npm install
npm run dev
```

### 2. Start Boundle GO (Mobile — `http://localhost:5174`)
```powershell
cd boundle/bundleforge-mobile
npm install
npm run dev
```

### 3. Start Artist Research & Lineup Optimizer Backend (`http://127.0.0.1:8000`)
```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r backend/requirements-local.txt
$env:CROWDOS_SITE_POLICIES = "data/site_policies.hackathon.json"
$env:CROWDOS_RESEARCH_MODE = "local"
$env:CROWDOS_LMSTUDIO_URL = "http://127.0.0.1:1234/v1"
$env:CROWDOS_LMSTUDIO_MODEL = "google/gemma-4-e4b"
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

> **Note:** Never commit API keys into the repository. Configure optional `OPENAI_API_KEY`, `SOUNDCHARTS_APP_ID`, and `SOUNDCHARTS_API_KEY` via environment variables when running in `hybrid` mode.

---

## Demo Accounts (Synced across Desktop & Mobile)

- **Admin:** `admin@boundle.io` / `admin123`
- **Dept Admin · Marketing:** `marketing@boundle.io` / `dept123`
- **Dept Admin · Product & Tech:** `product@boundle.io` / `dept123`
- **Member:** `maria@boundle.io` / `member123`

---

## Verification

```powershell
# Boundle Desktop build & auth tests
cd boundle
npm run build
npm test

# Boundle GO Mobile build
cd bundleforge-mobile
npm run build
```

See the full platform documentation in **[boundle/README.md](boundle/README.md)**.
