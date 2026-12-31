import crypto from 'node:crypto';
import type {
  AgentBudgetManager,
  BudgetCallPurpose,
  BudgetIdentity,
  BudgetMode,
} from './autonomous/agentBudgetManager.ts';
import type { IntelligentProviderManager } from './autonomous/intelligentProviderManager.ts';
import type {
  ProviderCandidateSpec,
  ProviderCapability,
  ProviderErrorType,
  ProviderRetryManager,
  RetryAttemptRecord,
} from './autonomous/providerRetryManager.ts';
import { classifyProviderError } from './autonomous/providerRetryManager.ts';
import { redactSecrets } from './cryptoVault.ts';
import {
  selectFreeRetryCandidates,
  type FreeRetryCandidate,
  type FreeRetryPricingClass,
  type FreeRetrySpeedClass,
} from './freeRetryPolicy.ts';
import { classifyModelPricing } from './modelClassification.ts';
import { probeOllamaLocal } from './ollamaLocal.ts';
import { estimateMessagesTokens, compactMessagesForBudget } from './contextBudgetManager.ts';
import type {
  ProviderRegistry,
  RecoveryAttemptTrace,
} from './providers.ts';
import type {
  AgentRole,
  AiErrorCategory,
  ChatMessageInput,
  TokenUsageBreakdown,
} from './types.ts';

export type ManagedStreamEvent =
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
    };

export interface ManagedCallScope {
  ownerUid: string;
  projectId: string;
  sessionId: string;
  runId: string;
  executionId?: string;
  taskId?: string;
  workflowId?: string;
  agentId: string;
  agentName: string;
  taskType: string;
  /** Fase 9: 'closing' (final synthesis/summary) may use the budget closing reserve. */
  budgetPurpose?: BudgetCallPurpose;
  /** Fase 10: explicit budget mode for this run (e.g. UNLIMITED). */
  budgetMode?: BudgetMode;
  role?: AgentRole;
  requestId?: string;
  idempotencyKey?: string;
}

export interface ManagedCallOptions {
  modelOverride?: string;
  /** Fase 32: temperatura por rol del agente. */
  temperature?: number;
  freeModeOnly?: boolean;
  allowPaid?: boolean;
  allowProviderFallback?: boolean;
  candidateOrder?: Array<{
    providerName: string;
    modelId?: string;
    score?: number;
    pricingClass?: FreeRetryPricingClass;
    speedClass?: FreeRetrySpeedClass;
    isLocal?: boolean;
    localVerified?: boolean;
  }>;
  requiredCapabilities?: ProviderCapability[];
  estimatedTokens?: number;
  signal?: AbortSignal;
  scope: ManagedCallScope;
}

export class ManagedProviderExecutionError extends Error {
  readonly haltedByBudget: boolean;
  readonly haltedByCancellation: boolean;
  readonly haltedByIdempotency: boolean;
  readonly nonRecoverable: boolean;
  readonly midStreamInterrupted: boolean;
  readonly providerId?: string;
  readonly modelId?: string;
  readonly errorType?: ProviderErrorType;
  readonly attemptsMade: number;
  readonly retriesMade: number;
  readonly providerSwitched: boolean;

  constructor(
    message: string,
    meta: {
      haltedByBudget?: boolean;
      haltedByCancellation?: boolean;
      haltedByIdempotency?: boolean;
      nonRecoverable?: boolean;
      midStreamInterrupted?: boolean;
      providerId?: string;
      modelId?: string;
      errorType?: ProviderErrorType;
      attemptsMade?: number;
      retriesMade?: number;
      providerSwitched?: boolean;
    } = {}
  ) {
    super(redactSecrets(message));
    this.name = 'ManagedProviderExecutionError';
    this.haltedByBudget = Boolean(meta.haltedByBudget);
    this.haltedByCancellation = Boolean(meta.haltedByCancellation);
    this.haltedByIdempotency = Boolean(meta.haltedByIdempotency);
    this.nonRecoverable = Boolean(meta.nonRecoverable);
    this.midStreamInterrupted = Boolean(meta.midStreamInterrupted);
    this.providerId = meta.providerId;
    this.modelId = meta.modelId;
    this.errorType = meta.errorType;
    this.attemptsMade = meta.attemptsMade ?? 0;
    this.retriesMade = meta.retriesMade ?? 0;
    this.providerSwitched = Boolean(meta.providerSwitched);
  }
}

export function isManagedHaltedError(err: unknown): err is ManagedProviderExecutionError {
  return err instanceof ManagedProviderExecutionError;
}

function mapErrorTypeToCategory(errorType?: ProviderErrorType): AiErrorCategory {
  switch (errorType) {
    case 'HTTP_429':
      return 'rate_limit';
    case 'QUOTA_EXHAUSTED':
      return 'quota_exhausted';
    case 'HTTP_401':
    case 'INVALID_API_KEY':
    case 'HTTP_403':
      return 'invalid_key';
    case 'HTTP_413':
      return 'context_too_large';
    case 'TIMEOUT':
    case 'HTTP_408':
    case 'HTTP_504':
      return 'timeout';
    case 'HTTP_404':
    case 'HTTP_410':
    case 'MODEL_NOT_FOUND':
    case 'MODEL_RETIRED':
      return 'model_unavailable';
    case 'INVALID_RESPONSE':
    case 'MALFORMED_JSON':
      return 'empty_or_malformed';
    default:
      return 'connection_error';
  }
}

class AsyncEventQueue<T> {
  private buffer: Array<
    | { kind: 'value'; value: T }
    | { kind: 'error'; error: unknown }
    | { kind: 'done' }
  > = [];
  private waiters: Array<(item: { kind: 'value'; value: T } | { kind: 'error'; error: unknown } | { kind: 'done' }) => void> = [];
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    const item = { kind: 'value' as const, value };
    const waiter = this.waiters.shift();
    if (waiter) waiter(item);
    else this.buffer.push(item);
  }

  fail(error: unknown): void {
    if (this.closed) return;
    this.closed = true;
    const item = { kind: 'error' as const, error };
    const waiter = this.waiters.shift();
    if (waiter) waiter(item);
    else this.buffer.push(item);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const item = { kind: 'done' as const };
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter(item);
    }
    this.buffer.push(item);
  }

  async next(): Promise<{ kind: 'value'; value: T } | { kind: 'error'; error: unknown } | { kind: 'done' }> {
    const queued = this.buffer.shift();
    if (queued) return queued;
    return new Promise((resolve) => {
      this.waiters.push(resolve);
    });
  }
}

function estimateFallbackTokens(messages: ChatMessageInput[]): number {
  const inEst = estimateMessagesTokens(messages);
  return Math.max(256, Math.round(inEst * 1.4));
}

function toBudgetUsagePayload(usage?: TokenUsageBreakdown) {
  if (!usage) return undefined;
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    source: usage.source,
  };
}

/**
 * Thin orchestration adapter connecting GlobalOrchestrator LLM calls to the
 * existing M-004 AgentBudgetManager and M-005 ProviderRetryManager instances.
 *
 * Design guarantees:
 * - Zero duplicate manager instances (reuses autonomousHub.budgets / providerRetry).
 * - Zero double retry loops (passes disableInternalRetry + allowProviderFallback: false to providers.ts).
 * - Zero double budget counting (M-005 executeWithRetry owns reserve/settle when attached).
 * - Strict streaming safety: retries/fallbacks only occur BEFORE the first content chunk is emitted;
 *   mid-stream failures never replay duplicate text onto an already-started response.
 */
export class ProviderExecutionBridge {
  private readonly providers: ProviderRegistry;
  private budgetManager?: AgentBudgetManager;
  private retryManager?: ProviderRetryManager;
  private providerManager?: IntelligentProviderManager;

  constructor(
    providers: ProviderRegistry,
    controls?: {
      budgetManager?: AgentBudgetManager;
      retryManager?: ProviderRetryManager;
      providerManager?: IntelligentProviderManager;
    }
  ) {
    this.providers = providers;
    this.budgetManager = controls?.budgetManager;
    this.retryManager = controls?.retryManager;
    this.providerManager = controls?.providerManager;
  }

  setControls(controls: {
    budgetManager?: AgentBudgetManager;
    retryManager?: ProviderRetryManager;
    providerManager?: IntelligentProviderManager;
  }): void {
    this.budgetManager = controls.budgetManager;
    this.retryManager = controls.retryManager;
    if (controls.providerManager !== undefined) {
      this.providerManager = controls.providerManager;
    }
  }

  getControls(): {
    budgetManager?: AgentBudgetManager;
    retryManager?: ProviderRetryManager;
    providerManager?: IntelligentProviderManager;
  } {
    return {
      budgetManager: this.budgetManager,
      retryManager: this.retryManager,
      providerManager: this.providerManager,
    };
  }

  private budgetPurposeFor(scope: ManagedCallScope): BudgetCallPurpose {
    if (scope.budgetPurpose) return scope.budgetPurpose;
    return /synthesis|final_summary|closing|delivery/i.test(scope.taskType)
      ? 'closing'
      : 'normal';
  }

  private buildBudgetIdentity(scope: ManagedCallScope, providerId?: string, modelId?: string): BudgetIdentity {
    return {
      ownerUid: scope.ownerUid || 'local',
      projectId: scope.projectId || 'global-chat',
      sessionId: scope.sessionId,
      runId: scope.runId,
      executionId: scope.executionId || scope.runId,
      taskId: scope.taskId,
      workflowId: scope.workflowId,
      agentId: scope.agentId,
      agentName: scope.agentName,
      providerId,
      modelId,
    };
  }

  private isFreeCandidate(
    providerId: string,
    modelId: string,
    ownerUid: string
  ): boolean {
    try {
      this.providers.checkFreeModeCompliance(providerId, modelId, true, false, ownerUid);
      return true;
    } catch {
      return false;
    }
  }

  private hasAlternativeBackupKey(providerId: string, ownerUid: string): boolean {
    const cfg = this.providers.get?.(providerId, ownerUid) as
      | { key?: string; backupKeys?: Array<{ key?: string; enabled?: boolean; exhausted?: boolean }> }
      | undefined;
    if (cfg && ('backupKeys' in cfg || 'key' in cfg)) {
      return Boolean(
        cfg.backupKeys?.some((b) => b.enabled !== false && !b.exhausted && Boolean(b.key?.trim()))
      );
    }
    return Boolean(this.providers.hasHealthyKey?.(providerId, ownerUid));
  }

  private async buildCandidateSpecs(params: {
    primaryProvider: string;
    primaryModel?: string;
    ownerUid: string;
    freeModeOnly: boolean;
    allowPaid: boolean;
    allowProviderFallback: boolean;
    candidateOrder?: Array<{
      providerName: string;
      modelId?: string;
      score?: number;
      pricingClass?: FreeRetryPricingClass;
      speedClass?: FreeRetrySpeedClass;
      isLocal?: boolean;
      localVerified?: boolean;
    }>;
    requiredCapabilities: ProviderCapability[];
  }): Promise<{ initial: ProviderCandidateSpec; fallbacks: ProviderCandidateSpec[] }> {
    const primaryCfg = this.providers.get(params.primaryProvider, params.ownerUid);
    const resolvedPrimaryModel =
      params.primaryModel?.trim() || primaryCfg?.model || 'default';
    const initial: ProviderCandidateSpec = {
      providerId: params.primaryProvider,
      modelId: resolvedPrimaryModel,
      capabilities: [...params.requiredCapabilities],
      isFree: this.isFreeCandidate(params.primaryProvider, resolvedPrimaryModel, params.ownerUid),
      priority: 0,
    };

    if (!params.allowProviderFallback) {
      return { initial, fallbacks: [] };
    }

    // Fase 31: reservas de reintento con política única — máx. 3, de otro
    // proveedor, solo Gratis confirmado o Local verificado, rápidos
    // primero. Antes entraba cualquier proveedor disponible (también de
    // paga/desconocido/local sin verificar si el modo gratis estaba
    // apagado) y sin tope declarado.
    const available = this.providers.availableProviders(params.ownerUid);
    const catalog =
      typeof this.providers.listModelCatalog === 'function'
        ? this.providers.listModelCatalog(false, params.ownerUid)
        : null;
    const raw: FreeRetryCandidate[] = [];
    const seen = new Set<string>();

    const consider = (
      providerId: string,
      modelOverride?: string,
      hint?: {
        score?: number;
        pricingClass?: FreeRetryPricingClass;
        speedClass?: FreeRetrySpeedClass;
        isLocal?: boolean;
        localVerified?: boolean;
      }
    ) => {
      if (!available.includes(providerId)) return;
      const entry = this.providerManager?.getProviderEntry(providerId, params.ownerUid);
      if (entry) {
        const pState = entry.state;
        if (
          pState === 'DISABLED' ||
          pState === 'AUTH_REQUIRED' ||
          pState === 'QUOTA_EXHAUSTED' ||
          pState === 'CIRCUIT_OPEN' ||
          pState === 'RATE_LIMITED' ||
          pState === 'UNAVAILABLE'
        ) {
          return;
        }
      }
      const cfg = this.providers.get(providerId, params.ownerUid);
      if (!cfg) return;
      const modelId = modelOverride?.trim() || cfg.model;
      if (!modelId) return;
      const key = `${providerId}::${modelId}`;
      if (seen.has(key)) return;
      seen.add(key);
      // Fase 17: aislados (410 permanente / sin respuesta) jamás como fallback.
      const isolated = Boolean(
        this.providers.isModelIsolated?.(providerId, modelId, params.ownerUid)
      );
      const isLocal =
        Boolean(hint?.isLocal) ||
        Boolean(entry?.isLocal) ||
        cfg.type === 'ollama' ||
        cfg.type === 'lm_studio' ||
        /(ollama|lm[\s_-]?studio)/i.test(providerId);
      const localVerified =
        Boolean(hint?.localVerified) ||
        Boolean(
          entry?.verification?.verified &&
            (entry.state === 'AVAILABLE' || entry.state === 'RECOVERING')
        );
      const manualClass =
        typeof this.providers.getModelPricingClass === 'function'
          ? this.providers.getModelPricingClass(providerId, modelId, params.ownerUid)
          : null;
      let pricingClass: FreeRetryPricingClass;
      if (manualClass) {
        pricingClass = manualClass;
      } else if (hint?.pricingClass) {
        pricingClass = hint.pricingClass;
      } else if (isLocal) {
        pricingClass = 'local';
      } else if (catalog) {
        const cat = catalog.find(
          (m) => m.providerName === providerId && m.id === modelId
        );
        pricingClass = cat
          ? classifyModelPricing({
              modelId,
              tier: cat.tier,
              freeModeAllowed: cat.freeModeAllowed,
            })
          : classifyModelPricing({ modelId });
      } else {
        // Sin catálogo (dobles de prueba): manda la guarda de modo gratis.
        pricingClass = this.isFreeCandidate(providerId, modelId, params.ownerUid)
          ? 'gratis'
          : 'desconocido';
      }
      raw.push({
        providerName: providerId,
        modelId,
        score: hint?.score,
        pricingClass,
        speedClass: hint?.speedClass ?? 'probation',
        isLocal,
        localVerified,
        isolated,
      });
    };

    if (Array.isArray(params.candidateOrder)) {
      for (const c of params.candidateOrder) {
        consider(c.providerName, c.modelId, c);
      }
    }
    for (const p of available) {
      consider(p);
    }

    // Fase 50: un Ollama recién encendido se verifica de verdad
    // (GET /api/tags, sin claves ni cuota) antes de elegir respaldos;
    // si responde con modelo instalado entra verificado con ese modelo,
    // si no responde queda fuera y se declara en el reporte Fase 31.
    // Fase 53: la sonda manda SIEMPRE, también si un hint/registro viejo
    // decía «verificado»: un Ollama apagado después, sin modelos o con
    // el modelo configurado ya no instalado no rescata ni se inventa.
    // La clase manual paga/inválido no se pisa: ese local nunca entra.
    for (const c of raw) {
      if (!c.isLocal || c.isolated) continue;
      const cfg = this.providers.get(c.providerName, params.ownerUid);
      if (!cfg || cfg.type !== 'ollama') continue;
      const probe = await probeOllamaLocal(cfg.url, { configuredModel: c.modelId });
      if (probe.state === 'listo' && probe.fallbackModel) {
        c.modelId = probe.fallbackModel;
        if (c.pricingClass !== 'paga' && c.pricingClass !== 'invalido') {
          c.localVerified = true;
          c.pricingClass = 'local';
        } else {
          c.localVerified = false;
        }
      } else {
        c.localVerified = false;
      }
    }

    const fallbacks: ProviderCandidateSpec[] = selectFreeRetryCandidates(raw, {
      failedProvider: initial.providerId,
      failedModel: initial.modelId,
    }).map((c, i) => ({
      providerId: c.providerName,
      modelId: c.modelId,
      capabilities: [...params.requiredCapabilities],
      isFree: true,
      priority: 10 + i * 10,
    }));

    // Fase 17: si el inicial está aislado, ni un intento se gasta en él:
    // arranca directamente el primer fallback sano.
    if (
      fallbacks.length > 0 &&
      this.providers.isModelIsolated?.(initial.providerId, initial.modelId, params.ownerUid)
    ) {
      const [first, ...rest] = fallbacks;
      return { initial: { ...first, priority: 0 }, fallbacks: rest };
    }
    return { initial, fallbacks };
  }

  /**
   * Checks M-004 budget before allowing another autonomous repair iteration.
   */
  checkRepairBudget(params: {
    scope: ManagedCallScope;
    estimatedTokens?: number;
    attemptNumber: number;
  }): { allowed: boolean; reason?: string } {
    if (!this.budgetManager) return { allowed: true };
    const identity = this.buildBudgetIdentity(params.scope);
    const guard = this.budgetManager.checkExecutionGuard({
      identity,
      callSignature: `repair:${params.scope.runId}:${params.attemptNumber}`,
      isRepairCycle: true,
      modeOverride: params.scope.budgetMode,
    });
    if (!guard.allowed) {
      return { allowed: false, reason: redactSecrets(guard.reason || 'Presupuesto de reparación agotado.') };
    }
    const probe = this.budgetManager.reserveBudget({
      identity,
      estimatedTokens: Math.max(128, Math.round(params.estimatedTokens ?? 512)),
      estimatedCalls: 1,
      modeOverride: params.scope.budgetMode,
    });
    if (!probe.allowed) {
      return { allowed: false, reason: redactSecrets(probe.reason || 'Presupuesto insuficiente para reparar.') };
    }
    // Release dry-run probe immediately so the actual managed call reserves & settles ONCE.
    if (probe.reservation?.reservationId) {
      this.budgetManager.releaseReservation(probe.reservation.reservationId, 'repair_preflight_probe');
    }
    return { allowed: true };
  }

  private buildRequestId(scope: ManagedCallScope): string {
    return scope.requestId?.trim() || `${scope.runId}:${scope.agentId}:${scope.taskType}:${crypto.randomUUID().slice(0, 6)}`;
  }

  async askManaged(
    messages: ChatMessageInput[],
    preferred: string,
    options: ManagedCallOptions
  ): Promise<{
    provider: string;
    model: string;
    response: string;
    usage?: TokenUsageBreakdown;
    recovery?: RecoveryAttemptTrace;
    managedMeta?: {
      attemptsMade: number;
      retriesMade: number;
      providerSwitched: boolean;
      switchedFrom?: { providerId: string; modelId: string };
      idempotencyKey?: string;
    };
  }> {
    const ownerUid = options.scope.ownerUid || 'local';
    const freeModeOnly = Boolean(options.freeModeOnly);
    const allowPaid = Boolean(options.allowPaid);
    const allowProviderFallback = Boolean(options.allowProviderFallback);
    const requiredCapabilities = options.requiredCapabilities ?? ['chat'];
    const estimatedTokens = options.estimatedTokens ?? estimateFallbackTokens(messages);
    const requestId = this.buildRequestId(options.scope);

    // If neither retry manager nor budget manager is attached, keep standalone compatibility.
    if (!this.retryManager && !this.budgetManager) {
      return this.providers.ask(messages, preferred, options.signal, {
        ownerUid,
        modelOverride: options.modelOverride,
        freeModeOnly,
        allowPaid,
        allowProviderFallback,
        candidateOrder: options.candidateOrder,
        temperature: options.temperature,
        telemetry: {
          runId: options.scope.runId,
          agentId: options.scope.agentId,
          agentName: options.scope.agentName,
          taskType: options.scope.taskType,
          role: options.scope.role,
        },
      });
    }

    // Budget-only safety net (rare standalone test without retryManager)
    if (!this.retryManager && this.budgetManager) {
      const identity = this.buildBudgetIdentity(options.scope, preferred, options.modelOverride);
      const res = this.budgetManager.reserveBudget({
        identity,
        estimatedTokens,
        estimatedCalls: 1,
        purpose: this.budgetPurposeFor(options.scope),
        modeOverride: options.scope.budgetMode,
      });
      if (!res.allowed) {
        throw new ManagedProviderExecutionError(
          res.reason || 'Presupuesto M-004 agotado.',
          { haltedByBudget: true, providerId: preferred, modelId: options.modelOverride }
        );
      }
      const reservationId = res.reservation?.reservationId;
      const startedAt = Date.now();
      try {
        const result = await this.providers.ask(messages, preferred, options.signal, {
          ownerUid,
          modelOverride: options.modelOverride,
          freeModeOnly,
          allowPaid,
          allowProviderFallback,
          candidateOrder: options.candidateOrder,
        temperature: options.temperature,
          telemetry: {
            runId: options.scope.runId,
            agentId: options.scope.agentId,
            agentName: options.scope.agentName,
            taskType: options.scope.taskType,
            role: options.scope.role,
          },
        });
        this.budgetManager.settleUsage({
          reservationId,
          idempotencyKey: `bridge-ask:${requestId}`,
          identity: { ...identity, providerId: result.provider, modelId: result.model },
          reportedUsage:
            result.usage && result.usage.source === 'provider_reported'
              ? {
                  inputTokens: result.usage.inputTokens,
                  outputTokens: result.usage.outputTokens,
                  totalTokens: result.usage.totalTokens,
                }
              : undefined,
          estimatedInputTokens:
            result.usage && result.usage.source !== 'provider_reported'
              ? result.usage.inputTokens
              : undefined,
          estimatedOutputTokens:
            result.usage && result.usage.source !== 'provider_reported'
              ? result.usage.outputTokens
              : undefined,
          callStatus: 'completed',
          durationMs: Date.now() - startedAt,
          progressProduced: true,
          operation: options.scope.taskType,
          modeOverride: options.scope.budgetMode,
        });
        return result;
      } catch (err) {
        if (reservationId) {
          this.budgetManager.releaseReservation(reservationId, 'ask_failed');
        }
        this.budgetManager.settleUsage({
          idempotencyKey: `bridge-ask-fail:${requestId}`,
          identity,
          callStatus: options.signal?.aborted ? 'cancelled' : 'failed',
          durationMs: Date.now() - startedAt,
          progressProduced: false,
          operation: options.scope.taskType,
          modeOverride: options.scope.budgetMode,
        });
        throw err;
      }
    }

    const { initial, fallbacks } = await this.buildCandidateSpecs({
      primaryProvider: preferred,
      primaryModel: options.modelOverride,
      ownerUid,
      freeModeOnly,
      allowPaid,
      allowProviderFallback,
      candidateOrder: options.candidateOrder,
      requiredCapabilities,
    });

    type AskInvokeResult = {
      provider: string;
      model: string;
      response: string;
      usage?: TokenUsageBreakdown;
      recovery?: RecoveryAttemptTrace;
    };
    let activeMessages = messages;
    const askStartMs = Date.now();
    const outcome = await this.retryManager!.executeWithRetry<AskInvokeResult>({
      ownerUid,
      projectId: options.scope.projectId || 'global-chat',
      sessionId: options.scope.sessionId,
      executionId: options.scope.executionId || options.scope.runId,
      taskId: options.scope.taskId,
      workflowId: options.scope.workflowId,
      runId: options.scope.runId,
      agentId: options.scope.agentId,
      agentName: options.scope.agentName,
      requestId,
      idempotencyKey: options.scope.idempotencyKey,
      initialProvider: initial,
      fallbackCandidates: fallbacks,
      fallbackOnAuthFailure: allowProviderFallback && fallbacks.length > 0,
      requiredCapabilities,
      estimatedTokens,
      budgetPurpose: this.budgetPurposeFor(options.scope),
      budgetMode: options.scope.budgetMode,
      freeModeOnly,
      signal: options.signal,
      hasBackupKey: (providerId) => this.hasAlternativeBackupKey(providerId, ownerUid),
      canCompactSafely: true,
      onEvent: (rec: RetryAttemptRecord) => {
        if (rec.retryDecision === 'FALLBACK_PROVIDER' && rec.switchedFromProviderId) {
          this.providerManager?.syncFromRegistry(this.providers, ownerUid);
          this.providerManager?.recordExecutionFailure({
            ownerUid,
            providerId: rec.switchedFromProviderId,
            modelId: rec.switchedFromModelId || initial.modelId,
            error: new Error(rec.detail || 'Fallo previo al cambio de proveedor'),
            httpStatus: rec.httpStatus,
          });
          this.providerManager?.recordProviderSwitch({
            ownerUid,
            projectId: options.scope.projectId || 'global-chat',
            runId: options.scope.runId,
            executionId: options.scope.executionId || options.scope.runId,
            fromProvider: rec.switchedFromProviderId,
            fromModel: rec.switchedFromModelId || initial.modelId,
            toProvider: rec.providerId,
            toModel: rec.modelId,
            errorType: rec.errorType,
            reason: rec.detail || 'Cambio automático de proveedor',
          });
        }
      },
      onCompactContext: () => {
        const compacted = compactMessagesForBudget(
          activeMessages,
          { providerName: initial.providerId, modelId: initial.modelId },
          { level: 'minimal', hardMaxInputTokens: Math.max(800, Math.floor(estimateMessagesTokens(activeMessages) * 0.5)) }
        );
        if (compacted.estimatedInputTokensAfter < compacted.estimatedInputTokensBefore) {
          activeMessages = compacted.messages;
          return true;
        }
        return false;
      },
      validateResponse: (res) => {
        if (!res.response || !res.response.trim()) {
          return { valid: false, errorType: 'INVALID_RESPONSE', reason: 'El proveedor devolvió una respuesta vacía.' };
        }
        return { valid: true };
      },
      extractUsage: (res) => toBudgetUsagePayload(res.usage),
      invoke: async (ctx) => {
        return this.providers.ask(activeMessages, ctx.provider.providerId, ctx.signal, {
          ownerUid,
          modelOverride: ctx.provider.modelId,
          freeModeOnly,
          allowPaid,
          allowProviderFallback: false,
          temperature: options.temperature,
          disableInternalRetry: true,
          telemetry: {
            runId: options.scope.runId,
            agentId: options.scope.agentId,
            agentName: options.scope.agentName,
            taskType: options.scope.taskType,
            role: options.scope.role,
          },
        });
      },
    });

    if (!outcome.ok || !outcome.value) {
      this.providerManager?.recordExecutionFailure({
        ownerUid,
        providerId: outcome.providerId || initial.providerId,
        modelId: outcome.modelId || initial.modelId,
        error: new Error(outcome.userMessage),
        latencyMs: Date.now() - askStartMs,
        hasBackupKey: this.hasAlternativeBackupKey(outcome.providerId || initial.providerId, ownerUid),
      });
      throw new ManagedProviderExecutionError(outcome.userMessage, {
        haltedByBudget: outcome.haltedByBudget,
        haltedByCancellation: outcome.haltedByCancellation,
        haltedByIdempotency: outcome.haltedByIdempotency,
        nonRecoverable: outcome.nonRecoverable,
        providerId: outcome.providerId,
        modelId: outcome.modelId,
        errorType: outcome.lastErrorType,
        attemptsMade: outcome.attemptsMade,
        retriesMade: outcome.retriesMade,
        providerSwitched: outcome.providerSwitched,
      });
    }

    this.providerManager?.recordExecutionSuccess({
      ownerUid,
      providerId: outcome.value.provider,
      modelId: outcome.value.model,
      latencyMs: Date.now() - askStartMs,
      evidenceKind: 'live_execution',
      detail: `Ejecución completada (${outcome.value.model})`,
    });

    return {
      ...outcome.value,
      managedMeta: {
        attemptsMade: outcome.attemptsMade,
        retriesMade: outcome.retriesMade,
        providerSwitched: outcome.providerSwitched,
        switchedFrom: outcome.switchedFrom,
        idempotencyKey: outcome.idempotencyKey,
      },
    };
  }

  async *askStreamManaged(
    messages: ChatMessageInput[],
    preferred: string,
    options: ManagedCallOptions
  ): AsyncGenerator<ManagedStreamEvent> {
    const ownerUid = options.scope.ownerUid || 'local';
    const freeModeOnly = Boolean(options.freeModeOnly);
    const allowPaid = Boolean(options.allowPaid);
    const allowProviderFallback = Boolean(options.allowProviderFallback);
    const requiredCapabilities = options.requiredCapabilities ?? ['chat', 'streaming'];
    const estimatedTokens = options.estimatedTokens ?? estimateFallbackTokens(messages);
    const requestId = this.buildRequestId(options.scope);

    // Standalone compatibility when managers are not attached
    if (!this.retryManager && !this.budgetManager) {
      for await (const ev of this.providers.askStream(messages, preferred, options.signal, {
        ownerUid,
        modelOverride: options.modelOverride,
        freeModeOnly,
        allowPaid,
        allowProviderFallback,
        candidateOrder: options.candidateOrder,
        temperature: options.temperature,
        telemetry: {
          runId: options.scope.runId,
          agentId: options.scope.agentId,
          agentName: options.scope.agentName,
          taskType: options.scope.taskType,
          role: options.scope.role,
        },
      })) {
        yield ev;
      }
      return;
    }

    // Budget-only safety net
    if (!this.retryManager && this.budgetManager) {
      const identity = this.buildBudgetIdentity(options.scope, preferred, options.modelOverride);
      const res = this.budgetManager.reserveBudget({
        identity,
        estimatedTokens,
        estimatedCalls: 1,
        purpose: this.budgetPurposeFor(options.scope),
        modeOverride: options.scope.budgetMode,
      });
      if (!res.allowed) {
        throw new ManagedProviderExecutionError(
          res.reason || 'Presupuesto M-004 agotado.',
          { haltedByBudget: true, providerId: preferred, modelId: options.modelOverride }
        );
      }
      const reservationId = res.reservation?.reservationId;
      const startedAt = Date.now();
      let doneUsage: TokenUsageBreakdown | undefined;
      let doneProvider = preferred;
      let doneModel = options.modelOverride || '';
      let emittedChunks = 0;
      try {
        for await (const ev of this.providers.askStream(messages, preferred, options.signal, {
          ownerUid,
          modelOverride: options.modelOverride,
          freeModeOnly,
          allowPaid,
          allowProviderFallback,
          candidateOrder: options.candidateOrder,
        temperature: options.temperature,
          telemetry: {
            runId: options.scope.runId,
            agentId: options.scope.agentId,
            agentName: options.scope.agentName,
            taskType: options.scope.taskType,
            role: options.scope.role,
          },
        })) {
          if (ev.event === 'chunk' && ev.delta) emittedChunks += 1;
          if (ev.event === 'done') {
            doneUsage = ev.usage;
            doneProvider = ev.provider;
            doneModel = ev.model;
          }
          yield ev;
        }
        this.budgetManager.settleUsage({
          reservationId,
          idempotencyKey: `bridge-stream:${requestId}`,
          identity: { ...identity, providerId: doneProvider, modelId: doneModel },
          reportedUsage:
            doneUsage && doneUsage.source === 'provider_reported'
              ? {
                  inputTokens: doneUsage.inputTokens,
                  outputTokens: doneUsage.outputTokens,
                  totalTokens: doneUsage.totalTokens,
                }
              : undefined,
          estimatedInputTokens:
            doneUsage && doneUsage.source !== 'provider_reported'
              ? doneUsage.inputTokens
              : undefined,
          estimatedOutputTokens:
            doneUsage && doneUsage.source !== 'provider_reported'
              ? doneUsage.outputTokens
              : undefined,
          callStatus: 'completed',
          durationMs: Date.now() - startedAt,
          progressProduced: emittedChunks > 0,
          operation: options.scope.taskType,
          modeOverride: options.scope.budgetMode,
        });
      } catch (err) {
        if (reservationId) {
          this.budgetManager.releaseReservation(reservationId, 'stream_failed');
        }
        this.budgetManager.settleUsage({
          idempotencyKey: `bridge-stream-fail:${requestId}`,
          identity,
          callStatus: options.signal?.aborted ? 'cancelled' : 'failed',
          durationMs: Date.now() - startedAt,
          progressProduced: emittedChunks > 0,
          operation: options.scope.taskType,
          modeOverride: options.scope.budgetMode,
        });
        throw err;
      }
      return;
    }

    const { initial, fallbacks } = await this.buildCandidateSpecs({
      primaryProvider: preferred,
      primaryModel: options.modelOverride,
      ownerUid,
      freeModeOnly,
      allowPaid,
      allowProviderFallback,
      candidateOrder: options.candidateOrder,
      requiredCapabilities,
    });

    type StreamInvokeResult =
      | {
          midStreamInterrupted: false;
          provider: string;
          model: string;
          response: string;
          usage?: TokenUsageBreakdown;
          recovery?: RecoveryAttemptTrace;
        }
      | {
          midStreamInterrupted: true;
          provider: string;
          model: string;
          response: string;
          error: unknown;
          usage?: TokenUsageBreakdown;
        };

    const queue = new AsyncEventQueue<ManagedStreamEvent>();
    let activeMessages = messages;
    let lastAttemptErrorType: ProviderErrorType | undefined;
    let lastAttemptProvider = initial.providerId;
    let lastAttemptModel = initial.modelId;

    const streamStartMs = Date.now();
    const taskPromise = this.retryManager!
      .executeWithRetry<StreamInvokeResult>({
        ownerUid,
        projectId: options.scope.projectId || 'global-chat',
        sessionId: options.scope.sessionId,
        executionId: options.scope.executionId || options.scope.runId,
        taskId: options.scope.taskId,
        workflowId: options.scope.workflowId,
        runId: options.scope.runId,
        agentId: options.scope.agentId,
        agentName: options.scope.agentName,
        requestId,
        idempotencyKey: options.scope.idempotencyKey,
        initialProvider: initial,
        fallbackCandidates: fallbacks,
        fallbackOnAuthFailure: allowProviderFallback && fallbacks.length > 0,
        requiredCapabilities,
        estimatedTokens,
        budgetPurpose: this.budgetPurposeFor(options.scope),
        budgetMode: options.scope.budgetMode,
        freeModeOnly,
        signal: options.signal,
        hasBackupKey: (providerId) => this.hasAlternativeBackupKey(providerId, ownerUid),
        canCompactSafely: true,
        onCompactContext: () => {
          const compacted = compactMessagesForBudget(
            activeMessages,
            { providerName: initial.providerId, modelId: initial.modelId },
            { level: 'minimal', hardMaxInputTokens: Math.max(800, Math.floor(estimateMessagesTokens(activeMessages) * 0.5)) }
          );
          if (compacted.estimatedInputTokensAfter < compacted.estimatedInputTokensBefore) {
            activeMessages = compacted.messages;
            return true;
          }
          return false;
        },
        onEvent: (rec: RetryAttemptRecord) => {
          if (rec.errorType) lastAttemptErrorType = rec.errorType;
          if (rec.retryDecision === 'ROTATE_KEY') {
            queue.push({
              event: 'key_rotated',
              provider: rec.providerId,
              model: rec.modelId,
              backupIndex: rec.attemptNumber,
              newKeyPreview: 'respaldo',
              nonDestructive: true,
            });
          } else if (rec.retryDecision === 'FALLBACK_PROVIDER' && rec.switchedFromProviderId) {
            this.providerManager?.syncFromRegistry(this.providers, ownerUid);
            this.providerManager?.recordExecutionFailure({
              ownerUid,
              providerId: rec.switchedFromProviderId,
              modelId: rec.switchedFromModelId || lastAttemptModel,
              error: new Error(rec.detail || 'Fallo previo al cambio de proveedor'),
              httpStatus: rec.httpStatus,
            });
            this.providerManager?.recordProviderSwitch({
              ownerUid,
              projectId: options.scope.projectId || 'global-chat',
              runId: options.scope.runId,
              executionId: options.scope.executionId || options.scope.runId,
              fromProvider: rec.switchedFromProviderId,
              fromModel: rec.switchedFromModelId || lastAttemptModel,
              toProvider: rec.providerId,
              toModel: rec.modelId,
              errorType: rec.errorType,
              reason: redactSecrets(rec.detail || 'Cambio automático de proveedor'),
            });
            queue.push({
              event: 'provider_fallback',
              fromProvider: rec.switchedFromProviderId,
              fromModel: rec.switchedFromModelId || lastAttemptModel,
              toProvider: rec.providerId,
              toModel: rec.modelId,
              errorCategory: mapErrorTypeToCategory(rec.errorType),
              reason: redactSecrets(rec.detail || 'Cambio automático de proveedor'),
              attempt: rec.attemptNumber,
            });
          }
        },
        validateResponse: (res) => {
          if (res.midStreamInterrupted) {
            // Do not blindly retry/replay after chunks have already been emitted.
            return { valid: true };
          }
          if (!res.response || !res.response.trim()) {
            return { valid: false, errorType: 'INVALID_RESPONSE', reason: 'El proveedor devolvió una respuesta vacía.' };
          }
          return { valid: true };
        },
        extractUsage: (res) => toBudgetUsagePayload(res.usage),
        invoke: async (ctx) => {
          lastAttemptProvider = ctx.provider.providerId;
          lastAttemptModel = ctx.provider.modelId;
          let emittedChunks = 0;
          let accumulated = '';
          let doneEvent: {
            provider: string;
            model: string;
            response: string;
            usage?: TokenUsageBreakdown;
            recovery?: RecoveryAttemptTrace;
          } | null = null;
          try {
            for await (const ev of this.providers.askStream(
              activeMessages,
              ctx.provider.providerId,
              ctx.signal,
              {
                ownerUid,
                modelOverride: ctx.provider.modelId,
                freeModeOnly,
                allowPaid,
                allowProviderFallback: false,
          temperature: options.temperature,
                disableInternalRetry: true,
                telemetry: {
                  runId: options.scope.runId,
                  agentId: options.scope.agentId,
                  agentName: options.scope.agentName,
                  taskType: options.scope.taskType,
                  role: options.scope.role,
                },
              }
            )) {
              if (ev.event === 'chunk' && ev.delta) {
                emittedChunks += 1;
                accumulated += ev.delta;
                queue.push(ev);
              } else if (ev.event === 'done') {
                doneEvent = {
                  provider: ev.provider,
                  model: ev.model,
                  response: ev.response || accumulated,
                  usage: ev.usage,
                  recovery: ev.recovery,
                };
              } else if (
                ev.event === 'start' ||
                ev.event === 'context_optimized' ||
                ev.event === 'key_rotated' ||
                ev.event === 'provider_fallback'
              ) {
                queue.push(ev);
              }
            }
            if (!doneEvent && !accumulated.trim()) {
              throw new Error('El proveedor devolvió una respuesta vacía.');
            }
            return {
              midStreamInterrupted: false,
              provider: doneEvent?.provider || ctx.provider.providerId,
              model: doneEvent?.model || ctx.provider.modelId,
              response: doneEvent?.response || accumulated,
              usage: doneEvent?.usage,
              recovery: doneEvent?.recovery,
            };
          } catch (err) {
            if (emittedChunks > 0) {
              const estIn = estimateMessagesTokens(activeMessages);
              const estOut = Math.max(1, Math.round(accumulated.length / 4));
              return {
                midStreamInterrupted: true,
                provider: ctx.provider.providerId,
                model: ctx.provider.modelId,
                response: accumulated,
                error: err,
                usage: {
                  inputTokens: estIn,
                  outputTokens: estOut,
                  totalTokens: estIn + estOut,
                  source: 'minato_estimated',
                },
              };
            }
            throw err;
          }
        },
      })
      .then((outcome) => {
        if (!outcome.ok || !outcome.value) {
          queue.fail(
            new ManagedProviderExecutionError(outcome.userMessage, {
              haltedByBudget: outcome.haltedByBudget,
              haltedByCancellation: outcome.haltedByCancellation,
              haltedByIdempotency: outcome.haltedByIdempotency,
              nonRecoverable: outcome.nonRecoverable,
              providerId: outcome.providerId,
              modelId: outcome.modelId,
              errorType: outcome.lastErrorType ?? lastAttemptErrorType,
              attemptsMade: outcome.attemptsMade,
              retriesMade: outcome.retriesMade,
              providerSwitched: outcome.providerSwitched,
            })
          );
          return;
        }
        if (outcome.value.midStreamInterrupted) {
          const origMsg =
            outcome.value.error instanceof Error
              ? outcome.value.error.message
              : String(outcome.value.error);
          const cls = classifyProviderError(outcome.value.error, {
            aborted: options.signal?.aborted,
          });
          this.retryManager!.recordFailure({
            providerId: outcome.value.provider || lastAttemptProvider,
            modelId: outcome.value.model || lastAttemptModel,
            classification: cls,
            latencyMs: 0,
          });
          queue.fail(
            new ManagedProviderExecutionError(
              `Stream interrumpido tras emitir salida parcial (${redactSecrets(origMsg)}).`,
              {
                haltedByCancellation: cls.errorType === 'CANCELLED',
                midStreamInterrupted: true,
                providerId: outcome.value.provider || lastAttemptProvider,
                modelId: outcome.value.model || lastAttemptModel,
                errorType: cls.errorType,
                attemptsMade: outcome.attemptsMade,
                retriesMade: outcome.retriesMade,
                providerSwitched: outcome.providerSwitched,
              }
            )
          );
          return;
        }
        this.providerManager?.recordExecutionSuccess({
          ownerUid,
          providerId: outcome.value.provider,
          modelId: outcome.value.model,
          latencyMs: Date.now() - streamStartMs,
          evidenceKind: 'live_execution',
          detail: `Stream completado (${outcome.value.model})`,
        });
        queue.push({
          event: 'done',
          provider: outcome.value.provider,
          model: outcome.value.model,
          response: outcome.value.response,
          usage: outcome.value.usage,
          recovery: outcome.value.recovery,
        });
        queue.close();
      })
      .catch((err) => {
        queue.fail(err);
      });

    try {
      while (true) {
        const item = await queue.next();
        if (item.kind === 'done') break;
        if (item.kind === 'error') throw item.error;
        yield item.value;
      }
    } finally {
      await taskPromise.catch(() => undefined);
    }
  }
}
