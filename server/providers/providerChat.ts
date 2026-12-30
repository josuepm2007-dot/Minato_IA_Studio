// Proveedores: ejecución de chat/stream contra el proveedor elegido y cola Pollinations.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import { clampCompletionTokens, estimateMessagesTokens, isContextOverflowError } from '../contextBudgetManager.ts';
import type { ChatMessageInput, ProviderConfig } from '../types.ts';
import type { LocalLmBridgeManager } from '../localBridge.ts';
import { buildCloudRunBridgeGuidance, canProviderUseLoopback, detectRuntimeEnvironment, normalizeLmStudioEndpoint, resolveAuthorizedLocalKind, validateLocalProviderUrl } from '../localProviderPolicy.ts';
import { assertSafeOutboundUrl, isLocalLoopbackUrl } from '../netGuard.ts';
import { HttpProviderError, createLinkedController, fetchWithTimeout, formatAuthError, formatGenericProviderHttpError, formatOpenAICompatibleHttpError, isBillingOrBalanceDetail, isSharedUpstreamFreePoolError, isTransientHighDemandError, isUpstreamServiceOverloadedError, resolveOpenAICompatibleChatUrl, sleep, throwIfAborted } from './errors.ts';
import { CallTelemetryCapture, GeminiInteractionsOptions, buildGeminiFallbackModels, callGeminiInteractionsChat, formatGeminiError, isGeminiModelUnavailableError, isInteractionsModelName, isInteractionsOnlyError, isZeroLimitFreeTierMessage, shouldUseGeminiInteractions, streamGeminiInteractions, toAnthropicMessages, toOllamaMessages, toOpenAIMessages } from './gemini.ts';
import { isKeyOptionalRemoteUrl, resolveProviderType, sanitizeApiKey } from './presets.ts';
import { noteSubstitute, type ResolvedModelRef } from './substituteCause.ts';
import { assertProviderEndpointActive, assertUsableApiKey, buildGeminiSdkArgs, createGeminiClient, detectPollinationsBalanceError, iterateLines, migrateDeprecatedProviderUrl, readUpstreamJson, readWithIdleTimeout } from './transport.ts';

export function getSameProviderFallbackModel(
  url: string,
  currentModel: string,
  triedModels: Set<string>,
  freeModeOnly = false
): string | null {
  const lowerUrl = String(url || '').toLowerCase();
  let pool: string[] = [];
  if (lowerUrl.includes('groq.com')) {
    pool = [
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'llama-3.1-8b-instant',
    ];
  } else if (lowerUrl.includes('openrouter.ai')) {
    pool = ['openrouter/free'];
  } else if (lowerUrl.includes('nvidia.com')) {
    pool = [
      'nvidia/llama-3.3-nemotron-super-49b-v1.5',
      'qwen/qwen2.5-coder-32b-instruct',
      'deepseek-ai/deepseek-r1-distill-llama-70b',
      'mistralai/mistral-large-2-instruct',
    ];
  } else if (lowerUrl.includes('sambanova.ai') && !freeModeOnly) {
    pool = ['GLM-5.3', 'Meta-Llama-3.3-70B-Instruct'];
  } else if (
    (lowerUrl.includes('siliconflow.com') || lowerUrl.includes('siliconflow.cn')) &&
    !freeModeOnly
  ) {
    pool = ['Qwen/Qwen3-8B', 'Qwen/Qwen2.5-7B-Instruct'];
  } else if (lowerUrl.includes('mistral.ai') && !freeModeOnly) {
    pool = ['mistral-small-latest', 'mistral-medium-latest'];
  } else if (lowerUrl.includes('cerebras.ai') && !freeModeOnly) {
    pool = ['gpt-oss-120b', 'llama3.1-8b'];
  } else if (lowerUrl.includes('gen.pollinations.ai')) {
    pool = ['openai', 'openai-fast', 'mistral'];
  }

  for (const candidate of pool) {
    if (candidate !== currentModel && !triedModels.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function isModelCapacityOrRateError(status: number, detail: string): boolean {
  if (isContextOverflowError(detail, status) && status !== 429) {
    return false;
  }
  if (isBillingOrBalanceDetail(detail) || isUpstreamServiceOverloadedError(detail, status)) {
    return false;
  }
  const lower = String(detail || '').toLowerCase();
  return (
    status === 429 ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('tokens per minute')
  );
}

export function isVitestOrTestEnv(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

export function isPollinationsFreeLimitResponse(
  status: number,
  url: string,
  detail: string
): boolean {
  if (!url.toLowerCase().includes('pollinations.ai')) return false;
  const lower = String(detail || '').toLowerCase();
  return (
    (status === 402 || status === 429) &&
    (lower.includes('free_limit') || lower.includes('free limit reached'))
  );
}

export function parsePollinationsRetryAfterMs(detail: string): number {
  const match = String(detail || '').match(/retry after\s+(\d+)\s*s/i);
  const seconds = match ? Number(match[1]) : 45;
  return Math.max(3_000, Math.min(50_000, (seconds + 2) * 1000));
}

export let pollinationsKeylessQueue: Promise<void> = Promise.resolve();
export let pollinationsKeylessCooldownUntil = 0;

export function notePollinationsKeylessRateLimit(waitMs: number): void {
  const nextAt = Date.now() + Math.max(1_000, waitMs);
  if (nextAt > pollinationsKeylessCooldownUntil) {
    pollinationsKeylessCooldownUntil = nextAt;
  }
}

export async function acquirePollinationsKeylessSlot(
  signal?: AbortSignal
): Promise<() => void> {
  if (isVitestOrTestEnv()) {
    return () => {};
  }
  let releaseCurrent!: () => void;
  const nextTail = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const prevTail = pollinationsKeylessQueue;
  pollinationsKeylessQueue = prevTail.then(() => nextTail, () => nextTail);

  try {
    await prevTail;
    throwIfAborted(signal);
    const waitRemaining = pollinationsKeylessCooldownUntil - Date.now();
    if (waitRemaining > 0) {
      await sleep(Math.min(50_000, waitRemaining), signal);
    }
    return () => releaseCurrent();
  } catch (err) {
    releaseCurrent();
    throw err;
  }
}


export async function callProviderChat(
  name: string,
  config: ProviderConfig,
  messages: ChatMessageInput[],
  externalSignal?: AbortSignal,
  resolvedModelRef?: ResolvedModelRef,
  freeModeOnly = false,
  telemetryRef?: CallTelemetryCapture,
  geminiOptions?: GeminiInteractionsOptions,
  preferKeyRotationOn429 = false,
  bridgeCtx?: {
    localBridge?: LocalLmBridgeManager | null;
    ownerUid?: string;
    maxTokensOverride?: number;
    temperature?: number;
    skipSameProvider410Retry?: boolean;
    disableInternalRetry?: boolean;
  }
): Promise<string> {
  if (resolvedModelRef) {
    resolvedModelRef.model = config.model;
    resolvedModelRef.requestedModel = config.model;
    resolvedModelRef.substituteCause = undefined;
  }
  throwIfAborted(externalSignal);
  const ptype = resolveProviderType(name, config);
  const effectiveConfigUrl = migrateDeprecatedProviderUrl(config.url);
  assertProviderEndpointActive(effectiveConfigUrl);
  const allowLocalLoopback = canProviderUseLoopback(name, ptype, effectiveConfigUrl);
  const localKind = resolveAuthorizedLocalKind(name, ptype, effectiveConfigUrl);
  if (localKind) {
    validateLocalProviderUrl(effectiveConfigUrl, localKind);
  }
  const cleanKey = sanitizeApiKey(config.key);

  // Cloud Run / remote runtime handling for LM Studio via authenticated local bridge
  const runtimeEnv = detectRuntimeEnvironment();
  if (ptype === 'lm_studio' && runtimeEnv.isRemoteCloud) {
    const uid = bridgeCtx?.ownerUid || 'local';
    if (bridgeCtx?.localBridge?.isConnectedForUser(uid)) {
      const bridgeRes = await bridgeCtx.localBridge.requestChat(
        uid,
        {
          model: config.model,
          messages: toOpenAIMessages(messages),
          stream: false,
        },
        cleanKey || undefined,
        60_000,
        externalSignal
      );
      if (bridgeRes.status < 200 || bridgeRes.status >= 300) {
        throw new HttpProviderError(
          `LM Studio (vía puente local) devolvió HTTP ${bridgeRes.status}: ${JSON.stringify(bridgeRes.body).slice(0, 240)}`,
          bridgeRes.status
        );
      }
      const data = bridgeRes.body as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data?.choices?.[0]?.message?.content || '';
      if (!text.trim()) {
        throw new Error('LM Studio (vía puente local) devolvió una respuesta vacía.');
      }
      return text;
    }
    throw new Error(buildCloudRunBridgeGuidance(name));
  }
  if (ptype === 'ollama' && isLocalLoopbackUrl(effectiveConfigUrl) && runtimeEnv.isRemoteCloud) {
    throw new Error(
      `Proveedor local "${name}" (${effectiveConfigUrl}) no es accesible desde Cloud Run. Usa un proveedor en la nube o ejecuta MINATO en local.`
    );
  }

  let validatedUrl = await assertSafeOutboundUrl(
    ptype === 'lm_studio' ? normalizeLmStudioEndpoint(effectiveConfigUrl, 'chat') : effectiveConfigUrl,
    allowLocalLoopback
  );

  assertUsableApiKey(name, cleanKey, validatedUrl, ptype);

  if (ptype === 'gemini') {
    const ai = createGeminiClient(cleanKey, validatedUrl);
    if (shouldUseGeminiInteractions(config.model, geminiOptions)) {
      try {
        return await readWithIdleTimeout(
          callGeminiInteractionsChat(
            ai,
            config.model,
            messages,
            geminiOptions,
            telemetryRef
          ),
          45_000,
          externalSignal
        );
      } catch (err: unknown) {
        if (isInteractionsModelName(config.model)) {
          throw formatGeminiError(err, config.model, name);
        }
        // If Interactions API is unavailable/rejected for a standard model, fall back to generateContent cleanly
      }
    }
    const cleanPrimaryModel = config.model.replace(/^models\//, '').toLowerCase();
    const isHeavyGeminiModel =
      cleanPrimaryModel.includes('pro') || cleanPrimaryModel.includes('hydrogen');
    const primaryTimeoutMs = isHeavyGeminiModel ? 55_000 : 38_000;
    const { controller, timedOut, cleanup } = createLinkedController(
      primaryTimeoutMs,
      externalSignal
    );
    try {
      const response = await ai.models.generateContent(
        buildGeminiSdkArgs(config.model, messages, controller.signal)
      );
      if (telemetryRef && response.usageMetadata) {
        const meta = response.usageMetadata as {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
          cachedContentTokenCount?: number;
          totalTokenCount?: number;
        };
        telemetryRef.usage = {
          inputTokens: meta.promptTokenCount,
          outputTokens: meta.candidatesTokenCount,
          reasoningTokens: meta.thoughtsTokenCount,
          cachedTokens: meta.cachedContentTokenCount,
          totalTokens: meta.totalTokenCount,
        };
      }
      const text = response.text || '';
      if (!text.trim()) throw new Error('Gemini devolvió una respuesta vacía.');
      return text;
    } catch (err: unknown) {
      throwIfAborted(externalSignal);
      const errMsg = timedOut()
        ? `Tiempo de espera agotado en Gemini (${Math.round(primaryTimeoutMs / 1000)}s).`
        : err instanceof Error
          ? err.message
          : String(err);
      const lowerErrMsg = errMsg.toLowerCase();
      const cleanModel = config.model.replace(/^models\//, '');
      const shouldFallback =
        timedOut() ||
        lowerErrMsg.includes('tiempo de espera') ||
        lowerErrMsg.includes('timeout') ||
        isGeminiModelUnavailableError(errMsg) ||
        isTransientHighDemandError(errMsg) ||
        isZeroLimitFreeTierMessage(errMsg) ||
        errMsg.includes('429') ||
        errMsg.includes('RESOURCE_EXHAUSTED') ||
        cleanModel.toLowerCase().includes('nano-banana');
      if (shouldFallback) {
        const fallbackCandidates = buildGeminiFallbackModels(cleanModel, errMsg);
        let lastFallbackErr: unknown = timedOut() ? new Error(errMsg) : err;
        let lastFallbackModel = cleanModel;
        for (const fbModel of fallbackCandidates) {
          throwIfAborted(externalSignal);
          if (isTransientHighDemandError(errMsg)) {
            await sleep(500, externalSignal);
          }
          const { controller: fbCtrl, timedOut: fbTimedOut, cleanup: fbClean } = createLinkedController(
            45_000,
            externalSignal
          );
          try {
            const fallbackRes = await ai.models.generateContent(
              buildGeminiSdkArgs(fbModel, messages, fbCtrl.signal)
            );
            const fallbackText = fallbackRes.text || '';
            if (fallbackText.trim()) {
              // Fase 19.5: la causa del pedido no se pierde.
              noteSubstitute(resolvedModelRef, config.model, errMsg);
              if (resolvedModelRef) resolvedModelRef.model = fbModel;
              if (telemetryRef && fallbackRes.usageMetadata) {
                telemetryRef.usage = {
                  inputTokens: fallbackRes.usageMetadata.promptTokenCount,
                  outputTokens: fallbackRes.usageMetadata.candidatesTokenCount,
                  totalTokens: fallbackRes.usageMetadata.totalTokenCount,
                };
              }
              return fallbackText;
            }
          } catch (fallbackErr: unknown) {
            throwIfAborted(externalSignal);
            const normalizedFbErr = fbTimedOut()
              ? new Error('Tiempo de espera agotado en Gemini (45s).')
              : fallbackErr;
            lastFallbackErr = normalizedFbErr;
            lastFallbackModel = fbModel;
            const fbMsg =
              normalizedFbErr instanceof Error
                ? normalizedFbErr.message
                : String(normalizedFbErr);
            if (
              fbTimedOut() ||
              isGeminiModelUnavailableError(fbMsg) ||
              isTransientHighDemandError(fbMsg) ||
              isZeroLimitFreeTierMessage(fbMsg) ||
              fbMsg.includes('429') ||
              fbMsg.includes('RESOURCE_EXHAUSTED')
            ) {
              continue;
            }
            throw formatGeminiError(normalizedFbErr, fbModel, name);
          } finally {
            fbClean();
          }
        }
        if (lastFallbackErr !== err) {
          throw formatGeminiError(lastFallbackErr, lastFallbackModel, name);
        }
      }
      if (isInteractionsOnlyError(err)) {
        try {
          return await readWithIdleTimeout(
            callGeminiInteractionsChat(ai, config.model, messages),
            30_000,
            externalSignal
          );
        } catch (interErr: unknown) {
          throw formatGeminiError(interErr, config.model, name);
        }
      }
      throw formatGeminiError(err, config.model, name);
    } finally {
      cleanup();
    }
  }

  if (ptype === 'anthropic') {
    const { systemTexts, filtered } = toAnthropicMessages(messages);
    const estAntInput = estimateMessagesTokens(messages);
    const payload: Record<string, unknown> = {
      model: config.model,
      max_tokens: clampCompletionTokens(name, config.model, estAntInput, 4096, {
        providerUrl: validatedUrl,
      }),
      messages: filtered.length ? filtered : [{ role: 'user', content: '' }],
    };
    if (systemTexts.length > 0) {
      payload.system = systemTexts.join('\n\n');
    }
    const maxAttempts = bridgeCtx?.disableInternalRetry ? 1 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await fetchWithTimeout(
        validatedUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(payload),
        },
        28_000,
        externalSignal
      );
      telemetryRef?.onHeaders?.(res.headers);
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        if (res.status === 401 || res.status === 403) {
          throw new HttpProviderError(
            formatAuthError(res.status, detail, name, validatedUrl),
            res.status,
            res.headers
          );
        }
        if (
          (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) &&
          attempt + 1 < maxAttempts
        ) {
          await sleep(750, externalSignal);
          continue;
        }
        throw new HttpProviderError(
          formatGenericProviderHttpError(res.status, detail, validatedUrl, name || 'Anthropic'),
          res.status,
          res.headers
        );
      }
      const json = await readUpstreamJson<{
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      }>(res, name);
      if (telemetryRef && json.usage) {
        const inp = json.usage.input_tokens ?? 0;
        const out = json.usage.output_tokens ?? 0;
        if (inp > 0 || out > 0) {
          telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
        }
      }
      const text = (json.content || [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');
      if (!text.trim()) throw new Error('Anthropic devolvió una respuesta vacía.');
      return text;
    }
  }

  if (ptype === 'ollama') {
    const res = await fetchWithTimeout(
      validatedUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          messages: toOllamaMessages(messages),
          stream: false,
        }),
      },
      90_000,
      externalSignal,
      allowLocalLoopback
    );
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      throw new HttpProviderError(
        formatGenericProviderHttpError(res.status, detail, validatedUrl, 'Ollama'),
        res.status,
        res.headers
      );
    }
    const json = await readUpstreamJson<{
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    }>(
      res,
      name
    );
    if (telemetryRef && (json.prompt_eval_count || json.eval_count)) {
      const inp = json.prompt_eval_count ?? 0;
      const out = json.eval_count ?? 0;
      telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
    }
    const text = json.message?.content || '';
    if (!text.trim()) throw new Error('Ollama devolvió una respuesta vacía.');
    return text;
  }

  // openai_compatible (with automatic retry/fallback on transient 502/503/504, OpenRouter :free 429, and NVIDIA/reasoning params)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  } else if (!isLocalLoopbackUrl(validatedUrl) && !isKeyOptionalRemoteUrl(validatedUrl)) {
    throw new Error(`Configuración incompleta: ${name} requiere cabecera Authorization Bearer.`);
  }
  const lowerUrl = validatedUrl.toLowerCase();
  const isGroq = lowerUrl.includes('groq.com');
  const isOpenRouter = lowerUrl.includes('openrouter.ai');
  const isMistral = lowerUrl.includes('mistral.ai');
  const isCohere = lowerUrl.includes('cohere.ai');
  const isPollinations = lowerUrl.includes('pollinations.ai');
  const isNvidia = lowerUrl.includes('nvidia.com');
  let activeModel = config.model;
  const triedModels = new Set<string>([activeModel]);
  let omitReasoningBudget = false;
  const maxAttempts = bridgeCtx?.disableInternalRetry ? 1 : 4;

  // When M-005/ProviderExecutionBridge disables internal retries (single HTTP attempt per invocation),
  // keyless Pollinations cannot authenticate against gen.pollinations.ai (HTTP 401). Route directly
  // to the keyless text.pollinations.ai/openai endpoint so the single attempt executes cleanly.
  if (
    bridgeCtx?.disableInternalRetry &&
    !cleanKey &&
    isPollinations &&
    lowerUrl.includes('gen.pollinations.ai')
  ) {
    validatedUrl = await assertSafeOutboundUrl(
      'https://text.pollinations.ai/openai',
      false
    );
    if (activeModel !== 'openai' && activeModel !== 'openai-fast') {
      activeModel = 'openai';
      triedModels.add(activeModel);
    }
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    throwIfAborted(externalSignal);
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
    const isReasoning = /reasoning|deepseek-r1|qwq|gpt-oss/i.test(activeModel);
    const bodyObj: Record<string, unknown> = {
      model: activeModel,
      messages: toOpenAIMessages(messages),
    };
    const estReqInputTokens = estimateMessagesTokens(messages);
    if (typeof bridgeCtx?.maxTokensOverride === 'number' && bridgeCtx.maxTokensOverride > 0) {
      bodyObj.max_tokens = Math.max(
        128,
        Math.min(
          Math.round(bridgeCtx.maxTokensOverride),
          clampCompletionTokens(name, activeModel, estReqInputTokens, Math.round(bridgeCtx.maxTokensOverride), {
            providerUrl: validatedUrl,
          })
        )
      );
    } else if (isNvidia || isReasoning) {
      bodyObj.max_tokens = clampCompletionTokens(
        name,
        activeModel,
        estReqInputTokens,
        16384,
        { providerUrl: validatedUrl }
      );
    }
    // Fase 32: temperatura por rol del agente (ejecutores 0-0.1).
    if (typeof bridgeCtx?.temperature === 'number') {
      bodyObj.temperature = bridgeCtx.temperature;
    }
    if (isNvidia && /reasoning/i.test(activeModel)) {
      bodyObj.temperature = 0.6;
      bodyObj.top_p = 0.95;
      if (!omitReasoningBudget) {
        const clampedOut = Number(bodyObj.max_tokens || 4096);
        bodyObj.reasoning_budget = Math.min(4096, Math.max(512, Math.floor(clampedOut * 0.5)));
      }
    }
    const timeoutMs = isNvidia || isReasoning || isPollinations ? 60_000 : 28_000;
    const requestUrl = resolveOpenAICompatibleChatUrl(validatedUrl);
    const releasePolliSlot =
      isPollinations && !cleanKey
        ? await acquirePollinationsKeylessSlot(externalSignal)
        : () => {};
    let res: Response;
    try {
      res = await fetchWithTimeout(
        requestUrl,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj),
        },
        timeoutMs,
        externalSignal,
        allowLocalLoopback
      );
    } finally {
      releasePolliSlot();
    }
    telemetryRef?.onHeaders?.(res.headers);
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      const lowerDetail = detail.toLowerCase();
      if (
        !cleanKey &&
        isPollinations &&
        requestUrl.toLowerCase().includes('gen.pollinations.ai') &&
        !isContextOverflowError(detail, res.status) &&
        (res.status === 400 ||
          res.status === 401 ||
          res.status === 403 ||
          res.status === 404) &&
        attempt + 1 < maxAttempts
      ) {
        validatedUrl = await assertSafeOutboundUrl(
          'https://text.pollinations.ai/openai',
          false
        );
        if (activeModel !== 'openai' && activeModel !== 'openai-fast') {
          noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
          activeModel = 'openai';
          triedModels.add(activeModel);
        }
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        continue;
      }
      if (
        !cleanKey &&
        isPollinationsFreeLimitResponse(res.status, requestUrl, detail)
      ) {
        const waitMs = parsePollinationsRetryAfterMs(detail);
        notePollinationsKeylessRateLimit(waitMs);
        if (!isVitestOrTestEnv() && attempt + 1 < maxAttempts) {
          validatedUrl = await assertSafeOutboundUrl(
            'https://text.pollinations.ai/openai',
            false
          );
          if (activeModel !== 'openai-fast' && activeModel !== 'openai') {
            noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
            activeModel = 'openai-fast';
          }
          if (resolvedModelRef) resolvedModelRef.model = activeModel;
          await sleep(waitMs, externalSignal);
          continue;
        }
      }
      if (res.status === 401 || res.status === 403) {
        throw new HttpProviderError(
          formatAuthError(res.status, detail, name, requestUrl),
          res.status,
          res.headers
        );
      }
      if (
        res.status === 400 &&
        !omitReasoningBudget &&
        lowerDetail.includes('reasoning_budget') &&
        attempt + 1 < maxAttempts
      ) {
        omitReasoningBudget = true;
        continue;
      }
      const isUpstreamOverloaded429 = isUpstreamServiceOverloadedError(detail, res.status);
      const isTransientStatus =
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504 ||
        isUpstreamOverloaded429;
      const isSharedFree429 =
        isOpenRouter &&
        res.status === 429 &&
        isSharedUpstreamFreePoolError(detail);
      const isMistralInvalidModel =
        isMistral &&
        res.status === 400 &&
        activeModel !== 'mistral-small-latest' &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model'));

      if (isMistralInvalidModel && attempt + 1 < maxAttempts) {
        noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
        activeModel = 'mistral-small-latest';
        triedModels.add(activeModel);
        continue;
      }
      const isCohereInvalidModel =
        isCohere &&
        res.status === 400 &&
        activeModel !== 'command-a-03-2025' &&
        (lowerDetail.includes('is not compatible with this api') ||
          lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model') ||
          lowerDetail.includes('model_not_found'));

      if (isCohereInvalidModel && attempt + 1 < maxAttempts) {
        noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
        activeModel = 'command-a-03-2025';
        triedModels.add(activeModel);
        continue;
      }
      const isPollinationsInvalidModel =
        isPollinations &&
        res.status === 400 &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model') ||
          lowerDetail.includes('requested model is not available'));

      if (
        isPollinationsInvalidModel &&
        !lowerDetail.includes(':classic') &&
        !triedModels.has('openai') &&
        attempt + 1 < maxAttempts
      ) {
        noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
        activeModel = 'openai';
        triedModels.add(activeModel);
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        if (!isVitestOrTestEnv()) {
          await sleep(650, externalSignal);
        }
        continue;
      }
      const isGroqInvalidModel =
        isGroq &&
        (res.status === 400 || res.status === 404) &&
        (lowerDetail.includes('model_not_found') ||
          lowerDetail.includes('model_decommissioned') ||
          lowerDetail.includes('does not exist') ||
          lowerDetail.includes('not_found'));
      if (isGroqInvalidModel && attempt + 1 < maxAttempts) {
        const nextGroqModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (nextGroqModel) {
          noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
          activeModel = nextGroqModel;
          triedModels.add(activeModel);
          if (resolvedModelRef) resolvedModelRef.model = activeModel;
          continue;
        }
      }
      if (res.status === 410 && telemetryRef) {
        telemetryRef.retiredModels = Array.from(
          new Set([...(telemetryRef.retiredModels || []), activeModel])
        );
      }
      const max410SameProvider = bridgeCtx?.skipSameProvider410Retry ? 0 : 1;
      const isRetiredOrMissingModel =
        ((res.status === 410 && attempt < max410SameProvider) ||
          (res.status === 404 &&
            (lowerDetail.includes('not found') ||
              lowerDetail.includes('retired') ||
              lowerDetail.includes('deprecated') ||
              lowerDetail.includes('no longer available')))) &&
        attempt + 1 < maxAttempts;
      if (isRetiredOrMissingModel) {
        const nextActiveModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (nextActiveModel) {
          noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
          activeModel = nextActiveModel;
          triedModels.add(activeModel);
          if (resolvedModelRef) resolvedModelRef.model = activeModel;
          continue;
        }
      }
      const isCapacityOrRate = isModelCapacityOrRateError(res.status, detail);
      const shouldRetryCapacityOnSameKey =
        isCapacityOrRate && !(preferKeyRotationOn429 && res.status === 429);
      if (
        attempt + 1 < maxAttempts &&
        (isTransientStatus || (isSharedFree429 && !preferKeyRotationOn429) || shouldRetryCapacityOnSameKey)
      ) {
        const nextModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (isSharedFree429 && activeModel !== 'openrouter/free') {
          noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
          activeModel = 'openrouter/free';
          triedModels.add(activeModel);
        } else if (nextModel) {
          noteSubstitute(resolvedModelRef, activeModel, detail, res.status);
          activeModel = nextModel;
          triedModels.add(activeModel);
        } else if (!isTransientStatus && !isSharedFree429) {
          throw new HttpProviderError(
            formatOpenAICompatibleHttpError(res.status, detail, validatedUrl),
            res.status,
            res.headers
          );
        }
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        if (res.status !== 413) {
          await sleep(attempt === 0 ? 450 : 900, externalSignal);
        }
        continue;
      }
      throw new HttpProviderError(
        formatOpenAICompatibleHttpError(res.status, detail, validatedUrl),
        res.status,
        res.headers
      );
    }
    const json = await readUpstreamJson<{
      choices?: Array<{
        message?: {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
        prompt_tokens_details?: { cached_tokens?: number };
      };
      error?: { message?: string; code?: number };
    }>(res, name);
    if (json.error) {
      const errDetail = JSON.stringify(json.error).slice(0, 500);
      const errStatus = Number(json.error.code || 502);
      const isSharedFree429 =
        isOpenRouter && isSharedUpstreamFreePoolError(errDetail);
      if (attempt + 1 < maxAttempts && (errStatus >= 500 || isSharedFree429)) {
        if (isSharedFree429 && activeModel !== 'openrouter/free') {
          noteSubstitute(resolvedModelRef, activeModel, errDetail, errStatus);
          activeModel = 'openrouter/free';
        }
        await sleep(attempt === 0 ? 750 : 1300, externalSignal);
        continue;
      }
      throw new Error(
        formatOpenAICompatibleHttpError(errStatus, errDetail, validatedUrl)
      );
    }
    if (telemetryRef && json.usage) {
      const inp = json.usage.prompt_tokens ?? 0;
      const out = json.usage.completion_tokens ?? 0;
      const reasoning = json.usage.completion_tokens_details?.reasoning_tokens;
      const cached = json.usage.prompt_tokens_details?.cached_tokens;
      const tot = json.usage.total_tokens ?? inp + out;
      if (inp > 0 || out > 0 || tot > 0) {
        telemetryRef.usage = {
          inputTokens: inp,
          outputTokens: out,
          reasoningTokens: typeof reasoning === 'number' ? reasoning : undefined,
          cachedTokens: typeof cached === 'number' ? cached : undefined,
          totalTokens: tot,
        };
      }
    }
    const msg = json.choices?.[0]?.message;
    const rawContent =
      typeof msg?.content === 'string' && msg.content.trim()
        ? msg.content
        : typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
          ? msg.reasoning_content
          : typeof msg?.reasoning === 'string' && msg.reasoning.trim()
            ? msg.reasoning
            : '';
    if (!rawContent.trim()) {
      throw new Error('El proveedor devolvió una respuesta vacía.');
    }
    const polliBalanceErr = detectPollinationsBalanceError(validatedUrl, rawContent);
    if (polliBalanceErr) {
      throw new Error(polliBalanceErr);
    }
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
    return rawContent;
  }
  throw new Error('El proveedor no pudo completar la solicitud.');
}

export async function* iterateGeminiWithIdleTimeout(
  stream: AsyncIterable<{
    text?: string;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  }>,
  idleTimeoutMs = 40_000,
  externalSignal?: AbortSignal,
  telemetryRef?: CallTelemetryCapture
): AsyncGenerator<string> {
  const iterator = stream[Symbol.asyncIterator]();
  try {
    while (true) {
      const next = await readWithIdleTimeout(
        iterator.next(),
        idleTimeoutMs,
        externalSignal
      );
      if (next.done) break;
      if (telemetryRef && next.value?.usageMetadata) {
        telemetryRef.usage = {
          inputTokens: next.value.usageMetadata.promptTokenCount,
          outputTokens: next.value.usageMetadata.candidatesTokenCount,
          totalTokens: next.value.usageMetadata.totalTokenCount,
        };
      }
      const text = next.value?.text;
      if (text) yield text;
    }
  } finally {
    await iterator.return?.().catch(() => {});
  }
}

export async function* callProviderStream(
  name: string,
  config: ProviderConfig,
  messages: ChatMessageInput[],
  externalSignal?: AbortSignal,
  resolvedModelRef?: { model: string },
  freeModeOnly = false,
  telemetryRef?: CallTelemetryCapture,
  geminiOptions?: GeminiInteractionsOptions,
  preferKeyRotationOn429 = false,
  bridgeCtx?: {
    localBridge?: LocalLmBridgeManager | null;
    ownerUid?: string;
    maxTokensOverride?: number;
    temperature?: number;
    skipSameProvider410Retry?: boolean;
    disableInternalRetry?: boolean;
  }
): AsyncGenerator<string> {
  if (resolvedModelRef) resolvedModelRef.model = config.model;
  throwIfAborted(externalSignal);
  const ptype = resolveProviderType(name, config);
  const effectiveConfigUrl = migrateDeprecatedProviderUrl(config.url);
  assertProviderEndpointActive(effectiveConfigUrl);
  const allowLocalLoopback = canProviderUseLoopback(name, ptype, effectiveConfigUrl);
  const localKind = resolveAuthorizedLocalKind(name, ptype, effectiveConfigUrl);
  if (localKind) {
    validateLocalProviderUrl(effectiveConfigUrl, localKind);
  }
  const cleanKey = sanitizeApiKey(config.key);

  // Cloud Run / remote runtime SSE streaming for LM Studio via authenticated local bridge
  const runtimeEnv = detectRuntimeEnvironment();
  if (ptype === 'lm_studio' && runtimeEnv.isRemoteCloud) {
    const uid = bridgeCtx?.ownerUid || 'local';
    if (bridgeCtx?.localBridge?.isConnectedForUser(uid)) {
      let buffer = '';
      for await (const chunk of bridgeCtx.localBridge.requestChatStream(
        uid,
        {
          model: config.model,
          messages: toOpenAIMessages(messages),
          stream: true,
        },
        cleanKey || undefined,
        90_000,
        externalSignal
      )) {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (delta) yield delta;
          } catch {
            // ignore partial SSE JSON
          }
        }
      }
      return;
    }
    throw new Error(buildCloudRunBridgeGuidance(name));
  }
  if (ptype === 'ollama' && isLocalLoopbackUrl(effectiveConfigUrl) && runtimeEnv.isRemoteCloud) {
    throw new Error(
      `Proveedor local "${name}" (${effectiveConfigUrl}) no es accesible desde Cloud Run. Usa un proveedor en la nube o ejecuta MINATO en local.`
    );
  }

  let validatedUrl = await assertSafeOutboundUrl(
    ptype === 'lm_studio' ? normalizeLmStudioEndpoint(effectiveConfigUrl, 'chat') : effectiveConfigUrl,
    allowLocalLoopback
  );

  assertUsableApiKey(name, cleanKey, validatedUrl, ptype);

  if (ptype === 'gemini') {
    const ai = createGeminiClient(cleanKey, validatedUrl);
    if (shouldUseGeminiInteractions(config.model, geminiOptions)) {
      let emittedInteractions = false;
      try {
        for await (const chunk of streamGeminiInteractions(
          ai,
          config.model,
          messages,
          geminiOptions,
          telemetryRef,
          externalSignal
        )) {
          emittedInteractions = true;
          yield chunk;
        }
        return;
      } catch (err: unknown) {
        if (emittedInteractions || isInteractionsModelName(config.model)) {
          throw formatGeminiError(err, config.model, name);
        }
        // Non-interactions model rejected Interactions API before streaming: fall back to generateContentStream
      }
    }
    let emitted = false;
    const cleanPrimaryModel = config.model.replace(/^models\//, '').toLowerCase();
    const isHeavyGeminiModel =
      cleanPrimaryModel.includes('pro') || cleanPrimaryModel.includes('hydrogen');
    const primaryStreamTotalMs = isHeavyGeminiModel ? 90_000 : 60_000;
    const primaryStreamIdleMs = isHeavyGeminiModel ? 65_000 : 45_000;
    const { controller, timedOut, cleanup } = createLinkedController(
      primaryStreamTotalMs,
      externalSignal
    );
    try {
      const stream = await readWithIdleTimeout(
        ai.models.generateContentStream(
          buildGeminiSdkArgs(config.model, messages, controller.signal)
        ),
        primaryStreamIdleMs,
        externalSignal
      );
      for await (const text of iterateGeminiWithIdleTimeout(
        stream,
        primaryStreamIdleMs,
        externalSignal,
        telemetryRef
      )) {
        emitted = true;
        yield text;
      }
      if (!emitted) throw new Error('Gemini devolvió un stream vacío.');
      return;
    } catch (err: unknown) {
      throwIfAborted(externalSignal);
      const errMsg = timedOut()
        ? `Tiempo de espera agotado en Gemini (${Math.round(primaryStreamTotalMs / 1000)}s).`
        : err instanceof Error
          ? err.message
          : String(err);
      const lowerErrMsg = errMsg.toLowerCase();
      const cleanModel = config.model.replace(/^models\//, '');
      const shouldFallback =
        !emitted &&
        (timedOut() ||
          lowerErrMsg.includes('tiempo de espera') ||
          lowerErrMsg.includes('timeout') ||
          isGeminiModelUnavailableError(errMsg) ||
          isTransientHighDemandError(errMsg) ||
          isZeroLimitFreeTierMessage(errMsg) ||
          errMsg.includes('429') ||
          errMsg.includes('RESOURCE_EXHAUSTED') ||
          cleanModel.toLowerCase().includes('nano-banana'));
      if (shouldFallback) {
        const fallbackCandidates = buildGeminiFallbackModels(cleanModel, errMsg);
        let lastFallbackErr: unknown = timedOut() ? new Error(errMsg) : err;
        let lastFallbackModel = cleanModel;
        for (const fbModel of fallbackCandidates) {
          throwIfAborted(externalSignal);
          if (isTransientHighDemandError(errMsg)) {
            await sleep(500, externalSignal);
          }
          const { controller: fbCtrl, timedOut: fbTimedOut, cleanup: fbClean } = createLinkedController(
            65_000,
            externalSignal
          );
          try {
            const fallbackStream = await readWithIdleTimeout(
              ai.models.generateContentStream(
                buildGeminiSdkArgs(fbModel, messages, fbCtrl.signal)
              ),
              45_000,
              externalSignal
            );
            for await (const text of iterateGeminiWithIdleTimeout(
              fallbackStream,
              45_000,
              externalSignal,
              telemetryRef
            )) {
              if (!emitted && resolvedModelRef) {
                resolvedModelRef.model = fbModel;
              }
              emitted = true;
              yield text;
            }
            if (emitted) return;
          } catch (fallbackErr: unknown) {
            throwIfAborted(externalSignal);
            if (emitted) throw fallbackErr;
            const normalizedFallbackErr = fbTimedOut()
              ? new Error('Tiempo de espera agotado en Gemini (65s).')
              : fallbackErr;
            lastFallbackErr = normalizedFallbackErr;
            lastFallbackModel = fbModel;
            const fbMsg =
              normalizedFallbackErr instanceof Error
                ? normalizedFallbackErr.message
                : String(normalizedFallbackErr);
            if (fbTimedOut()) {
              continue;
            }
            if (
              isGeminiModelUnavailableError(fbMsg) ||
              isTransientHighDemandError(fbMsg) ||
              isZeroLimitFreeTierMessage(fbMsg) ||
              fbMsg.includes('429') ||
              fbMsg.includes('RESOURCE_EXHAUSTED')
            ) {
              continue;
            }
            throw formatGeminiError(normalizedFallbackErr, fbModel, name);
          } finally {
            fbClean();
          }
        }
        if (lastFallbackErr !== err) {
          throw formatGeminiError(lastFallbackErr, lastFallbackModel, name);
        }
      }
      if (!emitted && isInteractionsOnlyError(err)) {
        try {
          yield* streamGeminiInteractions(ai, config.model, messages);
          return;
        } catch (interErr: unknown) {
          throw formatGeminiError(interErr, config.model, name);
        }
      }
      if (timedOut()) {
        throw new Error(errMsg);
      }
      throw formatGeminiError(err, config.model, name);
    } finally {
      cleanup();
    }
  }

  if (ptype === 'anthropic') {
    const { systemTexts, filtered } = toAnthropicMessages(messages);
    const estAntInput = estimateMessagesTokens(messages);
    const payload: Record<string, unknown> = {
      model: config.model,
      max_tokens: clampCompletionTokens(name, config.model, estAntInput, 4096, {
        providerUrl: validatedUrl,
      }),
      stream: true,
      messages: filtered.length ? filtered : [{ role: 'user', content: '' }],
    };
    if (systemTexts.length > 0) payload.system = systemTexts.join('\n\n');
    const maxAttempts = bridgeCtx?.disableInternalRetry ? 1 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await fetchWithTimeout(
        validatedUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(payload),
        },
        45_000,
        externalSignal
      );
      telemetryRef?.onHeaders?.(res.headers);
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        if (res.status === 401 || res.status === 403) {
          throw new HttpProviderError(
            formatAuthError(res.status, detail, name, validatedUrl),
            res.status,
            res.headers
          );
        }
        if (
          (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) &&
          attempt + 1 < maxAttempts
        ) {
          await sleep(750, externalSignal);
          continue;
        }
        throw new HttpProviderError(
          formatGenericProviderHttpError(res.status, detail, validatedUrl, name || 'Anthropic'),
          res.status,
          res.headers
        );
      }
      let emitted = false;
      let anthropicInTokens = 0;
      let anthropicOutTokens = 0;
      for await (const line of iterateLines(res.body, 60_000, externalSignal)) {
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const event = JSON.parse(dataStr) as {
            type?: string;
            delta?: { text?: string };
            message?: { usage?: { input_tokens?: number } };
            usage?: { output_tokens?: number };
            error?: { message?: string };
          };
          if (event.error?.message) {
            throw new Error(event.error.message);
          }
          if (event.type === 'message_start' && event.message?.usage?.input_tokens) {
            anthropicInTokens = event.message.usage.input_tokens;
          }
          if (event.type === 'message_delta' && event.usage?.output_tokens) {
            anthropicOutTokens = event.usage.output_tokens;
          }
          if (event.type === 'content_block_delta') {
            const chunk = event.delta?.text || '';
            if (chunk) {
              emitted = true;
              yield chunk;
            }
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
      if (telemetryRef && (anthropicInTokens > 0 || anthropicOutTokens > 0)) {
        telemetryRef.usage = {
          inputTokens: anthropicInTokens,
          outputTokens: anthropicOutTokens,
          totalTokens: anthropicInTokens + anthropicOutTokens,
        };
      }
      if (!emitted) throw new Error('Anthropic devolvió un stream vacío.');
      return;
    }
    return;
  }

  if (ptype === 'ollama') {
    const res = await fetchWithTimeout(
      validatedUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          messages: toOllamaMessages(messages),
          stream: true,
        }),
      },
      90_000,
      externalSignal,
      allowLocalLoopback
    );
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      throw new HttpProviderError(
        formatGenericProviderHttpError(res.status, detail, validatedUrl, 'Ollama'),
        res.status,
        res.headers
      );
    }
    let emitted = false;
    for await (const line of iterateLines(res.body, 45_000, externalSignal)) {
      if (!line) continue;
      try {
        const event = JSON.parse(line) as {
          message?: { content?: string };
          done?: boolean;
          prompt_eval_count?: number;
          eval_count?: number;
        };
        const chunk = event.message?.content || '';
        if (chunk) {
          emitted = true;
          yield chunk;
        }
        if (event.done) {
          if (telemetryRef && (event.prompt_eval_count || event.eval_count)) {
            const inp = event.prompt_eval_count ?? 0;
            const out = event.eval_count ?? 0;
            telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
          }
          break;
        }
      } catch {
        continue;
      }
    }
    if (!emitted) throw new Error('Ollama devolvió un stream vacío.');
    return;
  }

  // openai_compatible (with automatic retry/fallback on transient 502/503/504, OpenRouter :free 429, and NVIDIA/reasoning params)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  } else if (!isLocalLoopbackUrl(validatedUrl) && !isKeyOptionalRemoteUrl(validatedUrl)) {
    throw new Error(`Configuración incompleta: ${name} requiere cabecera Authorization Bearer.`);
  }
  const lowerUrl = validatedUrl.toLowerCase();
  const isGroq = lowerUrl.includes('groq.com');
  const isOpenRouter = lowerUrl.includes('openrouter.ai');
  const isMistral = lowerUrl.includes('mistral.ai');
  const isCohere = lowerUrl.includes('cohere.ai');
  const isPollinations = lowerUrl.includes('pollinations.ai');
  const isNvidia = lowerUrl.includes('nvidia.com');
  let activeModel = config.model;
  const triedModels = new Set<string>([activeModel]);
  let omitReasoningBudget = false;
  let omitStreamOptions = isPollinations;
  const maxAttempts = bridgeCtx?.disableInternalRetry ? 1 : 4;

  // When M-005/ProviderExecutionBridge disables internal retries (single HTTP attempt per invocation),
  // keyless Pollinations cannot authenticate against gen.pollinations.ai (HTTP 401). Route directly
  // to the keyless text.pollinations.ai/openai endpoint without stream_options.
  if (
    bridgeCtx?.disableInternalRetry &&
    !cleanKey &&
    isPollinations &&
    lowerUrl.includes('gen.pollinations.ai')
  ) {
    validatedUrl = await assertSafeOutboundUrl(
      'https://text.pollinations.ai/openai',
      false
    );
    omitStreamOptions = true;
    if (activeModel !== 'openai' && activeModel !== 'openai-fast') {
      activeModel = 'openai';
      triedModels.add(activeModel);
    }
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    throwIfAborted(externalSignal);
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
    const isReasoning = /reasoning|deepseek-r1|qwq|gpt-oss/i.test(activeModel);
    const bodyObj: Record<string, unknown> = {
      model: activeModel,
      messages: toOpenAIMessages(messages),
      stream: true,
    };
    if (!omitStreamOptions) {
      bodyObj.stream_options = { include_usage: true };
    }
    const estStreamInputTokens = estimateMessagesTokens(messages);
    if (typeof bridgeCtx?.maxTokensOverride === 'number' && bridgeCtx.maxTokensOverride > 0) {
      bodyObj.max_tokens = Math.max(
        128,
        Math.min(
          Math.round(bridgeCtx.maxTokensOverride),
          clampCompletionTokens(name, activeModel, estStreamInputTokens, Math.round(bridgeCtx.maxTokensOverride), {
            providerUrl: validatedUrl,
          })
        )
      );
    } else if (isNvidia || isReasoning) {
      bodyObj.max_tokens = clampCompletionTokens(
        name,
        activeModel,
        estStreamInputTokens,
        16384,
        { providerUrl: validatedUrl }
      );
    }
    // Fase 32: temperatura por rol del agente (ejecutores 0-0.1).
    if (typeof bridgeCtx?.temperature === 'number') {
      bodyObj.temperature = bridgeCtx.temperature;
    }
    if (isNvidia && /reasoning/i.test(activeModel)) {
      bodyObj.temperature = 0.6;
      bodyObj.top_p = 0.95;
      if (!omitReasoningBudget) {
        const clampedOut = Number(bodyObj.max_tokens || 4096);
        bodyObj.reasoning_budget = Math.min(4096, Math.max(512, Math.floor(clampedOut * 0.5)));
      }
    }
    const timeoutMs = isNvidia || isReasoning || isPollinations ? 75_000 : 45_000;
    const idleTimeoutMs = isNvidia || isReasoning || isPollinations ? 60_000 : 50_000;
    const releasePolliSlot =
      isPollinations && !cleanKey
        ? await acquirePollinationsKeylessSlot(externalSignal)
        : () => {};
    let releasedEarly = false;
    const safeRelease = () => {
      if (!releasedEarly) {
        releasedEarly = true;
        releasePolliSlot();
      }
    };
    let res: Response;
    const streamRequestUrl = resolveOpenAICompatibleChatUrl(validatedUrl);
    try {
      res = await fetchWithTimeout(
        streamRequestUrl,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj),
        },
        timeoutMs,
        externalSignal,
        allowLocalLoopback
      );
    } catch (err) {
      safeRelease();
      throw err;
    }
    telemetryRef?.onHeaders?.(res.headers);
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      safeRelease();
      const lowerDetail = detail.toLowerCase();
      if (
        !cleanKey &&
        isPollinations &&
        streamRequestUrl.toLowerCase().includes('gen.pollinations.ai') &&
        !isContextOverflowError(detail, res.status) &&
        (res.status === 400 ||
          res.status === 401 ||
          res.status === 403 ||
          res.status === 404) &&
        attempt + 1 < maxAttempts
      ) {
        validatedUrl = await assertSafeOutboundUrl(
          'https://text.pollinations.ai/openai',
          false
        );
        omitStreamOptions = true;
        if (activeModel !== 'openai' && activeModel !== 'openai-fast') {
          activeModel = 'openai';
          triedModels.add(activeModel);
        }
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        continue;
      }
      if (
        !cleanKey &&
        isPollinationsFreeLimitResponse(res.status, streamRequestUrl, detail)
      ) {
        const waitMs = parsePollinationsRetryAfterMs(detail);
        notePollinationsKeylessRateLimit(waitMs);
        if (!isVitestOrTestEnv() && attempt + 1 < maxAttempts) {
          validatedUrl = await assertSafeOutboundUrl(
            'https://text.pollinations.ai/openai',
            false
          );
          omitStreamOptions = true;
          if (activeModel !== 'openai-fast' && activeModel !== 'openai') {
            activeModel = 'openai-fast';
          }
          if (resolvedModelRef) resolvedModelRef.model = activeModel;
          await sleep(waitMs, externalSignal);
          continue;
        }
      }
      if (res.status === 401 || res.status === 403) {
        throw new HttpProviderError(
          formatAuthError(res.status, detail, name, streamRequestUrl),
          res.status,
          res.headers
        );
      }
      if (
        res.status === 400 &&
        !omitStreamOptions &&
        !isContextOverflowError(detail, res.status) &&
        (lowerDetail.includes('stream_options') || isPollinations) &&
        attempt + 1 < maxAttempts
      ) {
        omitStreamOptions = true;
        continue;
      }
      if (
        res.status === 400 &&
        !omitReasoningBudget &&
        lowerDetail.includes('reasoning_budget') &&
        attempt + 1 < maxAttempts
      ) {
        omitReasoningBudget = true;
        continue;
      }
      const isUpstreamOverloaded429 = isUpstreamServiceOverloadedError(detail, res.status);
      const isTransientStatus =
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504 ||
        isUpstreamOverloaded429;
      const isSharedFree429 =
        isOpenRouter &&
        res.status === 429 &&
        isSharedUpstreamFreePoolError(detail);
      const isMistralInvalidModel =
        isMistral &&
        res.status === 400 &&
        activeModel !== 'mistral-small-latest' &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model'));

      if (isMistralInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'mistral-small-latest';
        triedModels.add(activeModel);
        continue;
      }
      const isCohereInvalidModel =
        isCohere &&
        res.status === 400 &&
        activeModel !== 'command-a-03-2025' &&
        (lowerDetail.includes('is not compatible with this api') ||
          lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model') ||
          lowerDetail.includes('model_not_found'));

      if (isCohereInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'command-a-03-2025';
        triedModels.add(activeModel);
        continue;
      }
      const isPollinationsInvalidModel =
        isPollinations &&
        res.status === 400 &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model') ||
          lowerDetail.includes('requested model is not available'));

      if (
        isPollinationsInvalidModel &&
        !lowerDetail.includes(':classic') &&
        !triedModels.has('openai') &&
        attempt + 1 < maxAttempts
      ) {
        activeModel = 'openai';
        triedModels.add(activeModel);
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        if (!isVitestOrTestEnv()) {
          await sleep(650, externalSignal);
        }
        continue;
      }
      const isGroqInvalidModel =
        isGroq &&
        (res.status === 400 || res.status === 404) &&
        (lowerDetail.includes('model_not_found') ||
          lowerDetail.includes('model_decommissioned') ||
          lowerDetail.includes('does not exist') ||
          lowerDetail.includes('not_found'));
      if (isGroqInvalidModel && attempt + 1 < maxAttempts) {
        const nextGroqModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (nextGroqModel) {
          activeModel = nextGroqModel;
          triedModels.add(activeModel);
          if (resolvedModelRef) resolvedModelRef.model = activeModel;
          continue;
        }
      }
      if (res.status === 410 && telemetryRef) {
        telemetryRef.retiredModels = Array.from(
          new Set([...(telemetryRef.retiredModels || []), activeModel])
        );
      }
      const max410SameProvider = bridgeCtx?.skipSameProvider410Retry ? 0 : 1;
      const isRetiredOrMissingModel =
        ((res.status === 410 && attempt < max410SameProvider) ||
          (res.status === 404 &&
            (lowerDetail.includes('not found') ||
              lowerDetail.includes('retired') ||
              lowerDetail.includes('deprecated') ||
              lowerDetail.includes('no longer available')))) &&
        attempt + 1 < maxAttempts;
      if (isRetiredOrMissingModel) {
        const nextActiveModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (nextActiveModel) {
          activeModel = nextActiveModel;
          triedModels.add(activeModel);
          if (resolvedModelRef) resolvedModelRef.model = activeModel;
          continue;
        }
      }
      const isCapacityOrRate = isModelCapacityOrRateError(res.status, detail);
      const shouldRetryCapacityOnSameKey =
        isCapacityOrRate && !(preferKeyRotationOn429 && res.status === 429);
      if (
        attempt + 1 < maxAttempts &&
        (isTransientStatus || (isSharedFree429 && !preferKeyRotationOn429) || shouldRetryCapacityOnSameKey)
      ) {
        const nextModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (isSharedFree429 && activeModel !== 'openrouter/free') {
          activeModel = 'openrouter/free';
          triedModels.add(activeModel);
        } else if (nextModel) {
          activeModel = nextModel;
          triedModels.add(activeModel);
        } else if (!isTransientStatus && !isSharedFree429) {
          throw new HttpProviderError(
            formatOpenAICompatibleHttpError(res.status, detail, validatedUrl),
            res.status,
            res.headers
          );
        }
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        if (res.status !== 413) {
          await sleep(attempt === 0 ? 450 : 900, externalSignal);
        }
        continue;
      }
      throw new HttpProviderError(
        formatOpenAICompatibleHttpError(res.status, detail, validatedUrl),
        res.status,
        res.headers
      );
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      contentType.includes('application/json') &&
      !contentType.includes('text/event-stream')
    ) {
      let json: {
        choices?: Array<{
          message?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
        error?: { message?: string; code?: number };
      };
      try {
        json = await readUpstreamJson(res, name);
      } finally {
        safeRelease();
      }
      if (json.error) {
        const errDetail = JSON.stringify(json.error).slice(0, 500);
        const errStatus = Number(json.error.code || 502);
        const isSharedFree429 =
          isOpenRouter && isSharedUpstreamFreePoolError(errDetail);
        if (attempt + 1 < maxAttempts && (errStatus >= 500 || isSharedFree429)) {
          if (isSharedFree429 && activeModel !== 'openrouter/free') {
            activeModel = 'openrouter/free';
          }
          await sleep(attempt === 0 ? 750 : 1300, externalSignal);
          continue;
        }
        throw new Error(
          formatOpenAICompatibleHttpError(errStatus, errDetail, validatedUrl)
        );
      }
      if (telemetryRef && json.usage) {
        const inp = json.usage.prompt_tokens ?? 0;
        const out = json.usage.completion_tokens ?? 0;
        const tot = json.usage.total_tokens ?? inp + out;
        if (inp > 0 || out > 0 || tot > 0) {
          telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: tot };
        }
      }
      const msg = json.choices?.[0]?.message;
      const text =
        typeof msg?.content === 'string' && msg.content.trim()
          ? msg.content
          : typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
            ? msg.reasoning_content
            : typeof msg?.reasoning === 'string' && msg.reasoning.trim()
              ? msg.reasoning
              : '';
      if (!text.trim()) {
        throw new Error('El proveedor devolvió una respuesta vacía.');
      }
      const polliBalanceErr = detectPollinationsBalanceError(validatedUrl, text);
      if (polliBalanceErr) {
        throw new Error(polliBalanceErr);
      }
      if (resolvedModelRef) resolvedModelRef.model = activeModel;
      yield text;
      return;
    }

    let emitted = false;
    let reasoningBuffer = '';
    let polliBuffer = '';
    let streamRetryError: Error | null = null;
    try {
      for await (const line of iterateLines(res.body, idleTimeoutMs, externalSignal)) {
        if (!line) continue;
        if (line.startsWith('data:')) {
          const dataStr = line.slice(5).trim();
          if (dataStr === '[DONE]') break;
          try {
            const event = JSON.parse(dataStr) as {
              choices?: Array<{
                delta?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  reasoning?: string | null;
                };
                message?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  reasoning?: string | null;
                };
              }>;
              usage?: {
                prompt_tokens?: number;
                completion_tokens?: number;
                total_tokens?: number;
              };
              x_groq?: {
                usage?: {
                  prompt_tokens?: number;
                  completion_tokens?: number;
                  total_tokens?: number;
                };
              };
              error?: { message?: string; code?: number };
            };
            if (event.error) {
              const errDetail = JSON.stringify(event.error).slice(0, 500);
              const errStatus = Number(event.error.code || 502);
              const formatted = formatOpenAICompatibleHttpError(
                errStatus,
                errDetail,
                validatedUrl
              );
              const isSharedFree429 =
                isOpenRouter && isSharedUpstreamFreePoolError(errDetail);
              if (
                !emitted &&
                attempt + 1 < maxAttempts &&
                (errStatus === 502 ||
                  errStatus === 503 ||
                  errStatus === 504 ||
                  isSharedFree429)
              ) {
                if (isSharedFree429 && activeModel !== 'openrouter/free') {
                  activeModel = 'openrouter/free';
                }
                streamRetryError = new Error(formatted);
                break;
              }
              throw new Error(formatted);
            }
            const evUsage = event.usage || event.x_groq?.usage;
            if (telemetryRef && evUsage) {
              const inp = evUsage.prompt_tokens ?? 0;
              const out = evUsage.completion_tokens ?? 0;
              const tot = evUsage.total_tokens ?? inp + out;
              if (inp > 0 || out > 0 || tot > 0) {
                telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: tot };
              }
            }
            const choice = event.choices?.[0];
            const chunk = choice?.delta?.content ?? choice?.message?.content;
            if (typeof chunk === 'string' && chunk) {
              if (isPollinations && !emitted) {
                polliBuffer += chunk;
                const polliErr = detectPollinationsBalanceError(validatedUrl, polliBuffer);
                if (polliErr) {
                  throw new Error(polliErr);
                }
                if (polliBuffer.length >= 140) {
                  if (resolvedModelRef) resolvedModelRef.model = activeModel;
                  emitted = true;
                  yield polliBuffer;
                  polliBuffer = '';
                }
              } else {
                if (!emitted && resolvedModelRef) resolvedModelRef.model = activeModel;
                emitted = true;
                yield chunk;
              }
            } else {
              const rChunk =
                choice?.delta?.reasoning_content ??
                choice?.delta?.reasoning ??
                choice?.message?.reasoning_content ??
                choice?.message?.reasoning;
              if (typeof rChunk === 'string' && rChunk) {
                reasoningBuffer += rChunk;
              }
            }
          } catch (parseErr) {
            if (parseErr instanceof SyntaxError) continue;
            throw parseErr;
          }
        } else if (line.startsWith('{') && !emitted) {
          try {
            const event = JSON.parse(line) as {
              choices?: Array<{
                message?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  reasoning?: string | null;
                };
              }>;
              error?: { message?: string; code?: number };
            };
            if (event.error) {
              const errDetail = JSON.stringify(event.error).slice(0, 500);
              const errStatus = Number(event.error.code || 502);
              throw new Error(
                formatOpenAICompatibleHttpError(errStatus, errDetail, validatedUrl)
              );
            }
            const msg = event.choices?.[0]?.message;
            const chunk =
              msg?.content || msg?.reasoning_content || msg?.reasoning || '';
            if (chunk) {
              const polliErr = detectPollinationsBalanceError(validatedUrl, chunk);
              if (polliErr) throw new Error(polliErr);
              if (resolvedModelRef) resolvedModelRef.model = activeModel;
              emitted = true;
              yield chunk;
            }
          } catch (parseErr) {
            if (parseErr instanceof SyntaxError) continue;
            throw parseErr;
          }
        }
      }
    } finally {
      safeRelease();
    }
    if (polliBuffer) {
      const polliErr = detectPollinationsBalanceError(validatedUrl, polliBuffer);
      if (polliErr) throw new Error(polliErr);
      if (resolvedModelRef) resolvedModelRef.model = activeModel;
      emitted = true;
      yield polliBuffer;
      polliBuffer = '';
    }
    if (streamRetryError && !emitted && attempt + 1 < maxAttempts) {
      await sleep(attempt === 0 ? 750 : 1300, externalSignal);
      continue;
    }
    if (!emitted && reasoningBuffer.trim()) {
      const polliReasonErr = detectPollinationsBalanceError(
        validatedUrl,
        reasoningBuffer
      );
      if (polliReasonErr) throw new Error(polliReasonErr);
      if (resolvedModelRef) resolvedModelRef.model = activeModel;
      emitted = true;
      yield reasoningBuffer;
    }
    if (!emitted) throw new Error('El proveedor devolvió un stream vacío.');
    return;
  }
}

// --- MINATO 3.0 Model Catalog & Free-Mode Guard ---
