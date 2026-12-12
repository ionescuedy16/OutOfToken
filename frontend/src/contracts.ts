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

export interface ResearchResult {
  profile: ArtistProfile;
  cached: boolean;
  notices: string[];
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

export interface AudienceSegment {
  id: string;
  label: string;
  demographics: Record<string, DataObservation>;
  artist_affinity: Record<string, DataObservation>;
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

export interface LineupScenario {
  id: string;
  festival_id: string;
  name: string;
  artist_ids: string[];
}

export interface TicketForecast {
  scenario_id: string;
  forecast_for: string;
  projected_tickets_sold: DataObservation;
}

export interface PerformanceSlot {
  id: string;
  stage_id: string;
  artist_id: string;
  starts_at: string;
  ends_at: string;
}

export interface SimulationFrame {
  scenario_id: string;
  timestamp: string;
  elapsed: DataObservation;
  stage_occupancy: Record<string, DataObservation>;
}
