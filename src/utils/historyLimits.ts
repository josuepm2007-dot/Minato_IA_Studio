/**
 * Fase 28 · Historial honesto: topes, retención y contadores ÚNICOS,
 * compartidos por la pantalla de Historial y las pruebas. Los valores
 * deben coincidir con server/executionHistory.ts (una prueba lo fija):
 * retención de 1500 registros POR DUEÑO (un dueño no expulsa a otro),
 * línea de tiempo de 25 eventos por registro y carga de 120 registros
 * en las vistas agrupadas por agente/corrida. Nada sale en silencio:
 * expulsiones y eventos omitidos se cuentan y se declaran.
 */

/** Tope de registros de historial guardados por dueño. */
export const HISTORY_MAX_PER_OWNER = 1500;
/** Desde aquí la pantalla avisa que los más viejos saldrán al llegar al tope. */
export const HISTORY_WARN_AT = 1400;
/** Eventos de línea de tiempo conservados por registro (los más recientes). */
export const HISTORY_TIMELINE_MAX = 25;
/** Registros cargados en las vistas por agente y por corrida. */
export const HISTORY_GROUP_LOAD_CAP = 120;

export interface HistoryRetention {
  cap: number;
  total: number;
  evictedCount: number;
  lastEvictedAt: string | null;
}

export interface HistoryRetentionSummary extends HistoryRetention {
  remaining: number;
  nearCap: boolean;
  atCap: boolean;
  /** Etiqueta visible «N/1500». */
  label: string;
}

/** Resumen de retención para la pantalla; tolera resúmenes viejos sin el campo. */
export function summarizeRetention(
  retention: Partial<HistoryRetention> | null | undefined,
  fallbackTotal = 0
): HistoryRetentionSummary {
  const cap =
    typeof retention?.cap === 'number' && retention.cap > 0
      ? Math.round(retention.cap)
      : HISTORY_MAX_PER_OWNER;
  const total = Math.max(
    0,
    Math.round(typeof retention?.total === 'number' ? retention.total : fallbackTotal)
  );
  const evictedCount = Math.max(0, Math.round(retention?.evictedCount ?? 0));
  return {
    cap,
    total,
    evictedCount,
    lastEvictedAt: retention?.lastEvictedAt ?? null,
    remaining: Math.max(0, cap - total),
    nearCap: total >= HISTORY_WARN_AT && total < cap,
    atCap: total >= cap,
    label: `${total}/${cap}`,
  };
}

/** Declaración de carga de las vistas agrupadas: nunca un corte silencioso. */
export function groupLoadLabel(shown: number, totalMatching: number): string {
  const shownSafe = Math.max(0, Math.round(shown));
  const totalSafe = Math.max(shownSafe, Math.round(totalMatching));
  return `mostrando ${shownSafe} de ${totalSafe} coincidentes (tope de carga ${HISTORY_GROUP_LOAD_CAP})`;
}

/** Nota visible cuando la línea de tiempo omitió eventos antiguos por el tope. */
export function timelineDroppedLabel(droppedCount: number | null | undefined): string | null {
  const dropped = Math.max(0, Math.round(droppedCount ?? 0));
  if (dropped === 0) return null;
  return `${dropped} evento${dropped === 1 ? '' : 's'} antiguo${dropped === 1 ? '' : 's'} omitido${dropped === 1 ? '' : 's'} por tope ${HISTORY_TIMELINE_MAX}`;
}

export interface ExecutionOutcomeCounts {
  total: number;
  good: number;
  bad: number;
  active: number;
}

/** Contadores por resultado: total = buenas + malas + activas, siempre. */
export function countExecutionOutcomes(
  entries: ReadonlyArray<{ outcome?: string }>
): ExecutionOutcomeCounts {
  const counts: ExecutionOutcomeCounts = { total: entries.length, good: 0, bad: 0, active: 0 };
  for (const entry of entries) {
    if (entry.outcome === 'good') counts.good += 1;
    else if (entry.outcome === 'active') counts.active += 1;
    else counts.bad += 1;
  }
  return counts;
}

/* ------------------------------------------------------------------ */
/* Pestaña Chat Global: buscar, filtrar por resultado/proyecto y contar */
/* ------------------------------------------------------------------ */

export const GLOBAL_RUN_STATUSES = [
  'completed',
  'error',
  'cancelled',
  'running',
  'paused',
] as const;
export type GlobalRunStatus = (typeof GLOBAL_RUN_STATUSES)[number];

export const GLOBAL_RUN_STATUS_LABELS: Record<GlobalRunStatus, string> = {
  completed: 'Completadas',
  error: 'Con error',
  cancelled: 'Canceladas',
  running: 'En curso',
  paused: 'Pausadas',
};

export interface GlobalRunLike {
  id: string;
  instruction: string;
  status: string;
  finalSynthesis?: string;
  projectId?: string;
  projectPath?: string;
  sessionTitle?: string;
  sessionProjectPath?: string;
  sessionProjectName?: string;
  rounds?: ReadonlyArray<{
    executions?: ReadonlyArray<{ agentName?: string }>;
  }>;
}

export interface GlobalRunCounts {
  total: number;
  completed: number;
  error: number;
  cancelled: number;
  running: number;
  paused: number;
  /** Estados no conocidos: se declaran para que la suma siempre cuadre. */
  other: number;
}

/** Contadores de corridas: la suma de categorías es el total, siempre. */
export function countGlobalRuns(runs: ReadonlyArray<{ status: string }>): GlobalRunCounts {
  const counts: GlobalRunCounts = {
    total: runs.length,
    completed: 0,
    error: 0,
    cancelled: 0,
    running: 0,
    paused: 0,
    other: 0,
  };
  for (const run of runs) {
    if ((GLOBAL_RUN_STATUSES as readonly string[]).includes(run.status)) {
      counts[run.status as GlobalRunStatus] += 1;
    } else {
      counts.other += 1;
    }
  }
  return counts;
}

/** Proyecto efectivo de una corrida: el suyo o el de su sesión. */
export function globalRunProject(run: GlobalRunLike): string {
  return (
    run.projectPath?.trim() ||
    run.sessionProjectPath?.trim() ||
    run.sessionProjectName?.trim() ||
    run.projectId?.trim() ||
    ''
  );
}

/** Proyectos distintos presentes en las corridas, para el filtro. */
export function globalRunProjects(runs: ReadonlyArray<GlobalRunLike>): string[] {
  return Array.from(new Set(runs.map(globalRunProject).filter(Boolean))).sort();
}

export interface GlobalRunFilter {
  search?: string;
  status?: string;
  project?: string;
}

/** Buscar texto (instrucción, síntesis, sesión) + resultado + proyecto. */
export function filterGlobalRuns<T extends GlobalRunLike>(
  runs: ReadonlyArray<T>,
  filter: GlobalRunFilter
): T[] {
  const q = (filter.search ?? '').trim().toLowerCase();
  return runs.filter((run) => {
    if (filter.status && run.status !== filter.status) return false;
    if (filter.project && globalRunProject(run) !== filter.project) return false;
    if (q) {
      const haystack = [run.instruction, run.finalSynthesis ?? '', run.sessionTitle ?? '']
        .join('\n')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

/** Agentes que constan en las rondas de una corrida, sin repetir. */
export function globalRunAgents(run: GlobalRunLike): string[] {
  const names: string[] = [];
  for (const round of run.rounds ?? []) {
    for (const execution of round.executions ?? []) {
      const name = execution.agentName?.trim();
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/* ------------------------------------------------------------------ */
/* Pestaña Conversaciones: buscar por título                            */
/* ------------------------------------------------------------------ */

export function filterConversationsByTitle<T extends { title: string }>(
  conversations: ReadonlyArray<T>,
  search: string
): T[] {
  const q = search.trim().toLowerCase();
  if (!q) return [...conversations];
  return conversations.filter((conv) => conv.title.toLowerCase().includes(q));
}
