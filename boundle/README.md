# Boundle & Boundle GO

**Platformă AI de Idea-to-Bundle, Guvernanță Deterministă ([CanvasGate](https://github.com/erikconst/CanvasGate)), Aplicație Nativă Windows x64 și Festival Intelligence `(plus)`.**  
Team OutOfToken · Branch `main`

**Boundle** colectează ideile brute ale echipelor din aplicația desktop/web (**Boundle**) și aplicația mobilă (**Boundle GO**), le grupează automat în **Feature Bundles** prioritizate cu un LLM local selectabil (**Gemma 4**, **Qwen 3.5** sau alt model din LM Studio) și verifică determinist fiecare decizie prin **CanvasGate Studio** (`0 apeluri LLM`, validare DAG și **Replay offline** auditabil).

---

## Funcționalități Principale

### 1. Desktop (**Boundle**) + Mobile (**Boundle GO**) + Windows Native (`.exe`)
- **Boundle Desktop (`:5173`):** Idea Studio Kanban (`Pending Inbox`, `Bundled Ideas`, `Automated Drafts`, `Public Bundles`), lupă search expandabilă, `Sort` local, dictare vocală, **Idea Graph & Deep Research**, **Statistici**, **Conturi**, **Monitor**, **Fit Review** și cardul unitar **`Pipeline & Stack`**.
- **Boundle GO (`:5174`):** Aplicație mobilă companion (`--host` pentru acces din telefon/hotspot) cu autentificare sincronizată, submit rapid (text + voce), **Mini Monitor**, feed de votare **Draft & Public** (Upvote/Downvote) și **Monitor Live** cu **Confirmă faptele (Approve)** și **Replay offline**.
- **Windows Native Installer (`desktop-app/`):** `BoundleSetup-x64.exe` standalone (fără drepturi de administrator) cu **High-DPI `PerMonitorV2`** pentru ecrane 2.5K/4K, iconiță **256×256**, shortcut Desktop & Start Menu, dezinstalare din Windows Apps & Features și auto-start server local.

### 2. Conturi Reale, Remember Me, Invitații & RBAC (3 Roluri)
- **Server Auth (`server/auth.ts`):** parole hash-uite cu `scrypt`, sesiuni `HttpOnly` cookie (`bf_session`) + header `X-Boundle-Session` (compatibil browser, WebView2 și Tauri), plus opțiune **Remember me (30 zile)** și meniu de cont simplificat **sus-dreapta** (*Schimbă contul* / *Delogare*).
- **Tab dedicat `Conturi` (exclusiv `Admin General`):**
  - **`Admin General`:** control complet pe toate departamentele, stack, reguli CanvasGate, generare/revocare coduri de invitație de unică folosință (`INV-XXXX-XXXX`) și administrare roluri.
  - **`Admin Departament`:** acces strict pe departamentul asignat + departamentul comun **`Other`** (enforced atât în UI, cât și pe server), plus tab-ul **`Statistici`**.
  - **`Membru`:** înscriere exclusiv prin invitație validă; poate trimite idei și vota pe Desktop și Boundle GO.

### 3. Selector Model Local Live & Guvernanță Deterministă CanvasGate
- **Model Local Live (`/api/ai/models`, `/api/ai/model`):** descoperă automat modelele încărcate în **LM Studio** (`http://127.0.0.1:1234/v1/models`) și comută live între `google/gemma-4-e4b`, `qwen3.5-4b` etc., sincronizând automat și backend-ul FastAPI (`:8000`). Dacă LM Studio e oprit, comută fără erori pe simulatorul local.
- **Workflow-uri CanvasGate custom per workspace (`canvasgate-bundleforge/`):**
  - `BeachPlease Idea Filter.canvas`
  - `BibleChat Idea Filter.canvas`
  - `BundleForge Idea Filter.canvas`
  - `BundleForge Hybrid Pipeline.canvas`
- **Verificare 0-LLM & Audit:** validare DAG (`Validate workflow`), confirmare fapte din Monitor, snapshot-uri reproductibile, **Replay offline** și toggle-uri rapide **Auto-Publish (Draft ↔ Public)** și **Strict Gate**.

### 4. Idea Graph, WWW Deep Research & Statistici Admin
- **Idea Graph (`IdeaGraphTab`):** hartă interactivă `Workspace → Bundles → Idei` cu inspector de noduri și agent **WWW Deep Research** (`/api/ai/deep-research`) peste surse publice (WWW, GitHub, Hacker News, OpenAlex, Wikipedia).
- **Statistici (`StatisticsTab`):** vizibil exclusiv pentru **`Admin General`** și **`Admin Departament`** — grafic *Pipeline activity*, gauge **Vetted signal rate**, volum de rulări, voturi agregate Desktop + Mobile și tabel per departament (inclusiv `Other`).

### 5. Module `(plus)` — Activare Exclusivă pe *Beach, Please! / Global Stage*
- **Artist Research `(plus)`:** căutare artiști (`RO`), date live **Soundcharts** (SQLite cached), **MusicBrainz**, **Romanian Festival Archive**, selector model local și adăugare directă în iterațiile de festival.
- **Lineup & Schedule Optimizer `(plus)`:** arhivă completă **Beach, Please! 2025 (5 zile · 58 artiști · 66 seturi)**, optimizare Pareto cu 5 ponderi, headliner garantat zilnic pe Main Stage, editare inline scene/sloturi, **Timetable Gantt**, **Clash & Capacity Detector**, **Compare A vs B**, **What-If Crisis Stress Test** (`+25% Tickets`, `+30m Delay`, `Weather Closure`) și export **CSV / PDF**.
- **NIBIRU 3D Map `(plus)`:** Digital Twin WebGL 3D al perimetrului din Costinești conectat direct la iterațiile de lineup — simulare mulțime până la **1.000.000 participanți**, filtre **Day 1–Day 5**, heatmap-uri de densitate, zone congestionate, camere rapide (`Overview`, `Arena`, `Center Stage`, `Piațeta`), panou **Scenarios** și **Map Editor**.

---

## Pornire Rapidă

### Cerințe
- **Node.js 20+**
- **Python 3.11+** (pentru CanvasGate și backend-ul FastAPI)
- *(Opțional)* **LM Studio** pe `http://127.0.0.1:1234` cu un model încărcat pe GPU (`lms load google/gemma-4-e4b --gpu max --yes`)

### 1. Boundle Desktop (`:5173`)
```powershell
npm install --legacy-peer-deps
npm run dev
```

### 2. Boundle GO Mobile (`:5174`)
```powershell
cd bundleforge-mobile
npm install
npm run dev
# Pe telefon (același Wi-Fi / hotspot): http://<IP-LAPTOP>:5174
```

### 3. Build Aplicație Nativă Windows x64 & Installer
```powershell
powershell -ExecutionPolicy Bypass -File desktop-app/build-installer.ps1
# Generează: desktop-app/dist/BoundleSetup-x64.exe (High-DPI PerMonitorV2)
```

---

## Conturi Demo (Sincronizate Desktop & Mobile)

| Rol | Email | Parolă | Permisiuni |
| --- | --- | --- | --- |
| **Admin General** | `admin@boundle.io` | `admin123` | Toate departamentele, invitații, roluri, `Statistici`, Stack & Reguli |
| **Admin Departament · Marketing** | `marketing@boundle.io` | `dept123` | `Marketing` + `Other`, `Statistici` |
| **Admin Departament · Product & Tech** | `product@boundle.io` | `dept123` | `Product & Tech` + `Other`, `Statistici` |
| **Membru** | `maria@boundle.io` | `member123` | Submit idei & votare (Desktop & Boundle GO) |

---

## Integrare în Alte Proiecte (CanvasGate)

1. Copiază un workflow din `canvasgate-bundleforge/` și adaptează nota de context (`context/*.md`) și porțile `GATE: YAML_EQ` în **[CanvasGate Studio](https://github.com/erikconst/CanvasGate)**.
2. Apeleză adapterul Python (`canvasgate-bundleforge/review_idea.py`) din backend-ul aplicației tale, trimițând faptele confirmate (lăsând absente faptele necunoscute pentru `needs_input`).
3. Înregistrează verdictul, regula decisivă și snapshot ID-ul pentru audit și **Replay offline** determinist.

---

## Teste & Verificare

```powershell
# TypeScript & production build (Boundle Desktop)
npm run build

# Auth, RBAC & invitation unit tests (4/4)
npm test

# Boundle GO Mobile build
cd bundleforge-mobile && npm run build

# Deterministic CanvasGate filter suite (50/50)
python canvasgate-bundleforge/test_workflow.py
```

---

## Resurse & Link-uri
- **CanvasGate Studio (GitHub):** https://github.com/erikconst/CanvasGate
- **Rapoarte Tehnice:** [RAPORT_BUNDLEFORGE_CANVASGATE.md](RAPORT_BUNDLEFORGE_CANVASGATE.md) · [RAPORT_TESTE_BUNDLEFORGE_CANVASGATE.md](RAPORT_TESTE_BUNDLEFORGE_CANVASGATE.md)
