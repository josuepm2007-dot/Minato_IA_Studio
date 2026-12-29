import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyModelSpeedLabel } from '../server/modelClassification.ts';
import { classifyPricing, classifySpeed, PRICING_META, SPEED_META } from '../src/utils/modelBadges.ts';

describe('Fase 19 · Modelos neón + velocidad', () => {
  it('velocidad desde latencia real: rápido/regular/lento/sin medir', () => {
    // Fase 19.1: umbrales de Josué 1-4s rápido, >4-8s regular, >8s lento.
    expect(classifyModelSpeedLabel({ avgLatencyMs: 3_000, samples: 5 })).toBe('rapido');
    expect(classifyModelSpeedLabel({ avgLatencyMs: 6_000, samples: 5 })).toBe('regular');
    expect(classifyModelSpeedLabel({ avgLatencyMs: 20_000, samples: 5 })).toBe('lento');
    expect(classifyModelSpeedLabel({})).toBe('sin_medir');
    expect(classifySpeed({ avgLatencyMs: 3_000, samples: 5 })).toBe('rapido');
    expect(classifySpeed({})).toBe('sin_medir');
  });

  it('override manual de velocidad persiste vía clave compartida (Fase 19.3: con medición manda la medición)', () => {
    expect(classifyModelSpeedLabel({ manualOverride: 'rapido' })).toBe('rapido');
    expect(classifyModelSpeedLabel({ avgLatencyMs: 20_000, samples: 5, manualOverride: 'rapido' })).toBe('lento');
    const badges = readFileSync('src/utils/modelBadges.ts', 'utf8');
    expect(badges).toContain('minato-model-speed-overrides');
    expect(badges).toContain('minato-model-pricing-overrides');
  });

  it('clase paga/gratis/desconocido compartida, desconocido no es gratis', () => {
    expect(classifyPricing({ modelId: 'x:free' })).toBe('gratis');
    expect(classifyPricing({ modelId: 'gemini-4-hydrogen', tier: 'paid' })).toBe('paga');
    expect(classifyPricing({ modelId: 'gemini-3.7-flash' })).toBe('desconocido');
    expect(classifyPricing({ modelId: 'gemini-3.7-flash', manualOverride: 'gratis' })).toBe('gratis');
  });

  it('colores neón: gratis verde, desconocido naranja, paga rojo; velocidad 3 colores distintos', () => {
    expect(PRICING_META.gratis.badge).toContain('emerald');
    expect(PRICING_META.desconocido.badge).toContain('orange');
    expect(PRICING_META.paga.badge).toContain('rose');
    const speedColors = [SPEED_META.rapido.badge, SPEED_META.regular.badge, SPEED_META.lento.badge];
    expect(new Set(speedColors).size).toBe(3);
    expect(SPEED_META.rapido.badge).toContain('cyan');
    expect(SPEED_META.regular.badge).toContain('violet');
    expect(SPEED_META.lento.badge).toContain('fuchsia');
  });

  it('selector de Proveedores: panel visual con grupos, buscador, conteos e insignias', () => {
    const tab = readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(tab).toContain('role="listbox"');
    expect(tab).toContain('PRICING_META[g].header');
    expect(tab).toContain('speedBadge('); // Fase 19.2
    expect(tab).toContain('Buscar entre');
    expect(tab).not.toContain('Seleccionar modelo ({counts})');
  });

  it('inválido: cuarta clase morada tachada, botón y fuera del automático en servidor', () => {
    expect(classifyPricing({ modelId: 'nvidia/x', manualOverride: 'invalido' })).toBe('invalido');
    expect(PRICING_META.invalido.badge).toContain('purple');
    expect(PRICING_META.invalido.badge).toContain('line-through');
    const prov = readFileSync('src/components/ProvidersTab.tsx', 'utf8');
    expect(prov).toContain("'invalido'");
    expect(prov).toContain('/api/studio/invalid-models');
    const models = readFileSync('src/components/ModelsTab.tsx', 'utf8');
    expect(models).toContain('Marcar inválido');
    const route = readFileSync('server/routes/studio.ts', 'utf8');
    expect(route).toContain("'/studio/invalid-models'");
    expect(route).toContain('markPermanentGone');
    const tracker = readFileSync('server/usageTracker.ts', 'utf8');
    expect(tracker).toContain('INVÁLIDO automático');
  });

  it('módulo Modelos: mismas insignias, filtros clase/velocidad y aislamiento visible', () => {
    const tab = readFileSync('src/components/ModelsTab.tsx', 'utf8');
    expect(tab).toContain('PRICING_META[pricingOf(entry)]');
    expect(tab).toContain('speedBadge('); // Fase 19.2: insignia con segundos
    expect(tab).toContain('Filtrar por clase');
    expect(tab).toContain('Filtrar por velocidad');
    expect(tab).toContain('⛔ Aislado');
    expect(tab).toContain('/api/studio/usage');
  });
});
