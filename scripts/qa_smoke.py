"""Start isolated API and Vite processes and exercise the offline release over HTTP."""
from contextlib import ExitStack
from pathlib import Path
from socket import socket
from subprocess import Popen, TimeoutExpired
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import os
import sys

import httpx

ROOT = Path(__file__).resolve().parents[1]
SECRET = "CROWDOS_QA_SENTINEL_NEVER_A_REAL_KEY"


def free_port():
    with socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(5)
        except TimeoutExpired:
            process.kill()
            process.wait()


def ready(client, path):
    deadline = monotonic() + 15
    while monotonic() < deadline:
        try:
            if client.get(path).is_success:
                return
        except httpx.RequestError:
            pass
        sleep(.2)
    raise RuntimeError(f"Service did not become ready: {path}")


def check(client):
    def get(path):
        reply = client.get(path)
        reply.raise_for_status()
        assert SECRET not in reply.text
        return reply.json()

    def post(path, payload=None):
        reply = client.post(path, json=payload)
        reply.raise_for_status()
        assert SECRET not in reply.text
        return reply.json()

    html = client.get("/")
    html.raise_for_status()
    assert "<title>CROWDOS" in html.text and "<div id=\"root\"></div>" in html.text
    for module in ("App.tsx", "ArtistResearch.tsx", "TicketForecast.tsx", "CrowdSimulation.tsx", "Copilot.tsx", "ParetoOptimizer.tsx"):
        response = client.get(f"/src/{module}")
        assert response.is_success and SECRET not in response.text and "OPENAI_API_KEY" not in response.text

    venue = post("/api/festival/demo", {"name": "CROWDOS Coastal Demo"})
    assert venue["name"] == "CROWDOS Coastal Demo" and venue["configuration_status"] == "DEMO"
    search = get("/api/artists/search?name=Neon%20Tide")
    assert len(search["candidates"]) == 2 and "Offline demo" in search["notices"][0]
    assert all(artist["status"] == "DEMO" for artist in search["candidates"])
    profile = post("/api/artists/research", {"country": "RO", "artist_id": "demo:neon-tide"})["profile"]
    assert profile["profile_status"] == "DEMO"
    assert profile["metrics"]["geographic_audience_share"]["source"]["platform"]
    assert all(item["status"] in {"DEMO", "UNAVAILABLE"} for item in profile["metrics"].values())
    assert client.post("/api/artists/research", json={"country": "RO", "name": "Neon Tide"}).status_code == 409
    assert client.post("/api/artists/research", json={"country": "RO", "name": "QA nonexistent artist"}).status_code == 404

    defaults = get("/api/forecast/defaults")
    forecast = {key: defaults[key] for key in ("market", "lineups", "settings")}
    a = post("/api/forecast/compare", forecast)
    assert a["affinity"] == post("/api/forecast/compare", forecast)["affinity"]
    assert len(a["scenarios"]) == 2
    alternative = {**forecast, "lineups": [{"name": "Solo", "artist_ids": ["demo:neon-tide"]}, forecast["lineups"][0]]}
    changed = post("/api/forecast/compare", alternative)
    assert changed["scenarios"][0]["base"]["estimated_total_ticket_sales"] != changed["scenarios"][1]["base"]["estimated_total_ticket_sales"]
    assert client.put("/api/festival/tickets", json={"tickets_sold": 32000, "ticket_inventory": 30000}).status_code == 422
    cap = client.put("/api/festival/tickets", json={"tickets_sold": 30000, "ticket_inventory": 42000})
    assert cap.is_success and cap.json()["ticket_inventory"]["status"] == "USER_PROVIDED"
    capped = post("/api/forecast/compare", forecast)
    assert all(30000 <= part[variant]["estimated_total_ticket_sales"] <= 42000 for part in capped["scenarios"] for variant in ("low","base","high"))
    post("/api/festival/reset-demo")
    sim = post("/api/simulation/compare", {"forecast": forecast, "crowd": {"agent_count": 1000, "seed": 42}})
    assert sim["optimized"]["schedule"] != sim["original"]["schedule"]
    assert sim["optimized"]["frames"] != sim["original"]["frames"]
    for variant in ("original", "optimized"):
        data = sim[variant]
        attendance = {day["day"]:day["attendance"] for day in data["metrics"]["daily"]}
        seen = set()
        for slot in data["schedule"]:
            assert slot["artist_id"] not in seen
            seen.add(slot["artist_id"])
            assert 900 <= slot["start_minute"] - slot["setup_minutes"]
            assert slot["end_minute"] + slot["transition_minutes"] <= 1320
        for frame in data["frames"]:
            assert abs(sum(frame["zone_population"].values()) + frame["on_paths"] - frame["onsite"]) < 1e-6
            assert abs(frame["onsite"] + frame["waiting_to_arrive"] + frame["departed"] - attendance[frame["day"]]) < 1e-6
    request = {"forecast": forecast, "crowd": {"agent_count": 1000, "seed": 42}}
    optimized = post("/api/optimization/pareto", {"simulation": request})["pareto"]
    recommended = next(item for item in optimized["pareto_front"] if item["profile"] == optimized["recommended_profile"])
    assert recommended["monte_carlo"]["trials"] == 256 and recommended["occupancy"]["time_series"]
    validation = post("/api/optimization/validate", {"simulation": request, "schedule": recommended["schedule"]})
    assert validation["is_feasible"] and validation["objective_metrics"] == recommended["validation"]["objective_metrics"]
    bad_schedule = post("/api/optimization/validate", {"simulation": request, "schedule": []})
    assert not bad_schedule["is_feasible"] and bad_schedule["hard_constraint_violations"][0]["code"] == "missing_performance"
    context = {"forecast":forecast,"lineup_index":0}
    brief = post("/api/copilot/ask", {**context, "question":"Compare lineup drafts"})
    assert brief["mode"] == "deterministic_fallback" and "compare_lineups" in brief["trace"]
    proposal = brief["proposal"]
    assert proposal["alternative"]["base"] == a["scenarios"][1]["base"]["estimated_total_ticket_sales"]
    assert client.post("/api/copilot/apply", json={**context,"token":proposal["token"],"confirmed":False}).status_code == 409
    assert post("/api/copilot/apply", {**context,"token":proposal["token"],"confirmed":True})["artist_ids"]
    assert client.get("/api/health").is_success
    print("PASS: live offline festival, artist/source labels, identity conflict, forecast/affinity, inventory, scheduling, independent validation, seeded demand, crowd conservation, Copilot, confirmation and frontend asset checks")


def main():
    with TemporaryDirectory() as work, ExitStack() as stack:
        backend, frontend = free_port(), free_port()
        while frontend == backend:
            frontend = free_port()
        sentinel = "" if "--without-key" in sys.argv else SECRET
        env = {
            **os.environ, "CROWDOS_OFFLINE": "1", "OPENAI_API_KEY": sentinel, "OPENAI_MODEL": "disabled-test",
            "CROWDOS_STATE_PATH": str(Path(work) / "festival.json"),
            "CROWDOS_RESEARCH_DB": str(Path(work) / "research.sqlite3"),
            "CROWDOS_API_TARGET": f"http://127.0.0.1:{backend}",
        }
        api = Popen([sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", str(backend)], cwd=ROOT, env=env)
        stack.callback(stop, api)
        ui = Popen(["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", str(frontend)], cwd=ROOT/"frontend", env=env)
        stack.callback(stop, ui)
        client = stack.enter_context(httpx.Client(base_url=f"http://127.0.0.1:{frontend}", trust_env=False, timeout=8))
        ready(client, "/api/health")
        check(client)


if __name__ == "__main__":
    main()
