from datetime import date
from typing import Annotated, Literal

from pydantic import AwareDatetime, BeforeValidator, ConfigDict, Field, FiniteFloat, HttpUrl, StringConstraints

from backend.models.contracts import ArtistImage, ArtistProfile, Contract, DataSource, DataStatus

Country = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[a-zA-Z]{2}$")]
ArtistName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
ArtistId = Annotated[str, StringConstraints(pattern=r"^((mb|sc):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|(demo|manual|history):[a-z0-9-]{1,60})$")]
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


ResearchMode = Literal["quick", "ai", "hybrid", "local"]
SpotifyUrl = Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=200)]


class ResearchRequest(Contract):
    name: ArtistName | None = None
    artist_id: ArtistId | None = None
    country: Country
    # Organizer-supplied article URLs. Each must still match an approved site policy.
    source_urls: list[HttpUrl] = Field(default_factory=list, max_length=5)
    # quick: Soundcharts + history, no AI. ai: always OpenAI web research. hybrid (default):
    # OpenAI only for gaps. local: LM Studio pipeline. None uses CROWDOS_RESEARCH_MODE.
    mode: ResearchMode | None = None
    # quick: structured providers and cache only. standard: targeted OpenAI searches for gaps (≤4, ~$0.10).
    # deep: broad multi-category research (≤10 searches, ~$0.25). None uses CROWDOS_RESEARCH_DEPTH.
    depth: Literal["quick", "standard", "deep"] | None = None
    # https://open.spotify.com/artist/<id> or spotify:artist:<id>; resolved through Soundcharts.
    spotify_url: SpotifyUrl | None = None


class ProviderStatus(Contract):
    stage: str
    provider: str
    status: Literal["ok", "cached", "skipped", "partial", "failed", "budget_blocked", "not_configured"]
    detail: str = ""
    duration_ms: int = Field(default=0, ge=0)


class ResearchUsage(Contract):
    model: str
    requests: int = Field(ge=0)
    web_searches: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    cached_input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    estimated_cost_usd: FiniteFloat = Field(ge=0)
    budget_usd: FiniteFloat = Field(ge=0)
    spent_usd: FiniteFloat = Field(ge=0)
    cached: bool = False


class IdentityAssessment(Contract):
    status: Literal["confirmed", "corroborated", "uncertain"]
    evidence: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)


class IdentityConfirmation(Contract):
    name: ArtistName
    country: Country
    artist_id: ArtistId


class ResearchDiagnostics(Contract):
    retrieved_sources: int = Field(default=0, ge=0)
    extracted: dict[str, int] = Field(default_factory=dict)
    accepted: dict[str, int] = Field(default_factory=dict)
    rejected: dict[str, int] = Field(default_factory=dict)
    outcome: Literal["accepted", "no_candidates", "no_accepted_evidence", "invalid_output", "incomplete", "identity_conflict"]


class ResearchResult(Contract):
    profile: ArtistProfile
    cached: bool
    notices: list[str] = Field(default_factory=list)
    mode: ResearchMode = "quick"
    depth: Literal["quick", "standard", "deep"] = "standard"
    requested_depth: Literal["quick", "standard", "deep"] | None = None
    executed_depth: Literal["quick", "standard", "deep"] | None = None
    diagnostics: ResearchDiagnostics | None = None
    researched_at: AwareDatetime | None = None
    duration_ms: int = Field(default=0, ge=0)
    providers: list[ProviderStatus] = Field(default_factory=list)
    usage: ResearchUsage | None = None
    identity: IdentityAssessment | None = None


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


class ProviderHealthItem(Contract):
    provider: str
    configured: bool
    active: bool
    role: str
    circuit_state: str = "closed"
    consecutive_failures: int = 0
    last_error: str | None = None
    supported_metrics: list[str] = Field(default_factory=list)
    required_env: list[str] = Field(default_factory=list)


class ProviderStatusResponse(Contract):
    offline: bool
    priority_order: list[str]
    providers: list[ProviderHealthItem]


class EnrichmentJobResponse(Contract):
    job_id: str
    artist_id: str
    country: Country
    state: Literal["pending", "searching", "collecting", "verifying", "completed", "partially_completed", "failed"]
    progress_detail: str | None = None
    providers_attempted: list[str] = Field(default_factory=list)
    providers_succeeded: list[str] = Field(default_factory=list)
    errors: dict[str, str] = Field(default_factory=dict)
    created_at: str
    updated_at: str


class MetricHistoryPoint(Contract):
    artist_id: str
    provider: str
    metric_name: str
    raw_metric_name: str | None = None
    metric_value: FiniteFloat
    metric_unit: str
    geographic_scope: str
    geographic_identifier: str | None = None
    collected_at: str
    source_published_at: str | None = None
    source_url: str | None = None
    confidence: FiniteFloat | None = None
    data_type: str
    metadata: dict[str, object] = Field(default_factory=dict)


Metric = Literal[
    "platform_listeners", "platform_playcount", "geographic_audience_share",
    "age_demographic_share", "concert_attendance", "unique_tickets_sold",
    "venue_capacity", "daily_admissions", "chart_position", "search_interest",
]

METRIC_UNITS = {
    "platform_listeners": "listeners", "platform_playcount": "plays",
    "geographic_audience_share": "percent", "age_demographic_share": "percent",
    "concert_attendance": "people", "unique_tickets_sold": "tickets",
    "venue_capacity": "people", "daily_admissions": "admissions",
    "chart_position": "rank", "search_interest": "index",
}
