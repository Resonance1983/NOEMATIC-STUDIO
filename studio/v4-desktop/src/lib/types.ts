export type AppearanceMode = 'frost' | 'obsidian' | 'system';
export type RatingVerdict = 'praise' | 'smooth' | 'minor_fix' | 'rework' | 'fail';
export type PrivacyMode = 'standard' | 'private' | 'silent';
export type TeamMode = 'auto' | 'locked';
export type NavKey = 'projects' | 'models' | 'preferences' | 'usage' | 'settings' | 'onboarding';
export type RoleKey = 'manager' | 'architect' | 'frontend' | 'executor' | 'tester' | 'auditor';

export interface HandoffItem {
  id: string;
  version: number;
  fromHost: string | null;
  goal: string;
  architecture: string;
  done: string;
  openItems: string;
  nextStep: string;
  createdAt: string;
}

export interface RoleBreakdown {
  model: string;
  count: number;
  host: string | null;
  labels: string[];
}

export interface RecordedRoleSummary {
  role: RoleKey;
  count: number;
  multi: boolean;
  heterogeneous: boolean;
  displayName: string;
  breakdown: RoleBreakdown[];
}

export interface ProjectRolesSummary {
  recordedRoles: RecordedRoleSummary[];
  unrecordedRoles: RoleKey[];
}

export interface ContractRoleMeta {
  mode?: string;
  model?: string;
  cli?: string;
  effort?: string;
  hostModel?: string;
  note?: string;
}

export interface ProjectView {
  id: string;
  name: string;
  rootPath: string;
  privacyMode: PrivacyMode;
  collectPerf: boolean;
  collectPref: boolean;
  savedPerf: boolean;
  savedPref: boolean;
  teamMode: TeamMode;
  lockedRoles: Record<string, string>;
  contractRoles?: Record<string, ContractRoleMeta>;
  stage: string;
  lane: string;
  gitChanged: boolean;
  handoffs: HandoffItem[];
  roles: ProjectRolesSummary;
}

export interface DimensionItem {
  id: string;
  name: string;
  sources: string[];
  builtin: boolean;
  archived: boolean;
}

export interface AuthSourceItem {
  id: string;
  name: string;
  focus: string;
  status: string;
  updatedAt: string;
  modelCount?: number;
}

export interface BucketSummary {
  score: number | null;
  confidence: number;
  samples: number;
  nEff?: number;
  healthyCount?: number;
  mappedSources?: string[];
  skippedSources?: Array<{ source: string; reason: string }>;
}

export interface ScoreResult {
  total: number | null;
  buckets: {
    authority: BucketSummary;
    recent: BucketSummary;
    history: BucketSummary;
  };
  preliminary: boolean;
  normalized: {
    authority: number;
    recent: number;
    history: number;
  };
  missingBuckets: string[];
  totalSamples: number;
  nEff: number;
}

export interface EvidenceTurn {
  role: string;
  kind: 'user' | 'assistant';
  body: string;
}

export interface RatingEntry {
  id: string;
  eventId: string;
  dimId: string;
  score: number;
  effort: 'High' | 'Medium' | 'Low' | 'unknown';
  splitWeight: number;
  confidence: number;
  origin: 'live' | 'import' | 'manual';
  recentEligible: boolean;
  observedAt: string;
  projectId: string | null;
  reason: string | null;
  verdict?: RatingVerdict | null;
  effectiveScore?: number;
  brief?: string | null;
  narrative?: string | null;
  sourceTag?: string | null;
  extractorModel?: string | null;
  relatedPref?: string | null;
  turns?: EvidenceTurn[] | null;
}

export interface ModelEfficiency {
  avgTokensPerSession: number | null;
  avgTokensPerTurn: number | null;
  passRate: number | null;
  aaCostLabel: string | null;
  valueScore: number | null;
  tier: 'high' | 'balanced' | 'heavy' | null;
}

export interface ModelView {
  id: string;
  name: string;
  host: string;
  authScores: Record<string, { score: number; verified: boolean; rawMetric: string | number | null; unit: string | null }>;
  overall: ScoreResult;
  byDim: Record<string, ScoreResult>;
  ratings: RatingEntry[];
  usageStats?: {
    count: number;
    totalTokens: number;
    totalTurns?: number;
    avgTokensPerSession?: number | null;
    avgTokensPerTurn?: number | null;
  };
  efficiency?: ModelEfficiency;
}

export interface PendingPreference {
  id: string;
  category: string;
  text: string;
  rationale: string | null;
  narrative?: string | null;
  extractorModel?: string | null;
  turns?: EvidenceTurn[] | null;
  sourceProject: string | null;
  privacyClass: 'standard' | 'project_only';
  createdAt: string;
}

export interface PreferenceRevision {
  revision: number;
  text: string;
  reason: string | null;
  createdAt: string;
}

export interface HistoryPreference {
  id: string;
  status: 'active' | 'paused' | 'ignored';
  privacyClass: 'standard' | 'project_only';
  category: string;
  text: string;
  rationale: string | null;
  narrative?: string | null;
  extractorModel?: string | null;
  turns?: EvidenceTurn[] | null;
  sourceProject: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  revisions: PreferenceRevision[];
}

export interface QuotaView {
  host: string;
  connected: boolean;
  billingKind: 'subscription' | 'payg' | 'unknown';
  groupLabel: string | null;
  left5h: number | null;
  reset5h: string | null;
  leftWeek: number | null;
  resetWeek: string | null;
  stale: boolean;
  errorCode: string | null;
  fetchedAt: string | null;
}

export interface UsageEntry {
  id: string;
  host: string;
  source: string;
  projectId: string | null;
  label: string;
  tokens: number;
  observedAt: string;
  batchId: string | null;
}

export interface GuardConfig {
  safety: {
    enabled: boolean;
    blockHighRiskGit: boolean;
    requirePlanOnBigChange: boolean;
    greenMaxFiles: number;
    onProtected: string;
    globalReadonly: string;
  };
  efficiency: {
    enabled: boolean;
    contextPreset: string;
    softK: number;
    hardK: number;
    imageGuard: boolean;
    imageThresholdK: number;
    imageAutoCleanup: boolean;
  };
  quality: {
    enabled: boolean;
    noSelfAudit: boolean;
    requireTestEvidence: boolean;
  };
}

export interface GuardCapabilityRow {
  host: string;
  hostVersion: string | null;
  guardId: string;
  level: 'H' | 'C' | 'S' | 'U';
  coverage: string | null;
  verifiedAt: string | null;
  reason: string | null;
}

export interface ApiEndpointMeta {
  name: string;
  provider: string;
  endpoint: string;
  model: string;
  enabled: boolean;
  status: 'online' | 'down' | string;
  hasKey: boolean;
  maskedKey: string | null;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  lastLatencyMs: number | null;
}

export interface ApiTestResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  message: string;
  matchedModel: string | null;
  availableModels?: string[];
}

export interface LocalSnippetsPreviewResult {
  host: string;
  filesScanned: number;
  conversationsSampled?: number;
  snippetCount: number;
  redactedCount: number;
  items: Array<{
    text: string;
    redactions: string[];
    turns?: EvidenceTurn[];
    sourceKind?: 'chat' | 'task';
    model?: string | null;
    effort?: string;
  }>;
}

export interface HostDetection {
  host: 'antigravity' | 'codex' | 'claude';
  label: string;
  entry: string;
  installed: boolean;
  connected: boolean;
  conflict: boolean;
  status: 'connected' | 'detected' | 'conflict' | 'not_installed';
  configPath: string;
  skillPath: string;
  configExists: boolean;
  skillExists: boolean;
  cliFound: boolean;
  usageHintDir: string | null;
}

export interface WorkspaceSettings {
  appearance: AppearanceMode;
  paused: boolean;
  onboardingDismissed: boolean;
  weights: { authority: number; recent: number; history: number };
  effortWeights: { High: number; Medium: number; Low: number; unknown: number };
  apis: {
    primary: ApiEndpointMeta;
    privateBackup: ApiEndpointMeta;
  };
  apiBudget: { currency: string; limit: number };
}

export interface ArbiterStatus {
  queued: number;
  delivering: number;
  failed: number;
  revoked: number;
  expired: number;
  totalBytes: number;
  maxItems: number;
  maxBytes: number;
  keyVersion: number;
  dpapiProtected: boolean;
  policyRev: number;
  endpointRev: number;
}

export interface ImportBatchItem {
  id: string;
  layer: number;
  host: string | null;
  scope: Record<string, unknown>;
  itemCount: number;
  status: 'active' | 'reverted' | string;
  createdAt: string;
  revertedAt: string | null;
}

export interface ConnectDiffItem {
  path: string;
  action: string;
  section?: string;
  changed?: boolean;
}

export interface ConnectPreviewResult {
  state: 'previewed' | 'conflict' | 'probed' | string;
  previewId?: string;
  code?: string;
  diff?: ConnectDiffItem[];
  hashes?: { config: string | null; skill: string | null };
}

export interface UsagePreviewResult {
  host: string;
  scannedFiles: number;
  skippedFiles: number;
  itemCount: number;
  historyCount?: number;
  taskCount?: number;
  skippedDuplicates: number;
  totalTokens: number;
  items: Array<{ label: string; source?: string; tokens: number; observedAt: string; dedupeKey: string }>;
}

export interface ExtractPreviewResult {
  host: string;
  privacyMode: string;
  targetChannel: string;
  snippetCount: number;
  redactedCount: number;
  items: Array<{
    text: string;
    redactions: string[];
  }>;
}

export interface WorkspaceSnapshot {
  projects: ProjectView[];
  dimensions: DimensionItem[];
  authSources: AuthSourceItem[];
  models: ModelView[];
  preferences: {
    pending: PendingPreference[];
    history: HistoryPreference[];
  };
  quotas: QuotaView[];
  usage: UsageEntry[];
  importBatches?: ImportBatchItem[];
  arbiter?: ArbiterStatus;
  guards: {
    config: GuardConfig;
    capabilities: GuardCapabilityRow[];
  };
  settings: WorkspaceSettings;
  diagnostics: {
    protocolVersion: number;
    schemaVersion: number;
    dbPath: string;
    pid: number;
    nodeVersion: string;
  };
}

export interface AppEnv {
  check: boolean;
  platform: string;
  version: string;
  homeDir: string;
}
