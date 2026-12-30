import { useCallback } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import type { KeySwitchRequest } from '../components/KeySwitchModal';
import { addUserMessage, saveUserProvider, updateUserMessage } from '../services/firestoreStore';
import { interruptedPartial } from '../../shared/chatHonesty';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import type {
  ChatMessage,
  ContextOptimizationNotice,
  ContextOverflowAlert,
  Conversation,
  ResearchCitation,
  ResearchContradiction,
  ResearchUserMode,
  StudioSettings,
  UploadedAttachment,
} from '../types';
import {
  formatHistoryForApi,
  loadLocalConversations,
  loadLocalMessagesMap,
  saveLocalConversations,
  saveLocalMessagesForConversation,
} from '../utils/conversationStorage';
import { apiFetch, readJsonResponse } from '../utils/http';
import { notifyIfEnabled } from '../utils/browserNotify';
import {
  isQuotaOrKeyErrorMessage,
  rotateLocalProviderKey,
  stripSecretsForRequest,
  type SavedProviderRecord,
} from '../utils/providerStorage';
import type { PendingAttempt, PendingOverflowRetry, PendingRetry } from './appTypes';
import type { useModalHelpers } from './useModalHelpers';
import type { useRefreshCoreHandlers } from './useRefreshCoreHandlers';
import type { useSyncRefreshHandlers } from './useSyncRefreshHandlers';

export interface ChatAttemptDeps {
  setStatusMessage: Dispatch<SetStateAction<string>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  cloudUser: User | null;
  availableProviders: string[];
  selectedProvider: string;
  localOnlyCloudKeysRef: RefObject<boolean>;
  studioSettings: StudioSettings;
  conversations: Conversation[];
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  activeConversationId: string | null;
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  chatModelOverride: string;
  chatUseProjectMemory: boolean;
  chatResearchMode: ResearchUserMode;
  chatBypassCache: boolean;
  chatUseKnowledgeRag: boolean;
  chatSelectedDocIds: string[];
  setChatSelectedDocIds: Dispatch<SetStateAction<string[]>>;
  setChatContextNotice: Dispatch<SetStateAction<ContextOptimizationNotice | null>>;
  setChatContextOverflow: Dispatch<SetStateAction<ContextOverflowAlert | null>>;
  activeProjectPath: string;
  setKeySwitchModal: Dispatch<SetStateAction<KeySwitchRequest | null>>;
  activeOwnerUidRef: RefObject<string>;
  savedProvidersRef: RefObject<SavedProviderRecord[]>;
  providersSyncedRef: RefObject<boolean>;
  chatAbortRef: RefObject<AbortController | null>;
  activeStreamTextRef: RefObject<string>;
  interactionIdsRef: RefObject<Record<string, string>>;
  progressiveSummaryByConvRef: RefObject<Record<string, string>>;
  pendingOverflowRetryRef: RefObject<PendingOverflowRetry | null>;
  pendingAttemptRef: RefObject<PendingAttempt | null>;
  pendingRetryRef: RefObject<PendingRetry | null>;
  showAlert: ReturnType<typeof useModalHelpers>['showAlert'];
  pushProvidersToServer: ReturnType<typeof useRefreshCoreHandlers>['pushProvidersToServer'];
  refreshProviders: () => Promise<string[]>;
  refreshConversations: ReturnType<typeof useSyncRefreshHandlers>['refreshConversations'];
}

export function useChatAttempt(deps: ChatAttemptDeps) {
  const {
    setStatusMessage, setBusy, cloudUser,
    availableProviders, selectedProvider, localOnlyCloudKeysRef,
    studioSettings, conversations, setConversations,
    activeConversationId, messages, setMessages,
    chatModelOverride, chatUseProjectMemory, chatResearchMode,
    chatBypassCache, chatUseKnowledgeRag, chatSelectedDocIds,
    setChatSelectedDocIds, setChatContextNotice, setChatContextOverflow,
    activeProjectPath, setKeySwitchModal, activeOwnerUidRef,
    savedProvidersRef, providersSyncedRef, chatAbortRef,
    activeStreamTextRef, interactionIdsRef, progressiveSummaryByConvRef,
    pendingOverflowRetryRef, pendingAttemptRef, pendingRetryRef,
    showAlert, pushProvidersToServer, refreshProviders,
    refreshConversations,
  } = deps;
  const sendChatAttempt = useCallback(
    async (
      text: string,
      onStreamUpdate: (info: {
        provider: string;
        model: string;
        text: string;
        researchStatus?: string;
        citations?: ResearchCitation[];
      }) => void,
      attachments: UploadedAttachment[] = [],
      options?: {
        skipUserAppend?: boolean;
        regenerate?: boolean;
        reducedContext?: boolean;
        documentIdsOverride?: string[];
        providerOverride?: string;
        modelOverride?: string;
        conversationIdOverride?: string;
        allowSensitiveContext?: boolean;
        replaceAssistantMessageId?: string;
      }
    ): Promise<boolean> => {
      const targetConvId =
        options?.conversationIdOverride || activeConversationId;
      if (!targetConvId) return false;

      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
      }
      const abortController = new AbortController();
      chatAbortRef.current = abortController;
      activeStreamTextRef.current = '';
      setChatContextNotice(null);
      setChatContextOverflow(null);
      pendingAttemptRef.current = {
        conversationId: targetConvId,
        text,
        attachments,
        onStreamUpdate,
      };

      setBusy(true);
      const activeProviderName =
        options?.providerOverride ?? selectedProvider;
      const activeConv = conversations.find((c) => c.id === targetConvId);
      const docsToSend = options?.documentIdsOverride ?? [...chatSelectedDocIds];
      const displayText =
        text ||
        (attachments.length > 0 || docsToSend.length > 0
          ? 'Reconoce, valida y analiza el contenido de los archivos y documentos adjuntos.'
          : '');

      // Build complete prior conversation history (never drops context across providers!)
      let historySource = messages;
      if (options?.regenerate) {
        while (
          historySource.length > 0 &&
          historySource[historySource.length - 1].role === 'assistant'
        ) {
          historySource = historySource.slice(0, -1);
        }
        if (!cloudUser) {
          setMessages(historySource);
          saveLocalMessagesForConversation(targetConvId, historySource);
        }
      }
      if (options?.skipUserAppend && historySource.length > 0) {
        const lastMsg = historySource[historySource.length - 1];
        if (
          lastMsg.role === 'user' &&
          lastMsg.content.trim() === displayText.trim()
        ) {
          historySource = historySource.slice(0, -1);
        }
      }
      const previousHistory = formatHistoryForApi(historySource, 30);

      let autoTitle: string | undefined;
      if (activeConv && activeConv.title === 'Nueva conversación') {
        const base =
          displayText.trim() ||
          (attachments[0]?.filename
            ? `Archivo: ${attachments[0].filename}`
            : '');
        const singleLine = base.split(/\s+/).join(' ').trim();
        if (singleLine) {
          autoTitle =
            singleLine.slice(0, 45) + (singleLine.length > 45 ? '...' : '');
        }
      }

      if (!options?.skipUserAppend) {
        const optimisticUser: ChatMessage = {
          id: `local_${Date.now()}`,
          conversation_id: targetConvId,
          role: 'user',
          content: displayText,
          provider: activeProviderName,
          model: '',
          created_at: new Date().toISOString(),
          attachments: attachments.length > 0 ? attachments : undefined,
        };
        const nextLocalMsgs = [...messages, optimisticUser];
        setMessages(nextLocalMsgs);
        if (!cloudUser) {
          saveLocalMessagesForConversation(targetConvId, nextLocalMsgs);
          const nowIso = new Date().toISOString();
          const updatedConvs = loadLocalConversations().map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  title: autoTitle || c.title,
                  updated_at: nowIso,
                  message_count: nextLocalMsgs.length,
                }
              : c
          );
          saveLocalConversations(updatedConvs);
          setConversations(updatedConvs);
        }
      }

      let failedProviderName =
        activeProviderName || availableProviders[0] || '';
      let isKeyError = false;
      let overflowMeta: ContextOverflowAlert | null = null;
      setStatusMessage(
        `Conectando con ${activeProviderName || availableProviders[0] || 'IA'}...`
      );

      let userTurnSaved = Boolean(options?.skipUserAppend) || !cloudUser;
      let partialStreamText = '';
      let partialProvider = activeProviderName;
      let partialModel = '';
      try {
        if (!providersSyncedRef.current && savedProvidersRef.current.length > 0) {
          await pushProvidersToServer(savedProvidersRef.current);
        }

        if (cloudUser && !options?.skipUserAppend) {
          await addUserMessage(
            cloudUser.uid,
            targetConvId,
            {
              role: 'user',
              content: displayText,
              provider: activeProviderName,
              model: '',
              attachments,
            },
            autoTitle
          );
          userTurnSaved = true;
        }

        const resolvedProviderName =
          activeProviderName || availableProviders[0] || '';
        const activeSavedConfig = resolvedProviderName
          ? savedProvidersRef.current.find(
              (p) => p.name === resolvedProviderName
            )
          : undefined;

        const requestStream = async () =>
          apiFetch('/api/chat/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: abortController.signal,
            body: JSON.stringify({
              clientManaged: true,
              conversationId: targetConvId,
              history: previousHistory,
              message: text,
              provider: resolvedProviderName || undefined,
              modelOverride:
                options?.modelOverride || chatModelOverride || undefined,
              systemInstruction: activeConv?.customInstructions || undefined,
              allowPaid: !studioSettings.freeModeOnly,
              useMemory: chatUseProjectMemory,
              allowSensitiveContext: Boolean(options?.allowSensitiveContext),
              memoryProjectPath: activeProjectPath || undefined,
              documentIds: docsToSend,
              providerConfig: activeSavedConfig
                ? stripSecretsForRequest([activeSavedConfig])[0]
                : undefined,
              attachmentIds: attachments.map((a) => a.id),
              researchMode: chatResearchMode,
              bypassCache: chatBypassCache,
              useKnowledgeRag: chatUseKnowledgeRag,
              useGoogleSearch: chatResearchMode !== 'off',
              useUrlContext: chatResearchMode !== 'off',
              reducedContext: Boolean(options?.reducedContext),
              previousSummary:
                progressiveSummaryByConvRef.current[targetConvId] || undefined,
              previousInteractionId:
                !options?.regenerate && interactionIdsRef.current[targetConvId]
                  ? interactionIdsRef.current[targetConvId]
                  : undefined,
            }),
          });
        setChatSelectedDocIds([]);

        let res = await requestStream();
        if (res.status === 400 && savedProvidersRef.current.length > 0) {
          // If server restarted in memory, force full resync of all user providers and retry
          await pushProvidersToServer(savedProvidersRef.current, {
            ownerUid: activeOwnerUidRef.current,
            force: true,
          });
          res = await requestStream();
        }

        if (!res.ok) {
          if (res.status === 429) {
            const quotaBody = (await res.json().catch(() => null)) as {
              error?: string;
              communityQuota?: { alternatives?: string[]; reason?: string };
            } | null;
            const altText = quotaBody?.communityQuota?.alternatives?.length
              ? `\nAlternativas disponibles: ${quotaBody.communityQuota.alternatives.join(', ')}.`
              : '';
            throw new Error(
              (quotaBody?.error ||
                quotaBody?.communityQuota?.reason ||
                'Cuota compartida temporal alcanzada.') + altText
            );
          }
          await readJsonResponse(res, 'Error al enviar mensaje.');
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Stream no disponible.');
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let streamProvider = activeProviderName;
        let streamModel = '';
        let streamText = '';
        let liveResearchStatus = '';
        let liveCitations: ResearchCitation[] = [];
        let liveContradictions: ResearchContradiction[] = [];
        let liveStaleWarnings: string[] = [];
        let liveResearchPlan = '';
        let liveInteractionId = '';
        let donePayload: {
          provider: string;
          model: string;
          response: string;
          citations?: ResearchCitation[];
          researchPlan?: string;
          contradictions?: ResearchContradiction[];
          staleWarnings?: string[];
          interactionId?: string;
          ragSources?: ChatMessage['ragSources'];
          usage?: ChatMessage['usage'];
          providerFallback?: ChatMessage['providerFallback'];
        } | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? '';

          for (const rawEvent of events) {
            for (const rawLine of rawEvent.split(/\r?\n/)) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr || jsonStr === '[DONE]') continue;
              let payload: {
                event?: string;
                provider?: string;
                model?: string;
                delta?: string;
                response?: string;
                error?: string;
                keyError?: boolean;
                nonDestructive?: boolean;
                keyId?: string;
                backupIndex?: number;
                newKeyPreview?: string;
                stage?: string;
                message?: string;
                detail?: string;
                tool?: string;
                status?: string;
                plan?: string;
                citations?: ResearchCitation[];
                contradictions?: ResearchContradiction[];
                staleWarnings?: string[];
                interactionId?: string;
                researchPlan?: string;
                estimatedTokensBefore?: number;
                estimatedTokensAfter?: number;
                maxInputTokens?: number;
                compactedComponents?: string[];
                retryPass?: boolean;
                progressiveSummary?: string;
                contextOverflow?: boolean;
                overflowComponent?: string;
                canRetryReduced?: boolean;
                ragSources?: ChatMessage['ragSources'];
                usage?: ChatMessage['usage'];
                providerFallback?: ChatMessage['providerFallback'];
                notice?: string;
              };
              try {
                payload = JSON.parse(jsonStr);
              } catch {
                continue;
              }
              if (payload.event === 'context_optimized') {
                setChatContextNotice({
                  provider: payload.provider || streamProvider,
                  model: payload.model || streamModel,
                  estimatedTokensBefore: Number(payload.estimatedTokensBefore || 0),
                  estimatedTokensAfter: Number(payload.estimatedTokensAfter || 0),
                  maxInputTokens: Number(payload.maxInputTokens || 0),
                  compactedComponents: Array.isArray(payload.compactedComponents)
                    ? payload.compactedComponents.map(String)
                    : [],
                  retryPass: Boolean(payload.retryPass),
                });
                if (
                  typeof payload.progressiveSummary === 'string' &&
                  payload.progressiveSummary.trim()
                ) {
                  progressiveSummaryByConvRef.current[targetConvId] =
                    payload.progressiveSummary;
                }
              } else if (payload.event === 'research_status') {
                liveResearchStatus =
                  payload.message || payload.stage || 'Investigando...';
                setStatusMessage(liveResearchStatus);
                onStreamUpdate({
                  provider: streamProvider,
                  model: streamModel,
                  text: streamText,
                  researchStatus: liveResearchStatus,
                  citations: liveCitations,
                });
              } else if (payload.event === 'tool_event') {
                const toolText = payload.detail
                  ? `${payload.tool || 'herramienta'}: ${payload.detail}`
                  : `Ejecutando ${payload.tool || 'herramienta'} (${payload.status || 'ok'})`;
                liveResearchStatus = toolText;
                setStatusMessage(toolText);
                onStreamUpdate({
                  provider: streamProvider,
                  model: streamModel,
                  text: streamText,
                  researchStatus: liveResearchStatus,
                  citations: liveCitations,
                });
              } else if (payload.event === 'sources') {
                if (Array.isArray(payload.citations)) {
                  liveCitations = payload.citations;
                }
                if (Array.isArray(payload.contradictions)) {
                  liveContradictions = payload.contradictions;
                }
                if (Array.isArray(payload.staleWarnings)) {
                  liveStaleWarnings = payload.staleWarnings;
                }
                if (payload.plan) {
                  liveResearchPlan = payload.plan;
                }
                onStreamUpdate({
                  provider: streamProvider,
                  model: streamModel,
                  text: streamText,
                  researchStatus:
                    liveCitations.length > 0
                      ? `${liveCitations.length} fuente(s) consultada(s)`
                      : liveResearchStatus,
                  citations: liveCitations,
                });
              } else if (payload.event === 'interaction' && payload.interactionId) {
                liveInteractionId = payload.interactionId;
                interactionIdsRef.current[targetConvId] = payload.interactionId;
              } else if (payload.event === 'start') {
                streamProvider = payload.provider || streamProvider;
                streamModel = payload.model || '';
                setStatusMessage(
                  `Generando respuesta con ${streamProvider}${streamModel ? ` (${streamModel})` : ''}...`
                );
                onStreamUpdate({
                  provider: streamProvider,
                  model: streamModel,
                  text: streamText,
                  researchStatus: liveResearchStatus || undefined,
                  citations: liveCitations,
                });
              } else if (payload.event === 'key_rotated') {
                const rotProv = payload.provider || streamProvider;
                if (
                  !payload.nonDestructive &&
                  typeof payload.backupIndex === 'number'
                ) {
                  const { list, updated } = rotateLocalProviderKey(
                    savedProvidersRef.current,
                    rotProv,
                    {
                      backupIndex: payload.backupIndex,
                      archiveOldKey: true,
                      markOldExhausted: true,
                    },
                    undefined,
                    activeOwnerUidRef.current
                  );
                  savedProvidersRef.current = list;
                  if (cloudUser && updated) {
                    saveUserProvider(
                      cloudUser.uid,
                      localOnlyCloudKeysRef.current
                        ? { ...updated, key: '', sealedKey: undefined, backupKeys: [] }
                        : updated
                    ).catch(() => {});
                  }
                }
                refreshProviders().catch(() => {});
                setStatusMessage(
                  `Rotación automática en ${rotProv} → ${payload.newKeyPreview || 'respaldo'}`
                );
              } else if (payload.event === 'chunk') {
                if (payload.model) streamModel = payload.model;
                streamText += payload.delta || '';
                partialStreamText = streamText;
                partialProvider = streamProvider;
                partialModel = streamModel;
                activeStreamTextRef.current = streamText;
                onStreamUpdate({
                  provider: streamProvider,
                  model: streamModel,
                  text: streamText,
                  researchStatus: liveResearchStatus || undefined,
                  citations: liveCitations,
                });
              } else if (payload.event === 'done') {
                // Fase 29: aviso del navegador si está activado y la
                // pestaña está oculta (Configuración manda).
                notifyIfEnabled(
                  studioSettings.notificationsEnabled,
                  'MINATO Beta',
                  'La respuesta terminó.'
                );
                const finalInteractionId =
                  payload.interactionId || liveInteractionId || undefined;
                if (finalInteractionId) {
                  interactionIdsRef.current[targetConvId] = finalInteractionId;
                }
                if (
                  typeof payload.progressiveSummary === 'string' &&
                  payload.progressiveSummary.trim()
                ) {
                  progressiveSummaryByConvRef.current[targetConvId] =
                    payload.progressiveSummary;
                }
                donePayload = {
                  provider: payload.provider || streamProvider,
                  model: payload.model || streamModel,
                  response: payload.response || streamText,
                  citations: Array.isArray(payload.citations)
                    ? payload.citations
                    : liveCitations,
                  researchPlan: payload.researchPlan || liveResearchPlan || undefined,
                  contradictions: Array.isArray(payload.contradictions)
                    ? payload.contradictions
                    : liveContradictions,
                  staleWarnings: Array.isArray(payload.staleWarnings)
                    ? payload.staleWarnings
                    : liveStaleWarnings,
                  interactionId: finalInteractionId,
                  ragSources: payload.ragSources,
                  usage: payload.usage,
                  providerFallback: payload.providerFallback,
                };
                const info = donePayload.model
                  ? `${donePayload.provider} (${donePayload.model})`
                  : donePayload.provider;
                setStatusMessage(`Respuesta recibida de ${info}`);
              } else if (payload.event === 'provider_notice') {
                if (payload.notice) setStatusMessage(payload.notice);
              } else if (payload.event === 'provider_fallback') {
                setStatusMessage(`Proveedor agotado: salto automático a ${payload.provider || 'otro proveedor sano'}`);
              } else if (payload.event === 'error') {
                failedProviderName = payload.provider || failedProviderName;
                isKeyError = Boolean(payload.keyError);
                if (payload.contextOverflow) {
                  overflowMeta = {
                    message:
                      payload.error ||
                      'La solicitud superó el límite de contexto del modelo seleccionado.',
                    overflowComponent: payload.overflowComponent,
                    canRetryReduced: Boolean(payload.canRetryReduced ?? true),
                    provider: failedProviderName,
                  };
                }
                throw new Error(payload.error || 'Error en proveedor.');
              }
            }
          }
        }

        if (donePayload) {
          const researchFields = {
            ...(donePayload.citations && donePayload.citations.length > 0
              ? { citations: donePayload.citations }
              : {}),
            ...(donePayload.researchPlan
              ? { researchPlan: donePayload.researchPlan }
              : {}),
            ...(donePayload.contradictions && donePayload.contradictions.length > 0
              ? { contradictions: donePayload.contradictions }
              : {}),
            ...(donePayload.staleWarnings && donePayload.staleWarnings.length > 0
              ? { staleWarnings: donePayload.staleWarnings }
              : {}),
            ...(donePayload.interactionId
              ? { interactionId: donePayload.interactionId }
              : {}),
            ...(donePayload.ragSources?.length ? { ragSources: donePayload.ragSources } : {}),
            ...(donePayload.usage ? { usage: donePayload.usage } : {}),
            ...(donePayload.providerFallback ? { providerFallback: donePayload.providerFallback } : {}),
          };
          if (cloudUser) {
            await persistenceSyncManager.runConfirmedSave(
              `msg_${targetConvId}`,
              async () => {
                if (options?.replaceAssistantMessageId) {
                  await updateUserMessage(cloudUser.uid, targetConvId, options.replaceAssistantMessageId, {
                    content: donePayload!.response,
                    provider: donePayload!.provider,
                    model: donePayload!.model,
                    citations: donePayload!.citations,
                    researchPlan: donePayload!.researchPlan,
                    researchMode: chatResearchMode,
                  });
                  return;
                }
                await addUserMessage(cloudUser.uid, targetConvId, {
                  role: 'assistant',
                  content: donePayload!.response,
                  provider: donePayload!.provider,
                  model: donePayload!.model,
                  citations: donePayload!.citations,
                  researchPlan: donePayload!.researchPlan,
                  researchMode: chatResearchMode,
                });
              }
            );
            await refreshConversations(targetConvId, cloudUser);
            if (Object.keys(researchFields).length > 0) {
              setMessages((prev) => {
                const idx = [...prev]
                  .reverse()
                  .findIndex((m) => m.role === 'assistant');
                if (idx < 0) return prev;
                const realIdx = prev.length - 1 - idx;
                return prev.map((m, i) =>
                  i === realIdx ? { ...m, ...researchFields } : m
                );
              });
            }
          } else {
            const assistantMsg: ChatMessage = {
              id: `local_ast_${Date.now()}`,
              conversation_id: targetConvId,
              role: 'assistant',
              content: donePayload.response,
              provider: donePayload.provider,
              model: donePayload.model,
              created_at: new Date().toISOString(),
              ...researchFields,
            };
            const existingLocal = loadLocalMessagesMap()[targetConvId] || messages;
            const updatedMsgs = [...existingLocal, assistantMsg];
            saveLocalMessagesForConversation(targetConvId, updatedMsgs);
            setMessages(updatedMsgs);
            const nowIso = new Date().toISOString();
            const updatedConvs = loadLocalConversations().map((c) =>
              c.id === targetConvId
                ? {
                    ...c,
                    updated_at: nowIso,
                    message_count: updatedMsgs.length,
                  }
                : c
            );
            saveLocalConversations(updatedConvs);
            setConversations(updatedConvs);
          }
        }

        pendingRetryRef.current = null;
        pendingOverflowRetryRef.current = null;
        pendingAttemptRef.current = null;
        return true;
      } catch (err: unknown) {
        if (
          abortController.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          const partial = interruptedPartial(partialStreamText);
          if (partial) {
            const partialMsg: ChatMessage = {
              id: `local_ast_${Date.now()}`,
              conversation_id: targetConvId,
              role: 'assistant',
              content: partial,
              provider: partialProvider,
              model: partialModel,
              created_at: new Date().toISOString(),
              interrupted: true,
            };
            if (cloudUser) {
              await addUserMessage(cloudUser.uid, targetConvId, {
                role: 'assistant', content: partial,
                provider: partialProvider, model: partialModel, interrupted: true,
              }).catch(() => {});
              await refreshConversations(targetConvId, cloudUser).catch(() => {});
            } else {
              const existingLocal = loadLocalMessagesMap()[targetConvId] || messages;
              const updatedMsgs = [...existingLocal, partialMsg];
              saveLocalMessagesForConversation(targetConvId, updatedMsgs);
              setMessages(updatedMsgs);
            }
            setStatusMessage('Generación detenida · respuesta parcial guardada');
          }
          return true;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (cloudUser) {
          await refreshConversations(targetConvId, cloudUser);
        }
        if (overflowMeta) {
          pendingOverflowRetryRef.current = {
            conversationId: targetConvId,
            text,
            attachments,
            documentIds: docsToSend,
            onStreamUpdate,
          };
          setChatContextOverflow(overflowMeta);
          setStatusMessage('Contexto excedido · disponible reintento reducido');
          return userTurnSaved;
        } else if (isKeyError || isQuotaOrKeyErrorMessage(msg)) {
          pendingRetryRef.current = {
            text,
            attachments,
            onStreamUpdate,
          };
          setKeySwitchModal({
            providerName:
              failedProviderName ||
              activeProviderName ||
              availableProviders[0] ||
              'Groq',
            reason: msg,
            exhaustedMode: true,
            hasRetry: true,
          });
          return true;
        } else {
          setStatusMessage('Error al generar respuesta');
          await showAlert('MINATO Beta - Error', msg);
          return userTurnSaved;
        }
      } finally {
        if (chatAbortRef.current === abortController) {
          chatAbortRef.current = null;
          pendingAttemptRef.current = null;
          activeStreamTextRef.current = '';
          setBusy(false);
        }
      }
    },
      [
        activeConversationId,
        activeProjectPath,
        availableProviders,
        chatBypassCache,
        chatModelOverride,
        chatResearchMode,
        chatSelectedDocIds,
        chatUseKnowledgeRag,
        chatUseProjectMemory,
        cloudUser,
        conversations,
        messages,
        pushProvidersToServer,
        refreshConversations,
        refreshProviders,
        selectedProvider,
        showAlert,
        studioSettings.freeModeOnly,
        studioSettings.notificationsEnabled,
      ]
  );

  const handleStopGeneration = useCallback(() => {
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    pendingAttemptRef.current = null;
    activeStreamTextRef.current = '';
    setBusy(false);
    setStatusMessage('Generación detenida');
  }, []);
  return { sendChatAttempt, handleStopGeneration };
}
