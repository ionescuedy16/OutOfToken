import { useState } from 'react';
import {
  Play,
  ShieldCheck,
  LoaderCircle,
  CheckCircle2,
  XCircle,
  FileOutput,
  Scissors,
  Cpu,
  Lock,
} from 'lucide-react';
import type { Workspace } from '../types';
import {
  runHybridCanvasPipeline,
  type HybridPipelineResult,
} from '../services/ideaMonitor';

interface HybridPipelinePanelProps {
  workspace: Workspace;
}

export function HybridPipelinePanel({ workspace }: HybridPipelinePanelProps) {
  const defaultIdea =
    workspace.bundles[0]?.title ||
    workspace.ideas[0]?.text ||
    'Add an iOS lock screen widget showing daily verse and streak with 1-tap check-in';

  const [idea, setIdea] = useState(defaultIdea);
  const [inScope, setInScope] = useState(true);
  const [feasible, setFeasible] = useState(true);
  const [backend, setBackend] = useState<'mock' | 'lmstudio'>('mock');
  const [commit, setCommit] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<HybridPipelineResult | null>(null);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idea.trim() || running) return;
    setRunning(true);
    setError('');
    try {
      const res = await runHybridCanvasPipeline({
        idea: idea.trim(),
        workspace: workspace.name,
        techStack: workspace.techStack,
        inScope,
        feasible,
        backend,
        commit,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hybrid CanvasGate run failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Control Card */}
      <form
        onSubmit={handleRun}
        className="space-y-4 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
              BundleForge Hybrid Pipeline.canvas (v3)
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[#62625E]">
              Execută graful complet:{' '}
              <code>FILE</code> → <code>GATE: YAML_EQ</code> →{' '}
              <code>SLICE: SECTION</code> (izolare context) → <code>JOIN: ALL</code> →{' '}
              <code>AGENT</code> (contract JSON Schema) → <code>GATE: JSON_KEYS</code> →{' '}
              <code>WRITE: OVERWRITE:outputs/approved_brief.json</code>.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-[#141414]">
            <Lock className="h-3 w-3" />
            write_dirs: [&quot;outputs&quot;]
          </span>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
            Proposal (secțiunea <code># Internal Notes</code> privată este tăiată automat de{' '}
            <code>SLICE: SECTION:Proposal</code>)
          </label>
          <textarea
            rows={2}
            value={idea}
            disabled={running}
            onChange={(e) => setIdea(e.target.value)}
            className="w-full rounded-xl border border-[#DFDED7] bg-white px-3.5 py-2.5 text-sm text-[#141414] focus:border-[#141414] focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#E7E6E0] bg-white px-3 py-2.5 text-xs font-medium text-[#141414]">
            <input
              type="checkbox"
              checked={inScope}
              disabled={running}
              onChange={(e) => setInScope(e.target.checked)}
              className="h-4 w-4 accent-[#141414]"
            />
            <span>
              <code>in_scope: true</code>
            </span>
          </label>

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#E7E6E0] bg-white px-3 py-2.5 text-xs font-medium text-[#141414]">
            <input
              type="checkbox"
              checked={feasible}
              disabled={running}
              onChange={(e) => setFeasible(e.target.checked)}
              className="h-4 w-4 accent-[#141414]"
            />
            <span>
              <code>feasible: true</code>
            </span>
          </label>

          <label className="rounded-xl border border-[#E7E6E0] bg-white px-3 py-1.5 text-[11px] font-medium text-[#62625E]">
            Agent Backend
            <select
              value={backend}
              disabled={running}
              onChange={(e) => setBackend(e.target.value as 'mock' | 'lmstudio')}
              className="mt-0.5 block w-full bg-transparent text-xs font-semibold text-[#141414] focus:outline-none"
            >
              <option value="mock">Mock (Simulation · 0 tokens)</option>
              <option value="lmstudio">Live Gemma 4 (LM Studio)</option>
            </select>
          </label>

          <label className="rounded-xl border border-[#E7E6E0] bg-white px-3 py-1.5 text-[11px] font-medium text-[#62625E]">
            Write Mode
            <select
              value={commit ? 'commit' : 'preview'}
              disabled={running}
              onChange={(e) => setCommit(e.target.value === 'commit')}
              className="mt-0.5 block w-full bg-transparent text-xs font-semibold text-[#141414] focus:outline-none"
            >
              <option value="preview">Simulation / Preview (no disk write)</option>
              <option value="commit">Commit (write outputs/approved_brief.json)</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11.5px] text-[#7A7973]">
            Debifează <code>in_scope</code> sau <code>feasible</code> ca să testezi blocarea
            deterministă <strong>înainte</strong> de orice apel la model.
          </p>
          <button
            type="submit"
            disabled={!idea.trim() || running}
            className="inline-flex items-center gap-2 rounded-xl bg-[#141414] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
          >
            {running ? (
              <>
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                Running Hybrid DAG…
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                {commit ? 'Run & Commit Write' : 'Run Simulation'}
              </>
            )}
          </button>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] px-3.5 py-2 text-xs font-medium text-[#991B1B]"
          >
            {error}
          </p>
        )}
      </form>

      {/* Execution Trace Result */}
      {result && (
        <div className="space-y-4">
          {/* Top Metrics Row */}
          <dl className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4">
              <dt className="text-[11.5px] font-medium text-[#7A7973]">Output &amp; Outcome</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-[#141414]">
                {result.outputs.join(', ') || result.outcome}
              </dd>
            </div>
            <div
              className={`rounded-2xl border p-4 ${
                result.transactionState === 'COMMITTED'
                  ? 'border-[#171717] bg-[#171717] text-white'
                  : 'border-[#E7E6E0] bg-white text-[#141414]'
              }`}
            >
              <dt
                className={`text-[11.5px] font-medium ${
                  result.transactionState === 'COMMITTED' ? 'text-zinc-400' : 'text-[#7A7973]'
                }`}
              >
                Transaction State
              </dt>
              <dd className="mt-1 font-mono text-sm font-semibold">
                {result.transactionState}
              </dd>
            </div>
            <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4">
              <dt className="text-[11.5px] font-medium text-[#7A7973]">Agent Attempts</dt>
              <dd className="mt-1 text-sm font-semibold text-[#141414]">
                {result.agentAttempts} ({result.backend})
              </dd>
            </div>
            <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4">
              <dt className="text-[11.5px] font-medium text-[#7A7973]">Contracts</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5 text-xs font-medium">
                {result.inputContract?.specified ? (
                  <span className="rounded-md bg-[#EDF7F0] px-2 py-0.5 text-[#166534]">
                    in ✓
                  </span>
                ) : (
                  <span className="rounded-md bg-[#F4F3EE] px-2 py-0.5 text-[#7A7973]">
                    skipped
                  </span>
                )}
                {result.outputContract?.specified && (
                  <span className="rounded-md bg-[#EDF7F0] px-2 py-0.5 text-[#166534]">
                    json_schema ✓
                  </span>
                )}
              </dd>
            </div>
          </dl>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Generated Brief & Staged/Written Artifact */}
            <article className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-white p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[#141414]">
                  <FileOutput className="h-4 w-4" />
                  Structured Brief &amp; Controlled Write
                </h3>
                <span className="font-mono text-[11px] text-[#8A8983]">
                  run {result.runId.slice(-8)}
                </span>
              </div>

              {result.brief ? (
                <div className="space-y-2.5 rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[#141414]">{result.brief.title}</h4>
                    <span className="rounded-md bg-[#F4F3EE] px-2 py-0.5 font-mono text-[11px] font-medium text-[#141414]">
                      risk: {result.brief.risk}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#52524E]">{result.brief.impact}</p>
                  <ul className="list-disc space-y-1 pl-4 text-xs text-[#141414]">
                    {result.brief.stack_steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="rounded-xl border border-[#F5DFB0] bg-[#FEF7E6] p-4 text-xs text-[#92400E]">
                  Blocat de pre-gate (<code>blocked_by_gate</code>) — nodul{' '}
                  <code>architect_agent</code> nu a fost apelat (<code>0</code> apeluri model) și
                  niciun fișier nu a fost modificat.
                </div>
              )}

              {result.agentInputPreview && (
                <div className="rounded-xl border border-[#EAEAE4] bg-[#F6F5EF] p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#62625E]">
                    <Scissors className="h-3.5 w-3.5" />
                    Context izolat primit de AGENT (fără # Internal Notes)
                  </div>
                  <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] text-[#4A4A46]">
                    {result.agentInputPreview}
                  </pre>
                </div>
              )}

              {(result.writtenFiles.length > 0 || result.stagedFiles.length > 0) && (
                <div className="flex items-center gap-2 rounded-xl border border-[#C7E6D1] bg-[#EDF7F0] px-3.5 py-2.5 text-xs font-medium text-[#166534]">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>
                    {result.writtenFiles.length > 0
                      ? `Committed atomic write: ${result.writtenFiles.join(', ')}`
                      : `Preview staged (no disk write): ${result.stagedFiles.join(', ')}`}
                  </span>
                </div>
              )}
            </article>

            {/* 17-Node Execution Trace */}
            <article className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-white p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[#141414]">
                <Cpu className="h-4 w-4" />
                DAG Node Trace ({result.nodes.length} noduri)
              </h3>
              <ul className="max-h-[340px] space-y-1.5 overflow-y-auto pr-1">
                {result.nodes.map((node) => {
                  const executed = node.state === 'EXECUTED';
                  return (
                    <li
                      key={node.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        executed
                          ? 'border-[#EAEAE4] bg-[#FAFAF7] text-[#141414]'
                          : 'border-[#F0EFE9] bg-white text-[#8A8983] opacity-70'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {executed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-[#B5B4AC]" />
                        )}
                        <code className="truncate font-medium">{node.id}</code>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded bg-[#F4F3EE] px-1.5 py-0.5 font-mono text-[10px] text-[#52524E]">
                          {node.kind}
                        </span>
                        <span className="font-mono text-[10px]">{node.state}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </article>
          </div>
        </div>
      )}
    </div>
  );
}
