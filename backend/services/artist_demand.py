"""Artist Demand Potential: a predictive 0-100 heuristic, separate from market relevance.

Question: if this artist joined a future festival lineup in the target country, how
much audience demand could they plausibly generate? The score weighs current
popularity and audience compatibility over past appearances. Historical attendance
is never used as artist-generated demand.

The weights are configurable heuristic assumptions, not calibrated coefficients.
A missing factor counts as a neutral 0.5 prior, never zero. Coverage (the sum of
available weights) and confidence (weight times source reliability) are reported
separately. Below MIN_COVERAGE the score is withheld as UNAVAILABLE.
"""

import json
import math
import os

from backend.models.contracts import ArtistEvidence, DataStatus, DemandFactor, DemandPotential

DEFAULT_WEIGHTS = {
    "current_popularity": 0.25, "streaming_strength": 0.20, "momentum": 0.15,
    "festival_compatibility": 0.15, "incremental_audience": 0.10, "comparable_artists": 0.10,
    "historical_performance": 0.05,
}
LABELS = {
    "current_popularity": "Current local popularity", "streaming_strength": "Streaming audience strength",
    "momentum": "Popularity momentum", "festival_compatibility": "Festival audience compatibility",
    "incremental_audience": "Incremental audience potential", "comparable_artists": "Comparable artist evidence",
    "historical_performance": "Historical local performance",
}
RELIABILITY = {DataStatus.VERIFIED: 0.95, DataStatus.USER_PROVIDED: 0.75, DataStatus.ESTIMATED: 0.45, DataStatus.DEMO: 0.35}
# Assumption: genre families with a recurring presence in the bundled Romanian festival archives.
FESTIVAL_GENRES = ("hip hop", "hip-hop", "rap", "trap", "electronic", "edm", "house", "techno", "dance", "pop", "drum")
MIN_COVERAGE = 0.25


def weights():
    raw = os.getenv("CROWDOS_DEMAND_WEIGHTS", "").strip()
    if raw:
        try:
            custom = {key: float(value) for key, value in json.loads(raw).items() if key in DEFAULT_WEIGHTS}
            total = sum(custom.values())
            if total > 0 and len(custom) == len(DEFAULT_WEIGHTS):
                return {key: value / total for key, value in custom.items()}
        except (ValueError, TypeError, AttributeError):
            pass
    return dict(DEFAULT_WEIGHTS)


def usable(item):
    return (isinstance(item, ArtistEvidence) and item.value is not None and item.status in RELIABILITY
            and (item.provider_measurement is None or item.provider_measurement.check in {"consistent", "provider_reported"}))


def demand_potential(artist, market, history, as_of):
    country = artist.target_country or "RO"
    metrics = [item for item in artist.metrics.values() if usable(item) and item.timestamp.date() <= as_of]
    factors = {}

    def put(kind, score, evidence, explanation, status=None, confidence=None):
        status = status or max((item.status for item in evidence), key=lambda value: RELIABILITY.get(value, 0))
        factors[kind] = DemandFactor(
            kind=kind, label=LABELS[kind], weight=0, score=round(max(0.0, min(1.0, score)), 3), status=status,
            confidence=round(confidence if confidence is not None else RELIABILITY.get(status, 0.0), 3),
            explanation=explanation, sources=[item.source for item in evidence[:6]],
        )

    # 1. Current local popularity: charts, published search index, national or city counts in the target country.
    charts = [item for item in metrics if item.metric == "chart_position" and item.geographic_scope == f"market:{country}"]
    trends = [item for item in metrics if item.metric == "search_interest" and item.geographic_scope == f"market:{country}"]
    local = [item for item in metrics if item.metric in {"local_listener_reach", "city_listener_reach"}
             and item.geographic_scope.startswith(f"streaming_listeners:{country}")
             and (item.provider_measurement is None or item.provider_measurement.check == "consistent")]
    parts, used = [], []
    if charts:
        best = min(charts, key=lambda item: item.value)
        parts.append(1 / math.sqrt(max(1.0, best.value)))
        used.append(best)
    if trends:
        latest = max(trends, key=lambda item: item.period or "")
        parts.append(latest.value / 100)
        used.append(latest)
    if local:
        strongest = max(local, key=lambda item: item.value)
        parts.append(math.log1p(strongest.value) / math.log1p(500_000))
        used.append(strongest)
    if parts:
        put("current_popularity", sum(parts) / len(parts), used,
            f"Mean of {len(parts)} local signal(s): 1/√(best chart rank), published search index ÷ 100, and "
            "log-scaled local listener counts (cap 500,000). Signals are never converted into each other.")

    # 2. Streaming audience strength: worldwide monthly listeners (context for reach, not ticket buyers).
    world = sorted((item for item in metrics if item.metric == "platform_listeners"
                    and item.geographic_scope == "streaming_listeners:WORLD"), key=lambda item: item.timestamp)
    if world:
        latest = world[-1]
        put("streaming_strength", math.log1p(latest.value) / math.log1p(100_000_000), [latest],
            f"Log-scaled worldwide monthly listeners ({latest.value:,.0f}; cap 100M). Global listeners are an "
            "audience-size signal, not Romanian ticket buyers.")

    # 3. Momentum: change between two dated worldwide snapshots from the same platform, at least 7 days apart.
    if len(world) >= 2 and (world[-1].timestamp - world[0].timestamp).days >= 7 and world[0].value > 0:
        change = world[-1].value / world[0].value - 1
        put("momentum", 0.5 + max(-0.5, min(0.5, change)), [world[0], world[-1]],
            f"Worldwide listeners changed {change:+.1%} between {world[0].timestamp.date()} and "
            f"{world[-1].timestamp.date()}. 0.5 means flat; ±50% saturates the factor.")

    # 4. Festival audience compatibility: organizer genre fit if supplied, otherwise a genre-family assumption.
    fit = [item for item in metrics if item.metric == "genre_market_fit" and item.geographic_scope == f"market:{country}"]
    genres = " ".join(artist.genres + artist.subgenres).lower()
    if fit:
        put("festival_compatibility", fit[0].value / 100, fit[:1], "Organizer-scored local genre fit ÷ 100.")
    elif genres:
        matched = sorted({family for family in FESTIVAL_GENRES if family in genres})
        factors["festival_compatibility"] = DemandFactor(
            kind="festival_compatibility", label=LABELS["festival_compatibility"], weight=0,
            score=0.75 if matched else 0.4, status=DataStatus.ESTIMATED, confidence=0.3,
            explanation=(f"Genres match festival genre families present in the Romanian archives ({', '.join(matched)})."
                         if matched else "Genres outside the archive's recurring festival genre families.")
            + " Heuristic assumption; supply genre_market_fit for an organizer score.",
        )

    # 6. Comparable artists: provider-related artists with Romanian festival listings (indirect evidence only).
    comparables = history.listings(artist.similar_artists[:25], as_of.year) if history is not None and country == "RO" else {}
    comparables.pop(artist.name, None)
    if comparables:
        sources = [rows[0][2] for rows in comparables.values()]
        factors["comparable_artists"] = DemandFactor(
            kind="comparable_artists", label=LABELS["comparable_artists"], weight=0,
            score=round(min(1.0, len(comparables) / 5), 3), status=DataStatus.USER_PROVIDED,
            confidence=round(RELIABILITY[DataStatus.USER_PROVIDED] * 0.6, 3),
            explanation=f"{len(comparables)} provider-related artist(s) appear in Romanian festival lineups; full credit at 5. "
                        "Similarity is indirect evidence, not a measured audience overlap.",
            sources=sources[:6],
        )

    # 7. Historical performance: the artist's own past listings (count only; festival attendance is not artist demand).
    past = {(item.name, item.edition_year or (item.event_date.year if item.event_date else None))
            for item in (market.appearances if market else [])
            if item.performance_status not in {"disputed", "cancelled"}
            and (item.edition_year and item.edition_year < as_of.year or item.event_date and item.event_date < as_of)}
    if past:
        appearances = [item for item in market.appearances if item.edition_year or item.event_date]
        put("historical_performance", len(past) / 3, appearances,
            f"{len(past)} past local listing(s); full credit at 3. Festival-wide attendance is context only and is "
            "never attributed to the artist.")

    table = weights()
    result, coverage, confidence, raw = [], 0.0, 0.0, 0.0
    for kind, weight in table.items():
        factor = factors.get(kind)
        if factor is None:
            factor = DemandFactor(
                kind=kind, label=LABELS[kind], weight=round(weight, 4), score=None, status=DataStatus.UNAVAILABLE,
                confidence=0.0, explanation=(
                    "Depends on the lineup: the forecast measures overlap-adjusted incremental demand when this artist "
                    "is added to a lineup comparison." if kind == "incremental_audience" else
                    "No supporting evidence collected. Counted as a neutral prior (0.5), not as zero."),
            )
        else:
            factor = factor.model_copy(update={"weight": round(weight, 4)})
            coverage += weight
            confidence += weight * factor.confidence
            raw += weight * factor.score
        result.append(factor)
    limitations = ["Heuristic weights are not calibrated against ticket sales.",
                   "Missing factors contribute a neutral 0.5 prior, which pulls sparse profiles toward 50."]
    if not comparables and country == "RO":
        limitations.append("No related artists with Romanian festival listings were found.")
    if "momentum" not in factors:
        limitations.append("Momentum needs two dated listener snapshots at least 7 days apart.")
    score = None if coverage < MIN_COVERAGE else round(100 * (raw + (1 - coverage) * 0.5), 1)
    if score is None:
        limitations.append(f"Evidence covers {coverage:.0%} of the weight (minimum {MIN_COVERAGE:.0%}); score withheld.")
    return DemandPotential(
        score=score, status=DataStatus.UNAVAILABLE if score is None else DataStatus.ESTIMATED,
        coverage=round(coverage, 3), confidence=round(confidence, 3), factors=result,
        comparable_artists=sorted(comparables)[:10], limitations=limitations,
        forecast_use="Experimental signal only. Ticket demand is calculated by the forecasting engine from reach, "
                     "affinity and inventory; this score is not converted into tickets until calibration data exists.",
        method="score = 100 × (Σ weight × factor score + (1 − coverage) × 0.5). Coverage = Σ weights with evidence. "
               "Confidence = Σ weight × source reliability. Weights: " + ", ".join(
                   f"{LABELS[kind]} {weight:.0%}" for kind, weight in table.items()),
    )


def forecast_adapter(potential):
    """Explicit adapter to the forecast. Uncalibrated, so it never changes demand; it only reports the signal."""
    if potential is None or potential.score is None:
        return {"used": False, "reason": "Demand potential unavailable"}
    return {"used": False, "score": potential.score, "coverage": potential.coverage,
            "reason": "Experimental: shown beside the forecast; no ticket conversion until calibrated."}
