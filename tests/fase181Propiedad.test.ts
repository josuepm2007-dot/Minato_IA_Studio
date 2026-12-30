// Fase 18.1 · Corrección de propiedad: pase al dueño con propuesta,
// reemplazo si el dueño cayó, ronda final, botón terminar lo pendiente
// y proxy de preview (CORS + 502 transitorio).
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildFinalRepairInstruction,
  buildFinishPendingInstruction,
  collectPendingOwnershipWork,
  decideOwnerReplacement,
  extractPendingPathsFromSynthesis,
} from '../server/orchestrator/ownershipRecovery.ts';
import {
  buildSharedRunPlan,
  checkFileOwnership,
  formatSharedRunPlanForAgent,
  recordOwnershipBlock,
} from '../server/orchestrator/sharedRunPlan.ts';
import { evaluateMidRunAdaptation } from '../server/orchestrator/autonomousDirector.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { createLivePreviewMiddleware } from '../server/routes/liveStudio.ts';
import { WorkspaceManager } from '../server/workspace.ts';
import type { SharedPlanOwnershipBlock } from '../server/types.ts';

const src = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const servers: http.Server[] = [];
const tmpDirs: string[] = [];
afterEach(async () => {
  while (servers.length) await new Promise<void>((r) => servers.pop()!.close(() => r()));
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

// Caso Ajustes DEVFORGE simulado: Diseñador/Backend bloqueados en 5
// archivos, Frontend error, Database bloqueado, 3 archivos sí escritos.
const AJUSTES_BLOCKS: SharedPlanOwnershipBlock[] = [
  { agentId: 'backend', agentName: 'Backend Developer', path: 'prisma/schema.prisma', ownerAgentId: 'database', ownerName: 'Database Engineer', reason: 'es de Database', at: '2026-12-29T09:00:00Z', proposedContent: 'model Setting { id Int @id }' },
  { agentId: 'designer', agentName: 'Diseñador', path: 'src/pages/SettingsPage.tsx', ownerAgentId: 'frontend', ownerName: 'Frontend Developer', reason: 'es de Frontend', at: '2026-12-29T09:00:00Z', proposedContent: 'export function SettingsPage() { return null; }' },
  { agentId: 'designer', agentName: 'Diseñador', path: 'src/hooks/useSettings.ts', ownerAgentId: 'frontend', ownerName: 'Frontend Developer', reason: 'es de Frontend', at: '2026-12-29T09:00:00Z', proposedContent: 'export function useSettings() {}' },
  { agentId: 'designer', agentName: 'Diseñador', path: 'src/types/settings.ts', ownerAgentId: 'frontend', ownerName: 'Frontend Developer', reason: 'es de Frontend', at: '2026-12-29T09:00:00Z' },
  { agentId: 'designer', agentName: 'Diseñador', path: 'src/App.tsx', ownerAgentId: 'frontend', ownerName: 'Frontend Developer', reason: 'es de Frontend', at: '2026-12-29T09:00:00Z', proposedEdits: [{ search: '<Routes>', replace: '<Routes><Route path="/settings" />' }] },
];

describe('Fase 18.1 · corrección de propiedad', () => {
  it('1. la propuesta bloqueada se conserva y llega al dueño en su plan', () => {
    const plan = buildSharedRunPlan({
      runId: 'r1',
      objective: 'Ajustes',
      members: [
        { agentId: 'frontend', agentName: 'Frontend', role: 'developer', specializedRole: 'frontend_developer', waveIndex: 0, responsibility: 'UI', ownedPathPatterns: ['src/**'], dependsOnAgentIds: [], score: 1, matchedCapabilities: [], reason: '' } as never,
        { agentId: 'designer', agentName: 'Diseñador', role: 'designer', specializedRole: 'ui_designer', waveIndex: 0, responsibility: 'Diseño', ownedPathPatterns: ['design/**'], dependsOnAgentIds: [], score: 1, matchedCapabilities: [], reason: '' } as never,
      ],
    });
    const decision = checkFileOwnership(plan, 'designer', 'src/pages/SettingsPage.tsx');
    expect(decision.allowed).toBe(false);
    recordOwnershipBlock(plan, {
      agentId: 'designer',
      agentName: 'Diseñador',
      path: 'src/pages/SettingsPage.tsx',
      ownerName: decision.ownerName,
      ownerAgentId: decision.ownerAgentId,
      reason: decision.reason || '',
      proposedContent: 'export function SettingsPage() { return null; }',
    });
    expect(plan.ownershipBlocks[0].proposedContent).toContain('SettingsPage');
    const forOwner = formatSharedRunPlanForAgent(plan, 'frontend');
    expect(forOwner).toContain('PROPUESTAS PARA TI');
    expect(forOwner).toContain('export function SettingsPage');
    // Al que propuso no se le devuelve como suya.
    expect(formatSharedRunPlanForAgent(plan, 'designer')).not.toContain('PROPUESTAS PARA TI');
  });

  it('2. caso Ajustes: pendientes exactos y reemplazo por dueño caído', () => {
    const pending = collectPendingOwnershipWork({
      blocks: AJUSTES_BLOCKS,
      touchedFiles: [
        'backend/src/controllers/settingsController.ts',
        'backend/src/routes/settings.ts',
        'src/vite-env.d.ts',
      ],
    });
    expect(pending.map((w) => w.path)).toEqual([
      'prisma/schema.prisma',
      'src/App.tsx',
      'src/hooks/useSettings.ts',
      'src/pages/SettingsPage.tsx',
      'src/types/settings.ts',
    ]);
    const replacement = decideOwnerReplacement({
      pending,
      statusByAgentId: { frontend: 'error', database: 'blocked', backend: 'error' },
      teamAgentIds: ['frontend', 'database', 'backend', 'designer'],
    });
    expect(replacement.needed).toBe(true);
    expect(replacement.inheritedPaths).toHaveLength(5);
    // Dueño vivo y completado: no se le quita nada.
    const alive = decideOwnerReplacement({
      pending,
      statusByAgentId: { frontend: 'completed', database: 'completed' },
      teamAgentIds: ['frontend', 'database'],
    });
    expect(alive.needed).toBe(false);
    // Archivo ya escrito deja de ser pendiente.
    const resolved = collectPendingOwnershipWork({
      blocks: AJUSTES_BLOCKS,
      touchedFiles: pending.map((w) => w.path),
    });
    expect(resolved).toHaveLength(0);
  });

  it('2b. adaptación: dueño caído recluta reemplazo aunque el archivo no viniera nombrado', () => {
    const agents = createInitialEngineeringAgents();
    const frontend = agents.find((a) => a.specializedRole === 'frontend_developer')!;
    const adaptation = evaluateMidRunAdaptation({
      allAgents: agents,
      activeAgentIds: new Set([frontend.id]),
      completedExecutions: [],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: true,
      incrementalMode: true,
      ownershipBlocks: [
        {
          path: 'src/pages/SettingsPage.tsx',
          agentId: 'agent-ui-designer',
          ownerAgentId: frontend.id,
          ownerDown: true,
        },
      ],
      instructionNamedPaths: [],
      alreadyOwnershipHandoffs: 0,
    });
    expect(adaptation.recruit).toHaveLength(1);
    expect(adaptation.recruit[0].source).toBe('ownership_handoff');
    expect(adaptation.recruit[0].handoffPath).toBe('src/pages/SettingsPage.tsx');
    expect(adaptation.recruit[0].agent.id).not.toBe(frontend.id);
    expect(adaptation.recruit[0].reason).toContain('Reemplazo de dueño');
  });

  it('3. ronda final: un solo dueño, lista exacta y propuestas incluidas', () => {
    const pending = collectPendingOwnershipWork({ blocks: AJUSTES_BLOCKS, touchedFiles: [] });
    const instruction = buildFinalRepairInstruction({
      objective: 'Página de Ajustes',
      pending,
    });
    expect(instruction).toContain('RONDA FINAL DE REPARACIÓN');
    expect(instruction).toContain('único dueño');
    for (const w of pending) expect(instruction).toContain(w.path);
    expect(instruction).toContain('model Setting');
    expect(instruction).toContain('export function SettingsPage');
    expect(instruction).toContain('Una sola ronda');
    // Cableado real en la corrida: ronda extra acotada tras las normales.
    const runStream = src('server/orchestrator/globalOrchestratorRunStream.ts');
    expect(runStream).toContain('isFinalRepairRound');
    expect(runStream).toContain('collectPendingOwnershipWork');
    expect(runStream).toContain('pendingOwnershipPaths');
  });

  it('4. botón Terminar lo pendiente relanza solo los faltantes', () => {
    const instruction = buildFinishPendingInstruction({
      pendingPaths: ['src/App.tsx', 'prisma/schema.prisma'],
      objective: 'Ajustes',
    });
    expect(instruction).toContain('SOLO lo pendiente');
    expect(instruction).toContain('- src/App.tsx');
    expect(instruction).toContain('No repitas la tarea entera');
    expect(
      extractPendingPathsFromSynthesis(
        '⛔ ENTREGA BLOQUEADA\nEscrituras bloqueadas: prisma/schema.prisma, src/App.tsx.\nLa validación falló'
      )
    ).toEqual(['prisma/schema.prisma', 'src/App.tsx']);
    const dock = src('src/components/global-chat/SynthesisDock.tsx');
    expect(dock).toContain('Terminar lo pendiente');
    expect(dock).toContain('pendingOwnershipPaths');
    const tab = src('src/components/GlobalChatTab.tsx');
    expect(tab).toContain('onFinishPending');
    expect(tab).toContain('instructionOverride');
  });

  it('5. proxy preview: preflight permite x-api-key sin credenciales', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase181-'));
    tmpDirs.push(dir);
    const ws = new WorkspaceManager();
    ws.authorizeProject(dir);
    const app = express();
    app.use('/live-preview', createLivePreviewMiddleware(ws));
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const res = await fetch(`http://127.0.0.1:${port}/live-preview/p/token123/__api/projects/x/files`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'null',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'x-api-key, x-approval-token, cookie',
      },
    });
    expect(res.status).toBe(204);
    const allowed = res.headers.get('access-control-allow-headers') || '';
    expect(allowed).toContain('x-api-key');
    expect(allowed).toContain('x-approval-token');
    expect(allowed.toLowerCase()).not.toContain('cookie');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('5b. backend activo solo escuchando y 502 transitorio reintentable', () => {
    const runner = src('server/capabilities/previewBackendRunner.ts');
    expect(runner).toContain('listening');
    expect(runner).toContain("inst.state === 'running' && !inst.listening ? 'starting'");
    // Fase 41: el proxy vive en previewApiProxy.ts; la ruta lo delega.
    const routes =
      src('server/routes/liveStudio.ts') +
      src('server/capabilities/previewApiProxy.ts');
    expect(routes).toContain('backend_starting');
    expect(routes).toContain('retryable: true');
    expect(routes).toContain('todavía está arrancando');
  });
});
