// Proveedores: Gemini Interactions, conversión de mensajes y errores/fallbacks Gemini.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { ChatMessageInput } from '../types.ts';
import { GoogleGenAI } from '@google/genai';
import { redactSecrets } from '../credentialService.ts';
import { isContextOverflowError } from '../contextBudgetManager.ts';
import { isTransientHighDemandError, throwIfAborted } from './errors.ts';
import { normalizeConversationMessages } from './transport.ts';

export interface GeminiFunctionToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface GeminiInteractionsCitation {
  url: string;
  title?: string;
  source: 'url_citation' | 'google_search_result' | 'url_context_result';
}

export interface GeminiInteractionsOptions {
  previousInteractionId?: string;
  store?: boolean;
  background?: boolean;
  useGoogleSearch?: boolean;
  useUrlContext?: boolean;
  useCodeExecution?: boolean;
  functionTools?: GeminiFunctionToolSpec[];
  maxToolRounds?: number;
  onInteractionId?: (id: string) => void;
  onCitations?: (citations: GeminiInteractionsCitation[]) => void;
  onToolEvent?: (ev: { name: string; phase: 'call' | 'result'; detail?: string }) => void;
}

export function isInteractionsOnlyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.toLowerCase().includes('interactions api');
}

export function isInteractionsModelName(model: string): boolean {
  const clean = model.replace(/^models\//, '').trim().toLowerCase();
  return (
    clean.startsWith('deep-research') ||
    clean.startsWith('antigravity') ||
    clean.includes('gemini-omni')
  );
}

export function shouldUseGeminiInteractions(
  model: string,
  geminiOptions?: GeminiInteractionsOptions
): boolean {
  if (isInteractionsModelName(model)) return true;
  if (!geminiOptions) return false;
  return Boolean(
    geminiOptions.previousInteractionId ||
      geminiOptions.useGoogleSearch ||
      geminiOptions.useUrlContext ||
      geminiOptions.useCodeExecution ||
      geminiOptions.background ||
      (geminiOptions.functionTools && geminiOptions.functionTools.length > 0)
  );
}

export function buildGeminiInteractionTools(
  geminiOptions?: GeminiInteractionsOptions
): Array<Record<string, unknown>> {
  if (!geminiOptions) return [];
  const tools: Array<Record<string, unknown>> = [];
  if (geminiOptions.useGoogleSearch) {
    tools.push({ type: 'google_search' });
  }
  if (geminiOptions.useUrlContext) {
    tools.push({ type: 'url_context' });
  }
  if (geminiOptions.useCodeExecution) {
    tools.push({ type: 'code_execution' });
  }
  for (const fn of geminiOptions.functionTools || []) {
    tools.push({
      type: 'function',
      name: fn.name,
      description: fn.description,
      parameters: fn.parameters,
    });
  }
  return tools;
}

export function buildGeminiInteractionPayload(
  model: string,
  messages: ChatMessageInput[],
  options?: {
    geminiOptions?: GeminiInteractionsOptions;
    overrideInput?: unknown;
    previousInteractionIdOverride?: string;
    stream?: boolean;
  }
): Record<string, unknown> {
  const cleanModel = model.replace(/^models\//, '').trim();
  const systemTexts: string[] = [];
  const turns: string[] = [];
  const nonSystemMessages = messages.filter((m) => {
    if (m.role === 'system') {
      const txt = String(m.content || '').trim();
      if (txt) systemTexts.push(txt);
      return false;
    }
    return Boolean(String(m.content || '').trim() || (m.images && m.images.length > 0));
  });
  const lastMsg = nonSystemMessages[nonSystemMessages.length - 1];
  const prevId =
    options?.previousInteractionIdOverride ||
    options?.geminiOptions?.previousInteractionId;

  let input: unknown = options?.overrideInput;
  if (input === undefined) {
    if (prevId && lastMsg) {
      const images = lastMsg.images || [];
      const text = String(lastMsg.content || '');
      input =
        images.length > 0
          ? [
              ...images.map((img) => ({
                type: 'image' as const,
                data: img.base64,
                mime_type: img.mimeType,
              })),
              ...(text ? [{ type: 'text' as const, text }] : []),
            ]
          : text;
    } else {
      for (let i = 0; i < nonSystemMessages.length; i++) {
        const msg = nonSystemMessages[i];
        const text = String(msg.content || '').trim();
        if (!text) continue;
        if (nonSystemMessages.length > 1) {
          const label = msg.role === 'assistant' ? 'Asistente' : 'Usuario';
          turns.push(`${label}: ${text}`);
        } else {
          turns.push(text);
        }
      }
      const promptText = turns.join('\n\n') || String(lastMsg?.content || '');
      const images = lastMsg?.images || [];
      input =
        images.length > 0
          ? [
              ...images.map((img) => ({
                type: 'image' as const,
                data: img.base64,
                mime_type: img.mimeType,
              })),
              ...(promptText ? [{ type: 'text' as const, text: promptText }] : []),
            ]
          : promptText;
    }
  }

  const lower = cleanModel.toLowerCase();
  const isAgent =
    lower.startsWith('deep-research') || lower.startsWith('antigravity');
  const tools = isAgent ? [] : buildGeminiInteractionTools(options?.geminiOptions);

  const payload: Record<string, unknown> = isAgent
    ? {
        agent: cleanModel,
        input,
        ...(lower.startsWith('antigravity') ? { environment: 'remote' } : {}),
      }
    : {
        model: cleanModel,
        input,
      };

  if (systemTexts.length > 0) {
    payload.system_instruction = systemTexts.join('\n\n');
  }
  if (prevId) {
    payload.previous_interaction_id = prevId;
  }
  if (typeof options?.geminiOptions?.store === 'boolean' && !prevId) {
    payload.store = options.geminiOptions.store;
  }
  if (options?.geminiOptions?.background && isAgent) {
    payload.background = true;
  }
  if (tools.length > 0) {
    payload.tools = tools;
  }
  if (options?.stream) {
    payload.stream = true;
  }

  return payload;
}

export interface RawInteractionStep {
  type?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  url?: string;
  title?: string;
  content?: Array<{
    type?: string;
    text?: string;
    annotations?: Array<{
      type?: string;
      url?: string;
      title?: string;
    }>;
  }>;
  results?: Array<{ url?: string; title?: string }>;
}

export interface RawInteractionObject {
  id?: string;
  status?: string;
  output_text?: string | null;
  steps?: RawInteractionStep[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
}

export function extractGeminiInteractionOutcome(interaction: RawInteractionObject): {
  interactionId?: string;
  text: string;
  functionCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  citations: GeminiInteractionsCitation[];
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
} {
  let fullOutput = '';
  const functionCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> =
    [];
  const citations: GeminiInteractionsCitation[] = [];
  const seenCitations = new Set<string>();

  const pushCitation = (
    url: string | undefined,
    title: string | undefined,
    source: GeminiInteractionsCitation['source']
  ) => {
    if (!url || !url.startsWith('http')) return;
    if (seenCitations.has(url)) return;
    seenCitations.add(url);
    citations.push({ url, title, source });
  };

  if (Array.isArray(interaction.steps)) {
    for (const step of interaction.steps) {
      if (step.type === 'function_call' && step.id && step.name) {
        functionCalls.push({
          id: step.id,
          name: step.name,
          arguments:
            step.arguments && typeof step.arguments === 'object' ? step.arguments : {},
        });
      }
      if (step.type === 'google_search_result' && Array.isArray(step.results)) {
        for (const r of step.results) {
          pushCitation(r.url, r.title, 'google_search_result');
        }
      }
      if (step.type === 'url_context_result' && step.url) {
        pushCitation(step.url, step.title, 'url_context_result');
      }
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const c of step.content) {
          if (c.type === 'text' && c.text) {
            fullOutput += c.text;
          }
          if (Array.isArray(c.annotations)) {
            for (const ann of c.annotations) {
              if (ann.type === 'url_citation' && ann.url) {
                pushCitation(ann.url, ann.title, 'url_citation');
              }
            }
          }
        }
      }
    }
  }

  const text = fullOutput || String(interaction.output_text || '');
  const usage = interaction.usage
    ? {
        inputTokens: interaction.usage.input_tokens,
        outputTokens: interaction.usage.output_tokens,
        totalTokens: interaction.usage.total_tokens,
      }
    : undefined;

  return {
    interactionId: interaction.id,
    text,
    functionCalls,
    citations,
    usage,
  };
}

export async function executeGeminiFunctionCalls(
  calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>,
  geminiOptions?: GeminiInteractionsOptions
): Promise<Array<{ type: 'function_result'; call_id: string; name: string; result: string }>> {
  const fnMap = new Map((geminiOptions?.functionTools || []).map((f) => [f.name, f]));
  const results: Array<{
    type: 'function_result';
    call_id: string;
    name: string;
    result: string;
  }> = [];

  for (const call of calls) {
    geminiOptions?.onToolEvent?.({
      name: call.name,
      phase: 'call',
      detail: JSON.stringify(call.arguments).slice(0, 140),
    });
    const handler = fnMap.get(call.name);
    if (!handler) {
      results.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify({ error: `Herramienta desconocida: ${call.name}` }),
      });
      continue;
    }
    try {
      const output = await handler.execute(call.arguments);
      const serialized =
        typeof output === 'string' ? output : JSON.stringify(output);
      geminiOptions?.onToolEvent?.({
        name: call.name,
        phase: 'result',
        detail: serialized.slice(0, 140),
      });
      results.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: serialized.slice(0, 7_500),
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      geminiOptions?.onToolEvent?.({
        name: call.name,
        phase: 'result',
        detail: `Error: ${errMsg}`,
      });
      results.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify({ error: errMsg }),
      });
    }
  }
  return results;
}

export async function callGeminiInteractionsChat(
  ai: GoogleGenAI,
  model: string,
  messages: ChatMessageInput[],
  geminiOptions?: GeminiInteractionsOptions,
  telemetryRef?: CallTelemetryCapture
): Promise<string> {
  const maxRounds = Math.max(1, Math.min(6, geminiOptions?.maxToolRounds ?? 4));
  let previousId = geminiOptions?.previousInteractionId;
  let overrideInput: unknown;
  const allCitations: GeminiInteractionsCitation[] = [];

  for (let round = 0; round < maxRounds; round += 1) {
    const payload = buildGeminiInteractionPayload(model, messages, {
      geminiOptions,
      overrideInput,
      previousInteractionIdOverride: previousId,
    });
    const interaction = (await ai.interactions.create(
      payload as Parameters<typeof ai.interactions.create>[0]
    )) as RawInteractionObject;

    const outcome = extractGeminiInteractionOutcome(interaction);
    if (outcome.interactionId) {
      previousId = outcome.interactionId;
      geminiOptions?.onInteractionId?.(outcome.interactionId);
    }
    if (outcome.citations.length > 0) {
      allCitations.push(...outcome.citations);
      geminiOptions?.onCitations?.(allCitations);
    }
    if (telemetryRef && outcome.usage) {
      telemetryRef.usage = outcome.usage;
    }

    if (
      outcome.functionCalls.length > 0 &&
      (geminiOptions?.functionTools?.length || 0) > 0 &&
      outcome.interactionId &&
      round < maxRounds - 1
    ) {
      overrideInput = await executeGeminiFunctionCalls(
        outcome.functionCalls,
        geminiOptions
      );
      continue;
    }

    if (!outcome.text.trim()) {
      throw new Error('Gemini Interactions devolvió una respuesta vacía.');
    }
    return outcome.text;
  }

  throw new Error('Gemini Interactions excedió el máximo de rondas de herramientas.');
}

export async function* streamGeminiInteractions(
  ai: GoogleGenAI,
  model: string,
  messages: ChatMessageInput[],
  geminiOptions?: GeminiInteractionsOptions,
  telemetryRef?: CallTelemetryCapture,
  signal?: AbortSignal
): AsyncGenerator<string> {
  const maxRounds = Math.max(1, Math.min(6, geminiOptions?.maxToolRounds ?? 4));
  let previousId = geminiOptions?.previousInteractionId;
  let overrideInput: unknown;
  const allCitations: GeminiInteractionsCitation[] = [];
  let totalEmitted = false;

  for (let round = 0; round < maxRounds; round += 1) {
    throwIfAborted(signal);
    const payload = buildGeminiInteractionPayload(model, messages, {
      geminiOptions,
      overrideInput,
      previousInteractionIdOverride: previousId,
      stream: true,
    });
    const stream = await ai.interactions.create(
      payload as Parameters<typeof ai.interactions.create>[0]
    );

    let roundInteractionId = previousId;
    let finalOutcome: ReturnType<typeof extractGeminiInteractionOutcome> | null = null;
    const streamedCalls: Array<{
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }> = [];

    for await (const event of stream as AsyncIterable<{
      event_type?: string;
      interaction?: RawInteractionObject;
      step?: RawInteractionStep;
      delta?: { type?: string; text?: string };
    }>) {
      throwIfAborted(signal);
      if (event.interaction?.id) {
        roundInteractionId = event.interaction.id;
        geminiOptions?.onInteractionId?.(event.interaction.id);
      }
      if (
        event.event_type === 'step.delta' &&
        event.delta?.type === 'text' &&
        event.delta.text
      ) {
        totalEmitted = true;
        yield event.delta.text;
      }
      if (event.event_type === 'step.stop' && event.step) {
        if (event.step.type === 'function_call' && event.step.id && event.step.name) {
          streamedCalls.push({
            id: event.step.id,
            name: event.step.name,
            arguments:
              event.step.arguments && typeof event.step.arguments === 'object'
                ? event.step.arguments
                : {},
          });
        }
        const partial = extractGeminiInteractionOutcome({ steps: [event.step] });
        if (partial.citations.length > 0) {
          allCitations.push(...partial.citations);
          geminiOptions?.onCitations?.(allCitations);
        }
      }
      if (event.event_type === 'interaction.completed' && event.interaction) {
        finalOutcome = extractGeminiInteractionOutcome(event.interaction);
        if (finalOutcome.citations.length > 0) {
          allCitations.push(...finalOutcome.citations);
          geminiOptions?.onCitations?.(allCitations);
        }
        if (telemetryRef && finalOutcome.usage) {
          telemetryRef.usage = finalOutcome.usage;
        }
      }
    }

    const calls =
      streamedCalls.length > 0 ? streamedCalls : finalOutcome?.functionCalls || [];
    if (
      calls.length > 0 &&
      (geminiOptions?.functionTools?.length || 0) > 0 &&
      roundInteractionId &&
      round < maxRounds - 1
    ) {
      previousId = roundInteractionId;
      overrideInput = await executeGeminiFunctionCalls(calls, geminiOptions);
      continue;
    }

    if (!totalEmitted && finalOutcome?.text.trim()) {
      totalEmitted = true;
      yield finalOutcome.text;
    }
    break;
  }

  if (!totalEmitted) {
    throw new Error('Gemini Interactions devolvió un stream vacío.');
  }
}

export function toAnthropicMessages(messages: ChatMessageInput[]) {
  const systemTexts: string[] = [];
  const filtered: Array<{
    role: 'user' | 'assistant';
    content:
      | string
      | Array<
          | { type: 'text'; text: string }
          | {
              type: 'image';
              source: { type: 'base64'; media_type: string; data: string };
            }
        >;
  }> = [];
  for (const m of normalizeConversationMessages(messages)) {
    if (m.role === 'system') {
      if (m.content.trim()) systemTexts.push(m.content);
    } else if (m.images && m.images.length > 0) {
      const blocks: Array<
        | { type: 'text'; text: string }
        | {
            type: 'image';
            source: { type: 'base64'; media_type: string; data: string };
          }
      > = m.images.map((img) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: img.mimeType,
          data: img.base64,
        },
      }));
      if (m.content) blocks.push({ type: 'text', text: m.content });
      filtered.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: blocks,
      });
    } else {
      filtered.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      });
    }
  }
  return { systemTexts, filtered };
}

export function toOpenAIMessages(messages: ChatMessageInput[]) {
  return normalizeConversationMessages(messages).map((m) => {
    if (m.images && m.images.length > 0 && m.role === 'user') {
      return {
        role: m.role,
        content: [
          { type: 'text', text: m.content },
          ...m.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });
}

export function toOllamaMessages(messages: ChatMessageInput[]) {
  return normalizeConversationMessages(messages).map((m) => ({
    role: m.role,
    content: m.content,
    ...(m.images && m.images.length > 0
      ? { images: m.images.map((img) => img.base64) }
      : {}),
  }));
}

export function isZeroLimitFreeTierMessage(msg: string): boolean {
  return (
    /limit:\s*0\b/i.test(msg) &&
    (/free_tier|freetier|free tier/i.test(msg) || msg.includes('429'))
  );
}

export function isGeminiModelUnavailableError(msg: string): boolean {
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('no longer available') ||
    lower.includes('is not supported for generatecontent') ||
    (lower.includes('404') && lower.includes('models/'))
  );
}

export function extractSuggestedGeminiReplacement(msg: string): string | null {
  const match = String(msg || '').match(
    /use\s+(?:models\/)?(gemini-[a-z0-9.-]+)/i
  );
  return match ? match[1].trim() : null;
}

export function buildGeminiFallbackModels(
  cleanModel: string,
  errMsg: string
): string[] {
  const candidates: string[] = [];
  const pushUnique = (candidate: string | null | undefined) => {
    const clean = String(candidate || '').replace(/^models\//, '').trim();
    if (!clean || clean === cleanModel || candidates.includes(clean)) return;
    candidates.push(clean);
  };

  if (cleanModel === 'gemini-4-hydrogen') {
    pushUnique('gemini-3.5-flash-lite');
  } else {
    pushUnique('gemini-3.5-flash-lite');
    pushUnique('gemini-4-hydrogen');
  }

  const suggested = extractSuggestedGeminiReplacement(errMsg);
  if (suggested && !suggested.toLowerCase().includes('nano-banana')) {
    pushUnique(suggested);
  }
  return candidates;
}

export function formatGeminiError(
  err: unknown,
  modelName?: string,
  providerName?: string
): Error {
  const msg = redactSecrets(err instanceof Error ? err.message : String(err));
  const cleanModel = (modelName || '').replace(/^models\//, '').trim();
  const label = (providerName || 'Gemini').trim() || 'Gemini';
  if (isContextOverflowError(msg)) {
    return new Error(
      `Solicitud demasiado extensa para el límite de contexto o tokens del modelo "${cleanModel || label}" (HTTP 400). (${msg})`
    );
  }
  if (isZeroLimitFreeTierMessage(msg)) {
    return new Error(
      `El modelo "${cleanModel || 'seleccionado'}" tiene límite 0 en el plan gratuito de ${label} (requiere plan de pago / facturación habilitada). Para usar ${label} GRATIS sin pagar, cambia el modelo a "gemini-3.5-flash-lite" o "gemini-4-hydrogen" en Proveedores. (${msg})`
    );
  }
  if (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('429') ||
    msg.toLowerCase().includes('quota')
  ) {
    return new Error(
      `Cuota agotada en ${label} (429): esta API Key alcanzó su límite gratuito por minuto o día. Cambia a otra API Key o espera a que se reinicie el límite. (${msg})`
    );
  }
  if (isTransientHighDemandError(msg)) {
    return new Error(
      `Saturación temporal en ${label} (503): el modelo "${cleanModel || 'seleccionado'}" tiene alta demanda en este momento. Tu API Key está bien; vuelve a intentar en unos segundos o prueba con "gemini-4-hydrogen". (${msg})`
    );
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('API key not valid')) {
    return new Error(
      `Error de autenticación en ${label} (401/400): Google rechazó la API Key recuperada (API_KEY_INVALID). Verifica la credencial almacenada para ${label} en Proveedores / Firebase. (${msg})`
    );
  }
  if (msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return new Error(
      `Permiso denegado en ${label} (403): la API Key de ${label} no tiene autorización para este modelo o endpoint. (${msg})`
    );
  }
  if (msg.toLowerCase().includes('interactions api')) {
    return new Error(
      `Este modelo solo soporta la Interactions API de ${label} y no chat estándar. Selecciona un modelo de chat como "gemini-3.5-flash-lite" o "gemini-4-hydrogen" en Proveedores. (${msg})`
    );
  }
  if (msg.includes('NOT_FOUND') || msg.includes('is not found') || msg.includes('no longer available')) {
    return new Error(
      `Modelo no disponible en ${label} (404). Pulsa "Ver modelos" o usa un modelo activo como "gemini-3.5-flash-lite" o "gemini-4-hydrogen". (${msg})`
    );
  }
  return err instanceof Error ? err : new Error(msg);
}

export interface CallTelemetryCapture {
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    reasoningTokens?: number;
    cachedTokens?: number;
    totalTokens?: number;
  };
  headers?: Record<string, string>;
  onHeaders?: (headers: Headers) => void;
  retiredModels?: string[];
}
