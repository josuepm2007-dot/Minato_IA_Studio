import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentBudgetManager,
  budgetModeLabel,
} from '../server/autonomous/agentBudgetManager.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { SmartModelRouter } from '../server/router.ts';
import { UsageTracker } from '../server/usageTracker.ts';

const tmpDirs: string[] = [];
function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const owner = 'u-fase147';

function exhaustBalanced(mgr: AgentBudgetManager, executionId = 'exec-vieja'): void {
  mgr.setMode(owner, 'BALANCED');
  // Supera el tope de ejecución BALANCED (48k) y crea la parada pegada.
  mgr.settleUsage({
    identity: { ownerUid: owner, projectId: 'proj-1', sessionId: 'sess-1', executionId, agentId: 'a1' },
    reportedUsage: { inputTokens: 60_000, outputTokens: 0, totalTokens: 60_000 },
    progressProduced: true,
  });
  const blocked = mgr.reserveBudget({
    identity: { ownerUid: owner, projectId: 'proj-1', sessionId: 'sess-1', executionId, agentId: 'a1' },
    estimatedTokens: 1_000,
  });
  expect(blocked.allowed).toBe(false);
}

describe('Fase 14.7 — UNLIMITED manda de verdad', () => {
  it('1. con UNLIMITED global la corrida no se detiene por tokens sobre el tope BALANCED y la etiqueta dice Sin límite', () => {
    const mgr = new AgentBudgetManager();
    mgr.setMode(owner, 'UNLIMITED');
    const identity = {
      ownerUid: owner,
      projectId: 'proj-1',
      sessionId: 'sess-1',
      executionId: 'exec-nueva',
      agentId: 'a1',
    };
    mgr.settleUsage({
      identity,
      reportedUsage: { inputTokens: 900_000, outputTokens: 0, totalTokens: 900_000 },
      progressProduced: true,
    });
    expect(mgr.reserveBudget({ identity, estimatedTokens: 900_000 }).allowed).toBe(true);
    const snap = mgr.getSummarySnapshot(identity);
    expect(snap.mode).toBe('UNLIMITED');
    expect(snap.budgetLabel).toBe('Sin límite ∞');
    expect(snap.haltReason).toBeUndefined();
    expect(snap.userMessage).toBeUndefined();
  });

  it('2. estado agotado previo no bloquea corrida nueva en UNLIMITED ni muestra el aviso', () => {
    const mgr = new AgentBudgetManager();
    exhaustBalanced(mgr);
    mgr.setMode(owner, 'UNLIMITED');

    // Panel global (sin identidad de ejecución): sin aviso contradictorio.
    const global = mgr.getSummarySnapshot({ ownerUid: owner });
    expect(global.mode).toBe('UNLIMITED');
    expect(global.haltReason).toBeUndefined();
    expect(global.userMessage).toBeUndefined();

    // Corrida nueva en el mismo proyecto/sesión: no se detiene por tokens.
    const identity = {
      ownerUid: owner,
      projectId: 'proj-1',
      sessionId: 'sess-1',
      executionId: 'exec-nueva',
      agentId: 'a1',
    };
    expect(mgr.inspectPreFlightAllowance({ identity, estimatedTokens: 100_000 }).allowed).toBe(true);
    expect(mgr.reserveBudget({ identity, estimatedTokens: 100_000 }).allowed).toBe(true);
    expect(mgr.getSummarySnapshot(identity).haltReason).toBeUndefined();
  });

  it('3. cambiar de BALANCED agotado a UNLIMITED limpia el estado pegado', () => {
    const mgr = new AgentBudgetManager();
    exhaustBalanced(mgr);
    const before = mgr.getSummarySnapshot({ ownerUid: owner, projectId: 'proj-1', executionId: 'exec-vieja' });
    expect(before.haltReason).toBeTruthy();
    expect(before.userMessage).toContain('Presupuesto de ejecución agotado');

    mgr.setMode(owner, 'UNLIMITED');
    const after = mgr.getSummarySnapshot({ ownerUid: owner, projectId: 'proj-1', executionId: 'exec-vieja' });
    expect(after.haltReason).toBeUndefined();
    expect(after.userMessage).toBeUndefined();
    expect(after.stoppedAgents).toHaveLength(0);
  });

  it('4. en BALANCED el tope y el aviso siguen funcionando como antes', () => {
    const mgr = new AgentBudgetManager();
    exhaustBalanced(mgr);
    const identity = {
      ownerUid: owner,
      projectId: 'proj-1',
      sessionId: 'sess-1',
      executionId: 'exec-vieja',
      agentId: 'a1',
    };
    expect(mgr.reserveBudget({ identity, estimatedTokens: 1_000 }).allowed).toBe(false);
    const snap = mgr.getSummarySnapshot(identity);
    expect(snap.mode).toBe('BALANCED');
    expect(snap.budgetLabel).toBe('presupuesto BALANCED');
    expect(snap.haltReason).toBeTruthy();
    expect(snap.userMessage).toContain('Presupuesto de ejecución agotado');
  });

  it('5. paradas históricas de otra ejecución no pintan halt en el panel global ni en UNLIMITED', () => {
    const mgr = new AgentBudgetManager();
    mgr.setMode(owner, 'UNLIMITED');
    // Parada no-token (llamadas) de una ejecución anterior: sigue existiendo
    // como historial, pero no es el estado actual del panel.
    const blocked = mgr.reserveBudget({
      identity: { ownerUid: owner, executionId: 'exec-llamadas', agentId: 'a1' },
      estimatedTokens: 1,
      estimatedCalls: 10_000,
    });
    expect(blocked.allowed).toBe(false);
    const global = mgr.getSummarySnapshot({ ownerUid: owner });
    expect(global.haltReason).toBeUndefined();
    expect(global.userMessage).toBeUndefined();
    // En su propia ejecución sí se reporta, con la causa real (llamadas).
    const own = mgr.getSummarySnapshot({ ownerUid: owner, executionId: 'exec-llamadas' });
    expect(own.haltReason).toContain('llamadas');
    expect(own.userMessage).toContain('Ejecución detenida');
    expect(own.userMessage).not.toContain('Presupuesto de ejecución agotado');
  });

  it('6. la etiqueta refleja el modo real en cada modo', () => {
    expect(budgetModeLabel('UNLIMITED')).toBe('Sin límite ∞');
    expect(budgetModeLabel('ECONOMY')).toBe('presupuesto ECONOMY');
    expect(budgetModeLabel('BALANCED')).toBe('presupuesto BALANCED');
    expect(budgetModeLabel('QUALITY')).toBe('presupuesto QUALITY');
    expect(budgetModeLabel('CUSTOM')).toBe('presupuesto CUSTOM');
    const mgr = new AgentBudgetManager();
    for (const mode of ['ECONOMY', 'BALANCED', 'QUALITY', 'CUSTOM', 'UNLIMITED'] as const) {
      mgr.setMode(owner, mode);
      const snap = mgr.getSummarySnapshot({ ownerUid: owner });
      expect(snap.mode).toBe(mode);
      expect(snap.budgetLabel).toBe(budgetModeLabel(mode));
    }
  });

  it('7. la tarjeta del router dice Sin límite ∞ en UNLIMITED, nunca restringido', () => {
    const dir = tmp('minato-fase147-');
    const usage = new UsageTracker(dir);
    const providers = new ProviderRegistry(usage, dir);
    providers.upsert(
      'Groq',
      {
        type: 'openai_compatible',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        model: 'llama-3.3-70b-versatile',
        key: 'test-groq-placeholder-key-000001',
        enabled: true,
        priority: 1,
      },
      owner
    );
    const mgr = new AgentBudgetManager();
    exhaustBalanced(mgr);
    mgr.setMode(owner, 'UNLIMITED');
    const router = new SmartModelRouter(providers, usage, { budgetManager: mgr });
    const agent = createInitialEngineeringAgents()[0];
    const assigned = router.assignModelsForRun({
      agents: [agent],
      coordinationMode: 'auto',
      instruction: 'Arregla el backend',
      estimatedContextChars: 500,
      freeModeOnly: false,
      allowPaid: true,
      fallbackProvider: 'Groq',
      ownerUid: owner,
    });
    expect(assigned.length).toBeGreaterThan(0);
    expect(assigned[0].reason).toContain('Sin límite ∞');
    expect(assigned[0].reason).not.toContain('restringido');
  });
});
