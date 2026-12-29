import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageTracker } from '../server/usageTracker.ts';
import { classifyModelSpeedLabel } from '../server/modelClassification.ts';
import { classifySpeed, speedBadge } from '../src/utils/modelBadges.ts';

describe('Fase 19.4 · Última medición manda', () => {
  it('última gana al promedio: Lento 24.9s + prueba 0.5s = Rápido 0.5s al instante', () => {
    expect(speedBadge({ avgLatencyMs: 24_900, samples: 10 }).label).toBe('Lento · 24.9s');
    expect(speedBadge({ avgLatencyMs: 24_900, lastLatencyMs: 500, samples: 11 }).label).toBe('Rápido · 0.5s');
    expect(classifySpeed({ avgLatencyMs: 24_900, lastLatencyMs: 500, samples: 11 })).toBe('rapido');
    expect(classifyModelSpeedLabel({ avgLatencyMs: 24_900, lastLatencyMs: 500, samples: 11 })).toBe('rapido');
    // Y al revés: última lenta manda aunque el promedio sea rápido.
    expect(speedBadge({ avgLatencyMs: 1_500, lastLatencyMs: 10_000, samples: 5 }).label).toBe('Lento · 10.0s');
    // Manual solo sin medición; con última medición no tapa.
    expect(speedBadge({ manualOverride: 'lento', lastLatencyMs: 500, samples: 1 }).label).toBe('Rápido · 0.5s');
    expect(speedBadge({ manualOverride: 'lento' }).label).toBe('Lento (manual)');
  });

  it('byModel: lastLatencyMs es la última buena; un fallo no pisa la última buena', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase194-'));
    try {
      const tracker = new UsageTracker(dir);
      const base = { taskType: 'provider_test', providerName: 'Cohere', modelId: 'command-a-03-2025', estimatedInputTokens: 1, estimatedOutputTokens: 1 };
      tracker.recordUsage({ ...base, latencyMs: 24_900, ok: true });
      tracker.recordUsage({ ...base, latencyMs: 500, ok: true });
      let entry = tracker.getSummarySnapshot([]).byModel.find((m) => m.modelId === 'command-a-03-2025');
      expect(entry?.lastLatencyMs).toBe(500);
      expect(entry?.avgLatencyMs).toBe(12_700); // promedio sigue disponible, sin confundir
      // Fallo posterior: no pisa la última buena.
      tracker.recordUsage({ ...base, latencyMs: 300, ok: false, errorMessage: 'boom' });
      entry = tracker.getSummarySnapshot([]).byModel.find((m) => m.modelId === 'command-a-03-2025');
      expect(entry?.lastLatencyMs).toBe(500);
      expect(speedBadge({ avgLatencyMs: entry?.avgLatencyMs, lastLatencyMs: entry?.lastLatencyMs, samples: entry?.requests }).label).toBe('Rápido · 0.5s');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('UI: última medición en Proveedores/Modelos y aviso de backend viejo', () => {
    const providers = fs.readFileSync(path.join(process.cwd(), 'src/components/ProvidersTab.tsx'), 'utf8');
    expect(providers).toContain('lastLatencyMs: m.lastLatencyMs');
    expect(providers).toContain('lastLatencyMs: data.latencyMs!');
    expect(providers).toContain('servidor parece de una versión anterior');
    expect(providers).toContain('reinicia MINATO');
    const models = fs.readFileSync(path.join(process.cwd(), 'src/components/ModelsTab.tsx'), 'utf8');
    expect(models).toContain('lastLatencyMs: m.lastLatencyMs');
    expect(models).toContain('lastLatencyMs: lat?.lastLatencyMs');
  });
});
