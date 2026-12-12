from collections import Counter, defaultdict
from itertools import combinations
from math import ceil, isfinite


def validate_schedule(plan, graph, proposed, *, capacity_peaks=None, objective_metrics=None):
    """Check published placements against plan inputs with interval arithmetic."""
    constraints = {item.id: item for item in plan.performances}
    stages = {zone.id: zone for zone in graph.zones if zone.kind == "stage"}
    counts = Counter(item.performance_id for item in proposed)
    violations, warnings = [], []
    stage_blocks, artist_blocks = defaultdict(list), defaultdict(list)

    def violation(code, *ids, **details):
        violations.append({"code": code, "performance_ids": list(ids), "details": details})

    stage_hours = defaultdict(list)
    for window in plan.stage_hours:
        stage_hours[window.stage_id].append(window)
    for stage in stage_hours.keys() - stages.keys():
        violation("unknown_stage_restriction", stage_id=stage)
    for pid in sorted(constraints.keys() - counts.keys()):
        violation("missing_performance", pid)
    for pid, count in counts.items():
        if count > 1:
            violation("duplicate_performance", pid, count=count)
        if pid not in constraints:
            violation("unknown_performance", pid)

    locked = {item.performance_id: item for item in plan.fixed}
    for slot in proposed:
        pid = slot.performance_id
        if pid not in constraints:
            continue
        required = constraints[pid]
        if (slot.artist_id, slot.end_minute - slot.start_minute, slot.setup_minutes, slot.transition_minutes) != (
            required.artist_id, required.duration_minutes, required.setup_minutes, required.transition_minutes,
        ):
            violation("assignment_mismatch", pid)
        if pid in locked:
            lock = locked[pid]
            if (slot.day, slot.stage_id, slot.start_minute) != (lock.day, lock.stage_id, lock.start_minute):
                violation("fixed_placement", pid)
        stage = stages.get(slot.stage_id)
        if stage is None or stage.modeled_capacity <= 0 or (
            required.allowed_stage_ids and stage.id not in required.allowed_stage_ids
        ):
            violation("invalid_stage", pid, stage_id=slot.stage_id)

        setup = slot.start_minute - required.setup_minutes
        changeover = slot.end_minute + required.transition_minutes
        if not any(w.day == slot.day and w.start_minute <= setup and changeover <= w.end_minute
                   for w in plan.operating_hours):
            violation("operating_hours", pid)
        if slot.stage_id in stage_hours and not any(
            window.day == slot.day and window.start_minute <= setup and changeover <= window.end_minute
            for window in stage_hours[slot.stage_id]
        ):
            violation("stage_operating_hours", pid, stage_id=slot.stage_id)
        if required.availability and not any(
            w.day == slot.day and w.start_minute <= setup and slot.end_minute <= w.end_minute
            for w in required.availability
        ):
            violation("artist_availability", pid)
        stage_blocks[slot.day, slot.stage_id].append((setup, changeover, slot))
        artist_blocks[slot.day, required.artist_id].append((setup, slot.end_minute, slot))

    for blocks in stage_blocks.values():
        for (start, end, a), (other_start, other_end, b) in combinations(blocks, 2):
            if max(start, other_start) < min(end, other_end):
                code = "stage_overlap" if max(a.start_minute, b.start_minute) < min(a.end_minute, b.end_minute) else "changeover"
                violation(code, a.performance_id, b.performance_id)
    for blocks in artist_blocks.values():
        blocks.sort(key=lambda block: block[0])
        for (_, end, a), (next_setup, _, b) in combinations(blocks, 2):
            if a.stage_id in stages and b.stage_id in stages:
                minutes = ceil(float(graph.distance[graph.index[a.stage_id], graph.index[b.stage_id]]) / 72)
                if end + minutes > next_setup:
                    violation("artist_conflict", a.performance_id, b.performance_id, transfer_minutes=minutes)

    unchecked = []
    for stage_id in sorted(stages):
        peak = (capacity_peaks or {}).get(stage_id)
        if peak is None or not isfinite(peak) or peak < 0:
            unchecked.append(stage_id)
        elif peak > stages[stage_id].modeled_capacity + 1e-8:
            violation("modeled_capacity_exceeded", stage_id=stage_id, peak=peak,
                      capacity=stages[stage_id].modeled_capacity)
    if unchecked:
        warnings.append({"code": "capacity_unverified", "stage_ids": unchecked})
    if any(not item.availability for item in plan.performances):
        warnings.append({"code": "unspecified_availability_assumed_open"})
    return {
        "is_feasible": not violations and not unchecked,
        "hard_constraint_violations": violations,
        "warnings": warnings,
        "validation_details": {
            "expected_performances": len(constraints),
            "received_placements": len(proposed),
            "capacity_checked": not unchecked,
            "capacity_basis": "nominal modeled preferred demand",
        },
        "objective_metrics": objective_metrics or {},
    }

def preferred_demand_peaks(graph, schedule, cohort, artist_ids):
    """Reconstruct nominal peaks directly from arrival/departure events and published times."""
    import numpy as np
    from backend.services.scheduling import SET_ATTENDANCE_FACTOR

    if not cohort.weight.sum():
        return None
    peaks = {zone.id: 0.0 for zone in graph.zones if zone.kind == "stage"}
    indices = {artist: index for index, artist in enumerate(artist_ids)}
    for slot in schedule:
        day = slot.day - 1
        rows = cohort.daily[day]
        weights = cohort.weight[rows] * cohort.preference[rows, indices[slot.artist_id]] * SET_ATTENDANCE_FACTOR
        deltas = np.bincount(cohort.arrivals[day, rows], weights=weights, minlength=1441)
        deltas -= np.bincount(cohort.departures[day, rows], weights=weights, minlength=1441)
        demand = np.cumsum(deltas)[slot.start_minute:slot.end_minute]
        peaks[slot.stage_id] = max(peaks[slot.stage_id], float(demand.max()))
    return peaks

def include_simulated_capacity(report, graph, peaks):
    report["validation_details"]["capacity_basis"] += " and nominal behavioral simulation"
    for zone in graph.zones:
        if zone.kind != "stage":
            continue
        peak = peaks[zone.id]
        if peak > zone.modeled_capacity + 1e-8:
            report["hard_constraint_violations"].append({
                "code": "simulated_capacity_exceeded", "performance_ids": [],
                "details": {"stage_id": zone.id, "peak": peak, "capacity": zone.modeled_capacity},
            })
            report["is_feasible"] = False


def include_budget_validation(report, artist_ids, artist_costs, budget_limit):
    if budget_limit is None:
        return
    missing = sorted(set(artist_ids) - artist_costs.keys())
    total = sum(artist_costs[artist] for artist in artist_ids) if not missing else None
    if missing or total > budget_limit:
        report["hard_constraint_violations"].append({
            "code": "budget_unverified" if missing else "budget_exceeded", "performance_ids": [],
            "details": {"total": total, "limit": budget_limit, "missing_artist_ids": missing},
        })
        report["is_feasible"] = False
