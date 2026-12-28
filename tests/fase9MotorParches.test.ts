import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentBudgetManager,
  buildClosingReserveSummary,
  closingReserveFor,
} from '../server/autonomous/agentBudgetManager.ts';
import { AutonomousPermissionManager } from '../server/autonomous/permissionManager.ts';
import {
  applyIncrementalEditsToText,
  resolvePatchFallbackContent,
} from '../server/engineering/incrementalRepair.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { IntelligenceLogCenter } from '../server/intelligenceLogs.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import { MinatoAutonomousSupervisor } from '../server/supervisor.ts';
import { TaskContinuityManager } from '../server/taskContinuity.ts';
import type { AgentProfile, AgentToolExecutionLog } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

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
  id: 'agent-developer',
  name: 'Programador',
  role: 'developer',
  specialty: 'Código',
  providerName: 'Mock',
  modelId: 'mock-1',
  systemInstructions: '',
  allowedTools: ['workspace_read', 'diff_propose'],
  canWriteFiles: true,
  color: '#38bdf8',
  enabled: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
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
) => { touched: string[]; logs: AgentToolExecutionLog[] };

function makeOrchestrator(permissions: AutonomousPermissionManager) {
  const dataDir = tmp('minato-fase9-data-');
  const workspaceRoot = tmp('minato-fase9-ws-');
  const providers = new ProviderRegistry(new UsageTracker(dataDir));
  const orchestrator = new GlobalOrchestrator(
    providers,
    new StudioStore(dataDir),
    new WorkspaceManager(),
    new UploadAnalyzerStore()
  );
  orchestrator.setAutonomousControls({ permissionManager: permissions });
  const apply = (
    orchestrator as unknown as { applyWorkspaceActionsForAgent: ApplyFn }
  ).applyWorkspaceActionsForAgent.bind(orchestrator);
  return { apply, workspaceRoot };
}

function actionsText(files: unknown[]): string {
  return ['```minato-actions', JSON.stringify({ files }), '```'].join('\n');
}

describe('Fase 9 — motor de parches, alcance, presupuesto y errores', () => {
  it('1a. parche tolera tabs vs espacios, espacios internos y líneas en blanco extra', () => {
    const src = [
      'export function total(a: number, b: number) {',
      '\tconst   suma\t=\ta + b;',
      '',
      '',
      '  return suma;',
      '}',
      '',
    ].join('\n');
    const patched = applyIncrementalEditsToText(src, [
      {
        search: 'const suma = a + b;\nreturn suma;',
        replace: 'const suma = a + b + 1;\n  return suma;',
      },
    ]);
    expect(patched).toContain('a + b + 1');
    expect(patched).toContain('export function total');
  });

  it('1b. parche ambiguo tras normalizar sigue siendo error explícito y el no encontrado explica la causa', () => {
    const dup = 'const   x = 1;\nconst x\t=\t1;\n';
    expect(() =>
      applyIncrementalEditsToText(dup, [{ search: 'const x = 1;', replace: 'const x = 2;' }])
    ).toThrow(/ambiguo/);
    expect(() =>
      applyIncrementalEditsToText('const a = 1;\n', [
        { search: 'bloque_que_no_existe();', replace: 'otro();' },
      ])
    ).toThrow(/no encontrado.*normalizando tabs\/espacios/s);
  });

  it('1c. fallback a reescritura completa solo con contenido sustancial y distinto', () => {
    const original = `export const a = 1;\n${'// relleno\n'.repeat(30)}`;
    expect(resolvePatchFallbackContent(original, 'export const a = 2;')).toBeNull();
    expect(resolvePatchFallbackContent(original, original)).toBeNull();
    const full = `export const a = 2;\n${'// contenido nuevo completo\n'.repeat(20)}`;
    expect(resolvePatchFallbackContent(original, full)).toBe(full);
  });

  it('1d+2. integración: parche que no calza usa reescritura registrada; fuera de alcance pide aprobación visible y no escribe hasta aprobar', () => {
    const permissions = new AutonomousPermissionManager({ dataDir: tmp('minato-fase9-perm-') });
    const { apply } = makeOrchestrator(permissions);
    const projectDir = tmp('minato-fase9-proj-');
    fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'backend'), { recursive: true });
    const original = `export const valor = 1;\n${'// linea existente del modulo\n'.repeat(20)}`;
    fs.writeFileSync(path.join(projectDir, 'src', 'modulo.ts'), original, 'utf-8');
    fs.writeFileSync(path.join(projectDir, 'backend', 'api.ts'), 'export const api = 1;\n', 'utf-8');

    const fullContent = `export const valor = 2;\n${'// contenido completo propuesto por el agente\n'.repeat(20)}`;
    const res1 = apply(
      agent,
      actionsText([
        {
          path: 'src/modulo.ts',
          action: 'modify',
          content: fullContent,
          edits: [{ search: 'bloque_inexistente_xyz();', replace: 'nuevo();' }],
        },
      ]),
      projectDir,
      true,
      undefined,
      'local',
      undefined,
      'task-1',
      {
        incrementalMode: true,
        authorizedPaths: ['src/modulo.ts'],
        instruction: 'corrige src/modulo.ts',
        runId: 'run-1',
        sessionId: 'sess-1',
        taskId: 'task-1',
        projectId: 'proj-1',
      }
    );
    expect(res1.logs.some((l) => l.tool === 'patch_fallback_full_rewrite'), JSON.stringify(res1.logs)).toBe(true);
    expect(fs.readFileSync(path.join(projectDir, 'src', 'modulo.ts'), 'utf-8')).toContain(
      'valor = 2'
    );

    // Fuera de alcance: backend/api.ts no está en authorizedPaths.
    const backendContent = `export const api = 2;\n${'// cambio backend propuesto\n'.repeat(10)}`;
    const output = actionsText([
      { path: 'backend/api.ts', action: 'modify', content: backendContent },
    ]);
    const opts = {
      incrementalMode: true,
      authorizedPaths: ['src/modulo.ts'],
      instruction: 'corrige src/modulo.ts',
      runId: 'run-1',
      sessionId: 'sess-1',
      taskId: 'task-1',
      projectId: 'proj-1',
    };
    const res2 = apply(agent, output, projectDir, true, undefined, 'local', undefined, 'task-1', opts);
    const blocked = res2.logs.find((l) => l.tool === 'scope_authorization_guard');
    expect(blocked?.status).toBe('blocked');
    expect(blocked?.summary).toContain('esperando aprobación');
    expect(fs.readFileSync(path.join(projectDir, 'backend', 'api.ts'), 'utf-8')).toContain(
      'api = 1'
    );
    const pending = permissions.listApprovals('local', 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0].target).toBe('backend/api.ts');

    // Tras aprobar en Autonomous Control, re-ejecutar escribe (un solo uso).
    permissions.resolveApproval(pending[0].id, 'local', 'approved');
    const res3 = apply(agent, output, projectDir, true, undefined, 'local', undefined, 'task-1', opts);
    expect(res3.logs.some((l) => l.tool === 'scope_authorization_approved')).toBe(true);
    expect(fs.readFileSync(path.join(projectDir, 'backend', 'api.ts'), 'utf-8')).toContain(
      'api = 2'
    );
  });

  it('3a. reserva de cierre: llamadas normales no consumen el último 15% de tokens; el cierre sí', () => {
    expect(closingReserveFor(48_000)).toEqual({
      fraction: 0.15,
      reserveTokens: 7_200,
      normalLimitTokens: 40_800,
      limitTokens: 48_000,
    });
    const mgr = new AgentBudgetManager();
    mgr.setMode('u-fase9', 'CUSTOM', { maxExecutionTokens: 10_000, maxAgentTokens: 50_000 });
    const id = { ownerUid: 'u-fase9', executionId: 'exec-1', agentId: 'a1' };
    mgr.settleUsage({
      identity: id,
      reportedUsage: { inputTokens: 5_000, outputTokens: 3_000, totalTokens: 8_000 },
      progressProduced: true,
    });
    const normal = mgr.reserveBudget({ identity: id, estimatedTokens: 1_000 });
    expect(normal.allowed).toBe(false);
    expect(normal.closingReserveReached).toBe(true);
    expect(normal.reason).toContain('Reserva de cierre');
    const closing = mgr.reserveBudget({ identity: id, estimatedTokens: 1_000, purpose: 'closing' });
    expect(closing.allowed).toBe(true);

    // La primera llamada de una ejecución no queda bloqueada por la reserva
    // aunque su estimación supere el 85% (presupuestos pequeños/custom).
    const mgr2 = new AgentBudgetManager();
    mgr2.setMode('u-fase9', 'CUSTOM', { maxExecutionTokens: 10_000, maxAgentTokens: 50_000 });
    const first = mgr2.reserveBudget({
      identity: { ownerUid: 'u-fase9', executionId: 'exec-first', agentId: 'a1' },
      estimatedTokens: 9_000,
    });
    expect(first.allowed).toBe(true);
  });

  it('3b. reserva de cierre por duración y resumen determinista verificado/pendiente', () => {
    const mgr = new AgentBudgetManager();
    const id = { ownerUid: 'u-fase9', executionId: 'exec-dur', projectId: 'p1' };
    let fakeNow = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    expect(
      mgr.checkExecutionGuard({ identity: id, callSignature: 't0', customLimits: { maxDurationSec: 100 } })
        .allowed
    ).toBe(true);
    fakeNow += 90_000; // 90s: dentro del último 15% de 100s
    const normal = mgr.checkExecutionGuard({
      identity: id,
      callSignature: 't1',
      customLimits: { maxDurationSec: 100 },
    });
    expect(normal.allowed).toBe(false);
    if (!normal.allowed) expect(normal.closingReserveReached).toBe(true);
    expect(
      mgr.checkExecutionGuard({
        identity: id,
        callSignature: 'cierre',
        customLimits: { maxDurationSec: 100 },
        purpose: 'closing',
      }).allowed
    ).toBe(true);

    const summary = buildClosingReserveSummary({
      reason: 'Reserva de cierre alcanzada',
      verified: ['src/modulo.ts modificado'],
      pending: ['backend/api.ts esperando aprobación'],
    });
    expect(summary).toContain('Verificado/completado: src/modulo.ts');
    expect(summary).toContain('Pendiente: backend/api.ts');
  });

  it('4a. error de conexión de preview ya no es database_error crítico; un fallo DB real sí', () => {
    const dataDir = tmp('minato-fase9-sup-');
    const supervisor = new MinatoAutonomousSupervisor({
      logs: new IntelligenceLogCenter(dataDir),
      continuity: new TaskContinuityManager(dataDir),
      providers: new ProviderRegistry(new UsageTracker(dataDir)),
      workspace: new WorkspaceManager(),
    });
    const preview = supervisor.diagnoseFailure(
      'Error al conectar con la API REST de SQLite: Error al obtener tareas'
    );
    expect(preview.errorType).toBe('preview_connection_error');
    expect(preview.origin).toBe('project');
    expect(preview.severity).not.toBe('critical');
    const db = supervisor.diagnoseFailure('SQLITE_CONSTRAINT: FOREIGN KEY constraint failed');
    expect(db.errorType).toBe('database_error');
    expect(db.severity).toBe('critical');
  });

  it('4b. incidentes idénticos se deduplican con contador en vez de crear decenas', () => {
    const logs = new IntelligenceLogCenter(tmp('minato-fase9-logs-'));
    const base = {
      ownerUid: 'u-fase9',
      agentName: 'Supervisor',
      operation: 'preview',
      componentOrFile: 'preview:tasks',
      errorType: 'preview_connection_error',
      severity: 'error' as const,
      origin: 'project' as const,
    };
    let lastId = '';
    for (let i = 0; i < 12; i++) {
      const rec = logs.recordIncident({
        ...base,
        originalTechnicalMessage: `Error al conectar con la API REST de SQLite: Error al obtener tareas (intento ${i})`,
      });
      lastId = rec.id;
      expect(rec.occurrenceCount).toBe(i + 1);
    }
    const mine = logs.listIncidents({ ownerUid: 'u-fase9' });
    expect(mine).toHaveLength(1);
    expect(mine[0].id).toBe(lastId);
    expect(mine[0].occurrenceCount).toBe(12);
    expect(mine[0].lastSeenAt).toBeTruthy();

    // Otro propietario no se mezcla (aislamiento M-001).
    logs.recordIncident({
      ...base,
      ownerUid: 'otro-usuario',
      originalTechnicalMessage:
        'Error al conectar con la API REST de SQLite: Error al obtener tareas (intento 1)',
    });
    expect(logs.listIncidents({ ownerUid: 'u-fase9' })).toHaveLength(1);
    expect(logs.listIncidents({ ownerUid: 'otro-usuario' })).toHaveLength(1);
  });
});
