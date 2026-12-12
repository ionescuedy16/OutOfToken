import re
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from pydantic import ValidationError

from backend.models.contracts import (
    ArtistEvidence, ArtistProfile, DataSource, DataStatus, EventAppearance,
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
    metric, value, unit, source, status, *, scope, period, excerpt, explanation, timestamp=None,
):
    return ArtistEvidence(
        metric=metric, value=value, unit=unit, source=source, status=status,
        timestamp=timestamp or datetime.now(UTC), uncertainty=None, geographic_scope=scope,
        period=period, evidence_excerpt=excerpt, confidence_explanation=explanation,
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
        data = self.http.get_json(
            f"{self.endpoint}/{mbid}", key="musicbrainz.org",
            params={"fmt": "json", "inc": "url-rels+aliases"},
        )
        identity = self.candidate(data)
        if identity.id != artist_id:
            raise ProviderError("MusicBrainz returned a different identity")
        # A curated Wikidata link lets web research reach the exact Wikipedia articles.
        for relation in data.get("relations") or []:
            target = ((relation or {}).get("url") or {}).get("resource", "") if isinstance(relation, dict) else ""
            match = re.fullmatch(r"https://www\.wikidata\.org/wiki/(Q[1-9]\d{0,11})", target)
            if relation.get("type") == "wikidata" and match:
                identity.identifiers["wikidata"] = match[1]
                break
        artist = profile_from_candidate(identity, target_country)
        from backend.models.contracts import ArtistIntelligence
        aliases = unique_strings(row["name"] for row in data.get("aliases") or [] if isinstance(row, dict)
                                 and row.get("type") == "Artist name" and isinstance(row.get("name"), str)
                                 and len(row["name"].strip()) >= 4 and normalize(row["name"]) != normalize(artist.name))
        if aliases:
            artist.intelligence = ArtistIntelligence(aliases=aliases[:15])
        return artist


class LastFMProvider:
    def __init__(self, http, api_key):
        self.http = http
        self.api_key = api_key

    def enrich(self, artist):
        mbid = artist.identifiers.get("musicbrainz")
        if not mbid:
            return artist
        data = self.http.get_json(
            "https://ws.audioscrobbler.com/2.0/", key="ws.audioscrobbler.com",
            params={"method": "artist.getinfo", "mbid": mbid, "api_key": self.api_key, "format": "json"},
        )
        record = data.get("artist")
        if not isinstance(record, dict) or record.get("mbid") != mbid:
            raise ProviderError("Last.fm did not confirm the MusicBrainz identifier")
        try:
            source = DataSource(platform="Last.fm", url=record["url"], label="Artist.getInfo")
        except (KeyError, ValidationError):
            raise ProviderError("Last.fm did not return a usable artist source") from None
        if source.url.host not in {"last.fm", "www.last.fm"} or source.url.username or source.url.password:
            raise ProviderError("Unexpected Last.fm evidence URL")
        stats = record.get("stats") or {}
        timestamp = datetime.now(UTC)
        for key, metric, unit in (
            ("listeners", "platform_listeners", "listeners"),
            ("playcount", "platform_playcount", "plays"),
        ):
            raw = stats.get(key)
            if isinstance(raw, (str, int)) and str(raw).isascii() and str(raw).isdigit() and len(str(raw)) <= 15:
                artist.metrics[f"lastfm_{key}"] = observation(
                    metric, int(raw), unit, source, DataStatus.VERIFIED, scope="Worldwide (Last.fm)",
                    period=f"Cumulative platform snapshot as of {timestamp.date().isoformat()}",
                    excerpt=f'"{key}": "{raw}"',
                    explanation="Direct Last.fm API field for the selected MusicBrainz ID.", timestamp=timestamp,
                )
        tags = (record.get("tags") or {}).get("tag") or []
        artist.tags = unique_strings(tag.get("name") for tag in tags if isinstance(tag, dict))
        related = (record.get("similar") or {}).get("artist") or []
        artist.similar_artists = unique_strings(item.get("name") for item in related if isinstance(item, dict))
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
