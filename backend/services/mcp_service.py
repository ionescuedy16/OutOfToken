from __future__ import annotations

import json
import shlex
from collections import deque
from datetime import datetime, timezone
from threading import Lock
from time import monotonic
from typing import Any

from pydantic import BaseModel, Field, ValidationError

from backend.models.contracts import StageUpdate, TicketInventoryUpdate
from backend.models.copilot import CopilotContext, CopilotQuestion
from backend.services.copilot_tools import TOOLS as PLANNING_TOOLS, PlanningTools
from backend.services.festival_state import ROOT

INSTRUCTIONS_PATH = ROOT / "MCP_INSTRUCTIONS.md"

COMMAND_SPECS: list[dict[str, Any]] = [
    {
        "command": "/help",
        "syntax": "/help",
        "tool": "get_instructions",
        "category": "System",
        "description": "Display all exact CROWDOS commands and the MCP usage manual.",
        "example": "/help",
        "mutates_festival": False,
    },
    {
        "command": "/festival",
        "syntax": "/festival",
        "tool": "get_festival_configuration",
        "category": "Workspace",
        "description": "Read festival name, tickets sold/inventory, and stage capacities.",
        "example": "/festival",
        "mutates_festival": False,
    },
    {
        "command": "/tickets",
        "syntax": "/tickets <sold> <inventory>",
        "tool": "update_tickets",
        "category": "Workspace",
        "description": "Update tickets already sold and maximum ticket inventory.",
        "example": "/tickets 35000 100000",
        "mutates_festival": True,
    },
    {
        "command": "/stage",
        "syntax": "/stage <stage_id> <capacity> [name]",
        "tool": "update_stage",
        "category": "Workspace",
        "description": "Update a stage capacity (and optionally its name), keeping map coordinates.",
        "example": '/stage main-stage 28000 "Main Stage"',
        "mutates_festival": True,
    },
    {
        "command": "/demo",
        "syntax": "/demo [festival_name]",
        "tool": "reset_demo_festival",
        "category": "Workspace",
        "description": "Reset or create a demo festival workspace.",
        "example": '/demo "Solaris 2026"',
        "mutates_festival": True,
    },
    {
        "command": "/lineup",
        "syntax": "/lineup",
        "tool": "get_current_lineup",
        "category": "Lineup",
        "description": "Read the active lineup artist IDs and known candidate IDs.",
        "example": "/lineup",
        "mutates_festival": False,
    },
    {
        "command": "/search",
        "syntax": "/search <artist_name>",
        "tool": "search_artist",
        "category": "Artists",
        "description": "Search artist identity by name in the festival market country.",
        "example": "/search Neon Tide",
        "mutates_festival": False,
    },
    {
        "command": "/research",
        "syntax": "/research <artist_id>",
        "tool": "research_artist",
        "category": "Artists",
        "description": "Research an identified artist (reuses cached evidence first).",
        "example": "/research demo:neon-tide",
        "mutates_festival": False,
    },
    {
        "command": "/artist",
        "syntax": "/artist <artist_id>",
        "tool": "get_artist_profile",
        "category": "Artists",
        "description": "Read an existing artist profile and its evidence.",
        "example": "/artist demo:neon-tide",
        "mutates_festival": False,
    },
    {
        "command": "/affinity",
        "syntax": "/affinity",
        "tool": "get_audience_affinity",
        "category": "Lineup",
        "description": "Read modeled audience similarity between current and candidate artists.",
        "example": "/affinity",
        "mutates_festival": False,
    },
    {
        "command": "/forecast",
        "syntax": "/forecast [id1,id2,...]",
        "tool": "forecast_ticket_sales",
        "category": "Forecast",
        "description": "Calculate low/base/high ticket sales projection.",
        "example": "/forecast",
        "mutates_festival": False,
    },
    {
        "command": "/compare",
        "syntax": "/compare <id1,id2,...> [vs <id3,id4,...>]",
        "tool": "compare_lineups",
        "category": "Forecast",
        "description": "Compare two lineups (or current lineup vs alternative) for sales delta.",
        "example": "/compare demo:neon-tide,demo:solaris-pulse",
        "mutates_festival": False,
    },
    {
        "command": "/increment",
        "syntax": "/increment [artist_id]",
        "tool": "calculate_artist_incremental_demand",
        "category": "Forecast",
        "description": "Evaluate adding/removing an artist, or rank top 3 candidate additions.",
        "example": "/increment",
        "mutates_festival": False,
    },
    {
        "command": "/cancel",
        "syntax": "/cancel <artist_id>",
        "tool": "calculate_artist_incremental_demand",
        "category": "Forecast",
        "description": "Preview removing an artist from the current lineup.",
        "example": "/cancel demo:neon-tide",
        "mutates_festival": False,
    },
    {
        "command": "/optimize",
        "syntax": "/optimize [id1,id2,...]",
        "tool": "optimize_schedule",
        "category": "Simulation",
        "description": "Run schedule optimizer and report slot moves and objective cost reduction.",
        "example": "/optimize",
        "mutates_festival": False,
    },
    {
        "command": "/simulate",
        "syntax": "/simulate [id1,id2,...]",
        "tool": "run_crowd_simulation",
        "category": "Simulation",
        "description": "Run crowd digital twin simulation and compare schedule metrics.",
        "example": "/simulate",
        "mutates_festival": False,
    },
    {
        "command": "/sources",
        "syntax": "/sources",
        "tool": "get_data_sources",
        "category": "Workspace",
        "description": "Read data provenance, sources, and model assumptions.",
        "example": "/sources",
        "mutates_festival": False,
    },
    {
        "command": "/ask",
        "syntax": "/ask <prompt>",
        "tool": "run_command",
        "category": "AI",
        "description": "Route a natural-language planning prompt through the CROWDOS planner.",
        "example": "/ask Which artist could attract the most additional ticket buyers?",
        "mutates_festival": False,
    },
]

COMMAND_BY_NAME = {spec["command"]: spec for spec in COMMAND_SPECS}


class _EmptyArgs(BaseModel):
    pass


class _StageToolArgs(BaseModel):
    stage_id: str = Field(min_length=1, max_length=80)
    capacity: int = Field(strict=True, ge=0)
    name: str | None = Field(default=None, min_length=1, max_length=80)


class _DemoResetArgs(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)


class _RunCommandArgs(BaseModel):
    command: str = Field(min_length=1, max_length=700)


EXTRA_TOOLS: dict[str, tuple[type[BaseModel], str]] = {
    "get_instructions": (
        _EmptyArgs,
        "Read the CROWDOS MCP_INSTRUCTIONS.md manual and exact command catalog. Exact command: /help",
    ),
    "update_tickets": (
        TicketInventoryUpdate,
        "Update festival tickets_sold and ticket_inventory. Exact command: /tickets <sold> <inventory>",
    ),
    "update_stage": (
        _StageToolArgs,
        "Update a stage capacity and optionally its name while preserving coordinates. Exact command: /stage <stage_id> <capacity> [name]",
    ),
    "reset_demo_festival": (
        _DemoResetArgs,
        "Reset the workspace to the seeded demo festival, optionally with a new name. Exact command: /demo [festival_name]",
    ),
    "run_command": (
        _RunCommandArgs,
        "Execute any exact CROWDOS slash command (e.g. '/festival', '/forecast', '/cancel demo:neon-tide') for 100% deterministic precision.",
    ),
}


def read_instructions() -> str:
    if INSTRUCTIONS_PATH.exists():
        return INSTRUCTIONS_PATH.read_text(encoding="utf-8")
    return "# CROWDOS MCP Instructions\n\nMCP_INSTRUCTIONS.md not found."


def _parse_id_list(raw: str) -> list[str]:
    items = [part.strip() for part in raw.split(",") if part.strip()]
    if not items:
        raise ValueError("Provide at least one comma-separated artist ID.")
    return items


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class MCPService:
    def __init__(self, festival_store, forecast_service, simulation_service, copilot_service):
        self.festival_store = festival_store
        self.forecasts = forecast_service
        self.simulation = simulation_service
        self.copilot = copilot_service
        self._lock = Lock()
        self._context: CopilotContext | None = None
        self._events: deque[dict[str, Any]] = deque(maxlen=100)
        self._event_seq = 0

    def sync_context(self, context: CopilotContext) -> dict[str, Any]:
        with self._lock:
            self._context = context
        lineup = context.forecast.lineups[context.lineup_index]
        return {
            "status": "synced",
            "lineup_index": context.lineup_index,
            "lineup_name": lineup.name,
            "artist_count": len(lineup.artist_ids),
        }

    def get_context(self) -> CopilotContext:
        with self._lock:
            if self._context is not None:
                return self._context
        defaults = self.forecasts.defaults()
        return CopilotContext(
            forecast=defaults.model_dump(mode="python", exclude={"artists"}),
            lineup_index=0,
            candidate_ids=[a.id for a in defaults.artists[:16]],
        )

    def get_events(self, limit: int = 40) -> list[dict[str, Any]]:
        bounded = max(1, min(limit, 100))
        with self._lock:
            return list(self._events)[:bounded]

    def _record_event(
        self,
        *,
        source: str,
        kind: str,
        name: str,
        raw_input: str,
        arguments: dict[str, Any] | None,
        status: str,
        summary: str,
        mutates_festival: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            self._event_seq += 1
            entry = {
                "id": f"evt-{self._event_seq}",
                "timestamp": _now_iso(),
                "source": source,
                "kind": kind,
                "name": name,
                "input": raw_input,
                "arguments": arguments or {},
                "status": status,
                "summary": summary,
                "mutates_festival": mutates_festival,
            }
            self._events.appendleft(entry)
            return entry

    def _make_tools(self, context: CopilotContext):
        festival = self.forecasts.festival_store.read()
        return festival, PlanningTools(
            context,
            self.forecasts,
            self.simulation,
            festival,
            lambda *_: None,
            monotonic() + 30.0,
        )

    def _finalize_tools(
        self,
        *,
        context: CopilotContext,
        festival,
        tools: PlanningTools,
        command: str,
        tool_name: str,
        raw_output: dict[str, Any],
        summary: str,
        source: str,
        raw_input: str,
    ) -> dict[str, Any]:
        proposal = None
        proposal_id = raw_output.get("proposal_id")
        if proposal_id and proposal_id in tools.previews:
            proposal = self.copilot._save_proposal(context, festival, tools.previews[proposal_id])
        status = "error" if "error" in raw_output else "ok"
        final_summary = raw_output["error"] if status == "error" else summary
        self._record_event(
            source=source,
            kind="command" if command.startswith("/") else "tool",
            name=tool_name,
            raw_input=raw_input,
            arguments=None,
            status=status,
            summary=final_summary,
            mutates_festival=False,
        )
        return {
            "kind": "command",
            "command": command,
            "tool": tool_name,
            "status": status,
            "summary": final_summary,
            "data": raw_output,
            "evidence": [e.model_dump(mode="json") for e in tools.evidence],
            "scenarios": [c.model_dump(mode="json") for c in tools.cards],
            "proposal": proposal.model_dump(mode="json") if proposal else None,
            "mutates_festival": False,
        }

    def execute_console(
        self,
        raw_input: str,
        context: CopilotContext | None = None,
        source: str = "console",
    ) -> dict[str, Any]:
        text = raw_input.strip()
        if not text:
            raise ValueError("Enter a command (starting with /) or a planning prompt.")
        if context is not None:
            self.sync_context(context)
        active_context = context or self.get_context()
        if text.startswith("/"):
            return self.execute_command(text, context=active_context, source=source)
        return self._execute_prompt(text, active_context, source=source)

    def _execute_prompt(
        self,
        prompt: str,
        context: CopilotContext,
        source: str = "console",
    ) -> dict[str, Any]:
        request = CopilotQuestion(
            forecast=context.forecast,
            lineup_index=context.lineup_index,
            candidate_ids=context.candidate_ids,
            schedule=context.schedule,
            question=prompt[:700],
        )
        response = self.copilot.ask(request)
        self._record_event(
            source=source,
            kind="prompt",
            name="copilot_ask",
            raw_input=prompt,
            arguments={"lineup_index": context.lineup_index},
            status="ok",
            summary=response.summary,
            mutates_festival=False,
        )
        return {
            "kind": "prompt",
            "command": None,
            "tool": response.mode,
            "status": "ok",
            "summary": response.summary,
            "notice": response.notice,
            "data": {"focus": response.focus, "trace": response.trace},
            "evidence": [e.model_dump(mode="json") for e in response.evidence],
            "scenarios": [c.model_dump(mode="json") for c in response.scenarios],
            "proposal": response.proposal.model_dump(mode="json") if response.proposal else None,
            "mutates_festival": False,
        }

    def execute_command(
        self,
        raw_command: str,
        context: CopilotContext | None = None,
        source: str = "console",
    ) -> dict[str, Any]:
        text = raw_command.strip()
        if not text.startswith("/"):
            raise ValueError("Exact commands must start with '/'. Use /help to list commands.")
        active_context = context or self.get_context()
        try:
            tokens = shlex.split(text)
        except ValueError as exc:
            raise ValueError(f"Invalid command syntax: {exc}") from exc
        if not tokens:
            raise ValueError("Empty command. Use /help to list commands.")

        cmd = tokens[0].lower()
        args = tokens[1:]

        if cmd == "/help":
            return self._exec_help(text, source)
        if cmd == "/ask":
            prompt = text[4:].strip()
            if not prompt:
                raise ValueError("Usage: /ask <prompt>")
            return self._execute_prompt(prompt, active_context, source=source)
        if cmd == "/tickets":
            if len(args) != 2:
                raise ValueError("Usage: /tickets <sold> <inventory>")
            try:
                sold, inventory = int(args[0]), int(args[1])
            except ValueError as exc:
                raise ValueError("Ticket counts must be integers. Usage: /tickets <sold> <inventory>") from exc
            return self._exec_update_tickets(sold, inventory, raw_input=text, source=source)
        if cmd == "/stage":
            if len(args) < 2:
                raise ValueError("Usage: /stage <stage_id> <capacity> [name]")
            stage_id = args[0]
            try:
                capacity = int(args[1])
            except ValueError as exc:
                raise ValueError("Stage capacity must be an integer. Usage: /stage <stage_id> <capacity> [name]") from exc
            name = " ".join(args[2:]).strip() if len(args) > 2 else None
            return self._exec_update_stage(stage_id, capacity, name or None, raw_input=text, source=source)
        if cmd == "/demo":
            name = " ".join(args).strip() if args else None
            return self._exec_reset_demo(name or None, raw_input=text, source=source)

        festival, tools = self._make_tools(active_context)

        if cmd == "/festival":
            out = tools.execute("get_festival_configuration", {})
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="get_festival_configuration", raw_output=out,
                summary=f"Festival '{out.get('festival', festival.name)}': {out.get('sold', 0):,.0f} / {out.get('inventory', 0):,.0f} tickets sold.",
                source=source, raw_input=text,
            )
        if cmd == "/lineup":
            out = tools.execute("get_current_lineup", {})
            ids = out.get("artist_ids", [])
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="get_current_lineup", raw_output=out,
                summary=f"Active lineup has {len(ids)} artist(s): {', '.join(ids) or 'none'}.",
                source=source, raw_input=text,
            )
        if cmd == "/search":
            query = " ".join(args).strip()
            if not query:
                raise ValueError("Usage: /search <artist_name>")
            out = tools.execute("search_artist", {"name": query})
            count = len(out.get("artists", []))
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="search_artist", raw_output=out,
                summary=f"Found {count} artist candidate(s) for '{query}'.",
                source=source, raw_input=text,
            )
        if cmd == "/research":
            if len(args) != 1:
                raise ValueError("Usage: /research <artist_id>")
            out = tools.execute("research_artist", {"artist_id": args[0]})
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="research_artist", raw_output=out,
                summary=f"Researched artist '{out.get('name', args[0])}' ({out.get('status', 'UNKNOWN')}).",
                source=source, raw_input=text,
            )
        if cmd == "/artist":
            if len(args) != 1:
                raise ValueError("Usage: /artist <artist_id>")
            out = tools.execute("get_artist_profile", {"artist_id": args[0]})
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="get_artist_profile", raw_output=out,
                summary=f"Loaded profile for '{out.get('name', args[0])}'.",
                source=source, raw_input=text,
            )
        if cmd == "/affinity":
            out = tools.execute("get_audience_affinity", {})
            pairs = len(out.get("pairs", []))
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="get_audience_affinity", raw_output=out,
                summary=f"Computed {pairs} audience affinity pair(s).",
                source=source, raw_input=text,
            )
        if cmd == "/forecast":
            artist_ids = _parse_id_list(" ".join(args)) if args else None
            out = tools.execute("forecast_ticket_sales", {"artist_ids": artist_ids})
            base = out.get("base_sales")
            summary = f"Base ticket forecast: {base:,.0f}." if isinstance(base, (int, float)) else "Forecast completed."
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="forecast_ticket_sales", raw_output=out,
                summary=summary, source=source, raw_input=text,
            )
        if cmd == "/compare":
            if not args:
                raise ValueError("Usage: /compare <id1,id2,...> [vs <id3,id4,...>]")
            joined = " ".join(args)
            if " vs " in joined.lower():
                idx = joined.lower().index(" vs ")
                first_ids = _parse_id_list(joined[:idx])
                second_ids = _parse_id_list(joined[idx + 4:])
            else:
                first_ids = None
                second_ids = _parse_id_list(joined)
            out = tools.execute("compare_lineups", {"first_ids": first_ids, "second_ids": second_ids})
            delta = out.get("sales_delta")
            summary = f"Lineup comparison complete (sales delta: {delta:+,.0f})." if isinstance(delta, (int, float)) else "Lineup comparison complete."
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="compare_lineups", raw_output=out,
                summary=summary, source=source, raw_input=text,
            )
        if cmd == "/increment":
            artist_id = args[0] if args else None
            if len(args) > 1:
                raise ValueError("Usage: /increment [artist_id]")
            out = tools.execute("calculate_artist_incremental_demand", {"artist_id": artist_id})
            if artist_id is None:
                recs = len(out.get("recommendations", []))
                summary = f"Ranked top {recs} candidate artist addition(s)."
            else:
                delta = out.get("sales_delta")
                summary = f"Incremental demand for '{artist_id}' (sales delta: {delta:+,.0f})." if isinstance(delta, (int, float)) else f"Evaluated '{artist_id}'."
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="calculate_artist_incremental_demand", raw_output=out,
                summary=summary, source=source, raw_input=text,
            )
        if cmd == "/cancel":
            if len(args) != 1:
                raise ValueError("Usage: /cancel <artist_id>")
            target = args[0]
            if target not in tools.current:
                raise ValueError(
                    f"Artist '{target}' is not in the current lineup ({', '.join(tools.current) or 'empty'})."
                )
            out = tools.execute("calculate_artist_incremental_demand", {"artist_id": target})
            delta = out.get("sales_delta")
            summary = f"Cancellation preview for '{target}' (sales delta: {delta:+,.0f})." if isinstance(delta, (int, float)) else f"Cancellation preview for '{target}'."
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="calculate_artist_incremental_demand", raw_output=out,
                summary=summary, source=source, raw_input=text,
            )
        if cmd == "/optimize":
            artist_ids = _parse_id_list(" ".join(args)) if args else None
            out = tools.execute("optimize_schedule", {"artist_ids": artist_ids})
            red = out.get("objective_cost_reduction")
            summary = f"Schedule optimized (objective cost reduction: {red:.3f})." if isinstance(red, (int, float)) else "Schedule optimization complete."
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="optimize_schedule", raw_output=out,
                summary=summary, source=source, raw_input=text,
            )
        if cmd == "/simulate":
            artist_ids = _parse_id_list(" ".join(args)) if args else None
            out = tools.execute("run_crowd_simulation", {"artist_ids": artist_ids})
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="run_crowd_simulation", raw_output=out,
                summary="Crowd digital twin simulation complete.",
                source=source, raw_input=text,
            )
        if cmd == "/sources":
            out = tools.execute("get_data_sources", {})
            return self._finalize_tools(
                context=active_context, festival=festival, tools=tools,
                command=cmd, tool_name="get_data_sources", raw_output=out,
                summary=f"Loaded {len(out.get('sources', []))} provenance source(s).",
                source=source, raw_input=text,
            )

        raise ValueError(f"Unknown command '{cmd}'. Run /help to see all exact commands.")

    def _exec_help(self, raw_input: str, source: str) -> dict[str, Any]:
        summary = f"CROWDOS MCP exposes {len(COMMAND_SPECS)} exact commands. Use /<command> for 100% deterministic execution."
        self._record_event(
            source=source,
            kind="command",
            name="get_instructions",
            raw_input=raw_input,
            arguments={},
            status="ok",
            summary=summary,
        )
        return {
            "kind": "command",
            "command": "/help",
            "tool": "get_instructions",
            "status": "ok",
            "summary": summary,
            "data": {"commands": COMMAND_SPECS, "instructions_path": str(INSTRUCTIONS_PATH)},
            "evidence": [],
            "scenarios": [],
            "proposal": None,
            "mutates_festival": False,
        }

    def _exec_update_tickets(
        self, sold: int, inventory: int, *, raw_input: str, source: str
    ) -> dict[str, Any]:
        update = TicketInventoryUpdate(tickets_sold=sold, ticket_inventory=inventory)
        updated = self.festival_store.update_tickets(update)
        summary = f"Updated tickets: {updated.tickets_sold.value:,.0f} sold / {updated.ticket_inventory.value:,.0f} inventory."
        self._record_event(
            source=source,
            kind="command",
            name="update_tickets",
            raw_input=raw_input,
            arguments={"tickets_sold": sold, "ticket_inventory": inventory},
            status="ok",
            summary=summary,
            mutates_festival=True,
        )
        return {
            "kind": "command",
            "command": "/tickets",
            "tool": "update_tickets",
            "status": "ok",
            "summary": summary,
            "data": {
                "festival": updated.name,
                "tickets_sold": updated.tickets_sold.value,
                "ticket_inventory": updated.ticket_inventory.value,
            },
            "evidence": [],
            "scenarios": [],
            "proposal": None,
            "mutates_festival": True,
        }

    def _exec_update_stage(
        self, stage_id: str, capacity: int, name: str | None, *, raw_input: str, source: str
    ) -> dict[str, Any]:
        festival = self.festival_store.read()
        existing = next((s for s in festival.stages if s.id == stage_id), None)
        if existing is None:
            available = ", ".join(s.id for s in festival.stages)
            raise ValueError(f"Stage '{stage_id}' not found. Available stages: {available}")
        payload = StageUpdate(
            name=name or existing.name,
            capacity=capacity,
            map_x=existing.map_x.value if existing.map_x.value is not None else 0.5,
            map_y=existing.map_y.value if existing.map_y.value is not None else 0.5,
        )
        updated = self.festival_store.update_stage(stage_id, payload)
        summary = f"Updated stage '{stage_id}' ({payload.name}) to capacity {capacity:,}."
        self._record_event(
            source=source,
            kind="command",
            name="update_stage",
            raw_input=raw_input,
            arguments={"stage_id": stage_id, "capacity": capacity, "name": payload.name},
            status="ok",
            summary=summary,
            mutates_festival=True,
        )
        return {
            "kind": "command",
            "command": "/stage",
            "tool": "update_stage",
            "status": "ok",
            "summary": summary,
            "data": {
                "festival": updated.name,
                "stage_id": stage_id,
                "name": payload.name,
                "capacity": capacity,
            },
            "evidence": [],
            "scenarios": [],
            "proposal": None,
            "mutates_festival": True,
        }

    def _exec_reset_demo(self, name: str | None, *, raw_input: str, source: str) -> dict[str, Any]:
        updated = self.festival_store.reset_demo(name)
        summary = f"Demo festival workspace ready: '{updated.name}'."
        self._record_event(
            source=source,
            kind="command",
            name="reset_demo_festival",
            raw_input=raw_input,
            arguments={"name": name},
            status="ok",
            summary=summary,
            mutates_festival=True,
        )
        return {
            "kind": "command",
            "command": "/demo",
            "tool": "reset_demo_festival",
            "status": "ok",
            "summary": summary,
            "data": {"festival": updated.name},
            "evidence": [],
            "scenarios": [],
            "proposal": None,
            "mutates_festival": True,
        }

    # --- MCP JSON-RPC 2.0 protocol ---

    def list_mcp_tools(self) -> list[dict[str, Any]]:
        tools: list[dict[str, Any]] = []
        for name, (model, desc) in EXTRA_TOOLS.items():
            tools.append({
                "name": name,
                "description": desc,
                "inputSchema": model.model_json_schema(),
            })
        for name, (model, desc) in PLANNING_TOOLS.items():
            cmd_hint = next(
                (spec["syntax"] for spec in COMMAND_SPECS if spec["tool"] == name),
                None,
            )
            full_desc = f"{desc} Exact command: {cmd_hint}" if cmd_hint else desc
            tools.append({
                "name": name,
                "description": full_desc,
                "inputSchema": model.model_json_schema(),
            })
        return tools

    def call_mcp_tool(self, name: str, arguments: dict[str, Any] | None) -> dict[str, Any]:
        args = arguments or {}
        if name == "get_instructions":
            text = read_instructions()
            self._record_event(
                source="external_mcp",
                kind="tool",
                name=name,
                raw_input=f"MCP tools/call {name}",
                arguments=args,
                status="ok",
                summary="Read MCP_INSTRUCTIONS.md",
            )
            return {
                "content": [{"type": "text", "text": text}],
                "structuredContent": {"commands": COMMAND_SPECS},
                "isError": False,
            }

        if name == "run_command":
            parsed = _RunCommandArgs.model_validate(args)
            res = self.execute_console(parsed.command, source="external_mcp")
            return {
                "content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}],
                "structuredContent": res,
                "isError": res.get("status") == "error",
            }

        if name == "update_tickets":
            parsed = TicketInventoryUpdate.model_validate(args)
            res = self._exec_update_tickets(
                parsed.tickets_sold, parsed.ticket_inventory,
                raw_input=f"MCP tools/call {name}", source="external_mcp",
            )
            return {
                "content": [{"type": "text", "text": json.dumps(res["data"], ensure_ascii=False, indent=2)}],
                "structuredContent": res,
                "isError": False,
            }

        if name == "update_stage":
            parsed = _StageToolArgs.model_validate(args)
            res = self._exec_update_stage(
                parsed.stage_id, parsed.capacity, parsed.name,
                raw_input=f"MCP tools/call {name}", source="external_mcp",
            )
            return {
                "content": [{"type": "text", "text": json.dumps(res["data"], ensure_ascii=False, indent=2)}],
                "structuredContent": res,
                "isError": False,
            }

        if name == "reset_demo_festival":
            parsed = _DemoResetArgs.model_validate(args)
            res = self._exec_reset_demo(
                parsed.name, raw_input=f"MCP tools/call {name}", source="external_mcp",
            )
            return {
                "content": [{"type": "text", "text": json.dumps(res["data"], ensure_ascii=False, indent=2)}],
                "structuredContent": res,
                "isError": False,
            }

        if name not in PLANNING_TOOLS:
            raise KeyError(f"Unknown MCP tool: {name}")

        context = self.get_context()
        festival, planning = self._make_tools(context)
        validated = PLANNING_TOOLS[name][0].model_validate(args)
        output = planning.execute(name, validated.model_dump())
        finalized = self._finalize_tools(
            context=context,
            festival=festival,
            tools=planning,
            command=f"/{name}",
            tool_name=name,
            raw_output=output,
            summary=f"Executed MCP tool '{name}'.",
            source="external_mcp",
            raw_input=f"MCP tools/call {name} {json.dumps(args, ensure_ascii=False)}",
        )
        return {
            "content": [{"type": "text", "text": json.dumps(finalized, ensure_ascii=False, indent=2)}],
            "structuredContent": finalized,
            "isError": finalized.get("status") == "error",
        }

    def handle_rpc(self, payload: dict[str, Any]) -> dict[str, Any] | None:
        if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
            return {
                "jsonrpc": "2.0",
                "id": payload.get("id") if isinstance(payload, dict) else None,
                "error": {"code": -32600, "message": "Invalid JSON-RPC 2.0 request"},
            }

        req_id = payload.get("id")
        method = payload.get("method")
        params = payload.get("params") or {}

        # Notifications have no id and expect no JSON-RPC response body.
        if req_id is None and isinstance(method, str) and method.startswith("notifications/"):
            return None

        def ok(result: Any) -> dict[str, Any]:
            return {"jsonrpc": "2.0", "id": req_id, "result": result}

        def err(code: int, message: str) -> dict[str, Any]:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}

        if method == "initialize":
            client_version = params.get("protocolVersion") if isinstance(params, dict) else None
            version = client_version if client_version in {"2024-11-05", "2025-03-26"} else "2024-11-05"
            return ok({
                "protocolVersion": version,
                "capabilities": {
                    "tools": {"listChanged": False},
                    "resources": {"listChanged": False},
                    "prompts": {"listChanged": False},
                },
                "serverInfo": {"name": "crowdos-mcp", "version": "1.0.0"},
                "instructions": (
                    "Read resource 'crowdos://instructions' (MCP_INSTRUCTIONS.md) for all workflows and "
                    "exact slash commands, or call 'run_command' for 100% deterministic execution."
                ),
            })

        if method == "ping":
            return ok({})

        if method == "tools/list":
            return ok({"tools": self.list_mcp_tools()})

        if method == "tools/call":
            if not isinstance(params, dict) or not isinstance(params.get("name"), str):
                return err(-32602, "tools/call requires a string 'name' parameter")
            tool_name = params["name"]
            tool_args = params.get("arguments")
            try:
                return ok(self.call_mcp_tool(tool_name, tool_args))
            except KeyError as exc:
                return err(-32602, str(exc))
            except (ValidationError, ValueError) as exc:
                return ok({
                    "content": [{"type": "text", "text": str(exc)}],
                    "isError": True,
                })

        if method == "resources/list":
            return ok({
                "resources": [
                    {
                        "uri": "crowdos://instructions",
                        "name": "CROWDOS MCP Instructions",
                        "description": "Complete usage manual and exact slash commands for 100% precision.",
                        "mimeType": "text/markdown",
                    },
                    {
                        "uri": "crowdos://state",
                        "name": "CROWDOS Live Workspace State",
                        "description": "Current festival configuration, active lineup, and synced context.",
                        "mimeType": "application/json",
                    },
                ]
            })

        if method == "resources/read":
            uri = params.get("uri") if isinstance(params, dict) else None
            if uri == "crowdos://instructions":
                self._record_event(
                    source="external_mcp",
                    kind="resource",
                    name="crowdos://instructions",
                    raw_input="MCP resources/read crowdos://instructions",
                    arguments={"uri": uri},
                    status="ok",
                    summary="External agent read MCP_INSTRUCTIONS.md",
                )
                return ok({
                    "contents": [{
                        "uri": uri,
                        "mimeType": "text/markdown",
                        "text": read_instructions(),
                    }]
                })
            if uri == "crowdos://state":
                ctx = self.get_context()
                festival = self.festival_store.read()
                state_json = json.dumps({
                    "festival": festival.model_dump(mode="json"),
                    "lineup_index": ctx.lineup_index,
                    "active_lineup": ctx.forecast.lineups[ctx.lineup_index].model_dump(mode="json"),
                    "candidate_ids": ctx.candidate_ids,
                }, ensure_ascii=False, indent=2)
                self._record_event(
                    source="external_mcp",
                    kind="resource",
                    name="crowdos://state",
                    raw_input="MCP resources/read crowdos://state",
                    arguments={"uri": uri},
                    status="ok",
                    summary="External agent read live workspace state",
                )
                return ok({
                    "contents": [{
                        "uri": uri,
                        "mimeType": "application/json",
                        "text": state_json,
                    }]
                })
            return err(-32602, f"Unknown resource URI: {uri}")

        if method == "prompts/list":
            return ok({
                "prompts": [
                    {
                        "name": "festival_brief",
                        "description": "Run a full deterministic status check of festival inventory, lineup, forecast, and simulation.",
                        "arguments": [],
                    },
                    {
                        "name": "lineup_comparison",
                        "description": "Compare the current lineup against a comma-separated alternative artist ID list.",
                        "arguments": [{"name": "artist_ids", "description": "Comma-separated artist IDs", "required": True}],
                    },
                    {
                        "name": "cancellation_impact",
                        "description": "Preview ticket sales and demand impact if a specific artist cancels.",
                        "arguments": [{"name": "artist_id", "description": "Artist ID in the current lineup", "required": True}],
                    },
                ]
            })

        if method == "prompts/get":
            prompt_name = params.get("name") if isinstance(params, dict) else None
            pargs = (params.get("arguments") or {}) if isinstance(params, dict) else {}
            if prompt_name == "festival_brief":
                text = "Execute /festival, /lineup, /forecast, /optimize, and /simulate using exact MCP tools and summarize the results."
            elif prompt_name == "lineup_comparison":
                ids = pargs.get("artist_ids", "")
                text = f"Execute /compare {ids} via run_command or compare_lineups and report sales_delta and demand_delta."
            elif prompt_name == "cancellation_impact":
                aid = pargs.get("artist_id", "")
                text = f"Execute /cancel {aid} via run_command and report the baseline vs alternative forecast."
            else:
                return err(-32602, f"Unknown prompt: {prompt_name}")
            return ok({
                "description": f"CROWDOS workflow prompt: {prompt_name}",
                "messages": [{"role": "user", "content": {"type": "text", "text": text}}],
            })

        return err(-32601, f"Method not found: {method}")
