# OutOfToken — Boundle, Boundle GO & CROWDOS Festival Intelligence

**Team OutOfToken · Production Hackathon Release (`main`)**

Platformă completă de **Idea-to-Bundle**, **guvernanță deterministă AI ([CanvasGate Studio](https://github.com/erikconst/CanvasGate))**, **aplicație mobilă sincronizată (Boundle GO)**, **aplicație nativă Windows x64 (`PerMonitorV2`)** și suită **`(plus)`** de **Festival Intelligence & 3D Digital Twin** dedicată workspace-ului *Beach, Please! / Global Stage*.

---

## Ecosistem & Module Principale

| Componentă | Folder | Port / Livrabil | Descriere |
| --- | --- | --- | --- |
| **Boundle Desktop / Web** | `boundle/` | `http://localhost:5173` | Consola completă: Idea Studio Kanban, Idea Graph & Deep Research, Statistici, Conturi, Monitor, Fit Review și modulele `(plus)`. |
| **Boundle GO (Mobile)** | `boundle/bundleforge-mobile/` | `http://localhost:5174` | Aplicația ușoară de telefon (LAN / hotspot) sincronizată live: submit rapid text/voce, Mini Monitor, votare Draft/Public și Monitor Live cu Approve & Replay. |
| **Windows Native App & Setup** | `boundle/desktop-app/` | `BoundleSetup-x64.exe` | Aplicație nativă Windows x64 (.NET 4.8 WebView2) + installer standalone cu suport **High-DPI `PerMonitorV2`** (2.5K/4K), iconiță 256×256, Desktop/Start Menu și Apps & Features. |
| **Tauri Desktop Project** | `boundle/src-tauri/` | Tauri v2 (Rust) | Wrapper nativ cross-platform cu DB locală SQLite și migrații. |
| **CanvasGate Workflows** | `boundle/canvasgate-bundleforge/` | Python (`0 apeluri LLM`) | Grafuri `.canvas` custom per companie (`BeachPlease`, `BibleChat`, `BundleForge`, `Hybrid Pipeline`), validare DAG și Replay offline. |
| **Festival & 3D Backend** | `backend/` & `data/` | `http://127.0.0.1:8000` | FastAPI backend pentru **Artist Research `(plus)`** (Soundcharts, MusicBrainz, Romanian Festival Archive, Local/Hybrid LLM), **Lineup Optimizer `(plus)`** și **NIBIRU 3D Digital Twin `(plus)`**. |

---

## Ce include platforma acum

### 1. Funcționalități de bază (Core)
- **Autentificare, Remember Me & RBAC (3 roluri):**
  - **`Admin General`** — control complet pe toate departamentele, stack, reguli CanvasGate, tab dedicat **`Conturi`** (invitații single-use `INV-XXXX-XXXX` & roluri) și **`Statistici`**.
  - **`Admin Departament`** — controlează exact departamentul asignat + departamentul comun **`Other`** și are acces la **`Statistici`**.
  - **`Membru`** — înscriere exclusiv prin cod de invitație; trimite idei și votează pe Desktop & Mobil.
  - Sesiuni persistente (**Remember me · 30 zile**), meniu de cont simplificat **sus-dreapta** (*Schimbă contul* / *Delogare*).
- **Idea Studio & AI Bundler:**
  - Board cu 4 coloane (`Pending Inbox`, `Bundled Ideas`, `Automated Drafts`, `Public Bundles`), filtre de departament + **`Other`**, lupă de search expandabilă, **`Sort`** inline, input vocal și slide-uri **Auto-Publish (Draft ↔ Public)** + **Strict Gate**.
- **Card Unitar `Pipeline & Stack` + Model Local Live:**
  - Selector dinamic de model **LM Studio** (`google/gemma-4-e4b`, `qwen3.5-4b` etc.) sincronizat instant cu backend-ul, cu fallback determinist automat dacă LM Studio este oprit.
- **Database Idea Graph & WWW Deep Research:**
  - Graf interactiv de relații `Workspace → Bundles → Idei` cu cercetare web automată salvată direct pe bundle.
- **Monitor Live, Validare DAG & Fit Review:**
  - Cronologie live sincronizată Desktop + Mobil, validare DAG (`34 noduri · 14 gate-uri`), confirmare fapte, **Replay offline** determinist și **CanvasGate Fit Review** cu Codex.

### 2. Module `(plus)` — Exclusiv pe *Beach, Please! / Global Stage*
*(Ascunse automat pe celelalte workspace-uri precum Bible Chat și CanvasGate Studio)*
- **Artist Research `(plus)`:** Căutare artiști pe piața țintă (`RO`), date reale **Soundcharts** (SQLite cached), **MusicBrainz**, **Romanian Festival Archive**, moduri `Local (Gemma 4 + DDGS)` / `Hybrid` / `Quick` și adăugare 1-click în optimizer.
- **Lineup & Schedule Optimizer `(plus)`:** Preset complet **Beach, Please! 2025 (5 zile · 58 artiști · 66 seturi)**, optimizator Pareto cu 5 ponderi, headliner major garantat zilnic pe Main Stage, editare inline scene/sloturi, **Timetable Gantt**, **Clash & Capacity Detector**, **Compare A vs B**, **What-If Crisis Stress Test** (`+25% Tickets`, `+30m Delay`, `Weather Closure`) și export **CSV / PDF**.
- **NIBIRU 3D Map `(plus)`:** Digital Twin WebGL 3D al festivalului din Costinești conectat direct la iterațiile de lineup — simulare până la **1.000.000 participanți**, dispersie Poisson-disc, filtre **Day 1–Day 5**, buffer de 20 min între seturi, panou **Scenarios**, **Map Editor** și camere (`Overview`, `Arena`, `Center Stage`, `Piațeta`).

---

## Pornire Rapidă (Local)

### 1. (Opțional) LM Studio pe GPU VRAM (`:1234`)
```powershell
lms server start
lms load google/gemma-4-e4b --gpu max --yes
```
*(Dacă LM Studio nu rulează, Boundle comută automat pe simulatorul semantic local, iar CanvasGate rulează oricum cu `0 apeluri LLM`.)*

### 2. Boundle Desktop (`http://localhost:5173`)
```powershell
cd boundle
npm install --legacy-peer-deps
npm run dev
```

### 3. Boundle GO Mobile (`http://localhost:5174`)
```powershell
cd boundle/bundleforge-mobile
npm install
npm run dev
# Accesibil și de pe telefon în rețea / hotspot la http://<IP-LAPTOP>:5174
```

### 4. Backend Research, Optimizer & NIBIRU 3D (`http://127.0.0.1:8000`)
```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r backend/requirements-local.txt
$env:CROWDOS_SITE_POLICIES = "data/site_policies.hackathon.json"
$env:CROWDOS_RESEARCH_MODE = "local"   # sau "hybrid" cu OPENAI_API_KEY + SOUNDCHARTS_*
$env:CROWDOS_LMSTUDIO_URL = "http://127.0.0.1:1234/v1"
$env:CROWDOS_LMSTUDIO_MODEL = "google/gemma-4-e4b"
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

> **Securitate:** Nu comite niciodată `.env.local` sau chei API (`OPENAI_API_KEY`, `SOUNDCHARTS_API_KEY`) în Git. Setează-le doar ca variabile de mediu locale.

### 5. Build Installer Nativ Windows x64 (`BoundleSetup-x64.exe`)
```powershell
powershell -ExecutionPolicy Bypass -File boundle/desktop-app/build-installer.ps1
# Output: boundle/desktop-app/dist/BoundleSetup-x64.exe (High-DPI PerMonitorV2, silent mode: /S)
```

---

## Conturi Demo (Sincronizate Desktop & Boundle GO)

| Rol | Email | Parolă | Acces |
| --- | --- | --- | --- |
| **Admin General** | `admin@boundle.io` | `admin123` | Toate departamentele, `Conturi`, `Statistici`, Stack & Reguli |
| **Admin Departament · Marketing** | `marketing@boundle.io` | `dept123` | `Marketing` + `Other`, `Statistici` |
| **Admin Departament · Product & Tech** | `product@boundle.io` | `dept123` | `Product & Tech` + `Other`, `Statistici` |
| **Membru** | `maria@boundle.io` | `member123` | Trimite idei, votează bundle-uri, vede Monitor |

---

## Verificare & Teste Automate

```powershell
# Boundle Desktop build & auth unit tests (4/4)
cd boundle
npm run build
npm test

# Boundle GO Mobile build
cd bundleforge-mobile
npm run build

# CanvasGate deterministic workflow suite (50/50)
python canvasgate-bundleforge/test_workflow.py

# Backend Digital Twin tests
..\.venv\Scripts\pytest.exe ..\backend\tests\test_digital_twin.py
```

Documentația detaliată a aplicației este în **[boundle/README.md](boundle/README.md)** · Motorul de reguli deterministe: **[CanvasGate Studio](https://github.com/erikconst/CanvasGate)**.
