export type VoteState = -1 | 0 | 1;

export type MobileUserRole = 'admin' | 'departmentAdmin' | 'member';

export interface MobileAccount {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: MobileUserRole;
  department?: string;
  createdAt: string;
  invitedBy?: string;
}

export type ActionType = 'merge_existing' | 'create_bundle' | 'pending' | 'rejected';
export type GateVerdict = ActionType | 'duplicate' | 'needs_input';

export interface MobileBundle {
  id: string;
  title: string;
  description: string;
  department: string;
  status: 'Ready to Build' | 'In Blueprint' | 'Planned';
  isPublic: boolean;
  sourceCount: number;
  score: number;
  userVote: VoteState;
  tags: string[];
  updatedAt: string;
}

export interface MobileWorkspace {
  id: string;
  name: string;
  domain: string;
  canvasFile: string;
  departments: string[];
  techStack: string[];
  pendingIdeas: Array<{ id: string; text: string }>;
  bundles: MobileBundle[];
  examples: string[];
}

export interface MonitorEvent {
  id: string;
  step: 'received' | 'evaluating' | 'fallback' | 'evaluated' | 'gate_running' | 'gate_done' | 'gate_failed' | 'replayed' | 'done';
  label: string;
  detail: string;
  at: number;
}

export interface MobileIdeaRun {
  id: string;
  workspaceId: string;
  workspaceName: string;
  canvasFile: string;
  idea: string;
  createdAt: number;
  active: boolean;
  currentLabel: string;
  provider?: string;
  action?: ActionType;
  reasoning?: string;
  targetBundleTitle?: string;
  gateVerdict?: GateVerdict;
  gateRule?: string;
  gateRunId?: string;
  policyHash?: string;
  replayMatched?: boolean;
  events: MonitorEvent[];
}
