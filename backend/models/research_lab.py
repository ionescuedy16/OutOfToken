from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

MemberRole = Literal["member_a", "member_b"]
ProjectStatus = Literal["active", "paused", "completed", "archived"]
SourceKind = Literal["primary", "secondary"]
ClaimLabel = Literal[
    "verified",
    "partially_supported",
    "unverified",
    "hypothesis",
    "opinion",
    "unknown",
]
SessionStatus = Literal["pending", "running", "completed", "failed"]
ReportType = Literal[
    "literature_review",
    "technical_research",
    "comparative_analysis",
    "feasibility_study",
    "architecture_evaluation",
    "experimental_report",
    "research_proposal",
    "final_research_summary",
]
TaskStatus = Literal["todo", "in_progress", "review", "done"]


class TeamMember(BaseModel):
    id: MemberRole
    name: str
    role_title: str
    focus_areas: list[str] = Field(default_factory=list)


DEFAULT_TEAM: list[TeamMember] = [
    TeamMember(
        id="member_a",
        name="Member A",
        role_title="AI & Research Lead",
        focus_areas=[
            "AI research workflows",
            "Literature & source analysis",
            "Hypothesis generation",
            "Experiment evaluation",
        ],
    ),
    TeamMember(
        id="member_b",
        name="Member B",
        role_title="Systems & Engineering Lead",
        focus_areas=[
            "Backend & persistence",
            "APIs & provider integrations",
            "Frontend & visualization",
            "Testing & reliability",
        ],
    ),
]


class ProjectCreate(BaseModel):
    title: str = Field(min_length=2, max_length=140)
    description: str = Field(default="", max_length=2000)
    objectives: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)
    hypotheses: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    status: ProjectStatus = "active"


class ProjectUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=140)
    description: str | None = Field(default=None, max_length=2000)
    objectives: list[str] | None = None
    questions: list[str] | None = None
    hypotheses: list[str] | None = None
    tags: list[str] | None = None
    status: ProjectStatus | None = None


class ResearchProject(BaseModel):
    id: str
    title: str
    description: str
    objectives: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)
    hypotheses: list[str] = Field(default_factory=list)
    status: ProjectStatus = "active"
    tags: list[str] = Field(default_factory=list)
    members: list[TeamMember] = Field(default_factory=lambda: list(DEFAULT_TEAM))
    created_at: str
    updated_at: str
    counts: dict[str, int] = Field(default_factory=dict)


class ResearchSource(BaseModel):
    id: str
    project_id: str
    title: str
    url: str
    provider: str
    source_type: SourceKind = "secondary"
    authors: list[str] = Field(default_factory=list)
    published_at: str | None = None
    venue: str | None = None
    doi: str | None = None
    excerpt: str = ""
    relevance_score: float = 0.0
    reliability_score: float = 0.5
    content_hash: str = ""
    collected_at: str


class SourceIngestRequest(BaseModel):
    url: str = Field(min_length=8, max_length=1000)
    title: str | None = None
    source_type: SourceKind | None = None


class ResearchClaim(BaseModel):
    id: str
    project_id: str
    session_id: str | None = None
    claim_text: str
    label: ClaimLabel = "unverified"
    evidence_strength: float = 0.0
    supporting_source_ids: list[str] = Field(default_factory=list)
    contradicting_source_ids: list[str] = Field(default_factory=list)
    explanation: str = ""
    created_at: str


class StageLog(BaseModel):
    stage: str
    status: Literal["completed", "skipped", "failed"]
    summary: str
    duration_ms: int = 0
    details: dict[str, Any] = Field(default_factory=dict)


class ResearchRunRequest(BaseModel):
    question: str = Field(min_length=4, max_length=1000)
    providers: list[str] = Field(
        default_factory=lambda: ["arxiv", "openalex", "crossref", "semantic_scholar", "github", "web"]
    )
    max_sources_per_provider: int = Field(default=3, ge=1, le=8)
    author: MemberRole = "member_a"


class ResearchSession(BaseModel):
    id: str
    project_id: str
    question: str
    status: SessionStatus
    author: MemberRole = "member_a"
    plan: dict[str, Any] = Field(default_factory=dict)
    stages: list[StageLog] = Field(default_factory=list)
    source_ids: list[str] = Field(default_factory=list)
    claim_ids: list[str] = Field(default_factory=list)
    contradictions: list[dict[str, Any]] = Field(default_factory=list)
    knowledge_gaps: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)
    synthesis: str = ""
    review_notes: list[str] = Field(default_factory=list)
    provider_errors: list[dict[str, str]] = Field(default_factory=list)
    created_at: str
    updated_at: str


class ComparisonCreate(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    category: str = Field(default="models", max_length=60)
    subjects: list[str] = Field(min_length=2, max_length=8)
    criteria: list[str] = Field(default_factory=list)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    notes: str = ""
    auto_generate: bool = False


class ResearchComparison(BaseModel):
    id: str
    project_id: str
    title: str
    category: str
    subjects: list[str]
    criteria: list[str]
    rows: list[dict[str, Any]]
    notes: str = ""
    created_at: str


class ExperimentCreate(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    objective: str = ""
    hypothesis: str = ""
    methodology: str = ""
    variables: dict[str, Any] = Field(default_factory=dict)
    hardware_config: dict[str, Any] = Field(default_factory=dict)
    software_config: dict[str, Any] = Field(default_factory=dict)
    dataset: str = ""
    model_config_data: dict[str, Any] = Field(default_factory=dict)
    expected_outcome: str = ""
    actual_outcome: str = ""
    metrics: dict[str, float] = Field(default_factory=dict)
    observations: str = ""
    conclusions: str = ""
    author: MemberRole = "member_a"


class ExperimentImportRequest(BaseModel):
    format: Literal["json", "csv", "log"]
    content: str = Field(min_length=2, max_length=200_000)


class ResearchExperiment(BaseModel):
    id: str
    project_id: str
    title: str
    objective: str
    hypothesis: str
    methodology: str
    variables: dict[str, Any] = Field(default_factory=dict)
    hardware_config: dict[str, Any] = Field(default_factory=dict)
    software_config: dict[str, Any] = Field(default_factory=dict)
    dataset: str = ""
    model_config_data: dict[str, Any] = Field(default_factory=dict)
    expected_outcome: str = ""
    actual_outcome: str = ""
    metrics: dict[str, float] = Field(default_factory=dict)
    observations: str = ""
    conclusions: str = ""
    author: MemberRole = "member_a"
    created_at: str
    updated_at: str


class NotebookEntryCreate(BaseModel):
    section: str = Field(default="General", max_length=80)
    title: str = Field(min_length=2, max_length=160)
    content_markdown: str = ""
    linked_source_ids: list[str] = Field(default_factory=list)
    linked_hypothesis: str = ""
    author: MemberRole = "member_a"


class NotebookEntry(BaseModel):
    id: str
    project_id: str
    section: str
    title: str
    content_markdown: str
    linked_source_ids: list[str] = Field(default_factory=list)
    linked_hypothesis: str = ""
    author: MemberRole = "member_a"
    revision: int = 1
    created_at: str
    updated_at: str


class ReportGenerateRequest(BaseModel):
    report_type: ReportType = "technical_research"
    title: str | None = None
    session_id: str | None = None
    author: MemberRole = "member_a"


class ResearchReport(BaseModel):
    id: str
    project_id: str
    report_type: ReportType
    title: str
    sections: dict[str, str]
    references: list[dict[str, Any]] = Field(default_factory=list)
    markdown_content: str
    author: MemberRole = "member_a"
    created_at: str


class TaskCreate(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    description: str = ""
    assignee: MemberRole = "member_a"
    status: TaskStatus = "todo"


class TaskUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    assignee: MemberRole | None = None
    status: TaskStatus | None = None


class ResearchTask(BaseModel):
    id: str
    project_id: str
    title: str
    description: str
    assignee: MemberRole
    status: TaskStatus
    created_at: str
    updated_at: str


class CommentCreate(BaseModel):
    target_type: Literal["project", "session", "claim", "experiment", "report", "note"] = "project"
    target_id: str
    author: MemberRole = "member_a"
    body: str = Field(min_length=1, max_length=2000)


class ResearchComment(BaseModel):
    id: str
    project_id: str
    target_type: str
    target_id: str
    author: MemberRole
    body: str
    created_at: str


class ActivityEvent(BaseModel):
    id: str
    project_id: str
    actor: MemberRole
    action: str
    summary: str
    created_at: str


class LabProviderStatus(BaseModel):
    id: str
    name: str
    kind: Literal["academic", "code", "web", "llm"]
    configured: bool
    status: Literal["active", "offline", "unconfigured"]
    note: str
