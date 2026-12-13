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
  Trash2,
  PauseCircle,
  Pencil,
  SlidersHorizontal,
  Plus,
} from 'lucide-react';
import type { AdminRole, DemoUser, FeatureBundle, PublishPolicy, RawIdea, Workspace } from '../types';
import type { SortOrder } from './KpiHeaderBand';
import { computeBundleROI } from '../services/aiEngine';
import { defaultCanvasForWorkspace, getPublishPolicy } from '../services/ideaMonitor';
import { VoiceInputButton } from './VoiceInputButton';

interface IdeaStudioTabProps {
  workspace: Workspace;
  adminRole: AdminRole;
  activeUser: DemoUser;
  searchQuery: string;
  sortOrder: SortOrder;
  composerOpen: boolean;
  isAnalyzing: boolean;
  analysisStage: string;
  lastHighlightedBundleId: string | null;
  lastBannerMessage: string | null;
  onCloseComposer: () => void;
  onOpenComposer: () => void;
  onCycleSort: () => void;
  onSubmitIdea: (text: string, department: string) => void;
  onVote: (bundleId: string, direction: 1 | -1) => void;
  onToggleBundlePublic: (bundleId: string) => void;
  onEditBundle: (bundleId: string, title: string, summary: string) => void;
  onWaitBundle: (bundleId: string) => void;
  onRemoveBundle: (bundleId: string) => void;
  onChangePublishPolicy: (policy: PublishPolicy) => void;
  onOpenMemoryControls: () => void;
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
  adminRole,
  activeUser,
  searchQuery,
  sortOrder,
  composerOpen,
  isAnalyzing,
  analysisStage,
  lastHighlightedBundleId,
  lastBannerMessage,
  onCloseComposer,
  onOpenComposer,
  onCycleSort,
  onSubmitIdea,
  onVote,
  onToggleBundlePublic,
  onEditBundle,
  onWaitBundle,
  onRemoveBundle,
  onChangePublishPolicy,
  onOpenMemoryControls,
  onViewBlueprint,
  onOpenMonitor,
}: IdeaStudioTabProps) {
  const publishPolicy = getPublishPolicy(workspace);
  const isAutoPublic = publishPolicy === 'auto_public';
  const isStrictGate = publishPolicy === 'gate_enforced';
  const activeCanvas = defaultCanvasForWorkspace(workspace);
  const [ideaInput, setIdeaInput] = useState('');
  const [activeDepartment, setActiveDepartment] = useState<string>('all');
  const [submitDepartment, setSubmitDepartment] = useState<string>(
    () => workspace.departments?.[0] || 'Product & Tech'
  );
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const departments = workspace.departments?.length
    ? workspace.departments
    : ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar'];
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');

  const startEditing = (bundle: FeatureBundle) => {
    setEditingId(bundle.id);
    setEditTitle(bundle.title);
    setEditSummary(bundle.summary);
  };

  const saveEdit = (bundleId: string) => {
    if (!editTitle.trim()) return;
    onEditBundle(bundleId, editTitle.trim(), editSummary.trim());
    setEditingId(null);
  };

  const suggestions = DEMO_SUGGESTIONS[workspace.id] || [
    'Add automated onboarding checklist tailored to user role',
    'Send weekly digest notifications summarizing team milestones',
  ];

  const isMember = activeUser.role === 'member';
  const isSuperAdmin = !isMember && adminRole.kind === 'admin';
  const isDeptAdmin = !isMember && adminRole.kind === 'departmentAdmin';
  const deptAdminAllowed =
    isDeptAdmin && adminRole.kind === 'departmentAdmin'
      ? Array.from(new Set([adminRole.department, 'Other']))
      : departments;
  const effectiveDepartment =
    isDeptAdmin && adminRole.kind === 'departmentAdmin'
      ? activeDepartment === 'Other'
        ? 'Other'
        : activeDepartment === adminRole.department
          ? adminRole.department
          : 'all'
      : activeDepartment;
  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (text: string, extra = '') =>
    !q || text.toLowerCase().includes(q) || extra.toLowerCase().includes(q);
  const matchesDept = (dept?: string) => {
    const resolved = dept || departments[0];
    if (isDeptAdmin) {
      if (effectiveDepartment === 'all') return deptAdminAllowed.includes(resolved);
      return resolved === effectiveDepartment;
    }
    return effectiveDepartment === 'all' || resolved === effectiveDepartment;
  };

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
        matchesDept(i.department) &&
        matchesQuery(i.text, `${i.author} ${i.department ?? ''} ${i.aiReasoning} ${i.tags.join(' ')}`)
    )
  );

  const bundledIdeas = sortIdeas(
    workspace.ideas.filter(
      (i) =>
        i.status === 'bundled' &&
        matchesDept(i.department) &&
        matchesQuery(i.text, `${i.author} ${i.department ?? ''} ${i.aiReasoning} ${i.tags.join(' ')}`)
    )
  );

  const draftBundles = sortBundles(
    workspace.bundles.filter(
      (b) =>
        !b.isPublic &&
        matchesDept(b.department) &&
        matchesQuery(b.title, `${b.summary} ${b.department ?? ''} ${b.tags.join(' ')}`)
    )
  );

  const publicBundles = sortBundles(
    workspace.bundles.filter(
      (b) =>
        b.isPublic &&
        matchesDept(b.department) &&
        matchesQuery(b.title, `${b.summary} ${b.department ?? ''} ${b.tags.join(' ')}`)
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
    const dept =
      isDeptAdmin
        ? deptAdminAllowed.includes(submitDepartment)
          ? submitDepartment
          : deptAdminAllowed[0]
        : activeDepartment !== 'all'
          ? activeDepartment
          : submitDepartment;
    onSubmitIdea(ideaInput.trim(), dept);
    setIdeaInput('');
  };

  const getBundleTitle = (bundleId?: string) =>
    workspace.bundles.find((b) => b.id === bundleId)?.title;

  const renderBundleCard = (bundle: FeatureBundle) => {
    const isFeatured = effectiveSelectedBundleId === bundle.id;
    const isRecentlyMerged = lastHighlightedBundleId === bundle.id;
    const roi = computeBundleROI(workspace, bundle);

    if (isFeatured) {
      const isEditing = editingId === bundle.id;
      return (
        <article
          key={bundle.id}
          onClick={() => !isEditing && setSelectedCardId(bundle.id)}
          className={`cursor-pointer rounded-2xl border border-[#171717] bg-[#171717] p-5 text-white transition ${
            isRecentlyMerged ? 'animate-merge-glow' : ''
          }`}
        >
          {isEditing ? (
            <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-semibold text-white focus:border-white focus:outline-none"
              />
              <textarea
                rows={3}
                value={editSummary}
                onChange={(e) => setEditSummary(e.target.value)}
                className="w-full rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs text-zinc-200 focus:border-white focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => saveEdit(bundle.id)}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#141414]"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="rounded-lg border border-white/20 px-3 py-1.5 text-xs text-zinc-300"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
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
            </>
          )}

          {/* Structured dark metadata rows (matching featured card in reference) */}
          <div className="mt-4 space-y-2 border-t border-white/10 pt-3.5 text-[12px] text-zinc-300">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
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
            {isMember ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onVote(bundle.id, 1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold transition ${
                  bundle.userVote === 1
                    ? 'bg-emerald-400 text-[#141414]'
                    : 'bg-white text-[#141414] hover:bg-zinc-200'
                }`}
              >
                <ArrowBigUp className="h-3.5 w-3.5" />
                {bundle.userVote === 1 ? 'Votat' : 'Votează'} · {bundle.upvotes}
              </button>
            ) : !bundle.isPublic ? (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBundlePublic(bundle.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#141414] transition hover:bg-zinc-200"
                >
                  <Globe className="h-3 w-3" />
                  Post to Feed
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    startEditing(bundle);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-white/15"
                >
                  <Pencil className="h-3 w-3" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onWaitBundle(bundle.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-white/15"
                >
                  <PauseCircle className="h-3 w-3" />
                  Wait
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveBundle(bundle.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-500/15 px-2.5 py-1.5 text-[11.5px] font-medium text-red-200 transition hover:bg-red-500/25"
                >
                  <Trash2 className="h-3 w-3" />
                  Remove
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBundlePublic(bundle.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-white/15"
                >
                  <Lock className="h-3 w-3" />
                  Unpublish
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
              </>
            )}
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

        {!bundle.isPublic && !isMember && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-[#F0EFE9] pt-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBundlePublic(bundle.id);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[#141414] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#2A2A2A]"
            >
              <Globe className="h-3 w-3" />
              Post to Feed
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedCardId(bundle.id);
                startEditing(bundle);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E2E1DA] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#52524E] transition hover:border-[#141414] hover:text-[#141414]"
            >
              <Pencil className="h-3 w-3" />
              Edit
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onWaitBundle(bundle.id);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E2E1DA] bg-[#F6F5EF] px-2.5 py-1.5 text-[11px] font-medium text-[#52524E] transition hover:border-[#141414] hover:text-[#141414]"
            >
              <PauseCircle className="h-3 w-3" />
              Wait
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveBundle(bundle.id);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#F5C7C7] bg-[#FEF0F0] px-2.5 py-1.5 text-[11px] font-medium text-[#991B1B] transition hover:bg-[#FCE3E3]"
            >
              <Trash2 className="h-3 w-3" />
              Remove
            </button>
          </div>
        )}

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
            <XCircle className="h-4 w-4 shrink-0 text-[#7A7973]" aria-label="Rejected" />
          ) : idea.status === 'bundled' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#141414]" aria-label="Bundled" />
          ) : (
            <Clock className="h-4 w-4 shrink-0 text-[#7A7973]" aria-label="Pending" />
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
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E6E0] px-2 py-0.5 font-medium text-[#52524E]">
              <Calendar className="h-3 w-3" />
              {idea.createdAt}
            </span>
            {idea.department && (
              <span className="rounded-lg bg-[#F4F3EE] px-2 py-0.5 text-[10.5px] font-medium text-[#52524E]">
                {idea.department}
              </span>
            )}
          </div>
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
    <div className="space-y-5">
      {/* Admin Quick-Control Strip: Slide Toggle for Automation + Easy-to-Find Buttons */}
      <section
        aria-label="Ideas and Automated Drafts controls"
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] px-4 py-3.5 sm:px-5"
      >
        <div className="min-w-0">
          <h1 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
            Ideas &amp; Automated Drafts
          </h1>
          <p className="mt-0.5 text-xs text-[#62625E]">
            Reguli active: <code className="rounded bg-white px-1.5 py-0.5 text-[11px] text-[#141414]">{activeCanvas}</code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!isMember && (
            <>
              {/* Tactile Slide Switch: Auto-Publish Drafts */}
              <button
                type="button"
                role="switch"
                aria-checked={isAutoPublic}
                onClick={() =>
                  onChangePublishPolicy(isAutoPublic ? 'auto_draft' : 'auto_public')
                }
                className="inline-flex items-center gap-2.5 rounded-xl border border-[#E2E1DA] bg-white px-3 py-2 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
              >
                <span className="text-[#52524E]">Auto-Publish</span>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ${
                    isAutoPublic ? 'bg-[#141414]' : 'bg-[#DCDAD1]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      isAutoPublic ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </span>
                <span className="font-semibold">
                  {isAutoPublic ? 'Public' : 'Draft'}
                </span>
              </button>

              {/* Tactile Slide Switch: CanvasGate Strict Hold */}
              <button
                type="button"
                role="switch"
                aria-checked={isStrictGate}
                onClick={() =>
                  onChangePublishPolicy(isStrictGate ? 'auto_draft' : 'gate_enforced')
                }
                className="inline-flex items-center gap-2.5 rounded-xl border border-[#E2E1DA] bg-white px-3 py-2 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
              >
                <span className="text-[#52524E]">Strict Gate</span>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ${
                    isStrictGate ? 'bg-[#141414]' : 'bg-[#DCDAD1]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      isStrictGate ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </span>
              </button>
            </>
          )}

          {/* Easy-to-Find Quick Action Buttons */}
          <button
            type="button"
            onClick={onCycleSort}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-xs font-semibold text-[#141414] transition hover:border-[#141414]"
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span>
              Sort: {sortOrder === 'recent' ? 'Recent' : sortOrder === 'feasibility' ? 'Feasibility' : 'Upvotes'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenComposer}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#141414] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2A2A]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Idea
          </button>

          <button
            type="button"
            onClick={onOpenMonitor}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-xs font-semibold text-[#141414] transition hover:border-[#141414]"
          >
            <Activity className="h-3.5 w-3.5" />
            Monitor
          </button>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={onOpenMemoryControls}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-xs font-semibold text-[#141414] transition hover:border-[#141414]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Memory &amp; Rules
            </button>
          )}
        </div>
      </section>

      {/* Department Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {!isDeptAdmin ? (
          <>
            <button
              type="button"
              onClick={() => setActiveDepartment('all')}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                activeDepartment === 'all'
                  ? 'bg-[#141414] text-white'
                  : 'border border-[#E2E1DA] bg-white text-[#52524E] hover:border-[#141414] hover:text-[#141414]'
              }`}
            >
              Toate departamentele
            </button>
            {departments.map((dept) => {
              const active = activeDepartment === dept;
              return (
                <button
                  key={dept}
                  type="button"
                  onClick={() => {
                    setActiveDepartment(dept);
                    setSubmitDepartment(dept);
                  }}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-[#141414] text-white'
                      : 'border border-[#E2E1DA] bg-white text-[#52524E] hover:border-[#141414] hover:text-[#141414]'
                  }`}
                >
                  {dept}
                </button>
              );
            })}
            {isSuperAdmin && (
              <button
                type="button"
                onClick={onOpenMemoryControls}
                title="Doar Super Admin poate adăuga sau edita departamente"
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#CBCAC0] px-2.5 py-1.5 text-xs font-medium text-[#7A7973] transition hover:border-[#141414] hover:text-[#141414]"
              >
                <Plus className="h-3 w-3" />
                Departament
              </button>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveDepartment('all')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                effectiveDepartment === 'all'
                  ? 'bg-[#141414] text-white'
                  : 'border border-[#E2E1DA] bg-white text-[#52524E] hover:border-[#141414]'
              }`}
            >
              <Lock className="h-3 w-3" />
              <span>{adminRole.kind === 'departmentAdmin' ? adminRole.department : ''} + Other</span>
            </button>
            {deptAdminAllowed.map((dept) => (
              <button
                key={dept}
                type="button"
                onClick={() => {
                  setActiveDepartment(dept);
                  setSubmitDepartment(dept);
                }}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  effectiveDepartment === dept
                    ? 'bg-[#141414] text-white'
                    : 'border border-[#E2E1DA] bg-white text-[#52524E] hover:border-[#141414] hover:text-[#141414]'
                }`}
              >
                {dept}
              </button>
            ))}
          </div>
        )}
      </div>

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
            <select
              aria-label="Departament"
              value={
                isDeptAdmin
                  ? deptAdminAllowed.includes(submitDepartment)
                    ? submitDepartment
                    : deptAdminAllowed[0]
                  : activeDepartment !== 'all'
                    ? activeDepartment
                    : submitDepartment
              }
              disabled={isAnalyzing}
              onChange={(e) => setSubmitDepartment(e.target.value)}
              className="rounded-xl border border-[#DFDED7] bg-white px-3 py-2.5 text-xs font-semibold text-[#141414] focus:border-[#141414] focus:outline-none sm:w-44"
            >
              {(isDeptAdmin ? deptAdminAllowed : departments).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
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

        {/* Column 3: Automated Drafts (Privacy Gate) */}
        <section className="space-y-3.5">
          <header className="flex items-center justify-between px-0.5">
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#141414]">
              Automated Drafts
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
