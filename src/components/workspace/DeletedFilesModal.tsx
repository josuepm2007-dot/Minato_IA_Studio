import type { ProjectRecord, BackupEntry } from '../../types';
import { X, CheckSquare, Square, RotateCcw } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

interface DeletedFilesModalProps {
  deletedFilesModalProject: ProjectRecord | null;
  deletedFilesLoading: boolean;
  deletedFilesList: BackupEntry[];
  setDeletedFilesModalProject: Dispatch<SetStateAction<ProjectRecord | null>>;
  deletedFilesError: string;
  restoringDeletedFiles: boolean;
  selectedDeletedFileIds: Set<string>;
  setSelectedDeletedFileIds: Dispatch<SetStateAction<Set<string>>>;
  handleRestoreDeletedFiles: (backupIds: string[]) => Promise<void>;
}

export function DeletedFilesModal({
  deletedFilesModalProject, deletedFilesLoading, deletedFilesList, setDeletedFilesModalProject,
  deletedFilesError, restoringDeletedFiles, selectedDeletedFileIds, setSelectedDeletedFileIds,
  handleRestoreDeletedFiles,
}: DeletedFilesModalProps) {
  return (
    <>
      {/* DELETED FILES RECOVERY MODAL */}
      {deletedFilesModalProject && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#03050d]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Recuperar archivos eliminados"
        >
          <div className="glass-card flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#A78BFA]/35 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h3 className="font-display text-[15px] font-semibold text-[#F1F5FF]">
                  Archivos eliminados recuperables — {deletedFilesModalProject.name}
                </h3>
                <p className="mt-0.5 text-[12px] text-[#98A8CA]">
                  {deletedFilesLoading
                    ? 'Consultando respaldos before-delete...'
                    : `${deletedFilesList.length} archivo(s) encontrado(s) · Ningún respaldo se elimina al restaurar`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeletedFilesModalProject(null)}
                className="btn-base btn-ghost p-1.5 text-[#98A8CA] hover:text-[#F1F5FF]"
                aria-label="Cerrar modal"
              >
                <X size={16} />
              </button>
            </div>

            {deletedFilesError && (
              <div className="border-b border-amber-400/25 bg-amber-500/10 px-5 py-2.5 text-[12px] text-amber-200">
                {deletedFilesError}
              </div>
            )}

            {deletedFilesList.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[rgba(8,12,26,0.55)] px-5 py-2.5">
                <button
                  type="button"
                  disabled={restoringDeletedFiles}
                  onClick={() => {
                    const allSelected = deletedFilesList.every((f) =>
                      selectedDeletedFileIds.has(f.id)
                    );
                    setSelectedDeletedFileIds(
                      allSelected
                        ? new Set()
                        : new Set(deletedFilesList.map((f) => f.id))
                    );
                  }}
                  className="btn-base px-2.5 py-1 text-[11.5px]"
                >
                  {deletedFilesList.every((f) => selectedDeletedFileIds.has(f.id)) ? (
                    <CheckSquare size={12} />
                  ) : (
                    <Square size={12} />
                  )}
                  {deletedFilesList.every((f) => selectedDeletedFileIds.has(f.id))
                    ? 'Deseleccionar todos'
                    : 'Seleccionar todos'}
                </button>
                <button
                  type="button"
                  disabled={restoringDeletedFiles || selectedDeletedFileIds.size === 0}
                  onClick={() =>
                    void handleRestoreDeletedFiles(Array.from(selectedDeletedFileIds))
                  }
                  className="btn-base btn-primary px-3 py-1 text-[11.5px] disabled:opacity-50"
                >
                  <RotateCcw size={12} />
                  {restoringDeletedFiles
                    ? 'Recuperando...'
                    : `Restaurar seleccionados (${selectedDeletedFileIds.size})`}
                </button>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
              {deletedFilesLoading ? (
                <div className="py-12 text-center text-[12.5px] text-[#98A8CA]">
                  Cargando respaldos de archivos eliminados...
                </div>
              ) : deletedFilesList.length === 0 ? (
                <div className="py-12 text-center text-[12.5px] text-[#98A8CA]">
                  No se encontraron archivos con respaldo before-delete en este proyecto.
                </div>
              ) : (
                <div className="divide-y divide-slate-800/60">
                  {deletedFilesList.map((entry) => {
                    const checked = selectedDeletedFileIds.has(entry.id);
                    return (
                      <div
                        key={entry.id}
                        onClick={() => {
                          setSelectedDeletedFileIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(entry.id)) next.delete(entry.id);
                            else next.add(entry.id);
                            return next;
                          });
                        }}
                        className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2.5 transition-colors ${
                          checked ? 'bg-[#A78BFA]/15' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {checked ? (
                            <CheckSquare size={14} className="shrink-0 text-[#00BFFF]" />
                          ) : (
                            <Square size={14} className="shrink-0 text-slate-500" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-mono text-[12.5px] text-[#7DD3FC]">
                              {entry.relative_path}
                            </p>
                            <p className="font-mono text-[10.5px] text-[#64759B]">
                              {entry.timestamp} · {entry.size.toLocaleString('es-ES')} B
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={restoringDeletedFiles}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRestoreDeletedFiles([entry.id]);
                          }}
                          className="btn-base shrink-0 px-2.5 py-1 text-[11px] text-[#7DD3FC] disabled:opacity-50"
                        >
                          <RotateCcw size={11} />
                          Recuperar
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end border-t border-[var(--border-hairline)] px-5 py-3">
              <button
                type="button"
                onClick={() => setDeletedFilesModalProject(null)}
                className="btn-base py-1.5 text-[12px]"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
