// Fase 17 · Coordinación física + Agentes IA (módulo 5 de 17).
// Fase 35 · Un archivo, un dueño de verdad: la revisión del plan resuelve
// también solapes entre patrones (el más específico gana; el otro queda
// solo-propuesta en la zona solapada) y la fusión no deja que una creación
// con base inexistente pise el archivo que otro ya creó.
// Módulo puro (sin red ni disco) con las decisiones que el flujo real
// conecta: topología, fundación primero, revisión del plan antes de
// ejecutar, fusión validada desde staging, heartbeat de escritor sin
// progreso, checklist determinista de entrega y checkpoint reanudable
// sin duplicar escrituras ya aplicadas.
import crypto from 'node:crypto';

export type CoordinationTopology = 'directo' | 'unico' | 'paralelo' | 'fases';

export interface PlanTaskLike {
  agentId: string;
  agentName: string;
  waveIndex: number;
  ownedPaths: string[];
  proposalOnlyPaths: string[];
  dependsOnAgentIds: string[];
}

export interface PlanReviewIssue {
  kind: 'solape_propiedad' | 'dependencia_circular' | 'sin_dueno_compartido';
  detail: string;
  agentIds: string[];
  path?: string;
}

export interface PlanReviewResult<T extends PlanTaskLike> {
  tasks: T[];
  issues: PlanReviewIssue[];
  topology: CoordinationTopology;
  foundationAgentIds: string[];
}

const FOUNDATION_PATH_RE =
  /^(package\.json|tsconfig\.json|index\.html|prisma\/schema\.prisma|src\/types\/index\.ts|backend\/src\/types\/index\.ts|src\/types\.ts)$/;

export function isFoundationPath(p: string): boolean {
  return FOUNDATION_PATH_RE.test(p.replace(/\\/g, '/').replace(/^\.\//, ''));
}

function isExactPath(p: string): boolean {
  return !p.includes('*');
}

export function normOwnershipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

/**
 * ¿La ruta cae dentro del patrón de propiedad? Misma semántica que
 * matchesDomainPathPattern: `dir/**` cubre el árbol, `*` no cruza `/` y
 * una ruta exacta también cubre lo que cuelga de ella (carpeta dueña).
 */
export function matchesOwnershipPattern(relPath: string, pattern: string): boolean {
  const rel = normOwnershipPath(relPath);
  const pat = normOwnershipPath(pattern);
  if (!rel || !pat) return false;
  if (pat.endsWith('/**')) {
    const prefix = pat.slice(0, -3);
    return rel === prefix || rel.startsWith(`${prefix}/`);
  }
  if (pat.includes('*')) {
    const escaped = pat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*');
    return new RegExp(`^${escaped}$`, 'i').test(rel);
  }
  return rel === pat || rel.startsWith(`${pat}/`);
}

/**
 * Especificidad de un patrón de propiedad: ruta exacta manda sobre
 * patrón; entre patrones, más segmentos literales y más texto literal
 * ganan (`backend/src/routes/**` > `backend/**`, `tests/e2e/**` >
 * `tests/**`). Patrones idénticos empatan: gana el primero del plan.
 */
export function ownershipPatternSpecificity(pattern: string): number {
  const pat = normOwnershipPath(pattern);
  const segments = pat.split('/').filter(Boolean);
  const literalSegments = segments.filter((seg) => !seg.includes('*')).length;
  const literalChars = pat.replace(/\*/g, '').length;
  const wildcards = (pat.match(/\*/g) || []).length;
  return (
    (isExactPath(pat) ? 100_000 : 0) +
    literalSegments * 1_000 +
    literalChars * 10 -
    wildcards * 100 +
    segments.length
  );
}

/** ¿Existe una cadena que calce con ambos glob de un segmento (`*` libre)? */
function segmentGlobsOverlap(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const memo = new Map<string, boolean>();
  const go = (i: number, j: number): boolean => {
    const key = `${i}:${j}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let result: boolean;
    if (i >= x.length) {
      result = /^\**$/.test(y.slice(j));
    } else if (j >= y.length) {
      result = /^\**$/.test(x.slice(i));
    } else if (x[i] === '*' && y[j] === '*') {
      result = go(i + 1, j) || go(i, j + 1);
    } else if (x[i] === '*') {
      result = go(i + 1, j) || go(i, j + 1);
    } else if (y[j] === '*') {
      result = go(i, j + 1) || go(i + 1, j);
    } else {
      result = x[i] === y[j] && go(i + 1, j + 1);
    }
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

function patternSegments(pattern: string): string[] {
  const pat = normOwnershipPath(pattern);
  const segments = pat.split('/').filter(Boolean);
  // Una ruta exacta también es dueña de lo que cuelga de ella.
  if (isExactPath(pat)) segments.push('**');
  return segments;
}

/**
 * ¿Dos patrones de propiedad pueden reclamar el mismo archivo?
 * Fase 35: antes los patrones con `*` se dejaban pasar y dos agentes de
 * la misma ola podían ser «dueños» del mismo archivo nuevo.
 */
export function ownershipPatternsOverlap(a: string, b: string): boolean {
  const segA = patternSegments(a);
  const segB = patternSegments(b);
  const memo = new Map<string, boolean>();
  const go = (i: number, j: number): boolean => {
    const key = `${i}:${j}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let result: boolean;
    if (i >= segA.length && j >= segB.length) {
      result = true;
    } else if (segA[i] === '**' && segB[j] === '**') {
      result = go(i + 1, j) || go(i, j + 1) || go(i + 1, j + 1);
    } else if (segA[i] === '**') {
      // ** calza cero segmentos o consume uno del otro patrón.
      result = go(i + 1, j) || (j < segB.length && go(i, j + 1));
    } else if (segB[j] === '**') {
      result = go(i, j + 1) || (i < segA.length && go(i + 1, j));
    } else if (i >= segA.length || j >= segB.length) {
      result = false;
    } else {
      result = segmentGlobsOverlap(segA[i], segB[j]) && go(i + 1, j + 1);
    }
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

/** ¿Todo lo que calza `loser` también calza `winner`? (subconjunto) */
function patternCoversPattern(winner: string, loser: string): boolean {
  const w = normOwnershipPath(winner);
  const l = normOwnershipPath(loser);
  if (w === l) return true;
  if (w.endsWith('/**')) {
    const prefix = w.slice(0, -3);
    const loserBase = l.endsWith('/**') ? l.slice(0, -3) : l;
    return (
      !loserBase.includes('*') &&
      (loserBase === prefix || loserBase.startsWith(`${prefix}/`))
    );
  }
  return false;
}

/**
 * Topología según la forma real del equipo: 0-1 agentes = único/directo,
 * dependencias entre tareas = fases, resto en paralelo.
 */
export function decideTopology(tasks: PlanTaskLike[]): CoordinationTopology {
  if (tasks.length === 0) return 'directo';
  if (tasks.length === 1) return 'unico';
  const hasDeps = tasks.some((t) => t.dependsOnAgentIds.length > 0);
  const waves = new Set(tasks.map((t) => t.waveIndex));
  if (hasDeps || waves.size > 1) return 'fases';
  return 'paralelo';
}

/**
 * Revisión del plan ANTES de ejecutar + fundación primero.
 * - Fase 35: solape de propiedad entre dos agentes, también entre
 *   patrones con `*` (antes se dejaban pasar): el patrón más específico
 *   gana y el otro pasa a solo-propuesta en la zona solapada. Si el
 *   patrón perdedor está entero dentro del ganador (idénticos incluidos:
 *   gana el primero del plan), sale de propiedad y queda solo-propuesta;
 *   si solo se cruzan en parte (`backend/**` vs `backend/src/routes/**`),
 *   el amplio conserva el resto y la zona específica entra en su
 *   solo-propuesta como recorte. Un archivo, un dueño de verdad.
 * - Dueños de archivos de fundación van en ola 0; el resto se desplaza
 *   una ola para no escribir contra una fundación a medias.
 * - Dependencias circulares se reportan y se rompen (se quita la arista
 *   que cierra el ciclo) para que la corrida no se cuelgue.
 */
export function reviewAndOrderPlan<T extends PlanTaskLike>(input: {
  tasks: T[];
  sharedFileOwners?: Record<string, string>;
}): PlanReviewResult<T> {
  const issues: PlanReviewIssue[] = [];
  const tasks = input.tasks.map((t) => ({
    ...t,
    ownedPaths: [...t.ownedPaths],
    proposalOnlyPaths: [...t.proposalOnlyPaths],
    dependsOnAgentIds: [...t.dependsOnAgentIds],
  })) as T[];

  // Solapes de propiedad: rutas exactas y patrones (Fase 35).
  interface OwnershipClaim {
    taskIndex: number;
    agentId: string;
    pattern: string;
    specificity: number;
    /** Dueño único de archivo compartido: manda sobre cualquier patrón. */
    shared: boolean;
  }
  const claims: OwnershipClaim[] = [];
  for (const [file, ownerId] of Object.entries(input.sharedFileOwners || {})) {
    claims.push({
      taskIndex: tasks.findIndex((t) => t.agentId === ownerId),
      agentId: ownerId,
      pattern: file,
      specificity: ownershipPatternSpecificity(file) + 1_000_000,
      shared: true,
    });
  }
  tasks.forEach((task, taskIndex) => {
    for (const pattern of task.ownedPaths) {
      claims.push({
        taskIndex,
        agentId: task.agentId,
        pattern,
        specificity: ownershipPatternSpecificity(pattern),
        shared: false,
      });
    }
  });

  const removedOwned = new Map<number, Set<string>>();
  // Cambios agregados por (perdedor → ganador) para no inundar el plan.
  const changes = new Map<
    string,
    { loser: T; winnerId: string; removed: string[]; carved: string[] }
  >();
  const recordChange = (
    loser: T,
    winnerId: string,
    kind: 'removed' | 'carved',
    pattern: string
  ) => {
    const key = `${loser.agentId}→${winnerId}`;
    const entry =
      changes.get(key) || { loser, winnerId, removed: [], carved: [] };
    if (!entry[kind].includes(pattern)) entry[kind].push(pattern);
    changes.set(key, entry);
  };

  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const a = claims[i];
      const b = claims[j];
      if (a.agentId === b.agentId) continue;
      if (!ownershipPatternsOverlap(a.pattern, b.pattern)) continue;
      // Gana el más específico; en empate, el reclamo compartido y luego
      // el primero del plan (orden de claims = orden de tareas).
      const winner =
        a.specificity !== b.specificity
          ? a.specificity > b.specificity
            ? a
            : b
          : a.shared !== b.shared
            ? a.shared
              ? a
              : b
            : a;
      const loser = winner === a ? b : a;
      if (loser.shared || loser.taskIndex < 0) continue;
      const loserTask = tasks[loser.taskIndex];
      if (patternCoversPattern(winner.pattern, loser.pattern)) {
        // El patrón perdedor entero es del ganador: sale de propiedad.
        if (!removedOwned.has(loser.taskIndex)) {
          removedOwned.set(loser.taskIndex, new Set());
        }
        if (!removedOwned.get(loser.taskIndex)!.has(loser.pattern)) {
          removedOwned.get(loser.taskIndex)!.add(loser.pattern);
          if (!loserTask.proposalOnlyPaths.includes(loser.pattern)) {
            loserTask.proposalOnlyPaths.push(loser.pattern);
          }
          recordChange(loserTask, winner.agentId, 'removed', loser.pattern);
        }
      } else {
        // Cruce parcial: el amplio conserva el resto; la zona del
        // específico queda solo-propuesta para él (recorte).
        const alreadyCarved = loserTask.proposalOnlyPaths.some(
          (p) => p === winner.pattern || patternCoversPattern(p, winner.pattern)
        );
        if (!alreadyCarved) {
          loserTask.proposalOnlyPaths.push(winner.pattern);
          recordChange(loserTask, winner.agentId, 'carved', winner.pattern);
        }
      }
    }
  }
  for (const [taskIndex, removed] of removedOwned) {
    tasks[taskIndex].ownedPaths = tasks[taskIndex].ownedPaths.filter(
      (p) => !removed.has(p)
    );
  }
  for (const change of changes.values()) {
    const parts: string[] = [];
    if (change.removed.length) {
      parts.push(
        `${change.removed.map((p) => `"${p}"`).join(', ')} pasa a solo-propuesta`
      );
    }
    if (change.carved.length) {
      parts.push(
        `la zona ${change.carved.map((p) => `"${p}"`).join(', ')} queda solo-propuesta`
      );
    }
    issues.push({
      kind: 'solape_propiedad',
      detail:
        `Solape de propiedad entre ${change.winnerId} y ${change.loser.agentId}: ` +
        `gana el patrón más específico (${change.winnerId}) y para ` +
        `${change.loser.agentName} ${parts.join(' y ')}; un archivo, un dueño.`,
      agentIds: [change.winnerId, change.loser.agentId],
      path: change.removed[0] || change.carved[0],
    });
  }

  // Dependencias circulares: DFS, se quita la arista que cierra el ciclo.
  const byId = new Map(tasks.map((t) => [t.agentId, t]));
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, stack: string[]) => {
    state.set(id, 'visiting');
    const task = byId.get(id);
    if (task) {
      task.dependsOnAgentIds = task.dependsOnAgentIds.filter((dep) => {
        if (!byId.has(dep)) return false;
        if (state.get(dep) === 'visiting') {
          issues.push({
            kind: 'dependencia_circular',
            detail: `Dependencia circular ${[...stack, id, dep].join(' → ')}; se retira la arista ${id} → ${dep} antes de ejecutar.`,
            agentIds: [id, dep],
          });
          return false;
        }
        return true;
      });
      for (const dep of task.dependsOnAgentIds) {
        if (!state.has(dep)) visit(dep, [...stack, id]);
      }
    }
    state.set(id, 'done');
  };
  for (const t of tasks) if (!state.has(t.agentId)) visit(t.agentId, []);

  // Fundación primero.
  const foundationAgentIds = tasks
    .filter((t) => t.ownedPaths.some((p) => isExactPath(p) && isFoundationPath(p)))
    .map((t) => t.agentId);
  if (foundationAgentIds.length > 0 && tasks.length > foundationAgentIds.length) {
    const minWave = Math.min(...tasks.map((t) => t.waveIndex));
    for (const t of tasks) {
      if (foundationAgentIds.includes(t.agentId)) {
        t.waveIndex = minWave;
      } else if (t.waveIndex <= minWave) {
        t.waveIndex = minWave + 1;
      }
      // Quien no es fundación espera a la fundación si no tenía dependencia.
      if (
        !foundationAgentIds.includes(t.agentId) &&
        t.dependsOnAgentIds.length === 0
      ) {
        t.dependsOnAgentIds = [...foundationAgentIds];
      }
    }
  }

  return { tasks, issues, topology: decideTopology(tasks), foundationAgentIds };
}

// ---------------------------------------------------------------------------
// Staging por agente con fusión validada
// ---------------------------------------------------------------------------

export interface StagedWrite {
  agentId: string;
  path: string;
  contentHash: string;
  /**
   * Hash de la base sobre la que escribió. `null` = el archivo NO existía
   * cuando el agente empezó (creación); `undefined` = sin snapshot, no se
   * sabe. La distinción importa en la Fase 35 (carrera de creación).
   */
  baseHash?: string | null;
}

export interface MergeDecision {
  merge: boolean;
  reason: string;
}

/**
 * Una escritura en staging solo se fusiona al proyecto si: el agente es
 * dueño (o no hay dueño asignado), la base sobre la que escribió sigue
 * siendo la actual (nadie pisó el archivo entremedio) y no es idéntica
 * a lo ya aplicado (checkpoint: no duplicar).
 */
export function decideStagedMerge(input: {
  write: StagedWrite;
  ownerAgentId?: string | null;
  currentHash: string | null;
  alreadyAppliedHashes?: Record<string, string>;
}): MergeDecision {
  const { write } = input;
  if (input.ownerAgentId && input.ownerAgentId !== write.agentId) {
    return {
      merge: false,
      reason: `"${write.path}" es de ${input.ownerAgentId}; la escritura de ${write.agentId} queda en staging como propuesta, sin pisar.`,
    };
  }
  if (input.alreadyAppliedHashes?.[write.path] === write.contentHash) {
    return {
      merge: false,
      reason: `"${write.path}" ya se aplicó con el mismo contenido (checkpoint); no se duplica.`,
    };
  }
  // Fase 35 · carrera de creación: el archivo no existía cuando este
  // agente empezó (base null) y ahora existe con otro contenido: otro
  // agente lo creó primero y gana; esta escritura queda como propuesta
  // al dueño / ronda final, nunca sobrescribe al primero.
  if (
    write.baseHash === null &&
    input.currentHash !== null &&
    write.contentHash !== input.currentHash
  ) {
    return {
      merge: false,
      reason: `"${write.path}" no existía cuando ${write.agentId} empezó y otro agente ya lo creó; el primer escritor gana y esta versión queda como propuesta, sin sobrescribir.`,
    };
  }
  if (
    write.baseHash != null &&
    input.currentHash !== null &&
    write.baseHash !== input.currentHash &&
    write.contentHash !== input.currentHash
  ) {
    return {
      merge: false,
      reason: `"${write.path}" cambió desde que ${write.agentId} lo leyó (base ${write.baseHash.slice(0, 8)} ≠ actual ${input.currentHash.slice(0, 8)}); fusión bloqueada para no pisar trabajo ajeno.`,
    };
  }
  return { merge: true, reason: `Fusión validada de "${write.path}" desde staging de ${write.agentId}.` };
}

// ---------------------------------------------------------------------------
// Heartbeat: escritor sin progreso
// ---------------------------------------------------------------------------

export interface HeartbeatDecision {
  action: 'ok' | 'retry_once' | 'blocked';
  candidate?: { providerName: string; modelId: string };
  reason: string;
}

/**
 * Caso real 2026-12-28: un Backend escritor no escribió nada en dos
 * corridas seguidas. Regla: escritor con escritura esperada, cero
 * archivos y sin respuesta útil → un reinicio con OTRO modelo (de los
 * candidatos ya clasificados en la Fase 14.9, paga fuera); si repite,
 * bloqueado honesto. Cancelación y anti-bucle mandan fuera de aquí.
 */
export function decideHeartbeat(input: {
  canWrite: boolean;
  writeExpected: boolean;
  touchedFiles: string[];
  output: string;
  alreadyRetried: boolean;
  currentProvider?: string;
  currentModel?: string;
  fallbackCandidates?: Array<{ providerName: string; modelId: string }>;
  cancelled?: boolean;
}): HeartbeatDecision {
  if (input.cancelled) return { action: 'blocked', reason: 'corrida cancelada' };
  const output = (input.output || '').trim();
  const claimsDone = /completad|terminad|listo|hecho|implementad|cread[oa]s?\b/i.test(output);
  const noProgress =
    input.canWrite &&
    input.writeExpected &&
    input.touchedFiles.length === 0 &&
    !/solo an[aá]lisis|sin escribir archivos/i.test(output) &&
    // Análisis sustantivo sin escritura no es heartbeat: es su entrega.
    (output.length < 280 || claimsDone);
  if (!noProgress) return { action: 'ok', reason: 'hay progreso verificable o no se esperaba escritura' };
  if (input.alreadyRetried) {
    return {
      action: 'blocked',
      reason:
        'heartbeat: el agente escritor no escribió nada ni tras el reinicio con otro modelo; bloqueado honesto sin seguir gastando cuota.',
    };
  }
  const candidate = (input.fallbackCandidates || []).find(
    (c) => c.providerName !== input.currentProvider || c.modelId !== input.currentModel
  );
  if (!candidate) {
    return {
      action: 'blocked',
      reason:
        'heartbeat: el agente escritor no escribió nada y no hay otro modelo candidato para reiniciarlo; bloqueado honesto.',
    };
  }
  return {
    action: 'retry_once',
    candidate,
    reason: `heartbeat: escritor sin progreso (0 archivos); reinicio único con ${candidate.providerName}/${candidate.modelId}.`,
  };
}

// ---------------------------------------------------------------------------
// Checklist determinista de entrega
// ---------------------------------------------------------------------------

export interface DeliveryChecklistItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export function buildDeliveryChecklist(input: {
  tasks: Array<{ agentId: string; agentName: string; status: string; evidence: string[] }>;
  ownershipBlocks: number;
  planIssues: PlanReviewIssue[];
  touchedFiles: string[];
  validationOk?: boolean | null;
  /** Fase 37: barrera de calidad (reparación + re-auditoría). */
  qualityGate?: { ok: boolean; detail: string };
}): DeliveryChecklistItem[] {
  const blocked = input.tasks.filter((t) => t.status === 'bloqueada');
  const completed = input.tasks.filter((t) => t.status === 'completada');
  return [
    {
      id: 'plan_revisado',
      label: 'Plan revisado antes de ejecutar',
      ok: true,
      detail:
        input.planIssues.length === 0
          ? 'Sin solapes ni ciclos detectados.'
          : `${input.planIssues.length} ajuste(s) de plan aplicados antes de escribir.`,
    },
    {
      id: 'agentes_con_evidencia',
      label: 'Agentes completados con evidencia',
      ok: blocked.length === 0 && completed.length > 0,
      detail: `${completed.length}/${input.tasks.length} completados; ${blocked.length} bloqueado(s).`,
    },
    {
      id: 'sin_pisadas',
      label: 'Sin escrituras pisando a otro dueño',
      ok: input.ownershipBlocks === 0,
      detail:
        input.ownershipBlocks === 0
          ? 'Ninguna escritura bloqueada por propiedad.'
          : `${input.ownershipBlocks} escritura(s) bloqueada(s) por propiedad.`,
    },
    {
      id: 'archivos_en_disco',
      label: 'Archivos entregados en disco',
      ok: input.touchedFiles.length > 0 || completed.length > 0,
      detail: `${input.touchedFiles.length} archivo(s) tocado(s) verificados.`,
    },
    ...(input.qualityGate
      ? [
          {
            id: 'barrera_calidad',
            label: 'Barrera de calidad Fase 37',
            ok: input.qualityGate.ok,
            detail: input.qualityGate.detail,
          },
        ]
      : []),
    {
      id: 'validacion',
      label: 'Validación del proyecto',
      ok: input.validationOk !== false,
      detail:
        input.validationOk === true
          ? 'Validación en verde.'
          : input.validationOk === false
            ? 'Validación con fallos; entrega no certificada.'
            : 'Validación no ejecutada o no concluyente.',
    },
  ];
}

// ---------------------------------------------------------------------------
// Checkpoint reanudable sin duplicar escrituras
// ---------------------------------------------------------------------------

export interface RunCheckpointState {
  runId: string;
  savedAt: string;
  completedAgentIds: string[];
  appliedFileHashes: Record<string, string>;
  topology?: CoordinationTopology;
}

export function buildCheckpointState(input: {
  runId: string;
  completedAgentIds: string[];
  appliedFileHashes: Record<string, string>;
  topology?: CoordinationTopology;
}): RunCheckpointState {
  return {
    runId: input.runId,
    savedAt: new Date().toISOString(),
    completedAgentIds: Array.from(new Set(input.completedAgentIds)),
    appliedFileHashes: { ...input.appliedFileHashes },
    topology: input.topology,
  };
}

/** Al reanudar: qué escrituras propuestas ya están aplicadas tal cual. */
export function filterAlreadyAppliedWrites(
  writes: StagedWrite[],
  checkpoint: RunCheckpointState | null | undefined
): { pending: StagedWrite[]; skipped: StagedWrite[] } {
  if (!checkpoint) return { pending: writes, skipped: [] };
  const pending: StagedWrite[] = [];
  const skipped: StagedWrite[] = [];
  for (const w of writes) {
    if (checkpoint.appliedFileHashes[w.path] === w.contentHash) skipped.push(w);
    else pending.push(w);
  }
  return { pending, skipped };
}

export function hashContent(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

// ---------------------------------------------------------------------------
// Perfiles: validación de proveedor/modelo y pausa
// ---------------------------------------------------------------------------

export function validateAgentProfileProvider(input: {
  providerName?: string;
  modelId?: string;
  knownProviders: Array<{ name: string; model?: string }>;
  knownModels?: Array<{ providerName: string; modelId: string }>;
}): { ok: boolean; error?: string } {
  const providerName = (input.providerName || '').trim();
  const modelId = (input.modelId || '').trim();
  if (!providerName) {
    return modelId
      ? { ok: false, error: 'Hay un modelo sin proveedor: elige el proveedor del modelo o deja ambos en automático.' }
      : { ok: true };
  }
  const provider = input.knownProviders.find(
    (p) => p.name.toLowerCase() === providerName.toLowerCase()
  );
  if (!provider) {
    return {
      ok: false,
      error: `El proveedor "${providerName}" no existe en Proveedores. Elige uno existente o déjalo en automático; no se guardó el perfil.`,
    };
  }
  if (modelId) {
    const catalogForProvider = (input.knownModels || []).filter(
      (m) => m.providerName.toLowerCase() === providerName.toLowerCase()
    );
    const known =
      provider.model === modelId ||
      catalogForProvider.some((m) => m.modelId === modelId);
    if (!known && catalogForProvider.length > 0) {
      return {
        ok: false,
        error: `El modelo "${modelId}" no existe para ${providerName} en el catálogo conocido. Elige un modelo existente o déjalo en automático; no se guardó el perfil.`,
      };
    }
  }
  return { ok: true };
}

/** Pausa manda: solo agentes habilitados entran a cualquier equipo. */
export function usableAgents<T extends { id: string; enabled: boolean }>(agents: T[]): T[] {
  return agents.filter((a) => a.enabled !== false);
}

// ---------------------------------------------------------------------------
// Playbook de reparación (método usado en vivo el 2026-12-29, pedido de
// Josué): cómo repara un agente escritor sin inventar ni pisar.
// ---------------------------------------------------------------------------

export const REPAIR_PLAYBOOK = [
  'MÉTODO DE REPARACIÓN (obligatorio al corregir errores):',
  '1. Parte del error exacto: lee el mensaje/stack tal cual y localiza el único archivo y símbolo implicados antes de escribir nada.',
  '2. Revisa el contrato real en disco (props, tipos, exports, rutas y campos que ya existen) antes de inventar nombres: si el código usa `stock`, no escribas `copiesTotal`; si el campo es `createdAt`, no inventes `loanedAt`.',
  '3. Arreglo mínimo en el archivo dueño: edits puntuales, sin reescribir archivos enteros ni tocar fuera de tu alcance/propiedad.',
  '4. Verifica tras el arreglo (build/validación/endpoints según el caso) y reporta evidencia comprobable, no afirmaciones: qué cambió, en qué archivo y qué respondió la verificación.',
  '5. Si un dato puede faltar, protege el acceso con valor por defecto (`?? []`, `?? 0`, `?.`) en vez de asumir que siempre existe.',
].join('\n');
