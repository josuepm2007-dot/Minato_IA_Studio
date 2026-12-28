// GlobalOrchestrator (capa núcleo): dependencias, constructor, telemetría y control de corridas.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { ProviderRegistry } from '../providers.ts';
import type { StudioStore } from '../studioStore.ts';
import type { WorkspaceManager } from '../workspace.ts';
import { type UploadAnalyzerStore } from '../fileAnalyzer.ts';
import { UsageTracker } from '../usageTracker.ts';
import { SmartModelRouter } from '../router.ts';
import type { MinatoAutonomousSupervisor } from '../supervisor.ts';
import type { TaskContinuityManager } from '../taskContinuity.ts';
import type { MinatoEngineeringCore } from '../engineering/core.ts';
import { type ResearchHub } from '../capabilities/researchHub.ts';
import type { KnowledgeIndex } from '../capabilities/knowledgeIndex.ts';
import type { McpClientManager } from '../mcp/client.ts';
import type { ExecutionHistoryStore } from '../executionHistory.ts';
import { UnifiedOperationalMemory } from '../operationalMemory.ts';
import { MultiAgentMessageBus } from './messageBus.ts';
import { ChronometryStore, compareTelemetryRuns } from '../telemetry/chronometry.ts';
import { StagedPatchManager } from '../engineering/coordination/integration.ts';
import { ProviderExecutionBridge } from '../providerExecutionBridge.ts';
import { SkillExecutionEngine } from '../autonomous/skillExecutionEngine.ts';
import type { UniversalExecutionDispatcher } from '../autonomous/universalDispatcher.ts';
import { ExecutionVerifier } from '../autonomous/executionVerifier.ts';
import type { IntelligentProviderManager } from '../autonomous/intelligentProviderManager.ts';
import { ExecutionCertificationBridge } from './executionCertificationBridge.ts';
import { ProgressiveRepairEngine } from './progressiveRepairEngine.ts';
import type { LiveStudioSyncCoordinator } from '../liveStudioSync.ts';
import { ProjectContinuityMemoryManager } from './projectContinuityMemory.ts';
import path from 'node:path';
import type { AgentBudgetManager } from '../autonomous/agentBudgetManager.ts';
import type { AutonomousPermissionManager } from '../autonomous/permissionManager.ts';
import type { ProviderRetryManager } from '../autonomous/providerRetryManager.ts';
import type { AgentProfile, AgentToolExecutionLog, AnalyzedUploadRecord, GlobalAgentExecution, GlobalChatRun, GlobalLiveNote, ManualAgentOverride, RunComparisonDelta, RunTelemetrySnapshot, StoredDocumentItem } from '../types.ts';
import crypto from 'node:crypto';
import { type FileCompletenessReport } from '../engineering/incrementalBuilder.ts';
import { ActiveRunControl, RunInspectionCache } from './runSupport.ts';
import type { GlobalChatEvent, GlobalChatRunInput } from './contracts.ts';

export abstract class GlobalOrchestratorCoreLayer {
  protected providers: ProviderRegistry;
  protected studioStore: StudioStore;
  protected workspace: WorkspaceManager;
  protected uploadStore: UploadAnalyzerStore;
  protected usageTracker: UsageTracker;
  protected smartRouter: SmartModelRouter;
  protected supervisor?: MinatoAutonomousSupervisor;
  protected continuity?: TaskContinuityManager;
  protected engineering?: MinatoEngineeringCore;
  protected researchHub?: ResearchHub;
  protected knowledgeIndex?: KnowledgeIndex;
  protected mcpManager?: McpClientManager;
  protected executionHistory?: ExecutionHistoryStore;
  protected operationalMemory?: UnifiedOperationalMemory;
  protected messageBus = new MultiAgentMessageBus();
  protected activeRuns = new Map<string, ActiveRunControl>();
  protected chronometryStore: ChronometryStore;
  protected fileWriteLocks = new Map<string, Promise<void>>();
  protected readonly leaseFilePath: string;
  protected leaseRegistry: StagedPatchManager;
  protected executionBridge: ProviderExecutionBridge;
  protected skillEngine?: SkillExecutionEngine;
  protected dispatcher?: UniversalExecutionDispatcher;
  protected verifier?: ExecutionVerifier;
  protected providerManager?: IntelligentProviderManager;
  protected permissionManager?: AutonomousPermissionManager;
  protected certificationBridge = new ExecutionCertificationBridge();
  protected progressiveRepairEngine: ProgressiveRepairEngine;
  protected syncCoordinator?: LiveStudioSyncCoordinator;
  protected continuityMemory: ProjectContinuityMemoryManager;

  constructor(
    providers: ProviderRegistry,
    studioStore: StudioStore,
    workspace: WorkspaceManager,
    uploadStore: UploadAnalyzerStore,
    usageTracker?: UsageTracker,
    smartRouter?: SmartModelRouter,
    options?: {
      supervisor?: MinatoAutonomousSupervisor;
      continuity?: TaskContinuityManager;
      engineering?: MinatoEngineeringCore;
      researchHub?: ResearchHub;
      knowledgeIndex?: KnowledgeIndex;
      mcpManager?: McpClientManager;
      executionHistory?: ExecutionHistoryStore;
      operationalMemory?: UnifiedOperationalMemory;
      continuityMemory?: ProjectContinuityMemoryManager;
    }
  ) {
    this.providers = providers;
    this.studioStore = studioStore;
    this.workspace = workspace;
    this.uploadStore = uploadStore;
    this.usageTracker =
      usageTracker || providers.getUsageTracker() || new UsageTracker();
    if (!providers.getUsageTracker()) {
      providers.setUsageTracker(this.usageTracker);
    }
    this.smartRouter =
      smartRouter || new SmartModelRouter(providers, this.usageTracker);
    this.supervisor = options?.supervisor;
    this.continuity = options?.continuity;
    this.engineering = options?.engineering;
    this.researchHub = options?.researchHub;
    this.knowledgeIndex = options?.knowledgeIndex;
    this.mcpManager = options?.mcpManager;
    this.executionHistory = options?.executionHistory;
    this.operationalMemory =
      options?.operationalMemory ||
      new UnifiedOperationalMemory(studioStore.getDataRoot(), {
        continuity: options?.continuity,
        learning: options?.engineering?.learning,
      });
    this.continuityMemory =
      options?.continuityMemory ||
      new ProjectContinuityMemoryManager(studioStore.getDataRoot());
    this.chronometryStore = new ChronometryStore(studioStore.getDataRoot());
    this.leaseFilePath = path.join(
      studioStore.getDataRoot(),
      'active-file-reservations.json'
    );
    this.leaseRegistry = new StagedPatchManager({
      leaseFilePath: this.leaseFilePath,
      autoRecoverOnInit: true,
      recoverOtherPidsOnInit: true,
    });
    this.executionBridge = new ProviderExecutionBridge(providers);
    this.progressiveRepairEngine = new ProgressiveRepairEngine({
      dataRoot: studioStore.getDataRoot(),
    });
  }

  getLeaseRegistry(): StagedPatchManager {
    return this.leaseRegistry;
  }

  getActiveFileReservations(projectPath?: string) {
    return this.leaseRegistry.getActiveReservations(projectPath);
  }

  setOperationalMemory(memory: UnifiedOperationalMemory): void {
    this.operationalMemory = memory;
  }

  getOperationalMemory(): UnifiedOperationalMemory | undefined {
    return this.operationalMemory;
  }

  setContinuityMemory(memory: ProjectContinuityMemoryManager): void {
    this.continuityMemory = memory;
  }

  getContinuityMemory(): ProjectContinuityMemoryManager {
    return this.continuityMemory;
  }

  setAutonomousControls(controls: {
    budgetManager?: AgentBudgetManager;
    retryManager?: ProviderRetryManager;
    providerManager?: IntelligentProviderManager;
    skillEngine?: SkillExecutionEngine;
    dispatcher?: UniversalExecutionDispatcher;
    verifier?: ExecutionVerifier;
    permissionManager?: AutonomousPermissionManager;
  }): void {
    this.executionBridge.setControls({
      budgetManager: controls.budgetManager,
      retryManager: controls.retryManager,
      providerManager: controls.providerManager,
    });
    if (controls.providerManager) {
      this.providerManager = controls.providerManager;
      this.smartRouter.setProviderManager(controls.providerManager);
    }
    if (controls.budgetManager) {
      this.smartRouter.setBudgetManager(controls.budgetManager);
    }
    if (controls.permissionManager) this.permissionManager = controls.permissionManager;
    if (controls.skillEngine) this.skillEngine = controls.skillEngine;
    if (controls.dispatcher) this.dispatcher = controls.dispatcher;
    if (controls.verifier) {
      this.verifier = controls.verifier;
      this.certificationBridge = new ExecutionCertificationBridge(controls.verifier);
    }
  }

  getAutonomousControls(): {
    budgetManager?: AgentBudgetManager;
    retryManager?: ProviderRetryManager;
    providerManager?: IntelligentProviderManager;
    skillEngine?: SkillExecutionEngine;
    dispatcher?: UniversalExecutionDispatcher;
    verifier: ExecutionVerifier;
    certificationBridge: ExecutionCertificationBridge;
    permissionManager?: AutonomousPermissionManager;
  } {
    return {
      ...this.executionBridge.getControls(),
      providerManager: this.providerManager,
      skillEngine: this.skillEngine,
      dispatcher: this.dispatcher,
      verifier: this.verifier || this.certificationBridge.getVerifier(),
      certificationBridge: this.certificationBridge,
      permissionManager: this.permissionManager,
    };
  }

  getRunCertification(runId: string, ownerUid = 'local') {
    const run = this.findRun(runId, ownerUid);
    if (!run) return null;
    const receiptFromVerifier = run.engineering?.executionTaskId
      ? (this.verifier || this.certificationBridge.getVerifier()).getReceipt(
          run.engineering.executionTaskId,
          ownerUid
        )
      : null;
    return {
      runId: run.id,
      status: run.status,
      unifiedPipelineState: run.engineering?.unifiedPipelineState,
      certification: run.engineering?.certification || null,
      receipt: run.engineering?.executionReceipt || receiptFromVerifier,
      receiptHash: run.engineering?.receiptHash || receiptFromVerifier?.receiptHash,
    };
  }

  getProgressiveRepairEngine(): ProgressiveRepairEngine {
    return this.progressiveRepairEngine;
  }

  setSyncCoordinator(coordinator: LiveStudioSyncCoordinator): void {
    this.syncCoordinator = coordinator;
  }

  getSyncCoordinator(): LiveStudioSyncCoordinator | undefined {
    return this.syncCoordinator;
  }

  getRunProgressiveRepair(runId: string, ownerUid = 'local') {
    const run = this.findRun(runId, ownerUid);
    if (!run) return null;
    const checkpoints = this.progressiveRepairEngine
      .getCheckpointManager()
      .listCheckpointsForRun(runId, ownerUid)
      .map((cp) => ({
        checkpointId: cp.checkpointId,
        cycleNumber: cp.cycleNumber,
        status: cp.status,
        recoverable: cp.recoverable,
        manifestSha256: cp.manifestSha256,
        filesCount: cp.files.length,
        createdAt: cp.createdAt,
        rollbackReport: cp.rollbackReport,
      }));
    return {
      runId: run.id,
      progressiveRepair: run.engineering?.progressiveRepair || null,
      checkpoints,
    };
  }

  setResearchServices(services: {
    researchHub?: ResearchHub;
    knowledgeIndex?: KnowledgeIndex;
    mcpManager?: McpClientManager;
  }): void {
    this.researchHub = services.researchHub;
    this.knowledgeIndex = services.knowledgeIndex;
    this.mcpManager = services.mcpManager;
  }

  getUsageTracker(): UsageTracker {
    return this.usageTracker;
  }

  getSmartRouter(): SmartModelRouter {
    return this.smartRouter;
  }

  getMessageBus(): MultiAgentMessageBus {
    return this.messageBus;
  }

  getEngineeringCore(): MinatoEngineeringCore | undefined {
    return this.engineering;
  }

  getSupervisor(): MinatoAutonomousSupervisor | undefined {
    return this.supervisor;
  }

  getContinuity(): TaskContinuityManager | undefined {
    return this.continuity;
  }

  getWorkspace(): WorkspaceManager {
    return this.workspace;
  }

  getActiveRunInfos(ownerUid?: string): Array<{
    runId: string;
    sessionId: string;
    projectId?: string;
    projectPath?: string;
    ownerUid: string;
    createdAt: string;
  }> {
    const cleanUid = ownerUid?.trim();
    return Array.from(this.activeRuns.values())
      .filter((ctrl) => !cleanUid || cleanUid === '*' || ctrl.ownerUid === cleanUid)
      .map((ctrl) => ({
        runId: ctrl.run.id,
        sessionId: ctrl.run.sessionId,
        projectId: ctrl.run.projectId || ctrl.run.projectMeta?.projectId,
        projectPath: ctrl.run.projectPath,
        ownerUid: ctrl.ownerUid,
        createdAt: ctrl.run.createdAt,
      }));
  }

  cancelSessionRuns(sessionId: string, ownerUid?: string, byUser = true): number {
    const cleanUid = ownerUid?.trim();
    let cancelledCount = 0;
    for (const [runId, ctrl] of Array.from(this.activeRuns.entries())) {
      if (ctrl.run.sessionId !== sessionId) continue;
      if (cleanUid && cleanUid !== '*' && ctrl.ownerUid !== cleanUid) continue;
      if (this.cancelRun(runId, undefined, byUser, cleanUid || '*')) {
        cancelledCount += 1;
      }
    }
    return cancelledCount;
  }

  getRunTelemetry(runId: string, ownerUid?: string): RunTelemetrySnapshot | undefined {
    const active = this.activeRuns.get(runId);
    if (active?.chronometer) {
      if (ownerUid && ownerUid !== '*' && active.ownerUid !== ownerUid) {
        return undefined;
      }
      return active.chronometer.snapshot();
    }
    const scopedRun = this.findRun(runId, ownerUid);
    if (ownerUid && ownerUid !== '*' && !scopedRun) {
      return undefined;
    }
    const stored = this.chronometryStore.getRun(runId);
    if (stored) return stored;
    return scopedRun?.telemetry;
  }

  listTelemetryHistory(limit = 30, ownerUid?: string): RunTelemetrySnapshot[] {
    const activeSnapshots = Array.from(this.activeRuns.values())
      .filter((c) => !ownerUid || ownerUid === '*' || c.ownerUid === ownerUid)
      .map((c) => c.chronometer?.snapshot())
      .filter((s): s is RunTelemetrySnapshot => Boolean(s));
    const persisted = this.chronometryStore.listRuns(limit).filter((snap) => {
      if (!ownerUid || ownerUid === '*') return true;
      return Boolean(this.findRun(snap.runId, ownerUid));
    });
    const seen = new Set<string>();
    const combined: RunTelemetrySnapshot[] = [];
    for (const snap of [...activeSnapshots, ...persisted]) {
      if (!seen.has(snap.runId)) {
        seen.add(snap.runId);
        combined.push(snap);
      }
    }
    return combined.slice(0, limit);
  }

  compareTelemetry(
    currentRunId: string,
    baselineRunId: string,
    ownerUid?: string
  ): RunComparisonDelta {
    const cur = this.getRunTelemetry(currentRunId, ownerUid);
    const base = this.getRunTelemetry(baselineRunId, ownerUid);
    if (!cur) throw new Error(`No existe telemetría para la ejecución ${currentRunId}.`);
    if (!base) throw new Error(`No existe telemetría para la ejecución base ${baselineRunId}.`);
    return compareTelemetryRuns(cur, base);
  }

  getActiveRun(runId: string): GlobalChatRun | undefined {
    return this.activeRuns.get(runId)?.run;
  }

  listActiveRunIds(ownerUid?: string): string[] {
    if (ownerUid !== undefined) {
      if (typeof ownerUid !== 'string') return [];
      const safeOwner = ownerUid.trim().replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128);
      if (!safeOwner) return [];
      return Array.from(this.activeRuns.entries())
        .filter(([, ctrl]) => ctrl.ownerUid === safeOwner)
        .map(([id]) => id);
    }
    return Array.from(this.activeRuns.keys());
  }

  listPausedRunIds(ownerUid?: string): string[] {
    if (ownerUid !== undefined) {
      if (typeof ownerUid !== 'string') return [];
      const safeOwner = ownerUid.trim().replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128);
      if (!safeOwner) return [];
      return Array.from(this.activeRuns.entries())
        .filter(([, ctrl]) => ctrl.paused && ctrl.ownerUid === safeOwner)
        .map(([id]) => id);
    }
    return Array.from(this.activeRuns.entries())
      .filter(([, ctrl]) => ctrl.paused)
      .map(([id]) => id);
  }

  pauseRun(runId: string, ownerUid?: string): boolean {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl || ctrl.masterAbort.signal.aborted) return false;
    if (ownerUid && ownerUid !== '*' && ctrl.ownerUid !== ownerUid) return false;
    ctrl.paused = true;
    if (ctrl.run.engineering) {
      ctrl.run.engineering.paused = true;
      ctrl.run.engineering.pausedAt = new Date().toISOString();
    }
    return true;
  }

  resumePausedRun(runId: string, ownerUid?: string): boolean {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl || !ctrl.paused) return false;
    if (ownerUid && ownerUid !== '*' && ctrl.ownerUid !== ownerUid) return false;
    ctrl.paused = false;
    if (ctrl.run.engineering) {
      ctrl.run.engineering.paused = false;
      ctrl.run.engineering.pausedAt = undefined;
    }
    const waiters = ctrl.resumeWaiters.splice(0);
    waiters.forEach((fn) => fn());
    return true;
  }

  protected async waitIfPaused(ctrl: ActiveRunControl): Promise<void> {
    if (!ctrl.paused || ctrl.masterAbort.signal.aborted) return;
    await new Promise<void>((resolve) => {
      ctrl.resumeWaiters.push(resolve);
    });
  }

  cancelRun(runId: string, agentId?: string, byUser = true, ownerUid?: string): boolean {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl) return false;
    if (ownerUid && ownerUid !== '*' && ctrl.ownerUid !== ownerUid) return false;
    if (agentId) {
      if (byUser) ctrl.userCancelledAgents.add(agentId);
      const cancelReason = byUser ? 'user_cancelled_agent' : 'agent_aborted';
      ctrl.patchManager?.releaseAgentReservations(agentId, cancelReason, runId);
      this.leaseRegistry.releaseAgentReservations(agentId, cancelReason, runId);
      const agentCtrl = ctrl.agentAborts.get(agentId);
      if (agentCtrl) {
        agentCtrl.abort();
        return true;
      }
      return false;
    }
    if (byUser) ctrl.userCancelledRun = true;
    ctrl.paused = false;
    const waiters = ctrl.resumeWaiters.splice(0);
    waiters.forEach((fn) => fn());
    ctrl.masterAbort.abort();
    const runCancelReason = byUser ? 'user_cancelled_run' : 'run_aborted';
    ctrl.patchManager?.releaseRunReservations(runId, runCancelReason);
    this.leaseRegistry.releaseRunReservations(runId, runCancelReason);
    ctrl.run.status = 'cancelled';
    ctrl.run.finishedAt = new Date().toISOString();
    if (ctrl.chronometer) {
      const snap = ctrl.chronometer.finishRun('cancelled');
      ctrl.run.telemetry = snap;
      ctrl.run.durationMs = snap.project.durationMs;
      this.chronometryStore.saveSnapshot(snap);
    }
    const task = this.studioStore.getTask(ctrl.taskId, ctrl.ownerUid);
    if (task && task.status === 'running') {
      this.studioStore.upsertTask({
        ...task,
        status: 'cancelled',
        finishedAt: ctrl.run.finishedAt,
        durationMs: ctrl.run.durationMs ?? (Date.now() - Date.parse(task.startedAt)),
        error: byUser
          ? 'Cancelado manualmente por el usuario.'
          : 'Ejecución interrumpida internamente.',
      });
    }
    if (this.continuity) {
      this.continuity.saveCheckpoint({
        ownerUid: ctrl.ownerUid,
        taskId: ctrl.taskId,
        run: ctrl.run,
        currentRound: Math.max(1, ctrl.run.rounds.length),
        status: byUser ? 'user_cancelled' : 'interrupted',
        completedAgentIds: [],
        failedAgentIds: [],
        cancelledByUser: byUser,
      });
    }
    return true;
  }

  addLiveNote(runId: string, content: string, ownerUid?: string): GlobalLiveNote | null {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl) return null;
    if (ownerUid && ownerUid !== '*' && ctrl.ownerUid !== ownerUid) return null;
    const note: GlobalLiveNote = {
      id: `note-${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: content.trim(),
      createdAt: new Date().toISOString(),
    };
    ctrl.run.liveNotes.push(note);
    return note;
  }

  protected resolveOrchestratorTarget(
    preferredProvider: string | undefined,
    preferredModel: string | undefined,
    freeModeOnly: boolean,
    allowPaid: boolean,
    ownerUid = 'local'
  ): { provider: string; model: string } {
    const available = this.providers.availableProviders(ownerUid);
    if (available.length === 0) {
      throw new Error(
        'No hay proveedores disponibles para ejecutar el Orquestador de Chat Global.'
      );
    }
    const orderedCandidates = preferredProvider
      ? [preferredProvider, ...available]
      : available;
    const healthyFirst = orderedCandidates.filter((c) => this.providers.hasHealthyKey(c, ownerUid));
    const candidates =
      healthyFirst.length > 0
        ? [
            ...healthyFirst,
            ...orderedCandidates.filter((c) => !healthyFirst.includes(c)),
          ]
        : orderedCandidates;
    for (const candidate of candidates) {
      if (!available.includes(candidate)) continue;
      if (
        !this.providers.hasHealthyKey(candidate, ownerUid) &&
        this.usageTracker.isProviderKeyInvalid(candidate, ownerUid)
      ) {
        continue;
      }
      const cfg = this.providers.get(candidate, ownerUid);
      if (!cfg) continue;
      const model =
        candidate === preferredProvider && preferredModel?.trim()
          ? preferredModel.trim()
          : cfg.model;
      try {
        this.providers.checkFreeModeCompliance(candidate, model, freeModeOnly, allowPaid, ownerUid);
        return { provider: candidate, model };
      } catch {
        if (candidate === preferredProvider && preferredProvider) {
          throw new Error(
            `El proveedor orquestador "${candidate}" (${model}) no cumple con el Modo Gratis activo.`
          );
        }
      }
    }
    throw new Error(
      'Ningún proveedor activo cumple con el Modo Gratis actual. Configura un proveedor gratuito (Groq, Gemini, OpenRouter :free, Pollinations, Ollama) o desactiva el Modo Gratis.'
    );
  }

  // Firmas abstractas de los métodos implementados en las capas siguientes
  // (Fase 4): permiten que cada capa llame a métodos de capas posteriores
  // con tipado, sin emitir código en runtime.
  protected abstract buildWorkspaceContext(instruction: string, projectPath: string, ownerUid?: string): string;
  protected abstract runAuditorToolchain(projectPath: string, agent: AgentProfile, allowExecTests: boolean, inspectionCache?: RunInspectionCache, ownerUid?: string): Promise<{ contextReport: string; logs: AgentToolExecutionLog[]; hasErrors: boolean }>;
  protected abstract runDesignerToolchain(instruction: string, projectPath: string, agent: AgentProfile, freeModeOnly: boolean, allowPaid: boolean, inspectionCache?: RunInspectionCache, ownerUid?: string): Promise<{ contextReport: string; logs: AgentToolExecutionLog[]; assetUrls: string[] }>;
  protected abstract runSpecializedToolchainForAgent(options: {
    agent: AgentProfile;
    instruction: string;
    projectPath: string;
    allowExecTests: boolean;
    freeModeOnly: boolean;
    allowPaid: boolean;
    uploadedRecords: AnalyzedUploadRecord[];
    docRecords: StoredDocumentItem[];
    inspectionCache?: RunInspectionCache;
    ownerUid?: string;
    incrementalTargets?: string[];
    ownedPathPatterns?: string[];
    authorizedPaths?: string[];
  }): Promise<{
    contextReport: string;
    logs: AgentToolExecutionLog[];
    assetUrls: string[];
    hasErrors: boolean;
  }>;
  protected abstract applyWorkspaceActionsForAgent(agent: AgentProfile, outputText: string, projectPath: string, allowWorkspaceWrite: boolean, override?: ManualAgentOverride, ownerUid?: string, patchManager?: StagedPatchManager, taskIdForPatch?: string, incrementalOpts?: {
      incrementalMode: boolean;
      authorizedPaths?: string[];
      instruction: string;
      runId?: string;
      sessionId?: string;
      executionId?: string;
      taskId?: string;
      projectId?: string;
      agentBaseSnapshots?: Map<string, { sha256: string | null; content: string | null }>;
      /** Fase 14: plan compartido para hacer cumplir la propiedad de archivos. */
      sharedPlan?: import('../types.ts').SharedRunPlan;
      /** Fase 14.5: modo efectivo de la corrida y si el workspace era greenfield. */
      runMode?: 'create' | 'fix' | 'continue';
      greenfield?: boolean;
    }): {
    touched: string[];
    logs: AgentToolExecutionLog[];
    incompleteFiles: Array<{ path: string; report: FileCompletenessReport; content: string }>;
    rewriteConversionFailures: Array<{ path: string; reason: string }>;
    /** Fase 14.5: intentos de solo metadatos bloqueados en greenfield. */
    metadataOnlyPaths: string[];
    /** Fase 14.6: parches que no aplicaron (diff mal formado/search ambiguo). */
    patchApplyFailures: Array<{ path: string; reason: string }>;
  };
  protected abstract withFileWriteLock<T>(fileKey: string, fn: () => Promise<T> | T): Promise<T>;
  protected abstract applyWorkspaceActionsForAgentLocked(agent: AgentProfile, outputText: string, projectPath: string, allowWorkspaceWrite: boolean, override?: ManualAgentOverride, ownerUid?: string, patchManager?: StagedPatchManager, taskIdForPatch?: string, incrementalOpts?: {
      incrementalMode: boolean;
      authorizedPaths?: string[];
      instruction: string;
      runId?: string;
      sessionId?: string;
      executionId?: string;
      taskId?: string;
      projectId?: string;
      agentBaseSnapshots?: Map<string, { sha256: string | null; content: string | null }>;
      /** Fase 14: plan compartido para hacer cumplir la propiedad de archivos. */
      sharedPlan?: import('../types.ts').SharedRunPlan;
      /** Fase 14.5: modo efectivo de la corrida y si el workspace era greenfield. */
      runMode?: 'create' | 'fix' | 'continue';
      greenfield?: boolean;
    }): Promise<{
    touched: string[];
    logs: AgentToolExecutionLog[];
    incompleteFiles: Array<{ path: string; report: FileCompletenessReport; content: string }>;
    rewriteConversionFailures: Array<{ path: string; reason: string }>;
    /** Fase 14.5: intentos de solo metadatos bloqueados en greenfield. */
    metadataOnlyPaths: string[];
    /** Fase 14.6: parches que no aplicaron (diff mal formado/search ambiguo). */
    patchApplyFailures: Array<{ path: string; reason: string }>;
  }>;
  protected abstract detectRoundContradictions(executions: GlobalAgentExecution[], auditorHasErrors: boolean): string[];
  abstract runStream(input: GlobalChatRunInput, externalSignal?: AbortSignal): AsyncGenerator<GlobalChatEvent>;
  abstract resumeFromCheckpoint(runId: string, options?: {
      forceManualResume?: boolean;
      allowPaid?: boolean;
      ownerUid?: string;
      projectId?: string;
      projectPath?: string;
      canonicalProjectRoot?: string;
    }, externalSignal?: AbortSignal): AsyncGenerator<GlobalChatEvent>;
  abstract previewRunCodeToWorkspace(options: {
    runId: string;
    sessionId?: string;
    projectPath?: string;
    projectId?: string;
    ownerUid?: string;
  }): {
    projectPath: string;
    files: Array<{
      path: string;
      action: 'create' | 'modify' | 'delete';
      exists: boolean;
      diff: string;
      contentHash: string;
      blockedReason?: string;
    }>;
  };
  abstract applyRunCodeToWorkspace(options: {
    runId: string;
    sessionId?: string;
    projectPath?: string;
    projectId?: string;
    ownerUid?: string;
    acceptedFiles?: Array<{ path: string; contentHash: string; deleteConfirmed?: boolean }>;
  }): {
    appliedFiles: string[];
    skippedFiles: Array<{ path: string; reason: string }>;
    projectPath: string;
    run: GlobalChatRun;
  };
  abstract findRun(runId: string, ownerUid?: string): GlobalChatRun | undefined;
  abstract generateExecutionReport(runId: string, format?: 'json' | 'markdown' | 'html', ownerUid?: string): { filename: string; mimeType: string; content: string };
}
