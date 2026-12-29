import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProviderRegistry } from '../server/providers.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import {
  SPEED_OVERRIDES_KEY,
  classifySpeed,
  modelKey,
  readOverrides,
  speedBadge,
  writeOverride,
} from '../src/utils/modelBadges.ts';

describe('Fase 19.3 · La medición manda', () => {
  it('override viejo + medición real: insignia automática con segundos, sin (manual)', () => {
    // Caso Groq de Josué: qwen/allam «Rápido (manual)» sin segundos.
    expect(speedBadge({ manualOverride: 'rapido' }).label).toBe('Rápido (manual)');
    expect(
      speedBadge({ manualOverride: 'rapido', avgLatencyMs: 6_200, samples: 1 }).label
    ).toBe('Regular · 6.2s');
    expect(classifySpeed({ manualOverride: 'rapido', avgLatencyMs: 9_500, samples: 2 })).toBe('lento');
    expect(classifySpeed({ manualOverride: 'lento' })).toBe('lento');
  });

  it('botón Automática limpia el override y la clave va con trim', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    writeOverride(SPEED_OVERRIDES_KEY, ' Groq ', ' qwen/qwen3.8-27b ', 'rapido');
    expect(readOverrides(SPEED_OVERRIDES_KEY)[modelKey('Groq', 'qwen/qwen3.8-27b')]).toBe('rapido');
    // Lo que hace el botón «Automática» y la prueba exitosa:
    writeOverride(SPEED_OVERRIDES_KEY, 'Groq', 'qwen/qwen3.8-27b', null);
    expect(readOverrides(SPEED_OVERRIDES_KEY)).toEqual({});
    expect(modelKey(' Groq ', ' allam-2-7b ')).toBe('Groq::allam-2-7b');
  });

  it('fallo temprano de validación también lleva segundos', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase193-'));
    try {
      const registry = new ProviderRegistry(new UsageTracker(dir));
      // Sin clave en proveedor remoto: falla antes de llamar al proveedor.
      const err = await registry
        .testConnection('Groq', {
          type: 'auto',
          url: 'https://api.groq.com/openai/v1',
          model: 'allam-2-7b',
          key: '',
        })
        .then(
          () => null,
          (e: unknown) => e as Error & { latencyMs?: number; testedModel?: string }
        );
      expect(err).toBeInstanceOf(Error);
      expect(typeof err?.latencyMs).toBe('number');
      expect(err?.latencyMs).toBeGreaterThanOrEqual(0);
      expect(err?.testedModel).toBe('allam-2-7b');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('UI: botón Automática, contador en vivo y limpieza al probar', () => {
    const ui = fs.readFileSync(path.join(process.cwd(), 'src/components/ProvidersTab.tsx'), 'utf8');
    expect(ui).toContain('>Automática</button>');
    expect(ui).toContain('Probando... ${testingSeconds.toFixed(1)}s');
    expect(ui).toContain('writeOverride(SPEED_OVERRIDES_KEY, providerKey, m, null)');
  });
});
