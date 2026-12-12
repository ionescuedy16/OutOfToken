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
  observed_on?: string | null;
  evidence_excerpt: string | null;
  confidence_explanation: string;
  provider_measurement?: {
    endpoint: string;
    field: string;
    reported_at: string;
    check: "provider_reported" | "consistent" | "incompatible" | "conflict";
  } | null;
  validation_status?: string | null;
}

export interface EventAppearance {
  name: string;
  event_date: string | null;
  venue: string | null;
  country: string;
  source: DataSource;
  status: DataStatus;
  evidence_excerpt: string | null;
  kind?: string | null;
  edition_year?: number | null;
  performance_status?: string | null;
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
  status: DataStatus;
  basis: "measured" | "documented" | "proxy" | "assumption";
  evidence: string | null;
  usage: string[];
  retrieved_at: string | null;
  conflict: boolean;
}

export interface ArtistIntelligence {
  depth: "quick" | "standard" | "deep";
  aliases: string[];
  links: DataSource[];
  facts: IntelligenceFact[];
  relationships: {
    name: string;
    kind: string;
    status: DataStatus;
    source: DataSource | null;
    evidence: string | null;
    shared_listener_percent?: number | null;
    platform?: string | null;
    period?: string | null;
  }[];
  completeness: Record<string, string>;
  stale_categories: string[];
  limitations: string[];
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
  festival_editions: {
    name: string;
    year: number;
    location: string;
    observations: { metric: string; value: number; qualifier: string; as_of: string | null; source: DataSource; notes: string | null }[];
  }[];
  co_appearances: string[];
  related_artists: string[];
  demand_potential?: {
    score: number | null;
    status: DataStatus;
    coverage: number;
    confidence: number;
    factors: {
      kind: string;
      label: string;
      weight: number;
      score: number | null;
      status: DataStatus;
      confidence: number;
      explanation: string;
      sources: DataSource[];
    }[];
    comparable_artists: string[];
    limitations: string[];
    forecast_use: string;
    method: string;
  } | null;
  relevance: {
    score: number | null;
    status?: DataStatus;
    completeness: number;
    confidence?: number | null;
    method?: string;
    signals?: { kind: string; score: number; weight: number; explanation: string; sources: DataSource[] }[];
  };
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
  research_signals?: { kind: string; claim: string; source: DataSource; status: DataStatus }[];
  intelligence?: ArtistIntelligence | null;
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
