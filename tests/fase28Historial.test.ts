// Fase 28 · Historial (módulo 16 de 17): retención de 1500 POR DUEÑO con
// expulsiones contadas y persistidas (antes el tope era global y un dueño
// expulsaba a otro en silencio), línea de tiempo de 25 con eventos
// omitidos contados, vistas por agente/corrida que declaran su carga de
// 120, pestaña Chat Global con buscar/filtrar/detalle y contadores que
// suman, y Conversaciones con búsqueda por título.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ExecutionHistoryStore,
  MAX_HISTORY_ENTRIES_PER_OWNER,
  MAX_TIMELINE_EVENTS,
} from '../server/executionHistory.ts';
import {
  GLOBAL_RUN_STATUSES,
  HISTORY_GROUP_LOAD_CAP,
  HISTORY_MAX_PER_OWNER,
  HISTORY_TIMELINE_MAX,
  HISTORY_WARN_AT,
  countExecutionOutcomes,
  countGlobalRuns,
  filterConversationsByTitle,
  filterGlobalRuns,
  globalRunAgents,
  globalRunProjects,
  groupLoadLabel,
  summarizeRetention,
  timelineDroppedLabel,
  type GlobalRunLike,
} from '../src/utils/historyLimits.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase28-'));
  tmpDirs.push(dir);
  return dir;
}

function storedEntry(id: string, ownerUid: string) {
  return {
    id,
    ownerUid,
    timestamp: '2026-12-30T10:00:00.000Z',
    source: 'chat',
    agentName: 'Agente',
    operation: 'op',
    providerName: 'Proveedor',
    modelId: 'modelo',
    outcome: 'good',
    status: 'completed',
    severity: 'info',
    durationMs: 10,
    retries: 0,
    keyRotations: 0,
    providerSwitches: [],
    recovered: false,
    timeline: [],
  };
}

function recordOne(store: ExecutionHistoryStore, id: string, ownerUid: string) {
  return store.record({
    id,
    ownerUid,
    source: 'chat',
    agentName: 'Agente',
    operation: 'op',
    providerName: 'Proveedor',
    modelId: 'modelo',
    status: 'completed',
    durationMs: 10,
  });
}

describe('Fase 28 · topes únicos servidor/pantalla', () => {
  it('1500 por dueño, timeline 25 y carga 120 coinciden', () => {
    expect(MAX_HISTORY_ENTRIES_PER_OWNER).toBe(HISTORY_MAX_PER_OWNER);
    expect(HISTORY_MAX_PER_OWNER).toBe(1500);
    expect(MAX_TIMELINE_EVENTS).toBe(HISTORY_TIMELINE_MAX);
    expect(HISTORY_TIMELINE_MAX).toBe(25);
    expect(HISTORY_GROUP_LOAD_CAP).toBe(120);
    expect(HISTORY_WARN_AT).toBeLessThan(HISTORY_MAX_PER_OWNER);
  });

  it('resumen de retención: etiqueta N/1500, cerca del tope y expulsadas', () => {
    const near = summarizeRetention({
      cap: 1500,
      total: 1450,
      evictedCount: 3,
      lastEvictedAt: '2026-12-30T10:00:00.000Z',
    });
    expect(near.label).toBe('1450/1500');
    expect(near.nearCap).toBe(true);
    expect(near.atCap).toBe(false);
    expect(near.remaining).toBe(50);
    expect(near.evictedCount).toBe(3);
    const full = summarizeRetention({ cap: 1500, total: 1500, evictedCount: 0, lastEvictedAt: null });
    expect(full.atCap).toBe(true);
    // Resumen viejo sin retention: no inventa expulsadas.
    const legacy = summarizeRetention(undefined, 7);
    expect(legacy).toMatchObject({ cap: 1500, total: 7, evictedCount: 0, label: '7/1500' });
  });

  it('carga agrupada y timeline omitido se declaran con su tope', () => {
    expect(groupLoadLabel(120, 340)).toBe(
      'mostrando 120 de 340 coincidentes (tope de carga 120)'
    );
    expect(groupLoadLabel(5, 5)).toBe('mostrando 5 de 5 coincidentes (tope de carga 120)');
    expect(timelineDroppedLabel(4)).toBe('4 eventos antiguos omitidos por tope 25');
    expect(timelineDroppedLabel(1)).toBe('1 evento antiguo omitido por tope 25');
    expect(timelineDroppedLabel(0)).toBeNull();
    expect(timelineDroppedLabel(undefined)).toBeNull();
  });
});

describe('Fase 28 · retención por dueño contada y persistida', () => {
  it('un dueño lleno expulsa solo lo suyo; el otro queda intacto', () => {
    const dir = tmp();
    // Dueño A lleno (1500, el más viejo al final) y dueño B con 3 al final
    // global: con el tope global viejo, registrar en A expulsaba a B.
    const entries = [
      ...Array.from({ length: 1500 }, (_, i) => storedEntry(`a-${1499 - i}`, 'owner-a')),
      storedEntry('b-2', 'owner-b'),
      storedEntry('b-1', 'owner-b'),
      storedEntry('b-0', 'owner-b'),
    ];
    fs.writeFileSync(path.join(dir, 'execution-history.json'), JSON.stringify(entries));
    const store = new ExecutionHistoryStore(dir);

    recordOne(store, 'a-nuevo', 'owner-a');

    const summaryA = store.getSummary('owner-a');
    expect(summaryA.total).toBe(1500);
    expect(summaryA.retention).toMatchObject({ cap: 1500, total: 1500, evictedCount: 1 });
    expect(summaryA.retention?.lastEvictedAt).toBeTruthy();
    const idsA = store.list({ ownerUid: 'owner-a', limit: 500 }).map((e) => e.id);
    expect(idsA).toContain('a-nuevo');
    const allA = JSON.parse(fs.readFileSync(path.join(dir, 'execution-history.json'), 'utf8')) as Array<{ id: string; ownerUid: string }>;
    expect(allA.filter((e) => e.ownerUid === 'owner-a')).toHaveLength(1500);
    expect(allA.some((e) => e.id === 'a-0')).toBe(false); // salió el más viejo de A
    // B intacto: ni un registro menos.
    expect(store.getSummary('owner-b').total).toBe(3);
    expect(store.getSummary('owner-b').retention).toMatchObject({ total: 3, evictedCount: 0 });
    expect(allA.filter((e) => e.ownerUid === 'owner-b').map((e) => e.id).sort()).toEqual([
      'b-0',
      'b-1',
      'b-2',
    ]);

    // Segunda expulsión suma; la meta persiste y sobrevive a reabrir.
    recordOne(store, 'a-nuevo-2', 'owner-a');
    expect(store.getSummary('owner-a').retention?.evictedCount).toBe(2);
    const meta = JSON.parse(
      fs.readFileSync(path.join(dir, 'execution-history-meta.json'), 'utf8')
    ) as { owners: Record<string, { evictedCount: number; lastEvictedAt: string }> };
    expect(meta.owners['owner-a'].evictedCount).toBe(2);
    expect(meta.owners['owner-a'].lastEvictedAt).toBeTruthy();
    expect(meta.owners['owner-b']).toBeUndefined();

    const reopened = new ExecutionHistoryStore(dir);
    expect(reopened.getSummary('owner-a').retention).toMatchObject({
      cap: 1500,
      total: 1500,
      evictedCount: 2,
    });
    expect(reopened.getSummary('owner-b').total).toBe(3);
  });

  it('export MD/JSON declara retención y expulsadas', () => {
    const dir = tmp();
    const entries = Array.from({ length: 1500 }, (_, i) =>
      storedEntry(`a-${1499 - i}`, 'owner-a')
    );
    fs.writeFileSync(path.join(dir, 'execution-history.json'), JSON.stringify(entries));
    const store = new ExecutionHistoryStore(dir);
    recordOne(store, 'a-nuevo', 'owner-a');

    const md = store.exportMarkdown({ ownerUid: 'owner-a' });
    expect(md.content).toContain('Retención por dueño: 1500/1500');
    expect(md.content).toContain('Registros expulsados por tope de retención: 1');

    const json = JSON.parse(store.exportJson({ ownerUid: 'owner-a' }).content) as {
      metadata: { retention: { cap: number; total: number; evictedCount: number } };
    };
    expect(json.metadata.retention).toMatchObject({ cap: 1500, total: 1500, evictedCount: 1 });
  });
});

describe('Fase 28 · línea de tiempo con omitidos contados', () => {
  it('30 eventos dejan 25 visibles y 5 omitidos declarados en el registro', () => {
    const store = new ExecutionHistoryStore(tmp());
    let entry = recordOne(store, 'exec-timeline', 'owner-a');
    for (let i = 1; i < 30; i += 1) {
      entry = store.record({
        id: 'exec-timeline',
        ownerUid: 'owner-a',
        source: 'chat',
        agentName: 'Agente',
        operation: 'op',
        providerName: 'Proveedor',
        modelId: 'modelo',
        status: 'running',
        durationMs: i,
        timelineMessage: `paso ${i}`,
      });
    }
    expect(entry.timeline).toHaveLength(25);
    expect(entry.timelineDroppedCount).toBe(5);
    expect(timelineDroppedLabel(entry.timelineDroppedCount)).toBe(
      '5 eventos antiguos omitidos por tope 25'
    );
    const md = store.exportMarkdown({ ownerUid: 'owner-a' });
    expect(md.content).toContain('5 evento(s) antiguo(s) omitido(s) por tope 25');
  });
});

const RUNS: GlobalRunLike[] = [
  {
    id: 'r1',
    instruction: 'Crear la biblioteca',
    status: 'completed',
    finalSynthesis: 'Biblioteca lista',
    projectPath: '/proyectos/biblioteca',
    sessionTitle: 'Sesión uno',
    rounds: [
      { executions: [{ agentName: 'Arquitecto' }, { agentName: 'Codificador' }] },
      { executions: [{ agentName: 'Codificador' }, { agentName: 'Revisor' }] },
    ],
  },
  {
    id: 'r2',
    instruction: 'Arreglar el login',
    status: 'error',
    finalSynthesis: 'Falló el proveedor',
    sessionTitle: 'Sesión dos',
    sessionProjectPath: '/proyectos/biblioteca',
    rounds: [{ executions: [{ agentName: 'Codificador' }] }],
  },
  {
    id: 'r3',
    instruction: 'Inventario nuevo',
    status: 'cancelled',
    sessionTitle: 'Sesión tres',
    sessionProjectPath: '/proyectos/inventario',
    rounds: [],
  },
  { id: 'r4', instruction: 'Seguir', status: 'running', sessionTitle: 'Sesión cuatro' },
  { id: 'r5', instruction: 'Pausada', status: 'paused', sessionTitle: 'Sesión cinco' },
];

describe('Fase 28 · Chat Global y Conversaciones (utilidades)', () => {
  it('contadores de corridas suman el total', () => {
    const counts = countGlobalRuns(RUNS);
    expect(counts).toMatchObject({
      total: 5,
      completed: 1,
      error: 1,
      cancelled: 1,
      running: 1,
      paused: 1,
      other: 0,
    });
    const sum =
      GLOBAL_RUN_STATUSES.reduce((acc, status) => acc + counts[status], 0) + counts.other;
    expect(sum).toBe(counts.total);
    // Un estado desconocido no rompe la suma: se declara como otro.
    const weird = countGlobalRuns([...RUNS, { status: 'inventado' }]);
    expect(weird.other).toBe(1);
    expect(
      GLOBAL_RUN_STATUSES.reduce((acc, status) => acc + weird[status], 0) + weird.other
    ).toBe(weird.total);
  });

  it('buscar texto, filtrar por resultado y por proyecto', () => {
    expect(filterGlobalRuns(RUNS, { search: 'biblioteca' }).map((r) => r.id)).toEqual(['r1']);
    expect(filterGlobalRuns(RUNS, { search: 'PROVEEDOR' }).map((r) => r.id)).toEqual(['r2']);
    expect(filterGlobalRuns(RUNS, { status: 'error' }).map((r) => r.id)).toEqual(['r2']);
    expect(filterGlobalRuns(RUNS, { project: '/proyectos/biblioteca' }).map((r) => r.id)).toEqual([
      'r1',
      'r2',
    ]);
    expect(
      filterGlobalRuns(RUNS, { search: 'login', status: 'completed' })
    ).toHaveLength(0);
    expect(globalRunProjects(RUNS)).toEqual(['/proyectos/biblioteca', '/proyectos/inventario']);
    expect(globalRunAgents(RUNS[0])).toEqual(['Arquitecto', 'Codificador', 'Revisor']);
    expect(globalRunAgents(RUNS[3])).toEqual([]);
  });

  it('conversaciones se buscan por título y resultados suman', () => {
    const convs = [{ title: 'Plan de estudio' }, { title: 'Receta' }, { title: 'PLAN B' }];
    expect(filterConversationsByTitle(convs, 'plan').map((c) => c.title)).toEqual([
      'Plan de estudio',
      'PLAN B',
    ]);
    expect(filterConversationsByTitle(convs, '  ')).toHaveLength(3);
    const outcomes = countExecutionOutcomes([
      { outcome: 'good' },
      { outcome: 'bad' },
      { outcome: 'active' },
      { outcome: 'good' },
    ]);
    expect(outcomes).toEqual({ total: 4, good: 2, bad: 1, active: 1 });
    expect(outcomes.good + outcomes.bad + outcomes.active).toBe(outcomes.total);
  });
});

describe('Fase 28 · cableado en pantalla y servidor', () => {
  const tab = fs.readFileSync(
    path.join(process.cwd(), 'src/components/HistoryTab.tsx'),
    'utf8'
  );
  const server = fs.readFileSync(
    path.join(process.cwd(), 'server/executionHistory.ts'),
    'utf8'
  );

  it('la pantalla declara retención, carga 120 y timeline omitido', () => {
    expect(tab).toContain('summarizeRetention(execSummary.retention');
    expect(tab).toContain('Retención: {retention.label}');
    expect(tab).toContain('expulsada(s) por tope');
    expect(tab).toContain('groupLoadLabel(executions.length, totalCount)');
    expect(tab).toContain('HISTORY_GROUP_LOAD_CAP');
    expect(tab).toContain('timelineDroppedLabel(entry.timelineDroppedCount)');
  });

  it('Chat Global busca, filtra, cuenta y detalla; Conversaciones busca', () => {
    expect(tab).toContain('filterGlobalRuns(allRuns');
    expect(tab).toContain('countGlobalRuns(allRuns)');
    expect(tab).toContain('Filtrar corridas por resultado');
    expect(tab).toContain('Filtrar corridas por proyecto');
    expect(tab).toContain('Ver detalle');
    expect(tab).toContain('run.touchedFiles');
    expect(tab).toContain('run.orchestratorProvider');
    expect(tab).toContain('run.interruption');
    expect(tab).toContain('globalRunAgents(run)');
    expect(tab).toContain('filterConversationsByTitle(conversations, conversationSearch)');
    expect(tab).toContain('Buscar conversación por título');
  });

  it('el servidor ya no corta global: retiene por dueño y persiste la meta', () => {
    expect(server).toContain('execution-history-meta.json');
    expect(server).toContain('enforceRetention(resolvedOwner)');
    expect(server).not.toContain('slice(0, MAX_HISTORY_ENTRIES)');
    expect(server).toContain('timelineDroppedCount');
  });
});
