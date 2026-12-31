// Fase 31 · Reintento automático con otro modelo gratis.
//
// Lo que ya existía y se reutiliza (sin duplicar): providerChat sustituye
// dentro del mismo proveedor y dice la causa (substituteCause, 19.5);
// registryAsk/askStream recorre destinos si allowProviderFallback;
// ProviderRetryManager (M-005) reintenta con circuit breaker y el puente
// ProviderExecutionBridge le pasa candidatos; el router (14.9) clasifica
// velocidad y deja fuera de paga/aislados; heartbeat (17) reinicia una vez
// al escritor sin progreso.
//
// El hueco real que cierra esta fase: M-005 reintentaba el MISMO proveedor
// hasta 3 veces ante cuota 429/saturación 503/timeout antes de saltar, y
// los candidatos de reserva del puente podían ser de paga, desconocidos,
// del mismo proveedor o locales sin verificar cuando el modo gratis estaba
// apagado, sin tope declarado de candidatos ni reporte de cuáles probó.
// Aquí vive la única política: máx. 3 candidatos alternativos por llamada
// de agente/tarea, de OTRO proveedor, solo Gratis confirmado o Local
// verificado, rápidos confirmados primero (probatorios solo si no hay
// rápido; lentos aislados nunca), sin paga/desconocido/inválido/aislados.
// UNLIMITED no pone tope de tokens: el tope es anti-bucle, no de gasto.

import { classifySubstituteCause } from './providers/substituteCause.ts';

export const MAX_FREE_RETRY_CANDIDATES = 3;

export type FreeRetryPricingClass =
  | 'local'
  | 'gratis'
  | 'paga'
  | 'desconocido'
  | 'invalido';

export type FreeRetrySpeedClass =
  | 'fast'
  | 'probation'
  | 'isolated_slow'
  | 'paid_untouchable';

export interface FreeRetryCandidate {
  providerName: string;
  modelId: string;
  score?: number;
  pricingClass?: FreeRetryPricingClass;
  speedClass?: FreeRetrySpeedClass;
  isLocal?: boolean;
  /** Local solo entra si respondió/verificado de verdad, no por existir. */
  localVerified?: boolean;
  isolated?: boolean;
}

export interface FreeRetryAttempt {
  providerName: string;
  modelId: string;
  /** Causa en simple: «cuota agotada (429), temporal», etc. */
  reasonEs: string;
}

/**
 * Elige los candidatos de reintento en orden. Reglas duras:
 * - otro proveedor distinto al que cayó (y un candidato por proveedor);
 * - solo `gratis` confirmado, o `local` con verificación real;
 * - nunca paga, desconocido, inválido ni aislado (410/404/sin respuesta);
 * - rápidos confirmados primero; el local verificado rescata después
 *   llenando los huecos hasta el tope (Fase 53); probatorios de nube
 *   (sin historial, no lentos) solo si no hay rápido confirmado;
 * - tope declarado MAX_FREE_RETRY_CANDIDATES, sin repetir proveedor/modelo.
 */
export function selectFreeRetryCandidates(
  candidates: FreeRetryCandidate[],
  options: {
    failedProvider?: string;
    failedModel?: string;
    tried?: Array<{ providerName: string; modelId: string }>;
    maxCandidates?: number;
  } = {}
): FreeRetryCandidate[] {
  const max = Math.max(
    0,
    Math.min(MAX_FREE_RETRY_CANDIDATES, options.maxCandidates ?? MAX_FREE_RETRY_CANDIDATES)
  );
  const failedProvider = (options.failedProvider || '').trim().toLowerCase();
  const triedKeys = new Set(
    (options.tried || []).map(
      (t) => `${t.providerName.trim().toLowerCase()}::${t.modelId.trim().toLowerCase()}`
    )
  );
  const eligible = (candidates || []).filter((c) => {
    const provider = (c.providerName || '').trim();
    const model = (c.modelId || '').trim();
    if (!provider || !model) return false;
    if (failedProvider && provider.toLowerCase() === failedProvider) return false;
    if (triedKeys.has(`${provider.toLowerCase()}::${model.toLowerCase()}`)) return false;
    if (c.isolated) return false;
    if (c.speedClass === 'isolated_slow' || c.speedClass === 'paid_untouchable') return false;
    // Fase 53: paga/desconocido/inválido jamás entran, tampoco disfrazados
    // de local verificado (la clase manual manda sobre el rescate local).
    if (
      c.pricingClass === 'paga' ||
      c.pricingClass === 'desconocido' ||
      c.pricingClass === 'invalido'
    ) {
      return false;
    }
    if (c.pricingClass === 'local' || c.isLocal) return Boolean(c.localVerified);
    return c.pricingClass === 'gratis';
  });
  // Fase 53: orden de rescate — rápidos gratis primero, después el local
  // verificado (respondió en la sonda, sin claves) llenando los huecos que
  // queden hasta el tope, y probatorios de nube solo si no hay rápido.
  // Antes, con un solo rápido el local en probatoria quedaba fuera y si
  // ese rápido también caía nadie rescataba la llamada.
  const isVerifiedLocal = (c: FreeRetryCandidate) =>
    (c.pricingClass === 'local' || c.isLocal) && Boolean(c.localVerified);
  const hasFast = eligible.some((c) => c.speedClass === 'fast' && !isVerifiedLocal(c));
  const pool = eligible.filter(
    (c) => isVerifiedLocal(c) || c.speedClass === 'fast' || !hasFast
  );
  const rank = (c: FreeRetryCandidate) =>
    isVerifiedLocal(c) ? 1 : c.speedClass === 'fast' ? 0 : 2;
  const ordered = [...pool].sort(
    (a, b) => rank(a) - rank(b) || (b.score ?? 0) - (a.score ?? 0)
  );
  const out: FreeRetryCandidate[] = [];
  const seenProviders = new Set<string>();
  for (const c of ordered) {
    if (out.length >= max) break;
    const key = c.providerName.trim().toLowerCase();
    if (seenProviders.has(key)) continue;
    seenProviders.add(key);
    out.push(c);
  }
  return out;
}

export type FreeRetryFailureKind =
  | 'cuota'
  | 'saturacion'
  | 'timeout'
  | 'proveedor_caido'
  | 'otro';

export interface FreeRetryFailure {
  kind: FreeRetryFailureKind;
  /** ¿Merece saltar ya a otro proveedor en vez de insistir en este? */
  jumpToOtherProvider: boolean;
  labelEs: string;
}

/** Cuota 429, saturación 503, timeout o proveedor caído: saltar, no insistir. */
export function classifyFreeRetryFailure(
  errOrDetail: unknown,
  httpStatus?: number
): FreeRetryFailure {
  const raw = errOrDetail instanceof Error ? errOrDetail.message : String(errOrDetail || '');
  const lower = raw.toLowerCase();
  const cause = classifySubstituteCause('', errOrDetail, httpStatus);
  if (cause.kind === 'cuota') {
    return { kind: 'cuota', jumpToOtherProvider: true, labelEs: cause.labelEs };
  }
  if (cause.kind === 'saturacion') {
    return { kind: 'saturacion', jumpToOtherProvider: true, labelEs: cause.labelEs };
  }
  if (cause.kind === 'timeout') {
    return { kind: 'timeout', jumpToOtherProvider: true, labelEs: cause.labelEs };
  }
  if (
    /econnrefused|connection refused|conexi[óo]n rechazada|enotfound|getaddrinfo|dns|fetch failed|socket hang up|network error|error de red|proveedor.*(ca[ií]do|no responde|no disponible)|service unavailable/.test(
      lower
    ) ||
    httpStatus === 500 ||
    httpStatus === 502
  ) {
    return {
      kind: 'proveedor_caido',
      jumpToOtherProvider: true,
      labelEs: `proveedor caído o sin respuesta${httpStatus ? ` (${httpStatus})` : ''}, temporal`,
    };
  }
  return { kind: 'otro', jumpToOtherProvider: false, labelEs: cause.labelEs };
}

/**
 * Reporte honesto cuando todos los candidatos fallan (o no hay ninguno):
 * cuáles probó y por qué cayó cada uno. Va en el error del agente, así se
 * ve en su tarjeta y llega a la síntesis; nunca un «falló» a secas.
 */
export function formatFreeRetryReport(attempts: FreeRetryAttempt[]): string {
  const tried = (attempts || []).filter((a) => a.providerName && a.modelId);
  if (tried.length === 0) {
    return (
      `Reintento automático Fase 31: no había otro modelo gratis confirmado ` +
      `y rápido de otro proveedor para reintentar (máx. ${MAX_FREE_RETRY_CANDIDATES} candidatos; ` +
      `de paga, desconocidos, inválidos, aislados y locales sin verificar nunca entran en automático).`
    );
  }
  const lines = tried.map(
    (a, i) => `${i + 1}. ${a.providerName}/${a.modelId} — ${a.reasonEs}`
  );
  return (
    `Reintento automático Fase 31 (máx. ${MAX_FREE_RETRY_CANDIDATES} candidatos alternativos gratis de otro proveedor): ` +
    `probó ${tried.length} proveedor(es)/modelo(s) en total y todos fallaron:\n${lines.join('\n')}`
  );
}
