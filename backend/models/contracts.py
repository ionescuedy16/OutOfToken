from datetime import date
from enum import StrEnum

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, FiniteFloat, HttpUrl, model_validator


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DataStatus(StrEnum):
    VERIFIED = "VERIFIED"
    USER_PROVIDED = "USER_PROVIDED"
    ESTIMATED = "ESTIMATED"
    DEMO = "DEMO"
    UNAVAILABLE = "UNAVAILABLE"


class DataSource(Contract):
    platform: str = Field(min_length=1)
    url: HttpUrl | None = None
    label: str | None = None


class Uncertainty(Contract):
    lower: FiniteFloat
    upper: FiniteFloat
    method: str = Field(min_length=1)


class DataObservation(Contract):
    value: FiniteFloat | None
    source: DataSource
    timestamp: AwareDatetime
    unit: str = Field(min_length=1)
    status: DataStatus
    uncertainty: Uncertainty | None

    @model_validator(mode="after")
    def check_value(self):
        if (self.value is None) != (self.status == DataStatus.UNAVAILABLE):
            raise ValueError("Only UNAVAILABLE observations may have a null value")
        if self.uncertainty is not None and (
            self.value is None
            or not self.uncertainty.lower <= self.value <= self.uncertainty.upper
        ):
            raise ValueError("Uncertainty bounds must include an available value")
        if self.status == DataStatus.VERIFIED and self.source.url is None:
            raise ValueError("Verified observations require a source URL")
        return self


class ArtistEvidence(DataObservation):
    metric: str = Field(min_length=1)
    geographic_scope: str = Field(min_length=1)
    period: str | None
    evidence_excerpt: str | None
    confidence_explanation: str = Field(min_length=1)
    published_on: date | None = None
    provenance_type: str | None = None

    @model_validator(mode="after")
    def check_evidence(self):
        if self.value is not None and (
            not (self.period or "").strip() or not (self.evidence_excerpt or "").strip()
        ):
            raise ValueError("Available evidence requires a period and supporting excerpt")
        if self.status == DataStatus.ESTIMATED and self.source.url is None:
            raise ValueError("Estimated research evidence requires a source URL")
        return self


class EventAppearance(Contract):
    name: str
    event_date: date | None
    venue: str | None
    country: str
    source: DataSource
    status: DataStatus
    evidence_excerpt: str | None = None


class ArtistImage(Contract):
    url: HttpUrl
    credit: str = Field(min_length=1, max_length=180)
    rights: str = Field(min_length=1, max_length=180)

    @model_validator(mode="after")
    def check_image(self):
        if self.url.scheme != "https" or self.url.username or self.url.password:
            raise ValueError("Artist image requires an HTTPS URL without embedded credentials")
        if not self.credit.strip() or not self.rights.strip():
            raise ValueError("Artist image requires attribution and usage rights")
        return self


class CatalogClaim(Contract):
    category: str
    value: str
    source: DataSource
    collected_at: AwareDatetime
    published_on: date | None = None
    status: DataStatus
    evidence: str


class ArtistProfile(Contract):
    id: str
    name: str
    image: ArtistImage | None = None
    genres: list[str] = Field(default_factory=list)
    metrics: dict[str, ArtistEvidence | DataObservation] = Field(default_factory=dict)
    sources: list[DataSource] = Field(default_factory=list)
    country: str | None = None
    target_country: str | None = None
    kind: str | None = None
    disambiguation: str | None = None
    profile_status: DataStatus = DataStatus.UNAVAILABLE
    identifiers: dict[str, str] = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list)
    subgenres: list[str] = Field(default_factory=list)
    similar_artists: list[str] = Field(default_factory=list)
    appearances: list[EventAppearance] = Field(default_factory=list)
    catalog_claims: list[CatalogClaim] = Field(default_factory=list)


class HistoricalEvent(Contract):
    id: str
    name: str
    starts_at: AwareDatetime
    artist_ids: list[str]
    metrics: dict[str, ArtistEvidence | DataObservation]
    location: str | None = None
    country: str | None = None
    lineup: list[str] = Field(default_factory=list)
    daily_attendance: dict[date, ArtistEvidence | DataObservation] = Field(default_factory=dict)
    sources: list[DataSource] = Field(default_factory=list)


class AudienceSegment(Contract):
    id: str
    label: str
    demographics: dict[str, DataObservation]
    artist_affinity: dict[str, DataObservation]


class StageConfiguration(Contract):
    id: str = Field(min_length=1)
    name: str = Field(min_length=1, max_length=80)
    capacity: DataObservation
    map_x: DataObservation
    map_y: DataObservation

    @model_validator(mode="after")
    def check_stage_values(self):
        check_count(self.capacity, "people", "Stage capacity")
        for coordinate in (self.map_x, self.map_y):
            if coordinate.unit != "ratio" or coordinate.value is None or not 0 <= coordinate.value <= 1:
                raise ValueError("Stage coordinates must be ratios between 0 and 1")
        return self


def check_count(observation: DataObservation, unit: str, label: str) -> None:
    value = observation.value
    if observation.unit != unit or value is None or value < 0 or value % 1:
        raise ValueError(f"{label} must be a nonnegative whole count in {unit}")


class FestivalConfiguration(Contract):
    id: str
    name: str
    configuration_status: DataStatus
    assumptions: list[str]
    stages: list[StageConfiguration] = Field(min_length=1)
    tickets_sold: DataObservation
    ticket_inventory: DataObservation

    @model_validator(mode="after")
    def check_configuration(self):
        check_count(self.tickets_sold, "tickets", "Tickets sold")
        check_count(self.ticket_inventory, "tickets", "Ticket inventory")
        if self.tickets_sold.value > self.ticket_inventory.value:
            raise ValueError("Tickets sold cannot exceed ticket inventory")
        stage_ids = {stage.id for stage in self.stages}
        if len(stage_ids) != len(self.stages):
            raise ValueError("Stage IDs must be unique")
        return self


class FestivalCreate(Contract):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)


class TicketInventoryUpdate(Contract):
    tickets_sold: int = Field(strict=True, ge=0, le=100_000_000)
    ticket_inventory: int = Field(strict=True, ge=0, le=100_000_000)

    @model_validator(mode="after")
    def check_inventory(self):
        if self.tickets_sold > self.ticket_inventory:
            raise ValueError("Tickets sold cannot exceed ticket inventory")
        return self


class StageUpdate(Contract):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    capacity: int = Field(strict=True, ge=0)
    map_x: FiniteFloat = Field(ge=0, le=1)
    map_y: FiniteFloat = Field(ge=0, le=1)


class LineupScenario(Contract):
    id: str
    festival_id: str
    name: str
    artist_ids: list[str]


class TicketForecast(Contract):
    scenario_id: str
    forecast_for: AwareDatetime
    projected_tickets_sold: DataObservation


class PerformanceSlot(Contract):
    id: str
    stage_id: str
    artist_id: str
    starts_at: AwareDatetime
    ends_at: AwareDatetime

    @model_validator(mode="after")
    def check_window(self):
        if self.ends_at <= self.starts_at:
            raise ValueError("A performance must end after it starts")
        return self


class SimulationFrame(Contract):
    scenario_id: str
    timestamp: AwareDatetime
    elapsed: DataObservation
    stage_occupancy: dict[str, DataObservation]
