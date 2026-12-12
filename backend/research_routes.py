from fastapi import APIRouter, HTTPException, Request

from backend.models.contracts import HistoricalEvent
from backend.models.research import (
    ArtistCandidate, ArtistId, ArtistName, ArtistSearch, Country, ImportResult, ManualArtist,
    ResearchRequest, ResearchResult,
)
from backend.providers.http import ProviderError
from backend.services.artist_research import IdentitySelectionRequired, ResearchBusy
from backend.services.history import MAX_BYTES, read_history


def build_research_router(service) -> APIRouter:
    router = APIRouter(prefix="/api")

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
        except ProviderError:
            raise HTTPException(503, detail="Artist metadata provider is temporarily unavailable") from None

    @router.post("/artists/research")
    def run_research(body: ResearchRequest) -> ResearchResult:
        return research(body)

    @router.post("/artists/refresh")
    def refresh_artist(body: ResearchRequest) -> ResearchResult:
        if body.artist_id is None:
            raise HTTPException(422, detail="Refresh requires an artist ID")
        return research(body, refresh=True)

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
