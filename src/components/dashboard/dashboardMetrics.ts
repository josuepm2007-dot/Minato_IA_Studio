/**
 * Fase 12 · Dashboard: definiciones honestas compartidas por la pantalla y
 * sus pruebas. Cada contador declara qué cuenta; nada de verdes sin evidencia.
 */

/** Misma definición de tarea activa que Centro de tareas (TasksTab). */
export const ACTIVE_TASK_STATUSES = [
  'running',
  'queued',
  'pending',
  'planned',
] as const;

export function countActiveTasks(
  tasks: ReadonlyArray<{ status: string }>
): number {
  return tasks.filter((t) =>
    (ACTIVE_TASK_STATUSES as readonly string[]).includes(t.status)
  ).length;
}

export interface RunSuccessSummary {
  /** Porcentaje sobre corridas finalizadas (completadas + fallidas). */
  pct: number | null;
  completed: number;
  /** Denominador real del porcentaje: completadas + fallidas. */
  finished: number;
  cancelled: number;
  /** Texto que cuenta exactamente lo mismo que el porcentaje. */
  label: string;
}

/**
 * El porcentaje excluye canceladas; el texto también. Antes la pantalla
 * podía mostrar «89%» y «8/10 ok» a la vez porque el texto dividía entre
 * el total incluyendo canceladas.
 */
export function summarizeRunSuccess(runs: {
  completedRuns: number;
  failedRuns: number;
  cancelledRuns: number;
}): RunSuccessSummary {
  const finished = runs.completedRuns + runs.failedRuns;
  const pct =
    finished > 0 ? Math.round((runs.completedRuns / finished) * 100) : null;
  const base = `${runs.completedRuns}/${finished} finalizadas ok`;
  const label =
    runs.cancelledRuns > 0
      ? `${base} · ${runs.cancelledRuns} cancelada(s) aparte`
      : base;
  return {
    pct,
    completed: runs.completedRuns,
    finished,
    cancelled: runs.cancelledRuns,
    label,
  };
}

/** Equipo mostrado: solo agentes habilitados, para que el título cuadre. */
export function selectDashboardTeam<T extends { enabled: boolean }>(
  agents: readonly T[],
  limit = 6
): T[] {
  return agents.filter((a) => a.enabled).slice(0, limit);
}

/** Salir de Modo 100% Gratuito (permitir pago) exige confirmación explícita. */
export function requiresPaidModeConfirmation(
  currentFreeModeOnly: boolean,
  nextFreeModeOnly: boolean
): boolean {
  return currentFreeModeOnly && !nextFreeModeOnly;
}

/** Ventanas y topes reales detrás de cada KPI, para etiquetar en pantalla. */
export const DASHBOARD_WINDOWS = {
  usageCalls: 600,
  documentsRetainedMax: 180,
  mediaRetainedMax: 150,
  reposRetainedMax: 60,
} as const;
