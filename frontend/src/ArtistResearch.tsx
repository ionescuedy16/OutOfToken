import { useEffect, useState } from "react";
import type { FestivalMarket, ForecastArtist, ForecastSettings } from "./forecastContracts";
import type { FormEvent } from "react";
import type { ArtistCandidate, ArtistEvidence, ArtistMarket, ArtistProfile, ArtistSearch, DataSource, EventAppearance, IdentityAssessment, ResearchMode, ResearchResult, ResearchUsageSummary } from "./contracts";

const MODES: [ResearchMode, string, string][] = [
  ["hybrid", "Hybrid", "Soundcharts and history first; OpenAI web search only for open gaps"],
  ["quick", "Quick", "Soundcharts and historical records only; no AI requests"],
  ["ai", "AI research", "Always run cited OpenAI web search for the local market"],
  ["local", "Local", "Optional Qwen3.5-4B pipeline in LM Studio"],
];
const STAGES = [
  ["identify", "Identifying artist"], ["provider", "Retrieving Soundcharts data"],
  ["history", "Checking historical records"], ["research", "Researching Romanian audience"],
  ["validate", "Validating evidence"], ["build", "Building artist profile"],
] as const;
// The backend bounds OpenAI at CROWDOS_OPENAI_TIMEOUT (120 s by default) plus provider calls.
const RESEARCH_TIMEOUT_MS = 210_000;
const VALIDATION_LABELS: Record<string, string> = {
  provider_consistent: "Provider value · CROWDOS consistency check passed",
  provider_conflict: "Provider value · contradicts the same snapshot · excluded from forecasts",
  provider_unpaired: "Provider value · no paired consistency check",
  page_verbatim: "Quote found verbatim on the downloaded page",
  cited_quote: "Cited by OpenAI web search · literal number in quote · page not re-downloaded",
  organizer_dataset: "Organizer or historical dataset",
  unavailable: "Unavailable",
};

class ResearchError extends Error {
  constructor(message: string, readonly candidates: ArtistCandidate[] = []) { super(message); }
}

async function streamResearch(body: object, refresh: boolean, onStage: (stage: string) => void): Promise<ResearchResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), RESEARCH_TIMEOUT_MS);
  try {
    const response = await fetch(`/api/artists/research/stream${refresh ? "?refresh=true" : ""}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => null);
      throw new ResearchError(typeof data?.detail === "string" ? data.detail : `Research failed (HTTP ${response.status}).`);
    }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line);
        if (event.type === "stage") onStage(event.stage);
        if (event.type === "result") return event.data as ResearchResult;
        if (event.type === "error") {
          const detail = event.detail;
          throw new ResearchError(typeof detail === "string" ? detail : detail?.message ?? "Research failed.",
            Array.isArray(detail?.candidates) ? detail.candidates : []);
        }
      }
      if (done) throw new ResearchError("The research stream ended without a result. Retry or use Quick mode.");
    }
  } catch (problem) {
    if (problem instanceof DOMException && problem.name === "AbortError") {
      throw new ResearchError(`Research timed out after ${RESEARCH_TIMEOUT_MS / 1000} s. Retry, or use Quick mode for structured data only.`);
    }
    throw problem;
  } finally {
    window.clearTimeout(timer);
  }
}

const action = "rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50";
const input = "mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(typeof data?.detail === "string" ? data.detail : `Request failed (HTTP ${response.status}).`);
  }
  return data as T;
}

function SourceLink({ source }: { source: DataSource }) {
  return source.url ? (
    <a className="underline" href={source.url} target="_blank" rel="noreferrer">
      {source.platform}
    </a>
  ) : source.platform;
}

function MeasurementCheck({ item }: { item: ArtistEvidence }) {
  const measurement = item.provider_measurement;
  if (!measurement) return null;
  const labels = {
    provider_reported: "Provider-reported · no paired validation",
    consistent: "Provider-reported · CROWDOS consistency check passed",
    incompatible: "Provider-reported · reporting compatibility unavailable",
    conflict: "Provider-reported · inconsistent snapshot",
  };
  return <p>{labels[measurement.check]} · <time>{measurement.reported_at}</time></p>;
}

function AppearanceList({ items }: { items: EventAppearance[] }) {
  if (!items.length) return <p className="muted">Unavailable in the sources checked.</p>;
  return <ul className="mt-2 list-disc pl-5 text-sm">{items.map((event, index) =>
    <li key={index}>
      {event.name} · {event.event_date ?? event.edition_year ?? "Date unavailable"}
      {event.venue && ` · ${event.venue}`} · {event.status}
      {event.performance_status && ` · ${event.performance_status === "disputed" ? "Performance disputed" : event.performance_status}`}
      <details>
        <summary>Source and evidence</summary>
        <blockquote>{event.evidence_excerpt}</blockquote>
        <SourceLink source={event.source} />
      </details>
    </li>
  )}</ul>;
}

type ImpactScenario = { name: string; additional_ticket_demand: number; additional_tickets_sold: number;
  additional_unique_attendees: number; total_tickets_sold: number; remaining_inventory: number; unmet_demand: number };
type ArtistImpact = { artist_id: string; already_in_lineup: boolean; reference_lineup: string[]; location: string;
  market_population: number; already_sold: number; maximum_inventory: number; remaining_inventory_before: number;
  potential_interested_audience: number; incremental_interested_audience: number; estimated_audience_overlap: number;
  overlap_share: number; estimated_conversion_rate: number | null; scenarios: ImpactScenario[]; reach_source: string;
  reach_explanation: string; prior_driven: boolean; scenario_spread_used: number; evidence_coverage: number | null;
  reach_model: "adaptive" | "fixed"; open_market: number;
  artist_reach: { reach_strength: number; base_reach_strength: number | null; evidence_level: string; forecast_coverage: number;
    estimated_local_listeners: number | null;
    adjustments: { factor: string; weight: number; contribution: number | null; reliability: number; logit_shift: number;
      status: string; explanation: string; sources: DataSource[] }[] } | null;
  reliability: string; status: string; assumptions: string[]; limitations: string[] };
export type ImpactContext = { market: FestivalMarket; settings: ForecastSettings; lineup: { name: string; artist_ids: string[] } };

function ImpactSection({ artistId, context, onCompare }: {
  artistId: string; context: ImpactContext; onCompare?: (artistIds: string[]) => void;
}) {
  const [population, setPopulation] = useState(context.market.population);
  const [conversion, setConversion] = useState(context.settings.artist_conversion);
  const [prior, setPrior] = useState(context.settings.missing_reach_strength);
  const [overlap, setOverlap] = useState(context.settings.overlap_strength);
  const [reachModel, setReachModel] = useState<"adaptive" | "fixed">(context.settings.reach_model ?? "adaptive");
  const [impact, setImpact] = useState<ArtistImpact | null>(null);
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(false);
  const count = (value: number) => Math.round(value).toLocaleString();
  const share = (value: number) => `${Math.round(value * 100)}%`;
  async function calculate() {
    setLoading(true); setProblem("");
    try {
      setImpact(await request<ArtistImpact>("/api/forecast/artist-impact", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ market: { ...context.market, population }, artist_id: artistId,
          lineup_artist_ids: context.lineup.artist_ids,
          settings: { ...context.settings, artist_conversion: conversion, missing_reach_strength: prior, overlap_strength: overlap,
            reach_model: reachModel } }),
      }));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Calculation failed.");
    } finally { setLoading(false); }
  }
  useEffect(() => { void calculate(); }, [artistId]); // eslint-disable-line react-hooks/exhaustive-deps
  const expected = impact?.scenarios.find(item => item.name === "expected");
  return <section className="panel stack mt-4" aria-label="Predictive Attendance and Ticket Demand">
    <h3>Predictive Attendance & Ticket Demand</h3>
    <p className="muted text-sm">Experimental, assumption-based scenarios from the forecast engine: {context.lineup.name} versus
      {" "}{context.lineup.name} + this artist. Not calibrated confidence intervals. Recalculating makes no OpenAI requests.</p>
    {problem && <p className="text-sm text-red-700" role="alert">{problem}</p>}
    {impact && expected && <>
      <div className="two">
        <div><h4>Estimated Additional Tickets</h4><p className="text-2xl font-semibold">{count(expected.additional_tickets_sold)}</p>
          <p className="muted text-sm">Range {count(impact.scenarios[0].additional_tickets_sold)} – {count(impact.scenarios[2].additional_tickets_sold)}</p></div>
        <div><h4>Estimated Additional Attendees</h4><p className="text-2xl font-semibold">{count(expected.additional_unique_attendees)}</p>
          <p className="muted text-sm">Additional unique people (show-up adjusted), not total daily admissions</p></div>
      </div>
      <p className="text-sm">Reliability · {impact.reliability.replaceAll("_", " ")} · reach {impact.reach_source}
        {impact.evidence_coverage !== null && ` · demand-potential evidence coverage ${share(impact.evidence_coverage)}`}
        {impact.prior_driven && " · conditional on the reach-strength prior (no measured national listeners)"}</p>
      <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
        <div><dt className="muted">Potential interested audience</dt><dd>{count(impact.potential_interested_audience)}</dd></div>
        <div><dt className="muted">Estimated audience overlap</dt><dd>{count(impact.estimated_audience_overlap)} ({share(impact.overlap_share)})</dd></div>
        <div><dt className="muted">Incremental interested audience</dt><dd>{count(impact.incremental_interested_audience)}</dd></div>
        <div><dt className="muted">Estimated conversion rate</dt><dd>{impact.estimated_conversion_rate === null ? "Unavailable" : share(impact.estimated_conversion_rate)}</dd></div>
        <div><dt className="muted">Additional ticket demand</dt><dd>{count(expected.additional_ticket_demand)}</dd></div>
        <div><dt className="muted">Additional tickets sold (inventory-limited)</dt><dd>{count(expected.additional_tickets_sold)}</dd></div>
      </dl>
      {impact.artist_reach && <div className="mt-2 text-sm">
        <p><strong>Base reach prior</strong> {share(impact.artist_reach.base_reach_strength ?? prior)} → <strong>
          {impact.artist_reach.evidence_level === "measured_local" ? "Measured local reach" : impact.reach_model === "adaptive" ? "Adaptive artist reach" : "Fixed reach"}</strong>{" "}
          {(impact.artist_reach.reach_strength * 100).toFixed(1)}% ({((impact.artist_reach.reach_strength - (impact.artist_reach.base_reach_strength ?? prior)) * 100).toFixed(1)} pts)
          · {impact.artist_reach.evidence_level.replaceAll("_", " ")} · forecast evidence coverage {share(impact.artist_reach.forecast_coverage)}</p>
        {impact.artist_reach.adjustments.length > 0 && <ul className="list-disc pl-5">{impact.artist_reach.adjustments.map(item =>
          <li key={item.factor}>{item.factor.replaceAll("_", " ")} · {item.contribution === null ? "unavailable · no adjustment" :
            `${item.logit_shift >= 0 ? "+" : ""}${item.logit_shift.toFixed(3)} logit (contribution ${item.contribution.toFixed(2)}, reliability ${share(item.reliability)}, weight ${share(item.weight)})`}
            · {item.status}<span className="muted"> · {item.explanation}</span></li>)}</ul>}
        <p className="muted">How the number is built · open market {count(impact.open_market)} (population minus existing ticket owners)
          → × artist reach {(impact.artist_reach.reach_strength * 100).toFixed(1)}% × segment genre preference = reachable interested audience {count(impact.potential_interested_audience)}
          → minus overlap with the lineup {count(impact.estimated_audience_overlap)} = incremental interested audience {count(impact.incremental_interested_audience)}
          → × conversion ≈ {impact.estimated_conversion_rate === null ? "n/a" : share(impact.estimated_conversion_rate)} = demand {count(expected.additional_ticket_demand)}
          → inventory limit ({count(impact.remaining_inventory_before)} left) = tickets {count(expected.additional_tickets_sold)}
          → × show-up = unique attendees {count(expected.additional_unique_attendees)}.</p>
      </div>}
      <table className="mt-2 text-sm"><thead><tr><th>Scenario</th><th>Demand</th><th>Tickets sold</th><th>Attendees</th><th>Inventory left</th></tr></thead>
        <tbody>{impact.scenarios.map(item => <tr key={item.name}><td>{item.name}</td><td>{count(item.additional_ticket_demand)}</td>
          <td>{count(item.additional_tickets_sold)}</td><td>{count(item.additional_unique_attendees)}</td><td>{count(item.remaining_inventory)}</td></tr>)}</tbody></table>
      <p className="muted text-sm">Context · {impact.location} · market population {count(impact.market_population)} · capacity {count(impact.maximum_inventory)} tickets ·
        {" "}{count(impact.already_sold)} sold · {count(impact.remaining_inventory_before)} left after the existing lineup · existing lineup {impact.reference_lineup.length} artists
        {impact.already_in_lineup && " · artist already in lineup: removed from the baseline to avoid double counting"}</p>
    </>}
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label>Market population<input className={input} type="number" min={1} value={population} onChange={event => setPopulation(Number(event.target.value))} /></label>
      <label>Artist conversion<input className={input} type="number" step="0.01" min={0} max={1} value={conversion} onChange={event => setConversion(Number(event.target.value))} /></label>
      <label>Reach prior<input className={input} type="number" step="0.01" min={0} max={1} value={prior} onChange={event => setPrior(Number(event.target.value))} /></label>
      <label>Reach model<select className={input} value={reachModel} onChange={event => setReachModel(event.target.value as "adaptive" | "fixed")}>
        <option value="adaptive">Adaptive artist reach</option><option value="fixed">Fixed reach prior</option></select></label>
      <label>Overlap strength<input className={input} type="number" step="0.05" min={0} max={1} value={overlap} onChange={event => setOverlap(Number(event.target.value))} /></label>
      <button type="button" className={action} disabled={loading} onClick={() => void calculate()}>{loading ? "Calculating…" : "Recalculate"}</button>
      {onCompare && <button type="button" className="underline" onClick={() => onCompare([...context.lineup.artist_ids.filter(id => id !== artistId), artistId])}>
        Compare in Ticket Forecast</button>}
    </div>
    {impact && <details><summary>Assumptions and limitations</summary>
      <ul className="list-disc pl-5 text-sm">{[...impact.assumptions, ...impact.limitations, impact.reach_explanation].map((item, index) => <li key={index}>{item}</li>)}</ul>
    </details>}
  </section>;
}

function DemandSection({ potential, signals }: {
  potential: NonNullable<ArtistMarket["demand_potential"]>; signals: NonNullable<ArtistProfile["research_signals"]>;
}) {
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  return <section className="panel stack mt-4" aria-label="Artist Demand Potential">
    <h3>Artist Demand Potential</h3>
    <p className="muted text-sm">Predictive signal for a future lineup. An artist who never played here can still
      draw strong demand through current popularity, streaming reach and audience fit. Past festival attendance is
      calibration context, not this artist's ticket demand.</p>
    <div className="two">
      <div><h4>Demand Potential Score</h4>
        <p>{potential.score === null ? "Unavailable · insufficient evidence" : `${potential.score}/100 · ${potential.status}`}</p></div>
      <div><h4>Evidence</h4>
        <p>{percent(potential.confidence)} confidence · {percent(potential.coverage)} coverage</p>
        {potential.score !== null && potential.coverage < 0.5 && <p className="text-sm text-amber-800">Low coverage: missing factors count as neutral, so treat the score as tentative.</p>}</div>
    </div>
    <ul className="list-disc pl-5 text-sm">{potential.factors.map(factor =>
      <li key={factor.kind}>
        <strong>{factor.label}</strong> · {factor.score === null ? "Unavailable" : percent(factor.score)} · {percent(factor.weight)} weight · {factor.status}
        {factor.score !== null && ` · ${percent(factor.confidence)} confidence`}
        <p className="muted">{factor.explanation}</p>
        {factor.sources.length > 0 && <p>{factor.sources.slice(0, 4).map((source, index) => <span key={index}>{index > 0 && " · "}<SourceLink source={source} /></span>)}</p>}
      </li>
    )}</ul>
    {potential.comparable_artists.length > 0 && <p className="text-sm">Comparable artists with Romanian festival listings · {potential.comparable_artists.join(", ")}</p>}
    {signals.length > 0 && <details><summary>Cited demand signals</summary>
      <ul className="list-disc pl-5 text-sm">{signals.map((signal, index) =>
        <li key={index}>{signal.kind.replaceAll("_", " ")} · {signal.claim} · {signal.status} · <SourceLink source={signal.source} /></li>)}</ul>
    </details>}
    <details><summary>Limitations and method</summary>
      <ul className="list-disc pl-5 text-sm">{potential.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>
      <p className="muted text-sm">{potential.method}</p>
      <p className="muted text-sm">{potential.forecast_use}</p>
    </details>
  </section>;
}

function Profile({ profile, impact, onCompare }: {
  profile: ArtistProfile; impact?: ImpactContext | null; onCompare?: (artistIds: string[]) => void;
}) {
  const market = profile.market;
  const records = Object.entries(profile.metrics).filter(([, item]) => item.value !== null);
  const [unavailableImage, setUnavailableImage] = useState<string | null>(null);
  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      {profile.image && profile.image.url !== unavailableImage && <figure className="artist-photo">
        <img src={profile.image.url} alt={profile.name} referrerPolicy="no-referrer" loading="lazy"
          onError={() => setUnavailableImage(profile.image?.url ?? null)} />
        <figcaption className="muted">{profile.image.credit} · {profile.image.rights}</figcaption>
      </figure>}
      <h3 className="text-lg font-semibold">{profile.name} · Provider record {profile.profile_status}</h3>
      <p className="text-sm text-slate-700">
        {profile.id} · Provider origin country {profile.country ?? "unavailable"} (not audience geography) · Target {profile.target_country}
      </p>
      {profile.genres.length > 0 && <p className="mt-2 text-sm">Genres · {profile.genres.join(", ")}</p>}
      {profile.subgenres.length > 0 && <p className="text-sm">Subgenres · {profile.subgenres.join(", ")}</p>}
      {profile.tags.length > 0 && <p className="text-sm">Platform tags · {profile.tags.join(", ")}</p>}
      {!!profile.data_quality_warnings?.length && <section className="notice mt-3" aria-label="Data quality warnings">
        <h4>Data quality warnings</h4>
        <ul className="list-disc pl-5">{profile.data_quality_warnings.map((warning, index) =>
          <li key={index}>{warning.message}</li>
        )}</ul>
      </section>}
      {impact && <ImpactSection key={profile.id} artistId={profile.id} context={impact} onCompare={onCompare} />}
      {market?.demand_potential && <DemandSection potential={market.demand_potential} signals={profile.research_signals ?? []} />}
      <details className="mt-4">
        <summary className="font-medium">Global audience and other markets</summary>
      {profile.similar_artists.length > 0 && (
        <p className="text-sm">Similar artists · {profile.similar_artists.join(", ")}</p>
      )}
      {profile.appearances.length > 0 && <AppearanceList items={profile.appearances} />}
      {!records.length && <p className="muted">Global audience metrics are unavailable.</p>}
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {records.filter(([, item]) => item.value !== null).map(([key, item]) => (
          <div className="rounded border border-slate-200 p-3 text-sm" key={key}>
            <dt className="font-medium">{("metric" in item ? item.metric : key).replaceAll("_", " ")}</dt>
            <dd>{item.value === null ? "Unavailable" : `${item.value.toLocaleString()} ${item.unit}`} · {item.status}</dd>
            {"geographic_scope" in item && item.value !== null && (
              <dd className="mt-1 text-slate-700">
                {item.geographic_scope}{item.period && ` · ${item.period}`}
                <MeasurementCheck item={item} />
                {item.validation_status && <p className="muted">Validation · {VALIDATION_LABELS[item.validation_status] ?? item.validation_status}</p>}
              </dd>
            )}
            {item.value !== null && (
              <dd className="mt-1 text-slate-700">
                <SourceLink source={item.source} /> · <time dateTime={item.timestamp}>{item.timestamp.slice(0, 10)}</time>
              </dd>
            )}
            {"evidence_excerpt" in item && item.evidence_excerpt && (
              <dd className="mt-1">
                <details>
                  <summary className="cursor-pointer">Evidence</summary>
                  <blockquote className="mt-1">{item.evidence_excerpt}</blockquote>
                  <p className="mt-1 text-slate-600">{item.confidence_explanation}</p>
                  {item.provider_measurement && <p className="muted break-all">{item.provider_measurement.endpoint} · {item.provider_measurement.field}</p>}
                </details>
              </dd>
            )}
          </div>
        ))}
      </dl>
      </details>
      {profile.sources.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 text-sm" aria-label="Profile sources">
          {profile.sources.map((source) => (
            <li key={`${source.platform}-${source.url}-${source.label}`}>
              {source.url ? (
                <a className="underline" href={source.url} target="_blank" rel="noreferrer">
                  {source.platform} · {source.label}
                </a>
              ) : source.label ?? source.platform}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StageProgress({ reached }: { reached: string[] }) {
  const current = reached.at(-1);
  return <ol className="mt-3 grid gap-1 text-sm sm:grid-cols-3" aria-label="Research progress">{STAGES.map(([key, label], index) => {
    const position = STAGES.findIndex(([stage]) => stage === current);
    // Stages the backend never announced but has moved past (for example no AI request in QUICK mode) were skipped.
    const state = key === current ? "In progress" : reached.includes(key) ? "Done" : index < position ? "Skipped" : "Pending";
    return <li key={key} className={state === "In progress" ? "font-medium" : "muted"}>{index + 1}. {label} · {state}</li>;
  })}</ol>;
}

function IdentityPanel({ identity, onConfirm, busy }: {
  identity: IdentityAssessment; onConfirm: () => void; busy: boolean;
}) {
  const label = { confirmed: "Confirmed by the organizer", corroborated: "Corroborated by evidence", uncertain: "Uncertain" }[identity.status];
  return <section className="panel mt-3 text-sm" aria-label="Artist identity">
    <h4>Identity · {label}</h4>
    {identity.evidence.length > 0 && <ul className="list-disc pl-5">{identity.evidence.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    {identity.conflicts.length > 0 && <ul className="list-disc pl-5 text-amber-800">{identity.conflicts.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    {identity.status !== "confirmed" && <p className="mt-2">
      {identity.status === "uncertain" && "Archive history and AI findings are linked only after confirmation. "}
      <button type="button" className="underline" disabled={busy} onClick={onConfirm}>Confirm this identity for the festival country</button>
    </p>}
  </section>;
}

function ResearchMeta({ result }: { result: ResearchResult }) {
  const usage = result.usage;
  const statusLabel = { ok: "OK", cached: "Cached", skipped: "Skipped", partial: "Partial", failed: "Failed",
    budget_blocked: "Budget limit", not_configured: "Not configured" } as const;
  return <section className="panel mt-3 text-sm" aria-label="Research details">
    <p>
      Mode {(result.mode ?? "quick").toUpperCase()} · {result.cached ? "Cached profile" : "Fresh research"}
      {result.researched_at && <> · Last researched <time dateTime={result.researched_at}>{new Date(result.researched_at).toLocaleString()}</time></>}
      {!!result.duration_ms && ` · ${(result.duration_ms / 1000).toFixed(1)} s`}
    </p>
    {usage && <p>
      OpenAI {usage.model} · {usage.cached ? "reused stored answer, no new cost" :
        `${usage.web_searches} web searches · ${usage.input_tokens.toLocaleString()} input / ${usage.output_tokens.toLocaleString()} output tokens · est. $${usage.estimated_cost_usd.toFixed(4)}`}
      {` · budget $${usage.spent_usd.toFixed(2)} of $${usage.budget_usd.toFixed(2)} used`}
    </p>}
    {!!result.providers?.length && <ul className="mt-1 list-disc pl-5" aria-label="Provider status">{result.providers.map((item, index) =>
      <li key={index}>{item.provider} · {statusLabel[item.status]}{item.detail && ` · ${item.detail}`}{item.duration_ms > 0 && ` · ${(item.duration_ms / 1000).toFixed(1)} s`}</li>
    )}</ul>}
  </section>;
}

export function ArtistResearch({ onForecastArtist, festivalCountry, impactContext, onCompareLineup }: {
  onForecastArtist: (artist: ForecastArtist) => void; festivalCountry: string;
  impactContext?: ImpactContext | null; onCompareLineup?: (artistIds: string[]) => void;
}) {
  const [results, setResults] = useState<ArtistSearch | null>(null);
  const [country, setCountry] = useState(festivalCountry);
  const [countryOverride, setCountryOverride] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [profile, setProfile] = useState<ResearchResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [mode, setMode] = useState<ResearchMode | null>(null);
  const [spotifyUrl, setSpotifyUrl] = useState("");
  const [stages, setStages] = useState<string[]>([]);
  const [usage, setUsage] = useState<ResearchUsageSummary | null>(null);
  const [lastName, setLastName] = useState("");
  const sourceUrls = sourceText.split(/\s+/).map((url) => url.trim()).filter(Boolean).slice(0, 5);
  const activeMode = mode ?? usage?.default_mode ?? "hybrid";

  async function loadUsage() {
    setUsage(await request<ResearchUsageSummary>("/api/research/usage").catch(() => null));
  }
  useEffect(() => { void loadUsage(); }, []);

  async function runResearch(body: Record<string, unknown>, refresh = false) {
    setBusy(refresh ? "Refreshing profile…" : "Researching artist…");
    setError("");
    setStages([]);
    if (!refresh) setProfile(null);
    try {
      setProfile(await streamResearch({ country, mode: activeMode, source_urls: sourceUrls, ...body }, refresh,
        stage => setStages(previous => previous.includes(stage) ? previous : [...previous, stage])));
    } catch (problem) {
      if (problem instanceof ResearchError && problem.candidates.length) {
        setResults({ candidates: problem.candidates, notices: ["Several artists match. Choose the correct identity."] });
      }
      setError(problem instanceof Error ? problem.message : "Research failed.");
    } finally {
      setBusy("");
      void loadUsage();
    }
  }

  async function confirmIdentity(result: ResearchResult) {
    setBusy("Saving identity confirmation…");
    try {
      await request("/api/artists/identity/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: lastName || result.profile.name, country, artist_id: result.profile.id }),
      });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Confirmation failed.");
      setBusy("");
      return;
    }
    setBusy("");
    await runResearch({ artist_id: result.profile.id }, true);
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const target = String(form.get("country")).toUpperCase();
    setCountry(target);
    const name = String(form.get("name")).trim();
    setLastName(name);
    setBusy("Searching for artists…");
    setResults(null);
    setShowAll(false);
    setProfile(null);
    setError("");
    try {
      setResults(await request<ArtistSearch>(`/api/artists/search?${new URLSearchParams({ name, country: target })}`));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Search failed.");
    } finally {
      setBusy("");
    }
  }

  function research(id: string, refresh = false) {
    return runResearch({ artist_id: id }, refresh);
  }

  function option(candidate: ArtistCandidate) {
    const context = [candidate.country, candidate.kind, candidate.disambiguation].filter(Boolean).join(" · ");
    return (
      <li className="artist-card" key={candidate.id}>
        <div className="artist-avatar" aria-hidden="true">{candidate.name.split(/\s+/).slice(0,2).map(word=>word[0]).join("").toUpperCase()}</div>
        <div>
          <p className="font-medium">{candidate.name} · {candidate.status}</p>
          <p className="text-sm text-slate-600">{[context, candidate.id].filter(Boolean).join(" · ")}</p>
        </div>
        <button type="button" className={action} disabled={!!busy} onClick={() => research(candidate.id)}>
          Research
        </button>
      </li>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="artist-title">
      <h2 className="text-xl font-semibold" id="artist-title">Artist intelligence</h2>
      <form className="mt-3" onSubmit={search}>
        <fieldset disabled={!!busy} className="flex flex-wrap items-end gap-3">
          <label className="flex-1 text-sm font-medium">
            Artist name
            <input name="name" className={input} placeholder="Try Neon Tide for the demo" required maxLength={120} />
          </label>
          <label className="w-28 text-sm font-medium">
            Festival country
            <input name="country" className={input} required pattern="[A-Za-z]{2}" maxLength={2}
              value={countryOverride ?? festivalCountry} onChange={event => setCountryOverride(event.target.value)} />
          </label>
          <button type="submit" className={action}>Search artists</button>
        </fieldset>
      </form>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Research mode
          <select className={input} value={activeMode} disabled={!!busy}
            onChange={event => setMode(event.target.value as ResearchMode)}>
            {MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <p className="muted flex-1 text-sm">{MODES.find(([value]) => value === activeMode)?.[2]}
          {usage && (usage.configured
            ? ` · OpenAI ${usage.model}: $${usage.spent_usd.toFixed(2)} of $${usage.budget_usd.toFixed(2)} budget used`
            : " · OpenAI is not configured")}</p>
      </div>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        void runResearch({ spotify_url: spotifyUrl.trim() });
      }}>
        <label className="flex-1 text-sm font-medium">
          Spotify artist URL (exact identity)
          <input className={input} value={spotifyUrl} disabled={!!busy} onChange={event => setSpotifyUrl(event.target.value)}
            placeholder="https://open.spotify.com/artist/…" pattern="(https://open\.spotify\.com/.*artist/[A-Za-z0-9]{22}.*|spotify:artist:[A-Za-z0-9]{22})" />
        </label>
        <button type="submit" className={action} disabled={!!busy || !spotifyUrl.trim()}>Research Spotify URL</button>
      </form>
      {activeMode === "local" && <label className="mt-3 block text-sm font-medium">
        Source article URLs (optional, up to 5, one per line)
        <textarea className={input} rows={2} value={sourceText} disabled={!!busy}
          onChange={(event) => setSourceText(event.target.value)}
          placeholder="https://ro.wikipedia.org/wiki/... · hosts must be approved in the site policy" />
      </label>}
      {busy && <p className="mt-2 text-sm" role="status">{busy}</p>}
      {busy && busy !== "Searching for artists…" && <StageProgress reached={stages} />}
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      {results?.notices.map((note) => <p key={note} className="mt-2 text-sm text-slate-600">{note}</p>)}
      {results && (results.candidates.length > 0 ? (
        <>
          <ul className="mt-3 grid gap-3 md:grid-cols-3">{results.candidates.slice(0, showAll ? undefined : 5).map(option)}</ul>
          {results.candidates.length > 5 && <button type="button" className="mt-2 underline" aria-expanded={showAll}
            onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer artists" : `Show ${results.candidates.length - 5} more matches`}</button>}
        </>
      ) : <p className="mt-2 text-sm">No matching artists found.</p>)}
      {profile && (
        <>
          <ResearchMeta result={profile} />
          {profile.identity && <IdentityPanel identity={profile.identity} busy={!!busy} onConfirm={() => void confirmIdentity(profile)} />}
          <Profile profile={profile.profile} onCompare={onCompareLineup && (ids => {
            onForecastArtist({ id: profile.profile.id, name: profile.profile.name,
              context: profile.profile.disambiguation ?? profile.profile.country, status: profile.profile.profile_status });
            onCompareLineup(ids);
          })} impact={impactContext && profile.profile.target_country === festivalCountry.toUpperCase() ? impactContext : null} />
          {profile.notices.map((note) => <p key={note} className="mt-2 text-sm text-slate-600">{note}</p>)}
          <div className="mt-3 flex items-center gap-3">
            <button type="button" className={action} disabled={!!busy} onClick={() => research(profile.profile.id, true)}>
              Refresh profile
            </button>
            {profile.profile.target_country === festivalCountry.toUpperCase() ? <a href="#ticket-forecast" className="text-sm font-medium underline" onClick={() => onForecastArtist({
              id: profile.profile.id,
              name: profile.profile.name,
              context: profile.profile.disambiguation ?? profile.profile.country,
              status: profile.profile.profile_status,
            })}>Add to forecast options</a> : <span className="muted text-sm">Research this artist for {festivalCountry} to add them to the forecast.</span>}
            {profile.cached && <span className="text-sm text-slate-600">Cached profile</span>}
          </div>
        </>
      )}
    </section>
  );
}

export function ImportHistory({ onImported }: { onImported?: () => void } = {}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("history");
    if (!(file instanceof File) || !file.size) return;
    if (file.size > 256 * 1024) {
      setStatus("The CSV must be 256 KiB or smaller.");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const result = await request<{ imported: number }>("/api/historical-events/import", {
        method: "POST", headers: { "Content-Type": "text/csv" }, body: file,
      });
      setStatus(`Imported ${result.imported} event${result.imported === 1 ? "" : "s"}.`);
      onImported?.();
    } catch (problem) {
      setStatus(problem instanceof Error ? problem.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="history-title">
      <h2 id="history-title" className="text-xl font-semibold">Historical festival data</h2>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">
          Organizer CSV
          <input className="ml-2" type="file" name="history" accept=".csv,text/csv" required disabled={busy} />
        </label>
        <button type="submit" className={action} disabled={busy}>{busy ? "Importing…" : "Import CSV"}</button>
      </form>
      {status && <p role="status" className="mt-2 text-sm">{status}</p>}
    </section>
  );
}
