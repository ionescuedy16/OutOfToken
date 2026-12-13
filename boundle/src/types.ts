export type IdeaStatus = 'bundled' | 'pending' | 'rejected';

export type EffortSize = 'S' | 'M' | 'L';

export type BundleStatus = 'Planned' | 'In Blueprint' | 'Ready to Build';

export type AIMode = 'live' | 'simulator';
export type FitVerdict = 'fits' | 'adapt' | 'outside' | 'unclear';

export interface CanvasGateReview {
  verdict: FitVerdict;
  summary: string;
  evidence: Array<{
    kind: 'requirement' | 'placement' | 'reuse';
    path: string;
    line: number;
    why: string;
    url: string;
  }>;
  questions: string[];
  revision: string;
}

export interface SavedCanvasGateReview {
  input: string;
  result: CanvasGateReview;
}

export interface RawIdea {
  id: string;
  text: string;
  author: string;
  department?: string;
  createdAt: string;
  status: IdeaStatus;
  bundleId?: string;
  feasibilityScore: number;
  aiReasoning: string;
  tags: string[];
}

export interface StackMappingItem {
  layer: string;
  technology: string;
  responsibility: string;
}

export interface ApiEndpointItem {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'WEBHOOK';
  path: string;
  description: string;
}

export interface RoadmapStep {
  step: number;
  title: string;
  details: string;
  complexity: EffortSize;
}

export interface ImplementationBlueprint {
  executiveSummary: string;
  businessImpact: string;
  stackMapping: StackMappingItem[];
  databaseSchema: string;
  apiEndpoints: ApiEndpointItem[];
  roadmap: RoadmapStep[];
  generatedForStack: string[];
  generatedAt: string;
}

export interface DeepResearchSource {
  id: string;
  title: string;
  url: string;
  provider: 'Web (WWW)' | 'Hacker News' | 'Wikipedia' | 'GitHub' | 'OpenAlex' | 'Crossref';
  kind: 'web' | 'community' | 'academic' | 'code';
  publishedAt?: string;
  venue?: string;
  excerpt: string;
}

export interface DeepResearchClaim {
  claim: string;
  confidence: 'high' | 'medium' | 'low';
  sourceUrls: string[];
}

export interface DeepResearchReport {
  bundleId: string;
  bundleTitle: string;
  generatedAt: string;
  engineUsed: string;
  queries: string[];
  executiveVerdict: string;
  architectureRecommendations: string[];
  competitiveLandscape: string[];
  risksAndTradeoffs: string[];
  evidenceClaims: DeepResearchClaim[];
  openQuestions: string[];
  sources: DeepResearchSource[];
  providerErrors: Array<{ provider: string; error: string }>;
}

export interface WorkspaceArtistRef {
  id: string;
  name: string;
  country: string;
  genres?: string[];
  addedAt: string;
}

export interface LineupIteration {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  startDate: string;
  days: number;
  country: string;
  artistIds: string[];
  userGoal: string;
  budgetLimit?: number | null;
  artistCosts?: Record<string, number>;
  availableDays?: Record<string, number[]>;
  pinnedSlots?: Record<string, { stage_id: string; day: number; start_minute: number }>;
  priorities: {
    audience_satisfaction: number;
    audience_distribution: number;
    artist_exposure: number;
    genre_diversity: number;
    operational_feasibility: number;
  };
  result?: Record<string, unknown> | null;
}

export interface WorkspaceFestivalLab {
  researchedArtists: WorkspaceArtistRef[];
  iterations: LineupIteration[];
  activeIterationId: string;
}

export interface FeatureBundle {
  id: string;
  title: string;
  summary: string;
  publicDescription: string;
  department?: string;
  feasibilityScore: number;
  effort: EffortSize;
  status: BundleStatus;
  isPublic: boolean;
  upvotes: number;
  hasUpvoted?: boolean;
  userVote?: -1 | 0 | 1;
  sourceIdeaIds: string[];
  tags: string[];
  blueprint?: ImplementationBlueprint;
  deepResearch?: DeepResearchReport;
  updatedAt: string;
}

export type PublishPolicy = 'auto_draft' | 'auto_public' | 'gate_enforced';

export type AdminRole =
  | { kind: 'admin' }
  | { kind: 'departmentAdmin'; department: string };

export type UserRole = 'admin' | 'departmentAdmin' | 'member';

export interface Account {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: UserRole;
  department?: string;
  createdAt: string;
  invitedBy?: string;
}

export interface Invitation {
  id: string;
  code: string;
  email?: string;
  invitedBy: string;
  invitedByName: string;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'accepted' | 'revoked';
  usedBy?: string;
  usedByEmail?: string;
  usedAt?: string;
}

export type DemoUser = Account;

export interface WorkspaceCanvasGateConfig {
  canvasFile: string;
  enforceGate: boolean;
  publishPolicy?: PublishPolicy;
}

export type PremiumFeatureKey = 'artist-research' | 'lineup-optimizer' | 'digital-twin';

export interface Workspace {
  id: string;
  name: string;
  tagline: string;
  domain: string;
  accentColor: string;
  departments?: string[];
  users?: DemoUser[];
  premiumFeatures?: PremiumFeatureKey[];
  techStack: string[];
  ideas: RawIdea[];
  bundles: FeatureBundle[];
  canvasGate?: WorkspaceCanvasGateConfig;
  canvasGateReviews?: Record<string, SavedCanvasGateReview>;
  festivalLab?: WorkspaceFestivalLab;
}

export interface AIEvaluationOutcome {
  action: 'merge_existing' | 'create_bundle' | 'pending' | 'rejected';
  idea: RawIdea;
  updatedBundle?: FeatureBundle;
  createdBundle?: FeatureBundle;
  matchedPendingIdeaIds?: string[];
  engineUsed: AIMode;
  provider?: string;
}
