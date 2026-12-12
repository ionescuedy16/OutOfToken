import { useEffect, useState, type FormEvent } from 'react';
import {
  Search,
  Loader2,
  RefreshCw,
  ExternalLink,
  PlusCircle,
  AlertTriangle,
  Globe,
  CheckCircle2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { WorkspaceArtistRef } from '../types';
import { formatShortModelName } from '../services/aiEngine';
import {
  fetchProvidersStatus,
  fetchResearchUsage,
  fetchSavedArtists,
  searchArtists,
  streamArtistResearch,
  type ArtistCandidate,
  type ArtistEvidence,
  type DataObservation,
  type ProviderStatusResponse,
  type ResearchMode,
  type ResearchResult,
  type ResearchUsageSummary,
  type SavedArtistItem,
} from '../services/crowdosApi';

interface ArtistResearchTabProps {
  workspaceName: string;
  workspaceArtists: WorkspaceArtistRef[];
  activeIterationName: string;
  optimizerArtistIds: string[];
  activeLocalModel: string;
  availableLocalModels: string[];
  loadedLocalModels: string[];
  onChangeLocalModel: (model: string) => Promise<void>;
  onSaveWorkspaceArtist: (artist: WorkspaceArtistRef) => void;
  onRemoveWorkspaceArtist: (artistId: string) => void;
  onAddToOptimizer: (artist: WorkspaceArtistRef) => void;
}

function fmtNum(val: number | null | undefined, unit?: string): string {
  if (val == null) return 'Unavailable';
  if (unit === 'percent' || unit === '%') return `${val.toFixed(1)}%`;
  if (unit === 'rank') return `#${Math.round(val)}`;
  if (unit === 'index_0_100') return `${Math.round(val)} / 100`;
  return `${Math.round(val).toLocaleString()}${unit && unit !== 'index' ? ` ${unit}` : ''}`;
}

export function ArtistResearchTab({
  workspaceName,
  workspaceArtists,
  activeIterationName,
  optimizerArtistIds,
  activeLocalModel,
  availableLocalModels,
  loadedLocalModels,
  onChangeLocalModel,
  onSaveWorkspaceArtist,
  onRemoveWorkspaceArtist,
  onAddToOptimizer,
}: ArtistResearchTabProps) {
  const [providers, setProviders] = useState<ProviderStatusResponse | null>(null);
  const [usage, setUsage] = useState<ResearchUsageSummary | null>(null);
  const [globalCachedArtists, setGlobalCachedArtists] = useState<SavedArtistItem[]>([]);
  const [backendOffline, setBackendOffline] = useState(false);

  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('RO');
  const [mode, setMode] = useState<ResearchMode>(() => {
    try {
      const saved = localStorage.getItem('boundle_research_mode_v1');
      if (saved === 'local' || saved === 'hybrid' || saved === 'ai' || saved === 'quick') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'local';
  });
  const handleModeChange = (next: ResearchMode) => {
    setMode(next);
    try {
      localStorage.setItem('boundle_research_mode_v1', next);
    } catch {
      // ignore
    }
  };
  const [candidates, setCandidates] = useState<ArtistCandidate[] | null>(null);
  const [showAllMatches, setShowAllMatches] = useState(false);
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const loadMeta = () => {
    fetchProvidersStatus()
      .then((res) => {
        setProviders(res);
        setBackendOffline(false);
      })
      .catch(() => setBackendOffline(true));
    fetchResearchUsage()
      .then((u) => {
        setUsage(u);
      })
      .catch(() => {});
    fetchSavedArtists()
      .then(setGlobalCachedArtists)
      .catch(() => {});
  };

  useEffect(() => {
    loadMeta();
  }, []);

  useEffect(() => {
    if (!backendOffline) return;
    const timer = window.setInterval(() => {
      loadMeta();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [backendOffline]);

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setBusy('Searching Soundcharts, MusicBrainz & RO Archive…');
    setError('');
    setCandidates(null);
    setShowAllMatches(false);
    try {
      const res = await searchArtists(trimmed, country);
      setCandidates(res.candidates);
      if (res.candidates.length === 0 && res.notices.length > 0) {
        setError(res.notices.join(' '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setBusy('');
    }
  };

  const handleResearch = async (artistId: string, refresh = false) => {
    setBusy(
      refresh
        ? `Refreshing artist dossier (${mode})…`
        : `Running ${mode} researcher (Qwen 3.5 + Soundcharts + RO Archive)…`
    );
    setError('');
    try {
      const res = await streamArtistResearch(artistId, country, mode, refresh, (label) => {
        setBusy(`${label} (${mode})…`);
      });
      setResult(res);
      onSaveWorkspaceArtist({
        id: res.profile.id,
        name: res.profile.name,
        country,
        genres: res.profile.genres,
        addedAt: new Date().toISOString(),
      });
      loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research failed.');
    } finally {
      setBusy('');
    }
  };

  const profile = result?.profile ?? null;
  const allReadings: Array<{ key: string; metric: string; item: DataObservation | ArtistEvidence }> =
    profile
      ? Object.entries(profile.metrics)
          .filter(([, item]) => item.value !== null && item.status !== 'UNAVAILABLE')
          .map(([key, item]) => ({
            key,
            metric: 'metric' in item && item.metric ? item.metric : key,
            item,
          }))
      : [];

  const spMonthly = allReadings.find(
    (r) => r.key === 'soundcharts_platform_listeners' || r.metric === 'platform_listeners'
  );
  const roCovered = allReadings.find(
    (r) => r.metric === 'covered_city_listener_reach' || r.key.includes('covered_RO')
  );
  const isLikelyClone =
    !!profile &&
    spMonthly?.item.value != null &&
    spMonthly.item.value <= 100 &&
    !roCovered;

  const unlinkedGlobal = globalCachedArtists.filter(
    (g) => !workspaceArtists.some((w) => w.id === g.id)
  );

  return (
    <div className="space-y-5">
      {/* Header & Provider Status */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAEAE4] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-[#141414]">
              Artist Lookup &amp; Intelligence Dossier
            </h2>
            <span className="rounded-md border border-[#DFDED7] bg-[#F6F5EF] px-2 py-0.5 text-[11px] font-semibold text-[#4A4A46]">
              Workspace: {workspaceName}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#62625E]">
            Researched artists are saved exclusively to <strong>{workspaceName}</strong> and linked to{' '}
            <strong>{activeIterationName}</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {backendOffline ? (
            <button
              type="button"
              onClick={loadMeta}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
            >
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              Starting Research Backend (port 8000)…
            </button>
          ) : (
            providers?.providers.map((p) => (
              <span
                key={p.provider}
                className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium ${
                  p.active
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-[#E7E6E0] bg-[#F6F5EF] text-[#7A7973]'
                }`}
              >
                {p.provider}: {p.active ? 'active' : 'off'}
              </span>
            ))
          )}
        </div>
      </div>

      {/* Search Form */}
      <form
        onSubmit={handleSearch}
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-4"
      >
        <label className="min-w-[220px] flex-1 text-xs font-medium text-[#4A4A46]">
          Artist or Band Name
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8A8983]" />
            <input
              type="text"
              required
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Travis Scott, INNA, Subcarpați, Don Toliver…"
              className="w-full rounded-xl border border-[#DFDED7] bg-white py-2 pl-9 pr-3 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:outline-none"
            />
          </div>
        </label>

        <label className="w-24 text-xs font-medium text-[#4A4A46]">
          Country
          <input
            type="text"
            required
            maxLength={2}
            value={country}
            onChange={(e) => setCountry(e.target.value.toUpperCase())}
            className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-center font-mono text-sm uppercase text-[#141414] focus:border-[#141414] focus:outline-none"
          />
        </label>

        <label className="w-48 text-xs font-medium text-[#4A4A46]">
          Research Mode
          <select
            value={mode}
            onChange={(e) => handleModeChange(e.target.value as ResearchMode)}
            className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-sm text-[#141414] focus:border-[#141414] focus:outline-none"
          >
            <option value="local">Local ({formatShortModelName(activeLocalModel)} + DDGS)</option>
            <option value="hybrid">Hybrid (OpenAI + Providers)</option>
            <option value="quick">Quick (Providers only)</option>
          </select>
        </label>

        {mode === 'local' && (
          <label className="w-56 text-xs font-medium text-[#4A4A46]">
            Model Local (LM Studio)
            <select
              value={activeLocalModel}
              onChange={(e) => {
                void onChangeLocalModel(e.target.value).then(() => {
                  void loadMeta();
                });
              }}
              className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-white px-3 py-2 font-mono text-xs text-[#141414] focus:border-[#141414] focus:outline-none"
            >
              {availableLocalModels.map((m) => (
                <option key={m} value={m}>
                  {loadedLocalModels.includes(m) ? `● ${m}` : m}
                </option>
              ))}
            </select>
          </label>
        )}

        <button
          type="submit"
          disabled={!!busy}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Search
        </button>

        {usage?.configured && (
          <div className="w-full text-[11.5px] text-[#62625E]">
            OpenAI fallback model: <strong>{usage.model}</strong> · Spend: ${usage.spent_usd.toFixed(4)} / $
            {usage.budget_usd.toFixed(2)}
          </div>
        )}
      </form>

      {/* Workspace-Scoped Saved Artists */}
      <div className="space-y-2 rounded-xl border border-[#E7E6E0] bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#141414]">
            Artists in {workspaceName} ({workspaceArtists.length})
          </span>
          {unlinkedGlobal.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-[#62625E] hover:text-[#141414]">
                Import from cached library ({unlinkedGlobal.length})
              </summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {unlinkedGlobal.slice(0, 12).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    disabled={!!busy}
                    onClick={() => handleResearch(g.id, false)}
                    className="rounded-lg border border-[#DFDED7] bg-[#FAFAF7] px-2 py-0.5 text-[11px] font-medium text-[#141414] hover:border-[#141414]"
                  >
                    + {g.name}
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>

        {workspaceArtists.length === 0 ? (
          <p className="text-xs text-[#7A7973]">
            No artists researched in <strong>{workspaceName}</strong> yet. Search above to add one.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {workspaceArtists.map((a) => (
              <div
                key={a.id}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  profile?.id === a.id
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#141414]'
                }`}
              >
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => handleResearch(a.id, false)}
                  className="text-left"
                >
                  {a.name}
                </button>
                <button
                  type="button"
                  title={`Remove ${a.name} from ${workspaceName}`}
                  onClick={() => onRemoveWorkspaceArtist(a.id)}
                  className="ml-0.5 rounded p-0.5 opacity-70 hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Status / Error Banner */}
      {busy && (
        <div className="flex items-center gap-2 rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] px-4 py-2.5 text-xs font-medium text-[#141414]">
          <Loader2 className="h-4 w-4 animate-spin" />
          {busy}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Search Candidates */}
      {candidates && candidates.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#62625E]">
              Matches ({candidates.length})
            </h3>
            {candidates.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAllMatches((v) => !v)}
                className="text-xs font-medium text-[#141414] underline"
              >
                {showAllMatches ? 'Show fewer' : `Show all ${candidates.length}`}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {(showAllMatches ? candidates : candidates.slice(0, 4)).map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E6E0] bg-white p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-[#141414]">{c.name}</span>
                    <span className="rounded bg-[#F4F3EE] px-1.5 py-0.5 text-[10.5px] font-medium text-[#52524E]">
                      {c.source.platform}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[#62625E]">
                    {[c.country, c.kind, c.disambiguation].filter(Boolean).join(' · ') || c.id}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => handleResearch(c.id, false)}
                  className="shrink-0 rounded-lg bg-[#141414] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
                >
                  Research
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full Artist Dossier */}
      {profile && result && (
        <div className="space-y-4 rounded-2xl border border-[#E7E6E0] bg-white p-5">
          {/* Profile Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EAEAE4] pb-4">
            <div className="flex items-start gap-4">
              {profile.image?.url && (
                <img
                  src={profile.image.url}
                  alt={profile.name}
                  className="h-20 w-20 rounded-xl border border-[#E7E6E0] object-cover"
                />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xl font-bold tracking-tight text-[#141414]">{profile.name}</h3>
                  <span className="rounded-md border border-[#DFDED7] bg-[#F6F5EF] px-2 py-0.5 text-[11px] font-semibold text-[#141414]">
                    {profile.profile_status}
                  </span>
                  {result.identity && (
                    <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                      Identity: {result.identity.status}
                    </span>
                  )}
                  {isLikelyClone && (
                    <span className="rounded-md border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                      Profil clonă / cont secundar
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono text-[11.5px] text-[#7A7973]">
                  {profile.id} · Origin: {profile.country || 'Unknown'} · Target: {country} · Mode:{' '}
                  {result.mode || mode}
                </p>
                {profile.genres.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {profile.genres.map((g) => (
                      <span
                        key={g}
                        className="rounded-md border border-[#E7E6E0] bg-[#FAFAF7] px-2 py-0.5 text-[11px] text-[#4A4A46]"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => handleResearch(profile.id, true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFDED7] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] transition hover:border-[#141414]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              <button
                type="button"
                onClick={() =>
                  onAddToOptimizer({
                    id: profile.id,
                    name: profile.name,
                    country,
                    genres: profile.genres,
                    addedAt: new Date().toISOString(),
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  optimizerArtistIds.includes(profile.id)
                    ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'bg-[#141414] text-white hover:bg-[#2A2A2A]'
                }`}
              >
                {optimizerArtistIds.includes(profile.id) ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    In {activeIterationName}
                  </>
                ) : (
                  <>
                    <PlusCircle className="h-3.5 w-3.5" />
                    Add to {activeIterationName}
                  </>
                )}
              </button>
            </div>
          </div>

          {isLikelyClone && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Acesta pare a fi un profil clonă / cont duplicat (doar{' '}
              {Math.round(spMonthly?.item.value ?? 0)} ascultători pe Spotify). Selectează alt
              candidat din lista de căutare pentru artistul real.
            </div>
          )}

          {/* Highlights KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
                Spotify Monthly Listeners
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-[#141414]">
                {fmtNum(spMonthly?.item.value, 'listeners')}
              </div>
            </div>
            <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
                {country} Covered City Reach
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-[#141414]">
                {roCovered?.item.value != null
                  ? fmtNum(roCovered.item.value, 'listeners')
                  : isLikelyClone
                    ? 'Profil clonă'
                    : 'Unavailable'}
              </div>
            </div>
            <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
                {country} Market Relevance
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-[#141414]">
                {profile.market?.relevance?.score != null
                  ? `${profile.market.relevance.score.toFixed(1)} / 100`
                  : isLikelyClone
                    ? 'Profil clonă'
                    : 'Unavailable'}
              </div>
            </div>
            <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
                Demand Potential
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-[#141414]">
                {profile.market?.demand_potential?.score != null
                  ? `${profile.market.demand_potential.score.toFixed(1)} / 100`
                  : isLikelyClone
                    ? 'Profil clonă'
                    : 'Unavailable'}
              </div>
            </div>
          </div>

          {/* Provider Execution Trace */}
          {result.providers && result.providers.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {result.providers.map((step, i) => (
                <span
                  key={i}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                    step.status === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-[#E7E6E0] bg-[#F6F5EF] text-[#52524E]'
                  }`}
                >
                  <strong>{step.provider}:</strong> {step.status} · {step.detail}
                </span>
              ))}
            </div>
          )}

          {/* Warnings */}
          {profile.data_quality_warnings && profile.data_quality_warnings.length > 0 && (
            <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {profile.data_quality_warnings.map((w) => (
                <p key={w.code}>
                  <strong>{w.code}:</strong> {w.message}
                </p>
              ))}
            </div>
          )}

          {/* Dossier Grid */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-4">
              <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                <Globe className="h-3.5 w-3.5" />
                Verified &amp; Cited Metrics ({allReadings.length})
              </h4>
              {allReadings.length === 0 ? (
                <p className="text-xs text-[#7A7973]">No measured metrics available yet.</p>
              ) : (
                <ul className="divide-y divide-[#EAEAE4]">
                  {allReadings.slice(0, 12).map(({ key, metric, item }) => {
                    const ev = 'evidence_excerpt' in item ? (item as ArtistEvidence) : null;
                    return (
                      <li key={key} className="py-2 text-xs">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-medium text-[#141414]">
                            {metric.replaceAll('_', ' ')}
                          </span>
                          <span className="font-semibold tabular-nums text-[#141414]">
                            {fmtNum(item.value, item.unit)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#7A7973]">
                          <span>{item.status}</span>
                          {ev?.geographic_scope && <span>· {ev.geographic_scope}</span>}
                          <span>·</span>
                          {item.source.url ? (
                            <a
                              href={item.source.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-[#141414] underline"
                            >
                              {item.source.platform}
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          ) : (
                            <span>{item.source.platform}</span>
                          )}
                        </div>
                        {ev?.evidence_excerpt && (
                          <blockquote className="mt-1 border-l-2 border-[#DFDED7] pl-2 text-[11px] italic text-[#52524E]">
                            &ldquo;{ev.evidence_excerpt}&rdquo;
                          </blockquote>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="space-y-3">
              <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-4">
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {country} Festival Archive &amp; Appearances
                </h4>
                {(profile.market?.appearances?.length ?? 0) === 0 &&
                profile.appearances.length === 0 ? (
                  <p className="text-xs text-[#7A7973]">No documented appearances linked yet.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {[...(profile.market?.appearances ?? []), ...profile.appearances]
                      .slice(0, 8)
                      .map((ap, idx) => (
                        <li key={idx} className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#141414]">
                            {ap.name} {ap.edition_year || ap.event_date || ''}
                          </span>
                          {ap.source.url ? (
                            <a
                              href={ap.source.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-[#62625E] underline"
                            >
                              {ap.source.platform}
                            </a>
                          ) : (
                            <span className="text-[11px] text-[#7A7973]">{ap.source.platform}</span>
                          )}
                        </li>
                      ))}
                  </ul>
                )}
              </div>

              {profile.intelligence && profile.intelligence.facts.length > 0 && (
                <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-4">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                    Structured Intelligence Facts ({profile.intelligence.facts.length})
                  </h4>
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
                    {profile.intelligence.facts.slice(0, 10).map((f, idx) => (
                      <li key={idx} className="rounded-lg border border-[#EAEAE4] bg-white px-2.5 py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-medium text-[#141414]">
                            {f.attribute.replaceAll('_', ' ')}
                          </span>
                          <span className="font-mono text-[11px] text-[#4A4A46]">{f.value}</span>
                        </div>
                        <div className="text-[10.5px] text-[#7A7973]">
                          {f.category} · {f.basis} · {f.source.platform}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {profile.similar_artists.length > 0 && (
                <div className="rounded-xl border border-[#E7E6E0] bg-[#FAFAF7] p-4">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                    Similar &amp; Related Artists
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.similar_artists.slice(0, 16).map((name) => (
                      <span
                        key={name}
                        className="rounded-md border border-[#E7E6E0] bg-white px-2 py-0.5 text-[11px] text-[#4A4A46]"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
