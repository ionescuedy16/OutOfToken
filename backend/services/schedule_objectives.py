"""Objective evaluation shared by all organizer schedule searches."""

from collections import defaultdict
from functools import lru_cache
from math import ceil, log

import numpy as np


class ScheduleObjectives:
    def __init__(self, scheduler, cohort, genres):
        self.scheduler = scheduler
        self.genres = {
            pid: {tag.casefold().strip() for tag in genres.get(req.artist_id, []) if tag.strip()}
            for pid, req in scheduler.requirements.items()
        }
        self.vocabulary = set().union(*self.genres.values())
        self.curves = {day: np.maximum(0, np.diff(curve, axis=0)) for day, curve in scheduler.access.items()}
        count = min(64, len(cohort.weight))
        cumulative = np.cumsum(cohort.weight)
        self.rows = np.minimum(len(cumulative) - 1, np.searchsorted(
            cumulative, (np.arange(count) + 0.5) * cumulative[-1] / count,
        ))
        self.cohort = cohort
        self.potential = sum(
            cohort.preference[self.rows, scheduler.artist_index[req.artist_id]].sum()
            for req in scheduler.requirements.values()
        ) if cumulative[-1] > 0 else 0.0
        self.slot = lru_cache(maxsize=8192)(self._slot)
        self.walk = {
            (a, b): ceil(float(scheduler.graph.distance[scheduler.graph.index[a], scheduler.graph.index[b]]) / 72)
            for a in scheduler.stages for b in scheduler.stages
        }

    def _slot(self, place):
        sched = self.scheduler
        artist = sched.artist_index[sched.requirements[place.id].artist_id]
        daily_curve = self.curves[place.day][:, artist]
        curve = daily_curve[place.start:place.end]
        cap = sched.stages[place.stage].modeled_capacity
        eligible = self.cohort.daily[place.day - 1, self.rows] & (
            self.cohort.arrivals[place.day - 1, self.rows] <= place.start
        ) & (self.cohort.departures[place.day - 1, self.rows] >= place.end)
        peak = float(curve.max())
        return (float(curve.mean()), peak, float(np.maximum(curve - cap, 0).sum()),
                self.cohort.preference[self.rows, artist] * eligible * min(1.0, cap / peak if peak else 1.0))

    def evaluate(self, placements, multiplier=1.0):
        by_day = defaultdict(list)
        stages_used = set()
        peaks = {stage: 0.0 for stage in self.scheduler.stages}
        excess = capacity_minutes = exposure = 0.0
        exposure_count = 0
        for place in sorted(placements.values(), key=lambda p: (p.day, p.start, p.id)):
            avg, peak, pressure, utility = self.slot(place)
            capacity = self.scheduler.stages[place.stage].modeled_capacity
            if multiplier != 1.0:
                curve = self.curve_for(place)[place.start:place.end] * multiplier
                pressure = float(np.maximum(curve - capacity, 0).sum())
            excess += pressure
            capacity_minutes += capacity * (place.end - place.start)
            peaks[place.stage] = max(peaks[place.stage], peak * multiplier)
            stages_used.add(place.stage)
            idx = self.scheduler.artist_index[self.scheduler.requirements[place.id].artist_id]
            potential = self.scheduler.expectations[idx]
            if potential > 0:
                exposure += min(avg, capacity) / potential
                exposure_count += 1
            by_day[place.day].append((place, utility))

        attainable = entropy = opportunity_minutes = known_minutes = active_minutes = 0.0
        for shows in by_day.values():
            paths = []
            for j, (show, utility) in enumerate(shows):
                best_previous = np.zeros_like(utility)
                for i, (earlier, _) in enumerate(shows[:j]):
                    if earlier.end + self.walk[earlier.stage, show.stage] + 10 <= show.start:
                        np.maximum(best_previous, paths[i], out=best_previous)
                paths.append(best_previous + utility)
            attainable += float(np.maximum.reduce(paths).sum())

            points = sorted({minute for show, _ in shows for minute in (show.start, show.end)})
            for start, end in zip(points, points[1:]):
                active = [show for show, _ in shows if show.start <= start < show.end]
                tags = [self.genres[show.id] for show in active if self.genres[show.id]]
                length = end - start
                active_minutes += length * len(active)
                known_minutes += length * len(tags)
                if not tags:
                    continue
                counts = defaultdict(float)
                for genre_set in tags:
                    for tag in genre_set:
                        counts[tag] += 1 / len(genre_set)
                mixture_entropy = -sum((mass / len(tags)) * log(mass / len(tags)) for mass in counts.values())
                within_act_entropy = sum(log(len(genre_set)) for genre_set in tags) / len(tags)
                entropy += length * max(0.0, mixture_entropy - within_act_entropy)
                opportunity_minutes += length

        peak_ratio = max((peak / self.scheduler.stages[stage].modeled_capacity
                          for stage, peak in peaks.items() if self.scheduler.stages[stage].modeled_capacity), default=0.0)
        crowd_safety = 1 / (1 + max(0.0, peak_ratio - 0.85) * 3.0 + 0.35 * peak_ratio + excess / max(1, capacity_minutes))
        expected_stages = max(1, min(len(placements), len(peaks)))
        stage_spread = len(stages_used) / expected_stages
        distribution = 0.60 * crowd_safety + 0.40 * stage_spread if self.potential else None
        diversity = entropy / (opportunity_minutes * log(len(self.vocabulary))) if (
            opportunity_minutes and len(self.vocabulary) > 1
        ) else (0.0 if opportunity_minutes else None)
        return {
            "audience_satisfaction": min(1.0, attainable / self.potential) if self.potential else None,
            "audience_distribution": distribution,
            "artist_exposure": exposure / exposure_count if exposure_count else None,
            "genre_diversity": diversity,
            "diagnostics": {
                "peak_stage_utilization": peak_ratio,
                "modeled_capacity_pressure": excess,
                "stage_demand_peaks": peaks,
                "stages_used": len(stages_used),
                "total_stages": len(peaks),
                "genre_coverage": known_minutes / active_minutes if active_minutes else 0.0,
                "exposure_coverage": exposure_count / len(placements) if placements else 0.0,
            },
        }

    def curve_for(self, place):
        artist = self.scheduler.requirements[place.id].artist_id
        return self.curves[place.day][:, self.scheduler.artist_index[artist]]

    def stress_utility(self, placements, seed, trials=256):
        if not self.potential:
            return None
        rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
        pid_order = sorted(self.scheduler.requirements)
        durations = rng.integers(-5, 6, (len(pid_order), trials, 1))
        travel_factors = rng.uniform(0.8, 1.3, (trials, 1))
        arrival_shifts = rng.integers(-15, 16, (self.scheduler.plan.day_count, trials, 1))
        by_day = defaultdict(list)
        for position, pid in enumerate(pid_order):
            show = placements[pid]
            by_day[show.day].append((show, durations[position]))
        utility_sum = np.zeros(trials)
        cohort = self.cohort
        for day, shows in by_day.items():
            shows.sort(key=lambda pair: pair[0].start)
            available = cohort.daily[day - 1, self.rows]
            arrivals = cohort.arrivals[day - 1, self.rows] + arrival_shifts[day - 1]
            departures = cohort.departures[day - 1, self.rows] + arrival_shifts[day - 1]
            paths, ends = [], []
            for j, (show, shift) in enumerate(shows):
                end = np.maximum(show.start + 1, show.end + shift)
                ends.append(end)
                idx = self.scheduler.artist_index[self.scheduler.requirements[show.id].artist_id]
                attendance = available & (arrivals <= show.start) & (departures >= end)
                peak = self.slot(show)[1]
                cap = self.scheduler.stages[show.stage].modeled_capacity
                margin = min(1.0, cap / peak if peak else 1.0)
                reward = cohort.preference[self.rows, idx] * attendance * margin
                best = np.zeros_like(reward)
                for i, (earlier, _) in enumerate(shows[:j]):
                    can_walk = ends[i] + np.ceil(self.walk[earlier.stage, show.stage] * travel_factors) + 10 <= show.start
                    np.maximum(best, np.where(can_walk, paths[i], 0), out=best)
                paths.append(best + reward)
            utility_sum += np.maximum.reduce(paths).sum(axis=1)
        draws = np.minimum(1.0, utility_sum / self.potential)
        return {
            "median": float(np.median(draws)), "scenario_90_interval": np.quantile(draws, [0.05, 0.95]).tolist(),
            "assumptions": {"duration_offset_minutes": [-5, 5], "travel_factors": [0.8, 1.3],
                            "onsite_window_shift_minutes": [-15, 15]},
        }
