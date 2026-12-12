import { Activity, Clock, Footprints, Mic2, Music, TriangleAlert, Users } from 'lucide-react';
import { activePerformance, clockLabel, fmtInt, fmtPct, frameAt, zoneLive } from '../../lib/simUtils';
import { GRAPHICS, useStore } from '../../state/store';
import { Prov } from './Prov';

export function SimulationMetrics() {
  const sim = useStore((s) => s.activeSim());
  const step = useStore((s) => Math.floor(s.time));
  const params = useStore((s) => s.params);
  const lineup = useStore((s) => (s.compare && s.viewScenario === 'B' && s.lineupB ? s.lineupB : s.lineup));
  const graphics = useStore((s) => s.graphics);
  const agentStats = useStore((s) => s.agentStats);
  if (!sim) return <div className="metrics"><div className="muted small">Waiting for simulation data…</div></div>;

  const [notArrived, inside, transit, departed] = frameAt(sim.frames.totals, step);
  const idx = new Map(sim.zones.map((z, i) => [z.id, i]));
  const live = (id: string) => (idx.has(id) ? zoneLive(sim, idx.get(id)!, step, params.densityThresholds, params.utilizationThresholds) : null);
  const arena = live('arena');
  const prom = live('promenade');
  let densSum = 0, areaSum = 0, congested = 0, waitW = 0, waitN = 0;
  const congestedNames: string[] = [];
  sim.zones.forEach((z, i) => {
    const l = zoneLive(sim, i, step, params.densityThresholds, params.utilizationThresholds);
    if (z.category !== 'entrance') { densSum += l.occ; areaSum += z.areaM2; }
    if (l.status >= 2) { congested++; congestedNames.push(z.name); }
    if (l.wait > 0 && l.occ > 0) { waitW += l.wait * l.occ; waitN += l.occ; }
  });
  const agentsTotal = GRAPHICS[graphics].agents;
  const ratio = sim.params.population / agentsTotal;
  const activeAgents = agentStats.active;
  const performing = sim.stages
    .map((id) => ({ id, a: activePerformance(lineup.performances, id, step, sim.startMinute) }))
    .filter((x) => x.a.now);
  const demand = frameAt(sim.frames.stageDemand, step);
  const conserved = notArrived + inside + transit + departed === sim.params.population;

  return (
    <div className="metrics">
      <div className="metric-head">
        <span>{sim.cached ? 'Cached simulation' : 'Simulation'} · {clockLabel(sim.startMinute, step)}</span>
        <Prov s="SIMULATED" />
      </div>
      <div className="mgrid">
        <Metric icon={<Users size={14} />} label="Total attendees (param.)" value={fmtInt(sim.params.population)} sub={`${fmtInt(inside + transit)} on site · ${fmtInt(notArrived)} to arrive · ${fmtInt(departed)} left`} />
        <Metric icon={<Footprints size={14} />} label="Active crowd agents" value={fmtInt(activeAgents)} sub={`1 agent ≈ ${ratio.toFixed(1)} people · ${fmtInt(transit)} walking`} />
        <Metric icon={<Mic2 size={14} />} label="Arena occupancy" value={arena ? fmtInt(arena.occ) : '–'} sub={arena ? `${fmtPct(arena.util)} of planning capacity` : 'not simulated'} tone={arena?.status} />
        <Metric icon={<Activity size={14} />} label="Promenade occupancy" value={prom ? fmtInt(prom.occ) : '–'} sub={prom ? `${prom.density.toFixed(2)} p/m² (est. area)` : 'not simulated'} tone={prom?.status} />
        <Metric icon={<Users size={14} />} label="Avg crowd density" value={`${(areaSum ? densSum / areaSum : 0).toFixed(2)} p/m²`} sub="occupied zones / traced area" />
        <Metric icon={<TriangleAlert size={14} />} label="Congested zones" value={String(congested)} sub={congestedNames.slice(0, 2).join(', ') || 'none at this time'} tone={congested ? 2 : 0} />
        <Metric icon={<Clock size={14} />} label="Avg waiting time" value={`${(waitN ? waitW / waitN : 0).toFixed(1)} min`} sub="queue model, occupancy-weighted" />
        <Metric icon={<Music size={14} />} label="Performing now" value={String(performing.length)} sub={performing.map((p) => p.a.now!.p.artist).join(' · ') || '—'} />
      </div>
      <div className="demand-list">
        <div className="small muted">Estimated stage demand (unconstrained) <Prov s="SIMULATED" /></div>
        {sim.stages.map((id, k) => {
          const z = sim.zones[idx.get(id)!];
          const d = demand[k] ?? 0;
          const occ = live(id)?.occ ?? 0;
          return (
            <div key={id} className="demand-row" onClick={() => { useStore.getState().select(id); useStore.getState().requestCamera({ kind: 'focus', zoneId: id }); }}>
              <span className="dname">{z?.name}</span>
              <span className="dbar"><span style={{ width: `${Math.min(100, (d / Math.max(1, z?.capacity ?? 1)) * 100)}%` }} /></span>
              <span className="dval">{fmtInt(d)} / {fmtInt(occ)}</span>
            </div>
          );
        })}
        <div className="tiny muted">demand / currently present</div>
      </div>
      <div className={`conserve ${conserved && sim.conservationOk ? 'ok' : 'bad'}`}>
        Population conservation {conserved && sim.conservationOk ? '✓' : '✗'} · {fmtInt(notArrived)} + {fmtInt(inside)} + {fmtInt(transit)} + {fmtInt(departed)} = {fmtInt(notArrived + inside + transit + departed)}
      </div>
    </div>
  );
}

function Metric({ icon, label, value, sub, tone }: { icon: React.ReactNode; label: string; value: string; sub?: string; tone?: number }) {
  return (
    <div className={`metric tone-${tone ?? 'x'}`}>
      <div className="mlabel">{icon}{label}</div>
      <div className="mvalue">{value}</div>
      {sub && <div className="msub">{sub}</div>}
    </div>
  );
}
