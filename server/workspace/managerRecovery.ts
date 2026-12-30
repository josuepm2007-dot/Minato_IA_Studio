// WorkspaceManager (capa recuperación): descubrimiento de fuentes, recuperación/hidratación, ZIP de recuperación y borrado permanente.
// Extraído de server/workspace.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import path from 'node:path';
import fs from 'node:fs';
import type { ProjectErrorCode, ProjectRecord, ProjectRecoveryConflict, ProjectRecoveryOutcome, ProjectRecoveryReport, ProjectRecoverySourceCheck, ProjectRecoverySourceKind, ProjectRecoveryVersionSummary, ProjectStatus, ProjectType, ProjectVersionSnapshot } from '../types.ts';
import crypto from 'node:crypto';
import { computeFileSha256ChunkedSync, verifyDirectoryAgainstManifest, type ArtifactPersistenceStatus } from '../persistence/projectArtifactStore.ts';
import { invalidateProjectTechInventory } from '../capabilities/projectTechInventory.ts';
import { parseVersionNumberFromId } from '../persistence/artifactOutbox.ts';
import { getZipImportLimits } from '../zipImportConfig.ts';
import JSZip from 'jszip';
import { WorkspaceManagerProjectsLayer } from './managerProjects.ts';
import { BACKUPS_ROOT, DELETED_PROJECT_BACKUPS_MAX, EXPORTS_ROOT, IGNORED_DIRS, OwnerWorkspaceState, VERSIONS_ROOT, WorkspaceProjectError, computeBufferSha256, isSensitiveFilename, isStrictlyInsideRoot, safeOwnerSlug } from './foundation.ts';
import { WorkspaceManagerCoreLayer } from './managerCore.ts';

export abstract class WorkspaceManagerRecoveryLayer extends WorkspaceManagerProjectsLayer {
  protected discoverLocalZipCandidates(
    state: OwnerWorkspaceState,
    projectId: string,
    safeSlug: string
  ): Array<{ filename: string; fullPath: string; size: number; modifiedAt: string }> {
    const out: Array<{ filename: string; fullPath: string; size: number; modifiedAt: string }> = [];
    const seen = new Set<string>();
    const lowerId = projectId.toLowerCase();
    const lowerSlug = safeSlug.toLowerCase();
    const ownerDir = path.join(EXPORTS_ROOT, safeOwnerSlug(state.ownerUid));
    const searchDirs = [state.userSandboxRoot, ownerDir, EXPORTS_ROOT];

    for (const dir of searchDirs) {
      if (!fs.existsSync(dir)) continue;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        if (!entry.name.toLowerCase().endsWith('.zip')) continue;
        const lowerName = entry.name.toLowerCase();
        const matchesProject =
          (lowerId.length >= 6 && lowerName.includes(lowerId)) ||
          (lowerSlug.length >= 4 && lowerName.includes(lowerSlug));
        if (!matchesProject) continue;
        const fullPath = path.resolve(dir, entry.name);
        if (seen.has(fullPath)) continue;
        if (
          !isStrictlyInsideRoot(fullPath, state.userSandboxRoot) &&
          !isStrictlyInsideRoot(fullPath, EXPORTS_ROOT)
        ) {
          continue;
        }
        try {
          const stat = fs.statSync(fullPath);
          seen.add(fullPath);
          out.push({
            filename: entry.name,
            fullPath,
            size: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
        } catch {
          continue;
        }
      }
    }
    return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  /**
   * Audita TODAS las fuentes locales autorizadas del propietario para recuperar el código fuente original
   * de un proyecto ANTES de recurrir a archivos de metadatos por defecto.
   */
  discoverRecoverySources(
    input: { projectId: string; name: string; path?: string },
    ownerUid = 'local'
  ): {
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
  } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const cleanId = String(input.projectId || '').trim();
    if (!cleanId) {
      throw new WorkspaceProjectError('PROJECT_INVALID', 'projectId obligatorio.', 400);
    }
    const conflictOwner = this.findProjectOwnerConflict(cleanId, state.ownerUid);
    if (conflictOwner) {
      throw new WorkspaceProjectError(
        'PROJECT_OWNER_MISMATCH',
        'Acceso denegado: este proyecto pertenece a otro usuario.',
        403
      );
    }

    const displayName = String(input.name || cleanId).trim() || cleanId;
    const safeSlug = this.computeSafeProjectSlug(displayName, cleanId);
    const existing = state.projects.find((p) => p.projectId === cleanId);
    const sourcesChecked: ProjectRecoverySourceCheck[] = [];

    // 1. Local directories inside userSandboxRoot (or existing verified path)
    const candidateDirs = new Set<string>();
    if (existing?.path) candidateDirs.add(path.resolve(existing.path));
    if (input.path) {
      const resolvedInput = path.resolve(input.path);
      if (isStrictlyInsideRoot(resolvedInput, state.userSandboxRoot)) {
        candidateDirs.add(resolvedInput);
      }
    }
    const idSuffix = cleanId.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase();
    candidateDirs.add(path.resolve(state.userSandboxRoot, safeSlug));
    if (idSuffix) {
      candidateDirs.add(path.resolve(state.userSandboxRoot, `${safeSlug}-${idSuffix}`));
    }
    if (fs.existsSync(state.userSandboxRoot)) {
      try {
        for (const entry of fs.readdirSync(state.userSandboxRoot, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.import-')) continue;
          const dirPath = path.resolve(state.userSandboxRoot, entry.name);
          const marker = this.readMetadataMarker(dirPath);
          if (marker?.projectId === cleanId) {
            candidateDirs.add(dirPath);
          }
        }
      } catch {
        // ignore scan error
      }
    }

    let localDirPath: string | null = null;
    let localFileCount = 0;
    let localIsStubOnly = false;
    let localHasRealSource = false;

    for (const dir of candidateDirs) {
      if (!fs.existsSync(dir)) continue;
      try {
        if (!fs.statSync(dir).isDirectory()) continue;
      } catch {
        continue;
      }
      // Do not hijack a directory belonging to a different projectId
      const otherOwner = state.projects.find((p) => path.resolve(p.path) === dir && p.projectId !== cleanId);
      if (otherOwner) continue;
      const marker = this.readMetadataMarker(dir);
      if (marker?.projectId && marker.projectId !== cleanId) continue;

      const counts = this.countProjectEntries(dir);
      const isStub = this.isMetadataStubOnlyDir(dir, counts.fileCount);
      if (!localDirPath || (!isStub && localIsStubOnly) || (counts.fileCount > localFileCount && !isStub)) {
        localDirPath = dir;
        localFileCount = counts.fileCount;
        localIsStubOnly = isStub;
        localHasRealSource = counts.fileCount > 0 && !isStub;
      }
    }

    sourcesChecked.push({
      source: 'local_dir',
      found: localHasRealSource,
      itemCount: localFileCount,
      pathOrId: localDirPath || undefined,
      detail: localHasRealSource
        ? `Carpeta local con ${localFileCount} archivo(s) fuente reales encontrada.`
        : localDirPath && localIsStubOnly
          ? `Carpeta local encontrada (${localFileCount} archivo(s)), pero contiene únicamente metadatos de recuperación (README/.minato-project.json).`
          : 'No se encontró una carpeta local con código fuente para este projectId.',
    });

    // 2. CAS Artifact versions + legacy VERSIONS_ROOT snapshots (deduplicated)
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, cleanId);
    const versionMap = new Map<string, ProjectRecoveryVersionSummary & { inCas?: boolean; inLegacy?: boolean; minimalStarter?: boolean }>();

    const casManifests = this.artifactStore.listProjectVersionsSync(state.ownerUid, cleanId);
    for (const m of casManifests) {
      if (m.fileCount > 0) {
        const isStub =
          m.files.length <= 2 &&
          m.files.every((f) => f.path === '.minato-project.json' || f.path === 'README.md') &&
          m.trigger === 'initial';
        if (!isStub || m.files.some((f) => f.path !== '.minato-project.json' && f.path !== 'README.md')) {
          versionMap.set(m.versionId, {
            versionId: m.versionId,
            versionNumber: m.versionNumber,
            label: m.label,
            fileCount: m.fileCount,
            createdAt: m.createdAt,
            inCas: true,
            minimalStarter: this.isMinimalStarterManifest(m.files),
          });
        }
      }
    }

    if (fs.existsSync(versionsDir) && isStrictlyInsideRoot(versionsDir, VERSIONS_ROOT)) {
      for (const entry of fs.readdirSync(versionsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const manifestPath = path.join(versionsDir, entry.name, 'manifest.json');
        const filesDir = path.join(versionsDir, entry.name, 'files');
        if (!fs.existsSync(manifestPath) || !fs.existsSync(filesDir)) continue;
        try {
          const snap = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as ProjectVersionSnapshot;
          const realCount = this.countProjectEntries(filesDir).fileCount;
          if (realCount > 0 && !this.isMetadataStubOnlyDir(filesDir, realCount)) {
            const vid = snap.versionId || entry.name;
            const prev = versionMap.get(vid);
            versionMap.set(vid, {
              versionId: vid,
              versionNumber: Number(snap.versionNumber) || prev?.versionNumber || 0,
              label: snap.label || prev?.label || entry.name,
              fileCount: Math.max(realCount, prev?.fileCount || 0),
              createdAt: snap.createdAt || prev?.createdAt || '',
              inCas: prev?.inCas,
              inLegacy: true,
              minimalStarter:
                prev?.minimalStarter ??
                this.isMinimalStarterManifest(snap.files || []),
            });
          }
        } catch {
          continue;
        }
      }
    }

    const richVersions = Array.from(versionMap.values()).sort((a, b) => {
      if (b.versionNumber !== a.versionNumber) return b.versionNumber - a.versionNumber;
      return b.createdAt.localeCompare(a.createdAt);
    });
    const availableVersions: ProjectRecoveryVersionSummary[] = richVersions.map(
      ({ versionId, versionNumber, label, fileCount, createdAt }) => ({
        versionId,
        versionNumber,
        label,
        fileCount,
        createdAt,
      })
    );
    const casOnlyCount = richVersions.filter((v) => v.inCas && !v.inLegacy).length;
    const legacyCount = richVersions.filter((v) => v.inLegacy).length;

    sourcesChecked.push({
      source: 'cas_artifact',
      found: casManifests.length > 0,
      itemCount: casManifests.length,
      pathOrId: casManifests[0]?.versionId,
      latestTimestamp: casManifests[0]?.createdAt,
      detail:
        casManifests.length > 0
          ? `${casManifests.length} versión(es) verificadas en almacén local CAS (SHA-256).`
          : 'Sin artefactos en el almacén local CAS para este proyecto.',
    });

    sourcesChecked.push({
      source: 'version_snapshot',
      found: availableVersions.length > 0,
      itemCount: availableVersions.length,
      pathOrId: availableVersions[0]?.versionId,
      latestTimestamp: availableVersions[0]?.createdAt,
      detail:
        availableVersions.length > 0
          ? `${availableVersions.length} instantánea(s) de versión con código fuente (más reciente: ${availableVersions[0].label}, ${availableVersions[0].fileCount} archivo(s)).`
          : 'Sin instantáneas de versión con código fuente en el historial local.',
    });

    // 3. File backup history (edit + before-delete-*) strictly scoped by ownerUid + candidateRoot hash
    let backupFiles: ReturnType<WorkspaceManagerCoreLayer['collectBackupCandidatesForPath']> = [];
    let backupSourceRoot: string | null = null;
    for (const dir of candidateDirs) {
      const otherOwner = state.projects.find((p) => path.resolve(p.path) === dir && p.projectId !== cleanId);
      if (otherOwner) continue;
      const found = this.collectBackupCandidatesForPath(dir, state.ownerUid);
      if (found.length > backupFiles.length) {
        backupFiles = found;
        backupSourceRoot = dir;
      }
    }
    const deletedCount = backupFiles.filter((f) => f.isDeleted).length;
    const latestBackupMs = backupFiles.reduce((max, f) => Math.max(max, f.sortTimestampMs), 0);
    sourcesChecked.push({
      source: 'file_backups',
      found: backupFiles.length > 0,
      itemCount: backupFiles.length,
      pathOrId: backupSourceRoot || undefined,
      latestTimestamp: latestBackupMs > 0 ? new Date(latestBackupMs).toISOString() : undefined,
      detail:
        backupFiles.length > 0
          ? `${backupFiles.length} archivo(s) únicos reconstruibles desde backups locales (${deletedCount} before-delete).`
          : 'Sin archivos en buckets de backup locales para este proyecto.',
    });

    // 4. Local ZIP backups/exports inside userSandboxRoot or EXPORTS_ROOT
    const zipCandidates = this.discoverLocalZipCandidates(state, cleanId, safeSlug);
    sourcesChecked.push({
      source: 'zip_archive',
      found: zipCandidates.length > 0,
      itemCount: zipCandidates.length,
      pathOrId: zipCandidates[0]?.filename,
      latestTimestamp: zipCandidates[0]?.modifiedAt,
      detail:
        zipCandidates.length > 0
          ? `${zipCandidates.length} respaldo(s) ZIP encontrados en almacenamiento local (${zipCandidates[0].filename}).`
          : 'No se encontraron archivos ZIP locales asociados a este proyecto.',
    });

    // 5. Optional free remote backup (GitHub private repository)
    const remoteStatus = this.remoteArtifactStore.getStatus();
    sourcesChecked.push({
      source: 'github_private',
      found: remoteStatus.configured,
      itemCount: remoteStatus.configured ? 1 : 0,
      pathOrId: remoteStatus.configured ? remoteStatus.name : undefined,
      latestTimestamp: remoteStatus.lastVerifiedAt,
      detail: remoteStatus.detail,
    });

    const latestRich = richVersions[0];
    const hasOnlyStarterSnapshot =
      Boolean(latestRich) &&
      richVersions.every((v) => v.minimalStarter) &&
      backupFiles.some(
        (b) =>
          b.relativePath !== 'README.md' &&
          b.relativePath !== 'project.json' &&
          b.relativePath !== '.minato-project.json'
      );

    let recommendedSource: ProjectRecoverySourceKind = 'metadata_only';
    if (localHasRealSource) recommendedSource = 'local_dir';
    else if (hasOnlyStarterSnapshot) recommendedSource = 'file_backups';
    else if (availableVersions.length > 0 && casOnlyCount > 0 && legacyCount === 0) recommendedSource = 'cas_artifact';
    else if (availableVersions.length > 0) recommendedSource = 'version_snapshot';
    else if (backupFiles.length > 0) recommendedSource = 'file_backups';
    else if (zipCandidates.length > 0) recommendedSource = 'zip_archive';
    else if (remoteStatus.configured) recommendedSource = 'github_private';

    return {
      projectId: cleanId,
      safeSlug,
      localDirPath,
      localFileCount,
      localHasRealSource,
      localIsStubOnly,
      availableVersions,
      backupFiles,
      backupSourceRoot,
      zipCandidates,
      sourcesChecked,
      recommendedSource,
    };
  }

  protected copyFilePreservingNewer(
    sourcePath: string,
    destPath: string,
    relPath: string,
    sourceTimestampMs: number,
    allowOverwriteNewer: boolean,
    workspaceRoot: string,
    ownerUid: string,
    conflicts: ProjectRecoveryConflict[]
  ): 'written' | 'skipped_identical' | 'conflict' {
    const sourceBuf = fs.readFileSync(sourcePath);
    const sourceSha = computeBufferSha256(sourceBuf);
    if (fs.existsSync(destPath)) {
      const destStat = fs.statSync(destPath);
      const destBuf = fs.readFileSync(destPath);
      const destSha = computeBufferSha256(destBuf);
      if (destSha === sourceSha) {
        return 'skipped_identical';
      }
      const isStubFile =
        (relPath === '.minato-project.json' || relPath === 'README.md') &&
        this.isMetadataStubOnlyDir(workspaceRoot);
      if (!isStubFile && destStat.mtimeMs > sourceTimestampMs && !allowOverwriteNewer) {
        conflicts.push({
          path: relPath,
          reason: 'local_file_newer',
          localUpdatedAt: destStat.mtime.toISOString(),
          sourceTimestamp: sourceTimestampMs > 0 ? new Date(sourceTimestampMs).toISOString() : undefined,
        });
        return 'conflict';
      }
      if (!isStubFile && allowOverwriteNewer) {
        try {
          this.createBackupRecord(relPath, destPath, workspaceRoot, 'before-restore-', ownerUid);
        } catch {
          // non-fatal safety backup failure should not lose original data if write succeeds
        }
      }
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, sourceBuf);
    return 'written';
  }

  /**
   * Recupera o hidrata localmente un proyecto preservando su `projectId` exacto.
   * Busca SIEMPRE primero código fuente real (carpeta local, snapshots de versión,
   * backups before-delete/ediciones, ZIPs locales) antes de generar archivos de metadatos.
   * Nunca elimina backups históricos ni sobrescribe archivos locales más nuevos sin autorización.
   */
  recoverOrHydrateProject(
    input: {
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
    },
    ownerUid = 'local'
  ): {
    project: ProjectRecord;
    createdNewFiles: boolean;
    existedLocally: boolean;
    recoveryReport: ProjectRecoveryReport;
  } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const cleanId = String(input.projectId || '').trim();
    if (!cleanId) {
      throw new WorkspaceProjectError('PROJECT_INVALID', 'projectId obligatorio para recuperar proyecto.', 400);
    }

    const conflictOwner = this.findProjectOwnerConflict(cleanId, state.ownerUid);
    if (conflictOwner) {
      throw new WorkspaceProjectError(
        'PROJECT_OWNER_MISMATCH',
        'Acceso denegado: este proyecto pertenece a otro usuario.',
        403
      );
    }

    const displayName = String(input.name || cleanId).trim() || cleanId;
    const discovery = this.discoverRecoverySources(
      { projectId: cleanId, name: displayName, path: input.path },
      state.ownerUid
    );

    const existingIdx = state.projects.findIndex((p) => p.projectId === cleanId);
    const existing = existingIdx >= 0 ? state.projects[existingIdx] : undefined;

    let targetDir = discovery.localDirPath || '';
    const existedLocally = Boolean(discovery.localDirPath);
    if (!targetDir) {
      let candidateDir = path.join(state.userSandboxRoot, discovery.safeSlug);
      const ownedByAnother = state.projects.some(
        (p) => path.resolve(p.path) === path.resolve(candidateDir) && p.projectId !== cleanId
      );
      if (ownedByAnother) {
        const suffix = cleanId.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase() || crypto.randomUUID().slice(0, 6);
        candidateDir = path.join(state.userSandboxRoot, `${discovery.safeSlug}-${suffix}`);
      }
      fs.mkdirSync(candidateDir, { recursive: true });
      targetDir = this.validateProjectDir(candidateDir, state.ownerUid);
    } else {
      targetDir = this.validateProjectDir(targetDir, state.ownerUid);
    }

    const preferred = input.preferredSource && input.preferredSource !== 'auto'
      ? input.preferredSource
      : discovery.recommendedSource;

    const allowOverwriteNewer = Boolean(input.allowOverwriteNewer);
    const conflictsDetected: ProjectRecoveryConflict[] = [];
    let recoveredFilesCount = 0;
    let skippedExistingCount = 0;
    let createdNewFiles = false;
    let selectedVersionId: string | undefined;
    let sourceKind: ProjectRecoverySourceKind = 'metadata_only';
    let outcome: ProjectRecoveryOutcome = 'pending_source_import';
    let message = '';

    let verifiedTreeHash: string | undefined;
    let integrityVerified: boolean | undefined;
    let missingFilesReport: string[] | undefined;
    let corruptedFilesReport: Array<{ path: string; expectedSha256: string; actualSha256: string }> | undefined;
    let recoveryErrorCode: ProjectRecoveryReport['errorCode'];

    const tryVersionSnapshot = (asSourceKind: 'version_snapshot' | 'cas_artifact' = 'version_snapshot'): boolean => {
      if (discovery.availableVersions.length === 0) return false;
      const chosen = input.preferredVersionId
        ? discovery.availableVersions.find((v) => v.versionId === input.preferredVersionId) ||
          discovery.availableVersions[0]
        : discovery.availableVersions[0];

      // Prefer SHA-256 verified LocalCasArtifactStore when available
      const casManifest = this.artifactStore.getVersionManifestSync(
        state.ownerUid,
        cleanId,
        chosen.versionId
      );
      if (casManifest) {
        // Preserve safety backups before authorized overwrite of newer local files
        const casVerify = this.artifactStore.verifyVersionSync(
          state.ownerUid,
          cleanId,
          chosen.versionId
        );
        if (!casVerify.ok) {
          sourceKind = asSourceKind;
          outcome = 'integrity_failed';
          selectedVersionId = chosen.versionId;
          integrityVerified = false;
          missingFilesReport = casVerify.missingFiles;
          corruptedFilesReport = casVerify.corruptedFiles;
          recoveryErrorCode = 'INTEGRITY_FAILED';
          message = `Recuperación abortada por fallo de integridad SHA-256 en "${chosen.label}": ${casVerify.detail}`;
          return true;
        }
        if (allowOverwriteNewer) {
          for (const fm of casManifest.files) {
            try {
              const dest = this.safePath(fm.path, targetDir, false, state.ownerUid);
              if (fs.existsSync(dest) && fs.statSync(dest).isFile()) {
                const destSha = computeFileSha256ChunkedSync(dest);
                if (destSha !== fm.sha256) {
                  this.createBackupRecord(fm.path, dest, targetDir, 'before-restore-', state.ownerUid);
                }
              }
            } catch {
              // ignore non-fatal safety backup error when target dir is empty
            }
          }
        }
        const restoreRes = this.artifactStore.restoreVersionToDirSync(
          state.ownerUid,
          cleanId,
          chosen.versionId,
          targetDir,
          {
            allowOverwriteNewer,
            isStubDir: discovery.localIsStubOnly,
          }
        );
        selectedVersionId = chosen.versionId;
        sourceKind = asSourceKind;
        recoveredFilesCount = restoreRes.restoredFiles;
        skippedExistingCount = restoreRes.skippedIdentical;
        if (restoreRes.restoredFiles > 0) createdNewFiles = true;
        for (const c of restoreRes.conflicts) {
          conflictsDetected.push({
            path: c.path,
            reason: c.reason,
          });
        }
        if (!restoreRes.ok) {
          outcome = 'integrity_failed';
          integrityVerified = false;
          missingFilesReport = restoreRes.missingFiles;
          corruptedFilesReport = restoreRes.corruptedFiles;
          recoveryErrorCode = 'INTEGRITY_FAILED';
          message = restoreRes.detail;
          return true;
        }
        verifiedTreeHash = restoreRes.treeHash;
        integrityVerified = conflictsDetected.length === 0;
        outcome = conflictsDetected.length > 0 ? 'partial' : 'full';
        message =
          outcome === 'full'
            ? `Recuperación completa y verificada por SHA-256 desde "${chosen.label}" (${recoveredFilesCount} archivo(s) restaurados, ${skippedExistingCount} idénticos preservados).`
            : `Recuperación parcial desde "${chosen.label}": ${recoveredFilesCount} restaurado(s), ${conflictsDetected.length} conflicto(s) protegidos sin sobrescribir cambios más recientes.`;
        return true;
      }

      // Legacy VERSIONS_ROOT fallback with strict SHA-256 verification
      const versionsDir = this.getProjectVersionsDir(state.ownerUid, cleanId);
      const safeVid = path.basename(chosen.versionId);
      const manifestPath = path.join(versionsDir, safeVid, 'manifest.json');
      const filesDir = path.join(versionsDir, safeVid, 'files');
      if (!fs.existsSync(filesDir) || !isStrictlyInsideRoot(filesDir, VERSIONS_ROOT)) {
        return false;
      }
      if (fs.existsSync(manifestPath)) {
        try {
          const snap = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as ProjectVersionSnapshot;
          const missing: string[] = [];
          const corrupt: Array<{ path: string; expectedSha256: string; actualSha256: string }> = [];
          for (const fm of snap.files || []) {
            const src = path.join(filesDir, ...fm.path.split('/'));
            if (!fs.existsSync(src)) {
              missing.push(fm.path);
            } else if (fm.sha256) {
              const actual = computeFileSha256ChunkedSync(src);
              if (actual !== fm.sha256) {
                corrupt.push({ path: fm.path, expectedSha256: fm.sha256, actualSha256: actual });
              }
            }
          }
          if (missing.length > 0 || corrupt.length > 0) {
            sourceKind = 'version_snapshot';
            outcome = 'integrity_failed';
            selectedVersionId = chosen.versionId;
            integrityVerified = false;
            missingFilesReport = missing;
            corruptedFilesReport = corrupt;
            recoveryErrorCode = 'INTEGRITY_FAILED';
            message = `Recuperación abortada: instantánea "${chosen.label}" incompleta (${missing.length} faltante(s), ${corrupt.length} corrupto(s)).`;
            return true;
          }
        } catch {
          return false;
        }
      }
      const snapMs = chosen.createdAt ? Date.parse(chosen.createdAt) || 0 : 0;
      const walkCopy = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) continue;
          const abs = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walkCopy(abs);
            continue;
          }
          if (!entry.isFile()) continue;
          const rel = path.relative(filesDir, abs).split(path.sep).join('/');
          try {
            const dest = this.safePath(rel, targetDir, false, state.ownerUid);
            const res = this.copyFilePreservingNewer(
              abs,
              dest,
              rel,
              snapMs,
              allowOverwriteNewer,
              targetDir,
              state.ownerUid,
              conflictsDetected
            );
            if (res === 'written') {
              recoveredFilesCount += 1;
              createdNewFiles = true;
            } else if (res === 'skipped_identical') {
              skippedExistingCount += 1;
            }
          } catch {
            conflictsDetected.push({ path: rel, reason: 'unsafe_path' });
          }
        }
      };
      walkCopy(filesDir);
      selectedVersionId = chosen.versionId;
      sourceKind = 'version_snapshot';
      integrityVerified = conflictsDetected.length === 0;
      outcome = conflictsDetected.length > 0 ? 'partial' : 'full';
      message =
        outcome === 'full'
          ? `Recuperación completa desde la instantánea "${chosen.label}" (${recoveredFilesCount} archivo(s) restaurados, ${skippedExistingCount} idénticos preservados).`
          : `Recuperación parcial desde "${chosen.label}": ${recoveredFilesCount} restaurado(s), ${conflictsDetected.length} conflicto(s) protegidos sin sobrescribir cambios más recientes.`;
      return true;
    };

    const tryFileBackups = (): boolean => {
      if (discovery.backupFiles.length === 0) return false;
      for (const bf of discovery.backupFiles) {
        try {
          const dest = this.safePath(bf.relativePath, targetDir, false, state.ownerUid);
          const res = this.copyFilePreservingNewer(
            bf.backupFilePath,
            dest,
            bf.relativePath,
            bf.sortTimestampMs,
            allowOverwriteNewer,
            targetDir,
            state.ownerUid,
            conflictsDetected
          );
          if (res === 'written') {
            recoveredFilesCount += 1;
            createdNewFiles = true;
          } else if (res === 'skipped_identical') {
            skippedExistingCount += 1;
          }
        } catch {
          conflictsDetected.push({ path: bf.relativePath, reason: 'unsafe_path' });
        }
      }
      sourceKind = 'file_backups';
      outcome = 'partial';
      integrityVerified = false;
      const deletedCount = discovery.backupFiles.filter((f) => f.isDeleted).length;
      message = `Recuperación parcial desde backups locales: ${recoveredFilesCount} archivo(s) restaurados (${deletedCount} before-delete), ${skippedExistingCount} ya idénticos${
        conflictsDetected.length > 0 ? `, ${conflictsDetected.length} conflicto(s) preservados` : ''
      }. Los archivos nunca editados ni respaldados podrían faltar.`;
      return true;
    };

    let recovered = false;
    if (preferred === 'cas_artifact') {
      recovered = tryVersionSnapshot('cas_artifact');
    } else if (preferred === 'version_snapshot') {
      recovered = tryVersionSnapshot('version_snapshot');
    } else if (preferred === 'file_backups') {
      recovered = tryFileBackups();
    } else if (preferred === 'local_dir' && discovery.localHasRealSource) {
      sourceKind = 'local_dir';
      outcome = 'full';
      recoveredFilesCount = discovery.localFileCount;
      skippedExistingCount = discovery.localFileCount;
      const casLatest = this.artifactStore.listProjectVersionsSync(state.ownerUid, cleanId)[0];
      if (casLatest) {
        const check = verifyDirectoryAgainstManifest(targetDir, casLatest);
        verifiedTreeHash = check.ok ? casLatest.treeHash : check.actualTreeHash;
        integrityVerified = check.ok;
        if (!check.ok && check.corruptedFiles.length > 0) {
          outcome = 'partial';
          corruptedFilesReport = check.corruptedFiles;
          missingFilesReport = check.missingFiles;
          message = `Carpeta local revinculada (${discovery.localFileCount} archivo(s)), pero difiere de la última instantánea verificada (${check.corruptedFiles.length} archivo(s) modificados/corruptos, ${check.missingFiles.length} faltante(s)).`;
        } else {
          message = check.ok
            ? `Recuperación completa y verificada por SHA-256: carpeta local revinculada (${discovery.localFileCount} archivo(s)).`
            : `Carpeta local revinculada (${discovery.localFileCount} archivo(s)). Existen archivos adicionales o pendientes de nuevo respaldo.`;
        }
      } else {
        integrityVerified = false;
        message = `Carpeta local revinculada con ${discovery.localFileCount} archivo(s) existentes sin sobrescribir nada (pendiente de snapshot SHA-256).`;
      }
      recovered = true;
    }

    if (!recovered && input.preferredSource !== 'metadata_only') {
      if (discovery.localHasRealSource) {
        sourceKind = 'local_dir';
        outcome = 'full';
        recoveredFilesCount = discovery.localFileCount;
        skippedExistingCount = discovery.localFileCount;
        const casLatest = this.artifactStore.listProjectVersionsSync(state.ownerUid, cleanId)[0];
        if (casLatest) {
          const check = verifyDirectoryAgainstManifest(targetDir, casLatest);
          verifiedTreeHash = check.ok ? casLatest.treeHash : check.actualTreeHash;
          integrityVerified = check.ok;
        } else {
          integrityVerified = false;
        }
        message = `Recuperación completa: carpeta local revinculada con ${discovery.localFileCount} archivo(s) existentes sin sobrescribir nada.`;
        recovered = true;
      } else if (tryVersionSnapshot('version_snapshot')) {
        recovered = true;
      } else if (tryFileBackups()) {
        recovered = true;
      }
    }

    if (!recovered) {
      // Honest metadata-only fallback — NEVER mark as 'full' recovery!
      sourceKind = 'metadata_only';
      outcome =
        input.preferredSource === 'metadata_only'
          ? 'metadata_only'
          : 'pending_source_import';
      const existingEntries = this.countProjectEntries(targetDir);
      if (existingEntries.fileCount === 0) {
        const stubFiles =
          input.initialFiles && input.initialFiles.length > 0
            ? input.initialFiles
            : [
                {
                  path: 'README.md',
                  content: `# ${displayName}\n\n> **Estado de recuperación:** Solo metadatos (código fuente original no encontrado).\n\n${input.description?.trim() || 'Este workspace conserva únicamente los metadatos sincronizados desde Firebase.'}\n\n## Cómo restaurar el código fuente original\n1. Usa el botón **Importar ZIP original** desde **Proyectos** o **Live Studio** para cargar el respaldo directamente en este mismo \`projectId\` (\`${cleanId}\`).\n2. Los backups históricos locales no han sido eliminados ni modificados.\n\n## Objetivo registrado\n${input.goal?.trim() || 'Pendiente de importar código fuente original.'}\n`,
                },
                {
                  path: '.minato-project.json',
                  content: JSON.stringify(
                    {
                      projectId: cleanId,
                      name: displayName,
                      projectType: input.projectType || 'web',
                      techStack: Array.isArray(input.techStack) ? input.techStack : [],
                      recoveredAt: new Date().toISOString(),
                      source: 'firebase_metadata_only',
                      recoveryOutcome: outcome,
                    },
                    null,
                    2
                  ),
                },
              ];
        for (const f of stubFiles) {
          const targetFile = this.safePath(f.path, targetDir, false, state.ownerUid);
          if (!fs.existsSync(targetFile)) {
            fs.mkdirSync(path.dirname(targetFile), { recursive: true });
            fs.writeFileSync(targetFile, f.content, 'utf-8');
            createdNewFiles = true;
          }
        }
        if (input.initialFiles && input.initialFiles.length > 0) {
          recoveredFilesCount = input.initialFiles.length;
        }
      }
      message =
        discovery.zipCandidates.length > 0
          ? `Se encontró un archivo ZIP local (${discovery.zipCandidates[0].filename}) para este proyecto. Usa la recuperación asíncrona o "Importar ZIP original".`
          : 'Solo se recuperaron metadatos de Firebase. No se encontró código fuente original en carpetas locales, instantáneas de versión, backups ni exportaciones ZIP. Importa el ZIP original directamente en este proyecto.';
      recoveryErrorCode = recoveryErrorCode || 'METADATA_ONLY_SOURCE_MISSING';
    }

    const checkedAt = new Date().toISOString();
    const recoveryReport: ProjectRecoveryReport = {
      projectId: cleanId,
      outcome,
      sourceKind,
      recoveredFilesCount,
      skippedExistingCount,
      conflictsDetected,
      availableVersions: discovery.availableVersions,
      selectedVersionId,
      zipCandidates: discovery.zipCandidates.map(({ filename, size, modifiedAt }) => ({
        filename,
        size,
        modifiedAt,
      })),
      sourcesChecked: discovery.sourcesChecked,
      message,
      backupsPreserved: true,
      checkedAt,
      ...(verifiedTreeHash ? { verifiedTreeHash } : {}),
      ...(integrityVerified !== undefined ? { integrityVerified } : {}),
      ...(missingFilesReport?.length ? { missingFiles: missingFilesReport } : {}),
      ...(corruptedFilesReport?.length ? { corruptedFiles: corruptedFilesReport } : {}),
      ...(recoveryErrorCode ? { errorCode: recoveryErrorCode } : {}),
    };

    const now = checkedAt;
    const finalOutcome: ProjectRecoveryOutcome = recoveryReport.outcome;
    const persistenceAfter: ArtifactPersistenceStatus =
      finalOutcome === 'integrity_failed'
        ? 'INTEGRITY_FAILED'
        : finalOutcome === 'pending_source_import' || finalOutcome === 'metadata_only'
          ? 'METADATA_ONLY'
          : integrityVerified
            ? 'RECOVERED_VERIFIED'
            : 'LOCAL_ONLY';

    const record: ProjectRecord = {
      projectId: cleanId,
      ownerUid: state.ownerUid,
      name: displayName,
      path: targetDir,
      description: input.description ?? existing?.description ?? '',
      goal: input.goal ?? existing?.goal ?? '',
      projectType: input.projectType || existing?.projectType || 'web',
      techStack: Array.isArray(input.techStack)
        ? input.techStack.map((t) => String(t).trim()).filter(Boolean)
        : existing?.techStack || [],
      customInstructions: input.customInstructions ?? existing?.customInstructions ?? '',
      status: input.status || existing?.status || 'En desarrollo',
      archived: input.archived ?? existing?.archived ?? false,
      deletedAt: input.deletedAt !== undefined ? input.deletedAt : (existing?.deletedAt ?? null),
      createdAt: input.createdAt || existing?.createdAt || now,
      updatedAt:
        existing?.updatedAt && existing.updatedAt > (input.updatedAt || '')
          ? existing.updatedAt
          : (input.updatedAt || now),
      lastSavedAt: now,
      lastActivityAt: now,
      versionCount: Math.max(
        existing?.versionCount || 0,
        input.versionCount || 0,
        discovery.availableVersions.length
      ),
      errorCount: Math.max(existing?.errorCount || 0, input.errorCount || 0),
      recoveryOutcome: finalOutcome,
      recoverySourceKind: sourceKind,
      recoveryReport,
      persistenceStatus: persistenceAfter,
      ...(verifiedTreeHash ? { treeHash: verifiedTreeHash } : {}),
      ...(integrityVerified ? { lastVerifiedAt: checkedAt } : {}),
      lastAgentAction:
        finalOutcome === 'full'
          ? `Código fuente recuperado (${sourceKind})`
          : finalOutcome === 'partial'
            ? `Recuperación parcial (${recoveredFilesCount} archivo(s))`
            : finalOutcome === 'integrity_failed'
              ? 'Recuperación abortada por fallo de integridad SHA-256'
              : 'Solo metadatos recuperados — pendiente de importar código fuente',
      ...(input.lastError || existing?.lastError
        ? { lastError: input.lastError || existing?.lastError }
        : {}),
    };

    if (existingIdx >= 0) {
      state.projects[existingIdx] = record;
    } else {
      state.projects = [record, ...state.projects];
      this.trimProjectsToCap(state);
    }
    if (!record.deletedAt) {
      state.activePath = targetDir;
    }
    this.saveWorkspaceState(state);

    // Snapshot ONLY when real source was recovered and no snapshots exist yet
    if (
      !input.skipAutoSnapshot &&
      (finalOutcome === 'full' || finalOutcome === 'partial') &&
      discovery.availableVersions.length === 0
    ) {
      try {
        const snap = this.createProjectVersionSnapshot(
          cleanId,
          {
            label: `v1 · Recuperado (${sourceKind})`,
            summary: message.slice(0, 200),
            actorName: 'Sistema',
            trigger: 'recovery',
          },
          state.ownerUid
        );
        if (snap.treeHash) {
          recoveryReport.verifiedTreeHash = snap.treeHash;
          recoveryReport.integrityVerified = true;
        }
      } catch (snapErr) {
        const errMsg = snapErr instanceof Error ? snapErr.message : String(snapErr);
        record.lastBackupError = `Fallo al crear snapshot post-recuperación: ${errMsg}`;
        this.artifactOutbox.markProjectStatus(state.ownerUid, cleanId, 'SYNC_FAILED', {
          error: record.lastBackupError,
        });
        if (process.env.NODE_ENV !== 'test') {
          console.error(`[Minato Persistence] ${record.lastBackupError}`);
        }
      }
    }

    this.recordOperation(
      'recover_project',
      targetDir,
      `${finalOutcome}: ${message.slice(0, 180)}`,
      finalOutcome === 'full' ? 'ok' : finalOutcome === 'integrity_failed' ? 'error' : 'warning',
      targetDir,
      state.ownerUid
    );
    invalidateProjectTechInventory(targetDir);
    this.emitActivity(
      {
        type: 'backup_restored',
        agentName: 'Sistema',
        path: targetDir,
        status: finalOutcome === 'integrity_failed' ? 'error' : 'ok',
        message: `Proyecto recuperado: ${displayName}`,
      },
      state.ownerUid
    );

    const counts = this.countProjectEntries(targetDir);
    const savedRec = state.projects.find((p) => p.projectId === cleanId) || record;
    return {
      project: {
        ...savedRec,
        localExists: true,
        fileCount: counts.fileCount,
        folderCount: counts.folderCount,
        deletedBackupCount: this.countDeletedBackups(targetDir, state.ownerUid),
        persistenceStatus: persistenceAfter,
        recoveryState:
          finalOutcome === 'full'
            ? 'healthy'
            : finalOutcome === 'partial'
              ? 'conflict'
              : finalOutcome === 'integrity_failed'
                ? 'error'
                : 'needs_local_recovery',
        recoveryOutcome: finalOutcome,
        recoverySourceKind: sourceKind,
        recoveryReport,
        storageLocation: 'local_and_firebase',
      },
      createdNewFiles,
      existedLocally,
      recoveryReport,
    };
  }

  /**
   * Versión asíncrona de recuperación que además puede extraer automáticamente respaldos ZIP locales
   * encontrados en el sandbox del usuario o en `minato-exports`.
   */
  async recoverOrHydrateProjectAsync(
    input: Parameters<WorkspaceManagerCoreLayer['recoverOrHydrateProject']>[0],
    ownerUid = 'local'
  ): Promise<ReturnType<WorkspaceManagerCoreLayer['recoverOrHydrateProject']>> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const discovery = this.discoverRecoverySources(
      { projectId: input.projectId, name: input.name, path: input.path },
      state.ownerUid
    );
    const shouldUseZip =
      discovery.zipCandidates.length > 0 &&
      (input.preferredSource === 'zip_archive' ||
        (!input.preferredSource || input.preferredSource === 'auto') &&
          discovery.recommendedSource === 'zip_archive');

    if (shouldUseZip) {
      const zipPath = discovery.zipCandidates[0].fullPath;
      const zipBuf = fs.readFileSync(zipPath);
      const res = await this.recoverProjectFromZipBuffer(
        input.projectId,
        {
          name: input.name,
          description: input.description,
          goal: input.goal,
          projectType: input.projectType,
          techStack: input.techStack,
          customInstructions: input.customInstructions,
          status: input.status,
          archived: input.archived,
          deletedAt: input.deletedAt,
          createdAt: input.createdAt,
          updatedAt: input.updatedAt,
          allowOverwriteNewer: input.allowOverwriteNewer,
          zipFilename: discovery.zipCandidates[0].filename,
        },
        zipBuf,
        state.ownerUid
      );
      return {
        project: res.project,
        createdNewFiles: res.recoveryReport.recoveredFilesCount > 0,
        existedLocally: Boolean(discovery.localDirPath),
        recoveryReport: res.recoveryReport,
      };
    }

    // Try remote GitHub private backup if configured and no local dir or version snapshot exists
    const shouldTryRemote =
      this.remoteArtifactStore.getStatus().configured &&
      (input.preferredSource === 'github_private' ||
        ((!input.preferredSource || input.preferredSource === 'auto') &&
          !discovery.localHasRealSource &&
          discovery.availableVersions.length === 0));

    if (shouldTryRemote) {
      const remoteVersions = await this.remoteArtifactStore.listProjectVersions(
        state.ownerUid,
        input.projectId
      );
      if (remoteVersions.length > 0) {
        for (const rv of remoteVersions) {
          this.recordRemoteVersionHighWater(
            state.ownerUid,
            input.projectId,
            Math.max(rv.versionNumber || 0, parseVersionNumberFromId(rv.versionId))
          );
        }
        const chosen = input.preferredVersionId
          ? remoteVersions.find((v) => v.versionId === input.preferredVersionId) || remoteVersions[0]
          : remoteVersions[0];
        const safeSlug = discovery.safeSlug;
        let targetDir = discovery.localDirPath || path.join(state.userSandboxRoot, safeSlug);
        fs.mkdirSync(targetDir, { recursive: true });
        targetDir = this.validateProjectDir(targetDir, state.ownerUid);
        const remoteRestore = await this.remoteArtifactStore.restoreVersionToDir(
          state.ownerUid,
          input.projectId,
          chosen.versionId,
          targetDir,
          { allowOverwriteNewer: input.allowOverwriteNewer }
        );
        if (remoteRestore.ok) {
          // Persist restored project locally and create ONE verified local CAS snapshot without re-enqueueing
          const baseRec = this.recoverOrHydrateProject(
            { ...input, preferredSource: 'local_dir', skipAutoSnapshot: true },
            state.ownerUid
          );
          const snap = this.createProjectVersionSnapshot(
            input.projectId,
            {
              label: `Recuperado desde GitHub (${chosen.label})`,
              summary: remoteRestore.detail,
              actorName: 'Sistema',
              trigger: 'recovery',
              enqueueRemote: false,
            },
            state.ownerUid
          );
          this.artifactOutbox.markProjectStatus(
            state.ownerUid,
            input.projectId,
            'BACKED_UP_VERIFIED',
            {
              error: undefined,
              remoteBackupAt: chosen.createdAt,
              verifiedAt: new Date().toISOString(),
              remoteVersionId: chosen.versionId,
              remoteTreeHash: chosen.treeHash,
            }
          );
          this.syncOutboxStatusesToState(state.ownerUid);
          baseRec.recoveryReport.sourceKind = 'github_private';
          baseRec.recoveryReport.selectedVersionId = chosen.versionId;
          baseRec.recoveryReport.verifiedTreeHash = snap.treeHash;
          baseRec.recoveryReport.integrityVerified = true;
          baseRec.recoveryReport.message = remoteRestore.detail;
          baseRec.project.persistenceStatus = 'RECOVERED_VERIFIED';
          baseRec.project.lastRemoteBackupAt = chosen.createdAt;
          baseRec.project.lastRemoteVersionId = chosen.versionId;
          return baseRec;
        }
      }
    }

    return this.recoverOrHydrateProject(input, state.ownerUid);
  }

  /**
   * Restaura el código fuente original desde un archivo ZIP directamente en un `projectId` existente
   * (sin duplicar el proyecto). Valida propiedad, protege contra Zip-Slip, detecta conflictos con
   * archivos locales más nuevos y crea una instantánea de recuperación sin borrar backups históricos.
   */
  async recoverProjectFromZipBuffer(
    projectId: string,
    metadata: {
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
    },
    buffer: Buffer,
    ownerUid = 'local'
  ): Promise<{
    project: ProjectRecord;
    recoveryReport: ProjectRecoveryReport;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const cleanId = String(projectId || '').trim();
    if (!cleanId) {
      throw new WorkspaceProjectError('PROJECT_INVALID', 'projectId obligatorio.', 400);
    }
    const conflictOwner = this.findProjectOwnerConflict(cleanId, state.ownerUid);
    if (conflictOwner) {
      throw new WorkspaceProjectError(
        'PROJECT_OWNER_MISMATCH',
        'Acceso denegado: este proyecto pertenece a otro usuario.',
        403
      );
    }

    const limits = getZipImportLimits();
    if (limits.maxUploadBytes > 0 && buffer.length > limits.maxUploadBytes) {
      throw new Error(
        `El archivo ZIP supera el límite configurado (${limits.maxUploadMb} MB).`
      );
    }

    const existingIdx = state.projects.findIndex((p) => p.projectId === cleanId);
    const existing = existingIdx >= 0 ? state.projects[existingIdx] : undefined;
    const displayName = metadata.name?.trim() || existing?.name || cleanId;
    const discovery = this.discoverRecoverySources(
      { projectId: cleanId, name: displayName },
      state.ownerUid
    );

    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    } catch {
      zip = await JSZip.loadAsync(buffer, { checkCRC32: false });
    }
    const entries = Object.values(zip.files).filter((e) => !e.dir);
    if (entries.length === 0) {
      throw new Error('El archivo ZIP no contiene archivos válidos.');
    }
    if (limits.maxFiles > 0 && entries.length > limits.maxFiles) {
      throw new Error(
        `El ZIP contiene ${entries.length} archivos y supera el límite de ${limits.maxFiles}.`
      );
    }

    const conflictsDetected: ProjectRecoveryConflict[] = [];
    const normalizedEntries: Array<{ rel: string; entry: JSZip.JSZipObject }> = [];
    for (const entry of entries) {
      const rawName =
        (entry as JSZip.JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName ||
        entry.name;
      const resolved = this.resolveSafeZipRelativePath(rawName, entry.name);
      if (!resolved.ok) {
        if (metadata.skipUnsafeEntries !== false) {
          conflictsDetected.push({ path: rawName.slice(0, 260), reason: 'unsafe_path' });
          continue;
        }
        throw new Error(resolved.reason);
      }
      if (
        !metadata.includeIgnoredDirs &&
        resolved.segments.some((s) => s === '.git' || IGNORED_DIRS.has(s))
      ) {
        continue;
      }
      const base = resolved.segments[resolved.segments.length - 1];
      if (isSensitiveFilename(base)) continue;
      normalizedEntries.push({ rel: resolved.normalized, entry });
    }

    if (normalizedEntries.length === 0) {
      throw new Error('No se encontraron archivos fuente seguros dentro del ZIP.');
    }

    const firstSegs = new Set(normalizedEntries.map((e) => e.rel.split('/')[0]));
    const stripPrefix =
      !metadata.preserveRootFolder &&
      firstSegs.size === 1 &&
      normalizedEntries.every((e) => e.rel.includes('/'))
        ? `${Array.from(firstSegs)[0]}/`
        : '';

    let targetDir = discovery.localDirPath || '';
    if (!targetDir) {
      let candidateDir = path.join(state.userSandboxRoot, discovery.safeSlug);
      const ownedByAnother = state.projects.some(
        (p) => path.resolve(p.path) === path.resolve(candidateDir) && p.projectId !== cleanId
      );
      if (ownedByAnother) {
        const suffix = cleanId.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase() || crypto.randomUUID().slice(0, 6);
        candidateDir = path.join(state.userSandboxRoot, `${discovery.safeSlug}-${suffix}`);
      }
      fs.mkdirSync(candidateDir, { recursive: true });
      targetDir = this.validateProjectDir(candidateDir, state.ownerUid);
    } else {
      targetDir = this.validateProjectDir(targetDir, state.ownerUid);
    }

    const allowOverwriteNewer = Boolean(metadata.allowOverwriteNewer);
    const wasStubDir = this.isMetadataStubOnlyDir(targetDir);
    let recoveredFilesCount = 0;
    let skippedExistingCount = 0;
    let totalExtractedBytes = 0;

    for (const item of normalizedEntries) {
      const rel = stripPrefix ? item.rel.slice(stripPrefix.length) : item.rel;
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        conflictsDetected.push({ path: item.rel, reason: 'unsafe_path' });
        continue;
      }
      let buf: Buffer;
      try {
        buf = await item.entry.async('nodebuffer');
      } catch {
        conflictsDetected.push({ path: rel, reason: 'corrupted_entry' });
        continue;
      }
      if (limits.maxSingleFileBytes > 0 && buf.length > limits.maxSingleFileBytes) {
        conflictsDetected.push({ path: rel, reason: 'corrupted_entry' });
        continue;
      }
      totalExtractedBytes += buf.length;
      if (limits.maxUncompressedBytes > 0 && totalExtractedBytes > limits.maxUncompressedBytes) {
        throw new Error(`El contenido descomprimido supera el límite (${limits.maxUncompressedMb} MB).`);
      }

      let dest: string;
      try {
        dest = this.safePath(rel, targetDir, false, state.ownerUid);
      } catch {
        conflictsDetected.push({ path: rel, reason: 'unsafe_path' });
        continue;
      }

      const entryTimeMs = item.entry.date ? item.entry.date.getTime() : 0;
      const sourceSha = computeBufferSha256(buf);
      if (fs.existsSync(dest)) {
        const destStat = fs.statSync(dest);
        const destSha = computeBufferSha256(fs.readFileSync(dest));
        if (destSha === sourceSha) {
          skippedExistingCount += 1;
          continue;
        }
        const isStubFile = wasStubDir && (rel === '.minato-project.json' || rel === 'README.md');
        if (!isStubFile && destStat.mtimeMs > entryTimeMs && !allowOverwriteNewer) {
          conflictsDetected.push({
            path: rel,
            reason: 'local_file_newer',
            localUpdatedAt: destStat.mtime.toISOString(),
            sourceTimestamp: entryTimeMs > 0 ? new Date(entryTimeMs).toISOString() : undefined,
          });
          continue;
        }
        if (!isStubFile && allowOverwriteNewer) {
          try {
            this.createBackupRecord(rel, dest, targetDir, 'before-restore-', state.ownerUid);
          } catch {
            // non-fatal
          }
        }
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      recoveredFilesCount += 1;
    }

    // If the ZIP did not include a custom .minato-project.json, update stub marker cleanly so projectId stays linked
    if (wasStubDir) {
      const markerPath = path.join(targetDir, '.minato-project.json');
      const marker = this.readMetadataMarker(targetDir);
      if (marker?.source === 'firebase_metadata_only' || marker?.source === 'firebase_metadata_recovery') {
        try {
          fs.unlinkSync(markerPath);
        } catch {
          // ignore
        }
      }
    }

    const outcome: ProjectRecoveryOutcome =
      recoveredFilesCount === 0 && skippedExistingCount === 0
        ? 'pending_source_import'
        : conflictsDetected.length > 0
          ? 'partial'
          : 'full';

    const checkedAt = new Date().toISOString();
    const zipLabel = metadata.zipFilename || 'respaldo.zip';
    const message =
      outcome === 'full'
        ? `Recuperación completa desde ZIP (${zipLabel}): ${recoveredFilesCount} archivo(s) restaurados${
            skippedExistingCount > 0 ? `, ${skippedExistingCount} ya idénticos` : ''
          }.`
        : outcome === 'partial'
          ? `Recuperación parcial desde ZIP (${zipLabel}): ${recoveredFilesCount} restaurado(s), ${conflictsDetected.length} entrada(s)/conflicto(s) protegidos.`
          : `No se pudo restaurar ningún archivo válido desde ${zipLabel}.`;

    const sourcesChecked: ProjectRecoverySourceCheck[] = [
      ...discovery.sourcesChecked.filter((s) => s.source !== 'zip_archive'),
      {
        source: 'zip_archive',
        found: recoveredFilesCount > 0 || skippedExistingCount > 0,
        itemCount: normalizedEntries.length,
        pathOrId: zipLabel,
        latestTimestamp: checkedAt,
        detail: message,
      },
    ];

    const recoveryReport: ProjectRecoveryReport = {
      projectId: cleanId,
      outcome,
      sourceKind: 'zip_archive',
      recoveredFilesCount,
      skippedExistingCount,
      conflictsDetected,
      availableVersions: discovery.availableVersions,
      zipCandidates: discovery.zipCandidates.map(({ filename, size, modifiedAt }) => ({
        filename,
        size,
        modifiedAt,
      })),
      sourcesChecked,
      message,
      backupsPreserved: true,
      checkedAt,
    };

    const record: ProjectRecord = {
      projectId: cleanId,
      ownerUid: state.ownerUid,
      name: displayName,
      path: targetDir,
      description: metadata.description ?? existing?.description ?? '',
      goal: metadata.goal ?? existing?.goal ?? '',
      projectType: metadata.projectType || existing?.projectType || 'web',
      techStack: Array.isArray(metadata.techStack)
        ? metadata.techStack
        : existing?.techStack || [],
      customInstructions: metadata.customInstructions ?? existing?.customInstructions ?? '',
      status: metadata.status || existing?.status || 'En desarrollo',
      archived: metadata.archived ?? existing?.archived ?? false,
      deletedAt: metadata.deletedAt !== undefined ? metadata.deletedAt : (existing?.deletedAt ?? null),
      createdAt: metadata.createdAt || existing?.createdAt || checkedAt,
      updatedAt: checkedAt,
      lastSavedAt: checkedAt,
      lastActivityAt: checkedAt,
      versionCount: existing?.versionCount || 0,
      errorCount: existing?.errorCount || 0,
      favorite: Boolean(existing?.favorite),
      lastRun: existing?.lastRun ?? null,
      recoveryOutcome: outcome,
      recoverySourceKind: 'zip_archive',
      recoveryReport,
      lastAgentAction: `Código fuente recuperado desde ZIP (${recoveredFilesCount} archivo(s))`,
      ...(existing?.lastError ? { lastError: existing.lastError } : {}),
    };

    if (existingIdx >= 0) {
      state.projects[existingIdx] = record;
    } else {
      state.projects = [record, ...state.projects];
      this.trimProjectsToCap(state);
    }
    if (!record.deletedAt) {
      state.activePath = targetDir;
    }
    this.saveWorkspaceState(state);

    if (recoveredFilesCount > 0) {
      try {
        const snap = this.createProjectVersionSnapshot(
          cleanId,
          {
            label: `Recuperado desde ZIP (${zipLabel})`,
            summary: `${recoveredFilesCount} archivo(s) restaurados desde ${zipLabel}`,
            actorName: 'Usuario',
            trigger: 'import_zip',
          },
          state.ownerUid
        );
        if (snap.treeHash) {
          recoveryReport.verifiedTreeHash = snap.treeHash;
          recoveryReport.integrityVerified = true;
        }
      } catch (snapErr) {
        const errMsg = snapErr instanceof Error ? snapErr.message : String(snapErr);
        record.lastBackupError = `Fallo al crear snapshot post-ZIP: ${errMsg}`;
        this.artifactOutbox.markProjectStatus(state.ownerUid, cleanId, 'SYNC_FAILED', {
          error: record.lastBackupError,
        });
        if (process.env.NODE_ENV !== 'test') {
          console.error(`[Minato Persistence] ${record.lastBackupError}`);
        }
      }
    }

    this.recordOperation(
      'recover_project_zip',
      targetDir,
      message,
      outcome === 'full' ? 'ok' : 'warning',
      targetDir,
      state.ownerUid
    );
    invalidateProjectTechInventory(targetDir);
    this.emitActivity(
      {
        type: 'backup_restored',
        agentName: 'Sistema',
        path: targetDir,
        status: 'ok',
        message: `Código recuperado desde ZIP: ${displayName}`,
      },
      state.ownerUid
    );

    const counts = this.countProjectEntries(targetDir);
    const savedRec = state.projects.find((p) => p.projectId === cleanId) || record;
    return {
      project: {
        ...savedRec,
        localExists: true,
        fileCount: counts.fileCount,
        folderCount: counts.folderCount,
        deletedBackupCount: this.countDeletedBackups(targetDir, state.ownerUid),
        recoveryState: outcome === 'full' ? 'healthy' : outcome === 'partial' ? 'conflict' : 'needs_local_recovery',
        recoveryOutcome: outcome,
        recoverySourceKind: 'zip_archive',
        recoveryReport,
        storageLocation: 'local_and_firebase',
      },
      recoveryReport,
    };
  }

  async recoverProjectFromZipFile(
    projectId: string,
    zipFilePath: string,
    metadata: Parameters<WorkspaceManagerCoreLayer['recoverProjectFromZipBuffer']>[1],
    ownerUid = 'local'
  ): ReturnType<WorkspaceManagerCoreLayer['recoverProjectFromZipBuffer']> {
    const buffer = fs.readFileSync(zipFilePath);
    return this.recoverProjectFromZipBuffer(projectId, metadata, buffer, ownerUid);
  }

  restoreProjectsBulk(
    projectIds: string[],
    ownerUid = 'local'
  ): {
    restored: ProjectRecord[];
    failed: Array<{ projectId: string; error: string; code?: ProjectErrorCode }>;
  } {
    const restored: ProjectRecord[] = [];
    const failed: Array<{ projectId: string; error: string; code?: ProjectErrorCode }> = [];
    const seen = new Set<string>();
    for (const rawId of projectIds) {
      const pid = String(rawId || '').trim();
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      try {
        restored.push(this.restoreProject(pid, ownerUid));
      } catch (err: unknown) {
        failed.push({
          projectId: pid,
          error: err instanceof Error ? err.message : String(err),
          code: err instanceof WorkspaceProjectError ? err.code : undefined,
        });
      }
    }
    return { restored, failed };
  }


  // Fase 27 · Respaldo previo al borrado permanente: copia recuperable en
  // BACKUPS_ROOT/deleted-projects/<owner>/<backupId>/ (files/ + manifest.json
  // con SHA-256). Sobrevive al borrado de carpeta, versiones, CAS y bucket;
  // sin archivos sensibles. Se conservan los últimos DELETED_PROJECT_BACKUPS_MAX.
  protected deletedBackupsRoot(ownerUid: string): string {
    return path.join(BACKUPS_ROOT, 'deleted-projects', safeOwnerSlug(ownerUid));
  }

  protected createPreDeleteBackup(
    state: OwnerWorkspaceState,
    target: ProjectRecord
  ): {
    backupId: string;
    fileCount: number;
    sizeBytes: number;
    excludedSensitiveCount: number;
    prunedBackups: number;
  } {
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const safeId = target.projectId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
    const backupId = `${safeId}-${stamp}-${crypto.randomUUID().slice(0, 6)}`;
    const root = this.deletedBackupsRoot(state.ownerUid);
    const backupDir = path.join(root, backupId);
    const filesDir = path.join(backupDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    const files: Array<{ path: string; size: number; sha256: string }> = [];
    let sizeBytes = 0;
    let excludedSensitiveCount = 0;
    const folderExists =
      Boolean(target.path) &&
      fs.existsSync(target.path) &&
      fs.statSync(target.path).isDirectory();
    if (folderExists) {
      const walk = (dir: string, depth: number) => {
        if (depth > 24) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) continue;
          const abs = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name)) continue;
            walk(abs, depth + 1);
            continue;
          }
          if (!entry.isFile()) continue;
          if (isSensitiveFilename(entry.name)) {
            excludedSensitiveCount += 1;
            continue;
          }
          const rel = path.relative(target.path, abs).split(path.sep).join('/');
          const dst = path.join(filesDir, ...rel.split('/'));
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(abs, dst);
          const size = fs.statSync(dst).size;
          files.push({ path: rel, size, sha256: computeBufferSha256(fs.readFileSync(dst)) });
          sizeBytes += size;
        }
      };
      walk(target.path, 0);
    }
    const manifest = {
      backupId,
      projectId: target.projectId,
      name: target.name,
      description: target.description,
      goal: target.goal,
      projectType: target.projectType,
      techStack: target.techStack,
      customInstructions: target.customInstructions,
      status: target.status,
      favorite: Boolean(target.favorite),
      ghostFolder: !folderExists,
      deletedAt: now.toISOString(),
      fileCount: files.length,
      sizeBytes,
      excludedSensitiveCount,
      files,
    };
    fs.writeFileSync(
      path.join(backupDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf-8'
    );
    // Poda declarada: solo los últimos N respaldos de borrado por dueño.
    let prunedBackups = 0;
    const existing = this.listDeletedProjectBackups(state.ownerUid);
    for (const old of existing.slice(DELETED_PROJECT_BACKUPS_MAX)) {
      const oldDir = path.join(root, old.backupId);
      if (isStrictlyInsideRoot(oldDir, root)) {
        fs.rmSync(oldDir, { recursive: true, force: true });
        prunedBackups += 1;
      }
    }
    return {
      backupId,
      fileCount: files.length,
      sizeBytes,
      excludedSensitiveCount,
      prunedBackups,
    };
  }

  listDeletedProjectBackups(ownerUid = 'local'): Array<{
    backupId: string;
    projectId: string;
    name: string;
    deletedAt: string;
    fileCount: number;
    sizeBytes: number;
    excludedSensitiveCount: number;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.deletedBackupsRoot(state.ownerUid);
    if (!fs.existsSync(root)) return [];
    const out: ReturnType<WorkspaceManagerRecoveryLayer['listDeletedProjectBackups']> = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      try {
        const manifest = JSON.parse(
          fs.readFileSync(path.join(root, entry.name, 'manifest.json'), 'utf-8')
        ) as Record<string, unknown>;
        out.push({
          backupId: String(manifest.backupId || entry.name),
          projectId: String(manifest.projectId || ''),
          name: String(manifest.name || entry.name),
          deletedAt: String(manifest.deletedAt || ''),
          fileCount: Number(manifest.fileCount || 0),
          sizeBytes: Number(manifest.sizeBytes || 0),
          excludedSensitiveCount: Number(manifest.excludedSensitiveCount || 0),
        });
      } catch {
        // manifiesto ilegible: no se lista como respaldo sano
      }
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  restoreDeletedProjectBackup(
    backupId: string,
    ownerUid = 'local'
  ): { project: ProjectRecord; restoredFiles: number } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const cleanId = String(backupId || '').trim();
    if (!cleanId || cleanId.includes('/') || cleanId.includes('\\') || cleanId.includes('..')) {
      throw new WorkspaceProjectError('PROJECT_INVALID', 'Respaldo de borrado inválido.', 400);
    }
    const root = this.deletedBackupsRoot(state.ownerUid);
    const backupDir = path.join(root, cleanId);
    if (!isStrictlyInsideRoot(backupDir, root) || !fs.existsSync(path.join(backupDir, 'manifest.json'))) {
      throw new WorkspaceProjectError(
        'PROJECT_NOT_FOUND',
        'Ese respaldo de borrado ya no existe (pudo salir por el tope de respaldos).',
        404
      );
    }
    const manifest = JSON.parse(
      fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf-8')
    ) as {
      name?: string;
      description?: string;
      goal?: string;
      projectType?: ProjectType;
      techStack?: string[];
      customInstructions?: string;
      favorite?: boolean;
      files?: Array<{ path: string; size: number; sha256: string }>;
    };
    const filesDir = path.join(backupDir, 'files');
    // Verificar SHA-256 antes de crear nada: respaldo dañado no se restaura a medias.
    for (const f of manifest.files || []) {
      const abs = path.join(filesDir, ...f.path.split('/'));
      if (!fs.existsSync(abs) || computeBufferSha256(fs.readFileSync(abs)) !== f.sha256) {
        throw new WorkspaceProjectError(
          'PROJECT_INVALID',
          `El respaldo está dañado: "${f.path}" no coincide con su SHA-256. No se restauró nada.`,
          409
        );
      }
    }
    const desired = manifest.name?.trim() || 'Proyecto restaurado';
    const taken = new Set(state.projects.map((p) => p.name.trim().toLowerCase()));
    let name = desired;
    if (taken.has(name.toLowerCase())) name = `${desired} (restaurado)`;
    for (let i = 2; taken.has(name.toLowerCase()) && i < 1000; i += 1) {
      name = `${desired} (restaurado ${i})`;
    }
    const previousActivePath = state.activePath;
    const created = this.createStructuredProject(
      {
        name,
        description: manifest.description || '',
        goal: manifest.goal || '',
        projectType: manifest.projectType || 'web',
        techStack: manifest.techStack || [],
        customInstructions: manifest.customInstructions || '',
        initialFiles: [{ path: 'README.md', content: `# ${name}\n` }],
      },
      state.ownerUid
    );
    let restoredFiles = 0;
    for (const f of manifest.files || []) {
      if (f.path === 'project.json') continue; // identidad nueva
      const src = path.join(filesDir, ...f.path.split('/'));
      const dst = this.safePath(f.path, created.path, false, state.ownerUid);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      restoredFiles += 1;
    }
    if (manifest.favorite) {
      this.updateProjectMetadata(created.projectId, { favorite: true }, state.ownerUid);
    }
    if (previousActivePath && previousActivePath !== created.path) {
      state.activePath = previousActivePath;
      this.saveWorkspaceState(state);
    }
    this.recordOperation(
      'restore_deleted_backup',
      created.path,
      `Proyecto restaurado desde respaldo previo al borrado: ${name} (${restoredFiles} archivo(s))`,
      'ok',
      created.path,
      state.ownerUid,
      { projectId: created.projectId, actorType: 'user' }
    );
    return {
      project: this.getProjectRecord(created.projectId, state.ownerUid) || created,
      restoredFiles,
    };
  }

  permanentlyDeleteProject(
    projectIdOrPath: string,
    ownerUid = 'local',
    options?: {
      requireTrash?: boolean;
      confirmed?: boolean;
      actorType?: 'user' | 'system' | 'auto';
    }
  ): {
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
  } {
    if (options?.confirmed === false) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        'Se requiere confirmación explícita para eliminar un proyecto permanentemente.',
        400
      );
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const target = this.resolveProjectOrThrow(state, projectIdOrPath);
    if (options?.requireTrash && !target.deletedAt) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        `El proyecto "${target.name}" no está en la papelera. Envíalo primero a la papelera antes de eliminarlo permanentemente.`,
        409
      );
    }
    // Fase 27: respaldo previo recuperable ANTES de borrar; si falla, no se borra.
    let preDeleteBackup: ReturnType<WorkspaceManagerRecoveryLayer['createPreDeleteBackup']>;
    try {
      preDeleteBackup = this.createPreDeleteBackup(state, target);
    } catch (err) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        `No se eliminó "${target.name}": falló el respaldo previo recuperable (${err instanceof Error ? err.message : String(err)}).`,
        500
      );
    }
    state.projects = state.projects.filter((p) => p.projectId !== target.projectId);
    if (
      target.path.startsWith(`${state.userSandboxRoot}${path.sep}`) &&
      path.basename(target.path) === 'minato-demo-api'
    ) {
      state.demoSeedDismissed = true;
    }

    // Remove folder on disk ONLY if it is a real non-symlink directory strictly inside the owner's sandbox root
    let deletedLocal = false;
    if (target.path && isStrictlyInsideRoot(target.path, state.userSandboxRoot)) {
      fs.rmSync(target.path, { recursive: true, force: true });
      invalidateProjectTechInventory(target.path);
      deletedLocal = true;
    }

    // Clean up project versions directory safely inside VERSIONS_ROOT
    let cleanedVersions = 0;
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, target.projectId);
    if (isStrictlyInsideRoot(versionsDir, VERSIONS_ROOT)) {
      try {
        cleanedVersions = fs
          .readdirSync(versionsDir, { withFileTypes: true })
          .filter((e) => e.isDirectory()).length;
        fs.rmSync(versionsDir, { recursive: true, force: true });
      } catch {
        // Non-fatal cleanup error; project record itself is already removed
      }
    }
    void this.artifactStore.deleteProjectArtifacts(state.ownerUid, target.projectId);
    this.artifactOutbox.deleteProjectEntries(state.ownerUid, target.projectId);

    // Clean up project backup bucket safely inside BACKUPS_ROOT
    let cleanedBackups = 0;
    if (target.path) {
      const bucket = this.getBackupBucket(target.path, state.ownerUid);
      const bucketDir = path.resolve(BACKUPS_ROOT, bucket);
      const bucketPrefix = `${bucket}:`;
      for (const k of Array.from(this.backupIndex.keys())) {
        if (k.startsWith(bucketPrefix)) {
          this.backupIndex.delete(k);
        }
      }
      if (isStrictlyInsideRoot(bucketDir, BACKUPS_ROOT)) {
        try {
          cleanedBackups = fs
            .readdirSync(bucketDir, { recursive: true })
            .filter((entry) => String(entry).endsWith('.manifest.json')).length;
          fs.rmSync(bucketDir, { recursive: true, force: true });
        } catch {
          // Non-fatal cleanup error
        }
      }
      for (const attrKey of Array.from(state.fileAttributions.keys())) {
        if (attrKey === target.path || attrKey.startsWith(`${target.path}${path.sep}`)) {
          state.fileAttributions.delete(attrKey);
        }
      }
    }

    if (state.activePath === target.path) {
      state.activePath =
        state.projects.find((p) => !p.deletedAt && !p.archived)?.path || '';
    }
    const nextActiveRec = state.activePath
      ? state.projects.find((p) => p.path === state.activePath)
      : undefined;
    this.saveWorkspaceState(state);
    this.recordOperation(
      'delete_project_permanent',
      target.path,
      `Eliminado permanentemente: ${target.name} (${cleanedVersions} versión(es), ${cleanedBackups} backup(s))`,
      'warning',
      target.path,
      state.ownerUid,
      { projectId: target.projectId, actorType: options?.actorType || 'user' }
    );
    return {
      deleted: target.projectId,
      projectId: target.projectId,
      existedLocally: true,
      deletedLocal,
      nextActivePath: state.activePath,
      nextActiveProjectId: nextActiveRec?.projectId,
      cleanedVersions,
      cleanedBackups,
      preDeleteBackup,
    };
  }

  /**
   * Elimina permanentemente múltiples proyectos que se encuentren en la papelera del propietario,
   * exigiendo confirmación explícita y aislando cualquier fallo individual sin afectar a los demás.
   */
  permanentlyDeleteProjectsBulk(
    projectIds: string[],
    ownerUid = 'local',
    options?: { requireTrash?: boolean; confirmed?: boolean }
  ): {
    deleted: Array<{
      projectId: string;
      deletedLocal: boolean;
      cleanedVersions: number;
      cleanedBackups: number;
      preDeleteBackup?: { backupId: string; fileCount: number; sizeBytes: number };
    }>;
    failed: Array<{ projectId: string; error: string; code?: ProjectErrorCode }>;
  } {
    if (!options?.confirmed) {
      throw new WorkspaceProjectError(
        'PROJECT_INVALID',
        'Se requiere confirmación explícita para eliminar proyectos permanentemente.',
        400
      );
    }
    const deleted: Array<{
      projectId: string;
      deletedLocal: boolean;
      cleanedVersions: number;
      cleanedBackups: number;
      preDeleteBackup?: { backupId: string; fileCount: number; sizeBytes: number };
    }> = [];
    const failed: Array<{ projectId: string; error: string; code?: ProjectErrorCode }> = [];
    const seen = new Set<string>();
    for (const rawId of projectIds) {
      const pid = String(rawId || '').trim();
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      try {
        const res = this.permanentlyDeleteProject(pid, ownerUid, {
          requireTrash: options.requireTrash !== false,
          confirmed: true,
          actorType: 'user',
        });
        deleted.push({
          projectId: res.projectId,
          deletedLocal: res.deletedLocal,
          cleanedVersions: res.cleanedVersions,
          cleanedBackups: res.cleanedBackups,
          preDeleteBackup: res.preDeleteBackup,
        });
      } catch (err: unknown) {
        failed.push({
          projectId: pid,
          error: err instanceof Error ? err.message : String(err),
          code: err instanceof WorkspaceProjectError ? err.code : undefined,
        });
      }
    }
    this.recordOperation(
      'delete_projects_permanent_bulk',
      `${deleted.length} proyecto(s)`,
      `Eliminación masiva en papelera: ${deleted.length} eliminados, ${failed.length} fallidos`,
      failed.length > 0 ? 'warning' : 'ok',
      '',
      ownerUid,
      { actorType: 'user' }
    );
    return { deleted, failed };
  }

  async exportProjectZip(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): Promise<{
    filename: string;
    buffer: Buffer;
    fileCount: number;
    skippedSensitiveCount: number;
    skippedOversizedCount: number;
    truncatedCount: number;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    const root = rec
      ? this.assertPathAllowedForOwner(state, rec.path)
      : this.activeRoot(projectIdOrPath, state.ownerUid);
    const limits = getZipImportLimits();
    const zip = new JSZip();
    const files = this.listFiles('', root, limits.maxListFiles, state.ownerUid);
    // Fase 27: ninguna omisión en silencio — sensibles, grandes y truncado
    // por tope de listado se cuentan y viajan en cabeceras de la ruta.
    const diskTotal = this.countProjectEntries(root).diskFileCount;
    let added = 0;
    let skippedSensitiveCount = 0;
    let skippedOversizedCount = 0;
    for (const f of files) {
      if (isSensitiveFilename(path.basename(f.path))) {
        skippedSensitiveCount += 1;
        continue;
      }
      if (limits.maxSingleFileBytes > 0 && f.size > limits.maxSingleFileBytes) {
        skippedOversizedCount += 1;
        continue;
      }
      try {
        const abs = this.safePath(f.path, root, false, state.ownerUid);
        const bytes = fs.readFileSync(abs);
        zip.file(f.path, bytes);
        added += 1;
      } catch {
        skippedOversizedCount += 1;
        continue;
      }
    }
    const truncatedCount = Math.max(
      0,
      diskTotal - files.length
    );
    const baseName = (rec?.name || path.basename(root) || 'minato-project')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-');
    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    return {
      filename: `${baseName}.zip`,
      buffer,
      fileCount: added,
      skippedSensitiveCount,
      skippedOversizedCount,
      truncatedCount,
    };
  }

  protected resolveSafeZipRelativePath(
    rawName: string,
    fallbackName: string
  ): { ok: true; segments: string[]; normalized: string } | { ok: false; reason: string } {
    if (rawName.includes('\0') || fallbackName.includes('\0')) {
      return { ok: false, reason: 'Ruta con byte nulo (\\0) detectada.' };
    }
    if (
      /^([A-Za-z]:|[\\/])/.test(rawName) ||
      /^([A-Za-z]:|[\\/])/.test(fallbackName)
    ) {
      return { ok: false, reason: 'Ruta absoluta o peligrosa (Zip-Slip) detectada en el archivo ZIP.' };
    }
    const unix = rawName.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
    const segments = unix.split('/').filter((s) => s.length > 0 && s !== '.');
    if (segments.some((s) => s === '..')) {
      return { ok: false, reason: 'Ruta traversal peligrosa (Zip-Slip) detectada en el archivo ZIP.' };
    }
    if (segments.length === 0) {
      return { ok: false, reason: 'Ruta vacía tras normalizar.' };
    }
    return { ok: true, segments, normalized: segments.join('/') };
  }

  protected buildDuplicateSafePath(relPath: string, counter: number): string {
    const ext = path.posix.extname(relPath);
    const base = relPath.slice(0, relPath.length - ext.length);
    return `${base}.__duplicate-${counter}${ext}`;
  }
}
