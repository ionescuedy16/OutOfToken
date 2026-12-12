import { useState } from 'react';
import {
  ArrowBigUp,
  Sparkles,
  Send,
  CheckCircle2,
  Loader2,
  Lightbulb,
  Lock,
  Wand2,
  GitMerge,
} from 'lucide-react';
import type { FeatureBundle, Workspace } from '../types';
import { coachUserIdea, type IdeaCoachSuggestion } from '../services/aiEngine';
import { VoiceInputButton } from './VoiceInputButton';

interface PublicBoardTabProps {
  workspace: Workspace;
  searchQuery: string;
  isSubmitting: boolean;
  onUpvote: (bundleId: string) => void;
  onSubmitUserIdea: (text: string) => Promise<void>;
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
  onUpvote,
  onSubmitUserIdea,
  onOpenMonitor,
}: PublicBoardTabProps) {
  const [ideaText, setIdeaText] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | FeatureBundle['status']>('all');
  const [isCoaching, setIsCoaching] = useState(false);
  const [coachResult, setCoachResult] = useState<IdeaCoachSuggestion | null>(null);

  const handleCoachIdea = async () => {
    if (!ideaText.trim() || isCoaching) return;
    setIsCoaching(true);
    const result = await coachUserIdea(workspace, ideaText);
    setCoachResult(result);
    setIsCoaching(false);
  };

  const q = searchQuery.trim().toLowerCase();
  const publicBundles = [...workspace.bundles]
    .filter((b) => b.isPublic)
    .filter((b) => (statusFilter === 'all' ? true : b.status === statusFilter))
    .filter(
      (b) =>
        !q ||
        b.title.toLowerCase().includes(q) ||
        b.publicDescription.toLowerCase().includes(q)
    )
    .sort((a, b) => b.upvotes - a.upvotes);

  const suggestions = USER_SUGGESTIONS[workspace.id] || [
    'Add a dark mode toggle that syncs with my phone settings',
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaText.trim() || isSubmitting) return;
    await onSubmitUserIdea(ideaText.trim());
    setIdeaText('');
    setSubmittedNotice(true);
    setTimeout(() => setSubmittedNotice(false), 7000);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      {/* Community Submission Composer */}
      <section className="rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-6 sm:p-7">
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#141414] sm:text-[26px]">
          Help shape {workspace.name}
        </h1>
        <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-[#62625E]">
          Upvote approved feature bundles below, or submit a new suggestion privately. Every raw
          idea is evaluated by Gemma 4 and checked by CanvasGate before reaching the public board.
        </p>

        <form onSubmit={handleSubmit} className="mt-5">
          <div className="flex flex-col gap-2.5 sm:flex-row">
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
                placeholder={`Suggest a feature or improvement for ${workspace.name}...`}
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
                  Sending…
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

        {submittedNotice && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C7E6D1] bg-[#EDF7F0] px-4 py-3 text-xs font-medium text-[#166534]"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Your idea entered the private pipeline for {workspace.name}.
            </span>
            <button
              type="button"
              onClick={onOpenMonitor}
              className="rounded-lg bg-[#166534] px-3 py-1 text-xs font-semibold text-white hover:bg-[#14532D]"
            >
              Watch in Monitor →
            </button>
          </div>
        )}
      </section>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#141414]">
            Public Feature Bundles
          </h2>
          <p className="text-xs text-[#7A7973]">
            Sorted by community upvotes · Only approved bundles cross the Privacy Gate
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-1">
          {(['all', 'Ready to Build', 'In Blueprint', 'Planned'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                statusFilter === status
                  ? 'bg-white text-[#141414] shadow-xs'
                  : 'text-[#62625E] hover:text-[#141414]'
              }`}
            >
              {status === 'all' ? 'All' : status}
            </button>
          ))}
        </div>
      </div>

      {/* Public Bundles */}
      {publicBundles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#DFDED7] bg-[#FAFAF7] p-12 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-[#8A8983]" />
          <h3 className="mt-3 text-sm font-semibold text-[#141414]">No public bundles here yet</h3>
          <p className="mt-1 text-xs text-[#62625E]">
            Publish a bundle from Idea Studio or share a new suggestion above.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {publicBundles.map((bundle) => (
            <article
              key={bundle.id}
              className="flex flex-col gap-5 rounded-2xl border border-[#E7E6E0] bg-white p-5 transition hover:border-[#CBCAC0] sm:flex-row sm:items-center"
            >
              <button
                type="button"
                onClick={() => onUpvote(bundle.id)}
                className={`flex shrink-0 flex-row items-center justify-center gap-2 rounded-xl border px-4 py-3 transition sm:w-24 sm:flex-col sm:gap-0.5 ${
                  bundle.hasUpvoted
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#141414] hover:border-[#141414]'
                }`}
              >
                <ArrowBigUp
                  className={`h-5 w-5 ${bundle.hasUpvoted ? 'fill-white text-white' : ''}`}
                />
                <span className="text-[16px] font-semibold tabular-nums">{bundle.upvotes}</span>
                <span
                  className={`text-[10px] font-medium uppercase tracking-wider ${
                    bundle.hasUpvoted ? 'text-zinc-300' : 'text-[#8A8983]'
                  }`}
                >
                  {bundle.hasUpvoted ? 'Voted' : 'Upvote'}
                </span>
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[bundle.status]}`}
                  >
                    {bundle.status}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-[#7A7973]">
                    <GitMerge className="h-3.5 w-3.5" />
                    Built from {bundle.sourceIdeaIds.length} team &amp; community ideas
                  </span>
                </div>

                <h3 className="mt-2 text-[16px] font-semibold tracking-[-0.015em] text-[#141414]">
                  {bundle.title}
                </h3>
                <p className="mt-1 text-[13.5px] leading-relaxed text-[#62625E]">
                  {bundle.publicDescription}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="flex items-center justify-center gap-2 pt-2 text-xs text-[#8A8983]">
        <Lock className="h-3.5 w-3.5" />
        <span>
          Only approved bundles are visible here. Raw submissions remain private in{' '}
          {workspace.name}.
        </span>
      </div>
    </div>
  );
}
