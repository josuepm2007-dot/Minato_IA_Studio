import crypto from 'node:crypto';
import { Router } from 'express';
import {
  credentialInitMonitor,
  getCredentialAuditLog,
  getCredentialSystemStatus,
  getVaultStatus,
  initializeCredentialService,
  redactSecrets,
  resealSecretForUser,
} from '../credentialService.ts';
import type { ExecutionHistoryStore } from '../executionHistory.ts';
import { createLocalBridgeUserRouter, type LocalLmBridgeManager } from '../localBridge.ts';
import { LiveCatalogStore, liveCatalogFilePath } from '../liveCatalog.ts';
import { classifyModelSpeedLabel } from '../modelClassification.ts';
import { detectRuntimeEnvironment, localProviderDownMessage } from '../localProviderPolicy.ts';
import { DEFAULT_OLLAMA_URL, probeOllamaLocal } from '../ollamaLocal.ts';
import { normalizeProviderOrigin } from '../netGuard.ts';
import {
  detectProviderConfigIssue,
  isRetiredGitHubModelsUrl,
  maskApiKey,
  migrateDeprecatedProviderUrl,
  PROVIDER_PRESETS,
  sanitizeApiKey,
  type ProviderRegistry,
} from '../providers.ts';
import { type AuthenticatedRequest, resolveOwnerUid } from '../security.ts';
import type { StudioStore } from '../studioStore.ts';
import type { ProviderType } from '../types.ts';
import {
  parseWithSchema,
  providerKeysAddSchema,
  providerKeyUpdateSchema,
  providerModelsSchema,
  providerRotateKeySchema,
  providerSyncSchema,
  providerTestSchema,
  providerUpsertSchema,
  resilienceBudgetSchema,
  vaultSealSchema,
} from '../validation.ts';

export function createCredentialsRouter(executionHistory?: ExecutionHistoryStore): Router {
  const router = Router();

  router.get('/status', async (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    try {
      const initialized = await initializeCredentialService();
      credentialInitMonitor.recordSuccess(initialized);
    } catch (err: unknown) {
      credentialInitMonitor.recordFailure(err);
    }
    const status = getCredentialSystemStatus(ownerUid);
    const compatStatus = getVaultStatus(ownerUid);
    res.json({
      ok: true,
      ...compatStatus,
      ...status,
      initMonitor: credentialInitMonitor.getSnapshot(),
      locked: false,
      vaultLocked: false,
      zkVaultUnlocked: Boolean(status.zkVaultUnlocked),
      ...(status.zkVaultKeyId ? { zkVaultKeyId: status.zkVaultKeyId } : {}),
      ownerUid,
    });
  });

  router.get('/audit', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const rawLimit = Number(req.query.limit || 40);
    const ownerHash = crypto
      .createHash('sha256')
      .update(`audit-uid:${ownerUid || 'local'}`)
      .digest('hex')
      .slice(0, 12);
    const entries = getCredentialAuditLog(Math.max(1, Math.min(100, rawLimit))).filter(
      (ev) => ev.ownerUidHash === ownerHash || ev.ownerUidHash === 'system'
    );
    res.json({ ok: true, entries });
  });

  router.post('/seal', async (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    try {
      const parsed = parseWithSchema(vaultSealSchema, req.body || {});
      await initializeCredentialService();
      const status = getCredentialSystemStatus(ownerUid);

      const secretRes = parsed.secret
        ? resealSecretForUser(parsed.secret, ownerUid, {
            providerName: parsed.providerName,
          })
        : {
            ok: true,
            sealed: '',
            sourceFormat: 'empty' as const,
            migrated: false,
            verified: true,
          };

      if (!secretRes.ok) {
        executionHistory?.record({
          id: `cred-seal-${crypto.randomUUID()}`,
          ownerUid,
          source: 'chat',
          agentName: 'CredentialService',
          operation: 'credential_seal',
          stage: secretRes.configurationRequired
            ? 'master_key_not_configured'
            : secretRes.vaultLocked
              ? 'zk_vault_locked'
              : secretRes.legacyPendingRecovery
                ? 'legacy_pending_recovery'
                : 'credential_seal',
          providerName: parsed.providerName || 'Credenciales',
          modelId: '-',
          status: 'failed',
          severity: 'recoverable_error',
          originalError: secretRes.error || 'No se pudo sellar la credencial.',
          finalError: secretRes.error || 'No se pudo sellar la credencial.',
          metadata: {
            authStage: 'credential_seal',
            credentialFormat: secretRes.sourceFormat,
            decryptOutcome: secretRes.vaultLocked
              ? 'vault_locked'
              : secretRes.legacyPendingRecovery
                ? 'pending_recovery'
                : 'failed',
          },
        });
        const httpStatus = secretRes.configurationRequired
          ? 503
          : secretRes.vaultLocked
            ? 423
            : secretRes.legacyPendingRecovery
              ? 422
              : 400;
        res.status(httpStatus).json({
          error: secretRes.error || 'No se pudo sellar la credencial.',
          errorCode: secretRes.errorCode || 'CREDENTIAL_SEAL_FAILED',
          configurationRequired: Boolean(secretRes.configurationRequired),
          legacyPendingRecovery: Boolean(secretRes.legacyPendingRecovery),
          vaultLocked: Boolean(secretRes.vaultLocked),
          sourceFormat: secretRes.sourceFormat,
        });
        return;
      }

      const backupSealed: string[] = [];
      const backupPreviews: string[] = [];
      let anyMigrated = secretRes.migrated;

      for (const rawBackup of parsed.backupSecrets || []) {
        const bRes = resealSecretForUser(rawBackup, ownerUid, {
          providerName: parsed.providerName,
        });
        if (!bRes.ok) {
          const bStatus = bRes.configurationRequired
            ? 503
            : bRes.vaultLocked
              ? 423
              : bRes.legacyPendingRecovery
                ? 422
                : 400;
          res.status(bStatus).json({
            error: bRes.error || 'No se pudo sellar una clave de respaldo.',
            errorCode: bRes.errorCode || 'CREDENTIAL_SEAL_FAILED',
            configurationRequired: Boolean(bRes.configurationRequired),
            legacyPendingRecovery: Boolean(bRes.legacyPendingRecovery),
            vaultLocked: Boolean(bRes.vaultLocked),
          });
          return;
        }
        backupSealed.push(bRes.sealed);
        backupPreviews.push(
          rawBackup && !rawBackup.startsWith('enc:') ? maskApiKey(rawBackup) : ''
        );
        if (bRes.migrated) anyMigrated = true;
      }

      const cleanPreview =
        parsed.secret && !parsed.secret.trim().startsWith('enc:')
          ? maskApiKey(sanitizeApiKey(parsed.secret))
          : '';

      if (anyMigrated && parsed.providerName) {
        executionHistory?.record({
          id: `cred-mig-${crypto.randomUUID()}`,
          ownerUid,
          source: 'chat',
          agentName: 'CredentialService',
          operation: 'credential_migration',
          stage: 'credential_seal_v3',
          providerName: parsed.providerName,
          modelId: '-',
          status: 'recovered',
          recovered: true,
          recoverySummary: `Credencial de ${parsed.providerName} sellada y verificada en formato enc:v3 (${secretRes.sourceFormat} -> enc_v3).`,
          metadata: {
            authStage: 'migration',
            sourceFormat: secretRes.sourceFormat,
            targetFormat: 'enc_v3',
            verified: true,
            keyIdPrefix: status.keyIdPrefix,
          },
        });
      }

      res.json({
        ok: true,
        format: 'enc_v3',
        sealed: secretRes.sealed,
        backupSealed,
        sealedBackups: backupSealed,
        keyPreview: cleanPreview,
        backupPreviews,
        migrated: anyMigrated,
        verified: true,
        vaultLocked: false,
        legacyPendingRecovery: false,
        keyId: status.activeKeyId,
        keyIdPrefix: status.keyIdPrefix,
        keySource: status.keySource,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  return router;
}

export function createVaultRouter(executionHistory?: ExecutionHistoryStore): Router {
  return createCredentialsRouter(executionHistory);
}

export function applyClientProviderConfig(
  providers: ProviderRegistry,
  raw: unknown,
  ownerUid?: string
): void {
  if (!raw || typeof raw !== 'object') return;
  const item = raw as Record<string, unknown>;
  const name = String(item.name || '').trim();
  const rawUrl = String(item.url || '').trim();
  const url = migrateDeprecatedProviderUrl(rawUrl);
  const model = String(item.model || '').trim();
  if (!name || !url || !model) return;
  const existing = providers.get(name, ownerUid);
  let domainChanged = false;
  if (existing) {
    try {
      domainChanged =
        normalizeProviderOrigin(url) !== normalizeProviderOrigin(existing.url);
    } catch {
      domainChanged = true;
    }
  }
  const suppliedKey = typeof item.key === 'string' ? item.key : '';
  const suppliedSealedKey =
    typeof item.sealedKey === 'string' ? item.sealedKey.trim() : '';
  const hasAnyPrimaryKey = Boolean(suppliedKey.trim() || suppliedSealedKey);
  const hasSuppliedBackupKey =
    Array.isArray(item.backupKeys) &&
    item.backupKeys.some((b) => {
      if (!b || typeof b !== 'object') return false;
      const bk = b as { key?: unknown; sealedKey?: unknown };
      return Boolean(String(bk.sealedKey || bk.key || '').trim());
    });
  const isStrippedBackupList =
    Array.isArray(item.backupKeys) && item.backupKeys.length > 0 && !hasSuppliedBackupKey;
  const isRetired = isRetiredGitHubModelsUrl(url);
  const nextType = (typeof item.type === 'string' ? item.type : 'auto') as ProviderType;
  const nextEnabled = isRetired ? false : item.enabled !== false;
  const nextPriority = Number(item.priority || 100);

  // If authenticated user sync sends an unmodified preset with no user-entered key,
  // avoid creating a redundant override and keep using the central env configuration.
  if (
    ownerUid &&
    ownerUid !== 'local' &&
    existing &&
    !domainChanged &&
    !hasAnyPrimaryKey &&
    !hasSuppliedBackupKey &&
    (!Array.isArray(item.backupKeys) || isStrippedBackupList) &&
    existing.url === url &&
    existing.model === model &&
    existing.type === nextType &&
    existing.enabled === nextEnabled &&
    existing.priority === nextPriority
  ) {
    return;
  }

  providers.upsert(
    name,
    {
      oldName: name,
      type: nextType,
      url,
      model,
      key: suppliedKey,
      ...(suppliedSealedKey ? { sealedKey: suppliedSealedKey } : {}),
      preserveUnreadableSealedKey: true,
      backupKeys:
        domainChanged && !hasAnyPrimaryKey
          ? []
          : isStrippedBackupList
            ? undefined
            : Array.isArray(item.backupKeys) && hasSuppliedBackupKey
              ? item.backupKeys
              : domainChanged
                ? []
                : undefined,
      keepExistingKey:
        !domainChanged &&
        (!hasAnyPrimaryKey ||
          Boolean(item.decryptionError) ||
          (typeof item.key !== 'string' && !suppliedSealedKey)),
      enabled: nextEnabled,
      priority: nextPriority,
    },
    ownerUid
  );
}

export function applyClientProviderConfigsSafe(
  providers: ProviderRegistry,
  rawList: unknown,
  ownerUid?: string
): string[] {
  if (!Array.isArray(rawList)) return [];
  const warnings: string[] = [];
  for (const item of rawList) {
    try {
      applyClientProviderConfig(providers, item, ownerUid);
    } catch (itemErr: unknown) {
      const provLabel =
        item && typeof item === 'object' && 'name' in item
          ? String((item as { name?: unknown }).name || 'desconocido')
          : 'desconocido';
      warnings.push(
        `${provLabel}: ${redactSecrets(itemErr instanceof Error ? itemErr.message : String(itemErr))}`
      );
    }
  }
  return warnings;
}

export function createProvidersRouter(
  providers: ProviderRegistry,
  studioStore?: StudioStore,
  executionHistory?: ExecutionHistoryStore,
  localBridge?: LocalLmBridgeManager
): Router {
  const router = Router();
  let legacyActiveOwnerUid: string | null = null;
  if (executionHistory) {
    providers.setExecutionHistory(executionHistory);
  }
  const effectiveBridge = localBridge || providers.getLocalBridge();
  if (effectiveBridge) {
    router.use('/local-bridge', createLocalBridgeUserRouter(effectiveBridge));
  }

  router.get('/', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    res.json({
      providers: providers.listPublic(ownerUid),
      available: providers.availableProviders(ownerUid),
      presets: PROVIDER_PRESETS,
      credentialStatus: getCredentialSystemStatus(ownerUid),
      vaultStatus: getVaultStatus(ownerUid),
      // Fase 42: estado del almacén cifrado (conteos, sin secretos).
      providerPersistence: providers.getProviderPersistenceStatus(),
      runtimeEnvironment: detectRuntimeEnvironment(),
    });
  });

  // Fase 50: estado real de Ollama local (sonda /api/tags con latencia
  // y modelos instalados; sin claves ni cuota, no instala nada).
  router.get('/local-status', async (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const cfg = providers.get('Ollama', ownerUid);
    const ollama = await probeOllamaLocal(cfg?.url || DEFAULT_OLLAMA_URL, {
      configuredModel: cfg?.model,
    });
    res.json({ ok: true, configured: Boolean(cfg), enabled: Boolean(cfg?.enabled), ollama });
  });

  router.get('/resilience', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    res.json(providers.getResilienceOverview(ownerUid));
  });

  router.post('/:name/reset-health', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const provName = String(req.params.name || '').trim();
    const cfg = providers.get(provName, ownerUid);
    if (!cfg) {
      res.status(404).json({ error: `Proveedor "${provName}" no encontrado.` });
      return;
    }
    providers.resetProviderHealth(provName, ownerUid);
    res.json({
      ok: true,
      provider: provName,
      providers: providers.listPublic(ownerUid),
      available: providers.availableProviders(ownerUid),
      resilience: providers.getResilienceOverview(ownerUid),
    });
  });

  router.post('/health-check', async (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const body = (req.body || {}) as { names?: unknown };
    const requested = Array.isArray(body.names)
      ? body.names.map((n) => String(n || '').trim()).filter(Boolean)
      : providers.availableProviders(ownerUid);
    const results: Array<{
      provider: string;
      ok: boolean;
      latencyMs: number;
      resolvedModel?: string;
      error?: string;
    }> = [];
    for (const provName of requested.slice(0, 15)) {
      const cfg = providers.get(provName, ownerUid);
      if (!cfg || !cfg.enabled) { results.push({ provider: provName, ok: false, latencyMs: 0, error: !cfg ? 'Proveedor no encontrado (sin probar, 0.0s).' : 'Proveedor desactivado (sin probar, 0.0s).' }); continue; }
      const issue = detectProviderConfigIssue(provName, cfg);
      if (issue) { results.push({ provider: provName, ok: false, latencyMs: 0, error: `${issue} (sin probar, 0.0s)` }); continue; }
      const started = Date.now();
      try {
        const probe = await providers.testConnection(provName, {
          type: cfg.type,
          url: cfg.url,
          model: cfg.model,
          useStoredKey: true,
          ownerUid,
        });
        results.push({
          provider: provName,
          ok: true,
          latencyMs: typeof probe.latencyMs === 'number' ? probe.latencyMs : Date.now() - started,
          resolvedModel: probe.resolvedModel,
        });
      } catch (err: unknown) {
        results.push({
          provider: provName,
          ok: false,
          latencyMs: Date.now() - started,
          error: redactSecrets(err instanceof Error ? err.message : String(err)),
        });
      }
    }
    res.json({
      ok: results.every((r) => r.ok),
      checkedAt: new Date().toISOString(),
      results,
    });
  });

  router.patch('/resilience/budget', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(resilienceBudgetSchema, req.body || {});
      const budget = providers.updateResilienceBudget(parsed);
      res.json({
        ok: true,
        budget,
        resilience: providers.getResilienceOverview(ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.get('/catalog', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const queryFree = req.query.freeOnly;
    const freeModeOnly =
      queryFree === 'false'
        ? false
        : queryFree === 'true'
          ? true
          : (studioStore?.getSettings(ownerUid).freeModeOnly ?? true);
    res.json({
      models: providers.listModelCatalog(freeModeOnly, ownerUid),
      freeModeOnly,
    });
  });

  // Fase 16 · Catálogo vivo: propone proveedores gratuitos, nunca activa.
  const liveCatalog = new LiveCatalogStore(liveCatalogFilePath());
  const configuredNames = (ownerUid: string) => [
    ...Object.keys(PROVIDER_PRESETS),
    ...providers.listPublic(ownerUid).map((p) => p.name),
  ];

  router.get('/live-catalog', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const view = await liveCatalog.view(
        configuredNames(ownerUid),
        req.query.refresh === '1'
      );
      res.json(view);
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/live-catalog/approve', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const id = String(req.body?.id || '').trim();
      const proposal = liveCatalog.approve(id);
      if (!proposal) {
        res.status(404).json({ error: 'Propuesta no encontrada en el catálogo vivo.' });
        return;
      }
      // Aprobado ≠ activo: nace deshabilitado y sin clave. La clave entra
      // por la bóveda existente y la prueba mínima es la de Proveedores;
      // al responder entra a la clasificación viva como probatorio.
      if (!providers.get(proposal.name, ownerUid)) {
        providers.upsert(
          proposal.name,
          {
            type: 'openai_compatible',
            url: proposal.baseUrl.replace(/\/$/, '') + '/chat/completions',
            model: proposal.models[0] || '',
            enabled: false,
            priority: 100,
          },
          ownerUid
        );
      }
      res.json({
        ok: true,
        provider: proposal.name,
        nextStep:
          'Pega tu clave en la bóveda de este proveedor, actívalo y pulsa Probar conexión.',
        view: await liveCatalog.view(configuredNames(ownerUid)),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/live-catalog/dismiss', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      liveCatalog.dismiss(String(req.body?.id || '').trim());
      res.json({ ok: true, view: await liveCatalog.view(configuredNames(ownerUid)) });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/discover', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Indica el nombre del proveedor.' });
        return;
      }
      const models = await providers.discoverModelsForProvider(name, ownerUid);
      const freeModeOnly = studioStore?.getSettings(ownerUid).freeModeOnly ?? true;
      res.json({
        provider: name,
        models,
        catalog: providers.listModelCatalog(freeModeOnly, ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(providerUpsertSchema, req.body || {});
      providers.upsert(
        parsed.name,
        {
          oldName: parsed.oldName,
          type: parsed.type,
          url: parsed.url,
          model: parsed.model,
          key: parsed.key,
          ...(parsed.sealedKey ? { sealedKey: parsed.sealedKey } : {}),
          backupKeys: parsed.backupKeys?.map((b, i) => ({
            id: b.id,
            label: b.label || `Respaldo ${i + 1}`,
            key: b.key,
            ...(b.sealedKey ? { sealedKey: b.sealedKey } : {}),
            exhausted: Boolean(b.exhausted),
            enabled: b.enabled !== false,
            priority: b.priority,
            weight: b.weight,
          })),
          keepExistingKey: Boolean(parsed.keepExistingKey),
          enabled: parsed.enabled !== false,
          priority: Number(parsed.priority || 100),
        },
        ownerUid
      );
      res.json({
        providers: providers.listPublic(ownerUid),
        available: providers.availableProviders(ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/sync', (req, res) => {
    try {
      const parsed = parseWithSchema(providerSyncSchema, req.body || {});
      const sessionUid = (req as AuthenticatedRequest).minatoSession?.uid;
      const targetOwnerUid = sessionUid || 'local';

      if (sessionUid) {
        if (parsed.clearSession) {
          providers.clearUserSessionCredentials(sessionUid);
        }
      } else {
        const incomingOwner = parsed.ownerUid?.trim() || null;
        if (
          parsed.clearSession ||
          (incomingOwner && legacyActiveOwnerUid && legacyActiveOwnerUid !== incomingOwner)
        ) {
          providers.clearUserSessionCredentials();
        }
        if (incomingOwner) {
          legacyActiveOwnerUid = incomingOwner;
        }
      }

      const warnings = applyClientProviderConfigsSafe(
        providers,
        parsed.providers,
        targetOwnerUid
      );
      res.json({
        providers: providers.listPublic(targetOwnerUid),
        available: providers.availableProviders(targetOwnerUid),
        credentialStatus: getCredentialSystemStatus(targetOwnerUid),
        vaultStatus: getVaultStatus(targetOwnerUid),
        bootId: res.getHeader('X-Minato-Boot-Id') || undefined,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/rotate-key', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(providerRotateKeySchema, req.body || {});
      const rotated = providers.rotateKey(
        parsed.name,
        {
          newKey: parsed.newKey,
          backupIndex: parsed.backupIndex,
          label: parsed.label,
          archiveOldKey: parsed.archiveOldKey !== false,
          markOldExhausted: Boolean(parsed.markOldExhausted),
          reactivateBackupIndex: parsed.reactivateBackupIndex,
          deleteBackupIndex: parsed.deleteBackupIndex,
        },
        ownerUid
      );
      res.json({
        ok: true,
        rotated,
        providers: providers.listPublic(ownerUid),
        available: providers.availableProviders(ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/:name/keys', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(providerKeysAddSchema, req.body || {});
      const beforeProv = providers.listPublic(ownerUid).find((p) => p.name === req.params.name);
      const beforeCount = beforeProv
        ? (beforeProv.hasKey ? 1 : 0) + (beforeProv.backupKeys?.length || 0)
        : 0;
      const provider = providers.addProviderKeys(req.params.name, parsed.keys, ownerUid);
      const afterCount = (provider.hasKey ? 1 : 0) + (provider.backupKeys?.length || 0);
      const addedCount = Math.max(0, afterCount - beforeCount);
      const skippedCount = Math.max(0, parsed.keys.length - addedCount);
      res.json({
        ok: true,
        addedCount,
        skippedCount,
        provider,
        providers: providers.listPublic(ownerUid),
        available: providers.availableProviders(ownerUid),
        resilience: providers.getResilienceOverview(ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.patch('/:name/keys/:keyId', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(providerKeyUpdateSchema, req.body || {});
      const provider = providers.updateProviderKey(
        req.params.name,
        req.params.keyId,
        parsed,
        ownerUid
      );
      res.json({
        ok: true,
        provider,
        providers: providers.listPublic(ownerUid),
        available: providers.availableProviders(ownerUid),
        resilience: providers.getResilienceOverview(ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.delete('/:name/keys/:keyId', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const provider = providers.deleteProviderKey(
        req.params.name,
        req.params.keyId,
        ownerUid
      );
      res.json({
        ok: true,
        provider,
        providers: providers.listPublic(ownerUid),
        available: providers.availableProviders(ownerUid),
        resilience: providers.getResilienceOverview(ownerUid),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/:name/keys/:keyId/test', async (req, res) => {
    const routeStartedAt = Date.now();
    try {
      const ownerUid = resolveOwnerUid(req);
      const result = await providers.testProviderKey(
        req.params.name,
        req.params.keyId,
        ownerUid
      );
      res.json({
        ...result,
        providers: providers.listPublic(ownerUid),
        available: providers.availableProviders(ownerUid),
        resilience: providers.getResilienceOverview(ownerUid),
      });
    } catch (err: unknown) {
      const latencyMs = typeof (err as { latencyMs?: number })?.latencyMs === 'number' ? (err as { latencyMs: number }).latencyMs : Date.now() - routeStartedAt;
      res.status(400).json({
        ok: false,
        latencyMs,
        error: `Falló tras ${(latencyMs / 1000).toFixed(1)}s: ${redactSecrets(err instanceof Error ? err.message : String(err))}`,
      });
    }
  });

  router.delete('/:name', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const ok = providers.delete(req.params.name, ownerUid);
    if (!ok) {
      res.status(404).json({ error: 'Proveedor no encontrado.' });
      return;
    }
    res.json({
      providers: providers.listPublic(ownerUid),
      available: providers.availableProviders(ownerUid),
    });
  });

  router.post('/test', async (req, res) => {
    const routeStartedAt = Date.now();
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(providerTestSchema, req.body || {});
      const { response, resolvedModel, latencyMs, requestedModel, substituteCause } = await providers.testConnection(
        parsed.name || 'custom',
        {
          type: parsed.type,
          url: parsed.url,
          model: parsed.model,
          key: parsed.key,
          useStoredKey: Boolean(parsed.useStoredKey),
          ownerUid,
        }
      );
      // Fase 19.5: el sustituto dice por qué, en simple.
      const fallbackNote =
        resolvedModel && resolvedModel !== parsed.model
          ? substituteCause
            ? ` (respaldo automático: "${substituteCause.requestedModel}" falló por ${substituteCause.labelEs} y se usó "${resolvedModel}". ${substituteCause.recommendationEs})`
            : ` (respaldo automático: "${parsed.model}" no estaba disponible y se usó "${resolvedModel}")`
          : '';
      const speedLabel = classifyModelSpeedLabel({ avgLatencyMs: latencyMs, samples: 1 });
      res.json({
        ok: true,
        resolvedModel,
        requestedModel: requestedModel || parsed.model,
        ...(substituteCause ? { substituteCause } : {}),
        latencyMs,
        speedLabel,
        message: `Conexión correcta${fallbackNote}.\nRespuesta: ${response}\nVelocidad medida: ${(latencyMs / 1000).toFixed(1)}s · ${speedLabel === 'rapido' ? 'Rápido' : speedLabel === 'regular' ? 'Regular' : 'Lento'} (1-4s rápido, >4-8s regular, >8s lento).`,
      });
    } catch (err: unknown) {
      // Fase 19.2: fallo con segundos, sin clasificar velocidad.
      const latencyMs = typeof (err as { latencyMs?: number })?.latencyMs === 'number' ? (err as { latencyMs: number }).latencyMs : Date.now() - routeStartedAt;
      const cause = redactSecrets(err instanceof Error ? err.message : String(err));
      // Fase 26.1: local caido se dice claro, con sus segundos.
      let localDown: string | null = null;
      try {
        const parsedBody = (req.body || {}) as { name?: string; type?: string; url?: string };
        localDown = localProviderDownMessage(parsedBody.name || 'custom', parsedBody.type, parsedBody.url, cause);
      } catch { localDown = null; }
      res.status(400).json({
        error: `Falló tras ${(latencyMs / 1000).toFixed(1)}s: ${localDown || cause}`,
        latencyMs,
        ...((err as { testedModel?: string })?.testedModel
          ? { testedModel: (err as { testedModel?: string }).testedModel }
          : {}),
      });
    }
  });

  router.post('/models', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(providerModelsSchema, req.body || {});
      const pricingOut = new Map<string, 'gratis' | 'paga'>();
      const models = await providers.listAvailableModels(
        parsed.name || 'custom',
        {
          type: parsed.type,
          url: parsed.url,
          key: parsed.key,
          useStoredKey: Boolean(parsed.useStoredKey),
          ownerUid,
          pricingOut,
        }
      );
      // Fase 19.8: precio real por modelo si la API lo expone
      // (OpenRouter pricing); vacío si el proveedor no lo da.
      res.json({ models, pricing: Object.fromEntries(pricingOut) });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  return router;
}

