// Fase 17 · Coordinación física + Agentes IA (módulo 5 de 17).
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
 * - Solape de propiedad exacta entre dos agentes: el primero (o el dueño
 *   de fundación) conserva, el resto pasa a propuesta-al-dueño.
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

  // Solapes de propiedad exacta.
  const ownerByPath = new Map<string, string>();
  for (const [file, ownerId] of Object.entries(input.sharedFileOwners || {})) {
    ownerByPath.set(file, ownerId);
  }
  for (const task of tasks) {
    const kept: string[] = [];
    for (const p of task.ownedPaths) {
      if (!isExactPath(p)) {
        kept.push(p);
        continue;
      }
      const existing = ownerByPath.get(p);
      if (existing && existing !== task.agentId) {
        issues.push({
          kind: 'solape_propiedad',
          detail: `"${p}" tenía dos dueños (${existing} y ${task.agentId}); conserva ${existing} y ${task.agentName} propone al dueño.`,
          agentIds: [existing, task.agentId],
          path: p,
        });
        if (!task.proposalOnlyPaths.includes(p)) task.proposalOnlyPaths.push(p);
        continue;
      }
      ownerByPath.set(p, task.agentId);
      kept.push(p);
    }
    task.ownedPaths = kept;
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
  baseHash: string | null;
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
  if (
    write.baseHash !== null &&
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
