// Fase 25.1 — Pollinations saldo = De paga.
// Josué lo vio en vivo (2026-12-30): «Saldo de Pollinations
// insuficiente para este modelo (requiere créditos Pollen…)» y el
// automático lo dejaba Desconocido. Causa: la causa de sustituto
// (Fase 19.5) solo reconocía 402/more credits; si un sustituto
// salvaba la prueba, el kind salía «otro» y Clasificar todos /
// Revalidar no tocaban la clase. Sin sustituto ya era De paga por
// la palabra «saldo» en el texto de error.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifySubstituteCause } from '../server/providers/substituteCause';
import { decideAutoClass, runClassifyAll, runRevalidate } from '../src/utils/classifyAll';

const POLLINATIONS =
  'Saldo de Pollinations insuficiente para este modelo (requiere créditos Pollen en enter.pollinations.ai). Cambia a otro proveedor como Groq, Gemini u OpenRouter.';

describe('Fase 25.1 Pollinations saldo = De paga', () => {
  it('la causa de sustituto reconoce saldo/Pollen como pago, sin HTTP 402', () => {
    const cause = classifySubstituteCause('modelo-pollen', POLLINATIONS);
    expect(cause.kind).toBe('pago');
    expect(cause.markInvalid).toBe(false);
    expect(cause.recommendationEs).toContain('De paga');
    expect(classifySubstituteCause('m', 'insufficient pollen balance').kind).toBe('pago');
    expect(classifySubstituteCause('m', 'That is more than your balance').kind).toBe('pago');
  });

  it('Clasificar todos: con sustituto y sin sustituto queda De paga', () => {
    // Con sustituto que salva la prueba: manda la causa del pedido.
    expect(
      decideAutoClass('modelo-pollen', {
        ok: true,
        resolvedModel: 'sustituto',
        substituteKind: classifySubstituteCause('modelo-pollen', POLLINATIONS).kind,
        errorMessage: POLLINATIONS,
      })
    ).toBe('paga');
    // Aunque el kind viniera «otro» de un servidor viejo, el detalle
    // que ahora pasa la pantalla clasifica por texto.
    expect(
      decideAutoClass('modelo-pollen', {
        ok: true,
        resolvedModel: 'sustituto',
        substituteKind: 'otro',
        errorMessage: POLLINATIONS,
      })
    ).toBe('paga');
    // Sin sustituto: fallo directo con segundos, como la captura.
    expect(
      decideAutoClass('modelo-pollen', { ok: false, errorMessage: `Falló tras 0.3s: ${POLLINATIONS}` })
    ).toBe('paga');
  });

  it('Revalidar: un Gratis que ahora pide Pollen pasa a De paga', async () => {
    const applied: Array<[string, string]> = [];
    const result = await runRevalidate({
      entries: [{ model: 'modelo-pollen', previous: 'gratis' }],
      pauseMs: 0,
      sleep: async () => {},
      testOne: async () => ({
        ok: true,
        resolvedModel: 'sustituto',
        substituteKind: 'pago',
        errorMessage: POLLINATIONS,
      }),
      apply: (m, cls) => applied.push([m, cls]),
    });
    expect(applied).toEqual([['modelo-pollen', 'paga']]);
    expect(result.cambiaron).toBe(1);
  });

  it('los temporales no se tocan: 429/503/timeout siguen pendientes', async () => {
    for (const errorMessage of ['HTTP 429 quota exceeded', 'HTTP 503 overloaded', 'timeout']) {
      expect(decideAutoClass('m', { ok: false, errorMessage })).toBeNull();
      expect(classifySubstituteCause('m', errorMessage).kind).not.toBe('pago');
    }
    const applied: string[] = [];
    const result = await runClassifyAll({
      models: ['m-cuota'],
      pauseMs: 0,
      sleep: async () => {},
      testOne: async () => ({ ok: false, errorMessage: 'HTTP 429 rate limit' }),
      apply: (m) => applied.push(m),
    });
    expect(applied).toEqual([]);
    expect(result.pendientes).toBe(1);
  });

  it('la pantalla pasa el detalle de la causa en ambas corridas', () => {
    const tab = readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(tab.match(/errorMessage: data\.substituteCause\?\.detail/g)).toHaveLength(2);
  });
});
