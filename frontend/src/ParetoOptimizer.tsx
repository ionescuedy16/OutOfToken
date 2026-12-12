import { useEffect, useMemo, useState } from "react";
import { request, send } from "./api";
import type { ArtistCandidate, ArtistSearch, FestivalConfiguration, ResearchResult } from "./contracts";
import type { ForecastInput } from "./TicketForecast";

type Objectives = {
  audience_satisfaction: number | null;
  audience_distribution: number | null;
  artist_exposure: number | null;
  genre_diversity: number | null;
  operational_feasibility: number;
  financial_performance: number | null;
  diagnostics: {
    affinity_conflict: number;
    unmet_preferred_access: number;
    modeled_capacity_pressure: number;
    walking_pressure: number;
    peak_stage_utilization: number;
    stages_used: number;
    total_stages: number;
    genre_coverage: number;
    exposure_coverage: number;
  };
};

type ScheduledSlot = {
  performance_id: string;
  artist_id: string;
  artist_name: string;
  stage_id: string;
  day: number;
  start_minute: number;
  end_minute: number;
};

type PlacementExplanation = {
  performance_id: string;
  artist_id: string;
  artist_name: string;
  stage_id: string;
  stage_name: string;
  stage_capacity?: number;
  day: number;
  start_minute: number;
  end_minute: number;
  setup_minutes?: number;
  transition_minutes?: number;
  slot_role?: string;
  expected_demand?: number;
  expected_utilization_pct: number;
  concurrent_artists?: string[];
  genres?: string[];
  arguments?: string[];
  explanation: string;
};

type SensitivityScenario = {
  demand_multiplier: number;
  audience_distribution: number | null;
  peak_stage_utilization: number;
  modeled_capacity_pressure?: number;
};

type Validation = {
  is_feasible: boolean;
  hard_constraint_violations: { code: string; performance_ids: string[]; details: Record<string, unknown> }[];
  warnings: { code: string }[];
};

type ScheduleAnalysis = {
  validation: Validation;
  occupancy: { basis: string; peaks: Record<string, number>; time_series: { day: number; minute: number; occupancy: Record<string, number> }[] } | null;
  monte_carlo: {
    seed: number;
    trials: number;
    attendee_utility: { median: number; scenario_90_interval: number[] } | null;
    any_stage_exceedance_probability: number;
    any_stage_exceedance_95_ci: number[];
    stages: Record<string, { probability: number; probability_95_ci: number[]; peak_90_interval: number[] }>;
  } | null;
};

type ParetoSolution = ScheduleAnalysis & {
  profile: string;
  solver: string;
  solver_runtime_ms: number;
  is_pareto_optimal: boolean;
  weights: Record<string, number>;
  weighted_score: number;
  objectives: Objectives;
  sensitivity: {
    robustness: "STABLE" | "SENSITIVE";
    caveat: string;
    scenarios: Record<string, SensitivityScenario>;
  };
  schedule: ScheduledSlot[];
  explanations: PlacementExplanation[];
};

type StageInfo = {
  id: string;
  name: string;
  modeled_capacity: number;
};

type DayDate = {
  day: number;
  date: string;
};

type ParetoResponse = {
  lineup: string;
  affinity: { artists: { id: string; name: string }[]; overlap_groups: string[][] };
  research: (ResearchResult | { artist_id: string; error: string })[];
  stages?: StageInfo[];
  day_dates?: DayDate[];
  data_completeness?: number | null;
  pareto: {
    recommended_profile: string | null;
    baseline: ScheduleAnalysis & {
      objectives: Objectives;
      explanations: PlacementExplanation[];
      schedule?: ScheduledSlot[];
      sensitivity?: ParetoSolution["sensitivity"];
    };
    pareto_front: ParetoSolution[];
    methodology_sources: string[];
  };
  critique: {
    identified_problems: string[];
    recommended_alternative: { profile: string | null };
    detected_assumptions: string[];
    recommended_objective_formulation: string;
    required_additional_data: string[];
    confidence_and_limitations: string;
    ai_analysis?: string | null;
    user_control_note: string;
  };
  overlap_explanations: {
    artist_a_name: string;
    artist_b_name: string;
    overlap_score: number | null;
    confidence: number;
    measured_listener_overlap: number | null;
    co_appearance_similarity: number | null;
    genre_similarity: number | null;
    proxy_similarity: number | null;
    explanation: string;
  }[];
};

type AttendeeResult = {
  itinerary: {
    artist_name: string;
    stage_id: string;
    day: number;
    start_minute: number;
    end_minute: number;
    walk_minutes_from_previous: number;
    rest_minutes_before: number;
  }[];
  skipped_preferred: { artist_name: string; reason: string }[];
  total_utility: number;
  satisfaction_ratio: number | null;
  methodology_source: string;
};

type SelectedRealArtist = {
  id: string;
  name: string;
  country: string | null;
  genres: string[];
};

const fmtMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.floor(m % 60)).padStart(2, "0")}${m >= 1440 ? " +1d" : ""}`;
const pct = (v: number | null | undefined) => (v == null ? "N/A" : `${Math.round(v * 100)}%`);
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};
const profileLabel = (name: string) => name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function computeDayCount(startsOn: string, endsOn: string): number {
  const s = Date.parse(startsOn);
  const e = Date.parse(endsOn);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0;
  return Math.floor((e - s) / 86400000) + 1;
}

function ObjectivesChart({ baseline, optimized }: { baseline: Objectives; optimized: Objectives }) {
  const rows = [
    { key: "audience_satisfaction", label: "Attendee utility", method: "Best reachable preference utility divided by total preferences. The model requires travel time and 10 minutes of rest between sets." },
    { key: "audience_distribution", label: "Capacity margin", method: "1 ÷ (1 + peak demand-to-capacity ratio + excess person-minutes per stage capacity-minute)." },
    { key: "artist_exposure", label: "Artist exposure", method: "Mean share of each artist’s modeled audience that is onsite and fits the assigned stage." },
    { key: "genre_diversity", label: "Concurrent genre diversity", method: "Time-weighted Shannon diversity between concurrent acts. Each act’s own tag variety is deducted, then the result is normalized by the lineup’s known genres." },
  ] as const;
  return (
    <div className="chart-box stack">
      <h3>Baseline and selected schedule</h3>
      <p className="muted">Modeled forecast cohort and sourced genre tags. Genre coverage {pct(optimized.diagnostics.genre_coverage)}.</p>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Objective</th><th>Baseline</th><th>Selected</th><th>Change</th></tr></thead>
          <tbody>{rows.map(({ key, label, method }) => {
            const before = baseline[key];
            const after = optimized[key];
            const delta = before == null || after == null ? null : (after - before) * 100;
            return <tr key={key}>
              <th scope="row"><details><summary>{label}</summary><small>{method}</small></details></th>
              <td>{pct(before)}</td><td>{pct(after)}</td>
              <td>{delta == null ? "N/A" : `${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pp`}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </div>
  );
}

function StageLoadChart({ explanations }: { explanations: PlacementExplanation[] }) {
  const maxPct = Math.max(115, ...explanations.map((e) => e.expected_utilization_pct));
  const labelW = 128;
  const barW = 230;
  const rowH = 30;
  const svgH = Math.max(120, explanations.length * rowH + 40);
  const capX = labelW + (100 / maxPct) * barW;

  return (
    <div className="chart-box stack">
      <div className="panel-head" style={{ marginBottom: 4 }}>
        <h3>Modeled attendance demand by artist</h3>
        <span className="muted" style={{ fontSize: 12 }}>Set-average demand ÷ stage capacity</span>
      </div>
      <svg viewBox={`0 0 460 ${svgH}`} role="img" aria-label="Set-average modeled demand divided by stage capacity" style={{ width: "100%", height: "auto", display: "block" }}>
        <line x1={labelW} x2={labelW} y1={8} y2={explanations.length * rowH + 8} stroke="#1a1a18" />
        <line x1={capX} x2={capX} y1={8} y2={explanations.length * rowH + 14} stroke="#c23b26" strokeDasharray="4 3" strokeWidth={1.5} />
        <text x={capX} y={explanations.length * rowH + 28} fill="#c23b26" fontSize={10} fontWeight={700} textAnchor="middle">100%</text>
        {explanations.map((ex, i) => {
          const y = 14 + i * rowH;
          const over = ex.expected_utilization_pct > 100;
          const w = (Math.min(ex.expected_utilization_pct, maxPct) / maxPct) * barW;
          return (
            <g key={ex.performance_id}>
              <title>{ex.artist_name} · {Math.round(ex.expected_demand ?? 0).toLocaleString()} people · {ex.stage_name}</title>
              <text x={labelW - 8} y={y + 13} fill="#161614" fontSize={11.5} fontWeight={600} textAnchor="end">
                {ex.artist_name.length > 16 ? `${ex.artist_name.slice(0, 15)}…` : ex.artist_name}
              </text>
              <rect x={labelW} y={y + 2} width={w} height={14} rx={1} fill={over ? "#c23b26" : "#1f4a42"} />
              <text x={labelW + barW + 8} y={y + 13} fill={over ? "#9e2f1e" : "#4e4c46"} fontSize={11} fontWeight={over ? 700 : 500}>
                {Math.round(ex.expected_utilization_pct)}% · {ex.stage_name.replace(/ Stage$/i, "")}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function SensitivityChart({ sensitivity }: { sensitivity: ParetoSolution["sensitivity"] }) {
  const entries = [
    { key: "conservative", label: "Conservative (0.8x)" },
    { key: "expected", label: "Expected (1.0x)" },
    { key: "high_demand", label: "High demand (1.25x)" },
  ].filter((e) => sensitivity.scenarios[e.key]);

  const maxPeak = Math.max(1.2, ...entries.map((e) => sensitivity.scenarios[e.key].peak_stage_utilization));
  const chartH = 120;
  const baseY = 142;

  return (
    <div className="chart-box stack">
      <div className="panel-head" style={{ marginBottom: 4 }}>
        <h3>Demand sensitivity</h3>
        <span className="pill">{sensitivity.robustness}</span>
      </div>
      <svg viewBox="0 0 460 188" role="img" aria-label="Column chart of demand sensitivity scenarios" style={{ width: "100%", height: "auto", display: "block" }}>
        <line x1={32} x2={440} y1={baseY} y2={baseY} stroke="#1a1a18" />
        <line
          x1={32}
          x2={440}
          y1={baseY - (1 / maxPeak) * chartH}
          y2={baseY - (1 / maxPeak) * chartH}
          stroke="#c23b26"
          strokeDasharray="4 3"
          opacity={0.85}
        />
        <text x={28} y={baseY - (1 / maxPeak) * chartH + 4} fill="#c23b26" fontSize={9.5} fontWeight={700} textAnchor="end">100%</text>
        {entries.map((entry, idx) => {
          const sc = sensitivity.scenarios[entry.key];
          const cx = 105 + idx * 130;
          const peakH = (sc.peak_stage_utilization / maxPeak) * chartH;
          const distH = ((sc.audience_distribution ?? 0) / maxPeak) * chartH;
          return (
            <g key={entry.key}>
              <rect x={cx - 32} y={baseY - peakH} width={28} height={peakH} rx={1} fill={sc.peak_stage_utilization > 1 ? "#c23b26" : "#6b6860"} />
              <text x={cx - 18} y={baseY - peakH - 5} fill="#161614" fontSize={10} fontWeight={700} textAnchor="middle">{Math.round(sc.peak_stage_utilization * 100)}%</text>
              <rect x={cx + 4} y={baseY - distH} width={28} height={distH} rx={1} fill="#1f4a42" />
              <text x={cx + 18} y={baseY - distH - 5} fill="#161614" fontSize={10} fontWeight={700} textAnchor="middle">{pct(sc.audience_distribution)}</text>
              <text x={cx} y={baseY + 18} fill="#4e4c46" fontSize={10.5} fontWeight={600} textAnchor="middle">{entry.label}</text>
            </g>
          );
        })}
        <rect x={36} y={170} width={10} height={10} rx={1} fill="#6b6860" />
        <text x={51} y={179} fill="#161614" fontSize={10.5} fontWeight={600}>Peak demand / capacity</text>
        <rect x={198} y={170} width={10} height={10} rx={1} fill="#1f4a42" />
        <text x={213} y={179} fill="#161614" fontSize={10.5} fontWeight={600}>Capacity margin</text>
      </svg>
      <p className="muted" style={{ fontSize: 12 }}>{sensitivity.caveat}</p>
    </div>
  );
}

function StageOccupancy({ analysis, stages, day }: { analysis: ScheduleAnalysis; stages: StageInfo[]; day: number }) {
  const [pickedStage, setPickedStage] = useState("");
  const stage = stages.find((item) => item.id === pickedStage) ?? stages[0];
  const frames = analysis.occupancy?.time_series.filter((frame) => frame.day === day) ?? [];
  const first = frames[0]?.minute ?? 0;
  const last = frames.at(-1)?.minute ?? first + 1;
  const ceiling = Math.max(1, stage?.modeled_capacity ?? 0, ...frames.map((frame) => (stage && frame.occupancy[stage.id]) || 0));
  const risk = analysis.monte_carlo;
  const y = (people: number) => 105 - 88 * people / ceiling;

  return (
    <div className="chart-box stack">
      <h3>Stage occupancy over time</h3>
      <p className="muted">Synthetic movement model. The solid line shows the estimated number of people present at sampled times. The dashed line marks configured stage capacity.</p>
      {stage && frames.length > 0 && <>
        <label>Stage on day {day}
          <select value={stage.id} onChange={(event) => setPickedStage(event.target.value)}>
            {stages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <svg viewBox="0 0 460 132" width="100%" role="img" aria-label={`Simulated occupancy at ${stage.name} on day ${day}`}>
          <line x1="25" x2="435" y1={y(stage.modeled_capacity)} y2={y(stage.modeled_capacity)} stroke="var(--accent)" strokeDasharray="4 3" />
          <polyline fill="none" stroke="var(--pine)" strokeWidth="2" points={frames.map((frame) =>
            `${25 + 410 * (frame.minute - first) / Math.max(1, last - first)},${y(frame.occupancy[stage.id] ?? 0)}`).join(" ")} />
          <text x="25" y="126" fill="currentColor" fontSize="11">{fmtMin(first)}</text>
          <text x="435" y="126" textAnchor="end" fill="currentColor" fontSize="11">{fmtMin(last)}</text>
        </svg>
        <details>
          <summary>Inspect occupancy values</summary>
          <ul className="metric-list">{frames.map((frame) => <li key={frame.minute}>
            <span>{fmtMin(frame.minute)}</span>
            <span>{Math.round(frame.occupancy[stage.id] ?? 0).toLocaleString()} people</span>
          </li>)}</ul>
        </details>
      </>}
      <h3>Capacity exceedance scenarios</h3>
      <p className="muted">{risk ? `${risk.trials} synthetic demand draws · seed ${risk.seed} · probability of any stage exceeding capacity ${pct(risk.any_stage_exceedance_probability)} (${risk.any_stage_exceedance_95_ci.map(pct).join(" to ")} 95% Wilson interval)` : "Unavailable without modeled demand."}</p>
      {risk?.attendee_utility && <p className="muted">
        Modeled attendee utility under shifts in travel, arrival windows, and set duration · median {pct(risk.attendee_utility.median)} ·
        middle 90% of draws {risk.attendee_utility.scenario_90_interval.map(pct).join(" to ")}
      </p>}
      <div className="table-scroll">
        <table>
          <thead><tr><th>Stage</th><th>Capacity</th><th>Simulated occupancy peak</th><th>Demand exceedance (95% interval)</th></tr></thead>
          <tbody>{stages.map((item) => {
            const peak = analysis.occupancy?.peaks[item.id];
            const chance = risk?.stages[item.id];
            return <tr key={item.id}><th scope="row">{item.name}</th>
              <td>{item.modeled_capacity.toLocaleString()}</td>
              <td>{peak == null ? "N/A" : Math.round(peak).toLocaleString()}</td>
              <td>{chance ? `${pct(chance.probability)} (${chance.probability_95_ci.map(pct).join(" to ")})` : "N/A"}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </div>
  );
}

function downloadSchedule(lineup: string, candidate: ParetoSolution) {
  const file = new Blob([JSON.stringify({ lineup, candidate: candidate.profile, schedule: candidate.schedule,
    validation: candidate.validation }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "crowdos-schedule.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ParetoOptimizer({ input, festival }: { input: ForecastInput; festival: FestivalConfiguration }) {
  const ARTISTS_KEY = "crowdos.selectedLineupArtists.v1";

  // Clear legacy full-optimizer cache; persist ONLY the selected artist lineup across refreshes
  useEffect(() => {
    try {
      window.localStorage.removeItem("crowdos.paretoOptimizer.v1");
    } catch {
      // ignore storage errors
    }
  }, []);

  // Real-artist search & selection
  const [query, setQuery] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ArtistCandidate[]>([]);
  const [selectedArtists, setSelectedArtists] = useState<SelectedRealArtist[]>(() => {
    try {
      const raw = window.localStorage.getItem(ARTISTS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(ARTISTS_KEY, JSON.stringify(selectedArtists));
    } catch {
      // ignore storage errors
    }
  }, [selectedArtists]);

  // Festival dates & operating hours
  const [startsOn, setStartsOn] = useState<string>(input.market.starts_on);
  const [endsOn, setEndsOn] = useState<string>(input.market.ends_on);
  useEffect(() => {
    setStartsOn(input.market.starts_on);
    setEndsOn(input.market.ends_on);
  }, [input.market.starts_on, input.market.ends_on]);
  const [openTime, setOpenTime] = useState<string>("15:00");
  const [closeTime, setCloseTime] = useState<string>("22:00");
  const [setMinutes, setSetMinutes] = useState<number>(50);

  // Priorities & goal
  const [lineupName, setLineupName] = useState<string>("Festival lineup");
  const [userGoal, setUserGoal] = useState<string>("");
  const [weights, setWeights] = useState<{
    audience_satisfaction: number;
    audience_distribution: number;
    artist_exposure: number;
    genre_diversity: number;
  }>({
    audience_satisfaction: 0.30,
    audience_distribution: 0.25,
    artist_exposure: 0.15,
    genre_diversity: 0.15,
  });

  // Optimizer state (always fresh, never persisted across sessions)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ data: ParetoResponse; venue: string } | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<number>(0);
  const [scheduleMode, setScheduleMode] = useState<"optimized" | "baseline">("optimized");
  const [activeDay, setActiveDay] = useState(1);
  const [pickedPerfId, setPickedPerfId] = useState<string | null>(null);

  // Attendee itinerary solver
  const [attendee, setAttendee] = useState<AttendeeResult | null>(null);
  const [attendeeBusy, setAttendeeBusy] = useState(false);

  const dayCount = useMemo(() => computeDayCount(startsOn, endsOn), [startsOn, endsOn]);
  const openMin = toMinutes(openTime);
  const closeMin = toMinutes(closeTime);
  const bufferMinutes = 10;
  const hasStageCapacity = festival.stages.some((stage) => (stage.capacity.value ?? 0) > 0);
  const hasTicketInventory = (festival.ticket_inventory.value ?? 0) > 0;
  const venue = JSON.stringify([
    festival.tickets_sold.value, festival.ticket_inventory.value,
    festival.stages.map((stage) => [stage.id, stage.name, stage.capacity.value, stage.map_x.value, stage.map_y.value]),
  ]);
  const data = result?.venue === venue ? result.data : null;
  const requiredMinutes = setMinutes + 2 * bufferMinutes;
  const setFitsFestivalHours = closeMin - openMin >= requiredMinutes;
  const scheduleValid = startsOn >= new Date().toISOString().slice(0, 10) && dayCount >= 1 && dayCount <= 7 && closeMin > openMin && setMinutes >= 15 && setMinutes <= 240;

  async function searchRealArtists(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearchBusy(true);
    setError("");
    try {
      const res = await request<ArtistSearch>(`/api/artists/search?name=${encodeURIComponent(query.trim())}`);
      setCandidates(res.candidates);
      if (!res.candidates.length) {
        setError(`No real artists found for "${query.trim()}".`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Artist search failed.");
    } finally {
      setSearchBusy(false);
    }
  }

  async function addRealArtist(candidate: ArtistCandidate) {
    if (selectedArtists.some((a) => a.id === candidate.id)) return;
    setAddingId(candidate.id);
    setError("");
    try {
      const researched = await send<ResearchResult>("/api/artists/research", {
        artist_id: candidate.id,
        country: input.market.country || "RO",
      });
      const prof = researched.profile;
      setSelectedArtists((prev) => [
        ...prev,
        {
          id: prof.id,
          name: prof.name,
          country: prof.country ?? candidate.country,
          genres: prof.genres,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not research ${candidate.name}.`);
    } finally {
      setAddingId(null);
    }
  }

  function removeArtist(id: string) {
    setSelectedArtists((prev) => prev.filter((a) => a.id !== id));
  }

  async function runPareto() {
    if (selectedArtists.length === 0) {
      setError("Search and select at least one real artist before optimizing.");
      return;
    }
    if (!scheduleValid) {
      setError("Use 1 to 7 festival days starting today or later, a closing time after opening, and 15 to 240 minutes per set.");
      return;
    }
    if (!hasStageCapacity || !hasTicketInventory || !setFitsFestivalHours) {
      return;
    }
    setBusy(true);
    setError("");
    setResult(null);
    setAttendee(null);
    setPickedPerfId(null);
    try {
      const forecastPayload: ForecastInput = {
        ...input,
        market: {
          ...input.market,
          starts_on: startsOn,
          forecast_date: new Date().toISOString().slice(0, 10),
          ends_on: endsOn,
        },
        lineups: [
          { name: lineupName.trim() || "Festival lineup", artist_ids: selectedArtists.map((a) => a.id) },
          { name: lineupName.trim().toLowerCase() === "festival forecast reference" ? "Reference" : "Festival forecast reference", artist_ids: [] },
        ],
      };

      const plan = {
        day_count: dayCount,
        operating_hours: Array.from({ length: dayCount }, (_, i) => ({
          day: i + 1,
          start_minute: openMin,
          end_minute: closeMin,
        })),
        performances: selectedArtists.map((a) => ({
          id: a.id,
          artist_id: a.id,
          duration_minutes: setMinutes,
          setup_minutes: bufferMinutes,
          transition_minutes: bufferMinutes,
        })),
      };

      const res = await send<ParetoResponse>("/api/optimization/pareto", {
        simulation: { forecast: forecastPayload, lineup_index: 0, plan },
        user_goal: userGoal,
        priorities: { ...weights, financial_performance: 0 },
      });
      setResult({ data: res, venue });
      setSelectedProfile(Math.max(0, res.pareto.pareto_front.findIndex((item) => item.profile === res.pareto.recommended_profile)));
      setScheduleMode("optimized");
      setActiveDay(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Multi-objective optimization failed.");
    } finally {
      setBusy(false);
    }
  }

  async function runAttendeeSample(sol: ParetoSolution) {
    setAttendeeBusy(true);
    try {
      const artistWeights: Record<string, number> = {};
      sol.schedule.forEach((s) => {
        artistWeights[s.artist_id] = 1;
      });
      const genresByArtist = new Map<string, string[]>();
      selectedArtists.forEach((a) => genresByArtist.set(a.id, a.genres ?? []));
      sol.explanations.forEach((e) => {
        if (e.genres?.length) genresByArtist.set(e.artist_id, e.genres);
      });
      const res = await send<AttendeeResult>("/api/optimization/attendee-itinerary", {
        shows: sol.schedule.map((s) => ({
          performance_id: s.performance_id,
          artist_id: s.artist_id,
          artist_name: s.artist_name,
          stage_id: s.stage_id,
          day: s.day,
          start_minute: s.start_minute,
          end_minute: s.end_minute,
          genres: genresByArtist.get(s.artist_id) ?? [],
        })),
        artist_weights: artistWeights,
        min_break_minutes: 15,
        max_continuous_minutes: 180,
      });
      setAttendee(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Attendee itinerary solver failed.");
    } finally {
      setAttendeeBusy(false);
    }
  }

  const totalWeight = weights.audience_satisfaction + weights.audience_distribution + weights.artist_exposure + weights.genre_diversity;
  const liveScore = (obj: Objectives): number => {
    const entries: [number | null, number][] = [
      [obj.audience_satisfaction, weights.audience_satisfaction],
      [obj.audience_distribution, weights.audience_distribution],
      [obj.artist_exposure, weights.artist_exposure],
      [obj.genre_diversity, weights.genre_diversity],
    ];
    let num = 0;
    let den = 0;
    for (const [val, w] of entries) {
      if (val != null && w > 0) {
        num += val * w;
        den += w;
      }
    }
    return den > 0 ? num / den : 0;
  };
  const liveRecommendedProfile = (() => {
    if (!data?.pareto.pareto_front.length) return null;
    const feasible = data.pareto.pareto_front.filter((s) => s.validation.is_feasible);
    if (!feasible.length) return null;
    return feasible.reduce((best, cur) => (liveScore(cur.objectives) > liveScore(best.objectives) ? cur : best), feasible[0]).profile;
  })();

  const activeSol = (() => {
    if (!data?.pareto.pareto_front.length) return null;
    const picked = data.pareto.pareto_front[selectedProfile] ?? data.pareto.pareto_front[0];
    // Never leave the user on an infeasible baseline when a feasible recommended profile exists
    if (picked.profile === "baseline" && !picked.validation.is_feasible && data.pareto.recommended_profile) {
      const rec = data.pareto.pareto_front.find((item) => item.profile === data.pareto.recommended_profile);
      if (rec) return rec;
    }
    return picked;
  })();

  function updateSlot(
    perfId: string,
    patch: { day?: number; stage_id?: string; start_minute?: number; end_minute?: number },
  ) {
    if (!data || !activeSol) return;
    const targetProfile = activeSol.profile;
    setResult((prev) => {
      if (!prev) return prev;
      const stages = prev.data.stages ?? [];
      const updateSol = (sol: ParetoSolution): ParetoSolution => {
        if (sol.profile !== targetProfile) return sol;
        const schedule = sol.schedule.map((slot) => {
          if (slot.performance_id !== perfId) return slot;
          const duration = Math.max(15, slot.end_minute - slot.start_minute);
          const nextStart = patch.start_minute ?? slot.start_minute;
          let nextEnd = patch.end_minute ?? (patch.start_minute != null ? nextStart + duration : slot.end_minute);
          if (nextEnd <= nextStart) nextEnd = nextStart + 15;
          return {
            ...slot,
            day: patch.day ?? slot.day,
            stage_id: patch.stage_id ?? slot.stage_id,
            start_minute: nextStart,
            end_minute: nextEnd,
          };
        });
        const explanations = sol.explanations.map((ex) => {
          if (ex.performance_id !== perfId) return ex;
          const matched = schedule.find((s) => s.performance_id === perfId);
          if (!matched) return ex;
          const stageObj = stages.find((st) => st.id === matched.stage_id);
          const nextCap = stageObj?.modeled_capacity ?? ex.stage_capacity;
          const demand = ex.expected_demand ?? 0;
          const nextUtil = nextCap && nextCap > 0 && demand > 0 ? (demand / nextCap) * 100 : ex.expected_utilization_pct;
          return {
            ...ex,
            day: matched.day,
            stage_id: matched.stage_id,
            stage_name: stageObj?.name ?? ex.stage_name,
            stage_capacity: nextCap,
            expected_utilization_pct: nextUtil,
            start_minute: matched.start_minute,
            end_minute: matched.end_minute,
          };
        });
        return { ...sol, schedule, explanations };
      };
      return {
        ...prev,
        data: {
          ...prev.data,
          pareto: {
            ...prev.data.pareto,
            pareto_front: prev.data.pareto.pareto_front.map(updateSol),
          },
        },
      };
    });
  }
  const activeSchedule =
    scheduleMode === "baseline"
      ? (data?.pareto.baseline.schedule ?? [])
      : (activeSol?.schedule ?? []);

  const dayList: DayDate[] = data?.day_dates?.length
    ? data.day_dates
    : Array.from({ length: Math.max(1, dayCount) }, (_, i) => ({ day: i + 1, date: `Day ${i + 1}` }));

  const stageList: StageInfo[] = data?.stages?.length
    ? data.stages
    : Array.from(new Set(activeSchedule.map((s) => s.stage_id))).map((id) => ({ id, name: id, modeled_capacity: 0 }));

  const daySlots = activeSchedule.filter((s) => s.day === activeDay);
  const allDaySlots = [
    ...(activeSol?.schedule ?? []),
    ...(data?.pareto.baseline.schedule ?? []),
  ].filter((s) => s.day === activeDay);
  const firstMin = allDaySlots.length
    ? Math.floor(Math.min(...allDaySlots.map((s) => s.start_minute)) / 60) * 60
    : Math.floor(openMin / 60) * 60;
  const lastMin = allDaySlots.length
    ? Math.ceil(Math.max(...allDaySlots.map((s) => s.end_minute)) / 60) * 60
    : Math.ceil(closeMin / 60) * 60;
  const ticks = Array.from({ length: Math.max(1, (lastMin - firstMin) / 60) + 1 }, (_, i) => firstMin + i * 60);

  const displayedAnalysis = scheduleMode === "baseline" ? data?.pareto.baseline : activeSol;
  const pickedExplanation = displayedAnalysis?.explanations.find((e) => e.performance_id === pickedPerfId) ?? null;

  return (
    <div className="stack">
      {/* Unified Setup Panel */}
      <section className="panel stack">
        <div className="panel-head">
          <div>
            <h2>Build &amp; Optimize Real Lineup</h2>
            <small>Select real artists, choose your festival days and hours, then generate an optimized timetable with placement reasoning.</small>
          </div>
          <button
            className="primary"
            disabled={busy || addingId !== null || selectedArtists.length === 0 || !scheduleValid
              || !hasStageCapacity || !hasTicketInventory || !setFitsFestivalHours || totalWeight <= 0}
            onClick={() => void runPareto()}
          >
            {busy
              ? "Optimizing lineup…"
              : selectedArtists.length > 0
                ? `Optimize Lineup (${selectedArtists.length} artist${selectedArtists.length === 1 ? "" : "s"})`
                : "Select artists to optimize"}
          </button>
        </div>

        {!hasStageCapacity && <p className="notice">
          Set a stage capacity above zero in <a href="#sources">Data Sources → Venue configuration</a> to place a performance.
        </p>}
        {!hasTicketInventory && <p className="notice">
          Set the maximum ticket inventory in <a href="#ticket-forecast">Ticket Forecast</a> to estimate audience demand.
        </p>}
        {scheduleValid && !setFitsFestivalHours && <p className="notice">
          Each set needs {requiredMinutes} minutes including setup and changeover. Extend the operating hours or shorten the set.
        </p>}

        {/* Step 1: Real Artist Search */}
        <div className="chart-box stack">
          <h3>Artists</h3>
          <form className="toolbar" onSubmit={(e) => void searchRealArtists(e)}>
            <input
              style={{ flex: 1, minWidth: 220 }}
              aria-label="Search real artist name"
              placeholder="Search any real singer or band (e.g. BTS, Travis Scott, Dua Lipa)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" disabled={searchBusy || !query.trim()}>
              {searchBusy ? "Searching…" : "Search artists"}
            </button>
          </form>

          {candidates.length > 0 && (
            <ul className="metric-list">
              {candidates.slice(0, 6).map((c) => {
                const already = selectedArtists.some((a) => a.id === c.id);
                return (
                  <li key={c.id}>
                    <div>
                      <b>{c.name}</b>{" "}
                      <small className="muted">
                        {[c.country, c.kind, c.disambiguation].filter(Boolean).join(" · ")}
                      </small>
                    </div>
                    <button
                      type="button"
                      disabled={already || addingId === c.id}
                      onClick={() => void addRealArtist(c)}
                    >
                      {already ? "Selected" : addingId === c.id ? "Researching…" : "Add"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <div>
            <b>Selected lineup ({selectedArtists.length}):</b>{" "}
            {selectedArtists.length === 0 ? (
              <span className="muted">No artists selected yet. Search above and add the real artists performing at your festival.</span>
            ) : (
              <div className="pill-row" style={{ marginTop: 8 }}>
                {selectedArtists.map((a) => (
                  <span className="lineup-chip" key={a.id}>
                    <span>
                      {a.name}
                      {a.genres.length > 0 ? ` (${a.genres.slice(0, 2).join(", ")})` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeArtist(a.id)}
                      aria-label={`Remove ${a.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Step 2: Festival Days & Hours */}
        {(() => {
          const maxStageCap = Math.max(0, ...festival.stages.map((s) => s.capacity.value ?? 0));
          const totalStageCap = festival.stages.reduce((sum, s) => sum + (s.capacity.value ?? 0), 0);
          const inv = festival.ticket_inventory.value ?? 0;
          if (totalStageCap > 0 && inv > totalStageCap * 1.15) {
            return (
              <p className="notice" role="alert" style={{ borderColor: "#c23b26", color: "#9b2c1d" }}>
                <strong>Venue oversold:</strong> Maximum ticket inventory ({inv.toLocaleString()}) exceeds your combined stage capacity ({totalStageCap.toLocaleString()}). No schedule can pass capacity validation until you lower ticket inventory (e.g. to {maxStageCap.toLocaleString()}) or add/expand stages in <a href="#sources">Data Sources</a>.
              </p>
            );
          }
          if (maxStageCap > 0 && inv > 0 && inv < maxStageCap) {
            return (
              <p className="notice" role="status">
                <strong>Ticket inventory cap:</strong> Maximum ticket inventory is set to {inv.toLocaleString()}, which is smaller than your largest stage ({maxStageCap.toLocaleString()}). Modeled crowd demand cannot exceed {Math.round(inv * 0.85).toLocaleString()} total attendees. Update <strong>Festival ticket capacity</strong> in <a href="#sources">Data Sources</a> to model a larger festival.
              </p>
            );
          }
          return null;
        })()}
        <div className="chart-box stack">
          <div className="panel-head" style={{ marginBottom: 0 }}>
            <h3>Festival Dates &amp; Operating Hours</h3>
            <span className="pill">
              {dayCount >= 1 && dayCount <= 7 ? `${dayCount} day${dayCount === 1 ? "" : "s"}` : "Select 1–7 days"}
            </span>
          </div>
          <div className="fields">
            <label>Festival name<input value={lineupName} maxLength={120} onChange={(e) => setLineupName(e.target.value)} /></label>
            <label>
              Start date
              <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </label>
            <label>
              End date
              <input type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </label>
            <label>
              Daily opens
              <input type="time" value={openTime} onChange={(e) => setOpenTime(e.target.value)} />
            </label>
            <label>
              Daily closes
              <input type="time" value={closeTime} onChange={(e) => setCloseTime(e.target.value)} />
            </label>
            <label>
              Set length (min)
              <input
                type="number"
                min={15}
                max={240}
                value={setMinutes}
                onChange={(e) => setSetMinutes(Number(e.target.value))}
              />
            </label>
          </div>
          {!scheduleValid && (
            <small className="warn-text">
              Choose a festival range of 1 to 7 days, a closing time after opening time, and set length between 15 and 240 minutes.
            </small>
          )}
        </div>

        {/* Collapsible Priorities */}
        <details className="inset">
          <summary>Optimization priorities &amp; organizer goal</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <label>
              Organizer goal (optional, reviewed by critique check)
              <input
                placeholder="e.g. Put all the most popular artists on the main stage at night"
                value={userGoal}
                onChange={(e) => setUserGoal(e.target.value)}
              />
            </label>
            <div className="fields">
              {(Object.keys(weights) as (keyof typeof weights)[]).map((k) => {
                const share = totalWeight > 0 ? Math.round((weights[k] / totalWeight) * 100) : 25;
                return (
                  <label key={k}>
                    {profileLabel(k)} ({share}% share)
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={weights[k]}
                      onChange={(e) => {
                        const next = { ...weights, [k]: Number(e.target.value) };
                        setWeights(next);
                        if (data?.pareto.pareto_front.length) {
                          const feasible = data.pareto.pareto_front
                            .map((s, idx) => ({ s, idx }))
                            .filter(({ s }) => s.validation.is_feasible);
                          if (feasible.length) {
                            const scoreOf = (obj: Objectives) => {
                              const pairs: [number | null, number][] = [
                                [obj.audience_satisfaction, next.audience_satisfaction],
                                [obj.audience_distribution, next.audience_distribution],
                                [obj.artist_exposure, next.artist_exposure],
                                [obj.genre_diversity, next.genre_diversity],
                              ];
                              const den = pairs.reduce((acc, [v, w]) => acc + (v != null ? w : 0), 0);
                              const num = pairs.reduce((acc, [v, w]) => acc + (v != null ? v * w : 0), 0);
                              return den > 0 ? num / den : 0;
                            };
                            const best = feasible.reduce((a, b) => (scoreOf(b.s.objectives) > scoreOf(a.s.objectives) ? b : a), feasible[0]);
                            setSelectedProfile(best.idx);
                          }
                        }
                      }}
                    />
                  </label>
                );
              })}
            </div>
            {data && (
              <p className="muted" style={{ fontSize: 12 }}>
                Candidate scores and recommended schedule update live as you adjust weights. Click <strong>Optimize Lineup</strong> to re-solve from scratch with these priorities.
              </p>
            )}
          </div>
        </details>

        {error && <p role="alert" className="notice">{error}</p>}
      </section>

      {/* Results Area */}
      {data && activeSol && (
        <div className="stack">
          {/* Alternative Selector */}
          <section className="panel stack">
            <div className="panel-head" style={{ marginBottom: 4 }}>
              <h2>Schedule candidates</h2>
              <span className="muted" style={{ fontSize: 12 }}>
                {liveRecommendedProfile ? `Recommended for your weights · ${profileLabel(liveRecommendedProfile)}` : "No candidate passed validation"}
                {data.data_completeness != null ? ` · Evidence coverage ${pct(data.data_completeness)}` : ""}
              </span>
            </div>
            <div className="toolbar">
              {data.pareto.pareto_front.map((sol, idx) => (
                <button
                  key={sol.profile}
                  type="button"
                  className={idx === selectedProfile ? "primary" : undefined}
                  onClick={() => {
                    setSelectedProfile(idx);
                    setScheduleMode("optimized");
                    setPickedPerfId(null);
                    setAttendee(null);
                  }}
                >
                  {profileLabel(sol.profile)} · {pct(liveScore(sol.objectives))} · {sol.validation.is_feasible ? "Feasible" : "Over capacity (Infeasible)"}
                </button>
              ))}
            </div>
            {!activeSol.validation.is_feasible && (
              <p className="notice" role="alert" style={{ borderColor: "#c23b26", color: "#9b2c1d" }}>
                <strong>Infeasible schedule:</strong> This option exceeds stage capacity. Select a feasible optimized strategy above (e.g. Custom or Balanced Crowd) so every artist fits their assigned stage.
              </p>
            )}
          </section>

          {/* 4 Key Metrics */}
          <div className="stats">
            <article className="stat">
              <span>Modeled attendee utility</span>
              <strong>{pct(activeSol.objectives.audience_satisfaction)}</strong>
              <small>Baseline {pct(data.pareto.baseline.objectives.audience_satisfaction)}</small>
            </article>
            <article className="stat">
              <span>Capacity margin</span>
              <strong>{pct(activeSol.objectives.audience_distribution)}</strong>
              <small>Peak demand / capacity {pct(activeSol.objectives.diagnostics.peak_stage_utilization)}</small>
            </article>
            <article className="stat">
              <span>Genre diversity</span>
              <strong>{pct(activeSol.objectives.genre_diversity)}</strong>
              <small>Exposure {pct(activeSol.objectives.artist_exposure)}</small>
            </article>
            <article className="stat">
              <span>High-demand (+25%)</span>
              <strong>{activeSol.sensitivity.robustness}</strong>
              <small>Peak demand / capacity {pct(activeSol.sensitivity.scenarios.high_demand?.peak_stage_utilization)}</small>
            </article>
          </div>

          {/* Interactive Stage Schedule */}
          <section className="panel stack">
            <div className="panel-head" style={{ marginBottom: 4 }}>
              <h2>Festival Schedule Timetable</h2>
              <div className="toolbar">
                <select
                  aria-label="Schedule version"
                  value={scheduleMode}
                  onChange={(e) => {
                    setScheduleMode(e.target.value as "optimized" | "baseline");
                    setPickedPerfId(null);
                  }}
                >
                  <option value="optimized">Selected ({profileLabel(activeSol.profile)})</option>
                  <option value="baseline">Baseline (initial)</option>
                </select>
                <div className="toolbar" role="tablist" aria-label="Festival days">
                  {dayList.map((d) => (
                    <button
                      key={d.day}
                      type="button"
                      role="tab"
                      aria-selected={activeDay === d.day}
                      className={activeDay === d.day ? "primary" : undefined}
                      onClick={() => {
                        setActiveDay(d.day);
                        setPickedPerfId(null);
                      }}
                    >
                      Day {d.day} · {d.date}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="table-scroll">
              <div className="timetable">
                <div className="timeline-row">
                  <b>Stage</b>
                  <div className="ticks">
                    {ticks.map((t) => <span key={t}>{fmtMin(t)}</span>)}
                  </div>
                </div>
                {stageList.map((stage) => (
                  <div className="timeline-row" key={stage.id}>
                    <div>
                      <b>{stage.name}</b>
                      {stage.modeled_capacity > 0 && (
                        <small>{stage.modeled_capacity.toLocaleString()} cap</small>
                      )}
                    </div>
                    <div className="track">
                      {daySlots
                        .filter((s) => s.stage_id === stage.id)
                        .map((s) => {
                          const span = Math.max(1, lastMin - firstMin);
                          const left = ((s.start_minute - firstMin) / span) * 100;
                          const width = Math.max(4, ((s.end_minute - s.start_minute) / span) * 100);
                          return (
                            <button
                              type="button"
                              key={s.performance_id}
                              className={pickedPerfId === s.performance_id ? "set selected" : "set"}
                              style={{ left: `${left}%`, width: `${width}%` }}
                              title={`${s.artist_name} · ${fmtMin(s.start_minute)}–${fmtMin(s.end_minute)}`}
                              onClick={() => setPickedPerfId(s.performance_id)}
                            >
                              {s.artist_name} ({fmtMin(s.start_minute)})
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {daySlots.length === 0 && (
              <p className="muted">No artists are scheduled on Day {activeDay}. Switch to another festival day above.</p>
            )}

            {pickedExplanation && (
              <div className="inset stack">
                <div className="panel-head" style={{ marginBottom: 0 }}>
                  <b>
                    {pickedExplanation.artist_name} · {pickedExplanation.stage_name} · Day {pickedExplanation.day} ({fmtMin(pickedExplanation.start_minute)}–{fmtMin(pickedExplanation.end_minute)})
                  </b>
                  <span className="pill">{pickedExplanation.slot_role ?? "Scheduled slot"}</span>
                </div>
                <ul className="metric-list">
                  {(pickedExplanation.arguments ?? [pickedExplanation.explanation]).map((arg, idx) => (
                    <li key={idx}><span>{arg}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* AI & Provider Intelligence Used */}
          {data.research && data.research.length > 0 && (
            <section className="panel stack">
              <h2>AI &amp; Provider Intelligence Used</h2>
              <div className="fields">
                {data.research.map((entry, idx) => {
                  if ("error" in entry) {
                    return (
                      <div className="inset" key={entry.artist_id || idx}>
                        <b>{entry.artist_id}</b>
                        <p className="muted">Research unavailable ({entry.error}).</p>
                      </div>
                    );
                  }
                  const p = entry.profile;
                  const marketCountry = input.market.country.toUpperCase();
                  const spMonthly = p.metrics?.spotify_monthly_listeners?.value ?? p.metrics?.soundcharts_platform_listeners?.value;
                  const ytLocal = p.metrics?.[`soundcharts_youtube_local_${marketCountry}`]?.value;
                  const providers = entry.providers_used?.length
                    ? entry.providers_used.join(", ")
                    : p.sources.map((s) => s.platform).join(", ");
                  return (
                    <div className="inset stack" key={p.id}>
                      <div>
                        <b>{p.name}</b>{" "}
                        <span className="pill">{entry.cached ? "Cached" : "Fresh"}</span>
                      </div>
                      <p className="muted" style={{ fontSize: 12 }}>
                        Providers: {providers || "None"}
                      </p>
                      {spMonthly != null && (
                        <p style={{ fontSize: 13 }}>
                          Spotify monthly listeners: <strong>{Math.round(spMonthly).toLocaleString()}</strong>
                        </p>
                      )}
                      {ytLocal != null && (
                        <p style={{ fontSize: 13 }}>
                          {marketCountry} YouTube views: <strong>{Math.round(ytLocal).toLocaleString()}</strong>
                        </p>
                      )}
                      {p.appearances.length > 0 && (
                        <p style={{ fontSize: 12.5 }}>
                          <strong>Web-verified appearances:</strong>{" "}
                          {p.appearances.slice(0, 3).map((a) => `${a.name}${a.venue ? ` (${a.venue})` : ""} [${a.country}]`).join(" · ")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              {data.critique.ai_analysis && (
                <div className="inset">
                  <b>Local AI Strategy Review</b>
                  <p style={{ marginTop: 6, fontSize: 13 }}>{data.critique.ai_analysis}</p>
                </div>
              )}
            </section>
          )}

          {/* Charts */}
          <section className="panel stack">
            <h2>Performance &amp; Capacity Charts</h2>
            <div className="two">
              <ObjectivesChart baseline={data.pareto.baseline.objectives} optimized={activeSol.objectives} />
              <StageLoadChart explanations={activeSol.explanations} />
            </div>
            <SensitivityChart sensitivity={activeSol.sensitivity} />
          </section>

          <section className="panel stack">
            <div className="panel-head">
              <h2>Optimization analysis</h2>
              <button type="button" disabled={!activeSol.validation.is_feasible}
                onClick={() => downloadSchedule(data.lineup, activeSol)}>Download validated schedule</button>
            </div>
            <p>{activeSol.validation.is_feasible ? "Passed the modeled constraint checks" : "Candidate failed validation or has incomplete capacity data"} · {profileLabel(activeSol.solver)} · {activeSol.solver_runtime_ms.toFixed(1)} ms search</p>
            <ul className="metric-list">
              {activeSol.validation.hard_constraint_violations.map((issue, i) => <li key={i}>
                <b>{profileLabel(issue.code)}</b>
                <span>{issue.performance_ids.join(", ")} {Object.entries(issue.details).map(([name, value]) => `${profileLabel(name)} ${String(value)}`).join(" · ")}</span>
              </li>)}
              {activeSol.validation.warnings.map((issue) => <li key={issue.code}>{profileLabel(issue.code)}</li>)}
            </ul>
            <StageOccupancy analysis={activeSol} stages={stageList} day={activeDay} />
            <details>
              <summary>Inspect baseline capacity and simulation</summary>
              <StageOccupancy analysis={data.pareto.baseline} stages={stageList} day={activeDay} />
            </details>
          </section>

          <section className="panel stack">
            <h2>Artist research</h2>
            {data.research.map((record) => "profile" in record ? (
              <details key={record.profile.id}>
                <summary>{record.profile.name} · {record.cached ? "Cached profile" : "Research complete"} · {profileLabel(record.profile.profile_status.toLowerCase())}</summary>
                <p>Collected {record.collected_at ? new Date(record.collected_at).toLocaleString() : "at an unknown time"} · {record.profile.sources?.length ?? 0} sources</p>
                {Object.keys(record.provider_usage ?? {}).length > 0 && <p className="muted">
                  Last collection · {Object.entries(record.provider_usage ?? {}).map(([key, value]) => `${profileLabel(key)} ${String(value)}`).join(" · ")}
                </p>}
                {record.notices.map((notice) => <p className="muted" key={notice}>{notice}</p>)}
                {record.missing_fields?.length ? <p>Missing evidence · {record.missing_fields.map(profileLabel).join(", ")}</p> : null}
                {Object.entries(record.conflicts ?? {}).map(([key, observations]) => <p key={key}>Conflicting values · {key} ({observations.join(", ")})</p>)}
                <ul className="metric-list">{Object.entries(record.profile.metrics).filter(([, value]) => value.value != null).map(([key, value]) =>
                  <li key={key}><b>{profileLabel("metric" in value ? value.metric : key)}</b><span>
                    {value.value?.toLocaleString()} {value.unit} · {profileLabel(value.status.toLowerCase())} · {value.source.platform}
                    {"evidence_excerpt" in value && <small>{value.period} · {value.evidence_excerpt} · {value.confidence_explanation}</small>}
                  </span></li>)}</ul>
                {record.profile.catalog_claims?.length ? <ul className="metric-list">{record.profile.catalog_claims.map((claim, i) =>
                  <li key={i}><b>{profileLabel(claim.category)} · {claim.value}</b>
                    <span>{claim.source.platform} · {claim.published_on ?? "Publication date unavailable"}<small>{claim.evidence}</small></span>
                  </li>)}</ul> : null}
                <ul className="metric-list">{record.profile.sources?.map((source, i) => <li key={i}>
                  {source.url?.startsWith("https://") ? <a href={source.url} target="_blank" rel="noreferrer">{source.label ?? source.platform}</a> : <span>{source.label ?? source.platform}</span>}
                </li>)}</ul>
              </details>
            ) : <p key={record.artist_id}>{record.artist_id} · Research unavailable ({record.error})</p>)}
          </section>

          {/* Detailed Placement Argumentation */}
          <section className="panel stack">
            <div className="panel-head" style={{ marginBottom: 4 }}>
              <div>
                <h2>Why Each Artist Was Placed Here</h2>
                <small>Deterministic rationale based on stage capacity, demand proxies, concurrent overlap, and changeover buffers.</small>
              </div>
              <button type="button" disabled={attendeeBusy} onClick={() => void runAttendeeSample(activeSol)}>
                {attendeeBusy ? "Solving itinerary…" : "Test attendee itinerary"}
              </button>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Artist &amp; Role</th>
                    <th>Slot</th>
                    <th>Modeled Load</th>
                    <th>Placement Rationale</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSol.explanations.map((ex) => {
                    const dayDate = dayList.find((d) => d.day === ex.day)?.date;
                    const over = ex.expected_utilization_pct > 100;
                    const isPicked = pickedPerfId === ex.performance_id;
                    return (
                      <tr key={ex.performance_id} className={isPicked ? "row-active" : undefined}>
                        <td>
                          <b>{ex.artist_name}</b>
                          <small>{ex.slot_role ?? `Day ${ex.day}`}</small>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                              <select
                                aria-label={`Stage for ${ex.artist_name}`}
                                value={ex.stage_id}
                                onChange={(e) => updateSlot(ex.performance_id, { stage_id: e.target.value })}
                                style={{ padding: "2px 6px", fontSize: 12, minHeight: 28 }}
                              >
                                {stageList.map((st) => (
                                  <option key={st.id} value={st.id}>{st.name}</option>
                                ))}
                              </select>
                              <select
                                aria-label={`Day for ${ex.artist_name}`}
                                value={ex.day}
                                onChange={(e) => updateSlot(ex.performance_id, { day: Number(e.target.value) })}
                                style={{ padding: "2px 6px", fontSize: 12, minHeight: 28 }}
                              >
                                {dayList.map((d) => (
                                  <option key={d.day} value={d.day}>
                                    Day {d.day}{d.date && d.date !== `Day ${d.day}` ? ` (${d.date})` : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                              <input
                                type="time"
                                aria-label={`Start time for ${ex.artist_name}`}
                                value={fmtMin(ex.start_minute).slice(0, 5)}
                                onChange={(e) => {
                                  if (!e.target.value) return;
                                  updateSlot(ex.performance_id, { start_minute: toMinutes(e.target.value) });
                                }}
                                style={{ padding: "2px 6px", fontSize: 12, minHeight: 28, width: 96 }}
                              />
                              <span className="muted">-</span>
                              <input
                                type="time"
                                aria-label={`End time for ${ex.artist_name}`}
                                value={fmtMin(ex.end_minute).slice(0, 5)}
                                onChange={(e) => {
                                  if (!e.target.value) return;
                                  updateSlot(ex.performance_id, { end_minute: toMinutes(e.target.value) });
                                }}
                                style={{ padding: "2px 6px", fontSize: 12, minHeight: 28, width: 96 }}
                              />
                            </div>
                          </div>
                        </td>
                        <td style={{ minWidth: 150 }}>
                          <span className={over ? "warn-text" : "ok-text"}>
                            {Math.round(ex.expected_utilization_pct)}% of {ex.stage_capacity ? ex.stage_capacity.toLocaleString() : "stage"}
                          </span>
                          <meter min={0} max={Math.max(100, Math.ceil(ex.expected_utilization_pct))} value={ex.expected_utilization_pct} />
                        </td>
                        <td>
                          <ul className="bullet-list">
                            {(ex.arguments ?? [ex.explanation]).map((arg, i) => (
                              <li key={i}>{arg}</li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Attendee Itinerary Result */}
          {attendee && (
            <section className="panel stack">
              <h3>Personalized Attendee Itinerary</h3>
              <p className="muted">
                Separate from the organizer timetable (Cohen, Huang &amp; Beck 2017) · Utility: {attendee.total_utility} · Satisfaction ratio: {pct(attendee.satisfaction_ratio)}
              </p>
              <ul className="metric-list">
                {attendee.itinerary.map((item, i) => (
                  <li key={i}>
                    <b>Day {item.day} {fmtMin(item.start_minute)}–{fmtMin(item.end_minute)} · {item.artist_name}</b>
                    <span>Stage {item.stage_id} · Walk {item.walk_minutes_from_previous}m · Rest {item.rest_minutes_before}m</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Secondary Evidence (collapsible to keep the page uncluttered) */}
          <section className="panel stack">
            <details>
              <summary>Assumption critique ({data.critique.identified_problems.length} note{data.critique.identified_problems.length === 1 ? "" : "s"})</summary>
              <div className="stack" style={{ marginTop: 10 }}>
                <p className="muted">{data.critique.user_control_note}</p>
                <ul className="metric-list">
                  {data.critique.identified_problems.map((p, i) => <li key={i}>{p}</li>)}
                </ul>
                <p>{data.critique.recommended_objective_formulation}</p>
                <p className="muted">{data.critique.confidence_and_limitations}</p>
                {data.critique.required_additional_data.map((item) => <p key={item}>{item}</p>)}
              </div>
            </details>

            {data.overlap_explanations.length > 0 && (
              <details>
                <summary>Artist similarity evidence ({data.overlap_explanations.length} pair{data.overlap_explanations.length === 1 ? "" : "s"})</summary>
                {data.affinity.overlap_groups.some((group) => group.length > 1) && <ul className="metric-list">
                  {data.affinity.overlap_groups.filter((group) => group.length > 1).map((group) => (
                    <li key={group.join("|")}><b>Proxy audience cluster</b>
                      <span>{group.map((id) => data.affinity.artists.find((artist) => artist.id === id)?.name ?? id).join(", ")}</span></li>
                  ))}
                </ul>}
                <ul className="metric-list" style={{ marginTop: 10 }}>
                  {data.overlap_explanations.map((pair, i) => (
                    <li key={i}>
                      <div>
                        <b>{pair.artist_a_name} &amp; {pair.artist_b_name}</b>
                        <small>{pair.explanation} · Genre {pct(pair.genre_similarity)} · Co-appearance {pct(pair.co_appearance_similarity)} · Measured overlap {pct(pair.measured_listener_overlap)}</small>
                      </div>
                      <span className="pill">
                        {pair.proxy_similarity == null ? "Unavailable" : `Proxy ${pct(pair.proxy_similarity)} · Evidence confidence ${pct(pair.confidence)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
