import { LAYOUT } from '../../lib/geo';
import { STATUS_COLORS, zoneLive } from '../../lib/simUtils';
import { useStore } from '../../state/store';

/** Simplified 2D map (SVG in official-map pixel space) used when WebGL is unavailable. */
export function Fallback2D({ reason }: { reason: string }) {
  const layout = useStore((s) => s.layout);
  const sim = useStore((s) => s.activeSim());
  const step = useStore((s) => Math.floor(s.time));
  const params = useStore((s) => s.params);
  const selected = useStore((s) => s.selected);
  const idx = new Map((sim?.zones ?? []).map((z, i) => [z.id, i]));
  const nodes = new Map(layout.pathways.nodes.map((n) => [n.id, n]));
  const pts = (p: [number, number][]) => p.map((q) => q.join(',')).join(' ');
  const g = LAYOUT.ground;
  return (
    <div className="fallback2d">
      <div className="fallback-note">{reason}</div>
      <svg viewBox="980 -20 1520 1340" preserveAspectRatio="xMidYMid meet">
        <rect x={-100} y={-100} width={2800} height={1600} fill="#2d3b22" />
        <polygon points={pts(g.sea)} fill="#0b4f6c" />
        <polygon points={pts(g.beach)} fill="#d9c18d" />
        {g.grassPatches.map((p, i) => <polygon key={i} points={pts(p)} fill="#4f7a3a" />)}
        <polygon points={pts(g.venueSand)} fill="#d8ccb4" />
        {layout.pathways.edges.map((e, i) => {
          const a = nodes.get(e[0]), b = nodes.get(e[1]);
          return a && b ? <line key={i} x1={a.p[0]} y1={a.p[1]} x2={b.p[0]} y2={b.p[1]} stroke="#f5ecd9" strokeWidth={e[2] / 0.35 / 2} strokeLinecap="round" /> : null;
        })}
        {layout.zones.map((z) => {
          const zi = idx.get(z.id);
          const live = sim && zi !== undefined ? zoneLive(sim, zi, step, params.densityThresholds, params.utilizationThresholds) : null;
          const fill = live ? STATUS_COLORS[live.status] : '#7c3aed';
          return (
            <g key={z.id} onClick={() => useStore.getState().select(z.id)} style={{ cursor: 'pointer' }}>
              <polygon points={pts(z.polygon)} fill={fill} fillOpacity={live ? 0.25 + Math.min(0.5, live.util * 0.5) : 0.15} stroke={selected === z.id ? '#22d3ee' : '#1e1030'} strokeWidth={selected === z.id ? 4 : 1.5} />
              {z.legend && (() => {
                const cx = z.polygon.reduce((s, p) => s + p[0], 0) / z.polygon.length, cy = z.polygon.reduce((s, p) => s + p[1], 0) / z.polygon.length;
                return <g><circle cx={cx} cy={cy} r={14} fill="#7e22ce" /><text x={cx} y={cy + 5} textAnchor="middle" fontSize={15} fill="#fff" fontWeight={700}>{z.legend}</text></g>;
              })()}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}
