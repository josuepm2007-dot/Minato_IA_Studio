// ProviderRegistry (capa final): modelos disponibles, selección de destino y ask/askStream.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { AgentRole, AiErrorCategory, ChatMessageInput, ProviderConfig, ProviderType, TokenUsageBreakdown } from '../types.ts';
import { assertSafeOutboundUrl, isLocalLoopbackUrl, normalizeProviderOrigin, validateEndpointUrl } from '../netGuard.ts';
import { buildCloudRunBridgeGuidance, canProviderUseLoopback, detectRuntimeEnvironment, normalizeLmStudioEndpoint, resolveAuthorizedLocalKind, validateLocalProviderUrl } from '../localProviderPolicy.ts';
import { isAnyEncryptedSecret } from '../credentialService.ts';
import { classifyDetailedAiError, computeBackoffWithJitterMs, NO_KEYS_FOR_MODEL_MESSAGE, normalizeHeadersRecord } from '../resilience/keyEngine.ts';
import { classifyAiError, estimateInputTokens, estimateModelCostUsd, estimateTokensFromText } from '../usageTracker.ts';
import { clampCompletionTokens, compactMessagesForBudget, estimateMessagesTokens, isContextOverflowError, resolveContextRetryBudget, resolveModelContextSpec } from '../contextBudgetManager.ts';
import { ProviderRegistryKeysLayer } from './registryKeys.ts';
import { assertProviderEndpointActive, createGeminiClient, isRetiredGitHubModelsUrl, migrateDeprecatedProviderModel, migrateDeprecatedProviderUrl, readUpstreamJson } from './transport.ts';
import { PROVIDER_PRESETS, isKeyOptionalRemoteUrl, resolveProviderType, sanitizeApiKey } from './presets.ts';
import { HttpProviderError, RecoveryAttemptTrace, computeRateLimitWaitMs, fetchWithTimeout, formatAuthError, formatGenericProviderHttpError, maskApiKey, probeLocalProviderReachable, resolveOpenAICompatibleModelsUrl, sleep, sortFallbackTargetsForOverflow, throwIfAborted } from './errors.ts';
import { callProviderChat, callProviderStream } from './providerChat.ts';
import type { ResolvedModelRef, SubstituteCause } from './substituteCause.ts';
import { CURATED_CATALOG_MODELS } from './catalog.ts';
import { extractModelPriceSignal, trustsModelPriceSignal, type ModelPriceSignal } from './modelPricing.ts';
import { MAX_FREE_RETRY_CANDIDATES, selectFreeRetryCandidates } from '../freeRetryPolicy.ts';
import { classifyModelPricing } from '../modelClassification.ts';
import { probeOllamaLocal } from '../ollamaLocal.ts';
import type { CallTelemetryCapture, GeminiInteractionsOptions } from './gemini.ts';

export class ProviderRegistry extends ProviderRegistryKeysLayer {
  async listAvailableModels(
    name: string,
    config: {
      type: ProviderType;
      url: string;
      key?: string;
      useStoredKey?: boolean;
      ownerUid?: string;
      /** Fase 19.8: si se pasa, se rellena con el precio real que
       * exponga la API de modelos (OpenRouter pricing, paid_only). */
      pricingOut?: Map<string, ModelPriceSignal>;
    }
  ): Promise<string[]> {
    const preliminaryUrl = validateEndpointUrl(migrateDeprecatedProviderUrl(config.url));
    assertProviderEndpointActive(preliminaryUrl);
    const stored = this.get(name, config.ownerUid);
    const sanitizedInputKey = sanitizeApiKey(config.key);
    if (
      config.useStoredKey &&
      !sanitizedInputKey &&
      stored &&
      normalizeProviderOrigin(preliminaryUrl) !== normalizeProviderOrigin(stored.url)
    ) {
      throw new Error(
        'El dominio del endpoint cambió. Ingresa una nueva API Key para consultar modelos en este dominio.'
      );
    }
    const resolvedKey =
      sanitizedInputKey ||
      (config.useStoredKey ? sanitizeApiKey(stored?.key || '') : '');
    const ptype = resolveProviderType(name || 'custom', {
      type: config.type,
      url: preliminaryUrl,
    });
    const allowLocalLoopback = canProviderUseLoopback(name || 'custom', ptype, preliminaryUrl);
    const localKind = resolveAuthorizedLocalKind(name || 'custom', ptype, preliminaryUrl);
    if (localKind) {
      validateLocalProviderUrl(preliminaryUrl, localKind);
    }
    // Cloud Run / remote runtime model discovery for LM Studio via authenticated local bridge
    const runtimeEnv = detectRuntimeEnvironment();
    if (ptype === 'lm_studio' && runtimeEnv.isRemoteCloud) {
      const uid = config.ownerUid || 'local';
      if (this.localBridge?.isConnectedForUser(uid)) {
        return await this.localBridge.requestModels(uid, resolvedKey || undefined, 20_000);
      }
      throw new Error(buildCloudRunBridgeGuidance(name || 'LM Studio'));
    }
    const validatedUrl = await assertSafeOutboundUrl(
      ptype === 'lm_studio' ? normalizeLmStudioEndpoint(preliminaryUrl, 'models') : preliminaryUrl,
      allowLocalLoopback
    );
    if (resolvedKey && isAnyEncryptedSecret(resolvedKey)) {
      throw new Error(
        `Error de descifrado en ${name || 'el proveedor'}: la credencial permanece cifrada y no puede enviarse.`
      );
    }
    if (
      ptype !== 'ollama' &&
      ptype !== 'lm_studio' &&
      !isLocalLoopbackUrl(validatedUrl) &&
      !isKeyOptionalRemoteUrl(validatedUrl) &&
      !resolvedKey
    ) {
      throw new Error('Completa la API Key para consultar los modelos disponibles.');
    }

    const cleanUrl = validatedUrl.trim().replace(/\/+$/, '');
    if (ptype === 'gemini') {
      const modelsUrl = `${cleanUrl}/models`;
      const res = await fetchWithTimeout(
        modelsUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-goog-api-key': resolvedKey,
          },
        },
        20_000
      );
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        if (res.status === 401 || res.status === 403) {
          throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
        }
        throw new Error(
          formatGenericProviderHttpError(res.status, detail, modelsUrl, name || 'Gemini')
        );
      }
      const json = await readUpstreamJson<{
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      }>(res, name || 'Gemini');
      const excludedPatterns = [
        'embedding',
        'aqa',
        'imagen',
        'veo',
        'lyria',
        '-tts',
        'transcribe',
        '-live',
        'genie',
        'decision',
        'robotics',
        'computer-use',
        'deep-research',
        'antigravity',
        'omni',
        '-image',
        'nano-banana',
        'gemini-1.',
        'gemini-2.0-',
        'gemini-2.5-flash',
        'gemini-2.5-pro',
        'gemini-4-argon',
      ];
      const rankGeminiModel = (id: string): number => {
        const lower = id.toLowerCase();
        if (lower === 'gemini-3.5-flash-lite') return 0;
        if (lower === 'gemini-4-hydrogen') return 1;
        if (lower.includes('flash-lite')) return 2;
        if (lower.includes('flash') && !lower.includes('pro')) return 3;
        if (lower.startsWith('gemini-3.5-')) return 4;
        if (lower.includes('-pro') || lower.includes('neon') || lower.includes('carbon') || lower.includes('argon')) return 18;
        if (lower.startsWith('gemini-')) return 8;
        return 20;
      };
      return (json.models || [])
        .filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('generateContent')
        )
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((id) => {
          if (!id) return false;
          const lower = id.toLowerCase();
          return !excludedPatterns.some((pat) => lower.includes(pat));
        })
        .sort(
          (a, b) => rankGeminiModel(a) - rankGeminiModel(b) || a.localeCompare(b)
        );
    }

    if (ptype === 'ollama') {
      const tagsUrl = cleanUrl.replace(/\/api\/chat$/, '/api/tags');
      const res = await fetchWithTimeout(
        tagsUrl,
        { method: 'GET', headers: { Accept: 'application/json' } },
        15_000,
        undefined,
        allowLocalLoopback
      );
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        throw new Error(
          formatGenericProviderHttpError(res.status, detail, tagsUrl, 'Ollama')
        );
      }
      const json = await readUpstreamJson<{ models?: Array<{ name?: string }> }>(
        res,
        'Ollama'
      );
      return (json.models || [])
        .map((m) => String(m.name || ''))
        .filter(Boolean)
        .sort();
    }

    if (ptype === 'anthropic') {
      const modelsUrl = cleanUrl.replace(/\/messages$/, '/models');
      const res = await fetchWithTimeout(
        modelsUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-api-key': resolvedKey,
            'anthropic-version': '2023-06-01',
          },
        },
        20_000
      );
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        if (res.status === 401 || res.status === 403) {
          throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
        }
        throw new Error(
          formatGenericProviderHttpError(res.status, detail, modelsUrl, name || 'Anthropic')
        );
      }
      const json = await readUpstreamJson<{ data?: Array<{ id?: string }> }>(
        res,
        name || 'Anthropic'
      );
      const rankAnthropicModel = (id: string): number => {
        const l = id.toLowerCase();
        if (l === 'claude-sonnet-5-5') return 0;
        if (l === 'claude-haiku-5-5') return 1;
        if (l === 'claude-opus-5-5') return 2;
        if (l === 'claude-fable-5-2') return 3;
        if (l.includes('-5-5') || l.includes('-5-2')) return 4;
        if (l.includes('sonnet')) return 6;
        return 10;
      };
      return (json.data || [])
        .map((m) => String(m.id || ''))
        .filter(Boolean)
        .sort(
          (a, b) =>
            rankAnthropicModel(a) - rankAnthropicModel(b) || a.localeCompare(b)
        );
    }

    // openai_compatible
    const lowerUrl = cleanUrl.toLowerCase();
    const modelsUrl = resolveOpenAICompatibleModelsUrl(cleanUrl);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (resolvedKey) {
      headers.Authorization = `Bearer ${resolvedKey}`;
    } else if (!isLocalLoopbackUrl(validatedUrl) && !isKeyOptionalRemoteUrl(validatedUrl)) {
      throw new Error(`Configuración incompleta: ${name || 'el proveedor'} requiere cabecera Authorization Bearer.`);
    }
    const res = await fetchWithTimeout(
      modelsUrl,
      { method: 'GET', headers },
      20_000,
      undefined,
      allowLocalLoopback
    );
    if (!res.ok) {
      if (lowerUrl.includes('pollinations.ai') && !resolvedKey) {
        return ['openai-fast', 'openai'];
      }
      const detail = (await res.text()).slice(0, 400);
      if (res.status === 401 || res.status === 403) {
        throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
      }
      throw new Error(
        formatGenericProviderHttpError(res.status, detail, modelsUrl, name)
      );
    }
    const json = await readUpstreamJson<{
      data?: Array<{ id?: string; output_modalities?: string[]; paid_only?: boolean; pricing?: Record<string, unknown> }>;
    }>(res, name || 'Proveedor');
    // Fase 19.8: precio real por modelo si el proveedor lo expone.
    // Fase 19.9: solo se confía en proveedores que cobran de saldo
    // (OpenRouter/Pollinations); en tiers gratis con precio de lista
    // (Groq) se ignora y manda la prueba.
    if (config.pricingOut && trustsModelPriceSignal(name, validatedUrl)) {
      for (const entry of json.data || []) {
        const id = String(entry.id || '');
        const signal = id ? extractModelPriceSignal(entry) : null;
        if (id && signal) config.pricingOut.set(id, signal);
      }
    }
    const nonChatPatterns = [
      'whisper',
      'orpheus',
      'playai',
      '-tts',
      'tts-',
      '-ocr',
      'ocr-',
      'voxtral',
      '-realtime',
      'realtime-',
      'embedding',
      'embed-',
      '-embed',
      'moderation',
      'llama-guard',
      'prompt-guard',
      'safeguard',
      'dall-e',
      'sora',
      'transcribe',
      'rerank',
      'parse-',
      '-parse',
    ];
    const rankOpenAICompatModel = (id: string): number => {
      const l = id.toLowerCase();
      if (lowerUrl.includes('groq.com')) {
        if (l === 'openai/gpt-oss-120b') return 0;
        if (l === 'openai/gpt-oss-20b') return 1;
        if (l.startsWith('qwen/')) return 2;
        if (l.startsWith('meta-llama/llama-4-')) return 3;
        if (l === 'llama-3.1-8b-instant') return 4;
        if (l.startsWith('moonshotai/')) return 5;
        if (l.startsWith('groq/compound')) return 6;
        return 10;
      }
      if (lowerUrl.includes('openrouter.ai')) {
        if (l === 'openrouter/free') return 0;
        if (l.endsWith(':free')) return 1;
        return 10;
      }
      if (lowerUrl.includes('openai.com')) {
        if (l === 'gpt-6.2-sol') return 0;
        if (l === 'gpt-6-luna') return 1;
        if (l === 'gpt-6.3-astra') return 2;
        if (l === 'gpt-6.1-terra') return 3;
        if (l.startsWith('gpt-6')) return 4;
        if (l.startsWith('gpt-5')) return 6;
        return 10;
      }
      if (lowerUrl.includes('mistral.ai')) {
        if (l === 'mistral-small-latest') return 0;
        if (l === 'mistral-medium-latest') return 1;
        if (l === 'mistral-large-latest') return 2;
        if (l.startsWith('devstral')) return 3;
        if (l.startsWith('mistral-')) return 4;
        if (l.startsWith('codestral')) return 5;
        return 10;
      }
      if (lowerUrl.includes('nvidia.com')) {
        if (l === 'nvidia/llama-3.3-nemotron-super-49b-v1.5') return 0;
        if (l === 'qwen/qwen2.5-coder-32b-instruct') return 1;
        if (l.startsWith('nvidia/nemotron') || l.includes('nemotron-super')) return 2;
        if (l.startsWith('qwen/')) return 3;
        if (l.startsWith('deepseek-ai/')) return 4;
        if (l.includes('coder')) return 5;
        if (
          l === 'meta/llama-3.3-70b-instruct' ||
          l === 'nvidia/llama-3.1-nemotron-70b-instruct'
        ) {
          return 99;
        }
        return 10;
      }
      if (lowerUrl.includes('cohere.ai')) {
        if (l === 'command-a-03-2025') return 0;
        if (l.startsWith('command-a-')) return 1;
        if (l === 'command-r-08-2024') return 2;
        if (l === 'command-r-plus-08-2024') return 3;
        return 10;
      }
      if (lowerUrl.includes('sambanova.ai')) {
        if (l === 'glm-5.3') return 0;
        if (l === 'gpt-oss-120b') return 1;
        if (l === 'gemma-4-31b-it') return 2;
        if (l === 'minimax-m3.1-flash') return 3;
        return 10;
      }
      if (lowerUrl.includes('siliconflow.')) {
        if (l === 'qwen/qwen3-8b') return 0;
        if (l === 'qwen/qwen2.5-7b-instruct') return 1;
        if (l.startsWith('deepseek-ai/deepseek-r1-distill')) return 2;
        if (l.startsWith('qwen/')) return 3;
        return 10;
      }
      if (lowerUrl.includes('scaleway.ai')) {
        if (l === 'llama-3.3-70b-instruct') return 0;
        if (l.startsWith('qwen3')) return 1;
        if (l.startsWith('gemma-4')) return 2;
        if (l.startsWith('mistral-small')) return 3;
        if (l.includes('deepseek')) return 4;
        return 10;
      }
      if (lowerUrl.includes('pollinations.ai')) {
        if (l === 'openai') return 0;
        if (l === 'openai-fast') return 1;
        if (l === 'openai/gpt-5.4-nano') return 2;
        if (l === 'openai/gpt-6-luna') return 3;
        if (l === 'mistral') return 4;
        if (l.includes('qwen') || l.includes('deepseek')) return 5;
        return 10;
      }
      if (lowerUrl.includes('deepseek.com')) {
        if (l === 'deepseek-flash') return 0;
        if (l === 'deepseek-v4-pro') return 1;
        return 10;
      }
      if (lowerUrl.includes('cerebras.ai')) {
        if (l === 'gpt-oss-120b') return 0;
        if (l === 'qwen-3.8-27b') return 1;
        if (l === 'inkling-2-small') return 2;
        return 10;
      }
      return 10;
    };
    const pollinationsNonChatPatterns = [
      'flux',
      'kontext',
      'gptimage',
      'seedream',
      'nanobanana',
      'zimage',
      'klein',
      'turbo',
      'imagen',
      'veo',
      'wan',
      'ltx',
      'suno',
      'eleven',
      'music',
      'audio',
      'video',
      'gratisfy',
    ];
    const modelsList = (json.data || [])
      .filter((m) => {
        if (lowerUrl.includes('pollinations.ai') && !resolvedKey && m.paid_only === true) {
          return false;
        }
        if (
          lowerUrl.includes('pollinations.ai') &&
          Array.isArray(m.output_modalities) &&
          m.output_modalities.length > 0 &&
          !m.output_modalities.includes('text')
        ) {
          return false;
        }
        return true;
      })
      .map((m) => String(m.id || ''))
      .filter((id) => {
        if (!id) return false;
        const lower = id.toLowerCase();
        if (nonChatPatterns.some((pat) => lower.includes(pat))) return false;
        if (lowerUrl.includes('pollinations.ai') && !resolvedKey && lower.endsWith(':paid')) {
          return false;
        }
        if (
          lowerUrl.includes('pollinations.ai') &&
          pollinationsNonChatPatterns.some((pat) => lower.includes(pat))
        ) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          rankOpenAICompatModel(a) - rankOpenAICompatModel(b) ||
          a.localeCompare(b)
      );
    if (name && name !== 'custom') {
      if (this.isScopedUser(config.ownerUid)) {
        this.getOrCreateUserDiscovered(this.normalizeOwnerUid(config.ownerUid)).set(
          name,
          modelsList
        );
      } else {
        this.discoveredModels.set(name, modelsList);
      }
    }
    return modelsList;
  }

  async testConnection(
    name: string,
    config: {
      type: ProviderType;
      url: string;
      model: string;
      key?: string;
      useStoredKey?: boolean;
      ownerUid?: string;
    }
  ): Promise<{ response: string; resolvedModel: string; latencyMs: number; requestedModel?: string; substituteCause?: SubstituteCause }> {
    // Fase 19.3: el reloj arranca al inicio; todo fallo lleva segundos,
    // también los de validación temprana.
    const testStartedAt = Date.now();
    try {
    const preliminaryUrl = validateEndpointUrl(migrateDeprecatedProviderUrl(config.url));
    assertProviderEndpointActive(preliminaryUrl);
    const stored = this.get(name, config.ownerUid);
    const sanitizedInputKey = sanitizeApiKey(config.key);
    if (
      config.useStoredKey &&
      !sanitizedInputKey &&
      stored &&
      normalizeProviderOrigin(preliminaryUrl) !== normalizeProviderOrigin(stored.url)
    ) {
      throw new Error(
        'El dominio del endpoint cambió. Ingresa nuevamente la API Key para probar la conexión.'
      );
    }
    const resolvedKey =
      sanitizedInputKey ||
      (config.useStoredKey ? sanitizeApiKey(stored?.key || '') : '');
    const ptype = resolveProviderType(name || 'custom', {
      type: config.type,
      url: preliminaryUrl,
    });
    const allowLocalLoopback = canProviderUseLoopback(name || 'custom', ptype, preliminaryUrl);
    const localKind = resolveAuthorizedLocalKind(name || 'custom', ptype, preliminaryUrl);
    if (localKind) {
      validateLocalProviderUrl(preliminaryUrl, localKind);
    }
    const runtimeEnv = detectRuntimeEnvironment();
    if (ptype === 'lm_studio' && runtimeEnv.isRemoteCloud && !this.localBridge?.isConnectedForUser(config.ownerUid || 'local')) {
      throw new Error(buildCloudRunBridgeGuidance(name || 'LM Studio'));
    }
    const validatedUrl =
      ptype === 'lm_studio' && runtimeEnv.isRemoteCloud
        ? normalizeLmStudioEndpoint(preliminaryUrl, 'chat')
        : await assertSafeOutboundUrl(
            ptype === 'lm_studio' ? normalizeLmStudioEndpoint(preliminaryUrl, 'chat') : preliminaryUrl,
            allowLocalLoopback
          );
    if (resolvedKey && isAnyEncryptedSecret(resolvedKey)) {
      throw new Error(
        `Error de descifrado en ${name || 'el proveedor'}: la credencial permanece cifrada y no puede enviarse.`
      );
    }
    if (
      ptype !== 'ollama' &&
      ptype !== 'lm_studio' &&
      !isLocalLoopbackUrl(validatedUrl) &&
      !isKeyOptionalRemoteUrl(validatedUrl) &&
      !resolvedKey
    ) {
      throw new Error('Completa la API Key para proveedores remotos.');
    }
    const modelRef: ResolvedModelRef = { model: config.model.trim(), requestedModel: config.model.trim() };
    const startedAt = Date.now();
    try {
      const response = await callProviderChat(
        name || 'custom',
        {
          type: config.type || 'auto',
          url: validatedUrl,
          model: config.model.trim(),
          key: resolvedKey,
          enabled: true,
          priority: 100,
        },
        [{ role: 'user', content: 'Responde solamente: OK' }],
        undefined,
        modelRef,
        false,
        undefined,
        undefined,
        false,
        { localBridge: this.localBridge, ownerUid: config.ownerUid }
      );
      if (
        name &&
        !sanitizedInputKey &&
        (config.useStoredKey || !resolvedKey) &&
        !this.hasHealthyKey(name, config.ownerUid)
      ) {
        this.resetProviderHealth(name, config.ownerUid);
      }
      this.recordCredentialTelemetry({
        ownerUid: config.ownerUid,
        operation: 'test_connection',
        providerName: name || 'custom',
        modelId: modelRef.model,
        status: 'success',
        authStage: 'test_connection',
        credentialFormat: resolvedKey ? 'plaintext' : 'empty',
        decryptOutcome: 'ok',
        authOutcome: 'ok',
        httpStatus: 200,
        latencyMs: Date.now() - startedAt,
      });
      // Fase 19.5: si un sustituto salvó la prueba, el fallo del pedido
      // queda registrado (uso + historial) con su causa; cuenta hacia el
      // auto-Inválido de la Fase 19 y la latencia no se le atribuye.
      const substituteCause =
        modelRef.substituteCause && modelRef.model !== modelRef.requestedModel
          ? modelRef.substituteCause
          : undefined;
      if (substituteCause) {
        const classified = classifyDetailedAiError(substituteCause.detail, substituteCause.httpStatus);
        this.recordCredentialTelemetry({
          ownerUid: config.ownerUid,
          operation: 'test_connection',
          providerName: name || 'custom',
          modelId: substituteCause.requestedModel,
          status: 'failed',
          authStage: 'test_connection',
          credentialFormat: resolvedKey ? 'plaintext' : 'empty',
          decryptOutcome: 'ok',
          authOutcome: 'failed',
          httpStatus: substituteCause.httpStatus,
          rootCause: substituteCause.labelEs,
          originalError: substituteCause.detail,
          finalError: substituteCause.detail,
          category: classified.category,
          latencyMs: 0,
        });
        this.usageTracker?.recordUsage({
          ownerUid: config.ownerUid,
          taskType: 'provider_test',
          providerName: name || 'custom',
          modelId: substituteCause.requestedModel,
          estimatedInputTokens: 8,
          estimatedOutputTokens: 0,
          latencyMs: 0,
          ok: false,
          errorCategory: classified.category,
          errorMessage: substituteCause.detail,
        });
      }
      // Fase 19.1: probar conexión mide y clasifica velocidad solo.
      const latencyMs = Date.now() - startedAt;
      this.usageTracker?.recordUsage({
        ownerUid: config.ownerUid,
        taskType: 'provider_test',
        providerName: name || 'custom',
        modelId: modelRef.model,
        estimatedInputTokens: 8,
        estimatedOutputTokens: 2,
        latencyMs,
        ok: true,
      });
      return { response, resolvedModel: modelRef.model, latencyMs, requestedModel: modelRef.requestedModel, substituteCause };
    } catch (err: unknown) {
      const httpErr = err instanceof HttpProviderError ? err : null;
      const errMsg = err instanceof Error ? err.message : String(err);
      const classified = classifyDetailedAiError(errMsg, httpErr?.status);
      this.recordCredentialTelemetry({
        ownerUid: config.ownerUid,
        operation: 'test_connection',
        providerName: name || 'custom',
        modelId: modelRef.model,
        status: 'failed',
        authStage: 'test_connection',
        credentialFormat: resolvedKey ? 'plaintext' : 'empty',
        decryptOutcome: 'ok',
        authOutcome: 'failed',
        httpStatus: httpErr?.status,
        rootCause: classified.reason || errMsg,
        originalError: errMsg,
        finalError: errMsg,
        category: classified.category,
        latencyMs: Date.now() - startedAt,
      });
      // Fase 19.2: el fallo también lleva sus segundos, sin clasificar
      // velocidad ni mezclarlo en el promedio de uso.
      const failure = err instanceof Error ? err : new Error(errMsg);
      (failure as Error & { latencyMs?: number; testedModel?: string }).latencyMs =
        Date.now() - startedAt;
      (failure as Error & { latencyMs?: number; testedModel?: string }).testedModel =
        modelRef.model;
      throw failure;
    }
    } catch (err: unknown) {
      const failure = err instanceof Error ? err : new Error(String(err));
      const tagged = failure as Error & { latencyMs?: number; testedModel?: string };
      if (typeof tagged.latencyMs !== 'number') tagged.latencyMs = Date.now() - testStartedAt;
      if (!tagged.testedModel) tagged.testedModel = config.model?.trim();
      throw failure;
    }
  }

  protected getKeyCandidates(
    name: string,
    cfg: ProviderConfig
  ): Array<{ key: string; backupIndex: number }> {
    const ptype = resolveProviderType(name, cfg);
    if (
      ptype === 'ollama' ||
      isLocalLoopbackUrl(cfg.url) ||
      (isKeyOptionalRemoteUrl(cfg.url) && !cfg.key)
    ) {
      return [{ key: cfg.key || '', backupIndex: -1 }];
    }
    const candidates: Array<{ key: string; backupIndex: number }> = [];
    if (cfg.key) {
      candidates.push({ key: cfg.key, backupIndex: -1 });
    }
    (cfg.backupKeys || []).forEach((b, idx) => {
      if (!b.exhausted && b.key && b.key !== cfg.key) {
        candidates.push({ key: b.key, backupIndex: idx });
      }
    });
    return candidates;
  }

  protected resolveTargetProviders(
    preferred?: string,
    allowProviderFallback = false,
    ownerUid?: string
  ): string[] {
    const cleanPreferred = preferred ? preferred.trim() : '';
    const available = this.availableProviders(ownerUid);

    if (cleanPreferred) {
      if (!available.includes(cleanPreferred)) {
        if (allowProviderFallback && available.length > 0) {
          return available;
        }
        const rawCfg = this.getRawStored(cleanPreferred, ownerUid);
        if (!rawCfg) {
          throw new Error(
            `El proveedor seleccionado "${cleanPreferred}" no está configurado en el servidor. Guarda su configuración en Proveedores o elige otro.`
          );
        }
        if (!rawCfg.enabled) {
          throw new Error(
            `El proveedor "${cleanPreferred}" está desactivado. Actívalo en la pestaña Proveedores o selecciona otro proveedor.`
          );
        }
        const diag = this.decryptConfigWithDiagnostics(rawCfg, ownerUid);
        if (diag.decryptionIssue) {
          const vaultKeyId = diag.vaultLocked
            ? diag.vaultRequiredKeyId ||
              this.extractEncV3KeyId(rawCfg.key) ||
              'locked'
            : undefined;
          const dedupKey = diag.vaultLocked
            ? `${this.normalizeOwnerUid(ownerUid)}::vault_locked::${vaultKeyId}`
            : `${this.normalizeOwnerUid(ownerUid)}::${cleanPreferred}`;
          const sentinel = diag.vaultLocked ? 'VAULT_LOCKED' : diag.decryptionIssue;
          if (this.lastRecordedDecryptIssue.get(dedupKey) !== sentinel) {
            this.lastRecordedDecryptIssue.set(dedupKey, sentinel);
            this.recordCredentialTelemetry({
              ownerUid,
              operation: 'resolve_provider',
              providerName: cleanPreferred,
              modelId: rawCfg.model,
              status: 'failed',
              authStage: 'decrypt_stored_credential',
              credentialFormat: diag.keyFormat,
              decryptOutcome: diag.vaultLocked
                ? 'vault_locked'
                : diag.legacyPendingRecovery
                  ? 'legacy_pending_recovery'
                  : 'failed',
              authOutcome: 'blocked',
              rootCause: diag.decryptionIssue,
              originalError: diag.decryptionIssue,
              finalError: diag.decryptionIssue,
              vaultKeyId: diag.vaultLocked && vaultKeyId !== 'locked' ? vaultKeyId : undefined,
            });
          }
          throw new Error(
            `Error de descifrado en "${cleanPreferred}": ${diag.decryptionIssue}`
          );
        }
        throw new Error(
          `El proveedor "${cleanPreferred}" no tiene una API Key activa o le falta el modelo/endpoint. Verifica su configuración en Proveedores.`
        );
      }
      if (allowProviderFallback) {
        return [
          cleanPreferred,
          ...available.filter((p) => p !== cleanPreferred),
        ];
      }
      return [cleanPreferred];
    }

    if (available.length === 0) {
      throw new Error(
        'No hay proveedores configurados disponibles en este momento.'
      );
    }
    return available;
  }

  protected pickBestFallbackModel(
    providerName: string,
    freeModeOnly: boolean,
    allowPaid: boolean,
    ownerUid?: string
  ): string | undefined {
    const cfg = this.get(providerName, ownerUid);
    if (!cfg) return undefined;
    const uid = this.normalizeOwnerUid(ownerUid);
    const userDisc = this.isScopedUser(ownerUid)
      ? this.userDiscoveredModels.get(uid)?.get(providerName) || []
      : [];
    const globalDisc = this.discoveredModels.get(providerName) || [];
    const catalogIds = CURATED_CATALOG_MODELS
      .filter((m) => m.providerName === providerName && m.capabilities.includes('chat'))
      .map((m) => m.id);
    const candidates = Array.from(
      new Set([cfg.model, ...userDisc, ...globalDisc, ...catalogIds].map((s) => String(s || '').trim()).filter(Boolean))
    );
    for (const modelId of candidates) {
      const isRetiredModel =
        migrateDeprecatedProviderModel(providerName, cfg.url, modelId) !== modelId ||
        CURATED_CATALOG_MODELS.some(
          (m) => m.providerName === providerName && m.id === modelId && m.deprecated
        );
      if (isRetiredModel) continue;
      if (this.usageTracker?.getPermanentGone(providerName, modelId, ownerUid)) continue;
      if (this.usageTracker?.getCooldown(providerName, modelId, ownerUid)) continue;
      try {
        this.checkFreeModeCompliance(providerName, modelId, freeModeOnly, allowPaid, ownerUid);
        return modelId;
      } catch {
        // try next compatible model
      }
    }
    return cfg.model;
  }

  protected buildExecutionTargets(
    preferred: string | undefined,
    modelOverride: string | undefined,
    allowProviderFallback: boolean,
    candidateOrder?: Array<{ providerName: string; modelId?: string }>,
    ownerUid?: string,
    freeModeOnly = true,
    allowPaid = false
  ): Array<{ provider: string; modelOverride?: string }> {
    const baseProviders = this.resolveTargetProviders(preferred, allowProviderFallback, ownerUid);
    const list: Array<{ provider: string; modelOverride?: string }> = [];
    const seen = new Set<string>();
    const MAX_FALLBACK_TARGETS = 8;

    const isRetiredTarget = (prov: string, mdl?: string): boolean => {
      const tCfg = this.get(prov, ownerUid);
      if (!tCfg) return true;
      if (PROVIDER_PRESETS[prov]?.deprecated || isRetiredGitHubModelsUrl(tCfg.url)) {
        return true;
      }
      const effModel = mdl?.trim() || tCfg.model;
      if (
        CURATED_CATALOG_MODELS.some(
          (m) => m.providerName === prov && m.id === effModel && m.deprecated
        )
      ) {
        return true;
      }
      if (this.usageTracker?.getPermanentGone(prov, effModel, ownerUid)) {
        return true;
      }
      return false;
    };

    const primaryProv = baseProviders[0];
    if (primaryProv) {
      const primaryModel = modelOverride?.trim() || undefined;
      if (!allowProviderFallback || !isRetiredTarget(primaryProv, primaryModel) || baseProviders.length === 1) {
        list.push({ provider: primaryProv, modelOverride: primaryModel });
        seen.add(`${primaryProv}::${primaryModel || ''}`);
      }
    }

    if (allowProviderFallback && Array.isArray(candidateOrder)) {
      for (const c of candidateOrder) {
        if (list.length >= MAX_FALLBACK_TARGETS) break;
        if (!baseProviders.includes(c.providerName)) continue;
        if (isRetiredTarget(c.providerName, c.modelId)) continue;
        const k = `${c.providerName}::${c.modelId || ''}`;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push({ provider: c.providerName, modelOverride: c.modelId });
      }
    }

    for (const p of baseProviders.slice(list.length > 0 && list[0].provider === primaryProv ? 1 : 0)) {
      if (list.length >= MAX_FALLBACK_TARGETS) break;
      if (allowProviderFallback && isRetiredTarget(p)) continue;
      if (!list.some((item) => item.provider === p)) {
        const bestModel = this.pickBestFallbackModel(p, freeModeOnly, allowPaid, ownerUid);
        list.push({ provider: p, modelOverride: bestModel });
      }
    }
    if (list.length === 0 && primaryProv) {
      list.push({ provider: primaryProv, modelOverride: modelOverride?.trim() || undefined });
    }
    if (!allowProviderFallback || list.length <= 1) return list;
    // Fase 31: reservas máx. 3, de otro proveedor, solo Gratis confirmado
    // o Local (la sonda local de ask/askStream lo verifica antes de usarlo;
    // si no responde se salta sin gastar el intento). Paga/desconocido/
    // inválido/aislado nunca en automático; con allowPaid explícito del
    // usuario se respeta su autorización, con el mismo tope anti-bucle.
    const [head, ...rest] = list;
    const catalog = this.listModelCatalog(false, ownerUid);
    const raw = rest.map((t, idx) => {
      const cfg = this.get(t.provider, ownerUid);
      const modelId = t.modelOverride?.trim() || cfg?.model || '';
      const isLocal =
        cfg?.type === 'ollama' ||
        cfg?.type === 'lm_studio' ||
        /(ollama|lm[\s_-]?studio)/i.test(t.provider) ||
        Boolean(cfg?.url && isLocalLoopbackUrl(cfg.url));
      const manual = this.usageTracker?.getModelPricingClass(t.provider, modelId, ownerUid);
      const cat = catalog.find((m) => m.providerName === t.provider && m.id === modelId);
      return {
        providerName: t.provider,
        modelId,
        score: rest.length - idx,
        pricingClass: manual
          ? manual
          : isLocal
            ? ('local' as const)
            : cat
              ? classifyModelPricing({
                  modelId,
                  tier: cat.tier,
                  freeModeAllowed: cat.freeModeAllowed,
                })
              : classifyModelPricing({ modelId }),
        speedClass: 'probation' as const,
        isLocal,
        localVerified: isLocal,
        isolated: Boolean(this.usageTracker?.getIsolation(t.provider, modelId, ownerUid)),
      };
    });
    const selected = allowPaid
      ? raw
          .filter(
            (c) =>
              c.providerName.toLowerCase() !== (primaryProv || '').toLowerCase() &&
              c.pricingClass !== 'invalido' &&
              !c.isolated
          )
          .filter(
            (c, i, arr) =>
              arr.findIndex(
                (x) => x.providerName.toLowerCase() === c.providerName.toLowerCase()
              ) === i
          )
          .slice(0, MAX_FREE_RETRY_CANDIDATES)
      : selectFreeRetryCandidates(raw, {
          failedProvider: primaryProv,
          failedModel: modelOverride,
        });
    return [
      head,
      ...selected.map((c) => ({ provider: c.providerName, modelOverride: c.modelId })),
    ];
  }

  async embedTexts(
    texts: string[],
    preferredProvider = 'Gemini',
    ownerUid?: string
  ): Promise<number[][] | null> {
    const cleanTexts = texts.map((t) => String(t || '').trim()).filter(Boolean);
    if (cleanTexts.length === 0) return null;
    const cfg = this.get(preferredProvider, ownerUid);
    if (!cfg || !cfg.enabled || resolveProviderType(preferredProvider, cfg) !== 'gemini') {
      return null;
    }
    const cleanKey = sanitizeApiKey(cfg.key);
    if (!cleanKey || isAnyEncryptedSecret(cleanKey)) return null;
    try {
      const validatedUrl = await assertSafeOutboundUrl(cfg.url, false);
      const ai = createGeminiClient(cleanKey, validatedUrl);
      const res = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: cleanTexts,
      });
      const embeddings = (res as { embeddings?: Array<{ values?: number[] }> }).embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== cleanTexts.length) {
        return null;
      }
      return embeddings.map((e) => (Array.isArray(e.values) ? e.values : []));
    } catch {
      return null;
    }
  }

  async ask(
    messages: ChatMessageInput[],
    preferred?: string,
    signalOrOptions?:
      | AbortSignal
      | {
          signal?: AbortSignal;
          ownerUid?: string;
          modelOverride?: string;
          freeModeOnly?: boolean;
          allowPaid?: boolean;
          allowProviderFallback?: boolean;
          disableInternalRetry?: boolean;
          temperature?: number;
          candidateOrder?: Array<{ providerName: string; modelId?: string }>;
          geminiOptions?: GeminiInteractionsOptions;
          telemetry?: {
            runId?: string;
            agentId?: string;
            agentName?: string;
            taskType?: string;
            role?: AgentRole;
          };
        },
    maybeOptions?: {
      ownerUid?: string;
      modelOverride?: string;
      freeModeOnly?: boolean;
      allowPaid?: boolean;
      allowProviderFallback?: boolean;
      disableInternalRetry?: boolean;
          temperature?: number;
      candidateOrder?: Array<{ providerName: string; modelId?: string }>;
      geminiOptions?: GeminiInteractionsOptions;
      telemetry?: {
        runId?: string;
        agentId?: string;
        agentName?: string;
        taskType?: string;
        role?: AgentRole;
      };
    }
  ): Promise<{
    provider: string;
    model: string;
    response: string;
    usage?: TokenUsageBreakdown;
    recovery?: RecoveryAttemptTrace;
  }> {
    const isSignal =
      Boolean(signalOrOptions) &&
      typeof (signalOrOptions as AbortSignal).aborted === 'boolean' &&
      typeof (signalOrOptions as AbortSignal).addEventListener === 'function';
    const options = isSignal
      ? maybeOptions
      : maybeOptions || (signalOrOptions as Exclude<typeof signalOrOptions, AbortSignal>);
    const signal = isSignal
      ? (signalOrOptions as AbortSignal)
      : (signalOrOptions as { signal?: AbortSignal } | undefined)?.signal;
    const ownerUid = options?.ownerUid;

    const budgetCheck = this.keyPool.checkBudgetAllowance(0);
    if (!budgetCheck.allowed) {
      throw new Error(budgetCheck.reason || 'Presupuesto de resiliencia agotado.');
    }

    const freeModeOnly = Boolean(options?.freeModeOnly);
    const allowPaid = Boolean(options?.allowPaid);
    const disableInternalRetry = Boolean(options?.disableInternalRetry);
    const executionTargets = this.buildExecutionTargets(
      preferred,
      options?.modelOverride,
      Boolean(options?.allowProviderFallback),
      options?.candidateOrder,
      ownerUid,
      freeModeOnly,
      allowPaid
    );
    const estInput = estimateInputTokens(messages);
    const errors: string[] = [];
    const rotatedKeyIds: string[] = [];
    const alternativeProvidersTried: string[] = [];
    const askStartedAt = Date.now();
    let lastSingleError = '';
    let lastSingleErrorObj: unknown = null;
    let firstFailureDetail: {
      provider: string;
      model: string;
      category: AiErrorCategory;
      reason: string;
    } | null = null;
    let attemptIndex = 0;
    let pendingRateLimitWaitMs: number | null = null;
    let pendingHasAnotherHealthyKey = false;
    let lastContextAllowedTokens = 0;

    for (let targetIdx = 0; targetIdx < executionTargets.length; targetIdx++) {
      const target = executionTargets[targetIdx];
      throwIfAborted(signal);
      const provider = target.provider;
      const cfg = this.get(provider, ownerUid);
      if (!cfg) continue;
      // Fase 53: mutable — la sonda Ollama puede cambiarlo al modelo instalado real.
      let effectiveModel = target.modelOverride?.trim() || cfg.model;

      const permGone = this.usageTracker?.getPermanentGone(provider, effectiveModel, ownerUid);
      if (permGone) {
        lastSingleError = permGone.reason;
        errors.push(`${provider}: ${permGone.reason}`);
        if (preferred && !options?.allowProviderFallback && executionTargets.length === 1) {
          throw new Error(permGone.reason);
        }
        continue;
      }

      try {
        this.checkFreeModeCompliance(provider, effectiveModel, freeModeOnly, allowPaid, ownerUid);
      } catch (guardErr: unknown) {
        const gMsg = guardErr instanceof Error ? guardErr.message : String(guardErr);
        lastSingleError = gMsg;
        errors.push(`${provider}: ${gMsg}`);
        if (preferred && !options?.allowProviderFallback) throw new Error(gMsg);
        continue;
      }

      const poolName = this.resolvePoolProviderName(provider, ownerUid);
      const isKeyless = this.isKeylessProvider(provider, cfg);
      const hasHealthyAlternative =
        Boolean(options?.allowProviderFallback && this.usageTracker) &&
        executionTargets.slice(targetIdx + 1).some((alt) => {
          const altCfg = this.get(alt.provider, ownerUid);
          if (!altCfg) return false;
          const altModel = alt.modelOverride?.trim() || altCfg.model;
          if (this.usageTracker!.getPermanentGone(alt.provider, altModel, ownerUid)) {
            return false;
          }
          try {
            this.checkFreeModeCompliance(alt.provider, altModel, freeModeOnly, allowPaid, ownerUid);
          } catch {
            return false;
          }
          const altPoolName = this.resolvePoolProviderName(alt.provider, ownerUid);
          const altHealthy = this.keyPool.hasHealthyKey(altPoolName, altCfg, {
            isKeyless: this.isKeylessProvider(alt.provider, altCfg),
            modelId: altModel,
          });
          return altHealthy && !this.usageTracker!.getCooldown(alt.provider, altModel, ownerUid);
        });
      // Pre-probe local providers (Ollama / LM Studio) BEFORE sending requests
      const localKind = resolveAuthorizedLocalKind(provider, resolveProviderType(provider, cfg), cfg.url);
      const runtimeIsRemoteCloud = detectRuntimeEnvironment().isRemoteCloud;
      if (
        localKind &&
        isLocalLoopbackUrl(cfg.url) &&
        runtimeIsRemoteCloud &&
        !(localKind === 'lm_studio' && this.localBridge?.isConnectedForUser(ownerUid || 'local'))
      ) {
        const cloudMsg =
          localKind === 'ollama'
            ? `Proveedor local "${provider}" (Ollama en ${cfg.url}) no es accesible desde Cloud Run.`
            : buildCloudRunBridgeGuidance(provider);
        this.usageTracker?.markCooldown(provider, effectiveModel, 'connection_error', cloudMsg, ownerUid);
        if (!firstFailureDetail) {
          firstFailureDetail = {
            provider,
            model: effectiveModel,
            category: 'connection_error',
            reason: cloudMsg.slice(0, 220),
          };
        }
        lastSingleError = cloudMsg;
        errors.push(`${provider} (connection_error): ${cloudMsg}`);
        if (targetIdx > 0 || alternativeProvidersTried.length > 0) {
          alternativeProvidersTried.push(`${provider}/${effectiveModel}`);
        }
        if (preferred && !options?.allowProviderFallback && executionTargets.length === 1) {
          throw new Error(cloudMsg);
        }
        continue;
      }
      const existingLocalCooldown = localKind
        ? this.usageTracker?.getCooldown(provider, effectiveModel, ownerUid)
        : undefined;
      if (
        localKind &&
        !runtimeIsRemoteCloud &&
        !(options?.allowProviderFallback && existingLocalCooldown && hasHealthyAlternative)
      ) {
        // Fase 53: en Ollama la sonda /api/tags manda también sobre el
        // modelo: listo = se usa un modelo instalado real (nunca el
        // configurado si no está); apagado/sin modelos = no se finge
        // rescate y se declara con el mensaje honesto de la sonda.
        const ollamaProbe =
          localKind === 'ollama'
            ? await probeOllamaLocal(cfg.url, { configuredModel: effectiveModel })
            : null;
        if (ollamaProbe?.state === 'listo' && ollamaProbe.fallbackModel) {
          effectiveModel = ollamaProbe.fallbackModel;
        }
        const probe = ollamaProbe
          ? { reachable: ollamaProbe.state === 'listo', reason: ollamaProbe.messageEs }
          : await probeLocalProviderReachable(cfg.url, localKind);
        if (!probe.reachable) {
          const probeMsg =
            probe.reason || `Proveedor local "${provider}" (${localKind}) no está accesible.`;
          this.usageTracker?.markCooldown(provider, effectiveModel, 'connection_error', probeMsg, ownerUid);
          if (!firstFailureDetail) {
            firstFailureDetail = {
              provider,
              model: effectiveModel,
              category: 'connection_error',
              reason: probeMsg.slice(0, 220),
            };
          }
          lastSingleError = probeMsg;
          errors.push(`${provider} (connection_error): ${probeMsg}`);
          if (targetIdx > 0 || alternativeProvidersTried.length > 0) {
            alternativeProvidersTried.push(`${provider}/${effectiveModel}`);
          }
          if (preferred && !options?.allowProviderFallback && executionTargets.length === 1) {
            throw new Error(probeMsg);
          }
          continue;
        }
      }
      if (options?.allowProviderFallback && this.usageTracker) {
        const poolHealthy = this.keyPool.hasHealthyKey(poolName, cfg, {
          isKeyless,
          modelId: effectiveModel,
        });
        const modelCooldown = this.usageTracker.getCooldown(provider, effectiveModel, ownerUid);
        const quota = this.usageTracker.getRateLimitQuota?.(provider, ownerUid);
        const quotaExhausted = Boolean(
          quota &&
            ((quota.remainingRequests !== null && quota.remainingRequests <= 0) ||
              (quota.remainingTokens !== null && quota.remainingTokens < Math.max(150, estInput)))
        );
        if ((!poolHealthy || Boolean(modelCooldown) || quotaExhausted) && hasHealthyAlternative) {
          continue;
        }
      }

      const triedKeyIds = new Set<string>();
      const maxKeysToTry = Math.max(1, (cfg.key ? 1 : 0) + (cfg.backupKeys?.length || 0));
      const maxKeysLoop = disableInternalRetry ? 1 : maxKeysToTry;
      let sameProviderAttempts = 0;
      let prevKeyLabel = '';

      while (sameProviderAttempts < maxKeysLoop) {
        let lease = this.keyPool.selectAndAcquireKey(poolName, cfg, {
          isKeyless,
          excludeKeyIds: triedKeyIds,
          modelId: effectiveModel,
          allowTransientRetry: disableInternalRetry && maxKeysToTry === 1,
        });
        if (!lease && disableInternalRetry && maxKeysToTry > 1) {
          lease = this.keyPool.selectAndAcquireKey(poolName, cfg, {
            isKeyless,
            excludeKeyIds: triedKeyIds,
            modelId: effectiveModel,
            allowTransientRetry: true,
          });
        }
        if (!lease) {
          if (sameProviderAttempts === 0) {
            const hint = this.keyPool.getProviderCooldownHint(poolName, cfg);
            const reason = NO_KEYS_FOR_MODEL_MESSAGE;
            lastSingleError = reason;
            errors.push(`${provider}: ${reason}${hint?.reason ? ` (${hint.reason})` : ''}`);
          }
          break;
        }
        triedKeyIds.add(lease.keyId);
        sameProviderAttempts += 1;

        if (sameProviderAttempts > 1) {
          this.keyPool.recordEvent({
            type: 'key_rotated',
            providerName: provider,
            ownerUid,
            keyId: lease.keyId,
            keyLabel: lease.candidate.label,
            keyPreview: maskApiKey(lease.candidate.key),
            targetKeyPreview: maskApiKey(lease.candidate.key),
            message: `Rotación inteligente en ${provider}: ${prevKeyLabel || 'clave anterior'} -> ${lease.candidate.label} (${maskApiKey(lease.candidate.key)}).`,
            runId: options?.telemetry?.runId,
            agentId: options?.telemetry?.agentId,
          });
        }
        prevKeyLabel = lease.candidate.label;

        let activeMessages = messages;
        const preflight = compactMessagesForBudget(
          messages,
          { providerName: provider, modelId: effectiveModel, providerUrl: cfg.url },
          {
            level: 'normal',
            hasTools: Boolean(options?.geminiOptions?.functionTools?.length),
          }
        );
        if (preflight.optimized) {
          activeMessages = preflight.messages;
        }
        let activeEstInput = estimateMessagesTokens(activeMessages);
        let activeMaxTokensOverride: number | undefined = preflight.optimized
          ? clampCompletionTokens(provider, effectiveModel, activeEstInput, 4096, {
              providerUrl: cfg.url,
            })
          : undefined;
        lastContextAllowedTokens = preflight.maxInputTokens;
        let contextRetryUsed = false;
        let breakProviderKeyLoop = false;

        if (targetIdx > 0 && !alternativeProvidersTried.includes(`${provider}/${effectiveModel}`)) {
          alternativeProvidersTried.push(`${provider}/${effectiveModel}`);
        }

        for (let ctxAttempt = 0; ctxAttempt < 2; ctxAttempt++) {
          const modelRef = { model: effectiveModel };
          const telemetryRef: CallTelemetryCapture = {
            onHeaders: (hdrs) => {
              telemetryRef.headers = normalizeHeadersRecord(hdrs);
              this.usageTracker?.recordRateLimitHeaders(provider, hdrs, ownerUid);
            },
          };
          const startedAt = Date.now();
          try {
            if (attemptIndex > 0 && ctxAttempt === 0 && !disableInternalRetry) {
              const waitMs =
                pendingRateLimitWaitMs !== null || pendingHasAnotherHealthyKey
                  ? computeRateLimitWaitMs(
                      pendingRateLimitWaitMs,
                      attemptIndex,
                      pendingHasAnotherHealthyKey
                    )
                  : computeBackoffWithJitterMs(Math.min(4, attemptIndex - 1), 220, 2_000);
              pendingRateLimitWaitMs = null;
              pendingHasAnotherHealthyKey = false;
              await sleep(waitMs, signal);
            }
            attemptIndex += 1;
            const response = await callProviderChat(
              provider,
              { ...cfg, model: effectiveModel, key: lease.candidate.key },
              activeMessages,
              signal,
              modelRef,
              freeModeOnly,
              telemetryRef,
              options?.geminiOptions,
              maxKeysToTry > 1,
              {
                localBridge: this.localBridge,
                ownerUid,
                maxTokensOverride: activeMaxTokensOverride,
                temperature: options?.temperature,
                skipSameProvider410Retry: Boolean(
                  disableInternalRetry ||
                    (options?.allowProviderFallback && executionTargets.length > 1)
                ),
                disableInternalRetry,
              }
            );
            const latencyMs = Date.now() - startedAt;
            const estOutput = estimateTokensFromText(response);

            this.keyPool.releaseLease(poolName, lease.keyId, {
              ok: true,
              latencyMs,
              headers: telemetryRef.headers,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              modelId: modelRef.model,
            });

            const metric = this.usageTracker?.recordUsage({
              ownerUid,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              agentName: options?.telemetry?.agentName,
              taskType: options?.telemetry?.taskType || 'chat',
              providerName: provider,
              modelId: modelRef.model,
              reportedUsage: telemetryRef.usage,
              estimatedInputTokens: activeEstInput,
              estimatedOutputTokens: estOutput,
              latencyMs,
              ok: true,
            });
            const costEst = estimateModelCostUsd(
              provider,
              modelRef.model,
              metric?.inputTokens ?? activeEstInput,
              metric?.outputTokens ?? estOutput
            );
            this.keyPool.recordBudgetConsumption(costEst.usd);

            if (options?.telemetry?.role) {
              this.usageTracker?.recordOperationalOutcome(
                options.telemetry.role,
                provider,
                modelRef.model,
                true,
                latencyMs
              );
            }
            if (sameProviderAttempts > 1 || targetIdx > 0 || firstFailureDetail) {
              const fixDesc =
                sameProviderAttempts > 1
                  ? `Rotación de clave en ${provider} (${lease.candidate.label})`
                  : `Fallback de proveedor (${firstFailureDetail?.provider || 'previo'} -> ${provider}/${modelRef.model})`;
              this.recordCredentialTelemetry({
                ownerUid,
                operation: 'provider_chat',
                providerName: provider,
                modelId: modelRef.model,
                status: 'recovered',
                authStage: 'provider_inference',
                decryptOutcome: 'ok',
                authOutcome: 'ok',
                httpStatus: 200,
                recovered: true,
                originalError: firstFailureDetail?.reason,
                category: firstFailureDetail?.category,
                fixApplied: fixDesc,
                latencyMs,
                retries: Math.max(0, attemptIndex - 1),
                keyRotations: rotatedKeyIds.length,
                contextSentTokens: activeEstInput,
                contextAllowedTokens: lastContextAllowedTokens,
                rotatedKeyIds,
                alternativeProvidersTried,
              });
            }
            const usage: TokenUsageBreakdown = metric
              ? {
                  inputTokens: metric.inputTokens,
                  outputTokens: metric.outputTokens,
                  totalTokens: metric.totalTokens,
                  source: metric.source,
                }
              : {
                  inputTokens: activeEstInput,
                  outputTokens: estOutput,
                  totalTokens: activeEstInput + estOutput,
                  source: 'minato_estimated',
                };
            const hadRecovery = Boolean(firstFailureDetail) || rotatedKeyIds.length > 0 || targetIdx > 0;
            const recovery: RecoveryAttemptTrace = {
              originalError: firstFailureDetail?.reason,
              originalErrorCategory: firstFailureDetail?.category,
              contextSentTokens: activeEstInput,
              contextAllowedTokens: lastContextAllowedTokens,
              retries: Math.max(0, attemptIndex - 1),
              keyRotations: rotatedKeyIds.length,
              rotatedKeyIds: [...rotatedKeyIds],
              alternativeProvidersTried: [...alternativeProvidersTried],
              recovered: hadRecovery,
              durationMs: Date.now() - askStartedAt,
            };
            return { provider, model: modelRef.model, response, usage, recovery };
          } catch (err: unknown) {
            const latencyMs = Date.now() - startedAt;
            const httpErr = err instanceof HttpProviderError ? err : null;
            const msg = err instanceof Error ? err.message : String(err);
            const isCtxOverflow = isContextOverflowError(err, httpErr?.status);

            // Controlled single retry with minimal compacted context before failing or penalizing
            if (isCtxOverflow && !contextRetryUsed && ctxAttempt === 0 && !disableInternalRetry) {
              contextRetryUsed = true;
              const recompacted = compactMessagesForBudget(
                activeMessages,
                { providerName: provider, modelId: modelRef.model, providerUrl: cfg.url },
                {
                  level: 'minimal',
                  hasTools: Boolean(options?.geminiOptions?.functionTools?.length),
                  // Fase 49: recorte con techo del límite declarado (TPM).
                  hardMaxInputTokens: resolveContextRetryBudget(msg, activeEstInput),
                }
              );
              if (
                recompacted.estimatedInputTokensAfter < activeEstInput ||
                recompacted.compactedComponents.length > 0
              ) {
                activeMessages = recompacted.messages;
                activeEstInput = recompacted.estimatedInputTokensAfter;
                if (activeMaxTokensOverride !== undefined) {
                  activeMaxTokensOverride = Math.min(
                    activeMaxTokensOverride,
                    clampCompletionTokens(provider, modelRef.model, activeEstInput, 2048, {
                      providerUrl: cfg.url,
                    })
                  );
                }
                lastContextAllowedTokens = recompacted.maxInputTokens;
                continue;
              }
            }

            const classified = this.keyPool.releaseLease(poolName, lease.keyId, {
              ok: false,
              latencyMs,
              error: err,
              httpStatus: httpErr?.status,
              headers: httpErr?.headers ?? telemetryRef.headers,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              modelId: modelRef.model,
            });
            if (signal?.aborted) throw err;
            const category = classified?.category || classifyAiError(msg, httpErr?.status);
            const isDailyLimit = Boolean(classified?.isDailyLimit);
            const hasOtherHealthyKey =
              !isDailyLimit &&
              (classified?.keyAction === 'rate_limited' ||
                classified?.keyAction === 'quota_exhausted' ||
                classified?.keyAction === 'invalid_key') &&
              this.keyPool.hasHealthyKey(poolName, cfg, { isKeyless, modelId: modelRef.model });
            const isRetiredOrGone =
              Boolean(classified?.isPermanentGone) ||
              httpErr?.status === 410 ||
              category === 'model_unavailable' ||
              /\bERR_MODEL_RETIRED\b/i.test(msg);
            if (isRetiredOrGone) {
              const retiredList = Array.from(
                new Set([...(telemetryRef.retiredModels || []), modelRef.model, effectiveModel])
              ).filter(Boolean);
              for (const retiredMdl of retiredList) {
                this.usageTracker?.markPermanentGone(
                  provider,
                  retiredMdl,
                  msg,
                  classified?.httpStatus || httpErr?.status || 410,
                  ownerUid
                );
              }
            } else if (!hasOtherHealthyKey) {
              this.usageTracker?.markCooldown(
                provider,
                modelRef.model,
                category,
                msg,
                ownerUid,
                classified?.retryAfterMs,
                isDailyLimit
              );
            }
            this.usageTracker?.recordUsage({
              ownerUid,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              agentName: options?.telemetry?.agentName,
              taskType: options?.telemetry?.taskType || 'chat',
              providerName: provider,
              modelId: modelRef.model,
              estimatedInputTokens: activeEstInput,
              estimatedOutputTokens: 0,
              latencyMs,
              ok: false,
              errorCategory: category,
              errorMessage: msg,
            });
            if (options?.telemetry?.role) {
              this.usageTracker?.recordOperationalOutcome(
                options.telemetry.role,
                provider,
                modelRef.model,
                false,
                latencyMs,
                category
              );
            }
            this.recordCredentialTelemetry({
              ownerUid,
              operation: 'provider_chat',
              providerName: provider,
              modelId: modelRef.model,
              status: 'failed',
              authStage: 'provider_inference',
              decryptOutcome: 'ok',
              authOutcome:
                httpErr?.status === 401 || httpErr?.status === 403 || category === 'invalid_key'
                  ? 'failed'
                  : 'blocked',
              httpStatus: httpErr?.status,
              rootCause: msg,
              originalError: msg,
              finalError: msg,
              category,
              latencyMs,
              retries: Math.max(0, attemptIndex - 1),
              keyRotations: rotatedKeyIds.length,
              contextSentTokens: activeEstInput,
              contextAllowedTokens: lastContextAllowedTokens,
              rotatedKeyIds,
              alternativeProvidersTried,
            });
            if (!firstFailureDetail) {
              firstFailureDetail = {
                provider,
                model: modelRef.model,
                category,
                reason: msg.slice(0, 220),
              };
            }
            lastSingleError = msg;
            lastSingleErrorObj = err;
            errors.push(`${provider} (${category}): ${msg}`);
            const isCtxOverflowFailure = isCtxOverflow || category === 'context_too_large';
            if (isCtxOverflowFailure && options?.allowProviderFallback && targetIdx + 1 < executionTargets.length) {
              const tail = executionTargets.slice(targetIdx + 1);
              const reordered = sortFallbackTargetsForOverflow(tail, (t) => {
                const tCfg = this.get(t.provider, ownerUid);
                const tModel = t.modelOverride?.trim() || tCfg?.model || '';
                return resolveModelContextSpec(t.provider, tModel, { providerUrl: tCfg?.url }).effectiveRequestWindow;
              });
              executionTargets.splice(targetIdx + 1, tail.length, ...reordered);
            }
            const shouldBreakProviderKeys =
              isDailyLimit ||
              isRetiredOrGone ||
              isCtxOverflowFailure ||
              classified?.keyAction === 'none' ||
              classified?.detailedCode === 'connection_error' ||
              (category === 'timeout' && Boolean(options?.geminiOptions?.functionTools?.length));
            if (shouldBreakProviderKeys) {
              breakProviderKeyLoop = true;
            } else if (classified?.keyAction === 'rate_limited' || classified?.keyAction === 'quota_exhausted') {
              pendingRateLimitWaitMs = classified.retryAfterMs ?? null;
              pendingHasAnotherHealthyKey = hasOtherHealthyKey;
              const maskedLabel = `${lease.candidate.label} (${maskApiKey(lease.candidate.key)})`;
              if (!rotatedKeyIds.includes(maskedLabel)) rotatedKeyIds.push(maskedLabel);
              // Per-key TPM/RPM/quota limit: DO NOT break the provider key loop so backup keys
              // in the same provider pool are tried BEFORE falling back to another provider.
              this.keyPool.recordEvent({
                type: 'key_rotated',
                providerName: provider,
                ownerUid,
                keyId: lease.keyId,
                message: `Rotación de clave en ${provider} por ${classified.detailedCode} (HTTP ${classified.httpStatus ?? httpErr?.status ?? 'n/a'}).`,
                runId: options?.telemetry?.runId,
                agentId: options?.telemetry?.agentId,
              });
            }
            break;
          }
        }
        if (breakProviderKeyLoop) {
          break;
        }
      }

      if (options?.allowProviderFallback && targetIdx + 1 < executionTargets.length) {
        const nextTarget = executionTargets[targetIdx + 1];
        this.keyPool.recordEvent({
          type: 'provider_fallback',
          providerName: provider,
          ownerUid,
          targetProvider: nextTarget.provider,
          message: `Fallback de proveedor: ${provider} -> ${nextTarget.provider} tras fallo o agotamiento del pool.`,
          runId: options?.telemetry?.runId,
          agentId: options?.telemetry?.agentId,
        });
      }
    }
    if (executionTargets.length === 1 && lastSingleError) {
      if (disableInternalRetry && lastSingleErrorObj instanceof Error) {
        throw lastSingleErrorObj;
      }
      throw new Error(lastSingleError);
    }
    throw new Error(`Todos los proveedores fallaron (reintento automático Fase 31, máx. ${MAX_FREE_RETRY_CANDIDATES} candidatos gratis de otro proveedor; probó y por qué):\n${errors.join('\n')}`);
  }

  async *askStream(
    messages: ChatMessageInput[],
    preferred?: string,
    signalOrOptions?:
      | AbortSignal
      | {
          signal?: AbortSignal;
          ownerUid?: string;
          modelOverride?: string;
          freeModeOnly?: boolean;
          allowPaid?: boolean;
          allowProviderFallback?: boolean;
          disableInternalRetry?: boolean;
          temperature?: number;
          candidateOrder?: Array<{ providerName: string; modelId?: string }>;
          geminiOptions?: GeminiInteractionsOptions;
          telemetry?: {
            runId?: string;
            agentId?: string;
            agentName?: string;
            taskType?: string;
            role?: AgentRole;
          };
        },
    maybeOptions?: {
      ownerUid?: string;
      modelOverride?: string;
      freeModeOnly?: boolean;
      allowPaid?: boolean;
      allowProviderFallback?: boolean;
      disableInternalRetry?: boolean;
          temperature?: number;
      candidateOrder?: Array<{ providerName: string; modelId?: string }>;
      geminiOptions?: GeminiInteractionsOptions;
      telemetry?: {
        runId?: string;
        agentId?: string;
        agentName?: string;
        taskType?: string;
        role?: AgentRole;
      };
    }
  ): AsyncGenerator<
    | { event: 'start'; provider: string; model: string }
    | {
        event: 'context_optimized';
        provider: string;
        model: string;
        estimatedTokensBefore: number;
        estimatedTokensAfter: number;
        maxInputTokens: number;
        compactedComponents: string[];
        retryPass?: boolean;
      }
    | {
        event: 'key_rotated';
        provider: string;
        model: string;
        keyId?: string;
        backupIndex: number;
        newKeyPreview: string;
        nonDestructive?: boolean;
      }
    | {
        event: 'provider_fallback';
        fromProvider: string;
        fromModel: string;
        toProvider: string;
        toModel: string;
        errorCategory: AiErrorCategory;
        reason: string;
        attempt: number;
      }
    | { event: 'chunk'; provider: string; model: string; delta: string }
    | {
        event: 'done';
        provider: string;
        model: string;
        response: string;
        usage?: TokenUsageBreakdown;
        recovery?: RecoveryAttemptTrace;
      }
  > {
    const isSignal =
      Boolean(signalOrOptions) &&
      typeof (signalOrOptions as AbortSignal).aborted === 'boolean' &&
      typeof (signalOrOptions as AbortSignal).addEventListener === 'function';
    const options = isSignal
      ? maybeOptions
      : maybeOptions || (signalOrOptions as Exclude<typeof signalOrOptions, AbortSignal>);
    const signal = isSignal
      ? (signalOrOptions as AbortSignal)
      : (signalOrOptions as { signal?: AbortSignal } | undefined)?.signal;
    const ownerUid = options?.ownerUid;

    const budgetCheck = this.keyPool.checkBudgetAllowance(0);
    if (!budgetCheck.allowed) {
      throw new Error(budgetCheck.reason || 'Presupuesto de resiliencia agotado.');
    }

    const freeModeOnly = Boolean(options?.freeModeOnly);
    const allowPaid = Boolean(options?.allowPaid);
    const disableInternalRetry = Boolean(options?.disableInternalRetry);
    const executionTargets = this.buildExecutionTargets(
      preferred,
      options?.modelOverride,
      Boolean(options?.allowProviderFallback),
      options?.candidateOrder,
      ownerUid,
      freeModeOnly,
      allowPaid
    );
    const estInput = estimateInputTokens(messages);
    const errors: string[] = [];
    const rotatedKeyIds: string[] = [];
    const alternativeProvidersTried: string[] = [];
    const streamStartedAt = Date.now();
    let lastSingleError = '';
    let lastSingleErrorObj: unknown = null;
    let lastFailedInfo: {
      provider: string;
      model: string;
      category: AiErrorCategory;
      reason: string;
    } | null = null;
    let attemptIndex = 0;
    let pendingRateLimitWaitMs: number | null = null;
    let pendingHasAnotherHealthyKey = false;
    let lastContextAllowedTokens = 0;

    for (let targetIdx = 0; targetIdx < executionTargets.length; targetIdx++) {
      const target = executionTargets[targetIdx];
      throwIfAborted(signal);
      const provider = target.provider;
      const cfg = this.get(provider, ownerUid);
      if (!cfg) continue;
      // Fase 53: mutable — la sonda Ollama puede cambiarlo al modelo instalado real.
      let effectiveModel = target.modelOverride?.trim() || cfg.model;

      const permGone = this.usageTracker?.getPermanentGone(provider, effectiveModel, ownerUid);
      if (permGone) {
        lastSingleError = permGone.reason;
        lastFailedInfo = {
          provider,
          model: effectiveModel,
          category: 'model_unavailable',
          reason: permGone.reason.slice(0, 180),
        };
        errors.push(`${provider}: ${permGone.reason}`);
        if (preferred && !options?.allowProviderFallback && executionTargets.length === 1) {
          throw new Error(permGone.reason);
        }
        continue;
      }

      try {
        this.checkFreeModeCompliance(provider, effectiveModel, freeModeOnly, allowPaid, ownerUid);
      } catch (guardErr: unknown) {
        const gMsg = guardErr instanceof Error ? guardErr.message : String(guardErr);
        lastSingleError = gMsg;
        errors.push(`${provider}: ${gMsg}`);
        if (preferred && !options?.allowProviderFallback) throw new Error(gMsg);
        continue;
      }

      const poolName = this.resolvePoolProviderName(provider, ownerUid);
      const isKeyless = this.isKeylessProvider(provider, cfg);
      const hasHealthyAlternative =
        Boolean(options?.allowProviderFallback && this.usageTracker) &&
        executionTargets.slice(targetIdx + 1).some((alt) => {
          const altCfg = this.get(alt.provider, ownerUid);
          if (!altCfg) return false;
          const altModel = alt.modelOverride?.trim() || altCfg.model;
          if (this.usageTracker!.getPermanentGone(alt.provider, altModel, ownerUid)) {
            return false;
          }
          try {
            this.checkFreeModeCompliance(alt.provider, altModel, freeModeOnly, allowPaid, ownerUid);
          } catch {
            return false;
          }
          const altPoolName = this.resolvePoolProviderName(alt.provider, ownerUid);
          const altHealthy = this.keyPool.hasHealthyKey(altPoolName, altCfg, {
            isKeyless: this.isKeylessProvider(alt.provider, altCfg),
            modelId: altModel,
          });
          return altHealthy && !this.usageTracker!.getCooldown(alt.provider, altModel, ownerUid);
        });
      const localKind = resolveAuthorizedLocalKind(provider, resolveProviderType(provider, cfg), cfg.url);
      const runtimeIsRemoteCloud = detectRuntimeEnvironment().isRemoteCloud;
      if (
        localKind &&
        isLocalLoopbackUrl(cfg.url) &&
        runtimeIsRemoteCloud &&
        !(localKind === 'lm_studio' && this.localBridge?.isConnectedForUser(ownerUid || 'local'))
      ) {
        const cloudMsg =
          localKind === 'ollama'
            ? `Proveedor local "${provider}" (Ollama en ${cfg.url}) no está accesible desde Cloud Run.`
            : buildCloudRunBridgeGuidance(provider);
        this.usageTracker?.markCooldown(provider, effectiveModel, 'connection_error', cloudMsg, ownerUid);
        lastSingleError = cloudMsg;
        lastFailedInfo = {
          provider,
          model: effectiveModel,
          category: 'connection_error',
          reason: cloudMsg.slice(0, 180),
        };
        errors.push(`${provider} (connection_error): ${cloudMsg}`);
        if (targetIdx > 0 || alternativeProvidersTried.length > 0) {
          alternativeProvidersTried.push(`${provider}/${effectiveModel}`);
        }
        if (preferred && !options?.allowProviderFallback && executionTargets.length === 1) {
          throw new Error(cloudMsg);
        }
        continue;
      }
      const existingLocalCooldown = localKind
        ? this.usageTracker?.getCooldown(provider, effectiveModel, ownerUid)
        : undefined;
      if (
        localKind &&
        !runtimeIsRemoteCloud &&
        !(options?.allowProviderFallback && existingLocalCooldown && hasHealthyAlternative)
      ) {
        // Fase 53: en Ollama la sonda /api/tags manda también sobre el
        // modelo: listo = se usa un modelo instalado real (nunca el
        // configurado si no está); apagado/sin modelos = no se finge
        // rescate y se declara con el mensaje honesto de la sonda.
        const ollamaProbe =
          localKind === 'ollama'
            ? await probeOllamaLocal(cfg.url, { configuredModel: effectiveModel })
            : null;
        if (ollamaProbe?.state === 'listo' && ollamaProbe.fallbackModel) {
          effectiveModel = ollamaProbe.fallbackModel;
        }
        const probe = ollamaProbe
          ? { reachable: ollamaProbe.state === 'listo', reason: ollamaProbe.messageEs }
          : await probeLocalProviderReachable(cfg.url, localKind);
        if (!probe.reachable) {
          const probeMsg =
            probe.reason || `Proveedor local "${provider}" (${localKind}) no está accesible.`;
          this.usageTracker?.markCooldown(provider, effectiveModel, 'connection_error', probeMsg, ownerUid);
          lastSingleError = probeMsg;
          lastFailedInfo = {
            provider,
            model: effectiveModel,
            category: 'connection_error',
            reason: probeMsg.slice(0, 180),
          };
          errors.push(`${provider} (connection_error): ${probeMsg}`);
          if (targetIdx > 0 || alternativeProvidersTried.length > 0) {
            alternativeProvidersTried.push(`${provider}/${effectiveModel}`);
          }
          if (preferred && !options?.allowProviderFallback && executionTargets.length === 1) {
            throw new Error(probeMsg);
          }
          continue;
        }
      }
      if (options?.allowProviderFallback && this.usageTracker) {
        const poolHealthy = this.keyPool.hasHealthyKey(poolName, cfg, {
          isKeyless,
          modelId: effectiveModel,
        });
        const modelCooldown = this.usageTracker.getCooldown(provider, effectiveModel, ownerUid);
        const quota = this.usageTracker.getRateLimitQuota?.(provider, ownerUid);
        const quotaExhausted = Boolean(
          quota &&
            ((quota.remainingRequests !== null && quota.remainingRequests <= 0) ||
              (quota.remainingTokens !== null && quota.remainingTokens < Math.max(150, estInput)))
        );
        if ((!poolHealthy || Boolean(modelCooldown) || quotaExhausted) && hasHealthyAlternative) {
          continue;
        }
      }

      const triedKeyIds = new Set<string>();
      const maxKeysToTry = Math.max(1, (cfg.key ? 1 : 0) + (cfg.backupKeys?.length || 0));
      const maxKeysLoop = disableInternalRetry ? 1 : maxKeysToTry;
      let sameProviderAttempts = 0;
      let prevKeyLabel = '';

      while (sameProviderAttempts < maxKeysLoop) {
        let lease = this.keyPool.selectAndAcquireKey(poolName, cfg, {
          isKeyless,
          excludeKeyIds: triedKeyIds,
          modelId: effectiveModel,
          allowTransientRetry: disableInternalRetry && maxKeysToTry === 1,
        });
        if (!lease && disableInternalRetry && maxKeysToTry > 1) {
          lease = this.keyPool.selectAndAcquireKey(poolName, cfg, {
            isKeyless,
            excludeKeyIds: triedKeyIds,
            modelId: effectiveModel,
            allowTransientRetry: true,
          });
        }
        if (!lease) {
          if (sameProviderAttempts === 0) {
            const hint = this.keyPool.getProviderCooldownHint(poolName, cfg);
            const reason = NO_KEYS_FOR_MODEL_MESSAGE;
            lastSingleError = reason;
            errors.push(`${provider}: ${reason}${hint?.reason ? ` (${hint.reason})` : ''}`);
          }
          break;
        }
        triedKeyIds.add(lease.keyId);
        sameProviderAttempts += 1;

        let activeMessages = messages;
        const preflight = compactMessagesForBudget(
          messages,
          { providerName: provider, modelId: effectiveModel, providerUrl: cfg.url },
          {
            level: 'normal',
            hasTools: Boolean(options?.geminiOptions?.functionTools?.length),
          }
        );
        if (preflight.optimized) {
          activeMessages = preflight.messages;
          yield {
            event: 'context_optimized',
            provider,
            model: effectiveModel,
            estimatedTokensBefore: preflight.estimatedInputTokensBefore,
            estimatedTokensAfter: preflight.estimatedInputTokensAfter,
            maxInputTokens: preflight.maxInputTokens,
            compactedComponents: preflight.compactedComponents,
          };
        }
        let activeEstInput = estimateMessagesTokens(activeMessages);
        let activeMaxTokensOverride: number | undefined = preflight.optimized
          ? clampCompletionTokens(provider, effectiveModel, activeEstInput, 4096, {
              providerUrl: cfg.url,
            })
          : undefined;
        lastContextAllowedTokens = preflight.maxInputTokens;
        let contextRetryUsed = false;
        let breakProviderKeyLoop = false;

        if (targetIdx > 0 && !alternativeProvidersTried.includes(`${provider}/${effectiveModel}`)) {
          alternativeProvidersTried.push(`${provider}/${effectiveModel}`);
        }

        for (let ctxAttempt = 0; ctxAttempt < 2; ctxAttempt++) {
          const chunks: string[] = [];
          const modelRef = { model: effectiveModel };
          const telemetryRef: CallTelemetryCapture = {
            onHeaders: (hdrs) => {
              telemetryRef.headers = normalizeHeadersRecord(hdrs);
              this.usageTracker?.recordRateLimitHeaders(provider, hdrs, ownerUid);
            },
          };
          const startedAt = Date.now();
          try {
            if (ctxAttempt === 0) {
              if (sameProviderAttempts > 1) {
                const preview = maskApiKey(lease.candidate.key);
                this.keyPool.recordEvent({
                  type: 'key_rotated',
                  providerName: provider,
                  ownerUid,
                  keyId: lease.keyId,
                  keyLabel: lease.candidate.label,
                  keyPreview: preview,
                  targetKeyPreview: preview,
                  message: `Rotación en stream (${provider}): ${prevKeyLabel || 'clave anterior'} -> ${lease.candidate.label} (${preview}).`,
                  runId: options?.telemetry?.runId,
                  agentId: options?.telemetry?.agentId,
                });
                yield {
                  event: 'key_rotated',
                  provider,
                  model: modelRef.model,
                  keyId: lease.keyId,
                  backupIndex: lease.candidate.backupIndex,
                  newKeyPreview: preview,
                  nonDestructive: true,
                };
              } else if (lastFailedInfo) {
                this.keyPool.recordEvent({
                  type: 'provider_fallback',
                  providerName: lastFailedInfo.provider,
                  ownerUid,
                  targetProvider: provider,
                  errorCategory: lastFailedInfo.category,
                  message: `Fallback stream: ${lastFailedInfo.provider} -> ${provider} (${lastFailedInfo.category}).`,
                  runId: options?.telemetry?.runId,
                  agentId: options?.telemetry?.agentId,
                });
                yield {
                  event: 'provider_fallback',
                  fromProvider: lastFailedInfo.provider,
                  fromModel: lastFailedInfo.model,
                  toProvider: provider,
                  toModel: modelRef.model,
                  errorCategory: lastFailedInfo.category,
                  reason: lastFailedInfo.reason,
                  attempt: attemptIndex,
                };
              }
              prevKeyLabel = lease.candidate.label;

              if (attemptIndex > 0 && !disableInternalRetry) {
                const waitMs =
                  pendingRateLimitWaitMs !== null || pendingHasAnotherHealthyKey
                    ? computeRateLimitWaitMs(
                        pendingRateLimitWaitMs,
                        attemptIndex,
                        pendingHasAnotherHealthyKey
                      )
                    : computeBackoffWithJitterMs(Math.min(4, attemptIndex - 1), 220, 2_000);
                pendingRateLimitWaitMs = null;
                pendingHasAnotherHealthyKey = false;
                await sleep(waitMs, signal);
              }
              attemptIndex += 1;
              yield { event: 'start', provider, model: modelRef.model };
            }

            for await (const delta of callProviderStream(
              provider,
              { ...cfg, model: effectiveModel, key: lease.candidate.key },
              activeMessages,
              signal,
              modelRef,
              freeModeOnly,
              telemetryRef,
              options?.geminiOptions,
              maxKeysToTry > 1,
              {
                localBridge: this.localBridge,
                ownerUid,
                maxTokensOverride: activeMaxTokensOverride,
                temperature: options?.temperature,
                skipSameProvider410Retry: Boolean(
                  disableInternalRetry ||
                    (options?.allowProviderFallback && executionTargets.length > 1)
                ),
                disableInternalRetry,
              }
            )) {
              if (delta) {
                chunks.push(delta);
                yield { event: 'chunk', provider, model: modelRef.model, delta };
              }
            }
            const fullText = chunks.join('');
            if (!fullText.trim()) {
              throw new Error('El proveedor devolvió una respuesta vacía.');
            }
            const latencyMs = Date.now() - startedAt;
            const estOutput = estimateTokensFromText(fullText);

            this.keyPool.releaseLease(poolName, lease.keyId, {
              ok: true,
              latencyMs,
              headers: telemetryRef.headers,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              modelId: modelRef.model,
            });

            const metric = this.usageTracker?.recordUsage({
              ownerUid,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              agentName: options?.telemetry?.agentName,
              taskType: options?.telemetry?.taskType || 'chat',
              providerName: provider,
              modelId: modelRef.model,
              reportedUsage: telemetryRef.usage,
              estimatedInputTokens: activeEstInput,
              estimatedOutputTokens: estOutput,
              latencyMs,
              ok: true,
            });
            const costEst = estimateModelCostUsd(
              provider,
              modelRef.model,
              metric?.inputTokens ?? activeEstInput,
              metric?.outputTokens ?? estOutput
            );
            this.keyPool.recordBudgetConsumption(costEst.usd);

            if (options?.telemetry?.role) {
              this.usageTracker?.recordOperationalOutcome(
                options.telemetry.role,
                provider,
                modelRef.model,
                true,
                latencyMs
              );
            }
            if (sameProviderAttempts > 1 || targetIdx > 0 || lastFailedInfo) {
              const fixDesc =
                sameProviderAttempts > 1
                  ? `Rotación de clave en stream de ${provider} (${lease.candidate.label})`
                  : `Fallback de stream (${lastFailedInfo?.provider || 'previo'} -> ${provider}/${modelRef.model})`;
              this.recordCredentialTelemetry({
                ownerUid,
                operation: 'provider_stream',
                providerName: provider,
                modelId: modelRef.model,
                status: 'recovered',
                authStage: 'provider_stream_inference',
                decryptOutcome: 'ok',
                authOutcome: 'ok',
                httpStatus: 200,
                recovered: true,
                originalError: lastFailedInfo?.reason,
                category: lastFailedInfo?.category,
                fixApplied: fixDesc,
                latencyMs,
                retries: Math.max(0, attemptIndex - 1),
                keyRotations: rotatedKeyIds.length,
                contextSentTokens: activeEstInput,
                contextAllowedTokens: lastContextAllowedTokens,
                rotatedKeyIds,
                alternativeProvidersTried,
              });
            }
            const usage: TokenUsageBreakdown = metric
              ? {
                  inputTokens: metric.inputTokens,
                  outputTokens: metric.outputTokens,
                  totalTokens: metric.totalTokens,
                  source: metric.source,
                }
              : {
                  inputTokens: activeEstInput,
                  outputTokens: estOutput,
                  totalTokens: activeEstInput + estOutput,
                  source: 'minato_estimated',
                };
            const hadRecovery = Boolean(lastFailedInfo) || rotatedKeyIds.length > 0 || targetIdx > 0;
            const recovery: RecoveryAttemptTrace = {
              originalError: lastFailedInfo?.reason,
              originalErrorCategory: lastFailedInfo?.category,
              contextSentTokens: activeEstInput,
              contextAllowedTokens: lastContextAllowedTokens,
              retries: Math.max(0, attemptIndex - 1),
              keyRotations: rotatedKeyIds.length,
              rotatedKeyIds: [...rotatedKeyIds],
              alternativeProvidersTried: [...alternativeProvidersTried],
              recovered: hadRecovery,
              durationMs: Date.now() - streamStartedAt,
            };
            yield {
              event: 'done',
              provider,
              model: modelRef.model,
              response: fullText,
              usage,
              recovery,
            };
            return;
          } catch (err: unknown) {
            const latencyMs = Date.now() - startedAt;
            const httpErr = err instanceof HttpProviderError ? err : null;
            const msg = err instanceof Error ? err.message : String(err);
            const isCtxOverflow = isContextOverflowError(err, httpErr?.status);

            if (
              isCtxOverflow &&
              !contextRetryUsed &&
              ctxAttempt === 0 &&
              chunks.length === 0 &&
              !disableInternalRetry
            ) {
              contextRetryUsed = true;
              const recompacted = compactMessagesForBudget(
                activeMessages,
                { providerName: provider, modelId: modelRef.model, providerUrl: cfg.url },
                {
                  level: 'minimal',
                  hasTools: Boolean(options?.geminiOptions?.functionTools?.length),
                  // Fase 49: recorte con techo del límite declarado (TPM).
                  hardMaxInputTokens: resolveContextRetryBudget(msg, activeEstInput),
                }
              );
              if (
                recompacted.estimatedInputTokensAfter < activeEstInput ||
                recompacted.compactedComponents.length > 0
              ) {
                activeMessages = recompacted.messages;
                activeEstInput = recompacted.estimatedInputTokensAfter;
                if (activeMaxTokensOverride !== undefined) {
                  activeMaxTokensOverride = Math.min(
                    activeMaxTokensOverride,
                    clampCompletionTokens(provider, modelRef.model, activeEstInput, 2048, {
                      providerUrl: cfg.url,
                    })
                  );
                }
                lastContextAllowedTokens = recompacted.maxInputTokens;
                yield {
                  event: 'context_optimized',
                  provider,
                  model: modelRef.model,
                  estimatedTokensBefore: recompacted.estimatedInputTokensBefore,
                  estimatedTokensAfter: recompacted.estimatedInputTokensAfter,
                  maxInputTokens: recompacted.maxInputTokens,
                  compactedComponents: recompacted.compactedComponents,
                  retryPass: true,
                };
                continue;
              }
            }

            const classified = this.keyPool.releaseLease(poolName, lease.keyId, {
              ok: false,
              latencyMs,
              error: err,
              httpStatus: httpErr?.status,
              headers: httpErr?.headers ?? telemetryRef.headers,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              modelId: modelRef.model,
            });
            if (signal?.aborted) throw err;
            const category = classified?.category || classifyAiError(msg, httpErr?.status);
            const isDailyLimit = Boolean(classified?.isDailyLimit);
            const hasOtherHealthyKey =
              !isDailyLimit &&
              (classified?.keyAction === 'rate_limited' ||
                classified?.keyAction === 'quota_exhausted' ||
                classified?.keyAction === 'invalid_key') &&
              this.keyPool.hasHealthyKey(poolName, cfg, { isKeyless, modelId: modelRef.model });
            const isRetiredOrGone =
              Boolean(classified?.isPermanentGone) ||
              httpErr?.status === 410 ||
              category === 'model_unavailable' ||
              /\bERR_MODEL_RETIRED\b/i.test(msg);
            if (isRetiredOrGone) {
              const retiredList = Array.from(
                new Set([...(telemetryRef.retiredModels || []), modelRef.model, effectiveModel])
              ).filter(Boolean);
              for (const retiredMdl of retiredList) {
                this.usageTracker?.markPermanentGone(
                  provider,
                  retiredMdl,
                  msg,
                  classified?.httpStatus || httpErr?.status || 410,
                  ownerUid
                );
              }
            } else if (!hasOtherHealthyKey) {
              this.usageTracker?.markCooldown(
                provider,
                modelRef.model,
                category,
                msg,
                ownerUid,
                classified?.retryAfterMs,
                isDailyLimit
              );
            }
            this.usageTracker?.recordUsage({
              ownerUid,
              runId: options?.telemetry?.runId,
              agentId: options?.telemetry?.agentId,
              agentName: options?.telemetry?.agentName,
              taskType: options?.telemetry?.taskType || 'chat',
              providerName: provider,
              modelId: modelRef.model,
              estimatedInputTokens: activeEstInput,
              estimatedOutputTokens: estimateTokensFromText(chunks.join('')),
              latencyMs,
              ok: false,
              errorCategory: category,
              errorMessage: msg,
            });
            if (options?.telemetry?.role) {
              this.usageTracker?.recordOperationalOutcome(
                options.telemetry.role,
                provider,
                modelRef.model,
                false,
                latencyMs,
                category
              );
            }
            this.recordCredentialTelemetry({
              ownerUid,
              operation: 'provider_stream',
              providerName: provider,
              modelId: modelRef.model,
              status: 'failed',
              authStage: 'provider_stream_inference',
              decryptOutcome: 'ok',
              authOutcome:
                httpErr?.status === 401 || httpErr?.status === 403 || category === 'invalid_key'
                  ? 'failed'
                  : 'blocked',
              httpStatus: httpErr?.status,
              rootCause: msg,
              originalError: msg,
              finalError: msg,
              category,
              latencyMs,
              retries: Math.max(0, attemptIndex - 1),
              keyRotations: rotatedKeyIds.length,
              contextSentTokens: activeEstInput,
              contextAllowedTokens: lastContextAllowedTokens,
              rotatedKeyIds,
              alternativeProvidersTried,
            });
            lastSingleError = msg;
            lastSingleErrorObj = err;
            lastFailedInfo = {
              provider,
              model: modelRef.model,
              category,
              reason: msg.slice(0, 180),
            };
            errors.push(`${provider} (${category}): ${msg}`);
            const isCtxOverflowFailure = isCtxOverflow || category === 'context_too_large';
            if (isCtxOverflowFailure && options?.allowProviderFallback && targetIdx + 1 < executionTargets.length) {
              const tail = executionTargets.slice(targetIdx + 1);
              const reordered = sortFallbackTargetsForOverflow(tail, (t) => {
                const tCfg = this.get(t.provider, ownerUid);
                const tModel = t.modelOverride?.trim() || tCfg?.model || '';
                return resolveModelContextSpec(t.provider, tModel, { providerUrl: tCfg?.url }).effectiveRequestWindow;
              });
              executionTargets.splice(targetIdx + 1, tail.length, ...reordered);
            }
            const shouldBreakProviderKeys =
              isDailyLimit ||
              isRetiredOrGone ||
              chunks.length > 0 ||
              isCtxOverflowFailure ||
              classified?.keyAction === 'none' ||
              classified?.detailedCode === 'connection_error' ||
              (category === 'timeout' && Boolean(options?.geminiOptions?.functionTools?.length));
            if (shouldBreakProviderKeys) {
              breakProviderKeyLoop = true;
            } else if (classified?.keyAction === 'rate_limited' || classified?.keyAction === 'quota_exhausted') {
              pendingRateLimitWaitMs = classified.retryAfterMs ?? null;
              pendingHasAnotherHealthyKey = hasOtherHealthyKey;
              const maskedLabel = `${lease.candidate.label} (${maskApiKey(lease.candidate.key)})`;
              if (!rotatedKeyIds.includes(maskedLabel)) rotatedKeyIds.push(maskedLabel);
              this.keyPool.recordEvent({
                type: 'key_rotated',
                providerName: provider,
                ownerUid,
                keyId: lease.keyId,
                message: `Rotación de clave en stream de ${provider} por ${classified.detailedCode} (HTTP ${classified.httpStatus ?? httpErr?.status ?? 'n/a'}).`,
                runId: options?.telemetry?.runId,
                agentId: options?.telemetry?.agentId,
              });
            }
            break;
          }
        }
        if (breakProviderKeyLoop) {
          break;
        }
      }
    }
    if (executionTargets.length === 1 && lastSingleError) {
      if (disableInternalRetry && lastSingleErrorObj instanceof Error) {
        throw lastSingleErrorObj;
      }
      throw new Error(lastSingleError);
    }
    throw new Error(`Todos los proveedores fallaron (reintento automático Fase 31, máx. ${MAX_FREE_RETRY_CANDIDATES} candidatos gratis de otro proveedor; probó y por qué):\n${errors.join('\n')}`);
  }}
