import { useCallback } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import {
  createUserConversation,
  deleteUserProject,
  deleteUserProjectResearch,
  listConversationMessages,
  listUserConversations,
  listUserProjects,
  recordUserProjectVersion,
  saveUserWorkspacePrefs,
  updateUserProjectVersionStats,
  upsertUserProject,
} from '../services/firestoreStore';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import type {
  BackupEntry,
  ChatMessage,
  ContextOptimizationNotice,
  ContextOverflowAlert,
  Conversation,
  OperationLog,
  ProjectRecord,
  ProjectSyncActionResult,
  ProjectVersionSnapshot,
  ProviderAvailabilityObservabilitySnapshot,
  ResilienceOverviewSnapshot,
  WorkspaceFile,
  WorkspaceProject,
} from '../types';
import {
  loadLocalConversations,
  loadLocalMessagesMap,
  saveLocalConversations,
  saveLocalMessagesForConversation,
} from '../utils/conversationStorage';
import { extractPendingProjectOps, mergeProjectRecords } from '../utils/projectSync';
import { apiFetch, readJsonResponse } from '../utils/http';
import type { PendingOverflowRetry } from './appTypes';
import type { useRefreshCoreHandlers } from './useRefreshCoreHandlers';

export interface SyncRefreshHandlersDeps {
  cloudUser: User | null;
  setResilienceOverview: Dispatch<SetStateAction<ResilienceOverviewSnapshot | null>>;
  setProviderAvailability: Dispatch<SetStateAction<ProviderAvailabilityObservabilitySnapshot | null>>;
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  activeConversationId: string | null;
  setActiveConversationId: Dispatch<SetStateAction<string | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setChatContextNotice: Dispatch<SetStateAction<ContextOptimizationNotice | null>>;
  setChatContextOverflow: Dispatch<SetStateAction<ContextOverflowAlert | null>>;
  setActiveProjectPath: Dispatch<SetStateAction<string>>;
  activeProjectId: string;
  setActiveProjectId: Dispatch<SetStateAction<string>>;
  setProjects: Dispatch<SetStateAction<WorkspaceProject[]>>;
  setProjectRecords: Dispatch<SetStateAction<ProjectRecord[]>>;
  setWorkspaceFiles: Dispatch<SetStateAction<WorkspaceFile[]>>;
  setOperations: Dispatch<SetStateAction<OperationLog[]>>;
  setBackups: Dispatch<SetStateAction<BackupEntry[]>>;
  cloudUserRef: RefObject<User | null>;
  pendingOverflowRetryRef: RefObject<PendingOverflowRetry | null>;
  refreshStatus: ReturnType<typeof useRefreshCoreHandlers>['refreshStatus'];
}

export function useSyncRefreshHandlers(deps: SyncRefreshHandlersDeps) {
  const {
    cloudUser, setResilienceOverview, setProviderAvailability,
    setConversations, activeConversationId, setActiveConversationId,
    setMessages, setChatContextNotice, setChatContextOverflow,
    setActiveProjectPath, activeProjectId, setActiveProjectId,
    setProjects, setProjectRecords, setWorkspaceFiles,
    setOperations, setBackups, cloudUserRef,
    pendingOverflowRetryRef, refreshStatus,
  } = deps;
  const refreshResilience = useCallback(async () => {
    const [res, availRes] = await Promise.all([
      apiFetch('/api/providers/resilience'),
      apiFetch('/api/autonomous/providers/availability').catch(() => null),
    ]);
    if (res.ok) {
      const snap = await readJsonResponse<ResilienceOverviewSnapshot>(
        res,
        'Error cargando telemetría de resiliencia.'
      );
      setResilienceOverview(snap);
    }
    if (availRes && availRes.ok) {
      const availPayload = await readJsonResponse<{
        ok?: boolean;
        availability?: ProviderAvailabilityObservabilitySnapshot;
      }>(availRes, 'Error cargando disponibilidad de proveedores.');
      if (availPayload?.availability) {
        setProviderAvailability(availPayload.availability);
      }
    }
  }, []);

  const handleProbeProviderAvailability = useCallback(async (providerId: string) => {
    const res = await apiFetch('/api/autonomous/providers/availability/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId }),
    });
    const data = await readJsonResponse<{
      ok?: boolean;
      availability?: ProviderAvailabilityObservabilitySnapshot;
    }>(res, 'Error verificando disponibilidad del proveedor.');
    if (data?.availability) {
      setProviderAvailability(data.availability);
    }
  }, []);

  const refreshWorkspace = useCallback(
    async (query = '') => {
      let res: Response;
      let allLocalRes: Response | null = null;
      try {
        [res, allLocalRes] = await Promise.all([
          apiFetch('/api/workspace'),
          apiFetch('/api/workspace/projects?includeArchived=true&includeTrashed=true').catch(
            () => null
          ),
        ]);
      } catch {
        // Transient network/auth-refresh failure: keep existing projects & active context intact
        return;
      }
      if (!res.ok) return;
      const data = await readJsonResponse<{
        ownerUid?: string;
        activePath?: string;
        activeProjectId?: string;
        activeProject?: ProjectRecord;
        projects?: WorkspaceProject[];
        projectRecords?: ProjectRecord[];
        operations?: OperationLog[];
        files?: WorkspaceFile[];
      }>(res, 'Error cargando workspace.');

      const user = cloudUserRef.current;
      // Defense-in-depth: never overwrite a signed-in user's project list with another owner's workspace
      if (user && data.ownerUid && data.ownerUid !== user.uid) {
        return;
      }

      let localRecords = data.projectRecords || [];
      if (allLocalRes && allLocalRes.ok) {
        try {
          const allLocalData = await readJsonResponse<{
            ownerUid?: string;
            projects?: ProjectRecord[];
          }>(allLocalRes, 'Error listando proyectos locales.');
          if (
            Array.isArray(allLocalData.projects) &&
            (!user || !allLocalData.ownerUid || allLocalData.ownerUid === user.uid)
          ) {
            localRecords = allLocalData.projects;
          }
        } catch {
          // Keep /api/workspace projectRecords fallback
        }
      }

      const nextActivePath = data.activePath || '';
      const nextActiveId = data.activeProjectId || data.activeProject?.projectId || '';
      setActiveProjectPath(nextActivePath);
      setActiveProjectId(nextActiveId);
      setProjects(data.projects || []);
      setOperations(data.operations || []);

      let remoteRecords: ProjectRecord[] = [];
      let remoteAvailable = false;
      if (user) {
        try {
          remoteRecords = await listUserProjects(user.uid);
          remoteAvailable = true;
        } catch {
          // Offline or transient Firestore error: keep backend records without overwriting cloud
          remoteAvailable = false;
        }
      }

      const pendingOps = extractPendingProjectOps(
        persistenceSyncManager.getQueuedOperations()
      );
      const mergedRecords = mergeProjectRecords({
        localRecords,
        remoteRecords,
        remoteAvailable,
        pendingOps,
        ownerUid: user?.uid || null,
      });
      setProjectRecords(mergedRecords);

      if (query.trim()) {
        const fRes = await apiFetch(
          `/api/workspace/files?q=${encodeURIComponent(query)}`
        );
        if (fRes.ok) {
          const fData = await readJsonResponse<{ files?: WorkspaceFile[] }>(
            fRes,
            'Error filtrando archivos.'
          );
          setWorkspaceFiles(fData.files || []);
        }
      } else {
        setWorkspaceFiles(data.files || []);
      }

      if (user && nextActivePath && nextActiveId) {
        saveUserWorkspacePrefs(user.uid, {
          lastActiveProjectId: nextActiveId,
          lastActiveProjectPath: nextActivePath,
        }).catch(() => {});
      }
      await refreshStatus();
    },
    [refreshStatus]
  );

  const handleSyncProjectUpsert = useCallback(
    async (project: ProjectRecord): Promise<ProjectSyncActionResult> => {
      const user = cloudUserRef.current;
      if (!user) {
        return { ok: true };
      }
      const key = `proj_upsert_${project.projectId}`;
      const ok = await persistenceSyncManager.runConfirmedSave(
        key,
        async () => {
          await upsertUserProject(
            user.uid,
            project,
            project.remoteUpdatedAt
              ? { expectedUpdatedAt: project.remoteUpdatedAt }
              : undefined
          );
        },
        {
          key,
          label: `Sincronizar proyecto "${project.name}"`,
          payload: {
            kind: 'project_upsert',
            project,
          },
        }
      );
      if (ok) {
        persistenceSyncManager.removeQueuedOperation(key);
        return { ok: true };
      }
      const snap = persistenceSyncManager.getSnapshot();
      const errMsg = snap.lastError || 'No se pudo sincronizar el proyecto con Firebase.';
      const isOffline = snap.status === 'offline';
      const isPerm = /permission-denied|insufficient permissions|otro usuario/i.test(errMsg);
      const isConflict = snap.conflictDetected || /conflict|más recientemente/i.test(errMsg);
      return {
        ok: false,
        queued: isOffline,
        offline: isOffline,
        permissionDenied: isPerm,
        conflict: isConflict,
        error: errMsg,
        code: isOffline
          ? 'OFFLINE'
          : isPerm
            ? 'PERMISSION_DENIED'
            : isConflict
              ? 'PROJECT_CONFLICT'
              : 'PARTIAL_FAILURE',
      };
    },
    []
  );

  const handleSyncProjectDelete = useCallback(
    async (projectId: string): Promise<ProjectSyncActionResult> => {
      const user = cloudUserRef.current;
      if (!user) {
        return { ok: true };
      }
      const upsertKey = `proj_upsert_${projectId}`;
      const delKey = `proj_del_${projectId}`;
      persistenceSyncManager.removeQueuedOperation(upsertKey);

      let lastErr: string | undefined;
      let isPerm = false;
      let isOwnerMismatch = false;
      const ok = await persistenceSyncManager.runConfirmedSave(
        delKey,
        async () => {
          const res = await deleteUserProject(user.uid, projectId);
          if (res.partialFailure) {
            isPerm = Boolean(res.permissionDenied);
            isOwnerMismatch = Boolean(res.ownerMismatch);
            const joined = res.errors.join(' | ');
            lastErr = `Eliminación parcial en Firestore (${res.projectId}): ${joined}`;
            throw new Error(lastErr);
          }
        },
        {
          key: delKey,
          label: `Eliminar proyecto en Firestore (${projectId})`,
          payload: {
            kind: 'project_delete',
            projectId,
          },
        }
      );

      if (ok) {
        persistenceSyncManager.removeQueuedOperation(delKey);
        setProjectRecords((prev) => prev.filter((p) => p.projectId !== projectId));
        if (activeProjectId === projectId) {
          setActiveProjectId('');
          setActiveProjectPath('');
          saveUserWorkspacePrefs(user.uid, {
            lastActiveProjectId: '',
            lastActiveProjectPath: '',
          }).catch(() => {});
        }
        return { ok: true };
      }

      const snap = persistenceSyncManager.getSnapshot();
      const errMsg = lastErr || snap.lastError || 'No se pudo eliminar el proyecto en Firebase.';
      const isOffline = snap.status === 'offline';
      const perm = isPerm || /permission-denied|insufficient permissions/i.test(errMsg);
      return {
        ok: false,
        queued: isOffline,
        offline: isOffline,
        permissionDenied: perm,
        error: errMsg,
        code: isOwnerMismatch
          ? 'PROJECT_OWNER_MISMATCH'
          : isOffline
            ? 'OFFLINE'
            : perm
              ? 'PERMISSION_DENIED'
              : 'PARTIAL_FAILURE',
      };
    },
    [activeProjectId]
  );

  const handleSyncProjectVersion = useCallback(
    async (
      version: ProjectVersionSnapshot,
      nextVersionCount: number,
      lastAgentAction?: string
    ): Promise<ProjectSyncActionResult> => {
      const user = cloudUserRef.current;
      if (!user) return { ok: true };
      const ok = await persistenceSyncManager.runConfirmedSave(
        `proj_ver_${version.projectId}_${version.versionId}`,
        async () => {
          await recordUserProjectVersion(user.uid, version);
          await updateUserProjectVersionStats(
            user.uid,
            version.projectId,
            nextVersionCount,
            lastAgentAction
          );
        },
        {
          key: `proj_ver_${version.projectId}_${version.versionId}`,
          label: `Sincronizar versión ${version.label}`,
          payload: {
            kind: 'project_version_upsert',
            projectId: version.projectId,
            version,
            nextVersionCount,
            lastAgentAction,
          },
        }
      );
      if (ok) return { ok: true };
      const snap = persistenceSyncManager.getSnapshot();
      return {
        ok: false,
        offline: snap.status === 'offline',
        error: snap.lastError || 'No se pudo sincronizar la versión en Firebase.',
      };
    },
    []
  );

  const handleSyncProjectResearchDelete = useCallback(
    async (projectId: string, researchId: string): Promise<ProjectSyncActionResult> => {
      const user = cloudUserRef.current;
      if (!user) return { ok: true };
      const ok = await persistenceSyncManager.runConfirmedSave(
        `proj_res_del_${projectId}_${researchId}`,
        async () => {
          await deleteUserProjectResearch(user.uid, projectId, researchId);
        }
      );
      if (ok) return { ok: true };
      const snap = persistenceSyncManager.getSnapshot();
      return {
        ok: false,
        offline: snap.status === 'offline',
        error: snap.lastError || 'No se pudo eliminar la investigación en Firebase.',
      };
    },
    []
  );

  const refreshBackups = useCallback(async () => {
    const res = await apiFetch('/api/backups');
    if (res.ok) {
      const data = await readJsonResponse<{ backups?: BackupEntry[] }>(
        res,
        'Error cargando backups.'
      );
      setBackups(data.backups || []);
    }
  }, []);

  const loadConversationMessages = useCallback(
    async (id: string, userOverride?: User | null) => {
      setChatContextNotice(null);
      setChatContextOverflow(null);
      pendingOverflowRetryRef.current = null;
      const activeUser = userOverride !== undefined ? userOverride : cloudUser;
      if (activeUser) {
        const msgs = await listConversationMessages(activeUser.uid, id);
        setActiveConversationId(id);
        setMessages(msgs);
        return;
      }
      const localMap = loadLocalMessagesMap();
      const localMsgs = localMap[id];
      if (Array.isArray(localMsgs)) {
        setActiveConversationId(String(id));
        setMessages(localMsgs);
        return;
      }
      const res = await apiFetch(`/api/conversations/${id}/messages`);
      if (!res.ok) {
        setActiveConversationId(String(id));
        setMessages([]);
        return;
      }
      const data = await readJsonResponse<{ messages?: ChatMessage[] }>(
        res,
        'Error cargando mensajes.'
      );
      const normalized = (data.messages || []).map((m: ChatMessage) => ({
        ...m,
        id: String(m.id),
        conversation_id: String(m.conversation_id),
      }));
      saveLocalMessagesForConversation(String(id), normalized);
      setActiveConversationId(String(id));
      setMessages(normalized);
    },
    [cloudUser]
  );

  const refreshConversations = useCallback(
    async (selectId?: string, userOverride?: User | null) => {
      const activeUser = userOverride !== undefined ? userOverride : cloudUser;
      if (activeUser) {
        let list = await listUserConversations(activeUser.uid);
        if (list.length === 0) {
          const created = await createUserConversation(
            activeUser.uid,
            'Nueva conversación'
          );
          list = [created];
        }
        setConversations(list);
        const targetId =
          selectId && list.some((c) => c.id === selectId)
            ? selectId
            : activeConversationId &&
                list.some((c) => c.id === activeConversationId)
              ? activeConversationId
              : list[0].id;
        await loadConversationMessages(targetId, activeUser);
        return;
      }

      let list = loadLocalConversations();
      if (list.length === 0) {
        try {
          const res = await apiFetch('/api/conversations');
          if (res.ok) {
            const data = await readJsonResponse<{ conversations?: Conversation[] }>(
              res,
              'Error cargando conversaciones.'
            );
            list = (data.conversations || []).map((c: Conversation) => ({
              ...c,
              id: String(c.id),
            }));
          }
        } catch {
          // ignore network errors
        }
      }
      if (list.length === 0) {
        const now = new Date().toISOString();
        list = [
          {
            id: `local_${Date.now()}`,
            title: 'Nueva conversación',
            created_at: now,
            updated_at: now,
            message_count: 0,
          },
        ];
      }
      saveLocalConversations(list);
      setConversations(list);
      const targetId =
        selectId && list.some((c) => c.id === selectId)
          ? selectId
          : activeConversationId &&
              list.some((c) => c.id === activeConversationId)
            ? activeConversationId
            : list[0].id;
      await loadConversationMessages(targetId, null);
    },
    [activeConversationId, cloudUser, loadConversationMessages]
  );
  return {
    refreshResilience, handleProbeProviderAvailability, refreshWorkspace,
    handleSyncProjectUpsert, handleSyncProjectDelete, handleSyncProjectVersion,
    handleSyncProjectResearchDelete, refreshBackups, loadConversationMessages,
    refreshConversations,
  };
}
