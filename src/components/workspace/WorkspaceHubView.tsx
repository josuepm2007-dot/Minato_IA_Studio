import type { SyncStatusSnapshot, ProjectType, ProjectStatus, ProjectRecord, Conversation, ProjectTechInventory } from '../../types';
import { ProjectTechInventoryPanel } from '../ProjectTechInventoryPanel';
import { PROJECT_TYPES, PROJECT_STATUSES, getSyncBadgeInfo, getStorageLabel, isRemoteOnlyProject, getIntegrityBadge, getRecoveryOutcomeBadge, getPersistenceStatusBadge, formatDateShort } from './projectHelpers';
import { Search, RefreshCw, CheckSquare, Square, RotateCcw, Trash2, Folder, Cloud, HardDrive, Upload, Code2, Network, ShieldCheck, ShieldAlert, Copy, Download, Archive, Star } from 'lucide-react';
import {
  formatProjectBytes,
  isGhostProject,
  lastActivityLabel,
  projectSizeBytes,
  type DeletedProjectBackupInfo,
  type ProjectDateFilter,
  type ProjectLimitsInfo,
  type ProjectManualStateFilter,
  type ProjectSort,
} from '../../utils/projectLibrary';
import {
  PROJECT_MANUAL_STATE_INFO,
  PROJECT_MANUAL_STATE_NONE_BADGE_CLASS,
  PROJECT_MANUAL_STATE_NONE_LABEL,
  projectManualStateInfo,
  type ProjectManualState,
} from '../../../shared/projectManualState.ts';
import type { Dispatch, SetStateAction } from 'react';

interface WorkspaceHubViewProps {
  hubView: "hub" | "explorer" | "manage";
  setScopeTab: Dispatch<SetStateAction<"active" | "archived" | "trashed">>;
  scopeTab: "active" | "archived" | "trashed";
  scopeCounts: { active: number; archived: number; trashed: number; };
  syncSnapshot: SyncStatusSnapshot | undefined;
  projectSearch: string;
  setProjectSearch: Dispatch<SetStateAction<string>>;
  typeFilter: ProjectType | "all";
  setTypeFilter: Dispatch<SetStateAction<ProjectType | "all">>;
  statusFilter: "all" | ProjectStatus;
  setStatusFilter: Dispatch<SetStateAction<"all" | ProjectStatus>>;
  sortBy: ProjectSort;
  setSortBy: Dispatch<SetStateAction<ProjectSort>>;
  dateFilter: ProjectDateFilter;
  setDateFilter: Dispatch<SetStateAction<ProjectDateFilter>>;
  favoritesOnly: boolean;
  setFavoritesOnly: Dispatch<SetStateAction<boolean>>;
  manualStateFilter: ProjectManualStateFilter;
  setManualStateFilter: Dispatch<SetStateAction<ProjectManualStateFilter>>;
  manualStateCounts: Record<ProjectManualState | 'sin_estado', number>;
  handleSetManualState: (project: ProjectRecord, manualState: ProjectManualState | null) => Promise<void>;
  projectLimits: ProjectLimitsInfo | null;
  deletedBackups: DeletedProjectBackupInfo[];
  handleToggleFavorite: (project: ProjectRecord) => Promise<void>;
  handleRestoreDeletedBackup: (backup: DeletedProjectBackupInfo) => Promise<void>;
  activeProjectName: string;
  recordsLoadError: string;
  fetchAllProjectRecords: () => Promise<void>;
  onRefresh: (query?: string | undefined) => Promise<void>;
  filter: string;
  filteredProjects: ProjectRecord[];
  selectedTrashProjectIds: Set<string>;
  busyAction: boolean;
  setSelectedTrashProjectIds: Dispatch<SetStateAction<Set<string>>>;
  handleBulkRestoreProjects: (targets: ProjectRecord[]) => Promise<void>;
  handleBulkPermanentDeleteProjects: (targets: ProjectRecord[]) => Promise<void>;
  activeProjectId: string;
  activePath: string;
  busyProjectIds: Set<string>;
  conversations: Conversation[];
  toggleTrashProjectSelection: (projectId: string) => void;
  handleOpenDeletedFiles: (project: ProjectRecord) => Promise<void>;
  triggerRecoverZipForProject: (project: ProjectRecord) => void;
  techInventories: Record<string, ProjectTechInventory>;
  techLoadingIds: Set<string>;
  techErrors: Record<string, string>;
  fetchProjectTechInventory: (pid: string, forceRefresh?: boolean) => Promise<void>;
  setManagedProjectId: Dispatch<SetStateAction<string>>;
  setManageSubTab: Dispatch<SetStateAction<"overview" | "tech" | "versions" | "research" | "chats" | "activity">>;
  setHubView: Dispatch<SetStateAction<"hub" | "explorer" | "manage">>;
  handleRecoverProject: (project: ProjectRecord, openAfter?: "explorer" | "studio" | "none") => Promise<ProjectRecord | null>;
  activateProject: (project: ProjectRecord | { path: string; projectId?: string | undefined; }) => Promise<boolean>;
  onOpenInLiveStudio: ((projectPath: string, projectId?: string | undefined) => void | Promise<void>) | undefined;
  onOpenInGlobalChat: ((projectPath: string, projectId?: string | undefined) => void | Promise<void>) | undefined;
  handleSyncSingleProject: (project: ProjectRecord) => Promise<void>;
  handleBackupProject: (project: ProjectRecord) => Promise<void>;
  handleVerifyProject: (project: ProjectRecord) => Promise<void>;
  handleDuplicateProject: (project: ProjectRecord) => Promise<void>;
  handleExportZip: (project: ProjectRecord) => Promise<void>;
  handleArchiveToggle: (project: ProjectRecord) => Promise<void>;
  handleTrashProject: (project: ProjectRecord) => Promise<void>;
  handleRestoreProject: (project: ProjectRecord) => Promise<void>;
  handlePermanentDeleteProject: (project: ProjectRecord) => Promise<void>;
}

export function WorkspaceHubView({
  hubView, setScopeTab, scopeTab, scopeCounts,
  syncSnapshot, projectSearch, setProjectSearch, typeFilter,
  setTypeFilter, statusFilter, setStatusFilter, sortBy,
  setSortBy, recordsLoadError, fetchAllProjectRecords, onRefresh,
  filter, filteredProjects, selectedTrashProjectIds, busyAction,
  setSelectedTrashProjectIds, handleBulkRestoreProjects, handleBulkPermanentDeleteProjects, activeProjectId,
  activePath, busyProjectIds, conversations, toggleTrashProjectSelection,
  handleOpenDeletedFiles, triggerRecoverZipForProject, techInventories, techLoadingIds,
  techErrors, fetchProjectTechInventory, setManagedProjectId, setManageSubTab,
  setHubView, handleRecoverProject, activateProject, onOpenInLiveStudio,
  onOpenInGlobalChat, handleSyncSingleProject, handleBackupProject, handleVerifyProject,
  handleDuplicateProject, handleExportZip, handleArchiveToggle, handleTrashProject,
  handleRestoreProject, handlePermanentDeleteProject,
  dateFilter, setDateFilter, favoritesOnly, setFavoritesOnly,
  manualStateFilter, setManualStateFilter, manualStateCounts, handleSetManualState,
  projectLimits, deletedBackups, handleToggleFavorite, handleRestoreDeletedBackup,
  activeProjectName,
}: WorkspaceHubViewProps) {
  return (
    <>
      {/* HUB VIEW */}
      {hubView === 'hub' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-6xl space-y-4">
            {/* Fase 27: activo siempre evidente + tope N/tope con expulsiones */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00BFFF]/35 bg-[#00BFFF]/10 px-4 py-2.5 text-[12px]">
              <span className="text-[#E0F2FE]">
                Proyecto activo:{' '}
                <strong className="text-[#7DD3FC]">
                  {activeProjectName || 'ninguno (elige uno con Live Studio o Ver archivos)'}
                </strong>
              </span>
              {projectLimits && (
                <span
                  className={
                    projectLimits.count >= projectLimits.warnAt
                      ? 'font-medium text-amber-200'
                      : 'text-[#98A8CA]'
                  }
                  title="Al llegar al tope sale el proyecto más viejo que no sea favorito ni el activo; la expulsión queda contada aquí."
                >
                  Proyectos {projectLimits.count}/{projectLimits.max}
                  {projectLimits.count >= projectLimits.warnAt
                    ? ' · cerca del tope: al crear otro saldrá el más viejo no favorito'
                    : ''}
                  {projectLimits.evictedTotal > 0
                    ? ` · ${projectLimits.evictedTotal} expulsado(s) por tope${projectLimits.lastEvicted ? ` (último: ${projectLimits.lastEvicted.name})` : ''}`
                    : ''}
                </span>
              )}
            </div>
            {/* Search, Scope Tabs & Filters */}
            <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['active', 'archived', 'trashed'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setScopeTab(tab)}
                    className={`rounded-md border px-2.5 py-1 text-[12px] font-medium tabular-nums transition-colors ${
                      scopeTab === tab
                        ? 'border-sky-400/40 bg-sky-500/15 text-sky-200'
                        : 'border-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                    }`}
                  >
                    {tab === 'active'
                      ? `Activos (${scopeCounts.active})`
                      : tab === 'archived'
                        ? `Archivados (${scopeCounts.archived})`
                        : `Papelera (${scopeCounts.trashed})`}
                  </button>
                ))}
                {syncSnapshot && (
                  <span
                    className={`ml-2 text-[11px] font-medium ${
                      syncSnapshot.status === 'saved'
                        ? 'text-emerald-400'
                        : syncSnapshot.status === 'saving'
                          ? 'text-cyan-300'
                          : syncSnapshot.status === 'offline'
                            ? 'text-amber-300'
                            : syncSnapshot.status === 'pending'
                              ? 'text-indigo-300'
                              : 'text-rose-400'
                    }`}
                  >
                    {syncSnapshot.status === 'saved'
                      ? 'Guardado en Firebase'
                      : syncSnapshot.status === 'saving'
                        ? 'Guardando...'
                        : syncSnapshot.status === 'offline'
                          ? 'Sin conexión'
                          : syncSnapshot.status === 'pending'
                            ? `Pendiente (${syncSnapshot.pendingCount})`
                            : syncSnapshot.conflictDetected
                              ? 'Conflicto detectado'
                              : 'Error al guardar'}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 sm:flex-none">
                  <Search
                    size={14}
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#8EA0C2]"
                  />
                  <input
                    type="text"
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    placeholder="Buscar proyectos o stack..."
                    className="field-input w-full py-2 pl-9 text-[12px] sm:w-56"
                  />
                </div>
                <select
                  value={typeFilter}
                  onChange={(e) =>
                    setTypeFilter(e.target.value as ProjectType | 'all')
                  }
                  aria-label="Filtrar por tipo"
                  className="field-input py-2 text-[12px]"
                >
                  <option value="all">Todos los tipos</option>
                  {PROJECT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as ProjectStatus | 'all')
                  }
                  aria-label="Filtrar por estado"
                  className="field-input py-2 text-[12px]"
                >
                  <option value="all">Todos los estados</option>
                  {PROJECT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <select
                  value={manualStateFilter}
                  onChange={(e) =>
                    setManualStateFilter(e.target.value as ProjectManualStateFilter)
                  }
                  aria-label="Filtrar por estado manual"
                  className="field-input py-2 text-[12px]"
                  title="Estado que tú marcas en cada proyecto"
                >
                  <option value="all">
                    Mi estado: todos ({Object.values(manualStateCounts).reduce((a, b) => a + b, 0)})
                  </option>
                  {PROJECT_MANUAL_STATE_INFO.map((info) => (
                    <option key={info.value} value={info.value}>
                      {info.label} ({manualStateCounts[info.value]})
                    </option>
                  ))}
                  <option value="sin_estado">
                    {PROJECT_MANUAL_STATE_NONE_LABEL} ({manualStateCounts.sin_estado})
                  </option>
                </select>
                <select
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as ProjectDateFilter)}
                  aria-label="Filtrar por fecha"
                  className="field-input py-2 text-[12px]"
                >
                  <option value="all">Cualquier fecha</option>
                  <option value="today">Últimas 24 h</option>
                  <option value="week">Última semana</option>
                  <option value="month">Último mes</option>
                </select>
                <button
                  type="button"
                  onClick={() => setFavoritesOnly(!favoritesOnly)}
                  aria-pressed={favoritesOnly}
                  className={`btn-base px-2.5 py-2 text-[12px] ${favoritesOnly ? 'border border-amber-300/50 bg-amber-400/15 text-amber-200' : ''}`}
                  title="Mostrar solo favoritos (siempre van arriba)"
                >
                  <Star size={12} className={favoritesOnly ? 'fill-amber-300 text-amber-300' : ''} />
                  Favoritos
                </button>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as ProjectSort)}
                  aria-label="Ordenar proyectos"
                  className="field-input py-2 text-[12px]"
                >
                  <option value="recent">Más recientes</option>
                  <option value="oldest">Más antiguos</option>
                  <option value="name">Nombre A-Z</option>
                  <option value="size">Más grandes</option>
                  <option value="errors">Con errores primero</option>
                </select>
              </div>
            </div>

            {recordsLoadError && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-2 text-[12px] text-amber-200">
                <span>{recordsLoadError}</span>
                <button
                  type="button"
                  onClick={() => {
                    void fetchAllProjectRecords();
                    void onRefresh(filter);
                  }}
                  className="btn-base px-2.5 py-1 text-[11px] text-amber-100"
                >
                  <RefreshCw size={11} />
                  Reintentar
                </button>
              </div>
            )}

            {scopeTab === 'trashed' && filteredProjects.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A78BFA]/30 bg-[linear-gradient(90deg,rgba(88,28,135,0.22),rgba(14,116,144,0.14))] px-4 py-2.5 text-[12px]">
                <div className="flex flex-wrap items-center gap-2 text-[#E9D5FF]">
                  <span className="font-medium">
                    Papelera: {filteredProjects.length} proyecto(s) visible(s)
                  </span>
                  {selectedTrashProjectIds.size > 0 && (
                    <span className="text-[#7DD3FC]">
                      · {selectedTrashProjectIds.size} seleccionado(s)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => {
                      const allSelected = filteredProjects.every((p) =>
                        selectedTrashProjectIds.has(p.projectId)
                      );
                      setSelectedTrashProjectIds(
                        allSelected
                          ? new Set()
                          : new Set(filteredProjects.map((p) => p.projectId))
                      );
                    }}
                    className="btn-base px-2.5 py-1 text-[12px]"
                  >
                    {filteredProjects.every((p) => selectedTrashProjectIds.has(p.projectId)) ? (
                      <CheckSquare size={12} />
                    ) : (
                      <Square size={12} />
                    )}
                    {filteredProjects.every((p) => selectedTrashProjectIds.has(p.projectId))
                      ? 'Deseleccionar todos'
                      : 'Seleccionar todos'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction || selectedTrashProjectIds.size === 0}
                    onClick={() => {
                      const targets = filteredProjects.filter((p) =>
                        selectedTrashProjectIds.has(p.projectId)
                      );
                      void handleBulkRestoreProjects(targets);
                    }}
                    className="btn-base btn-primary px-3 py-1 text-[12px] disabled:opacity-50"
                  >
                    <RotateCcw size={12} />
                    Restaurar seleccionados ({selectedTrashProjectIds.size})
                  </button>
                  <button
                    type="button"
                    disabled={busyAction || selectedTrashProjectIds.size === 0}
                    onClick={() => {
                      const targets = filteredProjects.filter((p) =>
                        selectedTrashProjectIds.has(p.projectId)
                      );
                      void handleBulkPermanentDeleteProjects(targets);
                    }}
                    className="btn-base border border-rose-400/45 bg-rose-500/15 px-3 py-1 text-[12px] text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    <Trash2 size={12} />
                    Eliminar permanentemente seleccionados ({selectedTrashProjectIds.size})
                  </button>
                </div>
              </div>
            )}

            {scopeTab === 'trashed' && deletedBackups.length > 0 && (
              <div className="mb-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-[12px] text-emerald-100">
                <div className="font-medium">
                  Respaldos previos al borrado ({deletedBackups.length}
                  {projectLimits?.deletedBackupsMax ? `/${projectLimits.deletedBackupsMax}` : ''}):
                  lo borrado definitivamente se puede restaurar desde aquí
                </div>
                <ul className="mt-1.5 space-y-1">
                  {deletedBackups.map((b) => (
                    <li key={b.backupId} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {b.name} · {formatProjectBytes(b.sizeBytes)} · {b.fileCount} archivo(s) ·
                        borrado {formatDateShort(b.deletedAt)}
                        {b.excludedSensitiveCount > 0
                          ? ` · ${b.excludedSensitiveCount} sensible(s) no respaldados`
                          : ''}
                      </span>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleRestoreDeletedBackup(b)}
                        className="btn-base px-2.5 py-1 text-[12px] text-emerald-200 disabled:opacity-50"
                      >
                        <RotateCcw size={12} />
                        Restaurar
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {filteredProjects.length === 0 ? (
              <div className="glass-card flex flex-col items-center justify-center rounded-xl border-dashed p-12 text-center">
                <Folder size={30} className="mb-3 text-[#8EA0C2]" />
                <h3 className="font-display text-[15px] font-semibold text-[#F1F5FF]">
                  {scopeTab === 'active'
                    ? 'No hay proyectos que coincidan'
                    : scopeTab === 'archived'
                      ? 'Sin proyectos archivados'
                      : 'La papelera está vacía'}
                </h3>
                <p className="mt-1 max-w-md text-[12px] text-[#98A8CA]">
                  Crea un proyecto estructurado con plantilla, importa un ZIP o ajusta los filtros de búsqueda.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {filteredProjects.map((proj) => {
                  const isCurrent = activeProjectId
                    ? proj.projectId === activeProjectId
                    : Boolean(activePath) && proj.path === activePath;
                  const isBusy = busyProjectIds.has(proj.projectId);
                  const syncBadge = getSyncBadgeInfo(proj);
                  const storageInfo = getStorageLabel(proj);
                  const remoteOnly = isRemoteOnlyProject(proj);
                  const trashedSelected = selectedTrashProjectIds.has(proj.projectId);
                  const linkedConvCount = conversations.filter(
                    (c) => !c.deletedAt && c.projectId === proj.projectId
                  ).length;
                  const fileCountLabel = remoteOnly
                    ? 'Sin copia local'
                    : typeof proj.fileCount === 'number'
                      ? `${proj.fileCount} archivo(s)${typeof proj.folderCount === 'number' ? ` · ${proj.folderCount} carpeta(s)` : ''}`
                      : 'Archivos locales';
                  const integrityBadge = getIntegrityBadge(proj);
                  const deletedBackupCount = proj.deletedBackupCount || 0;
                  return (
                    <article
                      key={proj.projectId}
                      className={`glass-card flex min-w-0 flex-col justify-between gap-4 rounded-xl p-5 transition-all ${
                        trashedSelected
                          ? 'ring-1 ring-[#A78BFA]/70'
                          : isCurrent
                            ? 'ring-1 ring-[#00BFFF]/45'
                            : 'hover:border-[#A78BFA]/35'
                      }`}
                    >
                      <div className="min-w-0 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {Boolean(proj.deletedAt) && (
                                <button
                                  type="button"
                                  onClick={() => toggleTrashProjectSelection(proj.projectId)}
                                  aria-label={`Seleccionar ${proj.name}`}
                                  className="text-[#A78BFA] hover:text-[#7DD3FC]"
                                >
                                  {trashedSelected ? (
                                    <CheckSquare size={15} className="text-[#00BFFF]" />
                                  ) : (
                                    <Square size={15} />
                                  )}
                                </button>
                              )}
                              <h3 className="font-display truncate text-[16px] font-semibold text-[#F1F5FF]">
                                {proj.name}
                              </h3>
                              {isCurrent && (
                                <span className="tahoe-chip shrink-0 border border-[#00BFFF]/35 bg-[#00BFFF]/15 text-[11px] font-semibold text-[#7DD3FC]">
                                  Activo
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleFavorite(proj)}
                                aria-pressed={Boolean(proj.favorite)}
                                aria-label={proj.favorite ? `Quitar ${proj.name} de favoritos` : `Marcar ${proj.name} favorito`}
                                title={proj.favorite ? 'Favorito: siempre arriba. Clic para quitar.' : 'Marcar favorito: quedará arriba'}
                                className="shrink-0 rounded p-1 text-slate-400 hover:text-amber-300 disabled:opacity-40"
                              >
                                <Star size={14} className={proj.favorite ? 'fill-amber-300 text-amber-300' : ''} />
                              </button>
                              {(() => {
                                const info = projectManualStateInfo(proj.manualState);
                                return (
                                  <span
                                    className={`tahoe-chip inline-flex shrink-0 items-center gap-1.5 border text-[11px] font-semibold ${info ? info.badgeClassName : PROJECT_MANUAL_STATE_NONE_BADGE_CLASS}`}
                                    title={info ? `Estado marcado por ti: ${info.label}` : 'Todavía no marcas el estado de este proyecto'}
                                  >
                                    <span className={`h-2 w-2 rounded-full ${info ? info.dotClassName : 'bg-slate-400'}`} />
                                    {info ? info.label : PROJECT_MANUAL_STATE_NONE_LABEL}
                                  </span>
                                );
                              })()}
                              <select
                                value={proj.manualState ?? ''}
                                disabled={isBusy}
                                onChange={(e) =>
                                  void handleSetManualState(
                                    proj,
                                    e.target.value === ''
                                      ? null
                                      : (e.target.value as ProjectManualState)
                                  )
                                }
                                aria-label={`Estado manual de ${proj.name}`}
                                title="Marca el estado de este proyecto; se guarda en el servidor"
                                className="field-input shrink-0 py-1 text-[11px] disabled:opacity-40"
                              >
                                <option value="">{PROJECT_MANUAL_STATE_NONE_LABEL}</option>
                                {PROJECT_MANUAL_STATE_INFO.map((info) => (
                                  <option key={info.value} value={info.value}>
                                    {info.label}
                                  </option>
                                ))}
                              </select>
                              {isGhostProject(proj) && !remoteOnly && (
                                <span
                                  className="tahoe-chip shrink-0 border border-rose-400/45 bg-rose-500/15 text-[11px] font-semibold text-rose-200"
                                  title="Hay registro pero la carpeta local no existe en este equipo. No está sano: recupéralo o bórralo."
                                >
                                  Carpeta ausente
                                </span>
                              )}
                              <span
                                title={proj.lastSyncError || syncBadge.label}
                                className={`tahoe-chip shrink-0 border text-[11px] ${syncBadge.className}`}
                              >
                                {syncBadge.label}
                              </span>
                              {(() => {
                                const recBadge = getRecoveryOutcomeBadge(proj);
                                if (!recBadge) return null;
                                return (
                                  <span
                                    title={proj.recoveryReport?.message || recBadge.label}
                                    className={`tahoe-chip shrink-0 border text-[11px] ${recBadge.className}`}
                                  >
                                    {recBadge.label}
                                  </span>
                                );
                              })()}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[#98A8CA]">
                              <span className="rounded-md border border-[var(--border-hairline)] bg-[rgba(8,12,26,0.72)] px-2 py-0.5 font-mono text-[11px] text-[#A78BFA]">
                                {proj.projectType}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] text-[#CBD5E1]">
                                {storageInfo.isCloud ? (
                                  <Cloud size={11} className="text-[#A78BFA]" />
                                ) : (
                                  <HardDrive size={11} className="text-[#7DD3FC]" />
                                )}
                                {storageInfo.label}
                              </span>
                              {integrityBadge && !remoteOnly && (
                                <span
                                  title={integrityBadge.title}
                                  className={`tahoe-chip shrink-0 border text-[11px] ${integrityBadge.className}`}
                                >
                                  {integrityBadge.label}
                                </span>
                              )}
                              {(() => {
                                const persistBadge = getPersistenceStatusBadge(proj);
                                if (!persistBadge) return null;
                                return (
                                  <span
                                    title={persistBadge.title}
                                    className={`tahoe-chip shrink-0 border text-[11px] ${persistBadge.className}`}
                                  >
                                    {persistBadge.label}
                                  </span>
                                );
                              })()}
                              <span>· {fileCountLabel}</span>
                              {!remoteOnly && !isGhostProject(proj) && (
                                <span title="Tamaño real en disco, sin node_modules/.git">
                                  · {formatProjectBytes(projectSizeBytes(proj))}
                                </span>
                              )}
                              <span>· {proj.status}</span>
                              <span>· v{proj.versionCount || 0}</span>
                              {proj.lastRemoteBackupAt && (
                                <span
                                  className="text-emerald-300/85"
                                  title={`Último respaldo remoto confirmado: ${proj.lastRemoteBackupAt}`}
                                >
                                  · Último respaldo: {formatDateShort(proj.lastRemoteBackupAt)}
                                </span>
                              )}
                              {proj.lastRemoteVersionId && (
                                <span
                                  className="font-mono text-[11px] text-emerald-200/80"
                                  title={`Última versión remota confirmada en GitHub: ${proj.lastRemoteVersionId}`}
                                >
                                  · Remota: {proj.lastRemoteVersionId}
                                </span>
                              )}
                              {proj.deletedAt && (
                                <span className="text-rose-200/90">
                                  · Papelera: {formatDateShort(proj.deletedAt)}
                                </span>
                              )}
                              {proj.archived && proj.archivedAt && !proj.deletedAt && (
                                <span className="text-amber-200/90">
                                  · Archivado: {formatDateShort(proj.archivedAt)}
                                </span>
                              )}
                              {linkedConvCount > 0 && (
                                <span>· {linkedConvCount} chat(s)</span>
                              )}
                              {deletedBackupCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => void handleOpenDeletedFiles(proj)}
                                  className="inline-flex items-center gap-1 rounded border border-[#00BFFF]/35 bg-[#00BFFF]/12 px-1.5 py-0.5 text-[11px] font-medium text-[#7DD3FC] hover:bg-[#00BFFF]/22"
                                  title="Ver y recuperar archivos eliminados de este proyecto"
                                >
                                  <Trash2 size={10} />
                                  {deletedBackupCount} eliminado(s)
                                </button>
                              )}
                            </div>
                          </div>

                          <span
                            className="shrink-0 font-mono text-[11px] text-[#8EA0C2]"
                            title={proj.diskUpdatedAt ? 'Último cambio real en disco' : 'Fecha del registro (sin carpeta local que leer)'}
                          >
                            {formatDateShort(proj.diskUpdatedAt || proj.updatedAt)}
                          </span>
                        </div>

                        {(remoteOnly ||
                          proj.recoveryOutcome === 'pending_source_import' ||
                          proj.recoveryOutcome === 'metadata_only' ||
                          proj.recoveryOutcome === 'partial') &&
                          !proj.deletedAt && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#A78BFA]/25 bg-[#A78BFA]/10 px-3 py-1.5 text-[12px] text-[#DDD6FE]">
                              <span className="min-w-0 flex-1">
                                {proj.recoveryReport?.message ||
                                  (proj.recoveryOutcome === 'partial'
                                    ? 'Recuperación parcial: algunos archivos podrían faltar o tener conflictos.'
                                    : 'Solo metadatos disponibles. Se buscará respaldo real (snapshots, backups o ZIP) antes de inicializar.')}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => triggerRecoverZipForProject(proj)}
                                className="inline-flex shrink-0 items-center gap-1 rounded border border-[#00BFFF]/40 bg-[#00BFFF]/15 px-2 py-0.5 text-[11px] font-medium text-[#7DD3FC] hover:bg-[#00BFFF]/25 disabled:opacity-50"
                                title="Restaurar el código fuente original desde un archivo ZIP en este mismo projectId"
                              >
                                <Upload size={10} />
                                Importar ZIP original
                              </button>
                            </div>
                          )}

                        {proj.syncStatus === 'conflict' && (
                          <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-200">
                            Conflicto detectado con Firebase. Revisa y sincroniza antes de sobrescribir.
                          </div>
                        )}

                        {proj.description && (
                          <p className="line-clamp-2 text-[12px] leading-relaxed text-[#CBD5E1]">
                            {proj.description}
                          </p>
                        )}
                        {proj.goal && (
                          <p className="line-clamp-1 text-[12px] text-[#98A8CA]">
                            Objetivo: {proj.goal}
                          </p>
                        )}
                        <p className="text-[12px] text-[#98A8CA]" title="Qué corrida tocó este proyecto por última vez">
                          {lastActivityLabel(proj)}
                        </p>
                        <ProjectTechInventoryPanel
                          inventory={techInventories[proj.projectId] || null}
                          loading={techLoadingIds.has(proj.projectId)}
                          error={techErrors[proj.projectId] || ''}
                          remoteOnly={remoteOnly}
                          fallbackTechStack={proj.techStack}
                          variant="compact"
                          onRefresh={() => void fetchProjectTechInventory(proj.projectId, true)}
                          onOpenFullView={() => {
                            setManagedProjectId(proj.projectId);
                            setManageSubTab('tech');
                            setHubView('manage');
                          }}
                        />
                      </div>

                      {/* Quick Actions */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3.5">
                        {!proj.deletedAt ? (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                title={
                                  remoteOnly
                                    ? 'Inicializar workspace editable preservando ID de Firebase y abrir en Live Studio'
                                    : 'Abrir en Live Studio para ver, crear, editar y previsualizar archivos'
                                }
                                onClick={async () => {
                                  if (remoteOnly) {
                                    await handleRecoverProject(proj, 'studio');
                                    return;
                                  }
                                  const activated = await activateProject(proj);
                                  if (activated) await onOpenInLiveStudio?.(proj.path, proj.projectId);
                                }}
                                className={`btn-base px-3 py-1.5 text-[12px] disabled:opacity-50 ${
                                  remoteOnly
                                    ? 'border border-[#A78BFA]/45 bg-[#A78BFA]/18 text-[#E9D5FF] hover:bg-[#A78BFA]/28'
                                    : 'btn-primary text-[#F1F5FF]'
                                }`}
                              >
                                <Code2 size={12} />
                                {isBusy && remoteOnly
                                  ? 'Recuperando...'
                                  : remoteOnly
                                    ? 'Recuperar y abrir Studio'
                                    : 'Live Studio'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                title={
                                  remoteOnly
                                    ? 'Recuperar workspace local para explorar y editar archivos'
                                    : 'Explorar y editar archivos del proyecto'
                                }
                                onClick={async () => {
                                  if (remoteOnly) {
                                    await handleRecoverProject(proj, 'explorer');
                                    return;
                                  }
                                  const activated = await activateProject(proj);
                                  if (activated) setHubView('explorer');
                                }}
                                className="btn-base px-2.5 py-1.5 text-[12px] text-[#7DD3FC] disabled:opacity-50"
                              >
                                <Folder size={12} />
                                Ver archivos
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  if (remoteOnly) {
                                    const recovered = await handleRecoverProject(proj, 'none');
                                    if (recovered) {
                                      await onOpenInGlobalChat?.(recovered.path, recovered.projectId);
                                    }
                                    return;
                                  }
                                  const activated = await activateProject(proj);
                                  if (activated) await onOpenInGlobalChat?.(proj.path, proj.projectId);
                                }}
                                className="btn-base px-2.5 py-1.5 text-[12px] disabled:opacity-50"
                              >
                                <Network size={12} />
                                Chat Global
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSyncSingleProject(proj)}
                                title="Sincronizar metadatos con Firebase"
                                className="btn-base px-2.5 py-1.5 text-[12px] disabled:opacity-50"
                              >
                                <RefreshCw size={12} className={isBusy ? 'animate-spin' : ''} />
                                Sincronizar
                              </button>
                              {!remoteOnly && proj.localExists !== false && proj.persistenceStatus !== 'METADATA_ONLY' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleBackupProject(proj)}
                                    title="Crear snapshot completo SHA-256 en almacén CAS local (y respaldo remoto si está configurado)"
                                    className="btn-base px-2.5 py-1.5 text-[12px] text-[#7DD3FC] disabled:opacity-50"
                                  >
                                    <ShieldCheck size={12} />
                                    Respaldar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleVerifyProject(proj)}
                                    title="Verificar integridad real SHA-256 de todos los archivos del proyecto"
                                    className="btn-base px-2.5 py-1.5 text-[12px] disabled:opacity-50"
                                  >
                                    <ShieldAlert size={12} />
                                    Verificar
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setManagedProjectId(proj.projectId);
                                  setHubView('manage');
                                }}
                                className="btn-base px-2.5 py-1.5 text-[12px] disabled:opacity-50"
                              >
                                Administrar
                              </button>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy || remoteOnly}
                                onClick={() => handleDuplicateProject(proj)}
                                title={remoteOnly ? 'Duplicar requiere archivos locales' : 'Duplicar proyecto'}
                                className="btn-base btn-ghost p-1.5 text-[#98A8CA] hover:text-[#F1F5FF] disabled:opacity-40"
                              >
                                <Copy size={13} />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || remoteOnly}
                              onClick={() => handleExportZip(proj)}
                              title={remoteOnly ? 'Exportar ZIP requiere archivos locales' : 'Exportar ZIP'}
                              className="btn-base btn-ghost p-1.5 text-slate-400 hover:text-sky-300 disabled:opacity-40"
                            >
                              <Download size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleArchiveToggle(proj)}
                              title={proj.archived ? 'Desarchivar' : 'Archivar'}
                              className="btn-base btn-ghost p-1.5 text-slate-400 hover:text-amber-300 disabled:opacity-40"
                            >
                              <Archive size={13} />
                            </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleTrashProject(proj)}
                                title="Mover a papelera"
                                className="btn-base btn-ghost p-1.5 text-[#98A8CA] hover:text-[#FCA5A5] disabled:opacity-40"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRestoreProject(proj)}
                              className="btn-base px-2.5 py-1 text-[12px] text-emerald-300 disabled:opacity-50"
                            >
                              <RotateCcw size={12} />
                              Restaurar
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handlePermanentDeleteProject(proj)}
                              className="btn-base btn-danger px-2.5 py-1 text-[12px] disabled:opacity-50"
                            >
                              <Trash2 size={12} />
                              {isBusy ? 'Eliminando...' : 'Eliminar definitivo'}
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

    </>
  );
}
