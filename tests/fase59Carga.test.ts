// Fase 59 · Pruebas de carga simuladas: varios agentes/corridas en
// paralelo contra modelos mock en memoria (latencia + fallos 429/503/
// timeout), sin claves ni cuotas reales y sin la laptop de Josué.
// Se exige: nadie se cuelga, nadie duplica ni pisa escrituras
// (propiedad Fase 35, contrato Fase 36, barrera Fase 37 intactos),
// límites declarados que se respetan esperando turno y bloqueo
// honesto con causas cuando todo falla.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AutonomousControlHub } from '../server/autonomous/autonomousControlHub.ts';
import { AutonomousGovernor } from '../server/autonomous/autonomousGovernor.ts';
import { ProviderRetryManager } from '../server/autonomous/providerRetryManager.ts';
import { ToolCapabilityRegistry } from '../server/capabilities/toolRegistry.ts';
import {
  createInitialEngineeringAgents,
  SPECIALIZED_AGENT_CATALOG,
} from '../server/engineering/agents/catalog.ts';
import { StagedPatchManager } from '../server/engineering/coordination/integration.ts';
import { SkillRegistry } from '../server/engineering/skills/registry.ts';
import { ExecutionHistoryStore } from '../server/executionHistory.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { McpClientManager } from '../server/mcp/client.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import { ownerPatternsForRole } from '../server/orchestrator/autonomousDirector.ts';
import { MultiAgentMessageBus } from '../server/orchestrator/messageBus.ts';
import { buildSharedRunPlan } from '../server/orchestrator/sharedRunPlan.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AutonomousTeamMemberPlan } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(`HTTP ${status} ${message}`) as Error & { status: number };
  err.status = status;
  return err;
}

describe('Fase 59 · carga de proveedores mock (429/503/timeout)', () => {
  it('24 agentes caen a la vez y el respaldo sano los rescata a todos esperando turno', async () => {
    const mgr = new ProviderRetryManager({
      sleepFn: async () => undefined,
      randomFn: () => 0.5,
    });
    // Límite declarado por defecto: 4 reintentos concurrentes.
    expect(mgr.getPolicy().maxConcurrentRetries).toBe(4);
    let activeFallback = 0;
    let maxActiveFallback = 0;
    const failures = [
      () => httpError(429, 'rate limit'),
      () => httpError(503, 'service unavailable overloaded'),
      () => new Error('Tiempo de espera agotado (timeout)'),
    ];
    const started = Date.now();
    const outcomes = await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        mgr.executeWithRetry({
          ownerUid: 'u-carga',
          projectId: 'p-carga',
          sessionId: 's-carga',
          executionId: `exec-${i}`,
          taskId: `task-${i}`,
          initialProvider: {
            providerId: `Caido${i}`,
            modelId: 'm',
            capabilities: ['chat'],
            isFree: true,
          },
          fallbackCandidates: [
            { providerId: 'Respaldo', modelId: 'ok', capabilities: ['chat'], isFree: true },
          ],
          freeModeOnly: true,
          invoke: async ({ provider }) => {
            await sleep(5 + (i % 4) * 5);
            if (provider.providerId !== 'Respaldo') throw failures[i % 3]();
            activeFallback += 1;
            maxActiveFallback = Math.max(maxActiveFallback, activeFallback);
            await sleep(15);
            activeFallback -= 1;
            return { text: `ok-${i}` };
          },
        })
      )
    );
    const elapsed = Date.now() - started;
    // Nadie muere por llegar quinto: el límite ordena la fila, no mata.
    expect(outcomes.every((o) => o.ok)).toBe(true);
    expect(outcomes.every((o) => o.providerId === 'Respaldo')).toBe(true);
    expect(outcomes.every((o) => o.attemptsMade === 2)).toBe(true);
    // El límite declarado se respeta de verdad durante la carga.
    expect(maxActiveFallback).toBeLessThanOrEqual(4);
    expect(maxActiveFallback).toBeGreaterThan(1);
    // Sin cuelgues ni cupos fugados al terminar.
    expect(elapsed).toBeLessThan(10_000);
    expect(
      mgr.getSummarySnapshot({ ownerUid: 'u-carga' }).totals.activeConcurrentRetries
    ).toBe(0);
  });

  it('si todo falla bajo carga, cada agente bloquea honesto con sus 3 probados', async () => {
    const mgr = new ProviderRetryManager({
      sleepFn: async () => undefined,
      randomFn: () => 0.5,
    });
    const outcomes = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        mgr.executeWithRetry({
          ownerUid: 'u-carga',
          projectId: 'p-carga',
          sessionId: 's-carga',
          executionId: `exec-fallo-${i}`,
          taskId: `task-fallo-${i}`,
          initialProvider: {
            providerId: `Caido${i}`,
            modelId: 'm',
            capabilities: ['chat'],
            isFree: true,
          },
          fallbackCandidates: [
            { providerId: 'Saturado', modelId: 'b', capabilities: ['chat'], isFree: true },
            { providerId: 'Lento', modelId: 'c', capabilities: ['chat'], isFree: true },
          ],
          freeModeOnly: true,
          invoke: async ({ provider }) => {
            await sleep(5);
            if (provider.providerId === 'Saturado') {
              throw httpError(503, 'service unavailable overloaded');
            }
            if (provider.providerId === 'Lento') {
              throw new Error('Tiempo de espera agotado (timeout)');
            }
            throw httpError(429, 'rate limit');
          },
        })
      )
    );
    expect(outcomes.every((o) => !o.ok)).toBe(true);
    for (const outcome of outcomes) {
      expect(outcome.triedCandidates).toHaveLength(3);
      expect(outcome.userMessage).toContain('Reintento automático Fase 31');
      expect(outcome.userMessage).toContain('Saturado/b');
      expect(outcome.userMessage).toContain('Lento/c');
      expect(outcome.attemptsMade).toBeLessThanOrEqual(3);
    }
    expect(
      mgr.getSummarySnapshot({ ownerUid: 'u-carga' }).totals.activeConcurrentRetries
    ).toBe(0);
  });

  it('cancelar mientras espera turno de reintento no invoca el respaldo ni cuelga la fila', async () => {
    const mgr = new ProviderRetryManager({
      sleepFn: async () => undefined,
      randomFn: () => 0.5,
      policy: { maxConcurrentRetries: 1 },
    });
    let releaseHolder!: () => void;
    const holderGate = new Promise<void>((r) => {
      releaseHolder = r;
    });
    let holderInFallback!: () => void;
    const holderEntered = new Promise<void>((r) => {
      holderInFallback = r;
    });
    const holder = mgr.executeWithRetry({
      ownerUid: 'u-carga',
      projectId: 'p-carga',
      sessionId: 's-carga',
      executionId: 'exec-holder',
      taskId: 'task-holder',
      initialProvider: { providerId: 'CaidoA', modelId: 'm', capabilities: ['chat'], isFree: true },
      fallbackCandidates: [
        { providerId: 'Respaldo', modelId: 'ok', capabilities: ['chat'], isFree: true },
      ],
      freeModeOnly: true,
      invoke: async ({ provider }) => {
        if (provider.providerId !== 'Respaldo') throw httpError(429, 'rate limit');
        holderInFallback();
        await holderGate;
        return { text: 'holder-ok' };
      },
    });
    await holderEntered;

    const controller = new AbortController();
    let waiterFallbackCalls = 0;
    const waiter = mgr.executeWithRetry({
      ownerUid: 'u-carga',
      projectId: 'p-carga',
      sessionId: 's-carga',
      executionId: 'exec-waiter',
      taskId: 'task-waiter',
      signal: controller.signal,
      initialProvider: { providerId: 'CaidoB', modelId: 'm', capabilities: ['chat'], isFree: true },
      fallbackCandidates: [
        { providerId: 'Respaldo', modelId: 'ok', capabilities: ['chat'], isFree: true },
      ],
      freeModeOnly: true,
      invoke: async ({ provider }) => {
        if (provider.providerId !== 'Respaldo') throw httpError(503, 'overloaded');
        waiterFallbackCalls += 1;
        return { text: 'waiter-ok' };
      },
    });
    // Da tiempo a que el segundo caiga y quede esperando el único cupo.
    await sleep(40);
    controller.abort();
    const waiterOutcome = await waiter;
    expect(waiterOutcome.ok).toBe(false);
    expect(waiterOutcome.haltedByCancellation).toBe(true);
    expect(waiterFallbackCalls).toBe(0);

    releaseHolder();
    const holderOutcome = await holder;
    expect(holderOutcome.ok).toBe(true);
    expect(
      mgr.getSummarySnapshot({ ownerUid: 'u-carga' }).totals.activeConcurrentRetries
    ).toBe(0);
  });
});

describe('Fase 59 · coordinador multi-agente bajo carga', () => {
  it('variantes de la misma ruta exclusiva nunca escriben a la vez; lo demás sí paraleliza', async () => {
    const dataDir = tmp('minato-f59-data-');
    const projectDir = tmp('minato-f59-proj-');
    const hub = new AutonomousControlHub({
      dataDir,
      workspace: new WorkspaceManager(),
      mcpManager: new McpClientManager({ dataDir }),
      messageBus: new MultiAgentMessageBus(),
      toolRegistry: new ToolCapabilityRegistry(),
      skillRegistry: new SkillRegistry(),
      autoRestoreSchedules: false,
    });
    const prevEnv = process.env.MINATO_MAX_CONCURRENT_AGENTS;
    process.env.MINATO_MAX_CONCURRENT_AGENTS = '8';
    try {
      const agents = SPECIALIZED_AGENT_CATALOG.slice(0, 10);
      const sameFileVariants = [
        'shared/out.md',
        './shared/out.md',
        'shared//out.md',
        'shared/sub/../out.md',
        'shared\\out.md',
      ];
      // docs (carpeta) contra docs/guia.md (archivo dentro): también es
      // la misma zona exclusiva y no deben correr a la vez.
      const specs = [
        ...sameFileVariants.map((p, i) => ({
          subtaskId: `same-${i}`,
          exclusivePaths: [p],
          canonical: 'shared/out.md',
        })),
        { subtaskId: 'dir-docs', exclusivePaths: ['docs'], canonical: 'docs/guia.md' },
        { subtaskId: 'file-docs', exclusivePaths: ['docs/guia.md'], canonical: 'docs/guia.md' },
        { subtaskId: 'solo-1', exclusivePaths: ['solo/uno.md'], canonical: 'solo/uno.md' },
        { subtaskId: 'solo-2', exclusivePaths: ['solo/dos.md'], canonical: 'solo/dos.md' },
        { subtaskId: 'solo-3', exclusivePaths: ['solo/tres.md'], canonical: 'solo/tres.md' },
      ];
      const activeByCanonical = new Map<string, number>();
      const maxByCanonical = new Map<string, number>();
      let activeGlobal = 0;
      let maxGlobal = 0;
      const report = await hub.coordinator.executeDag({
        ownerUid: 'u-carga',
        runId: 'run-f59',
        taskId: 'task-f59',
        subtasks: specs.map((spec, i) => ({
          subtaskId: spec.subtaskId,
          agentId: agents[i].id,
          agentName: agents[i].name,
          role: agents[i].specializedRole,
          goal: `Escribir ${spec.canonical}`,
          dependsOn: [],
          exclusivePaths: spec.exclusivePaths,
          authorizedTools: ['workspace_read'],
          loadedSkillIds: [],
        })),
        customExecutor: async (subtask) => {
          const spec = specs.find((s) => s.subtaskId === subtask.subtaskId)!;
          const active = (activeByCanonical.get(spec.canonical) ?? 0) + 1;
          activeByCanonical.set(spec.canonical, active);
          maxByCanonical.set(
            spec.canonical,
            Math.max(maxByCanonical.get(spec.canonical) ?? 0, active)
          );
          activeGlobal += 1;
          maxGlobal = Math.max(maxGlobal, activeGlobal);
          await sleep(25);
          // Escritura real simulada sobre el archivo canónico.
          const target = path.join(projectDir, spec.canonical);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.appendFileSync(target, `${spec.subtaskId}\n`, 'utf8');
          activeByCanonical.set(spec.canonical, active - 1);
          activeGlobal -= 1;
          return { ok: true, output: `ok ${spec.subtaskId}` };
        },
      });
      expect(report.completedSubtasks).toBe(specs.length);
      expect(report.failedSubtasks).toBe(0);
      // Un archivo, un escritor a la vez, diga la ruta como se diga.
      expect(maxByCanonical.get('shared/out.md')).toBe(1);
      expect(maxByCanonical.get('docs/guia.md')).toBe(1);
      // Pero la carga sí paraleliza lo que no se cruza.
      expect(maxGlobal).toBeGreaterThan(1);
      expect(report.conflictsDetected.length).toBeGreaterThanOrEqual(1);
      const lines = fs
        .readFileSync(path.join(projectDir, 'shared/out.md'), 'utf8')
        .trim()
        .split('\n')
        .sort();
      expect(lines).toEqual(['same-0', 'same-1', 'same-2', 'same-3', 'same-4']);
    } finally {
      if (prevEnv === undefined) delete process.env.MINATO_MAX_CONCURRENT_AGENTS;
      else process.env.MINATO_MAX_CONCURRENT_AGENTS = prevEnv;
      hub.shutdown();
    }
  });
});

describe('Fase 59 · reservas de archivo entre corridas concurrentes', () => {
  it('el mismo agente en otra corrida no hereda la reserva viva; en su corrida sí renueva', async () => {
    const dir = tmp('minato-f59-lease-');
    const pm = new StagedPatchManager({ rootPath: dir });
    const first = pm.reserveFile({
      runId: 'run-1',
      agentId: 'agent-backend-dev',
      taskId: 'run-1:agent-backend-dev',
      rootPath: dir,
      filePath: 'backend/src/routes/tasks.ts',
      baseSha256: null,
      allowSameAgentReuse: true,
    });
    expect(first.acquired).toBe(true);
    // Renovación dentro de la misma corrida: sigue siendo suyo.
    expect(
      pm.reserveFile({
        runId: 'run-1',
        agentId: 'agent-backend-dev',
        taskId: 'run-1:agent-backend-dev:r2',
        rootPath: dir,
        filePath: './backend/src/routes/tasks.ts',
        allowSameAgentReuse: true,
      }).acquired
    ).toBe(true);
    // Otra corrida concurrente con el MISMO agente del catálogo: es otro
    // escritor; no puede reservar el mismo archivo a la vez.
    const otherRun = pm.reserveFile({
      runId: 'run-2',
      agentId: 'agent-backend-dev',
      taskId: 'run-2:agent-backend-dev',
      rootPath: dir,
      filePath: 'backend/src/routes/tasks.ts',
      allowSameAgentReuse: true,
    });
    expect(otherRun.acquired).toBe(false);
    expect(otherRun.conflictOwner?.runId).toBe('run-1');
    // Al terminar la primera corrida, la segunda sí puede.
    pm.releaseRunReservations('run-1');
    expect(
      pm.reserveFile({
        runId: 'run-2',
        agentId: 'agent-backend-dev',
        taskId: 'run-2:agent-backend-dev',
        rootPath: dir,
        filePath: 'backend/src/routes/tasks.ts',
        allowSameAgentReuse: true,
      }).acquired
    ).toBe(true);
  });

  it('20 agentes llegando tras latencia: un solo dueño del archivo disputado, todos los propios', async () => {
    const dir = tmp('minato-f59-lease2-');
    const pm = new StagedPatchManager({ rootPath: dir });
    const results = await Promise.all(
      Array.from({ length: 20 }, async (_, i) => {
        await sleep(i % 5);
        const disputed = pm.reserveFile({
          runId: 'run-carga',
          agentId: `agent-${i}`,
          taskId: `run-carga:agent-${i}`,
          rootPath: dir,
          filePath: i % 2 === 0 ? 'shared/disputado.ts' : './shared/disputado.ts',
          baseSha256: null,
          allowSameAgentReuse: true,
        });
        const own = pm.reserveFile({
          runId: 'run-carga',
          agentId: `agent-${i}`,
          taskId: `run-carga:agent-${i}`,
          rootPath: dir,
          filePath: `src/mod-${i}.ts`,
          baseSha256: null,
          allowSameAgentReuse: true,
        });
        return { disputed: disputed.acquired, own: own.acquired };
      })
    );
    expect(results.filter((r) => r.disputed)).toHaveLength(1);
    expect(results.every((r) => r.own)).toBe(true);
    expect(pm.getActiveReservations(dir)).toHaveLength(21);
  });
});

describe('Fase 59 · propiedad al aplicar escrituras que llegan en desorden', () => {
  it('el dueño escribe su ruta y los demás proponen sin pisarla, aunque lleguen a la vez', async () => {
    const studioData = tmp('minato-f59-own-data-');
    const wsDir = tmp('minato-f59-own-ws-');
    const prevData = process.env.MINATO_DATA_DIR;
    process.env.MINATO_DATA_DIR = studioData;
    try {
      const tracker = new UsageTracker(studioData);
      const orchestrator = new GlobalOrchestrator(
        new ProviderRegistry(tracker),
        new StudioStore(studioData),
        (() => {
          const ws = new WorkspaceManager();
          ws.authorizeProject(wsDir);
          return ws;
        })(),
        new UploadAnalyzerStore(),
        tracker
      ) as unknown as {
        applyWorkspaceActionsForAgent: (
          agent: unknown,
          output: string,
          projectPath: string,
          allowWrite: boolean,
          override: undefined,
          ownerUid: string,
          patchManager: StagedPatchManager,
          taskId: string,
          opts: Record<string, unknown>
        ) => { touched: string[]; logs: Array<{ tool: string; status: string }> };
      };
      const agents = createInitialEngineeringAgents();
      const byRole = (role: string) => agents.find((a) => a.specializedRole === role)!;
      const roles = [
        'api_developer',
        'backend_developer',
        'frontend_developer',
        'database_engineer',
        'testing_specialist',
        'devops_engineer',
      ];
      const member = (role: string): AutonomousTeamMemberPlan =>
        ({
          agentId: byRole(role).id,
          agentName: byRole(role).name,
          role: 'developer',
          specializedRole: role,
          specialty: 'x',
          score: 1,
          matchedCapabilities: ['code'],
          reason: 'test',
          waveIndex: 0,
          dependsOnAgentIds: [],
          responsibility: `Tarea ${role}`,
          ownedPathPatterns: ownerPatternsForRole(role),
        }) as AutonomousTeamMemberPlan;
      const plan = buildSharedRunPlan({
        runId: 'run-f59-own',
        objective: 'Carga de propiedad',
        members: roles.map(member),
      });
      const pm = new StagedPatchManager({ rootPath: wsDir });
      const actions = (files: Array<{ path: string; action: string; content: string }>) =>
        ['```minato-actions', JSON.stringify({ files }), '```'].join('\n');
      const routePath = 'backend/src/routes/tasks.ts';
      const jobs: Array<{ role: string; delay: number; files: Array<{ path: string; action: string; content: string }> }> = [
        { role: 'api_developer', delay: 0, files: [{ path: routePath, action: 'create', content: 'export const routeOwner = 1;\n' }] },
        { role: 'backend_developer', delay: 30, files: [
          { path: 'backend/src/services/tasks.ts', action: 'create', content: 'export const service = 1;\n' },
          { path: routePath, action: 'create', content: 'export const fromBackend = 1;\n' },
        ] },
        { role: 'frontend_developer', delay: 10, files: [
          { path: 'src/components/Tasks.tsx', action: 'create', content: 'export const Tasks = () => null;\n' },
          { path: routePath, action: 'create', content: 'export const fromFrontend = 1;\n' },
        ] },
        { role: 'database_engineer', delay: 20, files: [
          { path: 'backend/db/schema.ts', action: 'create', content: 'export const schema = 1;\n' },
          { path: routePath, action: 'create', content: 'export const fromDb = 1;\n' },
        ] },
        { role: 'testing_specialist', delay: 15, files: [
          { path: 'tests/unit/tasks.test.ts', action: 'create', content: 'export const t = 1;\n' },
        ] },
        { role: 'devops_engineer', delay: 25, files: [
          { path: 'Dockerfile', action: 'create', content: 'FROM node:24\n' },
        ] },
      ];
      const results = await Promise.all(
        jobs.map(async (job) => {
          await sleep(job.delay);
          return orchestrator.applyWorkspaceActionsForAgent(
            byRole(job.role),
            actions(job.files),
            wsDir,
            true,
            undefined,
            'local',
            pm,
            `task-${job.role}`,
            { incrementalMode: false, instruction: 'Carga', sharedPlan: plan }
          );
        })
      );
      const touched = results.flatMap((r) => r.touched);
      // Sin duplicados: cada archivo tocado una sola vez entre todos.
      expect(new Set(touched).size).toBe(touched.length);
      expect(touched).toContain(routePath);
      expect(touched).toContain('backend/src/services/tasks.ts');
      expect(touched).toContain('src/components/Tasks.tsx');
      // La ruta del dueño conserva su contenido; nadie la pisó.
      const routeText = fs.readFileSync(path.join(wsDir, routePath), 'utf8');
      expect(routeText).toContain('routeOwner');
      expect(routeText).not.toContain('fromFrontend');
      expect(routeText).not.toContain('fromDb');
      // Las propuestas ajenas quedaron registradas para el dueño.
      const proposals = plan.ownershipBlocks.filter((b) => b.path === routePath);
      expect(proposals).toHaveLength(3);
      expect(proposals.every((b) => b.ownerAgentId === byRole('api_developer').id)).toBe(
        true
      );
      expect(proposals.every((b) => Boolean(b.proposedContent))).toBe(true);
    } finally {
      if (prevData === undefined) delete process.env.MINATO_DATA_DIR;
      else process.env.MINATO_DATA_DIR = prevData;
    }
  });
});

describe('Fase 59 · historial y cola autónoma bajo carga', () => {
  it('60 registros concurrentes de dos dueños no se pierden ni se duplican en disco', async () => {
    const dir = tmp('minato-f59-history-');
    const store = new ExecutionHistoryStore(dir);
    await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        await sleep(i % 4);
        store.record({
          id: `exec-carga-${i}`,
          ownerUid: i % 2 === 0 ? 'dueno-a' : 'dueno-b',
          source: 'chat',
          agentName: `Agente ${i}`,
          operation: 'op',
          providerName: 'Mock',
          modelId: 'mock',
          status: 'completed',
          durationMs: 10,
        });
      })
    );
    expect(store.retentionFor('dueno-a').total).toBe(30);
    expect(store.retentionFor('dueno-b').total).toBe(30);
    const reloaded = new ExecutionHistoryStore(dir);
    expect(reloaded.retentionFor('dueno-a').total).toBe(30);
    expect(reloaded.retentionFor('dueno-b').total).toBe(30);
    const raw = JSON.parse(
      fs.readFileSync(path.join(dir, 'execution-history.json'), 'utf8')
    ) as Array<{ id: string }>;
    expect(raw).toHaveLength(60);
    expect(new Set(raw.map((e) => e.id)).size).toBe(60);
  });

  it('tres procesadores de cola a la vez ejecutan cada encargo una sola vez', async () => {
    const dir = tmp('minato-f59-gov-');
    const gov = new AutonomousGovernor({ dataDir: dir });
    for (let i = 0; i < 8; i += 1) {
      gov.enqueue('dueno', { instruction: `Encargo ${i}` });
    }
    const executed: string[] = [];
    const executor = async (item: { id: string; instruction: string }) => {
      await sleep(10);
      executed.push(item.id);
      return {
        ok: true,
        status: 'done',
        summary: `Hecho ${item.instruction}`,
        round: { did: [item.instruction], failed: [], next: 'Nada.' },
      };
    };
    const rounds = await Promise.all([
      gov.processQueue('dueno', executor),
      gov.processQueue('dueno', executor),
      gov.processQueue('dueno', executor),
    ]);
    expect(rounds.reduce((sum, r) => sum + r.processed, 0)).toBe(8);
    expect(executed).toHaveLength(8);
    expect(new Set(executed).size).toBe(8);
    expect(gov.getState('dueno').counts.queued).toBe(0);
    expect(gov.getState('dueno').rounds).toHaveLength(8);
  });
});
