"""Run the Hybrid CanvasGate v3 workflow (SLICE + AGENT + GATE + WRITE + Contracts)
in Simulation (MockBackend, commit=False) or Live Commit (LM Studio Gemma 4, commit=True)."""

from hashlib import sha256
import json
import os
from pathlib import Path
import sys
import threading
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

VAULT = Path(__file__).resolve().parent
ENGINE = VAULT.parent / ".bundleforge" / "CanvasGate"
if (ENGINE / "canvasgate").is_dir():
    sys.path.insert(0, str(ENGINE))

from canvasgate.backends import MockBackend, SCHEMA, WorkflowError, make_prompt
from canvasgate.canvasgate import CanvasGateWorkflow

HYBRID_CANVAS = "BundleForge Hybrid Pipeline.canvas"
_LOCK = threading.Lock()


class LMStudioBackend:
    """Stateless local LM Studio backend conforming to CanvasGate's envelope schema."""

    def __init__(
        self,
        model: str,
        endpoint: str | None = None,
        api_key: str | None = None,
        timeout: int = 60,
    ):
        base = (endpoint or os.environ.get("LM_STUDIO_URL") or "http://127.0.0.1:1234/v1").strip().rstrip("/")
        self.endpoint = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
        self.api_key = (api_key if api_key is not None else os.environ.get("LM_STUDIO_API_KEY", "")).strip()
        self.model = model
        self.timeout = timeout
        self.calls = 0

    def generate(self, instruction, context, feedback):
        prompt = make_prompt(instruction, context, feedback)
        body = json.dumps({
            "model": self.model,
            "temperature": 0.2,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "canvasgate_envelope",
                    "schema": SCHEMA,
                },
            },
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "You are executing inside a strict CanvasGate v3 AGENT node. "
                        "Return JSON with exact keys: status (boolean), confidence (number 0..1), "
                        "and text (a JSON-encoded string matching the requested brief schema)."
                    ),
                },
                {"role": "user", "content": prompt},
            ],
        }).encode("utf-8")

        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        req = Request(
            self.endpoint,
            data=body,
            headers=headers,
            method="POST",
        )
        self.calls += 1
        try:
            with urlopen(req, timeout=self.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except (HTTPError, URLError, TimeoutError, OSError) as exc:
            raise WorkflowError(f"LM Studio call failed: {exc}") from exc

        content = (data.get("choices") or [{}])[0].get("message", {}).get("content")
        if not content:
            raise WorkflowError("LM Studio returned an empty response.")
        try:
            return json.loads(content)
        except ValueError as exc:
            raise WorkflowError("LM Studio returned invalid JSON envelope.") from exc


def build_mock_brief(idea: str, workspace: str, tech_stack: list[str]) -> dict:
    title = idea.strip().rstrip(".?!")
    if len(title) > 56:
        title = title[:55].rsplit(" ", 1)[0] + "…"
    top_stack = tech_stack[:3] if tech_stack else ["Frontend", "API", "Database"]
    return {
        "title": title or f"{workspace} Feature Brief",
        "impact": f"High-leverage upgrade for {workspace} validated inside isolated CanvasGate policy.",
        "risk": "low",
        "stack_steps": [
            f"1. Add schema & contract types in {top_stack[-1]}",
            f"2. Expose gated endpoint in {top_stack[min(1, len(top_stack) - 1)]}",
            f"3. Ship UI surface and telemetry in {top_stack[0]}",
        ],
    }


def summarize_report(report: dict, canvas_path: Path, commit: bool, backend_name: str) -> dict:
    nodes_summary = []
    for node_id, info in report.get("nodes", {}).items():
        decision = info.get("decision") or {}
        nodes_summary.append({
            "id": node_id,
            "kind": decision.get("kind") or info.get("kind") or "NODE",
            "state": info.get("state") or ("EXECUTED" if info.get("status") else "SKIPPED"),
            "status": bool(info.get("status")),
            "attempts": info.get("attempts", 0),
            "why": decision.get("why", ""),
        })

    tx_state = report.get("transaction_state") or "NO_WRITES"
    outputs = report.get("outputs") or {}
    brief_text = None
    if "approved_brief" in outputs:
        raw = outputs["approved_brief"]
        brief_text = raw.get("text") if isinstance(raw, dict) else str(raw)

    parsed_brief = None
    if brief_text:
        try:
            parsed_brief = json.loads(brief_text)
        except ValueError:
            parsed_brief = None

    agent_node = (report.get("nodes") or {}).get("architect_agent") or {}
    agent_decision = agent_node.get("decision") or {}
    raw_staged = report.get("staged_mutations") or []
    staged_files = [
        f["path"] if isinstance(f, dict) and "path" in f else str(f)
        for f in raw_staged
    ]
    written_files = [
        f["path"] if isinstance(f, dict) and "path" in f else str(f)
        for f in (report.get("written_files") or [])
    ]
    raw_calls = report.get("model_calls", 0)
    model_calls = len(raw_calls) if isinstance(raw_calls, list) else int(raw_calls or 0)

    return {
        "runId": report.get("run_id"),
        "canvas": canvas_path.name,
        "policyHash": sha256(canvas_path.read_bytes()).hexdigest()[:12],
        "outcome": report.get("outcome"),
        "backend": backend_name,
        "commit": commit,
        "transactionState": tx_state,
        "stagedFiles": staged_files,
        "writtenFiles": written_files,
        "outputs": list(outputs.keys()),
        "brief": parsed_brief,
        "modelCalls": model_calls,
        "agentAttempts": agent_node.get("attempts", 0),
        "agentInputPreview": agent_node.get("input_preview", ""),
        "inputContract": agent_decision.get("input_contract"),
        "outputContract": agent_decision.get("output_contract"),
        "nodes": nodes_summary,
    }


def main():
    request = json.loads(sys.stdin.read().lstrip("\ufeff"))
    idea = str(request.get("idea") or "").strip()
    workspace = str(request.get("workspace") or "BundleForge").strip()
    tech_stack = [str(s) for s in (request.get("techStack") or [])]
    in_scope = bool(request.get("inScope", True))
    feasible = bool(request.get("feasible", True))
    commit = bool(request.get("commit", False))
    backend_pref = str(request.get("backend") or "mock").strip().lower()
    lm_model = str(request.get("lmStudioModel") or os.environ.get("LM_STUDIO_MODEL") or "google/gemma-4-e4b")

    if not idea:
        raise ValueError("Provide an idea for the hybrid CanvasGate pipeline.")

    canvas_path = VAULT / HYBRID_CANVAS
    note = "\n".join([
        "---",
        "schema_version: 1",
        f"in_scope: {'true' if in_scope else 'false'}",
        "has_impact: true",
        f"feasible: {'true' if feasible else 'false'}",
        f"workspace: {json.dumps(workspace)}",
        "---",
        "",
        "# Proposal",
        "",
        idea,
        "",
        f"Target stack: {', '.join(tech_stack) if tech_stack else 'Workspace default'}.",
        "",
        "# Internal Notes",
        "",
        "PRIVATE INTERNAL NOTE: This section is dropped by SLICE: SECTION:Proposal and never sent to the AGENT node.",
        "",
    ])

    if backend_pref == "lmstudio":
        backend = LMStudioBackend(model=lm_model)
        backend_label = f"lmstudio ({lm_model})"
    else:
        mock_payload = build_mock_brief(idea, workspace, tech_stack)
        backend = MockBackend({
            "status": True,
            "confidence": 0.94,
            "text": json.dumps(mock_payload, indent=2),
        })
        backend_label = "mock (simulation)"

    idea_file = VAULT / "input" / "hybrid_idea.md"
    idea_file.parent.mkdir(exist_ok=True)
    (VAULT / "outputs").mkdir(exist_ok=True)

    with _LOCK:
        previous = idea_file.read_text(encoding="utf-8") if idea_file.exists() else None
        try:
            idea_file.write_text(note, encoding="utf-8")
            engine = CanvasGateWorkflow(canvas_path, VAULT)
            report = engine.run(
                backend,
                max_calls=3,
                commit=commit,
                strict_isolation=True,
            )
        finally:
            if previous is not None:
                idea_file.write_text(previous, encoding="utf-8")

    print(json.dumps(summarize_report(report, canvas_path, commit, backend_label)))


if __name__ == "__main__":
    main()
