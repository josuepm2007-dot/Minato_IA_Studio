// Proveedores: errores HTTP, cuotas, abortos, sonda local y formato de errores upstream.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import { redactSecrets } from '../credentialService.ts';
import { computeBackoffWithJitterMs, normalizeHeadersRecord } from '../resilience/keyEngine.ts';
import { isContextOverflowError } from '../contextBudgetManager.ts';
import type { AiErrorCategory } from '../types.ts';
import { validateLocalProviderUrl } from '../localProviderPolicy.ts';
import { safeFetch } from '../netGuard.ts';
import { PROVIDER_PRESETS, sanitizeApiKey } from './presets.ts';

export class HttpProviderError extends Error {
  status?: number;
  headers?: Record<string, string>;

  constructor(
    message: string,
    status?: number,
    headers?: Headers | Record<string, string> | null
  ) {
    super(redactSecrets(message));
    this.name = 'HttpProviderError';
    this.status = status;
    this.headers = headers ? normalizeHeadersRecord(headers) : undefined;
  }
}

export function maskApiKey(raw: unknown): string {
  const clean = sanitizeApiKey(raw);
  if (!clean) return '';
  if (clean.length <= 8) {
    return `••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function isSharedUpstreamFreePoolError(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('upstream_provider_shared_pool') ||
    lower.includes('temporarily rate-limited upstream') ||
    lower.includes('pool gratuito compartido en openrouter') ||
    (lower.includes(':free') && lower.includes('rate-limited upstream'))
  );
}

export function isUpstreamServiceOverloadedError(
  message: string,
  status?: number
): boolean {
  const raw = String(message || '');
  const lower = raw.toLowerCase();
  if (!lower) return false;
  if (isBillingOrBalanceDetail(raw) || isContextOverflowError(raw, status)) {
    return false;
  }
  if (
    lower.includes('tokens per minute') ||
    lower.includes('requests per minute') ||
    lower.includes('(tpm)') ||
    lower.includes('(rpm)') ||
    lower.includes('tokens per day') ||
    lower.includes('requests per day') ||
    lower.includes('rate_limit_exceeded')
  ) {
    return false;
  }
  return (
    /"code"\s*:\s*"?1305"?/i.test(raw) ||
    /\bc[oó]digo\s+1305\b/i.test(raw) ||
    lower.includes('service may be temporarily overloaded') ||
    lower.includes('service is temporarily overloaded') ||
    lower.includes('server is temporarily overloaded') ||
    lower.includes('saturación temporal en los servidores') ||
    (lower.includes('temporarily overloaded') && !lower.includes('quota'))
  );
}

export function isQuotaOrKeyError(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  if (!lower) return false;
  if (
    isSharedUpstreamFreePoolError(lower) ||
    isUpstreamServiceOverloadedError(message) ||
    isContextOverflowError(message) ||
    lower.includes('model_terms_required') ||
    lower.includes('model_not_found') ||
    lower.includes('solo soporta la interactions api') ||
    lower.includes('requiere plan de pago') ||
    lower.includes('límite 0 en el plan gratuito')
  ) {
    return false;
  }
  return (
    lower.includes('429') ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('insufficient_quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('cuota') ||
    lower.includes('agotad') ||
    lower.includes('tokens per') ||
    lower.includes('requests per') ||
    lower.includes('credits') ||
    lower.includes('billing') ||
    lower.includes('balance is insufficient') ||
    lower.includes('insufficient balance') ||
    lower.includes('no resource package') ||
    lower.includes('please recharge') ||
    lower.includes('verified payment card') ||
    lower.includes('payment card') ||
    lower.includes('topping up credits') ||
    lower.includes('paquete de recursos') ||
    lower.includes('tarjeta de pago') ||
    lower.includes('recargar créditos') ||
    lower.includes('facturación') ||
    lower.includes('model_locked') ||
    lower.includes('more than your balance') ||
    lower.includes('saldo de pollinations insuficiente') ||
    lower.includes('402') ||
    lower.includes('423') ||
    lower.includes('suscripción') ||
    lower.includes('subscription') ||
    lower.includes('401') ||
    lower.includes('invalid_api_key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('error de autenticación') ||
    lower.includes('expired') ||
    lower.includes('deactivated') ||
    lower.includes('permission_denied') ||
    lower.includes('permiso denegado')
  );
}

export function isBillingOrBalanceDetail(cleanDetail: string): boolean {
  const lower = cleanDetail.toLowerCase();
  return (
    lower.includes('billing_no_api_budget_configured') ||
    lower.includes('payment_method_required') ||
    lower.includes('verified payment card') ||
    lower.includes('payment card') ||
    lower.includes('add one on the billing') ||
    lower.includes('billing page') ||
    lower.includes('topping up credits') ||
    lower.includes('balance is insufficient') ||
    lower.includes('insufficient balance') ||
    lower.includes('no resource package') ||
    lower.includes('please recharge') ||
    /"code"\s*:\s*"?1113"?/i.test(cleanDetail) ||
    lower.includes('insufficient_quota') ||
    lower.includes('quota_exceeded') ||
    lower.includes('model_locked') ||
    lower.includes('need a subscription') ||
    lower.includes('more than your balance') ||
    lower.includes('saldo insuficiente') ||
    lower.includes('credito') ||
    lower.includes('créditos')
  );
}

export function formatAuthError(
  code: number,
  detail: string,
  providerName?: string,
  url?: string
): string {
  const { text: cleanDetail } = sanitizeUpstreamErrorDetail(detail);
  const lowerDetail = cleanDetail.toLowerCase();
  const lowerUrl = (url || '').toLowerCase();
  const lowerName = (providerName || '').toLowerCase();

  if (isBillingOrBalanceDetail(cleanDetail)) {
    if (lowerUrl.includes('aionlabs.ai') || lowerDetail.includes('aionlabs.ai')) {
      return `Acceso restringido por verificación de facturación en AionLabs (HTTP ${code}): el nivel gratuito exige registrar una tarjeta de pago verificada o recargar créditos en https://api.aionlabs.ai/app/billing/ (tu API Key es válida, pero la cuenta aún no está verificada). (${cleanDetail})`;
    }
    if (
      lowerDetail.includes('verified payment card') ||
      lowerDetail.includes('payment card') ||
      lowerDetail.includes('billing page') ||
      lowerDetail.includes('topping up credits') ||
      lowerDetail.includes('payment_method_required')
    ) {
      return `Acceso restringido por facturación o verificación de tarjeta (HTTP ${code}): el proveedor exige registrar una tarjeta de pago verificada o recargar créditos en su panel de facturación (tu API Key puede ser válida, pero la cuenta requiere verificación). (${cleanDetail})`;
    }
    return `Saldo, cuota o suscripción requerida (HTTP ${code}): esta cuenta no tiene créditos o plan activo suficiente en el proveedor. (${cleanDetail})`;
  }

  let hint = '';
  if (lowerUrl.includes('groq.com') || lowerName.includes('groq')) {
    hint =
      ' En Groq la clave debe empezar por "gsk_" (creada en console.groq.com/keys), sin comillas ni el texto "Bearer".';
  } else if (lowerUrl.includes('openrouter.ai') || lowerName.includes('openrouter')) {
    if (
      lowerDetail.includes('missing authentication header') ||
      lowerDetail.includes('no auth credentials')
    ) {
      return `Error de configuración/autenticación en OpenRouter (HTTP ${code}): falta la cabecera Authorization Bearer o la credencial no pudo descifrarse antes del envío. (${cleanDetail})`;
    }
    hint = ' En OpenRouter la clave suele empezar por "sk-or-".';
  } else if (lowerUrl.includes('mistral.ai') || lowerName.includes('mistral')) {
    hint = ' Verifica que hayas copiado una API Key válida de console.mistral.ai.';
  } else if (lowerUrl.includes('nvidia.com') || lowerName.includes('nvidia')) {
    if (
      lowerDetail.includes('jwt') ||
      lowerDetail.includes('dot delimiter')
    ) {
      return `Error de autenticación en NVIDIA NIM (HTTP ${code}): el gateway rechazó el token por serialización JWT inválida (${cleanDetail}). Esto ocurre si la credencial está cifrada, corrupta o no corresponde a una API Key válida de NVIDIA NIM ("nvapi-...").`;
    }
    hint = ' En NVIDIA NIM la clave suele empezar por "nvapi-".';
  } else if (lowerUrl.includes('anthropic.com') || lowerName.includes('anthropic')) {
    hint = ' En Anthropic la clave debe empezar por "sk-ant-".';
  } else if (lowerUrl.includes('sambanova.ai') || lowerName.includes('sambanova')) {
    hint = ' Verifica tu API Key y método de pago en cloud.sambanova.ai/plans/billing.';
  } else if (lowerUrl.includes('siliconflow.') || lowerName.includes('siliconflow')) {
    hint = ' Verifica tu API Key y saldo disponible en cloud.siliconflow.com/account/ak.';
  } else if (lowerUrl.includes('scaleway.ai') || lowerName.includes('scaleway')) {
    hint = ' Verifica tu Secret Key IAM y estado de facturación en console.scaleway.com/iam/api-keys.';
  } else if (lowerUrl.includes('cohere.ai') || lowerName.includes('cohere')) {
    hint = ' En Cohere el endpoint /compatibility/v1/chat/completions exige Authorization: Bearer <COHERE_API_KEY> descifrada e íntegra (dashboard.cohere.com/api-keys).';
  } else if (lowerUrl.includes('pollinations.ai') || lowerName.includes('pollinations')) {
    hint = ' En gen.pollinations.ai se requiere una API Key válida (enter.pollinations.ai/keys); sin clave devuelve HTTP 401. Solo el endpoint legacy text.pollinations.ai/openai acepta peticiones públicas con límites estrictos.';
  } else if (lowerUrl.includes('huggingface.co') || lowerName.includes('hugging')) {
    hint = ' En Hugging Face crea un token con permisos de Inference Providers y saldo/plan PRO en huggingface.co/settings/tokens.';
  }
  return `Error de autenticación (${code})${providerName ? ` en ${providerName}` : ''}: verifica tu API Key y permisos.${hint} ${cleanDetail}`.trim();
}

export function isTransientHighDemandError(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily') ||
    lower.includes('try again later') ||
    lower.includes('502') ||
    lower.includes('504')
  );
}

export function resolveAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.message.trim()) {
    return reason;
  }
  if (typeof reason === 'string' && reason.trim()) {
    return new Error(reason.trim());
  }
  return new Error('Solicitud cancelada por el usuario.');
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw resolveAbortError(signal);
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    return Promise.reject(resolveAbortError(signal));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(resolveAbortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export interface RecoveryAttemptTrace {
  originalError?: string;
  originalErrorCategory?: AiErrorCategory;
  contextSentTokens: number;
  contextAllowedTokens: number;
  retries: number;
  keyRotations: number;
  rotatedKeyIds: string[];
  alternativeProvidersTried: string[];
  recovered: boolean;
  durationMs: number;
}

export const LOCAL_PROBE_CACHE_TTL_MS = 10_000;
export const localProbeCache = new Map<string, { reachable: boolean; checkedAt: number; reason?: string }>();
export let customLocalProbeFn:
  | ((url: string, kind: 'ollama' | 'lm_studio', timeoutMs: number) => Promise<{ reachable: boolean; reason?: string }>)
  | null = null;

export function setLocalProviderProbeForTests(
  fn:
    | ((url: string, kind: 'ollama' | 'lm_studio', timeoutMs: number) => Promise<{ reachable: boolean; reason?: string }>)
    | null
): void {
  customLocalProbeFn = fn;
  localProbeCache.clear();
}

export function clearLocalProviderProbeCache(): void {
  localProbeCache.clear();
}

export async function probeLocalProviderReachable(
  rawUrl: string,
  kind: 'ollama' | 'lm_studio',
  timeoutMs = 1_500
): Promise<{ reachable: boolean; reason?: string; cached?: boolean }> {
  let validatedUrl: string;
  try {
    validatedUrl = validateLocalProviderUrl(rawUrl, kind);
  } catch (err: unknown) {
    return {
      reachable: false,
      reason: err instanceof Error ? err.message : 'URL local inválida.',
    };
  }
  const cacheKey = `${kind}::${validatedUrl}`;
  const cached = localProbeCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < LOCAL_PROBE_CACHE_TTL_MS) {
    return { reachable: cached.reachable, reason: cached.reason, cached: true };
  }
  if (customLocalProbeFn) {
    const res = await customLocalProbeFn(validatedUrl, kind, timeoutMs);
    localProbeCache.set(cacheKey, { ...res, checkedAt: Date.now() });
    return res;
  }
  try {
    const parsed = new URL(validatedUrl);
    const probePath = kind === 'ollama' ? '/api/tags' : '/v1/models';
    const probeUrl = `${parsed.origin}${probePath}`;
    const res = await fetchWithTimeout(
      probeUrl,
      { method: 'GET', headers: { Accept: 'application/json' } },
      timeoutMs,
      undefined,
      true
    );
    const ok = res.ok || res.status < 500;
    const outcome = {
      reachable: ok,
      reason: ok ? undefined : `Servidor local ${kind} respondió HTTP ${res.status}.`,
    };
    localProbeCache.set(cacheKey, { ...outcome, checkedAt: Date.now() });
    return outcome;
  } catch (err: unknown) {
    const outcome = {
      reachable: false,
      reason: `Servidor local ${kind} no accesible en ${validatedUrl}: ${err instanceof Error ? err.message : String(err)}`,
    };
    localProbeCache.set(cacheKey, { ...outcome, checkedAt: Date.now() });
    return outcome;
  }
}

export function computeRateLimitWaitMs(
  retryAfterMs: number | null | undefined,
  attemptIndex: number,
  hasAnotherHealthyKey: boolean
): number {
  if (hasAnotherHealthyKey) {
    // Immediately rotate to a healthy backup key instead of stalling on the exhausted key
    return Math.min(200, computeBackoffWithJitterMs(0, 40, 120));
  }
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(15_000, Math.max(100, Math.round(retryAfterMs)));
  }
  return computeBackoffWithJitterMs(Math.min(4, Math.max(0, attemptIndex - 1)), 220, 2_000);
}

export function sortFallbackTargetsForOverflow<
  T extends { provider: string; modelOverride?: string }
>(
  remainingTargets: T[],
  resolveWindow: (target: T) => number
): T[] {
  return remainingTargets
    .map((target, idx) => ({ target, idx, win: resolveWindow(target) }))
    .sort((a, b) => {
      if (b.win !== a.win) return b.win - a.win;
      return a.idx - b.idx;
    })
    .map((item) => item.target);
}

export function createLinkedController(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { controller: AbortController; timedOut: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let isTimedOut = false;
  const timer = setTimeout(() => {
    isTimedOut = true;
    controller.abort(
      new Error(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s). El proveedor tardó demasiado en responder.`)
    );
  }, timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    controller,
    timedOut: () => isTimedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function sanitizeUpstreamErrorDetail(rawDetail: string): {
  text: string;
  isHtml: boolean;
} {
  const raw = String(rawDetail || '').trim();
  if (!raw) return { text: '', isHtml: false };
  const isHtml =
    /^\s*<(?:!doctype\s+html|html|head|body|title|h1|p|div|pre)\b/i.test(raw) ||
    /<\/(?:html|head|body|title|h1|p)>/i.test(raw);
  if (!isHtml) {
    return { text: raw.replace(/\s+/g, ' ').trim(), isHtml: false };
  }
  const withoutScripts = raw
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
  const textWithBreaks = withoutScripts
    .replace(/<\/(?:title|h1|h2|h3|p|div|li|br|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const line of textWithBreaks.split(/\r?\n/)) {
    const cleanLine = line.replace(/\s+/g, ' ').trim();
    if (!cleanLine) continue;
    const key = cleanLine.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(cleanLine);
  }
  const summarized = (parts.join(' — ') || 'Not Found').slice(0, 280).trim();
  return { text: summarized, isHtml: true };
}

export function extractNotFoundRoutePath(cleanDetail: string): string | null {
  if (!cleanDetail.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(cleanDetail) as { path?: unknown; error?: unknown };
    if (typeof parsed.path === 'string' && parsed.path.trim()) {
      return parsed.path.trim();
    }
  } catch {
    // fallback regex if truncated JSON
    const m = cleanDetail.match(/"path"\s*:\s*"([^"]{1,160})"/i);
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

export function findPresetPathForOrigin(parsed: URL): string | null {
  const origin = parsed.origin.toLowerCase();
  for (const preset of Object.values(PROVIDER_PRESETS)) {
    try {
      const pUrl = new URL(preset.url);
      if (pUrl.origin.toLowerCase() === origin && preset.type === 'openai_compatible') {
        return pUrl.pathname;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function resolveOpenAICompatibleChatUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return trimmed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (host === 'text.pollinations.ai' && cleanPath === '/openai') {
    return trimmed;
  }
  if (!cleanPath) {
    const presetPath = findPresetPathForOrigin(parsed);
    if (presetPath) {
      parsed.pathname = presetPath;
      return parsed.toString();
    }
  }
  if (/(?:\/chat\/completions|\/completions|\/responses|\/messages)$/i.test(cleanPath)) {
    return trimmed;
  }
  if (/^\/client\/v4\/accounts\/[^/]+\/ai$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/v1/chat/completions`;
    return parsed.toString();
  }
  if (
    /(?:\/v\d+(?:beta)?(?:\/openai)?|\/openai\/v\d+|\/v\d+\/openai|\/compatible-mode\/v\d+|\/inference(?:\/v\d+)?|\/ai\/v\d+)$/i.test(
      cleanPath
    )
  ) {
    parsed.pathname = `${cleanPath}/chat/completions`;
    return parsed.toString();
  }
  return trimmed;
}

export function resolveOpenAICompatibleModelsUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return trimmed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed.replace(/\/chat\/completions$|\/completions$/, '/models');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath) {
    const presetPath = findPresetPathForOrigin(parsed);
    if (presetPath) {
      parsed.pathname = presetPath.replace(
        /\/(?:chat\/completions|completions|responses)$/i,
        '/models'
      );
      return parsed.toString();
    }
  }
  if (/\/models$/i.test(cleanPath)) {
    return parsed.toString();
  }
  if (/(?:\/chat\/completions|\/completions|\/responses)$/i.test(cleanPath)) {
    parsed.pathname = cleanPath.replace(
      /\/(?:chat\/completions|completions|responses)$/i,
      '/models'
    );
    return parsed.toString();
  }
  if (/^\/client\/v4\/accounts\/[^/]+\/ai$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/v1/models`;
    return parsed.toString();
  }
  if (
    /(?:\/v\d+(?:beta)?(?:\/openai)?|\/openai\/v\d+|\/v\d+\/openai|\/compatible-mode\/v\d+|\/inference(?:\/v\d+)?|\/ai\/v\d+)$/i.test(
      cleanPath
    )
  ) {
    parsed.pathname = `${cleanPath}/models`;
    return parsed.toString();
  }
  return trimmed.replace(/\/chat\/completions$|\/completions$/, '/models');
}

export function formatGenericProviderHttpError(
  status: number,
  rawDetail: string,
  url: string,
  providerLabel?: string
): string {
  const { text: cleanDetail, isHtml } = sanitizeUpstreamErrorDetail(rawDetail);
  const lowerDetail = cleanDetail.toLowerCase();
  const lowerUrl = String(url || '').toLowerCase();
  if (
    (status === 404 || lowerDetail.includes('7003')) &&
    (lowerDetail.includes('could not route to') ||
      lowerDetail.includes('/client/v4/accounts/') ||
      lowerDetail.includes('%7baccount_id%7d') ||
      lowerDetail.includes('{account_id}') ||
      lowerUrl.includes('api.cloudflare.com/client/v4/accounts/'))
  ) {
    return `Endpoint de Cloudflare Workers AI inválido (HTTP ${status}, código 7003): verifica que hayas reemplazado "{ACCOUNT_ID}" por tu Account ID real y que el Endpoint termine en "/ai/v1/chat/completions". (${cleanDetail})`;
  }
  if (isBillingOrBalanceDetail(cleanDetail)) {
    const isZhipuOrZai =
      lowerUrl.includes('api.z.ai') ||
      lowerUrl.includes('bigmodel.cn') ||
      lowerUrl.includes('zhipu') ||
      /"code"\s*:\s*"?1113"?/i.test(cleanDetail) ||
      lowerDetail.includes('no resource package');
    if (isZhipuOrZai) {
      return `Saldo o paquete de recursos agotado en Z.AI / BigModel (HTTP ${status}): esta cuenta no tiene saldo o paquete activo (código 1113). Recarga créditos en el panel del proveedor o cambia a otro proveedor. (${cleanDetail})`;
    }
    if (lowerUrl.includes('aionlabs.ai') || lowerDetail.includes('aionlabs.ai')) {
      return `Acceso restringido por verificación de facturación en AionLabs (HTTP ${status}): el nivel gratuito exige registrar una tarjeta de pago verificada o recargar créditos en https://api.aionlabs.ai/app/billing/. (${cleanDetail})`;
    }
  }
  if (isUpstreamServiceOverloadedError(cleanDetail, status)) {
    const isZai =
      lowerUrl.includes('api.z.ai') ||
      lowerUrl.includes('bigmodel.cn') ||
      lowerUrl.includes('zhipu') ||
      /"code"\s*:\s*"?1305"?/i.test(cleanDetail);
    if (isZai) {
      return `Saturación temporal en los servidores de Z.AI / BigModel (HTTP ${status}, código 1305): el servicio del proveedor está sobrecargado momentáneamente (tu API Key está bien). Inténtalo de nuevo en unos segundos o cambia temporalmente de proveedor. (${cleanDetail})`;
    }
    return `Saturación temporal en los servidores del proveedor (HTTP ${status}): el servicio remoto está sobrecargado momentáneamente (tu API Key está bien). Inténtalo de nuevo en unos segundos o cambia temporalmente de proveedor. (${cleanDetail})`;
  }
  if (status === 410) {
    const prefix = providerLabel ? `en ${providerLabel} ` : '';
    return `El endpoint o modelo configurado ${prefix}fue retirado oficialmente (HTTP 410 Gone). Actualiza la URL del proveedor o selecciona otro modelo/proveedor activo. (${cleanDetail || 'Gone'})`;
  }
  if (status === 404) {
    const prefix = providerLabel ? `en ${providerLabel} ` : '';
    const notFoundPath = !isHtml ? extractNotFoundRoutePath(cleanDetail) : null;
    const hint = isHtml
      ? `El servidor ${prefix}devolvió una página HTML (HTTP 404, recurso no encontrado).`
      : notFoundPath
        ? `El servidor ${prefix}devolvió HTTP 404 para la ruta "${notFoundPath}" (recurso no encontrado).`
        : `Endpoint o recurso no encontrado ${prefix}(HTTP 404).`;
    return `${hint} Verifica que la URL del proveedor incluya la ruta base correcta y el sufijo completo (por ejemplo "/chat/completions"). (${cleanDetail || 'Not Found'})`;
  }
  const labelPart = providerLabel ? ` en ${providerLabel}` : '';
  return `Error HTTP ${status}${labelPart}: ${cleanDetail || 'Sin detalle del proveedor'}`;
}

export function formatOpenAICompatibleHttpError(
  status: number,
  detail: string,
  url = ''
): string {
  const { text: cleanDetail, isHtml } = sanitizeUpstreamErrorDetail(detail);
  const lowerDetail = cleanDetail.toLowerCase();
  const lowerUrl = String(url || '').toLowerCase();
  if (isSharedUpstreamFreePoolError(cleanDetail)) {
    return `Saturación temporal del pool gratuito compartido en OpenRouter (HTTP ${status}): este modelo gratuito está limitado momentáneamente por el proveedor upstream (tu API Key está bien). Intenta de nuevo en unos segundos, usa "openrouter/free" o cambia a otro proveedor. (${cleanDetail})`;
  }
  if (
    status === 429 &&
    (lowerDetail.includes('tokens per minute') || lowerDetail.includes('(tpm)')) &&
    !isContextOverflowError(cleanDetail, status)
  ) {
    return `Límite temporal de tokens por minuto (TPM) alcanzado en la clave actual (HTTP ${status}). Rotando a otra clave disponible o proveedor alternativo. (${cleanDetail})`;
  }
  if (isContextOverflowError(cleanDetail, status)) {
    return `Solicitud demasiado extensa para el límite de contexto, salida o tokens por petición del modelo actual (HTTP ${status}). Reduce la longitud del contexto, historial o salida, o usa un modelo con mayor ventana. (${cleanDetail})`;
  }
  if (
    lowerUrl.includes('pollinations.ai') &&
    (lowerDetail.includes('free_limit') ||
      lowerDetail.includes('free limit reached') ||
      lowerDetail.includes('rate_limited') ||
      lowerDetail.includes('previous request is still running'))
  ) {
    return `Límite público temporal de Pollinations alcanzado (1 petición simultánea / cada 45s sin API Key). Espera unos segundos o configura una clave gratuita en enter.pollinations.ai. (${cleanDetail})`;
  }
  if (
    status === 402 ||
    status === 423 ||
    lowerDetail.includes('billing_no_api_budget_configured') ||
    lowerDetail.includes('payment_method_required') ||
    lowerDetail.includes('verified payment card') ||
    lowerDetail.includes('payment card') ||
    lowerDetail.includes('billing page') ||
    lowerDetail.includes('topping up credits') ||
    lowerDetail.includes('balance is insufficient') ||
    lowerDetail.includes('insufficient balance') ||
    lowerDetail.includes('no resource package') ||
    lowerDetail.includes('please recharge') ||
    /"code"\s*:\s*"?1113"?/i.test(cleanDetail) ||
    lowerDetail.includes('model_locked') ||
    lowerDetail.includes('need a subscription')
  ) {
    if (
      lowerUrl.includes('api.z.ai') ||
      lowerUrl.includes('bigmodel.cn') ||
      lowerUrl.includes('zhipu') ||
      /"code"\s*:\s*"?1113"?/i.test(cleanDetail) ||
      lowerDetail.includes('no resource package')
    ) {
      return `Saldo o paquete de recursos agotado en Z.AI / BigModel (HTTP ${status}): esta cuenta no tiene saldo suficiente ni paquete de recursos activo (código 1113). Recarga saldo en el panel del proveedor o cambia a Groq, Gemini u OpenRouter. (${cleanDetail})`;
    }
    if (lowerUrl.includes('aionlabs.ai') || lowerDetail.includes('aionlabs.ai')) {
      return `Acceso restringido por verificación de facturación en AionLabs (HTTP ${status}): el nivel gratuito exige registrar una tarjeta de pago verificada o recargar créditos en https://api.aionlabs.ai/app/billing/. (${cleanDetail})`;
    }
    if (lowerUrl.includes('mistral.ai')) {
      return `Plan o suscripción requerida en Mistral (HTTP ${status}): esta cuenta aún no tiene activado un plan o presupuesto de API. Entra en admin.mistral.ai (Billing / Subscriptions) para activar un plan o añadir presupuesto, o usa otro proveedor como Groq o Gemini. (${cleanDetail})`;
    }
    if (lowerUrl.includes('sambanova.ai')) {
      return `Método de pago o créditos requeridos en SambaNova (HTTP ${status}): SambaNova Cloud requiere añadir un método de pago o saldo activo en cloud.sambanova.ai/plans/billing. Si buscas uso gratuito, cambia a Groq, Gemini o Pollinations. (${cleanDetail})`;
    }
    if (lowerUrl.includes('siliconflow.')) {
      return `Saldo insuficiente en SiliconFlow (HTTP ${status}): esta cuenta no tiene créditos activos para este modelo. Recarga saldo en cloud.siliconflow.com o usa proveedores gratuitos como Groq, Gemini o Pollinations. (${cleanDetail})`;
    }
    if (lowerUrl.includes('scaleway.ai')) {
      return `Modelo bloqueado o saldo requerido en Scaleway (HTTP ${status}): Scaleway Generative APIs deshabilitó este modelo por límite o falta de facturación activa. Revisa console.scaleway.com o cambia a Groq, Gemini, OpenRouter o Cohere. (${cleanDetail})`;
    }
    if (lowerUrl.includes('pollinations.ai')) {
      return `Saldo de Pollinations insuficiente para este modelo (HTTP ${status}, requiere créditos Pollen en enter.pollinations.ai). Cambia a otro proveedor como Groq, Gemini u OpenRouter. (${cleanDetail})`;
    }
    return `Saldo, recarga o suscripción requerida (HTTP ${status}): esta cuenta no tiene créditos, método de pago verificado o plan activo para usar la API. Activa un plan/saldo en el proveedor o cambia a otra API Key. (${cleanDetail})`;
  }
  if (
    lowerDetail.includes('insufficient_quota') ||
    lowerDetail.includes('quota_exceeded') ||
    lowerDetail.includes('credit')
  ) {
    return `Cuota o créditos agotados (HTTP ${status}): esta API Key alcanzó su límite de saldo o créditos. Cambia a otra API Key para continuar. (${cleanDetail})`;
  }
  if (isUpstreamServiceOverloadedError(cleanDetail, status)) {
    const isZai =
      lowerUrl.includes('api.z.ai') ||
      lowerUrl.includes('bigmodel.cn') ||
      lowerUrl.includes('zhipu') ||
      /"code"\s*:\s*"?1305"?/i.test(cleanDetail);
    if (isZai) {
      return `Saturación temporal en los servidores de Z.AI / BigModel (HTTP ${status}, código 1305): el servicio del proveedor está sobrecargado momentáneamente (tu API Key está bien). Inténtalo de nuevo en unos segundos o cambia temporalmente de proveedor. (${cleanDetail})`;
    }
    return `Saturación temporal en los servidores del proveedor (HTTP ${status}): el servicio remoto está sobrecargado momentáneamente (tu API Key está bien). Inténtalo de nuevo en unos segundos o cambia temporalmente de proveedor. (${cleanDetail})`;
  }
  if (
    status === 429 ||
    lowerDetail.includes('rate_limit') ||
    lowerDetail.includes('quota')
  ) {
    return `Límite de velocidad temporal alcanzado (HTTP ${status}): demasiado tráfico en esta API Key. Rotando o esperando recuperación automática. (${cleanDetail})`;
  }
  if (status === 503 || status === 502 || status === 504) {
    return `Saturación temporal en los servidores del proveedor (HTTP ${status}). Es un pico momentáneo de demanda; inténtalo de nuevo en unos segundos. (${cleanDetail})`;
  }
  if (
    (status === 404 || lowerDetail.includes('7003')) &&
    (lowerDetail.includes('could not route to') ||
      lowerDetail.includes('/client/v4/accounts/') ||
      lowerDetail.includes('%7baccount_id%7d') ||
      lowerDetail.includes('{account_id}') ||
      (lowerUrl.includes('api.cloudflare.com/client/v4/accounts/') &&
        !lowerDetail.includes('model')))
  ) {
    if (
      lowerDetail.includes('%7baccount_id%7d') ||
      lowerDetail.includes('{account_id}') ||
      lowerDetail.includes('object identifier is invalid')
    ) {
      return `Endpoint de Cloudflare Workers AI inválido (HTTP ${status}, código 7003): no se reemplazó "{ACCOUNT_ID}" o el Account ID es incorrecto, o falta "/chat/completions" al final de la URL. Usa https://api.cloudflare.com/client/v4/accounts/TU_ACCOUNT_ID/ai/v1/chat/completions con tu ID real. (${cleanDetail})`;
    }
    return `Ruta de Cloudflare Workers AI no encontrada (HTTP ${status}, código 7003). Verifica tu Account ID y asegúrate de que el Endpoint termine en "/ai/v1/chat/completions". (${cleanDetail})`;
  }
  if (lowerDetail.includes('model_terms_required')) {
    return `Este modelo requiere aceptar términos adicionales en la consola del proveedor (o no es un modelo de chat estándar).${lowerUrl.includes('groq.com') ? ' Para chat en Groq te recomendamos usar "openai/gpt-oss-120b" o "openai/gpt-oss-20b".' : ''} (${cleanDetail})`;
  }
  if (
    lowerDetail.includes('model_not_found') ||
    lowerDetail.includes('invalid_model') ||
    lowerDetail.includes('invalid model') ||
    lowerDetail.includes('model does not exist') ||
    lowerDetail.includes('requested model is not available') ||
    lowerDetail.includes('is not compatible with this api') ||
    (status === 404 && !isHtml && lowerDetail.includes('model'))
  ) {
    if (lowerUrl.includes('groq.com')) {
      return `El modelo seleccionado no existe o fue retirado en Groq. Pulsa "Ver modelos" o usa "openai/gpt-oss-120b". (${cleanDetail})`;
    }
    if (lowerUrl.includes('mistral.ai')) {
      return `El modelo seleccionado no sirve para chat o no es válido en Mistral (ej. modelos OCR o de audio). Pulsa "Ver modelos" o usa "mistral-small-latest". (${cleanDetail})`;
    }
    if (lowerUrl.includes('cohere.ai')) {
      return `El modelo seleccionado no es compatible con chat en Cohere (ej. modelos parse, embed o rerank). Pulsa "Ver modelos" o usa "command-a-03-2025". (${cleanDetail})`;
    }
    if (lowerUrl.includes('deepseek.com')) {
      return `El modelo seleccionado no existe o fue retirado en DeepSeek. Usa "deepseek-flash" o "deepseek-v4-pro". (${cleanDetail})`;
    }
    if (lowerUrl.includes('cerebras.ai')) {
      return `El modelo seleccionado no existe o fue retirado en Cerebras. Pulsa "Ver modelos" o usa "gpt-oss-120b". (${cleanDetail})`;
    }
    if (lowerUrl.includes('siliconflow.')) {
      return `El modelo seleccionado no existe o no está activo en SiliconFlow. Pulsa "Ver modelos" para elegir uno disponible o usa "Qwen/Qwen3-8B". (${cleanDetail})`;
    }
    if (lowerUrl.includes('pollinations.ai')) {
      if (lowerDetail.includes(':classic')) {
        return `El endpoint público gratuito de Pollinations rechazó el alias clásico ("openai/gpt-6-luna:classic"). Configura una API Key gratuita en enter.pollinations.ai (o usa Groq, Gemini u OpenRouter) en Proveedores para ejecutar solicitudes sin caché. (${cleanDetail})`;
      }
      return `El modelo seleccionado no está disponible para chat en Pollinations. Pulsa "Ver modelos" o usa "openai". (${cleanDetail})`;
    }
    return `Modelo inválido o no compatible con chat (HTTP ${status}). Pulsa "Ver modelos" para elegir uno activo. (${cleanDetail})`;
  }
  if (status === 410) {
    return `Este endpoint o modelo fue retirado oficialmente por el proveedor (HTTP 410 Gone). Cambia a un modelo/proveedor activo o actualiza la URL configurada. (${cleanDetail || 'Gone'})`;
  }
  if (status === 404) {
    const notFoundPath = !isHtml ? extractNotFoundRoutePath(cleanDetail) : null;
    const baseHint = isHtml
      ? 'El servidor remoto devolvió una página HTML (HTTP 404, recurso no encontrado).'
      : notFoundPath
        ? `El servidor remoto devolvió HTTP 404 para la ruta "${notFoundPath}" (recurso no encontrado).`
        : 'El endpoint configurado devolvió HTTP 404 (ruta o recurso no encontrado).';
    return `${baseHint} Verifica que la URL del proveedor esté completa (por ejemplo terminando en "/v1/chat/completions") y que el modelo o servicio exista. (${cleanDetail || 'Not Found'})`;
  }
  return `Error HTTP ${status}: ${cleanDetail}`;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 45_000,
  externalSignal?: AbortSignal,
  allowLocal = false
): Promise<Response> {
  throwIfAborted(externalSignal);
  const { controller, timedOut, cleanup } = createLinkedController(
    timeoutMs,
    externalSignal
  );
  try {
    return await safeFetch(
      url,
      { ...init, signal: controller.signal },
      { allowLocal: allowLocal === true, allowRedirects: false }
    );
  } catch (err: unknown) {
    if (externalSignal?.aborted) {
      throw resolveAbortError(externalSignal);
    }
    if (timedOut() || (err instanceof Error && err.name === 'AbortError')) {
      throw new Error(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s). El proveedor tardó demasiado en responder.`
      );
    }
    throw new Error(
      `Error de conexión: ${redactSecrets(err instanceof Error ? err.message : String(err))}`
    );
  } finally {
    cleanup();
  }
}
