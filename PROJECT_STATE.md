# CROWDOS · Phase 07 release state

**Team OutOfToken**  
**Experience your festival before it happens.**

## Release handoff

The offline demo is ready for local startup after dependencies are installed. Set `CROWDOS_OFFLINE=1` in the backend process to use local artist data and deterministic planning without network calls. **Overview → Create demo festival** initializes a named copy of the demo venue and ticket stock in the single workspace. The release includes dependency files, the startup guide, a four-minute presentation script and a reproducible HTTP smoke test.

[Start the app](README.md) · [Four-minute demo](DEMO_SCRIPT.md) · [Executed verification and limitations](QA_REPORT.md)

## Shipped

### Cleanup release (2026-12-12, uncommitted)

- **Removed:** unused placeholder contracts (`AudienceSegment`, `LineupScenario`, `TicketForecast`, `PerformanceSlot`, `SimulationFrame`) from `backend/models/contracts.py` and `frontend/src/contracts.ts`, plus unused imports.
- **Moved:** `beautifulsoup4` to `backend/requirements-local.txt`, because only the LOCAL page extractor uses it.
- **Updated:** `.env.example` now has labeled sections and documents `CROWDOS_DEMAND_WEIGHTS`, `CROWDOS_WEB_RESEARCH` and `CROWDOS_LOCAL_MODEL`.
- **Unchanged:** forecast mathematics, defaults, data and tests. Adaptive Reach is the default; Fixed Reach is still available.

### Phase 08 · OpenAI research and simplified architecture (2026-12-12, uncommitted)

The primary research workflow uses three sources: Soundcharts, the Romanian festival CSVs and OpenAI Responses `web_search`. It runs without LM Studio, DDGS, Playwright or Trafilatura. Those moved to the optional LOCAL mode and `backend/requirements-local.txt`. A test that blocked those imports confirmed the app starts and serves research without them.

**Modes.** QUICK uses no AI. HYBRID is the default and calls OpenAI only for open local-market gaps. AI RESEARCH always calls OpenAI on a cache miss. LOCAL is the existing Qwen pipeline. The Copilot uses QUICK.

**Model.** `gpt-6.1-terra`. The requested `gpt-5-mini` was shut down on 2026-12-11 and OpenAI lists `gpt-6.1-terra` as its replacement. A configured `gpt-5-mini` is mapped to it.

**Pipeline stages.** Identify, Soundcharts, history, research, validate, then build. Stage events are streamed as NDJSON (`POST /api/artists/research/stream`), and each response includes provider statuses, usage, the identity assessment and the research timestamp.

**Validation.** OpenAI facts must cite a URL that the API itself reports, then pass the existing evidence rules. They are stored as ESTIMATED with `validation_status: cited_quote`. Every observation now carries a `validation_status`.

**Budget.** `UsageLedger` reserves the worst-case cost before sending a request, persists actual usage in SQLite, and enforces `CROWDOS_OPENAI_BUDGET_USD` (default $5) and `CROWDOS_OPENAI_MAX_REQUESTS` (60). Prices are configurable, with defaults checked on 2026-12-12. Answers are cached for 7 days and a cached answer costs $0.

**Identity.** The hard-coded `{"ian","oscar","rava"}` ranking and the `ROMANIAN_IDENTITY_NAMES` archive gate were replaced by evidence rules (`backend/services/identity.py`): organizer confirmation (persisted), related-artist overlap with archive lineups, cited AI verdicts, or provider country. Spotify URLs resolve through Soundcharts `by-platform`, and Soundcharts `identifiers` stores the Spotify ID. Homonyms require a selection and are never merged.

**Frontend.** Artist Intelligence gained:
- mode selector and Spotify URL input;
- six-stage progress, with a 210 s client timeout;
- provider status list, identity panel with a **Confirm** action, and data-quality warnings;
- validation labels, cost, cache status and last-research time;
- an "unreliable" label when relevance coverage is below 50%.

| Path | Responsibility |
| --- | --- |
| backend/providers/openai_research.py | Responses request, citation collection, strict schema, validation through `WebResearchProvider.apply` |
| backend/services/research_budget.py | Pricing, reservations, persistent usage, budget and request limits |
| backend/services/identity.py | Spotify URL parsing, identity mappings, evidence-based identity assessment |
| backend/tests/test_openai_research.py | Mocked OpenAI, budget, modes, cache, Ian homonym regression, Spotify URL and streaming tests |
| scripts/openai_research_check.py | Bounded live verification with a per-run budget |

**Verification on 2026-12-12**

| Check | Type | Result |
| --- | --- | --- |
| Backend suite | Mocked | 84 passed, 1 opt-in live test skipped. The 8 new tests cover the Ian homonyms, cited-quote validation, budget refusal before sending, cache reuse, partial results on OpenAI failure and the stream stages |
| Frontend tests and production build | Local | Passed |
| `qa_smoke.py`, with and without key | Local | Passed |
| Soundcharts sandbox (Billie Eilish, Tones and I, Spotify URL `2NjfBq1NflQcKSeiDooVjY`) | **Live** | Spotify URL resolved to `sc:ca22091a-…`. The Spotify ID was read from `/identifiers`. Worldwide listeners were VERIFIED with `provider_consistent`. RO reach stayed unavailable |
| UI with Playwright (Vite + backend, sandbox, no OpenAI key) | **Live** | Mode selector, provider statuses, identity panel, "OpenAI not configured" status, and SQLite cache reuse on the second request all shown. Archive "Ian" resolved via `history:` |
| OpenAI web search (Ian, RAVA, Oscar, INNA, Travis Scott) | **Not run** | `OPENAI_API_KEY` is not set in this environment. No OpenAI requests were made and $0 was spent |
| Soundcharts production (Ian UUIDs, RAVA, Oscar, INNA) | **Not run** | Only sandbox credentials are available. The sandbox serves two artists and only the search term "billie eilish" |

The sandbox intermittently returned HTTP 401 for valid sandbox credentials, either on metadata (research fails with a 503 message) or on streaming (the provider is marked `partial`). MusicBrainz timed out from this network during the session.

**Live commands once keys are available** (backend terminal):

```powershell
$env:OPENAI_API_KEY = Read-Host 'OpenAI API key' -MaskInput
$env:CROWDOS_SOUNDCHARTS_APPROVED = '1'
$env:SOUNDCHARTS_CLIENT_ID = Read-Host 'Soundcharts client ID'
$env:SOUNDCHARTS_CLIENT_SECRET = Read-Host 'Soundcharts client secret' -MaskInput
.\.venv\Scripts\python.exe scripts/openai_research_check.py --budget 1 --artist sc:11e81bcd-6ed9-eb76-9c69-a0369fe50396 --artist sc:d4bb3a88-361b-474a-a2ca-a01bcfd52d28 --artist RAVA --artist Oscar --artist INNA --artist "Travis Scott"
```

### Romania-first Artist Intelligence

Research now resolves a target market before presenting audience evidence. The `market` profile field exposes national listener counts and shares, cities, chart ranks, search interest, demographics, appearances, edition-level records, and the estimated relevance score. SQLite continues to cache live profiles by artist and country. The profile cache key changed so legacy Soundcharts country plots cannot surface as nationwide counts. Research refreshes those profiles and reuses independent caches where applicable.

The bundled Romanian archives supply stable fallback identities and previous lineup listings for Beach, Please!, UNTOLD, Electric Castle, Neversea, and SAGA. The forecast consumes local listener or matched-share evidence and historical lineup relationships. It keeps global listeners as context and applies the configurable reach-strength prior where country data is missing. Ticket Forecast exposes unconstrained demand, inventory-constrained sales, and both deltas between lineups. [Provider setup and evidence policy](DATA_SOURCES.md#romanian-market-sources-and-access)

### Romania-first verification

The Soundcharts consistency follow-up reproduced the reported Ian counts in regression tests. The production transcript provided endpoint statuses and mapped values. It omitted raw response rows and timestamps. Fresh calls for Ian, INNA, RAVA, Oscar, Travis Scott, Yeat and Playboi Carti were blocked by unavailable production credentials in the verification terminal. A separate DNS probe for the Soundcharts host also failed. The cached Travis Scott profile and the separate lowercase `ian` UUID had worldwide values but no Romanian coverage value to compare. The prevalence of this inconsistency is unverified. [Diagnostic procedure and interpretation](DATA_SOURCES.md#soundcharts-spotify-consistency-checks)

The December 12, 2026 run used the real application adapters with fresh temporary research state. The workspace could not resolve MusicBrainz or reach LM Studio at `127.0.0.1:1234`. No approved Soundcharts production credentials were in the backend environment. The LM Studio readiness gate prevented Wikidata, DDGS, and page download calls. Forecasts below use sourced historical CSV records with an uncertain 35% reach-strength prior. The global and national streaming metrics, national audience share, city figures, chart performance, Trends, demographics and artist-specific concert counts were unavailable for every artist in this run.

| Artist | Romanian historical evidence | Relevance (estimated) | End-to-end | Model calls | Forecast |
| --- | --- | ---: | ---: | ---: | --- |
| Travis Scott | Beach, Please! 2024 · [Profit.ro](https://www.profit.ro/stiri/life/cati-bani-intra-in-marile-festivaluri-din-romania-untold-suntem-al-treilea-ca-marime-din-lume-selly-beach-please-21720608) | 25 | 6.03 s | 0 | Compatible |
| Yeat | Beach, Please! 2024, 2025, 2026 · [Organizer archive](https://beach-please.ro/previous-editions) | 50 | 5.73 s | 0 | Compatible |
| Playboi Carti | Beach, Please! 2026 listing, performance disputed · [Organizer archive](https://beach-please.ro/previous-editions) · [InfoMusic](https://www.infomusic.ro/2026/07/playboi-carti-nu-a-venit-beach-please-2026-ce-spun-organizatorii/) | Unavailable | 5.72 s | 0 | Compatible |
| INNA | Neversea 2019 · [iConcert](https://www.iconcert.ro/recenzii/neversea-festival-2019) | 25 | 5.62 s | 0 | Compatible |
| Ian | Beach, Please! 2022 · [Organizer archive](https://beach-please.ro/previous-editions) | 25 | 5.67 s | 0 | Compatible |
| Oscar | Beach, Please! 2022 · [Organizer archive](https://beach-please.ro/previous-editions) | 25 | 5.75 s | 0 | Compatible |
| RAVA | Beach, Please! 2022 · [Organizer archive](https://beach-please.ro/previous-editions) | 25 | 5.64 s | 0 | Compatible |
| Subcarpați | Electric Castle 2018 and 2023 · [Monitorul de Cluj](https://www.monitorulcj.ro/electric-castle/111608-10-ani-de-la-prima-editie-de-electric-castle-festivalul-s-a-lansat-cu-32000-de-participanti-92-de-artisti-si-4000-de-camperi) · [Știrile ProTV](https://stirileprotv.ro/show-buzz/entertainment/final-intens-pentru-electric-castle-2023-s-au-facut-deja-primele-abonamente-pentru-editia-10.html) | 50 | 5.69 s | 0 | Compatible |

Available scores in this run had 25% evidence coverage and about 19% confidence. Year-only listings from 2026 appear in the profile and first enter scoring in 2027. Both test lineups reached the 100,000-ticket inventory ceiling. Unconstrained demand was 299,040 for the eight-artist lineup and 123,217 for Travis Scott alone. These are scenario outputs from the configured prior and synthetic market.

Backend regression verification passed 73 tests with one opt-in DDGS live test skipped. Frontend verification passed both tests and the production build. FastAPI and Vite both reported successful startup. Browser control was stopped before the app flow could be verified.

Phase 01 remains intact. The React shell reads festival state, shows the Beach, Please!-inspired demo inventory and assumptions, and edits three stages through FastAPI. The demo has 30,000 already-sold tickets and a maximum inventory of 100,000. Stage edits persist in JSON.

Phase 02 adds the artist search and evidence view, an automated research service, optional public-source AI enrichment, organizer artist submissions, and historical CSV imports. Search resolves identity through the SQLite cache, then the configured Soundcharts music intelligence provider, then MusicBrainz, then organizer and local records, tolerating an outage in any one provider. Search shows candidate IDs, origin country and disambiguation. Select an ID to research or refresh a profile for a target festival country. A `sc:` Soundcharts identity contributes a Spotify listener count, per-country listener geography and related artists; a `soundcharts` identifier on another identity links it for the same enrichment. Name-only research accepts a single exact candidate and returns HTTP 409 with choices whenever selection is needed. The festival country scopes enrichment and caching. Artist origin comes from the chosen identity.

Phase 03 adds a forecast comparison view and a deterministic NumPy engine. Users can change lineup membership, market inputs and conversion assumptions. Each run returns an affinity matrix, artist network, synthetic audience segments, ticket-demand and attendance projections, and comparisons. Research a live artist for the target country before selecting it in a forecast. Demo artists and organizer submissions are available locally.

Phase 04 adds constrained scheduling, a seeded weighted-agent crowd model and interactive schedule playback. It reuses the selected forecast lineup, segment attendance estimates, artist preferences and affinity matrix. The frontend shows the generated or supplied original schedule beside the optimized schedule. Both use the same forecast, venue graph and simulated audience.

Phase 05 adds a seven-page desktop workspace with a shared venue, forecast draft, last comparison and schedule simulation. Overview shows live forecast and simulator outputs. The Artist Intelligence, Audience Graph, Ticket Forecast, Lineup Optimizer, Crowd Simulation and Data Sources pages share the same state through the existing React application. Demo reset restores the ticket and stage fixture and resets the current frontend workflow. It preserves research caches, organizer submissions and historical imports.

| Path | Responsibility |
| --- | --- |
| frontend/src/ArtistResearch.tsx | Artist search, candidate selection, research, evidence display, refresh, and CSV upload |
| backend/main.py | FastAPI app factory and research, forecast and simulation router registration |
| backend/research_routes.py | Artist and historical ingestion endpoints |
| backend/models/contracts.py | Canonical shared contracts, including ArtistEvidence and HistoricalEvent |
| backend/models/research.py | Search, manual input, import, and research API contracts |
| backend/providers/ | Soundcharts, MusicBrainz, Last.fm, Ticketmaster, manual and demo adapters, HTTP client, DDGS and optional SearXNG search (search.py), approved-page download with Trafilatura and optional Playwright (website.py), LM Studio client (local_model.py) and grounded extraction (web_research.py) |
| backend/services/artist_research.py | Identity resolution, enrichment, four parallel research slots, per-key cache control |
| backend/services/research_store.py | SQLite persistence for cached searches, profiles, permitted pages, manual artists and historical events |
| backend/services/festival_state.py | Phase 01 festival configuration and atomic JSON writes |
| data/ | Festival and artist fixtures, sample CSV, and empty website policy template |
| backend/forecast_routes.py | Forecast defaults and comparison routes |
| backend/models/forecast.py | Forecast request and response contracts |
| backend/services/affinity.py and forecast_evidence.py | Similarity, comparability, local reach and historical evidence |
| backend/services/audience.py and ticket_forecast.py | Population allocation, demand, inventory, uncertainty and comparison |
| frontend/src/TicketForecast.tsx | Editable lineup comparison and forecast results |
| data/forecast_demo.json | Fictional market and default lineups |
| backend/models/simulation.py and backend/simulation_routes.py | Schedule, zone, trajectory, metrics and simulation API contracts |
| backend/services/scheduling.py | Hard constraints, deterministic feasibility search and local improvement |
| backend/services/festival_graph.py and crowd_simulation.py | Festival topology, shortest paths, weighted agents and crowd frames |
| backend/services/simulation_service.py | Shared forecast and cohort for both schedule evaluations |
| frontend/src/App.tsx | Navigation, shared state, overview, affinity visualization and source workspace |
| frontend/src/CrowdSimulation.tsx | Stage timetable, schedule comparison and 2.5D Canvas playback |
| MODEL_ASSUMPTIONS.md | Equations, parameter values, evidence formats and calibration limits |
| docs/architecture.md | Phase 01 wire conventions and boundaries |
| DATA_SOURCES.md | Provider setup, official documentation, licensing and evidence rules |

TypeScript mirrors are in frontend/src/contracts.ts. Preserve the existing contract fields, including ArtistProfile.metrics and HistoricalEvent.metrics, when extending the system. Numerical evidence uses collected and reported dates separately. DataSource URLs are nullable for sources that have no public URL, such as a local fixture or private organizer submission.

## Phase 06 · AI Copilot

**Open Copilot** in the dashboard header or select **AI Copilot** in the sidebar. Choose the active lineup, then select a suggested question or enter a specific planning question. The panel streams the actual tool name and progress and displays separate evidence, model assumptions and limitations. It can compare candidate lineups, rank researched additions, inspect artist provenance, replay the optimizer for the current schedule and calculate seeded crowd trade-offs.

The Responses API routes calls through twelve allowlisted, validated functions. The model selects evidence and proposal IDs. The server renders ticket numbers, artist metrics, citations and lineup deltas from actual tool results. The model receives compact records and aggregate results. Crowd frames and workspace credentials stay on the backend. The fallback uses deterministic question routing and returns the same server-calculated formats.

An alternative calculated against the current lineup can become a preview. Open the preview, review both rosters and their modeled sales, then confirm **Apply scenario**. Confirmation consumes a one-use token valid for ten minutes and bound to the forecast draft and festival state. Applying updates the selected browser draft and opens Ticket Forecast for recalculation. It does not publish or persist a lineup. A changed draft or venue requires a new comparison.

| Path | Responsibility |
| --- | --- |
| frontend/src/Copilot.tsx | Questions, progress, evidence, preview and explicit approval |
| backend/copilot_routes.py and backend/models/copilot.py | JSON, progress stream and confirmation contracts |
| backend/services/copilot.py | Responses exchanges, deterministic routing and short-lived approvals |
| backend/services/copilot_tools.py | Validated read-only planning functions, per-turn caches and evidence formatting |
| backend/providers/copilot_responses.py | Optional server-side model adapter |

Set `OPENAI_API_KEY` and `CROWDOS_COPILOT_MODEL` in the backend process environment to enable OpenAI. `OPENAI_MODEL` is the fallback model name. Set `CROWDOS_COPILOT_REASONING_MODEL` to opt into a stronger model for lineup, scheduling and crowd requests. Artist web research no longer uses OpenAI: it searches with DDGS and extracts with a local LM Studio model (see DATA_SOURCES.md). Choose supported models with Responses function calling and structured outputs. The copilot itself exposes no general web search. Its research tool delegates to the existing permitted-provider discovery and shares the artist profile and search caches.

The service allows two concurrent turns. A turn is bounded by five model requests, 900 output tokens per model request, eight planning tool calls, two artist searches, one uncached non-demo research call and one distinct simulation. The service checks a 48-second turn budget before additional work. Individual provider operations retain their existing HTTP timeouts and the research provider retains its own search and source limits. Proposal state is local to the running server and expires on restart.

OpenAI integration references [Function calling](https://developers.openai.com/api/docs/guides/function-calling) and [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

## API

| Method and path | Request | Result |
| --- | --- | --- |
| GET /api/health | None | 200 status and service |
| GET /api/festival | None | 200 FestivalConfiguration |
| PUT /api/festival/tickets | JSON with tickets_sold and ticket_inventory | 200 updated festival state with user-provided provenance, 422 invalid counts |
| POST /api/festival/reset-demo | None | 200 restored demo ticket and stage state |
| POST /api/festival/demo | JSON with name | 201 named demo festival initialized from the local fixture |
| PUT /api/festival/stages/{stage_id} | StageUpdate with name, capacity, map_x and map_y | 200 updated configuration, 404 unknown stage, 422 invalid fields |
| GET /api/artists/search | name query parameter | 200 ArtistSearch candidates and provider notices |
| POST /api/artists/research | JSON with country and artist_id or name | 200 ResearchResult, 409 identity selection, 404 no artist, 429 busy, 503 provider unavailable |
| POST /api/artists/refresh | JSON with artist_id and country | Re-fetches and updates ResearchResult |
| GET /api/artists/profile/{artist_id} | country query parameter | 200 cached ResearchResult, 404 missing or expired profile |
| POST /api/artists/manual | ManualArtist JSON | 201 stable manual artist candidate |
| POST /api/historical-events/import | UTF-8 request body with Content-Type text/csv | 201 imported event count, 413 oversized, 415 unsupported media, 422 invalid content |
| GET /api/historical-events | None | Stored historical events, up to 1,000 |
| GET /api/forecast/defaults | None | 200 synthetic market, settings, demo artist identities and two editable lineups |
| POST /api/forecast/compare | ForecastRequest with market, two to six lineups, and optional settings, candidates, committed artists and fan preferences | 200 ForecastComparison, 422 invalid inputs or missing resolved profiles |
| POST /api/simulation/compare | SimulationRequest with an existing ForecastRequest, lineup_index, optional plan and crowd settings | 200 SimulationComparison with schedules, metrics, deltas and frame arrays, 409 infeasible placements or search limit, 422 invalid inputs or missing resolved profiles |
| POST /api/copilot/ask | ForecastRequest, lineup_index, question, optional candidate_ids and schedule | 200 structured brief, evidence and optional lineup preview. Returns 429 when both analysis slots are busy |
| POST /api/copilot/stream | Same request as ask | NDJSON progress events followed by a structured result or an error |
| POST /api/copilot/apply | The same forecast context, one-use token and confirmed true | Approved artist IDs for the browser draft, or 409 for missing approval, expired token, or changed context |

Each ResearchResult includes profile, cached and notices. Normal profiles cache for one hour by artist ID and target country. A temporary enrichment failure shortens the cache to five minutes. Search caches resolved live provider candidates (Soundcharts and MusicBrainz) for 30 minutes and short-lived provider failures for two minutes. Explicit refresh re-runs providers and bypasses the valid profile and page caches.

### Historical CSV

See data/history_example.csv for a fictional example. Required headers are event_id, event_name, starts_at, location, country, and lineup. starts_at includes a time-zone offset and lineup names use a pipe separator. Optional columns are artist_ids, ticket_inventory, actual_tickets_sold, attendance_date, daily_attendance, venue_capacity and source_url. Supply pipe-separated stable artist IDs for co-appearance analysis. Names remain available for display. Supply both attendance_date and daily_attendance on a daily row. Repeat the same event metadata for additional days. Counts must agree when repeated and actual tickets sold must fit within inventory when both are given. The import validates the entire file before writing. Importing an existing event_id replaces its event snapshot. The limit is 256 KiB and 1,000 rows per upload.

### Forecast workflow

Open the Ticket forecast section, pick artists for at least two lineups, and select Compare lineups. Select Add to forecast options on a researched artist to make it available in the comparison. The forecast route uses existing profiles and executes locally. Re-run artist research explicitly after a live profile expires. A comparison can contain empty lineups to show baseline demand. The response includes models and evidence diagnostics, a fixed low/base/high sensitivity range, optional reproducible sampled quantiles, artist removals, recommendations, and inventory-adjusted attendance.

The current festival state provides ticket ceilings and already-sold counts. Forecast dates, location and market population are scenario inputs. MODEL_ASSUMPTIONS.md records what constitutes comparable evidence and why the current model uses heuristic scenarios.

### Schedule and crowd workflow

After a forecast comparison, choose a lineup in **Lineup Optimizer**, set the agent count and seed, and select **Regenerate schedule**. Use the stage timetable to switch schedules and inspect a set. Use **Crowd Simulation** to play or restart the clock, scrub the timeline, change speed, switch between schedules, and toggle occupancy heat. Playback places sampled agents at backend frame coordinates and interpolates positions only when successive samples share a modeled path. The controls run up to seven days within the forecast dates and accept shared opening and closing times and set length. Supply a custom plan through the API for per-artist durations, separate operating windows, availability, allowed stages, fixed slots, a custom original schedule, repeated sets, or stage distance overrides.

Organizer submissions can attach an optional `image` object with an HTTPS `url`, `credit` and `rights`. Supply only images licensed for the workspace. The Artist Intelligence profile displays attributed submitted images when available and uses initials in search cards.

The plan indexes days starting at 1 on the forecast start date. Clock fields are local minutes after midnight. An operating window covers the entire reserved stage block from setup through transition. Availability covers setup and performance. A repeated artist needs time between sets to walk along the shortest venue path, using the scheduling transfer assumption of 72 metres per minute. A stage with zero configured capacity is closed to performances.

When the original schedule is omitted, the solver loads fixed slots, then searches time and stage candidates with bounded backtracking and places the most constrained performance first. The default candidate grid is one minute. Wider grids preserve window boundaries and the starts implied by fixed-block endings. Local search tests relocations and pair swaps, accepting a lower composite cost while preserving all hard constraints. OR-Tools was unavailable in the workspace, so the solver uses deterministic local search with bounded feasibility search. The result reports the objective cost, affinity conflict, missed preferred access, capacity pressure, walking pressure and timing convenience. The objective weights are 4.0, 2.5, 2.0, 0.6 and 0.2 respectively for the five costs after the total. Forecast affinity and overlapping preferences contribute to concurrent-set conflicts. The capacity and preferred-access estimates use the common cohort's weighted attendance windows. The crowd simulator then evaluates both schedules independently with that cohort, so each actual simulated metric can move in either direction.

Both schedules use the same 1,000–5,000 representative agents with weights derived from the forecast's expected segment attendance. A seed fixes individual preferences, walking speeds, rest choices, arrival waves, visit windows and day participation. Agents can attend multiple days. Daily attendance counts unique people on that day, simultaneous attendance counts people inside at that moment, and the forecast supplies festival-wide unique attendance and total tickets. Each frame conserves the day's assigned audience across zones, paths, people waiting to enter and departed people.

The venue graph uses the configured three demo stages, entrance, food, rest, toilets and weighted walkways. Custom stage distances set direct link lengths. Shortest path distances govern transfers and agent route choices. The behavior model combines scheduled and upcoming artists, artist preference, walking cost, relative occupancy and amenity preferences. Agent decisions and movement run at a configurable timestep. Exported frames include performance boundaries and use a configurable cadence between them. They contain all zone counts, active sets, stage capacity excess and sampled agent coordinates. Stage utilization measures mean occupancy during active set minutes relative to nominal capacity. Capacity pressure measures modeled person-minutes above nominal stage capacity. Preferred performance visits are weighted person-performance counts with a minimum dwell of 10 minutes or one-third of set length, whichever is shorter. Use these results for illustrative schedule comparisons. Physical crowd safety validation is outside the model scope.

`SimulationRequest.plan` accepts this shape. Artist IDs and performance counts must match the selected lineup, unless repeat performances are enabled for selected artists.

```json
{
  "day_count": 1,
  "operating_hours": [{"day": 1, "start_minute": 900, "end_minute": 1320}],
  "performances": [
    {"id": "set-a", "artist_id": "demo:harbor-static", "duration_minutes": 50,
     "setup_minutes": 10, "transition_minutes": 10, "allowed_stage_ids": ["main", "beach"]},
    {"id": "set-b", "artist_id": "demo:neon-tide", "duration_minutes": 50,
     "availability": [{"day": 1, "start_minute": 960, "end_minute": 1260}]}
  ],
  "fixed": [{"performance_id": "set-a", "stage_id": "beach", "day": 1, "start_minute": 980}],
  "stage_distances": [{"from_stage_id": "main", "to_stage_id": "beach", "meters": 320}]
}
```

Set `original` to a full list of placements using performance_id, stage_id, day and start_minute. Omit it to generate the original using the same hard constraints.

## Startup

Use Python 3.11+ and Node 20.19+ on major version 20, or Node 22.12+. Run from the project root.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

In a second terminal:

```powershell
npm.cmd --prefix frontend install
npm.cmd --prefix frontend run dev
```

Open http://localhost:5173. Run one backend worker for shared pacing and Phase 01 JSON state. Vite reads CROWDOS_API_TARGET from the root .env or process environment. Export backend settings to the backend process environment using .env.example as a reference. Demo research and manual input require no key. The dev API is intended for local use. An authenticated deployment is required before exposing organizer imports or paid research beyond the local workspace.

## Verification

Phase 07 integrated the Soundcharts music intelligence provider into the artist pipeline. The frontend production build and all 56 backend tests passed (14 new Soundcharts tests covering token and legacy-key authentication, invalid credentials, token refresh, search, identity collisions, metadata identity mismatch, missing demographics, incomplete responses, rate-limit cooldown, provider outage, cache reuse, forecast scope mapping, offline compatibility, and linked-identity enrichment). A bounded live verification ran against the public Soundcharts sandbox with its documented demo credentials, using `scripts/soundcharts_check.py`. For "Billie Eilish" it resolved the identity and returned genres, related artists, 77.8 million Spotify monthly listeners, and country and city listener counts, in four external requests. The second research call was served from cache with no requests. For festival country GB the forecast used the VERIFIED 1.12 million GB listener count as local reach. Run the same script with the team's credentials to verify the production plan.

Phase 06 passed the frontend production build and 42 backend tests. The mocked Responses API test completes function calling and returns calculator-derived evidence through FastAPI. Other tests cover streamed progress, deterministic scheduling explanations, the tool allowlist and budget, and rejection of missing confirmation, stale state and token reuse. A live local Uvicorn smoke test verified the deterministic NDJSON stream and explicit scenario approval. No OpenAI key or model was configured in this workspace, so a live OpenAI exchange remains unverified.

Phase 05 passed the production build and all 37 backend tests. The integration test edits ticket counts, researches a demo artist, calculates a forecast against the updated inventory, checks simulated frames, and confirms demo reset restores the original ticket counts. The browser walkthrough remains unverified. The local preview connection timed out and the browser origin permission was declined on retry.

The frontend production build and all 35 backend tests passed. The nine Phase 04 tests cover fixed and custom originals, operating hours, availability, stage block and transfer constraints, an exact-minute plan, a tight swap, population conservation, deterministic trajectories, lineup changes, zero attendance and the HTTP endpoint. Vite and Uvicorn passed a live smoke test for the forecast defaults and simulation comparison through the frontend proxy. The workspace's Microsoft Store virtual-environment launcher was inaccessible, so the smoke test used a local Python 3.12 runtime with the project's installed dependencies. External artist services were exercised with mocked provider HTTP responses.

A separate run with 5,000 representatives verified per-frame population conservation for both schedules. For Lineup A with the default seed and 2,000 representatives, objective cost moved from 1.842 to 0.517. Preferred-performance visits moved from about 5,800 to 23,654, and modeled satisfaction from 33.0% to 64.9%. Walking increased from 20.7 to 25.2 minutes per attendee. Stage-capacity excess person-minutes were zero in both runs. These are outputs of the illustrative behavior model.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
npm.cmd --prefix frontend run build
Invoke-RestMethod 'http://127.0.0.1:8000/api/health'
Invoke-RestMethod 'http://127.0.0.1:8000/api/artists/search?name=Neon%20Tide'
$demo = '{"artist_id":"demo:neon-tide","country":"RO"}'
Invoke-RestMethod 'http://127.0.0.1:8000/api/artists/research' -Method Post -ContentType 'application/json' -Body $demo
Invoke-RestMethod 'http://127.0.0.1:8000/api/artists/profile/demo:neon-tide?country=RO'
$forecast = Invoke-RestMethod 'http://127.0.0.1:8000/api/forecast/defaults'
$forecastBody = @{market=$forecast.market; lineups=$forecast.lineups; settings=$forecast.settings} | ConvertTo-Json -Depth 12
Invoke-RestMethod 'http://127.0.0.1:8000/api/forecast/compare' -Method Post -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($forecastBody))
$simulationBody = @{forecast=(@{market=$forecast.market; lineups=$forecast.lineups; settings=$forecast.settings}); lineup_index=0; crowd=@{seed=42; agent_count=2000}} | ConvertTo-Json -Depth 16
Invoke-RestMethod 'http://127.0.0.1:8000/api/simulation/compare' -Method Post -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($simulationBody))
$copilotBody = @{forecast=(@{market=$forecast.market; lineups=$forecast.lineups; settings=$forecast.settings}); lineup_index=0; question="Compare the lineup drafts for this festival."} | ConvertTo-Json -Depth 16
Invoke-RestMethod 'http://127.0.0.1:8000/api/copilot/ask' -Method Post -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($copilotBody))
```

## Remaining MVP phases

| Phase | Minutes | Deliverable |
| --- | ---: | --- |
| 01 · Architecture | 8 | Contracts, shared state and vertical slice |
| 02 · Artist research | 20 | Artist pipeline and historical ingestion. Target resource allocation 20%. |
| 03 · Audience and forecasting | 25 | Affinity, synthetic population, ticket forecasts and lineup comparisons. Target resource allocation 25%. |
| 04 · Scheduling and crowd simulation | 20 | Constrained optimization, simulated attendees and playback. Target resource allocation 17%. |
| 05 · Frontend and digital twin | 22 | Seven connected workspace pages, ticket controls and Canvas playback. Target resource allocation 13%. |
| 06 · AI Copilot | 15 | Grounded tool routing, deterministic fallbacks and confirmed draft changes. Target resource allocation 13%. |
| 07 · Final verification | 10 | Offline startup, QA, four-minute demo and release handoff. Target resource allocation 7%. |
| **Total** | **120** | |

## Post-release work

1. Reuse ForecastRequest, SimulationRequest and the existing constraints. Persist the forecast, artist and performance IDs, plan settings, seed and schedule when saving named comparisons.
2. Build schedule-editing controls over the existing plan fields, including fixed placements and per-artist availability.
3. Preserve the same-cohort evaluation design and the distinction between unique attendees, daily attendance and simultaneous attendance.

## Phase 07 · Keyless local research (now the optional LOCAL mode)

> Superseded as the default by Phase 08 (Soundcharts + history + OpenAI). Kept for LOCAL mode; dependencies are in `backend/requirements-local.txt`.

Artist research runs natively on Windows with no Docker, WSL, SearXNG or paid key. Pages are tried in this order: organizer source URLs, then Wikipedia articles linked from the artist's Wikidata item (found through MusicBrainz), then DDGS search (default backend `wikipedia`). Pages are downloaded with HTTPX under `data/site_policies.hackathon.json`, and their text is extracted with Trafilatura and BeautifulSoup. Qwen3.5-4B in LM Studio (`qwen3.5-4b` at `http://127.0.0.1:1234/v1`, thinking off) extracts facts per page. The validation rules in DATA_SOURCES.md decide what is stored. Soundcharts and MusicBrainz work as before.

| Path | Responsibility |
| --- | --- |
| backend/providers/search.py | DDGS and optional SearXNG, backend allowlist, six-hour CAPTCHA cooldown stored in SQLite |
| backend/providers/local_model.py | LM Studio client on loopback only, one call at a time, schema-constrained, records reasoning tokens |
| backend/providers/web_research.py | Ordering of organizer, Wikidata and search pages, per-page extraction, evidence validation |
| backend/providers/website.py | Approved-page download, robots, address pinning, Trafilatura, optional Playwright |
| data/site_policies.hackathon.json | Policy template approving ro/en Wikipedia `/wiki` paths |
| scripts/lmstudio_check.py · search_check.py · research_e2e.py | Model, search and end-to-end research checks |

Verified on 2026-12-12 against live services:

- **Model.** `lmstudio_check.py` got schema-valid output with 0 reasoning tokens in 14 s per page. Romanian "4.500 de spectatori" was matched, an unstated period became "Not stated in excerpt", and no listener count was invented.
- **Soundcharts only** (public sandbox): Billie Eilish and Tones and I returned VERIFIED Spotify listener totals and country reach. RO is not among their top countries, so RO reach stayed unavailable.
- **Local AI without keys or Soundcharts.** Subcarpați got genres from en.wikipedia (found by DDGS). Travis Scott got Wikipedia pages through Wikidata Q13605596 and an Astroworld appearance with an unavailable date, venue and country. No audience metric was found for either, so all audience metrics stayed unavailable.
- **Organizer URLs with search off.** The ro.wikipedia Subcarpați article gave seven genres and two Timișoara appearances (country RO, date unavailable). The unapproved www.untold.com URL was rejected with a notice.
- **Combined Soundcharts and local AI** (GB market): Soundcharts VERIFIED reach of 269,383 listeners for Tones and I reached the forecast, and Wikipedia added similar artists for Billie Eilish.
- **Frontend.** Driven through Playwright, the Artist Intelligence page showed genres, appearances with "Date unavailable" and "Venue unavailable", the unavailable metrics, and source links labeled "organizer-supplied URL" or "found via".

Known limits: the Soundcharts sandbox only allows the search term "billie eilish"; other sandbox artists must be researched by UUID. In our tests Wikipedia gave no audience numbers. A full research run takes 25 to 60 s per artist with local inference. The Copilot's 48-second turn budget may end before an uncached web-research call finishes.
