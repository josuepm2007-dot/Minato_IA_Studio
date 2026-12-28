import { apiFetch, readJsonResponse, requestServerApproval } from '../../utils/http';
import { validateContextCoherence, validateResumeOrRetryContext } from '../../utils/autonomousPlanState';
import type { PlanContextBinding } from '../../utils/autonomousPlanState';
import type { WorkflowRunRecord, QualityGateReport, SecurityAuditReport, IntelligenceIncidentRecord, WorkflowId, WorkflowDefinition, GlobalSession, GlobalChatRun } from '../../types';
import React from 'react';
import type { SavedProviderRecord } from '../../utils/providerStorage';
import type { AcceptedApplyFile, ApplyDiffFile } from './ApplyDiffReviewModal';

export interface OpsHandlersDeps {
  displayedRunId: string;
  onStatusMessage: (msg: string) => void;
  onAlert: (title: string, message: string) => Promise<void>;
  selectedWorkflowId: "" | WorkflowId;
  opsBusy: boolean;
  running: boolean;
  workflowCatalog: WorkflowDefinition[];
  allowWorkspaceWrite: boolean;
  instruction: string;
  boundProjectPath: string;
  boundProjectId: string;
  normalizedOwnerUid: string;
  activeSession: GlobalSession | null;
  knownProjectIdentities: { projectId: string; path: string; }[];
  setOpsBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setInlineOpsResult: React.Dispatch<React.SetStateAction<{ title: string; summary: string; ok: boolean; } | null>>;
  onRefreshWorkspace: (() => Promise<void>) | undefined;
  applyingToLiveStudio: boolean;
  displayedHistoryRun: GlobalChatRun | null;
  setApplyingToLiveStudio: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveTouchedFiles: React.Dispatch<React.SetStateAction<string[]>>;
  onRefreshSessions: () => Promise<void>;
  onOpenLiveStudio: ((projectPath?: string | undefined) => void | Promise<void>) | undefined;
  currentPlanContextRef: React.RefObject<PlanContextBinding>;
  onConfirm: (title: string, message: string, variant?: "warning" | "info" | "danger" | undefined) => Promise<boolean>;
  abortRef: React.RefObject<AbortController | null>;
  setRunning: React.Dispatch<React.SetStateAction<boolean>>;
  onBusyChange: (busy: boolean) => void;
  allowPaid: boolean;
  getSavedProvidersForSync: () => SavedProviderRecord[];
  userCancelledRef: React.RefObject<boolean>;
  activeRunIdRef: React.RefObject<string>;
  lastEventIdRef: React.RefObject<number>;
  consumeGlobalRunStream: (initialRes: Response, controller: AbortController) => Promise<{ contextOverflowTriggered: boolean; }>;
  onRefreshTasks: () => Promise<void>;
  repairingIncident: boolean;
  setRepairingIncident: React.Dispatch<React.SetStateAction<boolean>>;
  resolvedRunProjectPath: string;
  setLiveSupervisorEvents: React.Dispatch<React.SetStateAction<{ incident: IntelligenceIncidentRecord; message: string; }[]>>;
  displayedSynthesis: string;
  onPrompt: (title: string, message: string, defaultValue?: string | undefined) => Promise<string | null>;
  /** Fase 14: revisión de diff por archivo; null = cancelado. */
  onReviewApplyDiff: (files: ApplyDiffFile[]) => Promise<AcceptedApplyFile[] | null>;
}

export function createOpsHandlers(deps: OpsHandlersDeps) {
  const { displayedRunId, onStatusMessage, onAlert, selectedWorkflowId, opsBusy, running, workflowCatalog, allowWorkspaceWrite, instruction, boundProjectPath, boundProjectId, normalizedOwnerUid, activeSession, knownProjectIdentities, setOpsBusy, setInlineOpsResult, onRefreshWorkspace, applyingToLiveStudio, displayedHistoryRun, setApplyingToLiveStudio, setLiveTouchedFiles, onRefreshSessions, onOpenLiveStudio, currentPlanContextRef, onConfirm, abortRef, setRunning, onBusyChange, allowPaid, getSavedProvidersForSync, userCancelledRef, activeRunIdRef, lastEventIdRef, consumeGlobalRunStream, onRefreshTasks, repairingIncident, setRepairingIncident, resolvedRunProjectPath, setLiveSupervisorEvents, displayedSynthesis, onPrompt, onReviewApplyDiff } = deps;
  const handleDownloadReport = async (format: 'markdown' | 'json' | 'html') => {
    if (!displayedRunId) return;
    try {
      const res = await apiFetch(
        `/api/global-chat/runs/${encodeURIComponent(displayedRunId)}/report?format=${format}`
      );
      const data = await readJsonResponse<{
        filename: string;
        content: string;
        mimeType: string;
      }>(res, 'No se pudo generar el informe.');
      const blob = new Blob([data.content], {
        type: data.mimeType || 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename;
      a.click();
      URL.revokeObjectURL(url);
      onStatusMessage(`Informe descargado: ${data.filename}`);
    } catch (err: unknown) {
      await onAlert('Informe', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunInlineWorkflow = async () => {
    if (!selectedWorkflowId || opsBusy || running) return;
    const wf = workflowCatalog.find((w) => w.id === selectedWorkflowId);
    const wantsWrite = Boolean(allowWorkspaceWrite && wf?.mutatesFiles);
    const effectiveObjective =
      instruction.trim() || `Ejecución de workflow /${selectedWorkflowId}`;
    const targetProj = boundProjectPath || '';
    const targetProjId = boundProjectId || '';
    if (wantsWrite) {
      const coherence = validateContextCoherence(
        {
          ownerUid: normalizedOwnerUid,
          sessionId: activeSession?.id || '',
          projectId: targetProjId,
          projectPath: targetProj,
        },
        { requiresMutation: true, knownProjects: knownProjectIdentities }
      );
      if (!coherence.ok) {
        await onAlert(
          'Workflow',
          `${coherence.message} Selecciona un proyecto con «Actualizar proyecto» o crea uno con «Nuevo proyecto».`
        );
        return;
      }
    }
    setOpsBusy(true);
    try {
      let approvalToken: string | undefined;
      if (wantsWrite) {
        approvalToken = await requestServerApproval('engineering_workflow_exec', {
          workflowId: selectedWorkflowId,
          sessionId: activeSession?.id || undefined,
          projectId: targetProjId,
          projectPath: targetProj,
          objective: effectiveObjective,
        });
      }
      const res = await apiFetch('/api/engineering/workflows/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: selectedWorkflowId,
          objective: effectiveObjective,
          sessionId: activeSession?.id || undefined,
          projectId: targetProjId || undefined,
          projectPath: targetProj || undefined,
          runSubprocessChecks: false,
          allowWorkspaceWrite: wantsWrite,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ run: WorkflowRunRecord }>(
        res,
        'No se pudo ejecutar el workflow.'
      );
      setInlineOpsResult({
        title: `Workflow /${data.run.workflowId} (${data.run.status})`,
        summary:
          data.run.artifactSummary ||
          `Fase: ${data.run.currentPhase} · Tocados: ${data.run.touchedFiles?.length || 0}`,
        ok: data.run.status === 'completed',
      });
      if (onRefreshWorkspace && data.run.touchedFiles?.length) {
        await onRefreshWorkspace();
      }
      onStatusMessage(`Workflow /${data.run.workflowId}: ${data.run.status}`);
    } catch (err: unknown) {
      await onAlert('Workflow', err instanceof Error ? err.message : String(err));
    } finally {
      setOpsBusy(false);
    }
  };

  const handleQuickQualityGates = async () => {
    if (opsBusy) return;
    setOpsBusy(true);
    try {
      const targetProj = boundProjectPath || '';
      const res = await apiFetch('/api/engineering/quality-gates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession?.id || undefined,
          projectId: boundProjectId || undefined,
          projectPath: targetProj || undefined,
          runSubprocessChecks: false,
        }),
      });
      const data = await readJsonResponse<{ report: QualityGateReport }>(
        res,
        'Error ejecutando Quality Gates.'
      );
      setInlineOpsResult({
        title: `Quality Gates: ${data.report.overallStatus}`,
        summary: `PASS ${data.report.passCount} · FAIL ${data.report.failCount} · WARN ${data.report.warningCount} · N/A ${data.report.notAvailableCount}`,
        ok: data.report.overallStatus !== 'FAIL',
      });
      onStatusMessage(`Quality Gates: ${data.report.overallStatus}`);
    } catch (err: unknown) {
      await onAlert('Quality Gates', err instanceof Error ? err.message : String(err));
    } finally {
      setOpsBusy(false);
    }
  };

  const handleQuickSecurityAudit = async () => {
    if (opsBusy) return;
    setOpsBusy(true);
    try {
      const targetProj = boundProjectPath || '';
      const res = await apiFetch('/api/engineering/security-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession?.id || undefined,
          projectId: boundProjectId || undefined,
          projectPath: targetProj || undefined,
        }),
      });
      const data = await readJsonResponse<{ report: SecurityAuditReport }>(
        res,
        'Error ejecutando Security Audit.'
      );
      setInlineOpsResult({
        title: `Security Audit: risk ${data.report.riskScore}/100`,
        summary: `${data.report.scannedFiles} archivos · ${data.report.scannedAgents} agentes · ${data.report.findings.length} hallazgo(s)`,
        ok: data.report.ok,
      });
      onStatusMessage(`Auditoría de seguridad completada (${data.report.findings.length} hallazgos)`);
    } catch (err: unknown) {
      await onAlert('Security Audit', err instanceof Error ? err.message : String(err));
    } finally {
      setOpsBusy(false);
    }
  };

  const handleApplyRunToLiveStudio = async (openAfter = true) => {
    const runId = displayedRunId;
    if (!runId || running || applyingToLiveStudio) return;
    const targetProj = boundProjectPath || '';
    const targetProjId = boundProjectId || '';
    const coherence = validateContextCoherence(
      {
        ownerUid: normalizedOwnerUid,
        sessionId: activeSession?.id || '',
        projectId: targetProjId,
        projectPath: targetProj,
      },
      { requiresMutation: true, knownProjects: knownProjectIdentities }
    );
    if (!coherence.ok) {
      await onAlert(
        'Aplicar al proyecto',
        `${coherence.message} Selecciona un proyecto con «Actualizar proyecto» o crea uno con «Nuevo proyecto».`
      );
      return;
    }
    if (
      displayedHistoryRun?.projectId &&
      displayedHistoryRun.projectId !== targetProjId
    ) {
      await onAlert(
        'Aplicar al proyecto',
        `La ejecución seleccionada pertenece al proyecto "${displayedHistoryRun.projectId}" y la sesión activa está vinculada a "${targetProjId}". Operación bloqueada.`
      );
      return;
    }
    setApplyingToLiveStudio(true);
    try {
      const sessionId = activeSession?.id || '';
      // Fase 14: primero el diff por archivo; nada se aplica a ciegas.
      const previewRes = await apiFetch('/api/global-chat/apply-run/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId,
          sessionId: sessionId || undefined,
          projectId: targetProjId || undefined,
          projectPath: targetProj || undefined,
        }),
      });
      const preview = await readJsonResponse<{ files?: ApplyDiffFile[] }>(
        previewRes,
        'No se pudo generar la vista previa de cambios.'
      );
      const acceptedFiles = await onReviewApplyDiff(preview.files || []);
      if (!acceptedFiles || acceptedFiles.length === 0) {
        onStatusMessage('Aplicación cancelada: no se aceptó ningún archivo.');
        return;
      }
      const approvalToken = await requestServerApproval('agent_apply_all', {
        runId,
        sessionId,
        projectId: targetProjId,
        projectPath: targetProj,
        acceptedFiles,
      });
      const res = await apiFetch('/api/global-chat/apply-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId,
          sessionId: sessionId || undefined,
          projectId: targetProjId || undefined,
          projectPath: targetProj || undefined,
          approvalToken,
          acceptedFiles,
        }),
      });
      const data = await readJsonResponse<{
        appliedFiles?: string[];
        skippedFiles?: Array<{ path: string; reason: string }>;
        projectPath?: string;
      }>(res, 'No se pudo aplicar el código a Live Studio.');
      if (data.skippedFiles && data.skippedFiles.length > 0) {
        await onAlert(
          'Archivos no aplicados',
          data.skippedFiles.map((f) => `${f.path}: ${f.reason}`).join('\n')
        );
      }
      const applied = data.appliedFiles || [];
      setLiveTouchedFiles(applied);
      await Promise.all([
        onRefreshSessions(),
        onRefreshWorkspace ? onRefreshWorkspace() : Promise.resolve(),
      ]);
      onStatusMessage(
        `${applied.length} archivo(s) aplicados al proyecto para Live Studio`
      );
      if (openAfter && onOpenLiveStudio) {
        await onOpenLiveStudio(data.projectPath || targetProj);
      }
    } catch (err: unknown) {
      await onAlert(
        'Aplicar a Live Studio',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setApplyingToLiveStudio(false);
    }
  };

  const handleResumeCheckpoint = async (runId: string, wasCancelledByUser: boolean) => {
    if (!runId || running) return;
    const targetRun = activeSession?.runs.find((r) => r.id === runId);
    const resumeBinding = { ...currentPlanContextRef.current };
    if (targetRun) {
      const resumeCheck = validateResumeOrRetryContext(
        {
          ownerUid: normalizedOwnerUid,
          sessionId: activeSession?.id || '',
          projectId: targetRun.projectId || '',
          projectPath: targetRun.projectPath || '',
          runId: targetRun.id,
        },
        {
          ...resumeBinding,
          runId: targetRun.id,
        },
        { knownProjects: knownProjectIdentities }
      );
      if (!resumeCheck.ok) {
        await onAlert('Reanudación bloqueada', resumeCheck.message);
        return;
      }
    }
    if (wasCancelledByUser) {
      const ok = await onConfirm(
        'Reanudar ejecución cancelada',
        'Esta ejecución fue cancelada manualmente por ti. MINATO nunca la reinicia sola. ¿Deseas reanudarla ahora desde su último checkpoint?',
        'warning'
      );
      if (!ok) return;
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    onBusyChange(true);
    onStatusMessage(`Reanudando ejecución ${runId} desde checkpoint...`);

    try {
      const res = await apiFetch('/api/global-chat/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          runId,
          sessionId: resumeBinding.sessionId || undefined,
          projectId: resumeBinding.projectId || undefined,
          projectPath: resumeBinding.projectPath || undefined,
          forceManualResume: wasCancelledByUser,
          allowPaid,
          providerConfigs: getSavedProvidersForSync(),
        }),
      });
      if (!res.ok) {
        await readJsonResponse(res, 'No se pudo reanudar la ejecución.');
      }
      userCancelledRef.current = false;
      activeRunIdRef.current = runId;
      lastEventIdRef.current = 0;
      await consumeGlobalRunStream(res, controller);
      await onRefreshSessions();
      await onRefreshTasks();
      onStatusMessage('Ejecución reanudada desde checkpoint');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await onAlert('Reanudación desde Checkpoint', msg);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setRunning(false);
      onBusyChange(false);
    }
  };

  const handleRunSupervisorDiagnosis = async (incidentId?: string) => {
    if (repairingIncident) return;
    setRepairingIncident(true);
    onStatusMessage('Supervisor diagnosticando incidente con múltiples modelos...');
    try {
      const targetProj = boundProjectPath || resolvedRunProjectPath;
      const res = await apiFetch('/api/intelligence/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentId,
          projectPath: targetProj || undefined,
          taskDescription:
            displayedHistoryRun?.instruction || instruction || 'Diagnóstico de Chat Global',
          allowPaid,
          approvedWrite: false,
          approvedExec: false,
          providerConfigs: getSavedProvidersForSync(),
        }),
      });
      const data = await readJsonResponse<{
        incident?: IntelligenceIncidentRecord;
      }>(res, 'No se pudo diagnosticar el incidente.');
      if (data.incident) {
        setLiveSupervisorEvents((prev) => [
          {
            incident: data.incident!,
            message: `Consenso (${data.incident!.consultedModels.length} modelo(s)): ${data.incident!.proposedSolution}`,
          },
          ...prev.slice(0, 14),
        ]);
        await onAlert(
          `Diagnóstico del Supervisor (${data.incident.id})`,
          `${data.incident.diagnosis}\n\nSolución propuesta:\n${data.incident.proposedSolution}`
        );
      }
    } catch (err: unknown) {
      await onAlert(
        'Supervisor Autónomo',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRepairingIncident(false);
    }
  };

  const handleSaveSynthesisToMemory = async () => {
    if (!displayedSynthesis.trim()) return;
    const title = await onPrompt(
      'Guardar en Memoria Compartida',
      'Título para este resumen:',
      `Síntesis: ${(instruction || displayedHistoryRun?.instruction || 'Chat Global').slice(0, 50)}`
    );
    if (!title || !title.trim()) return;
    try {
      const res = await apiFetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: boundProjectPath ? 'project' : 'global',
          scopeId: boundProjectPath || 'global',
          title: title.trim(),
          content: displayedSynthesis.slice(0, 8000),
          tags: ['chat-global', 'sintesis'],
          pinned: false,
        }),
      });
      await readJsonResponse(res, 'No se pudo guardar en memoria.');
      onStatusMessage('Síntesis guardada en memoria compartida');
    } catch (err: unknown) {
      await onAlert('Memoria', err instanceof Error ? err.message : String(err));
    }
  };

  return { handleDownloadReport, handleRunInlineWorkflow, handleQuickQualityGates, handleQuickSecurityAudit, handleApplyRunToLiveStudio, handleResumeCheckpoint, handleRunSupervisorDiagnosis, handleSaveSynthesisToMemory };
}
