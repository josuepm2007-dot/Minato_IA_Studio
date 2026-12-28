// WorkspaceManager (capa final): explorador y operaciones de archivos, búsqueda y respaldos por archivo.
// Extraído de server/workspace.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import path from 'node:path';
import fs from 'node:fs';
import { getProjectListMaxFiles } from '../zipImportConfig.ts';
import type { BackupRecord, WorkspaceFileEntry, WorkspaceSearchMatch } from '../types.ts';
import { detectPlaceholderOrStubContent, isPackageJsonFile, isStandaloneEllipsisPlaceholder, normalizeBrokenMainRouterProvider, normalizeReactDomForFile, validateJsonContent } from '../engineering/codeIntegrity.ts';
import { WorkspaceManagerVersionsLayer } from './managerVersions.ts';
import { BACKUPS_ROOT, BackupManifest, IGNORED_DIRS, WorkspaceActor, computeBufferSha256, computeFileSha256, formatTimestamp, isSensitiveFilename, writeBackupManifest } from './foundation.ts';

export class WorkspaceManager extends WorkspaceManagerVersionsLayer {
  removeProject(projectIdOrPath: string, ownerUid = 'local'): string {
    const state = this.getOrCreateOwnerState(ownerUid);
    const key = String(projectIdOrPath || '').trim();
    const record = key ? this.getProjectRecord(key, state.ownerUid) : undefined;
    const targetPath = record?.path || (key && !key.startsWith('proj-') ? path.resolve(key) : '');
    const targetId = record?.projectId || (key.startsWith('proj-') ? key : '');
    state.projects = state.projects.filter(
      (p) =>
        !(
          (targetId && p.projectId === targetId) ||
          (targetPath && p.path === targetPath)
        )
    );
    if (targetPath && state.activePath === targetPath) {
      state.activePath =
        state.projects.find((p) => !p.deletedAt && !p.archived)?.path || '';
    }
    this.saveWorkspaceState(state);
    this.recordOperation(
      'remove_project',
      targetPath || key,
      'Proyecto quitado de la lista',
      'ok',
      targetPath || key,
      state.ownerUid
    );
    return state.activePath;
  }

  activeRoot(workspacePath?: string, ownerUid = 'local'): string {
    const state = this.getOrCreateOwnerState(ownerUid);
    const base = workspacePath || state.activePath;
    if (!base) {
      throw new Error('No hay ningún proyecto autorizado.');
    }
    return this.assertPathAllowedForOwner(state, base);
  }

  safePath(
    relativePath: string,
    workspacePath?: string,
    allowSensitive = false,
    ownerUid = 'local'
  ): string {
    const root = this.activeRoot(workspacePath, ownerUid);
    const rawRel = String(relativePath || '').trim();
    if (!rawRel) {
      throw new Error('Ruta vacía.');
    }
    if (path.isAbsolute(rawRel)) {
      throw new Error('No se permiten rutas absolutas.');
    }

    const parts = rawRel.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) {
      throw new Error('Ruta vacía.');
    }

    let current = root;
    for (const part of parts) {
      if (part === '.') continue;
      if (part === '..') {
        throw new Error('No se permiten rutas ascendentes.');
      }
      if (part === '.git') {
        throw new Error('Acceso restringido al directorio .git.');
      }
      current = path.join(current, part);
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
        throw new Error('No se permiten enlaces simbólicos.');
      }
    }

    const target = path.resolve(root, ...parts);
    const relCheck = path.relative(root, target);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error('Ruta fuera del proyecto autorizado.');
    }

    if (fs.existsSync(target)) {
      const canonicalTarget = fs.realpathSync(target);
      const relReal = path.relative(root, canonicalTarget);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
        throw new Error('La ruta real escapa del proyecto autorizado.');
      }
    }

    const baseName = path.basename(target);
    if (!allowSensitive && isSensitiveFilename(baseName)) {
      throw new Error(`Archivo sensible protegido: ${baseName}`);
    }

    return target;
  }

  listFiles(
    query = '',
    workspacePath?: string,
    maxFiles = getProjectListMaxFiles(),
    ownerUid = 'local'
  ): WorkspaceFileEntry[] {
    const root = this.activeRoot(workspacePath, ownerUid);
    const needle = query.trim().toLowerCase();
    const items: WorkspaceFileEntry[] = [];

    const walk = (dir: string) => {
      if (items.length >= maxFiles) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        if (items.length >= maxFiles) return;
        if (IGNORED_DIRS.has(entry.name)) continue;
        if (entry.isSymbolicLink()) continue;

        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (needle && !rel.toLowerCase().includes(needle)) continue;
          try {
            const stat = fs.statSync(full);
            items.push({ path: rel, size: stat.size });
          } catch {
            continue;
          }
        }
      }
    };

    walk(root);
    return items;
  }

  readFile(
    relativePath: string,
    workspacePath?: string,
    ownerUid = 'local'
  ): string {
    const target = this.safePath(relativePath, workspacePath, false, ownerUid);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo no existe.');
    }
    if (fs.statSync(target).size > 2_000_000) {
      throw new Error('Límite de lectura: 2 MB.');
    }
    return fs.readFileSync(target, 'utf-8');
  }

  getFileSha256(
    relativePath: string,
    workspacePath?: string,
    ownerUid = 'local'
  ): string | undefined {
    try {
      const target = this.safePath(relativePath, workspacePath, false, ownerUid);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return undefined;
      }
      return computeFileSha256(target);
    } catch {
      return undefined;
    }
  }

  createFile(
    relativePath: string,
    content = '',
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor,
    ownerUid = 'local'
  ): string {
    if (!approved) {
      throw new Error('Creación de archivo requiere aprobación explícita.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const target = this.safePath(relativePath, root, false, state.ownerUid);
    if (fs.existsSync(target)) {
      throw new Error('El archivo ya existe.');
    }
    if (isPackageJsonFile(relativePath)) {
      const pkgCheck = validateJsonContent(relativePath, content);
      if (!pkgCheck.valid) {
        throw new Error(`package.json inválido bloqueado: ${pkgCheck.error || 'JSON inválido'}`);
      }
    }
    const isAutomatedActor = Boolean(
      actor?.agentId ||
        actor?.source === 'orchestrator' ||
        actor?.source === 'chat_global' ||
        actor?.source === 'progressive_repair'
    );
    if (isAutomatedActor) {
      const stubCheck = detectPlaceholderOrStubContent(relativePath, content);
      if (isStandaloneEllipsisPlaceholder(content) || stubCheck.isPlaceholder) {
        throw new Error(
          `Contenido placeholder bloqueado al crear "${relativePath}": ${stubCheck.reason || 'sin implementación real'}`
        );
      }
      if (/\.json$/i.test(relativePath)) {
        const jsonCheck = validateJsonContent(relativePath, content);
        if (!jsonCheck.valid) {
          throw new Error(`JSON inválido bloqueado en "${relativePath}": ${jsonCheck.error || 'JSON inválido'}`);
        }
      }
      content = normalizeReactDomForFile(relativePath, content).code;
      if (/\.(?:jsx?|mjs|tsx?|mts)$/i.test(relativePath)) {
        content = normalizeBrokenMainRouterProvider(content).code;
      }
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const fileSha256 = computeBufferSha256(content);
    const projRec = this.getProjectRecord(root, state.ownerUid);
    const resolvedProjectId = actor?.projectId || projRec?.projectId;
    this.recordOperation(
      'create_file',
      cleanRel,
      actor?.agentName ? `Creado por ${actor.agentName}` : 'Archivo creado',
      'ok',
      root,
      state.ownerUid,
      { actorType: actor?.agentId ? 'agent' : 'user' }
    );
    this.setFileAttribution(state, root, cleanRel, 'created', actor, 'Archivo creado');
    this.emitActivity(
      {
        type: 'file_created',
        projectId: resolvedProjectId,
        projectPath: root,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        operation: 'create',
        sha256: fileSha256,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName || 'Usuario',
        path: cleanRel,
        status: 'ok',
        message: actor?.summary || `Archivo creado: ${cleanRel}`,
      },
      state.ownerUid
    );
    if (!actor?.skipSync) {
      this.syncCoordinator?.recordFileMutation({
        ownerUid: state.ownerUid,
        projectId: resolvedProjectId,
        projectPath: root,
        operation: 'create',
        filePath: cleanRel,
        sha256: fileSha256,
        versionNumber: actor?.versionNumber,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        message: actor?.summary || `Archivo creado: ${cleanRel}`,
      });
    }
    this.touchProjectTimestamp(state, root, `Archivo creado: ${cleanRel}`);
    this.scheduleAutoSnapshot(state.ownerUid, root, `Archivo creado: ${cleanRel}`, actor?.agentId ? 'agent' : 'file_edit');
    return target;
  }

  saveBinaryFile(
    relativePath: string,
    buffer: Buffer,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor,
    ownerUid = 'local'
  ): { saved: string; backup: string | null; existed: boolean } {
    if (!approved) {
      throw new Error('Escritura de archivo binario requiere aprobación explícita.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const target = this.safePath(relativePath, root, false, state.ownerUid);
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const existed = fs.existsSync(target) && fs.statSync(target).isFile();
    let backup: string | null = null;
    if (existed) {
      backup = this.createBackupRecord(cleanRel, target, root, 'binary-edit-', state.ownerUid);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, buffer);
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }
    const binSha256 = computeBufferSha256(buffer);
    const projRec = this.getProjectRecord(root, state.ownerUid);
    const resolvedProjectId = actor?.projectId || projRec?.projectId;
    this.recordOperation(
      existed ? 'save_file' : 'create_file',
      cleanRel,
      actor?.agentName
        ? `Recurso binario por ${actor.agentName}`
        : existed
          ? 'Recurso binario actualizado'
          : 'Recurso binario creado',
      'ok',
      root,
      state.ownerUid,
      { actorType: actor?.agentId ? 'agent' : 'user' }
    );
    this.setFileAttribution(
      state,
      root,
      cleanRel,
      existed ? 'modified' : 'created',
      actor,
      existed ? 'Recurso binario actualizado' : 'Recurso binario creado'
    );
    this.emitActivity(
      {
        type: existed ? 'file_modified' : 'file_created',
        projectId: resolvedProjectId,
        projectPath: root,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        operation: existed ? 'modify' : 'create',
        sha256: binSha256,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName || 'Usuario',
        path: cleanRel,
        status: 'ok',
        message: actor?.summary || `Recurso binario guardado: ${cleanRel}`,
      },
      state.ownerUid
    );
    if (!actor?.skipSync) {
      this.syncCoordinator?.recordFileMutation({
        ownerUid: state.ownerUid,
        projectId: resolvedProjectId,
        projectPath: root,
        operation: existed ? 'modify' : 'create',
        filePath: cleanRel,
        sha256: binSha256,
        versionNumber: actor?.versionNumber,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        message: actor?.summary || `Recurso binario guardado: ${cleanRel}`,
      });
    }
    this.touchProjectTimestamp(state, root, `Recurso binario: ${cleanRel}`);
    this.scheduleAutoSnapshot(
      state.ownerUid,
      root,
      `Recurso binario: ${cleanRel}`,
      actor?.agentId ? 'agent' : 'file_edit'
    );
    return { saved: target, backup, existed };
  }

  saveFile(
    relativePath: string,
    content: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor,
    ownerUid = 'local'
  ): { saved: string; backup: string } {
    if (!approved) {
      throw new Error('Modificación de archivo requiere aprobación explícita.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const target = this.safePath(relativePath, root, false, state.ownerUid);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo no existe.');
    }
    if (isPackageJsonFile(relativePath)) {
      const pkgCheck = validateJsonContent(relativePath, content);
      if (!pkgCheck.valid) {
        throw new Error(`package.json inválido bloqueado: ${pkgCheck.error || 'JSON inválido'}`);
      }
    }
    const isAutomatedActor = Boolean(
      actor?.agentId ||
        actor?.source === 'orchestrator' ||
        actor?.source === 'chat_global' ||
        actor?.source === 'progressive_repair'
    );
    if (isAutomatedActor) {
      const stubCheck = detectPlaceholderOrStubContent(relativePath, content);
      if (isStandaloneEllipsisPlaceholder(content) || stubCheck.isPlaceholder) {
        throw new Error(
          `Contenido placeholder bloqueado al guardar "${relativePath}": ${stubCheck.reason || 'sin implementación real'}`
        );
      }
      if (/\.json$/i.test(relativePath)) {
        const jsonCheck = validateJsonContent(relativePath, content);
        if (!jsonCheck.valid) {
          throw new Error(`JSON inválido bloqueado en "${relativePath}": ${jsonCheck.error || 'JSON inválido'}`);
        }
      }
      content = normalizeReactDomForFile(relativePath, content).code;
      if (/\.(?:jsx?|mjs|tsx?|mts)$/i.test(relativePath)) {
        content = normalizeBrokenMainRouterProvider(content).code;
      }
    }

    const timestamp = formatTimestamp();
    const bucket = this.getBackupBucket(root, state.ownerUid);
    const backupPath = path.join(
      BACKUPS_ROOT,
      bucket,
      timestamp,
      ...relativePath.split(/[\\/]+/)
    );
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(target, backupPath);

    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const backupSize = fs.statSync(backupPath).size;
    const backupSha256 = computeFileSha256(backupPath);
    const record: BackupRecord = {
      id: `${timestamp}/${cleanRel}`,
      path: backupPath,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      project_path: root,
    };
    writeBackupManifest(backupPath, {
      id: record.id,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      sha256: backupSha256,
      project_path: root,
    });
    this.backupIndex.set(`${bucket}:${record.id}`, record);

    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    const newSha256 = computeBufferSha256(content);
    const projRec = this.getProjectRecord(root, state.ownerUid);
    const resolvedProjectId = actor?.projectId || projRec?.projectId;
    this.recordOperation(
      'save_file',
      cleanRel,
      actor?.agentName ? `Editado por ${actor.agentName} · Backup: ${timestamp}` : `Backup: ${timestamp}`,
      'ok',
      root,
      state.ownerUid,
      { actorType: actor?.agentId ? 'agent' : 'user' }
    );
    this.setFileAttribution(state, root, cleanRel, 'modified', actor, `Backup: ${timestamp}`);
    this.emitActivity(
      {
        type: 'file_modified',
        projectId: resolvedProjectId,
        projectPath: root,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        operation: 'modify',
        sha256: newSha256,
        previousSha256: backupSha256,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName || 'Usuario',
        path: cleanRel,
        status: 'ok',
        message: actor?.summary || `Archivo modificado: ${cleanRel}`,
      },
      state.ownerUid
    );
    if (!actor?.skipSync) {
      this.syncCoordinator?.recordFileMutation({
        ownerUid: state.ownerUid,
        projectId: resolvedProjectId,
        projectPath: root,
        operation: 'modify',
        filePath: cleanRel,
        sha256: newSha256,
        previousSha256: backupSha256,
        versionNumber: actor?.versionNumber,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        message: actor?.summary || `Archivo modificado: ${cleanRel}`,
      });
    }
    this.touchProjectTimestamp(state, root, `Archivo guardado: ${cleanRel}`);
    this.scheduleAutoSnapshot(state.ownerUid, root, `Editado: ${cleanRel}`, actor?.agentId ? 'agent' : 'file_edit');
    return { saved: target, backup: backupPath };
  }

  createFolder(
    relativePath: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor,
    ownerUid = 'local'
  ): string {
    if (!approved) {
      throw new Error('Creación de carpeta requiere aprobación explícita.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const target = this.safePath(relativePath, root, false, state.ownerUid);
    if (fs.existsSync(target)) {
      throw new Error('La ruta ya existe.');
    }
    fs.mkdirSync(target, { recursive: true });
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const projRec = this.getProjectRecord(root, state.ownerUid);
    const resolvedProjectId = actor?.projectId || projRec?.projectId;
    this.recordOperation('create_folder', cleanRel, 'Carpeta creada', 'ok', root, state.ownerUid, {
      actorType: actor?.agentId ? 'agent' : 'user',
    });
    this.emitActivity(
      {
        type: 'folder_created',
        projectId: resolvedProjectId,
        projectPath: root,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        operation: 'create_folder',
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName || 'Usuario',
        path: cleanRel,
        status: 'ok',
        message: `Carpeta creada: ${cleanRel}`,
      },
      state.ownerUid
    );
    if (!actor?.skipSync) {
      this.syncCoordinator?.recordFileMutation({
        ownerUid: state.ownerUid,
        projectId: resolvedProjectId,
        projectPath: root,
        operation: 'create_folder',
        filePath: cleanRel,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        message: `Carpeta creada: ${cleanRel}`,
      });
    }
    this.touchProjectTimestamp(state, root, `Carpeta creada: ${cleanRel}`);
    this.scheduleAutoSnapshot(state.ownerUid, root, `Carpeta creada: ${cleanRel}`, actor?.agentId ? 'agent' : 'file_edit');
    return target;
  }

  renameEntry(
    oldRelativePath: string,
    newRelativePath: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor,
    ownerUid = 'local'
  ): { from: string; to: string } {
    if (!approved) {
      throw new Error('Renombrar archivo o carpeta requiere aprobación explícita.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const srcTarget = this.safePath(oldRelativePath, root, false, state.ownerUid);
    const dstTarget = this.safePath(newRelativePath, root, false, state.ownerUid);
    if (!fs.existsSync(srcTarget)) {
      throw new Error('El elemento origen no existe.');
    }
    if (fs.existsSync(dstTarget)) {
      throw new Error('Ya existe un archivo o carpeta con el nombre destino.');
    }
    fs.mkdirSync(path.dirname(dstTarget), { recursive: true });
    fs.renameSync(srcTarget, dstTarget);
    const cleanOld = oldRelativePath.split(/[\\/]+/).join('/');
    const cleanNew = newRelativePath.split(/[\\/]+/).join('/');
    const projRec = this.getProjectRecord(root, state.ownerUid);
    const resolvedProjectId = actor?.projectId || projRec?.projectId;
    this.recordOperation('rename_entry', cleanOld, `-> ${cleanNew}`, 'ok', root, state.ownerUid);
    this.setFileAttribution(state, root, cleanNew, 'modified', actor, `Renombrado desde ${cleanOld}`);
    this.emitActivity(
      {
        type: 'path_renamed',
        projectId: resolvedProjectId,
        projectPath: root,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        operation: 'rename',
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName || 'Usuario',
        path: cleanNew,
        status: 'ok',
        message: `Renombrado ${cleanOld} → ${cleanNew}`,
      },
      state.ownerUid
    );
    if (!actor?.skipSync) {
      this.syncCoordinator?.recordFileMutation({
        ownerUid: state.ownerUid,
        projectId: resolvedProjectId,
        projectPath: root,
        operation: 'rename',
        filePath: cleanNew,
        oldPath: cleanOld,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        message: `Renombrado ${cleanOld} → ${cleanNew}`,
      });
    }
    this.touchProjectTimestamp(state, root, `Renombrado: ${cleanOld} → ${cleanNew}`);
    this.scheduleAutoSnapshot(state.ownerUid, root, `Renombrado: ${cleanOld} → ${cleanNew}`, actor?.agentId ? 'agent' : 'file_edit');
    return { from: cleanOld, to: cleanNew };
  }

  deleteEntry(
    relativePath: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor,
    ownerUid = 'local'
  ): { deleted: string; backup: string | null } {
    if (!approved) {
      throw new Error('Eliminar archivo o carpeta requiere aprobación explícita.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const target = this.safePath(relativePath, root, false, state.ownerUid);
    if (!fs.existsSync(target)) {
      throw new Error('El archivo o carpeta no existe.');
    }
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    let backup: string | null = null;
    let previousSha256: string | undefined;
    if (fs.statSync(target).isFile()) {
      previousSha256 = computeFileSha256(target);
      backup = this.createBackupRecord(cleanRel, target, root, 'before-delete-', state.ownerUid);
      fs.unlinkSync(target);
    } else {
      // Back up EVERY non-sensitive file inside the directory before deleting it!
      const backupDirRecursive = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) continue;
          const abs = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (!IGNORED_DIRS.has(entry.name)) backupDirRecursive(abs);
          } else if (entry.isFile() && !isSensitiveFilename(entry.name)) {
            const relFile = path.relative(root, abs).split(path.sep).join('/');
            const b = this.createBackupRecord(relFile, abs, root, 'before-delete-', state.ownerUid);
            if (!backup) backup = b;
          }
        }
      };
      backupDirRecursive(target);
      fs.rmSync(target, { recursive: true, force: false });
    }
    const projRec = this.getProjectRecord(root, state.ownerUid);
    const resolvedProjectId = actor?.projectId || projRec?.projectId;
    this.recordOperation('delete_entry', cleanRel, 'Eliminado con respaldo previo', 'ok', root, state.ownerUid, {
      actorType: actor?.agentId ? 'agent' : 'user',
    });
    this.setFileAttribution(state, root, cleanRel, 'deleted', actor, 'Eliminado');
    this.emitActivity(
      {
        type: 'path_deleted',
        projectId: resolvedProjectId,
        projectPath: root,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        operation: 'delete',
        previousSha256,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName || 'Usuario',
        path: cleanRel,
        status: 'warning',
        message: `Eliminado: ${cleanRel}`,
      },
      state.ownerUid
    );
    if (!actor?.skipSync) {
      this.syncCoordinator?.recordFileMutation({
        ownerUid: state.ownerUid,
        projectId: resolvedProjectId,
        projectPath: root,
        operation: 'delete',
        filePath: cleanRel,
        previousSha256,
        source: actor?.source || (actor?.agentId ? 'orchestrator' : 'live_studio'),
        agentId: actor?.agentId,
        agentName: actor?.agentName,
        sessionId: actor?.sessionId,
        runId: actor?.runId,
        executionId: actor?.executionId,
        taskId: actor?.taskId,
        message: `Eliminado: ${cleanRel}`,
      });
    }
    this.touchProjectTimestamp(state, root, `Eliminado (con respaldo): ${cleanRel}`);
    this.scheduleAutoSnapshot(state.ownerUid, root, `Eliminado: ${cleanRel}`, actor?.agentId ? 'agent' : 'file_edit');
    return { deleted: cleanRel, backup };
  }

  searchInProject(
    query: string,
    workspacePath?: string,
    maxMatches = 120,
    ownerUid = 'local'
  ): WorkspaceSearchMatch[] {
    const clean = String(query || '').trim();
    if (!clean) return [];
    const root = this.activeRoot(workspacePath, ownerUid);
    const files = this.listFiles('', root, getProjectListMaxFiles(), ownerUid);
    const lowerNeedle = clean.toLowerCase();
    const matches: WorkspaceSearchMatch[] = [];

    for (const entry of files) {
      if (matches.length >= maxMatches) break;
      if (entry.size > 400_000) continue;
      const lowerPath = entry.path.toLowerCase();
      if (/\.(png|jpg|jpeg|webp|gif|ico|woff2?|ttf|pdf|zip|lock)$/i.test(lowerPath)) {
        continue;
      }
      try {
        const text = this.readFile(entry.path, root, ownerUid);
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const lineText = lines[i];
          const col = lineText.toLowerCase().indexOf(lowerNeedle);
          if (col !== -1) {
            matches.push({
              path: entry.path,
              line: i + 1,
              column: col + 1,
              preview: lineText.trim().slice(0, 200),
            });
            if (matches.length >= maxMatches) break;
          }
        }
      } catch {
        continue;
      }
    }
    return matches;
  }

  readBackupContent(
    backupId: string,
    workspacePath?: string,
    ownerUid = 'local'
  ): { relative_path: string; content: string; timestamp: string } {
    const root = this.activeRoot(workspacePath, ownerUid);
    const bucket = this.getBackupBucket(root, ownerUid);
    const bucketDir = path.resolve(BACKUPS_ROOT, bucket);
    const cleanId = String(backupId || '').trim();
    const parts = cleanId.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Identificador de backup inválido.');
    }
    const backupFile = path.resolve(bucketDir, ...parts);
    const relFromBucket = path.relative(bucketDir, backupFile);
    if (relFromBucket.startsWith('..') || path.isAbsolute(relFromBucket)) {
      throw new Error('Backup fuera del directorio autorizado.');
    }
    if (
      !fs.existsSync(backupFile) ||
      fs.lstatSync(backupFile).isSymbolicLink() ||
      !fs.statSync(backupFile).isFile()
    ) {
      throw new Error('Backup inexistente.');
    }
    return {
      relative_path: parts.slice(1).join('/'),
      timestamp: parts[0],
      content: fs.readFileSync(backupFile, 'utf-8'),
    };
  }

  createBackupRecord(
    relativePath: string,
    sourceFile: string,
    workspacePath?: string,
    prefix = '',
    ownerUid = 'local'
  ): string {
    const root = this.activeRoot(workspacePath, ownerUid);
    const timestamp = `${prefix}${formatTimestamp()}`;
    const bucket = this.getBackupBucket(root, ownerUid);
    const backupPath = path.join(
      BACKUPS_ROOT,
      bucket,
      timestamp,
      ...relativePath.split(/[\\/]+/)
    );
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(sourceFile, backupPath);

    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const backupSize = fs.statSync(backupPath).size;
    const backupSha256 = computeFileSha256(backupPath);
    const record: BackupRecord = {
      id: `${timestamp}/${cleanRel}`,
      path: backupPath,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      project_path: root,
    };
    writeBackupManifest(backupPath, {
      id: record.id,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      sha256: backupSha256,
      project_path: root,
    });
    this.backupIndex.set(`${bucket}:${record.id}`, record);
    return backupPath;
  }

  listBackups(
    workspacePath?: string,
    includeSafety = false,
    ownerUid = 'local',
    kindFilter?: 'all' | 'deleted' | 'edit' | 'safety'
  ): BackupRecord[] {
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = workspacePath
      ? this.assertPathAllowedForOwner(state, workspacePath)
      : state.activePath;
    if (!root) return [];
    const projRec = state.projects.find((p) => p.path === path.resolve(root));
    const bucket = this.getBackupBucket(root, state.ownerUid);
    const bucketDir = path.join(BACKUPS_ROOT, bucket);
    if (!fs.existsSync(bucketDir)) return [];

    const records: BackupRecord[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          if (entry.name.endsWith('.manifest.json')) continue;
          const rel = path.relative(bucketDir, full).split(path.sep);
          if (rel.length < 2) continue;
          const timestamp = rel[0];
          const isSafety =
            timestamp.startsWith('before-restore-') ||
            timestamp.includes('_before_restore');
          if (!includeSafety && isSafety && kindFilter !== 'safety') {
            continue;
          }
          const isDeleted = timestamp.startsWith('before-delete-');
          const kind: 'deleted' | 'edit' | 'safety' = isDeleted
            ? 'deleted'
            : isSafety
              ? 'safety'
              : 'edit';
          if (kindFilter && kindFilter !== 'all' && kind !== kindFilter) {
            continue;
          }
          const relativePath = rel.slice(1).join('/');
          records.push({
            id: `${timestamp}/${relativePath}`,
            path: full,
            relative_path: relativePath,
            timestamp,
            size: fs.statSync(full).size,
            project_path: root,
            projectId: projRec?.projectId,
            projectName: projRec?.name || path.basename(root),
            kind,
            isDeleted,
          });
        }
      }
    };

    walk(bucketDir);
    return records.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  restoreBackup(
    backupId: string,
    approved = false,
    workspacePath?: string,
    ownerUid = 'local'
  ): { restored: string; safety_backup: string } {
    if (!approved) {
      throw new Error('Restauración no autorizada.');
    }
    const state = this.getOrCreateOwnerState(ownerUid);
    const root = this.activeRoot(workspacePath, state.ownerUid);
    this.assertProjectWritable(state, root);
    const bucket = this.getBackupBucket(root, state.ownerUid);
    const bucketDir = path.resolve(BACKUPS_ROOT, bucket);
    const cleanId = String(backupId || '').trim();
    const parts = cleanId.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Ruta de backup inválida.');
    }

    const backupFile = path.resolve(bucketDir, ...parts);
    const relFromBucket = path.relative(bucketDir, backupFile);
    if (relFromBucket.startsWith('..') || path.isAbsolute(relFromBucket)) {
      throw new Error('Backup fuera del directorio autorizado.');
    }
    if (
      !fs.existsSync(backupFile) ||
      fs.lstatSync(backupFile).isSymbolicLink() ||
      !fs.statSync(backupFile).isFile()
    ) {
      throw new Error('Backup inexistente.');
    }

    const manifestPath = `${backupFile}.manifest.json`;
    if (fs.existsSync(manifestPath)) {
      let manifest: BackupManifest;
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as BackupManifest;
      } catch {
        throw new Error('Integridad de backup comprometida: manifiesto SHA-256 corrupto.');
      }
      const actualSize = fs.statSync(backupFile).size;
      const actualSha256 = computeFileSha256(backupFile);
      if (manifest.sha256 !== actualSha256 || manifest.size !== actualSize) {
        throw new Error(
          'Integridad de backup comprometida: el checksum SHA-256 o tamaño no coincide.'
        );
      }
    }

    const relTarget = parts.slice(1).join('/');
    const target = this.safePath(relTarget, root, false, state.ownerUid);
    const targetExists = fs.existsSync(target);
    if (targetExists && !fs.statSync(target).isFile()) {
      throw new Error('La ruta de destino existe y no es un archivo.');
    }

    // Create safety backup ONLY when overwriting an existing file;
    // deleted files (`before-delete-*`) can now be recovered cleanly.
    const safetyBackup = targetExists
      ? this.createBackupRecord(
          relTarget,
          target,
          root,
          'before-restore-',
          state.ownerUid
        )
      : '';

    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.minato-restore-tmp`;
    try {
      fs.copyFileSync(backupFile, tmp);
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    const restoredSha256 = computeFileSha256(target);
    const projRec = this.getProjectRecord(root, state.ownerUid);
    this.recordOperation('restore_backup', cleanId, target, 'ok', root, state.ownerUid);
    this.setFileAttribution(
      state,
      root,
      relTarget,
      'restored',
      undefined,
      targetExists ? `Restaurado desde ${parts[0]}` : `Archivo eliminado recuperado desde ${parts[0]}`
    );
    this.touchProjectTimestamp(
      state,
      root,
      targetExists ? `Backup restaurado: ${relTarget}` : `Archivo recuperado: ${relTarget}`
    );
    this.emitActivity(
      {
        type: 'backup_restored',
        projectId: projRec?.projectId,
        projectPath: root,
        operation: 'restore',
        sha256: restoredSha256,
        source: 'rollback',
        agentName: 'Usuario',
        path: relTarget,
        status: 'ok',
        message: targetExists
          ? `Versión restaurada: ${relTarget} (${parts[0]})`
          : `Archivo eliminado recuperado: ${relTarget} (${parts[0]})`,
      },
      state.ownerUid
    );
    this.syncCoordinator?.recordFileMutation({
      ownerUid: state.ownerUid,
      projectId: projRec?.projectId,
      projectPath: root,
      operation: 'restore',
      filePath: relTarget,
      sha256: restoredSha256,
      source: 'rollback',
      agentName: 'Usuario',
      message: targetExists
        ? `Versión restaurada: ${relTarget} (${parts[0]})`
        : `Archivo eliminado recuperado: ${relTarget} (${parts[0]})`,
    });
    return { restored: target, safety_backup: safetyBackup };
  }

  restoreBackupsBulk(
    backupIds: string[],
    approved = false,
    workspacePath?: string,
    ownerUid = 'local'
  ): {
    restored: Array<{ backupId: string; restored: string; safety_backup: string }>;
    failed: Array<{ backupId: string; error: string }>;
  } {
    if (!approved) {
      throw new Error('Restauración masiva no autorizada.');
    }
    const restored: Array<{ backupId: string; restored: string; safety_backup: string }> = [];
    const failed: Array<{ backupId: string; error: string }> = [];
    const seen = new Set<string>();
    for (const rawId of backupIds) {
      const backupId = String(rawId || '').trim();
      if (!backupId || seen.has(backupId)) continue;
      seen.add(backupId);
      try {
        const res = this.restoreBackup(backupId, true, workspacePath, ownerUid);
        restored.push({ backupId, ...res });
      } catch (err: unknown) {
        failed.push({
          backupId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { restored, failed };
  }}
