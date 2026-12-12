"""Candidate generation and evaluation for organizer scheduling."""

from collections import defaultdict
from dataclasses import dataclass
from itertools import product
from math import ceil, prod
from time import perf_counter

from backend.services.demand_uncertainty import simulate_demand
from backend.services.schedule_objectives import ScheduleObjectives
from backend.services.schedule_validation import include_budget_validation, include_simulated_capacity, preferred_demand_peaks, validate_schedule

OBJECTIVES = ("audience_satisfaction", "audience_distribution", "artist_exposure", "genre_diversity")


@dataclass(frozen=True)
class ObjectivePriorities:
    audience_satisfaction: float = 0.30
    audience_distribution: float = 0.25
    artist_exposure: float = 0.15
    genre_diversity: float = 0.15
    operational_feasibility: float = 0.15
    financial_performance: float = 0.0

    def normalized(self, has_financial_data=False):
        keys = OBJECTIVES + (("financial_performance",) if has_financial_data else ())
        raw = {key: getattr(self, key) for key in keys}
        total = sum(raw.values())
        return {key: value / total if total else 1 / len(keys) for key, value in raw.items()}


NAMED_PROFILES = {
    "balanced": ObjectivePriorities(),
    "max_satisfaction": ObjectivePriorities(0.65, 0.15, 0.10, 0.10),
    "balanced_crowd": ObjectivePriorities(0.20, 0.60, 0.10, 0.10),
    "max_diversity": ObjectivePriorities(0.20, 0.15, 0.25, 0.40),
}


def dominates(left, right):
    pairs = [(left[key], right[key]) for key in OBJECTIVES if left[key] is not None and right[key] is not None]
    return all(a >= b - 1e-9 for a, b in pairs) and any(a > b + 1e-9 for a, b in pairs)


class MultiObjectiveOptimizer:
    def __init__(self, scheduler, *, cohort, artist_genres=None, artist_costs=None, budget_limit=None,
                 seed=42, observer=None):
        self.scheduler = scheduler
        self.evaluator = ScheduleObjectives(scheduler, cohort, artist_genres or {})
        self.costs = artist_costs or {}
        self.budget_limit = budget_limit
        self.seed = seed
        self.observer = observer
        self.cohort = cohort
        self.artists = [item.artist_id for item in scheduler.requirements.values()]
        self.total_cost = sum(self.costs[artist] for artist in self.artists) if set(self.artists) <= self.costs.keys() else None

    def evaluate_objectives(self, placements, demand_multiplier=1.0):
        result = self.evaluator.evaluate(placements, demand_multiplier)
        result["financial_performance"] = (
            float(self.total_cost <= self.budget_limit)
            if self.total_cost is not None and self.budget_limit is not None else None
        )
        return result

    @staticmethod
    def weighted_utility(objectives, weights):
        available = {key: weight for key, weight in weights.items() if objectives.get(key) is not None}
        total = sum(available.values())
        return sum(objectives[key] * weight for key, weight in available.items()) / total if total else 0.0

    def _rank(self, placements, weights):
        scores = self.evaluate_objectives(placements)
        diagnostics = scores["diagnostics"]
        return (-diagnostics["modeled_capacity_pressure"], self.weighted_utility(scores, weights))

    def _local(self, original, weights, convergence):
        best = dict(original)
        best_rank = self._rank(best, weights)
        convergence.append({"pressure": -best_rank[0], "utility": best_rank[1]})
        for _ in range(3):
            moved = False
            for pid, domain in self.scheduler.domains.items():
                buckets = defaultdict(list)
                for slot in domain:
                    buckets[slot.day, slot.stage].append(slot)
                others = [slot for key, slot in best.items() if key != pid]
                masks = defaultdict(int)
                for slot in others:
                    masks[slot.day, slot.stage] |= slot.mask
                for bucket in buckets.values():
                    for slot in (*bucket[::max(1, ceil(len(bucket) / 8))], bucket[-1]):
                        if not self.scheduler._fits(slot, others, masks):
                            continue
                        trial = {**best, pid: slot}
                        rank = self._rank(trial, weights)
                        if rank > best_rank:
                            best, best_rank, moved = trial, rank, True
            convergence.append({"pressure": -best_rank[0], "utility": best_rank[1]})
            if not moved:
                break
        return best

    def _exact(self, original, weights):
        domains = self.scheduler.domains
        if prod(map(len, domains.values())) > 2400:
            return None, 0
        best, best_rank, visited = original, self._rank(original, weights), 0
        for combination in product(*domains.values()):
            slots = list(self.scheduler.fixed.values())
            masks = defaultdict(int)
            for slot in slots:
                masks[slot.day, slot.stage] |= slot.mask
            for slot in combination:
                if not self.scheduler._fits(slot, slots, masks):
                    break
                masks[slot.day, slot.stage] |= slot.mask
                slots.append(slot)
            else:
                visited += 1
                trial = {slot.id: slot for slot in slots}
                rank = self._rank(trial, weights)
                if rank > best_rank:
                    best, best_rank = trial, rank
        return best, visited

    def _details(self, placements):
        scheduler = self.scheduler
        schedule = scheduler.output(placements)
        objectives = self.evaluate_objectives(placements)
        peaks = preferred_demand_peaks(scheduler.graph, schedule, self.cohort, scheduler.artist_index)
        validation = validate_schedule(scheduler.plan, scheduler.graph, schedule,
                                       capacity_peaks=peaks,
                                       objective_metrics={key: objectives[key] for key in OBJECTIVES})
        occupancy = self.observer(schedule) if self.observer else None
        if occupancy:
            include_simulated_capacity(validation, scheduler.graph, occupancy["peaks"])
        include_budget_validation(validation, self.artists, self.costs, self.budget_limit)
        objectives["operational_feasibility"] = int(validation["is_feasible"])
        scenarios = {}
        for label, multiplier in (("conservative", 0.8), ("expected", 1.0), ("high_demand", 1.25)):
            variant = self.evaluate_objectives(placements, multiplier)
            scenarios[label] = {
                "demand_multiplier": multiplier,
                "audience_distribution": variant["audience_distribution"],
                "peak_stage_utilization": variant["diagnostics"]["peak_stage_utilization"],
                "modeled_capacity_pressure": variant["diagnostics"]["modeled_capacity_pressure"],
            }
        profiles = []
        explanations = []
        for slot in schedule:
            place = placements[slot.performance_id]
            stage = scheduler.stages[slot.stage_id]
            avg, peak, _, _ = self.evaluator.slot(place)
            profiles.append((stage.id, slot.artist_id, place.start, place.end, self.evaluator.curve_for(place)))
            conflicts = [other.artist_name for other in schedule if other.day == slot.day
                         and other.performance_id != slot.performance_id
                         and max(other.start_minute, slot.start_minute) < min(other.end_minute, slot.end_minute)]
            explanations.append({
                **slot.model_dump(), "stage_name": stage.name, "stage_capacity": stage.modeled_capacity,
                "expected_demand": avg, "peak_demand": peak,
                "expected_utilization_pct": 100 * avg / stage.modeled_capacity,
                "genres": sorted(self.evaluator.genres[slot.performance_id]),
                "concurrent_artists": conflicts,
                "explanation": f"Modeled demand averages {avg:,.0f} and peaks at {peak:,.0f} people for a "
                               f"{stage.modeled_capacity:,.0f}-person stage. "
                               f"{'Concurrent acts: ' + ', '.join(conflicts) + '.' if conflicts else 'The set has no concurrent acts.'}"
                               + (" This placement is fixed." if slot.fixed else ""),
            })
        monte_carlo = simulate_demand(profiles, {key: z.modeled_capacity for key, z in scheduler.stages.items()},
                                      self.artists, seed=self.seed) if self.evaluator.potential else None
        if monte_carlo:
            monte_carlo["attendee_utility"] = self.evaluator.stress_utility(placements, self.seed)
        return {
            "objectives": objectives,
            "validation": validation,
            "schedule": [slot.model_dump() for slot in schedule],
            "explanations": explanations,
            "occupancy": occupancy,
            "monte_carlo": monte_carlo,
            "sensitivity": {
                "scenarios": scenarios,
                "robustness": "SENSITIVE" if scenarios["high_demand"]["peak_stage_utilization"] > 1 else "STABLE",
                "caveat": "These scenarios scale synthetic preferred demand. The peak is the highest stage-to-capacity ratio.",
            },
        }

    def generate_pareto_front(self, original, custom_priorities=None):
        has_financial = bool(self.costs)
        weights = (custom_priorities or NAMED_PROFILES["balanced"]).normalized(has_financial_data=has_financial)
        baseline = self._details(original)
        cache = {}

        def signature(placements):
            return tuple(sorted((pid, p.day, p.stage, p.start) for pid, p in placements.items()))

        cache[signature(original)] = baseline
        candidates = []

        def collect(profile, make, solver, convergence=None):
            started = perf_counter()
            places = make()
            elapsed = (perf_counter() - started) * 1000
            key = signature(places)
            if key not in cache:
                cache[key] = self._details(places)
            result = cache[key]
            candidates.append({
                **result, "profile": profile, "solver": solver, "solver_runtime_ms": elapsed,
                "convergence": convergence or [],
                "weights": weights, "weighted_score": self.weighted_utility(result["objectives"], weights),
                "changes": [
                    {"performance_id": pid, "before": [previous.day, previous.stage, previous.start],
                     "after": [places[pid].day, places[pid].stage, places[pid].start]}
                    for pid, previous in original.items() if places[pid] != previous
                ],
            })

        collect("baseline", lambda: original, "baseline")
        collect("legacy", lambda: self.scheduler.optimize(original), "legacy_coordinate_search")
        local_profiles = {"custom": weights, **{
            name: NAMED_PROFILES[name].normalized(has_financial_data=has_financial)
            for name in ("max_satisfaction", "balanced_crowd", "max_diversity")
        }}
        for profile, priorities in local_profiles.items():
            convergence = []
            collect(profile, lambda: self._local(original, priorities, convergence),
                    "capacity_first_local_search", convergence)
        exact_started = perf_counter()
        exact, visited = self._exact(original, weights)
        if exact is not None:
            milliseconds = (perf_counter() - exact_started) * 1000
            collect("grid_exact", lambda: exact, "bounded_grid_enumeration")
            candidates[-1]["solver_runtime_ms"] = milliseconds
        feasible = [item for item in candidates if item["validation"]["is_feasible"]]
        for item in candidates:
            item["is_pareto_optimal"] = item["validation"]["is_feasible"] and not any(
                dominates(other["objectives"], item["objectives"]) for other in feasible
            )
        recommended = max(feasible, key=lambda item: (item["weighted_score"],
                          -(item["monte_carlo"] or {}).get("any_stage_exceedance_probability", 1.0))) if feasible else None
        # Order feasible & recommended solutions first; if all are infeasible, order by lowest capacity pressure
        # so the UI never defaults to an unoptimized baseline with massive stage-2 overflow.
        candidates.sort(key=lambda item: (
            0 if (recommended and item["profile"] == recommended["profile"]) else 1,
            0 if item["validation"]["is_feasible"] else 1,
            item["objectives"]["diagnostics"]["modeled_capacity_pressure"],
            1 if item["profile"] == "baseline" else 0,
            -item["weighted_score"],
        ))
        return {
            "baseline": baseline,
            "pareto_front": candidates,
            "recommended_profile": recommended["profile"] if recommended else None,
            "grid_schedules_scored": visited,
            "methodology_sources": [
                "Cohen, Huang & Beck (2017), preference-based concert scheduling",
                "Wilson score interval for simulated exceedance frequency",
            ],
        }
