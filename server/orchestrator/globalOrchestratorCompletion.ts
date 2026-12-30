// GlobalOrchestrator (capa final): reanudación desde checkpoint, aplicación de código e informe de ejecución.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { GlobalChatRun } from '../types.ts';
import path from 'node:path';
import fs from 'node:fs';
import { isBogusIdentifierFilename } from '../engineering/coordination/integrityInventory.ts';
import { detectPlaceholderOrStubContent, isStandaloneEllipsisPlaceholder, normalizeBrokenMainRouterProvider, normalizeReactDomForFile, validateJsonContent } from '../engineering/codeIntegrity.ts';
import { GlobalOrchestratorRunStreamLayer } from './globalOrchestratorRunStream.ts';
import type { GlobalChatEvent } from './contracts.ts';
import { compactTextForBudget, extractMinatoActions } from './actions.ts';
import { createTwoFilesPatch } from 'diff';
import { checkProtectedRepairPath } from '../engineering/incrementalRepair.ts';
import { sha256OfContent } from './sharedRunPlan.ts';

export class GlobalOrchestrator extends GlobalOrchestratorRunStreamLayer {
  async *resumeFromCheckpoint(
    runId: string,
    options: {
      forceManualResume?: boolean;
      allowPaid?: boolean;
      ownerUid?: string;
      projectId?: string;
      projectPath?: string;
      canonicalProjectRoot?: string;
    } = {},
    externalSignal?: AbortSignal
  ): AsyncGenerator<GlobalChatEvent> {
    if (!this.continuity) {
      throw new Error('Gestor de checkpoints no disponible en el servidor.');
    }
    const requestedOwner = options.ownerUid?.trim();
    if (!requestedOwner || requestedOwner === '*') {
      throw new Error('Acceso denegado: se requiere ownerUid verificable para reanudar desde checkpoint.');
    }
    const cp = this.continuity.getCheckpointByRunId(runId);
    if (!cp) {
      throw new Error(`No existe un checkpoint guardado para la ejecución ${runId}.`);
    }
    const cpOwner = typeof cp.ownerUid === 'string' ? cp.ownerUid.trim() : '';
    if (!cpOwner) {
      throw new Error('Acceso denegado: el checkpoint no posee identidad ownerUid verificable.');
    }
    if (cpOwner !== requestedOwner) {
      throw new Error('Acceso denegado: el checkpoint pertenece a otro usuario.');
    }
    if (
      options.projectId &&
      cp.projectId &&
      cp.projectId.trim() !== options.projectId.trim()
    ) {
      throw new Error(
        `Acceso denegado: el checkpoint ${runId} pertenece al proyecto "${cp.projectId}", no a "${options.projectId}".`
      );
    }
    const scopeOptions = {
      ownerUid: requestedOwner,
      projectId: options.projectId,
      projectPath: options.projectPath,
      canonicalProjectRoot: options.canonicalProjectRoot,
    };
    if (cp.cancelledByUser && !options.forceManualResume) {
      throw new Error(
        'La ejecución fue cancelada manualmente por el usuario y está protegida contra reinicio automático.'
      );
    }
    if (cp.repairAttemptCount >= cp.maxRepairAttempts && !options.forceManualResume) {
      throw new Error(
        `Presupuesto máximo de reanudación/reparación alcanzado (${cp.repairAttemptCount}/${cp.maxRepairAttempts}).`
      );
    }

    // Validate full owner/project/canonical isolation BEFORE mutating checkpoint state
    const scopedCp = this.continuity.getCheckpointByRunId(runId, scopeOptions);
    if (!scopedCp) {
      throw new Error(
        'Acceso denegado: el checkpoint no coincide con el usuario, proyecto o raíz canónica autorizados.'
      );
    }
    if (cp.cancelledByUser && options.forceManualResume) {
      cp.cancelledByUser = false;
      cp.status = 'interrupted';
    }
    const ctx = this.continuity.buildResumeContext(runId, scopeOptions);
    this.continuity.incrementRepairAttempt(runId, scopeOptions);
    const snapshot = ctx.checkpoint.snapshotRun;
    const completedSummary = Object.entries(ctx.completedOutputs)
      .map(([aid, out]) => `### Avance preservado de ${aid}:\n${compactTextForBudget(out, 1200)}`)
      .join('\n\n');

    const baseInstruction = String(snapshot.instruction || '')
      .split('[REANUDACIÓN DESDE CHECKPOINT')[0]
      .trim() || snapshot.instruction;

    const targetAgentIds =
      ctx.pendingAgentIds.length > 0
        ? ctx.pendingAgentIds
        : (snapshot.routingAssignments || []).map((r) => r.agentId);
    const completedFilesNote =
      ctx.completedFiles.length > 0
        ? `\nArchivos ya creados/completados antes de la interrupción (NO duplicar ni regenerar desde cero): ${ctx.completedFiles.join(', ')}`
        : '';

    const resumedInstruction = completedSummary || completedFilesNote
      ? `${baseInstruction}\n\n[REANUDACIÓN DESDE CHECKPOINT ${ctx.checkpoint.id} · RONDA ${ctx.nextRound}]${completedFilesNote}\nNO repitas el trabajo ya completado; continúa únicamente con los pasos pendientes usando estos avances preservados:\n${completedSummary || '(Sin salida previa adicional)'}`
      : baseInstruction;

    for await (const ev of this.runStream(
      {
        sessionId: snapshot.sessionId,
        instruction: resumedInstruction,
        agentIds: targetAgentIds.length > 0 ? targetAgentIds : ['agent-developer'],
        selectionScope: targetAgentIds.length > 0 ? 'selected' : 'catalog',
        mode: snapshot.mode,
        coordinationMode: snapshot.coordinationMode,
        allowWorkspaceWrite: snapshot.allowWorkspaceWrite,
        maxRounds: Math.max(1, snapshot.maxRounds - ctx.nextRound + 1),
        orchestratorProvider: snapshot.orchestratorProvider,
        orchestratorModel: snapshot.orchestratorModel,
        projectId: cp.projectId || options.projectId || undefined,
        projectPath: cp.projectPath || options.projectPath || undefined,
        allowPaid: options.allowPaid,
        allowDuplicate: true,
        ownerUid: requestedOwner,
        alreadyCompletedFiles: ctx.completedFiles,
        alreadyAppliedFileHashes: ctx.appliedFileHashes,
        resumedFromCheckpointId: ctx.checkpoint.id,
        resumeCount: ctx.resumeCount,
      },
      externalSignal
    )) {
      if (ev.event === 'run_done' && ev.run.status === 'completed') {
        this.continuity.saveCheckpoint({
          ownerUid: requestedOwner,
          projectId: cp.projectId || options.projectId || undefined,
          canonicalProjectRoot: cp.projectPath || options.projectPath || undefined,
          taskId: cp.taskId,
          run: { ...snapshot, status: 'completed', touchedFiles: Array.from(new Set([...(snapshot.touchedFiles || []), ...(ev.run.touchedFiles || [])])) },
          currentRound: cp.currentRound,
          projectPath: cp.projectPath || options.projectPath,
          status: 'completed',
          completedAgentIds: Array.from(new Set([...cp.completedAgentIds, ...targetAgentIds])),
          failedAgentIds: [],
          cancelledByUser: false,
          completedFiles: Array.from(new Set([...ctx.completedFiles, ...(ev.run.touchedFiles || [])])),
          pendingAgentIds: [],
          resumedFromCheckpointId: cp.id,
          resumeCount: ctx.resumeCount,
        });
      }
      yield ev;
    }
  }

  /** Fase 14: recolección común para preview de diff y aplicación revisada. */
  private collectRunApplyFiles(options: {
    runId: string;
    sessionId?: string;
    projectPath?: string;
    projectId?: string;
    ownerUid?: string;
  }) {
    const requestedOwner = options.ownerUid?.trim();
    const listScope = requestedOwner && requestedOwner !== '*' ? requestedOwner : '*';
    const sessions = this.studioStore.listGlobalSessions(listScope);
    let targetSessionId = options.sessionId?.trim() || '';
    let targetRun: GlobalChatRun | undefined;
    let targetOwnerUid = requestedOwner && requestedOwner !== '*' ? requestedOwner : 'local';

    if (targetSessionId) {
      const sess = this.studioStore.getGlobalSession(targetSessionId, listScope);
      if (sess) {
        targetOwnerUid = sess.ownerUid || targetOwnerUid;
        targetRun = sess.runs.find((r) => r.id === options.runId);
      }
    }
    if (!targetRun) {
      for (const s of sessions) {
        const found = s.runs.find((r) => r.id === options.runId);
        if (found) {
          targetSessionId = s.id;
          targetOwnerUid = s.ownerUid || targetOwnerUid;
          targetRun = found;
          break;
        }
      }
    }
    if (!targetRun) {
      const activeCtrl = this.activeRuns.get(options.runId);
      if (
        activeCtrl &&
        (!requestedOwner ||
          requestedOwner === '*' ||
          requestedOwner === 'local' ||
          activeCtrl.ownerUid === requestedOwner)
      ) {
        targetRun = activeCtrl.run;
        targetSessionId = activeCtrl.run.sessionId;
        targetOwnerUid = activeCtrl.ownerUid;
      }
    }
    if (!targetRun) {
      throw new Error('No se encontró la ejecución de Chat Global solicitada.');
    }

    const effOwnerUid =
      requestedOwner && requestedOwner !== '*' ? requestedOwner : targetOwnerUid;

    const sessionRecord = targetSessionId
      ? this.studioStore.getGlobalSession(targetSessionId, effOwnerUid)
      : undefined;
    const requestedProjectId = options.projectId?.trim() || '';
    const requestedProjectPath = options.projectPath?.trim() || '';
    if (
      sessionRecord?.projectId &&
      requestedProjectId &&
      sessionRecord.projectId !== requestedProjectId
    ) {
      throw new Error(
        `Conflicto de aislamiento: la sesión "${targetSessionId}" está vinculada al proyecto "${sessionRecord.projectId}" y no a "${requestedProjectId}".`
      );
    }

    // Never fall back silently to an unrelated active project when applying run code (§2).
    let resolvedProject = '';
    if (requestedProjectId && typeof this.workspace.verifyProjectIdentity === 'function') {
      const verified = this.workspace.verifyProjectIdentity(
        requestedProjectId,
        requestedProjectPath || undefined,
        effOwnerUid,
        { requireWritable: true }
      );
      resolvedProject = verified.path;
    } else if (requestedProjectPath) {
      resolvedProject = this.workspace.authorizeProject(requestedProjectPath, effOwnerUid);
    } else if (targetRun.projectPath) {
      resolvedProject = this.workspace.authorizeProject(targetRun.projectPath, effOwnerUid);
    } else {
      resolvedProject = this.workspace.createSandboxProject(
        `minato-app-${Date.now().toString().slice(-4)}`,
        effOwnerUid
      );
    }

    const folderSet = new Set<string>();
    const fileMap = new Map<
      string,
      { path: string; action: 'create' | 'modify' | 'delete'; content: string }
    >();

    const roleOrder: Record<string, number> = {
      analyst: 1,
      documenter: 2,
      researcher: 3,
      auditor: 4,
      custom: 5,
      creative: 6,
      architect: 7,
      designer: 8,
      developer: 9,
    };

    const roundsToScan = [...(targetRun.rounds || [])].reverse();
    for (const round of roundsToScan) {
      // Fase 30: un agente blocked puede traer código usable; entra como
      // respaldo (completed manda) y sigue pasando por diff/aprobación.
      const completed = (round.executions || [])
        .filter((e) => (e.status === 'completed' || e.status === 'blocked') && e.output.trim())
        .sort((a, b) => (a.status === 'blocked' ? 0 : 1) - (b.status === 'blocked' ? 0 : 1))
        .sort((a, b) => (roleOrder[a.role] || 0) - (roleOrder[b.role] || 0));
      for (const ex of completed) {
        const parsed = extractMinatoActions(ex.output, true);
        if (!parsed) continue;
        for (const f of parsed.folders) folderSet.add(f);
        for (const file of parsed.files) {
          fileMap.set(file.path, file);
        }
      }
      if (fileMap.size > 0) break;
    }

    if (targetRun.finalSynthesis?.trim()) {
      const synthParsed = extractMinatoActions(targetRun.finalSynthesis, true);
      if (synthParsed) {
        for (const f of synthParsed.folders) folderSet.add(f);
        for (const file of synthParsed.files) {
          if (!fileMap.has(file.path)) {
            fileMap.set(file.path, file);
          }
        }
      }
    }

    if (fileMap.size === 0) {
      throw new Error(
        'No se detectaron bloques de código con archivos aplicables en esta ejecución. Pide a los agentes que incluyan el código completo de index.html / archivos o activa "Escribir en Live Studio" antes de ejecutar.'
      );
    }
    return {
      targetRun,
      targetSessionId,
      targetOwnerUid,
      effOwnerUid,
      requestedProjectId,
      resolvedProject,
      folderSet,
      fileMap,
    };
  }

  /**
   * Fase 14: diff por archivo ANTES de aplicar. No escribe nada; devuelve
   * hash de contenido para ligar la aceptación a lo revisado.
   */
  previewRunCodeToWorkspace(options: {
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
  } {
    const ctx = this.collectRunApplyFiles(options);
    const files = Array.from(ctx.fileMap.values()).map((fileItem) => {
      const protectedCheck = checkProtectedRepairPath(fileItem.path, ctx.resolvedProject);
      let exists = false;
      let current = '';
      try {
        const target = this.workspace.safePath(
          fileItem.path,
          ctx.resolvedProject,
          false,
          ctx.effOwnerUid
        );
        exists = fs.existsSync(target) && fs.statSync(target).isFile();
        if (exists) current = this.workspace.readFile(fileItem.path, ctx.resolvedProject, ctx.effOwnerUid);
      } catch {
        exists = false;
      }
      const proposed = fileItem.action === 'delete' ? '' : fileItem.content;
      return {
        path: fileItem.path,
        action: fileItem.action,
        exists,
        diff: createTwoFilesPatch(
          `a/${fileItem.path}`,
          `b/${fileItem.path}`,
          current,
          proposed,
          exists ? 'actual' : 'nuevo',
          fileItem.action === 'delete' ? 'eliminado' : 'propuesto'
        ),
        contentHash: sha256OfContent(`${fileItem.action}\n${fileItem.path}\n${proposed}`),
        blockedReason: protectedCheck.blocked
          ? protectedCheck.reason || 'Ruta protegida.'
          : fileItem.action !== 'delete' && isBogusIdentifierFilename(fileItem.path)
            ? 'Nombre de archivo inválido.'
            : undefined,
      };
    });
    return { projectPath: ctx.resolvedProject, files };
  }

  applyRunCodeToWorkspace(options: {
    runId: string;
    sessionId?: string;
    projectPath?: string;
    projectId?: string;
    ownerUid?: string;
    /**
     * Fase 14: solo se aplica lo aceptado tras revisar el diff, ligado por
     * hash al contenido revisado. Sin esta lista no se aplica nada.
     */
    acceptedFiles?: Array<{
      path: string;
      contentHash: string;
      deleteConfirmed?: boolean;
    }>;
  }): {
    appliedFiles: string[];
    skippedFiles: Array<{ path: string; reason: string }>;
    projectPath: string;
    run: GlobalChatRun;
  } {
    if (!options.acceptedFiles || options.acceptedFiles.length === 0) {
      throw new Error(
        'Fase 14: aplicar desde Chat Global requiere revisar el diff y aceptar archivos; no se aplica nada a ciegas.'
      );
    }
    const {
      targetRun,
      targetSessionId,
      targetOwnerUid,
      effOwnerUid,
      requestedProjectId,
      resolvedProject,
      folderSet,
      fileMap,
    } = this.collectRunApplyFiles(options);
    const acceptedByPath = new Map(options.acceptedFiles.map((a) => [a.path, a]));
    const skippedFiles: Array<{ path: string; reason: string }> = [];

    const resolvedProjectId =
      requestedProjectId ||
      this.workspace.getProjectRecord(resolvedProject, effOwnerUid)?.projectId;

    for (const folder of folderSet) {
      try {
        this.workspace.safePath(folder, resolvedProject, false, effOwnerUid);
        const full = path.resolve(
          resolvedProject,
          ...folder.split(/[\\/]+/).filter(Boolean)
        );
        if (!fs.existsSync(full)) {
          this.workspace.createFolder(folder, true, resolvedProject, {
            agentId: 'orchestrator',
            agentName: 'Chat Global',
            summary: `Carpeta creada desde Chat Global: ${folder}`,
            projectId: resolvedProjectId,
            sessionId: targetSessionId,
            runId: targetRun.id,
            executionId: targetRun.id,
            source: 'chat_global',
          }, effOwnerUid);
        }
      } catch {
        // skip invalid folder paths safely
      }
    }

    const appliedFiles: string[] = [];
    for (const fileItem of fileMap.values()) {
      // Fase 14: solo lo aceptado en la revisión de diff, con el mismo hash.
      const accepted = acceptedByPath.get(fileItem.path);
      if (!accepted) {
        skippedFiles.push({ path: fileItem.path, reason: 'No aceptado en la revisión de diff.' });
        continue;
      }
      const expectedHash = sha256OfContent(
        `${fileItem.action}\n${fileItem.path}\n${fileItem.action === 'delete' ? '' : fileItem.content}`
      );
      if (accepted.contentHash !== expectedHash) {
        skippedFiles.push({
          path: fileItem.path,
          reason: 'El contenido cambió desde la revisión del diff (hash distinto); vuelve a revisar.',
        });
        continue;
      }
      const protectedCheck = checkProtectedRepairPath(fileItem.path, resolvedProject);
      if (protectedCheck.blocked) {
        skippedFiles.push({
          path: fileItem.path,
          reason: protectedCheck.reason || 'Ruta protegida bloqueada.',
        });
        continue;
      }
      if (fileItem.action === 'delete' && accepted.deleteConfirmed !== true) {
        skippedFiles.push({
          path: fileItem.path,
          reason: 'El borrado requiere confirmación separada.',
        });
        continue;
      }
      if (fileItem.action !== 'delete' && isBogusIdentifierFilename(fileItem.path)) {
        skippedFiles.push({ path: fileItem.path, reason: 'Nombre de archivo inválido.' });
        continue;
      }
      const target = this.workspace.safePath(fileItem.path, resolvedProject, false, effOwnerUid);
      const exists = fs.existsSync(target) && fs.statSync(target).isFile();
      if (fileItem.action === 'delete') {
        if (exists) {
          this.workspace.deleteEntry(
            fileItem.path,
            true,
            resolvedProject,
            {
              agentId: 'orchestrator',
              agentName: 'Chat Global',
              summary: `Eliminado desde Chat Global: ${fileItem.path}`,
              projectId: resolvedProjectId,
              sessionId: targetSessionId,
              runId: targetRun.id,
              executionId: targetRun.id,
              source: 'chat_global',
            },
            effOwnerUid
          );
          appliedFiles.push(fileItem.path);
        }
        continue;
      }
      if (
        isStandaloneEllipsisPlaceholder(fileItem.content) ||
        detectPlaceholderOrStubContent(fileItem.path, fileItem.content).isPlaceholder
      ) {
        skippedFiles.push({ path: fileItem.path, reason: 'Contenido placeholder/truncado bloqueado.' });
        continue;
      }
      if (/\.json$/i.test(fileItem.path)) {
        const jsonCheck = validateJsonContent(fileItem.path, fileItem.content);
        if (!jsonCheck.valid) {
          skippedFiles.push({ path: fileItem.path, reason: `JSON inválido: ${jsonCheck.error || 'sin detalle'}` });
          continue;
        }
      }
      const reactDomFixed = normalizeReactDomForFile(fileItem.path, fileItem.content).code;
      const normalizedContent = /\.(?:jsx?|mjs|tsx?|mts)$/i.test(fileItem.path)
        ? normalizeBrokenMainRouterProvider(reactDomFixed).code
        : reactDomFixed;
      if (exists) {
        this.workspace.saveFile(
          fileItem.path,
          normalizedContent,
          true,
          resolvedProject,
          {
            agentId: 'orchestrator',
            agentName: 'Chat Global',
            summary: `Aplicado desde Chat Global: ${fileItem.path}`,
            projectId: resolvedProjectId,
            sessionId: targetSessionId,
            runId: targetRun.id,
            executionId: targetRun.id,
            source: 'chat_global',
          },
          effOwnerUid
        );
      } else {
        this.workspace.createFile(
          fileItem.path,
          normalizedContent,
          true,
          resolvedProject,
          {
            agentId: 'orchestrator',
            agentName: 'Chat Global',
            summary: `Creado desde Chat Global: ${fileItem.path}`,
            projectId: resolvedProjectId,
            sessionId: targetSessionId,
            runId: targetRun.id,
            executionId: targetRun.id,
            source: 'chat_global',
          },
          effOwnerUid
        );
      }
      appliedFiles.push(fileItem.path);
    }

    if (appliedFiles.length > 0) {
      this.workspace.emitActivity(
        {
          type: 'preview',
          projectId: resolvedProjectId,
          projectPath: resolvedProject,
          sessionId: targetSessionId,
          runId: targetRun.id,
          executionId: targetRun.id,
          source: 'chat_global',
          agentId: 'orchestrator',
          agentName: 'Chat Global',
          status: 'ok',
          message: `Vista previa actualizada tras aplicar ${appliedFiles.length} archivo(s) desde Chat Global.`,
        },
        effOwnerUid
      );
    }

    const mergedTouched = Array.from(
      new Set([...(targetRun.touchedFiles || []), ...appliedFiles])
    );
    const updatedRun: GlobalChatRun = {
      ...targetRun,
      touchedFiles: mergedTouched,
    };
    if (targetSessionId) {
      this.studioStore.saveGlobalSessionRun(targetSessionId, updatedRun, targetOwnerUid);
    }

    return {
      appliedFiles,
      skippedFiles,
      projectPath: resolvedProject,
      run: updatedRun,
    };
  }

  findRun(runId: string, ownerUid?: string): GlobalChatRun | undefined {
    const active = this.activeRuns.get(runId);
    if (active) {
      if (!ownerUid || ownerUid === '*' || active.ownerUid === ownerUid) {
        return active.run;
      }
      return undefined;
    }
    const listScope = ownerUid && ownerUid !== '*' ? ownerUid : '*';
    for (const s of this.studioStore.listGlobalSessions(listScope)) {
      const found = (s.runs || []).find((r) => r.id === runId);
      if (found) return found;
    }
    return undefined;
  }

  generateExecutionReport(
    runId: string,
    format: 'json' | 'markdown' | 'html' = 'markdown',
    ownerUid?: string
  ): { filename: string; mimeType: string; content: string } {
    const run = this.findRun(runId, ownerUid);
    if (!run) {
      throw new Error(`No se encontró la ejecución ${runId}.`);
    }
    const busMessages = this.engineering
      ? this.engineering.bus.listForRun(runId)
      : this.messageBus.listForRun(runId);
    const telemetry = run.telemetry || this.getRunTelemetry(runId, ownerUid) || null;

    const reportPayload = {
      generatedAt: new Date().toISOString(),
      runId: run.id,
      sessionId: run.sessionId,
      status: run.status,
      mode: run.mode,
      coordinationMode: run.coordinationMode,
      routingProfile: run.engineering?.routingProfile || 'balanced',
      instruction: run.instruction,
      durationMs: telemetry?.project.durationMs ?? run.durationMs ?? null,
      orchestrator: {
        provider: run.orchestratorProvider,
        model: run.orchestratorModel,
      },
      phasesCompleted: run.engineering?.phasesCompleted || [],
      consensus: run.engineering?.consensus || null,
      touchedFiles: run.touchedFiles || [],
      usageTotals: run.usageTotals || null,
      telemetry,
      rounds: (run.rounds || []).map((r) => ({
        roundNumber: r.roundNumber,
        contradictions: r.contradictions,
        executions: r.executions.map((e) => ({
          executionId: e.executionId,
          agentId: e.agentId,
          agentName: e.agentName,
          role: e.role,
          providerName: e.providerName,
          modelId: e.modelId,
          status: e.status,
          durationMs: e.durationMs,
          waitMs: e.waitMs,
          processingMs: e.processingMs,
          modelCallMs: e.modelCallMs,
          retryMs: e.retryMs,
          toolchainMs: e.toolchainMs,
          error: e.error,
          touchedFiles: e.touchedFiles || [],
          usage: e.usage || null,
        })),
      })),
      busMessagesCount: busMessages.length,
      finalSynthesis: run.finalSynthesis,
    };

    if (format === 'json') {
      return {
        filename: `minato-run-${runId}.json`,
        mimeType: 'application/json; charset=utf-8',
        content: JSON.stringify(reportPayload, null, 2),
      };
    }

    const telemetrySections: string[] = [];
    if (telemetry) {
      telemetrySections.push(
        ``,
        `## Cronometría Global del Proyecto`,
        `- **Proyecto:** ${telemetry.project.projectName}`,
        `- **Inicio:** ${telemetry.project.startedAt}`,
        `- **Finalización:** ${telemetry.project.finishedAt || 'En curso'}`,
        `- **Duración total real:** ${telemetry.project.durationMs} ms`,
        `- **Trabajo acumulado de agentes:** ${telemetry.project.summedAgentWorkMs} ms (factor de paralelismo: ${telemetry.project.parallelismFactor}x)`,
        ``,
        `## Etapas de Orquestación (1–8)`,
        `| Etapa | Estado | Inicio | Finalización | Duración |`,
        `|---|---|---|---|---|`,
        ...telemetry.stages.map(
          (st) =>
            `| ${st.label} | ${st.status} | ${st.startedAt || '-'} | ${st.finishedAt || '-'} | ${st.durationMs} ms |`
        ),
        ``,
        `## Cronometraje por Agente`,
        `| Agente | Execution ID | Inicio | Finalización | Duración | Proceso | Espera | Modelo | Reintentos | Estado |`,
        `|---|---|---|---|---|---|---|---|---|---|`,
        ...telemetry.agents.map(
          (a) =>
            `| ${a.agentName} | ${a.executionId} | ${a.startedAt || '-'} | ${a.finishedAt || '-'} | ${a.durationMs} ms | ${a.processingMs} ms | ${a.waitMs} ms | ${a.modelCallMs} ms | ${a.retryMs} ms | ${a.finalStatus} |`
        ),
        ``,
        `## Cronometraje de Tareas`,
        ...(telemetry.tasks.length > 0
          ? [
              `| Agente | Tarea | Categoría | Etapa | Duración | Estado | Caché |`,
              `|---|---|---|---|---|---|---|`,
              ...telemetry.tasks.map(
                (t) =>
                  `| ${t.agentName} | ${t.name} | ${t.category} | ${t.stageId} | ${t.durationMs} ms | ${t.status} | ${t.cacheHit ? 'HIT' : '-'} |`
              ),
            ]
          : ['- Sin subtareas registradas.']),
        ``,
        `## Esperas y Bloqueos`,
        ...(telemetry.waits.length > 0
          ? [
              `| Agente en espera | Bloqueado por | Tipo | Motivo | Duración |`,
              `|---|---|---|---|---|`,
              ...telemetry.waits.map(
                (w) =>
                  `| ${w.agentName} | ${w.blockingAgentId || w.waitingOnAgentIds.join(', ') || '-'} | ${w.necessary ? 'Necesaria' : 'Evitable'} | ${w.reason} | ${w.durationMs} ms |`
              ),
            ]
          : ['- Sin bloqueos ni esperas registradas.']),
        ``,
        `## Cronometraje de Errores y Recuperación`,
        ...(telemetry.errors.length > 0
          ? [
              `| Error ID | Ocurrido | Agente | Tarea | Tipo | Etapa | Intentos | Recuperación | Total resolución | Estado |`,
              `|---|---|---|---|---|---|---|---|---|---|`,
              ...telemetry.errors.map(
                (er) =>
                  `| ${er.errorId} | ${er.occurredAt} | ${er.agentName} | ${er.relatedTask} | ${er.errorType} | ${er.stageLabel} | ${er.attempts} | ${er.recoveryDurationMs} ms | ${er.totalToResolveMs} ms | ${er.outcome} |`
              ),
            ]
          : ['- 0 errores registrados durante la ejecución.']),
        ``,
        `## Cuellos de Botella y Rendimiento`,
        `- **Agente más rápido:** ${telemetry.performance.fastestAgent ? `${telemetry.performance.fastestAgent.agentName} (${telemetry.performance.fastestAgent.durationMs} ms)` : 'N/D'}`,
        `- **Agente más lento:** ${telemetry.performance.slowestAgent ? `${telemetry.performance.slowestAgent.agentName} (${telemetry.performance.slowestAgent.durationMs} ms)` : 'N/D'}`,
        `- **Etapa más lenta:** ${telemetry.performance.slowestStage ? `${telemetry.performance.slowestStage.label} (${telemetry.performance.slowestStage.durationMs} ms)` : 'N/D'}`,
        `- **Agente con mayor espera:** ${telemetry.performance.mostBlockedAgent ? `${telemetry.performance.mostBlockedAgent.agentName} (${telemetry.performance.mostBlockedAgent.waitMs} ms)` : 'Ninguno'}`,
        `- **Aciertos de caché compartida:** ${telemetry.performance.sharedCacheHits}`,
        ...(telemetry.performance.bottlenecks.length > 0
          ? telemetry.performance.bottlenecks.map((b) => `- ${b}`)
          : ['- Sin cuellos de botella críticos detectados.'])
      );
    }

    const mdLines: string[] = [
      `# Informe de Ejecución — MINATO ENGINEERING CORE`,
      ``,
      `- **Run ID:** \`${run.id}\``,
      `- **Estado:** ${run.status}`,
      `- **Modo:** ${run.mode} (${run.coordinationMode || 'auto'} · perfil ${run.engineering?.routingProfile || 'balanced'})`,
      `- **Orquestador:** ${run.orchestratorProvider} / ${run.orchestratorModel}`,
      `- **Fases completadas:** ${(run.engineering?.phasesCompleted || []).join(' → ') || 'N/D'}`,
      `- **Consenso:** ${run.engineering?.consensus ? `${run.engineering.consensus.status} (${Math.round(run.engineering.consensus.agreementScore * 100)}%)` : 'No evaluado'}`,
      ...telemetrySections,
      ``,
      `## Objetivo`,
      run.instruction,
      ``,
      `## Participación de Agentes`,
      ...reportPayload.rounds.flatMap((r) => [
        `### Ronda ${r.roundNumber}`,
        ...r.executions.map(
          (e) =>
            `- **${e.agentName}** (${e.role}) — \`${e.providerName}/${e.modelId}\` · **${e.status}** · ${e.durationMs ?? 0}ms${e.error ? ` · Error: ${e.error}` : ''}`
        ),
        ...(r.contradictions.length > 0
          ? [`- Contradicciones: ${r.contradictions.join(' | ')}`]
          : []),
      ]),
      ``,
      `## Archivos Tocados`,
      ...(reportPayload.touchedFiles.length > 0
        ? reportPayload.touchedFiles.map((f) => `- \`${f}\``)
        : ['- Ningún archivo modificado directamente.']),
      ``,
      `## Síntesis Final`,
      run.finalSynthesis || '_Sin síntesis generada._',
    ];

    if (format === 'markdown') {
      return {
        filename: `minato-run-${runId}.md`,
        mimeType: 'text/markdown; charset=utf-8',
        content: mdLines.join('\n'),
      };
    }

    const escapeHtml = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Informe ${escapeHtml(run.id)}</title><style>body{font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;max-width:920px;margin:32px auto;padding:0 20px;line-height:1.5}pre{background:#18181b;padding:12px;border-radius:8px;overflow:auto}</style></head><body><h1>MINATO ENGINEERING CORE — ${escapeHtml(run.id)}</h1><p><strong>Estado:</strong> ${escapeHtml(run.status)} | <strong>Consenso:</strong> ${escapeHtml(run.engineering?.consensus?.status || 'N/D')}</p><pre>${escapeHtml(mdLines.join('\n'))}</pre></body></html>`;
    return {
      filename: `minato-run-${runId}.html`,
      mimeType: 'text/html; charset=utf-8',
      content: html,
    };
  }}
