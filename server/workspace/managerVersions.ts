// WorkspaceManager (capa versiones): importación ZIP, snapshots de versión, diff/rollback e identidad/estructura del proyecto.
// Extraído de server/workspace.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { ProjectActivitySummary, ProjectRecord, ProjectTechInventory, ProjectVersionSnapshot } from '../types.ts';
import { getProjectListMaxFiles, getZipImportLimits } from '../zipImportConfig.ts';
import fs from 'node:fs';
import JSZip from 'jszip';
import path from 'node:path';
import crypto from 'node:crypto';
import { analyzeProjectTechInventory, invalidateProjectTechInventory } from '../capabilities/projectTechInventory.ts';
import { parseVersionNumberFromId } from '../persistence/artifactOutbox.ts';
import { buildProjectManifestSync, computeFileSha256ChunkedSync, isSecretExcludedFilename, verifyDirectoryAgainstManifest, writeFileAtomicSync } from '../persistence/projectArtifactStore.ts';
import { createTwoFilesPatch } from 'diff';
import { WorkspaceManagerRecoveryLayer } from './managerRecovery.ts';
import { IGNORED_DIRS, MAX_WORKSPACE_PROJECTS, VERSIONS_ROOT, WorkspaceProjectError, ZipImportDuplicateInfo, ZipImportOptions, ZipImportProgress, ZipImportReport, computeBufferCrc32, computeBufferSha256, formatTimestamp, isSensitiveFilename, safeOwnerSlug } from './foundation.ts';

export abstract class WorkspaceManagerVersionsLayer extends WorkspaceManagerRecoveryLayer {
  async importProjectZipFromFile(
    zipFilePath: string,
    projectName?: string,
    options?: ZipImportOptions,
    ownerUid = 'local'
  ): Promise<{ project: ProjectRecord; report: ZipImportReport }> {
    const limits = getZipImportLimits();
    const stat = fs.statSync(zipFilePath);
    if (limits.maxUploadBytes > 0 && stat.size > limits.maxUploadBytes) {
      throw new Error(
        `El archivo ZIP (${(stat.size / (1024 * 1024)).toFixed(1)} MB) supera el límite configurado de MINATO (${limits.maxUploadMb} MB). Puedes ajustarlo con MINATO_ZIP_MAX_UPLOAD_MB.`
      );
    }
    const buffer = fs.readFileSync(zipFilePath);
    return this.importProjectZipDetailed(buffer, projectName, options, ownerUid);
  }

  async importProjectZipDetailed(
    buffer: Buffer,
    projectName?: string,
    options?: ZipImportOptions,
    ownerUid = 'local'
  ): Promise<{ project: ProjectRecord; report: ZipImportReport }> {
    const t0 = Date.now();
    const state = this.getOrCreateOwnerState(ownerUid);
    const limits = getZipImportLimits();
    const batchSize = Math.max(
      5,
      Math.min(500, options?.batchSize ?? limits.batchSize)
    );
    const signal = options?.signal;
    const emitProgress = (p: ZipImportProgress) => {
      try {
        options?.onProgress?.(p);
      } catch {
        // Non-fatal UI callback error
      }
    };

    if (signal?.aborted) {
      throw new Error('Importación ZIP cancelada por el usuario.');
    }

    if (limits.maxUploadBytes > 0 && buffer.length > limits.maxUploadBytes) {
      throw new Error(
        `El archivo ZIP (${(buffer.length / (1024 * 1024)).toFixed(1)} MB) supera el límite configurado de MINATO (${limits.maxUploadMb} MB).`
      );
    }

    emitProgress({
      phase: 'scanning',
      processed: 0,
      total: 0,
      extractedFiles: 0,
      extractedBytes: 0,
      batchIndex: 0,
      totalBatches: 0,
      warningsCount: 0,
      errorsCount: 0,
    });

    let zip: JSZip;
    let resilientCrcFallback = false;
    try {
      zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    } catch (strictErr) {
      try {
        zip = await JSZip.loadAsync(buffer, { checkCRC32: false });
        resilientCrcFallback = true;
      } catch (err) {
        throw new Error(
          `El archivo ZIP está corrupto o no tiene un formato válido: ${err instanceof Error ? err.message : String(strictErr)}`
        );
      }
    }

    const entries = Object.values(zip.files).filter((entry) => !entry.dir);
    if (entries.length === 0) {
      throw new Error('El archivo ZIP no contiene archivos válidos.');
    }
    if (limits.maxFiles > 0 && entries.length > limits.maxFiles) {
      throw new Error(
        `El ZIP contiene ${entries.length} archivos y supera el límite configurado de ${limits.maxFiles} (configurable mediante MINATO_ZIP_MAX_FILES=0 para ilimitado).`
      );
    }

    const duplicates: ZipImportDuplicateInfo[] = [];
    const corruptedEntries: Array<{ path: string; error: string }> = [];
    const unsafePaths: Array<{ path: string; reason: string }> = [];
    const skippedIgnoredSamples: string[] = [];
    const skippedSensitiveSamples: string[] = [];
    const skippedOversizedFiles: Array<{ path: string; size: number; limitBytes: number }> = [];
    const warnings: string[] = [];
    let skippedIgnoredCount = 0;
    let skippedSensitiveCount = 0;

    const normalizedEntries: Array<{ rel: string; entry: JSZip.JSZipObject }> = [];
    for (const entry of entries) {
      const rawEntryName =
        (entry as JSZip.JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName ||
        entry.name;
      const resolved = this.resolveSafeZipRelativePath(rawEntryName, entry.name);
      if (!resolved.ok) {
        if (options?.skipUnsafeEntries) {
          unsafePaths.push({ path: rawEntryName.slice(0, 260), reason: resolved.reason });
          continue;
        }
        throw new Error(resolved.reason);
      }
      const { segments, normalized } = resolved;
      if (
        !options?.includeIgnoredDirs &&
        (segments.some((s) => s === '.git') || segments.some((s) => IGNORED_DIRS.has(s)))
      ) {
        skippedIgnoredCount += 1;
        if (skippedIgnoredSamples.length < 20) skippedIgnoredSamples.push(normalized);
        continue;
      }
      const base = segments[segments.length - 1];
      if (isSensitiveFilename(base)) {
        skippedSensitiveCount += 1;
        if (skippedSensitiveSamples.length < 20) skippedSensitiveSamples.push(normalized);
        continue;
      }
      normalizedEntries.push({ rel: normalized, entry });
    }

    if (normalizedEntries.length === 0) {
      throw new Error('No se encontraron archivos seguros para importar en el ZIP.');
    }

    const firstSegs = new Set(normalizedEntries.map((e) => e.rel.split('/')[0]));
    const stripPrefix =
      !options?.preserveRootFolder &&
      firstSegs.size === 1 &&
      normalizedEntries.every((e) => e.rel.includes('/'))
        ? `${Array.from(firstSegs)[0]}/`
        : '';

    const cleanTitle =
      projectName?.trim() ||
      (stripPrefix ? stripPrefix.slice(0, -1) : '') ||
      `proyecto-importado-${crypto.randomUUID().slice(0, 6)}`;

    // Prepare isolated staging directory on disk (avoids holding all file buffers in RAM)
    const slugBase =
      cleanTitle
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'proyecto';
    const importId = crypto.randomUUID().slice(0, 10);
    const stagingDir = path.join(state.userSandboxRoot, `.import-staging-${importId}`);
    const journalPath = path.join(state.userSandboxRoot, `.import-journal-${importId}.json`);
    fs.mkdirSync(stagingDir, { recursive: true });
    const stagingRealRoot = fs.realpathSync(stagingDir);

    let extractedFiles = 0;
    let totalExtractedBytes = 0;
    let maxDepth = 0;
    const totalBatches = Math.ceil(normalizedEntries.length / batchSize);
    const seenExact = new Map<string, string>(); // rel -> sha256
    const seenLower = new Map<string, string>(); // lowerRel -> originalRel
    const dupCounters = new Map<string, number>();

    const writeJournal = (phase: string, processed: number) => {
      try {
        fs.writeFileSync(
          journalPath,
          JSON.stringify({
            importId,
            ownerUid: state.ownerUid,
            projectName: cleanTitle,
            phase,
            processed,
            total: normalizedEntries.length,
            extractedFiles,
            totalExtractedBytes,
            corruptedCount: corruptedEntries.length,
            updatedAt: new Date().toISOString(),
          }),
          'utf-8'
        );
      } catch {
        // Non-fatal journal error
      }
    };

    try {
      for (let b = 0; b < totalBatches; b += 1) {
        if (signal?.aborted) {
          throw new Error('Importación ZIP cancelada por el usuario.');
        }
        const start = b * batchSize;
        const batch = normalizedEntries.slice(start, start + batchSize);

        for (let i = 0; i < batch.length; i += 1) {
          if (signal?.aborted) {
            throw new Error('Importación ZIP cancelada por el usuario.');
          }
          const item = batch[i];
          const rel = stripPrefix ? item.rel.slice(stripPrefix.length) : item.rel;
          if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
            unsafePaths.push({ path: item.rel, reason: 'Ruta inválida tras quitar prefijo raíz.' });
            continue;
          }

          let buf: Buffer;
          try {
            buf = await item.entry.async('nodebuffer');
            if (resilientCrcFallback) {
              const entryMeta = item.entry as JSZip.JSZipObject & {
                _data?: { crc32?: number; uncompressedSize?: number };
              };
              const expectedCrc = entryMeta._data?.crc32;
              if (typeof expectedCrc === 'number') {
                const actualCrc = computeBufferCrc32(buf);
                if ((expectedCrc >>> 0) !== actualCrc) {
                  throw new Error('CRC32 inválido: la entrada está dañada.');
                }
              }
              const expectedSize = entryMeta._data?.uncompressedSize;
              if (typeof expectedSize === 'number' && expectedSize >= 0 && buf.length !== expectedSize) {
                throw new Error(
                  `Tamaño descomprimido inconsistente (esperado ${expectedSize}, recibido ${buf.length}).`
                );
              }
            }
          } catch (err) {
            corruptedEntries.push({
              path: rel,
              error: err instanceof Error ? err.message : String(err),
            });
            continue;
          }

          if (limits.maxSingleFileBytes > 0 && buf.length > limits.maxSingleFileBytes) {
            skippedOversizedFiles.push({
              path: rel,
              size: buf.length,
              limitBytes: limits.maxSingleFileBytes,
            });
            continue;
          }

          totalExtractedBytes += buf.length;
          if (limits.maxUncompressedBytes > 0 && totalExtractedBytes > limits.maxUncompressedBytes) {
            throw new Error(
              `El contenido descomprimido supera el límite configurado de ${limits.maxUncompressedMb} MB (configurable con MINATO_ZIP_MAX_UNCOMPRESSED_MB).`
            );
          }

          // Guard against extreme zip-bomb decompression ratios once extracted payload is substantial (> 10 MB)
          if (
            limits.maxCompressionRatio > 0 &&
            buffer.length > 0 &&
            totalExtractedBytes > 10 * 1024 * 1024 &&
            totalExtractedBytes / buffer.length > limits.maxCompressionRatio
          ) {
            throw new Error(
              `Posible zip-bomb detectado: proporción de compresión superior a ${limits.maxCompressionRatio}x.`
            );
          }

          const sha256 = computeBufferSha256(buf);
          let targetRel = rel;
          const prevHash = seenExact.get(rel);
          if (prevHash !== undefined) {
            if (prevHash === sha256) {
              duplicates.push({
                originalPath: rel,
                savedAs: rel,
                action: 'deduplicated_identical',
                sha256,
              });
              continue;
            }
            const nextCount = (dupCounters.get(rel) || 0) + 1;
            dupCounters.set(rel, nextCount);
            targetRel = this.buildDuplicateSafePath(rel, nextCount);
            duplicates.push({
              originalPath: rel,
              savedAs: targetRel,
              action: 'preserved_renamed',
              sha256,
            });
          } else {
            seenExact.set(rel, sha256);
            const lowerRel = rel.toLowerCase();
            const existingCase = seenLower.get(lowerRel);
            if (existingCase && existingCase !== rel) {
              duplicates.push({
                originalPath: rel,
                savedAs: rel,
                action: 'case_collision_preserved',
                sha256,
              });
            } else {
              seenLower.set(lowerRel, rel);
            }
          }

          // Strict confinement check against staging root (path traversal protection)
          const candidateTarget = path.resolve(stagingRealRoot, ...targetRel.split('/'));
          if (
            candidateTarget === stagingRealRoot ||
            !candidateTarget.startsWith(`${stagingRealRoot}${path.sep}`)
          ) {
            if (options?.skipUnsafeEntries) {
              unsafePaths.push({ path: targetRel, reason: 'Ruta fuera del directorio destino.' });
              continue;
            }
            throw new Error('Ruta peligrosa (Zip-Slip) detectada durante la extracción.');
          }

          fs.mkdirSync(path.dirname(candidateTarget), { recursive: true });
          fs.writeFileSync(candidateTarget, buf);
          extractedFiles += 1;
          const depth = targetRel.split('/').length - 1;
          if (depth > maxDepth) maxDepth = depth;
        }

        const processed = Math.min(normalizedEntries.length, start + batch.length);
        writeJournal('extracting', processed);
        emitProgress({
          phase: 'extracting',
          processed,
          total: normalizedEntries.length,
          extractedFiles,
          extractedBytes: totalExtractedBytes,
          batchIndex: b + 1,
          totalBatches,
          currentFile: batch[batch.length - 1]?.rel,
          warningsCount: duplicates.length + skippedIgnoredCount + skippedSensitiveCount + skippedOversizedFiles.length,
          errorsCount: corruptedEntries.length + unsafePaths.length,
        });

        // Yield to the event loop between batches so HTTP/SSE/health endpoints stay responsive
        if (b + 1 < totalBatches) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }

      if (extractedFiles === 0) {
        throw new Error('No se pudo extraer ningún archivo válido del ZIP.');
      }

      emitProgress({
        phase: 'finalizing',
        processed: normalizedEntries.length,
        total: normalizedEntries.length,
        extractedFiles,
        extractedBytes: totalExtractedBytes,
        batchIndex: totalBatches,
        totalBatches,
        warningsCount: duplicates.length + skippedIgnoredCount + skippedSensitiveCount + skippedOversizedFiles.length,
        errorsCount: corruptedEntries.length + unsafePaths.length,
      });

      // Atomically move staging folder into final project directory
      let finalDir = path.join(state.userSandboxRoot, slugBase);
      if (fs.existsSync(finalDir)) {
        finalDir = path.join(state.userSandboxRoot, `${slugBase}-${importId.slice(0, 6)}`);
      }
      fs.renameSync(stagingDir, finalDir);
      const resolvedDir = this.validateProjectDir(finalDir);
      try {
        if (fs.existsSync(journalPath)) fs.unlinkSync(journalPath);
      } catch {
        // ignore cleanup
      }

      const now = new Date().toISOString();
      const projectId = `proj-${crypto.randomUUID().slice(0, 12)}`;
      const record: ProjectRecord = {
        projectId,
        ownerUid: state.ownerUid,
        name: cleanTitle,
        path: resolvedDir,
        description: options?.description?.trim() || 'Importado desde archivo ZIP en MINATO Beta.',
        goal: '',
        projectType: options?.projectType || 'web',
        techStack: options?.techStack || [],
        customInstructions: '',
        status: 'Nuevo',
        archived: false,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
        lastSavedAt: now,
        lastActivityAt: now,
        lastAgentAction: `ZIP importado (${extractedFiles} archivo(s))`,
        versionCount: 0,
        errorCount: corruptedEntries.length,
      };

      state.projects = [record, ...state.projects].slice(0, MAX_WORKSPACE_PROJECTS);
      state.activePath = resolvedDir;
      this.saveWorkspaceState(state);

      let snapshotCreated = false;
      let snapshotNote: string | undefined;
      if (limits.snapshotMaxFiles === 0 || extractedFiles <= limits.snapshotMaxFiles) {
        try {
          this.createProjectVersionSnapshot(
            record.projectId,
            {
              label: 'ZIP Importado (completo)',
              summary: `${extractedFiles} archivo(s) importados desde ZIP`,
              actorName: 'Usuario',
              trigger: 'manual',
            },
            state.ownerUid
          );
          snapshotCreated = true;
        } catch (err) {
          snapshotNote = `No se pudo generar instantánea automática: ${err instanceof Error ? err.message : String(err)}`;
        }
      } else {
        snapshotNote = `Instantánea automática omitida para optimizar rendimiento (${extractedFiles} archivos > límite ${limits.snapshotMaxFiles}; configurable con MINATO_ZIP_SNAPSHOT_MAX_FILES).`;
        warnings.push(snapshotNote);
      }

      if (skippedIgnoredCount > 0) {
        warnings.push(
          `${skippedIgnoredCount} archivo(s) en carpetas ignoradas (ej. node_modules/.git) omitidos.`
        );
      }
      if (skippedSensitiveCount > 0) {
        warnings.push(
          `${skippedSensitiveCount} archivo(s) sensible(s) protegidos omitidos (ej. .env/llaves).`
        );
      }
      if (duplicates.length > 0) {
        warnings.push(`${duplicates.length} colisión(es)/duplicado(s) detectados sin pérdida silenciosa.`);
      }
      if (corruptedEntries.length > 0) {
        warnings.push(`${corruptedEntries.length} entrada(s) corrupta(s) aisladas durante la extracción.`);
      }
      if (skippedOversizedFiles.length > 0) {
        warnings.push(`${skippedOversizedFiles.length} archivo(s) superaron el límite individual.`);
      }

      this.recordOperation(
        'import_zip',
        resolvedDir,
        `ZIP importado: ${extractedFiles} archivo(s) en "${cleanTitle}" (${totalBatches} lote(s))`,
        corruptedEntries.length > 0 ? 'warning' : 'ok',
        resolvedDir,
        state.ownerUid
      );
      invalidateProjectTechInventory(resolvedDir);
      this.emitActivity(
        {
          type: 'project_created',
          agentName: 'Usuario',
          path: resolvedDir,
          status: 'ok',
          message: `ZIP importado: ${cleanTitle}`,
        },
        state.ownerUid
      );

      const report: ZipImportReport = {
        totalEntriesInZip: entries.length,
        extractedFiles,
        totalExtractedBytes,
        maxDepth,
        batchesProcessed: totalBatches,
        batchSize,
        strippedRootPrefix: stripPrefix,
        durationMs: Date.now() - t0,
        duplicates,
        corruptedEntries,
        unsafePaths,
        skippedIgnoredCount,
        skippedIgnoredSamples,
        skippedSensitiveCount,
        skippedSensitiveSamples,
        skippedOversizedFiles,
        snapshotCreated,
        snapshotNote,
        warnings,
        limitsApplied: {
          maxFiles: limits.maxFiles,
          maxUncompressedBytes: limits.maxUncompressedBytes,
          maxSingleFileBytes: limits.maxSingleFileBytes,
          maxCompressionRatio: limits.maxCompressionRatio,
        },
      };

      emitProgress({
        phase: 'completed',
        processed: normalizedEntries.length,
        total: normalizedEntries.length,
        extractedFiles,
        extractedBytes: totalExtractedBytes,
        batchIndex: totalBatches,
        totalBatches,
        warningsCount: warnings.length,
        errorsCount: corruptedEntries.length + unsafePaths.length,
      });

      return {
        project: this.getProjectRecord(record.projectId, state.ownerUid) || record,
        report,
      };
    } catch (err) {
      // Recovery: clean up partial staging directory & journal so no corrupt half-project stays behind
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      try {
        if (fs.existsSync(journalPath)) fs.unlinkSync(journalPath);
      } catch {
        // ignore cleanup error
      }
      emitProgress({
        phase: signal?.aborted ? 'cancelled' : 'failed',
        processed: extractedFiles,
        total: normalizedEntries.length,
        extractedFiles,
        extractedBytes: totalExtractedBytes,
        batchIndex: 0,
        totalBatches,
        warningsCount: warnings.length,
        errorsCount: corruptedEntries.length + 1,
      });
      throw err;
    }
  }

  async importProjectZip(
    buffer: Buffer,
    projectName?: string,
    options?: ZipImportOptions,
    ownerUid = 'local'
  ): Promise<ProjectRecord> {
    const { project } = await this.importProjectZipDetailed(buffer, projectName, options, ownerUid);
    return project;
  }

  protected getProjectVersionsDir(ownerUid: string, projectId: string): string {
    return path.join(VERSIONS_ROOT, safeOwnerSlug(ownerUid), projectId);
  }

  protected recordRemoteVersionHighWater(
    ownerUid: string,
    projectId: string,
    versionNumber: number
  ): void {
    if (!Number.isFinite(versionNumber) || versionNumber <= 0) return;
    const key = `${ownerUid}::${projectId}`;
    const prev = this.remoteHighWaterVersionNumbers.get(key) || 0;
    if (versionNumber > prev) {
      this.remoteHighWaterVersionNumbers.set(key, versionNumber);
    }
  }

  protected allocateNextVersionIdentity(
    ownerUid: string,
    projectId: string,
    rec: ProjectRecord | undefined,
    versionsDir: string,
    existing: ProjectVersionSnapshot[]
  ): { versionNumber: number; versionId: string } {
    const key = `${ownerUid}::${projectId}`;
    let maxKnown = 0;

    for (const v of existing) {
      maxKnown = Math.max(maxKnown, v.versionNumber || 0, parseVersionNumberFromId(v.versionId));
    }
    if (fs.existsSync(versionsDir)) {
      for (const entry of fs.readdirSync(versionsDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          maxKnown = Math.max(maxKnown, parseVersionNumberFromId(entry.name));
        }
      }
    }
    maxKnown = Math.max(
      maxKnown,
      this.artifactOutbox.getHighestKnownVersionNumber(ownerUid, projectId),
      this.remoteHighWaterVersionNumbers.get(key) || 0,
      this.lastAllocatedVersionNumbers.get(key) || 0,
      parseVersionNumberFromId(rec?.lastRemoteVersionId),
      parseVersionNumberFromId(rec?.recoveryReport?.selectedVersionId)
    );

    const versionNumber = maxKnown + 1;
    const baseStamp = formatTimestamp();
    let candidate = `v${versionNumber}-${baseStamp}`;
    while (
      this.artifactStore.getVersionManifestSync(ownerUid, projectId, candidate) !== null ||
      fs.existsSync(path.join(versionsDir, candidate)) ||
      this.artifactOutbox.hasVersionEntry(ownerUid, projectId, candidate)
    ) {
      this.snapshotSeqCounter = (this.snapshotSeqCounter + 1) % 10_000;
      candidate = `v${versionNumber}-${baseStamp}_${String(this.snapshotSeqCounter).padStart(4, '0')}`;
    }

    this.lastAllocatedVersionNumbers.set(key, versionNumber);
    return { versionNumber, versionId: candidate };
  }

  createProjectVersionSnapshot(
    projectIdOrPath: string,
    meta?: {
      label?: string;
      summary?: string;
      actorName?: string;
      trigger?: ProjectVersionSnapshot['trigger'];
      enqueueRemote?: boolean;
    },
    ownerUid = 'local'
  ): ProjectVersionSnapshot {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec =
      this.getProjectRecord(projectIdOrPath, state.ownerUid) ||
      this.toProjectRecord(state, { path: this.activeRoot(projectIdOrPath, state.ownerUid) });
    const root = this.assertPathAllowedForOwner(state, rec.path);
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, rec.projectId);
    fs.mkdirSync(versionsDir, { recursive: true });

    const existing = this.listProjectVersions(rec.projectId, state.ownerUid);
    const prevLatestCas = this.artifactStore.listProjectVersionsSync(state.ownerUid, rec.projectId)[0];
    const key = `${state.ownerUid}::${rec.projectId}`;
    const pendingSnapTimer = this.autoSnapshotTimers.get(key);
    if (pendingSnapTimer) {
      clearTimeout(pendingSnapTimer);
      this.autoSnapshotTimers.delete(key);
    }

    const { versionNumber, versionId } = this.allocateNextVersionIdentity(
      state.ownerUid,
      rec.projectId,
      rec,
      versionsDir,
      existing
    );
    const createdAt = new Date().toISOString();

    // 1. Build complete SHA-256 manifest with NO artificial 1.5 MB cap and explicit exclusions
    const manifest = buildProjectManifestSync(root, {
      projectId: rec.projectId,
      ownerUid: state.ownerUid,
      versionId,
      versionNumber,
      label: meta?.label?.trim() || `Versión ${versionNumber}`,
      summary: meta?.summary?.trim() || '',
      actorName: meta?.actorName || 'Usuario',
      trigger: meta?.trigger || 'manual',
      createdAt,
      ignoredDirs: IGNORED_DIRS,
    });
    if (!manifest.summary) {
      manifest.summary = `${manifest.fileCount} archivo(s) verificados por SHA-256 (${manifest.excludedFiles.filter((e) => e.reason === 'sensitive_secret').length} secreto(s) excluido(s))`;
    }

    // 2. Store & verify ALL blobs in LocalCasArtifactStore (atomic write + read-after-write SHA-256)
    const casRes = this.artifactStore.putManifestAndFilesSync(
      state.ownerUid,
      manifest,
      root
    );
    if (!casRes.ok || !casRes.verified) {
      const errMsg = casRes.error || 'No se pudo verificar la escritura del snapshot en el almacén CAS.';
      this.artifactOutbox.markProjectStatus(state.ownerUid, rec.projectId, 'SYNC_FAILED', {
        error: errMsg,
      });
      throw new Error(errMsg);
    }

    // 3. Mirror manifest & files into legacy VERSIONS_ROOT for backwards compatibility (no silent 1.5 MB drop)
    const snapDir = path.join(versionsDir, versionId);
    const filesDir = path.join(snapDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    for (const f of manifest.files) {
      const src = this.safePath(f.path, root, false, state.ownerUid);
      const dest = path.join(filesDir, ...f.path.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }

    const dirsChanged =
      JSON.stringify(manifest.directories || []) !==
      JSON.stringify(prevLatestCas?.directories || []);

    // 4. Register in outbox (auto-enqueues remote upload when a remote adapter is configured)
    const outboxRec = this.artifactOutbox.recordLocalSnapshotVerified({
      ownerUid: state.ownerUid,
      projectId: rec.projectId,
      versionId,
      versionNumber,
      treeHash: manifest.treeHash,
      fileCount: manifest.fileCount,
      totalBytes: manifest.totalBytes,
      excludedFileCount: manifest.excludedFiles.length,
      sourceDir: root,
      enqueueRemote: meta?.enqueueRemote,
      forceEnqueue: dirsChanged,
    });

    const snapshot: ProjectVersionSnapshot = {
      versionId,
      projectId: rec.projectId,
      versionNumber,
      label: manifest.label,
      summary: manifest.summary,
      actorName: manifest.actorName,
      trigger: manifest.trigger,
      createdAt,
      fileCount: manifest.fileCount,
      files: manifest.files.map((f) => ({
        path: f.path,
        size: f.size,
        sha256: f.sha256,
      })),
      treeHash: manifest.treeHash,
      totalBytes: manifest.totalBytes,
      complete: manifest.complete,
      ...(manifest.directories && manifest.directories.length > 0
        ? { directories: manifest.directories }
        : {}),
      excludedFiles: manifest.excludedFiles,
      artifactStatus: outboxRec.persistenceStatus,
      integrityVerified: true,
      remoteBackedUp: outboxRec.persistenceStatus === 'BACKED_UP_VERIFIED',
    };
    writeFileAtomicSync(
      path.join(snapDir, 'manifest.json'),
      JSON.stringify(snapshot, null, 2)
    );

    const idx = state.projects.findIndex((p) => p.projectId === rec.projectId);
    if (idx >= 0) {
      state.projects[idx] = {
        ...state.projects[idx],
        versionCount: Math.max(0, existing.length + 1),
        persistenceStatus: outboxRec.persistenceStatus,
        treeHash: manifest.treeHash,
        totalBytes: manifest.totalBytes,
        excludedFileCount: manifest.excludedFiles.length,
        lastLocalSnapshotAt: createdAt,
        lastRemoteBackupAt: outboxRec.lastRemoteBackupAt || state.projects[idx].lastRemoteBackupAt,
        lastRemoteVersionId: outboxRec.lastRemoteVersionId || state.projects[idx].lastRemoteVersionId,
        lastVerifiedAt: createdAt,
        lastBackupError: undefined,
        lastSavedAt: snapshot.createdAt,
        updatedAt: snapshot.createdAt,
      };
      this.saveWorkspaceState(state);
    }

    if (meta?.enqueueRemote !== false) {
      this.scheduleAutoBackup(state.ownerUid, rec.projectId);
    }
    return snapshot;
  }

  listProjectVersions(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): ProjectVersionSnapshot[] {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    if (!rec) return [];

    const outboxRec = this.artifactOutbox.getProjectStatus(state.ownerUid, rec.projectId);
    const byId = new Map<string, ProjectVersionSnapshot>();

    // 1. Load verified manifests from CAS
    const casManifests = this.artifactStore.listProjectVersionsSync(state.ownerUid, rec.projectId);
    for (const m of casManifests) {
      const remoteBackedUp =
        (outboxRec?.persistenceStatus === 'BACKED_UP_VERIFIED' &&
          outboxRec.treeHash === m.treeHash) ||
        outboxRec?.lastRemoteVersionId === m.versionId;
      byId.set(m.versionId, this.manifestToVersionSnapshot(m, remoteBackedUp));
    }

    // 2. Merge legacy VERSIONS_ROOT snapshots
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, rec.projectId);
    if (fs.existsSync(versionsDir)) {
      for (const entry of fs.readdirSync(versionsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (byId.has(entry.name)) continue;
        const manifestPath = path.join(versionsDir, entry.name, 'manifest.json');
        if (!fs.existsSync(manifestPath)) continue;
        try {
          const legacy = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as ProjectVersionSnapshot;
          byId.set(legacy.versionId || entry.name, legacy);
        } catch {
          continue;
        }
      }
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (b.versionNumber !== a.versionNumber) return b.versionNumber - a.versionNumber;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  async listProjectVersionsWithRemote(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): Promise<ProjectVersionSnapshot[]> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    if (!rec) return [];

    const localVersions = this.listProjectVersions(rec.projectId, state.ownerUid);
    const byId = new Map<string, ProjectVersionSnapshot>(
      localVersions.map((v) => [v.versionId, v])
    );

    if (this.remoteArtifactStore.getStatus().configured) {
      try {
        const remoteManifests = await this.remoteArtifactStore.listProjectVersions(
          state.ownerUid,
          rec.projectId
        );
        for (const rm of remoteManifests) {
          this.recordRemoteVersionHighWater(
            state.ownerUid,
            rec.projectId,
            Math.max(rm.versionNumber || 0, parseVersionNumberFromId(rm.versionId))
          );
          const existing = byId.get(rm.versionId);
          if (existing) {
            byId.set(rm.versionId, {
              ...existing,
              remoteBackedUp: true,
              artifactStatus: 'BACKED_UP_VERIFIED',
            });
          } else {
            byId.set(rm.versionId, this.manifestToVersionSnapshot(rm, true));
          }
        }
      } catch {
        // Offline or unauthenticated remote check must still return local CAS versions
      }
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (b.versionNumber !== a.versionNumber) return b.versionNumber - a.versionNumber;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  diffProjectVersions(
    projectIdOrPath: string,
    fromVersionId: string,
    toVersionId: string,
    ownerUid = 'local'
  ): Array<{
    path: string;
    status: 'added' | 'removed' | 'modified' | 'unchanged';
    patch: string;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    if (!rec) throw new Error('Proyecto no encontrado.');
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, rec.projectId);
    const fromDir = path.join(versionsDir, path.basename(fromVersionId), 'files');
    const toDir = path.join(versionsDir, path.basename(toVersionId), 'files');
    if (!fs.existsSync(fromDir) || !fs.existsSync(toDir)) {
      throw new Error('Una o ambas versiones solicitadas no existen.');
    }

    const collect = (dir: string): Map<string, string> => {
      const map = new Map<string, string>();
      const walk = (d: string) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) walk(full);
          else if (e.isFile()) {
            const rel = path.relative(dir, full).split(path.sep).join('/');
            const buf = fs.readFileSync(full);
            map.set(rel, buf.includes(0) ? '[archivo binario]' : buf.toString('utf-8'));
          }
        }
      };
      walk(dir);
      return map;
    };

    const aMap = collect(fromDir);
    const bMap = collect(toDir);
    const allPaths = Array.from(new Set([...aMap.keys(), ...bMap.keys()])).sort();
    const diffs: Array<{
      path: string;
      status: 'added' | 'removed' | 'modified' | 'unchanged';
      patch: string;
    }> = [];

    for (const rel of allPaths) {
      const before = aMap.get(rel);
      const after = bMap.get(rel);
      if (before === undefined && after !== undefined) {
        diffs.push({
          path: rel,
          status: 'added',
          patch: createTwoFilesPatch(rel, rel, '', after, fromVersionId, toVersionId),
        });
      } else if (before !== undefined && after === undefined) {
        diffs.push({
          path: rel,
          status: 'removed',
          patch: createTwoFilesPatch(rel, rel, before, '', fromVersionId, toVersionId),
        });
      } else if (before !== undefined && after !== undefined && before !== after) {
        diffs.push({
          path: rel,
          status: 'modified',
          patch: createTwoFilesPatch(rel, rel, before, after, fromVersionId, toVersionId),
        });
      }
    }
    return diffs;
  }

  rollbackToVersion(
    projectIdOrPath: string,
    versionId: string,
    ownerUid = 'local'
  ): {
    restoredVersion: ProjectVersionSnapshot;
    safetySnapshot: ProjectVersionSnapshot;
    restoredFiles: number;
  } {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    if (!rec) throw new Error('Proyecto no encontrado.');
    const root = this.assertPathAllowedForOwner(state, rec.path);
    this.assertProjectWritable(state, root);
    const safeVid = path.basename(versionId);
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, rec.projectId);
    const manifestPath = path.join(versionsDir, safeVid, 'manifest.json');
    const filesDir = path.join(versionsDir, safeVid, 'files');

    const casManifest = this.artifactStore.getVersionManifestSync(
      state.ownerUid,
      rec.projectId,
      safeVid
    );

    let restoredVersion: ProjectVersionSnapshot;
    if (casManifest) {
      // Strictly verify EVERY blob in CAS BEFORE creating safety snapshot or touching workspace
      const casVerify = this.artifactStore.verifyVersionSync(
        state.ownerUid,
        rec.projectId,
        safeVid
      );
      if (!casVerify.ok) {
        throw new Error(
          `Rollback abortado sin modificar archivos: ${casVerify.detail}`
        );
      }
      // Also verify legacy VERSIONS_ROOT mirror integrity if present on disk
      if (fs.existsSync(filesDir)) {
        for (const fm of casManifest.files) {
          const mirrorPath = path.join(filesDir, ...fm.path.split('/'));
          if (fs.existsSync(mirrorPath) && fs.statSync(mirrorPath).isFile()) {
            const mirrorSha = computeFileSha256ChunkedSync(mirrorPath);
            if (mirrorSha !== fm.sha256) {
              throw new Error(
                `Rollback abortado: integridad de instantánea comprometida para ${fm.path} (SHA-256 no coincide).`
              );
            }
          }
        }
      }
      restoredVersion = this.manifestToVersionSnapshot(casManifest);
    } else {
      if (!fs.existsSync(manifestPath) || !fs.existsSync(filesDir)) {
        throw new Error(`La versión "${versionId}" no existe.`);
      }
      restoredVersion = JSON.parse(
        fs.readFileSync(manifestPath, 'utf-8')
      ) as ProjectVersionSnapshot;

      // STRICT verification: ANY missing or corrupted file aborts rollback before touching workspace!
      const missing: string[] = [];
      for (const fileMeta of restoredVersion.files) {
        const src = path.join(filesDir, ...fileMeta.path.split('/'));
        if (!fs.existsSync(src)) {
          missing.push(fileMeta.path);
          continue;
        }
        if (fileMeta.sha256) {
          const srcHash = computeFileSha256ChunkedSync(src);
          if (srcHash !== fileMeta.sha256) {
            throw new Error(
              `Rollback abortado: integridad de instantánea comprometida para ${fileMeta.path} (SHA-256 no coincide).`
            );
          }
        }
      }
      if (missing.length > 0) {
        throw new Error(
          `Rollback abortado sin modificar archivos: faltan ${missing.length} archivo(s) en la instantánea (${missing.slice(0, 5).join(', ')}).`
        );
      }
    }

    // Automatic pre-rollback safety restore point
    const safetySnapshot = this.createProjectVersionSnapshot(
      rec.projectId,
      {
        label: `Punto de restauración antes de ${restoredVersion.label}`,
        summary: `Respaldo automático antes de revertir a ${safeVid}`,
        actorName: 'Sistema',
        trigger: 'pre_rollback',
      },
      state.ownerUid
    );

    // Back up any file removed by rollback BEFORE unlinking so nothing can ever vanish silently
    const currentFiles = this.listFiles('', root, getProjectListMaxFiles(), state.ownerUid);
    const targetPaths = new Set(restoredVersion.files.map((f) => f.path));
    for (const f of currentFiles) {
      if (!targetPaths.has(f.path) && !isSecretExcludedFilename(path.posix.basename(f.path))) {
        try {
          const abs = this.safePath(f.path, root, false, state.ownerUid);
          if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            this.createBackupRecord(f.path, abs, root, 'before-delete-', state.ownerUid);
            fs.unlinkSync(abs);
          }
        } catch {
          // preserve file on any backup/unlink error
        }
      }
    }

    let restoredFiles = 0;
    if (casManifest) {
      const res = this.artifactStore.restoreVersionToDirSync(
        state.ownerUid,
        rec.projectId,
        safeVid,
        root,
        { allowOverwriteNewer: true, replaceAll: true }
      );
      if (!res.ok) {
        throw new Error(`Rollback falló durante la restauración verificada: ${res.detail}`);
      }
      restoredFiles = res.restoredFiles + res.skippedIdentical;
      const postCheck = verifyDirectoryAgainstManifest(root, casManifest, { ignoreExtra: true });
      if (!postCheck.ok) {
        throw new Error(`Verificación post-rollback falló: ${postCheck.detail}`);
      }
    } else {
      for (const fileMeta of restoredVersion.files) {
        const src = path.join(filesDir, ...fileMeta.path.split('/'));
        const dst = this.safePath(fileMeta.path, root, false, state.ownerUid);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
        if (fileMeta.sha256) {
          const dstHash = computeFileSha256ChunkedSync(dst);
          if (dstHash !== fileMeta.sha256) {
            throw new Error(`Verificación post-rollback falló para ${fileMeta.path}.`);
          }
        }
        restoredFiles += 1;
      }
    }

    // Automatic post-rollback snapshot so the restored state becomes the active verified version (and auto-backs up)
    this.createProjectVersionSnapshot(
      rec.projectId,
      {
        label: `Restaurado desde ${restoredVersion.label}`,
        summary: `Estado verificado tras revertir a ${safeVid} (${restoredFiles} archivo(s))`,
        actorName: 'Sistema',
        trigger: 'recovery',
      },
      state.ownerUid
    );

    this.recordOperation(
      'project_rollback',
      rec.path,
      `Revertido y verificado a ${restoredVersion.label} (${restoredFiles} archivos)`,
      'ok',
      rec.path,
      state.ownerUid
    );
    invalidateProjectTechInventory(root);
    this.emitActivity(
      {
        type: 'backup_restored',
        agentName: 'Usuario',
        projectId: rec.projectId,
        projectPath: root,
        operation: 'rollback',
        source: 'rollback',
        path: rec.path,
        status: 'ok',
        message: `Proyecto revertido a ${restoredVersion.label}`,
      },
      state.ownerUid
    );
    this.syncCoordinator?.recordRollback({
      ownerUid: state.ownerUid,
      projectPath: root,
      projectId: rec.projectId,
      versionId: restoredVersion.versionId,
      label: restoredVersion.label,
      restoredFiles,
      verifiedAllSha256: true,
      source: 'rollback',
      reason: `Rollback a ${restoredVersion.label}`,
    });
    return { restoredVersion, safetySnapshot, restoredFiles };
  }

  async rollbackToVersionAsync(
    projectIdOrPath: string,
    versionId: string,
    ownerUid = 'local'
  ): Promise<{
    restoredVersion: ProjectVersionSnapshot;
    safetySnapshot: ProjectVersionSnapshot;
    restoredFiles: number;
  }> {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec = this.resolveProjectOrThrow(state, projectIdOrPath);
    const safeVid = path.basename(versionId);
    const versionsDir = this.getProjectVersionsDir(state.ownerUid, rec.projectId);
    const hasLocalCas = Boolean(
      this.artifactStore.getVersionManifestSync(state.ownerUid, rec.projectId, safeVid)
    );
    const hasLegacy = fs.existsSync(path.join(versionsDir, safeVid, 'files'));

    if (hasLocalCas || hasLegacy) {
      return this.rollbackToVersion(rec.projectId, safeVid, state.ownerUid);
    }

    if (!this.remoteArtifactStore.getStatus().configured) {
      throw new Error(`La versión "${versionId}" no existe.`);
    }

    const remoteManifest = await this.remoteArtifactStore.getVersionManifest(
      state.ownerUid,
      rec.projectId,
      safeVid
    );
    if (!remoteManifest) {
      throw new Error(`La versión "${versionId}" no existe ni local ni remotamente.`);
    }

    const root = this.assertPathAllowedForOwner(state, rec.path);
    this.assertProjectWritable(state, root);

    const safetySnapshot = this.createProjectVersionSnapshot(
      rec.projectId,
      {
        label: `Punto de restauración antes de ${remoteManifest.label}`,
        summary: `Respaldo automático antes de revertir a ${safeVid}`,
        actorName: 'Sistema',
        trigger: 'pre_rollback',
      },
      state.ownerUid
    );

    const currentFiles = this.listFiles('', root, getProjectListMaxFiles(), state.ownerUid);
    const targetPaths = new Set(remoteManifest.files.map((f) => f.path));
    for (const f of currentFiles) {
      if (!targetPaths.has(f.path) && !isSecretExcludedFilename(path.posix.basename(f.path))) {
        try {
          const abs = this.safePath(f.path, root, false, state.ownerUid);
          if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            this.createBackupRecord(f.path, abs, root, 'before-delete-', state.ownerUid);
            fs.unlinkSync(abs);
          }
        } catch {
          // preserve file on any backup/unlink error
        }
      }
    }

    const remoteRestore = await this.remoteArtifactStore.restoreVersionToDir(
      state.ownerUid,
      rec.projectId,
      safeVid,
      root,
      { allowOverwriteNewer: true, replaceAll: true }
    );
    if (!remoteRestore.ok) {
      throw new Error(`Rollback remoto falló: ${remoteRestore.detail}`);
    }

    this.createProjectVersionSnapshot(
      rec.projectId,
      {
        label: `Restaurado desde ${remoteManifest.label}`,
        summary: `Versión remota ${safeVid} restaurada desde GitHub (${remoteRestore.restoredFiles + remoteRestore.skippedIdentical} archivos)`,
        actorName: 'Sistema',
        trigger: 'recovery',
      },
      state.ownerUid
    );

    const restoredVersion = this.manifestToVersionSnapshot(remoteManifest, true);
    const restoredCount = remoteRestore.restoredFiles + remoteRestore.skippedIdentical;
    invalidateProjectTechInventory(root);
    this.syncCoordinator?.recordRollback({
      ownerUid: state.ownerUid,
      projectPath: root,
      projectId: rec.projectId,
      versionId: restoredVersion.versionId,
      label: restoredVersion.label,
      restoredFiles: restoredCount,
      verifiedAllSha256: true,
      source: 'rollback',
      reason: `Rollback remoto a ${restoredVersion.label}`,
    });
    return {
      restoredVersion,
      safetySnapshot,
      restoredFiles: restoredCount,
    };
  }

  getProjectActivitySummary(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): ProjectActivitySummary {
    const state = this.getOrCreateOwnerState(ownerUid);
    const rec =
      this.getProjectRecord(projectIdOrPath, state.ownerUid) ||
      this.toProjectRecord(state, { path: this.activeRoot(projectIdOrPath, state.ownerUid) });
    const files = fs.existsSync(rec.path)
      ? this.listFiles('', rec.path, getProjectListMaxFiles(), state.ownerUid)
      : [];
    const versions = this.listProjectVersions(rec.projectId, state.ownerUid);
    const recentOps = state.operations.filter((o) => o.project === rec.path).slice(0, 15);
    return {
      projectId: rec.projectId,
      name: rec.name,
      path: rec.path,
      status: rec.status,
      fileCount: files.length,
      versionCount: versions.length,
      errorCount:
        rec.errorCount +
        recentOps.filter((o) => o.status === 'error').length,
      lastSavedAt: rec.lastSavedAt,
      lastActivityAt: rec.lastActivityAt,
      lastAgentAction: rec.lastAgentAction,
      lastError: rec.lastError,
      recentOperations: recentOps,
    };
  }

  /**
   * Verifies that a projectId (and optional projectPath) belongs strictly to the owner,
   * matches the canonical workspace record and on-disk project.json, and is writable if required.
   */
  verifyProjectIdentity(
    projectIdOrPath: string,
    expectedProjectPath?: string,
    ownerUid = 'local',
    options?: { requireWritable?: boolean }
  ): ProjectRecord {
    const state = this.getOrCreateOwnerState(ownerUid);
    const key = String(projectIdOrPath || '').trim();
    if (!key) {
      throw new WorkspaceProjectError(
        'PROJECT_NOT_FOUND',
        'Se requiere un projectId válido para verificar la identidad del proyecto.',
        400
      );
    }
    const rec = this.resolveProjectOrThrow(
      state,
      key,
      `No existe ningún proyecto registrado para el identificador "${key}".`
    );
    const canonicalRecPath = path.resolve(rec.path);
    if (expectedProjectPath && expectedProjectPath.trim()) {
      const canonicalExpected = path.resolve(expectedProjectPath.trim());
      if (canonicalRecPath !== canonicalExpected) {
        throw new WorkspaceProjectError(
          'PROJECT_INVALID',
          `Conflicto de aislamiento: el projectId "${rec.projectId}" apunta a "${rec.name}" y no coincide con la ruta solicitada.`,
          409
        );
      }
    }
    if (!fs.existsSync(canonicalRecPath) || !fs.statSync(canonicalRecPath).isDirectory()) {
      throw new WorkspaceProjectError(
        'LOCAL_FILES_MISSING',
        `El workspace del proyecto "${rec.name}" (${rec.projectId}) no existe en disco.`,
        404
      );
    }
    this.assertPathAllowedForOwner(state, canonicalRecPath);
    if (options?.requireWritable) {
      this.assertProjectWritable(state, canonicalRecPath);
    }
    const metaPath = path.join(canonicalRecPath, 'project.json');
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as { id?: string };
        if (
          typeof meta.id === 'string' &&
          meta.id.startsWith('proj-') &&
          rec.projectId.startsWith('proj-') &&
          meta.id !== rec.projectId
        ) {
          throw new WorkspaceProjectError(
            'PROJECT_INVALID',
            `Conflicto de integridad en project.json: esperado "${rec.projectId}", encontrado "${meta.id}".`,
            409
          );
        }
      } catch (err) {
        if (err instanceof WorkspaceProjectError) throw err;
      }
    }
    return { ...rec };
  }

  getProjectStructureSummary(
    projectIdOrPath: string,
    ownerUid = 'local'
  ): {
    project: ProjectRecord;
    files: Array<{ path: string; size: number }>;
    versions: ProjectVersionSnapshot[];
    activity: ProjectActivitySummary;
  } {
    const rec = this.verifyProjectIdentity(projectIdOrPath, undefined, ownerUid);
    const rawFiles = this.listFiles('', rec.path, getProjectListMaxFiles(), ownerUid);
    const files = rawFiles.map((f) => ({ path: f.path, size: f.size ?? 0 }));
    const versions = this.listProjectVersions(rec.projectId, ownerUid);
    const activity = this.getProjectActivitySummary(rec.projectId, ownerUid);
    return {
      project: rec,
      files,
      versions,
      activity,
    };
  }

  getProjectTechInventory(
    projectIdOrPath: string,
    ownerUid = 'local',
    options?: { forceRefresh?: boolean }
  ): ProjectTechInventory {
    const state = this.getOrCreateOwnerState(ownerUid);
    let rec = this.getProjectRecord(projectIdOrPath, state.ownerUid);
    if (!rec) {
      const trimmed = String(projectIdOrPath || '').trim();
      if (!trimmed || trimmed.startsWith('proj-')) {
        throw new WorkspaceProjectError(
          'LOCAL_FILES_MISSING',
          'Este proyecto no tiene archivos locales disponibles para analizar en este backend.',
          404
        );
      }
      const resolved = this.activeRoot(trimmed, state.ownerUid);
      rec = this.toProjectRecord(state, { path: resolved });
    }
    if (!rec.path || !fs.existsSync(rec.path) || !fs.statSync(rec.path).isDirectory()) {
      throw new WorkspaceProjectError(
        'LOCAL_FILES_MISSING',
        'Este proyecto no tiene archivos locales disponibles para analizar en este backend.',
        404
      );
    }
    return analyzeProjectTechInventory(rec.projectId, rec.path, options);
  }

  switchProject(folderPath: string, ownerUid = 'local'): string {
    return this.authorizeProject(folderPath, ownerUid);
  }
}
