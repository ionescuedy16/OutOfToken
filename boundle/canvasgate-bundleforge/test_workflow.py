"""Exercise the actual CanvasGate graph on 50 BundleForge intake cases."""

import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path
from shutil import copyfile
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
CANVAS = "BundleForge Idea Filter.canvas"
CONTEXT = Path("context/BundleForge.md")
IDEA = Path("input/idea.md")
LOCAL_ENGINE = ROOT.parent / ".bundleforge" / "CanvasGate"
if (LOCAL_ENGINE / "canvasgate").is_dir():
    sys.path.insert(0, str(LOCAL_ENGINE))

from canvasgate.backends import MockBackend
from canvasgate.canvasgate import CanvasGateWorkflow


@dataclass(frozen=True)
class Idea:
    title: str
    description: str
    relationship: str
    expected: str
    gate: str


IDEAS = (
    Idea("Send configurable deadline reminders",
         "Extend the existing task notification bundle with reminders before a due date.",
         "existing_bundle", "merge_existing", "existing_match_verified"),
    Idea("Export a project activity timeline",
         "Group a CSV activity export with a pending idea about recording project activity.",
         "pending_ideas", "create_bundle", "pending_match_verified"),
    Idea("Save a personal dashboard view",
         "Let users keep a private view of their preferred dashboard filters.",
         "standalone", "pending", "relationship_standalone"),
    Idea("Show failed import rows before retry",
         "Extend the existing import diagnostics bundle with a preview of rows that need a correction.",
         "existing_bundle", "merge_existing", "existing_match_verified"),
    Idea("Group search by result type",
         "Combine result grouping with an existing pending request to add type filters in search.",
         "pending_ideas", "create_bundle", "pending_match_verified"),
)


def cases_for(idea):
    match_gate = "pending_match_verified" if idea.relationship == "pending_ideas" else "existing_match_verified"
    match_type = "pending_ideas" if idea.relationship == "pending_ideas" else "existing_bundle"
    return (
        ("Valid candidate", {}, (), idea.expected, idea.gate, "true"),
        ("Outside workspace scope", {"in_scope": False}, (), "rejected", "in_scope_violated", "true"),
        ("No concrete impact", {"has_impact": False}, (), "rejected", "has_impact_violated", "true"),
        ("Known feasibility blocker", {"feasible": False}, (), "rejected", "feasible_violated", "true"),
        ("Missing impact assessment", {}, ("has_impact",), "needs_input", "has_impact_verified", "false"),
        ("Feasibility is a string", {"feasible": "true"}, (), "needs_input", "feasible_verified", "false"),
        ("Confirmed duplicate", {"duplicate_confirmed": True}, (), "duplicate", "duplicate_confirmed", "true"),
        ("Unknown relationship", {"relationship": "unchecked"}, (), "needs_input", "relationship_standalone", "false"),
        ("Unverified match", {"relationship": match_type, "match_verified": False}, (), "needs_input", match_gate, "false"),
        ("Unsupported schema version", {"schema_version": 2}, (), "needs_input", "schema", "false"),
    )


def write_fixture(path, idea, updates, omit):
    metadata = {
        "schema_version": 1,
        "in_scope": True,
        "has_impact": True,
        "feasible": True,
        "duplicate_confirmed": False,
        "relationship": idea.relationship,
        "match_verified": True,
        **updates,
    }
    lines = [f"{key}: {json.dumps(value)}" for key, value in metadata.items() if key not in omit]
    path.write_text(
        "\n".join(["---", *lines, "---", "", f"# {idea.title}", "", idea.description, ""]),
        encoding="utf-8",
    )


def run_case(vault, idea, case, run_id):
    name, updates, omit, expected, gate, branch = case
    write_fixture(vault / IDEA, idea, updates, omit)
    original = (vault / IDEA).read_bytes()
    workflow = CanvasGateWorkflow(vault / CANVAS, vault)
    report = workflow.run(
        MockBackend(), max_calls=0, commit=False, strict_isolation=True, run_id=run_id,
    )
    outputs = report["outputs"]
    actual = ", ".join(sorted(outputs)) or report["outcome"]
    expected_edge = f"{gate}--{branch}--{expected}_route"
    route_edges = report["nodes"][expected + "_route"]["decision"]["active_edges"]
    evidence = {item["path"]: item["sha256"] for item in report["source_fingerprints"]}
    context_hash = sha256((vault / CONTEXT).read_bytes()).hexdigest()
    passed = (
        report["outcome"] == "completed"
        and list(outputs) == [expected]
        and expected_edge in route_edges
        and evidence.get(CONTEXT.as_posix()) == context_hash
        and idea.title in outputs[expected]["text"]
        and report["calls"] == 0
        and report["written_files"] == []
        and original == (vault / IDEA).read_bytes()
    )
    return name, expected, actual, gate, passed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="Optional Markdown test report")
    args = parser.parse_args()
    lines = [
        "# BundleForge Idea Filter test results",
        "",
        "Each case runs the real CanvasGate workflow with model calls disabled. It checks a single verdict, "
        "the expected routing edge, the pinned BundleForge context and unchanged input.",
        "",
    ]
    passed = 0
    with TemporaryDirectory(prefix=".test-", dir=ROOT) as directory:
        vault = Path(directory)
        (vault / CONTEXT).parent.mkdir()
        (vault / IDEA).parent.mkdir()
        copyfile(ROOT / CANVAS, vault / CANVAS)
        copyfile(ROOT / CONTEXT, vault / CONTEXT)
        for idea_index, idea in enumerate(IDEAS, start=1):
            lines.extend([
                f"## {idea.title}",
                "",
                "| Case | Expected | Actual | Deciding gate | Result |",
                "| --- | --- | --- | --- | --- |",
            ])
            for case_index, case in enumerate(cases_for(idea), start=1):
                result = run_case(vault, idea, case, f"idea-{idea_index}-case-{case_index:02d}")
                name, expected, actual, gate, ok = result
                passed += ok
                lines.append(f"| {name} | {expected} | {actual} | {gate} | {'Pass' if ok else 'Fail'} |")
            lines.append("")

    total = sum(len(cases_for(idea)) for idea in IDEAS)
    lines.insert(2, f"**{passed}/{total} passed.**\n")
    if args.report:
        args.report.write_text("\n".join(lines), encoding="utf-8")
    print(f"{passed}/{total} CanvasGate cases passed across {len(IDEAS)} BundleForge ideas.")
    if passed != total:
        for line in lines:
            if line.endswith("| Fail |"):
                print(line)
    return int(passed != total)


if __name__ == "__main__":
    raise SystemExit(main())
