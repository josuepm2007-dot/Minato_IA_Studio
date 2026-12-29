import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildDefaultBudgetForRole,
  buildPermissionsForRole,
  createInitialEngineeringAgents,
  enrichAgentProfile,
  SPECIALIZED_AGENT_CATALOG,
} from './engineering/agents/catalog.ts';
import { rankMemoryItems, resolveMemoryTier, type RankedMemoryResult } from './memoryEngine.ts';
import type {
  AgentProfile,
  GlobalSession,
  MediaAsset,
  MemoryItem,
  MemoryScope,
  MemoryTier,
  ProjectResearchItem,
  RepoSource,
  StoredDocumentItem,
  StudioSettings,
  TaskRecord,
} from './types.ts';

export function resolveStudioDataRoot(customBaseDir?: string): string {
  const envDir = customBaseDir?.trim() || process.env.MINATO_DATA_DIR?.trim();
  const base = envDir
    ? path.resolve(envDir)
    : (() => {
        const home = os.homedir();
        if (home && home !== '/' && fs.existsSync(home)) {
          return path.join(home, '.minato');
        }
        return '/tmp';
      })();
  const studioDir = path.join(base, 'minato-studio-3');
  try {
    fs.mkdirSync(studioDir, { recursive: true });
    return studioDir;
  } catch {
    const fallback = path.join('/tmp', 'minato-studio-3');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

export const STUDIO_DATA_ROOT = resolveStudioDataRoot();
export const MEDIA_ASSETS_DIR = path.join(STUDIO_DATA_ROOT, 'media-assets');
// Fase 20: tope visible de la galería de imágenes (global, todos los dueños).
export const MEDIA_GALLERY_MAX = 150;
// Fase 21: topes visibles de la biblioteca de documentos (global, todos
// los dueños, como la galería de imágenes). Antes eran silenciosos.
export const DOCUMENTS_MAX = 180;
// Fase 23: tope visible de tareas guardadas (global, todos los dueños).
// Debe coincidir con TASKS_MAX en src/utils/taskStatus.ts (test lo fija).
export const TASKS_MAX = 200;
export const DOCUMENT_VERSIONS_MAX = 40;

export function documentTextStatus(doc: {
  extractedText?: string;
  truncated?: boolean;
}): 'ok' | 'sin-texto' | 'truncado' {
  if (!doc.extractedText?.trim()) return 'sin-texto';
  if (doc.truncated) return 'truncado';
  return 'ok';
}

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
    const raw = fs.readFileSync(targetPath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function createDefaultAgents(): AgentProfile[] {
  return createInitialEngineeringAgents();
}

function normalizeUid(ownerUid?: string): string {
  const clean = ownerUid?.trim();
  return clean || 'local';
}

function matchesOwner(itemUid: string | undefined, ownerUid?: string): boolean {
  if (ownerUid === '*') return true;
  return normalizeUid(itemUid) === normalizeUid(ownerUid);
}

const DEFAULT_SETTINGS: StudioSettings = {
  freeModeOnly: true,
  defaultMaxRounds: 2,
  defaultMaxConcurrentAgents: 12,
  defaultAgentTimeoutSec: 110,
  maxCallsPerRun: 120,
  favoriteModels: [],
  researchModeDefault: 'auto',
  autoSaveEnabled: true,
  autoSaveDelayMs: 1200,
};

export class StudioStore {
  private dataRoot: string;
  private mediaAssetsDir: string;
  private documentOriginalsDir: string;
  private pendingEvictedDocuments: StoredDocumentItem[] = [];
  private agentsPath: string;
  private userAgentsPath: string;
  private deletedAgentsPath: string;
  /** Fase 17: tumbas de agentes eliminados (integrados no reaparecen). */
  private deletedAgents: Record<string, string[]>;
  private sessionsPath: string;
  private memoryPath: string;
  private tasksPath: string;
  private tasksMetaPath: string;
  private tasksEvictedTotal = 0;
  private tasksLastEvictedTitle = '';
  private mediaPath: string;
  private docsPath: string;
  private reposPath: string;
  private settingsPath: string;
  private userSettingsPath: string;
  private projectResearchPath: string;

  private agents: AgentProfile[];
  private userAgents: Record<string, AgentProfile[]>;
  private sessions: GlobalSession[];
  private memory: MemoryItem[];
  private tasks: TaskRecord[];
  private media: MediaAsset[];
  private documents: StoredDocumentItem[];
  private repos: RepoSource[];
  private settings: StudioSettings;
  private userSettings: Record<string, StudioSettings>;
  private projectResearch: ProjectResearchItem[];

  constructor(customBaseDir?: string) {
    this.dataRoot = resolveStudioDataRoot(customBaseDir);
    this.mediaAssetsDir = path.join(this.dataRoot, 'media-assets');
    this.documentOriginalsDir = path.join(this.dataRoot, 'document-originals');
    this.agentsPath = path.join(this.dataRoot, 'agents.json');
    this.userAgentsPath = path.join(this.dataRoot, 'user-agents.json');
    this.deletedAgentsPath = path.join(this.dataRoot, 'deleted-agents.json');
    this.deletedAgents = readJsonFile<Record<string, string[]>>(this.deletedAgentsPath, {});
    this.sessionsPath = path.join(this.dataRoot, 'global-sessions.json');
    this.memoryPath = path.join(this.dataRoot, 'memory.json');
    this.tasksPath = path.join(this.dataRoot, 'tasks.json');
    this.tasksMetaPath = path.join(this.dataRoot, 'tasks-meta.json');
    const tasksMeta = readJsonFile<{ evictedTotal?: number; lastEvictedTitle?: string }>(this.tasksMetaPath, {});
    this.tasksEvictedTotal = Number(tasksMeta.evictedTotal) || 0;
    this.tasksLastEvictedTitle = String(tasksMeta.lastEvictedTitle || '');
    this.mediaPath = path.join(this.dataRoot, 'media.json');
    this.docsPath = path.join(this.dataRoot, 'documents.json');
    this.reposPath = path.join(this.dataRoot, 'repos.json');
    this.settingsPath = path.join(this.dataRoot, 'settings.json');
    this.userSettingsPath = path.join(this.dataRoot, 'user-settings.json');
    this.projectResearchPath = path.join(this.dataRoot, 'project-research.json');
    fs.mkdirSync(this.mediaAssetsDir, { recursive: true });
    fs.mkdirSync(this.documentOriginalsDir, { recursive: true });
    const loadedAgents = readJsonFile<AgentProfile[]>(this.agentsPath, []);
    if (loadedAgents.length > 0) {
      const existingIds = new Set(loadedAgents.map((a) => a.id));
      const tombstonedLocal = new Set(this.deletedAgents['local'] || []);
      const missingCatalog = SPECIALIZED_AGENT_CATALOG
        .filter((def) => !existingIds.has(def.id) && !tombstonedLocal.has(def.id))
        .map((def) => enrichAgentProfile({
          id: def.id,
          name: def.name,
          description: def.description,
          role: def.baseRole,
          specializedRole: def.specializedRole,
          domain: def.domain,
          specialty: def.specialty,
          providerName: '',
          modelId: '',
          systemInstructions: def.systemInstructions,
          allowedTools: [...def.allowedTools],
          canWriteFiles: def.permissions.canWriteWorkspace,
          permissions: { ...def.permissions },
          restrictions: [...def.restrictions],
          budget: { ...def.budget },
          color: def.color,
          enabled: def.enabledByDefault,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }));
      let migratedCatalog = false;
      const catalogIdSet = new Set(SPECIALIZED_AGENT_CATALOG.map((d) => d.id));
      const normalizedLoaded = loadedAgents.map((rawAgent) => {
        const enriched = enrichAgentProfile(rawAgent);
        // Unlock the 24 built-in specialists that were seeded disabled by default when untouched by user
        if (
          catalogIdSet.has(enriched.id) &&
          !enriched.enabled &&
          enriched.createdAt === enriched.updatedAt
        ) {
          migratedCatalog = true;
          return { ...enriched, enabled: true };
        }
        return enriched;
      });
      this.agents = [...normalizedLoaded.filter((a) => !tombstonedLocal.has(a.id)), ...missingCatalog];
      if (missingCatalog.length > 0 || migratedCatalog) {
        atomicWriteJson(this.agentsPath, this.agents);
      }
    } else {
      const tombstonedLocal = new Set(this.deletedAgents['local'] || []);
      this.agents = createDefaultAgents().filter((a) => !tombstonedLocal.has(a.id));
      atomicWriteJson(this.agentsPath, this.agents);
    }

    this.userAgents = readJsonFile<Record<string, AgentProfile[]>>(this.userAgentsPath, {});
    this.sessions = readJsonFile<GlobalSession[]>(this.sessionsPath, []);
    this.memory = readJsonFile<MemoryItem[]>(this.memoryPath, []);
    // Fase 23: al reiniciar no hay motor detrás de ninguna tarea activa o
    // pausada; quedan «requiere intervención» (interrumpidas), no
    // fantasma en curso ni pausada sin trabajo. Se persiste el cambio.
    let tasksInterruptedOnLoad = false;
    this.tasks = readJsonFile<TaskRecord[]>(this.tasksPath, []).map((t) => {
      if (
        t.status === 'running' ||
        t.status === 'queued' ||
        t.status === 'pending' ||
        t.status === 'planned' ||
        t.status === 'paused'
      ) {
        tasksInterruptedOnLoad = true;
        return {
          ...t,
          status: 'needs_intervention' as const,
          finishedAt: new Date().toISOString(),
          error: 'Interrumpida al reiniciar el servidor: no hay ejecución viva detrás.',
          meta: { ...(t.meta || {}), interrupted: true },
        };
      }
      return t;
    });
    if (tasksInterruptedOnLoad) {
      atomicWriteJson(this.tasksPath, this.tasks);
    }
    this.media = readJsonFile<MediaAsset[]>(this.mediaPath, []);
    this.documents = readJsonFile<StoredDocumentItem[]>(this.docsPath, []);
    this.repos = readJsonFile<RepoSource[]>(this.reposPath, []);
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...readJsonFile<Partial<StudioSettings>>(this.settingsPath, {}),
    };
    this.userSettings = readJsonFile<Record<string, StudioSettings>>(this.userSettingsPath, {});
    this.projectResearch = readJsonFile<ProjectResearchItem[]>(this.projectResearchPath, []);
  }

  getDataRoot(): string {
    return this.dataRoot;
  }

  private clampSettings(raw: StudioSettings, uid: string): StudioSettings {
    const num = (val: unknown, fallback: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? n : fallback;
    };
    return {
      ...raw,
      ownerUid: uid,
      defaultMaxRounds: Math.max(
        1,
        Math.min(5, Math.round(num(raw.defaultMaxRounds, DEFAULT_SETTINGS.defaultMaxRounds)))
      ),
      defaultMaxConcurrentAgents: Math.max(
        1,
        Math.min(
          32,
          Math.round(
            num(raw.defaultMaxConcurrentAgents, DEFAULT_SETTINGS.defaultMaxConcurrentAgents)
          )
        )
      ),
      defaultAgentTimeoutSec: Math.max(
        15,
        Math.min(
          180,
          Math.round(num(raw.defaultAgentTimeoutSec, DEFAULT_SETTINGS.defaultAgentTimeoutSec))
        )
      ),
      maxCallsPerRun: Math.max(
        2,
        Math.min(250, Math.round(num(raw.maxCallsPerRun, DEFAULT_SETTINGS.maxCallsPerRun)))
      ),
      autoSaveDelayMs: Math.max(
        1000,
        Math.min(
          30000,
          Math.round(num(raw.autoSaveDelayMs, DEFAULT_SETTINGS.autoSaveDelayMs ?? 1200))
        )
      ),
      favoriteModels: Array.isArray(raw.favoriteModels)
        ? Array.from(new Set(raw.favoriteModels.map((m) => String(m).trim()).filter(Boolean)))
        : [],
    };
  }

  // --- Settings ---
  getSettings(ownerUid?: string): StudioSettings {
    const uid = normalizeUid(ownerUid);
    if (uid === 'local') {
      return this.clampSettings({ ...DEFAULT_SETTINGS, ...this.settings }, 'local');
    }
    const existing = this.userSettings[uid];
    if (!existing) {
      return this.clampSettings({ ...DEFAULT_SETTINGS }, uid);
    }
    return this.clampSettings({ ...DEFAULT_SETTINGS, ...existing }, uid);
  }

  updateSettings(patch: Partial<StudioSettings>, ownerUid?: string): StudioSettings {
    const uid = normalizeUid(ownerUid);
    const current = this.getSettings(uid);
    const next = this.clampSettings(
      {
        ...current,
        ...patch,
      },
      uid
    );
    if (uid === 'local') {
      this.settings = next;
      atomicWriteJson(this.settingsPath, this.settings);
    } else {
      this.userSettings[uid] = next;
      atomicWriteJson(this.userSettingsPath, this.userSettings);
    }
    return this.getSettings(uid);
  }

  toggleFavoriteModel(modelKey: string, ownerUid?: string): StudioSettings {
    const clean = String(modelKey || '').trim();
    if (!clean) return this.getSettings(ownerUid);
    const current = new Set(this.getSettings(ownerUid).favoriteModels || []);
    if (current.has(clean)) {
      current.delete(clean);
    } else {
      current.add(clean);
    }
    return this.updateSettings({ favoriteModels: Array.from(current) }, ownerUid);
  }

  // --- Agents ---
  listAgents(ownerUid?: string): AgentProfile[] {
    const uid = normalizeUid(ownerUid);
    const tombstoned = new Set(this.deletedAgents[uid] || []);
    if (uid === 'local') {
      return this.agents.filter((a) => !tombstoned.has(a.id));
    }
    const overrides = this.userAgents[uid] || [];
    const byId = new Map<string, AgentProfile>();
    for (const a of this.agents) {
      byId.set(a.id, a);
    }
    for (const ua of overrides) {
      byId.set(ua.id, ua);
    }
    return Array.from(byId.values()).filter((a) => !tombstoned.has(a.id));
  }

  getAgent(id: string, ownerUid?: string): AgentProfile | undefined {
    return this.listAgents(ownerUid).find((a) => a.id === id);
  }

  upsertAgent(
    input: Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    ownerUid?: string
  ): AgentProfile {
    const uid = normalizeUid(ownerUid);
    if (input.id && (this.deletedAgents[uid] || []).includes(input.id)) {
      this.deletedAgents[uid] = (this.deletedAgents[uid] || []).filter((x) => x !== input.id);
      atomicWriteJson(this.deletedAgentsPath, this.deletedAgents);
    }
    const now = new Date().toISOString();
    const rolePermissions = buildPermissionsForRole(input.role, input.specializedRole);
    const enforcedCanWrite =
      input.role === 'researcher' || input.role === 'auditor'
        ? false
        : Boolean(input.canWriteFiles);

    if (uid !== 'local') {
      const list = this.userAgents[uid] ? [...this.userAgents[uid]] : [];
      const existingIdx = input.id ? list.findIndex((a) => a.id === input.id) : -1;
      const baseCatalog = input.id ? this.agents.find((a) => a.id === input.id) : undefined;
      if (existingIdx >= 0) {
        const prev = enrichAgentProfile(list[existingIdx]);
        const updated = enrichAgentProfile({
          ...prev,
          ...input,
          id: prev.id,
          canWriteFiles: enforcedCanWrite,
          permissions: {
            ...(input.permissions || prev.permissions || rolePermissions),
            canWriteWorkspace: enforcedCanWrite,
          },
          budget: input.budget || prev.budget || buildDefaultBudgetForRole(input.role),
          updatedAt: now,
        });
        list[existingIdx] = updated;
        this.userAgents[uid] = list;
        atomicWriteJson(this.userAgentsPath, this.userAgents);
        return updated;
      }
      const created = enrichAgentProfile({
        ...(baseCatalog || {}),
        ...input,
        id: input.id?.trim() || `agent-${crypto.randomUUID().slice(0, 8)}`,
        canWriteFiles: enforcedCanWrite,
        permissions: {
          ...(input.permissions || baseCatalog?.permissions || rolePermissions),
          canWriteWorkspace: enforcedCanWrite,
        },
        budget:
          input.budget || baseCatalog?.budget || buildDefaultBudgetForRole(input.role),
        createdAt: baseCatalog?.createdAt || now,
        updatedAt: now,
      });
      list.push(created);
      this.userAgents[uid] = list;
      atomicWriteJson(this.userAgentsPath, this.userAgents);
      return created;
    }

    const existingIdx = input.id
      ? this.agents.findIndex((a) => a.id === input.id)
      : -1;
    if (existingIdx >= 0) {
      const prev = enrichAgentProfile(this.agents[existingIdx]);
      const updated = enrichAgentProfile({
        ...prev,
        ...input,
        id: prev.id,
        canWriteFiles: enforcedCanWrite,
        permissions: {
          ...(input.permissions || prev.permissions || rolePermissions),
          canWriteWorkspace: enforcedCanWrite,
        },
        budget: input.budget || prev.budget || buildDefaultBudgetForRole(input.role),
        updatedAt: now,
      });
      this.agents[existingIdx] = updated;
      atomicWriteJson(this.agentsPath, this.agents);
      return updated;
    }
    const created = enrichAgentProfile({
      ...input,
      id: input.id?.trim() || `agent-${crypto.randomUUID().slice(0, 8)}`,
      canWriteFiles: enforcedCanWrite,
      permissions: {
        ...(input.permissions || rolePermissions),
        canWriteWorkspace: enforcedCanWrite,
      },
      budget: input.budget || buildDefaultBudgetForRole(input.role),
      createdAt: now,
      updatedAt: now,
    });
    this.agents.push(created);
    atomicWriteJson(this.agentsPath, this.agents);
    return created;
  }

  recordAgentExecutionMetric(
    agentId: string,
    stats: { ok: boolean; durationMs: number; tokensUsed: number; taskSummary?: string }
  ): AgentProfile | null {
    const idx = this.agents.findIndex((a) => a.id === agentId);
    if (idx < 0) return null;
    const current = enrichAgentProfile(this.agents[idx]);
    const prev = current.metrics || {
      totalRuns: 0,
      completedRuns: 0,
      failedRuns: 0,
      avgDurationMs: 0,
      totalTokens: 0,
    };
    const nextTotal = prev.totalRuns + 1;
    const nextAvg = Math.round(
      (prev.avgDurationMs * prev.totalRuns + Math.max(0, stats.durationMs)) / nextTotal
    );
    const updated: AgentProfile = {
      ...current,
      metrics: {
        totalRuns: nextTotal,
        completedRuns: prev.completedRuns + (stats.ok ? 1 : 0),
        failedRuns: prev.failedRuns + (stats.ok ? 0 : 1),
        avgDurationMs: nextAvg,
        totalTokens: prev.totalTokens + Math.max(0, stats.tokensUsed),
        lastRunAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString(),
    };
    this.agents[idx] = updated;
    atomicWriteJson(this.agentsPath, this.agents);
    return updated;
  }

  deleteAgent(id: string, ownerUid?: string): boolean {
    const uid = normalizeUid(ownerUid);
    // Fase 17: eliminar deja tumba persistente; un integrado eliminado
    // no reaparece al reiniciar ni por la fusión del catálogo.
    const exists = this.listAgents(ownerUid).some((a) => a.id === id);
    if (!exists) return false;
    const tombstones = new Set(this.deletedAgents[uid] || []);
    tombstones.add(id);
    this.deletedAgents[uid] = Array.from(tombstones);
    atomicWriteJson(this.deletedAgentsPath, this.deletedAgents);
    if (uid !== 'local') {
      const list = this.userAgents[uid] || [];
      const next = list.filter((a) => a.id !== id);
      if (next.length !== list.length) {
        this.userAgents[uid] = next;
        atomicWriteJson(this.userAgentsPath, this.userAgents);
      }
      return true;
    }
    this.agents = this.agents.filter((a) => a.id !== id);
    atomicWriteJson(this.agentsPath, this.agents);
    return true;
  }

  // --- Global Sessions ---
  listGlobalSessions(ownerUid?: string): GlobalSession[] {
    return this.sessions
      .filter((s) => matchesOwner(s.ownerUid, ownerUid))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getGlobalSession(id: string, ownerUid?: string): GlobalSession | undefined {
    const found = this.sessions.find((s) => s.id === id);
    if (!found) return undefined;
    if (ownerUid !== undefined && !matchesOwner(found.ownerUid, ownerUid)) {
      return undefined;
    }
    return found;
  }

  upsertGlobalSession(
    input: Partial<GlobalSession> & { id?: string; title?: string }
  ): GlobalSession {
    const now = new Date().toISOString();
    const targetUid = normalizeUid(input.ownerUid);
    const existing = input.id
      ? this.sessions.find(
          (s) => s.id === input.id && matchesOwner(s.ownerUid, targetUid)
        )
      : undefined;
    if (existing) {
      Object.assign(existing, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.projectId !== undefined ? { projectId: input.projectId || undefined } : {}),
        ...(input.projectName !== undefined
          ? { projectName: input.projectName || undefined }
          : {}),
        ...(input.projectPath !== undefined
          ? { projectPath: input.projectPath }
          : {}),
        ...(input.projectBindingMode !== undefined
          ? { projectBindingMode: input.projectBindingMode }
          : {}),
        ...(input.runMode !== undefined ? { runMode: input.runMode } : {}),
        ...(input.contextResetAt !== undefined
          ? { contextResetAt: input.contextResetAt }
          : {}),
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.maxRounds !== undefined ? { maxRounds: input.maxRounds } : {}),
        ...(input.freeModeOnly !== undefined
          ? { freeModeOnly: input.freeModeOnly }
          : {}),
        ...(input.selectedAgentIds !== undefined
          ? { selectedAgentIds: input.selectedAgentIds }
          : {}),
        ...(input.runs !== undefined ? { runs: input.runs } : {}),
        ownerUid: existing.ownerUid || targetUid,
        updatedAt: now,
      });
      atomicWriteJson(this.sessionsPath, this.sessions.slice(0, 60));
      return existing;
    }

    const inferredBinding =
      input.projectBindingMode ||
      (input.projectId || input.projectPath ? 'update_project' : 'unselected');

    const created: GlobalSession = {
      id: input.id?.trim() || `gsess-${crypto.randomUUID().slice(0, 8)}`,
      ownerUid: targetUid,
      title: input.title?.trim() || 'Sesión Global',
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.projectName ? { projectName: input.projectName } : {}),
      projectPath: input.projectPath || '',
      projectBindingMode: inferredBinding,
      ...(input.runMode ? { runMode: input.runMode } : {}),
      ...(input.contextResetAt ? { contextResetAt: input.contextResetAt } : {}),
      mode: input.mode || 'rounds',
      maxRounds: input.maxRounds || this.settings.defaultMaxRounds,
      freeModeOnly: input.freeModeOnly ?? this.settings.freeModeOnly,
      selectedAgentIds:
        input.selectedAgentIds && input.selectedAgentIds.length > 0
          ? input.selectedAgentIds
          : this.agents.filter((a) => a.enabled).map((a) => a.id),
      runs: input.runs || [],
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.unshift(created);
    this.sessions = this.sessions.slice(0, 60);
    atomicWriteJson(this.sessionsPath, this.sessions);
    return created;
  }

  saveGlobalSessionRun(
    sessionId: string,
    run: GlobalSession['runs'][number],
    ownerUid?: string
  ): void {
    const resolvedUid = normalizeUid(ownerUid);
    const runProjectId = (run.projectId || run.projectMeta?.projectId || '').trim();
    const runProjectName = (run.projectMeta?.name || '').trim();
    let sess = this.getGlobalSession(sessionId, resolvedUid);
    if (!sess) {
      sess = this.upsertGlobalSession({
        id: sessionId,
        ownerUid: resolvedUid,
        title: runProjectName
          ? `${runProjectName} · Chat Global`
          : run.instruction.slice(0, 48),
        projectId: runProjectId || undefined,
        projectName: runProjectName || undefined,
        projectPath: run.projectPath || '',
        projectBindingMode:
          run.operationIntent === 'new_project'
            ? 'new_project'
            : run.operationIntent === 'update_project'
              ? 'update_project'
              : runProjectId || run.projectPath
                ? 'update_project'
                : 'unselected',
        mode: run.mode,
        maxRounds: run.maxRounds,
        freeModeOnly: run.freeModeOnly,
      });
    } else {
      if (sess.projectId && runProjectId && sess.projectId !== runProjectId) {
        throw new Error(
          `Conflicto de aislamiento de sesión: la sesión "${sess.id}" está vinculada al proyecto "${sess.projectId}" y no puede almacenar una ejecución del proyecto "${runProjectId}".`
        );
      }
      if (!sess.projectId && runProjectId) {
        sess.projectId = runProjectId;
      }
      if (!sess.projectName && runProjectName) {
        sess.projectName = runProjectName;
      }
      if (!sess.projectPath && run.projectPath) {
        sess.projectPath = run.projectPath;
      }
      if (
        (!sess.projectBindingMode || sess.projectBindingMode === 'unselected') &&
        (runProjectId || run.projectPath)
      ) {
        sess.projectBindingMode =
          run.operationIntent === 'new_project' ? 'new_project' : 'update_project';
      }
    }
    const idx = sess.runs.findIndex((r) => r.id === run.id);
    if (idx >= 0) {
      sess.runs[idx] = run;
    } else {
      sess.runs.unshift(run);
      sess.runs = sess.runs.slice(0, 20);
    }
    sess.updatedAt = new Date().toISOString();
    atomicWriteJson(this.sessionsPath, this.sessions.slice(0, 60));
  }

  /**
   * Resets operational context for a single Global Chat session without deleting
   * any project, workspace files, versions, backups, or persistent history of other sessions.
   */
  resetGlobalSession(
    sessionId: string,
    ownerUid?: string
  ): {
    session: GlobalSession;
    sessions: GlobalSession[];
    clearedRuns: number;
    clearedPendingTasks: number;
  } {
    const resolvedUid = normalizeUid(ownerUid);
    const now = new Date().toISOString();
    let sess = sessionId ? this.getGlobalSession(sessionId, resolvedUid) : undefined;
    const clearedRuns = sess ? sess.runs.length : 0;

    if (sess) {
      sess.runs = [];
      sess.projectId = undefined;
      sess.projectName = undefined;
      sess.projectPath = '';
      sess.projectBindingMode = 'unselected';
      sess.contextResetAt = now;
      if (sess.title.includes('·')) {
        sess.title = 'Chat Global (Reiniciado)';
      }
      sess.updatedAt = now;
    } else {
      sess = this.upsertGlobalSession({
        id: sessionId || undefined,
        ownerUid: resolvedUid,
        title: 'Chat Global',
        projectPath: '',
        projectBindingMode: 'unselected',
        contextResetAt: now,
      });
    }

    let clearedPendingTasks = 0;
    let tasksChanged = false;
    for (let i = 0; i < this.tasks.length; i += 1) {
      const t = this.tasks[i];
      if (!matchesOwner(t.ownerUid, resolvedUid)) continue;
      if (String(t.meta?.sessionId || '') !== sess.id) continue;
      if (
        t.status === 'running' ||
        t.status === 'queued' ||
        t.status === 'pending' ||
        t.status === 'paused'
      ) {
        this.tasks[i] = {
          ...t,
          status: 'cancelled',
          progress: 100,
          finishedAt: now,
          error: 'Sesión reiniciada desde Reiniciar Chat Global.',
        };
        clearedPendingTasks += 1;
        tasksChanged = true;
      }
    }
    if (tasksChanged) {
      atomicWriteJson(this.tasksPath, this.tasks);
    }
    atomicWriteJson(this.sessionsPath, this.sessions.slice(0, 60));

    return {
      session: sess,
      sessions: this.listGlobalSessions(resolvedUid),
      clearedRuns,
      clearedPendingTasks,
    };
  }

  /**
   * Audits all global sessions for an owner to detect mixed project references or
   * stale bindings without modifying any project files or backups.
   */
  auditGlobalSessionIsolation(
    ownerUid?: string,
    knownProjects: Array<{ projectId: string; name: string; path: string }> = []
  ): {
    clean: boolean;
    totalSessions: number;
    issues: Array<{
      sessionId: string;
      sessionTitle: string;
      severity: 'warning' | 'critical';
      issue: string;
      distinctProjectPaths: string[];
      distinctProjectIds: string[];
    }>;
  } {
    const sessions = this.listGlobalSessions(ownerUid);
    const knownByPath = new Map(knownProjects.map((p) => [path.resolve(p.path), p]));
    const issues: Array<{
      sessionId: string;
      sessionTitle: string;
      severity: 'warning' | 'critical';
      issue: string;
      distinctProjectPaths: string[];
      distinctProjectIds: string[];
    }> = [];

    for (const s of sessions) {
      const paths = new Set<string>();
      const ids = new Set<string>();
      if (s.projectPath) paths.add(path.resolve(s.projectPath));
      if (s.projectId) ids.add(s.projectId);
      for (const r of s.runs) {
        if (r.projectPath) paths.add(path.resolve(r.projectPath));
        const rId = r.projectId || r.projectMeta?.projectId;
        if (rId) ids.add(rId);
      }
      if (paths.size > 1 || ids.size > 1) {
        issues.push({
          sessionId: s.id,
          sessionTitle: s.title,
          severity: 'critical',
          issue:
            'La sesión contiene ejecuciones o referencias mezcladas de múltiples proyectos.',
          distinctProjectPaths: Array.from(paths),
          distinctProjectIds: Array.from(ids),
        });
      } else if (s.projectPath && !s.projectId) {
        const match = knownByPath.get(path.resolve(s.projectPath));
        if (match) {
          issues.push({
            sessionId: s.id,
            sessionTitle: s.title,
            severity: 'warning',
            issue: `La sesión referencia la ruta de "${match.name}" (${match.projectId}) sin projectId explícito.`,
            distinctProjectPaths: Array.from(paths),
            distinctProjectIds: [match.projectId],
          });
        }
      }
    }

    return {
      clean: issues.length === 0,
      totalSessions: sessions.length,
      issues,
    };
  }

  deleteGlobalSession(id: string, ownerUid?: string): boolean {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter(
      (s) => !(s.id === id && (ownerUid === undefined || matchesOwner(s.ownerUid, ownerUid)))
    );
    if (this.sessions.length !== before) {
      atomicWriteJson(this.sessionsPath, this.sessions);
      return true;
    }
    return false;
  }

  // --- Shared Scoped Memory (3-tier + BM25 semantic ranking) ---
  listMemory(filter?: {
    scope?: MemoryScope;
    scopeId?: string;
    tier?: MemoryTier;
    q?: string;
    ownerUid?: string;
  }): MemoryItem[] {
    let list = this.memory
      .filter((m) => matchesOwner(m.ownerUid, filter?.ownerUid))
      .map((m) => ({
        ...m,
        tier: resolveMemoryTier(m.scope, m.tier),
      }));
    if (filter?.scope) {
      list = list.filter((m) => m.scope === filter.scope);
    }
    if (filter?.tier) {
      list = list.filter((m) => m.tier === filter.tier);
    }
    if (filter?.scopeId !== undefined && filter.scopeId !== '') {
      list = list.filter((m) => m.scopeId === filter.scopeId);
    }
    if (filter?.q) {
      const q = filter.q.toLowerCase();
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.content.toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return list.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  searchMemory(
    query: string,
    filter?: {
      scope?: MemoryScope;
      scopeId?: string;
      tier?: MemoryTier;
      limit?: number;
      ownerUid?: string;
    }
  ): RankedMemoryResult[] {
    const candidates = this.listMemory({
      scope: filter?.scope,
      scopeId: filter?.scopeId,
      tier: filter?.tier,
      ownerUid: filter?.ownerUid,
    });
    if (candidates.length === 0) return [];
    return rankMemoryItems(candidates, query, filter?.limit ?? 20);
  }

  selectScopedMemoryItems(options: {
    scopes?: MemoryScope[];
    projectPath?: string;
    conversationId?: string;
    agentId?: string;
    query?: string;
    limit?: number;
    ownerUid?: string;
  }): MemoryItem[] {
    const allowedScopes = new Set<MemoryScope>(
      options.scopes && options.scopes.length > 0
        ? options.scopes
        : ['global', 'project']
    );
    const matches = this.memory.filter((m) => {
      if (!matchesOwner(m.ownerUid, options.ownerUid)) return false;
      if (!allowedScopes.has(m.scope)) return false;
      if (m.scope === 'global' || m.scope === 'long_term') return true;
      if (m.scope === 'project') {
        return Boolean(options.projectPath && m.scopeId === options.projectPath);
      }
      if (m.scope === 'conversation' || m.scope === 'short_term') {
        if (options.conversationId) return m.scopeId === options.conversationId;
        if (!options.projectPath) {
          return m.scope === 'short_term' && m.scopeId === 'global';
        }
        return (
          m.scope === 'short_term' &&
          (m.scopeId === options.projectPath || m.scopeId === 'global')
        );
      }
      if (m.scope === 'agent') {
        return Boolean(options.agentId && m.scopeId === options.agentId);
      }
      if (m.scope === 'task_history') {
        if (!options.projectPath) return m.scopeId === 'global';
        return m.scopeId === options.projectPath || m.scopeId === 'global';
      }
      return false;
    });

    if (matches.length === 0) return [];
    const maxItems = Math.max(1, Math.min(20, options.limit ?? 10));
    const ordered = options.query?.trim()
      ? rankMemoryItems(matches, options.query, maxItems * 2)
          .filter((r) => r.item.pinned || r.matchedTerms.length > 0 || r.score >= 0.75)
          .map((r) => r.item)
      : [...matches].sort(
          (a, b) =>
            Number(b.pinned) - Number(a.pinned) ||
            b.updatedAt.localeCompare(a.updatedAt)
        );

    const seen = new Set<string>();
    const deduped: MemoryItem[] = [];
    for (const item of ordered) {
      const sig = `${item.content || item.title}`
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
      if (!sig || seen.has(sig)) continue;
      seen.add(sig);
      deduped.push(item);
      if (deduped.length >= maxItems) break;
    }
    return deduped;
  }

  buildScopedMemoryContext(options: {
    scopes?: MemoryScope[];
    projectPath?: string;
    conversationId?: string;
    agentId?: string;
    query?: string;
    maxChars?: number;
    limit?: number;
    ownerUid?: string;
  }): string {
    const selected = this.selectScopedMemoryItems(options);
    if (selected.length === 0) return '';
    const maxChars = options.maxChars ?? 3600;
    const chunks: string[] = [];
    let used = 0;
    for (const item of selected) {
      const tier = resolveMemoryTier(item.scope, item.tier);
      const entry = `- [${item.scope.toUpperCase()} · ${tier}] ${item.title}: ${item.content}`;
      if (used + entry.length > maxChars) break;
      chunks.push(entry);
      used += entry.length;
    }
    return chunks.join('\n');
  }

  addMemory(
    input: Omit<MemoryItem, 'id' | 'createdAt' | 'updatedAt'>
  ): MemoryItem {
    const now = new Date().toISOString();
    const item: MemoryItem = {
      ...input,
      ownerUid: normalizeUid(input.ownerUid),
      tier: resolveMemoryTier(input.scope, input.tier),
      id: `mem-${crypto.randomUUID().slice(0, 10)}`,
      createdAt: now,
      updatedAt: now,
    };
    this.memory.unshift(item);
    this.memory = this.memory.slice(0, 400);
    atomicWriteJson(this.memoryPath, this.memory);
    return item;
  }

  updateMemory(
    id: string,
    patch: Partial<Pick<MemoryItem, 'title' | 'content' | 'tags' | 'pinned' | 'tier'>>,
    ownerUid?: string
  ): MemoryItem | null {
    const idx = this.memory.findIndex(
      (m) => m.id === id && (ownerUid === undefined || matchesOwner(m.ownerUid, ownerUid))
    );
    if (idx < 0) return null;
    this.memory[idx] = {
      ...this.memory[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(this.memoryPath, this.memory);
    return this.memory[idx];
  }

  deleteMemory(id: string, ownerUid?: string): boolean {
    const before = this.memory.length;
    this.memory = this.memory.filter(
      (m) => !(m.id === id && (ownerUid === undefined || matchesOwner(m.ownerUid, ownerUid)))
    );
    if (this.memory.length !== before) {
      atomicWriteJson(this.memoryPath, this.memory);
      return true;
    }
    return false;
  }

  // --- Tasks ---
  /** Fase 23: total guardado y expulsiones por tope, para la pantalla. */
  tasksMeta(ownerUid?: string): { total: number; max: number; evictedTotal: number; lastEvictedTitle: string } {
    return {
      total: this.tasks.filter((t) => matchesOwner(t.ownerUid, ownerUid)).length,
      max: TASKS_MAX,
      evictedTotal: this.tasksEvictedTotal,
      lastEvictedTitle: this.tasksLastEvictedTitle,
    };
  }

  listTasks(limit = 100, ownerUid?: string): TaskRecord[] {
    return this.tasks
      .filter((t) => matchesOwner(t.ownerUid, ownerUid))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit);
  }

  getTask(id: string, ownerUid?: string): TaskRecord | undefined {
    const found = this.tasks.find((t) => t.id === id);
    if (!found) return undefined;
    if (ownerUid !== undefined && !matchesOwner(found.ownerUid, ownerUid)) {
      return undefined;
    }
    return found;
  }

  upsertTask(task: TaskRecord): TaskRecord {
    const normalized: TaskRecord = {
      ...task,
      ownerUid: normalizeUid(task.ownerUid),
    };
    const idx = this.tasks.findIndex((t) => t.id === normalized.id);
    if (idx >= 0) {
      this.tasks[idx] = normalized;
    } else {
      this.tasks.unshift(normalized);
      // Fase 23: expulsión por tope contada y visible, nunca silenciosa.
      const evicted = this.tasks.slice(TASKS_MAX);
      if (evicted.length > 0) {
        this.tasks = this.tasks.slice(0, TASKS_MAX);
        this.tasksEvictedTotal += evicted.length;
        this.tasksLastEvictedTitle = evicted[0].title;
        atomicWriteJson(this.tasksMetaPath, {
          evictedTotal: this.tasksEvictedTotal,
          lastEvictedTitle: this.tasksLastEvictedTitle,
        });
      }
    }
    atomicWriteJson(this.tasksPath, this.tasks);
    return normalized;
  }

  // --- Media Assets ---
  listMediaAssets(ownerUid?: string): MediaAsset[] {
    return this.media
      .filter((m) => matchesOwner(m.ownerUid, ownerUid))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getMediaAsset(id: string, ownerUid?: string): MediaAsset | undefined {
    const found = this.media.find((m) => m.id === id);
    if (!found) return undefined;
    if (ownerUid !== undefined && !matchesOwner(found.ownerUid, ownerUid)) {
      return undefined;
    }
    return found;
  }

  saveMediaAsset(
    asset: MediaAsset,
    buffer: Buffer
  ): { asset: MediaAsset; evicted: MediaAsset[] } {
    const normalized: MediaAsset = {
      ...asset,
      ownerUid: normalizeUid(asset.ownerUid),
    };
    const targetFile = path.join(this.mediaAssetsDir, path.basename(normalized.filename));
    fs.writeFileSync(targetFile, buffer);
    this.media.unshift(normalized);
    // Fase 20: al pasar el tope, las más viejas salen de la lista Y su
    // archivo se borra del disco (antes quedaban huérfanos sin registro).
    const evicted = this.media.slice(MEDIA_GALLERY_MAX);
    this.media = this.media.slice(0, MEDIA_GALLERY_MAX);
    for (const old of evicted) {
      const oldFile = path.join(this.mediaAssetsDir, path.basename(old.filename));
      try {
        if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
      } catch {
        // Si el borrado falla, el registro ya salió; no bloquear la generación.
      }
    }
    atomicWriteJson(this.mediaPath, this.media);
    return { asset: normalized, evicted };
  }

  updateMediaAsset(id: string, patch: Partial<MediaAsset>, ownerUid?: string): MediaAsset | null {
    const idx = this.media.findIndex(
      (m) => m.id === id && (ownerUid === undefined || matchesOwner(m.ownerUid, ownerUid))
    );
    if (idx < 0) return null;
    this.media[idx] = { ...this.media[idx], ...patch };
    atomicWriteJson(this.mediaPath, this.media);
    return this.media[idx];
  }

  deleteMediaAsset(id: string, ownerUid?: string): boolean {
    const asset = this.getMediaAsset(id, ownerUid);
    if (!asset) return false;
    const targetFile = path.join(this.mediaAssetsDir, path.basename(asset.filename));
    if (fs.existsSync(targetFile)) {
      try {
        fs.unlinkSync(targetFile);
      } catch {
        // ignore unlink errors
      }
    }
    this.media = this.media.filter((m) => m.id !== id);
    atomicWriteJson(this.mediaPath, this.media);
    return true;
  }

  // --- Documents Library ---
  /** Fase 21: documentos expulsados por el tope, para avisar y limpiar RAG. */
  drainEvictedDocuments(): StoredDocumentItem[] {
    const out = this.pendingEvictedDocuments;
    this.pendingEvictedDocuments = [];
    return out;
  }

  private deleteOriginalFile(doc: StoredDocumentItem): void {
    if (!doc.original?.storedName) return;
    try {
      const target = path.join(
        this.documentOriginalsDir,
        path.basename(doc.original.storedName)
      );
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
      // Si el borrado falla, el registro ya salió; no bloquear.
    }
  }

  private applyDocumentsCap(): void {
    if (this.documents.length <= DOCUMENTS_MAX) return;
    const evicted = this.documents.slice(DOCUMENTS_MAX);
    this.documents = this.documents.slice(0, DOCUMENTS_MAX);
    for (const old of evicted) {
      this.deleteOriginalFile(old);
      this.pendingEvictedDocuments.push(old);
    }
  }

  /** Fase 21: ruta del original en disco, si existe. */
  getDocumentOriginalPath(doc: StoredDocumentItem): string | null {
    if (!doc.original?.storedName) return null;
    const target = path.join(
      this.documentOriginalsDir,
      path.basename(doc.original.storedName)
    );
    return fs.existsSync(target) ? target : null;
  }

  listDocuments(q = '', ownerUid?: string): StoredDocumentItem[] {
    const clean = q.trim().toLowerCase();
    const list = this.documents
      .filter((d) => matchesOwner(d.ownerUid, ownerUid))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!clean) return list;
    return list.filter(
      (d) =>
        d.filename.toLowerCase().includes(clean) ||
        d.formatName.toLowerCase().includes(clean) ||
        d.categoryName.toLowerCase().includes(clean) ||
        d.extractedText.toLowerCase().includes(clean)
    );
  }

  getDocument(id: string, ownerUid?: string): StoredDocumentItem | undefined {
    const found = this.documents.find((d) => d.id === id);
    if (!found) return undefined;
    if (ownerUid !== undefined && !matchesOwner(found.ownerUid, ownerUid)) {
      return undefined;
    }
    return found;
  }

  getDocumentsByIds(ids: string[], ownerUid?: string): StoredDocumentItem[] {
    const map = new Map(
      this.documents
        .filter((d) => ownerUid === undefined || matchesOwner(d.ownerUid, ownerUid))
        .map((d) => [d.id, d])
    );
    return ids.map((id) => map.get(id)).filter((d): d is StoredDocumentItem => Boolean(d));
  }

  saveDocument(
    docItem: StoredDocumentItem,
    originalBuffer?: Buffer
  ): StoredDocumentItem {
    const normalized: StoredDocumentItem = {
      ...docItem,
      ownerUid: normalizeUid(docItem.ownerUid),
      textStatus: documentTextStatus(docItem),
    };
    if (originalBuffer && originalBuffer.length > 0) {
      // Fase 21: guardar el binario original (PDF devuelve PDF al descargar).
      const extMatch = /\.[a-z0-9]{1,10}$/i.exec(normalized.filename || '');
      const storedName = `${normalized.id}-${(normalized.sha256 || '').slice(0, 16)}${extMatch ? extMatch[0].toLowerCase() : ''}`;
      fs.writeFileSync(path.join(this.documentOriginalsDir, storedName), originalBuffer);
      normalized.original = {
        filename: normalized.filename,
        mimeType: normalized.mimeType || 'application/octet-stream',
        size: originalBuffer.length,
        sha256: crypto.createHash('sha256').update(originalBuffer).digest('hex'),
        storedName,
      };
      normalized.originalStale = false;
    }
    const idx = this.documents.findIndex(
      (d) =>
        matchesOwner(d.ownerUid, normalized.ownerUid) &&
        (d.id === normalized.id ||
          (d.sha256 === normalized.sha256 && d.filename === normalized.filename))
    );
    if (idx >= 0) {
      const prev = this.documents[idx];
      if (normalized.original && prev.original?.storedName !== normalized.original.storedName) {
        this.deleteOriginalFile(prev);
      }
      this.documents[idx] = {
        ...normalized,
        id: prev.id,
        original: normalized.original || prev.original,
        originalStale: normalized.original ? false : prev.originalStale,
        versions: normalized.versions || prev.versions,
        version: normalized.version || prev.version || 1,
      };
      atomicWriteJson(this.docsPath, this.documents);
      return this.documents[idx];
    }
    this.documents.unshift(normalized);
    this.applyDocumentsCap();
    atomicWriteJson(this.docsPath, this.documents);
    return normalized;
  }

  createEditableDocument(input: {
    ownerUid?: string;
    filename: string;
    format: 'md' | 'txt' | 'json';
    content: string;
    author?: string;
    authorType?: 'user' | 'agent' | 'system';
    projectPath?: string;
    summary?: string;
  }): StoredDocumentItem {
    const now = new Date().toISOString();
    const ownerUid = normalizeUid(input.ownerUid);
    const ext = input.format;
    const baseName = String(input.filename || `documento.${ext}`)
      .replace(/[\\/:*?"<>|]/g, '-')
      .trim();
    const finalName = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`;
    const text = String(input.content ?? '');
    const contentHash = crypto.createHash('sha256').update(text, 'utf-8').digest('hex');
    const mimeMap = {
      md: 'text/markdown',
      txt: 'text/plain',
      json: 'application/json',
    };
    const formatNameMap = {
      md: 'Markdown',
      txt: 'Texto plano',
      json: 'JSON estructurado',
    };
    const author = (input.author || 'Usuario').trim() || 'Usuario';
    const authorType = input.authorType || 'user';
    const docItem: StoredDocumentItem = {
      id: `doc-${crypto.randomUUID().slice(0, 12)}`,
      ownerUid,
      filename: finalName,
      size: Buffer.byteLength(text, 'utf-8'),
      mimeType: mimeMap[ext],
      formatId: ext === 'md' ? 'markdown' : ext === 'json' ? 'json' : 'txt',
      formatName: formatNameMap[ext],
      category: 'documents',
      categoryName: 'Documentos editables',
      detectionMethod: 'extension',
      supportedLevel: 'full',
      validationStatus: 'valid',
      warnings: [],
      errors: [],
      metadata: { source: 'minato-doc-editor', editableFormat: ext },
      sha256: contentHash,
      extractedPreview: text.slice(0, 320),
      extractedLength: text.length,
      hasInlineImage: false,
      extractedText: text,
      truncated: false,
      textStatus: documentTextStatus({ extractedText: text, truncated: false }),
      editableFormat: ext,
      author,
      authorType,
      version: 1,
      versions: [
        {
          version: 1,
          savedAt: now,
          author,
          authorType,
          summary: input.summary || 'Versión inicial',
          contentHash,
          text,
        },
      ],
      createdAt: now,
      updatedAt: now,
      ...(input.projectPath ? { projectPath: input.projectPath } : {}),
    };
    this.documents.unshift(docItem);
    this.applyDocumentsCap();
    atomicWriteJson(this.docsPath, this.documents);
    return docItem;
  }

  updateDocumentContent(input: {
    id: string;
    ownerUid?: string;
    content: string;
    filename?: string;
    author?: string;
    authorType?: 'user' | 'agent' | 'system';
    summary?: string;
  }): StoredDocumentItem | null {
    const idx = this.documents.findIndex(
      (d) =>
        d.id === input.id &&
        (input.ownerUid === undefined || matchesOwner(d.ownerUid, input.ownerUid))
    );
    if (idx < 0) return null;
    const prev = this.documents[idx];
    const now = new Date().toISOString();
    const prevVersions = Array.isArray(prev.versions) && prev.versions.length > 0
      ? [...prev.versions]
      : [
          {
            version: prev.version || 1,
            savedAt: prev.updatedAt || prev.createdAt,
            author: prev.author || 'Sistema',
            authorType: prev.authorType || 'system',
            summary: 'Snapshot previo automático',
            contentHash: prev.sha256 || crypto.createHash('sha256').update(prev.extractedText || '', 'utf-8').digest('hex'),
            text: prev.extractedText || '',
          },
        ];
    const nextVersion = Math.max(...prevVersions.map((v) => v.version), prev.version || 1) + 1;
    const nextText = String(input.content ?? '');
    const contentHash = crypto.createHash('sha256').update(nextText, 'utf-8').digest('hex');
    const author = (input.author || 'Usuario').trim() || 'Usuario';
    const authorType = input.authorType || 'user';
    const updatedVersions = [
      {
        version: nextVersion,
        savedAt: now,
        author,
        authorType,
        summary: (input.summary || `Actualización v${nextVersion}`).trim(),
        contentHash,
        text: nextText,
      },
      ...prevVersions,
    ].slice(0, DOCUMENT_VERSIONS_MAX);

    const updated: StoredDocumentItem = {
      ...prev,
      filename: input.filename?.trim()
        ? input.filename.replace(/[\\/:*?"<>|]/g, '-').trim()
        : prev.filename,
      size: Buffer.byteLength(nextText, 'utf-8'),
      sha256: contentHash,
      extractedText: nextText,
      extractedPreview: nextText.slice(0, 320),
      truncated: false,
      textStatus: documentTextStatus({ extractedText: nextText, truncated: false }),
      originalStale: prev.original ? true : prev.originalStale,
      author,
      authorType,
      version: nextVersion,
      versions: updatedVersions,
      updatedAt: now,
    };
    this.documents[idx] = updated;
    atomicWriteJson(this.docsPath, this.documents);
    return updated;
  }

  restoreDocumentVersion(input: {
    id: string;
    ownerUid?: string;
    version: number;
    author?: string;
  }): StoredDocumentItem | null {
    const existing = this.getDocument(input.id, input.ownerUid);
    if (!existing || !Array.isArray(existing.versions)) return null;
    const target = existing.versions.find((v) => v.version === input.version);
    if (!target) return null;
    return this.updateDocumentContent({
      id: existing.id,
      ownerUid: input.ownerUid,
      content: target.text,
      author: input.author || 'Usuario',
      authorType: 'user',
      summary: `Restaurado desde versión v${target.version}`,
    });
  }

  deleteDocument(id: string, ownerUid?: string): boolean {
    const existing = this.getDocument(id, ownerUid);
    const before = this.documents.length;
    this.documents = this.documents.filter(
      (d) => !(d.id === id && (ownerUid === undefined || matchesOwner(d.ownerUid, ownerUid)))
    );
    if (this.documents.length !== before) {
      if (existing) this.deleteOriginalFile(existing);
      atomicWriteJson(this.docsPath, this.documents);
      return true;
    }
    return false;
  }

  // --- Repositories ---
  listRepos(ownerUid?: string): RepoSource[] {
    return this.repos
      .filter((r) => matchesOwner(r.ownerUid, ownerUid))
      .sort((a, b) => b.lastSyncedAt.localeCompare(a.lastSyncedAt));
  }

  upsertRepo(repo: RepoSource): RepoSource {
    const normalized: RepoSource = {
      ...repo,
      ownerUid: normalizeUid(repo.ownerUid),
    };
    const idx = this.repos.findIndex(
      (r) =>
        matchesOwner(r.ownerUid, normalized.ownerUid) &&
        (r.id === normalized.id || r.localPath === normalized.localPath)
    );
    if (idx >= 0) {
      this.repos[idx] = normalized;
    } else {
      this.repos.unshift(normalized);
      this.repos = this.repos.slice(0, 60);
    }
    atomicWriteJson(this.reposPath, this.repos);
    return normalized;
  }

  deleteRepo(id: string, ownerUid?: string): boolean {
    const before = this.repos.length;
    this.repos = this.repos.filter(
      (r) => !(r.id === id && (ownerUid === undefined || matchesOwner(r.ownerUid, ownerUid)))
    );
    if (this.repos.length !== before) {
      atomicWriteJson(this.reposPath, this.repos);
      return true;
    }
    return false;
  }

  // --- Project Saved Research (Información Universal) ---
  listProjectResearch(projectId: string, ownerUid?: string): ProjectResearchItem[] {
    return this.projectResearch
      .filter(
        (item) =>
          matchesOwner(item.ownerUid, ownerUid) &&
          (!projectId || item.projectId === projectId)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  saveProjectResearch(
    input: Omit<ProjectResearchItem, 'id' | 'ownerUid' | 'createdAt'>,
    ownerUid?: string
  ): ProjectResearchItem {
    const item: ProjectResearchItem = {
      ...input,
      id: `res-${crypto.randomUUID().slice(0, 10)}`,
      ownerUid: normalizeUid(ownerUid),
      createdAt: new Date().toISOString(),
    };
    this.projectResearch.unshift(item);
    this.projectResearch = this.projectResearch.slice(0, 300);
    atomicWriteJson(this.projectResearchPath, this.projectResearch);
    return item;
  }

  deleteProjectResearch(id: string, ownerUid?: string, projectId?: string): boolean {
    const before = this.projectResearch.length;
    this.projectResearch = this.projectResearch.filter(
      (item) =>
        !(
          item.id === id &&
          (!projectId || item.projectId === projectId) &&
          (ownerUid === undefined || matchesOwner(item.ownerUid, ownerUid))
        )
    );
    if (this.projectResearch.length !== before) {
      atomicWriteJson(this.projectResearchPath, this.projectResearch);
      return true;
    }
    return false;
  }

  deleteProjectResearchByProject(projectId: string, ownerUid?: string): number {
    const cleanId = String(projectId || '').trim();
    if (!cleanId) return 0;
    const before = this.projectResearch.length;
    this.projectResearch = this.projectResearch.filter(
      (item) =>
        !(
          item.projectId === cleanId &&
          (ownerUid === undefined || matchesOwner(item.ownerUid, ownerUid))
        )
    );
    const removed = before - this.projectResearch.length;
    if (removed > 0) {
      atomicWriteJson(this.projectResearchPath, this.projectResearch);
    }
    return removed;
  }
}
