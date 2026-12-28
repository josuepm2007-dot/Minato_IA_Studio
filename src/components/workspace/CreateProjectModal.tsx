import type { ProjectType } from '../../types';
import { PROJECT_TYPES } from './projectHelpers';
import { X, FolderPlus } from 'lucide-react';
import type { FormEvent, Dispatch, SetStateAction } from 'react';

interface CreateProjectModalProps {
  createOpen: boolean;
  handleCreateStructuredProject: (e: FormEvent<Element>) => Promise<void>;
  setCreateOpen: Dispatch<SetStateAction<boolean>>;
  newName: string;
  setNewName: Dispatch<SetStateAction<string>>;
  newType: ProjectType;
  setNewType: Dispatch<SetStateAction<ProjectType>>;
  newDesc: string;
  setNewDesc: Dispatch<SetStateAction<string>>;
  newGoal: string;
  setNewGoal: Dispatch<SetStateAction<string>>;
  newStack: string;
  setNewStack: Dispatch<SetStateAction<string>>;
  newInstructions: string;
  setNewInstructions: Dispatch<SetStateAction<string>>;
  creating: boolean;
}

export function CreateProjectModal({
  createOpen, handleCreateStructuredProject, setCreateOpen, newName,
  setNewName, newType, setNewType, newDesc,
  setNewDesc, newGoal, setNewGoal, newStack,
  setNewStack, newInstructions, setNewInstructions, creating,
}: CreateProjectModalProps) {
  return (
    <>
      {/* STRUCTURED PROJECT CREATION MODAL */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={handleCreateStructuredProject}
            className="surface-panel w-full max-w-lg space-y-4 rounded-xl border border-slate-700 p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-[15px] font-bold text-slate-100">
                Crear nuevo proyecto en MINATO Beta
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="btn-base btn-ghost p-1 text-slate-400"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Nombre del proyecto *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="mi-app-minato"
                  className="field-input w-full text-[13px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Plantilla / Tipo
                </label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as ProjectType)}
                  className="field-input w-full text-[12.5px]"
                >
                  {PROJECT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[12px] font-medium text-slate-300">
                Descripción
              </label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Resumen breve de lo que construirá este proyecto"
                className="field-input w-full text-[12.5px]"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Objetivo
                </label>
                <input
                  type="text"
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                  placeholder="MVP funcional listo para preview"
                  className="field-input w-full text-[12.5px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Stack tecnológico
                </label>
                <input
                  type="text"
                  value={newStack}
                  onChange={(e) => setNewStack(e.target.value)}
                  placeholder="TypeScript, React, Express"
                  className="field-input w-full text-[12.5px]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[12px] font-medium text-slate-300">
                Instrucciones personalizadas (opcional)
              </label>
              <textarea
                rows={2}
                value={newInstructions}
                onChange={(e) => setNewInstructions(e.target.value)}
                placeholder="Convenciones de código, arquitectura o restricciones para los agentes"
                className="field-input w-full text-[12.5px]"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="btn-base py-1.5 text-[12px]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creating}
                className="btn-base btn-primary py-1.5 text-[12.5px]"
              >
                <FolderPlus size={13} />
                {creating ? 'Creando...' : 'Crear y activar'}
              </button>
            </div>
          </form>
        </div>
      )}

    </>
  );
}
