// Fase 26 · Autonomous Control (módulo 14 de 17): pausa/pánico que mandan,
// horario permitido, cola en orden uno por uno, rondas con qué hizo/qué
// falló/qué sigue, resumen al volver, reparto entre proveedores, orden de
// corregir código sin escritura real declarada bloqueada y topes visibles.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AutonomousControlHub } from '../server/autonomous/autonomousControlHub.ts';
import {
  AutonomousGovernor,
  AUTONOMOUS_QUEUE_MAX as SERVER_QUEUE_MAX,
  AUTONOMOUS_ROUNDS_MAX as SERVER_ROUNDS_MAX,
  isWithinAllowedWindow as serverWindow,
} from '../server/autonomous/autonomousGovernor.ts';
import { pickProviderForAgent } from '../server/autonomous/multiAgentCoordinator.ts';
import { McpClientManager } from '../server/mcp/client.ts';
import { WorkspaceManager } from '../server/workspace.ts';
import {
  AUTONOMOUS_QUEUE_MAX,
  AUTONOMOUS_ROUNDS_MAX,
  isWithinAllowedWindow,
} from '../src/utils/autonomousLimits.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase26-'));
  tmpDirs.push(dir);
  return dir;
}
function makeHub(dataDir: string): AutonomousControlHub {
  return new AutonomousControlHub({
    dataDir,
    workspace: new WorkspaceManager(),
    mcpManager: new McpClientManager({ dataDir }),
  });
}
const okRound = async (item: { instruction: string }) => ({
  ok: true,
  status: 'COMPLETED',
  summary: `Hecho: ${item.instruction}`,
  round: { did: [`Hecho: ${item.instruction}`], failed: [], next: 'Nada pendiente.' },
});

describe('Fase 26 · gobernador autónomo', () => {
  it('paridad de topes y ventana servidor/pantalla, incluida medianoche', () => {
    expect(SERVER_QUEUE_MAX).toBe(AUTONOMOUS_QUEUE_MAX);
    expect(SERVER_ROUNDS_MAX).toBe(AUTONOMOUS_ROUNDS_MAX);
    for (const [m, s, e] of [
      [600, 540, 1080],
      [300, 540, 1080],
      [1380, 1320, 360],
      [120, 1320, 360],
      [720, 1320, 360],
      [0, 0, 0],
    ] as const) {
      expect(serverWindow(m, s, e)).toBe(isWithinAllowedWindow(m, s, e));
    }
    expect(isWithinAllowedWindow(1380, 1320, 360)).toBe(true);
    expect(isWithinAllowedWindow(720, 1320, 360)).toBe(false);
  });

  it('cola en orden, uno por uno, con ronda y resumen al volver', async () => {
    const gov = new AutonomousGovernor({ dataDir: tmp() });
    gov.enqueue('local', { instruction: 'primero' });
    gov.enqueue('local', { instruction: 'segundo' });
    const order: string[] = [];
    let concurrent = 0;
    let maxConcurrent = 0;
    const result = await gov.processQueue('local', async (item) => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 5));
      order.push(item.instruction);
      concurrent -= 1;
      return okRound(item);
    });
    expect(result.processed).toBe(2);
    expect(order).toEqual(['primero', 'segundo']);
    expect(maxConcurrent).toBe(1);
    const state = gov.getState('local');
    expect(state.counts).toEqual({ queued: 0, running: 0, rounds: 2 });
    expect(state.rounds[0].round?.did[0]).toContain('segundo');
    const away = gov.awaySummary('local');
    expect(away.done).toBe(2);
    gov.markSeen('local');
    expect(gov.awaySummary('local').done).toBe(0);
  });

  it('pausa y horario detienen la cola sin perder encargos', async () => {
    const gov = new AutonomousGovernor({ dataDir: tmp() });
    gov.enqueue('local', { instruction: 'espera' });
    gov.updateSettings('local', { paused: true });
    let ran = 0;
    const paused = await gov.processQueue('local', async (item) => {
      ran += 1;
      return okRound(item);
    });
    expect(paused.processed).toBe(0);
    expect(paused.blockedReason).toContain('pausa');
    expect(ran).toBe(0);
    expect(gov.getState('local').counts.queued).toBe(1);

    gov.resume('local');
    gov.updateSettings('local', {
      window: { enabled: true, startMinutes: 9 * 60, endMinutes: 10 * 60 },
    });
    const outside = await gov.processQueue(
      'local',
      async (item) => {
        ran += 1;
        return okRound(item);
      },
      () => new Date(2026, 11, 30, 23, 0)
    );
    expect(outside.processed).toBe(0);
    expect(outside.blockedReason).toContain('horario');
    const inside = await gov.processQueue(
      'local',
      async (item) => {
        ran += 1;
        return okRound(item);
      },
      () => new Date(2026, 11, 30, 9, 30)
    );
    expect(inside.processed).toBe(1);
    expect(ran).toBe(1);
  });

  it('tras reiniciar: corriendo queda interrumpido y la cola retenida', async () => {
    const dataDir = tmp();
    const gov = new AutonomousGovernor({ dataDir });
    gov.enqueue('local', { instruction: 'en curso al caer' });
    gov.enqueue('local', { instruction: 'en espera' });
    // Simula caída a mitad: marca running en disco y reabre.
    const file = path.join(dataDir, 'autonomous-governor.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    raw.owners.local.queue[0].status = 'running';
    fs.writeFileSync(file, JSON.stringify(raw));
    const restarted = new AutonomousGovernor({ dataDir });
    const state = restarted.getState('local');
    expect(state.heldAfterRestart).toBe(true);
    expect(state.canWorkNow).toBe(false);
    expect(state.rounds[0].status).toBe('interrupted');
    expect(state.rounds[0].error).toContain('Interrumpido al reiniciar');
    expect(state.counts.queued).toBe(1);
    expect(restarted.awaySummary('local').interrupted).toBe(1);
    restarted.resume('local');
    expect(restarted.getState('local').canWorkNow).toBe(true);
  });

  it('tope de cola visible: expulsa el más viejo y lo cuenta', () => {
    const gov = new AutonomousGovernor({ dataDir: tmp() });
    for (let i = 0; i < AUTONOMOUS_QUEUE_MAX + 2; i += 1) {
      gov.enqueue('local', { instruction: `encargo ${i}` });
    }
    const state = gov.getState('local');
    expect(state.counts.queued).toBe(AUTONOMOUS_QUEUE_MAX);
    expect(state.evicted.queue).toBe(2);
    expect(state.evicted.lastEvictedInstruction).toBe('encargo 1');
    expect(state.queue[0].instruction).toBe('encargo 2');
  });

  it('pánico del hub: pausa, cancela cola y apaga horarios programados', async () => {
    const dataDir = tmp();
    const hub = makeHub(dataDir);
    try {
      hub.workflows.upsertWorkflow({
        ownerUid: 'local',
        name: 'Programado',
        steps: [{ id: 's1', label: 'Nota', kind: 'note', params: {} }],
        scheduleIntervalMinutes: 60,
        scheduleEnabled: true,
      });
      hub.governor.enqueue('local', { instruction: 'uno' });
      hub.governor.enqueue('local', { instruction: 'dos' });
      const result = hub.panicAutonomous('local');
      expect(result.cancelledQueued).toBe(2);
      expect(result.disabledSchedules).toBe(1);
      expect(result.state.settings.paused).toBe(true);
      expect(result.state.counts.queued).toBe(0);
      expect(hub.workflows.listWorkflows('local')[0].scheduleEnabled).toBe(false);
      // En pausa, encolar declara por qué no corre.
      const enq = hub.enqueueAutonomous('local', { instruction: 'tres' });
      expect(enq.blockedReason).toContain('pausa');
    } finally {
      hub.shutdown();
    }
  });

  it('reparto entre proveedores: perfil manda y no todo cae en el primero', () => {
    const providers = ['groq', 'gemini', 'openrouter', 'cohere'];
    expect(pickProviderForAgent(providers, 'agent-x', 'Gemini')).toBe('gemini');
    const picks = new Set(
      Array.from({ length: 12 }, (_, i) => pickProviderForAgent(providers, `agent-${i}`))
    );
    expect(picks.size).toBeGreaterThan(1);
    expect(pickProviderForAgent([], 'agent-x')).toBeUndefined();
  });

  it('corregir código sin escritura real se declara bloqueado, no completado', async () => {
    const dataDir = tmp();
    const hub = makeHub(dataDir);
    try {
      const result = await hub.executeUniversalInstruction(
        'Arregla el bug del login en el código',
        'local'
      );
      expect(result.mutationBlocked).toBe(true);
      expect(result.status).not.toBe('COMPLETED');
      expect(result.ok).toBe(false);
      expect(result.roundReport?.failed.join(' ')).toContain('no se modificó ningún archivo');
      expect(result.roundReport?.next).toBeTruthy();
    } finally {
      hub.shutdown();
    }
  });

  it('cableado: rutas, pantalla y texto del modelo sin verificar', () => {
    const routes = fs.readFileSync('server/routes/autonomous.ts', 'utf-8');
    for (const route of [
      "'/governor'",
      "'/governor/settings'",
      "'/governor/pause'",
      "'/governor/resume'",
      "'/governor/panic'",
      "'/governor/queue'",
      "'/governor/seen'",
    ]) {
      expect(routes).toContain(route);
    }
    const section = fs.readFileSync(
      'src/components/autonomous-control/GovernorSection.tsx',
      'utf-8'
    );
    expect(section).toContain('Botón de pánico');
    expect(section).toContain('Mientras no estabas');
    expect(section).toContain('AUTONOMOUS_QUEUE_MAX');
    const tab = fs.readFileSync('src/components/AutonomousControlTab.tsx', 'utf-8');
    expect(tab).toContain('<GovernorSection');
    const coordinator = fs.readFileSync('server/autonomous/multiAgentCoordinator.ts', 'utf-8');
    expect(coordinator).toContain('Razonamiento AI sin verificar');
    expect(coordinator).not.toContain('availableIds[0]');
  });
});
