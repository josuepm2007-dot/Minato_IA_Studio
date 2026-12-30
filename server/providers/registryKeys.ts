// ProviderRegistry (capa claves): alta/edición/rotación de proveedores y claves, resiliencia.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { BackupKeyEntry, KeyStatus, ProviderConfig, ProviderType, PublicProviderConfig, ResilienceBudgetConfig, ResilienceOverviewSnapshot } from '../types.ts';
import { detectRuntimeEnvironment, resolveAuthorizedLocalKind, validateLocalProviderUrl } from '../localProviderPolicy.ts';
import { isLocalLoopbackUrl, normalizeProviderOrigin, validateEndpointUrl } from '../netGuard.ts';
import { getCredentialSystemStatus, inspectEncryptedSecret, isAnyEncryptedSecret, tryDecryptSecretForUser, type CredentialFormat } from '../credentialService.ts';
import { computeKeyId } from '../resilience/keyEngine.ts';
import { ProviderRegistryCoreLayer } from './registryCore.ts';
import { detectProviderConfigIssue, migrateDeprecatedProviderModel, migrateDeprecatedProviderUrl } from './transport.ts';
import { resolveProviderType, sanitizeApiKey } from './presets.ts';
import { HttpProviderError, maskApiKey } from './errors.ts';
import { callProviderChat } from './providerChat.ts';

export abstract class ProviderRegistryKeysLayer extends ProviderRegistryCoreLayer {
  get(name: string, ownerUid?: string): ProviderConfig | undefined {
    const stored = this.getRawStored(name, ownerUid);
    return stored ? this.decryptConfig(stored, ownerUid) : undefined;
  }

  getRawStored(name: string, ownerUid?: string): ProviderConfig | undefined {
    if (this.isScopedUser(ownerUid)) {
      const uid = this.normalizeOwnerUid(ownerUid);
      const userOverride = this.userProviders.get(uid)?.get(name);
      if (userOverride) return userOverride;
      if (this.userDeletedDefaults.get(uid)?.has(name)) return undefined;
    }
    return this.providers.get(name);
  }

  protected ensureMutableTargetForUser(name: string, ownerUid?: string): {
    targetMap: Map<string, ProviderConfig>;
    rawCfg?: ProviderConfig;
    poolName: string;
  } {
    if (!this.isScopedUser(ownerUid)) {
      return {
        targetMap: this.providers,
        rawCfg: this.providers.get(name),
        poolName: name,
      };
    }
    const uid = this.normalizeOwnerUid(ownerUid);
    const targetMap = this.getOrCreateUserMap(uid);
    let rawCfg = targetMap.get(name);
    if (!rawCfg && !this.userDeletedDefaults.get(uid)?.has(name)) {
      const base = this.providers.get(name);
      if (base) {
        rawCfg = {
          ...base,
          backupKeys: base.backupKeys ? base.backupKeys.map((b) => ({ ...b })) : undefined,
        };
        targetMap.set(name, rawCfg);
      }
    }
    return {
      targetMap,
      rawCfg,
      poolName: `${name}::u:${uid}`,
    };
  }

  upsert(
    name: string,
    input: {
      oldName?: string;
      type: ProviderType;
      url: string;
      model: string;
      key?: string;
      sealedKey?: string;
      preserveUnreadableSealedKey?: boolean;
      backupKeys?: BackupKeyEntry[];
      keepExistingKey?: boolean;
      enabled: boolean;
      priority: number;
    },
    ownerUid?: string
  ) {
    const cleanName = String(name || '').trim();
    const migratedUrl = migrateDeprecatedProviderUrl(input.url);
    const resolvedInputType = resolveProviderType(cleanName, {
      type: input.type,
      url: migratedUrl,
    });
    const localKind = resolveAuthorizedLocalKind(cleanName, resolvedInputType, migratedUrl);
    const cleanUrl = localKind
      ? validateLocalProviderUrl(migratedUrl, localKind)
      : validateEndpointUrl(migratedUrl);
    if (!localKind && isLocalLoopbackUrl(cleanUrl)) {
      throw new Error('Dirección loopback restringida para proveedores remotos.');
    }
    const cleanModel = migrateDeprecatedProviderModel(
      cleanName,
      cleanUrl,
      String(input.model || '').trim()
    );
    if (!cleanName || !cleanUrl || !cleanModel) {
      throw new Error('Nombre, endpoint y modelo son obligatorios.');
    }

    const oldName = input.oldName?.trim();
    const existingNew = this.getRawStored(cleanName, ownerUid);
    if (oldName && oldName !== cleanName && existingNew) {
      throw new Error('Ya existe un proveedor con ese nombre.');
    }
    if (
      !oldName &&
      existingNew &&
      !input.keepExistingKey &&
      input.key === undefined &&
      input.sealedKey === undefined
    ) {
      throw new Error('Ya existe un proveedor con ese nombre.');
    }

    const prevRaw = oldName
      ? this.getRawStored(oldName, ownerUid)
      : this.getRawStored(cleanName, ownerUid);
    const prevDiag = prevRaw
      ? this.decryptConfigWithDiagnostics(prevRaw, ownerUid)
      : undefined;
    const prev = prevDiag?.config;
    const domainChanged = Boolean(
      prev && normalizeProviderOrigin(cleanUrl) !== normalizeProviderOrigin(prev.url)
    );
    const rawSuppliedKey = sanitizeApiKey(input.key);
    if (rawSuppliedKey && isAnyEncryptedSecret(rawSuppliedKey)) {
      throw new Error(
        `Error de descifrado en ${cleanName}: la API Key recibida está cifrada y no debe enviarse en texto cifrado sin canal Vault.`
      );
    }

    const scoped = this.isScopedUser(ownerUid);
    const uid = this.normalizeOwnerUid(ownerUid);
    const scopedUid = scoped ? uid : undefined;

    let sanitizedInputKey = rawSuppliedKey;
    let unreadableSealedPrimary = '';
    const rawSealedKey = sanitizeApiKey(input.sealedKey);
    if (!sanitizedInputKey && rawSealedKey) {
      const unsealedRes = tryDecryptSecretForUser(rawSealedKey, scopedUid);
      if (!unsealedRes.ok) {
        const format = inspectEncryptedSecret(rawSealedKey);
        const vaultKeyId = unsealedRes.vaultLocked
          ? unsealedRes.keyId || this.extractEncV3KeyId(rawSealedKey) || 'locked'
          : undefined;
        const dedupKey = unsealedRes.vaultLocked
          ? `${uid}::vault_locked::${vaultKeyId}`
          : `${uid}::${cleanName}::sealed`;
        const reason =
          unsealedRes.error || 'Error descifrando sealedKey en el Vault.';
        const sentinel = unsealedRes.vaultLocked ? 'VAULT_LOCKED' : reason;
        if (this.lastRecordedDecryptIssue.get(dedupKey) !== sentinel) {
          this.lastRecordedDecryptIssue.set(dedupKey, sentinel);
          this.recordCredentialTelemetry({
            ownerUid: scopedUid,
            operation: 'credential_unseal',
            providerName: cleanName,
            modelId: cleanModel,
            status: 'failed',
            authStage: 'unseal_sealedKey',
            credentialFormat: format,
            decryptOutcome: unsealedRes.vaultLocked
              ? 'vault_locked'
              : unsealedRes.legacyPendingRecovery
                ? 'legacy_pending_recovery'
                : 'failed',
            authOutcome: 'blocked',
            rootCause: reason,
            originalError: unsealedRes.error,
            vaultKeyId: unsealedRes.vaultLocked && vaultKeyId !== 'locked' ? vaultKeyId : undefined,
          });
        }
        if (!input.preserveUnreadableSealedKey || !isAnyEncryptedSecret(rawSealedKey)) {
          throw new Error(
            unsealedRes.error ||
              `Error de descifrado en ${cleanName}: no se pudo abrir la credencial cifrada del usuario.`
          );
        }
        unreadableSealedPrimary = rawSealedKey;
      } else {
        sanitizedInputKey = sanitizeApiKey(unsealedRes.value);
      }
    }

    if (domainChanged && input.keepExistingKey && !sanitizedInputKey) {
      throw new Error(
        'El dominio del endpoint cambió. Por seguridad no se reutilizan API Keys entre dominios; ingresa nuevamente la API Key para el nuevo dominio.'
      );
    }

    const targetMap = scoped ? this.getOrCreateUserMap(uid) : this.providers;

    if (oldName && oldName !== cleanName) {
      if (scoped) {
        targetMap.delete(oldName);
        if (this.providers.has(oldName)) {
          this.getOrCreateUserDeleted(uid).add(oldName);
        }
      } else {
        this.providers.delete(oldName);
      }
    }
    if (scoped) {
      this.getOrCreateUserDeleted(uid).delete(cleanName);
    } else {
      this.localDeletedDefaults.delete(cleanName);
      if (oldName && oldName !== cleanName && this.seedSnapshot.has(oldName)) {
        this.localDeletedDefaults.add(oldName);
      }
    }
    // Fase 42: el alta/edición anula cualquier tombstone previo.
    this.providerTombstones.get(uid)?.delete(cleanName);
    if (oldName && oldName !== cleanName) {
      let tomb = this.providerTombstones.get(uid);
      if (!tomb) { tomb = new Set(); this.providerTombstones.set(uid, tomb); }
      tomb.add(oldName);
    }

    const preserveUnreadableRawKey = Boolean(
      !domainChanged &&
        !sanitizedInputKey &&
        !unreadableSealedPrimary &&
        prevDiag?.primaryPreservedRaw &&
        (input.keepExistingKey || (input.key === undefined && input.sealedKey === undefined))
    );

    const nextKey = domainChanged
      ? sanitizedInputKey
      : input.keepExistingKey && !sanitizedInputKey
        ? sanitizeApiKey(prev?.key || '')
        : sanitizedInputKey;

    const rawBackups = domainChanged
      ? input.backupKeys
      : input.backupKeys !== undefined
        ? input.backupKeys
        : prev?.backupKeys;
    const nextBackupKeys = this.sanitizeBackupKeys(rawBackups, nextKey, ownerUid, {
      preserveUnreadable: Boolean(
        input.preserveUnreadableSealedKey || input.keepExistingKey
      ),
    });

    const prevKeyClean = sanitizeApiKey(prev?.key || '');
    const prevBackupDigest = (prev?.backupKeys || [])
      .map((b) => sanitizeApiKey(b.key))
      .filter(Boolean)
      .join('|');
    const nextBackupDigest = nextBackupKeys.map((b) => b.key).join('|');
    const credentialsChanged =
      !prev ||
      domainChanged ||
      nextKey !== prevKeyClean ||
      nextBackupDigest !== prevBackupDigest;

    const canSealNew = getCredentialSystemStatus().canSealNewCredentials;
    const preserveExistingReadableSealed = Boolean(
      !canSealNew &&
        !rawSuppliedKey &&
        rawSealedKey &&
        isAnyEncryptedSecret(rawSealedKey)
    );

    targetMap.set(cleanName, {
      type: input.type || 'auto',
      url: cleanUrl,
      model: cleanModel,
      key: unreadableSealedPrimary
        ? unreadableSealedPrimary
        : preserveUnreadableRawKey
          ? prevDiag!.primaryPreservedRaw!
          : preserveExistingReadableSealed
            ? rawSealedKey
            : nextKey
              ? this.sealForScope(nextKey, ownerUid)
              : '',
      backupKeys: this.encryptBackupKeys(nextBackupKeys, ownerUid),
      enabled: Boolean(input.enabled),
      priority: Math.max(1, Math.min(999, Number(input.priority) || 100)),
      compatible: true,
    });
    const poolName = this.resolvePoolProviderName(cleanName, ownerUid);
    this.usageTracker?.clearInvalidKey(cleanName, ownerUid);
    if (
      !input.keepExistingKey &&
      credentialsChanged &&
      (input.key !== undefined || input.sealedKey !== undefined || input.backupKeys !== undefined)
    ) {
      this.keyPool.resetProviderKeysHealth(poolName);
    }
    const decryptedDiag = this.decryptConfigWithDiagnostics(
      targetMap.get(cleanName)!,
      ownerUid
    );
    this.keyPool.syncProviderKeys(poolName, decryptedDiag.config, {
      isKeyless: this.isKeylessProvider(cleanName, decryptedDiag.config),
    });
    this.persistProviderScope(ownerUid);
  }

  rotateKey(
    name: string,
    options: {
      newKey?: string;
      backupIndex?: number;
      label?: string;
      archiveOldKey?: boolean;
      markOldExhausted?: boolean;
      reactivateBackupIndex?: number;
      deleteBackupIndex?: number;
    },
    ownerUid?: string
  ): { provider: string; keyPreview: string } {
    const { rawCfg, poolName } = this.ensureMutableTargetForUser(name, ownerUid);
    if (!rawCfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const cfg = this.decryptConfig(rawCfg, ownerUid);
    const backups = [...(cfg.backupKeys || [])];

    if (typeof options.deleteBackupIndex === 'number') {
      if (options.deleteBackupIndex >= 0 && options.deleteBackupIndex < backups.length) {
        backups.splice(options.deleteBackupIndex, 1);
      }
      rawCfg.backupKeys = this.encryptBackupKeys(backups, ownerUid);
      const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
      this.keyPool.syncProviderKeys(poolName, updatedCfg, {
        isKeyless: this.isKeylessProvider(name, updatedCfg),
      });
      this.persistProviderScope(ownerUid);
      return { provider: name, keyPreview: maskApiKey(cfg.key) };
    }

    if (typeof options.reactivateBackupIndex === 'number') {
      const target = backups[options.reactivateBackupIndex];
      if (target) {
        target.exhausted = false;
      }
      rawCfg.backupKeys = this.encryptBackupKeys(backups, ownerUid);
      this.usageTracker?.clearInvalidKey(name, ownerUid);
      const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
      this.keyPool.syncProviderKeys(poolName, updatedCfg, {
        isKeyless: this.isKeylessProvider(name, updatedCfg),
      });
      this.persistProviderScope(ownerUid);
      return { provider: name, keyPreview: maskApiKey(cfg.key) };
    }

    if (typeof options.backupIndex === 'number') {
      const idx = options.backupIndex;
      const chosen = backups[idx];
      if (!chosen) {
        throw new Error('La clave de respaldo seleccionada no existe.');
      }
      backups.splice(idx, 1);
      const oldKey = sanitizeApiKey(cfg.key);
      if (oldKey && options.archiveOldKey !== false) {
        if (1 + backups.length >= 100) {
          throw new Error(
            `Límite máximo alcanzado: "${name}" ya tiene 100 claves en el pool. Elimina una clave de respaldo o desactiva "Archivar clave anterior" antes de rotar.`
          );
        }
        backups.unshift({
          label: options.markOldExhausted ? 'Anterior (agotada)' : 'Anterior',
          key: oldKey,
          exhausted: Boolean(options.markOldExhausted),
        });
      }
      const nextActiveKey = sanitizeApiKey(chosen.key);
      const nextBackups = this.sanitizeBackupKeys(backups, nextActiveKey, ownerUid);
      rawCfg.key = nextActiveKey ? this.sealForScope(nextActiveKey, ownerUid) : '';
      rawCfg.backupKeys = this.encryptBackupKeys(nextBackups, ownerUid);
      rawCfg.enabled = true;
      this.usageTracker?.clearInvalidKey(name, ownerUid);
      const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
      this.keyPool.syncProviderKeys(poolName, updatedCfg, {
        isKeyless: this.isKeylessProvider(name, updatedCfg),
      });
      this.persistProviderScope(ownerUid);
      return { provider: name, keyPreview: maskApiKey(nextActiveKey) };
    }

    const cleanNewKey = sanitizeApiKey(options.newKey);
    if (!cleanNewKey || isAnyEncryptedSecret(cleanNewKey)) {
      throw new Error('Ingresa una nueva API Key válida.');
    }
    const oldKey = sanitizeApiKey(cfg.key);
    if (oldKey && oldKey !== cleanNewKey && options.archiveOldKey !== false) {
      if (1 + backups.length >= 100) {
        throw new Error(
          `Límite máximo alcanzado: "${name}" ya tiene 100 claves en el pool. Elimina una clave de respaldo o desactiva "Archivar clave anterior" antes de rotar.`
        );
      }
      backups.unshift({
        label:
          options.label?.trim() ||
          (options.markOldExhausted ? 'Anterior (agotada)' : 'Respaldo'),
        key: oldKey,
        exhausted: Boolean(options.markOldExhausted),
      });
    }
    const nextBackups = this.sanitizeBackupKeys(backups, cleanNewKey, ownerUid);
    rawCfg.key = this.sealForScope(cleanNewKey, ownerUid);
    rawCfg.backupKeys = this.encryptBackupKeys(nextBackups, ownerUid);
    rawCfg.enabled = true;
    this.usageTracker?.clearInvalidKey(name, ownerUid);
    const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
    this.keyPool.syncProviderKeys(poolName, updatedCfg, {
      isKeyless: this.isKeylessProvider(name, updatedCfg),
    });
    this.persistProviderScope(ownerUid);
    return { provider: name, keyPreview: maskApiKey(cleanNewKey) };
  }

  delete(name: string, ownerUid?: string): boolean {
    const uid = this.normalizeOwnerUid(ownerUid);
    let tomb = this.providerTombstones.get(uid);
    if (!tomb) { tomb = new Set(); this.providerTombstones.set(uid, tomb); }
    tomb.add(name);
    if (this.isScopedUser(ownerUid)) {
      const hadOverride = this.userProviders.get(uid)?.delete(name) ?? false;
      const hadDefault =
        this.providers.has(name) && !this.userDeletedDefaults.get(uid)?.has(name);
      if (hadDefault) {
        this.getOrCreateUserDeleted(uid).add(name);
      }
      const removed = hadOverride || hadDefault;
      if (removed) this.persistProviderScope(ownerUid);
      return removed;
    }
    const removed = this.providers.delete(name);
    if (removed && this.seedSnapshot.has(name)) {
      // Fase 42: que el preset borrado no resucite al reiniciar.
      this.localDeletedDefaults.add(name);
    }
    if (removed) this.persistProviderScope(ownerUid);
    return removed;
  }

  addProviderKeys(
    name: string,
    keys: Array<{
      label?: string;
      key: string;
      enabled?: boolean;
      priority?: number;
      weight?: number;
    }>,
    ownerUid?: string
  ): PublicProviderConfig {
    const { rawCfg, poolName } = this.ensureMutableTargetForUser(name, ownerUid);
    if (!rawCfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const cfg = this.decryptConfig(rawCfg, ownerUid);
    let primaryKey = sanitizeApiKey(cfg.key);
    const backups = [...(cfg.backupKeys || [])];

    const currentTotal = (primaryKey ? 1 : 0) + backups.length;
    const seenKeys = new Set<string>();
    if (primaryKey) seenKeys.add(primaryKey);
    for (const b of backups) {
      const k = sanitizeApiKey(b.key);
      if (k) seenKeys.add(k);
    }

    const pendingToAdd: Array<{
      cleanK: string;
      label?: string;
      enabled?: boolean;
      priority?: number;
      weight?: number;
    }> = [];
    for (const item of keys) {
      const cleanK = sanitizeApiKey(item.key);
      if (!cleanK || seenKeys.has(cleanK)) continue;
      seenKeys.add(cleanK);
      pendingToAdd.push({
        cleanK,
        label: item.label,
        enabled: item.enabled,
        priority: item.priority,
        weight: item.weight,
      });
    }

    if (currentTotal + pendingToAdd.length > 100) {
      const remaining = Math.max(0, 100 - currentTotal);
      throw new Error(
        `Límite máximo de 100 claves por proveedor excedido en "${name}" (actual: ${currentTotal}, nuevas: ${pendingToAdd.length}, espacios disponibles: ${remaining}). No se modificaron las claves existentes.`
      );
    }

    for (const item of pendingToAdd) {
      const cleanK = item.cleanK;
      if (!primaryKey) {
        primaryKey = cleanK;
        this.keyPool.recordEvent({
          type: 'key_added',
          providerName: poolName,
          ownerUid,
          keyId: computeKeyId(cleanK),
          keyLabel: item.label?.trim() || 'Principal',
          keyPreview: maskApiKey(cleanK),
          message: `Clave principal agregada en ${name} (${maskApiKey(cleanK)}).`,
        });
        continue;
      }
      const keyId = computeKeyId(cleanK);
      const label = item.label?.trim().slice(0, 60) || `Key ${backups.length + 2}`;
      backups.push({
        id: keyId,
        label,
        key: cleanK,
        exhausted: false,
        enabled: item.enabled !== false,
        priority: item.priority ?? backups.length + 2,
        weight: item.weight ?? 1,
      });
      this.keyPool.recordEvent({
        type: 'key_added',
        providerName: poolName,
        ownerUid,
        keyId,
        keyLabel: label,
        keyPreview: maskApiKey(cleanK),
        message: `Clave "${label}" (${maskApiKey(cleanK)}) agregada al pool de ${name}.`,
      });
    }

    const sanitizedBackups = this.sanitizeBackupKeys(backups, primaryKey, ownerUid);
    rawCfg.key = primaryKey ? this.sealForScope(primaryKey, ownerUid) : '';
    rawCfg.backupKeys = this.encryptBackupKeys(sanitizedBackups, ownerUid);
    this.usageTracker?.clearInvalidKey(name, ownerUid);
    this.keyPool.syncProviderKeys(poolName, { ...cfg, key: primaryKey, backupKeys: sanitizedBackups }, {
      isKeyless: this.isKeylessProvider(name, { ...cfg, key: primaryKey }),
    });
    this.persistProviderScope(ownerUid);
    return this.listPublic(ownerUid).find((p) => p.name === name)!;
  }

  updateProviderKey(
    name: string,
    keyId: string,
    patch: {
      label?: string;
      key?: string;
      enabled?: boolean;
      exhausted?: boolean;
      priority?: number;
      weight?: number;
      reactivate?: boolean;
    },
    ownerUid?: string
  ): PublicProviderConfig {
    const { rawCfg, poolName } = this.ensureMutableTargetForUser(name, ownerUid);
    if (!rawCfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const cfg = this.decryptConfig(rawCfg, ownerUid);
    const primaryId = cfg.key ? computeKeyId(cfg.key) : '';
    const backups = [...(cfg.backupKeys || [])];

    if (primaryId && keyId === primaryId) {
      let nextPrimary = cfg.key;
      if (patch.key !== undefined) {
        const clean = sanitizeApiKey(patch.key);
        if (!clean || isAnyEncryptedSecret(clean)) {
          throw new Error('La API Key no puede quedar vacía ni cifrada al editarla.');
        }
        if (backups.some((b) => sanitizeApiKey(b.key) === clean)) {
          throw new Error('Esa API Key ya existe en el pool de respaldo de este proveedor.');
        }
        nextPrimary = clean;
      }
      rawCfg.key = nextPrimary ? this.sealForScope(nextPrimary, ownerUid) : '';
      if (patch.reactivate || patch.exhausted === false) {
        this.keyPool.markKeyRecoveredManually(poolName, keyId);
        this.usageTracker?.clearInvalidKey(name, ownerUid);
      }
      const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
      this.keyPool.syncProviderKeys(poolName, updatedCfg, {
        isKeyless: this.isKeylessProvider(name, updatedCfg),
      });
      this.keyPool.recordEvent({
        type: 'key_updated',
        providerName: poolName,
        ownerUid,
        keyId: computeKeyId(nextPrimary),
        keyLabel: 'Principal',
        keyPreview: maskApiKey(nextPrimary),
        message: `Clave principal de ${name} actualizada (${maskApiKey(nextPrimary)}).`,
      });
      this.persistProviderScope(ownerUid);
    return this.listPublic(ownerUid).find((p) => p.name === name)!;
    }

    const idx = backups.findIndex(
      (b, i) => (b.id || computeKeyId(b.key, `bkp-${i}`)) === keyId
    );
    if (idx < 0) {
      throw new Error(`Clave "${keyId}" no encontrada en "${name}".`);
    }
    const existing = backups[idx];
    const nextKey =
      patch.key !== undefined ? sanitizeApiKey(patch.key) : sanitizeApiKey(existing.key);
    if (!nextKey || isAnyEncryptedSecret(nextKey)) {
      throw new Error('La API Key ingresada es inválida.');
    }
    const primaryClean = sanitizeApiKey(cfg.key);
    if (
      patch.key !== undefined &&
      (nextKey === primaryClean ||
        backups.some((b, i) => i !== idx && sanitizeApiKey(b.key) === nextKey))
    ) {
      throw new Error('Esa API Key ya está registrada en el pool de este proveedor.');
    }
    const nextId = computeKeyId(nextKey);
    const updatedLabel =
      patch.label !== undefined ? patch.label.trim().slice(0, 60) : existing.label;
    backups[idx] = {
      ...existing,
      id: nextId,
      label: updatedLabel,
      key: nextKey,
      enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled !== false,
      exhausted:
        patch.reactivate || patch.exhausted === false
          ? false
          : patch.exhausted !== undefined
            ? patch.exhausted
            : Boolean(existing.exhausted),
      priority:
        patch.priority !== undefined
          ? Math.max(1, Math.min(999, Number(patch.priority)))
          : existing.priority,
      weight:
        patch.weight !== undefined
          ? Math.max(1, Math.min(100, Number(patch.weight)))
          : existing.weight,
    };

    const nextBackups = this.sanitizeBackupKeys(backups, cfg.key, ownerUid);
    rawCfg.backupKeys = this.encryptBackupKeys(nextBackups, ownerUid);
    if (patch.reactivate || patch.exhausted === false) {
      this.keyPool.markKeyRecoveredManually(poolName, nextId);
      this.usageTracker?.clearInvalidKey(name, ownerUid);
    }
    this.keyPool.syncProviderKeys(poolName, { ...cfg, backupKeys: nextBackups }, {
      isKeyless: this.isKeylessProvider(name, cfg),
    });
    this.keyPool.recordEvent({
      type: 'key_updated',
      providerName: poolName,
      ownerUid,
      keyId: nextId,
      keyLabel: updatedLabel,
      keyPreview: maskApiKey(nextKey),
      message: `Clave "${updatedLabel}" (${maskApiKey(nextKey)}) actualizada en ${name}.`,
    });
    this.persistProviderScope(ownerUid);
    return this.listPublic(ownerUid).find((p) => p.name === name)!;
  }

  deleteProviderKey(name: string, keyId: string, ownerUid?: string): PublicProviderConfig {
    const { rawCfg, poolName } = this.ensureMutableTargetForUser(name, ownerUid);
    if (!rawCfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const cfg = this.decryptConfig(rawCfg, ownerUid);
    const primaryId = cfg.key ? computeKeyId(cfg.key) : '';
    const backups = [...(cfg.backupKeys || [])];

    if (primaryId && keyId === primaryId) {
      const removedPreview = maskApiKey(cfg.key);
      const promoted = backups.shift();
      rawCfg.key = promoted ? this.sealForScope(sanitizeApiKey(promoted.key), ownerUid) : '';
      rawCfg.backupKeys = this.encryptBackupKeys(backups, ownerUid);
      const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
      this.keyPool.syncProviderKeys(poolName, updatedCfg, {
        isKeyless: this.isKeylessProvider(name, updatedCfg),
      });
      this.keyPool.recordEvent({
        type: 'key_deleted',
        providerName: poolName,
        ownerUid,
        keyId,
        keyLabel: 'Principal',
        keyPreview: removedPreview,
        message: `Clave principal (${removedPreview}) eliminada de ${name}${promoted ? `; promovida ${promoted.label}` : ''}.`,
      });
      this.persistProviderScope(ownerUid);
    return this.listPublic(ownerUid).find((p) => p.name === name)!;
    }

    const idx = backups.findIndex(
      (b, i) => (b.id || computeKeyId(b.key, `bkp-${i}`)) === keyId
    );
    if (idx < 0) {
      throw new Error(`Clave "${keyId}" no encontrada en "${name}".`);
    }
    const [removed] = backups.splice(idx, 1);
    rawCfg.backupKeys = this.encryptBackupKeys(backups, ownerUid);
    const updatedCfg = this.decryptConfig(rawCfg, ownerUid);
    this.keyPool.syncProviderKeys(poolName, updatedCfg, {
      isKeyless: this.isKeylessProvider(name, updatedCfg),
    });
    this.keyPool.recordEvent({
      type: 'key_deleted',
      providerName: poolName,
      ownerUid,
      keyId,
      keyLabel: removed.label,
      keyPreview: maskApiKey(removed.key),
      message: `Clave "${removed.label}" (${maskApiKey(removed.key)}) eliminada de ${name}.`,
    });
    this.persistProviderScope(ownerUid);
    return this.listPublic(ownerUid).find((p) => p.name === name)!;
  }

  async testProviderKey(
    name: string,
    keyId: string,
    ownerUid?: string
  ): Promise<{
    ok: boolean;
    latencyMs: number;
    keyId: string;
    status: KeyStatus;
    message: string;
    resolvedModel?: string;
  }> {
    const keyTestStartedAt = Date.now();
    const rawCfg = this.getRawStored(name, ownerUid);
    const cfg = this.get(name, ownerUid);
    if (!cfg) {
      const e = new Error(`Proveedor "${name}" no encontrado.`) as Error & { latencyMs?: number };
      e.latencyMs = Date.now() - keyTestStartedAt; throw e;
    }
    const credFormat: CredentialFormat | 'empty' = rawCfg?.key
      ? inspectEncryptedSecret(rawCfg.key)
      : 'empty';
    const poolName = this.resolvePoolProviderName(name, ownerUid);
    const candidates = this.keyPool.syncProviderKeys(poolName, cfg, {
      isKeyless: this.isKeylessProvider(name, cfg),
    });
    const target = candidates.find((c) => c.keyId === keyId);
    if (!target) {
      const e = new Error(`Clave "${keyId}" no encontrada en "${name}".`) as Error & { latencyMs?: number };
      e.latencyMs = Date.now() - keyTestStartedAt; throw e;
    }
    const startedAt = Date.now();
    const modelRef = { model: cfg.model };
    try {
      const response = await callProviderChat(
        name,
        { ...cfg, key: target.key },
        [{ role: 'user', content: 'Responde solamente: OK' }],
        undefined,
        modelRef,
        false,
        undefined,
        undefined,
        false,
        { localBridge: this.localBridge, ownerUid }
      );
      const latencyMs = Date.now() - startedAt;
      this.keyPool.markKeyTestOutcome(poolName, keyId, true, latencyMs);
      this.usageTracker?.clearInvalidKey(name, ownerUid);
      this.recordCredentialTelemetry({
        ownerUid,
        operation: 'test_provider_key',
        providerName: name,
        modelId: modelRef.model,
        status: 'success',
        authStage: 'provider_key_probe',
        credentialFormat: credFormat,
        decryptOutcome: 'ok',
        authOutcome: 'ok',
        httpStatus: 200,
        latencyMs,
      });
      return {
        ok: true,
        latencyMs,
        keyId,
        status: this.keyPool.getKeyHealth(poolName, keyId)?.status || 'available',
        resolvedModel: modelRef.model,
        message: `Clave ${target.label} (${maskApiKey(target.key)}) operativa en ${(latencyMs / 1000).toFixed(1)}s: ${response.slice(0, 120)}`,
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startedAt;
      const httpErr = err instanceof HttpProviderError ? err : null;
      const classified = this.keyPool.markKeyTestOutcome(poolName, keyId, false, latencyMs, err);
      const status = this.keyPool.getKeyHealth(poolName, keyId)?.status || 'invalid_key';
      const errMsg = err instanceof Error ? err.message : String(err);
      this.recordCredentialTelemetry({
        ownerUid,
        operation: 'test_provider_key',
        providerName: name,
        modelId: modelRef.model,
        status: 'failed',
        authStage: 'provider_key_probe',
        credentialFormat: credFormat,
        decryptOutcome: 'ok',
        authOutcome: 'failed',
        httpStatus: httpErr?.status,
        rootCause: classified?.reason || errMsg,
        originalError: errMsg,
        finalError: classified?.reason || errMsg,
        category: classified?.category || 'invalid_key',
        latencyMs,
      });
      return {
        ok: false,
        latencyMs,
        keyId,
        status,
        message: `Falló tras ${(latencyMs / 1000).toFixed(1)}s: ${classified?.reason || errMsg}`,
      };
    }
  }

  acquireKeyForProvider(name: string, ownerUid?: string): {
    key: string;
    keyId: string;
    release: (
      ok: boolean,
      latencyMs: number,
      error?: unknown,
      httpStatus?: number,
      headers?: Headers | Record<string, string> | null
    ) => void;
  } {
    const cfg = this.get(name, ownerUid);
    if (!cfg) {
      return {
        key: '',
        keyId: 'key-missing',
        release: () => {},
      };
    }
    const poolName = this.resolvePoolProviderName(name, ownerUid);
    const isKeyless = this.isKeylessProvider(name, cfg);
    const lease = this.keyPool.selectAndAcquireKey(poolName, cfg, { isKeyless });
    if (!lease) {
      return {
        key: sanitizeApiKey(cfg.key),
        keyId: computeKeyId(cfg.key || '', `${name}-fallback`),
        release: () => {},
      };
    }
    return {
      key: lease.candidate.key,
      keyId: lease.keyId,
      release: (ok, latencyMs, error, httpStatus, headers) => {
        this.keyPool.releaseLease(poolName, lease.keyId, {
          ok,
          latencyMs,
          error,
          httpStatus,
          headers,
        });
      },
    };
  }

  getResilienceOverview(ownerUid?: string): ResilienceOverviewSnapshot {
    const list: Array<{ name: string; cfg: ProviderConfig; isKeyless?: boolean }> = [];
    for (const [name, rawCfg] of this.getEffectiveEntries(ownerUid)) {
      const cfg = this.decryptConfig(rawCfg, ownerUid);
      const poolName = this.resolvePoolProviderName(name, ownerUid);
      list.push({
        name: poolName,
        cfg,
        isKeyless: this.isKeylessProvider(name, cfg),
      });
    }
    const snapshot = this.keyPool.buildOverviewSnapshot(list, ownerUid);
    if (!this.isScopedUser(ownerUid)) {
      return snapshot;
    }
    const uid = this.normalizeOwnerUid(ownerUid);
    const userSuffix = `::u:${uid}`;
    const userOverriddenBaseNames = new Set(
      list
        .filter((item) => item.name.endsWith(userSuffix))
        .map((item) => item.name.slice(0, -userSuffix.length))
    );
    const providers = snapshot.providers
      .filter((p) => {
        if (!p.providerName.includes('::u:')) {
          return !userOverriddenBaseNames.has(p.providerName);
        }
        return p.providerName.endsWith(userSuffix);
      })
      .map((p) =>
        p.providerName.endsWith(userSuffix)
          ? { ...p, providerName: p.providerName.slice(0, -userSuffix.length) }
          : p
      );
    const events = snapshot.events
      .filter(
        (ev) =>
          (!ev.ownerUid || ev.ownerUid === uid) &&
          (!ev.providerName.includes('::u:') ||
            ev.providerName.endsWith(userSuffix))
      )
      .map((ev) =>
        ev.providerName.endsWith(userSuffix)
          ? { ...ev, providerName: ev.providerName.slice(0, -userSuffix.length) }
          : ev
      );
    return {
      ...snapshot,
      providers,
      events,
    };
  }

  updateResilienceBudget(patch: Partial<ResilienceBudgetConfig>): ResilienceBudgetConfig {
    return this.keyPool.updateBudget(patch);
  }

  availableProviders(ownerUid?: string): string[] {
    const runtimeInfo = detectRuntimeEnvironment();
    const list: Array<[string, ProviderConfig]> = [];
    for (const [name, rawCfg] of this.getEffectiveEntries(ownerUid)) {
      const { config: cfg, decryptionIssue } = this.decryptConfigWithDiagnostics(rawCfg, ownerUid);
      if (!cfg.enabled) continue;
      if (detectProviderConfigIssue(name, { ...cfg, decryptionIssue }) !== null) continue;
      const ptypeResolved = resolveProviderType(name, cfg);
      if (
        runtimeInfo.isRemoteCloud &&
        ((ptypeResolved === 'lm_studio' &&
          !this.localBridge?.isConnectedForUser(ownerUid || 'local')) ||
          (ptypeResolved === 'ollama' && isLocalLoopbackUrl(cfg.url)))
      ) {
        continue;
      }
      list.push([name, cfg]);
    }
    list.sort((a, b) => (a[1].priority ?? 100) - (b[1].priority ?? 100));
    return list.map(([n]) => n);
  }
}
