import { useState } from 'react';
import {
  ArrowUpDown,
  MoreVertical,
  Calendar,
  GitMerge,
  ArrowBigUp,
  Layers,
  TrendingUp,
  Globe,
  Lock,
  Cpu,
  Send,
  Loader2,
  Sparkles,
  CheckCircle2,
  XCircle,
  Clock,
  Activity,
  X,
} from 'lucide-react';
import type { FeatureBundle, RawIdea, Workspace } from '../types';
import type { SortOrder } from './KpiHeaderBand';
import { computeBundleROI } from '../services/aiEngine';
import { VoiceInputButton } from './VoiceInputButton';

interface IdeaStudioTabProps {
  workspace: Workspace;
  searchQuery: string;
  sortOrder: SortOrder;
  composerOpen: boolean;
  isAnalyzing: boolean;
  analysisStage: string;
  lastHighlightedBundleId: string | null;
  lastBannerMessage: string | null;
  onCloseComposer: () => void;
  onSubmitIdea: (text: string) => void;
  onToggleBundlePublic: (bundleId: string) => void;
  onViewBlueprint: (bundleId: string) => void;
  onOpenMonitor: () => void;
}

const DEMO_SUGGESTIONS: Record<string, string[]> = {
  'ws-canvasgate': [
    'Add offline snapshot diff view in CanvasGate Studio to compare two replay runs side-by-side',
    'Export CanvasGate gate decision traces as a Markdown audit report for PR reviews',
    'Change the Studio sidebar color to neon pink with comic sans',
  ],
  'ws-bible-chat': [
    'Add a widget on iOS lock screen showing the daily verse and streak',
    'Let youth group leaders create weekly shared reading challenges with check-ins',
    'Change the app icon to neon pink with comic sans',
  ],
  'ws-beach-please': [
    'Give fans with RFID wristbands fast-lane access to merch drops',
    'Trigger a live confetti countdown on the Mainstage when a surprise track wins',
    'Make the website background neon yellow',
  ],
};

function shortTitleFromIdea(text: string): string {
  const cleaned = text.replace(/[.?!]+$/, '').trim();
  if (cleaned.length <= 44) return cleaned;
  const words = cleaned.split(/\s+/);
  let out = '';
  for (const w of words) {
    if ((out + ' ' + w).trim().length > 42) break;
    out = (out + ' ' + w).trim();
  }
  return out + '…';
}

export function IdeaStudioTab({
  workspace,
  searchQuery,
  sortOrder,
  composerOpen,
  isAnalyzing,
  analysisStage,
  lastHighlightedBundleId,
  lastBannerMessage,
  onCloseComposer,
  onSubmitIdea,
  onToggleBundlePublic,
  onViewBlueprint,
  onOpenMonitor,
}: IdeaStudioTabProps) {
  const [ideaInput, setIdeaInput] = useState('');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  const suggestions = DEMO_SUGGESTIONS[workspace.id] || [
    'Add automated onboarding checklist tailored to user role',
    'Send weekly digest notifications summarizing team milestones',
  ];

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (text: string, extra = '') =>
    !q || text.toLowerCase().includes(q) || extra.toLowerCase().includes(q);

  const sortIdeas = (list: RawIdea[]) => {
    const copy = [...list];
    if (sortOrder === 'feasibility') {
      copy.sort((a, b) => b.feasibilityScore - a.feasibilityScore);
    }
    return copy;
  };

  const sortBundles = (list: FeatureBundle[]) => {
    const copy = [...list];
    if (sortOrder === 'feasibility') {
      copy.sort((a, b) => b.feasibilityScore - a.feasibilityScore);
    } else if (sortOrder === 'upvotes') {
      copy.sort((a, b) => b.upvotes - a.upvotes);
    }
    return copy;
  };

  const pendingAndRejected = sortIdeas(
    workspace.ideas.filter(
      (i) =>
        (i.status === 'pending' || i.status === 'rejected') &&
        matchesQuery(i.text, `${i.author} ${i.aiReasoning} ${i.tags.join(' ')}`)
    )
  );

  const bundledIdeas = sortIdeas(
    workspace.ideas.filter(
      (i) =>
        i.status === 'bundled' &&
        matchesQuery(i.text, `${i.author} ${i.aiReasoning} ${i.tags.join(' ')}`)
    )
  );

  const draftBundles = sortBundles(
    workspace.bundles.filter(
      (b) => !b.isPublic && matchesQuery(b.title, `${b.summary} ${b.tags.join(' ')}`)
    )
  );

  const publicBundles = sortBundles(
    workspace.bundles.filter(
      (b) => b.isPublic && matchesQuery(b.title, `${b.summary} ${b.tags.join(' ')}`)
    )
  );

  // Determine the signature featured dark card (defaults to lastHighlighted or first bundle)
  const effectiveSelectedBundleId =
    lastHighlightedBundleId ||
    (selectedCardId && workspace.bundles.some((b) => b.id === selectedCardId)
      ? selectedCardId
      : workspace.bundles[0]?.id ?? null);

  const showComposer = composerOpen || isAnalyzing || workspace.ideas.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaInput.trim() || isAnalyzing) return;
    onSubmitIdea(ideaInput.trim());
    setIdeaInput('');
  };

  const getBundleTitle = (bundleId?: string) =>
    workspace.bundles.find((b) => b.id === bundleId)?.title;

  const renderBundleCard = (bundle: FeatureBundle) => {
    const isFeatured = effectiveSelectedBundleId === bundle.id;
    const isRecentlyMerged = lastHighlightedBundleId === bundle.id;
    const roi = computeBundleROI(workspace, bundle);

    if (isFeatured) {
      return (
        <article
          key={bundle.id}
          onClick={() => setSelectedCardId(bundle.id)}
          className={`cursor-pointer rounded-2xl border border-[#171717] bg-[#171717] p-5 text-white transition ${
            isRecentlyMerged ? 'animate-merge-glow' : ''
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15px] font-semibold leading-snug tracking-[-0.015em] text-white">
              {bundle.title}
            </h3>
            <span className="rounded-md p-1 text-zinc-400" aria-hidden="true">
              <MoreVertical className="h-4 w-4" />
            </span>
          </div>

          <p className="mt-2 text-[12.5px] leading-relaxed text-[#A3A3A0]">
            {bundle.summary}
          </p>

          {/* Structured dark metadata rows (matching featured card in reference) */}
          <div className="mt-4 space-y-2 border-t border-white/10 pt-3.5 text-[12px] text-zinc-300">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">{roi.estimatedLift}</span>
            </div>
            <div className="flex items-center gap-2">
              <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <span className="truncate">
                Priority #{roi.priorityRank} · {roi.churnRisk} risk · Effort {bundle.effort}
              </span>
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/12 text-[10px] font-semibold text-white">
                {bundle.feasibilityScore.toFixed(1)}
              </span>
              <div className="min-w-0 leading-tight">
                <span className="block text-[10.5px] text-zinc-400">Privacy Gate</span>
                <span className="block truncate text-[12px] font-medium text-white">
                  {bundle.isPublic ? 'Published on User Portal' : 'Private Draft (Internal)'}
                </span>
              </div>
            </div>
          </div>

          {/* Interactive actions on featured dark card */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBundlePublic(bundle.id);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-white/15"
            >
              {bundle.isPublic ? (
                <>
                  <Lock className="h-3 w-3" />
                  Unpublish
                </>
              ) : (
                <>
                  <Globe className="h-3 w-3" />
                  Publish
                </>
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onViewBlueprint(bundle.id);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#141414] transition hover:bg-zinc-200"
            >
              <Cpu className="h-3 w-3" />
              Fit Review
            </button>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-[11.5px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1 text-zinc-200">
              <Calendar className="h-3 w-3" />
              {bundle.updatedAt}
            </span>
            <div className="flex items-center gap-3 tabular-nums">
              <span className="inline-flex items-center gap-1" title="Source ideas merged">
                <GitMerge className="h-3.5 w-3.5" />
                {bundle.sourceIdeaIds.length}
              </span>
              <span className="inline-flex items-center gap-1" title="Community upvotes">
                <ArrowBigUp className="h-3.5 w-3.5" />
                {bundle.upvotes}
              </span>
            </div>
          </div>
        </article>
      );
    }

    return (
      <article
        key={bundle.id}
        onClick={() => setSelectedCardId(bundle.id)}
        className="cursor-pointer rounded-2xl border border-[#E7E6E0] bg-white p-5 transition hover:border-[#CBCAC0]"
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-[14.5px] font-semibold leading-snug tracking-[-0.015em] text-[#141414]">
            {bundle.title}
          </h3>
          <MoreVertical className="h-4 w-4 shrink-0 text-[#8A8983]" aria-hidden="true" />
        </div>

        <p className="mt-2 line-clamp-3 text-[12.5px] leading-relaxed text-[#62625E]">
          {bundle.summary}
        </p>

        <div className="mt-4 flex items-center justify-between gap-2 text-[11.5px] text-[#7A7973]">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E6E0] px-2.5 py-1 font-medium text-[#52524E]">
            <Calendar className="h-3 w-3" />
            {bundle.updatedAt}
          </span>
          <div className="flex items-center gap-3 tabular-nums">
            <span className="inline-flex items-center gap-1" title="Source ideas">
              <GitMerge className="h-3.5 w-3.5" />
              {bundle.sourceIdeaIds.length}
            </span>
            <span className="inline-flex items-center gap-1" title="Upvotes">
              <ArrowBigUp className="h-3.5 w-3.5" />
              {bundle.upvotes}
            </span>
          </div>
        </div>
      </article>
    );
  };

  const renderIdeaCard = (idea: RawIdea) => {
    const linkedTitle = getBundleTitle(idea.bundleId);
    const isRejected = idea.status === 'rejected';
    const isLinkedToFeatured =
      idea.bundleId !== undefined && idea.bundleId === effectiveSelectedBundleId;

    return (
      <article
        key={idea.id}
        onClick={() => idea.bundleId && setSelectedCardId(idea.bundleId)}
        className={`rounded-2xl border p-5 transition ${
          idea.bundleId ? 'cursor-pointer' : ''
        } ${
          isLinkedToFeatured
            ? 'border-[#D4D3CB] bg-[#FAFAF7]'
            : isRejected
              ? 'border-[#ECEBE5] bg-[#FAFAF7] opacity-80'
              : 'border-[#E7E6E0] bg-white hover:border-[#CBCAC0]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-[14px] font-semibold leading-snug tracking-[-0.015em] text-[#141414]">
            {shortTitleFromIdea(idea.text)}
          </h3>
          {isRejected ? (
            <XCircle className="h-4 w-4 shrink-0 text-red-700" aria-label="Rejected" />
          ) : idea.status === 'bundled' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-label="Bundled" />
          ) : (
            <Clock className="h-4 w-4 shrink-0 text-amber-700" aria-label="Pending" />
          )}
        </div>

        <p className="mt-2 line-clamp-3 text-[12.5px] leading-relaxed text-[#62625E]">
          {idea.aiReasoning}
        </p>

        {linkedTitle && (
          <div className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-[#F4F3EE] px-2.5 py-1 text-[11px] font-medium text-[#141414]">
            <GitMerge className="h-3 w-3 shrink-0" />
            <span className="truncate">{linkedTitle}</span>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-2 text-[11.5px] text-[#7A7973]">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E6E0] px-2.5 py-1 font-medium text-[#52524E]">
            <Calendar className="h-3 w-3" />
            {idea.createdAt}
          </span>
          <div className="flex items-center gap-2.5 tabular-nums">
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                isRejected
                  ? 'bg-red-50 text-red-800'
                  : 'bg-[#F4F3EE] text-[#141414]'
              }`}
            >
              {idea.feasibilityScore.toFixed(1)}/10
            </span>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Inline Idea Submission Composer (toggled by "+ Submit idea") */}
      {showComposer && (
        <section
          aria-label="Submit a private idea"
          className="rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#141414]">
                Submit idea into {workspace.name}
              </h2>
              <p className="mt-0.5 text-[12.5px] text-[#62625E]">
                Gemma 4 proposes grouping &amp; feasibility; CanvasGate verifies rules deterministically.
              </p>
            </div>
            {workspace.ideas.length > 0 && !isAnalyzing && (
              <button
                type="button"
                onClick={onCloseComposer}
                aria-label="Close composer"
                className="rounded-lg p-1.5 text-[#62625E] hover:bg-[#ECEBE4] hover:text-[#141414]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              value={ideaInput}
              onChange={(e) => setIdeaInput(e.target.value)}
              disabled={isAnalyzing}
              placeholder={`Describe a raw idea for ${workspace.name}...`}
              className="flex-1 rounded-xl border border-[#DFDED7] bg-white px-4 py-2.5 text-sm text-[#141414] placeholder-[#8A8983] transition focus:border-[#141414] focus:outline-none disabled:opacity-60"
            />
            <VoiceInputButton
              disabled={isAnalyzing}
              onTranscript={(t) => setIdeaInput(t)}
            />
            <button
              type="submit"
              disabled={!ideaInput.trim() || isAnalyzing}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#141414] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#2A2A2A] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Evaluating…
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  Run Pipeline
                </>
              )}
            </button>
          </form>

          {/* Quick-fill demo examples */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] font-medium text-[#7A7973]">Examples:</span>
            {suggestions.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isAnalyzing}
                onClick={() => setIdeaInput(prompt)}
                className="rounded-full border border-[#E2E1DA] bg-white px-3 py-1 text-[11.5px] text-[#52524E] transition hover:border-[#141414] hover:text-[#141414] disabled:opacity-50"
              >
                {prompt.length > 56 ? `${prompt.slice(0, 56)}…` : prompt}
              </button>
            ))}
          </div>

          {isAnalyzing && (
            <div
              role="status"
              className="mt-3.5 flex items-center gap-2.5 rounded-xl border border-[#141414]/15 bg-white px-4 py-2.5 text-xs font-medium text-[#141414]"
            >
              <Sparkles className="h-4 w-4 animate-pulse text-[#141414]" />
              <span>{analysisStage}</span>
            </div>
          )}
        </section>
      )}

      {/* Status notification banner */}
      {!isAnalyzing && lastBannerMessage && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C7E6D1] bg-[#EDF7F0] px-4 py-3 text-xs font-medium text-[#166534]"
        >
          <span>{lastBannerMessage}</span>
          <button
            type="button"
            onClick={onOpenMonitor}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#166534] px-3 py-1 text-xs font-semibold text-white transition hover:bg-[#14532D]"
          >
            <Activity className="h-3.5 w-3.5" />
            Open Monitor
          </button>
        </div>
      )}

      {/* 4-Column Editorial Kanban Board (matching BizLink layout) */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
        {/* Column 1: Pending Inbox */}
        <section className="space-y-3.5">
          <header className="flex items-center justify-between px-0.5">
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
              Pending Inbox
            </h2>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#E7E6E0] bg-white px-2.5 py-1 text-xs font-medium tabular-nums text-[#52524E]">
              {pendingAndRejected.length}
              <ArrowUpDown className="h-3 w-3 text-[#8A8983]" aria-hidden="true" />
            </span>
          </header>

          {pendingAndRejected.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFDED7] p-6 text-center text-xs text-[#8A8983]">
              No pending raw ideas. Submit one above to test Gemma 4 + CanvasGate.
            </div>
          ) : (
            <div className="space-y-3.5">{pendingAndRejected.map(renderIdeaCard)}</div>
          )}
        </section>

        {/* Column 2: Bundled Ideas */}
        <section className="space-y-3.5">
          <header className="flex items-center justify-between px-0.5">
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
              Bundled Ideas
            </h2>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#E7E6E0] bg-white px-2.5 py-1 text-xs font-medium tabular-nums text-[#52524E]">
              {bundledIdeas.length}
              <ArrowUpDown className="h-3 w-3 text-[#8A8983]" aria-hidden="true" />
            </span>
          </header>

          {bundledIdeas.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFDED7] p-6 text-center text-xs text-[#8A8983]">
              Ideas merged by Gemma 4 appear here with their linked bundle.
            </div>
          ) : (
            <div className="space-y-3.5">{bundledIdeas.map(renderIdeaCard)}</div>
          )}
        </section>

        {/* Column 3: Draft Bundles (Privacy Gate) */}
        <section className="space-y-3.5">
          <header className="flex items-center justify-between px-0.5">
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
              Draft Bundles
            </h2>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#E7E6E0] bg-white px-2.5 py-1 text-xs font-medium tabular-nums text-[#52524E]">
              {draftBundles.length}
              <ArrowUpDown className="h-3 w-3 text-[#8A8983]" aria-hidden="true" />
            </span>
          </header>

          {draftBundles.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFDED7] p-6 text-center text-xs text-[#8A8983]">
              New bundles stay private drafts here until published across the Privacy Gate.
            </div>
          ) : (
            <div className="space-y-3.5">{draftBundles.map(renderBundleCard)}</div>
          )}
        </section>

        {/* Column 4: Public Bundles */}
        <section className="space-y-3.5">
          <header className="flex items-center justify-between px-0.5">
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
              Public Bundles
            </h2>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#E7E6E0] bg-white px-2.5 py-1 text-xs font-medium tabular-nums text-[#52524E]">
              {publicBundles.length}
              <ArrowUpDown className="h-3 w-3 text-[#8A8983]" aria-hidden="true" />
            </span>
          </header>

          {publicBundles.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFDED7] p-6 text-center text-xs text-[#8A8983]">
              Publish a draft bundle to display it on the community User Portal.
            </div>
          ) : (
            <div className="space-y-3.5">{publicBundles.map(renderBundleCard)}</div>
          )}
        </section>
      </div>
    </div>
  );
}
