import { useSyncExternalStore } from 'react';
import type { AIEvaluationOutcome, Workspace } from '../types';

export type GateVerdict = AIEvaluationOutcome['action'] | 'duplicate' | 'needs_input';
type Step =
  | 'received'
  | 'evaluating'
  | 'fallback'
  | 'evaluated'
  | 'gate_running'
  | 'gate_done'
  | 'gate_failed'
  | 'gate_blocked'
  | 'replayed'
  | 'routing'
  | 'routed'
  | 'failed';

export interface IdeaGateFacts {
  in_scope?: boolean;
  has_impact?: boolean;
  feasible?: boolean;
  duplicate_confirmed?: boolean;
  relationship?: 'existing_bundle' | 'pending_ideas' | 'standalone';
  match_verified?: boolean;
}

export interface IdeaGateResult {
  verdict: GateVerdict;
  gate: string;
  runId?: string;
  canvas?: string;
  policyHash?: string;
  modelCalls?: number;
}

export interface CanvasValidationResult {
  valid: boolean;
  canvas: string;
  policyHash: string;
  nodeCount: number;
  gateCount: number;
  outputCount: number;
}

export interface IdeaGateReplayResult {
  verdict: GateVerdict;
  gate: string;
  originalRunId: string;
  replayRunId: string;
  matchedOriginal: boolean;
  modelCalls: number;
}

export interface HybridNodeTrace {
  id: string;
  kind: string;
  state: 'EXECUTED' | 'SKIPPED' | 'FAILED' | string;
  status: boolean;
  attempts: number;
  why: string;
}

export interface HybridContractCheck {
  passed: boolean;
  specified: boolean;
  checks: string[];
}

export interface HybridPipelineResult {
  runId: string;
  canvas: string;
  policyHash: string;
  outcome: string;
  backend: string;
  commit: boolean;
  transactionState: string;
  stagedFiles: string[];
  writtenFiles: string[];
  outputs: string[];
  brief: {
    title: string;
    impact: string;
    risk: 'low' | 'medium' | 'high';
    stack_steps: string[];
  } | null;
  modelCalls: number;
  agentAttempts: number;
  agentInputPreview: string;
  inputContract?: HybridContractCheck;
  outputContract?: HybridContractCheck;
  nodes: HybridNodeTrace[];
}

interface IdeaEvent {
  step: Step;
  at: number;
  detail: string;
}

export interface IdeaRun {
  id: string;
  workspaceId: string;
  workspaceName: string;
  canvasFile: string;
  enforced: boolean;
  idea: string;
  createdAt: number;
  events: IdeaEvent[];
  evaluation?: {
    action: AIEvaluationOutcome['action'];
    provider: string;
    reason: string;
  };
  proposedOutcome?: AIEvaluationOutcome;
  applied?: boolean;
  ideaId?: string;
  facts?: IdeaGateFacts;
  gate?: IdeaGateResult | null;
  lastReplay?: IdeaGateReplayResult;
}

export const DEFAULT_CANVAS_FILE = 'BundleForge Idea Filter.canvas';

export function defaultCanvasForWorkspace(workspace: Workspace): string {
  if (workspace.canvasGate?.canvasFile) return workspace.canvasGate.canvasFile;
  if (workspace.id === 'ws-bible-chat') return 'BibleChat Idea Filter.canvas';
  if (workspace.id === 'ws-beach-please') return 'BeachPlease Idea Filter.canvas';
  return DEFAULT_CANVAS_FILE;
}

export function isGateEnforced(workspace: Workspace): boolean {
  if (workspace.canvasGate?.publishPolicy) {
    return workspace.canvasGate.publishPolicy === 'gate_enforced';
  }
  return workspace.canvasGate?.enforceGate ?? false;
}

export function getPublishPolicy(workspace: Workspace): 'auto_draft' | 'auto_public' | 'gate_enforced' {
  if (workspace.canvasGate?.publishPolicy) return workspace.canvasGate.publishPolicy;
  return workspace.canvasGate?.enforceGate ? 'gate_enforced' : 'auto_draft';
}

const PREFIX = 'bundleforge_idea_run_v1:';
export const WORKSPACE_STORAGE_KEY = 'bundleforge_workspaces_v1';
const subscribers = new Set<() => void>();

function storedRuns() {
  const found: IdeaRun[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(PREFIX)) continue;
      try {
        const run = JSON.parse(localStorage.getItem(key) ?? 'null') as IdeaRun | null;
        if (run?.id && Array.isArray(run.events) && run.events.length) {
          found.push({
            ...run,
            canvasFile: run.canvasFile || DEFAULT_CANVAS_FILE,
            enforced: run.enforced ?? false,
          });
        }
      } catch {
        // Skip a corrupted entry without hiding the other runs.
      }
    }
  } catch {
    // Monitoring remains visible in this tab when storage is disabled.
  }
  return found.sort((a, b) => b.createdAt - a.createdAt);
}

let runs = storedRuns();

function notify() {
  for (const listener of subscribers) listener();
}

function syncStorage(event: StorageEvent) {
  if (event.key === null || event.key.startsWith(PREFIX)) {
    runs = storedRuns();
    notify();
  }
}

function subscribe(listener: () => void) {
  if (!subscribers.size) {
    window.addEventListener('storage', syncStorage);
    const stored = storedRuns();
    const unsaved = runs.filter((run) => !stored.some((entry) => entry.id === run.id));
    runs = [...stored, ...unsaved].sort((a, b) => b.createdAt - a.createdAt);
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) window.removeEventListener('storage', syncStorage);
  };
}

export function useIdeaRuns() {
  return useSyncExternalStore(subscribe, () => runs);
}

export function mergeExternalRuns(externalRuns: IdeaRun[]) {
  if (!Array.isArray(externalRuns) || externalRuns.length === 0) return;
  let changed = false;
  for (const ext of externalRuns) {
    if (!ext?.id || !Array.isArray(ext.events) || ext.events.length === 0) continue;
    if (runs.some((r) => r.id === ext.id)) continue;
    try {
      localStorage.setItem(`${PREFIX}${ext.id}`, JSON.stringify(ext));
    } catch {
      // Ignore storage errors
    }
    runs = [ext, ...runs].sort((a, b) => b.createdAt - a.createdAt);
    changed = true;
  }
  if (changed) notify();
}

function subscribeToLocations(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === WORKSPACE_STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

function workspaceSnapshot() {
  try {
    return localStorage.getItem(WORKSPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function useMonitoredWorkspaces(current: Workspace[]) {
  const snapshot = useSyncExternalStore(subscribeToLocations, workspaceSnapshot);
  try {
    const saved = JSON.parse(snapshot ?? 'null') as Workspace[] | null;
    return Array.isArray(saved) && saved.length ? saved : current;
  } catch {
    return current;
  }
}

function save(run: IdeaRun) {
  try {
    localStorage.setItem(PREFIX + run.id, JSON.stringify(run));
  } catch {
    // Keep the run in memory if persistence is unavailable.
  }
  runs = [run, ...runs.filter((entry) => entry.id !== run.id)].sort(
    (a, b) => b.createdAt - a.createdAt
  );
  notify();
}

export function beginIdeaRun(workspace: Workspace, idea: string) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const canvasFile = defaultCanvasForWorkspace(workspace);
  const enforced = isGateEnforced(workspace);
  save({
    id,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    canvasFile,
    enforced,
    idea,
    createdAt: now,
    events: [
      {
        step: 'received',
        at: now,
        detail: `Ideea a intrat în BundleForge (${canvasFile}${enforced ? ' · Enforcement activ' : ''}).`,
      },
    ],
  });
  return id;
}

export function getIdeaRun(id: string) {
  try {
    const stored = localStorage.getItem(PREFIX + id);
    if (stored) return JSON.parse(stored) as IdeaRun;
  } catch {
    // Read the in-memory copy if persistence is unavailable.
  }
  return runs.find((entry) => entry.id === id);
}

export function recordIdeaStep(
  id: string,
  step: Step,
  detail: string,
  changes: Pick<
    Partial<IdeaRun>,
    'evaluation' | 'proposedOutcome' | 'applied' | 'ideaId' | 'facts' | 'gate' | 'lastReplay'
  > = {}
) {
  const run = getIdeaRun(id);
  if (!run) return false;
  save({
    ...run,
    ...changes,
    events: [...run.events, { step, at: Date.now(), detail }],
  });
  return true;
}

export function clearIdeaRuns() {
  const stored = storedRuns();
  try {
    for (const run of stored) localStorage.removeItem(PREFIX + run.id);
  } catch {
    // Still clear the visible history.
  }
  runs = [];
  notify();
}

export const IDEA_RESULTS: Record<GateVerdict, string> = {
  merge_existing: 'Atașează la un bundle',
  create_bundle: 'Creează un bundle',
  pending: 'Rămâne în inbox',
  rejected: 'Respinsă',
  duplicate: 'Duplicat',
  needs_input: 'Necesită verificare',
};

export function factsForIdea(workspace: Workspace, outcome: AIEvaluationOutcome): IdeaGateFacts {
  const duplicate = workspace.ideas.some(
    (idea) => idea.text.trim().toLowerCase() === outcome.idea.text.trim().toLowerCase()
  );
  const duplicateFact = duplicate ? { duplicate_confirmed: true } : {};
  switch (outcome.action) {
    case 'merge_existing':
      return {
        ...duplicateFact,
        relationship: 'existing_bundle',
        match_verified: !!outcome.updatedBundle,
      };
    case 'create_bundle':
      return {
        ...duplicateFact,
        relationship: 'pending_ideas',
        match_verified: !!outcome.matchedPendingIdeaIds?.length,
      };
    case 'pending':
      return { ...duplicateFact, relationship: 'standalone' };
    default:
      return duplicateFact;
  }
}

export async function reviewIdeaWithGate(
  id: string,
  facts: IdeaGateFacts,
  canvasFile?: string
): Promise<IdeaGateResult | null> {
  const run = getIdeaRun(id);
  const last = run?.events.at(-1);
  if (!run || (last?.step === 'gate_running' && Date.now() - last.at < 30_000)) return null;
  const targetCanvas = canvasFile || run.canvasFile || DEFAULT_CANVAS_FILE;
  recordIdeaStep(
    id,
    'gate_running',
    `CanvasGate rulează ${targetCanvas} (reguli deterministe locale · 0 apeluri LLM).`,
    { facts, gate: null }
  );
  try {
    const response = await fetch('/api/ai/idea-gate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idea: run.idea, facts, canvas: targetCanvas }),
      signal: AbortSignal.timeout(25_000),
    });
    const { result, error } = (await response.json()) as {
      result?: IdeaGateResult;
      error?: string;
    };
    if (!response.ok || !result) {
      throw new Error(error ?? 'CanvasGate did not return a verdict.');
    }
    const runTag = result.runId ? ` · run ${result.runId.slice(-8)}` : '';
    recordIdeaStep(
      id,
      'gate_done',
      `${IDEA_RESULTS[result.verdict]} · ${result.gate}${runTag}`,
      { gate: result }
    );
    return result;
  } catch (error) {
    recordIdeaStep(
      id,
      'gate_failed',
      error instanceof Error ? error.message : 'Verificarea CanvasGate a eșuat.'
    );
    return null;
  }
}

export async function replayIdeaGateRun(
  monitorRunId: string,
  canvasGateRunId: string
): Promise<IdeaGateReplayResult | null> {
  try {
    const response = await fetch('/api/ai/idea-gate/replay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: canvasGateRunId }),
      signal: AbortSignal.timeout(25_000),
    });
    const { result, error } = (await response.json()) as {
      result?: IdeaGateReplayResult;
      error?: string;
    };
    if (!response.ok || !result) {
      throw new Error(error ?? 'CanvasGate offline replay failed.');
    }
    recordIdeaStep(
      monitorRunId,
      'replayed',
      `Replay offline ${result.matchedOriginal ? 'identic' : 'diferit'} · ${IDEA_RESULTS[result.verdict]} · ${result.gate} (${result.modelCalls} apeluri model)`,
      { lastReplay: result }
    );
    return result;
  } catch (error) {
    recordIdeaStep(
      monitorRunId,
      'gate_failed',
      error instanceof Error ? error.message : 'Replay offline eșuat.'
    );
    return null;
  }
}

export async function validateWorkspaceCanvas(
  canvasFile: string
): Promise<CanvasValidationResult> {
  const response = await fetch('/api/ai/idea-gate/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ canvas: canvasFile }),
    signal: AbortSignal.timeout(15_000),
  });
  const { result, error } = (await response.json()) as {
    result?: CanvasValidationResult;
    error?: string;
  };
  if (!response.ok || !result) {
    throw new Error(error ?? 'Validation failed.');
  }
  return result;
}

export async function fetchAvailableCanvases(): Promise<string[]> {
  try {
    const response = await fetch('/api/ai/canvasgate-canvases');
    if (!response.ok) return [DEFAULT_CANVAS_FILE];
    const data = (await response.json()) as { canvases?: string[] };
    return data.canvases?.length ? data.canvases : [DEFAULT_CANVAS_FILE];
  } catch {
    return [DEFAULT_CANVAS_FILE];
  }
}

export async function runHybridCanvasPipeline(params: {
  idea: string;
  workspace: string;
  techStack: string[];
  inScope: boolean;
  feasible: boolean;
  backend: 'mock' | 'lmstudio';
  commit: boolean;
}): Promise<HybridPipelineResult> {
  const response = await fetch('/api/ai/hybrid-pipeline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(75_000),
  });
  const { result, error } = (await response.json()) as {
    result?: HybridPipelineResult;
    error?: string;
  };
  if (!response.ok || !result) {
    throw new Error(error ?? 'Hybrid CanvasGate pipeline failed.');
  }
  return result;
}
