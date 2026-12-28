// Fase 14.8 · Base de datos que arranca, errores que no tumban y
// completado verificado. Prueba real 2026-12-28 (MINATO ACADEMY):
// Prisma postgresql sin DATABASE_URL tumbó el backend aislado, las
// rutas /api/profile y /api/evaluations nunca existieron (404 HTML) y
// una corrida de arreglo escribió un edit trivial, quedó «Completado»
// y la síntesis afirmó SQLite/.env/profile inventados.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatBackendStartError } from '../server/capabilities/backendErrorCause.ts';
import {
  buildGreenfieldScaffold,
  writeGreenfieldScaffold,
} from '../server/orchestrator/greenfieldScaffold.ts';
import {
  decideRequestedCheckRetry,
  extractRequestedChecks,
  sanitizeSynthesis,
  verifyRequestedChecks,
} from '../server/orchestrator/minimalScopeGuards.ts';

const tmpDirs: string[] = [];
const procs: ChildProcess[] = [];
function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (procs.length) procs.pop()?.kill('SIGKILL');
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const DB_PROMPT =
  'Crea una plataforma de cursos con React, backend Express, base de datos ' +
  'y módulos de cursos, evaluaciones y perfil';

describe('Fase 14.8 · scaffold con base de datos que arranca', () => {
  it('sin servidor nombrado genera SQLite local + .env listo, ningún postgresql', () => {
    const plan = buildGreenfieldScaffold({
      instruction: DB_PROMPT,
      projectName: 'MINATO ACADEMY',
    });
    const byPath = new Map(plan.files.map((f) => [f.path, f.content]));
    expect(plan.dbProvider).toBe('sqlite');
    expect(plan.dbProviderExplicit).toBe(false);
    expect(byPath.get('prisma/schema.prisma')).toContain('provider = "sqlite"');
    expect(byPath.get('.env')).toContain('DATABASE_URL="file:./dev.db"');
    expect(byPath.get('.env.example')).toContain('DATABASE_URL="file:./dev.db"');
    for (const content of byPath.values()) {
      expect(content).not.toContain('postgresql');
    }
    expect(plan.summary).toContain('SQLite local');
    expect(plan.summary).toContain('no cambies el provider');
    expect(plan.warnings).toEqual([]);
  });

  it('PostgreSQL explícito se respeta, sin .env inventado y con aviso de lo que falta', () => {
    const plan = buildGreenfieldScaffold({
      instruction: 'Crea una app React con backend Express y base de datos PostgreSQL',
      projectName: 'Inventario',
    });
    const byPath = new Map(plan.files.map((f) => [f.path, f.content]));
    expect(plan.dbProvider).toBe('postgresql');
    expect(plan.dbProviderExplicit).toBe(true);
    expect(byPath.get('prisma/schema.prisma')).toContain('provider = "postgresql"');
    expect(byPath.has('.env')).toBe(false);
    expect(byPath.get('.env.example')).toContain('postgresql://');
    expect(plan.warnings.join(' ')).toContain('DATABASE_URL');
    expect(plan.summary).toContain('DATABASE_URL');
  });

  it('el backend del scaffold trae 404 JSON /api, middleware de errores y asyncHandler', () => {
    const plan = buildGreenfieldScaffold({ instruction: DB_PROMPT });
    const byPath = new Map(plan.files.map((f) => [f.path, f.content]));
    const index = byPath.get('backend/src/index.ts') || '';
    expect(index).toContain("app.use('/api', apiNotFound)");
    expect(index).toContain('app.use(errorHandler)');
    const middleware = byPath.get('backend/src/middleware/errorHandler.ts') || '';
    expect(middleware).toContain('Ruta no encontrada');
    expect(middleware).toContain('status(404).json');
    expect(middleware).toContain('status(500).json');
    expect(middleware).toContain('asyncHandler');
    expect(middleware).toContain('.catch(next)');
  });

  it('un endpoint async que falla responde 500 JSON y el proceso sigue vivo; ruta inexistente 404 JSON', async () => {
    const dir = tmp('minato-fase148-');
    const plan = buildGreenfieldScaffold({ instruction: DB_PROMPT });
    writeGreenfieldScaffold(dir, plan);
    // Dependencias del propio repo (sin red): express/cors/helmet/tsx.
    fs.symlinkSync(
      path.join(process.cwd(), 'node_modules'),
      path.join(dir, 'node_modules'),
      'dir'
    );
    // Ruta de prueba que explota como Prisma sin DATABASE_URL.
    const indexPath = path.join(dir, 'backend/src/index.ts');
    const index = fs
      .readFileSync(indexPath, 'utf-8')
      // cors está declarado en el scaffold pero no en el repo de MINATO;
      // en el proyecto del usuario lo instala «Instalar dependencias».
      .replace("import cors from 'cors';\n", '')
      .replace('app.use(cors());\n', '')
      .replace(
        "import { apiNotFound, errorHandler } from './middleware/errorHandler';",
        "import { apiNotFound, asyncHandler, errorHandler } from './middleware/errorHandler';"
      )
      .replace(
        "app.use('/api', apiNotFound);",
        "app.get('/api/courses', asyncHandler(async () => { throw new Error('Environment variable not found: DATABASE_URL'); }));\napp.use('/api', apiNotFound);"
      );
    fs.writeFileSync(indexPath, index);

    const port = 41000 + Math.floor(Math.random() * 2000);
    const proc = spawn(
      path.join(process.cwd(), 'node_modules/.bin/tsx'),
      ['backend/src/index.ts'],
      { cwd: dir, env: { ...process.env, PORT: String(port) } }
    );
    procs.push(proc);
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        up = res.ok;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    expect(up).toBe(true);

    const failing = await fetch(`http://127.0.0.1:${port}/api/courses`);
    expect(failing.status).toBe(500);
    expect(await failing.json()).toEqual({ error: 'Error interno del servidor' });

    // El proceso sigue vivo tras el 500.
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(health.status).toBe(200);

    const missing = await fetch(`http://127.0.0.1:${port}/api/profile`);
    expect(missing.status).toBe(404);
    const missingBody = (await missing.json()) as { error: string };
    expect(missingBody.error).toContain('Ruta no encontrada: GET /api/profile');
  }, 30_000);
});

describe('Fase 14.8 · preview con causa útil', () => {
  it('DATABASE_URL ausente se nombra con acción, no socket hang up', () => {
    const result = formatBackendStartError(
      'PrismaClientInitializationError: Invalid `prisma.course.findMany()` invocation\n' +
        'error: Environment variable not found: DATABASE_URL.\n' +
        '  -->  schema.prisma:7\nNode.js v22.24.0'
    );
    expect(result.kind).toBe('missing_env');
    expect(result.cause).toContain('DATABASE_URL');
    expect(result.suggestedAction).toContain('file:./dev.db');
    expect(result.message).not.toContain('socket hang up');
  });

  it('Cannot GET /api/evaluations se explica como ruta no registrada', () => {
    const result = formatBackendStartError(
      '<pre>Cannot GET /api/evaluations</pre>'
    );
    expect(result.kind).toBe('route_not_found');
    expect(result.cause).toContain('GET /api/evaluations');
  });
});

describe('Fase 14.8 · completado verificado contra lo pedido', () => {
  const instruction =
    'Solo backend: 1) cambia Prisma a SQLite local y crea el archivo .env ' +
    'con DATABASE_URL="file:./dev.db". 2) Crea la ruta GET /api/profile ' +
    'que el frontend ya pide. No toques el frontend.';

  it('extrae ruta, provider y .env como pedidos comprobables', () => {
    const checks = extractRequestedChecks(instruction);
    expect(checks.map((c) => c.label)).toEqual(
      expect.arrayContaining(['GET /api/profile', 'Prisma con provider sqlite', 'archivo .env'])
    );
  });

  it('el edit trivial de MINATO ACADEMY no verifica nada: tres fallos con motivo', () => {
    const checks = extractRequestedChecks(instruction);
    const failures = verifyRequestedChecks(checks, {
      'backend/src/controllers/courseController.ts':
        'export const getCourses = async (req, res) => { res.json([]); };',
      'prisma/schema.prisma':
        'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}',
      'backend/src/index.ts':
        "app.use('/api/courses', coursesRouter);",
    });
    expect(failures).toHaveLength(3);
    expect(failures.map((f) => f.reason).join(' ')).toContain('/api/profile');
    expect(failures.map((f) => f.reason).join(' ')).toContain('postgresql');
    expect(failures.map((f) => f.reason).join(' ')).toContain('.env');
  });

  it('creando la ruta, el provider y el .env sí verifica', () => {
    const checks = extractRequestedChecks(instruction);
    const failures = verifyRequestedChecks(checks, {
      'backend/src/index.ts':
        "app.use('/api/profile', profileRouter);\napp.use('/api/courses', coursesRouter);",
      'prisma/schema.prisma':
        'datasource db {\n  provider = "sqlite"\n  url = env("DATABASE_URL")\n}',
      '.env': 'DATABASE_URL="file:./dev.db"\n',
    });
    expect(failures).toEqual([]);
  });

  it('sin verificar reintenta una vez con el motivo; ya reintentado no', () => {
    const failures = verifyRequestedChecks(
      extractRequestedChecks('Crea la ruta GET /api/profile'),
      { 'backend/src/index.ts': "app.use('/api/courses', coursesRouter);" }
    );
    const decision = decideRequestedCheckRetry({
      failures,
      alreadyRetried: false,
      currentProvider: 'Gemini',
      currentModel: 'gemini-3.5-flash-lite',
      fallbackCandidates: [{ providerName: 'Cohere', modelId: 'command-a-03-2025' }],
    });
    expect(decision.shouldRetry).toBe(true);
    expect(decision.candidate?.providerName).toBe('Cohere');
    expect(decision.reason).toContain('/api/profile');
    expect(
      decideRequestedCheckRetry({ failures, alreadyRetried: true }).shouldRetry
    ).toBe(false);
  });
});

describe('Fase 14.8 · síntesis sin archivos inventados', () => {
  it('retira afirmaciones y viñetas de archivos no escritos, conserva los reales', () => {
    const result = sanitizeSynthesis({
      text: [
        'Se configuró SQLite local y se creó el archivo .env correspondiente.',
        'Se implementó la ruta en backend/src/controllers/profileController.ts.',
        'Archivos reales creados/modificados en workspace:',
        '- .env',
        '- prisma/schema.prisma',
        '- backend/src/controllers/courseController.ts',
        'El controlador de cursos quedó actualizado.',
      ].join('\n'),
      writtenFiles: ['backend/src/controllers/courseController.ts'],
      deliveryBlocked: true,
    });
    expect(result.text).not.toContain('Se implementó la ruta en');
    expect(result.text).not.toContain('- .env');
    expect(result.text).not.toContain('- prisma/schema.prisma');
    expect(result.text).toContain('- backend/src/controllers/courseController.ts');
    expect(result.removed.join(' ')).toContain('.env');
    expect(result.text).toContain('Nota de honestidad');
  });
});
