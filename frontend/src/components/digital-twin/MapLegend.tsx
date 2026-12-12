import { Clock, Flame, Gauge, MapPin, Route, Siren, TrendingUp, Users } from 'lucide-react';
import { STATUS_COLORS, STATUS_LABELS } from '../../lib/simUtils';
import type { LayerKey } from '../../lib/types';
import { useStore } from '../../state/store';
import { AGENT_VISUAL_SCALE } from './CrowdAgents';

const LAYERS: { k: LayerKey; label: string; icon: React.ReactNode; note: string }[] = [
  { k: 'density', label: 'Crowd density', icon: <Flame size={13} />, note: 'Heat from sampled agents, p/m²' },
  { k: 'occupancy', label: 'Occupancy', icon: <Users size={13} />, note: 'Zone fill by occupancy / capacity' },
  { k: 'movement', label: 'Pedestrian movement', icon: <Route size={13} />, note: 'Walkers per metre of path' },
  { k: 'waiting', label: 'Waiting time', icon: <Clock size={13} />, note: 'Queue model, minutes' },
  { k: 'stageDemand', label: 'Stage demand', icon: <TrendingUp size={13} />, note: 'Unconstrained demand beams' },
  { k: 'utilization', label: 'Capacity utilisation', icon: <Gauge size={13} />, note: 'Columns, height = % capacity' },
  { k: 'congestion', label: 'Estimated congestion', icon: <Siren size={13} />, note: 'Path density + zone alerts' },
  { k: 'poi', label: 'Points of interest', icon: <MapPin size={13} />, note: 'Official map legend labels' },
];

export function MapLegend() {
  const layers = useStore((s) => s.layers);
  const toggle = useStore((s) => s.toggleLayer);
  const params = useStore((s) => s.params);
  const setTh = (key: 'densityThresholds' | 'utilizationThresholds', i: number, v: number) => {
    const arr = [...params[key]];
    arr[i] = v;
    for (let k = 1; k < arr.length; k++) arr[k] = Math.max(arr[k], arr[k - 1] + 0.01);
    useStore.setState({ params: { ...params, [key]: arr } });
  };
  return (
    <div className="legend">
      <div className="section-title">Visualization layers</div>
      <div className="layer-list">
        {LAYERS.map((l) => (
          <label key={l.k} className={`layer ${layers[l.k] ? 'on' : ''}`} title={l.note}>
            <input type="checkbox" checked={layers[l.k]} onChange={() => toggle(l.k)} />
            {l.icon}<span>{l.label}</span>
          </label>
        ))}
      </div>
      <div className="section-title">Density scale</div>
      <div className="scale">
        {STATUS_LABELS.map((s, i) => (
          <div key={s} className="scale-item"><span className="sw" style={{ background: STATUS_COLORS[i] }} />{s}</div>
        ))}
      </div>
      <details className="thresholds">
        <summary>Thresholds (simulation parameters)</summary>
        <p className="tiny muted">Configurable planning thresholds. They are not certified venue safety limits.</p>
        <div className="th-row"><span>Density p/m² (traced zones)</span>
          {params.densityThresholds.map((v, i) => (
            <input key={i} type="number" step={0.1} min={0.1} max={8} value={v} onChange={(e) => setTh('densityThresholds', i, +e.target.value)} style={{ borderColor: STATUS_COLORS[i + 1] }} />
          ))}
        </div>
        <div className="th-row"><span>Utilisation (rough-area zones)</span>
          {params.utilizationThresholds.map((v, i) => (
            <input key={i} type="number" step={0.05} min={0.05} max={2} value={v} onChange={(e) => setTh('utilizationThresholds', i, +e.target.value)} style={{ borderColor: STATUS_COLORS[i + 1] }} />
          ))}
        </div>
      </details>
      <div className="section-title">Agents</div>
      <div className="agent-key">
        <span><i style={{ background: '#67e8f9' }} />walking</span>
        <span><i style={{ background: '#f472b6' }} />at a stage</span>
        <span><i style={{ background: '#fbbf24' }} />food / bar</span>
        <span><i style={{ background: '#c4b5fd' }} />browsing</span>
        <span><i style={{ background: '#94a3b8' }} />leaving</span>
      </div>
      <div className="tiny muted">Agents drawn ×{AGENT_VISUAL_SCALE} life size for visibility. Movement is simulated, not tracked.</div>
    </div>
  );
}
