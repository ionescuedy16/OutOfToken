import json

from backend.models.contracts import HistoricalEvent
from backend.models.forecast import FestivalMarket, ForecastDefaults, ForecastSettings, LineupInput
from backend.services.affinity import summarize
from backend.services.festival_state import ROOT
from backend.services.ticket_forecast import compare_lineups


class UnknownForecastArtists(Exception):
    def __init__(self, ids):
        self.ids = ids


class ForecastService:
    def __init__(self, festival_store, research):
        self.festival_store = festival_store
        self.research = research

    def defaults(self):
        fixture = json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8"))
        market = FestivalMarket.model_validate(fixture["market"])
        artists = [self.research.demo.profile(record["candidate"]["id"], market.country)
                   for record in self.research.demo.records]
        return ForecastDefaults(
            market=market, settings=ForecastSettings(), artists=[summarize(artist) for artist in artists],
            lineups=[LineupInput.model_validate(lineup) for lineup in fixture["lineups"]],
        )

    def compare(self, request, *, festival=None):
        ids = set(request.candidate_artist_ids) | set(request.committed_artist_ids)
        ids.update(artist_id for lineup in request.lineups for artist_id in lineup.artist_ids)
        profiles, unavailable = [], []
        for artist_id in sorted(ids):
            try:
                profile = self.profile(artist_id, request.market.country)
            except KeyError:
                unavailable.append(artist_id)
            else:
                profiles.append(profile)
        if unavailable:
            raise UnknownForecastArtists(unavailable)
        events = [
            HistoricalEvent.model_validate(item) for item in self.research.store.list("historical_event", limit=1000)
        ]
        return compare_lineups(festival if festival is not None else self.festival_store.read(), request, profiles, events)

    def artist_impact(self, request, *, festival=None):
        """Counterfactual: existing lineup (A) vs. lineup plus the artist (B), both run by the same engine.

        No new demand model: every number is a difference of two compare_lineups runs. Missing local
        reach uses the configured reach-strength prior and widens the scenario spread. No AI calls.
        """
        from backend.models.forecast import ArtistImpact, ForecastRequest, ImpactScenario
        artist = request.artist_id
        already = artist in request.lineup_artist_ids
        reference = [item for item in dict.fromkeys(request.lineup_artist_ids) if item != artist]
        compared = [*reference, artist]
        settings = request.settings
        candidate = self.profile(artist, request.market.country)  # KeyError when the artist is not researched
        from backend.services.forecast_evidence import artist_reach, distributions
        planned = artist_reach(candidate, request.market, settings,
                               distributions(candidate, "geographic_audience_share", request.market.forecast_date))
        prior = planned.evidence_level != "measured_local"
        # Evidence-aware uncertainty: weaker reach evidence widens the conservative/optimistic range.
        widen = {"measured_local": 1.0, "partial_local": 1.2, "globally_informed": 1.4, "proxy": 1.5, "prior": 1.6}
        spread = min(0.6, settings.scenario_spread * widen[planned.evidence_level])
        run = ForecastRequest(
            market=request.market, settings=settings.model_copy(update={"scenario_spread": spread, "samples": 0}),
            lineups=[{"name": "Existing lineup", "artist_ids": reference},
                     {"name": "Existing lineup + artist", "artist_ids": compared}],
        )
        result = self.compare(run, festival=festival)
        before, after = result.scenarios
        reach = next((item for item in result.local_reach if item.artist_id == artist), None)
        strength = reach.reach_strength if reach else settings.missing_reach_strength
        potential = incremental = 0.0
        for old, new in zip(before.segments, after.segments):
            open_market = max(0.0, new.population - new.existing_ticket_owners)
            potential += open_market * new.artist_preferences.get(artist, 0.0) * strength
            incremental += open_market * max(0.0, new.lineup_interest - old.lineup_interest)
        incremental = min(incremental, potential)
        overlap = max(0.0, potential - incremental)
        # The existing lineup is held at its expected case; artist uncertainty spans the scenarios.
        # Incremental sales = min(incremental demand, inventory left after Scenario A), which keeps
        # conservative <= expected <= optimistic even when the base lineup nearly sells out.
        anchor = before.base
        left = max(0.0, result.maximum_inventory - anchor.estimated_total_ticket_sales)
        scenarios = []
        for name, case in (("conservative", "low"), ("expected", "base"), ("optimistic", "high")):
            demand = max(0.0, getattr(after, case).future_demand - getattr(before, case).future_demand)
            sold = min(demand, left)
            scenarios.append(ImpactScenario(
                name=name, additional_ticket_demand=round(demand, 1), additional_tickets_sold=round(sold, 1),
                additional_unique_attendees=round(sold * settings.show_up_rate, 1),
                total_tickets_sold=round(anchor.estimated_total_ticket_sales + sold, 1),
                remaining_inventory=round(left - sold, 1), unmet_demand=round(demand - sold, 1),
            ))
        scenarios.sort(key=lambda item: item.additional_ticket_demand)
        for item, name in zip(scenarios, ("conservative", "expected", "optimistic")):
            item.name = name
        expected = scenarios[1]
        coverage = candidate.market.demand_potential.coverage if candidate.market and candidate.market.demand_potential else None
        reliability = ("evidence_anchored" if not prior else "insufficient" if not candidate.genres
                       and planned.evidence_level == "prior" else "prior_driven")
        return ArtistImpact(
            artist_id=artist, already_in_lineup=already, reference_lineup=reference, compared_lineup=compared,
            location=request.market.location, country=request.market.country,
            market_population=request.market.population, already_sold=result.already_sold,
            maximum_inventory=result.maximum_inventory, remaining_inventory_before=round(left, 1),
            potential_interested_audience=round(potential, 1), incremental_interested_audience=round(incremental, 1),
            estimated_audience_overlap=round(overlap, 1), overlap_share=round(overlap / potential, 4) if potential else 0.0,
            estimated_conversion_rate=round(min(1.0, expected.additional_ticket_demand / incremental), 4) if incremental else None,
            scenarios=scenarios, reach_source=reach.source_status if reach else "UNAVAILABLE",
            reach_explanation=reach.explanation if reach else "Artist reach was not computed.",
            artist_reach=reach, reach_model=settings.reach_model,
            open_market=round(sum(max(0.0, item.population - item.existing_ticket_owners) for item in after.segments), 1),
            prior_driven=prior, scenario_spread_used=spread, evidence_coverage=coverage, reliability=reliability,
            assumptions=[
                f"Scenario A = existing lineup ({len(reference)} artists); Scenario B = A + this artist. Every figure is B − A from the same forecast engine.",
                f"Market population {request.market.population:,}; reach strength {strength:.3f}"
                + (" from measured local listeners." if not prior else
                   f" (adaptive: base prior {settings.missing_reach_strength:.0%} adjusted by artist evidence, {planned.evidence_level.replace('_', ' ')})."
                   if settings.reach_model == "adaptive" and planned.evidence_level != "prior" else
                   " from the configurable prior (no usable artist evidence or fixed mode)."),
                f"Conversion: baseline {settings.baseline_conversion:.0%}, artist {settings.artist_conversion:.0%}; show-up {settings.show_up_rate:.0%}; overlap strength {settings.overlap_strength:.0%}.",
                f"Scenario A sells {anchor.estimated_total_ticket_sales:,.0f} of {result.maximum_inventory:,} tickets "
                f"(expected case), leaving {left:,.0f} for the artist's incremental demand.",
                f"Conservative/optimistic scale conversions by ∓{spread:.0%}" + (" (spread widened ×1.6 because reach is prior-driven)." if prior else "."),
            ],
            limitations=[
                "Experimental, uncalibrated scenarios: not statistical confidence intervals.",
                "Worldwide listeners and historical festival attendance are never converted into tickets.",
                "Potential interested audience = open market × genre preference × reach strength; it is a modeled audience, not a measured listener count.",
                *(["No measured national listeners: the estimate is conditional on the reach-strength prior. Adjust it in Ticket Forecast settings."] if prior else []),
                *(["The artist was already in the lineup; it was removed from Scenario A to avoid double counting."] if already else []),
            ],
        )

    def profile(self, artist_id, country):
        if artist_id.startswith("demo:"):
            return self.research.demo.profile(artist_id, country)
        cached = self.research.cached(artist_id, country)
        if cached is not None:
            return cached.profile
        if artist_id.startswith("manual:"):
            profile = self.research.manual.profile(artist_id, country)
            self.research.attach_market(profile)
            return profile
        if artist_id.startswith("history:"):
            profile = self.research.history.profile(artist_id, country)
            self.research.attach_market(profile)
            return profile
        raise KeyError(artist_id)
