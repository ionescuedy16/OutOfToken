export type Provenance = 'VERIFIED' | 'ESTIMATED' | 'SIMULATED' | 'UNAVAILABLE';
export type Px = [number, number];

export interface ZoneFact {
  label: string;
  value: string;
  status: Provenance;
  source: string;
}

export interface ZoneModel {
  type: string;
  [k: string]: unknown;
}

export interface Zone {
  id: string;
  name: string;
  legend: string | null;
  category: string;
  polygon: Px[];
  connectors: string[];
  planningDensity: number;
  capacityOverride?: number | null;
  attractionWeight?: number;
  areaConfidence: 'traced' | 'rough';
  simulated: boolean;
  paidVenue?: boolean;
  temporary?: boolean;
  model: ZoneModel;
  description: string;
  facts: ZoneFact[];
}

export interface PathNode {
  id: string;
  p: Px;
  entrance?: boolean;
}

export type PathEdge = [string, string, number, string];

export interface Pathways {
  meta?: Record<string, unknown>;
  nodes: PathNode[];
  edges: PathEdge[];
}

export interface LayoutMeta {
  name: string;
  metresPerPixel: number;
  origin: Px;
  disclaimer: string;
  [k: string]: unknown;
}

export interface LayoutDoc {
  id: string;
  name: string;
  readOnly: boolean;
  baseLayout?: string;
  zones: Zone[];
  pathways: Pathways;
  updatedAt?: string;
}

export interface Performance {
  id: string;
  artist: string;
  stageId: string;
  start: string;
  end: string;
  popularity: number;
  genre?: string;
}

export interface Lineup {
  id?: string;
  name?: string;
  note?: string;
  provenance?: string;
  performances: Performance[];
}

export interface SimZoneInfo {
  id: string;
  name: string;
  category: string;
  areaM2: number;
  areaConfidence: 'traced' | 'rough';
  capacity: number;
}

export interface ZoneSummary {
  id: string;
  peak: number;
  peakAt: string;
  peakUtil: number;
  maxWait: number;
  congestedMinutes: number;
  criticalMinutes: number;
}

export interface PerfSummary {
  id: string;
  artist: string;
  stageId: string;
  start: string;
  end: string;
  meanAttendance: number;
  peakAttendance: number;
  peakUtil: number;
}

export interface SimSummary {
  peakInside: number;
  peakInsideAt: string;
  congestedZoneMinutes: number;
  criticalZoneMinutes: number;
  avgWaitMin: number;
  maxWaitMin: number;
  totalZoneMoves: number;
  movesByCategory: { from: string; to: string; count: number }[];
  topZoneMoves?: { from: string; to: string; count: number }[];
  zones: ZoneSummary[];
  performances: PerfSummary[];
}

export interface SimResult {
  engine: string;
  provenance: string;
  disclaimer: string;
  params: {
    population: number;
    seed: number;
    start: string;
    end: string;
    walkSpeed: number;
    arenaTicketShare: number;
    densityThresholds: number[];
    utilizationThresholds: number[];
    entranceWeights: Record<string, number>;
  };
  startMinute: number;
  steps: number;
  conservationOk: boolean;
  zones: SimZoneInfo[];
  edges: [string, string][];
  stages: string[];
  performances: { id: string; artist: string; stageId: string; startStep: number; endStep: number; popularity: number }[];
  frames: {
    occ: number[][];
    transitTo: number[][];
    wait: number[][];
    edgeLoad: number[][];
    stageDemand: number[][];
    totals: [number, number, number, number][];
  };
  summary: SimSummary;
  computeMs?: number;
  layoutId?: string;
  cached?: boolean;
}

export interface CompareResult {
  labelA: string;
  labelB: string;
  a: SimResult;
  b: SimResult;
  diff: Record<string, number>;
  zoneDiff: { id: string; peakA: number; peakB: number; peakDelta: number; congestedDelta: number; maxWaitDelta: number }[];
}

export interface OptimizeResult {
  performanceId: string;
  artist: string;
  stageId: string;
  objective: string;
  candidates: {
    start: string;
    end: string;
    score: number;
    congestedZoneMinutes: number;
    criticalZoneMinutes: number;
    avgWaitMin: number;
    peakInside: number;
    meanAttendance: number;
    peakAttendance: number;
    current: boolean;
  }[];
}

export type LayerKey =
  | 'density'
  | 'occupancy'
  | 'movement'
  | 'waiting'
  | 'stageDemand'
  | 'utilization'
  | 'congestion'
  | 'poi';

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra';
export type DayMode = 'auto' | 'day' | 'night';
