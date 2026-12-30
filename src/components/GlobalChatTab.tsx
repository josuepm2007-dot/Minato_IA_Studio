import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Cpu,
  Loader2,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  Wrench,
} from 'lucide-react';
import { getPipelineStateClasses, normalizePipelineState } from '../utils/pipelineSemantics';
import {
  AutonomousPlanLifecycleController,
  validateApprovalContextMatch,
  validateContextCoherence,
  validateIdentityMatch,
  type BoundAutonomousPlan,
  type PlanContextBinding,
} from '../utils/autonomousPlanState';
import type {
  ContextOptimizationNotice,
  ContextOverflowAlert,
  CoordinationMode,
  EngineeringPhase,
  EngineeringRunExtension,
  GlobalAgentExecution,
  GlobalChatMode,
  GlobalChatRun,
  GlobalLiveNote,
  GlobalSessionProjectBindingMode,
  IntelligenceIncidentRecord,
  ManualAgentOverride,
  MemoryScope,
  OrchestratorStageId,
  ProjectContinuityMemory,
  ProjectContinuityVerificationReport,
  ProjectLifecycleSnapshot,
  RecoveryEvent,
  RoutingAssignment,
  RoutingProfile,
  RunTelemetrySnapshot,
  StructuredBusMessage,
  StructuredExecutionPlan,
  TeamAdaptationEvent,
  UploadedAttachment,
  UsageSummarySnapshot,
  WorkflowDefinition,
  WorkflowId,
} from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';
import { ProjectLifecycleCard } from './global-chat/ProjectLifecycleCard';
import { sortAgentExecutionsByLiveStatus } from './global-chat/agentSorting';
import { PerformancePanel } from './global-chat/PerformancePanel';
import { UsageResourcesPanel } from './UsageResourcesPanel';
import type { GlobalChatTabProps, LiveStudioChatSyncContextView } from './global-chat/globalChatTypes';
import { dedupeTeamAdaptations } from './global-chat/globalChatTypes';
import { AdvancedControlsRest, InlineOpsResultBanner, TopBarProjectRow, TopBarSessionRow } from './global-chat/TopBar';
import { AutoResultSummary, ComposerActionsLeft, ComposerTop } from './global-chat/InstructionComposer';
import { AgentSelectorPanel } from './global-chat/AgentSelectorPanel';
import {
  EngineeringOverviewSection,
  OrchestratorPlanSection,
  SmartRouterStrip,
  SupervisorCheckpointStrip,
  TouchedFilesSection,
} from './global-chat/RunOverviewSections';
import {
  AgentsGridSection,
  ConsensusSection,
  ContextSection,
  IntelligenceSection,
} from './global-chat/InspectionSections';
import { SynthesisDock } from './global-chat/SynthesisDock';
import { ClarificationModal, NewProjectModal, SelectProjectModal } from './global-chat/ProjectModals';
import { createProjectHandlers, inferSmartProjectDraftFromPrompt } from './global-chat/projectHandlers';
import {
  createHandleRunGlobalChat,
  createLiveControlHandlers,
  createSelectionHandlers,
} from './global-chat/runHandlers';
import { createOpsHandlers } from './global-chat/opsHandlers';
import {
  ApplyDiffReviewModal,
  type AcceptedApplyFile,
  type ApplyDiffFile,
} from './global-chat/ApplyDiffReviewModal';
import { createConsumeGlobalRunStream } from './global-chat/runStream';
import { createLoadInlineLivePreview } from './global-chat/livePreview';
import { useGlobalChatRunEffects } from './global-chat/useGlobalChatRunEffects';
import { resolveRunMode, type GlobalRunMode } from '../../shared/runModes';

export function GlobalChatTab({
  ownerUid = 'local',
  sessions,
  agents,
  availableProviders,
  modelCatalog = [],
  documents,
  activeProjectPath: workspaceActiveProjectPath,
  activeProjectId: workspaceActiveProjectId,
  projectRecords = [],
  settings,
  getSavedProvidersForSync,
  onRefreshSessions,
  onRefreshTasks,
  onRefreshWorkspace,
  onSyncProjectUpsert,
  onOpenMemoryManager,
  onOpenLiveStudio,
  onOpenInProjects,
  onOpenIntelligence,
  onSendSynthesisToCodingAgent,
  onAlert,
  onConfirm,
  onPrompt,
  onStatusMessage,
  onBusyChange,
  externalRepairDraft,
  onConsumeExternalRepairDraft,
  pendingDocumentAttach,
  onConsumePendingDocumentAttach,
}: GlobalChatTabProps) {
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [mode, setMode] = useState<GlobalChatMode>('rounds');
  const [coordinationMode, setCoordinationMode] = useState<CoordinationMode>('auto');
  const [selectionScope, setSelectionScope] = useState<'catalog' | 'selected'>('catalog');
  const [agentSearchFilter, setAgentSearchFilter] = useState<string>('');
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>('balanced');
  const [allowWorkspaceWrite, setAllowWorkspaceWrite] = useState<boolean>(true);
  const [manualReadOnlyLock, setManualReadOnlyLock] = useState<boolean>(false);
  const [manualOverrides, setManualOverrides] = useState<
    Record<string, ManualAgentOverride>
  >({});
  const [editingManualAgentId, setEditingManualAgentId] = useState<string>('');
  const [maxRounds, setMaxRounds] = useState<number>(settings.defaultMaxRounds || 2);
  const [orchestratorProvider, setOrchestratorProvider] = useState<string>('');
  const [allowPaid, setAllowPaid] = useState<boolean>(!settings.freeModeOnly);
  const [memoryScopes, setMemoryScopes] = useState<MemoryScope[]>([
    'global',
    'project',
    'agent',
  ]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
  const [uploadedAttachments, setUploadedAttachments] = useState<
    UploadedAttachment[]
  >([]);
  const [instruction, setInstruction] = useState('');
  const [uploading, setUploading] = useState(false);
  const [contextNotice, setContextNotice] =
    useState<ContextOptimizationNotice | null>(null);
  const [contextOverflow, setContextOverflow] =
    useState<ContextOverflowAlert | null>(null);

  // Live run & smart router state
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [liveTelemetry, setLiveTelemetry] = useState<RunTelemetrySnapshot | null>(null);
  const [fetchedHistoryTelemetry, setFetchedHistoryTelemetry] =
    useState<RunTelemetrySnapshot | null>(null);
  const [liveStageId, setLiveStageId] = useState<OrchestratorStageId>('analysis');
  const [liveStageLabel, setLiveStageLabel] = useState<string>(
    '1. Análisis y comprensión'
  );
  const telemetryAnchorRef = useRef<{ backendMs: number; clientMono: number } | null>(
    null
  );
  const [currentPhase, setCurrentPhase] = useState<EngineeringPhase>('PLAN');
  const [completedPhases, setCompletedPhases] = useState<EngineeringPhase[]>([]);
  const [liveEngineering, setLiveEngineering] =
    useState<EngineeringRunExtension | null>(null);
  const [busMessages, setBusMessages] = useState<StructuredBusMessage[]>([]);
  const [inspectionTab, setInspectionTab] = useState<
    'agents' | 'performance' | 'consensus' | 'context' | 'intelligence'
  >('agents');
  const [workflowCatalog, setWorkflowCatalog] = useState<WorkflowDefinition[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<WorkflowId | ''>('');
  const [opsBusy, setOpsBusy] = useState(false);
  const [inlineOpsResult, setInlineOpsResult] = useState<{
    title: string;
    summary: string;
    ok: boolean;
  } | null>(null);
  // Autonomous Control 3.0 inline state
  const [autoBusy, setAutoBusy] = useState<'plan' | 'execute' | 'approve' | null>(null);
  const [autoError, setAutoError] = useState<string>('');
  const [autoPlan, setAutoPlan] = useState<{
    requiresAutonomousControl: boolean;
    engines: string[];
    intentClassification?: string;
    riskLevel: string;
    permissionCategory?: string;
    isReadOnly?: boolean;
    safeToExecute?: boolean;
    requiresApproval: boolean;
    selectedAgentIds: string[];
    selectedSkillIds: string[];
    extractedUrls: string[];
    complexity: string;
    rationale: string;
  } | null>(null);
  const autonomousPlanStateRef = useRef(
    new AutonomousPlanLifecycleController<NonNullable<typeof autoPlan>>()
  );
  const [boundAutoPlan, setBoundAutoPlan] = useState<
    BoundAutonomousPlan<NonNullable<typeof autoPlan>> | null
  >(null);
  const instructionRef = useRef('');
  const planRequestSeqRef = useRef(0);
  const planAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    instructionRef.current = instruction;
  }, [instruction]);

  useEffect(() => {
    return () => {
      planAbortRef.current?.abort();
      autonomousPlanStateRef.current.invalidate();
    };
  }, []);

  const invalidateAutonomousPlan = useCallback((clearApprovalResult = true) => {
    planAbortRef.current?.abort();
    planAbortRef.current = null;
    planRequestSeqRef.current += 1;
    autonomousPlanStateRef.current.invalidate();
    setAutoPlan(null);
    setBoundAutoPlan(null);
    if (clearApprovalResult) {
      setAutoResult((prev) => {
        if (!prev) return null;
        if (prev.status === 'WAITING_APPROVAL' || prev.pendingApprovalId) {
          return {
            ...prev,
            pendingApprovalId: undefined,
            status: prev.status === 'WAITING_APPROVAL' ? 'CANCELLED' : prev.status,
            summary:
              prev.status === 'WAITING_APPROVAL'
                ? 'Plan y aprobación invalidados al modificar la solicitud. Genera un nuevo plan.'
                : prev.summary,
          };
        }
        return prev;
      });
    }
    setAutoBusy((prev) => (prev === 'plan' ? null : prev));
  }, []);

  const handleInstructionChange = useCallback(
    (nextValue: string) => {
      const changed = nextValue !== instructionRef.current;
      instructionRef.current = nextValue;
      setInstruction(nextValue);
      if (changed) {
        const hadPlanOrReq = autonomousPlanStateRef.current.onInstructionChange(nextValue);
        if (hadPlanOrReq || boundAutoPlan !== null || autoPlan !== null) {
          invalidateAutonomousPlan(true);
        } else {
          // Even without an active plan, clear any lingering approval from an earlier instruction
          setAutoResult((prev) =>
            prev?.pendingApprovalId || prev?.status === 'WAITING_APPROVAL'
              ? {
                  ...prev,
                  pendingApprovalId: undefined,
                  status: prev.status === 'WAITING_APPROVAL' ? 'CANCELLED' : prev.status,
                }
              : prev
          );
        }
      }
    },
    [autoPlan, boundAutoPlan, invalidateAutonomousPlan]
  );

  const [autoResult, setAutoResult] = useState<{
    ok: boolean;
    taskId: string;
    runId: string;
    ownerUid?: string;
    executionId?: string;
    projectId?: string;
    projectPath?: string;
    canonicalProjectRoot?: string;
    sessionId?: string;
    instruction: string;
    status: string;
    unifiedState?: string;
    executionMode?: string;
    simulated?: boolean;
    selectedAgents: Array<{ id: string; name: string; role: string }>;
    selectedSkills: Array<{ id: string; name: string }>;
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
    artifactsCreated: string[];
    recoveryHints?: string[];
    pendingApprovalId?: string;
    summary: string;
    verified: boolean;
    durationMs: number;
    budgetSummary?: {
      mode: string;
      limits: { maxExecutionTokens: number; maxAgentTokens: number; unlimitedTokens?: boolean };
      totals: {
        confirmedTokens: number;
        estimatedTokens: number;
        accountedTokens: number;
        unknownCalls: number;
      };
      activeAgents: string[];
      stoppedAgents: Array<{ agentId: string; reason: string }>;
      haltReason?: string;
      userMessage?: string;
    };
    providerRecoverySummary?: {
      circuitBreakers: {
        closed: number;
        open: Array<{ providerId: string; modelId: string }>;
        halfOpen: Array<{ providerId: string; modelId: string }>;
      };
      totals: {
        attemptsRecorded: number;
        retriesRecorded: number;
        providerSwitches: number;
        nonRecoverableErrors: number;
        budgetHalts: number;
      };
      recentAttempts: Array<{
        providerId: string;
        modelId: string;
        errorType?: string;
        retryDecision: string;
        waitMs?: number;
        switchedFromProviderId?: string;
        detail: string;
      }>;
    };
  } | null>(null);
  const [activeRunId, setActiveRunId] = useState<string>('');
  const [livePlan, setLivePlan] = useState<string>('');
  const [liveStructuredPlan, setLiveStructuredPlan] =
    useState<StructuredExecutionPlan | null>(null);
  const [applyDiffReview, setApplyDiffReview] = useState<{
    files: ApplyDiffFile[];
    resolve: (accepted: AcceptedApplyFile[] | null) => void;
  } | null>(null);
  const [liveTeamAdaptations, setLiveTeamAdaptations] = useState<
    TeamAdaptationEvent[]
  >([]);
  const [liveTotalCatalog, setLiveTotalCatalog] = useState<number>(0);
  const [showStructuredPlanDetails, setShowStructuredPlanDetails] =
    useState<boolean>(false);
  const [liveRoutingAssignments, setLiveRoutingAssignments] = useState<
    RoutingAssignment[]
  >([]);
  const [liveComplexity, setLiveComplexity] = useState<
    'simple' | 'moderate' | 'complex' | ''
  >('');
  const [previewingRouting, setPreviewingRouting] = useState(false);
  const [currentRoundNum, setCurrentRoundNum] = useState<number>(1);
  const [liveExecutions, setLiveExecutions] = useState<
    Record<string, GlobalAgentExecution>
  >({});
  const [liveRecoveryLog, setLiveRecoveryLog] = useState<RecoveryEvent[]>([]);
  const [liveSupervisorEvents, setLiveSupervisorEvents] = useState<
    Array<{ incident: IntelligenceIncidentRecord; message: string }>
  >([]);
  const [lastCheckpointInfo, setLastCheckpointInfo] = useState<{
    checkpointId: string;
    currentRound: number;
    status: string;
  } | null>(null);
  const [liveInterruptionInfo, setLiveInterruptionInfo] = useState<{
    checkpointId: string;
    reason: string;
    missingCapabilities: string[];
    unavailableProviders: string[];
    completedFiles: string[];
    pendingAgentIds: string[];
  } | null>(null);
  const [repairingIncident, setRepairingIncident] = useState(false);
  const [liveTouchedFiles, setLiveTouchedFiles] = useState<string[]>([]);
  const [liveSynthesis, setLiveSynthesis] = useState<string>('');
  const [liveContradictions, setLiveContradictions] = useState<string[]>([]);
  const [liveNotes, setLiveNotes] = useState<GlobalLiveNote[]>([]);
  const [liveNoteDraft, setLiveNoteDraft] = useState('');
  const [selectedHistoryRunId, setSelectedHistoryRunId] = useState<string>('');
  const [showDocsDrawer, setShowDocsDrawer] = useState(false);
  const [applyingToLiveStudio, setApplyingToLiveStudio] = useState(false);
  const [liveRunProjectPath, setLiveRunProjectPath] = useState<string>('');
  const [liveProjectLifecycle, setLiveProjectLifecycle] =
    useState<ProjectLifecycleSnapshot | null>(null);
  const [showAdvancedControls, setShowAdvancedControls] = useState(false);
  const [inlinePreviewOpen, setInlinePreviewOpen] = useState<boolean>(false);
  const [inlinePreviewLoading, setInlinePreviewLoading] = useState<boolean>(false);
  const [inlinePreviewUrl, setInlinePreviewUrl] = useState<string>('');
  const [inlinePreviewError, setInlinePreviewError] = useState<string>('');
  const [inlinePreviewRuntimeErrors, setInlinePreviewRuntimeErrors] = useState<
    Array<{ id: string; kind: 'error' | 'warn'; message: string; detail?: string }>
  >([]);
  const inlinePreviewNonceRef = useRef<string>('');

  // AI Usage & Quotas telemetry
  const [usageSnapshot, setUsageSnapshot] = useState<UsageSummarySnapshot | null>(
    null
  );
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [runtimeCapabilities, setRuntimeCapabilities] = useState<
    Array<{
      id: string;
      name: string;
      category: string;
      verified: boolean;
      origin: string;
      usageCount: number;
      selfTestSummary?: string;
    }>
  >([]);
  const [capabilityTestNote, setCapabilityTestNote] = useState<string>('');

  const loadRuntimeCapabilities = useCallback(async () => {
    try {
      const res = await apiFetch('/api/engineering/capabilities');
      if (!res.ok) return;
      const data = (await res.json()) as {
        capabilities?: Array<{
          id: string;
          name: string;
          category: string;
          verified: boolean;
          origin: string;
          usageCount: number;
          selfTestSummary?: string;
        }>;
      };
      setRuntimeCapabilities(data.capabilities || []);
    } catch {
      // ignore non-blocking fetch
    }
  }, []);

  useEffect(() => {
    if (inspectionTab === 'intelligence') {
      loadRuntimeCapabilities();
    }
  }, [inspectionTab, loadRuntimeCapabilities]);

  const abortRef = useRef<AbortController | null>(null);
  const userCancelledRef = useRef<boolean>(false);
  const activeRunIdRef = useRef<string>('');
  const activeSessionIdRef = useRef<string>('');
  const lastEventIdRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Project isolation modals & lifecycle action state
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [newProjectNameDraft, setNewProjectNameDraft] = useState('');
  const [newProjectDescDraft, setNewProjectDescDraft] = useState('');
  const [newProjectTypeDraft, setNewProjectTypeDraft] = useState<
    'web' | 'fullstack' | 'backend' | 'api' | 'script' | 'agent' | 'library' | 'other'
  >('web');
  const [newProjectStackDraft, setNewProjectStackDraft] = useState('React, TypeScript, Vite');
  const [creatingProjectBusy, setCreatingProjectBusy] = useState(false);
  // Fase 14.5: modo explícito de Chat Global + paso/error de creación.
  const [runMode, setRunMode] = useState<GlobalRunMode>('auto');
  const [creatingProjectStep, setCreatingProjectStep] = useState('');
  const [creatingProjectError, setCreatingProjectError] = useState('');
  const [createdProjectBackupRetryId, setCreatedProjectBackupRetryId] = useState('');
  const [selectProjectModalOpen, setSelectProjectModalOpen] = useState(false);
  const [selectProjectSearch, setSelectProjectSearch] = useState('');
  const [selectingProjectBusy, setSelectingProjectBusy] = useState(false);
  const [resettingSessionBusy, setResettingSessionBusy] = useState(false);
  const [clarificationPendingInstruction, setClarificationPendingInstruction] =
    useState<string | null>(null);
  const [loadedProjectInfo, setLoadedProjectInfo] = useState<{
    projectId: string;
    name: string;
    fileCount: number;
    versionCount: number;
  } | null>(null);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const refreshUsageSnapshot = useCallback(async () => {
    setLoadingUsage(true);
    try {
      const res = await apiFetch('/api/studio/usage');
      if (res.ok) {
        const data = await readJsonResponse<UsageSummarySnapshot>(
          res,
          'Error cargando consumo de IA.'
        );
        setUsageSnapshot(data);
      }
    } catch {
      // ignore non-blocking usage fetch errors
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  useEffect(() => {
    refreshUsageSnapshot();
    apiFetch('/api/engineering/workflows')
      .then(async (res) => {
        if (!res.ok) return;
        const data = await readJsonResponse<{ workflows?: WorkflowDefinition[] }>(
          res,
          ''
        );
        if (data.workflows) setWorkflowCatalog(data.workflows);
      })
      .catch(() => {});
  }, [refreshUsageSnapshot]);

  useEffect(() => {
    if (!running || paused) return;
    if (!telemetryAnchorRef.current) {
      telemetryAnchorRef.current = {
        backendMs: liveTelemetry?.project.durationMs || 0,
        clientMono: performance.now(),
      };
    }
    const timer = window.setInterval(() => {
      const anchor = telemetryAnchorRef.current;
      if (!anchor) return;
      setLiveElapsedMs(
        Math.round(anchor.backendMs + Math.max(0, performance.now() - anchor.clientMono))
      );
    }, 250);
    return () => window.clearInterval(timer);
  }, [running, paused, liveTelemetry?.project.durationMs]);

  const enabledAgents = useMemo(
    () => agents.filter((a) => a.enabled),
    [agents]
  );

  const filteredRosterAgents = useMemo(() => {
    const q = agentSearchFilter.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.specialty.toLowerCase().includes(q) ||
        String(a.specializedRole || a.role).toLowerCase().includes(q) ||
        String(a.domain || '').toLowerCase().includes(q)
    );
  }, [agents, agentSearchFilter]);

  // Sync default active session
  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      const first = sessions[0];
      setActiveSessionId(first.id);
      setMode(first.mode || 'parallel');
      setMaxRounds(first.maxRounds || 2);
      if (first.selectedAgentIds.length > 0) {
        setSelectedAgentIds(first.selectedAgentIds);
      }
    }
  }, [sessions, activeSessionId]);

  // Keep selectedAgentIds empty until the user explicitly marks agents or loads a session;
  // catalog auto mode selects only the required specialists dynamically on the server.

  const unlockedProviders = useMemo(() => {
    const saved = getSavedProvidersForSync();
    const lockedSet = new Set(
      saved
        .filter((p) => {
          const hasDecryptedBackup = (p.backupKeys || []).some((b) => Boolean(b.key));
          return (
            Boolean(p.legacyPendingRecovery) ||
            Boolean(p.decryptionError) ||
            (Boolean(p.sealedKey) && !p.key && !hasDecryptedBackup)
          );
        })
        .map((p) => p.name)
    );
    const filtered = availableProviders.filter((name) => !lockedSet.has(name));
    return filtered.length > 0 ? filtered : availableProviders;
  }, [availableProviders, getSavedProvidersForSync]);

  useEffect(() => {
    if (
      unlockedProviders.length > 0 &&
      !unlockedProviders.includes(orchestratorProvider)
    ) {
      setOrchestratorProvider(unlockedProviders[0]);
    }
  }, [unlockedProviders, orchestratorProvider]);

  useEffect(() => {
    setAllowPaid(!settings.freeModeOnly);
  }, [settings.freeModeOnly]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const sessionMatchedProject = useMemo(() => {
    if (!activeSession) return null;
    if (activeSession.projectId) {
      const byId = projectRecords.find((p) => p.projectId === activeSession.projectId);
      if (byId) return byId;
    }
    if (activeSession.projectPath) {
      const byPath = projectRecords.find((p) => p.path === activeSession.projectPath);
      if (byPath) return byPath;
    }
    return null;
  }, [activeSession, projectRecords]);

  useEffect(() => {
    if (activeSession?.runMode) setRunMode(activeSession.runMode);
  }, [activeSession?.id, activeSession?.runMode]);

  const runModeDetection = resolveRunMode({
    requested: runMode,
    instruction,
    workspaceFileCount:
      loadedProjectInfo && loadedProjectInfo.projectId === (activeSession?.projectId || '')
        ? loadedProjectInfo.fileCount
        : sessionMatchedProject?.fileCount,
  }).detectionLabel;

  const boundProjectId =
    activeSession?.projectId || sessionMatchedProject?.projectId || '';
  const boundProjectPath =
    activeSession?.projectPath || sessionMatchedProject?.path || '';
  const boundProjectName =
    activeSession?.projectName ||
    sessionMatchedProject?.name ||
    (boundProjectPath ? boundProjectPath.split('/').pop() || '' : '');
  const projectBindingMode: GlobalSessionProjectBindingMode =
    activeSession?.projectBindingMode ||
    (boundProjectId || boundProjectPath ? 'update_project' : 'unselected');

  const normalizedOwnerUid = String(ownerUid || 'local').trim() || 'local';
  const prevOwnerUidRef = useRef<string>(normalizedOwnerUid);
  const [serverCanonicalProjectRoot, setServerCanonicalProjectRoot] = useState<string>('');

  const knownProjectIdentities = useMemo(
    () =>
      projectRecords.map((p) => ({
        projectId: p.projectId,
        path: p.path,
      })),
    [projectRecords]
  );

  // Explicit drift indicator only: NEVER silently inherits workspaceActiveProjectId/Path into an isolated session.
  const workspaceProjectDrifted = useMemo(() => {
    const wsId = String(workspaceActiveProjectId || '').trim();
    const wsPath = String(workspaceActiveProjectPath || '').trim();
    if (!wsId && !wsPath) return false;
    if (!boundProjectId && !boundProjectPath) return false;
    return wsId !== boundProjectId || wsPath !== boundProjectPath;
  }, [workspaceActiveProjectId, workspaceActiveProjectPath, boundProjectId, boundProjectPath]);

  const currentPlanContext = useMemo<PlanContextBinding>(
    () => ({
      ownerUid: normalizedOwnerUid,
      sessionId: activeSession?.id || '',
      projectId: boundProjectId,
      projectPath: boundProjectPath,
      canonicalProjectRoot: serverCanonicalProjectRoot,
    }),
    [normalizedOwnerUid, activeSession?.id, boundProjectId, boundProjectPath, serverCanonicalProjectRoot]
  );
  const currentPlanContextRef = useRef<PlanContextBinding>(currentPlanContext);
  useEffect(() => {
    const prevOwner = prevOwnerUidRef.current;
    const ownerChanged = prevOwner !== normalizedOwnerUid;
    prevOwnerUidRef.current = normalizedOwnerUid;
    currentPlanContextRef.current = currentPlanContext;

    const hadState = autonomousPlanStateRef.current.onContextChange(currentPlanContext);
    if (hadState || ownerChanged) {
      invalidateAutonomousPlan(true);
      if (ownerChanged) {
        setServerCanonicalProjectRoot('');
        setAutoResult(null);
        setAutoError('');
        setLoadedProjectInfo(null);
        setClarificationPendingInstruction(null);
        setProjectContinuity(null);
        setContinuityIntegrity(null);
      }
    } else {
      setAutoResult((prev) => {
        if (!prev || (!prev.pendingApprovalId && prev.status !== 'WAITING_APPROVAL')) {
          return prev;
        }
        const match = validateIdentityMatch(
          {
            ownerUid: prev.ownerUid || normalizedOwnerUid,
            projectId: prev.projectId,
            projectPath: prev.projectPath,
            canonicalProjectRoot: prev.canonicalProjectRoot,
            sessionId: prev.sessionId,
          },
          currentPlanContext,
          { kindLabel: 'La aprobación pendiente' }
        );
        if (match.ok) return prev;
        return {
          ...prev,
          pendingApprovalId: undefined,
          status: prev.status === 'WAITING_APPROVAL' ? 'CANCELLED' : prev.status,
          summary:
            'Aprobación invalidada al cambiar de usuario, sesión o proyecto. Genera un nuevo plan para el contexto activo.',
        };
      });
    }
  }, [currentPlanContext, invalidateAutonomousPlan, normalizedOwnerUid]);

  const [projectContinuity, setProjectContinuity] =
    useState<ProjectContinuityMemory | null>(null);
  const [continuityIntegrity, setContinuityIntegrity] =
    useState<ProjectContinuityVerificationReport | null>(null);
  const [continuityBusy, setContinuityBusy] = useState(false);
  const [universalQuickCreating, setUniversalQuickCreating] = useState(false);

  const [liveStudioSyncCtx, setLiveStudioSyncCtx] =
    useState<LiveStudioChatSyncContextView | null>(null);
  const syncCtxTargetRef = useRef({
    ownerUid: normalizedOwnerUid,
    projectId: boundProjectId,
    projectPath: boundProjectPath,
    sessionId: activeSession?.id || '',
  });

  const refreshLiveStudioSyncContext = useCallback(async () => {
    const reqOwner = normalizedOwnerUid;
    const reqId = boundProjectId;
    const reqPath = boundProjectPath;
    const reqSession = activeSession?.id || '';
    syncCtxTargetRef.current = {
      ownerUid: reqOwner,
      projectId: reqId,
      projectPath: reqPath,
      sessionId: reqSession,
    };
    if (!reqId && !reqPath) {
      setLiveStudioSyncCtx(null);
      return;
    }
    try {
      const params = new URLSearchParams();
      if (reqPath) params.set('projectPath', reqPath);
      if (reqId) params.set('projectId', reqId);
      if (reqSession) params.set('sessionId', reqSession);
      const res = await apiFetch(`/api/global-chat/sync-context?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        context?: LiveStudioChatSyncContextView | null;
      };
      const cur = syncCtxTargetRef.current;
      if (
        cur.ownerUid !== reqOwner ||
        cur.projectId !== reqId ||
        cur.projectPath !== reqPath ||
        cur.sessionId !== reqSession
      ) {
        return;
      }
      setLiveStudioSyncCtx(data.context || null);
    } catch {
      // keep previous context quietly on transient failure
    }
  }, [normalizedOwnerUid, boundProjectId, boundProjectPath, activeSession?.id]);

  const refreshProjectContinuity = useCallback(async () => {
    const reqOwner = normalizedOwnerUid;
    const reqId = boundProjectId;
    const reqPath = boundProjectPath;
    const reqSession = activeSession?.id || '';
    if (!reqId) {
      setProjectContinuity(null);
      setContinuityIntegrity(null);
      return;
    }
    try {
      const params = new URLSearchParams();
      params.set('projectId', reqId);
      if (reqPath) params.set('projectPath', reqPath);
      if (reqSession) params.set('sessionId', reqSession);
      const res = await apiFetch(`/api/global-chat/continuity-memory?${params.toString()}`);
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        continuity?: ProjectContinuityMemory | null;
        integrity?: ProjectContinuityVerificationReport | null;
        error?: string;
      };
      const cur = syncCtxTargetRef.current;
      if (
        cur.ownerUid !== reqOwner ||
        cur.projectId !== reqId ||
        cur.projectPath !== reqPath ||
        cur.sessionId !== reqSession
      ) {
        return;
      }
      if (res.status === 409 && data.integrity) {
        setProjectContinuity(null);
        setContinuityIntegrity(data.integrity);
        return;
      }
      if (res.ok) {
        setProjectContinuity(data.continuity || null);
        setContinuityIntegrity(data.integrity || null);
      }
    } catch {
      // non-blocking continuity refresh
    }
  }, [normalizedOwnerUid, boundProjectId, boundProjectPath, activeSession?.id]);

  useEffect(() => {
    setLiveStudioSyncCtx(null);
    setProjectContinuity(null);
    setContinuityIntegrity(null);
    void refreshLiveStudioSyncContext();
    void refreshProjectContinuity();
  }, [refreshLiveStudioSyncContext, refreshProjectContinuity, running]);

  const consumedDocumentAttachIdRef = useRef<string>('');
  useEffect(() => {
    if (
      !pendingDocumentAttach?.id ||
      consumedDocumentAttachIdRef.current === pendingDocumentAttach.id
    ) {
      return;
    }
    consumedDocumentAttachIdRef.current = pendingDocumentAttach.id;
    setSelectedDocumentIds((prev) =>
      prev.includes(pendingDocumentAttach.docId)
        ? prev
        : [...prev, pendingDocumentAttach.docId]
    );
    onStatusMessage(
      `Documento adjunto a Chat Global: ${pendingDocumentAttach.filename}`
    );
    onConsumePendingDocumentAttach?.();
  }, [pendingDocumentAttach, onConsumePendingDocumentAttach, onStatusMessage]);

  const consumedRepairDraftIdRef = useRef<string>('');
  useEffect(() => {
    if (!externalRepairDraft?.id || consumedRepairDraftIdRef.current === externalRepairDraft.id) {
      return;
    }
    consumedRepairDraftIdRef.current = externalRepairDraft.id;
    handleInstructionChange(externalRepairDraft.prompt);
    onStatusMessage('Diagnóstico de Live Studio cargado en el compositor de Chat Global.');
    onConsumeExternalRepairDraft?.();
  }, [
    externalRepairDraft,
    handleInstructionChange,
    onConsumeExternalRepairDraft,
    onStatusMessage,
  ]);

  const selectableProjects = useMemo(
    () =>
      projectRecords.filter(
        (p) => !p.deletedAt && !p.archived
      ),
    [projectRecords]
  );

  const clearOperationalUiState = useCallback(
    (clearInput = false) => {
      setSelectedHistoryRunId('');
      setActiveRunId('');
      activeRunIdRef.current = '';
      lastEventIdRef.current = 0;
      setLivePlan('');
      setLiveStructuredPlan(null);
      setLiveTeamAdaptations([]);
      setLiveTotalCatalog(0);
      setLiveRoutingAssignments([]);
      setLiveComplexity('');
      setLiveExecutions({});
      setLiveRecoveryLog([]);
      setLiveSupervisorEvents([]);
      setLastCheckpointInfo(null);
      setLiveInterruptionInfo(null);
      setLiveTouchedFiles([]);
      setLiveRunProjectPath('');
      setLiveProjectLifecycle(null);
      setLiveTelemetry(null);
      setFetchedHistoryTelemetry(null);
      setLiveElapsedMs(0);
      setLiveSynthesis('');
      setLiveContradictions([]);
      setLiveNotes([]);
      setContextNotice(null);
      setContextOverflow(null);
      setInlineOpsResult(null);
      setInlinePreviewOpen(false);
      setInlinePreviewUrl('');
      setInlinePreviewError('');
      setInlinePreviewRuntimeErrors([]);
      setBusMessages([]);
      setCurrentPhase('PLAN');
      setCompletedPhases([]);
      setLiveEngineering(null);
      setAutoPlan(null);
      setBoundAutoPlan(null);
      setAutoResult(null);
      if (clearInput) {
        setInstruction('');
        instructionRef.current = '';
      }
    },
    []
  );

  const displayedHistoryRun: GlobalChatRun | null = useMemo(() => {
    if (!activeSession || activeSession.runs.length === 0) return null;
    if (selectedHistoryRunId) {
      const found = activeSession.runs.find((r) => r.id === selectedHistoryRunId);
      if (found) return found;
    }
    return activeSession.runs[0];
  }, [activeSession, selectedHistoryRunId]);

  const buildManualOverridesArray = useCallback((): ManualAgentOverride[] => {
    if (coordinationMode !== 'manual') return [];
    return selectedAgentIds
      .map((id) => manualOverrides[id])
      .filter((o): o is ManualAgentOverride => Boolean(o));
  }, [coordinationMode, manualOverrides, selectedAgentIds]);

  const effectiveSelectionScope: 'catalog' | 'selected' =
    coordinationMode === 'manual' ? 'selected' : selectionScope;

  const {
    toggleAgentSelection, toggleMemoryScope, handleUploadFiles,
    handlePreviewRouting,
  } = createSelectionHandlers({
    setSelectedAgentIds,
    setMemoryScopes,
    setUploading,
    setUploadedAttachments,
    onStatusMessage,
    onAlert,
    fileInputRef,
    effectiveSelectionScope,
    selectedAgentIds,
    setPreviewingRouting,
    instruction,
    mode,
    coordinationMode,
    routingProfile,
    allowWorkspaceWrite,
    buildManualOverridesArray,
    maxRounds,
    allowPaid,
    getSavedProvidersForSync,
    setLiveRoutingAssignments,
    setLiveStructuredPlan,
    setLiveTotalCatalog,
    setLiveComplexity,
    agents,
  });
  const {
    handleCancelAll, handleCancelAgent, handleSendLiveNote,
    handleTogglePause,
  } = createLiveControlHandlers({
    userCancelledRef,
    activeRunId,
    activeRunIdRef,
    abortRef,
    setRunning,
    onBusyChange,
    onStatusMessage,
    liveNoteDraft,
    setLiveNoteDraft,
    onAlert,
    running,
    paused,
    setPaused,
  });
  const executionCards: GlobalAgentExecution[] = useMemo(() => {
    const liveList = Object.values(liveExecutions);
    const rawList =
      running || liveList.length > 0
        ? liveList
        : displayedHistoryRun && displayedHistoryRun.rounds.length > 0
          ? displayedHistoryRun.rounds[displayedHistoryRun.rounds.length - 1]
              .executions
          : [];
    const seen = new Set<string>();
    const deduped = rawList.filter((item) => {
      if (!item?.agentId || seen.has(item.agentId)) return false;
      seen.add(item.agentId);
      return true;
    });
    return sortAgentExecutionsByLiveStatus(deduped);
  }, [liveExecutions, running, displayedHistoryRun]);

  const displayedSynthesis =
    liveSynthesis || displayedHistoryRun?.finalSynthesis || '';
  const displayedPlan =
    livePlan ||
    displayedHistoryRun?.rounds[displayedHistoryRun.rounds.length - 1]
      ?.orchestratorPlan ||
    '';

  const displayedRunId = activeRunId || displayedHistoryRun?.id || '';
  const effectiveEngineering: EngineeringRunExtension | null =
    liveEngineering || displayedHistoryRun?.engineering || null;
  const effectiveRoutingAssignments: RoutingAssignment[] =
    liveRoutingAssignments.length > 0
      ? liveRoutingAssignments
      : displayedHistoryRun?.routingAssignments || [];
  const effectiveStructuredPlan: StructuredExecutionPlan | null =
    liveStructuredPlan || displayedHistoryRun?.structuredPlan || null;
  const effectiveTeamAdaptations: TeamAdaptationEvent[] = useMemo(
    () =>
      dedupeTeamAdaptations(
        liveTeamAdaptations.length > 0
          ? liveTeamAdaptations
          : displayedHistoryRun?.teamAdaptations || []
      ),
    [liveTeamAdaptations, displayedHistoryRun?.teamAdaptations]
  );
  const effectiveTotalCatalog =
    liveTotalCatalog || displayedHistoryRun?.totalCatalogAgents || agents.length;
  const overallProgressPct = useMemo(() => {
    if (executionCards.length === 0) return 0;
    const sum = executionCards.reduce(
      (acc, c) =>
        acc +
        (c.status === 'completed' || c.status === 'error' || c.status === 'cancelled'
          ? 100
          : c.progress || 0),
      0
    );
    return Math.round(sum / executionCards.length);
  }, [executionCards]);
  const effectiveTouchedFiles = useMemo(
    () =>
      Array.from(
        new Set(
          liveTouchedFiles.length > 0
            ? liveTouchedFiles
            : displayedHistoryRun?.touchedFiles || []
        )
      ),
    [liveTouchedFiles, displayedHistoryRun?.touchedFiles]
  );
  const hasExtractableCode = useMemo(() => {
    if (displayedSynthesis.includes('```')) return true;
    return executionCards.some((ex) => (ex.output || '').includes('```'));
  }, [displayedSynthesis, executionCards]);

  const effectiveTelemetry: RunTelemetrySnapshot | null =
    liveTelemetry || displayedHistoryRun?.telemetry || fetchedHistoryTelemetry || null;

  const effectiveProjectLifecycle: ProjectLifecycleSnapshot | null =
    liveProjectLifecycle || displayedHistoryRun?.projectMeta || null;

  const resolvedRunProjectPath =
    liveRunProjectPath ||
    boundProjectPath ||
    effectiveProjectLifecycle?.path ||
    displayedHistoryRun?.projectPath ||
    effectiveEngineering?.validationSummary?.projectPath ||
    '';

  const loadInlineLivePreview = createLoadInlineLivePreview({
    resolvedRunProjectPath,
    setInlinePreviewOpen,
    setInlinePreviewLoading,
    setInlinePreviewError,
    setInlinePreviewRuntimeErrors,
    effectiveEngineering,
    setInlinePreviewUrl,
    inlinePreviewNonceRef,
  });
  const consumeGlobalRunStream = createConsumeGlobalRunStream({
    userCancelledRef,
    activeRunIdRef,
    setLiveRunProjectPath,
    onRefreshWorkspace,
    boundProjectId,
    setProjectContinuity,
    setLiveProjectLifecycle,
    setActiveRunId,
    setLiveTelemetry,
    telemetryAnchorRef,
    setLiveElapsedMs,
    setLiveStageId,
    setLiveStageLabel,
    setCurrentPhase,
    setCompletedPhases,
    setPaused,
    onStatusMessage,
    setLiveRoutingAssignments,
    setLiveTotalCatalog,
    setLiveComplexity,
    setLiveExecutions,
    agents,
    setCurrentRoundNum,
    setLivePlan,
    setLiveStructuredPlan,
    setLiveTeamAdaptations,
    setLiveRecoveryLog,
    setLiveTouchedFiles,
    setLiveSupervisorEvents,
    setLastCheckpointInfo,
    setLiveInterruptionInfo,
    setLiveContradictions,
    refreshUsageSnapshot,
    setLiveNotes,
    setLiveSynthesis,
    setContextNotice,
    setLiveEngineering,
    setBusMessages,
    setSelectedHistoryRunId,
    boundProjectPath,
    loadInlineLivePreview,
    onSyncProjectUpsert,
    setContextOverflow,
    lastEventIdRef,
  });

  const handleRunGlobalChat = createHandleRunGlobalChat({
    instruction,
    onAlert,
    effectiveSelectionScope,
    selectedAgentIds,
    availableProviders,
    boundProjectId,
    boundProjectPath,
    boundProjectName,
    activeSession,
    sessionMatchedProject,
    displayedHistoryRun,
    projectBindingMode,
    normalizedOwnerUid,
    knownProjectIdentities,
    setClarificationPendingInstruction,
    allowWorkspaceWrite,
    manualReadOnlyLock,
    setAllowWorkspaceWrite,
    abortRef,
    setRunning,
    setPaused,
    setContextNotice,
    setContextOverflow,
    setLiveElapsedMs,
    setLiveTelemetry,
    setFetchedHistoryTelemetry,
    setLiveStageId,
    setLiveStageLabel,
    telemetryAnchorRef,
    setCurrentPhase,
    setCompletedPhases,
    setLiveEngineering,
    setBusMessages,
    onBusyChange,
    setLivePlan,
    setLiveStructuredPlan,
    setLiveTeamAdaptations,
    setLiveTotalCatalog,
    agents,
    setLiveRoutingAssignments,
    setLiveComplexity,
    setLiveRecoveryLog,
    setLiveSupervisorEvents,
    setLastCheckpointInfo,
    setLiveInterruptionInfo,
    setLiveTouchedFiles,
    setLiveRunProjectPath,
    setLiveProjectLifecycle,
    setInlinePreviewOpen,
    setInlinePreviewUrl,
    setInlinePreviewError,
    setInlinePreviewRuntimeErrors,
    setLiveSynthesis,
    setLiveContradictions,
    setLiveNotes,
    setCurrentRoundNum,
    setActiveRunId,
    onStatusMessage,
    enabledAgents,
    coordinationMode,
    manualOverrides,
    unlockedProviders,
    setLiveExecutions,
    sessions,
    mode,
    routingProfile,
    buildManualOverridesArray,
    maxRounds,
    orchestratorProvider,
    allowPaid,
    uploadedAttachments,
    selectedDocumentIds,
    memoryScopes,
    runMode,
    getSavedProvidersForSync,
    consumeGlobalRunStream,
    onRefreshSessions,
    onRefreshTasks,
    refreshUsageSnapshot,
  });

  const {
    handleSelectSession, handleCreateSession, handleOpenNewProjectModal,
    handleConfirmCreateNewProject, handleResetGlobalChat, handleOpenSelectProjectModal,
    handleSelectProjectForUpdate, handleUniversalOneClickCreate, handleVerifyContinuityIntegrity,
    handleResumePendingContinuityWork, handleDeleteSession, handleRetryProjectBackup,
  } = createProjectHandlers({
    running,
    autoBusy,
    invalidateAutonomousPlan,
    setServerCanonicalProjectRoot,
    setAutoError,
    setActiveSessionId,
    setMode,
    setMaxRounds,
    setSelectedAgentIds,
    clearOperationalUiState,
    setSelectedHistoryRunId,
    setLoadedProjectInfo,
    onPrompt,
    sessions,
    mode,
    maxRounds,
    allowPaid,
    selectedAgentIds,
    onRefreshSessions,
    onAlert,
    instruction,
    setNewProjectNameDraft,
    setNewProjectDescDraft,
    setNewProjectTypeDraft,
    setNewProjectStackDraft,
    setNewProjectModalOpen,
    newProjectNameDraft,
    setCreatingProjectBusy,
    setCreatingProjectStep,
    setCreatingProjectError,
    setCreatedProjectBackupRetryId,
    createdProjectBackupRetryId,
    newProjectStackDraft,
    newProjectDescDraft,
    newProjectTypeDraft,
    onSyncProjectUpsert,
    onRefreshWorkspace,
    onRefreshTasks,
    activeSessionIdRef,
    setProjectContinuity,
    setAllowWorkspaceWrite,
    setManualReadOnlyLock,
    clarificationPendingInstruction,
    setClarificationPendingInstruction,
    onStatusMessage,
    handleRunGlobalChat,
    resettingSessionBusy,
    activeSession,
    setResettingSessionBusy,
    onConfirm,
    abortRef,
    userCancelledRef,
    setRunning,
    setPaused,
    onBusyChange,
    setSelectProjectSearch,
    setSelectProjectModalOpen,
    selectingProjectBusy,
    boundProjectId,
    boundProjectName,
    setSelectingProjectBusy,
    setContinuityIntegrity,
    universalQuickCreating,
    setUniversalQuickCreating,
    continuityBusy,
    setContinuityBusy,
    boundProjectPath,
    projectContinuity,
  });
  useGlobalChatRunEffects({
    abortRef,
    activeSessionIdRef,
    currentPlanContextRef,
    userCancelledRef,
    activeRunIdRef,
    lastEventIdRef,
    setActiveRunId,
    setRunning,
    setPaused,
    onBusyChange,
    onStatusMessage,
    consumeGlobalRunStream,
    onRefreshSessions,
    onRefreshTasks,
    refreshUsageSnapshot,
    inlinePreviewNonceRef,
    setInlinePreviewRuntimeErrors,
    displayedRunId,
    running,
    setBusMessages,
    liveTelemetry,
    displayedHistoryRun,
    setFetchedHistoryTelemetry,
  });
  const handleRunDecision = async (decision: 'approved' | 'rejected') => {
    if (!displayedRunId) return;
    if (displayedHistoryRun) {
      const ctxCheck = validateIdentityMatch(
        {
          ownerUid: normalizedOwnerUid,
          sessionId: activeSession?.id || '',
          projectId: displayedHistoryRun.projectId || boundProjectId,
          projectPath: displayedHistoryRun.projectPath || boundProjectPath,
          runId: displayedHistoryRun.id,
        },
        {
          ...currentPlanContextRef.current,
          runId: displayedHistoryRun.id,
        },
        { kindLabel: 'La ejecución seleccionada' }
      );
      if (!ctxCheck.ok) {
        await onAlert('Decisión bloqueada', ctxCheck.message);
        return;
      }
    }
    try {
      const res = await apiFetch(
        `/api/global-chat/runs/${encodeURIComponent(displayedRunId)}/decision`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            sessionId: activeSession?.id || undefined,
            projectId: boundProjectId || undefined,
            projectPath: boundProjectPath || undefined,
          }),
        }
      );
      const data = await readJsonResponse<{ run: GlobalChatRun }>(
        res,
        'No se pudo registrar decisión.'
      );
      if (data.run?.engineering) {
        setLiveEngineering(data.run.engineering);
      }
      await onRefreshSessions();
      onStatusMessage(
        decision === 'approved'
          ? 'Ejecución aprobada por operador'
          : 'Ejecución rechazada por operador'
      );
    } catch (err: unknown) {
      await onAlert('Decisión', err instanceof Error ? err.message : String(err));
    }
  };

  const {
    handleDownloadReport, handleRunInlineWorkflow, handleQuickQualityGates,
    handleQuickSecurityAudit, handleApplyRunToLiveStudio, handleResumeCheckpoint,
    handleRunSupervisorDiagnosis, handleSaveSynthesisToMemory,
  } = createOpsHandlers({
    displayedRunId,
    onStatusMessage,
    onAlert,
    selectedWorkflowId,
    opsBusy,
    running,
    workflowCatalog,
    allowWorkspaceWrite,
    instruction,
    boundProjectPath,
    boundProjectId,
    normalizedOwnerUid,
    activeSession,
    knownProjectIdentities,
    setOpsBusy,
    setInlineOpsResult,
    onRefreshWorkspace,
    applyingToLiveStudio,
    displayedHistoryRun,
    setApplyingToLiveStudio,
    setLiveTouchedFiles,
    onRefreshSessions,
    onOpenLiveStudio,
    currentPlanContextRef,
    onConfirm,
    abortRef,
    setRunning,
    onBusyChange,
    allowPaid,
    getSavedProvidersForSync,
    userCancelledRef,
    activeRunIdRef,
    lastEventIdRef,
    consumeGlobalRunStream,
    onRefreshTasks,
    repairingIncident,
    setRepairingIncident,
    resolvedRunProjectPath,
    setLiveSupervisorEvents,
    displayedSynthesis,
    onPrompt,
    onReviewApplyDiff: (files) =>
      new Promise<AcceptedApplyFile[] | null>((resolve) =>
        setApplyDiffReview({ files, resolve })
      ),
  });
  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Top Bar: Project Isolation Actions, Active Indicators & Controls */}
      <div className="surface-panel min-w-0 border-b px-4 py-2.5">
        {/* Row 1: Primary Project & Session Actions + Active Indicators */}
        <TopBarProjectRow
          running={running}
          creatingProjectBusy={creatingProjectBusy}
          handleOpenNewProjectModal={handleOpenNewProjectModal}
          resettingSessionBusy={resettingSessionBusy}
          handleResetGlobalChat={handleResetGlobalChat}
          selectingProjectBusy={selectingProjectBusy}
          handleOpenSelectProjectModal={handleOpenSelectProjectModal}
          boundProjectId={boundProjectId}
          boundProjectPath={boundProjectPath}
          boundProjectName={boundProjectName}
          projectBindingMode={projectBindingMode}
          activeSession={activeSession}
        />

        <TopBarSessionRow
          activeSession={activeSession}
          running={running}
          sessions={sessions}
          handleSelectSession={handleSelectSession}
          handleCreateSession={handleCreateSession}
          handleDeleteSession={handleDeleteSession}
          setCoordinationMode={setCoordinationMode}
          coordinationMode={coordinationMode}
          mode={mode}
          setMode={setMode}
          allowWorkspaceWrite={allowWorkspaceWrite}
          setAllowWorkspaceWrite={setAllowWorkspaceWrite}
          setManualReadOnlyLock={setManualReadOnlyLock}
          allowPaid={allowPaid}
          setAllowPaid={setAllowPaid}
          onOpenMemoryManager={onOpenMemoryManager}
          boundProjectPath={boundProjectPath}
          onOpenLiveStudio={onOpenLiveStudio}
          resolvedRunProjectPath={resolvedRunProjectPath}
          setShowAdvancedControls={setShowAdvancedControls}
          showAdvancedControls={showAdvancedControls}
        />

        {showAdvancedControls && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[12px]">
            {mode !== 'parallel' && (
              <select
                value={Math.max(1, Math.min(5, maxRounds || 1))}
                disabled={running}
                onChange={(e) => setMaxRounds(Math.max(1, Math.min(5, Number(e.target.value) || 1)))}
                aria-label="Número máximo de rondas"
                className="field-input tabular-nums py-1 text-[12px]"
              >
                <option value={1}>1 ronda</option>
                <option value={2}>2 rondas</option>
                <option value={3}>3 rondas</option>
                <option value={4}>4 rondas</option>
                <option value={5}>5 rondas</option>
              </select>
            )}

            <AdvancedControlsRest
              routingProfile={routingProfile}
              running={running}
              setRoutingProfile={setRoutingProfile}
              workflowCatalog={workflowCatalog}
              selectedWorkflowId={selectedWorkflowId}
              opsBusy={opsBusy}
              setSelectedWorkflowId={setSelectedWorkflowId}
              setMode={setMode}
              instruction={instruction}
              handleInstructionChange={handleInstructionChange}
              onStatusMessage={onStatusMessage}
              handleRunInlineWorkflow={handleRunInlineWorkflow}
              orchestratorProvider={orchestratorProvider}
              setOrchestratorProvider={setOrchestratorProvider}
              availableProviders={availableProviders}
              handleQuickQualityGates={handleQuickQualityGates}
              handleQuickSecurityAudit={handleQuickSecurityAudit}
            />
          </div>
        )}
      </div>

      <InlineOpsResultBanner
        inlineOpsResult={inlineOpsResult}
        setInlineOpsResult={setInlineOpsResult}
      />

      {/* Main Scrollable Operations Workspace */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="mx-auto max-w-[1550px] space-y-4">
          {/* A. Instruction Center + Agent Selector */}
          <section className="glass-card rounded-xl p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              {/* Left: Instruction Composer */}
              <div className="min-w-0 space-y-3">
                <ComposerTop
                  boundProjectName={boundProjectName}
                  boundProjectId={boundProjectId}
                  loadedProjectInfo={loadedProjectInfo}
                  running={running}
                  allowWorkspaceWrite={allowWorkspaceWrite}
                  setAllowWorkspaceWrite={setAllowWorkspaceWrite}
                  setManualReadOnlyLock={setManualReadOnlyLock}
                  memoryScopes={memoryScopes}
                  toggleMemoryScope={toggleMemoryScope}
                  liveStudioSyncCtx={liveStudioSyncCtx}
                  handleInstructionChange={handleInstructionChange}
                  onStatusMessage={onStatusMessage}
                  onOpenLiveStudio={onOpenLiveStudio}
                  boundProjectPath={boundProjectPath}
                  projectContinuity={projectContinuity}
                  continuityIntegrity={continuityIntegrity}
                  handleResumePendingContinuityWork={handleResumePendingContinuityWork}
                  continuityBusy={continuityBusy}
                  handleVerifyContinuityIntegrity={handleVerifyContinuityIntegrity}
                  instruction={instruction}
                  handleRunGlobalChat={handleRunGlobalChat}
                  fileInputRef={fileInputRef}
                  handleUploadFiles={handleUploadFiles}
                  uploadedAttachments={uploadedAttachments}
                  selectedDocumentIds={selectedDocumentIds}
                  setUploadedAttachments={setUploadedAttachments}
                  documents={documents}
                  setSelectedDocumentIds={setSelectedDocumentIds}
                  showDocsDrawer={showDocsDrawer}
                  contextOverflow={contextOverflow}
                  contextNotice={contextNotice}
                  runMode={runMode}
                  setRunMode={setRunMode}
                  runModeDetection={runModeDetection}
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ComposerActionsLeft
                    running={running}
                    uploading={uploading}
                    fileInputRef={fileInputRef}
                    documents={documents}
                    setShowDocsDrawer={setShowDocsDrawer}
                    activeSession={activeSession}
                    displayedHistoryRun={displayedHistoryRun}
                    setSelectedHistoryRunId={setSelectedHistoryRunId}
                    setLiveExecutions={setLiveExecutions}
                    setLiveTelemetry={setLiveTelemetry}
                    setFetchedHistoryTelemetry={setFetchedHistoryTelemetry}
                    setLiveSynthesis={setLiveSynthesis}
                    setLivePlan={setLivePlan}
                  />

                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                    {running && (
                      <>
                        <button
                          type="button"
                          onClick={handleTogglePause}
                          className="btn-base py-1.5 text-[12px] text-amber-200"
                        >
                          {paused ? <Play size={12} /> : <Pause size={12} />}
                          <span>{paused ? 'Reanudar' : 'Pausar'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelAll}
                          className="btn-base btn-danger py-1.5 text-[12px]"
                        >
                          <Square size={12} />
                          <span>Cancelar todo</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={running || autoBusy !== null || !instruction.trim()}
                      onClick={async () => {
                        const text = instruction.trim();
                        if (!text) return;
                        const bindingSnapshot = { ...currentPlanContextRef.current };
                        planAbortRef.current?.abort();
                        const req = autonomousPlanStateRef.current.beginRequest(
                          text,
                          bindingSnapshot
                        );
                        const controller = new AbortController();
                        planAbortRef.current = controller;
                        const seq = ++planRequestSeqRef.current;
                        req.signal.addEventListener('abort', () => controller.abort(), { once: true });
                        setAutoBusy('plan');
                        setAutoError('');
                        setAutoResult(null);
                        try {
                          const res = await apiFetch('/api/global-chat/autonomous-plan', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              instruction: text,
                              sessionId: bindingSnapshot.sessionId || undefined,
                              projectId: bindingSnapshot.projectId || undefined,
                              projectPath: bindingSnapshot.projectPath || undefined,
                              operationIntent: projectBindingMode,
                            }),
                            signal: controller.signal,
                          });
                          const data = await readJsonResponse<{
                            ok?: boolean;
                            analysis?: typeof autoPlan;
                            executionContext?: PlanContextBinding;
                            error?: string;
                          }>(res);
                          if (
                            controller.signal.aborted ||
                            seq !== planRequestSeqRef.current ||
                            text !== instructionRef.current.trim() ||
                            !validateIdentityMatch(bindingSnapshot, currentPlanContextRef.current, {
                              kindLabel: 'La solicitud de planificación',
                            }).ok
                          ) {
                            return;
                          }
                          if (!res.ok || !data?.analysis) {
                            setAutoError(data?.error || 'No se pudo analizar el plan autónomo.');
                          } else {
                            const committed = autonomousPlanStateRef.current.commitResponse(
                              req.seq,
                              req.instructionSnapshot,
                              instructionRef.current,
                              data.analysis,
                              undefined,
                              req.bindingSnapshot,
                              currentPlanContextRef.current,
                              data.executionContext
                            );
                            if (committed) {
                              if (committed.canonicalProjectRoot) {
                                setServerCanonicalProjectRoot(committed.canonicalProjectRoot);
                              }
                              setAutoPlan(committed.analysis);
                              setBoundAutoPlan(committed);
                            } else {
                              setAutoError(
                                'El contexto devuelto por el servidor no coincide con el usuario, proyecto o sesión activa. Plan descartado por seguridad.'
                              );
                            }
                          }
                        } catch (err) {
                          if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
                            return;
                          }
                          if (seq === planRequestSeqRef.current) {
                            setAutoError(err instanceof Error ? err.message : String(err));
                          }
                        } finally {
                          if (seq === planRequestSeqRef.current) {
                            planAbortRef.current = null;
                            setAutoBusy(null);
                          }
                        }
                      }}
                      className="btn-base py-1.5 text-[12px] text-cyan-200 border-cyan-500/30 hover:border-cyan-400/60"
                      title="Solo planificar (no ejecuta cambios): analiza motores, agentes, skills y riesgo"
                    >
                      {autoBusy === 'plan' ? <Loader2 size={13} className="animate-spin" /> : <Cpu size={13} />}
                      <span>Planificar</span>
                    </button>
                    <button
                      type="button"
                      disabled={running || autoBusy !== null || !instruction.trim()}
                      onClick={async () => {
                        const text = instruction.trim();
                        if (!text) return;
                        const bindingSnapshot = { ...currentPlanContextRef.current };
                        const requiresMutation =
                          autoPlan !== null && autoPlan.isReadOnly === false;
                        const coherence = validateContextCoherence(bindingSnapshot, {
                          requiresMutation,
                          knownProjects: knownProjectIdentities,
                        });
                        if (!coherence.ok) {
                          setAutoError(coherence.message);
                          return;
                        }
                        let validatedPlan: BoundAutonomousPlan<NonNullable<typeof autoPlan>> | null = null;
                        if (autoPlan || boundAutoPlan) {
                          const check = autonomousPlanStateRef.current.validateForExecution(
                            text,
                            boundAutoPlan?.planId,
                            bindingSnapshot,
                            {
                              requiresMutation,
                              knownProjects: knownProjectIdentities,
                            }
                          );
                          if (!check.ok) {
                            invalidateAutonomousPlan(true);
                            setAutoError(check.message);
                            return;
                          }
                          validatedPlan = check.plan;
                        }
                        setAutoBusy('execute');
                        setAutoError('');
                        try {
                          const res = await apiFetch('/api/global-chat/autonomous-execute', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              instruction: text,
                              sessionId: bindingSnapshot.sessionId || undefined,
                              projectId: bindingSnapshot.projectId || undefined,
                              projectPath: bindingSnapshot.projectPath || undefined,
                              canonicalProjectRoot:
                                validatedPlan?.canonicalProjectRoot ||
                                bindingSnapshot.canonicalProjectRoot ||
                                undefined,
                              operationIntent: projectBindingMode,
                              ...(validatedPlan?.projectId
                                ? { plannedProjectId: validatedPlan.projectId }
                                : {}),
                              ...(validatedPlan?.projectPath
                                ? { plannedProjectPath: validatedPlan.projectPath }
                                : {}),
                              ...(validatedPlan?.sessionId
                                ? { plannedSessionId: validatedPlan.sessionId }
                                : {}),
                              ...(validatedPlan?.runId
                                ? { plannedRunId: validatedPlan.runId }
                                : {}),
                              ...(validatedPlan?.executionId
                                ? { plannedExecutionId: validatedPlan.executionId }
                                : {}),
                              ...(validatedPlan?.analysis.selectedAgentIds?.length
                                ? { plannedAgentIds: validatedPlan.analysis.selectedAgentIds }
                                : {}),
                              ...(validatedPlan?.analysis.selectedSkillIds?.length
                                ? { plannedSkillIds: validatedPlan.analysis.selectedSkillIds }
                                : {}),
                              ...(validatedPlan?.planId
                                ? { planId: validatedPlan.planId }
                                : {}),
                            }),
                          });
                          const data = await readJsonResponse<NonNullable<typeof autoResult> & { error?: string }>(res);
                          const stillSameContext = validateIdentityMatch(
                            bindingSnapshot,
                            currentPlanContextRef.current,
                            { kindLabel: 'La ejecución' }
                          ).ok;
                          if (text !== instructionRef.current.trim() || !stillSameContext) {
                            return;
                          }
                          if (!data?.taskId) {
                            setAutoError(data?.error || 'La ejecución autónoma no devolvió resultado.');
                          } else {
                            if (data.pendingApprovalId && data.status === 'WAITING_APPROVAL') {
                              autonomousPlanStateRef.current.updateActivePlanApproval(
                                data.pendingApprovalId,
                                bindingSnapshot,
                                {
                                  expectedPlanId: validatedPlan?.planId,
                                  runId: data.runId,
                                  executionId: data.executionId,
                                }
                              );
                            }
                            setAutoResult(data);
                          }
                        } catch (err) {
                          setAutoError(err instanceof Error ? err.message : String(err));
                        } finally {
                          setAutoBusy(null);
                        }
                      }}
                      className="btn-base py-1.5 text-[12px] text-emerald-200 border-emerald-500/35 hover:border-emerald-400/60"
                      title="Ejecutar el plan autónomo con los agentes y skills seleccionados"
                    >
                      {autoBusy === 'execute' ? <Loader2 size={13} className="animate-spin" /> : <Wrench size={13} />}
                      <span>Ejecutar autónomo</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        running ||
                        (effectiveSelectionScope === 'selected' &&
                          selectedAgentIds.length === 0)
                      }
                      onClick={() => handleRunGlobalChat()}
                      className="btn-base btn-primary shrink-0 whitespace-nowrap py-1.5 text-[12px]"
                    >
                      {running ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          <span>{`Ronda ${currentRoundNum} (${overallProgressPct}%)`}</span>
                        </>
                      ) : effectiveSelectionScope === 'catalog' ? (
                        <>
                          <Play size={13} />
                          <span>{`Ejecutar (Auto · ${enabledAgents.length})`}</span>
                        </>
                      ) : (
                        <>
                          <Play size={13} />
                          <span>{`Ejecutar (${selectedAgentIds.length})`}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {(autoError || autoPlan || autoResult) && (
                  <div className="mt-2 rounded-lg border border-cyan-500/25 bg-slate-950/70 p-3 text-[12px] text-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-cyan-200">
                        <Cpu size={14} className="text-cyan-400" />
                        <span>Autonomous Control 3.0</span>
                        {autoResult && (() => {
                          const effectiveUnified =
                            autoResult.unifiedState
                              ? normalizePipelineState(autoResult.unifiedState, {
                                  verified: autoResult.verified,
                                  simulated: autoResult.simulated,
                                })
                              : normalizePipelineState(autoResult.status, {
                                  verified: autoResult.verified,
                                  simulated: autoResult.simulated,
                                });
                          return (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${getPipelineStateClasses(
                                effectiveUnified,
                                {
                                  verified: autoResult.verified,
                                  simulated: autoResult.simulated,
                                  withBorder: false,
                                }
                              )}`}
                            >
                              {effectiveUnified}
                            </span>
                          );
                        })()}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAutoError('');
                          invalidateAutonomousPlan(false);
                          setAutoResult(null);
                        }}
                        className="text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        Cerrar
                      </button>
                    </div>

                    {workspaceProjectDrifted && (
                      <div className="flex items-center gap-1.5 rounded border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                        <ShieldAlert size={13} className="shrink-0" />
                        <span>
                          El workspace global cambió de proyecto ({workspaceActiveProjectId || workspaceActiveProjectPath}). Esta sesión permanece aislada en <strong>{boundProjectId || boundProjectPath}</strong>.
                        </span>
                      </div>
                    )}

                    {autoError && (
                      <div className="flex items-center gap-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-rose-200">
                        <AlertTriangle size={13} />
                        <span>{autoError}</span>
                      </div>
                    )}

                    {autoPlan && (
                      <div className="rounded border border-[var(--border-hairline)] bg-slate-900/60 p-2 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                          <span className="font-medium text-cyan-300">Plan:</span>
                          <span>Motores: {autoPlan.engines.join(', ') || 'conversacional'}</span>
                          <span>· Riesgo: {autoPlan.riskLevel}</span>
                          {autoPlan.intentClassification && (
                            <span className="text-sky-300">· {autoPlan.intentClassification}</span>
                          )}
                          {autoPlan.isReadOnly && (
                            <span className="text-cyan-300">· Solo lectura</span>
                          )}
                          {autoPlan.permissionCategory && (
                            <span className="font-mono text-violet-300">· {autoPlan.permissionCategory}</span>
                          )}
                          <span>· Agentes: {autoPlan.selectedAgentIds.length}</span>
                          <span>· Skills: {autoPlan.selectedSkillIds.length}</span>
                          {autoPlan.requiresApproval && (
                            <span className="text-amber-300 flex items-center gap-1">
                              <ShieldAlert size={11} /> Requiere aprobación
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400">{autoPlan.rationale}</p>
                      </div>
                    )}

                    {autoResult && (
                      <div className="space-y-2">
                        <AutoResultSummary
                          autoResult={autoResult}
                        />

                        {autoResult.pendingApprovalId && autoResult.status === 'WAITING_APPROVAL' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/35 bg-amber-500/10 px-2.5 py-2">
                            <div className="flex items-center gap-1.5 text-[11px] text-amber-200">
                              <ShieldCheck size={13} />
                              <span>Aprobación pendiente: <code className="font-mono">{autoResult.pendingApprovalId}</code></span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={autoBusy !== null}
                                onClick={async () => {
                                  const apprId = autoResult.pendingApprovalId;
                                  if (!apprId) return;
                                  const bindingSnapshot = { ...currentPlanContextRef.current };
                                  const matchedBoundPlan =
                                    boundAutoPlan &&
                                    boundAutoPlan.instructionSnapshot === autoResult.instruction.trim() &&
                                    validateIdentityMatch(boundAutoPlan, bindingSnapshot, {
                                      kindLabel: 'El plan vinculado',
                                    }).ok
                                      ? boundAutoPlan
                                      : null;
                                  const apprCheck = validateApprovalContextMatch(
                                    {
                                      approvalId: apprId,
                                      ownerUid: autoResult.ownerUid || normalizedOwnerUid,
                                      projectId: autoResult.projectId,
                                      projectPath: autoResult.projectPath,
                                      canonicalProjectRoot: autoResult.canonicalProjectRoot,
                                      sessionId: autoResult.sessionId,
                                      runId: autoResult.runId,
                                      executionId: autoResult.executionId,
                                      instruction: autoResult.instruction,
                                    },
                                    {
                                      ...bindingSnapshot,
                                      runId: autoResult.runId || undefined,
                                      executionId: autoResult.executionId || undefined,
                                    },
                                    {
                                      expectedInstruction: instructionRef.current,
                                      expectedPlan: matchedBoundPlan,
                                      knownProjects: knownProjectIdentities,
                                    }
                                  );
                                  if (!apprCheck.ok) {
                                    invalidateAutonomousPlan(true);
                                    setAutoError(apprCheck.message);
                                    return;
                                  }
                                  setAutoBusy('approve');
                                  setAutoError('');
                                  try {
                                    const res = await apiFetch(
                                      `/api/autonomous/approvals/${encodeURIComponent(apprId)}/resolve`,
                                      {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ decision: 'approved' }),
                                      }
                                    );
                                    await readJsonResponse(res, 'No se pudo aprobar la solicitud.');
                                    const postApproveMatch = validateIdentityMatch(
                                      bindingSnapshot,
                                      currentPlanContextRef.current,
                                      { kindLabel: 'La aprobación' }
                                    );
                                    if (
                                      !postApproveMatch.ok ||
                                      autoResult.instruction.trim() !== instructionRef.current.trim()
                                    ) {
                                      invalidateAutonomousPlan(true);
                                      setAutoError(
                                        'El contexto o la solicitud cambió durante la aprobación. Ejecución bloqueada.'
                                      );
                                      return;
                                    }
                                    const execRes = await apiFetch('/api/global-chat/autonomous-execute', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        instruction: autoResult.instruction,
                                        approvalId: apprId,
                                        sessionId: bindingSnapshot.sessionId || undefined,
                                        projectId: bindingSnapshot.projectId || undefined,
                                        projectPath: bindingSnapshot.projectPath || undefined,
                                        canonicalProjectRoot:
                                          autoResult.canonicalProjectRoot ||
                                          bindingSnapshot.canonicalProjectRoot ||
                                          undefined,
                                        operationIntent: projectBindingMode,
                                        ...(matchedBoundPlan
                                          ? {
                                              plannedAgentIds: matchedBoundPlan.analysis.selectedAgentIds,
                                              plannedSkillIds: matchedBoundPlan.analysis.selectedSkillIds,
                                              planId: matchedBoundPlan.planId,
                                              ...(matchedBoundPlan.projectId
                                                ? { plannedProjectId: matchedBoundPlan.projectId }
                                                : {}),
                                              ...(matchedBoundPlan.projectPath
                                                ? { plannedProjectPath: matchedBoundPlan.projectPath }
                                                : {}),
                                              ...(matchedBoundPlan.sessionId
                                                ? { plannedSessionId: matchedBoundPlan.sessionId }
                                                : {}),
                                              ...(matchedBoundPlan.runId
                                                ? { plannedRunId: matchedBoundPlan.runId }
                                                : {}),
                                              ...(matchedBoundPlan.executionId
                                                ? { plannedExecutionId: matchedBoundPlan.executionId }
                                                : {}),
                                            }
                                          : {}),
                                      }),
                                    });
                                    const execData = await readJsonResponse<NonNullable<typeof autoResult>>(execRes);
                                    const stillSameAfterExec = validateIdentityMatch(
                                      bindingSnapshot,
                                      currentPlanContextRef.current,
                                      { kindLabel: 'La ejecución aprobada' }
                                    ).ok;
                                    if (stillSameAfterExec && execData?.taskId) {
                                      setAutoResult(execData);
                                    }
                                  } catch (err) {
                                    setAutoError(err instanceof Error ? err.message : String(err));
                                  } finally {
                                    setAutoBusy(null);
                                  }
                                }}
                                className="btn-base py-1 px-2.5 text-[11px] bg-emerald-500/20 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30"
                              >
                                {autoBusy === 'approve' ? <Loader2 size={11} className="animate-spin" /> : null}
                                <span>Aprobar y ejecutar</span>
                              </button>
                              <button
                                type="button"
                                disabled={autoBusy !== null}
                                onClick={async () => {
                                  const apprId = autoResult.pendingApprovalId;
                                  if (!apprId) return;
                                  const bindingSnapshot = { ...currentPlanContextRef.current };
                                  const rejectCheck = validateApprovalContextMatch(
                                    {
                                      approvalId: apprId,
                                      ownerUid: autoResult.ownerUid || normalizedOwnerUid,
                                      projectId: autoResult.projectId,
                                      projectPath: autoResult.projectPath,
                                      canonicalProjectRoot: autoResult.canonicalProjectRoot,
                                      sessionId: autoResult.sessionId,
                                      runId: autoResult.runId,
                                      executionId: autoResult.executionId,
                                    },
                                    {
                                      ...bindingSnapshot,
                                      runId: autoResult.runId || undefined,
                                      executionId: autoResult.executionId || undefined,
                                    },
                                    { knownProjects: knownProjectIdentities }
                                  );
                                  if (!rejectCheck.ok) {
                                    invalidateAutonomousPlan(true);
                                    setAutoError(rejectCheck.message);
                                    return;
                                  }
                                  setAutoBusy('approve');
                                  setAutoError('');
                                  try {
                                    const res = await apiFetch(
                                      `/api/autonomous/approvals/${encodeURIComponent(apprId)}/resolve`,
                                      {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ decision: 'rejected' }),
                                      }
                                    );
                                    await readJsonResponse(res, 'No se pudo rechazar la solicitud.');
                                    setAutoResult({
                                      ...autoResult,
                                      status: 'CANCELLED',
                                      pendingApprovalId: undefined,
                                      summary: 'Operación rechazada por el usuario.',
                                    });
                                  } catch (err) {
                                    setAutoError(err instanceof Error ? err.message : String(err));
                                  } finally {
                                    setAutoBusy(null);
                                  }
                                }}
                                className="btn-base btn-danger py-1 px-2.5 text-[11px]"
                              >
                                <span>Rechazar</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Unlimited N-Agent Selector */}
              <AgentSelectorPanel
                effectiveSelectionScope={effectiveSelectionScope}
                enabledAgents={enabledAgents}
                agents={agents}
                selectedAgentIds={selectedAgentIds}
                running={running}
                previewingRouting={previewingRouting}
                handlePreviewRouting={handlePreviewRouting}
                setSelectedAgentIds={setSelectedAgentIds}
                coordinationMode={coordinationMode}
                setSelectionScope={setSelectionScope}
                selectionScope={selectionScope}
                agentSearchFilter={agentSearchFilter}
                setAgentSearchFilter={setAgentSearchFilter}
                filteredRosterAgents={filteredRosterAgents}
                manualOverrides={manualOverrides}
                liveRoutingAssignments={liveRoutingAssignments}
                unlockedProviders={unlockedProviders}
                availableProviders={availableProviders}
                toggleAgentSelection={toggleAgentSelection}
                setEditingManualAgentId={setEditingManualAgentId}
                editingManualAgentId={editingManualAgentId}
                modelCatalog={modelCatalog}
                allowPaid={allowPaid}
                setManualOverrides={setManualOverrides}
                settings={settings}
              />
            </div>
          </section>

          <SmartRouterStrip
            liveRoutingAssignments={liveRoutingAssignments}
            coordinationMode={coordinationMode}
            liveComplexity={liveComplexity}
          />

          {/* Auto-created / Linked Project Lifecycle Visualization */}
          {effectiveProjectLifecycle && (
            <ProjectLifecycleCard
              lifecycle={effectiveProjectLifecycle}
              activeAgentsCount={executionCards.length || effectiveProjectLifecycle.activeAgentsCount}
              filesGeneratedCount={
                effectiveTouchedFiles.length || effectiveProjectLifecycle.filesGeneratedCount
              }
              onOpenInProjects={onOpenInProjects}
              onOpenLiveStudio={onOpenLiveStudio}
            />
          )}

          <OrchestratorPlanSection
            displayedPlan={displayedPlan}
            effectiveStructuredPlan={effectiveStructuredPlan}
            running={running}
            liveNotes={liveNotes}
            effectiveTotalCatalog={effectiveTotalCatalog}
            setShowStructuredPlanDetails={setShowStructuredPlanDetails}
            showStructuredPlanDetails={showStructuredPlanDetails}
            handleSendLiveNote={handleSendLiveNote}
            activeRunId={activeRunId}
            liveNoteDraft={liveNoteDraft}
            setLiveNoteDraft={setLiveNoteDraft}
            effectiveTeamAdaptations={effectiveTeamAdaptations}
          />

          <TouchedFilesSection
            effectiveTouchedFiles={effectiveTouchedFiles}
            onOpenLiveStudio={onOpenLiveStudio}
            resolvedRunProjectPath={resolvedRunProjectPath}
            running={running}
            displayedRunId={displayedRunId}
            hasExtractableCode={hasExtractableCode}
            boundProjectName={boundProjectName}
            applyingToLiveStudio={applyingToLiveStudio}
            handleApplyRunToLiveStudio={handleApplyRunToLiveStudio}
          />

          <SupervisorCheckpointStrip
            liveSupervisorEvents={liveSupervisorEvents}
            lastCheckpointInfo={lastCheckpointInfo}
            liveInterruptionInfo={liveInterruptionInfo}
            running={running}
            displayedHistoryRun={displayedHistoryRun}
            handleResumeCheckpoint={handleResumeCheckpoint}
            repairingIncident={repairingIncident}
            handleRunSupervisorDiagnosis={handleRunSupervisorDiagnosis}
            onOpenIntelligence={onOpenIntelligence}
          />

          <EngineeringOverviewSection
            running={running}
            displayedRunId={displayedRunId}
            paused={paused}
            displayedHistoryRun={displayedHistoryRun}
            executionCards={executionCards}
            effectiveTelemetry={effectiveTelemetry}
            liveElapsedMs={liveElapsedMs}
            liveStageLabel={liveStageLabel}
            effectiveEngineering={effectiveEngineering}
            handleRunDecision={handleRunDecision}
            handleDownloadReport={handleDownloadReport}
            liveStageId={liveStageId}
            currentPhase={currentPhase}
            completedPhases={completedPhases}
            busMessages={busMessages}
            effectiveTouchedFiles={effectiveTouchedFiles}
            setInspectionTab={setInspectionTab}
            inspectionTab={inspectionTab}
          />

          {inspectionTab === 'performance' && (
            <PerformancePanel
              telemetry={effectiveTelemetry}
              running={running}
              liveElapsedMs={liveElapsedMs}
              displayedRunId={displayedRunId}
            />
          )}

          <AgentsGridSection
            inspectionTab={inspectionTab}
            executionCards={executionCards}
            effectiveTotalCatalog={effectiveTotalCatalog}
            overallProgressPct={overallProgressPct}
            agents={agents}
            liveExecutions={liveExecutions}
            running={running}
            handleCancelAgent={handleCancelAgent}
            validationSummary={effectiveEngineering?.validationSummary}
          />

          <ConsensusSection
            inspectionTab={inspectionTab}
            effectiveEngineering={effectiveEngineering}
            busMessages={busMessages}
          />

          <ContextSection
            inspectionTab={inspectionTab}
            effectiveEngineering={effectiveEngineering}
          />

          <IntelligenceSection
            inspectionTab={inspectionTab}
            effectiveEngineering={effectiveEngineering}
            effectiveRoutingAssignments={effectiveRoutingAssignments}
            runtimeCapabilities={runtimeCapabilities}
            onPrompt={onPrompt}
            boundProjectPath={boundProjectPath}
            setRuntimeCapabilities={setRuntimeCapabilities}
            setCapabilityTestNote={setCapabilityTestNote}
            loadRuntimeCapabilities={loadRuntimeCapabilities}
            capabilityTestNote={capabilityTestNote}
          />

          <SynthesisDock
            displayedSynthesis={displayedSynthesis}
            liveContradictions={liveContradictions}
            onStatusMessage={onStatusMessage}
            handleSaveSynthesisToMemory={handleSaveSynthesisToMemory}
            onSendSynthesisToCodingAgent={onSendSynthesisToCodingAgent}
            running={running}
            displayedRunId={displayedRunId}
            hasExtractableCode={hasExtractableCode}
            applyingToLiveStudio={applyingToLiveStudio}
            handleApplyRunToLiveStudio={handleApplyRunToLiveStudio}
            effectiveEngineering={effectiveEngineering}
            effectiveTouchedFiles={effectiveTouchedFiles}
            inlinePreviewLoading={inlinePreviewLoading}
            inlinePreviewOpen={inlinePreviewOpen}
            inlinePreviewUrl={inlinePreviewUrl}
            setInlinePreviewOpen={setInlinePreviewOpen}
            loadInlineLivePreview={loadInlineLivePreview}
            onOpenLiveStudio={onOpenLiveStudio}
            resolvedRunProjectPath={resolvedRunProjectPath}
            inlinePreviewError={inlinePreviewError}
            inlinePreviewRuntimeErrors={inlinePreviewRuntimeErrors}
            liveTouchedFiles={liveTouchedFiles}
            displayedHistoryRun={displayedHistoryRun}
            liveRecoveryLog={liveRecoveryLog}
            onFinishPending={(pendingPaths) => {
              // Fase 18.1: relanza solo lo pendiente, sin repetir la tarea.
              void handleRunGlobalChat({
                instructionOverride: [
                  'Termina SOLO lo pendiente de la corrida anterior (Fase 18.1). No repitas la tarea entera ni toques archivos ya entregados.',
                  'Archivos faltantes/bloqueados exactos:',
                  ...pendingPaths.map((p) => `- ${p}`),
                  'Eres dueño de todos ellos en esta corrida. Verifica el contrato real en disco (props, tipos, exports, rutas, campos) antes de escribir, aplica el arreglo mínimo en cada archivo y reporta evidencia por archivo.',
                ].join('\n'),
              });
            }}
          />

          {/* D. CONSUMO Y RECURSOS DE IA */}
          <UsageResourcesPanel
            usage={usageSnapshot}
            loading={loadingUsage}
            onRefresh={refreshUsageSnapshot}
          />
        </div>
      </div>

      <NewProjectModal
        newProjectModalOpen={newProjectModalOpen}
        setNewProjectModalOpen={setNewProjectModalOpen}
        clarificationPendingInstruction={clarificationPendingInstruction}
        instruction={instruction}
        inferSmartProjectDraftFromPrompt={inferSmartProjectDraftFromPrompt}
        setNewProjectNameDraft={setNewProjectNameDraft}
        newProjectNameDraft={newProjectNameDraft}
        newProjectTypeDraft={newProjectTypeDraft}
        setNewProjectTypeDraft={setNewProjectTypeDraft}
        newProjectStackDraft={newProjectStackDraft}
        setNewProjectStackDraft={setNewProjectStackDraft}
        newProjectDescDraft={newProjectDescDraft}
        setNewProjectDescDraft={setNewProjectDescDraft}
        creatingProjectBusy={creatingProjectBusy}
        creatingProjectStep={creatingProjectStep}
        creatingProjectError={creatingProjectError}
        createdProjectBackupRetryId={createdProjectBackupRetryId}
        handleRetryProjectBackup={handleRetryProjectBackup}
        handleConfirmCreateNewProject={handleConfirmCreateNewProject}
      />

      {applyDiffReview && (
        <ApplyDiffReviewModal
          files={applyDiffReview.files}
          onCancel={() => {
            applyDiffReview.resolve(null);
            setApplyDiffReview(null);
          }}
          onConfirm={(accepted) => {
            applyDiffReview.resolve(accepted);
            setApplyDiffReview(null);
          }}
        />
      )}

      <SelectProjectModal
        selectProjectModalOpen={selectProjectModalOpen}
        setSelectProjectModalOpen={setSelectProjectModalOpen}
        selectProjectSearch={selectProjectSearch}
        setSelectProjectSearch={setSelectProjectSearch}
        selectableProjects={selectableProjects}
        boundProjectId={boundProjectId}
        selectingProjectBusy={selectingProjectBusy}
        handleSelectProjectForUpdate={handleSelectProjectForUpdate}
      />

      <ClarificationModal
        clarificationPendingInstruction={clarificationPendingInstruction}
        newProjectModalOpen={newProjectModalOpen}
        selectProjectModalOpen={selectProjectModalOpen}
        inferSmartProjectDraftFromPrompt={inferSmartProjectDraftFromPrompt}
        setClarificationPendingInstruction={setClarificationPendingInstruction}
        selectableProjects={selectableProjects}
        universalQuickCreating={universalQuickCreating}
        running={running}
        handleUniversalOneClickCreate={handleUniversalOneClickCreate}
        handleOpenNewProjectModal={handleOpenNewProjectModal}
        handleOpenSelectProjectModal={handleOpenSelectProjectModal}
        handleRunGlobalChat={handleRunGlobalChat}
      />
    </div>
  );
}
