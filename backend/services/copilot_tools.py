from dataclasses import dataclass
from time import monotonic

from pydantic import ValidationError

from backend.models.contracts import DataStatus
from backend.models.copilot import ArtistArgs, CompareArgs, EmptyArgs, Evidence, IncrementArgs, ScenarioArgs, ScenarioCard, SearchArgs
from backend.models.forecast import ForecastRequest
from backend.models.research import ResearchRequest
from backend.models.simulation import SimulationRequest
from backend.providers.http import ProviderError
from backend.services.artist_research import ResearchBusy
from backend.services.forecast_service import UnknownForecastArtists
from backend.services.scheduling import InfeasibleSchedule

TOOLS = {
    "search_artist": (SearchArgs, "Search artist identity by name in the current festival country."),
    "research_artist": (ArtistArgs, "Research an identified artist, reusing cached evidence first."),
    "get_artist_profile": (ArtistArgs, "Read an existing artist profile and its evidence."),
    "get_audience_affinity": (EmptyArgs, "Read modeled similarity of current and known candidate artists."),
    "get_festival_configuration": (EmptyArgs, "Read current festival inventory and stage capacities."),
    "get_current_lineup": (EmptyArgs, "Read the selected lineup and known candidate IDs."),
    "forecast_ticket_sales": (ScenarioArgs, "Calculate a low/base/high sales projection for artist_ids, or null for current lineup."),
    "compare_lineups": (CompareArgs, "Compare completed artist lists. Use first_ids=null for current lineup. Alternative can be proposed only against current lineup."),
    "calculate_artist_incremental_demand": (IncrementArgs, "Evaluate adding a new artist or removing an existing one. Null ranks supported candidate additions."),
    "optimize_schedule": (ScenarioArgs, "Calculate original and optimized schedules; null reuses current workspace plan if available."),
    "run_crowd_simulation": (ScenarioArgs, "Run the existing crowd simulator; null uses current lineup and workspace plan when available."),
    "compare_simulation_results": (ScenarioArgs, "Read measured differences between original and optimized simulations for one lineup."),
    "get_data_sources": (EmptyArgs, "Read provenance for the current festival, artist evidence and model assumptions."),
}

FORECAST_ASSUMPTIONS = "Heuristic forecast with synthetic audience segments and configurable conversion. Low and high are scenario bounds. Calibration evidence is unavailable."
SIM_ASSUMPTIONS = "Illustrative crowd model. Both schedules use the same seeded cohort. Optimization balances affinity, preferred access, capacity pressure, walking and timing."


def tool_schema():
    return [
        {"type": "function", "name": name, "description": desc, "strict": True,
         "parameters": model.model_json_schema()}
        for name, (model, desc) in TOOLS.items()
    ]


@dataclass
class ProposalPreview:
    baseline: ScenarioCard
    alternative: ScenarioCard


class PlanningTools:
    def __init__(self, context, forecasts, simulator, festival, progress, deadline):
        self.context, self.forecasts, self.simulator = context, forecasts, simulator
        self.festival, self.progress, self.deadline = festival, progress, deadline
        self.research = forecasts.research
        self.lineup = context.forecast.lineups[context.lineup_index]
        self.current = self.lineup.artist_ids
        self.country = context.forecast.market.country
        self.traces, self.evidence, self.cards, self.previews = [], [], [], {}
        self.forecast_cache, self.sim_cache = {}, {}
        self.external_searches, self.fresh_research = 0, 0
        self.candidates = {}
        pool = dict.fromkeys([
            *self.current, *context.candidate_ids, *context.forecast.candidate_artist_ids,
            *(id for row in context.forecast.lineups for id in row.artist_ids),
        ])
        if any(id.startswith("demo:") for id in pool):
            pool.update(dict.fromkeys(item.id for item in forecasts.defaults().artists))
        for id in list(pool)[:32]:
            try:
                profile = forecasts.profile(id, self.country)
            except KeyError:
                continue
            self.candidates[id] = profile.name

    def execute(self, name, arguments):
        if len(self.traces) >= 8 or monotonic() >= self.deadline:
            return {"error": "Copilot turn budget exhausted"}
        self.traces.append(name if name in TOOLS else "unknown_tool")
        if name not in TOOLS:
            return {"error": "Unknown planning tool"}
        self.progress(name, "working")
        index = len(self.evidence)
        try:
            args = TOOLS[name][0].model_validate(arguments)
            result = getattr(self, name)(**args.model_dump())
        except UnknownForecastArtists as error:
            result = {"error": "Research required for artist IDs: " + ", ".join(error.ids)}
        except KeyError:
            result = {"error": "Artist profile unavailable for this festival country"}
        except (ValueError, ValidationError, ProviderError, ResearchBusy, InfeasibleSchedule) as error:
            message = str(error).splitlines()[0][:220]
            result = {"error": message or "Tool could not complete"}
        if "error" in result:
            self.add("limitation", name.replace("_", " ").capitalize(), result["error"])
        self.progress(name, "limited" if "error" in result else "done")
        return {**result, "evidence_ids": [e.id for e in self.evidence[index:]]}

    def add(self, kind, title, detail, status=None, sources=()):
        unique = []
        for source in sources:
            if source.url and (source.url.username or source.url.password):
                continue
            if source not in unique:
                unique.append(source)
        item = Evidence(id=f"e{len(self.evidence)+1}", kind=kind, title=title, detail=detail,
                        status=status, sources=unique[:5])
        self.evidence.append(item)
        return item.id

    def search_artist(self, name):
        if self.external_searches >= 2:
            raise ValueError("Artist search budget reached")
        self.external_searches += 1
        data = self.research.search(name)
        matches = data.candidates[:6]
        for artist in matches:
            self.candidates[artist.id] = artist.name
            self.add("observed", artist.name, f"{artist.id} · {artist.disambiguation or artist.country or 'Origin unavailable'}",
                     artist.status, [artist.source])
        if not matches or data.notices:
            self.add("limitation", "Artist search coverage", " ".join(data.notices) or "No matching identity was found.")
        return {"artists": [{"id": a.id, "name": a.name, "context": a.disambiguation, "status": a.status} for a in matches]}

    def research_artist(self, artist_id):
        cached = self.research.cached(artist_id, self.country)
        if cached is None and not artist_id.startswith("demo:"):
            if self.fresh_research:
                raise ValueError("Fresh artist research budget reached; use cached profiles for further comparisons")
            self.fresh_research += 1
        # QUICK keeps Copilot turns within their time budget and never spends OpenAI research budget.
        result = cached or self.research.research(ResearchRequest(artist_id=artist_id, country=self.country, mode="quick"))
        for note in result.notices:
            self.add("limitation", "Research coverage", note)
        return self._profile(result.profile, result.cached)

    def get_artist_profile(self, artist_id):
        return self._profile(self.forecasts.profile(artist_id, self.country))

    def _profile(self, profile, cached=None):
        self.candidates[profile.id] = profile.name
        self.add("observed", profile.name, f"{profile.id} · Genres: {', '.join(profile.genres[:6]) or 'Unavailable'}",
                 profile.profile_status, profile.sources)
        available = [(key, item) for key, item in profile.metrics.items() if item.value is not None]
        for key, item in available[:5]:
            scope = getattr(item, "geographic_scope", None)
            label = getattr(item, "metric", key).replace("_", " ")
            self.add("calculated" if item.status == DataStatus.ESTIMATED else "observed", label,
                     f"{item.value:,.2f} {item.unit}" + (f" · {scope}" if scope else ""), item.status, [item.source])
        if not available or not any(getattr(item, "metric", "") == "age_demographic_share" for _, item in available):
            self.add("limitation", "Demographic evidence", "An age distribution is unavailable for this profile.", DataStatus.UNAVAILABLE)
        return {"artist_id": profile.id, "name": profile.name, "status": profile.profile_status, "cached": cached}

    def get_festival_configuration(self):
        f = self.festival
        self.add("observed", "Tickets already sold", f"{f.tickets_sold.value:,.0f}", f.tickets_sold.status, [f.tickets_sold.source])
        self.add("observed", "Maximum ticket inventory", f"{f.ticket_inventory.value:,.0f}", f.ticket_inventory.status, [f.ticket_inventory.source])
        self.add("observed", "Stage configuration", ", ".join(f"{s.name}: {s.capacity.value:,.0f}" for s in f.stages),
                 f.configuration_status, [s.capacity.source for s in f.stages])
        return {"festival": f.name, "country": self.country, "sold": f.tickets_sold.value, "inventory": f.ticket_inventory.value}

    def labels(self, ids):
        return [self.candidates.get(id, id) for id in ids]

    def get_current_lineup(self):
        self.add("observed", self.lineup.name, ", ".join(self.labels(self.current)) or "Empty lineup", DataStatus.USER_PROVIDED)
        return {"artist_ids": self.current, "known_candidates": [
            {"id": id, "name": name} for id, name in list(self.candidates.items())[:20]
        ]}

    def _forecast(self, first, second):
        if len(first) != len(set(first)) or len(second) != len(set(second)):
            raise ValueError("An artist can appear only once in a lineup")
        key = tuple(first), tuple(second)
        if key not in self.forecast_cache:
            if len(self.forecast_cache) >= 4:
                raise ValueError("Forecast calculation budget reached")
            pool = list(dict.fromkeys([*first, *second, *self.context.forecast.committed_artist_ids, *self.candidates]))[:32]
            req = ForecastRequest.model_validate({
                **self.context.forecast.model_dump(), "settings": {**self.context.forecast.settings.model_dump(), "samples": 0},
                "lineups": [{"name": "Reference", "artist_ids": first}, {"name": "Alternative", "artist_ids": second}],
                "candidate_artist_ids": pool,
                "fan_preferences": [p.model_dump() for p in self.context.forecast.fan_preferences if p.artist_id in pool],
            })
            result = self.forecasts.compare(req, festival=self.festival)
            self.candidates.update({a.id: a.name for a in result.affinity.artists})
            self.forecast_cache[key] = result
        return self.forecast_cache[key]

    def _card(self, scenario, label, status, reference=None):
        card = ScenarioCard(
            id=f"s{len(self.cards)+1}", label=label, artist_ids=scenario.artist_ids, artists=self.labels(scenario.artist_ids),
            low=scenario.low.estimated_total_ticket_sales, base=scenario.base.estimated_total_ticket_sales,
            high=scenario.high.estimated_total_ticket_sales, estimated_attendees=scenario.base.estimated_attendees,
            incremental_demand=scenario.base.additional_lineup_demand,
            sales_delta=scenario.base.estimated_total_ticket_sales-reference.base if reference else None,
            demand_delta=scenario.base.additional_lineup_demand-reference.incremental_demand if reference else None,
            status=status,
        )
        self.cards.append(card)
        self.add("calculated", label, f"Low / base / high sales: {card.low:,.0f} / {card.base:,.0f} / {card.high:,.0f}. "
                 f"Lineup-attributable demand: {card.incremental_demand:,.0f}. "
                 + (f"Sales delta: {card.sales_delta:+,.0f}. Demand delta: {card.demand_delta:+,.0f}." if reference else ""), status)
        return card

    def forecast_ticket_sales(self, artist_ids):
        ids = self.current if artist_ids is None else artist_ids
        result = self._forecast(ids, ids)
        card = self._card(result.scenarios[0], "Current forecast" if ids == self.current else "Scenario forecast", result.diagnostics.status)
        self.add("assumption", "Model and uncertainty", FORECAST_ASSUMPTIONS)
        return {"scenario_id": card.id, "base_sales": card.base}

    def compare_lineups(self, first_ids, second_ids):
        first = self.current if first_ids is None else first_ids
        result = self._forecast(first, second_ids)
        before, after = result.scenarios
        baseline = self._card(before, self.lineup.name if set(first) == set(self.current) else "Reference scenario", result.diagnostics.status)
        alternative = self._card(after, "Alternative scenario", result.diagnostics.status, baseline)
        self.add("assumption", "Model and uncertainty", FORECAST_ASSUMPTIONS)
        if set(first) == set(self.current) and set(second_ids) != set(first):
            self.previews[alternative.id] = ProposalPreview(baseline, alternative)
        return {"baseline_id": baseline.id, "alternative_id": alternative.id, "sales_delta": alternative.sales_delta,
                "proposal_id": alternative.id if alternative.id in self.previews else None}

    def calculate_artist_incremental_demand(self, artist_id):
        if artist_id is not None:
            alternate = [id for id in self.current if id != artist_id] if artist_id in self.current else [*self.current, artist_id]
            return self.compare_lineups(None, alternate)
        result = self._forecast(self.current, self.current)
        rows = sorted(result.scenarios[0].recommendations, key=lambda row: (-row.sales_gain, -row.demand_gain))[:3]
        for index, item in enumerate(rows):
            name = self.labels([item.artist_id])[0]
            self.add("calculated", f"Top modeled addition: {name}" if index == 0 else name,
                     f"Additional modeled demand: {item.demand_gain:+,.0f}. Inventory-bounded sales change: {item.sales_gain:+,.0f}.",
                     result.diagnostics.status)
        self.add("assumption", "Model and uncertainty", FORECAST_ASSUMPTIONS)
        if not rows:
            self.add("limitation", "Candidate coverage", "No researched additions are available for this lineup.")
        return {"recommendations": [row.model_dump(mode="json") for row in rows]}

    def get_audience_affinity(self):
        result = self._forecast(self.current, self.current)
        artists = result.affinity.artists
        rows = []
        for i, artist in enumerate(artists):
            for j in range(i):
                peer = artists[j]
                cell = result.affinity.matrix[i][j]
                if cell.score is not None and (artist.id in self.current or peer.id in self.current):
                    rows.append((artist.name, peer.name, cell.score, cell.confidence))
        for artist, peer, score, confidence in rows[:8]:
            self.add("calculated", f"{artist} / {peer}", f"Affinity {score:.2f} · Evidence confidence {confidence:.2f}.", result.diagnostics.status)
        if not rows:
            self.add("limitation", "Affinity evidence", "Comparable evidence is unavailable for these artists.")
        self.add("assumption", "Affinity metric", "Affinity is modeled similarity. Measured fan overlap is unavailable.")
        return {"pairs": rows[:8]}

    def _simulate(self, artist_ids):
        ids = self.current if artist_ids is None else artist_ids
        key = tuple(ids)
        if key not in self.sim_cache:
            if self.sim_cache:
                raise ValueError("Simulation budget reached; run another turn to evaluate a different lineup")
            schedule = self.context.schedule if ids == self.current else None
            if schedule and schedule.lineup_index != self.context.lineup_index:
                schedule = None
            forecast = self.context.forecast
            pool = set(ids) | set(self.current) | set(forecast.candidate_artist_ids) | set(forecast.committed_artist_ids)
            reference = "Reference snapshot" if self.lineup.name.casefold() != "reference snapshot" else "Reference replay"
            payload = {**forecast.model_dump(), "settings": {**forecast.settings.model_dump(), "samples": 0}}
            index = self.context.lineup_index
            if ids != self.current:
                payload["fan_preferences"] = [p.model_dump() for p in forecast.fan_preferences if p.artist_id in pool]
                payload["lineups"] = [{"name": self.lineup.name, "artist_ids": ids}, {"name": reference, "artist_ids": self.current}]
                index = 0
            req = SimulationRequest.model_validate({
                "forecast": payload, "lineup_index": index,
                "plan": schedule.plan if schedule else None,
                "crowd": {**(schedule.crowd.model_dump() if schedule else {}), "tracked_agents": 0},
            })
            self.sim_cache[key] = self.simulator.compare(req, festival=self.festival)
        return self.sim_cache[key]

    def optimize_schedule(self, artist_ids):
        result = self._simulate(artist_ids)
        before = {p.performance_id: p for p in result.original.schedule}
        for slot in result.optimized.schedule[:8]:
            original = before[slot.performance_id]
            if original != slot:
                self.add("calculated", slot.artist_name,
                         f"Day {original.day}, {original.start_minute//60:02}:{original.start_minute%60:02} on {original.stage_id} → "
                         f"Day {slot.day}, {slot.start_minute//60:02}:{slot.start_minute%60:02} on {slot.stage_id}.", result.status)
        self.add("calculated", "Scheduling objective", f"Cost {result.original.score.objective_cost:.3f} → {result.optimized.score.objective_cost:.3f}. "
                 f"Affinity conflict reduction {result.improvement.affinity_conflict_reduction:.3f}.", result.status)
        a, b = result.original.score, result.optimized.score
        self.add("calculated", "What changed in the objective",
                 f"Missed preferred access {a.unmet_preferred_access:.3f} → {b.unmet_preferred_access:.3f}; "
                 f"modeled capacity pressure {a.modeled_capacity_pressure:.3f} → {b.modeled_capacity_pressure:.3f}; "
                 f"walking pressure {a.walking_pressure:.3f} → {b.walking_pressure:.3f}.", result.status)
        self.add("assumption", "Optimization trade-offs", SIM_ASSUMPTIONS)
        return {"objective_cost_reduction": result.improvement.objective_cost_reduction}

    def run_crowd_simulation(self, artist_ids):
        return self.compare_simulation_results(artist_ids)

    def compare_simulation_results(self, artist_ids):
        result = self._simulate(artist_ids)
        a, b = result.original.metrics, result.optimized.metrics
        for label, unit, first, second in (
            ("Preferred performance visits", "", a.preferred_performances_attended, b.preferred_performances_attended),
            ("Walking per attendee", " minutes", a.mean_walking_minutes, b.mean_walking_minutes),
            ("Stage capacity pressure", " person-minutes", a.stage_capacity_pressure_person_minutes, b.stage_capacity_pressure_person_minutes),
            ("Peak simultaneous attendance", " people", a.peak_simultaneous_attendance, b.peak_simultaneous_attendance),
        ):
            self.add("calculated", label, f"Original {first:,.2f}{unit} → optimized {second:,.2f}{unit}.", result.status)
        self.add("assumption", "Crowd model", SIM_ASSUMPTIONS)
        return {"changes": result.improvement.model_dump(mode="json")}

    def get_data_sources(self):
        for artist in self.current[:6]:
            try:
                profile = self.forecasts.profile(artist, self.country)
            except KeyError:
                self.add("limitation", "Artist provenance", f"Profile unavailable for {artist}.")
                continue
            sources = [*profile.sources, *(metric.source for metric in profile.metrics.values() if metric.value is not None)]
            self.add("observed", profile.name, "Profile and metric provenance", profile.profile_status, sources)
        self.get_festival_configuration()
        self.add("assumption", "Calculation sources", FORECAST_ASSUMPTIONS)
        return {"sources": [s.model_dump(mode="json") for e in self.evidence for s in e.sources][:12]}
