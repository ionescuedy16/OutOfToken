"""Soundcharts artist intelligence provider.

Official documentation:
- Authorization: https://developers.soundcharts.com/api/authorization
- API reference: https://doc.api.soundcharts.com/api/v2/doc

Authentication supports two documented methods. Both are read from the backend
process environment and never logged:
- Access token (recommended): client credentials exchanged at the authorization
  service for a short-lived bearer token.
- Legacy API key: the ``x-app-id`` and ``x-api-key`` headers.

The adapter maps responses into the existing CROWDOS artist contracts. Every
field is treated as optional; missing data is omitted rather than coerced to
zero. Metric scopes use the exact formats the forecast evidence layer parses so
live data flows into the demand model without model changes.
"""

import base64
import json
import threading
import time
from datetime import UTC, datetime

from pydantic import ValidationError

from backend.models.contracts import DataQualityWarning, DataSource, DataStatus, ProviderMeasurement
from backend.providers.artists import observation, profile_from_candidate, unique_strings
from backend.models.research import ArtistCandidate
from backend.providers.http import ProviderError, RequestBudget

API_HOST = "customer.api.soundcharts.com"
API_BASE = f"https://{API_HOST}"
TOKEN_URL = "https://account.soundcharts.com/oauth/token"
TOKEN_HOST = "account.soundcharts.com"
# The permitted platform codes whose listener geography the forecast can use.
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


def _valid_country(value):
    if isinstance(value, str):
        text = value.strip().upper()
        if len(text) == 2 and text.isalpha():
            return text
    return None


class SoundchartsProvider:
    """Read-only adapter over the Soundcharts v2 API.

    Live retrieval is bounded by a per-call request budget. Mocked HTTP is used
    for the automated tests; a single live artist verifies the integration.
    """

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

    # --- authentication -------------------------------------------------

    def _auth_headers(self, budget):
        """Return request headers. Prefers access tokens; falls back to legacy keys."""
        if self.client_id and self.client_secret:
            return {"Authorization": f"Bearer {self._access_token(budget)}"}
        if self.app_id and self.api_key:
            return {"x-app-id": self.app_id, "x-api-key": self.api_key}
        raise ProviderError("Soundcharts credentials are not configured")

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
                raise ProviderError("Soundcharts token response was not valid JSON") from None
            token = data.get("access_token") if isinstance(data, dict) else None
            if not isinstance(token, str) or not token:
                raise ProviderError("Soundcharts did not return an access token")
            lifetime = data.get("expires_in")
            lifetime = float(lifetime) if isinstance(lifetime, (int, float)) else 3600.0
            # Refresh a minute before expiry to avoid using a token mid-flight.
            # A non-positive lifetime means the token is already stale: do not cache it.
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
            raise ProviderError("Soundcharts returned invalid JSON") from None
        if not isinstance(data, dict):
            raise ProviderError("Soundcharts returned an unexpected payload")
        if data.get("errors"):
            raise ProviderError("Soundcharts reported an error for the request")
        return data

    # --- search and identity -------------------------------------------

    def search(self, name):
        return self._search(name, RequestBudget(4))

    def by_spotify(self, spotify_id):
        """Resolve an exact identity from a Spotify artist ID (GET /api/v2.9/artist/by-platform/spotify/{id})."""
        if not isinstance(spotify_id, str) or not spotify_id.isalnum() or len(spotify_id) != 22:
            raise ProviderError("Invalid Spotify artist ID")
        data = self._get(f"/api/v2.9/artist/by-platform/spotify/{spotify_id}", RequestBudget(3))
        obj = data.get("object") if isinstance(data.get("object"), dict) else data
        candidate = self._candidate(obj)
        if candidate is None:
            raise ProviderError("Soundcharts has no artist for this Spotify ID")
        candidate.identifiers["spotify"] = spotify_id
        return candidate

    def _apply_identifiers(self, artist, uuid, budget):
        """Store the default Spotify ID (GET /api/v2/artist/{uuid}/identifiers). Optional per plan."""
        try:
            data = self._get(f"/api/v2/artist/{uuid}/identifiers", budget,
                             params={"platform": "spotify", "onlyDefault": "true", "limit": 5})
        except ProviderError:
            return
        for item in data.get("items") or []:
            if not isinstance(item, dict):
                continue
            identifier = item.get("identifier")
            if isinstance(identifier, str) and identifier.isalnum() and len(identifier) == 22:
                artist.identifiers.setdefault("spotify", identifier)
                return

    def _search(self, name, budget):
        term = name.strip()
        if not term:
            return []
        data = self._get(f"/api/v2/artist/search/{_segment(term)}", budget, params={"offset": 0, "limit": 20})
        stage_rank = {
            "superstar": 0,
            "mainstream": 1,
            "mid_level": 2,
            "developing": 3,
            "emerging": 4,
            "long_tail": 5,
            "undiscovered": 6,
        }
        term_lower = term.lower()
        scored = []
        for idx, item in enumerate(data.get("items", []) or []):
            candidate = self._candidate(item)
            if candidate is None:
                continue
            stage = str(item.get("careerStage") or "").strip().lower()
            s_rank = stage_rank.get(stage, 4)
            app_url = str(item.get("appUrl") or "").lower()
            # Clean slug (e.g. /artist/antonia/overview) beats numeric clone slugs (/artist/antonia-42/overview)
            slug = app_url.split("/artist/")[-1].split("/")[0] if "/artist/" in app_url else ""
            tail = slug.rsplit("-", 1)[-1] if "-" in slug else ""
            slug_num = int(tail) if tail.isdigit() else 0
            exact_name = 0 if candidate.name.strip().lower() == term_lower else 1
            scored.append(((s_rank, exact_name, slug_num, idx), candidate))
        scored.sort(key=lambda pair: pair[0])
        return [candidate for _, candidate in scored]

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
        budget = RequestBudget(16)
        meta = self._get(f"/api/v2.9/artist/{uuid}", budget)
        obj = meta.get("object") if isinstance(meta.get("object"), dict) else meta
        # Confirm the API returned the same UUID we requested before trusting the record.
        returned = obj.get("uuid") if isinstance(obj, dict) else None
        if isinstance(returned, str) and returned.strip().lower() != uuid:
            raise ProviderError("Soundcharts returned a different identity")
        candidate = self._candidate({**obj, "uuid": uuid}) if isinstance(obj, dict) else None
        if candidate is None:
            raise ProviderError("Soundcharts returned no usable identity")
        if candidate.id != artist_id:
            raise ProviderError("Soundcharts returned a different identity")
        artist = profile_from_candidate(candidate, target_country)
        self._apply_metadata(artist, obj)
        self._apply_identifiers(artist, uuid, budget)
        self.enrich(artist, budget=budget)
        return artist

    def enrich(self, artist, *, budget=None):
        """Attach Soundcharts observations to an existing profile in place.

        Used both for a native Soundcharts identity and when another provider
        resolved the identity but recorded a ``soundcharts`` identifier.
        """
        uuid = artist.identifiers.get("soundcharts")
        if not uuid:
            return artist
        budget = budget or RequestBudget(12)
        source = _artist_source(uuid)
        if source not in artist.sources:
            artist.sources.append(source)
        self._apply_streaming(artist, uuid, source, budget)
        self._apply_similar(artist, uuid, source, budget)
        return artist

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
            country = _valid_country((obj.get("countryCode")))
            if country is None and isinstance(obj.get("country"), dict):
                country = _valid_country(obj["country"].get("code"))
            if country is not None:
                artist.country = country

    def _apply_streaming(self, artist, uuid, source, budget):
        """Spotify monthly listeners with country and city breakdowns.

        ``GET /api/v2/artist/{uuid}/streaming/spotify`` (SDK: get_local_streaming_audience)
        returns, per crawl date, the monthly listener total plus absolute listener
        counts for the top countries (``countryPlots``) and cities (``cityPlots``).
        Geographic plots cover selected cities. Scan a bounded recent window
        because city snapshots are weekly and global figures are daily.
        """
        path = f"/api/v2/artist/{uuid}/streaming/{STREAMING_PLATFORM}"
        snapshots = self._snapshots(path, budget, 14)
        latest = next((item for item in snapshots if _as_count(item.get("value")) is not None), None)
        total_path = path
        if latest is None:
            total_path = f"{path}/listening"
            latest = next(iter(self._snapshots(total_path, budget, 1)), None)
        if latest and _as_count(latest.get("value")) is not None:
            artist.metrics["soundcharts_platform_listeners"] = self._worldwide(
                latest, source, total_path, "provider_reported",
            )
            if total_path == path:
                self._apply_listener_history(artist, snapshots, latest, source, path)
        target = artist.target_country
        geographic = next((item for item in snapshots if item.get("countryPlots") or item.get("cityPlots")), {})
        if not geographic:
            return
        observed = _parse_date(geographic["date"])
        day = observed.date().isoformat()
        total = _as_count(geographic.get("value"))
        countries = _plot_rows(geographic, "countryPlots", 60)
        cities = _plot_rows(geographic, "cityPlots", 100)
        comparable = [row for row in countries + cities if _same_window(geographic, row)]
        conflict = total is not None and any(_as_count(row.get("value")) > total for row in comparable)
        incomparable = total is None or len(comparable) != len(countries) + len(cities)
        if latest is not None and latest is not geographic:
            artist.data_quality_warnings.append(DataQualityWarning(
                code="soundcharts_separate_snapshots",
                message=f"Soundcharts worldwide listeners ({latest['date']}) and geographic coverage "
                        f"({geographic['date']}) come from different snapshots. Use the paired row for validation.",
            ))
        if conflict:
            largest = max(_as_count(row["value"]) for row in comparable)
            artist.data_quality_warnings.append(DataQualityWarning(
                code="soundcharts_geography_exceeds_total",
                message=f"Soundcharts Spotify geography on {day} reports {largest:,} listeners for a geographic "
                        f"subset but {total:,} worldwide in the same response row. The original counts are "
                        "shown. This snapshot is excluded from estimates.",
            ))
        if incomparable:
            artist.data_quality_warnings.append(DataQualityWarning(
                code="soundcharts_geography_window_unconfirmed",
                message=f"Soundcharts geographic coverage on {day} has no comparable worldwide count or has "
                        "different row-level reporting dates. Affected values are shown without a derived share.",
            ))
        paired_check = "conflict" if conflict else "incompatible" if incomparable else "consistent"
        if total is not None:
            key = "soundcharts_platform_listeners" if latest is geographic else "soundcharts_geographic_worldwide"
            artist.metrics[key] = self._worldwide(geographic, source, path, paired_check)

        def annotate(item, row, field):
            check = paired_check if conflict else (
                "incompatible" if total is None or not _same_window(geographic, row) else "consistent"
            )
            item.provider_measurement = ProviderMeasurement(
                endpoint=path, reported_at=str(row.get("date", geographic["date"])), field=field, check=check,
            )
            return item

        for row in countries:
            country = _valid_country(row.get("countryCode")) if isinstance(row, dict) else None
            listeners = _as_count(row.get("value")) if country else None
            if listeners is None:
                continue
            item = observation(
                "covered_city_listener_reach", listeners, "listeners", source, DataStatus.VERIFIED,
                scope=f"streaming_listeners:{country}", period=SPOTIFY_PERIOD,
                excerpt=f"Spotify monthly listeners in covered cities in {country} on {day}: {listeners}",
                explanation="Soundcharts aggregates its top-city coverage into a country ranking. "
                            "This figure covers the reported cities. Nationwide listeners are unavailable from this snapshot.",
                timestamp=observed,
            )
            artist.metrics[f"soundcharts_covered_{country}"] = annotate(item, row, "items[].countryPlots[].value")
            if total and not conflict and _same_window(geographic, row):
                share = round(100 * listeners / total, 4)
                artist.metrics[f"soundcharts_covered_share_{country}"] = observation(
                    "covered_city_audience_share", share, "percent", source, DataStatus.ESTIMATED,
                    scope=f"streaming_listeners:{country}", period=SPOTIFY_PERIOD,
                    excerpt=f"{listeners} of {total} Spotify monthly listeners in {country} on {day} ({share:g}%)",
                    explanation="Computed by CROWDOS using the same response row after consistency checks. "
                                "Coverage is partial and the provider's stitching of reporting windows is unconfirmed.",
                    timestamp=observed,
                )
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
            item = observation(
                "city_listener_reach", listeners, "listeners", source, DataStatus.VERIFIED,
                scope=f"streaming_listeners:{country}:{city}", period=SPOTIFY_PERIOD,
                excerpt=f"Spotify monthly listeners in {city}, {country} on {day}: {listeners}",
                explanation="Soundcharts city-level Spotify listener count (top cities only).",
                timestamp=observed,
            )
            artist.metrics[key] = annotate(item, row, "items[].cityPlots[].value")

    @staticmethod
    def _apply_listener_history(artist, snapshots, latest, source, path):
        """Retain dated single-platform snapshots for trend analysis using the existing request."""
        latest_date = _parse_date(latest["date"]).date()
        by_date = {}
        for row in snapshots:
            observed = _parse_date(row["date"]).date()
            if observed >= latest_date:
                continue
            by_date.setdefault(observed, []).append(row)
        for observed, rows in by_date.items():
            counts = {_as_count(row.get("value")) for row in rows}
            if None in counts or len(counts) != 1 or any(row.get("countryPlots") or row.get("cityPlots") for row in rows):
                continue
            item = SoundchartsProvider._worldwide(rows[0], source, path, "provider_reported")
            item.metric = "platform_listeners_history"
            artist.metrics[f"soundcharts_spotify_history_{observed}"] = item

    @staticmethod
    def _worldwide(row, source, path, check):
        observed = _parse_date(row["date"])
        total = _as_count(row["value"])
        item = observation(
            "platform_listeners", total, "listeners", source, DataStatus.VERIFIED,
            scope="streaming_listeners:WORLD", period=SPOTIFY_PERIOD,
            excerpt=f"Spotify monthly listeners on {observed.date()}: {total}",
            explanation="Worldwide Spotify monthly listeners reported by Soundcharts.",
            timestamp=observed,
        )
        item.provider_measurement = ProviderMeasurement(
            endpoint=path, field="items[].value", reported_at=row["date"], check=check,
        )
        return item

    def _snapshots(self, path, budget, limit):
        try:
            data = self._get(path, budget, params={"sort": "desc", "offset": 0, "limit": limit})
        except ProviderError:
            return []
        items = [item for item in data.get("items") or [] if isinstance(item, dict) and _parse_date(item.get("date"))]
        return sorted(items, key=lambda item: _parse_date(item["date"]), reverse=True)[:limit]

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


def _candidate_context(item):
    for field in ("appUrl", "slug", "biography"):
        value = item.get(field)
        if isinstance(value, str) and value.strip():
            return value.strip()[:200]
    city = item.get("cityName") if isinstance(item.get("cityName"), str) else None
    return city


def _soundcharts_uuid(artist_id):
    if not isinstance(artist_id, str) or not artist_id.startswith("sc:"):
        raise ProviderError("Not a Soundcharts artist identifier")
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


def _plot_rows(snapshot, field, limit):
    rows = snapshot.get(field)
    if not isinstance(rows, list):
        return []
    return [row for row in rows[:limit] if isinstance(row, dict) and _as_count(row.get("value")) is not None
            and _valid_country(row.get("countryCode"))]


def _same_window(snapshot, plot):
    # A plot can inherit its response row's crawl date. Explicit component
    # dates or window bounds must agree when the provider supplies them.
    same_dates = all(
        field not in plot or (
            _parse_date(plot[field]) is not None and _parse_date(plot[field]) == _parse_date(snapshot.get(field))
        )
        for field in ("date", "startDate", "endDate")
    )
    return same_dates and all(
        field not in plot or plot[field] is not None and plot[field] == snapshot.get(field)
        for field in ("metric", "unit", "platform", "period")
    )
