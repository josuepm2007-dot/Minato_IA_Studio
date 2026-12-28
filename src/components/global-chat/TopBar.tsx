import { FolderPlus, RotateCcw, FolderOpen, Lock, Network, Plus, Trash2, Brain, Code2, Sliders, Loader2, Play, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { GlobalChatMode, RoutingProfile, WorkflowId, GlobalSessionProjectBindingMode, GlobalSession, CoordinationMode, WorkflowDefinition } from '../../types';
import React from 'react';

export interface TopBarProjectRowProps {
  running: boolean;
  creatingProjectBusy: boolean;
  handleOpenNewProjectModal: (prefillInstruction?: string | undefined) => void;
  resettingSessionBusy: boolean;
  handleResetGlobalChat: () => Promise<void>;
  selectingProjectBusy: boolean;
  handleOpenSelectProjectModal: (pendingText?: string | undefined) => void;
  boundProjectId: string;
  boundProjectPath: string;
  boundProjectName: string;
  projectBindingMode: GlobalSessionProjectBindingMode;
  activeSession: GlobalSession | null;
}

export function TopBarProjectRow({ running, creatingProjectBusy, handleOpenNewProjectModal, resettingSessionBusy, handleResetGlobalChat, selectingProjectBusy, handleOpenSelectProjectModal, boundProjectId, boundProjectPath, boundProjectName, projectBindingMode, activeSession }: TopBarProjectRowProps) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={running || creatingProjectBusy}
          onClick={() => handleOpenNewProjectModal()}
          className="btn-base shrink-0 border-cyan-500/40 bg-cyan-500/12 py-1 text-[12px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
          title="Crear un nuevo proyecto aislado con su propia sesión, workspace y respaldo en GitHub"
        >
          <FolderPlus size={13} />
          <span>Nuevo proyecto</span>
        </button>
        <button
          type="button"
          disabled={resettingSessionBusy}
          onClick={handleResetGlobalChat}
          className="btn-base shrink-0 border-amber-500/35 bg-amber-500/10 py-1 text-[12px] font-semibold text-amber-200 hover:bg-amber-500/20"
          title="Limpiar historial operativo y contexto temporal de esta sesión sin borrar proyectos ni respaldos"
        >
          <RotateCcw size={13} />
          <span>{resettingSessionBusy ? 'Reiniciando...' : 'Reiniciar Chat Global'}</span>
        </button>
        <button
          type="button"
          disabled={running || selectingProjectBusy}
          onClick={() => handleOpenSelectProjectModal()}
          className="btn-base shrink-0 border-violet-500/40 bg-violet-500/12 py-1 text-[12px] font-semibold text-violet-200 hover:bg-violet-500/20"
          title="Seleccionar explícitamente un proyecto existente para cargarlo y actualizarlo sin crear otro"
        >
          <FolderOpen size={13} />
          <span>Actualizar proyecto</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
        <div
          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 ${
            boundProjectId || boundProjectPath
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
          }`}
          title={
            boundProjectId
              ? `Proyecto vinculado: ${boundProjectName} (${boundProjectId})`
              : 'Ningún proyecto seleccionado en Chat Global'
          }
        >
          <Lock size={12} className="shrink-0" />
          <span className="font-semibold">
            {boundProjectName || 'Sin proyecto seleccionado'}
          </span>
          {boundProjectId && (
            <span className="font-mono text-[10.5px] text-emerald-300/80">
              {boundProjectId}
            </span>
          )}
          <span className="border-l border-current/25 pl-1.5 text-[10px] uppercase tracking-wide opacity-80">
            {projectBindingMode === 'new_project'
              ? 'Nuevo'
              : projectBindingMode === 'update_project'
                ? 'Actualizar'
                : 'Sin vincular'}
          </span>
        </div>

        {activeSession && (
          <div
            className="flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1 text-slate-300"
            title={`Sesión activa: ${activeSession.title} (${activeSession.id})`}
          >
            <Network size={12} className="shrink-0 text-violet-400" />
            <span className="max-w-[150px] truncate font-medium">
              {activeSession.title}
            </span>
            <span className="font-mono text-[10.5px] text-slate-500">
              {activeSession.id}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export interface TopBarSessionRowProps {
  activeSession: GlobalSession | null;
  running: boolean;
  sessions: GlobalSession[];
  handleSelectSession: (session: GlobalSession) => void;
  handleCreateSession: () => Promise<void>;
  handleDeleteSession: () => Promise<void>;
  setCoordinationMode: React.Dispatch<React.SetStateAction<CoordinationMode>>;
  coordinationMode: CoordinationMode;
  mode: GlobalChatMode;
  setMode: React.Dispatch<React.SetStateAction<GlobalChatMode>>;
  allowWorkspaceWrite: boolean;
  setAllowWorkspaceWrite: React.Dispatch<React.SetStateAction<boolean>>;
  setManualReadOnlyLock: React.Dispatch<React.SetStateAction<boolean>>;
  allowPaid: boolean;
  setAllowPaid: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenMemoryManager: (targetProjectPath?: string | undefined) => void;
  boundProjectPath: string;
  onOpenLiveStudio: ((projectPath?: string | undefined) => void | Promise<void>) | undefined;
  resolvedRunProjectPath: string;
  setShowAdvancedControls: React.Dispatch<React.SetStateAction<boolean>>;
  showAdvancedControls: boolean;
}

export function TopBarSessionRow({ activeSession, running, sessions, handleSelectSession, handleCreateSession, handleDeleteSession, setCoordinationMode, coordinationMode, mode, setMode, allowWorkspaceWrite, setAllowWorkspaceWrite, setManualReadOnlyLock, allowPaid, setAllowPaid, onOpenMemoryManager, boundProjectPath, onOpenLiveStudio, resolvedRunProjectPath, setShowAdvancedControls, showAdvancedControls }: TopBarSessionRowProps) {
  return (
    <>
      {/* Row 2: Session Switcher & Orchestration Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select
            value={activeSession?.id || ''}
            disabled={running}
            onChange={(e) => {
              const found = sessions.find((s) => s.id === e.target.value);
              if (found) handleSelectSession(found);
            }}
            aria-label="Sesión global"
            className="field-input max-w-[260px] py-1 text-[12.5px]"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
                {s.projectId ? ` [${s.projectId}]` : ''} ({s.runs.length} ejec.)
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={running}
            onClick={handleCreateSession}
            className="btn-base shrink-0 py-1 text-[12px] text-cyan-300"
            title="Crear una sesión limpia sin proyecto vinculado"
          >
            <Plus size={13} />
            <span>Nueva sesión</span>
          </button>
          <button
            type="button"
            disabled={running || sessions.length <= 1}
            onClick={handleDeleteSession}
            title="Eliminar sesión global"
            className="btn-base btn-danger shrink-0 py-1 text-[12px]"
          >
            <Trash2 size={12} />
          </button>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12px]">
          {/* MODO AUTOMÁTICO vs MODO MANUAL */}
          <div
            className="flex shrink-0 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5 text-[11.5px]"
            role="group"
            aria-label="Modo de asignación de modelos"
          >
            <button
              type="button"
              disabled={running}
              onClick={() => setCoordinationMode('auto')}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                coordinationMode === 'auto'
                  ? 'border border-violet-400/40 bg-violet-500/25 text-violet-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Smart Model Router elige modelos y proveedores óptimos según especialidad, cuotas y diversidad"
            >
              Auto
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => setCoordinationMode('manual')}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                coordinationMode === 'manual'
                  ? 'border border-amber-400/35 bg-amber-500/20 text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Respetar exactamente los proveedores, modelos, tareas y permisos definidos por ti"
            >
              Manual
            </button>
          </div>

          <select
            value={mode}
            disabled={running}
            onChange={(e) => setMode(e.target.value as GlobalChatMode)}
            aria-label="Modo de coordinación"
            className="field-input py-1 text-[12px]"
          >
            <option value="parallel">Paralelo (1 ronda)</option>
            <option value="rounds">Debate / Rondas</option>
            <option value="review">Revisión cruzada</option>
          </select>

          <label
            className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] transition-colors ${
              allowWorkspaceWrite
                ? 'border-cyan-500/40 bg-cyan-500/12 text-cyan-200'
                : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-slate-400'
            }`}
            title="Permite escribir archivos dentro del proyecto vinculado a esta sesión"
          >
            <input
              type="checkbox"
              checked={allowWorkspaceWrite}
              disabled={running}
              onChange={(e) => {
                const next = e.target.checked;
                setAllowWorkspaceWrite(next);
                setManualReadOnlyLock(!next);
              }}
              className="h-3.5 w-3.5 accent-cyan-400"
            />
            <span>Auto-proyecto</span>
          </label>

          <label className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1 text-[11.5px] text-slate-300">
            <input
              type="checkbox"
              checked={!allowPaid}
              disabled={running}
              onChange={(e) => setAllowPaid(!e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-400"
            />
            <span>Solo gratis</span>
          </label>

          <button
            type="button"
            onClick={() => onOpenMemoryManager(boundProjectPath || undefined)}
            className="btn-base shrink-0 py-1 text-[12px] text-cyan-300"
          >
            <Brain size={13} />
            <span>Memoria</span>
          </button>

          {onOpenLiveStudio && (
            <button
              type="button"
              onClick={() => onOpenLiveStudio(resolvedRunProjectPath || undefined)}
              className="btn-base shrink-0 py-1 text-[12px] text-violet-300"
            >
              <Code2 size={13} />
              <span>Live Studio</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowAdvancedControls((v) => !v)}
            className={`btn-base shrink-0 py-1 text-[11.5px] ${
              showAdvancedControls
                ? 'border-violet-400/50 bg-violet-500/20 text-violet-100'
                : 'text-slate-300'
            }`}
            title="Mostrar u ocultar controles avanzados (rondas, perfil de routing, workflows, orquestador, Gates, Audit)"
          >
            <Sliders size={12} />
            <span>{showAdvancedControls ? 'Ocultar' : 'Avanzado'}</span>
          </button>
        </div>
      </div>
    </>
  );
}

export interface AdvancedControlsRestProps {
  routingProfile: RoutingProfile;
  running: boolean;
  setRoutingProfile: React.Dispatch<React.SetStateAction<RoutingProfile>>;
  workflowCatalog: WorkflowDefinition[];
  selectedWorkflowId: "" | WorkflowId;
  opsBusy: boolean;
  setSelectedWorkflowId: React.Dispatch<React.SetStateAction<"" | WorkflowId>>;
  setMode: React.Dispatch<React.SetStateAction<GlobalChatMode>>;
  instruction: string;
  handleInstructionChange: (nextValue: string) => void;
  onStatusMessage: (msg: string) => void;
  handleRunInlineWorkflow: () => Promise<void>;
  orchestratorProvider: string;
  setOrchestratorProvider: React.Dispatch<React.SetStateAction<string>>;
  availableProviders: string[];
  handleQuickQualityGates: () => Promise<void>;
  handleQuickSecurityAudit: () => Promise<void>;
}

export function AdvancedControlsRest({ routingProfile, running, setRoutingProfile, workflowCatalog, selectedWorkflowId, opsBusy, setSelectedWorkflowId, setMode, instruction, handleInstructionChange, onStatusMessage, handleRunInlineWorkflow, orchestratorProvider, setOrchestratorProvider, availableProviders, handleQuickQualityGates, handleQuickSecurityAudit }: AdvancedControlsRestProps) {
  return (
    <>
      <select
        value={routingProfile}
        disabled={running}
        onChange={(e) => setRoutingProfile(e.target.value as RoutingProfile)}
        aria-label="Perfil de routing"
        className="field-input py-1 text-[12px]"
        title="Perfil de enrutamiento para Smart Model Router"
      >
        <option value="balanced">Perfil: Balanceado</option>
        <option value="fast">Perfil: Rápido</option>
        <option value="coding">Perfil: Coding</option>
        <option value="deep_reasoning">Perfil: Deep Reasoning</option>
        <option value="research">Perfil: Investigación</option>
        <option value="security">Perfil: Seguridad</option>
        <option value="budget">Perfil: Bajo Costo</option>
        <option value="free_only">Perfil: Solo Gratis</option>
      </select>

      {workflowCatalog.length > 0 && (
        <div className="flex items-center gap-1">
          <select
            value={selectedWorkflowId}
            disabled={running || opsBusy}
            onChange={(e) => {
              const id = e.target.value as WorkflowId | '';
              setSelectedWorkflowId(id);
              const wf = workflowCatalog.find((w) => w.id === id);
              if (!wf) return;
              setMode(wf.defaultMode);
              setRoutingProfile(wf.recommendedRoutingProfile);
              if (!instruction.trim()) {
                handleInstructionChange(
                  `[Workflow /${wf.id}] ${wf.name}: ${wf.description}`
                );
              }
              onStatusMessage(`Plantilla de workflow /${wf.id} cargada`);
            }}
            aria-label="Cargar workflow"
            className="field-input py-1 text-[12px]"
          >
            <option value="">Workflows (15)...</option>
            {workflowCatalog.map((wf) => (
              <option key={wf.id} value={wf.id}>
                /{wf.id} · {wf.name}
              </option>
            ))}
          </select>
          {selectedWorkflowId && (
            <button
              type="button"
              disabled={running || opsBusy}
              onClick={handleRunInlineWorkflow}
              className="btn-base px-2 py-1 text-[11.5px] text-cyan-300"
              title="Ejecutar workflow seleccionado en MINATO ENGINEERING CORE"
            >
              {opsBusy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
              <span>Run</span>
            </button>
          )}
        </div>
      )}

      <select
        value={orchestratorProvider}
        disabled={running}
        onChange={(e) => setOrchestratorProvider(e.target.value)}
        aria-label="Proveedor orquestador"
        className="field-input py-1 text-[12px]"
        title="Proveedor que planifica y sintetiza"
      >
        {availableProviders.length === 0 ? (
          <option value="">Sin orquestador</option>
        ) : (
          availableProviders.map((p) => (
            <option key={p} value={p}>
              Orquestador: {p}
            </option>
          ))
        )}
      </select>

      <button
        type="button"
        disabled={opsBusy}
        onClick={handleQuickQualityGates}
        className="btn-base shrink-0 py-1 text-[11.5px] text-emerald-300"
        title="Ejecutar Quality Gates sobre el proyecto activo"
      >
        <CheckCircle2 size={12} />
        <span>Gates</span>
      </button>
      <button
        type="button"
        disabled={opsBusy}
        onClick={handleQuickSecurityAudit}
        className="btn-base shrink-0 py-1 text-[11.5px] text-amber-300"
        title="Ejecutar Auditoría de Seguridad estática"
      >
        <ShieldCheck size={12} />
        <span>Audit</span>
      </button>
    </>
  );
}

export interface InlineOpsResultBannerProps {
  inlineOpsResult: { title: string; summary: string; ok: boolean; } | null;
  setInlineOpsResult: React.Dispatch<React.SetStateAction<{ title: string; summary: string; ok: boolean; } | null>>;
}

export function InlineOpsResultBanner({ inlineOpsResult, setInlineOpsResult }: InlineOpsResultBannerProps) {
  return (
    <>
      {inlineOpsResult && (
        <div
          className={`mx-5 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] ${
            inlineOpsResult.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
          }`}
        >
          <div>
            <span className="font-mono font-semibold">{inlineOpsResult.title}</span>
            <span className="ml-2 text-slate-300">{inlineOpsResult.summary}</span>
          </div>
          <button
            type="button"
            onClick={() => setInlineOpsResult(null)}
            className="text-[11px] text-slate-400 hover:text-slate-200"
          >
            Ocultar
          </button>
        </div>
      )}
    </>
  );
}
