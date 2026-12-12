# CROWDOS architecture

The React application fetches festival state from FastAPI over relative /api paths. Vite proxies these requests in development and preview. Production hosting must route /api to the backend under the same origin. FastAPI uses Pydantic for request and response validation. The festival store validates the demo or persisted JSON before use and writes updates by atomic file replacement. Run one backend worker while using this file store.

Python models in backend/models/contracts.py define the canonical wire shape. frontend/src/contracts.ts mirrors their JSON names and nullability. Keep them synchronized whenever contracts change. Date and time fields are ISO 8601 strings with an offset. IDs are strings. Map coordinates are normalized ratios with origin at the top left.

Quantitative output uses DataObservation. Its source includes a platform and a nullable source URL. Its timestamp identifies the observation, and its unit is explicit. Uncertainty is either a same-unit interval with a method or null when unknown. UNAVAILABLE requires a null value. VERIFIED requires a source URL and represents a checked claim. ESTIMATED is an inferred value, DEMO is illustrative, and USER_PROVIDED is entered by the operator. Direct stage edits accept plain numbers at the API boundary, where the service attaches provenance to each changed value before persisting it. Unchanged observations retain their original provenance.

## Research

Provider adapters in `backend/providers` normalize identity and evidence. `services/artist_research.py` runs the research pipeline (identify, Soundcharts, history, research, validate, build) and caches profiles in SQLite. There are four modes:

| Mode | What runs |
| --- | --- |
| QUICK | Soundcharts and the Romanian festival CSVs (`services/market_history.py`) |
| HYBRID (default) | QUICK, plus OpenAI Responses `web_search` (`providers/openai_research.py`) for open local-market gaps, budgeted by `services/research_budget.py` |
| AI RESEARCH | OpenAI on every cache miss |
| LOCAL (optional) | DDGS search, approved-page download (`providers/website.py`, Trafilatura and BeautifulSoup), and Qwen3.5-4B in LM Studio (`providers/local_model.py`). Dependencies are in `backend/requirements-local.txt` and are imported lazily |

All web evidence passes the shared validation rules in `providers/web_research.py` (`WebResearchProvider.apply`). Identity links require evidence (`services/identity.py`). DATA_SOURCES.md describes the evidence and provider boundaries.

## Market intelligence and forecasting

- `services/artist_market.py` builds Romanian Market Intelligence and the relevance score.
- `services/artist_demand.py` builds the Artist Demand Potential score, which is display-only.
- One demand engine (`services/ticket_forecast.py`) serves Ticket Forecast, lineup comparison, Artist Impact (`ForecastService.artist_impact`: Scenario B minus Scenario A), recommendations and the Copilot.
- Artist reach comes from `services/forecast_evidence.artist_reach`. Measured national reach takes precedence. Otherwise `services/adaptive_reach.py` adjusts the reach prior with artist evidence; `reach_model: fixed` keeps the prior unchanged.
- Forecast recalculation reads cached profiles only and makes no external requests.
- Scheduling and simulation consume forecast results. The UI uses Recharts for quantitative charts and Canvas for the crowd map.
