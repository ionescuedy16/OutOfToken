import json
import os
import threading
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from threading import BoundedSemaphore, Lock
from uuid import uuid4

from pydantic import ValidationError

from backend.models.contracts import ArtistEvidence, ArtistProfile, DataSource, DataStatus
from backend.models.research import (
    ArtistSearch, METRIC_UNITS, ProviderHealthItem, ProviderStatusResponse, ResearchRequest, ResearchResult,
)
from backend.providers.artists import (
    LastFMProvider, ListenBrainzProvider, ManualInputProvider, MusicBrainzProvider,
    TicketmasterProvider, normalize, observation,
)
from backend.providers.firecrawl import FirecrawlClient
from backend.providers.http import ProviderError, ProviderHttp
from backend.providers.local_web_agent import LocalAIWebResearcher
from backend.providers.music_intelligence import ChartmetricProvider, SpotifyProvider, YouTubeProvider
from backend.providers.soundcharts import SoundchartsProvider
from backend.providers.web_research import WebResearchProvider
from backend.providers.website import PublicWebsiteProvider, SitePolicy
from backend.services.research_store import ResearchStore

ROOT = Path(__file__).resolve().parents[2]
PROFILE_TTL = 3600
PROFILE_REVISION = 3

PROVIDER_PRIORITY = [
    "Soundcharts",
    "Chartmetric",
    "Spotify",
    "YouTube",
    "Last.fm",
    "MusicBrainz",
    "ListenBrainz",
    "Firecrawl",
]


class IdentitySelectionRequired(Exception):
    def __init__(self, candidates):
        self.candidates = candidates


class ResearchBusy(Exception):
    pass


class ArtistResearchService:
    def __init__(
        self,
        store: ResearchStore,
        musicbrainz,
        demo=None,
        manual=None,
        enrichers=(),
        web=None,
        soundcharts=None,
        chartmetric=None,
        spotify=None,
        http: ProviderHttp | None = None,
    ):
        self.store = store
        self.musicbrainz = musicbrainz
        self.demo = demo
        self.manual = manual
        self.enrichers = list(enrichers)
        self.web = web
        self.soundcharts = soundcharts
        self.chartmetric = chartmetric
        self.spotify = spotify
        self.http = http or getattr(musicbrainz, "http", None) or getattr(soundcharts, "http", None)
        self.slots = BoundedSemaphore(4)
        self.locks = [Lock() for _ in range(32)]

    # --- Provider health & status ---------------------------------------

    def provider_status(self) -> ProviderStatusResponse:
        offline = os.getenv("CROWDOS_OFFLINE") == "1"
        health = self.http.health_snapshot() if self.http is not None else {}
        enricher_map = {label: provider for label, provider in self.enrichers}

        specs = [
            ("Soundcharts", self.soundcharts, "customer.api.soundcharts.com", "primary_commercial",
             ["spotify_monthly_listeners", "spotify_followers", "spotify_popularity", "geographic_audience_share", "city_listener_reach", "age_demographic_share", "gender_demographic_share"],
             ["SOUNDCHARTS_CLIENT_ID", "SOUNDCHARTS_CLIENT_SECRET"]),
            ("Chartmetric", self.chartmetric, "api.chartmetric.com", "secondary_commercial",
             ["spotify_monthly_listeners", "spotify_followers", "spotify_popularity", "youtube_subscribers", "tiktok_followers", "instagram_followers", "city_listener_reach"],
             ["CHARTMETRIC_API_TOKEN"]),
            ("Spotify", self.spotify, "api.spotify.com", "supplementary_streaming",
             ["spotify_followers", "spotify_popularity", "genres"],
             ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"]),
            ("YouTube", enricher_map.get("YouTube"), "www.googleapis.com", "supplementary_video",
             ["youtube_subscribers", "youtube_total_views"],
             ["YOUTUBE_API_KEY"]),
            ("Last.fm", enricher_map.get("Last.fm"), "ws.audioscrobbler.com", "supplementary_scrobble",
             ["lastfm_listeners", "lastfm_scrobbles", "tags", "similar_artists"],
             ["LASTFM_API_KEY"]),
            ("MusicBrainz", self.musicbrainz, "musicbrainz.org", "identity_and_catalog",
             ["aliases", "genres", "releases", "official_links"],
             ["MUSICBRAINZ_USER_AGENT"]),
            ("ListenBrainz", enricher_map.get("ListenBrainz"), "api.listenbrainz.org", "supplementary_scrobble",
             ["listenbrainz_platform_listeners", "listenbrainz_platform_playcount"],
             []),
            ("Firecrawl", getattr(self.web, "firecrawl", None) if self.web else (
                FirecrawlClient(store=self.store) if os.getenv("FIRECRAWL_API_KEY", "").strip() else None
            ), "api.firecrawl.dev", "supplementary_web_research",
             ["festival_appearances", "recent_releases", "public_news"],
             ["FIRECRAWL_API_KEY"]),
            ("Local AI Web", self.web if isinstance(self.web, LocalAIWebResearcher) else None,
             getattr(self.web, "host_key", "127.0.0.1:8888"), "local_ai_web_agent",
             ["festival_appearances", "concert_attendance", "popularity_trend"],
             ["OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_MODEL"]),
        ]
        items = []
        for name, instance, host, role, metrics, env_vars in specs:
            breaker = health.get(host, {})
            configured = instance is not None
            items.append(ProviderHealthItem(
                provider=name,
                configured=configured,
                active=configured and not offline and breaker.get("state", "closed") != "open",
                role=role,
                circuit_state=breaker.get("state", "closed"),
                consecutive_failures=breaker.get("consecutive_failures", 0),
                last_error=breaker.get("last_error"),
                supported_metrics=metrics,
                required_env=env_vars,
            ))
        return ProviderStatusResponse(
            offline=offline,
            priority_order=PROVIDER_PRIORITY,
            providers=items,
        )

    # --- Search across configured providers -----------------------------

    def search(self, name):
        if not self.slots.acquire(timeout=0.1):
            raise ResearchBusy("All research slots are occupied")
        try:
            return self._search(name)
        finally:
            self.slots.release()

    def _search(self, name):
        demo_matches = self.demo.search(name) if self.demo is not None else []
        manual_matches = self.manual.search(name) if self.manual is not None else []
        live_providers = [
            (label, provider)
            for label, provider in (
                ("Soundcharts", self.soundcharts),
                ("Chartmetric", self.chartmetric),
                ("Spotify", self.spotify),
                ("MusicBrainz", self.musicbrainz),
            )
            if provider is not None
        ]
        if not live_providers:
            return ArtistSearch(
                candidates=manual_matches + demo_matches,
                notices=["Offline mode · organizer records only."],
            )
        key = normalize(name)
        with self.locks[hash(("search", key)) % len(self.locks)]:
            data = self.store.get("artist_search", key)
            if data is None:
                result = self._search_live(name, live_providers)
                self.store.put(
                    "artist_search", key, result.model_dump(mode="json"),
                    ttl=120 if result.notices else 1800,
                )
            else:
                result = ArtistSearch.model_validate(data)
        candidates = result.candidates + manual_matches + demo_matches
        merged = self._merge_candidates(candidates, key)
        result.candidates = merged
        return result

    @staticmethod
    def _merge_candidates(candidates, normalized_query: str):
        """Deduplicate cross-provider results for the same artist and merge their provider IDs."""
        provider_rank = {"sc": 0, "cm": 1, "sp": 2, "mb": 3, "manual": 4, "demo": 5}
        # First deduplicate by exact ID
        by_id = list({c.id: c for c in candidates}.values())
        by_id.sort(key=lambda c: (
            normalize(c.name) != normalized_query,
            c.status == DataStatus.DEMO,
            provider_rank.get(c.id.split(":")[0], 9),
            0 if c.country else 1,
        ))
        # Merge cross-provider duplicates that share the same normalized artist name
        # (and either same country or one lacks country), preserving distinct homonyms
        # that have different non-empty countries.
        merged = []
        for cand in by_id:
            cname = normalize(cand.name)
            matched_group = None
            for existing in merged:
                if normalize(existing.name) != cname:
                    continue
                if existing.country and cand.country and existing.country != cand.country:
                    continue
                matched_group = existing
                break
            if matched_group is not None:
                # Merge cross-provider identifiers onto the canonical (highest-priority) candidate
                for k, v in cand.identifiers.items():
                    matched_group.identifiers.setdefault(k, v)
                if not matched_group.country and cand.country:
                    matched_group.country = cand.country
                if not matched_group.disambiguation and cand.disambiguation:
                    matched_group.disambiguation = cand.disambiguation
            else:
                merged.append(cand.model_copy(deep=True))

        # When we have an exact normalized match for the query, return only exact matches
        # (suppressing partial-name noise like "Travis Scott Burger" when searching "Travis Scott").
        exact = [c for c in merged if normalize(c.name) == normalized_query]
        return exact if exact else merged[:6]

    def saved_artists(self, limit: int = 50):
        """Return previously researched artists persisted in the local database."""
        items = []
        seen = set()
        for key, data in self.store.items("artist_profile", limit=limit):
            try:
                res = ResearchResult.model_validate(data)
            except ValidationError:
                continue
            p = res.profile
            if p.id in seen or p.id.startswith("demo:"):
                continue
            seen.add(p.id)
            items.append({
                "id": p.id,
                "name": p.name,
                "country": p.country,
                "target_country": p.target_country or "RO",
                "profile_status": p.profile_status,
                "genres": p.genres[:4],
                "collected_at": res.collected_at.isoformat() if res.collected_at else None,
            })
        return items

    @staticmethod
    def _search_live(name: str, live_providers: list[tuple[str, object]]) -> ArtistSearch:
        candidates, notices = [], []
        for label, provider in live_providers:
            try:
                candidates += provider.search(name)
            except ProviderError as err:
                notices.append(f"{label}: {err}")
            except (ValidationError, AttributeError, TypeError):
                notices.append(f"{label} returned an unreadable search payload.")
        deduped = list({candidate.id: candidate for candidate in candidates}.values())
        return ArtistSearch(candidates=deduped, notices=[] if deduped else notices[:3])

    # --- Cached lookup & research ---------------------------------------

    def cached(self, artist_id, country):
        data = self.store.get("artist_profile", self.profile_key(artist_id, country))
        return ResearchResult.model_validate({**data, "cached": True}) if data else None

    @staticmethod
    def profile_key(artist_id, country):
        return f"{artist_id}|{country}"

    def research(self, request: ResearchRequest, *, refresh=False):
        if not self.slots.acquire(timeout=0.1):
            raise ResearchBusy("All research slots are occupied")
        try:
            return self._research(request, refresh)
        finally:
            self.slots.release()

    def _research(self, request, refresh):
        artist_id = request.artist_id
        if not artist_id:
            if not request.name:
                raise ValueError("Provide an artist name or artist ID")
            search = self._search(request.name)
            exact = [candidate for candidate in search.candidates if normalize(candidate.name) == normalize(request.name)]
            if len(exact) != 1:
                if search.candidates:
                    raise IdentitySelectionRequired(exact or search.candidates)
                if search.notices and any(p is not None for p in (self.soundcharts, self.chartmetric, self.spotify, self.musicbrainz)):
                    raise ProviderError(search.notices[0], category="unavailable")
                raise KeyError("Unknown artist")
            artist_id = exact[0].id

        key = self.profile_key(artist_id, request.country)
        with self.locks[hash(("profile", key)) % len(self.locks)]:
            if not refresh and (previous := self.cached(artist_id, request.country)):
                is_static = artist_id.startswith(("demo:", "manual:"))
                needs_web = self.web is not None and "WebResearch" not in previous.providers_used
                same_day = previous.collected_at is not None and previous.collected_at.date() == datetime.now(UTC).date()
                if is_static or (same_day and previous.pipeline_revision == PROFILE_REVISION and not needs_web):
                    return previous
            prefix = artist_id.split(":")[0]
            provider_map = {
                "sc": self.soundcharts,
                "cm": self.chartmetric,
                "sp": self.spotify,
                "mb": self.musicbrainz,
                "demo": self.demo,
                "manual": self.manual,
            }
            provider = provider_map.get(prefix)
            if provider is None:
                if prefix == "demo":
                    raise KeyError("Unknown artist")
                raise ProviderError(
                    f"Provider for '{prefix}:' identities is not configured or offline mode is enabled.",
                    category="unavailable", provider=prefix,
                )

            try:
                artist = provider.profile(artist_id, request.country)
            except ProviderError as err:
                # Stale-cache fallback: never fail completely if we have a previous snapshot!
                stale_data, is_expired = self.store.get_stale("artist_profile", key)
                if stale_data is not None:
                    fallback = ResearchResult.model_validate({**stale_data, "cached": True, "stale": True})
                    fallback.notices = list(dict.fromkeys([
                        *fallback.notices,
                        f"Live refresh failed ({err}); showing cached snapshot.",
                    ]))
                    fallback.provider_errors[prefix] = str(err)
                    return fallback
                raise

            notices, usage, providers_used, provider_errors = [], {}, [provider.__class__.__name__.replace("Provider", "")], {}
            history_points: list[dict] = []
            if hasattr(provider, "pop_history"):
                history_points.extend(provider.pop_history())

            if artist.profile_status != DataStatus.DEMO:
                artist, notices, enriched_providers, enrich_errors, enrich_history = self._enrich(artist, refresh, usage)
                providers_used = list(dict.fromkeys(providers_used + enriched_providers))
                provider_errors.update(enrich_errors)
                history_points.extend(enrich_history)

            self._fill_missing(artist)
            self._persist_normalized(artist, history_points)

            missing = [mkey for mkey, unit in METRIC_UNITS.items() if not any(
                getattr(item, "metric", name) == mkey and item.value is not None
                for name, item in artist.metrics.items()
            )]
            if not artist.genres and not artist.subgenres:
                missing.append("genres")
            if not artist.appearances:
                missing.append("festival_appearances")
            for category in ("alias", "release", "collaboration", "chart_position", "popularity_trend", "social_indicator"):
                if not any(claim.category == category for claim in artist.catalog_claims):
                    missing.append(category)
            conflicts = find_conflicts(artist)
            result = ResearchResult(
                profile=artist,
                cached=False,
                stale=False,
                notices=notices,
                pipeline_revision=PROFILE_REVISION,
                collected_at=datetime.now(UTC),
                missing_fields=missing,
                conflicts=conflicts,
                provider_usage=usage,
                providers_used=providers_used,
                provider_errors=provider_errors,
            )
            self.store.put(
                "artist_profile", key, result.model_dump(mode="json"),
                ttl=300 if conflicts or "genres" in missing or any("unavailable" in n for n in notices) else PROFILE_TTL,
            )
            return result

    def _enrich(self, artist: ArtistProfile, refresh: bool, usage: dict):
        notices: list[str] = []
        providers_used: list[str] = []
        errors: dict[str, str] = {}
        history: list[dict] = []

        # Restore any previously stored cross-provider IDs from normalized DB
        saved_ids = self.store.get_provider_ids(artist.id)
        for prov_key, ext_id in saved_ids.items():
            artist.identifiers.setdefault(prov_key, ext_id)

        # 1. Soundcharts cross-enrichment when identity is linked
        if self.soundcharts is not None and not artist.id.startswith("sc:") and artist.identifiers.get("soundcharts"):
            linked = artist.model_copy(deep=True)
            try:
                self.soundcharts.enrich(linked)
                artist = linked
                providers_used.append("Soundcharts")
                history.extend(self.soundcharts.pop_history())
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError) as err:
                errors["Soundcharts"] = str(err)
                notices.append("Soundcharts enrichment is unavailable for this identity.")

        # 2. Chartmetric cross-enrichment when linked
        if self.chartmetric is not None and not artist.id.startswith("cm:") and artist.identifiers.get("chartmetric"):
            linked = artist.model_copy(deep=True)
            try:
                self.chartmetric.enrich(linked)
                artist = linked
                providers_used.append("Chartmetric")
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError) as err:
                errors["Chartmetric"] = str(err)
                notices.append("Chartmetric enrichment is unavailable for this identity.")

        # 3. Spotify cross-enrichment (followers, popularity, genres, image)
        if self.spotify is not None and not artist.id.startswith("sp:"):
            linked = artist.model_copy(deep=True)
            try:
                self.spotify.enrich(linked)
                artist = linked
                providers_used.append("Spotify")
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError) as err:
                errors["Spotify"] = str(err)
                notices.append("Spotify enrichment is unavailable for this identity.")

        # 4. Registered supplementary enrichers (YouTube, Last.fm, ListenBrainz, Ticketmaster)
        for label, provider in self.enrichers:
            try:
                artist = provider.enrich(artist.model_copy(deep=True))
                providers_used.append(label)
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError) as err:
                errors[label] = str(err)
                notices.append(f"{label} enrichment is unavailable for this identity.")

        # 5. Optional Firecrawl / Web Research supplement
        if self.web:
            enriched = artist.model_copy(deep=True)
            try:
                if self.web.enrich(enriched, refresh=refresh, usage=usage):
                    artist = enriched
                    providers_used.append("WebResearch")
                else:
                    notices.append("Web research found no supported observations on approved pages.")
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError, ValueError, ImportError) as err:
                errors["WebResearch"] = str(err)
                notices.append("Web research is temporarily unavailable.")

        return artist, notices, providers_used, errors, history

    def _persist_normalized(self, artist: ArtistProfile, extra_history: list[dict]):
        """Persist normalized artist record, cross-provider IDs, and append-only time-series metrics."""
        aliases = [c.value for c in artist.catalog_claims if c.category == "alias"]
        official_site = next((c.value for c in artist.catalog_claims if c.category == "official_link"), None)
        self.store.upsert_artist(
            artist.id,
            artist.name,
            aliases=aliases,
            country=artist.country,
            genres=list(dict.fromkeys([*artist.genres, *artist.subgenres])),
            official_website=official_site,
            image_url=str(artist.image.url) if artist.image else None,
            external_provider_ids=artist.identifiers,
        )
        rows = list(extra_history)
        for raw_key, item in artist.metrics.items():
            if item.value is None or item.status == DataStatus.DEMO:
                continue
            metric_name = getattr(item, "metric", raw_key)
            scope = getattr(item, "geographic_scope", "WORLD")
            rows.append({
                "provider": item.source.platform,
                "metric_name": metric_name,
                "raw_metric_name": raw_key,
                "metric_value": item.value,
                "metric_unit": item.unit,
                "geographic_scope": scope,
                "geographic_identifier": scope.split(":")[-1] if ":" in scope else None,
                "collected_at": item.timestamp.isoformat(),
                "source_published_at": item.published_on.isoformat() if getattr(item, "published_on", None) else None,
                "source_url": str(item.source.url) if item.source.url else None,
                "confidence": 0.9 if item.status == DataStatus.VERIFIED else 0.65,
                "data_type": getattr(item, "provenance_type", None) or (
                    "reported" if item.status in {DataStatus.VERIFIED, DataStatus.USER_PROVIDED} else "inferred"
                ),
                "metadata": {"period": getattr(item, "period", None)},
            })
        self.store.record_metrics(artist.id, rows)

    # --- Non-blocking background enrichment workflow --------------------

    def start_enrichment_job(self, request: ResearchRequest, *, refresh: bool = False) -> dict:
        artist_id = request.artist_id or f"pending:{normalize(request.name or 'unknown')}"
        job_id = str(uuid4())
        job = self.store.save_job(
            job_id, artist_id, request.country, "pending",
            progress_detail="Queued for multi-provider artist enrichment.",
        )

        def runner():
            self.store.save_job(job_id, artist_id, request.country, "collecting",
                                progress_detail="Collecting metadata and metrics across active providers.")
            try:
                res = self.research(request, refresh=refresh)
                state = "partially_completed" if res.provider_errors else "completed"
                self.store.save_job(
                    job_id, res.profile.id, request.country, state,
                    progress_detail=f"Collected from {', '.join(res.providers_used) or 'configured providers'}.",
                    providers_attempted=list(dict.fromkeys([*res.providers_used, *res.provider_errors.keys()])),
                    providers_succeeded=res.providers_used,
                    errors=res.provider_errors,
                )
            except Exception as err:
                self.store.save_job(
                    job_id, artist_id, request.country, "failed",
                    progress_detail=str(err),
                    errors={"orchestrator": str(err)},
                )

        threading.Thread(target=runner, daemon=True).start()
        return job

    def get_enrichment_job(self, job_id: str) -> dict | None:
        return self.store.get_job(job_id)

    @staticmethod
    def _fill_missing(artist: ArtistProfile):
        present = {getattr(item, "metric", key) for key, item in artist.metrics.items()}
        for metric, unit in METRIC_UNITS.items():
            if metric not in present:
                artist.metrics[metric] = observation(
                    metric, None, unit, DataSource(platform="CROWDOS", label="No supported observation"),
                    DataStatus.UNAVAILABLE, scope=f"Research target: {artist.target_country}",
                    period=None, excerpt=None, explanation="No applicable evidence was collected for this metric.",
                )


def find_conflicts(artist):
    groups = defaultdict(list)
    for name, evidence in artist.metrics.items():
        if isinstance(evidence, ArtistEvidence) and evidence.value is not None and evidence.period:
            key = tuple(map(normalize, (evidence.metric, evidence.source.platform, evidence.unit,
                                        evidence.period, evidence.geographic_scope)))
            groups[key].append((name, evidence.value))
    return {" | ".join(key): [name for name, _ in items] for key, items in groups.items()
            if len({value for _, value in items}) > 1}


def build_soundcharts(http: ProviderHttp) -> SoundchartsProvider | None:
    """Build Soundcharts provider from backend env vars only."""
    if os.getenv("CROWDOS_SOUNDCHARTS_APPROVED") == "0":
        return None
    client_id = os.getenv("SOUNDCHARTS_CLIENT_ID", "").strip()
    client_secret = os.getenv("SOUNDCHARTS_CLIENT_SECRET", "").strip()
    app_id = os.getenv("SOUNDCHARTS_APP_ID", "").strip()
    api_key = os.getenv("SOUNDCHARTS_API_KEY", "").strip()
    api_secret = os.getenv("SOUNDCHARTS_API_SECRET", "").strip()
    team_id = os.getenv("SOUNDCHARTS_TEAM_ID", "").strip() or None
    if client_id and client_secret:
        return SoundchartsProvider(http, client_id=client_id, client_secret=client_secret, team_id=team_id)
    if app_id and api_key:
        return SoundchartsProvider(http, app_id=app_id, api_key=api_key)
    if api_key and api_secret:
        return SoundchartsProvider(http, client_id=api_key, client_secret=api_secret, team_id=team_id)
    return None


def build_artist_service(store: ResearchStore):
    if os.getenv("CROWDOS_OFFLINE") == "1":
        return ArtistResearchService(
            store, None, None, ManualInputProvider(store),
        )
    ua = os.getenv("MUSICBRAINZ_USER_AGENT", "").strip()
    if not ua:
        contact = os.getenv("CROWDOS_RESEARCH_CONTACT", "").strip() or "https://github.com/OutOfToken/CROWDOS"
        ua = f"CROWDOS/0.3 (Team OutOfToken; {contact})"
    http = ProviderHttp(ua)

    soundcharts = build_soundcharts(http)

    chartmetric = None
    cm_token = os.getenv("CHARTMETRIC_API_TOKEN", "").strip()
    if cm_token:
        chartmetric = ChartmetricProvider(http, refresh_token=cm_token)

    spotify = None
    sp_id = os.getenv("SPOTIFY_CLIENT_ID", "").strip()
    sp_secret = os.getenv("SPOTIFY_CLIENT_SECRET", "").strip()
    if sp_id and sp_secret:
        spotify = SpotifyProvider(http, client_id=sp_id, client_secret=sp_secret)

    enrichers = []
    yt_key = os.getenv("YOUTUBE_API_KEY", "").strip()
    if yt_key:
        enrichers.append(("YouTube", YouTubeProvider(http, api_key=yt_key)))

    lastfm = os.getenv("LASTFM_API_KEY", "").strip()
    if lastfm and os.getenv("CROWDOS_LASTFM_APPROVED") != "0":
        enrichers.append(("Last.fm", LastFMProvider(http, lastfm)))

    enrichers.append(("ListenBrainz", ListenBrainzProvider(http)))

    ticketmaster = os.getenv("TICKETMASTER_API_KEY", "").strip()
    if ticketmaster and os.getenv("CROWDOS_TICKETMASTER_APPROVED") != "0":
        enrichers.append(("Ticketmaster", TicketmasterProvider(http, ticketmaster)))

    web = None
    key, model = os.getenv("OPENAI_API_KEY", "").strip(), os.getenv("OPENAI_MODEL", "").strip()
    base_url = os.getenv("OPENAI_BASE_URL", "").strip() or None
    path = os.getenv("CROWDOS_SITE_POLICIES", "").strip()
    if key and model and path:
        raw = json.loads((ROOT / path).read_text(encoding="utf-8"))
        policies = {host.lower(): SitePolicy.model_validate(policy) for host, policy in raw.items()}
        extraction = os.getenv("CROWDOS_RESEARCH_EXTRACTION_MODEL", "").strip()
        firecrawl = FirecrawlClient(store=store) if os.getenv("FIRECRAWL_API_KEY", "").strip() else None
        web = WebResearchProvider(http, PublicWebsiteProvider(http, store, policies), key, model, extraction, firecrawl, base_url=base_url)
    elif key and model and base_url:
        # Activate local OpenAI-compatible AI web research agent (e.g. Unsloth Studio)
        web = LocalAIWebResearcher(http, store, api_key=key, model=model, base_url=base_url)

    return ArtistResearchService(
        store,
        MusicBrainzProvider(http),
        None,
        ManualInputProvider(store),
        enrichers,
        web,
        soundcharts=soundcharts,
        chartmetric=chartmetric,
        spotify=spotify,
        http=http,
    )
