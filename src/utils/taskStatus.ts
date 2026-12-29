/**
 * Fase 23 · Centro de tareas honesto: definiciones ÚNICAS de estado,
 * contadores y tope, compartidas por Centro de tareas, Dashboard y
 * pruebas. Debe coincidir con TASKS_MAX en server/studioStore.ts
 * (una prueba lo fija).
 */
import type { TaskRecord } from '../types';

/** Tope global de tareas guardadas (todos los dueños). */
export const TASKS_MAX = 200;
/** Desde aquí la pantalla avisa que la más vieja saldrá al llegar al tope. */
export const TASKS_WARN_AT = 190;

/** Única definición de «tarea activa» en toda la app. */
export const ACTIVE_TASK_STATUSES = [
  'running',
  'queued',
  'pending',
  'planned',
] as const;

export function isActiveTask(task: { status: string }): boolean {
  return (ACTIVE_TASK_STATUSES as readonly string[]).includes(task.status);
}

/** Completada pero con fallos: no lleva la insignia verde plena. */
export function isPartialTask(task: {
  status: string;
  meta?: Record<string, string | number | boolean>;
  resultSummary?: string;
}): boolean {
  if (task.status !== 'completed') return false;
  if (task.meta?.partial === true) return true;
  // Tareas anteriores a la Fase 23: el resumen llevaba el prefijo.
  return Boolean(task.resultSummary?.startsWith('[Parcial]'));
}

export interface TaskCounts {
  total: number;
  active: number;
  completed: number;
  partial: number;
  failed: number;
  paused: number;
  cancelled: number;
  intervention: number;
}

/** Contadores únicos: total = suma de todas las categorías. */
export function countTasks(
  tasks: ReadonlyArray<{
    status: string;
    meta?: Record<string, string | number | boolean>;
    resultSummary?: string;
  }>
): TaskCounts {
  const counts: TaskCounts = {
    total: tasks.length,
    active: 0,
    completed: 0,
    partial: 0,
    failed: 0,
    paused: 0,
    cancelled: 0,
    intervention: 0,
  };
  for (const t of tasks) {
    if (isActiveTask(t)) counts.active += 1;
    else if (t.status === 'completed') {
      if (isPartialTask(t)) counts.partial += 1;
      else counts.completed += 1;
    } else if (t.status === 'failed') counts.failed += 1;
    else if (t.status === 'paused') counts.paused += 1;
    else if (t.status === 'cancelled') counts.cancelled += 1;
    else if (t.status === 'needs_intervention') counts.intervention += 1;
  }
  return counts;
}

export function countActiveTasks(
  tasks: ReadonlyArray<{ status: string }>
): number {
  return tasks.filter(isActiveTask).length;
}

/**
 * Reintento real: solo donde quedan datos para re-ejecutar de verdad.
 * - image_gen con prompt guardado (desde la Fase 23): regenera.
 * - repo_import con URL: reimporta.
 * Chat Global no se reintenta desde aquí: su reanudación real es
 * «Terminar lo pendiente» en la propia sesión; sin botón decorativo.
 */
export function taskRetryKind(
  task: Pick<TaskRecord, 'type' | 'status' | 'meta'>
): 'image' | 'repo' | null {
  if (
    task.status !== 'failed' &&
    task.status !== 'cancelled' &&
    task.status !== 'needs_intervention'
  ) {
    return null;
  }
  if (task.type === 'image_gen' && typeof task.meta?.prompt === 'string' && task.meta.prompt) {
    return 'image';
  }
  if (task.type === 'repo_import' && typeof task.meta?.url === 'string' && task.meta.url) {
    return 'repo';
  }
  return null;
}

/** Pausar/reanudar solo tienen sentido con una corrida viva detrás. */
export function taskHasLiveRun(
  task: Pick<TaskRecord, 'type' | 'meta'>
): boolean {
  return task.type === 'global_chat' && typeof task.meta?.runId === 'string' && Boolean(task.meta.runId);
}
