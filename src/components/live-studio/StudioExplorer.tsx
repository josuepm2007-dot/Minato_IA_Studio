import type { WorkspaceSearchMatch, LiveStudioStateSnapshot, FileChangeAttribution } from '../../types';
import { FileTypeIcon } from '../file-explorer/fileVisuals';
import { StudioFileTree } from './StudioFileTree';
import type { TreeNode } from './codeUtils';
import type { StudioViewMode, OpenEditorTab } from './studioTypes';
import { FilePlus2, FolderPlus, RefreshCw, Search } from 'lucide-react';
import type { Dispatch, SetStateAction, FormEvent } from 'react';

interface StudioExplorerProps {
  explorerOpen: boolean;
  previewFullscreen: boolean;
  viewMode: StudioViewMode;
  explorerWidth: number;
  handleCreateFile: () => Promise<void>;
  handleCreateFolder: () => Promise<void>;
  refreshState: () => Promise<void>;
  setSearchMode: Dispatch<SetStateAction<"files" | "code">>;
  searchMode: "files" | "code";
  handleGlobalSearch: (e: FormEvent<Element>) => Promise<void>;
  fileFilter: string;
  setFileFilter: Dispatch<SetStateAction<string>>;
  loading: boolean;
  searchingCode: boolean;
  codeMatches: WorkspaceSearchMatch[];
  openFileInEditor: (relPath: string, expectedProjectPath?: string | undefined) => Promise<void>;
  fileTree: TreeNode[];
  snapshot: LiveStudioStateSnapshot | null;
  setExplorerWidth: Dispatch<SetStateAction<number>>;
  expandedDirs: Record<string, boolean>;
  setExpandedDirs: Dispatch<SetStateAction<Record<string, boolean>>>;
  handleRenamePath: (oldPath: string) => Promise<void>;
  handleDeletePath: (targetPath: string) => Promise<void>;
  activeTabPath: string;
  attributionByPath: Map<string, FileChangeAttribution>;
  openTabs: OpenEditorTab[];
  diagnosticCountByPath: Map<string, { errors: number; warnings: number; }>;
}

export function StudioExplorer({
  explorerOpen, previewFullscreen, viewMode, explorerWidth,
  handleCreateFile, handleCreateFolder, refreshState, setSearchMode,
  searchMode, handleGlobalSearch, fileFilter, setFileFilter,
  loading, searchingCode, codeMatches, openFileInEditor,
  fileTree, snapshot, setExplorerWidth, expandedDirs,
  setExpandedDirs, handleRenamePath, handleDeletePath, activeTabPath,
  attributionByPath, openTabs, diagnosticCountByPath,
}: StudioExplorerProps) {
  return (
    <>
          {/* Left File Explorer */}
          {explorerOpen && !previewFullscreen && viewMode !== 'preview' && (
            <aside
              className="surface-panel flex shrink-0 flex-col border-r"
              style={{ width: `${explorerWidth}px` }}
            >
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-2">
                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Explorador
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleCreateFile}
                    title="Nuevo archivo"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                  >
                    <FilePlus2 size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateFolder}
                    title="Nueva carpeta"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                  >
                    <FolderPlus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => refreshState()}
                    title="Refrescar archivos"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>

              {/* Search bar (Files vs Global Code Search) */}
              <div className="space-y-1.5 border-b border-[var(--border-hairline)] p-2">
                <div className="flex gap-1 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setSearchMode('files')}
                    className={`flex-1 rounded py-0.5 font-semibold ${
                      searchMode === 'files'
                        ? 'bg-indigo-500/20 text-sky-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Archivos
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode('code')}
                    className={`flex-1 rounded py-0.5 font-semibold ${
                      searchMode === 'code'
                        ? 'bg-indigo-500/20 text-sky-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    En código
                  </button>
                </div>
                <form onSubmit={handleGlobalSearch} className="relative">
                  <Search
                    size={13}
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64759B]"
                  />
                  <input
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder={
                      searchMode === 'files'
                        ? 'Filtrar archivos...'
                        : 'Buscar texto y Enter...'
                    }
                    className="field-input w-full py-1.5 pr-2 pl-8 text-[11.5px]"
                  />
                </form>
              </div>

              {/* File Tree or Global Code Search Results */}
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {loading ? (
                  <div className="p-3 text-[12px] text-slate-500">
                    Cargando proyecto...
                  </div>
                ) : searchMode === 'code' ? (
                  <div className="space-y-1">
                    {searchingCode ? (
                      <div className="p-2 text-[11.5px] text-slate-400">
                        Buscando en archivos...
                      </div>
                    ) : codeMatches.length === 0 ? (
                      <div className="p-2 text-[11.5px] text-slate-500">
                        Escribe un término y presiona Enter para buscar en todo el proyecto.
                      </div>
                    ) : (
                      codeMatches.map((m, idx) => (
                        <button
                          key={`${m.path}-${m.line}-${idx}`}
                          type="button"
                          onClick={() => openFileInEditor(m.path)}
                          className="w-full rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-sky-500/30 hover:bg-slate-800/55"
                        >
                          <div className="flex items-center justify-between gap-1.5 font-mono text-[10.5px] text-sky-300">
                            <span className="flex min-w-0 items-center gap-1.5 truncate">
                              <FileTypeIcon path={m.path} size={13} />
                              <span className="truncate">{m.path}</span>
                            </span>
                            <span className="shrink-0 text-slate-500">:{m.line}</span>
                          </div>
                          <div className="truncate pl-5 font-mono text-[11px] text-slate-400">
                            {m.preview}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                ) : fileTree.length === 0 ? (
                  <div className="p-3 text-[12px] text-slate-500">
                    Sin archivos que coincidan.
                  </div>
                ) : (
                  <StudioFileTree nodes={fileTree} depth={0} expandedDirs={expandedDirs} fileFilter={fileFilter} setExpandedDirs={setExpandedDirs} handleRenamePath={handleRenamePath} handleDeletePath={handleDeletePath} activeTabPath={activeTabPath} attributionByPath={attributionByPath} openTabs={openTabs} diagnosticCountByPath={diagnosticCountByPath} openFileInEditor={openFileInEditor} />
                )}
              </div>

              {/* Explorer Footer attribution legend */}
              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-2.5 py-1.5 text-[10.5px] text-slate-500">
                <span>{snapshot?.files.length || 0} archivos</span>
                <span>N=Nuevo · M=Editado</span>
              </div>
            </aside>
          )}

          {/* Explorer resize handle */}
          {explorerOpen && !previewFullscreen && viewMode !== 'preview' && (
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                const startX = e.clientX;
                const startW = explorerWidth;
                const onMove = (ev: MouseEvent) => {
                  setExplorerWidth(
                    Math.max(180, Math.min(440, startW + (ev.clientX - startX)))
                  );
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              className="w-1 cursor-col-resize bg-transparent transition-colors hover:bg-sky-500/40"
            />
          )}

    </>
  );
}
