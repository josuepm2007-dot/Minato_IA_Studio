// Fase 44 · Doctor con prueba real opcional: sin confirmación no se
// prueba nada ni se gasta cuota; solo Gratis confirmados + Locales;
// De paga/Desconocido/Inválido/aislados fuera; segundos siempre.
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDoctorRealProbePlan,
  type DoctorProviderInput,
  type DoctorRealProbeTarget,
} from '../shared/doctorExecution.ts';
import {
  doctorRealProbeSummaryLabel,
  runDoctorRealProbe,
} from '../src/utils/doctorRealProbe.ts';

const NOW = '2026-12-30T23:30:00.000Z';

function providers(): DoctorProviderInput[] {
  return [
    { name: 'Groq', model: 'llama-3.3-70b', type: 'openai', url: 'https://api.groq.com/openai/v1', enabled: true, configured: true, pricingClass: 'gratis' },
    { name: 'Ollama', model: 'qwen2.5-coder:3b', type: 'ollama', url: 'http://127.0.0.1:11434', enabled: true, configured: true, isLocal: true },
    { name: 'Pago', model: 'gpt-x', enabled: true, configured: true, pricingClass: 'paga' },
    // Tier free del catálogo NO confirma gratis: sin clase = desconocido.
    { name: 'Nuevo', model: 'modelo-nuevo', enabled: true, configured: true, tier: 'free', accessTier: 'free' },
    { name: 'Muerto', model: 'modelo-410', enabled: true, configured: true, pricingClass: 'invalido' },
    { name: 'Aislado', model: 'gratis-aislado', enabled: true, configured: true, pricingClass: 'gratis', isolatedKind: 'permanente', isolatedReason: '410 Gone' },
    { name: 'Apagado', model: 'x', enabled: false, configured: true, pricingClass: 'gratis' },
    { name: 'SinClave', model: 'y', enabled: true, configured: false, pricingClass: 'gratis' },
  ];
}

describe('Fase 44 · plan sin cuota: solo Gratis confirmados + Locales', () => {
  it('incluye gratis confirmado y local; excluye paga/desconocido/inválido/aislado con causa', () => {
    const plan = buildDoctorRealProbePlan(providers(), NOW);
    expect(plan.targets.map((t) => `${t.provider}:${t.kind}`)).toEqual([
      'Groq:gratis',
      'Ollama:local',
    ]);
    expect(plan.counts).toEqual({ total: 2, gratis: 1, local: 1, quotaTargets: 1, excluded: 6 });
    const byProvider = Object.fromEntries(plan.excluded.map((e) => [e.provider, e.reason]));
    expect(byProvider).toEqual({
      Pago: 'paga',
      Nuevo: 'desconocido',
      Muerto: 'invalido',
      Aislado: 'aislado',
      Apagado: 'deshabilitado',
      SinClave: 'sin_configurar',
    });
    expect(plan.warning).toContain('consumirá cuota');
    expect(plan.warning).toContain('1 modelo(s) Gratis');
    expect(plan.warning).toContain('De paga y Desconocido quedan fuera');
    expect(plan.warning).toContain('Sin tu confirmación explícita no se prueba nada');
    expect(plan.declarations.join(' ')).toContain('no hay opt-in para De paga');
  });

  it('sin elegibles: plan vacío honesto, cero cuota', () => {
    const plan = buildDoctorRealProbePlan(
      [{ name: 'Pago', model: 'x', enabled: true, configured: true, pricingClass: 'paga' }],
      NOW
    );
    expect(plan.targets).toHaveLength(0);
    expect(plan.counts.quotaTargets).toBe(0);
    expect(plan.warning).toContain('no se gastará cuota');
  });
});

const target = (over: Partial<DoctorRealProbeTarget> = {}): DoctorRealProbeTarget => ({
  provider: 'Groq',
  model: 'llama-3.3-70b',
  kind: 'gratis',
  consumesQuota: true,
  ...over,
});

describe('Fase 44 · corrida: puerta de confirmación y segundos siempre', () => {
  it('sin confirmación no prueba nada: testOne jamás se llama', async () => {
    const testOne = vi.fn(async () => ({ ok: true, latencyMs: 1000 }));
    const run = await runDoctorRealProbe({
      confirmed: false,
      targets: [target()],
      testOne,
      pauseMs: 0,
    });
    expect(testOne).not.toHaveBeenCalled();
    expect(run.started).toBe(false);
    expect(run.results).toHaveLength(0);
    expect(doctorRealProbeSummaryLabel(run)).toContain('ni se gastó cuota');
  });

  it('paga/desconocido/inválido/aislado se descartan aunque el plan venga manipulado', async () => {
    const testOne = vi.fn(async (t: DoctorRealProbeTarget) => ({
      ok: true,
      resolvedModel: t.model,
      latencyMs: 2000,
    }));
    const run = await runDoctorRealProbe({
      confirmed: true,
      targets: [
        target(),
        target({ provider: 'Pago', model: 'x', kind: 'paga' as never }),
        target({ provider: 'Nuevo', model: 'y', kind: 'desconocido' as never }),
        { ...target({ provider: 'Aislado', model: 'z' }), isolatedKind: 'permanente' } as DoctorRealProbeTarget,
        { ...target({ provider: 'Oculto', model: 'w' }), pricingClass: 'paga' } as DoctorRealProbeTarget,
      ],
      testOne,
      pauseMs: 0,
    });
    expect(testOne).toHaveBeenCalledTimes(1);
    expect(run.skippedIneligible).toBe(4);
    expect(run.results[0].secondsLabel).toBe('Respondió · 2.0s');
    expect(run.results[0].speedLabel).toBe('Rápido');
    expect(run.results[0].decidedClass).toBe('gratis');
  });

  it('éxito y fallo llevan segundos; 402→paga, 410→inválido, temporal sin tocar', async () => {
    const applied: Array<[string, string]> = [];
    const outcomes: Record<string, { ok: boolean; latencyMs: number; errorMessage?: string; resolvedModel?: string }> = {
      ok: { ok: true, resolvedModel: 'ok', latencyMs: 6500 },
      pago: { ok: false, latencyMs: 1200, errorMessage: 'HTTP 402: insufficient balance, more credits needed' },
      muerto: { ok: false, latencyMs: 800, errorMessage: 'HTTP 410 Gone: model decommissioned' },
      saturado: { ok: false, latencyMs: 30_000, errorMessage: 'HTTP 429 rate limit' },
    };
    const run = await runDoctorRealProbe({
      confirmed: true,
      targets: ['ok', 'pago', 'muerto', 'saturado'].map((m) => target({ model: m })),
      testOne: async (t) => outcomes[t.model],
      apply: (t, cls) => applied.push([t.model, cls]),
      pauseMs: 0,
    });
    const byModel = Object.fromEntries(run.results.map((r) => [r.model, r]));
    expect(byModel.ok.secondsLabel).toBe('Respondió · 6.5s');
    expect(byModel.ok.speedLabel).toBe('Regular');
    expect(byModel.pago.secondsLabel).toBe('Falló · 1.2s');
    expect(byModel.pago.decidedClass).toBe('paga');
    expect(byModel.muerto.secondsLabel).toBe('Falló · 0.8s');
    expect(byModel.muerto.decidedClass).toBe('invalido');
    expect(byModel.saturado.secondsLabel).toBe('Falló · 30.0s');
    expect(byModel.saturado.decidedClass).toBeNull();
    expect(byModel.saturado.detail).toContain('sin tocar');
    // El temporal no se persiste: clase y velocidad anteriores intactas.
    expect(applied).toEqual([
      ['ok', 'gratis'],
      ['pago', 'paga'],
      ['muerto', 'invalido'],
    ]);
    expect(run.counts).toEqual({ ok: 1, failed: 3, substitute: 0, pending: 1 });
  });

  it('sustituto no finge OK del pedido y local caído queda sin tocar', async () => {
    const run = await runDoctorRealProbe({
      confirmed: true,
      targets: [
        target({ model: 'pedido' }),
        target({ provider: 'Ollama', model: 'qwen', kind: 'local', consumesQuota: false }),
      ],
      testOne: async (t) =>
        t.kind === 'local'
          ? { ok: false, latencyMs: 500, errorMessage: 'connect ECONNREFUSED 127.0.0.1:11434' }
          : { ok: true, resolvedModel: 'sustituto', substituteKind: 'cuota', errorMessage: '429', latencyMs: 3000 },
      pauseMs: 0,
    });
    expect(run.results[0].status).toBe('substitute');
    expect(run.results[0].secondsLabel).toContain('Sustituto respondió · 3.0s');
    expect(run.results[0].speedLabel).toBeNull();
    expect(run.results[0].decidedClass).toBeNull();
    expect(run.results[1].secondsLabel).toBe('Falló · 0.5s');
    expect(run.results[1].decidedClass).toBeNull();
  });

  it('detenible entre modelos: lo hecho queda, el resto no se prueba', async () => {
    let stop = false;
    const testOne = vi.fn(async (t: DoctorRealProbeTarget) => {
      stop = true;
      return { ok: true, resolvedModel: t.model, latencyMs: 1000 };
    });
    const run = await runDoctorRealProbe({
      confirmed: true,
      targets: [target({ model: 'a' }), target({ model: 'b' }), target({ model: 'c' })],
      testOne,
      shouldStop: () => stop,
      pauseMs: 0,
    });
    expect(testOne).toHaveBeenCalledTimes(1);
    expect(run.stopped).toBe(true);
    expect(run.results).toHaveLength(1);
  });
});

describe('Fase 44 · conexión servidor/UI sin duplicar la prueba', () => {
  it('ruta de plan sin cuota, UI con confirmación y reuso de /providers/test', () => {
    const root = path.resolve(__dirname, '..');
    const intelligence = fs.readFileSync(path.join(root, 'server/routes/intelligence.ts'), 'utf8');
    expect(intelligence).toContain("router.get('/doctor/real-probe-plan'");
    expect(intelligence).toContain('buildDoctorRealProbePlan');
    // El plan no llama a modelos: testConnection no vive en intelligence.
    expect(intelligence).not.toContain('testConnection');
    const inventory = fs.readFileSync(path.join(root, 'docs/ROUTE-INVENTORY.md'), 'utf8');
    expect(inventory).toContain('/api/intelligence/doctor/real-probe-plan');
    // 407 en la Fase 44; 409 desde la Fase 45 (actualizador: status+apply).
    expect(inventory).toContain('409');

    const panel = fs.readFileSync(path.join(root, 'src/components/DoctorPanel.tsx'), 'utf8');
    expect(panel).toContain('Probar modelos reales (opcional)');
    expect(panel).toContain('gastar cuota');
    expect(panel).toContain('Cancelar (no gastar)');
    expect(panel).toContain("apiFetch('/api/providers/test'");
    expect(panel).toContain('runDoctorRealProbe');
    expect(panel).toContain('Detener');
  });
});
