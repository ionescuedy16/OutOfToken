from fastapi import APIRouter, HTTPException

from backend.models.simulation import SimulationComparison, SimulationRequest
from backend.services.forecast_service import UnknownForecastArtists
from backend.services.scheduling import InfeasibleSchedule
from backend.services.simulation_service import SimulationService


def build_simulation_router(service: SimulationService):
    router = APIRouter(prefix="/api/simulation")

    @router.post("/compare")
    def compare(request: SimulationRequest) -> SimulationComparison:
        try:
            return service.compare(request)
        except InfeasibleSchedule as error:
            raise HTTPException(409, detail=str(error)) from None
        except UnknownForecastArtists as error:
            raise HTTPException(422, detail={
                "message": "Research the listed artists for this festival country before simulating.",
                "artist_ids": error.ids,
            }) from None
        except ValueError as error:
            raise HTTPException(422, detail=str(error)) from None

    return router
