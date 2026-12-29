import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderRegistry } from '../server/providers.ts';
import { classifySubstituteCause } from '../server/providers/substituteCause.ts';
import { UsageTracker } from '../server/usageTracker.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Groq falso: el modelo pedido falla con `failStatus/failDetail`; el sustituto responde OK. */
function stubGroq(failStatus: number, failDetail: string) {
  globalThis.fetch = vi.fn(async (_url: unknown, init?: { body?: string }) => {
    const model = JSON.parse(String(init?.body || '{}')).model as string;
    if (model === 'modelo-pedido') {
      return jsonResponse(failStatus, { error: { message: failDetail } });
    }
    return jsonResponse(200, {
      choices: [{ message: { content: 'OK' } }],
      usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
    });
  }) as typeof globalThis.fetch;
}

async function testGroq(tracker: UsageTracker) {
  const registry = new ProviderRegistry(tracker);
  return registry.testConnection('Groq', {
    type: 'openai_compatible',
    url: 'https://api.groq.com/openai/v1',
    model: 'modelo-pedido',
    key: 'clave-de-prueba',
  });
}

describe('Fase 19.5 · El sustituto dice por qué', () => {
  it('clasifica causa y recomendación: cuota temporal vs no existe', () => {
    const cuota = classifySubstituteCause('m1', 'HTTP 429 RESOURCE_EXHAUSTED quota', 429);
    expect(cuota.kind).toBe('cuota');
    expect(cuota.markInvalid).toBe(false);
    expect(cuota.recommendationEs).toContain('no lo marques Inválido');
    const muerto = classifySubstituteCause('m2', 'models/m2 is not found for API version v1beta');
    expect(muerto.kind).toBe('no_existe');
    expect(muerto.markInvalid).toBe(true);
    expect(muerto.recommendationEs).toContain('Márcalo Inválido');
    expect(classifySubstituteCause('m3', 'gone', 410).kind).toBe('retirado');
    expect(classifySubstituteCause('m4', 'invalid_model', 400).kind).toBe('modelo_invalido');
    expect(classifySubstituteCause('m5', 'high demand', 503).kind).toBe('saturacion');
    expect(classifySubstituteCause('m6', 'Tiempo de espera agotado en Gemini (38s).').kind).toBe('timeout');
  });

  it('sustituto por 404: causa no_existe, fallo registrado, latencia solo del sustituto', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase195-'));
    try {
      const tracker = new UsageTracker(dir);
      stubGroq(404, 'model_not_found: modelo-pedido does not exist');
      const res = await testGroq(tracker);
      expect(res.resolvedModel).not.toBe('modelo-pedido');
      expect(res.requestedModel).toBe('modelo-pedido');
      expect(res.substituteCause?.kind).toBe('no_existe');
      expect(res.substituteCause?.labelEs).toContain('ya no existe');
      expect(res.substituteCause?.markInvalid).toBe(true);

      const byModel = tracker.getSummarySnapshot([], undefined).byModel;
      const pedido = byModel.find((m) => m.modelId === 'modelo-pedido');
      const sustituto = byModel.find((m) => m.modelId === res.resolvedModel);
      // El fallo del pedido quedó registrado…
      expect(pedido?.errors).toBe(1);
      // …y la latencia medida no se le atribuye.
      expect(pedido?.lastLatencyMs || 0).toBe(0);
      expect(sustituto?.errors).toBe(0);
      expect(sustituto?.requests).toBe(1);

      // Segunda prueba igual: el auto-Inválido (Fase 19) ahora sí se alimenta.
      stubGroq(404, 'model_not_found: modelo-pedido does not exist');
      await testGroq(tracker);
      expect(tracker.getIsolation('Groq', 'modelo-pedido')).not.toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sustituto por cuota 429: causa temporal, no marcar Inválido', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase195-'));
    try {
      const tracker = new UsageTracker(dir);
      stubGroq(429, 'rate limit exceeded: tokens per minute');
      const res = await testGroq(tracker);
      expect(res.resolvedModel).not.toBe('modelo-pedido');
      expect(res.substituteCause?.kind).toBe('cuota');
      expect(res.substituteCause?.labelEs).toContain('temporal');
      expect(res.substituteCause?.markInvalid).toBe(false);
      const pedido = tracker
        .getSummarySnapshot([], undefined)
        .byModel.find((m) => m.modelId === 'modelo-pedido');
      expect(pedido?.errors).toBe(1);
      expect(pedido?.lastLatencyMs || 0).toBe(0);
      expect(tracker.getIsolation('Groq', 'modelo-pedido')).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('UI y ruta: diálogo con nombre, causa y recomendación; latencia solo del que respondió', () => {
    const ui = fs.readFileSync(path.join(process.cwd(), 'src/components/ProvidersTab.tsx'), 'utf8');
    expect(ui).toContain('cause.recommendationEs');
    expect(ui).toContain('const measured = [data.resolvedModel || model.trim()]');
    const route = fs.readFileSync(path.join(process.cwd(), 'server/routes/providers.ts'), 'utf8');
    expect(route).toContain('substituteCause.labelEs');
    expect(route).toContain('substituteCause.recommendationEs');
  });
});
