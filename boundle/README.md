# BundleForge + CanvasGate Studio

**AI-Powered Idea-to-Bundle, Deterministic Policy Gate & Hybrid Agent Pipeline**

BundleForge collects raw feature ideas from internal teams and communities, clusters related signals into **Feature Bundles** behind a **Privacy Gate**, and uses **[CanvasGate Studio](https://github.com/erikconst/CanvasGate)** to enforce deterministic, auditable rules (`GATE`, `SLICE`, `AGENT`, `JSON Schema` contracts, `WRITE`, and offline `Replay`) before any roadmap or file mutation is applied.

- **CanvasGate Studio (GitHub):** https://github.com/erikconst/CanvasGate
- **Live Test Report:** [RAPORT_TESTE_BUNDLEFORGE_CANVASGATE.md](RAPORT_TESTE_BUNDLEFORGE_CANVASGATE.md)
- **Technical Guide:** [RAPORT_BUNDLEFORGE_CANVASGATE.md](RAPORT_BUNDLEFORGE_CANVASGATE.md)

---

## Architecture Overview

| Component | Role |
| --- | --- |
| **BundleForge UI** (`src/`) | Editorial light-mode workspace with **Idea Studio** (4-column Kanban), **User Portal** (community upvotes + AI Coach + Voice-to-Idea), **Monitor** (live timeline, Enforcement, Validate, Replay, Hybrid Pipeline), **Fit Review** (Codex), and **Tests** (20-case benchmark). |
| **Evaluator (`Gemma 4` / LLM / Simulator)** | Proposes `merge_existing`, `create_bundle`, `pending`, or `rejected` via **LM Studio** (`google/gemma-4-e4b`), OpenAI, Gemini, or the built-in deterministic fallback simulator. |
| **[CanvasGate Engine](https://github.com/erikconst/CanvasGate)** (`canvasgate-bundleforge/`) | Executes typed `.canvas` workflows locally in Python: deterministic intake filters (`0` model calls), custom per-workspace policies, real **Enforcement**, persisted snapshots, offline **Replay**, and the v3 **Hybrid Pipeline** (`SLICE` → `AGENT` → `Contracts` → `WRITE`). |

---

## Installation & Local Setup

### Prerequisites
- **Node.js 20+** and `npm`
- **Python 3.11+** with **[CanvasGate](https://github.com/erikconst/CanvasGate)** installed (`pip install -e .` from the CanvasGate repo, or the bundled **CanvasGate Studio** Python runtime)
- *(Optional)* **LM Studio** with `google/gemma-4-e4b` loaded on `http://127.0.0.1:1234`, OR an `OPENAI_API_KEY` / `GEMINI_API_KEY`

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env.local` and configure the provider you want to use:

```env
# Option A: Local Gemma 4 via LM Studio (recommended for local demos)
LM_STUDIO_MODEL=google/gemma-4-e4b

# Option B: Cloud LLM
# OPENAI_API_KEY=sk-...
# GEMINI_API_KEY=AIza...

# Path to Python with CanvasGate installed (defaults to "python" on PATH)
CANVASGATE_PYTHON="python"
```

*(Optional)* Start LM Studio and load Gemma 4 from CLI:
```bash
lms daemon up
lms server start --port 1234 --cors
lms load google/gemma-4-e4b --yes
```

### 3. Run BundleForge locally
```bash
npm run dev
```
Open **http://localhost:5173/** (`?view=portal` for User Portal, `?view=monitor` for Monitor & Hybrid Pipeline, `?view=tests` for the 20-case Gemma 4 vs CanvasGate benchmark).

*(Without LM Studio or API keys, BundleForge automatically falls back to the built-in Demo Simulator while CanvasGate deterministic gates continue running offline with 0 model calls.)*

---

## Implementing BundleForge + CanvasGate in Other Projects

You can adapt this exact pattern to any SaaS product, support desk, event operations platform, or editorial pipeline:

### 1. Define a custom CanvasGate workflow & policy per product
1. Install or open **[CanvasGate Studio](https://github.com/erikconst/CanvasGate)**.
2. Duplicate `canvasgate-bundleforge/BundleForge Idea Filter.canvas` and `canvasgate-bundleforge/context/BundleForge.md` for your domain (see `BibleChat Idea Filter.canvas` and `BeachPlease Idea Filter.canvas` as examples).
3. Add or edit `GATE: YAML_EQ`, `GATE: REGEX`, `GATE: JSON_KEYS`, or `GATE: LEN_LT` nodes to match your product's approval rules.
4. Select your `.canvas` file inside BundleForge via **Stack & Gate** (or **New Company Workspace**) and click **Validate** (`--dry-run`).

### 2. Enforce CanvasGate before mutating state
- Enable **Enforce CanvasGate before routing** on the workspace.
- Call `POST /api/ai/idea-gate` (or run `canvasgate-bundleforge/review_idea.py` from your own Node/Python/Go backend) before writing to your database:
  - `merge_existing` / `create_bundle` → apply the update after re-validating target IDs.
  - `needs_input` → queue in a human review inbox (like **Monitor**).
  - `duplicate` / `rejected` → archive with the decisive gate ID and policy hash.
- Persist the returned `runId` so any decision can be audited later via `POST /api/ai/idea-gate/replay` (`0` model calls).

### 3. Run Hybrid AI Agents with Context Isolation & Controlled Writes
Use `canvasgate-bundleforge/BundleForge Hybrid Pipeline.canvas` as a template for production agent workflows:
- **`SLICE: SECTION:`** strips private notes/metadata before the prompt reaches the `AGENT` node.
- **`contracts` (`allowed_sources` + `JSON Schema`)** fail closed if the model hallucinates keys or reads unauthorized sources.
- **`permissions.write_dirs`** restricts `WRITE: OVERWRITE:` / `WRITE: APPEND:` to approved output directories.
- Run in **Simulation (`commit: false`)** to inspect `PREVIEW` diffs safely, then switch to **Commit (`commit: true`)** once verified.

---

## Running Tests & Production Build

```bash
# TypeScript check + Vite production build
npm run build

# 50 deterministic CanvasGate workflow tests (offline, 0 model calls)
python canvasgate-bundleforge/test_workflow.py
```

### Verified Results
- **CanvasGate deterministic suite:** `50/50` passed across 5 ideas.
- **Gemma 4 vs Gemma 4 + CanvasGate benchmark (20 cases):** `7/20` → **`20/20`** (`7/10` → **`10/10`** on common verdicts).
- **Hybrid Pipeline v3:** Verified `PREVIEW` (Simulation), `blocked_by_gate` (`0` agent calls when `in_scope: false`), and live **Gemma 4** `COMMITTED` write with `authorized_sources` + `json_schema` contracts.
