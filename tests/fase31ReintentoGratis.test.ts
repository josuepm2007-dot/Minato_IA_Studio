// Fase 31 · Reintento automático con otro modelo gratis: cuota 429,
// saturación 503, timeout o proveedor caído saltan YA a otro proveedor
// gratis confirmado y rápido (máx. 3 candidatos), nunca paga/desconocido/
// inválido/aislado/local sin verificar; si todos caen, reporte visible.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_FREE_RETRY_CANDIDATES,
  classifyFreeRetryFailure,
  formatFreeRetryReport,
  selectFreeRetryCandidates,
  type FreeRetryCandidate,
} from '../server/freeRetryPolicy.ts';
import { ProviderRetryManager } from '../server/autonomous/providerRetryManager.ts';
import { UsageTracker } from '../server/usageTracker.ts';

const read = (p: string) => fs.readFileSync(p, 'utf-8');
const cand = (over: Partial<FreeRetryCandidate>): FreeRetryCandidate => ({
  providerName: 'Groq',
  modelId: 'm',
  pricingClass: 'gratis',
  speedClass: 'fast',
  ...over,
});

describe('Fase 31 · política de candidatos', () => {
  it('solo gratis de otro proveedor, rápidos primero, máx. 3, uno por proveedor', () => {
    const out = selectFreeRetryCandidates(
      [
        cand({ providerName: 'Caido', modelId: 'a' }),
        cand({ providerName: 'Paga', modelId: 'b', pricingClass: 'paga' }),
        cand({ providerName: 'Duda', modelId: 'c', pricingClass: 'desconocido' }),
        cand({ providerName: 'Muerto', modelId: 'd', pricingClass: 'invalido' }),
        cand({ providerName: 'Aislado', modelId: 'e', isolated: true }),
        cand({ providerName: 'Lento', modelId: 'f', speedClass: 'isolated_slow' }),
        cand({ providerName: 'LocalSinVerificar', modelId: 'g', pricingClass: 'local', isLocal: true, localVerified: false }),
        cand({ providerName: 'LocalOk', modelId: 'h', pricingClass: 'local', isLocal: true, localVerified: true, score: 10 }),
        cand({ providerName: 'Rapido1', modelId: 'i', score: 50 }),
        cand({ providerName: 'Rapido1', modelId: 'i2', score: 99 }),
        cand({ providerName: 'Rapido2', modelId: 'j', score: 40 }),
        cand({ providerName: 'Rapido3', modelId: 'k', score: 30 }),
        cand({ providerName: 'Probatorio', modelId: 'l', speedClass: 'probation', score: 100 }),
      ],
      { failedProvider: 'Caido', failedModel: 'a' }
    );
    expect(MAX_FREE_RETRY_CANDIDATES).toBe(3);
    expect(out.map((c) => c.providerName)).toEqual(['Rapido1', 'Rapido2', 'Rapido3']);
  });

  it('probatorio solo si no hay rápido confirmado; lento nunca', () => {
    const out = selectFreeRetryCandidates(
      [
        cand({ providerName: 'Probatorio', modelId: 'l', speedClass: 'probation' }),
        cand({ providerName: 'Lento', modelId: 'f', speedClass: 'isolated_slow' }),
      ],
      { failedProvider: 'Caido' }
    );
    expect(out.map((c) => c.providerName)).toEqual(['Probatorio']);
  });

  it('clasifica cuota/saturación/timeout/caído como salto a otro proveedor', () => {
    expect(classifyFreeRetryFailure('HTTP 429 rate limit', 429)).toMatchObject({ kind: 'cuota', jumpToOtherProvider: true });
    expect(classifyFreeRetryFailure('HTTP 503 overloaded', 503)).toMatchObject({ kind: 'saturacion', jumpToOtherProvider: true });
    expect(classifyFreeRetryFailure('Tiempo de espera agotado (timeout)')).toMatchObject({ kind: 'timeout', jumpToOtherProvider: true });
    expect(classifyFreeRetryFailure('ECONNREFUSED connection refused')).toMatchObject({ kind: 'proveedor_caido', jumpToOtherProvider: true });
    expect(classifyFreeRetryFailure('HTTP 400 bad request', 400).jumpToOtherProvider).toBe(false);
  });

  it('reporte dice cuáles probó y por qué; sin candidatos lo declara', () => {
    const report = formatFreeRetryReport([
      { providerName: 'Groq', modelId: 'a', reasonEs: 'cuota agotada (429), temporal [HTTP_429]' },
      { providerName: 'Gemini', modelId: 'b', reasonEs: 'proveedor saturado (503), temporal [HTTP_503]' },
    ]);
    expect(report).toContain('Reintento automático Fase 31');
    expect(report).toContain('Groq/a');
    expect(report).toContain('Gemini/b');
    expect(formatFreeRetryReport([])).toContain('no había otro modelo gratis confirmado');
  });
});

describe('Fase 31 · salto inmediato en ProviderRetryManager', () => {
  const httpError = (status: number, message: string) => {
    const err = new Error(`HTTP ${status} ${message}`) as Error & { status: number };
    err.status = status;
    return err;
  };

  it('429 no insiste en el mismo proveedor: salta al candidato gratis', async () => {
    const mgr = new ProviderRetryManager({ sleepFn: async () => undefined, randomFn: () => 0.5 });
    const calls: string[] = [];
    const out = await mgr.executeWithRetry({
      ownerUid: 'u1', projectId: 'p1', sessionId: 's1', executionId: 'e1', taskId: 't1',
      initialProvider: { providerId: 'Groq', modelId: 'a', capabilities: ['chat'], isFree: true },
      fallbackCandidates: [{ providerId: 'Gemini', modelId: 'b', capabilities: ['chat'], isFree: true }],
      freeModeOnly: true,
      invoke: async ({ provider }) => {
        calls.push(provider.providerId);
        if (provider.providerId === 'Groq') throw httpError(429, 'rate limit');
        return { text: 'ok' };
      },
    });
    expect(out.ok).toBe(true);
    expect(calls).toEqual(['Groq', 'Gemini']);
  });

  it('si todos caen, bloquea con reporte de probados y causas', async () => {
    const mgr = new ProviderRetryManager({ sleepFn: async () => undefined, randomFn: () => 0.5 });
    const out = await mgr.executeWithRetry({
      ownerUid: 'u1', projectId: 'p1', sessionId: 's1', executionId: 'e2', taskId: 't2',
      initialProvider: { providerId: 'Groq', modelId: 'a', capabilities: ['chat'], isFree: true },
      fallbackCandidates: [
        { providerId: 'Gemini', modelId: 'b', capabilities: ['chat'], isFree: true },
        { providerId: 'Cohere', modelId: 'c', capabilities: ['chat'], isFree: true },
      ],
      freeModeOnly: true,
      invoke: async ({ provider }) => {
        if (provider.providerId === 'Groq') throw httpError(429, 'rate limit');
        if (provider.providerId === 'Gemini') throw httpError(503, 'service unavailable overloaded');
        throw new Error('Tiempo de espera agotado (timeout)');
      },
    });
    expect(out.ok).toBe(false);
    expect(out.triedCandidates?.map((t) => t.providerName)).toEqual(['Groq', 'Gemini', 'Cohere']);
    expect(out.userMessage).toContain('Reintento automático Fase 31');
    expect(out.userMessage).toContain('Groq/a');
    expect(out.userMessage).toContain('Cohere/c');
  });

  it('UNLIMITED no bloquea por presupuesto compartido de reintentos (anti-bucle = tope por llamada)', async () => {
    const mgr = new ProviderRetryManager({
      sleepFn: async () => undefined,
      randomFn: () => 0.5,
      policy: { maxRetriesPerExecution: 0, maxRetriesPerTask: 0 },
    });
    const out = await mgr.executeWithRetry({
      ownerUid: 'u1', projectId: 'p1', sessionId: 's1', executionId: 'e3', taskId: 't3',
      budgetMode: 'UNLIMITED',
      initialProvider: { providerId: 'Groq', modelId: 'a', capabilities: ['chat'], isFree: true },
      fallbackCandidates: [{ providerId: 'Gemini', modelId: 'b', capabilities: ['chat'], isFree: true }],
      freeModeOnly: true,
      invoke: async ({ provider }) => {
        if (provider.providerId === 'Groq') throw httpError(503, 'overloaded');
        return { text: 'ok' };
      },
    });
    expect(out.ok).toBe(true);
    expect(out.providerId).toBe('Gemini');
  });
});

describe('Fase 31 · clasificación manual en servidor y cableado', () => {
  it('Gratis/Paga/Inválido persisten en servidor por dueño', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-f31-'));
    try {
      const tracker = new UsageTracker(dir);
      tracker.setModelPricingClass('Groq', 'm1', 'paga', 'u1');
      tracker.setModelPricingClass('Gemini', 'm2', 'gratis', 'u1');
      const reloaded = new UsageTracker(dir);
      expect(reloaded.getModelPricingClass('Groq', 'm1', 'u1')).toBe('paga');
      expect(reloaded.getModelPricingClass('Gemini', 'm2', 'u1')).toBe('gratis');
      expect(reloaded.getModelPricingClass('Groq', 'm1', 'otro')).toBeNull();
      reloaded.setModelPricingClass('Groq', 'm1', null, 'u1');
      expect(new UsageTracker(dir).getModelPricingClass('Groq', 'm1', 'u1')).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('router, puente, registro y orquestador usan la política única sin rutas nuevas', () => {
    expect(read('server/router.ts')).toContain('selectFreeRetryCandidates');
    expect(read('server/providerExecutionBridge.ts')).toContain('selectFreeRetryCandidates');
    expect(read('server/providers/registryAsk.ts')).toContain('selectFreeRetryCandidates');
    expect(read('server/autonomous/multiAgentCoordinator.ts')).toContain('selectFreeRetryCandidates');
    expect(read('server/routes/studio.ts')).toContain('pricingClass');
    expect(read('src/components/ProvidersTab.tsx')).toContain('pricingClass');
    const orch = read('server/orchestrator/globalOrchestratorRunStream.ts');
    expect(orch).toContain('freeRetryExhausted');
    expect(orch).not.toContain('allowProviderFallback: false,\n                      candidateOrder: [heartbeat.candidate]');
  });
});
