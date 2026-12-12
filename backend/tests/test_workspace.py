from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase

import httpx

from backend.main import create_app
from backend.services.artist_research import build_artist_service
from backend.services.festival_state import FestivalStore
from backend.services.research_store import ResearchStore


class WorkspaceTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.store = FestivalStore(root / "festival.json")
        self.research = build_artist_service(ResearchStore(root / "research.sqlite3"))
        self.app = create_app(self.store, self.research)
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app), base_url="http://test",
        ))

    async def test_ticket_edits_flow_into_forecast_and_simulation_and_reset(self):
        invalid = await self.client.put("/api/festival/tickets", json={"tickets_sold": 40000, "ticket_inventory": 30000})
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(self.store.read().tickets_sold.value, 30000)
        edited = await self.client.put("/api/festival/tickets", json={"tickets_sold": 32000, "ticket_inventory": 48000})
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.json()["tickets_sold"]["status"], "USER_PROVIDED")
        self.assertEqual(FestivalStore(self.store.path).read().ticket_inventory.value, 48000)
        profile = await self.client.post("/api/artists/research", json={"country": "RO", "artist_id": "demo:neon-tide"})
        self.assertEqual(profile.json()["profile"]["profile_status"], "DEMO")
        defaults = (await self.client.get("/api/forecast/defaults")).json()
        payload = {key: defaults[key] for key in ("market", "lineups", "settings")}
        result = await self.client.post("/api/forecast/compare", json=payload)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["already_sold"], 32000)
        self.assertEqual(result.json()["maximum_inventory"], 48000)
        simulation = await self.client.post("/api/simulation/compare", json={
            "forecast": payload, "crowd": {"agent_count": 1000, "tracked_agents": 16},
        })
        self.assertEqual(simulation.status_code, 200)
        twin = simulation.json()
        self.assertEqual(len(twin["zones"]), 7)
        self.assertLessEqual(twin["estimated_total_ticket_sales"], 48000)
        self.assertTrue(any(frame["points"] for frame in twin["optimized"]["frames"]))
        reset = await self.client.post("/api/festival/reset-demo")
        self.assertEqual(reset.status_code, 200)
        self.assertEqual(reset.json()["tickets_sold"]["value"], 30000)
        self.assertEqual(reset.json()["ticket_inventory"]["value"], 100000)
        self.assertIsNotNone(self.research.cached("demo:neon-tide", "RO"))

    async def test_artist_image_requires_credit_and_rights_and_flows_to_profile(self):
        rejected = await self.client.post("/api/artists/manual", json={
            "name": "Organizer Artist", "image": {"url": "http://example.org/portrait.jpg", "credit": "Organizer", "rights": "Authorized"},
        })
        self.assertEqual(rejected.status_code, 422)
        image = {"url": "https://example.org/portrait.jpg", "credit": "Organizer", "rights": "Authorized press portrait"}
        created = await self.client.post("/api/artists/manual", json={"name": "Organizer Artist", "image": image})
        self.assertTrue(created.is_success)
        profile = self.research.manual.profile(created.json()["id"], "RO")
        self.assertEqual(profile.image.model_dump(mode="json"), image)
