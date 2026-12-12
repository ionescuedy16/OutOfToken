export type DataStatus = "VERIFIED" | "USER_PROVIDED" | "ESTIMATED" | "DEMO" | "UNAVAILABLE";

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
  status: DataStatus;
  uncertainty: { lower: number; upper: number; method: string } | null;
}

export interface ArtistEvidence extends DataObservation {
  metric: string;
  geographic_scope: string;
  period: string | null;
  evidence_excerpt: string | null;
  confidence_explanation: string;
}

export interface EventAppearance {
  name: string;
  event_date: string | null;
  venue: string | null;
  country: string;
  source: DataSource;
  status: DataStatus;
  evidence_excerpt: string | null;
}

export interface ArtistCandidate {
  id: string;
  name: string;
  country: string | null;
  kind: string | null;
  disambiguation: string | null;
  identifiers: Record<string, string>;
  source: DataSource;
  status: DataStatus;
}

export interface ArtistSearch {
  candidates: ArtistCandidate[];
  notices: string[];
}

export type ResearchMode = "hybrid" | "ai" | "local" | "quick";

export interface ResearchProviderStep {
  provider: string;
  status: string;
  detail: string;
}

export interface ResearchUsageSummary {
  model: string;
  cached: boolean;
  web_searches: number;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
}

export interface ResearchBudgetStatus {
  configured: boolean;
  model: string | null;
  requests: number;
  spent_usd: number;
  budget_usd: number;
  max_requests?: number;
  web_searches?: number;
  default_mode: ResearchMode;
}

export interface MarketAppearance {
  name: string;
  event_date: string | null;
  edition_year: number | null;
  performance_status: string | null;
  status: DataStatus;
  source: DataSource;
}

export interface ArtistMarketSummary {
  country: string;
  appearances: MarketAppearance[];
  relevance: { score: number | null; completeness: number; confidence?: number | null };
}

export interface ResearchResult {
  collected_at?: string | null;
  missing_fields?: string[];
  conflicts?: Record<string, string[]>;
  provider_usage?: Record<string, number | boolean>;
  providers_used?: string[];
  provider_errors?: Record<string, string>;
  providers?: ResearchProviderStep[];
  mode?: ResearchMode;
  usage?: ResearchUsageSummary | null;
  identity?: { status: string; evidence: string[] } | null;
  stale?: boolean;
  profile: ArtistProfile;
  cached: boolean;
  notices: string[];
}

export interface ProviderHealthItem {
  provider: string;
  configured: boolean;
  active: boolean;
  role: string;
  circuit_state: string;
  consecutive_failures: number;
  last_error: string | null;
  supported_metrics: string[];
  required_env: string[];
}

export interface ProviderStatusResponse {
  offline: boolean;
  priority_order: string[];
  providers: ProviderHealthItem[];
}

export interface MetricHistoryPoint {
  artist_id: string;
  provider: string;
  metric_name: string;
  raw_metric_name: string | null;
  metric_value: number;
  metric_unit: string;
  geographic_scope: string;
  geographic_identifier: string | null;
  collected_at: string;
  source_published_at: string | null;
  source_url: string | null;
  confidence: number | null;
  data_type: string;
}

export interface ArtistProfile {
  catalog_claims?: { category: string; value: string; source: DataSource; collected_at: string;
    published_on: string | null; status: DataStatus; evidence: string }[];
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
  profile_status: DataStatus;
  identifiers: Record<string, string>;
  tags: string[];
  subgenres: string[];
  similar_artists: string[];
  appearances: EventAppearance[];
  market?: ArtistMarketSummary | null;
  data_quality_warnings?: { code: string; message: string }[];
}

export interface HistoricalEvent {
  id: string;
  name: string;
  starts_at: string;
  artist_ids: string[];
  metrics: Record<string, DataObservation | ArtistEvidence>;
  location: string | null;
  country: string | null;
  lineup: string[];
  daily_attendance: Record<string, DataObservation | ArtistEvidence>;
  sources: DataSource[];
}

export interface StageConfiguration {
  id: string;
  name: string;
  capacity: DataObservation;
  map_x: DataObservation;
  map_y: DataObservation;
}

export interface FestivalConfiguration {
  id: string;
  name: string;
  configuration_status: DataStatus;
  assumptions: string[];
  stages: StageConfiguration[];
  tickets_sold: DataObservation;
  ticket_inventory: DataObservation;
}

export interface StageUpdate {
  name: string;
  capacity: number;
  map_x: number;
  map_y: number;
}
