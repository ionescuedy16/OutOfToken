import { useState } from 'react';
import {
  ArrowBigUp,
  ArrowBigDown,
  Sparkles,
  Send,
  CheckCircle2,
  Loader2,
  Lightbulb,
  Lock,
  Globe,
  Wand2,
  GitMerge,
  Activity,
  ChevronRight,
} from 'lucide-react';
import type { FeatureBundle, Workspace } from '../types';
import { coachUserIdea, type IdeaCoachSuggestion } from '../services/aiEngine';
import { IDEA_RESULTS, type IdeaRun } from '../services/ideaMonitor';
import { VoiceInputButton } from './VoiceInputButton';

interface PublicBoardTabProps {
  workspace: Workspace;
  searchQuery: string;
  isSubmitting: boolean;
  analysisStage: string;
  latestRun: IdeaRun | null;
  onVote: (bundleId: string, direction: 1 | -1) => void;
  onSubmitUserIdea: (text: string, department: string) => Promise<void>;
  onOpenMonitor: () => void;
}

const STATUS_STYLES: Record<FeatureBundle['status'], string> = {
  Planned: 'border-[#D7DFEE] bg-[#F1F5FC] text-[#1E40AF]',
  'In Blueprint': 'border-[#E2DCED] bg-[#F6F3FB] text-[#5B21B6]',
  'Ready to Build': 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]',
};

const USER_SUGGESTIONS: Record<string, string[]> = {
  'ws-canvasgate': [
    'Add a visual diff viewer between two offline CanvasGate replay runs',
    'Export CanvasGate gate verdicts as a Markdown audit report for code review',
  ],
  'ws-bible-chat': [
    'Add a widget on iOS lock screen showing the daily verse and streak',
    'Let youth groups do weekly shared reading challenges together',
  ],
  'ws-beach-please': [
    'Give fans with RFID wristbands fast-lane access to merch drops',
    'Show live walking time to the Mainstage when a surprise guest is announced',
  ],
};

export function PublicBoardTab({
  workspace,
  searchQuery,
  isSubmitting,
  analysisStage,
  latestRun,
  onVote,
  onSubmitUserIdea,
  onOpenMonitor,
}: PublicBoardTabProps) {
  const [ideaText, setIdeaText] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState(false);
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'draft' | 'public'>('all');
  const [activeDepartment, setActiveDepartment] = useState<string>('all');
  const [submitDepartment, setSubmitDepartment] = useState<string>(
    () => workspace.departments?.[0] || 'Product & Tech'
  );
  const [isCoaching, setIsCoaching] = useState(false);
  const [coachResult, setCoachResult] = useState<IdeaCoachSuggestion | null>(null);
  const departments = workspace.departments?.length
    ? workspace.departments
    : ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar'];

  const handleCoachIdea = async () => {
    if (!ideaText.trim() || isCoaching) return;
    setIsCoaching(true);
    const result = await coachUserIdea(workspace, ideaText);
    setCoachResult(result);
    setIsCoaching(false);
  };

  const q = searchQuery.trim().toLowerCase();
  const visibleBundles = [...workspace.bundles]
    .filter((b) =>
      visibilityFilter === 'all'
        ? true
        : visibilityFilter === 'public'
          ? b.isPublic
          : !b.isPublic
    )
    .filter((b) =>
      activeDepartment === 'all' ? true : (b.department || departments[0]) === activeDepartment
    )
    .filter(
      (b) =>
        !q ||
        b.title.toLowerCase().includes(q) ||
        b.publicDescription.toLowerCase().includes(q) ||
        b.summary.toLowerCase().includes(q)
    )
    .sort((a, b) => b.upvotes - a.upvotes);

  const draftCount = workspace.bundles.filter((b) => !b.isPublic).length;
  const publicCount = workspace.bundles.filter((b) => b.isPublic).length;

  const suggestions = USER_SUGGESTIONS[workspace.id] || [
    'Add a dark mode toggle that syncs with my phone settings',
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaText.trim() || isSubmitting) return;
    const dept = activeDepartment !== 'all' ? activeDepartment : submitDepartment;
    await onSubmitUserIdea(ideaText.trim(), dept);
    setIdeaText('');
    setSubmittedNotice(true);
    setTimeout(() => setSubmittedNotice(false), 7000);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Internal User Submission Composer */}
      <section className="rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#141414] sm:text-[26px]">
            Internal Portal · {workspace.name}
          </h1>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DFDED7] bg-white px-3 py-1 text-xs font-medium text-[#52524E]">
            <Sparkles className="h-3.5 w-3.5 text-[#141414]" />
            Auto-bundle în Draft &amp; Votare Internă
          </span>
        </div>
        <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-[#62625E]">
          Trimite o idee nouă — se adaugă automat în bundle-urile existente din Draft/Public sau
          creează un Draft nou. Poți vota (Upvote / Downvote) atât bundle-urile din Draft, cât și
          pe cele Publice.
        </p>

        <form onSubmit={handleSubmit} className="mt-5">
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <select
              aria-label="Departament"
              value={activeDepartment !== 'all' ? activeDepartment : submitDepartment}
              disabled={isSubmitting}
              onChange={(e) => setSubmitDepartment(e.target.value)}
              className="rounded-xl border border-[#DFDED7] bg-white px-3 py-2.5 text-xs font-semibold text-[#141414] focus:border-[#141414] focus:outline-none sm:w-44"
            >
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <div className="relative flex-1">
              <Lightbulb className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A8983]" />
              <input
                type="text"
                value={ideaText}
                onChange={(e) => {
                  setIdeaText(e.target.value);
                  if (coachResult) setCoachResult(null);
                }}
                disabled={isSubmitting}
                placeholder={`Suggest a feature or add to an existing draft in ${workspace.name}...`}
                className="w-full rounded-xl border border-[#DFDED7] bg-white py-2.5 pl-10 pr-4 text-sm text-[#141414] placeholder-[#8A8983] transition focus:border-[#141414] focus:outline-none disabled:opacity-60"
              />
            </div>
            <VoiceInputButton
              disabled={isSubmitting}
              onTranscript={(t) => {
                setIdeaText(t);
                setCoachResult(null);
              }}
            />
            <button
              type="button"
              disabled={!ideaText.trim() || isSubmitting || isCoaching}
              onClick={handleCoachIdea}
              title="Sharpen your suggestion with AI Idea Coach before submitting"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DFDED7] bg-white px-4 py-2.5 text-xs font-semibold text-[#141414] transition hover:border-[#141414] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCoaching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              <span>AI Coach</span>
            </button>
            <button
              type="submit"
              disabled={!ideaText.trim() || isSubmitting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#141414] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#2A2A2A] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analiză…
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  Share Idea
                </>
              )}
            </button>
          </div>

          {coachResult && (
            <div className="mt-3.5 rounded-xl border border-[#141414]/20 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#141414]">
                  <Wand2 className="h-3.5 w-3.5" />
                  AI Idea Coach Suggestion
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIdeaText(coachResult.polishedIdea);
                    setCoachResult(null);
                  }}
                  className="rounded-lg bg-[#141414] px-3 py-1 text-xs font-medium text-white transition hover:bg-[#2A2A2A]"
                >
                  Use Polished Idea
                </button>
              </div>
              <p className="mt-2 text-sm text-[#141414]">&ldquo;{coachResult.polishedIdea}&rdquo;</p>
              <p className="mt-1.5 text-xs text-[#62625E]">
                <strong className="text-[#141414]">Follow-up:</strong> {coachResult.clarifyingQuestion}
              </p>
              <p className="mt-1 text-[11.5px] text-[#7A7973]">{coachResult.qualityTip}</p>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#7A7973]">Quick examples:</span>
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={isSubmitting}
                onClick={() => setIdeaText(s)}
                className="rounded-full border border-[#E2E1DA] bg-white px-3 py-1 text-xs text-[#52524E] transition hover:border-[#141414] hover:text-[#141414]"
              >
                {s}
              </button>
            ))}
          </div>
        </form>

        {/* Inline Mini Live Monitor right underneath Submit */}
        {(isSubmitting || latestRun || submittedNotice) && (
          <div
            role="status"
            className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              isSubmitting
                ? 'border-[#141414] bg-[#171717] text-white'
                : 'border-[#E2E1DA] bg-white text-[#141414]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-400" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#166534]" />
              )}
              <div className="min-w-0">
                <p className="truncate font-semibold">
                  {isSubmitting
                    ? analysisStage || 'Se procesează ideea…'
                    : latestRun
                      ? `Ultima idee: „${latestRun.idea}”`
                      : `Idee trimisă în ${workspace.name}`}
                </p>
                {!isSubmitting && latestRun && (
                  <p className="mt-0.5 text-[11.5px] text-[#62625E]">
                    {latestRun.evaluation
                      ? `${IDEA_RESULTS[latestRun.evaluation.action]}`
                      : 'Procesată'}
                    {latestRun.gate
                      ? ` · CanvasGate: ${IDEA_RESULTS[latestRun.gate.verdict]} (${latestRun.gate.gate})`
                      : ''}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenMonitor}
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                isSubmitting
                  ? 'bg-white/15 text-white hover:bg-white/25'
                  : 'bg-[#F6F5EF] text-[#141414] hover:bg-[#ECEBE4]'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Monitor Live
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Department Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveDepartment('all')}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
            activeDepartment === 'all'
              ? 'bg-[#141414] text-white'
              : 'border border-[#E2E1DA] bg-white text-[#52524E] hover:border-[#141414]'
          }`}
        >
          Toate departamentele
        </button>
        {departments.map((dept) => (
          <button
            key={dept}
            type="button"
            onClick={() => {
              setActiveDepartment(dept);
              setSubmitDepartment(dept);
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
              activeDepartment === dept
                ? 'bg-[#141414] text-white'
                : 'border border-[#E2E1DA] bg-white text-[#52524E] hover:border-[#141414]'
            }`}
          >
            {dept}
          </button>
        ))}
      </div>

      {/* Filter Row: All / Draft (Internal) / Public */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#141414]">
            Feature Bundles (Draft &amp; Public)
          </h2>
          <p className="text-xs text-[#7A7973]">
            Votează intern cu Upvote sau Downvote atât draft-urile cât și bundle-urile publicate
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-1">
          {(
            [
              ['all', `All (${workspace.bundles.length})`],
              ['draft', `Draft (${draftCount})`],
              ['public', `Public (${publicCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setVisibilityFilter(key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                visibilityFilter === key
                  ? 'bg-white text-[#141414] shadow-xs'
                  : 'text-[#62625E] hover:text-[#141414]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Bundles List with Upvote & Downvote */}
      {visibleBundles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#DFDED7] bg-[#FAFAF7] p-12 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-[#8A8983]" />
          <h3 className="mt-3 text-sm font-semibold text-[#141414]">No bundles in this view yet</h3>
          <p className="mt-1 text-xs text-[#62625E]">
            Share 2 related ideas above to synthesize a Draft Bundle automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {visibleBundles.map((bundle) => {
            const currentVote = bundle.userVote ?? (bundle.hasUpvoted ? 1 : 0);
            return (
              <article
                key={bundle.id}
                className="flex flex-col gap-5 rounded-2xl border border-[#E7E6E0] bg-white p-5 transition hover:border-[#CBCAC0] sm:flex-row sm:items-center"
              >
                {/* Tactile Upvote / Downvote Control */}
                <div className="flex shrink-0 flex-row items-center justify-center gap-1 rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-1 sm:w-20 sm:flex-col">
                  <button
                    type="button"
                    aria-label={`Upvote ${bundle.title}`}
                    aria-pressed={currentVote === 1}
                    onClick={() => onVote(bundle.id, 1)}
                    className={`inline-flex items-center justify-center rounded-lg p-1.5 transition ${
                      currentVote === 1
                        ? 'bg-[#141414] text-white'
                        : 'text-[#62625E] hover:bg-[#ECEBE4] hover:text-[#141414]'
                    }`}
                  >
                    <ArrowBigUp className={`h-5 w-5 ${currentVote === 1 ? 'fill-current' : ''}`} />
                  </button>

                  <span className="min-w-[36px] text-center text-[15px] font-bold tabular-nums text-[#141414]">
                    {bundle.upvotes}
                  </span>

                  <button
                    type="button"
                    aria-label={`Downvote ${bundle.title}`}
                    aria-pressed={currentVote === -1}
                    onClick={() => onVote(bundle.id, -1)}
                    className={`inline-flex items-center justify-center rounded-lg p-1.5 transition ${
                      currentVote === -1
                        ? 'bg-red-700 text-white'
                        : 'text-[#62625E] hover:bg-[#ECEBE4] hover:text-red-700'
                    }`}
                  >
                    <ArrowBigDown
                      className={`h-5 w-5 ${currentVote === -1 ? 'fill-current' : ''}`}
                    />
                  </button>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        bundle.isPublic
                          ? 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]'
                          : 'border-[#F5DFB0] bg-[#FEF7E6] text-[#92400E]'
                      }`}
                    >
                      {bundle.isPublic ? (
                        <>
                          <Globe className="h-3 w-3" />
                          Public
                        </>
                      ) : (
                        <>
                          <Lock className="h-3 w-3" />
                          Draft (Internal)
                        </>
                      )}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[bundle.status]}`}
                    >
                      {bundle.status}
                    </span>
                    {bundle.department && (
                      <span className="rounded-md bg-[#F4F3EE] px-2 py-0.5 text-[11px] font-medium text-[#52524E]">
                        {bundle.department}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 text-xs text-[#7A7973]">
                      <GitMerge className="h-3.5 w-3.5" />
                      {bundle.sourceIdeaIds.length} ideas · {bundle.updatedAt}
                    </span>
                  </div>

                  <h3 className="mt-2 text-[16px] font-semibold tracking-[-0.015em] text-[#141414]">
                    {bundle.title}
                  </h3>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[#62625E]">
                    {bundle.isPublic ? bundle.publicDescription : bundle.summary}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
