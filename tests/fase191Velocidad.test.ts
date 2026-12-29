import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyModelSpeedLabel, classifyModelSpeed } from '../server/modelClassification.ts';
import { classifySpeed } from '../src/utils/modelBadges.ts';

describe('Fase 19.1 · Velocidad automática 4s/8s + apartado claro', () => {
  it('umbrales exactos de Josué en servidor y cliente', () => {
    for (const fn of [classifyModelSpeedLabel, classifySpeed]) {
      expect(fn({ avgLatencyMs: 1_000, samples: 1 })).toBe('rapido');
      expect(fn({ avgLatencyMs: 4_000, samples: 1 })).toBe('rapido');
      expect(fn({ avgLatencyMs: 4_100, samples: 1 })).toBe('regular');
      expect(fn({ avgLatencyMs: 8_000, samples: 1 })).toBe('regular');
      expect(fn({ avgLatencyMs: 8_100, samples: 1 })).toBe('lento');
      expect(fn({})).toBe('sin_medir');
      // Fase 19.3: la medición manda sobre el manual.
      expect(fn({ avgLatencyMs: 20_000, samples: 3, manualOverride: 'rapido' })).toBe('lento');
    }
  });

  it('router 14.9 no se rompe: 15/30s siguen mandando en selección', () => {
    expect(classifyModelSpeed({ tier: 'free', avgLatencyMs: 7_947, samples: 5 })).toBe('fast');
    expect(classifyModelSpeed({ tier: 'free', avgLatencyMs: 45_000, samples: 5 })).toBe('isolated_slow');
  });

  it('probar conexión mide, guarda medición y devuelve velocidad', () => {
    const ask = readFileSync('server/providers/registryAsk.ts', 'utf8');
    expect(ask).toContain("taskType: 'provider_test'");
    expect(ask).toContain('latencyMs');
    const route = readFileSync('server/routes/providers.ts', 'utf8');
    expect(route).toContain('classifyModelSpeedLabel({ avgLatencyMs: latencyMs, samples: 1 })');
    expect(route).toContain('Velocidad medida');
    const tab = readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(tab).toContain('setModelLatency');
    expect(tab).toContain('data.latencyMs');
  });

  it('apartado único: clasificación manual, rayita, velocidad automática', () => {
    const tab = readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(tab).toContain('Clasificación manual');
    expect(tab).toContain('<hr');
    expect(tab).toContain('Velocidad automática (1-4s rápido');
    expect(tab.indexOf('Clasificación manual')).toBeLessThan(tab.indexOf('<hr'));
    expect(tab.indexOf('<hr')).toBeLessThan(tab.indexOf('Velocidad automática'));
  });
});
