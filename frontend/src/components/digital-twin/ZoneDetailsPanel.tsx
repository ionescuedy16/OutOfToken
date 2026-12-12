import { Crosshair, Eye, X } from 'lucide-react';
import { zoneAreaM2 } from '../../lib/geo';
import { CATEGORY_LABEL, STATUS_COLORS, STATUS_LABELS, activePerformance, clockLabel, fmtInt, fmtPct, zoneLive } from '../../lib/simUtils';
import type { Provenance } from '../../lib/types';
import { useStore } from '../../state/store';
import { Prov, Sparkline } from './Prov';

function Row({ label, value, prov, note }: { label: string; value: React.ReactNode; prov: Provenance; note?: string }) {
  return (
    <div className="drow">
      <div className="dlabel">{label}</div>
      <div className="dvalue">{value}{note && <div className="tiny muted">{note}</div>}</div>
      <Prov s={prov} />
    </div>
  );
}

export function ZoneDetailsPanel() {
  const selected = useStore((s) => s.selected);
  const layout = useStore((s) => s.layout);
  const sim = useStore((s) => s.activeSim());
  const step = useStore((s) => Math.floor(s.time));
  const params = useStore((s) => s.params);
  const lineup = useStore((s) => (s.compare && s.viewScenario === 'B' && s.lineupB ? s.lineupB : s.lineup));
  const z = layout.zones.find((q) => q.id === selected);
  if (!z) return null;
  const zi = sim ? sim.zones.findIndex((q) => q.id === z.id) : -1;
  const info = sim && zi >= 0 ? sim.zones[zi] : null;
  const live = sim && zi >= 0 ? zoneLive(sim, zi, step, params.densityThresholds, params.utilizationThresholds) : null;
  const area = zoneAreaM2(z.polygon);
  const capacity = info?.capacity ?? (z.capacityOverride ?? Math.round(area * z.planningDensity));
  const perf = sim ? activePerformance(lineup.performances, z.id, step, sim.startMinute) : null;
  const hasStage = !!perf?.all.length;
  const series = sim && zi >= 0 ? sim.frames.occ.map((r) => r[zi]) : [];
  const summary = sim?.summary.zones.find((q) => q.id === z.id);
  const confidence = !live ? 'Unavailable' : z.areaConfidence === 'traced' ? 'Medium: traced footprint, estimated behaviour parameters' : 'Low: rough footprint, estimated behaviour parameters';
  const nameProv: Provenance = z.legend || ['Camping', 'Heliport', 'Gara Costinești'].some((n) => z.name.includes(n)) || z.category === 'entrance' ? 'VERIFIED' : 'ESTIMATED';

  return (
    <div className="panel-body">
      <div className="dhead">
        <div>
          <div className="dtitle">{z.legend && <span className="poi-letter big">{z.legend}</span>}{z.name}</div>
          <div className="muted small">{CATEGORY_LABEL[z.category] ?? z.category}{z.temporary ? ' · temporary (scenario)' : ''}</div>
        </div>
        <button className="icon" onClick={() => useStore.getState().select(null)} title="Close"><X size={16} /></button>
      </div>
      <p className="small">{z.description}</p>
      <div className="row gap">
        <button className="btn small" onClick={() => useStore.getState().requestCamera({ kind: 'focus', zoneId: z.id })}><Crosshair size={13} /> Fly to</button>
        <button className="btn small" onClick={() => useStore.getState().requestCamera({ kind: 'ground', zoneId: z.id })}><Eye size={13} /> Ground view</button>
      </div>

      <div className="dtable">
        <Row label="Zone name" value={z.name} prov={nameProv} note={z.legend ? `Legend letter ${z.legend} on the official map` : undefined} />
        <Row label="Category" value={CATEGORY_LABEL[z.category] ?? z.category} prov={z.legend ? 'VERIFIED' : 'ESTIMATED'} />
        <Row label="Estimated area" value={`${fmtInt(area)} m²`} prov="ESTIMATED" note={z.areaConfidence === 'traced' ? 'Traced from the official map, scale 0.35 m/px' : 'Rough outline, low confidence'} />
        <Row label="Configured capacity" value={live || z.simulated ? fmtInt(capacity) : '—'} prov={z.simulated ? 'ESTIMATED' : 'UNAVAILABLE'} note={z.capacityOverride ? 'Manual override (planning parameter)' : `Area × ${z.planningDensity} p/m² planning density. Not a certified capacity.`} />
        <Row label="Current occupancy" value={live ? fmtInt(live.occ) : 'Not simulated'} prov={live ? 'SIMULATED' : 'UNAVAILABLE'} note={live && live.transitTo > 0 ? `+${fmtInt(live.transitTo)} walking here` : undefined} />
        <Row label="Occupancy %" value={live ? fmtPct(live.util) : '—'} prov={live ? 'SIMULATED' : 'UNAVAILABLE'} />
        <Row
          label="Crowd density"
          value={live ? (live.densityKnown ? `${live.density.toFixed(2)} p/m²` : `${(live.util * 100).toFixed(0)} (relative index)`) : '—'}
          prov={live ? 'SIMULATED' : 'UNAVAILABLE'}
          note={live ? (live.densityKnown ? 'Area traced from the map: p/m² shown' : 'Area not established well enough for p/m²; relative density = % of planning capacity') : undefined}
        />
        {live && (
          <div className="drow">
            <div className="dlabel">Status</div>
            <div className="dvalue"><span className="tt-status" style={{ background: STATUS_COLORS[live.status] }}>{STATUS_LABELS[live.status]}</span></div>
            <Prov s="SIMULATED" />
          </div>
        )}
        <Row label="Estimated waiting time" value={live ? (live.wait > 0.05 ? `${live.wait.toFixed(1)} min` : 'No queue') : '—'} prov={live ? 'SIMULATED' : 'UNAVAILABLE'} />
        <Row label="Scheduled artist" value={hasStage ? (perf?.now ? `${perf.now.p.artist} (${perf.now.p.start}–${perf.now.p.end})` : 'No performance now') : 'No stage programme'} prov={hasStage ? 'SIMULATED' : 'UNAVAILABLE'} note={hasStage ? 'Sample lineup (fictional artists)' : undefined} />
        <Row label="Next performance" value={perf?.next ? `${perf.next.p.artist} at ${perf.next.p.start} · popularity ${perf.next.p.popularity}` : '—'} prov={perf?.next ? 'SIMULATED' : 'UNAVAILABLE'} />
        <Row label="Simulation confidence" value={confidence} prov={live ? 'ESTIMATED' : 'UNAVAILABLE'} />
      </div>

      {series.length > 0 && sim && (
        <div className="card">
          <div className="card-title">Occupancy over the evening <Prov s="SIMULATED" /></div>
          <Sparkline values={series} marker={step} cap={capacity} />
          <div className="spark-axis"><span>{clockLabel(sim.startMinute, 0)}</span><span>{clockLabel(sim.startMinute, sim.steps - 1)}</span></div>
          {summary && <div className="tiny muted">Peak {fmtInt(summary.peak)} at {summary.peakAt} · max wait {summary.maxWait} min · {summary.congestedMinutes} congested minutes</div>}
        </div>
      )}

      <div className="card">
        <div className="card-title">Data provenance</div>
        <ul className="facts">
          <li><Prov s="ESTIMATED" /> Footprint and position hand-traced from the official NIBIRU map 2026 (approximate, not surveyed).</li>
          {z.facts.map((f, i) => (
            <li key={i}><Prov s={f.status} /> <b>{f.label}:</b> {f.value} <span className="muted">({f.source})</span></li>
          ))}
          {z.paidVenue && <li><Prov s="ESTIMATED" /> Separate ticket: share of attendees allowed in is a simulation parameter ({Math.round((sim?.params.arenaTicketShare ?? 0.45) * 100)}%).</li>}
        </ul>
      </div>
    </div>
  );
}
