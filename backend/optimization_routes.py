"""Organizer optimization, timetable validation, and provider research endpoints."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import math
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import Field, FiniteFloat

from backend.models.contracts import Contract
from backend.models.research import Country, ResearchRequest
from backend.models.simulation import ScheduledPerformance, SimulationRequest
from backend.providers.firecrawl import FirecrawlClient, FirecrawlConfigError, FirecrawlError
from backend.providers.http import ProviderError
from backend.services.affinity import explain_pair_overlap
from backend.services.artist_research import ResearchBusy
from backend.services.attendee_scheduler import (
    AttendeePreferences, InfeasibleAttendeeSchedule, TimetableShow, solve_attendee_itinerary,
)
from backend.services.crowd_simulation import CrowdSimulation, cohort_for
from backend.services.festival_graph import build_graph
from backend.services.festival_state import ROOT
from backend.services.forecast_service import UnknownForecastArtists
from backend.services.multi_objective_optimizer import MultiObjectiveOptimizer, ObjectivePriorities
from backend.services.optimization_critique import critique_optimization_request, explain_strategy_with_model
from backend.services.schedule_objectives import ScheduleObjectives
from backend.services.schedule_validation import (
    include_budget_validation, include_simulated_capacity, preferred_demand_peaks, validate_schedule,
)
from backend.services.scheduling import InfeasibleSchedule, Scheduler
from backend.services.simulation_service import default_plan


class PrioritiesPayload(Contract):
    audience_satisfaction: float = Field(default=0.30, ge=0.0, le=10.0)
    audience_distribution: float = Field(default=0.25, ge=0.0, le=10.0)
    artist_exposure: float = Field(default=0.15, ge=0.0, le=10.0)
    genre_diversity: float = Field(default=0.15, ge=0.0, le=10.0)
    operational_feasibility: float = Field(default=0.15, ge=0.0, le=10.0)
    financial_performance: float = Field(default=0.0, ge=0.0, le=10.0)


Fee = Annotated[FiniteFloat, Field(ge=0, le=1_000_000_000_000)]


class CostInputs(Contract):
    artist_costs: dict[str, Fee] = Field(default_factory=dict, max_length=20)
    budget_limit: Fee | None = None


class ParetoOptimizationRequest(CostInputs):
    simulation: SimulationRequest
    user_goal: str = Field(default="", max_length=400)
    priorities: PrioritiesPayload = Field(default_factory=PrioritiesPayload)


class ValidationRequest(CostInputs):
    simulation: SimulationRequest
    schedule: list[ScheduledPerformance] = Field(max_length=40)


class AttendeeShowInput(Contract):
    performance_id: str
    artist_id: str
    artist_name: str
    stage_id: str
    day: int = Field(ge=1, le=7)
    start_minute: int = Field(ge=0, le=1439)
    end_minute: int = Field(ge=1, le=1440)
    genres: list[str] = Field(default_factory=list)


class AttendeeItineraryRequest(Contract):
    shows: list[AttendeeShowInput] = Field(min_length=1, max_length=200)
    artist_weights: dict[str, float] = Field(default_factory=dict)
    must_see_artist_ids: list[str] = Field(default_factory=list)
    min_break_minutes: int = Field(default=20, ge=0, le=180)
    max_continuous_minutes: int = Field(default=180, ge=30, le=720)
    diversity_weight: float = Field(default=0.15, ge=0.0, le=2.0)


class RankArtistItem(Contract):
    id: str = Field(min_length=1, max_length=120)
    name: str = Field(min_length=1, max_length=120)


class RankLineupRequest(Contract):
    artists: list[RankArtistItem] = Field(min_length=1, max_length=100)
    country: Country = "RO"


class FirecrawlResearchRequest(Contract):
    artist_name: str = Field(min_length=1, max_length=120)
    country: Country | None = None
    max_pages: int = Field(default=3, ge=1, le=6)
    refresh: bool = False


def build_optimization_router(store, forecasts, research_store, critique_model=None) -> APIRouter:
    router = APIRouter(prefix="/api", tags=["optimization"])

    def prepare(sim_req, *, require_venue=False):
        festival = store.read()
        if sim_req.lineup_index >= len(sim_req.forecast.lineups):
            raise HTTPException(status_code=400, detail="Selected lineup_index is out of range")
        lineup = sim_req.forecast.lineups[sim_req.lineup_index]
        forecast_days = (sim_req.forecast.market.ends_on - sim_req.forecast.market.starts_on).days + 1
        if not lineup.artist_ids or (sim_req.plan is None and forecast_days > 7):
            raise HTTPException(status_code=422, detail="Provide a lineup and a one- to seven-day plan.")
        plan = sim_req.plan or default_plan(lineup, forecast_days)
        if plan.day_count > forecast_days or {p.artist_id for p in plan.performances} != set(lineup.artist_ids):
            raise HTTPException(status_code=422, detail="Plan days and artists must match the selected festival lineup.")
        if require_venue:
            if not any((stage.capacity.value or 0) > 0 for stage in festival.stages):
                raise HTTPException(status_code=422, detail={
                    "code": "stage_capacity_required",
                    "message": "Enter a capacity above zero for at least one stage in Data Sources → Venue configuration.",
                })
            if not festival.ticket_inventory.value:
                raise HTTPException(status_code=422, detail={
                    "code": "ticket_inventory_required",
                    "message": "Set the festival's maximum ticket inventory in Ticket Forecast to model audience demand.",
                })

        research_results = []
        ids = {*sim_req.forecast.candidate_artist_ids, *sim_req.forecast.committed_artist_ids}
        for entry in sim_req.forecast.lineups:
            ids.update(entry.artist_ids)
        for aid in sorted(ids):
            try:
                # Reuse already-researched artist profiles from SQLite immediately instead of
                # blocking optimization for minutes re-scraping every artist; fetch quick metadata only if missing.
                existing = forecasts.research.cached(aid, sim_req.forecast.market.country)
                if existing is not None:
                    research = existing
                else:
                    research = forecasts.research.research(
                        ResearchRequest(artist_id=aid, country=sim_req.forecast.market.country, mode="quick"),
                        refresh=False,
                    )
                research_results.append(research.model_dump(mode="json"))
            except (ProviderError, ResearchBusy, KeyError) as exc:
                research_results.append({"artist_id": aid, "error": type(exc).__name__})
        try:
            comparison = forecasts.compare(sim_req.forecast, festival=festival)
            graph = build_graph(festival, plan.stage_distances)
        except UnknownForecastArtists as exc:
            raise HTTPException(status_code=422, detail={"missing_artist_ids": exc.ids, "research": research_results}) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        scenario = comparison.scenarios[sim_req.lineup_index]
        artists = sorted(scenario.artist_ids)
        cohort = cohort_for(scenario, artists, plan, sim_req.crowd)
        return plan, graph, comparison, artists, cohort, research_results

    def observe(sim_req, graph, plan, artists, cohort, start_date, schedule):
        settings = sim_req.crowd.model_copy(update={"tracked_agents": 0})
        model = CrowdSimulation(graph, plan, settings, cohort, artists, start_date)
        metrics, frames = model.simulate(schedule)
        return {
            "basis": "Synthetic attendee movement simulation",
            "peaks": metrics.stage_peak_population,
            "time_series": [{"day": frame.day, "minute": frame.minute, "occupancy": {
                stage: frame.zone_population[stage] for stage in metrics.stage_peak_population
            }} for frame in frames],
            "preferred_visits": metrics.preferred_performances_attended,
            "mean_walking_minutes": metrics.mean_walking_minutes,
        }

    @router.post("/optimization/validate")
    def check_proposed(req: ValidationRequest) -> dict:
        plan, graph, comparison, artists, cohort, _ = prepare(req.simulation)
        structural = validate_schedule(plan, graph, req.schedule)
        if structural["hard_constraint_violations"]:
            return structural

        peaks = preferred_demand_peaks(graph, req.schedule, cohort, artists)
        try:
            scheduler = Scheduler(plan, graph, comparison, artists, cohort)
        except (InfeasibleSchedule, ValueError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        genres = {}
        for artist in artists:
            profile = forecasts.profile(artist, req.simulation.forecast.market.country)
            genres[artist] = profile.genres + profile.subgenres
        evaluator = ScheduleObjectives(scheduler, cohort, genres)
        values = evaluator.evaluate({slot.performance_id: scheduler.make(slot) for slot in req.schedule})
        report = validate_schedule(
            plan, graph, req.schedule, capacity_peaks=peaks,
            objective_metrics={key: value for key, value in values.items() if key != "diagnostics"},
        )
        occupancy = observe(req.simulation, graph, plan, artists, cohort, comparison.market.starts_on, req.schedule)
        include_simulated_capacity(report, graph, occupancy["peaks"])
        include_budget_validation(report, [slot.artist_id for slot in req.schedule], req.artist_costs, req.budget_limit)
        return report

    @router.post("/optimization/pareto")
    def run_pareto_optimization(req: ParetoOptimizationRequest) -> dict:
        if not any((req.priorities.audience_satisfaction, req.priorities.audience_distribution,
                    req.priorities.artist_exposure, req.priorities.genre_diversity)):
            raise HTTPException(status_code=422, detail="Choose a positive weight for at least one scheduling objective.")
        sim_req = req.simulation
        plan, graph, comparison, artists, cohort, research_results = prepare(sim_req, require_venue=True)
        lineup = sim_req.forecast.lineups[sim_req.lineup_index]
        try:
            scheduler = Scheduler(plan, graph, comparison, artists, cohort)
            original = scheduler.original()
        except (InfeasibleSchedule, ValueError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        genres, profiles = {}, []
        for artist in artists:
            try:
                profile = forecasts.profile(artist, sim_req.forecast.market.country)
            except KeyError:
                continue
            genres[artist] = profile.genres + profile.subgenres
            profiles.append(profile)
        priorities = ObjectivePriorities(**req.priorities.model_dump())
        optimizer = MultiObjectiveOptimizer(
            scheduler, cohort=cohort, seed=sim_req.crowd.seed,
            observer=lambda schedule: observe(sim_req, graph, plan, artists, cohort, comparison.market.starts_on, schedule),
            artist_genres=genres, artist_costs=req.artist_costs, budget_limit=req.budget_limit,
        )
        pareto = optimizer.generate_pareto_front(original, custom_priorities=priorities)
        critique = critique_optimization_request(
            user_goal=req.user_goal, requested_priorities=priorities, pareto_result=pareto,
            data_completeness=comparison.diagnostics.mean_pair_feature_completeness,
        )
        if critique_model:
            goal_prompt = req.user_goal.strip() or "Analyze the optimized schedule trade-offs, crowd distribution, and real artist demand."
            rec_sol = next(
                (c for c in pareto.get("pareto_front", []) if c["profile"] == pareto.get("recommended_profile")),
                pareto.get("pareto_front", [None])[0],
            )
            slot_by_artist = {s["artist_id"]: s for s in (rec_sol.get("explanations", []) if rec_sol else [])}
            artist_brief = []
            for p in profiles:
                slot = slot_by_artist.get(p.id, {})
                sp_m = p.metrics.get("spotify_monthly_listeners") or p.metrics.get("soundcharts_platform_listeners")
                yt_local = p.metrics.get(f"soundcharts_youtube_local_{sim_req.forecast.market.country}")
                reported_att = [
                    {"people": int(m.value), "scope": getattr(m, "geographic_scope", k)}
                    for k, m in p.metrics.items()
                    if getattr(m, "metric", k) == "concert_attendance" and m.value is not None
                ]
                entry = {
                    "name": p.name,
                    "genres": p.genres[:4],
                    "assigned_stage": slot.get("stage_name"),
                    "assigned_day": slot.get("day"),
                    "modeled_peak_crowd": round(slot["peak_demand"]) if slot.get("peak_demand") is not None else None,
                    "stage_capacity": slot.get("stage_capacity"),
                }
                if sp_m and sp_m.value is not None:
                    entry["spotify_monthly_listeners"] = int(sp_m.value)
                if yt_local and yt_local.value is not None:
                    entry[f"youtube_views_{sim_req.forecast.market.country}"] = int(yt_local.value)
                if reported_att:
                    entry["web_verified_concert_attendance"] = reported_att[:2]
                if p.appearances:
                    entry["web_verified_appearances"] = [f"{a.name} ({a.venue or a.country})" for a in p.appearances[:3]]
                artist_brief.append(entry)
            critique["ai_analysis"] = explain_strategy_with_model(
                critique_model, goal_prompt, critique, artist_brief=artist_brief,
            )

        indices = {artist.id: i for i, artist in enumerate(comparison.affinity.artists)}
        overlaps = []
        for i, left in enumerate(profiles):
            for right in profiles[i + 1:]:
                if left.id in indices and right.id in indices:
                    cell = comparison.affinity.matrix[indices[left.id]][indices[right.id]]
                    overlaps.append(explain_pair_overlap(left, right, cell))
        return {
            "lineup": lineup.name,
            "research": research_results,
            "affinity": comparison.affinity.model_dump(mode="json"),
            "stages": [{"id": z.id, "name": z.name, "modeled_capacity": z.modeled_capacity}
                       for z in graph.zones if z.kind == "stage"],
            "day_dates": [{"day": d + 1, "date": (sim_req.forecast.market.starts_on + timedelta(days=d)).isoformat()}
                          for d in range(plan.day_count)],
            "pareto": pareto,
            "critique": critique,
            "overlap_explanations": overlaps,
            "data_completeness": comparison.diagnostics.mean_pair_feature_completeness,
        }

    @router.post("/optimization/attendee-itinerary")
    def run_attendee_itinerary(req: AttendeeItineraryRequest) -> dict:
        graph = build_graph(store.read(), [])
        stages = [z.id for z in graph.zones if z.kind == "stage"]
        distances = {(a, b): float(graph.distance[graph.index[a], graph.index[b]])
                     for a in stages for b in stages if a != b}
        shows = [
            TimetableShow(
                performance_id=s.performance_id, artist_id=s.artist_id, artist_name=s.artist_name,
                stage_id=s.stage_id, day=s.day, start_minute=s.start_minute, end_minute=s.end_minute,
                genres=tuple(g.lower().strip() for g in s.genres if g.strip()),
            ) for s in req.shows
        ]
        preferences = AttendeePreferences(
            artist_weights=req.artist_weights, must_see_artist_ids=tuple(req.must_see_artist_ids),
            min_break_minutes=req.min_break_minutes, max_continuous_minutes=req.max_continuous_minutes,
            diversity_weight=req.diversity_weight,
        )
        try:
            return solve_attendee_itinerary(shows, preferences, distances)
        except InfeasibleAttendeeSchedule as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    firecrawl = FirecrawlClient(store=research_store)

    @router.post("/research/firecrawl")
    def run_firecrawl_research(req: FirecrawlResearchRequest) -> dict:
        if os.getenv("CROWDOS_OFFLINE") == "1":
            raise HTTPException(status_code=503, detail="Offline mode disables Firecrawl. Live research requires FIRECRAWL_API_KEY.")
        try:
            return firecrawl.research_artist(
                req.artist_name, country=req.country, max_pages=req.max_pages, refresh=req.refresh,
                website=getattr(forecasts.research.web, "website", None),
            )
        except FirecrawlConfigError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except FirecrawlError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    @router.post("/optimization/rank-lineup")
    def rank_lineup_artists(req: RankLineupRequest) -> dict:
        """Fetch real artist popularity/listeners once per artist (cached in SQLite) to rank daily importance."""
        cache_ns = "artist_rank_v2"

        def score_artist(listeners: float | None, popularity: float | None, ro_reach: float | None) -> tuple[float, str]:
            score = 0.0
            if listeners and listeners > 0:
                # 10k -> ~28, 100k -> ~42, 1M -> ~58, 10M -> ~74, 50M+ -> ~92
                score = max(score, min(98.0, max(18.0, 12.0 + math.log10(max(1000.0, listeners)) * 10.6)))
            if popularity is not None and popularity > 0:
                score = max(score, min(96.0, float(popularity)))
            if ro_reach and ro_reach > 0:
                ro_boost = min(14.0, math.log10(max(100.0, ro_reach)) * 2.4)
                score = min(99.0, score + ro_boost)
            if score <= 0:
                score = 32.0
            tier = (
                "Headliner" if score >= 78
                else "Co-Headliner" if score >= 62
                else "Mid-Tier" if score >= 45
                else "Opener"
            )
            return round(score, 1), tier

        def lookup_one(item: RankArtistItem) -> dict:
            cache_key = f"{req.country}:{item.name.strip().lower()}"
            cached = research_store.get(cache_ns, cache_key)
            if isinstance(cached, dict) and cached.get("importance_score") is not None:
                return {**cached, "id": item.id, "cached": True}

            # 1. Check if artist_id already has a full researched profile in SQLite
            existing = forecasts.research.cached(item.id, req.country)
            listeners = popularity = ro_reach = None
            source_label = "Estimated"
            genres: list[str] = []

            if existing is not None:
                p = existing.profile
                genres = list(p.genres[:4])
                sp = p.metrics.get("spotify_monthly_listeners") or p.metrics.get("soundcharts_platform_listeners")
                pop = p.metrics.get("spotify_popularity")
                if sp and sp.value is not None:
                    listeners = float(sp.value)
                    source_label = "Soundcharts"
                if pop and pop.value is not None:
                    popularity = float(pop.value)
                if p.market and p.market.monthly_listeners and p.market.monthly_listeners.value:
                    ro_reach = float(p.market.monthly_listeners.value)
            else:
                # 2. Fast one-time lookup via Soundcharts (preferred) or quick search
                try:
                    search_res = forecasts.research.search(item.name, req.country)
                    candidates = getattr(search_res, "candidates", None) or []
                    best = next((c for c in candidates if c.id.startswith("sc:")), candidates[0] if candidates else None)
                    if best is not None:
                        res = forecasts.research.research(
                            ResearchRequest(artist_id=best.id, country=req.country, mode="quick"),
                            refresh=False,
                        )
                        p = res.profile
                        genres = list(p.genres[:4])
                        sp = p.metrics.get("spotify_monthly_listeners") or p.metrics.get("soundcharts_platform_listeners")
                        pop = p.metrics.get("spotify_popularity")
                        if sp and sp.value is not None:
                            listeners = float(sp.value)
                            source_label = "Soundcharts"
                        if pop and pop.value is not None:
                            popularity = float(pop.value)
                            if source_label == "Estimated":
                                source_label = "Soundcharts"
                        if p.market and p.market.monthly_listeners and p.market.monthly_listeners.value:
                            ro_reach = float(p.market.monthly_listeners.value)
                except Exception:
                    pass

            imp, tier = score_artist(listeners, popularity, ro_reach)
            record = {
                "id": item.id,
                "name": item.name,
                "spotify_monthly_listeners": int(listeners) if listeners else None,
                "spotify_popularity": round(popularity, 1) if popularity else None,
                "ro_reach": int(ro_reach) if ro_reach else None,
                "genres": genres,
                "importance_score": imp,
                "tier": tier,
                "source": source_label,
                "cached": False,
            }
            if source_label != "Estimated":
                research_store.put(cache_ns, cache_key, record, ttl=30 * 86400)
            return record

        with ThreadPoolExecutor(max_workers=2) as pool:
            ranked = list(pool.map(lookup_one, req.artists))
        return {"country": req.country, "artists": ranked}

    @router.get("/research/scientific-database")
    def get_scientific_database() -> dict:
        db_file = ROOT / Path("docs/research_database.json")
        if not db_file.exists():
            raise HTTPException(status_code=404, detail="Scientific research database not found")
        return json.loads(db_file.read_text(encoding="utf-8"))

    return router
