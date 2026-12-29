// Fase 19.9 — El precio no se hereda.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { extractModelPriceSignal, trustsModelPriceSignal } from '../server/providers/modelPricing';
import { decideAutoClass } from '../src/utils/classifyAll';

describe('Fase 19.9 · el precio no se hereda ni se cree a cualquiera', () => {
  it('lista blanca en pricing: subcampos que no son precio por token no marcan De paga', () => {
    expect(extractModelPriceSignal({ pricing: { prompt: '0', completion: '0', request: 5, image: 1, web_search: 9 } })).toBe('gratis');
    expect(extractModelPriceSignal({ pricing: { input: 0, output: 0, discount: 3 } })).toBe('gratis');
    expect(extractModelPriceSignal({ pricing: { prompt: '0.000001', completion: '0', request: 0 } })).toBe('paga');
    expect(extractModelPriceSignal({ pricing: { request: 5 } })).toBeNull();
  });

  it('solo se confía el precio en proveedores que cobran de saldo', () => {
    expect(trustsModelPriceSignal('OpenRouter', 'https://openrouter.ai/api/v1')).toBe(true);
    expect(trustsModelPriceSignal('custom', 'https://openrouter.ai/api/v1')).toBe(true);
    expect(trustsModelPriceSignal('Pollinations', 'https://gen.pollinations.ai/v1')).toBe(true);
    expect(trustsModelPriceSignal('Groq', 'https://api.groq.com/openai/v1')).toBe(false);
    expect(trustsModelPriceSignal('OpenRouter', 'https://api.groq.com/openai/v1')).toBe(false);
    expect(trustsModelPriceSignal('Gemini', 'https://generativelanguage.googleapis.com/v1beta')).toBe(false);
  });

  it('caso Josué: entrada Groq con precio de lista no marca De paga; manda la prueba', () => {
    const groqEntry = {
      id: 'openai/gpt-oss-20b',
      context_window: 131072,
      max_completion_tokens: 65536,
      pricing: { prompt: '0.0000001', completion: '0.0000005' },
    };
    const signal = trustsModelPriceSignal('Groq', 'https://api.groq.com/openai/v1')
      ? extractModelPriceSignal(groqEntry)
      : null;
    expect(signal).toBeNull();
    expect(decideAutoClass('openai/gpt-oss-20b', { ok: true, resolvedModel: 'openai/gpt-oss-20b', latencyMs: 400, priceSignal: signal })).toBe('gratis');
    expect(decideAutoClass('openai/gpt-oss-20b', { ok: false, errorMessage: 'HTTP 402 requires more credits', priceSignal: signal })).toBe('paga');
  });

  it('OpenRouter con precio >0 sigue De paga aunque responda OK con saldo', () => {
    const entry = { id: 'openai/gpt-oss-20b', pricing: { prompt: '0.00000003', completion: '0.00000013' } };
    const signal = trustsModelPriceSignal('OpenRouter', 'https://openrouter.ai/api/v1')
      ? extractModelPriceSignal(entry)
      : null;
    expect(signal).toBe('paga');
    expect(decideAutoClass('openai/gpt-oss-20b', { ok: true, resolvedModel: 'openai/gpt-oss-20b', latencyMs: 400, priceSignal: signal })).toBe('paga');
  });

  it('UI: cambiar de proveedor limpia el precio heredado y la clave es proveedor::modelo', () => {
    const ui = fs.readFileSync(new URL('../src/components/ProvidersTab.tsx', import.meta.url), 'utf8');
    // loadProvider, applyPresetByName y handleNew limpian modelPricing.
    expect(ui.match(/setModelPricing\(\{\}\);/g)?.length).toBe(3);
    // Lecturas claveadas por proveedor, nunca por id suelto.
    expect(ui).not.toContain('modelPricing[m]');
    expect(ui).toContain('modelPricing[modelKey(providerKey, m)]');
    expect(ui).toContain('[modelKey(pricingProviderKey, id), signal]');
    const server = fs.readFileSync(new URL('../server/providers/registryAsk.ts', import.meta.url), 'utf8');
    expect(server).toContain('trustsModelPriceSignal(name, validatedUrl)');
  });
});
