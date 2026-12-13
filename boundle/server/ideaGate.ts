import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import type {
  CanvasValidationResult,
  HybridPipelineResult,
  IdeaGateReplayResult,
  IdeaGateResult,
} from '../src/services/ideaMonitor';

const FACTS = ['in_scope', 'has_impact', 'feasible', 'duplicate_confirmed', 'match_verified'] as const;
const RELATIONSHIPS = ['existing_bundle', 'pending_ideas', 'standalone'];

function safeCanvasName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || !trimmed.endsWith('.canvas')) {
    return undefined;
  }
  return trimmed;
}

export function readIdeaGateInput(body: Record<string, unknown>) {
  if (typeof body.idea !== 'string' || !body.idea.trim() ||
      typeof body.facts !== 'object' || body.facts === null) {
    return undefined;
  }
  const provided = body.facts as Record<string, unknown>;
  const facts: Record<string, boolean | string> = {};
  for (const key of FACTS) {
    const value = provided[key];
    if (typeof value === 'boolean') facts[key] = value;
  }
  if (typeof provided.relationship === 'string' && RELATIONSHIPS.includes(provided.relationship)) {
    facts.relationship = provided.relationship;
  }
  const canvas = safeCanvasName(body.canvas);
  return { mode: 'run' as const, idea: body.idea, facts, ...(canvas ? { canvas } : {}) };
}

export function readValidateInput(body: Record<string, unknown>) {
  const canvas = safeCanvasName(body.canvas);
  return { mode: 'validate' as const, ...(canvas ? { canvas } : {}) };
}

export function readReplayInput(body: Record<string, unknown>) {
  if (typeof body.runId !== 'string') return undefined;
  const runId = body.runId.trim();
  if (!runId || runId.includes('/') || runId.includes('\\') || runId.includes('..')) {
    return undefined;
  }
  return { mode: 'replay' as const, runId };
}

function invokePython<T>(
  payload: Record<string, unknown>,
  python: string,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((accept, reject) => {
    const run = execFile(python, [resolve('canvasgate-bundleforge/review_idea.py')], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 25_000,
      maxBuffer: 256 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      signal,
    }, (error, stdout, stderr) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        reject(new Error(code === 'ENOENT'
          ? 'CanvasGate Python executable is unavailable.'
          : stderr?.trim().split(/\r?\n/).pop() || 'CanvasGate could not run the workflow.'));
        return;
      }
      try {
        accept(JSON.parse(stdout) as T);
      } catch {
        reject(new Error('CanvasGate returned an invalid response.'));
      }
    });
    run.stdin?.on('error', () => {});
    run.stdin?.end(JSON.stringify(payload));
  });
}

export function runIdeaGate(
  input: NonNullable<ReturnType<typeof readIdeaGateInput>>,
  python: string,
  signal: AbortSignal,
): Promise<IdeaGateResult> {
  return invokePython<IdeaGateResult>(input, python, signal);
}

export function validateCanvasGate(
  input: ReturnType<typeof readValidateInput>,
  python: string,
  signal: AbortSignal,
): Promise<CanvasValidationResult> {
  return invokePython<CanvasValidationResult>(input, python, signal);
}

export function replayCanvasGate(
  input: NonNullable<ReturnType<typeof readReplayInput>>,
  python: string,
  signal: AbortSignal,
): Promise<IdeaGateReplayResult> {
  return invokePython<IdeaGateReplayResult>(input, python, signal);
}

export function listCanvasGateWorkflows(
  python: string,
  signal: AbortSignal,
): Promise<{ canvases: string[] }> {
  return invokePython<{ canvases: string[] }>({ mode: 'list' }, python, signal);
}

export function readHybridInput(body: Record<string, unknown>) {
  if (typeof body.idea !== 'string' || !body.idea.trim()) return undefined;
  const backend = body.backend === 'lmstudio' ? 'lmstudio' : 'mock';
  return {
    idea: body.idea.trim().slice(0, 2000),
    workspace: typeof body.workspace === 'string' ? body.workspace.slice(0, 120) : 'BundleForge',
    techStack: Array.isArray(body.techStack)
      ? body.techStack.filter((s): s is string => typeof s === 'string').slice(0, 12)
      : [],
    inScope: body.inScope !== false,
    feasible: body.feasible !== false,
    backend,
    commit: body.commit === true,
  };
}

export function runHybridPipeline(
  input: NonNullable<ReturnType<typeof readHybridInput>>,
  python: string,
  lmStudioModel: string,
  signal: AbortSignal,
  options: { lmStudioUrl?: string; lmStudioApiKey?: string } = {},
): Promise<HybridPipelineResult> {
  return new Promise((accept, reject) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      LM_STUDIO_MODEL: lmStudioModel,
    };
    if (options.lmStudioUrl) env.LM_STUDIO_URL = options.lmStudioUrl;
    if (options.lmStudioApiKey) env.LM_STUDIO_API_KEY = options.lmStudioApiKey;
    const run = execFile(python, [resolve('canvasgate-bundleforge/run_hybrid.py')], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 75_000,
      maxBuffer: 512 * 1024,
      env,
      signal,
    }, (error, stdout, stderr) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        reject(new Error(code === 'ENOENT'
          ? 'CanvasGate Python executable is unavailable.'
          : stderr?.trim().split(/\r?\n/).pop() || 'Hybrid CanvasGate pipeline failed.'));
        return;
      }
      try {
        accept(JSON.parse(stdout) as HybridPipelineResult);
      } catch {
        reject(new Error('Hybrid CanvasGate pipeline returned invalid JSON.'));
      }
    });
    run.stdin?.on('error', () => {});
    run.stdin?.end(JSON.stringify({ ...input, lmStudioModel }));
  });
}
