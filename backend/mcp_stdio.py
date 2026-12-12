"""Stdio MCP server for CROWDOS.

Bridges to the running CROWDOS HTTP backend (/api/mcp/rpc) so external AI
agents share live state and activity logs with the web console, falling back
to an in-process MCPService if the HTTP server is not running.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import httpx


def _build_local_service():
    from backend.providers.copilot_responses import build_copilot_model
    from backend.services.artist_research import build_artist_service
    from backend.services.copilot import CopilotService
    from backend.services.festival_state import ROOT, FestivalStore
    from backend.services.forecast_service import ForecastService
    from backend.services.mcp_service import MCPService
    from backend.services.research_store import ResearchStore
    from backend.services.simulation_service import SimulationService

    db_path = os.environ.get("CROWDOS_RESEARCH_DB", "data/research.sqlite3")
    state_path = os.environ.get("CROWDOS_STATE_PATH", "data/festival_state.json")
    research = build_artist_service(ResearchStore(ROOT / Path(db_path)))
    store = FestivalStore(ROOT / Path(state_path))
    forecasts = ForecastService(store, research)
    simulation = SimulationService(store, forecasts)
    copilot = CopilotService(forecasts, simulation, build_copilot_model())
    return MCPService(store, forecasts, simulation, copilot)


def main() -> None:
    rpc_url = os.environ.get("CROWDOS_MCP_URL", "http://127.0.0.1:8000/api/mcp/rpc")
    local_service = None

    with httpx.Client(timeout=30.0) as client:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                payload = json.loads(line)
            except json.JSONDecodeError as exc:
                sys.stdout.write(json.dumps({
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32700, "message": f"Parse error: {exc}"},
                }) + "\n")
                sys.stdout.flush()
                continue

            reply = None
            try:
                response = client.post(rpc_url, json=payload)
                if response.status_code != 204 and response.content:
                    reply = response.json()
            except (httpx.ConnectError, httpx.TimeoutException):
                if local_service is None:
                    local_service = _build_local_service()
                reply = local_service.handle_rpc(payload)

            if reply is not None:
                sys.stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
                sys.stdout.flush()


if __name__ == "__main__":
    main()
