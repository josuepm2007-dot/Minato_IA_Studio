import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectProjectArchitecture } from '../server/capabilities/previewArchitectureDetector.ts';
import {
  buildPreviewBuildEvidence,
  extractBarePackageRoot,
  readPreviewViteEnv,
} from '../server/capabilities/livePreviewValidator.ts';
import {
  buildPreviewBridgeScript,
  detectCorruptPackageJson,
  rewritePreviewApiUrl,
} from '../server/routes/liveStudio.ts';
import { validateViteConfigAndScripts } from '../server/engineering/incrementalBuilder.ts';
import { AgentTools } from '../server/agent.ts';
import {
  dirtyTabCloseMessage,
  isTabDirty,
} from '../src/components/live-studio/liveStudioGuards.ts';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase13-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const pkg = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name: 'demo', version: '1.0.0', ...extra });

describe('Fase 13 · Live Studio — detector backend frontend/+backend/', () => {
  it('reconoce backend/src/index.ts (tipo TaskFlow) y clasifica fullstack', () => {
    const dir = makeProject({
      'package.json': pkg(),
      'frontend/index.html': '<html><body><div id="root"></div></body></html>',
      'frontend/package.json': pkg({ dependencies: { react: '^18.0.0' } }),
      'backend/package.json': pkg({ dependencies: { express: '^4.0.0' } }),
      'backend/src/index.ts':
        "import express from 'express'; const app = express(); app.listen(3000);",
    });
    const arch = detectProjectArchitecture(dir);
    expect(arch.hasBackendEntry).toBe(true);
    expect(arch.backendCandidate?.entryFile).toBe('backend/src/index.ts');
    expect(arch.hasFrontendEntry).toBe(true);
    expect(arch.kind).toBe('fullstack');
  });

  it.each([
    'backend/src/server.ts',
    'backend/server.ts',
    'backend/index.ts',
    'backend/src/index.js',
    'server/index.ts',
    'server.ts',
  ])('reconoce la entrada %s', (entry) => {
    const dir = makeProject({
      'package.json': pkg({ dependencies: { express: '^4.0.0' } }),
      'index.html': '<html></html>',
      [entry]: "import express from 'express'; express().listen(3000);",
    });
    const arch = detectProjectArchitecture(dir);
    expect(arch.hasBackendEntry).toBe(true);
    expect(arch.backendCandidate?.entryFile).toBe(entry);
  });

  it('un index.ts de frontend sin servidor no se ofrece como API', () => {
    const dir = makeProject({
      'package.json': pkg({ dependencies: { react: '^18.0.0' } }),
      'index.html': '<html></html>',
      'src/index.ts': "console.log('hola');",
    });
    const arch = detectProjectArchitecture(dir);
    expect(arch.hasBackendEntry).toBe(false);
  });
});

describe('Fase 13 · preview que conecta (fetch/XHR localhost)', () => {
  const prefix = '/live-preview/p/TOK/';
  it('reescribe /api relativo y localhost absoluto, conserva query', () => {
    expect(rewritePreviewApiUrl('/api/tasks', prefix)).toBe(`${prefix}__api/tasks`);
    expect(rewritePreviewApiUrl('http://localhost:3000/api/tasks?x=1', prefix)).toBe(
      `${prefix}__api/tasks?x=1`
    );
    expect(rewritePreviewApiUrl('http://127.0.0.1:5174/api', prefix)).toBe(`${prefix}__api`);
    expect(rewritePreviewApiUrl('https://localhost:8443/api/auth/login', prefix)).toBe(
      `${prefix}__api/auth/login`
    );
  });

  it('no reescribe URLs externas ni loopback sin /api', () => {
    expect(rewritePreviewApiUrl('https://api.example.com/api/tasks', prefix)).toBe(
      'https://api.example.com/api/tasks'
    );
    expect(rewritePreviewApiUrl('http://localhost:3000/otra', prefix)).toBe(
      'http://localhost:3000/otra'
    );
    expect(rewritePreviewApiUrl('/assets/logo.png', prefix)).toBe('/assets/logo.png');
  });

  it('el bridge inyectado cubre fetch y XMLHttpRequest', () => {
    const script = buildPreviewBridgeScript('nonce', prefix);
    expect(script).toContain('XMLHttpRequest');
    expect(script).toContain('minatoRewriteApiUrl');
    expect(script).toContain('localhost');
    // regex del bridge debe llegar escapada al navegador (template literal)
    expect(script).toContain(String.raw`/^\/api(?:\/|$|\?)/`);
  });
});

describe('Fase 13 · VITE_* del proyecto sin filtrar secretos', () => {
  it('lee solo VITE_* de .env y frontend/.env con precedencia', () => {
    const dir = makeProject({
      '.env': 'VITE_API_BASE=http://localhost:3000\nSECRET_KEY=no-sale\nDATABASE_URL=postgres://x\n',
      'frontend/.env': 'VITE_API_BASE="http://localhost:4000"\nVITE_NOMBRE=TaskFlow\n',
    });
    const env = readPreviewViteEnv(dir);
    expect(env.VITE_API_BASE).toBe('http://localhost:4000');
    expect(env.VITE_NOMBRE).toBe('TaskFlow');
    expect(Object.keys(env).every((k) => k.startsWith('VITE_'))).toBe(true);
    expect(JSON.stringify(env)).not.toContain('no-sale');
  });
});

describe('Fase 13 · Build OK honesto', () => {
  it('index.html solo no es build verificado y lo dice', () => {
    const ev = buildPreviewBuildEvidence({
      esbuildBundleOk: null,
      hasIndexHtml: true,
      previewEntry: 'index.html',
    });
    expect(ev.level).toBe('html-entry-only');
    expect(ev.summary).toContain('Solo se comprobó que existe index.html');
    expect(ev.notTested.join(' ')).toMatch(/API/);
    expect(ev.notTested.join(' ')).toMatch(/base de datos/);
    expect(ev.notTested.join(' ')).toMatch(/login/);
  });

  it('bundle compilado tampoco prueba API/BD/login', () => {
    const ev = buildPreviewBuildEvidence({
      esbuildBundleOk: true,
      hasIndexHtml: true,
      scriptEntryRel: 'src/main.tsx',
    });
    expect(ev.level).toBe('preview-bundle-compiled');
    expect(ev.summary).toContain('No se probó API, base de datos ni login');
  });

  it('acción Build sin script: evidencia html-entry-only, sin fingir compilación', async () => {
    const dir = makeProject({
      'package.json': pkg(),
      'index.html': '<html><body>hola</body></html>',
    });
    const tools = new AgentTools(dir, 'user-fase13');
    const res = await tools.runControlledAction('build', true);
    expect(res.ok).toBe(true);
    expect(res.buildEvidence?.level).toBe('html-entry-only');
    expect(res.stdout).toContain('no es un build verificado');
  });
});

describe('Fase 13 · builtins de Node sin falso positivo', () => {
  it('vite.config con path/fs/url (con y sin node:) no reclama paquetes', () => {
    const dir = makeProject({
      'package.json': pkg({ devDependencies: { vite: '^5.0.0' } }),
      'vite.config.ts': [
        "import path from 'path';",
        "import fs from 'node:fs';",
        "import { fileURLToPath } from 'url';",
        "import { readFile } from 'fs/promises';",
        "import { defineConfig } from 'vite';",
        'export default defineConfig({});',
        'void path; void fs; void fileURLToPath; void readFile;',
      ].join('\n'),
      'index.html': '<html></html>',
    });
    const check = validateViteConfigAndScripts(dir);
    const reasons = check.viteConfigIssues.map((i) => i.reason).join(' | ');
    expect(reasons).not.toMatch(/"path"|"fs"|"url"|fs\/promises/);
  });

  it('un paquete realmente faltante sí se reclama; builtin no es bare package', () => {
    const dir = makeProject({
      'package.json': pkg(),
      'vite.config.ts':
        "import algo from 'paquete-que-no-existe-xyz';\nexport default algo;\n",
      'index.html': '<html></html>',
    });
    const check = validateViteConfigAndScripts(dir);
    expect(
      check.viteConfigIssues.some((i) => i.reason.includes('paquete-que-no-existe-xyz'))
    ).toBe(true);
    expect(extractBarePackageRoot('path')).toBe('');
    expect(extractBarePackageRoot('node:path')).toBe('');
    expect(extractBarePackageRoot('react')).toBe('react');
  });
});

describe('Fase 13 · package.json corrupto sin autocura silenciosa', () => {
  it('detectar no escribe en disco y exige confirmación', () => {
    const corrupt = '{"name": "demo", "dependencies": {';
    const dir = makeProject({ 'package.json': corrupt, 'index.html': '<html></html>' });
    const info = detectCorruptPackageJson(dir);
    expect(info.needed).toBe(true);
    expect(info.requiresConfirmation).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')).toBe(corrupt);
  });

  it('las rutas validate/preview-token ya no llaman a la autocura', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server/routes/liveStudio.ts'),
      'utf8'
    );
    const previewBlock = source.slice(
      source.indexOf("router.post('/preview-token'"),
      source.indexOf("router.post('/backend/start'")
    );
    const validateBlock = source.slice(
      source.indexOf("router.post('/validate'"),
      source.indexOf("router.post('/package-json/repair'")
    );
    expect(previewBlock).not.toContain('healCorruptPackageJsonOnDisk');
    expect(validateBlock).not.toContain('healCorruptPackageJsonOnDisk');
    expect(source).toContain("router.post('/package-json/repair'");
    expect(source).toContain('live_studio_package_repair');
  });
});

describe('Fase 13 · pestaña sin guardar avisa antes de cerrar', () => {
  it('dirty pide confirmación; limpia cierra sin aviso', () => {
    const dirty = { path: 'src/App.tsx', content: 'nuevo', savedContent: 'viejo' };
    const clean = { path: 'src/App.tsx', content: 'igual', savedContent: 'igual' };
    expect(isTabDirty(dirty)).toBe(true);
    expect(dirtyTabCloseMessage(dirty)).toContain('sin guardar');
    expect(dirtyTabCloseMessage(clean)).toBeNull();
  });
});
