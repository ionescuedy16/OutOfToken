import { create } from 'zustand';
import zonesJson from '../data/nibiru-zones.json';
import pathwaysJson from '../data/nibiru-pathways.json';
import lineupJson from '../data/nibiru-lineup-sample.json';
import type { CompareResult, DayMode, GraphicsPreset, LayerKey, LayoutDoc, Lineup, SimResult } from '../lib/types';
import { api } from '../lib/api';

export const REFERENCE_LAYOUT: LayoutDoc = Object.freeze({
  id: 'reference',
  name: 'NIBIRU reference layout 2026',
  readOnly: true,
  zones: (zonesJson as unknown as { zones: LayoutDoc['zones'] }).zones,
  pathways: pathwaysJson as unknown as LayoutDoc['pathways'],
}) as LayoutDoc;

export const SAMPLE_LINEUP = lineupJson as unknown as Lineup;

export const cloneLayout = (l: LayoutDoc): LayoutDoc => JSON.parse(JSON.stringify(l));

export interface GraphicsConfig {
  agents: number;
  dpr: [number, number];
  shadows: boolean;
  shadowMap: number;
  bloom: boolean;
  treeFactor: number;
  detail: 0 | 1 | 2 | 3;
  antialias: boolean;
}

export const GRAPHICS: Record<GraphicsPreset, GraphicsConfig> = {
  low: { agents: 1000, dpr: [0.6, 1], shadows: false, shadowMap: 512, bloom: false, treeFactor: 0.35, detail: 0, antialias: false },
  medium: { agents: 2500, dpr: [0.75, 1.25], shadows: true, shadowMap: 1024, bloom: false, treeFactor: 0.6, detail: 1, antialias: true },
  high: { agents: 5000, dpr: [1, 1.75], shadows: true, shadowMap: 2048, bloom: true, treeFactor: 0.85, detail: 2, antialias: true },
  ultra: { agents: 10000, dpr: [1, 2], shadows: true, shadowMap: 4096, bloom: true, treeFactor: 1, detail: 3, antialias: true },
};

export type CameraRequest =
  | { kind: 'iso' | 'top' | 'reset' }
  | { kind: 'ground'; zoneId?: string }
  | { kind: 'focus'; zoneId: string };

export type RightPanel = 'zone' | 'scenario' | 'editor' | null;
export type SimSource = 'loading' | 'live' | 'cached' | 'error';

interface State {
  layout: LayoutDoc;
  layoutDirty: boolean;
  lineup: Lineup;
  lineupDirty: boolean;
  params: { population: number; seed: number; densityThresholds: number[]; utilizationThresholds: number[] };
  sim: SimResult | null;
  simSource: SimSource;
  simError: string | null;
  simBusy: boolean;
  backendOnline: boolean | null;

  compare: CompareResult | null;
  viewScenario: 'A' | 'B';
  diffView: boolean;
  lineupB: Lineup | null;

  time: number;
  playing: boolean;
  speed: number;

  hovered: string | null;
  selected: string | null;
  rightPanel: RightPanel;
  layers: Record<LayerKey, boolean>;
  graphics: GraphicsPreset;
  dayMode: DayMode;
  cameraRequest: (CameraRequest & { nonce: number }) | null;
  force2D: boolean;
  fps: number;
  agentStats: { active: number; walking: number };

  editMode: boolean;
  editorToken: string | null;
  editTool: 'select' | 'move' | 'connect' | 'add';
  addKind: string;
  pendingNode: string | null;

  set: (p: Partial<State>) => void;
  setTime: (t: number) => void;
  toggleLayer: (k: LayerKey) => void;
  select: (id: string | null) => void;
  requestCamera: (r: CameraRequest) => void;
  runSimulation: (opts?: { lineup?: Lineup; layout?: LayoutDoc }) => Promise<void>;
  init: () => Promise<void>;
  activeSim: () => SimResult | null;
}

export const useStore = create<State>((set, get) => ({
  layout: cloneLayout(REFERENCE_LAYOUT),
  layoutDirty: false,
  lineup: JSON.parse(JSON.stringify(SAMPLE_LINEUP)),
  lineupDirty: false,
  params: { population: 15000, seed: 42, densityThresholds: [1.0, 2.0, 3.5], utilizationThresholds: [0.5, 0.75, 0.9] },
  sim: null,
  simSource: 'loading',
  simError: null,
  simBusy: false,
  backendOnline: null,

  compare: null,
  viewScenario: 'A',
  diffView: false,
  lineupB: null,

  time: 240,
  playing: false,
  speed: 2,

  hovered: null,
  selected: null,
  rightPanel: null,
  layers: { density: true, occupancy: false, movement: true, waiting: false, stageDemand: true, utilization: false, congestion: false, poi: true },
  graphics: 'medium',
  dayMode: 'auto',
  cameraRequest: null,
  force2D: false,
  fps: 0,
  agentStats: { active: 0, walking: 0 },

  editMode: false,
  editorToken: typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('crowdos-editor-token') : null,
  editTool: 'select',
  addKind: 'foodTruck',
  pendingNode: null,

  set: (p) => set(p),
  setTime: (t) => {
    const sim = get().activeSim();
    const max = sim ? sim.steps - 1 : 600;
    set({ time: Math.max(0, Math.min(max, t)) });
  },
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  select: (id) => set((s) => ({ selected: id, rightPanel: id ? (s.editMode ? 'editor' : 'zone') : s.rightPanel === 'zone' ? null : s.rightPanel })),
  requestCamera: (r) => set({ cameraRequest: { ...r, nonce: Math.random() } as State['cameraRequest'] }),
  activeSim: () => {
    const s = get();
    if (s.compare) return s.viewScenario === 'B' ? s.compare.b : s.compare.a;
    return s.sim;
  },

  runSimulation: async (opts) => {
    const s = get();
    const lineup = opts?.lineup ?? s.lineup;
    const layout = opts?.layout ?? s.layout;
    set({ simBusy: true, simError: null });
    try {
      const res = await api.simulate({
        lineup,
        layout: layout.id === 'reference' && !s.layoutDirty ? null : { id: layout.id, name: layout.name, zones: layout.zones, pathways: layout.pathways },
        params: s.params,
      });
      set({ sim: res, simSource: 'live', backendOnline: true, simBusy: false, lineupDirty: false, compare: null, viewScenario: 'A' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const offline = !/^\d{3}:/.test(msg);
      set({ simBusy: false, simError: offline ? 'CROWDOS API unreachable. Showing the cached reference simulation.' : msg, backendOnline: offline ? false : true });
      if (!get().sim) {
        try {
          set({ sim: await api.cachedReference(), simSource: 'cached' });
        } catch {
          set({ simSource: 'error' });
        }
      }
    }
  },

  init: async () => {
    try {
      await api.health();
      set({ backendOnline: true });
      await get().runSimulation();
    } catch {
      set({ backendOnline: false });
      try {
        set({ sim: await api.cachedReference(), simSource: 'cached', simError: 'CROWDOS API unreachable. Showing the cached reference simulation (sample lineup, default parameters).' });
      } catch {
        set({ simSource: 'error', simError: 'No simulation data available. The 3D map still works.' });
      }
    }
  },
}));
