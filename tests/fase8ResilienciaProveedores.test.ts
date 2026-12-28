import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encryptSecretForUser, resetVaultCacheForTest } from '../server/credentialService.ts';
import { ExecutionHistoryStore } from '../server/executionHistory.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { classifyDetailedAiError } from '../server/resilience/keyEngine.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import {
  confirmZkVaultCreation,
  initiateZkVaultCreation,
  lockZkVault,
  resetZkVaultStateForTests,
} from '../server/zeroKnowledgeVault.ts';

const TEST_KDF = { N: 4096, r: 8, p: 1, keyLen: 32 };
const GROQ_TPD =
  'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_test` service tier `on_demand` on tokens per day (TPD): Limit 200000, Used 199900. Please try again in 42m0s.';

describe('Fase 8 — resiliencia de proveedores', () => {
  const tempDirs: string[] = [];
  const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase8-'));
    tempDirs.push(dir);
    return dir;
  };
  beforeEach(() => {
    resetZkVaultStateForTests();
    resetVaultCacheForTest();
  });
  afterEach(() => {
    resetZkVaultStateForTests();
    resetVaultCacheForTest();
    while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  it('clasifica el límite diario TPD como cuota diaria, no como rate limit corto', () => {
    const cls = classifyDetailedAiError(GROQ_TPD, 429);
    expect(cls.category).toBe('quota_exhausted');
    expect(cls.isDailyLimit).toBe(true);
    expect(cls.retryAfterMs).toBe(42 * 60_000);
    const short = classifyDetailedAiError('Rate limit reached on tokens per minute (TPM)', 429);
    expect(short.isDailyLimit).toBeFalsy();
  });

  it('enfriamiento diario largo por modelo aunque queden claves sanas (sin rotación inútil)', () => {
    const tracker = new UsageTracker(tmp());
    tracker.setHealthyKeyChecker(() => true);
    const before = Date.now();
    tracker.markCooldown('Groq', 'openai/gpt-oss-120b', 'quota_exhausted', GROQ_TPD, undefined, 42 * 60_000, true);
    const cd = tracker.getCooldown('Groq', 'openai/gpt-oss-120b');
    expect(cd).not.toBeNull();
    expect(cd!.until - before).toBeGreaterThan(40 * 60_000);
    expect(cd!.reason).toContain('enfriamiento diario');
    // Otro modelo del mismo proveedor no queda bloqueado.
    expect(tracker.getCooldown('Groq', 'otro-modelo')).toBeNull();
    // Sin dato de reinicio: enfriamiento de al menos 1 hora.
    tracker.markCooldown('Groq', 'modelo-b', 'quota_exhausted', 'daily quota', undefined, null, true);
    expect(tracker.getCooldown('Groq', 'modelo-b')!.until - before).toBeGreaterThanOrEqual(3_600_000 - 5_000);
  });

  it('modelo retirado (410 / end of life) queda excluido, con aviso, y persiste tras reiniciar', () => {
    const cls = classifyDetailedAiError(
      "The model 'meta/llama-3.3-70b-instruct' has reached its end of life on 2026-08-26T09:00:00Z and is no longer available",
      410
    );
    expect(cls.isPermanentGone).toBe(true);
    const dir = tmp();
    const tracker = new UsageTracker(dir);
    tracker.markPermanentGone('NVIDIA NIM', 'meta/llama-3.3-70b-instruct', cls.reason, 410);
    const gone = tracker.getPermanentGone('NVIDIA NIM', 'meta/llama-3.3-70b-instruct');
    expect(gone?.reason).toContain('fuera de la selección automática');
    expect(gone?.reason).toContain('Quítalo de tu configuración');
    const restarted = new UsageTracker(dir);
    expect(restarted.getPermanentGone('NVIDIA NIM', 'meta/llama-3.3-70b-instruct')).not.toBeNull();
    restarted.clearPermanentGone('NVIDIA NIM', 'meta/llama-3.3-70b-instruct');
    expect(new UsageTracker(dir).getPermanentGone('NVIDIA NIM', 'meta/llama-3.3-70b-instruct')).toBeNull();
  });

  it('bóveda bloqueada emite un solo aviso claro aunque fallen varios proveedores', async () => {
    const dir = tmp();
    const history = new ExecutionHistoryStore(dir);
    const registry = new ProviderRegistry();
    registry.setExecutionHistory(history);
    const uid = 'fase8-vault-user';
    const staged = await initiateZkVaultCreation({ uid, passphrase: 'Synthetic-Fase8-2026!', kdfParams: TEST_KDF });
    await confirmZkVaultCreation({
      uid,
      pendingToken: staged.pendingToken,
      savedConfirmation: true,
      recoveryCodeCheck: staged.recoveryCode,
    });
    const sealed = encryptSecretForUser('synthetic-key-fase8', uid);
    expect(lockZkVault(uid)).toBe(true);
    for (const name of ['Groq', 'OpenRouter', 'Cohere']) {
      registry.upsert(
        name,
        {
          type: 'openai_compatible',
          url: `https://example.invalid/${name.toLowerCase()}/v1/chat/completions`,
          model: 'test-model',
          sealedKey: sealed,
          enabled: true,
          priority: 1,
          preserveUnreadableSealedKey: true,
        },
        uid
      );
    }
    const events = history
      .list({ ownerUid: uid, limit: 50 })
      .filter((e) => e.diagnosis?.errorCode === 'ERR_VAULT_LOCKED');
    expect(events.length).toBe(1);
    expect(events[0].diagnosis?.humanSummary).toBe('Bóveda bloqueada: desbloquéala para usar tus claves.');
  });
});
