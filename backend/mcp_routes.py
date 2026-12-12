import sys
from typing import Annotated, Any

from fastapi import APIRouter, Body, HTTPException, Response
from pydantic import StringConstraints, ValidationError
from starlette.responses import JSONResponse

from backend.models.copilot import CopilotContext
from backend.services.copilot import CopilotBusy
from backend.services.festival_state import ROOT
from backend.services.mcp_service import COMMAND_SPECS, INSTRUCTIONS_PATH, read_instructions


class ConsoleRequest(CopilotContext):
    input: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=700)]


def build_mcp_router(mcp_service):
    router = APIRouter()

    @router.get("/api/mcp/info")
    def mcp_info():
        return {
            "name": "crowdos-mcp",
            "version": "1.0.0",
            "protocol_version": "2024-11-05",
            "http_url": "http://127.0.0.1:8000/mcp",
            "rpc_url": "http://127.0.0.1:8000/api/mcp/rpc",
            "instructions_path": str(INSTRUCTIONS_PATH),
            "tool_count": len(mcp_service.list_mcp_tools()),
            "commands": COMMAND_SPECS,
            "stdio_config": {
                "mcpServers": {
                    "crowdos": {
                        "command": sys.executable,
                        "args": ["-m", "backend.mcp_stdio"],
                        "cwd": str(ROOT),
                    }
                }
            },
        }

    @router.get("/api/mcp/instructions")
    def mcp_instructions():
        return {
            "path": str(INSTRUCTIONS_PATH),
            "content": read_instructions(),
            "commands": COMMAND_SPECS,
        }

    @router.post("/api/mcp/context")
    def mcp_sync_context(context: CopilotContext):
        return mcp_service.sync_context(context)

    @router.post("/api/mcp/console")
    def mcp_console(request: ConsoleRequest):
        ctx = CopilotContext(
            forecast=request.forecast,
            lineup_index=request.lineup_index,
            candidate_ids=request.candidate_ids,
            schedule=request.schedule,
        )
        try:
            return mcp_service.execute_console(request.input, context=ctx, source="console")
        except CopilotBusy:
            raise HTTPException(429, detail="Planning capacity is busy. Retry shortly.") from None
        except (ValueError, ValidationError) as error:
            raise HTTPException(400, detail=str(error)) from None

    @router.get("/api/mcp/events")
    def mcp_events(limit: int = 40):
        return {"events": mcp_service.get_events(limit=limit)}

    def _dispatch_rpc(payload: Any):
        if isinstance(payload, list):
            responses = []
            for item in payload:
                reply = mcp_service.handle_rpc(item)
                if reply is not None:
                    responses.append(reply)
            if not responses:
                return Response(status_code=204)
            return JSONResponse(content=responses)
        reply = mcp_service.handle_rpc(payload)
        if reply is None:
            return Response(status_code=204)
        return JSONResponse(content=reply)

    @router.post("/api/mcp/rpc")
    def mcp_rpc(payload: Any = Body(...)):
        return _dispatch_rpc(payload)

    @router.post("/mcp")
    def mcp_streamable_http(payload: Any = Body(...)):
        return _dispatch_rpc(payload)

    return router
