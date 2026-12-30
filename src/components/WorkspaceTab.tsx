import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BackupEntry,
  Conversation,
  OperationLog,
  ProjectActivitySummary,
  ProjectRecord,
  ProjectRecoveryReport,
  ProjectResearchItem,
  ProjectStatus,
  ProjectSyncActionResult,
  ProjectTechInventory,
  ProjectType,
  ProjectVersionSnapshot,
  SyncStatusSnapshot,
  WorkspaceFile,
  WorkspaceProject,
} from '../types';
import {
  listUserProjectResearch,
  listUserProjectVersions,
} from '../services/firestoreStore';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import {
  apiFetch,
  readJsonResponse,
  requestServerApproval,
} from '../utils/http';
import {
  extractPendingProjectOps,
  mergeProjectRecords,
} from '../utils/projectSync';
import {
  deleteConfirmationText,
  filterProjects,
  formatProjectBytes,
  listLocalFavoriteProjectIds,
  projectSizeBytes,
  setLocalFavoriteProjectId,
  sortProjects,
  trashConfirmationText,
  uniqueProjectName,
  type DeletedProjectBackupInfo,
  type ProjectDateFilter,
  type ProjectLimitsInfo,
  type ProjectManualStateFilter,
  type ProjectSort,
} from '../utils/projectLibrary';
import {
  countProjectManualStates,
  projectManualStateInfo,
  type ProjectManualState,
} from '../../shared/projectManualState.ts';
import {
  buildTree,
  formatBytesCompact,
  formatZipImportSummary,
  isRemoteOnlyProject,
} from './workspace/projectHelpers';
import type {
  VersionDiffItem,
  ZipImportReportClient,
  ZipImportUiProgress,
} from './workspace/projectHelpers';
import { WorkspaceHeader } from './workspace/WorkspaceHeader';
import { WorkspaceHubView } from './workspace/WorkspaceHubView';
import { WorkspaceManageView } from './workspace/WorkspaceManageView';
import { WorkspaceExplorerView } from './workspace/WorkspaceExplorerView';
import { CreateProjectModal } from './workspace/CreateProjectModal';
import { DeletedFilesModal } from './workspace/DeletedFilesModal';

interface WorkspaceTabProps {
  activePath: string;
  activeProjectId?: string;
  projects: WorkspaceProject[];
  projectRecords?: ProjectRecord[];
  conversations?: Conversation[];
  files: WorkspaceFile[];
  operations: OperationLog[];
  onRefresh: (query?: string) => Promise<void>;
  onRefreshBackups: () => Promise<void>;
  onSendSelectionToChat: (fileRef: string, snippet: string) => void;
  onOpenConversation?: (conversationId: string) => Promise<void> | void;
  onCreateConversationForProject?: (projectId: string) => Promise<void> | void;
  onOpenInGlobalChat?: (projectPath: string, projectId?: string) => Promise<void> | void;
  onOpenInLiveStudio?: (projectPath: string, projectId?: string) => Promise<void> | void;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onPrompt: (
    title: string,
    message: string,
    defaultValue?: string
  ) => Promise<string | null>;
  onAlert: (title: string, message: string) => Promise<void>;
  onStatusMessage?: (msg: string) => void;
  onOpenProjectMemory?: () => void;
  onOpenRepos?: () => void;
  syncSnapshot?: SyncStatusSnapshot;
  cloudUid?: string | null;
  onSyncProjectUpsert?: (project: ProjectRecord) => Promise<ProjectSyncActionResult>;
  onSyncProjectDelete?: (projectId: string) => Promise<ProjectSyncActionResult>;
  onSyncProjectVersion?: (
    version: ProjectVersionSnapshot,
    nextVersionCount: number,
    lastAgentAction?: string
  ) => Promise<ProjectSyncActionResult>;
  onSyncProjectResearchDelete?: (
    projectId: string,
    researchId: string
  ) => Promise<ProjectSyncActionResult>;
}


export function WorkspaceTab({
  activePath,
  activeProjectId = '',
  projects,
  projectRecords = [],
  conversations = [],
  files,
  operations,
  onRefresh,
  onRefreshBackups,
  onSendSelectionToChat,
  onOpenConversation,
  onCreateConversationForProject,
  onOpenInGlobalChat,
  onOpenInLiveStudio,
  onConfirm,
  onPrompt,
  onAlert,
  onStatusMessage,
  onOpenProjectMemory,
  onOpenRepos,
  syncSnapshot,
  cloudUid = null,
  onSyncProjectUpsert,
  onSyncProjectDelete,
  onSyncProjectVersion,
  onSyncProjectResearchDelete,
}: WorkspaceTabProps) {
  const [hubView, setHubView] = useState<'hub' | 'explorer' | 'manage'>('hub');
  const [filter, setFilter] = useState('');
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [editorText, setEditorText] = useState('');
  const [savedText, setSavedText] = useState('');
  // Fase 27: el editor recuerda de qué proyecto salió el archivo y su SHA,
  // para no guardar en el activo si cambió ni pisar cambios de agentes.
  const [openedFileMeta, setOpenedFileMeta] = useState<{
    projectId?: string;
    projectPath?: string;
    sha256?: string;
  } | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());

  // Proyectos Hub state
  const [allRecords, setAllRecords] = useState<ProjectRecord[]>(projectRecords);
  const [projectSearch, setProjectSearch] = useState('');
  const [scopeTab, setScopeTab] = useState<'active' | 'archived' | 'trashed'>('active');
  const [typeFilter, setTypeFilter] = useState<ProjectType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'all'>('all');
  const [sortBy, setSortBy] = useState<ProjectSort>('recent');
  const [dateFilter, setDateFilter] = useState<ProjectDateFilter>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [manualStateFilter, setManualStateFilter] = useState<ProjectManualStateFilter>('all');
  const [projectLimits, setProjectLimits] = useState<ProjectLimitsInfo | null>(null);
  const [deletedBackups, setDeletedBackups] = useState<DeletedProjectBackupInfo[]>([]);
  const [localFavoriteIds, setLocalFavoriteIds] = useState<string[]>(() =>
    listLocalFavoriteProjectIds()
  );

  // Create structured project modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<ProjectType>('web');
  const [newDesc, setNewDesc] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const [newStack, setNewStack] = useState('TypeScript, React');
  const [newInstructions, setNewInstructions] = useState('');
  const [creating, setCreating] = useState(false);

  // Selected project for Manage view
  const [managedProjectId, setManagedProjectId] = useState<string>(activeProjectId);
  const [manageSubTab, setManageSubTab] = useState<
    'overview' | 'tech' | 'versions' | 'research' | 'chats' | 'activity'
  >('overview');
  const [techInventories, setTechInventories] = useState<Record<string, ProjectTechInventory>>({});
  const [techLoadingIds, setTechLoadingIds] = useState<Set<string>>(new Set());
  const [techErrors, setTechErrors] = useState<Record<string, string>>({});
  const [versions, setVersions] = useState<ProjectVersionSnapshot[]>([]);
  const [diffFrom, setDiffFrom] = useState('');
  const [diffTo, setDiffTo] = useState('');
  const [versionDiffs, setVersionDiffs] = useState<VersionDiffItem[] | null>(null);
  const [projectResearch, setProjectResearch] = useState<ProjectResearchItem[]>([]);
  const [activitySummary, setActivitySummary] = useState<ProjectActivitySummary | null>(null);
  const [editMeta, setEditMeta] = useState<{
    name: string;
    description: string;
    goal: string;
    projectType: ProjectType;
    techStack: string;
    customInstructions: string;
    status: ProjectStatus;
  } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [busyProjectIds, setBusyProjectIds] = useState<Set<string>>(new Set());
  const [selectedTrashProjectIds, setSelectedTrashProjectIds] = useState<Set<string>>(new Set());
  const [deletedFilesModalProject, setDeletedFilesModalProject] = useState<ProjectRecord | null>(null);
  const [deletedFilesList, setDeletedFilesList] = useState<BackupEntry[]>([]);
  const [deletedFilesLoading, setDeletedFilesLoading] = useState(false);
  const [deletedFilesError, setDeletedFilesError] = useState('');
  const [selectedDeletedFileIds, setSelectedDeletedFileIds] = useState<Set<string>>(new Set());
  const [restoringDeletedFiles, setRestoringDeletedFiles] = useState(false);
  const [persistenceSysStatus, setPersistenceSysStatus] = useState<{
    remoteConfigured: boolean;
    ephemeralContainerWarning: boolean;
    pendingBackups: number;
    failedBackups: number;
    lastStoreError: string | null;
    adapters: Array<{ id: string; name: string; configured: boolean; available: boolean; detail: string }>;
  } | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const recoverZipInputRef = useRef<HTMLInputElement | null>(null);
  const recoverZipTargetRef = useRef<ProjectRecord | null>(null);

  const setProjectBusy = useCallback((projectId: string, busy: boolean) => {
    setBusyProjectIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(projectId);
      else next.delete(projectId);
      return next;
    });
  }, []);

  const [zipImportProgress, setZipImportProgress] = useState<ZipImportUiProgress | null>(null);
  const zipCancelRequestedRef = useRef(false);
  const activeZipUploadIdRef = useRef<string | null>(null);

  useEffect(() => {
    setAllRecords(projectRecords);
  }, [projectRecords]);

  useEffect(() => {
    if (activeProjectId && !managedProjectId) {
      setManagedProjectId(activeProjectId);
    }
  }, [activeProjectId, managedProjectId]);

  const [recordsLoadError, setRecordsLoadError] = useState('');

  const fetchAllProjectRecords = useCallback(async () => {
    try {
      const res = await apiFetch(
        '/api/workspace/projects?includeArchived=true&includeTrashed=true'
      );
      if (!res.ok) {
        setRecordsLoadError(
          `No se pudo verificar el estado local (HTTP ${res.status}). Se conservan los proyectos cargados.`
        );
        return;
      }
      const data = await readJsonResponse<{
        ownerUid?: string;
        projects?: ProjectRecord[];
        limits?: ProjectLimitsInfo;
        deletedBackups?: DeletedProjectBackupInfo[];
      }>(res, '');
      if (data.limits) setProjectLimits(data.limits);
      if (Array.isArray(data.deletedBackups)) setDeletedBackups(data.deletedBackups);
      // Never overwrite signed-in user projects with a mismatched owner response
      if (cloudUid && data.ownerUid && data.ownerUid !== cloudUid) {
        setRecordsLoadError('Sesión sincronizándose; reintenta en unos segundos.');
        return;
      }
      if (data.projects) {
        const remoteRecords = projectRecords.filter(
          (p) => p.syncSource === 'firestore' || p.syncSource === 'synced' || p.remoteExists
        );
        const pendingOps = extractPendingProjectOps(
          persistenceSyncManager.getQueuedOperations()
        );
        const merged = mergeProjectRecords({
          localRecords: data.projects,
          remoteRecords,
          remoteAvailable: Boolean(cloudUid),
          pendingOps,
          ownerUid: cloudUid,
        });
        setAllRecords(merged);
        setRecordsLoadError('');
      }
    } catch {
      setRecordsLoadError(
        'Error temporal de red verificando proyectos locales. Tus proyectos se mantienen visibles.'
      );
    }
  }, [projectRecords, cloudUid]);

  useEffect(() => {
    void fetchAllProjectRecords();
  }, [fetchAllProjectRecords, scopeTab, projects.length, projectRecords.length]);

  const managedProject = useMemo(() => {
    return (
      allRecords.find((p) => p.projectId === managedProjectId) ||
      (activeProjectId ? allRecords.find((p) => p.projectId === activeProjectId) : undefined) ||
      (activePath ? allRecords.find((p) => p.path === activePath) : undefined) ||
      allRecords[0] ||
      null
    );
  }, [allRecords, managedProjectId, activeProjectId, activePath]);

  useEffect(() => {
    let cancelled = false;
    void apiFetch('/api/workspace/persistence/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.adapters)) {
          setPersistenceSysStatus(data);
        }
      })
      .catch(() => {
        // non-fatal status banner fetch
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const hasActiveSync =
      allRecords.some(
        (p) =>
          p.persistenceStatus === 'BACKUP_PENDING' ||
          p.persistenceStatus === 'UPLOADING' ||
          p.persistenceStatus === 'RECOVERING'
      ) || Boolean(persistenceSysStatus?.pendingBackups);
    if (!hasActiveSync) return;
    const timer = window.setInterval(() => {
      void fetchAllProjectRecords();
      void apiFetch('/api/workspace/persistence/status')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.adapters)) {
            setPersistenceSysStatus(data);
          }
        })
        .catch(() => {
          // non-fatal background refresh
        });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [allRecords, persistenceSysStatus?.pendingBackups, fetchAllProjectRecords]);

  useEffect(() => {
    if (!managedProject) {
      setEditMeta(null);
      return;
    }
    setEditMeta({
      name: managedProject.name,
      description: managedProject.description,
      goal: managedProject.goal,
      projectType: managedProject.projectType,
      techStack: (managedProject.techStack || []).join(', '),
      customInstructions: managedProject.customInstructions || '',
      status: managedProject.status,
    });
  }, [managedProject]);

  const loadManagedDetails = useCallback(
    async (pid: string, target?: ProjectRecord | null) => {
      if (!pid) return;
      const remoteOnly = target ? isRemoteOnlyProject(target) : false;
      try {
        const [vRes, rRes, aRes, cloudVers, cloudRes] = await Promise.all([
          remoteOnly
            ? Promise.resolve(null)
            : apiFetch(`/api/workspace/projects/${encodeURIComponent(pid)}/versions`).catch(() => null),
          apiFetch(`/api/research/projects/${encodeURIComponent(pid)}/research`).catch(() => null),
          remoteOnly
            ? Promise.resolve(null)
            : apiFetch(`/api/workspace/projects/${encodeURIComponent(pid)}/activity`).catch(() => null),
          cloudUid ? listUserProjectVersions(cloudUid, pid).catch(() => []) : Promise.resolve([]),
          cloudUid ? listUserProjectResearch(cloudUid, pid).catch(() => []) : Promise.resolve([]),
        ]);

        const verById = new Map<string, ProjectVersionSnapshot>();
        for (const cv of cloudVers) verById.set(cv.versionId, cv);
        if (vRes && vRes.ok) {
          const vData = await readJsonResponse<{ versions?: ProjectVersionSnapshot[] }>(
            vRes,
            ''
          );
          for (const lv of vData.versions || []) {
            verById.set(lv.versionId, lv);
          }
        }
        const mergedVers = Array.from(verById.values()).sort(
          (a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)
        );
        setVersions(mergedVers);
        if (mergedVers.length >= 2) {
          setDiffFrom(mergedVers[1].versionId);
          setDiffTo(mergedVers[0].versionId);
        } else {
          setDiffFrom('');
          setDiffTo('');
        }
        setVersionDiffs(null);

        const resById = new Map<string, ProjectResearchItem>();
        for (const cr of cloudRes) resById.set(cr.id, cr);
        if (rRes && rRes.ok) {
          const rData = await readJsonResponse<{ items?: ProjectResearchItem[] }>(
            rRes,
            ''
          );
          for (const lr of rData.items || []) {
            resById.set(lr.id, lr);
          }
        }
        setProjectResearch(
          Array.from(resById.values()).sort((a, b) =>
            (b.createdAt || '').localeCompare(a.createdAt || '')
          )
        );

        if (aRes && aRes.ok) {
          const aData = await readJsonResponse<{ summary?: ProjectActivitySummary }>(
            aRes,
            ''
          );
          setActivitySummary(aData.summary || null);
        } else {
          setActivitySummary(null);
        }
      } catch {
        // non-blocking details load
      }
    },
    [cloudUid]
  );

  const fetchProjectTechInventory = useCallback(
    async (pid: string, forceRefresh = false) => {
      if (!pid) return;
      setTechLoadingIds((prev) => {
        const next = new Set(prev);
        next.add(pid);
        return next;
      });
      try {
        const qs = forceRefresh ? '?refresh=1' : '';
        const res = await apiFetch(
          `/api/workspace/projects/${encodeURIComponent(pid)}/tech-inventory${qs}`
        );
        const data = await readJsonResponse<{ inventory?: ProjectTechInventory }>(
          res,
          'No se pudo analizar el estado tecnológico del proyecto.'
        );
        if (data.inventory) {
          setTechInventories((prev) => ({
            ...prev,
            [pid]: data.inventory!,
          }));
          setTechErrors((prev) => {
            if (!prev[pid]) return prev;
            const copy = { ...prev };
            delete copy[pid];
            return copy;
          });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setTechErrors((prev) => ({ ...prev, [pid]: msg }));
      } finally {
        setTechLoadingIds((prev) => {
          const next = new Set(prev);
          next.delete(pid);
          return next;
        });
      }
    },
    []
  );

  const fetchBatchTechInventories = useCallback(
    async (pids: string[], forceRefresh = false) => {
      const cleanIds = Array.from(new Set(pids.map((p) => p.trim()).filter(Boolean))).slice(0, 60);
      if (cleanIds.length === 0) return;
      setTechLoadingIds((prev) => {
        const next = new Set(prev);
        for (const id of cleanIds) next.add(id);
        return next;
      });
      try {
        const res = await apiFetch('/api/workspace/projects/tech-inventories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectIds: cleanIds, forceRefresh }),
        });
        if (!res.ok) return;
        const data = await readJsonResponse<{
          inventories?: Record<string, ProjectTechInventory>;
        }>(res, '');
        if (data.inventories && typeof data.inventories === 'object') {
          setTechInventories((prev) => ({
            ...prev,
            ...data.inventories,
          }));
        }
      } catch {
        // non-fatal batch inventory load
      } finally {
        setTechLoadingIds((prev) => {
          const next = new Set(prev);
          for (const id of cleanIds) next.delete(id);
          return next;
        });
      }
    },
    []
  );

  useEffect(() => {
    if (hubView === 'manage' && managedProject?.projectId) {
      void loadManagedDetails(managedProject.projectId, managedProject);
      if (!isRemoteOnlyProject(managedProject)) {
        void fetchProjectTechInventory(managedProject.projectId);
      }
    }
  }, [hubView, managedProject, loadManagedDetails, fetchProjectTechInventory]);

  const effectiveRecords = useMemo(
    () =>
      allRecords.map((p) =>
        !p.favorite && localFavoriteIds.includes(p.projectId)
          ? { ...p, favorite: true }
          : p
      ),
    [allRecords, localFavoriteIds]
  );

  const filteredProjects = useMemo(() => {
    const list = filterProjects(effectiveRecords, {
      scope: scopeTab,
      q: projectSearch,
      type: typeFilter,
      status: statusFilter,
      date: dateFilter,
      favoritesOnly,
      manualState: manualStateFilter,
    });
    return sortProjects(list, sortBy);
  }, [effectiveRecords, projectSearch, scopeTab, typeFilter, statusFilter, dateFilter, favoritesOnly, manualStateFilter, sortBy]);

  const manualStateCounts = useMemo(
    () => countProjectManualStates(effectiveRecords.filter((p) => !p.deletedAt && !p.archived)),
    [effectiveRecords]
  );

  const localVisibleProjectIdsKey = useMemo(
    () =>
      filteredProjects
        .filter((p) => !isRemoteOnlyProject(p) && p.persistenceStatus !== 'METADATA_ONLY')
        .map((p) => `${p.projectId}:${p.updatedAt || ''}:${p.fileCount ?? ''}`)
        .join('|'),
    [filteredProjects]
  );

  useEffect(() => {
    if (hubView !== 'hub') return;
    const localIds = filteredProjects
      .filter((p) => !isRemoteOnlyProject(p) && p.persistenceStatus !== 'METADATA_ONLY')
      .map((p) => p.projectId);
    if (localIds.length > 0) {
      void fetchBatchTechInventories(localIds);
    }
  }, [hubView, localVisibleProjectIdsKey, fetchBatchTechInventories, filteredProjects]);

  const managedProjectRef = useRef(managedProject);
  const filteredProjectsRef = useRef(filteredProjects);
  useEffect(() => {
    managedProjectRef.current = managedProject;
    filteredProjectsRef.current = filteredProjects;
  }, [managedProject, filteredProjects]);

  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;
    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let debounceTimer: number | null = null;
    let reconnectAttempt = 0;

    const triggerRefreshFromWorkspaceEvent = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        const currentManaged = managedProjectRef.current;
        if (currentManaged?.projectId && !isRemoteOnlyProject(currentManaged)) {
          void fetchProjectTechInventory(currentManaged.projectId);
        }
        const localIds = filteredProjectsRef.current
          .filter((p) => !isRemoteOnlyProject(p) && p.persistenceStatus !== 'METADATA_ONLY')
          .map((p) => p.projectId);
        if (localIds.length > 0) {
          void fetchBatchTechInventories(localIds);
        }
      }, 320);
    };

    const connectSse = async () => {
      while (!cancelled) {
        controller = new AbortController();
        try {
          const res = await apiFetch('/api/workspace/events', {
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            throw new Error(`SSE status ${res.status}`);
          }
          reconnectAttempt = 0;
          const reader = res.body.getReader();
          activeReader = reader;
          const decoder = new TextDecoder('utf-8');
          let buffer = '';
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              for (const rawLine of frame.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line.startsWith('data:')) continue;
                const jsonStr = line.slice(5).trim();
                if (!jsonStr) continue;
                try {
                  const payload = JSON.parse(jsonStr) as {
                    event?: string;
                    activity?: { type?: string };
                  };
                  const actType = payload.activity?.type;
                  if (
                    payload.event === 'activity' &&
                    (actType === 'file_created' ||
                      actType === 'file_modified' ||
                      actType === 'folder_created' ||
                      actType === 'path_renamed' ||
                      actType === 'path_deleted' ||
                      actType === 'backup_restored' ||
                      actType === 'project_created')
                  ) {
                    triggerRefreshFromWorkspaceEvent();
                  }
                } catch {
                  // ignore malformed sse frame
                }
              }
            }
          }
        } catch {
          if (cancelled) break;
        } finally {
          if (activeReader) {
            activeReader.cancel().catch(() => {});
            activeReader = null;
          }
        }
        if (cancelled) break;
        const delayMs = Math.min(8000, 1200 * Math.pow(2, reconnectAttempt));
        reconnectAttempt += 1;
        await new Promise((r) => setTimeout(r, delayMs));
      }
    };

    void connectSse();

    return () => {
      cancelled = true;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      controller?.abort();
      if (activeReader) activeReader.cancel().catch(() => {});
    };
  }, [fetchProjectTechInventory, fetchBatchTechInventories]);

  const scopeCounts = useMemo(() => {
    let active = 0;
    let archived = 0;
    let trashed = 0;
    for (const p of allRecords) {
      if (p.deletedAt) trashed += 1;
      else if (p.archived) archived += 1;
      else active += 1;
    }
    return { active, archived, trashed };
  }, [allRecords]);

  const projectConversations = useMemo(() => {
    if (!managedProject) return [];
    return conversations.filter(
      (c) => !c.deletedAt && c.projectId === managedProject.projectId
    );
  }, [conversations, managedProject]);

  const tree = useMemo(() => buildTree(files), [files]);
  const isDirty = currentFile !== null && editorText !== savedText;

  const handleFilterChange = async (val: string) => {
    setFilter(val);
    await onRefresh(val);
  };

  const activateProject = async (
    project: ProjectRecord | { path: string; projectId?: string }
  ): Promise<boolean> => {
    const full = 'syncSource' in project ? project : undefined;
    if (full && isRemoteOnlyProject(full)) {
      await onAlert(
        'Proyecto solo en Firebase',
        `"${full.name}" existe únicamente en Firestore (no tiene archivos locales en este backend).\nPuedes editar sus metadatos, archivarlo, enviarlo a la papelera, restaurarlo o eliminarlo desde "Administrar".`
      );
      return false;
    }
    const res = await apiFetch('/api/workspace/projects/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: project.projectId || undefined,
        folderPath: project.path || undefined,
      }),
    });
    await readJsonResponse(res, 'Error activando proyecto.');
    setCurrentFile(null);
    setEditorText('');
    setSavedText('');
    await onRefresh(filter);
    await onRefreshBackups();
    await fetchAllProjectRecords();
    return true;
  };

  const handleSelectProject = async (folderPath: string) => {
    if (!folderPath || folderPath === activePath) return;
    const match = allRecords.find((p) => p.path === folderPath);
    try {
      await activateProject(match || { path: folderPath });
    } catch (err: unknown) {
      await onAlert(
        'Proyectos',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const formatSyncSuffix = (syncRes?: ProjectSyncActionResult): string => {
    if (!cloudUid || !onSyncProjectUpsert) return '';
    if (!syncRes || syncRes.ok) return ' y sincronizado con Firebase';
    if (syncRes.queued || syncRes.offline) return ' (pendiente de sincronizar con Firebase)';
    return ` (aviso Firebase: ${syncRes.error || 'error'})`;
  };

  const handleCreateStructuredProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) {
      await onAlert('MINATO Beta', 'El nombre del proyecto es obligatorio.');
      return;
    }
    setCreating(true);
    try {
      const techStack = newStack
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch('/api/workspace/projects/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: clean,
          description: newDesc.trim(),
          goal: newGoal.trim(),
          projectType: newType,
          techStack,
          customInstructions: newInstructions.trim(),
        }),
      });
      const data = await readJsonResponse<{ project: ProjectRecord }>(
        res,
        'No se pudo crear el proyecto.'
      );
      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(data.project)
        : undefined;
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setNewGoal('');
      setNewInstructions('');
      setManagedProjectId(data.project.projectId);
      setScopeTab('active');
      await onRefresh(filter);
      await onRefreshBackups();
      await fetchAllProjectRecords();
      onStatusMessage?.(
        `Proyecto "${data.project.name}" creado${formatSyncSuffix(syncRes)}`
      );
    } catch (err: unknown) {
      await onAlert(
        'Crear proyecto',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSaveProjectMeta = async () => {
    if (!managedProject || !editMeta) return;
    setBusyAction(true);
    try {
      const techStack = editMeta.techStack
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const now = new Date().toISOString();

      if (isRemoteOnlyProject(managedProject)) {
        if (!onSyncProjectUpsert || !cloudUid) {
          throw new Error(
            'Este proyecto existe únicamente en Firebase. Inicia sesión para guardar cambios.'
          );
        }
        const remoteNext: ProjectRecord = {
          ...managedProject,
          name: editMeta.name.trim() || managedProject.name,
          description: editMeta.description.trim(),
          goal: editMeta.goal.trim(),
          projectType: editMeta.projectType,
          techStack,
          customInstructions: editMeta.customInstructions.trim(),
          status: editMeta.status,
          updatedAt: now,
          lastSavedAt: now,
        };
        const syncRes = await onSyncProjectUpsert(remoteNext);
        if (!syncRes.ok) {
          throw new Error(syncRes.error || 'No se pudieron guardar los cambios en Firebase.');
        }
        await onRefresh(filter);
        onStatusMessage?.('Metadatos guardados y sincronizados en Firebase');
        return;
      }

      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(managedProject.projectId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: editMeta.name.trim(),
            description: editMeta.description,
            goal: editMeta.goal,
            projectType: editMeta.projectType,
            techStack,
            customInstructions: editMeta.customInstructions,
            status: editMeta.status,
          }),
        }
      );
      const data = await readJsonResponse<{ project?: ProjectRecord }>(
        res,
        'Error actualizando proyecto.'
      );
      const nextRec: ProjectRecord = data.project || {
        ...managedProject,
        name: editMeta.name.trim() || managedProject.name,
        description: editMeta.description.trim(),
        goal: editMeta.goal.trim(),
        projectType: editMeta.projectType,
        techStack,
        customInstructions: editMeta.customInstructions.trim(),
        status: editMeta.status,
        updatedAt: now,
        lastSavedAt: now,
      };
      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(nextRec)
        : undefined;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(`Metadatos del proyecto guardados${formatSyncSuffix(syncRes)}`);
    } catch (err: unknown) {
      await onAlert(
        'Actualizar proyecto',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleDuplicateProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    if (isRemoteOnlyProject(project)) {
      await onAlert(
        'Duplicar proyecto',
        `"${project.name}" existe únicamente en Firebase y no tiene archivos locales en este backend para duplicar.`
      );
      return;
    }
    const suggested = uniqueProjectName(`${project.name} copia`, allRecords.map((p) => p.name));
    const newTitle = await onPrompt(
      'Duplicar proyecto',
      'Nombre para la copia del proyecto:',
      suggested
    );
    if (!newTitle || !newTitle.trim()) return;
    setBusyAction(true);
    setProjectBusy(project.projectId, true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/duplicate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newName: newTitle.trim() }),
        }
      );
      const data = await readJsonResponse<{ project: ProjectRecord }>(
        res,
        'Error duplicando proyecto.'
      );
      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(data.project)
        : undefined;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(
        `Proyecto duplicado: ${data.project.name}${formatSyncSuffix(syncRes)}`
      );
    } catch (err: unknown) {
      await onAlert(
        'Duplicar proyecto',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyAction(false);
      setProjectBusy(project.projectId, false);
    }
  };

  const handleArchiveToggle = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    const nextArchived = !project.archived;
    const nextStatus: ProjectStatus = nextArchived ? 'Archivado' : 'En desarrollo';
    setProjectBusy(project.projectId, true);
    try {
      const now = new Date().toISOString();
      if (isRemoteOnlyProject(project)) {
        if (!onSyncProjectUpsert || !cloudUid) {
          throw new Error('Inicia sesión para archivar proyectos remotos de Firebase.');
        }
        const remoteNext: ProjectRecord = {
          ...project,
          archived: nextArchived,
          status: nextStatus,
          updatedAt: now,
        };
        const syncRes = await onSyncProjectUpsert(remoteNext);
        if (!syncRes.ok) {
          throw new Error(
            syncRes.error || 'No se pudo actualizar el estado en Firebase.'
          );
        }
        await onRefresh(filter);
        onStatusMessage?.(
          nextArchived
            ? 'Proyecto archivado en Firebase'
            : 'Proyecto desarchivado en Firebase'
        );
        return;
      }

      const endpoint = nextArchived ? 'archive' : 'unarchive';
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/${endpoint}`,
        {
          method: 'POST',
        }
      );
      const updated = await readJsonResponse<{ project?: ProjectRecord }>(
        res,
        'Error archivando proyecto.'
      );
      const recordToSync: ProjectRecord = updated.project || {
        ...project,
        archived: nextArchived,
        status: nextStatus,
        updatedAt: now,
      };
      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(recordToSync)
        : undefined;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(
        `${nextArchived ? 'Proyecto archivado' : 'Proyecto desarchivado'}${formatSyncSuffix(syncRes)}`
      );
    } catch (err: unknown) {
      await onAlert('Proyecto', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleTrashProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    const ok = await onConfirm(
      'Mover proyecto a la papelera',
      trashConfirmationText(project),
      'warning'
    );
    if (!ok) return;
    setProjectBusy(project.projectId, true);
    try {
      const now = new Date().toISOString();
      if (isRemoteOnlyProject(project)) {
        if (!onSyncProjectUpsert || !cloudUid) {
          throw new Error('Inicia sesión para mover a la papelera proyectos de Firebase.');
        }
        const remoteNext: ProjectRecord = {
          ...project,
          deletedAt: now,
          updatedAt: now,
        };
        const syncRes = await onSyncProjectUpsert(remoteNext);
        if (!syncRes.ok) {
          throw new Error(
            syncRes.error || 'No se pudo mover a la papelera en Firebase.'
          );
        }
        await onRefresh(filter);
        onStatusMessage?.(`Proyecto "${project.name}" enviado a la papelera en Firebase`);
        return;
      }

      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/trash`,
        { method: 'POST' }
      );
      const updated = await readJsonResponse<{ project?: ProjectRecord }>(
        res,
        'Error moviendo a papelera.'
      );
      const recordToSync: ProjectRecord = updated.project || {
        ...project,
        deletedAt: now,
        updatedAt: now,
      };
      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(recordToSync)
        : undefined;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(
        `Proyecto "${project.name}" enviado a la papelera${formatSyncSuffix(syncRes)}`
      );
    } catch (err: unknown) {
      await onAlert('Papelera', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleRestoreProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    setProjectBusy(project.projectId, true);
    try {
      const now = new Date().toISOString();
      const restoredStatus: ProjectStatus =
        project.status === 'Archivado' ? 'En desarrollo' : project.status;

      if (isRemoteOnlyProject(project)) {
        if (!onSyncProjectUpsert || !cloudUid) {
          throw new Error('Inicia sesión para restaurar proyectos de Firebase.');
        }
        const remoteNext: ProjectRecord = {
          ...project,
          deletedAt: null,
          archived: false,
          status: restoredStatus,
          updatedAt: now,
        };
        const syncRes = await onSyncProjectUpsert(remoteNext);
        if (!syncRes.ok) {
          throw new Error(
            syncRes.error || 'No se pudo restaurar el proyecto en Firebase.'
          );
        }
        await onRefresh(filter);
        onStatusMessage?.(`Proyecto "${project.name}" restaurado en Firebase`);
        return;
      }

      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/restore`,
        { method: 'POST' }
      );
      const updated = await readJsonResponse<{ project?: ProjectRecord }>(
        res,
        'Error restaurando proyecto.'
      );
      const recordToSync: ProjectRecord = updated.project || {
        ...project,
        deletedAt: null,
        archived: false,
        status: restoredStatus,
        updatedAt: now,
      };
      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(recordToSync)
        : undefined;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(
        `Proyecto "${project.name}" restaurado${formatSyncSuffix(syncRes)}`
      );
    } catch (err: unknown) {
      await onAlert('Restaurar', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleRecoverProject = async (
    project: ProjectRecord,
    openAfter: 'studio' | 'explorer' | 'none' = 'none'
  ): Promise<ProjectRecord | null> => {
    if (busyProjectIds.has(project.projectId)) return null;
    setProjectBusy(project.projectId, true);
    try {
      const res = await apiFetch('/api/workspace/projects/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.projectId,
          name: project.name,
          description: project.description || '',
          goal: project.goal || '',
          projectType: project.projectType || 'web',
          techStack: project.techStack || [],
          customInstructions: project.customInstructions || '',
          status: project.status,
          archived: Boolean(project.archived),
          deletedAt: project.deletedAt ?? null,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
          versionCount: project.versionCount || 0,
          errorCount: project.errorCount || 0,
          lastAgentAction: project.lastAgentAction,
          lastError: project.lastError,
        }),
      });
      const data = await readJsonResponse<{
        project: ProjectRecord;
        existedLocally?: boolean;
        createdNewFiles?: boolean;
        recoveryReport?: ProjectRecoveryReport;
      }>(res, 'No se pudo recuperar el workspace local del proyecto.');
      const recovered = data.project;
      const report = data.recoveryReport || recovered.recoveryReport;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      if (!isRemoteOnlyProject(recovered) && recovered.persistenceStatus !== 'METADATA_ONLY') {
        void fetchProjectTechInventory(recovered.projectId, true);
      }
      if (report?.outcome === 'pending_source_import' || report?.outcome === 'metadata_only') {
        onStatusMessage?.(
          `Solo metadatos recuperados para "${recovered.name}". Importa el ZIP original para restaurar su código fuente.`
        );
      } else if (report?.outcome === 'partial') {
        onStatusMessage?.(report.message);
      } else {
        onStatusMessage?.(
          report?.message ||
            (data.existedLocally
              ? `Workspace "${recovered.name}" revinculado con Firebase.`
              : `Workspace "${recovered.name}" recuperado (ID preservado).`)
        );
      }
      if (openAfter === 'studio') {
        await onOpenInLiveStudio?.(recovered.path, recovered.projectId);
      } else if (openAfter === 'explorer') {
        setManagedProjectId(recovered.projectId);
        setHubView('explorer');
      }
      return recovered;
    } catch (err: unknown) {
      await onAlert(
        'Recuperar proyecto',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const triggerRecoverZipForProject = (project: ProjectRecord) => {
    recoverZipTargetRef.current = project;
    if (recoverZipInputRef.current) {
      recoverZipInputRef.current.value = '';
      recoverZipInputRef.current.click();
    }
  };

  const handleRecoverProjectFromZip = async (project: ProjectRecord, file: File) => {
    if (busyProjectIds.has(project.projectId)) return;
    setProjectBusy(project.projectId, true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('name', project.name);
      if (project.description) formData.append('description', project.description);
      if (project.goal) formData.append('goal', project.goal);
      if (project.projectType) formData.append('projectType', project.projectType);
      if (project.techStack?.length) {
        formData.append('techStack', JSON.stringify(project.techStack));
      }
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/recover-from-zip`,
        {
          method: 'POST',
          body: formData,
        }
      );
      const data = await readJsonResponse<{
        project: ProjectRecord;
        recoveryReport?: ProjectRecoveryReport;
      }>(res, 'No se pudo restaurar el código fuente desde el ZIP.');
      await onRefresh(filter);
      await fetchAllProjectRecords();
      void fetchProjectTechInventory(data.project.projectId, true);
      onStatusMessage?.(
        data.recoveryReport?.message ||
          `Código fuente de "${data.project.name}" restaurado desde ${file.name}.`
      );
    } catch (err: unknown) {
      await onAlert(
        'Importar ZIP original',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setProjectBusy(project.projectId, false);
      recoverZipTargetRef.current = null;
      if (recoverZipInputRef.current) recoverZipInputRef.current.value = '';
    }
  };

  const handleSyncSingleProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    if (!onSyncProjectUpsert || !cloudUid) {
      await fetchAllProjectRecords();
      await onRefresh(filter);
      onStatusMessage?.('Estado local actualizado. Inicia sesión para sincronizar con Firebase.');
      return;
    }
    setProjectBusy(project.projectId, true);
    try {
      const syncRes = await onSyncProjectUpsert(project);
      await onRefresh(filter);
      await fetchAllProjectRecords();
      if (syncRes.ok) {
        onStatusMessage?.(`Proyecto "${project.name}" sincronizado correctamente con Firebase.`);
      } else if (syncRes.conflict) {
        await onAlert(
          'Conflicto de sincronización',
          `Se detectó una versión más reciente de "${project.name}" en Firebase. Actualizamos la lista para proteger tus cambios antes de sobrescribir.`
        );
      } else {
        await onAlert(
          'Sincronización',
          syncRes.error || 'No se pudo sincronizar el proyecto con Firebase.'
        );
      }
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleBackupProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    setProjectBusy(project.projectId, true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/backup`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: `Respaldo manual · ${new Date().toLocaleTimeString()}` }),
        }
      );
      const data = await readJsonResponse<{
        snapshot: ProjectVersionSnapshot;
        systemStatus?: typeof persistenceSysStatus;
      }>(res, 'No se pudo respaldar el proyecto.');
      if (data.systemStatus) setPersistenceSysStatus(data.systemStatus);
      await fetchAllProjectRecords();
      await onRefresh(filter);
      onStatusMessage?.(
        data.snapshot.remoteBackedUp
          ? `Respaldo remoto y local verificado para "${project.name}" (${data.snapshot.treeHash?.slice(0, 10) || ''}).`
          : `Snapshot local CAS verificado para "${project.name}" (${data.snapshot.fileCount} archivo(s), SHA-256 ${data.snapshot.treeHash?.slice(0, 10) || ''}).`
      );
    } catch (err: unknown) {
      await onAlert('Respaldar proyecto', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleVerifyProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    setProjectBusy(project.projectId, true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/verify`,
        { method: 'POST' }
      );
      const data = await readJsonResponse<{
        persistenceStatus: string;
        verifyResult: { ok: boolean; detail: string };
      }>(res, 'No se pudo verificar la integridad del proyecto.');
      await fetchAllProjectRecords();
      onStatusMessage?.(`${project.name}: ${data.verifyResult.detail}`);
    } catch (err: unknown) {
      await onAlert('Verificar integridad SHA-256', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const toggleTrashProjectSelection = (projectId: string) => {
    setSelectedTrashProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const handleBulkRestoreProjects = async (targets: ProjectRecord[]) => {
    if (targets.length === 0) return;
    const ok = await onConfirm(
      'Restaurar proyectos seleccionados',
      `¿Restaurar ${targets.length} proyecto(s) desde la papelera? Todos sus datos y metadatos se conservarán intactos.`,
      'info'
    );
    if (!ok) return;
    setBusyAction(true);
    try {
      const localTargets = targets.filter((p) => !isRemoteOnlyProject(p));
      const remoteTargets = targets.filter((p) => isRemoteOnlyProject(p));
      let restoredCount = 0;
      const errors: string[] = [];

      if (localTargets.length > 0) {
        const res = await apiFetch('/api/workspace/projects/restore-bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectIds: localTargets.map((p) => p.projectId),
          }),
        });
        const data = await readJsonResponse<{
          restored?: ProjectRecord[];
          failed?: Array<{ projectId: string; error: string }>;
        }>(res, 'No se pudo ejecutar la restauración masiva local.');
        for (const r of data.restored || []) {
          restoredCount += 1;
          if (onSyncProjectUpsert && cloudUid) {
            await onSyncProjectUpsert(r);
          }
        }
        for (const f of data.failed || []) {
          errors.push(`${f.projectId}: ${f.error}`);
        }
      }

      if (remoteTargets.length > 0) {
        const now = new Date().toISOString();
        for (const proj of remoteTargets) {
          if (!onSyncProjectUpsert || !cloudUid) {
            errors.push(`${proj.name}: inicia sesión para restaurar desde Firebase.`);
            continue;
          }
          const syncRes = await onSyncProjectUpsert({
            ...proj,
            deletedAt: null,
            archived: false,
            status: proj.status === 'Archivado' ? 'En desarrollo' : proj.status,
            updatedAt: now,
          });
          if (syncRes.ok) restoredCount += 1;
          else errors.push(`${proj.name}: ${syncRes.error || 'error Firebase'}`);
        }
      }

      setSelectedTrashProjectIds(new Set());
      await onRefresh(filter);
      await fetchAllProjectRecords();
      if (errors.length > 0) {
        await onAlert(
          'Restauración masiva parcial',
          `Restaurados: ${restoredCount}\nPendientes/errores:\n- ${errors.join('\n- ')}`
        );
      } else {
        onStatusMessage?.(`Se restauraron ${restoredCount} proyecto(s) desde la papelera.`);
      }
    } catch (err: unknown) {
      await onAlert('Restauración masiva', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleBulkPermanentDeleteProjects = async (targets: ProjectRecord[]) => {
    if (targets.length === 0) return;
    const sampleNames = targets.slice(0, 5).map((p) => `• ${p.name}`).join('\n');
    const extraCount = targets.length > 5 ? `\n... y ${targets.length - 5} más` : '';
    const hasCloud = Boolean(cloudUid && onSyncProjectDelete);
    const totalSize = targets.reduce((sum, p) => sum + projectSizeBytes(p), 0);
    const scopeNote = hasCloud
      ? 'Sus archivos locales, versiones, respaldos anteriores y registros en Firebase serán eliminados permanentemente.'
      : 'Sus archivos locales, versiones y respaldos anteriores serán eliminados permanentemente.';
    const ok = await onConfirm(
      `Eliminar permanentemente ${targets.length} proyecto(s)`,
      `Vas a eliminar de forma DEFINITIVA exactamente ${targets.length} proyecto(s) de la papelera (${formatProjectBytes(totalSize)} en total):\n\n${sampleNames}${extraCount}\n\nAntes de borrar cada uno se guarda un respaldo recuperable en este equipo (sin .env/claves), restaurable desde la papelera.\n${scopeNote}\n¿Confirmas esta eliminación masiva?`,
      'danger'
    );
    if (!ok) return;

    setBusyAction(true);
    try {
      const localTargets = targets.filter((p) => !isRemoteOnlyProject(p));
      const remoteTargets = targets.filter((p) => isRemoteOnlyProject(p));
      const succeededIds = new Set<string>();
      const failedIds = new Set<string>();
      const errors: string[] = [];
      let deletedCount = 0;

      if (localTargets.length > 0) {
        const res = await apiFetch('/api/workspace/projects/delete-permanent-bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectIds: localTargets.map((p) => p.projectId),
            confirmed: true,
          }),
        });
        const data = await readJsonResponse<{
          deleted?: Array<{ projectId: string; deletedLocal?: boolean }>;
          failed?: Array<{ projectId: string; error: string }>;
        }>(res, 'No se pudo ejecutar la eliminación masiva permanente.');

        const localNameMap = new Map(localTargets.map((p) => [p.projectId, p.name]));
        for (const d of data.deleted || []) {
          const label = localNameMap.get(d.projectId) || d.projectId;
          if (hasCloud && onSyncProjectDelete) {
            const syncRes = await onSyncProjectDelete(d.projectId);
            if (!syncRes.ok) {
              errors.push(`${label}: eliminado localmente, pero falló en Firebase (${syncRes.error || 'error'})`);
              failedIds.add(d.projectId);
              continue;
            }
          }
          succeededIds.add(d.projectId);
          deletedCount += 1;
        }
        for (const f of data.failed || []) {
          const label = localNameMap.get(f.projectId) || f.projectId;
          errors.push(`${label}: ${f.error}`);
          failedIds.add(f.projectId);
        }
      }

      if (remoteTargets.length > 0) {
        for (const proj of remoteTargets) {
          if (!hasCloud || !onSyncProjectDelete) {
            errors.push(`${proj.name}: inicia sesión para eliminar registros de Firebase.`);
            failedIds.add(proj.projectId);
            continue;
          }
          const syncRes = await onSyncProjectDelete(proj.projectId);
          if (syncRes.ok) {
            succeededIds.add(proj.projectId);
            deletedCount += 1;
          } else {
            errors.push(`${proj.name}: ${syncRes.error || 'error Firebase'}`);
            failedIds.add(proj.projectId);
          }
        }
      }

      if (succeededIds.size > 0) {
        setAllRecords((prev) => prev.filter((p) => !succeededIds.has(p.projectId)));
      }
      setSelectedTrashProjectIds((prev) => {
        const next = new Set<string>();
        for (const id of prev) {
          if (failedIds.has(id)) next.add(id);
        }
        return next;
      });
      await onRefresh(filter);
      await fetchAllProjectRecords();
      if (errors.length > 0) {
        await onAlert(
          'Eliminación masiva parcial',
          `Eliminados permanentemente: ${deletedCount}\nPendientes/errores (${errors.length}):\n- ${errors.join('\n- ')}`
        );
      } else {
        onStatusMessage?.(
          `Se eliminaron permanentemente ${deletedCount} proyecto(s) de la papelera.`
        );
      }
    } catch (err: unknown) {
      await onAlert(
        'Eliminación masiva',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenDeletedFiles = async (project: ProjectRecord) => {
    setDeletedFilesModalProject(project);
    setDeletedFilesList([]);
    setDeletedFilesError('');
    setSelectedDeletedFileIds(new Set());
    if (isRemoteOnlyProject(project)) {
      setDeletedFilesError(
        'Este proyecto aún no tiene archivos locales en este backend. Recupéralo primero para inspeccionar respaldos locales.'
      );
      return;
    }
    setDeletedFilesLoading(true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/trash-files`
      );
      const data = await readJsonResponse<{ deletedFiles?: BackupEntry[] }>(
        res,
        'No se pudieron cargar los archivos eliminados del proyecto.'
      );
      setDeletedFilesList(data.deletedFiles || []);
    } catch (err: unknown) {
      setDeletedFilesError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletedFilesLoading(false);
    }
  };

  const handleRestoreDeletedFiles = async (backupIds: string[]) => {
    if (!deletedFilesModalProject || backupIds.length === 0) return;
    const ok = await onConfirm(
      backupIds.length === 1 ? 'Recuperar archivo eliminado' : 'Recuperar archivos seleccionados',
      `¿Restaurar ${backupIds.length} archivo(s) eliminado(s) en "${deletedFilesModalProject.name}"?\nLos archivos se recrearán en su ruta original sin borrar ningún respaldo histórico.`,
      'info'
    );
    if (!ok) return;
    setRestoringDeletedFiles(true);
    try {
      const approvalToken = await requestServerApproval('backup_restore', {
        backupIds,
        projectId: deletedFilesModalProject.projectId,
      });
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(deletedFilesModalProject.projectId)}/trash-files/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ backupIds, approvalToken }),
        }
      );
      const data = await readJsonResponse<{
        restored?: Array<{ backupId: string; restored: string }>;
        failed?: Array<{ backupId: string; error: string }>;
        deletedFiles?: BackupEntry[];
      }>(res, 'Error restaurando archivos eliminados.');
      const okCount = data.restored?.length || 0;
      const failCount = data.failed?.length || 0;
      setDeletedFilesList(data.deletedFiles || []);
      setSelectedDeletedFileIds(new Set());
      await onRefresh(filter);
      await onRefreshBackups();
      await fetchAllProjectRecords();
      if (failCount > 0) {
        await onAlert(
          'Recuperación parcial',
          `Recuperados: ${okCount}\nFallidos: ${failCount}\n${(data.failed || [])
            .slice(0, 5)
            .map((f) => `- ${f.backupId}: ${f.error}`)
            .join('\n')}`
        );
      } else {
        onStatusMessage?.(
          `Se recuperaron ${okCount} archivo(s) eliminado(s) en "${deletedFilesModalProject.name}".`
        );
      }
    } catch (err: unknown) {
      await onAlert(
        'Recuperar archivos',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRestoringDeletedFiles(false);
    }
  };

  const handlePermanentDeleteProject = async (project: ProjectRecord) => {
    if (busyProjectIds.has(project.projectId)) return;
    const remoteOnly = isRemoteOnlyProject(project);
    const hasCloud = Boolean(cloudUid && onSyncProjectDelete);
    const scopeDescription = remoteOnly
      ? 'su registro, versiones e investigaciones en Firebase'
      : hasCloud
        ? 'sus archivos en sandbox, versiones, investigaciones locales y su registro en Firebase'
        : 'sus archivos en sandbox, versiones e investigaciones locales';
    const ok = await onConfirm(
      'Eliminar proyecto permanentemente',
      remoteOnly
        ? `¿Eliminar definitivamente "${project.name}" (${scopeDescription})?\nNo tiene carpeta local en este equipo, así que no hay respaldo local que guardar. Esta acción no se puede deshacer.`
        : deleteConfirmationText(project, { hasCloud }),
      'danger'
    );
    if (!ok) return;

    setProjectBusy(project.projectId, true);
    try {
      let existedLocally = false;
      let deletedLocal = false;

      if (!remoteOnly) {
        const res = await apiFetch(
          `/api/workspace/projects/${encodeURIComponent(project.projectId)}`,
          { method: 'DELETE' }
        );

        let body: {
          deleted?: boolean;
          existedLocally?: boolean;
          deletedLocal?: boolean;
          code?: string;
          error?: string;
        } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          body = {};
        }

        if (res.ok) {
          existedLocally = body.existedLocally !== false;
          deletedLocal = body.deletedLocal !== false;
        } else if (res.status === 404 && body.code === 'LOCAL_NOT_FOUND') {
          // Distinguir explícitamente: no existe en el backend local, pero puede existir en Firestore
          existedLocally = false;
          deletedLocal = false;
        } else if (res.status === 403) {
          throw new Error(
            body.error || 'Acceso denegado: este proyecto pertenece a otro usuario.'
          );
        } else {
          throw new Error(
            body.error || `Error eliminando proyecto localmente (HTTP ${res.status}).`
          );
        }
      }

      if (!hasCloud && !existedLocally && !remoteOnly) {
        throw new Error(
          'El proyecto no se encontró en el Workspace local y no hay sesión activa de Firebase.'
        );
      }

      if (hasCloud && onSyncProjectDelete) {
        const syncRes = await onSyncProjectDelete(project.projectId);
        if (!syncRes.ok) {
          if (syncRes.offline || syncRes.queued) {
            await onRefresh(filter);
            await fetchAllProjectRecords();
            onStatusMessage?.(
              deletedLocal
                ? `"${project.name}" eliminado localmente; eliminación en Firebase en cola por falta de conexión`
                : `Eliminación de "${project.name}" en Firebase en cola por falta de conexión`
            );
            return;
          }
          const prefix = deletedLocal
            ? 'Eliminado en el Workspace local, pero falló la eliminación en Firebase (eliminación parcial — puedes reintentar): '
            : 'No se pudo eliminar en Firebase: ';
          await onRefresh(filter);
          await fetchAllProjectRecords();
          throw new Error(`${prefix}${syncRes.error || 'Error desconocido en Firestore.'}`);
        }
      }

      setAllRecords((prev) => prev.filter((p) => p.projectId !== project.projectId));
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(
        remoteOnly || !existedLocally
          ? `Proyecto "${project.name}" eliminado definitivamente de Firebase`
          : hasCloud
            ? `Proyecto "${project.name}" eliminado definitivamente (local y Firebase)`
            : `Proyecto "${project.name}" eliminado definitivamente`
      );
    } catch (err: unknown) {
      await onAlert('Eliminar', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleToggleFavorite = async (project: ProjectRecord) => {
    const next = !project.favorite;
    if (isRemoteOnlyProject(project)) {
      // Solo Firebase: favorito en este navegador (declarado, no viaja a la nube).
      setLocalFavoriteIds(setLocalFavoriteProjectId(project.projectId, next));
      onStatusMessage?.(
        next
          ? `"${project.name}" favorito en este navegador (proyecto solo en Firebase)`
          : `"${project.name}" ya no es favorito`
      );
      return;
    }
    setProjectBusy(project.projectId, true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ favorite: next }),
        }
      );
      await readJsonResponse(res, 'Error guardando favorito.');
      setAllRecords((prev) =>
        prev.map((p) => (p.projectId === project.projectId ? { ...p, favorite: next } : p))
      );
      onStatusMessage?.(
        next ? `"${project.name}" favorito: quedará arriba` : `"${project.name}" ya no es favorito`
      );
    } catch (err: unknown) {
      await onAlert('Favorito', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleSetManualState = async (
    project: ProjectRecord,
    manualState: ProjectManualState | null
  ) => {
    if (isRemoteOnlyProject(project)) {
      await onAlert(
        'Estado del proyecto',
        'Este proyecto solo existe en Firebase: el estado manual se guarda en el servidor local, así que primero recupéralo en este equipo.'
      );
      return;
    }
    setProjectBusy(project.projectId, true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ manualState }),
        }
      );
      await readJsonResponse(res, 'Error guardando el estado del proyecto.');
      setAllRecords((prev) =>
        prev.map((p) => (p.projectId === project.projectId ? { ...p, manualState } : p))
      );
      onStatusMessage?.(
        manualState
          ? `"${project.name}" marcado como ${projectManualStateInfo(manualState)?.label}`
          : `"${project.name}" quedó sin estado`
      );
    } catch (err: unknown) {
      await onAlert('Estado del proyecto', err instanceof Error ? err.message : String(err));
    } finally {
      setProjectBusy(project.projectId, false);
    }
  };

  const handleRestoreDeletedBackup = async (backup: DeletedProjectBackupInfo) => {
    const ok = await onConfirm(
      'Restaurar respaldo de borrado',
      `¿Restaurar "${backup.name}" (${formatProjectBytes(backup.sizeBytes)} · ${backup.fileCount} archivo(s), borrado el ${backup.deletedAt.slice(0, 16).replace('T', ' ')}) como proyecto nuevo?\nNo cambia tu proyecto activo y el respaldo se conserva.`,
      'info'
    );
    if (!ok) return;
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/workspace/projects/deleted-backups/${encodeURIComponent(backup.backupId)}/restore`,
        { method: 'POST' }
      );
      const data = await readJsonResponse<{
        project: ProjectRecord;
        restoredFiles: number;
        deletedBackups?: DeletedProjectBackupInfo[];
        limits?: ProjectLimitsInfo;
      }>(res, 'Error restaurando el respaldo.');
      if (Array.isArray(data.deletedBackups)) setDeletedBackups(data.deletedBackups);
      if (data.limits) setProjectLimits(data.limits);
      await onRefresh(filter);
      await fetchAllProjectRecords();
      onStatusMessage?.(
        `Restaurado: ${data.project.name} (${data.restoredFiles} archivo(s) verificados por SHA-256)`
      );
    } catch (err: unknown) {
      await onAlert('Restaurar respaldo', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportZip = async (project: ProjectRecord) => {
    if (isRemoteOnlyProject(project)) {
      await onAlert(
        'Exportar ZIP',
        `"${project.name}" existe únicamente en Firebase y no tiene archivos locales en este backend para exportar.`
      );
      return;
    }
    try {
      onStatusMessage?.(`Generando ZIP de ${project.name}...`);
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(project.projectId)}/export`
      );
      if (!res.ok) {
        throw new Error(`Error exportando ZIP (HTTP ${res.status}).`);
      }
      const files = res.headers.get('x-minato-export-files');
      const skippedSensitive = Number(res.headers.get('x-minato-export-skipped-sensitive') || 0);
      const skippedOversized = Number(res.headers.get('x-minato-export-skipped-oversized') || 0);
      const truncated = Number(res.headers.get('x-minato-export-truncated') || 0);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'proyecto'}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      const notes: string[] = [];
      if (skippedSensitive > 0) notes.push(`${skippedSensitive} sensible(s) .env/claves fuera`);
      if (skippedOversized > 0) notes.push(`${skippedOversized} demasiado grande(s) fuera`);
      if (truncated > 0) notes.push(`${truncated} fuera por tope de listado`);
      onStatusMessage?.(
        `ZIP exportado: ${project.name}${files ? ` (${files} archivo(s))` : ''}${notes.length ? ` · ${notes.join(' · ')}` : ' · sin omisiones'}`
      );
    } catch (err: unknown) {
      await onAlert(
        'Exportar ZIP',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleCancelZipImport = async () => {
    zipCancelRequestedRef.current = true;
    const uploadId = activeZipUploadIdRef.current;
    if (uploadId) {
      try {
        await apiFetch(`/api/workspace/projects/import-zip/${encodeURIComponent(uploadId)}`, {
          method: 'DELETE',
        });
      } catch {
        // Ignore network failure while cancelling
      }
    }
    onStatusMessage?.('Cancelando importación ZIP...');
  };

  const handleImportZip = async (file: File) => {
    const CHUNKED_THRESHOLD_BYTES = 8 * 1024 * 1024;
    const defaultName = file.name.replace(/\.zip$/i, '');
    zipCancelRequestedRef.current = false;
    activeZipUploadIdRef.current = null;
    setBusyAction(true);
    setZipImportProgress({
      fileName: file.name,
      phase: 'preparing',
      uploadedBytes: 0,
      totalBytes: file.size,
      chunkIndex: 0,
      totalChunks: 1,
      extractedFiles: 0,
      totalFiles: 0,
      batchIndex: 0,
      totalBatches: 0,
    });

    try {
      let chunkSizeBytes = 4 * 1024 * 1024;
      let maxUploadBytes = 250 * 1024 * 1024;
      try {
        const limRes = await apiFetch('/api/workspace/projects/import-zip/limits');
        if (limRes.ok) {
          const limData = (await limRes.json()) as {
            chunkSizeBytes?: number;
            maxUploadBytes?: number;
          };
          if (typeof limData.chunkSizeBytes === 'number' && limData.chunkSizeBytes >= 64 * 1024) {
            chunkSizeBytes = limData.chunkSizeBytes;
          }
          if (typeof limData.maxUploadBytes === 'number' && limData.maxUploadBytes >= 0) {
            maxUploadBytes = limData.maxUploadBytes;
          }
        }
      } catch {
        // Keep safe defaults below Cloud Run 32 MiB HTTP/1.1 limit
      }

      if (maxUploadBytes > 0 && file.size > maxUploadBytes) {
        throw new Error(
          `El archivo ZIP (${formatBytesCompact(file.size)}) supera el límite configurado del servidor (${formatBytesCompact(maxUploadBytes)}).`
        );
      }

      let importedProject: ProjectRecord;
      let importedReport: ZipImportReportClient | undefined;

      if (file.size > CHUNKED_THRESHOLD_BYTES) {
        const initRes = await apiFetch('/api/workspace/projects/import-zip/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            totalSize: file.size,
            chunkSize: chunkSizeBytes,
            name: defaultName,
          }),
        });
        const initData = await readJsonResponse<{
          uploadId: string;
          chunkSize: number;
          totalChunks: number;
        }>(initRes, 'No se pudo iniciar la subida por fragmentos.');

        const { uploadId, totalChunks } = initData;
        const serverChunkSize = initData.chunkSize || chunkSizeBytes;
        activeZipUploadIdRef.current = uploadId;

        for (let i = 0; i < totalChunks; i += 1) {
          if (zipCancelRequestedRef.current) {
            throw new Error('Importación ZIP cancelada por el usuario.');
          }
          const start = i * serverChunkSize;
          const end = Math.min(file.size, start + serverChunkSize);
          const blob = file.slice(start, end);

          setZipImportProgress({
            fileName: file.name,
            phase: 'uploading',
            uploadedBytes: start,
            totalBytes: file.size,
            chunkIndex: i + 1,
            totalChunks,
            extractedFiles: 0,
            totalFiles: 0,
            batchIndex: 0,
            totalBatches: 0,
            uploadId,
          });

          let uploaded = false;
          let lastErr: unknown;
          for (let attempt = 1; attempt <= 3; attempt += 1) {
            if (zipCancelRequestedRef.current) {
              throw new Error('Importación ZIP cancelada por el usuario.');
            }
            try {
              const form = new FormData();
              form.append('chunkIndex', String(i));
              form.append('chunk', blob, `chunk-${i}.part`);
              const chunkRes = await apiFetch(
                `/api/workspace/projects/import-zip/${encodeURIComponent(uploadId)}/chunk`,
                { method: 'POST', body: form }
              );
              await readJsonResponse(chunkRes, `Error subiendo fragmento ${i + 1}/${totalChunks}.`);
              uploaded = true;
              break;
            } catch (err: unknown) {
              lastErr = err;
              if (attempt < 3) {
                await new Promise<void>((resolve) => setTimeout(resolve, 450 * attempt));
              }
            }
          }
          if (!uploaded) {
            throw lastErr instanceof Error
              ? lastErr
              : new Error(`No se pudo subir el fragmento ${i + 1}/${totalChunks}.`);
          }

          setZipImportProgress((prev) =>
            prev ? { ...prev, uploadedBytes: end, chunkIndex: i + 1 } : prev
          );
        }

        const completeRes = await apiFetch(
          `/api/workspace/projects/import-zip/${encodeURIComponent(uploadId)}/complete`,
          { method: 'POST' }
        );
        await readJsonResponse(completeRes, 'No se pudo iniciar la extracción del ZIP.');

        let completedData: {
          status: string;
          project?: ProjectRecord;
          report?: ZipImportReportClient;
          error?: string;
        } | null = null;

        while (true) {
          if (zipCancelRequestedRef.current) {
            throw new Error('Importación ZIP cancelada por el usuario.');
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 400));
          const statusRes = await apiFetch(
            `/api/workspace/projects/import-zip/${encodeURIComponent(uploadId)}/status`
          );
          const st = await readJsonResponse<{
            status: 'uploading' | 'assembling' | 'extracting' | 'completed' | 'failed' | 'cancelled';
            progress?: {
              phase?: string;
              extractedFiles?: number;
              total?: number;
              batchIndex?: number;
              totalBatches?: number;
            };
            project?: ProjectRecord;
            report?: ZipImportReportClient;
            error?: string;
          }>(statusRes, 'No se pudo consultar el progreso de la importación.');

          setZipImportProgress({
            fileName: file.name,
            phase:
              st.status === 'assembling'
                ? 'assembling'
                : st.progress?.phase === 'finalizing'
                  ? 'finalizing'
                  : 'extracting',
            uploadedBytes: file.size,
            totalBytes: file.size,
            chunkIndex: totalChunks,
            totalChunks,
            extractedFiles: st.progress?.extractedFiles || 0,
            totalFiles: st.progress?.total || 0,
            batchIndex: st.progress?.batchIndex || 0,
            totalBatches: st.progress?.totalBatches || 0,
            uploadId,
          });

          if (st.status === 'completed') {
            completedData = st;
            break;
          }
          if (st.status === 'failed' || st.status === 'cancelled') {
            throw new Error(st.error || 'La importación ZIP no pudo completarse.');
          }
        }

        if (!completedData?.project) {
          throw new Error('El servidor terminó sin devolver el proyecto importado.');
        }
        importedProject = completedData.project;
        importedReport = completedData.report;
      } else {
        setZipImportProgress({
          fileName: file.name,
          phase: 'uploading',
          uploadedBytes: 0,
          totalBytes: file.size,
          chunkIndex: 1,
          totalChunks: 1,
          extractedFiles: 0,
          totalFiles: 0,
          batchIndex: 0,
          totalBatches: 0,
        });
        const form = new FormData();
        form.append('file', file);
        form.append('name', defaultName);
        const res = await apiFetch('/api/workspace/projects/import-zip', {
          method: 'POST',
          body: form,
        });
        const data = await readJsonResponse<{
          project: ProjectRecord;
          report?: ZipImportReportClient;
        }>(res, 'No se pudo importar el ZIP.');
        importedProject = data.project;
        importedReport = data.report;
      }

      const syncRes = onSyncProjectUpsert
        ? await onSyncProjectUpsert(importedProject)
        : undefined;
      await onRefresh(filter);
      await fetchAllProjectRecords();
      void fetchProjectTechInventory(importedProject.projectId, true);
      setManagedProjectId(importedProject.projectId);
      setScopeTab('active');

      const summary = formatZipImportSummary(
        importedProject.name,
        importedReport,
        formatSyncSuffix(syncRes)
      );
      onStatusMessage?.(summary.statusText);
      if (summary.detailModal) {
        await onAlert('Importación ZIP completada', summary.detailModal);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (zipCancelRequestedRef.current || msg.toLowerCase().includes('cancelada')) {
        onStatusMessage?.('Importación ZIP cancelada.');
      } else {
        await onAlert('Importar ZIP', msg);
      }
    } finally {
      activeZipUploadIdRef.current = null;
      zipCancelRequestedRef.current = false;
      setZipImportProgress(null);
      setBusyAction(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const handleCreateSnapshot = async () => {
    if (!managedProject) return;
    if (isRemoteOnlyProject(managedProject)) {
      await onAlert(
        'Versiones',
        'Crear instantáneas de archivos requiere que el proyecto tenga archivos locales en este backend.'
      );
      return;
    }
    const label = await onPrompt(
      'Crear instantánea de versión',
      'Etiqueta para esta versión:',
      `Snapshot manual ${new Date().toLocaleTimeString('es-ES')}`
    );
    if (label === null) return;
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(managedProject.projectId)}/versions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: label.trim() || 'Snapshot manual' }),
        }
      );
      const data = await readJsonResponse<{
        snapshot?: ProjectVersionSnapshot;
        versions?: ProjectVersionSnapshot[];
      }>(res, 'Error creando versión.');
      let syncNote = '';
      if (onSyncProjectVersion && data.snapshot) {
        const nextCount = data.versions?.length || data.snapshot.versionNumber;
        const syncRes = await onSyncProjectVersion(
          data.snapshot,
          nextCount,
          `Snapshot: ${data.snapshot.label}`
        );
        syncNote = syncRes.ok
          ? ' y sincronizada en Firebase'
          : ` (aviso Firebase: ${syncRes.error || 'pendiente'})`;
      }
      await loadManagedDetails(managedProject.projectId, managedProject);
      await fetchAllProjectRecords();
      onStatusMessage?.(`Versión guardada correctamente${syncNote}`);
    } catch (err: unknown) {
      await onAlert('Versiones', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCompareVersions = async () => {
    if (!managedProject || !diffFrom || !diffTo) return;
    if (isRemoteOnlyProject(managedProject)) {
      await onAlert(
        'Diff de versiones',
        'El diff detallado de archivos requiere acceso a los snapshots locales del proyecto.'
      );
      return;
    }
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(managedProject.projectId)}/versions/diff?from=${encodeURIComponent(diffFrom)}&to=${encodeURIComponent(diffTo)}`
      );
      const data = await readJsonResponse<{ diffs?: VersionDiffItem[] }>(
        res,
        'Error calculando diferencias.'
      );
      setVersionDiffs(data.diffs || []);
    } catch (err: unknown) {
      await onAlert('Diff de versiones', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRollbackVersion = async (v: ProjectVersionSnapshot) => {
    if (!managedProject) return;
    if (isRemoteOnlyProject(managedProject)) {
      await onAlert(
        'Rollback',
        'Restaurar archivos a una versión anterior requiere que el proyecto exista localmente en este backend.'
      );
      return;
    }
    const ok = await onConfirm(
      'Restaurar versión del proyecto',
      `¿Restaurar "${managedProject.name}" a v${v.versionNumber} (${v.label})?\n\nMINATO Beta creará automáticamente un respaldo preventivo (pre_rollback) antes de restaurar.`,
      'warning'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(
        `/api/workspace/projects/${encodeURIComponent(managedProject.projectId)}/rollback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ versionId: v.versionId }),
        }
      );
      await readJsonResponse(res, 'Error restaurando versión.');
      await onRefresh(filter);
      await onRefreshBackups();
      await loadManagedDetails(managedProject.projectId, managedProject);
      await fetchAllProjectRecords();
      void fetchProjectTechInventory(managedProject.projectId, true);
      onStatusMessage?.(`Proyecto restaurado a v${v.versionNumber} (con snapshot pre_rollback)`);
    } catch (err: unknown) {
      await onAlert('Rollback', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteResearchItem = async (researchId: string) => {
    if (!managedProject) return;
    try {
      const res = await apiFetch(
        `/api/research/projects/${encodeURIComponent(managedProject.projectId)}/research/${encodeURIComponent(researchId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok && res.status !== 404) {
        await readJsonResponse(res, 'Error eliminando investigación.');
      }
      if (onSyncProjectResearchDelete) {
        const syncRes = await onSyncProjectResearchDelete(
          managedProject.projectId,
          researchId
        );
        if (!syncRes.ok) {
          throw new Error(
            syncRes.error || 'No se pudo eliminar la investigación en Firebase.'
          );
        }
      }
      await loadManagedDetails(managedProject.projectId, managedProject);
    } catch (err: unknown) {
      await onAlert('Investigación', err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenFile = async (relPath: string) => {
    try {
      const res = await apiFetch(
        `/api/workspace/file?path=${encodeURIComponent(relPath)}`
      );
      const data = await readJsonResponse<{
        content: string;
        sha256?: string;
        projectId?: string;
        projectPath?: string;
      }>(res, 'No se pudo abrir.');
      setCurrentFile(relPath);
      setEditorText(data.content);
      setSavedText(data.content);
      setOpenedFileMeta({
        projectId: data.projectId || activeProjectId || undefined,
        projectPath: data.projectPath || activePath || undefined,
        sha256: data.sha256,
      });
    } catch (err: unknown) {
      await onAlert(
        'Archivo',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleCreateFile = async () => {
    if (!activePath) {
      await onAlert('MINATO Beta', 'Selecciona o crea primero un proyecto.');
      return;
    }
    const rel = await onPrompt(
      'Nuevo archivo',
      'Ruta relativa dentro del proyecto:'
    );
    if (!rel || !rel.trim()) return;
    const cleanRel = rel.trim();
    const ok = await onConfirm(
      'Confirmar creación',
      `¿Crear el archivo?\n\n${cleanRel}`,
      'info'
    );
    if (!ok) return;

    try {
      const approvalToken = await requestServerApproval(
        'workspace_file_create',
        { path: cleanRel, content: '' }
      );
      const res = await apiFetch('/api/workspace/file/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: cleanRel, content: '', approvalToken }),
      });
      await readJsonResponse(res, 'Error creando archivo.');
      setCurrentFile(cleanRel);
      setEditorText('');
      setSavedText('');
      await onRefresh(filter);
      if (activeProjectId) {
        void fetchProjectTechInventory(activeProjectId, true);
      }
    } catch (err: unknown) {
      await onAlert('Error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveFile = async () => {
    if (!currentFile) return;
    const ok = await onConfirm(
      'Confirmar modificación',
      `¿Crear una copia de seguridad y modificar?\n\n${currentFile}`,
      'warning'
    );
    if (!ok) return;

    try {
      const approvalToken = await requestServerApproval(
        'workspace_file_save',
        { path: currentFile, content: editorText }
      );
      const res = await apiFetch('/api/workspace/file/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: currentFile,
          content: editorText,
          approvalToken,
          // Fase 27: proyecto y versión base explícitos (conflicto 409 si cambió).
          projectId: openedFileMeta?.projectId,
          projectPath: openedFileMeta?.projectPath,
          baseSha256: openedFileMeta?.sha256,
        }),
      });
      const data = await readJsonResponse<{ backup?: string; sha256?: string }>(
        res,
        'Error guardando archivo.'
      );
      setSavedText(editorText);
      if (data.sha256) {
        setOpenedFileMeta((prev) => (prev ? { ...prev, sha256: data.sha256 } : prev));
      }
      await onAlert('MINATO Beta', `Archivo guardado.\nBackup:\n${data.backup}`);
      await onRefresh(filter);
      await onRefreshBackups();
      if (activeProjectId) {
        void fetchProjectTechInventory(activeProjectId, true);
      }
    } catch (err: unknown) {
      await onAlert('Error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleGit = async (cmd: string) => {
    if (!activePath) {
      await onAlert('Git', 'Selecciona o crea primero un proyecto.');
      return;
    }
    try {
      const approvalToken = await requestServerApproval('agent_command', {
        command: cmd,
      });
      const res = await apiFetch('/api/agent/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, approvalToken }),
      });
      const data = await readJsonResponse<{ stdout?: string; stderr?: string }>(
        res,
        'Error git.'
      );
      const out = (data.stdout || data.stderr || '(sin cambios)').trim();
      await onAlert(cmd, out.slice(0, 3500));
    } catch (err: unknown) {
      await onAlert('Git', err instanceof Error ? err.message : String(err));
    }
  };

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <WorkspaceHeader
        zipInputRef={zipInputRef}
        handleImportZip={handleImportZip}
        recoverZipInputRef={recoverZipInputRef}
        recoverZipTargetRef={recoverZipTargetRef}
        handleRecoverProjectFromZip={handleRecoverProjectFromZip}
        setHubView={setHubView}
        hubView={hubView}
        allRecords={allRecords}
        managedProjectId={managedProjectId}
        activeProjectId={activeProjectId}
        setManagedProjectId={setManagedProjectId}
        busyAction={busyAction}
        setCreateOpen={setCreateOpen}
        persistenceSysStatus={persistenceSysStatus}
        projectLimits={projectLimits}
        zipImportProgress={zipImportProgress}
        handleCancelZipImport={handleCancelZipImport}
      />
      <WorkspaceHubView
        hubView={hubView}
        setScopeTab={setScopeTab}
        scopeTab={scopeTab}
        scopeCounts={scopeCounts}
        syncSnapshot={syncSnapshot}
        projectSearch={projectSearch}
        setProjectSearch={setProjectSearch}
        typeFilter={typeFilter}
        setTypeFilter={setTypeFilter}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        sortBy={sortBy}
        setSortBy={setSortBy}
        dateFilter={dateFilter}
        setDateFilter={setDateFilter}
        favoritesOnly={favoritesOnly}
        setFavoritesOnly={setFavoritesOnly}
        manualStateFilter={manualStateFilter}
        setManualStateFilter={setManualStateFilter}
        manualStateCounts={manualStateCounts}
        handleSetManualState={handleSetManualState}
        projectLimits={projectLimits}
        deletedBackups={deletedBackups}
        handleToggleFavorite={handleToggleFavorite}
        handleRestoreDeletedBackup={handleRestoreDeletedBackup}
        activeProjectName={
          effectiveRecords.find(
            (p) =>
              (activeProjectId && p.projectId === activeProjectId) ||
              (activePath && p.path === activePath)
          )?.name || ''
        }
        recordsLoadError={recordsLoadError}
        fetchAllProjectRecords={fetchAllProjectRecords}
        onRefresh={onRefresh}
        filter={filter}
        filteredProjects={filteredProjects}
        selectedTrashProjectIds={selectedTrashProjectIds}
        busyAction={busyAction}
        setSelectedTrashProjectIds={setSelectedTrashProjectIds}
        handleBulkRestoreProjects={handleBulkRestoreProjects}
        handleBulkPermanentDeleteProjects={handleBulkPermanentDeleteProjects}
        activeProjectId={activeProjectId}
        activePath={activePath}
        busyProjectIds={busyProjectIds}
        conversations={conversations}
        toggleTrashProjectSelection={toggleTrashProjectSelection}
        handleOpenDeletedFiles={handleOpenDeletedFiles}
        triggerRecoverZipForProject={triggerRecoverZipForProject}
        techInventories={techInventories}
        techLoadingIds={techLoadingIds}
        techErrors={techErrors}
        fetchProjectTechInventory={fetchProjectTechInventory}
        setManagedProjectId={setManagedProjectId}
        setManageSubTab={setManageSubTab}
        setHubView={setHubView}
        handleRecoverProject={handleRecoverProject}
        activateProject={activateProject}
        onOpenInLiveStudio={onOpenInLiveStudio}
        onOpenInGlobalChat={onOpenInGlobalChat}
        handleSyncSingleProject={handleSyncSingleProject}
        handleBackupProject={handleBackupProject}
        handleVerifyProject={handleVerifyProject}
        handleDuplicateProject={handleDuplicateProject}
        handleExportZip={handleExportZip}
        handleArchiveToggle={handleArchiveToggle}
        handleTrashProject={handleTrashProject}
        handleRestoreProject={handleRestoreProject}
        handlePermanentDeleteProject={handlePermanentDeleteProject}
      />
      <WorkspaceManageView
        hubView={hubView}
        managedProject={managedProject}
        activeProjectId={activeProjectId}
        activePath={activePath}
        handleToggleFavorite={handleToggleFavorite}
        setManagedProjectId={setManagedProjectId}
        allRecords={allRecords}
        onOpenInGlobalChat={onOpenInGlobalChat}
        activateProject={activateProject}
        busyProjectIds={busyProjectIds}
        handleRecoverProject={handleRecoverProject}
        onOpenInLiveStudio={onOpenInLiveStudio}
        triggerRecoverZipForProject={triggerRecoverZipForProject}
        handleOpenDeletedFiles={handleOpenDeletedFiles}
        onOpenProjectMemory={onOpenProjectMemory}
        versions={versions}
        projectResearch={projectResearch}
        projectConversations={projectConversations}
        setManageSubTab={setManageSubTab}
        manageSubTab={manageSubTab}
        techInventories={techInventories}
        techLoadingIds={techLoadingIds}
        techErrors={techErrors}
        fetchProjectTechInventory={fetchProjectTechInventory}
        editMeta={editMeta}
        setEditMeta={setEditMeta}
        handleDuplicateProject={handleDuplicateProject}
        handleExportZip={handleExportZip}
        busyAction={busyAction}
        handleSaveProjectMeta={handleSaveProjectMeta}
        diffFrom={diffFrom}
        setDiffFrom={setDiffFrom}
        diffTo={diffTo}
        setDiffTo={setDiffTo}
        handleCompareVersions={handleCompareVersions}
        handleCreateSnapshot={handleCreateSnapshot}
        versionDiffs={versionDiffs}
        setVersionDiffs={setVersionDiffs}
        handleRollbackVersion={handleRollbackVersion}
        handleDeleteResearchItem={handleDeleteResearchItem}
        onCreateConversationForProject={onCreateConversationForProject}
        onOpenConversation={onOpenConversation}
        activitySummary={activitySummary}
        files={files}
        operations={operations}
      />
      <WorkspaceExplorerView
        hubView={hubView}
        setCreateOpen={setCreateOpen}
        activePath={activePath}
        handleSelectProject={handleSelectProject}
        projects={projects}
        filter={filter}
        handleFilterChange={handleFilterChange}
        tree={tree}
        handleCreateFile={handleCreateFile}
        handleGit={handleGit}
        currentFile={currentFile}
        isDirty={isDirty}
        onOpenProjectMemory={onOpenProjectMemory}
        onOpenRepos={onOpenRepos}
        editorText={editorText}
        onSendSelectionToChat={onSendSelectionToChat}
        handleSaveFile={handleSaveFile}
        setEditorText={setEditorText}
        operations={operations}
        collapsedDirs={collapsedDirs}
        toggleDir={toggleDir}
        handleOpenFile={handleOpenFile}
      />
      <CreateProjectModal
        createOpen={createOpen}
        handleCreateStructuredProject={handleCreateStructuredProject}
        setCreateOpen={setCreateOpen}
        newName={newName}
        setNewName={setNewName}
        newType={newType}
        setNewType={setNewType}
        newDesc={newDesc}
        setNewDesc={setNewDesc}
        newGoal={newGoal}
        setNewGoal={setNewGoal}
        newStack={newStack}
        setNewStack={setNewStack}
        newInstructions={newInstructions}
        setNewInstructions={setNewInstructions}
        creating={creating}
      />
      <DeletedFilesModal
        deletedFilesModalProject={deletedFilesModalProject}
        deletedFilesLoading={deletedFilesLoading}
        deletedFilesList={deletedFilesList}
        setDeletedFilesModalProject={setDeletedFilesModalProject}
        deletedFilesError={deletedFilesError}
        restoringDeletedFiles={restoringDeletedFiles}
        selectedDeletedFileIds={selectedDeletedFileIds}
        setSelectedDeletedFileIds={setSelectedDeletedFileIds}
        handleRestoreDeletedFiles={handleRestoreDeletedFiles}
      />
    </div>
  );
}
