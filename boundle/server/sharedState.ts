import fs from 'node:fs';
import path from 'node:path';
import type { Account, FeatureBundle, RawIdea, Workspace } from '../src/types';
import { createSeedWorkspaces, DEFAULT_DEPARTMENTS } from '../src/data/seedWorkspaces.ts';

const STATE_DIR = path.resolve(process.cwd(), '.bundleforge');
const STATE_FILE = path.join(STATE_DIR, 'shared-state.json');

export interface MobileWorkspaceDTO {
  id: string;
  name: string;
  domain: string;
  canvasFile: string;
  departments: string[];
  techStack: string[];
  pendingIdeas: Array<{ id: string; text: string }>;
  bundles: Array<{
    id: string;
    title: string;
    description: string;
    department: string;
    status: 'Ready to Build' | 'In Blueprint' | 'Planned';
    isPublic: boolean;
    sourceCount: number;
    score: number;
    userVote: 0;
    tags: string[];
    updatedAt: string;
  }>;
  examples: string[];
}

export interface SharedStateStore {
  version: number;
  workspaces: Workspace[];
  runs: Array<Record<string, unknown>>;
}

const EXAMPLES_BY_WS: Record<string, string[]> = {
  'ws-biblechat': [
    'Add an iOS lock screen widget showing the daily verse and streak',
    'Send a gentle evening reminder 15 min before bedtime if streak is at risk',
    'Change app icon to neon green',
  ],
  'ws-beachplease': [
    'Give fans with RFID wristbands fast-lane access to merch drops',
    'Show live stage crowd density heat on the festival map',
    'Change wristband color to purple',
  ],
  'ws-canvasgate': [
    'Add dry-run replay diff between two workflow snapshots',
    'Export CanvasGate audit log as signed JSON',
    'Change studio sidebar background to neon pink',
  ],
};

function loadInitialStore(): SharedStateStore {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SharedStateStore>;
      if (Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0) {
        return {
          version: typeof parsed.version === 'number' ? parsed.version : 1,
          workspaces: parsed.workspaces,
          runs: Array.isArray(parsed.runs) ? parsed.runs : [],
        };
      }
    }
  } catch {
    // Fall back to seed workspaces
  }
  return {
    version: 1,
    workspaces: createSeedWorkspaces(),
    runs: [],
  };
}

let store: SharedStateStore = loadInitialStore();

function persistStore() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Non-fatal in dev
  }
}

export function toMobileWorkspaces(workspaces: Workspace[]): MobileWorkspaceDTO[] {
  return workspaces.map((ws) => {
    const rawDepts =
      ws.departments && ws.departments.length > 0 ? ws.departments : DEFAULT_DEPARTMENTS;
    const departments = rawDepts.includes('Other') ? rawDepts : [...rawDepts, 'Other'];
    return {
      id: ws.id,
      name: ws.name,
      domain: ws.domain,
      canvasFile: ws.canvasGate?.canvasFile ?? 'BundleForge Idea Filter.canvas',
      departments,
      techStack: ws.techStack,
      pendingIdeas: ws.ideas
        .filter((i) => i.status === 'pending')
        .map((i) => ({ id: i.id, text: i.text })),
      bundles: ws.bundles.map((b) => ({
        id: b.id,
        title: b.title,
        description: b.publicDescription || b.summary,
        department: b.department || departments[0] || 'Product & Tech',
        status: b.status,
        isPublic: b.isPublic,
        sourceCount: b.sourceIdeaIds.length,
        score: b.upvotes,
        userVote: 0,
        tags: b.tags,
        updatedAt: b.updatedAt,
      })),
      examples: EXAMPLES_BY_WS[ws.id] ?? [
        `Add automated workflow insights for ${ws.name}`,
        `Create real-time department alerts for ${ws.name}`,
      ],
    };
  });
}

export function getSharedState() {
  return {
    version: store.version,
    workspaces: store.workspaces,
    mobileWorkspaces: toMobileWorkspaces(store.workspaces),
    runs: store.runs,
  };
}

export function setSharedWorkspaces(
  workspaces: Workspace[],
  runs?: Array<Record<string, unknown>>,
  actor?: Account | null
) {
  let nextWorkspaces = workspaces;

  if (actor && actor.role === 'departmentAdmin') {
    const allowedDept = actor.department;
    const incomingById = new Map(workspaces.map((w) => [w.id, w]));
    nextWorkspaces = store.workspaces.map((existingWs) => {
      const incoming = incomingById.get(existingWs.id);
      if (!incoming) return existingWs;
      const fallbackDept = existingWs.departments?.[0] ?? DEFAULT_DEPARTMENTS[0];
      const isAllowedDept = (dept?: string) => {
        const resolved = dept || fallbackDept;
        return resolved === allowedDept || resolved === 'Other';
      };

      const preservedIdeas = existingWs.ideas.filter((i) => !isAllowedDept(i.department));
      const allowedIncomingIdeas = incoming.ideas.filter((i) => isAllowedDept(i.department));

      const preservedBundles = existingWs.bundles.filter((b) => !isAllowedDept(b.department));
      const allowedIncomingBundles = incoming.bundles.filter((b) => isAllowedDept(b.department));

      return {
        ...existingWs,
        ideas: [...allowedIncomingIdeas, ...preservedIdeas],
        bundles: [...allowedIncomingBundles, ...preservedBundles],
      };
    });
  } else if (actor && actor.role === 'member') {
    const incomingById = new Map(workspaces.map((w) => [w.id, w]));
    nextWorkspaces = store.workspaces.map((existingWs) => {
      const incoming = incomingById.get(existingWs.id);
      if (!incoming) return existingWs;

      const existingIdeaIds = new Set(existingWs.ideas.map((i) => i.id));
      const incomingIdeaById = new Map(incoming.ideas.map((i) => [i.id, i]));
      const mergedIdeas = [
        ...incoming.ideas.filter((i) => !existingIdeaIds.has(i.id)),
        ...existingWs.ideas.map((orig) => {
          const updated = incomingIdeaById.get(orig.id);
          if (!updated) return orig;
          if (orig.status === 'pending' && updated.status === 'bundled') {
            return { ...orig, status: updated.status, bundleId: updated.bundleId };
          }
          return orig;
        }),
      ];

      const existingBundleIds = new Set(existingWs.bundles.map((b) => b.id));
      const incomingBundleById = new Map(incoming.bundles.map((b) => [b.id, b]));
      const autoPublic = existingWs.canvasGate?.publishPolicy === 'auto_public';
      const newBundles = incoming.bundles
        .filter((b) => !existingBundleIds.has(b.id))
        .map((b) => ({ ...b, isPublic: autoPublic ? true : false }));

      const mergedBundles = [
        ...newBundles,
        ...existingWs.bundles.map((orig) => {
          const updated = incomingBundleById.get(orig.id);
          if (!updated) return orig;
          const addedSources = updated.sourceIdeaIds.filter(
            (id) => !orig.sourceIdeaIds.includes(id)
          );
          return {
            ...orig,
            upvotes: updated.upvotes,
            hasUpvoted: updated.hasUpvoted,
            userVote: updated.userVote,
            sourceIdeaIds:
              addedSources.length > 0
                ? Array.from(new Set([...orig.sourceIdeaIds, ...addedSources]))
                : orig.sourceIdeaIds,
            title: addedSources.length > 0 ? updated.title : orig.title,
            summary: addedSources.length > 0 ? updated.summary : orig.summary,
            publicDescription:
              addedSources.length > 0 ? updated.publicDescription : orig.publicDescription,
            updatedAt: addedSources.length > 0 ? updated.updatedAt : orig.updatedAt,
          };
        }),
      ];

      return {
        ...existingWs,
        ideas: mergedIdeas,
        bundles: mergedBundles,
      };
    });
  }

  store = {
    version: store.version + 1,
    workspaces: nextWorkspaces,
    runs: Array.isArray(runs) ? runs.slice(0, 40) : store.runs,
  };
  persistStore();
  return getSharedState();
}

export interface MobileCommitPayload {
  workspaceId: string;
  ideaText: string;
  department?: string;
  evaluation: {
    action: 'merge_existing' | 'create_bundle' | 'pending' | 'rejected';
    feasibilityScore?: number;
    aiReasoning?: string;
    targetBundleId?: string;
    updatedTitle?: string;
    updatedSummary?: string;
    updatedPublicDescription?: string;
    updatedFeasibilityScore?: number;
    updatedEffort?: 'S' | 'M' | 'L';
    matchedPendingIdeaIds?: string[];
    newBundle?: {
      title: string;
      summary: string;
      publicDescription: string;
      feasibilityScore: number;
      effort: 'S' | 'M' | 'L';
    };
  };
  gate?: {
    verdict?: string;
    gate?: string;
    runId?: string;
    canvas?: string;
    policyHash?: string;
  };
  provider?: string;
  runId?: string;
}

export function applyMobileCommit(payload: MobileCommitPayload) {
  const wsIndex = store.workspaces.findIndex((w) => w.id === payload.workspaceId);
  if (wsIndex < 0) {
    throw new Error(`Workspace ${payload.workspaceId} not found`);
  }

  const ws = store.workspaces[wsIndex];
  const departments =
    ws.departments && ws.departments.length > 0 ? ws.departments : DEFAULT_DEPARTMENTS;
  const dept = payload.department && departments.includes(payload.department)
    ? payload.department
    : departments[0];
  const policy = ws.canvasGate?.publishPolicy ?? 'auto_draft';
  const autoPublic = policy === 'auto_public';
  const ev = payload.evaluation;
  const ideaId = `idea-mob-${Date.now()}`;
  const reasoning = ev.aiReasoning || 'Evaluat din Boundle GO (Mobile).';
  const score =
    typeof ev.feasibilityScore === 'number'
      ? ev.feasibilityScore
      : typeof ev.updatedFeasibilityScore === 'number'
        ? ev.updatedFeasibilityScore
        : 7.5;

  let nextIdeas = [...ws.ideas];
  let nextBundles = [...ws.bundles];
  let finalStatus: RawIdea['status'] = ev.action === 'rejected' ? 'rejected' : 'pending';
  let linkedBundleId: string | undefined;
  let destination =
    finalStatus === 'rejected' ? 'Respinsă (Boundle GO)' : 'Pending Inbox (Boundle GO)';

  if (ev.action === 'merge_existing' && ev.targetBundleId) {
    const targetIdx = nextBundles.findIndex((b) => b.id === ev.targetBundleId);
    if (targetIdx >= 0) {
      const target = nextBundles[targetIdx];
      linkedBundleId = target.id;
      finalStatus = 'bundled';
      nextBundles[targetIdx] = {
        ...target,
        title: ev.updatedTitle || target.title,
        summary: ev.updatedSummary || target.summary,
        publicDescription: ev.updatedPublicDescription || target.publicDescription,
        feasibilityScore: ev.updatedFeasibilityScore ?? target.feasibilityScore,
        effort: ev.updatedEffort || target.effort,
        sourceIdeaIds: [...target.sourceIdeaIds, ideaId],
        updatedAt: 'Just now (Mobile)',
      };
      destination = `Bundle „${nextBundles[targetIdx].title}”`;
    }
  } else if (ev.action === 'create_bundle' && ev.newBundle) {
    const matchedIds = (ev.matchedPendingIdeaIds ?? []).filter((id) =>
      nextIdeas.some((i) => i.id === id && i.status === 'pending')
    );
    if (matchedIds.length > 0) {
      const bundleId = `bundle-mob-${Date.now()}`;
      linkedBundleId = bundleId;
      finalStatus = 'bundled';
      const newBundle: FeatureBundle = {
        id: bundleId,
        title: ev.newBundle.title,
        summary: ev.newBundle.summary,
        publicDescription: ev.newBundle.publicDescription,
        department: dept,
        feasibilityScore: ev.newBundle.feasibilityScore ?? 8.2,
        effort: ev.newBundle.effort ?? 'M',
        status: 'Planned',
        isPublic: autoPublic,
        upvotes: 1,
        sourceIdeaIds: [...matchedIds, ideaId],
        tags: ['mobile', dept.toLowerCase()],
        updatedAt: 'Just now (Mobile)',
      };
      nextBundles = [newBundle, ...nextBundles];
      nextIdeas = nextIdeas.map((i) =>
        matchedIds.includes(i.id) ? { ...i, status: 'bundled', bundleId } : i
      );
      destination = `${autoPublic ? 'Public Feed' : 'Automated Draft'} „${newBundle.title}”`;
    }
  }

  const newIdea: RawIdea = {
    id: ideaId,
    text: payload.ideaText,
    author: 'Boundle GO (Mobile)',
    department: dept,
    createdAt: 'Just now',
    status: finalStatus,
    bundleId: linkedBundleId,
    feasibilityScore: score,
    aiReasoning: reasoning,
    tags: ['mobile', dept.toLowerCase()],
  };

  const updatedWs: Workspace = {
    ...ws,
    ideas: [newIdea, ...nextIdeas],
    bundles: nextBundles,
  };

  const nextWorkspaces = store.workspaces.map((w, idx) => (idx === wsIndex ? updatedWs : w));

  const now = Date.now();
  const monitorRun = {
    id: payload.runId || `run-mob-${now}`,
    workspaceId: ws.id,
    workspaceName: ws.name,
    canvasFile: payload.gate?.canvas ?? ws.canvasGate?.canvasFile ?? 'BundleForge Idea Filter.canvas',
    enforced: policy === 'gate_enforced',
    idea: payload.ideaText,
    createdAt: now,
    applied: true,
    ideaId,
    evaluation: {
      action: ev.action,
      provider: payload.provider || 'Boundle GO',
      reason: reasoning,
    },
    gate: payload.gate?.verdict
      ? {
          verdict: payload.gate.verdict,
          gate: payload.gate.gate ?? 'rule',
          runId: payload.gate.runId,
          canvas: payload.gate.canvas ?? ws.canvasGate?.canvasFile,
          policyHash: payload.gate.policyHash,
        }
      : null,
    facts: {},
    events: [
      {
        step: 'received',
        at: now,
        detail: `Primită din Boundle GO (Mobile) · Departament: ${dept}`,
      },
      {
        step: 'evaluated',
        at: now,
        detail: `${payload.provider || 'Boundle GO'}: ${reasoning}`,
      },
      {
        step: 'routed',
        at: now,
        detail: destination,
      },
    ],
  };

  store = {
    version: store.version + 1,
    workspaces: nextWorkspaces,
    runs: [monitorRun, ...store.runs].slice(0, 40),
  };
  persistStore();
  return getSharedState();
}

export function applyMobileVote(workspaceId: string, bundleId: string, delta: number) {
  const nextWorkspaces = store.workspaces.map((ws) => {
    if (ws.id !== workspaceId) return ws;
    return {
      ...ws,
      bundles: ws.bundles.map((b) =>
        b.id === bundleId ? { ...b, upvotes: Math.max(0, b.upvotes + delta) } : b
      ),
    };
  });
  store = {
    version: store.version + 1,
    workspaces: nextWorkspaces,
    runs: store.runs,
  };
  persistStore();
  return getSharedState();
}
