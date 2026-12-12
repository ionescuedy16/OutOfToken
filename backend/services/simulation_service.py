from backend.models.simulation import (
    PerformanceInput, SchedulePlan, SimulatedSchedule, SimulationComparison, SimulationImprovement, TimeWindow,
)
from backend.services.crowd_simulation import CrowdSimulation, cohort_for
from backend.services.festival_graph import build_graph
from backend.services.scheduling import Scheduler


def default_plan(lineup, day_count):
    return SchedulePlan(
        day_count=day_count,
        operating_hours=[TimeWindow(day=day, start_minute=900, end_minute=1320) for day in range(1, day_count + 1)],
        performances=[
            PerformanceInput(id=artist, artist_id=artist, duration_minutes=50) for artist in lineup.artist_ids
        ],
    )


class SimulationService:
    def __init__(self, festival_store, forecast_service):
        self.festival_store = festival_store
        self.forecast_service = forecast_service

    def compare(self, request, *, festival=None):
        if request.lineup_index >= len(request.forecast.lineups):
            raise ValueError("Select an existing forecast lineup")
        selected = request.forecast.lineups[request.lineup_index]
        if not selected.artist_ids:
            raise ValueError("Add at least one artist to the selected lineup")
        forecast_days = (request.forecast.market.ends_on - request.forecast.market.starts_on).days + 1
        if request.plan is None and forecast_days > 7:
            raise ValueError("Use an explicit one- to seven-day plan for longer festival forecasts")
        plan = request.plan or default_plan(selected, forecast_days)
        if plan.day_count > forecast_days:
            raise ValueError("The plan cannot exceed the forecast festival dates")
        if {item.artist_id for item in plan.performances} != set(selected.artist_ids):
            raise ValueError("The schedule must include exactly the artists selected in the forecast lineup")
        festival = festival if festival is not None else self.festival_store.read()
        forecast = self.forecast_service.compare(request.forecast, festival=festival)
        lineup = forecast.scenarios[request.lineup_index]
        graph = build_graph(festival, plan.stage_distances)
        artists = sorted(lineup.artist_ids)
        cohort = cohort_for(lineup, artists, plan, request.crowd)
        optimizer = Scheduler(plan, graph, forecast, artists, cohort)
        original = optimizer.original()
        optimized = optimizer.optimize(original)
        model = CrowdSimulation(graph, plan, request.crowd, cohort, artists, forecast.market.starts_on)

        before = self._run(optimizer, model, original)
        after = self._run(optimizer, model, optimized) if optimized != original else before
        a, b = before.metrics, after.metrics
        return SimulationComparison(
            lineup=lineup.name, status=forecast.diagnostics.status,
            estimated_total_ticket_sales=lineup.base.estimated_total_ticket_sales,
            estimated_unique_attendees=lineup.base.estimated_attendees, settings=request.crowd,
            zones=graph.zones, paths=graph.paths,
            original=before, optimized=after,
            improvement=SimulationImprovement(
                objective_cost_reduction=before.score.objective_cost - after.score.objective_cost,
                affinity_conflict_reduction=before.score.affinity_conflict - after.score.affinity_conflict,
                preferred_performances_attended_change=b.preferred_performances_attended - a.preferred_performances_attended,
                audience_satisfaction_change=b.audience_satisfaction - a.audience_satisfaction,
                walking_minutes_saved_per_attendee=a.mean_walking_minutes - b.mean_walking_minutes,
                capacity_pressure_reduction_person_minutes=a.stage_capacity_pressure_person_minutes - b.stage_capacity_pressure_person_minutes,
                peak_simultaneous_attendance_change=b.peak_simultaneous_attendance - a.peak_simultaneous_attendance,
            ),
        )

    @staticmethod
    def _run(optimizer, model, placements):
        schedule = optimizer.output(placements)
        metrics, frames = model.simulate(schedule)
        return SimulatedSchedule(schedule=schedule, score=optimizer.score(placements), metrics=metrics, frames=frames)
