import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalBridgeAgentRouter, LocalLmBridgeManager } from '../server/localBridge.ts';
import { createAgentRouter } from '../server/routes/agent.ts';
import { createAutonomousRouter } from '../server/routes/autonomous.ts';
import { createChatAndFilesRouter } from '../server/routes/chat.ts';
import { createEngineeringRouter } from '../server/routes/engineering.ts';
import { createGlobalChatRouter } from '../server/routes/globalChat.ts';
import { createIntelligenceRouter } from '../server/routes/intelligence.ts';
import { createKnowledgeRouter } from '../server/routes/knowledge.ts';
import { createLiveStudioRouter } from '../server/routes/liveStudio.ts';
import { createMcpRouter } from '../server/routes/mcp.ts';
import { createMediaRouter } from '../server/routes/media.ts';
import {
  createCredentialsRouter,
  createProvidersRouter,
  createVaultRouter,
} from '../server/routes/providers.ts';
import { createReposRouter } from '../server/routes/repos.ts';
import { createResearchRouter } from '../server/routes/research.ts';
import { createStudioRouter } from '../server/routes/studio.ts';
import { createWorkspaceRouter } from '../server/routes/workspace.ts';
import { createZkVaultRouter } from '../server/routes/zkVault.ts';
import { issueSessionToken, requireApiSession } from '../server/security.ts';

/**
 * Matriz de aislamiento por router (Fase 3, 2026-12-27).
 *
 * Monta los routers REALES con los mismos prefijos que server.ts, detrás del
 * mismo requireApiSession global, con dependencias stub (las fábricas solo
 * registran handlers; ningún handler llega a ejecutarse en los casos 401/403
 * porque el middleware corta antes). Para cada router verifica:
 *   1. sin sesión -> 401
 *   2. sesión de Alice reclamando ownerUid de Bob (cabecera) -> 403
 *   3. sesión de Alice reclamando ownerUid de Bob (query) -> 403
 * El aislamiento dentro de cada handler (datos de otro usuario) lo cubren
 * las suites específicas existentes (agentAuditIsolation,
 * engineeringIsolation, m001Phase2/3, globalChatProjectIsolation, etc.).
 * El inventario completo y su clasificación viven en docs/ROUTE-INVENTORY.md,
 * regenerado por scripts/route-inventory.mjs.
 */

// Stub universal: cualquier propiedad/llamada devuelve el mismo stub.
const stub: never = new Proxy(function () {}, {
  get: (_t, p) => (p === Symbol.toPrimitive ? () => '' : stub),
  apply: () => stub,
  construct: () => stub,
}) as never;

// Prefijo de montaje -> ruta representativa (debe existir en el inventario).
const MATRIX: Array<{ router: string; method: string; path: string }> = [
  { router: 'agent', method: 'GET', path: '/api/agent/audit' },
  { router: 'autonomous', method: 'GET', path: '/api/autonomous/tools/readiness' },
  { router: 'chat', method: 'GET', path: '/api/conversations' },
  { router: 'credentials', method: 'GET', path: '/api/credentials/status' },
  { router: 'engineering', method: 'GET', path: '/api/engineering/overview' },
  { router: 'globalChat', method: 'GET', path: '/api/agents' },
  { router: 'intelligence', method: 'GET', path: '/api/intelligence/logs' },
  { router: 'knowledge', method: 'GET', path: '/api/knowledge/sources' },
  { router: 'liveStudio', method: 'GET', path: '/api/live-studio/state' },
  { router: 'mcp', method: 'GET', path: '/api/mcp/servers' },
  { router: 'media', method: 'GET', path: '/api/media' },
  { router: 'providers', method: 'GET', path: '/api/providers' },
  { router: 'providers/local-bridge', method: 'GET', path: '/api/providers/local-bridge/status' },
  { router: 'repos', method: 'GET', path: '/api/repos' },
  { router: 'research', method: 'GET', path: '/api/research/engines' },
  { router: 'studio', method: 'GET', path: '/api/studio/usage' },
  { router: 'vault', method: 'GET', path: '/api/vault/status' },
  { router: 'workspace', method: 'GET', path: '/api/workspace/projects' },
  { router: 'zkVault', method: 'GET', path: '/api/vault/zk/status' },
];

function buildMatrixApp() {
  const app = express();
  app.use(express.json());
  // Puente local: token Bearer propio, antes del middleware global (como server.ts).
  app.use('/api/local-bridge/agent', createLocalBridgeAgentRouter(new LocalLmBridgeManager()));
  app.use('/api', requireApiSession);
  app.use('/api/credentials', createCredentialsRouter(stub));
  app.use('/api/vault/zk', createZkVaultRouter(stub, stub));
  app.use('/api/vault', createVaultRouter(stub));
  app.use('/api/providers', createProvidersRouter(stub, stub, stub, stub));
  app.use('/api', createWorkspaceRouter(stub, stub, stub));
  app.use('/api/agent', createAgentRouter(stub, stub, stub, stub));
  app.use('/api', createGlobalChatRouter(stub, stub, stub, stub, stub, stub, stub));
  app.use('/api/autonomous', createAutonomousRouter(stub));
  app.use('/api/media', createMediaRouter(stub, stub, stub));
  app.use('/api/repos', createReposRouter(stub, stub));
  app.use('/api/live-studio', createLiveStudioRouter(stub, stub, stub, stub));
  app.use('/api/intelligence', createIntelligenceRouter(stub));
  app.use('/api/engineering', createEngineeringRouter(stub));
  app.use('/api/research', createResearchRouter(stub, stub, stub, stub));
  app.use('/api/knowledge', createKnowledgeRouter(stub, stub));
  app.use('/api/mcp', createMcpRouter(stub));
  app.use('/api', createStudioRouter(stub, stub, stub, stub, stub, stub));
  app.use(
    '/api',
    createChatAndFilesRouter(stub, stub, stub, stub, stub, stub, stub, stub)
  );
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }));
  return app;
}

describe('Fase 3 — Matriz de aislamiento por router', () => {
  let server: http.Server;
  let base: string;
  const alice = issueSessionToken('workspace', { uid: 'alice-matrix' });

  beforeAll(async () => {
    server = http.createServer(buildMatrixApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('el inventario versionado no tiene rutas SIN CLASIFICAR ni mutantes públicas sin documentar', () => {
    const inventory = fs.readFileSync(
      path.join(process.cwd(), 'docs', 'ROUTE-INVENTORY.md'),
      'utf8'
    );
    expect(inventory).not.toContain('SIN CLASIFICAR');
    // Las únicas mutantes públicas documentadas son las de autenticación.
    const publicMutating = [...inventory.matchAll(/^\| (POST|PUT|PATCH|DELETE) \| `([^`]+)` \| pública \|/gm)].map(
      (m) => `${m[1]} ${m[2]}`
    );
    expect(publicMutating.sort()).toEqual([
      'POST /api/auth/firebase',
      'POST /api/auth/logout',
      'POST /api/auth/session',
    ]);
    // Cada ruta representativa de la matriz existe en el inventario.
    for (const row of MATRIX) {
      expect(inventory, row.path).toContain(`| ${row.method} | \`${row.path}\` | autenticada |`);
    }
  });

  it.each(MATRIX)('$router: sin sesión -> 401', async ({ method, path: p }) => {
    const res = await fetch(`${base}${p}`, { method });
    expect(res.status).toBe(401);
  });

  it.each(MATRIX)(
    '$router: identidad falsificada por cabecera -> 403',
    async ({ method, path: p }) => {
      const res = await fetch(`${base}${p}`, {
        method,
        headers: {
          Authorization: `Bearer ${alice.token}`,
          'X-Minato-Uid': 'bob-matrix',
        },
      });
      expect(res.status).toBe(403);
    }
  );

  it.each(MATRIX)(
    '$router: identidad falsificada por query ownerUid -> 403',
    async ({ method, path: p }) => {
      const res = await fetch(`${base}${p}?ownerUid=bob-matrix`, {
        method,
        headers: { Authorization: `Bearer ${alice.token}` },
      });
      expect(res.status).toBe(403);
    }
  );

  it('puente local: sin token Bearer -> 401 y con token falso -> 401', async () => {
    const noToken = await fetch(`${base}/api/local-bridge/agent/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(noToken.status).toBe(401);
    const fake = await fetch(`${base}/api/local-bridge/agent/poll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-falso',
      },
      body: '{}',
    });
    expect(fake.status).toBe(401);
  });

  it('sesión local sin UID reclamando otro ownerUid -> 403', async () => {
    const local = issueSessionToken('workspace');
    const res = await fetch(`${base}/api/workspace/projects`, {
      headers: {
        Authorization: `Bearer ${local.token}`,
        'X-Minato-Uid': 'bob-matrix',
      },
    });
    expect(res.status).toBe(403);
  });
});
