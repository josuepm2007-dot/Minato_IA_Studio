// ProviderRegistry (capa núcleo): estado por propietario, bóveda de credenciales, listado público y descubrimiento.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { AgentRole, AiErrorCategory, BackupKeyEntry, ChatMessageInput, CredentialState, KeyStatus, ModelCatalogEntry, ProviderConfig, ProviderType, PublicProviderConfig, ResilienceBudgetConfig, ResilienceOverviewSnapshot, TokenUsageBreakdown } from '../types.ts';
import { type UsageTracker } from '../usageTracker.ts';
import type { ExecutionHistoryStore } from '../executionHistory.ts';
import type { LocalLmBridgeManager } from '../localBridge.ts';
import { classifyDetailedAiError, computeKeyId, EXHAUSTED_FULL_BANNER, getErrorRecoveryPolicy, getKeyStatusLabelEs, KeyPoolManager } from '../resilience/keyEngine.ts';
import { resolveStudioDataRoot } from '../studioStore.ts';
import { encryptSecret, encryptSecretForUser, getCredentialSystemStatus, inspectEncryptedSecret, isAnyEncryptedSecret, redactSecrets, resealSecretForUser, tryDecryptSecretForUser, type CredentialFormat } from '../credentialService.ts';
import { EncryptedProviderStore, type PersistedProviderScope, type ProviderStoreStatus } from './providerStore.ts';
import crypto from 'node:crypto';
import { buildCloudRunBridgeGuidance, detectRuntimeEnvironment, isAuthorizedLocalProvider } from '../localProviderPolicy.ts';
import { isLocalLoopbackUrl } from '../netGuard.ts';
import { PROVIDER_PRESETS, isKeyOptionalRemoteUrl, resolveProviderType, sanitizeApiKey } from './presets.ts';
import { detectProviderConfigIssue, isRetiredGitHubModelsUrl, migrateDeprecatedProviderModel } from './transport.ts';
import { RecoveryAttemptTrace, maskApiKey } from './errors.ts';
import { CURATED_CATALOG_MODELS, inferModelMetadata, isModelFreeModeAllowed } from './catalog.ts';
import type { GeminiInteractionsOptions } from './gemini.ts';
import type { SubstituteCause } from './substituteCause.ts';

export abstract class ProviderRegistryCoreLayer {
  protected providers = new Map<string, ProviderConfig>();
  protected discoveredModels = new Map<string, string[]>();
  protected userProviders = new Map<string, Map<string, ProviderConfig>>();
  protected userDeletedDefaults = new Map<string, Set<string>>();
  protected userDiscoveredModels = new Map<string, Map<string, string[]>>();
  protected usageTracker: UsageTracker | null = null;
  protected executionHistory: ExecutionHistoryStore | null = null;
  protected localBridge: LocalLmBridgeManager | null = null;
  protected lastRecordedDecryptIssue = new Map<string, string>();
  public readonly keyPool: KeyPoolManager;
  // Fase 42: persistencia cifrada en disco (ver providerStore.ts).
  protected readonly providerDataRoot: string;
  protected providerStore: EncryptedProviderStore | null = null;
  protected seedSnapshot = new Map<string, string>();
  protected localDeletedDefaults = new Set<string>();
  /** Alcances limpiados de memoria (logout) cuyo disco no se debe pisar. */
  protected detachedScopes = new Set<string>();
  protected providerTombstones = new Map<string, Set<string>>();
  protected migratedPlaintextKeys = 0;

  constructor(
    usageTracker?: UsageTracker,
    dataRoot?: string,
    executionHistory?: ExecutionHistoryStore,
    options?: { providerPersistence?: boolean }
  ) {
    this.usageTracker = usageTracker || null;
    this.executionHistory = executionHistory || null;
    const effectiveDataRoot = dataRoot || usageTracker?.dataRoot || resolveStudioDataRoot();
    this.providerDataRoot = effectiveDataRoot;
    this.keyPool = new KeyPoolManager(effectiveDataRoot);
    if (this.usageTracker) {
      this.usageTracker.setHealthyKeyChecker((p, uid) => this.hasHealthyKey(p, uid));
    }
    this.seedDefaults();
    for (const [name, cfg] of this.providers.entries()) {
      this.seedSnapshot.set(name, JSON.stringify(this.normalizeForSnapshot(name, cfg)));
    }
    // En runtime real la persistencia va activa por defecto; en pruebas
    // solo cuando se pide explícitamente, para no compartir estado
    // entre casos que reutilizan el mismo dataRoot temporal.
    const persistenceEnabled =
      options?.providerPersistence ??
      (process.env.NODE_ENV !== 'test' && !process.env.VITEST);
    if (persistenceEnabled) {
      this.enableProviderPersistence();
    }
    const polliCfg = this.providers.get('Pollinations');
    if (polliCfg && !polliCfg.key && isKeyOptionalRemoteUrl(polliCfg.url)) {
      const keylessHealth = this.keyPool.getKeyHealth(
        'Pollinations',
        computeKeyId('', 'Pollinations-keyless')
      );
      if (keylessHealth?.status === 'invalid_key') {
        this.keyPool.resetProviderKeysHealth('Pollinations');
        this.usageTracker?.clearInvalidKey('Pollinations');
      }
    }
  }

  setExecutionHistory(history: ExecutionHistoryStore): void {
    this.executionHistory = history;
  }

  /**
   * Fase 42: normaliza una config para persistir/comparar. Una clave
   * que viene del entorno (preset con envVar y misma URL) NO se copia
   * a disco: al reiniciar se vuelve a sembrar desde el entorno.
   */
  protected normalizeForSnapshot(name: string, cfg: ProviderConfig): ProviderConfig {
    const clone: ProviderConfig = {
      ...cfg,
      backupKeys: (cfg.backupKeys || []).map((b) => ({ ...b })),
    };
    const preset = PROVIDER_PRESETS[name];
    if (preset?.envVar && clone.key && clone.url === preset.url) {
      const envKey = sanitizeApiKey(process.env[preset.envVar] || '');
      if (envKey) {
        const dec = tryDecryptSecretForUser(clone.key);
        if (dec.ok && sanitizeApiKey(dec.value) === envKey) {
          clone.key = '';
        }
      }
    }
    return clone;
  }

  protected snapshotScope(uid: string): PersistedProviderScope {
    if (uid === 'local') {
      const providers: Record<string, ProviderConfig> = {};
      for (const [name, cfg] of this.providers.entries()) {
        const normalized = this.normalizeForSnapshot(name, cfg);
        // Solo diferencias contra la semilla: los presets intactos se
        // vuelven a sembrar al arrancar y no quedan congelados en disco.
        if (this.seedSnapshot.get(name) === JSON.stringify(normalized)) continue;
        providers[name] = normalized;
      }
      return {
        providers,
        deletedDefaults: [...this.localDeletedDefaults],
        discoveredModels: Object.fromEntries(
          [...this.discoveredModels.entries()].map(([k, v]) => [k, [...v]])
        ),
      };
    }
    const overrides = this.userProviders.get(uid);
    const providers: Record<string, ProviderConfig> = {};
    if (overrides) {
      for (const [name, cfg] of overrides.entries()) {
        providers[name] = this.normalizeForSnapshot(name, cfg);
      }
    }
    return {
      providers,
      deletedDefaults: [...(this.userDeletedDefaults.get(uid) || [])],
      discoveredModels: Object.fromEntries(
        [...(this.userDiscoveredModels.get(uid)?.entries() || [])].map(([k, v]) => [
          k,
          [...v],
        ])
      ),
    };
  }

  /**
   * Fase 42: guarda el alcance en el almacén cifrado. Nunca lanza hacia
   * la petición: un fallo queda en el estado (sin secretos) y en log
   * redactado; la operación en memoria ya ocurrió.
   */
  protected persistProviderScope(ownerUid?: string): void {
    if (!this.providerStore) return;
    const uid = this.normalizeOwnerUid(ownerUid);
    try {
      let scope = this.snapshotScope(uid);
      if (this.detachedScopes.has(uid)) {
        // Tras logout la memoria se limpió pero el disco conserva los
        // proveedores: fusionar para no perderlos al guardar de nuevo,
        // respetando borrados explícitos (tombstones).
        const disk = this.providerStore.getScope(uid);
        if (disk) {
          const tombstones = this.providerTombstones.get(uid) || new Set<string>();
          const mergedProviders = { ...disk.providers, ...scope.providers };
          for (const name of tombstones) delete mergedProviders[name];
          scope = {
            providers: mergedProviders,
            deletedDefaults: [
              ...new Set([...disk.deletedDefaults, ...scope.deletedDefaults]),
            ].filter((n) => !scope.providers[n]),
            discoveredModels: { ...disk.discoveredModels, ...scope.discoveredModels },
          };
        }
      }
      const ok = this.providerStore.saveScope(uid, scope);
      if (!ok) {
        const status = this.providerStore.getStatus();
        console.warn(
          `[MINATO Proveedores] No se pudo persistir el alcance ${uid === 'local' ? 'local' : 'de usuario'}: ${redactSecrets(status.lastError || 'almacén bloqueado')}`
        );
      }
    } catch (err: unknown) {
      console.warn(
        `[MINATO Proveedores] Error persistiendo proveedores: ${redactSecrets(err instanceof Error ? err.message : String(err))}`
      );
    }
  }

  /**
   * Fase 42: activa la persistencia cifrada y carga el estado del
   * servidor al arrancar (sin depender de navegador/Firestore).
   * Migra claves en claro a enc:v3 cuando se puede sellar; las que no
   * se pueden sellar quedan dentro del archivo cifrado, nunca en claro
   * en disco. Idempotente.
   */
  enableProviderPersistence(): ProviderStoreStatus & { migratedPlaintextKeys: number } {
    if (this.providerStore) return this.getProviderPersistenceStatus();
    this.providerStore = new EncryptedProviderStore(this.providerDataRoot);
    const { scopes, status } = this.providerStore.load();
    if (status.decryptFailed) {
      console.warn(
        `[MINATO Proveedores] Almacén cifrado no descifrable; se conservan los datos en disco sin sobrescribir. ${redactSecrets(status.lastError || '')}`
      );
      return this.getProviderPersistenceStatus();
    }
    const scopesToReseal = new Set<string>();
    for (const [uid, scope] of scopes.entries()) {
      if (uid === 'local') {
        for (const name of scope.deletedDefaults) {
          this.localDeletedDefaults.add(name);
          this.providers.delete(name);
        }
        for (const [name, cfg] of Object.entries(scope.providers)) {
          const seed = this.providers.get(name);
          const applied = { ...cfg, backupKeys: (cfg.backupKeys || []).map((b) => ({ ...b })) };
          // Clave de entorno no persistida: restaurarla de la semilla.
          if (!applied.key && seed?.key && applied.url === seed.url) {
            applied.key = seed.key;
          }
          this.providers.set(name, applied);
        }
        for (const [name, models] of Object.entries(scope.discoveredModels)) {
          this.discoveredModels.set(name, [...models]);
        }
      } else {
        const map = this.getOrCreateUserMap(uid);
        for (const [name, cfg] of Object.entries(scope.providers)) {
          map.set(name, { ...cfg, backupKeys: (cfg.backupKeys || []).map((b) => ({ ...b })) });
        }
        const deleted = this.getOrCreateUserDeleted(uid);
        for (const name of scope.deletedDefaults) deleted.add(name);
        const discovered = this.getOrCreateUserDiscovered(uid);
        for (const [name, models] of Object.entries(scope.discoveredModels)) {
          discovered.set(name, [...models]);
        }
      }
      if (this.resealPlaintextKeysInScope(uid)) scopesToReseal.add(uid);
    }
    if (status.migratedFromPlaintextFile) {
      for (const uid of scopes.keys()) scopesToReseal.add(uid);
    }
    for (const uid of scopesToReseal) {
      this.persistProviderScope(uid);
    }
    return this.getProviderPersistenceStatus();
  }

  /** Re-sella a enc:v3 las claves en claro de un alcance cargado. */
  protected resealPlaintextKeysInScope(uid: string): boolean {
    const map = uid === 'local' ? this.providers : this.userProviders.get(uid);
    if (!map) return false;
    let changed = false;
    const scopedUid = uid === 'local' ? undefined : uid;
    for (const [name, cfg] of map.entries()) {
      // En local solo se migran diferencias contra la semilla; la
      // semilla de entorno ya se sella en seedDefaults/sealEnvDefaults.
      if (
        uid === 'local' &&
        this.seedSnapshot.get(name) ===
          JSON.stringify(this.normalizeForSnapshot(name, cfg))
      ) {
        continue;
      }
      if (cfg.key && inspectEncryptedSecret(cfg.key) === 'plaintext') {
        const res = resealSecretForUser(cfg.key, scopedUid, { providerName: name });
        if (res.ok) {
          cfg.key = res.sealed;
          this.migratedPlaintextKeys += 1;
          changed = true;
        }
      }
      for (const backup of cfg.backupKeys || []) {
        if (backup.key && inspectEncryptedSecret(backup.key) === 'plaintext') {
          const res = resealSecretForUser(backup.key, scopedUid, {
            providerName: name,
          });
          if (res.ok) {
            backup.key = res.sealed;
            this.migratedPlaintextKeys += 1;
            changed = true;
          }
        }
      }
    }
    return changed;
  }

  getProviderPersistenceStatus(): ProviderStoreStatus & {
    migratedPlaintextKeys: number;
  } {
    if (!this.providerStore) {
      return {
        enabled: false,
        encrypted: true,
        algorithm: 'aes-256-gcm',
        keySource: 'unavailable',
        filePresent: false,
        durable: false,
        scopes: 0,
        providers: 0,
        migratedFromPlaintextFile: false,
        decryptFailed: false,
        writesBlocked: false,
        migratedPlaintextKeys: this.migratedPlaintextKeys,
      };
    }
    return {
      ...this.providerStore.getStatus(),
      migratedPlaintextKeys: this.migratedPlaintextKeys,
    };
  }

  protected extractEncV3KeyId(raw?: string): string | undefined {
    const clean = String(raw || '').trim();
    if (!clean.startsWith('enc:v3:')) return undefined;
    const body = clean.slice('enc:v3:'.length);
    const keyId = body.split('.')[0]?.trim();
    return keyId && /^[A-Za-z0-9_-]{3,40}$/.test(keyId) ? keyId : undefined;
  }

  clearVaultLockDedup(ownerUid?: string): void {
    const uid = this.normalizeOwnerUid(ownerUid);
    const prefix = `${uid}::vault_locked::`;
    for (const k of this.lastRecordedDecryptIssue.keys()) {
      if (k.startsWith(prefix)) this.lastRecordedDecryptIssue.delete(k);
    }
  }

  protected recordCredentialTelemetry(params: {
    ownerUid?: string;
    operation: string;
    providerName: string;
    modelId?: string;
    status: 'failed' | 'recovered' | 'success';
    authStage: string;
    credentialFormat?: CredentialFormat | 'empty' | 'env' | 'encrypted_unreadable' | 'unknown';
    decryptOutcome?: 'ok' | 'failed' | 'legacy_pending_recovery' | 'vault_locked' | 'not_applicable';
    authOutcome?: 'ok' | 'failed' | 'blocked';
    httpStatus?: number;
    rootCause?: string;
    fixApplied?: string;
    recovered?: boolean;
    originalError?: string;
    finalError?: string;
    category?: AiErrorCategory;
    latencyMs?: number;
    retries?: number;
    keyRotations?: number;
    vaultKeyId?: string;
    contextSentTokens?: number;
    contextAllowedTokens?: number;
    rotatedKeyIds?: string[];
    alternativeProvidersTried?: string[];
    repairsPerformed?: string[];
  }): void {
    if (!this.executionHistory) return;
    // Fase 8: aviso único de bóveda bloqueada por usuario/bóveda, sea cual sea
    // el proveedor que lo detectó primero; el resto no genera ruido repetido.
    if (params.decryptOutcome === 'vault_locked') {
      const noticeKey = `${this.normalizeOwnerUid(params.ownerUid)}::vault_locked::notice`;
      if (this.lastRecordedDecryptIssue.get(noticeKey) === 'VAULT_LOCKED_NOTICE') return;
      this.lastRecordedDecryptIssue.set(noticeKey, 'VAULT_LOCKED_NOTICE');
    }
    try {
      const safeOriginal = params.originalError
        ? redactSecrets(params.originalError).slice(0, 320)
        : undefined;
      const safeFinal = params.finalError
        ? redactSecrets(params.finalError).slice(0, 320)
        : undefined;
      const safeRoot = params.rootCause ? redactSecrets(params.rootCause).slice(0, 240) : undefined;
      const safeFix = params.fixApplied ? redactSecrets(params.fixApplied).slice(0, 240) : undefined;

      const detailed =
        params.status === 'failed' || params.status === 'recovered'
          ? classifyDetailedAiError(
              params.originalError || params.finalError || params.rootCause || '',
              params.httpStatus
            )
          : null;
      const policy = detailed ? getErrorRecoveryPolicy(detailed) : null;
      const isVaultLocked = params.decryptOutcome === 'vault_locked';
      const isDecryptFailed = params.decryptOutcome === 'failed';
      const isOfflineLocal =
        detailed?.detailedCode === 'connection_error' &&
        /econnrefused|connection refused|servicio local.*no disponible|ollama.*no responde/i.test(
          params.originalError || params.rootCause || ''
        );

      const resolvedErrorCode = isVaultLocked
        ? 'ERR_VAULT_LOCKED'
        : isDecryptFailed
          ? 'ERR_CREDENTIAL_DECRYPT'
          : detailed?.detailedCode === 'user_cancelled'
            ? 'ERR_USER_CANCELLED'
            : detailed?.isPermanentGone || params.httpStatus === 410
              ? 'ERR_MODEL_RETIRED'
              : detailed?.detailedCode === 'model_unavailable' || params.httpStatus === 404
                ? 'ERR_MODEL_UNAVAILABLE'
                : detailed?.detailedCode === 'context_too_large' || params.httpStatus === 413
                  ? 'ERR_CONTEXT_OVERFLOW'
                  : detailed?.detailedCode === 'invalid_key' || params.httpStatus === 401
                    ? 'ERR_PROVIDER_AUTH_INVALID'
                    : detailed?.detailedCode === 'insufficient_permissions' || params.httpStatus === 403
                      ? 'ERR_PROVIDER_FORBIDDEN'
                      : detailed?.detailedCode === 'quota_exhausted' || params.httpStatus === 402
                        ? 'ERR_PROVIDER_QUOTA_EXHAUSTED'
                        : detailed?.detailedCode === 'rate_limit' || params.httpStatus === 429
                          ? 'ERR_PROVIDER_RATE_LIMIT'
                          : detailed?.detailedCode === 'timeout' || params.httpStatus === 408
                            ? 'ERR_STREAM_TIMEOUT'
                            : isOfflineLocal
                              ? 'ERR_PROVIDER_OFFLINE'
                              : detailed?.detailedCode === 'service_unavailable' ||
                                  params.httpStatus === 502 ||
                                  params.httpStatus === 503 ||
                                  params.httpStatus === 504
                                ? 'ERR_PROVIDER_OVERLOADED'
                                : detailed?.detailedCode === 'connection_error'
                                  ? 'ERR_NETWORK_STREAM'
                                  : detailed?.detailedCode === 'empty_or_malformed'
                                    ? 'ERR_EMPTY_OR_MALFORMED'
                                    : detailed?.detailedCode === 'bad_request' || params.httpStatus === 400
                                      ? 'ERR_BAD_REQUEST'
                                      : 'ERR_PROVIDER_EXECUTION';

      const computedSeverity =
        params.status === 'recovered'
          ? 'recoverable_error'
          : params.status !== 'failed'
            ? 'info'
            : isVaultLocked
              ? 'warning'
              : isDecryptFailed ||
                  resolvedErrorCode === 'ERR_PROVIDER_AUTH_INVALID' ||
                  resolvedErrorCode === 'ERR_PROVIDER_FORBIDDEN'
                ? 'critical_error'
                : resolvedErrorCode === 'ERR_PROVIDER_RATE_LIMIT' ||
                    resolvedErrorCode === 'ERR_PROVIDER_OVERLOADED' ||
                    resolvedErrorCode === 'ERR_MODEL_UNAVAILABLE' ||
                    resolvedErrorCode === 'ERR_MODEL_RETIRED' ||
                    resolvedErrorCode === 'ERR_STREAM_TIMEOUT' ||
                    resolvedErrorCode === 'ERR_NETWORK_STREAM' ||
                    resolvedErrorCode === 'ERR_PROVIDER_OFFLINE' ||
                    resolvedErrorCode === 'ERR_CONTEXT_OVERFLOW'
                  ? 'recoverable_error'
                  : 'critical_error';

      this.executionHistory.record({
        id: `cred-${crypto.randomUUID()}`,
        ownerUid: params.ownerUid,
        source: 'chat',
        agentName: 'MINATO ProviderRegistry',
        operation: params.operation,
        stage: params.authStage,
        providerName: params.providerName,
        modelId: params.modelId || 'unknown',
        status: params.status,
        severity: computedSeverity,
        durationMs: params.latencyMs,
        retries: params.retries,
        keyRotations: params.keyRotations,
        recovered: Boolean(params.recovered),
        originalError: safeOriginal,
        originalErrorCategory: params.category || detailed?.category,
        finalError: safeFinal,
        recoverySummary: safeFix,
        contextSentTokens: params.contextSentTokens,
        contextAllowedTokens: params.contextAllowedTokens,
        rotatedKeyIds: params.rotatedKeyIds,
        alternativeProvidersTried: params.alternativeProvidersTried,
        repairsPerformed: params.repairsPerformed,
        diagnosis:
          params.status === 'failed' || params.status === 'recovered'
            ? {
                errorCode: resolvedErrorCode,
                humanSummary: isVaultLocked
                  ? 'Bóveda bloqueada: desbloquéala para usar tus claves.'
                  : safeRoot ||
                    safeFinal ||
                    safeOriginal ||
                    `Evento de credenciales en ${params.providerName}`,
                technicalCause: safeRoot || safeOriginal || params.authStage,
                suggestedAction:
                  safeFix ||
                  (isVaultLocked
                    ? 'Desbloquea tu bóveda Zero-Knowledge desde el panel de seguridad normal de MINATO.'
                    : policy?.recommendedAction ||
                      'Revisa la configuración y las credenciales en Proveedores.'),
                canRetryAutomatically:
                  !isVaultLocked && !isDecryptFailed && Boolean(policy?.retryable ?? params.status === 'recovered'),
              }
            : undefined,
        timelineMessage:
          safeFix || safeFinal || safeOriginal || `${params.providerName}: ${params.authStage}`,
        metadata: {
          authStage: params.authStage,
          credentialFormat: params.credentialFormat || 'unknown',
          decryptOutcome: params.decryptOutcome || 'ok',
          authOutcome: params.authOutcome || 'unknown',
          recovered: Boolean(params.recovered),
          ...(params.httpStatus !== undefined ? { httpStatus: params.httpStatus } : {}),
          ...(isVaultLocked && params.vaultKeyId ? { vaultKeyId: params.vaultKeyId } : {}),
          ...(safeRoot ? { rootCause: safeRoot } : {}),
          ...(safeFix ? { fixApplied: safeFix } : {}),
        },
      });
    } catch {
      // Telemetry must never break provider requests
    }
  }

  protected normalizeOwnerUid(ownerUid?: string): string {
    const clean = ownerUid?.trim();
    return clean && clean !== 'local' ? clean : 'local';
  }

  protected isScopedUser(ownerUid?: string): boolean {
    const uid = this.normalizeOwnerUid(ownerUid);
    return uid !== 'local';
  }

  protected getOrCreateUserMap(ownerUid: string): Map<string, ProviderConfig> {
    let map = this.userProviders.get(ownerUid);
    if (!map) {
      map = new Map<string, ProviderConfig>();
      this.userProviders.set(ownerUid, map);
    }
    return map;
  }

  protected getOrCreateUserDeleted(ownerUid: string): Set<string> {
    let set = this.userDeletedDefaults.get(ownerUid);
    if (!set) {
      set = new Set<string>();
      this.userDeletedDefaults.set(ownerUid, set);
    }
    return set;
  }

  protected getOrCreateUserDiscovered(ownerUid: string): Map<string, string[]> {
    let map = this.userDiscoveredModels.get(ownerUid);
    if (!map) {
      map = new Map<string, string[]>();
      this.userDiscoveredModels.set(ownerUid, map);
    }
    return map;
  }

  protected getEffectiveEntries(ownerUid?: string): Array<[string, ProviderConfig, boolean]> {
    if (!this.isScopedUser(ownerUid)) {
      return Array.from(this.providers.entries()).map(([name, cfg]) => [name, cfg, false]);
    }
    const uid = this.normalizeOwnerUid(ownerUid);
    const overrides = this.userProviders.get(uid);
    const deleted = this.userDeletedDefaults.get(uid);
    const result = new Map<string, [ProviderConfig, boolean]>();
    for (const [name, cfg] of this.providers.entries()) {
      if (deleted?.has(name)) continue;
      result.set(name, [cfg, false]);
    }
    if (overrides) {
      for (const [name, cfg] of overrides.entries()) {
        result.set(name, [cfg, true]);
      }
    }
    return Array.from(result.entries()).map(([name, [cfg, isOverride]]) => [
      name,
      cfg,
      isOverride,
    ]);
  }

  protected resolvePoolProviderName(name: string, ownerUid?: string): string {
    if (!this.isScopedUser(ownerUid)) return name;
    const uid = this.normalizeOwnerUid(ownerUid);
    if (this.userProviders.get(uid)?.has(name)) {
      return `${name}::u:${uid}`;
    }
    return name;
  }

  setUsageTracker(tracker: UsageTracker): void {
    this.usageTracker = tracker;
    this.usageTracker.setHealthyKeyChecker((p, uid) => this.hasHealthyKey(p, uid));
  }

  getUsageTracker(): UsageTracker | null {
    return this.usageTracker;
  }

  setLocalBridge(bridge: LocalLmBridgeManager): void {
    this.localBridge = bridge;
  }

  getLocalBridge(): LocalLmBridgeManager | null {
    return this.localBridge;
  }

  protected isKeylessProvider(name: string, cfg: ProviderConfig): boolean {
    const ptype = resolveProviderType(name, cfg);
    return (
      ptype === 'ollama' ||
      ptype === 'lm_studio' ||
      isAuthorizedLocalProvider(name, ptype, cfg.url) ||
      (isKeyOptionalRemoteUrl(cfg.url) && !cfg.key)
    );
  }

  hasHealthyKey(name: string, ownerUid?: string): boolean {
    const cfg = this.get(name, ownerUid);
    if (!cfg || !cfg.enabled) return false;
    const poolName = this.resolvePoolProviderName(name, ownerUid);
    return this.keyPool.hasHealthyKey(poolName, cfg, {
      isKeyless: this.isKeylessProvider(name, cfg),
    });
  }

  protected seedDefaults() {
    const defaults: Array<[string, number]> = [
      ['Groq', 10],
      ['Gemini', 20],
      ['Gemini AI Studio', 25],
      ['OpenRouter', 30],
      ['NVIDIA NIM', 40],
      ['Cohere', 50],
      ['Pollinations', 60],
      ['GitHub Models', 65],
      ['Mistral', 70],
      ['OpenAI', 80],
      ['DeepSeek', 90],
      ['Anthropic', 100],
      ['SambaNova', 105],
      ['SiliconFlow', 108],
      ['Scaleway', 110],
      ['Cerebras', 115],
      ['Hugging Face', 120],
      ['Together AI', 125],
      ['Fireworks AI', 130],
      ['DeepInfra', 135],
      ['Hyperbolic', 140],
      ['Novita AI', 145],
      ['Nebius AI', 150],
      ['xAI', 155],
      ['Perplexity', 160],
      ['Alibaba Qwen', 165],
      ['Moonshot Kimi', 170],
    ];
    for (const [name, priority] of defaults) {
      const preset = PROVIDER_PRESETS[name];
      if (!preset) continue;
      const envKey = preset.envVar ? sanitizeApiKey(process.env[preset.envVar] || '') : '';
      const sealedEnvKey =
        envKey && getCredentialSystemStatus().canSealNewCredentials
          ? encryptSecret(envKey)
          : envKey;
      this.providers.set(name, {
        type: preset.type,
        url: preset.url,
        model: preset.model,
        key: sealedEnvKey,
        enabled: !preset.deprecated,
        priority,
        compatible: true,
      });
    }
  }

  sealEnvDefaults(): void {
    if (!getCredentialSystemStatus().canSealNewCredentials) return;
    for (const [name, cfg] of this.providers.entries()) {
      if (cfg.key && inspectEncryptedSecret(cfg.key) === 'plaintext') {
        this.providers.set(name, {
          ...cfg,
          key: encryptSecret(cfg.key),
        });
      }
    }
  }

  resetProviderHealth(name: string, ownerUid?: string): void {
    const poolName = this.resolvePoolProviderName(name, ownerUid);
    this.keyPool.resetProviderKeysHealth(poolName);
    this.usageTracker?.clearInvalidKey(name, ownerUid);
    const cfg = this.get(name, ownerUid);
    if (cfg) {
      this.keyPool.syncProviderKeys(poolName, cfg, {
        isKeyless: this.isKeylessProvider(name, cfg),
      });
    }
  }

  protected sealForScope(plaintext: string, ownerUid?: string): string {
    const clean = sanitizeApiKey(plaintext);
    if (!clean) return '';
    if (this.isScopedUser(ownerUid)) {
      return encryptSecretForUser(clean, this.normalizeOwnerUid(ownerUid));
    }
    return encryptSecret(clean);
  }

  protected decryptConfigWithDiagnostics(
    cfg: ProviderConfig,
    ownerUid?: string
  ): {
    config: ProviderConfig;
    decryptionIssue?: string;
    primaryPreservedRaw?: string;
    keyFormat: CredentialFormat | 'empty';
    legacyPendingRecovery: boolean;
    vaultLocked: boolean;
    vaultRequiredKeyId?: string;
    decryptionErrorCode?: string;
  } {
    let decryptionIssue: string | undefined;
    let primaryPreservedRaw: string | undefined;
    let key = '';
    const scopedUid = this.isScopedUser(ownerUid)
      ? this.normalizeOwnerUid(ownerUid)
      : undefined;
    const keyFormat: CredentialFormat | 'empty' = cfg.key
      ? inspectEncryptedSecret(cfg.key)
      : 'empty';
    let legacyPendingRecovery = false;
    let vaultLocked = false;
    let vaultRequiredKeyId: string | undefined;
    let decryptionErrorCode: string | undefined;

    if (cfg.key) {
      const res = tryDecryptSecretForUser(cfg.key, scopedUid);
      if (res.ok) {
        key = sanitizeApiKey(res.value);
      } else {
        decryptionIssue =
          res.error || 'Error de descifrado en la API Key cifrada almacenada.';
        primaryPreservedRaw = cfg.key;
        legacyPendingRecovery = Boolean(res.legacyPendingRecovery);
        if (res.vaultLocked) {
          vaultLocked = true;
          vaultRequiredKeyId = res.keyId || this.extractEncV3KeyId(cfg.key);
        }
        if (res.errorCode) {
          decryptionErrorCode = res.errorCode;
        }
      }
    }

    const backupKeys: BackupKeyEntry[] = [];
    for (const b of cfg.backupKeys || []) {
      if (!b.key) {
        backupKeys.push({ ...b, key: '' });
        continue;
      }
      const bRes = tryDecryptSecretForUser(b.key, scopedUid);
      if (bRes.ok) {
        backupKeys.push({ ...b, key: sanitizeApiKey(bRes.value), sealedKey: undefined });
      } else {
        if (!decryptionIssue) {
          decryptionIssue =
            bRes.error || 'Error de descifrado en una clave de respaldo almacenada.';
        }
        if (bRes.legacyPendingRecovery) legacyPendingRecovery = true;
        if (bRes.vaultLocked) {
          vaultLocked = true;
          if (!vaultRequiredKeyId) {
            vaultRequiredKeyId = bRes.keyId || this.extractEncV3KeyId(b.key);
          }
        }
        if (!decryptionErrorCode && bRes.errorCode) {
          decryptionErrorCode = bRes.errorCode;
        }
        backupKeys.push({ ...b, key: '', sealedKey: b.key });
      }
    }
    const normalizedModel = migrateDeprecatedProviderModel('', cfg.url, cfg.model);
    return {
      config: {
        ...cfg,
        ...(normalizedModel ? { model: normalizedModel } : {}),
        key,
        backupKeys,
      },
      keyFormat,
      legacyPendingRecovery,
      vaultLocked,
      ...(vaultRequiredKeyId ? { vaultRequiredKeyId } : {}),
      ...(decryptionErrorCode ? { decryptionErrorCode } : {}),
      ...(decryptionIssue ? { decryptionIssue } : {}),
      ...(primaryPreservedRaw ? { primaryPreservedRaw } : {}),
    };
  }

  protected decryptConfig(cfg: ProviderConfig, ownerUid?: string): ProviderConfig {
    return this.decryptConfigWithDiagnostics(cfg, ownerUid).config;
  }

  protected encryptBackupKeys(raw: BackupKeyEntry[], ownerUid?: string): BackupKeyEntry[] {
    const canSeal = getCredentialSystemStatus().canSealNewCredentials;
    return raw.map((b) => ({
      ...b,
      key:
        !canSeal && b.sealedKey && isAnyEncryptedSecret(b.sealedKey)
          ? b.sealedKey
          : b.key
            ? this.sealForScope(sanitizeApiKey(b.key), ownerUid)
            : b.sealedKey && isAnyEncryptedSecret(b.sealedKey)
              ? b.sealedKey
              : '',
      sealedKey: undefined,
    }));
  }

  protected sanitizeBackupKeys(
    raw: BackupKeyEntry[] | undefined,
    activeKey: string,
    ownerUid?: string,
    options?: { preserveUnreadable?: boolean }
  ): BackupKeyEntry[] {
    if (!Array.isArray(raw)) return [];
    const scopedUid = this.isScopedUser(ownerUid)
      ? this.normalizeOwnerUid(ownerUid)
      : undefined;
    const activeDec = activeKey
      ? tryDecryptSecretForUser(activeKey, scopedUid)
      : { ok: true, value: '' };
    const cleanActive = activeDec.ok ? sanitizeApiKey(activeDec.value) : '';
    const seen = new Set<string>();
    if (cleanActive) seen.add(cleanActive);
    const cleaned: BackupKeyEntry[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const sealedCand = sanitizeApiKey(item.sealedKey);
      const rawCand = sealedCand || sanitizeApiKey(item.key);
      if (!rawCand) continue;
      const itemDec = tryDecryptSecretForUser(rawCand, scopedUid);
      if (!itemDec.ok) {
        if (options?.preserveUnreadable && isAnyEncryptedSecret(rawCand)) {
          if (seen.has(rawCand)) continue;
          seen.add(rawCand);
          cleaned.push({
            id:
              typeof item.id === 'string' && item.id.trim()
                ? item.id.trim().slice(0, 80)
                : `bkp-enc-${cleaned.length + 1}`,
            label: String(item.label || `Respaldo ${cleaned.length + 1}`)
              .trim()
              .slice(0, 60),
            key: '',
            sealedKey: rawCand,
            exhausted: Boolean(item.exhausted),
            enabled: item.enabled !== false,
            priority: Math.max(
              1,
              Math.min(999, Number(item.priority ?? cleaned.length + 2) || cleaned.length + 2)
            ),
            weight: Math.max(1, Math.min(100, Number(item.weight ?? 1) || 1)),
          });
          if (cleaned.length >= 100) break;
          continue;
        }
        if (sealedCand) {
          throw new Error(
            itemDec.error ||
              'Error de descifrado: clave de respaldo cifrada incompatible o Vault bloqueado.'
          );
        }
        continue;
      }
      const k = sanitizeApiKey(itemDec.value);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      cleaned.push({
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim().slice(0, 80)
            : computeKeyId(k),
        label: String(item.label || `Respaldo ${cleaned.length + 1}`)
          .trim()
          .slice(0, 60),
        key: k,
        ...(sealedCand && isAnyEncryptedSecret(sealedCand) ? { sealedKey: sealedCand } : {}),
        exhausted: Boolean(item.exhausted),
        enabled: item.enabled !== false,
        priority: Math.max(
          1,
          Math.min(999, Number(item.priority ?? cleaned.length + 2) || cleaned.length + 2)
        ),
        weight: Math.max(1, Math.min(100, Number(item.weight ?? 1) || 1)),
      });
      if (cleaned.length >= 100) break;
    }
    return cleaned;
  }

  clearUserSessionCredentials(ownerUid?: string): void {
    // Fase 42: limpia solo la memoria de la sesión. El almacén cifrado
    // en disco se conserva (esa es la persistencia); el alcance queda
    // "detached" para que un guardado posterior fusione sin perderlo.
    if (this.isScopedUser(ownerUid)) {
      const uid = this.normalizeOwnerUid(ownerUid);
      this.detachedScopes.add(uid);
      this.userProviders.delete(uid);
      this.userDeletedDefaults.delete(uid);
      this.userDiscoveredModels.delete(uid);
      for (const k of this.lastRecordedDecryptIssue.keys()) {
        if (k.startsWith(`${uid}::`)) this.lastRecordedDecryptIssue.delete(k);
      }
      return;
    }
    this.detachedScopes.add('local');
    this.providers.clear();
    this.discoveredModels.clear();
    this.lastRecordedDecryptIssue.clear();
    this.seedDefaults();
    for (const [name, rawCfg] of this.providers.entries()) {
      const dec = this.decryptConfig(rawCfg);
      this.keyPool.resetProviderKeysHealth(name);
      this.keyPool.syncProviderKeys(name, dec, {
        isKeyless: this.isKeylessProvider(name, dec),
      });
    }
  }

  listPublic(ownerUid?: string): PublicProviderConfig[] {
    const items: PublicProviderConfig[] = [];
    for (const [name, rawCfg] of this.getEffectiveEntries(ownerUid)) {
      const diag = this.decryptConfigWithDiagnostics(rawCfg, ownerUid);
      const {
        config: cfg,
        decryptionIssue,
        keyFormat,
        legacyPendingRecovery,
        vaultLocked,
        vaultRequiredKeyId,
        decryptionErrorCode,
      } = diag;
      const preset = PROVIDER_PRESETS[name];
      const envKey = preset?.envVar
        ? sanitizeApiKey(process.env[preset.envVar] || '')
        : '';
      const isEnvBacked = Boolean(envKey && cfg.key === envKey);
      const ptypeResolved = resolveProviderType(name, cfg);
      const isLocal = isAuthorizedLocalProvider(name, ptypeResolved, cfg.url);
      const runtimeInfo = detectRuntimeEnvironment();
      const bridgeConnected =
        isLocal && ptypeResolved === 'lm_studio'
          ? Boolean(this.localBridge?.isConnectedForUser(ownerUid || 'local'))
          : false;
      const localConnectionMode = isLocal
        ? runtimeInfo.isRemoteCloud
          ? bridgeConnected
            ? 'authenticated_bridge'
            : 'bridge_required'
          : 'direct_loopback'
        : undefined;
      const isKeyless = this.isKeylessProvider(name, cfg);
      const poolName = this.resolvePoolProviderName(name, ownerUid);
      this.keyPool.syncProviderKeys(poolName, cfg, { isKeyless });
      const primaryKeyId = cfg.key ? computeKeyId(cfg.key) : undefined;
      const primaryHealth = primaryKeyId
        ? this.keyPool.getKeyHealth(poolName, primaryKeyId)
        : undefined;

      const configDiagnostic = detectProviderConfigIssue(name, {
        ...cfg,
        decryptionIssue,
      });

      const hasEncryptedBackup = (rawCfg.backupKeys || []).some((b) =>
        Boolean(b.key && isAnyEncryptedSecret(b.key))
      );
      const hasAnyStoredKey =
        Boolean(cfg.key) || Boolean(decryptionIssue && (rawCfg.key || hasEncryptedBackup));
      const isAuthPermError =
        (!vaultLocked && Boolean(decryptionIssue)) ||
        (!this.keyPool.hasHealthyKey(poolName, cfg, { isKeyless }) &&
          primaryHealth?.status === 'insufficient_permissions');
      const isInvalidKey =
        Boolean(this.usageTracker?.isProviderKeyInvalid(name, ownerUid)) ||
        (!this.keyPool.hasHealthyKey(poolName, cfg, { isKeyless }) &&
          primaryHealth?.status === 'invalid_key');
      const hasCooldown = Boolean(this.usageTracker?.getCooldown(name, cfg.model, ownerUid));
      const isolation = this.usageTracker?.getIsolation(name, cfg.model, ownerUid);
      const isTempUnavailable =
        !isInvalidKey &&
        !isAuthPermError &&
        !legacyPendingRecovery &&
        !vaultLocked &&
        (hasCooldown ||
          (Boolean(cfg.key) &&
            !this.keyPool.hasHealthyKey(poolName, cfg, { isKeyless }) &&
            (primaryHealth?.status === 'rate_limited' ||
              primaryHealth?.status === 'quota_exhausted' ||
              primaryHealth?.status === 'service_unavailable')));

      let credentialState: CredentialState = 'no_credentials';
      if (vaultLocked) {
        credentialState = 'zk_vault_locked';
      } else if (legacyPendingRecovery) {
        credentialState = 'legacy_pending_recovery';
      } else if (isAuthPermError) {
        credentialState = 'auth_error';
      } else if (isInvalidKey) {
        credentialState = 'invalid';
      } else if (isTempUnavailable) {
        credentialState = 'temporarily_unavailable';
      } else if (cfg.key || (cfg.backupKeys || []).some((b) => Boolean(b.key))) {
        credentialState = 'active';
      } else {
        credentialState = 'no_credentials';
      }

      items.push({
        name,
        type: cfg.type,
        url: cfg.url,
        model: cfg.model,
        hasKey: hasAnyStoredKey,
        keyPreview: isEnvBacked ? 'MINATO Cloud (Env)' : maskApiKey(cfg.key),
        keyFormat: isEnvBacked
          ? 'env'
          : vaultLocked
            ? keyFormat
            : decryptionIssue
              ? 'encrypted_unreadable'
              : keyFormat,
        ...(keyFormat !== 'empty' ? { rawKeyFormat: keyFormat } : {}),
        credentialState,
        ...(isolation ? { isolatedKind: isolation.kind, isolatedReason: isolation.reason, isolatedUntil: isolation.until } : {}),
        ...(legacyPendingRecovery && !vaultLocked ? { legacyPendingRecovery: true } : {}),
        ...(decryptionIssue && !vaultLocked ? { decryptionError: true } : {}),
        ...(decryptionErrorCode ? { decryptionErrorCode } : {}),
        vaultLocked,
        ...(vaultRequiredKeyId ? { vaultRequiredKeyId } : {}),
        primaryKeyId,
        primaryKeyStatus: primaryHealth?.status || (cfg.key ? 'available' : undefined),
        primaryKeyStatusLabelEs: primaryHealth
          ? getKeyStatusLabelEs(primaryHealth.status)
          : cfg.key
            ? getKeyStatusLabelEs('available')
            : undefined,
        primaryKeyFullyExhausted: Boolean(
          primaryHealth?.status === 'quota_exhausted' &&
            primaryHealth?.exhaustionScope !== 'model_only'
        ),
        primaryKeyExhaustedBanner:
          primaryHealth?.status === 'quota_exhausted' &&
          primaryHealth?.exhaustionScope !== 'model_only'
            ? EXHAUSTED_FULL_BANNER
            : undefined,
        primaryKeyExhaustionScope: primaryHealth?.exhaustionScope,
        primaryKeyModelStates: primaryKeyId
          ? this.keyPool.getKeyModelStates(poolName, primaryKeyId)
          : [],
        backupKeys: isEnvBacked
          ? []
          : (cfg.backupKeys || []).map((b, idx) => {
              const bId = b.id || computeKeyId(b.key, `bkp-${idx}`);
              const bHealth = this.keyPool.getKeyHealth(poolName, bId);
              const resolvedStatus =
                bHealth?.status ||
                (b.enabled === false
                  ? 'disabled'
                  : b.exhausted
                    ? 'quota_exhausted'
                    : 'available');
              const bFullyExhausted =
                resolvedStatus === 'quota_exhausted' &&
                bHealth?.exhaustionScope !== 'model_only';
              return {
                id: bId,
                label: b.label,
                keyPreview: maskApiKey(b.key),
                exhausted:
                  Boolean(b.exhausted) || bHealth?.status === 'quota_exhausted',
                enabled: b.enabled !== false,
                priority: b.priority ?? idx + 2,
                weight: b.weight ?? 1,
                status: resolvedStatus,
                statusLabelEs: getKeyStatusLabelEs(resolvedStatus),
                isFullyExhausted: bFullyExhausted,
                exhaustedBanner: bFullyExhausted ? EXHAUSTED_FULL_BANNER : undefined,
                exhaustionScope: bHealth?.exhaustionScope,
                modelStates: this.keyPool.getKeyModelStates(poolName, bId),
                recoverAt: bHealth?.recoverAt ?? null,
                requests: bHealth?.requests ?? 0,
                errors: bHealth?.errors ?? 0,
                avgLatencyMs: bHealth?.avgLatencyMs ?? 0,
                lastErrorMessage: bHealth?.lastErrorMessage,
              };
            }),
        enabled: cfg.enabled,
        priority: cfg.priority,
        source: isEnvBacked ? 'env' : 'session',
        tier: isLocal ? 'free' : preset?.tier || 'free',
        accessTier: isLocal ? 'free_keyless' : preset?.accessTier || 'free',
        capabilities: preset?.capabilities || ['chat', 'code'],
        configured: configDiagnostic === null && (!isLocal || !runtimeInfo.isRemoteCloud || bridgeConnected),
        incompleteConfig: Boolean(configDiagnostic?.incomplete),
        ...(configDiagnostic
          ? { configurationIssue: configDiagnostic.issue }
          : isLocal && ptypeResolved === 'lm_studio' && runtimeInfo.isRemoteCloud && !bridgeConnected
            ? { configurationIssue: buildCloudRunBridgeGuidance(name) }
            : isLocal && ptypeResolved === 'ollama' && runtimeInfo.isRemoteCloud && isLocalLoopbackUrl(cfg.url)
              ? {
                  configurationIssue:
                    'Ollama local (127.0.0.1) no es accesible desde Cloud Run; ejecuta MINATO en local o usa un proveedor en la nube.',
                }
              : {}),
        isLocal,
        runtimeEnvironment: runtimeInfo.mode,
        ...(localConnectionMode ? { localConnectionMode } : {}),
        ...(isLocal && ptypeResolved === 'lm_studio' ? { bridgeConnected } : {}),
      });
    }
    return items.sort(
      (a, b) => a.priority - b.priority || a.name.localeCompare(b.name)
    );
  }

  checkFreeModeCompliance(
    providerName: string,
    modelId: string,
    freeModeOnly: boolean,
    allowPaid = false,
    ownerUid?: string
  ): void {
    if (!freeModeOnly || allowPaid) return;
    const cfg = this.getRawStored(providerName, ownerUid);
    if (!isModelFreeModeAllowed(providerName, modelId, cfg)) {
      const preset = PROVIDER_PRESETS[providerName];
      if (preset?.tier === 'paid') {
        throw new Error(
          `Modo Gratis activo: "${providerName}" requiere saldo o suscripción de pago. Activa "Permitir de pago" o desactiva el Modo Gratis en Configuración/Proveedores para usarlo.`
        );
      }
      throw new Error(
        `Modo Gratis activo: el modelo "${modelId}" en "${providerName}" es de pago o requiere créditos. Elige un modelo gratuito o autoriza modelos de pago.`
      );
    }
  }

  listModelCatalog(freeModeOnly = true, ownerUid?: string): ModelCatalogEntry[] {
    const byKey = new Map<string, ModelCatalogEntry>();

    for (const entry of CURATED_CATALOG_MODELS) {
      const cfg = this.getRawStored(entry.providerName, ownerUid);
      const isDeprecated =
        Boolean(entry.deprecated) ||
        Boolean(PROVIDER_PRESETS[entry.providerName]?.deprecated) ||
        isRetiredGitHubModelsUrl(cfg?.url || PROVIDER_PRESETS[entry.providerName]?.url || '') ||
        migrateDeprecatedProviderModel(
          entry.providerName,
          cfg?.url || PROVIDER_PRESETS[entry.providerName]?.url || '',
          entry.id
        ) !== entry.id;
      const item: ModelCatalogEntry = {
        ...entry,
        freeModeAllowed: isModelFreeModeAllowed(entry.providerName, entry.id, cfg),
        source: 'preset',
        ...(isDeprecated ? { deprecated: true } : {}),
      };
      byKey.set(`${item.providerName}::${item.id}`, item);
    }

    const userDiscMap = this.isScopedUser(ownerUid)
      ? this.userDiscoveredModels.get(this.normalizeOwnerUid(ownerUid))
      : undefined;

    for (const [providerName, cfg] of this.getEffectiveEntries(ownerUid)) {
      if (cfg.model) {
        const key = `${providerName}::${cfg.model}`;
        if (!byKey.has(key)) {
          byKey.set(key, inferModelMetadata(providerName, cfg.model, cfg, 'custom'));
        }
      }
      const discovered =
        userDiscMap?.get(providerName) || this.discoveredModels.get(providerName) || [];
      for (const modelId of discovered) {
        const key = `${providerName}::${modelId}`;
        if (!byKey.has(key)) {
          byKey.set(key, inferModelMetadata(providerName, modelId, cfg, 'discovered'));
        }
      }
    }

    const items = Array.from(byKey.values());
    return freeModeOnly ? items.filter((m) => m.freeModeAllowed) : items;
  }

  async discoverModelsForProvider(name: string, ownerUid?: string): Promise<string[]> {
    const cfg = this.get(name, ownerUid);
    if (!cfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const models = await this.listAvailableModels(name, {
      type: cfg.type,
      url: cfg.url,
      useStoredKey: true,
      ownerUid,
    });
    if (this.isScopedUser(ownerUid)) {
      this.getOrCreateUserDiscovered(this.normalizeOwnerUid(ownerUid)).set(name, models);
    } else {
      this.discoveredModels.set(name, models);
    }
    this.persistProviderScope(ownerUid);
    return models;
  }

  // Firmas abstractas de los métodos implementados en las capas siguientes
  // (Fase 4): permiten que cada capa llame a métodos de capas posteriores
  // con tipado, sin emitir código en runtime.
  abstract get(name: string, ownerUid?: string): ProviderConfig | undefined;
  abstract getRawStored(name: string, ownerUid?: string): ProviderConfig | undefined;
  protected abstract ensureMutableTargetForUser(name: string, ownerUid?: string): {
    targetMap: Map<string, ProviderConfig>;
    rawCfg?: ProviderConfig;
    poolName: string;
  };
  abstract upsert(name: string, input: {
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
    }, ownerUid?: string): void;
  abstract rotateKey(name: string, options: {
      newKey?: string;
      backupIndex?: number;
      label?: string;
      archiveOldKey?: boolean;
      markOldExhausted?: boolean;
      reactivateBackupIndex?: number;
      deleteBackupIndex?: number;
    }, ownerUid?: string): { provider: string; keyPreview: string };
  abstract delete(name: string, ownerUid?: string): boolean;
  abstract addProviderKeys(name: string, keys: Array<{
      label?: string;
      key: string;
      enabled?: boolean;
      priority?: number;
      weight?: number;
    }>, ownerUid?: string): PublicProviderConfig;
  abstract updateProviderKey(name: string, keyId: string, patch: {
      label?: string;
      key?: string;
      enabled?: boolean;
      exhausted?: boolean;
      priority?: number;
      weight?: number;
      reactivate?: boolean;
    }, ownerUid?: string): PublicProviderConfig;
  abstract deleteProviderKey(name: string, keyId: string, ownerUid?: string): PublicProviderConfig;
  abstract testProviderKey(name: string, keyId: string, ownerUid?: string): Promise<{
    ok: boolean;
    latencyMs: number;
    keyId: string;
    status: KeyStatus;
    message: string;
    resolvedModel?: string;
  }>;
  abstract acquireKeyForProvider(name: string, ownerUid?: string): {
    key: string;
    keyId: string;
    release: (
      ok: boolean,
      latencyMs: number,
      error?: unknown,
      httpStatus?: number,
      headers?: Headers | Record<string, string> | null
    ) => void;
  };
  abstract getResilienceOverview(ownerUid?: string): ResilienceOverviewSnapshot;
  abstract updateResilienceBudget(patch: Partial<ResilienceBudgetConfig>): ResilienceBudgetConfig;
  abstract availableProviders(ownerUid?: string): string[];

  /** Fase 17: ¿este modelo/proveedor está aislado y no debe elegirse? */
  isModelIsolated(providerName: string, modelId?: string, ownerUid?: string) {
    return this.usageTracker?.getIsolation(providerName, modelId, ownerUid) ?? null;
  }

  /** Fase 31: clase manual Gratis/Paga/Inválido sincronizada al servidor. */
  getModelPricingClass(providerName: string, modelId: string, ownerUid?: string) {
    return this.usageTracker?.getModelPricingClass(providerName, modelId, ownerUid) ?? null;
  }
  abstract listAvailableModels(name: string, config: {
      type: ProviderType;
      url: string;
      key?: string;
      useStoredKey?: boolean;
      ownerUid?: string;
      pricingOut?: Map<string, 'gratis' | 'paga'>;
    }): Promise<string[]>;
  abstract testConnection(name: string, config: {
      type: ProviderType;
      url: string;
      model: string;
      key?: string;
      useStoredKey?: boolean;
      ownerUid?: string;
    }): Promise<{ response: string; resolvedModel: string; latencyMs: number; requestedModel?: string; substituteCause?: SubstituteCause }>;
  protected abstract getKeyCandidates(name: string, cfg: ProviderConfig): Array<{ key: string; backupIndex: number }>;
  protected abstract resolveTargetProviders(preferred?: string, allowProviderFallback?: boolean, ownerUid?: string): string[];
  protected abstract pickBestFallbackModel(providerName: string, freeModeOnly: boolean, allowPaid: boolean, ownerUid?: string): string | undefined;
  protected abstract buildExecutionTargets(preferred: string | undefined, modelOverride: string | undefined, allowProviderFallback: boolean, candidateOrder?: Array<{ providerName: string; modelId?: string }>, ownerUid?: string, freeModeOnly?: boolean, allowPaid?: boolean): Array<{ provider: string; modelOverride?: string }>;
  abstract embedTexts(texts: string[], preferredProvider?: string, ownerUid?: string): Promise<number[][] | null>;
  abstract ask(messages: ChatMessageInput[], preferred?: string, signalOrOptions?: | AbortSignal
      | {
          signal?: AbortSignal;
          ownerUid?: string;
          modelOverride?: string;
          freeModeOnly?: boolean;
          allowPaid?: boolean;
          allowProviderFallback?: boolean;
          disableInternalRetry?: boolean;
          candidateOrder?: Array<{ providerName: string; modelId?: string }>;
          geminiOptions?: GeminiInteractionsOptions;
          telemetry?: {
            runId?: string;
            agentId?: string;
            agentName?: string;
            taskType?: string;
            role?: AgentRole;
          };
        }, maybeOptions?: {
      ownerUid?: string;
      modelOverride?: string;
      freeModeOnly?: boolean;
      allowPaid?: boolean;
      allowProviderFallback?: boolean;
      disableInternalRetry?: boolean;
      candidateOrder?: Array<{ providerName: string; modelId?: string }>;
      geminiOptions?: GeminiInteractionsOptions;
      telemetry?: {
        runId?: string;
        agentId?: string;
        agentName?: string;
        taskType?: string;
        role?: AgentRole;
      };
    }): Promise<{
    provider: string;
    model: string;
    response: string;
    usage?: TokenUsageBreakdown;
    recovery?: RecoveryAttemptTrace;
  }>;
  abstract askStream(messages: ChatMessageInput[], preferred?: string, signalOrOptions?: | AbortSignal
      | {
          signal?: AbortSignal;
          ownerUid?: string;
          modelOverride?: string;
          freeModeOnly?: boolean;
          allowPaid?: boolean;
          allowProviderFallback?: boolean;
          disableInternalRetry?: boolean;
          candidateOrder?: Array<{ providerName: string; modelId?: string }>;
          geminiOptions?: GeminiInteractionsOptions;
          telemetry?: {
            runId?: string;
            agentId?: string;
            agentName?: string;
            taskType?: string;
            role?: AgentRole;
          };
        }, maybeOptions?: {
      ownerUid?: string;
      modelOverride?: string;
      freeModeOnly?: boolean;
      allowPaid?: boolean;
      allowProviderFallback?: boolean;
      disableInternalRetry?: boolean;
      candidateOrder?: Array<{ providerName: string; modelId?: string }>;
      geminiOptions?: GeminiInteractionsOptions;
      telemetry?: {
        runId?: string;
        agentId?: string;
        agentName?: string;
        taskType?: string;
        role?: AgentRole;
      };
    }): AsyncGenerator<
    | { event: 'start'; provider: string; model: string }
    | {
        event: 'context_optimized';
        provider: string;
        model: string;
        estimatedTokensBefore: number;
        estimatedTokensAfter: number;
        maxInputTokens: number;
        compactedComponents: string[];
        retryPass?: boolean;
      }
    | {
        event: 'key_rotated';
        provider: string;
        model: string;
        keyId?: string;
        backupIndex: number;
        newKeyPreview: string;
        nonDestructive?: boolean;
      }
    | {
        event: 'provider_fallback';
        fromProvider: string;
        fromModel: string;
        toProvider: string;
        toModel: string;
        errorCategory: AiErrorCategory;
        reason: string;
        attempt: number;
      }
    | { event: 'chunk'; provider: string; model: string; delta: string }
    | {
        event: 'done';
        provider: string;
        model: string;
        response: string;
        usage?: TokenUsageBreakdown;
        recovery?: RecoveryAttemptTrace;
      }
  >;
}
