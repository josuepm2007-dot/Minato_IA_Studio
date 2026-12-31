// WorkspaceManager (capa proyectos): estado por propietario, actividad, guardas de ruta y ciclo de vida de proyectos.
// Extraído de server/workspace.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import path from 'node:path';
import fs from 'node:fs';
import type { FileChangeAttribution, LiveStudioActivityEvent, OperationRecord, ProjectRecord, ProjectRecoveryOutcome, ProjectRecoverySourceKind, ProjectStatus, ProjectType, WorkspaceProject } from '../types.ts';
import { isSecretExcludedFilename, writeFileAtomicSync, type ArtifactPersistenceStatus } from '../persistence/projectArtifactStore.ts';
import crypto from 'node:crypto';
import { invalidateProjectTechInventory } from '../capabilities/projectTechInventory.ts';
import { WorkspaceManagerCoreLayer } from './managerCore.ts';
import { normalizeProjectManualState, type ProjectManualState } from '../../shared/projectManualState.ts';
import { BACKUPS_ROOT, BackupManifest, IGNORED_DIRS, DELETED_PROJECT_BACKUPS_MAX, MAX_WORKSPACE_PROJECTS, OwnerWorkspaceState, PROJECTS_WARN_AT, SANDBOX_ROOT, SHOULD_PERSIST_WORKSPACE_STATE, WorkspaceActor, WorkspaceProjectError, computeFileSha256, isForbiddenSystemPath, isSensitiveFilename, isStrictlyInsideRoot, normalizeOwnerUid, stableProjectId } from './foundation.ts';

export abstract class WorkspaceManagerProjectsLayer extends WorkspaceManagerCoreLayer {
  ensureDemoWorkspace(ownerUid = 'local'): string {
    const state = this.getOrCreateOwnerState(ownerUid);
    this.seedDefaultWorkspaceForState(state);
    this.saveWorkspaceState(state);
    return state.activePath;
  }

  writeProjectMetadataFile(
    projectDir: string,
    meta: {
      id: string;
      name: string;
      description?: string;
      type?: string;
      purpose?: string;
      ownerUid: string;
      framework?: string;
      language?: string;
      frontend?: string;
      backend?: string;
      database?: string;
      packageManager?: string;
      architecture?: string;
      features?: string[];
      dependencies?: string[];
      status?: string;
      createdAt?: string;
      updatedAt?: string;
    }
  ): string {
    const resolvedDir = this.validateProjectDir(projectDir);
    const now = new Date().toISOString();
    const metadataPath = path.join(resolvedDir, 'project.json');
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(metadataPath)) {
      try {
        existing = JSON.parse(fs.readFileSync(metadataPath, 'utf-8')) as Record<string, unknown>;
      } catch {
        existing = {};
      }
    }
    const payload = {
      id: meta.id || (typeof existing.id === 'string' ? existing.id : stableProjectId(meta.ownerUid, resolvedDir)),
      name: meta.name || (typeof existing.name === 'string' ? existing.name : path.basename(resolvedDir)),
      description: meta.description ?? (typeof existing.description === 'string' ? existing.description : ''),
      type: meta.type ?? (typeof existing.type === 'string' ? existing.type : 'web'),
      purpose: meta.purpose ?? (typeof existing.purpose === 'string' ? existing.purpose : ''),
      ownerUid: meta.ownerUid,
      rootPath: resolvedDir,
      framework: meta.framework ?? (typeof existing.framework === 'string' ? existing.framework : 'unknown'),
      language: meta.language ?? (typeof existing.language === 'string' ? existing.language : 'TypeScript'),
      frontend: meta.frontend ?? (typeof existing.frontend === 'string' ? existing.frontend : ''),
      backend: meta.backend ?? (typeof existing.backend === 'string' ? existing.backend : ''),
      database: meta.database ?? (typeof existing.database === 'string' ? existing.database : ''),
      packageManager: meta.packageManager ?? (typeof existing.packageManager === 'string' ? existing.packageManager : 'npm'),
      architecture: meta.architecture ?? (typeof existing.architecture === 'string' ? existing.architecture : 'modular'),
      features: Array.isArray(meta.features) ? meta.features : Array.isArray(existing.features) ? existing.features : [],
      dependencies: Array.isArray(meta.dependencies) ? meta.dependencies : Array.isArray(existing.dependencies) ? existing.dependencies : [],
      status: meta.status ?? (typeof existing.status === 'string' ? existing.status : 'Nuevo'),
      createdAt: meta.createdAt || (typeof existing.createdAt === 'string' ? existing.createdAt : now),
      updatedAt: meta.updatedAt || now,
    };
    fs.writeFileSync(metadataPath, JSON.stringify(payload, null, 2), 'utf-8');
    return metadataPath;
  }

  getSandboxRoot(ownerUid?: string): string {
    return this.getOrCreateOwnerState(ownerUid).userSandboxRoot;
  }

  protected toProjectRecord(
    state: OwnerWorkspaceState,
    raw: Partial<ProjectRecord> & { path: string; name?: string }
  ): ProjectRecord {
    const resolved = path.resolve(raw.path);
    const now = new Date().toISOString();
    return {
      projectId: raw.projectId || stableProjectId(state.ownerUid, resolved),
      ownerUid: state.ownerUid,
      name: raw.name?.trim() || path.basename(resolved) || resolved,
      path: resolved,
      description: raw.description || '',
      goal: raw.goal || '',
      projectType: raw.projectType || 'web',
      techStack: Array.isArray(raw.techStack) ? raw.techStack : [],
      customInstructions: raw.customInstructions || '',
      status: raw.status || 'Nuevo',
      archived: Boolean(raw.archived),
      deletedAt: raw.deletedAt ?? null,
      createdAt: raw.createdAt || now,
      updatedAt: raw.updatedAt || now,
      lastSavedAt: raw.lastSavedAt || now,
      lastActivityAt: raw.lastActivityAt || now,
      lastAgentAction: raw.lastAgentAction,
      lastError: raw.lastError,
      versionCount: typeof raw.versionCount === 'number' ? raw.versionCount : 0,
      errorCount: typeof raw.errorCount === 'number' ? raw.errorCount : 0,
      favorite: Boolean(raw.favorite),
      manualState: normalizeProjectManualState(raw.manualState),
      ...(raw.manualStateAt ? { manualStateAt: raw.manualStateAt } : {}),
      ...(raw.favoriteAt ? { favoriteAt: raw.favoriteAt } : {}),
      lastRun: raw.lastRun && typeof raw.lastRun.at === 'string' ? raw.lastRun : null,
    };
  }

  protected saveWorkspaceState(state: OwnerWorkspaceState): void {
    if (!SHOULD_PERSIST_WORKSPACE_STATE) return;
    try {
      writeFileAtomicSync(
        state.stateFile,
        JSON.stringify(
          {
            activePath: state.activePath,
            projects: state.projects.map((p) => p.path),
            projectRecords: state.projects,
            demoSeedDismissed: Boolean(state.demoSeedDismissed),
            projectsEvictedTotal: state.projectsEvictedTotal || 0,
            lastEvictedProject: state.lastEvictedProject || null,
          },
          null,
          2
        )
      );
      state.lastPersistenceError = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      state.lastPersistenceError = `Error guardando estado del workspace: ${msg}`;
      if (process.env.NODE_ENV !== 'test') {
        console.error(`[Minato Workspace] ${state.lastPersistenceError}`);
      }
    }
  }


  /**
   * Fase 27: aplica el tope de proyectos contando expulsiones. Nunca sale
   * el activo ni un favorito mientras haya otro candidato; la expulsión
   * queda contada y con nombre/fecha para mostrarla, no en silencio.
   */
  protected trimProjectsToCap(state: OwnerWorkspaceState): void {
    while (state.projects.length > MAX_WORKSPACE_PROJECTS) {
      let victimIdx = -1;
      for (let i = state.projects.length - 1; i >= 0; i -= 1) {
        const cand = state.projects[i];
        if (cand.path === state.activePath) continue;
        if (cand.favorite) continue;
        victimIdx = i;
        break;
      }
      if (victimIdx < 0) victimIdx = state.projects.length - 1;
      const [victim] = state.projects.splice(victimIdx, 1);
      state.projectsEvictedTotal = (state.projectsEvictedTotal || 0) + 1;
      state.lastEvictedProject = {
        name: victim.name,
        projectId: victim.projectId,
        at: new Date().toISOString(),
      };
    }
  }

  /** Fase 27: tope visible N/tope con expulsiones contadas. */
  getProjectLimits(ownerUid = 'local'): {
    count: number;
    max: number;
    warnAt: number;
    evictedTotal: number;
    lastEvicted: { name: string; projectId: string; at: string } | null;
    deletedBackupsMax: number;
  } {
    const state = this.getOrCreateOwnerState(ownerUid);
    return {
      count: state.projects.length,
      max: MAX_WORKSPACE_PROJECTS,
      warnAt: PROJECTS_WARN_AT,
      evictedTotal: state.projectsEvictedTotal || 0,
      lastEvicted: state.lastEvictedProject || null,
      deletedBackupsMax: DELETED_PROJECT_BACKUPS_MAX,
    };
  }

  protected discoverSandboxProjectsForState(state: OwnerWorkspaceState): void {
    try {
      const entries = fs.readdirSync(state.userSandboxRoot, { withFileTypes: true });
      const dirs = entries
        .filter((e) => {
          if (!e.isDirectory() || e.name.startsWith('.')) return false;
          // For local root, skip per-user sandbox directories (u-...)
          if (state.ownerUid === 'local' && e.name.startsWith('u-')) return false;
          return true;
        })
        .map((e) => {
          const full = path.join(state.userSandboxRoot, e.name);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {
            // ignore
          }
          return { name: e.name, path: full, mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      for (const dir of dirs) {
        if (!state.projects.some((p) => p.path === dir.path)) {
          let metaRaw: Record<string, unknown> | null = null;
          const metaPath = path.join(dir.path, 'project.json');
          if (fs.existsSync(metaPath)) {
            try {
              const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as Record<string, unknown>;
              if (
                parsed &&
                typeof parsed === 'object' &&
                (!parsed.ownerUid || normalizeOwnerUid(String(parsed.ownerUid)) === state.ownerUid)
              ) {
                metaRaw = parsed;
              }
            } catch {
              // ignore unreadable project.json during discovery
            }
          }
          state.projects.push(
            this.toProjectRecord(state, {
              projectId:
                typeof metaRaw?.id === 'string' && metaRaw.id.startsWith('proj-')
                  ? metaRaw.id
                  : undefined,
              name:
                typeof metaRaw?.name === 'string' && metaRaw.name.trim()
                  ? metaRaw.name.trim()
                  : dir.name,
              path: dir.path,
              description: typeof metaRaw?.description === 'string' ? metaRaw.description : undefined,
              goal: typeof metaRaw?.purpose === 'string' ? metaRaw.purpose : undefined,
              projectType:
                typeof metaRaw?.type === 'string'
                  ? (metaRaw.type as ProjectType)
                  : undefined,
              createdAt: typeof metaRaw?.createdAt === 'string' ? metaRaw.createdAt : undefined,
              updatedAt: typeof metaRaw?.updatedAt === 'string' ? metaRaw.updatedAt : undefined,
            })
          );
        }
      }
      this.trimProjectsToCap(state);
    } catch {
      // ignore discovery failures
    }
  }

  protected restorePersistedStateForState(state: OwnerWorkspaceState): void {
    if (!SHOULD_PERSIST_WORKSPACE_STATE) return;
    try {
      if (!fs.existsSync(state.stateFile)) return;
      const raw = JSON.parse(
        fs.readFileSync(state.stateFile, 'utf-8')
      ) as {
        activePath?: string;
        projects?: string[];
        projectRecords?: ProjectRecord[];
        demoSeedDismissed?: boolean;
        projectsEvictedTotal?: number;
        lastEvictedProject?: { name: string; projectId: string; at: string } | null;
      };

      if (raw.demoSeedDismissed === true) {
        state.demoSeedDismissed = true;
      }
      if (typeof raw.projectsEvictedTotal === 'number') {
        state.projectsEvictedTotal = raw.projectsEvictedTotal;
      }
      if (raw.lastEvictedProject) {
        state.lastEvictedProject = raw.lastEvictedProject;
      }

      if (Array.isArray(raw.projectRecords)) {
        for (const rec of raw.projectRecords) {
          if (!rec || typeof rec.path !== 'string' || !rec.path.trim()) continue;
          try {
            const validated = this.validateProjectDir(rec.path);
            const normalized = this.toProjectRecord(state, { ...rec, path: validated });
            const existingIdx = state.projects.findIndex(
              (p) =>
                (normalized.projectId && p.projectId === normalized.projectId) ||
                p.path === validated
            );
            if (existingIdx >= 0) {
              state.projects[existingIdx] = normalized;
            } else {
              state.projects.push(normalized);
            }
          } catch (err: unknown) {
            if (process.env.NODE_ENV !== 'test') {
              console.warn(
                `[Minato Workspace] Proyecto persistido no accesible al iniciar (${rec.projectId || rec.path}): ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
      } else if (Array.isArray(raw.projects)) {
        for (const p of raw.projects) {
          if (typeof p !== 'string' || !p.trim()) continue;
          try {
            const validated = this.validateProjectDir(p);
            if (!state.projects.some((item) => item.path === validated)) {
              state.projects.push(
                this.toProjectRecord(state, {
                  name: path.basename(validated) || validated,
                  path: validated,
                })
              );
            }
          } catch (err: unknown) {
            if (process.env.NODE_ENV !== 'test') {
              console.warn(
                `[Minato Workspace] Ruta persistida no accesible al iniciar (${p}): ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
      }
      this.trimProjectsToCap(state);

      if (typeof raw.activePath === 'string' && raw.activePath.trim()) {
        try {
          const validatedActive = this.validateProjectDir(raw.activePath);
          const existing = state.projects.find((p) => p.path === validatedActive);
          if (existing && !existing.deletedAt) {
            state.projects = [
              existing,
              ...state.projects.filter((p) => p.path !== validatedActive),
            ];
            this.trimProjectsToCap(state);
            state.activePath = validatedActive;
          } else if (!existing) {
            const created = this.toProjectRecord(state, {
              name: path.basename(validatedActive) || validatedActive,
              path: validatedActive,
            });
            state.projects = [created, ...state.projects];
            this.trimProjectsToCap(state);
            state.activePath = validatedActive;
          }
        } catch {
          // keep default activePath
        }
      }
      if (!state.activePath) {
        const fallback = state.projects.find((p) => {
          if (p.deletedAt || p.archived) return false;
          try {
            return fs.existsSync(p.path) && fs.statSync(p.path).isDirectory();
          } catch {
            return false;
          }
        });
        if (fallback) {
          state.activePath = fallback.path;
        }
      }
    } catch {
      // ignore malformed state file
    }
  }

  subscribeActivity(
    listener: (ev: LiveStudioActivityEvent) => void,
    ownerUid?: string
  ): () => void {
    const channel = ownerUid ? `activity:${normalizeOwnerUid(ownerUid)}` : 'activity';
    this.events.on(channel, listener);
    return () => {
      this.events.off(channel, listener);
    };
  }

  emitActivity(
    ev: Omit<LiveStudioActivityEvent, 'id' | 'timestamp'>,
    ownerUid = 'local'
  ): LiveStudioActivityEvent {
    const state = this.getOrCreateOwnerState(ownerUid);
    const matchedProj =
      (ev.projectId ? state.projects.find((p) => p.projectId === ev.projectId) : undefined) ||
      (ev.projectPath
        ? state.projects.find((p) => path.resolve(p.path) === path.resolve(ev.projectPath!))
        : undefined) ||
      (state.activePath ? state.projects.find((p) => p.path === state.activePath) : undefined);

    const full: LiveStudioActivityEvent = {
      ...ev,
      ownerUid: ev.ownerUid || state.ownerUid,
      projectId: ev.projectId || matchedProj?.projectId,
      projectPath: ev.projectPath || matchedProj?.path || state.activePath,
      id: `act-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    };
    state.activityLog.unshift(full);
    if (state.activityLog.length > 150) {
      state.activityLog.length = 150;
    }
    if (matchedProj) {
      matchedProj.lastActivityAt = full.timestamp;
      // Fase 27: última corrida real que tocó el proyecto (qué y cuándo).
      if (ev.runId || ev.sessionId || (ev.agentName && ev.agentName !== 'Usuario' && ev.agentName !== 'Sistema')) {
        matchedProj.lastRun = {
          ...(ev.runId ? { runId: ev.runId } : {}),
          ...(ev.sessionId ? { sessionId: ev.sessionId } : {}),
          ...(ev.agentName ? { agentName: ev.agentName } : {}),
          label: ev.message.slice(0, 180),
          ...(ev.source ? { source: String(ev.source) } : {}),
          at: full.timestamp,
        };
      }
      if (ev.agentName) {
        matchedProj.lastAgentAction = `${ev.agentName}: ${ev.message}`.slice(0, 180);
      }
      if (ev.status === 'error') {
        matchedProj.errorCount = (matchedProj.errorCount || 0) + 1;
        matchedProj.lastError = ev.message;
        matchedProj.status = 'Con errores';
      }
      matchedProj.updatedAt = full.timestamp;
      this.saveWorkspaceState(state);
    }
    this.events.emit(`activity:${state.ownerUid}`, full);
    this.events.emit('activity', full);
    return full;
  }

  listActivity(limit = 80, ownerUid = 'local'): LiveStudioActivityEvent[] {
    return this.getOrCreateOwnerState(ownerUid).activityLog.slice(0, limit);
  }

  protected setFileAttribution(
    state: OwnerWorkspaceState,
    root: string,
    relPath: string,
    status: FileChangeAttribution['status'],
    actor?: WorkspaceActor,
    defaultSummary = ''
  ): void {
    const cleanRel = relPath.split(/[\\/]+/).join('/');
    const key = `${root}::${cleanRel}`;
    state.fileAttributions.set(key, {
      path: cleanRel,
      status,
      agentId: actor?.agentId || 'user',
      agentName: actor?.agentName || 'Usuario',
      timestamp: new Date().toISOString(),
      summary: actor?.summary || defaultSummary,
    });
  }

  listAttributions(workspacePath?: string, ownerUid = 'local'): FileChangeAttribution[] {
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = workspacePath
      ? this.assertPathAllowedForOwner(state, workspacePath)
      : state.activePath;
    if (!root) return [];
    const prefix = `${root}::`;
    const items: FileChangeAttribution[] = [];
    for (const [key, val] of state.fileAttributions.entries()) {
      if (key.startsWith(prefix)) {
        items.push(val);
      }
    }
    return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  protected seedDefaultWorkspaceForState(state: OwnerWorkspaceState) {
    const demoDir = path.join(state.userSandboxRoot, 'minato-demo-api');
    const srcDir = path.join(demoDir, 'src');
    const testsDir = path.join(demoDir, 'tests');

    if (!fs.existsSync(demoDir)) {
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(testsDir, { recursive: true });

      fs.writeFileSync(
        path.join(demoDir, 'README.md'),
        `# Minato Demo Project\n\nProyecto de demostración dentro del sandbox de MINATO Beta.\nPuedes editar archivos, generar diffs, ejecutar pruebas y probar el Coding Agent.\n`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(srcDir, 'calculator.py'),
        `def add(a: float, b: float) -> float:\n    return a + b\n\n\ndef subtract(a: float, b: float) -> float:\n    return a - b\n\n\ndef divide(a: float, b: float) -> float:\n    if b == 0:\n        raise ValueError("Cannot divide by zero")\n    return a / b\n`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(testsDir, 'test_calculator.py'),
        `import unittest\nfrom src.calculator import add, subtract, divide\n\n\nclass TestCalculator(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n\n    def test_subtract(self):\n        self.assertEqual(subtract(10, 4), 6)\n\n    def test_divide(self):\n        self.assertEqual(divide(8, 2), 4)\n        with self.assertRaises(ValueError):\n            divide(5, 0)\n\n\nif __name__ == "__main__":\n    unittest.main()\n`,
        'utf-8'
      );
    }

    const resolvedDemo = this.validateProjectDir(demoDir);
    if (!state.projects.some((p) => p.path === resolvedDemo)) {
      state.projects.push(
        this.toProjectRecord(state, {
          name: path.basename(resolvedDemo) || 'minato-demo-api',
          path: resolvedDemo,
          description: 'Proyecto Python inicial con pruebas unitarias listas para ejecutar.',
          goal: 'Demo interactiva y sandbox seguro de MINATO Beta.',
          projectType: 'backend',
          techStack: ['Python', 'unittest'],
          status: 'En desarrollo',
        })
      );
    }
    if (!state.activePath) {
      state.activePath = resolvedDemo;
    }
  }

  protected getBackupBucket(workspacePath?: string, ownerUid = 'local'): string {
    const state = this.getOrCreateOwnerState(ownerUid);
    const base = workspacePath || state.activePath;
    return crypto
      .createHash('sha1')
      .update(`${state.ownerUid}::${base}`)
      .digest('hex')
      .slice(0, 12);
  }

  protected assertPathAllowedForOwner(
    state: OwnerWorkspaceState,
    folderPath: string
  ): string {
    const canonical = this.validateProjectDir(folderPath);
    if (state.ownerUid === 'local') {
      return canonical;
    }
    const sandboxPrefix = `${state.userSandboxRoot}${path.sep}`;
    if (
      canonical === state.userSandboxRoot ||
      canonical.startsWith(sandboxPrefix)
    ) {
      return canonical;
    }
    if (state.projects.some((p) => p.path === canonical && !p.deletedAt)) {
      return canonical;
    }
    throw new Error(
      'Acceso denegado: la ruta del proyecto no pertenece a tu espacio de trabajo autenticado.'
    );
  }

  protected assertProjectWritable(state: OwnerWorkspaceState, rootPath: string): void {
    const resolved = path.resolve(rootPath);
    const rec = state.projects.find((p) => path.resolve(p.path) === resolved);
    if (!rec) return;
    if (rec.deletedAt) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        `El proyecto "${rec.name}" está en la papelera. Restáuralo antes de modificar sus archivos.`,
        409
      );
    }
    if (rec.archived) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        `El proyecto "${rec.name}" está archivado. Desarchívalo antes de modificar sus archivos.`,
        409
      );
    }
  }

  protected getLatestBackupTimestamp(rootPath: string, ownerUid: string): string | undefined {
    const bucket = this.getBackupBucket(rootPath, ownerUid);
    const bucketDir = path.join(BACKUPS_ROOT, bucket);
    if (!fs.existsSync(bucketDir) || !isStrictlyInsideRoot(bucketDir, BACKUPS_ROOT)) {
      return undefined;
    }
    let latestMs = 0;
    const walk = (dir: string, depth: number) => {
      if (depth > 8) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, depth + 1);
        else if (entry.isFile() && !entry.name.endsWith('.manifest.json')) {
          try {
            const mt = fs.statSync(full).mtimeMs;
            if (mt > latestMs) latestMs = mt;
          } catch {
            // ignore
          }
        }
      }
    };
    walk(bucketDir, 0);
    return latestMs > 0 ? new Date(latestMs).toISOString() : undefined;
  }

  recordOperation(
    action: string,
    target = '',
    detail = '',
    status = 'ok',
    project = '',
    ownerUid = 'local',
    meta?: { projectId?: string; actorType?: 'user' | 'agent' | 'system' | 'auto' }
  ): OperationRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const projectPath = project || state.activePath;
    const resolvedPath = projectPath ? path.resolve(projectPath) : '';
    const matched = resolvedPath
      ? state.projects.find((p) => path.resolve(p.path) === resolvedPath)
      : undefined;
    const inferredActor: 'user' | 'agent' | 'system' | 'auto' =
      meta?.actorType ||
      (action === 'recover_project' || action.startsWith('auto_')
        ? 'auto'
        : action.includes('agent')
          ? 'agent'
          : 'user');
    const entry: OperationRecord = {
      timestamp: new Date().toISOString().slice(0, 19),
      action,
      project: projectPath,
      target,
      detail,
      status,
      projectId: meta?.projectId || matched?.projectId,
      actorType: inferredActor,
    };
    state.operations.unshift(entry);
    if (state.operations.length > 200) {
      state.operations.length = 200;
    }
    return entry;
  }

  listOperations(limit = 50, ownerUid = 'local'): OperationRecord[] {
    return this.getOrCreateOwnerState(ownerUid).operations.slice(0, limit);
  }

  getActivePath(ownerUid = 'local'): string {
    return this.getOrCreateOwnerState(ownerUid).activePath;
  }

  listProjects(ownerUid = 'local'): WorkspaceProject[] {
    const state = this.getOrCreateOwnerState(ownerUid);
    return state.projects
      .filter((p) => !p.deletedAt && !p.archived)
      .map((p) => ({
        name: p.name,
        path: p.path,
        projectId: p.projectId,
        description: p.description,
        projectType: p.projectType,
        status: p.status,
        archived: p.archived,
        deletedAt: p.deletedAt,
        updatedAt: p.updatedAt,
      }));
  }

  listProjectRecords(
    ownerUid = 'local',
    options?: {
      includeArchived?: boolean;
      includeTrashed?: boolean;
      q?: string;
      status?: ProjectStatus | 'all';
      projectType?: ProjectType | 'all';
    }
  ): ProjectRecord[] {
    const state = this.getOrCreateOwnerState(ownerUid);
    // Fase 46: re-escanear carpetas al listar; un proyecto creado por
    // fuera con MINATO corriendo aparece sin reiniciar.
    this.discoverSandboxProjectsForState(state);
    let items = state.projects.map((p) => {
      let localExists = false;
      try {
        localExists = Boolean(p.path) && fs.existsSync(p.path) && fs.statSync(p.path).isDirectory();
      } catch {
        localExists = false;
      }
      let fileCount = 0;
      let folderCount = 0;
      let diskFileCount = 0;
      let diskSizeBytes = 0;
      let diskUpdatedAt: string | undefined;
      let stubOnly = false;
      if (localExists) {
        const counts = this.countProjectEntries(p.path);
        fileCount = counts.fileCount;
        folderCount = counts.folderCount;
        diskFileCount = counts.diskFileCount;
        diskSizeBytes = counts.diskSizeBytes;
        diskUpdatedAt = counts.diskUpdatedAt;
        stubOnly = this.isMetadataStubOnlyDir(p.path, fileCount);
      }
      const deletedBackupCount = localExists
        ? this.countDeletedBackups(p.path, state.ownerUid)
        : 0;
      const lastBackupAt = localExists
        ? this.getLatestBackupTimestamp(p.path, state.ownerUid)
        : undefined;
      const outboxRec = this.artifactOutbox.getProjectStatus(state.ownerUid, p.projectId);
      const casLatest = this.artifactStore.listProjectVersionsSync(state.ownerUid, p.projectId)[0];
      const hasVerifiedManifest = Boolean(casLatest && casLatest.treeHash);
      const derivedOutcome: ProjectRecoveryOutcome | undefined = !localExists
        ? 'pending_source_import'
        : stubOnly
          ? 'pending_source_import'
          : p.recoveryOutcome;
      const derivedSourceKind: ProjectRecoverySourceKind | undefined = !localExists || stubOnly
        ? 'metadata_only'
        : p.recoverySourceKind;
      const persistedStatus: ArtifactPersistenceStatus = !localExists
        ? 'SOURCE_MISSING'
        : stubOnly
          ? 'METADATA_ONLY'
          : outboxRec?.persistenceStatus ||
            p.persistenceStatus ||
            (hasVerifiedManifest ? 'LOCAL_ONLY' : 'LOCAL_ONLY');
      const integrityStatus: ProjectRecord['integrityStatus'] = !localExists
        ? 'missing_files'
        : stubOnly
          ? 'metadata_only'
          : persistedStatus === 'INTEGRITY_FAILED'
            ? 'corrupted'
            : p.recoveryOutcome === 'partial'
              ? 'partial'
              : hasVerifiedManifest
                ? 'verified'
                : 'unverified';
      return {
        ...p,
        localExists,
        // Fase 27: fantasma declarado, nunca listado como sano.
        missingFolder: !localExists,
        favorite: Boolean(p.favorite),
        manualState: normalizeProjectManualState(p.manualState),
        lastRun: p.lastRun ?? null,
        fileCount,
        folderCount,
        diskFileCount,
        diskSizeBytes,
        ...(diskUpdatedAt ? { diskUpdatedAt } : {}),
        deletedBackupCount,
        ...(lastBackupAt ? { lastBackupAt } : {}),
        integrityStatus,
        persistenceStatus: persistedStatus,
        metadataSyncStatus: p.syncStatus || 'local_only',
        treeHash: casLatest?.treeHash || outboxRec?.treeHash || p.treeHash,
        totalBytes: localExists ? diskSizeBytes : casLatest?.totalBytes ?? outboxRec?.totalBytes ?? p.totalBytes,
        excludedFileCount: casLatest?.excludedFiles.length ?? outboxRec?.excludedFileCount ?? p.excludedFileCount,
        lastLocalSnapshotAt: outboxRec?.lastLocalSnapshotAt || casLatest?.createdAt || p.lastLocalSnapshotAt,
        lastRemoteBackupAt: outboxRec?.lastRemoteBackupAt || p.lastRemoteBackupAt,
        lastRemoteVersionId: outboxRec?.lastRemoteVersionId || p.lastRemoteVersionId,
        lastVerifiedAt: outboxRec?.lastVerifiedAt || p.lastVerifiedAt,
        lastBackupError: outboxRec?.lastError || p.lastBackupError,
        versionCount: Math.max(p.versionCount || 0, this.artifactStore.listProjectVersionsSync(state.ownerUid, p.projectId).length),
        storageLocation: 'local' as const,
        recoveryState: !localExists
          ? ('missing_files' as const)
          : stubOnly
            ? ('needs_local_recovery' as const)
            : persistedStatus === 'INTEGRITY_FAILED'
              ? ('error' as const)
              : p.recoveryOutcome === 'partial'
                ? ('conflict' as const)
                : ('healthy' as const),
        ...(derivedOutcome ? { recoveryOutcome: derivedOutcome } : {}),
        ...(derivedSourceKind ? { recoverySourceKind: derivedSourceKind } : {}),
      };
    });
    if (!options?.includeTrashed) {
      items = items.filter((p) => !p.deletedAt);
    }
    if (!options?.includeArchived) {
      items = items.filter((p) => !p.archived);
    }
    if (options?.status && options.status !== 'all') {
      items = items.filter((p) => p.status === options.status);
    }
    if (options?.projectType && options.projectType !== 'all') {
      items = items.filter((p) => p.projectType === options.projectType);
    }
    if (options?.q?.trim()) {
      const needle = options.q.trim().toLowerCase();
      items = items.filter(
        (p) =>
          p.name.toLowerCase().includes(needle) ||
          p.description.toLowerCase().includes(needle) ||
          p.goal.toLowerCase().includes(needle) ||
          p.techStack.some((t) => t.toLowerCase().includes(needle))
      );
    }
    // Fase 27: favoritos arriba; luego fecha real de disco/registro.
    return items.sort((a, b) => {
      const fav = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
      if (fav !== 0) return fav;
      return (b.diskUpdatedAt || b.updatedAt).localeCompare(a.diskUpdatedAt || a.updatedAt);
    });
  }

  getAuthorizedProjectPath(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): string | null {
    const key = String(projectIdOrPath || '').trim();
    if (!key) return null;
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.getProjectRecord(key, state.ownerUid);
    const candidate = rec && !rec.deletedAt ? rec.path : '';
    if (candidate) {
      try {
        return this.validateProjectDir(candidate, state.ownerUid);
      } catch {
        return null;
      }
    }
    try {
      const validated = this.validateProjectDir(key, state.ownerUid);
      const ownsDir =
        state.activePath === validated ||
        state.projects.some((p) => p.path === validated && !p.deletedAt);
      return ownsDir ? validated : null;
    } catch {
      return null;
    }
  }

  findProjectOwnerConflict(projectIdOrPath: string, ownerUid = 'local'): string | undefined {
    const key = String(projectIdOrPath || '').trim();
    if (!key) return undefined;
    const normalizedCurrent = normalizeOwnerUid(ownerUid);
    for (const [uid, st] of this.ownerStates.entries()) {
      if (uid === normalizedCurrent) continue;
      if (st.projects.some((p) => p.projectId === key)) {
        return uid;
      }
      try {
        const resolved = path.resolve(key);
        if (st.projects.some((p) => p.path === resolved)) {
          return uid;
        }
      } catch {
        // ignore invalid path
      }
    }
    return undefined;
  }

  protected resolveProjectOrThrow(
    state: OwnerWorkspaceState,
    projectIdOrPath: string,
    notFoundMessage = 'Proyecto no encontrado.'
  ): ProjectRecord {
    const target = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    if (target) return target;
    if (this.findProjectOwnerConflict(projectIdOrPath, state.ownerUid)) {
      throw new WorkspaceProjectError(
        'PROJECT_OWNER_MISMATCH',
        'Acceso denegado: este proyecto pertenece a otro usuario.',
        403
      );
    }
    throw new WorkspaceProjectError('PROJECT_NOT_FOUND', notFoundMessage, 404);
  }

  getProjectRecord(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): ProjectRecord | undefined {
    const state = this.getOrCreateOwnerState(ownerUid);
    const key = String(projectIdOrPath || '').trim();
    if (!key) {
      const active = state.projects.find((p) => p.path === state.activePath);
      return active ? { ...active } : undefined;
    }
    const byId = state.projects.find((p) => p.projectId === key);
    if (byId) return { ...byId };
    try {
      const resolved = path.resolve(key);
      const byPath = state.projects.find((p) => p.path === resolved);
      if (byPath) return { ...byPath };
    } catch {
      // ignore invalid path resolution
    }
    return undefined;
  }

  validateProjectDir(folderPath: string, ownerUid?: string): string {
    const raw = String(folderPath || '').trim();
    if (!raw) {
      throw new Error('La carpeta seleccionada está vacía.');
    }
    if (fs.existsSync(raw) && fs.lstatSync(raw).isSymbolicLink()) {
      throw new Error('No se permiten enlaces simbólicos como proyecto.');
    }
    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error('La carpeta seleccionada no existe.');
    }
    const canonical = fs.realpathSync(resolved);
    if (isForbiddenSystemPath(resolved) || isForbiddenSystemPath(canonical)) {
      throw new Error(`Ruta de sistema restringida: ${resolved}`);
    }
    if (ownerUid && ownerUid !== 'local') {
      const state = this.getOrCreateOwnerState(ownerUid);
      const allSandboxesPrefix = `${SANDBOX_ROOT}${path.sep}`;
      const ownPrefix = `${state.userSandboxRoot}${path.sep}`;
      if (
        canonical.startsWith(allSandboxesPrefix) &&
        canonical !== state.userSandboxRoot &&
        !canonical.startsWith(ownPrefix)
      ) {
        throw new Error(
          'Acceso denegado: la ruta del proyecto pertenece al sandbox privado de otro usuario.'
        );
      }
    }
    return canonical;
  }

  authorizeProject(folderPath: string, ownerUid = 'local'): string {
    const state = this.getOrCreateOwnerState(ownerUid);
    const resolved = this.validateProjectDir(folderPath);
    // Reject cross-user sandbox paths when running under a scoped user UID
    if (state.ownerUid !== 'local') {
      const allSandboxesPrefix = `${SANDBOX_ROOT}${path.sep}`;
      const ownPrefix = `${state.userSandboxRoot}${path.sep}`;
      if (
        resolved.startsWith(allSandboxesPrefix) &&
        resolved !== state.userSandboxRoot &&
        !resolved.startsWith(ownPrefix)
      ) {
        throw new Error(
          'Acceso denegado: no puedes abrir el sandbox privado de otro usuario.'
        );
      }
    }
    const existing = state.projects.find((p) => p.path === resolved);
    const now = new Date().toISOString();
    const record: ProjectRecord = existing
      ? {
          ...existing,
          deletedAt: null,
          updatedAt: now,
          lastActivityAt: now,
        }
      : this.toProjectRecord(state, {
          name: path.basename(resolved) || resolved,
          path: resolved,
        });

    state.projects = [
      record,
      ...state.projects.filter((p) => p.path !== resolved),
    ];
    this.trimProjectsToCap(state);
    state.activePath = resolved;
    this.saveWorkspaceState(state);
    this.recordOperation(
      'authorize_project',
      resolved,
      'Proyecto autorizado',
      'ok',
      resolved,
      state.ownerUid
    );
    return resolved;
  }

  createSandboxProject(
    name: string,
    ownerUid = 'local',
    metadata?: {
      description?: string;
      type?: string;
      purpose?: string;
      framework?: string;
      language?: string;
      frontend?: string;
      backend?: string;
      database?: string;
      packageManager?: string;
      architecture?: string;
      features?: string[];
      dependencies?: string[];
      status?: string;
    }
  ): string {
    const state = this.getOrCreateOwnerState(ownerUid);
    const clean = String(name || '')
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, '-');
    if (!clean || clean === '.' || clean === '..') {
      throw new Error('Nombre de proyecto inválido.');
    }
    const targetDir = path.join(state.userSandboxRoot, clean);
    fs.mkdirSync(targetDir, { recursive: true });
    const readme = path.join(targetDir, 'README.md');
    if (!fs.existsSync(readme)) {
      fs.writeFileSync(
        readme,
        `# ${clean}\n\nProyecto creado en el sandbox de MINATO Beta.\n`,
        'utf-8'
      );
    }
    const authorized = this.authorizeProject(targetDir, state.ownerUid);
    if (metadata || !fs.existsSync(path.join(authorized, 'project.json'))) {
      this.writeProjectMetadataFile(authorized, {
        id: stableProjectId(state.ownerUid, authorized),
        name: clean,
        ownerUid: state.ownerUid,
        ...(metadata || {}),
      });
    }
    return authorized;
  }

  createStructuredProject(
    input: {
      name: string;
      description?: string;
      goal?: string;
      projectType?: ProjectType;
      techStack?: string[];
      customInstructions?: string;
      instructions?: string;
      initialFiles?: Array<{ path: string; content: string }>;
    },
    ownerUid = 'local'
  ): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const displayName = String(input.name || '').trim();
    const slug = displayName
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!displayName || !slug) {
      throw new Error('El nombre del proyecto es obligatorio.');
    }

    let candidateDir = path.join(state.userSandboxRoot, slug);
    if (fs.existsSync(candidateDir)) {
      candidateDir = path.join(
        state.userSandboxRoot,
        `${slug}-${crypto.randomUUID().slice(0, 6)}`
      );
    }
    fs.mkdirSync(candidateDir, { recursive: true });

    const starterFiles =
      input.initialFiles && input.initialFiles.length > 0
        ? input.initialFiles
        : [
            {
              path: 'README.md',
              content: `# ${displayName}\n\n${input.description?.trim() || 'Proyecto creado en MINATO Beta.'}\n\n## Objetivo\n${input.goal?.trim() || 'Definir arquitectura y entregar solución verificable.'}\n`,
            },
          ];

    const resolvedDir = this.validateProjectDir(candidateDir);
    const now = new Date().toISOString();
    const projectId = `proj-${crypto.randomUUID().slice(0, 12)}`;
    const resolvedCustomInstructions =
      input.customInstructions?.trim() ?? input.instructions?.trim() ?? '';
    const record: ProjectRecord = {
      projectId,
      ownerUid: state.ownerUid,
      name: displayName,
      path: resolvedDir,
      description: input.description?.trim() || '',
      goal: input.goal?.trim() || '',
      projectType: input.projectType || 'web',
      techStack: Array.isArray(input.techStack)
        ? input.techStack.map((t) => t.trim()).filter(Boolean)
        : [],
      customInstructions: resolvedCustomInstructions,
      status: 'Nuevo',
      archived: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      lastSavedAt: now,
      lastActivityAt: now,
      lastAgentAction: 'Proyecto creado',
      versionCount: 0,
      errorCount: 0,
    };

    state.projects = [record, ...state.projects];
    state.activePath = resolvedDir;
    this.trimProjectsToCap(state);

    for (const f of starterFiles) {
      const target = this.safePath(f.path, resolvedDir, false, state.ownerUid);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f.content, 'utf-8');
    }

    if (!fs.existsSync(path.join(resolvedDir, 'project.json'))) {
      this.writeProjectMetadataFile(resolvedDir, {
        id: projectId,
        name: displayName,
        description: record.description,
        type: record.projectType,
        purpose: record.goal,
        ownerUid: state.ownerUid,
        language: record.techStack.find((t) => /typescript|javascript|python|rust|go|java/i.test(t)) || 'TypeScript',
        framework: record.techStack.find((t) => /react|next|vite|vue|express|fastapi|django|flask/i.test(t)) || '',
        dependencies: record.techStack,
        status: record.status,
        createdAt: now,
        updatedAt: now,
      });
    }

    this.saveWorkspaceState(state);
    this.createProjectVersionSnapshot(
      record.projectId,
      {
        label: 'v1 · Inicial',
        summary: 'Versión inicial del proyecto',
        actorName: 'Sistema',
        trigger: 'initial',
      },
      state.ownerUid
    );
    this.recordOperation(
      'create_project',
      resolvedDir,
      `Proyecto "${displayName}" creado (${projectId})`,
      'ok',
      resolvedDir,
      state.ownerUid
    );
    invalidateProjectTechInventory(resolvedDir);
    this.emitActivity(
      {
        type: 'project_created',
        agentName: 'Sistema',
        path: resolvedDir,
        status: 'ok',
        message: `Proyecto creado: ${displayName}`,
      },
      state.ownerUid
    );
    return { ...state.projects.find((p) => p.projectId === projectId)! };
  }

  updateProjectMetadata(
    projectIdOrPath: string,
    patch: {
      name?: string;
      description?: string;
      goal?: string;
      projectType?: ProjectType;
      techStack?: string[];
      customInstructions?: string;
      instructions?: string;
      status?: ProjectStatus;
      archived?: boolean;
      lastAgentAction?: string;
      lastError?: string;
      favorite?: boolean;
      manualState?: ProjectManualState | null;
    },
    ownerUid = 'local'
  ): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const target = this.resolveProjectOrThrow(state, projectIdOrPath);
    const idx = state.projects.findIndex((p) => p.projectId === target.projectId);
    const now = new Date().toISOString();
    const nextInstructions = patch.customInstructions ?? patch.instructions;
    const current = state.projects[idx];
    const wasArchived = Boolean(current.archived);
    const willArchive = patch.archived !== undefined ? Boolean(patch.archived) : wasArchived;
    const nextStatus: ProjectStatus =
      patch.archived === true
        ? 'Archivado'
        : patch.status !== undefined
          ? patch.status
          : patch.archived === false && current.status === 'Archivado'
            ? current.previousStatusBeforeArchive || 'En desarrollo'
            : current.status;
    const updated: ProjectRecord = {
      ...current,
      ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
      ...(patch.goal !== undefined ? { goal: patch.goal.trim() } : {}),
      ...(patch.projectType !== undefined ? { projectType: patch.projectType } : {}),
      ...(patch.techStack !== undefined
        ? { techStack: patch.techStack.map((t) => t.trim()).filter(Boolean) }
        : {}),
      ...(nextInstructions !== undefined
        ? { customInstructions: nextInstructions.trim() }
        : {}),
      status: nextStatus,
      ...(patch.archived !== undefined ? { archived: willArchive } : {}),
      ...(patch.archived === true && !wasArchived
        ? {
            archivedAt: now,
            previousStatusBeforeArchive:
              current.status !== 'Archivado' ? current.status : current.previousStatusBeforeArchive || 'En desarrollo',
          }
        : {}),
      ...(patch.archived === false && wasArchived
        ? { archivedAt: undefined, previousStatusBeforeArchive: undefined }
        : {}),
      ...(patch.lastAgentAction !== undefined ? { lastAgentAction: patch.lastAgentAction } : {}),
      ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
      ...(patch.favorite !== undefined
        ? {
            favorite: Boolean(patch.favorite),
            favoriteAt: patch.favorite ? now : undefined,
          }
        : {}),
      ...(patch.manualState !== undefined
        ? {
            manualState: normalizeProjectManualState(patch.manualState),
            manualStateAt: normalizeProjectManualState(patch.manualState) ? now : undefined,
          }
        : {}),
      updatedAt: now,
      lastSavedAt: now,
    };
    state.projects[idx] = updated;
    if (updated.archived && state.activePath === updated.path) {
      state.activePath =
        state.projects.find((p) => !p.archived && !p.deletedAt)?.path || '';
    }
    this.saveWorkspaceState(state);
    const opAction =
      patch.archived === true && !wasArchived
        ? 'archive_project'
        : patch.archived === false && wasArchived
          ? 'unarchive_project'
          : 'update_project';
    const opDetail =
      opAction === 'archive_project'
        ? `Proyecto archivado conservando todos los archivos (${updated.name})`
        : opAction === 'unarchive_project'
          ? `Proyecto desarchivado (${updated.name})`
          : `Metadatos actualizados (${updated.name})`;
    this.recordOperation(opAction, updated.path, opDetail, 'ok', updated.path, state.ownerUid, {
      projectId: updated.projectId,
      actorType: 'user',
    });
    return { ...updated };
  }

  /**
   * Archiva un proyecto de forma 100% reversible sin eliminar archivos, carpetas, versiones ni backups.
   */
  archiveProject(projectIdOrPath: string, ownerUid = 'local'): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const target = this.resolveProjectOrThrow(state, projectIdOrPath);
    if (target.deletedAt) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        'No puedes archivar un proyecto que está en la papelera. Restáuralo primero.',
        409
      );
    }
    return this.updateProjectMetadata(target.projectId, { archived: true }, state.ownerUid);
  }

  /**
   * Desarchiva un proyecto devolviéndolo exactamente a su estado previo sin modificar archivos.
   */
  unarchiveProject(projectIdOrPath: string, ownerUid = 'local'): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const target = this.resolveProjectOrThrow(state, projectIdOrPath);
    return this.updateProjectMetadata(target.projectId, { archived: false }, state.ownerUid);
  }

  duplicateProject(
    projectIdOrPath: string,
    newName?: string,
    ownerUid = 'local'
  ): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const source = this.resolveProjectOrThrow(
      state,
      projectIdOrPath,
      'Proyecto origen no encontrado.'
    );
    // Fase 27: duplicar un fantasma no crea una copia vacía fingida.
    if (!fs.existsSync(source.path) || !fs.statSync(source.path).isDirectory()) {
      throw new WorkspaceProjectError(
        'LOCAL_FILES_MISSING',
        `No se puede duplicar "${source.name}": su carpeta local no existe en este equipo. Recupéralo primero.`,
        409
      );
    }
    // Fase 27: nombre único («X copia», «X copia 2»…) sin pisar el original
    // ni otra copia; y duplicar no cambia el proyecto activo.
    const desiredName = newName?.trim() || `${source.name} copia`;
    const taken = new Set(state.projects.map((p) => p.name.trim().toLowerCase()));
    let copyName = desiredName;
    for (let i = 2; taken.has(copyName.trim().toLowerCase()) && i < 1000; i += 1) {
      copyName = `${desiredName} ${i}`;
    }
    const previousActivePath = state.activePath;
    const created = this.createStructuredProject(
      {
        name: copyName,
        description: source.description,
        goal: source.goal,
        projectType: source.projectType,
        techStack: source.techStack,
        customInstructions: source.customInstructions,
        initialFiles: [{ path: 'README.md', content: `# ${copyName}\n` }],
      },
      state.ownerUid
    );

    // Byte-exact recursive copy (no 1.5 MB limit, preserves binaries & nested structure)
    const copyErrors: string[] = [];
    const copyRecursive = (srcDir: string) => {
      for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const abs = path.join(srcDir, entry.name);
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          copyRecursive(abs);
          continue;
        }
        if (!entry.isFile()) continue;
        if (isSecretExcludedFilename(entry.name)) continue;
        const rel = path.relative(source.path, abs).split(path.sep).join('/');
        if (rel === 'project.json') continue; // keep new projectId metadata
        try {
          const dst = this.safePath(rel, created.path, false, state.ownerUid);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(abs, dst);
        } catch (err) {
          copyErrors.push(`${rel}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    };
    copyRecursive(source.path);
    invalidateProjectTechInventory(created.path);
    // Restaurar el activo previo: la copia no se vuelve activa sola.
    if (previousActivePath && previousActivePath !== created.path) {
      state.activePath = previousActivePath;
      this.saveWorkspaceState(state);
    }

    if (copyErrors.length > 0) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        `Duplicación incompleta (${copyErrors.length} error(es)): ${copyErrors.slice(0, 3).join('; ')}`,
        500
      );
    }

    this.createProjectVersionSnapshot(
      created.projectId,
      {
        label: `v1 · Copia de ${source.name}`,
        summary: `Copia binaria completa desde ${source.projectId}`,
        actorName: 'Sistema',
        trigger: 'initial',
      },
      state.ownerUid
    );
    return this.getProjectRecord(created.projectId, state.ownerUid) || created;
  }

  trashProject(projectIdOrPath: string, ownerUid = 'local'): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const target = this.resolveProjectOrThrow(state, projectIdOrPath);
    const idx = state.projects.findIndex((p) => p.projectId === target.projectId);
    const now = new Date().toISOString();
    state.projects[idx] = {
      ...state.projects[idx],
      deletedAt: now,
      deletedBy: state.ownerUid,
      updatedAt: now,
    };
    if (state.activePath === target.path) {
      state.activePath =
        state.projects.find((p) => !p.deletedAt && !p.archived)?.path || '';
    }
    this.saveWorkspaceState(state);
    this.recordOperation(
      'trash_project',
      target.path,
      `Movido a papelera conservando todos sus archivos: ${target.name}`,
      'warning',
      target.path,
      state.ownerUid,
      { projectId: target.projectId, actorType: 'user' }
    );
    return { ...state.projects[idx] };
  }

  restoreProject(projectIdOrPath: string, ownerUid = 'local'): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const target = this.resolveProjectOrThrow(
      state,
      projectIdOrPath,
      'Proyecto no encontrado en la papelera.'
    );
    const idx = state.projects.findIndex((p) => p.projectId === target.projectId);
    const current = state.projects[idx];
    const now = new Date().toISOString();
    state.projects[idx] = {
      ...current,
      deletedAt: null,
      deletedBy: undefined,
      archived: false,
      archivedAt: undefined,
      status:
        current.status === 'Archivado'
          ? current.previousStatusBeforeArchive || 'En desarrollo'
          : current.status,
      previousStatusBeforeArchive: undefined,
      updatedAt: now,
    };
    if (!state.activePath) {
      state.activePath = state.projects[idx].path;
    }
    this.saveWorkspaceState(state);
    this.recordOperation(
      'restore_project',
      target.path,
      `Restaurado con todos sus archivos: ${target.name}`,
      'ok',
      target.path,
      state.ownerUid,
      { projectId: target.projectId, actorType: 'user' }
    );
    return { ...state.projects[idx] };
  }

  protected countProjectEntries(rootDir: string): {
    fileCount: number;
    folderCount: number;
    diskFileCount: number;
    diskSizeBytes: number;
    diskUpdatedAt?: string;
  } {
    let fileCount = 0;
    let folderCount = 0;
    // Fase 27: tamaño/fecha reales de disco. fileCount sigue sin sensibles
    // (como antes); disk* cuenta todo lo no ignorado (node_modules/.git
    // fuera, declarado en pantalla) sin nombrar sensibles.
    let diskFileCount = 0;
    let diskSizeBytes = 0;
    let newestMs = 0;
    try {
      newestMs = fs.statSync(rootDir).mtimeMs;
    } catch {
      newestMs = 0;
    }
    const walk = (dir: string, depth: number) => {
      if (depth > 20) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          folderCount += 1;
          walk(path.join(dir, entry.name), depth + 1);
        } else if (entry.isFile()) {
          diskFileCount += 1;
          try {
            const st = fs.statSync(path.join(dir, entry.name));
            diskSizeBytes += st.size;
            if (st.mtimeMs > newestMs) newestMs = st.mtimeMs;
          } catch {
            // archivo desaparecido a mitad del conteo: no inventar tamaño
          }
          if (isSensitiveFilename(entry.name)) continue;
          fileCount += 1;
        }
      }
    };
    walk(rootDir, 0);
    return {
      fileCount,
      folderCount,
      diskFileCount,
      diskSizeBytes,
      ...(newestMs > 0 ? { diskUpdatedAt: new Date(newestMs).toISOString() } : {}),
    };
  }

  protected countDeletedBackups(rootDir: string, ownerUid = 'local'): number {
    const bucket = this.getBackupBucket(rootDir, ownerUid);
    const bucketDir = path.join(BACKUPS_ROOT, bucket);
    if (!fs.existsSync(bucketDir)) return 0;
    let count = 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(bucketDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    const walkSub = (dir: string) => {
      let subEntries: fs.Dirent[];
      try {
        subEntries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of subEntries) {
        if (e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walkSub(full);
        else if (e.isFile() && !e.name.endsWith('.manifest.json')) count += 1;
      }
    };
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      if (e.name.startsWith('before-delete-')) {
        walkSub(path.join(bucketDir, e.name));
      }
    }
    return count;
  }

  protected touchProjectTimestamp(state: OwnerWorkspaceState, root: string, actionLabel?: string): void {
    const resolved = path.resolve(root);
    const idx = state.projects.findIndex((p) => p.path === resolved);
    if (idx < 0) return;
    const now = new Date().toISOString();
    state.projects[idx] = {
      ...state.projects[idx],
      updatedAt: now,
      lastSavedAt: now,
      lastActivityAt: now,
      ...(actionLabel ? { lastAgentAction: actionLabel.slice(0, 240) } : {}),
    };
    this.saveWorkspaceState(state);
    invalidateProjectTechInventory(resolved);
  }

  protected readMetadataMarker(dir: string): {
    projectId?: string;
    source?: string;
    recoveryOutcome?: string;
  } | null {
    const markerPath = path.join(dir, '.minato-project.json');
    try {
      if (!fs.existsSync(markerPath) || !fs.statSync(markerPath).isFile()) return null;
      const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf-8')) as Record<string, unknown>;
      return {
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId : undefined,
        source: typeof parsed.source === 'string' ? parsed.source : undefined,
        recoveryOutcome: typeof parsed.recoveryOutcome === 'string' ? parsed.recoveryOutcome : undefined,
      };
    } catch {
      return null;
    }
  }

  protected isMetadataStubOnlyDir(dir: string, knownFileCount?: number): boolean {
    const count = knownFileCount !== undefined ? knownFileCount : this.countProjectEntries(dir).fileCount;
    if (count === 0) return true;
    if (count > 2) return false;
    const marker = this.readMetadataMarker(dir);
    if (!marker) return false;
    const isStubSource =
      marker.source === 'firebase_metadata_recovery' ||
      marker.source === 'firebase_metadata_only' ||
      marker.recoveryOutcome === 'metadata_only' ||
      marker.recoveryOutcome === 'pending_source_import';
    if (!isStubSource) return false;
    try {
      const entries = fs.readdirSync(dir).filter((name) => name !== '.DS_Store');
      return entries.every((name) => name === '.minato-project.json' || name === 'README.md');
    } catch {
      return false;
    }
  }

  protected computeSafeProjectSlug(name: string, projectId: string): string {
    return (
      name
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64) ||
      projectId
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .slice(0, 64) ||
      'proyecto'
    );
  }

  protected collectBackupCandidatesForPath(
    candidateRoot: string,
    ownerUid: string
  ): Array<{
    relativePath: string;
    backupFilePath: string;
    timestamp: string;
    sortTimestampMs: number;
    size: number;
    sha256?: string;
    isDeleted: boolean;
    bucket: string;
  }> {
    const bucket = this.getBackupBucket(candidateRoot, ownerUid);
    const bucketDir = path.join(BACKUPS_ROOT, bucket);
    if (!fs.existsSync(bucketDir) || !isStrictlyInsideRoot(bucketDir, BACKUPS_ROOT)) {
      return [];
    }
    const latestByRel = new Map<
      string,
      {
        relativePath: string;
        backupFilePath: string;
        timestamp: string;
        sortTimestampMs: number;
        size: number;
        sha256?: string;
        isDeleted: boolean;
        bucket: string;
      }
    >();

    const parseBackupTimestampMs = (ts: string, fallbackMtimeMs: number): number => {
      const m = ts.match(/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
      if (m) {
        const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
        const parsed = Date.parse(iso);
        if (!Number.isNaN(parsed)) return parsed;
      }
      return fallbackMtimeMs;
    };

    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!entry.isFile() || entry.name.endsWith('.manifest.json')) continue;
        const relParts = path.relative(bucketDir, full).split(path.sep);
        if (relParts.length < 2) continue;
        const tsDir = relParts[0];
        if (tsDir.startsWith('before-restore-') || tsDir.includes('_before_restore')) {
          continue;
        }
        const relPath = relParts.slice(1).join('/');
        if (!relPath || relPath.startsWith('..') || path.isAbsolute(relPath)) continue;
        const baseName = relParts[relParts.length - 1];
        if (isSensitiveFilename(baseName)) continue;

        let manifest: BackupManifest | null = null;
        const manifestPath = `${full}.manifest.json`;
        if (fs.existsSync(manifestPath)) {
          try {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as BackupManifest;
          } catch {
            manifest = null;
          }
        }
        if (
          manifest?.project_path &&
          path.resolve(manifest.project_path) !== path.resolve(candidateRoot)
        ) {
          continue;
        }
        let stat: fs.Stats;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        if (manifest?.sha256) {
          try {
            const actualSha = computeFileSha256(full);
            if (actualSha !== manifest.sha256) {
              continue;
            }
          } catch {
            continue;
          }
        }
        const sortTimestampMs = parseBackupTimestampMs(tsDir, stat.mtimeMs);
        const prev = latestByRel.get(relPath);
        if (!prev || sortTimestampMs > prev.sortTimestampMs || (sortTimestampMs === prev.sortTimestampMs && tsDir > prev.timestamp)) {
          latestByRel.set(relPath, {
            relativePath: relPath,
            backupFilePath: full,
            timestamp: tsDir,
            sortTimestampMs,
            size: stat.size,
            sha256: manifest?.sha256,
            isDeleted: tsDir.startsWith('before-delete-'),
            bucket,
          });
        }
      }
    };

    walk(bucketDir);
    return Array.from(latestByRel.values()).sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  }
}
