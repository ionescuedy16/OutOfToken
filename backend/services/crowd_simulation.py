from dataclasses import dataclass
from datetime import timedelta
from math import ceil

import numpy as np

from backend.models.simulation import CrowdFrame, CrowdMetrics, CrowdPoint, DailyCrowd
from backend.services.festival_graph import ENTRANCE


@dataclass
class CrowdCohort:
    weight: np.ndarray
    music: np.ndarray
    preference: np.ndarray
    preferred: np.ndarray
    speed: np.ndarray
    rest: np.ndarray
    food: np.ndarray
    phase: np.ndarray
    daily: np.ndarray
    arrivals: np.ndarray
    departures: np.ndarray
    track: np.ndarray


def operating_bounds(plan, day):
    windows = [window for window in plan.operating_hours if window.day == day]
    return min(w.start_minute for w in windows), max(w.end_minute for w in windows)


def cohort_for(lineup, artist_ids, plan, settings):
    rng = np.random.Generator(np.random.PCG64(settings.seed))
    segments = lineup.segments
    attendance = np.array([row.estimated_attendees for row in segments])
    represented = attendance > 0
    if not represented.any():
        represented = np.array([row.population > 0 for row in segments])
    segment_counts = represented.astype(int)
    shares = attendance if attendance.sum() else np.array([row.population for row in segments])
    allocations = (settings.agent_count - segment_counts.sum()) * shares / shares.sum()
    whole = allocations.astype(int)
    difference = settings.agent_count - int(segment_counts.sum() + whole.sum())
    order = np.argsort(-(allocations - whole), kind="stable")
    segment_counts += whole
    segment_counts[order[:difference]] += 1
    index = np.repeat(np.arange(len(segments)), segment_counts)
    n = len(index)
    weights = attendance[index] / segment_counts[index]
    music = np.array([list(row.music_preferences.values()) for row in segments])[index]
    profiles = np.array([[row.artist_preferences.get(id, 0) for id in artist_ids] for row in segments])[index]
    preferences = np.clip(profiles + rng.normal(0, 0.14, size=profiles.shape), 0.0, 1.0)
    preferred = preferences >= 0.48
    speed = rng.uniform(48, 96, size=n)
    rest = rng.beta(2.2, 2.8, size=n)
    food = rng.uniform(0.7, 1.25, size=n)
    phase = rng.uniform(0, 2 * np.pi, size=n)
    daily = rng.random((plan.day_count, n)) < settings.revisit_probability
    daily[rng.integers(0, plan.day_count, size=n), np.arange(n)] = True
    arrivals = np.empty((plan.day_count, n), dtype=int)
    departures = np.empty_like(arrivals)
    for i in range(plan.day_count):
        start, end = operating_bounds(plan, i + 1)
        span = end - start
        late = rng.random(n) < 0.24
        early_offset = rng.beta(2, 5, size=n) * min(170, span * 0.58)
        late_offset = (0.32 + 0.59 * rng.beta(2.2, 1.8, size=n)) * span
        arrivals[i] = start + np.floor(np.where(late, late_offset, early_offset)).astype(int)
        short_visit = rng.random(n) < 0.22
        stay = np.ceil((0.20 + 0.36 * rng.beta(2, 3, size=n)) * span).astype(int)
        near_close = end - np.floor(rng.beta(1.7, 4, size=n) * min(90, span * 0.36)).astype(int)
        departures[i] = np.minimum(end, np.where(short_visit, arrivals[i] + stay, np.maximum(arrivals[i] + 1, near_close)))
    if settings.tracked_agents:
        track = np.sort(rng.choice(n, min(n, settings.tracked_agents), replace=False))
    else:
        track = np.array([], dtype=int)
    return CrowdCohort(weights, music, preferences, preferred, speed, rest, food, phase, daily, arrivals, departures, track)


class CrowdSimulation:
    def __init__(self, graph, plan, settings, cohort, artist_ids, start_date):
        self.graph = graph
        self.plan = plan
        self.settings = settings
        self.cohort = cohort
        self.artist_index = {id: i for i, id in enumerate(artist_ids)}
        self.start_date = start_date
        self.entrance = graph.index[ENTRANCE]
        self.stage_indices = [i for i, zone in enumerate(graph.zones) if zone.kind == "stage"]
        self.capacity = np.array([zone.modeled_capacity for zone in graph.zones])
        self.xy = np.array([(zone.x, zone.y) for zone in graph.zones])
        dwell = {"stage": 10, "entrance": 0, "food": 17, "rest": 24, "toilets": 6}
        self.dwell = np.array([dwell[zone.kind] for zone in graph.zones])
        self.weight = cohort.weight
        self.ids = [zone.id for zone in self.graph.zones]
        self.n = len(cohort.weight)

    def simulate(self, performances):
        self.peak = np.zeros(len(self.graph.zones))
        self.stage_minutes = np.zeros_like(self.peak)
        self.stage_occupied = np.zeros_like(self.peak)
        self.stage_excess = 0.0
        self.on_site_minutes = 0.0
        self.walking = 0.0
        self.preferred_visits = 0.0
        self.daily, self.frames = [], []
        potential = sum(self.weight[self.cohort.preferred[:, self.artist_index[slot.artist_id]]].sum() for slot in performances)
        for day in range(1, self.plan.day_count + 1):
            self._day(day, [item for item in performances if item.day == day])
        accepted = self.preferred_visits / potential if potential else 0.0
        comfort = 1 - min(1.0, self.stage_excess / max(1.0, self.on_site_minutes))
        attendee_days = sum(day.attendance for day in self.daily)
        walking_penalty = min(0.25, self.walking / max(1.0, attendee_days * 90) * 0.25)
        satisfaction = np.clip(0.75 * accepted + 0.25 * comfort - walking_penalty, 0, 1)
        stages = {self.ids[i]: float(self.peak[i]) for i in self.stage_indices}
        utilization = {
            self.ids[i]: float(self.stage_occupied[i] / (self.stage_minutes[i] * self.capacity[i]))
            if self.stage_minutes[i] and self.capacity[i] else None
            for i in self.stage_indices
        }
        total = float(self.weight.sum())
        return CrowdMetrics(
            daily=self.daily, peak_simultaneous_attendance=max(day.peak_simultaneous_attendance for day in self.daily),
            preferred_performances_attended=self.preferred_visits,
            audience_satisfaction=float(satisfaction) if total else 0.0,
            mean_walking_minutes=self.walking / total if total else 0.0,
            total_walking_person_minutes=self.walking, stage_peak_population=stages, stage_utilization=utilization,
            stage_capacity_pressure_person_minutes=self.stage_excess,
        ), self.frames

    def _day(self, day, performances):
        open_at, close_at = operating_bounds(self.plan, day)
        eligible = self.cohort.daily[day - 1] & (self.weight > 0)
        arrival, departure = self.cohort.arrivals[day - 1], self.cohort.departures[day - 1]
        entered = np.zeros(self.n, dtype=bool)
        exited = entered.copy()
        zone = np.full(self.n, self.entrance)
        destination = zone.copy()
        moving_to = np.full(self.n, -1)
        remaining = np.zeros(self.n)
        dwell_until = np.full(self.n, open_at)
        visited = np.zeros((len(performances), self.n))
        elapsed_peak = 0.0
        drain = ceil(2 * self.graph.distance.max() / self.cohort.speed.min())
        drain += self.settings.step_minutes * (len(self.ids) + 2)
        boundaries = {point for slot in performances for point in (slot.start_minute, slot.end_minute)}
        sampling = sorted({
            *range(open_at, close_at + drain + 1, self.settings.step_minutes), open_at, close_at, *boundaries,
        })
        last = open_at
        next_frame = open_at
        for tick, minute in enumerate(sampling):
            in_motion = moving_to >= 0
            progressed = np.minimum(remaining[in_motion], (minute - last) * self.cohort.speed[in_motion])
            self.walking += float(np.dot(progressed / self.cohort.speed[in_motion], self.weight[in_motion]))
            remaining[in_motion] -= progressed
            newly_arrived = in_motion & (remaining <= 1e-8)
            zone[newly_arrived] = moving_to[newly_arrived]
            moving_to[newly_arrived] = -1
            at_destination = newly_arrived & (zone == destination)
            dwell_until[at_destination] = minute + self.dwell[zone[at_destination]]
            last = minute

            entered |= eligible & (minute >= arrival)
            leaving = entered & ~exited & (minute >= departure)
            exited |= leaving & (zone == self.entrance) & (moving_to < 0)
            present = entered & ~exited
            stationary = present & (moving_to < 0)
            populations = np.bincount(zone[stationary], weights=self.weight[stationary], minlength=len(self.ids))
            active, upcoming = self._performances_at(performances, minute)
            candidates = stationary & ~leaving & (zone == destination) & (minute >= dwell_until)
            candidates &= (np.arange(self.n) + tick) % 3 == 0
            self._choose(candidates, zone, destination, populations, active, upcoming, performances, minute, open_at)
            destination[leaving] = self.entrance
            route = stationary & (destination != zone)
            next_node = self.graph.next_hop[zone[route], destination[route]]
            moving_to[route] = next_node
            remaining[route] = self.graph.edge_length[zone[route], next_node]

            stationary = present & (moving_to < 0)
            populations = np.bincount(zone[stationary], weights=self.weight[stationary], minlength=len(self.ids))
            excess = np.maximum(0, populations - self.capacity)
            on_paths = float(self.weight[present & (moving_to >= 0)].sum())
            onsite = float(self.weight[present].sum())
            elapsed_peak = max(elapsed_peak, onsite)
            self.peak = np.maximum(self.peak, populations)
            dt = sampling[tick + 1] - minute if tick + 1 < len(sampling) else 0
            for stage, slot in active.items():
                self.stage_minutes[stage] += dt
                self.stage_occupied[stage] += populations[stage] * dt
                visited[slot, stationary & (zone == stage)] += dt
            self.stage_excess += sum(excess[i] for i in self.stage_indices) * dt
            self.on_site_minutes += onsite * dt

            finished = minute >= close_at and bool(np.all(exited[eligible]))
            if minute >= next_frame or minute == close_at or minute in boundaries or finished:
                self.frames.append(self._frame(
                    day, minute, present, eligible & ~entered, exited, populations, on_paths, onsite,
                    zone, destination, moving_to, remaining, excess, active, performances,
                ))
                if minute >= next_frame:
                    next_frame += self.settings.frame_minutes
            if finished:
                break
        if not np.all(exited[eligible]):
            raise RuntimeError("The simulation drain window was too short for the configured path graph")
        for index, slot in enumerate(performances):
            threshold = min(10, (slot.end_minute - slot.start_minute) / 3)
            visitors = (visited[index] >= threshold) & self.cohort.preferred[:, self.artist_index[slot.artist_id]]
            self.preferred_visits += float(self.weight[visitors].sum())
        self.daily.append(DailyCrowd(
            day=day, date=(self.start_date + timedelta(days=day - 1)).isoformat(),
            attendance=float(self.weight[eligible].sum()), peak_simultaneous_attendance=elapsed_peak,
        ))

    def _performances_at(self, performances, minute):
        active, upcoming = {}, {}
        for index, slot in enumerate(performances):
            stage = self.graph.index[slot.stage_id]
            if slot.start_minute <= minute < slot.end_minute:
                active[stage] = index
            if 0 < slot.start_minute - minute <= 22:
                if stage not in upcoming or slot.start_minute < performances[upcoming[stage]].start_minute:
                    upcoming[stage] = index
        return active, upcoming

    def _choose(self, candidates, zone, destination, populations, active, upcoming, performances, minute, opened):
        rows = np.flatnonzero(candidates)
        if not len(rows):
            return
        current = zone[rows]
        preference = self.cohort.preference[rows]
        drift = (minute - opened) / 125
        utility = np.full((len(rows), len(self.ids)), -0.5)
        for j, node in enumerate(self.graph.zones):
            if node.kind == "stage" and j in active:
                artist = self.artist_index[performances[active[j]].artist_id]
                utility[:, j] = 0.15 + 1.48 * preference[:, artist]
            elif node.kind == "stage" and j in upcoming:
                slot = performances[upcoming[j]]
                artist = self.artist_index[slot.artist_id]
                utility[:, j] = 0.02 + 1.14 * preference[:, artist] - 0.013 * (slot.start_minute - minute)
            elif node.kind == "food":
                utility[:, j] = self.cohort.food[rows] * (0.25 + 0.15 * np.sin(drift * 2 + self.cohort.phase[rows]))
            elif node.kind == "rest":
                utility[:, j] = 0.12 + self.cohort.rest[rows] * min(0.64, 0.28 + drift * 0.12)
            elif node.kind == "toilets":
                utility[:, j] = 0.12 + 0.43 * np.maximum(0, np.cos(drift * 6 + self.cohort.phase[rows])) ** 8
        travel = self.graph.distance[current] / self.cohort.speed[rows, None]
        utilization = populations / np.maximum(1, self.capacity)
        utility -= travel / 16 + 0.55 * np.clip(utilization - 0.75, 0, 1.15)
        utility[np.arange(len(rows)), current] += 0.20
        destination[rows] = np.argmax(utility, axis=1)

    def _frame(
        self, day, minute, present, waiting, exited, populations, on_paths, onsite, zone, destination,
        moving, remaining, excess, active, performances,
    ):
        points = []
        for i in self.cohort.track[present[self.cohort.track]]:
            origin = zone[i]
            x, y = self.xy[origin]
            if moving[i] >= 0:
                target = moving[i]
                length = self.graph.edge_length[origin, target]
                progress = np.clip(1 - remaining[i] / length, 0, 1)
                x, y = self.xy[origin] + progress * (self.xy[target] - self.xy[origin])
            points.append(CrowdPoint(
                id=int(i), x=float(x), y=float(y), destination=self.ids[destination[i]], moving=bool(moving[i] >= 0),
            ))
        return CrowdFrame(
            day=day, minute=minute, zone_population={key: float(value) for key, value in zip(self.ids, populations)},
            on_paths=on_paths, waiting_to_arrive=float(self.weight[waiting].sum()), departed=float(self.weight[exited].sum()),
            onsite=onsite, active_performances={self.ids[j]: performances[k].performance_id for j, k in active.items()},
            stage_capacity_excess={self.ids[j]: float(excess[j]) for j in self.stage_indices}, points=points,
        )
