import type { ProjectRecord } from '../../types';
import { formatBytesCompact } from './projectHelpers';
import type { ZipImportUiProgress } from './projectHelpers';
import type { ProjectLimitsInfo } from '../../utils/projectLibrary';
import { Folder, Code2, History, Upload, FolderPlus, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { RefObject, Dispatch, SetStateAction } from 'react';

interface WorkspaceHeaderProps {
  zipInputRef: RefObject<HTMLInputElement | null>;
  handleImportZip: (file: File) => Promise<void>;
  recoverZipInputRef: RefObject<HTMLInputElement | null>;
  recoverZipTargetRef: RefObject<ProjectRecord | null>;
  handleRecoverProjectFromZip: (project: ProjectRecord, file: File) => Promise<void>;
  setHubView: Dispatch<SetStateAction<"hub" | "explorer" | "manage">>;
  hubView: "hub" | "explorer" | "manage";
  allRecords: ProjectRecord[];
  managedProjectId: string;
  activeProjectId: string;
  setManagedProjectId: Dispatch<SetStateAction<string>>;
  busyAction: boolean;
  setCreateOpen: Dispatch<SetStateAction<boolean>>;
  projectLimits: ProjectLimitsInfo | null;
  persistenceSysStatus: { remoteConfigured: boolean; ephemeralContainerWarning: boolean; pendingBackups: number; failedBackups: number; lastStoreError: string | null; adapters: { id: string; name: string; configured: boolean; available: boolean; detail: string; }[]; } | null;
  zipImportProgress: ZipImportUiProgress | null;
  handleCancelZipImport: () => Promise<void>;
}

export function WorkspaceHeader({
  zipInputRef, handleImportZip, recoverZipInputRef, recoverZipTargetRef,
  handleRecoverProjectFromZip, setHubView, hubView, allRecords,
  managedProjectId, activeProjectId, setManagedProjectId, busyAction, projectLimits,
  setCreateOpen, persistenceSysStatus, zipImportProgress, handleCancelZipImport,
}: WorkspaceHeaderProps) {
  return (
    <>
      {/* Hidden ZIP import input */}
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportZip(f);
        }}
      />
      {/* Hidden per-project ZIP recovery input (preserves exact projectId) */}
      <input
        ref={recoverZipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const target = recoverZipTargetRef.current;
          if (f && target) void handleRecoverProjectFromZip(target, f);
        }}
      />

      {/* Top Proyectos Hub Sub-bar */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHubView('hub')}
            className={`btn-base py-1.5 text-[12px] ${
              hubView === 'hub' ? 'btn-primary' : ''
            }`}
          >
            <Folder size={13} />
            Proyectos ({allRecords.filter((p) => !p.deletedAt).length})
          </button>
          <button
            type="button"
            onClick={() => setHubView('explorer')}
            className={`btn-base py-1.5 text-[12px] ${
              hubView === 'explorer' ? 'btn-primary' : ''
            }`}
          >
            <Code2 size={13} />
            Explorador y Editor
          </button>
          <button
            type="button"
            onClick={() => {
              if (!managedProjectId && activeProjectId) {
                setManagedProjectId(activeProjectId);
              }
              setHubView('manage');
            }}
            className={`btn-base py-1.5 text-[12px] ${
              hubView === 'manage' ? 'btn-primary' : ''
            }`}
          >
            <History size={13} />
            Administrar y Versiones
          </button>
          <span className="ml-2 text-[11.5px] text-[#98A8CA]" title="Proyecto activo ahora mismo">
            Activo:{' '}
            <strong className="text-[#7DD3FC]">
              {allRecords.find((p) => p.projectId === activeProjectId)?.name || 'ninguno'}
            </strong>
            {projectLimits ? ` · ${projectLimits.count}/${projectLimits.max} proyectos` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction}
            onClick={() => zipInputRef.current?.click()}
            className="btn-base py-1.5 text-[12px]"
          >
            <Upload size={13} />
            Importar ZIP
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="btn-base btn-primary py-1.5 text-[12px]"
          >
            <FolderPlus size={13} />
            Nuevo proyecto
          </button>
        </div>
      </div>

      {/* Free Storage & Persistence Status Banner */}
      {persistenceSysStatus && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-b px-5 py-1.5 text-[11px] ${
            persistenceSysStatus.ephemeralContainerWarning
              ? 'border-amber-400/25 bg-amber-500/10 text-amber-100'
              : 'border-[var(--border-hairline)] bg-[rgba(8,12,26,0.55)] text-[#98A8CA]'
          }`}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {persistenceSysStatus.ephemeralContainerWarning ? (
              <ShieldAlert size={13} className="shrink-0 text-amber-300" />
            ) : (
              <ShieldCheck size={13} className="shrink-0 text-emerald-300" />
            )}
            <span className="truncate">
              <strong>Almacenamiento gratuito (sin facturación):</strong> CAS local SHA-256 activo
              {persistenceSysStatus.ephemeralContainerWarning
                ? ' · Contenedor efímero sin volumen persistente (exporta ZIP o activa respaldo remoto en GitHub privado)'
                : ''}
              {persistenceSysStatus.remoteConfigured
                ? ' · Respaldo remoto GitHub privado configurado'
                : ' · Respaldo remoto opcional (GitHub privado) no configurado'}
            </span>
          </span>
          {(persistenceSysStatus.pendingBackups > 0 || persistenceSysStatus.failedBackups > 0) && (
            <span className="shrink-0 font-mono text-[10.5px]">
              {persistenceSysStatus.pendingBackups} pendiente(s) · {persistenceSysStatus.failedBackups} error(es)
            </span>
          )}
        </div>
      )}

      {/* Live ZIP Import Progress Banner */}
      {zipImportProgress && (() => {
        const isUploading =
          zipImportProgress.phase === 'uploading' || zipImportProgress.phase === 'preparing';
        const uploadPct =
          zipImportProgress.totalBytes > 0
            ? Math.min(
                100,
                Math.round((zipImportProgress.uploadedBytes / zipImportProgress.totalBytes) * 100)
              )
            : 0;
        const extractPct =
          zipImportProgress.totalFiles > 0
            ? Math.min(
                100,
                Math.round((zipImportProgress.extractedFiles / zipImportProgress.totalFiles) * 100)
              )
            : 0;
        const displayPct = isUploading
          ? uploadPct
          : zipImportProgress.phase === 'assembling'
            ? 100
            : zipImportProgress.phase === 'finalizing'
              ? 100
              : extractPct;
        const phaseLabel =
          zipImportProgress.phase === 'preparing'
            ? 'Preparando subida...'
            : zipImportProgress.phase === 'uploading'
              ? zipImportProgress.totalChunks > 1
                ? `Subiendo fragmento ${zipImportProgress.chunkIndex}/${zipImportProgress.totalChunks} (${formatBytesCompact(zipImportProgress.uploadedBytes)} / ${formatBytesCompact(zipImportProgress.totalBytes)})`
                : `Subiendo ${formatBytesCompact(zipImportProgress.totalBytes)}...`
              : zipImportProgress.phase === 'assembling'
                ? 'Ensamblando archivo ZIP en el servidor...'
                : zipImportProgress.phase === 'finalizing'
                  ? 'Registrando proyecto y verificando archivos...'
                  : zipImportProgress.totalFiles > 0
                    ? `Extrayendo ${zipImportProgress.extractedFiles}/${zipImportProgress.totalFiles} archivos (lote ${zipImportProgress.batchIndex}/${zipImportProgress.totalBatches})`
                    : 'Analizando entradas del archivo ZIP...';

        return (
          <div className="border-b border-sky-400/25 bg-slate-950/90 px-5 py-2.5 backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="truncate font-medium text-sky-200">
                    {zipImportProgress.fileName} — {phaseLabel}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-sky-300">
                    {displayPct}%
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 transition-all duration-300"
                    style={{ width: `${Math.max(4, displayPct)}%` }}
                  />
                </div>
              </div>
              {zipImportProgress.uploadId && (
                <button
                  type="button"
                  onClick={() => void handleCancelZipImport()}
                  className="btn-base py-1 text-[11.5px] text-rose-300 hover:border-rose-400/40 hover:bg-rose-500/15"
                >
                  <X size={12} />
                  Cancelar
                </button>
              )}
            </div>
          </div>
        );
      })()}

    </>
  );
}
