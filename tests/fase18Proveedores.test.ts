// Fase 18 · Proveedores (módulo 6 de 17).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isNoKeyRotationProvider, KeyPoolManager } from '../server/resilience/keyEngine.ts';
import { UsageTracker } from '../server/usageTracker.ts';

const tmpDirs: string[] = [];
afterEach(() => { while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true }); });
function tmp(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase18-')); tmpDirs.push(d); return d; }
const src = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

describe('Fase 18 Proveedores', () => {
  it('1. UI dice la verdad sobre dónde viven las claves y confirma antes de borrar de Firestore', () => {
    const ui = src('src/components/ProvidersTab.tsx');
    expect(ui).not.toContain('solo en este navegador (localStorage)');
    expect(ui).not.toContain('permanentemente en este navegador');
    expect(ui).toContain('memoria del servidor');
    expect(ui).toContain('borra las claves respaldadas en Firestore. ¿Continuar?');
  });

  it('2. clave inválida aísla el proveedor hasta reemplazarla', () => {
    const t = new UsageTracker(tmp());
    t.markCooldown('Gemini AI Studio', 'gemini-x', 'invalid_key', 'API_KEY_INVALID');
    expect(t.getIsolation('Gemini AI Studio', 'gemini-x')?.kind).toBe('clave_invalida');
    expect(t.listIsolated().some((i) => i.kind === 'clave_invalida')).toBe(true);
    t.clearInvalidKey('Gemini AI Studio');
    expect(t.getIsolation('Gemini AI Studio', 'gemini-x')).toBeNull();
  });

  it('3. NVIDIA NIM rota respaldo; locales sin clave no', () => {
    expect(isNoKeyRotationProvider('NVIDIA NIM', 'openai_compatible', 'https://integrate.api.nvidia.com/v1')).toBe(false);
    expect(isNoKeyRotationProvider('Ollama', 'ollama')).toBe(true);
  });

  it('3b. límite diario se recupera solo tras el reset', () => {
    const pool = new KeyPoolManager(tmp());
    const cands = pool.syncProviderKeys('Groq', { type: 'openai_compatible', url: 'https://api.groq.com', model: 'm', key: 'k1', backupKeys: [] } as never);
    expect(cands.length).toBeGreaterThan(0);
    const rec = pool.getProviderKeyRecords('Groq')[0];
    rec.status = 'quota_exhausted'; rec.requiresManualReset = true; rec.recoverAt = Date.now() - 1000;
    pool.reconcileRecoveredKeys();
    expect(rec.status).not.toBe('quota_exhausted');
  });

  it('4. bóveda bloqueada: aviso único y estado visible (fallback a sanos en router)', () => {
    const core = src('server/providers/registryCore.ts');
    expect(core).toContain('aviso único de bóveda bloqueada');
    expect(core).toContain("credentialState = 'zk_vault_locked'");
  });

  it('5. probar conexión avisa cuota y sustituto no se guarda en silencio', () => {
    const ui = src('src/components/ProvidersTab.tsx');
    expect(ui).toContain('llamada real, consume cuota');
    expect(ui).toContain('modelo sustituto');
    expect(ui).toContain('¿Guardarlo como modelo del proveedor?');
  });

  it('6. uso con ventana temporal explícita', () => {
    const t = new UsageTracker(tmp());
    const snap = t.getSummarySnapshot([], undefined);
    expect(snap.window?.maxRecords).toBe(600);
    expect(snap.window?.label).toContain('Últimas 0 llamadas');
  });
});

import { classifyModelPricing, isPaidUntouchable } from '../server/modelClassification.ts';
describe('Fase 18 añadido: clasificación paga/gratis', () => {
  it('datos reales, sufijos y desconocido como paga', () => {
    expect(classifyModelPricing({ pricePerMillion: 0 })).toBe('gratis');
    expect(classifyModelPricing({ pricePerMillion: 2 })).toBe('paga');
    expect(classifyModelPricing({ modelId: 'x/y:free' })).toBe('gratis');
    expect(classifyModelPricing({ modelId: 'x.paid' })).toBe('paga');
    expect(classifyModelPricing({ modelId: 'misterio' })).toBe('desconocido');
    expect(classifyModelPricing({ modelId: 'misterio', manualOverride: 'gratis' })).toBe('gratis');
    expect(isPaidUntouchable({ tier: undefined })).toBe(true);
    expect(isPaidUntouchable({ tier: 'free' })).toBe(false);
    expect(isPaidUntouchable({ tier: 'paid', allowPaid: true })).toBe(false);
  });
  it('selector agrupado con buscador y conteos', () => {
    const ui = src('src/components/ProvidersTab.tsx');
    // Fase 19: la etiqueta y la clave viven en el módulo compartido.
    expect(src('src/utils/modelBadges.ts')).toContain('De paga (no se usa en automático');
    expect(src('src/utils/modelBadges.ts')).toContain('minato-model-pricing-overrides');
    expect(ui).toContain('PRICING_META');
    expect(ui).toContain('Buscar entre');
  });
});
