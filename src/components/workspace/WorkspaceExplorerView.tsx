import type { WorkspaceProject, OperationLog } from '../../types';
import { FileTypeIcon } from '../file-explorer/fileVisuals';
import { WorkspaceFileTree } from './WorkspaceFileTree';
import type { TreeNode } from './projectHelpers';
import { FolderPlus, Plus, GitBranch, Brain, FolderGit2, SendToBack, Save, FileCode2 } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

interface WorkspaceExplorerViewProps {
  hubView: "hub" | "explorer" | "manage";
  setCreateOpen: Dispatch<SetStateAction<boolean>>;
  activePath: string;
  handleSelectProject: (folderPath: string) => Promise<void>;
  projects: WorkspaceProject[];
  filter: string;
  handleFilterChange: (val: string) => Promise<void>;
  tree: TreeNode[];
  handleCreateFile: () => Promise<void>;
  handleGit: (cmd: string) => Promise<void>;
  currentFile: string | null;
  isDirty: boolean;
  onOpenProjectMemory: (() => void) | undefined;
  onOpenRepos: (() => void) | undefined;
  editorText: string;
  onSendSelectionToChat: (fileRef: string, snippet: string) => void;
  handleSaveFile: () => Promise<void>;
  setEditorText: Dispatch<SetStateAction<string>>;
  operations: OperationLog[];
  collapsedDirs: Set<string>;
  toggleDir: (dirPath: string) => void;
  handleOpenFile: (relPath: string) => Promise<void>;
}

export function WorkspaceExplorerView({
  hubView, setCreateOpen, activePath, handleSelectProject,
  projects, filter, handleFilterChange, tree,
  handleCreateFile, handleGit, currentFile, isDirty,
  onOpenProjectMemory, onOpenRepos, editorText, onSendSelectionToChat,
  handleSaveFile, setEditorText, operations, collapsedDirs,
  toggleDir, handleOpenFile,
}: WorkspaceExplorerViewProps) {
  return (
    <>
      {/* EXPLORER & CODE EDITOR VIEW */}
      {hubView === 'explorer' && (
        <div className="flex min-h-0 flex-1">
          {/* Left Explorer */}
          <aside className="surface-panel flex w-72 shrink-0 flex-col border-r">
            <div className="space-y-2.5 border-b border-slate-800/80 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-slate-300">
                  Explorador de proyecto
                </span>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  title="Nuevo proyecto"
                  aria-label="Nuevo proyecto"
                  className="btn-base btn-ghost p-1.5 text-sky-400"
                >
                  <FolderPlus size={14} />
                </button>
              </div>

              <select
                value={activePath}
                onChange={(e) => handleSelectProject(e.target.value)}
                aria-label="Seleccionar proyecto autorizado"
                className="field-input w-full py-1.5 text-[12.5px]"
              >
                {projects.length === 0 ? (
                  <option value="">Ningún proyecto activo</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>

              <input
                type="text"
                value={filter}
                onChange={(e) => handleFilterChange(e.target.value)}
                placeholder="Filtrar archivos..."
                className="field-input w-full py-1.5 text-[12.5px]"
              />
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {tree.length === 0 ? (
                <p className="p-3 text-[12.5px] text-slate-500">Sin archivos.</p>
              ) : (
                <WorkspaceFileTree nodes={tree} depth={0} filter={filter} collapsedDirs={collapsedDirs} toggleDir={toggleDir} currentFile={currentFile} handleOpenFile={handleOpenFile} />
              )}
            </div>

            <div className="space-y-2 border-t border-slate-800/80 p-3">
              <button
                type="button"
                onClick={handleCreateFile}
                className="btn-base w-full py-1.5 text-[12px]"
              >
                <Plus size={13} />
                Nuevo archivo
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleGit('git status')}
                  className="btn-base min-w-0 justify-center px-2.5 py-1.5 text-[12px]"
                >
                  <GitBranch size={12} className="shrink-0" />
                  <span className="truncate">Git status</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleGit('git diff')}
                  className="btn-base min-w-0 justify-center px-2.5 py-1.5 text-[12px]"
                >
                  <GitBranch size={12} className="shrink-0" />
                  <span className="truncate">Git diff</span>
                </button>
              </div>
            </div>
          </aside>

          {/* Right Code Editor + Operations Log */}
          <div className="surface-canvas flex min-w-0 flex-1 flex-col">
            <div className="surface-panel flex min-h-12 flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                {currentFile && <FileTypeIcon path={currentFile} size={15} />}
                <span className="truncate font-mono text-[13px] font-medium text-sky-300">
                  {currentFile || 'Sin archivo abierto'}
                </span>
                {isDirty && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="shrink-0 text-[12px] font-medium text-amber-400">
                      Sin guardar
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onOpenProjectMemory && (
                  <button
                    type="button"
                    onClick={onOpenProjectMemory}
                    className="btn-base py-1.5 text-[12px] text-sky-300"
                  >
                    <Brain size={13} />
                    Memoria proyecto
                  </button>
                )}
                {onOpenRepos && (
                  <button
                    type="button"
                    onClick={onOpenRepos}
                    className="btn-base py-1.5 text-[12px]"
                  >
                    <FolderGit2 size={13} />
                    Repositorios
                  </button>
                )}
                <button
                  type="button"
                  disabled={!editorText.trim()}
                  onClick={() =>
                    onSendSelectionToChat(
                      currentFile || 'fragmento',
                      editorText.trim()
                    )
                  }
                  className="btn-base py-1.5 text-[12px]"
                >
                  <SendToBack size={13} />
                  Enviar al chat
                </button>
                <button
                  type="button"
                  disabled={!currentFile}
                  onClick={handleSaveFile}
                  className="btn-base btn-primary py-1.5 text-[12px]"
                >
                  <Save size={13} />
                  Guardar cambios
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-[3] p-4">
              {currentFile ? (
                <textarea
                  value={editorText}
                  onChange={(e) => setEditorText(e.target.value)}
                  spellCheck={false}
                  className="field-input h-full w-full resize-none bg-[#070a11] p-4 font-mono text-[13px] leading-relaxed [tab-size:2]"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-800/80 bg-[#070a11]/60 px-6 text-center">
                  <FileCode2 size={24} className="mb-3 text-slate-600" />
                  <h3 className="text-[14px] font-semibold text-slate-300">
                    Ningún archivo abierto
                  </h3>
                  <p className="mt-1.5 max-w-sm text-[13px] text-slate-500">
                    Selecciona cualquier archivo del explorador lateral para inspeccionarlo, editarlo o enviarlo al chat.
                  </p>
                </div>
              )}
            </div>

            <div className="surface-panel border-t px-5 py-3">
              <div className="mb-1.5 text-[12px] font-semibold text-slate-400">
                Registro de operaciones
              </div>
              <div className="h-24 overflow-y-auto font-mono text-[11.5px] leading-relaxed text-slate-400">
                {operations.length === 0 ? (
                  <span className="text-slate-600">
                    Sin operaciones registradas.
                  </span>
                ) : (
                  operations.map((op, i) => (
                    <div key={i} className="truncate">
                      <span className="tabular-nums text-slate-500">
                        {op.timestamp}
                      </span>{' '}
                      · <span className="text-slate-300">{op.action}</span> ·{' '}
                      {op.target} · {op.detail}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
