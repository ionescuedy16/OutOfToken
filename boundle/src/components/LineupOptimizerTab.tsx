import { useEffect, useState } from 'react';
import {
  Calendar,
  Play,
  Loader2,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  X,
  Copy,
  Pencil,
} from 'lucide-react';
import type { LineupIteration, WorkspaceArtistRef, WorkspaceFestivalLab } from '../types';
import {
  BEACH_PLEASE_2025_ARTISTS,
  BP2025_DAY_LABELS,
  buildBeachPlease2025Iteration,
} from '../data/beachPlease2025';
import {
  addFestivalStage,
  deleteFestivalStage,
  fetchFestivalConfig,
  runParetoOptimization,
  updateFestivalStage,
  updateFestivalTickets,
  type FestivalConfig,
} from '../services/crowdosApi';

interface LineupOptimizerTabProps {
  workspaceName: string;
  lab: WorkspaceFestivalLab;
  onUpdateLab: (updater: (prev: WorkspaceFestivalLab) => WorkspaceFestivalLab) => void;
  onGoToArtistResearch: () => void;
}

interface ScheduledSlot {
  performance_id?: string;
  artist_id: string;
  artist_name?: string;
  stage_id: string;
  stage_name?: string;
  day: number;
  start_minute: number;
  end_minute: number;
  mean_crowd?: number;
  peak_crowd?: number;
  stage_capacity?: number;
  rationale?: string;
}

function fmtMin(m: number): string {
  const norm = ((Math.round(m) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const mm = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseTimeToMin(val: string, fallback: number): number {
  const parts = val.split(':');
  if (parts.length !== 2) return fallback;
  const h = Number(parts[0]);
  const mm = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(mm)) return fallback;
  return Math.max(0, Math.min(23, h)) * 60 + Math.max(0, Math.min(59, mm));
}

function defaultStartDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 90);
  return d.toISOString().slice(0, 10);
}

export function LineupOptimizerTab({
  workspaceName,
  lab,
  onUpdateLab,
  onGoToArtistResearch,
}: LineupOptimizerTabProps) {
  const [festival, setFestival] = useState<FestivalConfig | null>(null);
  const [ticketsSold, setTicketsSold] = useState(40000);
  const [ticketInventory, setTicketInventory] = useState(150000);
  const [newStageName, setNewStageName] = useState('');
  const [newStageCap, setNewStageCap] = useState(25000);
  const [stageDrafts, setStageDrafts] = useState<Record<string, { name: string; cap: number }>>({});
  const [savingStageId, setSavingStageId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState('');
  const [scheduleDayFilter, setScheduleDayFilter] = useState<number | 'all'>('all');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const activeIteration: LineupIteration =
    lab.iterations.find((it) => it.id === lab.activeIterationId) ?? lab.iterations[0];

  const updateActiveIteration = (updater: (it: LineupIteration) => LineupIteration) => {
    onUpdateLab((prev) => ({
      ...prev,
      iterations: prev.iterations.map((it) =>
        it.id === activeIteration.id
          ? { ...updater(it), updatedAt: new Date().toISOString() }
          : it
      ),
    }));
  };

  const syncStageDrafts = (f: FestivalConfig) => {
    const next: Record<string, { name: string; cap: number }> = {};
    for (const st of f.stages) {
      next[st.id] = { name: st.name, cap: Math.round(st.capacity.value ?? 0) };
    }
    setStageDrafts(next);
  };

  useEffect(() => {
    fetchFestivalConfig()
      .then((f) => {
        setFestival(f);
        syncStageDrafts(f);
        if (f.tickets_sold.value != null) setTicketsSold(f.tickets_sold.value);
        if (f.ticket_inventory.value != null) setTicketInventory(f.ticket_inventory.value);
      })
      .catch(() => {});
  }, []);

  const handleLoadBP2025 = () => {
    const bpIter = buildBeachPlease2025Iteration();
    onUpdateLab((prev) => {
      const mergedArtists = [...prev.researchedArtists];
      const existingIds = new Set(mergedArtists.map((a) => a.id));
      for (const a of BEACH_PLEASE_2025_ARTISTS) {
        if (!existingIds.has(a.id)) mergedArtists.push(a);
      }
      const hasArchive = prev.iterations.some((it) => it.id === bpIter.id);
      const nextIterations = hasArchive
        ? prev.iterations.map((it) => (it.id === bpIter.id ? bpIter : it))
        : [...prev.iterations, bpIter];
      return {
        ...prev,
        researchedArtists: mergedArtists,
        iterations: nextIterations,
        activeIterationId: bpIter.id,
      };
    });
    setScheduleDayFilter(1);
    flashSaved('Loaded Beach, Please! 2025 (5 days · 55 sets).');
  };

  const handleNewIteration = () => {
    const nextNum = lab.iterations.length + 1;
    const now = new Date().toISOString();
    const created: LineupIteration = {
      id: `iter-${Date.now()}`,
      name: `Iteration ${nextNum}`,
      createdAt: now,
      updatedAt: now,
      startDate: activeIteration?.startDate || defaultStartDate(),
      days: activeIteration?.days || 3,
      country: activeIteration?.country || 'RO',
      artistIds: [],
      userGoal: '',
      priorities: {
        audience_satisfaction: 0.35,
        audience_distribution: 0.25,
        artist_exposure: 0.15,
        genre_diversity: 0.15,
        operational_feasibility: 0.1,
      },
      result: null,
    };
    onUpdateLab((prev) => ({
      ...prev,
      iterations: [...prev.iterations, created],
      activeIterationId: created.id,
    }));
  };

  const handleDuplicateIteration = () => {
    const now = new Date().toISOString();
    const copy: LineupIteration = {
      ...activeIteration,
      id: `iter-${Date.now()}`,
      name: `${activeIteration.name} (Copy)`,
      createdAt: now,
      updatedAt: now,
      artistIds: [...activeIteration.artistIds],
      priorities: { ...activeIteration.priorities },
      result: null,
    };
    onUpdateLab((prev) => ({
      ...prev,
      iterations: [...prev.iterations, copy],
      activeIterationId: copy.id,
    }));
  };

  const handleRenameIteration = () => {
    const next = window.prompt('Rename lineup iteration:', activeIteration.name)?.trim();
    if (!next) return;
    updateActiveIteration((it) => ({ ...it, name: next }));
  };

  const handleDeleteIteration = (id: string) => {
    if (lab.iterations.length <= 1) return;
    if (!window.confirm('Delete this lineup iteration?')) return;
    onUpdateLab((prev) => {
      const remaining = prev.iterations.filter((it) => it.id !== id);
      return {
        ...prev,
        iterations: remaining,
        activeIterationId:
          prev.activeIterationId === id ? remaining[0].id : prev.activeIterationId,
      };
    });
  };

  const flashSaved = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice((cur) => (cur === msg ? '' : cur)), 2500);
  };

  const handleSaveTickets = async () => {
    try {
      const updated = await updateFestivalTickets(ticketsSold, ticketInventory);
      setFestival(updated);
      syncStageDrafts(updated);
      setError('');
      flashSaved('Tickets updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tickets.');
    }
  };

  const handleAddStage = async () => {
    if (!newStageName.trim() || newStageCap <= 0) return;
    try {
      const updated = await addFestivalStage(newStageName.trim(), Math.round(newStageCap), 0.5, 0.5);
      setFestival(updated);
      syncStageDrafts(updated);
      setNewStageName('');
      setError('');
      flashSaved(`Added stage "${newStageName.trim()}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add stage.');
    }
  };

  const handleUpdateStage = async (stageId: string) => {
    const st = festival?.stages.find((s) => s.id === stageId);
    const draft = stageDrafts[stageId];
    if (!st || !draft || !draft.name.trim()) return;
    setSavingStageId(stageId);
    try {
      const updated = await updateFestivalStage(
        stageId,
        draft.name.trim(),
        Math.max(100, Math.round(draft.cap || 0)),
        st.map_x.value ?? 0.5,
        st.map_y.value ?? 0.5
      );
      setFestival(updated);
      syncStageDrafts(updated);
      setError('');
      flashSaved(`Updated ${draft.name.trim()} (${Math.round(draft.cap).toLocaleString()} cap).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update stage.');
    } finally {
      setSavingStageId(null);
    }
  };

  const handleDeleteStage = async (stageId: string) => {
    try {
      const updated = await deleteFestivalStage(stageId);
      setFestival(updated);
      syncStageDrafts(updated);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove stage.');
    }
  };

  const handleUpdateScheduleSlot = (
    slotIdx: number,
    patch: Partial<Pick<ScheduledSlot, 'day' | 'start_minute' | 'end_minute' | 'stage_id' | 'stage_name' | 'stage_capacity'>>
  ) => {
    updateActiveIteration((it) => {
      const res = it.result as Record<string, unknown> | null;
      if (!res) return it;
      const pareto = res.pareto as
        | { pareto_front?: Array<Record<string, unknown>>; recommended_profile?: string | null }
        | undefined;
      if (pareto && Array.isArray(pareto.pareto_front) && pareto.pareto_front.length > 0) {
        const targetIdx = pareto.recommended_profile
          ? Math.max(
              0,
              pareto.pareto_front.findIndex((s) => s.profile === pareto.recommended_profile)
            )
          : 0;
        const nextFront = pareto.pareto_front.map((sol, idx) => {
          if (idx !== targetIdx) return sol;
          const curSched = (sol.schedule as ScheduledSlot[] | undefined) ?? [];
          const nextSched = curSched.map((s, i) => (i === slotIdx ? { ...s, ...patch } : s));
          return { ...sol, schedule: nextSched };
        });
        return {
          ...it,
          result: { ...res, pareto: { ...pareto, pareto_front: nextFront } },
        };
      }
      const curSched = (res.schedule as ScheduledSlot[] | undefined) ?? [];
      if (curSched.length > 0) {
        const nextSched = curSched.map((s, i) => (i === slotIdx ? { ...s, ...patch } : s));
        return { ...it, result: { ...res, schedule: nextSched } };
      }
      return it;
    });
  };

  const handleOptimize = async () => {
    const ids = activeIteration.artistIds;
    if (ids.length < 2) {
      setError('Select at least 2 researched artists in this iteration to run optimization.');
      return;
    }
    setRunning(true);
    setError('');
    try {
      const start = new Date(`${activeIteration.startDate}T00:00:00Z`);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + Math.max(1, activeIteration.days) - 1);
      const endsOn = end.toISOString().slice(0, 10);
      const today = new Date().toISOString().slice(0, 10);
      let forecastDate = today;
      if (today >= activeIteration.startDate) {
        const preSale = new Date(start);
        preSale.setUTCDate(preSale.getUTCDate() - 60);
        forecastDate = preSale.toISOString().slice(0, 10);
      }

      // ForecastCompareRequest requires at least 2 lineups (active iteration + baseline reference)
      const otherIter = lab.iterations.find(
        (it) => it.id !== activeIteration.id && it.artistIds.length >= 1
      );
      const baselineArtistIds =
        otherIter && otherIter.artistIds.join(',') !== ids.join(',')
          ? otherIter.artistIds
          : ids.slice(0, Math.max(1, ids.length - 1));
      const baselineName =
        otherIter && otherIter.artistIds.join(',') !== ids.join(',')
          ? otherIter.name
          : 'Baseline Reference';

      const allCandidateIds = Array.from(new Set([...ids, ...baselineArtistIds]));

      const payload = {
        user_goal: activeIteration.userGoal.trim(),
        priorities: { ...activeIteration.priorities, financial_performance: 0.0 },
        simulation: {
          lineup_index: 0,
          forecast: {
            market: {
              country: activeIteration.country,
              location: 'Costinești',
              forecast_date: forecastDate,
              starts_on: activeIteration.startDate,
              ends_on: endsOn,
              population: 1_800_000,
            },
            candidate_artist_ids: allCandidateIds,
            committed_artist_ids: [],
            lineups: [
              { name: activeIteration.name, artist_ids: ids },
              { name: baselineName, artist_ids: baselineArtistIds },
            ],
            settings: { samples: 200 },
          },
        },
      };

      const res = await runParetoOptimization(payload);
      updateActiveIteration((it) => ({ ...it, result: res }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optimization failed.');
    } finally {
      setRunning(false);
    }
  };

  const result = activeIteration.result ?? null;
  const paretoObj = (result?.pareto as Record<string, unknown> | undefined) ?? null;
  const paretoFront = (paretoObj?.pareto_front as Array<Record<string, unknown>> | undefined) ?? [];
  const recProfileName = paretoObj?.recommended_profile as string | null | undefined;
  const rec =
    (recProfileName ? paretoFront.find((s) => s.profile === recProfileName) : undefined) ??
    paretoFront[0] ??
    (paretoObj?.baseline as Record<string, unknown> | undefined) ??
    (result?.recommended as Record<string, unknown> | undefined) ??
    null;

  const schedule = ((rec?.schedule as ScheduledSlot[] | undefined) ??
    (result?.recommended_schedule as ScheduledSlot[] | undefined) ??
    []) as ScheduledSlot[];

  const explanationsList = (rec?.explanations as Array<Record<string, unknown>> | undefined) ?? [];
  const explanationByArtist = new Map<string, Record<string, unknown>>();
  for (const ex of explanationsList) {
    if (ex.performance_id) explanationByArtist.set(String(ex.performance_id), ex);
    if (ex.artist_id) explanationByArtist.set(String(ex.artist_id), ex);
  }

  const rawObjectives = (rec?.objectives as Record<string, unknown> | undefined) ?? null;
  const scores: Record<string, number | null> | null = rawObjectives
    ? {
        audience_satisfaction:
          typeof rawObjectives.audience_satisfaction === 'number'
            ? rawObjectives.audience_satisfaction
            : null,
        audience_distribution:
          typeof rawObjectives.audience_distribution === 'number'
            ? rawObjectives.audience_distribution
            : null,
        artist_exposure:
          typeof rawObjectives.artist_exposure === 'number' ? rawObjectives.artist_exposure : null,
        genre_diversity:
          typeof rawObjectives.genre_diversity === 'number' ? rawObjectives.genre_diversity : null,
        operational_feasibility:
          typeof rawObjectives.operational_feasibility === 'number'
            ? rawObjectives.operational_feasibility
            : null,
      }
    : null;

  const rawVal = (rec?.validation as { is_feasible?: boolean; feasible?: boolean; warnings?: string[] } | undefined) ?? null;
  const validation = rawVal
    ? { feasible: rawVal.is_feasible ?? rawVal.feasible ?? false, issues: rawVal.warnings ?? [] }
    : null;

  const critiqueObj = (result?.critique as Record<string, unknown> | undefined) ?? null;
  const aiAnalysis = critiqueObj?.ai_analysis as
    | string
    | { summary?: string; explanation?: string; text?: string }
    | undefined;
  const critique =
    (typeof aiAnalysis === 'string'
      ? aiAnalysis
      : aiAnalysis?.summary || aiAnalysis?.explanation || aiAnalysis?.text) ||
    (typeof critiqueObj?.recommended_alternative === 'string'
      ? critiqueObj.recommended_alternative
      : '') ||
    (Array.isArray(critiqueObj?.identified_problems)
      ? (critiqueObj.identified_problems as string[]).join('\n')
      : '') ||
    (result?.strategy_explanation as string | undefined) ||
    '';

  const artistMap = new Map<string, WorkspaceArtistRef>(
    lab.researchedArtists.map((a) => [a.id, a])
  );
  const stageById = new Map<string, { name: string; cap: number }>(
    (festival?.stages ?? []).map((s) => [s.id, { name: s.name, cap: s.capacity.value ?? 0 }])
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAEAE4] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-[#141414]">
              Lineup &amp; Schedule Optimizer
            </h2>
            <span className="rounded-md border border-[#DFDED7] bg-[#F6F5EF] px-2 py-0.5 text-[11px] font-semibold text-[#4A4A46]">
              Workspace: {workspaceName}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#62625E]">
            Create and compare multiple lineup iterations saved exclusively inside{' '}
            <strong>{workspaceName}</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToArtistResearch}
          className="rounded-xl border border-[#DFDED7] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
        >
          + Research Artists for {workspaceName}
        </button>
      </div>

      {/* Multi-Iteration Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E7E6E0] bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {lab.iterations.map((it) => {
            const active = it.id === activeIteration.id;
            return (
              <div
                key={it.id}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#141414] hover:border-[#141414]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onUpdateLab((prev) => ({ ...prev, activeIterationId: it.id }))
                  }
                  className="flex items-center gap-1.5"
                >
                  <span>{it.name}</span>
                  <span
                    className={`rounded px-1 py-0.2 font-mono text-[10px] ${
                      active ? 'bg-white/20 text-white' : 'bg-[#EAEAE4] text-[#52524E]'
                    }`}
                  >
                    {it.artistIds.length}
                  </span>
                  {it.result && (
                    <CheckCircle2
                      className={`h-3 w-3 ${active ? 'text-white' : 'text-[#141414]'}`}
                    />
                  )}
                </button>
                {lab.iterations.length > 1 && (
                  <button
                    type="button"
                    title="Delete iteration"
                    onClick={() => handleDeleteIteration(it.id)}
                    className="ml-1 rounded p-0.5 opacity-60 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRenameIteration}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141414] hover:border-[#141414]"
          >
            <Pencil className="h-3 w-3" />
            Rename
          </button>
          <button
            type="button"
            onClick={handleDuplicateIteration}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141414] hover:border-[#141414]"
          >
            <Copy className="h-3 w-3" />
            Duplicate
          </button>
          <button
            type="button"
            onClick={handleLoadBP2025}
            className="inline-flex items-center gap-1 rounded-lg border border-[#141414] bg-[#F6F5EF] px-2.5 py-1.5 text-xs font-semibold text-[#141414] hover:bg-[#141414] hover:text-white"
            title="Load full Beach, Please! 2025 (July 9–13) 5-day festival schedule"
          >
            <Sparkles className="h-3 w-3" />
            Load BP 2025 (5 Days)
          </button>
          <button
            type="button"
            onClick={handleNewIteration}
            className="inline-flex items-center gap-1 rounded-lg bg-[#141414] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2A2A2A]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Iteration
          </button>
        </div>
      </div>

      {/* Lineup Picker + Festival Config */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Selected Artists for Active Iteration */}
        <div className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
              {activeIteration.name} — Lineup ({activeIteration.artistIds.length})
            </h3>
            <span className="text-[11px] text-[#7A7973]">Minimum 2 artists</span>
          </div>

          {activeIteration.artistIds.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#DFDED7] bg-white p-3 text-xs text-[#7A7973]">
              No artists in <strong>{activeIteration.name}</strong> yet. Pick from{' '}
              <strong>{workspaceName}</strong> researched artists below or research new ones.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeIteration.artistIds.map((id) => {
                const ref = artistMap.get(id);
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-[#141414] px-2.5 py-1 text-xs font-medium text-white"
                  >
                    {ref?.name ?? id}
                    <button
                      type="button"
                      aria-label={`Remove ${ref?.name ?? id}`}
                      onClick={() =>
                        updateActiveIteration((it) => ({
                          ...it,
                          artistIds: it.artistIds.filter((x) => x !== id),
                        }))
                      }
                      className="rounded hover:bg-white/20"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {lab.researchedArtists.length > 0 && (
            <div className="pt-1">
              <div className="mb-1.5 text-[11px] font-medium text-[#62625E]">
                Add from {workspaceName} researched artists:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {lab.researchedArtists
                  .filter((a) => !activeIteration.artistIds.includes(a.id))
                  .map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        updateActiveIteration((it) => ({
                          ...it,
                          artistIds: [...it.artistIds, a.id],
                        }))
                      }
                      className="rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
                    >
                      + {a.name}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Festival Dates, Tickets & Stages */}
        <div className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-4">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
            <Calendar className="h-3.5 w-3.5" />
            Festival Window, Tickets &amp; Stages
          </h3>

          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] font-medium text-[#4A4A46]">
              Start Date
              <input
                type="date"
                value={activeIteration.startDate}
                onChange={(e) =>
                  updateActiveIteration((it) => ({ ...it, startDate: e.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-[#DFDED7] bg-white px-2 py-1.5 text-xs text-[#141414]"
              />
            </label>
            <label className="text-[11px] font-medium text-[#4A4A46]">
              Days (1–7)
              <input
                type="number"
                min={1}
                max={7}
                value={activeIteration.days}
                onChange={(e) =>
                  updateActiveIteration((it) => ({
                    ...it,
                    days: Math.max(1, Math.min(7, Number(e.target.value) || 1)),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-[#DFDED7] bg-white px-2 py-1.5 text-xs text-[#141414]"
              />
            </label>
            <label className="text-[11px] font-medium text-[#4A4A46]">
              Country
              <input
                type="text"
                maxLength={2}
                value={activeIteration.country}
                onChange={(e) =>
                  updateActiveIteration((it) => ({
                    ...it,
                    country: e.target.value.toUpperCase(),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-[#DFDED7] bg-white px-2 py-1.5 font-mono text-xs uppercase text-[#141414]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1 text-[11px] font-medium text-[#4A4A46]">
              Tickets Sold
              <input
                type="number"
                min={0}
                value={ticketsSold}
                onChange={(e) => setTicketsSold(Number(e.target.value) || 0)}
                className="mt-1 w-full rounded-lg border border-[#DFDED7] bg-white px-2 py-1.5 text-xs text-[#141414]"
              />
            </label>
            <label className="flex-1 text-[11px] font-medium text-[#4A4A46]">
              Max Inventory
              <input
                type="number"
                min={1}
                value={ticketInventory}
                onChange={(e) => setTicketInventory(Number(e.target.value) || 1)}
                className="mt-1 w-full rounded-lg border border-[#DFDED7] bg-white px-2 py-1.5 text-xs text-[#141414]"
              />
            </label>
            <button
              type="button"
              onClick={handleSaveTickets}
              className="rounded-lg border border-[#DFDED7] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] hover:border-[#141414]"
            >
              Save
            </button>
          </div>

          <div className="space-y-1.5">
            {savedNotice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800">
                {savedNotice}
              </div>
            )}
            {(festival?.stages ?? []).map((st) => {
              const draft = stageDrafts[st.id] ?? {
                name: st.name,
                cap: Math.round(st.capacity.value ?? 0),
              };
              const isDirty =
                draft.name.trim() !== st.name ||
                Math.round(draft.cap) !== Math.round(st.capacity.value ?? 0);
              return (
                <div
                  key={st.id}
                  className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#EAEAE4] bg-white px-2 py-1.5 text-xs"
                >
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) =>
                      setStageDrafts((prev) => ({
                        ...prev,
                        [st.id]: { ...draft, name: e.target.value },
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && isDirty) void handleUpdateStage(st.id);
                    }}
                    className="min-w-[110px] flex-1 rounded border border-transparent bg-[#FAFAF7] px-2 py-1 text-xs font-medium text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                    aria-label="Stage name"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={100}
                      step={500}
                      value={draft.cap}
                      onChange={(e) =>
                        setStageDrafts((prev) => ({
                          ...prev,
                          [st.id]: { ...draft, cap: Math.max(0, Number(e.target.value) || 0) },
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && isDirty) void handleUpdateStage(st.id);
                      }}
                      className="w-24 rounded border border-[#DFDED7] bg-[#FAFAF7] px-2 py-1 font-mono text-xs text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                      aria-label="Stage capacity"
                    />
                    <span className="text-[10.5px] text-[#7A7973]">cap</span>
                  </div>
                  <button
                    type="button"
                    disabled={!isDirty || savingStageId === st.id}
                    onClick={() => void handleUpdateStage(st.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                      isDirty
                        ? 'bg-[#141414] text-white hover:bg-[#2A2A2A]'
                        : 'border border-[#EAEAE4] bg-[#FAFAF7] text-[#9A9993]'
                    }`}
                  >
                    {savingStageId === st.id ? '…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteStage(st.id)}
                    className="rounded p-1 text-[#8A8983] hover:text-red-700"
                    title="Remove stage"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            <div className="flex gap-1.5 pt-1">
              <input
                type="text"
                value={newStageName}
                onChange={(e) => setNewStageName(e.target.value)}
                placeholder="New stage name"
                className="flex-1 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1.5 text-xs text-[#141414]"
              />
              <input
                type="number"
                min={500}
                value={newStageCap}
                onChange={(e) => setNewStageCap(Number(e.target.value) || 0)}
                className="w-24 rounded-lg border border-[#DFDED7] bg-white px-2 py-1.5 text-xs text-[#141414]"
              />
              <button
                type="button"
                onClick={handleAddStage}
                className="inline-flex items-center gap-1 rounded-lg bg-[#141414] px-2.5 py-1.5 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Stage
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Priorities & Run Button */}
      <div className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-white p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {(
            [
              ['audience_satisfaction', 'Satisfaction'],
              ['audience_distribution', 'Crowd Balance'],
              ['artist_exposure', 'Exposure'],
              ['genre_diversity', 'Diversity'],
              ['operational_feasibility', 'Feasibility'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-[11px] font-medium text-[#4A4A46]">
              <div className="flex justify-between">
                <span>{label}</span>
                <span className="font-mono">
                  {Math.round(activeIteration.priorities[key] * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={activeIteration.priorities[key]}
                onChange={(e) =>
                  updateActiveIteration((it) => ({
                    ...it,
                    priorities: { ...it.priorities, [key]: Number(e.target.value) },
                  }))
                }
                className="mt-1 w-full accent-[#141414]"
              />
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={activeIteration.userGoal}
            onChange={(e) =>
              updateActiveIteration((it) => ({ ...it, userGoal: e.target.value }))
            }
            placeholder="Optional organizer goal (e.g. Put headliners on Main Stage on separate evenings)"
            className="min-w-[240px] flex-1 rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-xs text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          />
          <button
            type="button"
            disabled={running || activeIteration.artistIds.length < 2}
            onClick={handleOptimize}
            className="inline-flex items-center gap-2 rounded-xl bg-[#141414] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Optimize {activeIteration.name}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Results Timetable & Critique */}
      {result && (
        <div className="space-y-4 rounded-2xl border border-[#E7E6E0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAE4] pb-3">
            <h3 className="text-base font-semibold text-[#141414]">
              {activeIteration.name} — Optimized Schedule ({schedule.length} sets)
            </h3>
            {validation && (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                  validation.feasible
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {validation.feasible ? 'Feasible Schedule' : 'Review Warnings'}
              </span>
            )}
          </div>

          {scores && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {Object.entries(scores)
                .slice(0, 5)
                .map(([k, v]) => (
                  <div
                    key={k}
                    className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-2.5 text-center"
                  >
                    <div className="text-[10.5px] uppercase tracking-wider text-[#7A7973]">
                      {k.replaceAll('_', ' ')}
                    </div>
                    <div className="mt-0.5 font-mono text-base font-bold text-[#141414]">
                      {typeof v === 'number' ? `${Math.round(v * 100)}%` : 'N/A'}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {schedule.length > 0 && (
            <div className="space-y-3">
              {activeIteration.days > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
                    Filter Day:
                  </span>
                  <button
                    type="button"
                    onClick={() => setScheduleDayFilter('all')}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      scheduleDayFilter === 'all'
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#4A4A46] hover:border-[#141414]'
                    }`}
                  >
                    All ({schedule.length})
                  </button>
                  {Array.from({ length: activeIteration.days }, (_, i) => i + 1).map((d) => {
                    const count = schedule.filter((s) => s.day === d).length;
                    if (count === 0) return null;
                    const label =
                      activeIteration.id === 'iter-bp-2025-archive' && BP2025_DAY_LABELS[d]
                        ? BP2025_DAY_LABELS[d]
                        : `Day ${d}`;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setScheduleDayFilter(d)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          scheduleDayFilter === d
                            ? 'border-[#141414] bg-[#141414] text-white'
                            : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#4A4A46] hover:border-[#141414]'
                        }`}
                      >
                        {label} ({count})
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EAEAE4] text-[11px] uppercase tracking-wider text-[#7A7973]">
                    <th className="py-2 pr-3">Artist</th>
                    <th className="py-2 pr-3">Day &amp; Time</th>
                    <th className="py-2 pr-3">Stage</th>
                    <th className="py-2 pr-3">Modeled Load</th>
                    <th className="py-2">Rationale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAEAE4]">
                  {schedule.map((slot, idx) => {
                    if (scheduleDayFilter !== 'all' && slot.day !== scheduleDayFilter) return null;
                    const ex =
                      explanationByArtist.get(slot.performance_id || '') ??
                      explanationByArtist.get(slot.artist_id);
                    const st = stageById.get(slot.stage_id);
                    const cap =
                      (st?.cap && st.cap > 0 ? st.cap : undefined) ??
                      slot.stage_capacity ??
                      (typeof ex?.stage_capacity === 'number' ? ex.stage_capacity : undefined) ??
                      0;
                    const peak =
                      slot.peak_crowd ??
                      (typeof ex?.peak_demand === 'number' ? ex.peak_demand : undefined) ??
                      (typeof ex?.peak_crowd === 'number' ? ex.peak_crowd : undefined) ??
                      slot.mean_crowd ??
                      (typeof ex?.expected_demand === 'number' ? ex.expected_demand : undefined) ??
                      (typeof ex?.mean_crowd === 'number' ? ex.mean_crowd : undefined) ??
                      0;
                    const pct = cap > 0 ? Math.round((peak / cap) * 100) : 0;
                    const rationale =
                      slot.rationale ||
                      (typeof ex?.explanation === 'string' ? ex.explanation : '') ||
                      (typeof ex?.rationale === 'string' ? ex.rationale : '') ||
                      (typeof ex?.reason === 'string' ? ex.reason : '') ||
                      'Optimized for stage capacity & crowd balance.';
                    return (
                      <tr key={idx}>
                        <td className="py-2.5 pr-3 font-semibold text-[#141414]">
                          {slot.artist_name || artistMap.get(slot.artist_id)?.name || slot.artist_id}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <select
                              value={slot.day}
                              onChange={(e) =>
                                handleUpdateScheduleSlot(idx, { day: Number(e.target.value) || 1 })
                              }
                              className="rounded border border-[#DFDED7] bg-[#FAFAF7] px-1.5 py-1 font-mono text-[11px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                            >
                              {Array.from({ length: Math.max(1, activeIteration.days) }, (_, d) => (
                                <option key={d + 1} value={d + 1}>
                                  Day {d + 1}
                                </option>
                              ))}
                            </select>
                            <input
                              type="time"
                              value={fmtMin(slot.start_minute)}
                              onChange={(e) => {
                                const nextStart = parseTimeToMin(e.target.value, slot.start_minute);
                                const dur = Math.max(30, slot.end_minute - slot.start_minute);
                                handleUpdateScheduleSlot(idx, {
                                  start_minute: nextStart,
                                  end_minute: Math.max(nextStart + 30, nextStart + dur),
                                });
                              }}
                              className="rounded border border-[#DFDED7] bg-[#FAFAF7] px-1.5 py-1 font-mono text-[11px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                            />
                            <span className="text-[#8A8983]">–</span>
                            <input
                              type="time"
                              value={fmtMin(slot.end_minute)}
                              onChange={(e) =>
                                handleUpdateScheduleSlot(idx, {
                                  end_minute: parseTimeToMin(e.target.value, slot.end_minute),
                                })
                              }
                              className="rounded border border-[#DFDED7] bg-[#FAFAF7] px-1.5 py-1 font-mono text-[11px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                            />
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          {festival?.stages?.length ? (
                            <select
                              value={slot.stage_id}
                              onChange={(e) => {
                                const chosen = festival.stages.find((s) => s.id === e.target.value);
                                handleUpdateScheduleSlot(idx, {
                                  stage_id: e.target.value,
                                  stage_name: chosen?.name ?? e.target.value,
                                  stage_capacity: chosen?.capacity.value ?? cap,
                                });
                              }}
                              className="rounded border border-[#DFDED7] bg-[#FAFAF7] px-2 py-1 text-xs font-medium text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                            >
                              {festival.stages.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({(s.capacity.value ?? 0).toLocaleString()})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[#141414]">
                              {slot.stage_name || st?.name || slot.stage_id}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-20 overflow-hidden rounded-full bg-[#EAEAE4]">
                              <div
                                className={`h-full ${pct > 95 ? 'bg-red-600' : 'bg-[#141414]'}`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-[#4A4A46]">
                              {pct}% ({Math.round(peak).toLocaleString()} / {cap.toLocaleString()})
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 text-[#52524E]">{rationale}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </div>
          )}

          {critique && (
            <div className="rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-4">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                <Sparkles className="h-3.5 w-3.5" />
                AI Strategy Review
              </div>
              <p className="whitespace-pre-line text-xs leading-relaxed text-[#2A2A2A]">
                {critique}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
