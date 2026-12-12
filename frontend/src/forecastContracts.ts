import type { DataStatus } from "./contracts";

export interface ForecastArtist {
  id: string;
  name: string;
  context: string | null;
  status: DataStatus;
}

export interface FestivalMarket {
  country: string;
  location: string;
  forecast_date: string;
  starts_on: string;
  ends_on: string;
  population: number;
}

export interface ForecastSettings {
  interest_model: "independent" | "affinity_adjusted";
  baseline_interest: number;
  baseline_conversion: number;
  artist_conversion: number;
  missing_reach_strength: number;
  reach_model?: "adaptive" | "fixed" | "legacy";
  assumed_market_listener_share?: number;
  adaptive_strength?: number;
  reference_listeners?: number;
  overlap_strength: number;
  show_up_rate: number;
  scenario_spread: number;
  local_accessibility: number;
  regional_accessibility: number;
  travel_accessibility: number;
  samples: number;
  seed: number;
}

export interface ForecastLineup {
  name: string;
  artist_ids: string[];
}

export interface ForecastDefaults {
  market: FestivalMarket;
  settings: ForecastSettings;
  artists: ForecastArtist[];
  lineups: ForecastLineup[];
}

interface ForecastCase {
  baseline_future_demand: number;
  additional_lineup_demand: number;
  future_demand: number;
  total_ticket_demand: number;
  future_ticket_sales: number;
  estimated_total_ticket_sales: number;
  unmet_demand: number;
  estimated_attendees: number;
}

interface ForecastScenario {
  name: string;
  artist_ids: string[];
  low: ForecastCase;
  base: ForecastCase;
  high: ForecastCase;
  demographics: {
    age_counts: Record<string, number>;
    geographic_counts: Record<string, number>;
  };
  segments: {
    id: string;
    population: number;
    existing_ticket_owners: number;
    lineup_interest: number;
    ticket_purchase_probability: number;
    incremental_demand: number;
  }[];
  contributions: { artist_id: string; demand_lost_without_artist: number; sales_lost_without_artist: number }[];
  recommendations: {
    artist_id: string;
    demand_gain: number;
    sales_gain: number;
    mean_known_affinity: number | null;
    affinity_confidence: number;
  }[];
  demand_reduction_from_overlap: number;
  sensitivity: {
    seed: number;
    samples: number;
    sales_p10: number;
    sales_p50: number;
    sales_p90: number;
    attendance_p10: number;
    attendance_p50: number;
    attendance_p90: number;
  } | null;
}

export interface ForecastComparison {
  already_sold: number;
  maximum_inventory: number;
  scenarios: ForecastScenario[];
  affinity: {
    artists: ForecastArtist[];
    matrix: { score: number | null; confidence: number; data_completeness: number }[][];
    overlap_groups: string[][];
  };
  local_reach: { artist_id: string; estimated_local_listeners: number | null; explanation: string }[];
  comparisons: {
    reference: string;
    compared: string;
    added: string[];
    removed: string[];
    baseline_demand_delta: number;
    lineup_demand_delta: number;
    overlap_reduction_delta: number;
    total_sales_delta: number;
    unconstrained_demand_delta: number;
    unmet_demand_delta: number;
    attendance_delta: number;
    largest_segment_deltas: { segment_id: string; incremental_demand_delta: number }[];
  }[];
  diagnostics: {
    status: DataStatus;
    calibration: "uncalibrated";
    artists_with_local_reach_fraction: number;
    mean_pair_feature_completeness: number | null;
    days_until_start: number;
    historical_signal: { baseline_factor: number; event_ids: string[] };
    notes: string[];
  };
}
