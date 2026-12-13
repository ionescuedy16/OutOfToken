import json
import os
from datetime import UTC, datetime
from pathlib import Path
from threading import BoundedSemaphore, Lock

from pydantic import ValidationError

import time

from backend.models.contracts import ArtistEvidence, ArtistProfile, DataSource, DataStatus, HistoricalEvent
from backend.models.research import (
    ArtistSearch, METRIC_UNITS, ProviderHealthItem, ProviderStatus, ProviderStatusResponse,
    ResearchDiagnostics, ResearchRequest, ResearchResult, ResearchUsage,
)
from backend.providers.openai_research import build_openai_research, identity_evidence
from backend.services.artist_intelligence import build_intelligence
from backend.services.identity import IdentityStore, assess_identity, spotify_artist_id
from backend.services.research_budget import BudgetExceeded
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
from backend.services.artist_market import build_market, imported_market_metrics
from backend.services.market_history import MarketHistory
from backend.services.research_store import ResearchStore

ROOT = Path(__file__).resolve().parents[2]
PROFILE_TTL = 3600
MODES = ("quick", "ai", "hybrid", "local")
DEPTH_RANK = {"quick": 0, "standard": 1, "deep": 2}
STAGES = {
    "identify": "Identifying artist", "provider": "Retrieving Soundcharts data",
    "history": "Checking historical records", "research": "Researching Romanian audience",
    "validate": "Validating evidence", "build": "Building artist profile",
}
VALIDATION_FROM_CHECK = {
    "consistent": "provider_consistent", "conflict": "provider_conflict",
    "incompatible": "provider_unpaired", "provider_reported": "provider_unpaired",
}


def research_gaps(artist, archive_rows):
    """Local-market questions the structured providers left open, Romania-first."""
    country = artist.target_country or "RO"
    usable = [item for item in artist.metrics.values() if isinstance(item, ArtistEvidence) and item.value is not None
              and (item.provider_measurement is None or item.provider_measurement.check == "consistent"
                   or item.metric == "platform_listeners" and item.geographic_scope == "streaming_listeners:WORLD"
                   and item.provider_measurement.check == "provider_reported")]

    def has(metric, scope_prefix):
        return any(item.metric == metric and item.geographic_scope.startswith(scope_prefix) for item in usable)

    gaps = []
    if not (has("local_listener_reach", f"streaming_listeners:{country}")
            or has("geographic_audience_share", f"streaming_listeners:{country}")):
        gaps.append(f"nationwide streaming audience in {country}")
    if not has("city_listener_reach", f"streaming_listeners:{country}:"):
        gaps.append(f"city-level audience in {country}")
    if not has("chart_position", f"market:{country}"):
        gaps.append(f"{country} streaming chart positions")
    if not [item for item in artist.appearances if item.country == country] and not archive_rows:
        gaps.append(f"concerts and festival appearances in {country}")
    if not any(item.metric in {"concert_attendance", "unique_tickets_sold", "venue_capacity"} for item in usable):
        gaps.append(f"reported attendance, tickets sold and venue capacity for this artist's own {country} shows")
    if not artist.genres:
        gaps.append("genres and related local artists")
    if not has("platform_listeners", "streaming_listeners:WORLD"):
        gaps.append("dated worldwide monthly listeners for one streaming platform")
    if not has("age_demographic_share", f"streaming_listeners:{country}:"):
        gaps.append(f"documented listener demographics and audience geography for {country}")
    if not artist.intelligence or not artist.intelligence.facts:
        gaps.append("recent release and audience growth evidence; live format, set times and documented artist relationships")
    return gaps


class IdentitySelectionRequired(Exception):
    def __init__(self, candidates):
        self.candidates = candidates


class ResearchBusy(Exception):
    pass


class ArtistResearchService:
    def __init__(self, store, musicbrainz, demo, manual, enrichers=(), web=None, soundcharts=None,
                 history=None, market_csv=None, openai=None, default_mode="hybrid", default_depth="standard"):
        self.default_depth = default_depth if default_depth in {"quick", "standard", "deep"} else "standard"
        self.openai = openai
        self.default_mode = default_mode if default_mode in MODES else "hybrid"
        self.identities = IdentityStore(store)
        self.store = store
        self.musicbrainz = musicbrainz
        self.demo = demo
        self.manual = manual
        self.enrichers = enrichers
        self.web = web
        self.soundcharts = soundcharts
        self.history = history or MarketHistory(ROOT / "data")
        self.market_csv = market_csv
        self.slots = BoundedSemaphore(4)
        self.locks = [Lock() for _ in range(32)]

    def search(self, name, country="RO"):
        if not self.slots.acquire(timeout=0.1):
            raise ResearchBusy("All research slots are occupied")
        try:
            return self._search(name, country)
        finally:
            self.slots.release()

    def _search(self, name, country="RO"):
        if self.musicbrainz is None and self.soundcharts is None:
            return ArtistSearch(
                candidates=self.manual.search(name) + self.demo.search(name) + self.history.search(name),
                notices=["Offline demo mode · local and organizer records only."],
            )
        use_cache = os.getenv("CROWDOS_RESEARCH_CACHE", "0").strip() == "1"
        key = normalize(name)
        with self.locks[hash(("search", key)) % len(self.locks)]:
            data = self.store.get("artist_search", key) if use_cache else None
            if data is None:
                result = self._provider_search(name)
                if use_cache:
                    self.store.put(
                        "artist_search", key, result.model_dump(mode="json"),
                        ttl=120 if result.notices else 1800,
                    )
            else:
                result = ArtistSearch.model_validate(data)
        candidates = result.candidates + self.manual.search(name) + self.demo.search(name)
        exact = [candidate for candidate in candidates
                 if normalize(candidate.name) == key and candidate.status != DataStatus.DEMO]
        # Offer the archive record whenever no live candidate is from the festival country. It is a
        # separate identity; linking it to a live profile needs evidence (see services/identity.py).
        if not any(candidate.country == country for candidate in exact):
            candidates += self.history.search(name)
        confirmed = (self.identities.get(name, country) or {}).get("artist_id")
        result.candidates = list({candidate.id: candidate for candidate in candidates}.values())
        result.candidates.sort(key=lambda candidate: (
            candidate.id != confirmed, normalize(candidate.name) != key, candidate.status == DataStatus.DEMO,
            candidate.country != country, candidate.id.split(":")[0] != "sc",
        ))
        homonyms = [candidate for candidate in result.candidates
                    if normalize(candidate.name) == key and candidate.status != DataStatus.DEMO]
        if len(homonyms) > 1 and not confirmed:
            result.notices = [*result.notices, f"{len(homonyms)} artists share this name. Select and confirm "
                              "the identity before using its data; artists with the same name are never merged."]
        return result

    def confirm_identity(self, name, country, artist_id):
        """Persist an organizer-confirmed mapping and drop the cached profile so links are rebuilt."""
        self.identities.confirm(name, country, artist_id)
        self.store.put("artist_profile", self.profile_key(artist_id, country), {}, ttl=0)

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
        if not data:
            return None
        result = ResearchResult.model_validate({**data, "cached": True})
        profile_depth = (result.profile.intelligence.depth if result.requested_depth and result.profile.intelligence else
                         result.depth if result.usage or result.mode == "local" else "quick")
        self.attach_market(result.profile, depth=profile_depth)
        return result

    def provider_status(self) -> ProviderStatusResponse:
        offline = os.getenv("CROWDOS_OFFLINE") == "1"
        providers = [
            ProviderHealthItem(
                provider="Soundcharts",
                configured=self.soundcharts is not None,
                active=self.soundcharts is not None and not offline,
                role="commercial_primary",
                supported_metrics=["platform_listeners", "geographic_audience_share", "city_listener_reach", "age_demographic_share"],
                required_env=["CROWDOS_SOUNDCHARTS_APPROVED", "SOUNDCHARTS_APP_ID", "SOUNDCHARTS_API_KEY"],
            ),
            ProviderHealthItem(
                provider="OpenAI Web Research",
                configured=self.openai is not None,
                active=self.openai is not None and not offline,
                role="hybrid_web_research",
                supported_metrics=["chart_position", "concert_attendance", "platform_listeners", "appearances"],
                required_env=["OPENAI_API_KEY", "CROWDOS_OPENAI_MODEL"],
            ),
            ProviderHealthItem(
                provider=(
                    f"Local Researcher (DDGS + {self.web.model.model})"
                    if self.web is not None and getattr(self.web, "model", None) is not None
                    else "Local Researcher (DDGS + Local LLM)"
                ),
                configured=self.web is not None,
                active=self.web is not None and not offline,
                role="local_web_research",
                supported_metrics=["concert_attendance", "platform_listeners", "appearances"],
                required_env=["CROWDOS_SITE_POLICIES", "CROWDOS_LMSTUDIO_URL"],
            ),
            ProviderHealthItem(
                provider="MusicBrainz",
                configured=self.musicbrainz is not None,
                active=self.musicbrainz is not None and not offline,
                role="identity_catalog",
                supported_metrics=["identity", "genres", "releases"],
                required_env=[],
            ),
            ProviderHealthItem(
                provider="Romanian Festival Archive",
                configured=self.history is not None,
                active=self.history is not None,
                role="local_market_history",
                supported_metrics=["historical_appearances", "edition_context"],
                required_env=[],
            ),
        ]
        return ProviderStatusResponse(
            offline=offline,
            priority_order=[p.provider for p in providers],
            providers=providers,
        )

    def saved_artists(self) -> list[dict]:
        rows = self.store.list("artist_profile", limit=200)
        seen: dict[str, dict] = {}
        for row in rows:
            profile = row.get("profile") if isinstance(row, dict) and "profile" in row else row
            if not isinstance(profile, dict):
                continue
            artist_id = profile.get("id")
            if not artist_id:
                continue
            seen[artist_id] = {
                "id": artist_id,
                "name": profile.get("name", artist_id),
                "country": profile.get("country"),
                "genres": profile.get("genres", []),
                "profile_status": profile.get("profile_status", "UNAVAILABLE"),
                "updated_at": profile.get("updated_at"),
            }
        return sorted(seen.values(), key=lambda x: x.get("updated_at") or "", reverse=True)

    @staticmethod
    def profile_key(artist_id, country):
        return f"market-v2|{artist_id}|{country}"

    def research(self, request: ResearchRequest, *, refresh=False, progress=None):
        if not self.slots.acquire(timeout=0.1):
            raise ResearchBusy("All research slots are occupied")
        try:
            return self._research(request, refresh, progress or (lambda event: None))
        finally:
            self.slots.release()

    @staticmethod
    def _reusable(cached_mode, mode):
        return cached_mode == mode or mode == "quick" or mode == "hybrid" and cached_mode == "ai"

    def _resolve(self, request, emit):
        emit({"type": "stage", "stage": "identify", "label": STAGES["identify"]})
        if request.artist_id:
            return request.artist_id
        if request.spotify_url:
            spotify = spotify_artist_id(request.spotify_url)
            if spotify is None:
                raise ValueError("Enter a Spotify artist URL such as https://open.spotify.com/artist/<id>")
            if self.soundcharts is None:
                raise ProviderError("Spotify URL lookup needs Soundcharts credentials")
            return self.soundcharts.by_spotify(spotify).id
        if not request.name:
            raise ValueError("Provide an artist name or artist ID")
        mapping = self.identities.get(request.name, request.country)
        if mapping:
            return mapping["artist_id"]
        search = self._search(request.name, request.country)
        exact = [candidate for candidate in search.candidates if normalize(candidate.name) == normalize(request.name)]
        if len(exact) != 1:
            if search.candidates:
                raise IdentitySelectionRequired(exact or search.candidates)
            if search.notices and self.musicbrainz is not None:
                raise ProviderError(search.notices[0])
            raise KeyError("Unknown artist")
        return exact[0].id

    def _research(self, request, refresh, emit):
        started = time.monotonic()
        mode = request.mode or self.default_mode
        requested_depth = request.depth or self.default_depth
        depth = "quick" if mode == "quick" else requested_depth
        if depth == "quick" and mode in {"ai", "hybrid"}:
            mode = "quick"  # QUICK depth never spends AI budget.
        artist_id = self._resolve(request, emit)
        key = self.profile_key(artist_id, request.country)
        source_urls = [str(url) for url in request.source_urls]
        use_cache = os.getenv("CROWDOS_RESEARCH_CACHE", "0").strip() == "1"
        with self.locks[hash(("profile", key)) % len(self.locks)]:
            # By default (CROWDOS_RESEARCH_CACHE=0) always run fresh research so failed/partial runs never stick.
            if use_cache and not refresh and not source_urls and (previous := self.cached(artist_id, request.country)) \
                    and not any(p.status == "failed" for p in previous.providers) \
                    and self._reusable(previous.mode, mode) \
                    and DEPTH_RANK.get(previous.depth, 1) >= DEPTH_RANK[depth] \
                    and (mode not in {"ai", "hybrid"} or self.openai is None or previous.diagnostics is not None):
                previous.requested_depth = requested_depth
                previous.executed_depth = None  # The profile retains the depth of the cached evidence.
                previous.providers = [ProviderStatus(
                    stage="build", provider="SQLite cache", status="cached",
                    detail=f"Profile from {previous.mode.upper()} research at "
                           f"{previous.researched_at.isoformat(timespec='minutes') if previous.researched_at else 'an earlier run'}. "
                           "No provider or AI requests were made.",
                )]
                return previous
            stages, notices = [], []

            def record(stage, provider, status, detail="", since=None):
                stages.append(ProviderStatus(stage=stage, provider=provider, status=status, detail=detail[:400],
                                             duration_ms=int((time.monotonic() - since) * 1000) if since else 0))

            prefix = artist_id.split(":")[0]
            provider = {
                "sc": self.soundcharts, "mb": self.musicbrainz, "demo": self.demo, "manual": self.manual,
                "history": self.history,
            }[prefix]
            if provider is None:
                raise ProviderError("Live artist research is disabled in offline mode")
            label = {"sc": "Soundcharts", "mb": "MusicBrainz", "demo": "Demo dataset", "manual": "Organizer record",
                     "history": "Romanian festival archive"}[prefix]
            emit({"type": "stage", "stage": "provider", "label": STAGES["provider"] if prefix == "sc"
                  else f"Retrieving {label} data"})
            since = time.monotonic()
            artist = provider.profile(artist_id, request.country)
            if prefix == "sc" and not any(key.startswith("soundcharts_platform_listeners") for key in artist.metrics):
                record("provider", label, "partial", "Identity retrieved; streaming audience endpoints returned no data "
                       "(plan limits or a provider error). Missing values stay unavailable.", since)
            else:
                record("provider", label, "ok", "Identity and structured data retrieved", since)
            if request.spotify_url and (spotify := spotify_artist_id(request.spotify_url)):
                artist.identifiers.setdefault("spotify", spotify)
            if self.soundcharts is None and prefix != "sc" and mode != "local" and artist.profile_status != DataStatus.DEMO:
                record("provider", "Soundcharts", "not_configured", "Set CROWDOS_SOUNDCHARTS_APPROVED and credentials")
            usage, identity, diagnostics, executed_depth = None, None, None, "quick"
            if artist.profile_status == DataStatus.DEMO:
                if source_urls:
                    notices.append("Source URLs are not used for demo artists.")
            else:
                artist, more = self._enrich_structured(artist)
                notices += more
                emit({"type": "stage", "stage": "history", "label": STAGES["history"]})
                since = time.monotonic()
                identity = assess_identity(artist, self.history, self.identities)
                archive_rows = self.history.for_artist(artist, datetime.now(UTC).date())[0]
                listed = self.history.search(artist.name)
                if archive_rows:
                    record("history", "Romanian festival archive", "ok",
                           f"{len(archive_rows)} edition listing(s) linked ({artist.identifiers.get('crowdos_history_link')})", since)
                elif listed and not artist.id.startswith("history:"):
                    record("history", "Romanian festival archive", "partial",
                           "The archive lists this name, but it is not linked without identity evidence", since)
                    notices.append(f"The Romanian festival archive lists “{artist.name}”. It stays separate until the "
                                   "identity is confirmed or corroborated (related artists or cited sources).")
                else:
                    record("history", "Romanian festival archive", "ok", "No archive listings for this name", since)
                if mode in {"ai", "hybrid"}:
                    artist, usage, identity, diagnostics = self._openai_research(
                        artist, mode, refresh, listed, archive_rows, identity, record, notices, emit, depth)
                    if usage and not usage.cached:
                        executed_depth = depth
                elif mode == "local":
                    artist, more = self._local_research(artist, refresh, source_urls, record, emit)
                    notices += more
                    if any(stage.stage == "research" and stage.status == "ok" for stage in stages):
                        executed_depth = depth
                if source_urls and mode != "local":
                    notices.append("Source URLs are used by LOCAL mode only.")
            emit({"type": "stage", "stage": "validate", "label": STAGES["validate"]})
            self._label_validation(artist)
            emit({"type": "stage", "stage": "build", "label": STAGES["build"]})
            self._fill_missing(artist)
            self.attach_market(artist, depth=depth if usage else executed_depth)
            result = ResearchResult(
                profile=artist, cached=False, notices=list(dict.fromkeys(notices)), mode=mode, depth=depth,
                researched_at=datetime.now(UTC), duration_ms=int((time.monotonic() - started) * 1000),
                providers=stages, usage=usage, identity=identity, diagnostics=diagnostics,
                requested_depth=requested_depth, executed_depth=executed_depth,
            )
            degraded = (any(item.status in {"failed", "budget_blocked"} for item in stages)
                        or any("unavailable" in notice for notice in notices)
                        or diagnostics is not None and diagnostics.outcome in {"incomplete", "invalid_output"})
            self.store.put("artist_profile", key, result.model_dump(mode="json"), ttl=300 if degraded else PROFILE_TTL)
            return result

    def _openai_research(self, artist, mode, refresh, listed, archive_rows, identity, record, notices, emit, depth="standard"):
        if self.openai is None:
            record("research", "OpenAI web search", "not_configured", "Set OPENAI_API_KEY to enable cited web research")
            notices.append("OpenAI research is not configured; showing Soundcharts and archive evidence only.")
            return artist, None, identity, None
        gaps = research_gaps(artist, archive_rows)
        if identity.status == "uncertain":
            gaps.append("identity confirmation")
        if mode == "hybrid" and not gaps and depth != "deep":
            record("research", "OpenAI web search", "skipped", "Structured sources already cover the local market")
            return artist, None, identity, None
        emit({"type": "stage", "stage": "research", "label": STAGES["research"]
              if artist.target_country == "RO" else f"Researching {artist.target_country} audience"})
        context = {
            "known_festival_archive_listings": [
                f"An artist named {item.name} is listed in the Romanian festival archive "
                "(may or may not be this artist)" for item in listed][:3] + [
                f"{row.name} {row.edition_year} lineup lists this artist" for row in archive_rows][:8],
            "known_data_quality_warnings": [warning.message[:200] for warning in artist.data_quality_warnings][:4],
            "available_provider_evidence": [
                {"metric": item.metric, "value": item.value, "scope": item.geographic_scope, "period": item.period,
                 "platform": item.source.platform, "observed_on": item.timestamp.date().isoformat()}
                for item in artist.metrics.values() if isinstance(item, ArtistEvidence) and item.value is not None
                and item.metric in {"platform_listeners", "local_listener_reach", "covered_city_listener_reach", "chart_position"}
                and (item.provider_measurement is None or item.provider_measurement.check in {"consistent", "provider_reported"})
            ][:16],
        }
        since = time.monotonic()
        try:
            answer, urls, entry, cached = self.openai.research(artist, gaps, context, refresh=refresh, depth=depth)
        except BudgetExceeded as error:
            record("research", "OpenAI web search", "budget_blocked", str(error), since)
            notices.append(f"OpenAI research skipped: {error}.")
            return artist, None, identity, None
        except ProviderError as error:
            record("research", "OpenAI web search", "failed", str(error), since)
            notices.append(f"OpenAI research is temporarily unavailable: {error}. Partial results are shown.")
            return artist, None, identity, None
        enriched = artist.model_copy(deep=True)
        extracted = {key: len(getattr(answer, key)) for key in ("observations", "facts", "relationships", "labels", "appearances", "demand_signals")}
        diagnostics = ResearchDiagnostics(retrieved_sources=len(urls), extracted=extracted, outcome="no_candidates")
        if entry.get("invalid_rows"):
            diagnostics.rejected["invalid_schema_items"] = entry["invalid_rows"]
        _, warnings = self.openai.apply(enriched, answer, urls, diagnostics=diagnostics)
        enriched.data_quality_warnings += [item for item in warnings if item not in enriched.data_quality_warnings]
        verdict, claims = identity_evidence(answer, urls)
        identity = assess_identity(enriched, self.history, self.identities, ai_verdict=verdict, ai_claims=claims)
        if verdict == "different":
            notices.append("Cited sources describe a different artist with this name. AI findings were not merged.")
            artist.data_quality_warnings += [item for item in enriched.data_quality_warnings
                                             if item not in artist.data_quality_warnings]
            diagnostics.rejected["identity_conflict"] = sum(diagnostics.accepted.values())
            diagnostics.accepted = {key: 0 for key in diagnostics.accepted}
            diagnostics.outcome = "identity_conflict"
        else:
            artist = enriched
            if entry.get("status") in {"incomplete", "invalid_output"}:
                diagnostics.outcome = entry["status"]
            elif any(diagnostics.accepted.values()):
                diagnostics.outcome = "accepted"
            elif any(extracted.values()):
                diagnostics.outcome = "no_accepted_evidence"
        totals = self.openai.ledger.totals()
        usage = ResearchUsage(
            model=entry.get("model", self.openai.model), requests=0 if cached else 1,
            web_searches=entry.get("web_searches", 0), input_tokens=entry.get("input_tokens", 0),
            cached_input_tokens=entry.get("cached_input_tokens", 0), output_tokens=entry.get("output_tokens", 0),
            estimated_cost_usd=0 if cached else entry.get("cost_usd", 0), budget_usd=self.openai.ledger.budget_usd,
            spent_usd=totals["spent_usd"], cached=cached,
        )
        provider_status = ("cached" if cached else "ok" if diagnostics.outcome == "accepted" else
                           "failed" if diagnostics.outcome in {"incomplete", "invalid_output"}
                           and not any(diagnostics.accepted.values()) else "partial")
        record("research", "OpenAI web search", provider_status,
               f"{depth.upper()} · {len(urls)} retrieved sources · {sum(extracted.values())} candidates · "
               f"{sum(diagnostics.accepted.values())} accepted · {diagnostics.outcome.replace('_', ' ')}", since)
        if provider_status == "failed":
            notices.append("OpenAI returned incomplete or invalid structured research. Partial results are shown.")
        if answer.not_found:
            notices.append("Not found in cited sources: " + "; ".join(item[:80] for item in answer.not_found[:6]) + ".")
        return artist, usage, identity, diagnostics

    @staticmethod
    def _label_validation(artist):
        for key, item in artist.metrics.items():
            if not isinstance(item, ArtistEvidence) or item.validation_status:
                continue
            if item.value is None:
                item.validation_status = "unavailable"
            elif item.provider_measurement is not None:
                item.validation_status = VALIDATION_FROM_CHECK[item.provider_measurement.check]
            elif key.startswith("web_"):
                item.validation_status = "page_verbatim"
            elif item.status == DataStatus.USER_PROVIDED:
                item.validation_status = "organizer_dataset"
            else:
                item.validation_status = "provider_unpaired"

    def attach_market(self, artist, *, depth=None):
        if artist.profile_status != DataStatus.DEMO:
            artist.metrics.update(dict(imported_market_metrics(self.market_csv, artist)))
        events = [HistoricalEvent.model_validate(item) for item in self.store.list("historical_event", limit=1000)]
        artist.market = build_market(artist, self.history, events, datetime.now(UTC).date())
        build_intelligence(artist, depth=depth)

    def _enrich(self, artist, refresh, source_urls=()):
        """Structured enrichment plus the LOCAL pipeline (kept for existing callers and tests)."""
        artist, notices = self._enrich_structured(artist)
        artist, more = self._local_research(artist, refresh, source_urls, lambda *args, **kwargs: None,
                                            lambda event: None)
        return artist, notices + more

    def _enrich_structured(self, artist):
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
        return artist, notices

    def _local_research(self, artist, refresh, source_urls, record, emit):
        notices = []
        if not self.web:
            record("research", "Local Qwen pipeline", "not_configured",
                   "Set CROWDOS_SITE_POLICIES and start LM Studio for LOCAL mode")
            if source_urls:
                notices.append("Source URLs were not used: web research is off. Set CROWDOS_SITE_POLICIES.")
            return artist, notices
        emit({"type": "stage", "stage": "research", "label": "Researching with the local model"})
        since = time.monotonic()
        if self.web:
            enriched, notes = artist.model_copy(deep=True), []
            history, _, _, _ = self.history.for_artist(artist, datetime.now(UTC).date())
            enriched.appearances.extend(history)
            try:
                if self.web.enrich(enriched, refresh=refresh, source_urls=source_urls, notes=notes):
                    enriched.appearances = [item for item in enriched.appearances if item not in history]
                    artist = enriched
                    record("research", "Local Qwen pipeline", "ok", "Evidence extracted from approved pages", since)
                else:
                    notices.append("Web research found no supported observations on approved pages.")
                    record("research", "Local Qwen pipeline", "partial", "No supported observations", since)
            except ProviderError as error:
                # Provider messages are fixed strings without secrets, such as "LM Studio is not reachable".
                notices.append(f"Web research is temporarily unavailable: {error}")
                record("research", "Local Qwen pipeline", "failed", str(error), since)
            except (ValidationError, AttributeError, KeyError, TypeError, ImportError):
                notices.append("Web research is temporarily unavailable.")
                record("research", "Local Qwen pipeline", "failed", "Unexpected local pipeline error", since)
            notices += [note for note in dict.fromkeys(notes) if note not in notices]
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
    history = MarketHistory(ROOT / os.getenv("CROWDOS_FESTIVAL_HISTORY_DIR", "data"))
    regional_csv = os.getenv("CROWDOS_MARKET_OBSERVATIONS_CSV", "").strip()
    market_csv = ROOT / regional_csv if regional_csv else None
    if os.getenv("CROWDOS_OFFLINE") == "1":
        return ArtistResearchService(
            store, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(store),
            history=history, market_csv=market_csv,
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
    mode = os.getenv("CROWDOS_RESEARCH_MODE", "hybrid").strip().lower() or "hybrid"
    if mode not in MODES:
        raise ValueError(f"CROWDOS_RESEARCH_MODE must be one of: {', '.join(MODES)}")
    # The LOCAL pipeline is optional: it is built only when a site policy is configured.
    return ArtistResearchService(
        store, MusicBrainzProvider(http), LocalDatasetProvider(ROOT / "data" / "artist_demo.json"),
        ManualInputProvider(store), enrichers, build_web_research(http, store), soundcharts,
        history=history, market_csv=market_csv, openai=build_openai_research(store), default_mode=mode,
        default_depth=os.getenv("CROWDOS_RESEARCH_DEPTH", "standard").strip().lower() or "standard",
    )


def research_user_agent():
    # Publishers such as Wikimedia reject bot traffic without contact details.
    contact = os.getenv("CROWDOS_RESEARCH_CONTACT", "https://github.com/ionescuedy16/OutOfToken").strip()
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
    # Search may be "none": organizer URLs and Wikidata links still work without it.
    search = build_search_provider(http, store)
    model = build_local_model(http)
    if model is None:
        return None
    renderer = PlaywrightRenderer(http) if os.getenv("CROWDOS_PLAYWRIGHT", "0").strip() == "1" else None
    website = PublicWebsiteProvider(http, store, load_site_policies(path), renderer)
    languages = tuple(lang.strip().lower() for lang in os.getenv("CROWDOS_SEARCH_LANGUAGES", "ro,en").split(",") if lang.strip())
    unsupported = [lang for lang in languages if lang not in LANGUAGE_REGIONS]
    if unsupported or not languages:
        raise ValueError(f"CROWDOS_SEARCH_LANGUAGES supports: {', '.join(LANGUAGE_REGIONS)}")
    return WebResearchProvider(
        search, website, model, languages=languages,
        max_queries=int(os.getenv("CROWDOS_SEARCH_MAX_QUERIES", "8")),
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
