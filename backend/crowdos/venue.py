"""Venue model: zones, pedestrian graph and precomputed routing for the simulation.

All geometry comes from the data-driven layout files (frontend/src/data). Coordinates
are map pixels in the official-map reference frame and are converted to metres with
an ESTIMATED scale (layout.meta.metresPerPixel).
"""
from __future__ import annotations

import heapq
import json
import math
import os
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

DATA_DIR = Path(
    os.environ.get(
        "CROWDOS_DATA_DIR",
        Path(__file__).resolve().parents[2] / "frontend" / "src" / "data",
    )
)


def load_json(name: str) -> dict:
    return json.loads((DATA_DIR / name).read_text(encoding="utf-8-sig"))


def reference_layout() -> dict:
    """The read-only reference layout document (zones + pathways + meta)."""
    layout = load_json("nibiru-layout.json")
    return {
        "id": "reference",
        "name": "NIBIRU reference layout 2026",
        "readOnly": True,
        "meta": layout["meta"],
        "zones": load_json("nibiru-zones.json")["zones"],
        "pathways": load_json("nibiru-pathways.json"),
    }


def polygon_area(pts: list[tuple[float, float]]) -> float:
    a = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        a += x1 * y2 - x2 * y1
    return abs(a) / 2.0


def polygon_centroid(pts: list[tuple[float, float]]) -> tuple[float, float]:
    n = len(pts)
    return (sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n)


@dataclass
class SimZone:
    id: str
    name: str
    category: str
    area_m2: float
    capacity: int
    area_confidence: str
    centroid: tuple[float, float]
    connectors: list[str]
    paid: bool
    raw: dict = field(repr=False, default_factory=dict)


@dataclass
class Venue:
    zones: list[SimZone]
    exits: list[int]  # indices into zones (entrance zones)
    node_ids: list[str]
    edges: list[tuple[int, int, float, float, str]]  # a, b, width, length, kind
    dist: np.ndarray  # Z x D metres (D = Z + X)
    travel: np.ndarray  # Z x D minutes (int)
    step_edges: list[np.ndarray]  # per step k: (Z*D) x E float32 occupancy map
    walk_speed: float

    @property
    def Z(self) -> int:
        return len(self.zones)

    @property
    def X(self) -> int:
        return len(self.exits)


def build_venue(layout: dict, walk_speed: float = 1.1) -> Venue:
    meta = layout.get("meta") or load_json("nibiru-layout.json")["meta"]
    mpp = float(meta["metresPerPixel"])
    ox, oy = meta["origin"]

    def to_m(p):
        return ((p[0] - ox) * mpp, (p[1] - oy) * mpp)

    pw = layout["pathways"]
    node_ids = [n["id"] for n in pw["nodes"]]
    idx = {nid: i for i, nid in enumerate(node_ids)}
    pos = [to_m(n["p"]) for n in pw["nodes"]]

    edges: list[tuple[int, int, float, float, str]] = []
    adj: list[list[tuple[int, float, int]]] = [[] for _ in node_ids]
    for e in pw["edges"]:
        a, b = idx.get(e[0]), idx.get(e[1])
        if a is None or b is None or a == b:
            continue
        width = float(e[2]) if len(e) > 2 else 6.0
        kind = e[3] if len(e) > 3 else "path"
        length = math.dist(pos[a], pos[b])
        ei = len(edges)
        edges.append((a, b, width, length, kind))
        adj[a].append((b, length, ei))
        adj[b].append((a, length, ei))

    # All-pairs shortest paths (node count is small).
    n = len(node_ids)
    nd = np.full((n, n), np.inf)
    pred_edge = [[-1] * n for _ in range(n)]
    pred_node = [[-1] * n for _ in range(n)]
    for s in range(n):
        d = nd[s]
        d[s] = 0.0
        pq = [(0.0, s)]
        while pq:
            du, u = heapq.heappop(pq)
            if du > d[u]:
                continue
            for v, w, ei in adj[u]:
                nv = du + w
                if nv < d[v]:
                    d[v] = nv
                    pred_edge[s][v] = ei
                    pred_node[s][v] = u
                    heapq.heappush(pq, (nv, v))

    def node_path_edges(s: int, t: int) -> list[int]:
        out = []
        cur = t
        while cur != s and cur != -1:
            out.append(pred_edge[s][cur])
            cur = pred_node[s][cur]
        return list(reversed(out))

    zones: list[SimZone] = []
    for z in layout["zones"]:
        if not z.get("simulated", True):
            continue
        conns = [c for c in (z.get("connectors") or []) if c in idx]
        if not conns or len(z.get("polygon") or []) < 3:
            continue
        poly_m = [to_m(p) for p in z["polygon"]]
        area = polygon_area(poly_m)
        cap = z.get("capacityOverride")
        if cap is None:
            cap = round(area * float(z.get("planningDensity", 1.0)))
        zones.append(
            SimZone(
                id=z["id"],
                name=z.get("name", z["id"]),
                category=z.get("category", "attraction"),
                area_m2=area,
                capacity=max(1, int(cap)),
                area_confidence=z.get("areaConfidence", "rough"),
                centroid=polygon_centroid(poly_m),
                connectors=conns,
                paid=bool(z.get("paidVenue", False)),
                raw=z,
            )
        )
    exits = [i for i, z in enumerate(zones) if z.category == "entrance"]
    if not exits:
        raise ValueError("Layout has no simulated entrance zone; agents cannot arrive or leave.")

    Z, X = len(zones), len(exits)
    D = Z + X
    E = len(edges)
    dist = np.zeros((Z, D))
    routes: dict[tuple[int, int], tuple[float, float, list[int]]] = {}

    def best_route(i: int, j: int):
        zi, zj = zones[i], zones[j]
        best = None
        for ci in zi.connectors:
            a_in = math.dist(zi.centroid, pos[idx[ci]]) * 0.5
            for cj in zj.connectors:
                a_out = math.dist(zj.centroid, pos[idx[cj]]) * 0.5
                dd = nd[idx[ci], idx[cj]]
                if not np.isfinite(dd):
                    continue
                total = a_in + dd + a_out
                if best is None or total < best[0]:
                    best = (total, a_in, idx[ci], idx[cj])
        if best is None:
            # Disconnected: fall back to straight-line distance, no edges.
            return (math.dist(zi.centroid, zj.centroid) * 1.4, 0.0, [])
        total, a_in, s, t = best
        return (total, a_in, node_path_edges(s, t))

    for i in range(Z):
        for jj in range(D):
            j = jj if jj < Z else exits[jj - Z]
            if i == j and jj < Z:
                routes[(i, jj)] = (0.0, 0.0, [])
                continue
            r = best_route(i, j) if i != j else (0.0, 0.0, [])
            routes[(i, jj)] = r
            dist[i, jj] = r[0]

    metres_per_min = walk_speed * 60.0
    travel = np.maximum(1, np.ceil(dist / metres_per_min)).astype(np.int64)
    kmax = int(travel.max())
    step_edges = [np.zeros((Z * D, E), dtype=np.float32) for _ in range(kmax)]
    for (i, jj), (total, a_in, eids) in routes.items():
        T = int(travel[i, jj])
        if total <= 0 or not eids:
            continue
        # cumulative edge spans along the route
        spans = []
        s = a_in
        for ei in eids:
            spans.append((s, s + edges[ei][3], ei))
            s += edges[ei][3]
        row = i * D + jj
        for k in range(T):
            at = (k + 0.5) / T * total
            for s0, s1, ei in spans:
                if s0 <= at < s1:
                    step_edges[k][row, ei] = 1.0
                    break
    return Venue(
        zones=zones,
        exits=exits,
        node_ids=node_ids,
        edges=edges,
        dist=dist,
        travel=travel,
        step_edges=step_edges,
        walk_speed=walk_speed,
    )
