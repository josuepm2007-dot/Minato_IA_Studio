/**
 * Fase 39 · Contexto con presupuesto.
 * Patrón inspirado en KiroCrew (Apache-2.0), traducido a TypeScript
 * propio de MINATO (sin copiar código de ese proyecto).
 *
 * Reglas duras:
 * - Es presupuesto de CONTEXTO por llamada, no tope de gasto: no detiene
 *   agentes ni llamadas (UNLIMITED sigue sin límite interno de tokens).
 * - Cada agente recibe solo su parte: las secciones con dueño de otro
 *   agente se excluyen y se cuentan, nunca se filtran «por si acaso».
 * - Plan, contratos, instrucción y subtarea son protegidos: la
 *   compactación automática jamás los recorta ni los pierde; si solo lo
 *   protegido ya supera el umbral, se declara y lo demás se omite.
 * - Lo omitido/resumido siempre se declara con conteos; nada desaparece
 *   en silencio.
 * - Decaimiento por edad: lo reciente va completo, lo intermedio
 *   resumido y lo viejo fuera (salvo fijado/protegido), todo declarado.
 */

export const SKILL_INDEX_MAX_CHARS = 1200;
export const HISTORY_FULL_MAX_AGE_DAYS = 7;
export const HISTORY_SUMMARY_MAX_AGE_DAYS = 30;
export const HISTORY_SUMMARY_CHARS = 240;

export interface SkillIndexEntry {
  id: string;
  name: string;
  description?: string;
}

export interface SkillIndex {
  text: string;
  includedCount: number;
  totalCount: number;
  omittedCount: number;
  chars: number;
  maxChars: number;
  /** Conteo visible «N de M». */
  label: string;
}

/**
 * Índice de skills con tope duro de caracteres. Una línea por skill
 * (id, nombre, descripción corta); la que no cabe entera queda fuera y
 * se cuenta. El encabezado declara «N de M» y el tope.
 */
export function buildSkillIndex(
  entries: SkillIndexEntry[],
  options?: { maxChars?: number; totalCount?: number }
): SkillIndex {
  const maxChars = Math.max(120, options?.maxChars ?? SKILL_INDEX_MAX_CHARS);
  const totalCount = Math.max(entries.length, options?.totalCount ?? entries.length);
  const lines: string[] = [];
  // Reserva para el encabezado con el conteo final (peor caso de dígitos).
  const headerFor = (n: number) =>
    `ÍNDICE DE SKILLS (${n} de ${totalCount}, tope ${maxChars} caracteres):`;
  let used = headerFor(totalCount).length;
  for (const entry of entries) {
    const desc = String(entry.description || '').trim().replace(/\s+/g, ' ');
    const line = `- ${entry.id}: ${entry.name}${desc ? ` — ${desc.slice(0, 140)}` : ''}`;
    if (used + 1 + line.length > maxChars) continue;
    lines.push(line);
    used += 1 + line.length;
  }
  const includedCount = lines.length;
  const text =
    includedCount > 0 ? `${headerFor(includedCount)}\n${lines.join('\n')}` : '';
  return {
    text,
    includedCount,
    totalCount,
    omittedCount: totalCount - includedCount,
    chars: text.length,
    maxChars,
    label: `${includedCount} de ${totalCount}`,
  };
}

export interface HistoryEntry {
  id: string;
  text: string;
  createdAt?: string;
  /** Fijado/protegido: va completo aunque sea viejo. */
  pinned?: boolean;
}

export interface DecayedHistory {
  text: string;
  fullIds: string[];
  summarizedIds: string[];
  omittedIds: string[];
  declaration: string;
}

function ageDays(createdAt: string | undefined, nowMs: number): number | null {
  if (!createdAt) return null;
  const parsed = Date.parse(createdAt);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, (nowMs - parsed) / 86_400_000);
}

/**
 * Decaimiento por edad de memoria/historial: reciente (≤7 días)
 * completo, intermedio (≤30 días o sin fecha verificable) resumido,
 * viejo (>30 días) fuera. Lo fijado va completo siempre. Todo lo
 * resumido/omitido se declara al final del bloque.
 */
export function decayHistory(
  entries: HistoryEntry[],
  options?: {
    now?: string;
    fullMaxAgeDays?: number;
    summaryMaxAgeDays?: number;
    summaryChars?: number;
  }
): DecayedHistory {
  const nowMs = options?.now ? Date.parse(options.now) : Date.now();
  const fullMax = options?.fullMaxAgeDays ?? HISTORY_FULL_MAX_AGE_DAYS;
  const summaryMax = options?.summaryMaxAgeDays ?? HISTORY_SUMMARY_MAX_AGE_DAYS;
  const summaryChars = Math.max(80, options?.summaryChars ?? HISTORY_SUMMARY_CHARS);
  const blocks: string[] = [];
  const fullIds: string[] = [];
  const summarizedIds: string[] = [];
  const omittedIds: string[] = [];

  for (const entry of entries) {
    const text = String(entry.text || '').trim();
    if (!text) continue;
    const age = ageDays(entry.createdAt, nowMs);
    if (entry.pinned || (age !== null && age <= fullMax)) {
      blocks.push(text);
      fullIds.push(entry.id);
    } else if (age === null || age <= summaryMax) {
      const summary =
        text.length > summaryChars ? `${text.slice(0, summaryChars).trimEnd()}…` : text;
      blocks.push(`[resumido por edad] ${summary}`);
      summarizedIds.push(entry.id);
    } else {
      omittedIds.push(entry.id);
    }
  }

  const notes: string[] = [];
  if (summarizedIds.length > 0) {
    notes.push(
      `${summarizedIds.length} entrada(s) de historial resumida(s) por edad (>${fullMax} días o sin fecha)`
    );
  }
  if (omittedIds.length > 0) {
    notes.push(
      `${omittedIds.length} entrada(s) de historial omitida(s) por edad (>${summaryMax} días)`
    );
  }
  const declaration = notes.length > 0 ? `Decaimiento por edad: ${notes.join('; ')}.` : '';
  const text = [...blocks, declaration ? `(${declaration})` : ''].filter(Boolean).join('\n\n');
  return { text, fullIds, summarizedIds, omittedIds, declaration };
}

export type ContextSectionKind =
  | 'plan'
  | 'contract'
  | 'instruction'
  | 'task'
  | 'role'
  | 'own-files'
  | 'lessons'
  | 'skills'
  | 'history'
  | 'memory'
  | 'shared'
  | 'other';

export interface ContextSection {
  id: string;
  kind: ContextSectionKind;
  text: string;
  /** Mayor = entra antes cuando el presupuesto aprieta. */
  priority?: number;
  /** Si tiene dueño y no es este agente, se excluye (sin contaminación). */
  ownerAgentId?: string;
  /** Protegido: nunca se recorta ni se omite (plan/contratos/tarea). */
  protected?: boolean;
}

export interface AssembledContext {
  text: string;
  chars: number;
  budgetChars: number;
  includedIds: string[];
  summarizedIds: string[];
  omittedIds: string[];
  /** Secciones de otros agentes excluidas por no ser de este agente. */
  foreignExcludedIds: string[];
  /** Lo protegido solo ya supera el presupuesto (se declara, no se recorta). */
  protectedOverBudget: boolean;
  declaration: string;
}

const PROTECTED_KINDS: ReadonlySet<ContextSectionKind> = new Set([
  'plan',
  'contract',
  'instruction',
  'task',
]);

function isProtected(section: ContextSection): boolean {
  return Boolean(section.protected) || PROTECTED_KINDS.has(section.kind);
}

/**
 * Ensamblado de contexto por agente con presupuesto de caracteres.
 * Orden: protegidas intactas primero (en su orden), luego el resto por
 * prioridad. Lo que no cabe entero se resume si queda espacio útil
 * (≥200 caracteres) o se omite; ambas cosas se declaran con conteos.
 */
export function assembleAgentContext(input: {
  agentId: string;
  budgetChars: number;
  sections: ContextSection[];
}): AssembledContext {
  const budgetChars = Math.max(400, Math.floor(input.budgetChars));
  const foreignExcludedIds: string[] = [];
  const own = input.sections.filter((section) => {
    if (!String(section.text || '').trim()) return false;
    if (section.ownerAgentId && section.ownerAgentId !== input.agentId) {
      foreignExcludedIds.push(section.id);
      return false;
    }
    return true;
  });

  const protectedSections = own.filter(isProtected);
  const rest = own
    .filter((section) => !isProtected(section))
    .map((section, index) => ({ section, index }))
    .sort(
      (a, b) =>
        (b.section.priority || 0) - (a.section.priority || 0) || a.index - b.index
    )
    .map(({ section }) => section);

  const blocks: string[] = [];
  const includedIds: string[] = [];
  const summarizedIds: string[] = [];
  const omittedIds: string[] = [];
  let used = 0;
  const push = (text: string) => {
    used += (blocks.length > 0 ? 2 : 0) + text.length;
    blocks.push(text);
  };

  for (const section of protectedSections) {
    push(section.text.trim());
    includedIds.push(section.id);
  }
  const protectedOverBudget = used > budgetChars;

  // Reserva para la declaración final si algo puede quedar fuera.
  const declarationReserve = rest.length > 0 || foreignExcludedIds.length > 0 ? 220 : 0;
  for (const section of rest) {
    const text = section.text.trim();
    const separator = blocks.length > 0 ? 2 : 0;
    const available = budgetChars - declarationReserve - used - separator;
    if (available <= 0) {
      omittedIds.push(section.id);
      continue;
    }
    if (text.length <= available) {
      push(text);
      includedIds.push(section.id);
    } else if (available >= 200) {
      const marker = '\n… [sección resumida por presupuesto de contexto]';
      push(`${text.slice(0, available - marker.length).trimEnd()}${marker}`);
      summarizedIds.push(section.id);
    } else {
      omittedIds.push(section.id);
    }
  }

  const notes: string[] = [];
  if (summarizedIds.length > 0) {
    notes.push(`${summarizedIds.length} sección(es) resumida(s): ${summarizedIds.join(', ')}`);
  }
  if (omittedIds.length > 0) {
    notes.push(`${omittedIds.length} sección(es) omitida(s): ${omittedIds.join(', ')}`);
  }
  if (foreignExcludedIds.length > 0) {
    notes.push(
      `${foreignExcludedIds.length} sección(es) de otros agentes excluida(s) (cada agente recibe solo su parte)`
    );
  }
  if (protectedOverBudget) {
    notes.push(
      'plan/contratos/instrucción superan solos el presupuesto y van intactos (no se recortan)'
    );
  }
  const declaration =
    notes.length > 0
      ? `Contexto con presupuesto (${budgetChars} caracteres por llamada, no es tope de gasto): ${notes.join('; ')}.`
      : '';
  if (declaration) {
    const line = `(${declaration})`;
    // La declaración entra si cabe; si lo protegido ya desbordó, entra
    // igual porque declarar es parte de la honestidad de la corrida.
    if (protectedOverBudget || used + 2 + line.length <= budgetChars) {
      push(line);
    }
  }

  const text = blocks.join('\n\n');
  return {
    text,
    chars: text.length,
    budgetChars,
    includedIds,
    summarizedIds,
    omittedIds,
    foreignExcludedIds,
    protectedOverBudget,
    declaration,
  };
}

export interface CompactionResult extends AssembledContext {
  compacted: boolean;
  thresholdChars: number;
  charsBefore: number;
}

/**
 * Compactación automática por umbral: si el contexto ensamblado supera
 * el umbral, se compacta ANTES de llamar al modelo (secciones no
 * protegidas resumidas/omitidas por prioridad, plan y contratos
 * intactos) y se declara. Bajo el umbral no se toca nada.
 */
export function compactContextIfOverThreshold(input: {
  agentId: string;
  thresholdChars: number;
  sections: ContextSection[];
}): CompactionResult {
  const thresholdChars = Math.max(400, Math.floor(input.thresholdChars));
  const charsBefore = input.sections
    .filter((s) => String(s.text || '').trim())
    .filter((s) => !s.ownerAgentId || s.ownerAgentId === input.agentId)
    .reduce((sum, s) => sum + s.text.trim().length + 2, 0);
  const assembled = assembleAgentContext({
    agentId: input.agentId,
    budgetChars: thresholdChars,
    sections: input.sections,
  });
  const compacted =
    charsBefore > thresholdChars &&
    (assembled.summarizedIds.length > 0 || assembled.omittedIds.length > 0);
  return { ...assembled, compacted, thresholdChars, charsBefore };
}
