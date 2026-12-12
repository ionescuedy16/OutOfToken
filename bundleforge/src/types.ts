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
  feasibilityScore: number;
  effort: EffortSize;
  status: BundleStatus;
  isPublic: boolean;
  upvotes: number;
  hasUpvoted?: boolean;
  sourceIdeaIds: string[];
  tags: string[];
  blueprint?: ImplementationBlueprint;
  updatedAt: string;
}

export interface WorkspaceCanvasGateConfig {
  canvasFile: string;
  enforceGate: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  tagline: string;
  domain: string;
  accentColor: string;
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
