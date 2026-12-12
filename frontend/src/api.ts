import type { FestivalConfiguration, StageUpdate } from "./contracts";

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const detail = data?.detail;
    const message = typeof detail === "string" ? detail : detail?.message
      ?? (Array.isArray(detail) ? detail[0]?.msg : undefined);
    throw new Error(message ?? `Request failed (HTTP ${response.status}).`);
  }
  return data as T;
}

export function send<T>(path: string, data?: unknown, method = "POST", signal?: AbortSignal) {
  return request<T>(path, {
    method, signal, headers: { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

export function getFestival(signal: AbortSignal) {
  return request<FestivalConfiguration>("/api/festival", { signal });
}

export function updateStage(id: string, stage: StageUpdate) {
  return send<FestivalConfiguration>(`/api/festival/stages/${encodeURIComponent(id)}`, stage, "PUT");
}

export function createStage(stage: StageUpdate) {
  return send<FestivalConfiguration>("/api/festival/stages", stage, "POST");
}

export function deleteStage(id: string) {
  return send<FestivalConfiguration>(`/api/festival/stages/${encodeURIComponent(id)}`, undefined, "DELETE");
}
