import { AgentExecutionCard } from './AgentExecutionCard';
import { LiveExecutionPanel } from './LiveExecutionPanel';
import { STATUS_BADGE } from './globalChatTypes';
import { FileTypeIcon } from '../file-explorer/fileVisuals';
import { apiFetch, readJsonResponse } from '../../utils/http';
import type { GlobalAgentExecution, AgentProfile, EngineeringRunExtension, StructuredBusMessage, RoutingAssignment } from '../../types';
import React from 'react';

export interface AgentsGridSectionProps {
  inspectionTab: "agents" | "intelligence" | "performance" | "consensus" | "context";
  executionCards: GlobalAgentExecution[];
  effectiveTotalCatalog: number;
  overallProgressPct: number;
  agents: AgentProfile[];
  liveExecutions: Record<string, GlobalAgentExecution>;
  running: boolean;
  handleCancelAgent: (agentId: string) => Promise<void>;
  validationSummary?: EngineeringRunExtension['validationSummary'];
}

export function AgentsGridSection({ inspectionTab, executionCards, effectiveTotalCatalog, overallProgressPct, agents, liveExecutions, running, handleCancelAgent, validationSummary }: AgentsGridSectionProps) {
  return (
    <>
      {/* B. Adaptive Multi-Agent Parallel Grid */}
      {inspectionTab === 'agents' && executionCards.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-[13px] font-semibold text-slate-200">
              Ejecución autónoma multi-ola ({executionCards.length}/{effectiveTotalCatalog} del catálogo)
            </h3>
            <div className="flex items-center gap-3">
              <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-sky-400 transition-all duration-300"
                  style={{ width: `${overallProgressPct}%` }}
                />
              </div>
              <span className="tabular-nums text-[12px] text-slate-400">
                {overallProgressPct}% · Completados:{' '}
                {executionCards.filter((c) => c.status === 'completed').length}/
                {executionCards.length}
              </span>
            </div>
          </div>

          <LiveExecutionPanel executions={executionCards} validationSummary={validationSummary} running={running} />

          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {executionCards.map((ex) => (
              <AgentExecutionCard
                key={ex.agentId}
                execution={ex}
                agentProfile={agents.find((a) => a.id === ex.agentId)}
                executionsById={liveExecutions}
                badge={STATUS_BADGE[ex.status] || STATUS_BADGE.available}
                running={running}
                onCancelAgent={handleCancelAgent}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export interface ConsensusSectionProps {
  inspectionTab: "agents" | "intelligence" | "performance" | "consensus" | "context";
  effectiveEngineering: EngineeringRunExtension | null;
  busMessages: StructuredBusMessage[];
}

export function ConsensusSection({ inspectionTab, effectiveEngineering, busMessages }: ConsensusSectionProps) {
  return (
    <>
      {inspectionTab === 'consensus' && (
        <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
          <h3 className="text-[14px] font-semibold text-slate-100">
            Consenso Multi-Modelo y Bus Estructurado
          </h3>
          {effectiveEngineering?.consensus ? (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[12px] font-semibold text-sky-200">
                  {effectiveEngineering.consensus.status}
                </span>
                <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-300">
                  <span>
                    Acuerdo:{' '}
                    {(effectiveEngineering.consensus.agreementScore * 100).toFixed(0)}%
                  </span>
                  <span>
                    Evidencia:{' '}
                    {(effectiveEngineering.consensus.evidenceScore * 100).toFixed(0)}%
                  </span>
                  <span>
                    Independencia:{' '}
                    {(effectiveEngineering.consensus.independenceScore * 100).toFixed(0)}%
                  </span>
                  <span>
                    Riesgo:{' '}
                    {(effectiveEngineering.consensus.riskScore * 100).toFixed(0)}%
                  </span>
                </div>
              </div>
              {effectiveEngineering.consensus.agreedFiles.length > 0 && (
                <div className="mt-2 text-[11px] text-emerald-300">
                  Archivos en acuerdo:{' '}
                  {effectiveEngineering.consensus.agreedFiles.join(', ')}
                </div>
              )}
              {effectiveEngineering.consensus.contradictions.length > 0 && (
                <div className="mt-1 text-[11px] text-amber-300">
                  Contradicciones:{' '}
                  {effectiveEngineering.consensus.contradictions.join(' | ')}
                </div>
              )}
              {effectiveEngineering.consensus.missingEvidence.length > 0 && (
                <div className="mt-1 text-[11px] text-slate-400">
                  Faltantes:{' '}
                  {effectiveEngineering.consensus.missingEvidence.join(' | ')}
                </div>
              )}
            </div>
          ) : (
            <div className="text-slate-400">
              El reporte de consenso aparecerá al concluir la ejecución.
            </div>
          )}

          <div className="space-y-2">
            {busMessages.length === 0 ? (
              <div className="text-slate-400">
                No hay mensajes estructurados registrados para esta ejecución.
              </div>
            ) : (
              busMessages.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-100">
                      {msg.fromAgentName}{' '}
                      <span className="font-mono text-sky-300">[{msg.type}]</span>
                    </span>
                    <span className="font-mono text-slate-400">
                      {msg.phase} · R{msg.round}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-300">{msg.summary}</div>
                  {msg.evidence.length > 0 && (
                    <div className="mt-1 font-mono text-[11px] text-emerald-300">
                      Evidencia: {msg.evidence.join(' | ')}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </>
  );
}

export interface ContextSectionProps {
  inspectionTab: "agents" | "intelligence" | "performance" | "consensus" | "context";
  effectiveEngineering: EngineeringRunExtension | null;
}

export function ContextSection({ inspectionTab, effectiveEngineering }: ContextSectionProps) {
  return (
    <>
      {inspectionTab === 'context' && (
        <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
          <h3 className="text-[14px] font-semibold text-slate-100">
            Presupuesto de Contexto y Archivos Tocado/Analizados
          </h3>
          {effectiveEngineering?.contextBudget ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-4 font-mono text-[12px] text-slate-300">
                <span>
                  Tokens context:{' '}
                  {effectiveEngineering.contextBudget.totalEstimatedTokens} /{' '}
                  {effectiveEngineering.contextBudget.maxTokenBudget}
                </span>
                <span>
                  Archivos incluidos:{' '}
                  {effectiveEngineering.contextBudget.includedFiles.length}
                </span>
                <span>
                  Omitidos: {effectiveEngineering.contextBudget.omittedFilesCount}
                </span>
                <span>
                  Dependencias grafo:{' '}
                  {effectiveEngineering.contextBudget.dependencyEdgesUsed}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {effectiveEngineering.contextBudget.includedFiles.map((f) => (
                  <div
                    key={f.path}
                    className="flex items-center justify-between gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11px] transition-colors hover:border-sky-400/25"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-sky-300">
                      <FileTypeIcon path={f.path} size={13} />
                      <span className="truncate">{f.path}</span>
                    </span>
                    <span className="shrink-0 text-slate-400">
                      {f.reason} · ~{f.estimatedTokens}t
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-slate-400">
              Sin instantánea de contexto para esta ejecución (selecciona un proyecto activo en Workspace).
            </div>
          )}

          {(effectiveEngineering?.buildManifestSummary || effectiveEngineering?.validationSummary) && (
            <div className="grid grid-cols-1 gap-2 pt-2 border-t border-[var(--border-hairline)] sm:grid-cols-2">
              {effectiveEngineering?.buildManifestSummary && (
                <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 font-mono text-[11px]">
                  <div className="text-slate-400">Manifiesto de Construcción Incremental</div>
                  <div className="mt-1 text-slate-200">
                    {effectiveEngineering.buildManifestSummary.verifiedCount}/{effectiveEngineering.buildManifestSummary.totalModules} verificados · {effectiveEngineering.buildManifestSummary.totalLines} líneas ({effectiveEngineering.buildManifestSummary.status})
                  </div>
                </div>
              )}
              {effectiveEngineering?.validationSummary && (
                <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 font-mono text-[11px]">
                  <div className="text-slate-400">Validación Técnica y Reparación</div>
                  <div className="mt-1 text-slate-200">
                    {effectiveEngineering.validationSummary.ok ? 'Validado' : 'Con hallazgos'} · Cross-module: {effectiveEngineering.validationSummary.crossModuleOk ? 'OK' : `${effectiveEngineering.validationSummary.crossModuleIssues} err`} · WebGL: {effectiveEngineering.validationSummary.webglOk ? 'OK' : 'ERR'} · Reparaciones: {effectiveEngineering.validationSummary.repairAttempts}
                    {effectiveEngineering.validationSummary.testsExecuted
                      ? ` · Tests: ${effectiveEngineering.validationSummary.testsPassed ? 'PASS' : 'FAIL'}`
                      : ''}
                  </div>
                </div>
              )}
            </div>
          )}

          {(effectiveEngineering?.intent || effectiveEngineering?.coordinatedTrace) && (
            <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
              {effectiveEngineering?.intent && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 text-[11px]">
                  <div>
                    <span className="text-slate-400">Clasificación automática: </span>
                    <span className="font-semibold text-slate-100">{effectiveEngineering.intent.uiLabel}</span>
                    {effectiveEngineering.blueprintVersion != null && (
                      <span className="ml-2 font-mono text-slate-400">
                        · Blueprint v{effectiveEngineering.blueprintVersion}
                      </span>
                    )}
                  </div>
                  {effectiveEngineering.intent.requiresApproval && (
                    <span className="font-mono text-amber-300">
                      Autorización requerida
                    </span>
                  )}
                </div>
              )}
              {effectiveEngineering?.intent?.requiresApproval && effectiveEngineering.intent.approvalReason && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                  {effectiveEngineering.intent.approvalReason}
                </div>
              )}
              {effectiveEngineering?.coordinatedTrace && (
                <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-300 font-medium">
                      Pipeline Coordinado (14 etapas)
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        effectiveEngineering.coordinatedTrace.finalStatus === 'DELIVERY_APPROVED'
                          ? 'text-emerald-300'
                          : effectiveEngineering.coordinatedTrace.finalStatus === 'BLOCKED'
                            ? 'text-amber-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {effectiveEngineering.coordinatedTrace.finalStatus === 'DELIVERY_APPROVED'
                        ? 'Entrega Aprobada'
                        : effectiveEngineering.coordinatedTrace.finalStatus === 'BLOCKED'
                          ? 'Bloqueado'
                          : 'Fallido'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 md:grid-cols-7 font-mono text-[10px]">
                    {effectiveEngineering.coordinatedTrace.stages.map((st) => {
                      const stageColor =
                        st.status === 'PASSED'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : st.status === 'BLOCKED'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                            : st.status === 'FAILED'
                              ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                              : 'border-[var(--border-hairline)] bg-slate-900/40 text-slate-400';
                      const statusLabel =
                        st.status === 'PASSED'
                          ? 'OK'
                          : st.status === 'BLOCKED'
                            ? 'Bloqueado'
                            : st.status === 'FAILED'
                              ? 'Fallido'
                              : 'Omitido';
                      return (
                        <div
                          key={st.stage}
                          title={`${st.stage}: ${st.summary} (${st.durationMs}ms)`}
                          className={`rounded border px-1.5 py-1 truncate ${stageColor}`}
                        >
                          <div className="truncate font-semibold">{st.stage.replace(/_/g, ' ')}</div>
                          <div className="opacity-80">{statusLabel}</div>
                        </div>
                      );
                    })}
                  </div>
                  {effectiveEngineering.coordinatedTrace.conflicts.length > 0 && (
                    <div className="text-[11px] text-amber-300">
                      Conflictos detectados: {effectiveEngineering.coordinatedTrace.conflicts.length}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}

export interface IntelligenceSectionProps {
  inspectionTab: "agents" | "intelligence" | "performance" | "consensus" | "context";
  effectiveEngineering: EngineeringRunExtension | null;
  effectiveRoutingAssignments: RoutingAssignment[];
  runtimeCapabilities: { id: string; name: string; category: string; verified: boolean; origin: string; usageCount: number; selfTestSummary?: string | undefined; }[];
  onPrompt: (title: string, message: string, defaultValue?: string | undefined) => Promise<string | null>;
  boundProjectPath: string;
  setRuntimeCapabilities: React.Dispatch<React.SetStateAction<{ id: string; name: string; category: string; verified: boolean; origin: string; usageCount: number; selfTestSummary?: string | undefined; }[]>>;
  setCapabilityTestNote: React.Dispatch<React.SetStateAction<string>>;
  loadRuntimeCapabilities: () => Promise<void>;
  capabilityTestNote: string;
}

export function IntelligenceSection({ inspectionTab, effectiveEngineering, effectiveRoutingAssignments, runtimeCapabilities, onPrompt, boundProjectPath, setRuntimeCapabilities, setCapabilityTestNote, loadRuntimeCapabilities, capabilityTestNote }: IntelligenceSectionProps) {
  return (
    <>
      {inspectionTab === 'intelligence' && (
        <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
          <h3 className="text-[14px] font-semibold text-slate-100">
            Skills Aplicadas, Aprendizaje Continuo y Capacidades Autónomas
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <div className="text-slate-400">Skills inyectadas</div>
              <div className="mt-1 font-mono text-slate-200">
                {effectiveEngineering?.appliedSkillIds?.length
                  ? effectiveEngineering.appliedSkillIds.join(', ')
                  : 'Ninguna'}
              </div>
            </div>
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <div className="text-slate-400">Candidatos de Learning</div>
              <div className="mt-1 font-mono text-emerald-300">
                {effectiveEngineering?.learningCandidatesExtracted ?? 0} extraídos
              </div>
            </div>
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <div className="text-slate-400">Asignaciones Router</div>
              <div className="mt-1 font-mono text-sky-300">
                {effectiveRoutingAssignments.length} agente(s)
              </div>
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-200">
                Registro Extensible de Capacidades ({runtimeCapabilities.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const gap = await onPrompt(
                      'Investigar y registrar capacidad',
                      'Describe la capacidad técnica o herramienta faltante para que MINATO diseñe y registre una solución compatible:'
                    );
                    if (!gap) return;
                    try {
                      const res = await apiFetch('/api/engineering/capabilities/resolve', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ gap, projectPath: boundProjectPath || undefined }),
                      });
                      const data = await readJsonResponse<{
                        plan?: { diagnosedGap: string; selectedStrategy: string };
                        capabilities?: typeof runtimeCapabilities;
                      }>(res, 'Error resolviendo capacidad.');
                      if (data.capabilities) setRuntimeCapabilities(data.capabilities);
                      setCapabilityTestNote(
                        `Resolución (${data.plan?.selectedStrategy}): ${data.plan?.diagnosedGap}`
                      );
                    } catch (err: unknown) {
                      setCapabilityTestNote(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="btn-base px-2.5 py-1 text-[11px] text-sky-300"
                >
                  Resolver brecha
                </button>
                <button
                  type="button"
                  onClick={loadRuntimeCapabilities}
                  className="btn-base px-2.5 py-1 text-[11px]"
                >
                  Actualizar
                </button>
              </div>
            </div>
            {capabilityTestNote && (
              <div className="mb-2 rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-200">
                {capabilityTestNote}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {runtimeCapabilities.map((cap) => (
                <div
                  key={cap.id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-slate-100">{cap.name}</div>
                    <div className="truncate text-[11px] text-slate-400">
                      {cap.category} · {cap.origin} · usos: {cap.usageCount}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await apiFetch(
                          `/api/engineering/capabilities/${encodeURIComponent(cap.id)}/self-test`,
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ projectPath: boundProjectPath || undefined }),
                          }
                        );
                        const data = await readJsonResponse<{
                          ok: boolean;
                          detail: string;
                          durationMs: number;
                          capabilities?: typeof runtimeCapabilities;
                        }>(res, 'Error ejecutando autoprueba.');
                        if (data.capabilities) setRuntimeCapabilities(data.capabilities);
                        setCapabilityTestNote(
                          `[${cap.name}] ${data.ok ? 'OK' : 'FAIL'} (${data.durationMs}ms): ${data.detail}`
                        );
                      } catch (err: unknown) {
                        setCapabilityTestNote(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="btn-base shrink-0 px-2 py-1 text-[11px] text-emerald-300"
                  >
                    Probar
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
