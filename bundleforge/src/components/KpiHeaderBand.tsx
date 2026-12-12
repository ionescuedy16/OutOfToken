import {
  Search,
  SlidersHorizontal,
  ArrowUpDown,
  Plus,
  ArrowRight,
  Menu,
  Users,
  Shield,
} from 'lucide-react';
import type { Workspace } from '../types';
import type { AdminTab, ViewMode } from './Header';

export type SortOrder = 'recent' | 'feasibility' | 'upvotes';

interface KpiHeaderBandProps {
  workspace: Workspace;
  viewMode: ViewMode;
  adminTab: AdminTab;
  searchQuery: string;
  sortOrder: SortOrder;
  monitorRunCount: number;
  onSearchChange: (q: string) => void;
  onCycleSort: () => void;
  onOpenEditStack: () => void;
  onToggleComposer: () => void;
  onToggleViewMode: () => void;
  onNavigate: (mode: ViewMode, tab?: AdminTab) => void;
  onOpenMobileMenu: () => void;
}

const SORT_LABELS: Record<SortOrder, string> = {
  recent: 'Recent',
  feasibility: 'Feasibility',
  upvotes: 'Upvotes',
};

function RadialTickGauge({
  percentage,
  label,
}: {
  percentage: number;
  label: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const totalTicks = 37;
  const activeTicks = Math.round((clamped / 100) * totalTicks);
  const cx = 110;
  const cy = 104;
  const rInner = 68;
  const rOuter = 86;

  return (
    <div className="flex flex-col items-center justify-center">
      <svg
        viewBox="0 0 220 120"
        className="h-[112px] w-[206px] overflow-visible"
        role="img"
        aria-label={`${clamped}% ${label}`}
      >
        {Array.from({ length: totalTicks }).map((_, idx) => {
          const angleDeg = 180 + (idx / (totalTicks - 1)) * 180;
          const rad = (angleDeg * Math.PI) / 180;
          const x1 = cx + rInner * Math.cos(rad);
          const y1 = cy + rInner * Math.sin(rad);
          const x2 = cx + rOuter * Math.cos(rad);
          const y2 = cy + rOuter * Math.sin(rad);
          const filled = idx < activeTicks;
          return (
            <line
              key={idx}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={filled ? '#141414' : '#DCDAD1'}
              strokeWidth={1.75}
              strokeLinecap="round"
            />
          );
        })}
        <text
          x={cx}
          y={cy - 16}
          textAnchor="middle"
          className="fill-[#141414] text-[31px] font-semibold tabular-nums"
          style={{ letterSpacing: '-0.03em' }}
        >
          {clamped}%
        </text>
        <text
          x={cx}
          y={cy + 6}
          textAnchor="middle"
          className="fill-[#7A7973] text-[11.5px] font-medium"
        >
          {label}
        </text>
      </svg>
    </div>
  );
}

function PairedBarChart({
  title,
  bars,
}: {
  title: string;
  bars: Array<{ label: string; baseline: number; verified: number }>;
}) {
  const maxVal = Math.max(
    4,
    ...bars.flatMap((b) => [b.baseline, b.verified])
  );
  const chartHeight = 76;

  return (
    <div className="min-w-[215px]">
      <div className="mb-2 text-[13px] font-medium text-[#141414]">{title}</div>
      <svg
        viewBox="0 0 230 102"
        className="h-[100px] w-full max-w-[245px]"
        role="img"
        aria-label={title}
      >
        <defs>
          <pattern
            id="bf-diag-hatch"
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="5"
              stroke="#C9C7BE"
              strokeWidth="2.1"
            />
          </pattern>
        </defs>

        {/* Subtle Y axis labels */}
        <text x="0" y="14" className="fill-[#8A8983] text-[9.5px] tabular-nums">
          {maxVal}
        </text>
        <text x="0" y="47" className="fill-[#8A8983] text-[9.5px] tabular-nums">
          {Math.round(maxVal / 2)}
        </text>
        <text x="0" y="80" className="fill-[#8A8983] text-[9.5px] tabular-nums">
          0
        </text>

        {bars.map((bar, idx) => {
          const groupX = 26 + idx * 40;
          const hBase = Math.max(6, Math.round((bar.baseline / maxVal) * chartHeight));
          const hVer = Math.max(6, Math.round((bar.verified / maxVal) * chartHeight));
          return (
            <g key={bar.label}>
              {/* Hatched bar */}
              <rect
                x={groupX}
                y={82 - hBase}
                width="13"
                height={hBase}
                rx="3.5"
                fill="url(#bf-diag-hatch)"
              />
              {/* Solid charcoal bar */}
              <rect
                x={groupX + 16}
                y={82 - hVer}
                width="13"
                height={hVer}
                rx="3.5"
                fill="#141414"
              />
              <text
                x={groupX + 14}
                y="97"
                textAnchor="middle"
                className="fill-[#7A7973] text-[9.5px] font-medium"
              >
                {bar.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function KpiHeaderBand({
  workspace,
  viewMode,
  adminTab,
  searchQuery,
  sortOrder,
  monitorRunCount,
  onSearchChange,
  onCycleSort,
  onOpenEditStack,
  onToggleComposer,
  onToggleViewMode,
  onNavigate,
  onOpenMobileMenu,
}: KpiHeaderBandProps) {
  const pendingCount = workspace.ideas.filter((i) => i.status === 'pending').length;
  const bundledIdeasCount = workspace.ideas.filter((i) => i.status === 'bundled').length;
  const rejectedCount = workspace.ideas.filter((i) => i.status === 'rejected').length;
  const draftBundlesCount = workspace.bundles.filter((b) => !b.isPublic).length;
  const publicBundlesCount = workspace.bundles.filter((b) => b.isPublic).length;
  const totalUpvotes = workspace.bundles.reduce((sum, b) => sum + b.upvotes, 0);

  const isTestsView = viewMode === 'admin' && adminTab === 'tests';
  const vettedRate = isTestsView
    ? 100
    : workspace.ideas.length > 0
      ? Math.round(((bundledIdeasCount + pendingCount) / workspace.ideas.length) * 100)
      : 100;

  const barData = isTestsView
    ? [
        { label: 'Idea 1', baseline: 2, verified: 4 },
        { label: 'Idea 2', baseline: 1, verified: 4 },
        { label: 'Idea 3', baseline: 1, verified: 4 },
        { label: 'Idea 4', baseline: 2, verified: 4 },
        { label: 'Idea 5', baseline: 1, verified: 4 },
      ]
    : [
        { label: 'Pend', baseline: Math.max(1, pendingCount + 1), verified: Math.max(1, pendingCount) },
        { label: 'Bund', baseline: Math.max(1, Math.ceil(bundledIdeasCount * 0.7)), verified: Math.max(1, bundledIdeasCount) },
        { label: 'Draft', baseline: Math.max(1, draftBundlesCount + 1), verified: Math.max(1, draftBundlesCount) },
        { label: 'Pub', baseline: Math.max(1, publicBundlesCount), verified: Math.max(2, publicBundlesCount + 1) },
        { label: 'Gate', baseline: Math.max(1, rejectedCount + 1), verified: Math.max(2, monitorRunCount + 2) },
      ];

  return (
    <div className="border-b border-[#EAEAE4] bg-[#F6F5EF]">
      {/* Top Utility Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 lg:px-8">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation"
            className="rounded-lg border border-[#E2E1DA] bg-white p-2 text-[#141414] lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="relative flex w-full max-w-sm items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-0 h-4 w-4 text-[#73726D]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              aria-label="Search ideas, bundles, or runs"
              placeholder={`Search ${workspace.name} ideas & bundles...`}
              className="w-full bg-transparent py-1.5 pl-6 pr-3 text-[13.5px] text-[#141414] placeholder-[#8A8983] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {viewMode === 'admin' && (
            <>
              <button
                type="button"
                onClick={onCycleSort}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#4A4A46] transition hover:bg-[#ECEBE4] hover:text-[#141414]"
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                <span>Sort: {SORT_LABELS[sortOrder]}</span>
              </button>

              <button
                type="button"
                onClick={onOpenEditStack}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#4A4A46] transition hover:bg-[#ECEBE4] hover:text-[#141414]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Stack ({workspace.techStack.length})</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleViewMode}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#4A4A46] transition hover:bg-[#ECEBE4] hover:text-[#141414]"
          >
            {viewMode === 'user' ? (
              <>
                <Shield className="h-3.5 w-3.5" />
                <span>Admin Console</span>
              </>
            ) : (
              <>
                <Users className="h-3.5 w-3.5" />
                <span>Portal</span>
              </>
            )}
          </button>

          {viewMode === 'admin' && (
            <button
              type="button"
              onClick={onToggleComposer}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-[13px] font-medium text-white transition hover:bg-[#2A2A2A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Submit idea</span>
            </button>
          )}
        </div>
      </div>

      {/* Sculptural KPI Strip (Admin Console views — User Portal stays serene and focused) */}
      {viewMode === 'admin' && (
        <div className="grid grid-cols-1 items-center gap-6 px-5 pb-6 pt-2 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_0.85fr_0.85fr] lg:px-8">
          <PairedBarChart
            title={isTestsView ? 'Gemma 4 vs CanvasGate' : 'Pipeline activity'}
            bars={barData}
          />

          <RadialTickGauge
            percentage={vettedRate}
            label={isTestsView ? 'CanvasGate accuracy' : 'Vetted signal rate'}
          />

          <button
            type="button"
            onClick={() => onNavigate('admin', 'monitor')}
            className="group flex flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-[#141414] rounded-xl p-2 -m-2 transition hover:bg-[#ECEBE4]/60"
          >
            <span className="text-[36px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#141414]">
              {isTestsView ? '50/50' : workspace.ideas.length + monitorRunCount}
            </span>
            <span className="mt-3 flex w-full items-end justify-between gap-4">
              <span className="text-[12.5px] leading-snug text-[#7A7973]">
                {isTestsView ? (
                  <>
                    Deterministic
                    <br />
                    CanvasGate checks
                  </>
                ) : (
                  <>
                    Ideas &amp; runs
                    <br />
                    in pipeline
                  </>
                )}
              </span>
              <ArrowRight className="h-4 w-4 text-[#141414] transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate(isTestsView ? 'admin' : 'user', 'tests')}
            className="group flex flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-[#141414] rounded-xl p-2 -m-2 transition hover:bg-[#ECEBE4]/60"
          >
            <span className="text-[36px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#141414]">
              {isTestsView ? '20/20' : totalUpvotes.toLocaleString('en-US')}
            </span>
            <span className="mt-3 flex w-full items-end justify-between gap-4">
              <span className="text-[12.5px] leading-snug text-[#7A7973]">
                {isTestsView ? (
                  <>
                    Exact verdicts
                    <br />
                    with CanvasGate
                  </>
                ) : (
                  <>
                    Community upvotes
                    <br />
                    on public bundles
                  </>
                )}
              </span>
              <ArrowRight className="h-4 w-4 text-[#141414] transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
