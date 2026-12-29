// Fase 14.9 · Clasificación viva de modelos, preparada para crecer.
//
// Pedido de Josué (2026-12-28): MINATO debe organizar solo los modelos que
// existan en ese momento — hoy sus 9 proveedores, mañana los que añada —
// sin nada hardcodeado a una lista fija:
//   - rápidos/eficientes: se usan primero;
//   - lentos: AISLADOS, solo se tocan si no hay ningún rápido disponible;
//   - de paga: INTOCABLES, nunca se seleccionan automáticamente (solo si
//     el usuario activa explícitamente «permitir modelos de pago»);
//   - nuevo sin historial: probatorio/neutro, ni castigado como lento ni
//     tratado como rápido confirmado.
// La clasificación aprende de la latencia real registrada por corrida
// (historial operacional del router): un lento que vuelve a responder
// rápido sale de aislados solo, porque su promedio baja.

export type ModelSpeedClass = 'fast' | 'probation' | 'isolated_slow' | 'paid_untouchable';

/** Promedio de latencia real (ms por llamada completa) para ser «rápido». */
export const MODEL_FAST_MAX_AVG_MS = 15_000;
/** Promedio de latencia real (ms) desde el que un modelo queda aislado. */
export const MODEL_SLOW_MIN_AVG_MS = 30_000;
/** Muestras mínimas para aislar: una sola llamada lenta no condena. */
export const MODEL_SLOW_MIN_SAMPLES = 2;

export interface ModelClassificationInput {
  /** Tier del catálogo ('free', 'free_keyless', 'paid', …). */
  tier?: string;
  /** ¿El modelo puede usarse sin saldo de pago? */
  freeModeAllowed?: boolean;
  /** El usuario activó explícitamente permitir modelos de pago. */
  allowPaid?: boolean;
  /** Latencia promedio real registrada; 0/undefined = sin historial. */
  avgLatencyMs?: number;
  /** Llamadas registradas que respaldan ese promedio. */
  samples?: number;
}

export type ModelPricingClass = 'gratis' | 'paga' | 'desconocido';

/** Fase 18: clasifica paga/gratis sin inventar. Datos reales primero:
 * precio del catálogo, sufijos :free/.paid, tier/modo gratuito conocido.
 * Sin dato = desconocido, y desconocido se trata como paga en automático. */
export function classifyModelPricing(input: {
  modelId?: string;
  tier?: string;
  freeModeAllowed?: boolean;
  pricePerMillion?: number | null;
  manualOverride?: 'gratis' | 'paga' | null;
}): ModelPricingClass {
  if (input.manualOverride) return input.manualOverride;
  if (typeof input.pricePerMillion === 'number') return input.pricePerMillion <= 0 ? 'gratis' : 'paga';
  const id = String(input.modelId || '').toLowerCase();
  if (id.endsWith(':free') || id.endsWith('/free') || id.includes(':free-')) return 'gratis';
  if (id.endsWith('.paid') || id.endsWith(':paid') || id.includes('-paid')) return 'paga';
  if (input.tier === 'paid') return 'paga';
  if (input.tier === 'free' || input.tier === 'free_keyless' || input.freeModeAllowed) return 'gratis';
  return 'desconocido';
}

export function isPaidUntouchable(input: ModelClassificationInput): boolean {
  if (input.allowPaid) return false;
  // Fase 18: solo Gratis confirmado entra en automático.
  return classifyModelPricing(input) !== 'gratis';
}

export function classifyModelSpeed(input: ModelClassificationInput): ModelSpeedClass {
  if (isPaidUntouchable(input)) return 'paid_untouchable';
  const avg = Number(input.avgLatencyMs || 0);
  const samples = Number(input.samples || 0);
  if (!avg || samples <= 0) return 'probation';
  if (avg >= MODEL_SLOW_MIN_AVG_MS && samples >= MODEL_SLOW_MIN_SAMPLES) {
    return 'isolated_slow';
  }
  if (avg <= MODEL_FAST_MAX_AVG_MS) return 'fast';
  return 'probation';
}

export function modelSpeedClassLabel(cls: ModelSpeedClass): string {
  switch (cls) {
    case 'fast':
      return 'modelo rápido confirmado por historial';
    case 'isolated_slow':
      return 'modelo lento aislado por historial';
    case 'paid_untouchable':
      return 'modelo de paga intocable sin autorización explícita';
    default:
      return 'modelo en probatoria (sin historial suficiente)';
  }
}

export type ModelSpeedLabel = 'rapido' | 'regular' | 'lento' | 'sin_medir';

/** Fase 19.1 · Umbrales visibles de Josué: 1-4s Rápido, >4-8s Regular,
 * >8s Lento. Solo etiqueta: el router 14.9 conserva 15/30s
 * (MODEL_FAST_MAX_AVG_MS / MODEL_SLOW_MIN_AVG_MS) sin romperse. */
export const SPEED_LABEL_FAST_MAX_MS = 4_000;
export const SPEED_LABEL_REGULAR_MAX_MS = 8_000;
export function classifyModelSpeedLabel(input: {
  avgLatencyMs?: number;
  /** Fase 19.4: última medición buena; manda sobre el promedio. */
  lastLatencyMs?: number;
  samples?: number;
  manualOverride?: ModelSpeedLabel | null;
}): ModelSpeedLabel {
  // Fase 19.3/19.4: la medición real manda (la última); manual solo sin medición.
  const last = Number(input.lastLatencyMs || 0);
  const avg = last > 0 ? last : Number(input.avgLatencyMs || 0);
  const samples = last > 0 ? Math.max(1, Number(input.samples || 0)) : Number(input.samples || 0);
  if (!avg || samples <= 0) {
    return input.manualOverride && input.manualOverride !== 'sin_medir' ? input.manualOverride : 'sin_medir';
  }
  if (avg <= SPEED_LABEL_FAST_MAX_MS) return 'rapido';
  if (avg <= SPEED_LABEL_REGULAR_MAX_MS) return 'regular';
  return 'lento';
}
