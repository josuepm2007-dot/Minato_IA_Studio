// Proveedores: migración/validación de endpoints y transporte HTTP/SSE de bajo nivel.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { ChatMessageInput, ProviderConfig, ProviderType } from '../types.ts';
import { isAnyEncryptedSecret } from '../credentialService.ts';
import { isLocalLoopbackUrl, validateEndpointUrl } from '../netGuard.ts';
import { resolveAuthorizedLocalKind, validateLocalProviderUrl } from '../localProviderPolicy.ts';
import { GoogleGenAI } from '@google/genai';
import { isKeyOptionalRemoteUrl, resolveProviderType } from './presets.ts';
import { resolveAbortError, throwIfAborted } from './errors.ts';

export function detectPollinationsBalanceError(url: string, text: string): string | null {
  if (!url.toLowerCase().includes('pollinations.ai')) return null;
  if (
    /(that is more than your balance|enter\.pollinations\.ai\/top-up|this request needs about \$|insufficient pollen|pollen balance|requires? pollen|need .* pollen)/i.test(
      text
    )
  ) {
    return 'Saldo de Pollinations insuficiente para este modelo (requiere créditos Pollen en enter.pollinations.ai). Cambia a otro proveedor como Groq, Gemini u OpenRouter.';
  }
  return null;
}

export function migrateDeprecatedProviderUrl(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (/^https:\/\/models\.inference\.ai\.azure\.com(?:\/|$)/i.test(clean)) {
    return 'https://models.github.ai/inference/chat/completions';
  }
  return clean;
}

export function migrateDeprecatedProviderModel(
  providerName: string,
  url: string,
  model: string
): string {
  const lowerProv = String(providerName || '').toLowerCase();
  const lowerUrl = String(url || '').toLowerCase();
  const cleanModel = String(model || '').trim();
  if (lowerProv.includes('nvidia') || lowerUrl.includes('nvidia.com')) {
    if (
      cleanModel === 'meta/llama-3.3-70b-instruct' ||
      cleanModel === 'nvidia/llama-3.1-nemotron-70b-instruct'
    ) {
      return 'nvidia/llama-3.3-nemotron-super-49b-v1.5';
    }
  }
  return cleanModel;
}

export function isRetiredGitHubModelsUrl(rawUrl: string): boolean {
  try {
    const host = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
    return host === 'models.inference.ai.azure.com' || host === 'models.github.ai';
  } catch {
    return false;
  }
}

export function assertProviderEndpointActive(rawUrl: string): void {
  if (isRetiredGitHubModelsUrl(rawUrl)) {
    throw new Error(
      'GitHub Models (models.inference.ai.azure.com / models.github.ai) fue retirado oficialmente el 30 de julio de 2026 y ya no procesa inferencia ni listado de modelos. Configura un proveedor vigente como Groq, Google Gemini, OpenRouter o Azure AI Foundry.'
    );
  }
}

export function findProviderUrlPlaceholderIssue(rawUrl: string): string | null {
  const clean = String(rawUrl || '').trim();
  if (!clean) return 'Falta la URL del endpoint.';
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    decoded = clean;
  }
  const match =
    clean.match(
      /(\{[A-Za-z0-9_.-]{2,40}\}|%7B[A-Za-z0-9_.-]{2,40}%7D|<[A-Za-z0-9_.-]{2,40}>|%3C[A-Za-z0-9_.-]{2,40}%3E)/i
    ) ||
    decoded.match(/(\{[A-Za-z0-9_.-]{2,40}\}|<[A-Za-z0-9_.-]{2,40}>)/i);
  const token = match?.[1];
  const lower = decoded.toLowerCase();
  if (
    lower.includes('cloudflare.com/client/v4/accounts/') &&
    (token ||
      /\/accounts\/(?:account_id|your_account_id|tu_account_id)(?:\/|$)/i.test(lower))
  ) {
    return `Proveedor no configurado: reemplaza "${token || 'ACCOUNT_ID'}" por tu Account ID real de Cloudflare Workers AI.`;
  }
  if (token) {
    return `Configuración incompleta: la URL contiene el marcador "${token}" sin reemplazar.`;
  }
  return null;
}

export function assertUsableApiKey(
  providerName: string,
  cleanKey: string,
  validatedUrl: string,
  ptype: Exclude<ProviderType, 'auto'>
): void {
  if (cleanKey && isAnyEncryptedSecret(cleanKey)) {
    throw new Error(
      `Error de descifrado/configuración en ${providerName}: la credencial permanece cifrada y no puede enviarse en cabeceras HTTP.`
    );
  }
  if (
    ptype !== 'ollama' &&
    ptype !== 'lm_studio' &&
    !isLocalLoopbackUrl(validatedUrl) &&
    !isKeyOptionalRemoteUrl(validatedUrl) &&
    !cleanKey
  ) {
    throw new Error(`Configuración incompleta: ${providerName}`);
  }
}

export function detectProviderConfigIssue(
  name: string,
  cfg: Pick<ProviderConfig, 'type' | 'url' | 'model' | 'key' | 'backupKeys'> & {
    decryptionIssue?: string;
  }
): { issue: string; incomplete: boolean } | null {
  const url = String(cfg.url || '').trim();
  const model = String(cfg.model || '').trim();
  if (!url || !model) {
    return {
      issue: !url ? 'Falta configurar la URL del endpoint.' : 'Falta configurar el modelo.',
      incomplete: true,
    };
  }
  if (isRetiredGitHubModelsUrl(url)) {
    return {
      issue: 'Endpoint retirado oficialmente (GitHub Models descontinuado en julio de 2026).',
      incomplete: true,
    };
  }
  const placeholderIssue = findProviderUrlPlaceholderIssue(url);
  if (placeholderIssue) {
    return { issue: placeholderIssue, incomplete: true };
  }
  const ptype = resolveProviderType(name, cfg);
  const localKind = resolveAuthorizedLocalKind(name, ptype, url);
  if (localKind) {
    try {
      validateLocalProviderUrl(url, localKind);
    } catch (err: unknown) {
      return {
        issue: err instanceof Error ? err.message : 'Endpoint local inválido.',
        incomplete: true,
      };
    }
  } else {
    try {
      validateEndpointUrl(url);
      if (isLocalLoopbackUrl(url)) {
        return {
          issue: 'Dirección loopback restringida para proveedores remotos.',
          incomplete: true,
        };
      }
    } catch (err: unknown) {
      return {
        issue: err instanceof Error ? err.message : 'Endpoint URL inválido.',
        incomplete: true,
      };
    }
  }
  if (cfg.decryptionIssue) {
    return {
      issue: cfg.decryptionIssue,
      incomplete: false,
    };
  }
  if (cfg.key && isAnyEncryptedSecret(cfg.key)) {
    return {
      issue: 'Error de descifrado AES-GCM: la API Key está cifrada y no se pudo descifrar.',
      incomplete: false,
    };
  }
  const hasAnyBackup = (cfg.backupKeys || []).some(
    (b) => b.enabled !== false && !b.exhausted && Boolean(b.key) && !isAnyEncryptedSecret(b.key)
  );
  if (
    !cfg.key &&
    !hasAnyBackup &&
    ptype !== 'ollama' &&
    ptype !== 'lm_studio' &&
    !isLocalLoopbackUrl(url) &&
    !isKeyOptionalRemoteUrl(url)
  ) {
    return {
      issue: 'Sin API Key configurada para este proveedor remoto.',
      incomplete: false,
    };
  }
  return null;
}

export async function readUpstreamJson<T>(res: Response, providerName: string): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${providerName} devolvió una respuesta vacía (HTTP ${res.status}).`);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (trimmed === 'OK' && providerName.toLowerCase().includes('github')) {
      throw new Error(
        'GitHub Models fue retirado oficialmente el 30 de julio de 2026 (su endpoint ahora responde texto plano "OK" sin inferencia). Cambia a Groq, Google Gemini, OpenRouter o Azure AI Foundry.'
      );
    }
    if (trimmed.startsWith('<')) {
      throw new Error(
        `${providerName} devolvió HTML en lugar de JSON (HTTP ${res.status}). Verifica que el Endpoint sea correcto.`
      );
    }
    throw new Error(
      `${providerName} devolvió una respuesta que no es JSON válido: ${trimmed.slice(0, 180)}`
    );
  }
}

export async function readWithIdleTimeout<T>(
  promise: Promise<T>,
  idleTimeoutMs: number,
  externalSignal?: AbortSignal
): Promise<T> {
  throwIfAborted(externalSignal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `El stream del proveedor dejó de responder durante ${Math.round(idleTimeoutMs / 1000)}s.`
            )
          );
        }, idleTimeoutMs);
        if (externalSignal) {
          onAbort = () => {
            if (timer) clearTimeout(timer);
            reject(resolveAbortError(externalSignal));
          };
          externalSignal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal && onAbort) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

export async function* iterateLines(
  body: ReadableStream<Uint8Array> | null,
  idleTimeoutMs = 60_000,
  externalSignal?: AbortSignal
): AsyncGenerator<string> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await readWithIdleTimeout(
        reader.read(),
        idleTimeoutMs,
        externalSignal
      );
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        yield line.trim();
      }
    }
    const tail = buffer.trim();
    if (tail) yield tail;
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// --- Provider Clients ---

export function createGeminiClient(apiKey: string, validatedUrl: string) {
  const cleanUrl = validatedUrl.trim().replace(/\/+$/, '');
  const versionMatch = cleanUrl.match(/\/(v1alpha|v1beta|v1)$/i);
  const apiVersion = versionMatch ? versionMatch[1].toLowerCase() : 'v1beta';
  const baseWithoutVersion = versionMatch
    ? cleanUrl.slice(0, -versionMatch[0].length)
    : cleanUrl;
  const isGoogleDefaultHost =
    !baseWithoutVersion ||
    baseWithoutVersion === 'https://generativelanguage.googleapis.com';

  return new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      ...(isGoogleDefaultHost ? {} : { baseUrl: baseWithoutVersion }),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function normalizeConversationMessages(
  messages: ChatMessageInput[]
): ChatMessageInput[] {
  const systemParts: string[] = [];
  const chatTurns: ChatMessageInput[] = [];

  for (const msg of messages) {
    const content = String(msg.content || '').trim();
    const images = msg.images && msg.images.length > 0 ? msg.images : undefined;
    if (!content && !images) continue;

    if (msg.role === 'system') {
      if (content) systemParts.push(content);
      continue;
    }

    const last = chatTurns[chatTurns.length - 1];
    if (last && last.role === msg.role) {
      last.content = [last.content, content].filter(Boolean).join('\n\n');
      if (images) {
        last.images = [...(last.images || []), ...images];
      }
    } else {
      chatTurns.push({
        role: msg.role,
        content,
        ...(images ? { images: [...images] } : {}),
      });
    }
  }

  if (chatTurns.length > 0 && chatTurns[0].role === 'assistant') {
    chatTurns.unshift({
      role: 'user',
      content: '[Contexto previo de la conversación activa]',
    });
  }

  const normalized: ChatMessageInput[] = [];
  if (systemParts.length > 0) {
    normalized.push({ role: 'system', content: systemParts.join('\n\n') });
  }
  normalized.push(...chatTurns);
  return normalized;
}

export function buildGeminiSdkArgs(
  model: string,
  messages: ChatMessageInput[],
  abortSignal?: AbortSignal
) {
  const systemTexts: string[] = [];
  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    >;
  }> = [];
  for (const msg of normalizeConversationMessages(messages)) {
    const text = String(msg.content || '');
    const images = msg.images || [];
    if (!text && images.length === 0) continue;
    if (msg.role === 'system') {
      if (text) systemTexts.push(text);
    } else {
      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];
      for (const img of images) {
        parts.push({
          inlineData: { mimeType: img.mimeType, data: img.base64 },
        });
      }
      if (text) parts.push({ text });
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      });
    }
  }
  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '' }] });
  }
  const config: { systemInstruction?: string; abortSignal?: AbortSignal } = {};
  if (systemTexts.length > 0) {
    config.systemInstruction = systemTexts.join('\n\n');
  }
  if (abortSignal) {
    config.abortSignal = abortSignal;
  }
  return {
    model: model.replace(/^models\//, ''),
    contents,
    config: Object.keys(config).length > 0 ? config : undefined,
  };
}
