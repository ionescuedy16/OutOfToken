# Boundle & Boundle GO

**AI-powered Idea-to-Bundle, Deterministic Governance (CanvasGate), and Festival Intelligence Platform.**  
Team OutOfToken · Hackathon Release

Boundle collects scattered raw ideas from teams across desktop (**Boundle**) and mobile (**Boundle GO**), automatically clusters related ideas into prioritized **Feature Bundles** using a selectable local LLM (**Gemma 4**, **Qwen 3.5**, or any LM Studio model), and enforces deterministic product rules via **[CanvasGate Studio](https://github.com/erikconst/CanvasGate)** with zero-LLM-call rule verification and auditable offline replay.

---

## Key Capabilities

### 1. Desktop (**Boundle**) + Mobile (**Boundle GO**) Live Sync
- **Boundle (Desktop — `:5173`):** Full workspace management, **Idea Studio** Kanban (`Pending Inbox`, `Bundled Ideas`, `Automated Drafts`, `Public Bundles`), **Idea Graph & Deep Research**, **Statistici** (admin-only), **Monitor**, and **Fit Review**.
- **Boundle GO (Mobile — `:5174`):** Lightweight mobile companion app (`host: true` for LAN/hotspot access) with rapid idea submission (text + voice), **Mini Monitor**, real-time **Monitor** sheet, and `Draft` / `Public` bundle voting.
- **Shared Server State (`/api/shared/*`):** Ideas, bundles, votes, and monitor runs sync automatically between desktop and mobile in ~1.5–2 seconds.

### 2. Real Accounts, Role-Based Access & Invite-Only Onboarding
- **Server-side Auth (`server/auth.ts`):** `scrypt` password hashing, `HttpOnly` session cookies (`bf_session`), shared seamlessly between **Boundle** and **Boundle GO**.
- **3 Roles with Server-Side Enforcement:**
  - **Admin:** Full control over workspaces, departments, memory & rules, demo reset, invite creation/revocation (`INV-XXXX-XXXX`), and role management.
  - **Department Admin (`departmentAdmin`):** Scoped strictly to their assigned department + the common **`Other`** department (enforced in both UI and `server/sharedState.ts`).
  - **Member (`member`):** Invite-only registration; can submit ideas and vote on bundles from desktop or mobile without access to admin moderation, `Statistici`, or `Accounts & Invites`.

### 3. Live Local Model Selector + Deterministic CanvasGate Governance
- **Dynamic Local LLM Selector (`/api/ai/models`, `/api/ai/model`):** Automatically discovers models loaded in **LM Studio** (`http://127.0.0.1:1234/v1/models`) and lets you switch live between **Gemma 4** (`google/gemma-4-e4b`), **Qwen 3.5** (`qwen3.5-4b`), or any loaded model — syncing immediately with both Boundle and the Artist Research backend without restarting.
- **Deterministic CanvasGate Rules (`canvasgate-bundleforge/`):** Per-workspace `.canvas` workflows (`BeachPlease Idea Filter.canvas`, `BibleChat Idea Filter.canvas`, `BundleForge Idea Filter.canvas`) execute with **0 LLM calls**, save run snapshots, and support identical **offline replay** from the **Monitor** tab.
- **One-Click Automation Controls:** `Auto-Publish` (`Draft` ↔ `Public`) and `Strict Gate` slide switches right above `Ideas & Automated Drafts`.

### 4. Idea Graph, Deep Research & Admin Statistics
- **Idea Graph (`IdeaGraphTab`):** Interactive graph linking `Workspace → Bundles → Raw Ideas` with live **Deep Research** (`/api/ai/deep-research`) across Web, GitHub, Hacker News, OpenAlex, and Wikipedia.
- **Statistici (Admin-only):** Pipeline activity chart, vetted signal rate gauge, pipeline throughput, team & mobile votes, and per-department breakdown table.

### 5. Workspace-Scoped `(plus)` Modules — Beach, Please! / Global Stage
- **Artist Research `(plus)`:** Multi-provider artist lookup & intelligence dossier powered by the Python FastAPI backend (`:8000`), combining **Soundcharts**, **OpenAI Web Research**, **Local Researcher (DDGS + LM Studio)**, **MusicBrainz**, and **Romanian Festival Archive**.
- **Lineup Optimizer `(plus)`:** Multi-iteration Pareto festival schedule optimizer across stages, days, capacities, and genre diversity.
- Automatically unlocked only on the **Beach, Please! / Global Stage** workspace and hidden on standard workspaces.

---

## Quick Start

### Prerequisites
- **Node.js 20+**
- **Python 3.11+** (for CanvasGate workflows and the Artist Research / Lineup Optimizer backend)
- *(Optional)* **LM Studio** running on `http://127.0.0.1:1234` with `google/gemma-4-e4b` or `qwen3.5-4b` loaded

### 1. Run Boundle (Desktop)
```powershell
npm install
npm run dev
# Opens on http://localhost:5173
```

### 2. Run Boundle GO (Mobile Companion)
```powershell
cd bundleforge-mobile
npm install
npm run dev
# Opens on http://localhost:5174 (and your LAN/hotspot IP, e.g. http://<YOUR-IP>:5174)
```

### 3. Run the Artist Research & Lineup Optimizer Backend (Optional, for Beach, Please! `(plus)`)
From the repository root (`OutOfToken/`):
```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r backend/requirements-local.txt
$env:CROWDOS_SITE_POLICIES = "data/site_policies.hackathon.json"
$env:CROWDOS_RESEARCH_MODE = "local" # or "hybrid" with OPENAI_API_KEY + SOUNDCHARTS credentials
$env:CROWDOS_LMSTUDIO_URL = "http://127.0.0.1:1234/v1"
$env:CROWDOS_LMSTUDIO_MODEL = "google/gemma-4-e4b"
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

---

## Demo Accounts (Synced across Desktop & Mobile)

| Role | Email | Password | Scope |
| --- | --- | --- | --- |
| **Admin** | `admin@boundle.io` | `admin123` | All departments, invites & settings |
| **Dept Admin · Marketing** | `marketing@boundle.io` | `dept123` | `Marketing` + `Other` |
| **Dept Admin · Product & Tech** | `product@boundle.io` | `dept123` | `Product & Tech` + `Other` |
| **Member** | `maria@boundle.io` | `member123` | Submit ideas & vote |

---

## Tests & Verification

```powershell
# TypeScript & production build (Boundle Desktop)
npm run build

# Auth, roles & invitation unit tests (4/4)
npm test

# TypeScript & production build (Boundle GO Mobile)
cd bundleforge-mobile && npm run build

# Deterministic CanvasGate filter suite (50/50)
python canvasgate-bundleforge/test_workflow.py
```

---

## Related Links
- **CanvasGate Studio:** https://github.com/erikconst/CanvasGate
- **Technical Reports:** [RAPORT_BUNDLEFORGE_CANVASGATE.md](RAPORT_BUNDLEFORGE_CANVASGATE.md) · [RAPORT_TESTE_BUNDLEFORGE_CANVASGATE.md](RAPORT_TESTE_BUNDLEFORGE_CANVASGATE.md)
