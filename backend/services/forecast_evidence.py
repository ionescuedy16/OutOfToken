import math
import re
from collections import defaultdict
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


def observations(artist, metric, unit, as_of):
    for item in artist.metrics.values():
        if (
            isinstance(item, ArtistEvidence) and item.metric == metric and item.unit == unit
            and item.status in RELIABILITY and item.value is not None and 0 <= item.value <= 10**15
            and (item.provider_measurement is None or item.provider_measurement.check == "consistent")
            and item.timestamp.astimezone(UTC).date() <= as_of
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
        key = (normalize(item.source.platform), group, region, item.period)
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
        sa.append(max(0.0, 1 - sum(sa)))
        sb.append(max(0.0, 1 - sum(sb)))
        similarity = 1 - 0.5 * sum(abs(x - y) for x, y in zip(sa, sb))
        strength = min(RELIABILITY[records[bucket].status] for records in (a, b) for bucket in common)
        coverage = min(1.0, len(common) / 3 + min(sum(sa[:-1]), sum(sb[:-1])) * 0.3)
        matches.append((max(0.0, min(1.0, similarity)), strength * coverage))
    return max(matches, key=lambda match: match[1], default=None)


def artist_reach(artist, market, settings, geo):
    estimates = []
    for item in observations(artist, "local_listener_reach", "listeners", market.forecast_date):
        if item.geographic_scope.strip() == f"streaming_listeners:{market.country}":
            estimates.append((RELIABILITY[item.status], item.value, item.status, [item.source],
                              "Source explicitly reports local streaming listeners."))
    for item in observations(artist, "platform_listeners", "listeners", market.forecast_date):
        scope = item.geographic_scope.strip()
        if scope != "streaming_listeners:WORLD" and not (
            item.status == DataStatus.DEMO and scope == "Worldwide (fictional platform)"
        ):
            continue
        key = (normalize(item.source.platform), "streaming_listeners", "", item.period)
        share = geo.get(key, {}).get(market.country)
        if share is None or (share.status == DataStatus.DEMO) != (item.status == DataStatus.DEMO):
            continue
        if item.status != DataStatus.DEMO and (
            item.timestamp.date() != share.timestamp.date()
            or "not stated" in item.period.casefold()
            or item.source.url != share.source.url
            or item.status == DataStatus.ESTIMATED
        ):
            continue
        weakest = min((item.status, share.status), key=RELIABILITY.__getitem__)
        derived_status = DataStatus.DEMO if weakest == DataStatus.DEMO else DataStatus.ESTIMATED
        estimates.append((RELIABILITY[weakest] * 0.9, item.value * share.value / 100,
                          derived_status, [item.source] if item.source == share.source else [item.source, share.source],
                          "Global listeners multiplied by a matching local share from the same platform and period."))
    base = settings.missing_reach_strength
    if not estimates:
        if getattr(settings, "reach_model", "fixed") == "adaptive":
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
    _, value, status, sources, explanation = max(estimates, key=lambda row: row[0])
    return ArtistReach(
        artist_id=artist.id, estimated_local_listeners=value,
        reach_strength=value / (value + max(1.0, 0.3 * market.population)),
        source_status=status, sources=sources, explanation=explanation,
        base_reach_strength=base, evidence_level="measured_local", forecast_coverage=1.0,
    )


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
