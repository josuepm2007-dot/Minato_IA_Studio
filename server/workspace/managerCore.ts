// WorkspaceManager (capa núcleo): estado, constructor, auto-snapshot/backup, outbox de artefactos y sincronización remota.
// Extraído de server/workspace.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { BackupRecord, FileChangeAttribution, LiveStudioActivityEvent, OperationRecord, ProjectActivitySummary, ProjectErrorCode, ProjectRecord, ProjectRecoveryConflict, ProjectRecoveryReport, ProjectRecoverySourceCheck, ProjectRecoverySourceKind, ProjectRecoveryVersionSummary, ProjectStatus, ProjectTechInventory, ProjectType, ProjectVersionSnapshot, WorkspaceFileEntry, WorkspaceProject, WorkspaceSearchMatch } from '../types.ts';
import { EventEmitter } from 'node:events';
import { GitHubArtifactStore, LocalCasArtifactStore, buildProjectManifestSync, computeFileSha256ChunkedSync, isSecretExcludedFilename, safeSegment, verifyDirectoryAgainstManifest, type ArtifactAdapterStatus, type ArtifactPersistenceStatus, type ArtifactVerifyResult, type ProjectArtifactManifest, type ProjectArtifactStore, type RemoteBackupStateCode } from '../persistence/projectArtifactStore.ts';
import { ArtifactSyncOutbox, parseVersionNumberFromId, type ProjectPersistenceRecord } from '../persistence/artifactOutbox.ts';
import type { LiveStudioSyncCoordinator } from '../liveStudioSync.ts';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import { ARTIFACTS_ROOT, BACKUPS_ROOT, DATA_ROOT, IGNORED_DIRS, IS_EPHEMERAL_CONTAINER, OwnerWorkspaceState, SANDBOX_ROOT, SHOULD_PERSIST_WORKSPACE_STATE, VERSIONS_ROOT, WORKSPACE_STATE_FILE, WorkspaceActor, WorkspaceProjectError, ZipImportOptions, ZipImportReport, computeBufferSha256, isStrictlyInsideRoot, normalizeOwnerUid, safeOwnerSlug } from './foundation.ts';

export abstract class WorkspaceManagerCoreLayer {
  protected ownerStates = new Map<string, OwnerWorkspaceState>();
  protected backupIndex = new Map<string, BackupRecord>();
  protected events = new EventEmitter();
  protected artifactStore: LocalCasArtifactStore;
  protected remoteArtifactStore: ProjectArtifactStore;
  protected artifactOutbox: ArtifactSyncOutbox;
  protected autoSnapshotTimers = new Map<string, ReturnType<typeof setTimeout>>();
  protected autoBackupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  protected lastAllocatedVersionNumbers = new Map<string, number>();
  protected remoteHighWaterVersionNumbers = new Map<string, number>();
  protected snapshotSeqCounter = 0;
  protected syncCoordinator?: LiveStudioSyncCoordinator;

  setSyncCoordinator(coordinator: LiveStudioSyncCoordinator): void {
    this.syncCoordinator = coordinator;
  }

  getSyncCoordinator(): LiveStudioSyncCoordinator | undefined {
    return this.syncCoordinator;
  }

  constructor(options?: { remoteArtifactStore?: ProjectArtifactStore; persistOutbox?: boolean }) {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
    fs.mkdirSync(VERSIONS_ROOT, { recursive: true });
    fs.mkdirSync(ARTIFACTS_ROOT, { recursive: true });
    this.artifactStore = new LocalCasArtifactStore(DATA_ROOT, {
      isEphemeral: IS_EPHEMERAL_CONTAINER,
    });
    this.remoteArtifactStore = options?.remoteArtifactStore || new GitHubArtifactStore();
    this.artifactOutbox = new ArtifactSyncOutbox(DATA_ROOT, this.remoteArtifactStore, {
      shouldPersist: options?.persistOutbox ?? SHOULD_PERSIST_WORKSPACE_STATE,
    });
    if (IS_EPHEMERAL_CONTAINER && process.env.NODE_ENV !== 'test') {
      console.warn(
        '[Minato Workspace] ADVERTENCIA: El directorio de datos usa almacenamiento efímero sin volumen persistente configurado (MINATO_DATA_DIR). El almacén CAS local protege entre reinicios de proceso del mismo contenedor, pero no ante reemplazo de instancia.'
      );
    }
    this.getOrCreateOwnerState('local');
  }

  protected scheduleAutoSnapshot(
    ownerUid: string,
    projectPath: string,
    reasonLabel: string,
    trigger: ProjectVersionSnapshot['trigger'] = 'file_edit'
  ): void {
    const rec = this.getProjectRecord(projectPath, ownerUid);
    if (!rec || rec.deletedAt) return;
    const key = `${rec.ownerUid}::${rec.projectId}`;
    const prevTimer = this.autoSnapshotTimers.get(key);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      this.autoSnapshotTimers.delete(key);
      try {
        const latestRec = this.getProjectRecord(rec.projectId, rec.ownerUid);
        if (!latestRec || latestRec.deletedAt || !fs.existsSync(latestRec.path)) return;
        if (this.isMetadataStubOnlyDir(latestRec.path)) return;
        const latestCas = this.artifactStore.listProjectVersionsSync(
          latestRec.ownerUid,
          latestRec.projectId
        )[0];
        const preview = buildProjectManifestSync(latestRec.path, {
          projectId: latestRec.projectId,
          ownerUid: latestRec.ownerUid,
          versionId: 'probe',
          versionNumber: 0,
          label: 'probe',
          summary: '',
          actorName: 'Sistema',
          trigger,
          ignoredDirs: IGNORED_DIRS,
        });
        const dirsEqual =
          JSON.stringify(preview.directories || []) ===
          JSON.stringify(latestCas?.directories || []);
        if (latestCas && latestCas.treeHash === preview.treeHash && dirsEqual) {
          return;
        }
        this.createProjectVersionSnapshot(
          latestRec.projectId,
          {
            label: reasonLabel,
            summary: 'Snapshot automático de protección de cambios',
            actorName: trigger === 'agent' ? 'Agente' : 'Sistema',
            trigger,
          },
          latestRec.ownerUid
        );
      } catch {
        // Auto-snapshot failure must never crash background timer
      }
    }, 350);
    timer.unref?.();
    this.autoSnapshotTimers.set(key, timer);
  }

  scheduleAutoBackup(ownerUid: string, projectId: string): void {
    if (!this.remoteArtifactStore.getStatus().configured) return;
    const normUid = normalizeOwnerUid(ownerUid);
    const key = `${normUid}::${projectId}`;
    const prevTimer = this.autoBackupTimers.get(key);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      this.autoBackupTimers.delete(key);
      void this.flushArtifactOutbox({ ownerUid: normUid, projectId }).catch(() => {
        // Retry automatically via outbox backoff / periodic timer
      });
    }, 150);
    timer.unref?.();
    this.autoBackupTimers.set(key, timer);
  }

  protected syncOutboxStatusesToState(ownerUid?: string): void {
    for (const [uid, st] of this.ownerStates.entries()) {
      if (ownerUid && uid !== normalizeOwnerUid(ownerUid)) continue;
      let changed = false;
      st.projects = st.projects.map((p) => {
        const outboxRec = this.artifactOutbox.getProjectStatus(st.ownerUid, p.projectId);
        if (!outboxRec) return p;
        if (
          p.persistenceStatus !== outboxRec.persistenceStatus ||
          p.lastRemoteBackupAt !== outboxRec.lastRemoteBackupAt ||
          p.lastRemoteVersionId !== outboxRec.lastRemoteVersionId ||
          p.lastVerifiedAt !== outboxRec.lastVerifiedAt ||
          p.lastBackupError !== outboxRec.lastError
        ) {
          changed = true;
          return {
            ...p,
            persistenceStatus: outboxRec.persistenceStatus,
            ...(outboxRec.lastRemoteBackupAt ? { lastRemoteBackupAt: outboxRec.lastRemoteBackupAt } : {}),
            ...(outboxRec.lastRemoteVersionId ? { lastRemoteVersionId: outboxRec.lastRemoteVersionId } : {}),
            ...(outboxRec.lastVerifiedAt ? { lastVerifiedAt: outboxRec.lastVerifiedAt } : {}),
            lastBackupError: outboxRec.lastError,
          };
        }
        return p;
      });
      if (changed) {
        this.saveWorkspaceState(st);
      }
    }
  }

  getArtifactStoreRoot(): string {
    return this.artifactStore.getRootDir();
  }

  getPersistenceSystemStatus(): {
    adapters: ArtifactAdapterStatus[];
    remoteConfigured: boolean;
    remoteStateCode: RemoteBackupStateCode;
    pendingBackups: number;
    failedBackups: number;
    ephemeralContainerWarning: boolean;
    lastStoreError: string | null;
    requiresBilling: false;
  } {
    const adapters = [
      this.artifactStore.getStatus(),
      this.remoteArtifactStore.getStatus(),
    ];
    const summary = this.artifactOutbox.getSummary(adapters, IS_EPHEMERAL_CONTAINER);
    const remoteStateCode: RemoteBackupStateCode =
      this.remoteArtifactStore instanceof GitHubArtifactStore
        ? this.remoteArtifactStore.getRemoteStateCode()
        : summary.remoteConfigured
          ? summary.failedBackups > 0
            ? 'REMOTE_BACKUP_FAILED'
            : 'BACKUP_REMOTE_VERIFIED'
          : 'REMOTE_BACKUP_NOT_CONFIGURED';
    return {
      ...summary,
      remoteStateCode,
    };
  }

  async flushArtifactOutbox(options?: {
    ownerUid?: string;
    projectId?: string;
    forceRetry?: boolean;
  }): Promise<{ processed: number; succeeded: number; failed: number }> {
    for (const [k, t] of this.autoBackupTimers.entries()) {
      const [tUid, tPid] = k.split('::');
      if (
        (!options?.ownerUid || tUid === normalizeOwnerUid(options.ownerUid)) &&
        (!options?.projectId || tPid === options.projectId)
      ) {
        clearTimeout(t);
        this.autoBackupTimers.delete(k);
      }
    }
    const res = await this.artifactOutbox.flushPending(
      (ownerUid, projectId, versionId) =>
        this.artifactStore.getVersionManifest(ownerUid, projectId, versionId),
      {
        ...options,
        readBlobBuffer: (ownerUid, sha256) =>
          this.artifactStore.readBlobBufferSync(ownerUid, sha256),
      }
    );
    this.syncOutboxStatusesToState(options?.ownerUid);
    return res;
  }

  getPendingRemoteBackupOwners(): string[] {
    return this.artifactOutbox.listOwnerUidsWithPending();
  }

  async listRemoteBackedUpProjects(
    ownerUid: string,
    options?: { includeDiagnostics?: boolean }
  ): Promise<string[]> {
    if (typeof this.remoteArtifactStore.listBackedUpProjects === 'function') {
      return this.remoteArtifactStore.listBackedUpProjects(ownerUid, options);
    }
    return [];
  }

  async listRemoteProjectVersions(
    ownerUid: string,
    projectId: string
  ): Promise<ProjectArtifactManifest[]> {
    if (!this.remoteArtifactStore.getStatus().configured) return [];
    return this.remoteArtifactStore.listProjectVersions(ownerUid, projectId);
  }

  /**
   * Non-destructive dry-run verification of a remote GitHub backup version.
   * Downloads and restores strictly into an isolated os.tmpdir() directory,
   * recomputes per-file SHA-256 and treeHash via verifyDirectoryAgainstManifest,
   * never modifies any user project or workspace state, and always deletes the
   * temporary directory in `finally`.
   */
  async dryRunVerifyRemoteVersion(
    ownerUid: string,
    projectId: string,
    versionId: string
  ): Promise<{
    ok: boolean;
    status: 'verified' | 'missing' | 'partial' | 'corrupted' | 'unconfigured' | 'failed';
    projectId: string;
    versionId: string;
    executedAt: string;
    durationMs: number;
    nonDestructive: true;
    tempCleaned: boolean;
    expectedFileCount: number;
    verifiedFileCount: number;
    expectedTotalBytes: number;
    verifiedTotalBytes: number;
    expectedTreeHash: string;
    actualTreeHash: string;
    treeHashMatch: boolean;
    missingFiles: string[];
    corruptedFiles: Array<{ path: string; expectedSha256: string; actualSha256: string }>;
    extraFiles: string[];
    files: Array<{
      path: string;
      expectedSize: number;
      actualSize: number | null;
      expectedSha256: string;
      actualSha256: string | null;
      matched: boolean;
    }>;
    detail: string;
  }> {
    const startMs = Date.now();
    const executedAt = new Date().toISOString();
    const safeIdRe = /^[A-Za-z0-9._-]{1,128}$/;
    const cleanProjectId = String(projectId || '').trim();
    const cleanVersionId = String(versionId || '').trim();
    if (
      !safeIdRe.test(cleanProjectId) ||
      !safeIdRe.test(cleanVersionId) ||
      cleanProjectId.includes('..') ||
      cleanVersionId.includes('..')
    ) {
      throw new WorkspaceProjectError(
        'PROJECT_PATH_UNSAFE',
        'Identificador de proyecto o versión inválido para verificación en seco.',
        400
      );
    }

    if (!this.remoteArtifactStore.getStatus().configured) {
      return {
        ok: false,
        status: 'unconfigured',
        projectId: cleanProjectId,
        versionId: cleanVersionId,
        executedAt,
        durationMs: Date.now() - startMs,
        nonDestructive: true,
        tempCleaned: true,
        expectedFileCount: 0,
        verifiedFileCount: 0,
        expectedTotalBytes: 0,
        verifiedTotalBytes: 0,
        expectedTreeHash: '',
        actualTreeHash: '',
        treeHashMatch: false,
        missingFiles: [],
        corruptedFiles: [],
        extraFiles: [],
        files: [],
        detail: 'El respaldo remoto no está configurado en el servidor.',
      };
    }

    const manifest = await this.remoteArtifactStore.getVersionManifest(
      ownerUid,
      cleanProjectId,
      cleanVersionId
    );
    if (!manifest) {
      return {
        ok: false,
        status: 'missing',
        projectId: cleanProjectId,
        versionId: cleanVersionId,
        executedAt,
        durationMs: Date.now() - startMs,
        nonDestructive: true,
        tempCleaned: true,
        expectedFileCount: 0,
        verifiedFileCount: 0,
        expectedTotalBytes: 0,
        verifiedTotalBytes: 0,
        expectedTreeHash: '',
        actualTreeHash: '',
        treeHashMatch: false,
        missingFiles: [],
        corruptedFiles: [],
        extraFiles: [],
        files: [],
        detail: 'No se encontró el manifiesto remoto para esta versión en GitHub.',
      };
    }

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-dry-run-'));
    const restoreDir = path.join(tempRoot, 'restored');
    let tempCleaned = false;
    let outcome: {
      ok: boolean;
      status: 'verified' | 'missing' | 'partial' | 'corrupted' | 'unconfigured' | 'failed';
      projectId: string;
      versionId: string;
      executedAt: string;
      durationMs: number;
      nonDestructive: true;
      tempCleaned: boolean;
      expectedFileCount: number;
      verifiedFileCount: number;
      expectedTotalBytes: number;
      verifiedTotalBytes: number;
      expectedTreeHash: string;
      actualTreeHash: string;
      treeHashMatch: boolean;
      missingFiles: string[];
      corruptedFiles: Array<{ path: string; expectedSha256: string; actualSha256: string }>;
      extraFiles: string[];
      files: Array<{
        path: string;
        expectedSize: number;
        actualSize: number | null;
        expectedSha256: string;
        actualSha256: string | null;
        matched: boolean;
      }>;
      detail: string;
    };
    try {
      const restoreRes = await this.remoteArtifactStore.restoreVersionToDir(
        ownerUid,
        cleanProjectId,
        cleanVersionId,
        restoreDir,
        { replaceAll: true }
      );

      if (!restoreRes.ok) {
        const corruptedMap = new Map(
          restoreRes.corruptedFiles.map((c) => [c.path, c.actualSha256])
        );
        const filesSummary = manifest.files.slice(0, 200).map((fm) => ({
          path: fm.path,
          expectedSize: fm.size,
          actualSize: null,
          expectedSha256: fm.sha256,
          actualSha256: corruptedMap.get(fm.path) ?? null,
          matched: false,
        }));
        const status: 'missing' | 'corrupted' | 'partial' | 'failed' =
          restoreRes.corruptedFiles.length > 0
            ? 'corrupted'
            : restoreRes.missingFiles.length > 0
              ? 'partial'
              : restoreRes.status === 'SOURCE_MISSING'
                ? 'missing'
                : 'failed';
        outcome = {
          ok: false,
          status,
          projectId: cleanProjectId,
          versionId: cleanVersionId,
          executedAt,
          durationMs: Date.now() - startMs,
          nonDestructive: true,
          tempCleaned: false,
          expectedFileCount: manifest.files.length,
          verifiedFileCount: 0,
          expectedTotalBytes: manifest.totalBytes,
          verifiedTotalBytes: 0,
          expectedTreeHash: manifest.treeHash,
          actualTreeHash: '',
          treeHashMatch: false,
          missingFiles: restoreRes.missingFiles,
          corruptedFiles: restoreRes.corruptedFiles,
          extraFiles: [],
          files: filesSummary,
          detail: restoreRes.detail,
        };
      } else {
        const verifyRes = verifyDirectoryAgainstManifest(restoreDir, manifest, {
          ignoreExtra: false,
        });

        const missingSet = new Set(verifyRes.missingFiles);
        const corruptedMap = new Map(
          verifyRes.corruptedFiles.map((c) => [c.path, c.actualSha256])
        );
        let verifiedFileCount = 0;
        let verifiedTotalBytes = 0;
        const filesSummary: Array<{
          path: string;
          expectedSize: number;
          actualSize: number | null;
          expectedSha256: string;
          actualSha256: string | null;
          matched: boolean;
        }> = [];

        for (const fm of manifest.files) {
          let actualSize: number | null = null;
          let actualSha256: string | null = null;
          let matched = false;
          if (!missingSet.has(fm.path)) {
            const abs = path.resolve(restoreDir, ...fm.path.split('/'));
            if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
              const st = fs.statSync(abs);
              actualSize = st.size;
              actualSha256 = corruptedMap.get(fm.path) || computeFileSha256ChunkedSync(abs);
              matched = actualSize === fm.size && actualSha256 === fm.sha256;
              if (matched) {
                verifiedFileCount += 1;
                verifiedTotalBytes += actualSize;
              }
            }
          }
          if (filesSummary.length < 200) {
            filesSummary.push({
              path: fm.path,
              expectedSize: fm.size,
              actualSize,
              expectedSha256: fm.sha256,
              actualSha256,
              matched,
            });
          }
        }

        const treeHashMatch = verifyRes.actualTreeHash === manifest.treeHash;
        const ok =
          verifyRes.ok &&
          treeHashMatch &&
          verifyRes.missingFiles.length === 0 &&
          verifyRes.corruptedFiles.length === 0 &&
          verifyRes.extraFiles.length === 0 &&
          verifiedFileCount === manifest.files.length &&
          verifiedTotalBytes === manifest.totalBytes;

        if (ok && this.remoteArtifactStore instanceof GitHubArtifactStore) {
          this.remoteArtifactStore.markVerified();
        }

        outcome = {
          ok,
          status: ok ? 'verified' : verifyRes.corruptedFiles.length > 0 ? 'corrupted' : 'partial',
          projectId: cleanProjectId,
          versionId: cleanVersionId,
          executedAt,
          durationMs: Date.now() - startMs,
          nonDestructive: true,
          tempCleaned: false,
          expectedFileCount: manifest.files.length,
          verifiedFileCount,
          expectedTotalBytes: manifest.totalBytes,
          verifiedTotalBytes,
          expectedTreeHash: manifest.treeHash,
          actualTreeHash: verifyRes.actualTreeHash,
          treeHashMatch,
          missingFiles: verifyRes.missingFiles,
          corruptedFiles: verifyRes.corruptedFiles,
          extraFiles: verifyRes.extraFiles,
          files: filesSummary,
          detail: ok
            ? `Restauración en seco verificada en directorio temporal aislado (${verifiedFileCount}/${manifest.files.length} archivo(s), SHA-256 y hash de árbol coincidentes). No se modificó ningún proyecto.`
            : `Verificación en seco con discrepancias: ${verifyRes.missingFiles.length} faltante(s), ${verifyRes.corruptedFiles.length} corrupto(s), ${verifyRes.extraFiles.length} adicional(es).`,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      outcome = {
        ok: false,
        status: 'failed',
        projectId: cleanProjectId,
        versionId: cleanVersionId,
        executedAt,
        durationMs: Date.now() - startMs,
        nonDestructive: true,
        tempCleaned: false,
        expectedFileCount: manifest.files.length,
        verifiedFileCount: 0,
        expectedTotalBytes: manifest.totalBytes,
        verifiedTotalBytes: 0,
        expectedTreeHash: manifest.treeHash,
        actualTreeHash: '',
        treeHashMatch: false,
        missingFiles: [],
        corruptedFiles: [],
        extraFiles: [],
        files: [],
        detail: `No se pudo completar la verificación en seco: ${msg}`,
      };
    } finally {
      try {
        if (fs.existsSync(tempRoot)) {
          fs.rmSync(tempRoot, { recursive: true, force: true });
        }
        tempCleaned = !fs.existsSync(tempRoot);
      } catch {
        tempCleaned = false;
      }
    }
    return { ...outcome, tempCleaned };
  }

  /**
   * Audits all local & CAS projects owned by `ownerUid`, skips internal diagnostics,
   * trashed projects, and metadata-only stubs, enqueues missing versions via
   * ArtifactSyncOutbox, uploads them from LocalCasArtifactStore (by SHA-256),
   * refuses to overwrite conflicting remote versions, and verifies every uploaded
   * version via remote GET + SHA-256/treeHash.
   */
  async syncExistingProjectsToRemote(
    ownerUid = 'local',
    options?: { dryRun?: boolean }
  ): Promise<{
    ok: boolean;
    executedAt: string;
    ownerUid: string;
    dataRoot: string;
    remoteConfigured: boolean;
    dryRun: boolean;
    localProjectsFound: number;
    realProjectsFound: number;
    projectsBackedUp: number;
    projectsAlreadySynced: number;
    filesSynced: number;
    versionsBackedUp: string[];
    versionsAlreadyVerified: string[];
    skippedProjects: Array<{ projectId: string; name?: string; reason: string; detail: string }>;
    errors: Array<{ projectId: string; versionId?: string; message: string }>;
    remoteVerification: Array<{
      projectId: string;
      versionId: string;
      ok: boolean;
      status: string;
      checkedFiles: number;
      treeHash: string;
      detail: string;
    }>;
    systemStatus: ReturnType<WorkspaceManagerCoreLayer['getPersistenceSystemStatus']>;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const executedAt = new Date().toISOString();
    const dryRun = Boolean(options?.dryRun);
    const remoteConfigured = Boolean(this.remoteArtifactStore.getStatus().configured);

    const skippedProjects: Array<{ projectId: string; name?: string; reason: string; detail: string }> = [];
    const errors: Array<{ projectId: string; versionId?: string; message: string }> = [];
    const remoteVerification: Array<{
      projectId: string;
      versionId: string;
      ok: boolean;
      status: string;
      checkedFiles: number;
      treeHash: string;
      detail: string;
    }> = [];
    const versionsBackedUp: string[] = [];
    const versionsAlreadyVerified: string[] = [];
    let filesSynced = 0;

    const isInternalSyntheticId = (projectId: string): boolean => {
      const lower = projectId.toLowerCase();
      return (
        lower === '_diagnostics' ||
        lower.startsWith('_e2e_backup_test_') ||
        lower.startsWith('.restore-staging-') ||
        lower.startsWith('.gh-restore-staging-') ||
        lower.startsWith('.')
      );
    };

    // 1. Discover candidates from workspace state AND LocalCasArtifactStore
    const candidates = new Map<
      string,
      {
        projectId: string;
        name?: string;
        sourceDir?: string;
        deletedAt?: string;
        fromState: boolean;
      }
    >();

    for (const p of state.projects) {
      candidates.set(p.projectId, {
        projectId: p.projectId,
        name: p.name,
        sourceDir: p.path,
        deletedAt: p.deletedAt || undefined,
        fromState: true,
      });
    }

    for (const casProjectId of this.artifactStore.listProjectsSync(state.ownerUid)) {
      if (!candidates.has(casProjectId)) {
        candidates.set(casProjectId, {
          projectId: casProjectId,
          name: casProjectId,
          fromState: false,
        });
      }
    }

    const localProjectsFound = candidates.size;
    const realProjects: Array<{
      projectId: string;
      name: string;
      sourceDir?: string;
      casVersions: ProjectArtifactManifest[];
      needsLocalSnapshot: boolean;
      localFileCount: number;
    }> = [];

    for (const item of candidates.values()) {
      if (isInternalSyntheticId(item.projectId)) {
        skippedProjects.push({
          projectId: item.projectId,
          name: item.name,
          reason: 'test_or_diagnostic',
          detail: 'Directorio interno de diagnóstico o prueba E2E; excluido de proyectos reales.',
        });
        continue;
      }

      if (item.deletedAt) {
        skippedProjects.push({
          projectId: item.projectId,
          name: item.name,
          reason: 'trashed',
          detail: 'Proyecto en papelera; omitido para evitar respaldos no deseados.',
        });
        continue;
      }

      const casVersions = this.artifactStore
        .listProjectVersionsSync(state.ownerUid, item.projectId)
        .slice()
        .sort((a, b) => {
          if (a.versionNumber !== b.versionNumber) return a.versionNumber - b.versionNumber;
          return a.createdAt.localeCompare(b.createdAt);
        }); // strictly oldest -> newest

      const hasLocalDir = Boolean(
        item.sourceDir && fs.existsSync(item.sourceDir) && fs.statSync(item.sourceDir).isDirectory()
      );
      const localCount = hasLocalDir && item.sourceDir ? this.countProjectEntries(item.sourceDir).fileCount : 0;
      const isStubOnly =
        hasLocalDir && item.sourceDir ? this.isMetadataStubOnlyDir(item.sourceDir, localCount) : false;

      if (casVersions.length === 0 && !hasLocalDir) {
        skippedProjects.push({
          projectId: item.projectId,
          name: item.name,
          reason: 'source_missing',
          detail: 'Solo existe registro de metadatos; no se encontraron archivos locales ni blobs en CAS.',
        });
        continue;
      }

      if (casVersions.length === 0 && isStubOnly) {
        skippedProjects.push({
          projectId: item.projectId,
          name: item.name,
          reason: 'metadata_only',
          detail: 'La carpeta contiene únicamente metadatos (.minato-project.json / README.md) sin código fuente.',
        });
        continue;
      }

      let needsLocalSnapshot = false;
      if (hasLocalDir && !isStubOnly && item.sourceDir) {
        const probeManifest = buildProjectManifestSync(item.sourceDir, {
          projectId: item.projectId,
          ownerUid: state.ownerUid,
          versionId: 'probe',
          versionNumber: 0,
          label: 'probe',
          summary: '',
          actorName: 'Sistema',
          trigger: 'manual',
          ignoredDirs: IGNORED_DIRS,
        });
        if (probeManifest.fileCount === 0 && casVersions.length === 0) {
          skippedProjects.push({
            projectId: item.projectId,
            name: item.name,
            reason: 'empty_or_excluded_only',
            detail: 'No contiene archivos respaldables (solo archivos excluidos o vacíos).',
          });
          continue;
        }
        needsLocalSnapshot =
          probeManifest.fileCount > 0 &&
          !casVersions.some((v) => v.treeHash === probeManifest.treeHash);
      }

      realProjects.push({
        projectId: item.projectId,
        name: item.name || item.projectId,
        sourceDir: hasLocalDir && !isStubOnly ? item.sourceDir : undefined,
        casVersions,
        needsLocalSnapshot,
        localFileCount: localCount,
      });
    }

    const realProjectsFound = realProjects.length;
    const backedUpProjectIds = new Set<string>();
    const alreadySyncedProjectIds = new Set<string>();
    const queuedVersions: Array<{ projectId: string; manifest: ProjectArtifactManifest }> = [];

    if (!dryRun && remoteConfigured) {
      for (const proj of realProjects) {
        // Ensure latest local state is captured in LocalCasArtifactStore without mutating sourceDir
        if (proj.needsLocalSnapshot && proj.sourceDir) {
          try {
            this.createProjectVersionSnapshot(
              proj.projectId,
              {
                label: 'Respaldo inicial',
                summary: 'Sincronización inicial hacia GitHub privado',
                actorName: 'Sistema',
                trigger: 'manual',
                enqueueRemote: false,
              },
              state.ownerUid
            );
            proj.casVersions = this.artifactStore
              .listProjectVersionsSync(state.ownerUid, proj.projectId)
              .slice()
              .sort((a, b) => {
                if (a.versionNumber !== b.versionNumber) return a.versionNumber - b.versionNumber;
                return a.createdAt.localeCompare(b.createdAt);
              });
          } catch (err) {
            errors.push({
              projectId: proj.projectId,
              message: `Error creando snapshot local CAS: ${err instanceof Error ? err.message : String(err)}`,
            });
            continue;
          }
        }

        let projectAllAlreadySynced = proj.casVersions.length > 0;
        let projectHadQueue = false;
        let projectHadError = false;

        for (const manifest of proj.casVersions) {
          const casCheck = this.artifactStore.verifyVersionSync(
            state.ownerUid,
            proj.projectId,
            manifest.versionId
          );
          if (!casCheck.ok) {
            projectAllAlreadySynced = false;
            projectHadError = true;
            errors.push({
              projectId: proj.projectId,
              versionId: manifest.versionId,
              message: `Integridad CAS comprometida; omitida de subida: ${casCheck.detail}`,
            });
            continue;
          }

          let remoteManifest: ProjectArtifactManifest | null = null;
          try {
            remoteManifest = await this.remoteArtifactStore.getVersionManifest(
              state.ownerUid,
              proj.projectId,
              manifest.versionId
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            projectAllAlreadySynced = false;
            projectHadError = true;
            errors.push({
              projectId: proj.projectId,
              versionId: manifest.versionId,
              message: msg,
            });
            // Fail fast on missing Firebase Auth token without hammering remaining versions
            if (/AUTH_REQUIRED|FIREBASE_TOKEN_UNAVAILABLE/i.test(msg)) {
              return {
                ok: false,
                executedAt,
                ownerUid: state.ownerUid,
                dataRoot: DATA_ROOT,
                remoteConfigured,
                dryRun,
                localProjectsFound,
                realProjectsFound,
                projectsBackedUp: 0,
                projectsAlreadySynced: 0,
                filesSynced: 0,
                versionsBackedUp: [],
                versionsAlreadyVerified: [],
                skippedProjects,
                errors,
                remoteVerification,
                systemStatus: this.getPersistenceSystemStatus(),
              };
            }
            continue;
          }

          if (remoteManifest) {
            this.recordRemoteVersionHighWater(
              state.ownerUid,
              proj.projectId,
              Math.max(
                remoteManifest.versionNumber || 0,
                parseVersionNumberFromId(remoteManifest.versionId)
              )
            );
            if (remoteManifest.treeHash !== manifest.treeHash) {
              projectAllAlreadySynced = false;
              projectHadError = true;
              errors.push({
                projectId: proj.projectId,
                versionId: manifest.versionId,
                message: `Conflicto de versión remota: ${manifest.versionId} ya existe en GitHub con treeHash ${remoteManifest.treeHash.slice(0, 12)} (local ${manifest.treeHash.slice(0, 12)}). No se sobrescribió.`,
              });
              continue;
            }
            const verifyExisting = await this.remoteArtifactStore.verifyVersion(
              state.ownerUid,
              proj.projectId,
              manifest.versionId
            );
            if (verifyExisting.ok) {
              versionsAlreadyVerified.push(`${proj.projectId}@${manifest.versionId}`);
              remoteVerification.push({
                projectId: proj.projectId,
                versionId: manifest.versionId,
                ok: true,
                status: verifyExisting.status,
                checkedFiles: verifyExisting.checkedFiles,
                treeHash: manifest.treeHash,
                detail: verifyExisting.detail,
              });
              continue;
            }
          }

          // Enqueue into ArtifactSyncOutbox for CAS-backed upload (works even without sourceDir)
          projectAllAlreadySynced = false;
          projectHadQueue = true;
          this.artifactOutbox.recordLocalSnapshotVerified({
            ownerUid: state.ownerUid,
            projectId: proj.projectId,
            versionId: manifest.versionId,
            versionNumber: manifest.versionNumber,
            treeHash: manifest.treeHash,
            fileCount: manifest.fileCount,
            totalBytes: manifest.totalBytes,
            excludedFileCount: manifest.excludedFiles.length,
            sourceDir: proj.sourceDir || path.join(this.artifactStore.getRootDir(), 'projects', safeOwnerSlug(state.ownerUid), safeSegment(proj.projectId)),
            enqueueRemote: true,
            forceEnqueue: Boolean(remoteManifest && remoteManifest.treeHash === manifest.treeHash),
          });
          queuedVersions.push({ projectId: proj.projectId, manifest });
        }

        if (projectAllAlreadySynced && !projectHadQueue && !projectHadError) {
          alreadySyncedProjectIds.add(proj.projectId);
        }
      }

      // 2. Flush queued versions via ArtifactSyncOutbox (strictly from LocalCasArtifactStore by SHA-256)
      if (queuedVersions.length > 0) {
        await this.flushArtifactOutbox({
          ownerUid: state.ownerUid,
          forceRetry: true,
        });
      }

      // 3. Independently verify every queued version remotely via GET + SHA-256
      for (const q of queuedVersions) {
        try {
          const vRes = await this.remoteArtifactStore.verifyVersion(
            state.ownerUid,
            q.projectId,
            q.manifest.versionId
          );
          remoteVerification.push({
            projectId: q.projectId,
            versionId: q.manifest.versionId,
            ok: vRes.ok,
            status: vRes.status,
            checkedFiles: vRes.checkedFiles,
            treeHash: q.manifest.treeHash,
            detail: vRes.detail,
          });
          if (vRes.ok) {
            backedUpProjectIds.add(q.projectId);
            versionsBackedUp.push(`${q.projectId}@${q.manifest.versionId}`);
            filesSynced += q.manifest.fileCount;
          } else {
            const outboxRec = this.artifactOutbox.getProjectStatus(state.ownerUid, q.projectId);
            errors.push({
              projectId: q.projectId,
              versionId: q.manifest.versionId,
              message: outboxRec?.lastError || vRes.detail,
            });
          }
        } catch (err) {
          errors.push({
            projectId: q.projectId,
            versionId: q.manifest.versionId,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    return {
      ok: errors.length === 0 && (remoteConfigured || dryRun),
      executedAt,
      ownerUid: state.ownerUid,
      dataRoot: DATA_ROOT,
      remoteConfigured,
      dryRun,
      localProjectsFound,
      realProjectsFound,
      projectsBackedUp: backedUpProjectIds.size,
      projectsAlreadySynced: alreadySyncedProjectIds.size,
      filesSynced,
      versionsBackedUp,
      versionsAlreadyVerified,
      skippedProjects,
      errors,
      remoteVerification,
      systemStatus: this.getPersistenceSystemStatus(),
    };
  }

  protected manifestToVersionSnapshot(
    m: ProjectArtifactManifest,
    remoteBackedUp = false
  ): ProjectVersionSnapshot {
    return {
      versionId: m.versionId,
      projectId: m.projectId,
      versionNumber: m.versionNumber,
      label: m.label,
      summary: m.summary,
      actorName: m.actorName,
      trigger: m.trigger,
      createdAt: m.createdAt,
      fileCount: m.fileCount,
      files: m.files.map((f) => ({
        path: f.path,
        size: f.size,
        sha256: f.sha256,
      })),
      treeHash: m.treeHash,
      totalBytes: m.totalBytes,
      complete: m.complete,
      ...(m.directories && m.directories.length > 0 ? { directories: m.directories } : {}),
      excludedFiles: m.excludedFiles,
      artifactStatus: remoteBackedUp ? 'BACKED_UP_VERIFIED' : 'LOCAL_ONLY',
      integrityVerified: true,
      remoteBackedUp,
    };
  }

  protected isMinimalStarterManifest(files: Array<{ path: string }>): boolean {
    if (files.length === 0) return true;
    const starterSet = new Set(['README.md', 'project.json', '.minato-project.json']);
    return files.every((f) => starterSet.has(f.path));
  }

  verifyProjectIntegrity(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): {
    projectId: string;
    versionId?: string;
    persistenceStatus: ArtifactPersistenceStatus;
    verifyResult: ArtifactVerifyResult;
  } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.resolveProjectOrThrow(state, projectIdOrPath);
    const casVersions = this.artifactStore.listProjectVersionsSync(state.ownerUid, rec.projectId);
    const latest = casVersions[0];

    if (!fs.existsSync(rec.path) || !fs.statSync(rec.path).isDirectory()) {
      this.artifactOutbox.markProjectStatus(state.ownerUid, rec.projectId, 'SOURCE_MISSING', {
        error: 'El directorio local del proyecto no existe.',
      });
      return {
        projectId: rec.projectId,
        versionId: latest?.versionId,
        persistenceStatus: 'SOURCE_MISSING',
        verifyResult: {
          ok: false,
          status: 'missing',
          expectedTreeHash: latest?.treeHash || '',
          actualTreeHash: '',
          checkedFiles: latest?.fileCount || 0,
          missingFiles: latest?.files.map((f) => f.path) || [],
          corruptedFiles: [],
          extraFiles: [],
          detail: 'El directorio local del proyecto no existe.',
        },
      };
    }

    if (this.isMetadataStubOnlyDir(rec.path)) {
      this.artifactOutbox.markProjectStatus(state.ownerUid, rec.projectId, 'METADATA_ONLY', {
        error: 'Solo existen metadatos locales; falta el código fuente original.',
      });
      return {
        projectId: rec.projectId,
        versionId: latest?.versionId,
        persistenceStatus: 'METADATA_ONLY',
        verifyResult: {
          ok: false,
          status: 'missing',
          expectedTreeHash: latest?.treeHash || '',
          actualTreeHash: '',
          checkedFiles: 0,
          missingFiles: [],
          corruptedFiles: [],
          extraFiles: [],
          detail: 'La carpeta contiene únicamente metadatos de recuperación (sin código fuente original).',
        },
      };
    }

    if (!latest) {
      return {
        projectId: rec.projectId,
        persistenceStatus: 'LOCAL_ONLY',
        verifyResult: {
          ok: false,
          status: 'partial',
          expectedTreeHash: '',
          actualTreeHash: '',
          checkedFiles: 0,
          missingFiles: [],
          corruptedFiles: [],
          extraFiles: [],
          detail: 'No existe un manifiesto SHA-256 previo. Crea un respaldo para verificar integridad.',
        },
      };
    }

    const dirCheck = verifyDirectoryAgainstManifest(rec.path, latest);
    const verifiedAt = new Date().toISOString();
    const outboxRec = this.artifactOutbox.getProjectStatus(state.ownerUid, rec.projectId);
    let persistenceStatus: ArtifactPersistenceStatus;
    if (!dirCheck.ok) {
      persistenceStatus = dirCheck.status === 'missing' ? 'SOURCE_MISSING' : 'INTEGRITY_FAILED';
      this.artifactOutbox.markProjectStatus(state.ownerUid, rec.projectId, persistenceStatus, {
        error: dirCheck.detail,
        verifiedAt,
      });
    } else {
      persistenceStatus =
        outboxRec?.persistenceStatus === 'BACKED_UP_VERIFIED' && outboxRec.treeHash === latest.treeHash
          ? 'BACKED_UP_VERIFIED'
          : outboxRec?.pendingCount
            ? 'BACKUP_PENDING'
            : 'LOCAL_ONLY';
      this.artifactOutbox.markProjectStatus(state.ownerUid, rec.projectId, persistenceStatus, {
        error: undefined,
        verifiedAt,
      });
    }

    const idx = state.projects.findIndex((p) => p.projectId === rec.projectId);
    if (idx >= 0) {
      state.projects[idx] = {
        ...state.projects[idx],
        persistenceStatus,
        treeHash: dirCheck.ok ? latest.treeHash : state.projects[idx].treeHash,
        lastVerifiedAt: verifiedAt,
        lastBackupError: dirCheck.ok ? undefined : dirCheck.detail,
      };
      this.saveWorkspaceState(state);
    }

    return {
      projectId: rec.projectId,
      versionId: latest.versionId,
      persistenceStatus,
      verifyResult: dirCheck,
    };
  }

  async triggerProjectBackup(
    projectIdOrPath: string,
    ownerUid = 'local',
    options?: { label?: string; summary?: string; actorName?: string }
  ): Promise<{
    snapshot: ProjectVersionSnapshot;
    persistence: ProjectPersistenceRecord | undefined;
    remoteResult: { processed: number; succeeded: number; failed: number };
    systemStatus: ReturnType<WorkspaceManagerCoreLayer['getPersistenceSystemStatus']>;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.resolveProjectOrThrow(state, projectIdOrPath);
    if (!fs.existsSync(rec.path) || this.isMetadataStubOnlyDir(rec.path)) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        'No se puede respaldar un proyecto sin código fuente local (solo metadatos).',
        409
      );
    }
    const snapshot = this.createProjectVersionSnapshot(
      rec.projectId,
      {
        label: options?.label?.trim() || `Respaldo verificado`,
        summary: options?.summary?.trim() || 'Respaldo completo verificado con SHA-256',
        actorName: options?.actorName || 'Usuario',
        trigger: 'manual',
      },
      state.ownerUid
    );
    const remoteResult = await this.flushArtifactOutbox({
      ownerUid: state.ownerUid,
      projectId: rec.projectId,
      forceRetry: true,
    });
    const persistence = this.artifactOutbox.getProjectStatus(state.ownerUid, rec.projectId);
    const systemStatus = this.getPersistenceSystemStatus();
    if (persistence?.persistenceStatus === 'BACKED_UP_VERIFIED') {
      snapshot.artifactStatus = 'BACKED_UP_VERIFIED';
      snapshot.remoteBackedUp = true;
    }
    return { snapshot, persistence, remoteResult, systemStatus };
  }

  getProjectPersistenceDetails(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): {
    projectId: string;
    persistence?: ProjectPersistenceRecord;
    casVersions: ProjectVersionSnapshot[];
    pendingOutbox: ReturnType<ArtifactSyncOutbox['listPendingEntries']>;
    systemStatus: ReturnType<WorkspaceManagerCoreLayer['getPersistenceSystemStatus']>;
  } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.resolveProjectOrThrow(state, projectIdOrPath);
    const persistence = this.artifactOutbox.getProjectStatus(state.ownerUid, rec.projectId);
    const casManifests = this.artifactStore.listProjectVersionsSync(state.ownerUid, rec.projectId);
    const casVersions = casManifests.map((m) =>
      this.manifestToVersionSnapshot(
        m,
        persistence?.persistenceStatus === 'BACKED_UP_VERIFIED' &&
          persistence.treeHash === m.treeHash
      )
    );
    const pendingOutbox = this.artifactOutbox
      .listPendingEntries(state.ownerUid)
      .filter((e) => e.projectId === rec.projectId);
    return {
      projectId: rec.projectId,
      persistence,
      casVersions,
      pendingOutbox,
      systemStatus: this.getPersistenceSystemStatus(),
    };
  }

  readVersionFileBuffer(
    projectIdOrPath: string,
    versionId: string,
    relPath: string,
    ownerUid = 'local'
  ): { buffer: Buffer; mimeType: string; sha256: string } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.resolveProjectOrThrow(state, projectIdOrPath);
    const manifest = this.artifactStore.getVersionManifestSync(
      state.ownerUid,
      rec.projectId,
      versionId
    );
    if (manifest) {
      const buf = this.artifactStore.readVersionFileBufferSync(
        state.ownerUid,
        rec.projectId,
        versionId,
        relPath
      );
      if (buf) {
        const entry = manifest.files.find(
          (f) => f.path === relPath.split(/[\\/]+/).join('/')
        );
        return {
          buffer: buf,
          mimeType: entry?.mimeType || 'application/octet-stream',
          sha256: entry?.sha256 || computeBufferSha256(buf),
        };
      }
    }
    // Legacy VERSIONS_ROOT fallback
    const safeVid = path.basename(versionId);
    const filesDir = path.join(this.getProjectVersionsDir(state.ownerUid, rec.projectId), safeVid, 'files');
    if (fs.existsSync(filesDir) && isStrictlyInsideRoot(filesDir, VERSIONS_ROOT)) {
      const abs = path.resolve(filesDir, ...relPath.split(/[\\/]+/));
      if (isStrictlyInsideRoot(abs, filesDir) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const buf = fs.readFileSync(abs);
        return {
          buffer: buf,
          mimeType: 'application/octet-stream',
          sha256: computeBufferSha256(buf),
        };
      }
    }
    throw new WorkspaceProjectError('PROJECT_NOT_FOUND', 'Archivo no encontrado en la versión indicada.', 404);
  }

  async exportVersionZip(
    projectIdOrPath: string,
    versionId: string,
    ownerUid = 'local'
  ): Promise<{ filename: string; buffer: Buffer; fileCount: number; treeHash: string }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.resolveProjectOrThrow(state, projectIdOrPath);
    const casManifest = this.artifactStore.getVersionManifestSync(
      state.ownerUid,
      rec.projectId,
      versionId
    );
    if (casManifest) {
      return this.artifactStore.exportVersionZipBuffer(
        state.ownerUid,
        rec.projectId,
        versionId
      );
    }
    // Legacy fallback if only in VERSIONS_ROOT
    const safeVid = path.basename(versionId);
    const filesDir = path.join(this.getProjectVersionsDir(state.ownerUid, rec.projectId), safeVid, 'files');
    if (!fs.existsSync(filesDir) || !isStrictlyInsideRoot(filesDir, VERSIONS_ROOT)) {
      throw new WorkspaceProjectError('PROJECT_NOT_FOUND', `Versión "${versionId}" no encontrada.`, 404);
    }
    const zip = new JSZip();
    let fileCount = 0;
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs);
        } else if (entry.isFile() && !isSecretExcludedFilename(entry.name)) {
          const rel = path.relative(filesDir, abs).split(path.sep).join('/');
          zip.file(rel, fs.readFileSync(abs));
          fileCount += 1;
        }
      }
    };
    walk(filesDir);
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return {
      filename: `${rec.projectId}-${safeVid}.zip`,
      buffer,
      fileCount,
      treeHash: '',
    };
  }

  protected getOrCreateOwnerState(ownerUid?: string): OwnerWorkspaceState {
    const uid = normalizeOwnerUid(ownerUid);
    const existing = this.ownerStates.get(uid);
    if (existing) return existing;

    const isLocal = uid === 'local';
    const slug = safeOwnerSlug(uid);
    const userSandboxRoot = isLocal
      ? SANDBOX_ROOT
      : path.resolve(SANDBOX_ROOT, slug);
    fs.mkdirSync(userSandboxRoot, { recursive: true });

    const stateFile = isLocal
      ? WORKSPACE_STATE_FILE
      : path.resolve(DATA_ROOT, `workspace-state-${slug}.json`);

    const state: OwnerWorkspaceState = {
      ownerUid: uid,
      userSandboxRoot,
      stateFile,
      activePath: '',
      projects: [],
      operations: [],
      fileAttributions: new Map<string, FileChangeAttribution>(),
      activityLog: [],
      demoSeedDismissed: false,
    };
    this.ownerStates.set(uid, state);
    const hadStateFile = SHOULD_PERSIST_WORKSPACE_STATE && fs.existsSync(state.stateFile);
    this.restorePersistedStateForState(state);
    this.discoverSandboxProjectsForState(state);
    const autoSeedDemoEnabled = process.env.MINATO_SEED_DEMO === 'true';
    if (
      autoSeedDemoEnabled &&
      !hadStateFile &&
      !state.demoSeedDismissed &&
      state.projects.length === 0
    ) {
      this.seedDefaultWorkspaceForState(state);
    }
    return state;
  }

  // Firmas abstractas de los métodos implementados en las capas siguientes
  // (Fase 4): permiten que cada capa llame a métodos de capas posteriores
  // con tipado, sin emitir código en runtime.
  abstract ensureDemoWorkspace(ownerUid?: string): string;
  abstract writeProjectMetadataFile(projectDir: string, meta: {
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
    }): string;
  abstract getSandboxRoot(ownerUid?: string): string;
  protected abstract toProjectRecord(state: OwnerWorkspaceState, raw: Partial<ProjectRecord> & { path: string; name?: string }): ProjectRecord;
  protected abstract saveWorkspaceState(state: OwnerWorkspaceState): void;
  protected abstract discoverSandboxProjectsForState(state: OwnerWorkspaceState): void;
  protected abstract restorePersistedStateForState(state: OwnerWorkspaceState): void;
  abstract subscribeActivity(listener: (ev: LiveStudioActivityEvent) => void, ownerUid?: string): () => void;
  abstract emitActivity(ev: Omit<LiveStudioActivityEvent, 'id' | 'timestamp'>, ownerUid?: string): LiveStudioActivityEvent;
  abstract listActivity(limit?: number, ownerUid?: string): LiveStudioActivityEvent[];
  protected abstract setFileAttribution(state: OwnerWorkspaceState, root: string, relPath: string, status: FileChangeAttribution['status'], actor?: WorkspaceActor, defaultSummary?: string): void;
  abstract listAttributions(workspacePath?: string, ownerUid?: string): FileChangeAttribution[];
  protected abstract seedDefaultWorkspaceForState(state: OwnerWorkspaceState): void;
  protected abstract getBackupBucket(workspacePath?: string, ownerUid?: string): string;
  protected abstract assertPathAllowedForOwner(state: OwnerWorkspaceState, folderPath: string): string;
  protected abstract assertProjectWritable(state: OwnerWorkspaceState, rootPath: string): void;
  protected abstract getLatestBackupTimestamp(rootPath: string, ownerUid: string): string | undefined;
  abstract recordOperation(action: string, target?: string, detail?: string, status?: string, project?: string, ownerUid?: string, meta?: { projectId?: string; actorType?: 'user' | 'agent' | 'system' | 'auto' }): OperationRecord;
  abstract listOperations(limit?: number, ownerUid?: string): OperationRecord[];
  abstract getActivePath(ownerUid?: string): string;
  abstract listProjects(ownerUid?: string): WorkspaceProject[];
  abstract listProjectRecords(ownerUid?: string, options?: {
      includeArchived?: boolean;
      includeTrashed?: boolean;
      q?: string;
      status?: ProjectStatus | 'all';
      projectType?: ProjectType | 'all';
    }): ProjectRecord[];
  abstract getAuthorizedProjectPath(projectIdOrPath: string, ownerUid?: string): string | null;
  abstract findProjectOwnerConflict(projectIdOrPath: string, ownerUid?: string): string | undefined;
  protected abstract resolveProjectOrThrow(state: OwnerWorkspaceState, projectIdOrPath: string, notFoundMessage?: string): ProjectRecord;
  abstract getProjectRecord(projectIdOrPath: string, ownerUid?: string): ProjectRecord | undefined;
  abstract validateProjectDir(folderPath: string, ownerUid?: string): string;
  abstract authorizeProject(folderPath: string, ownerUid?: string): string;
  abstract createSandboxProject(name: string, ownerUid?: string, metadata?: {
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
    }): string;
  abstract createStructuredProject(input: {
      name: string;
      description?: string;
      goal?: string;
      projectType?: ProjectType;
      techStack?: string[];
      customInstructions?: string;
      instructions?: string;
      initialFiles?: Array<{ path: string; content: string }>;
    }, ownerUid?: string): ProjectRecord;
  abstract updateProjectMetadata(projectIdOrPath: string, patch: {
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
    }, ownerUid?: string): ProjectRecord;
  abstract archiveProject(projectIdOrPath: string, ownerUid?: string): ProjectRecord;
  abstract unarchiveProject(projectIdOrPath: string, ownerUid?: string): ProjectRecord;
  abstract duplicateProject(projectIdOrPath: string, newName?: string, ownerUid?: string): ProjectRecord;
  abstract trashProject(projectIdOrPath: string, ownerUid?: string): ProjectRecord;
  abstract restoreProject(projectIdOrPath: string, ownerUid?: string): ProjectRecord;
  protected abstract countProjectEntries(rootDir: string): { fileCount: number; folderCount: number };
  protected abstract countDeletedBackups(rootDir: string, ownerUid?: string): number;
  protected abstract touchProjectTimestamp(state: OwnerWorkspaceState, root: string, actionLabel?: string): void;
  protected abstract readMetadataMarker(dir: string): {
    projectId?: string;
    source?: string;
    recoveryOutcome?: string;
  } | null;
  protected abstract isMetadataStubOnlyDir(dir: string, knownFileCount?: number): boolean;
  protected abstract computeSafeProjectSlug(name: string, projectId: string): string;
  protected abstract collectBackupCandidatesForPath(candidateRoot: string, ownerUid: string): Array<{
    relativePath: string;
    backupFilePath: string;
    timestamp: string;
    sortTimestampMs: number;
    size: number;
    sha256?: string;
    isDeleted: boolean;
    bucket: string;
  }>;
  protected abstract discoverLocalZipCandidates(state: OwnerWorkspaceState, projectId: string, safeSlug: string): Array<{ filename: string; fullPath: string; size: number; modifiedAt: string }>;
  abstract discoverRecoverySources(input: { projectId: string; name: string; path?: string }, ownerUid?: string): {
    projectId: string;
    safeSlug: string;
    localDirPath: string | null;
    localFileCount: number;
    localHasRealSource: boolean;
    localIsStubOnly: boolean;
    availableVersions: ProjectRecoveryVersionSummary[];
    backupFiles: Array<{
      relativePath: string;
      backupFilePath: string;
      timestamp: string;
      sortTimestampMs: number;
      size: number;
      sha256?: string;
      isDeleted: boolean;
      bucket: string;
    }>;
    backupSourceRoot: string | null;
    zipCandidates: Array<{ filename: string; fullPath: string; size: number; modifiedAt: string }>;
    sourcesChecked: ProjectRecoverySourceCheck[];
    recommendedSource: ProjectRecoverySourceKind;
  };
  protected abstract copyFilePreservingNewer(sourcePath: string, destPath: string, relPath: string, sourceTimestampMs: number, allowOverwriteNewer: boolean, workspaceRoot: string, ownerUid: string, conflicts: ProjectRecoveryConflict[]): 'written' | 'skipped_identical' | 'conflict';
  abstract recoverOrHydrateProject(input: {
      projectId: string;
      name: string;
      path?: string;
      description?: string;
      goal?: string;
      projectType?: ProjectType;
      techStack?: string[];
      customInstructions?: string;
      status?: ProjectStatus;
      archived?: boolean;
      deletedAt?: string | null;
      createdAt?: string;
      updatedAt?: string;
      versionCount?: number;
      errorCount?: number;
      lastAgentAction?: string;
      lastError?: string;
      preferredVersionId?: string;
      allowOverwriteNewer?: boolean;
      preferredSource?: 'auto' | ProjectRecoverySourceKind;
      initialFiles?: Array<{ path: string; content: string }>;
      skipAutoSnapshot?: boolean;
    }, ownerUid?: string): {
    project: ProjectRecord;
    createdNewFiles: boolean;
    existedLocally: boolean;
    recoveryReport: ProjectRecoveryReport;
  };
  abstract recoverOrHydrateProjectAsync(input: Parameters<WorkspaceManagerCoreLayer['recoverOrHydrateProject']>[0], ownerUid?: string): Promise<ReturnType<WorkspaceManagerCoreLayer['recoverOrHydrateProject']>>;
  abstract recoverProjectFromZipBuffer(projectId: string, metadata: {
      name?: string;
      description?: string;
      goal?: string;
      projectType?: ProjectType;
      techStack?: string[];
      customInstructions?: string;
      status?: ProjectStatus;
      archived?: boolean;
      deletedAt?: string | null;
      createdAt?: string;
      updatedAt?: string;
      allowOverwriteNewer?: boolean;
      skipUnsafeEntries?: boolean;
      includeIgnoredDirs?: boolean;
      preserveRootFolder?: boolean;
      zipFilename?: string;
    }, buffer: Buffer, ownerUid?: string): Promise<{
    project: ProjectRecord;
    recoveryReport: ProjectRecoveryReport;
  }>;
  abstract recoverProjectFromZipFile(projectId: string, zipFilePath: string, metadata: Parameters<WorkspaceManagerCoreLayer['recoverProjectFromZipBuffer']>[1], ownerUid?: string): ReturnType<WorkspaceManagerCoreLayer['recoverProjectFromZipBuffer']>;
  abstract restoreProjectsBulk(projectIds: string[], ownerUid?: string): {
    restored: ProjectRecord[];
    failed: Array<{ projectId: string; error: string; code?: ProjectErrorCode }>;
  };
  abstract permanentlyDeleteProject(projectIdOrPath: string, ownerUid?: string, options?: {
      requireTrash?: boolean;
      confirmed?: boolean;
      actorType?: 'user' | 'system' | 'auto';
    }): {
    deleted: string;
    projectId: string;
    existedLocally: boolean;
    deletedLocal: boolean;
    nextActivePath: string;
    nextActiveProjectId?: string;
    cleanedVersions: number;
    cleanedBackups: number;
    preDeleteBackup: {
      backupId: string;
      fileCount: number;
      sizeBytes: number;
      excludedSensitiveCount: number;
      prunedBackups: number;
    };
  };
  abstract permanentlyDeleteProjectsBulk(projectIds: string[], ownerUid?: string, options?: { requireTrash?: boolean; confirmed?: boolean }): {
    deleted: Array<{
      projectId: string;
      deletedLocal: boolean;
      cleanedVersions: number;
      cleanedBackups: number;
      preDeleteBackup?: { backupId: string; fileCount: number; sizeBytes: number };
    }>;
    failed: Array<{ projectId: string; error: string; code?: ProjectErrorCode }>;
  };
  abstract exportProjectZip(projectIdOrPath: string, ownerUid?: string): Promise<{
    filename: string;
    buffer: Buffer;
    fileCount: number;
    skippedSensitiveCount: number;
    skippedOversizedCount: number;
    truncatedCount: number;
  }>;
  protected abstract resolveSafeZipRelativePath(rawName: string, fallbackName: string): { ok: true; segments: string[]; normalized: string } | { ok: false; reason: string };
  protected abstract buildDuplicateSafePath(relPath: string, counter: number): string;
  abstract importProjectZipFromFile(zipFilePath: string, projectName?: string, options?: ZipImportOptions, ownerUid?: string): Promise<{ project: ProjectRecord; report: ZipImportReport }>;
  abstract importProjectZipDetailed(buffer: Buffer, projectName?: string, options?: ZipImportOptions, ownerUid?: string): Promise<{ project: ProjectRecord; report: ZipImportReport }>;
  abstract importProjectZip(buffer: Buffer, projectName?: string, options?: ZipImportOptions, ownerUid?: string): Promise<ProjectRecord>;
  protected abstract getProjectVersionsDir(ownerUid: string, projectId: string): string;
  protected abstract recordRemoteVersionHighWater(ownerUid: string, projectId: string, versionNumber: number): void;
  protected abstract allocateNextVersionIdentity(ownerUid: string, projectId: string, rec: ProjectRecord | undefined, versionsDir: string, existing: ProjectVersionSnapshot[]): { versionNumber: number; versionId: string };
  abstract createProjectVersionSnapshot(projectIdOrPath: string, meta?: {
      label?: string;
      summary?: string;
      actorName?: string;
      trigger?: ProjectVersionSnapshot['trigger'];
      enqueueRemote?: boolean;
    }, ownerUid?: string): ProjectVersionSnapshot;
  abstract listProjectVersions(projectIdOrPath: string, ownerUid?: string): ProjectVersionSnapshot[];
  abstract listProjectVersionsWithRemote(projectIdOrPath: string, ownerUid?: string): Promise<ProjectVersionSnapshot[]>;
  abstract diffProjectVersions(projectIdOrPath: string, fromVersionId: string, toVersionId: string, ownerUid?: string): Array<{
    path: string;
    status: 'added' | 'removed' | 'modified' | 'unchanged';
    patch: string;
  }>;
  abstract rollbackToVersion(projectIdOrPath: string, versionId: string, ownerUid?: string): {
    restoredVersion: ProjectVersionSnapshot;
    safetySnapshot: ProjectVersionSnapshot;
    restoredFiles: number;
  };
  abstract rollbackToVersionAsync(projectIdOrPath: string, versionId: string, ownerUid?: string): Promise<{
    restoredVersion: ProjectVersionSnapshot;
    safetySnapshot: ProjectVersionSnapshot;
    restoredFiles: number;
  }>;
  abstract getProjectActivitySummary(projectIdOrPath: string, ownerUid?: string): ProjectActivitySummary;
  abstract verifyProjectIdentity(projectIdOrPath: string, expectedProjectPath?: string, ownerUid?: string, options?: { requireWritable?: boolean }): ProjectRecord;
  abstract getProjectStructureSummary(projectIdOrPath: string, ownerUid?: string): {
    project: ProjectRecord;
    files: Array<{ path: string; size: number }>;
    versions: ProjectVersionSnapshot[];
    activity: ProjectActivitySummary;
  };
  abstract getProjectTechInventory(projectIdOrPath: string, ownerUid?: string, options?: { forceRefresh?: boolean }): ProjectTechInventory;
  abstract switchProject(folderPath: string, ownerUid?: string): string;
  abstract removeProject(projectIdOrPath: string, ownerUid?: string): string;
  abstract activeRoot(workspacePath?: string, ownerUid?: string): string;
  abstract safePath(relativePath: string, workspacePath?: string, allowSensitive?: boolean, ownerUid?: string): string;
  abstract listFiles(query?: string, workspacePath?: string, maxFiles?: number, ownerUid?: string): WorkspaceFileEntry[];
  abstract readFile(relativePath: string, workspacePath?: string, ownerUid?: string): string;
  abstract getFileSha256(relativePath: string, workspacePath?: string, ownerUid?: string): string | undefined;
  abstract createFile(relativePath: string, content?: string, approved?: boolean, workspacePath?: string, actor?: WorkspaceActor, ownerUid?: string): string;
  abstract saveBinaryFile(relativePath: string, buffer: Buffer, approved?: boolean, workspacePath?: string, actor?: WorkspaceActor, ownerUid?: string): { saved: string; backup: string | null; existed: boolean };
  abstract saveFile(relativePath: string, content: string, approved?: boolean, workspacePath?: string, actor?: WorkspaceActor, ownerUid?: string): { saved: string; backup: string };
  abstract createFolder(relativePath: string, approved?: boolean, workspacePath?: string, actor?: WorkspaceActor, ownerUid?: string): string;
  abstract renameEntry(oldRelativePath: string, newRelativePath: string, approved?: boolean, workspacePath?: string, actor?: WorkspaceActor, ownerUid?: string): { from: string; to: string };
  abstract deleteEntry(relativePath: string, approved?: boolean, workspacePath?: string, actor?: WorkspaceActor, ownerUid?: string): { deleted: string; backup: string | null };
  abstract searchInProject(query: string, workspacePath?: string, maxMatches?: number, ownerUid?: string): WorkspaceSearchMatch[];
  abstract readBackupContent(backupId: string, workspacePath?: string, ownerUid?: string): { relative_path: string; content: string; timestamp: string };
  abstract createBackupRecord(relativePath: string, sourceFile: string, workspacePath?: string, prefix?: string, ownerUid?: string): string;
  abstract listBackups(workspacePath?: string, includeSafety?: boolean, ownerUid?: string, kindFilter?: 'all' | 'deleted' | 'edit' | 'safety'): BackupRecord[];
  abstract restoreBackup(backupId: string, approved?: boolean, workspacePath?: string, ownerUid?: string): { restored: string; safety_backup: string };
  abstract restoreBackupsBulk(backupIds: string[], approved?: boolean, workspacePath?: string, ownerUid?: string): {
    restored: Array<{ backupId: string; restored: string; safety_backup: string }>;
    failed: Array<{ backupId: string; error: string }>;
  };
}
