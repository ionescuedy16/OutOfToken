import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase

import httpx
from pydantic import ValidationError

from backend.main import create_app
from backend.models.simulation import SchedulePlan, SimulationRequest
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider
from backend.services.artist_research import ArtistResearchService
from backend.services.festival_state import FestivalStore, ROOT
from backend.services.forecast_service import ForecastService
from backend.services.research_store import ResearchStore
from backend.services.scheduling import InfeasibleSchedule
from backend.services.simulation_service import SimulationService


def fixture(directory):
    path = Path(directory)
    festival = FestivalStore(path / "festival.json", seed=ROOT / "data" / "festival_demo.json")
    rstore = ResearchStore(path / "research.sqlite3")
    research = ArtistResearchService(
        rstore, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(rstore),
    )
    forecast = ForecastService(festival, research)
    demo_data = json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8"))
    payload = {
        "market": demo_data["market"],
        "lineups": demo_data["lineups"],
        "settings": forecast.defaults().settings.model_dump(mode="json"),
    }
    return festival, research, forecast, payload


class SimulationTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        festival, _, forecast, self.payload = fixture(directory.name)
        self.service = SimulationService(festival, forecast)
        self.artist_a, self.artist_b = self.payload["lineups"][0]["artist_ids"]

    def compare(self, **options):
        request = SimulationRequest.model_validate({
            "forecast": self.payload, "crowd": {"agent_count": 1000, "seed": 17},
            **options,
        })
        return self.service.compare(request)

    def plan(self, **options):
        return {
            "day_count": 1,
            "operating_hours": [{"day": 1, "start_minute": 900, "end_minute": 1100}],
            "performances": [
                {"id": "a", "artist_id": self.artist_a, "duration_minutes": 30, "setup_minutes": 10,
                 "transition_minutes": 9, "allowed_stage_ids": ["main"]},
                {"id": "b", "artist_id": self.artist_b, "duration_minutes": 30, "setup_minutes": 10,
                 "transition_minutes": 15, "allowed_stage_ids": ["main"],
                 "availability": [{"day": 1, "start_minute": 950, "end_minute": 1080}]},
            ],
            "fixed": [{"performance_id": "a", "stage_id": "main", "day": 1, "start_minute": 910}],
            **options,
        }

    def test_schedule_respects_all_blocks_and_fixed_original(self):
        plan = self.plan(
            original=[
                {"performance_id": "a", "stage_id": "main", "day": 1, "start_minute": 910},
                {"performance_id": "b", "stage_id": "main", "day": 1, "start_minute": 1000},
            ],
            stage_distances=[{"from_stage_id": "main", "to_stage_id": "beach", "meters": 322}],
        )
        result = self.compare(plan=plan)
        for variant in (result.original, result.optimized):
            self.assertEqual(len(variant.schedule), 2)
            a, b = variant.schedule
            self.assertEqual({a.artist_id, b.artist_id}, {self.artist_a, self.artist_b})
            self.assertEqual((a.start_minute, a.stage_id, a.fixed), (910, "main", True))
            self.assertEqual((b.stage_id, b.day), ("main", 1))
            self.assertGreaterEqual(b.start_minute - b.setup_minutes, 950)
            self.assertLessEqual(b.end_minute, 1080)
            self.assertLessEqual(b.end_minute + b.transition_minutes, 1100)
            self.assertLessEqual(a.end_minute + a.transition_minutes, b.start_minute - b.setup_minutes)
        self.assertEqual(result.original.schedule[1].start_minute, 1000)
        self.assertTrue(any(
            {path.start_zone, path.end_zone} == {"main", "beach"} and path.meters == 322
            for path in result.paths
        ))

    def test_invalid_fixed_and_original_use_padded_intervals(self):
        items = self.plan()["performances"]
        items[1].pop("availability")
        bad = [
            {"performance_id": "a", "stage_id": "main", "day": 1, "start_minute": 910},
            {"performance_id": "b", "stage_id": "main", "day": 1, "start_minute": 951},
        ]
        for kind in ("fixed", "original"):
            with self.subTest(kind=kind), self.assertRaises(InfeasibleSchedule):
                self.compare(plan=self.plan(performances=items, **{kind: bad}))

    def test_fixed_repeat_conflict_and_explicit_repeat_support(self):
        items = self.plan()["performances"]
        repeater = {"id": "a-repeat", "artist_id": self.artist_a, "duration_minutes": 15,
                    "setup_minutes": 0, "transition_minutes": 0}
        items.append(repeater)
        with self.assertRaises(ValidationError):
            SchedulePlan.model_validate(self.plan(performances=items))
        for start in (935, 940):
            fixed = [
                *self.plan()["fixed"],
                {"performance_id": "a-repeat", "stage_id": "beach", "day": 1, "start_minute": start},
            ]
            with self.assertRaises(InfeasibleSchedule):
                self.compare(plan=self.plan(performances=items, fixed=fixed, allow_repeat_artists=True))
        good = [
            *self.plan()["fixed"],
            {"performance_id": "a-repeat", "stage_id": "beach", "day": 1, "start_minute": 1025},
        ]
        result = self.compare(plan=self.plan(performances=items, fixed=good, allow_repeat_artists=True))
        self.assertEqual(sum(slot.artist_id == self.artist_a for slot in result.optimized.schedule), 2)

    def test_movement_and_population_conservation_on_both_schedules(self):
        result = self.compare()
        self.assertGreater(result.estimated_total_ticket_sales, result.estimated_unique_attendees)
        self.assertEqual({zone.kind for zone in result.zones}, {"stage", "entrance", "food", "rest", "toilets"})
        self.assertEqual(sum(zone.kind == "stage" for zone in result.zones), 3)
        for variant in (result.original, result.optimized):
            metrics = variant.metrics
            self.assertGreater(sum(item.attendance for item in metrics.daily), result.estimated_unique_attendees)
            targets = {day.day: day for day in metrics.daily}
            last_frame = {}
            positions = {}
            moved = False
            for frame in variant.frames:
                last_frame[frame.day] = frame
                attendance = targets[frame.day].attendance
                self.assertAlmostEqual(sum(frame.zone_population.values()) + frame.on_paths, frame.onsite, places=7)
                self.assertAlmostEqual(frame.onsite + frame.departed + frame.waiting_to_arrive, attendance, places=7)
                self.assertLessEqual(frame.onsite, targets[frame.day].peak_simultaneous_attendance + 1e-8)
                for point in frame.points:
                    self.assertTrue(0 <= point.x <= 1 and 0 <= point.y <= 1)
                    key, xy = (frame.day, point.id), (point.x, point.y)
                    moved |= key in positions and positions[key] != xy
                    positions[key] = xy
            for day, frame in last_frame.items():
                self.assertEqual(frame.onsite, 0)
                self.assertAlmostEqual(frame.departed, targets[day].attendance)
            self.assertTrue(moved)
            self.assertGreater(metrics.mean_walking_minutes, 0)
            self.assertTrue(0 <= metrics.audience_satisfaction <= 1)

    def test_changes_are_actual_and_seed_is_deterministic(self):
        first = self.compare()
        self.assertEqual(first.model_dump_json(), self.compare().model_dump_json())
        self.assertGreater(first.improvement.objective_cost_reduction, 0)
        self.assertGreater(first.improvement.affinity_conflict_reduction, 0)
        a, b = first.original.metrics, first.optimized.metrics
        self.assertEqual([day.attendance for day in a.daily], [day.attendance for day in b.daily])
        self.assertTrue(any(day.peak_simultaneous_attendance < day.attendance for day in a.daily))
        self.assertAlmostEqual(first.improvement.preferred_performances_attended_change,
                               b.preferred_performances_attended - a.preferred_performances_attended)
        self.assertAlmostEqual(first.improvement.walking_minutes_saved_per_attendee,
                               a.mean_walking_minutes - b.mean_walking_minutes)
        self.assertNotEqual(first.original.frames, first.optimized.frames)
        other = self.compare(lineup_index=1)
        self.assertNotEqual([s.artist_id for s in other.optimized.schedule],
                            [s.artist_id for s in first.optimized.schedule])
        changed_seed = self.compare(crowd={"agent_count": 1000, "seed": 18})
        self.assertNotEqual(first.optimized.frames, changed_seed.optimized.frames)

    def test_optimizer_handles_minutes_that_are_not_five_minute_aligned(self):
        artists = self.payload["lineups"][0]["artist_ids"]
        start, end = 901, 923
        plan = self.plan(
            operating_hours=[{"day": 1, "start_minute": start, "end_minute": end}],
            fixed=[],
            performances=[
                {"id": f"short-{i}", "artist_id": artist, "duration_minutes": 9, "setup_minutes": 1,
                 "transition_minutes": 1, "allowed_stage_ids": ["afterhours"]}
                for i, artist in enumerate(artists)
            ],
        )
        result = self.compare(plan=plan)
        first, second = result.optimized.schedule
        self.assertEqual(first.start_minute, 902)
        self.assertEqual(second.start_minute, 913)
        self.assertEqual(second.end_minute + 1, end)

    def test_tightly_packed_schedule_can_swap_without_a_free_slot(self):
        festival = self.service.festival_store.read()
        next(stage for stage in festival.stages if stage.id == "afterhours").capacity.value = 1
        self.service.festival_store.path.write_text(festival.model_dump_json(), encoding="utf-8")
        self.payload["fan_preferences"] = [
            {"segment_id": f"{region}-{style}", "artist_id": artist, "preference": preference}
            for artist, preference in ((self.artist_a, 0.95), (self.artist_b, 0.10))
            for region in ("local", "regional", "travel")
            for style in ("electronic", "urban", "guitar", "mixed")
        ]
        plan = self.plan(
            operating_hours=[{"day": 1, "start_minute": 900, "end_minute": 970}],
            performances=[
                {"id": id, "artist_id": artist, "duration_minutes": 50, "allowed_stage_ids": ["main", "afterhours"]}
                for id, artist in (("a", self.artist_a), ("b", self.artist_b))
            ],
            fixed=[],
            original=[
                {"performance_id": "a", "stage_id": "afterhours", "day": 1, "start_minute": 910},
                {"performance_id": "b", "stage_id": "main", "day": 1, "start_minute": 910},
            ],
        )
        result = self.compare(plan=plan)
        after = {slot.performance_id: slot.stage_id for slot in result.optimized.schedule}
        self.assertEqual(after, {"a": "main", "b": "afterhours"})
        self.assertGreater(result.improvement.objective_cost_reduction, 0)

    def test_no_showup_yields_no_active_crowd_after_scheduling(self):
        self.payload["settings"]["show_up_rate"] = 0
        result = self.compare()
        self.assertEqual(result.estimated_unique_attendees, 0)
        self.assertTrue(all(not frame.points and frame.onsite == 0 for frame in result.optimized.frames))


class SimulationApiTests(IsolatedAsyncioTestCase):
    async def test_comparison_route_and_infeasible_schedule(self):
        with TemporaryDirectory() as directory:
            festival, research, _, payload = fixture(directory)
            app = create_app(festival, research)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                body = {"forecast": payload, "crowd": {"agent_count": 1000, "tracked_agents": 0}}
                response = await client.post("/api/simulation/compare", json=body)
                self.assertEqual(response.status_code, 200, response.text if not response.is_success else "")
                self.assertIn("stage_capacity_pressure_person_minutes", response.json()["optimized"]["metrics"])
                chosen = payload["lineups"][0]["artist_ids"]
                body["plan"] = {
                    "day_count": 1, "operating_hours": [{"day": 1, "start_minute": 900, "end_minute": 910}],
                    "performances": [{"id": id, "artist_id": id, "duration_minutes": 50} for id in chosen],
                }
                bad = await client.post("/api/simulation/compare", json=body)
                self.assertEqual(bad.status_code, 409)
