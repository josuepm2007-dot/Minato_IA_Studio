// Fase 25.2 — tiempo de ejecución siempre.
// Josué (2026-12-30): «en todos los proveedores y modelos ejecute el
// tiempo de su ejecución, algunos omiten eso». Auditoría: Probar
// conexión ya medía (19.2), pero Clasificar/Revalidar perdían los
// segundos del fallo, probar una clave no los decía al fallar, la
// ruta /test podía responder sin latencyMs y health-check omitía
// proveedores en silencio.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyProgressLabel, revalidateSummaryLabel, runClassifyAll, runRevalidate } from '../src/utils/classifyAll';
import { speedBadge } from '../src/utils/modelBadges';

const read = (p: string) => readFileSync(p, 'utf8');

describe('Fase 25.2 tiempo siempre', () => {
  it('Clasificar: el fallo conserva sus segundos y el progreso los dice', async () => {
    const seen: number[] = [];
    const result = await runClassifyAll({
      models: ['m-falla', 'm-ok'],
      pauseMs: 0,
      testOne: async (m) => {
        if (m === 'm-falla') throw Object.assign(new Error('HTTP 429 cuota'), { data: { latencyMs: 300 } });
        return { ok: true, resolvedModel: m, latencyMs: 1900 };
      },
      apply: (_m, _cls, outcome) => seen.push(outcome.latencyMs!),
    });
    expect(result.lastLatencyMs).toBe(1900);
    expect(classifyProgressLabel(result)).toContain('último m-ok 1.9s');
    expect(seen).toEqual([1900]);
  });

  it('Clasificar/Revalidar: si testOne omite latencyMs, el runner mide igual', async () => {
    const c = await runClassifyAll({
      models: ['m1'], pauseMs: 0,
      testOne: async () => { throw new Error('timeout'); },
      apply: () => {},
    });
    expect(typeof c.lastLatencyMs).toBe('number');
    const r = await runRevalidate({
      entries: [{ model: 'm1', previous: 'gratis' }], pauseMs: 0,
      testOne: async (m) => ({ ok: true, resolvedModel: m }),
      apply: () => {},
    });
    expect(typeof r.lastLatencyMs).toBe('number');
    expect(revalidateSummaryLabel(r)).toContain('último m1');
  });

  it('insignia: fallo con segundos, última buena manda tras éxito', () => {
    expect(speedBadge({ lastTestFailedMs: 300 }).label).toBe('Falló · 0.3s');
    expect(speedBadge({ lastLatencyMs: 1900, samples: 1 }).label).toBe('Rápido · 1.9s');
  });

  it('pantalla: clasificar/revalidar propagan latencyMs del error y marcan Falló', () => {
    const tab = read('src/components/ProvidersTab.tsx');
    expect(tab.match(/d\?\.latencyMs/g)?.length).toBe(2);
    expect(tab).toContain('setLastTestFailed((prev) => ({ ...prev, [modelKey(providerKey, m)]: outcome.latencyMs! }))');
    expect(tab).toContain("typeof data.latencyMs === 'number'");
    expect(tab).toContain('último ${revalidateProgress.lastModel');
  });

  it('servidor: /test y probar clave siempre devuelven segundos, también al fallar temprano', () => {
    const routes = read('server/routes/providers.ts');
    expect(routes).toContain('const routeStartedAt = Date.now();');
    // Fase 26.1: la causa puede ser el aviso de local caído; segundos intactos.
    expect(routes).toContain('error: `Falló tras ${(latencyMs / 1000).toFixed(1)}s: ${localDown || cause}`');
    expect(routes).toContain('sin probar, 0.0s');
    const keys = read('server/providers/registryKeys.ts');
    expect(keys).toContain('e.latencyMs = Date.now() - keyTestStartedAt');
    expect(keys).toContain('message: `Falló tras ${(latencyMs / 1000).toFixed(1)}s:');
    expect(keys).toContain('operativa en ${(latencyMs / 1000).toFixed(1)}s');
  });

  it('probe autónomo: proveedor no encontrado ya no registra 0 fingido', () => {
    const mgr = read('server/autonomous/intelligentProviderManager.ts');
    expect(mgr).not.toContain('applyFailureToRecord(rec, rec.availableModels[0]?.id, cls, 0)');
  });
});
