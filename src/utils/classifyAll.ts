// Fase 19.7 — Clasificar todos solo.
// Con proveedores de hasta 442 modelos, clasificar a mano no escala:
// MINATO prueba uno por uno los Desconocido y clasifica según el
// resultado real. Lo temporal (cuota/saturado/timeout/clave) NO se
// toca: queda pendiente para otra corrida. Si cae a sustituto manda
// la causa del pedido (Fase 19.5), nunca Gratis por el sustituto.

export type AutoClass = 'gratis' | 'paga' | 'invalido';

export interface ClassifyTestOutcome {
  /** La prueba respondió (él mismo o un sustituto). */
  ok: boolean;
  /** Modelo que realmente respondió, si respondió. */
  resolvedModel?: string;
  /** Causa clasificada del pedido cuando hubo sustituto (19.5). */
  substituteKind?: string;
  /** Mensaje de error cuando todo falló. */
  errorMessage?: string;
  latencyMs?: number;
}

/** Decide la clase automática; null = sin tocar (pendiente). */
export function decideAutoClass(model: string, outcome: ClassifyTestOutcome): AutoClass | null {
  if (outcome.ok) {
    const resolved = String(outcome.resolvedModel || model).trim();
    if (resolved === model.trim() && !outcome.substituteKind) return 'gratis';
    // Cayó a sustituto: clasificar por la causa del pedido.
    return classFromCauseKind(outcome.substituteKind) ?? classFromErrorText(outcome.errorMessage || '');
  }
  return classFromErrorText(outcome.errorMessage || '');
}

function classFromCauseKind(kind?: string): AutoClass | null {
  if (kind === 'pago') return 'paga';
  if (kind === 'no_existe' || kind === 'retirado' || kind === 'modelo_invalido') return 'invalido';
  return null; // cuota/saturacion/timeout/otro: pendiente
}

function classFromErrorText(raw: string): AutoClass | null {
  const text = String(raw || '');
  const lower = text.toLowerCase();
  if (/\b402\b/.test(text) || lower.includes('more credits') || lower.includes('sin créditos') || lower.includes('sin creditos') || lower.includes('saldo') || lower.includes('payment required') || lower.includes('insufficient balance') || lower.includes('insufficient credits')) return 'paga';
  if (/\b410\b/.test(text) || lower.includes('decommissioned') || lower.includes('no longer available') || lower.includes('retirado')) return 'invalido';
  if (/\b404\b/.test(text) || lower.includes('model_not_found') || lower.includes('model not found') || lower.includes('does not exist') || lower.includes('is not found') || lower.includes('invalid_model') || lower.includes('invalid model') || lower.includes('modelo inválido') || lower.includes('modelo invalido')) return 'invalido';
  return null; // 429/503/timeout/clave/otro: sin tocar
}

export interface ClassifyProgress {
  done: number;
  total: number;
  gratis: number;
  paga: number;
  invalido: number;
  pendientes: number;
  current: string;
  stopped: boolean;
}

/**
 * Corre la clasificación secuencial con pausa entre pruebas.
 * `apply` persiste cada clase al instante (reanudable: lo hecho queda
 * guardado aunque se detenga o se recargue la página).
 */
export async function runClassifyAll(opts: {
  models: string[];
  testOne: (model: string) => Promise<ClassifyTestOutcome>;
  apply: (model: string, cls: AutoClass, outcome: ClassifyTestOutcome) => void;
  pauseMs?: number;
  shouldStop?: () => boolean;
  onProgress?: (p: ClassifyProgress) => void;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ClassifyProgress> {
  const sleep = opts.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const progress: ClassifyProgress = { done: 0, total: opts.models.length, gratis: 0, paga: 0, invalido: 0, pendientes: 0, current: '', stopped: false };
  for (const model of opts.models) {
    if (opts.shouldStop?.()) { progress.stopped = true; break; }
    progress.current = model;
    opts.onProgress?.({ ...progress });
    let outcome: ClassifyTestOutcome;
    try {
      outcome = await opts.testOne(model);
    } catch (err) {
      outcome = { ok: false, errorMessage: err instanceof Error ? err.message : String(err) };
    }
    const cls = decideAutoClass(model, outcome);
    if (cls) {
      opts.apply(model, cls, outcome);
      progress[cls] += 1;
    } else {
      progress.pendientes += 1;
    }
    progress.done += 1;
    opts.onProgress?.({ ...progress });
    if (progress.done < progress.total && !opts.shouldStop?.()) {
      await sleep(opts.pauseMs ?? 1500);
    }
  }
  progress.current = '';
  opts.onProgress?.({ ...progress });
  return progress;
}

export function classifyProgressLabel(p: ClassifyProgress): string {
  return `${p.done}/${p.total} · ${p.gratis} gratis · ${p.paga} paga · ${p.invalido} inválido · ${p.pendientes} pendientes`;
}
