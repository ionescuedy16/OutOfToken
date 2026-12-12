from collections import defaultdict
from dataclasses import dataclass
from itertools import combinations
from math import ceil

import numpy as np

from backend.models.simulation import ScheduleScore, ScheduledPerformance

WEIGHTS = (4.0, 2.5, 2.0, 0.6, 0.2)
SEARCH_LIMIT = 40_000
SET_ATTENDANCE_FACTOR = 0.85


class InfeasibleSchedule(Exception):
    pass


@dataclass(frozen=True)
class Placement:
    id: str
    day: int
    stage: str
    start: int
    end: int
    block_start: int
    block_end: int
    mask: int


class Scheduler:
    def __init__(self, plan, graph, forecast, artists, cohort):
        self.plan = plan
        self.graph = graph
        self.requirements = {item.id: item for item in plan.performances}
        self.stages = {zone.id: zone for zone in graph.zones if zone.kind == "stage"}
        self.names = {item.id: item.name for item in forecast.affinity.artists}
        self.hours = defaultdict(list)
        for item in sorted(plan.operating_hours, key=lambda w: (w.day, w.start_minute)):
            self.hours[item.day].append(item)
        self.stage_hours = defaultdict(lambda: defaultdict(list))
        for window in plan.stage_hours:
            if window.stage_id not in self.stages:
                raise ValueError("Stage operating windows must reference existing stage IDs")
            self.stage_hours[window.stage_id][window.day].append(window)
        self.fixed = {item.performance_id: self.make(item) for item in plan.fixed}
        self._check_valid(self.fixed.values())
        self.domains = {}
        total = 0
        for item in plan.performances:
            if set(item.allowed_stage_ids) - self.stages.keys():
                raise ValueError("An allowed performance stage does not exist")
            if item.id in self.fixed:
                continue
            domain = self._domain(item)
            total += len(domain)
            if total > 150_000:
                raise ValueError("Schedule grid yields too many candidates. Increase grid minutes or narrow availability.")
            self.domains[item.id] = domain

        self._setup_objective(forecast, artists, cohort)

    def make(self, item):
        return self._make(self.requirements[item.performance_id], item.day, item.stage_id, item.start_minute)

    def _make(self, requirement, day, stage, start):
        zone = self.stages.get(stage)
        if zone is None or zone.modeled_capacity <= 0 or (
            requirement.allowed_stage_ids and stage not in requirement.allowed_stage_ids
        ):
            raise InfeasibleSchedule(f"{requirement.id} has an unavailable stage: {stage}")
        end = start + requirement.duration_minutes
        first = start - requirement.setup_minutes
        last = end + requirement.transition_minutes
        if not any(w.start_minute <= first and last <= w.end_minute for w in self.hours[day]):
            raise InfeasibleSchedule(f"{requirement.id} falls outside operating hours with setup and transition")
        if stage in self.stage_hours and not any(
            w.start_minute <= first and last <= w.end_minute for w in self.stage_hours[stage].get(day, ())
        ):
            raise InfeasibleSchedule(f"{requirement.id} falls outside {stage} operating hours")
        if requirement.availability and not any(
            w.day == day and w.start_minute <= first and end <= w.end_minute for w in requirement.availability
        ):
            raise InfeasibleSchedule(f"{requirement.id} falls outside artist availability")
        return Placement(
            requirement.id, day, stage, start, end, first, last,
            ((1 << (last - first)) - 1) << first,
        )

    def _domain(self, requirement):
        choices = {}
        allowed = requirement.allowed_stage_ids or list(self.stages)
        open_stages = [stage for stage in allowed if self.stages[stage].modeled_capacity > 0]
        artist = self.names.get(requirement.artist_id, requirement.artist_id)
        if not open_stages:
            raise InfeasibleSchedule(f"{artist} has no eligible stage with a capacity above zero.")
        for day in sorted(self.hours):
            availability = [w for w in requirement.availability if w.day == day]
            if requirement.availability and not availability:
                continue
            for window in self.hours[day]:
                for available in availability or [window]:
                    for stage in open_stages:
                        windows = self.stage_hours[stage].get(day, ()) if stage in self.stage_hours else [window]
                        for stage_window in windows:
                            first = max(window.start_minute, available.start_minute, stage_window.start_minute)
                            first += requirement.setup_minutes
                            last = min(
                                window.end_minute - requirement.transition_minutes,
                                stage_window.end_minute - requirement.transition_minutes,
                                available.end_minute,
                            ) - requirement.duration_minutes
                            if last < first:
                                continue
                            grid = self.plan.grid_minutes
                            aligned = range(ceil(first / grid) * grid, last + 1, grid)
                            suggested = {
                                fixed.block_end + requirement.setup_minutes for fixed in self.fixed.values()
                                if fixed.stage == stage and fixed.day == day
                            }
                            for start in {first, last, *aligned, *suggested}:
                                if first <= start <= last:
                                    choices[(day, stage, start)] = self._make(requirement, day, stage, start)
        if not choices:
            minutes = requirement.duration_minutes + requirement.setup_minutes + requirement.transition_minutes
            raise InfeasibleSchedule(
                f"No time window fits {artist}. The set needs {minutes} minutes including setup and changeover. "
                "Check festival and stage hours and artist availability."
            )
        stage_priority = {stage: index for index, stage in enumerate(self.stages)}
        return sorted(choices.values(), key=lambda p: (p.day, p.start, stage_priority[p.stage]))

    def _transfer(self, first, second):
        i, j = (self.graph.index[item.stage] for item in (first, second))
        return float(self.graph.distance[i, j] / 72)

    def _fits(self, place, placements, masks):
        if masks.get((place.day, place.stage), 0) & place.mask:
            return False
        if not self.plan.allow_repeat_artists:
            return True
        artist = self.requirements[place.id].artist_id
        for other in placements:
            if other.day != place.day or self.requirements[other.id].artist_id != artist:
                continue
            first, second = sorted((place, other), key=lambda p: p.start)
            if first.end + ceil(self._transfer(first, second)) > second.block_start:
                return False
        return True

    def _check_valid(self, slots):
        masks, seen = {}, []
        for place in slots:
            if not self._fits(place, seen, masks):
                raise InfeasibleSchedule(f"Conflicting stage blocks or artist transfers at {place.id}")
            seen.append(place)
            key = (place.day, place.stage)
            masks[key] = masks.get(key, 0) | place.mask

    def original(self):
        if self.plan.original is not None:
            placements = {item.performance_id: self.make(item) for item in self.plan.original}
            if any(placements[id] != fixed for id, fixed in self.fixed.items()):
                raise InfeasibleSchedule("The original schedule must honor the fixed placements")
            self._check_valid(placements.values())
            return placements
        found = dict(self.fixed)
        masks = defaultdict(int)
        for place in found.values():
            masks[place.day, place.stage] |= place.mask
        checked = 0

        def place_next(todo):
            nonlocal checked
            if not todo:
                return True
            options = []
            for id in todo:
                available = [slot for slot in self.domains[id] if self._fits(slot, found.values(), masks)]
                if not available:
                    return False
                options.append((id, available))
            id, choices = min(options, key=lambda option: len(option[1]))
            remaining = [other for other in todo if other != id]
            for place in choices:
                checked += 1
                if checked > SEARCH_LIMIT:
                    raise InfeasibleSchedule("Scheduling search reached its deterministic limit")
                key = (place.day, place.stage)
                found[id] = place
                masks[key] |= place.mask
                if place_next(remaining):
                    return True
                masks[key] ^= place.mask
                del found[id]
            return False

        if not place_next(list(self.domains)):
            raise InfeasibleSchedule("The placement grid has no schedule that honors every constraint")
        return found

    def _setup_objective(self, forecast, artists, cohort):
        self.scale = max(1.0, float(cohort.weight.sum()))
        self.artist_index = {artist: i for i, artist in enumerate(artists)}
        preference_weight = cohort.weight[:, None] * cohort.preference
        audience = preference_weight * SET_ATTENDANCE_FACTOR
        self.expectations = audience.sum(axis=0)
        self.daily_fraction = cohort.daily @ cohort.weight / self.scale
        self.access = {}
        for day in range(1, self.plan.day_count + 1):
            eligible = cohort.daily[day - 1]
            weighted = audience[eligible]
            deltas = np.zeros((1441, len(artists)))
            np.add.at(deltas, cohort.arrivals[day - 1, eligible], weighted)
            np.add.at(deltas, cohort.departures[day - 1, eligible], -weighted)
            exposure = np.maximum(0, np.cumsum(deltas, axis=0)[:-1])
            self.access[day] = np.vstack([np.zeros((1, len(artists))), np.cumsum(exposure, axis=0)])
        self.coverlap = {}
        idx = {item.id: index for index, item in enumerate(forecast.affinity.artists)}
        for left, right in combinations(artists, 2):
            i, j = self.artist_index[left], self.artist_index[right]
            expected = float(np.minimum(preference_weight[:, i], preference_weight[:, j]).sum()) / self.scale
            evidence = forecast.affinity.matrix[idx[left]][idx[right]]
            self.coverlap[left, right] = expected * (0.65 + 0.7 * (evidence.score or 0) * evidence.confidence)

    def _single_terms(self, place):
        artist = self.artist_index[self.requirements[place.id].artist_id]
        total = self.expectations[artist]
        access = self.access[place.day]
        demand = (access[place.end, artist] - access[place.start, artist]) / (place.end - place.start)
        capacity = self.stages[place.stage].modeled_capacity
        pressure = max(0.0, demand - capacity) / self.scale
        fill = min(demand, capacity * 0.75) / self.scale
        window = next(w for w in self.hours[place.day] if w.start_minute <= place.block_start and place.block_end <= w.end_minute)
        offset = place.start - window.start_minute
        early = max(0.0, 1 - offset / 55)
        late = max(0.0, 1 - (window.end_minute - place.end) / 40)
        poor_access = max(0.0, total - min(demand, capacity)) / self.scale
        inconvenience = (0.75 * early + 0.25 * late) * max(0.04, fill)
        return poor_access, pressure, inconvenience

    def _pair_terms(self, left, right):
        if left.day != right.day:
            return 0.0, 0.0
        ids = tuple(sorted(self.requirements[item.id].artist_id for item in (left, right)))
        overlap_weight = self.coverlap.get(ids, 0) * self.daily_fraction[left.day - 1]
        first, second = sorted((left, right), key=lambda p: (p.start, p.id))
        overlap = max(0, min(first.end, second.end) - second.start)
        gap = max(0, second.start - first.end)
        clash = overlap_weight * overlap / min(first.end - first.start, second.end - second.start)
        if overlap or gap >= 65 or first.stage == second.stage:
            return clash, 0.0
        walking = self._transfer(first, second)
        pressure = overlap_weight * (walking / 18 + max(0, walking - gap) / 8) * (1 - gap / 65)
        return clash, pressure

    def score(self, placements):
        slots = list(placements.values())
        single = [self._single_terms(place) for place in slots]
        pairs = [self._pair_terms(a, b) for a, b in combinations(slots, 2)]
        values = (
            sum(item[0] for item in pairs), sum(item[0] for item in single), sum(item[1] for item in single),
            sum(item[1] for item in pairs), sum(item[2] for item in single),
        )
        return ScheduleScore(
            objective_cost=sum(a * b for a, b in zip(values, WEIGHTS)), affinity_conflict=values[0],
            unmet_preferred_access=values[1], modeled_capacity_pressure=values[2], walking_pressure=values[3],
            scheduling_inconvenience=values[4],
        )

    def optimize(self, original):
        best = dict(original)
        # Keep a time-spaced neighborhood per stage/day. Feasibility uses the full domain.
        samples = {}
        for id, domain in self.domains.items():
            buckets = defaultdict(list)
            for place in domain:
                buckets[place.day, place.stage].append(place)
            samples[id] = [
                place for group in buckets.values()
                for place in list(dict.fromkeys([*group[::max(1, ceil(len(group) / 48))], group[-1]]))
            ]
        for _ in range(5):
            moved = False
            for id, candidates in samples.items():
                previous = best.pop(id)
                others = list(best.values())
                masks = defaultdict(int)
                for other in others:
                    masks[other.day, other.stage] |= other.mask

                def cost(slot):
                    unmet, capacity, inconvenience = self._single_terms(slot)
                    clash, walk = 0.0, 0.0
                    for other in others:
                        c, w = self._pair_terms(slot, other)
                        clash += c
                        walk += w
                    return sum(a * b for a, b in zip((clash, unmet, capacity, walk, inconvenience), WEIGHTS))

                chosen, chosen_cost = previous, cost(previous)
                for slot in candidates:
                    if not self._fits(slot, others, masks):
                        continue
                    value = cost(slot)
                    if value < chosen_cost - 1e-10:
                        chosen, chosen_cost = slot, value
                best[id] = chosen
                moved |= chosen != previous
            if not moved and not self._swap(best, samples):
                break
        self._check_valid(best.values())
        return best

    def _swap(self, best, movable):
        starting_cost = self.score(best).objective_cost
        best_cost = starting_cost
        replacement = None
        for left, right in combinations(movable, 2):
            a, b = best[left], best[right]
            try:
                x = self._make(self.requirements[left], b.day, b.stage, b.start)
                y = self._make(self.requirements[right], a.day, a.stage, a.start)
                trial = {**best, left: x, right: y}
                self._check_valid(trial.values())
            except InfeasibleSchedule:
                continue
            score = self.score(trial).objective_cost
            if score < best_cost - 1e-10:
                best_cost = score
                replacement = (left, x, right, y)
        if replacement is None:
            return False
        left, x, right, y = replacement
        best[left], best[right] = x, y
        return True

    def output(self, placements):
        results = []
        for place in sorted(placements.values(), key=lambda p: (p.day, p.start, p.stage, p.id)):
            perf = self.requirements[place.id]
            results.append(ScheduledPerformance(
                performance_id=place.id, artist_id=perf.artist_id, artist_name=self.names[perf.artist_id],
                stage_id=place.stage, day=place.day, start_minute=place.start, end_minute=place.end,
                setup_minutes=perf.setup_minutes, transition_minutes=perf.transition_minutes, fixed=place.id in self.fixed,
            ))
        return results
