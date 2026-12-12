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

export type ResearchMode = "quick" | "ai" | "hybrid" | "local";

export interface ProviderStatus {
  stage: string;
  provider: string;
  status: "ok" | "cached" | "skipped" | "partial" | "failed" | "budget_blocked" | "not_configured";
  detail: string;
  duration_ms: number;
}

export interface ResearchUsage {
  model: string;
  requests: number;
  web_searches: number;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  budget_usd: number;
  spent_usd: number;
  cached: boolean;
}

export interface IdentityAssessment {
  status: "confirmed" | "corroborated" | "uncertain";
  evidence: string[];
  conflicts: string[];
}

export interface ResearchResult {
  profile: ArtistProfile;
  cached: boolean;
  notices: string[];
  mode?: ResearchMode;
  depth?: "quick" | "standard" | "deep";
  requested_depth?: "quick" | "standard" | "deep" | null;
  executed_depth?: "quick" | "standard" | "deep" | null;
  diagnostics?: { retrieved_sources: number; extracted: Record<string, number>; accepted: Record<string, number>;
    rejected: Record<string, number>; outcome: string } | null;
  researched_at?: string | null;
  duration_ms?: number;
  providers?: ProviderStatus[];
  usage?: ResearchUsage | null;
  identity?: IdentityAssessment | null;
}

export interface ResearchUsageSummary {
  configured: boolean;
  model: string | null;
  requests: number;
  spent_usd: number;
  budget_usd: number;
  default_mode: ResearchMode;
  max_web_searches?: number;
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
  profile_status: DataStatus;
  identifiers: Record<string, string>;
  tags: string[];
  subgenres: string[];
  similar_artists: string[];
  appearances: EventAppearance[];
  research_signals?: { kind: string; claim: string; source: DataSource; status: DataStatus }[];
  intelligence?: ArtistIntelligence | null;
  market?: ArtistMarket | null;
  data_quality_warnings?: { code: string; message: string }[];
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
  relationships: { name: string; kind: string; status: DataStatus; source: DataSource | null; evidence: string | null;
    shared_listener_percent?: number | null; platform?: string | null; period?: string | null }[];
  completeness: Record<string, string>;
  stale_categories: string[];
  limitations: string[];
}

export interface ArtistMarket {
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
    factors: { kind: string; label: string; weight: number; score: number | null; status: DataStatus;
      confidence: number; explanation: string; sources: DataSource[] }[];
    comparable_artists: string[];
    limitations: string[];
    forecast_use: string;
    method: string;
  } | null;
  relevance: {
    score: number | null;
    status: DataStatus;
    completeness: number;
    confidence: number;
    method: string;
    signals: { kind: string; score: number; weight: number; explanation: string; sources: DataSource[] }[];
  };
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
