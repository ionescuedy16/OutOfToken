export const CROWDOS_API_BASE = 'http://127.0.0.1:8000';

export type ResearchMode = 'local' | 'hybrid' | 'ai' | 'quick';

export interface ProviderHealthItem {
  provider: string;
  configured: boolean;
  active: boolean;
  role: string;
  circuit_state?: string;
  last_error?: string | null;
  required_env?: string[];
}

export interface ProviderStatusResponse {
  offline: boolean;
  priority_order: string[];
  providers: ProviderHealthItem[];
}

export interface ResearchUsageSummary {
  configured: boolean;
  model: string | null;
  requests: number;
  spent_usd: number;
  budget_usd: number;
  default_mode: ResearchMode;
}

export interface DataSource {
  platform: string;
  url: string | null;
  label: string | null;
}

export interface DataObservation {
  value: number | null;
  source: DataSource;
  timestamp: string;
  unit: string;
  status: string;
  uncertainty?: { lower: number; upper: number; method: string } | null;
}

export interface ArtistEvidence extends DataObservation {
  metric: string;
  geographic_scope: string;
  period: string | null;
  observed_on?: string | null;
  evidence_excerpt: string | null;
  confidence_explanation: string;
  provider_measurement?: {
    endpoint: string;
    field: string;
    reported_at: string;
    check: string;
  } | null;
  validation_status?: string | null;
}

export interface EventAppearance {
  name: string;
  event_date: string | null;
  venue: string | null;
  country: string;
  source: DataSource;
  status: string;
  evidence_excerpt: string | null;
  kind?: string | null;
  edition_year?: number | null;
  performance_status?: string | null;
}

export interface IntelligenceFact {
  category: string;
  attribute: string;
  value: string;
  number: number | null;
  unit: string | null;
  scope: string;
  platform: string | null;
  observed_on: string | null;
  source: DataSource;
  status: string;
  basis: string;
  evidence: string | null;
  conflict: boolean;
}

export interface ArtistMarketSummary {
  country: string;
  monthly_listeners: ArtistEvidence | null;
  audience_share: ArtistEvidence | null;
  cities: ArtistEvidence[];
  charts: ArtistEvidence[];
  trends: ArtistEvidence[];
  demographics: ArtistEvidence[];
  concert_metrics: ArtistEvidence[];
  partial_streaming: ArtistEvidence[];
  appearances: EventAppearance[];
  festival_editions?: Array<{
    name: string;
    year: number;
    location: string;
    observations: Array<{ metric: string; value: number; qualifier: string; source: DataSource }>;
  }>;
  demand_potential?: {
    score: number | null;
    status: string;
    coverage: number;
    confidence: number;
  } | null;
  relevance: {
    score: number | null;
    completeness: number;
    confidence?: number | null;
  };
}

export interface ArtistProfile {
  id: string;
  name: string;
  image?: { url: string; credit: string; rights: string } | null;
  genres: string[];
  metrics: Record<string, DataObservation | ArtistEvidence>;
  sources: DataSource[];
  country: string | null;
  target_country: string | null;
  kind: string | null;
  disambiguation: string | null;
  profile_status: string;
  identifiers: Record<string, string>;
  tags: string[];
  subgenres: string[];
  similar_artists: string[];
  appearances: EventAppearance[];
  intelligence?: {
    depth: string;
    aliases: string[];
    links: DataSource[];
    facts: IntelligenceFact[];
    relationships: Array<{
      name: string;
      kind: string;
      status: string;
      source: DataSource | null;
      evidence: string | null;
    }>;
    limitations: string[];
  } | null;
  market?: ArtistMarketSummary | null;
  data_quality_warnings?: Array<{ code: string; message: string }>;
}

export interface ResearchResult {
  profile: ArtistProfile;
  cached: boolean;
  notices: string[];
  mode?: ResearchMode;
  providers?: Array<{ provider: string; status: string; detail: string; duration_ms?: number }>;
  identity?: { status: string; evidence: string[]; conflicts?: string[] } | null;
  usage?: {
    model: string;
    cached: boolean;
    web_searches: number;
    input_tokens: number;
    output_tokens: number;
    estimated_cost_usd: number;
  } | null;
}

export interface ArtistCandidate {
  id: string;
  name: string;
  country: string | null;
  kind: string | null;
  disambiguation: string | null;
  identifiers: Record<string, string>;
  source: DataSource;
  status: string;
}

export interface SavedArtistItem {
  id: string;
  name: string;
  country: string | null;
  genres: string[];
  profile_status: string;
  updated_at?: string | null;
}

export interface FestivalStage {
  id: string;
  name: string;
  capacity: DataObservation;
  map_x: DataObservation;
  map_y: DataObservation;
}

export interface FestivalConfig {
  id: string;
  name: string;
  stages: FestivalStage[];
  tickets_sold: DataObservation;
  ticket_inventory: DataObservation;
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${CROWDOS_API_BASE}${path}`, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      detail =
        typeof body.detail === 'string'
          ? body.detail
          : body.detail?.message || JSON.stringify(body.detail);
    } catch {
      // ignore parse errors
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const fetchCrowdosHealth = () => apiJson<{ status: string; service: string }>('/api/health');
export const fetchProvidersStatus = () => apiJson<ProviderStatusResponse>('/api/providers/status');
export const fetchResearchUsage = () => apiJson<ResearchUsageSummary>('/api/research/usage');
export const fetchSavedArtists = () => apiJson<SavedArtistItem[]>('/api/artists/saved');

export const searchArtists = (name: string, country: string) =>
  apiJson<{ candidates: ArtistCandidate[]; notices: string[] }>(
    `/api/artists/search?name=${encodeURIComponent(name)}&country=${encodeURIComponent(country)}`
  );

export async function streamArtistResearch(
  artistId: string,
  country: string,
  mode: ResearchMode,
  refresh: boolean,
  onStage: (label: string) => void
): Promise<ResearchResult> {
  const resp = await fetch(
    `${CROWDOS_API_BASE}/api/artists/research/stream?refresh=${refresh ? 'true' : 'false'}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artist_id: artistId, country, mode }),
    }
  );
  if (!resp.ok || !resp.body) {
    return apiJson<ResearchResult>(`/api/artists/${refresh ? 'refresh' : 'research'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artist_id: artistId, country, mode }),
    });
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: ResearchResult | null = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const evt = JSON.parse(line) as {
        type: string;
        label?: string;
        data?: ResearchResult;
        detail?: unknown;
      };
      if (evt.type === 'stage' && evt.label) {
        onStage(evt.label);
      } else if (evt.type === 'result' && evt.data) {
        result = evt.data;
      } else if (evt.type === 'error') {
        throw new Error(typeof evt.detail === 'string' ? evt.detail : 'Research failed.');
      }
    }
  }
  if (!result) {
    throw new Error('Research stream ended without a profile.');
  }
  return result;
}

export const fetchFestivalConfig = () => apiJson<FestivalConfig>('/api/festival');

export const updateFestivalTickets = (tickets_sold: number, ticket_inventory: number) =>
  apiJson<FestivalConfig>('/api/festival/tickets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tickets_sold, ticket_inventory }),
  });

export const addFestivalStage = (name: string, capacity: number, map_x: number, map_y: number) =>
  apiJson<FestivalConfig>('/api/festival/stages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, capacity, map_x, map_y }),
  });

export const updateFestivalStage = (
  stageId: string,
  name: string,
  capacity: number,
  map_x: number,
  map_y: number
) =>
  apiJson<FestivalConfig>(`/api/festival/stages/${encodeURIComponent(stageId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, capacity: Math.max(0, Math.round(capacity)), map_x, map_y }),
  });

export const deleteFestivalStage = (stageId: string) =>
  apiJson<FestivalConfig>(`/api/festival/stages/${encodeURIComponent(stageId)}`, {
    method: 'DELETE',
  });

export interface RankedArtistMetric {
  id: string;
  name: string;
  spotify_monthly_listeners: number | null;
  spotify_popularity: number | null;
  ro_reach: number | null;
  genres: string[];
  importance_score: number;
  tier: 'Headliner' | 'Co-Headliner' | 'Mid-Tier' | 'Opener';
  source: string;
  cached: boolean;
}

export const rankLineupArtists = (
  artists: Array<{ id: string; name: string }>,
  country: string
) =>
  apiJson<{ country: string; artists: RankedArtistMetric[] }>('/api/optimization/rank-lineup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artists, country }),
  });

export const runParetoOptimization = (payload: unknown) =>
  apiJson<Record<string, unknown>>('/api/optimization/pareto', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
