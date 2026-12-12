import {
  Box,
  CalendarSync,
  Eye,
  Fullscreen,
  LayoutGrid,
  Map as MapIcon,
  Moon,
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
import { CATEGORY_LABEL } from '../digital-twin/lib/simUtils';
import type { Lineup, Performance as TwinPerformance } from '../digital-twin/lib/types';
import { SAMPLE_LINEUP, useStore } from '../digital-twin/state/store';
import type { WorkspaceFestivalLab } from '../types';

const NibiruScene = lazy(() => import('../digital-twin/components/NibiruScene'));

const NIBIRU_STAGES = ['arena', 'center_stage', 'piateta'] as const;

interface DigitalTwinTabProps {
  workspaceName: string;
  lab: WorkspaceFestivalLab;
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
        placeholder="Search zones (e.g. Arena, roată, Lidl)…"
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

function clampSimClock(startMin: number, endMin: number): { start: string; end: string } {
  // Simulation window runs 17:00 (1020) -> 03:00 (180 + 1440 = 1620)
  let s = startMin < 300 ? startMin + 1440 : startMin;
  let e = endMin <= startMin ? endMin + 1440 : endMin;
  if (e < 1020) {
    s += 1440;
    e += 1440;
  }
  s = Math.max(1020, Math.min(1560, s));
  e = Math.max(s + 30, Math.min(1620, e));
  return { start: fmtClock(s), end: fmtClock(e) };
}

export function DigitalTwinTab({ workspaceName, lab }: DigitalTwinTabProps) {
  const init = useStore((s) => s.init);
  const runSimulation = useStore((s) => s.runSimulation);
  const rightPanel = useStore((s) => s.rightPanel);
  const editMode = useStore((s) => s.editMode);
  const dayMode = useStore((s) => s.dayMode);
  const simSource = useStore((s) => s.simSource);
  const simError = useStore((s) => s.simError);
  const backendOnline = useStore((s) => s.backendOnline);
  const sim = useStore((s) => s.activeSim());
  const compare = useStore((s) => s.compare);
  const force2D = useStore((s) => s.force2D);
  const viewScenario = useStore((s) => s.viewScenario);
  const diffView = useStore((s) => s.diffView);
  const layoutName = useStore((s) => s.layout.name);
  const layoutDirty = useStore((s) => s.layoutDirty);
  const rootRef = useRef<HTMLDivElement>(null);
  const [gl] = useState(() => webglAvailable());

  useEffect(() => {
    void init();
    return () => {
      useStore.setState({ playing: false });
      disposeAllShared();
    };
  }, [init]);

  const activeIteration =
    lab.iterations.find((it) => it.id === lab.activeIterationId) ?? lab.iterations[0];
  const rawResult = activeIteration?.result as Record<string, unknown> | null | undefined;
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
  const hasOptimizedSchedule = Array.isArray(rawSchedule) && rawSchedule.length > 0;

  const handleSyncFromOptimizer = () => {
    if (!hasOptimizedSchedule || !rawSchedule) return;
    const stageMap = new Map<string, string>();
    const mapped: TwinPerformance[] = rawSchedule.slice(0, 12).map((slot, idx) => {
      const rawStage = String(slot.stage_id ?? slot.stage_name ?? `stage_${idx % 3}`);
      if (!stageMap.has(rawStage)) {
        stageMap.set(rawStage, NIBIRU_STAGES[stageMap.size % NIBIRU_STAGES.length]);
      }
      const stageId = stageMap.get(rawStage)!;
      const startMin = Number(slot.start_minute ?? 1260);
      const endMin = Number(slot.end_minute ?? startMin + 60);
      const { start, end } = clampSimClock(startMin, endMin);
      const ex =
        explanationByArtist.get(String(slot.performance_id ?? '')) ??
        explanationByArtist.get(String(slot.artist_id ?? ''));
      const peak = Number(
        slot.peak_crowd ?? ex?.peak_demand ?? slot.mean_crowd ?? ex?.expected_demand ?? 15000
      );
      const popularity = Math.max(25, Math.min(98, Math.round((peak / 40000) * 100)));
      return {
        id: `opt_${idx + 1}`,
        artist: String(
          slot.artist_name ?? ex?.artist_name ?? slot.artist_id ?? `Artist ${idx + 1}`
        ).slice(0, 80),
        stageId,
        start,
        end,
        popularity,
        genre: 'festival',
      };
    });

    const syncedLineup: Lineup = {
      id: `bp-${activeIteration.id}`,
      name: `${workspaceName} · ${activeIteration.name}`,
      provenance: 'SIMULATED',
      note: 'Synced from Beach, Please! Lineup Optimizer onto NIBIRU stages.',
      performances: mapped.length > 0 ? mapped : SAMPLE_LINEUP.performances,
    };
    useStore.setState({ lineup: syncedLineup, lineupDirty: true });
    void runSimulation({ lineup: syncedLineup });
  };

  const cam = (kind: 'iso' | 'top' | 'ground' | 'reset') =>
    useStore.getState().requestCamera({ kind });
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#141414]">
            NIBIRU 3D Digital Twin <span className="text-[#8A8983]">(plus)</span>
          </h2>
          <p className="text-xs text-[#62625E]">
            Interactive 3D crowd-flow &amp; stage simulation for {workspaceName} · Costinești
          </p>
        </div>
        <div className="flex items-center gap-2">
          {hasOptimizedSchedule && (
            <button
              type="button"
              onClick={handleSyncFromOptimizer}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDED7] bg-[#F6F5EF] px-3 py-1.5 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
            >
              <CalendarSync className="h-3.5 w-3.5" />
              Load Optimizer Lineup ({activeIteration?.name})
            </button>
          )}
        </div>
      </div>

      <div className="nibiru-twin-root h-[calc(100vh-190px)] min-h-[680px] overflow-hidden rounded-2xl border border-[#EAEAE4] shadow-sm">
        <div className="app" ref={rootRef}>
          <header className="topbar">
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
              {simSource === 'live'
                ? 'Live simulation'
                : simSource === 'cached'
                  ? 'Cached reference simulation'
                  : simSource === 'loading'
                    ? 'Loading…'
                    : 'No simulation'}
            </span>
            {sim && (
              <span className="chip">
                {sim.params.population.toLocaleString()} attendees · seed {sim.params.seed}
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

          <main className="main">
            <aside className="left">
              <SimulationMetrics />
              <MapLegend />
            </aside>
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
              <div className="viewport-note">
                Approximate reconstruction from the official NIBIRU map 2026. Not a surveyed site
                plan.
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
          <footer className="notice">
            CROWDOS is a planning simulation. It is not a certified crowd-safety assessment or a
            live tracking system. All crowd movement shown is simulated, not real visitors.
          </footer>
        </div>
      </div>
    </div>
  );
}
