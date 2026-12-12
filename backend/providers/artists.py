import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from pydantic import ValidationError

from backend.models.contracts import (
    ArtistEvidence, ArtistProfile, CatalogClaim, DataSource, DataStatus, EventAppearance,
)
from backend.models.research import ArtistCandidate, ManualArtist
from backend.providers.http import ProviderError


def normalize(value: str) -> str:
    import unicodedata
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def musicbrainz_id(raw: str) -> str:
    try:
        return str(UUID(raw))
    except (ValueError, AttributeError, TypeError):
        raise ProviderError("Invalid MusicBrainz identifier") from None


def observation(
    metric, value, unit, source, status, *, scope, period, excerpt, explanation, timestamp=None, published_on=None,
):
    return ArtistEvidence(
        metric=metric, value=value, unit=unit, source=source, status=status,
        timestamp=timestamp or datetime.now(UTC), uncertainty=None, geographic_scope=scope,
        period=period, evidence_excerpt=excerpt, confidence_explanation=explanation, published_on=published_on,
        provenance_type={DataStatus.VERIFIED: "reported", DataStatus.USER_PROVIDED: "reported",
                         DataStatus.ESTIMATED: "inferred", DataStatus.DEMO: "synthetic"}.get(status),
    )


class MusicBrainzProvider:
    endpoint = "https://musicbrainz.org/ws/2/artist"

    def __init__(self, http):
        self.http = http

    def search(self, name):
        query = name.replace("\\", "\\\\").replace('"', '\\"')
        data = self.http.get_json(
            self.endpoint, key="musicbrainz.org",
            params={"query": f'artist:"{query}"', "fmt": "json", "limit": 16},
        )
        candidates = []
        for record in data.get("artists", []):
            try:
                candidates.append(self.candidate(record))
            except (ProviderError, ValidationError, KeyError, TypeError):
                continue
        return candidates

    @staticmethod
    def candidate(record):
        mbid = musicbrainz_id(record["id"])
        return ArtistCandidate(
            id=f"mb:{mbid}", name=record["name"], country=record.get("country") or None,
            kind=record.get("type"), disambiguation=record.get("disambiguation"),
            identifiers={"musicbrainz": mbid},
            source=DataSource(
                platform="MusicBrainz", url=f"https://musicbrainz.org/artist/{mbid}",
                label="Community-maintained artist record",
            ),
            status=DataStatus.VERIFIED,
        )

    def profile(self, artist_id, target_country):
        mbid = musicbrainz_id(artist_id.removeprefix("mb:"))
        # Try aliases+genres+url-rels+release-groups first (omitting bloated artist-credits);
        # fall back to aliases+genres+url-rels if a prolific artist exceeds size or timeout limits.
        try:
            data = self.http.get_json(
                f"{self.endpoint}/{mbid}", key="musicbrainz.org",
                params={"fmt": "json", "inc": "aliases+genres+url-rels+release-groups", "type": "album|ep"},
                timeout=12.0,
            )
        except ProviderError as err:
            if err.category not in {"invalid_response", "timeout"}:
                raise
            data = self.http.get_json(
                f"{self.endpoint}/{mbid}", key="musicbrainz.org",
                params={"fmt": "json", "inc": "aliases+genres+url-rels"},
                timeout=12.0,
            )
        identity = self.candidate(data)
        if identity.id != artist_id:
            raise ProviderError("MusicBrainz returned a different identity", category="invalid_response", provider="MusicBrainz")
        profile = profile_from_candidate(identity, target_country)
        now = datetime.now(UTC)
        for key, category in (("aliases", "alias"), ("genres", "genre")):
            names = unique_strings(record.get("name") for record in data.get(key, []) if isinstance(record, dict))
            for name in names[:30]:
                profile.catalog_claims.append(CatalogClaim(
                    category=category, value=name, source=identity.source, collected_at=now,
                    status=DataStatus.VERIFIED, evidence=f"MusicBrainz artist lookup {key} field: {name}",
                ))
            if key == "genres":
                profile.genres = names[:30]
        # Extract cross-provider IDs and official links from url-rels
        from backend.providers.music_intelligence import extract_provider_id_from_url
        for rel in (data.get("relations") or [])[:50]:
            if not isinstance(rel, dict):
                continue
            resource = (rel.get("url") or {}).get("resource") if isinstance(rel.get("url"), dict) else None
            if not isinstance(resource, str) or not resource.startswith("https://"):
                continue
            rel_type = str(rel.get("type") or "").lower()
            extracted = extract_provider_id_from_url(resource)
            if extracted:
                prov_key, ext_id = extracted
                profile.identifiers.setdefault(prov_key, ext_id)
            if rel_type in {"official homepage", "social network", "streaming", "youtube", "wikidata"}:
                profile.catalog_claims.append(CatalogClaim(
                    category="social_indicator" if rel_type != "official homepage" else "official_link",
                    value=resource, source=identity.source, collected_at=now,
                    status=DataStatus.VERIFIED, evidence=f"MusicBrainz {rel_type} link.",
                ))
        # Also handle inline release-groups if provided (e.g. in unit tests), else fetch bounded page
        inline_groups = data.get("release-groups")
        if isinstance(inline_groups, list):
            self.add_releases(profile, inline_groups, mbid, now)
        else:
            try:
                rg_data = self.http.get_json(
                    "https://musicbrainz.org/ws/2/release-group", key="musicbrainz.org",
                    params={"artist": mbid, "type": "album|ep", "limit": 12, "fmt": "json"},
                    timeout=10.0, attempts=2,
                )
                self.add_releases(profile, rg_data.get("release-groups") or [], mbid, now)
            except ProviderError:
                pass
        return profile

    @staticmethod
    def add_releases(profile, groups, mbid, collected_at):
        if not isinstance(groups, list):
            return
        releases = []
        seen = set()
        for record in groups[:25]:
            if not isinstance(record, dict):
                continue
            title = record.get("title")
            if not isinstance(title, str) or not 1 <= len(title.strip()) <= 500:
                continue
            try:
                release_id = musicbrainz_id(record["id"])
            except (KeyError, ProviderError):
                continue
            if release_id in seen:
                continue
            seen.add(release_id)
            released = record.get("first-release-date") or ""
            if not isinstance(released, str) or len(released) > 10:
                released = ""
            evidence = f"First release: {released}." if released else "First release date unavailable."
            source = DataSource(platform="MusicBrainz", url=f"https://musicbrainz.org/release-group/{release_id}",
                                label="Community-maintained release group")
            releases.append((released, CatalogClaim(
                category="release", value=title, source=source, collected_at=collected_at,
                status=DataStatus.VERIFIED, evidence=evidence,
            )))
            credits = record.get("artist-credit")
            if not isinstance(credits, list):
                continue
            for credit in credits[:12]:
                artist = credit.get("artist", {}) if isinstance(credit, dict) else {}
                if not isinstance(artist, dict) or not isinstance(artist.get("id"), str) or artist["id"] == mbid:
                    continue
                collaborator = artist.get("name")
                if isinstance(collaborator, str) and 1 <= len(collaborator.strip()) <= 160:
                    profile.catalog_claims.append(CatalogClaim(
                        category="collaboration", value=collaborator, source=source, collected_at=collected_at,
                        status=DataStatus.VERIFIED, evidence=f"Co-credited on {title}.",
                    ))
        profile.catalog_claims.extend(claim for _, claim in sorted(releases, key=lambda row: row[0], reverse=True)[:12])


class ListenBrainzProvider:
    endpoint = "https://api.listenbrainz.org/1/popularity/artist"

    def __init__(self, http):
        self.http = http

    def enrich(self, artist):
        mbid = artist.identifiers.get("musicbrainz")
        if not mbid:
            return artist
        mbid = musicbrainz_id(mbid)
        try:
            rows = json.loads(self.http.fetch(
                "POST", self.endpoint, key="api.listenbrainz.org", attempts=2, max_bytes=32_000,
                json={"artist_mbids": [mbid]},
            ))
        except ValueError:
            raise ProviderError("ListenBrainz returned invalid JSON") from None
        if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict) or rows[0].get("artist_mbid") != mbid:
            raise ProviderError("ListenBrainz did not confirm the requested MusicBrainz identifier")
        row = rows[0]
        if all(row.get(field) is None for field in ("total_user_count", "total_listen_count")):
            return artist
        source = DataSource(platform="ListenBrainz", url=f"https://listenbrainz.org/artist/{mbid}/",
                            label="Public artist popularity API")
        now = datetime.now(UTC)
        for field, metric, unit in (("total_user_count", "platform_listeners", "listeners"),
                                    ("total_listen_count", "platform_playcount", "plays")):
            count = row.get(field)
            if type(count) is int and 0 <= count <= 10**15:
                artist.metrics[f"listenbrainz_{metric}"] = observation(
                    metric, count, unit, source, DataStatus.VERIFIED,
                    scope="Worldwide ListenBrainz contributors",
                    period=f"Cumulative platform snapshot as of {now.date().isoformat()}",
                    excerpt=f'"{field}": {count}',
                    explanation="Public listens submitted to ListenBrainz and linked to this MusicBrainz artist ID.",
                    timestamp=now,
                )
        if any(metric.source == source for metric in artist.metrics.values()) and source not in artist.sources:
            artist.sources.append(source)
        return artist


class LastFMProvider:
    def __init__(self, http, api_key):
        self.http = http
        self.api_key = api_key

    def enrich(self, artist):
        mbid = artist.identifiers.get("musicbrainz")
        record = None
        if mbid:
            data = self.http.get_json(
                "https://ws.audioscrobbler.com/2.0/", key="ws.audioscrobbler.com",
                params={"method": "artist.getinfo", "mbid": mbid, "api_key": self.api_key, "format": "json"},
            )
            candidate = data.get("artist")
            if isinstance(candidate, dict) and candidate.get("mbid") == mbid:
                record = candidate
            else:
                raise ProviderError("Last.fm did not confirm the MusicBrainz identifier", category="invalid_response", provider="Last.fm")
        else:
            data = self.http.get_json(
                "https://ws.audioscrobbler.com/2.0/", key="ws.audioscrobbler.com",
                params={"method": "artist.getinfo", "artist": artist.name, "api_key": self.api_key, "format": "json"},
            )
            candidate = data.get("artist")
            if not isinstance(candidate, dict) or normalize(str(candidate.get("name") or "")) != normalize(artist.name):
                raise ProviderError("Last.fm did not confirm the artist name", category="not_found", provider="Last.fm")
            record = candidate
        try:
            source = DataSource(platform="Last.fm", url=record["url"], label="Artist.getInfo")
        except (KeyError, ValidationError):
            raise ProviderError("Last.fm did not return a usable artist source", category="invalid_response", provider="Last.fm") from None
        if source.url.host not in {"last.fm", "www.last.fm"} or source.url.username or source.url.password:
            raise ProviderError("Unexpected Last.fm evidence URL", category="invalid_response", provider="Last.fm")
        stats = record.get("stats") or {}
        timestamp = datetime.now(UTC)
        # Keep Last.fm listeners and scrobbles strictly separated from Spotify monthly listeners
        for key, metric, unit in (
            ("listeners", "lastfm_listeners", "listeners"),
            ("playcount", "lastfm_scrobbles", "scrobbles"),
        ):
            raw = stats.get(key)
            if isinstance(raw, (str, int)) and str(raw).isascii() and str(raw).isdigit() and len(str(raw)) <= 15:
                artist.metrics[f"lastfm_{key}"] = observation(
                    metric, int(raw), unit, source, DataStatus.VERIFIED, scope="Worldwide (Last.fm)",
                    period=f"Cumulative platform snapshot as of {timestamp.date().isoformat()}",
                    excerpt=f'"{key}": "{raw}"',
                    explanation="Direct Last.fm API field (separate from Spotify monthly listeners).", timestamp=timestamp,
                )
        tags = (record.get("tags") or {}).get("tag") or []
        artist.tags = unique_strings(artist.tags + [tag.get("name") for tag in tags if isinstance(tag, dict)])
        related = (record.get("similar") or {}).get("artist") or []
        artist.similar_artists = unique_strings(artist.similar_artists + [item.get("name") for item in related if isinstance(item, dict)])
        if source not in artist.sources:
            artist.sources.append(source)
        return artist


class TicketmasterProvider:
    def __init__(self, http, api_key):
        self.http = http
        self.api_key = api_key

    def enrich(self, artist):
        attraction = artist.identifiers.get("ticketmaster")
        if not attraction:
            return artist
        data = self.http.get_json(
            "https://app.ticketmaster.com/discovery/v2/events.json", key="app.ticketmaster.com",
            params={"attractionId": attraction, "countryCode": artist.target_country,
                    "apikey": self.api_key, "size": 20},
        )
        events = (data.get("_embedded") or {}).get("events") or []
        for event in events:
            embedded = event.get("_embedded") or {}
            if attraction not in {item.get("id") for item in embedded.get("attractions", [])}:
                continue
            venues = embedded.get("venues") or [{}]
            venue = venues[0]
            location = venue.get("country") or {}
            if location.get("countryCode") != artist.target_country:
                continue
            try:
                source = DataSource(platform="Ticketmaster", url=event["url"], label="Discovery event listing")
                allowed_domains = {"ticketmaster.com", "ticketmaster.ca", "ticketmaster.co.uk",
                                   "ticketmaster.ie", "ticketmaster.com.au", "ticketmaster.de",
                                   "ticketmaster.fr", "ticketmaster.es", "ticketmaster.it",
                                   "ticketmaster.nl", "ticketmaster.be", "ticketmaster.se",
                                   "ticketmaster.dk", "ticketmaster.no", "ticketmaster.pl",
                                   "ticketmaster.fi", "ticketmaster.at", "ticketmaster.com.mx",
                                   "ticketmaster.co.nz", "ticketmaster.ch"}
                host = source.url.host or ""
                if source.url.username or source.url.password or not any(
                    host == domain or host.endswith(f".{domain}") for domain in allowed_domains
                ):
                    continue
                appearance = EventAppearance(
                    name=event["name"], event_date=event.get("dates", {}).get("start", {}).get("localDate"),
                    venue=venue.get("name"), country=artist.target_country, source=source,
                    status=DataStatus.USER_PROVIDED,
                )
            except (KeyError, ValidationError, AttributeError, TypeError):
                continue
            if appearance not in artist.appearances:
                artist.appearances.append(appearance)
                if source not in artist.sources:
                    artist.sources.append(source)
        return artist


def unique_strings(values):
    return list(dict.fromkeys(value for value in values if isinstance(value, str) and value.strip()))[:25]


def profile_from_candidate(candidate, country):
    return ArtistProfile(
        id=candidate.id, name=candidate.name, country=candidate.country, target_country=country,
        kind=candidate.kind, disambiguation=candidate.disambiguation, identifiers=candidate.identifiers,
        profile_status=candidate.status, sources=[candidate.source],
    )


class LocalDatasetProvider:
    def __init__(self, path: Path):
        import json
        self.records = json.loads(path.read_text(encoding="utf-8"))

    def search(self, name):
        return [
            ArtistCandidate.model_validate(record["candidate"]) for record in self.records
            if normalize(name) in normalize(record["candidate"]["name"])
        ][:16]

    def profile(self, artist_id, country):
        for record in self.records:
            identity = ArtistCandidate.model_validate(record["candidate"])
            if identity.id != artist_id:
                continue
            artist = profile_from_candidate(identity, country)
            artist.genres = record["genres"]
            artist.similar_artists = record["similar_artists"]
            for item in record["metrics"]:
                artist.metrics[item.get("key", item["metric"])] = observation(
                    item["metric"], item["value"], item["unit"], identity.source, DataStatus.DEMO,
                    scope=item["scope"], period="Fictional 2026 demo snapshot",
                    excerpt=item["excerpt"], explanation="Synthetic scenario data.",
                    timestamp=datetime(2026, 12, 11, tzinfo=UTC),
                )
            return artist
        raise KeyError(artist_id)


class ManualInputProvider:
    def __init__(self, store):
        self.store = store

    def create(self, submission: ManualArtist):
        artist_id = f"manual:{uuid4()}"
        self.store.put("manual_artist", artist_id, {
            "submission": submission.model_dump(mode="json"), "recorded_at": datetime.now(UTC).isoformat(),
        })
        return self.candidate(artist_id, submission)

    @staticmethod
    def candidate(artist_id, submission):
        identifiers = {}
        if submission.ticketmaster_attraction_id:
            identifiers["ticketmaster"] = submission.ticketmaster_attraction_id
        return ArtistCandidate(
            id=artist_id, name=submission.name, country=submission.artist_country,
            disambiguation=submission.disambiguation, status=DataStatus.USER_PROVIDED,
            source=DataSource(platform="CROWDOS", label="Organizer submission"),
            identifiers=identifiers,
        )

    def search(self, name):
        return [
            self.candidate(artist_id, ManualArtist.model_validate(data["submission"]))
            for artist_id, data in self.store.items("manual_artist", limit=500)
            if normalize(name) in normalize(data["submission"]["name"])
        ][:16]

    def profile(self, artist_id, country):
        data = self.store.get("manual_artist", artist_id)
        if data is None:
            raise KeyError(artist_id)
        submission = ManualArtist.model_validate(data["submission"])
        timestamp = datetime.fromisoformat(data["recorded_at"])
        artist = profile_from_candidate(self.candidate(artist_id, submission), country)
        artist.genres = submission.genres
        artist.image = submission.image
        for index, item in enumerate(submission.observations):
            source = DataSource(platform="CROWDOS", url=item.source_url, label="Organizer submission")
            artist.metrics[f"manual_{index}_{item.metric}"] = observation(
                item.metric, item.value, item.unit, source, DataStatus.USER_PROVIDED,
                scope=item.geographic_scope, period=item.period, excerpt=item.evidence_excerpt,
                explanation="Supplied by the organizer.", timestamp=timestamp,
            )
            if source not in artist.sources:
                artist.sources.append(source)
        return artist
