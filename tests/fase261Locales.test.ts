// Fase 26.1 — apartado Locales en Proveedores.
// Josué (2026-12-30): «ayudame a clasificar bien los provedores que
// esten en uapartadpo de locales». Ollama/LM Studio/loopback/LAN van
// en «Locales · gratis en tu máquina», separados de Gratis de nube;
// nunca De paga ni Desconocido por falta de clave; local caído se
// dice claro con segundos y no se promete en automático.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyPricing, isLocalProvider, PRICING_META } from '../src/utils/modelBadges';
import { classifyProgressLabel, decideAutoClass, runClassifyAll, runRevalidate } from '../src/utils/classifyAll';
import { localProviderDownMessage } from '../server/localProviderPolicy.ts';
import { IntelligentProviderManager } from '../server/autonomous/intelligentProviderManager.ts';

const read = (p: string) => readFileSync(p, 'utf8');

describe('Fase 26.1 apartado Locales', () => {
  it('detección: Ollama, LM Studio, loopback y LAN son locales; Pollinations no', () => {
    expect(isLocalProvider({ name: 'Ollama', type: 'ollama', url: 'http://127.0.0.1:11434/api/chat' })).toBe(true);
    expect(isLocalProvider({ name: 'LM Studio', type: 'lm_studio', url: 'http://localhost:1234/v1' })).toBe(true);
    expect(isLocalProvider({ name: 'Mi PC', url: 'http://192.168.1.50:8080/v1' })).toBe(true);
    expect(isLocalProvider({ name: 'Casa', url: 'http://10.0.0.5:11434/api/chat' })).toBe(true);
    expect(isLocalProvider({ name: 'Pollinations', url: 'https://gen.pollinations.ai/v1' })).toBe(false);
    expect(isLocalProvider({ name: 'Groq', url: 'https://api.groq.com/openai/v1' })).toBe(false);
  });

  it('clase local manda sobre precio, tier y manual paga; solo Inválido manual sale', () => {
    expect(classifyPricing({ modelId: 'qwen3:8b', isLocal: true })).toBe('local');
    expect(classifyPricing({ modelId: 'x.paid', tier: 'paid', isLocal: true, manualOverride: 'paga' })).toBe('local');
    expect(classifyPricing({ modelId: 'qwen3:8b', isLocal: true, manualOverride: 'invalido' })).toBe('invalido');
    expect(PRICING_META.local.label).toBe('Locales · gratis en tu máquina');
  });

  it('Clasificar/Revalidar locales: nunca paga; caído queda pendiente', async () => {
    expect(decideAutoClass('qwen3:8b', { ok: true, resolvedModel: 'qwen3:8b', isLocal: true, priceSignal: 'paga' })).toBe('local');
    expect(decideAutoClass('qwen3:8b', { ok: false, isLocal: true, errorMessage: 'Error de conexión: connect ECONNREFUSED 127.0.0.1:11434' })).toBeNull();
    expect(decideAutoClass('qwen3:8b', { ok: false, isLocal: true, errorMessage: 'HTTP 402 saldo' })).toBeNull();
    const applied: string[] = [];
    const c = await runClassifyAll({
      models: ['qwen3:8b', 'llama3.2:3b'], pauseMs: 0,
      testOne: async (m) => m === 'qwen3:8b'
        ? { ok: true, resolvedModel: m, latencyMs: 1200, isLocal: true }
        : { ok: false, errorMessage: 'connect ECONNREFUSED 127.0.0.1:11434', latencyMs: 300, isLocal: true },
      apply: (_m, cls) => applied.push(cls),
    });
    expect(applied).toEqual(['local']);
    expect(c.local).toBe(1);
    expect(c.pendientes).toBe(1);
    expect(classifyProgressLabel(c)).toContain('1 locales');
    expect(classifyProgressLabel(c)).toContain('0.3s');
    const r = await runRevalidate({
      entries: [{ model: 'qwen3:8b', previous: 'local' }], pauseMs: 0,
      testOne: async () => ({ ok: false, errorMessage: 'HTTP 402 saldo Pollen', latencyMs: 200, isLocal: true }),
      apply: () => { throw new Error('no debe aplicar paga a un local'); },
    });
    expect(r.pendientes).toBe(1);
    expect(r.cambiaron).toBe(0);
  });

  it('local caído: aviso claro no abierto/instalado; nube no se disfraza', () => {
    const msg = localProviderDownMessage('Ollama', 'ollama', 'http://127.0.0.1:11434/api/chat', 'Error de conexión: connect ECONNREFUSED 127.0.0.1:11434');
    expect(msg).toContain('Ollama no está abierto o no está instalado');
    expect(msg).toContain('127.0.0.1:11434');
    expect(localProviderDownMessage('Groq', 'openai_compatible', 'https://api.groq.com/v1', 'connect ECONNREFUSED')).toBeNull();
    const route = read('server/routes/providers.ts');
    expect(route).toContain('localProviderDownMessage');
    expect(route).toContain('Falló tras ${(latencyMs / 1000).toFixed(1)}s: ${localDown || cause}');
  });

  it('automático: local sin verificar o caído no se promete; verificado sí', () => {
    let now = 1_000_000;
    const manager = new IntelligentProviderManager({ nowFn: () => now });
    manager.registerProvider({ providerId: 'Ollama', isLocal: true, isFree: true, authRequired: false, enabled: true, configured: true, baseUrl: 'http://127.0.0.1:11434/api/chat' });
    // Configurado pero nunca verificado: fuera incluso sin strict.
    expect(manager.getSelectableProviders('local', { strictVerifiedOnly: false }).map((e) => e.providerId)).not.toContain('Ollama');
    manager.recordExecutionFailure({ providerId: 'Ollama', modelId: 'qwen3:8b', error: new Error('connect ECONNREFUSED 127.0.0.1:11434'), latencyMs: 300 });
    expect(manager.getProviderState('Ollama')).toBe('UNAVAILABLE');
    now += 10 * 60_000; // expira cualquier circuito: sigue sin prometerse
    expect(manager.getProviderState('Ollama')).toBe('UNAVAILABLE');
    expect(manager.getSelectableProviders('local', { strictVerifiedOnly: false })).toHaveLength(0);
    manager.recordExecutionSuccess({ providerId: 'Ollama', modelId: 'qwen3:8b', latencyMs: 900, evidenceKind: 'local_socket' });
    expect(manager.getProviderState('Ollama')).toBe('AVAILABLE');
    expect(manager.getSelectableProviders('local').map((e) => e.providerId)).toContain('Ollama');
  });

  it('pantallas: tres apartados y grupo Locales en selector y Modelos', () => {
    const tab = read('src/components/ProvidersTab.tsx');
    expect(tab).toContain('Locales · gratis en tu máquina ({localConfigured.length})');
    expect(tab).toContain('<span>Gratis ({freeConfigured.length})</span>');
    expect(tab).not.toContain('Gratis / Local');
    expect(tab).toContain("(['local', 'gratis', 'desconocido', 'paga', 'invalido'] as const)");
    expect(tab).toContain('isLocal: currentIsLocal');
    const models = read('src/components/ModelsTab.tsx');
    expect(models).toContain('value="local"');
    expect(models).toContain('locales ·');
  });
});
