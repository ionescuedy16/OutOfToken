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
from backend.providers.web_research import WebResearchProvider
from backend.providers.website import PublicWebsiteProvider, SitePolicy
from backend.services.research_store import ResearchStore

ROOT = Path(__file__).resolve().parents[2]
PROFILE_TTL = 3600


class IdentitySelectionRequired(Exception):
    def __init__(self, candidates):
        self.candidates = candidates


class ResearchBusy(Exception):
    pass


class ArtistResearchService:
    def __init__(self, store, musicbrainz, demo, manual, enrichers=(), web=None):
        self.store = store
        self.musicbrainz = musicbrainz
        self.demo = demo
        self.manual = manual
        self.enrichers = enrichers
        self.web = web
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
        if self.musicbrainz is None:
            return ArtistSearch(
                candidates=self.manual.search(name) + self.demo.search(name),
                notices=["Offline demo mode · local and organizer records only."],
            )
        key = normalize(name)
        with self.locks[hash(("search", key)) % len(self.locks)]:
            data = self.store.get("artist_search", key)
            if data is None:
                try:
                    result = ArtistSearch(candidates=self.musicbrainz.search(name))
                except (ProviderError, ValidationError, AttributeError, TypeError):
                    result = ArtistSearch(candidates=[], notices=["MusicBrainz is temporarily unavailable."])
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
        ))
        return result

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
            provider = {"mb": self.musicbrainz, "demo": self.demo, "manual": self.manual}[artist_id.split(":")[0]]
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
            except (ProviderError, ValidationError, AttributeError, KeyError, TypeError, ImportError):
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
    contact = os.getenv("CROWDOS_RESEARCH_CONTACT", "").strip()
    http = ProviderHttp(f"CROWDOS/0.2 (Team OutOfToken{'; ' + contact if contact else ''})")
    enrichers = []
    lastfm = os.getenv("LASTFM_API_KEY", "").strip()
    if lastfm and os.getenv("CROWDOS_LASTFM_APPROVED") == "1":
        enrichers.append(("Last.fm", LastFMProvider(http, lastfm)))
    ticketmaster = os.getenv("TICKETMASTER_API_KEY", "").strip()
    if ticketmaster and os.getenv("CROWDOS_TICKETMASTER_APPROVED") == "1":
        enrichers.append(("Ticketmaster", TicketmasterProvider(http, ticketmaster)))

    web = None
    key, model = os.getenv("OPENAI_API_KEY", "").strip(), os.getenv("OPENAI_MODEL", "").strip()
    path = os.getenv("CROWDOS_SITE_POLICIES", "").strip()
    if key and model and path:
        raw = json.loads((ROOT / path).read_text(encoding="utf-8"))
        policies = {host.lower(): SitePolicy.model_validate(policy) for host, policy in raw.items()}
        extraction = os.getenv("CROWDOS_RESEARCH_EXTRACTION_MODEL", "").strip()
        web = WebResearchProvider(http, PublicWebsiteProvider(http, store, policies), key, model, extraction)
    return ArtistResearchService(
        store, MusicBrainzProvider(http), LocalDatasetProvider(ROOT / "data" / "artist_demo.json"),
        ManualInputProvider(store), enrichers, web,
    )
