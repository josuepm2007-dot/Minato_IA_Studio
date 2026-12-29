// Fase 23 · Centro de tareas (módulo 11 de 17): botones que cumplen,
// estados reales tras reinicio, contadores únicos y tope visible.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { StudioStore, TASKS_MAX } from '../server/studioStore';
import { createStudioRouter } from '../server/routes/studio';
import {
  TASKS_MAX as UI_TASKS_MAX,
  countTasks,
  isPartialTask,
  taskRetryKind,
} from '../src/utils/taskStatus';
import { countActiveTasks } from '../src/components/dashboard/dashboardMetrics';
import type { TaskRecord } from '../server/types';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase23-'));
}

function task(partial: Partial<TaskRecord>): TaskRecord {
  return {
    id: 'task-x',
    ownerUid: 'u1',
    type: 'global_chat',
    title: 'Tarea de prueba',
    status: 'running',
    progress: 10,
    agentIds: [],
    dependsOn: [],
    startedAt: new Date().toISOString(),
    ...partial,
  } as TaskRecord;
}

async function withServer(
  store: StudioStore,
  orchestrator: Record<string, unknown>,
  fn: (base: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as { minatoSession?: { uid: string; role: string } }).minatoSession = {
      uid: 'u1',
      role: 'owner',
    };
    next();
  });
  app.use(
    '/api',
    createStudioRouter(store, orchestrator as never, undefined, undefined, undefined, undefined)
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Fase 23 · Centro de tareas honesto', () => {
  it('tope paridad servidor/UI y expulsión contada, no silenciosa', () => {
    expect(UI_TASKS_MAX).toBe(TASKS_MAX);
    const store = new StudioStore(tmpDir());
    for (let i = 0; i < TASKS_MAX + 3; i += 1) {
      store.upsertTask(task({ id: `t-${i}`, title: `Tarea ${i}`, status: 'completed' }));
    }
    const meta = store.tasksMeta('u1');
    expect(meta.total).toBe(TASKS_MAX);
    expect(meta.max).toBe(TASKS_MAX);
    expect(meta.evictedTotal).toBe(3);
    expect(meta.lastEvictedTitle).toBe('Tarea 2');
    expect(store.listTasks(TASKS_MAX, 'u1')).toHaveLength(TASKS_MAX);
  });

  it('al reiniciar, activa/pausada queda interrumpida, no fantasma', () => {
    const dir = tmpDir();
    const store = new StudioStore(dir);
    store.upsertTask(task({ id: 'run-1', status: 'running' }));
    store.upsertTask(task({ id: 'pause-1', status: 'paused' }));
    store.upsertTask(task({ id: 'done-1', status: 'completed' }));
    const reopened = new StudioStore(dir);
    const byId = new Map(reopened.listTasks(10, 'u1').map((t) => [t.id, t]));
    expect(byId.get('run-1')?.status).toBe('needs_intervention');
    expect(byId.get('run-1')?.meta?.interrupted).toBe(true);
    expect(byId.get('pause-1')?.status).toBe('needs_intervention');
    expect(byId.get('done-1')?.status).toBe('completed');
    // Persistido: una tercera apertura ve lo mismo.
    const again = new StudioStore(dir);
    expect(again.getTask('run-1', 'u1')?.status).toBe('needs_intervention');
  });

  it('contadores únicos: total cuadra y parcial no es completada plena', () => {
    const tasks = [
      task({ id: 'a', status: 'running' }),
      task({ id: 'b', status: 'queued' }),
      task({ id: 'c', status: 'completed' }),
      task({ id: 'd', status: 'completed', meta: { partial: true } }),
      task({ id: 'e', status: 'completed', resultSummary: '[Parcial] algo' }),
      task({ id: 'f', status: 'failed' }),
      task({ id: 'g', status: 'paused' }),
      task({ id: 'h', status: 'cancelled' }),
      task({ id: 'i', status: 'needs_intervention' }),
    ];
    const counts = countTasks(tasks);
    expect(counts).toEqual({
      total: 9,
      active: 2,
      completed: 1,
      partial: 2,
      failed: 1,
      paused: 1,
      cancelled: 1,
      intervention: 1,
    });
    const sum =
      counts.active + counts.completed + counts.partial + counts.failed +
      counts.paused + counts.cancelled + counts.intervention;
    expect(sum).toBe(counts.total);
    // Dashboard cuenta activas con la misma definición.
    expect(countActiveTasks(tasks)).toBe(counts.active);
    expect(isPartialTask(tasks[3])).toBe(true);
    expect(isPartialTask(tasks[2])).toBe(false);
  });

  it('pausar/reanudar hablan con el motor; sin corrida viva, 409 sin tocar etiqueta', async () => {
    const store = new StudioStore(tmpDir());
    store.upsertTask(task({ id: 'live', status: 'running', meta: { runId: 'run-live' } }));
    store.upsertTask(task({ id: 'ghost', status: 'running' }));
    const calls: string[] = [];
    const orchestrator = {
      pauseRun: (runId: string) => { calls.push(`pause:${runId}`); return runId === 'run-live'; },
      resumePausedRun: (runId: string) => { calls.push(`resume:${runId}`); return runId === 'run-live'; },
      cancelRun: () => false,
    };
    await withServer(store, orchestrator, async (base) => {
      const ghostPause = await fetch(`${base}/api/tasks/ghost/pause`, { method: 'POST' });
      expect(ghostPause.status).toBe(409);
      expect(store.getTask('ghost', 'u1')?.status).toBe('running');

      const pause = await fetch(`${base}/api/tasks/live/pause`, { method: 'POST' });
      expect(pause.status).toBe(200);
      expect(((await pause.json()) as { task: TaskRecord }).task.status).toBe('paused');

      const resume = await fetch(`${base}/api/tasks/live/resume`, { method: 'POST' });
      expect(resume.status).toBe(200);
      expect(((await resume.json()) as { task: TaskRecord }).task.status).toBe('running');
      expect(calls).toEqual(['pause:run-live', 'resume:run-live']);
    });
  });

  it('cancelar detiene la corrida viva y declara si no había ninguna', async () => {
    const store = new StudioStore(tmpDir());
    store.upsertTask(task({ id: 'live', status: 'running', meta: { runId: 'run-live' } }));
    store.upsertTask(task({ id: 'done', status: 'completed' }));
    const orchestrator = {
      pauseRun: () => false,
      resumePausedRun: () => false,
      cancelRun: (runId: string) => runId === 'run-live',
    };
    await withServer(store, orchestrator, async (base) => {
      const cancel = await fetch(`${base}/api/tasks/live/cancel`, { method: 'POST' });
      const body = (await cancel.json()) as { task: TaskRecord; stoppedLive: boolean };
      expect(cancel.status).toBe(200);
      expect(body.stoppedLive).toBe(true);
      expect(body.task.status).toBe('cancelled');
      const done = await fetch(`${base}/api/tasks/done/cancel`, { method: 'POST' });
      expect(done.status).toBe(409);
    });
  });

  it('reintentar sin datos no encola zombi: 409 claro por tipo', async () => {
    const store = new StudioStore(tmpDir());
    store.upsertTask(task({ id: 'chat', status: 'failed', meta: { runId: 'r1' } }));
    store.upsertTask(task({ id: 'img-old', type: 'image_gen', status: 'failed' }));
    store.upsertTask(task({ id: 'img-new', type: 'image_gen', status: 'failed', meta: { prompt: 'un gato' } }));
    store.upsertTask(task({ id: 'repo', type: 'repo_import', status: 'cancelled', meta: { url: 'https://github.com/a/b' } }));
    expect(taskRetryKind(store.getTask('chat', 'u1')!)).toBeNull();
    expect(taskRetryKind(store.getTask('img-old', 'u1')!)).toBeNull();
    expect(taskRetryKind(store.getTask('img-new', 'u1')!)).toBe('image');
    expect(taskRetryKind(store.getTask('repo', 'u1')!)).toBe('repo');
    const orchestrator = { pauseRun: () => false, resumePausedRun: () => false, cancelRun: () => false };
    await withServer(store, orchestrator, async (base) => {
      const chat = await fetch(`${base}/api/tasks/chat/retry`, { method: 'POST' });
      expect(chat.status).toBe(409);
      expect(((await chat.json()) as { error: string }).error).toContain('Terminar lo pendiente');
      // Nada quedó en cola zombi.
      expect(store.getTask('chat', 'u1')?.status).toBe('failed');
      const list = await fetch(`${base}/api/tasks`);
      const payload = (await list.json()) as { tasks: TaskRecord[]; total: number; max: number };
      expect(payload.total).toBe(4);
      expect(payload.max).toBe(TASKS_MAX);
      expect(payload.tasks).toHaveLength(4);
    });
  });

  it('la pantalla no ofrece botones decorativos ni tipos que nadie crea', () => {
    const tab = fs.readFileSync(path.join(process.cwd(), 'src/components/TasksTab.tsx'), 'utf8');
    expect(tab).toContain('taskHasLiveRun(task)');
    expect(tab).toContain('taskRetryKind(task)');
    expect(tab).toContain('Reintentar (tarea nueva)');
    expect(tab).not.toContain('value="doc_analysis"');
    expect(tab).not.toContain('value="agent_task"');
    expect(tab).not.toContain('Progreso verificable');
    const routes = fs.readFileSync(path.join(process.cwd(), 'server/routes/studio.ts'), 'utf8');
    expect(routes).toContain('orchestrator.pauseRun');
    expect(routes).toContain('orchestrator.resumePausedRun');
    expect(routes).not.toContain('Reencolada manualmente');
  });
});
