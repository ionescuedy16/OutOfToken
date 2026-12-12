from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

import httpx

from backend.main import create_app
from backend.services.artist_research import build_artist_service
from backend.services.festival_state import FestivalStore
from backend.services.forecast_service import ForecastService
from backend.services.mcp_service import COMMAND_SPECS, INSTRUCTIONS_PATH, read_instructions
from backend.services.research_store import ResearchStore


class MCPTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name)
        self.festival = FestivalStore(path / "festival.json")
        self.research = build_artist_service(ResearchStore(path / "research.sqlite3"))
        self.forecasts = ForecastService(self.festival, self.research)
        self.draft = self.forecasts.defaults().model_dump(mode="json", exclude={"artists"})
        with patch("backend.main.build_copilot_model", return_value=None):
            app = create_app(self.festival, self.research, None)
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test",
        ))
        self.context = {"forecast": self.draft, "lineup_index": 0, "candidate_ids": []}

    async def test_instructions_md_covers_every_exact_command(self):
        self.assertTrue(INSTRUCTIONS_PATH.exists(), "MCP_INSTRUCTIONS.md must exist")
        content = read_instructions()
        for spec in COMMAND_SPECS:
            self.assertIn(spec["command"], content)
            self.assertIn(spec["tool"], content)

        info = await self.client.get("/api/mcp/info")
        self.assertEqual(info.status_code, 200)
        self.assertGreaterEqual(info.json()["tool_count"], len(COMMAND_SPECS) - 1)

        inst = await self.client.get("/api/mcp/instructions")
        self.assertEqual(inst.status_code, 200)
        self.assertIn("# CROWDOS MCP Instructions", inst.json()["content"])

    async def test_mcp_rpc_lifecycle_tools_and_resources(self):
        init = await self.client.post("/api/mcp/rpc", json={
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2024-11-05"},
        })
        self.assertEqual(init.status_code, 200)
        self.assertEqual(init.json()["result"]["serverInfo"]["name"], "crowdos-mcp")

        notif = await self.client.post("/mcp", json={
            "jsonrpc": "2.0", "method": "notifications/initialized",
        })
        self.assertEqual(notif.status_code, 204)

        tools = await self.client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tool_names = {t["name"] for t in tools.json()["result"]["tools"]}
        self.assertIn("run_command", tool_names)
        self.assertIn("get_instructions", tool_names)
        self.assertIn("update_tickets", tool_names)
        self.assertIn("forecast_ticket_sales", tool_names)

        res_list = await self.client.post("/mcp", json={"jsonrpc": "2.0", "id": 3, "method": "resources/list"})
        uris = {r["uri"] for r in res_list.json()["result"]["resources"]}
        self.assertEqual(uris, {"crowdos://instructions", "crowdos://state"})

        res_read = await self.client.post("/mcp", json={
            "jsonrpc": "2.0", "id": 4, "method": "resources/read",
            "params": {"uri": "crowdos://instructions"},
        })
        self.assertIn("Exact Command", res_read.json()["result"]["contents"][0]["text"])

        call_cfg = await self.client.post("/mcp", json={
            "jsonrpc": "2.0", "id": 5, "method": "tools/call",
            "params": {"name": "get_festival_configuration", "arguments": {}},
        })
        self.assertFalse(call_cfg.json()["result"]["isError"])

        call_cmd = await self.client.post("/mcp", json={
            "jsonrpc": "2.0", "id": 6, "method": "tools/call",
            "params": {"name": "run_command", "arguments": {"command": "/forecast"}},
        })
        self.assertFalse(call_cmd.json()["result"]["isError"])
        self.assertEqual(call_cmd.json()["result"]["structuredContent"]["command"], "/forecast")

        events = await self.client.get("/api/mcp/events")
        self.assertEqual(events.status_code, 200)
        self.assertTrue(any(e["source"] == "external_mcp" for e in events.json()["events"]))

    async def test_console_exact_commands_and_prompts(self):
        first_artist = self.draft["lineups"][0]["artist_ids"][0]
        stage_id = self.festival.read().stages[0].id

        for cmd in (
            "/help",
            "/festival",
            "/lineup",
            "/search Neon Tide",
            "/forecast",
            "/increment",
            f"/cancel {first_artist}",
            "/optimize",
            "/simulate",
            "/sources",
        ):
            res = await self.client.post("/api/mcp/console", json={**self.context, "input": cmd})
            self.assertEqual(res.status_code, 200, f"{cmd}: {res.text}")
            data = res.json()
            self.assertEqual(data["kind"], "command")
            self.assertEqual(data["status"], "ok", f"{cmd}: {data}")

        # Exact workspace mutation commands
        t_res = await self.client.post("/api/mcp/console", json={**self.context, "input": "/tickets 31000 100000"})
        self.assertEqual(t_res.status_code, 200)
        self.assertTrue(t_res.json()["mutates_festival"])
        self.assertEqual(self.festival.read().tickets_sold.value, 31000)

        s_res = await self.client.post("/api/mcp/console", json={**self.context, "input": f"/stage {stage_id} 26000"})
        self.assertEqual(s_res.status_code, 200)
        self.assertTrue(s_res.json()["mutates_festival"])
        updated_stage = next(s for s in self.festival.read().stages if s.id == stage_id)
        self.assertEqual(updated_stage.capacity.value, 26000)

        # Natural language prompt without leading '/'
        prompt_res = await self.client.post("/api/mcp/console", json={
            **self.context, "input": "Compare the lineup drafts for this festival.",
        })
        self.assertEqual(prompt_res.status_code, 200)
        self.assertEqual(prompt_res.json()["kind"], "prompt")
        self.assertEqual(prompt_res.json()["status"], "ok")
