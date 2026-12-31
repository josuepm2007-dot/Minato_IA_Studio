// Fase 14.3 · Alcance mínimo y síntesis sin inventos.
//
// Causas raíz de las pruebas reales del 2026-12-28 (TaskFlow):
//  1. «Solo frontend: … No toques archivos del backend» reclutó también
//     Backend, que reescribió 5 archivos no pedidos: la restricción de capa
//     no existía como señal; mencionar «backend» activaba la señal cruzada.
//  2. Reescribir archivos completos era el camino por defecto aunque el
//     cambio cupiera en edits puntuales (auth.ts, database.js reescritos).
//  3. El frontend usó apiFetch/setTasks/Spinner inexistentes: nadie
//     verificaba que los símbolos nuevos existieran antes de escribir.
//  4. La síntesis LLM mostró contenido completo inventado de archivos no
//     escritos (con token de ejemplo) y «listo para producción» con la
//     entrega bloqueada; un placeholder «...» bloqueaba sin reintento.
//
// Módulo puro (sin red; el índice de archivos lo aporta el llamador) para
// probarlo con fixtures. El cableado real vive en autonomousDirector
// (reclutamiento/propiedad), globalOrchestratorWorkspaceActions (escritura)
// y globalOrchestratorRunStream (reintento placeholder + síntesis).

export type Layer = 'frontend' | 'backend';

export interface LayerRestriction {
  /** Capa permitida cuando la tarea la limita explícitamente. */
  onlyLayer?: Layer;
  /** Capas que la tarea prohíbe tocar explícitamente. */
  forbiddenLayers: Layer[];
  /** Frase que originó la restricción, para el motivo visible. */
  evidence?: string;
}

const FRONTEND_WORD =
  '(?:frontend|front-end|interfaz|cliente|ui|vista|componentes?)';
const BACKEND_WORD =
  '(?:backend|back-end|servidor|server|api|endpoint|rutas?|base de datos)';

/**
 * Detecta limitación explícita de capa: «solo frontend», «únicamente
 * backend», «no toques archivos del backend», «sin tocar el frontend»,
 * «only frontend», «do not touch the backend»…
 *
 * Mencionar la otra capa como contexto («el frontend debe pedir al
 * backend») NO es restricción: hace falta «solo/únicamente» sobre una capa
 * o prohibición explícita sobre la otra.
 */
export function detectLayerRestriction(instruction: string): LayerRestriction {
  const text = String(instruction || '');
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const onlyFrontend = new RegExp(
    `\\b(?:solo|solo\\s+el|solo\\s+la|unicamente|solamente|only)\\s+(?:el\\s+|la\\s+|the\\s+)?${FRONTEND_WORD}\\b`
  ).exec(lower);
  const onlyBackend = new RegExp(
    `\\b(?:solo|solo\\s+el|solo\\s+la|unicamente|solamente|only)\\s+(?:el\\s+|la\\s+|the\\s+)?${BACKEND_WORD}\\b`
  ).exec(lower);

  const forbidBackend = new RegExp(
    `\\b(?:no\\s+(?:toques|modifiques|cambies|escribas|alteres)|sin\\s+(?:tocar|modificar|cambiar)|do\\s+not\\s+(?:touch|modify|change)|don'?t\\s+(?:touch|modify|change))\\b[^.;:\\n]{0,40}\\b${BACKEND_WORD}\\b`
  ).exec(lower);
  const forbidFrontend = new RegExp(
    `\\b(?:no\\s+(?:toques|modifiques|cambies|escribas|alteres)|sin\\s+(?:tocar|modificar|cambiar)|do\\s+not\\s+(?:touch|modify|change)|don'?t\\s+(?:touch|modify|change))\\b[^.;:\\n]{0,40}\\b${FRONTEND_WORD}\\b`
  ).exec(lower);

  const forbidden = new Set<Layer>();
  if (forbidBackend) forbidden.add('backend');
  if (forbidFrontend) forbidden.add('frontend');

  let onlyLayer: Layer | undefined;
  if (onlyFrontend && !onlyBackend) onlyLayer = 'frontend';
  else if (onlyBackend && !onlyFrontend) onlyLayer = 'backend';
  // Prohibir una capa en una tarea de construcción acota a la otra, salvo
  // que también se pida «solo» la prohibida (contradicción: manda «solo»).
  if (!onlyLayer && forbidden.size === 1) {
    onlyLayer = forbidden.has('backend') ? 'frontend' : 'backend';
  }
  if (onlyLayer) {
    forbidden.delete(onlyLayer);
    forbidden.add(onlyLayer === 'frontend' ? 'backend' : 'frontend');
  }

  const evidence =
    (onlyLayer === 'frontend' ? onlyFrontend?.[0] : onlyBackend?.[0]) ||
    forbidBackend?.[0] ||
    forbidFrontend?.[0];
  return {
    onlyLayer,
    forbiddenLayers: Array.from(forbidden),
    evidence: evidence?.trim(),
  };
}

export function hasLayerRestriction(r: LayerRestriction | undefined): boolean {
  return Boolean(r && (r.onlyLayer || r.forbiddenLayers.length > 0));
}

/** Capa de una ruta del proyecto; 'shared' = compartida/neutral. */
export function classifyPathLayer(relPath: string): Layer | 'shared' {
  const p = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
    .toLowerCase();
  // Backend primero: «backend/src/routes/tasks.ts» contiene «src/».
  if (
    /^(?:backend|server|api)\//.test(p) ||
    /(?:^|\/)(?:routes?|controllers?|middlewares?|services|models|db|database|prisma|migrations?)\//.test(
      p
    ) ||
    /\.(?:sql)$/.test(p)
  ) {
    return 'backend';
  }
  if (
    /^(?:frontend|client|web|public)\//.test(p) ||
    /^src\//.test(p) ||
    /(?:^|\/)(?:components?|pages?|views?|hooks?|styles?|context)\//.test(p) ||
    /\.(?:tsx|jsx|css|scss|html?)$/.test(p)
  ) {
    return 'frontend';
  }
  return 'shared';
}

export interface LayerWriteDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * ¿Puede escribirse `relPath` con esta restricción? La capa prohibida se
 * bloquea siempre (la prohibición es explícita del usuario; una aprobación
 * de alcance no la levanta en silencio). Archivos compartidos
 * (package.json, tsconfig…) no son de ninguna capa: los gobiernan las
 * guardas de propiedad/alcance existentes.
 */
export function checkLayerRestrictionWrite(
  restriction: LayerRestriction | undefined,
  relPath: string
): LayerWriteDecision {
  if (!hasLayerRestriction(restriction)) return { allowed: true };
  const layer = classifyPathLayer(relPath);
  if (layer === 'shared') return { allowed: true };
  if (restriction!.forbiddenLayers.includes(layer)) {
    return {
      allowed: false,
      reason:
        `Escritura bloqueada por alcance de capa (Fase 14.3): la tarea limita el trabajo a ` +
        `${restriction!.onlyLayer === 'frontend' ? 'solo frontend' : 'solo backend'}` +
        `${restriction!.evidence ? ` («${restriction!.evidence}»)` : ''} y "${relPath}" es de la capa ${layer}. ` +
        `No se escribió nada; si hace falta tocar esa capa, el usuario debe ampliar el alcance explícitamente.`,
    };
  }
  return { allowed: true };
}

// ---------------------------------------------------------------------------
// Edit antes que reescritura
// ---------------------------------------------------------------------------

/** Archivos más chicos que esto se pueden reescribir sin fricción. */
export const REWRITE_GUARD_MIN_LINES = 40;
/**
 * Umbral medible: si la proporción de líneas cambiadas (LCS sobre líneas,
 * (quitadas+añadidas)/(original+nuevo)) es ≤ 0.5, el cambio NO es
 * mayoritario y cabe en edits puntuales: la reescritura completa se
 * rechaza. Solo procede si el archivo es nuevo, el cambio es mayoritario
 * (> 0.5) o el agente lo justifica explícitamente y queda registrado.
 */
export const REWRITE_GUARD_MAX_SMALL_RATIO = 0.5;

function splitLines(text: string): string[] {
  return String(text || '').replace(/\r\n/g, '\n').split('\n');
}

/** Proporción de líneas cambiadas entre dos versiones (0 = idéntico). */
export function changedLineRatio(original: string, next: string): number {
  const a = splitLines(original);
  const b = splitLines(next);
  if (a.length === 0 && b.length === 0) return 0;
  // LCS por programación dinámica con filas acotadas; archivos enormes se
  // comparan por multiconjunto de líneas para no explotar memoria.
  let common: number;
  if (a.length * b.length <= 4_000_000) {
    let prev = new Uint32Array(b.length + 1);
    let curr = new Uint32Array(b.length + 1);
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        curr[j] =
          a[i - 1] === b[j - 1]
            ? prev[j - 1] + 1
            : Math.max(prev[j], curr[j - 1]);
      }
      [prev, curr] = [curr, prev];
      curr.fill(0);
    }
    common = prev[b.length];
  } else {
    const counts = new Map<string, number>();
    for (const line of a) counts.set(line, (counts.get(line) || 0) + 1);
    common = 0;
    for (const line of b) {
      const left = counts.get(line) || 0;
      if (left > 0) {
        common += 1;
        counts.set(line, left - 1);
      }
    }
  }
  const removed = a.length - common;
  const added = b.length - common;
  return (removed + added) / Math.max(1, a.length + b.length);
}

export interface RewriteDecision {
  allowed: boolean;
  changedRatio: number;
  originalLines: number;
  reason?: string;
  /** Reescritura mayoritaria/justificada aceptada: queda registrada. */
  registeredRewrite?: boolean;
}

export function assessFullRewrite(input: {
  relPath: string;
  existed: boolean;
  usedPatchMode: boolean;
  originalContent?: string;
  newContent: string;
  /** Justificación explícita del agente («reescritura completa justificada: …»). */
  justification?: string;
}): RewriteDecision {
  const originalLines = input.existed
    ? splitLines(input.originalContent || '').length
    : 0;
  const ratio = input.existed
    ? changedLineRatio(input.originalContent || '', input.newContent)
    : 1;
  const base = { changedRatio: ratio, originalLines };
  if (!input.existed || input.usedPatchMode) return { allowed: true, ...base };
  if (ratio === 0) return { allowed: true, ...base }; // sin cambio real
  if (originalLines < REWRITE_GUARD_MIN_LINES) return { allowed: true, ...base };
  if (input.justification && input.justification.trim().length >= 12) {
    return {
      allowed: true,
      ...base,
      registeredRewrite: true,
      reason: `Reescritura completa de "${input.relPath}" aceptada con justificación registrada del agente: ${input.justification.trim().slice(0, 200)}`,
    };
  }
  if (ratio > REWRITE_GUARD_MAX_SMALL_RATIO) {
    return {
      allowed: true,
      ...base,
      registeredRewrite: true,
      reason: `Reescritura completa de "${input.relPath}" aceptada y registrada: el cambio es mayoritario (${Math.round(ratio * 100)}% de líneas cambiadas sobre ${originalLines} líneas).`,
    };
  }
  return {
    allowed: false,
    ...base,
    reason:
      `Reescritura completa rechazada para "${input.relPath}" (Fase 14.3, edit antes que reescritura): ` +
      `el archivo tiene ${originalLines} líneas y el cambio es solo ${Math.round(ratio * 100)}% de líneas ` +
      `(umbral de cambio mayoritario: >${Math.round(REWRITE_GUARD_MAX_SMALL_RATIO * 100)}%). ` +
      `Entrega el cambio como edits puntuales (search/replace) o justifica la reescritura con ` +
      `«reescritura completa justificada: <motivo>» en tu respuesta. No se escribió nada.`,
  };
}

/** Extrae la justificación de reescritura de la salida del agente, si existe. */
export function extractRewriteJustification(outputText: string): string | undefined {
  const match =
    /reescritura\s+completa\s+justificada\s*:\s*([^\n]{12,300})/i.exec(
      String(outputText || '')
    ) ||
    /full\s+rewrite\s+justified\s*:\s*([^\n]{12,300})/i.exec(
      String(outputText || '')
    );
  return match?.[1]?.trim();
}

// ---------------------------------------------------------------------------
// Símbolos que existen
// ---------------------------------------------------------------------------

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'console', 'constants',
  'crypto', 'dgram', 'dns', 'domain', 'events', 'fs', 'http', 'http2',
  'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks',
  'process', 'punycode', 'querystring', 'readline', 'repl', 'stream',
  'string_decoder', 'sys', 'test', 'timers', 'tls', 'trace_events', 'tty', 'url',
  'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

const JS_GLOBALS = new Set([
  'console', 'window', 'document', 'navigator', 'location', 'history',
  'localStorage', 'sessionStorage', 'fetch', 'setTimeout', 'setInterval',
  'clearTimeout', 'clearInterval', 'setImmediate', 'clearImmediate',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
  'Promise', 'Array', 'Object', 'String', 'Number', 'Boolean', 'BigInt',
  'Symbol', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'RegExp', 'JSON', 'Math',
  'Intl', 'URL', 'URLSearchParams', 'FormData', 'Headers', 'Request',
  'Response', 'Blob', 'File', 'FileReader', 'Image', 'Audio', 'Event',
  'CustomEvent', 'EventTarget', 'AbortController', 'AbortSignal',
  'TextEncoder', 'TextDecoder', 'crypto', 'performance', 'process',
  'Buffer', 'require', 'module', 'exports', 'global', 'globalThis',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent',
  'decodeURIComponent', 'encodeURI', 'decodeURI', 'alert', 'confirm',
  'prompt', 'atob', 'btoa', 'structuredClone', 'getComputedStyle',
  'matchMedia', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver',
  'WebSocket', 'Worker', 'HTMLElement', 'Element', 'Node', 'React',
  'undefined', 'NaN', 'Infinity', 'eval', 'Function', 'Proxy', 'Reflect',
  'WeakRef', 'FinalizationRegistry', 'SharedArrayBuffer', 'Atomics',
  'DataView', 'ArrayBuffer', 'Uint8Array', 'Int32Array', 'Float64Array',
  'describe', 'it', 'test', 'expect', 'vi', 'jest', 'beforeEach',
  'afterEach', 'beforeAll', 'afterAll', 'mock', 'spyOn',
]);

const JS_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'return', 'typeof',
  'instanceof', 'new', 'delete', 'void', 'in', 'of', 'yield', 'await',
  'async', 'function', 'class', 'extends', 'super', 'this', 'throw',
  'try', 'catch', 'finally', 'const', 'let', 'var', 'import', 'export',
  'from', 'default', 'as', 'break', 'continue', 'debugger', 'static',
  'get', 'set', 'null', 'true', 'false',
]);

function stripCommentsAndStrings(code: string): string {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

interface ImportRef {
  spec: string;
  names: string[]; // nombres importados (originales, antes de `as`)
  localNames: string[];
  hasDefault: boolean;
  namespace?: string;
}

export function parseImports(code: string): ImportRef[] {
  const refs: ImportRef[] = [];
  const src = String(code || '');
  const importRx =
    /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of src.matchAll(importRx)) {
    const clause = match[1].trim();
    const spec = match[2];
    const names: string[] = [];
    const localNames: string[] = [];
    let hasDefault = false;
    let namespace: string | undefined;
    const braceMatch = /\{([\s\S]*?)\}/.exec(clause);
    if (braceMatch) {
      for (const part of braceMatch[1].split(',')) {
        const clean = part.trim().replace(/^type\s+/, '');
        if (!clean) continue;
        const [orig, alias] = clean.split(/\s+as\s+/).map((s) => s.trim());
        if (orig) names.push(orig);
        localNames.push(alias || orig);
      }
    }
    const nsMatch = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    if (nsMatch) {
      namespace = nsMatch[1];
      localNames.push(nsMatch[1]);
    }
    const beforeBrace = clause.replace(/\{[\s\S]*?\}/, '').replace(/,\s*$/, '').trim();
    const defaultMatch = /^([A-Za-z_$][\w$]*)$/.exec(beforeBrace);
    if (defaultMatch && !nsMatch) {
      hasDefault = true;
      localNames.push(defaultMatch[1]);
    }
    refs.push({ spec, names, localNames, hasDefault, namespace });
  }
  const sideEffectRx = /import\s+['"]([^'"]+)['"]/g;
  for (const match of src.matchAll(sideEffectRx)) {
    refs.push({ spec: match[1], names: [], localNames: [], hasDefault: false });
  }
  const requireRx =
    /(?:const|let|var)\s+(\{[^{}]*\}|[A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of src.matchAll(requireRx)) {
    const binding = match[1].trim();
    const names: string[] = [];
    const localNames: string[] = [];
    if (binding.startsWith('{')) {
      for (const part of binding.slice(1, -1).split(',')) {
        const clean = part.trim();
        if (!clean) continue;
        const [orig, alias] = clean.split(/\s*:\s*/).map((s) => s.trim());
        if (orig) names.push(orig);
        localNames.push(alias || orig);
      }
      refs.push({ spec: match[2], names, localNames, hasDefault: false });
    } else {
      refs.push({
        spec: match[2],
        names: [],
        localNames: [binding],
        hasDefault: true,
      });
    }
  }
  return refs;
}

function exportedSymbols(code: string): { named: Set<string>; hasDefault: boolean } {
  const named = new Set<string>();
  const src = String(code || '');
  for (const m of src.matchAll(
    /export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/g
  )) {
    named.add(m[1]);
  }
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const clean = part.trim().replace(/^type\s+/, '');
      if (!clean) continue;
      const pieces = clean.split(/\s+as\s+/).map((s) => s.trim());
      named.add(pieces[pieces.length - 1]);
    }
  }
  for (const m of src.matchAll(/(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) {
    named.add(m[1]);
  }
  const hasDefault =
    /export\s+default\b/.test(src) || /module\.exports\s*=/.test(src);
  return { named, hasDefault };
}

function declaredIdentifiers(code: string): Set<string> {
  const declared = new Set<string>();
  const clean = stripCommentsAndStrings(code);
  for (const ref of parseImports(code)) {
    for (const name of ref.localNames) declared.add(name);
  }
  for (const m of clean.matchAll(
    /(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g
  )) {
    declared.add(m[1]);
  }
  // Desestructuración: const { a, b: c } = … / const [x, y] = …
  for (const m of clean.matchAll(
    /(?:const|let|var)\s*[\[{]([^\]}]*?)[\]}]\s*=/g
  )) {
    for (const part of m[1].split(',')) {
      const ids = part.match(/[A-Za-z_$][\w$]*/g) || [];
      // En { a: b } el declarado es b; en { a } es a; en [x] es x.
      if (ids.length) declared.add(ids[ids.length - 1]);
    }
  }
  // Parámetros de funciones/flecha y catch.
  for (const m of clean.matchAll(
    /(?:function\s*[A-Za-z_$]*\s*|catch\s*)\(([^)]*)\)/g
  )) {
    for (const part of m[1].split(',')) {
      const ids = part.match(/[A-Za-z_$][\w$]*/g) || [];
      if (ids[0]) declared.add(ids[0]);
      for (const id of ids) declared.add(id);
    }
  }
  for (const m of clean.matchAll(/\(([^()]*)\)\s*(?::[^=]+)?=>/g)) {
    for (const part of m[1].split(',')) {
      const ids = part.match(/[A-Za-z_$][\w$]*/g) || [];
      for (const id of ids) declared.add(id);
    }
  }
  for (const m of clean.matchAll(/(?:^|[\s(,=:])([A-Za-z_$][\w$]*)\s*=>/g)) {
    declared.add(m[1]);
  }
  return declared;
}

function resolveRelativeImport(
  fromRelPath: string,
  spec: string,
  existing: Set<string>
): string | undefined {
  const fromDir = fromRelPath.replace(/\\/g, '/').split('/').slice(0, -1);
  const parts = [...fromDir];
  for (const seg of spec.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const base = parts.join('/');
  const exts = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css'];
  for (const ext of exts) {
    if (existing.has(base + ext)) return base + ext;
  }
  // Fase 14.9: en ESM/TypeScript el import lleva extensión .js/.mjs/.cjs
  // pero el archivo en disco es .ts/.tsx/.mts/.cts (p. ej.
  // «../db/prisma.js» → backend/src/db/prisma.ts). Eso resuelve: no es un
  // símbolo inventado.
  const jsExt = /\.(?:js|mjs|cjs|jsx)$/i.exec(base);
  if (jsExt) {
    const stem = base.slice(0, -jsExt[0].length);
    for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx']) {
      if (existing.has(stem + ext)) return stem + ext;
    }
    for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
      if (existing.has(`${stem}/index${ext}`)) return `${stem}/index${ext}`;
    }
  }
  for (const ext of exts.slice(1)) {
    if (existing.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
  }
  return undefined;
}

export interface UnknownSymbol {
  symbol: string;
  kind: 'import' | 'export' | 'used';
  detail: string;
}

export interface SymbolCheckInput {
  relPath: string;
  content: string;
  /** Contenido actual en disco si el archivo existe (solo se marcan símbolos NUEVOS). */
  originalContent?: string;
  /** Rutas relativas existentes en el proyecto (+ creadas en la corrida). */
  existingFiles: string[];
  /** Contenido conocido por ruta (para verificar exports); opcional. */
  fileContents?: Record<string, string>;
  /** Dependencias declaradas en package.json; si se omite, paquetes bare se permiten. */
  declaredDependencies?: string[];
}

/**
 * Símbolos nuevos que no existen: imports relativos que no resuelven,
 * named imports que el módulo destino no exporta, paquetes no declarados
 * (solo si se conoce la lista de dependencias) y identificadores usados
 * (llamadas / componentes JSX) no declarados ni importados.
 *
 * Solo se marcan símbolos que NO estaban en el contenido original, para no
 * bloquear deuda preexistente ni imports válidos de paquetes/builtins.
 */
export function findUnknownSymbols(input: SymbolCheckInput): UnknownSymbol[] {
  const unknown: UnknownSymbol[] = [];
  const seen = new Set<string>();
  const add = (u: UnknownSymbol) => {
    const key = `${u.kind}:${u.symbol}`;
    if (!seen.has(key)) {
      seen.add(key);
      unknown.push(u);
    }
  };
  const existing = new Set(
    input.existingFiles.map((f) =>
      f.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')
    )
  );
  const originalImports = new Set(
    parseImports(input.originalContent || '').map((r) => r.spec)
  );
  const originalDeclared = declaredIdentifiers(input.originalContent || '');
  const declaredDeps = input.declaredDependencies
    ? new Set(input.declaredDependencies)
    : undefined;

  for (const ref of parseImports(input.content)) {
    const isNewImport = !originalImports.has(ref.spec);
    if (ref.spec.startsWith('.')) {
      const resolved = resolveRelativeImport(input.relPath, ref.spec, existing);
      if (!resolved) {
        if (isNewImport) {
          const label =
            ref.localNames[0] || ref.names[0] || ref.spec;
          add({
            symbol: label,
            kind: 'import',
            detail: `import "${ref.spec}" no resuelve a ningún archivo del proyecto ni creado en esta corrida`,
          });
        }
        continue;
      }
      const targetContent = input.fileContents?.[resolved];
      if (targetContent !== undefined && isNewImport) {
        const exportsInfo = exportedSymbols(targetContent);
        for (const name of ref.names) {
          if (!exportsInfo.named.has(name)) {
            add({
              symbol: name,
              kind: 'export',
              detail: `"${resolved}" no exporta "${name}"`,
            });
          }
        }
        if (ref.hasDefault && !exportsInfo.hasDefault && ref.localNames[0]) {
          add({
            symbol: ref.localNames[0],
            kind: 'export',
            detail: `"${resolved}" no tiene export default para "${ref.localNames[0]}"`,
          });
        }
      }
    } else {
      const pkg = ref.spec.startsWith('@')
        ? ref.spec.split('/').slice(0, 2).join('/')
        : ref.spec.split('/')[0];
      const bare = pkg.replace(/^node:/, '');
      if (NODE_BUILTINS.has(bare)) continue;
      if (declaredDeps && !declaredDeps.has(pkg) && isNewImport) {
        add({
          symbol: ref.localNames[0] || pkg,
          kind: 'import',
          detail: `paquete "${pkg}" no está declarado en package.json del proyecto`,
        });
      }
    }
  }

  // Identificadores usados: llamadas `nombre(` y componentes JSX `<Nombre`.
  const declared = declaredIdentifiers(input.content);
  const clean = stripCommentsAndStrings(input.content);
  const used = new Map<string, 'call' | 'jsx'>();
  for (const m of clean.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!used.has(m[1])) used.set(m[1], 'call');
  }
  for (const m of clean.matchAll(/<([A-Z][A-Za-z0-9_$]*)(?=[\s/>])/g)) {
    if (!used.has(m[1])) used.set(m[1], 'jsx');
  }
  for (const [name, kind] of used) {
    if (JS_KEYWORDS.has(name) || JS_GLOBALS.has(name)) continue;
    if (declared.has(name)) continue;
    if (originalDeclared.has(name)) continue;
    // Ya estaba usado en el original (deuda previa): no es símbolo nuevo.
    if (
      input.originalContent &&
      new RegExp(`(?<![\\w$.])${name}\\s*\\(|<${name}(?=[\\s/>])`).test(
        stripCommentsAndStrings(input.originalContent)
      )
    ) {
      continue;
    }
    add({
      symbol: name,
      kind: 'used',
      detail:
        kind === 'jsx'
          ? `componente <${name}> usado sin importarlo ni definirlo en el proyecto`
          : `"${name}(...)" usado sin importarlo ni definirlo en el proyecto`,
    });
  }
  return unknown;
}

// ---------------------------------------------------------------------------
// Placeholder y reintento con otro modelo
// ---------------------------------------------------------------------------

/** ¿El contenido de un archivo propuesto es placeholder («...», vacío…)? */
export function isPlaceholderFileContent(content: string | undefined | null): boolean {
  const raw = String(content ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (/^(?:\.\.\.|…)$/.test(trimmed)) return true;
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .trim();
  if (!stripped) return true;
  if (/^(?:\.\.\.|…)$/.test(stripped)) return true;
  if (/^[\{[]\s*(?:\.\.\.|…)\s*[\]}]$/.test(stripped)) return true;
  if (
    /^(?:contenido|codigo|código|implementacion|implementación)\s+completo/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

export interface PlaceholderRetryDecision {
  shouldRetry: boolean;
  candidate?: { providerName: string; modelId: string };
  reason?: string;
}

/**
 * Un agente escritor que entrega placeholder se reintenta UNA vez con otro
 * modelo/proveedor (candidato de fallback distinto del que falló) antes de
 * bloquearlo. Sin candidato distinto o ya reintentado: no hay reintento y
 * la guarda de evidencia bloquea como antes.
 */
export function decidePlaceholderRetry(input: {
  placeholderPaths: string[];
  alreadyRetried: boolean;
  currentProvider?: string;
  currentModel?: string;
  fallbackCandidates?: Array<{ providerName: string; modelId: string }>;
  cancelled?: boolean;
}): PlaceholderRetryDecision {
  if (input.cancelled) return { shouldRetry: false, reason: 'corrida cancelada' };
  if (input.placeholderPaths.length === 0) {
    return { shouldRetry: false, reason: 'sin placeholder' };
  }
  if (input.alreadyRetried) {
    return {
      shouldRetry: false,
      reason: 'ya se reintentó una vez con otro modelo; el placeholder persiste',
    };
  }
  const candidate = (input.fallbackCandidates || []).find(
    (c) =>
      c.providerName !== input.currentProvider ||
      c.modelId !== input.currentModel
  );
  if (!candidate) {
    return {
      shouldRetry: false,
      reason: 'no hay otro modelo/proveedor candidato para reintentar',
    };
  }
  return {
    shouldRetry: true,
    candidate,
    reason:
      `placeholder en ${input.placeholderPaths.join(', ')}: reintento único con ` +
      `${candidate.providerName}/${candidate.modelId} (distinto de ` +
      `${input.currentProvider || '?'}/${input.currentModel || '?'}).`,
  };
}


// ---------------------------------------------------------------------------
// Fase 14.8 · Completado verificado contra lo pedido
//
// Prueba real 2026-12-28 (MINATO ACADEMY): una corrida «solo backend» con
// tres pedidos (SQLite + .env, ruta GET /api/profile, errores JSON)
// escribió un único edit trivial (renombrar _req a req), quedó
// «Completado» y la síntesis afirmó todo lo demás inventado. Escribir
// cualquier archivo no basta cuando la tarea pide algo comprobable:
// una ruta, un provider de Prisma o un archivo concreto se verifican
// en disco antes de marcar completado; si falta, reintento único con
// el motivo exacto y, si persiste, bloqueo por evidencia.
// ---------------------------------------------------------------------------

export type RequestedCheck =
  | { kind: 'endpoint'; method: string; path: string; label: string }
  | { kind: 'prisma_provider'; provider: string; label: string }
  | { kind: 'file_exists'; path: string; label: string };

export interface RequestedCheckFailure {
  check: RequestedCheck;
  reason: string;
}

function normalizeDbProvider(raw: string): string {
  const v = raw.toLowerCase();
  return v === 'postgres' ? 'postgresql' : v;
}

/** Extrae pedidos comprobables en disco de una instrucción. */
export function extractRequestedChecks(instruction: string): RequestedCheck[] {
  const text = String(instruction || '');
  const checks: RequestedCheck[] = [];
  const seen = new Set<string>();
  const add = (check: RequestedCheck) => {
    const key = `${check.kind}:${check.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    checks.push(check);
  };

  for (const m of text.matchAll(
    /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[\w\-/:]+)/gi
  )) {
    const method = m[1].toUpperCase();
    const routePath = m[2].replace(/[.,;]+$/, '');
    add({ kind: 'endpoint', method, path: routePath, label: `${method} ${routePath}` });
  }
  for (const m of text.matchAll(
    /(?:crea|implementa|a[nñ]ade|agrega|registra|create|add)[^.;\n]{0,60}?(\/api\/[\w\-/:]+)/gi
  )) {
    const routePath = m[1].replace(/[.,;]+$/, '');
    if (!checks.some((c) => c.kind === 'endpoint' && c.path === routePath)) {
      add({ kind: 'endpoint', method: 'GET', path: routePath, label: `GET ${routePath}` });
    }
  }

  const providerMatch =
    /(?:cambia|configura|usa|utiliza|migra|pasa)[^.;\n]{0,80}?\b(sqlite|postgresql|postgres|mysql)\b/i.exec(
      text
    ) ||
    /prisma[^.;\n]{0,40}?\b(sqlite|postgresql|postgres|mysql)\b/i.exec(text);
  if (providerMatch) {
    const provider = normalizeDbProvider(providerMatch[1]);
    add({
      kind: 'prisma_provider',
      provider,
      label: `Prisma con provider ${provider}`,
    });
  }

  for (const m of text.matchAll(
    /(?:crea|genera|a[nñ]ade|agrega|create)[^.;\n]{0,50}?(\.env(?:\.example)?|[\w][\w./-]*\.(?:tsx?|jsx?|json|prisma|md|sql))\b/gi
  )) {
    const filePath = m[1].replace(/^\.\//, '');
    add({ kind: 'file_exists', path: filePath, label: `archivo ${filePath}` });
  }
  return checks;
}

function endpointRegistered(
  method: string,
  routePath: string,
  files: Record<string, string>
): boolean {
  const lastSegment = routePath.split('/').filter(Boolean).pop() || '';
  const verb = method.toLowerCase();
  for (const [filePath, content] of Object.entries(files)) {
    const text = String(content || '');
    // Registro directo: app.get('/api/profile', …) o app.use('/api/profile', router)
    if (
      new RegExp(
        `\\.(?:${verb}|use|all)\\s*\\(\\s*['"\`]${routePath.replace(/[/]/g, '\\/')}['"\`/:]`
      ).test(text)
    ) {
      return true;
    }
    // Router montado: archivo profile.* con router.get('/') o get('/profile')
    if (
      lastSegment &&
      new RegExp(`(^|/)${lastSegment}\\.[tj]sx?$`, 'i').test(filePath) &&
      new RegExp(`\\.${verb}\\s*\\(\\s*['"\`]/(?:${lastSegment})?['"\`]`).test(text)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Verifica en disco (contenidos aportados por el llamador) que lo pedido
 * existe. Devuelve los fallos con motivo exacto; vacío = todo verificado.
 */
export function verifyRequestedChecks(
  checks: RequestedCheck[],
  files: Record<string, string>
): RequestedCheckFailure[] {
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    normalized[k.replace(/\\/g, '/').replace(/^\.\//, '')] = v;
  }
  const failures: RequestedCheckFailure[] = [];
  for (const check of checks) {
    if (check.kind === 'endpoint') {
      if (!endpointRegistered(check.method, check.path, normalized)) {
        failures.push({
          check,
          reason: `la ruta ${check.label} pedida no está registrada en el backend (ningún app/router la monta)`,
        });
      }
    } else if (check.kind === 'prisma_provider') {
      const schemaEntry = Object.entries(normalized).find(([k]) =>
        /(^|\/)schema\.prisma$/.test(k)
      );
      const provider = schemaEntry
        ? /provider\s*=\s*"(\w+)"/.exec(schemaEntry[1])?.[1]
        : undefined;
      if (provider !== check.provider) {
        failures.push({
          check,
          reason: schemaEntry
            ? `prisma/schema.prisma sigue con provider "${provider || '?'}" y se pidió ${check.provider}`
            : `no existe prisma/schema.prisma con provider ${check.provider} como se pidió`,
        });
      }
    } else if (check.kind === 'file_exists') {
      if (!(check.path in normalized)) {
        failures.push({
          check,
          reason: `el archivo ${check.path} pedido no existe en el proyecto`,
        });
      }
    }
  }
  return failures;
}

export interface RequestedCheckRetryDecision {
  shouldRetry: boolean;
  candidate?: { providerName: string; modelId: string };
  reason?: string;
}

/** Reintento único cuando lo pedido no se verificó en disco. */
export function decideRequestedCheckRetry(input: {
  failures: RequestedCheckFailure[];
  alreadyRetried: boolean;
  currentProvider?: string;
  currentModel?: string;
  fallbackCandidates?: Array<{ providerName: string; modelId: string }>;
  cancelled?: boolean;
}): RequestedCheckRetryDecision {
  if (input.cancelled) return { shouldRetry: false, reason: 'corrida cancelada' };
  if (input.failures.length === 0) {
    return { shouldRetry: false, reason: 'todo lo pedido está verificado' };
  }
  if (input.alreadyRetried) {
    return {
      shouldRetry: false,
      reason: 'ya se reintentó una vez; lo pedido sigue sin verificarse',
    };
  }
  const candidate =
    (input.fallbackCandidates || []).find(
      (c) =>
        c.providerName !== input.currentProvider || c.modelId !== input.currentModel
    ) ||
    (input.currentProvider && input.currentModel
      ? { providerName: input.currentProvider, modelId: input.currentModel }
      : undefined);
  if (!candidate) {
    return { shouldRetry: false, reason: 'sin modelo candidato para reintentar' };
  }
  return {
    shouldRetry: true,
    candidate,
    reason:
      `lo pedido no se verificó en disco (${input.failures
        .map((f) => f.reason)
        .join('; ')}): reintento único con ` +
      `${candidate.providerName}/${candidate.modelId}.`,
  };
}

// ---------------------------------------------------------------------------
// Síntesis sin inventos
// ---------------------------------------------------------------------------

export interface SynthesisSanitizeResult {
  text: string;
  removed: string[];
}

const EXAMPLE_TOKEN_RX =
  /\b[A-Z][A-Z0-9_]*_DEMO_TOKEN\b|\bDEMO_TOKEN\b|token\s+de\s+ejemplo|example\s+token|Bearer\s+(?:<[^>]+>|[A-Z][A-Z0-9_]{5,}\b)/i;

function looksLikeFilePath(text: string): string | undefined {
  const match =
    /([\w@][\w@./-]*\.(?:tsx?|jsx?|mjs|cjs|css|scss|html?|json|md|py|rs|go|sql|ya?ml|toml)|\.env(?:\.example)?)\b/.exec(
      text
    );
  return match?.[1]?.replace(/^\.\//, '');
}

const FILE_CLAIM_RX =
  /(se\s+(?:cre[oó]|gener[oó]|modific[oó]|actualiz[oó]|configur[oó]|a[nñ]adi[oó]|implement[oó]|registr[oó]|agreg[oó])|(?:archivo|ruta|endpoint)s?\s+(?:cread|modificad|generad)|cread[oa]s?\s+en|modificad[oa]s?\s+en|created|modified)/i;

/**
 * Quita de la síntesis LLM lo que no puede afirmar:
 *  - bloques de código presentados como contenido de un archivo que NO se
 *    escribió en la corrida (encabezado con ruta no escrita + bloque);
 *  - líneas con credenciales/tokens de ejemplo;
 *  - afirmaciones «listo para producción» cuando la entrega está bloqueada;
 *  - Fase 14.8: afirmaciones de archivo creado/modificado que no consta
 *    en los hechos verificados, y viñetas de rutas no escritas bajo un
 *    encabezado de «archivos creados/modificados» (MINATO ACADEMY:
 *    la síntesis afirmó .env, schema SQLite y profileController que
 *    nunca se escribieron).
 * Lo retirado se resume en `removed` para registrarlo, nunca en silencio.
 */
export function sanitizeSynthesis(input: {
  text: string;
  writtenFiles: string[];
  deliveryBlocked: boolean;
}): SynthesisSanitizeResult {
  const written = new Set(
    input.writtenFiles.map((f) =>
      f.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')
    )
  );
  const removed: string[] = [];
  const lines = String(input.text || '').split('\n');
  const out: string[] = [];
  let inWrittenFilesList = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*```/.test(line);
    if (fence) {
      // Bloque cercado: ¿el contexto previo lo presenta como un archivo?
      let j = i + 1;
      while (j < lines.length && !/^\s*```/.test(lines[j])) j++;
      const blockLines = lines.slice(i, Math.min(j + 1, lines.length));
      const context = out.slice(-3).join('\n');
      const claimedPath = looksLikeFilePath(context);
      const isActionsBlock = /```\s*minato-actions/i.test(line);
      if (
        claimedPath &&
        !written.has(claimedPath) &&
        !isActionsBlock
      ) {
        removed.push(
          `contenido inventado de "${claimedPath}" (archivo no escrito en la corrida)`
        );
        // Retira también el encabezado que lo presentaba si solo nombraba
        // ese archivo.
        while (
          out.length > 0 &&
          looksLikeFilePath(out[out.length - 1]) === claimedPath &&
          out[out.length - 1].trim().length <= claimedPath.length + 12
        ) {
          out.pop();
        }
        i = j + 1;
        continue;
      }
      if (blockLines.some((l) => EXAMPLE_TOKEN_RX.test(l))) {
        removed.push('bloque con credencial/token de ejemplo');
        i = j + 1;
        continue;
      }
      out.push(...blockLines);
      i = j + 1;
      continue;
    }
    if (EXAMPLE_TOKEN_RX.test(line)) {
      removed.push('línea con credencial/token de ejemplo');
      i++;
      continue;
    }
    // Fase 14.8: lista de «archivos creados/modificados» — cada viñeta
    // que sea solo una ruta debe constar en los hechos verificados.
    if (/archivos?[^\n]{0,40}(cread|modificad|generad)/i.test(line)) {
      inWrittenFilesList = true;
    } else if (/^#{1,6}\s/.test(line.trim())) {
      inWrittenFilesList = false;
    }
    const bulletPath =
      /^\s*(?:[-*•]|\d+[.)])\s*`?([\w@./-]+\.(?:tsx?|jsx?|json|prisma|md|sql|css|html?)|\.env(?:\.example)?)`?\s*$/.exec(
        line
      )?.[1]?.replace(/^\.\//, '');
    if (inWrittenFilesList && bulletPath && !written.has(bulletPath)) {
      removed.push(
        `archivo afirmado como creado/modificado sin constar en la corrida: "${bulletPath}"`
      );
      i++;
      continue;
    }
    if (FILE_CLAIM_RX.test(line)) {
      const claimed = looksLikeFilePath(line);
      if (claimed && !written.has(claimed)) {
        removed.push(
          `afirmación de archivo creado/modificado sin constar en la corrida: "${claimed}"`
        );
        i++;
        continue;
      }
    }
    if (
      input.deliveryBlocked &&
      /(listo|lista|ready)\s+(para|for)\s+(producci[oó]n|production)/i.test(line)
    ) {
      removed.push('afirmación de producción lista con entrega bloqueada');
      i++;
      continue;
    }
    // Fase 54: con entrega bloqueada/en error, la síntesis no narra éxito.
    // Se retiran líneas de éxito rotundo salvo que la propia línea declare
    // el bloqueo/error (esas son honestas y se quedan).
    if (
      input.deliveryBlocked &&
      !/(bloquead|error|fall|pendiente|no se|sin certificar|no est[aá])/i.test(line) &&
      /(✅|✔|🎉|todo (?:qued[oó]|est[aá]) (?:listo|completado|funcionando)|completado (?:correctamente|con [eé]xito)|implementado correctamente|funciona correctamente|resuelto|sin errores|entrega exitosa|proyecto (?:completado|terminado|listo))/i.test(line)
    ) {
      removed.push('afirmación de éxito con entrega bloqueada/en error');
      i++;
      continue;
    }
    out.push(line);
    i++;
  }
  let text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (removed.length > 0) {
    text +=
      `\n\n> Nota de honestidad (Fase 14.3): se retiró de esta síntesis ` +
      `${removed.length} fragmento(s) no verificable(s): ${Array.from(new Set(removed)).join('; ')}. ` +
      `Solo constan como hechos los archivos escritos en la corrida` +
      `${input.writtenFiles.length ? `: ${input.writtenFiles.join(', ')}` : ' (ninguno)'}.`;
  }
  return { text, removed };
}

// ---------------------------------------------------------------------------
// Fase 14.4 · La guarda convierte, no mata
//
// Prueba real 2026-12-28: dos corridas «Solo backend» traían el arreglo
// correcto como reescritura completa; la guarda de 14.3 la rechazó pidiendo
// edits (database.js 48%/17%, taskService.ts 4%), el agente ignoró el
// formato incluso pedido explícito y la tarea murió bloqueada. Pedirle
// edits a un modelo débil no basta: el sistema convierte la reescritura
// rechazada en edits puntuales equivalentes y los aplica por el mismo
// camino seguro. Si la conversión no es limpia, el agente reintenta una
// vez con el motivo exacto, como el reintento de placeholder.
// ---------------------------------------------------------------------------

export interface ConvertedEdit {
  search: string;
  replace: string;
}

export interface RewriteConversionResult {
  ok: boolean;
  edits: ConvertedEdit[];
  changedRatio: number;
  reason?: string;
}

/** Tope de edits por conversión; más que esto ya no es un cambio puntual. */
export const REWRITE_CONVERSION_MAX_EDITS = 40;

type DiffOp = { type: 'same' | 'del' | 'add'; line: string };

function diffLines(a: string[], b: string[]): DiffOp[] | null {
  if (a.length * b.length > 4_000_000) return null;
  const dp: Uint32Array[] = Array.from({ length: a.length + 1 }, () =>
    new Uint32Array(b.length + 1)
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', line: a[i] });
      i++;
    } else {
      ops.push({ type: 'add', line: b[j] });
      j++;
    }
  }
  while (i < a.length) ops.push({ type: 'del', line: a[i++] });
  while (j < b.length) ops.push({ type: 'add', line: b[j++] });
  return ops;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count++;
    idx = haystack.indexOf(needle, idx + 1);
  }
  return count;
}

/**
 * Convierte una reescritura completa rechazada por cambio chico en edits
 * search/replace equivalentes, con contexto único por edit. El resultado
 * de aplicar los edits en orden sobre `original` es idéntico a `proposed`
 * (verificado aquí antes de devolver ok). Si el contexto no desambigua sin
 * abarcar casi todo el archivo, o el diff no es convertible limpio,
 * devuelve ok=false con el motivo exacto para el reintento del agente.
 */
export function convertRewriteToEdits(
  original: string,
  proposed: string
): RewriteConversionResult {
  const changedRatio = changedLineRatio(original, proposed);
  const fail = (reason: string): RewriteConversionResult => ({
    ok: false,
    edits: [],
    changedRatio,
    reason,
  });
  if (original === proposed) return { ok: true, edits: [], changedRatio };
  if (/\r\n/.test(original) !== /\r\n/.test(proposed)) {
    return fail(
      'los saltos de línea cambian (CRLF/LF) entre el archivo actual y el propuesto; la conversión a edits no sería idéntica'
    );
  }
  const a = splitLines(original);
  const b = splitLines(proposed);
  const ops = diffLines(a, b);
  if (!ops) {
    return fail('el archivo es demasiado grande para convertir la reescritura a edits de forma segura');
  }
  // Agrupa ops en hunks: cambios separados por líneas iguales.
  interface Hunk {
    /** Índice en `a` donde empieza el bloque cambiado. */
    aStart: number;
    removed: string[];
    added: string[];
  }
  const hunks: Hunk[] = [];
  let aIdx = 0;
  let current: Hunk | null = null;
  for (const op of ops) {
    if (op.type === 'same') {
      if (current) {
        hunks.push(current);
        current = null;
      }
      aIdx++;
    } else {
      if (!current) current = { aStart: aIdx, removed: [], added: [] };
      if (op.type === 'del') {
        current.removed.push(op.line);
        aIdx++;
      } else {
        current.added.push(op.line);
      }
    }
  }
  if (current) hunks.push(current);
  if (hunks.length === 0) return { ok: true, edits: [], changedRatio };
  if (hunks.length > REWRITE_CONVERSION_MAX_EDITS) {
    return fail(
      `la reescritura toca ${hunks.length} bloques separados (máximo ${REWRITE_CONVERSION_MAX_EDITS} edits convertibles); no es un cambio puntual`
    );
  }

  // Aplica hunk a hunk sobre el texto intermedio, expandiendo el contexto
  // (líneas iguales vecinas) hasta que el search sea único. Si el search
  // tuviera que abarcar casi todo el archivo, es ambiguo: no se convierte.
  const maxSearchLines = Math.max(40, Math.ceil(a.length * 0.6));
  let intermediate = original;
  // Desplazamiento de líneas acumulado por hunks ya aplicados.
  let lineShift = 0;
  const edits: ConvertedEdit[] = [];
  for (const hunk of hunks) {
    const start = hunk.aStart + lineShift;
    let context = 1;
    let applied = false;
    while (!applied) {
      const from = Math.max(0, start - context);
      const to = Math.min(
        splitLines(intermediate).length,
        start + hunk.removed.length + context
      );
      const currentLines = splitLines(intermediate);
      const searchLines = currentLines.slice(from, to);
      if (searchLines.length > maxSearchLines) {
        return fail(
          `el bloque cambiado en la línea ${hunk.aStart + 1} es ambiguo: desambiguarlo exigiría un search de ${searchLines.length} líneas sobre ${a.length}; no se convierte en silencio`
        );
      }
      const search = searchLines.join('\n');
      const occurrences = countOccurrences(intermediate, search);
      if (occurrences === 1) {
        const before = currentLines.slice(from, start);
        const after = currentLines.slice(
          start + hunk.removed.length,
          to
        );
        const replace = [...before, ...hunk.added, ...after].join('\n');
        edits.push({ search, replace });
        intermediate = intermediate.replace(search, replace);
        applied = true;
      } else if (occurrences === 0) {
        return fail(
          `el bloque cambiado en la línea ${hunk.aStart + 1} ya no coincide con el archivo actual (¿cambió entre la lectura y la escritura?); no se convierte`
        );
      } else {
        // Ambiguo con este contexto: expande. Si ya abarca todo el
        // archivo y sigue ambiguo, el tope de arriba lo corta.
        if (from === 0 && to === currentLines.length) {
          return fail(
            `el bloque cambiado en la línea ${hunk.aStart + 1} es ambiguo incluso con todo el archivo como contexto; no se convierte en silencio`
          );
        }
        context = context * 2 + 1;
      }
    }
    lineShift += hunk.added.length - hunk.removed.length;
  }
  if (intermediate !== proposed) {
    return fail(
      'la conversión a edits no reproduce exactamente el contenido propuesto; no se aplica'
    );
  }
  return { ok: true, edits, changedRatio };
}

export interface RewriteRetryDecision {
  shouldRetry: boolean;
  candidate?: { providerName: string; modelId: string };
  reason?: string;
}

/**
 * Si la conversión no es segura, el agente recibe el motivo exacto y
 * reintenta UNA vez (con otro modelo si hay candidato, como placeholder;
 * si no, con el mismo, porque el fallo fue de formato, no del modelo).
 * Solo bloquea por evidencia si el reintento también falla.
 */
export function decideRewriteConversionRetry(input: {
  failures: Array<{ path: string; reason: string }>;
  alreadyRetried: boolean;
  currentProvider?: string;
  currentModel?: string;
  fallbackCandidates?: Array<{ providerName: string; modelId: string }>;
  cancelled?: boolean;
}): RewriteRetryDecision {
  if (input.cancelled) return { shouldRetry: false, reason: 'corrida cancelada' };
  if (input.failures.length === 0) {
    return { shouldRetry: false, reason: 'sin fallos de conversión' };
  }
  if (input.alreadyRetried) {
    return {
      shouldRetry: false,
      reason: 'ya se reintentó una vez con el motivo exacto; la conversión sigue sin ser segura',
    };
  }
  const candidate =
    (input.fallbackCandidates || []).find(
      (c) =>
        c.providerName !== input.currentProvider ||
        c.modelId !== input.currentModel
    ) ||
    (input.currentProvider && input.currentModel
      ? { providerName: input.currentProvider, modelId: input.currentModel }
      : undefined);
  if (!candidate) {
    return {
      shouldRetry: false,
      reason: 'no hay modelo candidato para reintentar',
    };
  }
  return {
    shouldRetry: true,
    candidate,
    reason:
      `conversión a edits no segura en ${input.failures.map((f) => f.path).join(', ')}: ` +
      `reintento único con ${candidate.providerName}/${candidate.modelId} recibiendo el motivo exacto.`,
  };
}

// ---------------------------------------------------------------------------
// Fase 14.6 · Reintento por diff mal formado / search ambiguo
// ---------------------------------------------------------------------------

export interface PatchFormatRetryDecision {
  shouldRetry: boolean;
  candidate?: { providerName: string; modelId: string };
  reason?: string;
}

/**
 * Un agente escritor cuyo parche no aplica (diff mal formado, search
 * ambiguo o no encontrado) y por eso no escribió se reintenta UNA vez
 * con el motivo exacto, pidiendo edits search/replace con contexto
 * único. Otro modelo/proveedor si hay candidato; si no, el mismo,
 * porque el fallo fue de formato. Sin tercer intento: si el reintento
 * también falla, la guarda de evidencia bloquea como hoy.
 */
export function decidePatchFormatRetry(input: {
  failures: Array<{ path: string; reason: string }>;
  alreadyRetried: boolean;
  currentProvider?: string;
  currentModel?: string;
  fallbackCandidates?: Array<{ providerName: string; modelId: string }>;
  cancelled?: boolean;
}): PatchFormatRetryDecision {
  if (input.cancelled) return { shouldRetry: false, reason: 'corrida cancelada' };
  if (input.failures.length === 0) {
    return { shouldRetry: false, reason: 'sin fallos de parche' };
  }
  if (input.alreadyRetried) {
    return {
      shouldRetry: false,
      reason: 'ya se reintentó una vez con el motivo exacto; el parche sigue sin aplicar',
    };
  }
  const candidate =
    (input.fallbackCandidates || []).find(
      (c) =>
        c.providerName !== input.currentProvider ||
        c.modelId !== input.currentModel
    ) ||
    (input.currentProvider && input.currentModel
      ? { providerName: input.currentProvider, modelId: input.currentModel }
      : undefined);
  if (!candidate) {
    return {
      shouldRetry: false,
      reason: 'no hay modelo candidato para reintentar',
    };
  }
  return {
    shouldRetry: true,
    candidate,
    reason:
      `parche que no aplicó en ${input.failures.map((f) => f.path).join(', ')}: ` +
      `reintento único con ${candidate.providerName}/${candidate.modelId} recibiendo el motivo exacto.`,
  };
}

// ---------------------------------------------------------------------------
// Fase 14.9 · Alcance en modo Arreglar/Corregir.
// Prueba real 2026-12-28: la tarea nombraba prisma/schema.prisma y el
// Backend reescribió types/loansRepository/loansService/controladores que
// nadie pidió. En modo Arreglar, si la tarea nombra archivos concretos,
// solo se escribe en ellos, en archivos necesarios para ese arreglo
// (imports directos de los nombrados, mismo directorio, tests del
// nombrado, package.json si la tarea habla de dependencias/scripts) —
// lo demás se bloquea con motivo visible. Sin archivos nombrados la
// guarda no actúa: una reparación legítima multi-archivo sigue igual.
// ---------------------------------------------------------------------------

export interface FixScopeDecision {
  allowed: boolean;
  reason?: string;
}

function normRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

export function decideFixScopeWrite(input: {
  runMode?: 'create' | 'fix' | 'continue';
  /** Rutas concretas nombradas en la instrucción. */
  namedPaths: string[];
  /** Archivos necesarios para el arreglo (imports directos, etc.). */
  necessaryPaths?: string[];
  instruction?: string;
  relPath: string;
}): FixScopeDecision {
  if (input.runMode !== 'fix') return { allowed: true };
  const named = input.namedPaths.map(normRelPath).filter(Boolean);
  if (named.length === 0) return { allowed: true };
  const rel = normRelPath(input.relPath);
  const lower = rel.toLowerCase();
  if (named.some((p) => p.toLowerCase() === lower)) return { allowed: true };
  const necessary = (input.necessaryPaths || []).map(normRelPath);
  if (necessary.some((p) => p.toLowerCase() === lower)) return { allowed: true };
  // Mismo directorio que un archivo nombrado: crear el hermano que falta
  // (p. ej. repositories/loansRepository.ts junto a booksRepository.ts).
  const dirOf = (p: string) => p.split('/').slice(0, -1).join('/').toLowerCase();
  if (named.some((p) => dirOf(p) && dirOf(p) === dirOf(rel))) return { allowed: true };
  // Tests del archivo nombrado.
  const namedStems = named.map((p) =>
    (p.split('/').pop() || '').replace(/\.[^.]+$/, '').toLowerCase()
  );
  if (
    /(^|\/)(tests?|__tests__)(\/|$)/.test(lower) &&
    namedStems.some((stem) => stem && lower.includes(stem))
  ) {
    return { allowed: true };
  }
  // package.json cuando la tarea habla de dependencias o scripts.
  if (
    lower === 'package.json' &&
    /(dependencia|script|instala|declara|package\.json|npm)/i.test(input.instruction || '')
  ) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason:
      `Modo Arreglar (Fase 14.9): la tarea nombra ${named.join(', ')} y «${rel}» ` +
      `no es uno de esos archivos ni necesario para ese arreglo. Escritura bloqueada; ` +
      `limítate a lo nombrado o declara por qué ese archivo es imprescindible.`,
  };
}
