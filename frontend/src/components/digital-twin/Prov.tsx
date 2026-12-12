import type { Provenance } from '../../lib/types';

const TIPS: Record<Provenance, string> = {
  VERIFIED: 'Stated in an official NIBIRU source (see DATA_SOURCES.md)',
  ESTIMATED: 'Approximation from the official map or a planning assumption',
  SIMULATED: 'Output of the CROWDOS planning simulation, not real visitors',
  UNAVAILABLE: 'No reliable source available',
};

export function Prov({ s }: { s: Provenance }) {
  return <span className={`prov prov-${s.toLowerCase()}`} title={TIPS[s]}>{s}</span>;
}

export function Sparkline({ values, marker, color = '#e879f9', height = 46, cap }: { values: number[]; marker?: number; color?: string; height?: number; cap?: number }) {
  const W = 260;
  if (!values.length) return null;
  const max = Math.max(1, cap ?? 0, ...values);
  const step = Math.max(1, Math.floor(values.length / 130));
  const pts: string[] = [];
  for (let i = 0; i < values.length; i += step) pts.push(`${((i / (values.length - 1)) * W).toFixed(1)},${(height - (values[i] / max) * (height - 4) - 2).toFixed(1)}`);
  const capY = cap ? height - (cap / max) * (height - 4) - 2 : null;
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="spark" preserveAspectRatio="none">
      <polyline points={`0,${height} ${pts.join(' ')} ${W},${height}`} fill={color} opacity={0.15} />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.6} />
      {capY !== null && <line x1={0} x2={W} y1={capY} y2={capY} stroke="#ef4444" strokeDasharray="3 3" strokeWidth={1} />}
      {marker !== undefined && <line x1={(marker / (values.length - 1)) * W} x2={(marker / (values.length - 1)) * W} y1={0} y2={height} stroke="#22d3ee" strokeWidth={1.2} />}
    </svg>
  );
}
