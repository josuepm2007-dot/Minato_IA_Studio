import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import {
  extractStaticGetRoutes,
  runHttpTestsStage,
} from '../server/engineering/coordination/stageValidators.ts';
import { selectAutonomousTeam } from '../server/orchestrator/autonomousDirector.ts';
import { buildSharedRunPlan } from '../server/orchestrator/sharedRunPlan.ts';

function tmpProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fase142-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
  return dir;
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(300);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => resolve(false));
  });
}

const workspaceFiles = [
  'backend/src/index.ts',
  'backend/src/routes/tasks.ts',
  'src/App.tsx',
  'src/components/TasksView.tsx',
  'package.json',
];

function select(instruction: string, extra: Record<string, unknown> = {}) {
  return selectAutonomousTeam({
    allAgents: createInitialEngineeringAgents(),
    instruction,
    allowWorkspaceWrite: true,
    coordinationMode: 'auto',
    selectionScope: 'catalog',
    incrementalMode: true,
    incrementalScope: 'single_file',
    affectedFiles: [],
    workspaceFiles,
    hasExistingProject: true,
    ...extra,
  } as Parameters<typeof selectAutonomousTeam>[0]);
}

describe('Fase 14.2 · reclutamiento front+back también en reparación', () => {
  // Frase exacta que Josué pegó en la prueba real del 2026-12-28 14:05.
  const fraseExacta =
    'Conecta el buscador de TaskFlow con el backend: el frontend debe pedir las tareas usando el parámetro ?search= del endpoint de tareas cuando el usuario escribe en el buscador, y el backend debe verificar que el filtro por título funciona. Mantén los filtros de prioridad y categoría como están y no dupliques código existente.';

  it('la frase exacta en modo reparación recluta Backend + Frontend con dueños separados', () => {
    const selection = select(fraseExacta, {
      affectedFiles: ['backend/src/routes/tasks.ts', 'src/components/TasksView.tsx'],
    });
    expect(selection.analysis.requestKind).toBe('bugfix_build');
    expect(selection.analysis.crossLayerFeature).toBe(true);
    const roles = selection.selectedAgents.map((a) => a.specializedRole || a.role);
    expect(roles).toContain('backend_developer');
    expect(roles).toContain('frontend_developer');
    expect(selection.selectedAgents).toHaveLength(2);
    const plan = buildSharedRunPlan({
      runId: 'run-142',
      objective: fraseExacta,
      members: selection.memberPlans,
    });
    const backendTask = plan.tasks.find((t) =>
      t.ownedPaths.some((p) => p.startsWith('backend/'))
    );
    const frontendTask = plan.tasks.find((t) =>
      t.ownedPaths.some((p) => p.startsWith('src/components/') || p.startsWith('frontend/'))
    );
    expect(backendTask).toBeDefined();
    expect(frontendTask).toBeDefined();
    expect(backendTask?.agentId).not.toBe(frontendTask?.agentId);
    expect(
      frontendTask?.ownedPaths.some((p) => p.startsWith('backend/'))
    ).toBe(false);
  });

  it('reparación solo-backend sigue con 1 agente', () => {
    const selection = select(
      'Corrige el endpoint de tareas del backend para filtrar por título con parámetro search; no toques el frontend.',
      { affectedFiles: ['backend/src/routes/tasks.ts'] }
    );
    expect(selection.analysis.crossLayerFeature).toBe(false);
    expect(selection.selectedAgents).toHaveLength(1);
    expect(selection.selectedAgents[0].specializedRole).toBe('backend_developer');
  });

  it('reparación solo-frontend sigue con 1 agente', () => {
    const selection = select(
      'Corrige el buscador del frontend para que no duplique tareas; no toques el backend ni el endpoint.',
      { affectedFiles: ['src/components/TasksView.tsx'] }
    );
    expect(selection.analysis.crossLayerFeature).toBe(false);
    expect(selection.selectedAgents).toHaveLength(1);
    expect(selection.selectedAgents[0].specializedRole).toBe('frontend_developer');
  });

  it('una pregunta de conexión sin trabajo sobre el proyecto no recluta constructores', () => {
    const selection = select(
      '¿Cómo se conecta el frontend con el backend en una app web?',
      { incrementalMode: false, allowWorkspaceWrite: false, affectedFiles: [] }
    );
    expect(selection.analysis.crossLayerFeature).toBe(false);
    expect(selection.selectedAgents).toHaveLength(1);
  });
});

describe('Fase 14.2 · validación HTTP con backend levantado', () => {
  const taskflowLike = {
    'package.json': JSON.stringify({ name: 'taskflow-like', type: 'module' }),
    'backend/src/routes/tasks.mjs': [
      'const router = { get() {} };',
      "router.get('/', (_req, res) => res.json([]));",
      "router.get('/stats', (_req, res) => res.json({ total: 0 }));",
      'export default router;',
      '',
    ].join('\n'),
    'backend/src/index.mjs': [
      "import http from 'node:http';",
      "import tasksRouter from './routes/tasks.mjs';",
      'const app = { use() {} };',
      "app.use('/api/tasks', tasksRouter);",
      'const port = Number(process.env.PORT || 0);',
      'const server = http.createServer((req, res) => {',
      "  if (req.url === '/api/tasks' || req.url === '/api/tasks/stats') {",
      "    res.writeHead(200, { 'content-type': 'application/json' });",
      "    res.end(JSON.stringify({ ok: true }));",
      '    return;',
      '  }',
      '  res.writeHead(404);',
      "  res.end('not found');",
      '});',
      "server.listen(port, '127.0.0.1');",
      "process.on('SIGTERM', () => server.close(() => process.exit(0)));",
      '',
    ].join('\n'),
    'src/App.tsx':
      "export const load = (search: string) => fetch(`/api/tasks?search=${search}`);\n",
  };

  it('extrae endpoints reales con prefijo de montaje, no GET /', () => {
    const dir = tmpProject(taskflowLike);
    try {
      const routes = extractStaticGetRoutes(dir, Object.keys(taskflowLike));
      expect(routes).toContain('/api/tasks');
      expect(routes).toContain('/api/tasks/stats');
      expect(routes).not.toContain('/');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('levanta el backend del proyecto, prueba endpoints reales y lo apaga', async () => {
    const dir = tmpProject(taskflowLike);
    try {
      const res = await runHttpTestsStage({ projectPath: dir, runId: 'run-142-http' });
      expect(res.executed).toBe(true);
      expect(res.serverStarted).toBe(true);
      expect(res.ok).toBe(true);
      expect(res.endpointsTested.map((e) => e.path)).toContain('/api/tasks');
      expect(res.endpointsTested.every((e) => e.ok)).toBe(true);
      expect(res.serverStopped).toBe(true);
      expect(res.port).toBeGreaterThanOrEqual(1024);
      expect(await isPortOpen(res.port!)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('backend que no arranca produce bloqueo con error exacto y acción sugerida', async () => {
    const dir = tmpProject({
      'package.json': JSON.stringify({ name: 'broken-api', type: 'module' }),
      'backend/src/index.mjs': [
        "import http from 'node:http';",
        "import 'paquete-que-no-existe-142';",
        'http.createServer(() => {}).listen(Number(process.env.PORT || 0));',
        '',
      ].join('\n'),
    });
    try {
      const res = await runHttpTestsStage({ projectPath: dir, runId: 'run-142-broken' });
      expect(res.executed).toBe(true);
      expect(res.ok).toBe(false);
      expect(res.serverStarted).toBe(false);
      expect(res.summary).toContain('paquete-que-no-existe-142');
      expect(res.summary).toContain('Instalar dependencias');
      expect(res.serverStopped).toBe(true);
      if (res.port) expect(await isPortOpen(res.port)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('el proceso se apaga también cuando la validación HTTP falla', async () => {
    const dir = tmpProject({
      'package.json': JSON.stringify({ name: 'failing-api', type: 'module' }),
      'backend/src/index.mjs': [
        "import http from 'node:http';",
        'const app = { get() {} };',
        "app.get('/api/health', (_req, res) => res.json({ ok: false }));",
        'const server = http.createServer((req, res) => {',
        '  res.writeHead(500);',
        "  res.end('boom');",
        '});',
        "server.listen(Number(process.env.PORT || 0), '127.0.0.1');",
        "process.on('SIGTERM', () => server.close(() => process.exit(0)));",
        '',
      ].join('\n'),
    });
    try {
      const res = await runHttpTestsStage({ projectPath: dir, runId: 'run-142-fail' });
      expect(res.executed).toBe(true);
      expect(res.ok).toBe(false);
      expect(res.serverStarted).toBe(true);
      expect(res.serverStopped).toBe(true);
      expect(res.port).toBeGreaterThanOrEqual(1024);
      expect(await isPortOpen(res.port!)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('la preview integrada de Chat Global arranca el backend de Live Studio', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/components/global-chat/livePreview.ts'),
      'utf-8'
    );
    expect(source).toContain('/api/live-studio/architecture');
    expect(source).toContain('/api/live-studio/backend/start');
    expect(source).toContain('Backend no disponible para la vista previa');
  });
});
