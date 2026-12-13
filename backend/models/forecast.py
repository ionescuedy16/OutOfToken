from datetime import date
from typing import Annotated, Literal

from pydantic import Field, FiniteFloat, StringConstraints, model_validator

from backend.models.contracts import Contract, DataSource, DataStatus
from backend.models.research import ArtistId, Country

Probability = Annotated[FiniteFloat, Field(ge=0, le=1)]
Count = Annotated[FiniteFloat, Field(ge=0)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
SegmentId = Annotated[str, StringConstraints(pattern=r"^(local|regional|travel)-(electronic|urban|guitar|mixed)$")]


class FestivalMarket(Contract):
    country: Country
    location: Label
    forecast_date: date
    starts_on: date
    ends_on: date
    population: int = Field(strict=True, gt=0, le=100_000_000)

    @model_validator(mode="after")
    def check_dates(self):
        if not self.forecast_date <= self.starts_on <= self.ends_on:
            raise ValueError("Dates must be in forecast, start and end order")
        if (self.ends_on - self.starts_on).days > 30:
            raise ValueError("Festival duration cannot exceed 31 days")
        return self


class ForecastSettings(Contract):
    interest_model: Literal["affinity_adjusted", "independent"] = "affinity_adjusted"
    baseline_interest: Probability = 0.18
    baseline_conversion: Probability = 0.20
    artist_conversion: Probability = 0.24
    missing_reach_strength: Probability = 0.35
    # Adaptive uses market audience evidence. Fixed and legacy allow comparisons with the older models.
    reach_model: Literal["adaptive", "fixed", "legacy"] = "adaptive"
    assumed_market_listener_share: Probability = 0.0025
    # Retained for the legacy logit model.
    adaptive_strength: FiniteFloat = Field(default=1.0, ge=0, le=2)
    reference_listeners: int = Field(default=5_000_000, ge=10_000, le=500_000_000)
    overlap_strength: Probability = 0.85
    show_up_rate: Probability = 0.85
    scenario_spread: Probability = 0.25
    local_accessibility: Probability = 0.95
    regional_accessibility: Probability = 0.67
    travel_accessibility: Probability = 0.35
    samples: int = Field(default=400, ge=0, le=2000)
    seed: int = Field(default=42, ge=0, le=2**32 - 1)


class LineupInput(Contract):
    name: Label
    artist_ids: list[ArtistId] = Field(max_length=100)


class FanPreference(Contract):
    segment_id: SegmentId
    artist_id: ArtistId
    preference: Probability


class ForecastRequest(Contract):
    market: FestivalMarket
    lineups: list[LineupInput] = Field(min_length=2, max_length=6)
    settings: ForecastSettings = Field(default_factory=ForecastSettings)
    candidate_artist_ids: list[ArtistId] = Field(default_factory=list, max_length=150)
    committed_artist_ids: list[ArtistId] = Field(default_factory=list, max_length=100)
    fan_preferences: list[FanPreference] = Field(default_factory=list, max_length=384)

    @model_validator(mode="after")
    def check_sets(self):
        if len({lineup.name.casefold() for lineup in self.lineups}) != len(self.lineups):
            raise ValueError("Lineup names must be distinct")
        lists = [lineup.artist_ids for lineup in self.lineups] + [self.candidate_artist_ids, self.committed_artist_ids]
        if any(len(ids) != len(set(ids)) for ids in lists):
            raise ValueError("Each artist can appear only once in an artist list")
        pool = {artist for ids in lists for artist in ids}
        if len(pool) > 32:
            raise ValueError("The comparison supports up to 32 distinct artists")
        keys = {(item.segment_id, item.artist_id) for item in self.fan_preferences}
        if len(keys) != len(self.fan_preferences) or any(artist not in pool for _, artist in keys):
            raise ValueError("Fan preferences must have distinct segment/artist pairs in the artist pool")
        return self


class ArtistSummary(Contract):
    id: ArtistId
    name: str
    context: str | None
    status: DataStatus


class FeatureScore(Contract):
    similarity: Probability
    normalized_weight: Probability
    reliability: Probability


class AffinityCell(Contract):
    score: Probability | None
    confidence: Probability
    data_completeness: Probability
    features: dict[str, FeatureScore]


class ArtistEdge(Contract):
    source: ArtistId
    target: ArtistId
    affinity: Probability
    confidence: Probability


class AffinityNetwork(Contract):
    artists: list[ArtistSummary]
    matrix: list[list[AffinityCell]]
    edges: list[ArtistEdge]
    overlap_groups: list[list[ArtistId]]


class ReachAdjustment(Contract):
    factor: str
    weight: FiniteFloat = Field(ge=0, le=1)
    contribution: FiniteFloat | None
    reliability: Probability
    logit_shift: FiniteFloat
    status: DataStatus
    explanation: str
    sources: list[DataSource] = Field(default_factory=list)


class ArtistReach(Contract):
    artist_id: ArtistId
    estimated_local_listeners: Count | None
    reach_strength: Probability
    source_status: DataStatus
    sources: list[DataSource] = Field(default_factory=list)
    explanation: str
    base_reach_strength: Probability | None = None
    evidence_level: Literal["measured_local", "partial_local", "globally_informed", "proxy", "prior"] = "prior"
    forecast_coverage: Probability = 0.0
    adjustments: list[ReachAdjustment] = Field(default_factory=list)
    audience_basis: Literal["national", "matched_share", "world_share_scenario", "city_proxy", "prior", "legacy"] = "legacy"
    modeled_market_audience: Count | None = None
    reach_low: Probability | None = None
    reach_high: Probability | None = None
    market_share_assumption: Probability | None = None


class SegmentForecast(Contract):
    id: SegmentId
    geography: str
    population: int = Field(ge=0)
    age_distribution: dict[str, Probability]
    geographic_accessibility: Probability
    music_preferences: dict[str, Probability]
    artist_preferences: dict[ArtistId, Probability]
    artist_interest: dict[ArtistId, Probability] = Field(default_factory=dict)
    baseline_festival_interest: Probability
    existing_ticket_owners: int = Field(ge=0)
    existing_ticket_ownership_probability: Probability
    lineup_interest: Probability
    baseline_future_purchase_probability: Probability
    ticket_purchase_probability: Probability
    baseline_future_demand: Count
    incremental_demand: Count
    future_ticket_sales: Count
    estimated_attendees: Count


class ForecastCase(Contract):
    baseline_future_demand: Count
    additional_lineup_demand: Count
    future_demand: Count
    total_ticket_demand: Count
    future_ticket_sales: Count
    estimated_total_ticket_sales: Count
    unmet_demand: Count
    estimated_attendees: Count


class AttendanceDemographics(Contract):
    age_counts: dict[str, Count]
    geographic_counts: dict[str, Count]


class ArtistContribution(Contract):
    artist_id: ArtistId
    demand_lost_without_artist: Count
    sales_lost_without_artist: Count


class Recommendation(Contract):
    artist_id: ArtistId
    demand_gain: Count
    sales_gain: Count
    mean_known_affinity: Probability | None
    affinity_confidence: Probability


class Sensitivity(Contract):
    seed: int
    samples: int
    sales_p10: Count
    sales_p50: Count
    sales_p90: Count
    attendance_p10: Count
    attendance_p50: Count
    attendance_p90: Count


class LineupForecast(Contract):
    name: str
    artist_ids: list[ArtistId]
    low: ForecastCase
    base: ForecastCase
    high: ForecastCase
    demographics: AttendanceDemographics
    segments: list[SegmentForecast]
    contributions: list[ArtistContribution]
    recommendations: list[Recommendation]
    demand_reduction_from_overlap: Count
    sensitivity: Sensitivity | None


class SegmentDelta(Contract):
    segment_id: SegmentId
    incremental_demand_delta: FiniteFloat


class LineupDelta(Contract):
    reference: str
    compared: str
    added: list[ArtistId]
    removed: list[ArtistId]
    baseline_demand_delta: FiniteFloat
    lineup_demand_delta: FiniteFloat
    overlap_reduction_delta: FiniteFloat
    total_sales_delta: FiniteFloat
    unconstrained_demand_delta: FiniteFloat = 0.0
    unmet_demand_delta: FiniteFloat
    attendance_delta: FiniteFloat
    largest_segment_deltas: list[SegmentDelta]


class HistorySignal(Contract):
    event_ids: list[str]
    weighted_sell_through: Probability | None
    baseline_factor: FiniteFloat


class ModelDiagnostics(Contract):
    model: Literal["heuristic_scenario"] = "heuristic_scenario"
    calibration: Literal["uncalibrated"] = "uncalibrated"
    status: DataStatus
    resolved_artist_profiles: int
    artists_with_local_reach_fraction: Probability
    mean_pair_feature_completeness: Probability | None
    mean_pair_confidence: Probability | None
    days_until_start: int
    event_days: int
    sales_horizon_factor: Probability
    duration_factor: FiniteFloat
    historical_signal: HistorySignal
    notes: list[str]


class ForecastComparison(Contract):
    festival_id: str
    market: FestivalMarket
    settings: ForecastSettings
    already_sold: int
    maximum_inventory: int
    affinity: AffinityNetwork
    local_reach: list[ArtistReach]
    scenarios: list[LineupForecast]
    comparisons: list[LineupDelta]
    diagnostics: ModelDiagnostics


class ForecastDefaults(Contract):
    market: FestivalMarket
    settings: ForecastSettings
    artists: list[ArtistSummary]
    lineups: list[LineupInput]


class ArtistImpactRequest(Contract):
    market: FestivalMarket
    settings: ForecastSettings = Field(default_factory=ForecastSettings)
    lineup_artist_ids: list[ArtistId] = Field(default_factory=list, max_length=100)
    artist_id: ArtistId


class ImpactScenario(Contract):
    name: Literal["conservative", "expected", "optimistic"]
    additional_ticket_demand: FiniteFloat
    additional_tickets_sold: FiniteFloat
    additional_unique_attendees: FiniteFloat
    total_tickets_sold: FiniteFloat
    remaining_inventory: FiniteFloat
    unmet_demand: FiniteFloat


class ArtistImpact(Contract):
    artist_id: ArtistId
    already_in_lineup: bool
    reference_lineup: list[ArtistId]
    compared_lineup: list[ArtistId]
    location: str
    country: str
    market_population: int
    already_sold: int
    maximum_inventory: int
    remaining_inventory_before: FiniteFloat
    potential_interested_audience: FiniteFloat
    incremental_interested_audience: FiniteFloat
    estimated_audience_overlap: FiniteFloat
    overlap_share: Probability
    estimated_conversion_rate: Probability | None
    scenarios: list[ImpactScenario]
    reach_source: DataStatus
    reach_explanation: str
    artist_reach: ArtistReach | None = None
    reach_model: Literal["adaptive", "fixed", "legacy"] = "adaptive"
    open_market: FiniteFloat = 0.0
    prior_driven: bool
    scenario_spread_used: Probability
    evidence_coverage: Probability | None
    reliability: Literal["evidence_anchored", "prior_driven", "insufficient"]
    status: Literal["experimental_uncalibrated"] = "experimental_uncalibrated"
    assumptions: list[str]
    limitations: list[str]
