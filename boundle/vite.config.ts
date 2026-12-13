import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { reviewCanvasGate } from './server/canvasGateReview';
import { runBundleDeepResearch, type DeepResearchInput } from './server/deepResearch';
import {
  clearSessionCookie,
  defaultAuthStore,
  parseSessionCookie,
  setSessionCookie,
  type AuthError,
} from './server/auth';
import {
  applyMobileCommit,
  applyMobileVote,
  getSharedState,
  setSharedWorkspaces,
  type MobileCommitPayload,
} from './server/sharedState';
import type { Workspace } from './src/types';
import {
  listCanvasGateWorkflows,
  readHybridInput,
  readIdeaGateInput,
  readReplayInput,
  readValidateInput,
  replayCanvasGate,
  runHybridPipeline,
  runIdeaGate,
  validateCanvasGate,
} from './server/ideaGate';

const BUNDLE_FIELDS = {
  title: { type: 'string' },
  summary: { type: 'string' },
  publicDescription: { type: 'string' },
  feasibilityScore: { type: 'number' },
  effort: { type: 'string', enum: ['S', 'M', 'L'] },
};
function evaluationAction(action: string, fields: Record<string, object>) {
  const properties = {
    action: { const: action },
    ...fields,
    aiReasoning: { type: 'string' },
  };
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

const EVALUATION_SCHEMA = {
  oneOf: [
    evaluationAction('merge_existing', {
      targetBundleId: { type: 'string' },
      updatedTitle: BUNDLE_FIELDS.title,
      updatedSummary: BUNDLE_FIELDS.summary,
      updatedPublicDescription: BUNDLE_FIELDS.publicDescription,
      updatedFeasibilityScore: BUNDLE_FIELDS.feasibilityScore,
      updatedEffort: BUNDLE_FIELDS.effort,
    }),
    evaluationAction('create_bundle', {
      matchedPendingIdeaIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
      newBundle: {
        type: 'object',
        properties: BUNDLE_FIELDS,
        required: Object.keys(BUNDLE_FIELDS),
        additionalProperties: false,
      },
    }),
    evaluationAction('pending', { feasibilityScore: BUNDLE_FIELDS.feasibilityScore }),
    evaluationAction('rejected', { feasibilityScore: BUNDLE_FIELDS.feasibilityScore }),
  ],
};

function readJsonBody(req: IncomingMessage, maxLength = Infinity): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      if (raw.length <= maxLength) raw += chunk;
    });
    req.on('end', () => {
      try {
        if (raw.length > maxLength) throw new Error('Request is too large');
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function callLLM(
  systemPrompt: string,
  userPrompt: string,
  lmStudioModel: string,
  openaiKey: string,
  geminiKey: string,
  options: { schema?: object; lmStudioUrl?: string; lmStudioApiKey?: string } = {}
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), lmStudioModel ? 60000 : 14000);

  try {
    if (lmStudioModel || openaiKey) {
      const localBase = (options.lmStudioUrl || 'http://127.0.0.1:1234/v1').replace(/\/+$/, '');
      const url = lmStudioModel
        ? `${localBase}/chat/completions`
        : 'https://api.openai.com/v1/chat/completions';
      const bearer = lmStudioModel ? options.lmStudioApiKey || '' : openaiKey;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(bearer && { Authorization: `Bearer ${bearer}` }),
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: lmStudioModel || 'gpt-4o-mini',
          temperature: 0.3,
          response_format: lmStudioModel
            ? {
                type: 'json_schema',
                json_schema: {
                  name: 'bundleforge_response',
                  schema: options.schema ?? { type: 'object', additionalProperties: true },
                },
              }
            : { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!response.ok) {
        const service = lmStudioModel ? 'LM Studio' : 'OpenAI';
        throw new Error(`${service} API error: ${response.status}`);
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw new Error('Empty LLM response');
      const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      try {
        return JSON.parse(cleaned);
      } catch {
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (match) return JSON.parse(match[0]);
        throw new Error('Invalid JSON from LLM');
      }
    }

    if (geminiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.3,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Empty Gemini response');
      return JSON.parse(text);
    }

    throw new Error('No API key configured');
  } finally {
    clearTimeout(timeout);
  }
}

function bundleForgeApiPlugin(env: Record<string, string>): Plugin {
  let lmStudioModel = env.LM_STUDIO_MODEL || process.env.LM_STUDIO_MODEL || '';
  const lmStudioUrl = (
    env.LM_STUDIO_URL ||
    process.env.LM_STUDIO_URL ||
    'http://127.0.0.1:1234/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  const lmStudioApiKey = (env.LM_STUDIO_API_KEY || process.env.LM_STUDIO_API_KEY || '').trim();
  const openaiKey = env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || '';
  const geminiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
  const getProvider = () =>
    lmStudioModel ? 'lmstudio' : openaiKey ? 'openai' : geminiKey ? 'gemini' : 'simulator';
  const PRESET_LOCAL_MODELS = [
    'Qwen3.5-4B-MTP-GGUF:Q4_K_M',
    'google/gemma-4-e4b',
    'qwen3.5-4b',
    'unsloth/Qwen3.5-4B-MTP-GGUF:Q4_K_M',
  ];
  const canvasGateRepo = env.CANVASGATE_REPO_PATH || process.env.CANVASGATE_REPO_PATH;
  const canvasGateModel = env.CANVASGATE_CODEX_MODEL || process.env.CANVASGATE_CODEX_MODEL;
  const codexExecutable = env.CANVASGATE_CODEX_BIN || process.env.CANVASGATE_CODEX_BIN;
  const detectCanvasGatePython = (): string => {
    const explicit = env.CANVASGATE_PYTHON || process.env.CANVASGATE_PYTHON;
    if (explicit) return explicit;
    const localAppData = process.env.LOCALAPPDATA || '';
    const candidates = [
      resolvePath(process.cwd(), '..', '..', 'CanvasGate Studio', 'runtime', 'python.exe'),
      localAppData ? resolvePath(localAppData, 'Programs', 'Boundle Suite', 'CanvasGate Studio', 'runtime', 'python.exe') : '',
      localAppData ? resolvePath(localAppData, 'Programs', 'CanvasGate Studio', 'runtime', 'python.exe') : '',
    ].filter(Boolean);
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return 'python';
  };
  const canvasGatePython = detectCanvasGatePython();
  let reviewInProgress = false;

  return {
    name: 'bundleforge-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlObj = new URL(req.url || '/', 'http://localhost');
        const pathname = urlObj.pathname;

        const reqOrigin = req.headers.origin;
        if (
          pathname.startsWith('/api/') &&
          reqOrigin &&
          /^(?:https?:\/\/(?:tauri\.localhost|localhost|127\.0\.0\.1)(?::\d+)?|tauri:\/\/localhost)$/i.test(reqOrigin)
        ) {
          res.setHeader('Access-Control-Allow-Origin', reqOrigin);
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Boundle-Session');
          if (req.method === 'OPTIONS') {
            res.statusCode = 204;
            res.end();
            return;
          }
        }

        if (pathname.startsWith('/api/auth/')) {
          const headerToken = req.headers['x-boundle-session'];
          const sessionToken =
            (typeof headerToken === 'string' && headerToken.trim()) || parseSessionCookie(req);
          const actor = defaultAuthStore.getAccountBySessionToken(sessionToken);

          const handleAuthError = (error: unknown) => {
            const status =
              typeof (error as AuthError)?.status === 'number'
                ? (error as AuthError).status
                : 400;
            return sendJson(res, status, {
              error: error instanceof Error ? error.message : 'Authentication error',
            });
          };

          if (pathname === '/api/auth/me' && req.method === 'GET') {
            return sendJson(res, 200, { user: actor });
          }

          if (pathname === '/api/auth/login' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 8_000);
              const rememberMe = body.rememberMe !== false;
              const { account, token } = defaultAuthStore.login(
                String(body.email ?? ''),
                String(body.password ?? ''),
                rememberMe
              );
              setSessionCookie(res, token, rememberMe);
              return sendJson(res, 200, { user: account, token });
            } catch (error) {
              return handleAuthError(error);
            }
          }

          if (pathname === '/api/auth/logout' && req.method === 'POST') {
            defaultAuthStore.logout(sessionToken);
            clearSessionCookie(res);
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/auth/invitations/verify' && req.method === 'GET') {
            const code = urlObj.searchParams.get('code') ?? '';
            return sendJson(res, 200, defaultAuthStore.verifyInvitation(code));
          }

          if (pathname === '/api/auth/signup' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 8_000);
              const { account, token } = defaultAuthStore.signupWithInvitation({
                inviteCode: String(body.inviteCode ?? ''),
                name: String(body.name ?? ''),
                email: String(body.email ?? ''),
                password: String(body.password ?? ''),
              });
              setSessionCookie(res, token);
              return sendJson(res, 201, { user: account, token });
            } catch (error) {
              return handleAuthError(error);
            }
          }

          if (pathname === '/api/auth/accounts' && req.method === 'GET') {
            try {
              return sendJson(res, 200, defaultAuthStore.listAccountsAndInvitations(actor));
            } catch (error) {
              return handleAuthError(error);
            }
          }

          if (pathname === '/api/auth/invitations' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 8_000);
              const email = typeof body.email === 'string' ? body.email : undefined;
              const invitation = defaultAuthStore.createInvitation(actor, email);
              return sendJson(res, 201, { invitation });
            } catch (error) {
              return handleAuthError(error);
            }
          }

          if (pathname === '/api/auth/invitations/revoke' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 4_000);
              const invitation = defaultAuthStore.revokeInvitation(
                actor,
                String(body.invitationId ?? '')
              );
              return sendJson(res, 200, { invitation });
            } catch (error) {
              return handleAuthError(error);
            }
          }

          if (pathname === '/api/auth/accounts/role' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 4_000);
              const account = defaultAuthStore.updateAccountRole(
                actor,
                String(body.accountId ?? ''),
                String(body.role ?? ''),
                typeof body.department === 'string' ? body.department : undefined
              );
              return sendJson(res, 200, { account });
            } catch (error) {
              return handleAuthError(error);
            }
          }

          if (pathname === '/api/auth/accounts/delete' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 4_000);
              defaultAuthStore.deleteAccount(actor, String(body.accountId ?? ''));
              return sendJson(res, 200, { ok: true });
            } catch (error) {
              return handleAuthError(error);
            }
          }

          return next();
        }

        if (pathname.startsWith('/api/shared/')) {
          if (pathname === '/api/shared/state' && req.method === 'GET') {
            return sendJson(res, 200, getSharedState());
          }
          if (pathname === '/api/shared/workspaces' && req.method === 'POST') {
            try {
              const sessionToken = parseSessionCookie(req);
              const actor = defaultAuthStore.getAccountBySessionToken(sessionToken);
              if (!actor) {
                return sendJson(res, 401, { error: 'Sign in required to update workspaces.' });
              }
              const body = await readJsonBody(req);
              const workspaces = Array.isArray(body.workspaces) ? (body.workspaces as Workspace[]) : null;
              if (!workspaces) return sendJson(res, 400, { error: 'Missing workspaces array' });
              const runs = Array.isArray(body.runs)
                ? (body.runs as Array<Record<string, unknown>>)
                : undefined;
              return sendJson(res, 200, setSharedWorkspaces(workspaces, runs, actor));
            } catch (error) {
              return sendJson(res, 400, {
                error: error instanceof Error ? error.message : 'Invalid shared workspaces payload',
              });
            }
          }
          if (pathname === '/api/shared/mobile-commit' && req.method === 'POST') {
            try {
              const body = (await readJsonBody(req)) as unknown as MobileCommitPayload;
              return sendJson(res, 200, applyMobileCommit(body));
            } catch (error) {
              return sendJson(res, 400, {
                error: error instanceof Error ? error.message : 'Failed to apply mobile commit',
              });
            }
          }
          if (pathname === '/api/shared/vote' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req);
              if (
                typeof body.workspaceId !== 'string' ||
                typeof body.bundleId !== 'string' ||
                typeof body.delta !== 'number'
              ) {
                return sendJson(res, 400, { error: 'Invalid vote payload' });
              }
              return sendJson(
                res,
                200,
                applyMobileVote(body.workspaceId, body.bundleId, body.delta)
              );
            } catch (error) {
              return sendJson(res, 400, {
                error: error instanceof Error ? error.message : 'Failed to apply vote',
              });
            }
          }
          return next();
        }

        if (!req.url?.startsWith('/api/ai/')) return next();

        const provider = getProvider();

        if (req.url === '/api/ai/status' && req.method === 'GET') {
          return sendJson(res, 200, {
            mode: provider === 'simulator' ? 'simulator' : 'live',
            provider,
            activeModel: lmStudioModel || null,
          });
        }

        if (req.url === '/api/ai/models' && req.method === 'GET') {
          const loadedModels: string[] = [];
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 2000);
            const headers: Record<string, string> = {};
            if (lmStudioApiKey) headers.Authorization = `Bearer ${lmStudioApiKey}`;
            const resp = await fetch(`${lmStudioUrl}/models`, { signal: ctrl.signal, headers });
            clearTimeout(timer);
            if (resp.ok) {
              const payload = (await resp.json()) as { data?: Array<{ id?: string }> };
              for (const item of payload.data ?? []) {
                if (item.id && !item.id.toLowerCase().includes('embed')) {
                  loadedModels.push(item.id);
                }
              }
            }
          } catch {
            // LM Studio offline or unreachable
          }
          const availableModels = Array.from(
            new Set([
              ...(lmStudioModel ? [lmStudioModel] : []),
              ...loadedModels,
              ...PRESET_LOCAL_MODELS,
            ])
          );
          return sendJson(res, 200, {
            activeModel: lmStudioModel || availableModels[0] || '',
            loadedModels,
            availableModels,
          });
        }

        if (req.url === '/api/ai/model' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req, 4_000);
            const nextModel = String(body.model ?? '').trim();
            if (!nextModel || nextModel.length > 160) {
              return sendJson(res, 400, { error: 'Provide a valid model identifier.' });
            }
            lmStudioModel = nextModel;
            let researchSynced = false;
            try {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 2500);
              const syncResp = await fetch('http://127.0.0.1:8000/api/research/local-model', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: nextModel }),
                signal: ctrl.signal,
              });
              clearTimeout(timer);
              researchSynced = syncResp.ok;
            } catch {
              // Research backend optional
            }
            return sendJson(res, 200, {
              activeModel: lmStudioModel,
              provider: getProvider(),
              researchSynced,
            });
          } catch (error) {
            return sendJson(res, 400, {
              error: error instanceof Error ? error.message : 'Failed to switch local model',
            });
          }
        }

        if (req.url === '/api/ai/canvasgate-review' && req.method === 'POST') {
          const host = req.headers.host ?? '';
          const origin = req.headers.origin;
          if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
              (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
            return sendJson(res, 403, { error: 'CanvasGate reviews are available from the local BundleForge app.' });
          }
          if (!req.headers['content-type']?.startsWith('application/json')) {
            return sendJson(res, 415, { error: 'Expected a JSON request.' });
          }
          if (reviewInProgress) {
            return sendJson(res, 409, { error: 'A CanvasGate review is already running. Try again when it finishes.' });
          }
          let body: Record<string, unknown>;
          try {
            body = await readJsonBody(req, 12_000);
          } catch {
            return sendJson(res, 400, { error: 'Invalid review request.' });
          }
          if (typeof body?.title !== 'string' || typeof body.summary !== 'string' ||
              !body.title.trim() || !body.summary.trim() || body.title.length > 200 || body.summary.length > 5000) {
            return sendJson(res, 400, { error: 'Provide a title and an idea or bundle summary of at most 5,000 characters.' });
          }
          if (reviewInProgress) {
            return sendJson(res, 409, { error: 'A CanvasGate review is already running. Try again when it finishes.' });
          }
          reviewInProgress = true;
          const controller = new AbortController();
          const onClose = () => controller.abort();
          res.once('close', onClose);
          try {
            const result = await reviewCanvasGate({ title: body.title, summary: body.summary }, {
              repoPath: canvasGateRepo, model: canvasGateModel, executable: codexExecutable,
              signal: controller.signal,
            });
            if (!res.destroyed) return sendJson(res, 200, { result });
          } catch (error) {
            if (!res.destroyed) {
              return sendJson(res, 502, {
                error: error instanceof Error ? error.message : 'CanvasGate review failed.',
              });
            }
          } finally {
            reviewInProgress = false;
            res.removeListener('close', onClose);
          }
          return;
        }

        if (req.url === '/api/ai/idea-gate' && req.method === 'POST') {
          const host = req.headers.host ?? '';
          const origin = req.headers.origin;
          if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
              (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
            return sendJson(res, 403, { error: 'The CanvasGate workflow is available in local BundleForge.' });
          }
          if (!req.headers['content-type']?.startsWith('application/json')) {
            return sendJson(res, 415, { error: 'Expected a JSON request.' });
          }
          let input;
          try {
            input = readIdeaGateInput(await readJsonBody(req, 24_000));
          } catch {
            return sendJson(res, 400, { error: 'Invalid CanvasGate input.' });
          }
          if (!input) return sendJson(res, 400, { error: 'Provide an idea and review facts.' });

          const controller = new AbortController();
          const onClose = () => controller.abort();
          res.once('close', onClose);
          try {
            const result = await runIdeaGate(input, canvasGatePython, controller.signal);
            if (!res.destroyed) return sendJson(res, 200, { result });
          } catch (error) {
            if (!res.destroyed) {
              return sendJson(res, 502, {
                error: error instanceof Error ? error.message : 'CanvasGate failed.',
              });
            }
          } finally {
            res.removeListener('close', onClose);
          }
          return;
        }

        if (req.url === '/api/ai/canvasgate-canvases' && req.method === 'GET') {
          const controller = new AbortController();
          const onClose = () => controller.abort();
          res.once('close', onClose);
          try {
            const result = await listCanvasGateWorkflows(canvasGatePython, controller.signal);
            if (!res.destroyed) return sendJson(res, 200, result);
          } catch (error) {
            if (!res.destroyed) {
              return sendJson(res, 502, {
                error: error instanceof Error ? error.message : 'Could not list CanvasGate workflows.',
              });
            }
          } finally {
            res.removeListener('close', onClose);
          }
          return;
        }

        if (req.url === '/api/ai/idea-gate/validate' && req.method === 'POST') {
          const host = req.headers.host ?? '';
          const origin = req.headers.origin;
          if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
              (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
            return sendJson(res, 403, { error: 'CanvasGate validation is available in local BundleForge.' });
          }
          let input;
          try {
            input = readValidateInput(await readJsonBody(req, 4_000));
          } catch {
            return sendJson(res, 400, { error: 'Invalid validate request.' });
          }
          const controller = new AbortController();
          const onClose = () => controller.abort();
          res.once('close', onClose);
          try {
            const result = await validateCanvasGate(input, canvasGatePython, controller.signal);
            if (!res.destroyed) return sendJson(res, 200, { result });
          } catch (error) {
            if (!res.destroyed) {
              return sendJson(res, 502, {
                error: error instanceof Error ? error.message : 'CanvasGate validation failed.',
              });
            }
          } finally {
            res.removeListener('close', onClose);
          }
          return;
        }

        if (req.url === '/api/ai/idea-gate/replay' && req.method === 'POST') {
          const host = req.headers.host ?? '';
          const origin = req.headers.origin;
          if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
              (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
            return sendJson(res, 403, { error: 'CanvasGate replay is available in local BundleForge.' });
          }
          let input;
          try {
            input = readReplayInput(await readJsonBody(req, 4_000));
          } catch {
            return sendJson(res, 400, { error: 'Invalid replay request.' });
          }
          if (!input) return sendJson(res, 400, { error: 'Provide a valid CanvasGate runId.' });
          const controller = new AbortController();
          const onClose = () => controller.abort();
          res.once('close', onClose);
          try {
            const result = await replayCanvasGate(input, canvasGatePython, controller.signal);
            if (!res.destroyed) return sendJson(res, 200, { result });
          } catch (error) {
            if (!res.destroyed) {
              return sendJson(res, 502, {
                error: error instanceof Error ? error.message : 'CanvasGate replay failed.',
              });
            }
          } finally {
            res.removeListener('close', onClose);
          }
          return;
        }

        if (req.url === '/api/ai/hybrid-pipeline' && req.method === 'POST') {
          const host = req.headers.host ?? '';
          const origin = req.headers.origin;
          if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
              (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
            return sendJson(res, 403, { error: 'Hybrid CanvasGate pipeline is available in local BundleForge.' });
          }
          let input;
          try {
            input = readHybridInput(await readJsonBody(req, 16_000));
          } catch {
            return sendJson(res, 400, { error: 'Invalid hybrid pipeline request.' });
          }
          if (!input) return sendJson(res, 400, { error: 'Provide an idea to run in the hybrid pipeline.' });
          const controller = new AbortController();
          const onClose = () => controller.abort();
          res.once('close', onClose);
          try {
            const result = await runHybridPipeline(
              input,
              canvasGatePython,
              lmStudioModel || 'google/gemma-4-e4b',
              controller.signal,
              { lmStudioUrl, lmStudioApiKey },
            );
            if (!res.destroyed) return sendJson(res, 200, { result });
          } catch (error) {
            if (!res.destroyed) {
              return sendJson(res, 502, {
                error: error instanceof Error ? error.message : 'Hybrid CanvasGate pipeline failed.',
              });
            }
          } finally {
            res.removeListener('close', onClose);
          }
          return;
        }

        if (req.url === '/api/ai/evaluate' && req.method === 'POST') {
          if (provider === 'simulator') {
            return sendJson(res, 200, { fallback: true });
          }
          try {
            const body = await readJsonBody(req);
            const systemPrompt = `You are BundleForge's AI Product Architect and Synthesizer.
Given a company's domain, tech stack, existing bundles, pending raw ideas, and a newly submitted raw idea, decide ONE action. Always include your decision as the top-level "action" field:
1. "merge_existing": The new idea semantically overlaps or complements an existing bundle. Return targetBundleId, updatedTitle, updatedSummary, updatedPublicDescription, updatedFeasibilityScore (0-10), updatedEffort ("S"|"M"|"L"), and aiReasoning.
2. "create_bundle": The new idea complements one or more pending unbundled ideas. Return matchedPendingIdeaIds with at least one exact ID from pendingIdeas, newBundle with title, summary, publicDescription, feasibilityScore (0-10) and effort ("S"|"M"|"L"), and aiReasoning.
3. "pending": The idea is valid and feasible (score >= 5.5) but doesn't overlap existing bundles or pending ideas yet. Return feasibilityScore and aiReasoning.
4. "rejected": The idea is low-impact noise, cosmetic bike-shedding, or infeasible (score < 5.5). Return feasibilityScore and aiReasoning.

Return only the fields listed for your chosen action, as valid JSON.`;
            const result = await callLLM(
              systemPrompt, JSON.stringify(body), lmStudioModel, openaiKey, geminiKey, {
                schema: EVALUATION_SCHEMA,
                lmStudioUrl,
                lmStudioApiKey,
              }
            );
            return sendJson(res, 200, { fallback: false, provider, result });
          } catch (error) {
            return sendJson(res, 200, {
              fallback: true,
              error: error instanceof Error ? error.message : 'LLM call failed',
            });
          }
        }

        if (req.url === '/api/ai/coach' && req.method === 'POST') {
          if (provider === 'simulator') {
            return sendJson(res, 200, { fallback: true });
          }
          try {
            const body = await readJsonBody(req);
            const systemPrompt = `You are BundleForge's friendly AI Idea Coach.
A community user typed a rough or short feature idea. Improve it into a clear, actionable 1-sentence feature request tailored to the company's domain, and ask 1 short clarifying question.
Return ONLY valid JSON:
{
  "polishedIdea": string,
  "clarifyingQuestion": string,
  "qualityTip": string
}`;
            const result = await callLLM(systemPrompt, JSON.stringify(body), lmStudioModel, openaiKey, geminiKey, {
              lmStudioUrl,
              lmStudioApiKey,
            });
            return sendJson(res, 200, { fallback: false, provider, result });
          } catch (error) {
            return sendJson(res, 200, {
              fallback: true,
              error: error instanceof Error ? error.message : 'LLM call failed',
            });
          }
        }

        if (req.url === '/api/ai/deep-research' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req, 64_000);
            if (typeof body.bundleId !== 'string' || typeof body.bundleTitle !== 'string' || !body.bundleTitle.trim()) {
              return sendJson(res, 400, { error: 'Provide bundleId and bundleTitle.' });
            }
            const input: DeepResearchInput = {
              bundleId: body.bundleId,
              bundleTitle: body.bundleTitle.trim(),
              bundleSummary: typeof body.bundleSummary === 'string' ? body.bundleSummary : '',
              domain: typeof body.domain === 'string' ? body.domain : '',
              workspaceName: typeof body.workspaceName === 'string' ? body.workspaceName : 'Boundle',
              techStack: Array.isArray(body.techStack) ? body.techStack.map(String).slice(0, 12) : [],
              ideas: Array.isArray(body.ideas) ? body.ideas.map(String).slice(0, 20) : [],
            };
            const report = await runBundleDeepResearch(input, {
              baseUrl: lmStudioUrl,
              model: lmStudioModel,
              apiKey: lmStudioApiKey,
            });
            return sendJson(res, 200, { report });
          } catch (error) {
            return sendJson(res, 502, {
              error: error instanceof Error ? error.message : 'Deep research failed.',
            });
          }
        }

        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), bundleForgeApiPlugin(env)],
    server: { watch: { ignored: ['**/.bundleforge/**', '**/.intake-*/**'] } },
  };
});
