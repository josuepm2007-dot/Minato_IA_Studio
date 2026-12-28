import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutonomousPermissionManager } from '../server/autonomous/permissionManager.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import {
  buildGreenfieldScaffold,
  findUndeclaredScaffoldImports,
} from '../server/orchestrator/greenfieldScaffold.ts';
import { decidePatchFormatRetry } from '../server/orchestrator/minimalScopeGuards.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AgentProfile, AgentToolExecutionLog } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';
import { isSensitiveFilename } from '../server/workspace/foundation.ts';

const tmpDirs: string[] = [];
function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.restoreAllMocks();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const agent: AgentProfile = {
  id: 'agent-frontend-dev',
  name: 'Frontend Developer',
  role: 'developer',
  specialty: 'Frontend',
  providerName: 'Cohere',
  modelId: 'command-a-03-2025',
  systemInstructions: '',
  allowedTools: ['workspace_read', 'diff_propose'],
  canWriteFiles: true,
  color: '#38bdf8',
  enabled: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

type ApplyResult = {
  touched: string[];
  logs: AgentToolExecutionLog[];
  patchApplyFailures: Array<{ path: string; reason: string }>;
};
type ApplyFn = (
  a: AgentProfile,
  outputText: string,
  projectPath: string,
  allowWorkspaceWrite: boolean,
  override: undefined,
  ownerUid: string,
  patchManager: undefined,
  taskId: string,
  incrementalOpts: {
    incrementalMode: boolean;
    authorizedPaths?: string[];
    instruction: string;
    runId?: string;
    sessionId?: string;
    taskId?: string;
    projectId?: string;
  }
) => ApplyResult;

function makeApply() {
  const dataDir = tmp('minato-fase146-data-');
  const providers = new ProviderRegistry(new UsageTracker(dataDir));
  const orchestrator = new GlobalOrchestrator(
    providers,
    new StudioStore(dataDir),
    new WorkspaceManager(),
    new UploadAnalyzerStore()
  );
  orchestrator.setAutonomousControls({
    permissionManager: new AutonomousPermissionManager({
      dataDir: tmp('minato-fase146-perm-'),
    }),
  });
  return (
    orchestrator as unknown as { applyWorkspaceActionsForAgent: ApplyFn }
  ).applyWorkspaceActionsForAgent.bind(orchestrator);
}

function actionsText(files: unknown[]): string {
  return ['```minato-actions', JSON.stringify({ files }), '```'].join('\n');
}

function projectWithApp(): string {
  const dir = tmp('minato-fase146-proj-');
  fs.mkdirSync(path.join(dir, 'src', 'services'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'inventario',
      dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
    })
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'App.tsx'),
    [
      "import { useState } from 'react';",
      '',
      'export default function App() {',
      '  const [products] = useState<unknown[]>([]);',
      '  return <main>{products.length} productos</main>;',
      '}',
      '',
    ].join('\n')
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'services', 'api.ts'),
    'export async function fetchProducts() { return []; }\n'
  );
  return dir;
}

const INVENTORY_PROMPT =
  'Desarrolla un sistema completo de gestión de inventario para una tienda de tecnología ' +
  'llamado MINATO INVENTORY. React + Vite + TypeScript + Tailwind CSS + Lucide React + ' +
  'Recharts. Node.js + Express + PostgreSQL + Prisma ORM + Zod. Módulos: dashboard, ' +
  'productos, inventario, compras, ventas, clientes, proveedores, reportes y usuarios.';

describe('Fase 14.6 · scaffold que se sostiene solo', () => {
  it('scaffold fullstack con Prisma declara express/cors/helmet/zod/tsx/@prisma/client/prisma', () => {
    const plan = buildGreenfieldScaffold({
      instruction: INVENTORY_PROMPT,
      projectName: 'MINATO INVENTORY',
    });
    const pkg = JSON.parse(plan.files.find((f) => f.path === 'package.json')!.content);
    for (const dep of ['express', 'cors', 'helmet', 'zod', '@prisma/client']) {
      expect(pkg.dependencies[dep], dep).toBeTruthy();
    }
    for (const dep of ['tsx', 'prisma', '@types/express', '@types/cors', '@types/node']) {
      expect(pkg.devDependencies[dep], dep).toBeTruthy();
    }
    expect(plan.files.map((f) => f.path)).toContain('prisma/schema.prisma');
    expect(plan.files.map((f) => f.path)).toContain('backend/src/db/prisma.ts');
  });

  it('backend con base de datos sin nombrar Prisma también declara Prisma', () => {
    const plan = buildGreenfieldScaffold({
      instruction:
        'Crea una app React con backend Express y base de datos PostgreSQL para inventario',
      projectName: 'Inventario',
    });
    const pkg = JSON.parse(plan.files.find((f) => f.path === 'package.json')!.content);
    expect(pkg.dependencies.express).toBeTruthy();
    expect(pkg.dependencies.helmet).toBeTruthy();
    expect(pkg.dependencies.zod).toBeTruthy();
    expect(pkg.devDependencies.tsx).toBeTruthy();
    expect(pkg.dependencies['@prisma/client']).toBeTruthy();
    expect(pkg.devDependencies.prisma).toBeTruthy();
  });

  it('todo import externo del scaffold está declarado en su package.json', () => {
    for (const instruction of [
      INVENTORY_PROMPT,
      'Landing page React con Tailwind y Lucide',
      'API Express con PostgreSQL',
      'App React simple',
    ]) {
      const plan = buildGreenfieldScaffold({ instruction, projectName: 'X' });
      const pkg = JSON.parse(plan.files.find((f) => f.path === 'package.json')!.content);
      const declared = { ...pkg.dependencies, ...pkg.devDependencies };
      expect(findUndeclaredScaffoldImports(plan.files, declared), instruction).toEqual([]);
    }
  });

  it('scaffold solo-frontend no declara dependencias de backend que no usa', () => {
    const plan = buildGreenfieldScaffold({
      instruction: 'Landing page React con Tailwind CSS para una cafetería',
      projectName: 'Cafe',
    });
    const pkg = JSON.parse(plan.files.find((f) => f.path === 'package.json')!.content);
    for (const dep of ['express', 'cors', 'helmet', 'zod', '@prisma/client']) {
      expect(pkg.dependencies[dep], dep).toBeUndefined();
    }
    expect(pkg.devDependencies.tsx).toBeUndefined();
    expect(pkg.devDependencies.prisma).toBeUndefined();
    expect(plan.files.map((f) => f.path)).not.toContain('backend/src/index.ts');
  });

  it('.env.example del scaffold solo trae placeholders, sin secretos reales', () => {
    const plan = buildGreenfieldScaffold({
      instruction: INVENTORY_PROMPT,
      projectName: 'MINATO INVENTORY',
    });
    const env = plan.files.find((f) => f.path === '.env.example')!.content;
    expect(env).toContain('usuario:contrasena@localhost');
    expect(env).not.toMatch(/sk-|ghp_|AKIA|-----BEGIN/);
  });
});

describe('Fase 14.6 · reintento por diff mal formado', () => {
  it('diff mal formado no escribe y viaja como patchApplyFailure con motivo', () => {
    const dir = projectWithApp();
    const apply = makeApply();
    const badDiff = [
      '--- a/src/App.tsx',
      '+++ b/src/App.tsx',
      '@@ -1,5 +1,5 @@',
      " import { useState } from 'react';",
      '-const [products] = useState<unknown[]>([]);',
      '+const [products] = useState<unknown[]>([]); // seguro',
      ' return <main>{products.length} productos</main>;',
    ].join('\n');
    const result = apply(
      agent,
      actionsText([{ path: 'src/App.tsx', action: 'modify', diff: badDiff }]),
      dir,
      true,
      undefined,
      'local',
      undefined,
      'task-1',
      { incrementalMode: true, instruction: 'Arregla products undefined', runId: 'r1' }
    );
    expect(result.touched).toEqual([]);
    expect(result.patchApplyFailures).toHaveLength(1);
    expect(result.patchApplyFailures[0].path).toBe('src/App.tsx');
    expect(result.patchApplyFailures[0].reason).toBeTruthy();
    expect(result.logs.some((l) => l.tool === 'patch_apply_error')).toBe(true);
  });

  it('search ambiguo tampoco escribe y viaja como patchApplyFailure', () => {
    const dir = projectWithApp();
    fs.writeFileSync(
      path.join(dir, 'src', 'App.tsx'),
      'export const a = 1;\nexport const b = 1;\n'
    );
    const apply = makeApply();
    const result = apply(
      agent,
      actionsText([
        {
          path: 'src/App.tsx',
          action: 'modify',
          edits: [{ search: '= 1;', replace: '= 2;' }],
        },
      ]),
      dir,
      true,
      undefined,
      'local',
      undefined,
      'task-1',
      { incrementalMode: true, instruction: 'Arregla el valor', runId: 'r1' }
    );
    expect(result.touched).toEqual([]);
    expect(result.patchApplyFailures).toHaveLength(1);
    expect(result.patchApplyFailures[0].reason).toContain('ambiguo');
  });

  it('el segundo intento con edits válidos sí escribe (camino del reintento)', () => {
    const dir = projectWithApp();
    const apply = makeApply();
    const result = apply(
      agent,
      actionsText([
        {
          path: 'src/App.tsx',
          action: 'modify',
          edits: [
            {
              search: 'const [products] = useState<unknown[]>([]);',
              replace: 'const [products] = useState<unknown[]>([]); // inicializado',
            },
          ],
        },
      ]),
      dir,
      true,
      undefined,
      'local',
      undefined,
      'task-1',
      { incrementalMode: true, instruction: 'Arregla products undefined', runId: 'r1' }
    );
    expect(result.patchApplyFailures).toEqual([]);
    expect(result.touched).toContain('src/App.tsx');
    expect(fs.readFileSync(path.join(dir, 'src', 'App.tsx'), 'utf-8')).toContain(
      'inicializado'
    );
  });

  it('la decisión reintenta una vez con otro modelo y nunca una tercera', () => {
    const failures = [{ path: 'src/App.tsx', reason: 'Removed line count did not match' }];
    const first = decidePatchFormatRetry({
      failures,
      alreadyRetried: false,
      currentProvider: 'Cohere',
      currentModel: 'command-a-03-2025',
      fallbackCandidates: [{ providerName: 'Gemini', modelId: 'gemini-3.5-flash-lite' }],
    });
    expect(first.shouldRetry).toBe(true);
    expect(first.candidate?.providerName).toBe('Gemini');

    const second = decidePatchFormatRetry({
      failures,
      alreadyRetried: true,
      currentProvider: 'Gemini',
      currentModel: 'gemini-3.5-flash-lite',
      fallbackCandidates: [{ providerName: 'Cohere', modelId: 'command-a-03-2025' }],
    });
    expect(second.shouldRetry).toBe(false);

    const cancelled = decidePatchFormatRetry({
      failures,
      alreadyRetried: false,
      currentProvider: 'Cohere',
      currentModel: 'command-a-03-2025',
      cancelled: true,
    });
    expect(cancelled.shouldRetry).toBe(false);

    const none = decidePatchFormatRetry({ failures: [], alreadyRetried: false });
    expect(none.shouldRetry).toBe(false);
  });
});

describe('Fase 14.6 · símbolos también en diffs', () => {
  it('diff/edits que introduce apiFetch inexistente bloquea sin escribir', () => {
    const dir = projectWithApp();
    const apply = makeApply();
    const result = apply(
      agent,
      actionsText([
        {
          path: 'src/App.tsx',
          action: 'modify',
          edits: [
            {
              search: "import { useState } from 'react';",
              replace:
                "import { useState } from 'react';\nimport { apiFetch } from './services/api';",
            },
          ],
        },
      ]),
      dir,
      true,
      undefined,
      'local',
      undefined,
      'task-1',
      { incrementalMode: true, instruction: 'Conecta productos con la API', runId: 'r1' }
    );
    expect(result.touched).toEqual([]);
    const blocked = result.logs.find((l) => l.tool === 'unknown_symbol_guard');
    expect(blocked).toBeTruthy();
    expect(blocked!.summary).toContain('apiFetch');
    expect(fs.readFileSync(path.join(dir, 'src', 'App.tsx'), 'utf-8')).not.toContain(
      'apiFetch'
    );
  });

  it('edits fuera de modo incremental también pasan por la guarda de símbolos', () => {
    const dir = projectWithApp();
    const apply = makeApply();
    const result = apply(
      agent,
      actionsText([
        {
          path: 'src/App.tsx',
          action: 'modify',
          edits: [
            {
              search: "import { useState } from 'react';",
              replace:
                "import { useState } from 'react';\nimport { apiFetch } from './services/api';",
            },
          ],
        },
      ]),
      dir,
      true,
      undefined,
      'local',
      undefined,
      'task-1',
      { incrementalMode: false, instruction: 'Amplía el dashboard', runId: 'r1' }
    );
    expect(result.touched).toEqual([]);
    expect(result.logs.some((l) => l.tool === 'unknown_symbol_guard')).toBe(true);
  });
});

describe('Fase 14.6 · .env.example no es sensible', () => {
  it('.env.example pasa y .env real sigue bloqueado', () => {
    expect(isSensitiveFilename('.env.example')).toBe(false);
    expect(isSensitiveFilename('.env.sample')).toBe(false);
    expect(isSensitiveFilename('.env.template')).toBe(false);
    expect(isSensitiveFilename('.env')).toBe(true);
    expect(isSensitiveFilename('.env.local')).toBe(true);
    expect(isSensitiveFilename('.env.production')).toBe(true);
    expect(isSensitiveFilename('secrets.json')).toBe(true);
  });
});
