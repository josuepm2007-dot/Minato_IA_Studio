import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  forwardPreviewApiRequest,
  type PreviewProxyDeps,
} from '../server/capabilities/previewApiProxy.ts';
import { previewBackendRunner } from '../server/capabilities/previewBackendRunner.ts';
import { buildDoctorReport } from '../shared/doctorExecution.ts';

/**
 * Fase 63 · Preview que arranca sola.
 *
 * Antes: si el backend aislado estaba detenido (expiración por inactividad,
 * caída, MINATO reiniciado), el proxy respondía 503 «Inicia el backend
 * desde Live Studio» y la preview quedaba muerta hasta refrescar/arrancar
 * a mano. El Doctor además avisaba «preview detenido» como problema.
 *
 * Ahora la primera llamada a la API de la preview arranca el backend solo
 * (una sola vez aunque lleguen varias a la vez), reintenta la petición sin
 * refrescar, y si no puede arrancar lo dice con la causa. Tras un fallo de
 * autoarranque hay enfriamiento declarado para no martillar procesos que
 * caen en bucle; el arranque manual lo salta.
 */

const servers: http.Server[] = [];
const tempDirs: string[] = [];
const started: Array<{ ownerUid: string; projectPath: string }> = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) => new Promise<void>((resolve) => s.close(() => resolve()))
    )
  );
  for (const b of started.splice(0)) {
    await previewBackendRunner.stop(b.ownerUid, b.projectPath).catch(() => undefined);
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function listen(server: http.Server): Promise<number> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as { port: number }).port);
    });
  });
}

async function harness(deps: PreviewProxyDeps): Promise<string> {
  const server = http.createServer((req, res) => {
    void forwardPreviewApiRequest(
      { method: req.method || 'GET', upstreamPath: req.url || '/api/x', headers: {}, body: req },
      res,
      deps,
      {
        totalBudgetMs: 4_000,
        idempotentAttemptTimeoutMs: 300,
        writeAttemptTimeoutMs: 300,
        retryDelayMs: 30,
        portPollMs: 20,
      }
    );
  });
  const port = await listen(server);
  return `http://127.0.0.1:${port}`;
}

function makeProject(serverJs: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase63-'));
  tempDirs.push(dir);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'fase63', type: 'module', dependencies: {} })
  );
  fs.writeFileSync(path.join(dir, 'server.js'), serverJs);
  return dir;
}

const OK_BACKEND = `
import http from 'node:http';
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, path: req.url }));
}).listen(Number(process.env.PORT), '127.0.0.1');
`;

describe('Fase 63 · proxy que arranca el backend solo', () => {
  it('backend detenido: la primera llamada lo arranca y responde sin refrescar', async () => {
    const backend = http.createServer((_req, res) => res.end('vivo'));
    const backendPort = await listen(backend);
    let state = 'stopped';
    let ensureCalls = 0;
    const url = await harness({
      getPort: () => (state === 'running' ? backendPort : null),
      getState: () => state,
      getCause: () => null,
      ensureStarted: async () => {
        ensureCalls += 1;
        state = 'running';
        return { state, port: backendPort };
      },
    });
    const res = await fetch(`${url}/api/notes`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('vivo');
    expect(ensureCalls).toBe(1);
  });

  it('autoarranque imposible (bloqueado): 503 honesto con la causa, no reintentable', async () => {
    let ensureCalls = 0;
    const url = await harness({
      getPort: () => null,
      getState: () => 'stopped',
      getCause: () => null,
      ensureStarted: async () => {
        ensureCalls += 1;
        return {
          state: 'blocked',
          error: 'El proyecto no contiene un punto de entrada de servidor compatible.',
        };
      },
    });
    const res = await fetch(`${url}/api/notes`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error?: string; retryable?: boolean };
    expect(body.error).toContain('punto de entrada');
    expect(body.retryable).toBe(false);
    expect(ensureCalls).toBe(1);
  });

  it('autoarranque que cae (error): 503 con causa y reintentable declarado', async () => {
    const url = await harness({
      getPort: () => null,
      getState: () => 'error',
      getCause: () => 'server.js:3 boom-init',
      ensureStarted: async () => ({ state: 'error', error: 'server.js:3 boom-init' }),
    });
    const res = await fetch(`${url}/api/notes`);
    expect(res.status).toBe(503);
    expect(res.headers.get('x-minato-preview-retryable')).toBe('1');
    const body = (await res.json()) as { error?: string; retryable?: boolean };
    expect(body.error).toContain('boom-init');
    expect(body.retryable).toBe(true);
  });

  it('backend que muere a mitad: POST rechazado se reenvía tras autoarrancar, cuerpo intacto', async () => {
    let received = '';
    const backend = http.createServer((req, res) => {
      req.on('data', (c) => (received += c));
      req.on('end', () => res.end('creado'));
    });
    const newPort = await listen(backend);
    const dead = http.createServer();
    const deadPort = await listen(dead);
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    servers.splice(servers.indexOf(dead), 1);

    let state = 'running';
    let port: number | null = deadPort;
    let ensureCalls = 0;
    const url = await harness({
      getPort: () => port,
      getState: () => state,
      getCause: () => null,
      ensureStarted: async () => {
        ensureCalls += 1;
        state = 'running';
        port = newPort;
        return { state, port: newPort };
      },
    });
    const res = await fetch(`${url}/api/expenses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ monto: 10 }),
    });
    expect(res.status).toBe(200);
    expect(received).toBe(JSON.stringify({ monto: 10 }));
    expect(ensureCalls).toBe(1);
  });
});

describe('Fase 63 · runner ensureStarted real', () => {
  it('tres autoarranques a la vez comparten un solo proceso; tras detener, vuelve a arrancar', async () => {
    const dir = makeProject(OK_BACKEND);
    started.push({ ownerUid: 'owner-63', projectPath: dir });
    const [a, b, c] = await Promise.all([
      previewBackendRunner.ensureStarted('owner-63', dir),
      previewBackendRunner.ensureStarted('owner-63', dir),
      previewBackendRunner.ensureStarted('owner-63', dir),
    ]);
    expect(a.state).toBe('running');
    expect(b.port).toBe(a.port);
    expect(c.port).toBe(a.port);
    expect(b.pid).toBe(a.pid);

    await previewBackendRunner.stop('owner-63', dir);
    expect(previewBackendRunner.getStatus('owner-63', dir).state).toBe('stopped');
    const again = await previewBackendRunner.ensureStarted('owner-63', dir);
    expect(again.state).toBe('running');
    expect(again.port).toBeDefined();
  });

  it('backend que cae al arrancar: enfriamiento sin re-spawn; arranque manual lo salta', async () => {
    let spawns = 0;
    const counter = http.createServer((_req, res) => {
      spawns += 1;
      res.end('ok');
    });
    const counterPort = await listen(counter);
    const dir = makeProject(`
import http from 'node:http';
http.createServer(() => {});
await fetch('http://127.0.0.1:${counterPort}/intento').catch(() => null);
console.error('boom-init');
process.exit(2);
`);
    started.push({ ownerUid: 'owner-63', projectPath: dir });
    const first = await previewBackendRunner.ensureStarted('owner-63', dir);
    expect(first.state).toBe('error');
    expect(spawns).toBe(1);
    const second = await previewBackendRunner.ensureStarted('owner-63', dir);
    expect(second.state).toBe('error');
    expect(second.error).toContain('enfriamiento');
    // En enfriamiento: no se volvió a ejecutar el proceso que cae en bucle.
    expect(spawns).toBe(1);
    // El arranque manual sí reintenta al instante (Josué pudo arreglar el código).
    const manual = await previewBackendRunner.start('owner-63', dir);
    expect(manual.state).toBe('error');
    expect(spawns).toBe(2);
  });
});

describe('Fase 63 · Doctor', () => {
  it('backend detenido ya no es aviso: arranca solo al llamar la API de la preview', () => {
    const report = buildDoctorReport({
      generatedAt: new Date().toISOString(),
      providers: [{ name: 'Groq', model: 'm', enabled: true, configured: true, pricingClass: 'gratis' }],
      vault: { zkApplicable: false, operational: true, backupKeysCount: 0 },
      preview: { state: 'stopped' },
    });
    const check = report.checks.find((c) => c.id === 'preview.backend');
    expect(check?.status).toBe('ok');
    expect(check?.detail).toContain('arranca solo');
  });
});
