from dataclasses import dataclass
from itertools import combinations

import numpy as np

from backend.models.contracts import DataStatus
from backend.models.forecast import (
    ArtistContribution, AttendanceDemographics, ForecastCase, ForecastComparison, LineupDelta,
    LineupForecast, ModelDiagnostics, Recommendation, SegmentDelta, SegmentForecast, Sensitivity,
)
from backend.services.affinity import bounded, build_affinity
from backend.services.audience import AGE_GROUPS, GEOGRAPHIES, MUSIC, allocate_owners, build_audience
from backend.services.forecast_evidence import artist_reach, distributions, historical_signal


@dataclass
class Projection:
    case: ForecastCase
    baseline_probability: np.ndarray
    baseline: np.ndarray
    increment: np.ndarray
    new_sales: np.ndarray
    attendance: np.ndarray


class DemandModel:
    def __init__(self, request, artists, events, sold, inventory):
        self.market = request.market
        self.settings = request.settings
        self.sold = sold
        self.inventory = inventory
        self.remaining = inventory - sold
        self.ids = tuple(artist.id for artist in artists)
        self.index = {artist_id: index for index, artist_id in enumerate(self.ids)}
        self.network, self.groups, geo, preferences = build_affinity(
            artists, events, request.fan_preferences, self.market.forecast_date, self.market.country,
        )
        self.reach = [artist_reach(artist, self.market, self.settings, geo[artist.id]) for artist in artists]
        self.audience = build_audience(self.market, self.settings, artists, preferences)
        self.age_affinity = [self.age_weights(artist) for artist in artists]
        self.artist_interest = (np.column_stack([self.segment_interest(index, item.reach_strength)
                                                 for index, item in enumerate(self.reach)])
                                if self.reach else self.audience.preferences.copy())
        self.group_overlap = [self.overlap_coefficient(group) for group in self.groups]
        self.days_until_start = (self.market.starts_on - self.market.forecast_date).days
        self.event_days = (self.market.ends_on - self.market.starts_on).days + 1
        self.horizon = min(1.0, self.days_until_start / 90)
        self.duration = 1 + 0.03 * min(self.event_days - 1, 4)
        self.history = historical_signal(events, self.market, inventory)
        self.opportunity = self.audience.accessibility * self.horizon * self.duration

        committed = self.interest(request.committed_artist_ids)
        attractiveness = (
            (0.12 + self.audience.baseline_interest) * (0.35 + self.audience.accessibility) * (1 + committed)
        )
        self.owners = allocate_owners(self.audience.population, sold, attractiveness)
        self.available = self.audience.population - self.owners
        self.draws = self.sampling_inputs()

    def age_weights(self, artist):
        if self.settings.reach_model != "adaptive":
            return np.ones(len(self.audience.ids))
        cohorts = distributions(artist, "age_demographic_share", self.market.forecast_date)
        relevant = [bins for (_, group, country, _, _), bins in cohorts.items()
                    if group == "streaming_listeners" and country == self.market.country
                    and all(item.status in {DataStatus.VERIFIED, DataStatus.USER_PROVIDED, DataStatus.DEMO}
                            for item in bins.values())]
        if not relevant:
            return np.ones(len(self.audience.ids))
        bins = max(relevant, key=lambda group: (max(item.timestamp for item in group.values()), len(group)))
        base = np.average(self.audience.age, weights=self.audience.population, axis=0)
        observed = np.array([bins[band].value / 100 if band in bins else 0. for band in AGE_GROUPS])
        missing = np.array([band not in bins for band in AGE_GROUPS])
        if missing.any():
            observed += base * missing * (1 - observed.sum()) / base[missing].sum()
        if not np.isclose(observed.sum(), 1):
            return np.ones(len(self.audience.ids))
        return self.audience.age @ (observed / base)

    def segment_interest(self, index, reach):
        weights = self.age_affinity[index]
        if reach in {0., 1.} or np.allclose(weights, 1):
            return self.audience.preferences[:, index] * reach
        # Reallocate reach across segments while preserving the audience count and segment capacities.
        lower, upper = 0., 1 / weights.min()
        population = self.audience.population
        for _ in range(40):
            middle = (lower + upper) / 2
            if np.average(np.minimum(1, weights * middle), weights=population) < reach:
                lower = middle
            else:
                upper = middle
        return self.audience.preferences[:, index] * np.minimum(1, weights * upper)

    def overlap_coefficient(self, group):
        pairs = [self.network.matrix[i][j] for i, j in combinations(group, 2)]
        if not pairs:
            return 0.0
        return self.settings.overlap_strength * sum(cell.score * cell.confidence for cell in pairs) / len(pairs)

    def interest(self, artist_ids, *, independent=False, scenario_artist_id=None, reach_bound=None):
        selected = {self.index[artist_id] for artist_id in artist_ids}
        artist_interest = self.artist_interest
        if reach_bound and self.settings.reach_model == "adaptive":
            artist_interest = artist_interest.copy()
            for index in selected:
                if scenario_artist_id is not None and self.ids[index] != scenario_artist_id:
                    continue
                bound = getattr(self.reach[index], reach_bound)
                if bound is not None:
                    artist_interest[:, index] = self.segment_interest(index, bound)
        if independent or self.settings.interest_model == "independent":
            return 1 - np.prod(1 - artist_interest[:, sorted(selected)], axis=1)
        remaining = np.ones(len(self.audience.ids))
        for group, overlap in zip(self.groups, self.group_overlap):
            members = [index for index in group if index in selected]
            if not members:
                continue
            p = artist_interest[:, members]
            union = (1 - overlap) * (1 - np.prod(1 - p, axis=1)) + overlap * np.max(p, axis=1)
            remaining *= 1 - union
        return np.clip(1 - remaining, 0, 1)

    def predict(self, interest, multiplier=1.0, *, baseline_multiplier=None):
        baseline_multiplier = multiplier if baseline_multiplier is None else baseline_multiplier
        baseline_conversion = np.clip(
            self.settings.baseline_conversion * baseline_multiplier * self.opportunity * self.history.baseline_factor, 0, 1,
        )
        artist_conversion = np.clip(self.settings.artist_conversion * multiplier * self.opportunity, 0, 1)
        probability = self.audience.baseline_interest * baseline_conversion
        return probability, (1 - probability) * interest * artist_conversion

    def project(self, interest, multiplier=1.0, *, baseline_multiplier=None):
        p_baseline, p_increment = self.predict(interest, multiplier, baseline_multiplier=baseline_multiplier)
        baseline = self.available * p_baseline
        increment = self.available * p_increment
        demand = float(baseline.sum() + increment.sum())
        future_sales = min(float(self.remaining), demand)
        scale = future_sales / demand if demand else 0.0
        new_sales = (baseline + increment) * scale
        attendance = (self.owners + new_sales) * self.settings.show_up_rate
        case = ForecastCase(
            baseline_future_demand=float(baseline.sum()), additional_lineup_demand=float(increment.sum()),
            future_demand=demand, total_ticket_demand=self.sold + demand, future_ticket_sales=future_sales,
            estimated_total_ticket_sales=self.sold + future_sales, unmet_demand=demand - future_sales,
            estimated_attendees=float(attendance.sum()),
        )
        return Projection(case, p_baseline, baseline, increment, new_sales, attendance)

    def sampling_inputs(self):
        if not self.settings.samples:
            return None
        rng = np.random.Generator(np.random.PCG64(self.settings.seed))
        spread = self.settings.scenario_spread
        count = self.settings.samples
        if spread == 0:
            return np.ones((count, 1)), np.full(count, self.settings.show_up_rate)
        multiplier = rng.triangular(1 - spread, 1, 1 + spread, count)
        showup = self.settings.show_up_rate * rng.triangular(1 - spread * 0.2, 1, 1 + spread * 0.2, count)
        return multiplier[:, None], np.clip(showup, 0, 1)

    def sensitivity(self, interest):
        if self.draws is None:
            return None
        multipliers, showup = self.draws
        baseline, increment = self.predict(interest, multipliers)
        demand = ((baseline + increment) * self.available).sum(axis=1)
        sales = self.sold + np.minimum(self.remaining, demand)
        sp = np.quantile(sales, [0.1, 0.5, 0.9])
        ap = np.quantile(sales * showup, [0.1, 0.5, 0.9])
        return Sensitivity(
            seed=self.settings.seed, samples=self.settings.samples,
            sales_p10=sp[0], sales_p50=sp[1], sales_p90=sp[2],
            attendance_p10=ap[0], attendance_p50=ap[1], attendance_p90=ap[2],
        )

    def segments(self, artist_ids, interest, estimate):
        audience = self.audience
        rows = []
        for i, segment in enumerate(audience.ids):
            population = int(audience.population[i])
            owners = int(self.owners[i])
            rows.append(SegmentForecast(
                id=segment, geography=audience.geography[i], population=population,
                age_distribution=dict(zip(AGE_GROUPS, audience.age[i])),
                geographic_accessibility=audience.accessibility[i],
                music_preferences=dict(zip(MUSIC, audience.music[i])),
                artist_preferences={artist_id: audience.preferences[i, self.index[artist_id]] for artist_id in artist_ids},
                artist_interest={artist_id: self.artist_interest[i, self.index[artist_id]] for artist_id in artist_ids},
                baseline_festival_interest=audience.baseline_interest[i],
                existing_ticket_owners=owners,
                existing_ticket_ownership_probability=owners / population if population else 0.0,
                lineup_interest=interest[i], baseline_future_purchase_probability=estimate.baseline_probability[i],
                ticket_purchase_probability=bounded((owners + estimate.new_sales[i]) / population) if population else 0.0,
                baseline_future_demand=estimate.baseline[i], incremental_demand=estimate.increment[i],
                future_ticket_sales=estimate.new_sales[i], estimated_attendees=estimate.attendance[i],
            ))
        return rows

    def recommendations(self, lineup, forecast, candidates):
        options = []
        for artist_id in sorted(set(candidates) - set(lineup)):
            others = [self.network.matrix[self.index[artist_id]][self.index[other]] for other in lineup]
            known = [cell.score for cell in others if cell.score is not None]
            addition = self.project(self.interest([*lineup, artist_id])).case
            options.append(Recommendation(
                artist_id=artist_id, demand_gain=max(0.0, addition.future_demand - forecast.future_demand),
                sales_gain=max(0.0, addition.estimated_total_ticket_sales - forecast.estimated_total_ticket_sales),
                mean_known_affinity=sum(known) / len(known) if known else None,
                affinity_confidence=sum(cell.confidence for cell in others) / len(others) if others else 0.0,
            ))
        return sorted(options, key=lambda row: (
            -row.demand_gain, row.mean_known_affinity if row.mean_known_affinity is not None else 1.0,
        ))[:5]

    def forecast(self, lineup, candidates, scenario_artist_id=None):
        ids = sorted(lineup.artist_ids)
        interest = self.interest(ids)
        base = self.project(interest)
        age_counts = dict(zip(AGE_GROUPS, self.audience.age.T @ base.attendance))
        geo_counts = {
            region: float(sum(count for geography, count in zip(self.audience.geography, base.attendance) if geography == region))
            for region in GEOGRAPHIES
        }
        baseline_independent = self.project(self.interest(ids, independent=True)).case
        contributions = []
        for artist_id in ids:
            without = self.project(self.interest([other for other in ids if other != artist_id])).case
            contributions.append(ArtistContribution(
                artist_id=artist_id, demand_lost_without_artist=max(0.0, base.case.future_demand - without.future_demand),
                sales_lost_without_artist=max(0.0, base.case.estimated_total_ticket_sales - without.estimated_total_ticket_sales),
            ))
        baseline_multiplier = 1.0 if scenario_artist_id else None
        return LineupForecast(
            name=lineup.name, artist_ids=ids,
            low=self.project(self.interest(ids, scenario_artist_id=scenario_artist_id, reach_bound="reach_low"),
                             1 - self.settings.scenario_spread, baseline_multiplier=baseline_multiplier).case, base=base.case,
            high=self.project(self.interest(ids, scenario_artist_id=scenario_artist_id, reach_bound="reach_high"),
                              1 + self.settings.scenario_spread, baseline_multiplier=baseline_multiplier).case,
            demographics=AttendanceDemographics(age_counts=age_counts, geographic_counts=geo_counts),
            segments=self.segments(ids, interest, base),
            contributions=contributions, recommendations=self.recommendations(ids, base.case, candidates),
            demand_reduction_from_overlap=max(0.0, baseline_independent.additional_lineup_demand - base.case.additional_lineup_demand),
            sensitivity=self.sensitivity(interest),
        )


def compare(reference, compared):
    changes = [
        SegmentDelta(segment_id=a.id, incremental_demand_delta=b.incremental_demand - a.incremental_demand)
        for a, b in zip(reference.segments, compared.segments)
    ]
    baseline, candidate = reference.base, compared.base
    return LineupDelta(
        reference=reference.name, compared=compared.name,
        added=sorted(set(compared.artist_ids) - set(reference.artist_ids)),
        removed=sorted(set(reference.artist_ids) - set(compared.artist_ids)),
        baseline_demand_delta=candidate.baseline_future_demand - baseline.baseline_future_demand,
        lineup_demand_delta=candidate.additional_lineup_demand - baseline.additional_lineup_demand,
        overlap_reduction_delta=compared.demand_reduction_from_overlap - reference.demand_reduction_from_overlap,
        total_sales_delta=candidate.estimated_total_ticket_sales - baseline.estimated_total_ticket_sales,
        unconstrained_demand_delta=candidate.total_ticket_demand - baseline.total_ticket_demand,
        unmet_demand_delta=candidate.unmet_demand - baseline.unmet_demand,
        attendance_delta=candidate.estimated_attendees - baseline.estimated_attendees,
        largest_segment_deltas=sorted(changes, key=lambda row: -abs(row.incremental_demand_delta))[:3],
    )


def compare_lineups(festival, request, profiles, events, *, scenario_artist_id=None):
    sold = int(festival.tickets_sold.value)
    inventory = int(festival.ticket_inventory.value)
    if request.market.population < sold:
        raise ValueError("Audience population must be at least the number of tickets already sold")
    artists = sorted(profiles, key=lambda profile: profile.id)
    model = DemandModel(request, artists, sorted(events, key=lambda event: event.id), sold, inventory)
    candidates = {artist for lineup in request.lineups for artist in lineup.artist_ids} | set(request.candidate_artist_ids)
    scenarios = [model.forecast(lineup, candidates, scenario_artist_id) for lineup in request.lineups]
    pairs = [model.network.matrix[i][j] for i, j in combinations(range(len(artists)), 2)]
    demo = festival.configuration_status == DataStatus.DEMO or any(
        item.profile_status == DataStatus.DEMO or any(obs.status == DataStatus.DEMO for obs in item.metrics.values())
        for item in artists
    )
    return ForecastComparison(
        festival_id=festival.id, market=model.market, settings=model.settings, already_sold=sold,
        maximum_inventory=inventory, affinity=model.network, local_reach=model.reach,
        scenarios=scenarios, comparisons=[compare(scenarios[0], scenario) for scenario in scenarios[1:]],
        diagnostics=ModelDiagnostics(
            status=DataStatus.DEMO if demo else DataStatus.ESTIMATED, resolved_artist_profiles=len(artists),
            artists_with_local_reach_fraction=(
                sum(item.estimated_local_listeners is not None for item in model.reach) / len(artists) if artists else 0
            ),
            mean_pair_feature_completeness=sum(item.data_completeness for item in pairs) / len(pairs) if pairs else None,
            mean_pair_confidence=sum(item.confidence for item in pairs) / len(pairs) if pairs else None,
            days_until_start=model.days_until_start, event_days=model.event_days, sales_horizon_factor=model.horizon,
            duration_factor=model.duration, historical_signal=model.history,
            notes=[
                "The market is a synthetic weighted audience. Affinity is a similarity score.",
                "Adaptive reach uses national counts, compatible shares, or an explicit market-share scenario with city evidence where available. "
                "Chart ranks, search indices and festival attendance are context.",
                "The scenarios and sampled percentiles are sensitivity outputs without calibrated coverage.",
                "Comparable forecast-cutoff labels are unavailable. No fitted accuracy is reported.",
            ],
        ),
    )
