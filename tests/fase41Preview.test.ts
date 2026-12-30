import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  forwardPreviewApiRequest,
  isPreviewIdempotentMethod,
  previewProxyFailureIsRetryable,
  type PreviewProxyDeps,
} from '../server/capabilities/previewApiProxy.ts';
import { buildPreviewBridgeScript } from '../server/routes/liveStudio.ts';

/**
 * Fase 41 · Preview que no muere: si el backend aislado cambia de puerto o
 * se reinicia, el proxy de MINATO se reconecta solo (reintentos con aborto
 * corto, puerto re-resuelto) y el puente reintenta lecturas; el 504 ya no
 * queda pegado. Un POST jamás se repite tras reset/timeout.
 */

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) => new Promise<void>((resolve) => s.close(() => resolve()))
    )
  );
});

function listen(server: http.Server): Promise<number> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as { port: number }).port);
    });
  });
}

async function deadPort(): Promise<number> {
  const srv = http.createServer();
  const port = await listen(srv);
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  servers.splice(servers.indexOf(srv), 1);
  return port;
}

interface Harness {
  url: string;
  attempts: () => number;
}

async function harness(
  deps: PreviewProxyDeps,
  options: Parameters<typeof forwardPreviewApiRequest>[3] = {}
): Promise<Harness> {
  let attempts = 0;
  const server = http.createServer((req, res) => {
    void forwardPreviewApiRequest(
      {
        method: req.method || 'GET',
        upstreamPath: req.url || '/api/x',
        headers: {},
        body: req,
      },
      res,
      deps,
      {
        totalBudgetMs: 4_000,
        idempotentAttemptTimeoutMs: 300,
        writeAttemptTimeoutMs: 300,
        retryDelayMs: 30,
        portPollMs: 20,
        ...options,
      }
    ).then((r) => {
      attempts = r.attempts;
    });
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, attempts: () => attempts };
}

describe('Fase 41 · política de reintento', () => {
  it('solo GET/HEAD/OPTIONS son lecturas reintentables tras reset/timeout', () => {
    expect(isPreviewIdempotentMethod('GET')).toBe(true);
    expect(isPreviewIdempotentMethod('post')).toBe(false);
    expect(previewProxyFailureIsRetryable('GET', 'ECONNRESET', false)).toBe(true);
    expect(previewProxyFailureIsRetryable('GET', '', true)).toBe(true);
    expect(previewProxyFailureIsRetryable('POST', 'ECONNRESET', false)).toBe(false);
    expect(previewProxyFailureIsRetryable('POST', '', true)).toBe(false);
    // Nadie escuchaba: no se procesó, seguro reintentar cualquier método.
    expect(previewProxyFailureIsRetryable('POST', 'ECONNREFUSED', false)).toBe(true);
  });
});

describe('Fase 41 · proxy que se reconecta solo', () => {
  it('backend cambia de puerto: el reintento va al puerto nuevo sin refrescar', async () => {
    const backend = http.createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, desde: 'puerto-nuevo' }));
    });
    const newPort = await listen(backend);
    const oldPort = await deadPort();
    let calls = 0;
    const h = await harness({
      // Primer intento: puerto viejo muerto. Luego: puerto nuevo.
      getPort: () => (++calls === 1 ? oldPort : newPort),
      getState: () => 'running',
      getCause: () => null,
    });
    const res = await fetch(`${h.url}/api/notes`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, desde: 'puerto-nuevo' });
    expect(h.attempts()).toBeGreaterThanOrEqual(2);
  });

  it('backend arrancando: espera el puerto en vez de 503 inmediato', async () => {
    const backend = http.createServer((_req, res) => res.end('listo'));
    const port = await listen(backend);
    let ready = false;
    setTimeout(() => {
      ready = true;
    }, 150);
    const h = await harness({
      getPort: () => (ready ? port : null),
      getState: () => (ready ? 'running' : 'starting'),
      getCause: () => null,
    });
    const res = await fetch(`${h.url}/api/notes`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('listo');
  });

  it('backend detenido: 503 honesto sin esperar ni fingir', async () => {
    const h = await harness({
      getPort: () => null,
      getState: () => 'stopped',
      getCause: () => null,
    });
    const res = await fetch(`${h.url}/api/notes`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { retryable?: boolean; error?: string };
    expect(body.retryable).toBe(false);
    expect(body.error).toContain('Backend detenido');
  });

  it('lectura colgada: aborto corto, reintenta y responde del puerto nuevo', async () => {
    const hanging = http.createServer(() => {
      /* nunca responde: simula el puerto viejo colgado */
    });
    const hangPort = await listen(hanging);
    const backend = http.createServer((_req, res) => res.end('vivo'));
    const newPort = await listen(backend);
    let calls = 0;
    const started = Date.now();
    const h = await harness({
      getPort: () => (++calls === 1 ? hangPort : newPort),
      getState: () => 'running',
      getCause: () => null,
    });
    const res = await fetch(`${h.url}/api/notes`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('vivo');
    // Aborto corto (300 ms en la prueba), no los 15 s pegados de antes.
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('POST con puerto muerto se reenvía al nuevo con su cuerpo intacto', async () => {
    let received = '';
    const backend = http.createServer((req, res) => {
      req.on('data', (c) => (received += c));
      req.on('end', () => res.end('creado'));
    });
    const newPort = await listen(backend);
    const oldPort = await deadPort();
    let calls = 0;
    const h = await harness({
      getPort: () => (++calls === 1 ? oldPort : newPort),
      getState: () => 'running',
      getCause: () => null,
    });
    const res = await fetch(`${h.url}/api/expenses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ monto: 25.5 }),
    });
    expect(res.status).toBe(200);
    expect(received).toBe(JSON.stringify({ monto: 25.5 }));
  });

  it('POST colgado no se repite: 504 declarado no reintentable', async () => {
    let hits = 0;
    const hanging = http.createServer(() => {
      hits += 1;
    });
    const port = await listen(hanging);
    const h = await harness({
      getPort: () => port,
      getState: () => 'running',
      getCause: () => null,
    });
    const res = await fetch(`${h.url}/api/expenses`, {
      method: 'POST',
      body: '{}',
    });
    expect(res.status).toBe(504);
    expect(hits).toBe(1);
    expect(res.headers.get('x-minato-preview-retryable')).toBeNull();
    const body = (await res.json()) as { retryable?: boolean };
    expect(body.retryable).toBe(false);
  });

  it('504 de lectura declara reintentable para el puente', async () => {
    const hanging = http.createServer(() => {});
    const port = await listen(hanging);
    const h = await harness(
      {
        getPort: () => port,
        getState: () => 'running',
        getCause: () => null,
      },
      { maxAttempts: 2 }
    );
    const res = await fetch(`${h.url}/api/notes`);
    expect(res.status).toBe(504);
    expect(res.headers.get('x-minato-preview-retryable')).toBe('1');
    const body = (await res.json()) as { retryable?: boolean };
    expect(body.retryable).toBe(true);
  });
});

describe('Fase 41 · puente de preview', () => {
  it('el puente reintenta lecturas ante 502/503/504 reintentable, nunca POST', () => {
    const script = buildPreviewBridgeScript('nonce', '/live-preview/p/TOKEN/');
    expect(script).toContain('minatoPreviewRetry');
    expect(script).toContain('x-minato-preview-retryable');
    expect(script).toContain("method !== 'GET' && method !== 'HEAD'");
    expect(script).toContain('res.status === 504');
  });
});
