from datetime import date
from typing import Annotated, Literal

from pydantic import AwareDatetime, BeforeValidator, ConfigDict, Field, FiniteFloat, HttpUrl, StringConstraints

from backend.models.contracts import ArtistImage, ArtistProfile, Contract, DataSource, DataStatus

Country = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[a-zA-Z]{2}$")]
ArtistName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
ArtistId = Annotated[str, StringConstraints(pattern=r"^((mb|sc):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|(demo|manual):[a-z0-9-]{1,60})$")]
TicketmasterId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]


class ArtistCandidate(Contract):
    id: ArtistId
    name: ArtistName
    country: Country | None = None
    kind: str | None = None
    disambiguation: str | None = None
    identifiers: dict[str, str] = Field(default_factory=dict)
    source: DataSource
    status: DataStatus


class ArtistSearch(Contract):
    candidates: list[ArtistCandidate]
    notices: list[str] = Field(default_factory=list)


class ResearchRequest(Contract):
    name: ArtistName | None = None
    artist_id: ArtistId | None = None
    country: Country


class ResearchResult(Contract):
    profile: ArtistProfile
    cached: bool
    notices: list[str] = Field(default_factory=list)


class OrganizerMetric(Contract):
    model_config = ConfigDict(str_strip_whitespace=True)
    metric: str = Field(pattern=r"^[a-z][a-z0-9_]{0,63}$")
    value: FiniteFloat = Field(ge=0)
    unit: str = Field(min_length=1, max_length=48)
    geographic_scope: str = Field(min_length=1, max_length=120)
    period: str = Field(min_length=1, max_length=120)
    evidence_excerpt: str = Field(min_length=1, max_length=500)
    source_url: HttpUrl | None = None


class ManualArtist(Contract):
    name: ArtistName
    image: ArtistImage | None = None
    artist_country: Country | None = None
    disambiguation: str | None = Field(default=None, max_length=200)
    genres: list[ArtistName] = Field(default_factory=list, max_length=20)
    ticketmaster_attraction_id: TicketmasterId | None = None
    observations: list[OrganizerMetric] = Field(default_factory=list, max_length=30)


class HistoricalCsvRow(Contract):
    model_config = ConfigDict(str_strip_whitespace=True)
    event_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    event_name: str = Field(min_length=1, max_length=160)
    starts_at: AwareDatetime
    location: str = Field(min_length=1, max_length=160)
    country: Country
    lineup: str = Field(min_length=1, max_length=2000)
    artist_ids: Annotated[
        list[ArtistId], BeforeValidator(lambda value: [part.strip() for part in value.split("|")] if isinstance(value, str) else value),
    ] = Field(default_factory=list, max_length=50)
    ticket_inventory: int | None = Field(default=None, ge=0, le=1_000_000_000)
    actual_tickets_sold: int | None = Field(default=None, ge=0, le=1_000_000_000)
    attendance_date: date | None = None
    daily_attendance: int | None = Field(default=None, ge=0, le=1_000_000_000)
    venue_capacity: int | None = Field(default=None, ge=0, le=1_000_000_000)
    source_url: HttpUrl | None = None


class ImportResult(Contract):
    imported: int


Metric = Literal[
    "platform_listeners", "platform_playcount", "geographic_audience_share",
    "age_demographic_share", "concert_attendance", "unique_tickets_sold",
    "venue_capacity", "daily_admissions",
]

METRIC_UNITS = {
    "platform_listeners": "listeners", "platform_playcount": "plays",
    "geographic_audience_share": "percent", "age_demographic_share": "percent",
    "concert_attendance": "people", "unique_tickets_sold": "tickets",
    "venue_capacity": "people", "daily_admissions": "admissions",
}
