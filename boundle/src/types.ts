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
  updatedAt: string;
}

export type PublishPolicy = 'auto_draft' | 'auto_public' | 'gate_enforced';

export type AdminRole =
  | { kind: 'super_admin' }
  | { kind: 'dept_admin'; department: string };

export type UserRole = 'super_admin' | 'dept_admin' | 'member';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: UserRole;
  department?: string;
}

export interface WorkspaceCanvasGateConfig {
  canvasFile: string;
  enforceGate: boolean;
  publishPolicy?: PublishPolicy;
}

export interface Workspace {
  id: string;
  name: string;
  tagline: string;
  domain: string;
  accentColor: string;
  departments?: string[];
  users?: DemoUser[];
  techStack: string[];
  ideas: RawIdea[];
  bundles: FeatureBundle[];
  canvasGate?: WorkspaceCanvasGateConfig;
  canvasGateReviews?: Record<string, SavedCanvasGateReview>;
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
