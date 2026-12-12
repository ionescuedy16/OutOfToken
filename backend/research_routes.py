import asyncio
import json

from fastapi import APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from starlette.responses import StreamingResponse

from backend.models.contracts import ArtistIntelligence, HistoricalEvent
from backend.models.research import (
    ArtistCandidate, ArtistId, ArtistName, ArtistSearch, Country, IdentityConfirmation, ImportResult,
    ManualArtist, MetricHistoryPoint, ProviderStatusResponse, ResearchRequest, ResearchResult,
)
from backend.providers.http import ProviderError
from backend.services.artist_research import IdentitySelectionRequired, ResearchBusy
from backend.services.history import MAX_BYTES, read_history


def build_research_router(service) -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/providers/status")
    def provider_status() -> ProviderStatusResponse:
        return service.provider_status()

    @router.get("/research/local-model")
    def get_local_model() -> dict:
        web = getattr(service, "web", None)
        model_client = getattr(web, "model", None) if web is not None else None
        return {
            "configured": model_client is not None,
            "model": getattr(model_client, "model", None),
            "base_url": getattr(model_client, "base_url", None),
        }

    @router.post("/research/local-model")
    async def set_local_model(request: Request) -> dict:
        body = await request.json()
        model_name = str(body.get("model", "")).strip()
        if not model_name or len(model_name) > 160:
            raise HTTPException(400, detail="Provide a valid local model name.")
        web = getattr(service, "web", None)
        model_client = getattr(web, "model", None) if web is not None else None
        if model_client is None:
            raise HTTPException(400, detail="Local research model is not configured.")
        model_client.model = model_name
        model_client._ready_until = 0.0
        return {
            "configured": True,
            "model": model_client.model,
            "base_url": model_client.base_url,
        }

    @router.get("/research/usage")
    def research_usage() -> dict:
        provider = getattr(service, "openai", None)
        if provider is None:
            return {
                "configured": False,
                "model": None,
                "requests": 0,
                "spent_usd": 0.0,
                "budget_usd": 0.0,
                "default_mode": getattr(service, "default_mode", "hybrid"),
            }
        totals = provider.ledger.totals()
        return {
            "configured": True,
            "model": provider.model,
            **totals,
            "budget_usd": provider.ledger.budget_usd,
            "max_requests": provider.ledger.max_requests,
            "max_web_searches": provider.max_web_searches,
            "default_mode": service.default_mode,
        }

    @router.get("/artists/search")
    def search(name: ArtistName, country: Country = "RO") -> ArtistSearch:
        try:
            return service.search(name, country)
        except ResearchBusy:
            raise busy_response() from None

    def research(body, *, refresh=False):
        try:
            return service.research(body, refresh=refresh)
        except IdentitySelectionRequired as error:
            raise HTTPException(
                409,
                detail={
                    "message": "Select an artist identity.",
                    "candidates": [item.model_dump(mode="json") for item in error.candidates],
                },
            ) from None
        except KeyError:
            raise HTTPException(404, detail="Artist profile or identity not found") from None
        except ValueError as error:
            message = str(error) if "Spotify" in str(error) else "A valid artist name or ID is required"
            raise HTTPException(422, detail=message) from None
        except ResearchBusy:
            raise busy_response() from None
        except ProviderError as error:
            message = str(error) if "Spotify" in str(error) else "Artist metadata provider is temporarily unavailable"
            raise HTTPException(503, detail=message) from None

    @router.post("/artists/research")
    def run_research(body: ResearchRequest) -> ResearchResult:
        return research(body)

    @router.post("/artists/research/stream")
    async def stream_research(body: ResearchRequest, refresh: bool = False):
        """NDJSON: stage events while research runs, then one result or error event."""
        loop = asyncio.get_running_loop()
        events: asyncio.Queue = asyncio.Queue()

        def run():
            def emit(event):
                loop.call_soon_threadsafe(events.put_nowait, event)

            try:
                result = service.research(body, refresh=refresh, progress=emit)
                emit({"type": "result", "data": result.model_dump(mode="json")})
            except HTTPException as error:
                emit({"type": "error", "status": error.status_code, "detail": error.detail})
            except IdentitySelectionRequired as error:
                emit({
                    "type": "error",
                    "status": 409,
                    "detail": {
                        "message": "Select an artist identity.",
                        "candidates": [item.model_dump(mode="json") for item in error.candidates],
                    },
                })
            except ResearchBusy:
                emit({"type": "error", "status": 429, "detail": "Research is busy. Retry shortly."})
            except KeyError:
                emit({"type": "error", "status": 404, "detail": "Artist profile or identity not found"})
            except (ValueError, ProviderError) as error:
                safe = "Spotify" in str(error) or "offline" in str(error)
                emit({
                    "type": "error",
                    "status": 422 if isinstance(error, ValueError) else 503,
                    "detail": str(error) if safe else "Artist metadata provider is temporarily unavailable",
                })
            except Exception:
                emit({"type": "error", "status": 500, "detail": "Research could not be completed."})
            finally:
                emit(None)

        async def chunks():
            worker = asyncio.create_task(run_in_threadpool(run))
            while (event := await events.get()) is not None:
                yield json.dumps(event, ensure_ascii=False) + "\n"
            await worker

        return StreamingResponse(
            chunks(),
            media_type="application/x-ndjson",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @router.post("/artists/refresh")
    def refresh_artist(body: ResearchRequest) -> ResearchResult:
        if body.artist_id is None:
            raise HTTPException(422, detail="Refresh requires an artist ID")
        return research(body, refresh=True)

    @router.get("/artists/intelligence/{artist_id}")
    def artist_intelligence(artist_id: ArtistId, country: Country = "RO") -> ArtistIntelligence:
        result = service.cached(artist_id, country)
        if result is None or result.profile.intelligence is None:
            raise HTTPException(404, detail="No cached intelligence. Research this artist for the festival country first.")
        return result.profile.intelligence

    @router.post("/artists/identity/confirm")
    def confirm_identity(body: IdentityConfirmation) -> IdentityConfirmation:
        service.confirm_identity(body.name, body.country, body.artist_id)
        return body

    @router.get("/artists/history/{artist_id}")
    def metric_history(artist_id: ArtistId, metric_name: str | None = None, limit: int = 120) -> list[MetricHistoryPoint]:
        if hasattr(service.store, "get_metric_history"):
            rows = service.store.get_metric_history(artist_id, metric_name=metric_name, limit=min(max(limit, 1), 500))
            return [MetricHistoryPoint.model_validate(row) for row in rows]
        return []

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
