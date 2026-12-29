import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UsageTracker } from '../server/usageTracker.ts';
import { speedBadge } from '../src/utils/modelBadges.ts';

// Fase 19.6 · Desempate de última medición.
// CI GitHub 52573754300: la prueba de la Fase 19.4 falló porque las dos
// mediciones (24.9s vieja, 0.5s nueva) cayeron en el mismo milisegundo y
// el `>=` de getSummarySnapshot dejaba que la vieja pisara a la nueva al
// recorrer los records de nuevo a viejo. Aquí el reloj queda fijo para
// que el empate sea determinista, no una carrera.
describe('Fase 19.6 · Desempate de última medición', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('mismo timestamp: gana la última registrada (0.5s), no la vieja (24.9s)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T17:30:00.000Z'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase196-'));
    try {
      const tracker = new UsageTracker(dir);
      const base = { taskType: 'provider_test', providerName: 'Cohere', modelId: 'command-a-03-2025', estimatedInputTokens: 1, estimatedOutputTokens: 1 };
      const vieja = tracker.recordUsage({ ...base, latencyMs: 24_900, ok: true });
      const nueva = tracker.recordUsage({ ...base, latencyMs: 500, ok: true });
      // Empate exacto de milisegundo: el caso que rompió el CI.
      expect(nueva.timestamp).toBe(vieja.timestamp);
      const entry = tracker.getSummarySnapshot([]).byModel.find((m) => m.modelId === 'command-a-03-2025');
      expect(entry?.lastLatencyMs).toBe(500);
      expect(entry?.lastLatencyAt).toBe(vieja.timestamp);
      expect(speedBadge({ avgLatencyMs: entry?.avgLatencyMs, lastLatencyMs: entry?.lastLatencyMs, samples: entry?.requests }).label).toBe('Rápido · 0.5s');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('mismo timestamp al revés y fallo en empate: manda la última buena registrada', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T17:30:00.000Z'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase196-'));
    try {
      const tracker = new UsageTracker(dir);
      const base = { taskType: 'provider_test', providerName: 'Groq', modelId: 'qwen/qwen3.8-27b', estimatedInputTokens: 1, estimatedOutputTokens: 1 };
      tracker.recordUsage({ ...base, latencyMs: 500, ok: true });
      tracker.recordUsage({ ...base, latencyMs: 10_000, ok: true });
      // Fallo posterior en el mismo milisegundo: no pisa la última buena.
      tracker.recordUsage({ ...base, latencyMs: 300, ok: false, errorMessage: 'boom' });
      const entry = tracker.getSummarySnapshot([]).byModel.find((m) => m.modelId === 'qwen/qwen3.8-27b');
      expect(entry?.lastLatencyMs).toBe(10_000);
      expect(speedBadge({ avgLatencyMs: entry?.avgLatencyMs, lastLatencyMs: entry?.lastLatencyMs, samples: entry?.requests }).label).toBe('Lento · 10.0s');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('timestamp más nuevo sigue ganando aunque se registre después', () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase196-'));
    try {
      const tracker = new UsageTracker(dir);
      const base = { taskType: 'provider_test', providerName: 'Cohere', modelId: 'command-a-03-2025', estimatedInputTokens: 1, estimatedOutputTokens: 1 };
      vi.setSystemTime(new Date('2026-12-29T17:30:00.000Z'));
      tracker.recordUsage({ ...base, latencyMs: 24_900, ok: true });
      vi.setSystemTime(new Date('2026-12-29T17:30:01.000Z'));
      tracker.recordUsage({ ...base, latencyMs: 500, ok: true });
      const entry = tracker.getSummarySnapshot([]).byModel.find((m) => m.modelId === 'command-a-03-2025');
      expect(entry?.lastLatencyMs).toBe(500);
      expect(entry?.lastLatencyAt).toBe('2026-12-29T17:30:01.000Z');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
