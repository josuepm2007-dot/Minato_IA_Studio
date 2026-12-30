// Fase 32 · Agentes estrictos: contrato en código, no en decoración.
//
// Huecos reales que cierra (verificados en el código de la Fase 31):
// 1. Las fichas de los 40 agentes traen deliverable/doNotDo/
//    whenToIntervene/escalateTo (catalog.ts AGENT_CONTRACT_EXTRAS y
//    enrichAgentProfile), pero el prompt real del run solo inyectaba
//    nombre+especialidad+systemInstructions y una regla genérica para
//    auditor/diseñador. Las prohibiciones jamás llegaban al modelo.
// 2. Las reservas exclusivas de archivos se pedían y el resultado se
//    descartaba: un conflicto no convertía la ruta en solo-propuesta ni
//    avisaba al agente antes de escribir.
// 3. La salida minato-actions se parseaba con tolerancia total: un bloque
//    con forma inválida se aceptaba a medias sin rechazo ni reintento con
//    el error exacto.
// 4. Nadie fijaba temperatura por rol (solo NVIDIA reasoning 0.6).
// 5. Un escritor que terminaba sin tocar nada quedaba bloqueado tras un
//    solo reintento de placeholder/heartbeat; no había reintento estricto
//    de su parte con otro modelo gratis hasta OK o límite declarado.
// 6. En manual no había techo ni aviso: 40 seleccionados corrían 40.
//
// Aquí vive la política única y testeable; el runStream solo la cablea.
// UNLIMITED sigue sin tope de tokens: los topes de aquí son anti-bucle.

import { z } from 'zod';

export interface AgentContractFields {
  id?: string;
  name?: string;
  role?: string;
  specializedRole?: string;
  specialty?: string;
  deliverable?: string;
  doNotDo?: string[];
  whenToIntervene?: string;
  escalateTo?: string;
  restrictions?: string[];
}

/** Reintentos estrictos por agente y ronda (además del intento inicial). */
export const MAX_STRICT_AGENT_RETRIES = 2;

/**
 * Reglas duras por specializedRole. Las familias que más fallan en
 * corridas reales (Frontend, Backend, Testing, Arquitecto) llevan reglas
 * con ejemplos de fallos reales de Josué; el resto recibe la regla de su
 * familia por patrón, nunca una genérica de otro rol.
 */
export function specializedRoleHardRules(agent: AgentContractFields): string[] {
  const spec = String(agent.specializedRole || '').toLowerCase();
  const role = String(agent.role || '').toLowerCase();
  const rules: string[] = [];

  if (/frontend|ui|ux|design/.test(spec) || role === 'designer') {
    rules.push(
      'FRONTEND ESTRICTO: antes de usar un componente lee su contrato real de props en disco; jamás renderices <NoteForm /> sin las props que su tipo exige ni inventes props que el componente no declara.',
      'Todo paquete importado (react-router-dom, lucide-react, etc.) debe estar declarado en package.json en la misma entrega; si no puedes declararlo, no lo importes.',
      'Estados carga/vacío/error explícitos; un error de red se limpia al reintentar con éxito, nunca queda pegado en pantalla.'
    );
  }
  if (/backend|api|database|data/.test(spec)) {
    rules.push(
      'BACKEND ESTRICTO: importa tipos compartidos solo desde rutas que existen en disco; jamás inventes un módulo compartido (ej. ../../src/types) sin crearlo en la misma entrega.',
      'Declara el runtime que tu código necesita (tsx para TypeScript en vista previa, etc.) en package.json; un backend que no arranca no está entregado.',
      'Errores con código HTTP correcto y JSON; nunca 200 para ocultar un fallo.'
    );
  }
  if (/qa|test/.test(spec) || /testing/.test(String(agent.name || '').toLowerCase())) {
    rules.push(
      'TESTING ESTRICTO: proponer tests en texto no es entregarlos; escribe los archivos de test reales en el bloque minato-actions o declara por qué no pudiste.',
      'Nunca declares PASS sin salida real ejecutada; si no corriste la prueba, dilo.'
    );
  }
  if (/architect|principal|planner/.test(spec) || role === 'architect') {
    rules.push(
      'ARQUITECTURA ESTRICTA: contratos e interfaces antes que implementación; nombra archivos y fronteras exactas, sin inventar dependencias inexistentes.',
      'Si dos especialistas chocan, arbitras tú: un dueño por archivo, el resto propone.'
    );
  }
  if (/security|appsec|secrets|audit/.test(spec) || role === 'auditor') {
    rules.push(
      'AUDITORÍA ESTRICTA: hallazgos solo con evidencia en archivos reales; nada genérico ya mitigado presentado como nuevo.',
      'Nunca expongas secretos ni apruebes a ciegas.'
    );
  }
  if (/devops|release|build|reliability|performance/.test(spec)) {
    rules.push(
      'ENTREGA ESTRICTA: build/typecheck/tests con evidencia real; no declares verde lo que no ejecutaste ni debilites umbrales para pasar.'
    );
  }
  if (rules.length === 0) {
    rules.push(
      `REGLA DE TU ESPECIALIDAD (${agent.specializedRole || agent.role || 'agente'}): entrega solo lo de tu rol, con evidencia verificable en disco; lo que no es tuyo se propone al dueño, no se sobrescribe.`
    );
  }
  rules.push(
    'TERMINADO = evidencia: archivos escritos y verificables, o análisis declarado como análisis. «Ya lo hice» en texto sin evidencia no cuenta y se reintenta.'
  );
  return rules;
}

/**
 * Bloque de contrato que SÍ entra al prompt real de cada agente.
 * Sin campos en la ficha no inventa: declara que la ficha no los trae.
 */
export function buildAgentContractPrompt(agent: AgentContractFields): string {
  const lines: string[] = [
    'CONTRATO ESTRICTO DE TU FICHA (OBLIGATORIO, Fase 32):',
  ];
  if (agent.deliverable) lines.push(`- Tu entregable: ${agent.deliverable}`);
  const prohibitions = [
    ...(agent.doNotDo || []),
    ...(agent.restrictions || []),
  ].filter(Boolean);
  if (prohibitions.length > 0) {
    lines.push('- PROHIBIDO para ti:');
    for (const p of prohibitions) lines.push(`  · ${p}`);
  }
  if (agent.whenToIntervene) {
    lines.push(`- Intervienes cuando: ${agent.whenToIntervene}`);
  }
  if (agent.escalateTo) {
    lines.push(
      `- Si te bloqueas o chocas con otro agente, escalas a: ${agent.escalateTo}. No resuelvas fuera de tu rol.`
    );
  }
  lines.push('- Reglas duras de tu especialidad:');
  for (const r of specializedRoleHardRules(agent)) lines.push(`  · ${r}`);
  lines.push(
    '- Formato de salida: si escribes archivos, el bloque ```minato-actions debe ser JSON válido con "files": [{"path","action","content"|"edits"|"diff"}]; rutas relativas sin "..", contenido completo sin placeholders («...», TODO, «resto del código»). Una salida que no cumpla el esquema se rechaza y se te reintenta con el error exacto.'
  );
  return lines.join('\n');
}

/**
 * Temperatura por rol: ejecutores y analistas predecibles (0–0.1);
 * diseño/creativo algo más suelto pero filtrado por las guardas.
 */
export function temperatureForAgent(agent: AgentContractFields): number {
  const spec = String(agent.specializedRole || '').toLowerCase();
  const role = String(agent.role || '').toLowerCase();
  if (role === 'auditor' || /qa|test|security|audit|secrets/.test(spec)) return 0;
  if (role === 'designer' || /design|creative|ui_ux/.test(spec)) return 0.4;
  return 0.1;
}

// ---------------------------------------------------------------------------
// Contrato de salida con esquema Zod
// ---------------------------------------------------------------------------

const AgentFileActionSchema = z
  .object({
    path: z
      .string()
      .min(1, 'path vacío')
      .refine((p) => !p.startsWith('/') && !p.split('/').includes('..'), {
        message: 'path debe ser relativo y sin ".."',
      }),
    action: z.enum(['create', 'modify', 'delete', 'append']),
    content: z.string().optional(),
    diff: z.string().optional(),
    edits: z
      .array(
        z.object({
          search: z.string().min(1, 'edits[].search vacío'),
          replace: z.string(),
        })
      )
      .optional(),
  })
  .refine(
    (f) =>
      f.action === 'delete' ||
      (typeof f.content === 'string' && f.content.length > 0) ||
      (typeof f.diff === 'string' && f.diff.length > 0) ||
      (Array.isArray(f.edits) && f.edits.length > 0),
    { message: 'cada archivo necesita content, edits o diff (delete no)' }
  );

export const AgentActionsSchema = z.object({
  folders: z.array(z.string()).optional(),
  files: z.array(AgentFileActionSchema).min(1, 'files no puede estar vacío'),
  memory: z
    .object({ title: z.string(), content: z.string() })
    .passthrough()
    .optional(),
});

const PLACEHOLDER_RE =
  /(\/\/\s*\.\.\.|#\s*\.\.\.|\bTODO\b|«\.\.\.»|resto del c[oó]digo|placeholder)/i;

export interface AgentOutputContractVerdict {
  ok: boolean;
  /** true si la salida traía bloque minato-actions (válido o no). */
  hasActionsBlock: boolean;
  errors: string[];
}

/**
 * Valida el bloque minato-actions contra el esquema. Sin bloque no hay
 * rechazo aquí (el parser tolerante y la guarda de evidencia deciden);
 * con bloque, la forma es estricta: JSON válido, esquema Zod y sin
 * placeholders en el contenido.
 */
export function validateAgentOutputContract(
  output: string
): AgentOutputContractVerdict {
  const blocks = Array.from(
    String(output || '').matchAll(/```minato-actions\s*([\s\S]*?)\s*```/gi)
  );
  if (blocks.length === 0) return { ok: true, hasActionsBlock: false, errors: [] };
  const errors: string[] = [];
  for (const [i, match] of blocks.entries()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1]);
    } catch (err) {
      errors.push(
        `bloque minato-actions #${i + 1}: JSON inválido (${err instanceof Error ? err.message : String(err)})`
      );
      continue;
    }
    const result = AgentActionsSchema.safeParse(parsed);
    if (!result.success) {
      for (const issue of result.error.issues.slice(0, 6)) {
        errors.push(
          `bloque minato-actions #${i + 1}: ${issue.path.join('.') || '(raíz)'} — ${issue.message}`
        );
      }
      continue;
    }
    for (const file of result.data.files) {
      if (file.content && PLACEHOLDER_RE.test(file.content)) {
        errors.push(
          `bloque minato-actions #${i + 1}: ${file.path} contiene placeholder/TODO; entrega el contenido completo`
        );
      }
    }
  }
  return { ok: errors.length === 0, hasActionsBlock: true, errors };
}

// ---------------------------------------------------------------------------
// Reintento estricto: nadie termina en error/bloqueado sin reintentar su parte
// ---------------------------------------------------------------------------

export interface StrictRetryDecision {
  shouldRetry: boolean;
  reason: string;
}

/** Salida vacía o que afirma haber terminado: eso sí se reintenta.
 * Un diagnóstico honesto sin escritura lo maneja el motor de reparación
 * progresiva; reintentarlo aquí le robaría su ciclo. */
export function writerClaimsCompletion(output: string): boolean {
  const text = String(output || '').trim();
  if (!text) return true;
  return /(listo|completad[oa]|terminad[oa]|aplicad[oa]|cread[oa]s?|guardad[oa]s?|implementad[oa]|✅)/i.test(
    text
  );
}

export function decideStrictAgentRetry(input: {
  /** Errores de contrato de salida, si los hay. */
  contractErrors: string[];
  /** Escritor con rutas asignadas que no tocó ningún archivo. */
  writerTouchedNothing: boolean;
  /** Reintentos estrictos ya hechos para este agente en esta ronda. */
  strictAttemptsDone: number;
  cancelled: boolean;
  maxRetries?: number;
}): StrictRetryDecision {
  const max = input.maxRetries ?? MAX_STRICT_AGENT_RETRIES;
  const needsRetry =
    input.contractErrors.length > 0 || input.writerTouchedNothing;
  if (!needsRetry) return { shouldRetry: false, reason: 'salida OK' };
  if (input.cancelled) {
    return { shouldRetry: false, reason: 'corrida cancelada por el usuario' };
  }
  if (input.strictAttemptsDone >= max) {
    return {
      shouldRetry: false,
      reason: `límite estricto alcanzado (${max} reintentos); queda bloqueado con causa declarada`,
    };
  }
  return {
    shouldRetry: true,
    reason:
      input.contractErrors.length > 0
        ? `contrato de salida rechazado: ${input.contractErrors.join('; ')}`
        : 'agente escritor no tocó ningún archivo de su parte',
  };
}

/** Prompt de reintento con el error exacto delante, no un «otra vez». */
export function buildStrictRetryPrompt(input: {
  contractErrors: string[];
  writerTouchedNothing: boolean;
  attempt: number;
  maxRetries?: number;
}): string {
  const max = input.maxRetries ?? MAX_STRICT_AGENT_RETRIES;
  const cause =
    input.contractErrors.length > 0
      ? `Tu salida fue RECHAZADA por el contrato estricto:\n${input.contractErrors.map((e) => `- ${e}`).join('\n')}`
      : 'No escribiste ningún archivo de tu parte asignada; eso no cuenta como terminado.';
  return [
    `REINTENTO ESTRICTO ${input.attempt}/${max} (Fase 32): solo se repite tu parte, nadie más.`,
    cause,
    'Entrega ahora tu parte completa y correcta: bloque ```minato-actions con JSON válido, rutas relativas, contenido completo sin placeholders, props/imports verificados contra el disco y dependencias declaradas en package.json.',
    'Si de verdad no puedes, declara el bloqueo exacto y a quién escalas; no afirmes éxito sin evidencia.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Techo de agentes también en manual: aviso claro antes de arrancar
// ---------------------------------------------------------------------------

export function manualCeilingWarning(input: {
  selectedCount: number;
  ceiling: number;
  requestKind: string;
}): string | null {
  if (input.selectedCount <= input.ceiling) return null;
  return (
    `Modo manual con ${input.selectedCount} agentes supera el techo recomendado ` +
    `de ${input.ceiling} para «${input.requestKind}»: correrán en olas, tardará más, ` +
    `gastará más cuota gratis y aumentan los choques de archivos. ` +
    `Pausa agentes o usa modo automático si no necesitas a todos.`
  );
}
