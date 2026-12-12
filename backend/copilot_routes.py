import asyncio
import json

from fastapi import APIRouter, HTTPException
from starlette.concurrency import run_in_threadpool
from starlette.responses import StreamingResponse

from backend.models.copilot import AppliedProposal, ApplyProposal, CopilotQuestion, CopilotResponse
from backend.services.copilot import CopilotBusy, ProposalConflict


def build_copilot_router(service):
    router = APIRouter(prefix="/api/copilot")

    @router.post("/ask")
    def ask(request: CopilotQuestion) -> CopilotResponse:
        try:
            return service.ask(request)
        except CopilotBusy:
            raise HTTPException(429, detail="Planning capacity is busy. Retry shortly.") from None

    @router.post("/stream")
    async def stream(request: CopilotQuestion):
        loop = asyncio.get_running_loop()
        events = asyncio.Queue()

        def run():
            def emit(event):
                loop.call_soon_threadsafe(events.put_nowait, event)

            try:
                result = service.ask(request, lambda tool, state: emit({"type": "progress", "tool": tool, "state": state}))
                emit({"type": "result", "data": result.model_dump(mode="json")})
            except CopilotBusy:
                emit({"type": "error", "message": "Planning capacity is busy. Retry shortly."})
            except Exception:
                emit({"type": "error", "message": "The planning request could not be completed."})
            finally:
                emit(None)

        async def chunks():
            worker = asyncio.create_task(run_in_threadpool(run))
            while (event := await events.get()) is not None:
                yield json.dumps(event, ensure_ascii=False) + "\n"
            await worker

        return StreamingResponse(
            chunks(), media_type="application/x-ndjson",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @router.post("/apply")
    def apply(request: ApplyProposal) -> AppliedProposal:
        try:
            return service.apply(request)
        except ProposalConflict as error:
            raise HTTPException(409, detail=str(error)) from None

    return router
