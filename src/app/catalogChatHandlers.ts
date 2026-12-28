import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import { saveSelectedProviderPref } from '../services/firestoreStore';
import type {
  ChatMessage,
  ContextOverflowAlert,
  MemoryScope,
  ProviderPreset,
  ResearchCitation,
  StudioSettings,
  TabId,
  UploadedAttachment,
} from '../types';
import { saveSelectedProviderLocal } from '../utils/conversationStorage';
import { apiFetch, readJsonResponse } from '../utils/http';
import type { SavedProviderRecord } from '../utils/providerStorage';
import type { PendingAttempt, PendingOverflowRetry } from './appTypes';
import type { useModalHelpers } from './useModalHelpers';
import type { useProviderHandlers } from './useProviderHandlers';
import type { useChatAttempt } from './useChatAttempt';

export interface CatalogChatHandlersDeps {
  setActiveTab: Dispatch<SetStateAction<TabId>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  cloudUser: User | null;
  presets: Record<string, ProviderPreset>;
  setSelectedProvider: Dispatch<SetStateAction<string>>;
  setStudioSettings: Dispatch<SetStateAction<StudioSettings>>;
  setMemoryModalOpen: Dispatch<SetStateAction<boolean>>;
  setMemoryInitialScope: Dispatch<SetStateAction<MemoryScope | 'all'>>;
  setMemoryInitialScopeId: Dispatch<SetStateAction<string>>;
  messages: ChatMessage[];
  setChatDraft: Dispatch<SetStateAction<string>>;
  setChatModelOverride: Dispatch<SetStateAction<string>>;
  setChatContextOverflow: Dispatch<SetStateAction<ContextOverflowAlert | null>>;
  savedProvidersRef: RefObject<SavedProviderRecord[]>;
  chatAbortRef: RefObject<AbortController | null>;
  activeStreamTextRef: RefObject<string>;
  pendingOverflowRetryRef: RefObject<PendingOverflowRetry | null>;
  pendingAttemptRef: RefObject<PendingAttempt | null>;
  showAlert: ReturnType<typeof useModalHelpers>['showAlert'];
  refreshProviders: () => Promise<string[]>;
  handlePersistProvider: ReturnType<typeof useProviderHandlers>['handlePersistProvider'];
  sendChatAttempt: ReturnType<typeof useChatAttempt>['sendChatAttempt'];
}

export function createCatalogChatHandlers(deps: CatalogChatHandlersDeps) {
  const {
    setActiveTab, setStatusMessage, cloudUser,
    presets, setSelectedProvider, setStudioSettings,
    setMemoryModalOpen, setMemoryInitialScope, setMemoryInitialScopeId,
    messages, setChatDraft, setChatModelOverride,
    setChatContextOverflow, savedProvidersRef, chatAbortRef,
    activeStreamTextRef, pendingOverflowRetryRef, pendingAttemptRef,
    showAlert, refreshProviders, handlePersistProvider,
    sendChatAttempt,
  } = deps;
  const handleSelectProvider = async (name: string) => {
    setSelectedProvider(name);
    saveSelectedProviderLocal(name);
    setStatusMessage(`Proveedor activo: ${name} (continúa el historial actual)`);
    if (cloudUser) {
      saveSelectedProviderPref(cloudUser.uid, name).catch(() => {});
    }

    // If a previous provider was stuck loading with no output yet, switch and retry immediately!
    const pending = pendingAttemptRef.current;
    if (chatAbortRef.current && pending && !activeStreamTextRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
      pendingAttemptRef.current = null;
      await sendChatAttempt(
        pending.text,
        pending.onStreamUpdate,
        pending.attachments,
        {
          skipUserAppend: true,
          providerOverride: name,
          conversationIdOverride: pending.conversationId,
        }
      );
    }
  };

  const handleSendMessage = async (
    text: string,
    onStreamUpdate: (info: {
      provider: string;
      model: string;
      text: string;
      researchStatus?: string;
      citations?: ResearchCitation[];
    }) => void,
    attachments: UploadedAttachment[] = [],
    options?: { allowSensitiveContext?: boolean }
  ): Promise<boolean> => {
    return sendChatAttempt(text, onStreamUpdate, attachments, {
      skipUserAppend: false,
      allowSensitiveContext: options?.allowSensitiveContext,
    });
  };

  const handleRegenerateLast = async (
    onStreamUpdate: (info: {
      provider: string;
      model: string;
      text: string;
      researchStatus?: string;
      citations?: ResearchCitation[];
    }) => void
  ): Promise<boolean> => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    if (!lastUser) return false;
    return sendChatAttempt(
      lastUser.content,
      onStreamUpdate,
      lastUser.attachments || [],
      {
        skipUserAppend: true,
        regenerate: true,
        replaceAssistantMessageId: cloudUser ? lastAssistant?.id : undefined,
      }
    );
  };

  const handleRetryReducedContext = async (
    onStreamUpdate: (info: {
      provider: string;
      model: string;
      text: string;
      researchStatus?: string;
      citations?: ResearchCitation[];
    }) => void
  ): Promise<boolean> => {
    const pending = pendingOverflowRetryRef.current;
    if (!pending) return false;
    setChatContextOverflow(null);
    return sendChatAttempt(
      pending.text,
      onStreamUpdate || pending.onStreamUpdate,
      pending.attachments,
      {
        skipUserAppend: true,
        reducedContext: true,
        documentIdsOverride: pending.documentIds,
        conversationIdOverride: pending.conversationId,
      }
    );
  };

  const handleSendSelectionToChat = (fileRef: string, snippet: string) => {
    const block = `Archivo \`${fileRef}\`:\n\`\`\`\n${snippet}\n\`\`\`\n`;
    setChatDraft((prev) => (prev.trim() ? `${prev.trim()}\n\n${block}` : block));
    setActiveTab('chat');
  };

  const handleActivateCatalogModel = async (
    providerName: string,
    modelId: string
  ) => {
    const existing = savedProvidersRef.current.find(
      (p) => p.name === providerName
    );
    const preset = presets[providerName];
    const targetUrl = existing?.url || preset?.url || '';
    const targetType = existing?.type || preset?.type || 'auto';
    if (!targetUrl) {
      await showAlert(
        'Catálogo de modelos',
        `Configura primero el proveedor "${providerName}" en Proveedores.`
      );
      setActiveTab('providers');
      return;
    }
    try {
      const payload = {
        name: providerName,
        oldName: existing ? providerName : undefined,
        type: targetType,
        url: targetUrl,
        model: modelId,
        key: '',
        keepExistingKey: Boolean(existing?.key),
        enabled: true,
        priority: existing?.priority || 50,
      };
      const res = await apiFetch('/api/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await readJsonResponse(res, 'Error activando modelo.');
      await handlePersistProvider(payload);
      await refreshProviders();
      setChatModelOverride(modelId);
      setStatusMessage(`Modelo activo: ${providerName} · ${modelId}`);
    } catch (err: unknown) {
      await showAlert(
        'Modelos',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleTestCatalogModelInChat = async (
    providerName: string,
    modelId: string
  ) => {
    await handleActivateCatalogModel(providerName, modelId);
    await handleSelectProvider(providerName);
    setChatModelOverride(modelId);
    setActiveTab('chat');
  };

  const handleToggleFavoriteModel = async (
    providerName: string,
    modelId: string
  ) => {
    try {
      const res = await apiFetch('/api/studio/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelKey: `${providerName}::${modelId}` }),
      });
      const data = await readJsonResponse<{
        favoriteModels: string[];
        favorited: boolean;
      }>(res, 'Error actualizando favoritos.');
      setStudioSettings((prev) => ({
        ...prev,
        favoriteModels: data.favoriteModels,
      }));
      setStatusMessage(
        data.favorited
          ? `Modelo guardado en favoritos: ${modelId}`
          : `Modelo quitado de favoritos: ${modelId}`
      );
    } catch (err: unknown) {
      await showAlert(
        'Modelos favoritos',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const openMemoryManager = (
    scope: MemoryScope | 'all' = 'all',
    scopeId = ''
  ) => {
    setMemoryInitialScope(scope);
    setMemoryInitialScopeId(scopeId);
    setMemoryModalOpen(true);
  };
  return {
    handleSelectProvider, handleSendMessage, handleRegenerateLast,
    handleRetryReducedContext, handleSendSelectionToChat, handleActivateCatalogModel,
    handleTestCatalogModelInChat, handleToggleFavoriteModel, openMemoryManager,
  };
}
