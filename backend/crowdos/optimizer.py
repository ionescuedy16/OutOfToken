"""Lineup optimizer: search start slots for one performance and rank them by simulated risk."""
from __future__ import annotations

import copy

from .engine import SimParams, fmt_clock, parse_clock, rel_minute, simulate
from .venue import Venue


def score(result: dict) -> float:
    s = result["summary"]
    return s["congestedZoneMinutes"] + 3 * s["criticalZoneMinutes"] + 4 * s["avgWaitMin"] + s["maxWaitMin"] * 0.5


def optimize_slot(venue: Venue, lineup: dict, params: SimParams, performance_id: str,
                  step_min: int = 30, earliest: str | None = None, latest: str | None = None) -> dict:
    perfs = lineup.get("performances", [])
    target = next((p for p in perfs if str(p.get("id")) == performance_id), None)
    if target is None:
        raise ValueError(f"Unknown performance {performance_id!r}")
    start_abs = parse_clock(params.start)
    steps = (parse_clock(params.end) - start_abs) % 1440 or 1440
    s0 = rel_minute(target["start"], start_abs)
    dur = (rel_minute(target["end"], start_abs) - s0) or 60
    lo = rel_minute(earliest, start_abs) if earliest else 60
    hi = rel_minute(latest, start_abs) if latest else steps - dur - 30
    others = [(rel_minute(p["start"], start_abs), rel_minute(p["end"], start_abs))
              for p in perfs if p.get("stageId") == target["stageId"] and p is not target]

    candidates = []
    for s in range(lo, hi + 1, max(10, step_min)):
        e = s + dur
        if any(s < oe and os_ < e for os_, oe in others):
            continue  # stage already booked
        lu = copy.deepcopy(lineup)
        for p in lu["performances"]:
            if str(p.get("id")) == performance_id:
                p["start"], p["end"] = fmt_clock(start_abs + s), fmt_clock(start_abs + e)
        r = simulate(venue, lu, params)
        perf = next(x for x in r["summary"]["performances"] if x["id"] == performance_id)
        candidates.append({
            "start": fmt_clock(start_abs + s), "end": fmt_clock(start_abs + e),
            "score": round(score(r), 2),
            "congestedZoneMinutes": r["summary"]["congestedZoneMinutes"],
            "criticalZoneMinutes": r["summary"]["criticalZoneMinutes"],
            "avgWaitMin": r["summary"]["avgWaitMin"],
            "peakInside": r["summary"]["peakInside"],
            "meanAttendance": perf["meanAttendance"], "peakAttendance": perf["peakAttendance"],
            "current": s == s0,
        })
        if len(candidates) >= 24:
            break
    candidates.sort(key=lambda c: (c["score"], -c["meanAttendance"]))
    return {
        "performanceId": performance_id, "artist": target.get("artist"), "stageId": target["stageId"],
        "objective": "Lower is better: congested zone-minutes + 3x critical zone-minutes + 4x avg wait + 0.5x max wait (simulated).",
        "candidates": candidates,
        "provenance": "SIMULATED",
    }
