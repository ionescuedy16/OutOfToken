import type { Performance, SimResult } from './types';

export const STATUS_COLORS = ['#22c55e', '#eab308', '#f97316', '#ef4444'];
export const STATUS_LABELS = ['Low', 'Moderate', 'High', 'Critical'];

export function clockLabel(startMinute: number, step: number) {
  const m = Math.floor(startMinute + step) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function parseClock(s: string) {
  const [h, mm] = s.split(':').map(Number);
  return h * 60 + mm;
}

export function relStep(clock: string, startMinute: number) {
  return (((parseClock(clock) - startMinute) % 1440) + 1440) % 1440;
}

export function statusIndex(value: number, thresholds: number[]) {
  let i = 0;
  while (i < thresholds.length && value >= thresholds[i]) i++;
  return i;
}

/** Linear interpolation of a per-zone frame series at fractional step t. */
export function lerpFrame(series: number[][], t: number, out: Float32Array) {
  const n = series.length;
  if (!n) return out;
  const t0 = Math.max(0, Math.min(n - 1, Math.floor(t)));
  const t1 = Math.min(n - 1, t0 + 1);
  const f = Math.max(0, Math.min(1, t - t0));
  const a = series[t0], b = series[t1];
  for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * f;
  return out;
}

export function frameAt<T>(series: T[], t: number): T {
  return series[Math.max(0, Math.min(series.length - 1, Math.floor(t)))];
}

export interface ZoneLive {
  occ: number;
  transitTo: number;
  util: number;
  density: number;
  wait: number;
  status: number;
  densityKnown: boolean;
}

export function zoneLive(sim: SimResult, zi: number, t: number, densityTh: number[], utilTh: number[]): ZoneLive {
  const z = sim.zones[zi];
  const occ = frameAt(sim.frames.occ, t)[zi];
  const transitTo = frameAt(sim.frames.transitTo, t)[zi];
  const wait = frameAt(sim.frames.wait, t)[zi];
  const util = occ / Math.max(1, z.capacity);
  const density = occ / Math.max(1, z.areaM2);
  const densityKnown = z.areaConfidence === 'traced';
  const status = densityKnown ? statusIndex(density, densityTh) : statusIndex(util, utilTh);
  return { occ, transitTo, util, density, wait, status, densityKnown };
}

export function activePerformance(lineup: Performance[], stageId: string, step: number, startMinute: number) {
  const list = lineup
    .filter((p) => p.stageId === stageId)
    .map((p) => {
      const s = relStep(p.start, startMinute);
      let e = relStep(p.end, startMinute);
      if (e <= s) e = s + 60;
      return { p, s, e };
    })
    .sort((a, b) => a.s - b.s);
  const now = list.find((x) => step >= x.s && step < x.e) ?? null;
  const next = list.find((x) => x.s > step) ?? null;
  return { now, next, all: list };
}

export function fmtInt(n: number) {
  return Math.round(n).toLocaleString('en-US');
}

export function fmtPct(x: number) {
  return `${Math.round(x * 100)}%`;
}

export const CATEGORY_LABEL: Record<string, string> = {
  stage: 'Stage', venue: 'Venue', attraction: 'Attraction', food: 'Food court', bar: 'Bar / music spot',
  retail: 'Retail & activations', relaxation: 'Relaxation area', promenade: 'Promenade', sport: 'Sport',
  facility: 'Facility', entrance: 'Entrance / exit', camping: 'Camping', parking: 'Parking', transport: 'Transport',
};
