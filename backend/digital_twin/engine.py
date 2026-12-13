"""CROWDOS zone-flow crowd simulation.

A seeded, discrete-time (1 minute) stochastic flow model:

* A fixed population N is split into: not yet arrived, inside a zone, walking
  between zones (in transit on the pedestrian graph) and departed. The sum is
  asserted to equal N on every step (population conservation).
* Arrivals follow a base evening curve plus pulls toward popular performances.
* Each minute, people in a zone leave it with probability 1/dwell, choose a
  destination with a multinomial logit-like weight (attraction x capacity
  feedback x distance decay) and walk along the shortest path.
* Departures from the venue rise late at night and after popular sets.

Every number here is a SIMULATION output driven by ESTIMATED parameters. It is a
planning model, not a certified crowd-safety assessment or live tracking.
"""
from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass, field

import numpy as np

from .venue import Venue

# ----------------------------------------------------------------------------
# Parameters (all ESTIMATED / configurable)
# ----------------------------------------------------------------------------

DWELL_MIN = {
    "promenade": 10, "food": 25, "bar": 30, "attraction": 18, "relaxation": 20,
    "retail": 10, "sport": 20, "facility": 5, "entrance": 1.5, "venue": 40,
    "stage": 8, "camping": 60,
}
BASE_ATTRACTION = {
    "promenade": 1.2, "food": 1.0, "bar": 0.7, "attraction": 0.9, "relaxation": 0.35,
    "retail": 0.4, "sport": 0.15, "facility": 0.15, "entrance": 0.0, "venue": 0.6,
    "stage": 0.05, "camping": 0.0,
}
# Virtual queue: share of inflow that queues, and service rate = capacity / divisor per minute
SERVICE = {
    "food": (0.8, 70), "bar": (0.7, 45), "attraction": (0.6, 35), "facility": (1.0, 15),
    "entrance": (1.0, None), "stage": (1.0, 20), "venue": (0.6, 35), "retail": (0.3, 30),
}


@dataclass
class SimParams:
    population: int = 15000
    seed: int = 42
    start: str = "17:00"
    end: str = "03:00"
    walk_speed: float = 1.1
    arena_ticket_share: float = 0.45
    distance_decay_m: float = 350.0
    show_weight: float = 4.0
    entrance_weights: dict = field(default_factory=lambda: {"entrance_nw": 0.55, "entrance_se": 0.25, "entrance_s": 0.20})
    entrance_rate_per_min: float = 45.0  # gate throughput per entrance (ESTIMATED)
    density_thresholds: list = field(default_factory=lambda: [1.0, 2.0, 3.5])  # p/m2
    utilization_thresholds: list = field(default_factory=lambda: [0.5, 0.75, 0.9])

    @classmethod
    def from_dict(cls, d: dict | None) -> "SimParams":
        p = cls()
        for k, v in (d or {}).items():
            if hasattr(p, k) and v is not None:
                setattr(p, k, v)
        p.population = int(max(100, min(1_000_000, p.population)))
        p.seed = int(p.seed) & 0x7FFFFFFF
        return p


def parse_clock(s: str) -> int:
    h, m = s.strip().split(":")
    h, m = int(h), int(m)
    if not (0 <= h < 24 and 0 <= m < 60):
        raise ValueError(f"Invalid time {s!r}")
    return h * 60 + m


def rel_minute(clock: str, start_abs: int) -> int:
    return (parse_clock(clock) - start_abs) % 1440


def fmt_clock(abs_min: int) -> str:
    abs_min %= 1440
    return f"{abs_min // 60:02d}:{abs_min % 60:02d}"


def _family_profile(c: float) -> float:
    # c = absolute minutes from midnight of the opening day (can exceed 1440)
    if c < 21.5 * 60:
        return 1.0
    return max(0.25, 1.0 - (c - 21.5 * 60) / (3 * 60) * 0.75)


def _food_profile(c: float) -> float:
    return 0.35 + math.exp(-((c - 20 * 60) / 90.0) ** 2)


def _bar_profile(c: float) -> float:
    return 0.4 + 0.6 / (1 + math.exp(-(c - 22 * 60) / 60.0))


def _exit_hazard(c: float) -> float:
    if c < 22 * 60:
        return 0.0012
    if c < 24 * 60:
        return 0.0012 + (c - 22 * 60) / 120.0 * 0.0048
    return min(0.04, 0.006 + (c - 24 * 60) / 180.0 * 0.024)


def _prepare_lineup(lineup: dict, start_abs: int, steps: int, zone_index: dict) -> list[dict]:
    perfs = []
    for p in (lineup or {}).get("performances", [])[:200]:
        sid = p.get("stageId")
        if sid not in zone_index:
            continue
        s = rel_minute(p["start"], start_abs)
        e = rel_minute(p["end"], start_abs)
        if e <= s:
            e = s + 60 if e == s else e
        if s >= steps:
            continue
        perfs.append({
            "id": str(p.get("id")), "artist": str(p.get("artist", "?"))[:80], "stageId": sid,
            "z": zone_index[sid], "s": s, "e": min(e, steps),
            "pop": float(max(0, min(100, p.get("popularity", 50)))) / 100.0,
        })
    return perfs


def simulate(venue: Venue, lineup: dict, params: SimParams) -> dict:
    rng = np.random.default_rng(params.seed)
    Z, X = venue.Z, venue.X
    D = Z + X
    N = params.population
    start_abs = parse_clock(params.start)
    steps = (parse_clock(params.end) - start_abs) % 1440 or 1440
    zone_index = {z.id: i for i, z in enumerate(venue.zones)}
    perfs = _prepare_lineup(lineup, start_abs, steps, zone_index)

    cats = [z.category for z in venue.zones]
    cap = np.array([z.capacity for z in venue.zones], dtype=float)
    area = np.array([z.area_m2 for z in venue.zones])
    size_f = np.sqrt(cap / 300.0)
    paid_f = np.array([params.arena_ticket_share if z.paid else 1.0 for z in venue.zones])
    base_attr = np.array([
        float(z.raw.get("attractionWeight", BASE_ATTRACTION.get(z.category, 0.5))) for z in venue.zones
    ])
    has_shows = np.zeros(Z, dtype=bool)
    for p in perfs:
        has_shows[p["z"]] = True
    # Stage-like zones without a show this evening should not draw crowds.
    dwell_base = np.array([float(DWELL_MIN.get(c, 15)) for c in cats])
    decay = np.exp(-venue.dist[:, :Z] / params.distance_decay_m)
    np.fill_diagonal(decay, 0.0)
    exit_decay = np.exp(-venue.dist[:, Z:] / params.distance_decay_m)
    ew = np.array([float(params.entrance_weights.get(venue.zones[x].id, 1.0 / X)) for x in venue.exits])
    ew = ew / ew.sum() if ew.sum() > 0 else np.full(X, 1.0 / X)
    exit_pref = exit_decay * ew[None, :]
    exit_pref /= exit_pref.sum(axis=1, keepdims=True)

    svc_share = np.zeros(Z)
    svc_rate = np.full(Z, np.inf)
    for i, c in enumerate(cats):
        if c in SERVICE:
            share, div = SERVICE[c]
            svc_share[i] = share
            svc_rate[i] = params.entrance_rate_per_min if div is None else max(2.0, cap[i] / div)

    # --- arrival curve -----------------------------------------------------
    t_axis = np.arange(steps)
    abs_axis = start_abs + t_axis
    dens = np.exp(-0.5 * ((abs_axis - (20 * 60 + 15)) / 75.0) ** 2)
    early_pull = 0.0
    for p in perfs:
        w = 0.55 * p["pop"] ** 2 * paid_f[p["z"]]
        if p["s"] < 150:
            # Early evening shows draw fans immediately after gates open
            dens += (w * 1.8) * np.exp(-0.5 * ((t_axis - max(0, p["s"] - 10)) / 30.0) ** 2)
            early_pull = max(early_pull, p["pop"] * paid_f[p["z"]])
        else:
            dens += w * np.exp(-0.5 * ((t_axis - (p["s"] - 45)) / 35.0) ** 2)
    dens[t_axis > steps - 90] = 0.0
    cum = np.round(N * np.cumsum(dens) / dens.sum()).astype(np.int64)
    arrivals = np.diff(np.concatenate([[0], cum]))

    # --- state -------------------------------------------------------------
    occ = np.zeros(Z, dtype=np.int64)
    not_arrived = N
    departed = 0
    # If a show is live right at gates-open (t <= 20), pre-seat early-bird fans already inside
    if early_pull > 0.1:
        pre_inside = int(min(not_arrived, round(N * min(0.28, 0.14 + 0.18 * early_pull))))
        if pre_inside > 0:
            early_stages = [p for p in perfs if p["s"] <= 30]
            if early_stages:
                stage_share = int(round(pre_inside * 0.65))
                weights = np.array([max(0.1, p["pop"]) for p in early_stages], dtype=float)
                weights /= weights.sum()
                for p, cnt in zip(early_stages, rng.multinomial(stage_share, weights)):
                    occ[p["z"]] += int(cnt)
                rem = pre_inside - stage_share
            else:
                rem = pre_inside
            if rem > 0:
                split = rng.multinomial(rem, ew)
                for xi, cnt in zip(venue.exits, split):
                    occ[xi] += int(cnt)
            not_arrived -= pre_inside
            # Re-normalize remaining arrivals so exact population conservation holds
            if arrivals.sum() > 0:
                cum_rem = np.round(not_arrived * np.cumsum(dens) / dens.sum()).astype(np.int64)
                arrivals = np.diff(np.concatenate([[0], cum_rem]))
    travel = venue.travel  # Z x D
    kmax = len(venue.step_edges)
    masks = [(travel == k) for k in range(kmax + 1)]
    in_transit_mask = [(travel > k) for k in range(kmax)]
    hist: deque = deque(maxlen=max(1, kmax))
    queue = np.zeros(Z)

    out_occ, out_tt, out_wait, out_edge, out_demand, totals = [], [], [], [], [], []
    stage_idx = sorted({p["z"] for p in perfs})
    od_total = np.zeros((Z, Z), dtype=np.int64)
    conservation_ok = True

    for t in range(steps):
        c = start_abs + t
        # 1) transit groups reaching their destination
        arr_to = np.zeros(D, dtype=np.int64)
        for k in range(1, min(len(hist), kmax) + 1):
            m = hist[-k]
            arr_to += (m * masks[k]).sum(axis=0)
        occ += arr_to[:Z]
        departed += int(arr_to[Z:].sum())

        # 2) new arrivals at entrances
        a = int(min(arrivals[t], not_arrived))
        if a > 0:
            split = rng.multinomial(a, ew)
            for xi, cnt in zip(venue.exits, split):
                occ[xi] += cnt
            not_arrived -= a
            ent_in = np.zeros(Z)
            for xi, cnt in zip(venue.exits, split):
                ent_in[xi] += cnt
        else:
            ent_in = np.zeros(Z)

        # 3) attraction and dwell
        fam, food, bar = _family_profile(c), _food_profile(c), _bar_profile(c)
        prof = np.array([
            {"food": food, "bar": bar, "venue": bar, "attraction": fam, "retail": fam,
             "sport": fam}.get(cat, 1.0) for cat in cats
        ])
        attr = base_attr * prof
        dwell = dwell_base.copy()
        exit_h = np.full(Z, _exit_hazard(c))
        for p in perfs:
            zi = p["z"]
            if p["s"] <= t < p["e"]:
                ramp, dwell[zi] = 1.0, 75.0
            elif p["s"] - 40 <= t < p["s"]:
                ramp = (t - (p["s"] - 40)) / 40.0
            else:
                ramp = 0.0
                if p["e"] <= t < p["e"] + 30:
                    exit_h[zi] += 0.02 * p["pop"] ** 2
            attr[zi] += ramp * params.show_weight * p["pop"] ** 1.8
        attr *= size_f * paid_f
        util = occ / cap
        cf = np.clip(1.0 - util ** 3, 0.02, 1.0)
        dest_w = attr * cf
        P = decay * dest_w[None, :]
        rs = P.sum(axis=1, keepdims=True)
        P = np.where(rs > 0, P / np.where(rs > 0, rs, 1), 0.0)
        empty = rs[:, 0] <= 0
        if empty.any():
            P[empty] = decay[empty] / decay[empty].sum(axis=1, keepdims=True)

        # 4) movers
        last = t == steps - 1
        if last:
            x_out = occ.copy()
        else:
            x_out = rng.binomial(occ, np.clip(exit_h, 0, 1))
        remain = occ - x_out
        moves = np.zeros(Z, dtype=np.int64) if last else rng.binomial(remain, np.clip(1.0 / dwell, 0, 1))
        dep = np.zeros((Z, D), dtype=np.int64)
        if moves.sum() > 0:
            dep[:, :Z] = rng.multinomial(moves, P)
        if x_out.sum() > 0:
            dep[:, Z:] = rng.multinomial(x_out, exit_pref)
        occ -= moves + x_out
        hist.append(dep)

        # 5) observables
        tt = np.zeros(D, dtype=np.int64)
        edge = np.zeros(len(venue.edges), dtype=np.float64)
        for k in range(min(len(hist), kmax)):
            m = hist[-1 - k]
            live = m * in_transit_mask[k]
            tt += live.sum(axis=0)
            edge += live.reshape(-1).astype(np.float32) @ venue.step_edges[k]
        transit = int(tt.sum())
        inside = int(occ.sum())
        total = not_arrived + inside + transit + departed
        if total != N:
            conservation_ok = False

        inflow = arr_to[:Z] + ent_in
        mu = svc_rate
        with np.errstate(invalid="ignore"):
            queue = np.where(np.isfinite(mu), np.maximum(0.0, queue + inflow * svc_share - mu), 0.0)
            wait = np.where(np.isfinite(mu), queue / mu, 0.0)
        wait = wait + np.where(util > 0.85, (util - 0.85) * 60.0, 0.0) * (svc_share > 0)
        wait = np.minimum(wait, 90.0)

        tot_attr = float(dest_w.sum()) or 1.0
        demand = [int(round((inside + transit) * dest_w[zi] / tot_attr)) for zi in stage_idx]

        od_total += dep[:, :Z]

        out_occ.append(occ.tolist())
        out_tt.append(tt[:Z].tolist())
        out_wait.append(np.round(wait, 1).tolist())
        out_edge.append(np.round(edge).astype(int).tolist())
        out_demand.append(demand)
        totals.append([not_arrived, inside, transit, departed])

    od_cat_moves: dict[tuple[str, str], int] = {}
    for i, j in zip(*np.nonzero(od_total)):
        key = (cats[i], cats[j])
        od_cat_moves[key] = od_cat_moves.get(key, 0) + int(od_total[i, j])
    zone_moves = [{"from": venue.zones[i].id, "to": venue.zones[j].id, "count": int(od_total[i, j])}
                  for i, j in zip(*np.nonzero(od_total))]
    zone_moves.sort(key=lambda r: -r["count"])

    result = _package(venue, params, perfs, start_abs, steps, stage_idx, out_occ, out_tt, out_wait,
                    out_edge, out_demand, totals, od_cat_moves, conservation_ok)
    result["summary"]["topZoneMoves"] = zone_moves[:40]
    return result


def _status(value: float, th: list) -> int:
    for i, t in enumerate(th):
        if value < t:
            return i
    return len(th)


def _package(venue, params, perfs, start_abs, steps, stage_idx, occ, tt, wait, edge, demand,
             totals, od_cat_moves, conservation_ok) -> dict:
    Z = venue.Z
    occ_a = np.array(occ)
    wait_a = np.array(wait)
    cap = np.array([z.capacity for z in venue.zones], dtype=float)
    area = np.array([z.area_m2 for z in venue.zones])
    util = occ_a / cap[None, :]
    dens = occ_a / area[None, :]
    traced = np.array([z.area_confidence == "traced" for z in venue.zones])
    # status per zone-minute: density thresholds for traced zones, utilisation otherwise
    dth, uth = params.density_thresholds, params.utilization_thresholds
    status = np.where(
        traced[None, :],
        np.searchsorted(np.array(dth), dens, side="right"),
        np.searchsorted(np.array(uth), util, side="right"),
    )
    congested = status >= 2  # high or critical
    zone_summ = []
    for i, z in enumerate(venue.zones):
        pk = int(occ_a[:, i].argmax())
        zone_summ.append({
            "id": z.id, "peak": int(occ_a[pk, i]), "peakAt": fmt_clock(start_abs + pk),
            "peakUtil": round(float(util[pk, i]), 3), "maxWait": round(float(wait_a[:, i].max()), 1),
            "congestedMinutes": int(congested[:, i].sum()), "criticalMinutes": int((status[:, i] >= 3).sum()),
        })
    perf_summ = []
    for p in perfs:
        sl = occ_a[p["s"]:p["e"], p["z"]]
        perf_summ.append({
            "id": p["id"], "artist": p["artist"], "stageId": p["stageId"],
            "start": fmt_clock(start_abs + p["s"]), "end": fmt_clock(start_abs + p["e"]),
            "meanAttendance": int(sl.mean()) if len(sl) else 0, "peakAttendance": int(sl.max()) if len(sl) else 0,
            "peakUtil": round(float(sl.max() / cap[p["z"]]), 3) if len(sl) else 0.0,
        })
    inside = np.array([r[1] for r in totals])
    svc_cols = [i for i, z in enumerate(venue.zones) if z.category in SERVICE and z.category != "entrance"]
    weighted_wait = float((wait_a[:, svc_cols] * occ_a[:, svc_cols]).sum() / max(1, occ_a[:, svc_cols].sum()))
    total_moves = int(sum(od_cat_moves.values()))
    summary = {
        "peakInside": int(inside.max()), "peakInsideAt": fmt_clock(start_abs + int(inside.argmax())),
        "congestedZoneMinutes": int(congested.sum()), "criticalZoneMinutes": int((status >= 3).sum()),
        "avgWaitMin": round(weighted_wait, 2),
        "maxWaitMin": round(float(wait_a[:, svc_cols].max()) if svc_cols else 0.0, 1),
        "totalZoneMoves": total_moves,
        "movesByCategory": sorted(
            [{"from": a, "to": b, "count": v} for (a, b), v in od_cat_moves.items()],
            key=lambda r: -r["count"],
        )[:20],
        "zones": zone_summ, "performances": perf_summ,
    }
    return {
        "engine": "crowdos-zoneflow-1",
        "provenance": "SIMULATED",
        "disclaimer": "Planning simulation with estimated parameters. Not a certified crowd-safety assessment or live tracking.",
        "params": {
            "population": params.population, "seed": params.seed, "start": params.start, "end": params.end,
            "walkSpeed": params.walk_speed, "arenaTicketShare": params.arena_ticket_share,
            "densityThresholds": params.density_thresholds, "utilizationThresholds": params.utilization_thresholds,
            "entranceWeights": params.entrance_weights,
        },
        "startMinute": start_abs, "steps": steps,
        "conservationOk": conservation_ok,
        "zones": [{
            "id": z.id, "name": z.name, "category": z.category, "areaM2": round(z.area_m2, 1),
            "areaConfidence": z.area_confidence, "capacity": z.capacity,
        } for z in venue.zones],
        "edges": [[venue.node_ids[a], venue.node_ids[b]] for a, b, *_ in venue.edges],
        "stages": [venue.zones[i].id for i in stage_idx],
        "performances": [{
            "id": p["id"], "artist": p["artist"], "stageId": p["stageId"],
            "startStep": p["s"], "endStep": p["e"], "popularity": round(p["pop"] * 100),
        } for p in perfs],
        "frames": {
            "occ": occ, "transitTo": tt, "wait": wait, "edgeLoad": edge, "stageDemand": demand,
            "totals": totals,  # [notArrived, inside, transit, departed]
        },
        "summary": summary,
    }
