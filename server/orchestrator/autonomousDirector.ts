import crypto from 'node:crypto';
import { manualCeilingWarning } from './agentStrictContract.ts';
import {
  arbitratePlanAtStart,
  criticalPathRank,
  isBarrierWriter,
  isQualityBarrierAgent,
  type ArbiterIssue,
} from './qualityBarrier.ts';
import {
  contractSignerRank,
  isContractConsumer,
  isDesignerAgent,
  isFrontendConsumer,
} from './frozenContract.ts';
import { createInitialEngineeringAgents } from '../engineering/agents/catalog.ts';
import type { EngineeringDomain } from '../engineering/types.ts';
import {
  classifyPathLayer,
  detectLayerRestriction,
  hasLayerRestriction,
  type LayerRestriction,
} from './minimalScopeGuards.ts';
import {
  resolveRunMode,
  shouldOverrideClassification,
  type EffectiveRunMode,
  type GlobalRunMode,
} from '../../shared/runModes.ts';
import type {
  AgentProfile,
  AutonomousTeamMemberPlan,
  ExecutionWavePlan,
  GlobalAgentExecution,
  GlobalLiveNote,
  StructuredExecutionPlan,
  TeamAdaptationEvent,
} from '../types.ts';

const STOPWORDS = new Set([
  'para', 'como', 'con', 'sin', 'sobre', 'entre', 'desde', 'hasta', 'hacia',
  'que', 'los', 'las', 'una', 'uno', 'unos', 'unas', 'del', 'por', 'este',
  'esta', 'estos', 'estas', 'ese', 'esa', 'eso', 'cuando', 'donde', 'quien',
  'cual', 'pero', 'porque', 'aunque', 'todo', 'toda', 'todos', 'todas',
  'cada', 'solo', 'mas', 'muy', 'bien', 'mal', 'usar', 'usa', 'usando',
  'actuas', 'eres', 'agente', 'sistema', 'proyecto', 'codigo', 'datos',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'your',
  'you', 'are', 'can', 'not', 'but', 'all', 'any', 'use', 'using',
]);

export type RequestKind =
  | 'simple_question'
  | 'specific_technical'
  | 'focused_analysis'
  | 'web_page'
  | 'app_3d'
  | 'fullstack_app'
  | 'enterprise_platform'
  | 'security_audit'
  | 'bugfix_build'
  | 'research_docs'
  | 'software_tool';

export interface RequestDomainAnalysis {
  complexityLevel: 'simple' | 'moderate' | 'complex';
  requestKind: RequestKind;
  detectedDomains: string[];
  /** Fase 14.1: la tarea pide trabajo de interfaz Y de API/servidor. */
  crossLayerFeature?: boolean;
  /** Fase 14.3: limitación explícita de capa («solo frontend», «no toques el backend»). */
  layerRestriction?: LayerRestriction;
  /** Fase 14.5: modo efectivo (crear/arreglar/continuar) y detección. */
  runMode?: EffectiveRunMode;
  greenfield?: boolean;
  moduleCount?: number;
  detectionLabel?: string;
  promptTokens: string[];
  wantsVisualAssets: boolean;
  wantsWorkspaceCode: boolean;
  wantsFullEnterpriseTeam: boolean;
  rationale: string;
}

export interface IndexedAgentCapability {
  agent: AgentProfile;
  specializedRole: string;
  domain: EngineeringDomain;
  tokens: Set<string>;
  capabilityTags: Set<string>;
  isCatalogBuiltIn: boolean;
  successRate: number;
}

function tokenizeKeywords(text: string): string[] {
  const normalized = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const parts = normalized.match(/[a-z0-9][a-z0-9._+-]{1,40}/g) || [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of parts) {
    const clean = raw.replace(/^[._-]+|[._-]+$/g, '');
    if (clean.length < 2 || STOPWORDS.has(clean) || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  return unique;
}

// Derived directly from the canonical catalog so all 40 built-in agents are classified accurately
// and only truly user-created custom agents (#41+) receive the dynamic custom discovery boost.
const BUILTIN_CATALOG_PREFIXES = new Set<string>(
  createInitialEngineeringAgents().map((agent) => agent.id)
);

export function buildAgentCapabilityIndex(agents: AgentProfile[]): IndexedAgentCapability[] {
  return agents.map((agent) => {
    const specializedRole = String(agent.specializedRole || agent.role || 'custom');
    const domain: EngineeringDomain =
      agent.domain ||
      (agent.role === 'auditor'
        ? 'security'
        : agent.role === 'architect' || agent.role === 'analyst' || agent.role === 'researcher'
          ? 'architecture'
          : agent.role === 'documenter'
            ? 'intelligence'
            : 'development');

    const textCorpus = [
      agent.name,
      agent.description || '',
      agent.specialty,
      agent.systemInstructions,
      agent.role,
      specializedRole,
      domain,
      ...(agent.restrictions || []),
      ...(agent.allowedTools || []),
    ].join(' ');

    const tokens = new Set(tokenizeKeywords(textCorpus));
    const tags = new Set<string>([agent.role, specializedRole, domain]);

    for (const tool of agent.allowedTools || []) {
      tags.add(`tool:${tool}`);
    }
    if (agent.canWriteFiles) tags.add('can_write');

    // Semantic capability tags derived dynamically from agent metadata
    const fullLower = textCorpus.toLowerCase();
    const tagMatchers: Array<[string, RegExp]> = [
      ['architecture', /(arquitect|architect|modular|sistémic|sistem|tradeoff|acoplamiento)/i],
      ['system_architecture', /(distribuido|tolerancia|resiliencia|observabilidad|persistencia|concurrencia)/i],
      ['planning', /(plan|fases|dag|criterios de aceptaci|roadmap|descompone)/i],
      ['requirements', /(requisit|casos l[ií]mite|analisis|análisis|supuestos|cuellos)/i],
      ['research', /(investiga|fuentes|contrasta|comparativ|documental|evidencia)/i],
      ['frontend', /(frontend|react|vue|svelte|html|css|tailwind|dom|ui|ux|3d|three|webgl|canvas|accesibilidad)/i],
      ['ui_ux', /(diseño|diseno|ui|ux|visual|jerarqu[ií]a|tipograf|est[eé]tica|paleta|layout|narrativa|marca)/i],
      ['backend', /(backend|express|node|server|servidor|autenticaci|sesi[oó]n|middleware|negocio|microservicio)/i],
      ['api', /(\bapi\b|rest|graphql|http|sse|endpoint|contrato|paginaci|idempotencia|webhook)/i],
      ['database', /(database|base de datos|sql|postgres|mysql|sqlite|mongo|drizzle|prisma|migraci|indice|esquema)/i],
      ['devops', /(devops|docker|ci\/cd|despliegue|deploy|build|entorno|puerto|vite|kubernetes|infraestructura)/i],
      ['mobile', /(mobile|m[oó]vil|responsive|pwa|t[aá]ctil|viewport|android|ios|react native)/i],
      ['creative', /(creativ|narrativa|art[ií]stic|multimedia|imagen|hero|concepto|branding|storytelling)/i],
      ['code_review', /(review|revisi[oó]n de diffs|bugs sutiles|legibilidad|deuda t[eé]cnica)/i],
      ['qa', /(qa|end-to-end|e2e|criterios de aceptaci|casos negativos|regresi)/i],
      ['testing', /(test|testing|vitest|jest|pytest|tdd|pruebas unitarias|integraci[oó]n|cobertura)/i],
      ['build_fix', /(build fixer|tsc|typescript|bundler|imports rotos|compilaci[oó]n|error de sintaxis)/i],
      ['refactoring', /(refactor|duplicaci[oó]n|cohesi[oó]n|limpieza estructural)/i],
      ['performance', /(performance|rendimiento|latencia|memoria|bundle|cach[eé]|complejidad|fps|shader|optimi)/i],
      ['security', /(seguridad|security|vulnerabilidad|riesgo|hardening|auditor)/i],
      ['appsec', /(appsec|owasp|xss|ssrf|csrf|traversal|inyecci[oó]n|sanitizaci)/i],
      ['dependencies', /(dependency|dependencias|package\.json|lockfile|cadena de suministro|supply chain)/i],
      ['secrets', /(secrets|secretos|api key|credenciales|tokens|\.env|redacci[oó]n|fuga)/i],
      ['permissions', /(permission|permisos|privilegio m[ií]nimo|rbac|aprobaci|sandbox|worktree|acceso)/i],
      ['documentation', /(document|gu[ií]as|readme|technical writer|manual|informe ejecutivo)/i],
      ['learning', /(learning|aprendizaje|patrones|lecciones|deduplicaci)/i],
      ['evaluation', /(evalua|benchmark|comparaci[oó]n de modelos|precisi[oó]n)/i],
      ['context', /(context|grafo de dependencias|presupuesto de tokens|compactaci)/i],
      ['routing', /(routing|enrutamiento|cuotas|fallback|costos|proveedores)/i],
      ['supervisor', /(supervisor|consenso|bloqueos|arbitraje)/i],
      ['3d', /(\b3d\b|three\.?js|webgl|glsl|shader|raymarch|canvas|escena)/i],
      ['accessibility', /(accesibilidad|a11y|wcag|aria|lectores de pantalla|contraste)/i],
      ['observability', /(observabilidad|m[eé]tricas|trazas|tracing|opentelemetry|logs|alertas|slo)/i],
      ['reliability', /(sre|fiabilidad|resiliencia|failover|circuit breaker|degradaci[oó]n)/i],
      ['data_engineering', /(etl|data engineer|ingesta|warehouse|streaming de datos|lake|parquet)/i],
      ['integration', /(webhook|sdk|oauth2?|sso|integraci[oó]n externa|terceros|erp|crm)/i],
      ['e2e', /(e2e|playwright|cypress|end-to-end|automatizaci[oó]n de navegador)/i],
      ['release', /(release|changelog|semver|versionado|publicaci[oó]n|rollback de release)/i],
    ];
    for (const [tag, rx] of tagMatchers) {
      if (rx.test(fullLower)) tags.add(tag);
    }

    const totalRuns = agent.metrics?.totalRuns || 0;
    const completed = agent.metrics?.completedRuns || 0;
    const successRate = totalRuns > 0 ? completed / totalRuns : 0.85;

    return {
      agent,
      specializedRole,
      domain,
      tokens,
      capabilityTags: tags,
      isCatalogBuiltIn: BUILTIN_CATALOG_PREFIXES.has(agent.id),
      successRate,
    };
  });
}

export function stripCheckpointAndPastedNoise(instruction: string): string {
  let clean = String(instruction || '');
  // Remove appended checkpoint resume payloads so resumed runs never inflate complexity
  const resumeIdx = clean.indexOf('[REANUDACIÓN DESDE CHECKPOINT');
  if (resumeIdx >= 0) {
    clean = clean.slice(0, resumeIdx);
  }
  // Drop verbose stack trace lines & raw fenced code blocks when counting natural-language scope
  clean = clean.replace(/```[\s\S]*?```/g, ' [code] ');
  clean = clean
    .split(/\r?\n/)
    .filter(
      (line) =>
        !/^\s*(?:at\s+\S+\s*\(|Trace:|Stack:|Caused by:|Origen:|https?:\/\/esm\.sh\/|https?:\/\/cdn\.)/i.test(
          line
        )
    )
    .join('\n');
  return clean.trim() || String(instruction || '').trim();
}

export function hasNonNegatedPattern(text: string, pattern: RegExp): boolean {
  const source = String(text || '');
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const rx = new RegExp(pattern.source, flags);
  const negationRx =
    /\b(?:no|sin|ni|nor|evita|evitar|nunca|jam[aá]s|tampoco|ning[uú]n|ninguna|prohibido|not|don'?t|do\s+not|never|without|avoid|stop|skip)\b(?:\s+\w+){0,6}\s*$/i;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(source)) !== null) {
    const start = match.index;
    const windowStart = Math.max(0, start - 70);
    // Stop prefix window at sentence/clause boundary so an earlier sentence's negation doesn't leak
    const rawPrefix = source.slice(windowStart, start);
    const clauseParts = rawPrefix.split(/[.!?;:\n]+/);
    const localClause = clauseParts[clauseParts.length - 1] || '';
    if (!negationRx.test(localClause)) {
      return true;
    }
    if (match[0].length === 0) rx.lastIndex += 1;
  }
  return false;
}

function hasRealErrorEvidence(text: string, pattern: RegExp): boolean {
  const source = String(text || '');
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const rx = new RegExp(pattern.source, flags);
  const negationRx =
    /\b(?:no\s+se\s+(?:encontr|detect|hall|registr|produc)\w*|sin\s+(?:errores?|fallos?|vulnerabilidades?|secretos?|fugas?|problemas?|riesgos?)|0\s+(?:errores?|fallos?|vulnerabilidades?|secretos?)|ning[uú]n\s+(?:error|fallo|secreto|riesgo)|ninguna\s+vulnerabilidad|libre\s+de|no\s+(?:hay|existen?)|clean|passed|zero\s+issues|no\s+issues|no\s+errors|no\s+vulnerabilities)\b/i;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(source)) !== null) {
    const start = match.index;
    const lineStart = source.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = source.indexOf('\n', start);
    const line = source.slice(lineStart, lineEndIdx >= 0 ? lineEndIdx : source.length);
    if (!negationRx.test(line)) {
      return true;
    }
    if (match[0].length === 0) rx.lastIndex += 1;
  }
  return false;
}

export function analyzeAutonomousRequest(
  instruction: string,
  options: {
    workspaceFiles?: string[];
    allowWorkspaceWrite?: boolean;
    hasAttachments?: boolean;
    hasDocuments?: boolean;
    incrementalMode?: boolean;
    incrementalScope?: 'single_file' | 'multi_file' | 'architectural';
    affectedFiles?: string[];
    hasExistingProject?: boolean;
    /** Fase 14.5: modo elegido por el usuario en Chat Global. */
    runMode?: GlobalRunMode;
  } = {}
): RequestDomainAnalysis {
  const clean = stripCheckpointAndPastedNoise(instruction);
  const lower = clean.toLowerCase();
  const promptTokens = tokenizeKeywords(clean);
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  // Fase 14.5: el modo explícito manda; en Auto un workspace vacío es
  // greenfield y nunca reparación. En Auto con código se conserva la
  // clasificación histórica (preguntas, auditorías, etc.).
  const modeResolution = resolveRunMode({
    requested: options.runMode,
    instruction: clean,
    workspaceFiles: options.workspaceFiles,
  });
  const modeOverride: EffectiveRunMode | undefined =
    shouldOverrideClassification(modeResolution)
      ? modeResolution.effective
      : undefined;

  const detectedDomains = new Set<string>();
  const domainPatterns: Array<[string, RegExp]> = [
    ['frontend', /(frontend|react|react-router|browserrouter|routerprovider|usecontext|usenavigate|uselocation|useparams|useroutes|vue|svelte|angular|html|css|tailwind|\bdom\b|interfaz|panel\s+administrativo|dashboard|landing|p[aá]gina web|sitio web|aplicaci[oó]n\s+web|web\s*app|\bspa\b|3d|three\.?js|webgl|canvas|shader|glsl|jsx|tsx)/i],
    ['ui_ux', /(\bui\b|\bux\b|dise[nñ]o|visual|est[eé]tic|paleta|tipograf|layout|accesibilidad|animaci|interactivo|responsiv)/i],
    ['backend', /(backend|servidor|server|express|node\.?js|python|fastapi|django|autenticaci|\bauth\b|jwt|oauth|sesion|sesi[oó]n|rbac|cola|worker|microservicio)/i],
    ['api', /(api|rest|graphql|endpoint|webhook|sse|streaming|websocket|contrato|http)/i],
    ['database', /(base de datos|database|\bdb\b|sql|postgres|postgresql|mysql|sqlite|mariadb|mongodb|prisma|drizzle|migraci|tabla|esquema|modelo de datos|estudiantes|profesores|cursos|matr[ií]culas|calificaciones|inventario|facturaci[oó]n|\bcrud\b)/i],
    ['architecture', /(arquitectura|dise[nñ]o de sistema|modular|escalab|enterprise|empresarial|multi-?tenant)/i],
    ['system_architecture', /(distribuido|resiliencia|tolerancia|observabilidad|alta disponibilidad|enterprise|empresarial|multi-?tenant|escalab)/i],
    ['planning', /(plan|hoja de ruta|fases|roadmap)/i],
    ['requirements', /(requisito|analiza|an[aá]lisis|compara|ventajas|desventajas|diferencia|caso|criterio)/i],
    ['research', /(investiga|compara|fuentes|estado del arte|documentaci[oó]n|referencia|benchmark)/i],
    ['devops', /(devops|docker|ci\/cd|deploy|despliegue|vite|infraestructura|monorepo)/i],
    ['mobile', /(m[oó]vil|mobile|pwa|\bios\b|android|t[aá]ctil|viewport)/i],
    ['creative', /(creativ|marca|branding|narrativa|concepto|hero|estudio creativo|portafolio|banner|ilustraci|imagen)/i],
    ['code_review', /(revisa|review|audita|calidad|refactor|mantenibilidad)/i],
    ['qa', /(qa|calidad|end-to-end|e2e|regresi[oó]n|validaci[oó]n|criterio)/i],
    ['testing', /(test|tests|prueba|pruebas|vitest|jest|pytest|tdd|unitari|integraci[oó]n|cobertura)/i],
    ['build_fix', /(error de compilaci|error en tiempo de ejecuci[oó]n|typeerror|referenceerror|syntaxerror|usecontext\s*\(.*\)\s*is\s*null|invalid hook call|failed to resolve import|element type is invalid|\btsc\b|typescript\s+(?:error|fail)|error\s+ts\d{4}|ts\d{4}:|error\s+de\s+typescript|falla el build|no compila|arregla|corrige|repara|fix|bug|rot[oa]|is null|undefined|syntax error|unexpected|cannot read|no carga|no funciona|no renderiza|live preview|esm\.sh\/react-router)/i],
    ['refactoring', /(refactor|reestructura|simplifica|duplicad|limpia el c[oó]digo|deuda t[eé]cnica)/i],
    ['performance', /(rendimiento|performance|optimiza|latencia|velocidad|fps|memoria|bundle|shader|webgl|three\.?js)/i],
    ['security', /(seguridad|security|auditor|vulnerabilidad|owasp|hardening|cifrado|protecci[oó]n)/i],
    ['appsec', /(xss|ssrf|csrf|sql injection|inyecci[oó]n|owasp|sanitiz|traversal|appsec|seguridad)/i],
    ['dependencies', /(dependencias|package\.json|npm|paquetes|librer[ií]as|vulnerabilidades de paquetes)/i],
    ['secrets', /(secretos|secrets|api key|token|credencial|\.env|contrase[nñ]a|password|fuga)/i],
    ['permissions', /(permisos|rbac|roles|privilegio|autorizaci[oó]n|multi-?tenant)/i],
    ['documentation', /(documenta|documentaci[oó]n|readme|gu[ií]a|manual|openapi|swagger)/i],
    ['learning', /(aprendizaje|patrones|lecciones|mejora continua|retrospectiva)/i],
    ['evaluation', /(evalua|evaluaci[oó]n|m[eé]tricas|benchmark|comparativa|precision)/i],
    ['context', /(contexto|dependencias del repo|grafo|repositorio completo|archivos del proyecto)/i],
    ['routing', /(routing|proveedores|modelos|costos|cuotas|multi-modelo)/i],
    ['supervisor', /(coordina|supervisa|consenso)/i],
    ['3d', /(\b3d\b|three\.?js|webgl|glsl|shader|raymarch|escena 3d|modelo 3d|babylon)/i],
    ['accessibility', /(accesibilidad|a11y|wcag|\baria\b|contraste|lector de pantalla)/i],
    ['observability', /(observabilidad|trazas|tracing|opentelemetry|alertas|slo|monitoreo)/i],
    ['reliability', /(\bsre\b|alta disponibilidad|failover|recuperaci[oó]n ante fallos)/i],
    ['data_engineering', /(\betl\b|ingesta de datos|data pipeline|warehouse|streaming de datos)/i],
    ['integration', /(integraci[oó]n externa|webhook|terceros|erp|crm|pasarela de pago|stripe)/i],
    ['e2e', /(\be2e\b|playwright|cypress|pruebas de navegador)/i],
    ['release', /(release|versionado|semver|changelog)/i],
  ];

  for (const [domainName, rx] of domainPatterns) {
    if (hasNonNegatedPattern(lower, rx)) detectedDomains.add(domainName);
  }
  if (hasNonNegatedPattern(lower, /(todos los agentes|equipo completo|(?:32|40) agentes)/i)) {
    detectedDomains.add('supervisor');
  }

  // Augment detected domains from active workspace file types or localized affected files
  const wsFiles = options.workspaceFiles || [];
  const affectedFiles = options.affectedFiles || [];
  const domainCheckFiles = affectedFiles.length > 0 ? affectedFiles : wsFiles;
  if (domainCheckFiles.some((f) => /\.(tsx|jsx|html|css|scss)$/i.test(f))) {
    if (affectedFiles.length > 0 || /proyecto|archivo|workspace|c[oó]digo|bot[oó]n|sidebar|dise[nñ]o|interfaz/i.test(lower)) {
      detectedDomains.add('frontend');
    }
  }
  if (domainCheckFiles.some((f) => /(?:^|\/)(?:server|routes|api|controller|prisma|schema|sql)/i.test(f))) {
    if (affectedFiles.length > 0 || /proyecto|archivo|workspace|c[oó]digo|audita|api|endpoint|servidor/i.test(lower)) {
      detectedDomains.add('backend');
    }
  }

  const isFromScratchBuild =
    /(?:crea|construye|desarrolla|genera|build|create|develop)\s+(?:desde\s+cero|from\s+scratch|una?\s+(?:nueva?|nuev[oa])\s+(?:app|aplicaci[oó]n|plataforma|sistema|p[aá]gina|sitio|dashboard|portal|juego))/i.test(
      lower
    );
  const isRepairRequest =
    modeOverride !== 'create' &&
    modeOverride !== 'continue' &&
    !modeResolution.greenfield &&
    !isFromScratchBuild &&
    (detectedDomains.has('build_fix') || Boolean(options.incrementalMode)) &&
    /(arregla|corrige|repara|soluciona|fix|bug|error|falla|typeerror|referenceerror|syntaxerror|usecontext|invalid hook|no\s+compila|no\s+carga|no\s+funciona|no\s+responde|no\s+guarda|no\s+elimina|no\s+borra|is\s+null|syntax|unexpected|undefined|broken|rot[oa]|sidebar|bot[oó]n|ts\d{4})/i.test(
      lower
    );
  const mentionsSpecificFile =
    /\b[\w./-]+\.(?:tsx?|jsx?|mjs|cjs|css|scss|html?|json|py|rs|go)\b/i.test(clean);

  // Fase 11: tener escritura habilitada NO es intención de construir. Solo el
  // verbo explícito de la instrucción clasifica la tarea; allowWorkspaceWrite
  // es un permiso, no una señal de alcance.
  const buildIntent =
    /(crea|construye|desarrolla|dise[nñ]a|implementa|programa|genera|refactor|arregla|corrige|repara|migra|integra|modifica|actualiza|cambia|ajusta|a[nñ]ade|agrega|elimina|borra)/i.test(
      lower
    );
  const explicitFullstackRequest = hasNonNegatedPattern(lower, /full-?stack/i);
  // Fase 14.1: trabajo cruzado explícito front + back en un proyecto
  // existente («el backend filtra y el frontend muestra un buscador»).
  // Antes el modo incremental apagaba la señal fullstack y reclutaba un
  // solo backend que también escribía el frontend. Exige mención de ambas
  // capas o archivos afectados en ambas, para no inflar tareas de una capa.
  const mentionsFrontendLayer =
    /(frontend|interfaz|buscador|bot[oó]n|pantalla|vista|componente|react|tsx|jsx|ui\b)/i.test(lower) ||
    affectedFiles.some((f) => /\.(?:tsx|jsx|css|scss|html)$/i.test(f));
  const mentionsBackendLayer =
    /(backend|servidor|endpoint|api\b|ruta|controller|servicio)/i.test(lower) ||
    affectedFiles.some((f) => /(?:^|\/)(?:server|api|routes?|controllers?|backend|middleware)/i.test(f));
  // Fase 14.2: en reparación la acción cruzada suele venir con verbos de
  // conexión («Conecta el buscador con el backend: el frontend debe pedir…
  // y el backend debe verificar…»), que no están en la lista de buildIntent
  // de construcción. La corrida real del 2026-12-28 se clasificó reparación
  // y reclutó 1 solo backend por eso. La señal cruzada acepta también esos
  // verbos, pero solo cuando hay trabajo real sobre el proyecto (modo
  // incremental, escritura habilitada o intención de construir): una
  // pregunta de cómo se conecta algo no recluta constructores.
  const crossLayerAction =
    buildIntent ||
    /(conecta|conectar|enlaza|vincula|sincroniza|cablea|une\s+el|une\s+la|wire|connect|hook\s*up|debe\s+(?:pedir|usar|llamar|consultar|verificar|filtrar|mostrar|enviar|recibir)|verifica\s+que|comprueba\s+que|haz\s+que)/i.test(
      lower
    );
  // Fase 14.3: «Solo frontend: … No toques archivos del backend» reclutó
  // también Backend porque mencionar «backend» activaba la señal cruzada.
  // Una limitación explícita de capa manda sobre la señal cruzada.
  const layerRestriction = detectLayerRestriction(clean);
  const crossLayerFeature =
    !hasLayerRestriction(layerRestriction) &&
    crossLayerAction &&
    (buildIntent || Boolean(options.incrementalMode) || Boolean(options.allowWorkspaceWrite)) &&
    detectedDomains.has('frontend') &&
    (detectedDomains.has('backend') || detectedDomains.has('api')) &&
    mentionsFrontendLayer &&
    mentionsBackendLayer;
  // Fullstack exige capas reales en una construcción: frontend + backend, o
  // petición explícita. Backend+API o backend+BD solos son un servicio, y
  // mencionar login/dashboard en un arreglo no convierte nada en fullstack.
  const fullstackSignals =
    !isRepairRequest &&
    (modeOverride === 'create' || modeOverride === 'continue' || !options.incrementalMode) &&
    (explicitFullstackRequest ||
      (buildIntent && detectedDomains.has('frontend') && detectedDomains.has('backend')));
  const explicitAllAgents = hasNonNegatedPattern(
    lower,
    /(todos los agentes|(?:32|40) agentes|equipo completo|all agents|every agent)/i
  );
  const explicitEnterpriseSignals =
    explicitAllAgents ||
    hasNonNegatedPattern(
      lower,
      /(enterprise|empresarial|multi-?tenant|ecosistema|auditor[ií]a integral|arquitectura completa)/i
    );
  const app3dSignals =
    buildIntent &&
    !isRepairRequest &&
    !options.incrementalMode &&
    !explicitEnterpriseSignals &&
    detectedDomains.has('3d') &&
    /(app|aplicaci[oó]n|escena|juego|experiencia|viewer|visor|editor|mundo|simulador|estudio|sitio|web)/i.test(lower);
  const softwareToolSignals =
    buildIntent &&
    !isRepairRequest &&
    !options.incrementalMode &&
    !explicitEnterpriseSignals &&
    !app3dSignals &&
    !detectedDomains.has('frontend') &&
    !fullstackSignals &&
    /(herramienta|cli\b|librer[ií]a|biblioteca|motor|engine|pipeline|procesamiento|procesador|parser|algoritmo|transformaci[oó]n|agregaci[oó]n|automatiz|script|utilidad|sdk|servicio|api|backend)/i.test(lower);
  // Fase 11: una instrucción larga o técnica no escala sola a enterprise.
  // Hacen falta señales explícitas de plataforma amplia o muchos dominios
  // independientes de verdad en una construcción.
  const enterpriseSignals =
    explicitEnterpriseSignals ||
    (!isRepairRequest &&
      !options.incrementalMode &&
      !softwareToolSignals &&
      !app3dSignals &&
      !fullstackSignals &&
      // Enumerar muchas capas reales (auditoría/construcción amplia) sí es
      // evidencia; la longitud sola, no.
      (detectedDomains.size >= 10 ||
        (buildIntent && detectedDomains.size >= 8) ||
        // Fase 14.5: 8+ módulos con capas reales es plataforma amplia,
        // no «simple» ni reparación de 2 agentes.
        ((modeOverride === 'create' || modeOverride === 'continue') &&
          modeResolution.scope.moduleCount >= 8 &&
          modeResolution.scope.hasFrontend &&
          modeResolution.scope.hasBackend)));

  const isSimpleQuestion =
    !buildIntent &&
    !options.hasAttachments &&
    !options.hasDocuments &&
    wordCount <= 22 &&
    detectedDomains.size <= 2 &&
    /(\?|qu[eé]\s+es|cu[aá]l\s+es|diferencia\s+entre|explica|por\s+qu[eé]|c[oó]mo\s+funciona|resume|traduce|define|hola|buenos\s+d[ií]as|qu[eé]\s+tal)/i.test(
      lower
    );

  const isSpecificTechnical =
    !isSimpleQuestion &&
    !options.incrementalMode &&
    !explicitEnterpriseSignals &&
    !app3dSignals &&
    !fullstackSignals &&
    !options.hasAttachments &&
    !options.hasDocuments &&
    wordCount <= 24 &&
    detectedDomains.size >= 1 &&
    detectedDomains.size <= 2 &&
    !/(completa|completo|full-?stack|plataforma|auditor[ií]a|desde cero|m[oó]dulo|sistema de|moderna|avanzad[oa]|gesti[oó]n|dashboard|tailwind|\bvite\b)/i.test(lower) &&
    /(c[oó]mo|optimiza|consulta|regex|funci[oó]n|hook|endpoint|error|corrige|repara|arregla|explica|ejemplo|diferencia|snippet|tipado|type)/i.test(lower);

  const isSmallSingleFileRepair =
    isRepairRequest &&
    !explicitEnterpriseSignals &&
    options.incrementalScope !== 'multi_file' &&
    options.incrementalScope !== 'architectural' &&
    (!fullstackSignals || options.incrementalScope === 'single_file') &&
    wordCount <= 55 &&
    (options.incrementalScope === 'single_file' || mentionsSpecificFile || detectedDomains.size <= 3);

  let requestKind: RequestKind = 'focused_analysis';
  let complexityLevel: 'simple' | 'moderate' | 'complex' = 'moderate';

  if (modeOverride === 'fix') {
    // Fase 14.5: «Arreglar / Corregir» explícito = pocos agentes, edits
    // puntuales y guardas de alcance mínimo, aunque el prompt enumere capas.
    requestKind = 'bugfix_build';
    complexityLevel =
      options.incrementalScope === 'architectural'
        ? 'complex'
        : options.incrementalScope === 'multi_file' || crossLayerFeature
          ? 'moderate'
          : 'simple';
  } else if (modeOverride === 'create' || modeOverride === 'continue') {
    // Fase 14.5: crear/continuar manda sobre «corrige» y sobre el modo
    // incremental inferido por tener un proyecto seleccionado vacío.
    if (enterpriseSignals) {
      requestKind = 'enterprise_platform';
      complexityLevel = 'complex';
    } else if (fullstackSignals || (modeResolution.scope.hasFrontend && modeResolution.scope.hasBackend)) {
      requestKind = 'fullstack_app';
      complexityLevel = modeResolution.scope.complexity === 'simple' ? 'moderate' : modeResolution.scope.complexity;
    } else if (app3dSignals) {
      requestKind = 'app_3d';
      complexityLevel = 'complex';
    } else if (modeResolution.scope.hasFrontend || detectedDomains.has('frontend')) {
      requestKind = 'web_page';
      complexityLevel = modeResolution.scope.complexity;
    } else {
      requestKind = 'software_tool';
      complexityLevel = modeResolution.scope.complexity;
    }
  } else if (options.incrementalMode && !isSimpleQuestion && !explicitEnterpriseSignals) {
    requestKind = 'bugfix_build';
    complexityLevel =
      options.incrementalScope === 'architectural'
        ? 'complex'
        : options.incrementalScope === 'multi_file'
          ? 'moderate'
          : 'simple';
  } else if (isSimpleQuestion) {
    requestKind = 'simple_question';
    complexityLevel = 'simple';
  } else if (isSmallSingleFileRepair) {
    requestKind = 'bugfix_build';
    complexityLevel = 'simple';
  } else if (isSpecificTechnical) {
    requestKind = 'specific_technical';
    complexityLevel = 'simple';
  } else if (enterpriseSignals) {
    requestKind = 'enterprise_platform';
    complexityLevel = 'complex';
  } else if (
    (detectedDomains.has('security') || detectedDomains.has('appsec') || detectedDomains.has('secrets')) &&
    // Fase 11: auditoría exige pedir auditoría/revisión; mencionar auth o
    // seguridad en una reparación o construcción no recluta auditores.
    /(audita|auditor[ií]a|pentest|revisi[oó]n de seguridad|revisa la seguridad|security audit)/i.test(lower) &&
    !fullstackSignals
  ) {
    requestKind = 'security_audit';
    complexityLevel = 'complex';
  } else if (app3dSignals) {
    requestKind = 'app_3d';
    complexityLevel = 'complex';
  } else if (detectedDomains.has('build_fix') && isRepairRequest && !fullstackSignals) {
    requestKind = 'bugfix_build';
    complexityLevel = detectedDomains.size >= 4 && wordCount >= 40 ? 'complex' : 'moderate';
  } else if (fullstackSignals) {
    requestKind = 'fullstack_app';
    complexityLevel = 'complex';
  } else if (
    buildIntent &&
    (detectedDomains.has('frontend') || detectedDomains.has('ui_ux') || detectedDomains.has('creative'))
  ) {
    requestKind = 'web_page';
    complexityLevel = wordCount >= 24 || detectedDomains.size >= 3 ? 'complex' : 'moderate';
  } else if (softwareToolSignals) {
    requestKind = 'software_tool';
    complexityLevel = wordCount >= 20 || detectedDomains.size >= 3 ? 'complex' : 'moderate';
  } else if (
    !buildIntent &&
    (detectedDomains.has('research') || options.hasAttachments || options.hasDocuments)
  ) {
    requestKind = 'research_docs';
    complexityLevel = wordCount >= 25 ? 'complex' : 'moderate';
  } else if (wordCount >= 45 && detectedDomains.size >= 4) {
    complexityLevel = 'complex';
  }

  // Fase 14.5: piso de complejidad por módulos/capas pedidos.
  if (modeResolution.scope.complexity === 'complex' && complexityLevel === 'simple') {
    complexityLevel = 'complex';
  }

  const wantsVisualAssets =
    /(imagen|ilustraci[oó]n|logo|banner|mockup|hero|portada|icono|asset visual)/i.test(lower);

  const rationale = `${modeResolution.detectionLabel}. ` +
    (requestKind === 'simple_question'
      ? 'Consulta directa y acotada: se selecciona el único especialista más adecuado sin activar agentes innecesarios.'
      : requestKind === 'specific_technical'
        ? `Consulta o ajuste técnico específico (${Array.from(detectedDomains).join(', ') || 'técnico'}): se asignan 1–2 especialistas focalizados sin sobrecargar el equipo.`
        : requestKind === 'app_3d'
          ? `Aplicación 3D/WebGL detectada (${Array.from(detectedDomains).join(', ')}): equipo acotado de 3–4: frontend/3D, dirección visual y un verificador/rendimiento.`
          : requestKind === 'web_page'
            ? `Proyecto web/visual detectado (${Array.from(detectedDomains).join(', ') || 'UI/Frontend'}): equipo acotado de 2–3: frontend, un verificador y, solo con evidencia, diseño o arquitectura.`
            : requestKind === 'software_tool'
              ? `Herramienta de software / lógica y procesamiento detectada (${Array.from(detectedDomains).join(', ') || 'lógica/tests'}): equipo acotado de 2–3: implementación, un verificador y, solo con evidencia, arquitectura.`
              : requestKind === 'fullstack_app'
                ? `Aplicación full-stack detectada (${Array.from(detectedDomains).join(', ')}): equipo acotado de 3–5, uno por capa real más un verificador, sin duplicados.`
                : requestKind === 'enterprise_platform'
                  ? `Proyecto complejo/empresarial multi-dominio (${detectedDomains.size} dominios): equipo acotado de 6–8 por capas con evidencia; equipo completo solo si se pide explícitamente.`
                  : requestKind === 'security_audit'
                    ? 'Auditoría técnica y de seguridad: auditor principal más revisión y solo las superficies pedidas, máximo 4.'
                    : requestKind === 'bugfix_build'
                      ? crossLayerFeature
                        ? 'Reparación front+back: un constructor por capa (Backend + Frontend) con dueños de archivos separados, sin auditores por menciones incidentales.'
                        : hasLayerRestriction(layerRestriction)
                          ? `Alcance limitado por la tarea a solo ${layerRestriction.onlyLayer}: un constructor de esa capa, sin reclutar la otra (Fase 14.3).`
                          : 'Diagnóstico y reparación técnica: 1–3 especialistas de la capa afectada, sin auditores por menciones incidentales.'
                      : 'Análisis multi-especialidad adaptado dinámicamente a los dominios de la solicitud.');

  return {
    complexityLevel,
    requestKind,
    detectedDomains: Array.from(detectedDomains),
    crossLayerFeature,
    layerRestriction,
    runMode: modeResolution.effective,
    greenfield: modeResolution.greenfield,
    moduleCount: modeResolution.scope.moduleCount,
    detectionLabel: modeResolution.detectionLabel,
    promptTokens,
    wantsVisualAssets,
    wantsWorkspaceCode: buildIntent || Boolean(options.allowWorkspaceWrite && mentionsSpecificFile),
    wantsFullEnterpriseTeam: requestKind === 'enterprise_platform',
    rationale,
  };
}

/**
 * Olas base (Fase 36 · contrato congelado antes de escribir):
 * 0 fundación/contexto/arquitectura (DevOps/fundación queda en ola 0),
 * 1 sub-ola de contrato + diseño (API firma el contrato; el Diseñador
 *   cierra tokens/estilos antes de Frontend),
 * 2 implementación paralela contra el contrato (Backend/Frontend/
 *   Mobile/Integration/DB),
 * 3 revisión/QA, 4 auditoría de seguridad, 5 documentación/cierre.
 * Antes API, DevOps, Diseñador y las capas consumidoras compartían la
 * ola 1: cada capa inventaba su contrato sobre la marcha.
 */
export function getBaseWaveTier(agent: AgentProfile): number {
  const spec = String(agent.specializedRole || agent.role || '').toLowerCase();
  // Sub-ola previa a Frontend: el Diseñador cierra tokens/estilos primero
  // (su specializedRole es frontend_developer; manda el rol designer).
  if (isDesignerAgent(agent)) return 1;
  if (
    spec === 'context_manager' ||
    spec === 'research_agent' ||
    spec === 'requirements_analyst' ||
    spec === 'technical_planner' ||
    spec === 'software_architect' ||
    spec === 'system_architect' ||
    spec === 'principal_engineer' ||
    spec === 'model_routing_specialist' ||
    spec === 'devops_engineer' ||
    agent.role === 'architect' ||
    agent.role === 'researcher' ||
    agent.role === 'analyst' ||
    agent.role === 'creative'
  ) {
    // Rol analyst/documenter genérico no arrastra a revisión/evaluación
    // a la ola 0: su especialidad manda.
    if (spec === 'performance_analyst') return 3;
    if (spec === 'evaluation_agent') return 5;
    return 0;
  }
  // Sub-ola de contrato tras arquitectura: API firma el artefacto único
  // antes de que las capas consumidoras escriban contra él.
  if (spec === 'api_developer') return 1;
  if (
    spec === 'build_fixer' ||
    spec === 'code_reviewer' ||
    spec === 'qa_engineer' ||
    spec === 'testing_specialist' ||
    spec === 'performance_analyst' ||
    // Fase 37: seguridad en la misma ola que QA, tras implementación
    // (antes ola 4: hallazgo crítico sin vuelta de reparación).
    spec === 'appsec_auditor' ||
    spec === 'security_engineer' ||
    spec === 'secrets_auditor' ||
    spec === 'dependency_auditor' ||
    spec === 'permission_auditor' ||
    spec === 'accessibility_auditor' ||
    spec === 'e2e_automation_engineer'
  ) {
    return 3;
  }
  // Implementación paralela contra el contrato congelado.
  if (
    spec === 'database_engineer' ||
    spec === 'backend_developer' ||
    spec === 'frontend_developer' ||
    spec === 'mobile_developer' ||
    spec === 'fullstack_developer' ||
    spec === 'integration_specialist' ||
    spec === 'refactoring_specialist' ||
    agent.role === 'developer'
  ) {
    return 2;
  }
  if (
    spec === 'security_engineer' ||
    spec === 'appsec_auditor' ||
    spec === 'secrets_auditor' ||
    spec === 'dependency_auditor' ||
    spec === 'permission_auditor' ||
    agent.role === 'auditor'
  ) {
    if (spec === 'agent_supervisor') return 5;
    return 3; // Fase 37: auditoría junto a QA, no después
  }
  if (
    spec === 'documentation_agent' ||
    spec === 'learning_agent' ||
    spec === 'evaluation_agent' ||
    spec === 'agent_supervisor' ||
    agent.role === 'documenter'
  ) {
    return 5;
  }
  return 2;
}

const WAVE_FOCUS_LABELS: Record<number, string> = {
  0: 'Fundación, Contexto, Requisitos, Investigación y Arquitectura',
  1: 'Contrato congelado (firma API) + Diseño (tokens/estilos cerrados)',
  2: 'Implementación Paralela contra el contrato (Backend/DB + Frontend/Mobile/Integration)',
  3: 'Barrera de calidad: Revisión, QA, Testing, E2E y Seguridad en paralelo',
  4: 'Barrera de calidad: Revisión, QA, Testing, E2E y Seguridad en paralelo',
  5: 'Documentación, Evaluación, Aprendizaje y Supervisión Final',
};

const NON_BLOCKING_SPECIALIZED_ROLES = new Set<string>([
  'performance_analyst',
  'evaluation_agent',
  'learning_agent',
  'documentation_agent',
  'model_routing_specialist',
  'research_agent',
  'creative',
]);

export function validateDagAcyclic(
  dependencies: Record<string, string[]>
): { valid: boolean; cycleNodes: string[] } {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const cycleNodes = new Set<string>();

  const dfs = (node: string) => {
    if (visited.has(node)) return;
    if (visiting.has(node)) {
      cycleNodes.add(node);
      return;
    }
    visiting.add(node);
    for (const dep of dependencies[node] || []) {
      dfs(dep);
    }
    visiting.delete(node);
    visited.add(node);
  };

  for (const node of Object.keys(dependencies)) {
    dfs(node);
  }
  return { valid: cycleNodes.size === 0, cycleNodes: Array.from(cycleNodes) };
}

export interface TopologicalWavesResult {
  waves: ExecutionWavePlan[];
  waveByAgentId: Map<string, number>;
  dependencies: Record<string, string[]>;
  criticalDependencies: Record<string, string[]>;
  optionalDependencies: Record<string, string[]>;
  dagValidated: boolean;
  dagCycleWarnings: string[];
  /** Fase 37: árbitro determinista al inicio (Supervisor en código). */
  arbiterIssues: ArbiterIssue[];
}

export function buildMultiWaveExecutionDag(
  agents: AgentProfile[],
  explicitDependencies: Record<string, string[]> = {},
  options: { parallelMode?: boolean; allowWorkspaceWrite?: boolean } = {}
): TopologicalWavesResult {
  const selectedIds = new Set(agents.map((a) => a.id));
  const byId = new Map(agents.map((a) => [a.id, a]));
  const rawTier = new Map<string, number>();

  for (const agent of agents) {
    if (options.parallelMode) {
      // In pure parallel mode, only delay agents that have explicit dependencies or write/audit safety ordering
      const hasExplicitDeps = (explicitDependencies[agent.id] || []).some(
        (d) => d !== agent.id && selectedIds.has(d)
      );
      if (hasExplicitDeps) {
        rawTier.set(agent.id, 1);
      } else if (
        options.allowWorkspaceWrite &&
        agent.role === 'auditor' &&
        agents.some((other) => other.role === 'developer' || other.role === 'designer')
      ) {
        rawTier.set(agent.id, 1);
      } else {
        rawTier.set(agent.id, 0);
      }
    } else {
      rawTier.set(agent.id, getBaseWaveTier(agent));
    }
  }

  // Respect explicit dependencies without creating cycles
  const dependencies: Record<string, string[]> = {};
  for (const agent of agents) {
    const cleanExplicit = (explicitDependencies[agent.id] || []).filter(
      (depId) => depId !== agent.id && selectedIds.has(depId)
    );
    dependencies[agent.id] = Array.from(new Set(cleanExplicit));
  }

  // Fase 36 · dependencias semánticas del contrato congelado: Frontend,
  // Backend, Mobile e Integration dependen del firmante (API si está,
  // si no Arquitecto) y Frontend espera además al Diseñador (tokens/
  // estilos cerrados primero). Son dependencias críticas: el scheduler
  // no despacha al consumidor hasta que el firmante termina. En modo
  // paralelo explícito el usuario pidió paralelismo: no se imponen
  // (la guarda de escritura del artefacto sigue aplicando).
  if (!options.parallelMode) {
    const signer = agents
      .filter((a) => contractSignerRank(a) !== null)
      .sort(
        (a, b) => (contractSignerRank(a) ?? 99) - (contractSignerRank(b) ?? 99)
      )[0];
    const designer = agents.find((a) => isDesignerAgent(a));
    const addDep = (agentId: string, depId: string | undefined) => {
      if (!depId || depId === agentId) return;
      if (!dependencies[agentId].includes(depId)) {
        dependencies[agentId].push(depId);
      }
    };
    for (const agent of agents) {
      if (signer && isContractConsumer(agent)) addDep(agent.id, signer.id);
      if (designer && isFrontendConsumer(agent)) addDep(agent.id, designer.id);
    }
  }

  // Iterative relaxation so dependent agents sit strictly in a later wave than their prerequisites
  const maxIterations = Math.min(agents.length + 2, 12);
  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;
    for (const agent of agents) {
      const myTier = rawTier.get(agent.id) || 0;
      for (const depId of dependencies[agent.id] || []) {
        const depTier = rawTier.get(depId) || 0;
        if (myTier <= depTier) {
          rawTier.set(agent.id, Math.min(8, depTier + 1));
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Compact sparse tiers into sequential waves 0..K
  const distinctTiers = Array.from(new Set(rawTier.values())).sort((a, b) => a - b);
  const compactIndexByTier = new Map<number, number>();
  distinctTiers.forEach((tier, idx) => compactIndexByTier.set(tier, idx));

  const waveBuckets = new Map<number, string[]>();
  const waveByAgentId = new Map<string, number>();

  for (const agent of agents) {
    const raw = rawTier.get(agent.id) || 0;
    const waveIdx = compactIndexByTier.get(raw) ?? 0;
    waveByAgentId.set(agent.id, waveIdx);
    const list = waveBuckets.get(waveIdx) || [];
    list.push(agent.id);
    waveBuckets.set(waveIdx, list);
  }

  // Populate lean topological dependencies strictly to direct prior wave(s) so agents are never stalled by unrelated peers
  if (!options.parallelMode) {
    for (const agent of agents) {
      const myWave = waveByAgentId.get(agent.id) ?? 0;
      if (myWave === 0 || (dependencies[agent.id] || []).length > 0) continue;
      const directUpstream: string[] = [];
      for (const prevAgent of agents) {
        const prevWave = waveByAgentId.get(prevAgent.id) ?? 0;
        if (prevWave === myWave - 1) {
          directUpstream.push(prevAgent.id);
        }
      }
      if (directUpstream.length === 0) {
        for (const prevAgent of agents) {
          if ((waveByAgentId.get(prevAgent.id) ?? 0) < myWave) {
            directUpstream.push(prevAgent.id);
          }
        }
      }
      // Semantic domain-affinity upstream selection so agents depend only on relevant prior-wave specialists
      const mySpec = String(agent.specializedRole || agent.role || '').toLowerCase();
      const myDomain = agent.domain || 'development';
      const maxDeps = myWave === 1 ? 2 : 4;
      const rankedUpstream = directUpstream
        .map((upId) => {
          const up = byId.get(upId);
          if (!up) return { id: upId, weight: 0 };
          const upSpec = String(up.specializedRole || up.role || '').toLowerCase();
          const upDomain = up.domain || 'development';
          let weight = 0;
          if (upDomain === myDomain) weight += 4;
          if (
            myWave === 1 &&
            (upSpec === 'software_architect' ||
              upSpec === 'system_architect' ||
              upSpec === 'technical_planner' ||
              upSpec === 'principal_engineer')
          ) {
            weight += 5;
          }
          if (mySpec === 'appsec_auditor' || mySpec === 'security_engineer' || mySpec === 'permission_auditor') {
            if (['backend_developer', 'api_developer', 'fullstack_developer', 'database_engineer', 'integration_specialist'].includes(upSpec)) {
              weight += 4;
            }
          }
          if (mySpec === 'qa_engineer' || mySpec === 'accessibility_auditor' || mySpec === 'e2e_automation_engineer') {
            if (['frontend_developer', 'fullstack_developer', 'mobile_developer'].includes(upSpec) || up.role === 'designer') {
              weight += 4;
            }
          }
          if (mySpec === 'build_fixer') {
            if (['frontend_developer', 'backend_developer', 'api_developer', 'fullstack_developer', 'devops_engineer', 'database_engineer'].includes(upSpec)) {
              weight += 5;
            }
          }
          if (mySpec === 'testing_specialist' || mySpec === 'code_reviewer') {
            if (['backend_developer', 'frontend_developer', 'api_developer', 'fullstack_developer', 'build_fixer', 'refactoring_specialist'].includes(upSpec)) {
              weight += 3;
            }
          }
          if (mySpec === 'documentation_agent') {
            if (['software_architect', 'system_architect', 'code_reviewer', 'qa_engineer', 'appsec_auditor'].includes(upSpec)) {
              weight += 3;
            }
          }
          if (mySpec === 'agent_supervisor') weight += 2;
          return { id: upId, weight };
        })
        .sort((a, b) => b.weight - a.weight);

      const meaningful = rankedUpstream.filter((item) => item.weight > 0);
      dependencies[agent.id] = (meaningful.length > 0 ? meaningful : rankedUpstream)
        .slice(0, maxDeps)
        .map((item) => item.id);
    }
  } else if (options.allowWorkspaceWrite) {
    const builders = agents.filter(isBarrierWriter).map((a) => a.id);
    for (const agent of agents) {
      if (
        (agent.role === 'auditor' || isQualityBarrierAgent(agent)) &&
        builders.length > 0 &&
        dependencies[agent.id].length === 0
      ) {
        dependencies[agent.id] = builders.filter((id) => id !== agent.id);
      }
    }
  }

  // Fase 37 · barrera de calidad: QA/Testing/E2E/seguridad dependen de
  // TODOS los escritores de su capa, también si traían dependencias
  // explícitas (antes: máximo 2-4 de la ola anterior o solo las
  // explícitas; auditaban código a medias).
  if (!options.parallelMode) {
    const writers = agents.filter(isBarrierWriter);
    for (const agent of agents) {
      if (!isQualityBarrierAgent(agent)) continue;
      const myWave = waveByAgentId.get(agent.id) ?? 0;
      for (const writer of writers) {
        if (writer.id === agent.id) continue;
        if ((waveByAgentId.get(writer.id) ?? 0) >= myWave) continue;
        if (!dependencies[agent.id].includes(writer.id)) {
          dependencies[agent.id].push(writer.id);
        }
      }
    }
  }

  // Break any accidental mutual cycle cleanly using wave order
  for (const agent of agents) {
    const myWave = waveByAgentId.get(agent.id) ?? 0;
    dependencies[agent.id] = (dependencies[agent.id] || []).filter((depId) => {
      const depAgent = byId.get(depId);
      if (!depAgent) return false;
      return (waveByAgentId.get(depId) ?? 0) < myWave;
    });
  }

  // Classify critical vs optional/informative dependencies so non-critical failures never block independent tasks
  const criticalDependencies: Record<string, string[]> = {};
  const optionalDependencies: Record<string, string[]> = {};
  for (const agent of agents) {
    const allDeps = dependencies[agent.id] || [];
    const critical: string[] = [];
    const optional: string[] = [];
    const explicitSet = new Set(explicitDependencies[agent.id] || []);
    for (const depId of allDeps) {
      const depAgent = byId.get(depId);
      const depSpec = String(depAgent?.specializedRole || depAgent?.role || '').toLowerCase();
      // Informative/advisory roles are optional unless explicitly forced by caller in a custom non-wave context
      const isOptionalRole = NON_BLOCKING_SPECIALIZED_ROLES.has(depSpec) && !explicitSet.has(depId);
      // Documenter/reviewer/learning agents degrade gracefully if an upstream auditor/analyst fails
      const mySpec = String(agent.specializedRole || agent.role || '').toLowerCase();
      const myRoleCanProceedPartially =
        mySpec === 'documentation_agent' ||
        mySpec === 'learning_agent' ||
        mySpec === 'evaluation_agent' ||
        mySpec === 'performance_analyst';
      if (isOptionalRole || (myRoleCanProceedPartially && depSpec !== 'software_architect' && depSpec !== 'system_architect')) {
        optional.push(depId);
      } else {
        critical.push(depId);
      }
    }
    criticalDependencies[agent.id] = critical;
    optionalDependencies[agent.id] = optional;
  }

  const acyclicCheck = validateDagAcyclic(dependencies);
  const dagCycleWarnings = acyclicCheck.valid
    ? []
    : [`Ciclo residual detectado y saneado en: ${acyclicCheck.cycleNodes.join(', ')}`];

  const waves: ExecutionWavePlan[] = Array.from(waveBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([waveIndex, agentIds]) => {
      const sampleTiers = agentIds.map((id) => getBaseWaveTier(byId.get(id)!));
      // Tier dominante de la ola (no el del primer agente de la lista).
      const tierCounts = new Map<number, number>();
      for (const t of sampleTiers) tierCounts.set(t, (tierCounts.get(t) || 0) + 1);
      const dominantTier =
        Array.from(tierCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ??
        waveIndex;
      return {
        waveIndex,
        focus: WAVE_FOCUS_LABELS[dominantTier] || `Ola de ejecución #${waveIndex + 1}`,
        // Fase 37: dentro de la ola, ruta crítica primero.
        agentIds: [...agentIds].sort(
          (x, y) =>
            criticalPathRank(byId.get(x)!) - criticalPathRank(byId.get(y)!) ||
            x.localeCompare(y)
        ),
      };
    });

  return {
    waves,
    waveByAgentId,
    dependencies,
    criticalDependencies,
    optionalDependencies,
    dagValidated: acyclicCheck.valid,
    dagCycleWarnings,
    arbiterIssues: arbitratePlanAtStart({
      agents,
      dependencies,
      waveByAgentId,
    }),
  };
}

export interface AutonomousSelectionResult {
  analysis: RequestDomainAnalysis;
  selectedAgents: AgentProfile[];
  memberPlans: AutonomousTeamMemberPlan[];
  dag: TopologicalWavesResult;
  totalCatalogAgents: number;
  /** Fase 32: avisos claros antes de arrancar (ej. manual sobre el techo). */
  selectionWarnings?: string[];
}

/** Techo de agentes por tipo de petición (auto y referencia en manual). */
export const TEAM_CAP_BY_KIND: Record<string, number> = {
  simple_question: 1,
  specific_technical: 2,
  focused_analysis: 3,
  research_docs: 3,
  web_page: 3,
  software_tool: 3,
  app_3d: 4,
  security_audit: 4,
  bugfix_build: 3,
  fullstack_app: 5,
  enterprise_platform: 8,
};


// ---------------------------------------------------------------------------
// Fase 11 — menos agentes, sin pisos.
// El reclutamiento automático trabaja por ranuras de trabajo y clústeres:
// un agente entra solo si hay una capa/función real para él, con evidencia
// directa en la instrucción, y ningún clúster solapado se duplica.
// ---------------------------------------------------------------------------

export interface ExplicitAgentCountRequest {
  /** Número exacto pedido afirmativamente ("usa 10 agentes"). */
  exact?: number;
  /** Techo pedido por el usuario ("máximo 3 agentes"). */
  max?: number;
  /** "todos los agentes / equipo completo" afirmativo. */
  all: boolean;
}

function isNegatedAt(source: string, matchIndex: number): boolean {
  const windowStart = Math.max(0, matchIndex - 70);
  const rawPrefix = source.slice(windowStart, matchIndex);
  const clauseParts = rawPrefix.split(/[.!?;:\n]+/);
  const localClause = clauseParts[clauseParts.length - 1] || '';
  return /\b(?:no|sin|ni|nunca|jam[aá]s|tampoco|ning[uú]n|ninguna|evita|evitar|prohibido|not|don'?t|do\s+not|never|without|avoid|stop|skip)\b(?:\s+\w+){0,6}\s*$/i.test(
    localClause
  );
}

export function parseExplicitAgentCountRequest(instruction: string): ExplicitAgentCountRequest {
  const clean = stripCheckpointAndPastedNoise(instruction).toLowerCase();
  const all = hasNonNegatedPattern(
    clean,
    /(todos los agentes|equipo completo|all agents|every agent|los (?:32|40) agentes|(?:32|40) agentes)/i
  );

  let max: number | undefined;
  const maxRx = /(?:m[aá]ximo|hasta|no m[aá]s de|at most|max)\s+(\d{1,2})\s+(?:agentes|agents)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = maxRx.exec(clean)) !== null) {
    const value = Number(m[1]);
    if (value >= 1 && value <= 60) max = value;
  }

  let exact: number | undefined;
  if (!all && max === undefined) {
    const exactRx =
      /(?:usa|usar|utiliza|utilizar|quiero|necesito|equipo de|activa|recluta|coordina|use|with|con)\s+(?:los\s+|las\s+)?(\d{1,2})\s+(?:agentes|agents)\b/gi;
    while ((m = exactRx.exec(clean)) !== null) {
      if (isNegatedAt(clean, m.index)) continue;
      const value = Number(m[1]);
      if (value >= 1 && value <= 60) exact = value;
    }
    if (exact === undefined) {
      const bareRx = /\b(\d{1,2})\s+(?:agentes|agents)\b/gi;
      while ((m = bareRx.exec(clean)) !== null) {
        if (isNegatedAt(clean, m.index)) continue;
        const value = Number(m[1]);
        if (value >= 1 && value <= 60 && value !== 32 && value !== 40) exact = value;
      }
    }
  }

  return { exact, max, all };
}

// ---------------------------------------------------------------------------
// Fase 14.9 — reclutamiento por dueño de archivo y agente nombrado.
// Prueba real 2026-12-28 (MINATO BIBLIOTECA): «Tarea de base de datos para
// el Database Engineer: corrige prisma/schema.prisma…» reclutó Frontend +
// Backend y nadie dueño del schema; el Frontend se bloqueó honestamente y
// el Backend reescribió archivos que nadie pidió. Si la instrucción nombra
// rutas concretas, viene su dueño según los patrones de propiedad de la
// Fase 14; si nombra un agente del catálogo, ese agente entra.
// ---------------------------------------------------------------------------

const NAMED_PATH_EXTENSIONS =
  'tsx?|jsx?|mjs|cjs|mts|cts|prisma|sql|json|jsonc|css|scss|html?|md|ya?ml|toml|env|example|sample|template|py|rs|go|java|kt|swift|php|rb|sh|lock';

/** Rutas concretas nombradas en la instrucción (p. ej. prisma/schema.prisma). */
export function extractNamedInstructionPaths(instruction: string): string[] {
  const clean = stripCheckpointAndPastedNoise(instruction);
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const p = raw
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/^\.\//, '')
      .replace(/[.,;:)\]]+$/, '');
    if (!p || seen.has(p.toLowerCase())) return;
    if (/^(?:https?|www\.)/i.test(p)) return;
    seen.add(p.toLowerCase());
    found.push(p);
  };
  const pathRx = new RegExp(
    `(?<![\\w@./-])((?:[A-Za-z0-9_.-]+\\/)+[A-Za-z0-9_.-]+\\.(?:${NAMED_PATH_EXTENSIONS}))(?![\\w/-])`,
    'gi'
  );
  for (const m of clean.matchAll(pathRx)) add(m[1]);
  // Archivos raíz conocidos sin carpeta.
  const rootRx =
    /(?<![\w@./-])((?:package\.json|tsconfig(?:\.[A-Za-z0-9_-]+)?\.json|index\.html|\.env(?:\.(?:example|sample|template|local|production))?|vite\.config\.[A-Za-z]+|tailwind\.config\.[A-Za-z]+|README\.md|CHANGELOG\.md|Dockerfile))(?![\w/-])/gi;
  for (const m of clean.matchAll(rootRx)) add(m[1]);
  return found;
}

/** Roles dueños de una ruta, en orden, según los patrones de propiedad Fase 14/35. */
export function ownerRolesForPath(relPath: string): string[] {
  const p = relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  const lower = p.toLowerCase();
  if (
    /(^|\/)(prisma|drizzle|migrations?|db)(\/|$)/.test(lower) ||
    /\.sql$/.test(lower) ||
    /(^|\/)schema\.prisma$/.test(lower)
  ) {
    return ['database_engineer'];
  }
  // Fase 35: Testing (unitario/integración) y E2E ya no comparten carpeta.
  if (/(^|\/)(tests?\/e2e|e2e)(\/|$)/.test(lower) || /\.spec\.[tj]sx?$/.test(lower)) {
    return ['e2e_automation_engineer', 'testing_specialist'];
  }
  if (/(^|\/)(tests?|__tests__)(\/|$)/.test(lower) || /\.test\.[tj]sx?$/.test(lower)) {
    return ['testing_specialist', 'e2e_automation_engineer'];
  }
  if (/^\.github\/workflows\/release/.test(lower) || lower === 'changelog.md') {
    return ['release_manager', 'devops_engineer'];
  }
  // Fase 35: DevOps = despliegue/CI; Build Fixer = tooling de build.
  if (
    /^(dockerfile|docker-compose\.|\.github\/|deploy\/|cloudflare\/|cloudrun)/.test(lower)
  ) {
    return ['devops_engineer', 'build_fixer'];
  }
  if (
    /^(package\.json|tsconfig(\.[a-z0-9_-]+)?\.json|vite\.config\.|tailwind\.config\.|postcss\.config\.)/.test(
      lower
    )
  ) {
    return ['build_fixer', 'devops_engineer'];
  }
  if (/(^|\/)(mobile|android|ios)(\/|$)/.test(lower)) {
    return ['mobile_developer'];
  }
  if (/(^|\/)(pipelines?|etl)(\/|$)/.test(lower)) {
    return ['data_engineer'];
  }
  if (/(^|\/)integrations?(\/|$)/.test(lower)) {
    return ['integration_specialist'];
  }
  if (/(^|\/)(resilience|reliability)(\/|$)/.test(lower)) {
    return ['reliability_engineer'];
  }
  if (/(^|\/)(observability|monitoring)(\/|$)/.test(lower)) {
    return ['observability_engineer'];
  }
  // Fase 35: API es dueño de contratos/rutas/controladores; Backend, de
  // servicios/repositorios y el resto del servidor.
  if (/(^|\/)(routes?|controllers?|api|contracts?)(\/|$)/.test(lower)) {
    if (/(^|\/)(frontend|client|web)\//.test(lower) && !/(^|\/)backend\//.test(lower)) {
      return ['frontend_developer'];
    }
    return ['api_developer', 'backend_developer'];
  }
  if (/(^|\/)(backend|server|middlewares?|services?|repositories)(\/|$)/.test(lower)) {
    // backend/src/... es backend aunque contenga src/ (Fase 14.1).
    if (/(^|\/)(frontend|client|web)\//.test(lower) && !/(^|\/)backend\//.test(lower)) {
      return ['frontend_developer'];
    }
    return ['backend_developer', 'api_developer'];
  }
  if (/^docs\//.test(lower) || /\.md$/.test(lower)) return ['documentation_agent'];
  if (
    /(^|\/)(frontend|client|web|src|components?|pages?|views?|hooks?|styles?)(\/|$)/.test(lower) ||
    /\.(tsx|jsx|css|scss|html)$/.test(lower) ||
    lower === 'index.html'
  ) {
    return ['frontend_developer'];
  }
  return [];
}

// Fase 35 · patrones diferenciados por rol: ningún par de roles comparte
// el mismo juego de patrones ni cae en una carpeta genérica compartida
// (antes Backend/API compartían backend/**, ocho roles caían en
// src/modules/**, DevOps/Build Fixer compartían tooling y Testing/E2E
// compartían tests/**). Donde un patrón específico vive dentro de uno
// amplio (rutas dentro de backend/**), la revisión del plan recorta.
export const ROLE_OWNED_PATTERNS: Record<string, string[]> = {
  database_engineer: ['db/**', 'backend/db/**', 'backend/prisma/**', 'prisma/**', 'drizzle/**', 'migrations/**', 'backend/migrations/**', '*.sql'],
  backend_developer: ['backend/**', 'server/**', 'services/**', 'repositories/**', 'middleware/**', 'middlewares/**'],
  api_developer: ['api/**', 'routes/**', 'controllers/**', 'contracts/**', 'backend/src/routes/**', 'backend/src/controllers/**', 'backend/src/api/**', 'backend/src/contracts/**', 'server/routes/**', 'server/controllers/**', 'server/api/**', 'shared/contracts/**'],
  frontend_developer: ['frontend/**', 'client/**', 'web/**', 'index.html', 'src/**'],
  fullstack_developer: ['src/services/**', 'src/lib/**', 'shared/**'],
  mobile_developer: ['mobile/**', 'src/mobile/**', 'android/**', 'ios/**'],
  testing_specialist: ['tests/unit/**', 'tests/integration/**', 'test/unit/**', '*.test.*'],
  e2e_automation_engineer: ['tests/e2e/**', 'e2e/**', '*.spec.*'],
  qa_engineer: ['tests/qa/**'],
  devops_engineer: ['Dockerfile', 'docker-compose.*', '.github/**', 'deploy/**', 'cloudflare/**', 'cloudrun.service.yaml', 'scripts/deploy.*'],
  build_fixer: ['package.json', 'tsconfig.json', 'tsconfig.*.json', 'vite.config.*', 'tailwind.config.*', 'postcss.config.*'],
  data_engineer: ['pipelines/**', 'etl/**', 'src/pipelines/**', 'backend/src/pipelines/**', 'src/data/**'],
  integration_specialist: ['integrations/**', 'src/integrations/**', 'backend/src/integrations/**'],
  reliability_engineer: ['src/resilience/**', 'backend/src/resilience/**', 'src/reliability/**', 'backend/src/reliability/**'],
  observability_engineer: ['monitoring/**', 'src/observability/**', 'backend/src/observability/**'],
  performance_optimizer: ['src/performance/**', 'backend/src/performance/**'],
  release_manager: ['CHANGELOG.md', 'docs/releases/**', '.github/workflows/release.*'],
  documentation_agent: ['docs/**', 'README.md', '*.md'],
  // Refactoring trabaja sobre archivos de otros dueños: sin carpeta
  // propia, propone al dueño o hereda rutas exactas declaradas.
  refactoring_specialist: [],
};

/** Patrones de propiedad por rol (mismos que assignCentralizedFileOwnership). */
export function ownerPatternsForRole(specializedRole: string): string[] {
  return [...(ROLE_OWNED_PATTERNS[String(specializedRole || '').toLowerCase()] || [])];
}

function escapeRegExpText(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Agentes nombrados explícitamente en la instrucción, por nombre del
 * catálogo («Database Engineer»), id o rol especializado («database_engineer»
 * / «database engineer»). Nombres de una sola palabra genérica («Auditor»)
 * solo cuentan con su capitalización exacta, para no reclutar por menciones
 * comunes («el arquitecto de la casa»).
 */
export function findNamedCatalogAgents(
  instruction: string,
  agents: AgentProfile[]
): AgentProfile[] {
  const clean = stripCheckpointAndPastedNoise(instruction);
  const lower = clean.toLowerCase();
  const named: AgentProfile[] = [];
  for (const agent of agents) {
    const name = String(agent.name || '').trim();
    const spec = String(agent.specializedRole || '').trim().toLowerCase();
    const specPhrase = spec.replace(/_/g, ' ');
    let hit = false;
    // Bordes Unicode: «Auditor» no debe calzar dentro de «Auditoría».
    if (name.includes(' ')) {
      hit = new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeRegExpText(name.toLowerCase())}(?![\\p{L}\\p{N}_])`,
        'u'
      ).test(lower);
    } else if (name.length >= 4) {
      hit = new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeRegExpText(name)}(?![\\p{L}\\p{N}_])`,
        'u'
      ).test(clean);
    }
    if (!hit && agent.id && lower.includes(agent.id.toLowerCase())) hit = true;
    if (!hit && specPhrase.includes(' ')) {
      hit = new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeRegExpText(specPhrase)}(?![\\p{L}\\p{N}_])`,
        'u'
      ).test(lower);
    }
    if (!hit && spec.includes('_') && lower.includes(spec)) hit = true;
    if (hit) named.push(agent);
  }
  return named;
}

const META_SPECIALIZED_ROLES = new Set<string>([
  'learning_agent',
  'evaluation_agent',
  'context_manager',
  'model_routing_specialist',
  'agent_supervisor',
]);

export function isMetaAgentRole(specializedRole: string): boolean {
  return META_SPECIALIZED_ROLES.has(String(specializedRole || '').toLowerCase());
}

/** Clúster de trabajo de un agente: dos agentes del mismo clúster se solapan. */
export function agentClusterKey(agent: {
  id?: string;
  role?: string;
  specializedRole?: string;
  domain?: string;
}): string {
  const spec = String(agent.specializedRole || agent.role || '').toLowerCase();
  if (agent.id === 'agent-designer') return 'frontend_design';
  switch (spec) {
    case 'principal_engineer':
    case 'software_architect':
    case 'system_architect':
    case 'technical_planner':
    case 'requirements_analyst':
    case 'research_agent':
      return 'architecture';
    case 'fullstack_developer':
      return 'fullstack';
    case 'backend_developer':
    case 'api_developer':
      return 'backend_api';
    case 'frontend_developer':
    case 'creative':
      return 'frontend_design';
    case 'database_engineer':
      return 'database';
    case 'code_reviewer':
    case 'qa_engineer':
    case 'testing_specialist':
    case 'e2e_automation_engineer':
    case 'accessibility_auditor':
    case 'performance_analyst':
    case 'performance_optimizer':
    case 'refactoring_specialist':
      return 'quality';
    case 'security_engineer':
    case 'appsec_auditor':
    case 'secrets_auditor':
    case 'dependency_auditor':
    case 'permission_auditor':
      return 'security';
    case 'build_fixer':
      return 'build';
    case 'devops_engineer':
      return 'devops';
    case 'mobile_developer':
      return 'mobile';
    case 'data_engineer':
      return 'data';
    case 'integration_specialist':
      return 'integration';
    case 'observability_engineer':
      return 'observability';
    case 'reliability_engineer':
      return 'reliability';
    case 'release_manager':
      return 'release';
    case 'documentation_agent':
      return 'documentation';
    default:
      if (isMetaAgentRole(spec)) return `meta:${spec}`;
      return spec || String(agent.domain || agent.role || 'custom');
  }
}

/**
 * Un meta-agente solo entra al reclutamiento automático si la tarea trata
 * centralmente de él. Mencionar memoria/truncamiento/skills dentro de otra
 * tarea no lo añade.
 */
function metaTopicIsCentral(specializedRole: string, lower: string, requestKind: RequestKind): boolean {
  const broadBuild =
    requestKind === 'fullstack_app' || requestKind === 'enterprise_platform' || requestKind === 'web_page';
  switch (specializedRole) {
    case 'context_manager':
      return (
        !broadBuild &&
        /(context manager|gesti[oó]n de contexto|presupuesto de tokens|compactaci[oó]n de contexto|compactar el contexto|resumen de conversaci[oó]n|truncamiento|archivos incompletos|memoria y continuidad|continuidad de contexto|cat[aá]logo de skills|las \d+ skills|todas las skills)/i.test(
          lower
        )
      );
    case 'learning_agent':
      return /(learning agent|aprendizaje del sistema|lecciones aprendidas|retrospectiva)/i.test(lower);
    case 'evaluation_agent':
      return /(evaluation agent|evaluaci[oó]n de modelos|benchmark de modelos|comparativa de modelos)/i.test(lower);
    case 'model_routing_specialist':
      return /(model routing|enrutamiento de modelos|routing de proveedores|asignaci[oó]n de proveedores)/i.test(lower);
    case 'agent_supervisor':
      return /(agent supervisor|supervisor de agentes|arbitraje entre agentes|consenso entre agentes)/i.test(lower);
    default:
      return false;
  }
}

export function selectAutonomousTeam(options: {
  allAgents: AgentProfile[];
  instruction: string;
  workspaceFiles?: string[];
  allowWorkspaceWrite?: boolean;
  hasAttachments?: boolean;
  hasDocuments?: boolean;
  explicitPool?: AgentProfile[];
  selectionScope?: 'catalog' | 'selected';
  coordinationMode?: 'auto' | 'manual';
  incrementalMode?: boolean;
  incrementalScope?: 'single_file' | 'multi_file' | 'architectural';
  affectedFiles?: string[];
  hasExistingProject?: boolean;
  runMode?: GlobalRunMode;
}): AutonomousSelectionResult {
  const catalogEnabled = options.allAgents.filter((a) => a.enabled !== false);
  // Fase 17: la pausa manda en todas partes, también en manual/explícito.
  const explicitEnabled = (options.explicitPool || []).filter((a) => a.enabled !== false);
  const fullPool =
    options.selectionScope === 'selected' && explicitEnabled.length > 0
      ? explicitEnabled
      : catalogEnabled;

  const analysis = analyzeAutonomousRequest(options.instruction, {
    workspaceFiles: options.workspaceFiles,
    allowWorkspaceWrite: options.allowWorkspaceWrite,
    hasAttachments: options.hasAttachments,
    hasDocuments: options.hasDocuments,
    incrementalMode: options.incrementalMode,
    incrementalScope: options.incrementalScope,
    affectedFiles: options.affectedFiles,
    hasExistingProject: options.hasExistingProject,
    runMode: options.runMode,
  });

  // Manual mode or explicit narrow scope: keep requested pool directly without dropping agents
  if (
    options.coordinationMode === 'manual' ||
    (options.selectionScope === 'selected' && options.explicitPool && options.explicitPool.length > 0)
  ) {
    const chosen = explicitEnabled.length > 0 ? explicitEnabled : fullPool;
    const dag = buildMultiWaveExecutionDag(chosen, {}, {
      parallelMode: false,
      allowWorkspaceWrite: options.allowWorkspaceWrite,
    });
    const indexed = buildAgentCapabilityIndex(chosen);
    const memberPlansRaw: AutonomousTeamMemberPlan[] = indexed.map((entry) => {
      const waveIndex = dag.waveByAgentId.get(entry.agent.id) ?? 0;
      return {
        agentId: entry.agent.id,
        agentName: entry.agent.name,
        role: entry.agent.role,
        specializedRole: entry.specializedRole,
        domain: entry.domain,
        specialty: entry.agent.specialty,
        score: 80,
        matchedCapabilities: Array.from(entry.capabilityTags).slice(0, 6),
        reason:
          options.coordinationMode === 'manual'
            ? 'Seleccionado manualmente por el operador.'
            : 'Incluido en el alcance explícito de la sesión.',
        waveIndex,
        dependsOnAgentIds: dag.dependencies[entry.agent.id] || [],
        responsibility: `Desde tu especialidad (${entry.agent.specialty}), resuelve: ${options.instruction.slice(0, 200)}`,
      };
    });
    const memberPlans = assignCentralizedFileOwnership(memberPlansRaw, chosen, {
      allowWorkspaceWrite: options.allowWorkspaceWrite,
      incrementalMode: options.incrementalMode,
      affectedFiles: options.affectedFiles,
    });
    // Fase 32: en manual la selección del operador se respeta, pero si
    // supera el techo del tipo de petición se avisa claro antes de
    // arrancar en vez de correr 40 agentes en silencio.
    const ceiling = TEAM_CAP_BY_KIND[analysis.requestKind] ?? 8;
    const warning = manualCeilingWarning({
      selectedCount: chosen.length,
      ceiling,
      requestKind: analysis.requestKind,
    });
    return {
      analysis,
      selectedAgents: chosen,
      memberPlans,
      dag,
      totalCatalogAgents: options.allAgents.length,
      selectionWarnings: warning ? [warning] : [],
    };
  }

  const indexed = buildAgentCapabilityIndex(fullPool);
  const domainSet = new Set(analysis.detectedDomains);

  interface ScoredCandidate {
    entry: IndexedAgentCapability;
    score: number;
    matchedTags: string[];
    matchedKeywords: string[];
    reason: string;
  }

  const scored: ScoredCandidate[] = indexed.map((entry) => {
    let score = 0;
    const matchedTags: string[] = [];
    const matchedKeywords: string[] = [];

    // 1. Domain & specialty tag matches
    for (const d of domainSet) {
      if (entry.capabilityTags.has(d) || entry.specializedRole === d) {
        score += entry.specializedRole === d ? 32 : 20;
        matchedTags.push(d);
      }
    }

    // 2. Direct lexical affinity between user prompt and agent's live name/specialty/instructions
    for (const tok of analysis.promptTokens) {
      if (entry.tokens.has(tok)) {
        score += entry.isCatalogBuiltIn ? 9 : 16;
        matchedKeywords.push(tok);
      }
    }

    // 3. Tool & permission fit
    if (analysis.wantsVisualAssets && entry.agent.allowedTools.includes('image_gen')) {
      score += 24;
      matchedTags.push('tool:image_gen');
    }
    if (analysis.wantsWorkspaceCode && entry.agent.canWriteFiles) {
      score += 14;
    }
    if ((options.hasAttachments || options.hasDocuments) && entry.agent.allowedTools.includes('doc_search')) {
      score += 12;
    }

    // 4. Special request-kind structural fit
    const lowerInstruction = options.instruction.toLowerCase();
    const isAuthFocused = /(autenticaci|auth|login|sesi[oó]n|jwt|oauth|rbac|permisos|contrase[nñ]a)/i.test(lowerInstruction);
    const isBuildErrorFocused =
      /(?:error|fall[oóa]|roto|failed|broken).*(?:build|compil|tsc|syntax|import|usecontext|react-router|router|hook|ejecuci[oó]n)|(?:build|compil|tsc|typescript)\s+(?:error|fail|roto|fall[oóa]|broken)|error\s+ts\d{4}|ts\d{4}:|\btsc\b|no\s+compila|sintaxis|syntax\s+error|typeerror|referenceerror|usecontext.*is\s+null|failed\s+to\s+resolve\s+import/i.test(
        lowerInstruction
      );
    const isDbFocused = /(sql|postgres|mysql|sqlite|mongo|database|base de datos|prisma|drizzle|firestore|esquema|migraci)/i.test(lowerInstruction);
    const isJsOrWebQuestion = /(javascript|typescript|react|css|html|promesa|async|await|dom|vue|svelte|frontend)/i.test(lowerInstruction);
    const isApiFocused = /(\bapi\b|rest|graphql|endpoint|http|webhook|sse|websocket)/i.test(lowerInstruction);

    if (analysis.requestKind === 'simple_question' || analysis.requestKind === 'specific_technical') {
      if (isApiFocused && ['api_developer', 'backend_developer', 'software_architect'].includes(entry.specializedRole)) {
        score += 36;
      } else if (isJsOrWebQuestion && ['frontend_developer', 'fullstack_developer'].includes(entry.specializedRole)) {
        score += 36;
      } else if (isDbFocused && entry.specializedRole === 'database_engineer') {
        score += 38;
      } else if (isAuthFocused && ['backend_developer'].includes(entry.specializedRole)) {
        score += 36;
      } else if (matchedKeywords.length > 0 || matchedTags.length > 0) {
        score += 12;
      } else if (entry.specializedRole === 'requirements_analyst' || entry.specializedRole === 'research_agent') {
        score += 14;
      }
      // Prevent unrelated ops/reliability/observability agents from hijacking simple educational questions
      if (
        ['observability_engineer', 'reliability_engineer', 'release_manager', 'e2e_automation_engineer', 'data_engineer', 'performance_optimizer'].includes(entry.specializedRole) &&
        !analysis.detectedDomains.includes(entry.specializedRole.replace('_engineer', '')) &&
        matchedKeywords.length < 2
      ) {
        score -= 22;
      }
      // Avoid bloated specialists for tiny questions unless custom keyword match is high
      if (!entry.isCatalogBuiltIn && matchedKeywords.length >= 2) {
        score += 24;
      }
      if (entry.specializedRole === 'build_fixer' && !isBuildErrorFocused) {
        score -= 22;
      }
    } else if (analysis.requestKind === 'app_3d') {
      if (
        ['frontend_developer', 'creative', 'performance_optimizer', 'testing_specialist', 'qa_engineer'].includes(
          entry.specializedRole
        ) ||
        entry.agent.role === 'designer'
      ) {
        score += 24;
      } else if (entry.specializedRole === 'performance_analyst') {
        score += 6;
      }
      if (analysis.detectedDomains.includes('documentation') && entry.specializedRole === 'documentation_agent') score += 24;
      if (analysis.detectedDomains.includes('security') && entry.specializedRole === 'appsec_auditor') score += 24;
      if (
        ['mobile_developer', 'build_fixer', 'database_engineer', 'release_manager', 'data_engineer', 'e2e_automation_engineer', 'devops_engineer', 'refactoring_specialist'].includes(entry.specializedRole) &&
        !analysis.detectedDomains.includes(entry.specializedRole.replace('_engineer', ''))
      ) {
        score -= 22;
      }
    } else if (analysis.requestKind === 'web_page') {
      if (
        ['frontend_developer', 'creative', 'qa_engineer', 'code_reviewer'].includes(
          entry.specializedRole
        ) ||
        entry.agent.role === 'designer'
      ) {
        score += 24;
      }
      // Avoid recruiting heavy backend/meta/build-fixer overhead on focused web pages unless prompt matched directly
      if (
        ['learning_agent', 'evaluation_agent', 'model_routing_specialist', 'agent_supervisor', 'database_engineer', 'devops_engineer'].includes(
          entry.specializedRole
        ) &&
        matchedTags.length === 0
      ) {
        score -= 12;
      }
      if (entry.specializedRole === 'build_fixer' && !isBuildErrorFocused) {
        score -= 26;
      }
    } else if (analysis.requestKind === 'software_tool') {
      if (
        ['backend_developer', 'fullstack_developer', 'testing_specialist', 'qa_engineer', 'code_reviewer'].includes(
          entry.specializedRole
        )
      ) {
        score += 24;
      }
      if (
        ['mobile_developer', 'creative'].includes(entry.specializedRole) &&
        matchedTags.length === 0
      ) {
        score -= 10;
      }
    } else if (analysis.requestKind === 'fullstack_app') {
      // Fase 11: sin bono de plantilla a 16 roles. Solo las capas con
      // evidencia reciben impulso; el resto compite por su ranura.
      if (
        [
          'backend_developer',
          'frontend_developer',
          'api_developer',
          'database_engineer',
          'qa_engineer',
          'testing_specialist',
          'code_reviewer',
        ].includes(entry.specializedRole)
      ) {
        score += 24;
      } else if (
        ['data_engineer', 'release_manager', 'integration_specialist', 'e2e_automation_engineer', 'observability_engineer', 'reliability_engineer', 'performance_optimizer', 'devops_engineer', 'documentation_agent'].includes(entry.specializedRole)
      ) {
        const domainMap: Record<string, string> = {
          data_engineer: 'data_engineering',
          release_manager: 'release',
          integration_specialist: 'integration',
          e2e_automation_engineer: 'e2e',
          observability_engineer: 'observability',
          reliability_engineer: 'reliability',
          performance_optimizer: 'performance',
          devops_engineer: 'devops',
          documentation_agent: 'documentation',
        };
        if (!analysis.detectedDomains.includes(domainMap[entry.specializedRole] || '')) {
          score -= 22;
        }
      }
      if (
        (analysis.detectedDomains.includes('security') || analysis.detectedDomains.includes('appsec')) &&
        ['appsec_auditor', 'security_engineer', 'permission_auditor'].includes(entry.specializedRole)
      ) {
        score += 24;
      }
      if (entry.specializedRole === 'build_fixer' && !isBuildErrorFocused) {
        score -= 26;
      }
    } else if (analysis.requestKind === 'security_audit') {
      if (
        ['appsec_auditor', 'security_engineer', 'secrets_auditor', 'dependency_auditor', 'permission_auditor', 'code_reviewer'].includes(
          entry.specializedRole
        )
      ) {
        score += 36;
      } else if (['backend_developer', 'system_architect', 'qa_engineer'].includes(entry.specializedRole) && (isAuthFocused || isApiFocused)) {
        score += 22;
      } else if (entry.domain === 'security') {
        score += 18;
      } else {
        score -= 28;
      }
    } else if (analysis.requestKind === 'bugfix_build') {
      const affected = options.affectedFiles || [];
      const hasUiAffected =
        affected.some((f) => /\.(?:tsx|jsx|css|scss|html)$/i.test(f)) ||
        /(bot[oó]n|sidebar|navbar|header|modal|ui|ux|dise[nñ]o|css|tailwind|layout|componente|render)/i.test(
          lowerInstruction
        );
      const hasBackendAffected =
        affected.some((f) => /(?:^|\/)(?:server|api|routes|controllers?|backend)/i.test(f)) ||
        /(backend|servidor|express|ruta|endpoint)/i.test(lowerInstruction);
      const isSimpleIncremental =
        analysis.complexityLevel === 'simple' || Boolean(options.incrementalMode);

      if (!options.incrementalMode && analysis.complexityLevel !== 'simple') {
        if (['code_reviewer', 'testing_specialist', 'qa_engineer'].includes(entry.specializedRole)) {
          score += 20;
        }
      } else {
        // In incremental / simple repair mode, prefer direct write-capable implementation specialists over pure reviewers/documenters
        if (
          ['documentation_agent', 'learning_agent', 'evaluation_agent', 'agent_supervisor', 'context_manager', 'model_routing_specialist', 'research_agent', 'requirements_analyst', 'code_reviewer', 'qa_engineer'].includes(
            entry.specializedRole
          )
        ) {
          score -= 40;
        }
        if (options.allowWorkspaceWrite && !entry.agent.canWriteFiles) {
          score -= 60;
        }
        if (options.allowWorkspaceWrite && entry.agent.canWriteFiles) {
          score += 28;
        }
      }

      if (hasUiAffected && ['frontend_developer', 'fullstack_developer'].includes(entry.specializedRole)) {
        score += 42;
      }
      if (hasBackendAffected && ['backend_developer', 'api_developer', 'fullstack_developer'].includes(entry.specializedRole)) {
        score += 42;
      }
      if (options.incrementalScope === 'architectural' && entry.specializedRole === 'software_architect') {
        score += 44;
      }

      if (isBuildErrorFocused && entry.specializedRole === 'build_fixer') {
        score += 40;
      } else if (!isBuildErrorFocused && entry.specializedRole === 'build_fixer') {
        score -= isSimpleIncremental ? 20 : 12;
      }
      if (isAuthFocused) {
        if (['backend_developer', 'testing_specialist'].includes(entry.specializedRole)) {
          score += 40;
        }
        if (['frontend_developer', 'data_engineer', 'release_manager', 'sre_reliability', 'reliability_engineer', 'integration_specialist', 'mobile_developer', 'designer', 'devops_engineer'].includes(entry.specializedRole)) {
          score -= 26;
        }
      } else if (isDbFocused && entry.specializedRole === 'database_engineer') {
        score += 40;
      } else if (isApiFocused && ['api_developer', 'backend_developer'].includes(entry.specializedRole)) {
        score += 36;
      } else {
        if (['fullstack_developer', 'build_fixer', 'backend_developer', 'frontend_developer'].includes(entry.specializedRole)) {
          score += 24;
        }
      }
    } else if (analysis.requestKind === 'enterprise_platform') {
      // Fase 11: nadie parte con relevancia positiva por ser enterprise.
      // Solo las capas con evidencia en la instrucción reciben impulso.
      if (
        (entry.specializedRole === 'frontend_developer' && domainSet.has('frontend')) ||
        (entry.specializedRole === 'backend_developer' && domainSet.has('backend')) ||
        (entry.specializedRole === 'database_engineer' && domainSet.has('database')) ||
        (entry.specializedRole === 'devops_engineer' && domainSet.has('devops')) ||
        (entry.specializedRole === 'observability_engineer' && domainSet.has('observability')) ||
        (entry.specializedRole === 'e2e_automation_engineer' && domainSet.has('e2e')) ||
        ['software_architect', 'testing_specialist', 'qa_engineer'].includes(entry.specializedRole)
      ) {
        score += 24;
      }
    }

    // 5. Custom agent dynamic discovery boost (ONLY truly user-created custom agents #41+)
    if (!entry.isCatalogBuiltIn && matchedKeywords.length >= 1) {
      score += 18 + Math.min(24, matchedKeywords.length * 6);
    }
    // Fase 17: personalizado reclutable por su ESPECIALIDAD, no solo por
    // nombre exacto: si la tarea habla de su especialidad, entra al equipo.
    if (!entry.isCatalogBuiltIn) {
      const specialtyTokens = new Set(tokenizeKeywords(entry.agent.specialty || ''));
      const specialtyHits = analysis.promptTokens.filter((t) => specialtyTokens.has(t));
      if (specialtyHits.length >= 2) {
        score += 70 + specialtyHits.length * 4;
        matchedKeywords.push(...specialtyHits.map((t) => `especialidad:${t}`));
      } else if (specialtyHits.length === 1 && (entry.agent.specialty || '').trim().split(/\s+/).length <= 3) {
        score += 46;
        matchedKeywords.push(`especialidad:${specialtyHits[0]}`);
      }
    }

    // 6. Historical reliability factor
    score += Math.round((entry.successRate - 0.5) * 10);

    const uniqueReasons: string[] = [];
    if (matchedTags.length > 0) uniqueReasons.push(`dominios: ${Array.from(new Set(matchedTags)).slice(0, 4).join(', ')}`);
    if (matchedKeywords.length > 0) uniqueReasons.push(`afinidad: ${matchedKeywords.slice(0, 4).join(', ')}`);
    if (!entry.isCatalogBuiltIn) uniqueReasons.push('agente personalizado descubierto dinámicamente');

    return {
      entry,
      score,
      matchedTags: Array.from(new Set(matchedTags)),
      matchedKeywords,
      reason:
        uniqueReasons.length > 0
          ? uniqueReasons.join(' · ')
          : `Aporte especializado (${entry.agent.specialty})`,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  // -------------------------------------------------------------------------
  // Fase 11 — selección por ranuras, sin pisos de relleno.
  // Cada ranura es una función real (capa constructora, verificador,
  // auditor de una superficie). Si una ranura no tiene evidencia, no se
  // rellena con generalistas: el equipo simplemente es más chico.
  // -------------------------------------------------------------------------
  const lowerInstruction = stripCheckpointAndPastedNoise(options.instruction).toLowerCase();
  const topScore = scored[0]?.score ?? 0;
  const explicitCount = parseExplicitAgentCountRequest(options.instruction);
  const affectedFiles = options.affectedFiles || [];
  const hasFrontendEvidence =
    domainSet.has('frontend') ||
    domainSet.has('ui_ux') ||
    domainSet.has('3d') ||
    affectedFiles.some((f) => /\.(?:tsx|jsx|css|scss|html)$/i.test(f));
  const hasBackendEvidence =
    domainSet.has('backend') ||
    domainSet.has('api') ||
    affectedFiles.some((f) => /(?:^|\/)(?:server|api|routes?|controllers?|backend|middleware)/i.test(f));
  const hasDatabaseEvidence =
    domainSet.has('database') ||
    affectedFiles.some((f) => /(schema|prisma|drizzle|migration|database|\.sql$)/i.test(f));
  const hasApiContractEvidence =
    /(contrato (?:de )?api|api p[uú]blica|openapi|swagger|graphql|endpoints? como entregable|integraci[oó]n (?:externa|con)|webhooks?)/i.test(
      lowerInstruction
    );
  const hasVisualSeparateEvidence =
    analysis.requestKind === 'app_3d' ||
    /(dise[nñ]o visual|sistema de dise[nñ]o|assets|branding|identidad visual|direcci[oó]n de arte|ilustraciones)/i.test(
      lowerInstruction
    );
  const hasSecuritySurfaceEvidence =
    domainSet.has('security') ||
    domainSet.has('appsec') ||
    domainSet.has('secrets') ||
    domainSet.has('permissions') ||
    domainSet.has('dependencies');
  const hasTestingEvidence =
    domainSet.has('testing') || domainSet.has('qa') || domainSet.has('e2e');
  const hasBuildEvidence =
    domainSet.has('build_fix') &&
    /(no compila|tsc|typescript|syntax|sintaxis|import|build|compil|error de compilaci[oó]n|error de tipo)/i.test(lowerInstruction);
  const hasExternalResearchEvidence =
    /(investiga|fuentes externas|estado del arte|documentaci[oó]n oficial|benchmark)/i.test(lowerInstruction);
  const contextTopicCentral = metaTopicIsCentral('context_manager', lowerInstruction, analysis.requestKind);

  const capByKind: Record<RequestKind, number> = {
    ...(TEAM_CAP_BY_KIND as Record<RequestKind, number>),
    bugfix_build:
      analysis.complexityLevel === 'simple'
        ? 1
        : options.incrementalMode && options.incrementalScope === 'single_file'
          ? 1
          : 3,
  };
  let teamCap = capByKind[analysis.requestKind];
  // Fase 14.1: front + back explícito necesita un constructor por capa,
  // aunque el alcance incremental lo clasifique simple. Sin pisos: una
  // sola capa sigue con 1. Un máximo explícito del usuario manda.
  if (analysis.crossLayerFeature && explicitCount.exact === undefined) {
    teamCap = Math.max(teamCap, 2);
  }
  // Fase 14.3: con limitación explícita de capa, un solo constructor de
  // esa capa (salvo número exacto/todos pedido explícitamente).
  if (
    hasLayerRestriction(analysis.layerRestriction) &&
    explicitCount.exact === undefined &&
    !explicitCount.all
  ) {
    teamCap = Math.min(teamCap, 1);
  }
  if (explicitCount.max !== undefined) teamCap = Math.min(teamCap, explicitCount.max);
  if (explicitCount.exact !== undefined) teamCap = explicitCount.exact;
  if (explicitCount.all && explicitCount.max === undefined) teamCap = scored.length;

  const opsDomainBySpec: Record<string, string> = {
    devops_engineer: 'devops',
    mobile_developer: 'mobile',
    data_engineer: 'data_engineering',
    integration_specialist: 'integration',
    observability_engineer: 'observability',
    reliability_engineer: 'reliability',
    release_manager: 'release',
    e2e_automation_engineer: 'e2e',
    accessibility_auditor: 'accessibility',
    documentation_agent: 'documentation',
  };

  const candidateAllowed = (cand: ScoredCandidate): boolean => {
    const spec = cand.entry.specializedRole;
    // Fase 14.3: la capa prohibida no se recluta; el generalista fullstack
    // tampoco, porque puede escribir en ambas capas.
    if (hasLayerRestriction(analysis.layerRestriction)) {
      const only = analysis.layerRestriction!.onlyLayer;
      if (spec === 'fullstack_developer') return false;
      if (only === 'frontend' && ['backend_developer', 'api_developer', 'database_engineer'].includes(spec)) return false;
      if (only === 'backend' && ['frontend_developer'].includes(spec)) return false;
    }
    const isCustom = !cand.entry.isCatalogBuiltIn;
    if (isMetaAgentRole(spec)) {
      return metaTopicIsCentral(spec, lowerInstruction, analysis.requestKind);
    }
    if (isCustom) return true;
    const opsDomain = opsDomainBySpec[spec];
    if (opsDomain && !domainSet.has(opsDomain)) return false;
    switch (spec) {
      case 'build_fixer':
        return (
          hasBuildEvidence ||
          analysis.requestKind === 'bugfix_build' ||
          (contextTopicCentral && /(truncamiento|archivos incompletos)/i.test(lowerInstruction))
        );
      case 'refactoring_specialist':
        return domainSet.has('refactoring');
      case 'performance_analyst':
      case 'performance_optimizer':
        return domainSet.has('performance') || analysis.requestKind === 'app_3d';
      case 'secrets_auditor':
        return domainSet.has('secrets') || /(secretos|credenciales|api key)/i.test(lowerInstruction);
      case 'dependency_auditor':
        return domainSet.has('dependencies');
      case 'permission_auditor':
        return domainSet.has('permissions') || /(rbac|permisos|roles)/i.test(lowerInstruction);
      case 'security_engineer':
      case 'appsec_auditor':
        return (
          analysis.requestKind === 'security_audit' ||
          hasSecuritySurfaceEvidence ||
          (analysis.requestKind === 'fullstack_app' && /(login|autenticaci|\bauth\b)/i.test(lowerInstruction))
        );
      case 'research_agent':
      case 'requirements_analyst':
        return (
          analysis.requestKind === 'focused_analysis' ||
          analysis.requestKind === 'research_docs' ||
          analysis.requestKind === 'enterprise_platform' ||
          contextTopicCentral ||
          hasExternalResearchEvidence
        );
      case 'principal_engineer':
      case 'software_architect':
      case 'system_architect':
      case 'technical_planner':
        return (
          analysis.requestKind === 'enterprise_platform' ||
          analysis.requestKind === 'fullstack_app' ||
          analysis.requestKind === 'app_3d' ||
          analysis.requestKind === 'web_page' ||
          analysis.requestKind === 'software_tool' ||
          analysis.requestKind === 'focused_analysis' ||
          options.incrementalScope === 'architectural' ||
          domainSet.has('architecture') ||
          domainSet.has('planning')
        );
      case 'creative':
        return hasVisualSeparateEvidence || domainSet.has('creative') || domainSet.has('ui_ux');
      case 'database_engineer':
        return hasDatabaseEvidence;
      case 'backend_developer':
      case 'api_developer':
        return (
          hasBackendEvidence ||
          analysis.requestKind === 'fullstack_app' ||
          analysis.requestKind === 'software_tool' ||
          analysis.requestKind === 'security_audit'
        );
      case 'frontend_developer':
        return (
          hasFrontendEvidence ||
          analysis.requestKind === 'fullstack_app' ||
          analysis.requestKind === 'web_page' ||
          analysis.requestKind === 'app_3d'
        );
      case 'fullstack_developer':
        // O Programador para una tarea cruzada chica, o especialistas por
        // capa. En fullstack/enterprise mandan los especialistas.
        return (
          analysis.requestKind !== 'fullstack_app' && analysis.requestKind !== 'enterprise_platform'
        );
      default:
        return true;
    }
  };

  const clusterLimit = (cluster: string): number => {
    if (cluster === 'architecture') return hasExternalResearchEvidence ? 2 : 1;
    if (cluster === 'frontend_design') return hasVisualSeparateEvidence ? 2 : 1;
    if (cluster === 'backend_api') return hasApiContractEvidence ? 2 : 1;
    if (cluster === 'security') return analysis.requestKind === 'security_audit' ? 3 : 1;
    return 1;
  };

  const selectedScored: ScoredCandidate[] = [];
  const selectedIdSet = new Set<string>();
  const clusterCounts = new Map<string, number>();

  const canPick = (
    cand: ScoredCandidate,
    opts: { allowClusterOverflow?: boolean; allowFullstackConflict?: boolean } = {}
  ): boolean => {
    if (selectedIdSet.has(cand.entry.agent.id)) return false;
    const cluster = agentClusterKey(cand.entry.agent);
    if (!opts.allowClusterOverflow && (clusterCounts.get(cluster) || 0) >= clusterLimit(cluster)) {
      return false;
    }
    if (!opts.allowFullstackConflict) {
      const hasFullstack = selectedScored.some(
        (s) => agentClusterKey(s.entry.agent) === 'fullstack'
      );
      const hasLayerSpecialist = selectedScored.some((s) =>
        ['backend_api', 'frontend_design', 'database'].includes(agentClusterKey(s.entry.agent))
      );
      if (cluster === 'fullstack' && hasLayerSpecialist) return false;
      if (hasFullstack && ['backend_api', 'frontend_design', 'database'].includes(cluster)) {
        return false;
      }
    }
    return true;
  };

  const addCandidate = (cand: ScoredCandidate): void => {
    selectedScored.push(cand);
    selectedIdSet.add(cand.entry.agent.id);
    const cluster = agentClusterKey(cand.entry.agent);
    clusterCounts.set(cluster, (clusterCounts.get(cluster) || 0) + 1);
  };

  // Fase 14.9: dueños de las rutas nombradas + agentes nombrados entran
  // primero y mandan sobre las ranuras genéricas. La restricción de capa
  // (14.3) sigue mandando: un dueño de la capa prohibida no se recluta.
  // El techo explícito del usuario (máximo/exacto) también manda: los
  // obligatorios ocupan los primeros lugares dentro de ese techo.
  const allNamedPaths = extractNamedInstructionPaths(options.instruction);
  // Fase 35: con dueños diferenciados (rutas=API, servicios=Backend), una
  // tarea acotada a un archivo que solo REFERENCIA otro como contrato no
  // debe reclutar también al dueño del referenciado: en single_file con
  // afectados declarados, obligatorios solo los dueños de los afectados.
  const namedPaths =
    options.incrementalScope === 'single_file' &&
    (options.affectedFiles || []).length > 0
      ? allNamedPaths.filter((p) =>
          (options.affectedFiles || []).some(
            (f) => f.replace(/\\/g, '/').replace(/^\.\//, '') === p
          )
        )
      : allNamedPaths;
  const mandatoryReasons = new Map<string, string>();
  const layerBlocksRole = (spec: string): boolean => {
    if (!hasLayerRestriction(analysis.layerRestriction)) return false;
    const only = analysis.layerRestriction!.onlyLayer;
    if (spec === 'fullstack_developer') return true;
    if (only === 'frontend' && ['backend_developer', 'api_developer', 'database_engineer'].includes(spec)) return true;
    if (only === 'backend' && spec === 'frontend_developer') return true;
    return false;
  };
  for (const namedPath of namedPaths) {
    for (const role of ownerRolesForPath(namedPath)) {
      if (layerBlocksRole(role)) continue;
      const cand = scored.find((c) => c.entry.specializedRole === role);
      if (cand && !mandatoryReasons.has(cand.entry.agent.id)) {
        mandatoryReasons.set(
          cand.entry.agent.id,
          `dueño de ${namedPath} nombrado en la tarea (Fase 14.9)`
        );
      }
      if (cand) break;
    }
  }
  for (const namedAgent of findNamedCatalogAgents(options.instruction, fullPool)) {
    const cand = scored.find((c) => c.entry.agent.id === namedAgent.id);
    if (!cand || layerBlocksRole(cand.entry.specializedRole)) continue;
    if (!mandatoryReasons.has(cand.entry.agent.id)) {
      mandatoryReasons.set(
        cand.entry.agent.id,
        `nombrado explícitamente en la tarea (Fase 14.9)`
      );
    }
  }
  const mandatoryCandidates = scored.filter((c) => mandatoryReasons.has(c.entry.agent.id));
  if (
    mandatoryCandidates.length > 0 &&
    explicitCount.max === undefined &&
    explicitCount.exact === undefined &&
    !explicitCount.all
  ) {
    teamCap = Math.max(teamCap, mandatoryCandidates.length);
    // Tarea acotada que nombra archivos concretos: el equipo son sus
    // dueños, sin ranuras genéricas de relleno (así entró el Frontend en
    // la tarea del schema). Construcción amplia (fullstack/enterprise/
    // 3D/auditoría) y número exacto conservan su equipo normal.
    if (
      namedPaths.length > 0 &&
      !analysis.crossLayerFeature &&
      ['bugfix_build', 'focused_analysis', 'specific_technical', 'simple_question'].includes(
        analysis.requestKind
      )
    ) {
      teamCap = mandatoryCandidates.length;
    }
  }

  interface TeamSlot {
    roles?: string[];
    any?: boolean;
    required?: boolean;
    minScore?: number;
  }

  const pickSlot = (slot: TeamSlot): boolean => {
    if (selectedScored.length >= teamCap) return false;
    const minScore = slot.required ? Number.NEGATIVE_INFINITY : slot.minScore ?? Math.max(32, topScore * 0.42);
    // La ranura respeta el orden de roles pedido: Backend antes que API,
    // constructor de capa antes que Programador generalista.
    const orderedCandidates = slot.any || !slot.roles
      ? scored
      : slot.roles.flatMap((role) =>
          scored.filter(
            (cand) =>
              cand.entry.specializedRole === role ||
              (role === 'creative' && cand.entry.agent.id === 'agent-designer')
          )
        );
    for (const cand of orderedCandidates) {
      if (cand.score < minScore) continue;
      if (!candidateAllowed(cand)) continue;
      if (
        options.allowWorkspaceWrite &&
        analysis.requestKind === 'bugfix_build' &&
        slot.required &&
        !cand.entry.agent.canWriteFiles &&
        cand.entry.specializedRole !== 'software_architect'
      ) {
        continue;
      }
      if (!canPick(cand)) continue;
      addCandidate(cand);
      return true;
    }
    return false;
  };

  const qualityRoles = ['testing_specialist', 'qa_engineer', 'code_reviewer', 'e2e_automation_engineer'];
  const architectureRoles = [
    'software_architect',
    'system_architect',
    'principal_engineer',
    'technical_planner',
  ];

  const buildSlots = (): TeamSlot[] => {
    // Fase 14.3: limitación explícita de capa = una sola ranura de esa capa.
    if (hasLayerRestriction(analysis.layerRestriction)) {
      return analysis.layerRestriction!.onlyLayer === 'frontend'
        ? [{ roles: ['frontend_developer'], required: true }]
        : [{ roles: ['backend_developer', 'api_developer'], required: true }];
    }
    // Fase 14.2: trabajo cruzado front+back = un constructor por capa con
    // dueños separados, también en reparación y en clasificaciones que no
    // son bugfix_build (p. ej. la frase «Conecta…» sin verbo de construcción
    // caía en análisis focalizado). Sin pisos: son exactamente esas 2
    // ranuras; auditorías, enterprise, fullstack y 3D conservan su equipo.
    if (
      analysis.crossLayerFeature &&
      hasBackendEvidence &&
      hasFrontendEvidence &&
      !['enterprise_platform', 'fullstack_app', 'security_audit', 'app_3d', 'simple_question', 'specific_technical'].includes(
        analysis.requestKind
      ) &&
      options.incrementalScope !== 'architectural'
    ) {
      return [
        { roles: ['backend_developer', 'api_developer'], required: true },
        { roles: ['frontend_developer'], required: true },
      ];
    }
    switch (analysis.requestKind) {
      case 'simple_question':
        return [{ any: true, required: true }];
      case 'specific_technical':
        return [
          { any: true, required: true },
          { any: true, minScore: Math.max(38, topScore * 0.62) },
        ];
      case 'focused_analysis':
      case 'research_docs': {
        if (contextTopicCentral) {
          const slots: TeamSlot[] = [{ roles: ['context_manager'], required: true }];
          if (/(memoria|skills)/i.test(lowerInstruction)) {
            slots.push({ roles: ['research_agent'], required: true });
          }
          if (/(truncamiento|archivos incompletos)/i.test(lowerInstruction)) {
            slots.push({ roles: ['build_fixer'], required: true });
          }
          slots.push({ any: true, minScore: Math.max(40, topScore * 0.6) });
          return slots;
        }
        return [
          { any: true, required: true },
          { any: true, minScore: Math.max(36, topScore * 0.55) },
          { any: true, minScore: Math.max(44, topScore * 0.68) },
        ];
      }
      case 'web_page':
        return [
          { roles: ['frontend_developer'], required: true },
          { roles: qualityRoles },
          hasVisualSeparateEvidence
            ? { roles: ['creative'] }
            : { roles: architectureRoles, minScore: Math.max(52, topScore * 0.72) },
        ];
      case 'software_tool':
        return [
          { roles: ['backend_developer', 'fullstack_developer', 'api_developer'], required: true },
          { roles: qualityRoles },
          { roles: architectureRoles, minScore: Math.max(52, topScore * 0.72) },
        ];
      case 'app_3d':
        return [
          { roles: ['frontend_developer'], required: true },
          { roles: ['creative'], required: hasVisualSeparateEvidence },
          { roles: ['performance_optimizer', 'performance_analyst', ...qualityRoles] },
          /(completa|completo|producci[oó]n)/i.test(lowerInstruction)
            ? { roles: architectureRoles, required: true }
            : { roles: architectureRoles, minScore: Math.max(56, topScore * 0.75) },
        ];
      case 'security_audit': {
        const slots: TeamSlot[] = [
          { roles: ['appsec_auditor', 'security_engineer'], required: true },
          { roles: ['code_reviewer', 'qa_engineer', 'testing_specialist'] },
        ];
        if (hasBackendEvidence) slots.push({ roles: ['backend_developer', 'api_developer'] });
        if (domainSet.has('secrets')) slots.push({ roles: ['secrets_auditor'], required: true });
        if (domainSet.has('dependencies')) slots.push({ roles: ['dependency_auditor'], required: true });
        if (domainSet.has('permissions')) slots.push({ roles: ['permission_auditor'], required: true });
        return slots;
      }
      case 'bugfix_build': {
        if (options.incrementalScope === 'architectural') {
          return [
            { roles: architectureRoles, required: true },
            { any: true, required: true },
            { roles: qualityRoles },
          ];
        }
        const constructorRoles: string[] = [];
        if (hasBuildEvidence) constructorRoles.push('build_fixer');
        if (hasBackendEvidence) constructorRoles.push('backend_developer', 'api_developer');
        if (hasFrontendEvidence) constructorRoles.push('frontend_developer');
        if (hasDatabaseEvidence) constructorRoles.push('database_engineer');
        constructorRoles.push('fullstack_developer', 'backend_developer', 'frontend_developer');
        // Fase 14.1: front + back explícito = un constructor por capa con
        // dueños separados en el plan, no un backend escribiendo React.
        if (analysis.crossLayerFeature && hasBackendEvidence && hasFrontendEvidence) {
          return [
            { roles: ['backend_developer', 'api_developer'], required: true },
            { roles: ['frontend_developer'], required: true },
          ];
        }
        const slots: TeamSlot[] = [{ roles: constructorRoles, required: true }];
        const affectedLayers = [hasBackendEvidence, hasFrontendEvidence, hasDatabaseEvidence].filter(
          Boolean
        ).length;
        if (affectedLayers >= 2 && analysis.complexityLevel !== 'simple') {
          slots.push({
            roles: ['backend_developer', 'api_developer', 'frontend_developer', 'database_engineer'],
            required: true,
          });
        }
        if (
          analysis.complexityLevel !== 'simple' &&
          (hasTestingEvidence || hasBuildEvidence || !options.incrementalMode)
        ) {
          slots.push({ roles: qualityRoles });
        }
        return slots;
      }
      case 'fullstack_app': {
        const slots: TeamSlot[] = [
          { roles: ['frontend_developer'], required: true },
          { roles: ['backend_developer', 'api_developer'], required: true },
        ];
        if (hasDatabaseEvidence) slots.push({ roles: ['database_engineer'], required: true });
        slots.push({ roles: qualityRoles, required: true });
        slots.push(
          hasSecuritySurfaceEvidence || /(login|autenticaci|auth)/i.test(lowerInstruction)
            ? { roles: ['appsec_auditor', 'security_engineer'], required: true }
            : { roles: architectureRoles, required: true }
        );
        return slots;
      }
      case 'enterprise_platform': {
        const slots: TeamSlot[] = [{ roles: architectureRoles, required: true }];
        if (hasFrontendEvidence) slots.push({ roles: ['frontend_developer'], required: true });
        if (hasBackendEvidence) slots.push({ roles: ['backend_developer', 'api_developer'], required: true });
        if (hasDatabaseEvidence) slots.push({ roles: ['database_engineer'], required: true });
        slots.push({ roles: qualityRoles, required: true });
        if (hasSecuritySurfaceEvidence) {
          slots.push({ roles: ['appsec_auditor', 'security_engineer', 'permission_auditor'], required: true });
        }
        if (domainSet.has('devops')) slots.push({ roles: ['devops_engineer'], required: true });
        if (domainSet.has('observability')) slots.push({ roles: ['observability_engineer'], required: true });
        if (domainSet.has('data_engineering')) slots.push({ roles: ['data_engineer'] });
        if (domainSet.has('integration')) slots.push({ roles: ['integration_specialist'] });
        if (domainSet.has('mobile')) slots.push({ roles: ['mobile_developer'] });
        if (domainSet.has('reliability')) slots.push({ roles: ['reliability_engineer'] });
        if (domainSet.has('release')) slots.push({ roles: ['release_manager'] });
        if (domainSet.has('documentation')) slots.push({ roles: ['documentation_agent'] });
        if (hasExternalResearchEvidence) slots.push({ roles: ['research_agent'] });
        return slots;
      }
      default:
        return [{ any: true, required: true }];
    }
  };

  if (explicitCount.all && explicitCount.max === undefined) {
    // Petición explícita afirmativa: todo el pool habilitado, sin recorte.
    for (const cand of scored) addCandidate(cand);
  } else {
    // Fase 14.9: primero los dueños/nombrados, con su motivo visible.
    for (const cand of mandatoryCandidates) {
      if (selectedScored.length >= teamCap) break;
      if (selectedIdSet.has(cand.entry.agent.id)) continue;
      cand.reason = `${mandatoryReasons.get(cand.entry.agent.id)} · ${cand.reason}`;
      addCandidate(cand);
    }
    for (const slot of buildSlots()) {
      if (selectedScored.length >= teamCap) break;
      pickSlot(slot);
    }
    if (selectedScored.length === 0 && scored.length > 0) {
      // Sin ranura con evidencia: el mejor candidato permitido, uno solo.
      const fallback = scored.find((c) => candidateAllowed(c)) || scored[0];
      addCandidate(fallback);
    }

    // Relleno solo cuando el usuario pidió un número exacto, o en tareas
    // amplias donde otra capa con evidencia fuerte todavía cabe en el techo.
    const wantsExactFill = explicitCount.exact !== undefined;
    const wantsBroadFill =
      !analysis.crossLayerFeature &&
      (analysis.requestKind === 'enterprise_platform' ||
        analysis.requestKind === 'focused_analysis' ||
        analysis.requestKind === 'research_docs');
    if (wantsExactFill || wantsBroadFill) {
      for (const cand of scored) {
        if (selectedScored.length >= teamCap) break;
        if (!candidateAllowed(cand)) continue;
        if (!wantsExactFill && cand.score < Math.max(44, topScore * 0.6)) continue;
        if (!canPick(cand)) continue;
        addCandidate(cand);
      }
    }
    if (wantsExactFill) {
      // Número exacto pedido: primero clústeres distintos (arriba); si aún
      // falta, secundarios por score, sin meta-agentes sin función.
      for (const cand of scored) {
        if (selectedScored.length >= teamCap) break;
        if (isMetaAgentRole(cand.entry.specializedRole)) continue;
        if (!canPick(cand, { allowClusterOverflow: true, allowFullstackConflict: true })) continue;
        addCandidate(cand);
      }
      for (const cand of scored) {
        if (selectedScored.length >= teamCap) break;
        if (!canPick(cand, { allowClusterOverflow: true, allowFullstackConflict: true })) continue;
        addCandidate(cand);
      }
    }

    // Personalizados: nombrado explícito entra siempre; coincidencia fuerte
    // compite por su ranura dentro del techo reemplazando a su equivalente.
    const namedCustoms = scored.filter((cand) => {
      if (cand.entry.isCatalogBuiltIn) return false;
      const name = cand.entry.agent.name.toLowerCase();
      return (
        (name.length >= 3 && lowerInstruction.includes(name)) ||
        lowerInstruction.includes(cand.entry.agent.id.toLowerCase())
      );
    });
    for (const cand of namedCustoms) {
      if (!selectedIdSet.has(cand.entry.agent.id)) addCandidate(cand);
    }
    for (const cand of scored) {
      if (cand.entry.isCatalogBuiltIn || cand.matchedKeywords.length < 2) continue;
      if (selectedIdSet.has(cand.entry.agent.id)) continue;
      if (selectedScored.length < teamCap && canPick(cand)) {
        addCandidate(cand);
        continue;
      }
      const cluster = agentClusterKey(cand.entry.agent);
      const sameClusterIdx = selectedScored
        .map((s, idx) => ({ s, idx }))
        .filter(({ s }) => agentClusterKey(s.entry.agent) === cluster)
        .sort((a, b) => a.s.score - b.s.score)[0]?.idx;
      const replaceIdx =
        sameClusterIdx ??
        (selectedScored.length > 1
          ? selectedScored
              .map((s, idx) => ({ s, idx }))
              .filter(({ s }) => s.entry.isCatalogBuiltIn)
              .sort((a, b) => a.s.score - b.s.score)[0]?.idx
          : undefined);
      if (replaceIdx !== undefined && cand.score > selectedScored[replaceIdx].score) {
        const removed = selectedScored[replaceIdx];
        selectedIdSet.delete(removed.entry.agent.id);
        const removedCluster = agentClusterKey(removed.entry.agent);
        clusterCounts.set(removedCluster, Math.max(0, (clusterCounts.get(removedCluster) || 1) - 1));
        selectedScored[replaceIdx] = cand;
        selectedIdSet.add(cand.entry.agent.id);
        clusterCounts.set(cluster, (clusterCounts.get(cluster) || 0) + 1);
      }
    }
  }

  const selectedAgents = selectedScored.map((s) => s.entry.agent);
  const dag = buildMultiWaveExecutionDag(selectedAgents, {}, {
    parallelMode: false,
    allowWorkspaceWrite: options.allowWorkspaceWrite,
  });

  // Assign disjoint authorizedPaths in incremental mode AND centralized domain ownership in multi-writer greenfield runs
  const scoreById = new Map(selectedScored.map((s) => [s.entry.agent.id, s]));
  const rawMemberPlans: AutonomousTeamMemberPlan[] = selectedAgents.map((ag) => {
    const sc = scoreById.get(ag.id)!;
    const waveIndex = dag.waveByAgentId.get(ag.id) ?? 0;
    return {
      agentId: ag.id,
      agentName: ag.name,
      role: ag.role,
      specializedRole: sc.entry.specializedRole,
      domain: sc.entry.domain,
      specialty: ag.specialty,
      score: sc.score,
      matchedCapabilities: sc.matchedTags,
      reason: sc.reason,
      waveIndex,
      dependsOnAgentIds: dag.dependencies[ag.id] || [],
      criticalDependencies: dag.criticalDependencies[ag.id] || [],
      optionalDependencies: dag.optionalDependencies[ag.id] || [],
      deliverable: ag.deliverable,
      incrementalMode: Boolean(options.incrementalMode),
      responsibility: buildTailoredResponsibility(ag, sc.entry.specializedRole, analysis, options.instruction),
    };
  });

  const memberPlans = assignCentralizedFileOwnership(rawMemberPlans, selectedAgents, {
    allowWorkspaceWrite: options.allowWorkspaceWrite,
    incrementalMode: options.incrementalMode,
    affectedFiles: options.affectedFiles,
    layerRestriction: analysis.layerRestriction,
  });

  return {
    analysis,
    selectedAgents,
    memberPlans,
    dag,
    totalCatalogAgents: options.allAgents.length,
  };
}

export function matchesDomainPathPattern(relPath: string, pattern: string): boolean {
  const normPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  const normPat = pattern.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  if (!normPath || !normPat) return false;
  if (normPat.endsWith('/**')) {
    const prefix = normPat.slice(0, -3);
    return normPath === prefix || normPath.startsWith(`${prefix}/`);
  }
  if (normPat.includes('*')) {
    const escaped = normPat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*');
    return new RegExp(`^${escaped}$`, 'i').test(normPath);
  }
  return normPath === normPat || normPath.startsWith(`${normPat}/`);
}

export function assignCentralizedFileOwnership(
  memberPlans: AutonomousTeamMemberPlan[],
  selectedAgents: AgentProfile[],
  options: {
    allowWorkspaceWrite?: boolean;
    incrementalMode?: boolean;
    affectedFiles?: string[];
    layerRestriction?: LayerRestriction;
  }
): AutonomousTeamMemberPlan[] {
  const agentById = new Map(selectedAgents.map((a) => [a.id, a]));
  // Fase 14.3: la propiedad se restringe a la capa permitida; los archivos
  // de la capa prohibida no entran en authorizedPaths de nadie.
  const affectedList = (options.affectedFiles || []).filter(Boolean).filter((f) => {
    if (!hasLayerRestriction(options.layerRestriction)) return true;
    const layer = classifyPathLayer(f);
    return layer === 'shared' || !options.layerRestriction!.forbiddenLayers.includes(layer);
  });

  if (options.incrementalMode && affectedList.length > 0) {
    const authorizedByAgentId = new Map<string, string[]>();
    const writers = memberPlans.filter((m) => agentById.get(m.agentId)?.canWriteFiles);
    if (writers.length <= 1) {
      const single = writers[0] || memberPlans[0];
      if (single) authorizedByAgentId.set(single.agentId, [...affectedList]);
    } else {
      for (const w of writers) authorizedByAgentId.set(w.agentId, []);
      for (const filePath of affectedList) {
        const lowerFile = filePath.toLowerCase();
        let owner = writers[0];
        // Fase 14.1: backend primero — «backend/src/routes/tasks.ts»
        // contiene «src/» y caía en el dueño frontend.
        if (/(^|\/)(backend|server|api|routes?|controllers?|middlewares?)\//.test(lowerFile)) {
          owner =
            writers.find((w) => ['backend_developer', 'api_developer', 'fullstack_developer'].includes(w.specializedRole || '')) ||
            owner;
        } else if (/\.(tsx|jsx|css|scss|html)$/i.test(lowerFile) || /(^|\/)(frontend|client|web|src)\//.test(lowerFile) || /(components?|pages?|views?|styles?)\//.test(lowerFile)) {
          owner =
            writers.find((w) => ['frontend_developer', 'fullstack_developer'].includes(w.specializedRole || '')) ||
            owner;
        } else if (/(schema|prisma|drizzle|migration|database|db\/|\.sql$)/.test(lowerFile)) {
          owner =
            writers.find((w) => ['database_engineer', 'backend_developer', 'fullstack_developer'].includes(w.specializedRole || '')) ||
            owner;
        }
        authorizedByAgentId.get(owner.agentId)!.push(filePath);
      }
    }
    return memberPlans.map((m) => {
      const auth = authorizedByAgentId.get(m.agentId);
      return auth ? { ...m, authorizedPaths: auth, ownedPathPatterns: [...auth] } : m;
    });
  }

  const writerPlans = memberPlans.filter((m) => {
    const ag = agentById.get(m.agentId);
    return Boolean(ag && (ag.canWriteFiles || ag.role === 'developer' || ag.role === 'designer'));
  });
  if (!options.allowWorkspaceWrite || writerPlans.length <= 1) {
    // Fase 14.3: incluso con un solo escritor, la propiedad queda acotada
    // a la capa permitida para que el plan compartido lo muestre y la
    // guarda de escritura lo haga cumplir.
    if (options.allowWorkspaceWrite && hasLayerRestriction(options.layerRestriction)) {
      const only = options.layerRestriction!.onlyLayer;
      const patterns =
        only === 'frontend'
          ? ['frontend/**', 'client/**', 'web/**', 'src/**', 'index.html']
          : ['backend/**', 'server/**', 'api/**', 'routes/**', 'controllers/**', 'middlewares/**'];
      return memberPlans.map((m) =>
        writerPlans.some((w) => w.agentId === m.agentId)
          ? { ...m, ownedPathPatterns: patterns }
          : m
      );
    }
    return memberPlans;
  }

  const hasRole = (role: string) =>
    writerPlans.some((w) => w.specializedRole === role);
  const hasToolingOwner = hasRole('devops_engineer') || hasRole('build_fixer');
  const hasDesignerWriter = writerPlans.some((w) => w.role === 'designer' && agentById.get(w.agentId)?.canWriteFiles);
  const hasBackendWriter = writerPlans.some((w) =>
    ['backend_developer', 'api_developer', 'database_engineer'].includes(w.specializedRole || '')
  );
  const hasFrontendWriter = hasRole('frontend_developer');

  const SHARED_FILES = ['package.json', 'tsconfig.json', 'index.html', 'src/types/index.ts'];
  const TOOLING_PATTERNS = [...ROLE_OWNED_PATTERNS.build_fixer];

  return memberPlans.map((m) => {
    const ag = agentById.get(m.agentId);
    if (!ag || (!ag.canWriteFiles && ag.role !== 'developer' && ag.role !== 'designer')) {
      return m;
    }
    const spec = String(m.specializedRole || m.role || '').toLowerCase();
    let ownedPathPatterns: string[] = [];
    let proposalOnlyPaths: string[] = [];

    // Fase 35: patrones diferenciados por rol (ROLE_OWNED_PATTERNS). Si la
    // contraparte no está en el equipo, el presente hereda su zona para
    // que ningún archivo quede sin dueño por ausencia.
    if (spec === 'devops_engineer') {
      ownedPathPatterns = [
        ...ROLE_OWNED_PATTERNS.devops_engineer,
        ...(hasRole('build_fixer') ? [] : TOOLING_PATTERNS),
      ];
      proposalOnlyPaths = ['index.html', 'src/**'];
    } else if (spec === 'build_fixer') {
      ownedPathPatterns = [
        ...TOOLING_PATTERNS,
        ...(hasRole('devops_engineer')
          ? []
          : ['Dockerfile', 'docker-compose.*', '.github/**']),
      ];
      proposalOnlyPaths = ['index.html', 'src/**'];
    } else if (spec === 'database_engineer') {
      ownedPathPatterns = [...ROLE_OWNED_PATTERNS.database_engineer];
      proposalOnlyPaths = ['package.json', 'backend/**', 'server/**', 'src/types/index.ts'];
    } else if (spec === 'backend_developer') {
      // Backend: servicios y resto del servidor; rutas/contratos son de
      // API si está (la revisión del plan recorta backend/** ahí).
      ownedPathPatterns = [
        ...ROLE_OWNED_PATTERNS.backend_developer,
        ...(hasRole('api_developer') ? [] : ROLE_OWNED_PATTERNS.api_developer),
      ];
      proposalOnlyPaths = [
        'package.json',
        'tsconfig.json',
        'src/types/index.ts',
        ...(hasRole('api_developer')
          ? ['api/**', 'routes/**', 'controllers/**', 'contracts/**']
          : []),
      ];
    } else if (spec === 'api_developer') {
      // API: contratos, rutas y controladores.
      ownedPathPatterns = [
        ...ROLE_OWNED_PATTERNS.api_developer,
        ...(hasRole('backend_developer')
          ? []
          : ['backend/**', 'server/**', 'middleware/**', 'middlewares/**']),
      ];
      proposalOnlyPaths = [
        'package.json',
        'tsconfig.json',
        'src/types/index.ts',
        ...(hasRole('backend_developer') ? ['backend/**', 'server/**'] : []),
      ];
    } else if (ag.role === 'designer' && hasFrontendWriter) {
      ownedPathPatterns = ['src/styles/**', 'src/index.css', 'src/App.css', 'public/assets/**'];
      proposalOnlyPaths = ['index.html', 'src/components/**', 'tailwind.config.*'];
    } else if (spec === 'frontend_developer') {
      ownedPathPatterns = [
        'frontend/**',
        'client/**',
        'web/**',
        'index.html',
        'src/main.*',
        'src/App.*',
        'src/types/**',
        'src/components/**',
        'src/pages/**',
        'src/hooks/**',
        'src/utils/**',
        'src/context/**',
        ...(hasDesignerWriter ? [] : ['src/styles/**', 'src/index.css', 'src/App.css']),
        ...(hasToolingOwner ? [] : TOOLING_PATTERNS),
      ];
      proposalOnlyPaths = hasToolingOwner ? ['package.json', 'tsconfig.json', 'vite.config.*', 'tailwind.config.*'] : ['package.json'];
    } else if (spec === 'fullstack_developer') {
      // Programador: sin carpeta genérica compartida; su zona depende de
      // qué capas ya tienen dueño en el equipo.
      ownedPathPatterns = hasFrontendWriter && hasBackendWriter
        ? [...ROLE_OWNED_PATTERNS.fullstack_developer]
        : hasFrontendWriter
          ? [
              ...ROLE_OWNED_PATTERNS.backend_developer,
              ...ROLE_OWNED_PATTERNS.api_developer,
              'src/services/**',
            ]
          : ['frontend/**', 'src/**', 'index.html'];
      proposalOnlyPaths = SHARED_FILES;
    } else if (spec === 'testing_specialist') {
      ownedPathPatterns = [
        ...ROLE_OWNED_PATTERNS.testing_specialist,
        ...(hasRole('e2e_automation_engineer')
          ? []
          : ROLE_OWNED_PATTERNS.e2e_automation_engineer),
      ];
      proposalOnlyPaths = ['package.json', 'vite.config.*'];
    } else if (spec === 'e2e_automation_engineer') {
      ownedPathPatterns = [
        ...ROLE_OWNED_PATTERNS.e2e_automation_engineer,
        ...(hasRole('testing_specialist')
          ? []
          : ROLE_OWNED_PATTERNS.testing_specialist),
      ];
      proposalOnlyPaths = ['package.json', 'vite.config.*'];
    } else if (ROLE_OWNED_PATTERNS[spec]) {
      // Mobile, Data Pipeline, Integration, Reliability, Observability,
      // Performance Optimizer, Release Manager, Documentador, Refactoring
      // (este último sin carpeta propia: propone al dueño).
      ownedPathPatterns = [...ROLE_OWNED_PATTERNS[spec]];
      proposalOnlyPaths =
        spec === 'refactoring_specialist'
          ? [...SHARED_FILES, 'src/**', 'backend/**', 'server/**']
          : SHARED_FILES;
    } else {
      // Rol escritor desconocido: ninguna carpeta genérica compartida
      // (antes src/modules/** para ocho roles). Escribe solo rutas
      // exactas declaradas/autorizadas; el resto, propuesta.
      ownedPathPatterns = [];
      proposalOnlyPaths = SHARED_FILES;
    }

    return {
      ...m,
      ownedPathPatterns: Array.from(new Set(ownedPathPatterns)),
      proposalOnlyPaths: Array.from(new Set(proposalOnlyPaths)),
    };
  });
}

function buildTailoredResponsibility(
  agent: AgentProfile,
  specializedRole: string,
  analysis: RequestDomainAnalysis,
  instruction: string
): string {
  const shortObj = instruction.trim().slice(0, 180);
  // Fase 36: el Diseñador (specializedRole frontend_developer) no
  // construye la interfaz: cierra tokens/estilos en la sub-ola previa.
  if (isDesignerAgent(agent)) {
    return `Cerrar tokens y estilos del sistema de diseño (colores, tipografía, espaciado, estados) antes de que Frontend escriba, para: ${shortObj}`;
  }
  switch (specializedRole) {
    case 'principal_engineer':
      return `Definir decisiones técnicas transversales, tradeoffs y estándares de calidad para: ${shortObj}`;
    case 'software_architect':
      return `Diseñar la arquitectura modular y límites de módulos; si no hay API en el equipo, firmas tú el contrato congelado (endpoints, DTO, errores, props y tipos compartidos) antes de que las capas escriban, para: ${shortObj}`;
    case 'system_architect':
      return `Diseñar persistencia, resiliencia, concurrencia y observabilidad del sistema para: ${shortObj}`;
    case 'technical_planner':
      return `Descomponer entregables, archivos objetivo, dependencias y criterios de aceptación para: ${shortObj}`;
    case 'requirements_analyst':
      return `Extraer requisitos funcionales/no funcionales, supuestos y casos límite de: ${shortObj}`;
    case 'research_agent':
      return `Contrastar fuentes, referencias técnicas y evidencia disponible sobre: ${shortObj}`;
    case 'backend_developer':
      return `Implementar servicios backend contra el contrato congelado firmado por Arquitecto/API (DTO y errores exactos, sin redefinirlos), lógica de negocio, validación y control de acceso para: ${shortObj}`;
    case 'frontend_developer':
      return `Construir interfaz React/HTML/TypeScript moderna, tipada y con estados completos para: ${shortObj}`;
    case 'api_developer':
      return `Firmar primero el contrato congelado (artefacto único validado: endpoints, método, DTO de entrada/salida, errores, props de componentes compartidos y tipos compartidos) y luego implementar rutas/controladores HTTP/REST/SSE exactos a ese contrato para: ${shortObj}`;
    case 'database_engineer':
      return `Modelar esquema de base de datos, relaciones, índices y migraciones seguras para: ${shortObj}`;
    case 'devops_engineer':
      return `Fundación en ola 0: configurar build, scripts, variables de entorno y reproducibilidad de despliegue antes de que las capas escriban, para: ${shortObj}`;
    case 'mobile_developer':
      return `Garantizar adaptabilidad móvil, viewport responsive y experiencia táctil consumiendo el contrato congelado exacto (endpoints/DTO sin redefinir) para: ${shortObj}`;
    case 'fullstack_developer':
      return `Integrar código funcional de extremo a extremo respetando la arquitectura definida para: ${shortObj}`;
    case 'code_reviewer':
      return `Revisar diffs, contratos tipados, casos límite y regresiones sobre los artefactos generados.`;
    case 'qa_engineer':
      return `Validar criterios de aceptación, flujos negativos y escenarios end-to-end reales.`;
    case 'testing_specialist':
      return `Diseñar y verificar pruebas unitarias/integración reproducibles sin mocks frágiles.`;
    case 'build_fixer':
      return `Diagnosticar y corregir errores de compilación, sintaxis o bundling detectados en la ejecución.`;
    case 'refactoring_specialist':
      return `Reducir duplicación y mejorar cohesión estructural preservando contratos públicos.`;
    case 'performance_analyst':
      return `Detectar cuellos de botella de renderizado, latencia, memoria o I/O y proponer mejoras.`;
    case 'security_engineer':
    case 'appsec_auditor':
      return `Auditar seguridad OWASP, sanitización, traversal, autenticación y superficies de ataque.`;
    case 'dependency_auditor':
      return `Inspeccionar dependencias declaradas, versiones y riesgos de cadena de suministro.`;
    case 'secrets_auditor':
      return `Escanear credenciales hardcodeadas, tokens o fugas de secretos en código y configuración.`;
    case 'permission_auditor':
      return `Verificar privilegio mínimo, RBAC, tokens de aprobación y separación de roles.`;
    case 'documentation_agent':
      return `Redactar documentación técnica, arquitectura, guías de uso e informe consolidado verificable.`;
    case 'learning_agent':
      return `Extraer patrones reutilizables y aprendizajes verificados de la ejecución.`;
    case 'evaluation_agent':
      return `Evaluar coherencia técnica, cobertura de requisitos y calidad de las salidas del equipo.`;
    case 'context_manager':
      return `Mapear el grafo de archivos y contratos críticos del proyecto para el equipo.`;
    case 'model_routing_specialist':
      return `Optimizar asignación de proveedores/modelos según capacidad, latencia y disponibilidad.`;
    case 'agent_supervisor':
      return `Supervisar avances inter-ola, arbitrar contradicciones y verificar evidencias antes del cierre.`;
    case 'integration_specialist':
      return `Integrar servicios y capas contra el contrato congelado exacto (endpoints/DTO/errores sin redefinir); si el contrato no alcanza, propones el cambio al firmante para: ${shortObj}`;
    case 'creative':
      return `Aportar dirección artística, narrativa visual y experiencia conceptual diferenciadora para: ${shortObj}`;
    default:
      return analysis.requestKind === 'simple_question'
        ? `Responder de forma clara, precisa y directa desde tu especialidad (${agent.specialty}): ${shortObj}`
        : `Aplicar tu especialidad (${agent.specialty}) para resolver e integrar: ${shortObj}`;
  }
}

export function buildStructuredExecutionPlan(options: {
  instruction: string;
  selection: AutonomousSelectionResult;
  planSummary?: string;
  taskOverrides?: Record<string, string>;
  dependencyOverrides?: Record<string, string[]>;
}): StructuredExecutionPlan {
  const { analysis, memberPlans, dag, totalCatalogAgents } = options.selection;
  const responsibilities: Record<string, string> = {};
  const updatedMembers = memberPlans.map((m) => {
    const task = options.taskOverrides?.[m.agentId] || m.responsibility;
    const deps = options.dependencyOverrides?.[m.agentId] || m.dependsOnAgentIds;
    responsibilities[m.agentId] = task;
    return {
      ...m,
      responsibility: task,
      dependsOnAgentIds: deps,
    };
  });

  const functionalRequirements: string[] = [
    `Resolver el objetivo solicitado: ${options.instruction.trim().slice(0, 220)}`,
  ];
  if (analysis.detectedDomains.includes('frontend') || analysis.detectedDomains.includes('ui_ux')) {
    functionalRequirements.push('Entregar interfaz interactiva, estados claros y diseño responsive.');
  }
  if (analysis.detectedDomains.includes('backend') || analysis.detectedDomains.includes('api')) {
    functionalRequirements.push('Exponer endpoints/servicios validados con manejo estructurado de errores.');
  }
  if (analysis.detectedDomains.includes('database')) {
    functionalRequirements.push('Modelar persistencia consistente, índices y esquema migrable.');
  }

  const technicalRequirements: string[] = [
    'Tipado estricto y contratos consistentes entre módulos.',
    'Uso de herramientas reales sobre workspace, documentos o diagnósticos cuando existan.',
  ];
  if (analysis.detectedDomains.includes('security') || analysis.detectedDomains.includes('appsec')) {
    technicalRequirements.push('Validación de entradas, cero secretos expuestos y control de permisos.');
  }
  if (analysis.detectedDomains.includes('testing') || analysis.detectedDomains.includes('qa')) {
    technicalRequirements.push('Verificación mediante diagnósticos estáticos, pruebas y build checks.');
  }

  const validations = [
    'Comprobación de coherencia entre olas y detección automática de contradicciones.',
    'Diagnóstico estático de código y auditoría de seguridad cuando hay artefactos de código.',
    'Síntesis central unificada verificando qué agentes completaron y qué archivos se tocaron.',
  ];

  const architecture =
    options.planSummary?.trim() ||
    `${analysis.rationale} Ejecución organizada en ${dag.waves.length} ola(s) topológica(s) con bus inter-agente y consenso.`;

  const coordinator =
    updatedMembers.find((m) => m.specializedRole === 'agent_supervisor') ||
    updatedMembers.find((m) =>
      ['principal_engineer', 'software_architect', 'system_architect', 'technical_planner'].includes(
        m.specializedRole || ''
      )
    ) ||
    updatedMembers[0];

  const scopeBoundaries = [
    'Cada agente ejecuta exclusivamente su responsabilidad asignada y no modifica áreas ajenas sin autorización del coordinador.',
    'Las dependencias entre olas respetan el orden topológico semántico (DAG acíclico).',
    'No se permiten operaciones destructivas ni cambios en archivos protegidos (.env, reglas de seguridad, credenciales).',
  ];

  const conflictZoneSet = new Set<string>();
  const writerMembers = updatedMembers.filter((m) => (m.ownedPathPatterns && m.ownedPathPatterns.length > 0) || (m.proposalOnlyPaths && m.proposalOnlyPaths.length > 0));
  if (writerMembers.length > 1) {
    for (const shared of ['package.json', 'tsconfig.json', 'vite.config.ts', 'tailwind.config.cjs', 'index.html', 'src/types/index.ts']) {
      conflictZoneSet.add(shared);
    }
  }

  return {
    objective: options.instruction.trim(),
    functionalRequirements,
    technicalRequirements,
    architecture,
    participatingAgents: updatedMembers,
    responsibilities,
    dependencies: dag.dependencies,
    criticalDependencies: dag.criticalDependencies,
    optionalDependencies: dag.optionalDependencies,
    dagValidated: dag.dagValidated,
    dagCycleWarnings: dag.dagCycleWarnings,
    fileConflictZones: Array.from(conflictZoneSet),
    waves: dag.waves,
    validations,
    expectedOutcome:
      analysis.requestKind === 'simple_question'
        ? 'Respuesta directa, precisa y sin sobrecarga innecesaria de agentes.'
        : 'Entregable técnico unificado, verificado por herramientas reales y libre de contradicciones críticas.',
    requestKind: analysis.requestKind,
    complexityLevel: analysis.complexityLevel,
    detectedDomains: analysis.detectedDomains,
    totalCatalogAgents,
    selectionRationale: analysis.rationale,
    coordinatorAgentId: coordinator?.agentId,
    coordinatorAgentName: coordinator?.agentName,
    scopeBoundaries,
  };
}

export function formatStructuredPlanSummary(plan: StructuredExecutionPlan): string {
  const wavesDesc = plan.waves
    .map((w) => `Ola ${w.waveIndex + 1} (${w.focus}): ${w.agentIds.length} agente(s)`)
    .join(' → ');
  return [
    `1. Objetivo: ${plan.objective.slice(0, 260)}`,
    `2. Selección autónoma: ${plan.participatingAgents.length}/${plan.totalCatalogAgents} agentes (${plan.complexityLevel}) — ${plan.selectionRationale}`,
    `3. Dominios detectados: ${plan.detectedDomains.length > 0 ? plan.detectedDomains.join(', ') : 'consulta general'}`,
    `4. Orden de ejecución por olas: ${wavesDesc}`,
    `5. Arquitectura y validación: ${plan.architecture}`,
  ].join('\n');
}

export function evaluateMidRunAdaptation(options: {
  allAgents: AgentProfile[];
  activeAgentIds: Set<string>;
  completedExecutions: GlobalAgentExecution[];
  pendingAgents: AgentProfile[];
  liveNotes: GlobalLiveNote[];
  roundNumber: number;
  currentWaveIndex: number;
  hadAuditorErrors: boolean;
  contradictions: string[];
  allowWorkspaceWrite: boolean;
  incrementalMode?: boolean;
  /** Reclutamientos por adaptación ya hechos en esta corrida. */
  alreadyRecruitedCount?: number;
  /** Reclutamientos ya hechos por notas en vivo en esta corrida. */
  liveNoteRecruitedCount?: number;
  /** Techo de adaptación de la corrida: 2 normal, 3 enterprise/equipo grande, 0 sin adaptación. */
  maxRecruitmentsThisRun?: number;
  /** El usuario amplió explícitamente el alcance en una nota en vivo. */
  explicitScopeExpansion?: boolean;
  /** Fase 14.9/18.1: bloqueos por propiedad registrados en la corrida. */
  ownershipBlocks?: Array<{
    path: string;
    agentId?: string;
    /** Fase 18.1: dueño conocido y si ya cayó (error/bloqueado/desconectado). */
    ownerAgentId?: string;
    ownerDown?: boolean;
  }>;
  /** Fase 14.9: rutas concretas nombradas en la instrucción original. */
  instructionNamedPaths?: string[];
  /** Fase 14.9: pases al dueño ya hechos en esta corrida (máximo 1). */
  alreadyOwnershipHandoffs?: number;
}): {
  recruit: Array<{
    agent: AgentProfile;
    reason: string;
    source: 'evidence' | 'live_note' | 'ownership_handoff';
    handoffPath?: string;
  }>;
  retireAgentIds: Array<{ agentId: string; reason: string }>;
  events: TeamAdaptationEvent[];
} {
  const recruit: Array<{
    agent: AgentProfile;
    reason: string;
    source: 'evidence' | 'live_note' | 'ownership_handoff';
    handoffPath?: string;
  }> = [];
  const retireAgentIds: Array<{ agentId: string; reason: string }> = [];
  const events: TeamAdaptationEvent[] = [];

  // Fase 14.9/18.1: un bloqueo por propiedad no es «sin novedad». Hay
  // pase si el archivo fue nombrado en la tarea O si su dueño cayó
  // (error/bloqueado/desconectado) o no está en el equipo: en el caso
  // Ajustes los archivos no venían nombrados y el trabajo quedó huérfano.
  const isNamedBlock = (b: { path: string }) =>
    (options.instructionNamedPaths || []).some(
      (p) => p.toLowerCase() === b.path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
    );
  const ownershipHandoffPending =
    (options.alreadyOwnershipHandoffs ?? 0) < 1 &&
    (options.ownershipBlocks || []).some(
      (b) =>
        isNamedBlock(b) ||
        b.ownerDown === true ||
        (b.ownerAgentId !== undefined && !options.activeAgentIds.has(b.ownerAgentId))
    );
  if (
    options.incrementalMode &&
    !ownershipHandoffPending &&
    !options.hadAuditorErrors &&
    options.contradictions.length === 0 &&
    options.liveNotes.length === 0 &&
    options.completedExecutions.every(
      (e) =>
        e.status === 'completed' &&
        !(e.toolLogs || []).some((tl) => tl.status === 'error' && !tl.nonBlocking && !tl.degraded)
    )
  ) {
    return { recruit, retireAgentIds, events };
  }

  const combinedOutputs = options.completedExecutions.map((e) => e.output).join('\n');
  const realToolErrors = options.completedExecutions.flatMap((e) =>
    (e.toolLogs || []).filter((tl) => tl.status === 'error' && !tl.nonBlocking && !tl.degraded)
  );
  const hasToolErrors = realToolErrors.length > 0;
  // Fase 11: Build Fixer solo por error real de herramienta/compilación/
  // validación, no porque una salida mencione la palabra "error".
  const hasBuildOrSyntaxSignal =
    realToolErrors.some((tl) =>
      /(build|compil|tsc|typecheck|syntax|sintaxis|valid|lint|bundle|vite)/i.test(
        `${tl.tool} ${tl.summary || ''} ${tl.target || ''}`
      )
    ) ||
    hasRealErrorEvidence(
      combinedOutputs,
      /(syntax error|typescript error|no compila|fall[oó]\s+(?:el\s+)?build|error de sintaxis|referencia rota|tsc\s+error|error\s+ts\d{4}|failed to resolve import)/i
    );
  const hasConcreteSecretSignal = hasRealErrorEvidence(
    combinedOutputs,
    /(secreto|api key|credencial|token)[^.\n]{0,60}(expuest|hardcode|en claro|filtr|compromet)|hardcode[^.\n]{0,40}(secreto|api key|credencial|token)/i
  );
  const hasSecuritySignal =
    hasConcreteSecretSignal ||
    hasRealErrorEvidence(
      combinedOutputs,
      /(vulnerabilidad (?:cr[ií]tica|alta|confirmada|detectada|encontrada)|xss|ssrf|sql injection|inyecci[oó]n sql|path traversal|riesgo cr[ií]tico|owasp[^.\n]{0,40}(?:hallazgo|vulnerabilidad|riesgo))/i
    ) ||
    options.contradictions.some((c) => /auditor|riesgo|seguridad/i.test(c));
  const hasTestFailureSignal =
    options.completedExecutions.some((e) =>
      (e.toolLogs || []).some((tl) => tl.tool === 'run_tests' && tl.status === 'error')
    ) ||
    hasRealErrorEvidence(
      combinedOutputs,
      /(pruebas?\s+fall(?:aron|an|o)|test(?:s)?\s+failed|regresi[oó]n detectada|hueco de cobertura demostrado|sin cobertura en)/i
    );

  // Fase 11: máximo 1 reclutamiento por ola y techo por corrida; si ya hay
  // un agente activo o pendiente del mismo clúster, no entra otro.
  const maxThisRun = options.maxRecruitmentsThisRun ?? 2;
  const alreadyRecruited = options.alreadyRecruitedCount ?? 0;
  const occupiedClusters = new Set<string>();
  for (const id of options.activeAgentIds) {
    const active = options.allAgents.find((a) => a.id === id);
    if (active) occupiedClusters.add(agentClusterKey(active));
  }
  for (const pending of options.pendingAgents) {
    occupiedClusters.add(agentClusterKey(pending));
  }

  const tryRecruit = (
    agent: AgentProfile | undefined,
    reason: string,
    source: 'evidence' | 'live_note' | 'ownership_handoff',
    opts: { bypassClusterAndCap?: boolean; handoffPath?: string } = {}
  ): boolean => {
    if (!agent || recruit.length >= 1) return false;
    if (!opts.bypassClusterAndCap && alreadyRecruited + recruit.length >= maxThisRun) return false;
    if (options.activeAgentIds.has(agent.id) || !agent.enabled) return false;
    const cluster = agentClusterKey(agent);
    if (!opts.bypassClusterAndCap && occupiedClusters.has(cluster)) return false;
    occupiedClusters.add(cluster);
    recruit.push({ agent, reason, source, handoffPath: opts.handoffPath });
    events.push({
      id: `adapt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      action: 'recruited',
      agentId: agent.id,
      agentName: agent.name,
      role: agent.role,
      specializedRole: agent.specializedRole,
      reason,
      waveIndex: options.currentWaveIndex + 1,
      roundNumber: options.roundNumber,
    });
    return true;
  };
  const byId = (id: string) => options.allAgents.find((a) => a.id === id && a.enabled !== false);

  // Fase 14.9/18.1: pase al dueño y reemplazo. Si un agente quedó
  // bloqueado por propiedad y el dueño no está en el equipo, entra el
  // dueño; si el dueño cayó por proveedor, entra un reemplazo del mismo
  // rol que hereda la propiedad. Una vez por corrida en esta vía; el
  // resto lo recoge la ronda final de reparación (Fase 18.1).
  if (ownershipHandoffPending) {
    for (const block of options.ownershipBlocks || []) {
      const path = block.path.replace(/\\/g, '/').replace(/^\.\//, '');
      const eligible =
        isNamedBlock(block) ||
        block.ownerDown === true ||
        (block.ownerAgentId !== undefined && !options.activeAgentIds.has(block.ownerAgentId));
      if (!eligible) continue;
      // Reemplazo: mismo rol dueño, pero otro agente si el dueño cayó.
      const ownerAgent = block.ownerAgentId
        ? options.allAgents.find((a) => a.id === block.ownerAgentId)
        : undefined;
      const candidateRoles = ownerAgent?.specializedRole
        ? [String(ownerAgent.specializedRole).toLowerCase()]
        : ownerRolesForPath(path);
      for (const role of candidateRoles) {
        const candidates = options.allAgents.filter(
          (a) =>
            a.enabled &&
            String(a.specializedRole || '').toLowerCase() === role &&
            (!block.ownerDown || a.id !== block.ownerAgentId)
        );
        // Si el dueño cayó y no hay otro del rol, el Build Fixer hereda.
        if (candidates.length === 0 && block.ownerDown) {
          const fixer = byId('agent-build-fixer');
          if (fixer) candidates.push(fixer);
        }
        let recruited = false;
        for (const owner of candidates) {
          if (
            tryRecruit(
              owner,
              block.ownerDown
                ? `Reemplazo de dueño (Fase 18.1): el dueño de ${path} cayó y el trabajo quedó huérfano; ${owner.name} hereda su propiedad y su lista de pendientes en la misma corrida.`
                : `Pase al dueño (Fase 14.9/18.1): un agente quedó bloqueado por propiedad de ${path}; entra su dueño (${owner.name}) en la misma corrida con la propuesta ya escrita.`,
              'ownership_handoff',
              { bypassClusterAndCap: true, handoffPath: path }
            )
          ) {
            recruited = true;
            break;
          }
        }
        if (!recruited && block.ownerDown) {
          const fixer = byId('agent-build-fixer');
          if (
            fixer &&
            tryRecruit(
              fixer,
              `Reemplazo de dueño (Fase 18.1): el dueño de ${path} cayó y no hay otro agente de su rol disponible; ${fixer.name} hereda su propiedad y su lista de pendientes.`,
              'ownership_handoff',
              { bypassClusterAndCap: true, handoffPath: path }
            )
          ) {
            recruited = true;
          }
        }
        if (recruited) break;
      }
      if (recruit.length > 0) break;
    }
  }

  if (recruit.length === 0 && hasBuildOrSyntaxSignal) {
    tryRecruit(
      byId('agent-build-fixer'),
      'Error real de compilación/validación detectado durante la ejecución; reclutado para reparación quirúrgica.',
      'evidence'
    );
  }
  if (recruit.length === 0 && hasSecuritySignal) {
    if (hasConcreteSecretSignal) {
      tryRecruit(
        byId('agent-secrets-auditor'),
        'Exposición concreta de credenciales detectada; reclutado Secrets Auditor.',
        'evidence'
      );
    }
    if (recruit.length === 0) {
      tryRecruit(
        byId('agent-appsec-auditor'),
        'Hallazgo concreto de seguridad detectado; reclutado para auditoría OWASP focalizada.',
        'evidence'
      );
    }
  }
  if (recruit.length === 0 && hasTestFailureSignal) {
    tryRecruit(
      byId('agent-testing-specialist'),
      'Pruebas fallidas o hueco demostrado detectados; reclutado Testing Specialist para validación de regresión.',
      'evidence'
    );
  }

  // Nota en vivo: máximo 1 reclutamiento por corrida salvo ampliación
  // explícita del alcance pedida por el usuario.
  const liveNoteAlready = options.liveNoteRecruitedCount ?? 0;
  if (
    recruit.length === 0 &&
    options.liveNotes.length > 0 &&
    (liveNoteAlready < 1 || options.explicitScopeExpansion)
  ) {
    const noteText = options.liveNotes.map((n) => n.content).join(' ');
    const noteTokens = new Set(tokenizeKeywords(noteText));
    const unrecruited = options.allAgents.filter(
      (a) => a.enabled && !options.activeAgentIds.has(a.id)
    );
    const indexed = buildAgentCapabilityIndex(unrecruited);
    const rankedMatches: Array<{ cand: (typeof indexed)[number]; hits: number; matched: string[] }> = [];
    for (const cand of indexed) {
      if (isMetaAgentRole(cand.specializedRole)) continue;
      let hits = 0;
      const matched: string[] = [];
      for (const tok of noteTokens) {
        if (cand.tokens.has(tok)) {
          hits += 1;
          matched.push(tok);
        }
      }
      if (hits >= 2) rankedMatches.push({ cand, hits, matched });
    }
    rankedMatches.sort((a, b) => b.hits - a.hits);
    const best = rankedMatches[0];
    if (best) {
      tryRecruit(
        best.cand.agent,
        `Nota en vivo del usuario introdujo nuevos requisitos (${best.matched.slice(0, 3).join(', ')}); especialista añadido dinámicamente.`,
        'live_note'
      );
    }
  }

  // Retire redundant pending agents ONLY if code was NOT touched and no issues exist and an earlier specialist already provided a complete direct answer
  const anyTouched = options.completedExecutions.some((e) => (e.touchedFiles || []).length > 0);
  if (
    !options.allowWorkspaceWrite &&
    !anyTouched &&
    !hasToolErrors &&
    !hasSecuritySignal &&
    options.contradictions.length === 0 &&
    options.completedExecutions.length > 0 &&
    options.pendingAgents.length > 0 &&
    options.completedExecutions.every((e) => e.output.length > 250 && e.output.length < 1800) &&
    options.liveNotes.length === 0
  ) {
    for (const pending of options.pendingAgents) {
      if (pending.specializedRole === 'build_fixer' || pending.specializedRole === 'agent_supervisor') {
        const reason = 'Sin errores ni bloqueos detectados en olas previas; retirado para optimizar latencia y tokens.';
        retireAgentIds.push({ agentId: pending.id, reason });
        events.push({
          id: `adapt-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          action: 'retired',
          agentId: pending.id,
          agentName: pending.name,
          role: pending.role,
          specializedRole: pending.specializedRole,
          reason,
          waveIndex: options.currentWaveIndex + 1,
          roundNumber: options.roundNumber,
        });
      }
    }
  }

  return { recruit, retireAgentIds, events };
}
