from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse

from backend.models.research_lab import (
    CommentCreate,
    ComparisonCreate,
    DEFAULT_TEAM,
    ExperimentCreate,
    ExperimentImportRequest,
    NotebookEntryCreate,
    ProjectCreate,
    ProjectUpdate,
    ReportGenerateRequest,
    ResearchRunRequest,
    SourceIngestRequest,
    TaskCreate,
    TaskUpdate,
)
from backend.providers.http import ProviderError
from backend.services.research_lab_engine import ResearchLabEngine, parse_experiment_metrics
from backend.services.research_lab_store import ResearchLabStore


def build_research_lab_router(store: ResearchLabStore, engine: ResearchLabEngine) -> APIRouter:
    router = APIRouter(prefix="/api/lab", tags=["research-lab"])

    @router.get("/status")
    def lab_status():
        return {
            "team": [m.model_dump() for m in DEFAULT_TEAM],
            "providers": [
                p.model_dump() for p in engine.registry.status_list(engine.llm.configured, engine.llm.model)
            ],
            "llm_endpoint": engine.llm.endpoint if engine.llm.configured else None,
            "llm_model": engine.llm.model or None,
        }

    # ---------------- Projects ----------------
    @router.get("/projects")
    def list_projects():
        return store.list_projects()

    @router.post("/projects", status_code=201)
    def create_project(payload: ProjectCreate):
        return store.create_project(payload)

    @router.get("/projects/{project_id}")
    def get_project(project_id: str):
        try:
            return store.get_project(project_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.put("/projects/{project_id}")
    def update_project(project_id: str, payload: ProjectUpdate):
        try:
            return store.update_project(project_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.delete("/projects/{project_id}", status_code=204)
    def delete_project(project_id: str):
        try:
            store.delete_project(project_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---------------- Research Agent Sessions ----------------
    @router.post("/projects/{project_id}/research", status_code=201)
    def run_research(project_id: str, req: ResearchRunRequest):
        try:
            return engine.run_research(project_id, req)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.get("/projects/{project_id}/sessions")
    def list_sessions(project_id: str):
        return store.list_sessions(project_id)

    @router.get("/projects/{project_id}/claims")
    def list_claims(project_id: str):
        return store.list_claims(project_id)

    # ---------------- Sources ----------------
    @router.get("/projects/{project_id}/sources")
    def list_sources(project_id: str):
        return store.list_sources(project_id)

    @router.post("/projects/{project_id}/sources/ingest", status_code=201)
    def ingest_source(project_id: str, req: SourceIngestRequest):
        try:
            store.get_project(project_id)
            src = engine.registry.ingest_url(project_id, req.url, req.title, req.source_type)
            return store.upsert_source(src)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except ProviderError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    # ---------------- Comparisons ----------------
    @router.get("/projects/{project_id}/comparisons")
    def list_comparisons(project_id: str):
        return store.list_comparisons(project_id)

    @router.post("/projects/{project_id}/comparisons", status_code=201)
    def create_comparison(project_id: str, payload: ComparisonCreate):
        try:
            store.get_project(project_id)
            return store.create_comparison(project_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---------------- Experiments ----------------
    @router.get("/projects/{project_id}/experiments")
    def list_experiments(project_id: str):
        return store.list_experiments(project_id)

    @router.post("/projects/{project_id}/experiments", status_code=201)
    def create_experiment(project_id: str, payload: ExperimentCreate):
        try:
            store.get_project(project_id)
            return store.create_experiment(project_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/experiments/{experiment_id}/import")
    def import_experiment_results(experiment_id: str, req: ExperimentImportRequest):
        try:
            metrics = parse_experiment_metrics(req.format, req.content)
            return store.update_experiment_metrics(experiment_id, metrics)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    # ---------------- Notebook ----------------
    @router.get("/projects/{project_id}/notes")
    def list_notes(project_id: str):
        return store.list_notes(project_id)

    @router.post("/projects/{project_id}/notes", status_code=201)
    def create_note(project_id: str, payload: NotebookEntryCreate):
        try:
            store.get_project(project_id)
            return store.create_note(project_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---------------- Reports ----------------
    @router.get("/projects/{project_id}/reports")
    def list_reports(project_id: str):
        return store.list_reports(project_id)

    @router.post("/projects/{project_id}/reports", status_code=201)
    def generate_report(project_id: str, req: ReportGenerateRequest):
        try:
            return engine.generate_report(project_id, req)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.get("/reports/{report_id}/export.md", response_class=PlainTextResponse)
    def export_report_markdown(report_id: str):
        try:
            report = store.get_report(report_id)
            return PlainTextResponse(
                report.markdown_content,
                headers={"Content-Disposition": f'attachment; filename="{report.id}.md"'},
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---------------- Team Collaboration ----------------
    @router.get("/projects/{project_id}/tasks")
    def list_tasks(project_id: str):
        return store.list_tasks(project_id)

    @router.post("/projects/{project_id}/tasks", status_code=201)
    def create_task(project_id: str, payload: TaskCreate):
        try:
            store.get_project(project_id)
            return store.create_task(project_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.put("/tasks/{task_id}")
    def update_task(task_id: str, payload: TaskUpdate):
        try:
            return store.update_task(task_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.get("/projects/{project_id}/comments")
    def list_comments(project_id: str):
        return store.list_comments(project_id)

    @router.post("/projects/{project_id}/comments", status_code=201)
    def create_comment(project_id: str, payload: CommentCreate):
        try:
            store.get_project(project_id)
            return store.create_comment(project_id, payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.get("/projects/{project_id}/activity")
    def list_activity(project_id: str):
        return store.list_activity(project_id)

    return router
