"""Multi-provider music intelligence adapters: Chartmetric, Spotify Web API, YouTube Data API.

Every adapter strictly separates platform-specific metrics:
- Spotify Web API exposes ``spotify_followers`` and ``spotify_popularity`` (0-100),
  NEVER ``spotify_monthly_listeners``.
- Chartmetric exposes ``spotify_monthly_listeners``, ``spotify_followers``,
  ``spotify_popularity``, ``youtube_subscribers``, ``youtube_total_views``,
  ``tiktok_followers``, ``instagram_followers``, and city/country breakdowns when
  permitted by the active subscription tier.
- YouTube Data API resolves official artist channels and exposes
  ``youtube_subscribers`` and ``youtube_total_views``.
"""

from __future__ import annotations

import base64
import json
import re
import threading
import time
from datetime import UTC, datetime
from urllib.parse import urlsplit

from pydantic import ValidationError

from backend.models.contracts import ArtistImage, CatalogClaim, DataSource, DataStatus
from backend.models.research import ArtistCandidate
from backend.providers.artists import normalize, observation, profile_from_candidate, unique_strings
from backend.providers.http import ProviderError, RequestBudget


def _as_count(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value in (float("inf"), float("-inf")) or value < 0:
        return None
    whole = int(value)
    return whole if whole == value else None


def _valid_country(value):
    if isinstance(value, str):
        text = value.strip().upper()
        if len(text) == 2 and text.isalpha():
            return text
    return None


class ChartmetricProvider:
    """Optional secondary commercial provider using Chartmetric JWT refresh-token auth."""

    name = "Chartmetric"
    host = "api.chartmetric.com"
    base = "https://api.chartmetric.com"

    def __init__(self, http, *, refresh_token: str):
        self.http = http
        self.refresh_token = refresh_token
        self._token: str | None = None
        self._token_expiry = 0.0
        self._lock = threading.Lock()

    def _access_token(self, budget: RequestBudget) -> str:
        with self._lock:
            if self._token and time.monotonic() < self._token_expiry:
                return self._token
            raw = self.http.fetch(
                "POST", f"{self.base}/api/token", key=self.host, budget=budget, timeout=12.0, attempts=2,
                json={"refreshtoken": self.refresh_token},
                headers={"Accept": "application/json"},
                content_types={"application/json"},
            )
            try:
                data = json.loads(raw)
            except (ValueError, TypeError):
                raise ProviderError("Chartmetric token response was not valid JSON", category="invalid_response", provider=self.name) from None
            token = data.get("token") if isinstance(data, dict) else None
            if not isinstance(token, str) or not token:
                raise ProviderError("Chartmetric did not return an access token", category="auth_error", provider=self.name)
            expires_in = float(data.get("expires_in") or 3600)
            self._token = token
            self._token_expiry = time.monotonic() + max(0.0, expires_in - 60)
            return token

    def _get(self, path: str, budget: RequestBudget, *, params: dict | None = None) -> dict:
        token = self._access_token(budget)
        return self.http.get_json(
            f"{self.base}{path}", key=self.host, budget=budget, params=params, timeout=14.0,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
        )

    def search(self, name: str) -> list[ArtistCandidate]:
        term = name.strip()
        if not term:
            return []
        budget = RequestBudget(4)
        data = self._get("/api/search", budget, params={"q": term, "type": "artist", "limit": 12})
        obj = data.get("obj") if isinstance(data.get("obj"), dict) else data
        artists = obj.get("artists") if isinstance(obj, dict) else []
        candidates = []
        for item in (artists or [])[:12]:
            candidate = self._candidate(item)
            if candidate is not None:
                candidates.append(candidate)
        return candidates

    @staticmethod
    def _candidate(item) -> ArtistCandidate | None:
        if not isinstance(item, dict):
            return None
        cm_id = item.get("id")
        name = item.get("name")
        if cm_id is None or not str(cm_id).isdigit() or not isinstance(name, str) or not name.strip():
            return None
        cm_str = str(cm_id)
        try:
            return ArtistCandidate(
                id=f"cm:{cm_str}",
                name=name.strip()[:120],
                country=_valid_country(item.get("code2") or item.get("country_code")),
                kind="artist",
                disambiguation=item.get("sp_followers") and f"Spotify followers: {int(item['sp_followers']):,}" or None,
                identifiers={"chartmetric": cm_str},
                source=DataSource(
                    platform="Chartmetric",
                    url=f"https://app.chartmetric.com/artist/{cm_str}",
                    label="Chartmetric artist profile",
                ),
                status=DataStatus.VERIFIED,
            )
        except ValidationError:
            return None

    def profile(self, artist_id: str, target_country: str):
        if not artist_id.startswith("cm:"):
            raise ProviderError("Not a Chartmetric artist identifier", category="invalid_response", provider=self.name)
        cm_id = artist_id[3:]
        if not cm_id.isdigit():
            raise ProviderError("Invalid Chartmetric artist identifier", category="invalid_response", provider=self.name)
        budget = RequestBudget(10)
        data = self._get(f"/api/artist/{cm_id}", budget)
        obj = data.get("obj") if isinstance(data.get("obj"), dict) else data
        candidate = self._candidate({**obj, "id": cm_id}) if isinstance(obj, dict) else None
        if candidate is None:
            raise ProviderError("Chartmetric returned no usable identity", category="invalid_response", provider=self.name)
        artist = profile_from_candidate(candidate, target_country)
        self._apply_artist_obj(artist, obj, candidate.source)
        self.enrich(artist, budget=budget)
        return artist

    def enrich(self, artist, *, budget: RequestBudget | None = None):
        cm_id = artist.identifiers.get("chartmetric")
        if not cm_id or not str(cm_id).isdigit():
            return artist
        budget = budget or RequestBudget(8)
        source = DataSource(
            platform="Chartmetric",
            url=f"https://app.chartmetric.com/artist/{cm_id}",
            label="Chartmetric analytics",
        )
        if source not in artist.sources:
            artist.sources.append(source)
        # Geographic listeners (premium endpoint — skip gracefully on 403)
        try:
            geo = self._get(f"/api/artist/{cm_id}/where-people-listen", budget)
            self._apply_geography(artist, geo, source)
        except ProviderError:
            pass
        # Similar artists (skip gracefully on 403/404)
        try:
            sim = self._get(f"/api/artist/{cm_id}/similar", budget)
            obj = sim.get("obj") if isinstance(sim.get("obj"), list) else sim.get("items") or []
            names = [item.get("name") for item in obj if isinstance(item, dict) and isinstance(item.get("name"), str)]
            if names:
                artist.similar_artists = unique_strings(artist.similar_artists + names)
        except ProviderError:
            pass
        return artist

    def _apply_artist_obj(self, artist, obj: dict, source: DataSource):
        now = datetime.now(UTC)
        day = now.date().isoformat()
        cm_stats = obj.get("cm_statistics") if isinstance(obj.get("cm_statistics"), dict) else obj
        # Genres
        genres_raw = obj.get("genres")
        if isinstance(genres_raw, dict):
            primary = genres_raw.get("primary")
            if isinstance(primary, dict) and isinstance(primary.get("name"), str):
                artist.genres = unique_strings(artist.genres + [primary["name"]])
            subs = [g.get("name") for g in (genres_raw.get("secondary") or []) if isinstance(g, dict) and isinstance(g.get("name"), str)]
            if subs:
                artist.subgenres = unique_strings(artist.subgenres + subs)
        if isinstance(obj.get("image_url"), str) and obj["image_url"].startswith("https://") and artist.image is None:
            try:
                artist.image = ArtistImage(url=obj["image_url"], credit="Chartmetric artist catalog", rights="Provided via Chartmetric API")
            except ValidationError:
                pass
        if isinstance(obj.get("sp_artist_id"), str) and obj["sp_artist_id"]:
            artist.identifiers.setdefault("spotify", obj["sp_artist_id"])

        metric_map = (
            ("sp_monthly_listeners", "spotify_monthly_listeners", "listeners", "streaming_listeners:WORLD", "Spotify monthly listeners"),
            ("sp_followers", "spotify_followers", "followers", "spotify:WORLD", "Spotify followers"),
            ("sp_popularity", "spotify_popularity", "index_0_100", "spotify:WORLD", "Spotify popularity score"),
            ("ycs_subscribers", "youtube_subscribers", "subscribers", "youtube:WORLD", "YouTube channel subscribers"),
            ("ycs_views", "youtube_total_views", "views", "youtube:WORLD", "YouTube total channel views"),
            ("tiktok_followers", "tiktok_followers", "followers", "tiktok:WORLD", "TikTok followers"),
            ("ins_followers", "instagram_followers", "followers", "instagram:WORLD", "Instagram followers"),
        )
        for raw_key, metric_name, unit, scope, label in metric_map:
            val = _as_count(cm_stats.get(raw_key) if cm_stats.get(raw_key) is not None else obj.get(raw_key))
            if val is None:
                continue
            artist.metrics[f"chartmetric_{metric_name}"] = observation(
                metric_name, val, unit, source, DataStatus.VERIFIED,
                scope=scope, period=f"Chartmetric snapshot on {day}",
                excerpt=f"{label} ({raw_key}): {val}",
                explanation=f"Direct Chartmetric {label} metric.",
                timestamp=now,
            )
            if metric_name == "spotify_monthly_listeners":
                artist.metrics["chartmetric_platform_listeners"] = observation(
                    "platform_listeners", val, "listeners", source, DataStatus.VERIFIED,
                    scope="streaming_listeners:WORLD", period="Spotify monthly snapshot",
                    excerpt=f"Spotify monthly listeners on {day}: {val}",
                    explanation="Chartmetric Spotify monthly listeners (streaming audience, not festival attendance).",
                    timestamp=now,
                )

    def _apply_geography(self, artist, geo: dict, source: DataSource):
        now = datetime.now(UTC)
        day = now.date().isoformat()
        obj = geo.get("obj") if isinstance(geo.get("obj"), dict) else geo
        cities_map = obj.get("cities") if isinstance(obj, dict) else None
        if not isinstance(cities_map, dict):
            return
        for city_name, rows in list(cities_map.items())[:20]:
            if not isinstance(rows, list) or not rows:
                continue
            latest = rows[-1] if isinstance(rows[-1], dict) else None
            if not latest:
                continue
            listeners = _as_count(latest.get("listeners"))
            code = _valid_country(latest.get("code2"))
            if listeners is None or code is None:
                continue
            artist.metrics[f"chartmetric_city_{code}_{city_name[:60]}"] = observation(
                "city_listener_reach", listeners, "listeners", source, DataStatus.VERIFIED,
                scope=f"streaming_listeners:{code}:{city_name[:60]}",
                period="Spotify monthly snapshot",
                excerpt=f"Spotify monthly listeners in {city_name}, {code} on {day}: {listeners}",
                explanation="Chartmetric Spotify city-level listeners (top cities only).",
                timestamp=now,
            )


class SpotifyProvider:
    """Official Spotify Web API adapter (Client Credentials flow).

    IMPORTANT: Spotify's standard Web API provides artist identity, followers,
    popularity (0-100), genres, and images. It does NOT expose monthly listeners;
    this adapter never substitutes followers or popularity for monthly listeners.
    """

    name = "Spotify"
    host = "api.spotify.com"
    token_url = "https://accounts.spotify.com/api/token"
    token_host = "accounts.spotify.com"

    def __init__(self, http, *, client_id: str, client_secret: str):
        self.http = http
        self.client_id = client_id
        self.client_secret = client_secret
        self._token: str | None = None
        self._token_expiry = 0.0
        self._lock = threading.Lock()

    def _access_token(self, budget: RequestBudget) -> str:
        with self._lock:
            if self._token and time.monotonic() < self._token_expiry:
                return self._token
            basic = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode("ascii")
            raw = self.http.fetch(
                "POST", self.token_url, key=self.token_host, budget=budget, timeout=10.0, attempts=2,
                headers={"Authorization": f"Basic {basic}", "Accept": "application/json"},
                data={"grant_type": "client_credentials"},
                content_types={"application/json"},
            )
            try:
                data = json.loads(raw)
            except (ValueError, TypeError):
                raise ProviderError("Spotify token response was not valid JSON", category="invalid_response", provider=self.name) from None
            token = data.get("access_token") if isinstance(data, dict) else None
            if not isinstance(token, str) or not token:
                raise ProviderError("Spotify did not return an access token", category="auth_error", provider=self.name)
            expires = float(data.get("expires_in") or 3600)
            self._token = token
            self._token_expiry = time.monotonic() + max(0.0, expires - 60)
            return token

    def _get(self, path: str, budget: RequestBudget, *, params: dict | None = None) -> dict:
        token = self._access_token(budget)
        return self.http.get_json(
            f"https://{self.host}{path}", key=self.host, budget=budget, params=params, timeout=10.0,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
        )

    def search(self, name: str) -> list[ArtistCandidate]:
        term = name.strip()
        if not term:
            return []
        budget = RequestBudget(4)
        data = self._get("/v1/search", budget, params={"q": term, "type": "artist", "limit": 10})
        items = (data.get("artists") or {}).get("items") or []
        return [c for item in items if (c := self._candidate(item)) is not None]

    @staticmethod
    def _candidate(item) -> ArtistCandidate | None:
        if not isinstance(item, dict):
            return None
        sp_id = item.get("id")
        name = item.get("name")
        if not isinstance(sp_id, str) or not re.fullmatch(r"[A-Za-z0-9]{10,40}", sp_id) or not isinstance(name, str) or not name.strip():
            return None
        genres = [g for g in (item.get("genres") or []) if isinstance(g, str)][:3]
        try:
            return ArtistCandidate(
                id=f"sp:{sp_id}",
                name=name.strip()[:120],
                country=None,
                kind="artist",
                disambiguation=", ".join(genres) if genres else "Spotify artist",
                identifiers={"spotify": sp_id},
                source=DataSource(
                    platform="Spotify",
                    url=f"https://open.spotify.com/artist/{sp_id}",
                    label="Spotify Web API artist record",
                ),
                status=DataStatus.VERIFIED,
            )
        except ValidationError:
            return None

    def profile(self, artist_id: str, target_country: str):
        if not artist_id.startswith("sp:"):
            raise ProviderError("Not a Spotify artist identifier", category="invalid_response", provider=self.name)
        sp_id = artist_id[3:]
        budget = RequestBudget(6)
        item = self._get(f"/v1/artists/{sp_id}", budget)
        candidate = self._candidate(item)
        if candidate is None or candidate.id != artist_id:
            raise ProviderError("Spotify returned a different identity", category="invalid_response", provider=self.name)
        artist = profile_from_candidate(candidate, target_country)
        self._apply_item(artist, item, candidate.source)
        return artist

    def enrich(self, artist):
        sp_id = artist.identifiers.get("spotify")
        budget = RequestBudget(6)
        item = None
        if sp_id and re.fullmatch(r"[A-Za-z0-9]{10,40}", sp_id):
            item = self._get(f"/v1/artists/{sp_id}", budget)
        else:
            # Resolve by exact normalized artist name only when unambiguous
            data = self._get("/v1/search", budget, params={"q": artist.name, "type": "artist", "limit": 5})
            matches = [
                row for row in ((data.get("artists") or {}).get("items") or [])
                if isinstance(row, dict) and normalize(str(row.get("name") or "")) == normalize(artist.name)
            ]
            if len(matches) == 1:
                item = matches[0]
                artist.identifiers["spotify"] = item["id"]
        if not isinstance(item, dict) or not item.get("id"):
            return artist
        source = DataSource(
            platform="Spotify",
            url=f"https://open.spotify.com/artist/{item['id']}",
            label="Spotify Web API",
        )
        if source not in artist.sources:
            artist.sources.append(source)
        self._apply_item(artist, item, source)
        return artist

    @staticmethod
    def _apply_item(artist, item: dict, source: DataSource):
        now = datetime.now(UTC)
        day = now.date().isoformat()
        genres = [g for g in (item.get("genres") or []) if isinstance(g, str)]
        if genres:
            artist.genres = unique_strings(artist.genres + genres)
        images = [img for img in (item.get("images") or []) if isinstance(img, dict) and isinstance(img.get("url"), str)]
        if images and artist.image is None and images[0]["url"].startswith("https://"):
            try:
                artist.image = ArtistImage(
                    url=images[0]["url"],
                    credit="Spotify artist catalog",
                    rights="Provided via Spotify Web API",
                )
            except ValidationError:
                pass
        followers = _as_count((item.get("followers") or {}).get("total"))
        if followers is not None:
            artist.metrics["spotify_followers"] = observation(
                "spotify_followers", followers, "followers", source, DataStatus.VERIFIED,
                scope="spotify:WORLD", period=f"Spotify snapshot as of {day}",
                excerpt=f"Spotify followers: {followers}",
                explanation="Direct Spotify Web API follower count. Distinct from Spotify monthly listeners.",
                timestamp=now,
            )
        popularity = _as_count(item.get("popularity"))
        if popularity is not None and 0 <= popularity <= 100:
            artist.metrics["spotify_popularity"] = observation(
                "spotify_popularity", popularity, "index_0_100", source, DataStatus.VERIFIED,
                scope="spotify:WORLD", period=f"Spotify snapshot as of {day}",
                excerpt=f"Spotify popularity index: {popularity}/100",
                explanation="Spotify Web API algorithmic popularity index (0-100), not an audience count.",
                timestamp=now,
            )


class YouTubeProvider:
    """YouTube Data API v3 adapter for official artist channel statistics."""

    name = "YouTube"
    host = "www.googleapis.com"
    base = "https://www.googleapis.com/youtube/v3"

    def __init__(self, http, *, api_key: str):
        self.http = http
        self.api_key = api_key

    def enrich(self, artist):
        budget = RequestBudget(4)
        channel_id = artist.identifiers.get("youtube_channel")
        if not channel_id:
            channel_id = self._find_official_channel(artist.name, budget)
        if not channel_id:
            return artist
        data = self.http.get_json(
            f"{self.base}/channels", key=self.host, budget=budget, timeout=10.0,
            params={"part": "snippet,statistics", "id": channel_id, "key": self.api_key},
        )
        items = data.get("items") or []
        if not items or not isinstance(items[0], dict):
            return artist
        channel = items[0]
        stats = channel.get("statistics") or {}
        snippet = channel.get("snippet") or {}
        title = str(snippet.get("title") or artist.name)
        artist.identifiers["youtube_channel"] = channel_id
        source = DataSource(
            platform="YouTube",
            url=f"https://www.youtube.com/channel/{channel_id}",
            label=f"YouTube channel ({title})",
        )
        if source not in artist.sources:
            artist.sources.append(source)
        now = datetime.now(UTC)
        day = now.date().isoformat()
        if not stats.get("hiddenSubscriberCount"):
            subs = _parse_digit_count(stats.get("subscriberCount"))
            if subs is not None:
                artist.metrics["youtube_subscribers"] = observation(
                    "youtube_subscribers", subs, "subscribers", source, DataStatus.VERIFIED,
                    scope="youtube:WORLD", period=f"YouTube snapshot as of {day}",
                    excerpt=f"Channel '{title}' subscribers: {subs}",
                    explanation="Direct YouTube Data API v3 channel subscriber count (separate from streaming listeners).",
                    timestamp=now,
                )
        views = _parse_digit_count(stats.get("viewCount"))
        if views is not None:
            artist.metrics["youtube_total_views"] = observation(
                "youtube_total_views", views, "views", source, DataStatus.VERIFIED,
                scope="youtube:WORLD", period=f"Cumulative channel views as of {day}",
                excerpt=f"Channel '{title}' total views: {views}",
                explanation="Direct YouTube Data API v3 cumulative channel view count.",
                timestamp=now,
            )
        artist.catalog_claims.append(CatalogClaim(
            category="social_indicator",
            value=f"YouTube channel: {title}",
            source=source, collected_at=now, status=DataStatus.VERIFIED,
            evidence=f"Resolved YouTube channel ID {channel_id}.",
        ))
        return artist

    def _find_official_channel(self, artist_name: str, budget: RequestBudget) -> str | None:
        data = self.http.get_json(
            f"{self.base}/search", key=self.host, budget=budget, timeout=10.0,
            params={
                "part": "snippet", "type": "channel", "q": f"{artist_name} official artist",
                "maxResults": 5, "key": self.api_key,
            },
        )
        target = normalize(artist_name)
        for item in data.get("items") or []:
            if not isinstance(item, dict):
                continue
            snippet = item.get("snippet") or {}
            title = str(snippet.get("channelTitle") or snippet.get("title") or "")
            norm_title = normalize(title)
            # Exclude auto-generated "- Topic" channels and unrelated channels
            if norm_title.endswith("- topic") or norm_title.endswith("topic"):
                continue
            cid = (item.get("id") or {}).get("channelId")
            if not isinstance(cid, str) or not cid:
                continue
            if norm_title == target or norm_title == f"{target} official" or norm_title == f"{target}vevo":
                return cid
        return None


def _parse_digit_count(raw) -> int | None:
    if isinstance(raw, int) and not isinstance(raw, bool) and 0 <= raw <= 10**15:
        return raw
    if isinstance(raw, str) and raw.isascii() and raw.isdigit() and len(raw) <= 15:
        return int(raw)
    return None


def extract_provider_id_from_url(url: str) -> tuple[str, str] | None:
    """Extract canonical external provider IDs from official MusicBrainz URL relations."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    host = (parts.hostname or "").lower().removeprefix("www.")
    path = parts.path.strip("/")
    if host == "open.spotify.com" and path.startswith("artist/"):
        sp_id = path.split("/", 2)[1]
        if re.fullmatch(r"[A-Za-z0-9]{10,40}", sp_id):
            return ("spotify", sp_id)
    if host in {"youtube.com", "m.youtube.com"} and path.startswith("channel/"):
        ch_id = path.split("/", 2)[1]
        if re.fullmatch(r"UC[A-Za-z0-9_-]{10,40}", ch_id):
            return ("youtube_channel", ch_id)
    if host == "app.soundcharts.com" and path.startswith("app/artist/"):
        sc_id = path.split("/", 3)[2]
        if re.fullmatch(r"[0-9a-f-]{36}", sc_id.lower()):
            return ("soundcharts", sc_id.lower())
    return None
