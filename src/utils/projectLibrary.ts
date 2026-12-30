// Fase 27 · Proyectos (módulo 15 de 17): biblioteca honesta de proyectos.
// Topes, favoritos, búsqueda/filtro/orden, nombre único al duplicar,
// confirmación de borrado con tamaño y última actividad real.
// El servidor usa los mismos números (tests/fase27Proyectos.test.ts fija
// la paridad con server/workspace/foundation.ts).
import type { ProjectRecord, ProjectStatus, ProjectType } from '../types.ts';
import { normalizeProjectManualState, type ProjectManualState } from '../../shared/projectManualState.ts';

export type ProjectManualStateFilter = ProjectManualState | 'sin_estado' | 'all';

export const PROJECTS_MAX = 500;
export const PROJECTS_WARN_AT = 490;
export const DELETED_PROJECT_BACKUPS_MAX = 20;

export type ProjectScope = 'active' | 'archived' | 'trashed';
export type ProjectSort = 'recent' | 'oldest' | 'name' | 'size' | 'errors';
export type ProjectDateFilter = 'all' | 'today' | 'week' | 'month';

export interface ProjectLimitsInfo {
  count: number;
  max: number;
  warnAt: number;
  evictedTotal: number;
  lastEvicted?: { name: string; projectId: string; at: string } | null;
  deletedBackupsCount?: number;
  deletedBackupsMax?: number;
}

export interface DeletedProjectBackupInfo {
  backupId: string;
  projectId: string;
  name: string;
  deletedAt: string;
  fileCount: number;
  sizeBytes: number;
  excludedSensitiveCount: number;
}

/** Fecha real de disco si existe; si no, la del registro (declarado en UI). */
export function projectDateMs(p: ProjectRecord): number {
  const raw = p.diskUpdatedAt || p.updatedAt || p.lastActivityAt || p.createdAt;
  const ms = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

export function projectSizeBytes(p: ProjectRecord): number {
  if (typeof p.diskSizeBytes === 'number') return p.diskSizeBytes;
  if (typeof p.totalBytes === 'number') return p.totalBytes;
  return 0;
}

/** Fantasma: hay registro pero la carpeta local no existe. Nunca «sano». */
export function isGhostProject(p: ProjectRecord): boolean {
  return p.localExists === false || p.missingFolder === true;
}

export function filterProjects(
  projects: ProjectRecord[],
  opts: {
    scope: ProjectScope;
    q?: string;
    type?: ProjectType | 'all';
    status?: ProjectStatus | 'all';
    date?: ProjectDateFilter;
    favoritesOnly?: boolean;
    manualState?: ProjectManualStateFilter;
    nowMs?: number;
  }
): ProjectRecord[] {
  const q = (opts.q || '').trim().toLowerCase();
  const now = opts.nowMs ?? Date.now();
  const dateWindowMs =
    opts.date === 'today'
      ? 24 * 60 * 60 * 1000
      : opts.date === 'week'
        ? 7 * 24 * 60 * 60 * 1000
        : opts.date === 'month'
          ? 30 * 24 * 60 * 60 * 1000
          : 0;
  return projects.filter((p) => {
    const trashed = Boolean(p.deletedAt);
    const archived = Boolean(p.archived) && !trashed;
    if (opts.scope === 'trashed' && !trashed) return false;
    if (opts.scope === 'archived' && !archived) return false;
    if (opts.scope === 'active' && (trashed || archived)) return false;
    if (opts.type && opts.type !== 'all' && p.projectType !== opts.type) return false;
    if (opts.status && opts.status !== 'all' && p.status !== opts.status) return false;
    if (opts.favoritesOnly && !p.favorite) return false;
    if (opts.manualState && opts.manualState !== 'all') {
      const state = normalizeProjectManualState(p.manualState);
      if (opts.manualState === 'sin_estado' ? state !== null : state !== opts.manualState)
        return false;
    }
    if (dateWindowMs > 0 && now - projectDateMs(p) > dateWindowMs) return false;
    if (q) {
      const hay =
        `${p.name} ${p.description} ${p.goal} ${p.techStack.join(' ')} ${p.projectType}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Favoritos siempre arriba; dentro de cada grupo manda el criterio elegido. */
export function sortProjects(
  projects: ProjectRecord[],
  sortBy: ProjectSort
): ProjectRecord[] {
  return [...projects].sort((a, b) => {
    const fav = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
    if (fav !== 0) return fav;
    if (sortBy === 'name') return a.name.localeCompare(b.name);
    if (sortBy === 'oldest') return projectDateMs(a) - projectDateMs(b);
    if (sortBy === 'size') return projectSizeBytes(b) - projectSizeBytes(a);
    if (sortBy === 'errors') return (b.errorCount || 0) - (a.errorCount || 0);
    return projectDateMs(b) - projectDateMs(a);
  });
}

/**
 * Nombre único para la copia: si «X copia» ya existe, «X copia 2», «X copia 3»…
 * Comparación sin importar mayúsculas ni espacios de borde.
 */
export function uniqueProjectName(desired: string, existingNames: string[]): string {
  const base = desired.trim() || 'Proyecto copia';
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} ${Date.now()}`;
}

export function formatProjectBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Texto de confirmación de borrado: nombre, tamaño y respaldo previo claros. */
export function deleteConfirmationText(
  p: ProjectRecord,
  opts?: { bulk?: boolean; hasCloud?: boolean }
): string {
  const ghost = isGhostProject(p);
  const size = ghost
    ? 'sin carpeta local (solo registro)'
    : `${formatProjectBytes(projectSizeBytes(p))} en disco · ${p.fileCount ?? 0} archivo(s)`;
  const cloud = opts?.hasCloud ? ' y su registro en Firebase' : '';
  return (
    `¿Eliminar definitivamente "${p.name}" (${size})?\n\n` +
    `Antes de borrar se guarda un respaldo recuperable en este equipo ` +
    `(sin archivos sensibles .env/claves), restaurable desde la papelera ` +
    `(se conservan los últimos ${DELETED_PROJECT_BACKUPS_MAX}).\n` +
    `Se eliminan sus archivos, versiones y respaldos anteriores${cloud}. ` +
    `El respaldo previo es la única vía de vuelta.`
  );
}

export function trashConfirmationText(p: ProjectRecord): string {
  const ghost = isGhostProject(p);
  const size = ghost
    ? 'sin carpeta local (solo registro)'
    : `${formatProjectBytes(projectSizeBytes(p))} · ${p.fileCount ?? 0} archivo(s)`;
  return `¿Enviar "${p.name}" (${size}) a la papelera? No se borra nada todavía: podrás restaurarlo después.`;
}

/**
 * Última actividad real: qué corrida lo tocó y cuándo. Sin corrida registrada
 * se declara, no se inventa desde la fecha de creación.
 */
export function lastActivityLabel(p: ProjectRecord): string {
  const run = p.lastRun;
  if (run && run.at) {
    const who = run.agentName || run.label || 'Corrida';
    const id = run.runId ? ` · corrida ${run.runId.slice(0, 12)}` : '';
    return `Última corrida: ${who}${id} · ${run.at.slice(0, 16).replace('T', ' ')}`;
  }
  if (p.lastAgentAction) {
    return `Sin registro de corrida · última acción registrada: ${p.lastAgentAction}`;
  }
  return 'Sin registro de corrida';
}

/**
 * Favoritos de proyectos solo-Firebase (sin carpeta local): el favorito
 * local vive en el servidor; el remoto, en este navegador (declarado en UI).
 * No viaja a Firestore: las reglas desplegadas rechazarían el campo nuevo.
 */
const LOCAL_FAVORITES_KEY = 'minato-project-favorites';

export function listLocalFavoriteProjectIds(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_FAVORITES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function setLocalFavoriteProjectId(projectId: string, favorite: boolean): string[] {
  const current = listLocalFavoriteProjectIds();
  const next = favorite
    ? Array.from(new Set([projectId, ...current]))
    : current.filter((id) => id !== projectId);
  try {
    localStorage.setItem(LOCAL_FAVORITES_KEY, JSON.stringify(next));
  } catch {
    /* almacenamiento no disponible */
  }
  return next;
}
