import { Cpu, Layers, MessageSquarePlus, Send, Code2, Loader2, ShieldAlert, RotateCcw, Wrench, ShieldCheck, Clock, Download, Gauge } from 'lucide-react';
import { FileTypeIcon } from '../file-explorer/fileVisuals';
import { formatExactClock, formatMsReadable } from './PerformancePanel';
import { ENGINEERING_PHASE_ORDER } from '../../types';
import type { RoutingAssignment, CoordinationMode, StructuredExecutionPlan, GlobalLiveNote, TeamAdaptationEvent, IntelligenceIncidentRecord, GlobalChatRun, GlobalAgentExecution, RunTelemetrySnapshot, EngineeringRunExtension, OrchestratorStageId, EngineeringPhase, StructuredBusMessage } from '../../types';
import React from 'react';

export interface SmartRouterStripProps {
  liveRoutingAssignments: RoutingAssignment[];
  coordinationMode: CoordinationMode;
  liveComplexity: "" | "simple" | "moderate" | "complex";
}

export function SmartRouterStrip({ liveRoutingAssignments, coordinationMode, liveComplexity }: SmartRouterStripProps) {
  return (
    <>
      {/* Smart Router Assignment Justification Strip */}
      {liveRoutingAssignments.length > 0 && (
        <section className="surface-panel rounded-xl border border-indigo-500/25 p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex items-center gap-2 font-semibold text-indigo-200">
              <Cpu size={14} className="text-sky-400" />
              <span>
                Smart Model Router · {coordinationMode === 'auto' ? 'Automático' : 'Manual'}
                {liveComplexity ? ` · Complejidad: ${liveComplexity}` : ''}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              {liveRoutingAssignments.filter((r) => r.diversityApplied).length} con diversidad de proveedor/modelo
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
            {liveRoutingAssignments.map((r) => (
              <div
                key={r.agentId}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-slate-100">{r.agentName}</span>
                  <span className="font-mono text-[10px] text-sky-300">
                    score {r.score}
                  </span>
                </div>
                <div className="mt-0.5 truncate font-mono text-[10.5px] text-indigo-300">
                  {r.providerName} · {r.modelId}
                </div>
                <div className="mt-1 text-slate-400">{r.reason}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export interface OrchestratorPlanSectionProps {
  displayedPlan: string;
  effectiveStructuredPlan: StructuredExecutionPlan | null;
  running: boolean;
  liveNotes: GlobalLiveNote[];
  effectiveTotalCatalog: number;
  setShowStructuredPlanDetails: React.Dispatch<React.SetStateAction<boolean>>;
  showStructuredPlanDetails: boolean;
  handleSendLiveNote: (e: React.FormEvent<Element>) => Promise<void>;
  activeRunId: string;
  liveNoteDraft: string;
  setLiveNoteDraft: React.Dispatch<React.SetStateAction<string>>;
  effectiveTeamAdaptations: TeamAdaptationEvent[];
}

export function OrchestratorPlanSection({ displayedPlan, effectiveStructuredPlan, running, liveNotes, effectiveTotalCatalog, setShowStructuredPlanDetails, showStructuredPlanDetails, handleSendLiveNote, activeRunId, liveNoteDraft, setLiveNoteDraft, effectiveTeamAdaptations }: OrchestratorPlanSectionProps) {
  return (
    <>
      {/* Orchestrator Plan + Structured 10-Point Plan + Live Intervention Bar */}
      {(displayedPlan || effectiveStructuredPlan || running || liveNotes.length > 0) && (
        <section className="surface-panel space-y-3 rounded-xl border p-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-sky-300">
                  <Layers size={13} />
                  <span>Plan del Orquestador</span>
                  {effectiveStructuredPlan && (
                    <>
                      <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10.5px] text-sky-200">
                        {effectiveStructuredPlan.participatingAgents.length}/
                        {effectiveTotalCatalog} agentes · {effectiveStructuredPlan.waves.length} ola(s)
                      </span>
                      {effectiveStructuredPlan.coordinatorAgentName && (
                        <span
                          className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[10.5px] text-indigo-200"
                          title="Agente coordinador responsable de planificación y supervisión"
                        >
                          Coord.: {effectiveStructuredPlan.coordinatorAgentName}
                        </span>
                      )}
                    </>
                  )}
                </div>
                {effectiveStructuredPlan && (
                  <button
                    type="button"
                    onClick={() => setShowStructuredPlanDetails((v) => !v)}
                    className="text-[11px] text-sky-400 hover:text-sky-300"
                  >
                    {showStructuredPlanDetails
                      ? 'Ocultar plan de 10 puntos'
                      : 'Ver plan de 10 puntos'}
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-300">
                {displayedPlan ||
                  'Analizando capacidades de todo el catálogo y organizando equipo y olas...'}
              </p>
              {effectiveStructuredPlan && (
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  {effectiveStructuredPlan.waves.map((w) => (
                    <span
                      key={w.waveIndex}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300"
                      title={w.focus}
                    >
                      Ola {w.waveIndex + 1}: {w.agentIds.length} · {w.focus}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-slate-200">
                <MessageSquarePlus size={13} className="text-emerald-400" />
                Intervención en tiempo real
              </div>
              {liveNotes.length > 0 && (
                <div className="mb-2 max-h-20 space-y-1 overflow-y-auto text-[11.5px]">
                  {liveNotes.map((n) => (
                    <div key={n.id} className="text-slate-300">
                      <span className="font-semibold text-sky-400">Tú:</span>{' '}
                      {n.content}
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={handleSendLiveNote} className="flex gap-2">
                <input
                  type="text"
                  disabled={!running || !activeRunId}
                  value={liveNoteDraft}
                  onChange={(e) => setLiveNoteDraft(e.target.value)}
                  placeholder={
                    running
                      ? 'Añadir indicación o especialidad para reclutar/ajustar en vivo...'
                      : 'Disponible mientras los agentes están ejecutando'
                  }
                  className="field-input min-w-0 flex-1 py-1 text-[12px]"
                />
                <button
                  type="submit"
                  disabled={!running || !activeRunId || !liveNoteDraft.trim()}
                  aria-label="Enviar indicación en vivo"
                  className="btn-base py-1 text-[12px]"
                >
                  <Send size={12} />
                </button>
              </form>
            </div>
          </div>

          {showStructuredPlanDetails && effectiveStructuredPlan && (
            <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-3 text-[11.5px] md:grid-cols-2 xl:grid-cols-3">
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5">
                <div className="font-semibold text-sky-300">1–3. Objetivo, Requisitos y Dominios</div>
                <p className="mt-1 text-slate-300">{effectiveStructuredPlan.objective}</p>
                <div className="mt-1.5 text-slate-400">
                  Dominios: {effectiveStructuredPlan.detectedDomains.join(', ') || 'general'}
                </div>
                <ul className="mt-1 list-inside list-disc text-slate-300">
                  {effectiveStructuredPlan.functionalRequirements.map((reqItem, i) => (
                    <li key={i}>{reqItem}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5">
                <div className="font-semibold text-indigo-300">4–7. Arquitectura, Equipo y Dependencias</div>
                <p className="mt-1 text-slate-300">{effectiveStructuredPlan.architecture}</p>
                <ul className="mt-1 list-inside list-disc text-slate-400">
                  {effectiveStructuredPlan.technicalRequirements.map((techItem, i) => (
                    <li key={i}>{techItem}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5">
                <div className="font-semibold text-emerald-300">8–10. Olas, Validaciones y Resultado</div>
                <ul className="mt-1 list-inside list-disc text-slate-300">
                  {effectiveStructuredPlan.validations.map((valItem, i) => (
                    <li key={i}>{valItem}</li>
                  ))}
                </ul>
                <div className="mt-1.5 text-emerald-200">
                  Esperado: {effectiveStructuredPlan.expectedOutcome}
                </div>
                {effectiveStructuredPlan.scopeBoundaries &&
                  effectiveStructuredPlan.scopeBoundaries.length > 0 && (
                    <div className="mt-2 border-t border-[var(--border-hairline)] pt-1.5 text-slate-400">
                      <div className="font-semibold text-amber-300">Límites de alcance</div>
                      <ul className="mt-0.5 list-inside list-disc">
                        {effectiveStructuredPlan.scopeBoundaries.map((rule, i) => (
                          <li key={i}>{rule}</li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            </div>
          )}

          {effectiveStructuredPlan?.sharedPlan && (
            <div className="border-t border-[var(--border-hairline)] pt-2.5 text-[11.5px]">
              <div className="font-semibold text-sky-300">
                Plan compartido del equipo (dueños y contratos)
              </div>
              <ul className="mt-1 space-y-1 text-slate-300">
                {effectiveStructuredPlan.sharedPlan.tasks.map((t) => (
                  <li key={t.agentId}>
                    <span className="font-semibold text-slate-100">
                      [{t.status}] {t.agentName}
                    </span>{' '}
                    · propiedad: {t.ownedPaths.length ? t.ownedPaths.join(', ') : 'solo análisis'}
                    {t.evidence.length > 0 && (
                      <span className="text-slate-400"> · evidencia: {t.evidence.join(' | ')}</span>
                    )}
                  </li>
                ))}
              </ul>
              {effectiveStructuredPlan.sharedPlan.contracts.length > 0 && (
                <ul className="mt-1 list-inside list-disc text-slate-400">
                  {effectiveStructuredPlan.sharedPlan.contracts.map((c, i) => (
                    <li key={i}>{c.summary}</li>
                  ))}
                </ul>
              )}
              {effectiveStructuredPlan.sharedPlan.ownershipBlocks.length > 0 && (
                <div className="mt-1 text-rose-300">
                  Pisadas bloqueadas:{' '}
                  {effectiveStructuredPlan.sharedPlan.ownershipBlocks
                    .map((b) => `${b.agentName} → ${b.path} (dueño: ${b.ownerName || 'otro'})`)
                    .join('; ')}
                </div>
              )}
            </div>
          )}

          {effectiveTeamAdaptations.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11.5px]">
              <span className="font-semibold text-emerald-300">Adaptación dinámica en vivo:</span>
              {effectiveTeamAdaptations.map((ev, idx) => (
                <span
                  key={ev.id || `${ev.agentId}-${ev.action}-${ev.waveIndex}-${idx}`}
                  className={`rounded border px-2 py-0.5 ${
                    ev.action === 'recruited'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                  }`}
                  title={ev.reason}
                >
                  {ev.action === 'recruited' ? '+ Reclutado' : '− Retirado'}: {ev.agentName} (Ola {ev.waveIndex + 1})
                </span>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

export interface TouchedFilesSectionProps {
  effectiveTouchedFiles: string[];
  onOpenLiveStudio: ((projectPath?: string | undefined) => void | Promise<void>) | undefined;
  resolvedRunProjectPath: string;
  running: boolean;
  displayedRunId: string;
  hasExtractableCode: boolean;
  boundProjectName: string;
  applyingToLiveStudio: boolean;
  handleApplyRunToLiveStudio: (openAfter?: boolean) => Promise<void>;
}

export function TouchedFilesSection({ effectiveTouchedFiles, onOpenLiveStudio, resolvedRunProjectPath, running, displayedRunId, hasExtractableCode, boundProjectName, applyingToLiveStudio, handleApplyRunToLiveStudio }: TouchedFilesSectionProps) {
  return (
    <>
      {effectiveTouchedFiles.length > 0 ? (
        <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/5 px-4 py-2.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-emerald-300">
              Sincronizado con Live Studio ({effectiveTouchedFiles.length}):
            </span>
            {effectiveTouchedFiles.map((filePath) => (
              <span
                key={filePath}
                className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-200"
              >
                <FileTypeIcon path={filePath} size={12} />
                <span>{filePath}</span>
              </span>
            ))}
          </div>
          {onOpenLiveStudio && (
            <button
              type="button"
              onClick={() => onOpenLiveStudio(resolvedRunProjectPath)}
              className="btn-base btn-primary py-1 text-[11.5px]"
            >
              <Code2 size={13} />
              Abrir código y vista previa en Live Studio
            </button>
          )}
        </section>
      ) : (
        !running &&
        displayedRunId &&
        hasExtractableCode && (
          <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-[12px]">
            <div className="text-amber-100">
              <span className="font-semibold">Código listo para Live Studio:</span>{' '}
              esta ejecución generó bloques de código sin escribir en disco. Aplícalos con un clic al proyecto de esta sesión ({boundProjectName || resolvedRunProjectPath.split('/').pop() || 'workspace'}).
            </div>
            <button
              type="button"
              disabled={applyingToLiveStudio}
              onClick={() => handleApplyRunToLiveStudio(true)}
              className="btn-base btn-primary py-1 text-[11.5px]"
            >
              {applyingToLiveStudio ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Code2 size={13} />
              )}
              <span>
                {applyingToLiveStudio
                  ? 'Aplicando...'
                  : 'Aplicar código y abrir Live Studio'}
              </span>
            </button>
          </section>
        )
      )}
    </>
  );
}

export interface SupervisorCheckpointStripProps {
  liveSupervisorEvents: { incident: IntelligenceIncidentRecord; message: string; }[];
  lastCheckpointInfo: { checkpointId: string; currentRound: number; status: string; } | null;
  liveInterruptionInfo: { checkpointId: string; reason: string; missingCapabilities: string[]; unavailableProviders: string[]; completedFiles: string[]; pendingAgentIds: string[]; } | null;
  running: boolean;
  displayedHistoryRun: GlobalChatRun | null;
  handleResumeCheckpoint: (runId: string, wasCancelledByUser: boolean) => Promise<void>;
  repairingIncident: boolean;
  handleRunSupervisorDiagnosis: (incidentId?: string | undefined) => Promise<void>;
  onOpenIntelligence: (() => void) | undefined;
}

export function SupervisorCheckpointStrip({ liveSupervisorEvents, lastCheckpointInfo, liveInterruptionInfo, running, displayedHistoryRun, handleResumeCheckpoint, repairingIncident, handleRunSupervisorDiagnosis, onOpenIntelligence }: SupervisorCheckpointStripProps) {
  return (
    <>
      {/* MINATO Autonomous Supervisor & Checkpoint Strip */}
      {(liveSupervisorEvents.length > 0 ||
        lastCheckpointInfo ||
        liveInterruptionInfo ||
        (!running &&
          displayedHistoryRun &&
          (displayedHistoryRun.status === 'error' ||
            displayedHistoryRun.status === 'cancelled' ||
            displayedHistoryRun.interruption?.interrupted))) && (
        <section className="surface-panel rounded-xl border border-amber-500/30 bg-[#0d121d] p-3.5 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert size={15} className="text-amber-400" />
              <span className="font-semibold text-slate-100">
                MINATO AUTONOMOUS SUPERVISOR
              </span>
              {lastCheckpointInfo && (
                <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-200">
                  Checkpoint {lastCheckpointInfo.checkpointId} · Ronda{' '}
                  {lastCheckpointInfo.currentRound} ({lastCheckpointInfo.status})
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!running &&
                displayedHistoryRun &&
                (displayedHistoryRun.status === 'error' ||
                  displayedHistoryRun.status === 'cancelled' ||
                  displayedHistoryRun.interruption?.interrupted) && (
                  <button
                    type="button"
                    onClick={() =>
                      handleResumeCheckpoint(
                        displayedHistoryRun.id,
                        displayedHistoryRun.status === 'cancelled' ||
                          Boolean(displayedHistoryRun.interruption?.interrupted)
                      )
                    }
                    className="btn-base py-1 text-[11.5px] text-emerald-300"
                  >
                    <RotateCcw size={12} />
                    Reanudar desde checkpoint
                  </button>
                )}
              <button
                type="button"
                disabled={repairingIncident}
                onClick={() =>
                  handleRunSupervisorDiagnosis(liveSupervisorEvents[0]?.incident.id)
                }
                className="btn-base py-1 text-[11.5px] text-amber-200"
              >
                {repairingIncident ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Wrench size={12} />
                )}
                <span>Diagnosticar con Multi-Modelo</span>
              </button>
              {onOpenIntelligence && (
                <button
                  type="button"
                  onClick={onOpenIntelligence}
                  className="btn-base py-1 text-[11.5px] text-sky-300"
                >
                  Ver System Intelligence
                </button>
              )}
            </div>
          </div>
          {(liveInterruptionInfo || displayedHistoryRun?.interruption?.interrupted) && (
            <div className="mt-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-100 space-y-1">
              <div className="font-semibold text-amber-200">
                Ejecución interrumpida con continuidad preservada:{' '}
                {liveInterruptionInfo?.reason || displayedHistoryRun?.interruption?.reason}
              </div>
              {((liveInterruptionInfo?.missingCapabilities?.length ?? 0) > 0 ||
                (displayedHistoryRun?.interruption?.missingCapabilities?.length ?? 0) > 0) && (
                <div className="text-[11px] text-amber-200/90">
                  Capacidades faltantes:{' '}
                  {(
                    liveInterruptionInfo?.missingCapabilities ||
                    displayedHistoryRun?.interruption?.missingCapabilities ||
                    []
                  ).join(', ')}
                </div>
              )}
              {((liveInterruptionInfo?.unavailableProviders?.length ?? 0) > 0 ||
                (displayedHistoryRun?.interruption?.unavailableProviders?.length ?? 0) > 0) && (
                <div className="text-[11px] text-amber-200/90">
                  Proveedores no disponibles:{' '}
                  {(
                    liveInterruptionInfo?.unavailableProviders ||
                    displayedHistoryRun?.interruption?.unavailableProviders ||
                    []
                  ).join(', ')}
                </div>
              )}
              {liveInterruptionInfo && liveInterruptionInfo.completedFiles.length > 0 && (
                <div className="text-[11px] text-emerald-200/90">
                  Archivos preservados para reanudación: {liveInterruptionInfo.completedFiles.join(', ')}
                </div>
              )}
            </div>
          )}
          {liveSupervisorEvents.length > 0 && (
            <div className="mt-2 max-h-28 space-y-1 overflow-y-auto border-t border-[var(--border-hairline)] pt-2 text-[11.5px]">
              {liveSupervisorEvents.slice(0, 4).map((evItem, idx) => (
                <div
                  key={`${evItem.incident.id}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-slate-300"
                >
                  <span className="truncate">
                    <span className="font-mono text-amber-300">
                      {`[${evItem.incident.errorType}]`}
                    </span>{' '}
                    <span>{evItem.message || evItem.incident.probableCause}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-slate-500">
                    {`${evItem.incident.origin} · ${evItem.incident.finalStatus}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

export interface EngineeringOverviewSectionProps {
  running: boolean;
  displayedRunId: string;
  paused: boolean;
  displayedHistoryRun: GlobalChatRun | null;
  executionCards: GlobalAgentExecution[];
  effectiveTelemetry: RunTelemetrySnapshot | null;
  liveElapsedMs: number;
  liveStageLabel: string;
  effectiveEngineering: EngineeringRunExtension | null;
  handleRunDecision: (decision: "approved" | "rejected") => Promise<void>;
  handleDownloadReport: (format: "markdown" | "json" | "html") => Promise<void>;
  liveStageId: OrchestratorStageId;
  currentPhase: EngineeringPhase;
  completedPhases: EngineeringPhase[];
  busMessages: StructuredBusMessage[];
  effectiveTouchedFiles: string[];
  setInspectionTab: React.Dispatch<React.SetStateAction<"agents" | "intelligence" | "performance" | "consensus" | "context">>;
  inspectionTab: "agents" | "intelligence" | "performance" | "consensus" | "context";
}

export function EngineeringOverviewSection({ running, displayedRunId, paused, displayedHistoryRun, executionCards, effectiveTelemetry, liveElapsedMs, liveStageLabel, effectiveEngineering, handleRunDecision, handleDownloadReport, liveStageId, currentPhase, completedPhases, busMessages, effectiveTouchedFiles, setInspectionTab, inspectionTab }: EngineeringOverviewSectionProps) {
  return (
    <>
      {/* B0. MINATO ENGINEERING CORE Execution Overview & Phase Stepper */}
      {(running || displayedRunId) && (
        <section className="surface-panel rounded-xl border p-4 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <ShieldCheck size={16} className="text-teal-400" />
              <span className="font-semibold text-slate-100">
                Ciclo de Ingeniería (10 fases)
              </span>
              <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10.5px] text-sky-300">
                {`Estado: ${
                  running
                    ? paused
                      ? 'paused'
                      : 'running'
                    : displayedHistoryRun?.status || 'idle'
                }`}
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                {`Completados: ${
                  executionCards.filter((c) => c.status === 'completed').length
                }/${executionCards.length}`}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] tabular-nums text-sky-200">
                <Clock size={11} />
                <span>
                  {`${
                    effectiveTelemetry?.project.startedAt
                      ? `Inicio ${formatExactClock(effectiveTelemetry.project.startedAt)} · `
                      : ''
                  }${formatMsReadable(
                    running && (!effectiveTelemetry || effectiveTelemetry.project.status === 'running')
                      ? Math.max(liveElapsedMs, effectiveTelemetry?.project.durationMs || 0)
                      : effectiveTelemetry?.project.durationMs ?? displayedHistoryRun?.durationMs ?? 0
                  )}${
                    effectiveTelemetry
                      ? ` · ${effectiveTelemetry.project.parallelismFactor}x`
                      : ''
                  }`}
                </span>
              </span>
              {running && (
                <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[10.5px] text-indigo-200">
                  {`Etapa: ${liveStageLabel}`}
                </span>
              )}
              {effectiveEngineering?.qualityGateReportId && (
                <span className="rounded border border-teal-500/35 bg-teal-500/10 px-2 py-0.5 font-mono text-[10.5px] text-teal-300">
                  Gate: {effectiveEngineering.qualityGateReportId}
                </span>
              )}
              {effectiveEngineering?.approvalState &&
                effectiveEngineering.approvalState !== 'not_required' && (
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                      effectiveEngineering.approvalState === 'approved'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        : effectiveEngineering.approvalState === 'rejected'
                          ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    Decisión: {effectiveEngineering.approvalState}
                  </span>
                )}
            </div>

            {displayedRunId && !running && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleRunDecision('approved')}
                  className="btn-base px-2.5 py-1 text-[11px] text-emerald-300"
                >
                  Aprobar
                </button>
                <button
                  type="button"
                  onClick={() => handleRunDecision('rejected')}
                  className="btn-base btn-danger px-2.5 py-1 text-[11px]"
                >
                  Rechazar
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadReport('markdown')}
                  className="btn-base px-2.5 py-1 text-[11px]"
                >
                  <Download size={11} />
                  Informe .md
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadReport('json')}
                  className="btn-base px-2.5 py-1 text-[11px]"
                >
                  .json
                </button>
              </div>
            )}
          </div>

          {/* 8-Stage Director Execution Strip */}
          {effectiveTelemetry?.stages && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {effectiveTelemetry.stages.map((st) => {
                const isCurrent =
                  running &&
                  (st.id === effectiveTelemetry.currentStageId ||
                    st.id === liveStageId ||
                    st.status === 'running');
                return (
                  <span
                    key={st.id}
                    title={st.note || st.label}
                    className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                      isCurrent
                        ? 'border-indigo-400 bg-indigo-500/20 font-semibold text-indigo-100'
                        : st.status === 'completed'
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : st.status === 'failed'
                            ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                            : 'border-slate-800 bg-slate-900/60 text-slate-500'
                    }`}
                  >
                    {`${st.label}${st.durationMs > 0 ? ` (${formatMsReadable(st.durationMs)})` : ''}`}
                  </span>
                );
              })}
            </div>
          )}

          <div className="mt-2 flex flex-wrap gap-1.5">
            {ENGINEERING_PHASE_ORDER.map((ph) => {
              const activePh = effectiveEngineering?.currentPhase || currentPhase;
              const donePhases =
                effectiveEngineering?.phasesCompleted || completedPhases;
              const isDone = donePhases.includes(ph);
              const isCurrent = ph === activePh;
              return (
                <span
                  key={ph}
                  className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                    isCurrent
                      ? 'border-sky-400 bg-sky-500/20 font-semibold text-sky-200'
                      : isDone
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        : 'border-slate-800 bg-slate-900/60 text-slate-500'
                  }`}
                >
                  {ph}
                </span>
              );
            })}
          </div>

          {/* Structured Sub-views Selector */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
            {(
              [
                { id: 'agents', label: `Agentes (${executionCards.length})` },
                {
                  id: 'performance',
                  label: `Rendimiento & Cronometría${effectiveTelemetry?.errors.length ? ` · ${effectiveTelemetry.errors.length} err` : ''}`,
                },
                {
                  id: 'consensus',
                  label: `Bus & Consenso (${busMessages.length})`,
                },
                {
                  id: 'context',
                  label: `Contexto & Archivos (${effectiveTouchedFiles.length})`,
                },
                {
                  id: 'intelligence',
                  label: 'Inteligencia & Learnings',
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setInspectionTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium ${
                  inspectionTab === t.id
                    ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.id === 'performance' && <Gauge size={12} />}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
