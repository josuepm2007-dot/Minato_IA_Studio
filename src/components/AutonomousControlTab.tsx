import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Cpu,
  Globe,
  History,
  LayoutDashboard,
  Loader2,
  Monitor,
  ShieldAlert,
  Workflow,
  Wrench,
} from 'lucide-react';
import { apiFetch, readJsonResponse } from '../utils/http';
import {
  AutonomousReceiptPanel,
  type ExecutionReceiptView,
} from './AutonomousReceiptPanel';
import {
  AutonomousApprovalPanel,
  type ApprovalDetailRecord,
} from './AutonomousApprovalPanel';
import {
  AutonomousPlanLifecycleController,
  normalizePlanContextBinding,
  validateApprovalContextMatch,
  validateContextCoherence,
  validateIdentityMatch,
  validateResumeOrRetryContext,
  type PlanContextBinding,
} from '../utils/autonomousPlanState';
import {
  extractApprovalIdentity,
  sanitizeControlSegment,
  statusPillClasses,
  summarizeSsePayload,
} from './autonomous-control/helpers';
import type {
  AcpCompatibilityReport,
  ActivityEntry,
  ApprovalItem,
  AutonomousControlTabProps,
  BlockedToolView,
  BrowserStatus,
  BrowserTab,
  DashboardSnapshot,
  DesktopProbe,
  ExternalRepoAuditEntry,
  IntentPreviewAnalysis,
  LinuxWorkerStatus,
  LiveSseEventItem,
  OrganizeProposal,
  ProviderStatusInfo,
  ResourceProfile,
  SchedulerStatus,
  SelectedToolResult,
  SkillExecutionView,
  SkillLifecycleRun,
  SubTab,
  TaskRecord,
  ToolReadinessEntry,
  UniversalExecutionResult,
  WorkflowDef,
  WorkflowRun,
} from './autonomous-control/types';
import { ApprovalsListSection } from './autonomous-control/ApprovalsListSection';
import { BrowserSection } from './autonomous-control/BrowserSection';
import { ComposerHeaderSection } from './autonomous-control/ComposerHeaderSection';
import { ComputerUseSection } from './autonomous-control/ComputerUseSection';
import { DashboardEnginesSection } from './autonomous-control/DashboardEnginesSection';
import { DashboardTelemetrySection } from './autonomous-control/DashboardTelemetrySection';
import { GovernorSection } from './autonomous-control/GovernorSection';
import { HeroSection } from './autonomous-control/HeroSection';
import { LogsSection } from './autonomous-control/LogsSection';
import { ToolsSection } from './autonomous-control/ToolsSection';
import { UniversalResultSection } from './autonomous-control/UniversalResultSection';
import { WorkflowsSection } from './autonomous-control/WorkflowsSection';

export function AutonomousControlTab({
  ownerUid,
  activeProjectId,
  activeProjectPath,
  onStatusMessage,
}: AutonomousControlTabProps) {
  const normalizedOwnerUid = (ownerUid || 'local').trim() || 'local';
  const normalizedProjectId = (activeProjectId || '').trim();
  const normalizedProjectPath = (activeProjectPath || '').trim();
  const hasActiveProject = Boolean(normalizedProjectId && normalizedProjectPath);
  const controlOperationIntent: 'update_project' | 'unselected' = hasActiveProject
    ? 'update_project'
    : 'unselected';
  const controlSessionId = useMemo(
    () =>
      `autonomous-control-${sanitizeControlSegment(normalizedOwnerUid)}-${sanitizeControlSegment(normalizedProjectId || 'unscoped')}`,
    [normalizedOwnerUid, normalizedProjectId]
  );
  const [serverCanonicalProjectRoot, setServerCanonicalProjectRoot] = useState('');
  const currentControlContext = useMemo<PlanContextBinding>(
    () =>
      normalizePlanContextBinding({
        ownerUid: normalizedOwnerUid,
        projectId: normalizedProjectId || undefined,
        projectPath: normalizedProjectPath || undefined,
        canonicalProjectRoot: serverCanonicalProjectRoot || undefined,
        sessionId: controlSessionId,
      }),
    [
      normalizedOwnerUid,
      normalizedProjectId,
      normalizedProjectPath,
      serverCanonicalProjectRoot,
      controlSessionId,
    ]
  );
  const contextKey = useMemo(
    () =>
      [
        normalizedOwnerUid,
        normalizedProjectId,
        normalizedProjectPath,
        controlSessionId,
      ].join('|'),
    [normalizedOwnerUid, normalizedProjectId, normalizedProjectPath, controlSessionId]
  );
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;
  const previousOwnerRef = useRef(normalizedOwnerUid);
  const planControllerRef = useRef(new AutonomousPlanLifecycleController<IntentPreviewAnalysis>());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const receiptSectionRef = useRef<HTMLDivElement | null>(null);
  const approvalSectionRef = useRef<HTMLDivElement | null>(null);
  const taskHistorySectionRef = useRef<HTMLDivElement | null>(null);
  const sseRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [subTab, setSubTab] = useState<SubTab>('dashboard');
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [selectedApproval, setSelectedApproval] = useState<ApprovalDetailRecord | null>(null);
  const [approvalLoadingId, setApprovalLoadingId] = useState<string | null>(null);
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [approvalFilter, setApprovalFilter] = useState<'pending' | 'approved' | 'rejected' | 'expired' | 'all'>('pending');
  const [repoAudit, setRepoAudit] = useState<ExternalRepoAuditEntry[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProviderStatusInfo | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [sseEventsCount, setSseEventsCount] = useState(0);
  const [liveEvents, setLiveEvents] = useState<LiveSseEventItem[]>([]);

  const [universalInstruction, setUniversalInstruction] = useState('');
  const [universalWriteReport, setUniversalWriteReport] = useState(false);
  const [universalResult, setUniversalResult] = useState<UniversalExecutionResult | null>(null);

  // Automatic backend plan preview (intent-preview + contextual tool select)
  const [previewLoading, setPreviewLoading] = useState(false);
  const [intentPreview, setIntentPreview] = useState<IntentPreviewAnalysis | null>(null);
  const [contextualTools, setContextualTools] = useState<SelectedToolResult[]>([]);
  const [blockedContextualTools, setBlockedContextualTools] = useState<BlockedToolView[]>([]);

  // Real Execution Receipt 3.0 inspector
  const [activeReceipt, setActiveReceipt] = useState<ExecutionReceiptView | null>(null);
  const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null);

  // Tool Readiness Matrix (Dispatcher 3.0)
  const [toolReadiness, setToolReadiness] = useState<ToolReadinessEntry[]>([]);
  const [skillLifecycleRuns, setSkillLifecycleRuns] = useState<SkillLifecycleRun[]>([]);
  const [toolSelectQuery, setToolSelectQuery] = useState('');
  const [toolSelectResults, setToolSelectResults] = useState<SelectedToolResult[]>([]);
  const [toolSelectLoading, setToolSelectLoading] = useState(false);

  // Computer Use & Linux Worker
  const [desktopProbe, setDesktopProbe] = useState<DesktopProbe | null>(null);
  const [linuxWorker, setLinuxWorker] = useState<LinuxWorkerStatus | null>(null);
  const [desktopResult, setDesktopResult] = useState<string | null>(null);
  const [ptrX, setPtrX] = useState('400');
  const [ptrY, setPtrY] = useState('300');
  const [dragToX, setDragToX] = useState('650');
  const [dragToY, setDragToY] = useState('300');
  const [coordSpace, setCoordSpace] = useState<'logical' | 'physical'>('logical');
  const [verifyVisual, setVerifyVisual] = useState(false);
  const [scrollDir, setScrollDir] = useState<'up' | 'down' | 'left' | 'right'>('down');
  const [scrollAmount, setScrollAmount] = useState('3');

  // Browser Automation
  const [browserStatus, setBrowserStatus] = useState<BrowserStatus | null>(null);
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>([]);
  const [browserUrl, setBrowserUrl] = useState('https://example.com');
  const [cdpEndpointInput, setCdpEndpointInput] = useState('http://127.0.0.1:9222');
  const [wdEndpointInput, setWdEndpointInput] = useState('http://127.0.0.1:4444');
  const [selectedTabId, setSelectedTabId] = useState<string>('');
  const [actionSelector, setActionSelector] = useState('');
  const [actionText, setActionText] = useState('');
  const [browserActionResult, setBrowserActionResult] = useState<string | null>(null);
  const [researchQuery, setResearchQuery] = useState('');
  const [researchReport, setResearchReport] = useState<string | null>(null);

  // Workflows
  const [workflows, setWorkflows] = useState<WorkflowDef[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const [recording, setRecording] = useState<{
    recording: boolean;
    name?: string;
    stepCount: number;
  }>({ recording: false, stepCount: 0 });
  const [newWfName, setNewWfName] = useState('');
  const [newWfUrl, setNewWfUrl] = useState('https://example.com');
  const [orgPath, setOrgPath] = useState(normalizedProjectPath);
  const [orgProposal, setOrgProposal] = useState<{
    proposal: OrganizeProposal;
    approvalId: string;
    context: PlanContextBinding;
  } | null>(null);

  // Tool Registry
  const [toolsData, setToolsData] = useState<{
    mcpServers: Array<{
      id: string;
      name: string;
      endpointUrl: string;
      status: string;
      tools: Array<{ name: string; description?: string; readOnly: boolean }>;
    }>;
    capabilities: Array<{
      id: string;
      name: string;
      category: string;
      origin: string;
      verified: boolean;
      description: string;
    }>;
    acpAgents: Array<{
      id: string;
      name: string;
      role: string;
      domain: string;
      autonomousEngines: string[];
    }>;
    acpCompatibility?: AcpCompatibilityReport;
    skills?: Array<{ id: string; name: string; category?: string; description: string }>;
  } | null>(null);
  const [customToolName, setCustomToolName] = useState('');
  const [customToolDesc, setCustomToolDesc] = useState('');

  // Activity Logs & Task History
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [taskStatusFilter, setTaskStatusFilter] = useState<
    'all' | 'active' | 'completed' | 'partial' | 'failed' | 'cancelled'
  >('all');
  const [activityLogs, setActivityLogs] = useState<ActivityEntry[]>([]);
  const [logEngineFilter, setLogEngineFilter] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [logQueryFilter, setLogQueryFilter] = useState('');

  // Aggregated MINATO 4.6.0 real execution stats
  const [v46Stats, setV46Stats] = useState<{
    dispatchesCount: number;
    toolsReadyCount: number;
    toolsUnavailableCount: number;
    multiAgentRunsCount: number;
    simulatedRunsCount: number;
    skillRunsCount: number;
    skillsVerifiedCount: number;
    workerStage: string;
    workerDetected: boolean;
    workerRealBinaryVerified: boolean;
  } | null>(null);

  const loadDashboard = useCallback(async () => {
    const [
      dRes,
      aRes,
      rRes,
      exRes,
      maRes,
      skRes,
      wkRes,
      trRes,
      tRes,
      stRes,
    ] = await Promise.allSettled([
      apiFetch('/api/autonomous/dashboard'),
      apiFetch('/api/autonomous/approvals'),
      apiFetch('/api/autonomous/audit/repos'),
      apiFetch('/api/autonomous/tools/executions?limit=100'),
      apiFetch('/api/autonomous/multiagent/runs?limit=50'),
      apiFetch('/api/autonomous/skills/lifecycle?limit=50'),
      apiFetch('/api/autonomous/computer-use/worker-status'),
      apiFetch('/api/autonomous/tools/readiness'),
      apiFetch('/api/autonomous/tasks?limit=30'),
      apiFetch('/api/status'),
    ]);

    if (dRes.status === 'fulfilled') {
      const dJson = await readJsonResponse<{ snapshot: DashboardSnapshot }>(dRes.value);
      setSnapshot(dJson.snapshot);
    } else {
      throw dRes.reason;
    }

    if (aRes.status === 'fulfilled') {
      try {
        const aJson = await readJsonResponse<{ approvals: ApprovalItem[] }>(aRes.value);
        const list = aJson.approvals || [];
        setApprovals(list);
        setSelectedApproval((prev) => {
          if (!prev) return null;
          const updated = list.find((a) => a.id === prev.id);
          return updated ? { ...prev, ...updated } : prev;
        });
      } catch (err) {
        setApprovalError(
          err instanceof Error
            ? `No se pudieron cargar aprobaciones: ${err.message}`
            : 'No se pudieron cargar las aprobaciones pendientes.'
        );
      }
    } else {
      setApprovalError('No se pudo conectar con /api/autonomous/approvals.');
    }

    if (rRes.status === 'fulfilled') {
      try {
        const rJson = await readJsonResponse<{ repos: ExternalRepoAuditEntry[] }>(rRes.value);
        setRepoAudit(rJson.repos || []);
      } catch {
        // keep prior repos
      }
    }

    if (tRes.status === 'fulfilled') {
      try {
        const tJson = await readJsonResponse<{ tasks: TaskRecord[] }>(tRes.value);
        setTasks(tJson.tasks || []);
      } catch {
        // optional
      }
    }

    if (stRes.status === 'fulfilled') {
      try {
        const stJson = await readJsonResponse<{
          availableProviders?: string[];
          freeModeOnly?: boolean;
        }>(stRes.value);
        setProviderStatus({
          availableProviders: Array.isArray(stJson.availableProviders)
            ? stJson.availableProviders
            : [],
          freeModeOnly: Boolean(stJson.freeModeOnly),
        });
      } catch {
        // optional
      }
    }

    // Real 4.6.0 engine telemetry (no mock fallbacks)
    let dispatchesCount = 0;
    let multiAgentRunsCount = 0;
    let simulatedRunsCount = 0;
    let skillRuns: SkillLifecycleRun[] = [];
    let readinessList: ToolReadinessEntry[] = [];
    let workerInfo: LinuxWorkerStatus | null = null;

    if (exRes.status === 'fulfilled') {
      try {
        const exJson = await readJsonResponse<{ executions?: unknown[] }>(exRes.value);
        dispatchesCount = Array.isArray(exJson.executions) ? exJson.executions.length : 0;
      } catch {
        // ignore
      }
    }
    if (maRes.status === 'fulfilled') {
      try {
        const maJson = await readJsonResponse<{
          runs?: Array<{ simulated?: boolean }>;
        }>(maRes.value);
        const maRuns = Array.isArray(maJson.runs) ? maJson.runs : [];
        multiAgentRunsCount = maRuns.length;
        simulatedRunsCount = maRuns.filter((r) => r.simulated).length;
      } catch {
        // ignore
      }
    }
    if (skRes.status === 'fulfilled') {
      try {
        const skJson = await readJsonResponse<{ runs?: SkillLifecycleRun[] }>(skRes.value);
        skillRuns = Array.isArray(skJson.runs) ? skJson.runs : [];
        setSkillLifecycleRuns(skillRuns);
      } catch {
        // ignore
      }
    }
    if (trRes.status === 'fulfilled') {
      try {
        const trJson = await readJsonResponse<{ tools?: ToolReadinessEntry[] }>(trRes.value);
        readinessList = Array.isArray(trJson.tools) ? trJson.tools : [];
        setToolReadiness(readinessList);
      } catch {
        // ignore
      }
    }
    if (wkRes.status === 'fulfilled') {
      try {
        const wkJson = await readJsonResponse<{ worker?: LinuxWorkerStatus }>(wkRes.value);
        workerInfo = wkJson.worker || null;
        if (workerInfo) setLinuxWorker(workerInfo);
      } catch {
        // ignore
      }
    }

    const readyTools = readinessList.filter((t) => t.readinessState === 'READY').length;
    const unavailableTools = readinessList.filter(
      (t) => t.readinessState === 'UNAVAILABLE' || t.readinessState === 'BLOCKED'
    ).length;
    const skillsVerifiedCount = skillRuns.reduce(
      (acc, run) =>
        acc + (Array.isArray(run.records) ? run.records.filter((r) => r.verifiedUsed).length : 0),
      0
    );

    setV46Stats({
      dispatchesCount,
      toolsReadyCount: readyTools,
      toolsUnavailableCount: unavailableTools,
      multiAgentRunsCount,
      simulatedRunsCount,
      skillRunsCount: skillRuns.length,
      skillsVerifiedCount,
      workerStage: workerInfo?.stage || 'NOT_DETECTED',
      workerDetected: Boolean(workerInfo?.detected),
      workerRealBinaryVerified: Boolean(workerInfo?.isRealBinaryVerified),
    });
  }, []);

  const loadComputerUse = useCallback(async (force = false) => {
    const [res, wkRes] = await Promise.allSettled([
      apiFetch(`/api/autonomous/computer-use/probe${force ? '?force=1' : ''}`),
      apiFetch('/api/autonomous/computer-use/worker-status'),
    ]);
    if (res.status === 'fulfilled') {
      const json = await readJsonResponse<{ report: DesktopProbe }>(res.value);
      setDesktopProbe(json.report);
    } else {
      throw res.reason;
    }
    if (wkRes.status === 'fulfilled') {
      try {
        const wkJson = await readJsonResponse<{ worker?: LinuxWorkerStatus }>(wkRes.value);
        if (wkJson.worker) setLinuxWorker(wkJson.worker);
      } catch {
        // optional
      }
    }
  }, []);

  const loadBrowser = useCallback(async () => {
    const res = await apiFetch('/api/autonomous/browser/status');
    const json = await readJsonResponse<{ status: BrowserStatus; tabs: BrowserTab[] }>(res);
    setBrowserStatus(json.status);
    const nextTabs = json.tabs || [];
    setBrowserTabs(nextTabs);
    if (json.status.cdpEndpoint.url) setCdpEndpointInput(json.status.cdpEndpoint.url);
    if (json.status.firefoxWebDriver.url) setWdEndpointInput(json.status.firefoxWebDriver.url);
    setSelectedTabId((prev) =>
      prev && nextTabs.some((t) => t.id === prev) ? prev : nextTabs[0]?.id || ''
    );
  }, []);

  const loadWorkflows = useCallback(async () => {
    const [res, sRes] = await Promise.all([
      apiFetch('/api/autonomous/workflows'),
      apiFetch('/api/autonomous/workflows/scheduler'),
    ]);
    const json = await readJsonResponse<{
      workflows: WorkflowDef[];
      runs: WorkflowRun[];
      recording: { recording: boolean; name?: string; stepCount: number };
    }>(res);
    const sJson = await readJsonResponse<{ scheduler: SchedulerStatus }>(sRes);
    setWorkflows(json.workflows || []);
    setWorkflowRuns(json.runs || []);
    setRecording(json.recording || { recording: false, stepCount: 0 });
    setSchedulerStatus(sJson.scheduler || null);
  }, []);

  const loadTools = useCallback(async () => {
    const [res, trRes, skRes] = await Promise.allSettled([
      apiFetch('/api/autonomous/tools'),
      apiFetch('/api/autonomous/tools/readiness'),
      apiFetch('/api/autonomous/skills/lifecycle?limit=25'),
    ]);
    if (res.status === 'fulfilled') {
      const json = await readJsonResponse<{
        mcpServers: Array<{
          id: string;
          name: string;
          endpointUrl: string;
          status: string;
          tools: Array<{ name: string; description?: string; readOnly: boolean }>;
        }>;
        capabilities: Array<{
          id: string;
          name: string;
          category: string;
          origin: string;
          verified: boolean;
          description: string;
        }>;
        acpAgents: Array<{
          id: string;
          name: string;
          role: string;
          domain: string;
          autonomousEngines: string[];
        }>;
        acpCompatibility?: AcpCompatibilityReport;
        skills?: Array<{ id: string; name: string; category?: string; description: string }>;
      }>(res.value);
      setToolsData(json);
    } else {
      throw res.reason;
    }
    if (trRes.status === 'fulfilled') {
      try {
        const trJson = await readJsonResponse<{ tools?: ToolReadinessEntry[] }>(trRes.value);
        setToolReadiness(Array.isArray(trJson.tools) ? trJson.tools : []);
      } catch {
        // optional
      }
    }
    if (skRes.status === 'fulfilled') {
      try {
        const skJson = await readJsonResponse<{ runs?: SkillLifecycleRun[] }>(skRes.value);
        setSkillLifecycleRuns(Array.isArray(skJson.runs) ? skJson.runs : []);
      } catch {
        // optional
      }
    }
  }, []);

  const loadTasks = useCallback(
    async (opts?: { engine?: string; status?: string; q?: string }) => {
      const params = new URLSearchParams({ limit: '80' });
      const eng = opts?.engine ?? logEngineFilter;
      const st = opts?.status ?? logStatusFilter;
      const q = opts?.q ?? logQueryFilter;
      if (eng) params.set('engine', eng);
      if (st) params.set('status', st);
      if (q.trim()) params.set('q', q.trim());
      const [tRes, aRes] = await Promise.all([
        apiFetch('/api/autonomous/tasks?limit=200'),
        apiFetch(`/api/autonomous/activity?${params.toString()}`),
      ]);
      const tJson = await readJsonResponse<{ tasks: TaskRecord[] }>(tRes);
      const aJson = await readJsonResponse<{ activity: ActivityEntry[] }>(aRes);
      setTasks(tJson.tasks || []);
      setActivityLogs(aJson.activity || []);
    },
    [logEngineFilter, logStatusFilter, logQueryFilter]
  );

  const refreshActiveTab = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await loadDashboard();
      if (subTab === 'computer-use') await loadComputerUse(false);
      else if (subTab === 'browser') await loadBrowser();
      else if (subTab === 'workflows') await loadWorkflows();
      else if (subTab === 'tools') await loadTools();
      else if (subTab === 'logs') await loadTasks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [subTab, loadDashboard, loadComputerUse, loadBrowser, loadWorkflows, loadTools, loadTasks]);

  useEffect(() => {
    void refreshActiveTab();
  }, [refreshActiveTab]);

  // Strict M-001 Phase 4 reset/invalidation on owner, project, path, or session switch
  useEffect(() => {
    const ownerChanged = previousOwnerRef.current !== normalizedOwnerUid;
    previousOwnerRef.current = normalizedOwnerUid;
    planControllerRef.current.onContextChange(currentControlContext);
    setServerCanonicalProjectRoot('');
    setIntentPreview(null);
    setContextualTools([]);
    setBlockedContextualTools([]);
    setToolSelectResults([]);
    setUniversalResult(null);
    setActiveReceipt(null);
    setSelectedApproval(null);
    setOrgProposal(null);
    setApprovalError(null);
    setError(null);
    setUniversalWriteReport(false);
    setOrgPath(normalizedProjectPath);
    if (ownerChanged) {
      setApprovals([]);
      setTasks([]);
      setActivityLogs([]);
      setWorkflowRuns([]);
    }
  }, [contextKey, normalizedOwnerUid, normalizedProjectPath]);

  // Reset scroll to top smoothly when switching sub-tabs
  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    setShowScrollTop(false);
  }, [subTab]);

  // Debounced auto-preview of backend plan (agents + skills + contextual READY tools)
  useEffect(() => {
    const trimmed = universalInstruction.trim();
    planControllerRef.current.onInstructionChange(trimmed);
    if (trimmed.length < 3) {
      setIntentPreview(null);
      setContextualTools([]);
      setBlockedContextualTools([]);
      setPreviewLoading(false);
      return;
    }

    const capturedContextKey = contextKeyRef.current;
    const capturedContext = currentControlContext;
    const planReq = planControllerRef.current.beginRequest(trimmed, capturedContext);
    const controller = new AbortController();
    let cancelled = false;
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const intentRes = await apiFetch('/api/autonomous/intent-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            instruction: trimmed,
            sessionId: controlSessionId,
            ...(normalizedProjectId ? { projectId: normalizedProjectId } : {}),
            ...(normalizedProjectPath ? { projectPath: normalizedProjectPath } : {}),
          }),
        });
        const intentJson = await readJsonResponse<{
          analysis?: IntentPreviewAnalysis;
          executionContext?: PlanContextBinding;
        }>(intentRes);
        if (cancelled || contextKeyRef.current !== capturedContextKey) return;
        const analysis = intentJson.analysis || null;
        if (analysis) {
          const committed = planControllerRef.current.commitResponse(
            planReq.seq,
            planReq.instructionSnapshot,
            trimmed,
            analysis,
            undefined,
            planReq.bindingSnapshot,
            capturedContext,
            intentJson.executionContext
          );
          if (!committed) return;
          if (intentJson.executionContext?.canonicalProjectRoot) {
            setServerCanonicalProjectRoot(intentJson.executionContext.canonicalProjectRoot);
          }
        }
        setIntentPreview(analysis);

        const selRes = await apiFetch('/api/autonomous/tools/select', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            intent: trimmed,
            engines: analysis?.engines,
            maxTools: 6,
            includeUnavailable: false,
            readOnly: analysis?.isReadOnly === true,
            sessionId: controlSessionId,
            ...(normalizedProjectId ? { projectId: normalizedProjectId } : {}),
            ...(normalizedProjectPath ? { projectPath: normalizedProjectPath } : {}),
          }),
        });
        const selJson = await readJsonResponse<{
          selected?: SelectedToolResult[];
          blockedTools?: BlockedToolView[];
        }>(selRes);
        if (cancelled || contextKeyRef.current !== capturedContextKey) return;
        setContextualTools(Array.isArray(selJson.selected) ? selJson.selected : []);
        const blocked = Array.isArray(selJson.blockedTools)
          ? selJson.blockedTools
          : Array.isArray(analysis?.blockedTools)
            ? analysis.blockedTools
            : [];
        setBlockedContextualTools(blocked);
      } catch {
        // Leave preview silent if user is typing rapidly, switched context, or offline
      } finally {
        if (!cancelled && contextKeyRef.current === capturedContextKey) {
          setPreviewLoading(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    universalInstruction,
    contextKey,
    controlSessionId,
    normalizedProjectId,
    normalizedProjectPath,
  ]);

  // Authenticated SSE stream using apiFetch with coalesced refresh & live event buffer
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const seenIds = new Set<string>();
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (sseRefreshTimerRef.current) return;
      sseRefreshTimerRef.current = setTimeout(() => {
        sseRefreshTimerRef.current = null;
        if (active) {
          void loadDashboard().catch(() => {});
        }
      }, 350);
    };

    const connect = async () => {
      try {
        const res = await apiFetch('/api/autonomous/events', {
          signal: controller.signal,
          headers: { Accept: 'text/event-stream' },
        });
        if (!res.ok || !res.body || !active) {
          setSseConnected(false);
          return;
        }
        setSseConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';
          for (const block of blocks) {
            const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const ev = JSON.parse(dataLine.slice(5).trim()) as {
                eventId?: string;
                type?: string;
                timestamp?: string;
                payload?: Record<string, unknown>;
              };
              if (ev.eventId && seenIds.has(ev.eventId)) continue;
              if (ev.eventId) {
                seenIds.add(ev.eventId);
                if (seenIds.size > 250) {
                  const first = seenIds.values().next().value;
                  if (first) seenIds.delete(first);
                }
              }
              if (ev.type && ev.type !== 'heartbeat') {
                setSseEventsCount((c) => c + 1);
                setLiveEvents((prev) => [
                  {
                    eventId: ev.eventId || `${ev.type}-${Date.now()}`,
                    type: ev.type || 'event',
                    timestamp: ev.timestamp || new Date().toISOString(),
                    summary: summarizeSsePayload(ev.type || 'event', ev.payload),
                  },
                  ...prev,
                ].slice(0, 15));
                scheduleRefresh();
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      } catch {
        // aborted or disconnected
      } finally {
        if (active) {
          setSseConnected(false);
          reconnectTimer = setTimeout(() => {
            if (active) void connect();
          }, 4000);
        }
      }
    };

    void connect();
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (sseRefreshTimerRef.current) {
        clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
      controller.abort();
    };
  }, [loadDashboard]);

  // Gentle fallback polling ONLY while SSE stream is disconnected
  useEffect(() => {
    if (sseConnected) return;
    const interval = setInterval(() => {
      void loadDashboard().catch(() => {});
    }, 15_000);
    return () => clearInterval(interval);
  }, [sseConnected, loadDashboard]);

  const latestSkillStateMap = useMemo(() => {
    const map = new Map<string, SkillExecutionView>();
    for (const run of skillLifecycleRuns) {
      for (const rec of run.records || []) {
        if (!map.has(rec.skillId)) {
          map.set(rec.skillId, rec);
        }
      }
    }
    return map;
  }, [skillLifecycleRuns]);

  const selectedApprovalMismatch = useMemo(() => {
    if (!selectedApproval) return null;
    const check = validateApprovalContextMatch(
      extractApprovalIdentity(selectedApproval),
      currentControlContext,
      {
        requireOwner: true,
        requireSession: false,
      }
    );
    return check.ok ? null : check.message;
  }, [selectedApproval, currentControlContext]);

  const getApprovalMismatchMessage = useCallback(
    (apr: ApprovalDetailRecord): string | null => {
      const check = validateApprovalContextMatch(
        extractApprovalIdentity(apr),
        currentControlContext,
        {
          requireOwner: true,
          requireSession: false,
        }
      );
      return check.ok ? null : check.message;
    },
    [currentControlContext]
  );

  const handleOpenReceipt = async (taskId: string) => {
    const capturedContextKey = contextKeyRef.current;
    setReceiptLoadingId(taskId);
    setError(null);
    try {
      const res = await apiFetch(`/api/autonomous/tasks/${encodeURIComponent(taskId)}/receipt`);
      const json = await readJsonResponse<{ receipt: ExecutionReceiptView }>(res);
      if (contextKeyRef.current !== capturedContextKey) return;
      setActiveReceipt(json.receipt);
      setTimeout(() => {
        receiptSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setReceiptLoadingId(null);
      }
    }
  };

  const handleContextualToolSelect = async () => {
    const query = (toolSelectQuery || universalInstruction).trim();
    if (!query) return;
    setToolSelectLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/autonomous/tools/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intent: query,
          maxTools: 10,
          includeUnavailable: true,
          ...(intentPreview?.isReadOnly ? { readOnly: true } : {}),
        }),
      });
      const json = await readJsonResponse<{ selected?: SelectedToolResult[] }>(res);
      setToolSelectResults(Array.isArray(json.selected) ? json.selected : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setToolSelectLoading(false);
    }
  };

  const handleConnectLinuxWorker = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/autonomous/computer-use/worker-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeoutMs: 8000 }),
      });
      const text = await res.text();
      const json = JSON.parse(text) as { ok?: boolean; worker?: LinuxWorkerStatus; error?: string };
      if (json.worker) setLinuxWorker(json.worker);
      setDesktopResult(
        json.ok
          ? `Worker conectado (${json.worker?.stage || 'CONNECTED'}): ${json.worker?.toolsCount || 0} herramienta(s).`
          : `Worker no disponible (${json.worker?.stage || 'NOT_DETECTED'}): ${json.worker?.lastError || json.error || 'binario ausente'}`
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSetProfile = async (profile: ResourceProfile) => {
    try {
      setError(null);
      await apiFetch('/api/autonomous/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile }),
      });
      onStatusMessage?.(`Perfil Autonomous Control cambiado a ${profile}.`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStopAll = async () => {
    try {
      const res = await apiFetch('/api/autonomous/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await readJsonResponse<{ stoppedCount: number }>(res);
      onStatusMessage?.(`Detención ejecutada (${json.stoppedCount} tarea(s) cancelada(s)).`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenApprovalDetail = async (id: string, switchToTab = false) => {
    setApprovalLoadingId(id);
    setApprovalError(null);
    if (switchToTab) setSubTab('approvals');
    try {
      const res = await apiFetch(`/api/autonomous/approvals/${encodeURIComponent(id)}`);
      const json = await readJsonResponse<{
        approval: ApprovalDetailRecord;
        linkedTask?: ApprovalDetailRecord['linkedTask'];
      }>(res, 'No se pudo cargar el detalle de la aprobación.');
      setSelectedApproval({
        ...json.approval,
        linkedTask: json.linkedTask ?? null,
      });
      setTimeout(() => {
        approvalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setApprovalError(msg);
      setError(msg);
    } finally {
      setApprovalLoadingId(null);
    }
  };

  const handleOpenApprovalsSection = async () => {
    setSubTab('approvals');
    setApprovalFilter('pending');
    setApprovalError(null);
    const firstPending = approvals.find((a) => a.status === 'pending');
    if (firstPending) {
      await handleOpenApprovalDetail(firstPending.id, false);
    } else {
      setSelectedApproval(null);
    }
  };

  const handleOpenTasksSection = async (
    filter: 'all' | 'active' | 'completed' | 'partial' | 'failed' | 'cancelled'
  ) => {
    const activityStatus =
      filter === 'completed'
        ? 'COMPLETED'
        : filter === 'partial'
          ? 'PARTIALLY_COMPLETED'
          : filter === 'failed'
            ? 'FAILED'
            : '';
    setTaskStatusFilter(filter);
    setLogStatusFilter(activityStatus);
    setSubTab('logs');
    try {
      await loadTasks({ status: activityStatus });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setTimeout(() => {
      taskHistorySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const handleResolveApproval = async (id: string, decision: 'approved' | 'rejected') => {
    if (resolvingApprovalId) return;
    const targetApproval =
      approvals.find((a) => a.id === id) ||
      (selectedApproval?.id === id ? selectedApproval : null);
    if (targetApproval) {
      const mismatch = validateApprovalContextMatch(
        extractApprovalIdentity(targetApproval),
        currentControlContext,
        { requireOwner: true }
      );
      if (!mismatch.ok) {
        setApprovalError(mismatch.message);
        setError(mismatch.message);
        return;
      }
    }
    const capturedContextKey = contextKeyRef.current;
    setResolvingApprovalId(id);
    setApprovalError(null);
    setError(null);
    try {
      const res = await apiFetch(`/api/autonomous/approvals/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const json = await readJsonResponse<{
        approval: ApprovalDetailRecord;
        linkedTask?: ApprovalDetailRecord['linkedTask'];
      }>(res, `No se pudo ${decision === 'approved' ? 'aprobar' : 'rechazar'} la solicitud.`);
      if (contextKeyRef.current !== capturedContextKey) return;
      const enriched: ApprovalDetailRecord = {
        ...json.approval,
        linkedTask: json.linkedTask ?? null,
      };
      setSelectedApproval((prev) => (prev?.id === id ? enriched : prev));
      setApprovals((prev) => prev.map((a) => (a.id === id ? enriched : a)));
      onStatusMessage?.(
        decision === 'approved'
          ? `Solicitud ${id} aprobada explícitamente (autorización de un solo uso).`
          : `Solicitud ${id} rechazada y tarea vinculada cancelada.`
      );
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        const msg = err instanceof Error ? err.message : String(err);
        setApprovalError(msg);
        setError(msg);
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setResolvingApprovalId(null);
      }
    }
  };

  const handleExecuteWithApproval = async (apr: ApprovalDetailRecord) => {
    const instruction =
      typeof apr.payloadSummary?.instruction === 'string'
        ? apr.payloadSummary.instruction.trim()
        : '';
    if (!instruction) return;
    const approvalIdentity = extractApprovalIdentity(apr);
    const activePlan = planControllerRef.current.getActivePlanForContext(currentControlContext);
    const approvalValidation = validateApprovalContextMatch(
      approvalIdentity,
      currentControlContext,
      {
        requireOwner: true,
        requiresMutation: true,
        expectedPlan: activePlan
          ? {
              ownerUid: activePlan.ownerUid,
              projectId: activePlan.projectId,
              projectPath: activePlan.projectPath,
              canonicalProjectRoot: activePlan.canonicalProjectRoot,
              sessionId: activePlan.sessionId,
              runId: activePlan.runId,
              executionId: activePlan.executionId,
            }
          : null,
      }
    );
    if (!approvalValidation.ok) {
      setApprovalError(approvalValidation.message);
      setError(approvalValidation.message);
      return;
    }
    const capturedContextKey = contextKeyRef.current;
    setExecuting(true);
    setApprovalError(null);
    setError(null);
    try {
      const res = await apiFetch('/api/autonomous/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction,
          approvalId: apr.id,
          sessionId: controlSessionId,
          operationIntent: controlOperationIntent,
          plannedProjectId: normalizedProjectId,
          plannedSessionId: controlSessionId,
          projectId: normalizedProjectId,
          projectPath: normalizedProjectPath,
          writeReportToWorkspace:
            !hasActiveProject || intentPreview?.explicitWriteForbidden
              ? false
              : universalWriteReport,
        }),
      });
      const raw = await res.text();
      const parsed = raw ? (JSON.parse(raw) as Partial<UniversalExecutionResult> & { error?: string }) : {};
      if (contextKeyRef.current !== capturedContextKey) return;
      if (parsed.taskId && parsed.status) {
        if (parsed.executionContext) {
          const respCheck = validateIdentityMatch(parsed.executionContext, currentControlContext, {
            kindLabel: 'El resultado de ejecución',
          });
          if (!respCheck.ok) {
            setApprovalError(respCheck.message);
            setError(respCheck.message);
            return;
          }
        }
        const execResult = parsed as UniversalExecutionResult;
        setUniversalResult(execResult);
        if (execResult.receipt) setActiveReceipt(execResult.receipt);
        setSubTab('dashboard');
        onStatusMessage?.(`Ejecución autorizada finalizada con estado ${execResult.status}.`);
      } else if (!res.ok) {
        throw new Error(parsed.error || `Error al ejecutar con aprobación (HTTP ${res.status}).`);
      }
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        const msg = err instanceof Error ? err.message : String(err);
        setApprovalError(msg);
        setError(msg);
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setExecuting(false);
      }
    }
  };

  const handleUniversalExecute = async () => {
    const instruction = universalInstruction.trim();
    if (!instruction) return;
    const requiresMutation = Boolean(
      intentPreview &&
        intentPreview.isReadOnly !== true &&
        intentPreview.intentClassification !== 'READ' &&
        intentPreview.intentClassification !== 'CONVERSATIONAL'
    );
    const coherence = validateContextCoherence(currentControlContext, {
      requiresMutation,
      requireOwner: true,
      requireSession: true,
    });
    if (!coherence.ok) {
      setError(coherence.message);
      return;
    }
    const capturedContextKey = contextKeyRef.current;
    setExecuting(true);
    setError(null);
    setUniversalResult(null);
    try {
      const res = await apiFetch('/api/autonomous/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction,
          sessionId: controlSessionId,
          operationIntent: controlOperationIntent,
          plannedSessionId: controlSessionId,
          ...(normalizedProjectId ? { projectId: normalizedProjectId, plannedProjectId: normalizedProjectId } : {}),
          ...(normalizedProjectPath ? { projectPath: normalizedProjectPath } : {}),
          writeReportToWorkspace:
            !hasActiveProject || intentPreview?.explicitWriteForbidden
              ? false
              : universalWriteReport,
        }),
      });
      // Parse structured UniversalExecutionResult even on HTTP 202/400/503 so receipt & errors render honestly
      const raw = await res.text();
      let parsed: Partial<UniversalExecutionResult> & { error?: string } = {};
      try {
        parsed = raw ? JSON.parse(raw) : {};
      } catch {
        throw new Error(`Respuesta inválida del servidor (HTTP ${res.status}).`);
      }
      if (contextKeyRef.current !== capturedContextKey) return;

      if (parsed.taskId && parsed.status) {
        if (parsed.executionContext) {
          const respCheck = validateIdentityMatch(parsed.executionContext, currentControlContext, {
            kindLabel: 'El resultado de ejecución',
          });
          if (!respCheck.ok) {
            setError(respCheck.message);
            return;
          }
          if (parsed.executionContext.canonicalProjectRoot) {
            setServerCanonicalProjectRoot(parsed.executionContext.canonicalProjectRoot);
          }
        }
        const execResult = parsed as UniversalExecutionResult;
        setUniversalResult(execResult);
        if (execResult.receipt) {
          setActiveReceipt(execResult.receipt);
        }
        onStatusMessage?.(`Ejecución autónoma finalizada con estado ${execResult.status}.`);
      } else if (!res.ok) {
        throw new Error(parsed.error || `Error al ejecutar instrucción (HTTP ${res.status}).`);
      }
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setExecuting(false);
      }
    }
  };

  const handleDesktopAction = async (action: string, extra: Record<string, unknown> = {}) => {
    setLoading(true);
    setError(null);
    setDesktopResult(null);
    try {
      const res = await apiFetch('/api/autonomous/computer-use/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, coordinateSpace: coordSpace, verifyVisual, ...extra }),
      });
      const json = await readJsonResponse<{
        ok: boolean;
        error?: string;
        unavailableReason?: string;
        methodUsed?: string;
        requiresApproval?: boolean;
        verification?: { verified: boolean; detail: string };
        data?: unknown;
      }>(res);
      if (!json.ok) {
        setDesktopResult(
          json.unavailableReason ||
            json.error ||
            (json.requiresApproval ? 'Requiere aprobación explícita.' : 'No ejecutada.')
        );
      } else {
        const verSuffix = json.verification
          ? `\nVerificación: ${json.verification.verified ? 'OK' : 'NO'} — ${json.verification.detail}`
          : '';
        setDesktopResult(
          `OK (${json.methodUsed || action}): ${JSON.stringify(json.data || {}, null, 2).slice(0, 700)}${verSuffix}`
        );
      }
      await loadComputerUse(false);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleOpenUrl = async () => {
    if (!browserUrl.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/api/autonomous/browser/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: browserUrl.trim() }),
      });
      await loadBrowser();
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleConfigureBrowserEndpoints = async () => {
    setLoading(true);
    setError(null);
    setBrowserActionResult(null);
    try {
      const res = await apiFetch('/api/autonomous/browser/endpoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cdpEndpointUrl: cdpEndpointInput.trim(),
          firefoxWebDriverUrl: wdEndpointInput.trim(),
        }),
      });
      const json = await readJsonResponse<{ status: BrowserStatus }>(res);
      setBrowserStatus(json.status);
      setBrowserActionResult(
        `Endpoints sondeados — CDP: ${json.status.cdpEndpoint.connected ? 'Conectado' : 'Sin conexión'}, Firefox WebDriver: ${json.status.firefoxWebDriver.connected ? 'Conectado' : 'Sin conexión'}.`
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleBrowserAction = async (action: string, extra: Record<string, unknown> = {}) => {
    setLoading(true);
    setError(null);
    setBrowserActionResult(null);
    try {
      const res = await apiFetch('/api/autonomous/browser/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tabId: selectedTabId || undefined,
          action,
          ...extra,
        }),
      });
      const json = await readJsonResponse<{
        ok: boolean;
        error?: string;
        engine?: string;
        data?: unknown;
        requiresApproval?: boolean;
      }>(res);
      setBrowserActionResult(
        json.ok
          ? `OK [${json.engine || 'browser'} · ${action}]: ${JSON.stringify(json.data || {}).slice(0, 400)}`
          : json.requiresApproval
            ? `Aprobación requerida: ${json.error || action}`
            : `No ejecutada [${json.engine || 'browser'}]: ${json.error || 'acción no soportada'}`
      );
      await loadBrowser();
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCloseTab = async (tabId: string) => {
    await apiFetch(`/api/autonomous/browser/tabs/${encodeURIComponent(tabId)}`, {
      method: 'DELETE',
    });
    await loadBrowser();
  };

  const handleResearch = async () => {
    if (!researchQuery.trim()) return;
    setLoading(true);
    setError(null);
    setResearchReport(null);
    try {
      const res = await apiFetch('/api/autonomous/browser/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: researchQuery.trim(), maxSources: 3 }),
      });
      const json = await readJsonResponse<{ report: { reportMarkdown: string } }>(res);
      setResearchReport(json.report.reportMarkdown);
      await loadBrowser();
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCreateWorkflow = async () => {
    if (!newWfName.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/api/autonomous/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newWfName.trim(),
          description: 'Flujo reutilizable creado desde Autonomous Control.',
          category: 'research',
          steps: [
            {
              label: 'Abrir página objetivo',
              kind: 'browser_open',
              params: { url: newWfUrl.trim() },
              retryable: true,
            },
            { label: 'Sondear entorno', kind: 'computer_probe', params: {} },
          ],
        }),
      });
      setNewWfName('');
      await loadWorkflows();
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRunWorkflow = async (id: string) => {
    const coherence = validateContextCoherence(currentControlContext, {
      requireOwner: true,
      requireSession: true,
    });
    if (!coherence.ok) {
      setError(coherence.message);
      return;
    }
    const capturedContextKey = contextKeyRef.current;
    setLoading(true);
    setError(null);
    try {
      await apiFetch(`/api/autonomous/workflows/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: controlSessionId,
          operationIntent: controlOperationIntent,
          ...(normalizedProjectId ? { projectId: normalizedProjectId } : {}),
          ...(normalizedProjectPath ? { projectPath: normalizedProjectPath } : {}),
        }),
      });
      if (contextKeyRef.current !== capturedContextKey) return;
      await loadWorkflows();
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setLoading(false);
      }
    }
  };

  const handleResumeRun = async (runId: string, approvalId?: string) => {
    const runRecord = workflowRuns.find((r) => r.id === runId);
    if (runRecord) {
      const resumeCheck = validateResumeOrRetryContext(
        {
          ownerUid: runRecord.ownerUid,
          projectId: runRecord.projectId,
          projectPath: runRecord.projectPath,
          canonicalProjectRoot: runRecord.canonicalProjectRoot,
          sessionId: runRecord.sessionId,
          runId: runRecord.id,
        },
        currentControlContext,
        {
          requireOwner: Boolean(runRecord.ownerUid),
        }
      );
      if (!resumeCheck.ok) {
        setError(resumeCheck.message);
        return;
      }
    }
    const capturedContextKey = contextKeyRef.current;
    setLoading(true);
    setError(null);
    try {
      await apiFetch(`/api/autonomous/workflows/runs/${encodeURIComponent(runId)}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approvalId,
          sessionId: controlSessionId,
          operationIntent: controlOperationIntent,
          ...(normalizedProjectId ? { projectId: normalizedProjectId } : {}),
          ...(normalizedProjectPath ? { projectPath: normalizedProjectPath } : {}),
        }),
      });
      if (contextKeyRef.current !== capturedContextKey) return;
      onStatusMessage?.(`Flujo reanudado desde checkpoint (${runId}).`);
      await loadWorkflows();
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setLoading(false);
      }
    }
  };

  const handleProposeOrganize = async () => {
    const requestedPath = orgPath.trim();
    const coherence = validateContextCoherence(
      {
        ...currentControlContext,
        projectPath: requestedPath || currentControlContext.projectPath,
      },
      {
        requiresMutation: true,
        requireOwner: true,
        requireSession: true,
      }
    );
    if (!coherence.ok) {
      setError(coherence.message);
      return;
    }
    if (requestedPath && normalizedProjectPath && requestedPath !== normalizedProjectPath) {
      setError(
        `La ruta "${requestedPath}" no coincide con la raíz del proyecto activo "${normalizedProjectPath}". Operación bloqueada.`
      );
      return;
    }
    const capturedContextKey = contextKeyRef.current;
    const capturedContext = currentControlContext;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/autonomous/workflows/organize/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: normalizedProjectPath,
          projectId: normalizedProjectId,
          sessionId: controlSessionId,
          operationIntent: controlOperationIntent,
        }),
      });
      const json = await readJsonResponse<{
        proposal: OrganizeProposal;
        approval: { id: string };
      }>(res);
      if (contextKeyRef.current !== capturedContextKey) return;
      setOrgProposal({
        proposal: json.proposal,
        approvalId: json.approval.id,
        context: capturedContext,
      });
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setLoading(false);
      }
    }
  };

  const handleExecuteOrganize = async () => {
    if (!orgProposal) return;
    const proposalCheck = validateIdentityMatch(orgProposal.context, currentControlContext, {
      kindLabel: 'La propuesta de organización',
      requiresMutation: true,
      requireOwner: true,
      requireSession: true,
    });
    if (!proposalCheck.ok) {
      setError(proposalCheck.message);
      setOrgProposal(null);
      return;
    }
    const capturedContextKey = contextKeyRef.current;
    const capturedProposal = orgProposal;
    setLoading(true);
    setError(null);
    try {
      const aprRes = await apiFetch(
        `/api/autonomous/approvals/${encodeURIComponent(capturedProposal.approvalId)}/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision: 'approved' }),
        }
      );
      await readJsonResponse(aprRes, 'No se pudo aprobar la organización de archivos.');
      if (contextKeyRef.current !== capturedContextKey) return;
      const res = await apiFetch('/api/autonomous/workflows/organize/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposalId: capturedProposal.proposal.id,
          approvalId: capturedProposal.approvalId,
          projectId: normalizedProjectId,
          projectPath: normalizedProjectPath,
          sessionId: controlSessionId,
          operationIntent: controlOperationIntent,
        }),
      });
      const json = await readJsonResponse<{
        moved: number;
        failed: number;
        status: string;
      }>(res);
      if (contextKeyRef.current !== capturedContextKey) return;
      onStatusMessage?.(
        `Organización: ${json.moved} movido(s), ${json.failed} fallo(s) (${json.status}).`
      );
      setOrgProposal(null);
      await loadDashboard();
    } catch (err) {
      if (contextKeyRef.current === capturedContextKey) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (contextKeyRef.current === capturedContextKey) {
        setLoading(false);
      }
    }
  };

  const handleAddCustomTool = async () => {
    if (!customToolName.trim() || !customToolDesc.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/api/autonomous/tools/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customToolName.trim(),
          description: customToolDesc.trim(),
          category: 'custom',
        }),
      });
      setCustomToolName('');
      setCustomToolDesc('');
      await loadTools();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    if (top > 420 && !showScrollTop) setShowScrollTop(true);
    else if (top <= 420 && showScrollTop) setShowScrollTop(false);
  };

  const subTabs: Array<{
    id: SubTab;
    label: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'approvals', label: 'Aprobaciones', icon: ShieldAlert },
    { id: 'computer-use', label: 'Computer Use', icon: Monitor },
    { id: 'browser', label: 'Browser Automation', icon: Globe },
    { id: 'workflows', label: 'Workflows', icon: Workflow },
    { id: 'tools', label: 'Tool Registry', icon: Wrench },
    { id: 'logs', label: 'Activity Logs', icon: History },
  ];

  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const pendingApprovalsCount = Math.max(pendingApprovals.length, snapshot?.pendingApprovals ?? 0);
  const filteredApprovals = approvals.filter(
    (a) => approvalFilter === 'all' || a.status === approvalFilter
  );
  const taskCounts = {
    all: tasks.length,
    active: tasks.filter((t) => t.status === 'RUNNING' || t.status === 'PENDING').length,
    completed: tasks.filter((t) => t.status === 'COMPLETED').length,
    partial: tasks.filter((t) => t.status === 'PARTIALLY_COMPLETED').length,
    failed: tasks.filter((t) => t.status === 'FAILED').length,
    cancelled: tasks.filter((t) => t.status === 'CANCELLED').length,
  };
  const filteredTasks = tasks.filter((t) => {
    if (taskStatusFilter === 'all') return true;
    if (taskStatusFilter === 'active') return t.status === 'RUNNING' || t.status === 'PENDING';
    if (taskStatusFilter === 'completed') return t.status === 'COMPLETED';
    if (taskStatusFilter === 'partial') return t.status === 'PARTIALLY_COMPLETED';
    if (taskStatusFilter === 'failed') return t.status === 'FAILED';
    if (taskStatusFilter === 'cancelled') return t.status === 'CANCELLED';
    return true;
  });

  return (
    <div
      ref={scrollContainerRef}
      tabIndex={0}
      role="region"
      aria-label="Autonomous Control"
      onScroll={handleScroll}
      data-testid="autonomous-control-scroll-root"
      className="autonomous-scroll h-full min-h-0 w-full scroll-smooth focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cyan-400/40"
    >
      <div className="mx-auto flex w-full max-w-[1600px] flex-col space-y-7 px-5 py-6 pb-20 sm:px-7 sm:py-7 lg:px-8">
        <HeroSection
          sseConnected={sseConnected}
          sseEventsCount={sseEventsCount}
          providerStatus={providerStatus}
          snapshot={snapshot}
          handleSetProfile={handleSetProfile}
          handleStopAll={handleStopAll}
          refreshActiveTab={refreshActiveTab}
          loading={loading}
          executing={executing}
        />

        {/* Sticky Sub-Tab Navigation Bar — always reachable while scrolling */}
        <div
          className="sticky top-0 z-20 -mx-5 flex flex-wrap items-center justify-between gap-3 border-y border-white/10 bg-[#080b16]/88 px-5 py-3 backdrop-blur-xl sm:-mx-7 sm:px-7 lg:-mx-8 lg:px-8"
          data-testid="autonomous-sticky-nav"
        >
          <div className="flex flex-wrap gap-2">
            {subTabs.map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                    active
                      ? 'border-violet-400/55 bg-gradient-to-r from-violet-500/28 to-cyan-500/22 text-white shadow-[0_0_18px_rgba(139,92,246,0.24)]'
                      : 'border-white/5 bg-white/[0.04] text-slate-300 hover:border-white/20 hover:text-white'
                  }`}
                >
                  <Icon size={14} />
                  <span>{t.label}</span>
                  {t.id === 'approvals' && pendingApprovalsCount > 0 && (
                    <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                      {pendingApprovalsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5">
            {snapshot && snapshot.tasks.active > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200">
                <Loader2 size={12} className="animate-spin" />
                {snapshot.tasks.active} activa(s)
              </span>
            )}
            {showScrollTop && (
              <button
                type="button"
                onClick={() => scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-cyan-400/40 hover:text-white"
              >
                <ArrowUp size={12} />
                Arriba
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-500/10 px-5 py-3.5 text-xs text-rose-200">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}

        {/* Loading skeleton before first snapshot */}
        {subTab === 'dashboard' && !snapshot && !error && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:gap-5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="tahoe-kpi h-24 rounded-2xl p-5" />
              ))}
            </div>
            <div className="glass-card flex h-40 items-center justify-center rounded-2xl text-xs text-slate-400">
              <Loader2 size={16} className="mr-2 animate-spin text-cyan-300" />
              Cargando estado real de Autonomous Control 4.6.0...
            </div>
          </div>
        )}

        {/* DASHBOARD */}
        {subTab === 'dashboard' && snapshot && (
          <div className="space-y-7">
            <GovernorSection
              projectId={normalizedProjectId || undefined}
              projectPath={normalizedProjectPath || undefined}
              onStatusMessage={onStatusMessage}
            />
            {/* KPI Row */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:gap-5">
              <button
                type="button"
                data-testid="active-tasks-kpi-button"
                onClick={() => void handleOpenTasksSection('active')}
                className={`tahoe-kpi flex h-full cursor-pointer flex-col justify-between rounded-2xl p-5 text-left transition sm:p-6 ${
                  snapshot.tasks.active > 0
                    ? 'border border-cyan-400/40 hover:border-cyan-300/70 hover:bg-cyan-500/10'
                    : 'hover:border-cyan-400/40 hover:bg-cyan-500/[0.06]'
                }`}
              >
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Tareas activas</div>
                <div className="mt-3 font-display text-3xl font-semibold tabular-nums text-cyan-300">
                  {snapshot.tasks.active}
                </div>
                <div className="mt-2 text-[11px] font-medium text-cyan-200/85">
                  Total registradas: {snapshot.tasks.total} · Ver →
                </div>
              </button>
              <button
                type="button"
                data-testid="completed-tasks-kpi-button"
                onClick={() => void handleOpenTasksSection('completed')}
                className="tahoe-kpi flex h-full cursor-pointer flex-col justify-between rounded-2xl p-5 text-left transition hover:border-emerald-400/45 hover:bg-emerald-500/[0.08] sm:p-6"
              >
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Completadas (verif.)</div>
                <div className="mt-3 font-display text-3xl font-semibold tabular-nums text-emerald-300">
                  {snapshot.tasks.completed}
                </div>
                <div className="mt-2 text-[11px] font-medium text-emerald-200/85">
                  Parciales: {snapshot.tasks.partiallyCompleted} · Ver →
                </div>
              </button>
              <button
                type="button"
                data-testid="failed-tasks-kpi-button"
                onClick={() => void handleOpenTasksSection('failed')}
                className={`tahoe-kpi flex h-full cursor-pointer flex-col justify-between rounded-2xl p-5 text-left transition sm:p-6 ${
                  snapshot.tasks.failed > 0
                    ? 'border border-rose-400/40 hover:border-rose-300/70 hover:bg-rose-500/10'
                    : 'hover:border-rose-400/40 hover:bg-rose-500/[0.06]'
                }`}
              >
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Fallidas</div>
                <div className="mt-3 font-display text-3xl font-semibold tabular-nums text-rose-300">
                  {snapshot.tasks.failed}
                </div>
                <div className="mt-2 text-[11px] font-medium text-rose-200/85">
                  Canceladas: {snapshot.tasks.cancelled} · Ver →
                </div>
              </button>
              <button
                type="button"
                data-testid="approvals-kpi-button"
                onClick={() => void handleOpenApprovalsSection()}
                className={`tahoe-kpi flex h-full flex-col justify-between rounded-2xl p-5 text-left transition sm:p-6 ${
                  pendingApprovalsCount > 0
                    ? 'cursor-pointer border border-amber-400/45 hover:border-amber-300/70 hover:bg-amber-500/10'
                    : 'cursor-pointer hover:border-violet-400/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-slate-400">
                  <span>Aprobaciones pend.</span>
                  <ShieldAlert
                    size={14}
                    className={pendingApprovalsCount > 0 ? 'text-amber-300' : 'text-slate-500'}
                  />
                </div>
                <div className="mt-3 font-display text-3xl font-semibold tabular-nums text-amber-300">
                  {pendingApprovalsCount}
                </div>
                <div className="mt-2 text-[11px] font-medium text-amber-200/90">
                  {pendingApprovalsCount > 0
                    ? 'Clic para inspeccionar y decidir →'
                    : 'Ver historial de aprobaciones →'}
                </div>
              </button>
            </div>

            {/* Prominent Pending Approvals Banner right under KPIs */}
            {pendingApprovals.length > 0 && (
              <div className="glass-card rounded-2xl border border-amber-400/40 p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                    <ShieldAlert size={16} /> Aprobaciones pendientes ({pendingApprovals.length})
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenApprovalsSection()}
                    className="text-xs font-medium text-amber-200 underline decoration-amber-400/40 transition hover:text-amber-100"
                  >
                    Abrir panel completo →
                  </button>
                </div>
                {approvalError && (
                  <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2.5 text-xs text-rose-100">
                    {approvalError}
                  </div>
                )}
                <div className="space-y-3">
                  {pendingApprovals.map((apr) => (
                    <div
                      key={apr.id}
                      onClick={() => void handleOpenApprovalDetail(apr.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void handleOpenApprovalDetail(apr.id);
                        }
                      }}
                      className="flex cursor-pointer flex-col gap-3 rounded-xl border border-white/10 bg-black/25 p-4 transition hover:border-amber-400/45 hover:bg-amber-500/[0.06] sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-white">{apr.title}</span>
                          <span className="rounded border border-rose-400/35 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-rose-200">
                            {apr.riskLevel}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">{apr.id}</span>
                        </div>
                        <div className="mt-1 break-words text-[11px] text-slate-400">
                          {apr.description} · Objetivo: {apr.target}
                        </div>
                      </div>
                      <div
                        className="flex shrink-0 flex-wrap gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenApprovalDetail(apr.id)}
                          className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                        >
                          {approvalLoadingId === apr.id ? 'Abriendo...' : 'Ver detalle'}
                        </button>
                        <button
                          type="button"
                          disabled={
                            resolvingApprovalId === apr.id ||
                            Boolean(getApprovalMismatchMessage(apr))
                          }
                          title={getApprovalMismatchMessage(apr) || undefined}
                          onClick={() => void handleResolveApproval(apr.id, 'approved')}
                          className="rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
                        >
                          {resolvingApprovalId === apr.id ? '...' : 'Aprobar'}
                        </button>
                        <button
                          type="button"
                          disabled={
                            resolvingApprovalId === apr.id ||
                            Boolean(getApprovalMismatchMessage(apr))
                          }
                          title={getApprovalMismatchMessage(apr) || undefined}
                          onClick={() => void handleResolveApproval(apr.id, 'rejected')}
                          className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/30 disabled:opacity-50"
                        >
                          Rechazar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {selectedApproval && (
                  <div ref={approvalSectionRef} className="pt-2">
                    <AutonomousApprovalPanel
                      approval={selectedApproval}
                      busy={resolvingApprovalId === selectedApproval.id}
                      error={approvalError}
                      contextMismatchError={selectedApprovalMismatch}
                      executing={executing}
                      onClose={() => setSelectedApproval(null)}
                      onApprove={(id) => void handleResolveApproval(id, 'approved')}
                      onReject={(id) => void handleResolveApproval(id, 'rejected')}
                      onOpenReceipt={(taskId) => void handleOpenReceipt(taskId)}
                      onExecuteApproved={(apr) => void handleExecuteWithApproval(apr)}
                    />
                  </div>
                )}
              </div>
            )}

            <DashboardEnginesSection
              snapshot={snapshot}
              setSnapshot={setSnapshot}
            />

            {/* Automated Task Execution Composer */}
            <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
              <ComposerHeaderSection
                snapshot={snapshot}
                universalInstruction={universalInstruction}
                setUniversalInstruction={setUniversalInstruction}
                executing={executing}
                handleUniversalExecute={handleUniversalExecute}
                hasActiveProject={hasActiveProject}
                activeProjectId={activeProjectId}
                activeProjectPath={activeProjectPath}
                intentPreview={intentPreview}
                universalWriteReport={universalWriteReport}
                setUniversalWriteReport={setUniversalWriteReport}
              />

              {/* Automatic Plan Preview from real backend engines */}
              {(previewLoading || intentPreview) && (
                <div className="rounded-xl border border-violet-400/25 bg-black/30 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-semibold text-violet-200">
                      {previewLoading ? (
                        <Loader2 size={13} className="animate-spin text-cyan-300" />
                      ) : (
                        <Cpu size={13} className="text-cyan-300" />
                      )}
                      Plan automático detectado por el backend
                    </span>
                    {intentPreview && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span className="rounded border border-white/15 bg-white/5 px-2 py-0.5 uppercase text-slate-200">
                          {intentPreview.complexity}
                        </span>
                        {intentPreview.intentClassification && (
                          <span className="rounded border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 uppercase text-sky-200">
                            Intención: {intentPreview.intentClassification}
                          </span>
                        )}
                        <span
                          className={`rounded border px-2 py-0.5 uppercase ${
                            intentPreview.riskLevel === 'SENSITIVE'
                              ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                              : intentPreview.riskLevel === 'CONTROLLED'
                                ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                                : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                          }`}
                        >
                          Riesgo: {intentPreview.riskLevel}
                        </span>
                        {intentPreview.isReadOnly && (
                          <span className="rounded border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-cyan-200">
                            Solo lectura
                          </span>
                        )}
                        {intentPreview.safeToExecute === true && (
                          <span className="rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-200">
                            Plan solo lectura seguro
                          </span>
                        )}
                        {intentPreview.permissionCategory && (
                          <span className="rounded border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 font-mono text-violet-200">
                            {intentPreview.permissionCategory}
                          </span>
                        )}
                        {intentPreview.requiresApproval && (
                          <span className="rounded border border-amber-400/45 bg-amber-500/20 px-2 py-0.5 text-amber-100">
                            Requiere aprobación
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {intentPreview && (
                    <>
                      <p className="text-[11px] leading-relaxed text-slate-300">
                        {intentPreview.rationale}
                      </p>
                      <div className="grid gap-3 md:grid-cols-3 text-[11px]">
                        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            Motores ({intentPreview.engines.length})
                          </div>
                          <div className="mt-1.5 break-words font-mono text-cyan-200">
                            {intentPreview.engines.join(', ') || 'ninguno'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            Agentes ({intentPreview.selectedAgentIds.length})
                          </div>
                          <div className="mt-1.5 break-words font-mono text-violet-200">
                            {intentPreview.selectedAgentIds.slice(0, 5).join(', ') || 'auto'}
                            {intentPreview.selectedAgentIds.length > 5
                              ? ` +${intentPreview.selectedAgentIds.length - 5}`
                              : ''}
                          </div>
                        </div>
                        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            Skills ({intentPreview.selectedSkillIds.length}
                            {snapshot?.engines?.skills?.availableCount
                              ? ` de ${snapshot.engines.skills.availableCount} registradas`
                              : ''}
                            )
                          </div>
                          <div className="mt-1.5 break-words font-mono text-emerald-200">
                            {intentPreview.selectedSkillIds.join(', ') || 'ninguna'}
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  {contextualTools.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Herramientas contextuales seleccionadas por Dispatcher 3.0 ({contextualTools.length})
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {contextualTools.map((ct) => (
                          <div
                            key={ct.tool.id}
                            className="flex flex-col gap-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate font-mono text-slate-200">
                                {ct.tool.id}
                              </span>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-slate-300">
                                  {ct.tool.riskLevel}
                                </span>
                                <span className="tabular-nums text-[10px] text-slate-400">
                                  {ct.score}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${statusPillClasses(ct.tool.readinessState || 'AVAILABLE')}`}
                                >
                                  {ct.tool.readinessState || 'AVAILABLE'}
                                </span>
                              </div>
                            </div>
                            {ct.reasons && ct.reasons.length > 0 && (
                              <div className="text-[10px] leading-snug text-slate-400">
                                Motivo: {ct.reasons.join(' · ')}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {blockedContextualTools.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="text-[10px] uppercase tracking-wider text-amber-300/90">
                        Herramientas bloqueadas por aislamiento de solo lectura ({blockedContextualTools.length})
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {blockedContextualTools.map((bt) => (
                          <div
                            key={bt.id}
                            className="flex flex-col gap-1 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate font-mono text-rose-100">
                                {bt.id}
                              </span>
                              <span className="shrink-0 rounded border border-rose-400/35 bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-rose-200">
                                BLOQUEADA · {bt.riskLevel}
                              </span>
                            </div>
                            <div className="text-[10px] leading-snug text-rose-200/80">
                              {bt.reason}
                              {bt.permissions.length > 0 ? ` (${bt.permissions.join(', ')})` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Real Execution Trace Result */}
              {universalResult && (
                <UniversalResultSection
                  universalResult={universalResult}
                  setActiveReceipt={setActiveReceipt}
                  handleOpenReceipt={handleOpenReceipt}
                />
              )}
            </div>

            {/* Active Receipt 3.0 Inspector */}
            {activeReceipt && (
              <div ref={receiptSectionRef}>
                <AutonomousReceiptPanel
                  receipt={activeReceipt}
                  onClose={() => setActiveReceipt(null)}
                />
              </div>
            )}

            {/* Approvals are rendered prominently right beneath KPIs and inside the dedicated Aprobaciones tab */}

            <DashboardTelemetrySection
              v46Stats={v46Stats}
              providerStatus={providerStatus}
              snapshot={snapshot}
              liveEvents={liveEvents}
              tasks={tasks}
              setSubTab={setSubTab}
              handleOpenReceipt={handleOpenReceipt}
              receiptLoadingId={receiptLoadingId}
              repoAudit={repoAudit}
            />
          </div>
        )}

        {/* DEDICATED APPROVALS TAB */}
        {subTab === 'approvals' && (
          <div className="space-y-7">
            <ApprovalsListSection
              pendingApprovalsCount={pendingApprovalsCount}
              loadDashboard={loadDashboard}
              loading={loading}
              pendingApprovals={pendingApprovals}
              approvals={approvals}
              setApprovalFilter={setApprovalFilter}
              approvalFilter={approvalFilter}
              approvalError={approvalError}
              filteredApprovals={filteredApprovals}
              selectedApproval={selectedApproval}
              handleOpenApprovalDetail={handleOpenApprovalDetail}
              approvalLoadingId={approvalLoadingId}
              resolvingApprovalId={resolvingApprovalId}
              getApprovalMismatchMessage={getApprovalMismatchMessage}
              handleResolveApproval={handleResolveApproval}
            />

            {selectedApproval && (
              <div ref={approvalSectionRef}>
                <AutonomousApprovalPanel
                  approval={selectedApproval}
                  busy={resolvingApprovalId === selectedApproval.id}
                  error={approvalError}
                  contextMismatchError={selectedApprovalMismatch}
                  executing={executing}
                  onClose={() => setSelectedApproval(null)}
                  onApprove={(id) => void handleResolveApproval(id, 'approved')}
                  onReject={(id) => void handleResolveApproval(id, 'rejected')}
                  onOpenReceipt={(taskId) => void handleOpenReceipt(taskId)}
                  onExecuteApproved={(apr) => void handleExecuteWithApproval(apr)}
                />
              </div>
            )}

            {activeReceipt && (
              <div ref={receiptSectionRef}>
                <AutonomousReceiptPanel
                  receipt={activeReceipt}
                  onClose={() => setActiveReceipt(null)}
                />
              </div>
            )}
          </div>
        )}

        {/* COMPUTER USE */}
        {subTab === 'computer-use' && (
          <ComputerUseSection
            handleDesktopAction={handleDesktopAction}
            linuxWorker={linuxWorker}
            handleConnectLinuxWorker={handleConnectLinuxWorker}
            loading={loading}
            coordSpace={coordSpace}
            setCoordSpace={setCoordSpace}
            verifyVisual={verifyVisual}
            setVerifyVisual={setVerifyVisual}
            ptrX={ptrX}
            setPtrX={setPtrX}
            ptrY={ptrY}
            setPtrY={setPtrY}
            dragToX={dragToX}
            setDragToX={setDragToX}
            dragToY={dragToY}
            setDragToY={setDragToY}
            scrollDir={scrollDir}
            setScrollDir={setScrollDir}
            scrollAmount={scrollAmount}
            setScrollAmount={setScrollAmount}
            desktopProbe={desktopProbe}
            desktopResult={desktopResult}
          />
        )}

        {/* BROWSER AUTOMATION */}
        {subTab === 'browser' && (
          <BrowserSection
            browserUrl={browserUrl}
            setBrowserUrl={setBrowserUrl}
            handleOpenUrl={handleOpenUrl}
            loading={loading}
            researchQuery={researchQuery}
            setResearchQuery={setResearchQuery}
            handleResearch={handleResearch}
            browserStatus={browserStatus}
            cdpEndpointInput={cdpEndpointInput}
            setCdpEndpointInput={setCdpEndpointInput}
            wdEndpointInput={wdEndpointInput}
            setWdEndpointInput={setWdEndpointInput}
            handleConfigureBrowserEndpoints={handleConfigureBrowserEndpoints}
            selectedTabId={selectedTabId}
            setSelectedTabId={setSelectedTabId}
            browserTabs={browserTabs}
            actionSelector={actionSelector}
            setActionSelector={setActionSelector}
            actionText={actionText}
            setActionText={setActionText}
            handleBrowserAction={handleBrowserAction}
            browserActionResult={browserActionResult}
            researchReport={researchReport}
            handleCloseTab={handleCloseTab}
          />
        )}

        {/* WORKFLOWS */}
        {subTab === 'workflows' && (
          <WorkflowsSection
            recording={recording}
            newWfName={newWfName}
            setNewWfName={setNewWfName}
            newWfUrl={newWfUrl}
            setNewWfUrl={setNewWfUrl}
            handleCreateWorkflow={handleCreateWorkflow}
            orgPath={orgPath}
            setOrgPath={setOrgPath}
            handleProposeOrganize={handleProposeOrganize}
            orgProposal={orgProposal}
            handleExecuteOrganize={handleExecuteOrganize}
            schedulerStatus={schedulerStatus}
            workflows={workflows}
            handleRunWorkflow={handleRunWorkflow}
            workflowRuns={workflowRuns}
            handleResumeRun={handleResumeRun}
          />
        )}

        {/* TOOL REGISTRY */}
        {subTab === 'tools' && (
          <ToolsSection
            toolReadiness={toolReadiness}
            loadTools={loadTools}
            loading={loading}
            toolSelectQuery={toolSelectQuery}
            setToolSelectQuery={setToolSelectQuery}
            handleContextualToolSelect={handleContextualToolSelect}
            toolSelectLoading={toolSelectLoading}
            toolSelectResults={toolSelectResults}
            toolsData={toolsData}
            customToolName={customToolName}
            setCustomToolName={setCustomToolName}
            customToolDesc={customToolDesc}
            setCustomToolDesc={setCustomToolDesc}
            handleAddCustomTool={handleAddCustomTool}
            latestSkillStateMap={latestSkillStateMap}
          />
        )}

        {/* ACTIVITY LOGS */}
        {subTab === 'logs' && (
          <LogsSection
            activityLogs={activityLogs}
            logEngineFilter={logEngineFilter}
            setLogEngineFilter={setLogEngineFilter}
            logStatusFilter={logStatusFilter}
            setLogStatusFilter={setLogStatusFilter}
            logQueryFilter={logQueryFilter}
            setLogQueryFilter={setLogQueryFilter}
            loadTasks={loadTasks}
            activeReceipt={activeReceipt}
            receiptSectionRef={receiptSectionRef}
            setActiveReceipt={setActiveReceipt}
            taskHistorySectionRef={taskHistorySectionRef}
            filteredTasks={filteredTasks}
            taskStatusFilter={taskStatusFilter}
            tasks={tasks}
            taskCounts={taskCounts}
            setTaskStatusFilter={setTaskStatusFilter}
            handleOpenReceipt={handleOpenReceipt}
            receiptLoadingId={receiptLoadingId}
          />
        )}
      </div>
    </div>
  );
}
