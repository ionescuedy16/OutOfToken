import type {
  AIEvaluationOutcome,
  AIMode,
  EffortSize,
  FeatureBundle,
  RawIdea,
  Workspace,
} from '../types';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'our',
  'have', 'need', 'want', 'should', 'could', 'would', 'about', 'only', 'when',
  'they', 'them', 'their', 'users', 'user', 'fans', 'people', 'make', 'add',
  'give', 'allow', 'show', 'showing', 'start', 'before', 'after', 'during',
]);

const NOISE_PATTERNS = [
  /change.*(color|icon|logo|font)/i,
  /neon\s+(green|pink|yellow)/i,
  /comic\s+sans/i,
  /rainbow/i,
  /make\s+it\s+(prettier|cooler|bigger|smaller)/i,
  /just\s+for\s+fun/i,
];

function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    )
  );
}

function overlapScore(a: string[], b: string[]): number {
  const setB = new Set(b);
  let matches = 0;
  for (const token of a) {
    if (setB.has(token)) {
      matches += 1;
    } else {
      for (const target of setB) {
        if ((token.length >= 4 && target.startsWith(token.slice(0, 4))) || (target.length >= 4 && token.startsWith(target.slice(0, 4)))) {
          matches += 0.6;
          break;
        }
      }
    }
  }
  return matches;
}

export async function fetchAIStatus(): Promise<{ mode: AIMode; provider: string }> {
  try {
    const res = await fetch('/api/ai/status');
    if (!res.ok) return { mode: 'simulator', provider: 'simulator' };
    const data = (await res.json()) as { mode?: AIMode; provider?: string };
    return {
      mode: data.mode === 'live' ? 'live' : 'simulator',
      provider: data.provider || 'simulator',
    };
  } catch {
    return { mode: 'simulator', provider: 'simulator' };
  }
}

function runFallbackEvaluation(workspace: Workspace, rawText: string, author: string): AIEvaluationOutcome {
  const trimmed = rawText.trim();
  const keywords = extractKeywords(trimmed);
  const newIdeaId = `idea-${Date.now()}`;

  // 1. Check for low-impact noise
  if (trimmed.length < 12 || NOISE_PATTERNS.some((rx) => rx.test(trimmed))) {
    const rejectedIdea: RawIdea = {
      id: newIdeaId,
      text: trimmed,
      author,
      createdAt: 'Just now',
      status: 'rejected',
      feasibilityScore: 2.4,
      aiReasoning:
        'Flagged as Low-Impact Noise: lacks measurable user retention, revenue, or workflow impact and does not meaningfully pair with active product pillars.',
      tags: ['noise', 'low-impact'],
    };
    return {
      action: 'rejected',
      idea: rejectedIdea,
      engineUsed: 'simulator',
      provider: 'simulator',
    };
  }

  // 2. Check semantic overlap with existing Bundles
  let bestBundle: FeatureBundle | null = null;
  let bestBundleScore = 0;
  for (const bundle of workspace.bundles) {
    const bundleTokens = [
      ...bundle.tags,
      ...extractKeywords(bundle.title),
      ...extractKeywords(bundle.summary),
    ];
    const score = overlapScore(keywords, bundleTokens);
    if (score > bestBundleScore) {
      bestBundleScore = score;
      bestBundle = bundle;
    }
  }

  if (bestBundle && bestBundleScore >= 1.2) {
    const mergedIdea: RawIdea = {
      id: newIdeaId,
      text: trimmed,
      author,
      createdAt: 'Just now',
      status: 'bundled',
      bundleId: bestBundle.id,
      feasibilityScore: Number(Math.min(9.8, Math.max(8.2, bestBundle.feasibilityScore + 0.1)).toFixed(1)),
      aiReasoning: `Strong semantic overlap with "${bestBundle.title}". Automatically merged to expand bundle value without fragmenting the roadmap.`,
      tags: keywords.slice(0, 5),
    };

    const updatedSummary = `${bestBundle.summary} Now also incorporates: ${trimmed.replace(/\.$/, '')}.`;
    const updatedPublicDesc = `${bestBundle.publicDescription} Plus: ${trimmed.replace(/\.$/, '')}.`;

    const updatedBundle: FeatureBundle = {
      ...bestBundle,
      summary: updatedSummary,
      publicDescription: updatedPublicDesc,
      feasibilityScore: Number(Math.min(9.9, bestBundle.feasibilityScore + 0.1).toFixed(1)),
      sourceIdeaIds: [...bestBundle.sourceIdeaIds, newIdeaId],
      tags: Array.from(new Set([...bestBundle.tags, ...keywords.slice(0, 4)])),
      status: 'Planned',
      updatedAt: 'Just now',
    };

    return {
      action: 'merge_existing',
      idea: mergedIdea,
      updatedBundle,
      engineUsed: 'simulator',
      provider: 'simulator',
    };
  }

  // 3. Check semantic overlap with Pending ideas to form a BRAND-NEW Bundle
  const pendingIdeas = workspace.ideas.filter((i) => i.status === 'pending');
  const matchedPending: RawIdea[] = [];
  for (const pending of pendingIdeas) {
    const pendingTokens = [...pending.tags, ...extractKeywords(pending.text)];
    if (overlapScore(keywords, pendingTokens) >= 1.0) {
      matchedPending.push(pending);
    }
  }

  if (matchedPending.length > 0) {
    const newBundleId = `bundle-${Date.now()}`;
    const combinedTexts = [...matchedPending.map((i) => i.text), trimmed];
    const combinedLower = combinedTexts.join(' ').toLowerCase();

    let generatedTitle = 'Unified Community & Experience Bundle';
    if (combinedLower.includes('merch') || combinedLower.includes('rfid') || combinedLower.includes('wristband')) {
      generatedTitle = 'RFID-Verified Exclusive Merch & Fast-Lane Drops';
    } else if (combinedLower.includes('church') || combinedLower.includes('group') || combinedLower.includes('reading')) {
      generatedTitle = 'Community Group Reading Plans & Shared Circles';
    } else {
      const topWords = keywords.slice(0, 3).map((w) => w.charAt(0).toUpperCase() + w.slice(1));
      generatedTitle = `${topWords.join(' & ')} Experience Bundle`;
    }

    const summary = `Synthesizes ${combinedTexts.length} complementary raw ideas into a single high-impact initiative: ${combinedTexts.join(' + ')}.`;
    const publicDescription = `A new community-driven upgrade combining ${matchedPending[0].text.replace(/\.$/, '').toLowerCase()} with ${trimmed.replace(/\.$/, '').toLowerCase()}.`;
    const effort: EffortSize = combinedTexts.length >= 3 ? 'L' : 'M';

    const createdBundle: FeatureBundle = {
      id: newBundleId,
      title: generatedTitle,
      summary,
      publicDescription,
      feasibilityScore: 8.9,
      effort,
      status: 'Planned',
      isPublic: false,
      upvotes: 1,
      hasUpvoted: false,
      sourceIdeaIds: [...matchedPending.map((i) => i.id), newIdeaId],
      tags: Array.from(new Set([...keywords, ...matchedPending.flatMap((i) => i.tags)])).slice(0, 8),
      updatedAt: 'Just now',
    };

    const bundledIdea: RawIdea = {
      id: newIdeaId,
      text: trimmed,
      author,
      createdAt: 'Just now',
      status: 'bundled',
      bundleId: newBundleId,
      feasibilityScore: 8.9,
      aiReasoning: `Detected strong complementarity with ${matchedPending.length} pending idea(s). Synthesized into a new Private Draft Bundle: "${generatedTitle}".`,
      tags: keywords.slice(0, 5),
    };

    return {
      action: 'create_bundle',
      idea: bundledIdea,
      createdBundle,
      matchedPendingIdeaIds: matchedPending.map((i) => i.id),
      engineUsed: 'simulator',
      provider: 'simulator',
    };
  }

  // 4. Otherwise, store as a valid Pending / Unbundled idea
  const pendingIdea: RawIdea = {
    id: newIdeaId,
    text: trimmed,
    author,
    createdAt: 'Just now',
    status: 'pending',
    feasibilityScore: 7.6,
    aiReasoning:
      'Feasible and aligned with product domain, but no existing bundle or pending idea shares enough semantic overlap yet. Queued in Private Inbox awaiting complementary signals.',
    tags: keywords.slice(0, 5),
  };

  return {
    action: 'pending',
    idea: pendingIdea,
    engineUsed: 'simulator',
    provider: 'simulator',
  };
}

export async function evaluateAndBundleIdea(
  workspace: Workspace,
  rawText: string,
  author = 'Team Member',
  onFallback?: () => void,
): Promise<AIEvaluationOutcome> {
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
          summary: b.summary,
          tags: b.tags,
        })),
        pendingIdeas: workspace.ideas
          .filter((i) => i.status === 'pending')
          .map((i) => ({ id: i.id, text: i.text })),
        newIdea: rawText,
      }),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        fallback?: boolean;
        provider?: string;
        result?: Record<string, unknown>;
      };

      if (!data.fallback && data.result && typeof data.result.action === 'string') {
        const r = data.result;
        const newIdeaId = `idea-${Date.now()}`;
        const keywords = extractKeywords(rawText);

        if (r.action === 'merge_existing' && typeof r.targetBundleId === 'string') {
          const target = workspace.bundles.find((b) => b.id === r.targetBundleId);
          if (target) {
            const mergedIdea: RawIdea = {
              id: newIdeaId,
              text: rawText.trim(),
              author,
              createdAt: 'Just now',
              status: 'bundled',
              bundleId: target.id,
              feasibilityScore: Number(r.updatedFeasibilityScore) || target.feasibilityScore,
              aiReasoning: String(r.aiReasoning || `Merged into "${target.title}".`),
              tags: keywords.slice(0, 5),
            };
            const updatedBundle: FeatureBundle = {
              ...target,
              title: String(r.updatedTitle || target.title),
              summary: String(r.updatedSummary || target.summary),
              publicDescription: String(r.updatedPublicDescription || target.publicDescription),
              feasibilityScore: Number(r.updatedFeasibilityScore) || target.feasibilityScore,
              effort: (['S', 'M', 'L'].includes(String(r.updatedEffort)) ? r.updatedEffort : target.effort) as EffortSize,
              sourceIdeaIds: [...target.sourceIdeaIds, newIdeaId],
              status: 'Planned',
              updatedAt: 'Just now',
            };
            return {
              action: 'merge_existing',
              idea: mergedIdea,
              updatedBundle,
              engineUsed: 'live',
              provider: data.provider,
            };
          }
        }

        const proposedMatchIds = new Set(Array.isArray(r.matchedPendingIdeaIds) ? r.matchedPendingIdeaIds : []);
        const matchedIds = workspace.ideas
          .filter((idea) => idea.status === 'pending' && proposedMatchIds.has(idea.id))
          .map((idea) => idea.id);
        if (r.action === 'create_bundle' && matchedIds.length > 0 && r.newBundle && typeof r.newBundle === 'object') {
          const nb = r.newBundle as Record<string, unknown>;
          const newBundleId = `bundle-${Date.now()}`;
          const createdBundle: FeatureBundle = {
            id: newBundleId,
            title: String(nb.title || 'New Feature Bundle'),
            summary: String(nb.summary || rawText),
            publicDescription: String(nb.publicDescription || nb.summary || rawText),
            feasibilityScore: Number(nb.feasibilityScore) || 8.7,
            effort: (['S', 'M', 'L'].includes(String(nb.effort)) ? nb.effort : 'M') as EffortSize,
            status: 'Planned',
            isPublic: false,
            upvotes: 1,
            hasUpvoted: false,
            sourceIdeaIds: [...matchedIds, newIdeaId],
            tags: keywords.slice(0, 6),
            updatedAt: 'Just now',
          };
          const idea: RawIdea = {
            id: newIdeaId,
            text: rawText.trim(),
            author,
            createdAt: 'Just now',
            status: 'bundled',
            bundleId: newBundleId,
            feasibilityScore: createdBundle.feasibilityScore,
            aiReasoning: String(r.aiReasoning || `Synthesized into new bundle "${createdBundle.title}".`),
            tags: keywords.slice(0, 5),
          };
          return {
            action: 'create_bundle',
            idea,
            createdBundle,
            matchedPendingIdeaIds: matchedIds,
            engineUsed: 'live',
            provider: data.provider,
          };
        }

        if (r.action === 'rejected' || r.action === 'pending') {
          const idea: RawIdea = {
            id: newIdeaId,
            text: rawText.trim(),
            author,
            createdAt: 'Just now',
            status: r.action,
            feasibilityScore: Number(r.feasibilityScore) || (r.action === 'rejected' ? 2.5 : 7.5),
            aiReasoning: String(r.aiReasoning || 'Evaluated by AI Synthesizer.'),
            tags: keywords.slice(0, 5),
          };
          return {
            action: r.action,
            idea,
            engineUsed: 'live',
            provider: data.provider,
          };
        }
      }
    }
  } catch {
    // Fall through cleanly to simulator
  }

  onFallback?.();
  return runFallbackEvaluation(workspace, rawText, author);
}

export interface IdeaCoachSuggestion {
  polishedIdea: string;
  clarifyingQuestion: string;
  qualityTip: string;
}

export async function coachUserIdea(
  workspace: Workspace,
  rawText: string
): Promise<IdeaCoachSuggestion> {
  const trimmed = rawText.trim();
  try {
    const res = await fetch('/api/ai/coach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company: workspace.name,
        domain: workspace.domain,
        rawIdea: trimmed,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        fallback?: boolean;
        result?: Partial<IdeaCoachSuggestion>;
      };
      if (!data.fallback && data.result?.polishedIdea) {
        return {
          polishedIdea: data.result.polishedIdea,
          clarifyingQuestion:
            data.result.clarifyingQuestion ||
            'When in your daily flow would you use this most?',
          qualityTip:
            data.result.qualityTip || 'Clear trigger + concrete user benefit.',
        };
      }
    }
  } catch {
    // Fall back to deterministic coach
  }

  const lower = trimmed.toLowerCase();
  if (lower.includes('notif') || lower.includes('remind') || lower.includes('alert')) {
    return {
      polishedIdea: `Add customizable, time-aware push notifications in ${workspace.name} so users only receive high-value alerts when it matters most.`,
      clarifyingQuestion: 'Should users pick a quiet-hours window or trigger alerts only for live events?',
      qualityTip: 'Specifying timing & user control makes notifications 3x more likely to be bundled.',
    };
  }
  if (lower.includes('merch') || lower.includes('vip') || lower.includes('rfid') || lower.includes('wristband')) {
    return {
      polishedIdea: `Unlock RFID-verified fast-lane access and exclusive on-site merch drops inside ${workspace.name} for checked-in attendees.`,
      clarifyingQuestion: 'Should this perk apply to all checked-in wristbands or only VIP/early-bird tiers?',
      qualityTip: 'Linking physical check-in telemetry to commerce creates an immediate revenue hook.',
    };
  }
  if (lower.includes('widget') || lower.includes('streak') || lower.includes('verse') || lower.includes('journal')) {
    return {
      polishedIdea: `Add a home/lock-screen widget in ${workspace.name} displaying today's personalized reflection and active streak counter with 1-tap check-in.`,
      clarifyingQuestion: 'Would you prefer a minimal verse-only widget or an interactive streak tracker?',
      qualityTip: 'Tying a new surface directly to an existing daily habit boosts Day-7 retention.',
    };
  }

  return {
    polishedIdea: `Introduce "${trimmed.replace(/\.$/, '')}" in ${workspace.name} with a streamlined 1-tap workflow tailored to ${workspace.domain.toLowerCase()}.`,
    clarifyingQuestion: 'What specific friction point does this remove for you today?',
    qualityTip: 'Adding the exact user goal helps the AI Synthesizer merge your idea into the right bundle.',
  };
}

export interface BundleROIMetrics {
  priorityRank: number;
  priorityScore: number;
  estimatedLift: string;
  churnRisk: 'High' | 'Medium' | 'Low';
  churnReason: string;
}

export function computeBundleROI(
  workspace: Workspace,
  bundle: FeatureBundle
): BundleROIMetrics {
  const scoreFor = (b: FeatureBundle) => {
    const effortWeight = b.effort === 'S' ? 1.25 : b.effort === 'M' ? 1.0 : 0.8;
    return (
      b.feasibilityScore * 8 +
      b.sourceIdeaIds.length * 12 +
      Math.min(b.upvotes, 500) * 0.12
    ) * effortWeight;
  };

  const ranked = [...workspace.bundles].sort((a, b) => scoreFor(b) - scoreFor(a));
  const priorityRank = Math.max(1, ranked.findIndex((b) => b.id === bundle.id) + 1);
  const priorityScore = Math.round(scoreFor(bundle));

  const isCommerce =
    workspace.techStack.some((t) => /stripe|shopify|rfid/i.test(t)) ||
    /merch|drop|checkout|vip/i.test(bundle.title);

  const liftPct = Math.min(38, Math.round(12 + bundle.sourceIdeaIds.length * 4 + bundle.feasibilityScore));
  const estimatedLift = isCommerce
    ? `+${liftPct}% Fan Conversion & Per-Cap Spend`
    : `+${liftPct}% Day-7 Retention & Weekly Active Sessions`;

  const churnRisk: 'High' | 'Medium' | 'Low' =
    bundle.upvotes >= 100 || bundle.sourceIdeaIds.length >= 3
      ? 'High'
      : bundle.sourceIdeaIds.length >= 2
        ? 'Medium'
        : 'Low';

  const churnReason =
    churnRisk === 'High'
      ? `Strong multi-signal demand (${bundle.sourceIdeaIds.length} merged ideas, ${bundle.upvotes} upvotes). Delaying risks user drop-off.`
      : churnRisk === 'Medium'
        ? `Growing cluster of ${bundle.sourceIdeaIds.length} related requests; bundling now prevents roadmap fragmentation.`
        : 'Early-stage signal; low immediate churn risk if scheduled for next quarter.';

  return {
    priorityRank,
    priorityScore,
    estimatedLift,
    churnRisk,
    churnReason,
  };
}

export interface LocalModelsInfo {
  activeModel: string;
  loadedModels: string[];
  availableModels: string[];
}

export async function fetchLocalModels(): Promise<LocalModelsInfo> {
  try {
    const res = await fetch('/api/ai/models');
    if (res.ok) {
      return (await res.json()) as LocalModelsInfo;
    }
  } catch {
    // Offline fallback
  }
  return {
    activeModel: 'google/gemma-4-e4b',
    loadedModels: [],
    availableModels: ['google/gemma-4-e4b', 'qwen3.5-4b'],
  };
}

export async function setActiveLocalModel(model: string): Promise<{
  activeModel: string;
  provider: string;
  researchSynced: boolean;
}> {
  const res = await fetch('/api/ai/model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }),
  });
  if (!res.ok) {
    throw new Error('Failed to switch local model');
  }
  return (await res.json()) as {
    activeModel: string;
    provider: string;
    researchSynced: boolean;
  };
}

export function formatShortModelName(model: string): string {
  const lower = model.toLowerCase();
  if (lower.includes('gemma-4') || lower.includes('gemma4')) return 'Gemma 4';
  if (lower.includes('gemma')) return 'Gemma';
  if (lower.includes('qwen3.5') || lower.includes('qwen-3.5')) return 'Qwen 3.5';
  if (lower.includes('qwen')) return 'Qwen';
  if (lower.includes('llama')) return 'Llama';
  const last = model.split('/').pop() || model;
  return last.length > 18 ? `${last.slice(0, 16)}…` : last;
}
