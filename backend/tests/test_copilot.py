import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

import httpx

from backend.main import create_app
from backend.models.copilot import CopilotQuestion
from backend.providers.copilot_responses import CopilotResponses
from backend.providers.http import ProviderHttp
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider
from backend.services.artist_research import ArtistResearchService
from backend.services.copilot_tools import PlanningTools
from backend.services.festival_state import FestivalStore, ROOT
from backend.services.forecast_service import ForecastService
from backend.services.research_store import ResearchStore
from backend.services.simulation_service import SimulationService


def fixture(directory, model=None):
    path = Path(directory)
    festival = FestivalStore(path / "festival.json", seed=ROOT / "data" / "festival_demo.json")
    rstore = ResearchStore(path / "research.sqlite3")
    research = ArtistResearchService(
        rstore, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(rstore),
    )
    forecasts = ForecastService(festival, research)
    demo_data = json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8"))
    draft = {
        "market": demo_data["market"],
        "lineups": demo_data["lineups"],
        "settings": forecasts.defaults().settings.model_dump(mode="json"),
    }
    with patch("backend.main.build_copilot_model", return_value=None):
        app = create_app(festival, research, model)
    return app, forecasts, draft


class CopilotTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = directory.name
        app, self.forecasts, self.draft = fixture(self.directory)
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test",
        ))
        self.context = {"forecast": self.draft, "lineup_index": 0}

    async def test_cancel_preview_explicit_confirmation_and_one_use(self):
        canceled = self.draft["lineups"][0]["artist_ids"][0]
        body = {**self.context, "question": f"What happens if {canceled} cancels?"}
        response = await self.client.post("/api/copilot/ask", json=body)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["mode"], "deterministic_fallback")
        self.assertIn("compare_lineups", result["trace"])
        self.assertIn(canceled, result["proposal"]["baseline"]["artist_ids"])
        self.assertNotIn(canceled, result["proposal"]["alternative"]["artist_ids"])
        self.assertEqual(self.forecasts.festival_store.read().tickets_sold.value, 30000)
        before = result["proposal"]["baseline"]
        after = result["proposal"]["alternative"]
        self.assertEqual(after["sales_delta"], after["base"] - before["base"])
        token = result["proposal"]["token"]
        for invalid in (
            {**self.context, "token": token, "confirmed": False},
            {**self.context, "lineup_index": 1, "token": token, "confirmed": True},
        ):
            self.assertEqual((await self.client.post("/api/copilot/apply", json=invalid)).status_code, 409)
        approval = {**self.context, "token": token, "confirmed": True}
        applied = await self.client.post("/api/copilot/apply", json=approval)
        self.assertEqual(applied.status_code, 200)
        self.assertEqual(applied.json()["artist_ids"], after["artist_ids"])
        self.assertEqual((await self.client.post("/api/copilot/apply", json=approval)).status_code, 409)

    async def test_changed_festival_rejects_pending_preview(self):
        response = await self.client.post("/api/copilot/ask", json={**self.context, "question": "Compare lineup drafts"})
        token = response.json()["proposal"]["token"]
        await self.client.put("/api/festival/tickets", json={"tickets_sold": 32000, "ticket_inventory": 100000})
        reply = await self.client.post("/api/copilot/apply", json={**self.context, "token": token, "confirmed": True})
        self.assertEqual(reply.status_code, 409)

    async def test_progress_and_real_schedule_results(self):
        baseline = await self.client.post("/api/simulation/compare", json={
            "forecast": self.draft, "lineup_index": 0, "crowd": {"agent_count": 1000, "seed": 7, "tracked_agents": 0},
        })
        self.assertEqual(baseline.status_code, 200)
        response = await self.client.post("/api/copilot/stream", json={
            **self.context, "question": "Why did the optimizer move the performances?",
            "schedule": {"lineup_index": 0, "crowd": {"agent_count": 1000, "seed": 7}},
        })
        records = [json.loads(line) for line in response.text.splitlines()]
        self.assertTrue(any(r["type"] == "progress" and r["tool"] == "optimize_schedule" for r in records))
        result = records[-1]["data"]
        self.assertEqual(result["focus"], "schedule")
        self.assertIn("compare_simulation_results", result["trace"])
        self.assertTrue(any(e["title"] == "Stage capacity pressure" for e in result["evidence"]))
        metrics = baseline.json()
        walking = next(item for item in result["evidence"] if item["title"] == "Walking per attendee")
        for variant in ("original", "optimized"):
            self.assertIn(f"{metrics[variant]['metrics']['mean_walking_minutes']:,.2f}", walking["detail"])

    async def test_mock_responses_function_call_workflow(self):
        calls = []
        alternative = self.draft["lineups"][1]["artist_ids"]

        def reply(request):
            self.assertEqual(str(request.url), "https://api.openai.com/v1/responses")
            config = json.loads(request.content)
            calls.append(config)
            self.assertFalse(config["store"])
            self.assertLessEqual(config["max_output_tokens"], 900)
            if len(calls) == 1:
                self.assertEqual(config["tool_choice"], "required")
                output = [{
                    "type": "function_call", "call_id": "call_1", "name": "compare_lineups",
                    "arguments": json.dumps({"first_ids": None, "second_ids": alternative}),
                }]
            else:
                result = json.loads(config["input"][-1]["output"])
                self.assertEqual(config["input"][-1]["type"], "function_call_output")
                self.assertEqual(config["input"][-1]["call_id"], "call_1")
                self.assertIn("sales_delta", result)
                output = [{"type": "message", "content": [{"type": "output_text", "text": json.dumps({
                    "focus": "lineup", "evidence_ids": [*result["evidence_ids"], "fake-number"],
                    "proposal_id": result["proposal_id"],
                })}]}]
            return httpx.Response(200, json={"status": "completed", "output": output})

        model = CopilotResponses(ProviderHttp("test", httpx.MockTransport(reply)), "mock-secret", "test-model")
        app, _, _ = fixture(self.directory, model)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/api/copilot/ask", json={**self.context, "question": "Compare my lineups"})
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["mode"], "responses_api")
        self.assertEqual(result["proposal"]["alternative"]["artist_ids"], sorted(alternative))
        self.assertNotIn("fake-number", [item["id"] for item in result["evidence"]])
        self.assertNotIn("mock-secret", response.text)
        self.assertEqual(len(calls), 2)

    async def test_tool_allowlist_validation_and_budget(self):
        request = CopilotQuestion.model_validate({**self.context, "question": "Research this festival"})
        tools = PlanningTools(request, self.forecasts, SimulationService(self.forecasts.festival_store, self.forecasts),
                              self.forecasts.festival_store.read(), lambda *_: None, monotonic()+10)
        self.assertEqual(tools.execute("system", {"cmd": "echo no"}), {"error": "Unknown planning tool"})
        self.assertIn("error", tools.execute("research_artist", {"artist_id": "../../../tmp"}))
        for _ in range(6):
            self.assertIn("inventory", tools.execute("get_festival_configuration", {}))
        self.assertIn("budget", tools.execute("get_current_lineup", {})["error"])
        self.assertEqual(len(tools.traces), 8)
