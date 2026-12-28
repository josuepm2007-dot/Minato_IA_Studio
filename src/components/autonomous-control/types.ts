import type { ProviderAvailabilityObservabilitySnapshot } from '../../types';
import type { ApprovalDetailRecord } from '../AutonomousApprovalPanel';
import type { ExecutionReceiptView } from '../AutonomousReceiptPanel';
import type { PlanContextBinding } from '../../utils/autonomousPlanState';

export type SubTab =
  | 'dashboard'
  | 'approvals'
  | 'computer-use'
  | 'browser'
  | 'workflows'
  | 'tools'
  | 'logs';

export type ResourceProfile = 'LIGHT' | 'BALANCED' | 'ADVANCED';

export interface DashboardSnapshot {
  resourceProfile: ResourceProfile;
  limits: {
    profile: ResourceProfile;
    maxConcurrentTasks: number;
    maxConcurrentBrowserTabs: number;
    defaultTimeoutMs: number;
    maxStepRetries: number;
    allowParallelSubtasks: boolean;
    description: string;
  };
  tasks: {
    active: number;
    completed: number;
    failed: number;
    waitingApproval: number;
    partiallyCompleted: number;
    cancelled: number;
    total: number;
  };
  pendingApprovals: number;
  engines: {
    computerUse: {
      status: 'ready' | 'partial' | 'unavailable';
      sessionType: string;
      isWayland: boolean;
      summary: string;
    };
    browser: {
      status: 'ready';
      httpDomAvailable: boolean;
      localBrowsersCount: number;
      cdpConnected: boolean;
      firefoxWebDriverConnected: boolean;
      activeTabs: number;
    };
    workflow: {
      savedCount: number;
      scheduledActive: number;
      recoveredOverdueCount: number;
    };
    mcp: {
      serversTotal: number;
      serversConnected: number;
      toolsDiscovered: number;
    };
    memory: {
      totalEntries: number;
      verifiedSolutions: number;
    };
    acp: {
      agentsBridged: number;
      protocol: string;
      standardAcpCompliant: boolean;
    };
    skills: {
      availableCount: number;
    };
  };
  budgetSnapshot?: {
    mode: 'ECONOMY' | 'BALANCED' | 'QUALITY' | 'CUSTOM' | 'UNLIMITED';
    limits: {
      maxAgentTokens: number;
      maxExecutionTokens: number;
      maxProjectTokens: number;
      unlimitedTokens?: boolean;
    };
    totals: {
      confirmedTokens: number;
      estimatedTokens: number;
      accountedTokens: number;
      reservedTokens: number;
      unknownCalls: number;
      totalCalls: number;
    };
    activeAgents: string[];
    stoppedAgents: Array<{ agentId: string; reason: string; at: string }>;
    haltReason?: string;
    userMessage?: string;
  };
  providerRecoverySnapshot?: {
    providers: {
      healthy: Array<{ providerId: string; modelId?: string; status: string }>;
      degraded: Array<{ providerId: string; modelId?: string; status: string }>;
      unavailable: Array<{ providerId: string; modelId?: string; status: string }>;
      rateLimited: Array<{ providerId: string; modelId?: string; status: string }>;
      quotaExhausted: Array<{ providerId: string; modelId?: string; status: string }>;
      authFailed: Array<{ providerId: string; modelId?: string; status: string }>;
      modelUnavailable: Array<{ providerId: string; modelId?: string; status: string }>;
      unknown: Array<{ providerId: string; modelId?: string; status: string }>;
    };
    circuitBreakers: {
      closed: number;
      open: Array<{ providerId: string; modelId: string; openUntil?: string; lastErrorType?: string }>;
      halfOpen: Array<{ providerId: string; modelId: string }>;
    };
    totals: {
      attemptsRecorded: number;
      retriesRecorded: number;
      providerSwitches: number;
      nonRecoverableErrors: number;
      budgetHalts: number;
      idempotencyBlocks: number;
    };
  };
  providerAvailabilitySnapshot?: ProviderAvailabilityObservabilitySnapshot;
  activeTaskIds: string[];
  recentActivity: Array<{
    id: string;
    engine: string;
    agentName: string;
    action: string;
    toolName?: string;
    status: string;
    durationMs: number;
    detail: string;
    evidenceCount: number;
    timestamp: string;
  }>;
}

export type ApprovalItem = ApprovalDetailRecord;

export interface DesktopProbe {
  platform: string;
  sessionType: string;
  desktop: string;
  isKdePlasma: boolean;
  isWayland: boolean;
  hasDisplaySession: boolean;
  displayGeometry?: {
    monitors: Array<{
      id: string;
      primary: boolean;
      width: number;
      height: number;
      x: number;
      y: number;
      scale: number;
    }>;
    logicalWidth: number;
    logicalHeight: number;
    physicalWidth: number;
    physicalHeight: number;
    scaleFactor: number;
    source: string;
  };
  capabilities: Record<string, boolean>;
  tools: Array<{
    name: string;
    available: boolean;
    path?: string;
    purpose: string;
    waylandCompatible: boolean;
    note?: string;
  }>;
  detectedBrowsers: Array<{ name: string; path: string; primary: boolean }>;
  requirements: string[];
  fallbackGuidance: string[];
}

export interface LinuxWorkerStatus {
  stage: string;
  detected: boolean;
  available: boolean;
  connected: boolean;
  executable: boolean;
  verified: boolean;
  isRealBinaryVerified?: boolean;
  protocolTestOnly?: boolean;
  binaryPath?: string;
  version?: string;
  toolsCount: number;
  lastError?: string;
  checkedAt?: string;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  engine: string;
  status: string;
  scrollOffset?: number;
  summary?: string;
  headings: string[];
  linksCount: number;
  formsCount: number;
  tablesCount: number;
  extractedTextPreview: string;
  lastError?: string;
}

export interface BrowserStatus {
  httpDomEngine: { available: boolean; description: string };
  localBrowsers: Array<{
    name: string;
    binary: string;
    available: boolean;
    path?: string;
    recommended: boolean;
    note: string;
  }>;
  cdpEndpoint: {
    configured: boolean;
    connected: boolean;
    url?: string;
    browserVersion?: string;
    remoteTabsCount?: number;
    error?: string;
  };
  firefoxWebDriver: {
    configured: boolean;
    connected: boolean;
    url?: string;
    sessionId?: string;
    ready?: boolean;
    error?: string;
  };
  interactiveCapabilities: {
    realBrowserSession: boolean;
    click: boolean;
    type: boolean;
    scroll: boolean;
    forms: boolean;
    tabs: boolean;
    screenshot: boolean;
    waitForElement: boolean;
  };
  activeTabCount: number;
  maxTabs: number;
}

export interface WorkflowDef {
  id: string;
  name: string;
  description: string;
  category: string;
  steps: Array<{
    id: string;
    label: string;
    kind: string;
    params: Record<string, unknown>;
  }>;
  scheduleEnabled?: boolean;
  scheduleIntervalMinutes?: number | null;
  nextRunAt?: string | null;
  runCount: number;
  lastStatus?: string;
  lastRunAt?: string;
}

export interface WorkflowRun {
  id: string;
  workflowName: string;
  status: string;
  durationMs: number;
  startedAt: string;
  ownerUid?: string;
  projectId?: string;
  projectPath?: string;
  canonicalProjectRoot?: string;
  sessionId?: string;
  pendingApprovalId?: string;
  checkpoint?: {
    nextStepIndex: number;
    completedStepIds: string[];
    savedAt: string;
  };
  stepResults: Array<{
    stepId: string;
    label: string;
    status: string;
    output?: string;
    error?: string;
    durationMs: number;
  }>;
}

export interface SchedulerStatus {
  scheduledActive: number;
  recoveredOverdueCount: number;
  overdueWorkflowIds: string[];
  schedules: Array<{
    id: string;
    name: string;
    intervalMinutes: number;
    nextRunAt: string | null;
    overdue: boolean;
  }>;
}

export interface OrganizeProposal {
  id: string;
  projectPath: string;
  totalFilesScanned: number;
  categories: Record<string, number>;
  moves: Array<{
    sourceRelPath: string;
    targetRelPath: string;
    category: string;
    reason: string;
  }>;
}

export interface TaskRecord {
  id: string;
  goal: string;
  engine: string;
  agentName: string;
  status: string;
  verified: boolean;
  durationMs: number;
  resultSummary?: string;
  errors: string[];
  evidences: Array<{
    id: string;
    type: string;
    label: string;
    verified: boolean;
    detail: string;
  }>;
  createdAt: string;
}

export interface ActivityEntry {
  id: string;
  engine: string;
  agentName: string;
  action: string;
  toolName?: string;
  status: string;
  durationMs: number;
  detail: string;
  evidenceCount: number;
  timestamp: string;
}

export interface ToolReadinessEntry {
  id: string;
  readinessState: string;
  available: boolean;
  executable: boolean;
  reason?: string;
  costTier?: 'low' | 'medium' | 'high';
  successRate?: number;
  checkedAt: string;
}

export interface SelectedToolResult {
  tool: {
    id: string;
    name: string;
    engine: string;
    riskLevel: string;
    readinessState?: string;
    costTier?: string;
    description: string;
  };
  score: number;
  reasons: string[];
}

export interface BlockedToolView {
  id: string;
  name: string;
  riskLevel: string;
  permissions: string[];
  reason: string;
}

export interface IntentPreviewAnalysis {
  requiresAutonomousControl: boolean;
  engines: string[];
  suggestedWorkflowKind?: string;
  intentClassification?: 'READ' | 'MUTATION' | 'SENSITIVE' | 'CONVERSATIONAL';
  riskLevel: 'LOW' | 'CONTROLLED' | 'SENSITIVE';
  permissionCategory?: string;
  isReadOnly?: boolean;
  explicitWriteForbidden?: boolean;
  safeToExecute?: boolean;
  requiresApproval: boolean;
  recommendedRoles: string[];
  selectedAgentIds: string[];
  selectedSkillIds: string[];
  selectedTools?: Array<{
    id: string;
    name: string;
    engine: string;
    riskLevel: string;
    permissions: string[];
    readinessState: string;
    score: number;
    reasons: string[];
  }>;
  blockedTools?: BlockedToolView[];
  extractedUrls: string[];
  complexity: 'simple' | 'moderate' | 'complex';
  rationale: string;
}

export interface SkillExecutionView {
  executionId: string;
  skillId: string;
  name: string;
  state: string;
  verifiedUsed: boolean;
  evidences?: Array<{ id: string; label: string; detail: string }>;
  relatedOperations?: string[];
  unavailableTools?: string[];
  blockedReason?: string;
  failureReason?: string;
}

export interface SkillLifecycleRun {
  runId?: string;
  timestamp?: string;
  records?: SkillExecutionView[];
}

export interface MultiAgentSubtaskView {
  subtaskId: string;
  waveIndex: number;
  agentId: string;
  agentName: string;
  role: string;
  status: string;
  executionMode?: string;
  providerUsed?: string;
  modelUsed?: string;
  toolUsed?: string;
  retryCount?: number;
  blockedReason?: string;
  error?: string;
  durationMs: number;
  phaseTrace?: Array<{ phase: string; detail: string; timestamp: string }>;
}

export interface UniversalExecutionResult {
  ok: boolean;
  taskId: string;
  runId: string;
  status: string;
  executionMode?: string;
  simulated?: boolean;
  summary: string;
  verified: boolean;
  durationMs: number;
  pendingApprovalId?: string;
  executionContext?: PlanContextBinding;
  artifactsCreated: string[];
  recoveryHints?: string[];
  repairAttempts?: Array<{
    attempt: number;
    error: string;
    classification: string;
    repairAction: string;
    retestPassed: boolean;
    timestamp: string;
  }>;
  browserVerificationStages?: Array<{ url: string; stage: string }>;
  selectedAgents: Array<{ id: string; name: string; role: string }>;
  selectedSkills: Array<{ id: string; name: string }>;
  selectedToolDetails?: Array<{
    id: string;
    name: string;
    engine: string;
    riskLevel: string;
    permissions: string[];
    readinessState: string;
    score: number;
    reasons: string[];
  }>;
  blockedTools?: BlockedToolView[];
  toolDispatches?: Array<{
    dispatchId: string;
    toolId: string;
    status: string;
    durationMs: number;
    error?: string;
    evidences: Array<{ id: string; label: string; detail: string }>;
  }>;
  skillExecutions?: SkillExecutionView[];
  multiAgentReport?: {
    runId: string;
    executionMode?: string;
    simulated?: boolean;
    totalAgentsSelected: number;
    totalSubtasks: number;
    completedSubtasks: number;
    failedSubtasks: number;
    blockedSubtasks?: number;
    wavesCount: number;
    cycleDetected?: boolean;
    conflictsDetected: string[];
    acpEnvelopesCount: number;
    consolidatedSummary: string;
    subtaskResults: MultiAgentSubtaskView[];
  };
  receipt?: ExecutionReceiptView;
  receiptHash?: string;
  steps: Array<{
    stepId: string;
    engine: string;
    agentName: string;
    action: string;
    status: string;
    output?: string;
    error?: string;
    evidenceCount: number;
    durationMs: number;
  }>;
}

export interface LiveSseEventItem {
  eventId: string;
  type: string;
  timestamp: string;
  summary: string;
}

export interface ProviderStatusInfo {
  availableProviders: string[];
  freeModeOnly: boolean;
}

export interface ExternalRepoAuditEntry {
  name: string;
  license: string;
  presentInWorkspace: boolean;
  status: string;
  auditStatus?: 'NOT_AVAILABLE' | 'AUDITED';
  zipFile?: string;
  fileCount?: number;
  stack?: string;
  url?: string;
  hardwareFit: string;
  compatibility: string;
  risks: string;
  decision: string;
  integrationProposal?: string;
}

export interface AcpCompatibilityReport {
  protocolId: string;
  standardAcpCompliant: boolean;
  externalWireDaemon: boolean;
  transport: string;
  note: string;
  capabilities: string[];
  agentsBridged: number;
}

export interface AutonomousControlTabProps {
  ownerUid?: string;
  activeProjectId?: string;
  activeProjectPath?: string;
  onStatusMessage?: (msg: string) => void;
}
