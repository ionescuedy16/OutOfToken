import { useState } from 'react';
import { Cpu, ExternalLink, Loader2 } from 'lucide-react';
import type { CanvasGateReview, FitVerdict, SavedCanvasGateReview, Workspace } from '../types';

interface BlueprintTabProps {
  workspace: Workspace;
  selectedBundleId: string | null;
  onSaveReview: (candidateId: string, review: SavedCanvasGateReview) => void;
}

const VERDICTS: Record<FitVerdict, string> = {
  fits: 'Fits',
  adapt: 'Needs adaptation',
  outside: 'Outside scope',
  unclear: 'Unclear',
};

const VERDICT_BADGES: Record<FitVerdict, string> = {
  fits: 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]',
  adapt: 'border-[#F5DFB0] bg-[#FEF7E6] text-[#92400E]',
  outside: 'border-[#F5C7C7] bg-[#FEF0F0] text-[#991B1B]',
  unclear: 'border-[#E2E1DA] bg-[#F6F5EF] text-[#52524E]',
};

const EVIDENCE_LABELS = {
  requirement: 'Relevant requirements',
  placement: 'Where it fits',
  reuse: 'What already exists',
} as const;

const EVIDENCE_KINDS = ['requirement', 'placement', 'reuse'] as const;

const fieldClass =
  'mt-1.5 block w-full min-w-0 rounded-xl border border-[#DFDED7] bg-white px-3.5 py-2.5 text-sm text-[#141414] focus:border-[#141414] focus:outline-none';

function ReviewReport({ review }: { review: CanvasGateReview }) {
  return (
    <article className="space-y-5 rounded-2xl border border-[#E7E6E0] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAEAE4] pb-4">
        <div className="min-w-0 flex-1">
          <span
            className={`inline-block rounded-lg border px-2.5 py-0.5 text-xs font-semibold ${VERDICT_BADGES[review.verdict]}`}
          >
            {VERDICTS[review.verdict]}
          </span>
          <p className="mt-2.5 text-[14px] leading-relaxed text-[#141414]">{review.summary}</p>
        </div>
        <span className="rounded-lg bg-[#F6F5EF] px-2.5 py-1 font-mono text-[11px] text-[#62625E]">
          rev {review.revision.slice(0, 7)}
        </span>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {EVIDENCE_KINDS.map((kind) => {
          const items = review.evidence.filter((item) => item.kind === kind);
          if (!items.length) return null;
          return (
            <section
              key={kind}
              className="rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] p-4"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#62625E]">
                {EVIDENCE_LABELS[kind]}
              </h3>
              <ul className="mt-2.5 space-y-2.5 text-[13px] text-[#141414]">
                {items.map((item, index) => (
                  <li key={item.url + index} className="leading-snug">
                    <p>{item.why}</p>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 break-all font-mono text-[11.5px] text-[#141414] underline decoration-[#B5B4AC] underline-offset-2 hover:decoration-[#141414]"
                    >
                      {item.path}:{item.line}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {review.questions.length > 0 && (
        <section className="rounded-xl border border-[#EAEAE4] bg-[#F6F5EF] p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#62625E]">
            Open questions
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-[13px] text-[#141414]">
            {review.questions.map((question) => (
              <li key={question}>{question}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

export function BlueprintTab({ workspace, selectedBundleId, onSaveReview }: BlueprintTabProps) {
  const [selectedId, setSelectedId] = useState(
    selectedBundleId ? 'bundle-' + selectedBundleId : ''
  );
  const [filter, setFilter] = useState('all');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const candidates = [
    ...workspace.bundles.map((bundle) => ({
      id: 'bundle-' + bundle.id,
      kind: 'Bundle',
      title: bundle.title,
      summary: bundle.summary,
    })),
    ...workspace.ideas.map((idea) => ({
      id: 'idea-' + idea.id,
      kind: 'Idea',
      title: idea.text.slice(0, 96),
      summary: idea.text,
    })),
  ].map(({ id, kind, title, summary }) => {
    const input = JSON.stringify({ title, summary });
    const saved = workspace.canvasGateReviews?.[id];
    return {
      id,
      kind,
      title,
      summary,
      input,
      review: saved?.input === input ? saved.result : undefined,
    };
  });

  const visible = candidates.filter(
    (candidate) => filter === 'all' || filter === (candidate.review?.verdict ?? 'unreviewed')
  );
  const candidate = visible.find((item) => item.id === selectedId) ?? visible[0];

  const requestReview = async () => {
    if (!candidate || running) return;
    setError('');
    setRunning(true);
    try {
      const response = await fetch('/api/ai/canvasgate-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: candidate.input,
      });
      const { result, error: detail } = (await response.json()) as {
        result?: CanvasGateReview;
        error?: string;
      };
      if (!response.ok || !result) {
        throw new Error(detail || 'CanvasGate review failed. Try again.');
      }
      onSaveReview(candidate.id, { input: candidate.input, result });
      setSelectedId(candidate.id);
      if (filter !== 'all' && filter !== result.verdict) setFilter('all');
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'CanvasGate review failed.'
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <header>
        <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-[-0.02em] text-[#141414]">
          <Cpu aria-hidden="true" className="h-5 w-5 text-[#141414]" />
          CanvasGate Fit Review
        </h1>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#62625E]">
          Codex compares the selected idea or bundle against CanvasGate Studio requirements and
          existing repository files with line-level citations.
        </p>
      </header>

      {candidates.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#DFDED7] bg-[#FAFAF7] p-8 text-center text-sm text-[#7A7973]">
          Submit an idea in Idea Studio first to analyze how it fits the repository.
        </div>
      ) : (
        <>
          <div className="space-y-4 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-medium text-[#4A4A46]">
                Filter by fit
                <select
                  value={filter}
                  disabled={running}
                  className={fieldClass}
                  onChange={(event) => {
                    setFilter(event.target.value);
                    setError('');
                  }}
                >
                  <option value="all">All candidates</option>
                  <option value="unreviewed">Unreviewed</option>
                  {Object.entries(VERDICTS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-xs font-medium text-[#4A4A46] sm:col-span-2">
                Idea or bundle
                <select
                  value={candidate?.id ?? ''}
                  disabled={running || !candidate}
                  className={fieldClass}
                  onChange={(event) => {
                    setSelectedId(event.target.value);
                    setError('');
                  }}
                >
                  {!candidate && <option value="">No candidates in this filter</option>}
                  {visible.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.kind} · {item.title}
                      {item.review ? ' · ' + VERDICTS[item.review.verdict] : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {candidate && (
              <>
                <p className="rounded-xl border border-[#EAEAE4] bg-white px-4 py-3 text-[13.5px] leading-relaxed text-[#52524E]">
                  {candidate.summary}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={running}
                    onClick={requestReview}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#141414] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
                  >
                    {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {candidate.review ? 'Run review again' : 'Review with Codex'}
                  </button>
                  <span role="status" className="text-xs font-medium text-[#62625E]">
                    {running ? 'Reviewing against CanvasGate repository…' : ''}
                  </span>
                </div>
                {error && (
                  <p
                    role="alert"
                    className="rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] px-3.5 py-2 text-xs font-medium text-[#991B1B]"
                  >
                    {error}
                  </p>
                )}
              </>
            )}
          </div>

          {candidate?.review && <ReviewReport review={candidate.review} />}
        </>
      )}
    </section>
  );
}
