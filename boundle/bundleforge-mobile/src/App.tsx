import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Send,
  LoaderCircle,
  Mic,
  MicOff,
  ArrowBigUp,
  ArrowBigDown,
  GitMerge,
  ChevronRight,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
  Globe,
  Lock,
  LogOut,
  Shield,
} from 'lucide-react';
import type { MobileAccount, MobileBundle, MobileIdeaRun, MobileWorkspace, MonitorEvent } from './types';
import { createInitialWorkspaces } from './data';
import { fetchCurrentMobileUser, logoutMobileAccount } from './auth';
import { MobileAuthScreen } from './components/MobileAuthScreen';
import {
  ACTION_LABELS,
  evaluateIdeaMobile,
  replayGateCheck,
  runCanvasGateCheck,
} from './pipeline';
import { MonitorSheet } from './components/MonitorSheet';

const WS_STORAGE = 'bundleforge_go_workspaces_v3';
const RUNS_STORAGE = 'bundleforge_go_runs_v1';

const STATUS_BADGE: Record<MobileBundle['status'], string> = {
  'Ready to Build': 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]',
  'In Blueprint': 'border-[#E2DCED] bg-[#F6F3FB] text-[#5B21B6]',
  Planned: 'border-[#D7DFEE] bg-[#F1F5FC] text-[#1E40AF]',
};

function loadWorkspaces(): MobileWorkspace[] {
  try {
    const raw = localStorage.getItem(WS_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw) as MobileWorkspace[];
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch {
    // Ignore
  }
  return createInitialWorkspaces();
}

function loadRuns(): MobileIdeaRun[] {
  try {
    const raw = localStorage.getItem(RUNS_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw) as MobileIdeaRun[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore
  }
  return [];
}

function makeEvent(step: MonitorEvent['step'], label: string, detail: string): MonitorEvent {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, step, label, detail, at: Date.now() };
}

export function App() {
  const [currentUser, setCurrentUser] = useState<MobileAccount | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const initialInviteCode = useRef<string>(
    new URLSearchParams(window.location.search).get('invite')?.trim() ?? ''
  );

  const [workspaces, setWorkspaces] = useState<MobileWorkspace[]>(loadWorkspaces);
  const [activeWsId, setActiveWsId] = useState<string>(() => loadWorkspaces()[0].id);
  const [runs, setRuns] = useState<MobileIdeaRun[]>(loadRuns);
  const [ideaInput, setIdeaInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [bundleFilter, setBundleFilter] = useState<'all' | 'draft' | 'public'>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [highlightedBundleId, setHighlightedBundleId] = useState<string | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchCurrentMobileUser()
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

  const handleLogout = async () => {
    await logoutMobileAccount();
    setCurrentUser(null);
    setDeptFilter('all');
  };

  const workspace = workspaces.find((w) => w.id === activeWsId) ?? workspaces[0];
  const latestRun = runs.find((r) => r.workspaceId === workspace.id) ?? runs[0] ?? null;
  const hasActiveRun = runs.some((r) => r.active);

  useEffect(() => {
    try {
      localStorage.setItem(WS_STORAGE, JSON.stringify(workspaces));
    } catch {
      // Ignore
    }
  }, [workspaces]);

  useEffect(() => {
    try {
      localStorage.setItem(RUNS_STORAGE, JSON.stringify(runs.slice(0, 20)));
    } catch {
      // Ignore
    }
  }, [runs]);

  // Live sync with shared Boundle server state (keeps Desktop Admin & Mobile in sync)
  useEffect(() => {
    let cancelled = false;
    const syncShared = async () => {
      try {
        const res = await fetch('/api/shared/state');
        if (!res.ok) return;
        const data = (await res.json()) as {
          mobileWorkspaces?: MobileWorkspace[];
        };
        if (cancelled || !Array.isArray(data.mobileWorkspaces) || data.mobileWorkspaces.length === 0) {
          return;
        }
        setWorkspaces((prev) => {
          const votesByBundle = new Map<string, -1 | 0 | 1>();
          for (const ws of prev) {
            for (const b of ws.bundles) {
              if (b.userVote) votesByBundle.set(b.id, b.userVote);
            }
          }
          return data.mobileWorkspaces!.map((ws) => ({
            ...ws,
            bundles: ws.bundles.map((b) => ({
              ...b,
              userVote: votesByBundle.get(b.id) ?? 0,
            })),
          }));
        });
      } catch {
        // Offline / standalone fallback
      }
    };
    void syncShared();
    const timer = window.setInterval(() => {
      void syncShared();
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const updateRun = (runId: string, updater: (r: MobileIdeaRun) => MobileIdeaRun) => {
    setRuns((prev) => prev.map((r) => (r.id === runId ? updater(r) : r)));
  };

  const handleVoice = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        start: () => void;
        stop: () => void;
        onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        start: () => void;
        stop: () => void;
        onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
      };
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setIdeaInput(workspace.examples[0] || 'Add a quick mobile widget');
      return;
    }
    const rec = new Ctor();
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      const t = ev.results?.[0]?.[0]?.transcript;
      if (t) setIdeaInput(t.trim());
    };
    rec.onerror = () => setIsListening(false);
    rec.onend = () => setIsListening(false);
    recognitionRef.current = rec;
    setIsListening(true);
    rec.start();
  };

  const handleVote = (bundleId: string, direction: 1 | -1) => {
    let voteDelta = 0;
    setWorkspaces((prev) =>
      prev.map((ws) => {
        if (ws.id !== workspace.id) return ws;
        return {
          ...ws,
          bundles: ws.bundles.map((b) => {
            if (b.id !== bundleId) return b;
            const nextVote = b.userVote === direction ? 0 : direction;
            const delta = nextVote - b.userVote;
            voteDelta = delta;
            return {
              ...b,
              userVote: nextVote,
              score: b.score + delta,
            };
          }),
        };
      })
    );
    if (voteDelta !== 0) {
      void fetch('/api/shared/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: workspace.id,
          bundleId,
          delta: voteDelta,
        }),
      }).catch(() => {
        // Ignore offline vote sync failure
      });
    }
  };

  const handleSubmitIdea = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = ideaInput.trim();
    if (!text || isSubmitting) return;

    const runId = `go-${Date.now()}`;
    const targetWs = workspace;
    setIdeaInput('');
    setIsSubmitting(true);
    setHighlightedBundleId(null);

    const initialRun: MobileIdeaRun = {
      id: runId,
      workspaceId: targetWs.id,
      workspaceName: targetWs.name,
      canvasFile: targetWs.canvasFile,
      idea: text,
      createdAt: Date.now(),
      active: true,
      currentLabel: 'Gemma 4 analizează ideea…',
      events: [
        makeEvent('received', 'Idee primită', `Trimisă în ${targetWs.name}`),
        makeEvent('evaluating', 'Evaluare AI', 'Cerere trimisă către Gemma 4 (LM Studio)…'),
      ],
    };
    setRuns((prev) => [initialRun, ...prev]);

    try {
      const evalRes = await evaluateIdeaMobile(targetWs, text, () => {
        updateRun(runId, (r) => ({
          ...r,
          currentLabel: 'Rulează simulatorul de rezervă…',
          events: [
            ...r.events,
            makeEvent('fallback', 'Fallback activat', 'LM Studio indisponibil — rulează simulatorul local.'),
          ],
        }));
      });

      updateRun(runId, (r) => ({
        ...r,
        provider: evalRes.provider,
        action: evalRes.action,
        reasoning: evalRes.reasoning,
        targetBundleTitle: evalRes.targetBundleTitle,
        currentLabel: 'CanvasGate verifică regulile…',
        events: [
          ...r.events,
          makeEvent(
            'evaluated',
            `Evaluată · ${ACTION_LABELS[evalRes.action]}`,
            `${evalRes.provider}: ${evalRes.reasoning}`
          ),
          makeEvent(
            'gate_running',
            'CanvasGate rulează',
            `Verificare deterministă pe ${targetWs.canvasFile} (0 apeluri model).`
          ),
        ],
      }));

      const facts: Record<string, boolean | string> =
        evalRes.action === 'merge_existing'
          ? { relationship: 'existing_bundle', match_verified: true }
          : evalRes.action === 'create_bundle'
            ? { relationship: 'pending_ideas', match_verified: true }
            : evalRes.action === 'pending'
              ? { relationship: 'standalone' }
              : {};

      const gateRes = await runCanvasGateCheck(text, targetWs.canvasFile, facts);
      const chosenDept =
        deptFilter !== 'all' ? deptFilter : targetWs.departments[0] || 'Product & Tech';

      // Persist mobile submission into shared Boundle server state so Desktop Admin updates immediately
      try {
        const commitRes = await fetch('/api/shared/mobile-commit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspaceId: targetWs.id,
            ideaText: text,
            department: chosenDept,
            provider: evalRes.provider,
            runId,
            evaluation: {
              action: evalRes.action,
              feasibilityScore: evalRes.newBundle?.score ? 8.2 : 7.5,
              aiReasoning: evalRes.reasoning,
              targetBundleId: evalRes.targetBundleId,
              matchedPendingIdeaIds: evalRes.matchedPendingIds,
              newBundle: evalRes.newBundle
                ? {
                    title: evalRes.newBundle.title,
                    summary: evalRes.newBundle.description,
                    publicDescription: evalRes.newBundle.description,
                    feasibilityScore: 8.2,
                    effort: 'M',
                  }
                : undefined,
            },
            gate: {
              verdict: gateRes.verdict,
              gate: gateRes.gate,
              runId: gateRes.runId,
              canvas: targetWs.canvasFile,
              policyHash: gateRes.policyHash,
            },
          }),
        });
        if (commitRes.ok) {
          const synced = (await commitRes.json()) as {
            mobileWorkspaces?: MobileWorkspace[];
          };
          if (Array.isArray(synced.mobileWorkspaces) && synced.mobileWorkspaces.length > 0) {
            setWorkspaces(synced.mobileWorkspaces);
          }
        }
      } catch {
        // Fallback to local update below if shared server unavailable
      }

      // Update workspace feed cleanly if merged/created
      if (evalRes.action === 'merge_existing' && evalRes.targetBundleId) {
        setHighlightedBundleId(evalRes.targetBundleId);
        setWorkspaces((prev) =>
          prev.map((ws) =>
            ws.id !== targetWs.id
              ? ws
              : {
                  ...ws,
                  bundles: ws.bundles.map((b) =>
                    b.id === evalRes.targetBundleId
                      ? { ...b, sourceCount: b.sourceCount + 1, updatedAt: 'Chiar acum' }
                      : b
                  ),
                }
          )
        );
      } else if (evalRes.action === 'create_bundle' && evalRes.newBundle) {
        const chosenDept =
          deptFilter !== 'all' ? deptFilter : targetWs.departments[0] || 'Product & Tech';
        const taggedBundle = { ...evalRes.newBundle, department: chosenDept };
        setHighlightedBundleId(taggedBundle.id);
        setWorkspaces((prev) =>
          prev.map((ws) =>
            ws.id !== targetWs.id
              ? ws
              : {
                  ...ws,
                  pendingIdeas: ws.pendingIdeas.filter(
                    (p) => !(evalRes.matchedPendingIds || []).includes(p.id)
                  ),
                  bundles: [taggedBundle, ...ws.bundles],
                }
          )
        );
      } else if (evalRes.action === 'pending') {
        setWorkspaces((prev) =>
          prev.map((ws) =>
            ws.id !== targetWs.id
              ? ws
              : {
                  ...ws,
                  pendingIdeas: [{ id: `mob-p-${Date.now()}`, text }, ...ws.pendingIdeas],
                }
          )
        );
      }

      updateRun(runId, (r) => ({
        ...r,
        active: false,
        currentLabel: `${ACTION_LABELS[evalRes.action]} · Gate: ${ACTION_LABELS[gateRes.verdict]}`,
        gateVerdict: gateRes.verdict,
        gateRule: gateRes.gate,
        gateRunId: gateRes.runId,
        policyHash: gateRes.policyHash,
        events: [
          ...r.events,
          makeEvent(
            'gate_done',
            `CanvasGate · ${ACTION_LABELS[gateRes.verdict]}`,
            `Regula decisivă: ${gateRes.gate}${gateRes.runId ? ` · snapshot ${gateRes.runId.slice(-6)}` : ''}`
          ),
        ],
      }));
    } catch {
      updateRun(runId, (r) => ({
        ...r,
        active: false,
        currentLabel: 'Eroare la procesare',
        events: [
          ...r.events,
          makeEvent('gate_failed', 'Eroare', 'Nu s-a putut finaliza procesarea ideii.'),
        ],
      }));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmFacts = async (run: MobileIdeaRun) => {
    const relationship =
      run.action === 'merge_existing'
        ? 'existing_bundle'
        : run.action === 'create_bundle'
          ? 'pending_ideas'
          : 'standalone';
    const res = await runCanvasGateCheck(run.idea, run.canvasFile, {
      in_scope: run.action !== 'rejected',
      has_impact: run.action !== 'rejected',
      feasible: run.action !== 'rejected',
      duplicate_confirmed: false,
      relationship,
      match_verified: true,
    });
    updateRun(run.id, (r) => ({
      ...r,
      gateVerdict: res.verdict,
      gateRule: res.gate,
      gateRunId: res.runId ?? r.gateRunId,
      currentLabel: `Aprobat CanvasGate · ${ACTION_LABELS[res.verdict]}`,
      events: [
        ...r.events,
        makeEvent(
          'done',
          `Fapte confirmate · ${ACTION_LABELS[res.verdict]}`,
          `CanvasGate a re-evaluat cu fapte verificate (${res.gate}).`
        ),
      ],
    }));
  };

  const handleReplay = async (run: MobileIdeaRun) => {
    if (!run.gateRunId) return;
    const res = await replayGateCheck(run.gateRunId);
    if (!res) return;
    updateRun(run.id, (r) => ({
      ...r,
      replayMatched: res.matchedOriginal,
      events: [
        ...r.events,
        makeEvent(
          'replayed',
          `Replay offline ${res.matchedOriginal ? 'identic ✓' : 'diferit'}`,
          `${ACTION_LABELS[res.verdict]} (${res.gate}) · 0 apeluri model`
        ),
      ],
    }));
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F5EF] text-[#141414]">
        <div className="flex items-center gap-2 text-xs font-medium text-[#52524E]">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          <span>Se încarcă sesiunea Boundle GO…</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <MobileAuthScreen
        initialInviteCode={initialInviteCode.current}
        onAuthenticated={(account) => {
          setCurrentUser(account);
          setDeptFilter('all');
          if (initialInviteCode.current) {
            initialInviteCode.current = '';
            window.history.replaceState({}, '', window.location.pathname);
          }
        }}
      />
    );
  }

  const isDeptAdmin = currentUser.role === 'departmentAdmin';
  const visibleDepartments = isDeptAdmin && currentUser.department
    ? Array.from(new Set([currentUser.department, 'Other']))
    : workspace.departments;

  const scopedBundles = isDeptAdmin
    ? workspace.bundles.filter((b) => visibleDepartments.includes(b.department))
    : workspace.bundles;

  const sortedBundles = [...scopedBundles]
    .filter((b) =>
      bundleFilter === 'all' ? true : bundleFilter === 'public' ? b.isPublic : !b.isPublic
    )
    .filter((b) => (deptFilter === 'all' ? true : b.department === deptFilter))
    .sort((a, b) => b.score - a.score);
  const draftCount = scopedBundles.filter((b) => !b.isPublic).length;
  const publicCount = scopedBundles.filter((b) => b.isPublic).length;

  return (
    <div className="min-h-screen bg-[#EFECE5] sm:py-4">
      {/* Pocket Phone App Container */}
      <div className="mx-auto flex min-h-screen w-full max-w-[440px] flex-col bg-white sm:min-h-[calc(100vh-2rem)] sm:overflow-hidden sm:rounded-[30px] sm:border sm:border-[#E2E0D7] sm:shadow-xl">
        {/* Sticky Compact Mobile Header */}
        <header className="sticky top-0 z-30 border-b border-[#EAEAE4] bg-[#F6F5EF]/95 px-4 py-3 backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center">
              <img
                src="/boundle-go-logo.png"
                alt="Boundle GO"
                className="h-5 w-auto object-contain"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {/* Top-Right Compact Live Monitor Button */}
              <button
                type="button"
                onClick={() => setMonitorOpen(true)}
                aria-label="Deschide Monitorul în timp real"
                className="relative inline-flex items-center gap-1.5 rounded-full border border-[#DFDED7] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#141414] shadow-2xs transition hover:border-[#141414] active:scale-[0.98]"
              >
                <span className="relative flex h-2 w-2">
                  {hasActiveRun && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      hasActiveRun
                        ? 'bg-emerald-600'
                        : runs.length > 0
                          ? 'bg-[#141414]'
                          : 'bg-[#B5B4AC]'
                    }`}
                  />
                </span>
                <Activity className="h-3.5 w-3.5" />
                <span>Monitor</span>
                {runs.length > 0 && (
                  <span className="rounded-full bg-[#F4F3EE] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#141414]">
                    {runs.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                title={`Sign out (${currentUser.name})`}
                aria-label="Sign out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#DFDED7] bg-white text-[#52524E] transition hover:border-[#141414] hover:text-[#141414]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Synced Account Strip */}
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[#E7E6E0] bg-white/80 px-2.5 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                  currentUser.role === 'admin'
                    ? 'bg-[#141414] text-white'
                    : 'bg-[#F4F3EE] text-[#141414]'
                }`}
              >
                {currentUser.initials}
              </span>
              <span className="truncate text-xs font-semibold text-[#141414]">
                {currentUser.name}
              </span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#F4F3EE] px-2 py-0.5 text-[10.5px] font-semibold text-[#52524E]">
              {currentUser.role === 'admin' ? (
                'Admin General'
              ) : currentUser.role === 'departmentAdmin' ? (
                <>
                  <Shield className="h-3 w-3" />
                  Admin Departament · {currentUser.department}
                </>
              ) : (
                'Membru'
              )}
            </span>
          </div>

          {/* Horizontal Workspace Switcher Pills */}
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
            {workspaces.map((ws) => {
              const selected = ws.id === workspace.id;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => {
                    setActiveWsId(ws.id);
                    setDeptFilter('all');
                  }}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${
                    selected
                      ? 'bg-[#141414] text-white'
                      : 'border border-[#E2E1DA] bg-white text-[#62625E] hover:text-[#141414]'
                  }`}
                >
                  {ws.name}
                </button>
              );
            })}
          </div>
        </header>

        {/* Top Warm Alabaster Zone: Submit Idea + Mini Live Monitor */}
        <section className="space-y-3.5 border-b border-[#EAEAE4] bg-[#F6F5EF] px-4 pb-5 pt-4">
          {/* Submit Idea Form */}
          <form onSubmit={handleSubmitIdea} className="space-y-2.5">
            <label htmlFor="go-idea-input" className="block text-[13px] font-semibold text-[#141414]">
              Ai o idee rapidă pentru {workspace.name}?
            </label>
            <div className="rounded-2xl border border-[#DFDED7] bg-white p-2 focus-within:border-[#141414]">
              <textarea
                id="go-idea-input"
                rows={2}
                value={ideaInput}
                disabled={isSubmitting}
                onChange={(e) => setIdeaInput(e.target.value)}
                placeholder="Scrie ideea în 1–2 propoziții..."
                className="w-full resize-none bg-transparent px-2 py-1 text-[14px] text-[#141414] placeholder-[#8A8983] focus:outline-none disabled:opacity-60"
              />
              <div className="mt-1 flex items-center justify-between gap-2 border-t border-[#F1F0EA] pt-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleVoice}
                  aria-label={isListening ? 'Oprește dictarea' : 'Dictează vocal'}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                    isListening
                      ? 'bg-[#141414] text-white animate-pulse'
                      : 'bg-[#F6F5EF] text-[#52524E] hover:text-[#141414]'
                  }`}
                >
                  {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  <span>{isListening ? 'Ascult…' : 'Voce'}</span>
                </button>

                <button
                  type="submit"
                  disabled={!ideaInput.trim() || isSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-40"
                >
                  {isSubmitting ? (
                    <>
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      Analiză…
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      Trimite ideea
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Quick Tap Example Chips */}
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {workspace.examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIdeaInput(ex)}
                  className="shrink-0 rounded-full border border-[#E2E1DA] bg-white px-2.5 py-1 text-[11px] text-[#62625E] transition hover:border-[#141414] hover:text-[#141414]"
                >
                  {ex.length > 38 ? `${ex.slice(0, 38)}…` : ex}
                </button>
              ))}
            </div>
          </form>

          {/* Mini Monitor Directly Underneath Submit */}
          <div
            role="status"
            className={`rounded-2xl border p-3.5 transition ${
              latestRun?.active
                ? 'border-[#141414] bg-[#171717] text-white'
                : 'border-[#E2E1DA] bg-white text-[#141414]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
                {latestRun?.active ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin text-white" />
                ) : latestRun?.gateVerdict === 'needs_input' ? (
                  <ShieldAlert className="h-3.5 w-3.5 text-[#52524E]" />
                ) : latestRun ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#141414]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[#8A8983]" />
                )}
                <span>Mini Monitor</span>
              </div>

              {latestRun && (
                <button
                  type="button"
                  onClick={() => setMonitorOpen(true)}
                  className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
                    latestRun.active
                      ? 'text-zinc-300 hover:text-white'
                      : 'text-[#62625E] hover:text-[#141414]'
                  }`}
                >
                  Detalii live
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {!latestRun ? (
              <p className="mt-1.5 text-xs text-[#7A7973]">
                Trimite o idee mai sus și vezi imediat aici rezultatul Gemma 4 + CanvasGate.
              </p>
            ) : (
              <div className="mt-2 space-y-1.5">
                <p
                  className={`truncate text-xs font-medium ${
                    latestRun.active ? 'text-zinc-200' : 'text-[#141414]'
                  }`}
                >
                  &ldquo;{latestRun.idea}&rdquo;
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      latestRun.active
                        ? 'bg-white/12 text-white'
                        : latestRun.action === 'rejected'
                          ? 'bg-[#FEF0F0] text-[#991B1B]'
                          : 'bg-[#EDF7F0] text-[#166534]'
                    }`}
                  >
                    {latestRun.active
                      ? latestRun.currentLabel
                      : latestRun.action
                        ? `${latestRun.provider || 'AI'} · ${ACTION_LABELS[latestRun.action]}`
                        : latestRun.currentLabel}
                  </span>

                  {!latestRun.active && latestRun.gateVerdict && (
                    <span className="rounded-md bg-[#F4F3EE] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#52524E]">
                      Gate: {latestRun.gateVerdict}
                    </span>
                  )}
                </div>

                {!latestRun.active && latestRun.reasoning && (
                  <p className="line-clamp-2 text-[11.5px] leading-snug text-[#62625E]">
                    {latestRun.reasoning}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Scrollable Bundles Feed with Upvote & Downvote (Draft + Public) */}
        <main className="flex-1 space-y-3.5 px-4 py-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-[#141414]">
                  Feature Bundles (Draft &amp; Public)
                </h2>
                <p className="text-[11.5px] text-[#7A7973]">
                  Votează intern atât draft-urile cât și bundle-urile publice
                </p>
              </div>
              <span className="rounded-lg border border-[#E7E6E0] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#52524E]">
                {sortedBundles.length}
              </span>
            </div>

            {/* Department Pills inside Company */}
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setDeptFilter('all')}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  deptFilter === 'all'
                    ? 'bg-[#141414] text-white'
                    : 'border border-[#E2E1DA] bg-white text-[#62625E]'
                }`}
              >
                Toate dep.
              </button>
              {visibleDepartments.map((dept) => (
                <button
                  key={dept}
                  type="button"
                  onClick={() => setDeptFilter(dept)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    deptFilter === dept
                      ? 'bg-[#141414] text-white'
                      : 'border border-[#E2E1DA] bg-white text-[#62625E]'
                  }`}
                >
                  {dept}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-1">
              {(
                [
                  ['all', `Toate (${scopedBundles.length})`],
                  ['draft', `Draft (${draftCount})`],
                  ['public', `Public (${publicCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBundleFilter(key)}
                  className={`flex-1 rounded-lg py-1 text-xs font-medium transition ${
                    bundleFilter === key
                      ? 'bg-white text-[#141414] shadow-2xs'
                      : 'text-[#62625E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 pb-6">
            {sortedBundles.map((bundle) => {
              const isHighlighted = highlightedBundleId === bundle.id;
              return (
                <article
                  key={bundle.id}
                  className={`rounded-2xl border p-4 transition ${
                    isHighlighted
                      ? 'border-[#171717] bg-[#171717] text-white'
                      : 'border-[#E7E6E0] bg-white text-[#141414]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                          isHighlighted
                            ? 'border-white/20 bg-white/12 text-white'
                            : bundle.isPublic
                              ? 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]'
                              : 'border-[#F5DFB0] bg-[#FEF7E6] text-[#92400E]'
                        }`}
                      >
                        {bundle.isPublic ? (
                          <>
                            <Globe className="h-2.5 w-2.5" />
                            Public
                          </>
                        ) : (
                          <>
                            <Lock className="h-2.5 w-2.5" />
                            Draft
                          </>
                        )}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
                          isHighlighted
                            ? 'border-white/15 bg-white/10 text-zinc-200'
                            : STATUS_BADGE[bundle.status]
                        }`}
                      >
                        {bundle.status}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
                          isHighlighted
                            ? 'bg-white/10 text-zinc-300'
                            : 'bg-[#F4F3EE] text-[#52524E]'
                        }`}
                      >
                        {bundle.department}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] ${
                        isHighlighted ? 'text-zinc-400' : 'text-[#7A7973]'
                      }`}
                    >
                      <GitMerge className="h-3 w-3" />
                      {bundle.sourceCount} idei · {bundle.updatedAt}
                    </span>
                  </div>

                  <h3 className="mt-2 text-[15px] font-semibold leading-snug tracking-[-0.015em]">
                    {bundle.title}
                  </h3>
                  <p
                    className={`mt-1.5 text-[12.5px] leading-relaxed ${
                      isHighlighted ? 'text-zinc-300' : 'text-[#62625E]'
                    }`}
                  >
                    {bundle.description}
                  </p>

                  {/* Tactile Upvote / Downvote Bar */}
                  <div
                    className={`mt-3.5 flex items-center justify-between border-t pt-3 ${
                      isHighlighted ? 'border-white/10' : 'border-[#F0EFE9]'
                    }`}
                  >
                    <div className="flex flex-wrap gap-1">
                      {bundle.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] ${
                            isHighlighted
                              ? 'bg-white/10 text-zinc-300'
                              : 'bg-[#F4F3EE] text-[#7A7973]'
                          }`}
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>

                    <div
                      className={`inline-flex items-center rounded-xl border p-0.5 ${
                        isHighlighted
                          ? 'border-white/15 bg-white/8'
                          : 'border-[#E7E6E0] bg-[#FAFAF7]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-label={`Upvote ${bundle.title}`}
                        aria-pressed={bundle.userVote === 1}
                        onClick={() => handleVote(bundle.id, 1)}
                        className={`inline-flex items-center justify-center rounded-lg p-1.5 transition ${
                          bundle.userVote === 1
                            ? isHighlighted
                              ? 'bg-white text-[#141414]'
                              : 'bg-[#141414] text-white'
                            : isHighlighted
                              ? 'text-zinc-300 hover:bg-white/15'
                              : 'text-[#62625E] hover:bg-[#ECEBE4] hover:text-[#141414]'
                        }`}
                      >
                        <ArrowBigUp
                          className={`h-4 w-4 ${bundle.userVote === 1 ? 'fill-current' : ''}`}
                        />
                      </button>

                      <span className="min-w-[36px] text-center text-xs font-bold tabular-nums">
                        {bundle.score}
                      </span>

                      <button
                        type="button"
                        aria-label={`Downvote ${bundle.title}`}
                        aria-pressed={bundle.userVote === -1}
                        onClick={() => handleVote(bundle.id, -1)}
                        className={`inline-flex items-center justify-center rounded-lg p-1.5 transition ${
                          bundle.userVote === -1
                            ? 'bg-red-700 text-white'
                            : isHighlighted
                              ? 'text-zinc-300 hover:bg-white/15'
                              : 'text-[#62625E] hover:bg-[#ECEBE4] hover:text-red-700'
                        }`}
                      >
                        <ArrowBigDown
                          className={`h-4 w-4 ${bundle.userVote === -1 ? 'fill-current' : ''}`}
                        />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </main>
      </div>

      <MonitorSheet
        isOpen={monitorOpen}
        runs={runs}
        onClose={() => setMonitorOpen(false)}
        onReplay={handleReplay}
        onConfirmFacts={handleConfirmFacts}
      />
    </div>
  );
}

export default App;
