from fastapi import APIRouter, HTTPException, Request

from backend.models.contracts import HistoricalEvent
from backend.models.research import (
    ArtistCandidate, ArtistId, ArtistName, ArtistSearch, Country, EnrichmentJobResponse,
    ImportResult, ManualArtist, MetricHistoryPoint, ProviderStatusResponse, ResearchRequest, ResearchResult,
)
from backend.providers.http import ProviderError
from backend.services.artist_research import IdentitySelectionRequired, ResearchBusy
from backend.services.history import MAX_BYTES, read_history


def build_research_router(service) -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/providers/status")
    def provider_status() -> ProviderStatusResponse:
        return service.provider_status()

    @router.get("/artists/search")
    def search(name: ArtistName) -> ArtistSearch:
        try:
            return service.search(name)
        except ResearchBusy:
            raise busy_response() from None

    def research(body, *, refresh=False):
        try:
            return service.research(body, refresh=refresh)
        except IdentitySelectionRequired as error:
            raise HTTPException(
                409, detail={
                    "message": "Select an artist identity.",
                    "candidates": [item.model_dump(mode="json") for item in error.candidates],
                },
            ) from None
        except KeyError:
            raise HTTPException(404, detail="Artist profile or identity not found") from None
        except ValueError:
            raise HTTPException(422, detail="A valid artist name or ID is required") from None
        except ResearchBusy:
            raise busy_response() from None
        except ProviderError as error:
            status_map = {
                "rate_limited": 429,
                "auth_error": 502,
                "subscription_restricted": 403,
                "not_found": 404,
                "timeout": 504,
            }
            code = status_map.get(error.category, 503)
            detail = str(error) or "Artist metadata provider is temporarily unavailable"
            raise HTTPException(code, detail=detail) from None

    @router.post("/artists/research")
    def run_research(body: ResearchRequest) -> ResearchResult:
        return research(body)

    @router.post("/artists/refresh")
    def refresh_artist(body: ResearchRequest) -> ResearchResult:
        if body.artist_id is None:
            raise HTTPException(422, detail="Refresh requires an artist ID")
        return research(body, refresh=True)

    @router.post("/artists/enrich", status_code=202)
    def start_enrichment(body: ResearchRequest, refresh: bool = False) -> EnrichmentJobResponse:
        return EnrichmentJobResponse.model_validate(service.start_enrichment_job(body, refresh=refresh))

    @router.get("/artists/enrich/{job_id}")
    def enrichment_status(job_id: str) -> EnrichmentJobResponse:
        job = service.get_enrichment_job(job_id)
        if job is None:
            raise HTTPException(404, detail="Enrichment job not found")
        return EnrichmentJobResponse.model_validate(job)

    @router.get("/artists/history/{artist_id}")
    def metric_history(artist_id: ArtistId, metric_name: str | None = None, limit: int = 120) -> list[MetricHistoryPoint]:
        rows = service.store.get_metric_history(artist_id, metric_name=metric_name, limit=min(max(limit, 1), 500))
        return [MetricHistoryPoint.model_validate(row) for row in rows]

    @router.get("/artists/saved")
    def saved_artists() -> list[dict]:
        return service.saved_artists()

    @router.get("/artists/profile/{artist_id}")
    def cached_profile(artist_id: ArtistId, country: Country) -> ResearchResult:
        result = service.cached(artist_id, country)
        if result is None:
            raise HTTPException(404, detail="No current profile. Run research first.")
        return result

    @router.post("/artists/manual", status_code=201)
    def create_manual_artist(body: ManualArtist) -> ArtistCandidate:
        return service.manual.create(body)

    @router.get("/historical-events")
    def historical_events() -> list[HistoricalEvent]:
        return [HistoricalEvent.model_validate(item) for item in service.store.list("historical_event", limit=1000)]

    @router.post("/historical-events/import", status_code=201)
    async def import_csv(request: Request) -> ImportResult:
        media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if media_type != "text/csv":
            raise HTTPException(415, detail="Send UTF-8 CSV bytes with Content-Type text/csv")
        content = bytearray()
        async for chunk in request.stream():
            if len(content) + len(chunk) > MAX_BYTES:
                raise HTTPException(413, detail="CSV exceeds the 256 KiB limit")
            content.extend(chunk)
        from starlette.concurrency import run_in_threadpool
        return await run_in_threadpool(persist_csv, service.store, bytes(content))

    return router


def busy_response():
    return HTTPException(429, detail="Research is busy. Retry shortly.", headers={"Retry-After": "2"})


def persist_csv(store, content):
    try:
        events = read_history(content)
    except ValueError as error:
        raise HTTPException(422, detail=str(error)) from None
    store.put_many("historical_event", {event.id: event.model_dump(mode="json") for event in events})
    return ImportResult(imported=len(events))
