// Fase 14.4 · Error de backend con causa, no con cola de stack.
//
// Prueba real 2026-12-28 (TaskFlow): el aviso «Backend no disponible para
// la vista previa» mostraba la cola del stack (onImport.tracePromise,
// asyncRunEntryPointWithESMLoader, Node.js v22.24.0) y sugería instalar
// dependencias, cuando la causa real era «ReferenceError: __dirname is
// not defined in ES module scope» en backend/src/services/taskService.ts:5.
// Este módulo extrae la primera línea útil con archivo:línea y sugiere la
// acción según la causa detectada. Lo usan la preview integrada (vía
// previewBackendRunner) y la validación HTTP (stageValidators).

import path from 'node:path';

export interface BackendErrorCause {
  /** Causa legible, sin stack. */
  cause: string;
  /** Ruta relativa al proyecto y línea, cuando se detecta. */
  location?: string;
  /** Acción sugerida según la causa. */
  suggestedAction: string;
  /** Mensaje completo listo para mostrar. */
  message: string;
  kind:
    | 'missing_module'
    | 'esm_cjs_mismatch'
    | 'port_in_use'
    | 'missing_tsx'
    | 'syntax'
    | 'missing_env'
    | 'route_not_found'
    | 'generic';
}

/** Fase 46: warnings conocidos de Node, aviso y no error. */
export const KNOWN_WARNING_RX =
  /ExperimentalWarning|DeprecationWarning|--trace-warnings|SQLite is an experimental feature/i;
export function isKnownWarningLine(line: string): boolean {
  return KNOWN_WARNING_RX.test(String(line || ''));
}
export function stripKnownWarnings(raw: string): string {
  return String(raw || '').split(/\r?\n/).filter((l) => !isKnownWarningLine(l)).join('\n');
}

const STACK_TAIL_RX =
  /^\s*at\s|onImport\.tracePromise|asyncRunEntryPointWithESMLoader|^Node\.js v\d|^\s*\^+\s*$|ModuleJob\.run|node:internal\//;

function cleanLines(raw: string): string[] {
  return String(raw || '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

function extractLocation(
  lines: string[],
  projectRoot?: string
): string | undefined {
  for (const line of lines) {
    const match =
      /((?:\/[\w@.\-]+)+|(?:[\w@.\-]+\/)+[\w@.\-]+)\.(tsx?|jsx?|mjs|cjs):(\d+)(?::\d+)?/.exec(
        line
      );
    if (!match) continue;
    let file = `${match[1]}.${match[2]}`;
    const lineNo = match[3];
    if (projectRoot && path.isAbsolute(file)) {
      const rel = path.relative(projectRoot, file);
      if (rel && !rel.startsWith('..')) file = rel;
    }
    // Sin raíz conocida, recorta a la parte del proyecto si se reconoce.
    if (path.isAbsolute(file)) {
      const marker = /\/(backend|server|api|src)\//.exec(file);
      if (marker) file = file.slice(marker.index + 1);
    }
    return `${file.replace(/\\/g, '/')}:${lineNo}`;
  }
  return undefined;
}

/**
 * Formatea el error de arranque de un backend del proyecto: causa útil
 * con archivo:línea y acción según la causa. Nunca devuelve la cola del
 * stack (onImport.tracePromise, Node.js v…) como explicación.
 */
export function formatBackendStartError(
  rawError: string,
  opts?: { projectRoot?: string; fallback?: string }
): BackendErrorCause {
  const lines = cleanLines(stripKnownWarnings(rawError));
  const useful = lines.filter((l) => !STACK_TAIL_RX.test(l));
  const location = extractLocation(lines, opts?.projectRoot);
  const text = lines.join('\n');

  const finish = (
    kind: BackendErrorCause['kind'],
    cause: string,
    suggestedAction: string
  ): BackendErrorCause => ({
    kind,
    cause,
    location,
    suggestedAction,
    message:
      `${cause}${location ? ` (${location})` : ''}. ` +
      `Acción sugerida: ${suggestedAction}`,
  });

  // Fase 14.8: falta DATABASE_URL (Prisma contra un servidor que no
  // existe): causa y acción exactas, no «socket hang up» genérico.
  const missingEnv =
    /Environment variable not found:\s*([A-Z][A-Z0-9_]*)/.exec(text) ||
    /\b(DATABASE_URL)\b[^\n]*(?:not found|no existe|missing|undefined)/i.exec(text);
  if (missingEnv) {
    const name = missingEnv[1];
    return finish(
      'missing_env',
      `falta la variable de entorno ${name} que la base de datos necesita`,
      name === 'DATABASE_URL'
        ? 'crea el .env del proyecto con DATABASE_URL (para SQLite local: DATABASE_URL="file:./dev.db" y provider = "sqlite" en prisma/schema.prisma) o configura el servidor de base de datos pedido, y recarga la vista previa'
        : `define ${name} en el .env del proyecto y recarga la vista previa`
    );
  }

  // Fase 14.8: ruta /api que el backend no registra (404 HTML de Express).
  const cannotRoute = /Cannot (GET|POST|PUT|PATCH|DELETE) (\/[^\s<"]*)/.exec(text);
  if (cannotRoute) {
    return finish(
      'route_not_found',
      `el backend no tiene registrada la ruta ${cannotRoute[1]} ${cannotRoute[2]}`,
      'crea esa ruta en el backend (router + app.use) o corrige la llamada del frontend; no es un problema de dependencias'
    );
  }

  // __dirname / require / exports en ESM: no es falta de dependencias.
  const esmMatch =
    /(ReferenceError:\s*(?:__dirname|__filename|require|exports|module) is not defined[^\n]*)/.exec(
      text
    ) ||
    /(require is not defined[^\n]*|exports is not defined[^\n]*)/.exec(text);
  if (esmMatch || /is not defined in ES module scope/.test(text)) {
    const cause =
      esmMatch?.[1]?.trim() ||
      'ReferenceError: __dirname is not defined in ES module scope';
    return finish(
      'esm_cjs_mismatch',
      cause,
      'el proyecto usa módulos ES: convierte ese archivo a import/export y calcula la ruta con fileURLToPath(import.meta.url) en vez de __dirname/require; no es un problema de dependencias'
    );
  }

  const missingModule =
    /Cannot find (?:module|package) ['"]([^'"]+)['"]/.exec(text) ||
    /ERR_MODULE_NOT_FOUND[^\n]*['"]([^'"]+)['"]/.exec(text);
  if (missingModule || /ERR_MODULE_NOT_FOUND|Cannot find module/.test(text)) {
    const name = missingModule?.[1];
    if (name === 'tsx' || /falta `tsx`|requiere `tsx`/.test(text)) {
      return finish(
        'missing_tsx',
        'falta `tsx` en node_modules del proyecto para ejecutar el backend TypeScript',
        'instala las dependencias del proyecto (botón «Instalar dependencias» en Live Studio o `npm install` en tu terminal) y recarga la vista previa'
      );
    }
    return finish(
      'missing_module',
      name
        ? `falta el módulo '${name}' (Cannot find module '${name}')`
        : 'falta un módulo del proyecto (Cannot find module)',
      'instala las dependencias del proyecto (botón «Instalar dependencias» en Live Studio o `npm install` en tu terminal) y recarga la vista previa'
    );
  }
  if (/falta `tsx`|requiere `tsx` compatible/.test(text)) {
    return finish(
      'missing_tsx',
      'falta `tsx` en node_modules del proyecto para ejecutar el backend TypeScript',
      'instala las dependencias del proyecto (botón «Instalar dependencias» en Live Studio o `npm install` en tu terminal) y recarga la vista previa'
    );
  }

  if (/EADDRINUSE|address already in use/i.test(text)) {
    const port = /:(\d{2,5})\b/.exec(text)?.[1];
    return finish(
      'port_in_use',
      `el puerto${port ? ` ${port}` : ''} ya está en uso (EADDRINUSE)`,
      'cierra el proceso que ocupa ese puerto o detén el backend anterior en Live Studio y vuelve a arrancarlo; no es un problema de dependencias'
    );
  }

  const syntaxLine = useful.find((l) => /^SyntaxError:/.test(l));
  if (syntaxLine) {
    return finish(
      'syntax',
      syntaxLine.slice(0, 300),
      'corrige la sintaxis en el archivo y línea indicados y recarga la vista previa'
    );
  }

  const errorLine =
    useful.find((l) =>
      /^(?:ReferenceError|TypeError|RangeError|Error):/.test(l)
    ) || useful.find((l) => !/^\//.test(l) && !/^\w+\s*=/.test(l));
  const cause = (errorLine || opts?.fallback || 'El backend del proyecto no arrancó.').slice(
    0,
    300
  );
  return finish(
    'generic',
    cause,
    'revisa el error en los logs del backend en Live Studio y corrige la causa indicada antes de recargar la vista previa'
  );
}
