from fastapi import APIRouter, HTTPException

from backend.models.forecast import ForecastComparison, ForecastDefaults, ForecastRequest
from backend.services.forecast_service import ForecastService, UnknownForecastArtists


def build_forecast_router(service: ForecastService) -> APIRouter:
    router = APIRouter(prefix="/api/forecast")

    @router.get("/defaults")
    def defaults() -> ForecastDefaults:
        return service.defaults()

    @router.post("/compare")
    def compare(request: ForecastRequest) -> ForecastComparison:
        try:
            return service.compare(request)
        except UnknownForecastArtists as error:
            raise HTTPException(422, detail={
                "message": "Research the listed artists for this festival country before forecasting.",
                "artist_ids": error.ids,
            }) from None
        except ValueError as error:
            raise HTTPException(422, detail=str(error)) from None

    return router
