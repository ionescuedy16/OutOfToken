import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  AIEvaluationOutcome,
  AIMode,
  SavedCanvasGateReview,
  Workspace,
  WorkspaceCanvasGateConfig,
} from './types';
import { createCanvasGateWorkspace, createSeedWorkspaces } from './data/seedWorkspaces';
import { evaluateAndBundleIdea, fetchAIStatus } from './services/aiEngine';
import { Sidebar, type AdminTab, type ViewMode } from './components/Header';
import { KpiHeaderBand, type SortOrder } from './components/KpiHeaderBand';
import { IdeaStudioTab } from './components/IdeaStudioTab';
import { PublicBoardTab } from './components/PublicBoardTab';
import { BlueprintTab } from './components/BlueprintTab';
import { TestsTab } from './components/TestsTab';
import { MonitorTab } from './components/MonitorTab';
import { EditStackDrawer, NewWorkspaceModal } from './components/Modals';
import {
  beginIdeaRun,
  clearIdeaRuns,
  defaultCanvasForWorkspace,
  factsForIdea,
  IDEA_RESULTS,
  isGateEnforced,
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
          canvasGate: ws.canvasGate ?? {
            canvasFile: defaultCanvasForWorkspace(ws),
            enforceGate: true,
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
      const bundledIdea = {
        ...outcome.idea,
        status: 'bundled' as const,
        bundleId: outcome.createdBundle.id,
      };
      const updatedIdeas = upsertIdea(bundledIdea).map((i) =>
        validPendingIds.has(i.id)
          ? { ...i, status: 'bundled' as const, bundleId: outcome.createdBundle!.id }
          : i
      );
      return {
        workspace: {
          ...ws,
          ideas: updatedIdeas,
          bundles: [outcome.createdBundle, ...ws.bundles],
        },
        detail: `BundleForge · ${outcome.createdBundle.title}`,
        highlightedBundleId: outcome.createdBundle.id,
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
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent');
  const [composerOpen, setComposerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [aiMode, setAiMode] = useState<AIMode>('simulator');
  const [aiProvider, setAiProvider] = useState<string>('simulator');
  const [configuredProvider, setConfiguredProvider] = useState<string>();

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const pendingRoutes = useRef(new Map<string, { runId: string; detail: string }>());
  const [analysisStage, setAnalysisStage] = useState('');
  const [lastHighlightedBundleId, setLastHighlightedBundleId] = useState<string | null>(null);
  const [lastBannerMessage, setLastBannerMessage] = useState<string | null>(null);

  const [isEditStackOpen, setIsEditStackOpen] = useState(false);
  const [isNewWorkspaceOpen, setIsNewWorkspaceOpen] = useState(false);

  const monitorRuns = useIdeaRuns();
  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0];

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
  }, [workspaces]);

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

  const handleSubmitIdea = async (text: string, author = 'Team Member') => {
    if (isAnalyzing) return;
    const targetWorkspace = activeWorkspace;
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
    setAnalysisStage(`${evaluator} analizează ideea…`);
    recordIdeaStep(runId, 'evaluating', `Cerere trimisă către ${evaluator}.`);
    try {
      const outcome = await evaluateAndBundleIdea(targetWorkspace, text, author, () => {
        setAnalysisStage('Rulează evaluatorul de rezervă…');
        recordIdeaStep(
          runId,
          'fallback',
          'BundleForge a trecut la evaluatorul de rezervă.'
        );
      });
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
        b.id === bundleId ? { ...b, isPublic: !b.isPublic } : b
      ),
    }));
  };

  const handleUpvote = (bundleId: string) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      bundles: ws.bundles.map((b) => {
        if (b.id !== bundleId) return b;
        const nextUpvoted = !b.hasUpvoted;
        return {
          ...b,
          hasUpvoted: nextUpvoted,
          upvotes: nextUpvoted ? b.upvotes + 1 : Math.max(0, b.upvotes - 1),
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
    canvasGate: WorkspaceCanvasGateConfig
  ) => {
    updateActiveWorkspace((ws) => ({
      ...ws,
      techStack: newStack,
      canvasGate,
    }));
    setLastBannerMessage(
      `Updated profile: ${canvasGate.canvasFile} (${canvasGate.enforceGate ? 'Enforcement ON' : 'Observe only'}).`
    );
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

  return (
    <div className="flex min-h-screen bg-white text-[#141414]">
      <Sidebar
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        viewMode={viewMode}
        adminTab={adminTab}
        aiMode={aiMode}
        aiProviderLabel={AI_PROVIDER_NAMES[aiProvider] ?? aiProvider}
        monitorRunCount={monitorRuns.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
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
              onUpvote={handleUpvote}
              onSubmitUserIdea={(text) => handleSubmitIdea(text, 'Community User')}
              onOpenMonitor={() => handleNavigate('admin', 'monitor')}
            />
          ) : adminTab === 'studio' ? (
            <IdeaStudioTab
              workspace={activeWorkspace}
              searchQuery={searchQuery}
              sortOrder={sortOrder}
              composerOpen={composerOpen}
              isAnalyzing={isAnalyzing}
              analysisStage={analysisStage}
              lastHighlightedBundleId={lastHighlightedBundleId}
              lastBannerMessage={lastBannerMessage}
              onCloseComposer={() => setComposerOpen(false)}
              onSubmitIdea={(text) => handleSubmitIdea(text, 'Admin / PM')}
              onToggleBundlePublic={handleToggleBundlePublic}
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
        onClose={() => setIsEditStackOpen(false)}
        onSaveProfile={handleSaveProfile}
      />

      <NewWorkspaceModal
        isOpen={isNewWorkspaceOpen}
        onClose={() => setIsNewWorkspaceOpen(false)}
        onCreate={handleCreateWorkspace}
      />
    </div>
  );
}

export default App;
