import json
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase

import httpx
import numpy as np
from pydantic import ValidationError

from backend.main import create_app
from backend.models.contracts import ArtistEvidence, ArtistProfile, DataObservation, DataSource, DataStatus, HistoricalEvent
from backend.models.forecast import ForecastRequest
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider
from backend.services.artist_research import ArtistResearchService
from backend.services.audience import allocate_owners
from backend.services.festival_state import FestivalStore, ROOT
from backend.services.forecast_evidence import comparison_distribution, distributions
from backend.services.forecast_service import ForecastService
from backend.services.history import read_history
from backend.services.research_store import ResearchStore
from backend.services.ticket_forecast import compare_lineups

NEON = "demo:neon-tide"
BAND = "demo:neon-tide-band"
HARBOR = "demo:harbor-static"


class ForecastTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.store = FestivalStore(root / "festival.json", seed=ROOT / "data" / "festival_demo.json")
        rstore = ResearchStore(root / "research.sqlite3")
        self.research = ArtistResearchService(
            rstore, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(rstore),
        )
        self.service = ForecastService(self.store, self.research)
        demo_data = json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8"))
        self.defaults = self.service.defaults().model_copy(update={
            "market": ForecastRequest.model_fields["market"].annotation.model_validate(demo_data["market"]),
            "lineups": demo_data["lineups"],
        })

    def request(self, **overrides):
        base = self.defaults.model_dump(mode="json")
        payload = {key: base[key] for key in ("market", "lineups", "settings")}
        for key in ("market", "settings"):
            if key in overrides:
                payload[key].update(overrides.pop(key))
        return ForecastRequest.model_validate({**payload, **overrides})

    def test_population_ownership_and_demographics_conserve_totals(self):
        result = self.service.compare(self.request())
        first, second = result.scenarios
        for scenario in result.scenarios:
            self.assertEqual(sum(row.population for row in scenario.segments), result.market.population)
            self.assertEqual(sum(row.existing_ticket_owners for row in scenario.segments), result.already_sold)
            self.assertAlmostEqual(sum(row.future_ticket_sales for row in scenario.segments), scenario.base.future_ticket_sales)
            self.assertAlmostEqual(sum(scenario.demographics.age_counts.values()), scenario.base.estimated_attendees)
            self.assertAlmostEqual(sum(scenario.demographics.geographic_counts.values()), scenario.base.estimated_attendees)
            for row in scenario.segments:
                self.assertAlmostEqual(sum(row.age_distribution.values()), 1)
                self.assertAlmostEqual(sum(row.music_preferences.values()), 1)
                self.assertLessEqual(row.existing_ticket_owners, row.population)
                for probability in (
                    row.ticket_purchase_probability, row.lineup_interest, row.geographic_accessibility,
                    row.baseline_future_purchase_probability, row.existing_ticket_ownership_probability,
                    *row.artist_preferences.values(),
                ):
                    self.assertTrue(0 <= probability <= 1)
        self.assertEqual([row.existing_ticket_owners for row in first.segments],
                         [row.existing_ticket_owners for row in second.segments])
        self.assertEqual(first.base.baseline_future_demand, second.base.baseline_future_demand)

    def test_ticket_and_inventory_constraints_include_sellout_and_no_opportunity(self):
        request = self.request(settings={"baseline_conversion": 1, "artist_conversion": 1, "baseline_interest": 1})
        festival = self.store.read()
        festival.ticket_inventory.value = 30_005
        profiles = [self.service.profile(id, "RO") for id in (NEON, BAND, HARBOR)]
        result = compare_lineups(festival, request, profiles, [])
        for scenario in result.scenarios:
            for case in (scenario.low, scenario.base, scenario.high):
                self.assertEqual(case.estimated_total_ticket_sales, 30_005)
                self.assertGreater(case.unmet_demand, 0)
                self.assertAlmostEqual(case.total_ticket_demand, case.estimated_total_ticket_sales + case.unmet_demand)
        festival.ticket_inventory.value = 30_000
        sold_out = compare_lineups(festival, request, profiles, []).scenarios[0].base
        self.assertEqual(sold_out.estimated_total_ticket_sales, 30_000)
        self.assertEqual(sold_out.future_ticket_sales, 0)
        self.assertGreater(sold_out.unmet_demand, 0)
        for scenario in self.service.compare(self.request(
            market={"forecast_date": "2027-07-09"},
        )).scenarios:
            self.assertEqual(scenario.base.future_ticket_sales, 0)
            self.assertEqual(scenario.base.additional_lineup_demand, 0)

    def test_seed_and_artist_order_are_deterministic(self):
        request = self.request()
        first = self.service.compare(request)
        reordered = request.model_copy(update={"lineups": [
            item.model_copy(update={"artist_ids": item.artist_ids[::-1]}) for item in request.lineups
        ]})
        self.assertEqual(first.model_dump_json(), self.service.compare(reordered).model_dump_json())
        changed_seed = self.service.compare(self.request(settings={"seed": 64}))
        self.assertEqual(first.scenarios[0].base, changed_seed.scenarios[0].base)
        self.assertNotEqual(first.scenarios[0].sensitivity.sales_p10, changed_seed.scenarios[0].sensitivity.sales_p10)
        self.assertLessEqual(first.scenarios[0].low.estimated_total_ticket_sales, first.scenarios[0].base.estimated_total_ticket_sales)
        self.assertLessEqual(first.scenarios[0].base.estimated_total_ticket_sales, first.scenarios[0].high.estimated_total_ticket_sales)

    def test_add_remove_replace_and_overlapping_audiences(self):
        lineups = [
            {"name": "Baseline", "artist_ids": []},
            {"name": "One", "artist_ids": [NEON]},
            {"name": "Two", "artist_ids": [NEON, HARBOR]},
            {"name": "Other", "artist_ids": [HARBOR]},
        ]
        fixed = [NEON]
        request = self.request(lineups=lineups, committed_artist_ids=fixed, candidate_artist_ids=[BAND])
        result = self.service.compare(request)
        empty, one, two, other = result.scenarios
        self.assertEqual(empty.base.additional_lineup_demand, 0)
        self.assertGreater(two.base.additional_lineup_demand, one.base.additional_lineup_demand)
        self.assertLess(two.base.additional_lineup_demand, one.base.additional_lineup_demand + other.base.additional_lineup_demand)
        self.assertGreater(two.demand_reduction_from_overlap, 0)
        harbor = next(item for item in two.contributions if item.artist_id == HARBOR)
        self.assertAlmostEqual(harbor.demand_lost_without_artist, two.base.future_demand - one.base.future_demand)
        self.assertIn(BAND, {item.artist_id for item in two.recommendations})
        independent = self.service.compare(self.request(
            lineups=lineups, committed_artist_ids=fixed, candidate_artist_ids=[BAND],
            settings={"interest_model": "independent"},
        ))
        self.assertEqual(independent.scenarios[2].demand_reduction_from_overlap, 0)
        self.assertGreater(independent.scenarios[2].base.additional_lineup_demand, two.base.additional_lineup_demand)
        replaced = self.service.compare(self.request(lineups=lineups[1:2] + lineups[3:])).comparisons[0]
        self.assertEqual(replaced.added, [HARBOR])
        self.assertEqual(replaced.removed, [NEON])
        self.assertEqual(replaced.baseline_demand_delta, 0)

    def test_missing_signals_are_null_and_known_weights_renormalize(self):
        request = self.request(lineups=[{"name": "First", "artist_ids": [NEON]}, {"name": "Other", "artist_ids": [HARBOR]}])
        a = ArtistProfile(id=NEON, name="A")
        b = ArtistProfile(id=HARBOR, name="B")
        absent = compare_lineups(self.store.read(), request, [a, b], [])
        cell = absent.affinity.matrix[0][1]
        self.assertIsNone(cell.score)
        self.assertEqual(cell.confidence, 0)
        self.assertIsNone(absent.local_reach[0].estimated_local_listeners)
        self.assertEqual(absent.local_reach[0].reach_strength, request.settings.missing_reach_strength)
        a.genres = b.genres = ["House"]
        partial = compare_lineups(self.store.read(), request, [a, b], [])
        cell = partial.affinity.matrix[0][1]
        self.assertEqual(cell, partial.affinity.matrix[1][0])
        self.assertEqual(cell.score, 1)
        self.assertEqual(cell.features["genre"].normalized_weight, 1)
        self.assertAlmostEqual(cell.data_completeness, 0.3)
        self.assertLess(cell.confidence, 0.3)

    def test_population_period_and_cutoff_gate_comparable_distribution(self):
        cutoff = self.defaults.market.forecast_date
        def profile(id, scope, timestamp, period="2026"):
            value = ArtistEvidence(
                metric="age_demographic_share", value=40, unit="percent", status=DataStatus.USER_PROVIDED,
                source=DataSource(platform="Same platform"), timestamp=timestamp, uncertainty=None,
                geographic_scope=scope, period=period, evidence_excerpt="40%", confidence_explanation="Organizer sample",
            )
            return ArtistProfile(id=id, name=id, metrics={"age": value})
        now = datetime(2026, 12, 10, tzinfo=UTC)
        stream = profile(NEON, "streaming_listeners:RO:18-24", now)
        geo = distributions(stream, "age_demographic_share", cutoff)
        for other in (
            profile(BAND, "social_followers:RO:18-24", now),
            profile(BAND, "streaming_listeners:GB:18-24", now),
            profile(BAND, "streaming_listeners:RO:18-24", now, period="2025"),
            profile(BAND, "streaming_listeners:RO:18-24", datetime(2027, 1, 1, tzinfo=UTC)),
        ):
            self.assertIsNone(comparison_distribution(geo, distributions(other, "age_demographic_share", cutoff)))
        same = profile(BAND, "streaming_listeners:RO:18-24", now)
        self.assertEqual(comparison_distribution(geo, distributions(same, "age_demographic_share", cutoff))[0], 1)

    def test_history_and_preferences_contribute_with_resolved_ids(self):
        def count(value):
            return DataObservation(
                value=value, source=DataSource(platform="Organizer"), status=DataStatus.USER_PROVIDED,
                timestamp=datetime(2026, 7, 15, tzinfo=UTC), unit="tickets", uncertainty=None,
            )
        event = HistoricalEvent(
            id="history-1", name="Previous edition", starts_at=datetime(2026, 7, 10, tzinfo=UTC),
            artist_ids=[NEON, HARBOR], country="RO", location=self.defaults.market.location,
            metrics={"ticket_inventory": count(80_000), "actual_tickets_sold": count(76_000)},
        )
        self.research.store.put("historical_event", event.id, event.model_dump(mode="json"))
        result = self.service.compare(self.request(fan_preferences=[
            {"artist_id": NEON, "segment_id": "local-electronic", "preference": 0.9},
            {"artist_id": HARBOR, "segment_id": "local-electronic", "preference": 0.8},
        ]))
        idx = {item.id: i for i, item in enumerate(result.affinity.artists)}
        features = result.affinity.matrix[idx[NEON]][idx[HARBOR]].features
        self.assertEqual(features["co_appearance"].similarity, 1)
        self.assertAlmostEqual(features["organizer_preferences"].similarity, 0.9)
        self.assertAlmostEqual(sum(item.normalized_weight for item in features.values()), 1)
        self.assertGreater(result.diagnostics.historical_signal.baseline_factor, 1)
        self.assertEqual(result.diagnostics.historical_signal.event_ids, [event.id])
        self.assertEqual(result.diagnostics.calibration, "uncalibrated")

    def test_attendance_is_distinct_from_demand_and_sales(self):
        zero = self.service.compare(self.request(settings={"show_up_rate": 0})).scenarios[0]
        self.assertGreater(zero.base.future_demand, 0)
        self.assertGreater(zero.base.estimated_total_ticket_sales, 0)
        self.assertEqual(zero.base.estimated_attendees, 0)
        full = self.service.compare(self.request(settings={"show_up_rate": 1})).scenarios[0]
        self.assertAlmostEqual(full.base.estimated_attendees, full.base.estimated_total_ticket_sales)
        self.assertAlmostEqual(full.base.estimated_total_ticket_sales, zero.base.estimated_total_ticket_sales)

    def test_validation_and_integer_allocation_edge_cases(self):
        with self.assertRaises(ValidationError):
            self.request(lineups=[{"name": "A", "artist_ids": [NEON, NEON]}, {"name": "B", "artist_ids": []}])
        with self.assertRaises(ValueError):
            self.service.compare(self.request(market={"population": 29_999}))
        populations = np.array([0, 1, 9, 1])
        attractiveness = np.array([0.3, 0.9, 0.002, 0.6])
        for total in range(12):
            values = allocate_owners(populations, total, attractiveness)
            self.assertEqual(int(values.sum()), total)
            self.assertTrue(np.all(values <= populations))
        self.assertIsNone(self.service.compare(self.request(settings={"samples": 0})).scenarios[0].sensitivity)

    def test_csv_accepts_explicit_artist_ids_without_matching_names(self):
        text = (
            "event_id,event_name,starts_at,location,country,lineup,artist_ids\n"
            f"evt,Prior Event,2026-07-10T18:00:00+03:00,Costinesti,RO,Neon Tide|Harbor Static,{NEON} | {HARBOR}\n"
        )
        row = read_history(text.encode())[0]
        self.assertEqual(row.artist_ids, sorted([NEON, HARBOR]))
        self.assertEqual(row.lineup, ["Neon Tide", "Harbor Static"])


class ForecastApiTests(IsolatedAsyncioTestCase):
    async def test_defaults_compare_missing_profile_and_openapi(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            rstore = ResearchStore(root / "research.sqlite3")
            app = create_app(
                FestivalStore(root / "festival.json", seed=ROOT / "data" / "festival_demo.json"),
                ArtistResearchService(
                    rstore, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(rstore),
                ),
            )
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                self.assertEqual((await client.get("/api/health")).status_code, 200)
                defaults = await client.get("/api/forecast/defaults")
                self.assertEqual(defaults.status_code, 200)
                request = {key: defaults.json()[key] for key in ("market", "lineups", "settings")}
                response = await client.post("/api/forecast/compare", json=request)
                self.assertEqual(response.status_code, 200, response.text if not response.is_success else "")
                self.assertEqual(len(response.json()["scenarios"]), 2)
                request["lineups"][0]["artist_ids"] = ["mb:7e84f845-14b1-42eb-a1a2-c9ca934fbd64"]
                missing = await client.post("/api/forecast/compare", json=request)
                self.assertEqual(missing.status_code, 422)
                self.assertEqual(missing.json()["detail"]["artist_ids"], request["lineups"][0]["artist_ids"])
                spec = (await client.get("/openapi.json")).json()
                self.assertIn("/api/forecast/compare", spec["paths"])
