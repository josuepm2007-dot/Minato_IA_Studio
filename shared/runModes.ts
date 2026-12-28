// Fase 14.5 · Modos explícitos y greenfield.
//
// Lógica pura compartida entre la UI de Chat Global y el orquestador: el
// usuario elige «Crear desde cero», «Arreglar / Corregir»,
// «Continuar / Ampliar» o «Auto», y esa elección manda sobre la
// clasificación automática. En Auto, un workspace vacío (solo
// project.json/README, sin código ni package.json) es greenfield y nunca
// «reparación», aunque el prompt mencione errores o capas: fue el fallo
// real de MINATO INVENTORY PRO (2026-12-28), clasificado «simple» y
// «reparación front+back» con 9 módulos pedidos.

export type GlobalRunMode = 'create' | 'fix' | 'continue' | 'auto';
export type EffectiveRunMode = 'create' | 'fix' | 'continue';

export const GLOBAL_RUN_MODES: GlobalRunMode[] = ['create', 'fix', 'continue', 'auto'];

export const RUN_MODE_LABELS: Record<GlobalRunMode, string> = {
  create: 'Crear desde cero',
  fix: 'Arreglar / Corregir',
  continue: 'Continuar / Ampliar',
  auto: 'Auto',
};

export function isGlobalRunMode(value: unknown): value is GlobalRunMode {
  return value === 'create' || value === 'fix' || value === 'continue' || value === 'auto';
}

const METADATA_BASENAMES = new Set([
  'project.json',
  'readme.md',
  'readme.txt',
  'readme',
  '.gitignore',
  '.env.example',
  'license',
  'license.md',
]);

const SOURCE_EXTENSIONS =
  /\.(?:tsx?|jsx?|mjs|cjs|mts|cts|py|rs|go|java|kt|swift|rb|php|cs|cpp|c|h|css|scss|sass|less|html?|vue|svelte|sql|prisma)$/i;

/**
 * ¿El workspace está vacío de código? Solo metadatos (project.json,
 * README, .gitignore…) o ningún archivo. Sin package.json y sin archivos
 * fuente no hay nada que «reparar»: es greenfield.
 * `undefined` = no se conoce el workspace: no se afirma greenfield.
 */
export function isGreenfieldWorkspace(workspaceFiles: string[] | undefined): boolean {
  if (!workspaceFiles) return false;
  for (const raw of workspaceFiles) {
    const rel = String(raw || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!rel) continue;
    const base = (rel.split('/').pop() || '').toLowerCase();
    if (base === 'package.json') return false;
    if (SOURCE_EXTENSIONS.test(base)) return false;
    if (!METADATA_BASENAMES.has(base)) {
      // Otro archivo no metadato (p. ej. datos, config real): hay proyecto.
      if (!/\.(?:md|txt|json|ya?ml|toml)$/i.test(base)) return false;
      if (base !== 'project.json' && rel.includes('/')) return false;
    }
  }
  return true;
}

/** Archivos que solo son metadatos del proyecto, no avance de código. */
export function isMetadataOnlyPath(relPath: string): boolean {
  const rel = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const base = rel.split('/').pop() || '';
  return base === 'project.json' || base === 'readme.md' || base === 'readme.txt';
}

export interface InstructionScopeEstimate {
  /** Módulos enumerados o nombrados en la instrucción. */
  moduleCount: number;
  hasFrontend: boolean;
  hasBackend: boolean;
  hasDatabase: boolean;
  complexity: 'simple' | 'moderate' | 'complex';
}

const MODULE_KEYWORDS =
  /\b(dashboard|productos?|inventario|compras?|ventas?|clientes?|proveedores?|reportes?|usuarios?|autenticaci[oó]n|roles|permisos|cat[aá]logo|pedidos?|facturaci[oó]n|pagos?|notificaciones?|mensajer[ií]a|calendario|reservas?|cursos?|estudiantes?|profesores?|matr[ií]culas?|calificaciones?|biblioteca|documentos?|tareas?|proyectos?|estad[ií]sticas?|gr[aá]ficos?|exportaci[oó]n|importaci[oó]n|configuraci[oó]n|perfil|b[uú]squeda|filtros?|historial|auditor[ií]a|logs?)\b/gi;

/**
 * Estima alcance por módulos y capas pedidos. Un prompt con muchos
 * módulos y stack fullstack con base de datos no puede quedar «simple»
 * (Fase 14.5): la longitud sola no manda, mandan módulos y capas reales.
 */
export function estimateInstructionScope(instruction: string): InstructionScopeEstimate {
  const text = String(instruction || '');
  const lower = text.toLowerCase();

  // Lista numerada de módulos («1. Dashboard:» … «9. Usuarios:»).
  const numbered = text.match(/^\s*\d{1,2}[.)]\s+\S/gm) || [];
  const keywordHits = new Set(
    (lower.match(MODULE_KEYWORDS) || []).map((w) => w.toLowerCase())
  );
  const moduleCount = Math.max(numbered.length, Math.min(keywordHits.size, 14));

  const hasFrontend =
    /(frontend|react|vue|svelte|angular|vite|tailwind|interfaz|dashboard|p[aá]gina|sitio web|aplicaci[oó]n web|ui\b|ux\b)/i.test(lower);
  const hasBackend =
    /(backend|servidor|express|node\.?js|api rest|endpoint|fastapi|django|microservicio)/i.test(lower);
  const hasDatabase =
    /(base de datos|database|postgres|mysql|sqlite|mongodb|prisma|drizzle|migraci|modelo de datos)/i.test(lower);

  const layers = [hasFrontend, hasBackend, hasDatabase].filter(Boolean).length;
  let complexity: InstructionScopeEstimate['complexity'] = 'moderate';
  if (
    moduleCount >= 6 ||
    (moduleCount >= 4 && layers >= 3) ||
    (moduleCount >= 3 && hasFrontend && hasBackend && hasDatabase) ||
    /(enterprise|empresarial|multi-?tenant|plataforma completa|sistema completo)/i.test(lower) &&
      moduleCount >= 4
  ) {
    complexity = 'complex';
  } else if (moduleCount <= 1 && layers <= 1 && text.split(/\s+/).filter(Boolean).length <= 40) {
    complexity = 'simple';
  }
  return { moduleCount, hasFrontend, hasBackend, hasDatabase, complexity };
}

export interface RunModeResolution {
  requested: GlobalRunMode;
  effective: EffectiveRunMode;
  greenfield: boolean;
  scope: InstructionScopeEstimate;
  /** ¿La instrucción pide construir algo (vs. una pregunta)? */
  construction: boolean;
  /** Texto visible para la UI/tarjeta: qué se detectó y por qué. */
  detectionLabel: string;
}

const REPAIR_WORDS =
  /\b(arregla|corrige|repara|soluciona|fix|bug|error|falla|no\s+compila|no\s+carga|no\s+funciona|no\s+responde|roto|rota|debug)\b/i;
const CONSTRUCTION_WORDS =
  /\b(crea|crear|construye|construir|desarrolla|desarrollar|genera|generar|implementa|implementar|programa|diseña|disena|haz|quiero|necesito|build|create|develop|make|arregla|corrige|repara|añade|anade|agrega|amplía|amplia|continúa|continua)\b/i;

export function isConstructionInstruction(instruction: string): boolean {
  return CONSTRUCTION_WORDS.test(String(instruction || ''));
}

const CONTINUE_WORDS =
  /\b(a[nñ]ade|agrega|ampl[ií]a|contin[uú]a|extiende|incorpora|suma|nuevo m[oó]dulo|otra pantalla|otro m[oó]dulo)\b/i;

/**
 * Resuelve el modo efectivo. El modo explícito del usuario manda; en
 * Auto manda el estado real del workspace: vacío = crear (nunca
 * reparación), con código y verbos de arreglo = arreglar, con código y
 * construcción = continuar/ampliar.
 */
export function resolveRunMode(input: {
  requested?: GlobalRunMode | string | null;
  instruction: string;
  workspaceFiles?: string[];
  /** La UI a veces solo conoce el conteo de archivos del proyecto. */
  workspaceFileCount?: number;
}): RunModeResolution {
  const requested: GlobalRunMode = isGlobalRunMode(input.requested) ? input.requested : 'auto';
  const scope = estimateInstructionScope(input.instruction);
  const greenfield =
    input.workspaceFiles !== undefined
      ? isGreenfieldWorkspace(input.workspaceFiles)
      : input.workspaceFileCount !== undefined
        ? input.workspaceFileCount <= 2
        : false;

  const complexityLabel =
    scope.complexity === 'complex' ? 'complejidad alta' : scope.complexity === 'moderate' ? 'complejidad media' : 'complejidad baja';
  const modulesLabel = scope.moduleCount > 0 ? `${scope.moduleCount} módulo(s)` : 'sin módulos enumerados';

  if (requested !== 'auto') {
    return {
      requested,
      effective: requested,
      greenfield,
      scope,
      construction: isConstructionInstruction(input.instruction),
      detectionLabel: `Modo elegido: ${RUN_MODE_LABELS[requested]} · ${modulesLabel} · ${complexityLabel}${greenfield ? ' · proyecto vacío' : ''}`,
    };
  }

  if (greenfield && !isConstructionInstruction(input.instruction)) {
    return {
      requested,
      effective: 'continue',
      greenfield,
      scope,
      construction: false,
      detectionLabel: `Auto: proyecto vacío, sin pedido de construcción → respuesta directa, ${complexityLabel}`,
    };
  }
  if (greenfield) {
    return {
      requested,
      effective: 'create',
      greenfield,
      scope,
      construction: isConstructionInstruction(input.instruction),
      detectionLabel: `Auto: proyecto vacío, ${modulesLabel} → crear desde cero, ${complexityLabel}`,
    };
  }
  if (REPAIR_WORDS.test(input.instruction) && scope.moduleCount < 4) {
    return {
      requested,
      effective: 'fix',
      greenfield,
      scope,
      construction: isConstructionInstruction(input.instruction),
      detectionLabel: `Auto: proyecto existente con error/arreglo pedido → arreglar, ${complexityLabel}`,
    };
  }
  if (CONTINUE_WORDS.test(input.instruction) || scope.moduleCount >= 2) {
    return {
      requested,
      effective: 'continue',
      greenfield,
      scope,
      construction: isConstructionInstruction(input.instruction),
      detectionLabel: `Auto: proyecto existente, ${modulesLabel} → continuar/ampliar, ${complexityLabel}`,
    };
  }
  return {
    requested,
    effective: 'continue',
    greenfield,
    scope,
    construction: isConstructionInstruction(input.instruction),
    detectionLabel: `Auto: proyecto existente → continuar/ampliar, ${complexityLabel}`,
  };
}

/**
 * Fase 14.5: en greenfield, un agente constructor que solo propone
 * metadatos (project.json/README) no avanzó nada. Se redirige una vez
 * pidiendo archivos de código reales; sin bucle.
 */
export function decideMetadataOnlyRetry(input: {
  metadataOnlyPaths: string[];
  touchedFiles: string[];
  alreadyRetried: boolean;
  cancelled: boolean;
}): { shouldRetry: boolean; reason: string } {
  if (input.cancelled) return { shouldRetry: false, reason: 'Corrida cancelada o sin escritura.' };
  if (input.alreadyRetried) return { shouldRetry: false, reason: 'Ya se redirigió una vez; no se repite.' };
  if (input.metadataOnlyPaths.length === 0) {
    return { shouldRetry: false, reason: 'Sin intentos de solo metadatos.' };
  }
  const realTouched = input.touchedFiles.filter((f) => !isMetadataOnlyPath(f));
  if (realTouched.length > 0) {
    return { shouldRetry: false, reason: 'El agente ya escribió archivos reales.' };
  }
  return {
    shouldRetry: true,
    reason: `Solo propuso metadatos (${input.metadataOnlyPaths.join(', ')}) en un proyecto vacío: eso no es avance. Se redirige una vez a archivos de código reales.`,
  };
}

/**
 * ¿El modo debe mandar sobre la clasificación histórica? El explícito
 * siempre. En Auto greenfield solo cuando el alcance lo justifica
 * (complejo, varios módulos, fullstack con BD o pedido de arreglo en
 * proyecto vacío): una creación simple en Auto conserva el flujo
 * histórico que ya funcionaba.
 */
export function shouldOverrideClassification(resolution: RunModeResolution): boolean {
  if (resolution.requested !== 'auto') return true;
  if (!resolution.greenfield || !resolution.construction) return false;
  const { scope } = resolution;
  return (
    scope.complexity === 'complex' ||
    scope.moduleCount >= 3 ||
    (scope.hasFrontend && scope.hasBackend && scope.hasDatabase)
  );
}
