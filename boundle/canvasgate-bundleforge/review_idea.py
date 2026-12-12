"""Run, validate, or offline-replay BundleForge CanvasGate workflows via JSON on stdin."""

from hashlib import sha256
import json
from pathlib import Path
import sys
import threading

VAULT = Path(__file__).resolve().parent
ENGINE = VAULT.parent / ".bundleforge" / "CanvasGate"
if (ENGINE / "canvasgate").is_dir():
    sys.path.insert(0, str(ENGINE))

from canvasgate.backends import MockBackend
from canvasgate.canvasgate import CanvasGateWorkflow

DEFAULT_CANVAS = "BundleForge Idea Filter.canvas"
_VAULT_LOCK = threading.Lock()


def safe_canvas_path(canvas_name: str | None) -> tuple[str, Path]:
    name = (canvas_name or DEFAULT_CANVAS).strip()
    if "/" in name or "\\" in name or not name.endswith(".canvas"):
        raise ValueError("Invalid canvas file name.")
    path = (VAULT / name).resolve()
    if path.parent != VAULT.resolve() or not path.is_file():
        raise FileNotFoundError(f"Canvas workflow not found: {name}")
    return name, path


def canvas_hash(path: Path) -> str:
    return sha256(path.read_bytes()).hexdigest()[:12]


def extract_verdict(report: dict) -> tuple[str, str]:
    if report["outcome"] != "completed" or len(report["outputs"]) != 1:
        raise RuntimeError("CanvasGate did not produce a single verdict.")
    verdict, = report["outputs"]
    edge, = report["nodes"][verdict + "_route"]["decision"]["active_edges"]
    return verdict, edge.split("--", maxsplit=1)[0]


def handle_list() -> dict:
    canvases = sorted(p.name for p in VAULT.glob("*.canvas") if p.is_file())
    return {"canvases": canvases}


def handle_validate(request: dict) -> dict:
    name, path = safe_canvas_path(request.get("canvas"))
    engine = CanvasGateWorkflow(path, VAULT)
    plan = engine.plan()
    gate_count = sum(
        1 for node in plan
        if node["kind"] in {"YAML_EQ", "AND", "OR", "NOT", "REGEX", "LEN_LT", "JSON_KEYS", "WORDS", "CONFIDENCE"}
    )
    output_count = sum(1 for node in plan if node["kind"] == "OUTPUT")
    return {
        "valid": True,
        "canvas": name,
        "policyHash": canvas_hash(path),
        "nodeCount": len(plan),
        "gateCount": gate_count,
        "outputCount": output_count,
    }


def handle_run(request: dict) -> dict:
    name, path = safe_canvas_path(request.get("canvas"))
    metadata = {"schema_version": 1, **request["facts"]}
    note = "\n".join([
        "---",
        *(f"{key}: {json.dumps(value)}" for key, value in metadata.items()),
        "---",
        "",
        request["idea"].strip(),
        "",
    ])
    idea_file = VAULT / "input" / "idea.md"
    idea_file.parent.mkdir(exist_ok=True)
    with _VAULT_LOCK:
        previous = idea_file.read_text(encoding="utf-8") if idea_file.exists() else None
        try:
            idea_file.write_text(note, encoding="utf-8")
            engine = CanvasGateWorkflow(path, VAULT)
            report = engine.run(
                MockBackend(),
                max_calls=0,
                commit=False,
                strict_isolation=True,
            )
        finally:
            if previous is not None:
                idea_file.write_text(previous, encoding="utf-8")

    verdict, gate = extract_verdict(report)
    raw_calls = report.get("model_calls", 0)
    return {
        "verdict": verdict,
        "gate": gate,
        "runId": report.get("run_id"),
        "canvas": name,
        "policyHash": canvas_hash(path),
        "modelCalls": len(raw_calls) if isinstance(raw_calls, list) else int(raw_calls or 0),
    }


def handle_replay(request: dict) -> dict:
    run_id = str(request.get("runId") or "").strip()
    if not run_id or "/" in run_id or "\\" in run_id or ".." in run_id:
        raise ValueError("Invalid CanvasGate runId.")
    original_report_path = VAULT / ".canvasgate" / "runs" / run_id / "report.json"
    if not original_report_path.is_file():
        raise FileNotFoundError(f"Saved CanvasGate run not found: {run_id}")
    original_report = json.loads(original_report_path.read_text(encoding="utf-8"))
    orig_verdict, orig_gate = extract_verdict(original_report)

    replayed = CanvasGateWorkflow.replay_run(VAULT, run_id)
    replay_verdict, replay_gate = extract_verdict(replayed)
    raw_calls = replayed.get("model_calls", 0)
    return {
        "verdict": replay_verdict,
        "gate": replay_gate,
        "originalRunId": run_id,
        "replayRunId": replayed.get("run_id"),
        "matchedOriginal": replay_verdict == orig_verdict and replay_gate == orig_gate,
        "modelCalls": len(raw_calls) if isinstance(raw_calls, list) else int(raw_calls or 0),
    }


def main():
    request = json.loads(sys.stdin.read().lstrip("\ufeff"))
    mode = request.get("mode", "run")
    if mode == "list":
        result = handle_list()
    elif mode == "validate":
        result = handle_validate(request)
    elif mode == "replay":
        result = handle_replay(request)
    else:
        result = handle_run(request)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
