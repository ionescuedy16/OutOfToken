"""Reusable artist intelligence: structured, sourced facts shared by every CROWDOS module.

Sources:
- Derived facts come from data CROWDOS already holds: Soundcharts identifiers and listeners,
  provider-related artists and archive co-appearances.
- Cited facts come from OpenAI web search and are validated by ``validate_cited_facts``.

Rules:
- A numeric fact needs its number written literally in the quote, and the quote must name the artist.
- A text fact must be stated in the quote.
- Different platforms, scopes and dates stay separate.
- Disagreeing numbers for the same attribute, scope and platform are kept and flagged as conflicts.

Nothing here invents demographics, availability or contractual requirements.
"""

import json
import os
import re
from datetime import UTC, date, datetime, timedelta

from backend.models.contracts import (
    ArtistEvidence, ArtistIntelligence, ArtistRelationship, DataSource, DataStatus, IntelligenceFact,
)
from backend.providers.web_research import countries_in, date_stated, has_term, matches_number, mentions, observed_age_band

# attribute: (category, numeric unit or None for text, (min, max) for numbers, downstream usage)
ATTRIBUTES = {
    "official_website": ("identity", None, None, ["identity"]),
    "social_profile": ("identity", None, None, ["identity"]),
    "alias": ("identity", None, None, ["identity"]),
    "spotify_followers": ("popularity", "followers", (0, 1e10), ["forecast_context"]),
    "youtube_subscribers": ("popularity", "subscribers", (0, 1e10), ["forecast_context"]),
    "youtube_views": ("popularity", "views", (0, 1e13), ["forecast_context"]),
    "instagram_followers": ("popularity", "followers", (0, 1e10), ["forecast_context"]),
    "tiktok_followers": ("popularity", "followers", (0, 1e10), ["forecast_context"]),
    "deezer_fans": ("popularity", "fans", (0, 1e10), ["forecast_context"]),
    "top_song": ("popularity", None, None, ["copilot"]),
    "recent_release": ("momentum", None, None, ["copilot", "forecast_context"]),
    "upcoming_release": ("momentum", None, None, ["copilot"]),
    "viral_track": ("momentum", None, None, ["copilot"]),
    "listener_growth_percent": ("momentum", "percent", (-100, 1000), ["adaptive_reach"]),
    "chart_movement": ("momentum", None, None, ["copilot"]),
    "media_attention": ("momentum", None, None, ["copilot"]),
    "ro_chart_position": ("romania", "rank", (1, 500), ["copilot"]),
    "ro_press_coverage": ("romania", None, None, ["copilot"]),
    "ro_fan_community": ("romania", None, None, ["copilot"]),
    "ro_announced_show": ("romania", None, None, ["scheduling", "copilot"]),
    "ro_demand_indicator": ("romania", None, None, ["copilot"]),
    "regional_demand": ("romania", None, None, ["copilot"]),
    "audience_age_share": ("audience", "percent", (0, 100), ["affinity"]),
    "audience_gender_share": ("audience", "percent", (0, 100), ["copilot"]),
    "audience_behavior": ("audience", None, None, ["simulation_context", "copilot"]),
    "typical_set_minutes": ("performance", "minutes", (15, 240), ["scheduling", "simulation"]),
    "live_format": ("performance", None, None, ["scheduling", "copilot"]),
    "stage_production": ("performance", None, None, ["scheduling"]),
    "performance_energy": ("performance", None, None, ["simulation_context"]),
    "headliner_status": ("history", None, None, ["scheduling"]),
    "sold_out_show": ("history", None, None, ["copilot"]),
    "typical_time_slot": ("scheduling", None, None, ["scheduling"]),
    "tour_date": ("scheduling", None, None, ["scheduling"]),
    "production_requirement": ("scheduling", None, None, ["scheduling"]),
    "crowd_behavior_observed": ("crowd", None, None, ["simulation_context", "copilot"]),
}
CATEGORIES = ("identity", "popularity", "momentum", "romania", "audience", "performance", "history",
              "scheduling", "relationships", "crowd")
DEFAULT_TTL_HOURS = {"identity": 720, "popularity": 24, "momentum": 24, "romania": 24, "audience": 168,
                     "performance": 720, "history": 168, "scheduling": 24, "relationships": 168, "crowd": 168}


def ttl_hours():
    try:
        custom = json.loads(os.getenv("CROWDOS_INTELLIGENCE_TTL_HOURS", "") or "{}")
        return {**DEFAULT_TTL_HOURS, **{k: float(v) for k, v in custom.items() if k in DEFAULT_TTL_HOURS}}
    except (ValueError, TypeError, AttributeError):
        return dict(DEFAULT_TTL_HOURS)


NUMERIC_TERMS = {
    "followers": ("follower", "urmaritor"), "subscribers": ("subscriber", "abonat"),
    "views": ("view", "vizualizar"), "fans": ("fan",), "minutes": ("minute", "min"),
    "rank": ("rank", "chart", "clasament", "pozitia", "locul"),
}


def validate_cited_facts(artist, facts, cited, retrieved_at, *, diagnostics=None):
    """Return (accepted IntelligenceFacts, rejected count). ``cited`` maps a raw URL to the API-reported URL or None."""
    accepted, rejected = [], 0
    rejects = diagnostics if diagnostics is not None else {}

    def reject(reason):
        nonlocal rejected
        rejected += 1
        rejects[reason] = rejects.get(reason, 0) + 1

    names = [artist.name, *(artist.intelligence.aliases if artist.intelligence else [])]
    for item in facts[:40]:
        spec = ATTRIBUTES.get(item.attribute.strip())
        source = cited(item.source_url)
        quote = " ".join(item.quote.split())
        value = " ".join(item.value.split())[:200]
        if spec is None:
            reject("fact_attribute_unsupported")
            continue
        if not source or not source.startswith("https://") or not 1 <= len(quote) <= 500:
            reject("unretrieved_url_or_empty_quote")
            continue
        if not any(mentions(quote, name) for name in names):
            reject("fact_artist_missing")
            continue
        category, unit, bounds, usage = spec
        if unit is not None:
            low, high = bounds
            if item.number is None or not low <= item.number <= high or not matches_number(item.number, quote) \
                    or unit == "percent" and not re.search(r"%|percent|procent", quote, re.I) \
                    or unit in NUMERIC_TERMS and not has_term(quote, NUMERIC_TERMS[unit]):
                reject("fact_number_or_unit_unsupported")
                continue
        elif not value or not mentions(quote, value):
            # Older extraction prompts encouraged prose. Keep only a source-quoted release title,
            # never the surrounding claim, when the source explicitly presents it as a release.
            titles = re.findall(r'[„“"«]([^”"»“\n]+)[”"»]', quote)
            title = next((title for title in titles if mentions(value, title)), None)
            if item.attribute not in {"recent_release", "upcoming_release", "viral_track", "top_song"} or not title \
                    or not has_term(quote, ("release", "lans", "piesa", "track", "single")):
                reject("fact_value_not_in_quote")
                continue
            value = title
        if item.attribute == "audience_age_share" and observed_age_band(quote) is None:
            reject("fact_age_band_missing")
            continue
        scope = (item.scope or "").strip().upper()
        if scope != "WORLD" and scope not in countries_in(quote):
            scope = "UNSPECIFIED"
        observed_on = item.observed_on
        if observed_on:
            try:
                supported = date_stated(date.fromisoformat(observed_on), quote)
            except ValueError:
                supported = observed_on.isdigit() and len(observed_on) == 4 and mentions(quote, observed_on)
            if not supported:
                observed_on = None
        accepted.append(IntelligenceFact(
            category=category, attribute=item.attribute.strip(), value=value or quote[:200],
            number=item.number if unit else None, unit=unit, scope=scope,
            platform=(item.platform if item.platform and mentions(quote, item.platform) else None), observed_on=observed_on,
            source=DataSource(platform=item.platform or "web", url=source, label="OpenAI web search citation"),
            status=DataStatus.ESTIMATED, basis="documented", evidence=quote[:400], usage=usage, retrieved_at=retrieved_at,
        ))
    return accepted, rejected


def _derived(artist):
    facts, relationships = [], []
    for platform, key in (("Soundcharts", "soundcharts"), ("Spotify", "spotify"), ("MusicBrainz", "musicbrainz"), ("Wikidata", "wikidata")):
        if artist.identifiers.get(key):
            facts.append(IntelligenceFact(
                category="identity", attribute=f"{key}_id", value=artist.identifiers[key], platform=platform,
                source=DataSource(platform=platform, label="Provider identifier"), status=DataStatus.VERIFIED
                if key in {"soundcharts", "spotify"} else DataStatus.USER_PROVIDED, basis="measured", usage=["identity"],
            ))
    for item in artist.metrics.values():
        if isinstance(item, ArtistEvidence) and item.value is not None and item.metric == "platform_listeners" \
                and (item.provider_measurement is None or item.provider_measurement.check != "conflict"):
            facts.append(IntelligenceFact(
                category="popularity", attribute="monthly_listeners", value=f"{item.value:,.0f}", number=item.value,
                unit="listeners", scope=item.geographic_scope, platform=item.source.platform,
                observed_on=item.timestamp.date().isoformat(), source=item.source, status=item.status, basis="measured",
                evidence=item.evidence_excerpt, usage=["adaptive_reach", "forecast_context"], retrieved_at=item.timestamp,
            ))
    latest = artist.metrics.get("soundcharts_platform_listeners")
    if isinstance(latest, ArtistEvidence) and latest.value is not None and latest.provider_measurement \
            and latest.provider_measurement.check in {"consistent", "provider_reported"}:
        previous = min((item for item in artist.metrics.values() if isinstance(item, ArtistEvidence)
                        and item.metric == "platform_listeners_history" and item.value and item.period == latest.period
                        and item.source == latest.source and item.provider_measurement
                        and item.provider_measurement.endpoint == latest.provider_measurement.endpoint
                        and 7 <= (latest.timestamp.date() - item.timestamp.date()).days <= 14),
                       key=lambda item: item.timestamp, default=None)
        if previous is not None:
            growth = (latest.value - previous.value) / previous.value * 100
            facts.append(IntelligenceFact(
                category="momentum", attribute="listener_growth_percent", value=f"{growth:+.1f}%",
                number=growth, unit="percent", scope="WORLD", platform="Spotify", observed_on=latest.timestamp.date().isoformat(),
                source=latest.source, status=DataStatus.ESTIMATED, basis="measured", usage=["forecast_context"],
                evidence=f"Spotify monthly listeners from {previous.timestamp.date()} ({previous.value:,.0f}) to "
                         f"{latest.timestamp.date()} ({latest.value:,.0f}). The reporting windows overlap.",
                retrieved_at=latest.timestamp,
            ))
    provider = artist.sources[0].platform if artist.sources else "provider"
    for name in artist.similar_artists[:25]:
        relationships.append(ArtistRelationship(name=name, kind="provider_similarity", status=DataStatus.VERIFIED
                                                if artist.id.startswith("sc:") else DataStatus.USER_PROVIDED,
                                                evidence=f"Listed as related by {provider}; not a measured audience overlap."))
    if artist.market:
        for name in artist.market.co_appearances[:15]:
            relationships.append(ArtistRelationship(name=name, kind="co_appearance", status=DataStatus.USER_PROVIDED,
                                                    evidence="Listed at the same Romanian festival edition (archive CSV)."))
    # Genres stay on the profile itself; they already drive affinity and segment preferences.
    return facts, relationships


def _dedupe_and_flag(facts):
    unique = {}
    for fact in facts:
        key = (fact.attribute, fact.scope, fact.platform, fact.observed_on, fact.number if fact.number is not None else fact.value.casefold(),
               str(fact.source.url))
        unique.setdefault(key, fact)
    facts = list(unique.values())
    groups = {}
    for fact in facts:
        if fact.number is not None:
            groups.setdefault((fact.attribute, fact.scope, (fact.platform or "").casefold(), fact.observed_on), []).append(fact)
    for group in groups.values():
        numbers = [fact.number for fact in group]
        if len(group) > 1 and max(numbers) > 0 and (max(numbers) - min(numbers)) / max(numbers) > 0.05:
            for fact in group:
                fact.conflict = True  # Kept, not overwritten; excluded from downstream numeric use.
    return facts


def build_intelligence(artist, *, depth=None):
    """Merge stored cited facts with facts derived from current profile data. Safe to call on every read."""
    previous = artist.intelligence or ArtistIntelligence()
    cited = [fact for fact in previous.facts if fact.basis == "documented"]
    derived, relationships = _derived(artist)
    cited_relationships = [item for item in previous.relationships
                           if item.kind in {"collaboration", "joint_tour", "bandmate", "measured_overlap"}]
    facts = _dedupe_and_flag(derived + cited)
    relation_keys, merged_relations = set(), []
    for item in cited_relationships + relationships:
        key = (item.name.casefold(), item.kind, item.platform, item.period, item.shared_listener_percent)
        if key not in relation_keys:
            relation_keys.add(key)
            merged_relations.append(item)
    ttl, now = ttl_hours(), datetime.now(UTC)
    completeness, stale = {}, []
    for category in CATEGORIES:
        items = [fact for fact in facts if fact.category == category and not fact.conflict]
        if category == "relationships":
            kinds = {item.kind for item in merged_relations}
            completeness[category] = "strong evidence" if len(kinds) >= 2 else "partial evidence" if kinds else "unavailable"
            continue
        if category == "history" and artist.market and artist.market.appearances:
            items = items or [None]
        if category == "identity":
            ids = sum(1 for fact in items if fact.attribute.endswith("_id"))
            completeness[category] = "complete" if ids >= 2 else "partial evidence" if ids else "limited"
        elif not items:
            completeness[category] = "unavailable"
        else:
            measured = [fact for fact in items if fact is not None and fact.basis == "measured"]
            completeness[category] = "strong evidence" if len(measured) >= 2 or len(items) >= 4 else "partial evidence"
        dated = [fact.retrieved_at for fact in items if fact is not None and fact.retrieved_at]
        if dated and now - max(dated) > timedelta(hours=ttl[category]):
            stale.append(category)
    limitations = [
        "Completeness describes how well the artist is documented, not how popular the artist is or how accurate forecasts are.",
        "Crowd behaviour and performance energy are not measured; simulation uses forecast segment preferences.",
    ]
    if completeness["audience"] == "unavailable":
        limitations.append("No measured audience demographics; none are inferred.")
    artist.intelligence = ArtistIntelligence(
        depth=depth or previous.depth, aliases=previous.aliases, links=previous.links, facts=facts,
        relationships=merged_relations, completeness=completeness, stale_categories=stale, limitations=limitations,
    )
    return artist.intelligence


def documented_number(artist, attribute, *, low=None, high=None):
    """The value of a non-conflicting documented or measured numeric fact, or None (never a default)."""
    if not artist.intelligence:
        return None
    for fact in artist.intelligence.facts:
        if fact.attribute == attribute and fact.number is not None and not fact.conflict \
                and (low is None or fact.number >= low) and (high is None or fact.number <= high):
            return fact
    return None
