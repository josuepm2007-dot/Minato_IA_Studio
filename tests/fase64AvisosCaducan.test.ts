// Fase 64 · Avisos viejos que caducan.
// El Doctor avisaba para siempre por fallidas/bloqueadas viejas del
// historial (5 fallidas de diciembre sonando como problema actual).
// Criterio declarado: vigente = últimos 7 días; más viejo = caducado,
// declarado como conteo neutro, sin aviso. Nada se borra.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDoctorReport } from '../shared/doctorExecution.ts';
import { ExecutionHistoryStore } from '../server/executionHistory.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-01-01T19:00:00.000Z');

function entry(id: string, status: string, ageDays: number, ownerUid = 'dueno') {
  return {
    id, ownerUid,
    timestamp: new Date(NOW - ageDays * DAY).toISOString(),
    source: 'chat', agentName: 'Agente', operation: 'op',
    providerName: 'Proveedor', modelId: 'modelo',
    outcome: status === 'completed' ? 'good' : 'bad',
    status, severity: 'info', durationMs: 10, retries: 0,
    keyRotations: 0, providerSwitches: [], recovered: false, timeline: [],
  };
}

function storeWith(entries: unknown[]): ExecutionHistoryStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase64-'));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'execution-history.json'), JSON.stringify(entries));
  return new ExecutionHistoryStore(dir);
}

function doctorHistory(history: Parameters<typeof buildDoctorReport>[0]['history']) {
  const report = buildDoctorReport({
    generatedAt: new Date(NOW).toISOString(),
    providers: [{ name: 'Groq', model: 'm', enabled: true, configured: true, hasKey: true, pricingClass: 'gratis' }],
    availableProviders: ['Groq'],
    vault: { zkApplicable: false, operational: true, backupKeysCount: 1 },
    preview: { state: 'running', port: 43123 },
    history,
  });
  return report.checks.find((c) => c.id === 'history.execution');
}

describe('Fase 64 · avisos viejos que caducan', () => {
  it('resumen separa vigentes (≤7 días) de caducadas (>7 días), solo del dueño', () => {
    const store = storeWith([
      entry('f1', 'failed', 20), entry('f2', 'failed', 8),
      entry('b1', 'blocked', 30),
      entry('ok', 'completed', 1),
      entry('ajena', 'failed', 1, 'otro'),
    ]);
    const s = store.getSummary('dueno', NOW);
    expect(s.failed).toBe(2);
    expect(s.blocked).toBe(1);
    expect(s.recentFailed).toBe(0);
    expect(s.recentBlocked).toBe(0);
    expect(s.expiredFailed).toBe(2);
    expect(s.expiredBlocked).toBe(1);
    expect(s.warningWindowDays).toBe(7);
  });

  it('fallo de hoy sí avisa; el de hace 8 días ya caducó', () => {
    const store = storeWith([entry('hoy', 'failed', 0), entry('vieja', 'blocked', 8)]);
    const s = store.getSummary('dueno', NOW);
    expect(s.recentFailed).toBe(1);
    expect(s.recentBlocked).toBe(0);
    expect(s.expiredBlocked).toBe(1);
  });

  it('Doctor: solo caducadas = ok, declarado neutro, sin aviso', () => {
    const check = doctorHistory({
      total: 378, failed: 5, blocked: 0,
      recentFailed: 0, recentBlocked: 0, expiredFailed: 5, expiredBlocked: 0,
      warningWindowDays: 7, retentionCap: 1500, retentionTotal: 378,
    });
    expect(check?.status).toBe('ok');
    expect(check?.detail).toContain('5 fallida(s) caducada(s)');
    expect(check?.detail).toContain('7 días');
    expect(check?.detail).not.toContain('Aviso:');
  });

  it('Doctor: vigente avisa y caducadas no se mezclan en el aviso', () => {
    const check = doctorHistory({
      total: 50, failed: 6, blocked: 2,
      recentFailed: 1, recentBlocked: 2, expiredFailed: 5, expiredBlocked: 0,
      warningWindowDays: 7, retentionCap: 1500, retentionTotal: 50,
    });
    expect(check?.status).toBe('warning');
    expect(check?.detail).toContain('1 fallida(s) en los últimos 7 días');
    expect(check?.detail).toContain('2 bloqueada(s) en los últimos 7 días');
    expect(check?.detail).toContain('5 fallida(s) caducada(s)');
  });

  it('sin desglose por fecha (compatibilidad) se comporta como antes', () => {
    const check = doctorHistory({ total: 10, failed: 3, blocked: 0, retentionCap: 1500, retentionTotal: 10 });
    expect(check?.status).toBe('warning');
    expect(check?.detail).toContain('3 fallida(s) en el historial');
  });
});
