// Fase 18.1 · Corrección de propiedad: que un bloqueo por propiedad no
// deje la entrega huérfana. Módulo puro: recoge el trabajo pendiente
// (con el contenido propuesto, que antes se perdía), decide reemplazo
// si el dueño cayó y arma la ronda final de reparación y la instrucción
// del botón «Terminar lo pendiente».
import type { SharedPlanOwnershipBlock, SharedRunPlan } from '../types.ts';

export interface PendingOwnershipWork {
  path: string;
  ownerAgentId?: string;
  ownerName?: string;
  proposedByAgentId: string;
  proposedByName: string;
  /** Contenido completo propuesto por el agente bloqueado, si lo hubo. */
  proposedContent?: string;
  proposedEdits?: Array<{ search: string; replace: string }>;
  action?: string;
  reason: string;
}

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

/**
 * Trabajo pendiente real: bloqueos/propuestas por propiedad cuyo archivo
 * NO terminó escrito DESPUÉS de registrarse. Fase 35: una propuesta que
 * espera al dueño sobre un archivo ya tocado antes de proponerse sigue
 * pendiente (nadie la integró todavía); si el dueño o la ronda final lo
 * escribió después, deja de ser pendiente. Sin marcas de tiempo (datos
 * viejos), tocar el archivo cuenta como resuelto, como antes.
 * Por archivo manda la última propuesta con contenido.
 */
export function collectPendingOwnershipWork(input: {
  plan?: SharedRunPlan | null;
  blocks?: SharedPlanOwnershipBlock[];
  touchedFiles?: string[];
}): PendingOwnershipWork[] {
  const touched = new Set((input.touchedFiles || []).map(norm));
  const touchedAt = input.plan?.touchedFileAt || {};
  const touchedSeq = input.plan?.touchedFileSeq || {};
  const blocks = input.blocks || input.plan?.ownershipBlocks || [];
  const byPath = new Map<string, PendingOwnershipWork>();
  for (const b of blocks) {
    const path = norm(b.path);
    if (!path || b.integrated) continue;
    if (touched.has(path)) {
      // Escrito después de la propuesta = integrada; escrito solo antes
      // = la propuesta sigue esperando dueño/ronda final. El seq manda
      // sobre la hora (dos eventos pueden caer en el mismo milisegundo).
      const writtenSeq = touchedSeq[path];
      if (b.seq !== undefined) {
        // Con seq en la propuesta, solo una escritura con seq mayor la
        // resuelve; un archivo tocado sin marca (scaffold) no prueba
        // que la propuesta se haya integrado.
        if (writtenSeq !== undefined && writtenSeq > b.seq) continue;
      } else {
        const writtenAt = touchedAt[path];
        if (!writtenAt || !b.at || writtenAt >= b.at) continue;
      }
    }
    const prev = byPath.get(path);
    byPath.set(path, {
      path,
      ownerAgentId: b.ownerAgentId || prev?.ownerAgentId,
      ownerName: b.ownerName || prev?.ownerName,
      proposedByAgentId: b.agentId,
      proposedByName: b.agentName,
      proposedContent: b.proposedContent || prev?.proposedContent,
      proposedEdits: b.proposedEdits?.length ? b.proposedEdits : prev?.proposedEdits,
      action: b.action || prev?.action,
      reason: b.reason,
    });
  }
  return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
}

/** Estados en los que el dueño ya no puede retomar su archivo. */
export const OWNER_DOWN_STATUSES = new Set(['error', 'blocked', 'disconnected', 'cancelled']);

export interface OwnerReplacementDecision {
  needed: boolean;
  /** Archivos que el reemplazo hereda en propiedad. */
  inheritedPaths: string[];
  reason: string;
}

/**
 * Dueño caído = reemplazo: si el dueño de archivos pendientes terminó en
 * error/bloqueado/desconectado (o ni siquiera está en el equipo), otro
 * agente hereda su propiedad y su lista. Si el dueño sigue vivo o ya
 * completó, no se le quita nada: recibe la propuesta (pase al dueño).
 */
export function decideOwnerReplacement(input: {
  pending: PendingOwnershipWork[];
  /** Estado final conocido por agentId; ausente = no está en el equipo. */
  statusByAgentId: Record<string, string | undefined>;
  /** Agentes del equipo (para saber si el dueño existe en la corrida). */
  teamAgentIds: string[];
}): OwnerReplacementDecision {
  const team = new Set(input.teamAgentIds);
  const inherited = input.pending.filter((w) => {
    if (!w.ownerAgentId) return true;
    if (!team.has(w.ownerAgentId)) return true;
    const status = input.statusByAgentId[w.ownerAgentId];
    return status !== undefined && OWNER_DOWN_STATUSES.has(status);
  });
  if (inherited.length === 0) {
    return {
      needed: false,
      inheritedPaths: [],
      reason: 'Los dueños de los archivos pendientes siguen en pie: reciben la propuesta, no se les reemplaza.',
    };
  }
  return {
    needed: true,
    inheritedPaths: inherited.map((w) => w.path),
    reason: `Dueño caído o ausente para ${inherited.map((w) => w.path).join(', ')}: un reemplazo hereda la propiedad y la lista de pendientes.`,
  };
}

const MAX_PROPOSAL_CHARS = 12_000;

function proposalText(w: PendingOwnershipWork): string {
  if (w.proposedContent) {
    const body =
      w.proposedContent.length > MAX_PROPOSAL_CHARS
        ? `${w.proposedContent.slice(0, MAX_PROPOSAL_CHARS)}\n/* … propuesta truncada por tamaño … */`
        : w.proposedContent;
    return `Contenido propuesto por ${w.proposedByName} (revísalo contra el contrato real en disco antes de aplicarlo):\n\`\`\`\n${body}\n\`\`\``;
  }
  if (w.proposedEdits?.length) {
    return `Edits propuestos por ${w.proposedByName}:\n${w.proposedEdits
      .map((e) => `- buscar: ${JSON.stringify(e.search.slice(0, 400))}\n  reemplazar: ${JSON.stringify(e.replace.slice(0, 400))}`)
      .join('\n')}`;
  }
  return `Sin contenido propuesto aprovechable: créalo o corrígelo desde la tarea original y el contrato real en disco.`;
}

/**
 * Ronda final de reparación (una sola, acotada anti-bucle): un único
 * agente dueño de TODOS los archivos pendientes, con las propuestas que
 * los agentes bloqueados ya habían escrito. Nada de repetir la tarea.
 */
export function buildFinalRepairInstruction(input: {
  objective: string;
  pending: PendingOwnershipWork[];
}): string {
  const lines = [
    'RONDA FINAL DE REPARACIÓN (Fase 18.1): eres el único dueño de los archivos pendientes de esta corrida. Los agentes anteriores quedaron bloqueados por propiedad o su dueño cayó por proveedor; sin esta ronda la entrega quedaría huérfana.',
    `Objetivo original: ${input.objective}`,
    '',
    'Archivos pendientes EXACTOS (escribe solo estos; no repitas el resto de la tarea):',
    ...input.pending.map(
      (w) => `- ${w.path}${w.ownerName ? ` (dueño original: ${w.ownerName})` : ''} — ${w.reason}`
    ),
    '',
    'Propuestas ya escritas por los agentes bloqueados (no se perdieron; aplícalas o corrígelas verificando el contrato real en disco: props, tipos, exports, rutas y campos existentes, sin inventar nombres):',
  ];
  for (const w of input.pending) {
    lines.push('', `### ${w.path}`, proposalText(w));
  }
  lines.push(
    '',
    'Cierre: escribe cada archivo pendiente o declara con evidencia por qué no se puede. Una sola ronda: no pidas más agentes ni reescribas archivos fuera de esta lista.'
  );
  return lines.join('\n');
}

/**
 * Instrucción del botón «Terminar lo pendiente»: relanza solo los
 * archivos faltantes de una entrega bloqueada, sin repetir la tarea.
 */
export function buildFinishPendingInstruction(input: {
  pendingPaths: string[];
  objective?: string;
}): string {
  const paths = Array.from(new Set(input.pendingPaths.map(norm).filter(Boolean)));
  return [
    'Termina SOLO lo pendiente de la corrida anterior (Fase 18.1). No repitas la tarea entera ni toques archivos ya entregados.',
    ...(input.objective ? [`Objetivo original: ${input.objective}`] : []),
    'Archivos faltantes/bloqueados exactos:',
    ...paths.map((p) => `- ${p}`),
    'Eres dueño de todos ellos en esta corrida. Verifica el contrato real en disco (props, tipos, exports, rutas, campos) antes de escribir, aplica el arreglo mínimo en cada archivo y reporta evidencia por archivo.',
  ].join('\n');
}

/** Extrae rutas pendientes de una síntesis bloqueada (respaldo UI). */
export function extractPendingPathsFromSynthesis(synthesis: string): string[] {
  const match = synthesis.match(/Escrituras bloqueadas:\s*([^\n.]+(?:\.[a-z0-9]+[^\n]*)?)/i);
  if (!match) return [];
  return Array.from(
    new Set(
      match[1]
        .split(',')
        .map((s) => norm(s.trim().replace(/\.$/, '')))
        .filter((s) => /\.[a-z0-9]+$/i.test(s) && !s.includes(' '))
    )
  );
}
