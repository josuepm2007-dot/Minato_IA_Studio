// Fase 14 · Chat Global: plan compartido vivo, propiedad real de archivos,
// evidencia para «completado», síntesis honesta y piso de calidad.
// Módulo puro (sin red ni disco) para poder probarlo con fixtures; el flujo
// real de la corrida lo conecta en globalOrchestratorRunStream y la escritura
// lo hace cumplir en globalOrchestratorWorkspaceActions.
import crypto from 'node:crypto';
import type {
  AutonomousTeamMemberPlan,
  SharedPlanContract,
  SharedPlanTask,
  SharedRunPlan,
} from '../types.ts';
import { matchesDomainPathPattern } from './autonomousDirector.ts';
import { isMetadataOnlyPath } from '../../shared/runModes.ts';
import {
  matchesOwnershipPattern,
  ownershipPatternSpecificity,
  reviewAndOrderPlan,
} from './coordinationPhysical.ts';

export const SHARED_FILE_OWNER_CANDIDATES = [
  'package.json',
  'tsconfig.json',
  'index.html',
  'src/types/index.ts',
] as const;

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

/**
 * Construye el plan compartido ANTES de que ningún agente escriba: una tarea
 * por agente con sus archivos en propiedad, qué produce y qué espera de sus
 * dependencias, y un dueño único para los archivos compartidos.
 */
export function buildSharedRunPlan(input: {
  runId: string;
  objective: string;
  members: AutonomousTeamMemberPlan[];
  /** Nombre legible por agentId; si falta se usa el del member plan. */
  agentNames?: Record<string, string>;
}): SharedRunPlan {
  const nameOf = (m: AutonomousTeamMemberPlan) =>
    input.agentNames?.[m.agentId] || m.agentName || m.agentId;
  const byId = new Map(input.members.map((m) => [m.agentId, m]));

  // Dueño único de archivos compartidos: quien ya los tenga en propiedad;
  // si nadie, el primer escritor (con patrones o rutas autorizadas).
  const sharedFileOwners: Record<string, string> = {};
  const writers = input.members.filter(
    (m) => (m.ownedPathPatterns?.length || 0) > 0 || (m.authorizedPaths?.length || 0) > 0
  );
  for (const shared of SHARED_FILE_OWNER_CANDIDATES) {
    const explicit = input.members.find((m) =>
      (m.ownedPathPatterns || []).some((pat) => matchesDomainPathPattern(shared, pat))
    );
    // Fase 17: la fundación es de quien ya la tiene autorizada; si nadie,
    // un solo dueño de fundación para todos los compartidos (ola 0).
    const authorized = input.members.find((m) => (m.authorizedPaths || []).includes(shared));
    const foundationOwner =
      input.members.find((m) =>
        (m.authorizedPaths || []).some((p) => (SHARED_FILE_OWNER_CANDIDATES as readonly string[]).includes(p))
      ) || writers[0];
    const owner = explicit || authorized || foundationOwner;
    if (owner) sharedFileOwners[shared] = owner.agentId;
  }

  const tasks: SharedPlanTask[] = input.members.map((m) => {
    const owned = Array.from(
      new Set([...(m.ownedPathPatterns || []), ...(m.authorizedPaths || [])])
    );
    const sharedOwned = Object.entries(sharedFileOwners)
      .filter(([, ownerId]) => ownerId === m.agentId)
      .map(([file]) => file)
      .filter((file) => !owned.includes(file));
    const dependsOn = (m.dependsOnAgentIds || []).filter((id) => byId.has(id));
    return {
      agentId: m.agentId,
      agentName: nameOf(m),
      specializedRole: m.specializedRole,
      waveIndex: m.waveIndex,
      responsibility: m.responsibility,
      ownedPaths: [...owned, ...sharedOwned],
      // Archivos compartidos de otro dueño: vía de propuesta al dueño
      // (merge coordinado), nunca escritura directa.
      proposalOnlyPaths: Array.from(
        new Set([
          ...(m.proposalOnlyPaths || []),
          ...Object.entries(sharedFileOwners)
            .filter(([, ownerId]) => ownerId !== m.agentId)
            .map(([file]) => file),
        ])
      ),
      dependsOnAgentIds: dependsOn,
      produces:
        owned.length > 0 || sharedOwned.length > 0
          ? `Archivos en su propiedad: ${[...owned, ...sharedOwned].join(', ')}`
          : 'Análisis/propuesta sin escritura directa (solo lectura en esta corrida).',
      expects:
        dependsOn.length > 0
          ? dependsOn
              .map((id) => {
                const dep = byId.get(id)!;
                const depOwned = [...(dep.ownedPathPatterns || []), ...(dep.authorizedPaths || [])];
                return `${nameOf(dep)} entrega ${depOwned.length ? depOwned.join(', ') : 'su análisis'} antes de que esta tarea escriba contra ello`;
              })
              .join('; ')
          : 'Sin dependencias previas: puede empezar en su ola.',
      status: 'pendiente',
      evidence: [],
    };
  });

  // Fase 17: revisión del plan antes de ejecutar (solapes, ciclos) y
  // fundación primero (dueños de archivos compartidos en ola 0).
  const reviewed = reviewAndOrderPlan({ tasks, sharedFileOwners });
  const orderedTasks = reviewed.tasks;

  const contracts: SharedPlanContract[] = [];
  for (const task of orderedTasks) {
    for (const depId of task.dependsOnAgentIds) {
      const dep = orderedTasks.find((t) => t.agentId === depId);
      if (!dep) continue;
      contracts.push({
        fromAgentId: dep.agentId,
        toAgentId: task.agentId,
        summary: `${dep.agentName} → ${task.agentName}: ${dep.produces} ${task.agentName} no debe redefinir esos archivos ni inventar exports/métodos que no estén en ellos.`,
      });
    }
  }
  for (const [file, ownerId] of Object.entries(sharedFileOwners)) {
    const owner = orderedTasks.find((t) => t.agentId === ownerId);
    if (!owner || orderedTasks.length < 2) continue;
    contracts.push({
      fromAgentId: ownerId,
      toAgentId: '*',
      summary: `${file} tiene un solo dueño en esta corrida: ${owner.agentName}. Quien necesite cambiarlo propone el cambio al dueño; no lo escribe directamente.`,
    });
  }

  return {
    runId: input.runId,
    objective: input.objective,
    createdAt: new Date().toISOString(),
    tasks: orderedTasks,
    contracts,
    sharedFileOwners,
    ownershipBlocks: [],
    topology: reviewed.topology,
    foundationAgentIds: reviewed.foundationAgentIds,
    planReviewIssues: reviewed.issues,
  };
}

/** Texto completo del plan para el contexto de CADA agente (sin truncar). */
export function formatSharedRunPlanForAgent(plan: SharedRunPlan, selfAgentId: string): string {
  const lines: string[] = [
    'PLAN COMPARTIDO DE LA CORRIDA (completo, igual para todo el equipo; se creó antes de escribir):',
    `Objetivo: ${plan.objective}`,
    ...(plan.topology ? [`Topología (Fase 17): ${plan.topology}${plan.foundationAgentIds?.length ? ` · fundación primero: ${plan.foundationAgentIds.join(', ')}` : ''}`] : []),
    ...((plan.planReviewIssues || []).map((i) => `Revisión de plan: ${i.detail}`)),
    '',
    'TAREAS, DUEÑOS Y ESTADO:',
  ];
  for (const t of plan.tasks) {
    const self = t.agentId === selfAgentId ? ' ← TÚ' : '';
    lines.push(
      `- [${t.status}] ${t.agentName} (${t.specializedRole || 'agente'}, ola ${t.waveIndex + 1})${self}: ${t.responsibility}`
    );
    lines.push(`  · Propiedad exclusiva: ${t.ownedPaths.length ? t.ownedPaths.join(', ') : '(sin escritura)'}`);
    if (t.proposalOnlyPaths.length) {
      lines.push(`  · Solo propuesta (no escribir): ${t.proposalOnlyPaths.join(', ')}`);
    }
    lines.push(`  · Produce: ${t.produces}`);
    lines.push(`  · Espera: ${t.expects}`);
    if (t.evidence.length) lines.push(`  · Evidencia: ${t.evidence.join(' | ')}`);
  }
  if (plan.contracts.length) {
    lines.push('', 'CONTRATOS ENTRE AGENTES:');
    for (const c of plan.contracts) lines.push(`- ${c.summary}`);
  }
  // Fase 18.1 · pase al dueño: las propuestas bloqueadas sobre TUS
  // archivos llegan a ti con su contenido; aplícalas o corrígelas.
  const proposalsForMe = (plan.ownershipBlocks || []).filter(
    (b) => b.ownerAgentId === selfAgentId && (b.proposedContent || b.proposedEdits?.length)
  );
  if (proposalsForMe.length > 0) {
    lines.push('', 'PROPUESTAS PARA TI (Fase 18.1, de agentes bloqueados por propiedad sobre tus archivos):');
    for (const b of proposalsForMe.slice(-6)) {
      lines.push(`- ${b.path} (propuesto por ${b.agentName}):`);
      if (b.proposedContent) {
        lines.push('```', b.proposedContent.slice(0, 12_000), '```');
      } else if (b.proposedEdits?.length) {
        for (const e of b.proposedEdits.slice(0, 10)) {
          lines.push(`  · buscar ${JSON.stringify(e.search.slice(0, 300))} → reemplazar ${JSON.stringify(e.replace.slice(0, 300))}`);
        }
      }
    }
    lines.push('Verifica cada propuesta contra el contrato real en disco antes de aplicarla; eres el dueño y decides.');
  }
  lines.push(
    '',
    'REGLA DE PROPIEDAD: escribe SOLO en tus rutas en propiedad. Escribir en el archivo de otro agente se bloquea y queda registrado; si necesitas un cambio ajeno, propónselo a su dueño en tu respuesta.',
    'MODO CREAR (Fase 14.5): si el proyecto está vacío, el esqueleto ya existe o se crea primero; project.json y README son metadatos fuera de tu alcance y no cuentan como avance: escribe archivos de código reales de tu capa.',
    'ALCANCE MÍNIMO (Fase 14.3): toca solo los archivos que la tarea necesita; si la tarea limita la capa («solo frontend»/«solo backend»), escribir en la otra capa se bloquea. Edit antes que reescritura: en archivos existentes entrega edits puntuales (search/replace); la reescritura completa solo procede si el cambio es mayoritario o la justificas con «reescritura completa justificada: <motivo>». No uses símbolos, imports ni componentes que no existan en el proyecto o que no crees tú en esta corrida. Nunca entregues contenido placeholder («...»).'
  );
  return lines.join('\n');
}

export function updateSharedPlanTask(
  plan: SharedRunPlan,
  agentId: string,
  patch: Partial<Pick<SharedPlanTask, 'status'>> & { evidence?: string }
): SharedRunPlan {
  const task = plan.tasks.find((t) => t.agentId === agentId);
  if (!task) return plan;
  if (patch.status) task.status = patch.status;
  if (patch.evidence && !task.evidence.includes(patch.evidence)) {
    task.evidence.push(patch.evidence);
  }
  return plan;
}

export interface OwnershipDecision {
  allowed: boolean;
  ownerAgentId?: string;
  ownerName?: string;
  reason?: string;
  /** Permitido solo como propuesta al dueño (merge coordinado). */
  viaProposal?: boolean;
}

/**
 * ¿Puede `agentId` escribir `relPath` según el plan? Fase 35: un archivo,
 * un dueño de verdad. No basta que tu patrón coincida: si otro agente es
 * dueño con un patrón más específico (o igual pero primero en el plan, o
 * dueño único de archivo compartido), él manda y tú propones. Sin plan o
 * sin dueño conocido no se inventa un bloqueo (las demás guardas y la
 * reserva de creación siguen aplicando).
 */
export function checkFileOwnership(
  plan: SharedRunPlan | undefined,
  agentId: string,
  relPath: string
): OwnershipDecision {
  if (!plan || plan.tasks.length < 2) return { allowed: true };
  const rel = normPath(relPath);
  const selfTask = plan.tasks.find((t) => t.agentId === agentId);
  const selfProposalPatterns = (selfTask?.proposalOnlyPaths || []).filter((pat) =>
    matchesOwnershipPattern(rel, pat)
  );
  const selfProposalOnly = selfProposalPatterns.length > 0;
  const selfProposalExact = selfProposalPatterns.includes(rel);
  const selfProposalSpecificity = selfProposalPatterns.reduce(
    (max, pat) => Math.max(max, ownershipPatternSpecificity(pat)),
    Number.NEGATIVE_INFINITY
  );

  // Dueño ganador: mayor especificidad entre los patrones que calzan;
  // empate = primero en el plan. El dueño único compartido manda siempre.
  let winner: { agentId: string; agentName: string; specificity: number } | undefined;
  plan.tasks.forEach((task) => {
    for (const pat of task.ownedPaths) {
      if (!matchesOwnershipPattern(rel, pat)) continue;
      const specificity = ownershipPatternSpecificity(pat);
      if (!winner || specificity > winner.specificity) {
        winner = { agentId: task.agentId, agentName: task.agentName, specificity };
      }
    }
  });
  const sharedOwner = plan.sharedFileOwners[rel];
  if (sharedOwner) {
    const ownerTask = plan.tasks.find((t) => t.agentId === sharedOwner);
    winner = {
      agentId: sharedOwner,
      agentName: ownerTask?.agentName || sharedOwner,
      specificity: Number.POSITIVE_INFINITY,
    };
  }

  // Eres el dueño ganador: un solo-propuesta AMPLIO (p. ej. Database
  // propone en backend/** pero es dueño de backend/db/**, o la ronda
  // final hereda un archivo bajo tu src/** solo-propuesta) no te bloquea.
  // Solo manda la propuesta exacta (reserva perdida) o un recorte más
  // específico que tu reclamo ganador.
  if (
    winner &&
    winner.agentId === agentId &&
    !selfProposalExact &&
    selfProposalSpecificity <= winner.specificity
  ) {
    return { allowed: true, ownerAgentId: agentId };
  }
  if (winner && winner.agentId !== agentId) {
    if (selfProposalOnly) {
      // Vía de propuesta al dueño: entra registrada para que el dueño o
      // la ronda final la integre; NO se escribe directo (Fase 35).
      return {
        allowed: true,
        viaProposal: true,
        ownerAgentId: winner.agentId,
        ownerName: winner.agentName,
        reason: `"${rel}" es de ${winner.agentName}; queda como propuesta al dueño y espera su integración, sin escritura directa.`,
      };
    }
    return {
      allowed: false,
      ownerAgentId: winner.agentId,
      ownerName: winner.agentName,
      reason: `"${rel}" pertenece a ${winner.agentName} en el plan compartido de esta corrida (dueño más específico). Escritura bloqueada para evitar pisadas; propón el cambio a su dueño.`,
    };
  }
  // Sin dueño ganador ajeno: si el plan te marca solo-propuesta (p. ej.
  // perdiste una reserva de creación), la propuesta espera igual.
  if (selfProposalOnly) {
    return {
      allowed: true,
      viaProposal: true,
      reason: `"${rel}" es solo-propuesta para ti en esta corrida; queda registrada para el dueño o la ronda final, sin escritura directa.`,
    };
  }
  return { allowed: true };
}

export function recordOwnershipBlock(
  plan: SharedRunPlan,
  input: {
    agentId: string;
    agentName: string;
    path: string;
    ownerName?: string;
    ownerAgentId?: string;
    reason: string;
    /** Fase 18.1: la propuesta del bloqueado se conserva para el dueño. */
    proposedContent?: string;
    proposedEdits?: Array<{ search: string; replace: string }>;
    action?: string;
    /** Fase 35: propuesta que espera al dueño/ronda final, no pisada. */
    proposalOnly?: boolean;
  }
): void {
  plan.ownershipSeq = (plan.ownershipSeq || 0) + 1;
  plan.ownershipBlocks.push({
    seq: plan.ownershipSeq,
    agentId: input.agentId,
    agentName: input.agentName,
    path: normPath(input.path),
    ownerName: input.ownerName,
    ownerAgentId: input.ownerAgentId,
    reason: input.reason,
    at: new Date().toISOString(),
    // Acotado: la propuesta sirve para retomar, no para inflar la corrida.
    proposedContent: input.proposedContent
      ? input.proposedContent.slice(0, 24_000)
      : undefined,
    proposedEdits: input.proposedEdits?.slice(0, 20),
    action: input.action,
    proposalOnly: input.proposalOnly,
  });
  updateSharedPlanTask(plan, input.agentId, {
    evidence: input.proposalOnly
      ? `Propuesta registrada para el dueño: ${normPath(input.path)} (dueño: ${input.ownerName || 'ronda final'}); espera integración, sin escritura directa`
      : `Intento de escritura bloqueado por propiedad: ${normPath(input.path)} (dueño: ${input.ownerName || 'otro agente'})`,
  });
}

export interface CompletionEvidenceInput {
  /** El agente podía escribir en esta corrida. */
  canWrite: boolean;
  /** Su tarea esperaba escritura (tiene rutas en propiedad/autorizadas). */
  writeExpected: boolean;
  touchedFiles: string[];
  /** Hashes verificados de archivos escritos, si se conocen. */
  writtenHashes?: Record<string, string>;
  blockedWrites: string[];
  validation?: { ran: boolean; ok: boolean | null; summary?: string };
  /** Declaró explícitamente que es solo análisis. */
  analysisOnlyDeclared: boolean;
  /** Fase 14.5: corrida greenfield en modo crear. */
  greenfieldCreate?: boolean;
  output: string;
}

export interface CompletionEvidenceVerdict {
  /** true solo si hay evidencia verificable de finalización. */
  evidenced: boolean;
  status: 'completed' | 'blocked';
  evidence: string[];
  reason?: string;
}

/**
 * «Completado» exige evidencia: archivos escritos (con hash si se conoce),
 * validación ejecutada, o declaración explícita de solo-análisis. Un escritor
 * con escrituras bloqueadas y nada escrito no se marca completado.
 */
export function evaluateCompletionEvidence(
  input: CompletionEvidenceInput
): CompletionEvidenceVerdict {
  const evidence: string[] = [];
  for (const f of input.touchedFiles) {
    const hash = input.writtenHashes?.[f];
    evidence.push(hash ? `Archivo escrito y verificado: ${f} (sha256 ${hash.slice(0, 12)}…)` : `Archivo escrito: ${f}`);
  }
  if (input.validation?.ran) {
    evidence.push(
      `Validación ejecutada: ${input.validation.ok === null ? 'sin veredicto' : input.validation.ok ? 'OK' : 'CON ERRORES'}${input.validation.summary ? ` — ${input.validation.summary}` : ''}`
    );
  }
  if (input.blockedWrites.length > 0) {
    evidence.push(`Escrituras bloqueadas: ${input.blockedWrites.join(', ')}`);
  }

  if (!input.canWrite || !input.writeExpected) {
    if (input.analysisOnlyDeclared || input.output.trim().length > 0) {
      evidence.push('Entrega de solo análisis/propuesta (sin escritura asignada).');
      return { evidenced: true, status: 'completed', evidence };
    }
    return {
      evidenced: false,
      status: 'blocked',
      evidence,
      reason: 'Sin salida ni declaración de solo-análisis: no hay evidencia de finalización.',
    };
  }

  // Fase 14.5: en greenfield, tocar solo metadatos no es avance.
  if (
    input.greenfieldCreate &&
    input.touchedFiles.length > 0 &&
    input.touchedFiles.every((f) => isMetadataOnlyPath(f))
  ) {
    return {
      evidenced: false,
      status: 'blocked',
      evidence,
      reason: `Solo tocó metadatos (${input.touchedFiles.join(', ')}) en un proyecto vacío: eso no cuenta como avance ni como completado.`,
    };
  }

  if (input.touchedFiles.length > 0) {
    if (input.validation?.ran && input.validation.ok === false) {
      return {
        evidenced: false,
        status: 'blocked',
        evidence,
        reason: 'Escribió archivos pero la validación ejecutada falló: no se marca completado.',
      };
    }
    return { evidenced: true, status: 'completed', evidence };
  }

  if (input.analysisOnlyDeclared && input.blockedWrites.length === 0) {
    evidence.push('Declaró explícitamente solo-análisis pese a poder escribir.');
    return { evidenced: true, status: 'completed', evidence };
  }

  return {
    evidenced: false,
    status: 'blocked',
    evidence,
    reason:
      input.blockedWrites.length > 0
        ? `No escribió ningún archivo y tuvo escrituras bloqueadas (${input.blockedWrites.join(', ')}): no se marca completado.`
        : 'Era un agente escritor con archivos asignados y no escribió ninguno ni declaró solo-análisis: no se marca completado.',
  };
}

export interface SynthesisHonestyInput {
  blockedWrites: string[];
  validation?: { ran: boolean; ok: boolean | null; pending?: boolean };
  certified: boolean;
  verifiedFacts: string[];
  agentClaims: string[];
}

/**
 * Encabezado honesto de síntesis: si la entrega está bloqueada o la validación
 * falló/está pendiente, eso va ARRIBA y nada se presenta como certificado.
 * Distingue hechos verificados de afirmaciones de agentes.
 */
export function buildHonestSynthesisHeader(input: SynthesisHonestyInput): string {
  const blocked =
    input.blockedWrites.length > 0 ||
    (input.validation?.ran && input.validation.ok === false) ||
    Boolean(input.validation?.pending);
  const lines: string[] = [];
  if (blocked) {
    lines.push('⛔ ENTREGA BLOQUEADA — no está certificada.');
    if (input.blockedWrites.length) {
      lines.push(`Escrituras bloqueadas: ${input.blockedWrites.join(', ')}.`);
    }
    if (input.validation?.ran && input.validation.ok === false) {
      lines.push('La validación ejecutada falló; el resultado no se da por bueno.');
    }
    if (input.validation?.pending) {
      lines.push('La validación sigue pendiente; el resultado no se da por bueno todavía.');
    }
  } else if (input.certified) {
    lines.push('✅ Entrega verificada (sin escrituras bloqueadas y validación en verde).');
  } else {
    lines.push('ℹ️ Entrega sin certificación completa: revisa los hechos verificados y las afirmaciones por separado.');
  }
  if (input.verifiedFacts.length) {
    lines.push('', 'Hechos verificados:', ...input.verifiedFacts.map((f) => `- ${f}`));
  }
  if (input.agentClaims.length) {
    lines.push(
      '',
      'Afirmaciones de agentes (no verificadas por sí solas):',
      ...input.agentClaims.map((c) => `- ${c}`)
    );
  }
  return lines.join('\n');
}

/** ¿Se puede certificar? Nunca con escrituras bloqueadas ni validación mala/pendiente. */
export function canCertifyDelivery(input: {
  blockedWrites: string[];
  validation?: { ran: boolean; ok: boolean | null; pending?: boolean };
}): boolean {
  if (input.blockedWrites.length > 0) return false;
  if (input.validation?.pending) return false;
  if (input.validation?.ran && input.validation.ok !== true) return false;
  return true;
}

export interface QualityFloorCandidate {
  providerName: string;
  modelId: string;
  score: number;
  capabilities: string[];
  reasons: string[];
}

/**
 * Piso de calidad para tareas de código (Fase 14): la diversidad de
 * proveedores ya viene aplicada como penalización en el score; si aun así el
 * ganador es un modelo sin capacidad `code` (o muy por debajo del mejor
 * candidato con `code` de un proveedor ya usado), se prefiere repetir el
 * proveedor bueno. Criterio documentado, con las señales existentes:
 * capacidad `code` declarada y score del router (capacidades + historial).
 * Devuelve el candidato elegido y el motivo si hubo corrección.
 */
export function applyCodeQualityFloor<T extends QualityFloorCandidate>(input: {
  scored: T[];
  requiredCapabilities: string[];
  usedProviders: Set<string> | Map<string, number>;
}): { chosen: T | undefined; floorApplied: boolean; reason?: string } {
  const { scored, requiredCapabilities } = input;
  const best = scored[0];
  if (!best) return { chosen: undefined, floorApplied: false };
  if (!requiredCapabilities.includes('code')) {
    return { chosen: best, floorApplied: false };
  }
  const used = (p: string) =>
    input.usedProviders instanceof Map
      ? (input.usedProviders.get(p) || 0) > 0
      : input.usedProviders.has(p);
  const bestCodeCapable = scored.find((c) => c.capabilities.includes('code'));
  if (!bestCodeCapable || bestCodeCapable === best) {
    return { chosen: best, floorApplied: false };
  }
  const bestLacksCode = !best.capabilities.includes('code');
  // Brecha grande frente al mejor con capacidad code: la diversidad (máx.
  // ~44 puntos de penalización) no debe tapar una diferencia de calidad así.
  const bigGap = bestCodeCapable.score - best.score > 10 && used(bestCodeCapable.providerName);
  if (bestLacksCode || bigGap) {
    const reason = bestLacksCode
      ? `piso de calidad Fase 14: ${best.providerName}/${best.modelId} no declara capacidad code; se prefiere ${bestCodeCapable.providerName}/${bestCodeCapable.modelId} aunque repita proveedor`
      : `piso de calidad Fase 14: la diversidad empujaba un modelo muy por debajo del mejor con capacidad code; se repite proveedor bueno (${bestCodeCapable.providerName}/${bestCodeCapable.modelId})`;
    return { chosen: bestCodeCapable, floorApplied: true, reason };
  }
  return { chosen: best, floorApplied: false };
}

export function sha256OfContent(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
}
