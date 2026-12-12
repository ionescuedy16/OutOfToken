import { Html } from '@react-three/drei';
import { useMemo } from 'react';
import { zoneCentroidW } from '../../lib/geo';
import { CATEGORY_LABEL, STATUS_COLORS, STATUS_LABELS, fmtInt, fmtPct, zoneLive } from '../../lib/simUtils';
import type { Zone } from '../../lib/types';
import { useStore } from '../../state/store';

const POI_CATEGORIES = new Set(['stage', 'venue', 'entrance', 'camping', 'transport']);

function labelHeight(z: Zone) {
  const t = (z.model as { type: string }).type;
  if (t === 'ferrisWheel') return 46;
  if (t === 'arenaStage' || t === 'centerStage') return 28;
  if (t === 'planets' || t === 'hypePlay' || t === 'amusementPark') return 22;
  return 12;
}

/** Points-of-interest labels (map legend letters + names). */
export function PoiLabels({ zones }: { zones: Zone[] }) {
  const list = useMemo(() => zones.filter((z) => POI_CATEGORIES.has(z.category) || (z.legend && z.category === 'attraction')), [zones]);
  return (
    <group>
      {list.map((z) => {
        const [x, zz] = zoneCentroidW(z.polygon);
        return (
          <Html key={z.id} position={[x, labelHeight(z), zz]} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
            <div className={`poi poi-${z.category}`}>
              {z.legend && <span className="poi-letter">{z.legend}</span>}
              <span>{z.name}</span>
            </div>
          </Html>
        );
      })}
    </group>
  );
}

/** Compact hover tooltip at the hovered zone. */
export function HoverTooltip({ zones }: { zones: Zone[] }) {
  const hovered = useStore((s) => s.hovered);
  const step = useStore((s) => Math.floor(s.time));
  const sim = useStore((s) => (s.compare ? (s.viewScenario === 'B' ? s.compare.b : s.compare.a) : s.sim));
  const params = useStore((s) => s.params);
  const z = zones.find((q) => q.id === hovered);
  if (!z) return <Html position={[0, -50, 0]} zIndexRange={[60, 40]} style={{ display: 'none' }}><div /></Html>;
  const [x, zz] = zoneCentroidW(z.polygon);
  const zi = sim ? sim.zones.findIndex((q) => q.id === z.id) : -1;
  const live = sim && zi >= 0 ? zoneLive(sim, zi, step, params.densityThresholds, params.utilizationThresholds) : null;
  return (
    <Html position={[x, labelHeight(z) + 6, zz]} center zIndexRange={[60, 40]} style={{ pointerEvents: 'none' }}>
      <div className="tooltip3d">
        <div className="tt-title">{z.legend && <span className="poi-letter">{z.legend}</span>}{z.name}</div>
        <div className="tt-sub">{CATEGORY_LABEL[z.category] ?? z.category}</div>
        {live ? (
          <div className="tt-row">
            <span>{fmtInt(live.occ)} people</span>
            <span>{fmtPct(live.util)} of cap.</span>
            <span className="tt-status" style={{ background: STATUS_COLORS[live.status] }}>{STATUS_LABELS[live.status]}</span>
          </div>
        ) : (
          <div className="tt-row muted">Not part of the crowd simulation</div>
        )}
        <div className="tt-hint">Click for details</div>
      </div>
    </Html>
  );
}
