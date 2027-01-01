import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets, sanitizeForExport } from './cryptoVault.ts';
import { STUDIO_DATA_ROOT } from './studioStore.ts';
import type { ConsensusEvaluation, RepairOutcomeStatus } from './engineering/types.ts';
import type {
  ConsultedModelOpinion,
  ExecutedRepairChange,
  GeminiDiagnosticPackage,
  IncidentOrigin,
  IncidentResolutionStatus,
  IntelligenceFilterQuery,
  IntelligenceIncidentRecord,
  IntelligenceSeverity,
  VerificationResultSummary,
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

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Fase 9: window in which identical incidents collapse into one record. */
export const INCIDENT_DEDUPE_WINDOW_MS = 10 * 60 * 1000;

/** Fase 24: tope visible de incidentes guardados; expulsiones contadas. */
export const MAX_INCIDENTS = 600;

export interface IncidentRetention {
  stored: number;
  cap: number;
  evictedCount: number;
  lastEvictedAt: string | null;
  lastEvictedId: string | null;
}

export interface DiagnosisEvidence {
  basis: 'modelos' | 'reglas' | 'sin_diagnostico';
  consultedModels: number;
  okModels: number;
  executedChanges: number;
  testsExecuted: boolean;
  checked: string[];
  unknowns: string[];
}

/** Fase 24: qué se revisó de verdad y qué no se sabe; sin seguridad fingida. */
export function buildDiagnosisEvidence(r: IntelligenceIncidentRecord): DiagnosisEvidence {
  const consulted = r.consultedModels?.length ?? 0;
  const ok = (r.consultedModels ?? []).filter((m) => m.ok).length;
  const changes = r.executedChanges?.length ?? 0;
  const tests = Boolean(r.testResults?.testsExecuted);
  const checked: string[] = [];
  const unknowns: string[] = [];
  if (consulted > 0) checked.push(`${ok}/${consulted} modelo(s) consultados respondieron`);
  else unknowns.push('ningún modelo consultado: la causa viene de reglas por patrón, sin verificar');
  if (changes > 0) checked.push(`${changes} cambio(s) ejecutados`);
  else unknowns.push('sin cambios ejecutados: diagnosticar no resolvió nada');
  if (tests) checked.push('pruebas ejecutadas tras el cambio');
  else unknowns.push('sin pruebas ejecutadas que confirmen la causa o el arreglo');
  if (!r.diagnosis?.trim()) unknowns.push('sin diagnóstico registrado');
  if (!r.probableCause?.trim() || r.probableCause.startsWith('Pendiente'))
    unknowns.push('causa probable pendiente de análisis');
  return {
    basis: consulted > 0 ? 'modelos' : r.diagnosis?.trim() || r.probableCause?.trim() ? 'reglas' : 'sin_diagnostico',
    consultedModels: consulted,
    okModels: ok,
    executedChanges: changes,
    testsExecuted: tests,
    checked,
    unknowns,
  };
}

const SEVERITY_WEIGHT: Record<string, number> = { critical: 4, error: 3, warning: 2, info: 1 };

/** Fase 24: impacto real primero — sin resolver, severidad, repeticiones, recencia. */
export function compareIncidentImpact(
  a: IntelligenceIncidentRecord,
  b: IntelligenceIncidentRecord
): number {
  const openA = a.finalStatus === 'resolved' ? 0 : 1;
  const openB = b.finalStatus === 'resolved' ? 0 : 1;
  if (openA !== openB) return openB - openA;
  const sev = (SEVERITY_WEIGHT[b.severity] ?? 0) - (SEVERITY_WEIGHT[a.severity] ?? 0);
  if (sev !== 0) return sev;
  const occ = (b.occurrenceCount ?? 1) - (a.occurrenceCount ?? 1);
  if (occ !== 0) return occ;
  return String(b.lastSeenAt || b.timestamp).localeCompare(String(a.lastSeenAt || a.timestamp));
}

export function normalizeIncidentMessage(message: string): string {
  return String(message || '')
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '#uuid')
    .replace(/\b\d+(?:\.\d+)?\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export interface CreateIncidentInput {
  agentName: string;
  providerName?: string;
  modelId?: string;
  operation: string;
  componentOrFile: string;
  errorType: string;
  originalTechnicalMessage: string;
  probableCause?: string;
  diagnosis?: string;
  proposedSolution?: string;
  consultedModels?: ConsultedModelOpinion[];
  executedChanges?: ExecutedRepairChange[];
  testResults?: VerificationResultSummary | null;
  finalStatus?: IncidentResolutionStatus;
  durationMs?: number;
  severity?: IntelligenceSeverity;
  origin?: IncidentOrigin;
  runId?: string;
  taskId?: string;
  sessionId?: string;
  retryCount?: number;
  maxRetries?: number;
  cancellationKind?: 'user' | 'timeout' | 'internal' | 'none';
  repairOutcome?: RepairOutcomeStatus;
  patchHash?: string;
  consensus?: ConsensusEvaluation;
  /** Verified owner UID from server session, or 'system' for internal unauthenticated events. */
  ownerUid?: string;
}

export class IntelligenceLogCenter {
  private readonly jsonPath: string;
  private readonly jsonlPath: string;
  private records: IntelligenceIncidentRecord[];
  private events = new EventEmitter();
  private readonly metaPath: string;
  private evictedCount = 0;
  private lastEvictedAt: string | null = null;
  private lastEvictedId: string | null = null;

  constructor(dataRoot = STUDIO_DATA_ROOT) {
    this.jsonPath = path.join(dataRoot, 'intelligence-logs.json');
    this.jsonlPath = path.join(dataRoot, 'intelligence-logs.jsonl');
    this.metaPath = path.join(dataRoot, 'intelligence-logs-meta.json');
    this.records = readJsonFile<IntelligenceIncidentRecord[]>(this.jsonPath, []);
    if (!Array.isArray(this.records)) {
      this.records = [];
    }
    const meta = readJsonFile<{
      evictedCount?: number;
      lastEvictedAt?: string | null;
      lastEvictedId?: string | null;
    }>(this.metaPath, {});
    this.evictedCount = Math.max(0, Math.floor(Number(meta.evictedCount) || 0));
    this.lastEvictedAt = typeof meta.lastEvictedAt === 'string' ? meta.lastEvictedAt : null;
    this.lastEvictedId = typeof meta.lastEvictedId === 'string' ? meta.lastEvictedId : null;
  }

  getRetention(): IncidentRetention {
    return {
      stored: this.records.length,
      cap: MAX_INCIDENTS,
      evictedCount: this.evictedCount,
      lastEvictedAt: this.lastEvictedAt,
      lastEvictedId: this.lastEvictedId,
    };
  }

  subscribe(listener: (record: IntelligenceIncidentRecord) => void): () => void {
    this.events.on('incident', listener);
    return () => {
      this.events.off('incident', listener);
    };
  }

  private persist(): void {
    if (this.records.length > MAX_INCIDENTS) {
      // Fase 24: salen primero resueltos/info más viejos; expulsión contada.
      const excess = this.records.length - MAX_INCIDENTS;
      const evictable = [...this.records]
        .filter((r) => r.finalStatus === 'resolved' || r.severity === 'info')
        .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
      const rest = [...this.records]
        .filter((r) => r.finalStatus !== 'resolved' && r.severity !== 'info')
        .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
      const evicted = [...evictable, ...rest].slice(0, excess);
      const evictedIds = new Set(evicted.map((r) => r.id));
      this.records = this.records.filter((r) => !evictedIds.has(r.id));
      this.evictedCount += evicted.length;
      this.lastEvictedAt = new Date().toISOString();
      this.lastEvictedId = evicted[evicted.length - 1]?.id ?? null;
      try {
        atomicWriteJson(this.metaPath, {
          evictedCount: this.evictedCount,
          lastEvictedAt: this.lastEvictedAt,
          lastEvictedId: this.lastEvictedId,
        });
      } catch {
        // meta no bloquea el registro
      }
    }
    const clean = sanitizeForExport(this.records);
    atomicWriteJson(this.jsonPath, clean);
    try {
      const dir = path.dirname(this.jsonlPath);
      fs.mkdirSync(dir, { recursive: true });
      const lines = clean.map((r) => JSON.stringify(r)).join('\n');
      fs.writeFileSync(this.jsonlPath, lines ? `${lines}\n` : '', 'utf-8');
    } catch {
      // non-blocking jsonl mirror
    }
  }

  recordIncident(input: CreateIncidentInput): IntelligenceIncidentRecord {
    const now = new Date().toISOString();
    const cleanMsg = redactSecrets(input.originalTechnicalMessage || '');
    const id = `inc-${now.slice(0, 10).replace(/-/g, '')}-${crypto
      .randomUUID()
      .slice(0, 8)}`;

    // Correlate recent incidents from same runId, componentOrFile, or errorType within 15 min
    const recentCutoff = Date.now() - 15 * 60 * 1000;
    const relatedIds = this.records
      .filter((r) => {
        if (Date.parse(r.timestamp) < recentCutoff) return false;
        if (input.runId && r.runId === input.runId) return true;
        if (
          input.componentOrFile &&
          r.componentOrFile === input.componentOrFile &&
          r.errorType === input.errorType
        ) {
          return true;
        }
        return false;
      })
      .slice(0, 6)
      .map((r) => r.id);

    const safeOwnerUid =
      typeof input.ownerUid === 'string' && input.ownerUid.trim()
        ? input.ownerUid.trim().replace(/[\r\n\0]/g, '').slice(0, 128)
        : 'system';

    // Fase 9 deduplication: same owner + errorType + component + normalized
    // message within the window increments the existing record instead of
    // creating dozens of identical incidents.
    const normalizedMsg = normalizeIncidentMessage(cleanMsg);
    const dedupeCutoff = Date.now() - INCIDENT_DEDUPE_WINDOW_MS;
    const existingIdx = this.records.findIndex((r) => {
      if ((r.ownerUid || 'system') !== safeOwnerUid) return false;
      if (r.errorType !== String(input.errorType || 'unknown')) return false;
      if (r.componentOrFile !== String(input.componentOrFile || 'system')) return false;
      if (r.finalStatus === 'resolved') return false;
      const lastSeen = Date.parse(r.lastSeenAt || r.updatedAt || r.timestamp);
      if (!Number.isFinite(lastSeen) || lastSeen < dedupeCutoff) return false;
      return normalizeIncidentMessage(r.originalTechnicalMessage) === normalizedMsg;
    });
    if (existingIdx !== -1) {
      const prev = this.records[existingIdx];
      const updated: IntelligenceIncidentRecord = sanitizeForExport({
        ...prev,
        occurrenceCount: (prev.occurrenceCount ?? 1) + 1,
        lastSeenAt: now,
        updatedAt: now,
        retryCount: Math.max(prev.retryCount ?? 0, input.retryCount ?? 0),
      });
      this.records.splice(existingIdx, 1);
      this.records.unshift(updated);
      this.persist();
      this.events.emit('incident', updated);
      return updated;
    }

    const record: IntelligenceIncidentRecord = sanitizeForExport({
      id,
      timestamp: now,
      ownerUid: safeOwnerUid,
      agentName: String(input.agentName || 'Supervisor'),
      providerName: String(input.providerName || '-'),
      modelId: String(input.modelId || '-'),
      operation: String(input.operation || 'unknown_operation'),
      componentOrFile: String(input.componentOrFile || 'system'),
      errorType: String(input.errorType || 'unknown'),
      originalTechnicalMessage: cleanMsg,
      probableCause: redactSecrets(input.probableCause || 'Pendiente de análisis causal'),
      diagnosis: redactSecrets(input.diagnosis || ''),
      proposedSolution: redactSecrets(input.proposedSolution || ''),
      consultedModels: input.consultedModels || [],
      executedChanges: input.executedChanges || [],
      testResults: input.testResults ?? null,
      finalStatus: input.finalStatus || 'pending',
      durationMs: Math.max(0, Math.round(input.durationMs || 0)),
      severity: input.severity || 'error',
      origin: input.origin || 'system',
      runId: input.runId,
      taskId: input.taskId,
      sessionId: input.sessionId,
      retryCount: input.retryCount ?? 0,
      maxRetries: input.maxRetries ?? 3,
      relatedIncidentIds: relatedIds,
      cancellationKind: input.cancellationKind || 'none',
      repairOutcome: input.repairOutcome,
      patchHash: input.patchHash,
      consensus: input.consensus,
      occurrenceCount: 1,
      lastSeenAt: now,
      updatedAt: now,
    });

    this.records.unshift(record);
    this.persist();
    this.events.emit('incident', record);
    return record;
  }

  updateIncident(
    id: string,
    patch: Partial<Omit<IntelligenceIncidentRecord, 'id' | 'timestamp'>>
  ): IntelligenceIncidentRecord | null {
    const idx = this.records.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    const prev = this.records[idx];
    const updated: IntelligenceIncidentRecord = sanitizeForExport({
      ...prev,
      ...patch,
      ownerUid: prev.ownerUid ?? patch.ownerUid,
      id: prev.id,
      timestamp: prev.timestamp,
      updatedAt: new Date().toISOString(),
    });
    this.records[idx] = updated;
    this.persist();
    this.events.emit('incident', updated);
    return updated;
  }

  getIncident(id: string): IntelligenceIncidentRecord | null {
    return this.records.find((r) => r.id === id) || null;
  }

  private matchesOwner(record: IntelligenceIncidentRecord, ownerUid?: string): boolean {
    if (!ownerUid || ownerUid === '*') return true;
    const recOwner = (record.ownerUid || '').trim();
    if (ownerUid === 'local') {
      // Legacy records without ownerUid belong only to the local workspace, never Firebase UIDs
      return !recOwner || recOwner === 'local';
    }
    return recOwner === ownerUid;
  }

  getIncidentForOwner(id: string, ownerUid?: string): IntelligenceIncidentRecord | null {
    const found = this.getIncident(id);
    if (!found) return null;
    return this.matchesOwner(found, ownerUid) ? found : null;
  }

  private filterIncidents(query: IntelligenceFilterQuery): IntelligenceIncidentRecord[] {
    const search = (query.search || '').trim().toLowerCase();
    return this.records.filter((r) => {
      if (!this.matchesOwner(r, query.ownerUid)) return false;
      if (query.agentName && r.agentName !== query.agentName) return false;
      if (query.providerName && r.providerName !== query.providerName) return false;
      if (query.modelId && r.modelId !== query.modelId) return false;
      if (query.errorType && r.errorType !== query.errorType) return false;
      if (query.severity && r.severity !== query.severity) return false;
      if (query.finalStatus && r.finalStatus !== query.finalStatus) return false;
      if (search) {
        const hay = [
          r.id,
          r.agentName,
          r.providerName,
          r.modelId,
          r.operation,
          r.componentOrFile,
          r.errorType,
          r.originalTechnicalMessage,
          r.probableCause,
          r.diagnosis,
          r.proposedSolution,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  listIncidents(query: IntelligenceFilterQuery = {}): IntelligenceIncidentRecord[] {
    const limit = Math.max(1, Math.min(500, query.limit ?? 200));
    const filtered = this.filterIncidents(query);
    return sanitizeForExport([...filtered].sort(compareIncidentImpact).slice(0, limit));
  }

  /** Fase 24: cuántos coinciden con el filtro, para declarar mostrados/total. */
  countIncidents(query: IntelligenceFilterQuery = {}): number {
    return this.filterIncidents(query).length;
  }

  getStatsSummary(ownerUid?: string) {
    const scoped = ownerUid && ownerUid !== '*'
      ? this.records.filter((r) => this.matchesOwner(r, ownerUid))
      : this.records;
    const total = scoped.length;
    const bySeverity: Record<IntelligenceSeverity, number> = {
      info: 0,
      warning: 0,
      error: 0,
      critical: 0,
    };
    let resolved = 0;
    let pending = 0;
    for (const r of scoped) {
      bySeverity[r.severity] = (bySeverity[r.severity] || 0) + 1;
      if (r.finalStatus === 'resolved') resolved += 1;
      else if (r.severity !== 'info') pending += 1;
    }
    const totalOccurrences = scoped.reduce((acc, r) => acc + (r.occurrenceCount ?? 1), 0);
    return { total, bySeverity, resolved, pending, totalOccurrences, retention: this.getRetention() };
  }

  // Fase 61: «viejo» = sin verse hace más de 7 días (lastSeenAt, o
  // updatedAt/timestamp si falta). Hoy y recientes nunca se tocan.
  static readonly OLD_INCIDENT_DAYS = 7;

  private oldIncidents(ownerUid: string, nowMs: number): IntelligenceIncidentRecord[] {
    const cutoff = nowMs - IntelligenceLogCenter.OLD_INCIDENT_DAYS * 24 * 60 * 60 * 1000;
    return this.records.filter((r) => {
      if (!this.matchesOwner(r, ownerUid)) return false;
      const seen = Date.parse(r.lastSeenAt || r.updatedAt || r.timestamp);
      return Number.isFinite(seen) && seen < cutoff;
    });
  }

  oldIncidentsPreview(ownerUid: string, nowMs = Date.now()) {
    const total = this.records.filter((r) => this.matchesOwner(r, ownerUid)).length;
    const oldCount = this.oldIncidents(ownerUid, nowMs).length;
    return {
      oldCount,
      total,
      kept: total - oldCount,
      criterion: `viejo = sin verse hace más de ${IntelligenceLogCenter.OLD_INCIDENT_DAYS} días; hoy y recientes no se tocan`,
      cutoff: new Date(
        nowMs - IntelligenceLogCenter.OLD_INCIDENT_DAYS * 24 * 60 * 60 * 1000
      ).toISOString(),
    };
  }

  clearOldIncidents(ownerUid: string, nowMs = Date.now()) {
    const old = this.oldIncidents(ownerUid, nowMs);
    if (old.length === 0) return { deleted: 0, backupFile: null as string | null };
    // Respaldo/exportación previa: si no se puede respaldar, no se borra.
    const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupFile = `intelligence-logs-viejos-${stamp}.json`;
    atomicWriteJson(path.join(path.dirname(this.jsonPath), 'backups', backupFile), {
      generatedAt: new Date(nowMs).toISOString(),
      criterion: this.oldIncidentsPreview(ownerUid, nowMs).criterion,
      totalRecords: old.length,
      sanitized: true,
      records: sanitizeForExport(old),
    });
    const oldIds = new Set(old.map((r) => r.id));
    this.records = this.records.filter((r) => !oldIds.has(r.id));
    this.persist();
    return { deleted: old.length, backupFile };
  }

  clearNonCriticalInfo(): number {
    const before = this.records.length;
    this.records = this.records.filter((r) => r.severity !== 'info');
    this.persist();
    return before - this.records.length;
  }

  exportReport(
    format: 'json' | 'jsonl' | 'markdown' | 'html',
    query: IntelligenceFilterQuery & { incidentId?: string } = {}
  ): { filename: string; mimeType: string; content: string } {
    const targetRecords = query.incidentId
      ? (() => {
          const single = this.getIncidentForOwner(query.incidentId, query.ownerUid);
          return single ? [sanitizeForExport(single)] : [];
        })()
      : this.listIncidents(query);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const scopeTag = query.incidentId ? query.incidentId : `session-${stamp}`;

    if (format === 'json') {
      return {
        filename: `minato-diagnostics-${scopeTag}.json`,
        mimeType: 'application/json; charset=utf-8',
        content: JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            totalRecords: targetRecords.length,
            sanitized: true,
            records: targetRecords,
          },
          null,
          2
        ),
      };
    }

    if (format === 'jsonl') {
      return {
        filename: `minato-diagnostics-${scopeTag}.jsonl`,
        mimeType: 'application/x-ndjson; charset=utf-8',
        content: targetRecords.map((r) => JSON.stringify(r)).join('\n'),
      };
    }

    if (format === 'markdown') {
      const mdLines: string[] = [
        `# MINATO SYSTEM INTELLIGENCE — Informe de Diagnóstico`,
        ``,
        `- **Fecha de generación**: ${new Date().toISOString()}`,
        `- **Registros incluidos**: ${targetRecords.length}`,
        `- **Sanitización**: Secretos, API Keys y tokens redactados automáticamente`,
        ``,
      ];

      for (const r of targetRecords) {
        mdLines.push(
          `## [${r.severity.toUpperCase()}] ${r.id} · ${r.errorType}`,
          `- **Fecha y hora**: ${r.timestamp}`,
          `- **Agente**: ${r.agentName} | **Origen**: ${r.origin}`,
          `- **Proveedor / Modelo**: ${r.providerName} / ${r.modelId}`,
          `- **Operación**: ${r.operation}`,
          `- **Componente / Archivo**: \`${r.componentOrFile}\``,
          `- **Estado final**: \`${r.finalStatus}\` | **Duración**: ${r.durationMs} ms`,
          ``,
          `### Mensaje técnico original`,
          `\`\`\`text`,
          r.originalTechnicalMessage,
          `\`\`\``,
          ``,
          `- **Causa probable**: ${r.probableCause || '-'}`,
          `- **Diagnóstico**: ${r.diagnosis || '-'}`,
          `- **Solución propuesta**: ${r.proposedSolution || '-'}`
        );

        if (r.consultedModels.length > 0) {
          mdLines.push(``, `### Modelos consultados`);
          for (const m of r.consultedModels) {
            mdLines.push(
              `- **${m.providerName}/${m.modelId}** (${m.role}, riesgo ${m.riskScore}/10, ok=${m.ok}): ${m.summary || m.error || '-'}`
            );
          }
        }
        if (r.executedChanges.length > 0) {
          mdLines.push(``, `### Cambios ejecutados`);
          for (const c of r.executedChanges) {
            mdLines.push(`- \`${c.action}\` en \`${c.path}\`: ${c.summary}`);
          }
        }
        if (r.testResults) {
          mdLines.push(
            ``,
            `### Verificación y pruebas`,
            `- **Aprobado**: ${r.testResults.passed} | **Pruebas ejecutadas**: ${r.testResults.testsExecuted} | **Regresiones**: ${r.testResults.regressionsDetected} | **Rollback**: ${r.testResults.rolledBack}`,
            `- **Detalle**: ${r.testResults.details}`
          );
        }
        mdLines.push(``, `---`, ``);
      }

      return {
        filename: `minato-diagnostics-${scopeTag}.md`,
        mimeType: 'text/markdown; charset=utf-8',
        content: mdLines.join('\n'),
      };
    }

    // HTML format (escaped safely)
    const rowsHtml = targetRecords
      .map(
        (r) => `
      <section class="card sev-${escapeHtml(r.severity)}">
        <header>
          <span class="badge">${escapeHtml(r.severity.toUpperCase())}</span>
          <strong>${escapeHtml(r.id)}</strong>
          <span>${escapeHtml(r.errorType)}</span>
          <span class="status">${escapeHtml(r.finalStatus)}</span>
          <span class="time">${escapeHtml(r.timestamp)} · ${r.durationMs} ms</span>
        </header>
        <div class="meta">
          <div><b>Agente:</b> ${escapeHtml(r.agentName)} (${escapeHtml(r.origin)})</div>
          <div><b>Proveedor / Modelo:</b> ${escapeHtml(r.providerName)} / ${escapeHtml(r.modelId)}</div>
          <div><b>Operación:</b> ${escapeHtml(r.operation)}</div>
          <div><b>Archivo / Componente:</b> <code>${escapeHtml(r.componentOrFile)}</code></div>
        </div>
        <pre>${escapeHtml(r.originalTechnicalMessage)}</pre>
        <p><b>Causa probable:</b> ${escapeHtml(r.probableCause)}</p>
        <p><b>Diagnóstico:</b> ${escapeHtml(r.diagnosis || '-')}</p>
        <p><b>Solución propuesta:</b> ${escapeHtml(r.proposedSolution || '-')}</p>
        ${
          r.testResults
            ? `<p><b>Verificación:</b> passed=${r.testResults.passed}, rolledBack=${r.testResults.rolledBack} — ${escapeHtml(r.testResults.details)}</p>`
            : ''
        }
      </section>`
      )
      .join('\n');

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>MINATO SYSTEM INTELLIGENCE — Informe ${escapeHtml(scopeTag)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background:#090c14; color:#e2e8f0; margin:0; padding:24px; line-height:1.5; }
    h1 { margin:0 0 8px; font-size:20px; color:#f8fafc; }
    .sub { color:#94a3b8; font-size:13px; margin-bottom:20px; }
    .card { background:#111827; border:1px solid #1e293b; border-left:4px solid #38bdf8; border-radius:8px; padding:16px; margin-bottom:16px; }
    .sev-critical, .sev-error { border-left-color:#f43f5e; }
    .sev-warning { border-left-color:#f59e0b; }
    header { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:10px; font-size:13px; }
    .badge { background:#1e293b; padding:2px 8px; border-radius:4px; font-weight:700; font-size:11px; }
    .status { color:#34d399; font-family:monospace; }
    .time { color:#94a3b8; margin-left:auto; font-family:monospace; font-size:12px; }
    .meta { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:6px; font-size:12px; color:#cbd5e1; margin-bottom:10px; }
    pre { background:#020617; border:1px solid #1e293b; padding:10px; border-radius:6px; overflow:auto; font-size:12px; color:#fca5a5; white-space:pre-wrap; }
    code { font-family:monospace; color:#7dd3fc; }
  </style>
</head>
<body>
  <h1>MINATO SYSTEM INTELLIGENCE — Informe de Diagnóstico</h1>
  <div class="sub">Generado: ${escapeHtml(new Date().toISOString())} · Incidentes: ${targetRecords.length} · Datos sensibles redactados automáticamente</div>
  ${rowsHtml || '<p>No se encontraron incidentes para los filtros seleccionados.</p>'}
</body>
</html>`;

    return {
      filename: `minato-diagnostics-${scopeTag}.html`,
      mimeType: 'text/html; charset=utf-8',
      content: html,
    };
  }

  buildGeminiDiagnosticPackage(context: {
    ownerUid?: string;
    activeProjectPath: string;
    availableProviders: string[];
    attributions?: Array<{ path: string; status: string; summary: string }>;
    incidentId?: string;
    checkpoints?: Array<{
      id: string;
      runId: string;
      status: string;
      currentRound: number;
      maxRounds: number;
      cancelledByUser: boolean;
    }>;
    toolchains?: Array<{
      language: string;
      toolName: string;
      installed: boolean;
      version?: string;
    }>;
  }): GeminiDiagnosticPackage {
    const records = context.incidentId
      ? (() => {
          const single = this.getIncidentForOwner(context.incidentId, context.ownerUid);
          return single ? [single] : [];
        })()
      : this.listIncidents({ ownerUid: context.ownerUid, limit: 40 });

    const scopedTotal =
      context.ownerUid && context.ownerUid !== '*'
        ? this.records.filter((r) => this.matchesOwner(r, context.ownerUid)).length
        : this.records.length;

    const allJsonStr = JSON.stringify(records);
    const redactedCount = (redactSecrets(allJsonStr).match(/\[REDACTED\]/g) || []).length;

    const components = Array.from(
      new Set(
        records
          .map((r) => r.componentOrFile)
          .filter((c) => c && c !== 'system')
      )
    );

    const unresolved = records.filter(
      (r) => r.finalStatus !== 'resolved' && r.severity !== 'info'
    );

    const testsExecuted = records
      .filter((r) => r.testResults !== null)
      .map((r) => ({
        incidentId: r.id,
        passed: Boolean(r.testResults?.passed),
        testsExecuted: Boolean(r.testResults?.testsExecuted),
        details: redactSecrets(r.testResults?.details || ''),
      }));

    const pkg: GeminiDiagnosticPackage = {
      generatedAt: new Date().toISOString(),
      studioVersion: '3.2.0',
      sanitized: true,
      redactedSecretCount: redactedCount,
      architectureSummary: {
        activeProjectPath: context.activeProjectPath || '(sin proyecto activo)',
        availableProviders: context.availableProviders,
        totalIncidents: scopedTotal,
        unresolvedIncidents: unresolved.length,
      },
      affectedComponents: components,
      modifiedFilesSummary: (context.attributions || []).slice(0, 30),
      errorsDetected: records.slice(0, 25).map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        agentName: r.agentName,
        providerName: r.providerName,
        modelId: r.modelId,
        errorType: r.errorType,
        severity: r.severity,
        origin: r.origin,
        message: redactSecrets(r.originalTechnicalMessage),
        diagnosis: redactSecrets(r.diagnosis || r.probableCause),
        finalStatus: r.finalStatus,
      })),
      testsExecuted,
      pendingIssues: unresolved.map(
        (r) =>
          `[${r.severity}] ${r.id} (${r.componentOrFile}): ${redactSecrets(r.probableCause || r.originalTechnicalMessage).slice(0, 180)}`
      ),
      checkpointsSummary: context.checkpoints?.slice(0, 15).map((cp) => ({
        id: cp.id,
        runId: cp.runId,
        status: cp.status,
        currentRound: cp.currentRound,
        maxRounds: cp.maxRounds,
        cancelledByUser: cp.cancelledByUser,
      })),
      toolchainsSummary: context.toolchains?.map((tc) => ({
        language: tc.language,
        toolName: tc.toolName,
        installed: tc.installed,
        version: tc.version,
      })),
      continuationInstructions:
        unresolved.length > 0
          ? `Analiza los ${unresolved.length} incidente(s) pendiente(s) en 'errorsDetected' y 'pendingIssues', priorizando los componentes afectados (${components.slice(0, 6).join(', ') || 'plataforma general'}). Verifica los resultados reales en 'testsExecuted' antes de proponer cambios.`
          : 'No hay incidentes críticos pendientes. Usa este resumen como contexto técnico verificado para continuar la evolución del proyecto.',
    };

    return sanitizeForExport(pkg);
  }
}
