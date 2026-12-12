"""Adaptive artist reach: an evidence-adjusted reach strength when national listeners are not measured.

    logit(R_adaptive) = logit(R_base) + clamp(k × MAX_SHIFT × Σ_i w_i × r_i × c_i, ±MAX_SHIFT)

- R_base is the organizer's reach prior (settings.missing_reach_strength).
- c_i ∈ [−1, 1] is a centered evidence contribution.
- r_i ∈ [0, 1] is the source reliability times a proxy discount.
- w_i is the heuristic weight.
- k is settings.adaptive_strength.

Missing evidence contributes 0, so the estimate shrinks to R_base. The shift is bounded, so one weak
signal cannot dominate. Contradictory provider snapshots are excluded. Factors already in the
demand engine are given weight 0 to avoid double counting: genre fit is already in segment
preferences. Measured national reach (forecast_evidence.artist_reach) always takes precedence.
"""

import math

from backend.models.contracts import ArtistEvidence, DataStatus
from backend.models.forecast import ReachAdjustment

WEIGHTS = {
    "global_audience": 0.25, "local_popularity": 0.30, "momentum": 0.15,
    "comparable_artists": 0.15, "festival_compatibility": 0.10, "historical_performance": 0.05,
}
# Genre compatibility already drives segment preferences (audience.py); counting it again would double count.
EFFECTIVE = {**WEIGHTS, "festival_compatibility": 0.0}
RELIABILITY = {DataStatus.VERIFIED: 0.95, DataStatus.USER_PROVIDED: 0.75, DataStatus.ESTIMATED: 0.45, DataStatus.DEMO: 0.35}
MAX_SHIFT = 1.5  # logits; R_base 0.35 stays within about 0.11–0.71
PROXY = {"global_audience": 0.5, "comparable_artists": 0.6, "historical_performance": 0.8}


def logit(p):
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def global_contribution(listeners, reference):
    """Centered log-ratio, saturating: 0.1M → −0.94, 1M → −0.60, 10M → +0.29, 50M → +0.76, 100M → +0.86 (ref 5M)."""
    return math.tanh(math.log10(max(listeners, 1) / reference))


def _usable(item, as_of):
    return (isinstance(item, ArtistEvidence) and item.value is not None and item.status in RELIABILITY
            and item.timestamp.date() <= as_of
            and (item.provider_measurement is None or item.provider_measurement.check in {"consistent", "provider_reported"}))


def adaptive_reach(artist, market, settings):
    """Return (reach_strength, evidence_level, coverage, adjustments)."""
    base = settings.missing_reach_strength
    country = market.country
    metrics = [item for item in artist.metrics.values() if _usable(item, market.forecast_date)]
    found = {}

    def add(factor, contribution, evidence, explanation):
        reliability = sum(RELIABILITY[item.status] for item in evidence) / len(evidence) * PROXY.get(factor, 1.0)
        found[factor] = (max(-1.0, min(1.0, contribution)), round(reliability, 3), explanation,
                         [item.source for item in evidence[:4]], min((item.status for item in evidence), key=RELIABILITY.get))

    world = sorted((item for item in metrics if item.metric == "platform_listeners"
                    and item.geographic_scope == "streaming_listeners:WORLD"), key=lambda item: item.timestamp)
    if world:
        latest = world[-1]
        add("global_audience", global_contribution(latest.value, settings.reference_listeners), [latest],
            f"Worldwide listeners {latest.value:,.0f} vs reference {settings.reference_listeners:,}: centered log-ratio "
            "(indirect proxy, discounted ×0.5). Not a Romanian listener count.")
    local = []
    charts = [item for item in metrics if item.metric == "chart_position" and item.geographic_scope == f"market:{country}"
              and item.period and item.value >= 1]
    if charts:
        best = min(charts, key=lambda item: item.value)
        local.append((1 - math.log10(best.value), best))  # rank 1 → +1, 10 → 0, 100 → −1
    trends = [item for item in metrics if item.metric == "search_interest" and item.geographic_scope == f"market:{country}"]
    if trends:
        latest = max(trends, key=lambda item: item.period or "")
        local.append(((latest.value - 50) / 50, latest))
    cities = [item for item in metrics if item.metric == "city_listener_reach"
              and item.geographic_scope.startswith(f"streaming_listeners:{country}:")
              and (item.provider_measurement is None or item.provider_measurement.check == "consistent")]
    if cities:
        strongest = max(cities, key=lambda item: item.value)
        # City coverage is partial: it informs popularity, never national reach.
        local.append((math.tanh(math.log10(strongest.value / 20_000)), strongest))
    if local:
        add("local_popularity", sum(c for c, _ in local) / len(local), [item for _, item in local],
            f"Mean of {len(local)} local signal(s): chart rank (1 → +1, 10 → 0), search index ((v − 50)/50), "
            "largest consistent city count (log vs 20,000). City coverage is not national reach.")
    if len(world) >= 2 and (world[-1].timestamp - world[0].timestamp).days >= 7 and world[0].value > 0:
        change = world[-1].value / world[0].value - 1
        add("momentum", math.tanh(3 * change), [world[0], world[-1]],
            f"Worldwide listeners changed {change:+.1%} between dated snapshots.")
    if "momentum" not in found and artist.intelligence:
        # A cited growth percentage (number literal in the quote) can stand in for dated snapshots.
        growth = next((fact for fact in artist.intelligence.facts if fact.attribute == "listener_growth_percent"
                       and fact.number is not None and not fact.conflict), None)
        if growth is not None:
            found["momentum"] = (math.tanh(3 * growth.number / 100), round(RELIABILITY[growth.status] * 0.8, 3),
                                 f"Cited growth {growth.number:+.1f}% ({growth.platform or 'platform not stated'}, "
                                 f"{growth.observed_on or 'date not stated'}).", [growth.source], growth.status)
    market_info = artist.market
    comparables = market_info.demand_potential.comparable_artists if market_info and market_info.demand_potential else []
    if comparables:
        found["comparable_artists"] = (min(1.0, len(comparables) / 4), round(RELIABILITY[DataStatus.USER_PROVIDED] * PROXY["comparable_artists"], 3),
                                       f"{len(comparables)} related artist(s) with {country} festival listings "
                                       f"({', '.join(comparables[:4])}); positive-only, full credit at 4.", [],
                                       DataStatus.USER_PROVIDED)
    past = {(item.name, item.edition_year) for item in (market_info.appearances if market_info else [])
            if item.edition_year and item.edition_year < market.forecast_date.year
            and item.performance_status not in {"disputed", "cancelled"}}
    if past:
        found["historical_performance"] = (min(1.0, len(past) / 3), round(RELIABILITY[DataStatus.USER_PROVIDED] * PROXY["historical_performance"], 3),
                                           f"{len(past)} past {country} festival listing(s); positive-only. Festival attendance "
                                           "is never attributed to the artist.", [], DataStatus.USER_PROVIDED)

    shift_sum, adjustments, coverage = 0.0, [], 0.0
    scale = settings.adaptive_strength * MAX_SHIFT
    for factor, weight in WEIGHTS.items():
        effective = EFFECTIVE[factor]
        if factor in found and effective > 0:
            contribution, reliability, explanation, sources, status = found[factor]
            shift = scale * effective * reliability * contribution
            shift_sum += shift
            coverage += effective
            adjustments.append(ReachAdjustment(factor=factor, weight=effective, contribution=round(contribution, 3),
                                               reliability=reliability, logit_shift=round(shift, 4), status=status,
                                               explanation=explanation, sources=sources))
        else:
            adjustments.append(ReachAdjustment(
                factor=factor, weight=effective, contribution=None, reliability=0.0, logit_shift=0.0,
                status=DataStatus.UNAVAILABLE,
                explanation="Excluded: genre fit already shapes segment preferences (no double counting)."
                if factor == "festival_compatibility" else "No usable evidence: no adjustment (falls back to the base prior)."))
    shift_sum = max(-MAX_SHIFT, min(MAX_SHIFT, shift_sum))
    reach = 1 / (1 + math.exp(-(logit(base) + shift_sum))) if settings.adaptive_strength > 0 and found else base
    level = ("partial_local" if "local_popularity" in found else "globally_informed" if {"global_audience", "momentum"} & found.keys()
             else "proxy" if found else "prior")
    total = sum(value for value in EFFECTIVE.values() if value > 0)
    return reach, level, round(coverage / total, 3), adjustments
