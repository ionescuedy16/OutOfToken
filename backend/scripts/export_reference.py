"""Write the reference simulation to frontend/public/sim so the map works without the API."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from crowdos.engine import SimParams, simulate  # noqa: E402
from crowdos.venue import build_venue, load_json, reference_layout  # noqa: E402

out = Path(__file__).resolve().parents[2] / "frontend" / "public" / "sim"
out.mkdir(parents=True, exist_ok=True)
res = simulate(build_venue(reference_layout()), load_json("nibiru-lineup-sample.json"), SimParams())
res["layoutId"] = "reference"
res["cached"] = True
(out / "reference-sim.json").write_text(json.dumps(res, separators=(",", ":")), encoding="utf-8")
print("wrote", out / "reference-sim.json", res["conservationOk"])
