# CROWDOS final QA

> **Update 2026-12-12 (cleanup release).** The backend suite now has 101 tests (100 pass, 1 opt-in live test skipped). The tests cover OpenAI research (mocked), identity, Demand Potential, Adaptive Reach and Artist Impact. The frontend build, 2 frontend tests and the offline smoke test pass. The section below records the original Phase 06 QA run.

The production frontend build, 42 backend tests, two frontend playback tests, and isolated live HTTP smoke tests passed. The smoke tests started Uvicorn and Vite together and sent real requests through the Vite API proxy. Both the credential-free and synthetic credential-sentinel modes passed.

| Requirement | Executed coverage |
| --- | --- |
| Frontend and backend start | Both servers ready. Verified root HTML, production build and transformed workspace modules. |
| Create festival, search artists, check source labels and missing credentials | Created a named offline demo, searched both Neon Tide identities, inspected local profile provenance and status, and checked the ambiguous name returns HTTP 409. Verified fixture metrics are DEMO or UNAVAILABLE. |
| Add/remove artists, compare two lineups, forecasts respond to inputs and respect inventory | Live comparison varied artist lists and recalculated under a reduced inventory. Backend tests cover removal, replacement, uncertainty, stock and population bounds. |
| Deterministic audience affinity | Repeated live forecast and compared its full affinity result. |
| Hard schedule constraints | Backend tests exercise fixed placements, availability, stage overlaps, setup and transition buffers, travel, exact-minute slots, and infeasible requests. Live smoke checked reserved operating windows and unique artist scheduling. |
| Simulation responds and conserves population | Live original and optimized schedules produced different frames. Every frame reconciled zones, paths, arrivals and departures against the daily cohort. Backend tests checked seed reproducibility and movement. |
| Simulation controls | Automated tests executed the shared playback state code for play/pause, restart, scrub, speed, schedule/day switching, heat toggle and end of timeline. Interactive browser clicks and Canvas appearance remain unverified. |
| Copilot uses application results | Live offline Copilot comparison matched the forecast endpoint output. Explicit confirmation was enforced. An automated mocked OpenAI exchange executed function calling against the real forecast service. |
| Failure handling | Live API rejected invalid inventory, missing or ambiguous artists and unconfirmed proposals. Backend tests cover provider failures, missing profiles, infeasible schedules, stale approvals and tool validation. |
| Key handling | A synthetic sentinel was present in the backend and Vite process environment during the smoke test. It was absent from sampled served frontend modules and successful API responses. The OpenAI client uses server-side credentials. |
| Navigation and primary buttons | Frontend entry modules built and served. Handlers were inspected in source. Browser-based link and click checks remain open. |

## Unfinished or unverified

- The managed browser previously declined permission for the local preview. Final QA did not retry that blocked browser action. Browser rendering and the complete click-through remain unverified.
- Live OpenAI function calling and external provider calls remain unverified in this release run. The offline demo and mocked protocol tests passed. Soundcharts remains deferred.
- Forecast calibration, physical crowd validation, authenticated multi-user hosting and server-persisted lineup scenarios are outside this release.
