import copy
import os

os.environ.setdefault("CROWDOS_EDITOR_TOKEN", "test-token")

from fastapi.testclient import TestClient

from backend.digital_twin.engine import SimParams, simulate
from backend.digital_twin.venue import build_venue, load_json, reference_layout
from backend.main import app

VENUE = build_venue(reference_layout())
LINEUP = load_json("nibiru-lineup-sample.json")
client = TestClient(app)


def _perf(r, pid):
    return next(p for p in r["summary"]["performances"] if p["id"] == pid)


def test_population_conserved_every_minute():
    r = simulate(VENUE, LINEUP, SimParams(population=12000, seed=7))
    assert r["conservationOk"]
    for na, inside, transit, dep in r["frames"]["totals"]:
        assert na + inside + transit + dep == 12000
        assert min(na, inside, transit, dep) >= 0
    occ = r["frames"]["occ"]
    for t, row in enumerate(occ):
        assert sum(row) == r["frames"]["totals"][t][1]


def test_seeded_determinism():
    a = simulate(VENUE, LINEUP, SimParams(seed=3))
    b = simulate(VENUE, LINEUP, SimParams(seed=3))
    c = simulate(VENUE, LINEUP, SimParams(seed=4))
    assert a["frames"]["occ"] == b["frames"]["occ"]
    assert a["frames"]["occ"] != c["frames"]["occ"]


def test_popularity_changes_demand():
    lo = copy.deepcopy(LINEUP)
    next(p for p in lo["performances"] if p["id"] == "p3")["popularity"] = 20
    base = simulate(VENUE, LINEUP, SimParams())
    low = simulate(VENUE, lo, SimParams())
    assert _perf(low, "p3")["meanAttendance"] < _perf(base, "p3")["meanAttendance"] * 0.7


def test_schedule_change_moves_peak():
    moved = copy.deepcopy(LINEUP)
    p = next(p for p in moved["performances"] if p["id"] == "p4")
    p["start"], p["end"] = "23:00", "00:30"
    other = next(p for p in moved["performances"] if p["id"] == "p5")
    other["start"], other["end"] = "21:00", "22:30"
    a = simulate(VENUE, LINEUP, SimParams())
    b = simulate(VENUE, moved, SimParams())
    ai = [z["id"] for z in a["zones"]].index("arena")
    assert b["frames"]["occ"][285][ai] < a["frames"]["occ"][285][ai]


def test_api_simulate_and_compare():
    r = client.post("/api/digital-twin/simulate", json={"params": {"population": 5000}})
    assert r.status_code == 200 and r.json()["conservationOk"]
    body = {"a": {"lineup": LINEUP}, "b": {"lineup": LINEUP, "params": {"seed": 9}}}
    c = client.post("/api/digital-twin/compare", json=body)
    assert c.status_code == 200 and "diff" in c.json()


def test_api_rejects_bad_input():
    bad = copy.deepcopy(LINEUP)
    bad["performances"][0]["start"] = "25:99"
    assert client.post("/api/digital-twin/simulate", json={"lineup": bad}).status_code == 422


def test_layout_storage_requires_token_and_protects_reference():
    doc = reference_layout()
    payload = {"name": "t", "zones": doc["zones"], "pathways": doc["pathways"]}
    assert client.put("/api/digital-twin/layouts/test-layout", json=payload).status_code == 401
    h = {"X-CrowdOS-Editor-Token": "test-token"}
    assert client.put("/api/digital-twin/layouts/reference", json=payload, headers=h).status_code == 403
    assert client.put("/api/digital-twin/layouts/../evil", json=payload, headers=h).status_code in (400, 404, 405)
    assert client.put("/api/digital-twin/layouts/test-layout", json=payload, headers=h).status_code == 200
    assert client.get("/api/digital-twin/layouts/test-layout").json()["name"] == "t"
    assert client.delete("/api/digital-twin/layouts/test-layout", headers=h).status_code == 200
