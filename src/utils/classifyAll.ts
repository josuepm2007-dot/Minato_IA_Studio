// Fase 19.7 — Clasificar todos solo.
// Con proveedores de hasta 442 modelos, clasificar a mano no escala:
// MINATO prueba uno por uno los Desconocido y clasifica según el
// resultado real. Lo temporal (cuota/saturado/timeout/clave) NO se
// toca: queda pendiente para otra corrida. Si cae a sustituto manda
// la causa del pedido (Fase 19.5), nunca Gratis por el sustituto.

export type AutoClass = 'local' | 'gratis' | 'paga' | 'invalido';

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
  /**
   * Fase 19.8: precio real expuesto por la API de modelos del
   * proveedor (OpenRouter pricing, paid_only). Con saldo, un modelo
   * de paga responde OK: el precio conocido manda sobre la prueba.
   */
  priceSignal?: 'gratis' | 'paga' | null;
  /** Fase 26.1: proveedor local; nunca De paga ni Desconocido. */
  isLocal?: boolean;
}

/**
 * Decide la clase automática; null = sin tocar (pendiente).
 * Fase 19.8: precio conocido >0 → De paga aunque responda OK con
 * saldo (y aunque la prueba falle temporal: el precio ya lo dice);
 * precio 0 → Gratis. En revalidación, un Inválido no se reactiva a
 * Gratis solo por precio 0: tiene que responder él mismo. Muerto
 * (404/410/inválido) manda sobre el precio. Sin datos de precio,
 * como hasta ahora: 402→Paga, OK→Gratis.
 */
export function decideAutoClass(model: string, outcome: ClassifyTestOutcome): AutoClass | null {
  // Fase 26.1: un local que responde el mismo es Local; si no
  // responde (no abierto/instalado, modelo no descargado) queda
  // pendiente sin tocar: jamas De paga ni Invalido automatico.
  if (outcome.isLocal) {
    const respondedSelf = outcome.ok
      && String(outcome.resolvedModel || model).trim() === model.trim()
      && !outcome.substituteKind;
    return respondedSelf ? 'local' : null;
  }
  let base: AutoClass | null;
  if (outcome.ok) {
    const resolved = String(outcome.resolvedModel || model).trim();
    if (resolved === model.trim() && !outcome.substituteKind) base = 'gratis';
    // Cayó a sustituto: clasificar por la causa del pedido.
    else base = classFromCauseKind(outcome.substituteKind) ?? classFromErrorText(outcome.errorMessage || '');
  } else {
    base = classFromErrorText(outcome.errorMessage || '');
  }
  if (base === 'invalido') return 'invalido';
  if (outcome.priceSignal) return outcome.priceSignal;
  return base;
}

function classFromCauseKind(kind?: string): AutoClass | null {
  if (kind === 'pago') return 'paga';
  if (kind === 'no_existe' || kind === 'retirado' || kind === 'modelo_invalido') return 'invalido';
  return null; // cuota/saturacion/timeout/otro: pendiente
}

function classFromErrorText(raw: string): AutoClass | null {
  const text = String(raw || '');
  const lower = text.toLowerCase();
  if (/\b402\b/.test(text) || lower.includes('more credits') || lower.includes('sin créditos') || lower.includes('sin creditos') || lower.includes('saldo') || lower.includes('payment required') || lower.includes('insufficient balance') || lower.includes('insufficient credits') || lower.includes('pollen') || lower.includes('more than your balance')) return 'paga';
  if (/\b410\b/.test(text) || lower.includes('decommissioned') || lower.includes('no longer available') || lower.includes('retirado')) return 'invalido';
  if (/\b404\b/.test(text) || lower.includes('model_not_found') || lower.includes('model not found') || lower.includes('does not exist') || lower.includes('is not found') || lower.includes('invalid_model') || lower.includes('invalid model') || lower.includes('modelo inválido') || lower.includes('modelo invalido')) return 'invalido';
  return null; // 429/503/timeout/clave/otro: sin tocar
}

export interface ClassifyProgress {
  done: number;
  total: number;
  local: number;
  gratis: number;
  paga: number;
  invalido: number;
  pendientes: number;
  current: string;
  stopped: boolean;
  /** Fase 25.2: segundos del último modelo probado, éxito o fallo. */
  lastLatencyMs?: number;
  lastModel?: string;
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
  const progress: ClassifyProgress = { done: 0, total: opts.models.length, local: 0, gratis: 0, paga: 0, invalido: 0, pendientes: 0, current: '', stopped: false };
  for (const model of opts.models) {
    if (opts.shouldStop?.()) { progress.stopped = true; break; }
    progress.current = model;
    opts.onProgress?.({ ...progress });
    let outcome: ClassifyTestOutcome;
    const t0 = Date.now();
    try {
      outcome = await opts.testOne(model);
    } catch (err) {
      const d = (err as { data?: { latencyMs?: number } })?.data;
      outcome = { ok: false, errorMessage: err instanceof Error ? err.message : String(err), latencyMs: typeof d?.latencyMs === 'number' ? d.latencyMs : Date.now() - t0 };
    }
    if (typeof outcome.latencyMs !== 'number') outcome = { ...outcome, latencyMs: Date.now() - t0 };
    progress.lastLatencyMs = outcome.latencyMs; progress.lastModel = model;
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
  const last = typeof p.lastLatencyMs === 'number' ? ` · último ${p.lastModel || ''} ${(p.lastLatencyMs / 1000).toFixed(1)}s` : '';
  return `${p.done}/${p.total} · ${p.local ? `${p.local} locales · ` : ''}${p.gratis} gratis · ${p.paga} paga · ${p.invalido} inválido · ${p.pendientes} pendientes${last}`;
}

// Fase 19.8 — Revalidar clasificados.
// Un Gratis puede volverse de paga o morir en semanas; «Clasificar
// todos» salta los ya clasificados, así que esta corrida los vuelve a
// probar con la misma lógica. Temporal (429/503/timeout/clave) deja la
// clase anterior intacta. Un Inválido solo sale del aislamiento si en
// esta revalidación explícita responde él mismo (o resulta de paga:
// existe, pero cobra); nunca por un sustituto ni por un temporal.

export interface RevalidateEntry {
  model: string;
  previous: AutoClass;
}

export interface RevalidateChange {
  model: string;
  from: AutoClass;
  to: AutoClass;
}

export interface RevalidateProgress {
  done: number;
  total: number;
  cambiaron: number;
  sinCambio: number;
  pendientes: number;
  changes: RevalidateChange[];
  current: string;
  stopped: boolean;
  lastLatencyMs?: number;
  lastModel?: string;
}

const AUTO_CLASS_LABEL: Record<AutoClass, string> = {
  local: 'Local',
  gratis: 'Gratis',
  paga: 'De paga',
  invalido: 'Inválido',
};

/**
 * Revalida secuencialmente con pausa. `apply` se llama solo cuando hay
 * clase decidida (también si no cambió, para refrescar velocidad y
 * sincronizar el aislamiento del servidor); en temporal no se llama y
 * la clase anterior queda intacta.
 */
export async function runRevalidate(opts: {
  entries: RevalidateEntry[];
  testOne: (model: string) => Promise<ClassifyTestOutcome>;
  apply: (model: string, cls: AutoClass, outcome: ClassifyTestOutcome, previous: AutoClass) => void;
  pauseMs?: number;
  shouldStop?: () => boolean;
  onProgress?: (p: RevalidateProgress) => void;
  sleep?: (ms: number) => Promise<void>;
}): Promise<RevalidateProgress> {
  const sleep = opts.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const progress: RevalidateProgress = {
    done: 0, total: opts.entries.length, cambiaron: 0, sinCambio: 0,
    pendientes: 0, changes: [], current: '', stopped: false,
  };
  for (const entry of opts.entries) {
    if (opts.shouldStop?.()) { progress.stopped = true; break; }
    progress.current = entry.model;
    opts.onProgress?.({ ...progress, changes: [...progress.changes] });
    let outcome: ClassifyTestOutcome;
    const t0 = Date.now();
    try {
      outcome = await opts.testOne(entry.model);
    } catch (err) {
      const d = (err as { data?: { latencyMs?: number } })?.data;
      outcome = { ok: false, errorMessage: err instanceof Error ? err.message : String(err), latencyMs: typeof d?.latencyMs === 'number' ? d.latencyMs : Date.now() - t0 };
    }
    if (typeof outcome.latencyMs !== 'number') outcome = { ...outcome, latencyMs: Date.now() - t0 };
    progress.lastLatencyMs = outcome.latencyMs; progress.lastModel = entry.model;
    let cls = decideAutoClass(entry.model, outcome);
    // Un Inválido solo se reactiva a Gratis si en esta revalidación
    // responde él mismo; el precio 0 solo no prueba que funcione.
    if (entry.previous === 'invalido' && cls === 'gratis') {
      const respondedSelf = outcome.ok
        && String(outcome.resolvedModel || entry.model).trim() === entry.model.trim()
        && !outcome.substituteKind;
      if (!respondedSelf) cls = null;
    }
    if (cls) {
      opts.apply(entry.model, cls, outcome, entry.previous);
      if (cls !== entry.previous) {
        progress.cambiaron += 1;
        progress.changes.push({ model: entry.model, from: entry.previous, to: cls });
      } else {
        progress.sinCambio += 1;
      }
    } else {
      progress.pendientes += 1;
    }
    progress.done += 1;
    opts.onProgress?.({ ...progress, changes: [...progress.changes] });
    if (progress.done < progress.total && !opts.shouldStop?.()) {
      await sleep(opts.pauseMs ?? 1500);
    }
  }
  progress.current = '';
  opts.onProgress?.({ ...progress, changes: [...progress.changes] });
  return progress;
}

export function revalidateSummaryLabel(p: RevalidateProgress): string {
  const shown = p.changes.slice(0, 8)
    .map((c) => `${c.model}: ${AUTO_CLASS_LABEL[c.from]}→${AUTO_CLASS_LABEL[c.to]}`)
    .join(', ');
  const extra = p.changes.length > 8 ? `, +${p.changes.length - 8} más` : '';
  const list = p.changes.length > 0 ? ` (${shown}${extra})` : '';
  const last = typeof p.lastLatencyMs === 'number' ? ` · último ${p.lastModel || ''} ${(p.lastLatencyMs / 1000).toFixed(1)}s` : '';
  return `${p.done} revalidados · ${p.cambiaron} cambiaron${list} · ${p.sinCambio} sin cambio · ${p.pendientes} pendientes temporales${last}`;
}
