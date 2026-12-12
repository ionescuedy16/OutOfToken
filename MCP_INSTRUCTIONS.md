# CROWDOS MCP Instructions & Exact Command Reference

**CROWDOS** exposes a **Model Context Protocol (MCP)** interface so that both:
1. **Operators in the web Console** (`AI MCP` tab) can execute exact commands or natural-language prompts, and
2. **External AI Agents** (Antigravity, Claude Desktop, Claude Code, Cursor, VS Code, or any MCP client) can read these instructions, inspect the live festival workspace, and run every tool with **100% deterministic precision**.

> **Rule for 100% Precision:** Every workflow in CROWDOS has an exact slash command (`/command`) and a 1-to-1 MCP tool. When precision matters, use the exact command or call the exact MCP tool directly (or via `run_command`) rather than guessing parameters.

---

## 1. Quick Start for External AI Agents

### Option A — Streamable HTTP / JSON-RPC 2.0 (Recommended when CROWDOS backend is running)
- **Endpoint:** `http://127.0.0.1:8000/mcp` (alias: `http://127.0.0.1:8000/api/mcp/rpc`)
- **Transport:** `POST` JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`, `prompts/get`)

### Option B — Stdio MCP Server (`mcpServers` config)
Add this to your AI agent's MCP configuration:

```json
{
  "mcpServers": {
    "crowdos": {
      "command": "C:\\Users\\Erik\\Documents\\ChatGPT\\hackstage\\OutOfToken\\.venv\\Scripts\\python.exe",
      "args": ["-m", "backend.mcp_stdio"],
      "cwd": "C:\\Users\\Erik\\Documents\\ChatGPT\\hackstage\\OutOfToken"
    }
  }
}
```

When the backend is running on `http://127.0.0.1:8000`, `backend.mcp_stdio` automatically bridges to the live workspace so every tool call appears in the web **External AI Agent** activity feed in real time.

### Resources Exposed by MCP
- `crowdos://instructions` — This complete Markdown manual (`text/markdown`).
- `crowdos://state` — Live JSON snapshot of the festival configuration, active lineup, and synced workspace context (`application/json`).

---

## 2. Complete Instruction Set & Exact Commands

Every instruction below maps **1-to-1** to an exact console command and an exact MCP tool.

### 1. Show MCP Help & Command Reference
- **Instruction:** List all available CROWDOS commands, their exact syntax, and their corresponding MCP tool names.
- **Exact Command:** `/help`
- **MCP Tool:** `get_instructions` (`{}`)
- **Example:** `/help`

---

### 2. Read Festival Configuration
- **Instruction:** Inspect the current festival name, country, tickets already sold, maximum ticket inventory, and all stage capacities.
- **Exact Command:** `/festival`
- **MCP Tool:** `get_festival_configuration` (`{}`)
- **Example:** `/festival`

---

### 3. Update Ticket Inventory & Sold Count
- **Instruction:** Set the number of tickets already sold and the maximum ticket inventory for the current festival. Both values must be non-negative integers and `sold <= inventory`.
- **Exact Command:** `/tickets <sold> <inventory>`
- **MCP Tool:** `update_tickets` (`{"tickets_sold": <int>, "ticket_inventory": <int>}`)
- **Example:** `/tickets 35000 100000`

---

### 4. Update Stage Capacity & Name
- **Instruction:** Update a stage's audience capacity (and optionally rename it) while preserving its existing map coordinates (`map_x`, `map_y`). Use `/festival` first if you need to check stage IDs.
- **Exact Command:** `/stage <stage_id> <capacity> [name]`
- **MCP Tool:** `update_stage` (`{"stage_id": "<str>", "capacity": <int>, "name": "<optional str>"}`)
- **Example:** `/stage main-stage 28000 "Main Stage"`

---

### 5. Reset or Create Demo Festival
- **Instruction:** Reset the workspace to the seeded demo festival, optionally giving it a new festival name. Preserves cached artist research and historical imports.
- **Exact Command:** `/demo [festival_name]`
- **MCP Tool:** `reset_demo_festival` (`{"name": "<optional str>"}`)
- **Example:** `/demo "Solaris 2026"`

---

### 6. Read Current Lineup & Known Candidates
- **Instruction:** Retrieve the currently selected lineup's `artist_ids`, all lineup drafts in the workspace, and the list of known candidate artist IDs and names.
- **Exact Command:** `/lineup`
- **MCP Tool:** `get_current_lineup` (`{}`)
- **Example:** `/lineup`

---

### 7. Search Artist Identity
- **Instruction:** Search for an artist by name in the current festival market country to obtain their exact `artist_id` (e.g., `demo:neon-tide` or MusicBrainz ID).
- **Exact Command:** `/search <artist_name>`
- **MCP Tool:** `search_artist` (`{"name": "<str>"}`)
- **Example:** `/search Neon Tide`

---

### 8. Research an Artist (Cached-First)
- **Instruction:** Gather or load cached evidence (listeners, genres, origin, metrics, sources) for an identified `artist_id`. Always run `/search` first if you do not know the exact `artist_id`.
- **Exact Command:** `/research <artist_id>`
- **MCP Tool:** `research_artist` (`{"artist_id": "<str>"}`)
- **Example:** `/research demo:neon-tide`

---

### 9. Read Existing Artist Profile
- **Instruction:** Read an already-researched artist profile and its supporting evidence without triggering a fresh external lookup.
- **Exact Command:** `/artist <artist_id>`
- **MCP Tool:** `get_artist_profile` (`{"artist_id": "<str>"}`)
- **Example:** `/artist demo:neon-tide`

---

### 10. Read Audience Affinity Matrix
- **Instruction:** Compute and inspect modeled audience similarity scores (`0.00` to `1.00`) and evidence confidence between current lineup artists and known candidates.
- **Exact Command:** `/affinity`
- **MCP Tool:** `get_audience_affinity` (`{}`)
- **Example:** `/affinity`

---

### 11. Forecast Ticket Sales
- **Instruction:** Calculate low / base / high ticket sales projections and lineup-attributable incremental demand. Omit artist IDs to forecast the currently selected lineup, or pass a comma-separated list of `artist_id`s.
- **Exact Command:** `/forecast [id1,id2,...]`
- **MCP Tool:** `forecast_ticket_sales` (`{"artist_ids": ["<id1>", ...] | null}`)
- **Example:** `/forecast` or `/forecast demo:neon-tide,demo:solaris-pulse`

---

### 12. Compare Two Lineups
- **Instruction:** Compare two complete lineups for ticket sales and demand delta. If `vs <id3,id4,...>` is omitted, the current lineup is compared against `<id1,id2,...>` and an **applyable proposal** is generated for one-click adoption in the UI.
- **Exact Command:** `/compare <id1,id2,...> [vs <id3,id4,...>]`
- **MCP Tool:** `compare_lineups` (`{"first_ids": ["..."] | null, "second_ids": ["..."]}`)
- **Example:** `/compare demo:neon-tide,demo:solaris-pulse`

---

### 13. Calculate Artist Incremental Demand
- **Instruction:** Evaluate adding a candidate artist (or removing an existing lineup artist) against the current lineup. Omit `artist_id` to rank the top 3 supported candidate additions.
- **Exact Command:** `/increment [artist_id]`
- **MCP Tool:** `calculate_artist_incremental_demand` (`{"artist_id": "<str>" | null}`)
- **Example:** `/increment` or `/increment demo:neon-tide`

---

### 14. Preview Artist Cancellation
- **Instruction:** Exact shortcut to simulate removing an artist who is currently in the selected lineup and generate an applyable lineup proposal showing the sales and demand delta.
- **Exact Command:** `/cancel <artist_id>`
- **MCP Tool:** `calculate_artist_incremental_demand` (`{"artist_id": "<artist_id_in_current_lineup>"}`)
- **Example:** `/cancel demo:neon-tide`

---

### 15. Optimize Stage Schedule
- **Instruction:** Run the constrained schedule optimizer to inspect performance slot moves, objective cost reduction, affinity conflict reduction, and capacity/walking pressure changes. Omit IDs to use the current lineup.
- **Exact Command:** `/optimize [id1,id2,...]`
- **MCP Tool:** `optimize_schedule` (`{"artist_ids": ["<id1>", ...] | null}`)
- **Example:** `/optimize`

---

### 16. Run Crowd Digital Twin Simulation
- **Instruction:** Run the seeded crowd simulation comparing the original schedule against the optimized schedule on preferred performance visits, walking minutes per attendee, stage capacity pressure, and peak simultaneous attendance.
- **Exact Command:** `/simulate [id1,id2,...]`
- **MCP Tool:** `run_crowd_simulation` (`{"artist_ids": ["<id1>", ...] | null}`)
- **Example:** `/simulate`

---

### 17. Inspect Data Sources & Model Assumptions
- **Instruction:** Read full provenance, platform sources, data statuses (`VERIFIED`, `USER_PROVIDED`, `ESTIMATED`, `DEMO`, `UNAVAILABLE`), and model assumptions for the active festival and lineup.
- **Exact Command:** `/sources`
- **MCP Tool:** `get_data_sources` (`{}`)
- **Example:** `/sources`

---

### 18. Natural-Language Planning Prompt
- **Instruction:** Route a free-form planning question through the CROWDOS planning router (OpenAI Responses API when configured, or deterministic fallback routing in offline mode). Any console input without a leading `/` is treated as `/ask`.
- **Exact Command:** `/ask <prompt>`
- **MCP Tool:** `run_command` (`{"command": "/ask <prompt>"}`)
- **Example:** `/ask Which artist could attract the most additional ticket buyers?`

---

## 3. Recommended Agent Workflow (100% Precision)

1. **Read instructions & state:** Read `crowdos://instructions` and call `get_festival_configuration` + `get_current_lineup` to get exact `stage_id`s and `artist_id`s.
2. **Resolve any new artists:** Call `search_artist` first, then `research_artist` with the exact returned `artist_id`.
3. **Evaluate changes:** Call `forecast_ticket_sales`, `compare_lineups`, `optimize_schedule`, or `run_crowd_simulation` using exact `artist_id` arrays.
4. **Apply workspace mutations explicitly:** Use `update_tickets` or `update_stage` only with verified integer capacities/counts, or call `run_command` with any exact `/command` from Section 2.
