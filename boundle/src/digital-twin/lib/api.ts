import { CROWDOS_API_BASE } from '../../services/crowdosApi';
import type { CompareResult, LayoutDoc, Lineup, OptimizeResult, SimResult } from './types';

const BASE = CROWDOS_API_BASE;

async function req<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number },
  base = BASE,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init?.timeoutMs ?? 20000);
  try {
    const res = await fetch(base + path, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const j = await res.json();
        detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
      } catch {
        /* ignore */
      }
      throw new Error(`${res.status}: ${detail}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface SimRequestBody {
  lineup?: Lineup;
  layout?: Pick<LayoutDoc, 'id' | 'name' | 'zones' | 'pathways'> | null;
  params?: Record<string, unknown>;
}

export const api = {
  health: () => req<{ status: string }>('/api/digital-twin/health', { timeoutMs: 2500 }),
  simulate: (body: SimRequestBody) =>
    req<SimResult>('/api/digital-twin/simulate', { method: 'POST', body: JSON.stringify(body) }),
  compare: (a: SimRequestBody, b: SimRequestBody, labelA: string, labelB: string) =>
    req<CompareResult>('/api/digital-twin/compare', {
      method: 'POST',
      body: JSON.stringify({ a, b, labelA, labelB }),
      timeoutMs: 40000,
    }),
  optimize: (body: SimRequestBody & { performanceId: string; stepMinutes?: number }) =>
    req<OptimizeResult>('/api/digital-twin/optimize', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 90000,
    }),
  layouts: () =>
    req<{ id: string; name: string; readOnly: boolean; updatedAt?: string }[]>(
      '/api/digital-twin/layouts',
    ),
  layout: (id: string) => req<LayoutDoc>(`/api/digital-twin/layouts/${encodeURIComponent(id)}`),
  saveLayout: (id: string, doc: LayoutDoc, token: string) =>
    req<{ ok: boolean }>(`/api/digital-twin/layouts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(doc),
      headers: { 'X-CrowdOS-Editor-Token': token },
    }),
  deleteLayout: (id: string, token: string) =>
    req<{ ok: boolean }>(`/api/digital-twin/layouts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'X-CrowdOS-Editor-Token': token },
    }),
  checkToken: (token: string) =>
    req<{ ok: boolean }>('/api/digital-twin/auth/check', {
      method: 'POST',
      headers: { 'X-CrowdOS-Editor-Token': token },
    }),
  cachedReference: () => req<SimResult>('/sim/reference-sim.json', undefined, ''),
};
