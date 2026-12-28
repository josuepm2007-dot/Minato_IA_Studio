// Fase 14.5 · Scaffold primero en «Crear desde cero».
//
// En un workspace vacío la primera ola no puede gastarse editando
// metadatos: MINATO levanta determinísticamente el esqueleto real según
// el stack pedido (solo archivos y dependencias declaradas; nada se
// instala y no se toca la red) y los agentes construyen los módulos
// sobre ese esqueleto con dueños por capa. Nunca sobrescribe archivos
// existentes: en un proyecto con código no hay re-scaffold.
import fs from 'node:fs';
import path from 'node:path';
import { estimateInstructionScope } from '../../shared/runModes.ts';

export interface ScaffoldFile {
  path: string;
  content: string;
  layer: 'frontend' | 'backend' | 'shared' | 'database';
}

export interface ScaffoldPlan {
  files: ScaffoldFile[];
  stack: string[];
  summary: string;
  /** Fase 14.8: proveedor Prisma elegido y si fue pedido explícito. */
  dbProvider?: string;
  dbProviderExplicit?: boolean;
  /** Avisos visibles (p. ej. falta DATABASE_URL de un servidor pedido). */
  warnings: string[];
}

function slugifyName(name: string): string {
  const slug = String(name || 'minato-app')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'minato-app';
}

/**
 * Plan de esqueleto según lo pedido en la instrucción. React+Vite+TS por
 * defecto en frontend; Express si hay backend; Prisma si se pidió, con
 * el proveedor nombrado. Fase 14.8: si hay base de datos sin servidor
 * nombrado, el proveedor es SQLite local con .env listo (antes era
 * PostgreSQL sin DATABASE_URL y la API nacía caída: MINATO ACADEMY,
 * 2026-12-28). PostgreSQL/MySQL solo si se piden explícitamente.
 * shadcn/ui, Lucide y Recharts se declaran solo si se pidieron.
 */
export function buildGreenfieldScaffold(input: {
  instruction: string;
  projectName?: string;
}): ScaffoldPlan {
  const text = String(input.instruction || '');
  const lower = text.toLowerCase();
  const scope = estimateInstructionScope(text);
  const name = slugifyName(input.projectName || 'minato-app');

  const wantsReact = scope.hasFrontend || /react|vite|tailwind/i.test(lower);
  const wantsBackend = scope.hasBackend;
  const wantsDatabase = scope.hasDatabase || /prisma/i.test(lower);
  // Fase 14.6: un backend con base de datos se sostiene con Prisma por
  // defecto (los agentes generan imports de @prisma/client aunque el
  // prompt no nombre el ORM); solo se omite si se pide SQL crudo/sin ORM.
  const wantsPrisma =
    /prisma/i.test(lower) ||
    (scope.hasBackend &&
      wantsDatabase &&
      !/sin\s+(prisma|orm)|no\s+(uses?\s+)?prisma|sql\s+crudo|raw\s+sql/i.test(lower));
  const wantsTailwind = /tailwind/i.test(lower) || wantsReact;
  const wantsLucide = /lucide/i.test(lower);
  const wantsRecharts = /recharts/i.test(lower);
  const wantsShadcn = /shadcn/i.test(lower);
  const wantsZod = /\bzod\b/i.test(lower);
  // Fase 14.8: proveedor explícito vs. defecto que arranca sin configurar.
  const explicitDbProvider = /mysql|mariadb/i.test(lower)
    ? 'mysql'
    : /postgres(?:ql)?/i.test(lower)
      ? 'postgresql'
      : /sqlite/i.test(lower)
        ? 'sqlite'
        : null;
  const dbProvider = explicitDbProvider || 'sqlite';
  const warnings: string[] = [];
  if (
    wantsDatabase &&
    explicitDbProvider &&
    explicitDbProvider !== 'sqlite' &&
    !/database_url\s*=|:\/\/[^\s"']+@/i.test(text)
  ) {
    warnings.push(
      `Pediste ${explicitDbProvider === 'postgresql' ? 'PostgreSQL' : 'MySQL'} explícito: se respeta, pero falta un servidor real y DATABASE_URL en .env (ver .env.example); sin eso la API responderá 500 hasta configurarlo.`
    );
  }

  const stack: string[] = [];
  if (wantsReact) stack.push('React', 'Vite', 'TypeScript');
  if (wantsTailwind) stack.push('Tailwind CSS');
  if (wantsShadcn) stack.push('shadcn/ui');
  if (wantsLucide) stack.push('Lucide React');
  if (wantsRecharts) stack.push('Recharts');
  if (wantsBackend) stack.push('Node.js', 'Express');
  if (wantsDatabase) stack.push(dbProvider === 'postgresql' ? 'PostgreSQL' : dbProvider === 'sqlite' ? 'SQLite local' : dbProvider);
  if (wantsPrisma) stack.push('Prisma ORM');
  if (wantsZod) stack.push('Zod');

  const dependencies: Record<string, string> = {};
  const devDependencies: Record<string, string> = {
    typescript: '^5.7.3',
  };
  if (wantsReact) {
    dependencies.react = '^19.0.0';
    dependencies['react-dom'] = '^19.0.0';
    devDependencies.vite = '^7.3.8';
    devDependencies['@vitejs/plugin-react'] = '^4.3.4';
    devDependencies['@types/react'] = '^19.0.10';
    devDependencies['@types/react-dom'] = '^19.0.4';
  }
  if (wantsTailwind) {
    devDependencies.tailwindcss = '^4.0.9';
    devDependencies['@tailwindcss/vite'] = '^4.0.9';
  }
  if (wantsLucide) dependencies['lucide-react'] = '^0.475.0';
  if (wantsRecharts) dependencies.recharts = '^2.15.0';
  if (wantsShadcn) {
    // shadcn/ui se copia al proyecto; se declaran sus utilidades base.
    dependencies['class-variance-authority'] = '^0.7.1';
    dependencies.clsx = '^2.1.1';
    dependencies['tailwind-merge'] = '^3.0.1';
  }
  if (wantsBackend) {
    // Fase 14.6: todo backend Express del scaffold declara lo que su
    // código y los módulos generados usan: express, cors, helmet, zod
    // y tsx para ejecutarlo, con sus tipos.
    dependencies.express = '^4.21.2';
    dependencies.cors = '^2.8.5';
    dependencies.helmet = '^7.1.0';
    dependencies.zod = '^3.24.1';
    devDependencies['@types/express'] = '^4.17.21';
    devDependencies['@types/cors'] = '^2.8.17';
    devDependencies['@types/node'] = '^22.0.0';
    devDependencies.tsx = '^4.19.3';
  }
  if (wantsPrisma) {
    dependencies['@prisma/client'] = '^6.0.0';
    devDependencies.prisma = '^6.0.0';
  }
  if (wantsZod) dependencies.zod = '^3.24.1';

  const scripts: Record<string, string> = {};
  if (wantsReact) {
    scripts.dev = 'vite';
    scripts.build = 'tsc --noEmit && vite build';
    scripts.preview = 'vite preview';
  }
  if (wantsBackend) {
    scripts.server = 'tsx backend/src/index.ts';
    scripts['dev:server'] = 'tsx watch backend/src/index.ts';
  }
  if (wantsPrisma) {
    scripts['db:generate'] = 'prisma generate';
    scripts['db:migrate'] = 'prisma migrate dev';
  }
  scripts.typecheck = 'tsc --noEmit';

  const files: ScaffoldFile[] = [];
  files.push({
    path: 'tsconfig.json',
    layer: 'shared',
    content:
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            esModuleInterop: true,
            skipLibCheck: true,
            forceConsistentCasingInFileNames: true,
            resolveJsonModule: true,
            isolatedModules: true,
            noEmit: true,
          },
          include: ['src', 'backend', 'vite.config.ts'],
        },
        null,
        2
      ) + '\n',
  });
  files.push({
    path: '.gitignore',
    layer: 'shared',
    content: 'node_modules\ndist\n.env\n*.db\n',
  });
  if (wantsDatabase) {
    files.push({
      path: '.env.example',
      layer: 'database',
      content:
        dbProvider === 'sqlite'
          ? 'DATABASE_URL="file:./dev.db"\nPORT=3001\n'
          : `DATABASE_URL="${dbProvider}://usuario:contrasena@localhost:5432/${name.replace(/-/g, '_')}"\nPORT=3001\n`,
    });
    // Fase 14.8: SQLite local trae su .env listo para arrancar sin
    // configurar nada (la URL es relativa a prisma/schema.prisma).
    // Un servidor explícito no inventa credenciales: solo .env.example.
    if (dbProvider === 'sqlite') {
      files.push({
        path: '.env',
        layer: 'database',
        content: 'DATABASE_URL="file:./dev.db"\nPORT=3001\n',
      });
    }
  }

  if (wantsReact) {
    files.push({
      path: 'index.html',
      layer: 'frontend',
      content: `<!doctype html>\n<html lang="es">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${input.projectName || name}</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n`,
    });
    files.push({
      path: 'vite.config.ts',
      layer: 'frontend',
      content: `import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n${wantsTailwind ? "import tailwindcss from '@tailwindcss/vite';\n" : ''}\nexport default defineConfig({\n  plugins: [react()${wantsTailwind ? ', tailwindcss()' : ''}],\n  server: {\n    proxy: {\n      '/api': 'http://localhost:3001',\n    },\n  },\n});\n`,
    });
    files.push({
      path: 'src/main.tsx',
      layer: 'frontend',
      content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\nimport './index.css';\n\ncreateRoot(document.getElementById('root')!).render(\n  <React.StrictMode>\n    <App />\n  </React.StrictMode>\n);\n`,
    });
    files.push({
      path: 'src/App.tsx',
      layer: 'frontend',
      content: `export default function App() {\n  return (\n    <main className="min-h-screen bg-slate-950 text-slate-100">\n      <div className="mx-auto max-w-6xl px-6 py-10">\n        <h1 className="text-3xl font-bold">${input.projectName || name}</h1>\n        <p className="mt-2 text-slate-400">Esqueleto creado por MINATO. Los módulos se construyen sobre esta base.</p>\n      </div>\n    </main>\n  );\n}\n`,
    });
    files.push({
      path: 'src/index.css',
      layer: 'frontend',
      content: wantsTailwind
        ? '@import "tailwindcss";\n'
        : 'body { margin: 0; font-family: system-ui, sans-serif; }\n',
    });
    files.push({
      path: 'src/services/api.ts',
      layer: 'frontend',
      content: `const API_BASE = '/api';\n\nexport async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {\n  const res = await fetch(\`\${API_BASE}\${path}\`, {\n    headers: { 'Content-Type': 'application/json' },\n    ...init,\n  });\n  if (!res.ok) throw new Error(\`API \${res.status}: \${await res.text()}\`);\n  return res.json() as Promise<T>;\n}\n`,
    });
    files.push({
      path: 'src/types/index.ts',
      layer: 'frontend',
      content: '// Tipos compartidos del frontend. Los módulos añaden aquí sus contratos.\nexport {};\n',
    });
  }

  if (wantsBackend) {
    files.push({
      path: 'backend/src/index.ts',
      layer: 'backend',
      // Fase 14.8: 404 JSON para /api inexistente y middleware de
      // errores JSON: un fallo (p. ej. de base de datos) responde 500
      // sin tumbar el proceso ni devolver el HTML de Express.
      content: `import express from 'express';\nimport cors from 'cors';\nimport helmet from 'helmet';\nimport { healthRouter } from './routes/health';\nimport { apiNotFound, errorHandler } from './middleware/errorHandler';\n\nconst app = express();\napp.use(helmet());\napp.use(cors());\napp.use(express.json());\napp.use('/api/health', healthRouter);\n\napp.use('/api', apiNotFound);\napp.use(errorHandler);\n\nconst port = Number(process.env.PORT || 3001);\napp.listen(port, () => {\n  console.log(\`API escuchando en http://localhost:\${port}\`);\n});\n`,
    });
    files.push({
      path: 'backend/src/middleware/errorHandler.ts',
      layer: 'backend',
      // asyncHandler: Express 4 no captura rechazos async; sin esto un
      // error de Prisma en un controlador mata el proceso (14.8).
      content: `import type { NextFunction, Request, RequestHandler, Response } from 'express';\n\nexport function asyncHandler(\n  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>\n): RequestHandler {\n  return (req, res, next) => {\n    Promise.resolve(fn(req, res, next)).catch(next);\n  };\n}\n\nexport function apiNotFound(req: Request, res: Response): void {\n  res.status(404).json({ error: \`Ruta no encontrada: \${req.method} \${req.originalUrl}\` });\n}\n\nexport function errorHandler(\n  err: Error,\n  _req: Request,\n  res: Response,\n  _next: NextFunction\n): void {\n  console.error(err);\n  res.status(500).json({ error: 'Error interno del servidor' });\n}\n`,
    });
    files.push({
      path: 'backend/src/routes/health.ts',
      layer: 'backend',
      content: `import { Router } from 'express';\n\nexport const healthRouter = Router();\n\nhealthRouter.get('/', (_req, res) => {\n  res.json({ ok: true, service: '${name}' });\n});\n`,
    });
    if (wantsPrisma) {
      files.push({
        path: 'backend/src/db/prisma.ts',
        layer: 'database',
        content: `import { PrismaClient } from '@prisma/client';\n\nexport const prisma = new PrismaClient();\n`,
      });
    }
  }

  if (wantsPrisma) {
    files.push({
      path: 'prisma/schema.prisma',
      layer: 'database',
      content: `generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "${dbProvider}"\n  url      = env("DATABASE_URL")\n}\n\n// Los modelos de cada módulo se añaden aquí antes de migrar.\n`,
    });
  }

  // Fase 14.6: red de seguridad verificable — todo import externo en
  // archivos del scaffold queda declarado en su package.json. Si un
  // archivo del esqueleto importa un paquete conocido no declarado, se
  // declara aquí en vez de dejar la preview rota por dependencia faltante.
  for (const pkgName of findUndeclaredScaffoldImports(files, {
    ...dependencies,
    ...devDependencies,
  })) {
    const known = KNOWN_SCAFFOLD_PACKAGES[pkgName];
    if (!known) continue;
    if (known.dev) devDependencies[pkgName] = known.version;
    else dependencies[pkgName] = known.version;
  }
  files.unshift({
    path: 'package.json',
    layer: 'shared',
    content:
      JSON.stringify(
        {
          name,
          version: '0.1.0',
          private: true,
          minatoScaffold: true,
          type: 'module',
          scripts,
          dependencies,
          devDependencies,
        },
        null,
        2
      ) + '\n',
  });

  const dbNote = wantsDatabase
    ? dbProvider === 'sqlite'
      ? ' Base de datos: SQLite local (prisma/dev.db vía DATABASE_URL en .env ya creado); no cambies el provider de prisma/schema.prisma a postgresql ni pidas un servidor salvo que el usuario lo pida explícitamente.'
      : ` Base de datos: ${dbProvider} pedido explícitamente; requiere servidor y DATABASE_URL en .env.`
    : '';
  return {
    files,
    stack,
    summary:
      `Esqueleto greenfield: ${files.length} archivo(s) (${stack.join(', ') || 'base'}), sin instalar nada ni tocar la red.` +
      dbNote +
      (warnings.length ? ` ${warnings.join(' ')}` : ''),
    dbProvider: wantsDatabase ? dbProvider : undefined,
    dbProviderExplicit: Boolean(explicitDbProvider),
    warnings,
  };
}


/** Versiones conocidas para la red de seguridad de dependencias del scaffold. */
const KNOWN_SCAFFOLD_PACKAGES: Record<string, { version: string; dev?: boolean }> = {
  react: { version: '^19.0.0' },
  'react-dom': { version: '^19.0.0' },
  express: { version: '^4.21.2' },
  cors: { version: '^2.8.5' },
  helmet: { version: '^7.1.0' },
  zod: { version: '^3.24.1' },
  'lucide-react': { version: '^0.475.0' },
  recharts: { version: '^2.15.0' },
  '@prisma/client': { version: '^6.0.0' },
  'class-variance-authority': { version: '^0.7.1' },
  clsx: { version: '^2.1.1' },
  'tailwind-merge': { version: '^3.0.1' },
  vite: { version: '^7.3.8', dev: true },
  '@vitejs/plugin-react': { version: '^4.3.4', dev: true },
  tailwindcss: { version: '^4.0.9', dev: true },
  '@tailwindcss/vite': { version: '^4.0.9', dev: true },
  tsx: { version: '^4.19.3', dev: true },
  prisma: { version: '^6.0.0', dev: true },
  typescript: { version: '^5.7.3', dev: true },
};

function packageRootOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * Fase 14.6: paquetes externos importados por archivos del scaffold que
 * no están declarados. Ignora relativos, builtins de Node y el propio
 * package.json. Incluye `@import "tailwindcss"` de CSS.
 */
export function findUndeclaredScaffoldImports(
  files: ScaffoldFile[],
  declared: Record<string, string>
): string[] {
  const builtins = new Set([
    'fs', 'path', 'url', 'os', 'crypto', 'http', 'https', 'stream',
    'events', 'util', 'buffer', 'process', 'child_process', 'net',
  ]);
  const missing = new Set<string>();
  for (const file of files) {
    if (file.path === 'package.json') continue;
    const specifiers: string[] = [];
    for (const m of file.content.matchAll(
      /(?:from\s+|import\s+|require\(\s*|@import\s+)['"]([^'"]+)['"]/g
    )) {
      specifiers.push(m[1]);
    }
    for (const spec of specifiers) {
      if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue;
      const root = packageRootOf(spec);
      if (builtins.has(root)) continue;
      if (!(root in declared)) missing.add(root);
    }
  }
  return [...missing].sort();
}

/**
 * Escribe el esqueleto solo donde no existe nada: nunca sobrescribe.
 * Devuelve las rutas creadas.
 */
export function writeGreenfieldScaffold(projectPath: string, plan: ScaffoldPlan): string[] {
  const created: string[] = [];
  for (const file of plan.files) {
    const abs = path.join(projectPath, file.path);
    if (fs.existsSync(abs)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, file.content, 'utf-8');
    created.push(file.path);
  }
  return created;
}
