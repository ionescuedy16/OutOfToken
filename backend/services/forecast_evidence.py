import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC

from backend.models.contracts import ArtistEvidence, DataStatus
from backend.models.forecast import ArtistReach, HistorySignal
from backend.providers.artists import normalize

RELIABILITY = {
    DataStatus.VERIFIED: 1.0,
    DataStatus.USER_PROVIDED: 0.8,
    DataStatus.ESTIMATED: 0.45,
    DataStatus.DEMO: 0.55,
}
POPULATIONS = "streaming_listeners|social_followers|ticket_buyers"
AGE_BANDS = ("under18", "18-24", "25-34", "35-44", "45+")


@dataclass(frozen=True)
class NationalReach:
    value: float
    status: DataStatus
    evidence: tuple[ArtistEvidence, ...]
    basis: str
    explanation: str

    @property
    def rank(self):
        weight = 0.9 if self.basis == "matched_share" else 1.0
        return weight * min(RELIABILITY[item.status] for item in self.evidence), evidence_date(self.evidence[0])

    @property
    def sources(self):
        return [item.source for index, item in enumerate(self.evidence)
                if all(item.source != prior.source for prior in self.evidence[:index])]


def observations(artist, metric, unit, as_of, *, allow_world_unpaired=False):
    checks = {"consistent", "provider_reported"} if allow_world_unpaired else {"consistent"}
    for item in artist.metrics.values():
        if (
            isinstance(item, ArtistEvidence) and item.metric == metric and item.unit == unit
            and item.status in RELIABILITY and item.value is not None and 0 <= item.value <= 10**15
            and (item.provider_measurement is None or item.provider_measurement.check in checks)
            and evidence_date(item) <= as_of
        ):
            yield item


def distributions(artist, dimension, as_of):
    records = defaultdict(dict)
    conflicts = set()
    for item in observations(artist, dimension, "percent", as_of):
        if item.value > 100:
            continue
        scope = item.geographic_scope.strip()
        if dimension == "geographic_audience_share":
            match = re.fullmatch(rf"({POPULATIONS}):([A-Z]{{2}})", scope)
            if not match and item.status == DataStatus.DEMO:
                demo_bin = re.fullmatch(r"([A-Z]{2}) streaming listeners \(fictional platform\)", scope)
                if demo_bin:
                    group, bucket, region = "streaming_listeners", demo_bin[1], ""
                else:
                    continue
            elif match:
                group, bucket, region = match[1], match[2], ""
            else:
                continue
        else:
            match = re.fullmatch(rf"({POPULATIONS}):([A-Z]{{2}}|WORLD):([^:]+)", scope)
            if not match or match[3] not in AGE_BANDS:
                continue
            group, region, bucket = match[1], match[2], match[3]
        # Explicit observation dates let repeated reports form separate cohorts.
        key = (normalize(item.source.platform), group, region, item.period, item.observed_on.isoformat() if item.observed_on else "")
        previous = records[key].get(bucket)
        if previous is not None and previous.value != item.value:
            conflicts.add(key)
        elif previous is None or RELIABILITY[item.status] > RELIABILITY[previous.status]:
            records[key][bucket] = item
    return {
        key: bins for key, bins in records.items()
        if key not in conflicts and sum(item.value for item in bins.values()) <= 100 + 1e-8
    }


def comparison_distribution(left, right):
    matches = []
    for key in sorted(left.keys() & right.keys()):
        a, b = left[key], right[key]
        common = sorted(a.keys() & b.keys())
        if not common:
            continue
        sa = [a[bucket].value / 100 for bucket in common]
        sb = [b[bucket].value / 100 for bucket in common]
        mass_a, mass_b = sum(sa), sum(sb)
        if min(mass_a, mass_b) <= 0:
            continue
        sa.append(max(0.0, 1 - mass_a))
        sb.append(max(0.0, 1 - mass_b))
        similarity = 1 - 0.5 * sum(abs(x - y) for x, y in zip(sa, sb))
        strength = min(RELIABILITY[records[bucket].status] for records in (a, b) for bucket in common)
        coverage = min(mass_a, mass_b)
        matches.append((max(0.0, min(1.0, similarity)), strength * coverage))
    return max(matches, key=lambda match: match[1], default=None)


def artist_reach(artist, market, settings, geo):
    direct = [item for item in observations(artist, "local_listener_reach", "listeners", market.forecast_date)
              if item.geographic_scope.strip() == f"streaming_listeners:{market.country}" and usable_listener_date(item, market)]
    snapshots = [item for item in observations(artist, "platform_listeners", "listeners", market.forecast_date,
                                               allow_world_unpaired=True)
                 if item.geographic_scope == "streaming_listeners:WORLD" and usable_listener_date(item, market)]
    world_conflicts = conflicting_snapshots(snapshots)
    direct_conflicts = conflicting_snapshots(direct)
    totals = {snapshot_key(item): item.value for item in snapshots if snapshot_key(item) not in world_conflicts}
    subset_conflicts = {snapshot_key(item) for item in direct if item.value > totals.get(snapshot_key(item), math.inf)}
    excluded = world_conflicts | subset_conflicts
    snapshots = [item for item in snapshots if snapshot_key(item) not in excluded]
    estimates = [NationalReach(item.value, item.status, (item,), "national",
                               "Source explicitly reports national streaming listeners.")
                 for item in direct if snapshot_key(item) not in direct_conflicts | subset_conflicts]
    for item in observations(artist, "platform_listeners", "listeners", market.forecast_date):
        if snapshot_key(item) in excluded:
            continue
        scope = item.geographic_scope.strip()
        if scope != "streaming_listeners:WORLD" and not (
            item.status == DataStatus.DEMO and scope == "Worldwide (fictional platform)"
        ):
            continue
        key = (normalize(item.source.platform), "streaming_listeners", "", item.period,
               item.observed_on.isoformat() if item.observed_on else "")
        share = geo.get(key, {}).get(market.country)
        if share is None or (share.status == DataStatus.DEMO) != (item.status == DataStatus.DEMO):
            continue
        if item.status != DataStatus.DEMO and (
            evidence_date(item) != evidence_date(share)
            or not item.period or "not stated" in item.period.casefold()
            or item.source.url != share.source.url
            or item.source.url is None and item.source != share.source
            or not usable_listener_date(item, market) or not usable_listener_date(share, market)
        ):
            continue
        weakest = min((item.status, share.status), key=RELIABILITY.__getitem__)
        derived_status = DataStatus.DEMO if weakest == DataStatus.DEMO else DataStatus.ESTIMATED
        estimates.append(NationalReach(item.value * share.value / 100, derived_status, (item, share), "matched_share",
                                       "Worldwide listeners multiplied by a matching national share from the same platform and period."))
    best = max(estimates, key=lambda row: row.rank, default=None)
    base = settings.missing_reach_strength
    if settings.reach_model == "adaptive":
        return evidence_based_reach(artist, market, settings, best, snapshots, excluded)
    if best is None:
        if settings.reach_model == "legacy":
            from backend.services.adaptive_reach import adaptive_reach
            reach, level, coverage, adjustments = adaptive_reach(artist, market, settings)
        else:
            reach, level, coverage, adjustments = base, "prior", 0.0, []
        adjusted = level != "prior"
        return ArtistReach(
            artist_id=artist.id, estimated_local_listeners=None, reach_strength=reach,
            source_status=DataStatus.ESTIMATED if adjusted else DataStatus.UNAVAILABLE,
            explanation=(f"National streaming reach is unavailable. Adaptive reach {reach:.1%} adjusts the "
                         f"{base:.0%} prior with artist evidence ({level.replace('_', ' ')}, {coverage:.0%} forecast "
                         "coverage). No national listener count is inferred." if adjusted else
                         f"National streaming reach is unavailable. The forecast uses the uncertain "
                         f"reach-strength prior ({base:.0%}) for {market.country}."),
            base_reach_strength=base, evidence_level=level, forecast_coverage=coverage, adjustments=adjustments,
        )
    return ArtistReach(
        artist_id=artist.id, estimated_local_listeners=best.value,
        reach_strength=best.value / (best.value + max(1.0, 0.3 * market.population)),
        source_status=best.status, sources=best.sources, explanation=best.explanation,
        base_reach_strength=base, evidence_level="measured_local", forecast_coverage=1.0,
    )


def evidence_based_reach(artist, market, settings, national, snapshots, excluded):
    population, base = market.population, settings.missing_reach_strength

    def reach(value):
        return min(1.0, value / population)

    if national is not None:
        return ArtistReach(
            artist_id=artist.id, estimated_local_listeners=national.value, modeled_market_audience=national.value,
            reach_strength=reach(national.value), source_status=national.status, sources=national.sources,
            explanation=national.explanation, base_reach_strength=base, evidence_level="measured_local",
            forecast_coverage=1.0, audience_basis=national.basis,
        )

    world = max(snapshots, key=lambda item: (RELIABILITY[item.status], evidence_date(item), item.timestamp), default=None)
    cities = [item for item in observations(artist, "city_listener_reach", "listeners", market.forecast_date)
              if item.geographic_scope.startswith(f"streaming_listeners:{market.country}:")
              and snapshot_key(item) not in excluded
              and usable_listener_date(item, market)
              and item.status in {DataStatus.VERIFIED, DataStatus.USER_PROVIDED, DataStatus.DEMO}]
    # City evidence is kept as a standalone proxy. Combining it with a global total requires
    # an identical snapshot; we never sum cities or use provider country aggregates.
    matches = [(total, city) for total in snapshots for city in cities if snapshot_key(total) == snapshot_key(city)
               and total.source.url == city.source.url and city.value <= total.value]
    if matches:
        world, city = max(matches, key=lambda pair: (evidence_date(pair[0]), pair[1].value))
    else:
        city = max(cities, key=lambda item: (evidence_date(item), item.value), default=None) if world is None else None
    if world is None and city is None:
        return ArtistReach(
            artist_id=artist.id, estimated_local_listeners=None, reach_strength=base, source_status=DataStatus.UNAVAILABLE,
            explanation=f"No usable audience counts for {market.country}. The expected case uses the configured reach prior ({base:.0%}).",
            base_reach_strength=base, audience_basis="prior", reach_low=0, reach_high=min(1., 2 * base),
        )

    share = settings.assumed_market_listener_share
    implied = world.value * share if world else 0.0
    covered = city.value if city else 0.0
    value = max(implied, covered)
    high = max(min(world.value, 2 * covered), world.value * min(1., 2 * share)) if world else 2 * covered
    basis = "city_proxy" if city and covered >= implied else "world_share_scenario"
    explanation = (f"The largest comparable {market.country} city count ({covered:,.0f}) anchors the reachable-audience scenario."
                   if basis == "city_proxy" else
                   f"The scenario applies the configured {share:.2%} market share to {world.value:,.0f} worldwide listeners.")
    if city and world:
        explanation += " The model uses the larger of that city count and the worldwide-share scenario."
    explanation += " National listener count is unavailable."
    return ArtistReach(
        artist_id=artist.id, estimated_local_listeners=None, modeled_market_audience=value, reach_strength=reach(value),
        source_status=DataStatus.ESTIMATED,
        sources=([world.source] if world else []) + ([city.source] if city and (not world or city.source != world.source) else []),
        explanation=explanation, base_reach_strength=base, audience_basis=basis,
        evidence_level="partial_local" if city else "globally_informed", reach_low=reach(covered), reach_high=reach(high),
        market_share_assumption=share if world else None,
    )


def snapshot_key(item):
    return normalize(item.source.platform), item.period, evidence_date(item)


def evidence_date(item):
    return item.observed_on or item.timestamp.astimezone(UTC).date()


def usable_listener_date(item, market):
    if item.status == DataStatus.DEMO:
        return True
    if item.validation_status in {"cited_quote", "page_verbatim"} and item.observed_on is None:
        return False
    return (market.forecast_date - evidence_date(item)).days <= 90


def conflicting_snapshots(items):
    values = defaultdict(set)
    for item in items:
        values[snapshot_key(item)].add(item.value)
    return {key for key, counts in values.items() if len(counts) > 1}


def historical_signal(events, market, inventory):
    weighted = []
    for event in events:
        elapsed = (market.forecast_date - event.starts_at.date()).days
        if not (0 < elapsed <= 6 * 366) or event.country != market.country or event.id.startswith("demo-"):
            continue
        sold = event.metrics.get("actual_tickets_sold")
        cap = event.metrics.get("ticket_inventory")
        if not sold or not cap or any(
            item.status not in {DataStatus.VERIFIED, DataStatus.USER_PROVIDED}
            or item.value is None or item.unit != "tickets" for item in (sold, cap)
        ):
            continue
        if not 0 <= sold.value <= cap.value or cap.value == 0:
            continue
        month_gap = abs(event.starts_at.month - market.starts_on.month)
        month_gap = min(month_gap, 12 - month_gap)
        season_weight = 1 / (1 + month_gap * 0.2)
        comparable_size = min(cap.value, max(1, inventory)) / max(cap.value, max(1, inventory))
        location_weight = 1.0 if normalize(event.location or "") == normalize(market.location) else 0.55
        weight = location_weight * season_weight * math.sqrt(comparable_size) * 2 ** (-elapsed / 1095)
        weighted.append((event.id, weight, sold.value / cap.value))
    if not weighted:
        return HistorySignal(event_ids=[], weighted_sell_through=None, baseline_factor=1.0)
    weight_sum = math.fsum(item[1] for item in weighted)
    observed = math.fsum(weight * value for _, weight, value in weighted) / weight_sum
    adjustment = (observed - 0.65) * 0.8 * weight_sum / (weight_sum + 5)
    return HistorySignal(
        event_ids=[item[0] for item in weighted], weighted_sell_through=min(1., observed),
        baseline_factor=min(1.20, max(0.80, 1 + adjustment)),
    )
