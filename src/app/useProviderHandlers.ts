import { useCallback } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import {
  deleteUserProvider,
  saveUserProjectResearch,
  saveUserProvider,
  saveUserWorkspacePrefs,
  updateUserConversation,
} from '../services/firestoreStore';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import type {
  ChatMessage,
  Conversation,
  ProjectResearchItem,
  ProviderType,
  PublicProvider,
  ResearchUserMode,
  ResilienceBudgetConfig,
  ResilienceOverviewSnapshot,
  StudioSettings,
} from '../types';
import { saveLocalConversations } from '../utils/conversationStorage';
import { apiFetch, readJsonResponse } from '../utils/http';
import {
  deleteLocalProvider,
  maskClientApiKey,
  rotateLocalProviderKey,
  sanitizeBackupKeys,
  sanitizeClientApiKey,
  saveLocalOnlyCloudKeysPref,
  saveLocalProviders,
  upsertLocalProvider,
  type SavedProviderRecord,
} from '../utils/providerStorage';
import type { useModalHelpers } from './useModalHelpers';
import type { useRefreshCoreHandlers } from './useRefreshCoreHandlers';

export interface ProviderHandlersDeps {
  setStatusMessage: Dispatch<SetStateAction<string>>;
  cloudUser: User | null;
  providers: PublicProvider[];
  setProviders: Dispatch<SetStateAction<PublicProvider[]>>;
  setAvailableProviders: Dispatch<SetStateAction<string[]>>;
  setResilienceOverview: Dispatch<SetStateAction<ResilienceOverviewSnapshot | null>>;
  setLocalOnlyCloudKeys: Dispatch<SetStateAction<boolean>>;
  localOnlyCloudKeysRef: RefObject<boolean>;
  studioSettings: StudioSettings;
  setStudioSettings: Dispatch<SetStateAction<StudioSettings>>;
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  messages: ChatMessage[];
  setChatResearchMode: Dispatch<SetStateAction<ResearchUserMode>>;
  activeProjectId: string;
  cloudUserRef: RefObject<User | null>;
  activeOwnerUidRef: RefObject<string>;
  savedProvidersRef: RefObject<SavedProviderRecord[]>;
  showAlert: ReturnType<typeof useModalHelpers>['showAlert'];
  refreshStatus: ReturnType<typeof useRefreshCoreHandlers>['refreshStatus'];
  refreshCatalog: ReturnType<typeof useRefreshCoreHandlers>['refreshCatalog'];
  pushProvidersToServer: ReturnType<typeof useRefreshCoreHandlers>['pushProvidersToServer'];
  refreshProviders: () => Promise<string[]>;
}

export function useProviderHandlers(deps: ProviderHandlersDeps) {
  const {
    setStatusMessage, cloudUser, providers,
    setProviders, setAvailableProviders, setResilienceOverview,
    setLocalOnlyCloudKeys, localOnlyCloudKeysRef, studioSettings,
    setStudioSettings, setConversations, messages,
    setChatResearchMode, activeProjectId, cloudUserRef,
    activeOwnerUidRef, savedProvidersRef, showAlert,
    refreshStatus, refreshCatalog, pushProvidersToServer,
    refreshProviders,
  } = deps;
  const handlePersistProvider = useCallback(
    async (input: {
      name: string;
      oldName?: string;
      type: ProviderType;
      url: string;
      model: string;
      key?: string;
      keepExistingKey?: boolean;
      clearKey?: boolean;
      enabled: boolean;
      priority: number;
    }) => {
      const { list, saved } = upsertLocalProvider(
        savedProvidersRef.current,
        input,
        activeOwnerUidRef.current
      );
      savedProvidersRef.current = list;
      if (cloudUser) {
        const cleanInput = sanitizeClientApiKey(input.key || '');
        const keepKey = Boolean(
          input.keepExistingKey || (!cleanInput && !input.clearKey && saved.hasKey)
        );
        const cloudPayload = localOnlyCloudKeysRef.current
          ? {
              name: saved.name,
              oldName: input.oldName,
              type: saved.type,
              url: saved.url,
              model: saved.model,
              key: '',
              sealedKey: undefined,
              clearKey: true,
              backupKeys: [],
              enabled: saved.enabled,
              priority: saved.priority,
            }
          : {
              name: saved.name,
              oldName: input.oldName,
              type: saved.type,
              url: saved.url,
              model: saved.model,
              key: saved.key,
              ...(saved.sealedKey ? { sealedKey: saved.sealedKey } : {}),
              keepExistingKey: keepKey,
              ...(input.clearKey ? { clearKey: true } : {}),
              backupKeys: saved.backupKeys,
              enabled: saved.enabled,
              priority: saved.priority,
            };
        const saveRes = await saveUserProvider(cloudUser.uid, cloudPayload);
        if (saveRes.sealedKey && !localOnlyCloudKeysRef.current) {
          savedProvidersRef.current = savedProvidersRef.current.map((p) =>
            p.name === saved.name
              ? {
                  ...p,
                  sealedKey: saveRes.sealedKey,
                  hasKey: true,
                  decryptionError: undefined,
                  configurationIssue: undefined,
                }
              : p
          );
        }
      }
    },
    [cloudUser]
  );

  const handleToggleLocalOnlyCloudKeys = useCallback(
    async (localOnly: boolean) => {
      setLocalOnlyCloudKeys(localOnly);
      localOnlyCloudKeysRef.current = localOnly;
      saveLocalOnlyCloudKeysPref(localOnly);
      if (cloudUser) {
        for (const item of savedProvidersRef.current) {
          try {
            await saveUserProvider(
              cloudUser.uid,
              localOnly
                ? { ...item, key: '', sealedKey: undefined, clearKey: true, backupKeys: [] }
                : { ...item, keepExistingKey: Boolean(!item.key && item.hasKey) }
            );
          } catch {
            // ignore individual sync errors
          }
        }
        setStatusMessage(
          localOnly
            ? 'Privacidad activa: API keys solo en este navegador (metadatos en Firestore)'
            : 'Claves respaldadas en tu colección privada de Firestore'
        );
      }
    },
    [cloudUser]
  );

  const handleDeletePersistedProvider = useCallback(
    async (name: string) => {
      savedProvidersRef.current = deleteLocalProvider(
        savedProvidersRef.current,
        name,
        activeOwnerUidRef.current
      );
      if (cloudUser) {
        await deleteUserProvider(cloudUser.uid, name);
      }
    },
    [cloudUser]
  );

  const handleRotateProviderKey = useCallback(
    async (input: {
      name: string;
      newKey?: string;
      backupIndex?: number;
      label?: string;
      archiveOldKey?: boolean;
      markOldExhausted?: boolean;
      reactivateBackupIndex?: number;
      deleteBackupIndex?: number;
      fallbackMeta?: {
        type: ProviderType;
        url: string;
        model: string;
        enabled: boolean;
        priority: number;
      };
    }) => {
      // Ensure server has the provider record before rotating if server restarted
      if (savedProvidersRef.current.length > 0) {
        await pushProvidersToServer(savedProvidersRef.current);
      }
      const res = await apiFetch('/api/providers/rotate-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      await readJsonResponse(res, 'No se pudo cambiar la clave del proveedor.');

      const existingProvider = providers.find((p) => p.name === input.name);
      const meta =
        input.fallbackMeta ||
        (existingProvider
          ? {
              type: existingProvider.type,
              url: existingProvider.url,
              model: existingProvider.model,
              enabled: existingProvider.enabled,
              priority: existingProvider.priority,
            }
          : undefined);

      const { list, updated } = rotateLocalProviderKey(
        savedProvidersRef.current,
        input.name,
        input,
        meta,
        activeOwnerUidRef.current
      );
      savedProvidersRef.current = list;
      if (cloudUser && updated) {
        await saveUserProvider(
          cloudUser.uid,
          localOnlyCloudKeysRef.current
            ? { ...updated, key: '', sealedKey: undefined, backupKeys: [] }
            : updated
        );
      }
      await refreshProviders();
    },
    [cloudUser, providers, pushProvidersToServer, refreshProviders]
  );

  const persistRecordLocalAndCloud = useCallback(
    async (updatedRecord: SavedProviderRecord, nextList: SavedProviderRecord[]) => {
      savedProvidersRef.current = nextList;
      saveLocalProviders(nextList, activeOwnerUidRef.current);
      if (cloudUser) {
        await saveUserProvider(
          cloudUser.uid,
          localOnlyCloudKeysRef.current
            ? { ...updatedRecord, key: '', sealedKey: undefined, backupKeys: [] }
            : updatedRecord
        );
      }
    },
    [cloudUser]
  );

  const handleAddPoolKeys = useCallback(
    async (
      providerName: string,
      keys: Array<{
        label?: string;
        key: string;
        enabled?: boolean;
        priority?: number;
        weight?: number;
      }>
    ): Promise<{ addedCount: number; skippedCount: number }> => {
      if (savedProvidersRef.current.length > 0) {
        await pushProvidersToServer(savedProvidersRef.current);
      }
      const res = await apiFetch(
        `/api/providers/${encodeURIComponent(providerName)}/keys`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keys }),
        }
      );
      const data = await readJsonResponse<{
        addedCount?: number;
        skippedCount?: number;
        provider?: PublicProvider;
        providers?: PublicProvider[];
        available?: string[];
        resilience?: ResilienceOverviewSnapshot;
      }>(res, 'No se pudieron agregar las claves.');

      if (data.providers) setProviders(data.providers);
      if (data.available) setAvailableProviders(data.available);
      if (data.resilience) setResilienceOverview(data.resilience);

      const serverBackups = data.provider?.backupKeys || [];
      let localAddedCount = 0;

      const existingLocal = savedProvidersRef.current.find(
        (p) => p.name === providerName
      );
      if (existingLocal) {
        let primary = existingLocal.key;
        const preserveSealedPrimary =
          !primary && Boolean(existingLocal.sealedKey || existingLocal.hasKey);
        const backups = [...(existingLocal.backupKeys || [])];
        for (const k of keys) {
          const clean = sanitizeClientApiKey(k.key);
          if (!clean) continue;
          if (!primary && !preserveSealedPrimary) {
            primary = clean;
            localAddedCount += 1;
            continue;
          }
          if (clean === primary || backups.some((b) => sanitizeClientApiKey(b.key) === clean)) {
            continue;
          }
          const nextIdx = backups.length;
          const serverMeta = serverBackups[nextIdx];
          backups.push({
            ...(serverMeta?.id ? { id: serverMeta.id } : {}),
            label: k.label?.trim() || serverMeta?.label || `Key ${nextIdx + 2}`,
            key: clean,
            exhausted: false,
            enabled: k.enabled !== false,
            priority: k.priority ?? serverMeta?.priority,
            weight: k.weight ?? serverMeta?.weight,
          });
          localAddedCount += 1;
        }
        const updatedRecord: SavedProviderRecord = {
          ...existingLocal,
          key: primary,
          hasKey: Boolean(primary || existingLocal.sealedKey || existingLocal.hasKey || backups.length > 0),
          ...(primary ? { sealedKey: undefined } : {}),
          backupKeys: sanitizeBackupKeys(backups, primary),
        };
        const nextList = savedProvidersRef.current.map((p) =>
          p.name === providerName ? updatedRecord : p
        );
        await persistRecordLocalAndCloud(updatedRecord, nextList);
      }

      const addedCount =
        typeof data.addedCount === 'number' ? data.addedCount : localAddedCount;
      const skippedCount =
        typeof data.skippedCount === 'number'
          ? data.skippedCount
          : Math.max(0, keys.length - addedCount);
      return { addedCount, skippedCount };
    },
    [persistRecordLocalAndCloud, pushProvidersToServer]
  );

  const handleUpdatePoolKey = useCallback(
    async (
      providerName: string,
      keyId: string,
      patch: {
        label?: string;
        key?: string;
        enabled?: boolean;
        exhausted?: boolean;
        priority?: number;
        weight?: number;
        reactivate?: boolean;
      },
      metaHint?: { keyPreview?: string; slot?: 'primary' | 'backup'; backupIndex?: number }
    ) => {
      if (savedProvidersRef.current.length > 0) {
        await pushProvidersToServer(savedProvidersRef.current);
      }
      const res = await apiFetch(
        `/api/providers/${encodeURIComponent(providerName)}/keys/${encodeURIComponent(keyId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }
      );
      const data = await readJsonResponse<{
        providers?: PublicProvider[];
        available?: string[];
        resilience?: ResilienceOverviewSnapshot;
      }>(res, 'No se pudo actualizar la clave.');

      const existingLocal = savedProvidersRef.current.find(
        (p) => p.name === providerName
      );
      if (existingLocal) {
        let nextPrimary = existingLocal.key;
        const backups = [...(existingLocal.backupKeys || [])];
        const isPrimary =
          metaHint?.slot === 'primary' ||
          (metaHint?.keyPreview &&
            maskClientApiKey(existingLocal.key) === metaHint.keyPreview);
        if (isPrimary) {
          if (patch.key) {
            nextPrimary = sanitizeClientApiKey(patch.key);
          }
        } else {
          const idx = backups.findIndex(
            (b, i) =>
              b.id === keyId ||
              (metaHint?.keyPreview &&
                maskClientApiKey(b.key) === metaHint.keyPreview) ||
              (typeof metaHint?.backupIndex === 'number' &&
                metaHint.backupIndex === i)
          );
          if (idx >= 0) {
            const cur = backups[idx];
            backups[idx] = {
              ...cur,
              label: patch.label ?? cur.label,
              key: patch.key ? sanitizeClientApiKey(patch.key) : cur.key,
              enabled: patch.enabled ?? cur.enabled,
              exhausted:
                patch.reactivate || patch.exhausted === false
                  ? false
                  : patch.exhausted ?? cur.exhausted,
              priority: patch.priority ?? cur.priority,
              weight: patch.weight ?? cur.weight,
            };
          }
        }
        const updatedRecord: SavedProviderRecord = {
          ...existingLocal,
          key: nextPrimary,
          ...(isPrimary && patch.key ? { sealedKey: undefined } : {}),
          backupKeys: sanitizeBackupKeys(backups, nextPrimary),
        };
        const nextList = savedProvidersRef.current.map((p) =>
          p.name === providerName ? updatedRecord : p
        );
        await persistRecordLocalAndCloud(updatedRecord, nextList);
      }

      if (data.providers) setProviders(data.providers);
      if (data.available) setAvailableProviders(data.available);
      if (data.resilience) setResilienceOverview(data.resilience);
    },
    [persistRecordLocalAndCloud, pushProvidersToServer]
  );

  const handleDeletePoolKey = useCallback(
    async (
      providerName: string,
      keyId: string,
      metaHint?: { keyPreview?: string; slot?: 'primary' | 'backup'; backupIndex?: number }
    ) => {
      if (savedProvidersRef.current.length > 0) {
        await pushProvidersToServer(savedProvidersRef.current);
      }
      const res = await apiFetch(
        `/api/providers/${encodeURIComponent(providerName)}/keys/${encodeURIComponent(keyId)}`,
        { method: 'DELETE' }
      );
      const data = await readJsonResponse<{
        providers?: PublicProvider[];
        available?: string[];
        resilience?: ResilienceOverviewSnapshot;
      }>(res, 'No se pudo eliminar la clave.');

      const existingLocal = savedProvidersRef.current.find(
        (p) => p.name === providerName
      );
      if (existingLocal) {
        let nextPrimary = existingLocal.key;
        const backups = [...(existingLocal.backupKeys || [])];
        const isPrimary =
          metaHint?.slot === 'primary' ||
          (metaHint?.keyPreview &&
            maskClientApiKey(existingLocal.key) === metaHint.keyPreview);
        if (isPrimary) {
          const promoted = backups.shift();
          nextPrimary = promoted ? sanitizeClientApiKey(promoted.key) : '';
        } else {
          const idx = backups.findIndex(
            (b, i) =>
              b.id === keyId ||
              (metaHint?.keyPreview &&
                maskClientApiKey(b.key) === metaHint.keyPreview) ||
              (typeof metaHint?.backupIndex === 'number' &&
                metaHint.backupIndex === i)
          );
          if (idx >= 0) backups.splice(idx, 1);
        }
        const updatedRecord: SavedProviderRecord = {
          ...existingLocal,
          key: nextPrimary,
          ...(isPrimary ? { sealedKey: undefined } : {}),
          backupKeys: sanitizeBackupKeys(backups, nextPrimary),
        };
        const nextList = savedProvidersRef.current.map((p) =>
          p.name === providerName ? updatedRecord : p
        );
        await persistRecordLocalAndCloud(updatedRecord, nextList);
      }

      if (data.providers) setProviders(data.providers);
      if (data.available) setAvailableProviders(data.available);
      if (data.resilience) setResilienceOverview(data.resilience);
    },
    [persistRecordLocalAndCloud, pushProvidersToServer]
  );

  const handleTestPoolKey = useCallback(
    async (providerName: string, keyId: string) => {
      if (savedProvidersRef.current.length > 0) {
        await pushProvidersToServer(savedProvidersRef.current);
      }
      const res = await apiFetch(
        `/api/providers/${encodeURIComponent(providerName)}/keys/${encodeURIComponent(keyId)}/test`,
        { method: 'POST' }
      );
      const data = await readJsonResponse<{
        ok: boolean;
        message: string;
        providers?: PublicProvider[];
        available?: string[];
        resilience?: ResilienceOverviewSnapshot;
      }>(res, 'Error probando API Key.');
      if (data.providers) setProviders(data.providers);
      if (data.available) setAvailableProviders(data.available);
      if (data.resilience) setResilienceOverview(data.resilience);
      return { ok: data.ok, message: data.message };
    },
    [pushProvidersToServer]
  );

  const handleUpdateResilienceBudget = useCallback(
    async (patch: Partial<ResilienceBudgetConfig>) => {
      const res = await apiFetch('/api/providers/resilience/budget', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await readJsonResponse<{
        resilience?: ResilienceOverviewSnapshot;
      }>(res, 'No se pudo actualizar la política de resiliencia.');
      if (data.resilience) setResilienceOverview(data.resilience);
    },
    []
  );

  const handleUpdateStudioSettings = useCallback(
    async (patch: Partial<StudioSettings>) => {
      try {
        const ok = await persistenceSyncManager.runConfirmedSave(
          'studio_settings',
          async () => {
            const res = await apiFetch('/api/settings', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            });
            const data = await readJsonResponse<{ settings: StudioSettings }>(
              res,
              'Error actualizando configuración.'
            );
            setStudioSettings(data.settings);
            if (cloudUserRef.current) {
              await saveUserWorkspacePrefs(cloudUserRef.current.uid, {
                settings: patch,
              });
            }
            if (patch.researchModeDefault) {
              setChatResearchMode(patch.researchModeDefault);
            }
            await refreshCatalog(data.settings.freeModeOnly);
            await refreshStatus();
            setStatusMessage(
              data.settings.freeModeOnly
                ? 'Modo 100% Gratuito activo'
                : 'Modo Mixto activo (Gratis + Pago)'
            );
          },
          {
            key: 'studio_settings',
            label: 'Ajustes del estudio',
            payload: { kind: 'settings', patch },
          }
        );
        if (!ok && navigator.onLine) {
          throw new Error(
            persistenceSyncManager.getSnapshot().lastError ||
              'Error actualizando configuración.'
          );
        }
      } catch (err: unknown) {
        await showAlert(
          'Configuración',
          err instanceof Error ? err.message : String(err)
        );
      }
    },
    [refreshCatalog, refreshStatus, showAlert]
  );

  const handleUpdateConversationInstructions = useCallback(
    (conversationId: string, instructions: string) => {
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === conversationId ? { ...c, customInstructions: instructions } : c
        );
        if (!cloudUser) {
          saveLocalConversations(next);
        }
        return next;
      });
      if (cloudUser) {
        const delayMs = Math.max(1000, studioSettings.autoSaveDelayMs || 1200);
        persistenceSyncManager.scheduleSave(
          `conv_instr_${conversationId}`,
          async () => {
            await updateUserConversation(cloudUser.uid, conversationId, {
              customInstructions: instructions,
            });
          },
          delayMs,
          {
            key: `conv_instr_${conversationId}`,
            label: 'Instrucciones de conversación',
            payload: {
              kind: 'conv_update',
              conversationId,
              patch: { customInstructions: instructions },
            },
          }
        );
      }
    },
    [cloudUser, studioSettings.autoSaveDelayMs]
  );

  const handleSaveResearchToProject = useCallback(
    async (msg: ChatMessage, targetProjectId?: string) => {
      const pid = targetProjectId || activeProjectId;
      if (!pid) {
        await showAlert(
          'MINATO Beta',
          'Selecciona o crea un proyecto primero para guardar esta investigación.'
        );
        return;
      }
      const queryText =
        [...messages]
          .reverse()
          .find((m) => m.role === 'user')?.content || 'Investigación guardada';
      await persistenceSyncManager.runConfirmedSave(
        `save_research_${msg.id}`,
        async () => {
          const res = await apiFetch(
            `/api/research/projects/${encodeURIComponent(pid)}/research`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                query: queryText.slice(0, 1500),
                plan: msg.researchPlan || '',
                enginesUsed: Array.from(
                  new Set((msg.citations || []).map((c) => c.engine).filter(Boolean))
                ),
                findingsMarkdown: msg.content,
                citations: msg.citations || [],
                contradictions: msg.contradictions || [],
                staleWarnings: msg.staleWarnings || [],
              }),
            }
          );
          const data = await readJsonResponse<{ item?: ProjectResearchItem }>(
            res,
            'No se pudo guardar la investigación en el proyecto.'
          );
          if (cloudUserRef.current && data.item) {
            await saveUserProjectResearch(cloudUserRef.current.uid, data.item);
          }
          setStatusMessage('Investigación guardada en el proyecto activo');
        }
      );
    },
    [activeProjectId, messages, showAlert]
  );
  return {
    handlePersistProvider, handleToggleLocalOnlyCloudKeys, handleDeletePersistedProvider,
    handleRotateProviderKey, handleAddPoolKeys, handleUpdatePoolKey,
    handleDeletePoolKey, handleTestPoolKey, handleUpdateResilienceBudget,
    handleUpdateStudioSettings, handleUpdateConversationInstructions, handleSaveResearchToProject,
  };
}
