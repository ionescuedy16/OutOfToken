import {
  Box, Eye, Fullscreen, LayoutGrid, Map as MapIcon, Moon, PencilRuler, RotateCcw, Search, SlidersHorizontal, Sun, SunMoon, Square,
} from 'lucide-react';
import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Fallback2D, webglAvailable } from './components/digital-twin/Fallback2D';
import { GraphicsSettings } from './components/digital-twin/GraphicsSettings';
import { MapEditorPanel } from './components/digital-twin/MapEditor';
import { MapLegend } from './components/digital-twin/MapLegend';
import { ScenarioPanel } from './components/digital-twin/ScenarioPanel';
import { SimulationMetrics } from './components/digital-twin/SimulationMetrics';
import { SimulationTimeline } from './components/digital-twin/SimulationTimeline';
import { ZoneDetailsPanel } from './components/digital-twin/ZoneDetailsPanel';
import { disposeAllShared } from './lib/materials';
import { CATEGORY_LABEL } from './lib/simUtils';
import { useStore } from './state/store';

const NibiruScene = lazy(() => import('./components/digital-twin/NibiruScene'));

class SceneBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) { return { error: e.message }; }
  render() {
    if (this.state.error) return <Fallback2D reason={`3D view failed (${this.state.error}). Showing the simplified 2D map.`} />;
    return this.props.children;
  }
}

function ZoneSearch() {
  const zones = useStore((s) => s.layout.zones);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const results = useMemo(() => {
    const n = norm(q.trim());
    if (!n) return [];
    return zones.filter((z) => norm(`${z.name} ${z.legend ?? ''} ${CATEGORY_LABEL[z.category] ?? ''}`).includes(n)).slice(0, 8);
  }, [q, zones]);
  const go = (id: string) => {
    const s = useStore.getState();
    s.select(id);
    s.requestCamera({ kind: 'focus', zoneId: id });
    setQ(''); setOpen(false);
  };
  return (
    <div className="search">
      <Search size={14} />
      <input placeholder="Search zones (e.g. Arena, roată, Lidl)…" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) go(results[0].id); if (e.key === 'Escape') setOpen(false); }} />
      {open && results.length > 0 && (
        <ul className="search-results">
          {results.map((z) => (
            <li key={z.id} onMouseDown={() => go(z.id)}>{z.legend && <span className="poi-letter">{z.legend}</span>}{z.name}<span className="muted tiny">{CATEGORY_LABEL[z.category]}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function App() {
  const init = useStore((s) => s.init);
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

  useEffect(() => { init(); return () => disposeAllShared(); }, [init]);

  const cam = (kind: 'iso' | 'top' | 'ground' | 'reset') => useStore.getState().requestCamera({ kind });
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else rootRef.current?.requestFullscreen?.();
  };
  const cycleDay = () => useStore.setState({ dayMode: dayMode === 'auto' ? 'day' : dayMode === 'day' ? 'night' : 'auto' });

  return (
    <div className="app" ref={rootRef}>
      <header className="topbar">
        <div className="brand">
          <div className="logo"><span>CROWD</span>OS</div>
          <div className="brand-sub">NIBIRU Digital Twin · Costinești</div>
        </div>
        <ZoneSearch />
        <div className="toolbar">
          <div className="seg">
            <button onClick={() => cam('iso')} title="Isometric 3D view"><Box size={14} />3D</button>
            <button onClick={() => cam('top')} title="Top-down 2D view"><Square size={14} />Top</button>
            <button onClick={() => cam('ground')} title="Ground-level view (selected zone or Arena)"><Eye size={14} />Ground</button>
            <button onClick={() => cam('reset')} title="Reset camera"><RotateCcw size={14} /></button>
          </div>
          <button className="icon" onClick={cycleDay} title={`Lighting: ${dayMode}`}>{dayMode === 'auto' ? <SunMoon size={16} /> : dayMode === 'day' ? <Sun size={16} /> : <Moon size={16} />}</button>
          <button className={`icon ${force2D ? 'on' : ''}`} onClick={() => useStore.setState({ force2D: !force2D })} title="Simplified 2D map"><MapIcon size={16} /></button>
          <button className="icon" onClick={fullscreen} title="Fullscreen"><Fullscreen size={16} /></button>
          <button className={`btn ${rightPanel === 'scenario' ? 'on' : ''}`} onClick={() => useStore.setState({ rightPanel: rightPanel === 'scenario' ? null : 'scenario' })}><SlidersHorizontal size={14} />Scenarios</button>
          <button className={`btn ${editMode ? 'on' : ''}`} onClick={() => useStore.setState({ editMode: !editMode, rightPanel: !editMode ? 'editor' : null, editTool: 'select', pendingNode: null })}><PencilRuler size={14} />Edit Map</button>
          <GraphicsSettings />
        </div>
      </header>

      <div className="status-strip">
        <span className={`chip ${backendOnline ? 'ok' : backendOnline === false ? 'bad' : ''}`}>API {backendOnline ? 'online' : backendOnline === false ? 'offline' : '…'}</span>
        <span className="chip">{simSource === 'live' ? 'Live simulation' : simSource === 'cached' ? 'Cached reference simulation' : simSource === 'loading' ? 'Loading…' : 'No simulation'}</span>
        {sim && <span className="chip">{sim.params.population.toLocaleString()} attendees · seed {sim.params.seed}{sim.computeMs !== undefined ? ` · ${sim.computeMs} ms` : ''}</span>}
        {compare && <span className="chip accent">Comparing · showing {diffView ? 'B − A' : `Scenario ${viewScenario}`}</span>}
        {simError && <span className="chip warn">{simError}</span>}
        <span className="chip"><LayoutGrid size={11} /> {layoutName}{layoutDirty ? ' (modified)' : ''}</span>
      </div>

      <main className="main">
        <aside className="left">
          <SimulationMetrics />
          <MapLegend />
        </aside>
        <section className="viewport">
          {!gl || force2D ? (
            <Fallback2D reason={gl ? 'Simplified 2D map view.' : 'WebGL is unavailable on this device. Showing the simplified 2D map.'} />
          ) : (
            <SceneBoundary>
              <Suspense fallback={<div className="loading">Building NIBIRU…</div>}>
                <NibiruScene />
              </Suspense>
            </SceneBoundary>
          )}
          <div className="viewport-note">Approximate reconstruction from the official NIBIRU map 2026. Not a surveyed site plan.</div>
          {editMode && <div className="edit-banner"><PencilRuler size={13} /> Edit Map mode: changes affect a scenario copy only</div>}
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
        CROWDOS is a planning simulation. It is not a certified crowd-safety assessment or a live tracking system. All crowd movement shown is simulated, not real visitors.
      </footer>
    </div>
  );
}
