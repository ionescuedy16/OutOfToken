import json
import os
from pathlib import Path
from threading import BoundedSemaphore, Lock

from pydantic import ValidationError

from backend.models.contracts import ArtistProfile, DataSource, DataStatus
from backend.models.research import ArtistSearch, METRIC_UNITS, ResearchRequest, ResearchResult
from backend.providers.artists import (
    LastFMProvider, LocalDatasetProvider, ManualInputProvider, MusicBrainzProvider,
    TicketmasterProvider, normalize, observation,
)
from backend.providers.http import ProviderError, ProviderHttp
from backend.providers.local_model import build_local_model
from backend.providers.search import LANGUAGE_REGIONS, build_search_provider
from backend.providers.soundcharts import SoundchartsProvider
from backend.providers.web_research import WebResearchProvider
from backend.providers.website import PlaywrightRenderer, PublicWebsiteProvider, SitePolicy
from backend.services.research_store import ResearchStore

ROOT = Path(__file__).resolve().parents[2]
PROFILE_TTL = 3600


class IdentitySelectionRequired(Exception):
    def __init__(self, candidates):
        self.candidates = candidates


class ResearchBusy(Exception):
    pass


class ArtistResearchService:
    def __init__(self, store, musicbrainz, demo, manual, enrichers=(), web=None, soundcharts=None):
        self.store = store
        self.musicbrainz = musicbrainz
        self.demo = demo
        self.manual = manual
        self.enrichers = enrichers
        self.web = web
        self.soundcharts = soundcharts
        self.slots = BoundedSemaphore(4)
        self.locks = [Lock() for _ in range(32)]

    def search(self, name):
        if not self.slots.acquire(timeout=0.1):
            raise ResearchBusy("All research slots are occupied")
        try:
            return self._search(name)
        finally:
            self.slots.release()

    def _search(self, name):
        if self.musicbrainz is None and self.soundcharts is None:
            return ArtistSearch(
                candidates=self.manual.search(name) + self.demo.search(name),
                notices=["Offline demo mode · local and organizer records only."],
            )
        key = normalize(name)
        with self.locks[hash(("search", key)) % len(self.locks)]:
            data = self.store.get("artist_search", key)
            if data is None:
                result = self._provider_search(name)
                self.store.put(
                    "artist_search", key, result.model_dump(mode="json"),
                    ttl=120 if result.notices else 1800,
                )
            else:
                result = ArtistSearch.model_validate(data)
        candidates = result.candidates + self.manual.search(name) + self.demo.search(name)
        result.candidates = list({candidate.id: candidate for candidate in candidates}.values())
        result.candidates.sort(key=lambda candidate: (
            normalize(candidate.name) != key, candidate.status == DataStatus.DEMO,
            candidate.id.split(":")[0] != "sc",
        ))
        return result

    def _provider_search(self, name):
        """Query configured live providers in priority order, tolerating outages.

        Soundcharts is the configured music intelligence provider and is queried
        first. MusicBrainz resolves identity when Soundcharts is absent or does
        not match. A failure in one provider never blocks the others.
        """
        candidates, notices = [], []
        if self.soundcharts is not None:
            try:
                candidates += self.soundcharts.search(name)
            except (ProviderError, ValidationError, AttributeError, TypeError):
                notices.append("Soundcharts is temporarily unavailable.")
        if self.musicbrainz is not None:
            try:
                candidates += self.musicbrainz.search(name)
            except (ProviderError, ValidationError, AttributeError, TypeError):
                notices.append("MusicBrainz is temporarily unavailable.")
        deduped = list({candidate.id: candidate for candidate in candidates}.values())
        # Keep the outage notice only when no live candidate was resolved at all.
        return ArtistSearch(candidates=deduped, notices=[] if deduped else notices[:1])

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
                if search.notices and self.musicbrainz is not None:
                    raise ProviderError(search.notices[0])
                raise KeyError("Unknown artist")
            artist_id = exact[0].id

        key = self.profile_key(artist_id, request.country)
        with self.locks[hash(("profile", key)) % len(self.locks)]:
            if not refresh and (previous := self.cached(artist_id, request.country)):
                return previous
            provider = {
                "sc": self.soundcharts, "mb": self.musicbrainz, "demo": self.demo, "manual": self.manual,
            }[artist_id.split(":")[0]]
            if provider is None:
                raise ProviderError("Live artist research is disabled in offline mode")
            artist = provider.profile(artist_id, request.country)
            notices = []
            if artist.profile_status != DataStatus.DEMO:
                artist, notices = self._enrich(artist, refresh)
            self._fill_missing(artist)
            result = ResearchResult(profile=artist, cached=False, notices=notices)
            self.store.put(
                "artist_profile", key, result.model_dump(mode="json"),
                ttl=300 if any("unavailable" in notice for notice in notices) else PROFILE_TTL,
            )
            return result

    def _enrich(self, artist, refresh):
        notices = []
        # A native Soundcharts identity already carries its own audience data.
        # Enrich a non-Soundcharts identity only when it links to a Soundcharts UUID.
        if self.soundcharts is not None and not artist.id.startswith("sc:") and artist.identifiers.get("soundcharts"):
            linked = artist.model_copy(deep=True)
            try:
                self.soundcharts.enrich(linked)
                artist = linked
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError):
                notices.append("Soundcharts enrichment is unavailable for this identity.")
        for label, provider in self.enrichers:
            try:
                artist = provider.enrich(artist.model_copy(deep=True))
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError):
                notices.append(f"{label} enrichment is unavailable for this identity.")
        if self.web:
            enriched = artist.model_copy(deep=True)
            try:
                if self.web.enrich(enriched, refresh=refresh):
                    artist = enriched
                else:
                    notices.append("Web research found no supported observations on approved pages.")
            except ProviderError as error:
                # Provider messages are fixed strings without secrets, such as "LM Studio is not reachable".
                notices.append(f"Web research is temporarily unavailable: {error}")
            except (ValidationError, AttributeError, KeyError, TypeError, ImportError):
                notices.append("Web research is temporarily unavailable.")
        return artist, notices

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


def build_artist_service(store: ResearchStore):
    if os.getenv("CROWDOS_OFFLINE") == "1":
        return ArtistResearchService(
            store, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(store),
        )
    http = ProviderHttp(research_user_agent())
    enrichers = []
    soundcharts = build_soundcharts(http)
    lastfm = os.getenv("LASTFM_API_KEY", "").strip()
    if lastfm and os.getenv("CROWDOS_LASTFM_APPROVED") == "1":
        enrichers.append(("Last.fm", LastFMProvider(http, lastfm)))
    ticketmaster = os.getenv("TICKETMASTER_API_KEY", "").strip()
    if ticketmaster and os.getenv("CROWDOS_TICKETMASTER_APPROVED") == "1":
        enrichers.append(("Ticketmaster", TicketmasterProvider(http, ticketmaster)))
    return ArtistResearchService(
        store, MusicBrainzProvider(http), LocalDatasetProvider(ROOT / "data" / "artist_demo.json"),
        ManualInputProvider(store), enrichers, build_web_research(http, store), soundcharts,
    )


def research_user_agent():
    # Publishers such as Wikimedia reject bot traffic without contact details.
    contact = os.getenv("CROWDOS_RESEARCH_CONTACT", "").strip()
    return f"CROWDOS/0.2 (Team OutOfToken{'; ' + contact if contact else ''})"


def load_site_policies(path):
    raw = json.loads((ROOT / path).read_text(encoding="utf-8"))
    return {host.lower(): SitePolicy.model_validate(policy) for host, policy in raw.items()}


def build_web_research(http, store):
    """Build keyless web research: configured search, approved pages, LM Studio extraction.

    Requires CROWDOS_SITE_POLICIES. Search defaults to DDGS with the backends in
    CROWDOS_DDGS_BACKENDS; extraction defaults to qwen/qwen3.5-4b on LM Studio's
    loopback server. Invalid configuration raises at startup.
    """
    path = os.getenv("CROWDOS_SITE_POLICIES", "").strip()
    if not path or os.getenv("CROWDOS_WEB_RESEARCH", "1").strip() == "0":
        return None
    search = build_search_provider(http, store)
    model = build_local_model(http)
    if search is None or model is None:
        return None
    renderer = PlaywrightRenderer(http) if os.getenv("CROWDOS_PLAYWRIGHT", "0").strip() == "1" else None
    website = PublicWebsiteProvider(http, store, load_site_policies(path), renderer)
    languages = tuple(lang.strip().lower() for lang in os.getenv("CROWDOS_SEARCH_LANGUAGES", "ro,en").split(",") if lang.strip())
    unsupported = [lang for lang in languages if lang not in LANGUAGE_REGIONS]
    if unsupported or not languages:
        raise ValueError(f"CROWDOS_SEARCH_LANGUAGES supports: {', '.join(LANGUAGE_REGIONS)}")
    return WebResearchProvider(
        search, website, model, languages=languages,
        max_queries=int(os.getenv("CROWDOS_SEARCH_MAX_QUERIES", "6")),
        max_pages=int(os.getenv("CROWDOS_RESEARCH_MAX_PAGES", "4")),
        page_chars=int(os.getenv("CROWDOS_LOCAL_MODEL_PAGE_CHARS", "3000")),
    )


def build_soundcharts(http):
    """Build the Soundcharts provider when approved credentials are configured.

    Credentials come from the backend process environment only. Access-token
    credentials (client_id/client_secret) are preferred; legacy app-id/api-key
    headers are supported for existing keys. Activation requires explicit
    operator approval of the Soundcharts terms, mirroring the other providers.
    """
    if os.getenv("CROWDOS_SOUNDCHARTS_APPROVED") != "1":
        return None
    client_id = os.getenv("SOUNDCHARTS_CLIENT_ID", "").strip()
    client_secret = os.getenv("SOUNDCHARTS_CLIENT_SECRET", "").strip()
    app_id = os.getenv("SOUNDCHARTS_APP_ID", "").strip()
    api_key = os.getenv("SOUNDCHARTS_API_KEY", "").strip()
    team_id = os.getenv("SOUNDCHARTS_TEAM_ID", "").strip() or None
    if client_id and client_secret:
        return SoundchartsProvider(http, client_id=client_id, client_secret=client_secret, team_id=team_id)
    if app_id and api_key:
        return SoundchartsProvider(http, app_id=app_id, api_key=api_key)
    return None
