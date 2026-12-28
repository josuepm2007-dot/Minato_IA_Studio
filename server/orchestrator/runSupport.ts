// Orquestador: caché de inspección por corrida, control de corridas activas y parseo/inferencia de rutas.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { WorkspaceManager } from '../workspace.ts';
import { AgentTools, CodingAgent } from '../agent.ts';
import { SecurityAuditEngine } from '../engineering/security/audit.ts';
import { webFetchForResearch, type WebResearchFetchResult } from '../capabilities/webResearch.ts';
import type { AgentProfile, GlobalChatRun } from '../types.ts';
import { RunChronometer } from '../telemetry/chronometry.ts';
import { StagedPatchManager } from '../engineering/coordination/integration.ts';
import { isBogusIdentifierFilename } from '../engineering/coordination/integrityInventory.ts';

/**
 * Single-flight run-scoped cache keyed by workspace mutation epoch.
 * Coalesces redundant code_diagnostics, security_scan, code_graph, tests and build subprocesses
 * across concurrent agents while automatically invalidating whenever any agent writes files.
 */
export class RunInspectionCache {
  private epoch = 0;
  private filesCache = new Map<string, ReturnType<WorkspaceManager['listFiles']>>();
  private diagCache = new Map<string, Promise<Awaited<ReturnType<AgentTools['analyzeCode']>>>>();
  private testsCache = new Map<string, Promise<Awaited<ReturnType<AgentTools['runControlledAction']>>>>();
  private buildCache = new Map<string, Promise<Awaited<ReturnType<AgentTools['runControlledAction']>>>>();
  private securityCache = new Map<string, ReturnType<SecurityAuditEngine['runAudit']>>();
  private depGraphCache = new Map<string, ReturnType<CodingAgent['getDependencyGraph']>>();
  private webFetchCache = new Map<string, Promise<WebResearchFetchResult>>();

  invalidate(): void {
    this.epoch += 1;
  }

  getEpoch(): number {
    return this.epoch;
  }

  async fetchResearchUrl(url: string): Promise<{ data: WebResearchFetchResult; cacheHit: boolean }> {
    const existing = this.webFetchCache.get(url);
    if (existing) {
      return { data: await existing, cacheHit: true };
    }
    const promise = webFetchForResearch(url);
    this.webFetchCache.set(url, promise);
    return { data: await promise, cacheHit: false };
  }

  listFiles(workspace: WorkspaceManager, projectPath: string, limit = 160, ownerUid = 'local') {
    const key = `${this.epoch}::${ownerUid}::${projectPath}::${limit}`;
    const hit = this.filesCache.get(key);
    if (hit) return { data: hit, cacheHit: true };
    const data = workspace.listFiles('', projectPath, limit, ownerUid);
    this.filesCache.set(key, data);
    return { data, cacheHit: false };
  }

  async analyzeCode(tools: AgentTools, workspace: WorkspaceManager, projectPath: string, ownerUid = 'local') {
    const key = `${this.epoch}::${ownerUid}::${projectPath}`;
    const existing = this.diagCache.get(key);
    if (existing) {
      return { data: await existing, cacheHit: true };
    }
    const promise = tools.analyzeCode(workspace, ownerUid);
    this.diagCache.set(key, promise);
    return { data: await promise, cacheHit: false };
  }

  async runTests(tools: AgentTools, projectPath: string) {
    const key = `${this.epoch}::${projectPath}`;
    const existing = this.testsCache.get(key);
    if (existing) {
      return { data: await existing, cacheHit: true };
    }
    const promise = tools.runControlledAction('tests', true);
    this.testsCache.set(key, promise);
    return { data: await promise, cacheHit: false };
  }

  async runBuild(tools: AgentTools, projectPath: string) {
    const key = `${this.epoch}::${projectPath}`;
    const existing = this.buildCache.get(key);
    if (existing) {
      return { data: await existing, cacheHit: true };
    }
    const promise = tools.runControlledAction('build', true);
    this.buildCache.set(key, promise);
    return { data: await promise, cacheHit: false };
  }

  runSecurityAudit(
    secEngine: SecurityAuditEngine,
    workspace: WorkspaceManager,
    projectPath: string,
    agents: AgentProfile[]
  ) {
    const key = `${this.epoch}::${projectPath}`;
    const hit = this.securityCache.get(key);
    if (hit) return { data: hit, cacheHit: true };
    const data = secEngine.runAudit({
      workspace,
      projectPath,
      agents,
      maxFiles: 120,
    });
    this.securityCache.set(key, data);
    return { data, cacheHit: false };
  }

  getDependencyGraph(codingAgent: CodingAgent, projectPath: string, limit = 90) {
    const key = `${this.epoch}::${projectPath}::${limit}`;
    const hit = this.depGraphCache.get(key);
    if (hit) return { data: hit, cacheHit: true };
    const data = codingAgent.getDependencyGraph(limit);
    this.depGraphCache.set(key, data);
    return { data, cacheHit: false };
  }
}

export interface ActiveRunControl {
  run: GlobalChatRun;
  ownerUid: string;
  taskId: string;
  masterAbort: AbortController;
  agentAborts: Map<string, AbortController>;
  userCancelledRun: boolean;
  userCancelledAgents: Set<string>;
  timedOutAgents: Set<string>;
  paused: boolean;
  resumeWaiters: Array<() => void>;
  callCount: number;
  maxCalls: number;
  chronometer?: RunChronometer;
  inspectionCache?: RunInspectionCache;
  patchManager?: StagedPatchManager;
}

export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, concurrency);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export function stripThinkAndExtractJson(raw: string): Record<string, unknown> | null {
  const cleaned = String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) return null;
  const fenceMatches = cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/g);
  for (const m of fenceMatches) {
    try {
      return JSON.parse(m[1].trim()) as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

export function tryParseRelaxedJson(rawText: string): Record<string, unknown> | null {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/,\s*([}\]])/g, '$1');
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const VALID_INFERRED_FILE_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|html|htm|css|scss|sass|less|json|md|txt|ya?ml|toml|xml|svg|sql|py|rs|go|sh|bash|vue|svelte|astro|prisma|graphql|gql|wasm|env|example|lock)$/i;

export function isLikelyRelativeFilePath(candidate: string, strictExt = false): string | null {
  const clean = String(candidate || '')
    .trim()
    .replace(/^['"`(<[]+|[`'")>:\]]+$/g, '')
    .replace(/^\.\//, '');
  if (!clean || clean.includes('..') || clean.startsWith('/') || clean.includes('://')) {
    return null;
  }
  if (!/^[A-Za-z0-9_.\-/]+$/.test(clean)) return null;
  if (!/\.[A-Za-z0-9]{1,8}$/.test(clean)) return null;
  if (isBogusIdentifierFilename(clean)) return null;
  if (strictExt && !VALID_INFERRED_FILE_EXT_RE.test(clean)) return null;
  return clean;
}

export function inferPathFromCodeBlockContext(
  beforeText: string,
  fenceMeta: string,
  codeBody: string
): string | null {
  const metaParts = fenceMeta.split(/[\s:]+/).filter(Boolean);
  for (const part of metaParts.slice(1)) {
    const valid = isLikelyRelativeFilePath(part, true);
    if (valid) return valid;
  }
  if (fenceMeta.includes(':')) {
    const afterColon = fenceMeta.slice(fenceMeta.indexOf(':') + 1);
    const valid = isLikelyRelativeFilePath(afterColon, true);
    if (valid) return valid;
  }

  const firstLines = codeBody
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2);
  for (const fl of firstLines) {
    const commentMatch = fl.match(
      /^(?:<!--|\/\*|\/\/|#)\s*([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.[A-Za-z0-9]{1,8})\s*(?:-->|\*\/)?$/
    );
    if (commentMatch) {
      const valid = isLikelyRelativeFilePath(commentMatch[1], true);
      if (valid) return valid;
    }
  }

  const lines = beforeText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^[-*_]{3,}$/.test(l) && !l.startsWith('```'))
    .slice(-4);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const backtickMatches = Array.from(line.matchAll(/`([^`]+)`/g));
    for (const bm of backtickMatches.reverse()) {
      const valid = isLikelyRelativeFilePath(bm[1], true);
      if (valid) return valid;
    }
    const plainMatch = line.match(
      /(?:^|\s|[*#:-])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.[A-Za-z0-9]{1,8})(?=$|[\s*:)`])/
    );
    if (plainMatch) {
      const valid = isLikelyRelativeFilePath(plainMatch[1], true);
      if (valid) return valid;
    }
  }

  return null;
}
