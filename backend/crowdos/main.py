"""CROWDOS FastAPI application."""
from __future__ import annotations

import hmac
import json
import logging
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field, field_validator

from .engine import SimParams, parse_clock, simulate
from .optimizer import optimize_slot
from .venue import build_venue, load_json, reference_layout

log = logging.getLogger("crowdos")
logging.basicConfig(level=logging.INFO)

STORAGE = Path(os.environ.get("CROWDOS_STORAGE_DIR", Path(__file__).resolve().parents[1] / "storage" / "layouts"))
STORAGE.mkdir(parents=True, exist_ok=True)
LAYOUT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")

EDITOR_TOKEN = os.environ.get("CROWDOS_EDITOR_TOKEN")
if not EDITOR_TOKEN:
    EDITOR_TOKEN = secrets.token_urlsafe(12)
    log.warning("CROWDOS_EDITOR_TOKEN not set. Generated a one-off editor token for this run: %s", EDITOR_TOKEN)

app = FastAPI(title="CROWDOS API", version="0.1.0")
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("CROWDOS_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(","),
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "X-CrowdOS-Editor-Token"],
)

_venue_cache: dict[str, Any] = {}


def _venue_for(layout: Optional[dict], walk_speed: float):
    doc = layout or reference_layout()
    key = json.dumps([doc.get("zones"), doc.get("pathways"), walk_speed], sort_keys=True)
    if key not in _venue_cache:
        if len(_venue_cache) > 16:
            _venue_cache.clear()
        if layout and "meta" not in layout:
            layout = {**layout, "meta": reference_layout()["meta"]}
        _venue_cache[key] = build_venue(layout or doc, walk_speed)
    return _venue_cache[key]


# ----------------------------------------------------------------------------
# Request models (trust boundary: validate sizes and formats)
# ----------------------------------------------------------------------------

class Performance(BaseModel):
    id: str = Field(max_length=40)
    artist: str = Field(max_length=80)
    stageId: str = Field(max_length=40)
    start: str
    end: str
    popularity: float = Field(ge=0, le=100)
    genre: Optional[str] = Field(default=None, max_length=40)

    @field_validator("start", "end")
    @classmethod
    def _clock(cls, v: str) -> str:
        parse_clock(v)
        return v


class Lineup(BaseModel):
    id: Optional[str] = Field(default=None, max_length=60)
    name: Optional[str] = Field(default=None, max_length=120)
    performances: list[Performance] = Field(max_length=200)


class LayoutDoc(BaseModel):
    id: Optional[str] = None
    name: Optional[str] = Field(default=None, max_length=120)
    baseLayout: Optional[str] = "reference"
    zones: list[dict] = Field(max_length=300)
    pathways: dict
    meta: Optional[dict] = None

    @field_validator("pathways")
    @classmethod
    def _pw(cls, v: dict) -> dict:
        if len(v.get("nodes", [])) > 2000 or len(v.get("edges", [])) > 4000:
            raise ValueError("pathway network too large")
        return v


class SimRequest(BaseModel):
    lineup: Optional[Lineup] = None
    layout: Optional[LayoutDoc] = None
    params: dict = Field(default_factory=dict)


class CompareRequest(BaseModel):
    a: SimRequest
    b: SimRequest
    labelA: str = Field(default="Scenario A", max_length=60)
    labelB: str = Field(default="Scenario B", max_length=60)


class OptimizeRequest(SimRequest):
    performanceId: str = Field(max_length=40)
    stepMinutes: int = Field(default=30, ge=10, le=120)
    earliest: Optional[str] = None
    latest: Optional[str] = None


def _run(req: SimRequest) -> dict:
    params = SimParams.from_dict(req.params)
    lineup = req.lineup.model_dump() if req.lineup else load_json("nibiru-lineup-sample.json")
    layout = req.layout.model_dump() if req.layout else None
    try:
        venue = _venue_for(layout, float(params.walk_speed))
        t0 = time.perf_counter()
        res = simulate(venue, lineup, params)
    except (ValueError, KeyError) as e:
        raise HTTPException(status_code=422, detail=str(e))
    res["computeMs"] = round((time.perf_counter() - t0) * 1000)
    res["layoutId"] = (layout or {}).get("id") or "reference"
    return res


def _require_editor(token: Optional[str]):
    if not token or not hmac.compare_digest(token, EDITOR_TOKEN):
        raise HTTPException(status_code=401, detail="Editor token required")


# ----------------------------------------------------------------------------
# Routes
# ----------------------------------------------------------------------------

@app.get("/api/health")
def health():
    return {"status": "ok", "engine": "crowdos-zoneflow-1"}


@app.get("/api/lineup")
def get_lineup():
    return load_json("nibiru-lineup-sample.json")


@app.post("/api/simulate")
def post_simulate(req: SimRequest):
    return _run(req)


@app.post("/api/compare")
def post_compare(req: CompareRequest):
    ra, rb = _run(req.a), _run(req.b)
    sa, sb = ra["summary"], rb["summary"]
    keys = ["peakInside", "congestedZoneMinutes", "criticalZoneMinutes", "avgWaitMin", "maxWaitMin", "totalZoneMoves"]
    diff = {k: round(sb[k] - sa[k], 2) for k in keys}
    zb = {z["id"]: z for z in sb["zones"]}
    zone_diff = [{
        "id": z["id"], "peakA": z["peak"], "peakB": zb[z["id"]]["peak"],
        "peakDelta": zb[z["id"]]["peak"] - z["peak"],
        "congestedDelta": zb[z["id"]]["congestedMinutes"] - z["congestedMinutes"],
        "maxWaitDelta": round(zb[z["id"]]["maxWait"] - z["maxWait"], 1),
    } for z in sa["zones"] if z["id"] in zb]
    return {"labelA": req.labelA, "labelB": req.labelB, "a": ra, "b": rb, "diff": diff, "zoneDiff": zone_diff,
            "provenance": "SIMULATED"}


@app.post("/api/optimize")
def post_optimize(req: OptimizeRequest):
    params = SimParams.from_dict(req.params)
    lineup = req.lineup.model_dump() if req.lineup else load_json("nibiru-lineup-sample.json")
    layout = req.layout.model_dump() if req.layout else None
    try:
        venue = _venue_for(layout, float(params.walk_speed))
        return optimize_slot(venue, lineup, params, req.performanceId, req.stepMinutes, req.earliest, req.latest)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/api/layouts")
def list_layouts():
    items = [{"id": "reference", "name": "NIBIRU reference layout 2026", "readOnly": True}]
    for f in sorted(STORAGE.glob("*.json")):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            items.append({"id": f.stem, "name": d.get("name", f.stem), "readOnly": False,
                          "updatedAt": d.get("updatedAt")})
        except (OSError, json.JSONDecodeError):
            continue
    return items


@app.get("/api/layouts/{layout_id}")
def get_layout(layout_id: str):
    if layout_id == "reference":
        return reference_layout()
    if not LAYOUT_ID_RE.match(layout_id):
        raise HTTPException(400, "Invalid layout id")
    f = STORAGE / f"{layout_id}.json"
    if not f.exists():
        raise HTTPException(404, "Layout not found")
    return json.loads(f.read_text(encoding="utf-8"))


@app.put("/api/layouts/{layout_id}")
def put_layout(layout_id: str, doc: LayoutDoc, x_crowdos_editor_token: Optional[str] = Header(default=None)):
    _require_editor(x_crowdos_editor_token)
    if layout_id == "reference":
        raise HTTPException(403, "The reference layout is read-only")
    if not LAYOUT_ID_RE.match(layout_id):
        raise HTTPException(400, "Invalid layout id (a-z, 0-9, _ and -, max 40)")
    try:
        build_venue({**doc.model_dump(), "meta": reference_layout()["meta"]})
    except (ValueError, KeyError) as e:
        raise HTTPException(422, f"Layout is not simulatable: {e}")
    data = doc.model_dump()
    data.update({"id": layout_id, "readOnly": False, "baseLayout": data.get("baseLayout") or "reference",
                 "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    (STORAGE / f"{layout_id}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "id": layout_id}


@app.delete("/api/layouts/{layout_id}")
def delete_layout(layout_id: str, x_crowdos_editor_token: Optional[str] = Header(default=None)):
    _require_editor(x_crowdos_editor_token)
    if layout_id == "reference" or not LAYOUT_ID_RE.match(layout_id):
        raise HTTPException(403, "Cannot delete this layout")
    f = STORAGE / f"{layout_id}.json"
    if f.exists():
        f.unlink()
    return {"ok": True}


@app.post("/api/auth/check")
def auth_check(x_crowdos_editor_token: Optional[str] = Header(default=None)):
    _require_editor(x_crowdos_editor_token)
    return {"ok": True}
