import os
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend.copilot_routes import build_copilot_router
from backend.digital_twin_routes import build_digital_twin_router
from backend.forecast_routes import build_forecast_router
from backend.models.contracts import FestivalConfiguration, FestivalCreate, StageUpdate, TicketInventoryUpdate
from backend.optimization_routes import build_optimization_router
from backend.research_lab_routes import build_research_lab_router
from backend.research_routes import build_research_router
from backend.providers.copilot_responses import build_copilot_model
from backend.services.artist_research import ArtistResearchService, build_artist_service
from backend.services.copilot import CopilotService
from backend.services.festival_state import ROOT, FestivalStore
from backend.services.forecast_service import ForecastService
from backend.services.research_lab_engine import ResearchLabEngine
from backend.services.research_lab_store import ResearchLabStore
from backend.services.research_store import ResearchStore
from backend.services.simulation_service import SimulationService
from backend.simulation_routes import build_simulation_router


def _load_dotenv() -> None:
    env_path = ROOT / ".env"
    if not env_path.is_file():
        return
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, value)


_load_dotenv()


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: Literal["crowdos"]


def create_app(
    store: FestivalStore | None = None, research: ArtistResearchService | None = None,
    copilot_model=None,
) -> FastAPI:
    app = FastAPI(title="CROWDOS API", version="0.7.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://tauri.localhost",
            "https://tauri.localhost",
            "tauri://localhost",
            "http://127.0.0.1:5173",
            "http://localhost:5173",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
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
    model = copilot_model if copilot_model is not None else build_copilot_model()
    app.include_router(build_optimization_router(store, forecasts, research.store, model))
    app.include_router(build_copilot_router(CopilotService(
        forecasts, simulation, model,
    )))
    lab_db_path = os.environ.get("CROWDOS_RESEARCH_LAB_DB", "data/research_lab.sqlite3")
    lab_store = ResearchLabStore(ROOT / Path(lab_db_path))
    app.include_router(build_research_lab_router(lab_store, ResearchLabEngine(lab_store)))
    app.include_router(build_digital_twin_router())

    @app.get("/api/health")
    def health() -> HealthResponse:
        return HealthResponse(status="ok", service="crowdos")

    @app.get("/api/festival")
    def get_festival() -> FestivalConfiguration:
        return store.read()

    @app.put("/api/festival/tickets")
    def update_tickets(update: TicketInventoryUpdate) -> FestivalConfiguration:
        return store.update_tickets(update)

    @app.post("/api/festival", status_code=201)
    def create_festival(details: FestivalCreate) -> FestivalConfiguration:
        return store.create_workspace(details.name)

    @app.post("/api/festival/stages", status_code=201)
    def add_stage(update: StageUpdate) -> FestivalConfiguration:
        try:
            return store.add_stage(update)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.put("/api/festival/stages/{stage_id}")
    def update_stage(stage_id: str, update: StageUpdate) -> FestivalConfiguration:
        try:
            return store.update_stage(stage_id, update)
        except KeyError as error:
            raise HTTPException(status_code=404, detail="Stage not found") from error

    @app.delete("/api/festival/stages/{stage_id}")
    def delete_stage(stage_id: str) -> FestivalConfiguration:
        try:
            return store.delete_stage(stage_id)
        except KeyError as error:
            raise HTTPException(status_code=404, detail="Stage not found") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    return app


app = create_app()
