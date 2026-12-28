import type { LiveStudioStateSnapshot, LiveStudioSyncStatus, LiveStudioProjectSyncState } from '../../types';
import type { StudioViewMode, ViewportSize, PreviewRuntimeMessage, ConsoleTabId } from './studioTypes';
import { Eye, Columns2, Code2, Globe, PanelLeftClose, PanelLeftOpen, Monitor, Tablet, Smartphone, RefreshCw, Minimize2, Maximize2, AlertTriangle, Hammer, TestTube2, Network, CheckCircle2, Upload } from 'lucide-react';
import type { Dispatch, SetStateAction, RefObject } from 'react';

interface StudioHeaderProps {
  setViewMode: Dispatch<SetStateAction<StudioViewMode>>;
  viewMode: StudioViewMode;
  snapshot: LiveStudioStateSnapshot | null;
  handleSwitchProject: (folderPath: string) => Promise<void>;
  handleCreateWebTemplate: () => Promise<void>;
  setExplorerOpen: Dispatch<SetStateAction<boolean>>;
  explorerOpen: boolean;
  setViewport: Dispatch<SetStateAction<ViewportSize>>;
  viewport: ViewportSize;
  setPreviewErrors: Dispatch<SetStateAction<PreviewRuntimeMessage[]>>;
  setPreviewVersion: Dispatch<SetStateAction<number>>;
  setPreviewFullscreen: Dispatch<SetStateAction<boolean>>;
  previewFullscreen: boolean;
  runningAction: string;
  handleControlledAction: (action: "build" | "tests" | "diagnostics" | "typecheck") => Promise<void>;
  onNavigateToGlobalChat: () => void;
  totalErrorCount: number;
  setConsoleOpen: Dispatch<SetStateAction<boolean>>;
  setConsoleTab: Dispatch<SetStateAction<ConsoleTabId>>;
  effectiveSyncStatus: LiveStudioSyncStatus;
  syncState: LiveStudioProjectSyncState | null;
  recoverZipInputRef: RefObject<HTMLInputElement | null>;
  handleRecoverProjectFromZip: (file: File) => Promise<void>;
  recoveryInfo: { needed: boolean; requestedProjectId?: string | undefined; requestedProjectPath?: string | undefined; error?: string | undefined; outcome?: "partial" | "metadata_only" | "full" | "pending_source_import" | undefined; sourceKind?: string | undefined; message?: string | undefined; };
  activeProjectId: string | undefined;
  recoveringWorkspace: boolean;
  handleRecoverRequestedProject: () => Promise<void>;
}

export function StudioHeader({
  setViewMode, viewMode, snapshot, handleSwitchProject,
  handleCreateWebTemplate, setExplorerOpen, explorerOpen, setViewport,
  viewport, setPreviewErrors, setPreviewVersion, setPreviewFullscreen,
  previewFullscreen, runningAction, handleControlledAction, onNavigateToGlobalChat,
  totalErrorCount, setConsoleOpen, setConsoleTab, effectiveSyncStatus,
  syncState, recoverZipInputRef, handleRecoverProjectFromZip, recoveryInfo,
  activeProjectId, recoveringWorkspace, handleRecoverRequestedProject,
}: StudioHeaderProps) {
  return (
    <>
      {/* Top Studio Header Bar (AI Studio inspired) */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Mode Switcher: Preview | Split | Code */}
          <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                viewMode === 'preview'
                  ? 'bg-indigo-500/25 text-sky-200 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye size={13} />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                viewMode === 'split'
                  ? 'bg-indigo-500/25 text-sky-200 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Columns2 size={13} />
              Split
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                viewMode === 'code'
                  ? 'bg-indigo-500/25 text-sky-200 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Code2 size={13} />
              Code
            </button>
          </div>

          {/* Project Selector */}
          <select
            value={snapshot?.activePath || ''}
            onChange={(e) => handleSwitchProject(e.target.value)}
            aria-label="Proyecto activo en Live Studio"
            className="field-input max-w-[240px] py-1 text-[12px]"
          >
            {(snapshot?.projects || []).map((p) => {
              const dupCount = (snapshot?.projects || []).filter(
                (other) => other.name === p.name
              ).length;
              const folder = p.path.split('/').pop() || p.name;
              const label = dupCount > 1 && folder !== p.name ? `${p.name} (${folder.slice(-6)})` : p.name;
              return (
                <option key={p.path} value={p.path} title={p.path}>
                  {label}
                </option>
              );
            })}
          </select>

          <button
            type="button"
            onClick={handleCreateWebTemplate}
            className="btn-base py-1 text-[11.5px] text-sky-300"
            title="Crear plantilla web HTML/CSS/JS lista para vista previa"
          >
            <Globe size={13} />
            Nuevo Web App
          </button>

          <button
            type="button"
            onClick={() => setExplorerOpen((v) => !v)}
            className="btn-base btn-ghost px-2 py-1 text-[11.5px]"
            title="Mostrar/ocultar explorador de archivos"
          >
            {explorerOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
        </div>

        {/* Center/Right: Viewport + Actions + Status */}
        <div className="flex flex-wrap items-center gap-2">
          {viewMode !== 'code' && (
            <div className="flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5">
              <button
                type="button"
                onClick={() => setViewport('desktop')}
                title="Escritorio (100%)"
                className={`rounded p-1 ${
                  viewport === 'desktop'
                    ? 'bg-indigo-500/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Monitor size={13} />
              </button>
              <button
                type="button"
                onClick={() => setViewport('tablet')}
                title="Tablet (768px)"
                className={`rounded p-1 ${
                  viewport === 'tablet'
                    ? 'bg-indigo-500/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Tablet size={13} />
              </button>
              <button
                type="button"
                onClick={() => setViewport('mobile')}
                title="Móvil (390px)"
                className={`rounded p-1 ${
                  viewport === 'mobile'
                    ? 'bg-indigo-500/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Smartphone size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewErrors([]);
                  setPreviewVersion((v) => v + 1);
                }}
                title="Recargar vista previa"
                className="rounded p-1 text-slate-400 hover:text-sky-300"
              >
                <RefreshCw size={13} />
              </button>
              <button
                type="button"
                onClick={() => setPreviewFullscreen((v) => !v)}
                title="Ampliar vista previa"
                className="rounded p-1 text-slate-400 hover:text-sky-300"
              >
                {previewFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={Boolean(runningAction)}
            onClick={() => handleControlledAction('diagnostics')}
            className="btn-base py-1 text-[11.5px]"
          >
            <AlertTriangle size={12} className="text-amber-300" />
            {runningAction === 'diagnostics' ? 'Analizando...' : 'Diagnóstico'}
          </button>

          <button
            type="button"
            disabled={Boolean(runningAction)}
            onClick={() => handleControlledAction('build')}
            className="btn-base py-1 text-[11.5px]"
          >
            <Hammer size={12} className="text-sky-300" />
            {runningAction === 'build' ? 'Compilando...' : 'Build'}
          </button>

          <button
            type="button"
            disabled={Boolean(runningAction)}
            onClick={() => handleControlledAction('tests')}
            className="btn-base py-1 text-[11.5px]"
          >
            <TestTube2 size={12} className="text-emerald-300" />
            {runningAction === 'tests' ? 'Probando...' : 'Tests'}
          </button>

          <button
            type="button"
            onClick={onNavigateToGlobalChat}
            className="btn-base btn-primary py-1 text-[11.5px]"
            title="Abrir orquestación multiagente"
          >
            <Network size={12} />
            Chat Global
          </button>

          <button
            type="button"
            onClick={() => {
              if (totalErrorCount > 0) {
                setConsoleOpen(true);
                setConsoleTab('errors');
              } else {
                setConsoleOpen(true);
                setConsoleTab('activity');
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${
              effectiveSyncStatus === 'ERROR' || totalErrorCount > 0
                ? 'cursor-pointer border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                : effectiveSyncStatus === 'RECONEXIÓN' ||
                    effectiveSyncStatus === 'DESACTUALIZADO' ||
                    effectiveSyncStatus === 'PENDIENTE'
                  ? 'cursor-pointer border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  : effectiveSyncStatus === 'SINCRONIZANDO' || effectiveSyncStatus === 'VALIDANDO'
                    ? 'cursor-pointer border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            }`}
            title={
              syncState
                ? `Sync: ${effectiveSyncStatus} | Código: ${syncState.savedCodeState} | Compilación: ${syncState.compileState} | Ejecución: ${syncState.executionState} | Vista previa: ${syncState.previewState}`
                : totalErrorCount > 0
                  ? 'Abrir panel de errores'
                  : 'Vista previa activa'
            }
          >
            {effectiveSyncStatus === 'ERROR' || totalErrorCount > 0 ? (
              <>
                <AlertTriangle size={11} />
                <span>{effectiveSyncStatus}</span>
                {totalErrorCount > 0 && <span>· {totalErrorCount} err</span>}
              </>
            ) : effectiveSyncStatus === 'SINCRONIZANDO' ||
              effectiveSyncStatus === 'VALIDANDO' ||
              effectiveSyncStatus === 'RECONEXIÓN' ? (
              <>
                <RefreshCw size={11} className="animate-spin" />
                <span>{effectiveSyncStatus}</span>
              </>
            ) : effectiveSyncStatus === 'DESACTUALIZADO' ||
              effectiveSyncStatus === 'PENDIENTE' ? (
              <>
                <AlertTriangle size={11} />
                <span>{effectiveSyncStatus}</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={11} />
                <span>{effectiveSyncStatus}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {syncState &&
        (syncState.activeRepair.active ||
          syncState.lastRollback ||
          syncState.previewState === 'stale' ||
          syncState.compileState === 'failed' ||
          syncState.conflicts.some((c) => !c.resolved)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[#0b1020] px-4 py-1.5 text-[11px] text-slate-300">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Código:{' '}
                <strong className="text-slate-100">
                  {syncState.savedCodeState === 'conflict'
                    ? 'conflicto'
                    : syncState.savedCodeState === 'unsaved'
                      ? 'sin guardar'
                      : syncState.savedCodeState === 'saved'
                        ? 'guardado'
                        : 'vacío'}
                </strong>
              </span>
              <span>
                Compilación:{' '}
                <strong
                  className={
                    syncState.compileState === 'failed'
                      ? 'text-rose-300'
                      : syncState.compileState === 'passed'
                        ? 'text-emerald-300'
                        : 'text-slate-200'
                  }
                >
                  {syncState.compileState}
                </strong>
              </span>
              <span>
                Ejecución:{' '}
                <strong
                  className={
                    syncState.executionState === 'failed' ||
                    syncState.executionState === 'rolled_back'
                      ? 'text-amber-300'
                      : 'text-slate-200'
                  }
                >
                  {syncState.executionState}
                </strong>
              </span>
              <span>
                Vista previa:{' '}
                <strong
                  className={
                    syncState.previewState === 'stale'
                      ? 'text-amber-300'
                      : syncState.previewState === 'error'
                        ? 'text-rose-300'
                        : 'text-emerald-300'
                  }
                >
                  {syncState.previewState === 'stale'
                    ? 'desactualizada'
                    : syncState.previewState === 'error'
                      ? 'con error'
                      : syncState.previewState === 'updating'
                        ? 'actualizando'
                        : 'actualizada'}
                </strong>
              </span>
              {syncState.activeRepair.active && (
                <span className="text-sky-300">
                  Autorreparación: {syncState.activeRepair.status}
                  {syncState.activeRepair.cycleNumber
                    ? ` (ciclo ${syncState.activeRepair.cycleNumber})`
                    : ''}
                </span>
              )}
              {syncState.lastRollback && (
                <span className="text-amber-300">
                  Rollback: {syncState.lastRollback.restoredFiles} archivo(s) restaurado(s)
                  {syncState.lastRollback.reason ? ` (${syncState.lastRollback.reason})` : ''}
                </span>
              )}
            </div>
            {syncState.previewState === 'stale' && (
              <button
                type="button"
                onClick={() => {
                  setPreviewErrors([]);
                  setPreviewVersion((v) => v + 1);
                }}
                className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-200 hover:bg-amber-500/25"
              >
                Refrescar vista previa
              </button>
            )}
          </div>
        )}

      <input
        ref={recoverZipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleRecoverProjectFromZip(f);
        }}
      />

      {(recoveryInfo.needed ||
        recoveryInfo.outcome === 'pending_source_import' ||
        recoveryInfo.outcome === 'metadata_only' ||
        recoveryInfo.outcome === 'partial') && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#A78BFA]/35 bg-[linear-gradient(90deg,rgba(88,28,135,0.28),rgba(14,116,144,0.18))] px-4 py-2.5 text-[12px] text-[#E9D5FF]">
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-[#F5F3FF]">
              {recoveryInfo.outcome === 'partial'
                ? 'Recuperación parcial:'
                : recoveryInfo.outcome === 'metadata_only' ||
                    recoveryInfo.outcome === 'pending_source_import'
                  ? 'Solo metadatos recuperados — código fuente pendiente:'
                  : 'Este proyecto aún no tiene archivos locales en este backend.'}
            </span>{' '}
            <span className="text-[#CBD5E1]">
              {recoveryInfo.message ||
                'Se buscarán snapshots, backups before-delete y respaldos ZIP antes de crear archivos por defecto. También puedes importar el ZIP original directamente aquí.'}
            </span>
          </div>
          {(recoveryInfo.requestedProjectId || activeProjectId) && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={recoveringWorkspace}
                onClick={() => void handleRecoverRequestedProject()}
                className="btn-base px-3 py-1.5 text-[11.5px] disabled:opacity-50"
              >
                <RefreshCw size={12} className={recoveringWorkspace ? 'animate-spin' : ''} />
                {recoveringWorkspace ? 'Buscando...' : 'Buscar respaldos locales'}
              </button>
              <button
                type="button"
                disabled={recoveringWorkspace}
                onClick={() => recoverZipInputRef.current?.click()}
                className="btn-base btn-primary px-3 py-1.5 text-[11.5px] disabled:opacity-50"
              >
                <Upload size={12} />
                Importar ZIP original
              </button>
            </div>
          )}
        </div>
      )}

    </>
  );
}
