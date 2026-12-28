import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentBudgetManager,
  BUDGET_HARD_SAFETY_CEILINGS,
  BUDGET_MODE_PRESETS,
  UNLIMITED_TOKEN_LIMIT,
} from '../server/autonomous/agentBudgetManager.ts';
import { AutonomousControlHub } from '../server/autonomous/autonomousControlHub.ts';
import { checkAgentBudgetExceeded } from '../server/engineering/agents/catalog.ts';
import { McpClientManager } from '../server/mcp/client.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { createAutonomousRouter } from '../server/routes/autonomous.ts';
import type { AgentProfile } from '../server/types.ts';
import { WorkspaceManager } from '../server/workspace.ts';

const tmpDirs: string[] = [];

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tmpDirs.length) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

const fullIdentity = {
  ownerUid: 'u-fase10',
  projectId: 'proj-fase10',
  sessionId: 'sess-fase10',
  workflowId: 'wf-fase10',
  taskId: 'task-fase10',
  executionId: 'exec-fase10',
  agentId: 'agent-fase10',
};

describe('Fase 10 — modo UNLIMITED sin tope interno de tokens', () => {
  it('1. persiste por usuario, carga tras reinicio y BALANCED/CUSTOM no cambian', () => {
    const dataDir = tmp('minato-fase10-budgets-');
    const mgr = new AgentBudgetManager({ dataDir });
    mgr.setMode('u-fase10', 'UNLIMITED');

    const reloaded = new AgentBudgetManager({ dataDir });
    expect(reloaded.getConfig('u-fase10').mode).toBe('UNLIMITED');

    const limits = reloaded.getEffectiveLimits('u-fase10', 'proj-fase10');
    expect(limits.unlimitedTokens).toBe(true);
    expect(limits.maxAgentTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxExecutionTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxTaskTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxWorkflowTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxSessionTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxProjectTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.zeroProgressTokenBurnLimit).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxDurationSec).toBe(600);
    expect(limits.maxAgentCalls).toBe(80);
    expect(limits.maxExecutionCalls).toBe(160);
    expect(limits.maxTaskCalls).toBe(250);
    expect(limits.maxWorkflowCalls).toBe(400);
    expect(limits.maxSessionCalls).toBe(800);
    expect(limits.maxProjectCalls).toBe(2_500);
    expect(limits.maxRepeatedCalls).toBe(5);
    expect(limits.maxNoProgressSteps).toBe(6);
    expect(limits.maxRepairCyclesWithoutProgress).toBe(4);
    expect(limits.maxDelegationDepth).toBe(5);
    expect(limits.maxDelegationsPerExecution).toBe(60);

    // BALANCED queda exactamente como estaba.
    expect(BUDGET_MODE_PRESETS.BALANCED.maxAgentTokens).toBe(24_000);
    expect(BUDGET_MODE_PRESETS.BALANCED.maxExecutionTokens).toBe(48_000);
    expect(BUDGET_MODE_PRESETS.BALANCED.maxDurationSec).toBe(150);
    expect(BUDGET_MODE_PRESETS.BALANCED.unlimitedTokens).toBe(false);

    // CUSTOM no puede pedir UNLIMITED ni saltar los techos de tokens.
    const custom = new AgentBudgetManager();
    custom.setMode('u-custom', 'CUSTOM', {
      unlimitedTokens: true,
      maxAgentTokens: 999_999_999,
      maxExecutionTokens: 999_999_999,
      maxProjectTokens: 999_999_999,
    });
    const customLimits = custom.getEffectiveLimits('u-custom');
    expect(customLimits.unlimitedTokens).toBe(false);
    expect(customLimits.maxAgentTokens).toBe(BUDGET_HARD_SAFETY_CEILINGS.maxAgentTokens);
    expect(customLimits.maxExecutionTokens).toBe(BUDGET_HARD_SAFETY_CEILINGS.maxExecutionTokens);
    expect(customLimits.maxProjectTokens).toBe(BUDGET_HARD_SAFETY_CEILINGS.maxProjectTokens);
  });

  it('2. overrides de proyecto/custom no reimponen topes y modeOverride funciona con BALANCED guardado', () => {
    const mgr = new AgentBudgetManager();
    // Primero queda un tope de proyecto diminuto guardado…
    mgr.setMode('u-fase10', 'CUSTOM', { maxExecutionTokens: 256, maxProjectTokens: 256 }, 'proj-fase10');
    // …y luego Josué elige UNLIMITED: ese tope ya no debe aplicar.
    mgr.setMode('u-fase10', 'UNLIMITED');
    const limits = mgr.getEffectiveLimits('u-fase10', 'proj-fase10', undefined, {
      maxExecutionTokens: 256,
      maxDurationSec: 5,
    });
    expect(limits.unlimitedTokens).toBe(true);
    expect(limits.maxExecutionTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(limits.maxDurationSec).toBe(600);

    // modeOverride UNLIMITED aunque la config guardada sea BALANCED.
    const balanced = new AgentBudgetManager();
    expect(balanced.getConfig('u-override').mode).toBe('BALANCED');
    const overrideLimits = balanced.getEffectiveLimits('u-override', 'p1', 'UNLIMITED', {
      maxExecutionTokens: 256,
    });
    expect(overrideLimits.unlimitedTokens).toBe(true);
    expect(overrideLimits.maxExecutionTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    const reserve = balanced.reserveBudget({
      identity: { ...fullIdentity, ownerUid: 'u-override' },
      estimatedTokens: 600_000,
      modeOverride: 'UNLIMITED',
      customLimits: { maxExecutionTokens: 256 },
    });
    expect(reserve.allowed).toBe(true);
  });

  it('3. reservas muy por encima de 500k en todos los alcances, sin reserva de cierre por tokens', () => {
    const mgr = new AgentBudgetManager();
    mgr.setMode('u-fase10', 'UNLIMITED');
    mgr.settleUsage({
      identity: fullIdentity,
      reportedUsage: { inputTokens: 400_000, outputTokens: 200_000, totalTokens: 600_000 },
      progressProduced: true,
    });

    const inspect = mgr.inspectPreFlightAllowance({
      identity: fullIdentity,
      estimatedTokens: 600_000,
      estimatedCalls: 1,
    });
    expect(inspect.allowed).toBe(true);
    expect(inspect.mode).toBe('UNLIMITED');
    expect(inspect.closingReserveReached).toBeUndefined();
    for (const level of ['agent', 'execution', 'task', 'workflow', 'session', 'project'] as const) {
      expect(inspect.scopes[level].exceeded).toBe(false);
      expect(inspect.scopes[level].accountedTokens).toBe(600_000);
    }

    // Una llamada normal puede seguir tras superar el antiguo techo de
    // ejecución (500k) y la antigua zona de reserva: no hay cierre por tokens.
    const reserve = mgr.reserveBudget({ identity: fullIdentity, estimatedTokens: 600_000 });
    expect(reserve.allowed).toBe(true);
    expect(reserve.closingReserveReached).toBeUndefined();

    // La contabilidad sigue siendo honesta en el snapshot.
    const snapshot = mgr.getSummarySnapshot(fullIdentity);
    expect(snapshot.mode).toBe('UNLIMITED');
    expect(snapshot.limits.unlimitedTokens).toBe(true);
    expect(snapshot.totals.confirmedTokens).toBe(600_000);
    expect(snapshot.haltReason).toBeUndefined();
  });

  it('4. el burn de tokens sin progreso no detiene UNLIMITED (guardado ni por override)', () => {
    const mgr = new AgentBudgetManager();
    mgr.setMode('u-fase10', 'UNLIMITED');
    mgr.settleUsage({
      identity: fullIdentity,
      reportedUsage: { inputTokens: 500_000, outputTokens: 0, totalTokens: 500_000 },
      progressProduced: false,
    });
    expect(mgr.reserveBudget({ identity: fullIdentity, estimatedTokens: 1_000 }).allowed).toBe(true);
    expect(
      mgr.checkExecutionGuard({ identity: fullIdentity, callSignature: 'despues-del-burn' }).allowed
    ).toBe(true);

    // Con BALANCED guardado pero corrida en modeOverride UNLIMITED, el
    // settle tampoco debe crear el halt por burn.
    const override = new AgentBudgetManager();
    const id = { ...fullIdentity, ownerUid: 'u-override', executionId: 'exec-override' };
    override.settleUsage({
      identity: id,
      reportedUsage: { inputTokens: 500_000, outputTokens: 0, totalTokens: 500_000 },
      progressProduced: false,
      modeOverride: 'UNLIMITED',
    });
    expect(
      override.reserveBudget({ identity: id, estimatedTokens: 1_000, modeOverride: 'UNLIMITED' }).allowed
    ).toBe(true);
  });

  it('5. duración (con reserva de cierre), llamadas y anti-bucle siguen deteniendo', () => {
    const mgr = new AgentBudgetManager();
    mgr.setMode('u-fase10', 'UNLIMITED');

    // Llamadas: el techo de ejecución sigue en 160.
    const callBlock = mgr.reserveBudget({
      identity: { ownerUid: 'u-fase10', executionId: 'exec-calls', agentId: 'a1' },
      estimatedTokens: 1,
      estimatedCalls: 161,
    });
    expect(callBlock.allowed).toBe(false);
    expect(callBlock.reason).toContain('Límite de llamadas de execution');

    // Duración: se mantiene la reserva de cierre por duración (último 15%
    // de 600 s) y el máximo de 600 s también para el cierre.
    const durId = { ownerUid: 'u-fase10', executionId: 'exec-duration' };
    let fakeNow = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    expect(mgr.checkExecutionGuard({ identity: durId, callSignature: 't0' }).allowed).toBe(true);
    fakeNow += 520_000; // 520 s > 510 s normales de 600 s
    const normal = mgr.checkExecutionGuard({ identity: durId, callSignature: 't1' });
    expect(normal.allowed).toBe(false);
    if (!normal.allowed) {
      expect(normal.closingReserveReached).toBe(true);
      expect(normal.reason).toContain('por duración');
    }
    expect(
      mgr.checkExecutionGuard({ identity: durId, callSignature: 'cierre', purpose: 'closing' }).allowed
    ).toBe(true);
    fakeNow += 100_000; // 620 s > 600 s
    const tooLate = mgr.checkExecutionGuard({
      identity: durId,
      callSignature: 'cierre-tarde',
      purpose: 'closing',
    });
    expect(tooLate.allowed).toBe(false);
    if (!tooLate.allowed) expect(tooLate.reason).toContain('Duración máxima');
    vi.restoreAllMocks();

    // Llamadas repetidas idénticas: máximo 5.
    const repeatId = { ownerUid: 'u-fase10', executionId: 'exec-repeat' };
    for (let i = 0; i < 5; i++) {
      expect(mgr.checkExecutionGuard({ identity: repeatId, callSignature: 'misma' }).allowed).toBe(true);
    }
    expect(mgr.checkExecutionGuard({ identity: repeatId, callSignature: 'misma' }).allowed).toBe(false);

    // Pasos sin progreso: máximo 6.
    const noProgressId = { ownerUid: 'u-fase10', executionId: 'exec-noprogress' };
    let lastAllowed = true;
    for (let i = 0; i < 6; i++) {
      lastAllowed = mgr.checkExecutionGuard({
        identity: noProgressId,
        callSignature: `paso-${i}`,
        outputSignature: 'sin-cambios',
        progressMade: false,
      }).allowed;
    }
    expect(lastAllowed).toBe(false);

    // Ciclos de reparación sin progreso: máximo 4.
    const repairId = { ownerUid: 'u-fase10', executionId: 'exec-repair' };
    let repairAllowed = true;
    for (let i = 0; i < 4; i++) {
      repairAllowed = mgr.checkExecutionGuard({
        identity: repairId,
        callSignature: `repair-${i}`,
        outputSignature: `salida-${i}`,
        progressMade: false,
        isRepairCycle: true,
      }).allowed;
    }
    expect(repairAllowed).toBe(false);

    // Delegación: profundidad máxima 5 y conteo máximo 60.
    expect(
      mgr.checkExecutionGuard({
        identity: { ownerUid: 'u-fase10', executionId: 'exec-depth' },
        callSignature: 'delegar-profundo',
        isDelegation: true,
        delegationDepth: 6,
      }).allowed
    ).toBe(false);
    const delegationId = { ownerUid: 'u-fase10', executionId: 'exec-delegations' };
    let delegationAllowed = true;
    for (let i = 0; i < 61; i++) {
      delegationAllowed = mgr.checkExecutionGuard({
        identity: delegationId,
        callSignature: `delegar-${i}`,
        isDelegation: true,
        delegationDepth: 1,
      }).allowed;
    }
    expect(delegationAllowed).toBe(false);
  });

  it('6. recomendación dinámica y presupuesto del catálogo no frenan UNLIMITED', () => {
    const mgr = new AgentBudgetManager();
    mgr.setMode('u-fase10', 'UNLIMITED');
    const rec = mgr.computeDynamicRecommendation({
      ownerUid: 'u-fase10',
      instruction: 'Refactoriza el sistema completo multi-agente con auditoría',
      requestedAgentCount: 10,
    });
    expect(rec.mode).toBe('UNLIMITED');
    expect(rec.recommendedExecutionTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(rec.recommendedAgentTokens).toBe(UNLIMITED_TOKEN_LIMIT);
    expect(rec.rationale).toContain('sin tope interno de tokens');

    const agent: AgentProfile = {
      id: 'agent-developer',
      name: 'Programador',
      role: 'developer',
      specialty: 'Código',
      providerName: 'Mock',
      modelId: 'mock-1',
      systemInstructions: '',
      allowedTools: ['workspace_read'],
      canWriteFiles: true,
      color: '#38bdf8',
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    expect(checkAgentBudgetExceeded(agent, 999_999, 0).exceeded).toBe(true);
    expect(
      checkAgentBudgetExceeded(agent, 999_999, 0, { unlimitedTokens: true }).exceeded
    ).toBe(false);
  });

  it('7. la API acepta UNLIMITED, lo persiste y CUSTOM sigue rechazando sobre el techo', async () => {
    const dataDir = tmp('minato-fase10-api-');
    const hub = new AutonomousControlHub({
      workspace: new WorkspaceManager(),
      mcpManager: new McpClientManager({ dataDir }),
      providers: new ProviderRegistry(),
      dataDir,
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as express.Request & { minatoSession?: { uid: string; role: string } }).minatoSession = {
        uid: 'alice',
        role: 'user',
      };
      next();
    });
    app.use('/api/autonomous', createAutonomousRouter(hub));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const put = await fetch(`${baseUrl}/api/autonomous/budgets/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'UNLIMITED' }),
      });
      expect(put.status).toBe(200);
      const putJson = (await put.json()) as {
        ok: boolean;
        config: { mode: string };
        budget: { mode: string; limits: { unlimitedTokens: boolean; maxDurationSec: number } };
      };
      expect(putJson.config.mode).toBe('UNLIMITED');
      expect(putJson.budget.mode).toBe('UNLIMITED');
      expect(putJson.budget.limits.unlimitedTokens).toBe(true);
      expect(putJson.budget.limits.maxDurationSec).toBe(600);

      // Persistido en disco para el mismo usuario.
      const reloaded = new AgentBudgetManager({ dataDir });
      expect(reloaded.getConfig('alice').mode).toBe('UNLIMITED');

      // CUSTOM por encima del techo sigue rechazado por la API.
      const putBad = await fetch(`${baseUrl}/api/autonomous/budgets/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'CUSTOM', customLimits: { maxProjectTokens: 999_999_999 } }),
      });
      expect(putBad.status).toBe(400);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
