/**
 * Fase 51 · Métricas por corrida.
 *
 * Qué hace: resume los registros de historial de UNA corrida (mismo runId)
 * en lo que Josué pidió ver en Historial: cuánto tardó cada agente, qué
 * modelo/proveedor usó y dónde se bloqueó.
 * Qué expone: summarizeRunMetrics + formatRunDuration.
 * De qué depende: solo de los campos que el historial ya guarda
 * (agentName, providerName, modelId, durationMs, status, stage,
 * componentOrFile, finalError/originalError, timestamp/finishedAt).
 * No toca la lógica de agentes: es lectura y presentación.
 */

export interface RunMetricEntryLike {
  agentName: string;
  providerName: string;
  modelId: string;
  durationMs: number;
  status: string;
  outcome?: string;
  operation?: string;
  stage?: string;
  componentOrFile?: string;
  timestamp?: string;
  finishedAt?: string;
  finalError?: string;
  originalError?: string;
  retries?: number;
}

export interface RunAgentMetric {
  agentName: string;
  /** Proveedor/modelo usados (únicos, en orden de aparición). */
  models: string[];
  calls: number;
  /** Suma de duración de sus registros. */
  totalMs: number;
  /** Peor estado visto: blocked > failed/error > resto. */
  worstStatus: string;
  blocked: boolean;
  /** Dónde se bloqueó/falló: etapa u operación + archivo, si consta. */
  blockedAt?: string;
  /** Causa corta del bloqueo/fallo, si consta. */
  blockedCause?: string;
  retries: number;
}

export interface RunMetrics {
  agents: RunAgentMetric[];
  /** Suma de duración de todos los registros (trabajo de agentes). */
  totalAgentMs: number;
  /** Reloj de pared: primer inicio → último fin, si las fechas constan. */
  wallClockMs: number | null;
  slowest: RunAgentMetric | null;
  blockedAgents: RunAgentMetric[];
}

const STATUS_RANK: Record<string, number> = {
  blocked: 5,
  failed: 4,
  error: 4,
  cancelled: 3,
  completed_with_warnings: 2,
  recovered: 1,
  completed: 0,
  success: 0,
};

function rank(status: string): number {
  return STATUS_RANK[status] ?? 1;
}

function shortCause(entry: RunMetricEntryLike): string | undefined {
  const raw = (entry.finalError || entry.originalError || '').trim();
  if (!raw) return undefined;
  const firstLine = raw.split('\n')[0].trim();
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine;
}

export function summarizeRunMetrics(entries: RunMetricEntryLike[]): RunMetrics {
  const byAgent = new Map<string, RunAgentMetric>();
  let totalAgentMs = 0;
  let firstStart: number | null = null;
  let lastEnd: number | null = null;

  for (const entry of entries) {
    const name = entry.agentName || 'Sistema';
    let metric = byAgent.get(name);
    if (!metric) {
      metric = {
        agentName: name,
        models: [],
        calls: 0,
        totalMs: 0,
        worstStatus: entry.status,
        blocked: false,
        retries: 0,
      };
      byAgent.set(name, metric);
    }
    metric.calls += 1;
    const duration = Number.isFinite(entry.durationMs) ? Math.max(0, entry.durationMs) : 0;
    metric.totalMs += duration;
    totalAgentMs += duration;
    metric.retries += entry.retries || 0;
    const model = `${entry.providerName || 'sin proveedor'}/${entry.modelId || 'sin modelo'}`;
    if (!metric.models.includes(model)) metric.models.push(model);
    if (rank(entry.status) > rank(metric.worstStatus)) metric.worstStatus = entry.status;
    if (entry.status === 'blocked' || entry.status === 'failed' || entry.status === 'error') {
      if (entry.status === 'blocked') metric.blocked = true;
      const where = [entry.stage || entry.operation, entry.componentOrFile]
        .filter(Boolean)
        .join(' · ');
      if (where && !metric.blockedAt) metric.blockedAt = where;
      const cause = shortCause(entry);
      if (cause && !metric.blockedCause) metric.blockedCause = cause;
    }
    const start = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
    if (Number.isFinite(start)) {
      firstStart = firstStart === null ? start : Math.min(firstStart, start);
      const finished = entry.finishedAt ? Date.parse(entry.finishedAt) : NaN;
      const end = Number.isFinite(finished) ? finished : start + duration;
      lastEnd = lastEnd === null ? end : Math.max(lastEnd, end);
    }
  }

  const agents = Array.from(byAgent.values()).sort((a, b) => b.totalMs - a.totalMs);
  return {
    agents,
    totalAgentMs,
    wallClockMs:
      firstStart !== null && lastEnd !== null && lastEnd >= firstStart
        ? lastEnd - firstStart
        : null,
    slowest: agents[0] ?? null,
    blockedAgents: agents.filter((a) => a.blocked),
  };
}

/** Duración legible con segundos siempre: 850 ms · 22.7 s · 3 min 05 s. */
export function formatRunDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'sin dato';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return `${minutes} min ${String(rest).padStart(2, '0')} s`;
}
