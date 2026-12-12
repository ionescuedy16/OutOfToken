"""Artist identity resolution backed by identifiable evidence.

Same-name artists are never merged. A Romanian festival archive listing links to
a live identity (Soundcharts or MusicBrainz) only when one of these holds:

- The organizer confirmed the mapping (persisted in SQLite).
- The provider's related artists include at least two artists listed at the
  same archive editions, which is evidence about this specific artist.
- Cited OpenAI evidence says the identity is the same.
- The provider origin country equals the festival country and no conflict exists.

Origin country conflicts (for example a provider reporting US for an artist
whose related artists all play Romanian festivals) are surfaced as data-quality
warnings. The provider value is preserved and never used as audience geography.
"""

import re
from datetime import UTC, datetime

from backend.models.contracts import DataQualityWarning
from backend.models.research import IdentityAssessment
from backend.services.market_history import artist_key

SPOTIFY_PATTERNS = (
    r"^https?://open\.spotify\.com/(?:intl-[a-z]{2}/)?artist/([A-Za-z0-9]{22})(?:[/?#].*)?$",
    r"^spotify:artist:([A-Za-z0-9]{22})$",
)


def spotify_artist_id(value):
    for pattern in SPOTIFY_PATTERNS:
        if (match := re.fullmatch(pattern, (value or "").strip())):
            return match[1]
    return None


class IdentityStore:
    namespace = "identity_mapping"

    def __init__(self, store):
        self.store = store

    @staticmethod
    def key(name, country):
        return f"{artist_key(name)}|{country}"

    def confirm(self, name, country, artist_id, evidence="Confirmed by the organizer"):
        self.store.put(self.namespace, self.key(name, country), {
            "artist_id": artist_id, "name": name, "country": country, "evidence": evidence,
            "confirmed_at": datetime.now(UTC).isoformat(),
        })

    def get(self, name, country):
        return self.store.get(self.namespace, self.key(name, country))

    def confirmed(self, artist):
        record = self.get(artist.name, artist.target_country or "")
        return bool(record and record.get("artist_id") == artist.id)


def assess_identity(artist, history, identities, *, ai_verdict=None, ai_claims=()):
    """Return an IdentityAssessment and set the history-link flag the archive uses."""
    evidence, conflicts = [], []
    target = artist.target_country
    if artist.id.startswith("history:"):
        return IdentityAssessment(status="confirmed", evidence=["Archive record selected directly"])
    confirmed = identities is not None and identities.confirmed(artist)
    if confirmed:
        evidence.append("Identity confirmed by the organizer for this festival country")
    if artist.identifiers.get("spotify"):
        evidence.append(f"Spotify artist ID {artist.identifiers['spotify']}")
    if artist.identifiers.get("soundcharts"):
        evidence.append(f"Soundcharts UUID {artist.identifiers['soundcharts']}")
    peers = history.co_listed(artist.name) if history is not None else set()
    overlap = sorted({name for name in artist.similar_artists if artist_key(name) in peers})
    if len(overlap) >= 2:
        evidence.append(f"Related artists listed at the same {target} festival editions: {', '.join(overlap[:6])}")
    if ai_verdict == "same":
        evidence.extend(f"Cited web evidence: {claim}" for claim in ai_claims)
    elif ai_verdict == "different":
        conflicts.extend(f"Cited web evidence describes a different artist: {claim}" for claim in ai_claims)
    country_match = artist.country is not None and artist.country == target
    corroborated = confirmed or len(overlap) >= 2 or ai_verdict == "same" or country_match and ai_verdict != "different"
    if peers and artist.country and artist.country != target and (len(overlap) >= 2 or confirmed or ai_verdict == "same"):
        conflicts.append(
            f"Provider origin country {artist.country} conflicts with {target} identity evidence. "
            "The provider value is shown unchanged and is not used as audience geography.",
        )
    if confirmed:
        link = "confirmed"
    elif len(overlap) >= 2:
        link = "related_artists"
    elif ai_verdict == "same":
        link = "ai_cited"
    elif country_match and ai_verdict != "different":
        link = "provider_country"
    else:
        link = None
    if link and ai_verdict != "different":
        artist.identifiers["crowdos_history_link"] = link
    else:
        artist.identifiers.pop("crowdos_history_link", None)
    for message in conflicts:
        warning = DataQualityWarning(code="identity_conflict", message=message)
        if warning not in artist.data_quality_warnings:
            artist.data_quality_warnings.append(warning)
    status = "confirmed" if confirmed else "corroborated" if corroborated and ai_verdict != "different" else "uncertain"
    return IdentityAssessment(status=status, evidence=evidence, conflicts=conflicts)
