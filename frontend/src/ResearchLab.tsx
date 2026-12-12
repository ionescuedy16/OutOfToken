import { useEffect, useState } from "react";
import { request, send } from "./api";
import "./researchLab.css";

type MemberRole = "member_a" | "member_b";
type LabSection =
  | "overview"
  | "projects"
  | "agent"
  | "sources"
  | "comparisons"
  | "experiments"
  | "notebook"
  | "reports"
  | "team"
  | "settings";

interface ResearchProject {
  id: string;
  title: string;
  description: string;
  objectives: string[];
  questions: string[];
  hypotheses: string[];
  status: string;
  tags: string[];
  created_at: string;
  updated_at: string;
  counts: Record<string, number>;
}

interface ResearchSource {
  id: string;
  title: string;
  url: string;
  provider: string;
  source_type: "primary" | "secondary";
  authors: string[];
  published_at: string | null;
  venue: string | null;
  doi: string | null;
  excerpt: string;
  relevance_score: number;
  reliability_score: number;
  collected_at: string;
}

interface ResearchClaim {
  id: string;
  claim_text: string;
  label: string;
  evidence_strength: number;
  supporting_source_ids: string[];
  contradicting_source_ids: string[];
  explanation: string;
}

interface ResearchSession {
  id: string;
  question: string;
  status: string;
  author: MemberRole;
  plan: { main_topic?: string; subtopics?: string[]; search_queries?: string[]; mode?: string };
  stages: { stage: string; status: string; summary: string; duration_ms: number }[];
  source_ids: string[];
  claim_ids: string[];
  contradictions: { claim_text: string }[];
  knowledge_gaps: string[];
  next_steps: string[];
  synthesis: string;
  review_notes: string[];
  provider_errors: { provider: string; error: string }[];
  created_at: string;
}

interface ResearchComparison {
  id: string;
  title: string;
  category: string;
  subjects: string[];
  criteria: string[];
  rows: Record<string, string>[];
  notes: string;
  created_at: string;
}

interface ResearchExperiment {
  id: string;
  title: string;
  objective: string;
  hypothesis: string;
  methodology: string;
  dataset: string;
  metrics: Record<string, number>;
  observations: string;
  conclusions: string;
  author: MemberRole;
  created_at: string;
}

interface NotebookEntry {
  id: string;
  section: string;
  title: string;
  content_markdown: string;
  linked_hypothesis: string;
  author: MemberRole;
  revision: number;
  updated_at: string;
}

interface ResearchReport {
  id: string;
  report_type: string;
  title: string;
  sections: Record<string, string>;
  markdown_content: string;
  author: MemberRole;
  created_at: string;
}

interface ResearchTask {
  id: string;
  title: string;
  description: string;
  assignee: MemberRole;
  status: "todo" | "in_progress" | "review" | "done";
}

interface ResearchComment {
  id: string;
  target_type: string;
  target_id: string;
  author: MemberRole;
  body: string;
  created_at: string;
}

interface ActivityEvent {
  id: string;
  actor: MemberRole;
  action: string;
  summary: string;
  created_at: string;
}

interface LabStatus {
  team: { id: MemberRole; name: string; role_title: string; focus_areas: string[] }[];
  providers: { id: string; name: string; kind: string; configured: boolean; status: string; note: string }[];
  llm_endpoint: string | null;
  llm_model: string | null;
}

const NAV_ITEMS: [LabSection, string][] = [
  ["overview", "Overview"],
  ["projects", "Research Projects"],
  ["agent", "Research Agent"],
  ["sources", "Source Library"],
  ["comparisons", "Comparisons"],
  ["experiments", "Experiment Lab"],
  ["notebook", "Notebook"],
  ["reports", "Reports"],
  ["team", "Team Workspace"],
  ["settings", "Settings"],
];

const PROVIDERS = ["arxiv", "openalex", "crossref", "semantic_scholar", "github", "web"] as const;

export function ResearchLab() {
  const [section, setSection] = useState<LabSection>("overview");
  const [actor, setActor] = useState<MemberRole>("member_a");
  const [status, setStatus] = useState<LabStatus | null>(null);
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [sources, setSources] = useState<ResearchSource[]>([]);
  const [sessions, setSessions] = useState<ResearchSession[]>([]);
  const [claims, setClaims] = useState<ResearchClaim[]>([]);
  const [comparisons, setComparisons] = useState<ResearchComparison[]>([]);
  const [experiments, setExperiments] = useState<ResearchExperiment[]>([]);
  const [notes, setNotes] = useState<NotebookEntry[]>([]);
  const [reports, setReports] = useState<ResearchReport[]>([]);
  const [tasks, setTasks] = useState<ResearchTask[]>([]);
  const [comments, setComments] = useState<ResearchComment[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Forms
  const [projTitle, setProjTitle] = useState("");
  const [projDesc, setProjDesc] = useState("");
  const [projObjectives, setProjObjectives] = useState("");
  const [projQuestions, setProjQuestions] = useState("");
  const [projHypotheses, setProjHypotheses] = useState("");

  const [question, setQuestion] = useState("");
  const [pickedProviders, setPickedProviders] = useState<string[]>(["arxiv", "openalex", "crossref", "github"]);
  const [ingestUrl, setIngestUrl] = useState("");

  const [cmpTitle, setCmpTitle] = useState("");
  const [cmpCategory, setCmpCategory] = useState("models");
  const [cmpSubjects, setCmpSubjects] = useState("");
  const [cmpNotes, setCmpNotes] = useState("");

  const [expTitle, setExpTitle] = useState("");
  const [expObjective, setExpObjective] = useState("");
  const [expHypothesis, setExpHypothesis] = useState("");
  const [expDataset, setExpDataset] = useState("");
  const [importExpId, setImportExpId] = useState("");
  const [importFmt, setImportFmt] = useState<"json" | "csv" | "log">("json");
  const [importText, setImportText] = useState("");

  const [noteSection, setNoteSection] = useState("Findings");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");

  const [reportType, setReportType] = useState("technical_research");
  const [activeReport, setActiveReport] = useState<ResearchReport | null>(null);

  const [taskTitle, setTaskTitle] = useState("");
  const [taskAssignee, setTaskAssignee] = useState<MemberRole>("member_b");
  const [commentBody, setCommentBody] = useState("");

  const activeProject = projects.find((p) => p.id === activeId) ?? null;

  async function refreshBase() {
    try {
      const [st, projs] = await Promise.all([
        request<LabStatus>("/api/lab/status"),
        request<ResearchProject[]>("/api/lab/projects"),
      ]);
      setStatus(st);
      setProjects(projs);
      if (!activeId && projs.length) setActiveId(projs[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load Research Lab");
    }
  }

  async function refreshProjectData(pid: string) {
    if (!pid) return;
    try {
      const [src, ses, clm, cmp, exp, nts, reps, tsk, cmt, act] = await Promise.all([
        request<ResearchSource[]>(`/api/lab/projects/${pid}/sources`),
        request<ResearchSession[]>(`/api/lab/projects/${pid}/sessions`),
        request<ResearchClaim[]>(`/api/lab/projects/${pid}/claims`),
        request<ResearchComparison[]>(`/api/lab/projects/${pid}/comparisons`),
        request<ResearchExperiment[]>(`/api/lab/projects/${pid}/experiments`),
        request<NotebookEntry[]>(`/api/lab/projects/${pid}/notes`),
        request<ResearchReport[]>(`/api/lab/projects/${pid}/reports`),
        request<ResearchTask[]>(`/api/lab/projects/${pid}/tasks`),
        request<ResearchComment[]>(`/api/lab/projects/${pid}/comments`),
        request<ActivityEvent[]>(`/api/lab/projects/${pid}/activity`),
      ]);
      setSources(src);
      setSessions(ses);
      setClaims(clm);
      setComparisons(cmp);
      setExperiments(exp);
      setNotes(nts);
      setReports(reps);
      setTasks(tsk);
      setComments(cmt);
      setActivity(act);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load project data");
    }
  }

  useEffect(() => {
    void refreshBase();
  }, []);

  useEffect(() => {
    if (activeId) void refreshProjectData(activeId);
  }, [activeId]);

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    if (!projTitle.trim()) return;
    setBusy(true);
    setError("");
    try {
      const created = await send<ResearchProject>("/api/lab/projects", {
        title: projTitle.trim(),
        description: projDesc.trim(),
        objectives: projObjectives.split("\n").map((s) => s.trim()).filter(Boolean),
        questions: projQuestions.split("\n").map((s) => s.trim()).filter(Boolean),
        hypotheses: projHypotheses.split("\n").map((s) => s.trim()).filter(Boolean),
      });
      setProjTitle("");
      setProjDesc("");
      setProjObjectives("");
      setProjQuestions("");
      setProjHypotheses("");
      await refreshBase();
      setActiveId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create project");
    } finally {
      setBusy(false);
    }
  }

  async function runAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !question.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send<ResearchSession>(`/api/lab/projects/${activeId}/research`, {
        question: question.trim(),
        providers: pickedProviders,
        max_sources_per_provider: 3,
        author: actor,
      });
      setQuestion("");
      await Promise.all([refreshBase(), refreshProjectData(activeId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Research run failed");
    } finally {
      setBusy(false);
    }
  }

  async function ingestSource(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !ingestUrl.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send<ResearchSource>(`/api/lab/projects/${activeId}/sources/ingest`, { url: ingestUrl.trim() });
      setIngestUrl("");
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "URL ingestion failed");
    } finally {
      setBusy(false);
    }
  }

  async function createComparison(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !cmpTitle.trim()) return;
    const subjects = cmpSubjects.split(",").map((s) => s.trim()).filter(Boolean);
    if (subjects.length < 2) {
      setError("Enter at least 2 comma-separated subjects to compare.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await send<ResearchComparison>(`/api/lab/projects/${activeId}/comparisons`, {
        title: cmpTitle.trim(),
        category: cmpCategory,
        subjects,
        criteria: ["Architecture / Design", "Published Benchmarks", "Measured Results", "Resource Requirements", "Limitations"],
        rows: [
          { criterion: "Published Benchmarks", note: "Record cited benchmark values only." },
          { criterion: "Measured Results", note: "Link to Experiment Lab runs." },
        ],
        notes: cmpNotes.trim(),
      });
      setCmpTitle("");
      setCmpSubjects("");
      setCmpNotes("");
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create comparison");
    } finally {
      setBusy(false);
    }
  }

  async function createExperiment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !expTitle.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send<ResearchExperiment>(`/api/lab/projects/${activeId}/experiments`, {
        title: expTitle.trim(),
        objective: expObjective.trim(),
        hypothesis: expHypothesis.trim(),
        dataset: expDataset.trim(),
        author: actor,
      });
      setExpTitle("");
      setExpObjective("");
      setExpHypothesis("");
      setExpDataset("");
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create experiment");
    } finally {
      setBusy(false);
    }
  }

  async function importResults(e: React.FormEvent) {
    e.preventDefault();
    if (!importExpId || !importText.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send<ResearchExperiment>(`/api/lab/experiments/${importExpId}/import`, {
        format: importFmt,
        content: importText,
      });
      setImportText("");
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Metric import failed");
    } finally {
      setBusy(false);
    }
  }

  async function createNote(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !noteTitle.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send<NotebookEntry>(`/api/lab/projects/${activeId}/notes`, {
        section: noteSection.trim() || "General",
        title: noteTitle.trim(),
        content_markdown: noteBody,
        author: actor,
      });
      setNoteTitle("");
      setNoteBody("");
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save note");
    } finally {
      setBusy(false);
    }
  }

  async function generateReport() {
    if (!activeId) return;
    setBusy(true);
    setError("");
    try {
      const rep = await send<ResearchReport>(`/api/lab/projects/${activeId}/reports`, {
        report_type: reportType,
        author: actor,
      });
      setActiveReport(rep);
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Report generation failed");
    } finally {
      setBusy(false);
    }
  }

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !taskTitle.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send<ResearchTask>(`/api/lab/projects/${activeId}/tasks`, {
        title: taskTitle.trim(),
        assignee: taskAssignee,
      });
      setTaskTitle("");
      await refreshProjectData(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create task");
    } finally {
      setBusy(false);
    }
  }

  async function cycleTask(task: ResearchTask) {
    const order: ResearchTask["status"][] = ["todo", "in_progress", "review", "done"];
    const next = order[(order.indexOf(task.status) + 1) % order.length];
    await send<ResearchTask>(`/api/lab/tasks/${task.id}`, { status: next }, "PUT");
    await refreshProjectData(activeId);
  }

  async function addComment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !commentBody.trim()) return;
    await send<ResearchComment>(`/api/lab/projects/${activeId}/comments`, {
      target_type: "project",
      target_id: activeId,
      author: actor,
      body: commentBody.trim(),
    });
    setCommentBody("");
    await refreshProjectData(activeId);
  }

  const latestSession = sessions[0] ?? null;

  return (
    <div className="rl-shell">
      <aside className="rl-sidebar">
        <div className="rl-sidebar-head">
          <strong>Research Lab</strong>
          <small>Scientific Workstation</small>
        </div>

        <label>
          Active Project
          <select value={activeId} onChange={(e) => setActiveId(e.target.value)}>
            {!projects.length && <option value="">No projects yet</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>

        <nav className="rl-nav" aria-label="Research Lab sections">
          {NAV_ITEMS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? "page" : undefined}
              onClick={() => setSection(id)}
            >
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div style={{ marginTop: "auto", borderTop: "1px solid var(--rl-border)", paddingTop: 10 }}>
          <label>
            Acting as
            <select value={actor} onChange={(e) => setActor(e.target.value as MemberRole)}>
              <option value="member_a">Member A · AI & Research</option>
              <option value="member_b">Member B · Systems & Eng</option>
            </select>
          </label>
        </div>
      </aside>

      <section className="rl-main">
        <div className="rl-header">
          <div>
            <h1>{NAV_ITEMS.find(([id]) => id === section)?.[1]}</h1>
            <p>{activeProject ? `${activeProject.title} · ${activeProject.status}` : "Create or select a research project to begin."}</p>
          </div>
          {activeProject && (
            <div className="rl-row">
              <span className="rl-badge">{sources.length} sources</span>
              <span className="rl-badge">{claims.length} claims</span>
              <span className="rl-badge">{experiments.length} experiments</span>
            </div>
          )}
        </div>

        {error && <div role="alert" className="rl-error">{error}</div>}

        {!activeProject && section !== "projects" && section !== "settings" && (
          <div className="rl-panel">
            <h2>No active research project</h2>
            <p className="rl-muted">Create a research project first to store sources, agent runs, experiments, notes, and reports.</p>
            <div>
              <button type="button" className="rl-btn rl-btn-primary" onClick={() => setSection("projects")}>
                Create Research Project
              </button>
            </div>
          </div>
        )}

        {section === "overview" && activeProject && (
          <>
            <div className="rl-grid-4">
              <div className="rl-stat"><span>Sources Collected</span><strong>{sources.length}</strong></div>
              <div className="rl-stat"><span>Verified Claims</span><strong>{claims.filter((c) => c.label === "verified").length}</strong></div>
              <div className="rl-stat"><span>Experiments</span><strong>{experiments.length}</strong></div>
              <div className="rl-stat"><span>Reports</span><strong>{reports.length}</strong></div>
            </div>
            <div className="rl-grid-2">
              <div className="rl-panel">
                <h2>Project Context</h2>
                <p className="rl-muted">{activeProject.description || "No description recorded."}</p>
                <h3>Research Questions</h3>
                {activeProject.questions.length ? (
                  <ul>{activeProject.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                ) : <p className="rl-muted">No research questions added yet.</p>}
                <h3>Hypotheses</h3>
                {activeProject.hypotheses.length ? (
                  <ul>{activeProject.hypotheses.map((h, i) => <li key={i}>{h}</li>)}</ul>
                ) : <p className="rl-muted">No hypotheses recorded yet.</p>}
              </div>
              <div className="rl-panel">
                <h2>Recent Activity</h2>
                {activity.length ? (
                  <table className="rl-table">
                    <tbody>
                      {activity.slice(0, 8).map((a) => (
                        <tr key={a.id}>
                          <td><span className="rl-badge">{a.actor}</span></td>
                          <td>{a.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="rl-muted">No activity recorded yet.</p>}
              </div>
            </div>
          </>
        )}

        {section === "projects" && (
          <div className="rl-grid-2">
            <form className="rl-panel" onSubmit={createProject}>
              <h2>New Research Project</h2>
              <label>Title<input required value={projTitle} onChange={(e) => setProjTitle(e.target.value)} placeholder="e.g. Speculative Decoding on 4B Quantized Models" /></label>
              <label>Description<textarea rows={2} value={projDesc} onChange={(e) => setProjDesc(e.target.value)} /></label>
              <label>Objectives (one per line)<textarea rows={2} value={projObjectives} onChange={(e) => setProjObjectives(e.target.value)} /></label>
              <label>Research Questions (one per line)<textarea rows={2} value={projQuestions} onChange={(e) => setProjQuestions(e.target.value)} /></label>
              <label>Hypotheses (one per line)<textarea rows={2} value={projHypotheses} onChange={(e) => setProjHypotheses(e.target.value)} /></label>
              <div><button type="submit" className="rl-btn rl-btn-primary" disabled={busy}>Create Project</button></div>
            </form>
            <div className="rl-panel">
              <h2>Existing Projects ({projects.length})</h2>
              {projects.length ? (
                <table className="rl-table">
                  <thead><tr><th>Project</th><th>Status</th><th>Counts</th><th /></tr></thead>
                  <tbody>
                    {projects.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.title}</strong><div className="rl-muted">{p.description}</div></td>
                        <td><span className="rl-badge">{p.status}</span></td>
                        <td className="rl-muted">{p.counts.sources ?? 0} src · {p.counts.experiments ?? 0} exp</td>
                        <td><button type="button" className="rl-btn" onClick={() => { setActiveId(p.id); setSection("overview"); }}>Open</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="rl-muted">No research projects created yet.</p>}
            </div>
          </div>
        )}

        {section === "agent" && activeProject && (
          <>
            <form className="rl-panel" onSubmit={runAgent}>
              <h2>Run Multi-Stage Research Agent</h2>
              <label>
                Technical Research Question
                <textarea rows={2} required value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. How does Multi-Token Prediction (MTP) compare to Medusa speculative decoding for GGUF inference latency?" />
              </label>
              <div className="rl-row">
                {PROVIDERS.map((pid) => (
                  <label key={pid} style={{ flexDirection: "row", alignItems: "center", gap: 6, width: "auto" }}>
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={pickedProviders.includes(pid)}
                      onChange={(e) =>
                        setPickedProviders((cur) => (e.target.checked ? [...cur, pid] : cur.filter((x) => x !== pid)))
                      }
                    />
                    {pid}
                  </label>
                ))}
              </div>
              <div>
                <button type="submit" className="rl-btn rl-btn-primary" disabled={busy || !pickedProviders.length}>
                  {busy ? "Running pipeline..." : "Run Research Pipeline"}
                </button>
              </div>
            </form>

            {latestSession ? (
              <div className="rl-panel">
                <div className="rl-row" style={{ justifyContent: "space-between" }}>
                  <h2>Latest Session: {latestSession.question}</h2>
                  <span className={`rl-badge ${latestSession.status}`}>{latestSession.status}</span>
                </div>
                <p>{latestSession.synthesis}</p>
                <h3>Observable Pipeline Stages</h3>
                <table className="rl-table">
                  <thead><tr><th>Stage</th><th>Status</th><th>Summary</th><th>Time</th></tr></thead>
                  <tbody>
                    {latestSession.stages.map((st, i) => (
                      <tr key={i}>
                        <td><strong>{st.stage}</strong></td>
                        <td><span className={`rl-badge ${st.status}`}>{st.status}</span></td>
                        <td>{st.summary}</td>
                        <td className="rl-muted">{st.duration_ms} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {latestSession.provider_errors.length > 0 && (
                  <div className="rl-error">
                    Provider notices: {latestSession.provider_errors.map((e) => `${e.provider}: ${e.error}`).join(" | ")}
                  </div>
                )}
                <h3>Extracted & Verified Claims ({claims.length})</h3>
                {claims.length ? (
                  <table className="rl-table">
                    <thead><tr><th>Label</th><th>Strength</th><th>Claim</th><th>Sources</th></tr></thead>
                    <tbody>
                      {claims.map((c) => (
                        <tr key={c.id}>
                          <td><span className={`rl-badge ${c.label}`}>{c.label}</span></td>
                          <td>{Math.round(c.evidence_strength * 100)}%</td>
                          <td>{c.claim_text}<div className="rl-muted">{c.explanation}</div></td>
                          <td className="rl-muted">{c.supporting_source_ids.length} supporting</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="rl-muted">No claims extracted yet.</p>}
              </div>
            ) : (
              <div className="rl-panel"><p className="rl-muted">No research sessions run yet. Submit a technical question above to start.</p></div>
            )}
          </>
        )}

        {section === "sources" && activeProject && (
          <>
            <form className="rl-panel" onSubmit={ingestSource}>
              <h2>Ingest Public URL (SSRF-Protected)</h2>
              <div className="rl-row">
                <input style={{ flex: 1 }} value={ingestUrl} onChange={(e) => setIngestUrl(e.target.value)} placeholder="https://arxiv.org/abs/..." required />
                <button type="submit" className="rl-btn rl-btn-primary" disabled={busy}>Ingest URL</button>
              </div>
            </form>
            <div className="rl-panel">
              <h2>Source Library ({sources.length})</h2>
              {sources.length ? (
                <table className="rl-table">
                  <thead><tr><th>Title & Excerpt</th><th>Provider</th><th>Type</th><th>Published</th><th>Reliability</th></tr></thead>
                  <tbody>
                    {sources.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <a href={s.url} target="_blank" rel="noreferrer" style={{ color: "var(--rl-accent)" }}>{s.title}</a>
                          <div className="rl-muted">{s.excerpt.slice(0, 200)}</div>
                        </td>
                        <td>{s.provider}</td>
                        <td><span className={`rl-badge ${s.source_type}`}>{s.source_type}</span></td>
                        <td className="rl-muted">{s.published_at ?? "n.d."}</td>
                        <td>{Math.round(s.reliability_score * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="rl-muted">No sources collected yet. Run the Research Agent or ingest a URL above.</p>}
            </div>
          </>
        )}

        {section === "comparisons" && activeProject && (
          <div className="rl-grid-2">
            <form className="rl-panel" onSubmit={createComparison}>
              <h2>New Technical Comparison</h2>
              <label>Title<input required value={cmpTitle} onChange={(e) => setCmpTitle(e.target.value)} placeholder="e.g. Qwen3.5-4B vs Llama-3.2-3B" /></label>
              <label>Category
                <select value={cmpCategory} onChange={(e) => setCmpCategory(e.target.value)}>
                  <option value="models">AI Models</option>
                  <option value="architectures">Architectures</option>
                  <option value="frameworks">Frameworks</option>
                  <option value="hardware">Hardware</option>
                  <option value="datasets">Datasets</option>
                </select>
              </label>
              <label>Subjects (comma-separated)<input required value={cmpSubjects} onChange={(e) => setCmpSubjects(e.target.value)} placeholder="Qwen3.5-4B, Llama-3.2-3B" /></label>
              <label>Notes<textarea rows={2} value={cmpNotes} onChange={(e) => setCmpNotes(e.target.value)} /></label>
              <div><button type="submit" className="rl-btn rl-btn-primary" disabled={busy}>Save Comparison</button></div>
            </form>
            <div className="rl-panel">
              <h2>Saved Comparisons ({comparisons.length})</h2>
              {comparisons.length ? comparisons.map((c) => (
                <div key={c.id} className="rl-stat">
                  <strong>{c.title}</strong>
                  <p className="rl-muted">{c.category} · {c.subjects.join(" vs ")}</p>
                  {c.notes && <p className="rl-muted">{c.notes}</p>}
                </div>
              )) : <p className="rl-muted">No comparisons created yet.</p>}
            </div>
          </div>
        )}

        {section === "experiments" && activeProject && (
          <>
            <div className="rl-grid-2">
              <form className="rl-panel" onSubmit={createExperiment}>
                <h2>Log Experiment</h2>
                <label>Title<input required value={expTitle} onChange={(e) => setExpTitle(e.target.value)} placeholder="e.g. Q4_K_M Latency Benchmark" /></label>
                <label>Objective<input value={expObjective} onChange={(e) => setExpObjective(e.target.value)} /></label>
                <label>Hypothesis<input value={expHypothesis} onChange={(e) => setExpHypothesis(e.target.value)} /></label>
                <label>Dataset<input value={expDataset} onChange={(e) => setExpDataset(e.target.value)} /></label>
                <div><button type="submit" className="rl-btn rl-btn-primary" disabled={busy}>Create Experiment</button></div>
              </form>
              <form className="rl-panel" onSubmit={importResults}>
                <h2>Import Measured Metrics (JSON / CSV / Log)</h2>
                <label>Experiment
                  <select value={importExpId} onChange={(e) => setImportExpId(e.target.value)} required>
                    <option value="">Select experiment</option>
                    {experiments.map((ex) => <option key={ex.id} value={ex.id}>{ex.title}</option>)}
                  </select>
                </label>
                <label>Format
                  <select value={importFmt} onChange={(e) => setImportFmt(e.target.value as "json" | "csv" | "log")}>
                    <option value="json">JSON object</option>
                    <option value="csv">CSV table</option>
                    <option value="log">Key=Value log</option>
                  </select>
                </label>
                <label>Payload<textarea rows={3} required value={importText} onChange={(e) => setImportText(e.target.value)} placeholder='{"tokens_per_second": 48.2, "peak_vram_gb": 3.4}' /></label>
                <div><button type="submit" className="rl-btn rl-btn-primary" disabled={busy || !importExpId}>Import Metrics</button></div>
              </form>
            </div>
            <div className="rl-panel">
              <h2>Experiments ({experiments.length})</h2>
              {experiments.length ? (
                <table className="rl-table">
                  <thead><tr><th>Experiment</th><th>Dataset</th><th>Measured Metrics</th><th>Author</th></tr></thead>
                  <tbody>
                    {experiments.map((ex) => (
                      <tr key={ex.id}>
                        <td><strong>{ex.title}</strong><div className="rl-muted">{ex.hypothesis}</div></td>
                        <td>{ex.dataset || "N/A"}</td>
                        <td>
                          {Object.keys(ex.metrics).length ? (
                            <div className="rl-row">
                              {Object.entries(ex.metrics).map(([k, v]) => (
                                <span key={k} className="rl-badge">{k}: {v}</span>
                              ))}
                            </div>
                          ) : <span className="rl-muted">No metrics imported</span>}
                        </td>
                        <td><span className="rl-badge">{ex.author}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="rl-muted">No experiments logged yet.</p>}
            </div>
          </>
        )}

        {section === "notebook" && activeProject && (
          <div className="rl-grid-2">
            <form className="rl-panel" onSubmit={createNote}>
              <h2>Add Notebook Entry</h2>
              <label>Section<input value={noteSection} onChange={(e) => setNoteSection(e.target.value)} /></label>
              <label>Title<input required value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} /></label>
              <label>Markdown Notes<textarea rows={5} value={noteBody} onChange={(e) => setNoteBody(e.target.value)} /></label>
              <div><button type="submit" className="rl-btn rl-btn-primary" disabled={busy}>Save Note</button></div>
            </form>
            <div className="rl-panel">
              <h2>Project Notes ({notes.length})</h2>
              {notes.length ? notes.map((n) => (
                <div key={n.id} className="rl-stat">
                  <div className="rl-row" style={{ justifyContent: "space-between" }}>
                    <strong>{n.title}</strong>
                    <span className="rl-badge">{n.section} · rev {n.revision} · {n.author}</span>
                  </div>
                  <p className="rl-muted" style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{n.content_markdown}</p>
                </div>
              )) : <p className="rl-muted">No notebook entries yet.</p>}
            </div>
          </div>
        )}

        {section === "reports" && activeProject && (
          <>
            <div className="rl-panel">
              <h2>Generate Evidence-Backed Report</h2>
              <div className="rl-row">
                <select style={{ maxWidth: 280 }} value={reportType} onChange={(e) => setReportType(e.target.value)}>
                  <option value="literature_review">Literature Review</option>
                  <option value="technical_research">Technical Research</option>
                  <option value="comparative_analysis">Comparative Analysis</option>
                  <option value="feasibility_study">Feasibility Study</option>
                  <option value="architecture_evaluation">Architecture Evaluation</option>
                  <option value="experimental_report">Experimental Report</option>
                  <option value="research_proposal">Research Proposal</option>
                  <option value="final_research_summary">Final Research Summary</option>
                </select>
                <button type="button" className="rl-btn rl-btn-primary" disabled={busy} onClick={() => void generateReport()}>
                  Generate 12-Section Report
                </button>
              </div>
            </div>
            <div className="rl-panel">
              <h2>Generated Reports ({reports.length})</h2>
              {reports.length ? (
                <table className="rl-table">
                  <thead><tr><th>Title</th><th>Type</th><th>Author</th><th>Actions</th></tr></thead>
                  <tbody>
                    {reports.map((r) => (
                      <tr key={r.id}>
                        <td><strong>{r.title}</strong></td>
                        <td><span className="rl-badge">{r.report_type}</span></td>
                        <td><span className="rl-badge">{r.author}</span></td>
                        <td className="rl-row">
                          <button type="button" className="rl-btn" onClick={() => setActiveReport(r)}>Preview</button>
                          <a className="rl-btn" href={`/api/lab/reports/${r.id}/export.md`} download style={{ textDecoration: "none" }}>Export .md</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="rl-muted">No reports generated yet.</p>}
              {activeReport && (
                <div>
                  <h3>Preview: {activeReport.title}</h3>
                  <pre className="rl-pre">{activeReport.markdown_content}</pre>
                </div>
              )}
            </div>
          </>
        )}

        {section === "team" && activeProject && (
          <div className="rl-grid-2">
            <div className="rl-panel">
              <h2>Task Assignments ({tasks.length})</h2>
              <form className="rl-row" onSubmit={createTask}>
                <input style={{ flex: 1 }} required value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="New research or engineering task..." />
                <select style={{ width: 150 }} value={taskAssignee} onChange={(e) => setTaskAssignee(e.target.value as MemberRole)}>
                  <option value="member_a">Member A</option>
                  <option value="member_b">Member B</option>
                </select>
                <button type="submit" className="rl-btn rl-btn-primary">Assign</button>
              </form>
              {tasks.length ? (
                <table className="rl-table">
                  <tbody>
                    {tasks.map((t) => (
                      <tr key={t.id}>
                        <td>{t.title}</td>
                        <td><span className="rl-badge">{t.assignee}</span></td>
                        <td><button type="button" className="rl-btn" onClick={() => void cycleTask(t)}>{t.status}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="rl-muted">No tasks assigned yet.</p>}
            </div>
            <div className="rl-panel">
              <h2>Team Discussion ({comments.length})</h2>
              <form className="rl-row" onSubmit={addComment}>
                <input style={{ flex: 1 }} required value={commentBody} onChange={(e) => setCommentBody(e.target.value)} placeholder="Add review comment or finding note..." />
                <button type="submit" className="rl-btn rl-btn-primary">Post</button>
              </form>
              {comments.length ? comments.map((c) => (
                <div key={c.id} className="rl-stat">
                  <span className="rl-badge">{c.author}</span>
                  <p style={{ margin: "6px 0 0", fontSize: 13 }}>{c.body}</p>
                </div>
              )) : <p className="rl-muted">No comments yet.</p>}
            </div>
          </div>
        )}

        {section === "settings" && (
          <div className="rl-panel">
            <h2>Provider & Environment Status</h2>
            {status ? (
              <table className="rl-table">
                <thead><tr><th>Provider</th><th>Kind</th><th>Status</th><th>Details</th></tr></thead>
                <tbody>
                  {status.providers.map((p) => (
                    <tr key={p.id}>
                      <td><strong>{p.name}</strong></td>
                      <td>{p.kind}</td>
                      <td><span className={`rl-badge ${p.status}`}>{p.status}</span></td>
                      <td className="rl-muted">{p.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="rl-muted">Loading provider status...</p>}
          </div>
        )}
      </section>
    </div>
  );
}
