import { useCallback } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type {
  AgentProfile,
  GlobalSession,
  MediaAsset,
  ModelCatalogEntry,
  PublicProvider,
  RepoSource,
  StoredDocumentItem,
  StudioSettings,
  SystemStatus,
  TaskRecord,
} from '../types';
import {
  apiFetch,
  getCurrentBootId,
  markBootSynced,
  readJsonResponse,
} from '../utils/http';
import {
  computeProvidersDigest,
  findEndpointUrlIssue,
  type SavedProviderRecord,
} from '../utils/providerStorage';

export interface RefreshCoreHandlersDeps {
  setSystemStatus: Dispatch<SetStateAction<SystemStatus | null>>;
  setStudioSettings: Dispatch<SetStateAction<StudioSettings>>;
  setAgents: Dispatch<SetStateAction<AgentProfile[]>>;
  setGlobalSessions: Dispatch<SetStateAction<GlobalSession[]>>;
  setTasks: Dispatch<SetStateAction<TaskRecord[]>>;
  setTasksMeta?: Dispatch<SetStateAction<import('../types').TasksMeta | null>>;
  setMediaAssets: Dispatch<SetStateAction<MediaAsset[]>>;
  setDocuments: Dispatch<SetStateAction<StoredDocumentItem[]>>;
  setRepos: Dispatch<SetStateAction<RepoSource[]>>;
  setModelCatalog: Dispatch<SetStateAction<ModelCatalogEntry[]>>;
  activeOwnerUidRef: RefObject<string>;
  providersSyncedRef: RefObject<boolean>;
  lastSyncedSignatureRef: RefObject<string>;
  syncPromiseRef: RefObject<Promise<{ providers?: PublicProvider[]; available?: string[] } | null> | null>;
  syncInFlightSigRef: RefObject<string>;
}

export function useRefreshCoreHandlers(deps: RefreshCoreHandlersDeps) {
  const {
    setSystemStatus, setStudioSettings, setAgents,
    setGlobalSessions, setTasks, setTasksMeta, setMediaAssets,
    setDocuments, setRepos, setModelCatalog,
    activeOwnerUidRef, providersSyncedRef, lastSyncedSignatureRef,
    syncPromiseRef, syncInFlightSigRef,
  } = deps;
  const refreshStatus = useCallback(async () => {
    const res = await apiFetch('/api/status');
    if (res.ok) {
      const data = await readJsonResponse<SystemStatus>(
        res,
        'Error cargando estado.'
      );
      setSystemStatus(data);
      if (data.settings) {
        setStudioSettings(data.settings);
      }
    }
  }, []);

  const refreshAgents = useCallback(async () => {
    const res = await apiFetch('/api/agents');
    if (res.ok) {
      const data = await readJsonResponse<{ agents?: AgentProfile[] }>(
        res,
        'Error cargando agentes.'
      );
      setAgents(data.agents || []);
    }
  }, []);

  const refreshGlobalSessions = useCallback(async () => {
    const res = await apiFetch('/api/global-sessions');
    if (res.ok) {
      const data = await readJsonResponse<{ sessions?: GlobalSession[] }>(
        res,
        'Error cargando sesiones globales.'
      );
      setGlobalSessions(data.sessions || []);
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    const res = await apiFetch('/api/tasks');
    if (res.ok) {
      const data = await readJsonResponse<{
        tasks?: TaskRecord[];
        total?: number;
        max?: number;
        evictedTotal?: number;
        lastEvictedTitle?: string;
      }>(res, 'Error cargando tareas.');
      setTasks(data.tasks || []);
      setTasksMeta?.({
        total: data.total ?? (data.tasks || []).length,
        max: data.max ?? 200,
        evictedTotal: data.evictedTotal ?? 0,
        lastEvictedTitle: data.lastEvictedTitle || '',
      });
    }
  }, []);

  const refreshMedia = useCallback(async () => {
    const res = await apiFetch('/api/media');
    if (res.ok) {
      const data = await readJsonResponse<{ assets?: MediaAsset[] }>(
        res,
        'Error cargando multimedia.'
      );
      setMediaAssets(data.assets || []);
    }
  }, []);

  const refreshDocuments = useCallback(async () => {
    const res = await apiFetch('/api/documents');
    if (res.ok) {
      const data = await readJsonResponse<{ documents?: StoredDocumentItem[] }>(
        res,
        'Error cargando documentos.'
      );
      setDocuments(data.documents || []);
    }
  }, []);

  const refreshRepos = useCallback(async () => {
    const res = await apiFetch('/api/repos');
    if (res.ok) {
      const data = await readJsonResponse<{ repos?: RepoSource[] }>(
        res,
        'Error cargando repositorios.'
      );
      setRepos(data.repos || []);
    }
  }, []);

  const refreshCatalog = useCallback(async (freeOnlyOverride?: boolean) => {
    const query =
      typeof freeOnlyOverride === 'boolean'
        ? `?freeOnly=${freeOnlyOverride ? 'true' : 'false'}`
        : '';
    const res = await apiFetch(`/api/providers/catalog${query}`);
    if (res.ok) {
      const data = await readJsonResponse<{ models?: ModelCatalogEntry[] }>(
        res,
        'Error cargando catálogo de modelos.'
      );
      setModelCatalog(data.models || []);
    }
  }, []);

  const pushProvidersToServer = useCallback(
    async (
      records: SavedProviderRecord[],
      options?: { clearSession?: boolean; force?: boolean; ownerUid?: string }
    ) => {
      const ownerUid = options?.ownerUid || activeOwnerUidRef.current || 'local';
      const bootId = getCurrentBootId() || 'pending';
      const digest = computeProvidersDigest(records);
      const signature = `${bootId}::${ownerUid}::${digest}`;

      if (records.length === 0 && !options?.clearSession) {
        providersSyncedRef.current = true;
        if (bootId !== 'pending') {
          lastSyncedSignatureRef.current = signature;
          markBootSynced(bootId);
        }
        return null;
      }

      if (
        !options?.force &&
        !options?.clearSession &&
        bootId !== 'pending' &&
        lastSyncedSignatureRef.current === signature
      ) {
        markBootSynced(bootId);
        providersSyncedRef.current = true;
        return null;
      }

      if (syncPromiseRef.current && syncInFlightSigRef.current === signature) {
        return syncPromiseRef.current;
      }

      const validRecords = records.filter((p) => !findEndpointUrlIssue(p.url));

      const run = (async () => {
        const syncRes = await apiFetch('/api/providers/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerUid,
            clearSession: Boolean(options?.clearSession),
            providers: validRecords,
          }),
        });
        if (!syncRes.ok) return null;
        const data = await readJsonResponse<{
          providers?: PublicProvider[];
          available?: string[];
          bootId?: string;
        }>(syncRes, 'Error sincronizando proveedores.');
        const resolvedBoot = data.bootId || getCurrentBootId() || bootId;
        if (resolvedBoot && resolvedBoot !== 'pending') {
          lastSyncedSignatureRef.current = `${resolvedBoot}::${ownerUid}::${digest}`;
          markBootSynced(resolvedBoot);
        }
        providersSyncedRef.current = true;
        return data;
      })().finally(() => {
        if (syncInFlightSigRef.current === signature) {
          syncPromiseRef.current = null;
          syncInFlightSigRef.current = '';
        }
      });

      syncInFlightSigRef.current = signature;
      syncPromiseRef.current = run;
      return run;
    },
    []
  );
  return {
    refreshStatus, refreshAgents, refreshGlobalSessions,
    refreshTasks, refreshMedia, refreshDocuments,
    refreshRepos, refreshCatalog, pushProvidersToServer,
  };
}
