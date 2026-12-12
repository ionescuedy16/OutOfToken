import os
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from backend.copilot_routes import build_copilot_router
from backend.forecast_routes import build_forecast_router
from backend.mcp_routes import build_mcp_router
from backend.models.contracts import DemoFestivalCreate, FestivalConfiguration, StageUpdate, TicketInventoryUpdate
from backend.research_routes import build_research_router
from backend.providers.copilot_responses import build_copilot_model
from backend.services.artist_research import ArtistResearchService, build_artist_service
from backend.services.copilot import CopilotService
from backend.services.festival_state import ROOT, FestivalStore
from backend.services.forecast_service import ForecastService
from backend.services.mcp_service import MCPService
from backend.services.research_store import ResearchStore
from backend.services.simulation_service import SimulationService
from backend.simulation_routes import build_simulation_router


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: Literal["crowdos"]


def create_app(
    store: FestivalStore | None = None, research: ArtistResearchService | None = None,
    copilot_model=None,
) -> FastAPI:
    app = FastAPI(title="CROWDOS API", version="0.7.0")
    if research is None:
        db_path = os.environ.get("CROWDOS_RESEARCH_DB", "data/research.sqlite3")
        research = build_artist_service(ResearchStore(ROOT / Path(db_path)))
    app.include_router(build_research_router(research))
    if store is None:
        state_path = os.environ.get("CROWDOS_STATE_PATH", "data/festival_state.json")
        store = FestivalStore(ROOT / Path(state_path))
    forecasts = ForecastService(store, research)
    app.include_router(build_forecast_router(forecasts))
    simulation = SimulationService(store, forecasts)
    app.include_router(build_simulation_router(simulation))
    copilot_service = CopilotService(
        forecasts, simulation, copilot_model if copilot_model is not None else build_copilot_model(),
    )
    app.include_router(build_copilot_router(copilot_service))
    mcp_service = MCPService(store, forecasts, simulation, copilot_service)
    app.include_router(build_mcp_router(mcp_service))

    @app.get("/api/health")
    def health() -> HealthResponse:
        return HealthResponse(status="ok", service="crowdos")

    @app.get("/api/festival")
    def get_festival() -> FestivalConfiguration:
        return store.read()

    @app.put("/api/festival/tickets")
    def update_tickets(update: TicketInventoryUpdate) -> FestivalConfiguration:
        return store.update_tickets(update)

    @app.post("/api/festival/reset-demo")
    def reset_demo() -> FestivalConfiguration:
        return store.reset_demo()

    @app.post("/api/festival/demo", status_code=201)
    def create_demo_festival(details: DemoFestivalCreate) -> FestivalConfiguration:
        return store.reset_demo(details.name)

    @app.put("/api/festival/stages/{stage_id}")
    def update_stage(stage_id: str, update: StageUpdate) -> FestivalConfiguration:
        try:
            return store.update_stage(stage_id, update)
        except KeyError as error:
            raise HTTPException(status_code=404, detail="Stage not found") from error

    return app


app = create_app()
