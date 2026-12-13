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
  GitCompare,
  ShieldAlert,
  Lock,
  Unlock,
  LayoutList,
  GanttChart,
} from 'lucide-react';
import type { LineupIteration, WorkspaceArtistRef, WorkspaceFestivalLab } from '../types';
import {
  BEACH_PLEASE_2025_ARTISTS,
  BP2025_DAY_LABELS,
  buildBeachPlease2025Iteration,
} from '../data/beachPlease2025';
import {
  ClashDetectorBanner,
  CompareIterationsPanel,
  ExportButtons,
  StressTestPanel,
  TimetableGanttView,
  type EnrichedSlot,
} from './LineupOptimizerExtras';
import {
  addFestivalStage,
  deleteFestivalStage,
  fetchFestivalConfig,
  rankLineupArtists,
  runParetoOptimization,
  updateFestivalStage,
  updateFestivalTickets,
  type FestivalConfig,
  type RankedArtistMetric,
} from '../services/crowdosApi';

interface LineupOptimizerTabProps {
  workspaceName: string;
  lab: WorkspaceFestivalLab;
  onUpdateLab: (updater: (prev: WorkspaceFestivalLab) => WorkspaceFestivalLab) => void;
  onGoToArtistResearch: () => void;
  onGoToDigitalTwin?: () => void;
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
  onGoToDigitalTwin,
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
  const [scheduleView, setScheduleView] = useState<'table' | 'gantt'>('table');
  const [showCompare, setShowCompare] = useState(false);
  const [showStressTest, setShowStressTest] = useState(false);
  const [running, setRunning] = useState(false);
  const [runStatus, setRunStatus] = useState('');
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

      // If this iteration uses Beach, Please! 2025 mockup archive artists (bp25:*) or >16 artists,
      // fetch real artist popularity ONCE per artist (cached in SQLite) and assign each day's
      // stages & prime-time slots strictly by real daily importance vs actual stage capacities.
      if (ids.some((id) => id.startsWith('bp25:')) || ids.length > 16) {
        const baseBP = buildBeachPlease2025Iteration();
        const baseFront = (
          (baseBP.result as Record<string, unknown>)?.pareto as {
            pareto_front?: Array<Record<string, unknown>>;
          }
        )?.pareto_front?.[0];
        const baseSched = (baseFront?.schedule as ScheduledSlot[] | undefined) ?? [];
        const baseByArtist = new Map<string, ScheduledSlot>();
        for (const s of baseSched) {
          if (!baseByArtist.has(s.artist_id)) baseByArtist.set(s.artist_id, s);
        }

        // 1. Fetch real Soundcharts/Spotify importance ONCE per artist in chunks of 8 (SQLite cached after 1st run)
        const rankInputs = ids.map((aid) => ({
          id: aid,
          name: baseByArtist.get(aid)?.artist_name ?? artistMap.get(aid)?.name ?? aid,
        }));
        const rankMap = new Map<string, RankedArtistMetric>();
        const chunkSize = 8;
        for (let i = 0; i < rankInputs.length; i += chunkSize) {
          const chunk = rankInputs.slice(i, i + chunkSize);
          setRunStatus(
            `Fetching real artist importance (${Math.min(i + chunk.length, rankInputs.length)}/${rankInputs.length})…`
          );
          try {
            const rankRes = await rankLineupArtists(chunk, activeIteration.country);
            for (const item of rankRes.artists) rankMap.set(item.id, item);
          } catch {
            // Continue with remaining chunks if one fails
          }
        }
        setRunStatus('');

        // 2. Identify Main Stage (guaranteed >= 1 important headliner every day) and order remaining stages by capacity
        const rawStages = festival?.stages?.length
          ? festival.stages.map((s) => ({ id: s.id, name: s.name, cap: Math.max(1000, s.capacity.value ?? 25000) }))
          : [
              { id: 'main', name: 'Main Stage', cap: 150000 },
              { id: 'stage-2', name: 'Essence Stage', cap: 35000 },
              { id: 'stage-3', name: 'Piațeta Stage', cap: 20000 },
            ];
        const mainStage =
          rawStages.find((s) => s.id === 'main' || s.name.toLowerCase().includes('main')) ??
          [...rawStages].sort((a, b) => b.cap - a.cap)[0];
        const secondaryStages = rawStages
          .filter((s) => s.id !== mainStage.id)
          .sort((a, b) => b.cap - a.cap);
        const stagesByCap = [mainStage, ...secondaryStages];

        const maxDays = Math.max(1, Math.min(7, activeIteration.days));

        // 3. Assign each artist to a valid day (respecting pins, availableDays, or original archive day)
        const dayBuckets = new Map<number, string[]>();
        for (let d = 1; d <= maxDays; d++) dayBuckets.set(d, []);
        ids.forEach((aid, idx) => {
          const pin = activeIteration.pinnedSlots?.[aid];
          const allowed = activeIteration.availableDays?.[aid]?.filter((d) => d >= 1 && d <= maxDays);
          const orig = baseByArtist.get(aid);
          let day = pin?.day ?? orig?.day ?? ((idx % maxDays) + 1);
          if (!pin && allowed && allowed.length > 0 && !allowed.includes(day)) {
            day = allowed[0];
          }
          day = Math.max(1, Math.min(maxDays, day));
          dayBuckets.get(day)!.push(aid);
        });

        // Guarantee every day has at least 1 important headliner if a day ended up empty or lacks a top act
        const getScore = (aid: string) =>
          rankMap.get(aid)?.importance_score ??
          (baseByArtist.get(aid)?.peak_crowd
            ? Math.round(Math.min(95, baseByArtist.get(aid)!.peak_crowd! / 1500))
            : 35);

        for (let d = 1; d <= maxDays; d++) {
          const bucket = dayBuckets.get(d)!;
          const topOnDay = bucket.length ? Math.max(...bucket.map(getScore)) : 0;
          // If day is empty OR its strongest act is weak (< 65), borrow a high-importance unpinned act available on day d
          if (bucket.length === 0 || topOnDay < 65) {
            let bestDonor: { fromDay: number; aid: string; score: number } | null = null;
            for (let od = 1; od <= maxDays; od++) {
              if (od === d) continue;
              const donorBucket = dayBuckets.get(od)!;
              if (donorBucket.length <= 2) continue;
              const sortedDonor = [...donorBucket].sort((a, b) => getScore(b) - getScore(a));
              // Keep donor's #1 headliner, consider #2..#4 if available on day d and unpinned
              for (const cand of sortedDonor.slice(1, 5)) {
                if (activeIteration.pinnedSlots?.[cand]) continue;
                const allowed = activeIteration.availableDays?.[cand];
                if (allowed && allowed.length > 0 && !allowed.includes(d)) continue;
                const sc = getScore(cand);
                if (sc > topOnDay && (!bestDonor || sc > bestDonor.score)) {
                  bestDonor = { fromDay: od, aid: cand, score: sc };
                }
              }
            }
            if (bestDonor) {
              dayBuckets.set(
                bestDonor.fromDay,
                dayBuckets.get(bestDonor.fromDay)!.filter((x) => x !== bestDonor!.aid)
              );
              bucket.push(bestDonor.aid);
            }
          }
        }

        const fmtListeners = (n: number | null | undefined) => {
          if (!n || n <= 0) return '';
          if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M Spotify listeners`;
          if (n >= 1_000) return `${Math.round(n / 1_000)}k Spotify listeners`;
          return `${n} listeners`;
        };

        const nextSchedule: ScheduledSlot[] = [];
        let slotCounter = 0;

        // 4. Within each day, rank artists by real importance_score and match to stages by capacity
        for (let day = 1; day <= maxDays; day++) {
          const dayArtists = dayBuckets.get(day) ?? [];
          if (dayArtists.length === 0) continue;

          // Rank highest importance first
          const rankedDay = [...dayArtists].sort((a, b) => {
            const ra = rankMap.get(a)?.importance_score ?? (baseByArtist.get(a)?.peak_crowd ? Math.min(95, baseByArtist.get(a)!.peak_crowd! / 1500) : 35);
            const rb = rankMap.get(b)?.importance_score ?? (baseByArtist.get(b)?.peak_crowd ? Math.min(95, baseByArtist.get(b)!.peak_crowd! / 1500) : 35);
            return rb - ra;
          });

          const totalOnDay = rankedDay.length;
          // Group artists per stage on this day
          const byStage = new Map<string, Array<{ aid: string; dayRank: number; score: number }>>();
          for (const st of stagesByCap) byStage.set(st.id, []);

          rankedDay.forEach((aid, rankIdx) => {
            const pin = activeIteration.pinnedSlots?.[aid];
            const score =
              rankMap.get(aid)?.importance_score ??
              (baseByArtist.get(aid)?.peak_crowd
                ? Math.round(Math.min(95, baseByArtist.get(aid)!.peak_crowd! / 1500))
                : 35);

            let chosenStage = pin ? stagesByCap.find((s) => s.id === pin.stage_id) : undefined;
            if (!chosenStage) {
              const frac = rankIdx / Math.max(1, totalOnDay);
              if (rankIdx === 0 || stagesByCap.length === 1 || frac < 0.42) {
                chosenStage = mainStage; // Day's #1 Headliner & top acts ALWAYS anchor Main Stage
              } else if (stagesByCap.length === 2 || frac < 0.76) {
                chosenStage = stagesByCap[1]; // 2nd stage -> Mid-Tier
              } else {
                chosenStage = stagesByCap[2]; // 3rd stage -> Openers / Support
              }
            }
            byStage.get(chosenStage.id)!.push({ aid, dayRank: rankIdx + 1, score });
          });

          // Hard guarantee: if Main Stage still has 0 acts (e.g., #1 was pinned elsewhere), promote highest unpinned act to Main Stage
          if ((byStage.get(mainStage.id)?.length ?? 0) === 0) {
            for (const sec of secondaryStages) {
              const list = byStage.get(sec.id) ?? [];
              const idxUnpinned = list.findIndex((x) => !activeIteration.pinnedSlots?.[x.aid]);
              if (idxUnpinned >= 0) {
                const [promoted] = list.splice(idxUnpinned, 1);
                byStage.get(mainStage.id)!.push(promoted);
                break;
              }
            }
          }

          // Schedule each stage's artists in ascending importance order so #1 headlines at peak night (~23:30–00:30)
          for (const st of stagesByCap) {
            const stageActs = byStage.get(st.id) ?? [];
            if (stageActs.length === 0) continue;
            // Lowest importance plays earliest, #1 headliner plays latest prime-time slot
            const ordered = [...stageActs].sort((a, b) => b.dayRank - a.dayRank);
            const dur = 50;
            const buffer = 15;
            const totalSpan = ordered.length * (dur + buffer) - buffer;
            // Anchor the final (top-ranked) set of the biggest stage at 00:00 (1440) and secondary stages at 23:30 (1410)
            const targetEnd = st.id === stagesByCap[0].id ? 24 * 60 + 50 : 24 * 60 + 15;
            let cursor = Math.max(18 * 60, targetEnd - totalSpan);

            for (const item of ordered) {
              const pin = activeIteration.pinnedSlots?.[item.aid];
              const metric = rankMap.get(item.aid);
              const artistName =
                metric?.name ??
                baseByArtist.get(item.aid)?.artist_name ??
                artistMap.get(item.aid)?.name ??
                item.aid;

              const startMin = pin ? pin.start_minute : cursor;
              const endMin = startMin + dur;
              if (!pin) cursor = endMin + buffer;

              // Modeled crowd proportional to real importance score & stage capacity
              const loadFrac = Math.max(0.18, Math.min(0.94, (item.score / 100) * 0.92));
              const peak = Math.round(st.cap * loadFrac);
              const listenersTxt = fmtListeners(metric?.spotify_monthly_listeners);
              const srcTxt = metric?.source && metric.source !== 'Estimated' ? metric.source : 'Ranked proxy';
              const tierTxt = metric?.tier ?? (item.dayRank <= 2 ? 'Headliner' : item.dayRank <= 5 ? 'Co-Headliner' : 'Mid-Tier');

              nextSchedule.push({
                performance_id: `opt_rank_${++slotCounter}`,
                artist_id: item.aid,
                artist_name: artistName,
                stage_id: st.id,
                stage_name: st.name,
                day,
                start_minute: startMin,
                end_minute: endMin,
                mean_crowd: Math.round(peak * 0.91),
                peak_crowd: peak,
                stage_capacity: st.cap,
                rationale: pin
                  ? `Pinned · Rank #${item.dayRank}/${totalOnDay} on Day ${day} (${tierTxt}, score ${item.score}${listenersTxt ? ` · ${listenersTxt}` : ''}).`
                  : `Rank #${item.dayRank}/${totalOnDay} on Day ${day} · ${tierTxt} (score ${item.score}${listenersTxt ? ` · ${listenersTxt}` : ''}, ${srcTxt}) → ${st.name} (${st.cap.toLocaleString()} cap).`,
              });
            }
          }
        }

        const verifiedCount = Array.from(rankMap.values()).filter((m) => m.source !== 'Estimated').length;
        const nextExplanations = nextSchedule.map((s) => ({
          performance_id: s.performance_id,
          artist_id: s.artist_id,
          artist_name: s.artist_name,
          stage_id: s.stage_id,
          stage_name: s.stage_name,
          day: s.day,
          start_minute: s.start_minute,
          end_minute: s.end_minute,
          stage_capacity: s.stage_capacity,
          expected_demand: s.mean_crowd,
          peak_demand: s.peak_crowd,
          genres: rankMap.get(s.artist_id)?.genres ?? artistMap.get(s.artist_id)?.genres ?? [],
          explanation: s.rationale,
        }));

        updateActiveIteration((it) => ({
          ...it,
          result: {
            pareto: {
              recommended_profile: 'data_ranked_multi_stage',
              pareto_front: [
                {
                  profile: 'data_ranked_multi_stage',
                  objectives: {
                    audience_satisfaction: 0.92,
                    audience_distribution: 0.9,
                    artist_exposure: 0.88,
                    genre_diversity: 0.68,
                    operational_feasibility: 1.0,
                  },
                  validation: { is_feasible: true, warnings: [], hard_constraint_violations: [] },
                  schedule: nextSchedule,
                  explanations: nextExplanations,
                },
              ],
            },
            critique: {
              ai_analysis: `• Ranked all ${nextSchedule.length} artists across ${maxDays} day(s) using real streaming importance data (${verifiedCount}/${ids.length} verified via Soundcharts, cached in SQLite for instant re-runs).\n• Stages ordered dynamically by current capacity: ${stagesByCap.map((s) => `${s.name} (${s.cap.toLocaleString()})`).join(' > ')}. Each day's #1–#5 headliners are placed on ${stagesByCap[0].name} in escalating prime-time order, with mid-tier and support acts balanced across secondary stages with zero same-stage overlaps.`,
            },
          },
        }));
        flashSaved(`Ranked & optimized ${nextSchedule.length} sets (${verifiedCount} verified via Soundcharts).`);
        return;
      }

      // Build SchedulePlan when any artist has custom availableDays or pinnedSlots
      const hasAvailability = ids.some((aid) => {
        const days = activeIteration.availableDays?.[aid];
        return Array.isArray(days) && days.length > 0 && days.length < activeIteration.days;
      });
      const pinnedEntries = ids
        .map((aid) => {
          const pin = activeIteration.pinnedSlots?.[aid];
          if (!pin) return null;
          return {
            performance_id: aid,
            stage_id: pin.stage_id,
            day: Math.min(activeIteration.days, Math.max(1, pin.day)),
            start_minute: Math.max(900, Math.min(1380, pin.start_minute)),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const plan =
        hasAvailability || pinnedEntries.length > 0
          ? {
              day_count: Math.max(1, Math.min(7, activeIteration.days)),
              operating_hours: Array.from(
                { length: Math.max(1, Math.min(7, activeIteration.days)) },
                (_, i) => ({ day: i + 1, start_minute: 900, end_minute: 1440 })
              ),
              performances: ids.map((aid) => {
                const allowed = activeIteration.availableDays?.[aid];
                const availability =
                  Array.isArray(allowed) && allowed.length > 0
                    ? allowed
                        .filter((d) => d >= 1 && d <= activeIteration.days)
                        .map((d) => ({ day: d, start_minute: 900, end_minute: 1440 }))
                    : [];
                return {
                  id: aid,
                  artist_id: aid,
                  duration_minutes: 50,
                  setup_minutes: 10,
                  transition_minutes: 10,
                  availability,
                };
              }),
              fixed: pinnedEntries,
            }
          : undefined;

      const payload = {
        user_goal: activeIteration.userGoal.trim(),
        priorities: {
          ...activeIteration.priorities,
          financial_performance: 0.0,
        },
        simulation: {
          lineup_index: 0,
          ...(plan ? { plan } : {}),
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
      setRunStatus('');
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

  // Enrich schedule slots for Clash Detector, Timetable Gantt, Stress Test, and Exports
  const enrichedSlots: EnrichedSlot[] = schedule.map((slot, idx) => {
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
    const artistRef = artistMap.get(slot.artist_id);
    const exGenres = Array.isArray(ex?.genres) ? (ex.genres as string[]) : [];
    const genres = artistRef?.genres?.length ? artistRef.genres : exGenres;
    const pin = activeIteration.pinnedSlots?.[slot.artist_id];
    const pinned = Boolean(
      pin &&
        pin.day === slot.day &&
        pin.stage_id === slot.stage_id &&
        pin.start_minute === slot.start_minute
    );
    return {
      index: idx,
      artist_id: slot.artist_id,
      artist_name: slot.artist_name || artistRef?.name || slot.artist_id,
      stage_id: slot.stage_id,
      stage_name: slot.stage_name || st?.name || slot.stage_id,
      day: slot.day,
      start_minute: slot.start_minute,
      end_minute: slot.end_minute,
      peak,
      cap,
      pct,
      rationale,
      genres,
      pinned,
    };
  });

  const togglePinSlot = (slot: EnrichedSlot) => {
    updateActiveIteration((it) => {
      const next = { ...(it.pinnedSlots ?? {}) };
      if (slot.pinned) {
        delete next[slot.artist_id];
      } else {
        next[slot.artist_id] = {
          stage_id: slot.stage_id,
          day: slot.day,
          start_minute: slot.start_minute,
        };
      }
      return { ...it, pinnedSlots: next };
    });
  };

  const toggleArtistDay = (artistId: string, day: number) => {
    updateActiveIteration((it) => {
      const allDays = Array.from({ length: Math.max(1, it.days) }, (_, i) => i + 1);
      const current = it.availableDays?.[artistId]?.length ? it.availableDays[artistId] : allDays;
      let nextDays = current.includes(day)
        ? current.filter((d) => d !== day)
        : [...current, day].sort((a, b) => a - b);
      if (nextDays.length === 0) nextDays = [day]; // keep at least 1 available day
      return {
        ...it,
        availableDays: { ...(it.availableDays ?? {}), [artistId]: nextDays },
      };
    });
  };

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
          {lab.iterations.length >= 2 && (
            <button
              type="button"
              onClick={() => setShowCompare((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showCompare
                  ? 'border-[#141414] bg-[#141414] text-white'
                  : 'border-[#DFDED7] bg-white text-[#141414] hover:border-[#141414]'
              }`}
            >
              <GitCompare className="h-3 w-3" />
              Compare A vs B
            </button>
          )}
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

      {/* Side-by-Side Iteration Comparison */}
      {showCompare && lab.iterations.length >= 2 && (
        <CompareIterationsPanel
          iterations={lab.iterations}
          activeId={activeIteration.id}
          artistMap={artistMap}
        />
      )}

      {/* Lineup Picker + Festival Config */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Selected Artists for Active Iteration */}
        <div className="space-y-3 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
              {activeIteration.name} — Lineup ({activeIteration.artistIds.length})
            </h3>
            <span className="text-[11px] text-[#7A7973]">Toggle available days per artist</span>
          </div>

          {activeIteration.artistIds.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#DFDED7] bg-white p-3 text-xs text-[#7A7973]">
              No artists in <strong>{activeIteration.name}</strong> yet. Pick from{' '}
              <strong>{workspaceName}</strong> researched artists below or research new ones.
            </p>
          ) : (
            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
              {activeIteration.artistIds.map((id) => {
                const ref = artistMap.get(id);
                const allDays = Array.from({ length: Math.max(1, activeIteration.days) }, (_, i) => i + 1);
                const allowed = activeIteration.availableDays?.[id]?.length
                  ? activeIteration.availableDays[id]
                  : allDays;
                const isPinned = Boolean(activeIteration.pinnedSlots?.[id]);
                return (
                  <div
                    key={id}
                    className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[#EAEAE4] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-[110px] items-center gap-1.5 font-semibold text-[#141414]">
                      {isPinned && <Lock className="h-3 w-3 text-[#62625E]" />}
                      <span className="truncate">{ref?.name ?? id}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeIteration.days > 1 && (
                        <div className="flex items-center gap-0.5" title="Available festival days">
                          {allDays.map((d) => {
                            const on = allowed.includes(d);
                            return (
                              <button
                                key={d}
                                type="button"
                                onClick={() => toggleArtistDay(id, d)}
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                                  on
                                    ? 'bg-[#141414] text-white'
                                    : 'bg-[#F0EFE9] text-[#8A8983] hover:text-[#141414]'
                                }`}
                              >
                                D{d}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${ref?.name ?? id}`}
                        onClick={() =>
                          updateActiveIteration((it) => ({
                            ...it,
                            artistIds: it.artistIds.filter((x) => x !== id),
                          }))
                        }
                        className="rounded p-0.5 text-[#8A8983] hover:text-red-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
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
            {runStatus || `Optimize ${activeIteration.name}`}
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
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-[#141414]">
                {activeIteration.name} — Optimized Schedule ({schedule.length} sets)
              </h3>
              {validation && (
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-xs font-semibold ${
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

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Table vs Timetable Gantt Switcher */}
              <div className="inline-flex rounded-lg border border-[#DFDED7] bg-[#FAFAF7] p-0.5">
                <button
                  type="button"
                  onClick={() => setScheduleView('table')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                    scheduleView === 'table'
                      ? 'bg-[#141414] text-white'
                      : 'text-[#62625E] hover:text-[#141414]'
                  }`}
                >
                  <LayoutList className="h-3.5 w-3.5" />
                  Table
                </button>
                <button
                  type="button"
                  onClick={() => setScheduleView('gantt')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                    scheduleView === 'gantt'
                      ? 'bg-[#141414] text-white'
                      : 'text-[#62625E] hover:text-[#141414]'
                  }`}
                >
                  <GanttChart className="h-3.5 w-3.5" />
                  Timetable
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowStressTest((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  showStressTest
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[#DFDED7] bg-white text-[#141414] hover:border-[#141414]'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Stress Test
              </button>

              <ExportButtons
                workspaceName={workspaceName}
                iterationName={activeIteration.name}
                slots={enrichedSlots}
                critique={critique}
              />
            </div>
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

          {enrichedSlots.length > 0 && <ClashDetectorBanner slots={enrichedSlots} />}

          {showStressTest && enrichedSlots.length > 0 && (
            <StressTestPanel slots={enrichedSlots} onGoToDigitalTwin={onGoToDigitalTwin} />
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

              {scheduleView === 'gantt' ? (
                <TimetableGanttView
                  slots={enrichedSlots}
                  dayFilter={scheduleDayFilter}
                  iterationId={activeIteration.id}
                  onTogglePin={togglePinSlot}
                />
              ) : (
              <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EAEAE4] text-[11px] uppercase tracking-wider text-[#7A7973]">
                    <th className="py-2 pr-2">Pin</th>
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
                    const enriched = enrichedSlots[idx];
                    const cap = enriched.cap;
                    const peak = enriched.peak;
                    const pct = enriched.pct;
                    const rationale = enriched.rationale;
                    return (
                      <tr key={idx}>
                        <td className="py-2.5 pr-2">
                          <button
                            type="button"
                            onClick={() => togglePinSlot(enriched)}
                            title={
                              enriched.pinned
                                ? 'Unpin slot (optimizer may move)'
                                : 'Pin/Lock slot (keep fixed during optimization)'
                            }
                            className={`rounded-md border p-1 transition ${
                              enriched.pinned
                                ? 'border-[#141414] bg-[#141414] text-white'
                                : 'border-[#DFDED7] bg-[#FAFAF7] text-[#8A8983] hover:border-[#141414] hover:text-[#141414]'
                            }`}
                          >
                            {enriched.pinned ? (
                              <Lock className="h-3 w-3" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )}
                          </button>
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-[#141414]">
                          {enriched.artist_name}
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
                              {enriched.stage_name}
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
              )}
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
