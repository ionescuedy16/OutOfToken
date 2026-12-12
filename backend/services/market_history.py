"""Romanian festival lineup snapshots and edition-level observations."""

import csv
import logging
from pathlib import Path
from hashlib import sha256

from pydantic import ValidationError

from backend.models.contracts import DataSource, DataStatus, EventAppearance, FestivalEdition, FestivalEditionObservation
from backend.models.research import ArtistCandidate
from backend.providers.artists import profile_from_candidate
from backend.providers.web_research import fold

FESTIVALS = {
    "beach, please!": "Costinești",
    "untold": "Cluj-Napoca",
    "electric castle": "Bonțida",
    "neversea": "Constanța",
    "saga": "Bucharest",
}


def artist_key(name):
    return " ".join(fold(name).split())


class MarketHistory:
    def __init__(self, directory: Path):
        self.lineups = {}
        self.metrics = {}
        self.candidates = {}
        self.disputes = {}
        for row in self._rows(directory / "festival_history.csv"):
            key = self._edition(row)
            name = (row.get("artist") or "").strip()
            source = self._source(row, "Romanian festival lineup")
            if key and name and source:
                identity = artist_key(name)
                self.lineups.setdefault(key, {}).setdefault(identity, (name, source))
                if row.get("performance_status") in {"cancelled", "disputed"}:
                    alternate = self._source({"source_url": row.get("performance_source_url")}, "Performance status reporting")
                    if alternate:
                        self.disputes[(key, identity)] = (row["performance_status"], alternate)
                if identity not in self.candidates and len(name) <= 120:
                    self.candidates[identity] = ArtistCandidate(
                        id=f"history:{sha256(identity.encode()).hexdigest()[:20]}", name=name,
                        disambiguation="Listed in the Romanian festival archive", source=source,
                        status=DataStatus.USER_PROVIDED,
                    )
        for row in self._rows(directory / "festival_editions.csv"):
            key = self._edition(row)
            if key is None:
                continue
            for column, metric in (
                ("attendance", "reported_edition_attendance"),
                ("tickets_sold", "edition_tickets_sold"),
                ("capacity", "edition_capacity"),
            ):
                if column == "attendance" and "cumulative daily visits" in (row.get("notes") or ""):
                    metric = "cumulative_admissions"
                self._add(key, metric, row.get(column), row, row.get(f"{column}_qualifier"))
        for row in self._rows(directory / "festival_sales_observations.csv"):
            key = self._edition(row)
            if key:
                self._add(key, row.get("metric"), row.get("value"), row, row.get("qualifier"))

    @staticmethod
    def _rows(path):
        if not path.is_file():
            return
        try:
            with path.open(encoding="utf-8-sig", newline="") as file:
                yield from csv.DictReader(file, strict=True)
        except (OSError, UnicodeError, csv.Error):
            logging.getLogger(__name__).warning("Could not read historical CSV %s", path.name)

    @staticmethod
    def _edition(row):
        festival = artist_key(row.get("festival") or "")
        year = row.get("year") or ""
        if festival in FESTIVALS and year.isascii() and len(year) == 4 and year.isdigit():
            return festival, int(year)
        return None

    @staticmethod
    def _source(row, label):
        if row.get("source_url"):
            try:
                return DataSource(platform="Romanian festival history CSV", url=row["source_url"], label=label)
            except ValidationError:
                pass
        return None

    def _add(self, key, metric, value, row, qualifier):
        if not metric or not value or not value.isascii() or not value.isdigit() or len(value) > 10:
            return
        source = self._source(row, "Festival-wide observation")
        if source:
            self.metrics.setdefault(key, []).append(FestivalEditionObservation(
                metric=metric, value=int(value), qualifier=qualifier or "reported",
                as_of=row.get("as_of") or None, notes=row.get("notes") or None, source=source,
            ))

    def search(self, name):
        candidate = self.candidates.get(artist_key(name))
        return [candidate] if candidate else []

    def profile(self, artist_id, country):
        candidate = next((item for item in self.candidates.values() if item.id == artist_id), None)
        if candidate is None:
            raise KeyError(artist_id)
        return profile_from_candidate(candidate, country)

    def listings(self, names, as_of_year):
        """Archive editions for other artists (comparables). Evidence about them, never about the subject."""
        found = {}
        for (festival, year), lineup in self.lineups.items():
            if year > as_of_year:
                continue
            for name in names:
                key = artist_key(name)
                if key in lineup and ((festival, year), key) not in self.disputes:
                    found.setdefault(lineup[key][0], []).append((festival, year, lineup[key][1]))
        return found

    def co_listed(self, name):
        """Folded names of artists listed at any archive edition that also lists ``name``."""
        key = artist_key(name)
        return {peer for lineup in self.lineups.values() if key in lineup for peer in lineup if peer != key}

    def for_artist(self, artist, as_of):
        if artist.target_country != "RO" or artist.profile_status == DataStatus.DEMO:
            return [], [], [], []
        key = artist_key(artist.name)
        # Never link archive rows by name alone: a live identity needs a recorded identity link
        # (organizer confirmation, related-artist overlap, cited AI evidence or matching provider country).
        if not artist.id.startswith(("history:", "manual:")) and not artist.identifiers.get("crowdos_history_link"):
            return [], [], [], []
        appearances, editions, related, local_similar = [], [], {}, {}
        similar = {artist_key(name) for name in artist.similar_artists}
        for (festival, year), lineup in sorted(self.lineups.items(), key=lambda pair: (-pair[0][1], pair[0][0])):
            if year > as_of.year or key not in lineup:
                continue
            name, source = lineup[key]
            location = FESTIVALS[festival]
            title = {"beach, please!": "Beach, Please!", "untold": "UNTOLD", "saga": "SAGA"}.get(
                festival, festival.title(),
            )
            status, alternate = self.disputes.get(((festival, year), key), ("listed", None))
            appearances.append(EventAppearance(
                name=title, event_date=None, venue=location, country="RO", kind="festival", edition_year=year,
                source=alternate or source, status=DataStatus.USER_PROVIDED, performance_status=status,
                evidence_excerpt=(f"{name} is listed in the {year} {title} edition lineup CSV. "
                                  "Contemporaneous reporting describes a cancellation." if alternate else
                                  f"{name} is listed in the {year} {title} edition lineup CSV."),
            ))
            editions.append(FestivalEdition(
                name=title, year=year, location=location, observations=self.metrics.get((festival, year), []),
            ))
            for peer, (peer_name, _) in lineup.items():
                if peer != key and alternate is None and ((festival, year), peer) not in self.disputes:
                    related.setdefault(peer, peer_name)
        for edition, lineup in self.lineups.items():
            if edition[1] > as_of.year:
                continue
            for peer in similar & lineup.keys():
                if peer != key and (edition, peer) not in self.disputes:
                    local_similar[peer] = lineup[peer][0]
        return appearances, editions, list(related.values())[:15], sorted(local_similar.values())
