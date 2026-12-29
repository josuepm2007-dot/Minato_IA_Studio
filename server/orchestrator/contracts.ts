// Orquestador: contratos de entrada y eventos del chat global.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { AgentProfile, AgentRunStatus, AgentToolExecutionLog, CoordinationMode, ErrorChronometryRecord, GlobalAgentExecution, GlobalChatMode, GlobalChatRun, GlobalLiveNote, IntelligenceIncidentRecord, ManualAgentOverride, MemoryScope, OrchestratorStageId, ProjectContinuityMemory, RecoveryEvent, RoutingAssignment, RunTelemetrySnapshot, StructuredExecutionPlan, TaskCheckpointRecord, TaskTimingRecord, TeamAdaptationEvent, TokenUsageBreakdown } from '../types.ts';
import type { EngineeringPhase, RoutingProfile } from '../engineering/types.ts';
import { type ProgressiveRepairEvent, type ProgressiveRepairFinalReport, type ProgressiveRepairLimits } from './progressiveRepairEngine.ts';
import { type ProjectLifecycleSnapshot } from './projectBlueprint.ts';
import { type AgentRouteBinding } from './intelligentRoutingCoordinator.ts';
import { type CoordinatedTraceSummary } from '../engineering/coordination/globalChatBridge.ts';
import { type RunExecutionCertificationSummary } from './executionCertificationBridge.ts';
import type { ExecutionReceipt } from '../autonomous/types.ts';
import type { UnifiedPipelineState } from '../autonomous/pipelineSemantics.ts';
import type { GlobalRunMode } from '../../shared/runModes.ts';

export interface GlobalChatRunInput {
  sessionId?: string;
  instruction: string;
  agentIds: string[];
  mode: GlobalChatMode;
  coordinationMode?: CoordinationMode;
  selectionScope?: 'catalog' | 'selected';
  routingProfile?: RoutingProfile;
  allowWorkspaceWrite?: boolean;
  autoSelectAgents?: boolean;
  manualOverrides?: ManualAgentOverride[];
  maxRounds: number;
  orchestratorProvider?: string;
  orchestratorModel?: string;
  allowPaid?: boolean;
  attachmentIds?: string[];
  documentIds?: string[];
  projectPath?: string;
  projectId?: string;
  projectName?: string;
  operationIntent?: 'new_project' | 'update_project' | 'unselected';
  /** Fase 14.5: modo elegido por el usuario (crear/arreglar/continuar/auto). */
  runMode?: GlobalRunMode;
  memoryScopes?: MemoryScope[];
  allowDuplicate?: boolean;
  reducedContext?: boolean;
  repairLimits?: Partial<ProgressiveRepairLimits>;
  ownerUid?: string;
  alreadyCompletedFiles?: string[];
  /** Fase 17: hashes ya aplicados del checkpoint; no duplicar. */
  alreadyAppliedFileHashes?: Record<string, string>;
  resumedFromCheckpointId?: string;
  resumeCount?: number;
}

export type GlobalChatEvent =
  | { event: 'workspace_ready'; runId: string; projectPath: string; projectName: string }
  | { event: 'project_lifecycle'; runId: string; lifecycle: ProjectLifecycleSnapshot }
  | { event: 'run_started'; run: GlobalChatRun; taskId: string }
  | {
      event: 'routing_assignments';
      runId: string;
      assignments: RoutingAssignment[];
      complexityLevel: 'simple' | 'moderate' | 'complex';
      rationale: string;
      totalCatalogAgents?: number;
      selectionScope?: 'catalog' | 'selected';
      routeBindings?: Record<string, AgentRouteBinding>;
      preparedSkills?: Array<{
        skillId: string;
        name: string;
        state: string;
        specializedToolsAllowed: string[];
      }>;
      routingCatalogStats?: {
        totalAgents: number;
        totalRoutes: number;
        totalSkills: number;
      };
    }
  | {
      event: 'orchestrator_plan';
      runId: string;
      plan: string;
      tasks: Record<string, string>;
      structuredPlan?: StructuredExecutionPlan;
      assignments?: Array<{
        agentId: string;
        task: string;
        waveIndex: number;
        dependsOnAgentIds: string[];
        selectionReason?: string;
      }>;
    }
  | {
      event: 'team_adapted';
      runId: string;
      roundNumber: number;
      adaptation: TeamAdaptationEvent;
      totalSelected: number;
    }
  | { event: 'round_start'; runId: string; roundNumber: number }
  | {
      event: 'agent_status';
      runId: string;
      roundNumber: number;
      agentId: string;
      agentName?: string;
      role?: AgentProfile['role'];
      specializedRole?: string;
      specialty?: string;
      waveIndex?: number;
      dependsOnAgentIds?: string[];
      dependsOnNames?: string[];
      blockedByAgentIds?: string[];
      blockedByNames?: string[];
      blockerReason?: string;
      dynamicallyAdded?: boolean;
      retired?: boolean;
      selectionReason?: string;
      status: AgentRunStatus;
      progress: number;
      providerName: string;
      modelId: string;
      task?: string;
      error?: string;
      routingReason?: string;
      diversityApplied?: boolean;
    }
  | {
      event: 'agent_tool';
      runId: string;
      roundNumber: number;
      agentId: string;
      log: AgentToolExecutionLog;
    }
  | {
      event: 'recovery_event';
      runId: string;
      roundNumber: number;
      agentId: string;
      recovery: RecoveryEvent;
    }
  | {
      event: 'supervisor_event';
      runId: string;
      incident: IntelligenceIncidentRecord;
      message: string;
    }
  | {
      event: 'checkpoint_saved';
      runId: string;
      checkpointId: string;
      currentRound: number;
      status: TaskCheckpointRecord['status'];
    }
  | {
      event: 'task_interrupted';
      runId: string;
      checkpointId: string;
      reason: string;
      missingCapabilities: string[];
      unavailableProviders: string[];
      completedFiles: string[];
      pendingAgentIds: string[];
    }
  | {
      event: 'agent_delta';
      runId: string;
      roundNumber: number;
      agentId: string;
      delta: string;
    }
  | {
      event: 'agent_done';
      runId: string;
      roundNumber: number;
      execution: GlobalAgentExecution;
    }
  | { event: 'live_note'; runId: string; note: GlobalLiveNote }
  | { event: 'contradictions'; runId: string; roundNumber: number; items: string[] }
  | { event: 'usage_update'; runId: string; usageTotals: TokenUsageBreakdown }
  | { event: 'synthesis_start'; runId: string; provider: string; model: string }
  | { event: 'synthesis_delta'; runId: string; delta: string }
  | { event: 'phase_change'; runId: string; phase: EngineeringPhase; paused?: boolean }
  | { event: 'stage_change'; runId: string; stageId: OrchestratorStageId; label: string }
  | { event: 'telemetry_update'; runId: string; telemetry: RunTelemetrySnapshot }
  | { event: 'task_timing'; runId: string; task: TaskTimingRecord }
  | { event: 'error_recorded'; runId: string; errorRecord: ErrorChronometryRecord }
  | { event: 'error_resolved'; runId: string; errorRecord: ErrorChronometryRecord }
  | {
      event: 'context_optimized';
      runId: string;
      agentId?: string;
      estimatedTokensBefore: number;
      estimatedTokensAfter: number;
      maxInputTokens: number;
      compactedComponents: string[];
      retryPass?: boolean;
    }
  | {
      event: 'pipeline_trace';
      runId: string;
      trace: CoordinatedTraceSummary;
    }
  | {
      event: 'execution_certified';
      runId: string;
      certification: RunExecutionCertificationSummary;
      receipt: ExecutionReceipt;
      pipelineState: UnifiedPipelineState;
    }
  | {
      event: 'progressive_repair_event';
      runId: string;
      repairEvent: ProgressiveRepairEvent;
    }
  | {
      event: 'progressive_repair_report';
      runId: string;
      report: ProgressiveRepairFinalReport;
    }
  | {
      event: 'continuity_updated';
      runId: string;
      projectId: string;
      continuity: ProjectContinuityMemory;
    }
  | { event: 'run_done'; run: GlobalChatRun };
