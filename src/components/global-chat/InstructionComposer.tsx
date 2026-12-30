import { Sparkles, Brain, ShieldCheck, ShieldAlert, FileText, AlertTriangle, RefreshCw, Paperclip, CheckCircle2 } from 'lucide-react';
import type { MemoryScope, ProjectContinuityMemory, ProjectContinuityVerificationReport, GlobalSessionProjectBindingMode, UploadedAttachment, StoredDocumentItem, ContextOverflowAlert, ContextOptimizationNotice, GlobalSession, GlobalChatRun, GlobalAgentExecution, RunTelemetrySnapshot } from '../../types';
import { normalizePipelineState, isVerifiedSucceeded } from '../../utils/pipelineSemantics';
import React from 'react';
import type { LiveStudioChatSyncContextView } from './globalChatTypes';
import { GLOBAL_RUN_MODES, RUN_MODE_LABELS, type GlobalRunMode } from '../../../shared/runModes';

export interface ComposerTopProps {
  boundProjectName: string;
  boundProjectId: string;
  loadedProjectInfo: { projectId: string; name: string; fileCount: number; versionCount: number; } | null;
  running: boolean;
  allowWorkspaceWrite: boolean;
  setAllowWorkspaceWrite: React.Dispatch<React.SetStateAction<boolean>>;
  setManualReadOnlyLock: React.Dispatch<React.SetStateAction<boolean>>;
  memoryScopes: MemoryScope[];
  toggleMemoryScope: (scope: MemoryScope) => void;
  liveStudioSyncCtx: LiveStudioChatSyncContextView | null;
  handleInstructionChange: (nextValue: string) => void;
  onStatusMessage: (msg: string) => void;
  onOpenLiveStudio: ((projectPath?: string | undefined) => void | Promise<void>) | undefined;
  boundProjectPath: string;
  projectContinuity: ProjectContinuityMemory | null;
  continuityIntegrity: ProjectContinuityVerificationReport | null;
  handleResumePendingContinuityWork: () => Promise<void>;
  continuityBusy: boolean;
  handleVerifyContinuityIntegrity: () => Promise<void>;
  instruction: string;
  handleRunGlobalChat: (options?: { reducedContext?: boolean | undefined; instructionOverride?: string | undefined; forceStandaloneQuery?: boolean | undefined; overrideBinding?: { sessionId: string; projectId?: string | undefined; projectPath?: string | undefined; projectName?: string | undefined; operationIntent: GlobalSessionProjectBindingMode; } | undefined; } | undefined) => Promise<void>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  handleUploadFiles: (fileList: FileList | File[]) => Promise<void>;
  uploadedAttachments: UploadedAttachment[];
  selectedDocumentIds: string[];
  setUploadedAttachments: React.Dispatch<React.SetStateAction<UploadedAttachment[]>>;
  documents: StoredDocumentItem[];
  setSelectedDocumentIds: React.Dispatch<React.SetStateAction<string[]>>;
  showDocsDrawer: boolean;
  contextOverflow: ContextOverflowAlert | null;
  contextNotice: ContextOptimizationNotice | null;
  runMode: GlobalRunMode;
  setRunMode: React.Dispatch<React.SetStateAction<GlobalRunMode>>;
  runModeDetection: string;
}

export function ComposerTop({ boundProjectName, boundProjectId, loadedProjectInfo, running, allowWorkspaceWrite, setAllowWorkspaceWrite, setManualReadOnlyLock, memoryScopes, toggleMemoryScope, liveStudioSyncCtx, handleInstructionChange, onStatusMessage, onOpenLiveStudio, boundProjectPath, projectContinuity, continuityIntegrity, handleResumePendingContinuityWork, continuityBusy, handleVerifyContinuityIntegrity, instruction, handleRunGlobalChat, fileInputRef, handleUploadFiles, uploadedAttachments, selectedDocumentIds, setUploadedAttachments, documents, setSelectedDocumentIds, showDocsDrawer, contextOverflow, contextNotice, runMode, setRunMode, runModeDetection }: ComposerTopProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Sparkles size={15} className="shrink-0 text-[#00BFFF]" />
          <span className="font-display text-[14px] font-semibold text-[#F1F5FF]">
            Centro de instrucciones
          </span>
          <span className="text-[11.5px] text-[#98A8CA]">
            · Proyecto:{' '}
            {boundProjectName
              ? `${boundProjectName} (${boundProjectId || 'local'})`
              : 'Sin proyecto seleccionado'}
          </span>
          {loadedProjectInfo &&
            loadedProjectInfo.projectId === boundProjectId && (
              <span className="rounded border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 text-[10.5px] text-violet-200">
                {loadedProjectInfo.fileCount} arch. · {loadedProjectInfo.versionCount} ver.
              </span>
            )}
          <button
            type="button"
            disabled={running}
            onClick={() => {
              const next = !allowWorkspaceWrite;
              setAllowWorkspaceWrite(next);
              setManualReadOnlyLock(!next);
            }}
            className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              allowWorkspaceWrite
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
            }`}
            title="Activa o desactiva la escritura automática de archivos generados en el proyecto"
          >
            {allowWorkspaceWrite
              ? 'Escritura Proyecto: ACTIVA'
              : 'Solo lectura (clic para habilitar escritura)'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className="text-slate-500">Memoria:</span>
          {(['global', 'project', 'agent'] as MemoryScope[]).map(
            (sc) => {
              const active = memoryScopes.includes(sc);
              return (
                <button
                  key={sc}
                  type="button"
                  disabled={running}
                  onClick={() => toggleMemoryScope(sc)}
                  className={`rounded border px-2 py-0.5 transition-colors ${
                    active
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700/70 bg-slate-900 text-slate-500'
                  }`}
                >
                  {sc === 'global'
                    ? 'Global'
                    : sc === 'project'
                      ? 'Proyecto'
                      : 'Agentes'}
                </button>
              );
            }
          )}
        </div>
      </div>

      {/* Fase 14.5: botones de modo explícitos. El modo elegido manda
          sobre la clasificación automática; en Auto se muestra qué se
          detectó antes de ejecutar. */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Modo de ejecución">
        <span className="text-[11.5px] text-slate-500">Modo:</span>
        {GLOBAL_RUN_MODES.map((m) => (
          <button
            key={m}
            type="button"
            disabled={running}
            aria-pressed={runMode === m}
            onClick={() => setRunMode(m)}
            className={`rounded border px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
              runMode === m
                ? m === 'fix'
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                  : m === 'create'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700/70 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {RUN_MODE_LABELS[m]}
          </button>
        ))}
        {instruction.trim() && (
          <span className="text-[11px] text-slate-400">{runModeDetection}</span>
        )}
      </div>

      {liveStudioSyncCtx && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[#0b1020] px-2.5 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-slate-300">
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                liveStudioSyncCtx.syncStatus === 'ERROR'
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                  : liveStudioSyncCtx.syncStatus === 'DESACTUALIZADO' ||
                      liveStudioSyncCtx.syncStatus === 'PENDIENTE'
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              Live Studio: {liveStudioSyncCtx.syncStatus}
            </span>
            <span className="text-slate-400">
              Comp: <strong className="text-slate-200">{liveStudioSyncCtx.compileState}</strong> ·
              Vista previa: <strong className="text-slate-200">{liveStudioSyncCtx.previewState}</strong>
            </span>
            {liveStudioSyncCtx.unresolvedErrors.length > 0 && (
              <span className="font-medium text-rose-300">
                {liveStudioSyncCtx.unresolvedErrors.length} error(es) de sincronización activo(s)
              </span>
            )}
            {liveStudioSyncCtx.lastRollback && (
              <span className="text-amber-300">
                Último rollback: {liveStudioSyncCtx.lastRollback.restoredFiles} archivo(s)
              </span>
            )}
            {liveStudioSyncCtx.unresolvedConflicts.length > 0 && (
              <span className="text-amber-200">
                {liveStudioSyncCtx.unresolvedConflicts.length} conflicto(s) pendiente(s)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {liveStudioSyncCtx.unresolvedErrors.length > 0 && !running && (
              <button
                type="button"
                onClick={() => {
                  const errPrompt =
                    `Corrige de forma quirúrgica los errores activos reportados en Live Studio para "${liveStudioSyncCtx.projectName}":\n` +
                    liveStudioSyncCtx.unresolvedErrors
                      .slice(0, 6)
                      .map(
                        (e) =>
                          `- [${e.source}]${e.file ? ` ${e.file}${e.line ? `:${e.line}` : ''}:` : ''} ${e.message}`
                      )
                      .join('\n');
                  handleInstructionChange(errPrompt);
                  onStatusMessage('Errores de Live Studio cargados en la instrucción.');
                }}
                className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-medium text-rose-200 hover:bg-rose-500/25"
              >
                Reparar errores
              </button>
            )}
            {onOpenLiveStudio && (
              <button
                type="button"
                onClick={() =>
                  void onOpenLiveStudio(
                    liveStudioSyncCtx.projectPath || boundProjectPath || undefined
                  )
                }
                className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10.5px] text-sky-200 hover:bg-sky-500/20"
              >
                Ver en Live Studio
              </button>
            )}
          </div>
        </div>
      )}

      {boundProjectId && (projectContinuity || continuityIntegrity?.tampered) && (
        <div className="rounded-lg border border-violet-500/30 bg-[#0b1022]/90 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-semibold text-violet-200">
                <Brain size={12} className="text-violet-300" />
                Memoria de Continuidad
              </span>
              {projectContinuity && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                    projectContinuity.honestLifecycleState === 'Con errores'
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                      : projectContinuity.honestLifecycleState === 'Proyecto completado' ||
                          projectContinuity.honestLifecycleState === 'Ejecución verificada'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  }`}
                >
                  {projectContinuity.honestLifecycleState}
                </span>
              )}
              {continuityIntegrity && (
                <span
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                    continuityIntegrity.ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : continuityIntegrity.tampered
                        ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                  }`}
                  title={continuityIntegrity.reason}
                >
                  {continuityIntegrity.ok ? (
                    <ShieldCheck size={10} />
                  ) : (
                    <ShieldAlert size={10} />
                  )}
                  {continuityIntegrity.ok
                    ? 'SHA-256 Verificada'
                    : continuityIntegrity.tampered
                      ? 'Integridad comprometida'
                      : 'Sin historial previo'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {projectContinuity &&
                !running &&
                (projectContinuity.pendingFeatures.length > 0 ||
                  projectContinuity.validationResults.pendingValidations.length > 0 ||
                  projectContinuity.knownErrors.some((e) => e.status === 'open')) && (
                  <button
                    type="button"
                    onClick={() => void handleResumePendingContinuityWork()}
                    className="rounded border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-cyan-100 hover:bg-cyan-500/25"
                  >
                    Retomar trabajo pendiente
                  </button>
                )}
              <button
                type="button"
                disabled={continuityBusy}
                onClick={() => void handleVerifyContinuityIntegrity()}
                className="rounded border border-slate-700/80 bg-slate-900/70 px-2 py-0.5 text-[10.5px] text-slate-300 hover:border-slate-500 hover:text-slate-100"
              >
                {continuityBusy ? 'Verificando…' : 'Verificar integridad'}
              </button>
            </div>
          </div>

          {continuityIntegrity?.tampered ? (
            <div className="mt-1.5 text-rose-300">
              {continuityIntegrity.reason}
            </div>
          ) : (
            projectContinuity && (
              <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-[10.5px] text-slate-300 md:grid-cols-3">
                <div className="min-w-0 truncate" title={projectContinuity.architecture.summary}>
                  <span className="text-slate-500">Arquitectura: </span>
                  {projectContinuity.architecture.summary}
                </div>
                <div>
                  <span className="text-slate-500">Avance: </span>
                  <strong className="text-emerald-300">
                    {projectContinuity.implementedFeatures.length}
                  </strong>{' '}
                  implementadas ·{' '}
                  <strong className="text-amber-300">
                    {projectContinuity.pendingFeatures.length}
                  </strong>{' '}
                  pendientes ·{' '}
                  <strong className="text-cyan-300">
                    {projectContinuity.fileStructure.totalFiles}
                  </strong>{' '}
                  archivos
                </div>
                <div>
                  <span className="text-slate-500">Validación/Reparación: </span>
                  <strong
                    className={
                      projectContinuity.validationResults.status === 'PASS'
                        ? 'text-emerald-300'
                        : projectContinuity.validationResults.status === 'FAIL'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                    }
                  >
                    {projectContinuity.validationResults.status}
                  </strong>{' '}
                  · {projectContinuity.knownErrors.filter((e) => e.status === 'open').length} error(es) abierto(s) ·{' '}
                  {projectContinuity.repairsPerformed.length} reparación(es) ·{' '}
                  {projectContinuity.availableCheckpoints.length} checkpoint(s)
                </div>
              </div>
            )
          )}
        </div>
      )}

      <textarea
        rows={3}
        disabled={running}
        value={instruction}
        onChange={(e) => handleInstructionChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.ctrlKey && e.key === 'Enter') {
            e.preventDefault();
            handleRunGlobalChat();
          }
        }}
        placeholder="Describe el objetivo, proyecto, código o análisis que quieres que todos los agentes seleccionados resuelvan simultáneamente (Ctrl+Enter para ejecutar)..."
        className="field-input w-full resize-none bg-[#070a11] p-3 text-[13.5px] leading-relaxed"
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) handleUploadFiles(e.target.files);
        }}
      />

      {(uploadedAttachments.length > 0 ||
        selectedDocumentIds.length > 0) && (
        <div className="flex flex-wrap gap-1.5 text-[11.5px]">
          {uploadedAttachments.map((att) => (
            <span
              key={att.id}
              className="inline-flex items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-200"
            >
              <FileText size={11} />
              {att.filename}
              <button
                type="button"
                onClick={() =>
                  setUploadedAttachments((prev) =>
                    prev.filter((a) => a.id !== att.id)
                  )
                }
                className="text-slate-400 hover:text-rose-300"
              >
                ×
              </button>
            </span>
          ))}
          {selectedDocumentIds.map((docId) => {
            const found = documents.find((d) => d.id === docId);
            return (
              <span
                key={docId}
                className="inline-flex items-center gap-1.5 rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-indigo-200"
              >
                <FileText size={11} />
                {found?.filename || docId}
                <button
                  type="button"
                  onClick={() =>
                    setSelectedDocumentIds((prev) =>
                      prev.filter((id) => id !== docId)
                    )
                  }
                  className="text-slate-400 hover:text-rose-300"
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      {showDocsDrawer && documents.length > 0 && (
        <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 text-[12px]">
          <div className="text-[11px] font-semibold text-slate-400">
            Biblioteca de documentos guardados ({documents.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {documents.slice(0, 20).map((doc) => {
              const checked = selectedDocumentIds.includes(doc.id);
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() =>
                    setSelectedDocumentIds((prev) =>
                      checked
                        ? prev.filter((id) => id !== doc.id)
                        : [...prev, doc.id]
                    )
                  }
                  className={`rounded border px-2 py-1 text-[11.5px] ${
                    checked
                      ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-100'
                      : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {doc.filename}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {contextOverflow && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[12px] text-amber-100">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 font-semibold text-amber-200">
              <AlertTriangle size={13} className="shrink-0 text-amber-300" />
              <span>Contexto demasiado extenso</span>
            </div>
            <p className="text-[11.5px] text-amber-100/90">
              {contextOverflow.message}
            </p>
            {contextOverflow.overflowComponent && (
              <p className="text-[11px] text-amber-300/90">
                Componente principal: {contextOverflow.overflowComponent}
              </p>
            )}
          </div>
          {contextOverflow.canRetryReduced && (
            <button
              type="button"
              disabled={running}
              onClick={() => handleRunGlobalChat({ reducedContext: true })}
              className="btn-base btn-primary shrink-0 py-1 text-[11.5px]"
            >
              <RefreshCw size={12} />
              Continuar con contexto reducido
            </button>
          )}
        </div>
      )}

      {!contextOverflow && contextNotice && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-[11.5px] text-sky-200">
          Contexto optimizado automáticamente
          {contextNotice.estimatedTokensBefore > 0
            ? ` (~${contextNotice.estimatedTokensBefore.toLocaleString()} → ${contextNotice.estimatedTokensAfter.toLocaleString()} tokens)`
            : ''}
          {contextNotice.compactedComponents.length > 0
            ? ` · Ajustado: ${contextNotice.compactedComponents.join(', ')}`
            : ''}
        </div>
      )}
    </>
  );
}

export interface ComposerActionsLeftProps {
  running: boolean;
  uploading: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  documents: StoredDocumentItem[];
  setShowDocsDrawer: React.Dispatch<React.SetStateAction<boolean>>;
  activeSession: GlobalSession | null;
  displayedHistoryRun: GlobalChatRun | null;
  setSelectedHistoryRunId: React.Dispatch<React.SetStateAction<string>>;
  setLiveExecutions: React.Dispatch<React.SetStateAction<Record<string, GlobalAgentExecution>>>;
  setLiveTelemetry: React.Dispatch<React.SetStateAction<RunTelemetrySnapshot | null>>;
  setFetchedHistoryTelemetry: React.Dispatch<React.SetStateAction<RunTelemetrySnapshot | null>>;
  setLiveSynthesis: React.Dispatch<React.SetStateAction<string>>;
  setLivePlan: React.Dispatch<React.SetStateAction<string>>;
}

export function ComposerActionsLeft({ running, uploading, fileInputRef, documents, setShowDocsDrawer, activeSession, displayedHistoryRun, setSelectedHistoryRunId, setLiveExecutions, setLiveTelemetry, setFetchedHistoryTelemetry, setLiveSynthesis, setLivePlan }: ComposerActionsLeftProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={running || uploading}
        onClick={() => fileInputRef.current?.click()}
        className="btn-base py-1.5 text-[12px]"
      >
        <Paperclip size={13} />
        <span>{uploading ? 'Analizando...' : 'Subir archivos'}</span>
      </button>
      {documents.length > 0 && (
        <button
          type="button"
          disabled={running}
          onClick={() => setShowDocsDrawer((v) => !v)}
          className="btn-base py-1.5 text-[12px]"
        >
          <FileText size={13} />
          <span>{`Biblioteca (${documents.length})`}</span>
        </button>
      )}
      {activeSession && activeSession.runs.length > 0 && !running && (
        <select
          value={displayedHistoryRun?.id || ''}
          onChange={(e) => {
            setSelectedHistoryRunId(e.target.value);
            setLiveExecutions({});
            setLiveTelemetry(null);
            setFetchedHistoryTelemetry(null);
            setLiveSynthesis('');
            setLivePlan('');
          }}
          aria-label="Ver ejecución anterior"
          className="field-input max-w-[260px] py-1.5 text-[12px]"
        >
          {activeSession.runs.map((r) => (
            <option key={r.id} value={r.id}>
              Historial: {r.instruction.slice(0, 38)} ({r.status})
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export interface AutoResultSummaryProps {
  autoResult: NonNullable<{ ok: boolean; taskId: string; runId: string; ownerUid?: string | undefined; executionId?: string | undefined; projectId?: string | undefined; projectPath?: string | undefined; canonicalProjectRoot?: string | undefined; sessionId?: string | undefined; instruction: string; status: string; unifiedState?: string | undefined; executionMode?: string | undefined; simulated?: boolean | undefined; selectedAgents: { id: string; name: string; role: string; }[]; selectedSkills: { id: string; name: string; }[]; steps: { stepId: string; engine: string; agentName: string; action: string; status: string; output?: string | undefined; error?: string | undefined; evidenceCount: number; durationMs: number; }[]; artifactsCreated: string[]; recoveryHints?: string[] | undefined; pendingApprovalId?: string | undefined; summary: string; verified: boolean; durationMs: number; budgetSummary?: { mode: string; limits: { maxExecutionTokens: number; maxAgentTokens: number; unlimitedTokens?: boolean; }; totals: { confirmedTokens: number; estimatedTokens: number; accountedTokens: number; unknownCalls: number; }; activeAgents: string[]; stoppedAgents: { agentId: string; reason: string; }[]; haltReason?: string | undefined; userMessage?: string | undefined; } | undefined; providerRecoverySummary?: { circuitBreakers: { closed: number; open: { providerId: string; modelId: string; }[]; halfOpen: { providerId: string; modelId: string; }[]; }; totals: { attemptsRecorded: number; retriesRecorded: number; providerSwitches: number; nonRecoverableErrors: number; budgetHalts: number; }; recentAttempts: { providerId: string; modelId: string; errorType?: string | undefined; retryDecision: string; waitMs?: number | undefined; switchedFromProviderId?: string | undefined; detail: string; }[]; } | undefined; } | null>;
}

export function AutoResultSummary({ autoResult }: AutoResultSummaryProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
        <span>{autoResult.summary}</span>
        <span className="font-mono text-slate-400">{autoResult.durationMs} ms</span>
      </div>
      <div className="flex flex-wrap gap-1.5 text-[10.5px] text-slate-400">
        <span>Agentes ({autoResult.selectedAgents.length}): {autoResult.selectedAgents.slice(0, 6).map((a) => a.name).join(', ')}{autoResult.selectedAgents.length > 6 ? ` +${autoResult.selectedAgents.length - 6}` : ''}</span>
        {autoResult.selectedSkills.length > 0 && (
          <span>· Skills ({autoResult.selectedSkills.length}): {autoResult.selectedSkills.map((s) => s.name).join(', ')}</span>
        )}
      </div>

      {autoResult.steps.length > 0 && (
        <div className="space-y-1">
          {autoResult.steps.map((st) => (
            <div
              key={st.stepId}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-hairline)] bg-slate-900/50 px-2 py-1 text-[11px]"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {(() => {
                  const stepUnified = normalizePipelineState(st.status, {
                    simulated: autoResult.simulated,
                    verified: autoResult.simulated ? false : st.status === 'COMPLETED',
                  });
                  if (stepUnified === 'SUCCEEDED') {
                    return <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />;
                  }
                  if (stepUnified === 'SIMULATED') {
                    return <ShieldAlert size={12} className="text-violet-400 shrink-0" />;
                  }
                  if (stepUnified === 'WAITING_APPROVAL' || stepUnified === 'QUEUED' || stepUnified === 'RUNNING') {
                    return <ShieldAlert size={12} className="text-amber-400 shrink-0" />;
                  }
                  return <AlertTriangle size={12} className="text-rose-400 shrink-0" />;
                })()}
                <span className="font-mono text-cyan-300">{st.engine}</span>
                <span className="text-slate-300 truncate">{st.action}</span>
                {st.output && <span className="text-slate-400 truncate">— {st.output}</span>}
                {st.error && <span className="text-rose-300 truncate">— {st.error}</span>}
              </div>
              <span className="font-mono text-[10px] text-slate-500">{st.durationMs}ms</span>
            </div>
          ))}
        </div>
      )}

      {autoResult.recoveryHints && autoResult.recoveryHints.length > 0 && (
        <div className="rounded border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
          <span className="font-medium">Pistas previas: </span>
          {autoResult.recoveryHints.slice(0, 3).join(' · ')}
        </div>
      )}

      {autoResult.budgetSummary && (
        <div
          className={`rounded border px-2.5 py-1.5 text-[11px] space-y-1 ${
            autoResult.budgetSummary.haltReason
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              : 'border-[var(--border-hairline)] bg-slate-900/50 text-slate-300'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              Presupuesto ({autoResult.budgetSummary.mode})
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {autoResult.budgetSummary.totals.accountedTokens.toLocaleString()} /{' '}
              {autoResult.budgetSummary.mode === 'UNLIMITED'
                ? 'Sin límite ∞'
                : `${autoResult.budgetSummary.limits.maxExecutionTokens.toLocaleString()} tok`}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 text-[10px] text-slate-400">
            <span>Confirmados: {autoResult.budgetSummary.totals.confirmedTokens.toLocaleString()}</span>
            <span>· Estimados: {autoResult.budgetSummary.totals.estimatedTokens.toLocaleString()}</span>
            {autoResult.budgetSummary.totals.unknownCalls > 0 && (
              <span>· Sin usage: {autoResult.budgetSummary.totals.unknownCalls}</span>
            )}
            <span>· Agentes activos: {autoResult.budgetSummary.activeAgents.length}</span>
            {autoResult.budgetSummary.stoppedAgents.length > 0 && (
              <span className="text-rose-300">
                · Detenidos por límite: {autoResult.budgetSummary.stoppedAgents.length}
              </span>
            )}
          </div>
          {autoResult.budgetSummary.haltReason && (
            <div className="text-[10.5px] text-rose-200">
              {autoResult.budgetSummary.userMessage || autoResult.budgetSummary.haltReason}
            </div>
          )}
        </div>
      )}

      {autoResult.providerRecoverySummary &&
        (autoResult.providerRecoverySummary.totals.retriesRecorded > 0 ||
          autoResult.providerRecoverySummary.totals.providerSwitches > 0 ||
          autoResult.providerRecoverySummary.totals.nonRecoverableErrors > 0 ||
          autoResult.providerRecoverySummary.circuitBreakers.open.length > 0) && (
          <div
            className={`rounded border px-2.5 py-1.5 text-[11px] space-y-1 ${
              autoResult.providerRecoverySummary.totals.nonRecoverableErrors > 0
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
                : 'border-[var(--border-hairline)] bg-slate-900/50 text-slate-300'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">Recuperación de Proveedores</span>
              <span className="font-mono text-[10px] text-slate-400">
                Intentos: {autoResult.providerRecoverySummary.totals.attemptsRecorded} · Reintentos: {autoResult.providerRecoverySummary.totals.retriesRecorded} · Cambios: {autoResult.providerRecoverySummary.totals.providerSwitches}
              </span>
            </div>
            {autoResult.providerRecoverySummary.recentAttempts[0] && (
              <div className="text-[10px] text-slate-400">
                {autoResult.providerRecoverySummary.recentAttempts[0].providerId}/
                {autoResult.providerRecoverySummary.recentAttempts[0].modelId} ·{' '}
                {autoResult.providerRecoverySummary.recentAttempts[0].retryDecision}
                {autoResult.providerRecoverySummary.recentAttempts[0].waitMs
                  ? ` · Espera: ${autoResult.providerRecoverySummary.recentAttempts[0].waitMs}ms`
                  : ''}
                {autoResult.providerRecoverySummary.recentAttempts[0].switchedFromProviderId
                  ? ` · Desde: ${autoResult.providerRecoverySummary.recentAttempts[0].switchedFromProviderId}`
                  : ''}
              </div>
            )}
          </div>
        )}

      {autoResult.artifactsCreated.length > 0 && (() => {
        const artifactsVerified = isVerifiedSucceeded(
          autoResult.unifiedState || autoResult.status,
          {
            verified: autoResult.verified,
            simulated: autoResult.simulated,
          }
        );
        return (
          <div
            className={`text-[11px] ${
              artifactsVerified ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {artifactsVerified
              ? 'Artefactos verificados: '
              : 'Artefactos reportados (sin verificación completa): '}
            {autoResult.artifactsCreated.join(', ')}
          </div>
        );
      })()}
    </>
  );
}
