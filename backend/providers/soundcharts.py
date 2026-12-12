"""Soundcharts artist intelligence provider.

Official documentation:
- Authorization: https://developers.soundcharts.com/api/authorization
- API reference: https://doc.api.soundcharts.com/api/v2/doc

Authentication supports two documented methods (read from backend env only):
- Access token (recommended): client credentials exchanged for a short-lived bearer token.
- Legacy API key: ``x-app-id`` and ``x-api-key`` headers.

Integrated from ``origin/feature/soundchart`` and extended to also collect:
- Historical Spotify monthly listener snapshots (time-series)
- Spotify popularity score (0-100)
- Cross-platform current stats (Spotify followers, YouTube, Instagram, TikTok)
- Audience demographics report when permitted by the active subscription plan
"""

import base64
import json
import threading
import time
from datetime import UTC, datetime

from pydantic import ValidationError

from backend.models.contracts import ArtistImage, DataSource, DataStatus
from backend.models.research import ArtistCandidate
from backend.providers.artists import observation, profile_from_candidate, unique_strings
from backend.providers.http import ProviderError, RequestBudget

API_HOST = "customer.api.soundcharts.com"
API_BASE = f"https://{API_HOST}"
TOKEN_URL = "https://account.soundcharts.com/oauth/token"
TOKEN_HOST = "account.soundcharts.com"
STREAMING_PLATFORM = "spotify"
SPOTIFY_PERIOD = "Spotify monthly snapshot"
MAX_SIMILAR = 25


def _as_count(value):
    """Return a nonnegative whole number, or None when unusable. Never zero-fills."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value in (float("inf"), float("-inf")) or value < 0:
        return None
    whole = int(value)
    return whole if whole == value else None


def _as_float(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value in (float("inf"), float("-inf")) or value < 0:
        return None
    return float(value)


def _valid_country(value):
    if isinstance(value, str):
        text = value.strip().upper()
        if len(text) == 2 and text.isalpha():
            return text
    return None


class SoundchartsProvider:
    """Read-only adapter over the Soundcharts v2 API."""

    name = "Soundcharts"
    host = API_HOST

    def __init__(self, http, *, app_id=None, api_key=None, client_id=None, client_secret=None, team_id=None):
        self.http = http
        self.app_id = app_id
        self.api_key = api_key
        self.client_id = client_id
        self.client_secret = client_secret
        self.team_id = team_id
        self._token = None
        self._token_expiry = 0.0
        self._token_lock = threading.Lock()
        self._last_history: list[dict] = []

    # --- authentication -------------------------------------------------

    def _auth_headers(self, budget):
        """Return request headers. Prefers access tokens; falls back to legacy keys."""
        if self.client_id and self.client_secret:
            return {"Authorization": f"Bearer {self._access_token(budget)}"}
        if self.app_id and self.api_key:
            return {"x-app-id": self.app_id, "x-api-key": self.api_key}
        raise ProviderError("Soundcharts credentials are not configured", category="auth_error", provider=self.name)

    def _access_token(self, budget):
        with self._token_lock:
            if self._token and time.monotonic() < self._token_expiry:
                return self._token
            basic = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode("ascii")
            form = {"grant_type": "client_credentials"}
            if self.team_id:
                form["team_id"] = self.team_id
            try:
                raw = self.http.fetch(
                    "POST", TOKEN_URL, key=TOKEN_HOST, budget=budget, timeout=15, attempts=2,
                    headers={"Authorization": f"Basic {basic}", "Accept": "application/json"},
                    data=form, content_types={"application/json"},
                )
                data = json.loads(raw)
            except (ValueError, TypeError):
                raise ProviderError(
                    "Soundcharts token response was not valid JSON",
                    category="invalid_response", provider=self.name,
                ) from None
            token = data.get("access_token") if isinstance(data, dict) else None
            if not isinstance(token, str) or not token:
                raise ProviderError(
                    "Soundcharts did not return an access token",
                    category="auth_error", provider=self.name,
                )
            lifetime = data.get("expires_in")
            lifetime = float(lifetime) if isinstance(lifetime, (int, float)) else 3600.0
            self._token = token
            self._token_expiry = time.monotonic() + max(0.0, lifetime - 60) if lifetime > 0 else 0.0
            return token

    def _get(self, path, budget, *, params=None):
        try:
            raw = self.http.fetch(
                "GET", f"{API_BASE}{path}", key=API_HOST, budget=budget, timeout=15,
                params=params, headers={**self._auth_headers(budget), "Accept": "application/json"},
                content_types={"application/json"}, max_bytes=2_000_000,
            )
            data = json.loads(raw)
        except (ValueError, TypeError):
            raise ProviderError(
                "Soundcharts returned invalid JSON", category="invalid_response", provider=self.name
            ) from None
        if not isinstance(data, dict):
            raise ProviderError(
                "Soundcharts returned an unexpected payload", category="invalid_response", provider=self.name
            )
        if data.get("errors"):
            raise ProviderError(
                "Soundcharts reported an error for the request", category="invalid_response", provider=self.name
            )
        return data

    # --- search and identity -------------------------------------------

    def search(self, name):
        return self._search(name, RequestBudget(4))

    def _search(self, name, budget):
        term = name.strip()
        if not term:
            return []
        data = self._get(f"/api/v2/artist/search/{_segment(term)}", budget, params={"offset": 0, "limit": 16})
        raw_items = [item for item in (data.get("items") or []) if isinstance(item, dict)]
        # Drop long_tail duplicate/impostor entries when established artists match the query
        has_established = any(
            _CAREER_RANK.get(_career_stage(item) or "", 5) < 5 for item in raw_items
        )
        if has_established:
            filtered = [item for item in raw_items if _CAREER_RANK.get(_career_stage(item) or "", 5) < 5]
        else:
            filtered = raw_items
        filtered.sort(key=lambda item: (
            _CAREER_RANK.get(_career_stage(item) or "", 5),
            0 if _valid_country(item.get("countryCode")) else 1,
        ))
        candidates = []
        for item in filtered[:6]:
            candidate = self._candidate(item)
            if candidate is not None:
                candidates.append(candidate)
        return candidates

    @staticmethod
    def _candidate(item):
        if not isinstance(item, dict):
            return None
        uuid = item.get("uuid")
        name = item.get("name")
        if not isinstance(uuid, str) or not isinstance(name, str) or not name.strip():
            return None
        artist_id = f"sc:{uuid.strip().lower()}"
        try:
            return ArtistCandidate(
                id=artist_id, name=name.strip(),
                country=_valid_country(item.get("countryCode")),
                kind=item.get("type") if isinstance(item.get("type"), str) else None,
                disambiguation=_candidate_context(item),
                identifiers={"soundcharts": uuid.strip().lower()},
                source=DataSource(
                    platform="Soundcharts",
                    url=f"https://app.soundcharts.com/app/artist/{uuid.strip().lower()}/overview",
                    label="Soundcharts artist record",
                ),
                status=DataStatus.VERIFIED,
            )
        except ValidationError:
            return None

    # --- full profile ---------------------------------------------------

    def profile(self, artist_id, target_country):
        uuid = _soundcharts_uuid(artist_id)
        budget = RequestBudget(24)
        meta = self._get(f"/api/v2.9/artist/{uuid}", budget)
        obj = meta.get("object") if isinstance(meta.get("object"), dict) else meta
        returned = obj.get("uuid") if isinstance(obj, dict) else None
        if isinstance(returned, str) and returned.strip().lower() != uuid:
            raise ProviderError("Soundcharts returned a different identity", category="invalid_response", provider=self.name)
        candidate = self._candidate({**obj, "uuid": uuid}) if isinstance(obj, dict) else None
        if candidate is None:
            raise ProviderError("Soundcharts returned no usable identity", category="invalid_response", provider=self.name)
        if candidate.id != artist_id:
            raise ProviderError("Soundcharts returned a different identity", category="invalid_response", provider=self.name)
        artist = profile_from_candidate(candidate, target_country)
        self._apply_metadata(artist, obj)
        self.enrich(artist, budget=budget)
        return artist

    def enrich(self, artist, *, budget=None):
        """Attach Soundcharts observations to an existing profile in place."""
        uuid = artist.identifiers.get("soundcharts")
        if not uuid:
            return artist
        budget = budget or RequestBudget(20)
        self._last_history = []
        source = _artist_source(uuid)
        if source not in artist.sources:
            artist.sources.append(source)
        self._apply_streaming(artist, uuid, source, budget)
        self._apply_youtube_streaming(artist, uuid, source, budget)
        self._apply_platform_audiences(artist, uuid, source, budget)
        self._apply_popularity(artist, uuid, source, budget)
        self._apply_demographics(artist, uuid, source, budget)
        self._apply_similar(artist, uuid, source, budget)
        return artist

    def pop_history(self) -> list[dict]:
        """Return and clear historical snapshots collected during the last enrich()."""
        items = list(self._last_history)
        self._last_history = []
        return items

    def _apply_metadata(self, artist, obj):
        if not isinstance(obj, dict):
            return
        genres = []
        for genre in obj.get("genres") or []:
            if isinstance(genre, dict) and isinstance(genre.get("root"), str):
                genres.append(genre["root"])
            elif isinstance(genre, str):
                genres.append(genre)
        if genres:
            artist.genres = unique_strings(artist.genres + genres)
        subgenres = []
        for genre in obj.get("genres") or []:
            if isinstance(genre, dict):
                subgenres.extend(sub for sub in (genre.get("sub") or []) if isinstance(sub, str))
        if subgenres:
            artist.subgenres = unique_strings(artist.subgenres + subgenres)
        if artist.country is None:
            country = _valid_country(obj.get("countryCode"))
            if country is None and isinstance(obj.get("country"), dict):
                country = _valid_country(obj["country"].get("code"))
            if country is not None:
                artist.country = country
        image_url = obj.get("imageUrl")
        if artist.image is None and isinstance(image_url, str) and image_url.startswith("https://"):
            try:
                artist.image = ArtistImage(
                    url=image_url,
                    credit="Soundcharts artist catalog",
                    rights="Provided via Soundcharts API",
                )
            except ValidationError:
                pass

    def _apply_streaming(self, artist, uuid, source, budget):
        """Spotify monthly listeners with country, city, and historical series."""
        items = self._items(f"/api/v2/artist/{uuid}/streaming/{STREAMING_PLATFORM}", budget, limit=12)
        if not items:
            items = self._items(f"/api/v2/artist/{uuid}/streaming/{STREAMING_PLATFORM}/listening", budget, limit=12)
        if not items:
            return
        # Record historical points for time-series storage
        for row in items:
            observed = _parse_date(row.get("date"))
            total = _as_count(row.get("value"))
            if observed and total is not None:
                self._last_history.append({
                    "provider": "Soundcharts",
                    "metric_name": "spotify_monthly_listeners",
                    "raw_metric_name": "streaming.spotify.value",
                    "metric_value": total,
                    "metric_unit": "listeners",
                    "geographic_scope": "streaming_listeners:WORLD",
                    "geographic_identifier": "WORLD",
                    "collected_at": observed.isoformat(),
                    "source_published_at": observed.isoformat(),
                    "source_url": str(source.url) if source.url else None,
                    "confidence": 0.95,
                    "data_type": "reported",
                    "metadata": {"platform": "spotify"},
                })
        latest = max(items, key=lambda item: str(item.get("date") or ""))
        observed = _parse_date(latest.get("date")) or datetime.now(UTC)
        day = observed.date().isoformat()
        total = _as_count(latest.get("value"))
        if total is not None:
            # Keep soundcharts_platform_listeners for forecast_evidence compatibility
            # and also expose explicit spotify_monthly_listeners metric.
            artist.metrics["soundcharts_platform_listeners"] = observation(
                "platform_listeners", total, "listeners", source, DataStatus.VERIFIED,
                scope="streaming_listeners:WORLD", period=SPOTIFY_PERIOD,
                excerpt=f"Spotify monthly listeners on {day}: {total}",
                explanation="Soundcharts Spotify monthly listener total for the selected artist UUID. "
                            "Listeners are a streaming audience, not festival ticket buyers.",
                timestamp=observed,
            )
            artist.metrics["spotify_monthly_listeners"] = observation(
                "spotify_monthly_listeners", total, "listeners", source, DataStatus.VERIFIED,
                scope="streaming_listeners:WORLD", period=SPOTIFY_PERIOD,
                excerpt=f"Spotify monthly listeners on {day}: {total}",
                explanation="Soundcharts Spotify monthly listener count (rolling 28-day window).",
                timestamp=observed,
            )
        target = artist.target_country
        for row in (latest.get("countryPlots") or [])[:60]:
            country = _valid_country(row.get("countryCode")) if isinstance(row, dict) else None
            listeners = _as_count(row.get("value")) if country else None
            if listeners is None:
                continue
            artist.metrics[f"soundcharts_local_{country}"] = observation(
                "local_listener_reach", listeners, "listeners", source, DataStatus.VERIFIED,
                scope=f"streaming_listeners:{country}", period=SPOTIFY_PERIOD,
                excerpt=f"Spotify monthly listeners in {country} on {day}: {listeners}",
                explanation="Soundcharts country-level Spotify listener count for the selected artist UUID. "
                            "Soundcharts lists top countries only; an absent country is unknown, not zero.",
                timestamp=observed,
            )
            if total:
                share = round(100 * listeners / total, 4)
                artist.metrics[f"soundcharts_geo_{country}"] = observation(
                    "geographic_audience_share", share, "percent", source, DataStatus.ESTIMATED,
                    scope=f"streaming_listeners:{country}", period=SPOTIFY_PERIOD,
                    excerpt=f"{listeners} of {total} Spotify monthly listeners in {country} on {day} ({share:g}%)",
                    explanation="Share computed by CROWDOS from two Soundcharts fields of the same snapshot.",
                    timestamp=observed,
                )
        cities = [row for row in (latest.get("cityPlots") or []) if isinstance(row, dict)]
        kept = [row for row in cities if _valid_country(row.get("countryCode")) == target] + cities[:10]
        for row in kept:
            country = _valid_country(row.get("countryCode"))
            city = row.get("cityName")
            listeners = _as_count(row.get("value"))
            if country is None or not isinstance(city, str) or not city.strip() or listeners is None:
                continue
            city = city.strip()[:80]
            key = f"soundcharts_city_{country}_{city}"
            if key in artist.metrics:
                continue
            artist.metrics[key] = observation(
                "city_listener_reach", listeners, "listeners", source, DataStatus.VERIFIED,
                scope=f"streaming_listeners:{country}:{city}", period=SPOTIFY_PERIOD,
                excerpt=f"Spotify monthly listeners in {city}, {country} on {day}: {listeners}",
                explanation="Soundcharts city-level Spotify listener count (top cities only).",
                timestamp=observed,
            )

    def _apply_youtube_streaming(self, artist, uuid, source, budget):
        """YouTube country/city view breakdowns (strictly separate from Spotify monthly listeners)."""
        items = self._items(f"/api/v2/artist/{uuid}/streaming/youtube", budget, limit=1)
        if not items:
            return
        latest = items[0]
        observed = _parse_date(latest.get("date")) or datetime.now(UTC)
        day = observed.date().isoformat()
        total = _as_count(latest.get("value"))
        target = artist.target_country
        for row in (latest.get("countryPlots") or [])[:60]:
            country = _valid_country(row.get("countryCode")) if isinstance(row, dict) else None
            views = _as_count(row.get("value")) if country else None
            if views is None:
                continue
            artist.metrics[f"soundcharts_youtube_local_{country}"] = observation(
                "youtube_country_views", views, "views", source, DataStatus.VERIFIED,
                scope=f"youtube_views:{country}", period=f"YouTube streaming snapshot on {day}",
                excerpt=f"YouTube views in {country} on {day}: {views}",
                explanation="Soundcharts country-level YouTube view count (separate from Spotify monthly listeners).",
                timestamp=observed,
            )
            if total:
                share = round(100 * views / total, 4)
                artist.metrics[f"soundcharts_youtube_geo_{country}"] = observation(
                    "youtube_geographic_share", share, "percent", source, DataStatus.ESTIMATED,
                    scope=f"youtube_views:{country}", period=f"YouTube streaming snapshot on {day}",
                    excerpt=f"{views} of {total} YouTube views in {country} on {day} ({share:g}%)",
                    explanation="Share computed by CROWDOS from two Soundcharts YouTube fields of the same snapshot.",
                    timestamp=observed,
                )
        cities = [row for row in (latest.get("cityPlots") or []) if isinstance(row, dict)]
        kept = [row for row in cities if _valid_country(row.get("countryCode")) == target] + cities[:10]
        for row in kept:
            country = _valid_country(row.get("countryCode"))
            city = row.get("cityName")
            views = _as_count(row.get("value"))
            if country is None or not isinstance(city, str) or not city.strip() or views is None:
                continue
            city = city.strip()[:80]
            key = f"soundcharts_youtube_city_{country}_{city}"
            if key in artist.metrics:
                continue
            artist.metrics[key] = observation(
                "youtube_city_views", views, "views", source, DataStatus.VERIFIED,
                scope=f"youtube_views:{country}:{city}", period=f"YouTube streaming snapshot on {day}",
                excerpt=f"YouTube views in {city}, {country} on {day}: {views}",
                explanation="Soundcharts city-level YouTube view count (top cities only).",
                timestamp=observed,
            )

    def _apply_platform_audiences(self, artist, uuid, source, budget):
        """Fetch per-platform audience counts via /audience/{platform}, falling back to /current/stats."""
        platform_specs = (
            ("spotify", [("followerCount", "spotify_followers", "followers", "Spotify followers")]),
            ("youtube", [
                ("followerCount", "youtube_subscribers", "subscribers", "YouTube subscribers"),
                ("viewCount", "youtube_total_views", "views", "YouTube channel views"),
            ]),
            ("instagram", [("followerCount", "instagram_followers", "followers", "Instagram followers")]),
            ("tiktok", [("followerCount", "tiktok_followers", "followers", "TikTok followers")]),
        )
        got_any = False
        for platform, fields in platform_specs:
            items = self._items(f"/api/v2/artist/{uuid}/audience/{platform}", budget, limit=1)
            if not items:
                continue
            latest = items[0]
            observed = _parse_date(latest.get("date")) or datetime.now(UTC)
            day = observed.date().isoformat()
            for raw_field, metric_name, unit, label in fields:
                val = _as_count(latest.get(raw_field))
                if val is None:
                    continue
                got_any = True
                artist.metrics[f"soundcharts_{metric_name}"] = observation(
                    metric_name, val, unit, source, DataStatus.VERIFIED,
                    scope=f"{platform}:WORLD",
                    period=f"Soundcharts snapshot on {day}",
                    excerpt=f"{label} on {day}: {val}",
                    explanation=f"Direct Soundcharts {label} metric. Separate from Spotify monthly listeners.",
                    timestamp=observed,
                )
        if not got_any:
            self._apply_current_stats(artist, uuid, source, budget)

    def _apply_current_stats(self, artist, uuid, source, budget):
        """Fetch cross-platform social/follower counts when available on the plan."""
        try:
            data = self._get(f"/api/v2/artist/{uuid}/current/stats", budget)
        except ProviderError:
            return
        stats = data.get("object") if isinstance(data.get("object"), dict) else data
        if not isinstance(stats, dict):
            return
        now = datetime.now(UTC)
        day = now.date().isoformat()
        # Map distinct platforms strictly to their own normalized metric names.
        platform_specs = (
            ("spotify", "followers", "spotify_followers", "followers", "Spotify followers"),
            ("youtube", "followers", "youtube_subscribers", "subscribers", "YouTube subscribers"),
            ("youtube", "views", "youtube_total_views", "views", "YouTube channel views"),
            ("tiktok", "followers", "tiktok_followers", "followers", "TikTok followers"),
            ("instagram", "followers", "instagram_followers", "followers", "Instagram followers"),
        )
        for platform, field, metric_name, unit, label in platform_specs:
            section = stats.get(platform)
            if not isinstance(section, dict):
                continue
            val = _as_count(section.get(field))
            if val is None:
                continue
            artist.metrics[f"soundcharts_{metric_name}"] = observation(
                metric_name, val, unit, source, DataStatus.VERIFIED,
                scope=f"{platform}:WORLD",
                period=f"Soundcharts snapshot as of {day}",
                excerpt=f"{label} on {day}: {val}",
                explanation=f"Direct Soundcharts {label} metric. Separate from Spotify monthly listeners.",
                timestamp=now,
            )

    def _apply_popularity(self, artist, uuid, source, budget):
        """Spotify popularity index (0-100), strictly separate from listener counts."""
        items = self._items(f"/api/v2/artist/{uuid}/popularity/{STREAMING_PLATFORM}", budget, limit=1)
        if not items:
            return
        latest = items[0]
        score = _as_count(latest.get("value"))
        if score is None or not 0 <= score <= 100:
            return
        observed = _parse_date(latest.get("date")) or datetime.now(UTC)
        day = observed.date().isoformat()
        artist.metrics["soundcharts_spotify_popularity"] = observation(
            "spotify_popularity", score, "index_0_100", source, DataStatus.VERIFIED,
            scope="spotify:WORLD", period=f"Spotify popularity snapshot on {day}",
            excerpt=f"Spotify popularity index on {day}: {score}/100",
            explanation="Spotify algorithmic popularity score (0-100), distinct from monthly listeners or followers.",
            timestamp=observed,
        )

    def _apply_demographics(self, artist, uuid, source, budget):
        """Fetch latest audience report demographics when included in the Soundcharts plan."""
        try:
            data = self._get(f"/api/v2/artist/{uuid}/audience-report/latest", budget)
        except ProviderError:
            return
        report = data.get("object") if isinstance(data.get("object"), dict) else data
        if not isinstance(report, dict):
            return
        platform = str(report.get("platform") or "social_followers").lower()
        observed = _parse_date(report.get("date")) or datetime.now(UTC)
        day = observed.date().isoformat()
        # Age buckets
        for row in (report.get("ages") or report.get("ageDistribution") or [])[:12]:
            if not isinstance(row, dict):
                continue
            bucket = str(row.get("label") or row.get("range") or row.get("code") or "").strip()
            pct = _as_float(row.get("percent") if row.get("percent") is not None else row.get("value"))
            if not bucket or pct is None or pct > 100:
                continue
            artist.metrics[f"soundcharts_age_{platform}_{bucket}"] = observation(
                "age_demographic_share", round(pct, 2), "percent", source, DataStatus.VERIFIED,
                scope=f"{platform}_followers:age:{bucket}",
                period=f"Audience report on {day}",
                excerpt=f"{platform} follower age {bucket}: {pct:.2f}%",
                explanation=f"Soundcharts {platform} follower age distribution (describes {platform} followers, not all festivalgoers).",
                timestamp=observed,
            )
        # Gender buckets
        for row in (report.get("genders") or report.get("genderDistribution") or [])[:6]:
            if not isinstance(row, dict):
                continue
            label = str(row.get("label") or row.get("code") or "").strip()
            pct = _as_float(row.get("percent") if row.get("percent") is not None else row.get("value"))
            if not label or pct is None or pct > 100:
                continue
            artist.metrics[f"soundcharts_gender_{platform}_{label}"] = observation(
                "gender_demographic_share", round(pct, 2), "percent", source, DataStatus.VERIFIED,
                scope=f"{platform}_followers:gender:{label}",
                period=f"Audience report on {day}",
                excerpt=f"{platform} follower gender {label}: {pct:.2f}%",
                explanation=f"Soundcharts {platform} follower gender distribution.",
                timestamp=observed,
            )

    def _items(self, path, budget, *, limit=1):
        try:
            data = self._get(path, budget, params={"sortBy": "date", "sortOrder": "desc", "offset": 0, "limit": limit})
        except ProviderError:
            return []
        return [item for item in data.get("items") or [] if isinstance(item, dict)]

    def _apply_similar(self, artist, uuid, source, budget):
        try:
            data = self._get(f"/api/v2/artist/{uuid}/related", budget, params={"offset": 0, "limit": MAX_SIMILAR})
        except ProviderError:
            return
        names = []
        for item in data.get("items") or []:
            if isinstance(item, dict) and isinstance(item.get("name"), str):
                names.append(item["name"])
        if names:
            artist.similar_artists = unique_strings(artist.similar_artists + names)


def _artist_source(uuid):
    return DataSource(
        platform="Soundcharts",
        url=f"https://app.soundcharts.com/app/artist/{uuid}/overview",
        label="Soundcharts audience report",
    )


_CAREER_RANK = {
    "superstar": 0,
    "mainstream": 1,
    "mid_level": 2,
    "developing": 3,
    "emerging": 4,
    "long_tail": 5,
}


def _career_stage(item) -> str | None:
    raw = item.get("careerStage")
    if isinstance(raw, str) and raw.strip():
        return raw.strip().lower()
    return None


def _candidate_context(item):
    stage = _career_stage(item)
    parts = []
    if stage:
        parts.append(stage.replace("_", " "))
    city = item.get("cityName") if isinstance(item.get("cityName"), str) else None
    if city and city.strip():
        parts.append(city.strip())
    if parts:
        return " · ".join(parts)[:120]
    return None


def _soundcharts_uuid(artist_id):
    if not isinstance(artist_id, str) or not artist_id.startswith("sc:"):
        raise ProviderError("Not a Soundcharts artist identifier", category="invalid_response", provider="Soundcharts")
    return artist_id[3:]


def _segment(term):
    from urllib.parse import quote
    return quote(term[:120], safe="")


def _parse_date(value):
    if not isinstance(value, str):
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        try:
            parsed = datetime.fromisoformat(text[:10])
        except ValueError:
            return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
