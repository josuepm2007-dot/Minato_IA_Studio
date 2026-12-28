import type { BackupEntry, LiveStudioSyncConflict } from '../../types';
import { FileTypeIcon, ExplorerStatusBadge } from '../file-explorer/fileVisuals';
import type { StudioViewMode, OpenEditorTab } from './studioTypes';
import { dirtyTabCloseMessage } from './liveStudioGuards';
import { X, Search, GitCompare, Save, FileCode2 } from 'lucide-react';
import type { Dispatch, SetStateAction, RefObject, ReactNode } from 'react';

interface StudioEditorPaneProps {
  previewFullscreen: boolean;
  viewMode: StudioViewMode;
  splitRatio: number;
  openTabs: OpenEditorTab[];
  activeTabPath: string;
  diagnosticCountByPath: Map<string, { errors: number; warnings: number; }>;
  setActiveTabPath: Dispatch<SetStateAction<string>>;
  setOpenTabs: Dispatch<SetStateAction<OpenEditorTab[]>>;
  activeTab: OpenEditorTab | null;
  setFindOpen: Dispatch<SetStateAction<boolean>>;
  activeFileBackups: BackupEntry[];
  setDiffModalOpen: Dispatch<SetStateAction<boolean>>;
  loadBackupDiff: (backupId: string) => Promise<void>;
  isDirty: boolean;
  savingPath: string;
  handleSaveActiveFile: () => Promise<void>;
  findOpen: boolean;
  findQuery: string;
  setFindQuery: Dispatch<SetStateAction<string>>;
  findMatchCount: number;
  resolvingConflictId: string;
  handleResolveConflict: (tab: OpenEditorTab, conflict: LiveStudioSyncConflict, resolution: "keep_disk" | "keep_local") => Promise<void>;
  gutterRef: RefObject<HTMLDivElement | null>;
  activeLines: string[];
  codeHighlightRef: RefObject<HTMLPreElement | null>;
  highlightedLineNodes: ReactNode[];
  codeTextareaRef: RefObject<HTMLTextAreaElement | null>;
  syncEditorScroll: () => void;
  updateCursorFromEvent: (ta: HTMLTextAreaElement) => void;
  cursorInfo: { line: number; col: number; };
  activeLanguage: string;
  splitContainerRef: RefObject<HTMLDivElement | null>;
  explorerOpen: boolean;
  explorerWidth: number;
  setSplitRatio: Dispatch<SetStateAction<number>>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
}

export function StudioEditorPane({
  previewFullscreen, viewMode, splitRatio, openTabs,
  activeTabPath, diagnosticCountByPath, setActiveTabPath, setOpenTabs,
  activeTab, setFindOpen, activeFileBackups, setDiffModalOpen,
  loadBackupDiff, isDirty, savingPath, handleSaveActiveFile,
  findOpen, findQuery, setFindQuery, findMatchCount,
  resolvingConflictId, handleResolveConflict, gutterRef, activeLines,
  codeHighlightRef, highlightedLineNodes, codeTextareaRef, syncEditorScroll,
  updateCursorFromEvent, cursorInfo, activeLanguage, splitContainerRef,
  explorerOpen, explorerWidth, setSplitRatio, onConfirm,
}: StudioEditorPaneProps) {
  return (
    <>
          {/* Center Code Editor Pane */}
          {!previewFullscreen && viewMode !== 'preview' && (
            <section
              className="flex min-w-0 flex-1 flex-col bg-[#080b13]"
              style={
                viewMode === 'split'
                  ? { flexBasis: `${Math.round(splitRatio * 100)}%`, flexGrow: splitRatio }
                  : undefined
              }
            >
              {/* Tabs Strip + Save/Diff/Find Actions */}
              <div className="surface-panel flex items-center justify-between gap-2 border-b px-2 py-1">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {openTabs.map((tab) => {
                    const active = tab.path === activeTabPath;
                    const dirty = tab.content !== tab.savedContent;
                    const tabDiag = diagnosticCountByPath.get(
                      tab.path.replace(/\\/g, '/').replace(/^\/+/, '')
                    );
                    return (
                      <div
                        key={tab.path}
                        className={`flex max-w-[230px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] transition-colors ${
                          active
                            ? 'border-sky-400/40 bg-sky-500/14 text-slate-100 shadow-[inset_0_-2px_0_rgba(56,189,248,0.85)]'
                            : 'border-transparent bg-slate-900/50 text-slate-400 hover:border-sky-400/20 hover:text-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveTabPath(tab.path)}
                          className="flex min-w-0 items-center gap-1.5 truncate font-mono"
                        >
                          <FileTypeIcon path={tab.path} size={13} />
                          <span className="truncate">{tab.path.split('/').pop()}</span>
                          <ExplorerStatusBadge
                            dirty={dirty}
                            errorCount={tabDiag?.errors || 0}
                            warningCount={tabDiag?.warnings || 0}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            // Fase 13: cerrar sin guardar pide confirmación.
                            const warning = dirtyTabCloseMessage(tab);
                            if (warning) {
                              const ok = await onConfirm(
                                'Cerrar sin guardar',
                                warning,
                                'warning'
                              );
                              if (!ok) return;
                            }
                            const remaining = openTabs.filter(
                              (t) => t.path !== tab.path
                            );
                            setOpenTabs(remaining);
                            if (activeTabPath === tab.path) {
                              setActiveTabPath(remaining[0]?.path || '');
                            }
                          }}
                          className="rounded p-0.5 text-slate-500 hover:text-rose-300"
                          aria-label={`Cerrar ${tab.path}`}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {activeTab && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFindOpen((v) => !v)}
                      className="btn-base px-2 py-1 text-[11px]"
                      title="Buscar en archivo (Ctrl+F)"
                    >
                      <Search size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={activeFileBackups.length === 0}
                      onClick={() => {
                        setDiffModalOpen(true);
                        if (activeFileBackups[0]) {
                          loadBackupDiff(activeFileBackups[0].id);
                        }
                      }}
                      className="btn-base px-2 py-1 text-[11px]"
                      title={
                        activeFileBackups.length > 0
                          ? `Comparar con backups (${activeFileBackups.length})`
                          : 'Sin backups previos para este archivo'
                      }
                    >
                      <GitCompare size={12} />
                      Diff ({activeFileBackups.length})
                    </button>
                    <button
                      type="button"
                      disabled={!isDirty || savingPath === activeTab.path}
                      onClick={handleSaveActiveFile}
                      className="btn-base btn-primary px-2.5 py-1 text-[11.5px]"
                      title="Guardar cambios con backup automático (Ctrl+S)"
                    >
                      <Save size={12} />
                      {savingPath === activeTab.path ? 'Guardando...' : 'Guardar'}
                    </button>
                  </div>
                )}
              </div>

              {/* In-file Find Bar */}
              {findOpen && activeTab && (
                <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12px]">
                  <Search size={13} className="text-sky-400" />
                  <input
                    type="text"
                    autoFocus
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Buscar dentro de este archivo..."
                    className="field-input flex-1 py-0.5 text-[12px]"
                  />
                  <span className="tabular-nums text-[11px] text-slate-400">
                    {findQuery ? `${findMatchCount} coincidencia(s)` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFindOpen(false);
                      setFindQuery('');
                    }}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Concurrent edit conflict resolution banner */}
              {activeTab?.conflict && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/12 px-3 py-2 text-[11.5px] text-amber-100">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-amber-200">
                      Conflicto de edición ({activeTab.conflict.modifiedBy}):
                    </span>{' '}
                    <span>
                      El archivo cambió en disco mientras tenías ediciones locales sin guardar. Tus cambios no se han sobrescrito.
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={resolvingConflictId === activeTab.conflict.id}
                      onClick={() =>
                        void handleResolveConflict(activeTab, activeTab.conflict!, 'keep_disk')
                      }
                      className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                    >
                      Usar versión en disco
                    </button>
                    <button
                      type="button"
                      disabled={resolvingConflictId === activeTab.conflict.id}
                      onClick={() =>
                        void handleResolveConflict(activeTab, activeTab.conflict!, 'keep_local')
                      }
                      className="rounded border border-amber-500/45 bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      Conservar mi edición
                    </button>
                  </div>
                </div>
              )}

              {/* Editor Canvas with Line Numbers + Syntax Highlight Overlay */}
              {activeTab ? (
                <div className="relative flex min-h-0 flex-1 overflow-hidden">
                  {/* Line Numbers Gutter */}
                  <div
                    ref={gutterRef}
                    aria-hidden="true"
                    className="w-12 shrink-0 select-none overflow-hidden border-r border-[var(--border-hairline)] bg-[#060911] py-3 pr-2 text-right font-mono text-[12px] leading-[1.6] text-slate-600 tabular-nums"
                  >
                    {activeLines.map((_, idx) => (
                      <div key={idx}>{idx + 1}</div>
                    ))}
                  </div>

                  {/* Highlighted layer + Transparent Editable Textarea */}
                  <div className="relative min-w-0 flex-1 overflow-hidden">
                    <pre
                      ref={codeHighlightRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-3 font-mono text-[12.5px] leading-[1.6] text-slate-200"
                    >
                      {highlightedLineNodes}
                    </pre>
                    <textarea
                      ref={codeTextareaRef}
                      value={activeTab.content}
                      disabled={activeTab.loading}
                      spellCheck={false}
                      wrap="off"
                      onScroll={syncEditorScroll}
                      onClick={(e) => updateCursorFromEvent(e.currentTarget)}
                      onKeyUp={(e) => updateCursorFromEvent(e.currentTarget)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOpenTabs((prev) =>
                          prev.map((t) =>
                            t.path === activeTab.path ? { ...t, content: val } : t
                          )
                        );
                        updateCursorFromEvent(e.currentTarget);
                      }}
                      className="relative z-10 h-full w-full resize-none overflow-auto whitespace-pre border-0 bg-transparent p-3 font-mono text-[12.5px] leading-[1.6] text-transparent caret-sky-400 outline-none selection:bg-sky-500/30"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-slate-400">
                  <FileCode2 size={32} className="mb-2 text-slate-600" />
                  <p className="text-[13px] font-medium text-slate-300">
                    Selecciona un archivo en el explorador para editarlo
                  </p>
                  <p className="mt-1 text-[12px] text-slate-500">
                    Los cambios realizados por agentes o manualmente crean respaldos automáticos.
                  </p>
                </div>
              )}

              {/* Editor Status Bar */}
              {activeTab && (
                <div className="surface-panel flex items-center justify-between border-t px-3 py-1 font-mono text-[11px] text-slate-400">
                  <span className="truncate">{activeTab.path}</span>
                  <div className="flex shrink-0 items-center gap-3 tabular-nums">
                    <span>
                      Ln {cursorInfo.line}, Col {cursorInfo.col}
                    </span>
                    <span>{activeLanguage}</span>
                    {isDirty ? (
                      <span className="text-amber-300">Sin guardar</span>
                    ) : (
                      <span className="text-emerald-400">Sincronizado</span>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Split resize handle */}
          {!previewFullscreen && viewMode === 'split' && (
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={() => {
                const container = splitContainerRef.current;
                if (!container) return;
                const rect = container.getBoundingClientRect();
                const usable = rect.width - (explorerOpen ? explorerWidth : 0);
                const leftOffset = rect.left + (explorerOpen ? explorerWidth : 0);
                const onMove = (ev: MouseEvent) => {
                  if (usable <= 0) return;
                  const ratio = (ev.clientX - leftOffset) / usable;
                  setSplitRatio(Math.max(0.25, Math.min(0.75, ratio)));
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              className="w-1.5 cursor-col-resize bg-[var(--border-hairline)] transition-colors hover:bg-sky-400/50"
            />
          )}

    </>
  );
}
