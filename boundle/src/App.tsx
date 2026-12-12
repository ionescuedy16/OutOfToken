import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  AdminRole,
  AIEvaluationOutcome,
  AIMode,
  DemoUser,
  PublishPolicy,
  SavedCanvasGateReview,
  Workspace,
  WorkspaceCanvasGateConfig,
} from './types';
import {
  createCanvasGateWorkspace,
  createDefaultUsersForDepartments,
  createSeedWorkspaces,
  DEFAULT_DEPARTMENTS,
} from './data/seedWorkspaces';
import { evaluateAndBundleIdea, fetchAIStatus } from './services/aiEngine';
import { Sidebar, type AdminTab, type ViewMode } from './components/Header';
import { KpiHeaderBand, type SortOrder } from './components/KpiHeaderBand';
import { IdeaStudioTab } from './components/IdeaStudioTab';
import { PublicBoardTab } from './components/PublicBoardTab';
import { BlueprintTab } from './components/BlueprintTab';
import { TestsTab } from './components/TestsTab';
import { MonitorTab } from './components/MonitorTab';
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

function loadInitialWorkspaces(): Workspace[] {
  try {
    const saved = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Workspace[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const list = parsed.some((workspace) => workspace.id === 'ws-canvasgate')
          ? parsed
          : [...parsed, createCanvasGateWorkspace()];
        return list.map((ws) => ({
          ...ws,
          canvasGate: {
            canvasFile: ws.canvasGate?.canvasFile ?? defaultCanvasForWorkspace(ws),
            enforceGate: ws.canvasGate?.publishPolicy === 'gate_enforced',
            publishPolicy: ws.canvasGate?.publishPolicy ?? 'auto_draft',
          },
        }));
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
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const view = new URLSearchParams(location.search).get('view');
    return view === 'portal' ? 'user' : 'admin';
  });
  const [adminTab, setAdminTab] = useState<AdminTab>(() => {
    const view = new URLSearchParams(location.search).get('view');
    if (view === 'tests' || view === 'monitor' || view === 'blueprint') return view;
    return 'studio';
  });
  const [selectedBundleId, setSelectedBundleId] = useState<string | null>(null);
  const [adminRole, setAdminRole] = useState<AdminRole>({ kind: 'super_admin' });
  const [activeUserId, setActiveUserId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent');
  const [composerOpen, setComposerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [aiMode, setAiMode] = useState<AIMode>('simulator');
  const [aiProvider, setAiProvider] = useState<string>('simulator');
  const [configuredProvider, setConfiguredProvider] = useState<string>();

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
  const workspaceUsers = activeWorkspace.users?.length
    ? activeWorkspace.users
    : createDefaultUsersForDepartments(activeDepartments, activeWorkspace.id);
  const activeUser =
    workspaceUsers.find((u) => u.id === activeUserId) || workspaceUsers[0];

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
    if (!hasHydratedSharedRef.current) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    fetch('/api/shared/workspaces', {
      method: 'POST',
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
  }, [workspaces]);

  // Initial hydration + live polling from shared server store (syncs with Boundle GO mobile)
  useEffect(() => {
    let cancelled = false;
    const syncFromServer = async (isInitial: boolean) => {
      try {
        const res = await fetch('/api/shared/state');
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
          if (data.version <= 1) {
            // Fresh server: seed server with desktop's current workspaces
            const pushRes = await fetch('/api/shared/workspaces', {
              method: 'POST',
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
          setWorkspaces(data.workspaces);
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
  }, []);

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
    setAdminRole({ kind: 'super_admin' });
    setActiveUserId('');
    setSelectedBundleId(null);
    setLastBannerMessage(null);
    setLastHighlightedBundleId(null);
  };

  const handleNavigate = (mode: ViewMode, tab?: AdminTab) => {
    setViewMode(mode);
    if (mode === 'admin' && tab) setAdminTab(tab);
  };

  const handleCycleSort = () => {
    setSortOrder((prev) =>
      prev === 'recent' ? 'feasibility' : prev === 'feasibility' ? 'upvotes' : 'recent'
    );
  };

  const handleResetDemo = () => {
    const fresh = createSeedWorkspaces();
    pendingRoutes.current.clear();
    clearIdeaRuns();
    localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    setWorkspaces(fresh);
    setActiveWorkspaceId(defaultWorkspaceId(fresh));
    setSelectedBundleId(null);
    setViewMode('admin');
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
    setViewMode('admin');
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
    setWorkspaces((prev) => [...prev, newWs]);
    setActiveWorkspaceId(newWs.id);
    setSelectedBundleId(null);
    setViewMode('admin');
    setAdminTab('studio');
    setComposerOpen(true);
    setLastBannerMessage(`Created workspace "${newWs.name}" — ready for raw ideas.`);
  };

  const handleOpenComposer = () => {
    if (viewMode === 'user') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setAdminTab('studio');
    setComposerOpen((o) => !o);
  };

  const handleSelectUser = (user: DemoUser) => {
    setActiveUserId(user.id);
    if (user.role === 'super_admin') {
      setAdminRole({ kind: 'super_admin' });
      setViewMode('admin');
    } else if (user.role === 'dept_admin') {
      setAdminRole({
        kind: 'dept_admin',
        department: user.department || activeDepartments[0],
      });
      setViewMode('admin');
    } else {
      setViewMode('user');
    }
  };

  const handleCreateUser = (newUser: DemoUser) => {
    if (adminRole.kind !== 'super_admin') return;
    updateActiveWorkspace((ws) => {
      const currentUsers = ws.users?.length
        ? ws.users
        : createDefaultUsersForDepartments(ws.departments ?? DEFAULT_DEPARTMENTS, ws.id);
      return {
        ...ws,
        users: [...currentUsers, newUser],
      };
    });
  };

  const handleDeleteUser = (userId: string) => {
    if (adminRole.kind !== 'super_admin') return;
    updateActiveWorkspace((ws) => {
      const currentUsers = ws.users?.length
        ? ws.users
        : createDefaultUsersForDepartments(ws.departments ?? DEFAULT_DEPARTMENTS, ws.id);
      const filtered = currentUsers.filter((u) => u.id !== userId || u.role === 'super_admin');
      return {
        ...ws,
        users: filtered,
      };
    });
    if (activeUserId === userId) {
      setActiveUserId('');
      setAdminRole({ kind: 'super_admin' });
    }
  };

  return (
    <div className="flex min-h-screen bg-white text-[#141414]">
      <Sidebar
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        viewMode={viewMode}
        adminTab={adminTab}
        adminRole={adminRole}
        users={workspaceUsers}
        activeUser={activeUser}
        aiMode={aiMode}
        aiProviderLabel={AI_PROVIDER_NAMES[aiProvider] ?? aiProvider}
        monitorRunCount={monitorRuns.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onSelectUser={handleSelectUser}
        onOpenManageUsers={() => setIsManageUsersOpen(true)}
        onNavigate={handleNavigate}
        onOpenNewWorkspace={() => setIsNewWorkspaceOpen(true)}
        onOpenEditStack={() => setIsEditStackOpen(true)}
        onResetDemo={handleResetDemo}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <KpiHeaderBand
          workspace={activeWorkspace}
          viewMode={viewMode}
          adminTab={adminTab}
          searchQuery={searchQuery}
          sortOrder={sortOrder}
          monitorRunCount={monitorRuns.length}
          onSearchChange={setSearchQuery}
          onCycleSort={handleCycleSort}
          onOpenEditStack={() => setIsEditStackOpen(true)}
          onToggleComposer={handleOpenComposer}
          onToggleViewMode={() =>
            setViewMode((prev) => (prev === 'user' ? 'admin' : 'user'))
          }
          onNavigate={handleNavigate}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 bg-white px-5 py-6 lg:px-8 lg:py-7">
          {viewMode === 'user' ? (
            <PublicBoardTab
              workspace={activeWorkspace}
              searchQuery={searchQuery}
              isSubmitting={isAnalyzing}
              analysisStage={analysisStage}
              latestRun={
                monitorRuns.find((r) => r.workspaceId === activeWorkspace.id) ??
                monitorRuns[0] ??
                null
              }
              onVote={handleVote}
              onSubmitUserIdea={(text, dept) => handleSubmitIdea(text, activeUser.name, dept)}
              onOpenMonitor={() => handleNavigate('admin', 'monitor')}
            />
          ) : adminTab === 'studio' ? (
            <IdeaStudioTab
              workspace={activeWorkspace}
              adminRole={adminRole}
              searchQuery={searchQuery}
              sortOrder={sortOrder}
              composerOpen={composerOpen}
              isAnalyzing={isAnalyzing}
              analysisStage={analysisStage}
              lastHighlightedBundleId={lastHighlightedBundleId}
              lastBannerMessage={lastBannerMessage}
              onCloseComposer={() => setComposerOpen(false)}
              onOpenComposer={() => setComposerOpen(true)}
              onSubmitIdea={(text, dept) => handleSubmitIdea(text, activeUser.name, dept)}
              onToggleBundlePublic={handleToggleBundlePublic}
              onEditBundle={handleEditBundle}
              onWaitBundle={handleWaitBundle}
              onRemoveBundle={handleRemoveBundle}
              onChangePublishPolicy={handleChangePublishPolicy}
              onOpenMemoryControls={() => setIsEditStackOpen(true)}
              onViewBlueprint={handleViewBlueprint}
              onOpenMonitor={() => handleNavigate('admin', 'monitor')}
            />
          ) : adminTab === 'tests' ? (
            <TestsTab searchQuery={searchQuery} />
          ) : adminTab === 'monitor' ? (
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
        isSuperAdmin={adminRole.kind === 'super_admin'}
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
        users={workspaceUsers}
        activeUserId={activeUser.id}
        isSuperAdmin={adminRole.kind === 'super_admin' && activeUser.role === 'super_admin'}
        onClose={() => setIsManageUsersOpen(false)}
        onSelectUser={handleSelectUser}
        onCreateUser={handleCreateUser}
        onDeleteUser={handleDeleteUser}
      />
    </div>
  );
}

export default App;
