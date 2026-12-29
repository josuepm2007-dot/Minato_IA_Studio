// Fase 19.7 — Clasificar todos solo.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { decideAutoClass, runClassifyAll, classifyProgressLabel, type ClassifyTestOutcome } from '../src/utils/classifyAll';
import { classifySubstituteCause } from '../server/providers/substituteCause';

describe('Fase 19.7 · decisión automática', () => {
  it('OK él mismo → Gratis; 402 → Paga; 404/410 → Inválido; 429/503/timeout/clave → sin tocar', () => {
    expect(decideAutoClass('m1', { ok: true, resolvedModel: 'm1' })).toBe('gratis');
    expect(decideAutoClass('m2', { ok: false, errorMessage: 'Falló tras 1.2s: Saldo (HTTP 402): requires more credits' })).toBe('paga');
    expect(decideAutoClass('m3', { ok: false, errorMessage: 'HTTP 404 model_not_found' })).toBe('invalido');
    expect(decideAutoClass('m4', { ok: false, errorMessage: 'HTTP 410 decommissioned' })).toBe('invalido');
    expect(decideAutoClass('m5', { ok: false, errorMessage: 'HTTP 429 quota' })).toBeNull();
    expect(decideAutoClass('m6', { ok: false, errorMessage: 'HTTP 503 overloaded' })).toBeNull();
    expect(decideAutoClass('m7', { ok: false, errorMessage: 'timeout' })).toBeNull();
    expect(decideAutoClass('m8', { ok: false, errorMessage: 'API_KEY_INVALID' })).toBeNull();
  });

  it('sustituto nunca marca Gratis: manda la causa del pedido', () => {
    expect(decideAutoClass('m1', { ok: true, resolvedModel: 'sustituto', substituteKind: 'cuota' })).toBeNull();
    expect(decideAutoClass('m1', { ok: true, resolvedModel: 'sustituto', substituteKind: 'no_existe' })).toBe('invalido');
    expect(decideAutoClass('m1', { ok: true, resolvedModel: 'sustituto', substituteKind: 'pago' })).toBe('paga');
    expect(decideAutoClass('m1', { ok: true, resolvedModel: 'sustituto', substituteKind: 'timeout' })).toBeNull();
  });

  it('causa 402 en servidor se clasifica pago, no inválido', () => {
    const cause = classifySubstituteCause('m', 'HTTP 402: This request requires more credits', 402);
    expect(cause.kind).toBe('pago');
    expect(cause.markInvalid).toBe(false);
    expect(cause.recommendationEs).toContain('De paga');
  });
});

describe('Fase 19.7 · corrida secuencial reanudable', () => {
  it('clasifica, cuenta pendientes, pausa y detener conserva lo hecho', async () => {
    const outcomes: Record<string, ClassifyTestOutcome> = {
      a: { ok: true, resolvedModel: 'a', latencyMs: 500 },
      b: { ok: false, errorMessage: 'HTTP 402 more credits' },
      c: { ok: false, errorMessage: 'HTTP 429 quota' },
      d: { ok: true, resolvedModel: 'd' },
    };
    const applied: Array<[string, string]> = [];
    let pauses = 0;
    const result = await runClassifyAll({
      models: ['a', 'b', 'c', 'd'],
      testOne: async (m) => outcomes[m],
      apply: (m, cls) => { applied.push([m, cls]); },
      sleep: async () => { pauses += 1; },
      shouldStop: () => applied.length >= 2 && pauses >= 3,
    });
    expect(applied).toEqual([['a', 'gratis'], ['b', 'paga']]);
    expect(result.stopped).toBe(true);
    expect(result.done).toBe(3); // c pendiente, luego detiene antes de d
    expect(result.pendientes).toBe(1);
    expect(classifyProgressLabel(result)).toContain('1 gratis');
  });

  it('UI: botón Clasificar todos, confirmación de cuota, progreso y Detener', () => {
    const ui = fs.readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(ui).toContain('Clasificar todos');
    expect(ui).toContain('consume cuota');
    expect(ui).toContain('Detener');
    expect(ui).toContain('classifyProgressLabel');
    expect(ui).toContain("=== 'desconocido'"); // salta ya clasificados
  });
});
