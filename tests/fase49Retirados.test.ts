// Fase 49 · Retirados fuera para siempre y errores de la captura:
// 410/404 marca Inválido persistente y reemplazar la clave no lo revive;
// contexto demasiado grande recorta bajo el límite declarado (TPM);
// 503 enfría el modelo aunque haya claves sanas; clave inválida
// (incluida la frase de Pollinations) aísla hasta reemplazo, tras reiniciar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { UsageTracker } from '../server/usageTracker.ts';
import { resolveContextRetryBudget } from '../server/contextBudgetManager.ts';
import { classifyDetailedAiError } from '../server/resilience/keyEngine.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function tracker(): { t: UsageTracker; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase49-'));
  tmpDirs.push(dir);
  return { t: new UsageTracker(dir), dir };
}

describe('Fase 49 · retirados, saturación, contexto y clave inválida', () => {
  it('410 marca Inválido persistente y reemplazar la clave NO lo revive', () => {
    const { t, dir } = tracker();
    t.markPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'HTTP 410 Gone', 410, 'local');
    expect(t.getPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'local')).not.toBeNull();
    expect(t.getModelPricingClass('NVIDIA NIM', 'meta/llama-retirado', 'local')).toBe('invalido');
    expect(t.getIsolation('NVIDIA NIM', 'meta/llama-retirado', 'local')?.kind).toBe('permanente');

    // Guardar el proveedor / reemplazar clave (clearInvalidKey) no revive.
    t.clearInvalidKey('NVIDIA NIM', 'local');
    expect(t.getPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'local')).not.toBeNull();
    expect(t.getModelPricingClass('NVIDIA NIM', 'meta/llama-retirado', 'local')).toBe('invalido');

    // Persiste tras reiniciar.
    const reloaded = new UsageTracker(dir);
    expect(reloaded.getPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'local')).not.toBeNull();
    expect(reloaded.getModelPricingClass('NVIDIA NIM', 'meta/llama-retirado', 'local')).toBe('invalido');
  });

  it('solo reactivación manual por modelo lo devuelve', () => {
    const { t } = tracker();
    t.markPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'HTTP 410 Gone', 410, 'local');
    t.clearPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'local');
    expect(t.getPermanentGone('NVIDIA NIM', 'meta/llama-retirado', 'local')).toBeNull();
    expect(t.getModelPricingClass('NVIDIA NIM', 'meta/llama-retirado', 'local')).toBeNull();
    expect(t.getIsolation('NVIDIA NIM', 'meta/llama-retirado', 'local')).toBeNull();
  });

  it('503 saturación enfría el modelo aunque haya claves sanas', () => {
    const { t } = tracker();
    t.setHealthyKeyChecker(() => true);
    t.markCooldown(
      'Gemini AI Studio',
      'gemini-3.5-flash-lite',
      'rate_limit',
      'Saturación temporal en Gemini AI Studio (503): high demand',
      'local'
    );
    const cd = t.getCooldown('Gemini AI Studio', 'gemini-3.5-flash-lite', 'local');
    expect(cd).not.toBeNull();
    expect(cd!.until).toBeGreaterThan(Date.now());
    expect(t.getIsolation('Gemini AI Studio', 'gemini-3.5-flash-lite', 'local')?.kind).toBe('temporal');
    // Otro modelo del mismo proveedor no queda enfriado por este.
    expect(t.getCooldown('Gemini AI Studio', 'otro-modelo', 'local')).toBeNull();
  });

  it('contexto demasiado grande recorta bajo el límite TPM declarado', () => {
    const groq =
      'Request too large for model on tokens per minute (TPM): Limit 8000, Used 0, Requested 20000. Please reduce the length of the messages.';
    // 45% de 20000 = 9000 seguiría pasando el límite; debe bajar a 6000.
    expect(resolveContextRetryBudget(groq, 20000)).toBe(6000);
    expect(resolveContextRetryBudget('context_length_exceeded', 20000)).toBe(9000);
    expect(resolveContextRetryBudget('context_length_exceeded', 1000)).toBe(800);
  });

  it('clave inválida aísla hasta reemplazo y persiste tras reiniciar', () => {
    const { t, dir } = tracker();
    const cls = classifyDetailedAiError(
      '{"success":false,"error":{"message":"A valid API key is required. Get one at https://enter.pollinations.ai"}}'
    );
    expect(cls.category).toBe('invalid_key');

    t.markCooldown('Pollinations', 'openai', 'invalid_key', 'A valid API key is required', 'local');
    expect(t.isProviderKeyInvalid('Pollinations', 'local')).toBe(true);
    expect(t.getIsolation('Pollinations', 'openai', 'local')?.kind).toBe('clave_invalida');

    const reloaded = new UsageTracker(dir);
    expect(reloaded.isProviderKeyInvalid('Pollinations', 'local')).toBe(true);

    reloaded.clearInvalidKey('Pollinations', 'local');
    expect(reloaded.isProviderKeyInvalid('Pollinations', 'local')).toBe(false);
    expect(new UsageTracker(dir).isProviderKeyInvalid('Pollinations', 'local')).toBe(false);
  });
});
