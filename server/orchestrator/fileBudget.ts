// Fase 47 · Presupuesto de archivos por proyecto generado.
//
// Por qué existe: Chat Global partía cada proyecto en 40–50 archivos y
// muchas carpetas; con modelos gratuitos cada archivo extra es un import
// que puede romperse, un dueño que puede chocar y un contrato que puede
// desalinearse. Los proyectos sólidos de referencia (sistema solar 3D:
// pocos archivos; restaurante chino: 16 archivos, 4 carpetas) demuestran
// que pocos archivos comentados se entienden y se reparan mejor.
//
// Cómo funciona: el plan compartido declara ANTES de escribir el techo de
// archivos/carpetas nuevos según complejidad y tipo de petición, y la
// guarda de escritura lo hace cumplir. Editar archivos existentes nunca
// cuenta ni se bloquea. Un proyecto grande legítimo no queda atrapado:
// si el objetivo pide explícitamente escala grande (o un número de
// archivos), el techo se amplía y queda declarado en el plan.

export interface FileBudget {
  complexity: 'simple' | 'moderate' | 'complex';
  requestKind?: string;
  /** Techo blando de archivos NUEVOS en la corrida: pasarlo avisa. */
  maxNewFiles: number;
  /** Techo duro: pasarlo bloquea crear otro archivo nuevo. */
  hardMaxNewFiles: number;
  /** Carpetas nuevas toleradas antes de exigir fusionar. */
  maxNewFolders: number;
  /** El usuario pidió escala grande explícita: techo ampliado declarado. */
  explicitLarge: boolean;
  rationale: string;
  /** Archivos nuevos ya reservados por la guarda en esta corrida. */
  reservedNewFiles: string[];
}

// Techos por tipo de petición: una página o un 3D no necesita 40
// archivos; un fullstack sí necesita más que una landing.
const KIND_BUDGET: Record<string, { files: number; folders: number }> = {
  simple_question: { files: 0, folders: 0 },
  specific_technical: { files: 4, folders: 2 },
  bugfix_build: { files: 6, folders: 3 },
  research_docs: { files: 4, folders: 2 },
  security_audit: { files: 4, folders: 2 },
  web_page: { files: 10, folders: 4 },
  app_3d: { files: 8, folders: 3 },
  software_tool: { files: 14, folders: 6 },
  fullstack_app: { files: 24, folders: 10 },
  enterprise_platform: { files: 48, folders: 18 },
};

const COMPLEXITY_BUDGET: Record<FileBudget['complexity'], { files: number; folders: number }> = {
  simple: { files: 8, folders: 4 },
  moderate: { files: 18, folders: 8 },
  complex: { files: 32, folders: 14 },
};

const EXPLICIT_LARGE_RX =
  /\b(proyecto grande|plataforma completa|enterprise|empresarial|todos los m[oó]dulos|muchos archivos|sin l[ií]mite de archivos|arquitectura completa|monorepo)\b/i;

/** Número explícito de archivos pedido por el usuario («40 archivos»). */
function explicitFileCount(objective: string): number | null {
  const m = objective.match(/\b(\d{1,3})\s+archivos\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function computeFileBudget(input: {
  objective: string;
  complexity?: FileBudget['complexity'];
  requestKind?: string;
}): FileBudget {
  const complexity = input.complexity ?? 'moderate';
  const byComplexity = COMPLEXITY_BUDGET[complexity];
  const byKind = input.requestKind ? KIND_BUDGET[input.requestKind] : undefined;
  // Manda el menor de los dos techos conocidos: una web_page compleja
  // sigue siendo una página; un fullstack simple sigue necesitando capas.
  // Excepción: enterprise/fullstack nunca bajan de su piso por tipo.
  let files = byKind ? Math.min(byComplexity.files, byKind.files) : byComplexity.files;
  let folders = byKind ? Math.min(byComplexity.folders, byKind.folders) : byComplexity.folders;
  if (input.requestKind === 'fullstack_app' || input.requestKind === 'enterprise_platform') {
    files = Math.max(files, byKind!.files);
    folders = Math.max(folders, byKind!.folders);
  }

  const asked = explicitFileCount(input.objective);
  const explicitLarge = EXPLICIT_LARGE_RX.test(input.objective) || (asked !== null && asked > files);
  if (explicitLarge) {
    files = Math.max(files * 2, asked ?? 0);
    folders = Math.max(folders * 2, Math.ceil(files / 3));
  }

  return {
    complexity,
    requestKind: input.requestKind,
    maxNewFiles: files,
    hardMaxNewFiles: Math.ceil(files * 1.5),
    maxNewFolders: folders,
    explicitLarge,
    rationale: explicitLarge
      ? `escala grande pedida explícitamente: techo ampliado a ${files} archivos nuevos`
      : `complejidad ${complexity}${input.requestKind ? `, tipo ${input.requestKind}` : ''}: pocos archivos sólidos y comentados`,
    reservedNewFiles: [],
  };
}

// Fundación, contrato, pruebas y configuración nunca se bloquean por
// presupuesto: son los archivos que evitan errores, no los que dispersan.
const EXEMPT_RX =
  /(^|\/)(package\.json|tsconfig[^/]*\.json|index\.html|vite\.config\.[tj]s|tailwind\.config\.[tj]s|postcss\.config\.[tj]s|\.env\.example|README\.md)$|(^|\/)prisma\/schema\.prisma$|(^|\/)contracts\/|(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[tj]sx?$/;

export function isBudgetExemptPath(path: string): boolean {
  return EXEMPT_RX.test(path.replace(/\\/g, '/'));
}

function folderOf(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '.';
}

export interface FileBudgetDecision {
  decision: 'allow' | 'warn' | 'block';
  reason: string;
}

/**
 * Decide si crear `candidatePath` (archivo nuevo) respeta el presupuesto.
 * Editar un archivo existente siempre pasa: el presupuesto es contra la
 * dispersión, no contra el trabajo.
 */
export function evaluateNewFileAgainstBudget(input: {
  budget: FileBudget;
  candidatePath: string;
  isExisting: boolean;
}): FileBudgetDecision {
  const { budget, candidatePath } = input;
  if (input.isExisting) {
    return { decision: 'allow', reason: 'archivo existente: editar no cuenta contra el presupuesto' };
  }
  if (isBudgetExemptPath(candidatePath)) {
    return { decision: 'allow', reason: 'fundación/contrato/pruebas: exento del presupuesto' };
  }
  const reserved = budget.reservedNewFiles.filter((p) => !isBudgetExemptPath(p));
  if (reserved.includes(candidatePath)) {
    return { decision: 'allow', reason: 'archivo ya reservado en esta corrida' };
  }
  const folders = new Set(reserved.map(folderOf));
  const candidateFolder = folderOf(candidatePath);
  const isNewFolder = !folders.has(candidateFolder);
  const nextCount = reserved.length + 1;

  if (nextCount > budget.hardMaxNewFiles) {
    return {
      decision: 'block',
      reason:
        `presupuesto de archivos agotado (${reserved.length}/${budget.maxNewFiles} nuevos, techo duro ${budget.hardMaxNewFiles}): ` +
        `no crees «${candidatePath}»; fusiona ese código en un archivo existente de tu capa, comentado por secciones. ` +
        'Si el proyecto de verdad necesita más archivos, el usuario debe pedirlo explícitamente.',
    };
  }
  if (isNewFolder && folders.size + 1 > budget.maxNewFolders && nextCount > budget.maxNewFiles) {
    return {
      decision: 'block',
      reason:
        `dispersión de carpetas (${folders.size + 1} carpetas nuevas, techo ${budget.maxNewFolders}) y presupuesto de archivos ya superado: ` +
        `no crees la carpeta de «${candidatePath}»; pon ese código en un archivo existente o en una carpeta ya usada.`,
    };
  }
  if (nextCount > budget.maxNewFiles) {
    return {
      decision: 'warn',
      reason:
        `sobre el presupuesto blando (${nextCount}/${budget.maxNewFiles} archivos nuevos): se permite hasta el techo duro ` +
        `${budget.hardMaxNewFiles}, pero prefiere fusionar en archivos existentes comentados antes que crear otro.`,
    };
  }
  if (isNewFolder && folders.size + 1 > budget.maxNewFolders) {
    return {
      decision: 'warn',
      reason: `carpeta nueva sobre el techo (${folders.size + 1}/${budget.maxNewFolders}): se permite, pero reutiliza carpetas existentes si puedes.`,
    };
  }
  return { decision: 'allow', reason: `dentro del presupuesto (${nextCount}/${budget.maxNewFiles} archivos nuevos)` };
}

/** Sección del plan que cada agente lee antes de escribir. */
export function formatFileBudgetSection(budget: FileBudget, declaredFiles: string[]): string[] {
  const lines = [
    '',
    'PRESUPUESTO DE ARCHIVOS (Fase 47): pocos archivos sólidos y comentados, no dispersión.',
    `- Techo de esta corrida: ${budget.maxNewFiles} archivos nuevos (duro ${budget.hardMaxNewFiles}) y ${budget.maxNewFolders} carpetas nuevas. Motivo: ${budget.rationale}.`,
    '- Declara tus archivos en tu plan antes de escribir y crea solo esos; un archivo por responsabilidad real, no por cada componente/helper pequeño.',
    '- Cada archivo nuevo lleva comentario de cabecera: qué hace, qué expone y de qué depende. Dentro, comenta por secciones en vez de partir en más archivos.',
    '- Helpers pequeños, tipos de una sola capa y subcomponentes de una sola pantalla viven en el archivo que los usa.',
    '- Editar archivos existentes no cuenta contra el techo. Fundación, contrato congelado y pruebas están exentos.',
  ];
  if (declaredFiles.length > 0) {
    lines.push(`- Archivos declarados en el plan (${declaredFiles.length}): ${declaredFiles.join(', ')}`);
  }
  if (budget.explicitLarge) {
    lines.push('- Escala grande pedida por el usuario: el techo ya viene ampliado; aun así, cada archivo debe justificarse.');
  }
  return lines;
}
