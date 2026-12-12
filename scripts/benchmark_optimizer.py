"""Run offline, reproducible comparisons under the same evidence and random draws."""

import json
import os
import statistics
import sys
import tempfile
import time
import tracemalloc
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["CROWDOS_OFFLINE"] = "1"

from fastapi.testclient import TestClient

from backend.main import create_app
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider
from backend.services.artist_research import ArtistResearchService
from backend.services.festival_state import FestivalStore
from backend.services.research_store import ResearchStore

SEED = 42
TRIALS = 3


def request(client, body):
    response = client.post("/api/optimization/pareto", json=body)
    response.raise_for_status()
    return response.json()["pareto"]


def case(defaults, shows, days, grid, operating_end):
    artists = defaults["benchmark_artist_ids"][:min(shows, 3)]
    market = defaults["market"]
    body = {
        "simulation": {
            "forecast": {
                "market": market,
                "lineups": [{"name": "Synthetic shows", "artist_ids": artists},
                            {"name": "Forecast comparator", "artist_ids": []}],
                "settings": {**defaults["settings"], "seed": SEED},
            },
            "plan": {
                "day_count": days,
                "grid_minutes": grid,
                "operating_hours": [{"day": day, "start_minute": 900, "end_minute": operating_end}
                                    for day in range(1, days + 1)],
                "performances": [{"id": f"set-{i}", "artist_id": artists[i % len(artists)],
                                  "duration_minutes": 35, "setup_minutes": 10, "transition_minutes": 10}
                                 for i in range(shows)],
                "allow_repeat_artists": shows > len(artists),
            },
            "crowd": {"agent_count": 1000, "seed": SEED},
        },
    }
    return body


def measure(client, body):
    elapsed, results = [], []
    for _ in range(TRIALS):
        start = time.perf_counter()
        results.append(request(client, body))
        elapsed.append(1000 * (time.perf_counter() - start))
    tracemalloc.start()
    try:
        request(client, body)
        _, max_bytes = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    first = results[0]
    reference = next((candidate for candidate in first["pareto_front"] if candidate["profile"] == "grid_exact"), None)
    comparison = []
    for position, candidate in enumerate(first["pareto_front"]):
        scores = candidate["objectives"]
        proof_gap = None
        if reference and reference["validation"]["is_feasible"] and candidate["validation"]["is_feasible"]:
            proof_gap = reference["weighted_score"] - candidate["weighted_score"]
        comparison.append({
            "profile": candidate["profile"],
            "solver": candidate["solver"],
            "median_search_ms": round(statistics.median(
                result["pareto_front"][position]["solver_runtime_ms"] for result in results
            ), 2),
            "feasibility_rate": statistics.mean(
                result["pareto_front"][position]["validation"]["is_feasible"] for result in results
            ),
            "score": round(candidate["weighted_score"], 5),
            "sweep_trace": [[round(row["pressure"], 2), round(row["utility"], 5)] for row in candidate["convergence"]],
            "grid_gap": round(proof_gap, 5) if proof_gap is not None else None,
            "objectives": {key: round(scores[key], 5) if scores[key] is not None else None for key in
                           ("audience_satisfaction", "audience_distribution", "artist_exposure", "genre_diversity")},
            "any_stage_exceedance": candidate["monte_carlo"]["any_stage_exceedance_probability"],
            "any_stage_95_ci": [round(x, 5) for x in candidate["monte_carlo"]["any_stage_exceedance_95_ci"]],
        })
    return {
        "median_http_ms": round(statistics.median(elapsed), 2),
        "traced_python_peak_mb": round(max_bytes / 1024**2, 2),
        "recommended_profile": first["recommended_profile"],
        "grid_schedules_scored": first["grid_schedules_scored"],
        "comparisons": comparison,
    }


def main():
    report = {"data": "SYNTHETIC", "seed": SEED, "repetitions": TRIALS, "cases": {}}
    with tempfile.TemporaryDirectory() as tmp:
        store = FestivalStore(Path(tmp) / "festival.json", seed=ROOT / "data" / "festival_demo.json")
        records = ResearchStore(Path(tmp) / "research.sqlite3")
        catalog = LocalDatasetProvider(ROOT / "data" / "artist_demo.json")
        research = ArtistResearchService(records, None, catalog, ManualInputProvider(records))
        with TestClient(create_app(store=store, research=research)) as client:
            defaults = client.get("/api/forecast/defaults").json()
            defaults.update(json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8")))
            defaults["benchmark_artist_ids"] = [row["candidate"]["id"] for row in catalog.records]
            for shows, days, grid, close in ((2, 1, 15, 1035), (8, 2, 15, 1320), (16, 3, 30, 1320)):
                report["cases"][f"{shows}_sets_{days}_days"] = {
                    "config": {"shows": shows, "days": days, "grid_minutes": grid, "closing_minute": close},
                    **measure(client, case(defaults, shows, days, grid, close)),
                }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
