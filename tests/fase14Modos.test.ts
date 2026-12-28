import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decideMetadataOnlyRetry,
  estimateInstructionScope,
  isGreenfieldWorkspace,
  resolveRunMode,
  shouldOverrideClassification,
} from '../shared/runModes.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import {
  analyzeAutonomousRequest,
  selectAutonomousTeam,
} from '../server/orchestrator/autonomousDirector.ts';
import {
  buildGreenfieldScaffold,
  writeGreenfieldScaffold,
} from '../server/orchestrator/greenfieldScaffold.ts';
import { evaluateCompletionEvidence } from '../server/orchestrator/sharedRunPlan.ts';
import { flushBackupWithTimeout } from '../server/persistence/backupTimeout.ts';
import { globalChatRunSchema } from '../server/validation.ts';

// Prompt real de Josué (2026-12-28) que MINATO clasificó «simple» y
// «reparación front+back» con 2 agentes en un proyecto vacío.
const INVENTORY_PROMPT = `Desarrolla un sistema completo para administrar una tienda de tecnología.

STACK TECNOLÓGICO:
- React + Vite.
- TypeScript.
- Tailwind CSS.
- shadcn/ui.
- Lucide React.
- Recharts.
- Node.js + Express.
- PostgreSQL.
- Prisma ORM.
- Zod.

MÓDULOS:

1. Dashboard:
Ventas, ingresos, ganancias, productos disponibles y alertas.

2. Productos:
Registro, edición, eliminación, categorías, marcas, precios y existencias.

3. Inventario:
Entradas, salidas, ajustes, stock mínimo e historial.

4. Compras:
Registro de compras, proveedores y actualización automática del inventario.

5. Ventas:
Registro de ventas, cálculo de totales y actualización de existencias.

6. Clientes:
Registro, edición e historial de compras.

7. Proveedores:
Información comercial y registro de operaciones.

8. Reportes:
Informes de ventas, compras, inventario y ganancias. Exportación PDF y Excel.

9. Usuarios:
Autenticación, roles y permisos.

IMPLEMENTACIÓN:
Crea frontend, backend, API REST, modelos de datos, migraciones y validaciones.
No entregues únicamente una demostración visual. Quiero un sistema funcional.`;

const EMPTY_PROJECT_FILES = ['README.md', 'project.json'];
const EXISTING_PROJECT_FILES = [
  'package.json',
  'src/App.tsx',
  'src/components/TasksView.tsx',
  'backend/src/index.ts',
  'backend/src/routes/tasks.ts',
];

function select(instruction: string, extra: Record<string, unknown> = {}) {
  return selectAutonomousTeam({
    allAgents: createInitialEngineeringAgents(),
    instruction,
    allowWorkspaceWrite: true,
    coordinationMode: 'auto',
    selectionScope: 'catalog',
    ...extra,
  } as Parameters<typeof selectAutonomousTeam>[0]);
}

describe('Fase 14.5 · greenfield nunca es reparación', () => {
  it('workspace solo project.json/README clasifica greenfield', () => {
    expect(isGreenfieldWorkspace(EMPTY_PROJECT_FILES)).toBe(true);
    expect(isGreenfieldWorkspace([])).toBe(true);
    expect(isGreenfieldWorkspace(EXISTING_PROJECT_FILES)).toBe(false);
    expect(isGreenfieldWorkspace(['package.json'])).toBe(false);
    expect(isGreenfieldWorkspace(undefined)).toBe(false);
  });

  it('en Auto, proyecto vacío → crear aunque el prompt mencione errores', () => {
    const r = resolveRunMode({
      requested: 'auto',
      instruction: 'Corrige los errores y crea el sistema completo con dashboard y ventas',
      workspaceFiles: EMPTY_PROJECT_FILES,
    });
    expect(r.effective).toBe('create');
    expect(r.greenfield).toBe(true);
    expect(r.detectionLabel).toContain('proyecto vacío');
    expect(r.detectionLabel).toContain('crear desde cero');
  });

  it('el prompt INVENTORY PRO no queda simple y recluta equipo de construcción', () => {
    const scope = estimateInstructionScope(INVENTORY_PROMPT);
    expect(scope.moduleCount).toBeGreaterThanOrEqual(9);
    expect(scope.complexity).toBe('complex');
    expect(scope.hasFrontend && scope.hasBackend && scope.hasDatabase).toBe(true);

    const analysis = analyzeAutonomousRequest(INVENTORY_PROMPT, {
      workspaceFiles: EMPTY_PROJECT_FILES,
      allowWorkspaceWrite: true,
      // Como en la corrida real: proyecto seleccionado «actualizar»
      // infería modo incremental de reparación.
      incrementalMode: true,
      incrementalScope: 'single_file',
      hasExistingProject: true,
    });
    expect(analysis.greenfield).toBe(true);
    expect(analysis.runMode).toBe('create');
    expect(analysis.requestKind).not.toBe('bugfix_build');
    expect(analysis.complexityLevel).toBe('complex');
    expect(analysis.rationale).not.toContain('Reparación front+back');

    const selection = select(INVENTORY_PROMPT, {
      workspaceFiles: EMPTY_PROJECT_FILES,
      incrementalMode: true,
      incrementalScope: 'single_file',
      hasExistingProject: true,
    });
    // Equipo de construcción (enterprise 6–8 o fullstack 3–5), nunca los
    // 2 de reparación de la corrida real.
    expect(selection.selectedAgents.length).toBeGreaterThanOrEqual(4);
    const roles = selection.selectedAgents.map((a) => a.specializedRole);
    expect(roles).toContain('frontend_developer');
    expect(roles.some((r) => r === 'backend_developer' || r === 'api_developer')).toBe(true);
    expect(roles).toContain('database_engineer');
  });
});

describe('Fase 14.5 · el modo elegido manda', () => {
  it('modo crear manda aunque el prompt diga «corrige»', () => {
    const analysis = analyzeAutonomousRequest(
      'Corrige y crea desde cero la tienda completa con dashboard, productos, ventas, clientes y reportes en React y Express con PostgreSQL',
      {
        workspaceFiles: EXISTING_PROJECT_FILES,
        allowWorkspaceWrite: true,
        incrementalMode: true,
        incrementalScope: 'single_file',
        runMode: 'create',
      }
    );
    expect(analysis.runMode).toBe('create');
    expect(analysis.requestKind).not.toBe('bugfix_build');
    expect(analysis.complexityLevel).not.toBe('simple');
  });

  it('modo arreglar en proyecto existente recluta pocos agentes', () => {
    const selection = select(
      'Arregla el error "__dirname is not defined" en backend/src/services/taskService.ts sin tocar el frontend',
      {
        workspaceFiles: EXISTING_PROJECT_FILES,
        incrementalMode: true,
        incrementalScope: 'single_file',
        affectedFiles: ['backend/src/services/taskService.ts'],
        hasExistingProject: true,
        runMode: 'fix',
      }
    );
    expect(selection.analysis.runMode).toBe('fix');
    expect(selection.analysis.requestKind).toBe('bugfix_build');
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(3);
    expect(selection.selectedAgents[0].specializedRole).not.toBe('frontend_developer');
  });

  it('modo continuar no clasifica como reparación ni re-scaffold', () => {
    const analysis = analyzeAutonomousRequest(
      'Añade el módulo de reportes con gráficos al dashboard existente y su endpoint en Express',
      {
        workspaceFiles: EXISTING_PROJECT_FILES,
        allowWorkspaceWrite: true,
        incrementalMode: true,
        runMode: 'continue',
      }
    );
    expect(analysis.runMode).toBe('continue');
    expect(analysis.greenfield).toBe(false);
    expect(analysis.requestKind).not.toBe('bugfix_build');
  });

  it('runMode viaja validado en el esquema de la corrida', () => {
    const parsed = globalChatRunSchema.parse({
      instruction: 'Arregla el botón',
      agentIds: [],
      runMode: 'fix',
    });
    expect(parsed.runMode).toBe('fix');
    expect(() =>
      globalChatRunSchema.parse({ instruction: 'x', agentIds: [], runMode: 'inventado' })
    ).toThrow();
  });
});

describe('Fase 14.5 · scaffold primero', () => {
  it('el esqueleto INVENTORY incluye package.json y entradas front/back con Prisma', () => {
    const plan = buildGreenfieldScaffold({
      instruction: INVENTORY_PROMPT,
      projectName: 'MINATO INVENTORY PRO',
    });
    const paths = plan.files.map((f) => f.path);
    expect(paths).toContain('package.json');
    expect(paths).toContain('index.html');
    expect(paths).toContain('src/main.tsx');
    expect(paths).toContain('src/App.tsx');
    expect(paths).toContain('backend/src/index.ts');
    expect(paths).toContain('prisma/schema.prisma');
    expect(paths).toContain('.env.example');

    const pkg = JSON.parse(plan.files.find((f) => f.path === 'package.json')!.content);
    expect(pkg.dependencies.react).toBeTruthy();
    expect(pkg.dependencies.express).toBeTruthy();
    expect(pkg.dependencies['@prisma/client']).toBeTruthy();
    expect(pkg.dependencies['lucide-react']).toBeTruthy();
    expect(pkg.dependencies.recharts).toBeTruthy();
    expect(pkg.dependencies.zod).toBeTruthy();
    expect(pkg.scripts.server).toContain('backend/src/index.ts');

    const schema = plan.files.find((f) => f.path === 'prisma/schema.prisma')!.content;
    expect(schema).toContain('provider = "postgresql"');
  });

  it('escribir el scaffold nunca sobrescribe archivos existentes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-scaffold-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"previo"}');
      const plan = buildGreenfieldScaffold({ instruction: INVENTORY_PROMPT, projectName: 'X' });
      const created = writeGreenfieldScaffold(dir, plan);
      expect(created).not.toContain('package.json');
      expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')).toContain('previo');
      expect(created).toContain('src/App.tsx');
      // Segunda pasada: nada nuevo que crear.
      expect(writeGreenfieldScaffold(dir, plan)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Fase 14.5 · solo metadatos no es avance', () => {
  it('agente que solo edita project.json en greenfield no cuenta como completado', () => {
    const verdict = evaluateCompletionEvidence({
      canWrite: true,
      writeExpected: true,
      touchedFiles: ['project.json'],
      blockedWrites: [],
      analysisOnlyDeclared: false,
      output: 'Actualicé los metadatos del proyecto.',
      greenfieldCreate: true,
    });
    expect(verdict.evidenced).toBe(false);
    expect(verdict.status).toBe('blocked');
    expect(verdict.reason).toContain('metadatos');
  });

  it('la redirección por solo-metadatos ocurre una sola vez', () => {
    const first = decideMetadataOnlyRetry({
      metadataOnlyPaths: ['project.json'],
      touchedFiles: [],
      alreadyRetried: false,
      cancelled: false,
    });
    expect(first.shouldRetry).toBe(true);
    const second = decideMetadataOnlyRetry({
      metadataOnlyPaths: ['project.json'],
      touchedFiles: [],
      alreadyRetried: true,
      cancelled: false,
    });
    expect(second.shouldRetry).toBe(false);
    const withCode = decideMetadataOnlyRetry({
      metadataOnlyPaths: ['project.json'],
      touchedFiles: ['src/App.tsx'],
      alreadyRetried: false,
      cancelled: false,
    });
    expect(withCode.shouldRetry).toBe(false);
  });
});

describe('Fase 14.5 · crear proyecto sin congelarse', () => {
  it('respaldo que vence termina con error visible y cola, sin colgar', async () => {
    const outcome = await flushBackupWithTimeout(
      () => new Promise(() => {}), // nunca responde, como el modal real
      30
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.timedOut).toBe(true);
    expect(outcome.queuedInOutbox).toBe(true);
    expect(outcome.error).toContain('proyecto local quedó creado');
  });

  it('respaldo que falla y respaldo que pasa se reportan tal cual', async () => {
    const failed = await flushBackupWithTimeout(async () => {
      throw new Error('GitHub 503');
    }, 1000);
    expect(failed.ok).toBe(false);
    expect(failed.timedOut).toBe(false);
    expect(failed.error).toContain('GitHub 503');

    const ok = await flushBackupWithTimeout(
      async () => ({ processed: 1, succeeded: 1, failed: 0 }),
      1000
    );
    expect(ok.ok).toBe(true);
    expect(ok.result?.succeeded).toBe(1);
  });
});

describe('Fase 14.5 · Auto no rompe el flujo histórico', () => {
  it('pregunta en proyecto vacío no se convierte en construcción', () => {
    const r = resolveRunMode({
      requested: 'auto',
      instruction: '¿Qué diferencia existe entre HTTP 401 y HTTP 403?',
      workspaceFiles: ['project.json', 'README.md'],
    });
    expect(r.construction).toBe(false);
    expect(shouldOverrideClassification(r)).toBe(false);
  });

  it('creación simple en Auto conserva clasificación histórica; la compleja manda', () => {
    const simple = resolveRunMode({
      requested: 'auto',
      instruction: 'Crea src/App.tsx para Alpha',
      workspaceFiles: [],
    });
    expect(simple.effective).toBe('create');
    expect(shouldOverrideClassification(simple)).toBe(false);
    const explicit = resolveRunMode({
      requested: 'create',
      instruction: 'Crea src/App.tsx para Alpha',
      workspaceFiles: [],
    });
    expect(shouldOverrideClassification(explicit)).toBe(true);
  });
});
