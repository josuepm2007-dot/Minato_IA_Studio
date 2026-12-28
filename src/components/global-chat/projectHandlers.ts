import type { GlobalSession, ProjectRecord, ProjectContinuityMemory, ProjectContinuityVerificationReport, GlobalChatMode, GlobalSessionProjectBindingMode } from '../../types';
import { apiFetch, readJsonResponse } from '../../utils/http';
import React from 'react';

export function inferSmartProjectDraftFromPrompt(rawPrompt: string) {
  const text = String(rawPrompt || '').trim();
  const stripAccentsLocal = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  const extractExplicitName = (src: string): string => {
    const quoted = src.match(
      /\b(?:llamad[oa]|con\s+nombre|nombre|named|called|titulad[oa]|bautizad[oa])\b\s*(?:[:=]|es|is)?\s*["«'“]([^"»'”\r\n]{2,42})["»'”]/i
    );
    if (quoted?.[1]) return quoted[1].trim();
    const unquoted = src.match(
      /\b(?:llamad[oa]|con\s+nombre|nombre|named|called|titulad[oa]|bautizad[oa])\b\s*(?:[:=]|es|is)?\s*([A-Za-z0-9ÁÉÍÓÚáéíóúÑñ][A-Za-z0-9ÁÉÍÓÚáéíóúÑñ\s._-]{1,40})/i
    );
    if (unquoted?.[1]) {
      return unquoted[1]
        .split(
          /[.,;:\r\n]|(?:\s+(?:con|para|que|y|en|donde|sobre|usando|utilizando|using|with|for|that|which|featuring)\b)/i
        )[0]
        .trim();
    }
    return '';
  };

  const STOP_WORDS = new Set([
    'crea', 'crear', 'construye', 'construir', 'desarrolla', 'desarrollar',
    'genera', 'generar', 'implementa', 'implementar', 'disena', 'diseña',
    'programa', 'haz', 'hacer', 'quiero', 'necesito', 'una', 'uno', 'unas',
    'unos', 'un', 'el', 'la', 'los', 'las', 'de', 'del', 'con', 'para',
    'que', 'por', 'en', 'y', 'o', 'a', 'al', 'sobre', 'desde', 'cero',
    'nuevo', 'nueva', 'aplicacion', 'app', 'pagina', 'web', 'sitio',
    'sistema', 'plataforma', 'proyecto', 'completa', 'completo', 'moderna',
    'moderno', 'basica', 'basico', 'simple', 'profesional', 'avanzada',
    'avanzado', 'herramienta', 'the', 'and', 'with', 'for', 'from',
    'scratch', 'build', 'create', 'develop', 'new', 'make', 'my', 'mi',
    'tu', 'su', 'llamada', 'llamado', 'nombre',
  ]);

  const explicit = extractExplicitName(text);
  let generatedName = explicit;
  if (!generatedName && text) {
    const cleanedLead = text
      .replace(
        /^(?:por\s+favor\s+)?(?:crea|construye|desarrolla|implementa|genera|dise[ñn]a|haz|build|create|develop)\s+(?:una|uno|unas|unos|un|el|la|los|las|nueva|nuevo|an|a)?\s*/i,
        ''
      )
      .trim();
    const keywords = stripAccentsLocal(cleanedLead)
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

    if (keywords.length >= 2) {
      generatedName = keywords.slice(0, 3).join(' ');
    } else if (keywords.length === 1) {
      generatedName = `${keywords[0]} STUDIO`;
    } else {
      generatedName = cleanedLead.split(/[.,;:\r\n]/)[0].slice(0, 32).trim();
    }
  }

  const upperName = (generatedName || 'NUEVO PROYECTO')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 42)
    .toUpperCase();

  let inferredType:
    | 'web'
    | 'fullstack'
    | 'backend'
    | 'api'
    | 'script'
    | 'agent'
    | 'library'
    | 'other' = 'web';
  if (/\b(full[\s-]?stack|saas|crm|erp|base\s+de\s+datos|frontend\s+y\s+backend)\b/i.test(text)) {
    inferredType = 'fullstack';
  } else if (/\b(api\s+rest|endpoint|graphql|microservicio)\b/i.test(text)) {
    inferredType = 'api';
  } else if (/\b(backend|servidor|worker)\b/i.test(text)) {
    inferredType = 'backend';
  } else if (/\b(cli|script|scraper|automatizaci[oó]n)\b/i.test(text)) {
    inferredType = 'script';
  } else if (/\b(librer[ií]a|library|sdk|paquete)\b/i.test(text)) {
    inferredType = 'library';
  } else if (/\b(agente\s+ia|chatbot|llm|rag)\b/i.test(text)) {
    inferredType = 'agent';
  }

  const stack: string[] = [];
  const addStack = (label: string) => {
    if (!stack.includes(label)) stack.push(label);
  };
  if (/\breact\b/i.test(text)) addStack('React');
  if (/\btypescript|\bts\b/i.test(text)) addStack('TypeScript');
  if (/\bvite\b/i.test(text)) addStack('Vite');
  if (/\btailwind\b/i.test(text)) addStack('Tailwind CSS');
  if (/\bexpress\b/i.test(text)) addStack('Express');
  if (/\bnode/i.test(text)) addStack('Node.js');
  if (/\bpython|fastapi|django|flask\b/i.test(text)) addStack('Python');
  if (stack.length === 0) {
    stack.push('React', 'TypeScript', 'Vite', 'Tailwind CSS');
  }

  return {
    name: upperName,
    description: text ? text.slice(0, 260) : '',
    projectType: inferredType,
    techStack: stack.join(', '),
  };
}

export interface ProjectHandlersDeps {
  running: boolean;
  autoBusy: "plan" | "execute" | "approve" | null;
  invalidateAutonomousPlan: (clearApprovalResult?: boolean) => void;
  setServerCanonicalProjectRoot: React.Dispatch<React.SetStateAction<string>>;
  setAutoError: React.Dispatch<React.SetStateAction<string>>;
  setActiveSessionId: React.Dispatch<React.SetStateAction<string>>;
  setMode: React.Dispatch<React.SetStateAction<GlobalChatMode>>;
  setMaxRounds: React.Dispatch<React.SetStateAction<number>>;
  setSelectedAgentIds: React.Dispatch<React.SetStateAction<string[]>>;
  clearOperationalUiState: (clearInput?: boolean) => void;
  setSelectedHistoryRunId: React.Dispatch<React.SetStateAction<string>>;
  setLoadedProjectInfo: React.Dispatch<React.SetStateAction<{ projectId: string; name: string; fileCount: number; versionCount: number; } | null>>;
  onPrompt: (title: string, message: string, defaultValue?: string | undefined) => Promise<string | null>;
  sessions: GlobalSession[];
  mode: GlobalChatMode;
  maxRounds: number;
  allowPaid: boolean;
  selectedAgentIds: string[];
  onRefreshSessions: () => Promise<void>;
  onAlert: (title: string, message: string) => Promise<void>;
  instruction: string;
  setNewProjectNameDraft: React.Dispatch<React.SetStateAction<string>>;
  setNewProjectDescDraft: React.Dispatch<React.SetStateAction<string>>;
  setNewProjectTypeDraft: React.Dispatch<React.SetStateAction<"web" | "api" | "backend" | "fullstack" | "script" | "agent" | "library" | "other">>;
  setNewProjectStackDraft: React.Dispatch<React.SetStateAction<string>>;
  setNewProjectModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  newProjectNameDraft: string;
  setCreatingProjectBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setCreatingProjectStep: React.Dispatch<React.SetStateAction<string>>;
  setCreatingProjectError: React.Dispatch<React.SetStateAction<string>>;
  setCreatedProjectBackupRetryId: React.Dispatch<React.SetStateAction<string>>;
  createdProjectBackupRetryId: string;
  newProjectStackDraft: string;
  newProjectDescDraft: string;
  newProjectTypeDraft: "web" | "api" | "backend" | "fullstack" | "script" | "agent" | "library" | "other";
  onSyncProjectUpsert: ((project: ProjectRecord) => Promise<unknown>) | undefined;
  onRefreshWorkspace: (() => Promise<void>) | undefined;
  onRefreshTasks: () => Promise<void>;
  activeSessionIdRef: React.RefObject<string>;
  setProjectContinuity: React.Dispatch<React.SetStateAction<ProjectContinuityMemory | null>>;
  setAllowWorkspaceWrite: React.Dispatch<React.SetStateAction<boolean>>;
  setManualReadOnlyLock: React.Dispatch<React.SetStateAction<boolean>>;
  clarificationPendingInstruction: string | null;
  setClarificationPendingInstruction: React.Dispatch<React.SetStateAction<string | null>>;
  onStatusMessage: (msg: string) => void;
  handleRunGlobalChat: (options?: { reducedContext?: boolean | undefined; instructionOverride?: string | undefined; forceStandaloneQuery?: boolean | undefined; overrideBinding?: { sessionId: string; projectId?: string | undefined; projectPath?: string | undefined; projectName?: string | undefined; operationIntent: GlobalSessionProjectBindingMode; } | undefined; } | undefined) => Promise<void>;
  resettingSessionBusy: boolean;
  activeSession: GlobalSession | null;
  setResettingSessionBusy: React.Dispatch<React.SetStateAction<boolean>>;
  onConfirm: (title: string, message: string, variant?: "warning" | "info" | "danger" | undefined) => Promise<boolean>;
  abortRef: React.RefObject<AbortController | null>;
  userCancelledRef: React.RefObject<boolean>;
  setRunning: React.Dispatch<React.SetStateAction<boolean>>;
  setPaused: React.Dispatch<React.SetStateAction<boolean>>;
  onBusyChange: (busy: boolean) => void;
  setSelectProjectSearch: React.Dispatch<React.SetStateAction<string>>;
  setSelectProjectModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  selectingProjectBusy: boolean;
  boundProjectId: string;
  boundProjectName: string;
  setSelectingProjectBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setContinuityIntegrity: React.Dispatch<React.SetStateAction<ProjectContinuityVerificationReport | null>>;
  universalQuickCreating: boolean;
  setUniversalQuickCreating: React.Dispatch<React.SetStateAction<boolean>>;
  continuityBusy: boolean;
  setContinuityBusy: React.Dispatch<React.SetStateAction<boolean>>;
  boundProjectPath: string;
  projectContinuity: ProjectContinuityMemory | null;
}

export function createProjectHandlers(deps: ProjectHandlersDeps) {
  const { running, autoBusy, invalidateAutonomousPlan, setServerCanonicalProjectRoot, setAutoError, setActiveSessionId, setMode, setMaxRounds, setSelectedAgentIds, clearOperationalUiState, setSelectedHistoryRunId, setLoadedProjectInfo, onPrompt, sessions, mode, maxRounds, allowPaid, selectedAgentIds, onRefreshSessions, onAlert, instruction, setNewProjectNameDraft, setNewProjectDescDraft, setNewProjectTypeDraft, setNewProjectStackDraft, setNewProjectModalOpen, newProjectNameDraft, setCreatingProjectBusy, setCreatingProjectStep, setCreatingProjectError, setCreatedProjectBackupRetryId, createdProjectBackupRetryId, newProjectStackDraft, newProjectDescDraft, newProjectTypeDraft, onSyncProjectUpsert, onRefreshWorkspace, onRefreshTasks, activeSessionIdRef, setProjectContinuity, setAllowWorkspaceWrite, setManualReadOnlyLock, clarificationPendingInstruction, setClarificationPendingInstruction, onStatusMessage, handleRunGlobalChat, resettingSessionBusy, activeSession, setResettingSessionBusy, onConfirm, abortRef, userCancelledRef, setRunning, setPaused, onBusyChange, setSelectProjectSearch, setSelectProjectModalOpen, selectingProjectBusy, boundProjectId, boundProjectName, setSelectingProjectBusy, setContinuityIntegrity, universalQuickCreating, setUniversalQuickCreating, continuityBusy, setContinuityBusy, boundProjectPath, projectContinuity } = deps;
  const handleSelectSession = (session: GlobalSession) => {
    if (running || autoBusy !== null) return;
    invalidateAutonomousPlan(true);
    setServerCanonicalProjectRoot('');
    setAutoError('');
    setActiveSessionId(session.id);
    setMode(session.mode);
    setMaxRounds(session.maxRounds);
    if (session.selectedAgentIds.length > 0) {
      setSelectedAgentIds(session.selectedAgentIds);
    }
    clearOperationalUiState(false);
    setSelectedHistoryRunId(session.runs[0]?.id || '');
    setLoadedProjectInfo(null);
  };

  const handleCreateSession = async () => {
    const title = await onPrompt(
      'Nueva sesión de Chat Global',
      'Nombre de la sala operativa multiagente (inicia aislada sin proyecto previo):',
      `Operación ${sessions.length + 1}`
    );
    if (!title || !title.trim()) return;
    try {
      const res = await apiFetch('/api/global-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          projectPath: '',
          projectBindingMode: 'unselected',
          mode,
          maxRounds,
          freeModeOnly: !allowPaid,
          selectedAgentIds,
        }),
      });
      const data = await readJsonResponse<{ session: GlobalSession }>(
        res,
        'No se pudo crear la sesión global.'
      );
      await onRefreshSessions();
      invalidateAutonomousPlan(true);
      setServerCanonicalProjectRoot('');
      setActiveSessionId(data.session.id);
      clearOperationalUiState(false);
      setLoadedProjectInfo(null);
    } catch (err: unknown) {
      await onAlert('Chat Global', err instanceof Error ? err.message : String(err));
    }
  };


  const handleOpenNewProjectModal = (prefillInstruction?: string) => {
    if (running) return;
    const baseText = (prefillInstruction || instruction || '').trim();
    const draft = inferSmartProjectDraftFromPrompt(baseText);
    setNewProjectNameDraft(baseText ? draft.name : '');
    setNewProjectDescDraft(draft.description);
    setNewProjectTypeDraft(draft.projectType);
    setNewProjectStackDraft(draft.techStack);
    setNewProjectModalOpen(true);
  };

  const handleConfirmCreateNewProject = async (autoExecutePending = false) => {
    const cleanName = newProjectNameDraft.trim();
    if (!cleanName) {
      await onAlert('Nuevo proyecto', 'Ingresa un nombre válido para el nuevo proyecto.');
      return;
    }
    setCreatingProjectBusy(true);
    setCreatingProjectError('');
    setCreatedProjectBackupRetryId('');
    setCreatingProjectStep('Creando workspace…');
    // Fase 14.5: paso visible y timeout de cliente. El servidor limita
    // el respaldo a 15s; aquí nunca se espera para siempre.
    const stepTimer = window.setTimeout(() => {
      setCreatingProjectStep('Workspace creado. Respaldo en GitHub (máx. 15 s)…');
    }, 1500);
    const abort = new AbortController();
    const abortTimer = window.setTimeout(() => abort.abort(), 45_000);
    try {
      const techStack = newProjectStackDraft
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch('/api/global-chat/new-project', {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          description: newProjectDescDraft.trim() || undefined,
          goal: newProjectDescDraft.trim() || undefined,
          projectType: newProjectTypeDraft,
          techStack: techStack.length > 0 ? techStack : undefined,
          mode,
          maxRounds,
          freeModeOnly: !allowPaid,
          selectedAgentIds,
        }),
      });
      const data = await readJsonResponse<{
        project: ProjectRecord;
        session: GlobalSession;
        continuity?: ProjectContinuityMemory | null;
        backup?: { ok: boolean; timedOut?: boolean; error?: string } | null;
      }>(res, 'No se pudo crear el nuevo proyecto.');

      if (onSyncProjectUpsert) {
        onSyncProjectUpsert(data.project).catch(() => {});
      }
      await Promise.all([
        onRefreshSessions(),
        onRefreshWorkspace ? onRefreshWorkspace() : Promise.resolve(),
        onRefreshTasks(),
      ]);
      invalidateAutonomousPlan(true);
      setServerCanonicalProjectRoot('');
      setActiveSessionId(data.session.id);
      activeSessionIdRef.current = data.session.id;
      clearOperationalUiState(false);
      setProjectContinuity(data.continuity || null);
      setLoadedProjectInfo({
        projectId: data.project.projectId,
        name: data.project.name,
        fileCount: data.project.fileCount || 0,
        versionCount: data.project.versionCount || 1,
      });
      setAllowWorkspaceWrite(true);
      setManualReadOnlyLock(false);
      if (data.backup && !data.backup.ok) {
        // Proyecto local creado; solo falló/venció el respaldo.
        setCreatingProjectError(
          `Proyecto «${data.project.name}» creado en local. ${data.backup.error || 'El respaldo en GitHub no se completó; quedó en cola.'}`
        );
        setCreatedProjectBackupRetryId(data.project.projectId);
        onStatusMessage(
          `Proyecto "${data.project.name}" creado en local; respaldo pendiente de reintento`
        );
        return;
      }
      setNewProjectModalOpen(false);
      const pendingText = clarificationPendingInstruction;
      setClarificationPendingInstruction(null);
      onStatusMessage(
        `Proyecto "${data.project.name}" (${data.project.projectId}) creado en sesión independiente`
      );
      if (autoExecutePending && pendingText) {
        await handleRunGlobalChat({
          overrideBinding: {
            sessionId: data.session.id,
            projectId: data.project.projectId,
            projectPath: data.project.path,
            projectName: data.project.name,
            operationIntent: 'new_project',
          },
          instructionOverride: pendingText,
        });
      }
    } catch (err: unknown) {
      const aborted =
        (err instanceof DOMException && err.name === 'AbortError') || abort.signal.aborted;
      setCreatingProjectError(
        aborted
          ? 'La creación tardó más de 45 s y se dejó de esperar. Revisa la lista de proyectos: el workspace puede haberse creado en local; si existe, ábrelo y reintenta el respaldo desde ahí.'
          : err instanceof Error
            ? err.message
            : String(err)
      );
    } finally {
      window.clearTimeout(stepTimer);
      window.clearTimeout(abortTimer);
      setCreatingProjectStep('');
      setCreatingProjectBusy(false);
    }
  };

  const handleRetryProjectBackup = async () => {
    setCreatingProjectBusy(true);
    setCreatingProjectStep('Reintentando respaldo en GitHub (máx. 15 s)…');
    try {
      const projectId = createdProjectBackupRetryId || boundProjectId;
      if (!projectId) throw new Error('No hay proyecto cargado para reintentar el respaldo.');
      const res = await apiFetch(
        `/api/global-chat/projects/${encodeURIComponent(projectId)}/backup-retry`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
      );
      const data = await readJsonResponse<{
        ok: boolean;
        backup?: { ok: boolean; error?: string };
      }>(res, 'No se pudo reintentar el respaldo.');
      if (data.backup?.ok) {
        setCreatingProjectError('');
        setCreatedProjectBackupRetryId('');
        setNewProjectModalOpen(false);
        onStatusMessage('Respaldo en GitHub completado');
      } else {
        setCreatingProjectError(
          data.backup?.error || 'El respaldo sigue sin completarse; quedó en cola.'
        );
      }
    } catch (err: unknown) {
      setCreatingProjectError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingProjectStep('');
      setCreatingProjectBusy(false);
    }
  };

  const handleResetGlobalChat = async () => {
    if (resettingSessionBusy) return;
    const targetSessionId = activeSession?.id || '';
    if (!targetSessionId && !running) {
      clearOperationalUiState(true);
      onStatusMessage('Chat Global reiniciado');
      return;
    }
    setResettingSessionBusy(true);
    try {
      const checkRes = await apiFetch('/api/global-chat/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: targetSessionId,
          confirmPending: false,
        }),
      });
      const checkData = await readJsonResponse<{
        requiresConfirmation?: boolean;
        pendingCount?: number;
        pendingDetails?: {
          activeRuns: number;
          pendingTasks: number;
          pendingCheckpoints: number;
        };
      }>(checkRes, 'Error verificando estado de sesión.');

      if (checkData.requiresConfirmation || running) {
        const d = checkData.pendingDetails;
        const ok = await onConfirm(
          'Reiniciar Chat Global',
          `Existen operaciones pendientes en esta sesión (${d?.activeRuns || (running ? 1 : 0)} ejecución activa, ${d?.pendingTasks || 0} tarea(s), ${d?.pendingCheckpoints || 0} checkpoint(s)).\n\nReiniciar limpiará el historial operativo de esta sesión y cancelará sus tareas pendientes, SIN eliminar proyectos, archivos, versiones ni respaldos. ¿Continuar?`,
          'warning'
        );
        if (!ok) {
          setResettingSessionBusy(false);
          return;
        }
      } else {
        const ok = await onConfirm(
          'Reiniciar Chat Global',
          'Se limpiará el historial operativo, referencias temporales y contexto de ejecución de esta sesión actual. Ningún proyecto, archivo, versión ni respaldo será eliminado.',
          'info'
        );
        if (!ok) {
          setResettingSessionBusy(false);
          return;
        }
      }

      if (abortRef.current) {
        userCancelledRef.current = true;
        abortRef.current.abort();
        abortRef.current = null;
      }

      const resetRes = await apiFetch('/api/global-chat/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: targetSessionId,
          confirmPending: true,
          cancelPendingRuns: true,
        }),
      });
      await readJsonResponse(resetRes, 'No se pudo reiniciar Chat Global.');
      setRunning(false);
      setPaused(false);
      onBusyChange(false);
      clearOperationalUiState(true);
      setLoadedProjectInfo(null);
      await Promise.all([onRefreshSessions(), onRefreshTasks()]);
      onStatusMessage(
        'Chat Global reiniciado. Ningún proyecto, versión ni respaldo fue eliminado.'
      );
    } catch (err: unknown) {
      await onAlert(
        'Reiniciar Chat Global',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setResettingSessionBusy(false);
    }
  };

  const handleOpenSelectProjectModal = (pendingText?: string) => {
    if (running || autoBusy !== null) return;
    if (pendingText) {
      setClarificationPendingInstruction(pendingText);
    }
    setSelectProjectSearch('');
    setSelectProjectModalOpen(true);
  };

  const handleSelectProjectForUpdate = async (target: ProjectRecord) => {
    if (selectingProjectBusy || running || autoBusy !== null) return;
    const switchesProject =
      Boolean(boundProjectId) && boundProjectId !== target.projectId;
    if (switchesProject) {
      const ok = await onConfirm(
        'Cambiar de proyecto en Chat Global',
        `La sesión actual está vinculada a "${boundProjectName || boundProjectId}". Para evitar mezclar historiales o archivos, se abrirá una sesión independiente para actualizar "${target.name}" (${target.projectId}). ¿Continuar?`,
        'info'
      );
      if (!ok) return;
    }
    setSelectingProjectBusy(true);
    try {
      const res = await apiFetch('/api/global-chat/select-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: switchesProject ? undefined : activeSession?.id || undefined,
          projectId: target.projectId,
          projectPath: target.path,
          createNewSession: switchesProject,
          mode,
          maxRounds,
          freeModeOnly: !allowPaid,
          selectedAgentIds,
        }),
      });
      const data = await readJsonResponse<{
        project: ProjectRecord;
        files: Array<{ path: string; size: number }>;
        versions: Array<{ id: string }>;
        session: GlobalSession;
        continuity?: ProjectContinuityMemory | null;
        continuityIntegrity?: ProjectContinuityVerificationReport | null;
      }>(res, 'No se pudo seleccionar el proyecto para actualización.');

      await onRefreshSessions();
      invalidateAutonomousPlan(true);
      setServerCanonicalProjectRoot('');
      setActiveSessionId(data.session.id);
      activeSessionIdRef.current = data.session.id;
      clearOperationalUiState(false);
      setProjectContinuity(data.continuity || null);
      setContinuityIntegrity(data.continuityIntegrity || null);
      setSelectedHistoryRunId(data.session.runs[0]?.id || '');
      setLoadedProjectInfo({
        projectId: data.project.projectId,
        name: data.project.name,
        fileCount: data.files.length,
        versionCount: data.versions.length,
      });
      setAllowWorkspaceWrite(true);
      setManualReadOnlyLock(false);
      setSelectProjectModalOpen(false);
      const pendingText = clarificationPendingInstruction;
      setClarificationPendingInstruction(null);
      onStatusMessage(
        `Proyecto "${data.project.name}" (${data.project.projectId}) cargado: ${data.files.length} archivo(s), ${data.versions.length} versión(es).`
      );
      if (pendingText) {
        await handleRunGlobalChat({
          overrideBinding: {
            sessionId: data.session.id,
            projectId: data.project.projectId,
            projectPath: data.project.path,
            projectName: data.project.name,
            operationIntent: 'update_project',
          },
          instructionOverride: pendingText,
        });
      }
    } catch (err: unknown) {
      await onAlert(
        'Actualizar proyecto',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setSelectingProjectBusy(false);
    }
  };

  const handleUniversalOneClickCreate = async (pendingPrompt: string) => {
    if (universalQuickCreating || running) return;
    const cleanPrompt = pendingPrompt.trim();
    if (!cleanPrompt) return;
    const draft = inferSmartProjectDraftFromPrompt(cleanPrompt);
    setUniversalQuickCreating(true);
    try {
      const techStack = draft.techStack
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch('/api/global-chat/new-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: draft.name,
          description: draft.description || undefined,
          goal: draft.description || undefined,
          projectType: draft.projectType,
          techStack: techStack.length > 0 ? techStack : undefined,
          mode,
          maxRounds,
          freeModeOnly: !allowPaid,
          selectedAgentIds,
        }),
      });
      const data = await readJsonResponse<{
        project: ProjectRecord;
        session: GlobalSession;
        continuity?: ProjectContinuityMemory | null;
      }>(res, 'No se pudo iniciar la creación universal automática.');

      if (onSyncProjectUpsert) {
        onSyncProjectUpsert(data.project).catch(() => {});
      }
      await Promise.all([
        onRefreshSessions(),
        onRefreshWorkspace ? onRefreshWorkspace() : Promise.resolve(),
        onRefreshTasks(),
      ]);
      invalidateAutonomousPlan(true);
      setServerCanonicalProjectRoot('');
      setActiveSessionId(data.session.id);
      activeSessionIdRef.current = data.session.id;
      clearOperationalUiState(false);
      setProjectContinuity(data.continuity || null);
      setLoadedProjectInfo({
        projectId: data.project.projectId,
        name: data.project.name,
        fileCount: data.project.fileCount || 0,
        versionCount: data.project.versionCount || 1,
      });
      setAllowWorkspaceWrite(true);
      setManualReadOnlyLock(false);
      setClarificationPendingInstruction(null);
      onStatusMessage(
        `Creación universal iniciada para "${data.project.name}" (${data.project.projectId})`
      );
      await handleRunGlobalChat({
        overrideBinding: {
          sessionId: data.session.id,
          projectId: data.project.projectId,
          projectPath: data.project.path,
          projectName: data.project.name,
          operationIntent: 'new_project',
        },
        instructionOverride: cleanPrompt,
      });
    } catch (err: unknown) {
      await onAlert(
        'Creación universal',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setUniversalQuickCreating(false);
    }
  };

  const handleVerifyContinuityIntegrity = async () => {
    if (!boundProjectId || continuityBusy) return;
    setContinuityBusy(true);
    try {
      const res = await apiFetch('/api/global-chat/continuity-memory/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession?.id || undefined,
          projectId: boundProjectId,
          projectPath: boundProjectPath || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        integrity?: ProjectContinuityVerificationReport | null;
        continuity?: ProjectContinuityMemory | null;
        error?: string;
      };
      if (data.integrity) {
        setContinuityIntegrity(data.integrity);
      }
      if (data.continuity) {
        setProjectContinuity(data.continuity);
      } else if (data.integrity?.tampered) {
        setProjectContinuity(null);
      }
      onStatusMessage(
        data.integrity?.reason ||
          (res.ok ? 'Integridad SHA-256 verificada' : data.error || 'Error verificando continuidad')
      );
    } catch (err: unknown) {
      await onAlert(
        'Integridad de continuidad',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setContinuityBusy(false);
    }
  };

  const handleResumePendingContinuityWork = async () => {
    if (!boundProjectId || !projectContinuity || running) return;
    const openErrs = projectContinuity.knownErrors
      .filter((e) => e.status === 'open')
      .slice(0, 4);
    const pendingList = projectContinuity.pendingFeatures.slice(0, 4);
    const pendingVals = projectContinuity.validationResults.pendingValidations.slice(0, 4);
    const parts: string[] = [
      `Retoma y continúa el desarrollo de "${projectContinuity.projectIdentity.name}" usando la memoria de continuidad persistida (sin repetir trabajo ya completado).`,
    ];
    if (openErrs.length > 0) {
      parts.push(
        `Errores abiertos a resolver:\n${openErrs.map((e) => `- ${e.file ? `${e.file}: ` : ''}${e.message}`).join('\n')}`
      );
    }
    if (pendingList.length > 0) {
      parts.push(
        `Funcionalidades pendientes:\n${pendingList.map((f) => `- ${f}`).join('\n')}`
      );
    }
    if (pendingVals.length > 0) {
      parts.push(
        `Validaciones pendientes de ejecutar y certificar:\n${pendingVals.map((v) => `- ${v}`).join('\n')}`
      );
    }
    const resumePrompt = parts.join('\n\n');
    setAllowWorkspaceWrite(true);
    setManualReadOnlyLock(false);
    await handleRunGlobalChat({
      overrideBinding: {
        sessionId: activeSession?.id || '',
        projectId: boundProjectId,
        projectPath: boundProjectPath || projectContinuity.canonicalProjectRoot,
        projectName: boundProjectName || projectContinuity.projectIdentity.name,
        operationIntent: 'update_project',
      },
      instructionOverride: resumePrompt,
    });
  };

  const handleDeleteSession = async () => {
    if (!activeSession || sessions.length <= 1) {
      await onAlert(
        'Chat Global',
        'Debe quedar al menos una sesión global activa.'
      );
      return;
    }
    const ok = await onConfirm(
      'Eliminar sesión global',
      `¿Eliminar la sesión "${activeSession.title}" y sus ejecuciones?`,
      'danger'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(
        `/api/global-sessions/${encodeURIComponent(activeSession.id)}`,
        { method: 'DELETE' }
      );
      await readJsonResponse(res, 'Error eliminando sesión.');
      await onRefreshSessions();
    } catch (err: unknown) {
      await onAlert('Chat Global', err instanceof Error ? err.message : String(err));
    }
  };

  return { handleSelectSession, handleCreateSession, handleOpenNewProjectModal, handleConfirmCreateNewProject, handleResetGlobalChat, handleOpenSelectProjectModal, handleSelectProjectForUpdate, handleUniversalOneClickCreate, handleVerifyContinuityIntegrity, handleResumePendingContinuityWork, handleDeleteSession, handleRetryProjectBackup };
}
