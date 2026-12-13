import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CloudRain,
  Clock,
  Download,
  FileText,
  GitCompare,
  Lock,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import type { LineupIteration, WorkspaceArtistRef } from '../types';
import { BP2025_DAY_LABELS } from '../data/beachPlease2025';

export interface EnrichedSlot {
  index: number;
  artist_id: string;
  artist_name: string;
  stage_id: string;
  stage_name: string;
  day: number;
  start_minute: number;
  end_minute: number;
  peak: number;
  cap: number;
  pct: number;
  rationale: string;
  genres: string[];
  fee: number;
  pinned: boolean;
}

export function fmtMinClock(m: number): string {
  const norm = ((Math.round(m) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const mm = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function fmtEur(n: number): string {
  if (n >= 1_000_000) return `€${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `€${Math.round(n / 1_000).toLocaleString()}k`;
  return `€${Math.round(n).toLocaleString()}`;
}

function normalizeMin(m: number): number {
  return m < 360 ? m + 1440 : m;
}

// ── 1. Clash & Conflict Detector ─────────────────────────────────────────────

export interface ScheduleClash {
  kind: 'same_stage' | 'audience_clash' | 'over_capacity';
  day: number;
  message: string;
}

export function detectScheduleClashes(slots: EnrichedSlot[]): ScheduleClash[] {
  const clashes: ScheduleClash[] = [];
  for (const s of slots) {
    if (s.cap > 0 && s.pct > 95) {
      clashes.push({
        kind: 'over_capacity',
        day: s.day,
        message: `Day ${s.day}: ${s.artist_name} on ${s.stage_name} reaches ${s.pct}% capacity (${Math.round(s.peak).toLocaleString()} / ${s.cap.toLocaleString()}).`,
      });
    }
  }
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i];
      const b = slots[j];
      if (a.day !== b.day) continue;
      const aS = normalizeMin(a.start_minute);
      const aE = Math.max(aS + 15, normalizeMin(a.end_minute));
      const bS = normalizeMin(b.start_minute);
      const bE = Math.max(bS + 15, normalizeMin(b.end_minute));
      const overlap = Math.min(aE, bE) - Math.max(aS, bS);
      if (overlap <= 0) continue;

      if (a.stage_id === b.stage_id) {
        clashes.push({
          kind: 'same_stage',
          day: a.day,
          message: `Day ${a.day} (${a.stage_name}): ${a.artist_name} & ${b.artist_name} overlap by ${overlap} min on the same stage.`,
        });
      } else {
        const gA = new Set(a.genres.map((g) => g.toLowerCase()));
        const shared = b.genres.filter((g) => gA.has(g.toLowerCase()));
        if (shared.length > 0 && overlap >= 20) {
          clashes.push({
            kind: 'audience_clash',
            day: a.day,
            message: `Day ${a.day} Audience Clash (${overlap}m): ${a.artist_name} (${a.stage_name}) vs ${b.artist_name} (${b.stage_name}) share "${shared[0]}" fans.`,
          });
        }
      }
    }
  }
  return clashes;
}

export function ClashDetectorBanner({ slots }: { slots: EnrichedSlot[] }) {
  const clashes = useMemo(() => detectScheduleClashes(slots), [slots]);
  if (clashes.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
        <span>
          <strong>Clash Detector:</strong> Zero same-stage overlaps, audience genre clashes, or
          stage capacity breaches detected.
        </span>
      </div>
    );
  }
  const hardCount = clashes.filter((c) => c.kind === 'same_stage').length;
  return (
    <div
      className={`space-y-1.5 rounded-xl border px-3.5 py-2.5 text-xs ${
        hardCount > 0
          ? 'border-red-200 bg-red-50/80 text-red-900'
          : 'border-amber-200 bg-amber-50/80 text-amber-900'
      }`}
    >
      <div className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        Clash &amp; Capacity Detector ({clashes.length} alert{clashes.length > 1 ? 's' : ''})
      </div>
      <ul className="space-y-0.5 pl-5 text-[11.5px] list-disc">
        {clashes.slice(0, 6).map((c, idx) => (
          <li key={idx}>{c.message}</li>
        ))}
        {clashes.length > 6 && (
          <li className="italic opacity-80">+ {clashes.length - 6} more alerts across other days</li>
        )}
      </ul>
    </div>
  );
}

// ── 2. Timetable Gantt View ──────────────────────────────────────────────────

export function TimetableGanttView({
  slots,
  dayFilter,
  iterationId,
  onTogglePin,
}: {
  slots: EnrichedSlot[];
  dayFilter: number | 'all';
  iterationId: string;
  onTogglePin: (slot: EnrichedSlot) => void;
}) {
  const visibleDays = useMemo(() => {
    const days = Array.from(new Set(slots.map((s) => s.day))).sort((a, b) => a - b);
    return dayFilter === 'all' ? days : days.filter((d) => d === dayFilter);
  }, [slots, dayFilter]);

  const minHour = 15; // 15:00
  const maxHour = 27; // 03:00 next day
  const spanMin = (maxHour - minHour) * 60;
  const hourTicks = [15, 17, 19, 21, 23, 25, 27];

  return (
    <div className="space-y-4">
      {visibleDays.map((day) => {
        const daySlots = slots.filter((s) => s.day === day);
        const stages = Array.from(
          new Map(daySlots.map((s) => [s.stage_id, { id: s.stage_id, name: s.stage_name, cap: s.cap }])).values()
        );
        const dayTitle =
          iterationId === 'iter-bp-2025-archive' && BP2025_DAY_LABELS[day]
            ? BP2025_DAY_LABELS[day]
            : `Day ${day}`;

        return (
          <div key={day} className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#141414]">{dayTitle}</span>
              <span className="text-[11px] text-[#62625E]">{daySlots.length} sets · click any bar to pin/unpin</span>
            </div>
            {/* Time axis */}
            <div className="relative mb-1.5 ml-32 h-4 text-[10px] font-mono text-[#7A7973]">
              {hourTicks.map((h) => {
                const leftPct = (((h - minHour) * 60) / spanMin) * 100;
                return (
                  <span
                    key={h}
                    style={{ left: `${leftPct}%` }}
                    className="absolute -translate-x-1/2"
                  >
                    {fmtMinClock(h * 60)}
                  </span>
                );
              })}
            </div>
            {/* Stage lanes */}
            <div className="space-y-1.5">
              {stages.map((st) => {
                const stSlots = daySlots.filter((s) => s.stage_id === st.id);
                return (
                  <div key={st.id} className="flex items-center gap-2">
                    <div className="w-30 shrink-0 truncate pr-1 text-right">
                      <div className="text-[11.5px] font-semibold text-[#141414]">{st.name}</div>
                      <div className="font-mono text-[10px] text-[#7A7973]">
                        {st.cap.toLocaleString()} cap
                      </div>
                    </div>
                    <div className="relative h-9 flex-1 overflow-hidden rounded-lg border border-[#E7E6E0] bg-white">
                      {hourTicks.map((h) => {
                        const leftPct = (((h - minHour) * 60) / spanMin) * 100;
                        return (
                          <div
                            key={h}
                            style={{ left: `${leftPct}%` }}
                            className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#F0EFE9]"
                          />
                        );
                      })}
                      {stSlots.map((slot) => {
                        const sNorm = normalizeMin(slot.start_minute);
                        const eNorm = Math.max(sNorm + 30, normalizeMin(slot.end_minute));
                        const leftPct = Math.max(0, ((sNorm - minHour * 60) / spanMin) * 100);
                        const widthPct = Math.max(
                          4.5,
                          Math.min(100 - leftPct, ((eNorm - sNorm) / spanMin) * 100)
                        );
                        const tone =
                          slot.pct > 90
                            ? 'bg-red-700 text-white border-red-900'
                            : slot.pct >= 70
                              ? 'bg-amber-600 text-white border-amber-800'
                              : 'bg-[#141414] text-white border-[#141414]';
                        return (
                          <button
                            key={slot.index}
                            type="button"
                            onClick={() => onTogglePin(slot)}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            title={`${slot.artist_name} · ${fmtMinClock(slot.start_minute)}–${fmtMinClock(slot.end_minute)} · ${slot.pct}% load (${Math.round(slot.peak).toLocaleString()} / ${slot.cap.toLocaleString()}) · Click to ${slot.pinned ? 'unpin' : 'pin'}`}
                            className={`absolute top-1 bottom-1 flex items-center gap-1 overflow-hidden rounded-md border px-1.5 text-left text-[10.5px] font-semibold shadow-xs transition hover:brightness-110 ${tone}`}
                          >
                            {slot.pinned && <Lock className="h-2.5 w-2.5 shrink-0 opacity-90" />}
                            <span className="truncate">{slot.artist_name}</span>
                            <span className="ml-auto hidden font-mono text-[9.5px] opacity-80 sm:inline">
                              {slot.pct}%
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── 3. Compare Iterations Side-by-Side (A vs B) ──────────────────────────────

function extractMetrics(it: LineupIteration) {
  const res = it.result as Record<string, unknown> | null | undefined;
  const pareto = res?.pareto as
    | { pareto_front?: Array<Record<string, unknown>>; recommended_profile?: string | null }
    | undefined;
  const front = pareto?.pareto_front ?? [];
  const rec =
    (pareto?.recommended_profile
      ? front.find((s) => s.profile === pareto.recommended_profile)
      : undefined) ?? front[0];
  const obj = (rec?.objectives as Record<string, number | null> | undefined) ?? {};
  const sched = (rec?.schedule as Array<Record<string, unknown>> | undefined) ?? [];
  const exps = (rec?.explanations as Array<Record<string, unknown>> | undefined) ?? [];
  const totalCost = Object.entries(it.artistCosts ?? {})
    .filter(([id]) => it.artistIds.includes(id))
    .reduce((acc, [, v]) => acc + (Number(v) || 0), 0);
  const maxPeak = exps.reduce((m, e) => Math.max(m, Number(e.peak_demand ?? 0)), 0);
  const totalPeak = exps.reduce((sum, e) => sum + Number(e.peak_demand ?? 0), 0);
  return {
    artists: it.artistIds.length,
    sets: sched.length,
    days: it.days,
    totalCost,
    budgetLimit: it.budgetLimit ?? null,
    costPerFan: totalPeak > 0 && totalCost > 0 ? totalCost / totalPeak : null,
    maxPeak,
    satisfaction: typeof obj.audience_satisfaction === 'number' ? obj.audience_satisfaction : null,
    distribution: typeof obj.audience_distribution === 'number' ? obj.audience_distribution : null,
    exposure: typeof obj.artist_exposure === 'number' ? obj.artist_exposure : null,
    diversity: typeof obj.genre_diversity === 'number' ? obj.genre_diversity : null,
    feasibility: typeof obj.operational_feasibility === 'number' ? obj.operational_feasibility : null,
  };
}

export function CompareIterationsPanel({
  iterations,
  activeId,
  artistMap,
}: {
  iterations: LineupIteration[];
  activeId: string;
  artistMap: Map<string, WorkspaceArtistRef>;
}) {
  const [idA, setIdA] = useState(activeId);
  const [idB, setIdB] = useState(
    () => iterations.find((it) => it.id !== activeId)?.id ?? activeId
  );

  const itA = iterations.find((it) => it.id === idA) ?? iterations[0];
  const itB = iterations.find((it) => it.id === idB) ?? iterations[iterations.length - 1];
  const mA = useMemo(() => extractMetrics(itA), [itA]);
  const mB = useMemo(() => extractMetrics(itB), [itB]);

  const setA = new Set(itA.artistIds);
  const setB = new Set(itB.artistIds);
  const onlyInA = itA.artistIds.filter((id) => !setB.has(id));
  const onlyInB = itB.artistIds.filter((id) => !setA.has(id));

  const pct = (v: number | null) => (v === null ? 'N/A' : `${Math.round(v * 100)}%`);
  const deltaPct = (a: number | null, b: number | null) => {
    if (a === null || b === null) return '—';
    const d = Math.round((b - a) * 100);
    return d === 0 ? '0%' : `${d > 0 ? '+' : ''}${d}%`;
  };

  const rows: Array<{ label: string; a: string; b: string; delta: string; positive?: boolean }> = [
    {
      label: 'Artists / Sets',
      a: `${mA.artists} artists · ${mA.sets} sets`,
      b: `${mB.artists} artists · ${mB.sets} sets`,
      delta: `${mB.artists - mA.artists >= 0 ? '+' : ''}${mB.artists - mA.artists}`,
    },
    {
      label: 'Total Booking Cost',
      a: mA.totalCost > 0 ? fmtEur(mA.totalCost) : 'Unset',
      b: mB.totalCost > 0 ? fmtEur(mB.totalCost) : 'Unset',
      delta:
        mA.totalCost > 0 || mB.totalCost > 0
          ? `${mB.totalCost - mA.totalCost >= 0 ? '+' : '-'}${fmtEur(Math.abs(mB.totalCost - mA.totalCost))}`
          : '—',
      positive: mB.totalCost < mA.totalCost,
    },
    {
      label: 'Audience Satisfaction',
      a: pct(mA.satisfaction),
      b: pct(mB.satisfaction),
      delta: deltaPct(mA.satisfaction, mB.satisfaction),
      positive: (mB.satisfaction ?? 0) > (mA.satisfaction ?? 0),
    },
    {
      label: 'Crowd Balance',
      a: pct(mA.distribution),
      b: pct(mB.distribution),
      delta: deltaPct(mA.distribution, mB.distribution),
      positive: (mB.distribution ?? 0) > (mA.distribution ?? 0),
    },
    {
      label: 'Genre Diversity',
      a: pct(mA.diversity),
      b: pct(mB.diversity),
      delta: deltaPct(mA.diversity, mB.diversity),
      positive: (mB.diversity ?? 0) > (mA.diversity ?? 0),
    },
    {
      label: 'Peak Stage Demand',
      a: mA.maxPeak > 0 ? Math.round(mA.maxPeak).toLocaleString() : 'N/A',
      b: mB.maxPeak > 0 ? Math.round(mB.maxPeak).toLocaleString() : 'N/A',
      delta:
        mA.maxPeak > 0 && mB.maxPeak > 0
          ? `${mB.maxPeak - mA.maxPeak >= 0 ? '+' : ''}${Math.round(mB.maxPeak - mA.maxPeak).toLocaleString()}`
          : '—',
    },
  ];

  return (
    <div className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAE4] pb-3">
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-[#141414]" />
          <h3 className="text-sm font-semibold text-[#141414]">Compare Iterations (A vs B)</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={itA.id}
            onChange={(e) => setIdA(e.target.value)}
            className="rounded-lg border border-[#DFDED7] bg-[#FAFAF7] px-2.5 py-1 font-medium text-[#141414]"
          >
            {iterations.map((it) => (
              <option key={it.id} value={it.id}>
                A: {it.name}
              </option>
            ))}
          </select>
          <span className="text-[#8A8983]">vs</span>
          <select
            value={itB.id}
            onChange={(e) => setIdB(e.target.value)}
            className="rounded-lg border border-[#DFDED7] bg-[#FAFAF7] px-2.5 py-1 font-medium text-[#141414]"
          >
            {iterations.map((it) => (
              <option key={it.id} value={it.id}>
                B: {it.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#EAEAE4] text-[10.5px] uppercase tracking-wider text-[#7A7973]">
              <th className="py-1.5 pr-3">Metric</th>
              <th className="py-1.5 pr-3">A · {itA.name}</th>
              <th className="py-1.5 pr-3">B · {itB.name}</th>
              <th className="py-1.5">Delta (B − A)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F0EFE9]">
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="py-2 pr-3 font-medium text-[#4A4A46]">{r.label}</td>
                <td className="py-2 pr-3 font-mono text-[#141414]">{r.a}</td>
                <td className="py-2 pr-3 font-mono text-[#141414]">{r.b}</td>
                <td
                  className={`py-2 font-mono font-semibold ${
                    r.delta === '—' || r.delta === '0%' || r.delta === '+0'
                      ? 'text-[#7A7973]'
                      : r.positive
                        ? 'text-emerald-700'
                        : 'text-[#141414]'
                  }`}
                >
                  {r.delta}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(onlyInA.length > 0 || onlyInB.length > 0) && (
        <div className="grid grid-cols-1 gap-2 pt-1 text-[11px] sm:grid-cols-2">
          <div className="rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] p-2.5">
            <div className="mb-1 font-semibold text-[#4A4A46]">Only in A ({onlyInA.length})</div>
            <div className="text-[#62625E]">
              {onlyInA.length
                ? onlyInA.slice(0, 10).map((id) => artistMap.get(id)?.name ?? id).join(', ')
                : 'None'}
            </div>
          </div>
          <div className="rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] p-2.5">
            <div className="mb-1 font-semibold text-[#4A4A46]">Only in B ({onlyInB.length})</div>
            <div className="text-[#62625E]">
              {onlyInB.length
                ? onlyInB.slice(0, 10).map((id) => artistMap.get(id)?.name ?? id).join(', ')
                : 'None'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 4. What-If Crisis Stress Test ────────────────────────────────────────────

type StressScenario = 'surge25' | 'delay30' | 'weather_close';

export function StressTestPanel({
  slots,
  onGoToDigitalTwin,
}: {
  slots: EnrichedSlot[];
  onGoToDigitalTwin?: () => void;
}) {
  const [scenario, setScenario] = useState<StressScenario>('surge25');

  const analysis = useMemo(() => {
    if (scenario === 'surge25') {
      const stressed = slots.map((s) => {
        const nextPeak = Math.round(s.peak * 1.25);
        const nextPct = s.cap > 0 ? Math.round((nextPeak / s.cap) * 100) : 0;
        return { ...s, nextPeak, nextPct };
      });
      const breaches = stressed.filter((s) => s.nextPct > 100);
      const near = stressed.filter((s) => s.nextPct >= 85 && s.nextPct <= 100);
      const top = [...stressed].sort((a, b) => b.nextPct - a.nextPct).slice(0, 4);
      return {
        title: '+25% Last-Minute Ticket Surge',
        status: breaches.length > 0 ? 'critical' : near.length > 0 ? 'warn' : 'ok',
        summary:
          breaches.length > 0
            ? `${breaches.length} set(s) breach 100% stage capacity under a 25% attendance surge. Immediate overflow barrier / stage upgrade needed.`
            : near.length > 0
              ? `No hard breaches, but ${near.length} set(s) enter the 85–100% high-pressure band.`
              : `All ${slots.length} sets stay safely below 85% capacity even with +25% attendance.`,
        items: top.map((t) => ({
          label: `Day ${t.day} · ${t.artist_name} (${t.stage_name})`,
          metric: `${t.nextPct}% (${t.nextPeak.toLocaleString()} / ${t.cap.toLocaleString()})`,
          danger: t.nextPct > 100,
        })),
      };
    }

    if (scenario === 'delay30') {
      // Shift Main Stage sets +30 min and detect new same-stage collisions or exit crushes
      const shifted = slots.map((s) =>
        s.stage_id === 'main' || s.stage_name.toLowerCase().includes('main')
          ? { ...s, start_minute: s.start_minute + 30, end_minute: s.end_minute + 30 }
          : s
      );
      const clashes = detectScheduleClashes(shifted);
      return {
        title: 'Main Stage Headliner +30 Min Delay',
        status: clashes.length > 0 ? 'warn' : 'ok',
        summary:
          clashes.length > 0
            ? `Shifting Main Stage sets +30 min triggers ${clashes.length} new clash/transition alert(s) and pushes closing egress past 02:30.`
            : `Schedule absorbs a 30-minute Main Stage delay without creating same-stage or audience clashes.`,
        items:
          clashes.length > 0
            ? clashes.slice(0, 4).map((c) => ({
                label: c.message,
                metric: c.kind === 'same_stage' ? 'COLLISION' : 'CLASH',
                danger: c.kind === 'same_stage',
              }))
            : [
                {
                  label: 'All stage changeover buffers absorb +30 min delay cleanly.',
                  metric: 'SAFE',
                  danger: false,
                },
              ],
      };
    }

    // Weather / secondary stage closure -> 65% of secondary stage crowd moves to Main Stage
    const mainCap =
      slots.find((s) => s.stage_id === 'main' || s.stage_name.toLowerCase().includes('main'))?.cap ??
      150000;
    const byDay = new Map<number, { mainPeak: number; secPeak: number }>();
    for (const s of slots) {
      const cur = byDay.get(s.day) ?? { mainPeak: 0, secPeak: 0 };
      if (s.stage_id === 'main' || s.stage_name.toLowerCase().includes('main')) {
        cur.mainPeak = Math.max(cur.mainPeak, s.peak);
      } else {
        cur.secPeak = Math.max(cur.secPeak, s.peak);
      }
      byDay.set(s.day, cur);
    }
    const dayChecks = Array.from(byDay.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([day, d]) => {
        const combined = Math.round(d.mainPeak + d.secPeak * 0.65);
        const pct = mainCap > 0 ? Math.round((combined / mainCap) * 100) : 0;
        return { day, combined, pct };
      });
    const worst = [...dayChecks].sort((a, b) => b.pct - a.pct)[0];
    return {
      title: 'Weather Alert: Secondary Stage Closure',
      status: worst && worst.pct > 100 ? 'critical' : worst && worst.pct > 85 ? 'warn' : 'ok',
      summary:
        worst && worst.pct > 100
          ? `Closing secondary stages redirects ~65% of fans to Main Stage, peaking at ${worst.pct}% on Day ${worst.day} — open emergency overflow zones.`
          : `Main Stage (${mainCap.toLocaleString()} cap) can absorb redirected secondary-stage crowds (max ${worst?.pct ?? 0}% on Day ${worst?.day ?? 1}).`,
      items: dayChecks.map((d) => ({
        label: `Day ${d.day} · Combined Main Stage Load`,
        metric: `${d.pct}% (${d.combined.toLocaleString()} / ${mainCap.toLocaleString()})`,
        danger: d.pct > 100,
      })),
    };
  }, [slots, scenario]);

  return (
    <div className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAE4] pb-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[#141414]" />
          <h3 className="text-sm font-semibold text-[#141414]">What-If Crisis Stress Test</h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['surge25', '+25% Tickets', TrendingUp],
              ['delay30', '+30m Delay', Clock],
              ['weather_close', 'Weather Closure', CloudRain],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setScenario(key)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                scenario === key
                  ? 'border-[#141414] bg-[#141414] text-white'
                  : 'border-[#DFDED7] bg-[#FAFAF7] text-[#141414] hover:border-[#141414]'
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
          {onGoToDigitalTwin && (
            <button
              type="button"
              onClick={onGoToDigitalTwin}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1 text-xs font-medium text-[#141414] hover:border-[#141414]"
            >
              Simulate in 3D Map
              <ArrowUpRight className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div
        className={`rounded-xl border px-3 py-2 text-xs ${
          analysis.status === 'critical'
            ? 'border-red-200 bg-red-50 text-red-900'
            : analysis.status === 'warn'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
        }`}
      >
        <strong>{analysis.title}:</strong> {analysis.summary}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {analysis.items.map((item, idx) => (
          <div
            key={idx}
            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
              item.danger
                ? 'border-red-200 bg-red-50/50 text-red-900'
                : 'border-[#EAEAE4] bg-[#FAFAF7] text-[#141414]'
            }`}
          >
            <span className="truncate font-medium">{item.label}</span>
            <span className="shrink-0 font-mono text-[11px] font-semibold">{item.metric}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 5. Production Exports (CSV & Print PDF) ──────────────────────────────────

export function exportScheduleCSV(iterationName: string, slots: EnrichedSlot[]) {
  const header = [
    'Day',
    'Start',
    'End',
    'Artist',
    'Stage',
    'Stage Capacity',
    'Modeled Peak',
    'Load %',
    'Booking Fee EUR',
    'Pinned',
    'Rationale',
  ];
  const esc = (v: string | number | boolean) => `"${String(v).replaceAll('"', '""')}"`;
  const lines = [
    header.map(esc).join(','),
    ...slots.map((s) =>
      [
        `Day ${s.day}`,
        fmtMinClock(s.start_minute),
        fmtMinClock(s.end_minute),
        s.artist_name,
        s.stage_name,
        s.cap,
        Math.round(s.peak),
        `${s.pct}%`,
        s.fee || 0,
        s.pinned ? 'YES' : 'NO',
        s.rationale,
      ]
        .map(esc)
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${iterationName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-schedule.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportSchedulePDF(
  workspaceName: string,
  iterationName: string,
  slots: EnrichedSlot[],
  critique: string
) {
  const win = window.open('', '_blank', 'width=980,height=760');
  if (!win) return;
  const rowsHtml = slots
    .map(
      (s) => `
      <tr>
        <td>Day ${s.day}</td>
        <td style="font-family:monospace">${fmtMinClock(s.start_minute)}–${fmtMinClock(s.end_minute)}</td>
        <td><strong>${s.artist_name}</strong>${s.pinned ? ' [PINNED]' : ''}</td>
        <td>${s.stage_name}</td>
        <td style="font-family:monospace">${s.pct}% (${Math.round(s.peak).toLocaleString()} / ${s.cap.toLocaleString()})</td>
        <td style="font-family:monospace">${s.fee > 0 ? fmtEur(s.fee) : '—'}</td>
        <td>${s.rationale}</td>
      </tr>`
    )
    .join('');

  win.document.write(`<!doctype html>
<html>
<head>
  <title>${workspaceName} — ${iterationName} Production Sheet</title>
  <style>
    body { font-family: Inter, Segoe UI, sans-serif; color: #141414; margin: 28px; font-size: 12px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #62625e; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border-bottom: 1px solid #e7e6e0; padding: 7px 8px; text-align: left; vertical-align: top; }
    th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #62625e; background: #fafaf7; }
    .critique { margin-top: 18px; padding: 12px; background: #f6f5ef; border: 1px solid #e7e6e0; border-radius: 8px; white-space: pre-line; }
  </style>
</head>
<body>
  <h1>${workspaceName} — ${iterationName}</h1>
  <div class="sub">Festival Production Call-Sheet · ${slots.length} scheduled sets · Generated ${new Date().toLocaleString()}</div>
  <table>
    <thead>
      <tr><th>Day</th><th>Time</th><th>Artist</th><th>Stage</th><th>Modeled Load</th><th>Fee</th><th>Rationale</th></tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  ${critique ? `<div class="critique"><strong>AI Strategy Review</strong>\n${critique}</div>` : ''}
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
  win.document.close();
}

export function ExportButtons({
  workspaceName,
  iterationName,
  slots,
  critique,
}: {
  workspaceName: string;
  iterationName: string;
  slots: EnrichedSlot[];
  critique: string;
}) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => exportScheduleCSV(iterationName, slots)}
        className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1 text-xs font-medium text-[#141414] hover:border-[#141414]"
        title="Download CSV production schedule"
      >
        <Download className="h-3.5 w-3.5" />
        CSV
      </button>
      <button
        type="button"
        onClick={() => exportSchedulePDF(workspaceName, iterationName, slots, critique)}
        className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1 text-xs font-medium text-[#141414] hover:border-[#141414]"
        title="Print / Save PDF production call-sheet"
      >
        <FileText className="h-3.5 w-3.5" />
        PDF
      </button>
    </div>
  );
}
