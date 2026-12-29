// Fase 19.8 — Revalidar clasificados.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import {
  runRevalidate,
  revalidateSummaryLabel,
  type AutoClass,
  type ClassifyTestOutcome,
  type RevalidateEntry,
} from '../src/utils/classifyAll';

const noSleep = async () => {};

describe('Fase 19.8 · transiciones al revalidar', () => {
  it('Gratis→402 Paga, Gratis→404 Inválido, Paga/Inválido que responde él mismo → Gratis', async () => {
    const entries: RevalidateEntry[] = [
      { model: 'a', previous: 'gratis' },
      { model: 'b', previous: 'gratis' },
      { model: 'c', previous: 'paga' },
      { model: 'd', previous: 'invalido' },
      { model: 'e', previous: 'invalido' },
    ];
    const outcomes: Record<string, ClassifyTestOutcome> = {
      a: { ok: false, errorMessage: 'Falló tras 0.2s: Saldo (HTTP 402): requires more credits' },
      b: { ok: false, errorMessage: 'HTTP 404 model_not_found' },
      c: { ok: true, resolvedModel: 'c', latencyMs: 900 },
      d: { ok: true, resolvedModel: 'd', latencyMs: 1200 },
      e: { ok: false, errorMessage: 'HTTP 410 decommissioned' },
    };
    const applied: Array<[string, AutoClass, AutoClass]> = [];
    const result = await runRevalidate({
      entries,
      testOne: async (m) => outcomes[m],
      apply: (m, cls, _outcome, previous) => { applied.push([m, cls, previous]); },
      sleep: noSleep,
    });
    expect(applied).toEqual([
      ['a', 'paga', 'gratis'],
      ['b', 'invalido', 'gratis'],
      ['c', 'gratis', 'paga'],
      ['d', 'gratis', 'invalido'],
      ['e', 'invalido', 'invalido'],
    ]);
    expect(result.cambiaron).toBe(4);
    expect(result.sinCambio).toBe(1);
    expect(result.pendientes).toBe(0);
    const label = revalidateSummaryLabel(result);
    expect(label).toContain('5 revalidados');
    expect(label).toContain('4 cambiaron');
    expect(label).toContain('a: Gratis→De paga');
    expect(label).toContain('d: Inválido→Gratis');
    expect(label).toContain('1 sin cambio');
    expect(label).toContain('0 pendientes temporales');
  });

  it('temporal 429/503/timeout/clave y sustituto temporal: clase anterior intacta, sin apply', async () => {
    const entries: RevalidateEntry[] = [
      { model: 'a', previous: 'gratis' },
      { model: 'b', previous: 'invalido' },
      { model: 'c', previous: 'paga' },
      { model: 'd', previous: 'gratis' },
    ];
    const outcomes: Record<string, ClassifyTestOutcome> = {
      a: { ok: false, errorMessage: 'HTTP 429 quota' },
      b: { ok: true, resolvedModel: 'sustituto', substituteKind: 'saturacion' },
      c: { ok: false, errorMessage: 'timeout' },
      d: { ok: false, errorMessage: 'API_KEY_INVALID' },
    };
    const applied: string[] = [];
    const result = await runRevalidate({
      entries,
      testOne: async (m) => outcomes[m],
      apply: (m) => { applied.push(m); },
      sleep: noSleep,
    });
    expect(applied).toEqual([]);
    expect(result.cambiaron).toBe(0);
    expect(result.sinCambio).toBe(0);
    expect(result.pendientes).toBe(4);
  });

  it('Inválido no se reactiva por sustituto: manda la causa del pedido', async () => {
    const applied: Array<[string, AutoClass]> = [];
    const result = await runRevalidate({
      entries: [
        { model: 'a', previous: 'invalido' },
        { model: 'b', previous: 'invalido' },
      ],
      testOne: async (m) => (m === 'a'
        ? { ok: true, resolvedModel: 'sustituto', substituteKind: 'cuota' }
        : { ok: true, resolvedModel: 'sustituto', substituteKind: 'pago' }),
      apply: (m, cls) => { applied.push([m, cls]); },
      sleep: noSleep,
    });
    // a: temporal → pendiente, sigue Inválido. b: existe pero cobra → Paga.
    expect(applied).toEqual([['b', 'paga']]);
    expect(result.pendientes).toBe(1);
    expect(result.changes).toEqual([{ model: 'b', from: 'invalido', to: 'paga' }]);
  });

  it('progreso en vivo, pausa y Detener conserva lo revalidado', async () => {
    const seen: string[] = [];
    let pauses = 0;
    const result = await runRevalidate({
      entries: [
        { model: 'a', previous: 'gratis' },
        { model: 'b', previous: 'gratis' },
        { model: 'c', previous: 'gratis' },
      ],
      testOne: async (m) => ({ ok: true, resolvedModel: m, latencyMs: 100 }),
      apply: () => {},
      sleep: async () => { pauses += 1; },
      shouldStop: () => pauses >= 1,
      onProgress: (p) => { if (p.current) seen.push(p.current); },
    });
    expect(result.stopped).toBe(true);
    expect(result.done).toBe(1);
    expect(result.sinCambio).toBe(1);
    expect(seen).toContain('a');
    expect(seen).not.toContain('c');
  });

  it('UI: botón Revalidar clasificados, confirmación de cuota, progreso, Detener y resumen', () => {
    const ui = fs.readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(ui).toContain('Revalidar clasificados');
    expect(ui).toContain('handleRevalidate');
    expect(ui).toContain('runRevalidate');
    expect(ui).toContain('revalidateSummaryLabel');
    expect(ui).toContain("!== 'desconocido'"); // solo ya clasificados
    expect(ui).toContain('clase anterior intacta');
    // El aislamiento del servidor se sincroniza en la revalidación:
    // invalid solo si la clase decidida es invalido.
    const handler = ui.slice(ui.indexOf('handleRevalidate'), ui.indexOf('handleFetchModels'));
    expect(handler).toContain("invalid: cls === 'invalido'");
    expect(handler).toContain('consume cuota');
    expect(handler).toContain('pauseMs: 1500');
  });
});

import { decideAutoClass } from '../src/utils/classifyAll';
import { extractModelPriceSignal } from '../server/providers/modelPricing';

describe('Fase 19.8 · precio real manda sobre la prueba', () => {
  it('extractor: OpenRouter pricing >0 paga, 0 gratis, -1 desconocido, paid_only paga', () => {
    expect(extractModelPriceSignal({ id: 'x', pricing: { prompt: '0.000001', completion: '0.000002' } })).toBe('paga');
    expect(extractModelPriceSignal({ id: 'x:free', pricing: { prompt: '0', completion: '0' } })).toBe('gratis');
    expect(extractModelPriceSignal({ id: 'x', pricing: { prompt: '-1', completion: '-1' } })).toBeNull();
    expect(extractModelPriceSignal({ id: 'x', paid_only: true })).toBe('paga');
    expect(extractModelPriceSignal({ id: 'x' })).toBeNull();
    expect(extractModelPriceSignal(null)).toBeNull();
  });

  it('con saldo: OK pero precio >0 → De paga, no Gratis (clasificar y revalidar)', async () => {
    expect(decideAutoClass('m', { ok: true, resolvedModel: 'm', priceSignal: 'paga' })).toBe('paga');
    expect(decideAutoClass('m', { ok: true, resolvedModel: 'm', priceSignal: 'gratis' })).toBe('gratis');
    expect(decideAutoClass('m', { ok: false, errorMessage: 'HTTP 429 quota', priceSignal: 'paga' })).toBe('paga');
    expect(decideAutoClass('m', { ok: false, errorMessage: 'HTTP 404 model_not_found', priceSignal: 'paga' })).toBe('invalido');
    expect(decideAutoClass('m', { ok: true, resolvedModel: 'm' })).toBe('gratis'); // sin precio: como hasta ahora

    const applied: Array<[string, AutoClass]> = [];
    const result = await runRevalidate({
      entries: [
        { model: 'a', previous: 'gratis' },
        { model: 'b', previous: 'invalido' },
        { model: 'c', previous: 'invalido' },
      ],
      testOne: async (m) => (m === 'a'
        ? { ok: true, resolvedModel: 'a', latencyMs: 800, priceSignal: 'paga' as const }
        : m === 'b'
          ? { ok: false, errorMessage: 'HTTP 429 quota', priceSignal: 'gratis' as const }
          : { ok: true, resolvedModel: 'c', latencyMs: 600, priceSignal: 'gratis' as const }),
      apply: (m, cls) => { applied.push([m, cls]); },
      sleep: noSleep,
    });
    // a: responde con saldo pero cuesta → Paga. b: precio 0 sin
    // responder → sigue Inválido pendiente. c: responde y precio 0 → Gratis.
    expect(applied).toEqual([['a', 'paga'], ['c', 'gratis']]);
    expect(result.pendientes).toBe(1);
    expect(result.changes).toEqual([
      { model: 'a', from: 'gratis', to: 'paga' },
      { model: 'c', from: 'invalido', to: 'gratis' },
    ]);
  });

  it('UI/servidor: pricing viaja de la API de modelos a la decisión', () => {
    const ui = fs.readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(ui).toContain('modelPricing');
    expect(ui).toContain('priceSignal: modelPricing[modelKey(providerKey, m)]'); // Fase 19.9: claveado por proveedor
    const route = fs.readFileSync('server/routes/providers.ts', 'utf8');
    expect(route).toContain('pricingOut');
    expect(route).toContain('pricing: Object.fromEntries(pricingOut)');
    const registry = fs.readFileSync('server/providers/registryAsk.ts', 'utf8');
    expect(registry).toContain('extractModelPriceSignal');
  });
});
