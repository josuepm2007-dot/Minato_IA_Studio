import { FolderPlus, X, FolderOpen, Search, AlertTriangle, Sparkles } from 'lucide-react';
import React from 'react';
import type { ProjectRecord, GlobalSessionProjectBindingMode } from '../../types';

export interface NewProjectModalProps {
  newProjectModalOpen: boolean;
  setNewProjectModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  clarificationPendingInstruction: string | null;
  instruction: string;
  inferSmartProjectDraftFromPrompt: (rawPrompt: string) => { name: string; description: string; projectType: "web" | "api" | "backend" | "fullstack" | "script" | "agent" | "library"; techStack: string; };
  setNewProjectNameDraft: React.Dispatch<React.SetStateAction<string>>;
  newProjectNameDraft: string;
  newProjectTypeDraft: "web" | "api" | "backend" | "fullstack" | "script" | "agent" | "library" | "other";
  setNewProjectTypeDraft: React.Dispatch<React.SetStateAction<"web" | "api" | "backend" | "fullstack" | "script" | "agent" | "library" | "other">>;
  newProjectStackDraft: string;
  setNewProjectStackDraft: React.Dispatch<React.SetStateAction<string>>;
  newProjectDescDraft: string;
  setNewProjectDescDraft: React.Dispatch<React.SetStateAction<string>>;
  creatingProjectBusy: boolean;
  creatingProjectStep: string;
  creatingProjectError: string;
  createdProjectBackupRetryId: string;
  handleRetryProjectBackup: () => Promise<void>;
  handleConfirmCreateNewProject: (autoExecutePending?: boolean) => Promise<void>;
}

export function NewProjectModal({ newProjectModalOpen, setNewProjectModalOpen, clarificationPendingInstruction, instruction, inferSmartProjectDraftFromPrompt, setNewProjectNameDraft, newProjectNameDraft, newProjectTypeDraft, setNewProjectTypeDraft, newProjectStackDraft, setNewProjectStackDraft, newProjectDescDraft, setNewProjectDescDraft, creatingProjectBusy, creatingProjectStep, creatingProjectError, createdProjectBackupRetryId, handleRetryProjectBackup, handleConfirmCreateNewProject }: NewProjectModalProps) {
  return (
    <>
      {/* Modal 1: Nuevo proyecto */}
      {newProjectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="surface-panel w-full max-w-lg rounded-2xl border border-cyan-500/35 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus size={18} className="text-cyan-400" />
                <h3 className="font-display text-[15px] font-semibold text-slate-100">
                  Nuevo proyecto aislado
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNewProjectModalOpen(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X size={16} />
              </button>
            </div>
            <p className="mb-4 text-[12px] text-slate-400">
              Crea una sesión independiente, un workspace propio, un identificador único y respaldo automático en GitHub privado sin tocar proyectos existentes.
            </p>
            <div className="space-y-3.5 text-[12.5px]">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="block font-medium text-slate-300">
                    Nombre del nuevo proyecto *
                  </label>
                  {(clarificationPendingInstruction || instruction.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        const d = inferSmartProjectDraftFromPrompt(
                          clarificationPendingInstruction || instruction
                        );
                        setNewProjectNameDraft(d.name);
                      }}
                      className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 hover:underline"
                    >
                      Detectar del texto de Chat Global
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={newProjectNameDraft}
                  onChange={(e) => setNewProjectNameDraft(e.target.value.toUpperCase())}
                  placeholder="Ej. NOVA TASK, FINOVA DASHBOARD..."
                  className="field-input w-full border-cyan-400/45 bg-slate-950/80 px-4 py-3 font-display text-xl font-extrabold uppercase tracking-wider text-cyan-200 placeholder:text-sm placeholder:font-normal placeholder:normal-case placeholder:tracking-normal sm:text-2xl"
                />
                {newProjectNameDraft.trim() && (
                  <p className="mt-1.5 truncate font-mono text-[11px] text-slate-400">
                    Identificador legible: <span className="font-semibold text-cyan-300">{newProjectNameDraft.trim().toUpperCase()}</span>
                  </p>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-300">
                    Tipo de proyecto
                  </label>
                  <select
                    value={newProjectTypeDraft}
                    onChange={(e) =>
                      setNewProjectTypeDraft(
                        e.target.value as typeof newProjectTypeDraft
                      )
                    }
                    className="field-input w-full py-2"
                  >
                    <option value="web">Aplicación Web</option>
                    <option value="fullstack">Full-Stack</option>
                    <option value="backend">Backend</option>
                    <option value="api">API / Microservicio</option>
                    <option value="script">CLI / Script</option>
                    <option value="library">Librería / SDK</option>
                    <option value="agent">Agente / Automatización</option>
                    <option value="other">Otro</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-300">
                    Stack tecnológico
                  </label>
                  <input
                    type="text"
                    value={newProjectStackDraft}
                    onChange={(e) => setNewProjectStackDraft(e.target.value)}
                    placeholder="React, TypeScript, Vite"
                    className="field-input w-full py-2"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-300">
                  Descripción / objetivo inicial
                </label>
                <textarea
                  rows={3}
                  value={newProjectDescDraft}
                  onChange={(e) => setNewProjectDescDraft(e.target.value)}
                  placeholder="Describe brevemente el propósito de este proyecto independiente..."
                  className="field-input w-full resize-none py-2"
                />
              </div>
            </div>
            {/* Fase 14.5: paso actual y error visible; nunca «Creando…» eterno. */}
            {creatingProjectBusy && creatingProjectStep && (
              <p className="mt-4 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-[12px] text-cyan-200">
                {creatingProjectStep}
              </p>
            )}
            {!creatingProjectBusy && creatingProjectError && (
              <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                <p>{creatingProjectError}</p>
                {createdProjectBackupRetryId && (
                  <button
                    type="button"
                    onClick={() => void handleRetryProjectBackup()}
                    className="btn-base mt-2 px-3 py-1 text-[12px]"
                  >
                    Reintentar respaldo
                  </button>
                )}
              </div>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={creatingProjectBusy}
                onClick={() => setNewProjectModalOpen(false)}
                className="btn-base px-3 py-1.5 text-[12px]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={creatingProjectBusy || !newProjectNameDraft.trim()}
                onClick={() =>
                  handleConfirmCreateNewProject(Boolean(clarificationPendingInstruction))
                }
                className="btn-base btn-primary px-4 py-1.5 text-[12px]"
              >
                {creatingProjectBusy
                  ? creatingProjectStep || 'Creando…'
                  : clarificationPendingInstruction
                    ? 'Crear proyecto y ejecutar'
                    : 'Crear proyecto independiente'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export interface SelectProjectModalProps {
  selectProjectModalOpen: boolean;
  setSelectProjectModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  selectProjectSearch: string;
  setSelectProjectSearch: React.Dispatch<React.SetStateAction<string>>;
  selectableProjects: ProjectRecord[];
  boundProjectId: string;
  selectingProjectBusy: boolean;
  handleSelectProjectForUpdate: (target: ProjectRecord) => Promise<void>;
}

export function SelectProjectModal({ selectProjectModalOpen, setSelectProjectModalOpen, selectProjectSearch, setSelectProjectSearch, selectableProjects, boundProjectId, selectingProjectBusy, handleSelectProjectForUpdate }: SelectProjectModalProps) {
  return (
    <>
      {/* Modal 2: Actualizar proyecto */}
      {selectProjectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="surface-panel w-full max-w-xl rounded-2xl border border-violet-500/35 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderOpen size={18} className="text-violet-400" />
                <h3 className="font-display text-[15px] font-semibold text-slate-100">
                  Actualizar proyecto existente
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectProjectModalOpen(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X size={16} />
              </button>
            </div>
            <p className="mb-3 text-[12px] text-slate-400">
              Selecciona explícitamente el proyecto que deseas modificar. Se cargarán su estructura, archivos y versiones previas sin crear un proyecto duplicado.
            </p>
            <div className="relative mb-3">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                type="text"
                value={selectProjectSearch}
                onChange={(e) => setSelectProjectSearch(e.target.value)}
                placeholder="Buscar por nombre o projectId..."
                className="field-input w-full py-2 pl-9 text-[12.5px]"
              />
            </div>
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {selectableProjects
                .filter((p) => {
                  const q = selectProjectSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    p.name.toLowerCase().includes(q) ||
                    p.projectId.toLowerCase().includes(q)
                  );
                })
                .map((proj) => {
                  const isCurrent = proj.projectId === boundProjectId;
                  return (
                    <button
                      key={proj.projectId}
                      type="button"
                      disabled={selectingProjectBusy}
                      onClick={() => handleSelectProjectForUpdate(proj)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        isCurrent
                          ? 'border-emerald-500/45 bg-emerald-500/10'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:border-violet-400/50 hover:bg-violet-500/10'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-slate-100">
                            {proj.name}
                          </span>
                          {isCurrent && (
                            <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                              Vinculado
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[11px] text-slate-400">
                          {proj.projectId} · {proj.fileCount ?? 0} arch. · {proj.versionCount ?? 1} ver. · {proj.status}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11.5px] font-medium text-violet-300">
                        Seleccionar →
                      </span>
                    </button>
                  );
                })}
              {selectableProjects.length === 0 && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 text-center text-[12px] text-slate-400">
                  No hay proyectos registrados todavía. Usa «Nuevo proyecto» para crear el primero.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export interface ClarificationModalProps {
  clarificationPendingInstruction: string | null;
  newProjectModalOpen: boolean;
  selectProjectModalOpen: boolean;
  inferSmartProjectDraftFromPrompt: (rawPrompt: string) => { name: string; description: string; projectType: "web" | "api" | "backend" | "fullstack" | "script" | "agent" | "library"; techStack: string; };
  setClarificationPendingInstruction: React.Dispatch<React.SetStateAction<string | null>>;
  selectableProjects: ProjectRecord[];
  universalQuickCreating: boolean;
  running: boolean;
  handleUniversalOneClickCreate: (pendingPrompt: string) => Promise<void>;
  handleOpenNewProjectModal: (prefillInstruction?: string | undefined) => void;
  handleOpenSelectProjectModal: (pendingText?: string | undefined) => void;
  handleRunGlobalChat: (options?: { reducedContext?: boolean | undefined; instructionOverride?: string | undefined; forceStandaloneQuery?: boolean | undefined; overrideBinding?: { sessionId: string; projectId?: string | undefined; projectPath?: string | undefined; projectName?: string | undefined; operationIntent: GlobalSessionProjectBindingMode; } | undefined; } | undefined) => Promise<void>;
}

export function ClarificationModal({ clarificationPendingInstruction, newProjectModalOpen, selectProjectModalOpen, inferSmartProjectDraftFromPrompt, setClarificationPendingInstruction, selectableProjects, universalQuickCreating, running, handleUniversalOneClickCreate, handleOpenNewProjectModal, handleOpenSelectProjectModal, handleRunGlobalChat }: ClarificationModalProps) {
  return (
    <>
      {/* Modal 3: Aclaración cuando no hay proyecto seleccionado */}
      {clarificationPendingInstruction &&
        !newProjectModalOpen &&
        !selectProjectModalOpen && (() => {
          const suggestedFromPrompt = inferSmartProjectDraftFromPrompt(
            clarificationPendingInstruction
          );
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
              <div className="surface-panel w-full max-w-xl rounded-2xl border border-amber-500/35 p-6 shadow-2xl">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle size={20} className="shrink-0 text-amber-400" />
                    <h3 className="font-display text-[16px] font-semibold text-slate-100">
                      Selecciona el destino en Chat Global
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setClarificationPendingInstruction(null)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
                    title="Cerrar"
                  >
                    <X size={16} />
                  </button>
                </div>

                <p className="mb-4 text-[13px] leading-relaxed text-slate-300">
                  No hay ningún proyecto seleccionado en esta sesión. Para proteger tus{' '}
                  {selectableProjects.length > 0 ? (
                    <span className="font-semibold text-amber-200">
                      {selectableProjects.length} proyecto(s) existente(s)
                    </span>
                  ) : (
                    'proyectos existentes'
                  )}
                  , Chat Global nunca asume automáticamente el último proyecto usado.
                </p>

                <div className="mb-4 rounded-xl border border-cyan-500/30 bg-cyan-950/25 px-4 py-3">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-cyan-400/90">
                    Nombre detectado desde tu petición en Chat Global
                  </div>
                  <div className="mt-1 break-words font-display text-xl font-extrabold uppercase tracking-wider text-cyan-100 sm:text-2xl">
                    {suggestedFromPrompt.name}
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  <button
                    type="button"
                    disabled={universalQuickCreating || running}
                    onClick={() =>
                      void handleUniversalOneClickCreate(clarificationPendingInstruction)
                    }
                    className="btn-base !h-auto w-full !justify-start !whitespace-normal rounded-xl border-emerald-500/50 bg-emerald-500/15 px-4 py-3.5 text-left text-emerald-100 hover:bg-emerald-500/25"
                  >
                    <Sparkles size={18} className="mt-0.5 shrink-0 text-emerald-300" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold leading-snug text-emerald-100">
                        {universalQuickCreating
                          ? 'Iniciando creación universal…'
                          : 'Creación universal automática (1 clic):'}{' '}
                        <span className="font-display font-extrabold uppercase tracking-wide text-white">
                          {suggestedFromPrompt.name}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11.5px] font-normal leading-snug text-emerald-200/80">
                        MINATO crea el proyecto aislado, selecciona agentes/rutas/Skills, construye, valida, repara y sincroniza Live Studio automáticamente.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleOpenNewProjectModal(clarificationPendingInstruction)
                    }
                    className="btn-base !h-auto w-full !justify-start !whitespace-normal rounded-xl border-cyan-500/45 bg-cyan-500/15 px-4 py-3.5 text-left text-cyan-100 hover:bg-cyan-500/25"
                  >
                    <FolderPlus size={18} className="mt-0.5 shrink-0 text-cyan-300" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold leading-snug text-cyan-100">
                        Personalizar y crear «Nuevo proyecto» independiente:{' '}
                        <span className="font-display font-extrabold uppercase tracking-wide text-white">
                          {suggestedFromPrompt.name}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11.5px] font-normal leading-snug text-cyan-200/75">
                        Ajusta nombre, stack o descripción antes de aislar el workspace.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleOpenSelectProjectModal(clarificationPendingInstruction)
                    }
                    className="btn-base !h-auto w-full !justify-start !whitespace-normal rounded-xl border-violet-500/45 bg-violet-500/15 px-4 py-3.5 text-left text-violet-100 hover:bg-violet-500/25"
                  >
                    <FolderOpen size={18} className="mt-0.5 shrink-0 text-violet-300" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold leading-snug text-violet-100">
                        Seleccionar proyecto existente («Actualizar proyecto»)
                      </div>
                      <div className="mt-0.5 text-[11.5px] font-normal leading-snug text-violet-200/75">
                        Elige explícitamente qué proyecto modificar conservando sus versiones previas.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const pending = clarificationPendingInstruction;
                      setClarificationPendingInstruction(null);
                      handleRunGlobalChat({
                        instructionOverride: pending,
                        forceStandaloneQuery: true,
                      });
                    }}
                    className="btn-base !h-auto w-full !justify-start !whitespace-normal rounded-xl border-slate-700/80 bg-slate-900/60 px-4 py-3 text-left text-slate-300 hover:border-slate-500/70 hover:text-slate-100"
                  >
                    <Sparkles size={16} className="mt-0.5 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-medium leading-snug">
                        Ejecutar solo como consulta independiente
                      </div>
                      <div className="mt-0.5 text-[11px] font-normal leading-snug text-slate-400">
                        Responde en el chat sin leer ni modificar archivos de ningún proyecto.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setClarificationPendingInstruction(null)}
                    className="btn-base w-full rounded-xl py-2.5 text-[12.5px] text-slate-400 hover:text-slate-200"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </>
  );
}
