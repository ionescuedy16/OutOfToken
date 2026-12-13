import { useState, useEffect, useCallback, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  Account,
  AdminRole,
  AIEvaluationOutcome,
  AIMode,
  DeepResearchReport,
  FeatureBundle,
  PublishPolicy,
  SavedCanvasGateReview,
  Workspace,
  WorkspaceArtistRef,
  WorkspaceCanvasGateConfig,
  WorkspaceFestivalLab,
} from './types';
import {
  createCanvasGateWorkspace,
  createDefaultUsersForDepartments,
  createSeedWorkspaces,
  DEFAULT_DEPARTMENTS,
} from './data/seedWorkspaces';
import {
  evaluateAndBundleIdea,
  fetchAIStatus,
  fetchLocalModels,
  setActiveLocalModel,
} from './services/aiEngine';
import { fetchCurrentUser, logoutAccount } from './services/authClient';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar, type AdminTab } from './components/Header';
import { KpiHeaderBand, type SortOrder } from './components/KpiHeaderBand';
import { IdeaStudioTab } from './components/IdeaStudioTab';
import { IdeaGraphTab } from './components/IdeaGraphTab';
import { ArtistResearchTab } from './components/ArtistResearchTab';
import { LineupOptimizerTab } from './components/LineupOptimizerTab';
import { DigitalTwinTab } from './components/DigitalTwinTab';
import { BlueprintTab } from './components/BlueprintTab';
import { MonitorTab } from './components/MonitorTab';
import { StatisticsTab } from './components/StatisticsTab';
import { EditStackDrawer, ManageUsersModal, NewWorkspaceModal } from './components/Modals';
import {
  beginIdeaRun,
  clearIdeaRuns,
  defaultCanvasForWorkspace,
  factsForIdea,
  getPublishPolicy,
  IDEA_RESULTS,
  isGateEnforced,
  mergeExternalRuns,
  recordIdeaStep,
  reviewIdeaWithGate,
  useIdeaRuns,
  WORKSPACE_STORAGE_KEY,
  type IdeaGateResult,
  type IdeaRun,
} from './services/ideaMonitor';

const AI_PROVIDER_NAMES: Record<string, string> = {
  lmstudio: 'LM Studio',
  openai: 'OpenAI',
  gemini: 'Gemini',
};

function defaultFestivalLab(): WorkspaceFestivalLab {
  const now = new Date().toISOString();
  const iterId = 'iter-default';
  return {
    researchedArtists: [],
    activeIterationId: iterId,
    iterations: [
      {
        id: iterId,
        name: 'Iteration 1 · Main Festival',
        createdAt: now,
        updatedAt: now,
        startDate: '2026-07-09',
        days: 4,
        country: 'RO',
        artistIds: [],
        userGoal: 'Maximize audience satisfaction and stage balance',
        priorities: {
          audience_satisfaction: 0.35,
          audience_distribution: 0.2,
          artist_exposure: 0.15,
          genre_diversity: 0.15,
          operational_feasibility: 0.15,
        },
        result: null,
      },
    ],
  };
}

function normalizeWorkspace(ws: Workspace): Workspace {
  const rawDepts = ws.departments?.length ? ws.departments : DEFAULT_DEPARTMENTS;
  const depts = rawDepts.includes('Other') ? rawDepts : [...rawDepts, 'Other'];
  const hasGenericUsers =
    !ws.users?.length ||
    (['ws-canvasgate', 'ws-bible-chat', 'ws-beach-please'].includes(ws.id) &&
      ws.users.some((u) => u.name === 'Alex Ionescu'));
  const users = hasGenericUsers
    ? createDefaultUsersForDepartments(depts, ws.id)
    : ws.users!;
  const premiumFeatures =
    ws.id === 'ws-beach-please'
      ? (['artist-research', 'lineup-optimizer', 'digital-twin'] as Workspace['premiumFeatures'])
      : ws.premiumFeatures;

  return {
    ...ws,
    departments: depts,
    users,
    premiumFeatures,
    canvasGate: {
      canvasFile: ws.canvasGate?.canvasFile ?? defaultCanvasForWorkspace(ws),
      enforceGate: ws.canvasGate?.publishPolicy === 'gate_enforced',
      publishPolicy: ws.canvasGate?.publishPolicy ?? 'auto_draft',
    },
  };
}

function loadInitialWorkspaces(): Workspace[] {
  try {
    const saved = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Workspace[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const list = parsed.some((workspace) => workspace.id === 'ws-canvasgate')
          ? parsed
          : [...parsed, createCanvasGateWorkspace()];
        return list.map(normalizeWorkspace);
      }
    }
  } catch {
    // Ignore corrupt storage
  }
  return createSeedWorkspaces();
}

function defaultWorkspaceId(list: Workspace[]): string {
  const populated = list.find((w) => w.bundles.length > 0 && w.ideas.length > 0);
  return populated?.id ?? list[0].id;
}

function applyApprovedOutcome(
  ws: Workspace,
  outcome: AIEvaluationOutcome,
  gateVerdict?: IdeaGateResult['verdict'],
  gateRule?: string
): { workspace: Workspace; detail: string; highlightedBundleId: string | null } {
  const effectiveAction =
    gateVerdict && gateVerdict !== 'needs_input' ? gateVerdict : outcome.action;
  const existingIdeaIndex = ws.ideas.findIndex((i) => i.id === outcome.idea.id);

  const upsertIdea = (nextIdea: AIEvaluationOutcome['idea']) =>
    existingIdeaIndex >= 0
      ? ws.ideas.map((i) => (i.id === nextIdea.id ? nextIdea : i))
      : [nextIdea, ...ws.ideas];

  if (effectiveAction === 'merge_existing' && outcome.updatedBundle) {
    const targetExists = ws.bundles.some((b) => b.id === outcome.updatedBundle!.id);
    if (targetExists) {
      const mergedIdea = {
        ...outcome.idea,
        status: 'bundled' as const,
        bundleId: outcome.updatedBundle.id,
      };
      return {
        workspace: {
          ...ws,
          ideas: upsertIdea(mergedIdea),
          bundles: ws.bundles.map((b) =>
            b.id === outcome.updatedBundle!.id
              ? {
                  ...outcome.updatedBundle!,
                  sourceIdeaIds: Array.from(
                    new Set([...b.sourceIdeaIds, mergedIdea.id])
                  ),
                }
              : b
          ),
        },
        detail: `BundleForge · ${outcome.updatedBundle.title}`,
        highlightedBundleId: outcome.updatedBundle.id,
      };
    }
  }

  if (effectiveAction === 'create_bundle' && outcome.createdBundle) {
    const validPendingIds = new Set(
      (outcome.matchedPendingIdeaIds || []).filter((id) =>
        ws.ideas.some((i) => i.id === id && i.status === 'pending')
      )
    );
    if (validPendingIds.size > 0) {
      const autoPublic = getPublishPolicy(ws) === 'auto_public';
      const created = {
        ...outcome.createdBundle,
        isPublic: autoPublic ? true : outcome.createdBundle.isPublic,
      };
      const bundledIdea = {
        ...outcome.idea,
        status: 'bundled' as const,
        bundleId: created.id,
      };
      const updatedIdeas = upsertIdea(bundledIdea).map((i) =>
        validPendingIds.has(i.id)
          ? { ...i, status: 'bundled' as const, bundleId: created.id }
          : i
      );
      return {
        workspace: {
          ...ws,
          ideas: updatedIdeas,
          bundles: [created, ...ws.bundles],
        },
        detail: `BundleForge · ${created.title}${autoPublic ? ' (Auto-Public)' : ' (Draft)'}`,
        highlightedBundleId: created.id,
      };
    }
  }

  if (effectiveAction === 'rejected' || effectiveAction === 'duplicate') {
    const rejectedIdea = {
      ...outcome.idea,
      status: 'rejected' as const,
      bundleId: undefined,
      aiReasoning: gateRule
        ? `CanvasGate (${effectiveAction} · ${gateRule}): ${outcome.idea.aiReasoning}`
        : outcome.idea.aiReasoning,
    };
    return {
      workspace: {
        ...ws,
        ideas: upsertIdea(rejectedIdea),
      },
      detail: `BundleForge · ${IDEA_RESULTS[effectiveAction]}`,
      highlightedBundleId: null,
    };
  }

  const pendingIdea = {
    ...outcome.idea,
    status: 'pending' as const,
    bundleId: undefined,
  };
  return {
    workspace: {
      ...ws,
      ideas: upsertIdea(pendingIdea),
    },
    detail: `BundleForge · ${IDEA_RESULTS.pending}`,
    highlightedBundleId: null,
  };
}

export function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>(loadInitialWorkspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() =>
    defaultWorkspaceId(loadInitialWorkspaces())
  );
  const [adminTab, setAdminTab] = useState<AdminTab>(() => {
    const view = new URLSearchParams(location.search).get('view');
    if (
      view === 'monitor' ||
      view === 'blueprint' ||
      view === 'graph' ||
      view === 'artist-research' ||
      view === 'lineup-optimizer'
    ) {
      return view;
    }
    return 'studio';
  });
  const [currentUser, setCurrentUser] = useState<Account | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const initialInviteCode = useRef<string>(
    new URLSearchParams(location.search).get('invite')?.trim() ?? ''
  );

  const [selectedBundleId, setSelectedBundleId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent');
  const [composerOpen, setComposerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [aiMode, setAiMode] = useState<AIMode>('simulator');
  const [aiProvider, setAiProvider] = useState<string>('simulator');
  const [configuredProvider, setConfiguredProvider] = useState<string>();
  const [activeLocalModel, setActiveLocalModelState] = useState<string>('google/gemma-4-e4b');
  const [availableLocalModels, setAvailableLocalModels] = useState<string[]>([
    'google/gemma-4-e4b',
    'qwen3.5-4b',
    'unsloth/Qwen3.5-4B-MTP-GGUF:Q4_K_M',
  ]);
  const [loadedLocalModels, setLoadedLocalModels] = useState<string[]>([]);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const pendingRoutes = useRef(new Map<string, { runId: string; detail: string }>());
  const sharedVersionRef = useRef<number>(0);
  const skipNextPushRef = useRef<boolean>(false);
  const hasHydratedSharedRef = useRef<boolean>(false);
  const [analysisStage, setAnalysisStage] = useState('');
  const [lastHighlightedBundleId, setLastHighlightedBundleId] = useState<string | null>(null);
  const [lastBannerMessage, setLastBannerMessage] = useState<string | null>(null);

  const [isEditStackOpen, setIsEditStackOpen] = useState(false);
  const [isNewWorkspaceOpen, setIsNewWorkspaceOpen] = useState(false);
  const [isManageUsersOpen, setIsManageUsersOpen] = useState(false);

  const monitorRuns = useIdeaRuns();
  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0];
  const activeDepartments = activeWorkspace.departments?.length
    ? activeWorkspace.departments
    : DEFAULT_DEPARTMENTS;

  const adminRole: AdminRole =
    currentUser?.role === 'departmentAdmin'
      ? {
          kind: 'departmentAdmin',
          department: currentUser.department || activeDepartments[0],
        }
      : { kind: 'admin' };

  useEffect(() => {
    let cancelled = false;
    fetchCurrentUser()
      .then((user) => {
        if (!cancelled) setCurrentUser(user);
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspaces));
    } catch {
      // Ignore storage quota errors
    }
    if (pendingRoutes.current.size) {
      for (const workspace of workspaces) {
        for (const idea of workspace.ideas) {
          const route = pendingRoutes.current.get(idea.id);
          if (!route) continue;
          recordIdeaStep(route.runId, 'routed', route.detail, { applied: true });
          pendingRoutes.current.delete(idea.id);
        }
      }
    }
    if (!hasHydratedSharedRef.current || !currentUser) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    fetch('/api/shared/workspaces', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaces }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { version?: number } | null) => {
        if (data && typeof data.version === 'number') {
          sharedVersionRef.current = Math.max(sharedVersionRef.current, data.version);
        }
      })
      .catch(() => {
        // Offline / static mode
      });
  }, [workspaces, currentUser]);

  // Initial hydration + live polling from shared server store (syncs with Boundle GO mobile)
  useEffect(() => {
    let cancelled = false;
    const syncFromServer = async (isInitial: boolean) => {
      try {
        const res = await fetch('/api/shared/state', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          version: number;
          workspaces?: Workspace[];
          runs?: IdeaRun[];
        };
        if (cancelled) return;
        if (Array.isArray(data.runs) && data.runs.length > 0) {
          mergeExternalRuns(data.runs);
        }
        if (isInitial) {
          hasHydratedSharedRef.current = true;
          if (data.version <= 1 && currentUser?.role === 'admin') {
            // Fresh server: seed server with desktop's current workspaces
            const pushRes = await fetch('/api/shared/workspaces', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ workspaces }),
            });
            if (pushRes.ok) {
              const pushed = (await pushRes.json()) as { version: number };
              sharedVersionRef.current = pushed.version;
            }
            return;
          }
        }
        if (
          typeof data.version === 'number' &&
          data.version > sharedVersionRef.current &&
          Array.isArray(data.workspaces) &&
          data.workspaces.length > 0
        ) {
          sharedVersionRef.current = data.version;
          skipNextPushRef.current = true;
          setWorkspaces(data.workspaces.map(normalizeWorkspace));
        }
      } catch {
        hasHydratedSharedRef.current = true;
      }
    };

    void syncFromServer(true);
    const timer = window.setInterval(() => {
      void syncFromServer(false);
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchAIStatus().then(({ mode, provider }) => {
      setAiMode(mode);
      setAiProvider(provider);
      setConfiguredProvider(provider);
    });
    fetchLocalModels().then((info) => {
      if (info.activeModel) setActiveLocalModelState(info.activeModel);
      if (info.availableModels.length > 0) setAvailableLocalModels(info.availableModels);
      setLoadedLocalModels(info.loadedModels);
    });
  }, []);

  const handleChangeLocalModel = async (model: string) => {
    setActiveLocalModelState(model);
    try {
      const updated = await setActiveLocalModel(model);
      setActiveLocalModelState(updated.activeModel);
      setAiMode('live');
      setAiProvider(updated.provider);
      setConfiguredProvider(updated.provider);
      setLastBannerMessage(
        `Model local activ schimbat pe ${updated.activeModel}${
          updated.researchSynced ? ' (sincronizat și cu Artist Research)' : ''
        }.`
      );
    } catch {
      setLastBannerMessage(`Nu s-a putut schimba modelul local la ${model}.`);
    }
  };

  const updateWorkspaceById = useCallback(
    (workspaceId: string, updater: (ws: Workspace) => Workspace) => {
      setWorkspaces((prev) =>
        prev.map((ws) => (ws.id === workspaceId ? updater(ws) : ws))
      );
    },
    []
  );

  const updateActiveWorkspace = useCallback(
    (updater: (ws: Workspace) => Workspace) => {
      updateWorkspaceById(activeWorkspace.id, updater);
    },
    [activeWorkspace.id, updateWorkspaceById]
  );

  const handleSelectWorkspace = (id: string) => {
    setActiveWorkspaceId(id);
    setSelectedBundleId(null);
    setLastBannerMessage(null);
    setLastHighlightedBundleId(null);
    const nextWs = workspaces.find((w) => w.id === id);
    if (
      (adminTab === 'artist-research' && !nextWs?.premiumFeatures?.includes('artist-research')) ||
      (adminTab === 'lineup-optimizer' && !nextWs?.premiumFeatures?.includes('lineup-optimizer'))
    ) {
      setAdminTab('studio');
    }
  };

  const handleNavigate = (tab: AdminTab) => {
    setAdminTab(tab);
  };

  const handleCycleSort = () => {
    setSortOrder((prev) =>
      prev === 'recent' ? 'feasibility' : prev === 'feasibility' ? 'upvotes' : 'recent'
    );
  };

  const handleResetDemo = () => {
    if (currentUser?.role !== 'admin') return;
    const fresh = createSeedWorkspaces();
    pendingRoutes.current.clear();
    clearIdeaRuns();
    localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    setWorkspaces(fresh);
    setActiveWorkspaceId(defaultWorkspaceId(fresh));
    setSelectedBundleId(null);
    setAdminTab('studio');
    setLastHighlightedBundleId(null);
    setLastBannerMessage('Demo data reset to clean stage-ready state.');
  };

  const handleSubmitIdea = async (
    text: string,
    author = 'Team Member',
    department?: string
  ) => {
    if (isAnalyzing) return;
    const targetWorkspace = activeWorkspace;
    const dept = department || targetWorkspace.departments?.[0] || 'Product & Tech';
    const canvasFile = defaultCanvasForWorkspace(targetWorkspace);
    const enforced = isGateEnforced(targetWorkspace);
    const runId = beginIdeaRun(targetWorkspace, text);
    setIsAnalyzing(true);
    setLastBannerMessage(null);
    setLastHighlightedBundleId(null);

    const evaluator =
      configuredProvider === 'lmstudio'
        ? 'Gemma (LM Studio)'
        : (configuredProvider && AI_PROVIDER_NAMES[configuredProvider]) ||
          'Evaluatorul de idei';
    setAnalysisStage(`${evaluator} analizează ideea (${dept})…`);
    recordIdeaStep(runId, 'evaluating', `Cerere trimisă către ${evaluator} · Departament: ${dept}.`);
    try {
      const rawOutcome = await evaluateAndBundleIdea(targetWorkspace, text, author, () => {
        setAnalysisStage('Rulează evaluatorul de rezervă…');
        recordIdeaStep(
          runId,
          'fallback',
          'BundleForge a trecut la evaluatorul de rezervă.'
        );
      });
      const outcome: AIEvaluationOutcome = {
        ...rawOutcome,
        idea: { ...rawOutcome.idea, department: dept },
        createdBundle: rawOutcome.createdBundle
          ? { ...rawOutcome.createdBundle, department: dept }
          : undefined,
      };
      const provider = outcome.provider ?? outcome.engineUsed;
      const engineName =
        provider === 'lmstudio'
          ? 'Gemma (LM Studio)'
          : AI_PROVIDER_NAMES[provider] ?? provider;
      if (
        !recordIdeaStep(
          runId,
          'evaluated',
          `${engineName} · ${IDEA_RESULTS[outcome.action]}`,
          {
            ideaId: outcome.idea.id,
            proposedOutcome: outcome,
            evaluation: {
              action: outcome.action,
              provider,
              reason: outcome.idea.aiReasoning,
            },
          }
        )
      ) {
        return;
      }

      setAnalysisStage(`CanvasGate verifică ${canvasFile}…`);
      const gateResult = await reviewIdeaWithGate(
        runId,
        factsForIdea(targetWorkspace, outcome),
        canvasFile
      );

      setAiMode(outcome.engineUsed);
      if (outcome.provider) setAiProvider(outcome.provider);

      // REAL ENFORCEMENT: When enforceGate is enabled and CanvasGate returns needs_input (or fails),
      // hold the idea safely in Pending Inbox until facts are verified in Monitor!
      if (enforced && (!gateResult || gateResult.verdict === 'needs_input')) {
        const heldIdea = {
          ...outcome.idea,
          status: 'pending' as const,
          bundleId: undefined,
          aiReasoning: `CanvasGate (${gateResult?.verdict ?? 'unverified'} · ${gateResult?.gate ?? 'gate'}) a reținut ideea în Pending Inbox până la confirmarea faptelor. Propunere ${engineName}: ${IDEA_RESULTS[outcome.action]}.`,
        };
        recordIdeaStep(
          runId,
          'gate_blocked',
          `Enforcement activ: ideea a fost plasată în Pending Inbox până la confirmarea faptelor (${gateResult?.gate ?? 'CanvasGate'}).`,
          { applied: false }
        );
        updateWorkspaceById(targetWorkspace.id, (ws) => ({
          ...ws,
          ideas: [heldIdea, ...ws.ideas],
        }));
        setLastBannerMessage(
          `CanvasGate (${canvasFile}) a oprit routarea automată (${gateResult?.verdict ?? 'needs_input'} · ${gateResult?.gate ?? 'verificare'}). Confirmă faptele în Monitor pentru a aplica decizia.`
        );
        return;
      }

      if (
        !recordIdeaStep(
          runId,
          'routing',
          enforced && gateResult
            ? `CanvasGate a aprobat (${IDEA_RESULTS[gateResult.verdict]}). BundleForge aplică schimbarea.`
            : 'BundleForge aplică rezultatul evaluatorului.'
        )
      ) {
        return;
      }

      let routedDetail = `BundleForge · ${IDEA_RESULTS[outcome.action]}`;
      let highlighted: string | null = null;
      updateWorkspaceById(targetWorkspace.id, (ws) => {
        const res = applyApprovedOutcome(
          ws,
          outcome,
          enforced ? gateResult?.verdict : undefined,
          gateResult?.gate
        );
        routedDetail = res.detail;
        highlighted = res.highlightedBundleId;
        return res.workspace;
      });

      pendingRoutes.current.set(outcome.idea.id, { runId, detail: routedDetail });
      if (highlighted) setLastHighlightedBundleId(highlighted);

      const finalAction = enforced && gateResult ? gateResult.verdict : outcome.action;
      if (finalAction === 'merge_existing' && outcome.updatedBundle) {
        setLastBannerMessage(
          `Merged into "${outcome.updatedBundle.title}" — verified by ${canvasFile}.`
        );
      } else if (finalAction === 'create_bundle' && outcome.createdBundle) {
        setLastBannerMessage(
          `Synthesized new Draft Bundle: "${outcome.createdBundle.title}"!`
        );
      } else if (finalAction === 'rejected' || finalAction === 'duplicate') {
        setLastBannerMessage(
          `CanvasGate marked as ${IDEA_RESULTS[finalAction]} (${gateResult?.gate ?? 'policy'}).`
        );
      } else {
        setLastBannerMessage(
          'Added to Pending Inbox — will auto-bundle when a complementary idea arrives.'
        );
      }
    } catch (error) {
      recordIdeaStep(
        runId,
        'failed',
        error instanceof Error ? error.message : 'Procesarea ideii a eșuat.'
      );
      setLastBannerMessage('Procesarea ideii a eșuat. Consultă pagina Monitor.');
    } finally {
      setIsAnalyzing(false);
      setAnalysisStage('');
    }
  };

  // Called when a reviewer confirms facts in Monitor -> re-runs CanvasGate -> applies verdict!
  const handleGateVerdictFromMonitor = useCallback(
    (run: IdeaRun, result: IdeaGateResult) => {
      if (!run.enforced || run.applied || result.verdict === 'needs_input') return;
      if (!run.proposedOutcome) return;

      let routedDetail = `BundleForge · ${IDEA_RESULTS[result.verdict]}`;
      let highlighted: string | null = null;
      updateWorkspaceById(run.workspaceId, (ws) => {
        const applied = applyApprovedOutcome(
          ws,
          run.proposedOutcome!,
          result.verdict,
          result.gate
        );
        routedDetail = applied.detail;
        highlighted = applied.highlightedBundleId;
        return applied.workspace;
      });
      if (highlighted) setLastHighlightedBundleId(highlighted);
      recordIdeaStep(
        run.id,
        'routed',
        `Aplicat după aprobare CanvasGate · ${routedDetail}`,
        { applied: true }
      );
    },
    [updateWorkspaceById]
  );

  const handleToggleBundlePublic = (bundleId: string) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) =>
        b.id === bundleId ? { ...b, isPublic: !b.isPublic, updatedAt: 'Just now' } : b
      ),
    }));
  };

  const handleWaitBundle = (bundleId: string) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) =>
        b.id === bundleId
          ? { ...b, status: 'Planned', updatedAt: 'Waiting review' }
          : b
      ),
    }));
    setLastBannerMessage('Draft bundle marked as Wait — kept in Draft Bundles for later review.');
  };

  const handleRemoveBundle = (bundleId: string) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      bundles: ws.bundles.filter((b) => b.id !== bundleId),
      ideas: ws.ideas.map((i) =>
        i.bundleId === bundleId ? { ...i, status: 'pending' as const, bundleId: undefined } : i
      ),
    }));
    setLastBannerMessage('Draft bundle removed — source ideas returned to Pending Inbox.');
  };

  const handleEditBundle = (bundleId: string, title: string, summary: string) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) =>
        b.id === bundleId
          ? { ...b, title, summary, publicDescription: summary, updatedAt: 'Edited' }
          : b
      ),
    }));
    setLastBannerMessage(`Updated draft bundle "${title}".`);
  };

  const handleClearWorkspaceMemory = () => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      ideas: [],
      bundles: [],
      canvasGateReviews: {},
    }));
    setSelectedBundleId(null);
    setLastBannerMessage(`Cleared all ideas & bundles from "${activeWorkspace.name}" memory.`);
  };

  const handleVote = (bundleId: string, direction: 1 | -1) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) => {
        if (b.id !== bundleId) return b;
        const currentVote = b.userVote ?? (b.hasUpvoted ? 1 : 0);
        const nextVote: -1 | 0 | 1 = currentVote === direction ? 0 : direction;
        const delta = nextVote - currentVote;
        return {
          ...b,
          userVote: nextVote,
          hasUpvoted: nextVote === 1,
          upvotes: b.upvotes + delta,
        };
      }),
    }));
  };

  const handleViewBlueprint = (bundleId: string) => {
    setSelectedBundleId(bundleId);
    setAdminTab('blueprint');
  };

  const handleSaveCanvasGateReview = (
    candidateId: string,
    review: SavedCanvasGateReview
  ) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      canvasGateReviews: { ...ws.canvasGateReviews, [candidateId]: review },
    }));
  };

  const handleSaveProfile = (
    newStack: string[],
    canvasGate: WorkspaceCanvasGateConfig,
    departments: string[]
  ) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      techStack: newStack,
      canvasGate,
      departments,
    }));
    setLastBannerMessage(
      `Updated profile: ${canvasGate.canvasFile} · ${departments.length} departments.`
    );
  };

  const handleChangePublishPolicy = (policy: PublishPolicy) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      canvasGate: {
        canvasFile: defaultCanvasForWorkspace(ws),
        enforceGate: policy === 'gate_enforced',
        publishPolicy: policy,
      },
    }));
    const label =
      policy === 'auto_public'
        ? 'Auto-Publish ON (bundle-urile noi se publică direct în feed)'
        : policy === 'gate_enforced'
          ? 'Strict CanvasGate ON (necesită confirmare fapte în Monitor)'
          : 'Auto-Draft ON (bundle-urile noi intră în Automated Drafts pentru review)';
    setLastBannerMessage(label);
  };

  const handleCreateWorkspace = (newWs: Workspace) => {
    if (currentUser?.role !== 'admin') return;
    const hydrated = normalizeWorkspace(newWs);
    setWorkspaces((prev) => [...prev, hydrated]);
    setActiveWorkspaceId(hydrated.id);
    setSelectedBundleId(null);
    setAdminTab('studio');
    setComposerOpen(true);
    setLastBannerMessage(`Created workspace "${hydrated.name}" — ready for raw ideas.`);
  };

  const handleOpenComposer = () => {
    setAdminTab('studio');
    setComposerOpen((o) => !o);
  };

  const handleLogout = async () => {
    await logoutAccount();
    setCurrentUser(null);
    setIsManageUsersOpen(false);
    setIsEditStackOpen(false);
    setIsNewWorkspaceOpen(false);
    setAdminTab('studio');
  };

  const activeFestivalLab = activeWorkspace.festivalLab ?? defaultFestivalLab();
  const activeIteration =
    activeFestivalLab.iterations.find((i) => i.id === activeFestivalLab.activeIterationId) ??
    activeFestivalLab.iterations[0];

  const handleSaveDeepResearch = (workspaceId: string, bundleId: string, report: DeepResearchReport) => {
    updateWorkspaceById(workspaceId, (ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) =>
        b.id === bundleId ? { ...b, deepResearch: report, updatedAt: 'Just now' } : b
      ),
    }));
  };

  const handleDeleteResearch = (workspaceId: string, bundle: FeatureBundle) => {
    updateWorkspaceById(workspaceId, (ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) =>
        b.id === bundle.id ? { ...b, deepResearch: undefined } : b
      ),
    }));
  };

  const handleUpdateFestivalLab = (updater: (prev: WorkspaceFestivalLab) => WorkspaceFestivalLab) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      festivalLab: updater(ws.festivalLab ?? defaultFestivalLab()),
    }));
  };

  const handleSaveWorkspaceArtist = (artist: WorkspaceArtistRef) => {
    handleUpdateFestivalLab((prev) => {
      if (prev.researchedArtists.some((a) => a.id === artist.id)) return prev;
      return { ...prev, researchedArtists: [artist, ...prev.researchedArtists] };
    });
  };

  const handleRemoveWorkspaceArtist = (artistId: string) => {
    handleUpdateFestivalLab((prev) => ({
      ...prev,
      researchedArtists: prev.researchedArtists.filter((a) => a.id !== artistId),
    }));
  };

  const handleAddToOptimizer = (artist: WorkspaceArtistRef) => {
    handleUpdateFestivalLab((prev) => ({
      ...prev,
      researchedArtists: prev.researchedArtists.some((a) => a.id === artist.id)
        ? prev.researchedArtists
        : [artist, ...prev.researchedArtists],
      iterations: prev.iterations.map((iter) =>
        iter.id === prev.activeIterationId && !iter.artistIds.includes(artist.id)
          ? { ...iter, artistIds: [...iter.artistIds, artist.id], updatedAt: new Date().toISOString() }
          : iter
      ),
    }));
  };

  const hasBeachPleasePremium = (
    feature: 'artist-research' | 'lineup-optimizer' | 'digital-twin'
  ) => Boolean(activeWorkspace.premiumFeatures?.includes(feature));

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F5EF] text-[#141414]">
        <div className="flex items-center gap-2.5 text-sm font-medium text-[#52524E]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Se încarcă sesiunea Boundle…</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthScreen
        initialInviteCode={initialInviteCode.current}
        onAuthenticated={(account) => {
          setCurrentUser(account);
          setAdminTab('studio');
          if (initialInviteCode.current) {
            initialInviteCode.current = '';
            window.history.replaceState({}, '', window.location.pathname);
          }
        }}
      />
    );
  }

  const effectiveTab: AdminTab =
    (adminTab === 'statistics' && currentUser.role === 'member') ||
    (adminTab === 'artist-research' && !hasBeachPleasePremium('artist-research')) ||
    (adminTab === 'lineup-optimizer' && !hasBeachPleasePremium('lineup-optimizer')) ||
    (adminTab === 'digital-twin' && !hasBeachPleasePremium('digital-twin'))
      ? 'studio'
      : adminTab;

  return (
    <div className="flex min-h-screen bg-white text-[#141414]">
      <Sidebar
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        adminTab={adminTab}
        activeUser={currentUser}
        aiMode={aiMode}
        aiProviderLabel={AI_PROVIDER_NAMES[aiProvider] ?? aiProvider}
        activeLocalModel={activeLocalModel}
        availableLocalModels={availableLocalModels}
        loadedLocalModels={loadedLocalModels}
        monitorRunCount={monitorRuns.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onChangeLocalModel={(m) => {
          void handleChangeLocalModel(m);
        }}
        onOpenManageUsers={() => setIsManageUsersOpen(true)}
        onLogout={handleLogout}
        onNavigate={handleNavigate}
        onOpenNewWorkspace={() => setIsNewWorkspaceOpen(true)}
        onOpenEditStack={() => setIsEditStackOpen(true)}
        onResetDemo={handleResetDemo}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <KpiHeaderBand
          workspace={activeWorkspace}
          activeUser={currentUser}
          searchQuery={searchQuery}
          sortOrder={sortOrder}
          onSearchChange={setSearchQuery}
          onCycleSort={handleCycleSort}
          onOpenEditStack={() => setIsEditStackOpen(true)}
          onOpenManageUsers={() => setIsManageUsersOpen(true)}
          onToggleComposer={handleOpenComposer}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 bg-white px-5 py-6 lg:px-8 lg:py-7">
          {effectiveTab === 'studio' ? (
            <IdeaStudioTab
              workspace={activeWorkspace}
              adminRole={adminRole}
              activeUser={currentUser}
              searchQuery={searchQuery}
              sortOrder={sortOrder}
              composerOpen={composerOpen}
              isAnalyzing={isAnalyzing}
              analysisStage={analysisStage}
              lastHighlightedBundleId={lastHighlightedBundleId}
              lastBannerMessage={lastBannerMessage}
              onCloseComposer={() => setComposerOpen(false)}
              onOpenComposer={() => setComposerOpen(true)}
              onSubmitIdea={(text, dept) => handleSubmitIdea(text, currentUser.name, dept)}
              onVote={handleVote}
              onToggleBundlePublic={handleToggleBundlePublic}
              onEditBundle={handleEditBundle}
              onWaitBundle={handleWaitBundle}
              onRemoveBundle={handleRemoveBundle}
              onChangePublishPolicy={handleChangePublishPolicy}
              onOpenMemoryControls={() => setIsEditStackOpen(true)}
              onViewBlueprint={handleViewBlueprint}
              onOpenMonitor={() => handleNavigate('monitor')}
            />
          ) : effectiveTab === 'graph' ? (
            <IdeaGraphTab
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              actorRole={adminRole}
              searchQuery={searchQuery}
              initialBundleId={selectedBundleId}
              onSaveDeepResearch={handleSaveDeepResearch}
              onEditBundle={(wsId, bundle) => {
                setActiveWorkspaceId(wsId);
                setSelectedBundleId(bundle.id);
                setAdminTab('studio');
              }}
              onDeleteBundle={(wsId, bundle) => {
                updateWorkspaceById(wsId, (ws) => ({
                  ...ws,
                  bundles: ws.bundles.filter((b) => b.id !== bundle.id),
                }));
              }}
              onDeleteResearch={handleDeleteResearch}
            />
          ) : effectiveTab === 'statistics' ? (
            <StatisticsTab
              workspace={activeWorkspace}
              adminRole={adminRole}
              monitorRunCount={monitorRuns.length}
              onNavigate={handleNavigate}
            />
          ) : effectiveTab === 'artist-research' ? (
            <ArtistResearchTab
              workspaceName={activeWorkspace.name}
              workspaceArtists={activeFestivalLab.researchedArtists}
              activeIterationName={activeIteration?.name ?? 'Iteration 1'}
              optimizerArtistIds={activeIteration?.artistIds ?? []}
              activeLocalModel={activeLocalModel}
              availableLocalModels={availableLocalModels}
              loadedLocalModels={loadedLocalModels}
              onChangeLocalModel={handleChangeLocalModel}
              onSaveWorkspaceArtist={handleSaveWorkspaceArtist}
              onRemoveWorkspaceArtist={handleRemoveWorkspaceArtist}
              onAddToOptimizer={handleAddToOptimizer}
            />
          ) : effectiveTab === 'lineup-optimizer' ? (
            <LineupOptimizerTab
              workspaceName={activeWorkspace.name}
              lab={activeFestivalLab}
              onUpdateLab={handleUpdateFestivalLab}
              onGoToArtistResearch={() => setAdminTab('artist-research')}
              onGoToDigitalTwin={
                hasBeachPleasePremium('digital-twin')
                  ? () => setAdminTab('digital-twin')
                  : undefined
              }
            />
          ) : effectiveTab === 'digital-twin' ? (
            <DigitalTwinTab
              workspaceName={activeWorkspace.name}
              lab={activeFestivalLab}
              onSelectIteration={(iterationId) =>
                handleUpdateFestivalLab((prev) => ({
                  ...prev,
                  activeIterationId: iterationId,
                }))
              }
              onGoToOptimizer={() => setAdminTab('lineup-optimizer')}
            />
          ) : effectiveTab === 'monitor' ? (
            <MonitorTab
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              searchQuery={searchQuery}
              onGateVerdict={handleGateVerdictFromMonitor}
            />
          ) : (
            <BlueprintTab
              key={`${activeWorkspace.id}:${selectedBundleId ?? ''}`}
              workspace={activeWorkspace}
              selectedBundleId={selectedBundleId}
              onSaveReview={handleSaveCanvasGateReview}
            />
          )}
        </main>
      </div>

      <EditStackDrawer
        key={activeWorkspace.id}
        isOpen={isEditStackOpen}
        workspace={activeWorkspace}
        isSuperAdmin={currentUser.role === 'admin'}
        onClose={() => setIsEditStackOpen(false)}
        onSaveProfile={handleSaveProfile}
        onClearWorkspaceMemory={handleClearWorkspaceMemory}
      />

      <NewWorkspaceModal
        isOpen={isNewWorkspaceOpen}
        onClose={() => setIsNewWorkspaceOpen(false)}
        onCreate={handleCreateWorkspace}
      />

      <ManageUsersModal
        isOpen={isManageUsersOpen}
        workspaceName={activeWorkspace.name}
        departments={activeDepartments}
        activeUser={currentUser}
        onClose={() => setIsManageUsersOpen(false)}
        onActiveAccountUpdated={(updated) => setCurrentUser(updated)}
      />
    </div>
  );
}

export default App;
