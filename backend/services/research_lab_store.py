from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from backend.models.research_lab import (
    ActivityEvent,
    CommentCreate,
    ComparisonCreate,
    DEFAULT_TEAM,
    ExperimentCreate,
    MemberRole,
    NotebookEntry,
    NotebookEntryCreate,
    ProjectCreate,
    ProjectUpdate,
    ResearchClaim,
    ResearchComment,
    ResearchComparison,
    ResearchExperiment,
    ResearchProject,
    ResearchReport,
    ResearchSession,
    ResearchSource,
    ResearchTask,
    TaskCreate,
    TaskUpdate,
)


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _uid(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def _jdump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _jload(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except ValueError:
        return default


class ResearchLabStore:
    def __init__(self, path: Path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(self.path, timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS rl_projects (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    objectives_json TEXT NOT NULL DEFAULT '[]',
                    questions_json TEXT NOT NULL DEFAULT '[]',
                    hypotheses_json TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL DEFAULT 'active',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_sources (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    url TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'secondary',
                    authors_json TEXT NOT NULL DEFAULT '[]',
                    published_at TEXT,
                    venue TEXT,
                    doi TEXT,
                    excerpt TEXT NOT NULL DEFAULT '',
                    relevance_score REAL NOT NULL DEFAULT 0.0,
                    reliability_score REAL NOT NULL DEFAULT 0.5,
                    content_hash TEXT NOT NULL DEFAULT '',
                    collected_at TEXT NOT NULL,
                    UNIQUE(project_id, url)
                );
                CREATE TABLE IF NOT EXISTS rl_sessions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    question TEXT NOT NULL,
                    status TEXT NOT NULL,
                    author TEXT NOT NULL DEFAULT 'member_a',
                    plan_json TEXT NOT NULL DEFAULT '{}',
                    stages_json TEXT NOT NULL DEFAULT '[]',
                    source_ids_json TEXT NOT NULL DEFAULT '[]',
                    claim_ids_json TEXT NOT NULL DEFAULT '[]',
                    contradictions_json TEXT NOT NULL DEFAULT '[]',
                    knowledge_gaps_json TEXT NOT NULL DEFAULT '[]',
                    next_steps_json TEXT NOT NULL DEFAULT '[]',
                    synthesis TEXT NOT NULL DEFAULT '',
                    review_notes_json TEXT NOT NULL DEFAULT '[]',
                    provider_errors_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_claims (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    session_id TEXT,
                    claim_text TEXT NOT NULL,
                    label TEXT NOT NULL DEFAULT 'unverified',
                    evidence_strength REAL NOT NULL DEFAULT 0.0,
                    supporting_source_ids_json TEXT NOT NULL DEFAULT '[]',
                    contradicting_source_ids_json TEXT NOT NULL DEFAULT '[]',
                    explanation TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_comparisons (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    category TEXT NOT NULL,
                    subjects_json TEXT NOT NULL DEFAULT '[]',
                    criteria_json TEXT NOT NULL DEFAULT '[]',
                    rows_json TEXT NOT NULL DEFAULT '[]',
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_experiments (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    objective TEXT NOT NULL DEFAULT '',
                    hypothesis TEXT NOT NULL DEFAULT '',
                    methodology TEXT NOT NULL DEFAULT '',
                    variables_json TEXT NOT NULL DEFAULT '{}',
                    hardware_json TEXT NOT NULL DEFAULT '{}',
                    software_json TEXT NOT NULL DEFAULT '{}',
                    dataset TEXT NOT NULL DEFAULT '',
                    model_config_json TEXT NOT NULL DEFAULT '{}',
                    expected_outcome TEXT NOT NULL DEFAULT '',
                    actual_outcome TEXT NOT NULL DEFAULT '',
                    metrics_json TEXT NOT NULL DEFAULT '{}',
                    observations TEXT NOT NULL DEFAULT '',
                    conclusions TEXT NOT NULL DEFAULT '',
                    author TEXT NOT NULL DEFAULT 'member_a',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_notebook (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    section TEXT NOT NULL DEFAULT 'General',
                    title TEXT NOT NULL,
                    content_markdown TEXT NOT NULL DEFAULT '',
                    linked_source_ids_json TEXT NOT NULL DEFAULT '[]',
                    linked_hypothesis TEXT NOT NULL DEFAULT '',
                    author TEXT NOT NULL DEFAULT 'member_a',
                    revision INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_reports (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    report_type TEXT NOT NULL,
                    title TEXT NOT NULL,
                    sections_json TEXT NOT NULL DEFAULT '{}',
                    references_json TEXT NOT NULL DEFAULT '[]',
                    markdown_content TEXT NOT NULL DEFAULT '',
                    author TEXT NOT NULL DEFAULT 'member_a',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_tasks (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    assignee TEXT NOT NULL DEFAULT 'member_a',
                    status TEXT NOT NULL DEFAULT 'todo',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_comments (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    target_type TEXT NOT NULL,
                    target_id TEXT NOT NULL,
                    author TEXT NOT NULL DEFAULT 'member_a',
                    body TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rl_activity (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES rl_projects(id) ON DELETE CASCADE,
                    actor TEXT NOT NULL DEFAULT 'member_a',
                    action TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def _log(self, conn: sqlite3.Connection, project_id: str, actor: MemberRole, action: str, summary: str) -> None:
        conn.execute(
            "INSERT INTO rl_activity (id, project_id, actor, action, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (_uid("act"), project_id, actor, action, summary, _now()),
        )

    def _project_counts(self, conn: sqlite3.Connection, project_id: str) -> dict[str, int]:
        tables = {
            "sources": "rl_sources",
            "sessions": "rl_sessions",
            "claims": "rl_claims",
            "comparisons": "rl_comparisons",
            "experiments": "rl_experiments",
            "notes": "rl_notebook",
            "reports": "rl_reports",
            "tasks": "rl_tasks",
        }
        return {
            key: int(conn.execute(f"SELECT COUNT(*) FROM {table} WHERE project_id = ?", (project_id,)).fetchone()[0])
            for key, table in tables.items()
        }

    def _row_to_project(self, conn: sqlite3.Connection, row: sqlite3.Row) -> ResearchProject:
        return ResearchProject(
            id=row["id"],
            title=row["title"],
            description=row["description"],
            objectives=_jload(row["objectives_json"], []),
            questions=_jload(row["questions_json"], []),
            hypotheses=_jload(row["hypotheses_json"], []),
            status=row["status"],
            tags=_jload(row["tags_json"], []),
            members=list(DEFAULT_TEAM),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            counts=self._project_counts(conn, row["id"]),
        )

    # ---------------- Projects ----------------

    def list_projects(self) -> list[ResearchProject]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM rl_projects ORDER BY updated_at DESC").fetchall()
            return [self._row_to_project(conn, row) for row in rows]

    def get_project(self, project_id: str) -> ResearchProject:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM rl_projects WHERE id = ?", (project_id,)).fetchone()
            if row is None:
                raise KeyError(f"Project {project_id} not found")
            return self._row_to_project(conn, row)

    def create_project(self, payload: ProjectCreate, actor: MemberRole = "member_a") -> ResearchProject:
        pid = _uid("proj")
        now = _now()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO rl_projects
                (id, title, description, objectives_json, questions_json, hypotheses_json, status, tags_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pid,
                    payload.title.strip(),
                    payload.description.strip(),
                    _jdump(payload.objectives),
                    _jdump(payload.questions),
                    _jdump(payload.hypotheses),
                    payload.status,
                    _jdump(payload.tags),
                    now,
                    now,
                ),
            )
            self._log(conn, pid, actor, "project_created", f"Created research project '{payload.title.strip()}'")
            row = conn.execute("SELECT * FROM rl_projects WHERE id = ?", (pid,)).fetchone()
            return self._row_to_project(conn, row)

    def update_project(self, project_id: str, payload: ProjectUpdate, actor: MemberRole = "member_a") -> ResearchProject:
        current = self.get_project(project_id)
        now = _now()
        with self._conn() as conn:
            conn.execute(
                """
                UPDATE rl_projects SET
                    title = ?, description = ?, objectives_json = ?, questions_json = ?,
                    hypotheses_json = ?, status = ?, tags_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    payload.title.strip() if payload.title is not None else current.title,
                    payload.description.strip() if payload.description is not None else current.description,
                    _jdump(payload.objectives if payload.objectives is not None else current.objectives),
                    _jdump(payload.questions if payload.questions is not None else current.questions),
                    _jdump(payload.hypotheses if payload.hypotheses is not None else current.hypotheses),
                    payload.status if payload.status is not None else current.status,
                    _jdump(payload.tags if payload.tags is not None else current.tags),
                    now,
                    project_id,
                ),
            )
            self._log(conn, project_id, actor, "project_updated", "Updated project metadata")
            row = conn.execute("SELECT * FROM rl_projects WHERE id = ?", (project_id,)).fetchone()
            return self._row_to_project(conn, row)

    def delete_project(self, project_id: str) -> None:
        with self._conn() as conn:
            cur = conn.execute("DELETE FROM rl_projects WHERE id = ?", (project_id,))
            if cur.rowcount == 0:
                raise KeyError(f"Project {project_id} not found")

    # ---------------- Sources ----------------

    def upsert_source(self, source: ResearchSource) -> ResearchSource:
        content_hash = source.content_hash or hashlib.sha256(
            f"{source.url.strip().lower()}|{source.title.strip().lower()}".encode("utf-8")
        ).hexdigest()[:16]
        with self._conn() as conn:
            existing = conn.execute(
                "SELECT * FROM rl_sources WHERE project_id = ? AND (url = ? OR content_hash = ?)",
                (source.project_id, source.url, content_hash),
            ).fetchone()
            if existing:
                return self._row_to_source(existing)
            sid = source.id or _uid("src")
            conn.execute(
                """
                INSERT INTO rl_sources
                (id, project_id, title, url, provider, source_type, authors_json, published_at, venue, doi, excerpt,
                 relevance_score, reliability_score, content_hash, collected_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid,
                    source.project_id,
                    source.title,
                    source.url,
                    source.provider,
                    source.source_type,
                    _jdump(source.authors),
                    source.published_at,
                    source.venue,
                    source.doi,
                    source.excerpt,
                    source.relevance_score,
                    source.reliability_score,
                    content_hash,
                    source.collected_at or _now(),
                ),
            )
            conn.execute("UPDATE rl_projects SET updated_at = ? WHERE id = ?", (_now(), source.project_id))
            row = conn.execute("SELECT * FROM rl_sources WHERE id = ?", (sid,)).fetchone()
            return self._row_to_source(row)

    def _row_to_source(self, row: sqlite3.Row) -> ResearchSource:
        return ResearchSource(
            id=row["id"],
            project_id=row["project_id"],
            title=row["title"],
            url=row["url"],
            provider=row["provider"],
            source_type=row["source_type"],
            authors=_jload(row["authors_json"], []),
            published_at=row["published_at"],
            venue=row["venue"],
            doi=row["doi"],
            excerpt=row["excerpt"],
            relevance_score=float(row["relevance_score"]),
            reliability_score=float(row["reliability_score"]),
            content_hash=row["content_hash"],
            collected_at=row["collected_at"],
        )

    def list_sources(self, project_id: str) -> list[ResearchSource]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_sources WHERE project_id = ? ORDER BY relevance_score DESC, collected_at DESC",
                (project_id,),
            ).fetchall()
            return [self._row_to_source(r) for r in rows]

    # ---------------- Sessions & Claims ----------------

    def save_session(self, session: ResearchSession) -> ResearchSession:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO rl_sessions
                (id, project_id, question, status, author, plan_json, stages_json, source_ids_json, claim_ids_json,
                 contradictions_json, knowledge_gaps_json, next_steps_json, synthesis, review_notes_json,
                 provider_errors_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session.id,
                    session.project_id,
                    session.question,
                    session.status,
                    session.author,
                    _jdump(session.plan),
                    _jdump([s.model_dump() for s in session.stages]),
                    _jdump(session.source_ids),
                    _jdump(session.claim_ids),
                    _jdump(session.contradictions),
                    _jdump(session.knowledge_gaps),
                    _jdump(session.next_steps),
                    session.synthesis,
                    _jdump(session.review_notes),
                    _jdump(session.provider_errors),
                    session.created_at,
                    session.updated_at,
                ),
            )
            self._log(
                conn,
                session.project_id,
                session.author,
                "research_session",
                f"Research session '{session.question[:80]}' ({session.status})",
            )
            conn.execute("UPDATE rl_projects SET updated_at = ? WHERE id = ?", (_now(), session.project_id))
        return session

    def _row_to_session(self, row: sqlite3.Row) -> ResearchSession:
        return ResearchSession(
            id=row["id"],
            project_id=row["project_id"],
            question=row["question"],
            status=row["status"],
            author=row["author"],
            plan=_jload(row["plan_json"], {}),
            stages=_jload(row["stages_json"], []),
            source_ids=_jload(row["source_ids_json"], []),
            claim_ids=_jload(row["claim_ids_json"], []),
            contradictions=_jload(row["contradictions_json"], []),
            knowledge_gaps=_jload(row["knowledge_gaps_json"], []),
            next_steps=_jload(row["next_steps_json"], []),
            synthesis=row["synthesis"],
            review_notes=_jload(row["review_notes_json"], []),
            provider_errors=_jload(row["provider_errors_json"], []),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def list_sessions(self, project_id: str) -> list[ResearchSession]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_sessions WHERE project_id = ? ORDER BY created_at DESC",
                (project_id,),
            ).fetchall()
            return [self._row_to_session(r) for r in rows]

    def get_session(self, session_id: str) -> ResearchSession:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM rl_sessions WHERE id = ?", (session_id,)).fetchone()
            if row is None:
                raise KeyError(f"Session {session_id} not found")
            return self._row_to_session(row)

    def save_claim(self, claim: ResearchClaim) -> ResearchClaim:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO rl_claims
                (id, project_id, session_id, claim_text, label, evidence_strength,
                 supporting_source_ids_json, contradicting_source_ids_json, explanation, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    claim.id,
                    claim.project_id,
                    claim.session_id,
                    claim.claim_text,
                    claim.label,
                    claim.evidence_strength,
                    _jdump(claim.supporting_source_ids),
                    _jdump(claim.contradicting_source_ids),
                    claim.explanation,
                    claim.created_at,
                ),
            )
        return claim

    def list_claims(self, project_id: str) -> list[ResearchClaim]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_claims WHERE project_id = ? ORDER BY evidence_strength DESC, created_at DESC",
                (project_id,),
            ).fetchall()
            return [
                ResearchClaim(
                    id=r["id"],
                    project_id=r["project_id"],
                    session_id=r["session_id"],
                    claim_text=r["claim_text"],
                    label=r["label"],
                    evidence_strength=float(r["evidence_strength"]),
                    supporting_source_ids=_jload(r["supporting_source_ids_json"], []),
                    contradicting_source_ids=_jload(r["contradicting_source_ids_json"], []),
                    explanation=r["explanation"],
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    # ---------------- Comparisons ----------------

    def create_comparison(self, project_id: str, payload: ComparisonCreate, actor: MemberRole = "member_a") -> ResearchComparison:
        cid = _uid("cmp")
        now = _now()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO rl_comparisons (id, project_id, title, category, subjects_json, criteria_json, rows_json, notes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cid,
                    project_id,
                    payload.title.strip(),
                    payload.category,
                    _jdump(payload.subjects),
                    _jdump(payload.criteria),
                    _jdump(payload.rows),
                    payload.notes,
                    now,
                ),
            )
            self._log(conn, project_id, actor, "comparison_created", f"Created comparison '{payload.title.strip()}'")
        return ResearchComparison(
            id=cid,
            project_id=project_id,
            title=payload.title.strip(),
            category=payload.category,
            subjects=payload.subjects,
            criteria=payload.criteria,
            rows=payload.rows,
            notes=payload.notes,
            created_at=now,
        )

    def list_comparisons(self, project_id: str) -> list[ResearchComparison]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_comparisons WHERE project_id = ? ORDER BY created_at DESC",
                (project_id,),
            ).fetchall()
            return [
                ResearchComparison(
                    id=r["id"],
                    project_id=r["project_id"],
                    title=r["title"],
                    category=r["category"],
                    subjects=_jload(r["subjects_json"], []),
                    criteria=_jload(r["criteria_json"], []),
                    rows=_jload(r["rows_json"], []),
                    notes=r["notes"],
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    # ---------------- Experiments ----------------

    def create_experiment(self, project_id: str, payload: ExperimentCreate) -> ResearchExperiment:
        eid = _uid("exp")
        now = _now()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO rl_experiments
                (id, project_id, title, objective, hypothesis, methodology, variables_json, hardware_json,
                 software_json, dataset, model_config_json, expected_outcome, actual_outcome, metrics_json,
                 observations, conclusions, author, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    eid,
                    project_id,
                    payload.title.strip(),
                    payload.objective,
                    payload.hypothesis,
                    payload.methodology,
                    _jdump(payload.variables),
                    _jdump(payload.hardware_config),
                    _jdump(payload.software_config),
                    payload.dataset,
                    _jdump(payload.model_config_data),
                    payload.expected_outcome,
                    payload.actual_outcome,
                    _jdump(payload.metrics),
                    payload.observations,
                    payload.conclusions,
                    payload.author,
                    now,
                    now,
                ),
            )
            self._log(conn, project_id, payload.author, "experiment_created", f"Logged experiment '{payload.title.strip()}'")
            row = conn.execute("SELECT * FROM rl_experiments WHERE id = ?", (eid,)).fetchone()
            return self._row_to_experiment(row)

    def update_experiment_metrics(self, experiment_id: str, metrics: dict[str, float], actual_outcome: str | None = None) -> ResearchExperiment:
        now = _now()
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM rl_experiments WHERE id = ?", (experiment_id,)).fetchone()
            if row is None:
                raise KeyError(f"Experiment {experiment_id} not found")
            merged = _jload(row["metrics_json"], {})
            merged.update(metrics)
            conn.execute(
                "UPDATE rl_experiments SET metrics_json = ?, actual_outcome = ?, updated_at = ? WHERE id = ?",
                (_jdump(merged), actual_outcome if actual_outcome is not None else row["actual_outcome"], now, experiment_id),
            )
            self._log(conn, row["project_id"], row["author"], "experiment_imported", f"Imported {len(metrics)} metrics into '{row['title']}'")
            updated = conn.execute("SELECT * FROM rl_experiments WHERE id = ?", (experiment_id,)).fetchone()
            return self._row_to_experiment(updated)

    def _row_to_experiment(self, r: sqlite3.Row) -> ResearchExperiment:
        return ResearchExperiment(
            id=r["id"],
            project_id=r["project_id"],
            title=r["title"],
            objective=r["objective"],
            hypothesis=r["hypothesis"],
            methodology=r["methodology"],
            variables=_jload(r["variables_json"], {}),
            hardware_config=_jload(r["hardware_json"], {}),
            software_config=_jload(r["software_json"], {}),
            dataset=r["dataset"],
            model_config_data=_jload(r["model_config_json"], {}),
            expected_outcome=r["expected_outcome"],
            actual_outcome=r["actual_outcome"],
            metrics=_jload(r["metrics_json"], {}),
            observations=r["observations"],
            conclusions=r["conclusions"],
            author=r["author"],
            created_at=r["created_at"],
            updated_at=r["updated_at"],
        )

    def list_experiments(self, project_id: str) -> list[ResearchExperiment]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_experiments WHERE project_id = ? ORDER BY updated_at DESC",
                (project_id,),
            ).fetchall()
            return [self._row_to_experiment(r) for r in rows]

    # ---------------- Notebook ----------------

    def create_note(self, project_id: str, payload: NotebookEntryCreate) -> NotebookEntry:
        nid = _uid("note")
        now = _now()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO rl_notebook
                (id, project_id, section, title, content_markdown, linked_source_ids_json, linked_hypothesis, author, revision, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (
                    nid,
                    project_id,
                    payload.section.strip() or "General",
                    payload.title.strip(),
                    payload.content_markdown,
                    _jdump(payload.linked_source_ids),
                    payload.linked_hypothesis,
                    payload.author,
                    now,
                    now,
                ),
            )
            self._log(conn, project_id, payload.author, "note_created", f"Added note '{payload.title.strip()}'")
            row = conn.execute("SELECT * FROM rl_notebook WHERE id = ?", (nid,)).fetchone()
            return self._row_to_note(row)

    def _row_to_note(self, r: sqlite3.Row) -> NotebookEntry:
        return NotebookEntry(
            id=r["id"],
            project_id=r["project_id"],
            section=r["section"],
            title=r["title"],
            content_markdown=r["content_markdown"],
            linked_source_ids=_jload(r["linked_source_ids_json"], []),
            linked_hypothesis=r["linked_hypothesis"],
            author=r["author"],
            revision=int(r["revision"]),
            created_at=r["created_at"],
            updated_at=r["updated_at"],
        )

    def list_notes(self, project_id: str) -> list[NotebookEntry]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_notebook WHERE project_id = ? ORDER BY updated_at DESC",
                (project_id,),
            ).fetchall()
            return [self._row_to_note(r) for r in rows]

    # ---------------- Reports ----------------

    def save_report(self, report: ResearchReport) -> ResearchReport:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO rl_reports
                (id, project_id, report_type, title, sections_json, references_json, markdown_content, author, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report.id,
                    report.project_id,
                    report.report_type,
                    report.title,
                    _jdump(report.sections),
                    _jdump(report.references),
                    report.markdown_content,
                    report.author,
                    report.created_at,
                ),
            )
            self._log(conn, report.project_id, report.author, "report_generated", f"Generated {report.report_type} report '{report.title}'")
        return report

    def list_reports(self, project_id: str) -> list[ResearchReport]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_reports WHERE project_id = ? ORDER BY created_at DESC",
                (project_id,),
            ).fetchall()
            return [
                ResearchReport(
                    id=r["id"],
                    project_id=r["project_id"],
                    report_type=r["report_type"],
                    title=r["title"],
                    sections=_jload(r["sections_json"], {}),
                    references=_jload(r["references_json"], []),
                    markdown_content=r["markdown_content"],
                    author=r["author"],
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    def get_report(self, report_id: str) -> ResearchReport:
        with self._conn() as conn:
            r = conn.execute("SELECT * FROM rl_reports WHERE id = ?", (report_id,)).fetchone()
            if r is None:
                raise KeyError(f"Report {report_id} not found")
            return ResearchReport(
                id=r["id"],
                project_id=r["project_id"],
                report_type=r["report_type"],
                title=r["title"],
                sections=_jload(r["sections_json"], {}),
                references=_jload(r["references_json"], []),
                markdown_content=r["markdown_content"],
                author=r["author"],
                created_at=r["created_at"],
            )

    # ---------------- Tasks, Comments, Activity ----------------

    def create_task(self, project_id: str, payload: TaskCreate, actor: MemberRole = "member_a") -> ResearchTask:
        tid = _uid("task")
        now = _now()
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO rl_tasks (id, project_id, title, description, assignee, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (tid, project_id, payload.title.strip(), payload.description, payload.assignee, payload.status, now, now),
            )
            self._log(conn, project_id, actor, "task_created", f"Assigned '{payload.title.strip()}' to {payload.assignee}")
            r = conn.execute("SELECT * FROM rl_tasks WHERE id = ?", (tid,)).fetchone()
            return ResearchTask(**dict(r))

    def update_task(self, task_id: str, payload: TaskUpdate, actor: MemberRole = "member_b") -> ResearchTask:
        now = _now()
        with self._conn() as conn:
            r = conn.execute("SELECT * FROM rl_tasks WHERE id = ?", (task_id,)).fetchone()
            if r is None:
                raise KeyError(f"Task {task_id} not found")
            conn.execute(
                "UPDATE rl_tasks SET title = ?, description = ?, assignee = ?, status = ?, updated_at = ? WHERE id = ?",
                (
                    payload.title.strip() if payload.title is not None else r["title"],
                    payload.description if payload.description is not None else r["description"],
                    payload.assignee if payload.assignee is not None else r["assignee"],
                    payload.status if payload.status is not None else r["status"],
                    now,
                    task_id,
                ),
            )
            self._log(conn, r["project_id"], actor, "task_updated", f"Updated task '{r['title']}'")
            updated = conn.execute("SELECT * FROM rl_tasks WHERE id = ?", (task_id,)).fetchone()
            return ResearchTask(**dict(updated))

    def list_tasks(self, project_id: str) -> list[ResearchTask]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM rl_tasks WHERE project_id = ? ORDER BY updated_at DESC", (project_id,)).fetchall()
            return [ResearchTask(**dict(r)) for r in rows]

    def create_comment(self, project_id: str, payload: CommentCreate) -> ResearchComment:
        cid = _uid("cmt")
        now = _now()
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO rl_comments (id, project_id, target_type, target_id, author, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (cid, project_id, payload.target_type, payload.target_id, payload.author, payload.body.strip(), now),
            )
            self._log(conn, project_id, payload.author, "comment_added", f"Commented on {payload.target_type} {payload.target_id}")
            r = conn.execute("SELECT * FROM rl_comments WHERE id = ?", (cid,)).fetchone()
            return ResearchComment(**dict(r))

    def list_comments(self, project_id: str) -> list[ResearchComment]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM rl_comments WHERE project_id = ? ORDER BY created_at DESC", (project_id,)).fetchall()
            return [ResearchComment(**dict(r)) for r in rows]

    def list_activity(self, project_id: str, limit: int = 40) -> list[ActivityEvent]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM rl_activity WHERE project_id = ? ORDER BY created_at DESC LIMIT ?",
                (project_id, limit),
            ).fetchall()
            return [ActivityEvent(**dict(r)) for r in rows]
