import { Sparkles, ClipboardCopy, Brain, Wrench, Code2, ExternalLink, Eye, RefreshCw, AlertTriangle } from 'lucide-react';
import { MarkdownView } from '../MarkdownView';
import type { EngineeringRunExtension, GlobalChatRun, RecoveryEvent } from '../../types';
import React from 'react';

export interface SynthesisDockProps {
  displayedSynthesis: string;
  liveContradictions: string[];
  onStatusMessage: (msg: string) => void;
  handleSaveSynthesisToMemory: () => Promise<void>;
  onSendSynthesisToCodingAgent: (synthesisPrompt: string) => void;
  running: boolean;
  displayedRunId: string;
  hasExtractableCode: boolean;
  applyingToLiveStudio: boolean;
  handleApplyRunToLiveStudio: (openAfter?: boolean) => Promise<void>;
  effectiveEngineering: EngineeringRunExtension | null;
  effectiveTouchedFiles: string[];
  inlinePreviewLoading: boolean;
  inlinePreviewOpen: boolean;
  inlinePreviewUrl: string;
  setInlinePreviewOpen: React.Dispatch<React.SetStateAction<boolean>>;
  loadInlineLivePreview: (explicitProjectPath?: string | undefined, explicitEntry?: string | undefined, openDrawer?: boolean) => Promise<void>;
  onOpenLiveStudio: ((projectPath?: string | undefined) => void | Promise<void>) | undefined;
  resolvedRunProjectPath: string;
  inlinePreviewError: string;
  inlinePreviewRuntimeErrors: { id: string; kind: "error" | "warn"; message: string; detail?: string | undefined; }[];
  liveTouchedFiles: string[];
  displayedHistoryRun: GlobalChatRun | null;
  liveRecoveryLog: RecoveryEvent[];
  /** Fase 18.1: relanza solo los archivos pendientes de la entrega bloqueada. */
  onFinishPending?: (pendingPaths: string[]) => void;
}

export function SynthesisDock({ displayedSynthesis, liveContradictions, onStatusMessage, handleSaveSynthesisToMemory, onSendSynthesisToCodingAgent, running, displayedRunId, hasExtractableCode, applyingToLiveStudio, handleApplyRunToLiveStudio, effectiveEngineering, effectiveTouchedFiles, inlinePreviewLoading, inlinePreviewOpen, inlinePreviewUrl, setInlinePreviewOpen, loadInlineLivePreview, onOpenLiveStudio, resolvedRunProjectPath, inlinePreviewError, inlinePreviewRuntimeErrors, liveTouchedFiles, displayedHistoryRun, liveRecoveryLog, onFinishPending }: SynthesisDockProps) {
  // Fase 18.1: pendientes reales del plan; respaldo: parsear la síntesis
  // de corridas anteriores a esta fase.
  const pendingPaths: string[] = (() => {
    const fromPlan =
      displayedHistoryRun?.structuredPlan?.sharedPlan?.pendingOwnershipPaths || [];
    if (fromPlan.length > 0) return fromPlan;
    const match = displayedSynthesis.match(/Escrituras bloqueadas:\s*([^\n]+)/i);
    if (!match) return [];
    return Array.from(
      new Set(
        match[1]
          .split(',')
          .map((s) => s.trim().replace(/\.$/, ''))
          .filter((s) => /\.[a-z0-9]+$/i.test(s) && !s.includes(' '))
      )
    );
  })();
  const deliveryBlocked = displayedSynthesis.includes('ENTREGA BLOQUEADA');
  return (
    <>
      {/* C. Consolidated Synthesis Dock */}
      {(displayedSynthesis || liveContradictions.length > 0) && (
        <section className="surface-panel rounded-xl border border-sky-500/30 p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-sky-400" />
              <div>
                <h3 className="text-[14px] font-semibold text-slate-100">
                  Síntesis Central del Orquestador
                </h3>
                <p className="text-[11.5px] text-slate-400">
                  Conclusión unificada combinando todas las aportaciones paralelas
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!running && deliveryBlocked && pendingPaths.length > 0 && onFinishPending && (
                <button
                  type="button"
                  onClick={() => onFinishPending(pendingPaths)}
                  className="btn-base btn-primary py-1.5 text-[12px]"
                  title={`Relanza solo: ${pendingPaths.join(', ')}`}
                >
                  <Wrench size={13} />
                  Terminar lo pendiente ({pendingPaths.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(displayedSynthesis);
                  onStatusMessage('Síntesis copiada al portapapeles');
                }}
                className="btn-base py-1.5 text-[12px]"
              >
                <ClipboardCopy size={13} />
                Copiar síntesis
              </button>
              <button
                type="button"
                onClick={handleSaveSynthesisToMemory}
                className="btn-base py-1.5 text-[12px] text-sky-300"
              >
                <Brain size={13} />
                Guardar en Memoria
              </button>
              <button
                type="button"
                onClick={() =>
                  onSendSynthesisToCodingAgent(
                    `Implementa de forma segura en el proyecto los acuerdos de esta síntesis multiagente:\n\n${displayedSynthesis.slice(0, 6000)}`
                  )
                }
                className="btn-base btn-primary py-1.5 text-[12px]"
              >
                <Wrench size={13} />
                Enviar al Agente Programador
              </button>
              {!running && displayedRunId && hasExtractableCode && (
                <>
                  <button
                    type="button"
                    disabled={applyingToLiveStudio}
                    onClick={() => handleApplyRunToLiveStudio(false)}
                    className="btn-base py-1.5 text-[12px] text-emerald-300"
                  >
                    <Code2 size={13} />
                    <span>
                      {applyingToLiveStudio
                        ? 'Aplicando...'
                        : 'Aplicar al proyecto'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={applyingToLiveStudio}
                    onClick={() => handleApplyRunToLiveStudio(true)}
                    className="btn-base py-1.5 text-[12px] text-emerald-200"
                  >
                    <ExternalLink size={13} />
                    <span>Aplicar y abrir Live Studio</span>
                  </button>
                </>
              )}
              {!running &&
                (effectiveEngineering?.validationSummary?.previewEntry ||
                  effectiveTouchedFiles.some((f) => /\.(html?|tsx|jsx|ts|js)$/i.test(f))) && (
                  <button
                    type="button"
                    disabled={inlinePreviewLoading}
                    onClick={() =>
                      inlinePreviewOpen && inlinePreviewUrl
                        ? setInlinePreviewOpen(false)
                        : loadInlineLivePreview()
                    }
                    className="btn-base py-1.5 text-[12px] text-cyan-300"
                  >
                    <Eye size={13} />
                    <span>
                      {inlinePreviewLoading
                        ? 'Cargando vista...'
                        : inlinePreviewOpen && inlinePreviewUrl
                          ? 'Ocultar vista previa'
                          : 'Vista previa en Chat Global'}
                    </span>
                  </button>
                )}
              {onOpenLiveStudio && (
                <button
                  type="button"
                  onClick={() => onOpenLiveStudio(resolvedRunProjectPath)}
                  className="btn-base py-1.5 text-[12px] text-sky-300"
                >
                  <ExternalLink size={13} />
                  <span>Abrir en Live Studio</span>
                </button>
              )}
            </div>
          </div>

          {effectiveEngineering?.validationSummary && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-[11px]">
              <span
                className={`rounded border px-2 py-0.5 font-mono font-semibold ${
                  effectiveEngineering.validationSummary.ok
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                }`}
              >
                Validación: {effectiveEngineering.validationSummary.ok ? 'PASS' : 'HALLAZGOS'}
              </span>
              <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-slate-300">
                Imports cruzados: {effectiveEngineering.validationSummary.crossModuleOk ? 'OK' : `${effectiveEngineering.validationSummary.crossModuleIssues} err`}
              </span>
              {effectiveEngineering.validationSummary.webglCheckedFiles > 0 && (
                <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-slate-300">
                  WebGL/3D: {effectiveEngineering.validationSummary.webglOk ? 'OK' : 'ERR'} ({effectiveEngineering.validationSummary.webglCheckedFiles} arch.)
                </span>
              )}
              {effectiveEngineering.validationSummary.esbuildOk !== null &&
                effectiveEngineering.validationSummary.esbuildOk !== undefined && (
                  <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-slate-300">
                    esbuild: {effectiveEngineering.validationSummary.esbuildOk ? 'OK' : 'ERR'}
                  </span>
                )}
              {effectiveEngineering.validationSummary.testsExecuted && (
                <span
                  className={`rounded border px-2 py-0.5 font-mono ${
                    effectiveEngineering.validationSummary.testsPassed
                      ? 'border-emerald-500/35 text-emerald-300'
                      : 'border-rose-500/35 text-rose-300'
                  }`}
                >
                  Tests: {effectiveEngineering.validationSummary.testsPassed ? 'PASS' : 'FAIL'}
                </span>
              )}
              {effectiveEngineering.validationSummary.typecheckExecuted && (
                <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-slate-300">
                  Typecheck: {effectiveEngineering.validationSummary.typecheckPassed ? 'OK' : 'ERR'}
                </span>
              )}
              {effectiveEngineering.validationSummary.buildExecuted && (
                <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-slate-300">
                  Build: {effectiveEngineering.validationSummary.buildPassed ? 'OK' : 'ERR'}
                </span>
              )}
              <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-slate-400">
                Reparaciones: {effectiveEngineering.validationSummary.repairAttempts}
              </span>
              {(effectiveEngineering.usedCapabilityIds?.length || 0) > 0 && (
                <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-sky-200">
                  Capacidades: {effectiveEngineering.usedCapabilityIds!.join(', ')}
                </span>
              )}
            </div>
          )}

          {inlinePreviewOpen && (
            <div className="mb-4 overflow-hidden rounded-lg border border-cyan-500/35 bg-[#050811]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0a1020] px-3 py-2 text-[11.5px]">
                <div className="flex items-center gap-2 font-mono text-cyan-200">
                  <Eye size={13} className="text-cyan-400" />
                  <span>Vista previa integrada en Chat Global</span>
                  {effectiveEngineering?.validationSummary?.previewEntry && (
                    <span className="text-slate-400">
                      ({effectiveEngineering.validationSummary.previewEntry})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={inlinePreviewLoading}
                    onClick={() => loadInlineLivePreview()}
                    className="btn-base px-2 py-0.5 text-[11px]"
                  >
                    <RefreshCw size={11} />
                    Recargar
                  </button>
                  <button
                    type="button"
                    onClick={() => setInlinePreviewOpen(false)}
                    className="btn-base px-2 py-0.5 text-[11px] text-slate-400"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
              {inlinePreviewError && (
                <div className="border-b border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-[11px] text-rose-200">
                  {inlinePreviewError}
                </div>
              )}
              {inlinePreviewRuntimeErrors.length > 0 && (
                <div className="max-h-24 overflow-y-auto border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] text-amber-200">
                  {inlinePreviewRuntimeErrors.map((e) => (
                    <div key={e.id}>
                      [{e.kind.toUpperCase()}] {e.message}
                      {e.detail ? ` (${e.detail})` : ''}
                    </div>
                  ))}
                </div>
              )}
              {inlinePreviewUrl ? (
                <iframe
                  title="Vista previa integrada MINATO"
                  src={inlinePreviewUrl}
                  sandbox="allow-scripts allow-forms allow-modals allow-popups"
                  className="h-[460px] w-full border-0 bg-white"
                />
              ) : (
                <div className="flex h-40 items-center justify-center text-[12px] text-slate-400">
                  {inlinePreviewLoading
                    ? 'Preparando vista previa segura...'
                    : 'Sin documento HTML renderizable.'}
                </div>
              )}
            </div>
          )}

          {(liveTouchedFiles.length > 0 ||
            (displayedHistoryRun?.touchedFiles?.length || 0) > 0 ||
            liveRecoveryLog.length > 0 ||
            (displayedHistoryRun?.recoveryLog?.length || 0) > 0) && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-[11.5px]">
              {Array.from(
                new Set(
                  liveTouchedFiles.length > 0
                    ? liveTouchedFiles
                    : displayedHistoryRun?.touchedFiles || []
                )
              ).map((file) => (
                <span
                  key={file}
                  className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-emerald-300"
                >
                  {`Modificado: ${file}`}
                </span>
              ))}
              {(liveRecoveryLog.length > 0
                ? liveRecoveryLog
                : displayedHistoryRun?.recoveryLog || []
              ).map((rec, idx) => (
                <span
                  key={`${rec.id}-${idx}`}
                  className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-200"
                >
                  {`Recuperado: ${rec.fromProvider} → ${rec.toProvider} (${rec.errorCategory})`}
                </span>
              ))}
            </div>
          )}

          {liveContradictions.length > 0 && (
            <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-200">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <AlertTriangle size={13} />
                Puntos de atención detectados
              </div>
              <ul className="list-inside list-disc space-y-0.5">
                {liveContradictions.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          <MarkdownView content={displayedSynthesis} />
        </section>
      )}
    </>
  );
}
