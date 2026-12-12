import type { CompareResult, LayoutDoc, Lineup, OptimizeResult, SimResult } from './types';

const BASE = (import.meta.env.VITE_CROWDOS_API as string | undefined) ?? '';

async function req<T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init?.timeoutMs ?? 20000);
  try {
    const res = await fetch(BASE + path, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const j = await res.json();
        detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
      } catch { /* ignore */ }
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
  health: () => req<{ status: string }>('/api/health', { timeoutMs: 2500 }),
  simulate: (body: SimRequestBody) => req<SimResult>('/api/simulate', { method: 'POST', body: JSON.stringify(body) }),
  compare: (a: SimRequestBody, b: SimRequestBody, labelA: string, labelB: string) =>
    req<CompareResult>('/api/compare', { method: 'POST', body: JSON.stringify({ a, b, labelA, labelB }), timeoutMs: 40000 }),
  optimize: (body: SimRequestBody & { performanceId: string; stepMinutes?: number }) =>
    req<OptimizeResult>('/api/optimize', { method: 'POST', body: JSON.stringify(body), timeoutMs: 90000 }),
  layouts: () => req<{ id: string; name: string; readOnly: boolean; updatedAt?: string }[]>('/api/layouts'),
  layout: (id: string) => req<LayoutDoc>(`/api/layouts/${encodeURIComponent(id)}`),
  saveLayout: (id: string, doc: LayoutDoc, token: string) =>
    req<{ ok: boolean }>(`/api/layouts/${encodeURIComponent(id)}`, {
      method: 'PUT', body: JSON.stringify(doc), headers: { 'X-CrowdOS-Editor-Token': token },
    }),
  deleteLayout: (id: string, token: string) =>
    req<{ ok: boolean }>(`/api/layouts/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-CrowdOS-Editor-Token': token } }),
  checkToken: (token: string) =>
    req<{ ok: boolean }>('/api/auth/check', { method: 'POST', headers: { 'X-CrowdOS-Editor-Token': token } }),
  cachedReference: () => req<SimResult>('/sim/reference-sim.json'),
};
