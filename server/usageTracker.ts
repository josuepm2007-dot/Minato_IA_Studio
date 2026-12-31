import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classifyDetailedAiError } from './resilience/keyEngine.ts';
import { resolveStudioDataRoot } from './studioStore.ts';
import type {
  AgentRole,
  AiErrorCategory,
  ChatMessageInput,
  OperationalStatEntry,
  ProviderQuotaInfo,
  PublicProviderConfig,
  TokenUsageBreakdown,
  UsageMetricRecord,
  UsageSummarySnapshot,
} from './types.ts';

function atomicWriteJson(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, targetPath);
}

function readJsonFile<T>(targetPath: string, fallback: T): T {
  try {
    if (!fs.existsSync(targetPath)) return fallback;
    return JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export function estimateTokensFromText(text: string): number {
  const clean = String(text || '');
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export function estimateInputTokens(messages: ChatMessageInput[]): number {
  let chars = 0;
  let imageCount = 0;
  for (const m of messages) {
    chars += (m.content || '').length + 16;
    if (Array.isArray(m.images)) {
      imageCount += m.images.length;
    }
  }
  return Math.max(1, Math.ceil(chars / 4)) + imageCount * 258;
}

export function estimateModelCostUsd(
  providerName: string,
  modelId: string,
  inputTokens: number,
  outputTokens: number
): { usd: number; costBasis: 'free_tier' | 'estimated_usd' } {
  const provLower = String(providerName || '').toLowerCase();
  const modLower = String(modelId || '').toLowerCase();
  if (
    provLower === 'pollinations' ||
    provLower === 'ollama' ||
    provLower === 'lm studio' ||
    provLower === 'groq' ||
    provLower === 'nvidia nim' ||
    provLower === 'cohere' ||
    modLower.endsWith(':free') ||
    modLower === 'openrouter/free' ||
    modLower.includes('flash-lite') ||
    modLower.includes('hydrogen')
  ) {
    return { usd: 0, costBasis: 'free_tier' };
  }
  let inRatePer1M = 0.5;
  let outRatePer1M = 1.5;
  if (modLower.includes('opus') || modLower.includes('pro') || modLower.includes('gpt-6')) {
    inRatePer1M = 3.0;
    outRatePer1M = 12.0;
  } else if (modLower.includes('sonnet') || modLower.includes('claude')) {
    inRatePer1M = 3.0;
    outRatePer1M = 15.0;
  } else if (modLower.includes('deepseek')) {
    inRatePer1M = 0.27;
    outRatePer1M = 1.1;
  } else if (modLower.includes('mistral')) {
    inRatePer1M = 0.2;
    outRatePer1M = 0.6;
  }
  const usd = Number(
    ((inputTokens * inRatePer1M + outputTokens * outRatePer1M) / 1_000_000).toFixed(6)
  );
  return { usd, costBasis: 'estimated_usd' };
}

export function classifyAiError(
  errOrMsg: unknown,
  httpStatus?: number
): AiErrorCategory {
  return classifyDetailedAiError(errOrMsg, httpStatus).category;
}

interface CooldownEntry {
  until: number;
  category: AiErrorCategory;
  reason: string;
}

export class UsageTracker {
  private metricsPath: string;
  private quotasPath: string;
  private opsPath: string;
  private records: UsageMetricRecord[];
  private quotas: Record<string, ProviderQuotaInfo>;
  private operationalStats: Record<string, OperationalStatEntry>;
  private cooldowns = new Map<string, CooldownEntry>();
  private connectionFailureStreak = new Map<string, { count: number; lastAt: number }>();
  private invalidKeyProviders = new Set<string>();
  private invalidKeyPath: string;
  private permanentGoneTargets = new Map<string, { at: string; reason: string; status: number }>();
  private permanentGonePath: string;
  // Fase 31: clasificación manual Gratis/Paga/Inválido también en servidor
  // (antes solo vivía en el navegador y el reintento automático no la veía;
  // solo Inválido llegaba vía permanentGone).
  private modelPricingClasses = new Map<string, 'gratis' | 'paga' | 'invalido'>();
  private modelPricingClassesPath: string;
  private healthyKeyChecker: ((providerName: string, ownerUid?: string) => boolean) | null = null;
  public readonly dataRoot: string;

  constructor(dataRoot = resolveStudioDataRoot()) {
    this.dataRoot = dataRoot;
    this.metricsPath = path.join(dataRoot, 'usage-metrics.json');
    this.quotasPath = path.join(dataRoot, 'provider-quotas.json');
    this.opsPath = path.join(dataRoot, 'operational-stats.json');
    this.permanentGonePath = path.join(dataRoot, 'permanent-gone-models.json');
    const persistedGone = readJsonFile<Record<string, { at: string; reason: string; status: number }>>(
      this.permanentGonePath,
      {}
    );
    for (const [k, v] of Object.entries(persistedGone)) {
      if (v && typeof v.reason === 'string') this.permanentGoneTargets.set(k, v);
    }
    this.modelPricingClassesPath = path.join(dataRoot, 'model-pricing-classes.json');
    const persistedPricing = readJsonFile<Record<string, string>>(
      this.modelPricingClassesPath,
      {}
    );
    for (const [k, v] of Object.entries(persistedPricing)) {
      if (v === 'gratis' || v === 'paga' || v === 'invalido') {
        this.modelPricingClasses.set(k, v);
      }
    }
    // Fase 49: clave inválida aísla hasta reemplazo, también tras reiniciar
    // (antes vivía solo en memoria y el proveedor volvía a intentarse).
    this.invalidKeyPath = path.join(dataRoot, 'invalid-key-providers.json');
    for (const k of readJsonFile<string[]>(this.invalidKeyPath, [])) {
      if (typeof k === 'string' && k.includes('::')) this.invalidKeyProviders.add(k);
    }
    this.records = readJsonFile<UsageMetricRecord[]>(this.metricsPath, []);
    this.quotas = readJsonFile<Record<string, ProviderQuotaInfo>>(this.quotasPath, {});
    this.operationalStats = readJsonFile<Record<string, OperationalStatEntry>>(
      this.opsPath,
      {}
    );
  }

  private normalizeOwner(ownerUid?: string): string {
    const clean = ownerUid?.trim();
    return clean && clean !== 'local' ? clean : 'local';
  }

  private scopeProviderKey(providerName: string, ownerUid?: string): string {
    return `${this.normalizeOwner(ownerUid)}::${providerName}`;
  }

  private scopeModelKey(providerName: string, modelId: string, ownerUid?: string): string {
    return `${this.normalizeOwner(ownerUid)}::${providerName}::${modelId || ''}`;
  }

  setHealthyKeyChecker(fn: (providerName: string, ownerUid?: string) => boolean): void {
    this.healthyKeyChecker = fn;
  }

  /** Fase 31: clase manual del modelo (manda sobre catálogo en automático). */
  getModelPricingClass(
    providerName: string,
    modelId: string,
    ownerUid?: string
  ): 'gratis' | 'paga' | 'invalido' | null {
    return this.modelPricingClasses.get(this.scopeModelKey(providerName, modelId, ownerUid)) ?? null;
  }

  setModelPricingClass(
    providerName: string,
    modelId: string,
    pricingClass: 'gratis' | 'paga' | 'invalido' | null,
    ownerUid?: string
  ): void {
    const key = this.scopeModelKey(providerName, modelId, ownerUid);
    if (pricingClass) this.modelPricingClasses.set(key, pricingClass);
    else this.modelPricingClasses.delete(key);
    try {
      atomicWriteJson(
        this.modelPricingClassesPath,
        Object.fromEntries(this.modelPricingClasses)
      );
    } catch {
      // Persistencia best-effort: la clase en memoria sigue vigente.
    }
  }

  private persistInvalidKeys(): void {
    try {
      atomicWriteJson(this.invalidKeyPath, Array.from(this.invalidKeyProviders));
    } catch {
      // Persistencia best-effort: el aislamiento en memoria sigue vigente.
    }
  }

  clearInvalidKey(providerName: string, ownerUid?: string): void {
    const scopedProv = this.scopeProviderKey(providerName, ownerUid);
    this.invalidKeyProviders.delete(scopedProv);
    this.cooldowns.delete(`provider:${scopedProv}`);
    this.persistInvalidKeys();
    // Fase 49: reemplazar la clave NO revive modelos retirados/inválidos.
    // Antes esto borraba todo el permanentGone del proveedor y un 410
    // volvía a selección/fallbacks con solo guardar el proveedor. Un
    // retirado solo vuelve por reactivación manual o revalidación
    // explícita donde responda él mismo (clearPermanentGone por modelo).
  }

  markPermanentGone(
    providerName: string,
    modelId: string,
    reason: string,
    status = 410,
    ownerUid?: string
  ): void {
    const key = this.scopeModelKey(providerName, modelId, ownerUid);
    const base = String(reason || `HTTP ${status} Gone`).slice(0, 320);
    const notice = `Modelo retirado: ${providerName}/${modelId} quedó fuera de la selección automática. Quítalo de tu configuración en Proveedores o elige otro modelo.`;
    this.permanentGoneTargets.set(key, {
      at: new Date().toISOString(),
      reason: base.includes('fuera de la selección automática') ? base : `${base} ${notice}`.slice(0, 560),
      status,
    });
    this.persistPermanentGone();
    // Fase 49: retirado/no existe también queda clase Inválido persistente
    // en servidor, para que Proveedores/Modelos lo muestren morado y el
    // reintento gratis lo excluya por clase, no solo por aislamiento.
    if (modelId) this.setModelPricingClass(providerName, modelId, 'invalido', ownerUid);
  }

  private persistPermanentGone(): void {
    try {
      atomicWriteJson(this.permanentGonePath, Object.fromEntries(this.permanentGoneTargets));
    } catch {
      // Persistencia best-effort: la exclusión en memoria sigue vigente.
    }
  }

  clearPermanentGone(providerName: string, modelId?: string, ownerUid?: string): void {
    if (modelId !== undefined) {
      this.permanentGoneTargets.delete(this.scopeModelKey(providerName, modelId, ownerUid));
      this.persistPermanentGone();
      // Reactivación manual/revalidación explícita: sale también la clase
      // Inválido que puso el retiro (la ruta puede fijar otra clase después).
      if (modelId && this.getModelPricingClass(providerName, modelId, ownerUid) === 'invalido') {
        this.setModelPricingClass(providerName, modelId, null, ownerUid);
      }
      return;
    }
    const prefix = `${this.normalizeOwner(ownerUid)}::${providerName}::`;
    for (const k of Array.from(this.permanentGoneTargets.keys())) {
      if (k.startsWith(prefix)) {
        this.permanentGoneTargets.delete(k);
        const goneModel = k.slice(prefix.length);
        if (goneModel && this.getModelPricingClass(providerName, goneModel, ownerUid) === 'invalido') {
          this.setModelPricingClass(providerName, goneModel, null, ownerUid);
        }
      }
    }
    this.persistPermanentGone();
  }

  getPermanentGone(
    providerName: string,
    modelId?: string,
    ownerUid?: string
  ): { at: string; reason: string; status: number } | null {
    if (modelId) {
      const exact = this.permanentGoneTargets.get(this.scopeModelKey(providerName, modelId, ownerUid));
      if (exact) return exact;
    }
    return this.permanentGoneTargets.get(this.scopeModelKey(providerName, '', ownerUid)) ?? null;
  }

  isProviderKeyInvalid(providerName: string, ownerUid?: string): boolean {
    if (this.healthyKeyChecker && this.healthyKeyChecker(providerName, ownerUid)) {
      return false;
    }
    return this.invalidKeyProviders.has(this.scopeProviderKey(providerName, ownerUid));
  }

  markCooldown(
    providerName: string,
    modelId: string,
    category: AiErrorCategory,
    reason: string,
    ownerUid?: string,
    retryAfterMs?: number | null,
    isDailyLimit = false
  ): void {
    if (category === 'user_cancelled' || category === 'internal_abort') return;
    if (category === 'context_too_large') return;
    // Fase 49: saturación 503 (high demand/overloaded) es del modelo, no de
    // la clave: enfría ese modelo aunque queden claves sanas del proveedor
    // (rotar clave contra el mismo modelo saturado solo quema intentos) y
    // el salto a otro gratis confirmado lo hace el reintento Fase 31.
    const isSaturation503 =
      category === 'rate_limit' &&
      /\b503\b|high demand|saturaci[óo]n|overloaded|service unavailable|service_unavailable/i.test(
        String(reason || '')
      );
    if (isSaturation503 && modelId) {
      const hintMs =
        typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
          ? Math.min(300_000, Math.max(30_000, Math.round(retryAfterMs)))
          : 120_000;
      this.cooldowns.set(`model:${this.scopeModelKey(providerName, modelId, ownerUid)}`, {
        until: Date.now() + hintMs,
        category: 'model_unavailable',
        reason,
      });
      return;
    }
    if (
      !isDailyLimit &&
      this.healthyKeyChecker &&
      category !== 'model_unavailable' &&
      this.healthyKeyChecker(providerName, ownerUid)
    ) {
      // Other healthy keys remain in the pool for this provider; do not block the whole provider
      return;
    }
    const now = Date.now();
    const scopedProv = this.scopeProviderKey(providerName, ownerUid);
    if (category === 'invalid_key') {
      this.invalidKeyProviders.add(scopedProv);
      this.persistInvalidKeys();
      this.cooldowns.set(`provider:${scopedProv}`, {
        until: now + 300_000,
        category,
        reason,
      });
      return;
    }

    const retrySecMatch = String(reason || '').match(/retry after\s+(\d+)\s*s/i);
    const parsedHintMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? retryAfterMs
        : retrySecMatch
          ? Number(retrySecMatch[1]) * 1000
          : null;
    const rateLimitTtl = parsedHintMs
      ? Math.min(300_000, Math.max(1_000, Math.round(parsedHintMs)))
      : 30_000;

    const ttlMs =
      category === 'quota_exhausted'
        ? parsedHintMs
          ? Math.min(3_600_000, Math.max(30_000, Math.round(parsedHintMs)))
          : 120_000
        : category === 'rate_limit'
          ? rateLimitTtl
          : category === 'model_unavailable'
            ? 180_000
            : category === 'connection_error'
              ? // Fase 17: proveedor que no responde se aísla con reintento
                // espaciado creciente (45s → 5min → 15min), sin quemar
                // reintentos de agentes contra un puerto muerto.
                (() => {
                  const key = `provider:${scopedProv}`;
                  const prev = this.connectionFailureStreak.get(key);
                  const count = prev && now - prev.lastAt < 900_000 ? prev.count + 1 : 1;
                  this.connectionFailureStreak.set(key, { count, lastAt: now });
                  return count >= 3 ? 900_000 : count === 2 ? 300_000 : 45_000;
                })()
              : 15_000;

    if (isDailyLimit) {
      // Fase 8: cuota diaria compartida (organización/modelo). Enfriamiento largo
      // acotado al modelo: hasta el reinicio indicado o, sin dato, hasta la
      // próxima medianoche UTC (mínimo 1 h, máximo 24 h). No se rota de clave.
      const nextUtcMidnight = Date.UTC(
        new Date(now).getUTCFullYear(),
        new Date(now).getUTCMonth(),
        new Date(now).getUTCDate() + 1
      );
      const dailyTtl = parsedHintMs
        ? Math.min(24 * 3_600_000, Math.max(60_000, Math.round(parsedHintMs)))
        : Math.min(24 * 3_600_000, Math.max(3_600_000, nextUtcMidnight - now));
      this.cooldowns.set(`model:${this.scopeModelKey(providerName, modelId, ownerUid)}`, {
        until: now + dailyTtl,
        category,
        reason: `${reason} [enfriamiento diario hasta ${new Date(now + dailyTtl).toISOString()}]`,
      });
    } else if (category === 'model_unavailable') {
      this.cooldowns.set(`model:${this.scopeModelKey(providerName, modelId, ownerUid)}`, {
        until: now + ttlMs,
        category,
        reason,
      });
    } else {
      this.cooldowns.set(`provider:${scopedProv}`, {
        until: now + ttlMs,
        category,
        reason,
      });
    }
  }

  getCooldown(providerName: string, modelId?: string, ownerUid?: string): CooldownEntry | null {
    const now = Date.now();
    const scopedProv = this.scopeProviderKey(providerName, ownerUid);
    const provEntry = this.cooldowns.get(`provider:${scopedProv}`);
    if (provEntry) {
      if (provEntry.until > now) return provEntry;
      this.cooldowns.delete(`provider:${scopedProv}`);
    }
    if (modelId) {
      const modKey = `model:${this.scopeModelKey(providerName, modelId, ownerUid)}`;
      const modEntry = this.cooldowns.get(modKey);
      if (modEntry) {
        if (modEntry.until > now) return modEntry;
        this.cooldowns.delete(modKey);
      }
    }
    return null;
  }

  /** Fase 17: aislamiento vigente (permanente 410/404 o temporal sin respuesta). */
  getIsolation(
    providerName: string,
    modelId?: string,
    ownerUid?: string
  ): { kind: 'permanente' | 'temporal' | 'clave_invalida'; reason: string; until?: number } | null {
    // Fase 18: clave inválida (API_KEY_INVALID/401/403) aísla el proveedor
    // del automático hasta reemplazar la clave, sin gastar reintentos.
    if (this.isProviderKeyInvalid(providerName, ownerUid)) {
      return { kind: 'clave_invalida', reason: 'Clave rechazada por el proveedor (inválida). Reemplázala en Proveedores para reactivarlo.' };
    }
    const gone = this.getPermanentGone(providerName, modelId, ownerUid);
    if (gone) return { kind: 'permanente', reason: gone.reason };
    const cd = this.getCooldown(providerName, modelId, ownerUid);
    if (cd && (cd.category === 'connection_error' || cd.category === 'model_unavailable')) {
      return { kind: 'temporal', reason: cd.reason, until: cd.until };
    }
    return null;
  }

  listIsolated(ownerUid?: string): Array<{
    providerName: string;
    modelId: string;
    kind: 'permanente' | 'temporal' | 'clave_invalida';
    reason: string;
    until?: number;
  }> {
    const owner = this.normalizeOwner(ownerUid);
    const out: Array<{ providerName: string; modelId: string; kind: 'permanente' | 'temporal' | 'clave_invalida'; reason: string; until?: number }> = [];
    for (const key of this.invalidKeyProviders) {
      const [o, providerName] = key.split('::');
      if (o !== owner) continue;
      out.push({ providerName, modelId: '', kind: 'clave_invalida', reason: 'Clave rechazada por el proveedor (inválida).' });
    }
    for (const [key, v] of this.permanentGoneTargets) {
      const [o, providerName, modelId] = key.split('::');
      if (o !== owner) continue;
      out.push({ providerName, modelId: modelId || '', kind: 'permanente', reason: v.reason });
    }
    const now = Date.now();
    for (const [key, v] of this.cooldowns) {
      if (v.until <= now) continue;
      if (v.category !== 'connection_error' && v.category !== 'model_unavailable') continue;
      const scoped = key.replace(/^(provider|model):/, '');
      const [o, providerName, modelId] = scoped.split('::');
      if (o !== owner) continue;
      out.push({ providerName, modelId: modelId || '', kind: 'temporal', reason: v.reason, until: v.until });
    }
    return out;
  }

  private getQuotaKey(providerName: string, ownerUid?: string): string {
    const owner = this.normalizeOwner(ownerUid);
    return owner === 'local' ? providerName : `${owner}::${providerName}`;
  }

  getRateLimitQuota(providerName: string, ownerUid?: string): ProviderQuotaInfo | null {
    const quotaKey = this.getQuotaKey(providerName, ownerUid);
    return this.quotas[quotaKey] || null;
  }

  recordRateLimitHeaders(providerName: string, headers: Headers, ownerUid?: string): void {
    const quotaKey = this.getQuotaKey(providerName, ownerUid);
    const pickNum = (...names: string[]): number | null => {
      for (const n of names) {
        const val = headers.get(n);
        if (val !== null && val.trim() !== '') {
          const parsed = Number(val);
          if (Number.isFinite(parsed) && parsed >= 0) return parsed;
        }
      }
      return null;
    };
    const pickStr = (...names: string[]): string | null => {
      for (const n of names) {
        const val = headers.get(n);
        if (val && val.trim()) return val.trim();
      }
      return null;
    };

    const limitRequests = pickNum(
      'x-ratelimit-limit-requests',
      'anthropic-ratelimit-requests-limit'
    );
    const remainingRequests = pickNum(
      'x-ratelimit-remaining-requests',
      'anthropic-ratelimit-requests-remaining'
    );
    const limitTokens = pickNum(
      'x-ratelimit-limit-tokens',
      'anthropic-ratelimit-tokens-limit'
    );
    const remainingTokens = pickNum(
      'x-ratelimit-remaining-tokens',
      'anthropic-ratelimit-tokens-remaining'
    );
    const resetRequests = pickStr(
      'x-ratelimit-reset-requests',
      'anthropic-ratelimit-requests-reset'
    );
    const resetTokens = pickStr(
      'x-ratelimit-reset-tokens',
      'anthropic-ratelimit-tokens-reset'
    );

    const hasTokens = limitTokens !== null || remainingTokens !== null;
    const hasRequests = limitRequests !== null || remainingRequests !== null;

    if (!hasTokens && !hasRequests) {
      if (!this.quotas[quotaKey]) {
        this.quotas[quotaKey] = {
          providerName,
          limitRequests: null,
          remainingRequests: null,
          limitTokens: null,
          remainingTokens: null,
          quotaStatus: 'unavailable',
          note: 'El proveedor no expone encabezados ni API de cuota restante.',
          updatedAt: new Date().toISOString(),
        };
        atomicWriteJson(this.quotasPath, this.quotas);
      }
      return;
    }

    const quotaStatus: ProviderQuotaInfo['quotaStatus'] =
      remainingTokens !== null && limitTokens !== null
        ? 'confirmed'
        : 'partial';

    this.quotas[quotaKey] = {
      providerName,
      limitRequests,
      remainingRequests,
      limitTokens,
      remainingTokens,
      resetRequests,
      resetTokens,
      quotaStatus,
      note:
        quotaStatus === 'confirmed'
          ? 'Datos de límite y tokens restantes reportados por encabezados HTTP del proveedor.'
          : 'Datos parciales reportados por encabezados HTTP del proveedor.',
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(this.quotasPath, this.quotas);
  }

  recordUsage(entry: {
    ownerUid?: string;
    runId?: string;
    agentId?: string;
    agentName?: string;
    taskType: string;
    providerName: string;
    modelId: string;
    reportedUsage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
    estimatedInputTokens: number;
    estimatedOutputTokens: number;
    latencyMs: number;
    ok: boolean;
    errorCategory?: AiErrorCategory;
    errorMessage?: string;
  }): UsageMetricRecord {
    const owner = this.normalizeOwner(entry.ownerUid);
    const hasReported = Boolean(
      entry.reportedUsage &&
        ((entry.reportedUsage.inputTokens ?? 0) > 0 ||
          (entry.reportedUsage.outputTokens ?? 0) > 0 ||
          (entry.reportedUsage.totalTokens ?? 0) > 0)
    );

    const inputTokens = hasReported
      ? Number(entry.reportedUsage?.inputTokens ?? entry.estimatedInputTokens)
      : entry.estimatedInputTokens;
    const outputTokens = hasReported
      ? Number(entry.reportedUsage?.outputTokens ?? entry.estimatedOutputTokens)
      : entry.estimatedOutputTokens;
    const totalTokens = hasReported
      ? Number(entry.reportedUsage?.totalTokens ?? inputTokens + outputTokens)
      : inputTokens + outputTokens;

    if (entry.ok) {
      // Respondió de verdad (p. ej. prueba manual tras reemplazar la clave):
      // sale el aislamiento por clave inválida, también en disco.
      if (this.invalidKeyProviders.delete(this.scopeProviderKey(entry.providerName, owner))) {
        this.persistInvalidKeys();
      }
    }

    const record: UsageMetricRecord = {
      id: `usg-${crypto.randomUUID().slice(0, 10)}`,
      timestamp: new Date().toISOString(),
      ownerUid: owner,
      runId: entry.runId,
      agentId: entry.agentId,
      agentName: entry.agentName,
      taskType: entry.taskType,
      providerName: entry.providerName,
      modelId: entry.modelId,
      inputTokens,
      outputTokens,
      totalTokens,
      source: hasReported ? 'provider_reported' : 'minato_estimated',
      latencyMs: Math.max(0, Math.round(entry.latencyMs)),
      ok: entry.ok,
      errorCategory: entry.errorCategory,
      errorMessage: entry.errorMessage?.slice(0, 300),
    };

    // Fase 19: modelo que el proveedor lista pero no funciona — tras 2
    // fallos de modelo inexistente/inválido queda INVÁLIDO automático
    // (fuera del automático) hasta que Josué lo reclasifique.
    // Fase 19.5: también cuentan los fallos registrados cuando un
    // sustituto salvó la prueba (404/410/inválido con su detalle real).
    const invalidModelRe = /model_not_found|model not found|does not exist|is not found|invalid_model|invalid model|no existe|no está disponible para chat|is not compatible with this api|decommissioned|modelo retirado|model retired|no longer available|\b410\b/i;
    if (!entry.ok && invalidModelRe.test(entry.errorMessage || '')) {
      const prior = this.records.filter((r) => !r.ok && r.providerName === entry.providerName && r.modelId === entry.modelId && invalidModelRe.test(r.errorMessage || '')).length;
      if (prior >= 1) this.markPermanentGone(entry.providerName, entry.modelId, `INVÁLIDO automático: ${entry.providerName}/${entry.modelId} falló repetidamente como modelo inexistente/no válido.`, 404, owner);
    }
    this.records.unshift(record);
    if (this.records.length > 600) {
      this.records.length = 600;
    }
    atomicWriteJson(this.metricsPath, this.records);
    return record;
  }

  recordOperationalOutcome(
    role: AgentRole,
    providerName: string,
    modelId: string,
    ok: boolean,
    latencyMs: number,
    errorCategory?: AiErrorCategory
  ): void {
    const key = `${role}::${providerName}::${modelId}`;
    const prev = this.operationalStats[key];
    const totalPrev = prev ? prev.successes + prev.failures : 0;
    const nextAvg =
      totalPrev > 0
        ? Math.round(((prev?.avgLatencyMs || latencyMs) * totalPrev + latencyMs) / (totalPrev + 1))
        : Math.round(latencyMs);

    this.operationalStats[key] = {
      key,
      role,
      providerName,
      modelId,
      successes: (prev?.successes || 0) + (ok ? 1 : 0),
      failures: (prev?.failures || 0) + (ok ? 0 : 1),
      avgLatencyMs: nextAvg,
      lastErrorCategory: ok ? prev?.lastErrorCategory : errorCategory,
      lastUpdatedAt: new Date().toISOString(),
    };
    atomicWriteJson(this.opsPath, this.operationalStats);
  }

  getOperationalStat(
    role: AgentRole,
    providerName: string,
    modelId: string
  ): OperationalStatEntry | undefined {
    return this.operationalStats[`${role}::${providerName}::${modelId}`];
  }

  getOperationalStats(): OperationalStatEntry[] {
    return Object.values(this.operationalStats).sort((a, b) =>
      b.lastUpdatedAt.localeCompare(a.lastUpdatedAt)
    );
  }

  static mergeBreakdowns(items: TokenUsageBreakdown[]): TokenUsageBreakdown {
    let inputTokens = 0;
    let outputTokens = 0;
    let allReported = items.length > 0;
    for (const item of items) {
      inputTokens += item.inputTokens;
      outputTokens += item.outputTokens;
      if (item.source !== 'provider_reported') {
        allReported = false;
      }
    }
    return {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      source: allReported ? 'provider_reported' : 'minato_estimated',
    };
  }

  getSummarySnapshot(
    publicProviders: PublicProviderConfig[],
    ownerUid?: string
  ): UsageSummarySnapshot {
    const owner = this.normalizeOwner(ownerUid);
    const scopedRecords = this.records.filter((r) =>
      owner === 'local' ? !r.ownerUid || r.ownerUid === 'local' : r.ownerUid === owner
    );
    const totals = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      providerReportedTokens: 0,
      estimatedTokens: 0,
      estimatedCostUsd: 0,
      avgLatencyMs: 0,
      requests: 0,
      successfulRequests: 0,
      failedRequests: 0,
    };

    const byAgentMap = new Map<
      string,
      UsageSummarySnapshot['byAgent'][number]
    >();
    const byModelMap = new Map<
      string,
      UsageSummarySnapshot['byModel'][number] & { _latencySum: number }
    >();
    const byProviderMap = new Map<
      string,
      UsageSummarySnapshot['byProvider'][number] & { _latencySum: number }
    >();

    for (const p of publicProviders) {
      const hasBackup = (p.backupKeys || []).some(
        (b) =>
          b.enabled !== false &&
          !b.exhausted &&
          b.status !== 'invalid_key' &&
          b.status !== 'insufficient_permissions' &&
          b.status !== 'disabled'
      );
      const primaryHealthy =
        p.hasKey &&
        p.primaryKeyStatus !== 'invalid_key' &&
        p.primaryKeyStatus !== 'insufficient_permissions' &&
        p.primaryKeyStatus !== 'quota_exhausted';
      const allBackupsExhausted =
        (p.backupKeys || []).length > 0 &&
        (p.backupKeys || []).every((b) => b.exhausted || b.status === 'quota_exhausted');
      const isKeyless = p.accessTier === 'free_keyless' || p.type === 'ollama';

      let keyStatus: UsageSummarySnapshot['byProvider'][number]['keyStatus'] = 'ok';
      if (this.isProviderKeyInvalid(p.name, owner) && !hasBackup) {
        keyStatus = 'invalid';
      } else if (!p.hasKey && isKeyless) {
        keyStatus = 'keyless';
      } else if (!p.hasKey && !hasBackup) {
        keyStatus = allBackupsExhausted ? 'exhausted' : 'missing';
      } else if (
        !primaryHealthy &&
        !hasBackup &&
        (p.primaryKeyStatus === 'quota_exhausted' ||
          this.getCooldown(p.name, undefined, owner)?.category === 'quota_exhausted')
      ) {
        keyStatus = 'exhausted';
      } else if (!primaryHealthy && !hasBackup && (p.primaryKeyStatus === 'invalid_key' || p.primaryKeyStatus === 'insufficient_permissions')) {
        keyStatus = 'invalid';
      }

      const quotaLookup = this.quotas[this.getQuotaKey(p.name, owner)];
      byProviderMap.set(p.name, {
        providerName: p.name,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        requests: 0,
        errors: 0,
        avgLatencyMs: 0,
        availabilityPct: 100,
        estimatedCostUsd: 0,
        keyStatus,
        quota: quotaLookup || {
          providerName: p.name,
          limitRequests: null,
          remainingRequests: null,
          limitTokens: null,
          remainingTokens: null,
          quotaStatus: 'unavailable',
          note:
            p.accessTier === 'free_keyless'
              ? 'Proveedor sin cuota fija por API; métrica medida localmente.'
              : 'Este proveedor aún no reportó encabezados de cuota restante.',
          updatedAt: new Date().toISOString(),
        },
        recentErrors: [],
        providerReportedTokens: 0,
        estimatedTokens: 0,
        _latencySum: 0,
      });
    }

    let totalLatencySum = 0;

    for (const r of scopedRecords) {
      const costEst = estimateModelCostUsd(
        r.providerName,
        r.modelId,
        r.inputTokens,
        r.outputTokens
      );
      totals.inputTokens += r.inputTokens;
      totals.outputTokens += r.outputTokens;
      totals.totalTokens += r.totalTokens;
      totals.estimatedCostUsd = Number((totals.estimatedCostUsd + costEst.usd).toFixed(6));
      totalLatencySum += r.latencyMs;
      totals.requests += 1;
      if (r.ok) totals.successfulRequests += 1;
      else totals.failedRequests += 1;
      if (r.source === 'provider_reported') {
        totals.providerReportedTokens += r.totalTokens;
      } else {
        totals.estimatedTokens += r.totalTokens;
      }

      if (r.agentId) {
        const aEntry = byAgentMap.get(r.agentId) || {
          agentId: r.agentId,
          agentName: r.agentName || r.agentId,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          requests: 0,
          errors: 0,
          providerReportedTokens: 0,
          estimatedTokens: 0,
        };
        aEntry.inputTokens += r.inputTokens;
        aEntry.outputTokens += r.outputTokens;
        aEntry.totalTokens += r.totalTokens;
        aEntry.requests += 1;
        if (!r.ok) aEntry.errors += 1;
        if (r.source === 'provider_reported') {
          aEntry.providerReportedTokens += r.totalTokens;
        } else {
          aEntry.estimatedTokens += r.totalTokens;
        }
        byAgentMap.set(r.agentId, aEntry);
      }

      const modelKey = `${r.providerName}::${r.modelId}`;
      const mEntry = byModelMap.get(modelKey) || {
        providerName: r.providerName,
        modelId: r.modelId,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        requests: 0,
        errors: 0,
        avgLatencyMs: 0,
        lastLatencyMs: 0,
        lastLatencyAt: undefined,
        estimatedCostUsd: 0,
        costBasis: costEst.costBasis,
        providerReportedTokens: 0,
        estimatedTokens: 0,
        _latencySum: 0,
      };
      mEntry.inputTokens += r.inputTokens;
      mEntry.outputTokens += r.outputTokens;
      mEntry.totalTokens += r.totalTokens;
      mEntry.requests += 1;
      if (!r.ok) mEntry.errors += 1;
      mEntry._latencySum += r.latencyMs;
      mEntry.avgLatencyMs = Math.round(mEntry._latencySum / mEntry.requests);
      // Fase 19.4: última medición buena manda en velocidad visible;
      // un fallo no pisa la última buena. Records van de nuevo a viejo,
      // pero se compara timestamp para no depender del orden.
      // Fase 19.6: desempate estricto (>) — con >=, dos mediciones en el
      // mismo milisegundo dejaban que la vieja pisara a la nueva al
      // recorrer de nuevo a viejo (CI 52573754300). Con >, en empate
      // gana la primera encontrada, que es la última registrada.
      if (r.ok && r.latencyMs > 0 && (!mEntry.lastLatencyAt || r.timestamp > mEntry.lastLatencyAt)) {
        mEntry.lastLatencyMs = r.latencyMs;
        mEntry.lastLatencyAt = r.timestamp;
      }
      mEntry.estimatedCostUsd = Number(((mEntry.estimatedCostUsd || 0) + costEst.usd).toFixed(6));
      if (r.source === 'provider_reported') {
        mEntry.providerReportedTokens += r.totalTokens;
      } else {
        mEntry.estimatedTokens += r.totalTokens;
      }
      byModelMap.set(modelKey, mEntry);

      const pEntry = byProviderMap.get(r.providerName) || {
        providerName: r.providerName,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        requests: 0,
        errors: 0,
        avgLatencyMs: 0,
        availabilityPct: 100,
        estimatedCostUsd: 0,
        keyStatus: 'ok' as const,
        quota: this.quotas[this.getQuotaKey(r.providerName, owner)] || null,
        recentErrors: [],
        providerReportedTokens: 0,
        estimatedTokens: 0,
        _latencySum: 0,
      };
      pEntry.inputTokens += r.inputTokens;
      pEntry.outputTokens += r.outputTokens;
      pEntry.totalTokens += r.totalTokens;
      pEntry.requests += 1;
      pEntry._latencySum += r.latencyMs;
      pEntry.avgLatencyMs = Math.round(pEntry._latencySum / pEntry.requests);
      pEntry.estimatedCostUsd = Number(((pEntry.estimatedCostUsd || 0) + costEst.usd).toFixed(6));
      if (!r.ok) {
        pEntry.errors += 1;
        if (pEntry.recentErrors.length < 5) {
          pEntry.recentErrors.push({
            timestamp: r.timestamp,
            category: r.errorCategory || 'unknown',
            message: r.errorMessage || 'Error de ejecución',
            modelId: r.modelId,
          });
        }
      }
      pEntry.availabilityPct =
        pEntry.requests > 0
          ? Number((((pEntry.requests - pEntry.errors) / pEntry.requests) * 100).toFixed(1))
          : 100;
      if (r.source === 'provider_reported') {
        pEntry.providerReportedTokens += r.totalTokens;
      } else {
        pEntry.estimatedTokens += r.totalTokens;
      }
      byProviderMap.set(r.providerName, pEntry);
    }

    if (totals.requests > 0) {
      totals.avgLatencyMs = Math.round(totalLatencySum / totals.requests);
    }

    const roleAgg = new Map<
      AgentRole,
      { successes: number; failures: number; latencyWeighted: number }
    >();
    for (const op of Object.values(this.operationalStats)) {
      const total = op.successes + op.failures;
      const cur = roleAgg.get(op.role) || { successes: 0, failures: 0, latencyWeighted: 0 };
      cur.successes += op.successes;
      cur.failures += op.failures;
      cur.latencyWeighted += op.avgLatencyMs * total;
      roleAgg.set(op.role, cur);
    }
    const byRole: NonNullable<UsageSummarySnapshot['byRole']> = Array.from(roleAgg.entries())
      .map(([role, agg]) => {
        const total = agg.successes + agg.failures;
        return {
          role,
          successes: agg.successes,
          failures: agg.failures,
          availabilityPct: total > 0 ? Number(((agg.successes / total) * 100).toFixed(1)) : 100,
          avgLatencyMs: total > 0 ? Math.round(agg.latencyWeighted / total) : 0,
        };
      })
      .sort((a, b) => (b.successes + b.failures) - (a.successes + a.failures));

    const stamps = scopedRecords.map((r) => r.timestamp).sort();
    return {
      window: {
        records: scopedRecords.length,
        maxRecords: 600,
        from: stamps[0] ?? null,
        to: stamps[stamps.length - 1] ?? null,
        label: `Últimas ${scopedRecords.length} llamadas registradas (máximo 600)${stamps.length ? `, del ${stamps[0]} al ${stamps[stamps.length - 1]}` : ''}. Tokens y llamadas por proveedor abajo; el registro no distingue qué llave del pool se usó.`,
      },
      totals,
      byAgent: Array.from(byAgentMap.values()).sort(
        (a, b) => b.totalTokens - a.totalTokens
      ),
      byModel: Array.from(byModelMap.values())
        .map(({ _latencySum: _unused, ...rest }) => rest)
        .sort((a, b) => b.totalTokens - a.totalTokens),
      byProvider: Array.from(byProviderMap.values())
        .map(({ _latencySum: _unused, ...rest }) => rest)
        .sort((a, b) => b.requests - a.requests || b.totalTokens - a.totalTokens),
      byRole,
      recentHistory: scopedRecords.slice(0, 60),
    };
  }
}
