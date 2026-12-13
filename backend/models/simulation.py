from typing import Annotated, Literal

from pydantic import Field, FiniteFloat, StringConstraints, model_validator

from backend.models.contracts import Contract, DataStatus
from backend.models.forecast import Count, ForecastRequest, Label, Probability
from backend.models.research import ArtistId

PerformanceId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9:_-]{1,90}$")]
Day = Annotated[int, Field(ge=1, le=7)]
Minute = Annotated[int, Field(ge=0, le=1439)]


class TimeWindow(Contract):
    day: Day
    start_minute: Minute
    end_minute: int = Field(ge=1, le=1440)

    @model_validator(mode="after")
    def check_window(self):
        if self.end_minute <= self.start_minute:
            raise ValueError("A time window must end after it starts")
        return self


class StageWindow(TimeWindow):
    stage_id: Label


class PerformanceInput(Contract):
    id: PerformanceId
    artist_id: ArtistId
    duration_minutes: int = Field(ge=1, le=240)
    setup_minutes: int = Field(default=10, ge=0, le=120)
    transition_minutes: int = Field(default=10, ge=0, le=120)
    availability: list[TimeWindow] = Field(default_factory=list, max_length=21)
    allowed_stage_ids: list[Label] = Field(default_factory=list, max_length=16)


class PlacementInput(Contract):
    performance_id: PerformanceId
    stage_id: Label
    day: Day
    start_minute: Minute


class StageDistance(Contract):
    from_stage_id: Label
    to_stage_id: Label
    meters: FiniteFloat = Field(ge=10, le=1500)


class SchedulePlan(Contract):
    day_count: Day
    operating_hours: list[TimeWindow] = Field(min_length=1, max_length=21)
    stage_hours: list[StageWindow] = Field(default_factory=list, max_length=112)
    performances: list[PerformanceInput] = Field(min_length=1, max_length=100)
    fixed: list[PlacementInput] = Field(default_factory=list, max_length=100)
    original: list[PlacementInput] | None = Field(default=None, max_length=100)
    stage_distances: list[StageDistance] = Field(default_factory=list, max_length=30)
    allow_repeat_artists: bool = False
    grid_minutes: int = Field(default=1, ge=1, le=30)

    @model_validator(mode="after")
    def check_plan(self):
        ids = {item.id for item in self.performances}
        if len(ids) != len(self.performances):
            raise ValueError("Performance IDs must be unique")
        artists = {item.artist_id for item in self.performances}
        if not self.allow_repeat_artists and len(artists) != len(self.performances):
            raise ValueError("Repeated artists require allow_repeat_artists=true")
        if {window.day for window in self.operating_hours} != set(range(1, self.day_count + 1)):
            raise ValueError("Operating hours must cover each model day")
        for day in range(1, self.day_count + 1):
            windows = sorted((w.start_minute, w.end_minute) for w in self.operating_hours if w.day == day)
            if any(a[1] > b[0] for a, b in zip(windows, windows[1:])):
                raise ValueError("Operating windows must not overlap")
        if any(window.day > self.day_count for window in self.stage_hours):
            raise ValueError("Stage operating windows must fall within the model days")
        if any(window.day > self.day_count for item in self.performances for window in item.availability):
            raise ValueError("Availability must fall within the model days")
        if len({item.performance_id for item in self.fixed}) != len(self.fixed) or any(
            item.performance_id not in ids for item in self.fixed
        ):
            raise ValueError("Fixed placements must reference distinct performance IDs")
        if self.original is not None and (
            len(self.original) != len(ids) or {item.performance_id for item in self.original} != ids
        ):
            raise ValueError("The original schedule must place every performance once")
        pairs = {frozenset((item.from_stage_id, item.to_stage_id)) for item in self.stage_distances}
        if len(pairs) != len(self.stage_distances) or any(len(pair) != 2 for pair in pairs):
            raise ValueError("Stage distances must reference distinct pairs")
        return self


class CrowdSettings(Contract):
    agent_count: int = Field(default=2000, ge=1000, le=5000)
    seed: int = Field(default=42, ge=0, le=2**32 - 1)
    step_minutes: int = Field(default=2, ge=1, le=5)
    frame_minutes: int = Field(default=10, ge=5, le=60)
    tracked_agents: int = Field(default=48, ge=0, le=96)
    revisit_probability: Probability = 0.6


class SimulationRequest(Contract):
    forecast: ForecastRequest
    lineup_index: int = Field(default=0, ge=0, le=5)
    plan: SchedulePlan | None = None
    crowd: CrowdSettings = Field(default_factory=CrowdSettings)


class Zone(Contract):
    id: str
    name: str
    kind: Literal["stage", "entrance", "food", "rest", "toilets"]
    x: Probability
    y: Probability
    modeled_capacity: Count


class Walkway(Contract):
    start_zone: str
    end_zone: str
    meters: Count


class ScheduledPerformance(PlacementInput):
    artist_id: ArtistId
    artist_name: str
    end_minute: int
    setup_minutes: int
    transition_minutes: int
    fixed: bool


class CrowdPoint(Contract):
    id: int
    x: Probability
    y: Probability
    destination: str
    moving: bool


class CrowdFrame(Contract):
    day: Day
    minute: int
    zone_population: dict[str, Count]
    on_paths: Count
    waiting_to_arrive: Count
    departed: Count
    onsite: Count
    active_performances: dict[str, PerformanceId]
    stage_capacity_excess: dict[str, Count]
    points: list[CrowdPoint]


class DailyCrowd(Contract):
    day: Day
    date: str
    attendance: Count
    peak_simultaneous_attendance: Count


class CrowdMetrics(Contract):
    daily: list[DailyCrowd]
    peak_simultaneous_attendance: Count
    preferred_performances_attended: Count
    audience_satisfaction: Probability
    mean_walking_minutes: Count
    total_walking_person_minutes: Count
    stage_peak_population: dict[str, Count]
    stage_utilization: dict[str, Count | None]
    stage_capacity_pressure_person_minutes: Count


class ScheduleScore(Contract):
    objective_cost: Count
    affinity_conflict: Count
    unmet_preferred_access: Count
    modeled_capacity_pressure: Count
    walking_pressure: Count
    scheduling_inconvenience: Count


class SimulatedSchedule(Contract):
    schedule: list[ScheduledPerformance]
    score: ScheduleScore
    metrics: CrowdMetrics
    frames: list[CrowdFrame]


class SimulationImprovement(Contract):
    objective_cost_reduction: FiniteFloat
    affinity_conflict_reduction: FiniteFloat
    preferred_performances_attended_change: FiniteFloat
    audience_satisfaction_change: FiniteFloat
    walking_minutes_saved_per_attendee: FiniteFloat
    capacity_pressure_reduction_person_minutes: FiniteFloat
    peak_simultaneous_attendance_change: FiniteFloat


class SimulationComparison(Contract):
    lineup: str
    status: DataStatus
    method: Literal["deterministic_local_search"] = "deterministic_local_search"
    scope: Literal["illustrative_behavior_model"] = "illustrative_behavior_model"
    estimated_total_ticket_sales: Count
    estimated_unique_attendees: Count
    settings: CrowdSettings
    zones: list[Zone]
    paths: list[Walkway]
    original: SimulatedSchedule
    optimized: SimulatedSchedule
    improvement: SimulationImprovement
