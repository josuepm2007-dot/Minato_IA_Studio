// Fase 50 · Ollama local de verdad: sonda real, respaldo verificado,
// apagado declarado honesto y modelo ligero para poca RAM.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  pickOllamaFallbackModel,
  probeOllamaLocal,
  RECOMMENDED_OLLAMA_MODEL,
} from '../server/ollamaLocal.ts';
import { PROVIDER_PRESETS } from '../server/providers/presets.ts';

const root = process.cwd();
const okFetch = (models: Array<{ name: string; size?: number }>) =>
  async () => ({ ok: true, status: 200, json: async () => ({ models }) });

describe('Fase 50 · Ollama local', () => {
  it('listo: responde /api/tags con latencia y modelo de respaldo instalado', async () => {
    const st = await probeOllamaLocal('http://127.0.0.1:11434/api/chat', {
      configuredModel: 'qwen3:8b',
      fetchFn: okFetch([{ name: 'qwen2.5-coder:3b', size: 1_900_000_000 }]),
    });
    expect(st.state).toBe('listo');
    expect(st.reachable).toBe(true);
    expect(typeof st.latencyMs).toBe('number');
    // El configurado no está instalado: manda el ligero recomendado real.
    expect(st.fallbackModel).toBe('qwen2.5-coder:3b');
    expect(st.messageEs).toContain('sin gastar claves');
  });

  it('apagado/no instalado: se declara honesto, sin fingir respaldo', async () => {
    const st = await probeOllamaLocal('http://127.0.0.1:11434/api/chat', {
      fetchFn: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:11434'); },
    });
    expect(st.state).toBe('apagado');
    expect(st.fallbackModel).toBeNull();
    expect(st.messageEs).toContain('no está encendido o no está instalado');
    expect(st.messageEs).toContain(RECOMMENDED_OLLAMA_MODEL);
    expect(st.messageEs).toContain('MINATO no lo instala solo');
  });

  it('encendido sin modelos: declarado, sugiere el ligero, no descarga nada', async () => {
    const st = await probeOllamaLocal('http://127.0.0.1:11434/api/chat', {
      fetchFn: okFetch([]),
    });
    expect(st.state).toBe('sin_modelos');
    expect(st.reachable).toBe(true);
    expect(st.fallbackModel).toBeNull();
    expect(st.messageEs).toContain('sin modelos instalados');
  });

  it('pick: configurado instalado manda; si no, el más pequeño por RAM', () => {
    const models = [
      { name: 'llama3.1:8b', sizeBytes: 4_700_000_000 },
      { name: 'qwen2.5:1.5b', sizeBytes: 986_000_000 },
    ];
    expect(pickOllamaFallbackModel(models, 'llama3.1:8b')).toBe('llama3.1:8b');
    expect(pickOllamaFallbackModel(models, 'no-esta:7b')).toBe('qwen2.5:1.5b');
    expect(pickOllamaFallbackModel([], 'x')).toBeNull();
  });

  it('URL no loopback se rechaza sin salir a la red', async () => {
    let called = false;
    const st = await probeOllamaLocal('http://192.168.1.50:11434/api/chat', {
      fetchFn: async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; },
    });
    expect(st.state).toBe('url_invalida');
    expect(called).toBe(false);
  });

  it('preset ligero y puente que verifica antes del reintento', () => {
    expect(PROVIDER_PRESETS.Ollama.model).toBe('qwen2.5-coder:3b');
    const bridge = fs.readFileSync(path.join(root, 'server/providerExecutionBridge.ts'), 'utf8');
    expect(bridge).toContain('probeOllamaLocal(cfg.url');
    expect(bridge).toContain('c.localVerified = true');
    const routes = fs.readFileSync(path.join(root, 'server/routes/providers.ts'), 'utf8');
    expect(routes).toContain("router.get('/local-status'");
    const ui = fs.readFileSync(path.join(root, 'src/components/ProvidersTab.tsx'), 'utf8');
    expect(ui).toContain('/api/providers/local-status');
    expect(ui).toContain('respaldo ${ollamaStatus.fallbackModel}');
  });
});
