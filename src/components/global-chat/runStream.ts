import type { ProjectContinuityMemory, ProjectLifecycleSnapshot, GlobalChatRun, OrchestratorStageId, RunTelemetrySnapshot, ErrorChronometryRecord, EngineeringPhase, RoutingAssignment, StructuredExecutionPlan, TeamAdaptationEvent, GlobalAgentExecution, AgentToolExecutionLog, RecoveryEvent, IntelligenceIncidentRecord, GlobalLiveNote, EngineeringRunExtension, StructuredBusMessage, ProjectRecord, AgentProfile, ContextOptimizationNotice, ContextOverflowAlert } from '../../types';
import { apiFetch, readJsonResponse } from '../../utils/http';
import { dedupeTeamAdaptations } from './globalChatTypes';
import React from 'react';

export interface ConsumeGlobalRunStreamDeps {
  userCancelledRef: React.RefObject<boolean>;
  activeRunIdRef: React.RefObject<string>;
  setLiveRunProjectPath: React.Dispatch<React.SetStateAction<string>>;
  onRefreshWorkspace: (() => Promise<void>) | undefined;
  boundProjectId: string;
  setProjectContinuity: React.Dispatch<React.SetStateAction<ProjectContinuityMemory | null>>;
  setLiveProjectLifecycle: React.Dispatch<React.SetStateAction<ProjectLifecycleSnapshot | null>>;
  setActiveRunId: React.Dispatch<React.SetStateAction<string>>;
  setLiveTelemetry: React.Dispatch<React.SetStateAction<RunTelemetrySnapshot | null>>;
  telemetryAnchorRef: React.RefObject<{ backendMs: number; clientMono: number; } | null>;
  setLiveElapsedMs: React.Dispatch<React.SetStateAction<number>>;
  setLiveStageId: React.Dispatch<React.SetStateAction<OrchestratorStageId>>;
  setLiveStageLabel: React.Dispatch<React.SetStateAction<string>>;
  setCurrentPhase: React.Dispatch<React.SetStateAction<EngineeringPhase>>;
  setCompletedPhases: React.Dispatch<React.SetStateAction<EngineeringPhase[]>>;
  setPaused: React.Dispatch<React.SetStateAction<boolean>>;
  onStatusMessage: (msg: string) => void;
  setLiveRoutingAssignments: React.Dispatch<React.SetStateAction<RoutingAssignment[]>>;
  setLiveTotalCatalog: React.Dispatch<React.SetStateAction<number>>;
  setLiveComplexity: React.Dispatch<React.SetStateAction<"" | "simple" | "moderate" | "complex">>;
  setLiveExecutions: React.Dispatch<React.SetStateAction<Record<string, GlobalAgentExecution>>>;
  agents: AgentProfile[];
  setCurrentRoundNum: React.Dispatch<React.SetStateAction<number>>;
  setLivePlan: React.Dispatch<React.SetStateAction<string>>;
  setLiveStructuredPlan: React.Dispatch<React.SetStateAction<StructuredExecutionPlan | null>>;
  setLiveTeamAdaptations: React.Dispatch<React.SetStateAction<TeamAdaptationEvent[]>>;
  setLiveRecoveryLog: React.Dispatch<React.SetStateAction<RecoveryEvent[]>>;
  setLiveTouchedFiles: React.Dispatch<React.SetStateAction<string[]>>;
  setLiveSupervisorEvents: React.Dispatch<React.SetStateAction<{ incident: IntelligenceIncidentRecord; message: string; }[]>>;
  setLastCheckpointInfo: React.Dispatch<React.SetStateAction<{ checkpointId: string; currentRound: number; status: string; } | null>>;
  setLiveInterruptionInfo: React.Dispatch<React.SetStateAction<{ checkpointId: string; reason: string; missingCapabilities: string[]; unavailableProviders: string[]; completedFiles: string[]; pendingAgentIds: string[]; } | null>>;
  setLiveContradictions: React.Dispatch<React.SetStateAction<string[]>>;
  refreshUsageSnapshot: () => Promise<void>;
  setLiveNotes: React.Dispatch<React.SetStateAction<GlobalLiveNote[]>>;
  setLiveSynthesis: React.Dispatch<React.SetStateAction<string>>;
  setContextNotice: React.Dispatch<React.SetStateAction<ContextOptimizationNotice | null>>;
  setLiveEngineering: React.Dispatch<React.SetStateAction<EngineeringRunExtension | null>>;
  setBusMessages: React.Dispatch<React.SetStateAction<StructuredBusMessage[]>>;
  setSelectedHistoryRunId: React.Dispatch<React.SetStateAction<string>>;
  boundProjectPath: string;
  loadInlineLivePreview: (explicitProjectPath?: string | undefined, explicitEntry?: string | undefined, openDrawer?: boolean) => Promise<void>;
  onSyncProjectUpsert: ((project: ProjectRecord) => Promise<unknown>) | undefined;
  setContextOverflow: React.Dispatch<React.SetStateAction<ContextOverflowAlert | null>>;
  lastEventIdRef: React.RefObject<number>;
}

export function createConsumeGlobalRunStream(deps: ConsumeGlobalRunStreamDeps) {
  const { userCancelledRef, activeRunIdRef, setLiveRunProjectPath, onRefreshWorkspace, boundProjectId, setProjectContinuity, setLiveProjectLifecycle, setActiveRunId, setLiveTelemetry, telemetryAnchorRef, setLiveElapsedMs, setLiveStageId, setLiveStageLabel, setCurrentPhase, setCompletedPhases, setPaused, onStatusMessage, setLiveRoutingAssignments, setLiveTotalCatalog, setLiveComplexity, setLiveExecutions, agents, setCurrentRoundNum, setLivePlan, setLiveStructuredPlan, setLiveTeamAdaptations, setLiveRecoveryLog, setLiveTouchedFiles, setLiveSupervisorEvents, setLastCheckpointInfo, setLiveInterruptionInfo, setLiveContradictions, refreshUsageSnapshot, setLiveNotes, setLiveSynthesis, setContextNotice, setLiveEngineering, setBusMessages, setSelectedHistoryRunId, boundProjectPath, loadInlineLivePreview, onSyncProjectUpsert, setContextOverflow, lastEventIdRef } = deps;
  const consumeGlobalRunStream = async (
    initialRes: Response,
    controller: AbortController
  ): Promise<{ contextOverflowTriggered: boolean }> => {
    userCancelledRef.current = false;
    let sawTerminalEvent = false;
    let contextOverflowTriggered = false;

    const handleStreamEvent = (ev: Record<string, unknown>) => {
      if (typeof ev.runId === 'string' && ev.runId.trim()) {
        activeRunIdRef.current = ev.runId.trim();
      }
      if (ev.event === 'workspace_ready') {
        const readyPath = String(ev.projectPath || '');
        if (readyPath) {
          setLiveRunProjectPath(readyPath);
          if (onRefreshWorkspace) {
            onRefreshWorkspace().catch(() => {});
          }
        }
      } else if (ev.event === 'continuity_updated') {
        const cont = ev.continuity as ProjectContinuityMemory | undefined;
        if (
          cont &&
          (!boundProjectId || cont.projectIdentity.projectId === boundProjectId)
        ) {
          setProjectContinuity(cont);
        }
      } else if (ev.event === 'project_lifecycle') {
        const life = ev.lifecycle as ProjectLifecycleSnapshot | undefined;
        if (life) {
          setLiveProjectLifecycle(life);
          if (life.path) setLiveRunProjectPath(life.path);
          if (
            onRefreshWorkspace &&
            (life.stage === 'CREANDO_PROYECTO' ||
              life.stage === 'CONFIGURANDO_WORKSPACE' ||
              life.stage === 'COMPLETADO' ||
              life.stage === 'CON_ERRORES')
          ) {
            onRefreshWorkspace().catch(() => {});
          }
        }
      } else if (ev.event === 'run_started') {
        const runObj = ev.run as GlobalChatRun | undefined;
        const resolvedId = String(runObj?.id || ev.runId || '');
        if (resolvedId) activeRunIdRef.current = resolvedId;
        setActiveRunId(resolvedId);
        if (runObj?.projectPath) {
          setLiveRunProjectPath(runObj.projectPath);
        }
        if (runObj?.projectMeta) {
          setLiveProjectLifecycle(runObj.projectMeta);
        }
        if (runObj?.telemetry) {
          setLiveTelemetry(runObj.telemetry);
          telemetryAnchorRef.current = {
            backendMs: runObj.telemetry.project.durationMs,
            clientMono: performance.now(),
          };
          setLiveElapsedMs(runObj.telemetry.project.durationMs);
        }
      } else if (ev.event === 'stage_change') {
        const sId = String(ev.stageId || 'analysis') as OrchestratorStageId;
        setLiveStageId(sId);
        if (typeof ev.label === 'string') setLiveStageLabel(ev.label);
      } else if (ev.event === 'telemetry_update') {
        const snap = ev.telemetry as RunTelemetrySnapshot | undefined;
        if (snap) {
          setLiveTelemetry(snap);
          telemetryAnchorRef.current = {
            backendMs: snap.project.durationMs,
            clientMono: performance.now(),
          };
          setLiveElapsedMs(snap.project.durationMs);
          setLiveStageId(snap.currentStageId);
        }
      } else if (ev.event === 'error_recorded' || ev.event === 'error_resolved') {
        const errRec = ev.errorRecord as ErrorChronometryRecord | undefined;
        if (errRec) {
          setLiveTelemetry((prev) => {
            if (!prev) return prev;
            const existsIdx = prev.errors.findIndex(
              (e) => e.errorId === errRec.errorId
            );
            const nextErrors =
              existsIdx >= 0
                ? prev.errors.map((e, i) => (i === existsIdx ? errRec : e))
                : [...prev.errors, errRec];
            return { ...prev, errors: nextErrors };
          });
        }
      } else if (ev.event === 'phase_change') {
        const nextPhase = String(ev.phase || 'PLAN') as EngineeringPhase;
        setCurrentPhase(nextPhase);
        if (Array.isArray(ev.completed)) {
          setCompletedPhases(ev.completed as EngineeringPhase[]);
        }
      } else if (ev.event === 'run_paused') {
        setPaused(true);
        onStatusMessage('Ejecución pausada en espera de reanudación');
      } else if (ev.event === 'run_resumed') {
        setPaused(false);
        telemetryAnchorRef.current = {
          backendMs: telemetryAnchorRef.current?.backendMs ?? 0,
          clientMono: performance.now(),
        };
        onStatusMessage('Ejecución reanudada');
      } else if (ev.event === 'routing_assignments') {
        const assigns = Array.isArray(ev.assignments)
          ? (ev.assignments as RoutingAssignment[])
          : [];
        setLiveRoutingAssignments(assigns);
        if (typeof ev.totalCatalogAgents === 'number') {
          setLiveTotalCatalog(ev.totalCatalogAgents);
        }
        if (typeof ev.complexityLevel === 'string') {
          setLiveComplexity(
            ev.complexityLevel as 'simple' | 'moderate' | 'complex'
          );
        }
        setLiveExecutions((prev) => {
          const next = { ...prev };
          for (const item of assigns) {
            if (next[item.agentId]) {
              next[item.agentId] = {
                ...next[item.agentId],
                providerName: item.providerName,
                modelId: item.modelId,
                routingReason: item.reason,
                diversityApplied: item.diversityApplied,
              };
            } else {
              const ag = agents.find((a) => a.id === item.agentId);
              next[item.agentId] = {
                agentId: item.agentId,
                agentName: item.agentName || ag?.name || item.agentId,
                role: item.role || ag?.role || 'custom',
                specializedRole: ag?.specializedRole,
                domain: ag?.domain,
                specialty: ag?.specialty || '',
                providerName: item.providerName,
                modelId: item.modelId,
                status: 'connecting',
                task: 'Preparando plan de ejecución...',
                round: 1,
                progress: 5,
                output: '',
                routingReason: item.reason,
                diversityApplied: item.diversityApplied,
                toolLogs: [],
                recoveryEvents: [],
              };
            }
          }
          return next;
        });
      } else if (ev.event === 'round_start') {
        setCurrentRoundNum(Number(ev.roundNumber ?? ev.round ?? 1));
      } else if (ev.event === 'orchestrator_plan') {
        setLivePlan(String(ev.plan || ''));
        if (ev.structuredPlan && typeof ev.structuredPlan === 'object') {
          setLiveStructuredPlan(ev.structuredPlan as StructuredExecutionPlan);
        }
        const tasksMap =
          ev.tasks && typeof ev.tasks === 'object'
            ? (ev.tasks as Record<string, string>)
            : null;
        const assignments = Array.isArray(ev.assignments)
          ? (ev.assignments as Array<{
              agentId: string;
              task: string;
              waveIndex?: number;
              dependsOnAgentIds?: string[];
              selectionReason?: string;
            }>)
          : [];
        if (tasksMap || assignments.length > 0) {
          setLiveExecutions((prev) => {
            const next = { ...prev };
            if (tasksMap) {
              for (const [aid, taskText] of Object.entries(tasksMap)) {
                if (next[aid] && typeof taskText === 'string') {
                  next[aid] = { ...next[aid], task: taskText };
                }
              }
            }
            for (const item of assignments) {
              if (next[item.agentId]) {
                next[item.agentId] = {
                  ...next[item.agentId],
                  task: item.task,
                  waveIndex: item.waveIndex,
                  dependsOnAgentIds: item.dependsOnAgentIds,
                  selectionReason: item.selectionReason,
                };
              }
            }
            return next;
          });
        }
      } else if (ev.event === 'team_adapted') {
        const adapt = ev.adaptation as TeamAdaptationEvent | undefined;
        if (adapt) {
          setLiveTeamAdaptations((prev) => dedupeTeamAdaptations([...prev, adapt]));
          onStatusMessage(
            adapt.action === 'recruited'
              ? `Equipo adaptado: +${adapt.agentName} (${adapt.reason})`
              : `Equipo optimizado: ${adapt.agentName} retirado`
          );
        }
      } else if (ev.event === 'agent_status') {
        const ex = ev.execution as GlobalAgentExecution | undefined;
        const flatAgentId = String(ex?.agentId || ev.agentId || '');
        if (flatAgentId) {
          setLiveExecutions((prev) => {
            const cur = prev[flatAgentId];
            const ag = agents.find((a) => a.id === flatAgentId);
            const merged: GlobalAgentExecution = {
              agentId: flatAgentId,
              agentName:
                ex?.agentName ||
                (typeof ev.agentName === 'string' ? ev.agentName : undefined) ||
                cur?.agentName ||
                ag?.name ||
                flatAgentId,
              role: (ex?.role || ev.role || cur?.role || ag?.role || 'custom') as GlobalAgentExecution['role'],
              specializedRole:
                ex?.specializedRole ||
                (typeof ev.specializedRole === 'string' ? ev.specializedRole : undefined) ||
                cur?.specializedRole ||
                ag?.specializedRole,
              domain: ex?.domain || cur?.domain || ag?.domain,
              specialty:
                ex?.specialty ||
                (typeof ev.specialty === 'string' ? ev.specialty : undefined) ||
                cur?.specialty ||
                ag?.specialty ||
                '',
              providerName:
                ex?.providerName ||
                String(ev.providerName || cur?.providerName || ''),
              modelId: ex?.modelId || String(ev.modelId || cur?.modelId || ''),
              status: (ex?.status || ev.status || cur?.status || 'working') as GlobalAgentExecution['status'],
              task: ex?.task || String(ev.task || cur?.task || ''),
              round: Number(ex?.round || ev.roundNumber || cur?.round || 1),
              waveIndex:
                typeof ex?.waveIndex === 'number'
                  ? ex.waveIndex
                  : typeof ev.waveIndex === 'number'
                    ? ev.waveIndex
                    : cur?.waveIndex,
              progress: Number(ex?.progress ?? ev.progress ?? cur?.progress ?? 25),
              output: ex?.output || cur?.output || '',
              error: ex?.error || (typeof ev.error === 'string' ? ev.error : cur?.error),
              dependsOnAgentIds:
                ex?.dependsOnAgentIds ||
                (Array.isArray(ev.dependsOnAgentIds)
                  ? (ev.dependsOnAgentIds as string[])
                  : cur?.dependsOnAgentIds),
              dependsOnNames:
                ex?.dependsOnNames ||
                (Array.isArray(ev.dependsOnNames)
                  ? (ev.dependsOnNames as string[])
                  : cur?.dependsOnNames),
              blockedByAgentIds:
                ex?.blockedByAgentIds ||
                (Array.isArray(ev.blockedByAgentIds)
                  ? (ev.blockedByAgentIds as string[])
                  : cur?.blockedByAgentIds),
              blockedByNames:
                ex?.blockedByNames ||
                (Array.isArray(ev.blockedByNames)
                  ? (ev.blockedByNames as string[])
                  : cur?.blockedByNames),
              blockerReason:
                ex?.blockerReason ||
                (typeof ev.blockerReason === 'string'
                  ? ev.blockerReason
                  : cur?.blockerReason),
              routingReason:
                ex?.routingReason ||
                (typeof ev.routingReason === 'string' ? ev.routingReason : cur?.routingReason),
              selectionReason:
                ex?.selectionReason ||
                (typeof ev.selectionReason === 'string' ? ev.selectionReason : cur?.selectionReason),
              diversityApplied:
                ex?.diversityApplied ??
                (typeof ev.diversityApplied === 'boolean' ? ev.diversityApplied : cur?.diversityApplied),
              dynamicallyAdded:
                ex?.dynamicallyAdded ??
                (typeof ev.dynamicallyAdded === 'boolean' ? ev.dynamicallyAdded : cur?.dynamicallyAdded),
              retired:
                ex?.retired ??
                (typeof ev.retired === 'boolean' ? ev.retired : cur?.retired),
              toolLogs: ex?.toolLogs || cur?.toolLogs || [],
              recoveryEvents: ex?.recoveryEvents || cur?.recoveryEvents || [],
              usage: ex?.usage || cur?.usage,
              touchedFiles: ex?.touchedFiles || cur?.touchedFiles,
              generatedAssetUrls: ex?.generatedAssetUrls || cur?.generatedAssetUrls,
            };
            return { ...prev, [flatAgentId]: merged };
          });
        }
      } else if (ev.event === 'agent_tool') {
        const agentId = String(ev.agentId || '');
        const log = ev.log as AgentToolExecutionLog | undefined;
        if (agentId && log) {
          setLiveExecutions((prev) => {
            const cur = prev[agentId];
            if (!cur) return prev;
            return {
              ...prev,
              [agentId]: {
                ...cur,
                toolLogs: [...(cur.toolLogs || []), log],
              },
            };
          });
        }
      } else if (ev.event === 'recovery_event') {
        const agentId = String(ev.agentId || '');
        const rec = ev.recovery as RecoveryEvent | undefined;
        if (rec) {
          setLiveRecoveryLog((prev) => [...prev, rec]);
          if (agentId) {
            setLiveExecutions((prev) => {
              const cur = prev[agentId];
              if (!cur) return prev;
              return {
                ...prev,
                [agentId]: {
                  ...cur,
                  providerName: rec.toProvider,
                  modelId: rec.toModel,
                  recoveryEvents: [...(cur.recoveryEvents || []), rec],
                },
              };
            });
          }
        }
      } else if (ev.event === 'agent_delta') {
        const agentId = String(ev.agentId || '');
        const delta = String(ev.delta || '');
        if (agentId) {
          setLiveExecutions((prev) => {
            const cur = prev[agentId];
            if (!cur) return prev;
            return {
              ...prev,
              [agentId]: {
                ...cur,
                status: 'working',
                progress: Math.min(95, Math.max(cur.progress, cur.progress + 2)),
                output: `${cur.output}${delta}`,
              },
            };
          });
        }
      } else if (ev.event === 'agent_done') {
        const ex = ev.execution as GlobalAgentExecution | undefined;
        if (ex?.agentId) {
          setLiveExecutions((prev) => ({
            ...prev,
            [ex.agentId]: ex,
          }));
          if (ex.touchedFiles && ex.touchedFiles.length > 0) {
            setLiveTouchedFiles((prev) =>
              Array.from(new Set([...prev, ...ex.touchedFiles!]))
            );
            if (onRefreshWorkspace) {
              onRefreshWorkspace().catch(() => {});
            }
          }
        }
      } else if (ev.event === 'supervisor_event') {
        const inc = ev.incident as IntelligenceIncidentRecord | undefined;
        const message = String(ev.message || '');
        if (inc) {
          setLiveSupervisorEvents((prev) => [
            { incident: inc, message },
            ...prev.slice(0, 14),
          ]);
        }
      } else if (ev.event === 'checkpoint_saved') {
        setLastCheckpointInfo({
          checkpointId: String(ev.checkpointId || ''),
          currentRound: Number(ev.currentRound || 1),
          status: String(ev.status || 'active'),
        });
      } else if (ev.event === 'task_interrupted') {
        const reason = String(
          ev.reason || 'Ejecución interrumpida por indisponibilidad de proveedores.'
        );
        setLiveInterruptionInfo({
          checkpointId: String(ev.checkpointId || ''),
          reason,
          missingCapabilities: Array.isArray(ev.missingCapabilities)
            ? ev.missingCapabilities.map(String)
            : [],
          unavailableProviders: Array.isArray(ev.unavailableProviders)
            ? ev.unavailableProviders.map(String)
            : [],
          completedFiles: Array.isArray(ev.completedFiles)
            ? ev.completedFiles.map(String)
            : [],
          pendingAgentIds: Array.isArray(ev.pendingAgentIds)
            ? ev.pendingAgentIds.map(String)
            : [],
        });
        onStatusMessage(`Tarea interrumpida con checkpoint guardado: ${reason}`);
      } else if (ev.event === 'contradictions') {
        const items = Array.isArray(ev.items) ? ev.items.map(String) : [];
        setLiveContradictions(items);
      } else if (ev.event === 'usage_update') {
        refreshUsageSnapshot().catch(() => {});
      } else if (ev.event === 'live_note') {
        const note = ev.note as GlobalLiveNote | undefined;
        if (note) {
          setLiveNotes((prev) => [...prev, note]);
        }
      } else if (ev.event === 'synthesis_start') {
        setLiveSynthesis('');
        onStatusMessage('Orquestador consolidando resultados...');
      } else if (ev.event === 'synthesis_delta') {
        const delta = String(ev.delta || '');
        setLiveSynthesis((prev) => `${prev}${delta}`);
      } else if (ev.event === 'context_optimized') {
        setContextNotice({
          estimatedTokensBefore: Number(ev.estimatedTokensBefore || 0),
          estimatedTokensAfter: Number(ev.estimatedTokensAfter || 0),
          maxInputTokens: Number(ev.maxInputTokens || 0),
          compactedComponents: Array.isArray(ev.compactedComponents)
            ? ev.compactedComponents.map(String)
            : [],
          retryPass: Boolean(ev.retryPass),
        });
      } else if (ev.event === 'pipeline_trace') {
        const trace = ev.trace as EngineeringRunExtension['coordinatedTrace'];
        if (trace) {
          setLiveEngineering((prev) => ({
            phasesCompleted: prev?.phasesCompleted || ['PLAN'],
            currentPhase: prev?.currentPhase || 'VERIFY',
            ...prev,
            blueprintVersion: trace.blueprintVersion,
            lifecycleStates: trace.lifecycleStates,
            coordinatedTrace: trace,
          }));
        }
      } else if (ev.event === 'run_done') {
        sawTerminalEvent = true;
        const run = ev.run as GlobalChatRun | undefined;
        if (run) {
          setLiveSynthesis(run.finalSynthesis || '');
          const lastRound = run.rounds[run.rounds.length - 1];
          if (lastRound?.contradictions) {
            setLiveContradictions(lastRound.contradictions);
          }
          if (run.touchedFiles) {
            setLiveTouchedFiles(run.touchedFiles);
          }
          if (run.recoveryLog) {
            setLiveRecoveryLog(run.recoveryLog);
          }
          if (run.routingAssignments) {
            setLiveRoutingAssignments(run.routingAssignments);
          }
          if (run.structuredPlan) {
            setLiveStructuredPlan(run.structuredPlan);
          }
          if (run.teamAdaptations) {
            setLiveTeamAdaptations(dedupeTeamAdaptations(run.teamAdaptations));
          }
          if (typeof run.totalCatalogAgents === 'number') {
            setLiveTotalCatalog(run.totalCatalogAgents);
          }
          if (run.engineering) {
            setLiveEngineering(run.engineering);
            setCurrentPhase(run.engineering.currentPhase);
            setCompletedPhases(run.engineering.phasesCompleted);
          }
          if (run.projectPath) {
            setLiveRunProjectPath(run.projectPath);
          }
          if (run.projectMeta) {
            setLiveProjectLifecycle(run.projectMeta);
          }
          if (run.telemetry) {
            setLiveTelemetry(run.telemetry);
            setLiveElapsedMs(run.telemetry.project.durationMs);
            setLiveStageId(run.telemetry.currentStageId);
            telemetryAnchorRef.current = null;
          }
          apiFetch(`/api/global-chat/runs/${encodeURIComponent(run.id)}/bus`)
            .then(async (bRes) => {
              if (!bRes.ok) return;
              const bData = await readJsonResponse<{
                messages?: StructuredBusMessage[];
              }>(bRes, '');
              setBusMessages(bData.messages || []);
            })
            .catch(() => {});
          setSelectedHistoryRunId(run.id);
          const valSummary = run.engineering?.validationSummary;
          if (valSummary?.previewEntry) {
            const previewProj =
              run.projectPath || valSummary.projectPath || boundProjectPath;
            if (previewProj) {
              loadInlineLivePreview(previewProj, valSummary.previewEntry, false).catch(
                () => {}
              );
            }
          }
          if (run.projectMeta?.autoCreated && onSyncProjectUpsert) {
            apiFetch('/api/workspace')
              .then(async (wRes) => {
                if (!wRes.ok) return;
                const wData = (await wRes.json()) as {
                  projectRecords?: ProjectRecord[];
                };
                const createdProj = (wData.projectRecords || []).find(
                  (p) => p.projectId === run.projectMeta?.projectId
                );
                if (createdProj) {
                  await onSyncProjectUpsert(createdProj);
                }
              })
              .catch(() => {});
          }
        }
        refreshUsageSnapshot().catch(() => {});
        if (onRefreshWorkspace) {
          onRefreshWorkspace().catch(() => {});
        }
        onStatusMessage(
          run?.status === 'error'
            ? 'Ejecución multiagente finalizada con errores'
            : 'Ejecución multiagente completada'
        );
      } else if (ev.event === 'error') {
        sawTerminalEvent = true;
        if (ev.contextOverflow) {
          contextOverflowTriggered = true;
          setContextOverflow({
            message: String(
              ev.error ||
                'El contexto enviado superó el límite del modelo seleccionado.'
            ),
            overflowComponent:
              typeof ev.overflowComponent === 'string'
                ? ev.overflowComponent
                : undefined,
            canRetryReduced: Boolean(ev.canRetryReduced ?? true),
          });
          onStatusMessage('Contexto excedido en Chat Global');
          return;
        }
        throw new Error(String(ev.error || 'Error en Chat Global'));
      }
    };

    const consumeSseResponse = async (streamRes: Response) => {
      const reader = streamRes.body?.getReader();
      if (!reader) throw new Error('Stream de Chat Global no disponible.');
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() ?? '';
        for (const rawBlock of chunks) {
          let blockEventId = 0;
          for (const rawLine of rawBlock.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (line.startsWith('id:')) {
              const parsedId = Number(line.slice(3).trim());
              if (Number.isFinite(parsedId) && parsedId > 0) {
                blockEventId = parsedId;
              }
              continue;
            }
            if (!line.startsWith('data:')) continue;
            const jsonText = line.slice(5).trim();
            if (!jsonText || jsonText === '[DONE]') continue;
            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(jsonText);
            } catch {
              continue;
            }
            if (blockEventId > 0) {
              lastEventIdRef.current = Math.max(
                lastEventIdRef.current,
                blockEventId
              );
            }
            handleStreamEvent(ev);
            if (contextOverflowTriggered) return;
          }
        }
      }
    };

    await consumeSseResponse(initialRes);

    let reconnectAttempt = 0;
    while (
      !sawTerminalEvent &&
      !contextOverflowTriggered &&
      !userCancelledRef.current &&
      !controller.signal.aborted &&
      activeRunIdRef.current &&
      reconnectAttempt < 5
    ) {
      reconnectAttempt += 1;
      onStatusMessage(
        `Reconectando stream de Chat Global (intento ${reconnectAttempt}/5)...`
      );
      await new Promise((r) =>
        window.setTimeout(r, Math.min(4000, reconnectAttempt * 900))
      );
      if (userCancelledRef.current || controller.signal.aborted) break;
      const reconRes = await apiFetch(
        `/api/global-chat/runs/${encodeURIComponent(activeRunIdRef.current)}/events?afterId=${lastEventIdRef.current}`,
        { signal: controller.signal }
      );
      if (!reconRes.ok) break;
      await consumeSseResponse(reconRes);
    }

    return { contextOverflowTriggered };
  };

  return consumeGlobalRunStream;
}
