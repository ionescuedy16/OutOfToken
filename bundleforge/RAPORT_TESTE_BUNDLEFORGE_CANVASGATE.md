# Raport de Testare — BundleForge + CanvasGate Studio + Gemma 4

**Data:** 12 decembrie 2026  
**Mediu testat:** Vite Dev Server (`http://localhost:5173`), LM Studio local (`http://127.0.0.1:1234`, model `google/gemma-4-e4b`), CanvasGate v3 Python runtime (`CanvasGate Studio/runtime/python.exe`).

---

## 1. Sumar Executiv al Testelor Rulate

| Suită / Test | Rezultat | Latență / Cost | Verdict |
| --- | --- | --- | --- |
| **Suite deterministă CanvasGate (`test_workflow.py`)** | **50/50 trecute** | < 2s · 0 apeluri model | Excelent |
| **Benchmark Gemma 4 vs Gemma 4 + CanvasGate (20 cazuri)** | **7/20 → 20/20** (comune: **7/10 → 10/10**) | ~15–25s/caz pe Gemma 4 | Excelent cu CanvasGate |
| **Validare DAG (`POST /api/ai/idea-gate/validate`)** | **3/3 workflow-uri valide** (34 noduri) + Hybrid (17 noduri) | < 0.3s · 0 apeluri model | Excelent |
| **Persistență & Replay offline (`POST /api/ai/idea-gate/replay`)** | **`matchedOriginal: true`** | < 0.4s · 0 apeluri model | Excelent |
| **Live Gemma 4 `/api/ai/evaluate` & `/api/ai/coach`** | **`fallback: false`** (JSON structurat valid) | ~8–15s/cerere | Bun (lent pe CPU/GPU local) |
| **Hybrid Pipeline — Simulation (`mock`, `commit: false`)** | **`PREVIEW`**, contracte `in ✓` + `json_schema ✓`, izolare `# Internal Notes` | < 0.5s · 0 scrieri disc | Excelent |
| **Hybrid Pipeline — Pre-Gate Block (`inScope: false`)** | **`blocked_by_gate`**, `agentAttempts: 0`, `NO_WRITES` | < 0.3s · 0 apeluri model | Excelent |
| **Hybrid Pipeline — Live Gemma 4 + Commit (`commit: true`)** | **`COMMITTED`**, scris atomic `outputs/approved_brief.json` | ~12s · 1 apel model | Excelent |
| **Build producție & Audit UI (`tsc -b && vite build`, `impeccable detect`)** | **0 erori TS/Vite**, `[]` (0 avertismente UI) | 1.65–1.73s | Excelent |

---

## 2. Ce merge cel mai bine și DE CE

### 2.1. Filtrarea deterministă & Enforcement-ul CanvasGate (50/50, 20/20)
- **De ce merge cel mai bine:** Regulile de business (`schema_version`, `in_scope`, `has_impact`, `feasible`, `duplicate_confirmed`, `match_verified`) nu sunt lăsate la interpretarea probabilistică a unui LLM, ci sunt evaluate prin noduri `GATE: YAML_EQ` tipizate (`true` ≠ `"true"` ≠ lipsă).
- **Dovadă concretă:** În benchmark-ul de 20 de cazuri, **Gemma 4 singură a obținut doar 7/20** (a clasificat frecvent duplicatele sau cazurile cu informație lipsă ca `merge_existing` sau `create_bundle`), în timp ce **Gemma 4 + CanvasGate a obținut 20/20** — iar pe verdictele comune a urcat de la **7/10 la 10/10**.
- **Enforcement real:** Când o idee nouă intră fără fapte confirmate, CanvasGate blochează modificarea automată a bundle-urilor (`needs_input · in_scope_verified`) și o reține în **Pending Inbox** până la confirmarea din **Monitor**.

### 2.2. Izolarea de context (`SLICE: SECTION:`) + Contractele v3 (`JSON Schema`) + Pre-Gate Block
- **De ce merge cel mai bine:** În `BundleForge Hybrid Pipeline.canvas`:
  - `SLICE: SECTION:Proposal` a eliminat complet secțiunea `# Internal Notes` înainte ca promptul să ajungă la `architect_agent` (`Isolated: True` verificat în `input_preview`).
  - Când `in_scope: false`, `scope_gate` oprește execuția pe ramura `blocked_by_gate` cu **`agentAttempts: 0`** — economie 100% de timp și tokeni.
  - Contractele `allowed_sources` și `output.schema` + `GATE: JSON_KEYS` garantează că `WRITE: OVERWRITE:outputs/approved_brief.json` nu scrie niciodată JSON corupt sau câmpuri lipsă.

### 2.3. Audit, Snapshot-uri & Replay Offline
- **De ce merge cel mai bine:** Fiecare rulare salvează snapshot-ul exact (`.canvas`, `input/idea.md`, `context/*.md`, `report.json`) în `.canvasgate/runs/<run-id>/`. La testul de replay (`POST /api/ai/idea-gate/replay`), motorul a reprodus identic verdictul (`merge_existing · existing_match_verified`, `matchedOriginal: true`) cu **0 apeluri la model**, chiar după ce fișierul `input/idea.md` a fost restaurat.

### 2.4. Arhitectura Dual-Mode (LM Studio Live + Fallback Simulator)
- **De ce merge cel mai bine:** Dacă LM Studio este oprit sau întârzie peste timeout, aplicația nu crapă niciodată pe scenă: comută automat pe simulatorul determinist și înregistrează pasul `fallback` în **Monitor**.

---

## 3. Ce NU merge cum trebuie (sau are limitări) și DE CE

### 3.1. Gemma 4 singură (7.5B local) greșește deciziile de politică și duplicatele (7/20 fără CanvasGate)
- **De ce:** Un model mic local (`google/gemma-4-e4b`) tinde să fie „prea optimist” (bias spre `merge_existing` / `create_bundle`), nu cunoaște starea exactă a ID-urilor fără verificare deterministă și nu are noțiunile native de `duplicate` sau `needs_input` impuse ca politică strictă.
- **Soluție aplicată:** CanvasGate preia decizia finală prin enforcement; Gemma 4 rămâne responsabilă doar de înțelegerea limbajului natural și propunerea potrivirilor.

### 3.2. Latența pe LM Studio local (~10–25s / cerere)
- **De ce:** `google/gemma-4-e4b` (5.89 GiB) rulează local pe hardware-ul mașinii, iar JSON Schema constrained decoding + generarea explicațiilor adaugă latență.
- **Impact:** În demo live, un apel `/api/ai/evaluate` sau `/api/ai/hybrid-pipeline` cu `lmstudio` durează ~10–18 secunde; dacă LM Studio nu e pornit ca daemon persistent, conexiunea la `127.0.0.1:1234` dă `fetch failed` și trece pe fallback.

### 3.3. Stocarea datelor în `localStorage` (doar per-browser, nu multi-user backend)
- **De ce:** BundleForge folosește `localStorage` + API-uri Vite locale pentru rapiditate în prototipare/workshop.
- **Impact:** Sincronizarea funcționează între taburile **aceluiași browser**, dar nu între utilizatori diferiți pe calculatoare diferite și nu există autentificare reală între **User Portal** și **Admin Console** (oricare utilizator poate comuta rolul din interfață).

### 3.4. `CanvasGate Fit Review` (Codex) este legat de un singur repo țintă
- **De ce:** `server/canvasGateReview.ts` compară propunerile cu repo-ul `CanvasGate Studio` (`CANVASGATE_REPO_PATH`), nu cu repo-urile reale ale altor workspace-uri (ex. `Bible Chat` sau `Beach, Please!`).
- **Impact:** Pentru workspace-urile non-CanvasGate, Fit Review este doar o demonstrație a mecanismului, nu o analiză pe codul lor real, până nu se adaugă un `repoPath` configurabil per workspace.

### 3.5. Workflow-urile custom per workspace (`BibleChat`, `BeachPlease`) au încă aceeași structură de gate-uri
- **De ce:** Am creat fișierele `.canvas` și politicile `context/BibleChat.md` / `context/BeachPlease.md` separate și selectabile per workspace, dar graful lor de 34 de noduri verifică aceleași 6 câmpuri YAML de bază.
- **Impact:** Diferențierea actuală este la nivel de politică/context și hash de versiune; pentru reguli complet diferite pe produs (ex. praguri numerice de cost, verificări RFID obligatorii), trebuie adăugate gate-uri suplimentare în fiecare `.canvas` din CanvasGate Studio.

### 3.6. Voice-to-Idea depinde de Web Speech API (browser-dependent)
- **De ce:** Folosește `SpeechRecognition` / `webkitSpeechRecognition` nativ din browser (Chrome/Edge), care necesită permisiune de microfon și conexiune internet pe unele motoare. Pe browsere fără suport, cade pe un text de exemplu.

---

## 4. Recomandare rapidă pentru prezentarea pe scenă
1. **Demonstrează punctul forte:** Trimite o idee din **User Portal** (cu **AI Coach** live pe Gemma 4) → arată în **Monitor** cum CanvasGate o oprește cu `needs_input` (Enforcement) → confirmă faptele → arată cum se aplică automat pe Kanban → apasă **Replay offline** (`0` apeluri model).
2. **Demonstrează Pasul 2 (Hybrid Pipeline):** Rulează întâi cu `in_scope` debifat (`blocked_by_gate`, `0` apeluri model), apoi cu `Live Gemma 4 + Commit` pentru a arăta izolarea `# Internal Notes`, validarea `JSON Schema` și scrierea atomică în `outputs/approved_brief.json`.
