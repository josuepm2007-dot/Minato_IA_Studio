// Fase 38 · Lecciones y skills con procedencia.
// Patrón inspirado en KiroCrew (Apache-2.0): lecciones con alcance por
// repositorio y skills con triggers/alcance/procedencia, traducido a
// TypeScript propio de MINATO (sin copiar código de ese proyecto).
//
// Reglas duras:
// - repo_scope de repositorio FALLA CERRADO: sin repo actual o con otro
//   repo, la lección/skill NO se inyecta ni se selecciona.
// - Lo global solo es global si está declarado global (o, en skills
//   heredadas sin alcance, porque las 25 base siempre fueron globales).
//   Una lección privada heredada sin proyecto no se promueve sola a global.
import path from 'node:path';
import type { LearningEntry, Provenance, RepoScope } from './types.ts';

export const MAX_LESSON_PROMPT_CHARS = 2400;
export const MAX_LESSONS_PER_RUN = 8;

export function normalizeRepoId(raw?: string | null): string | undefined {
  const value = String(raw || '').trim().replace(/\\/g, '/');
  if (!value) return undefined;
  const withoutTrailing = value.length > 1 ? value.replace(/\/+$/, '') : value;
  // Rutas absolutas: identidad canónica por ruta resuelta (sin symlinks,
  // para no depender del disco al comparar registros persistidos).
  if (withoutTrailing.startsWith('/') || /^[A-Za-z]:\//.test(withoutTrailing)) {
    return path.posix.normalize(withoutTrailing);
  }
  return withoutTrailing;
}

export function globalRepoScope(): RepoScope {
  return { kind: 'global' };
}

export function repoScopeFor(repoId: string): RepoScope {
  const normalized = normalizeRepoId(repoId);
  if (!normalized) throw new Error('repo_scope de repositorio requiere un repoId no vacío.');
  return { kind: 'repo', repoId: normalized };
}

/** Valida/normaliza un repoScope venido de disco o de la API. null = inválido. */
export function normalizeRepoScope(raw: unknown): RepoScope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.kind === 'global') return { kind: 'global' };
  if (record.kind === 'repo') {
    const repoId = normalizeRepoId(typeof record.repoId === 'string' ? record.repoId : '');
    return repoId ? { kind: 'repo', repoId } : null;
  }
  return null;
}

/**
 * ¿Aplica este alcance al repo actual? Fail-closed: alcance de repo sin
 * repo actual, o con repo distinto, nunca aplica. Alcance ausente/inválido
 * tampoco aplica salvo que el llamador declare el legado como global
 * (solo skills base heredadas).
 */
export function repoScopeMatches(
  scope: RepoScope | undefined | null,
  currentRepoId?: string | string[] | null,
  options?: { legacyAbsentIsGlobal?: boolean }
): boolean {
  if (!scope) return Boolean(options?.legacyAbsentIsGlobal);
  if (scope.kind === 'global') return true;
  // Fase 43: el repo actual puede traer alias (identidad Git + ruta del
  // clon); el alcance aplica si coincide con cualquiera. Sin alias sigue
  // fallando cerrado.
  const currents = (Array.isArray(currentRepoId) ? currentRepoId : [currentRepoId])
    .map((id) => normalizeRepoId(id))
    .filter(Boolean);
  if (currents.length === 0) return false;
  return currents.includes(normalizeRepoId(scope.repoId));
}

export function describeRepoScope(scope: RepoScope | undefined | null): string {
  if (!scope) return 'sin alcance declarado (no se inyecta)';
  return scope.kind === 'global' ? 'global' : `repo:${scope.repoId}`;
}

export function makeProvenance(input: {
  source: string;
  sourceKind: Provenance['sourceKind'];
  author?: string;
  agentId?: string;
  runId?: string;
  incidentId?: string;
  now?: string;
}): Provenance {
  const now = input.now || new Date().toISOString();
  return {
    source: input.source.trim() || 'sin-fuente-declarada',
    sourceKind: input.sourceKind,
    ...(input.author?.trim() ? { author: input.author.trim() } : {}),
    ...(input.agentId?.trim() ? { agentId: input.agentId.trim() } : {}),
    ...(input.runId?.trim() ? { runId: input.runId.trim() } : {}),
    ...(input.incidentId?.trim() ? { incidentId: input.incidentId.trim() } : {}),
    createdAt: now,
    refinedAt: now,
  };
}

/** Normaliza procedencia heredada/externa; nunca inventa una fuente falsa. */
export function normalizeProvenance(
  raw: unknown,
  fallback: { source: string; sourceKind: Provenance['sourceKind']; createdAt?: string }
): Provenance {
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const validKinds: Provenance['sourceKind'][] = [
    'failure',
    'correction',
    'run',
    'manual',
    'synthesis',
    'seed',
    'import',
    'legacy',
  ];
  const createdAt =
    typeof record.createdAt === 'string' && !Number.isNaN(Date.parse(record.createdAt))
      ? record.createdAt
      : fallback.createdAt || new Date().toISOString();
  const refinedAt =
    typeof record.refinedAt === 'string' && !Number.isNaN(Date.parse(record.refinedAt))
      ? record.refinedAt
      : createdAt;
  const text = (key: string): string | undefined =>
    typeof record[key] === 'string' && String(record[key]).trim()
      ? String(record[key]).trim()
      : undefined;
  return {
    source: text('source') || fallback.source,
    sourceKind: validKinds.includes(record.sourceKind as Provenance['sourceKind'])
      ? (record.sourceKind as Provenance['sourceKind'])
      : fallback.sourceKind,
    ...(text('author') ? { author: text('author') } : {}),
    ...(text('agentId') ? { agentId: text('agentId') } : {}),
    ...(text('runId') ? { runId: text('runId') } : {}),
    ...(text('incidentId') ? { incidentId: text('incidentId') } : {}),
    ...(text('approvedBy') ? { approvedBy: text('approvedBy') } : {}),
    ...(text('approvedAt') ? { approvedAt: text('approvedAt') } : {}),
    createdAt,
    refinedAt,
  };
}

export function describeProvenance(provenance?: Provenance | null): string {
  if (!provenance) return 'procedencia no registrada';
  const parts = [
    `fuente ${provenance.source} (${provenance.sourceKind})`,
    provenance.author ? `autor ${provenance.author}` : '',
    provenance.agentId ? `agente ${provenance.agentId}` : '',
    provenance.runId ? `corrida ${provenance.runId}` : '',
    provenance.incidentId ? `incidente ${provenance.incidentId}` : '',
    `creada ${provenance.createdAt.slice(0, 10)}`,
    provenance.refinedAt !== provenance.createdAt
      ? `refinada ${provenance.refinedAt.slice(0, 10)}`
      : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

function normalizeTriggerText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Triggers positivos y negativos. Un trigger con prefijo «!» en la lista
 * clásica (p. ej. «!test») cuenta como negativo: si aparece en la
 * instrucción, la skill queda excluida aunque un positivo coincida.
 */
export function splitTriggers(triggers: string[], negativeTriggers?: string[]): {
  positive: string[];
  negative: string[];
} {
  const positive: string[] = [];
  const negative: string[] = [];
  for (const raw of triggers || []) {
    const value = String(raw || '').trim();
    if (!value) continue;
    if (value.startsWith('!')) {
      const clean = value.slice(1).trim();
      if (clean) negative.push(clean);
    } else {
      positive.push(value);
    }
  }
  for (const raw of negativeTriggers || []) {
    const clean = String(raw || '').trim().replace(/^!/, '').trim();
    if (clean && !negative.includes(clean)) negative.push(clean);
  }
  return { positive, negative };
}

export function matchTriggers(
  instruction: string,
  triggers: string[],
  negativeTriggers?: string[]
): { matched: string[]; excludedBy: string[] } {
  const text = normalizeTriggerText(instruction);
  const { positive, negative } = splitTriggers(triggers, negativeTriggers);
  return {
    matched: positive.filter((t) => text.includes(normalizeTriggerText(t))),
    excludedBy: negative.filter((t) => text.includes(normalizeTriggerText(t))),
  };
}

/**
 * Alcance efectivo de una lección. Declarado manda; heredada: compartida =
 * global, privada con proyecto = ese repo, privada sin proyecto = sin
 * alcance (fail-closed, nunca se inyecta como global por accidente).
 */
export function effectiveLessonRepoScope(entry: LearningEntry): RepoScope | null {
  const declared = normalizeRepoScope(entry.repoScope);
  if (declared) return declared;
  if (entry.scope === 'shared') return { kind: 'global' };
  const project = normalizeRepoId(entry.projectPath);
  if (project) return { kind: 'repo', repoId: project };
  return null;
}

export interface LessonPromptBlock {
  text: string;
  includedIds: string[];
  /** Aprobadas en alcance que quedaron fuera por tope de conteo/caracteres. */
  omittedCount: number;
  chars: number;
  maxChars: number;
  maxCount: number;
}

/**
 * Bloque de lecciones para el prompt de una corrida. Solo lecciones
 * Approved (una propuesta staged/Candidate jamás se inyecta), del dueño o
 * compartidas, dentro de su repo_scope. Orden de prioridad declarado:
 * 1) las del repo actual antes que las globales, 2) priority mayor,
 * 3) confianza × frecuencia, 4) más recientes. Tope duro de conteo y de
 * caracteres: lo que no cabe se cuenta como omitido, no se recorta a
 * medias una lección.
 */
export function buildLessonPromptBlock(
  entries: LearningEntry[],
  options: {
    ownerUid?: string;
    repoId?: string | string[] | null;
    maxChars?: number;
    maxCount?: number;
  }
): LessonPromptBlock {
  const maxChars = Math.max(200, options.maxChars ?? MAX_LESSON_PROMPT_CHARS);
  const maxCount = Math.max(1, options.maxCount ?? MAX_LESSONS_PER_RUN);
  const ownerUid = options.ownerUid?.trim();
  const currentRepo = options.repoId;

  const eligible = entries
    .filter((entry) => entry.state === 'Approved')
    .filter((entry) => {
      if (entry.scope === 'shared') return true;
      // Privada (o heredada con dueño): solo su dueño. Sin dueño verificable
      // no se inyecta a nadie.
      return Boolean(ownerUid && entry.ownerUid && entry.ownerUid === ownerUid);
    })
    .map((entry) => ({ entry, scope: effectiveLessonRepoScope(entry) }))
    .filter(({ scope }) => repoScopeMatches(scope, currentRepo))
    .sort((a, b) => {
      const repoRank = (s: RepoScope | null) => (s?.kind === 'repo' ? 0 : 1);
      return (
        repoRank(a.scope) - repoRank(b.scope) ||
        (b.entry.priority || 0) - (a.entry.priority || 0) ||
        b.entry.confidence * Math.max(1, b.entry.frequency) -
          a.entry.confidence * Math.max(1, a.entry.frequency) ||
        b.entry.updatedAt.localeCompare(a.entry.updatedAt)
      );
    });

  const header =
    'LECCIONES APROBADAS (procedencia y alcance verificados; aplícalas si encajan, no inventes otras):';
  const lines: string[] = [];
  const includedIds: string[] = [];
  let chars = header.length;
  for (const { entry, scope } of eligible) {
    if (includedIds.length >= maxCount) break;
    const line =
      `- [${describeRepoScope(scope)}] ${entry.title}: ${entry.recommendedAction} ` +
      `(patrón: ${entry.pattern}; ${describeProvenance(entry.provenance)})`;
    if (chars + 1 + line.length > maxChars) continue;
    lines.push(line);
    includedIds.push(entry.id);
    chars += 1 + line.length;
  }
  const omittedCount = eligible.length - includedIds.length;
  const footerCandidate =
    omittedCount > 0
      ? `\n(${omittedCount} lección(es) aprobada(s) en alcance omitida(s) por tope de ${maxCount} / ${maxChars} caracteres.)`
      : '';
  // El tope de caracteres es duro: el aviso de omisión solo entra si cabe.
  const footer = chars + footerCandidate.length <= maxChars ? footerCandidate : '';
  const text =
    includedIds.length > 0 ? `${header}\n${lines.join('\n')}${footer}` : '';
  return {
    text,
    includedIds,
    omittedCount,
    chars: text.length,
    maxChars,
    maxCount,
  };
}
