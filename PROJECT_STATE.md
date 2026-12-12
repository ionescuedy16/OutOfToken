# CROWDOS · Project state

_Last updated: NIBIRU 3D digital twin milestone._

## Summary
The workspace was empty, and the user asked to start from scratch. This repository now contains:
- a **FastAPI backend** with the CROWDOS simulation engine, scenario comparison, a lineup optimiser and layout storage;
- a **React + TypeScript + React Three Fiber frontend** whose main view is an interactive 3D digital twin of NIBIRU (Costinești), reconstructed from the official 2026 map.

See `DATA_SOURCES.md` for every source, assumption and provenance label.

## Layout
```
backend/
  crowdos/venue.py        layout loading, px→m conversion, pedestrian graph, all-pairs routes, per-step edge maps
  crowdos/engine.py       seeded zone-flow simulation (population-conserving), queue model, summaries
  crowdos/optimizer.py    slot search for one performance, ranked by simulated congestion/wait
  crowdos/main.py         FastAPI app: /api/health, /lineup, /simulate, /compare, /optimize, /layouts[/{id}], /auth/check
  scripts/export_reference.py   writes frontend/public/sim/reference-sim.json (offline fallback)
  tests/test_engine.py    conservation, determinism, popularity/schedule sensitivity, validation, layout auth
frontend/
  src/data/               nibiru-layout.json (scenery), nibiru-zones.json (46 zones), nibiru-pathways.json (graph), nibiru-lineup-sample.json
  src/lib/                geo (map px↔metres), crowdEngine (agent controller), footprints, layoutOps, materials/shaders, api, simUtils
  src/state/store.ts      zustand store, graphics presets
  src/components/digital-twin/
    NibiruScene, Environment, VenueGeometry, Structures, StageModel, FerrisWheel, CrowdAgents, CrowdHeatmap,
    ZoneLabels, CameraController, Lighting, ZoneDetailsPanel, SimulationTimeline, SimulationMetrics, MapLegend,
    GraphicsSettings, ScenarioPanel, MapEditor, Fallback2D, Prov, Instanced
reference/                official map images (reference only)
scripts/start-dev.ps1, stop-dev.ps1
tools/e2e/                headless Edge acceptance scripts (playwright-core, not an app dependency)
```

## How it works
- **Single source of truth:** the backend engine simulates N attendees in 1-minute steps from 17:00 to 03:00. At every step, not-arrived + inside + in-transit + departed = N; this is asserted and reported.
  - People pick destinations with weights for attraction (time-of-day profiles plus live performances scaled by popularity^1.8), capacity feedback and distance decay.
  - They walk the shortest path on the pedestrian graph. Arrivals and departures respond to the lineup.
- **Agents:** the frontend keeps a fixed pool of K agents (1k/2.5k/5k/10k by preset). Each simulated minute it reconciles agent-to-zone assignments with the backend counts using largest-remainder allocation. Agents that change zone walk the graph with lane offsets and density-based slowdown from a spatial grid. The sampling ratio is displayed.
- **Rendering:** one InstancedMesh for all agents, with a LOD geometry swap. Trees, cars, tents, stalls and umbrellas are instanced. Geometry and material caches are shared. Other features:
  - ShaderMaterials for LED walls, water, planets, light beams and path flows;
  - adaptive DPR via PerformanceMonitor/AdaptiveDpr;
  - bloom on High/Ultra;
  - disposal of the GPU resources each component creates.
- **Offline:** without the API, the map loads the cached reference simulation. Without WebGL, it shows an SVG 2D map with zone selection.

## Verified in this session
- `pytest`: 7 passed.
- `npm run build` (tsc + vite): passes with no TypeScript errors.
- Headless Microsoft Edge (`tools/e2e/shot.mjs`, `flows.mjs`, `offline.mjs`):
  - 3D map loads; iso, top, ground and focus cameras work; search flies to a zone; the zone panel shows provenance-labelled values; the timeline plays.
  - Popularity 85→15 cuts the artist's mean attendance 2483→244.
  - Moving Nova Pulse from 21:00 to 23:00 drops arena occupancy at 21:45 from 3182 to 13. Both scenarios conserve population.
  - The optimiser returns ranked slots (8 candidates in about 2.8 s).
  - Editor: unlock, move, add a temporary attraction, re-simulate with it, save via the API, reset to reference.
  - Presets change the agent count (sampling ratio 15.0 on Low, 1.5 on Ultra).
  - API down: cached simulation shown. WebGL disabled: 2D fallback works.

## Known limitations / next steps
- **Frame rate not verified on real hardware.** The test machine had only SwiftShader (software WebGL): about 60 FPS at a small viewport, 5–8 FPS at full HD with Medium, 1 FPS on Ultra. That headless run says nothing about laptop GPUs. Check on target hardware and use Low/Medium on integrated graphics if needed.
- **One React dev warning remains.** drei `<Html>` labels unmounting during render log "Attempted to synchronously unmount a root". It is cosmetic.
- **Lineup is fictional.** Connect a real lineup source when one exists.
- **Stage bookings in Scenario B can overlap.** The B editor allows overlapping sets on one stage; the optimiser avoids overlaps.
- **Agent wander paths are straight lines.** Agents follow the path graph between zones, but the last straight segment inside a zone can cross small decorations.
- **Editor auth is a single shared token** (`CROWDOS_EDITOR_TOKEN`). If it is unset, the API generates a one-off token and logs it. Replace this with real user auth before any deployment.
