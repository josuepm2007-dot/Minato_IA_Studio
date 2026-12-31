// Fase 48 · Limpiar historial por rango: conteo previo, borrado real solo
// del dueño y retención honesta si el total supera el tope declarado.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ExecutionHistoryStore } from '../server/executionHistory.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function entry(id: string, ownerUid: string, ageMs: number) {
  return {
    id, ownerUid,
    timestamp: new Date(Date.now() - ageMs).toISOString(),
    source: 'chat', agentName: 'Agente', operation: 'op',
    providerName: 'Proveedor', modelId: 'modelo', outcome: 'good',
    status: 'completed', severity: 'info', durationMs: 10, retries: 0,
    keyRotations: 0, providerSwitches: [], recovered: false, timeline: [],
  };
}

function storeWith(entries: unknown[]): { store: ExecutionHistoryStore; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase48-'));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'execution-history.json'), JSON.stringify(entries));
  return { store: new ExecutionHistoryStore(dir), dir };
}

const H = 60 * 60 * 1000;

describe('Fase 48 · limpiar historial', () => {
  it('conteo previo por rango solo cuenta al dueño', () => {
    const { store } = storeWith([
      entry('a', 'dueno', 10 * 60 * 1000),
      entry('b', 'dueno', 5 * H),
      entry('c', 'dueno', 3 * 24 * H),
      entry('d', 'dueno', 30 * 24 * H),
      entry('e', 'otro', 10 * 60 * 1000),
    ]);
    const counts = store.clearPreview('dueno');
    expect(counts).toMatchObject({ hour: 1, day: 2, week: 3, all: 4, total: 4, overCap: 0 });
  });

  it('borra solo el rango y solo del dueño, y persiste', () => {
    const { store, dir } = storeWith([
      entry('a', 'dueno', 10 * 60 * 1000),
      entry('b', 'dueno', 5 * H),
      entry('e', 'otro', 10 * 60 * 1000),
    ]);
    expect(store.clearRange('dueno', 'hour')).toEqual({ deleted: 1, remaining: 1 });
    const reloaded = new ExecutionHistoryStore(dir);
    expect(reloaded.clearPreview('dueno').total).toBe(1);
    expect(reloaded.clearPreview('otro').total).toBe(1);
    expect(store.clearRange('dueno', 'all')).toEqual({ deleted: 1, remaining: 0 });
    expect(store.clearPreview('otro').total).toBe(1);
  });

  it('sin dueño no borra nada', () => {
    const { store } = storeWith([entry('a', 'dueno', 0)]);
    expect(store.clearRange('', 'all').deleted).toBe(0);
    expect(store.clearPreview('').total).toBe(0);
  });

  it('retención honesta: declara cuánto supera el tope', () => {
    const many = Array.from({ length: 1505 }, (_, i) => entry(`e${i}`, 'dueno', i * 1000));
    const { store } = storeWith(many);
    // Al cargar, el tope por dueño deja 1500 y cuenta las expulsadas.
    expect(store.retentionFor('dueno')).toMatchObject({ cap: 1500, total: 1500, evictedCount: 5 });
    expect(store.clearPreview('dueno').overCap).toBe(0);
  });

  it('la ruta exige confirmación y rango válido', () => {
    const src = fs.readFileSync('server/routes/intelligence.ts', 'utf8');
    expect(src).toContain("router.post('/executions/clear'");
    expect(src).toContain('confirm !== true');
    expect(src).toContain("router.get('/executions/clear-preview'");
    const ui = fs.readFileSync('src/components/HistoryTab.tsx', 'utf8');
    expect(ui).toContain('Limpiar historial');
    expect(ui).toContain('Última hora');
    expect(ui).toContain('onConfirm');
  });
});
