import type { ActionType, GateVerdict, MobileBundle, MobileWorkspace } from './types';

export const ACTION_LABELS: Record<GateVerdict, string> = {
  merge_existing: 'Atașată la un bundle',
  create_bundle: 'Bundle nou propus',
  pending: 'În inbox privat',
  rejected: 'Respinsă (zgomot)',
  duplicate: 'Duplicat confirmat',
  needs_input: 'Cere verificare fapte',
};

const NOISE_PATTERNS = [
  /change.*(color|icon|logo|font)/i,
  /neon\s+(green|pink|yellow)/i,
  /comic\s+sans/i,
  /rainbow/i,
  /mercedes|brabus|birthday/i,
];

function extractTokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    )
  );
}

function overlap(a: string[], b: string[]): number {
  const setB = new Set(b);
  let score = 0;
  for (const w of a) {
    if (setB.has(w)) score += 1;
    else if (w.length >= 4 && [...setB].some((t) => t.startsWith(w.slice(0, 4)))) score += 0.5;
  }
  return score;
}

export interface EvalResult {
  action: ActionType;
  provider: string;
  reasoning: string;
  targetBundleId?: string;
  targetBundleTitle?: string;
  newBundle?: MobileBundle;
  matchedPendingIds?: string[];
}

function fallbackEvaluate(workspace: MobileWorkspace, text: string): EvalResult {
  const trimmed = text.trim();
  const tokens = extractTokens(trimmed);

  if (trimmed.length < 10 || NOISE_PATTERNS.some((rx) => rx.test(trimmed))) {
    return {
      action: 'rejected',
      provider: 'Simulator local',
      reasoning: 'Marcată ca zgomot sau în afara domeniului produsului.',
    };
  }

  let bestBundle: MobileBundle | null = null;
  let bestScore = 0;
  for (const bundle of workspace.bundles) {
    const score = overlap(tokens, [
      ...bundle.tags,
      ...extractTokens(bundle.title),
      ...extractTokens(bundle.description),
    ]);
    if (score > bestScore) {
      bestScore = score;
      bestBundle = bundle;
    }
  }

  if (bestBundle && bestScore >= 1.0) {
    return {
      action: 'merge_existing',
      provider: 'Simulator local',
      reasoning: `Se potrivește direct cu „${bestBundle.title}” și îi extinde valoarea.`,
      targetBundleId: bestBundle.id,
      targetBundleTitle: bestBundle.title,
    };
  }

  const matchedPending = workspace.pendingIdeas.filter(
    (p) => overlap(tokens, extractTokens(p.text)) >= 1.0
  );
  if (matchedPending.length > 0) {
    const title = trimmed.length > 48 ? trimmed.slice(0, 46).trim() + '…' : trimmed;
    const newBundle: MobileBundle = {
      id: `mob-bundle-${Date.now()}`,
      title,
      description: `Sintetizat automat în Draft din ${matchedPending.length + 1} idei înrudite: ${trimmed}`,
      department: workspace.departments[0] || 'Product & Tech',
      status: 'Planned',
      isPublic: false,
      sourceCount: matchedPending.length + 1,
      score: 1,
      userVote: 1,
      tags: tokens.slice(0, 5),
      updatedAt: 'Chiar acum',
    };
    return {
      action: 'create_bundle',
      provider: 'Simulator local',
      reasoning: `Combinată cu ${matchedPending.length} idee(i) din inbox într-un bundle nou.`,
      targetBundleTitle: newBundle.title,
      newBundle,
      matchedPendingIds: matchedPending.map((p) => p.id),
    };
  }

  return {
    action: 'pending',
    provider: 'Simulator local',
    reasoning: 'Idee validă, păstrată în inbox privat până apar semnale similare.',
  };
}

export async function evaluateIdeaMobile(
  workspace: MobileWorkspace,
  ideaText: string,
  onFallback?: () => void
): Promise<EvalResult> {
  try {
    const res = await fetch('/api/ai/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company: workspace.name,
        domain: workspace.domain,
        techStack: workspace.techStack,
        existingBundles: workspace.bundles.map((b) => ({
          id: b.id,
          title: b.title,
          summary: b.description,
          tags: b.tags,
        })),
        pendingIdeas: workspace.pendingIdeas,
        newIdea: ideaText,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        fallback?: boolean;
        provider?: string;
        result?: Record<string, unknown>;
      };

      if (!data.fallback && data.result && typeof data.result.action === 'string') {
        const r = data.result;
        const provider =
          data.provider === 'lmstudio'
            ? 'Gemma 4 (LM Studio)'
            : data.provider || 'Live LLM';

        if (r.action === 'merge_existing' && typeof r.targetBundleId === 'string') {
          const target = workspace.bundles.find((b) => b.id === r.targetBundleId);
          if (target) {
            return {
              action: 'merge_existing',
              provider,
              reasoning: String(r.aiReasoning || `Atașată la ${target.title}.`),
              targetBundleId: target.id,
              targetBundleTitle: String(r.updatedTitle || target.title),
            };
          }
        }

        if (r.action === 'create_bundle' && r.newBundle && typeof r.newBundle === 'object') {
          const nb = r.newBundle as Record<string, unknown>;
          const newBundle: MobileBundle = {
            id: `mob-bundle-${Date.now()}`,
            title: String(nb.title || 'Bundle nou'),
            description: String(nb.publicDescription || nb.summary || ideaText),
            department: workspace.departments[0] || 'Product & Tech',
            status: 'Planned',
            isPublic: false,
            sourceCount: 2,
            score: 1,
            userVote: 1,
            tags: extractTokens(ideaText).slice(0, 5),
            updatedAt: 'Chiar acum',
          };
          return {
            action: 'create_bundle',
            provider,
            reasoning: String(r.aiReasoning || 'Bundle nou creat de Gemma 4.'),
            targetBundleTitle: newBundle.title,
            newBundle,
          };
        }

        if (r.action === 'pending' || r.action === 'rejected') {
          return {
            action: r.action,
            provider,
            reasoning: String(r.aiReasoning || 'Evaluat de Gemma 4.'),
          };
        }
      }
    }
  } catch {
    // Fall back cleanly
  }

  onFallback?.();
  return fallbackEvaluate(workspace, ideaText);
}

export interface GateCheckResponse {
  verdict: GateVerdict;
  gate: string;
  runId?: string;
  policyHash?: string;
}

export async function runCanvasGateCheck(
  idea: string,
  canvasFile: string,
  facts: Record<string, boolean | string>
): Promise<GateCheckResponse> {
  try {
    const res = await fetch('/api/ai/idea-gate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idea, canvas: canvasFile, facts }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const data = (await res.json()) as { result?: GateCheckResponse };
      if (data.result) return data.result;
    }
  } catch {
    // Offline fallback if desktop server isn't running
  }
  const hasAll =
    facts.in_scope === true &&
    facts.has_impact === true &&
    facts.feasible === true &&
    facts.duplicate_confirmed === false;
  if (!hasAll) {
    return { verdict: 'needs_input', gate: 'in_scope_verified' };
  }
  if (facts.relationship === 'existing_bundle' && facts.match_verified === true) {
    return { verdict: 'merge_existing', gate: 'existing_match_verified' };
  }
  if (facts.relationship === 'pending_ideas' && facts.match_verified === true) {
    return { verdict: 'create_bundle', gate: 'pending_match_verified' };
  }
  return { verdict: 'pending', gate: 'relationship_standalone' };
}

export async function replayGateCheck(runId: string): Promise<{ matchedOriginal: boolean; verdict: GateVerdict; gate: string } | null> {
  try {
    const res = await fetch('/api/ai/idea-gate/replay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      result?: { matchedOriginal: boolean; verdict: GateVerdict; gate: string };
    };
    return data.result ?? null;
  } catch {
    return null;
  }
}
