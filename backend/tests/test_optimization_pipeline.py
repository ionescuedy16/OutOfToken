import copy
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.main import create_app
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider
from backend.services.artist_research import ArtistResearchService, find_conflicts
from backend.services.festival_state import FestivalStore, ROOT
from backend.services.research_store import ResearchStore


class OptimizationPipelineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.offline = patch.dict(os.environ, {"CROWDOS_OFFLINE": "1"})
        cls.offline.start()
        cls.addClassCleanup(cls.offline.stop)
        directory = Path(cls.tmp.name)
        cls.store = FestivalStore(directory / "festival.json", seed=ROOT / "data" / "festival_demo.json")
        records = ResearchStore(directory / "research.sqlite3")
        cls.research = ArtistResearchService(
            records, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(records),
        )
        cls.client = TestClient(create_app(store=cls.store, research=cls.research))
        defaults = cls.client.get("/api/forecast/defaults").json()
        defaults.update(json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8")))
        lineup = defaults["lineups"][0]["artist_ids"]
        cls.simulation = {
            "forecast": {key: defaults[key] for key in ("market", "lineups", "settings")},
            "plan": {
                "day_count": 1, "grid_minutes": 10,
                "operating_hours": [{"day": 1, "start_minute": 900, "end_minute": 1020}],
                "performances": [
                    {"id": f"p{i}", "artist_id": artist, "duration_minutes": 20,
                     "allowed_stage_ids": ["main", "beach"],
                     "availability": [{"day": 1, "start_minute": 900, "end_minute": 1015}]}
                    for i, artist in enumerate(lineup)
                ],
                "fixed": [{"performance_id": "p0", "stage_id": "main", "day": 1, "start_minute": 910}],
            },
            "crowd": {"agent_count": 1000, "seed": 73},
        }
        response = cls.client.post("/api/optimization/pareto", json={"simulation": cls.simulation})
        if response.status_code != 200:
            raise AssertionError(response.text)
        cls.result = response.json()

    def validate(self, simulation, schedule):
        response = self.client.post("/api/optimization/validate", json={"simulation": simulation, "schedule": schedule})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_unconfigured_venue_explains_required_inputs_and_keeps_sparse_artist_schedulable(self):
        with tempfile.TemporaryDirectory() as directory:
            store = FestivalStore(Path(directory) / "festival.json")
            client = TestClient(create_app(store=store, research=self.research))
            artist = client.post("/api/artists/manual", json={"name": "Sparse artist fixture"})
            self.assertEqual(artist.status_code, 201, artist.text)
            artist_id = artist.json()["id"]
            profile = client.post("/api/artists/research", json={"artist_id": artist_id, "country": "RO"})
            self.assertIsNone(profile.json()["profile"]["metrics"]["platform_listeners"]["value"])

            request = copy.deepcopy(self.simulation)
            request["forecast"]["lineups"][0]["artist_ids"] = [artist_id]
            request["forecast"]["lineups"][1]["artist_ids"] = []
            del request["plan"]
            body = {"simulation": request}
            response = client.post("/api/optimization/pareto", json=body)
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json()["detail"]["code"], "stage_capacity_required")

            stage = client.put("/api/festival/stages/main", json={
                "name": "Main", "capacity": 1200, "map_x": 0.5, "map_y": 0.24,
            })
            self.assertEqual(stage.status_code, 200, stage.text)
            response = client.post("/api/optimization/pareto", json=body)
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json()["detail"]["code"], "ticket_inventory_required")

            inventory = client.put("/api/festival/tickets", json={"tickets_sold": 0, "ticket_inventory": 1000})
            self.assertEqual(inventory.status_code, 200, inventory.text)
            response = client.post("/api/optimization/pareto", json=body)
            self.assertEqual(response.status_code, 200, response.text)
            outcome = response.json()["pareto"]
            candidate = next(item for item in outcome["pareto_front"] if item["profile"] == outcome["recommended_profile"])
            self.assertEqual(candidate["schedule"][0]["stage_id"], "main")
            self.assertTrue(candidate["validation"]["is_feasible"])

    def test_set_too_long_names_artist_and_includes_buffers(self):
        modified = copy.deepcopy(self.simulation)
        modified["plan"]["fixed"] = []
        modified["plan"]["performances"][0]["duration_minutes"] = 120
        response = self.client.post("/api/optimization/pareto", json={"simulation": modified})
        self.assertEqual(response.status_code, 422)
        self.assertIn("140 minutes including setup and changeover", response.json()["detail"])
        self.assertNotIn("demo:", response.json()["detail"])

    def test_candidate_has_common_objectives_and_independent_validation(self):
        outcome = self.result["pareto"]
        self.assertGreater(outcome["grid_schedules_scored"], 0)
        candidate = next(item for item in outcome["pareto_front"] if item["profile"] == outcome["recommended_profile"])
        report = self.validate(self.simulation, candidate["schedule"])
        self.assertTrue(report["is_feasible"], report)
        self.assertEqual(report["objective_metrics"], candidate["validation"]["objective_metrics"])
        self.assertEqual(candidate["objectives"]["operational_feasibility"], 1)
        self.assertEqual(len(candidate["explanations"]), len(candidate["schedule"]))
        self.assertEqual(candidate["monte_carlo"]["seed"], 73)
        repeats = self.client.post("/api/optimization/pareto", json={"simulation": self.simulation}).json()
        self.assertEqual(outcome["baseline"]["monte_carlo"], repeats["pareto"]["baseline"]["monte_carlo"])
        self.assertEqual(outcome["baseline"]["occupancy"], repeats["pareto"]["baseline"]["occupancy"])

    def test_invalid_assignments_are_identified_independently(self):
        baseline = self.result["pareto"]["baseline"]["schedule"]
        first = next(slot for slot in baseline if slot["performance_id"] == "p0")
        second = next(slot for slot in baseline if slot["performance_id"] == "p1")

        def assert_codes(schedule, *expected, simulation=None):
            data = self.validate(simulation or self.simulation, schedule)
            self.assertFalse(data["is_feasible"])
            self.assertTrue(set(expected) <= {issue["code"] for issue in data["hard_constraint_violations"]}, data)

        assert_codes([first], "missing_performance")
        assert_codes([first, second, second], "duplicate_performance")
        assert_codes([{**first, "stage_id": "unknown"}, second], "invalid_stage", "fixed_placement")
        assert_codes([first, {**second, "artist_id": first["artist_id"]}], "assignment_mismatch")
        assert_codes([first, {**second, "stage_id": "main", "start_minute": 920, "end_minute": 940}], "stage_overlap")
        assert_codes([first, {**second, "stage_id": "main", "start_minute": 930, "end_minute": 950}], "changeover")
        assert_codes([first, {**second, "start_minute": 1000, "end_minute": 1020}],
                     "artist_availability", "operating_hours")

        restricted = copy.deepcopy(self.simulation)
        restricted["plan"]["stage_hours"] = [{"stage_id": first["stage_id"], "day": 1,
                                             "start_minute": 960, "end_minute": 1015}]
        assert_codes([first, second], "stage_operating_hours", simulation=restricted)

        repeat = copy.deepcopy(self.simulation)
        repeat["plan"]["allow_repeat_artists"] = True
        req = repeat["plan"]["performances"][0]
        repeat["plan"]["performances"].append({**req, "id": "p2"})
        assert_codes([first, second, {**first, "performance_id": "p2", "stage_id": "beach"}],
                     "artist_conflict", simulation=repeat)

    def test_no_audience_means_capacity_is_unverified(self):
        from backend.models.simulation import SchedulePlan, ScheduledPerformance
        from backend.services.festival_graph import build_graph
        from backend.services.schedule_validation import validate_schedule

        report = validate_schedule(
            SchedulePlan.model_validate(self.simulation["plan"]), build_graph(self.store.read(), []),
            [ScheduledPerformance.model_validate(slot) for slot in self.result["pareto"]["baseline"]["schedule"]],
        )
        self.assertFalse(report["is_feasible"])
        self.assertIn("capacity_unverified", [item["code"] for item in report["warnings"]])

    def test_excess_is_a_hard_failure(self):
        from backend.models.simulation import SchedulePlan, ScheduledPerformance
        from backend.services.festival_graph import build_graph
        from backend.services.schedule_validation import validate_schedule

        graph = build_graph(self.store.read(), [])
        peaks = {z.id: 0.0 for z in graph.zones if z.kind == "stage"}
        peaks["main"] = next(z.modeled_capacity for z in graph.zones if z.id == "main") + 1
        report = validate_schedule(
            SchedulePlan.model_validate(self.simulation["plan"]), graph,
            [ScheduledPerformance.model_validate(slot) for slot in self.result["pareto"]["baseline"]["schedule"]],
            capacity_peaks=peaks,
        )
        self.assertFalse(report["is_feasible"])
        self.assertEqual(report["hard_constraint_violations"][0]["code"], "modeled_capacity_exceeded")

    def test_failed_budget_blocks_every_recommendation(self):
        artists = self.simulation["forecast"]["lineups"][0]["artist_ids"]
        response = self.client.post("/api/optimization/pareto", json={
            "simulation": self.simulation,
            "artist_costs": {artist: 100 for artist in artists},
            "budget_limit": 150,
        })
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()["pareto"]
        audited = self.client.post("/api/optimization/validate", json={
            "simulation": self.simulation, "schedule": result["baseline"]["schedule"],
            "artist_costs": {artist: 100 for artist in artists}, "budget_limit": 150,
        })
        self.assertEqual(audited.status_code, 200, audited.text)
        self.assertFalse(audited.json()["is_feasible"])
        self.assertEqual(audited.json()["hard_constraint_violations"][0]["code"], "budget_exceeded")
        self.assertIsNone(result["recommended_profile"])
        for candidate in result["pareto_front"]:
            self.assertFalse(candidate["validation"]["is_feasible"])
            self.assertEqual(candidate["objectives"]["operational_feasibility"], 0)
            self.assertTrue(any(issue["code"] == "budget_exceeded"
                                for issue in candidate["validation"]["hard_constraint_violations"]))

    def test_single_active_act_cannot_create_concurrent_genre_diversity(self):
        plan = copy.deepcopy(self.simulation)
        first = plan["plan"]["fixed"][0]
        plan["plan"]["original"] = [first, {
            "performance_id": "p1", "stage_id": "beach", "day": 1, "start_minute": 960,
        }]
        response = self.client.post("/api/optimization/pareto", json={"simulation": plan})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertAlmostEqual(response.json()["pareto"]["baseline"]["objectives"]["genre_diversity"], 0)

    def test_candidate_objectives_have_grounded_arithmetic(self):
        from math import isclose

        for candidate in self.result["pareto"]["pareto_front"]:
            for key, value in candidate["validation"]["objective_metrics"].items():
                self.assertEqual(value, candidate["objectives"][key])
                if value is not None:
                    self.assertLessEqual(value, 1)
                    self.assertGreaterEqual(value, 0)
            for explanation in candidate["explanations"]:
                self.assertTrue(isclose(explanation["expected_utilization_pct"],
                                        100 * explanation["expected_demand"] / explanation["stage_capacity"]))
            for stage_id, peak in candidate["occupancy"]["peaks"].items():
                frames = candidate["occupancy"]["time_series"]
                self.assertLessEqual(max(frame["occupancy"][stage_id] for frame in frames), peak + 1e-8)
            draws = candidate["monte_carlo"]
            self.assertEqual(draws["trials"], 256)
            lower, upper = draws["any_stage_exceedance_95_ci"]
            self.assertLessEqual(lower, draws["any_stage_exceedance_probability"])
            self.assertLessEqual(draws["any_stage_exceedance_probability"], upper)

    def test_research_missing_and_conflicting_evidence_remains_visible(self):
        research_results = self.result["research"]
        record = research_results[0]
        self.assertIsNotNone(record["collected_at"])
        self.assertIn("concert_attendance", record["missing_fields"])
        from backend.models.research import ResearchResult
        artist = ResearchResult.model_validate(record).profile
        key, evidence = next((name, item) for name, item in artist.metrics.items() if item.value and hasattr(item, "period"))
        artist.metrics["conflicting"] = evidence.model_copy(update={"value": evidence.value + 1})
        artist.metrics["different_period"] = evidence.model_copy(update={"period": "unmatched period"})
        self.assertEqual(list(find_conflicts(artist).values()), [[key, "conflicting"]])
