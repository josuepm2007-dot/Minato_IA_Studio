/**
 * Fase 51 · Métricas por corrida.
 * Verifica el resumen que Historial muestra por corrida: tiempo por agente,
 * modelo/proveedor usado y dónde se bloqueó, sin tocar lógica de agentes.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatRunDuration, summarizeRunMetrics } from '../shared/runMetrics';

const base = {
  providerName: 'Cohere',
  modelId: 'command-a-03-2025',
  status: 'completed',
  durationMs: 1000,
};

describe('Fase 51 · métricas por corrida', () => {
  it('suma tiempo por agente y ordena del más lento al más rápido', () => {
    const metrics = summarizeRunMetrics([
      { ...base, agentName: 'Frontend Developer', durationMs: 4000 },
      { ...base, agentName: 'Frontend Developer', durationMs: 6000 },
      { ...base, agentName: 'Backend Developer', durationMs: 3000 },
    ]);
    expect(metrics.agents[0].agentName).toBe('Frontend Developer');
    expect(metrics.agents[0].totalMs).toBe(10000);
    expect(metrics.agents[0].calls).toBe(2);
    expect(metrics.slowest?.agentName).toBe('Frontend Developer');
    expect(metrics.totalAgentMs).toBe(13000);
  });

  it('declara modelo/proveedor usados, sin duplicar', () => {
    const metrics = summarizeRunMetrics([
      { ...base, agentName: 'Backend Developer' },
      { ...base, agentName: 'Backend Developer', providerName: 'Groq', modelId: 'gpt-oss' },
      { ...base, agentName: 'Backend Developer' },
    ]);
    expect(metrics.agents[0].models).toEqual([
      'Cohere/command-a-03-2025',
      'Groq/gpt-oss',
    ]);
  });

  it('dice dónde se bloqueó y la causa corta', () => {
    const metrics = summarizeRunMetrics([
      {
        ...base,
        agentName: 'Build Fixer',
        status: 'blocked',
        stage: 'reparación',
        componentOrFile: 'package.json',
        finalError: 'file_ownership_guard: pertenece a Frontend Developer\nmás detalle',
      },
      { ...base, agentName: 'Frontend Developer' },
    ]);
    expect(metrics.blockedAgents).toHaveLength(1);
    expect(metrics.blockedAgents[0].agentName).toBe('Build Fixer');
    expect(metrics.blockedAgents[0].blockedAt).toBe('reparación · package.json');
    expect(metrics.blockedAgents[0].blockedCause).toContain('file_ownership_guard');
    expect(metrics.blockedAgents[0].blockedCause).not.toContain('más detalle');
  });

  it('reloj de pared desde primer inicio a último fin; sin fechas, null honesto', () => {
    const withDates = summarizeRunMetrics([
      {
        ...base,
        agentName: 'A',
        timestamp: '2026-12-30T20:00:00.000Z',
        finishedAt: '2026-12-30T20:01:00.000Z',
      },
      {
        ...base,
        agentName: 'B',
        timestamp: '2026-12-30T20:00:30.000Z',
        durationMs: 90000,
      },
    ]);
    expect(withDates.wallClockMs).toBe(120000);
    const noDates = summarizeRunMetrics([{ ...base, agentName: 'A' }]);
    expect(noDates.wallClockMs).toBeNull();
  });

  it('formato de duración siempre con unidad legible', () => {
    expect(formatRunDuration(850)).toBe('850 ms');
    expect(formatRunDuration(22700)).toBe('22.7 s');
    expect(formatRunDuration(185000)).toBe('3 min 05 s');
    expect(formatRunDuration(null)).toBe('sin dato');
  });

  it('Historial muestra la tabla de métricas en la vista por corrida', () => {
    const ui = readFileSync('src/components/HistoryTab.tsx', 'utf8');
    expect(ui).toContain('summarizeRunMetrics');
    expect(ui).toContain('Dónde se bloqueó');
    expect(ui).toContain('más lento:');
  });
});
