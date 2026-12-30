import type { LiveStudioStateSnapshot, LiveStudioSyncErrorRecord } from '../../types';
import type { ConsoleTabId, DiagnosticIssue, PreviewRuntimeMessage } from './studioTypes';
import { Activity, AlertTriangle, Hammer, TestTube2, Terminal, PanelBottomClose, PanelBottomOpen, Network, Wrench, Play } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

interface StudioConsoleProps {
  consoleOpen: boolean;
  previewFullscreen: boolean;
  consoleHeight: number;
  setConsoleHeight: Dispatch<SetStateAction<number>>;
  setConsoleTab: Dispatch<SetStateAction<ConsoleTabId>>;
  setConsoleOpen: Dispatch<SetStateAction<boolean>>;
  consoleTab: ConsoleTabId;
  snapshot: LiveStudioStateSnapshot | null;
  diagnostics: DiagnosticIssue[];
  previewErrors: PreviewRuntimeMessage[];
  openFileInEditor: (relPath: string, expectedProjectPath?: string | undefined) => Promise<void>;
  unresolvedSyncErrors: LiveStudioSyncErrorRecord[];
  onSendDiagnosticsToGlobalChat: ((prompt: string, projectPath?: string | undefined, projectId?: string | undefined) => void) | undefined;
  activeProjectPath: string;
  activeProjectId: string | undefined;
  repairingStudio: boolean;
  handleRepairStudioErrors: () => Promise<void>;
  onClearSyncErrors?: () => Promise<void>;
  buildOutput: string;
  buildOk: boolean | null;
  testsOutput: string;
  testsOk: boolean | null;
  runningTerminal: boolean;
  setTerminalCmd: Dispatch<SetStateAction<string>>;
  handleRunTerminal: (cmdOverride?: string | undefined) => Promise<void>;
  terminalCmd: string;
  terminalOutput: string;
}

export function StudioConsole({
  consoleOpen, previewFullscreen, consoleHeight, setConsoleHeight,
  setConsoleTab, setConsoleOpen, consoleTab, snapshot,
  diagnostics, previewErrors, openFileInEditor, unresolvedSyncErrors,
  onSendDiagnosticsToGlobalChat, activeProjectPath, activeProjectId, repairingStudio,
  handleRepairStudioErrors, onClearSyncErrors, buildOutput, buildOk, testsOutput,
  testsOk, runningTerminal, setTerminalCmd, handleRunTerminal,
  terminalCmd, terminalOutput,
}: StudioConsoleProps) {
  return (
    <>
        {/* Bottom Console Drawer Resize Handle */}
        {consoleOpen && !previewFullscreen && (
          <div
            role="separator"
            aria-orientation="horizontal"
            onMouseDown={(e) => {
              const startY = e.clientY;
              const startH = consoleHeight;
              const onMove = (ev: MouseEvent) => {
                setConsoleHeight(
                  Math.max(120, Math.min(460, startH - (ev.clientY - startY)))
                );
              };
              const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
            className="h-1.5 cursor-row-resize bg-[var(--border-hairline)] transition-colors hover:bg-sky-400/50"
          />
        )}

        {/* Collapsible Bottom Console Drawer */}
        {!previewFullscreen && (
          <div
            className="surface-panel flex shrink-0 flex-col border-t"
            style={{ height: consoleOpen ? `${consoleHeight}px` : '34px' }}
          >
            {/* Console Tabs Header */}
            <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-3 text-[11.5px]">
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('activity');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'activity' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Activity size={12} />
                  Actividad de agentes ({snapshot?.activityLog.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('errors');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'errors' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <AlertTriangle size={12} />
                  Errores y advertencias ({diagnostics.length + previewErrors.length + unresolvedSyncErrors.length})
                </button>
                {unresolvedSyncErrors.length > 0 && onClearSyncErrors && (
                  <button type="button" onClick={() => void onClearSyncErrors()} className="rounded px-2 py-1 font-medium text-emerald-300 hover:bg-emerald-500/15" title="Marca los errores de sincronización como resueltos y limpia el estado ERROR">
                    Limpiar errores
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('build');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'build' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Hammer size={12} />
                  Build
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('tests');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'tests' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <TestTube2 size={12} />
                  Pruebas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('terminal');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'terminal' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Terminal size={12} />
                  Terminal controlada
                </button>
              </div>

              <button
                type="button"
                onClick={() => setConsoleOpen((v) => !v)}
                className="rounded p-1 text-slate-400 hover:text-slate-200"
                title={consoleOpen ? 'Contraer consola' : 'Expandir consola'}
              >
                {consoleOpen ? <PanelBottomClose size={14} /> : <PanelBottomOpen size={14} />}
              </button>
            </div>

            {/* Console Content */}
            {consoleOpen && (
              <div className="min-h-0 flex-1 overflow-y-auto bg-[#060911] p-2.5 font-mono text-[11.5px]">
                {consoleTab === 'activity' && (
                  <div className="space-y-1">
                    {!snapshot || snapshot.activityLog.length === 0 ? (
                      <div className="text-slate-500">
                        Sin eventos recientes. Cuando los agentes o tú editen archivos o ejecuten builds/pruebas, aparecerán aquí en tiempo real.
                      </div>
                    ) : (
                      snapshot.activityLog.map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-center justify-between gap-3 rounded px-2 py-1 hover:bg-slate-900/70"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                ev.status === 'error'
                                  ? 'bg-rose-400'
                                  : ev.status === 'warning'
                                    ? 'bg-amber-400'
                                    : ev.status === 'running'
                                      ? 'bg-sky-400'
                                      : 'bg-emerald-400'
                              }`}
                            />
                            <span className="shrink-0 font-semibold text-sky-300">
                              {ev.agentName || 'Sistema'}
                            </span>
                            <span className="truncate text-slate-300">{ev.message}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-[10.5px] text-slate-500">
                            {ev.path && (
                              <button
                                type="button"
                                onClick={() => openFileInEditor(ev.path!)}
                                className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-sky-300 hover:bg-sky-500/20"
                              >
                                Abrir {ev.path}
                              </button>
                            )}
                            <span>{new Date(ev.timestamp).toLocaleTimeString()}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {consoleTab === 'errors' && (
                  <div className="space-y-1.5">
                    {(previewErrors.length > 0 ||
                      diagnostics.length > 0 ||
                      unresolvedSyncErrors.length > 0) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-sky-500/25 bg-sky-500/10 px-2.5 py-1.5">
                        <span className="text-[11px] text-sky-200">
                          {previewErrors.length} evento(s) de vista previa ·{' '}
                          {diagnostics.length} diagnóstico(s) estático(s) ·{' '}
                          {unresolvedSyncErrors.length} error(es) sincronizado(s)
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onSendDiagnosticsToGlobalChat && (
                            <button
                              type="button"
                              onClick={() => {
                                const summaryParts = [
                                  ...unresolvedSyncErrors
                                    .slice(0, 6)
                                    .map(
                                      (e) =>
                                        `[${e.source}]${e.file ? ` ${e.file}${e.line ? `:${e.line}` : ''}:` : ''} ${e.message}`
                                    ),
                                  ...previewErrors
                                    .slice(0, 5)
                                    .map(
                                      (e) =>
                                        `[Preview ${e.kind}] ${e.message}${e.detail ? ` (${e.detail})` : ''}`
                                    ),
                                  ...diagnostics
                                    .slice(0, 6)
                                    .map(
                                      (d) =>
                                        `${d.file}:${d.line} [${d.severity || 'error'}] ${d.message}`
                                    ),
                                ];
                                const prompt =
                                  `Analiza y repara de forma quirúrgica los siguientes errores detectados en Live Studio:\n` +
                                  summaryParts.join('\n');
                                onSendDiagnosticsToGlobalChat(
                                  prompt,
                                  snapshot?.activePath || activeProjectPath || undefined,
                                  snapshot?.activeProjectId || activeProjectId || undefined
                                );
                              }}
                              className="btn-base border-indigo-500/40 bg-indigo-500/20 px-2.5 py-0.5 text-[11px] text-indigo-100 hover:bg-indigo-500/30"
                            >
                              <Network size={11} />
                              Enviar a Chat Global
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={repairingStudio}
                            onClick={() => void handleRepairStudioErrors()}
                            className="btn-base border-sky-500/40 bg-sky-500/20 px-2.5 py-0.5 text-[11px] text-sky-100 hover:bg-sky-500/30"
                          >
                            <Wrench size={11} />
                            {repairingStudio ? 'Autorreparando...' : 'Autorreparar proyecto'}
                          </button>
                        </div>
                      </div>
                    )}
                    {unresolvedSyncErrors.map((err) => (
                      <button
                        key={err.id}
                        type="button"
                        onClick={() => {
                          if (err.file) openFileInEditor(err.file);
                        }}
                        className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left ${
                          err.severity === 'warning'
                            ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                            : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                        }`}
                      >
                        <span>
                          <span className="font-semibold uppercase">
                            [{err.source}
                            {err.file ? ` · ${err.file}${err.line ? `:${err.line}` : ''}` : ''}]
                          </span>{' '}
                          {err.message}
                        </span>
                        <span className="text-[10px] opacity-80">
                          {new Date(err.timestamp).toLocaleTimeString()}
                        </span>
                      </button>
                    ))}
                    {previewErrors.map((err) => (
                      <div
                        key={err.id}
                        className={`rounded border px-2.5 py-1.5 ${
                          err.kind === 'error'
                            ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        }`}
                      >
                        <span className="font-semibold">
                          [Preview {err.kind}
                          {err.category ? ` · ${err.category}` : ''}]
                        </span>{' '}
                        {err.message} {err.detail ? `(${err.detail})` : ''}
                      </div>
                    ))}
                    {diagnostics.map((d, idx) => (
                      <button
                        key={`${d.file}-${d.line}-${idx}`}
                        type="button"
                        onClick={() => openFileInEditor(d.file)}
                        className="flex w-full items-center justify-between rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-left text-amber-200 hover:bg-amber-500/15"
                      >
                        <span>
                          <span className="font-semibold text-sky-300">
                            {d.file}:{d.line}
                          </span>{' '}
                          — {d.message}
                        </span>
                        <span className="text-[10px] uppercase">{d.severity || 'error'}</span>
                      </button>
                    ))}
                    {previewErrors.length === 0 &&
                      diagnostics.length === 0 &&
                      unresolvedSyncErrors.length === 0 && (
                      <div className="text-emerald-400">
                        Sin errores de runtime ni diagnósticos pendientes. Pulsa "Diagnóstico" para analizar TypeScript, JS, HTML, CSS y Python.
                      </div>
                    )}
                  </div>
                )}

                {consoleTab === 'build' && (
                  <div>
                    {buildOutput ? (
                      <pre
                        className={`whitespace-pre-wrap ${
                          buildOk ? 'text-emerald-300' : 'text-rose-200'
                        }`}
                      >
                        {buildOutput}
                      </pre>
                    ) : (
                      <div className="text-slate-500">
                        Pulsa "Build" en la barra superior para compilar y verificar el proyecto activo.
                      </div>
                    )}
                  </div>
                )}

                {consoleTab === 'tests' && (
                  <div>
                    {testsOutput ? (
                      <pre
                        className={`whitespace-pre-wrap ${
                          testsOk ? 'text-emerald-300' : 'text-rose-200'
                        }`}
                      >
                        {testsOutput}
                      </pre>
                    ) : (
                      <div className="text-slate-500">
                        Pulsa "Tests" para ejecutar las pruebas reales del proyecto.
                      </div>
                    )}
                  </div>
                )}

                {consoleTab === 'terminal' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {['git status', 'git diff', 'ls -la', 'python3 -m unittest'].map(
                        (preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={runningTerminal}
                            onClick={() => {
                              setTerminalCmd(preset);
                              handleRunTerminal(preset);
                            }}
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/40 hover:text-sky-200"
                          >
                            {preset}
                          </button>
                        )
                      )}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleRunTerminal();
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={terminalCmd}
                        onChange={(e) => setTerminalCmd(e.target.value)}
                        placeholder="Comando permitido (git status, ls, pytest, python3 -m unittest, node --check...)"
                        className="field-input flex-1 py-1 font-mono text-[11.5px]"
                      />
                      <button
                        type="submit"
                        disabled={runningTerminal}
                        className="btn-base btn-primary py-1 text-[11.5px]"
                      >
                        <Play size={11} />
                        Ejecutar
                      </button>
                    </form>
                    {terminalOutput && (
                      <pre className="whitespace-pre-wrap rounded border border-[var(--border-hairline)] bg-slate-950 p-2 text-slate-200">
                        {terminalOutput}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
    </>
  );
}
