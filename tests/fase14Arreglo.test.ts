import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { selectAutonomousTeam } from '../server/orchestrator/autonomousDirector.ts';
import { ProgressiveCheckpointManager } from '../server/orchestrator/progressiveRepairEngine.ts';
import {
  buildOwnedFilesContext,
  captureRunFileInventory,
  verifyAndRestoreMissingFiles,
} from '../server/orchestrator/runFileGuard.ts';
import { buildSharedRunPlan, canCertifyDelivery } from '../server/orchestrator/sharedRunPlan.ts';

function tmpProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fase141-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
  return dir;
}

describe('Fase 14.1 · create sobre existente y guardián de corrida', () => {
  it('rollback de reparación NO borra un preexistente fuera del objetivo (causa raíz TasksView)', () => {
    const dir = tmpProject({
      'backend/src/routes/tasks.ts': 'export const a = 1;\n',
      'src/components/TasksView.tsx': 'export const original = true;\n',
    });
    try {
      const mgr = new ProgressiveCheckpointManager();
      const cp = mgr.createCheckpoint({
        ownerUid: 'local',
        projectId: 'p1',
        canonicalProjectRoot: dir,
        runId: 'run-141',
        executionId: 'run-141',
        cycleNumber: 1,
        diagnosisIds: [],
        targetFiles: ['backend/src/routes/tasks.ts'],
      });
      // La reparación toca un archivo preexistente fuera del objetivo.
      fs.writeFileSync(
        path.join(dir, 'src/components/TasksView.tsx'),
        'export const pisado = true;\n'
      );
      mgr.recordPostRepairFileStates(cp.checkpointId, 'local', [
        'src/components/TasksView.tsx',
      ]);
      const rb = mgr.rollbackCheckpoint(cp.checkpointId, 'local');
      expect(rb.ok).toBe(true);
      const restored = fs.readFileSync(
        path.join(dir, 'src/components/TasksView.tsx'),
        'utf-8'
      );
      expect(restored).toBe('export const original = true;\n');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('archivo desaparecido sin borrado aprobado se restaura y bloquea la entrega', () => {
    const dir = tmpProject({ 'src/App.tsx': 'app\n', 'src/components/TasksView.tsx': 'tasks\n' });
    try {
      const inventory = captureRunFileInventory(dir);
      fs.rmSync(path.join(dir, 'src/components/TasksView.tsx'));
      const guard = verifyAndRestoreMissingFiles({
        root: dir,
        inventory,
        approvedDeletes: [],
        restore: (rel, content) => {
          const abs = path.join(dir, rel);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, content, 'utf-8');
        },
      });
      expect(guard.missing).toEqual(['src/components/TasksView.tsx']);
      expect(guard.restored).toEqual(['src/components/TasksView.tsx']);
      expect(
        fs.readFileSync(path.join(dir, 'src/components/TasksView.tsx'), 'utf-8')
      ).toBe('tasks\n');
      // La entrega no se certifica con un desaparecido, aunque se restauró.
      expect(
        canCertifyDelivery({
          blockedWrites: guard.missing,
          validation: { ran: true, ok: true },
        })
      ).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('borrado explícito aprobado sigue funcionando (no se restaura)', () => {
    const dir = tmpProject({ 'gone.txt': 'x\n', 'keep.txt': 'y\n' });
    try {
      const inventory = captureRunFileInventory(dir);
      fs.rmSync(path.join(dir, 'gone.txt'));
      const guard = verifyAndRestoreMissingFiles({
        root: dir,
        inventory,
        approvedDeletes: ['gone.txt'],
        restore: () => {
          throw new Error('no debe restaurar un borrado aprobado');
        },
      });
      expect(guard.missing).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'gone.txt'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Fase 14.1 · reclutamiento front+back sin pisos', () => {
  const buscador =
    'Añade a TaskFlow una función de buscar tareas por texto: el backend filtra por título en el endpoint de tareas y el frontend muestra un buscador que lo usa. Mantén lo demás igual.';
  const workspaceFiles = [
    'backend/src/index.ts',
    'backend/src/routes/tasks.ts',
    'src/App.tsx',
    'src/components/TasksView.tsx',
    'package.json',
  ];

  it('la tarea exacta del buscador recluta Backend + Frontend con dueños separados', () => {
    const selection = selectAutonomousTeam({
      allAgents: createInitialEngineeringAgents(),
      instruction: buscador,
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'catalog',
      incrementalMode: true,
      incrementalScope: 'multi_file',
      affectedFiles: ['backend/src/routes/tasks.ts', 'src/components/TasksView.tsx'],
      workspaceFiles,
      hasExistingProject: true,
    } as Parameters<typeof selectAutonomousTeam>[0]);
    expect(selection.analysis.crossLayerFeature).toBe(true);
    const roles = selection.selectedAgents.map((a) => a.specializedRole || a.role);
    expect(roles).toContain('backend_developer');
    expect(roles).toContain('frontend_developer');
    expect(selection.selectedAgents).toHaveLength(2);
    const plan = buildSharedRunPlan({
      runId: 'run-buscador',
      objective: buscador,
      members: selection.memberPlans,
    });
    const backendTask = plan.tasks.find((t) =>
      t.ownedPaths.some((p) => p.startsWith('backend/'))
    );
    const frontendTask = plan.tasks.find((t) =>
      t.ownedPaths.some((p) => p.startsWith('src/components/') || p.startsWith('frontend/'))
    );
    expect(backendTask).toBeDefined();
    expect(frontendTask).toBeDefined();
    expect(backendTask?.agentId).not.toBe(frontendTask?.agentId);
  });

  it('tarea solo backend sigue con 1 agente (sin pisos de relleno)', () => {
    const selection = selectAutonomousTeam({
      allAgents: createInitialEngineeringAgents(),
      instruction:
        'Corrige el endpoint de tareas del backend para filtrar por título con parámetro search; no toques el frontend.',
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'catalog',
      incrementalMode: true,
      incrementalScope: 'single_file',
      affectedFiles: ['backend/src/routes/tasks.ts'],
      workspaceFiles,
      hasExistingProject: true,
    } as Parameters<typeof selectAutonomousTeam>[0]);
    expect(selection.selectedAgents).toHaveLength(1);
  });
});

describe('Fase 14.1 · leer antes de reescribir', () => {
  it('el agente recibe el contenido actual completo de su archivo', () => {
    const content = 'const filteredTasks = tasks.filter(Boolean);\n'.repeat(40);
    const ctx = buildOwnedFilesContext({
      root: '/tmp',
      concretePaths: ['src/components/TasksView.tsx'],
      readFile: () => content,
    });
    expect(ctx.includedPaths).toEqual(['src/components/TasksView.tsx']);
    expect(ctx.text).toContain('contenido actual completo');
    expect(ctx.text).toContain(content);
    expect(ctx.truncatedPaths).toEqual([]);
  });

  it('archivo enorme se trunca con aviso explícito de no reescribir a ciegas', () => {
    const content = 'x'.repeat(60_000);
    const ctx = buildOwnedFilesContext({
      root: '/tmp',
      concretePaths: ['src/big.tsx'],
      readFile: () => content,
      maxCharsPerFile: 10_000,
    });
    expect(ctx.truncatedPaths).toEqual(['src/big.tsx']);
    expect(ctx.text).toContain('TRUNCADO');
    expect(ctx.text).toContain('NO reescribas el archivo completo');
  });
});
