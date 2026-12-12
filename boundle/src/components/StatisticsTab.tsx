import { ArrowRight, BarChart3, Lock } from 'lucide-react';
import type { AdminRole, Workspace } from '../types';
import type { AdminTab } from './Header';

interface StatisticsTabProps {
  workspace: Workspace;
  adminRole: AdminRole;
  monitorRunCount: number;
  onNavigate: (tab: AdminTab) => void;
}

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
        className="h-[118px] w-[216px] overflow-visible"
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
  const maxVal = Math.max(4, ...bars.flatMap((b) => [b.baseline, b.verified]));
  const chartHeight = 76;

  return (
    <div className="min-w-[215px]">
      <div className="mb-2 text-[13px] font-medium text-[#141414]">{title}</div>
      <svg
        viewBox="0 0 230 102"
        className="h-[110px] w-full max-w-[260px]"
        role="img"
        aria-label={title}
      >
        <defs>
          <pattern
            id="stats-diag-hatch"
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
              <rect
                x={groupX}
                y={82 - hBase}
                width="13"
                height={hBase}
                rx="3.5"
                fill="url(#stats-diag-hatch)"
              />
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

export function StatisticsTab({
  workspace,
  adminRole,
  monitorRunCount,
  onNavigate,
}: StatisticsTabProps) {
  const departments = workspace.departments?.length
    ? workspace.departments
    : ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar'];
  const isDeptAdmin = adminRole.kind === 'departmentAdmin';
  const scopedDepts =
    isDeptAdmin && adminRole.kind === 'departmentAdmin'
      ? Array.from(new Set([adminRole.department, 'Other']))
      : departments;

  const scopedIdeas = isDeptAdmin
    ? workspace.ideas.filter((i) => scopedDepts.includes(i.department || departments[0]))
    : workspace.ideas;
  const scopedBundles = isDeptAdmin
    ? workspace.bundles.filter((b) => scopedDepts.includes(b.department || departments[0]))
    : workspace.bundles;

  const pendingCount = scopedIdeas.filter((i) => i.status === 'pending').length;
  const bundledIdeasCount = scopedIdeas.filter((i) => i.status === 'bundled').length;
  const rejectedCount = scopedIdeas.filter((i) => i.status === 'rejected').length;
  const draftBundlesCount = scopedBundles.filter((b) => !b.isPublic).length;
  const publicBundlesCount = scopedBundles.filter((b) => b.isPublic).length;
  const totalUpvotes = scopedBundles.reduce((sum, b) => sum + b.upvotes, 0);

  const vettedRate =
    scopedIdeas.length > 0
      ? Math.round(((bundledIdeasCount + pendingCount) / scopedIdeas.length) * 100)
      : 100;

  const barData = [
    { label: 'Pend', baseline: Math.max(1, pendingCount + 1), verified: Math.max(1, pendingCount) },
    { label: 'Bund', baseline: Math.max(1, Math.ceil(bundledIdeasCount * 0.7)), verified: Math.max(1, bundledIdeasCount) },
    { label: 'Draft', baseline: Math.max(1, draftBundlesCount + 1), verified: Math.max(1, draftBundlesCount) },
    { label: 'Pub', baseline: Math.max(1, publicBundlesCount), verified: Math.max(2, publicBundlesCount + 1) },
    { label: 'Gate', baseline: Math.max(1, rejectedCount + 1), verified: Math.max(2, monitorRunCount + 2) },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[#141414]" />
            <h1 className="text-[17px] font-semibold tracking-[-0.02em] text-[#141414]">
              Statistici Pipeline · {workspace.name}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-[#62625E]">
            Vizibil exclusiv pentru Admin Suprem și Admini de Departament.
          </p>
        </div>

        {isDeptAdmin && adminRole.kind === 'departmentAdmin' && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#141414] px-3 py-1 text-xs font-semibold text-white">
            <Lock className="h-3 w-3" />
            Filtrat pe {adminRole.department} + Other
          </span>
        )}
      </div>

      {/* Main Sculptural KPI Band (moved here for Admins only) */}
      <section className="rounded-2xl border border-[#EAEAE4] bg-[#F6F5EF] p-6">
        <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_0.85fr_0.85fr]">
          <PairedBarChart title="Pipeline activity" bars={barData} />

          <RadialTickGauge percentage={vettedRate} label="Vetted signal rate" />

          <button
            type="button"
            onClick={() => onNavigate('monitor')}
            className="group flex flex-col items-start rounded-xl p-2 text-left transition hover:bg-[#ECEBE4]/60 focus-visible:outline-2 focus-visible:outline-[#141414]"
          >
            <span className="text-[36px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#141414]">
              {scopedIdeas.length + monitorRunCount}
            </span>
            <span className="mt-3 flex w-full items-end justify-between gap-4">
              <span className="text-[12.5px] leading-snug text-[#7A7973]">
                Ideas &amp; runs
                <br />
                in pipeline
              </span>
              <ArrowRight className="h-4 w-4 text-[#141414] transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('graph')}
            className="group flex flex-col items-start rounded-xl p-2 text-left transition hover:bg-[#ECEBE4]/60 focus-visible:outline-2 focus-visible:outline-[#141414]"
          >
            <span className="text-[36px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#141414]">
              {totalUpvotes.toLocaleString('en-US')}
            </span>
            <span className="mt-3 flex w-full items-end justify-between gap-4">
              <span className="text-[12.5px] leading-snug text-[#7A7973]">
                Team &amp; mobile votes
                <br />
                across bundles
              </span>
              <ArrowRight className="h-4 w-4 text-[#141414] transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
        </div>
      </section>

      {/* Department Breakdown Table */}
      <section className="rounded-2xl border border-[#EAEAE4] bg-white p-5">
        <h2 className="text-[14px] font-semibold text-[#141414]">
          Distribuție pe departamente
        </h2>
        <p className="mt-0.5 text-xs text-[#7A7973]">
          Idei brute, draft-uri, bundle-uri publicate și voturi pe fiecare departament.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#EAEAE4] text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
                <th className="py-2.5 pr-4">Departament</th>
                <th className="px-3 py-2.5 text-right">Pending</th>
                <th className="px-3 py-2.5 text-right">Bundled</th>
                <th className="px-3 py-2.5 text-right">Rejected</th>
                <th className="px-3 py-2.5 text-right">Drafts</th>
                <th className="px-3 py-2.5 text-right">Public</th>
                <th className="pl-3 py-2.5 text-right">Voturi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EFE9]">
              {scopedDepts.map((dept) => {
                const dIdeas = workspace.ideas.filter(
                  (i) => (i.department || departments[0]) === dept
                );
                const dBundles = workspace.bundles.filter(
                  (b) => (b.department || departments[0]) === dept
                );
                const votes = dBundles.reduce((s, b) => s + b.upvotes, 0);
                return (
                  <tr key={dept} className="hover:bg-[#FAFAF7]">
                    <td className="py-2.5 pr-4 font-semibold text-[#141414]">{dept}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[#52524E]">
                      {dIdeas.filter((i) => i.status === 'pending').length}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[#52524E]">
                      {dIdeas.filter((i) => i.status === 'bundled').length}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[#52524E]">
                      {dIdeas.filter((i) => i.status === 'rejected').length}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[#52524E]">
                      {dBundles.filter((b) => !b.isPublic).length}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium text-[#141414]">
                      {dBundles.filter((b) => b.isPublic).length}
                    </td>
                    <td className="pl-3 py-2.5 text-right tabular-nums font-semibold text-[#141414]">
                      {votes}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
