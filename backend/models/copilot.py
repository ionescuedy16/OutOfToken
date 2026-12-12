from typing import Annotated, Literal

from pydantic import Field, FiniteFloat, StrictBool, StringConstraints, model_validator

from backend.models.contracts import Contract, DataSource, DataStatus
from backend.models.forecast import ArtistSummary, ForecastRequest
from backend.models.research import ArtistId, ArtistName
from backend.models.simulation import CrowdSettings, SchedulePlan

Ids = Annotated[list[ArtistId], Field(max_length=16)]
Focus = Literal["forecast", "lineup", "research", "affinity", "schedule", "simulation", "sources", "overview"]


class ScheduleContext(Contract):
    lineup_index: int = Field(ge=0, le=5)
    plan: SchedulePlan | None = None
    crowd: CrowdSettings


class CopilotContext(Contract):
    forecast: ForecastRequest
    lineup_index: int = Field(ge=0, le=5)
    candidate_ids: Ids = Field(default_factory=list)
    schedule: ScheduleContext | None = None

    @model_validator(mode="after")
    def check_lineup(self):
        if self.lineup_index >= len(self.forecast.lineups):
            raise ValueError("Select an existing lineup")
        return self


class CopilotQuestion(CopilotContext):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=700)]


class EmptyArgs(Contract):
    pass


class SearchArgs(Contract):
    name: ArtistName


class ArtistArgs(Contract):
    artist_id: ArtistId


class IncrementArgs(Contract):
    artist_id: ArtistId | None


class ScenarioArgs(Contract):
    artist_ids: Ids | None


class CompareArgs(Contract):
    first_ids: Ids | None
    second_ids: Ids


class Evidence(Contract):
    id: str
    kind: Literal["observed", "calculated", "assumption", "limitation"]
    title: str
    detail: str
    status: DataStatus | None = None
    sources: list[DataSource] = Field(default_factory=list)


class ScenarioCard(Contract):
    id: str
    label: str
    artist_ids: Ids
    artists: list[str]
    low: FiniteFloat
    base: FiniteFloat
    high: FiniteFloat
    incremental_demand: FiniteFloat
    estimated_attendees: FiniteFloat
    sales_delta: FiniteFloat | None = None
    demand_delta: FiniteFloat | None = None
    status: DataStatus


class LineupProposal(Contract):
    token: str
    lineup_name: str
    baseline: ScenarioCard
    alternative: ScenarioCard


class CopilotResponse(Contract):
    mode: Literal["responses_api", "deterministic_fallback"]
    focus: Focus
    summary: str
    evidence: list[Evidence]
    scenarios: list[ScenarioCard]
    proposal: LineupProposal | None = None
    trace: list[str]
    notice: str | None = None


class ModelSelection(Contract):
    focus: Focus
    evidence_ids: list[str]
    proposal_id: str | None


class ApplyProposal(CopilotContext):
    token: str = Field(min_length=20, max_length=100)
    confirmed: StrictBool


class AppliedProposal(Contract):
    lineup_index: int
    artist_ids: Ids
    artists: list[ArtistSummary]
