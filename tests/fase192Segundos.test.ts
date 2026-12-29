import { describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createProvidersRouter } from '../server/routes/providers.ts';
import { speedBadge } from '../src/utils/modelBadges.ts';

async function postTest(testConnection: () => Promise<unknown>) {
  const app = express();
  app.use(express.json());
  const fake = { getLocalBridge: () => null, testConnection } as never;
  app.use('/api/providers', createProvidersRouter(fake));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/providers/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Groq', type: 'auto', url: 'https://api.groq.com/openai/v1', model: 'allam-2-7b', key: 'x' }),
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  } finally {
    server.close();
  }
}

describe('Fase 19.2 · Segundos siempre en velocidad', () => {
  it('fallo de probar conexión devuelve segundos y causa, sin clasificar', async () => {
    const err = new Error('API key not valid') as Error & { latencyMs: number; testedModel: string };
    err.latencyMs = 2_340;
    err.testedModel = 'allam-2-7b';
    const { status, body } = await postTest(async () => { throw err; });
    expect(status).toBe(400);
    expect(body.latencyMs).toBe(2_340);
    expect(body.testedModel).toBe('allam-2-7b');
    expect(String(body.error)).toContain('Falló tras 2.3s: API key not valid');
    expect(body.speedLabel).toBeUndefined();
  });

  it('éxito con sustituto devuelve segundos del tiempo total y modelo resuelto', async () => {
    const { status, body } = await postTest(async () => ({ response: 'OK', resolvedModel: 'openai/gpt-oss-120b', latencyMs: 5_200 }));
    expect(status).toBe(200);
    expect(body.latencyMs).toBe(5_200);
    expect(body.resolvedModel).toBe('openai/gpt-oss-120b');
    expect(String(body.message)).toContain('Velocidad medida: 5.2s · Regular');
  });

  it('insignia nunca sin segundos ni inventados', () => {
    expect(speedBadge({ avgLatencyMs: 1_500, samples: 2 }).label).toBe('Rápido · 1.5s');
    expect(speedBadge({ avgLatencyMs: 4_400, samples: 1 }).label).toBe('Regular · 4.4s');
    expect(speedBadge({ avgLatencyMs: 9_000, samples: 1 }).label).toBe('Lento · 9.0s');
    expect(speedBadge({}).label).toBe('Sin medir');
    expect(speedBadge({ manualOverride: 'rapido' }).label).toBe('Rápido (manual)');
    // Fase 19.3: con medición manda la medición, sin (manual).
    expect(speedBadge({ manualOverride: 'rapido', avgLatencyMs: 1_500, samples: 1 }).label).toBe('Rápido · 1.5s');
    expect(speedBadge({ lastTestFailedMs: 2_340 }).label).toBe('Falló · 2.3s');
  });
});
