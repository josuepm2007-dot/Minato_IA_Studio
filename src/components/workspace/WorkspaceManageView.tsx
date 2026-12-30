import type { ProjectRecord, ProjectVersionSnapshot, ProjectResearchItem, Conversation, ProjectTechInventory, ProjectType, ProjectStatus, ProjectActivitySummary, WorkspaceFile, OperationLog } from '../../types';
import { ProjectTechInventoryPanel } from '../ProjectTechInventoryPanel';
import { getSyncBadgeInfo, getPersistenceStatusBadge, formatDateShort, isRemoteOnlyProject, PROJECT_TYPES, PROJECT_STATUSES } from './projectHelpers';
import type { VersionDiffItem } from './projectHelpers';
import { Network, Code2, Upload, Trash2, Brain, Edit3, Boxes, GitCompare, Globe, MessageSquare, Activity, Copy, Download, Save, Plus, RotateCcw, ExternalLink, Star } from 'lucide-react';
import { formatProjectBytes, isGhostProject, lastActivityLabel, projectSizeBytes } from '../../utils/projectLibrary';
import type { Dispatch, SetStateAction } from 'react';

interface WorkspaceManageViewProps {
  hubView: "hub" | "explorer" | "manage";
  managedProject: ProjectRecord;
  activeProjectId: string;
  activePath: string;
  handleToggleFavorite: (project: ProjectRecord) => Promise<void>;
  setManagedProjectId: Dispatch<SetStateAction<string>>;
  allRecords: ProjectRecord[];
  onOpenInGlobalChat: ((projectPath: string, projectId?: string | undefined) => void | Promise<void>) | undefined;
  activateProject: (project: ProjectRecord | { path: string; projectId?: string | undefined; }) => Promise<boolean>;
  busyProjectIds: Set<string>;
  handleRecoverProject: (project: ProjectRecord, openAfter?: "explorer" | "studio" | "none") => Promise<ProjectRecord | null>;
  onOpenInLiveStudio: ((projectPath: string, projectId?: string | undefined) => void | Promise<void>) | undefined;
  triggerRecoverZipForProject: (project: ProjectRecord) => void;
  handleOpenDeletedFiles: (project: ProjectRecord) => Promise<void>;
  onOpenProjectMemory: (() => void) | undefined;
  versions: ProjectVersionSnapshot[];
  projectResearch: ProjectResearchItem[];
  projectConversations: Conversation[];
  setManageSubTab: Dispatch<SetStateAction<"overview" | "tech" | "versions" | "research" | "chats" | "activity">>;
  manageSubTab: "overview" | "tech" | "versions" | "research" | "chats" | "activity";
  techInventories: Record<string, ProjectTechInventory>;
  techLoadingIds: Set<string>;
  techErrors: Record<string, string>;
  fetchProjectTechInventory: (pid: string, forceRefresh?: boolean) => Promise<void>;
  editMeta: { name: string; description: string; goal: string; projectType: ProjectType; techStack: string; customInstructions: string; status: ProjectStatus; } | null;
  setEditMeta: Dispatch<SetStateAction<{ name: string; description: string; goal: string; projectType: ProjectType; techStack: string; customInstructions: string; status: ProjectStatus; } | null>>;
  handleDuplicateProject: (project: ProjectRecord) => Promise<void>;
  handleExportZip: (project: ProjectRecord) => Promise<void>;
  busyAction: boolean;
  handleSaveProjectMeta: () => Promise<void>;
  diffFrom: string;
  setDiffFrom: Dispatch<SetStateAction<string>>;
  diffTo: string;
  setDiffTo: Dispatch<SetStateAction<string>>;
  handleCompareVersions: () => Promise<void>;
  handleCreateSnapshot: () => Promise<void>;
  versionDiffs: VersionDiffItem[] | null;
  setVersionDiffs: Dispatch<SetStateAction<VersionDiffItem[] | null>>;
  handleRollbackVersion: (v: ProjectVersionSnapshot) => Promise<void>;
  handleDeleteResearchItem: (researchId: string) => Promise<void>;
  onCreateConversationForProject: ((projectId: string) => void | Promise<void>) | undefined;
  onOpenConversation: ((conversationId: string) => void | Promise<void>) | undefined;
  activitySummary: ProjectActivitySummary | null;
  files: WorkspaceFile[];
  operations: OperationLog[];
}

export function WorkspaceManageView({
  hubView, managedProject, activeProjectId, activePath, handleToggleFavorite, setManagedProjectId, allRecords,
  onOpenInGlobalChat, activateProject, busyProjectIds, handleRecoverProject,
  onOpenInLiveStudio, triggerRecoverZipForProject, handleOpenDeletedFiles, onOpenProjectMemory,
  versions, projectResearch, projectConversations, setManageSubTab,
  manageSubTab, techInventories, techLoadingIds, techErrors,
  fetchProjectTechInventory, editMeta, setEditMeta, handleDuplicateProject,
  handleExportZip, busyAction, handleSaveProjectMeta, diffFrom,
  setDiffFrom, diffTo, setDiffTo, handleCompareVersions,
  handleCreateSnapshot, versionDiffs, setVersionDiffs, handleRollbackVersion,
  handleDeleteResearchItem, onCreateConversationForProject, onOpenConversation, activitySummary,
  files, operations,
}: WorkspaceManageViewProps) {
  return (
    <>
      {/* MANAGE / VERSIONS / RESEARCH / ACTIVITY VIEW */}
      {hubView === 'manage' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {!managedProject ? (
            <div className="mx-auto max-w-2xl rounded-xl border border-dashed border-slate-800 p-8 text-center text-[13px] text-slate-400">
              Selecciona o crea un proyecto para administrar su historial, versiones, chats e investigaciones.
            </div>
          ) : (
            <div className="mx-auto max-w-5xl space-y-5">
              <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-bold text-slate-100">
                      {managedProject.name}
                    </h2>
                    {(activeProjectId
                      ? managedProject.projectId === activeProjectId
                      : Boolean(activePath) && managedProject.path === activePath) ? (
                      <span className="rounded border border-[#00BFFF]/35 bg-[#00BFFF]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#7DD3FC]">
                        Proyecto activo
                      </span>
                    ) : (
                      <span className="rounded border border-slate-600 bg-slate-800/80 px-2 py-0.5 text-[10.5px] text-slate-300">
                        No es el activo
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleFavorite(managedProject)}
                      aria-pressed={Boolean(managedProject.favorite)}
                      title={managedProject.favorite ? 'Favorito: siempre arriba' : 'Marcar favorito'}
                      className="rounded p-1 text-slate-400 hover:text-amber-300"
                    >
                      <Star size={15} className={managedProject.favorite ? 'fill-amber-300 text-amber-300' : ''} />
                    </button>
                    {isGhostProject(managedProject) && !isRemoteOnlyProject(managedProject) && (
                      <span className="rounded border border-rose-400/45 bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-rose-200">
                        Carpeta ausente
                      </span>
                    )}
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                      {managedProject.projectType}
                    </span>
                    <span className="text-[12px] text-slate-400">
                      {managedProject.status}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10.5px] font-medium ${getSyncBadgeInfo(managedProject).className}`}
                    >
                      {getSyncBadgeInfo(managedProject).label}
                    </span>
                    {(() => {
                      const persistBadge = getPersistenceStatusBadge(managedProject);
                      if (!persistBadge) return null;
                      return (
                        <span
                          title={persistBadge.title}
                          className={`rounded border px-2 py-0.5 text-[10.5px] font-medium ${persistBadge.className}`}
                        >
                          {persistBadge.label}
                        </span>
                      );
                    })()}
                  </div>
                  <p className="mt-0.5 font-mono text-[11.5px] text-slate-500">
                    {managedProject.path || `ID remoto: ${managedProject.projectId}`}
                    {managedProject.lastRemoteBackupAt
                      ? ` · Último respaldo remoto: ${formatDateShort(managedProject.lastRemoteBackupAt)}`
                      : ''}
                    {managedProject.lastRemoteVersionId
                      ? ` · Versión remota: ${managedProject.lastRemoteVersionId}`
                      : ''}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-slate-400">
                    {!isRemoteOnlyProject(managedProject) && !isGhostProject(managedProject)
                      ? `${formatProjectBytes(projectSizeBytes(managedProject))} en disco (sin node_modules/.git) · último cambio ${formatDateShort(managedProject.diskUpdatedAt || managedProject.updatedAt)} · `
                      : ''}
                    {lastActivityLabel(managedProject)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={managedProject.projectId}
                    onChange={(e) => setManagedProjectId(e.target.value)}
                    aria-label="Cambiar proyecto administrado"
                    className="field-input py-1.5 text-[12px]"
                  >
                    {allRecords
                      .filter((p) => !p.deletedAt || p.projectId === managedProject.projectId)
                      .map((p) => (
                        <option key={p.projectId} value={p.projectId}>
                          {p.name}{p.deletedAt ? ' (Papelera)' : ''}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (isRemoteOnlyProject(managedProject)) {
                        await onOpenInGlobalChat?.('', managedProject.projectId);
                        return;
                      }
                      const activated = await activateProject(managedProject);
                      if (activated) await onOpenInGlobalChat?.(managedProject.path, managedProject.projectId);
                    }}
                    className="btn-base btn-primary py-1.5 text-[12px]"
                  >
                    <Network size={13} />
                    Chat Global
                  </button>
                  <button
                    type="button"
                    disabled={busyProjectIds.has(managedProject.projectId)}
                    onClick={async () => {
                      if (isRemoteOnlyProject(managedProject)) {
                        await handleRecoverProject(managedProject, 'studio');
                        return;
                      }
                      const activated = await activateProject(managedProject);
                      if (activated) await onOpenInLiveStudio?.(managedProject.path, managedProject.projectId);
                    }}
                    className={`btn-base py-1.5 text-[12px] disabled:opacity-50 ${
                      isRemoteOnlyProject(managedProject)
                        ? 'border border-[#A78BFA]/45 bg-[#A78BFA]/18 text-[#E9D5FF]'
                        : 'text-sky-300'
                    }`}
                  >
                    <Code2 size={13} />
                    {isRemoteOnlyProject(managedProject)
                      ? 'Recuperar y abrir Live Studio'
                      : 'Live Studio'}
                  </button>
                  <button
                    type="button"
                    disabled={busyProjectIds.has(managedProject.projectId)}
                    onClick={() => triggerRecoverZipForProject(managedProject)}
                    className="btn-base py-1.5 text-[12px] text-[#7DD3FC] disabled:opacity-50"
                    title="Importar un archivo ZIP original directamente en este mismo projectId"
                  >
                    <Upload size={13} />
                    Importar ZIP original
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenDeletedFiles(managedProject)}
                    className="btn-base py-1.5 text-[12px] text-[#7DD3FC]"
                  >
                    <Trash2 size={13} />
                    Archivos eliminados ({managedProject.deletedBackupCount || 0})
                  </button>
                  {onOpenProjectMemory && (
                    <button
                      type="button"
                      disabled={isRemoteOnlyProject(managedProject)}
                      onClick={async () => {
                        const activated = await activateProject(managedProject);
                        if (activated) onOpenProjectMemory();
                      }}
                      className="btn-base py-1.5 text-[12px] disabled:opacity-50"
                    >
                      <Brain size={13} />
                      Memoria
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] pb-2">
                {(
                  [
                    { id: 'overview', label: 'Configuración y Metadatos', icon: Edit3 },
                    { id: 'tech', label: 'Estado tecnológico', icon: Boxes },
                    { id: 'versions', label: `Versiones (${versions.length})`, icon: GitCompare },
                    {
                      id: 'research',
                      label: `Información Universal (${projectResearch.length})`,
                      icon: Globe,
                    },
                    {
                      id: 'chats',
                      label: `Conversaciones (${projectConversations.length})`,
                      icon: MessageSquare,
                    },
                    { id: 'activity', label: 'Panel de Actividad', icon: Activity },
                  ] as const
                ).map((sub) => {
                  const Icon = sub.icon;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setManageSubTab(sub.id)}
                      className={`btn-base py-1.5 text-[12px] ${
                        manageSubTab === sub.id ? 'btn-primary' : ''
                      }`}
                    >
                      <Icon size={13} />
                      {sub.label}
                    </button>
                  );
                })}
              </div>

              {manageSubTab === 'tech' && (
                <ProjectTechInventoryPanel
                  inventory={techInventories[managedProject.projectId] || null}
                  loading={techLoadingIds.has(managedProject.projectId)}
                  error={techErrors[managedProject.projectId] || ''}
                  remoteOnly={isRemoteOnlyProject(managedProject)}
                  fallbackTechStack={managedProject.techStack}
                  variant="full"
                  onRefresh={() =>
                    void fetchProjectTechInventory(managedProject.projectId, true)
                  }
                />
              )}

              {manageSubTab === 'overview' && editMeta && (
                <div className="surface-panel space-y-4 rounded-xl border p-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-[12px] font-medium text-slate-300">
                        Nombre
                      </label>
                      <input
                        type="text"
                        value={editMeta.name}
                        onChange={(e) =>
                          setEditMeta({ ...editMeta, name: e.target.value })
                        }
                        className="field-input w-full text-[13px]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[12px] font-medium text-slate-300">
                          Tipo
                        </label>
                        <select
                          value={editMeta.projectType}
                          onChange={(e) =>
                            setEditMeta({
                              ...editMeta,
                              projectType: e.target.value as ProjectType,
                            })
                          }
                          className="field-input w-full text-[12.5px]"
                        >
                          {PROJECT_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[12px] font-medium text-slate-300">
                          Estado
                        </label>
                        <select
                          value={editMeta.status}
                          onChange={(e) =>
                            setEditMeta({
                              ...editMeta,
                              status: e.target.value as ProjectStatus,
                            })
                          }
                          className="field-input w-full text-[12.5px]"
                        >
                          {PROJECT_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-slate-300">
                      Descripción
                    </label>
                    <textarea
                      rows={2}
                      value={editMeta.description}
                      onChange={(e) =>
                        setEditMeta({ ...editMeta, description: e.target.value })
                      }
                      className="field-input w-full text-[12.5px]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-[12px] font-medium text-slate-300">
                        Objetivo técnico / producto
                      </label>
                      <input
                        type="text"
                        value={editMeta.goal}
                        onChange={(e) =>
                          setEditMeta({ ...editMeta, goal: e.target.value })
                        }
                        className="field-input w-full text-[12.5px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[12px] font-medium text-slate-300">
                        Stack tecnológico (separado por comas)
                      </label>
                      <input
                        type="text"
                        value={editMeta.techStack}
                        onChange={(e) =>
                          setEditMeta({ ...editMeta, techStack: e.target.value })
                        }
                        className="field-input w-full text-[12.5px]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-slate-300">
                      Instrucciones personalizadas del proyecto
                    </label>
                    <textarea
                      rows={3}
                      value={editMeta.customInstructions}
                      onChange={(e) =>
                        setEditMeta({
                          ...editMeta,
                          customInstructions: e.target.value,
                        })
                      }
                      placeholder="Reglas arquitectónicas, convenciones o contexto que los agentes deben respetar en este proyecto..."
                      className="field-input w-full text-[12.5px]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDuplicateProject(managedProject)}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <Copy size={13} />
                        Duplicar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportZip(managedProject)}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <Download size={13} />
                        Exportar ZIP
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleSaveProjectMeta}
                      className="btn-base btn-primary py-1.5 text-[12.5px]"
                    >
                      <Save size={13} />
                      Guardar cambios del proyecto
                    </button>
                  </div>
                </div>
              )}

              {manageSubTab === 'versions' && (
                <div className="space-y-4">
                  <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={diffFrom}
                        onChange={(e) => setDiffFrom(e.target.value)}
                        aria-label="Versión base"
                        className="field-input py-1.5 text-[12px]"
                      >
                        <option value="">Base...</option>
                        {versions.map((v) => (
                          <option key={v.versionId} value={v.versionId}>
                            v{v.versionNumber} · {v.label}
                          </option>
                        ))}
                      </select>
                      <span className="text-[12px] text-slate-500">→</span>
                      <select
                        value={diffTo}
                        onChange={(e) => setDiffTo(e.target.value)}
                        aria-label="Versión destino"
                        className="field-input py-1.5 text-[12px]"
                      >
                        <option value="">Destino...</option>
                        {versions.map((v) => (
                          <option key={v.versionId} value={v.versionId}>
                            v{v.versionNumber} · {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!diffFrom || !diffTo}
                        onClick={handleCompareVersions}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <GitCompare size={13} />
                        Comparar
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleCreateSnapshot}
                      className="btn-base btn-primary py-1.5 text-[12px]"
                    >
                      <Plus size={13} />
                      Crear snapshot manual
                    </button>
                  </div>

                  {versionDiffs && (
                    <div className="surface-panel rounded-xl border p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <h4 className="text-[12.5px] font-semibold text-sky-300">
                          Diferencias entre versiones ({versionDiffs.length} cambio(s))
                        </h4>
                        <button
                          type="button"
                          onClick={() => setVersionDiffs(null)}
                          className="text-[11.5px] text-slate-400 hover:text-slate-200"
                        >
                          Cerrar
                        </button>
                      </div>
                      {versionDiffs.length === 0 ? (
                        <p className="text-[12px] text-slate-400">
                          Sin diferencias de archivos entre estas versiones.
                        </p>
                      ) : (
                        <ul className="space-y-1 font-mono text-[11.5px]">
                          {versionDiffs.map((d) => (
                            <li key={d.path} className="flex items-center gap-2">
                              <span
                                className={
                                  d.status === 'added'
                                    ? 'text-emerald-400'
                                    : d.status === 'removed'
                                      ? 'text-rose-400'
                                      : 'text-amber-300'
                                }
                              >
                                [{d.status}]
                              </span>
                              <span className="text-slate-200">{d.path}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    {versions.length === 0 ? (
                      <div className="surface-panel rounded-xl border p-6 text-center text-[12.5px] text-slate-400">
                        Sin instantáneas de versión registradas todavía.
                      </div>
                    ) : (
                      versions.map((v) => (
                        <div
                          key={v.versionId}
                          className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                                v{v.versionNumber}
                              </span>
                              <span className="font-medium text-slate-100">
                                {v.label}
                              </span>
                              <span className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                {v.trigger}
                              </span>
                              {(v.remoteBackedUp || v.artifactStatus === 'BACKED_UP_VERIFIED') && (
                                <span className="rounded border border-emerald-500/35 bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                  Respaldada en GitHub
                                </span>
                              )}
                            </div>
                            <div className="mt-1 text-[11.5px] text-slate-400">
                              {v.summary} · {v.fileCount} archivo(s) · {v.actorName} ·{' '}
                              {formatDateShort(v.createdAt)}
                              {v.treeHash ? ` · SHA ${v.treeHash.slice(0, 10)}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRollbackVersion(v)}
                            className="btn-base py-1.5 text-[12px] text-amber-300"
                          >
                            <RotateCcw size={12} />
                            Restaurar versión
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {manageSubTab === 'research' && (
                <div className="space-y-3">
                  {projectResearch.length === 0 ? (
                    <div className="surface-panel rounded-xl border p-8 text-center text-[13px] text-slate-400">
                      No hay investigaciones de Información Universal guardadas en este proyecto. Usa &quot;Guardar en proyecto&quot; desde Chat IA.
                    </div>
                  ) : (
                    projectResearch.map((item) => (
                      <article
                        key={item.id}
                        className="surface-panel space-y-2 rounded-xl border p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-[13.5px] font-semibold text-sky-300">
                              {item.query}
                            </h4>
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {formatDateShort(item.createdAt)} · Motores:{' '}
                              {item.enginesUsed.join(', ') || 'universal'} ·{' '}
                              {item.citations.length} fuente(s)
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteResearchItem(item.id)}
                            className="btn-base btn-ghost p-1 text-slate-400 hover:text-rose-400"
                            title="Eliminar investigación"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <p className="line-clamp-4 whitespace-pre-wrap text-[12px] text-slate-300">
                          {item.findingsMarkdown}
                        </p>
                        {item.citations.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {item.citations.slice(0, 6).map((c) =>
                              /^https?:\/\//i.test(c.url) ? (
                                <a
                                  key={c.id}
                                  href={c.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-[11px] text-sky-300 hover:border-sky-400"
                                >
                                  <span className="max-w-[180px] truncate">
                                    {c.title || c.url}
                                  </span>
                                  <ExternalLink size={10} />
                                </a>
                              ) : null
                            )}
                          </div>
                        )}
                      </article>
                    ))
                  )}
                </div>
              )}

              {manageSubTab === 'chats' && (
                <div className="surface-panel space-y-3 rounded-xl border p-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[13px] font-semibold text-slate-200">
                      Conversaciones asociadas al proyecto
                    </h4>
                    {onCreateConversationForProject && (
                      <button
                        type="button"
                        onClick={() =>
                          onCreateConversationForProject(managedProject.projectId)
                        }
                        className="btn-base btn-primary py-1.5 text-[12px]"
                      >
                        <Plus size={12} />
                        Nuevo chat en este proyecto
                      </button>
                    )}
                  </div>
                  {projectConversations.length === 0 ? (
                    <p className="text-[12.5px] text-slate-400">
                      Aún no hay conversaciones vinculadas a este proyecto.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {projectConversations.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onOpenConversation?.(c.id)}
                          className="flex w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-left text-[12.5px] hover:border-sky-500/40"
                        >
                          <span className="truncate font-medium text-slate-200">
                            {c.title}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-slate-400">
                            {c.message_count} msg · {formatDateShort(c.updated_at)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {manageSubTab === 'activity' && (
                <div className="surface-panel space-y-4 rounded-xl border p-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                      <div className="text-[11px] text-slate-400">Archivos</div>
                      <div className="mt-1 font-mono text-[16px] font-bold text-slate-100">
                        {activitySummary?.fileCount ?? files.length}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                      <div className="text-[11px] text-slate-400">Versiones</div>
                      <div className="mt-1 font-mono text-[16px] font-bold text-sky-300">
                        {activitySummary?.versionCount ?? versions.length}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                      <div className="text-[11px] text-slate-400">Errores</div>
                      <div className="mt-1 font-mono text-[16px] font-bold text-amber-300">
                        {activitySummary?.errorCount ?? managedProject.errorCount}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                      <div className="text-[11px] text-slate-400">Último guardado</div>
                      <div className="mt-1 font-mono text-[11.5px] text-slate-200">
                        {formatDateShort(
                          activitySummary?.lastSavedAt || managedProject.lastSavedAt
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1 font-mono text-[11.5px] text-slate-400">
                    {(activitySummary?.recentOperations || operations).map((op, i) => (
                      <div key={i} className="truncate">
                        <span className="text-slate-500">{op.timestamp}</span> ·{' '}
                        <span className="text-slate-200">{op.action}</span> ·{' '}
                        {op.target} · {op.detail}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

    </>
  );
}
