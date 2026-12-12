from dataclasses import dataclass

import numpy as np

from backend.models.simulation import Walkway, Zone

ENTRANCE = "amenity:entrance"


@dataclass
class FestivalGraph:
    zones: list[Zone]
    paths: list[Walkway]
    index: dict[str, int]
    distance: np.ndarray
    next_hop: np.ndarray
    edge_length: np.ndarray


def build_graph(festival, stage_distances):
    stages = [
        Zone(id=stage.id, name=stage.name, kind="stage", x=stage.map_x.value, y=stage.map_y.value,
             modeled_capacity=stage.capacity.value)
        for stage in festival.stages
    ]
    if len(stages) > 16:
        raise ValueError("The simulation supports up to 16 stage zones")
    amenities = [
        Zone(id=ENTRANCE, name="Entrance", kind="entrance", x=0.48, y=0.96, modeled_capacity=9000),
        Zone(id="amenity:food", name="Food", kind="food", x=0.10, y=0.46, modeled_capacity=8500),
        Zone(id="amenity:rest", name="Rest", kind="rest", x=0.89, y=0.41, modeled_capacity=7500),
        Zone(id="amenity:toilets", name="Toilets", kind="toilets", x=0.72, y=0.90, modeled_capacity=4500),
    ]
    zones = stages + amenities
    index = {zone.id: i for i, zone in enumerate(zones)}
    if len(index) != len(zones):
        raise ValueError("Stage IDs must be distinct from amenity IDs")
    stage_ids = {zone.id for zone in stages}
    overrides = {}
    for item in stage_distances:
        pair = {item.from_stage_id, item.to_stage_id}
        if not pair <= stage_ids:
            raise ValueError("Stage distances must reference existing stage IDs")
        overrides[frozenset(pair)] = item.meters
    length = np.full((len(zones), len(zones)), np.inf)
    next_hop = np.full(length.shape, -1, dtype=int)
    paths = []

    def add_edge(a, b):
        i, j = index[a.id], index[b.id]
        if np.isfinite(length[i, j]):
            return
        distance = overrides.get(frozenset((a.id, b.id)), 18 + 520 * np.hypot(a.x - b.x, a.y - b.y))
        length[i, j] = length[j, i] = distance
        next_hop[i, j], next_hop[j, i] = j, i
        paths.append(Walkway(start_zone=a.id, end_zone=b.id, meters=float(distance)))

    for i, stage in enumerate(stages):
        for other in stages[:i]:
            add_edge(stage, other)
    for i, amenity in enumerate(amenities):
        add_edge(amenity, amenities[(i + 1) % len(amenities)])
        nearby = sorted(stages, key=lambda stage: ((stage.x - amenity.x)**2 + (stage.y - amenity.y)**2, stage.id))
        for stage in nearby[:2]:
            add_edge(amenity, stage)
    np.fill_diagonal(length, 0)
    np.fill_diagonal(next_hop, np.arange(len(zones)))
    distance = length.copy()
    for k in range(len(zones)):
        through = distance[:, k, None] + distance[None, k, :]
        better = through < distance
        distance = np.where(better, through, distance)
        next_hop = np.where(better, next_hop[:, k, None], next_hop)
    return FestivalGraph(zones, paths, index, distance, next_hop, length)
