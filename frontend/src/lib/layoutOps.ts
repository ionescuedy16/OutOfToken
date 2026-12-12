import { centroid } from './geo';
import type { LayoutDoc, PathEdge, Px, Zone } from './types';

const SIZE_KEYS = new Set(['size', 'radius', 'height', 'width', 'count', 'r', 'yaw']);

function isPt(v: unknown): v is Px {
  return Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number';
}

/** Apply f to every [x,y] point inside a model (skipping size-like keys). */
function mapPoints(o: unknown, f: (p: Px) => Px, key = ''): unknown {
  if (SIZE_KEYS.has(key)) return o;
  if (isPt(o)) return f(o);
  if (Array.isArray(o)) return o.map((v) => mapPoints(v, f, ''));
  if (o && typeof o === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) out[k] = mapPoints(v, f, k);
    return out;
  }
  return o;
}

function scaleSizes(o: unknown, k: number, key = ''): unknown {
  if (key === 'size' && isPt(o)) return [o[0] * k, o[1] * k];
  if ((key === 'radius' || key === 'width' || key === 'r') && typeof o === 'number') return o * k;
  if (Array.isArray(o)) return o.map((v) => scaleSizes(v, k));
  if (o && typeof o === 'object') {
    const out: Record<string, unknown> = {};
    for (const [kk, v] of Object.entries(o)) out[kk] = scaleSizes(v, k, kk);
    return out;
  }
  return o;
}

export function translateZone(z: Zone, dx: number, dy: number): Zone {
  const f = (p: Px): Px => [p[0] + dx, p[1] + dy];
  return { ...z, polygon: z.polygon.map(f), model: mapPoints(z.model, f) as Zone['model'] };
}

export function scaleZone(z: Zone, k: number): Zone {
  const [cx, cy] = centroid(z.polygon as [number, number][]);
  const f = (p: Px): Px => [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k];
  const model = scaleSizes(mapPoints(z.model, f), k) as Zone['model'];
  return { ...z, polygon: z.polygon.map(f), model };
}

export function nearestNode(layout: LayoutDoc, p: Px) {
  let best = layout.pathways.nodes[0], bd = Infinity;
  for (const n of layout.pathways.nodes) {
    const d = (n.p[0] - p[0]) ** 2 + (n.p[1] - p[1]) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

export const TEMP_KINDS: Record<string, { label: string; category: string; color: string; density: number; weight: number }> = {
  foodTruck: { label: 'Food truck', category: 'food', color: '#f59e0b', density: 0.9, weight: 1.0 },
  popupBar: { label: 'Pop-up bar', category: 'bar', color: '#a855f7', density: 1.0, weight: 0.9 },
  activation: { label: 'Brand activation', category: 'attraction', color: '#22d3ee', density: 0.7, weight: 1.0 },
  popupStage: { label: 'Pop-up stage', category: 'stage', color: '#ec4899', density: 1.4, weight: 0.05 },
};

export function makeTempZone(layout: LayoutDoc, kind: string, at: Px, name?: string): { layout: LayoutDoc; zone: Zone } {
  const def = TEMP_KINDS[kind] ?? TEMP_KINDS.foodTruck;
  const n = layout.zones.filter((z) => z.temporary).length + 1;
  const half = 18;
  const node = nearestNode(layout, at);
  const newNodeId = `tmp_n${Date.now().toString(36)}`;
  const zone: Zone = {
    id: `temp_${kind}_${Date.now().toString(36)}`,
    name: name || `${def.label} ${n}`,
    legend: null,
    category: def.category,
    polygon: [[at[0] - half, at[1] - half], [at[0] + half, at[1] - half], [at[0] + half, at[1] + half], [at[0] - half, at[1] + half]],
    connectors: [newNodeId],
    planningDensity: def.density,
    attractionWeight: def.weight,
    areaConfidence: 'rough',
    simulated: true,
    temporary: true,
    model: kind === 'popupStage' ? { type: 'smallStage', center: at, faceTo: [at[0], at[1] + 20] } : { type: 'tempAttraction', center: at, color: def.color },
    description: `Temporary ${def.label.toLowerCase()} added in Edit Map mode (scenario only, not part of the reference layout).`,
    facts: [{ label: 'Origin', value: 'User-added temporary attraction', status: 'SIMULATED', source: 'CROWDOS editor' }],
  };
  const edge: PathEdge = [newNodeId, node.id, 5, 'path'];
  return {
    zone,
    layout: {
      ...layout,
      zones: [...layout.zones, zone],
      pathways: { ...layout.pathways, nodes: [...layout.pathways.nodes, { id: newNodeId, p: [at[0], at[1] + half + 4] }], edges: [...layout.pathways.edges, edge] },
    },
  };
}

export function toggleEdge(layout: LayoutDoc, a: string, b: string, width = 6): { layout: LayoutDoc; added: boolean } {
  const edges = layout.pathways.edges;
  const i = edges.findIndex((e) => (e[0] === a && e[1] === b) || (e[0] === b && e[1] === a));
  const next = i >= 0 ? edges.filter((_, k) => k !== i) : [...edges, [a, b, width, 'path'] as PathEdge];
  return { layout: { ...layout, pathways: { ...layout.pathways, edges: next } }, added: i < 0 };
}

export function replaceZone(layout: LayoutDoc, z: Zone): LayoutDoc {
  return { ...layout, zones: layout.zones.map((q) => (q.id === z.id ? z : q)) };
}

/** Graph connectivity check: every simulated zone must reach an entrance. */
export function validateLayout(layout: LayoutDoc): string[] {
  const issues: string[] = [];
  const adj = new Map<string, string[]>();
  for (const n of layout.pathways.nodes) adj.set(n.id, []);
  for (const e of layout.pathways.edges) { adj.get(e[0])?.push(e[1]); adj.get(e[1])?.push(e[0]); }
  const entrances = layout.zones.filter((z) => z.category === 'entrance' && z.simulated).flatMap((z) => z.connectors);
  const seen = new Set<string>(entrances);
  const q = [...entrances];
  while (q.length) { const u = q.pop()!; for (const v of adj.get(u) ?? []) if (!seen.has(v)) { seen.add(v); q.push(v); } }
  for (const z of layout.zones) {
    if (!z.simulated || !z.connectors.length) continue;
    if (!z.connectors.some((c) => seen.has(c))) issues.push(`${z.name} is not connected to any entrance`);
  }
  if (!entrances.length) issues.push('No entrance zone in the layout');
  return issues;
}
