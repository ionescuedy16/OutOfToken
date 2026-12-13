import {
  ArrowUpRight,
  Box,
  CalendarSync,
  Eye,
  Fullscreen,
  LayoutGrid,
  Map as MapIcon,
  Moon,
  Music,
  PanelLeft,
  PencilRuler,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Sun,
  SunMoon,
} from 'lucide-react';
import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import '../digital-twin/nibiru-twin.css';
import { Fallback2D, webglAvailable } from '../digital-twin/components/Fallback2D';
import { GraphicsSettings } from '../digital-twin/components/GraphicsSettings';
import { MapEditorPanel } from '../digital-twin/components/MapEditor';
import { MapLegend } from '../digital-twin/components/MapLegend';
import { ScenarioPanel } from '../digital-twin/components/ScenarioPanel';
import { SimulationMetrics } from '../digital-twin/components/SimulationMetrics';
import { SimulationTimeline } from '../digital-twin/components/SimulationTimeline';
import { ZoneDetailsPanel } from '../digital-twin/components/ZoneDetailsPanel';
import { disposeAllShared } from '../digital-twin/lib/materials';
import { CATEGORY_LABEL, relStep } from '../digital-twin/lib/simUtils';
import type { Lineup, Performance as TwinPerformance } from '../digital-twin/lib/types';
import { SAMPLE_LINEUP, useStore } from '../digital-twin/state/store';
import type { LineupIteration, WorkspaceArtistRef, WorkspaceFestivalLab } from '../types';
import {
  BEACH_PLEASE_2025_ARTISTS,
  BP2025_DAY_LABELS,
  buildBeachPlease2025Iteration,
} from '../data/beachPlease2025';

const NibiruScene = lazy(() => import('../digital-twin/components/NibiruScene'));

const NIBIRU_STAGES = ['arena', 'center_stage', 'piateta'] as const;
const NIBIRU_STAGE_LABELS: Record<string, string> = {
  arena: 'Arena',
  center_stage: 'Center Stage',
  piateta: 'Piațeta',
};

interface DigitalTwinTabProps {
  workspaceName: string;
  lab: WorkspaceFestivalLab;
  onSelectIteration?: (iterationId: string) => void;
  onGoToOptimizer?: () => void;
}

class SceneBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { error: e.message };
  }
  render() {
    if (this.state.error) {
      return (
        <Fallback2D
          reason={`3D view failed (${this.state.error}). Showing the simplified 2D map.`}
        />
      );
    }
    return this.props.children;
  }
}

function ZoneSearch() {
  const zones = useStore((s) => s.layout.zones);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const results = useMemo(() => {
    const n = norm(q.trim());
    if (!n) return [];
    return zones
      .filter((z) =>
        norm(`${z.name} ${z.legend ?? ''} ${CATEGORY_LABEL[z.category] ?? ''}`).includes(n)
      )
      .slice(0, 8);
  }, [q, zones]);

  const go = (id: string) => {
    const s = useStore.getState();
    s.select(id);
    s.requestCamera({ kind: 'focus', zoneId: id });
    setQ('');
    setOpen(false);
  };

  return (
    <div className="search">
      <Search size={14} />
      <input
        placeholder="Search zones (Arena, Center Stage, Piațeta, roată)…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results[0]) go(results[0].id);
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && results.length > 0 && (
        <ul className="search-results">
          {results.map((z) => (
            <li key={z.id} onMouseDown={() => go(z.id)}>
              {z.legend && <span className="poi-letter">{z.legend}</span>}
              {z.name}
              <span className="muted tiny">{CATEGORY_LABEL[z.category]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function fmtClock(minutes: number): string {
  const norm = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function clampSimClock(startMin: number, endMin: number, slotIndex = 0): { start: string; end: string } {
  // Simulation window runs 17:00 (1020) -> 03:00 (180 + 1440 = 1620)
  let s = startMin < 300 ? startMin + 1440 : startMin;
  let e = endMin <= startMin ? endMin + 1440 : endMin;
  const dur = Math.max(45, Math.min(120, e - s));
  // Afternoon optimizer slots (< 18:30) map to realistic evening prime-time slots (19:30+)
  if (s < 18 * 60 + 30) {
    s = 19 * 60 + 30 + (slotIndex % 4) * 60;
    e = s + dur;
  }
  s = Math.max(1020, Math.min(1560, s));
  e = Math.max(s + 30, Math.min(1620, e));
  return { start: fmtClock(s), end: fmtClock(e) };
}

function mapStageToNibiru(rawStage: string, stageMap: Map<string, string>): string {
  const norm = rawStage.toLowerCase();
  if (norm.includes('main') || norm.includes('arena')) return 'arena';
  if (norm.includes('essence') || norm.includes('2') || norm.includes('center')) return 'center_stage';
  if (norm.includes('3') || norm.includes('piat') || norm.includes('piaț')) return 'piateta';
  if (!stageMap.has(rawStage)) {
    stageMap.set(rawStage, NIBIRU_STAGES[stageMap.size % NIBIRU_STAGES.length]);
  }
  return stageMap.get(rawStage)!;
}

function buildLineupFromIteration(
  workspaceName: string,
  iteration: LineupIteration,
  artistMap: Map<string, WorkspaceArtistRef>,
  selectedDay: number | 'all' = 'all'
): { lineup: Lineup; mode: 'optimized' | 'selected'; availableDays: number[] } | null {
  const rawResult = iteration.result as Record<string, unknown> | null | undefined;
  const paretoObj = rawResult?.pareto as
    | { pareto_front?: Array<Record<string, unknown>>; recommended_profile?: string | null }
    | undefined;
  const paretoFront = paretoObj?.pareto_front ?? [];
  const recSol =
    (paretoObj?.recommended_profile
      ? paretoFront.find((s) => s.profile === paretoObj.recommended_profile)
      : undefined) ?? paretoFront[0];
  const rawSchedule =
    (recSol?.schedule as Array<Record<string, unknown>> | undefined) ??
    (rawResult?.schedule as Array<Record<string, unknown>> | undefined);
  const rawExplanations =
    (recSol?.explanations as Array<Record<string, unknown>> | undefined) ?? [];
  const explanationByArtist = new Map<string, Record<string, unknown>>();
  for (const ex of rawExplanations) {
    if (ex.performance_id) explanationByArtist.set(String(ex.performance_id), ex);
    if (ex.artist_id) explanationByArtist.set(String(ex.artist_id), ex);
  }

  if (Array.isArray(rawSchedule) && rawSchedule.length > 0) {
    const availableDays = Array.from(
      new Set(rawSchedule.map((s) => Math.max(1, Number(s.day ?? 1))))
    ).sort((a, b) => a - b);

    const filteredSchedule =
      selectedDay === 'all'
        ? rawSchedule
        : rawSchedule.filter((s) => Math.max(1, Number(s.day ?? 1)) === selectedDay);

    const activeSchedule = filteredSchedule.length > 0 ? filteredSchedule : rawSchedule;
    const stageMap = new Map<string, string>();
    // Track occupied [startMin, endMin] per stage to guarantee ZERO same-stage overlaps
    const occupiedByStage = new Map<string, Array<[number, number]>>();
    const CHANGEOVER_MIN = 20;

    const placeWithoutOverlap = (
      stageId: string,
      desiredStart: number,
      dur: number
    ): { start: string; end: string } => {
      const intervals = occupiedByStage.get(stageId) ?? [];
      let s = desiredStart;
      // Keep within 18:30 (1110) .. 02:30 (1590)
      if (s < 18 * 60 + 30) s = 19 * 60;
      const overlaps = (candS: number, candE: number) =>
        intervals.some(([a, b]) => candS < b + CHANGEOVER_MIN && candE + CHANGEOVER_MIN > a);

      let guard = 0;
      while (overlaps(s, s + dur) && guard < 24) {
        // Jump right past the first conflicting interval
        const blocker = intervals.find(([a, b]) => s < b + CHANGEOVER_MIN && s + dur + CHANGEOVER_MIN > a);
        s = blocker ? blocker[1] + CHANGEOVER_MIN : s + 30;
        if (s + dur > 1620) {
          // Wrap back to 17:30 if late night is full
          s = 17 * 60 + 30;
        }
        guard++;
      }
      const clampedS = Math.max(1020, Math.min(1560, s));
      const clampedE = Math.max(clampedS + 30, Math.min(1620, clampedS + dur));
      intervals.push([clampedS, clampedE]);
      intervals.sort((a, b) => a[0] - b[0]);
      occupiedByStage.set(stageId, intervals);
      return { start: fmtClock(clampedS), end: fmtClock(clampedE) };
    };

    const sortedSchedule = [...activeSchedule].sort(
      (a, b) =>
        Number(a.day ?? 1) - Number(b.day ?? 1) ||
        Number(a.start_minute ?? 0) - Number(b.start_minute ?? 0)
    );

    const mapped: TwinPerformance[] = sortedSchedule.slice(0, 30).map((slot, idx) => {
      const rawStage = String(slot.stage_name ?? slot.stage_id ?? `stage_${idx % 3}`);
      const stageId = mapStageToNibiru(rawStage, stageMap);
      const rawStart = Number(slot.start_minute ?? 1200 + idx * 60);
      const rawEnd = Number(slot.end_minute ?? rawStart + 50);
      const normStart = rawStart < 300 ? rawStart + 1440 : rawStart;
      const normEnd = rawEnd <= normStart ? rawEnd + 1440 : rawEnd;
      const dur = Math.max(45, Math.min(120, normEnd - normStart));
      const { start, end } = placeWithoutOverlap(stageId, normStart, dur);
      const ex =
        explanationByArtist.get(String(slot.performance_id ?? '')) ??
        explanationByArtist.get(String(slot.artist_id ?? ''));
      const artistRef = artistMap.get(String(slot.artist_id ?? ''));
      const peak = Number(
        slot.peak_crowd ?? ex?.peak_demand ?? slot.mean_crowd ?? ex?.expected_demand ?? 0
      );
      const popularity =
        peak > 0
          ? Math.max(35, Math.min(98, Math.round((peak / 32000) * 100)))
          : Math.max(55, 92 - idx * 8);
      return {
        id: `opt_${iteration.id}_${selectedDay}_${idx + 1}`,
        artist: String(
          slot.artist_name ??
            ex?.artist_name ??
            artistRef?.name ??
            slot.artist_id ??
            `Artist ${idx + 1}`
        ).slice(0, 80),
        stageId,
        start,
        end,
        popularity,
        genre: artistRef?.genres?.[0] ?? 'festival',
      };
    });
    return {
      mode: 'optimized',
      availableDays,
      lineup: {
        id: `bp-opt-${iteration.id}-${selectedDay}`,
        name: `${workspaceName} · ${iteration.name}${selectedDay === 'all' ? ' (All Days)' : ` (Day ${selectedDay})`}`,
        provenance: 'SIMULATED',
        note: 'Auto-synced from Pareto Lineup Optimizer onto NIBIRU stages (collision-free).',
        performances: mapped,
      },
    };
  }

  // Fallback: map selected artists from this iteration even before optimization is run
  if (iteration.artistIds.length > 0) {
    const resolved = iteration.artistIds.map(
      (id) => artistMap.get(id) ?? { id, name: id, country: 'RO', genres: [] as string[], addedAt: '' }
    );

    // Stagger evening slots so headliner peaks at 22:00 on Arena, others fill earlier/parallel slots
    const defaultSlots: Array<{ stageId: string; startMin: number; endMin: number }> = [
      { stageId: 'arena', startMin: 22 * 60, endMin: 23 * 60 + 20 },
      { stageId: 'arena', startMin: 20 * 60 + 15, endMin: 21 * 60 + 25 },
      { stageId: 'center_stage', startMin: 21 * 60, endMin: 22 * 60 },
      { stageId: 'piateta', startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 },
      { stageId: 'center_stage', startMin: 23 * 60, endMin: 24 * 60 },
      { stageId: 'piateta', startMin: 22 * 60 + 15, endMin: 23 * 60 + 15 },
    ];

    const mapped: TwinPerformance[] = resolved.slice(0, 12).map((artist, idx) => {
      const slot = defaultSlots[idx % defaultSlots.length];
      const { start, end } = clampSimClock(slot.startMin, slot.endMin, idx);
      return {
        id: `sel_${iteration.id}_${idx + 1}`,
        artist: artist.name.slice(0, 80),
        stageId: slot.stageId,
        start,
        end,
        popularity: Math.max(52, 92 - idx * 8),
        genre: artist.genres?.[0] ?? 'festival',
      };
    });

    return {
      mode: 'selected',
      availableDays: [1],
      lineup: {
        id: `bp-sel-${iteration.id}`,
        name: `${workspaceName} · ${iteration.name} (Draft Lineup)`,
        provenance: 'SIMULATED',
        note: 'Auto-synced from selected workspace artists onto NIBIRU stages.',
        performances: mapped,
      },
    };
  }

  return null;
}

export function DigitalTwinTab({
  workspaceName,
  lab,
  onSelectIteration,
  onGoToOptimizer,
}: DigitalTwinTabProps) {
  const init = useStore((s) => s.init);
  const runSimulation = useStore((s) => s.runSimulation);
  const rightPanel = useStore((s) => s.rightPanel);
  const editMode = useStore((s) => s.editMode);
  const dayMode = useStore((s) => s.dayMode);
  const simSource = useStore((s) => s.simSource);
  const simError = useStore((s) => s.simError);
  const simBusy = useStore((s) => s.simBusy);
  const backendOnline = useStore((s) => s.backendOnline);
  const sim = useStore((s) => s.activeSim());
  const lineup = useStore((s) => s.lineup);
  const compare = useStore((s) => s.compare);
  const force2D = useStore((s) => s.force2D);
  const viewScenario = useStore((s) => s.viewScenario);
  const diffView = useStore((s) => s.diffView);
  const layoutName = useStore((s) => s.layout.name);
  const layoutDirty = useStore((s) => s.layoutDirty);
  const rootRef = useRef<HTMLDivElement>(null);
  const [gl] = useState(() => webglAvailable());
  const [showSidebar, setShowSidebar] = useState(true);
  const [useSample, setUseSample] = useState(false);
  const [useBP2025, setUseBP2025] = useState(false);
  const [selectedDay, setSelectedDay] = useState<number>(1);
  const lastSyncSig = useRef<string>('');

  const bp2025Iteration = useMemo(() => buildBeachPlease2025Iteration(), []);

  const artistMap = useMemo(() => {
    const map = new Map<string, WorkspaceArtistRef>(lab.researchedArtists.map((a) => [a.id, a]));
    for (const a of BEACH_PLEASE_2025_ARTISTS) {
      if (!map.has(a.id)) map.set(a.id, a);
    }
    return map;
  }, [lab.researchedArtists]);

  const activeIteration = useBP2025
    ? bp2025Iteration
    : lab.iterations.find((it) => it.id === lab.activeIterationId) ?? lab.iterations[0];

  const builtLineup = useMemo(
    () =>
      activeIteration
        ? buildLineupFromIteration(workspaceName, activeIteration, artistMap, selectedDay)
        : null,
    [workspaceName, activeIteration, artistMap, selectedDay]
  );

  // If the current selectedDay doesn't exist in this iteration's schedule, snap to its first available day
  useEffect(() => {
    if (!builtLineup || builtLineup.availableDays.length === 0) return;
    if (!builtLineup.availableDays.includes(selectedDay)) {
      setSelectedDay(builtLineup.availableDays[0]);
    }
  }, [builtLineup, selectedDay]);

  const syncLineupToMap = useCallback(
    (target: { lineup: Lineup; mode: 'optimized' | 'selected' } | null, forceSample = false) => {
      if (forceSample || !target) {
        const sampleCopy = JSON.parse(JSON.stringify(SAMPLE_LINEUP)) as Lineup;
        useStore.setState({ lineup: sampleCopy, lineupDirty: false });
        void runSimulation({ lineup: sampleCopy });
        return;
      }
      useStore.setState({ lineup: target.lineup, lineupDirty: true });
      void runSimulation({ lineup: target.lineup });
      // Jump playhead to mid-set of the first synced performance so crowd is actively on-site
      const first = target.lineup.performances[0];
      if (first) {
        const startMin = useStore.getState().activeSim()?.startMinute ?? 17 * 60;
        const step = Math.max(30, relStep(first.start, startMin) + 25);
        useStore.getState().setTime(step);
      }
    },
    [runSimulation]
  );

  useEffect(() => {
    void init();
    return () => {
      useStore.setState({ playing: false });
      disposeAllShared();
    };
  }, [init]);

  // Auto-sync active workspace iteration lineup onto the 3D map whenever iteration or optimization changes
  useEffect(() => {
    if (useSample || !builtLineup) return;
    const sig = JSON.stringify({
      id: builtLineup.lineup.id,
      mode: builtLineup.mode,
      perfs: builtLineup.lineup.performances.map((p) => `${p.artist}:${p.stageId}:${p.start}-${p.end}:${p.popularity}`),
    });
    if (sig === lastSyncSig.current) return;
    lastSyncSig.current = sig;
    syncLineupToMap(builtLineup);
  }, [builtLineup, useSample, syncLineupToMap]);

  const cam = (kind: 'iso' | 'top' | 'ground' | 'reset') =>
    useStore.getState().requestCamera({ kind });
  const focusStage = (zoneId: string, perfStart?: string) => {
    const st = useStore.getState();
    st.select(zoneId);
    st.requestCamera({ kind: 'focus', zoneId });
    if (perfStart) {
      const startMin = st.activeSim()?.startMinute ?? 17 * 60;
      st.setTime(Math.max(0, relStep(perfStart, startMin) + 10));
    }
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };
  const cycleDay = () =>
    useStore.setState({
      dayMode: dayMode === 'auto' ? 'day' : dayMode === 'day' ? 'night' : 'auto',
    });

  return (
    <div className="space-y-3">
      {/* Boundle Native Header + Lineup Connection Bar */}
      <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-[#141414]">
                NIBIRU 3D Digital Twin
              </h2>
              <span className="rounded-md border border-[#DFDED7] bg-[#F6F5EF] px-2 py-0.5 text-[11px] font-semibold text-[#4A4A46]">
                {workspaceName} · Costinești
              </span>
              {!useSample && builtLineup && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  <CalendarSync className="h-3 w-3" />
                  {builtLineup.mode === 'optimized'
                    ? 'Synced with Optimizer'
                    : 'Synced Draft Lineup'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#62625E]">
              Live 3D crowd-flow simulation synced with your workspace lineup iterations. Click any
              artist below to fly directly to their stage &amp; set time.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onGoToOptimizer && (
              <button
                type="button"
                onClick={onGoToOptimizer}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDED7] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
              >
                Edit Lineup in Optimizer
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Iteration Switcher */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#EAEAE4] pt-3">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
            Lineup Source:
          </span>
          {lab.iterations.map((it) => {
            const active = !useSample && !useBP2025 && it.id === activeIteration?.id;
            const hasOpt = Boolean(it.result);
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => {
                  setUseSample(false);
                  setUseBP2025(false);
                  lastSyncSig.current = '';
                  onSelectIteration?.(it.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#141414] hover:border-[#141414]'
                }`}
              >
                <span>{it.name}</span>
                <span
                  className={`rounded px-1 font-mono text-[10px] ${
                    active ? 'bg-white/20 text-white' : 'bg-[#EAEAE4] text-[#52524E]'
                  }`}
                >
                  {it.artistIds.length}
                </span>
                {hasOpt && (
                  <span
                    className={`text-[10px] ${active ? 'text-emerald-300' : 'text-emerald-700'}`}
                  >
                    • Opt
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setUseSample(false);
              setUseBP2025(true);
              setSelectedDay(4); // Default to Sat Jul 12 (A$AP Rocky · Lil Baby) peak night
              lastSyncSig.current = '';
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition ${
              useBP2025
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#DFDED7] bg-[#F6F5EF] text-[#141414] hover:border-[#141414]'
            }`}
          >
            <span>Beach, Please! 2025</span>
            <span
              className={`rounded px-1 font-mono text-[10px] ${
                useBP2025 ? 'bg-white/20 text-white' : 'bg-[#EAEAE4] text-[#52524E]'
              }`}
            >
              5d
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setUseSample(true);
              setUseBP2025(false);
              syncLineupToMap(null, true);
            }}
            className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1 text-xs font-medium transition ${
              useSample
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#62625E] hover:border-[#141414] hover:text-[#141414]'
            }`}
          >
            NIBIRU Sample
          </button>

          {!useSample && builtLineup && builtLineup.availableDays.length > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
                Simulate Day:
              </span>
              {builtLineup.availableDays.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    lastSyncSig.current = '';
                    setSelectedDay(d);
                  }}
                  title={
                    (useBP2025 || activeIteration?.id === 'iter-bp-2025-archive') &&
                    BP2025_DAY_LABELS[d]
                      ? BP2025_DAY_LABELS[d]
                      : `Day ${d}`
                  }
                  className={`rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                    selectedDay === d
                      ? 'border-[#141414] bg-[#141414] text-white'
                      : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#4A4A46] hover:border-[#141414]'
                  }`}
                >
                  {(useBP2025 || activeIteration?.id === 'iter-bp-2025-archive') &&
                  BP2025_DAY_LABELS[d]
                    ? BP2025_DAY_LABELS[d].split(' (')[0]
                    : `Day ${d}`}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Clickable Active Lineup Strip */}
        {lineup.performances.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#7A7973]">
              <Music className="h-3 w-3" />
              On 3D Stages:
            </span>
            {lineup.performances.slice(0, 8).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => focusStage(p.stageId, p.start)}
                title={`Fly to ${NIBIRU_STAGE_LABELS[p.stageId] ?? p.stageId} at ${p.start}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E6E0] bg-[#FAFAF7] px-2.5 py-1 text-[11.5px] text-[#141414] transition hover:border-[#141414] hover:bg-white"
              >
                <span className="font-semibold">{p.artist}</span>
                <span className="text-[#8A8983]">·</span>
                <span className="text-[#52524E]">{NIBIRU_STAGE_LABELS[p.stageId] ?? p.stageId}</span>
                <span className="font-mono text-[10.5px] text-[#7A7973]">
                  {p.start}–{p.end}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive 3D Map Container */}
      <div className="nibiru-twin-root h-[calc(100vh-220px)] min-h-[700px] overflow-hidden rounded-2xl border border-[#E7E6E0] shadow-xs">
        <div className="app" ref={rootRef}>
          <header className="topbar">
            <button
              type="button"
              className={`icon ${showSidebar ? 'on' : ''}`}
              onClick={() => setShowSidebar((v) => !v)}
              title={showSidebar ? 'Hide metrics & layers sidebar' : 'Show metrics & layers sidebar'}
            >
              <PanelLeft size={16} />
            </button>
            <ZoneSearch />
            <div className="toolbar">
              <div className="seg">
                <button type="button" onClick={() => cam('iso')} title="Isometric 3D view">
                  <Box size={14} />
                  3D
                </button>
                <button type="button" onClick={() => cam('top')} title="Top-down 2D view">
                  <Square size={14} />
                  Top
                </button>
                <button
                  type="button"
                  onClick={() => cam('ground')}
                  title="Ground-level view (selected zone or Arena)"
                >
                  <Eye size={14} />
                  Ground
                </button>
                <button type="button" onClick={() => cam('reset')} title="Reset camera">
                  <RotateCcw size={14} />
                </button>
              </div>
              <button
                type="button"
                className="icon"
                onClick={cycleDay}
                title={`Lighting: ${dayMode}`}
              >
                {dayMode === 'auto' ? (
                  <SunMoon size={16} />
                ) : dayMode === 'day' ? (
                  <Sun size={16} />
                ) : (
                  <Moon size={16} />
                )}
              </button>
              <button
                type="button"
                className={`icon ${force2D ? 'on' : ''}`}
                onClick={() => useStore.setState({ force2D: !force2D })}
                title="Simplified 2D map"
              >
                <MapIcon size={16} />
              </button>
              <button type="button" className="icon" onClick={fullscreen} title="Fullscreen">
                <Fullscreen size={16} />
              </button>
              <button
                type="button"
                className={`btn ${rightPanel === 'scenario' ? 'on' : ''}`}
                onClick={() =>
                  useStore.setState({ rightPanel: rightPanel === 'scenario' ? null : 'scenario' })
                }
              >
                <SlidersHorizontal size={14} />
                Scenarios
              </button>
              <button
                type="button"
                className={`btn ${editMode ? 'on' : ''}`}
                onClick={() =>
                  useStore.setState({
                    editMode: !editMode,
                    rightPanel: !editMode ? 'editor' : null,
                    editTool: 'select',
                    pendingNode: null,
                  })
                }
              >
                <PencilRuler size={14} />
                Edit Map
              </button>
              <GraphicsSettings />
            </div>
          </header>

          <div className="status-strip">
            <span className={`chip ${backendOnline ? 'ok' : backendOnline === false ? 'bad' : ''}`}>
              API {backendOnline ? 'online' : backendOnline === false ? 'offline' : '…'}
            </span>
            <span className="chip">
              {simBusy
                ? 'Simulating lineup…'
                : simSource === 'live'
                  ? 'Live simulation'
                  : simSource === 'cached'
                    ? 'Cached reference'
                    : simSource === 'loading'
                      ? 'Loading…'
                      : 'No simulation'}
            </span>
            {sim && (
              <span className="chip">
                {sim.params.population.toLocaleString()} attendees · {lineup.performances.length}{' '}
                sets
                {sim.computeMs !== undefined ? ` · ${sim.computeMs} ms` : ''}
              </span>
            )}
            {compare && (
              <span className="chip accent">
                Comparing · showing {diffView ? 'B − A' : `Scenario ${viewScenario}`}
              </span>
            )}
            {simError && <span className="chip warn">{simError}</span>}
            <span className="chip">
              <LayoutGrid size={11} /> {layoutName}
              {layoutDirty ? ' (modified)' : ''}
            </span>
          </div>

          <main className={`main ${showSidebar ? '' : 'sidebar-collapsed'}`}>
            {showSidebar && (
              <aside className="left">
                <SimulationMetrics />
                <MapLegend />
              </aside>
            )}
            <section className="viewport">
              {!gl || force2D ? (
                <Fallback2D
                  reason={
                    gl
                      ? 'Simplified 2D map view.'
                      : 'WebGL is unavailable on this device. Showing the simplified 2D map.'
                  }
                />
              ) : (
                <SceneBoundary>
                  <Suspense fallback={<div className="loading">Building NIBIRU…</div>}>
                    <NibiruScene />
                  </Suspense>
                </SceneBoundary>
              )}

              {/* Quick Stage Camera Overlay */}
              <div className="viewport-stages">
                <button type="button" onClick={() => cam('reset')}>
                  Overview
                </button>
                {NIBIRU_STAGES.map((sid) => (
                  <button key={sid} type="button" onClick={() => focusStage(sid)}>
                    {NIBIRU_STAGE_LABELS[sid]}
                  </button>
                ))}
              </div>

              <div className="viewport-note">
                Approximate reconstruction from the official NIBIRU map 2026 · Drag to orbit, scroll
                to zoom
              </div>
              {editMode && (
                <div className="edit-banner">
                  <PencilRuler size={13} /> Edit Map mode: changes affect a scenario copy only
                </div>
              )}
            </section>
            {rightPanel && (
              <aside className="right">
                {rightPanel === 'zone' && <ZoneDetailsPanel />}
                {rightPanel === 'scenario' && <ScenarioPanel />}
                {rightPanel === 'editor' && <MapEditorPanel />}
              </aside>
            )}
          </main>
          <SimulationTimeline />
        </div>
      </div>
    </div>
  );
}
