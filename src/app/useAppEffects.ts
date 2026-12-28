import { useEffect } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import {
  deleteUserProject,
  fetchServerVaultStatus,
  listUserProvidersDetailed,
  recordUserProjectVersion,
  saveUserProjectResearch,
  saveUserWorkspacePrefs,
  updateUserConversation,
  updateUserProjectVersionStats,
  upsertUserProject,
  type ProviderListDiagnostics,
  type ServerVaultStatus,
} from '../services/firestoreStore';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import type {
  ProjectRecord,
  ProjectResearchItem,
  ProjectVersionSnapshot,
  PublicProvider,
  StudioSettings,
  SyncStatusSnapshot,
  TabId,
} from '../types';
import {
  apiFetch,
  notifyZkVaultRefresh,
  readJsonResponse,
  registerProviderRecoveryHandler,
} from '../utils/http';
import {
  loadLocalProviders,
  mergeProviderLists,
  type SavedProviderRecord,
} from '../utils/providerStorage';
import type { useRefreshCoreHandlers } from './useRefreshCoreHandlers';
import type { useSyncRefreshHandlers } from './useSyncRefreshHandlers';

export interface AppEffectsDeps {
  activeTab: TabId;
  setVisitedTabs: Dispatch<SetStateAction<Set<TabId>>>;
  setSyncSnapshot: Dispatch<SetStateAction<SyncStatusSnapshot>>;
  setProviders: Dispatch<SetStateAction<PublicProvider[]>>;
  setAvailableProviders: Dispatch<SetStateAction<string[]>>;
  setProviderDiagnostics: Dispatch<SetStateAction<ProviderListDiagnostics | null>>;
  setVaultStatus: Dispatch<SetStateAction<ServerVaultStatus | null>>;
  cloudUserRef: RefObject<User | null>;
  authInitPromiseRef: RefObject<Promise<void>>;
  savedProvidersRef: RefObject<SavedProviderRecord[]>;
  refreshAgents: ReturnType<typeof useRefreshCoreHandlers>['refreshAgents'];
  refreshGlobalSessions: ReturnType<typeof useRefreshCoreHandlers>['refreshGlobalSessions'];
  refreshTasks: ReturnType<typeof useRefreshCoreHandlers>['refreshTasks'];
  refreshMedia: ReturnType<typeof useRefreshCoreHandlers>['refreshMedia'];
  refreshDocuments: ReturnType<typeof useRefreshCoreHandlers>['refreshDocuments'];
  refreshRepos: ReturnType<typeof useRefreshCoreHandlers>['refreshRepos'];
  refreshCatalog: ReturnType<typeof useRefreshCoreHandlers>['refreshCatalog'];
  pushProvidersToServer: ReturnType<typeof useRefreshCoreHandlers>['pushProvidersToServer'];
  refreshWorkspace: ReturnType<typeof useSyncRefreshHandlers>['refreshWorkspace'];
  refreshBackups: ReturnType<typeof useSyncRefreshHandlers>['refreshBackups'];
}

export function useAppEffects(deps: AppEffectsDeps) {
  const {
    activeTab, setVisitedTabs, setSyncSnapshot,
    setProviders, setAvailableProviders, setProviderDiagnostics,
    setVaultStatus, cloudUserRef, authInitPromiseRef,
    savedProvidersRef, refreshAgents, refreshGlobalSessions,
    refreshTasks, refreshMedia, refreshDocuments,
    refreshRepos, refreshCatalog, pushProvidersToServer,
    refreshWorkspace, refreshBackups,
  } = deps;
  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  useEffect(() => {
    const unsubSync = persistenceSyncManager.subscribe(setSyncSnapshot);
    persistenceSyncManager.setQueueExecutor(async (op) => {
      const user = cloudUserRef.current;
      const kind = String(op.payload.kind || '');
      if (kind === 'settings') {
        const patch = (op.payload.patch || {}) as Partial<StudioSettings>;
        const res = await apiFetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        await readJsonResponse(res, 'No se pudieron sincronizar los ajustes.');
        if (user) {
          await saveUserWorkspacePrefs(user.uid, { settings: patch });
        }
      } else if (kind === 'conv_update' && user) {
        const convId = String(op.payload.conversationId || '');
        const patch = (op.payload.patch || {}) as Record<string, unknown>;
        if (convId) {
          await updateUserConversation(user.uid, convId, patch);
        }
      } else if (kind === 'project_upsert' && user && op.payload.project) {
        const target = op.payload.project as ProjectRecord;
        const hasPendingDelete = persistenceSyncManager
          .getQueuedOperations()
          .some((q) => q.payload.kind === 'project_delete' && q.payload.projectId === target.projectId);
        if (!hasPendingDelete) {
          await upsertUserProject(user.uid, target);
        }
      } else if (kind === 'project_delete' && user && op.payload.projectId) {
        const res = await deleteUserProject(user.uid, String(op.payload.projectId));
        if (res.partialFailure) {
          throw new Error(
            `Eliminación parcial en Firestore (${res.projectId}): ${res.errors.join(' | ')}`
          );
        }
      } else if (kind === 'project_research' && user && op.payload.item) {
        await saveUserProjectResearch(user.uid, op.payload.item as ProjectResearchItem);
      } else if (kind === 'project_version_upsert' && user && op.payload.version) {
        const version = op.payload.version as ProjectVersionSnapshot;
        const nextVersionCount = Number(op.payload.nextVersionCount || version.versionNumber || 1);
        const lastAgentAction = typeof op.payload.lastAgentAction === 'string'
          ? op.payload.lastAgentAction
          : undefined;
        await recordUserProjectVersion(user.uid, version);
        await updateUserProjectVersionStats(
          user.uid,
          version.projectId,
          nextVersionCount,
          lastAgentAction
        );
      }
    });
    return () => {
      unsubSync();
      persistenceSyncManager.setQueueExecutor(null);
    };
  }, []);

  useEffect(() => {
    refreshWorkspace();
    refreshAgents();
    refreshGlobalSessions();
    refreshCatalog();

    const secondaryTimer = window.setTimeout(() => {
      refreshBackups();
      refreshTasks();
      refreshMedia();
      refreshDocuments();
      refreshRepos();
    }, 320);

    return () => window.clearTimeout(secondaryTimer);
  }, []);

  useEffect(() => {
    registerProviderRecoveryHandler(async ({ reason }) => {
      await Promise.race([
        authInitPromiseRef.current,
        new Promise<void>((resolve) => window.setTimeout(resolve, 8000)),
      ]);
      const user = cloudUserRef.current;
      const ownerUid = user?.uid || 'local';
      if (
        user &&
        (reason === 'boot_changed' ||
          reason === 'session_401' ||
          savedProvidersRef.current.length === 0)
      ) {
        try {
          const { providers: cloudProviders, diagnostics } =
            await listUserProvidersDetailed(user.uid);
          setProviderDiagnostics(diagnostics);
          const localProviders = loadLocalProviders(user.uid);
          const { merged } = mergeProviderLists(
            cloudProviders.map((cp) => ({
              name: cp.name,
              type: cp.type,
              url: cp.url,
              model: cp.model,
              key: cp.key,
              sealedKey: cp.sealedKey,
              hasKey: cp.hasKey,
              backupKeys: cp.backupKeys || [],
              enabled: cp.enabled,
              priority: cp.priority,
              decryptionError: cp.decryptionError,
              configurationIssue: cp.configurationIssue,
              needsMigrationToV2: cp.needsMigrationToV2,
              needsLegacyUpgrade: cp.needsLegacyUpgrade,
              legacyPendingRecovery: cp.legacyPendingRecovery,
              recoveredVia: cp.recoveredVia,
              legacyFormat: cp.legacyFormat,
              recoveryStatus: cp.recoveryStatus,
            })),
            localProviders,
            user.uid
          );
          savedProvidersRef.current = merged;
        } catch {
          // Offline/transient Firestore fallback: retain verified owner-scoped cache
          if (savedProvidersRef.current.length === 0) {
            savedProvidersRef.current = loadLocalProviders(user.uid);
          }
        }
      }

      if (savedProvidersRef.current.length > 0) {
        const synced = await pushProvidersToServer(savedProvidersRef.current, {
          ownerUid,
          force: reason === 'boot_changed' || reason === 'session_401',
        });
        if (synced && (reason === 'boot_changed' || reason === 'session_401')) {
          if (synced.providers) setProviders(synced.providers);
          if (synced.available) setAvailableProviders(synced.available);
        }
      }
      if (reason === 'boot_changed' || reason === 'session_401') {
        const latestVault = await fetchServerVaultStatus().catch(() => null);
        if (latestVault) setVaultStatus(latestVault);
        notifyZkVaultRefresh(reason);
      }
    });

    let lastProbeAt = 0;
    const probeBackendBoot = () => {
      const now = Date.now();
      if (now - lastProbeAt < 5000) return;
      lastProbeAt = now;
      apiFetch('/api/health').catch(() => {});
    };
    window.addEventListener('focus', probeBackendBoot);
    window.addEventListener('online', probeBackendBoot);

    return () => {
      registerProviderRecoveryHandler(null);
      window.removeEventListener('focus', probeBackendBoot);
      window.removeEventListener('online', probeBackendBoot);
    };
  }, [pushProvidersToServer]);
}
