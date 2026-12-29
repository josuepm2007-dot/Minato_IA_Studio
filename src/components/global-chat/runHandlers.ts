import type { MemoryScope, UploadedAttachment, RoutingAssignment, StructuredExecutionPlan, GlobalSessionProjectBindingMode, GlobalAgentExecution, GlobalChatMode, CoordinationMode, RoutingProfile, ManualAgentOverride, AgentProfile, GlobalSession, ProjectRecord, GlobalChatRun, ContextOptimizationNotice, ContextOverflowAlert, RunTelemetrySnapshot, OrchestratorStageId, EngineeringPhase, EngineeringRunExtension, StructuredBusMessage, TeamAdaptationEvent, RecoveryEvent, IntelligenceIncidentRecord, ProjectLifecycleSnapshot, GlobalLiveNote } from '../../types';
import { apiFetch, readJsonResponse } from '../../utils/http';
import { validateContextCoherence } from '../../utils/autonomousPlanState';
import React from 'react';
import type { SavedProviderRecord } from '../../utils/providerStorage';

export interface SelectionHandlersDeps {
  setSelectedAgentIds: React.Dispatch<React.SetStateAction<string[]>>;
  setMemoryScopes: React.Dispatch<React.SetStateAction<MemoryScope[]>>;
  setUploading: React.Dispatch<React.SetStateAction<boolean>>;
  setUploadedAttachments: React.Dispatch<React.SetStateAction<UploadedAttachment[]>>;
  onStatusMessage: (msg: string) => void;
  onAlert: (title: string, message: string) => Promise<void>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  effectiveSelectionScope: "catalog" | "selected";
  selectedAgentIds: string[];
  setPreviewingRouting: React.Dispatch<React.SetStateAction<boolean>>;
  instruction: string;
  mode: GlobalChatMode;
  coordinationMode: CoordinationMode;
  routingProfile: RoutingProfile;
  allowWorkspaceWrite: boolean;
  buildManualOverridesArray: () => ManualAgentOverride[];
  maxRounds: number;
  allowPaid: boolean;
  getSavedProvidersForSync: () => SavedProviderRecord[];
  setLiveRoutingAssignments: React.Dispatch<React.SetStateAction<RoutingAssignment[]>>;
  setLiveStructuredPlan: React.Dispatch<React.SetStateAction<StructuredExecutionPlan | null>>;
  setLiveTotalCatalog: React.Dispatch<React.SetStateAction<number>>;
  setLiveComplexity: React.Dispatch<React.SetStateAction<"" | "simple" | "moderate" | "complex">>;
  agents: AgentProfile[];
}

export function createSelectionHandlers(deps: SelectionHandlersDeps) {
  const { setSelectedAgentIds, setMemoryScopes, setUploading, setUploadedAttachments, onStatusMessage, onAlert, fileInputRef, effectiveSelectionScope, selectedAgentIds, setPreviewingRouting, instruction, mode, coordinationMode, routingProfile, allowWorkspaceWrite, buildManualOverridesArray, maxRounds, allowPaid, getSavedProvidersForSync, setLiveRoutingAssignments, setLiveStructuredPlan, setLiveTotalCatalog, setLiveComplexity, agents } = deps;
  const toggleAgentSelection = (id: string) => {
    setSelectedAgentIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleMemoryScope = (scope: MemoryScope) => {
    setMemoryScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const formData = new FormData();
      // Fase 21: adjuntar en Chat Global no guarda en Documentos ni indexa
      // en RAG hasta que Josué lo pida; el aviso lo dice claro.
      formData.append('saveToDocuments', 'false');
      for (const file of files.slice(0, 10)) {
        formData.append('files', file);
      }
      const res = await apiFetch('/api/files/analyze', {
        method: 'POST',
        body: formData,
      });
      const data = await readJsonResponse<{
        files?: UploadedAttachment[];
        notice?: string;
      }>(res, 'Error analizando archivos.');
      setUploadedAttachments((prev) => [...prev, ...(data.files || [])]);
      onStatusMessage(
        data.notice ||
          `${data.files?.length || 0} archivo(s) listos para Chat Global (sin guardar en Documentos)`
      );
    } catch (err: unknown) {
      await onAlert('Archivos', err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };


  const handlePreviewRouting = async () => {
    if (effectiveSelectionScope === 'selected' && selectedAgentIds.length === 0) return;
    setPreviewingRouting(true);
    try {
      const res = await apiFetch('/api/global-chat/routing-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: instruction.trim() || 'Previsualización de asignación multiagente',
          agentIds:
            effectiveSelectionScope === 'catalog' ? [] : selectedAgentIds,
          mode,
          coordinationMode,
          selectionScope: effectiveSelectionScope,
          routingProfile,
          allowWorkspaceWrite,
          autoSelectAgents: coordinationMode === 'auto',
          manualOverrides: buildManualOverridesArray(),
          maxRounds,
          allowPaid,
          providerConfigs: getSavedProvidersForSync(),
        }),
      });
      const data = await readJsonResponse<{
        complexity?: { level?: 'simple' | 'moderate' | 'complex' };
        assignments?: RoutingAssignment[];
        structuredPlan?: StructuredExecutionPlan;
        totalCatalogAgents?: number;
      }>(res, 'Error calculando asignación inteligente.');
      setLiveRoutingAssignments(data.assignments || []);
      if (data.structuredPlan) {
        setLiveStructuredPlan(data.structuredPlan);
      }
      if (typeof data.totalCatalogAgents === 'number') {
        setLiveTotalCatalog(data.totalCatalogAgents);
      }
      if (data.complexity?.level) {
        setLiveComplexity(data.complexity.level);
      }
      onStatusMessage(
        `Smart Router: ${(data.assignments || []).length} agente(s) seleccionados de ${data.totalCatalogAgents || agents.length}`
      );
    } catch (err: unknown) {
      await onAlert('Smart Router', err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewingRouting(false);
    }
  };

  return { toggleAgentSelection, toggleMemoryScope, handleUploadFiles, handlePreviewRouting };
}

export interface HandleRunGlobalChatDeps {
  instruction: string;
  onAlert: (title: string, message: string) => Promise<void>;
  effectiveSelectionScope: "catalog" | "selected";
  selectedAgentIds: string[];
  availableProviders: string[];
  boundProjectId: string;
  boundProjectPath: string;
  boundProjectName: string;
  activeSession: GlobalSession | null;
  sessionMatchedProject: ProjectRecord | null;
  displayedHistoryRun: GlobalChatRun | null;
  projectBindingMode: GlobalSessionProjectBindingMode;
  normalizedOwnerUid: string;
  knownProjectIdentities: { projectId: string; path: string; }[];
  setClarificationPendingInstruction: React.Dispatch<React.SetStateAction<string | null>>;
  allowWorkspaceWrite: boolean;
  manualReadOnlyLock: boolean;
  setAllowWorkspaceWrite: React.Dispatch<React.SetStateAction<boolean>>;
  abortRef: React.RefObject<AbortController | null>;
  setRunning: React.Dispatch<React.SetStateAction<boolean>>;
  setPaused: React.Dispatch<React.SetStateAction<boolean>>;
  setContextNotice: React.Dispatch<React.SetStateAction<ContextOptimizationNotice | null>>;
  setContextOverflow: React.Dispatch<React.SetStateAction<ContextOverflowAlert | null>>;
  setLiveElapsedMs: React.Dispatch<React.SetStateAction<number>>;
  setLiveTelemetry: React.Dispatch<React.SetStateAction<RunTelemetrySnapshot | null>>;
  setFetchedHistoryTelemetry: React.Dispatch<React.SetStateAction<RunTelemetrySnapshot | null>>;
  setLiveStageId: React.Dispatch<React.SetStateAction<OrchestratorStageId>>;
  setLiveStageLabel: React.Dispatch<React.SetStateAction<string>>;
  telemetryAnchorRef: React.RefObject<{ backendMs: number; clientMono: number; } | null>;
  setCurrentPhase: React.Dispatch<React.SetStateAction<EngineeringPhase>>;
  setCompletedPhases: React.Dispatch<React.SetStateAction<EngineeringPhase[]>>;
  setLiveEngineering: React.Dispatch<React.SetStateAction<EngineeringRunExtension | null>>;
  setBusMessages: React.Dispatch<React.SetStateAction<StructuredBusMessage[]>>;
  onBusyChange: (busy: boolean) => void;
  setLivePlan: React.Dispatch<React.SetStateAction<string>>;
  setLiveStructuredPlan: React.Dispatch<React.SetStateAction<StructuredExecutionPlan | null>>;
  setLiveTeamAdaptations: React.Dispatch<React.SetStateAction<TeamAdaptationEvent[]>>;
  setLiveTotalCatalog: React.Dispatch<React.SetStateAction<number>>;
  agents: AgentProfile[];
  setLiveRoutingAssignments: React.Dispatch<React.SetStateAction<RoutingAssignment[]>>;
  setLiveComplexity: React.Dispatch<React.SetStateAction<"" | "simple" | "moderate" | "complex">>;
  setLiveRecoveryLog: React.Dispatch<React.SetStateAction<RecoveryEvent[]>>;
  setLiveSupervisorEvents: React.Dispatch<React.SetStateAction<{ incident: IntelligenceIncidentRecord; message: string; }[]>>;
  setLastCheckpointInfo: React.Dispatch<React.SetStateAction<{ checkpointId: string; currentRound: number; status: string; } | null>>;
  setLiveInterruptionInfo: React.Dispatch<React.SetStateAction<{ checkpointId: string; reason: string; missingCapabilities: string[]; unavailableProviders: string[]; completedFiles: string[]; pendingAgentIds: string[]; } | null>>;
  setLiveTouchedFiles: React.Dispatch<React.SetStateAction<string[]>>;
  setLiveRunProjectPath: React.Dispatch<React.SetStateAction<string>>;
  setLiveProjectLifecycle: React.Dispatch<React.SetStateAction<ProjectLifecycleSnapshot | null>>;
  setInlinePreviewOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setInlinePreviewUrl: React.Dispatch<React.SetStateAction<string>>;
  setInlinePreviewError: React.Dispatch<React.SetStateAction<string>>;
  setInlinePreviewRuntimeErrors: React.Dispatch<React.SetStateAction<{ id: string; kind: "error" | "warn"; message: string; detail?: string | undefined; }[]>>;
  setLiveSynthesis: React.Dispatch<React.SetStateAction<string>>;
  setLiveContradictions: React.Dispatch<React.SetStateAction<string[]>>;
  setLiveNotes: React.Dispatch<React.SetStateAction<GlobalLiveNote[]>>;
  setCurrentRoundNum: React.Dispatch<React.SetStateAction<number>>;
  setActiveRunId: React.Dispatch<React.SetStateAction<string>>;
  onStatusMessage: (msg: string) => void;
  enabledAgents: AgentProfile[];
  coordinationMode: CoordinationMode;
  manualOverrides: Record<string, ManualAgentOverride>;
  unlockedProviders: string[];
  setLiveExecutions: React.Dispatch<React.SetStateAction<Record<string, GlobalAgentExecution>>>;
  sessions: GlobalSession[];
  mode: GlobalChatMode;
  routingProfile: RoutingProfile;
  buildManualOverridesArray: () => ManualAgentOverride[];
  maxRounds: number;
  orchestratorProvider: string;
  allowPaid: boolean;
  uploadedAttachments: UploadedAttachment[];
  selectedDocumentIds: string[];
  memoryScopes: MemoryScope[];
  runMode: 'create' | 'fix' | 'continue' | 'auto';
  getSavedProvidersForSync: () => SavedProviderRecord[];
  consumeGlobalRunStream: (initialRes: Response, controller: AbortController) => Promise<{ contextOverflowTriggered: boolean; }>;
  onRefreshSessions: () => Promise<void>;
  onRefreshTasks: () => Promise<void>;
  refreshUsageSnapshot: () => Promise<void>;
}

export function createHandleRunGlobalChat(deps: HandleRunGlobalChatDeps) {
  const { instruction, onAlert, effectiveSelectionScope, selectedAgentIds, availableProviders, boundProjectId, boundProjectPath, boundProjectName, activeSession, sessionMatchedProject, displayedHistoryRun, projectBindingMode, normalizedOwnerUid, knownProjectIdentities, setClarificationPendingInstruction, allowWorkspaceWrite, manualReadOnlyLock, setAllowWorkspaceWrite, abortRef, setRunning, setPaused, setContextNotice, setContextOverflow, setLiveElapsedMs, setLiveTelemetry, setFetchedHistoryTelemetry, setLiveStageId, setLiveStageLabel, telemetryAnchorRef, setCurrentPhase, setCompletedPhases, setLiveEngineering, setBusMessages, onBusyChange, setLivePlan, setLiveStructuredPlan, setLiveTeamAdaptations, setLiveTotalCatalog, agents, setLiveRoutingAssignments, setLiveComplexity, setLiveRecoveryLog, setLiveSupervisorEvents, setLastCheckpointInfo, setLiveInterruptionInfo, setLiveTouchedFiles, setLiveRunProjectPath, setLiveProjectLifecycle, setInlinePreviewOpen, setInlinePreviewUrl, setInlinePreviewError, setInlinePreviewRuntimeErrors, setLiveSynthesis, setLiveContradictions, setLiveNotes, setCurrentRoundNum, setActiveRunId, onStatusMessage, enabledAgents, coordinationMode, manualOverrides, unlockedProviders, setLiveExecutions, sessions, mode, routingProfile, buildManualOverridesArray, maxRounds, orchestratorProvider, allowPaid, uploadedAttachments, selectedDocumentIds, memoryScopes, runMode, getSavedProvidersForSync, consumeGlobalRunStream, onRefreshSessions, onRefreshTasks, refreshUsageSnapshot } = deps;
  const handleRunGlobalChat = async (options?: {
    reducedContext?: boolean;
    instructionOverride?: string;
    forceStandaloneQuery?: boolean;
    overrideBinding?: {
      sessionId: string;
      projectId?: string;
      projectPath?: string;
      projectName?: string;
      operationIntent: GlobalSessionProjectBindingMode;
    };
  }) => {
    const cleanInstruction = (options?.instructionOverride ?? instruction).trim();
    if (!cleanInstruction) {
      await onAlert(
        'Chat Global',
        'Escribe la instrucción principal para distribuir entre los agentes.'
      );
      return;
    }
    if (effectiveSelectionScope === 'selected' && selectedAgentIds.length === 0) {
      await onAlert(
        'Chat Global',
        'Selecciona al menos un agente o activa "Catálogo autónomo".'
      );
      return;
    }
    if (availableProviders.length === 0) {
      await onAlert(
        'Chat Global',
        'No hay proveedores de IA configurados y activos. Configura al menos uno en Proveedores.'
      );
      return;
    }

    // Strictly derive effective project identity from overrideBinding or the active session's bound project.
    // Never fall back to unrelated historical runs, live UI state, or the global workspace project.
    const effProjectId =
      options?.overrideBinding !== undefined
        ? options.overrideBinding.projectId || ''
        : boundProjectId;
    const effProjectPath =
      options?.overrideBinding !== undefined
        ? options.overrideBinding.projectPath || ''
        : boundProjectPath;
    const effProjectName =
      options?.overrideBinding !== undefined
        ? options.overrideBinding.projectName || ''
        : boundProjectName;
    const hasExistingSessionProject = Boolean(
      (effProjectId || effProjectPath) &&
        ((activeSession?.runs?.length || 0) > 0 ||
          (sessionMatchedProject?.fileCount || 0) > 0 ||
          (displayedHistoryRun?.projectId === effProjectId &&
            (displayedHistoryRun?.touchedFiles?.length || 0) > 0))
    );
    const effOperationIntent: GlobalSessionProjectBindingMode =
      options?.overrideBinding?.operationIntent ||
      (projectBindingMode === 'new_project' && hasExistingSessionProject
        ? 'update_project'
        : projectBindingMode);

    if (effProjectId || effProjectPath) {
      const coherence = validateContextCoherence(
        {
          ownerUid: normalizedOwnerUid,
          sessionId: options?.overrideBinding?.sessionId || activeSession?.id || '',
          projectId: effProjectId,
          projectPath: effProjectPath,
        },
        {
          knownProjects: knownProjectIdentities,
          requiresMutation: effOperationIntent === 'update_project',
        }
      );
      if (!coherence.ok) {
        await onAlert('Aislamiento de contexto', coherence.message);
        return;
      }
    }

    const isBuildLikeInstruction =
      /\b(crea|construye|desarrolla|implementa|genera|corrige|arregla|refactoriza|programa|dise[ñn]a\s+e\s+implementa|web\s*app|p[aá]gina\s*web|sitio\s*web|landing|html|index\.html|cli|backend|frontend|full[\s-]?stack|api|three\.?js|webgl|3d|simulador|videojuego|aplicaci[oó]n|app|dashboard|panel\s+administrativo|build|create|develop|implement)\b/i.test(
        cleanInstruction
      );
    const referencesExistingProjectPhrase =
      /\b(proyecto\s+activo|este\s+proyecto|proyecto\s+actual|current\s+project|active\s+project|actualiza\s+(?:el\s+)?proyecto|modifica\s+(?:el\s+)?proyecto)\b/i.test(
        cleanInstruction
      );

    // If no project is selected in Chat Global, ask user instead of silently grabbing any previous project.
    if (
      effOperationIntent === 'unselected' &&
      !effProjectId &&
      !effProjectPath &&
      !options?.forceStandaloneQuery &&
      (isBuildLikeInstruction || referencesExistingProjectPhrase)
    ) {
      setClarificationPendingInstruction(cleanInstruction);
      return;
    }

    let effectiveAllowWrite = options?.forceStandaloneQuery ? false : allowWorkspaceWrite;
    if (
      !options?.forceStandaloneQuery &&
      !effectiveAllowWrite &&
      !manualReadOnlyLock &&
      isBuildLikeInstruction
    ) {
      effectiveAllowWrite = true;
      setAllowWorkspaceWrite(true);
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setPaused(false);
    setContextNotice(null);
    setContextOverflow(null);
    setLiveElapsedMs(0);
    setLiveTelemetry(null);
    setFetchedHistoryTelemetry(null);
    setLiveStageId('analysis');
    setLiveStageLabel('1. Análisis y comprensión');
    telemetryAnchorRef.current = { backendMs: 0, clientMono: performance.now() };
    setCurrentPhase('PLAN');
    setCompletedPhases([]);
    setLiveEngineering(null);
    setBusMessages([]);
    onBusyChange(true);
    setLivePlan('');
    setLiveStructuredPlan(null);
    setLiveTeamAdaptations([]);
    setLiveTotalCatalog(agents.length);
    setLiveRoutingAssignments([]);
    setLiveComplexity('');
    setLiveRecoveryLog([]);
    setLiveSupervisorEvents([]);
    setLastCheckpointInfo(null);
    setLiveInterruptionInfo(null);
    setLiveTouchedFiles([]);
    setLiveRunProjectPath('');
    setLiveProjectLifecycle(null);
    setInlinePreviewOpen(false);
    setInlinePreviewUrl('');
    setInlinePreviewError('');
    setInlinePreviewRuntimeErrors([]);
    setLiveSynthesis('');
    setLiveContradictions([]);
    setLiveNotes([]);
    setCurrentRoundNum(1);
    setActiveRunId('');
    onStatusMessage(
      effectiveSelectionScope === 'catalog'
        ? `Analizando capacidades de ${enabledAgents.length} agentes para organizar el equipo...`
        : `Coordinando ${selectedAgentIds.length} agentes (${coordinationMode === 'auto' ? 'Modo Automático' : 'Modo Manual'})...`
    );

    // Pre-seed cards ONLY for explicit selection/manual mode; in autonomous catalog mode let routing_assignments/orchestrator_plan populate exact selected team
    const initialMap: Record<string, GlobalAgentExecution> = {};
    if (effectiveSelectionScope === 'selected') {
      for (const id of selectedAgentIds) {
        const ag = agents.find((a) => a.id === id);
        if (!ag) continue;
        const ov = coordinationMode === 'manual' ? manualOverrides[id] : undefined;
        initialMap[id] = {
          agentId: ag.id,
          agentName: ag.name,
          role: ag.role,
          specializedRole: ag.specializedRole,
          domain: ag.domain,
          specialty: ov?.specialty || ag.specialty,
          providerName:
            ov?.providerName || ag.providerName || unlockedProviders[0] || availableProviders[0] || '',
          modelId: ov?.modelId || ag.modelId || '',
          status: 'connecting',
          task: ov?.assignedTask || 'Esperando distribución del orquestador...',
          round: 1,
          progress: 5,
          output: '',
          toolLogs: [],
          recoveryEvents: [],
        };
      }
    }
    setLiveExecutions(initialMap);

    try {
      const sessionId =
        options?.overrideBinding?.sessionId ||
        activeSession?.id ||
        sessions[0]?.id ||
        'global-default';
      const res = await apiFetch('/api/global-chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          sessionId,
          instruction: cleanInstruction,
          agentIds:
            effectiveSelectionScope === 'catalog' ? [] : selectedAgentIds,
          mode,
          coordinationMode,
          selectionScope: effectiveSelectionScope,
          routingProfile,
          allowWorkspaceWrite: effectiveAllowWrite,
          autoSelectAgents: coordinationMode === 'auto',
          manualOverrides: buildManualOverridesArray(),
          maxRounds: mode === 'parallel' ? 1 : maxRounds,
          orchestratorProvider: orchestratorProvider || unlockedProviders[0] || availableProviders[0],
          allowPaid,
          attachmentIds: uploadedAttachments.map((a) => a.id),
          documentIds: selectedDocumentIds,
          projectId: effProjectId || undefined,
          projectName: effProjectName || undefined,
          projectPath: effProjectPath || undefined,
          operationIntent: effOperationIntent,
          runMode,
          memoryScopes,
          reducedContext: Boolean(options?.reducedContext),
          providerConfigs: getSavedProvidersForSync(),
        }),
      });

      if (!res.ok) {
        await readJsonResponse(res, 'No se pudo iniciar la ejecución global.');
      }

      const { contextOverflowTriggered } = await consumeGlobalRunStream(res, controller);
      if (contextOverflowTriggered) return;

      await onRefreshSessions();
      await onRefreshTasks();
      await refreshUsageSnapshot();
    } catch (err: unknown) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        onStatusMessage('Ejecución global detenida');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        onStatusMessage('Error en Chat Global');
        await onAlert('Chat Global - Error', msg);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setRunning(false);
      onBusyChange(false);
      onRefreshTasks().catch(() => {});
    }
  };

  return handleRunGlobalChat;
}

export interface LiveControlHandlersDeps {
  userCancelledRef: React.RefObject<boolean>;
  activeRunId: string;
  activeRunIdRef: React.RefObject<string>;
  abortRef: React.RefObject<AbortController | null>;
  setRunning: React.Dispatch<React.SetStateAction<boolean>>;
  onBusyChange: (busy: boolean) => void;
  onStatusMessage: (msg: string) => void;
  liveNoteDraft: string;
  setLiveNoteDraft: React.Dispatch<React.SetStateAction<string>>;
  onAlert: (title: string, message: string) => Promise<void>;
  running: boolean;
  paused: boolean;
  setPaused: React.Dispatch<React.SetStateAction<boolean>>;
}

export function createLiveControlHandlers(deps: LiveControlHandlersDeps) {
  const { userCancelledRef, activeRunId, activeRunIdRef, abortRef, setRunning, onBusyChange, onStatusMessage, liveNoteDraft, setLiveNoteDraft, onAlert, running, paused, setPaused } = deps;
  const handleCancelAll = async () => {
    userCancelledRef.current = true;
    const targetId = activeRunId || activeRunIdRef.current;
    if (targetId) {
      try {
        await apiFetch('/api/global-chat/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId: targetId }),
        });
      } catch {
        // ignore
      }
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setRunning(false);
    onBusyChange(false);
    onStatusMessage('Ejecución multiagente cancelada');
  };

  const handleCancelAgent = async (agentId: string) => {
    if (!activeRunId) return;
    try {
      await apiFetch('/api/global-chat/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId, agentId }),
      });
    } catch {
      // ignore
    }
  };

  const handleSendLiveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRunId || !liveNoteDraft.trim()) return;
    const text = liveNoteDraft.trim();
    setLiveNoteDraft('');
    try {
      await apiFetch('/api/global-chat/live-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId, content: text }),
      });
    } catch (err: unknown) {
      await onAlert(
        'Nota en vivo',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  // Decide which executions/synthesis to render: live run OR selected historical run

  const handleTogglePause = async () => {
    if (!activeRunId || !running) return;
    const endpoint = paused
      ? '/api/global-chat/resume-live'
      : '/api/global-chat/pause';
    try {
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId }),
      });
      await readJsonResponse(res, 'No se pudo cambiar estado de pausa.');
      setPaused(!paused);
    } catch (err: unknown) {
      await onAlert('Control en vivo', err instanceof Error ? err.message : String(err));
    }
  };

  return { handleCancelAll, handleCancelAgent, handleSendLiveNote, handleTogglePause };
}
