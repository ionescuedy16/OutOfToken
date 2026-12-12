import { GitCompare, ListMusic, Play, RotateCcw, Sparkles, Trash2, Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { clockLabel, fmtInt, parseClock, relStep } from '../../lib/simUtils';
import type { CompareResult, Lineup, OptimizeResult, Performance, SimResult } from '../../lib/types';
import { SAMPLE_LINEUP, useStore } from '../../state/store';
import { Prov } from './Prov';

const fmtClock = (m: number) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String((((m % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;

function shiftPerf(l: Lineup, id: string, newStart: string): Lineup {
  return {
    ...l,
    performances: l.performances.map((p) => {
      if (p.id !== id) return p;
      const dur = (((parseClock(p.end) - parseClock(p.start)) % 1440) + 1440) % 1440 || 60;
      return { ...p, start: newStart, end: fmtClock(parseClock(newStart) + dur) };
    }),
  };
}

const layoutBody = () => {
  const s = useStore.getState();
  return s.layout.id === 'reference' && !s.layoutDirty ? null : { id: s.layout.id, name: s.layout.name, zones: s.layout.zones, pathways: s.layout.pathways };
};

export function ScenarioPanel() {
  const [tab, setTab] = useState<'lineup' | 'compare'>('lineup');
  return (
    <div className="panel-body">
      <div className="seg">
        <button className={tab === 'lineup' ? 'on' : ''} onClick={() => setTab('lineup')}><ListMusic size={14} /> Lineup</button>
        <button className={tab === 'compare' ? 'on' : ''} onClick={() => setTab('compare')}><GitCompare size={14} /> Compare & optimise</button>
      </div>
      {tab === 'lineup' ? <LineupEditor /> : <CompareView />}
    </div>
  );
}

function LineupEditor() {
  const lineup = useStore((s) => s.lineup);
  const dirty = useStore((s) => s.lineupDirty);
  const busy = useStore((s) => s.simBusy);
  const online = useStore((s) => s.backendOnline);
  const params = useStore((s) => s.params);
  const zones = useStore((s) => s.layout.zones);
  const stageOptions = zones.filter((z) => ['stage', 'venue', 'bar'].includes(z.category) && z.simulated);
  const set = (perfs: Performance[]) => useStore.setState({ lineup: { ...lineup, performances: perfs }, lineupDirty: true });
  const upd = (id: string, patch: Partial<Performance>) => set(lineup.performances.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const sorted = [...lineup.performances].sort((a, b) => a.stageId.localeCompare(b.stageId) || relStep(a.start, 1020) - relStep(b.start, 1020));
  return (
    <div className="stack">
      <p className="tiny muted">{SAMPLE_LINEUP.note} <Prov s="SIMULATED" /></p>
      <div className="grid2">
        <label>Attendees (simulation parameter)<input type="number" min={1000} max={60000} step={500} value={params.population} onChange={(e) => useStore.setState({ params: { ...params, population: Math.max(1000, Math.min(60000, +e.target.value || 1000)) }, lineupDirty: true })} /></label>
        <label>Random seed<input type="number" min={0} value={params.seed} onChange={(e) => useStore.setState({ params: { ...params, seed: Math.max(0, Math.floor(+e.target.value || 0)) }, lineupDirty: true })} /></label>
      </div>
      <div className="lineup">
        {sorted.map((p) => (
          <div key={p.id} className="lrow">
            <input className="lartist" value={p.artist} onChange={(e) => upd(p.id, { artist: e.target.value.slice(0, 80) })} />
            <select value={p.stageId} onChange={(e) => upd(p.id, { stageId: e.target.value })}>
              {stageOptions.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
            <input type="time" value={p.start} onChange={(e) => e.target.value && upd(p.id, { start: e.target.value })} />
            <input type="time" value={p.end} onChange={(e) => e.target.value && upd(p.id, { end: e.target.value })} />
            <label className="pop" title="Popularity 0–100 (simulation input)"><input type="range" min={0} max={100} value={p.popularity} onChange={(e) => upd(p.id, { popularity: +e.target.value })} /><span>{p.popularity}</span></label>
            <button className="icon danger" title="Remove" onClick={() => set(lineup.performances.filter((q) => q.id !== p.id))}><Trash2 size={13} /></button>
          </div>
        ))}
      </div>
      <div className="row gap">
        <button className="btn" onClick={() => set([...lineup.performances, { id: `u${Date.now().toString(36)}`, artist: 'New artist', stageId: 'center_stage', start: '18:00', end: '19:00', popularity: 50 }])}><Plus size={13} /> Add performance</button>
        <button className="btn" onClick={() => useStore.setState({ lineup: JSON.parse(JSON.stringify(SAMPLE_LINEUP)), lineupDirty: true })}><RotateCcw size={13} /> Sample lineup</button>
      </div>
      <button className="btn primary" disabled={busy || online === false} onClick={() => useStore.getState().runSimulation()}>
        <Play size={14} /> {busy ? 'Simulating…' : dirty ? 'Apply changes & re-simulate' : 'Re-simulate'}
      </button>
      {online === false && <p className="warn small">CROWDOS API offline: lineup changes need the API. The map shows the cached reference simulation.</p>}
    </div>
  );
}

function CompareView() {
  const s = useStore();
  const lineupA = s.lineup;
  const [b, setB] = useState<Lineup>(() => s.lineupB ?? shiftPerf(lineupA, 'p4', '23:00'));
  const [perfId, setPerfId] = useState('p4');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [opt, setOpt] = useState<OptimizeResult | null>(null);
  const [optBusy, setOptBusy] = useState(false);
  const perfB = b.performances.find((p) => p.id === perfId);
  const perfA = lineupA.performances.find((p) => p.id === perfId);
  const diffs = b.performances.filter((pb) => {
    const pa = lineupA.performances.find((q) => q.id === pb.id);
    return !pa || pa.start !== pb.start || pa.stageId !== pb.stageId || pa.popularity !== pb.popularity;
  });

  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const layout = layoutBody();
      const res = await api.compare({ lineup: lineupA, layout, params: s.params }, { lineup: b, layout, params: s.params }, 'Scenario A', 'Scenario B');
      useStore.setState({ compare: res, lineupB: b, viewScenario: 'B' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const optimize = async () => {
    setOptBusy(true); setErr(null);
    try {
      setOpt(await api.optimize({ lineup: lineupA, layout: layoutBody(), params: s.params, performanceId: perfId, stepMinutes: 30 }));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setOptBusy(false); }
  };

  return (
    <div className="stack">
      <p className="tiny muted">Scenario A is the current lineup. Scenario B is a copy you modify. Both use the same seed and layout, so differences come from the schedule.</p>
      <div className="card">
        <div className="card-title">Scenario B change</div>
        <div className="grid2">
          <label>Performance<select value={perfId} onChange={(e) => setPerfId(e.target.value)}>
            {lineupA.performances.map((p) => <option key={p.id} value={p.id}>{p.artist}</option>)}
          </select></label>
          <label>B start time (A: {perfA?.start ?? '–'})<input type="time" value={perfB?.start ?? ''} onChange={(e) => e.target.value && setB(shiftPerf(b, perfId, e.target.value))} /></label>
          <label>B popularity (A: {perfA?.popularity ?? '–'})<input type="range" min={0} max={100} value={perfB?.popularity ?? 50} onChange={(e) => setB({ ...b, performances: b.performances.map((p) => (p.id === perfId ? { ...p, popularity: +e.target.value } : p)) })} /></label>
          <label>B stage<select value={perfB?.stageId} onChange={(e) => setB({ ...b, performances: b.performances.map((p) => (p.id === perfId ? { ...p, stageId: e.target.value } : p)) })}>
            {Array.from(new Set(lineupA.performances.map((p) => p.stageId))).map((id) => <option key={id} value={id}>{id}</option>)}
          </select></label>
        </div>
        <div className="tiny">
          {diffs.length ? diffs.map((d) => <div key={d.id}>B: <b>{d.artist}</b> {d.stageId} {d.start}–{d.end} · pop {d.popularity}</div>) : <span className="muted">No differences yet.</span>}
        </div>
        <div className="row gap">
          <button className="btn primary" disabled={busy || s.backendOnline === false} onClick={run}><GitCompare size={14} /> {busy ? 'Comparing…' : 'Run comparison'}</button>
          <button className="btn" onClick={() => setB(JSON.parse(JSON.stringify(lineupA)))}><RotateCcw size={13} /> Reset B</button>
        </div>
      </div>

      <div className="card">
        <div className="card-title"><Sparkles size={14} /> Lineup optimiser</div>
        <p className="tiny muted">Simulates every 30-minute slot for the selected performance (keeping stage bookings) and ranks them by simulated congestion and waiting.</p>
        <button className="btn" disabled={optBusy || s.backendOnline === false} onClick={optimize}>{optBusy ? 'Searching slots…' : `Find best slot for ${perfA?.artist ?? ''}`}</button>
        {opt && (
          <table className="tbl">
            <thead><tr><th>Slot</th><th>Score</th><th>Cong. min</th><th>Avg wait</th><th>Attend.</th><th /></tr></thead>
            <tbody>
              {opt.candidates.slice(0, 6).map((c) => (
                <tr key={c.start} className={c.current ? 'cur' : ''}>
                  <td>{c.start}{c.current ? ' (A)' : ''}</td><td>{c.score}</td><td>{c.congestedZoneMinutes}</td><td>{c.avgWaitMin}</td><td>{fmtInt(c.meanAttendance)}</td>
                  <td><button className="btn tiny" onClick={() => setB(shiftPerf(lineupA, opt.performanceId, c.start))}>Use as B</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {opt && <p className="tiny muted">{opt.objective}</p>}
      </div>
      {err && <p className="warn small">{err}</p>}
      {s.backendOnline === false && <p className="warn small">Scenario comparison requires the CROWDOS API.</p>}
      {s.compare && <CompareResults res={s.compare} />}
    </div>
  );
}

function CompareResults({ res }: { res: CompareResult }) {
  const view = useStore((s) => s.viewScenario);
  const diffView = useStore((s) => s.diffView);
  const step = useStore((s) => Math.floor(s.time));
  const [stage, setStage] = useState(res.a.stages[0] ?? 'arena');
  const rows: [string, string, (r: SimResult) => number, number][] = [
    ['Peak on site', 'peakInside', (r) => r.summary.peakInside, 0],
    ['Congested zone-min', 'congestedZoneMinutes', (r) => r.summary.congestedZoneMinutes, 0],
    ['Critical zone-min', 'criticalZoneMinutes', (r) => r.summary.criticalZoneMinutes, 0],
    ['Avg wait (min)', 'avgWaitMin', (r) => r.summary.avgWaitMin, 2],
    ['Max wait (min)', 'maxWaitMin', (r) => r.summary.maxWaitMin, 1],
    ['Zone-to-zone moves', 'totalZoneMoves', (r) => r.summary.totalZoneMoves, 0],
  ];
  const zoneName = (id: string) => res.a.zones.find((z) => z.id === id)?.name ?? id;
  const topDiff = [...res.zoneDiff].sort((x, y) => Math.abs(y.peakDelta) - Math.abs(x.peakDelta)).slice(0, 6);
  return (
    <div className="card">
      <div className="card-title">Comparison results <Prov s="SIMULATED" /></div>
      <div className="seg small">
        <button className={view === 'A' && !diffView ? 'on' : ''} onClick={() => useStore.setState({ viewScenario: 'A', diffView: false })}>Show A</button>
        <button className={view === 'B' && !diffView ? 'on' : ''} onClick={() => useStore.setState({ viewScenario: 'B', diffView: false })}>Show B</button>
        <button className={diffView ? 'on' : ''} onClick={() => useStore.setState({ diffView: true, viewScenario: 'B' })}>Difference map</button>
        <button onClick={() => useStore.setState({ compare: null, diffView: false, viewScenario: 'A' })}><X size={12} /> Exit</button>
      </div>
      {diffView && <p className="tiny"><span style={{ color: '#ef4444' }}>■</span> more people in B · <span style={{ color: '#3b82f6' }}>■</span> fewer people in B (at current time, relative to capacity)</p>}
      <table className="tbl">
        <thead><tr><th>Metric</th><th>A</th><th>B</th><th>Δ</th></tr></thead>
        <tbody>
          {rows.map(([label, k, f, dp]) => {
            const d = res.diff[k] ?? f(res.b) - f(res.a);
            return <tr key={k}><td>{label}</td><td>{f(res.a).toFixed(dp)}</td><td>{f(res.b).toFixed(dp)}</td><td className={d > 0 ? 'up' : d < 0 ? 'down' : ''}>{d > 0 ? '+' : ''}{d.toFixed(dp)}</td></tr>;
          })}
        </tbody>
      </table>
      <div className="small"><b>Stage occupancy over time</b>
        <select value={stage} onChange={(e) => setStage(e.target.value)} className="inline">{res.a.stages.map((id) => <option key={id} value={id}>{zoneName(id)}</option>)}</select>
      </div>
      <DualChart a={res.a} b={res.b} zoneId={stage} step={step} />
      <table className="tbl">
        <thead><tr><th>Performance</th><th>A mean / peak</th><th>B mean / peak</th></tr></thead>
        <tbody>
          {res.a.summary.performances.map((pa) => {
            const pb = res.b.summary.performances.find((q) => q.id === pa.id);
            return <tr key={pa.id}><td>{pa.artist}<div className="tiny muted">{pa.start} → {pb?.start}</div></td><td>{fmtInt(pa.meanAttendance)} / {fmtInt(pa.peakAttendance)}</td><td>{pb ? `${fmtInt(pb.meanAttendance)} / ${fmtInt(pb.peakAttendance)}` : '–'}</td></tr>;
          })}
        </tbody>
      </table>
      <div className="small"><b>Largest peak changes</b></div>
      <table className="tbl">
        <tbody>
          {topDiff.map((z) => <tr key={z.id}><td>{zoneName(z.id)}</td><td>{fmtInt(z.peakA)} → {fmtInt(z.peakB)}</td><td className={z.peakDelta > 0 ? 'up' : 'down'}>{z.peakDelta > 0 ? '+' : ''}{fmtInt(z.peakDelta)}</td><td className="tiny">wait {z.maxWaitDelta > 0 ? '+' : ''}{z.maxWaitDelta}m</td></tr>)}
        </tbody>
      </table>
      <MovesDiff res={res} />
    </div>
  );
}

function MovesDiff({ res }: { res: CompareResult }) {
  const rows = useMemo(() => {
    const key = (m: { from: string; to: string }) => `${m.from}→${m.to}`;
    const a = new Map(res.a.summary.movesByCategory.map((m) => [key(m), m.count]));
    const b = new Map(res.b.summary.movesByCategory.map((m) => [key(m), m.count]));
    const keys = Array.from(new Set([...a.keys(), ...b.keys()]));
    return keys.map((k) => ({ k, a: a.get(k) ?? 0, b: b.get(k) ?? 0 })).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a)).slice(0, 6);
  }, [res]);
  return (
    <>
      <div className="small"><b>Movement between zone types</b> (whole evening)</div>
      <table className="tbl">
        <tbody>{rows.map((r) => <tr key={r.k}><td>{r.k}</td><td>{fmtInt(r.a)}</td><td>{fmtInt(r.b)}</td><td className={r.b > r.a ? 'up' : 'down'}>{r.b - r.a > 0 ? '+' : ''}{fmtInt(r.b - r.a)}</td></tr>)}</tbody>
      </table>
    </>
  );
}

function DualChart({ a, b, zoneId, step }: { a: SimResult; b: SimResult; zoneId: string; step: number }) {
  const ia = a.zones.findIndex((z) => z.id === zoneId);
  const ib = b.zones.findIndex((z) => z.id === zoneId);
  const sa = ia >= 0 ? a.frames.occ.map((r) => r[ia]) : [];
  const sb = ib >= 0 ? b.frames.occ.map((r) => r[ib]) : [];
  const W = 300, H = 80;
  const max = Math.max(1, ...sa, ...sb);
  const line = (s: number[]) => s.filter((_, i) => i % 3 === 0).map((v, i, arr) => `${((i / Math.max(1, arr.length - 1)) * W).toFixed(1)},${(H - (v / max) * (H - 6) - 3).toFixed(1)}`).join(' ');
  const n = Math.max(sa.length, sb.length);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" preserveAspectRatio="none">
        <polyline points={line(sa)} fill="none" stroke="#22d3ee" strokeWidth={1.6} />
        <polyline points={line(sb)} fill="none" stroke="#e879f9" strokeWidth={1.6} />
        <line x1={(step / Math.max(1, n - 1)) * W} x2={(step / Math.max(1, n - 1)) * W} y1={0} y2={H} stroke="#fff" strokeOpacity={0.4} />
      </svg>
      <div className="spark-axis"><span><i className="dot" style={{ background: '#22d3ee' }} />A</span><span>{clockLabel(a.startMinute, 0)} – {clockLabel(a.startMinute, a.steps - 1)}</span><span><i className="dot" style={{ background: '#e879f9' }} />B · peak {fmtInt(max)}</span></div>
    </div>
  );
}
