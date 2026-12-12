// Exact 2D walking path network traced 1:1 from NIBIRU Harta Oficială 2026
// Normalized coordinates (u ∈ [0..1] left→right, v ∈ [0..1] top→bottom)
// mapped to 3D world space preserving the exact 1.5:1 aspect ratio of the official map.

export const MAP_WORLD_W = 24.0;
export const MAP_WORLD_D = 16.0;

export function uvToWorld(u: number, v: number): [number, number] {
  return [(u - 0.5) * MAP_WORLD_W, (v - 0.5) * MAP_WORLD_D];
}

export interface RoadNode {
  id: string;
  u: number;
  v: number;
  wx: number;
  wz: number;
  roundabout?: { outerR: number; innerR: number };
}

export interface RoadEdge {
  id: number;
  a: string;
  b: string;
  width: number;
  length: number;
}

const RAW_NODES: { id: string; u: number; v: number; roundabout?: { outerR: number; innerR: number } }[] = [
  // Top Main Horizontal Boulevard (NW Entrance -> Berăria -> North Food -> WC -> Central Stage B)
  { id: "nw_entry", u: 0.145, v: 0.165 },
  { id: "beraria_ne", u: 0.215, v: 0.235 },
  { id: "beraria_c", u: 0.155, v: 0.295 },
  { id: "north_f", u: 0.315, v: 0.245 },
  { id: "north_sports", u: 0.472, v: 0.245 },
  { id: "north_mid", u: 0.575, v: 0.245 },
  { id: "north_wc", u: 0.680, v: 0.245 },
  { id: "stage_b", u: 0.775, v: 0.295 },

  // West Sweeping S-Curve Park Boulevard & TWO Roundabouts (R1 upper, R2 big lower)
  { id: "r1", u: 0.212, v: 0.415, roundabout: { outerR: 0.48, innerR: 0.22 } },
  { id: "west_mid_n", u: 0.335, v: 0.415 },
  { id: "west_curve_1", u: 0.208, v: 0.505 },
  { id: "west_curve_2", u: 0.220, v: 0.585 },
  { id: "r2", u: 0.238, v: 0.655, roundabout: { outerR: 0.78, innerR: 0.38 } },
  { id: "sw_spur", u: 0.205, v: 0.760 },
  { id: "planet_mid", u: 0.335, v: 0.595 },
  { id: "planet_ne", u: 0.422, v: 0.480 },
  { id: "sw_arena_diag", u: 0.325, v: 0.742 },

  // Diagonal shortcut from F/Partners to Central Crossroad
  { id: "diag_f_mid", u: 0.365, v: 0.355 },

  // Central North-South Spine Boulevard
  { id: "cx", u: 0.462, v: 0.425 },
  { id: "spine_park_n", u: 0.472, v: 0.515 },
  { id: "spine_park_m", u: 0.472, v: 0.612 },
  { id: "spine_park_s", u: 0.472, v: 0.712 },
  { id: "j_west_s", u: 0.422, v: 0.712 },
  { id: "arena_nw", u: 0.420, v: 0.795 },
  { id: "arena_top", u: 0.525, v: 0.760 },
  { id: "stage_a", u: 0.525, v: 0.855 },

  // Symmetrical Central Square Park with Small Roundabout R3 & Cross Footpaths
  { id: "park_n", u: 0.538, v: 0.515 },
  { id: "r3", u: 0.538, v: 0.612, roundabout: { outerR: 0.42, innerR: 0.18 } },
  { id: "park_s", u: 0.538, v: 0.712 },
  { id: "park_ne", u: 0.595, v: 0.520 },

  // Iconic Curved Oval Ring Boulevard (North/East of Food Island, Space Theater I, Piațeta V, The Fool D)
  { id: "ring_nw", u: 0.530, v: 0.345 },
  { id: "ring_n", u: 0.615, v: 0.315 },
  { id: "ring_ne", u: 0.700, v: 0.348 },
  { id: "ring_e1", u: 0.762, v: 0.428 },
  { id: "ring_e2", u: 0.782, v: 0.532 },
  { id: "ring_e3", u: 0.772, v: 0.635 },
  { id: "ring_se", u: 0.732, v: 0.712 },
  // Middle horizontal cut across the Food Island
  { id: "food_cut_w", u: 0.555, v: 0.428 },
  { id: "food_cut_e", u: 0.665, v: 0.428 },

  // Piațeta Nibiru (V), Space Theater (I) & The Fool (D) Plaza
  { id: "piateta_v", u: 0.655, v: 0.560 },
  { id: "fool_d", u: 0.648, v: 0.712 },

  // East Outer Boulevard (Central Stage B -> Lidl E -> Hype Play E -> SE Entrance)
  { id: "east_lidl", u: 0.822, v: 0.425 },
  { id: "east_mid", u: 0.822, v: 0.555 },
  { id: "east_hype_n", u: 0.815, v: 0.712 },
  { id: "east_hype_s", u: 0.815, v: 0.835 },
  { id: "se_entry", u: 0.822, v: 0.925 },
];

const RAW_EDGES: [string, string, number][] = [
  // Top Main Horizontal Boulevard
  ["nw_entry", "beraria_ne", 0.78],
  ["beraria_ne", "beraria_c", 0.72],
  ["beraria_ne", "north_f", 0.74],
  ["north_f", "north_sports", 0.74],
  ["north_sports", "north_mid", 0.76],
  ["north_mid", "north_wc", 0.76],
  ["north_wc", "stage_b", 0.82],

  // West S-Curve & Roundabouts R1, R2
  ["beraria_ne", "r1", 0.62],
  ["r1", "west_mid_n", 0.66],
  ["west_mid_n", "cx", 0.68],
  ["r1", "west_curve_1", 0.62],
  ["west_curve_1", "west_curve_2", 0.62],
  ["west_curve_2", "r2", 0.64],
  ["r2", "sw_spur", 0.46],
  ["r2", "planet_mid", 0.58],
  ["planet_mid", "planet_ne", 0.58],
  ["planet_ne", "cx", 0.60],
  ["r2", "sw_arena_diag", 0.58],
  ["sw_arena_diag", "arena_nw", 0.62],

  // Diagonal shortcut from F/Partners to Central Crossroad
  ["north_f", "diag_f_mid", 0.52],
  ["diag_f_mid", "cx", 0.56],

  // Central North-South Spine
  ["north_sports", "cx", 0.78],
  ["cx", "spine_park_n", 0.76],
  ["spine_park_n", "spine_park_m", 0.74],
  ["spine_park_m", "spine_park_s", 0.74],
  ["spine_park_s", "arena_top", 0.86],
  ["arena_top", "stage_a", 1.10],
  // J Zipline / Bars parallel west spine
  ["planet_ne", "j_west_s", 0.54],
  ["j_west_s", "spine_park_s", 0.58],
  ["j_west_s", "arena_nw", 0.58],
  ["arena_nw", "arena_top", 0.78],

  // Central Square Park Cross & Roundabout R3
  ["spine_park_n", "park_n", 0.44],
  ["park_n", "r3", 0.44],
  ["r3", "park_s", 0.44],
  ["spine_park_m", "r3", 0.46],
  ["r3", "piateta_v", 0.52],
  ["r3", "park_ne", 0.44],
  ["park_ne", "piateta_v", 0.48],
  ["park_n", "park_ne", 0.42],

  // Iconic Curved Oval Ring Boulevard
  ["cx", "ring_nw", 0.72],
  ["ring_nw", "ring_n", 0.72],
  ["ring_n", "ring_ne", 0.72],
  ["ring_ne", "ring_e1", 0.70],
  ["ring_e1", "ring_e2", 0.68],
  ["ring_e2", "ring_e3", 0.68],
  ["ring_e3", "ring_se", 0.70],
  // Connectors from Top Boulevard into the Oval Ring
  ["north_mid", "ring_nw", 0.58],
  ["north_wc", "ring_ne", 0.60],
  // Food Island Horizontal Cut
  ["cx", "food_cut_w", 0.56],
  ["food_cut_w", "food_cut_e", 0.56],
  ["food_cut_e", "ring_e1", 0.56],
  ["food_cut_e", "piateta_v", 0.52],

  // Piațeta Nibiru (V) & South-Central Promenade (North of Arena & Hype Play)
  ["piateta_v", "ring_e2", 0.62],
  ["piateta_v", "fool_d", 0.64],
  ["spine_park_s", "park_s", 0.68],
  ["park_s", "fool_d", 0.68],
  ["fool_d", "ring_se", 0.68],
  ["ring_se", "east_hype_n", 0.70],

  // East Outer Boulevard (Central Stage B -> Lidl -> Hype Play -> SE Entrance)
  ["stage_b", "east_lidl", 0.74],
  ["east_lidl", "ring_e1", 0.58],
  ["east_lidl", "east_mid", 0.72],
  ["east_mid", "ring_e2", 0.58],
  ["east_mid", "east_hype_n", 0.72],
  ["east_hype_n", "east_hype_s", 0.76],
  ["east_hype_s", "se_entry", 0.84],
];

export const NIBIRU_NODES: RoadNode[] = RAW_NODES.map((n) => {
  const [wx, wz] = uvToWorld(n.u, n.v);
  return { ...n, wx, wz };
});

export const NODE_BY_ID = new Map<string, RoadNode>(NIBIRU_NODES.map((n) => [n.id, n]));

export const NIBIRU_EDGES: RoadEdge[] = RAW_EDGES.map(([a, b, width], id) => {
  const na = NODE_BY_ID.get(a)!;
  const nb = NODE_BY_ID.get(b)!;
  return { id, a, b, width, length: Math.hypot(nb.wx - na.wx, nb.wz - na.wz) };
});

// Adjacency list for Dijkstra routing
const ADJ = new Map<string, { to: string; edgeId: number; weight: number }[]>();
for (const n of NIBIRU_NODES) ADJ.set(n.id, []);
for (const e of NIBIRU_EDGES) {
  ADJ.get(e.a)!.push({ to: e.b, edgeId: e.id, weight: e.length });
  ADJ.get(e.b)!.push({ to: e.a, edgeId: e.id, weight: e.length });
}

export interface RoutedPolyline {
  nodeIds: string[];
  edgeIds: number[];
  cumLen: number[];
  totalLen: number;
}

// Compute shortest route along the exact 2D Nibiru walkway graph using Dijkstra
export function findWalkwayRoute(startNodeId: string, endNodeId: string): RoutedPolyline {
  if (startNodeId === endNodeId) {
    return { nodeIds: [startNodeId], edgeIds: [], cumLen: [0], totalLen: 0 };
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, { node: string; edgeId: number }>();
  const visited = new Set<string>();
  for (const n of NIBIRU_NODES) dist.set(n.id, Infinity);
  dist.set(startNodeId, 0);

  while (visited.size < NIBIRU_NODES.length) {
    let u: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist) {
      if (!visited.has(id) && d < best) {
        best = d;
        u = id;
      }
    }
    if (!u || u === endNodeId) break;
    visited.add(u);

    for (const { to, edgeId, weight } of ADJ.get(u) ?? []) {
      if (visited.has(to)) continue;
      const alt = best + weight;
      if (alt < (dist.get(to) ?? Infinity)) {
        dist.set(to, alt);
        prev.set(to, { node: u, edgeId });
      }
    }
  }

  const nodeIds: string[] = [];
  const edgeIds: number[] = [];
  let cur: string | undefined = endNodeId;
  while (cur) {
    nodeIds.push(cur);
    const p = prev.get(cur);
    if (!p) break;
    edgeIds.push(p.edgeId);
    cur = p.node;
  }
  nodeIds.reverse();
  edgeIds.reverse();

  const cumLen = [0];
  let totalLen = 0;
  for (let i = 0; i < edgeIds.length; i++) {
    totalLen += NIBIRU_EDGES[edgeIds[i]].length;
    cumLen.push(totalLen);
  }
  return { nodeIds, edgeIds, cumLen, totalLen };
}

// Sample a point and its active 2D road edge index at normalized progress t ∈ [0..1] along a routed polyline
export function sampleRoute(route: RoutedPolyline, t: number): { wx: number; wz: number; edgeId: number } {
  if (route.edgeIds.length === 0 || route.totalLen <= 1e-6) {
    const n = NODE_BY_ID.get(route.nodeIds[0])!;
    return { wx: n.wx, wz: n.wz, edgeId: -1 };
  }
  const target = Math.max(0, Math.min(1, t)) * route.totalLen;
  for (let i = 0; i < route.edgeIds.length; i++) {
    const segStart = route.cumLen[i];
    const segEnd = route.cumLen[i + 1];
    if (target <= segEnd || i === route.edgeIds.length - 1) {
      const localT = segEnd > segStart ? (target - segStart) / (segEnd - segStart) : 0;
      const na = NODE_BY_ID.get(route.nodeIds[i])!;
      const nb = NODE_BY_ID.get(route.nodeIds[i + 1])!;
      return {
        wx: na.wx + (nb.wx - na.wx) * localT,
        wz: na.wz + (nb.wz - na.wz) * localT,
        edgeId: route.edgeIds[i],
      };
    }
  }
  const last = NODE_BY_ID.get(route.nodeIds[route.nodeIds.length - 1])!;
  return { wx: last.wx, wz: last.wz, edgeId: route.edgeIds[route.edgeIds.length - 1] };
}

// Map each backend simulation zone to its authentic Nibiru 2026 landmark node on the 2D walkway graph
export function mapZoneToNibiruNode(zone: { id: string; kind: string; x: number; y: number }): RoadNode {
  const id = zone.id.toLowerCase();
  let preferred: string | null = null;
  if (id === "main") preferred = "stage_a";
  else if (id === "beach") preferred = "stage_b";
  else if (id === "afterhours") preferred = "piateta_v";
  else if (zone.kind === "entrance" || id.includes("entrance")) preferred = "se_entry";
  else if (zone.kind === "food" || id.includes("food")) preferred = "north_f";
  else if (zone.kind === "rest" || id.includes("rest")) preferred = "r2";
  else if (zone.kind === "toilets" || id.includes("toilet")) preferred = "north_wc";

  if (preferred && NODE_BY_ID.has(preferred)) {
    return NODE_BY_ID.get(preferred)!;
  }

  // Fallback: snap any additional custom stage/zone to the nearest node on the 2D walkway graph
  const [wx, wz] = uvToWorld(0.15 + zone.x * 0.7, 0.2 + zone.y * 0.7);
  let best = NIBIRU_NODES[0];
  let bestD = Infinity;
  for (const n of NIBIRU_NODES) {
    const d = Math.hypot(n.wx - wx, n.wz - wz);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}
