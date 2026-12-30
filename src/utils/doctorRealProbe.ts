// Fase 44 · Doctor con prueba real opcional (corrida confirmada).
//
// Reutiliza la infraestructura existente, sin duplicar lógica:
// - la llamada real la hace quien inyecta `testOne` (en la UI,
//   POST /api/providers/test, el mismo «Probar conexión» de siempre,
//   que registra la latencia de éxito en el uso: última medición
//   buena manda y el fallo no pisa velocidad, Fases 19.1-19.4/25.2);
// - la clase resultante la decide `decideAutoClass` (Fases
//   19.7/19.8/25.1/26.1): 402/saldo/Pollen = De paga, 404/410 =
//   Inválido, temporal = sin tocar, local que responde = Local;
// - `apply` persiste con el mismo mecanismo de Proveedores
//   (override local + POST /api/studio/invalid-models, Fase 31).
//
// Puerta dura: sin `confirmed === true` no se llama a `testOne` ni
// una vez (cero cuota). Y aunque el plan viniera manipulado, solo
// entran objetivos Gratis confirmado/Local sin aislar: De paga,
// Desconocido e Inválido se descartan aquí también.

import {
  redactDoctorText,
  type DoctorRealProbeTarget,
} from '../../shared/doctorExecution';
import {
  decideAutoClass,
  type AutoClass,
  type ClassifyTestOutcome,
} from './classifyAll';
import { classifySpeed } from './modelBadges';

export type DoctorRealProbeStatus = 'ok' | 'failed' | 'substitute';

export interface DoctorRealProbeResult {
  provider: string;
  model: string;
  kind: 'gratis' | 'local';
  status: DoctorRealProbeStatus;
  /** Segundos SIEMPRE, éxito o fallo (Fases 19.2/25.2). */
  latencyMs: number;
  /** «Respondió · X.Xs» / «Falló · X.Xs» / sustituto declarado. */
  secondsLabel: string;
  /** Velocidad 1-4/4-8/>8 solo si respondió él mismo; si no, null. */
  speedLabel: 'Rápido' | 'Regular' | 'Lento' | null;
  resolvedModel?: string;
  /** Clase decidida por decideAutoClass; null = sin tocar (temporal). */
  decidedClass: AutoClass | null;
  detail: string;
}

export interface DoctorRealProbeRun {
  /** false = sin confirmación: no se probó nada ni se gastó cuota. */
  started: boolean;
  stopped: boolean;
  results: DoctorRealProbeResult[];
  /** Objetivos descartados por la puerta defensiva (paga/desconocido/…). */
  skippedIneligible: number;
  counts: { ok: number; failed: number; substitute: number; pending: number };
}

const SPEED_ES = { rapido: 'Rápido', regular: 'Regular', lento: 'Lento' } as const;
const CLASS_ES: Record<AutoClass, string> = {
  local: 'Local',
  gratis: 'Gratis',
  paga: 'De paga',
  invalido: 'Inválido',
};

/** Puerta defensiva: solo Gratis confirmado/Local, jamás aislado/paga. */
export function isEligibleDoctorRealProbeTarget(target: DoctorRealProbeTarget): boolean {
  if (!target || !target.provider?.trim() || !target.model?.trim()) return false;
  if (target.kind !== 'gratis' && target.kind !== 'local') return false;
  const extra = target as unknown as Record<string, unknown>;
  if (extra.isolatedKind) return false;
  if (
    extra.pricingClass === 'paga' ||
    extra.pricingClass === 'invalido' ||
    extra.pricingClass === 'desconocido'
  ) {
    return false;
  }
  return true;
}

export async function runDoctorRealProbe(opts: {
  /** Confirmación explícita del usuario tras el aviso de cuota. */
  confirmed: boolean;
  targets: DoctorRealProbeTarget[];
  testOne: (target: DoctorRealProbeTarget) => Promise<ClassifyTestOutcome>;
  apply?: (
    target: DoctorRealProbeTarget,
    cls: AutoClass,
    outcome: ClassifyTestOutcome,
    result: DoctorRealProbeResult
  ) => void;
  pauseMs?: number;
  shouldStop?: () => boolean;
  onProgress?: (results: DoctorRealProbeResult[], current: string) => void;
  sleep?: (ms: number) => Promise<void>;
}): Promise<DoctorRealProbeRun> {
  const eligible = (opts.targets ?? []).filter(isEligibleDoctorRealProbeTarget);
  const run: DoctorRealProbeRun = {
    started: false,
    stopped: false,
    results: [],
    skippedIneligible: (opts.targets ?? []).length - eligible.length,
    counts: { ok: 0, failed: 0, substitute: 0, pending: 0 },
  };
  // Sin confirmación explícita no se prueba nada ni se gasta cuota.
  if (opts.confirmed !== true) return run;
  run.started = true;

  const sleep =
    opts.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (const [index, target] of eligible.entries()) {
    if (opts.shouldStop?.()) {
      run.stopped = true;
      break;
    }
    opts.onProgress?.([...run.results], `${target.provider}/${target.model}`);
    const startedAt = Date.now();
    let outcome: ClassifyTestOutcome;
    try {
      outcome = await opts.testOne(target);
    } catch (err) {
      const data = (err as { data?: { latencyMs?: number } })?.data;
      outcome = {
        ok: false,
        errorMessage: err instanceof Error ? err.message : String(err),
        latencyMs:
          typeof data?.latencyMs === 'number' ? data.latencyMs : Date.now() - startedAt,
      };
    }
    const latencyMs =
      typeof outcome.latencyMs === 'number' && outcome.latencyMs >= 0
        ? outcome.latencyMs
        : Date.now() - startedAt;
    const seconds = `${(latencyMs / 1000).toFixed(1)}s`;
    const respondedSelf =
      outcome.ok &&
      String(outcome.resolvedModel || target.model).trim() === target.model.trim() &&
      !outcome.substituteKind;
    const status: DoctorRealProbeStatus = respondedSelf
      ? 'ok'
      : outcome.ok
        ? 'substitute'
        : 'failed';
    const decidedClass = decideAutoClass(target.model, {
      ...outcome,
      latencyMs,
      isLocal: target.kind === 'local',
    });
    const speed = respondedSelf
      ? classifySpeed({ lastLatencyMs: latencyMs, samples: 1 })
      : 'sin_medir';
    const result: DoctorRealProbeResult = {
      provider: target.provider,
      model: target.model,
      kind: target.kind,
      status,
      latencyMs,
      secondsLabel:
        status === 'ok'
          ? `Respondió · ${seconds}`
          : status === 'substitute'
            ? `Sustituto respondió · ${seconds} (el pedido falló)`
            : `Falló · ${seconds}`,
      speedLabel: speed === 'sin_medir' ? null : SPEED_ES[speed],
      resolvedModel: outcome.resolvedModel,
      decidedClass,
      detail: redactDoctorText(
        status === 'ok'
          ? `Respondió él mismo${decidedClass ? `; clase: ${CLASS_ES[decidedClass]}` : ''}.`
          : status === 'substitute'
            ? `El pedido no respondió y se usó el sustituto «${outcome.resolvedModel || '?'}»` +
              `${outcome.errorMessage ? `: ${outcome.errorMessage}` : ''}` +
              `${decidedClass ? `; clase por la causa: ${CLASS_ES[decidedClass]}` : '; clase sin tocar (temporal)'}. ` +
              'La latencia no se le atribuye al pedido.'
            : `${outcome.errorMessage || 'Sin causa registrada.'}` +
              `${decidedClass ? ` Clase: ${CLASS_ES[decidedClass]}.` : ' Clase sin tocar (fallo temporal o sin causa clasificada).'}`
      ),
    };
    run.results.push(result);
    if (status === 'ok') run.counts.ok += 1;
    else if (status === 'substitute') run.counts.substitute += 1;
    else run.counts.failed += 1;
    if (!decidedClass) run.counts.pending += 1;
    // Solo se persiste cuando hay clase decidida (como Clasificar
    // todos/Revalidar): el fallo temporal no pisa clase ni velocidad.
    if (decidedClass) opts.apply?.(target, decidedClass, { ...outcome, latencyMs }, result);
    opts.onProgress?.([...run.results], '');
    if (index < eligible.length - 1 && !opts.shouldStop?.()) {
      await sleep(opts.pauseMs ?? 1500);
    }
  }
  return run;
}

export function doctorRealProbeSummaryLabel(run: DoctorRealProbeRun): string {
  if (!run.started) return 'Sin confirmación: no se probó nada ni se gastó cuota.';
  const parts = [
    `${run.counts.ok} respondió(eron)`,
    `${run.counts.failed} falló(aron)`,
  ];
  if (run.counts.substitute > 0) parts.push(`${run.counts.substitute} con sustituto`);
  if (run.counts.pending > 0) {
    parts.push(`${run.counts.pending} pendiente(s) temporal(es), clase sin tocar`);
  }
  if (run.skippedIneligible > 0) {
    parts.push(`${run.skippedIneligible} descartado(s) por no ser Gratis confirmado/Local`);
  }
  return `${run.stopped ? 'Prueba detenida. ' : 'Prueba terminada. '}${parts.join(' · ')}.`;
}
