import csv
import logging
import math
import re
from datetime import UTC, date, datetime

from pydantic import ValidationError

from backend.models.contracts import ArtistEvidence, ArtistMarket, DataSource, DataStatus, EventAppearance, MarketRelevance, MarketSignal
from backend.providers.artists import observation
from backend.services.market_history import artist_key

RELIABILITY = {
    DataStatus.VERIFIED: 0.95, DataStatus.USER_PROVIDED: 0.75, DataStatus.ESTIMATED: 0.45, DataStatus.DEMO: 0.35,
}
SIGNALS = {
    "chart_performance": 0.25, "search_interest": 0.15, "festival_history": 0.25,
    "concert_history": 0.15, "city_listeners": 0.10, "genre_fit": 0.05, "local_related_artists": 0.05,
}


def imported_market_metrics(path, artist):
    """Read organizer-supplied chart or Trends CSV rows scoped to a resolved artist."""
    units = {"chart_position": "rank", "search_interest": "index"}
    if path is None or not path.is_file():
        return
    try:
        with path.open(encoding="utf-8-sig", newline="") as file:
            for index, row in enumerate(csv.DictReader(file, strict=True)):
                if index >= 20_000:
                    break
                if row.get("artist_id") != artist.id or row.get("country") != artist.target_country:
                    continue
                metric, value = row.get("metric"), row.get("value") or ""
                if metric not in units or not re.fullmatch(r"[0-9]{1,4}", value):
                    continue
                value = int(value)
                if metric == "chart_position" and value < 1 or metric == "search_interest" and value > 100:
                    continue
                try:
                    reported = date.fromisoformat(row.get("date") or "")
                    source = DataSource(platform=row.get("platform") or "", url=row.get("source_url"),
                                        label="Organizer-imported regional data")
                    excerpt = (row.get("evidence_excerpt") or "").strip()
                    if not source.url or not excerpt or reported > datetime.now(UTC).date():
                        continue
                    yield f"regional_csv_{index}", observation(
                        metric, value, units[metric], source, DataStatus.USER_PROVIDED,
                        scope=f"market:{artist.target_country}", period=reported.isoformat(), excerpt=excerpt[:500],
                        explanation="Organizer-supplied regional observation. Chart ranks and normalized search indices have platform-specific scales.",
                        timestamp=datetime.combine(reported, datetime.min.time(), UTC),
                    )
                except (ValueError, ValidationError):
                    continue
    except (OSError, UnicodeError, csv.Error):
        logging.getLogger(__name__).warning("Could not read regional market CSV")


def build_market(artist, history, imported_events, as_of):
    country = artist.target_country
    if country is None:
        return None
    local_scope = f"streaming_listeners:{country}"
    metrics = [item for item in artist.metrics.values() if isinstance(item, ArtistEvidence) and item.value is not None
               and item.timestamp.date() <= as_of]

    def select(metric, scopes):
        return sorted(
            (item for item in metrics if item.metric == metric and any(
                item.geographic_scope == scope or scope.endswith(":") and item.geographic_scope.startswith(scope)
                for scope in scopes
            )),
            key=lambda item: (RELIABILITY[item.status], item.timestamp), reverse=True,
        )

    local = select("local_listener_reach", (local_scope,))
    shares = select("geographic_audience_share", (local_scope, f"social_followers:{country}", f"ticket_buyers:{country}"))
    cities = select("city_listener_reach", (f"{local_scope}:",))
    charts = select("chart_position", (f"market:{country}",))
    trends = select("search_interest", (f"market:{country}",))
    demographics = select("age_demographic_share", (f"{local_scope}:", f"social_followers:{country}:", f"ticket_buyers:{country}:"))
    concerts = [item for metric in ("concert_attendance", "unique_tickets_sold", "venue_capacity", "daily_admissions")
                for item in select(metric, (f"concert:{country}",))]
    partial = [item for metric in ("covered_city_listener_reach", "covered_city_audience_share")
               for item in select(metric, (local_scope,))]
    csv_events, editions, peers, similar = history.for_artist(artist, as_of)
    appearances = [item for item in artist.appearances if item.country == country]
    matches = {artist_key(artist.name)} if artist.profile_status != DataStatus.DEMO else set()
    for event in imported_events:
        if event.country != country or event.id.startswith("demo-") or event.starts_at.date() > as_of:
            continue
        if artist.id not in event.artist_ids and (event.artist_ids or not matches.intersection(map(artist_key, event.lineup))):
            continue
        source = next(iter(event.sources), DataSource(platform="Organizer", label="Imported event"))
        appearances.append(EventAppearance(
            name=event.name, event_date=event.starts_at.date(), venue=event.location, country=country,
            source=source, status=DataStatus.USER_PROVIDED, kind="event",
            evidence_excerpt=f"{artist.name} is listed in the organizer's historical lineup.",
        ))
    appearances += csv_events
    score_cities = [item for item in cities if item.provider_measurement is None
                    or item.provider_measurement.check == "consistent"]
    score = market_score(artist, as_of, appearances, charts, trends, score_cities, similar, metrics)
    market = ArtistMarket(
        country=country, monthly_listeners=next(iter(local), None), audience_share=next(iter(shares), None),
        cities=cities, charts=charts, trends=trends, demographics=demographics, concert_metrics=concerts,
        partial_streaming=partial, appearances=appearances, festival_editions=editions,
        co_appearances=peers, related_artists=similar, relevance=score,
    )
    if artist.profile_status != DataStatus.DEMO:
        from backend.services.artist_demand import demand_potential
        market.demand_potential = demand_potential(artist, market, history, as_of)
    return market


def market_score(artist, as_of, appearances, charts, trends, cities, similar, metrics):
    signals, confidence = [], 0.0

    def add(kind, strength, explanation, evidence):
        nonlocal confidence
        if not evidence:
            return
        weight = SIGNALS[kind]
        confidence += weight * max(RELIABILITY[item.status] for item in evidence)
        signals.append(MarketSignal(
            kind=kind, score=min(1., strength), weight=weight, explanation=explanation,
            sources=[item.source for item in evidence[:8]],
        ))

    past = [item for item in appearances if item.performance_status not in {"disputed", "cancelled"} and (
        item.event_date and item.event_date < as_of or item.edition_year and item.edition_year < as_of.year
    )]
    for kind, label, target in (("festival", "festival_history", 4), ("concert", "concert_history", 3)):
        events = {(artist_key(item.name), item.edition_year or item.event_date.year): item
                  for item in past if item.kind == kind}
        add(label, len(events) / target, f"{len(events)} distinct dated listings, with full credit at {target}.", list(events.values()))
    if charts:
        best = min(charts, key=lambda item: item.value)
        add("chart_performance", 1 / math.sqrt(best.value), "1 ÷ square root of the best observed chart rank.", [best])
    if trends:
        latest = max(trends, key=lambda item: item.period or "")
        add("search_interest", latest.value / 100, "Most recent regional index ÷ 100. Separately normalized exports may differ in scale.", [latest])
    if cities:
        strongest = max(cities, key=lambda item: item.value)
        add("city_listeners", math.log1p(strongest.value) / math.log1p(100_000),
            "Log-scaled largest observed city count, capped at 100,000. Cities are never added into a national total.", [strongest])
    genre_fit = [item for item in metrics if item.metric == "genre_market_fit" and item.unit == "index"
                 and item.geographic_scope == f"market:{artist.target_country}" and 0 <= item.value <= 100]
    if genre_fit:
        add("genre_fit", genre_fit[0].value / 100, "Organizer-scored local genre fit ÷ 100.", genre_fit[:1])
    if similar:
        add("local_related_artists", len(similar) / 5,
            f"{len(similar)} provider-related artists also listed in Romanian festival history, capped at five.",
            [item for item in appearances if item.edition_year])
    completeness = sum(item.weight for item in signals)
    return MarketRelevance(
        score=round(100 * sum(item.score * item.weight for item in signals) / completeness, 1) if completeness else None,
        status=DataStatus.ESTIMATED if completeness else DataStatus.UNAVAILABLE,
        completeness=round(completeness, 3), confidence=round(confidence, 3), signals=signals,
        method="Weighted average of observed signals on a 0–100 scale. Completeness sums available weights. "
               "Confidence sums available weights times source reliability. This heuristic has no predictive calibration.",
    )
