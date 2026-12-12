from datetime import date
from enum import StrEnum
from typing import Literal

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


class ProviderMeasurement(Contract):
    endpoint: str
    field: str
    reported_at: str
    check: Literal["provider_reported", "consistent", "incompatible", "conflict"]


class ArtistEvidence(DataObservation):
    metric: str = Field(min_length=1)
    geographic_scope: str = Field(min_length=1)
    period: str | None
    evidence_excerpt: str | None
    confidence_explanation: str = Field(min_length=1)
    provider_measurement: ProviderMeasurement | None = None
    observed_on: date | None = None
    # How CROWDOS checked the value, separate from the data status:
    # provider_consistent / provider_unpaired / provider_conflict (Soundcharts paired checks),
    # page_verbatim (local pipeline: excerpt found on the downloaded page),
    # cited_quote (OpenAI: cited URL returned by web search, number literal in the quote),
    # organizer_dataset (CSV or organizer input), unavailable.
    validation_status: str | None = None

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
    kind: str | None = None
    edition_year: int | None = None
    performance_status: str | None = None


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


class MarketSignal(Contract):
    kind: str
    score: FiniteFloat = Field(ge=0, le=1)
    weight: FiniteFloat = Field(gt=0, le=1)
    explanation: str
    sources: list[DataSource]


class MarketRelevance(Contract):
    score: FiniteFloat | None = Field(ge=0, le=100)
    status: DataStatus
    completeness: FiniteFloat = Field(ge=0, le=1)
    confidence: FiniteFloat = Field(ge=0, le=1)
    signals: list[MarketSignal]
    method: str


class FestivalEditionObservation(Contract):
    metric: str
    value: int = Field(ge=0)
    qualifier: str
    as_of: str | None
    source: DataSource
    notes: str | None = None


class FestivalEdition(Contract):
    name: str
    year: int
    location: str
    observations: list[FestivalEditionObservation]


class ResearchSignal(Contract):
    """A cited qualitative demand signal (no numbers): popularity, momentum, fan community, demand."""
    kind: str
    claim: str
    source: DataSource
    status: DataStatus = DataStatus.ESTIMATED


class DemandFactor(Contract):
    kind: str
    label: str
    weight: FiniteFloat = Field(ge=0, le=1)
    score: FiniteFloat | None = Field(default=None, ge=0, le=1)
    status: DataStatus
    confidence: FiniteFloat = Field(ge=0, le=1)
    explanation: str
    sources: list[DataSource] = Field(default_factory=list)


class DemandPotential(Contract):
    score: FiniteFloat | None = Field(ge=0, le=100)
    status: DataStatus
    coverage: FiniteFloat = Field(ge=0, le=1)
    confidence: FiniteFloat = Field(ge=0, le=1)
    factors: list[DemandFactor]
    comparable_artists: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    forecast_use: str
    method: str


class ArtistMarket(Contract):
    country: str
    monthly_listeners: ArtistEvidence | None = None
    audience_share: ArtistEvidence | None = None
    cities: list[ArtistEvidence] = Field(default_factory=list)
    charts: list[ArtistEvidence] = Field(default_factory=list)
    trends: list[ArtistEvidence] = Field(default_factory=list)
    demographics: list[ArtistEvidence] = Field(default_factory=list)
    concert_metrics: list[ArtistEvidence] = Field(default_factory=list)
    partial_streaming: list[ArtistEvidence] = Field(default_factory=list)
    appearances: list[EventAppearance] = Field(default_factory=list)
    festival_editions: list[FestivalEdition] = Field(default_factory=list)
    co_appearances: list[str] = Field(default_factory=list)
    related_artists: list[str] = Field(default_factory=list)
    relevance: MarketRelevance
    demand_potential: DemandPotential | None = None


class DataQualityWarning(Contract):
    code: str
    message: str


IntelligenceCategory = Literal[
    "identity", "popularity", "momentum", "romania", "audience", "performance", "history",
    "scheduling", "relationships", "crowd",
]


class IntelligenceFact(Contract):
    """One structured, sourced artist fact. Basis separates measurements from interpretations."""
    category: IntelligenceCategory
    attribute: str
    value: str
    number: FiniteFloat | None = None
    unit: str | None = None
    scope: str = "WORLD"
    platform: str | None = None
    observed_on: str | None = None
    source: DataSource
    status: DataStatus
    basis: Literal["measured", "documented", "proxy", "assumption"]
    evidence: str | None = None
    usage: list[str] = Field(default_factory=list)
    retrieved_at: AwareDatetime | None = None
    conflict: bool = False


class ArtistRelationship(Contract):
    name: str
    kind: Literal["provider_similarity", "collaboration", "joint_tour", "bandmate", "co_appearance", "shared_genre", "measured_overlap"]
    status: DataStatus
    source: DataSource | None = None
    evidence: str | None = None
    shared_listener_percent: FiniteFloat | None = Field(default=None, ge=0, le=100)
    platform: str | None = None
    period: str | None = None


class ArtistIntelligence(Contract):
    depth: Literal["quick", "standard", "deep"] = "quick"
    aliases: list[str] = Field(default_factory=list)
    links: list[DataSource] = Field(default_factory=list)
    facts: list[IntelligenceFact] = Field(default_factory=list)
    relationships: list[ArtistRelationship] = Field(default_factory=list)
    completeness: dict[str, str] = Field(default_factory=dict)
    stale_categories: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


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
    market: ArtistMarket | None = None
    data_quality_warnings: list[DataQualityWarning] = Field(default_factory=list)
    research_signals: list[ResearchSignal] = Field(default_factory=list)
    intelligence: ArtistIntelligence | None = None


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


class DemoFestivalCreate(Contract):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)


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
