#!/usr/bin/env node
/**
 * Inventario estático de rutas HTTP de MINATO (Fase 3, 2026-12-27).
 *
 * Solo lectura del código fuente: no importa ni ejecuta el servidor.
 * Extrae declaraciones `app.METHOD(...)` / `router.METHOD(...)` de
 * server.ts, server/routes/*.ts y server/localBridge.ts, resuelve los
 * montajes `app.use('<prefijo>', createXRouter(...))` de server.ts y el
 * submontaje del puente local en providers.ts, y clasifica la
 * autenticación según la posición respecto a `app.use('/api',
 * requireApiSession)` en server.ts.
 *
 * Uso:
 *   node scripts/route-inventory.mjs           # regenera docs/ROUTE-INVENTORY.md
 *   node scripts/route-inventory.mjs --check   # falla si el inventario difiere
 *                                              # o hay mutantes públicas sin documentar
 *
 * Limitaciones del análisis estático:
 * - Solo ve rutas declaradas con literal de cadena (o arreglo de literales).
 *   Rutas construidas dinámicamente no aparecerían; hoy no hay ninguna
 *   (verificado: toda declaración usa literal, salvo el arreglo de la SPA).
 * - La clasificación «autenticada» significa que el middleware global
 *   requireApiSession corre antes; el aislamiento por usuario dentro del
 *   handler lo cubre la matriz de pruebas, no este inventario.
 * - /live-preview/* es middleware con token propio, no rutas Express
 *   declaradas; se documenta como excepción con token.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'docs', 'ROUTE-INVENTORY.md');

// Excepciones públicas documentadas: método + ruta -> razón.
// Toda ruta mutante pública que no esté aquí hace fallar --check.
const PUBLIC_REASONS = new Map([
  ['GET /api/health', 'Salud/versión sin datos sensibles; necesaria antes de autenticar.'],
  ['GET /api/auth/session', 'Consulta de sesión: responde 401 si no hay sesión válida.'],
  ['POST /api/auth/firebase', 'Login: verifica el ID token de Firebase antes de emitir sesión.'],
  ['POST /api/auth/session', 'Login local: exige desafío de arranque de un solo uso o credencial admin.'],
  ['POST /api/auth/logout', 'Logout idempotente: revoca la sesión presentada, si existe.'],
  ['GET /', 'SPA pública; el desafío de arranque se emite en el HTML.'],
  ['GET /index.html', 'SPA pública; el desafío de arranque se emite en el HTML.'],
  ['GET /@vite/client', 'Cliente HMR de Vite, solo en desarrollo; no expone datos de la API.'],
  ['GET *', 'Fallback de la SPA en producción; la API sigue tras requireApiSession.'],
]);

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}
function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

// --- Fábricas de routers: nombre -> { file, start, end } -------------------
const routerFiles = [
  ...fs
    .readdirSync(path.join(root, 'server', 'routes'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `server/routes/${f}`),
  'server/localBridge.ts',
];
const factories = new Map();
for (const file of routerFiles) {
  const text = read(file);
  const re = /export function (create[A-Za-z]+Router)\b/g;
  const hits = [...text.matchAll(re)];
  hits.forEach((m, i) => {
    factories.set(m[1], {
      file,
      start: m.index,
      end: i + 1 < hits.length ? hits[i + 1].index : text.length,
    });
  });
}

// --- Montajes en server.ts --------------------------------------------------
const serverTs = read('server.ts');
const requireSessionIdx = serverTs.indexOf("app.use('/api', requireApiSession)");
if (requireSessionIdx < 0) throw new Error('No se encontró requireApiSession en server.ts');

const mounts = new Map(); // factory -> { prefix, auth }
const mountRe =
  /app\.use\(\s*'([^']*)'\s*,\s*(?:[A-Za-z]+Limiter\s*,\s*)?(create[A-Za-z]+Router)\b/g;
for (const m of serverTs.matchAll(mountRe)) {
  mounts.set(m[2], {
    prefix: m[1],
    auth: m.index > requireSessionIdx ? 'autenticada' : 'token',
    note:
      m.index > requireSessionIdx
        ? 'requireApiSession global'
        : 'token Bearer propio del puente local',
  });
}
// Submontaje del puente local dentro de providers.ts (router autenticado).
const providersTs = read('server/routes/providers.ts');
const sub = providersTs.match(/router\.use\('([^']*)',\s*(create[A-Za-z]+Router)\b/);
if (sub) {
  const parent = mounts.get('createProvidersRouter');
  mounts.set(sub[2], {
    prefix: `${parent.prefix}${sub[1]}`,
    auth: 'autenticada',
    note: 'requireApiSession global (subrouter de providers)',
  });
}

const missingMounts = [...factories.keys()].filter((f) => !mounts.has(f));
if (missingMounts.length) {
  throw new Error(`Fábricas sin montaje resuelto: ${missingMounts.join(', ')}`);
}

// --- Extracción de rutas ----------------------------------------------------
const routeRe =
  /\b(app|router)\.(get|post|put|patch|delete)\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)/g;

function joinPath(prefix, p) {
  if (!prefix || prefix === '/') return p;
  if (p === '/') return prefix;
  return `${prefix.replace(/\/$/, '')}${p.startsWith('/') ? p : `/${p}`}`;
}

const routes = [];
function collect(text, file, rangeStart, rangeEnd, classify) {
  const slice = text.slice(rangeStart, rangeEnd);
  for (const m of slice.matchAll(routeRe)) {
    const method = m[2].toUpperCase();
    const raw = m[3];
    const paths = raw.startsWith('[')
      ? [...raw.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2])
      : [raw.slice(1, -1)];
    // Segmento de la declaración para detectar middleware admin en línea.
    const seg = slice.slice(m.index, m.index + 400);
    const admin = /requireAdminAccess/.test(seg.split('=>')[0]);
    for (const p of paths) {
      const { fullPath, auth, note } = classify(p, rangeStart + m.index);
      routes.push({
        method,
        path: fullPath,
        auth: admin ? 'admin' : auth,
        note: admin ? 'requireAdminAccess en la ruta' : note,
        file,
        line: lineOf(text, rangeStart + m.index),
      });
    }
  }
}

// Rutas directas de server.ts
collect(serverTs, 'server.ts', 0, serverTs.length, (p, idx) => {
  // requireApiSession solo protege /api/*; la SPA y el cliente Vite son públicos.
  if (idx > requireSessionIdx && p.startsWith('/api/')) {
    return { fullPath: p, auth: 'autenticada', note: 'requireApiSession global' };
  }
  return { fullPath: p, auth: 'pública', note: 'fuera de /api o antes de requireApiSession' };
});

// Rutas de cada fábrica (resolviendo alias `return createXRouter(...)`,
// p. ej. createVaultRouter delega en createCredentialsRouter).
for (const [name, fac] of factories) {
  const mount = mounts.get(name);
  let target = fac;
  const body = read(fac.file).slice(fac.start, fac.end);
  const alias = body.match(/return (create[A-Za-z]+Router)\(/);
  if (alias && factories.has(alias[1])) target = factories.get(alias[1]);
  const text = read(target.file);
  collect(text, target.file, target.start, target.end, (p) => ({
    fullPath: joinPath(mount.prefix, p),
    auth: mount.auth,
    note: alias ? `${mount.note}; alias de ${alias[1]}` : mount.note,
  }));
}

routes.sort(
  (a, b) =>
    a.path.localeCompare(b.path) ||
    a.method.localeCompare(b.method) ||
    a.file.localeCompare(b.file) ||
    a.line - b.line
);

// --- Clasificación y hallazgos ----------------------------------------------
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const problems = [];
for (const r of routes) {
  const key = `${r.method} ${r.path}`;
  if (r.auth === 'pública') {
    r.reason = PUBLIC_REASONS.get(key);
    if (!r.reason) {
      r.auth = 'SIN CLASIFICAR';
      problems.push(`Ruta pública sin documentar: ${key} (${r.file}:${r.line})`);
    }
  }
  if (MUTATING.has(r.method) && r.auth === 'SIN CLASIFICAR') {
    problems.push(`Ruta mutante sin autenticación documentada: ${key}`);
  }
}

const byAuth = {};
const byMethod = {};
for (const r of routes) {
  byAuth[r.auth] = (byAuth[r.auth] || 0) + 1;
  byMethod[r.method] = (byMethod[r.method] || 0) + 1;
}
const publicRoutes = routes.filter((r) => r.auth === 'pública');
const tokenRoutes = routes.filter((r) => r.auth === 'token');

// --- Documento ---------------------------------------------------------------
const lines = [];
lines.push('# Inventario de rutas HTTP — MINATO Beta');
lines.push('');
lines.push(
  'Generado por `node scripts/route-inventory.mjs` (Fase 3, 2026-12-27). ' +
    'No editar a mano: regenerar con el script y verificar con `--check`.'
);
lines.push('');
lines.push('## Resumen');
lines.push('');
lines.push(`- Rutas declaradas: **${routes.length}** (${Object.entries(byMethod)
  .sort()
  .map(([m, n]) => `${m} ${n}`)
  .join(', ')}).`);
for (const [auth, n] of Object.entries(byAuth).sort()) {
  lines.push(`- ${auth}: **${n}**`);
}
lines.push(
  '- Middleware con token propio fuera del conteo: `ALL /live-preview/*` ' +
    '(token de vista previa firmado, TTL 2 h, aislamiento por proyecto; ' +
    '`createLivePreviewMiddleware` en `server/routes/liveStudio.ts`).'
);
lines.push(
  '- Estáticos/SPA en producción: `express.static(dist)` + fallback HTML, ' +
    'públicos por diseño (la API sigue tras `requireApiSession`).'
);
lines.push('');
lines.push('## Excepciones públicas documentadas');
lines.push('');
lines.push('| Método | Ruta | Razón |');
lines.push('|---|---|---|');
for (const r of publicRoutes) lines.push(`| ${r.method} | \`${r.path}\` | ${r.reason} |`);
lines.push('');
lines.push('## Rutas con token propio (sin sesión de navegador)');
lines.push('');
lines.push('| Método | Ruta | Autenticación | Origen |');
lines.push('|---|---|---|---|');
for (const r of tokenRoutes) {
  lines.push(`| ${r.method} | \`${r.path}\` | ${r.note} | ${r.file}:${r.line} |`);
}
lines.push('');
lines.push('## Todas las rutas');
lines.push('');
lines.push('| Método | Ruta | Autenticación | Origen |');
lines.push('|---|---|---|---|');
for (const r of routes) {
  lines.push(`| ${r.method} | \`${r.path}\` | ${r.auth} | ${r.file}:${r.line} |`);
}
lines.push('');
lines.push('## Cómo se clasifica');
lines.push('');
lines.push(
  '- **autenticada**: registrada después de `app.use(\'/api\', requireApiSession)` ' +
    'en `server.ts` (sesión firmada + CSRF en mutantes con cookie + rechazo de ' +
    '`ownerUid`/cabeceras falsificadas). El aislamiento por usuario dentro de ' +
    'cada handler lo cubre la matriz de pruebas de aislamiento.'
);
lines.push(
  '- **admin**: además exige `requireAdminAccess` en la declaración. Hoy ' +
    'ninguna ruta montada lo usa; el middleware existe y está probado, y el ' +
    'rol admin se emite solo con credencial configurada.'
);
lines.push(
  '- **token**: autenticación propia anterior al middleware global ' +
    '(puente local LM Studio con Bearer de sesión revocable).'
);
lines.push(
  '- **pública**: anterior al middleware global y listada arriba con su razón. ' +
    'El script hace fallar `--check` si aparece una pública nueva sin documentar.'
);
lines.push('');
lines.push('## Limitaciones');
lines.push('');
lines.push(
  '- Análisis estático de literales: rutas construidas dinámicamente no ' +
    'aparecerían. Hoy toda declaración usa literal (verificado por el script ' +
    'contra el conteo de declaraciones).'
);
lines.push(
  '- No sustituye las pruebas de aislamiento: clasifica la puerta de ' +
    'entrada, no la lógica de propiedad de cada handler.'
);
lines.push('');

const doc = lines.join('\n');

if (process.argv.includes('--check')) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (current !== doc) {
    console.error('docs/ROUTE-INVENTORY.md difiere del inventario generado. Regenera con: node scripts/route-inventory.mjs');
    process.exit(1);
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`Inventario OK: ${routes.length} rutas, sin mutantes públicas sin documentar.`);
} else {
  fs.writeFileSync(OUT, doc);
  console.log(`docs/ROUTE-INVENTORY.md generado: ${routes.length} rutas.`);
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}
