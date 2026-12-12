import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Circle,
  LoaderCircle,
  ShieldCheck,
  RotateCcw,
  FileCheck2,
  ShieldAlert,
  Workflow,
} from 'lucide-react';
import type { Workspace } from '../types';
import { HybridPipelinePanel } from './HybridPipelinePanel';
import {
  defaultCanvasForWorkspace,
  IDEA_RESULTS,
  isGateEnforced,
  replayIdeaGateRun,
  reviewIdeaWithGate,
  useIdeaRuns,
  useMonitoredWorkspaces,
  validateWorkspaceCanvas,
  type CanvasValidationResult,
  type IdeaGateFacts,
  type IdeaGateResult,
  type IdeaRun,
} from '../services/ideaMonitor';

const STEPS: Record<IdeaRun['events'][number]['step'], string> = {
  received: 'Primită',
  evaluating: 'Evaluare în curs',
  fallback: 'Evaluator de rezervă',
  evaluated: 'Evaluare terminată',
  gate_running: 'CanvasGate rulează',
  gate_done: 'CanvasGate a dat verdictul',
  gate_failed: 'CanvasGate a eșuat',
  gate_blocked: 'Oprită de CanvasGate (Enforcement)',
  replayed: 'Replay offline verificat',
  routing: 'Routare în curs',
  routed: 'Routată în BundleForge',
  failed: 'Procesarea a eșuat',
};

const ACTIVE_STEPS = new Set([
  'received',
  'evaluating',
  'fallback',
  'evaluated',
  'gate_running',
  'routing',
]);

const FACT_FIELDS = [
  ['in_scope', 'În scopul workspace-ului'],
  ['has_impact', 'Impact concret'],
  ['feasible', 'Fezabilitate confirmată'],
  ['duplicate_confirmed', 'Duplicat confirmat'],
] as const;

const dateTime = new Intl.DateTimeFormat('ro-RO', {
  dateStyle: 'short',
  timeStyle: 'medium',
});

function currentStep(run: IdeaRun, now: number) {
  const last = run.events[run.events.length - 1];
  const active = ACTIVE_STEPS.has(last.step);
  if (active && now - last.at > 100_000) {
    return { label: 'Progres întrerupt', active: false, last };
  }
  if (run.enforced && !run.applied && run.gate?.verdict === 'needs_input') {
    return { label: 'Blocată · Cere verificare fapte', active: false, last };
  }
  if (last.step === 'routed' && run.gate?.verdict === 'needs_input') {
    return { label: 'CanvasGate cere verificare', active: false, last };
  }
  if (
    last.step === 'routed' &&
    run.events.some(({ step }) => step === 'gate_failed') &&
    !run.gate
  ) {
    return { label: 'CanvasGate a eșuat', active: false, last };
  }
  return { label: STEPS[last.step], active, last };
}

function GateReviewForm({
  run,
  onGateVerdict,
}: {
  run: IdeaRun;
  onGateVerdict: (run: IdeaRun, result: IdeaGateResult) => void;
}) {
  const [facts, setFacts] = useState<IdeaGateFacts>(run.facts ?? {});
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await reviewIdeaWithGate(run.id, facts, run.canvasFile);
      if (result) onGateVerdict(run, result);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <details
      open={run.gate?.verdict === 'needs_input'}
      className="rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-4"
    >
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#141414]">
        <ShieldCheck className="h-4 w-4 text-[#141414]" />
        Verifică faptele pentru CanvasGate ({run.canvasFile})
      </summary>
      <p className="mt-2 text-xs leading-relaxed text-[#62625E]">
        Completează faptele confirmate și rulează din nou graful determinist.{' '}
        {run.enforced && !run.applied
          ? 'Cu Enforcement activ, BundleForge va aplica automat mutarea în bundle sau respingerea imediat ce CanvasGate emite un verdict final.'
          : 'CanvasGate păstrează câmpurile necompletate ca necunoscute.'}
      </p>
      <form className="mt-3.5 space-y-3.5" onSubmit={handleSubmit}>
        <div className="grid gap-3 sm:grid-cols-2">
          {FACT_FIELDS.map(([key, label]) => (
            <label key={key} className="text-xs font-medium text-[#4A4A46]">
              {label}
              <select
                value={facts[key] === undefined ? '' : String(facts[key])}
                onChange={(event) => {
                  const value = event.target.value;
                  setFacts((previous) => ({
                    ...previous,
                    [key]: value === '' ? undefined : value === 'true',
                  }));
                }}
                className="mt-1 block w-full rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-sm text-[#141414] focus:border-[#141414] focus:outline-none"
              >
                <option value="">Neverificat</option>
                <option value="true">Da</option>
                <option value="false">Nu</option>
              </select>
            </label>
          ))}
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-xl bg-[#141414] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
        >
          {submitting && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
          {run.enforced && !run.applied
            ? 'Rulează CanvasGate & Aplică Verdictul'
            : 'Rulează CanvasGate'}
        </button>
      </form>
    </details>
  );
}

function RunDetail({
  run,
  workspaces,
  now,
  onGateVerdict,
}: {
  run: IdeaRun;
  workspaces: Workspace[];
  now: number;
  onGateVerdict: (run: IdeaRun, result: IdeaGateResult) => void;
}) {
  const [replaying, setReplaying] = useState(false);
  const status = currentStep(run, now);
  const workspace = workspaces.find(({ id }) => id === run.workspaceId);
  const idea = workspace?.ideas.find(({ id }) => id === run.ideaId);
  const bundle = workspace?.bundles.find(({ id }) => id === idea?.bundleId);
  const recordedRoute = [...run.events].reverse().find(({ step }) => step === 'routed');
  const route =
    bundle?.title ??
    (idea?.status === 'rejected'
      ? 'Respinsă'
      : idea?.status === 'pending'
        ? run.enforced && !run.applied
          ? 'Inbox privat (în așteptare CanvasGate)'
          : 'Inbox privat'
        : recordedRoute?.detail);
  const provider = run.evaluation?.provider;
  const model =
    provider === 'lmstudio'
      ? 'Gemma (LM Studio)'
      : provider === 'simulator'
        ? 'Evaluator de rezervă'
        : provider === 'openai'
          ? 'OpenAI'
          : provider === 'gemini'
            ? 'Gemini'
            : 'Evaluator de idei';
  const gateState = run.gate
    ? IDEA_RESULTS[run.gate.verdict]
    : status.last.step === 'gate_running' && status.active
      ? 'În curs'
      : run.events.some(({ step }) => step === 'gate_failed')
        ? 'Eșuat'
        : 'În așteptare';

  const handleReplay = async () => {
    if (!run.gate?.runId || replaying) return;
    setReplaying(true);
    try {
      await replayIdeaGateRun(run.id, run.gate.runId);
    } finally {
      setReplaying(false);
    }
  };

  return (
    <article className="min-w-0 space-y-5 rounded-2xl border border-[#E7E6E0] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAEAE4] pb-4">
        <div className="min-w-0">
          <p className="text-xs text-[#7A7973]">
            {run.workspaceName} · <code>{run.canvasFile}</code>
            {run.gate?.policyHash ? ` · hash ${run.gate.policyHash}` : ''} ·{' '}
            {dateTime.format(run.createdAt)}
          </p>
          <h2 className="mt-1 text-[17px] font-semibold tracking-[-0.02em] text-[#141414]">
            {run.idea}
          </h2>
        </div>
        <span
          role="status"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
            status.active
              ? 'border-[#141414] bg-[#141414] text-white'
              : run.gate?.verdict === 'needs_input'
                ? 'border-[#F5DFB0] bg-[#FEF7E6] text-[#92400E]'
                : run.gate?.verdict === 'rejected' || run.gate?.verdict === 'duplicate'
                  ? 'border-[#F5C7C7] bg-[#FEF0F0] text-[#991B1B]'
                  : 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]'
          }`}
        >
          {status.active ? (
            <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          ) : run.gate?.verdict === 'needs_input' ? (
            <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          {status.label}
        </span>
      </div>

      {run.enforced && !run.applied && run.gate?.verdict === 'needs_input' && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#F5DFB0] bg-[#FEF7E6] px-4 py-3 text-xs text-[#92400E]">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong>Enforcement activ:</strong> CanvasGate a blocat modificarea automată a
            bundle-urilor până când confirmi faptele mai jos (regulă:{' '}
            <code>{run.gate.gate}</code>).
          </span>
        </div>
      )}

      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#EAEAE4] bg-[#F6F5EF] p-3.5">
          <dt className="text-[11.5px] font-medium text-[#7A7973]">{model}</dt>
          <dd className="mt-1 text-sm font-semibold text-[#141414]">
            {run.evaluation ? IDEA_RESULTS[run.evaluation.action] : 'În așteptare'}
          </dd>
        </div>
        <div className="rounded-xl border border-[#EAEAE4] bg-[#F6F5EF] p-3.5">
          <dt className="text-[11.5px] font-medium text-[#7A7973]">CanvasGate</dt>
          <dd className="mt-1 text-sm font-semibold text-[#141414]">{gateState}</dd>
          {run.gate && (
            <dd className="mt-1 break-all font-mono text-[11px] text-[#62625E]">
              {run.gate.gate}
            </dd>
          )}
        </div>
        <div className="rounded-xl border border-[#EAEAE4] bg-[#F6F5EF] p-3.5">
          <dt className="text-[11.5px] font-medium text-[#7A7973]">Locație în BundleForge</dt>
          <dd className="mt-1 break-words text-sm font-semibold text-[#141414]">
            {route ?? 'În procesare'}
          </dd>
        </div>
      </dl>

      {/* Persisted Run Snapshot & Offline Replay Controls */}
      {run.gate?.runId && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] px-4 py-3">
          <div className="min-w-0 text-xs text-[#62625E]">
            <span className="font-medium text-[#141414]">Snapshot salvat:</span>{' '}
            <code className="rounded bg-white px-1.5 py-0.5 text-[11px] text-[#141414]">
              {run.gate.runId}
            </code>
            <span className="ml-2 text-[#8A8983]">
              (CanvasGate executat local · {run.gate.modelCalls ?? 0} apeluri LLM)
            </span>
          </div>
          <button
            type="button"
            disabled={replaying}
            onClick={handleReplay}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDED7] bg-white px-3 py-1.5 text-xs font-semibold text-[#141414] transition hover:border-[#141414] disabled:opacity-60"
          >
            {replaying ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            Replay offline
          </button>
        </div>
      )}

      {run.lastReplay && (
        <div className="flex items-center gap-2 rounded-xl border border-[#C7E6D1] bg-[#EDF7F0] px-4 py-2.5 text-xs font-medium text-[#166534]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            Replay determinist {run.lastReplay.matchedOriginal ? 'identic cu rularea inițială' : 'diferit'} ·{' '}
            <code>{run.lastReplay.verdict}</code> ({run.lastReplay.gate}) ·{' '}
            {run.lastReplay.modelCalls} apeluri model · replay{' '}
            <code>{run.lastReplay.replayRunId.slice(-8)}</code>
          </span>
        </div>
      )}

      {run.evaluation?.reason && (
        <p className="rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] px-4 py-3 text-xs leading-relaxed text-[#52524E]">
          <strong className="text-[#141414]">{model}:</strong> {run.evaluation.reason}
        </p>
      )}

      {!status.active && run.evaluation && (
        <GateReviewForm
          key={`${status.last.at}:${run.gate?.runId ?? ''}`}
          run={run}
          onGateVerdict={onGateVerdict}
        />
      )}

      <section>
        <h3 className="text-sm font-semibold text-[#141414]">Cronologie</h3>
        <ol className="mt-3 space-y-3">
          {run.events.map((event, index) => (
            <li
              key={index}
              className="flex items-start gap-3 border-l border-[#DFDED7] pl-3.5"
            >
              {index === run.events.length - 1 && status.active ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#141414]"
                />
              ) : (
                <Circle
                  aria-hidden="true"
                  className="mt-1 h-2.5 w-2.5 shrink-0 fill-[#141414] text-[#141414]"
                />
              )}
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[#141414]">{STEPS[event.step]}</p>
                <p className="break-words text-xs text-[#62625E]">{event.detail}</p>
                <time
                  dateTime={new Date(event.at).toISOString()}
                  className="mt-0.5 block font-mono text-[11px] text-[#8A8983]"
                >
                  {dateTime.format(event.at)}
                </time>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}

export function MonitorTab({
  workspaces,
  activeWorkspace,
  searchQuery = '',
  onGateVerdict,
}: {
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  searchQuery?: string;
  onGateVerdict: (run: IdeaRun, result: IdeaGateResult) => void;
}) {
  const runs = useIdeaRuns();
  const locations = useMonitoredWorkspaces(workspaces);
  const [monitorMode, setMonitorMode] = useState<'runs' | 'hybrid'>('runs');
  const [selectedId, setSelectedId] = useState('');
  const [now, setNow] = useState(Date.now);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<CanvasValidationResult | null>(null);
  const [validationError, setValidationError] = useState('');

  const activeCanvas = defaultCanvasForWorkspace(activeWorkspace);
  const enforced = isGateEnforced(activeWorkspace);

  const q = searchQuery.trim().toLowerCase();
  const visibleRuns = q
    ? runs.filter(
        (r) =>
          r.idea.toLowerCase().includes(q) ||
          r.workspaceName.toLowerCase().includes(q) ||
          r.canvasFile.toLowerCase().includes(q)
      )
    : runs;

  const selected = visibleRuns.find((run) => run.id === selectedId) ?? visibleRuns[0];

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setValidation(null);
    setValidationError('');
  }, [activeCanvas]);

  const handleValidateActive = async () => {
    setValidating(true);
    setValidationError('');
    try {
      const res = await validateWorkspaceCanvas(activeCanvas);
      setValidation(res);
    } catch (err) {
      setValidation(null);
      setValidationError(err instanceof Error ? err.message : 'Validarea a eșuat.');
    } finally {
      setValidating(false);
    }
  };

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-[-0.02em] text-[#141414]">
            <Activity aria-hidden="true" className="h-5 w-5 text-[#141414]" />
            Monitor idei &amp; CanvasGate
          </h1>
          <p className="mt-1 text-[13.5px] text-[#62625E]">
            Workspace activ: <strong>{activeWorkspace.name}</strong> · workflow{' '}
            <code className="rounded bg-[#F4F3EE] px-1.5 py-0.5 text-xs text-[#141414]">
              {activeCanvas}
            </code>{' '}
            · {enforced ? 'Enforcement activ' : 'Mod observare'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-1">
            <button
              type="button"
              onClick={() => setMonitorMode('runs')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                monitorMode === 'runs'
                  ? 'bg-white text-[#141414] shadow-xs'
                  : 'text-[#62625E] hover:text-[#141414]'
              }`}
            >
              Idea Runs ({runs.length})
            </button>
            <button
              type="button"
              onClick={() => setMonitorMode('hybrid')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                monitorMode === 'hybrid'
                  ? 'bg-[#141414] text-white'
                  : 'text-[#62625E] hover:text-[#141414]'
              }`}
            >
              <Workflow className="h-3.5 w-3.5" />
              Hybrid Pipeline
            </button>
          </div>

          <button
            type="button"
            disabled={validating}
            onClick={handleValidateActive}
            className="inline-flex items-center gap-2 rounded-xl border border-[#DFDED7] bg-white px-3.5 py-2 text-xs font-semibold text-[#141414] transition hover:border-[#141414] disabled:opacity-60"
          >
            {validating ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileCheck2 className="h-3.5 w-3.5" />
            )}
            Validate workflow (dry-run)
          </button>
        </div>
      </header>

      {validation && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[#C7E6D1] bg-[#EDF7F0] px-4 py-2.5 text-xs font-medium text-[#166534]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            <strong>{validation.canvas}</strong> este valid (DAG verificat) ·{' '}
            {validation.nodeCount} noduri · {validation.gateCount} gate-uri ·{' '}
            {validation.outputCount} verdicte · hash <code>{validation.policyHash}</code>
          </span>
        </div>
      )}

      {validationError && (
        <p
          role="alert"
          className="rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] px-4 py-2.5 text-xs font-medium text-[#991B1B]"
        >
          {validationError}
        </p>
      )}

      {monitorMode === 'hybrid' ? (
        <HybridPipelinePanel key={activeWorkspace.id} workspace={activeWorkspace} />
      ) : !selected ? (
        <div className="rounded-2xl border border-dashed border-[#DFDED7] bg-[#FAFAF7] p-8 text-center text-sm text-[#7A7973]">
          Trimite o idee din Idea Studio sau User Portal (butonul <strong>+ Submit idea</strong>) ca
          să vezi aici cronologia live, snapshot-ul salvat și butonul de Replay offline.
        </div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
          <ul aria-label="Idei monitorizate" className="space-y-2.5">
            {visibleRuns.map((run) => {
              const isSelected = selected.id === run.id;
              return (
                <li key={run.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedId(run.id)}
                    className={`w-full rounded-2xl border p-4 text-left transition ${
                      isSelected
                        ? 'border-[#171717] bg-[#171717] text-white'
                        : 'border-[#E7E6E0] bg-white text-[#141414] hover:border-[#CBCAC0]'
                    }`}
                  >
                    <span className="block truncate text-[13.5px] font-semibold">{run.idea}</span>
                    <span
                      className={`mt-1 block text-xs ${
                        isSelected ? 'text-zinc-400' : 'text-[#7A7973]'
                      }`}
                    >
                      {run.workspaceName} · {currentStep(run, now).label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <RunDetail
            key={selected.id}
            run={selected}
            workspaces={locations}
            now={now}
            onGateVerdict={onGateVerdict}
          />
        </div>
      )}
    </section>
  );
}
