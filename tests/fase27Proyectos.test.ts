// Fase 27 · Proyectos (módulo 15 de 17): borrado con confirmación clara y
// respaldo previo recuperable, activo evidente, tamaños/fechas reales de
// disco, topes visibles con expulsiones contadas, sin fantasmas sanos,
// buscar/filtrar, favoritos arriba persistidos, duplicar sin pisar,
// exportar ZIP sin sensibles y última actividad real.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceManager } from '../server/workspace.ts';
import {
  DELETED_PROJECT_BACKUPS_MAX as SERVER_DELETED_MAX,
  MAX_WORKSPACE_PROJECTS,
  PROJECTS_WARN_AT as SERVER_WARN_AT,
  isSensitiveFilename,
} from '../server/workspace/foundation.ts';
import { isSecretExcludedFilename } from '../server/persistence/projectArtifactStore.ts';
import { createWorkspaceRouter } from '../server/routes/workspace.ts';
import {
  DELETED_PROJECT_BACKUPS_MAX,
  PROJECTS_MAX,
  PROJECTS_WARN_AT,
  deleteConfirmationText,
  filterProjects,
  isGhostProject,
  lastActivityLabel,
  sortProjects,
  uniqueProjectName,
} from '../src/utils/projectLibrary.ts';
import type { ProjectRecord } from '../src/types.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase27-'));
  tmpDirs.push(dir);
  return dir;
}
let uidSeq = 0;
function uid(): string {
  uidSeq += 1;
  return `uid-fase27-${uidSeq}-${Date.now()}`;
}
function record(over: Partial<ProjectRecord>): ProjectRecord {
  const now = '2026-12-30T10:00:00.000Z';
  return {
    projectId: 'proj-x',
    ownerUid: 'local',
    name: 'X',
    path: '/tmp/x',
    description: '',
    goal: '',
    projectType: 'web',
    techStack: [],
    customInstructions: '',
    status: 'En desarrollo',
    archived: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now,
    lastSavedAt: now,
    versionCount: 0,
    errorCount: 0,
    ...over,
  };
}

describe('Fase 27 · biblioteca de proyectos (utilidades)', () => {
  it('paridad de topes servidor/pantalla y sensibles sin importar mayúsculas', () => {
    expect(MAX_WORKSPACE_PROJECTS).toBe(PROJECTS_MAX);
    expect(SERVER_WARN_AT).toBe(PROJECTS_WARN_AT);
    expect(SERVER_DELETED_MAX).toBe(DELETED_PROJECT_BACKUPS_MAX);
    for (const name of ['.ENV', '.env.local', '.envrc', 'ID_RSA', 'id_ed25519.bak', '.npmrc', '.netrc', 'service-account.json', 'firebase-adminsdk-abc.json', 'my-credentials.json', 'cert.P12', 'key.pem']) {
      expect(isSensitiveFilename(name), name).toBe(true);
      expect(isSecretExcludedFilename(name), name).toBe(true);
    }
    for (const name of ['.env.example', 'id_rsa.pub', 'index.ts', 'credentials.md']) {
      expect(isSensitiveFilename(name), name).toBe(false);
    }
  });

  it('buscar/filtrar por nombre, tipo y fecha; favoritos arriba en todo orden', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z');
    const projects = [
      record({ projectId: 'a', name: 'Biblioteca', projectType: 'web', diskUpdatedAt: '2026-12-30T11:00:00.000Z', diskSizeBytes: 10 }),
      record({ projectId: 'b', name: 'Inventario', projectType: 'api', diskUpdatedAt: '2026-12-01T11:00:00.000Z', diskSizeBytes: 999, favorite: true }),
      record({ projectId: 'c', name: 'Biblio vieja', projectType: 'web', diskUpdatedAt: '2026-11-01T11:00:00.000Z', diskSizeBytes: 50 }),
    ];
    expect(filterProjects(projects, { scope: 'active', q: 'biblio' }).map((p) => p.projectId)).toEqual(['a', 'c']);
    expect(filterProjects(projects, { scope: 'active', type: 'api' }).map((p) => p.projectId)).toEqual(['b']);
    expect(filterProjects(projects, { scope: 'active', date: 'week', nowMs: now }).map((p) => p.projectId)).toEqual(['a']);
    expect(filterProjects(projects, { scope: 'active', favoritesOnly: true }).map((p) => p.projectId)).toEqual(['b']);
    // Favorito arriba aunque el criterio sea tamaño/reciente/nombre.
    expect(sortProjects(projects, 'recent')[0].projectId).toBe('b');
    expect(sortProjects(projects, 'size').map((p) => p.projectId)).toEqual(['b', 'c', 'a']);
    expect(sortProjects(projects, 'name')[0].projectId).toBe('b');
  });

  it('nombre único, confirmación con nombre/tamaño y última actividad honesta', () => {
    expect(uniqueProjectName('App copia', ['App', 'app copia'])).toBe('App copia 2');
    expect(uniqueProjectName('App copia', ['App copia', 'App copia 2'])).toBe('App copia 3');
    const text = deleteConfirmationText(
      record({ name: 'Biblioteca', diskSizeBytes: 2048, fileCount: 7, localExists: true })
    );
    expect(text).toContain('"Biblioteca"');
    expect(text).toContain('2.0 KB');
    expect(text).toContain('respaldo recuperable');
    expect(lastActivityLabel(record({ lastRun: null }))).toBe('Sin registro de corrida');
    expect(
      lastActivityLabel(
        record({ lastRun: { runId: 'run-1234567890', agentName: 'Chat Global', at: '2026-12-30T09:00:00.000Z' } })
      )
    ).toContain('Chat Global');
  });
});

describe('Fase 27 · servidor de proyectos', () => {
  it('tamaño y fecha reales de disco; carpeta ausente declarada fantasma', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const proj = ws.createStructuredProject({ name: 'Disco Real' }, owner);
    fs.writeFileSync(path.join(proj.path, 'datos.txt'), 'x'.repeat(1234));
    fs.mkdirSync(path.join(proj.path, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(proj.path, 'node_modules', 'grande.js'), 'y'.repeat(99999));
    const listed = ws.listProjectRecords(owner, { includeArchived: true }).find((p) => p.projectId === proj.projectId)!;
    expect(listed.localExists).toBe(true);
    expect(listed.missingFolder).toBe(false);
    expect(listed.diskSizeBytes).toBeGreaterThanOrEqual(1234);
    expect(listed.diskSizeBytes).toBeLessThan(99999); // node_modules fuera
    expect(listed.totalBytes).toBe(listed.diskSizeBytes);
    expect(listed.diskUpdatedAt).toBeTruthy();

    fs.rmSync(proj.path, { recursive: true, force: true });
    const ghost = ws.listProjectRecords(owner, { includeArchived: true }).find((p) => p.projectId === proj.projectId)!;
    expect(ghost.localExists).toBe(false);
    expect(ghost.missingFolder).toBe(true);
    expect(isGhostProject(ghost)).toBe(true);
    expect(ghost.persistenceStatus).toBe('SOURCE_MISSING');
  });

  it('favorito persistido en el registro y arriba en la lista del servidor', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const a = ws.createStructuredProject({ name: 'Primero' }, owner);
    const b = ws.createStructuredProject({ name: 'Segundo' }, owner);
    const updated = ws.updateProjectMetadata(a.projectId, { favorite: true }, owner);
    expect(updated.favorite).toBe(true);
    expect(updated.favoriteAt).toBeTruthy();
    const listed = ws.listProjectRecords(owner, { includeArchived: true });
    expect(listed[0].projectId).toBe(a.projectId);
    expect(listed.find((p) => p.projectId === b.projectId)?.favorite).toBe(false);
  });

  it('duplicar: nombre único, original intacto, activo sin cambiar, fantasma rechazado', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const original = ws.createStructuredProject({ name: 'Original' }, owner);
    fs.writeFileSync(path.join(original.path, 'codigo.ts'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(original.path, '.env'), 'SECRETO=1\n');
    const activeBefore = ws.getActivePath(owner);
    const copy1 = ws.duplicateProject(original.projectId, undefined, owner);
    const copy2 = ws.duplicateProject(original.projectId, undefined, owner);
    expect(copy1.name).toBe('Original copia');
    expect(copy2.name).toBe('Original copia 2');
    expect(fs.readFileSync(path.join(copy1.path, 'codigo.ts'), 'utf-8')).toContain('export const x');
    expect(fs.existsSync(path.join(copy1.path, '.env'))).toBe(false);
    expect(fs.readFileSync(path.join(original.path, 'codigo.ts'), 'utf-8')).toContain('export const x');
    expect(ws.getActivePath(owner)).toBe(activeBefore);

    fs.rmSync(original.path, { recursive: true, force: true });
    expect(() => ws.duplicateProject(original.projectId, undefined, owner)).toThrow(/carpeta local no existe/);
  });

  it('borrado permanente guarda respaldo previo recuperable y restaurar lo trae de vuelta', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const proj = ws.createStructuredProject({ name: 'Borrable' }, owner);
    fs.writeFileSync(path.join(proj.path, 'app.ts'), 'console.log("hola");\n');
    fs.writeFileSync(path.join(proj.path, '.env'), 'SECRETO=1\n');
    ws.trashProject(proj.projectId, owner);
    const result = ws.permanentlyDeleteProject(proj.projectId, owner, {
      requireTrash: true,
      confirmed: true,
    });
    expect(fs.existsSync(proj.path)).toBe(false);
    expect(result.preDeleteBackup.fileCount).toBeGreaterThanOrEqual(2);
    expect(result.preDeleteBackup.excludedSensitiveCount).toBe(1);

    const backups = ws.listDeletedProjectBackups(owner);
    expect(backups).toHaveLength(1);
    expect(backups[0].name).toBe('Borrable');

    const restored = ws.restoreDeletedProjectBackup(backups[0].backupId, owner);
    expect(restored.project.name).toBe('Borrable');
    expect(fs.readFileSync(path.join(restored.project.path, 'app.ts'), 'utf-8')).toContain('hola');
    expect(fs.existsSync(path.join(restored.project.path, '.env'))).toBe(false);
  });

  it('exportar ZIP de un clic sin sensibles y con omisiones contadas', async () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const proj = ws.createStructuredProject({ name: 'Exportable' }, owner);
    fs.writeFileSync(path.join(proj.path, 'index.html'), '<h1>hola</h1>');
    fs.writeFileSync(path.join(proj.path, '.ENV'), 'SECRETO=1');
    fs.writeFileSync(path.join(proj.path, 'ID_RSA'), 'clave');
    fs.writeFileSync(path.join(proj.path, '.env.example'), 'CLAVE=');
    const exported = await ws.exportProjectZip(proj.projectId, owner);
    const zip = await JSZip.loadAsync(exported.buffer);
    const names = Object.keys(zip.files);
    expect(names).toContain('index.html');
    expect(names).toContain('.env.example');
    expect(names).not.toContain('.ENV');
    expect(names).not.toContain('ID_RSA');
    expect(exported.skippedSensitiveCount).toBeGreaterThanOrEqual(2);
    expect(exported.fileCount).toBeGreaterThanOrEqual(2);
  });

  it('última corrida real registrada al tocar el proyecto; sin corrida, declarado', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const proj = ws.createStructuredProject({ name: 'Con Corrida' }, owner);
    const before = ws.listProjectRecords(owner).find((p) => p.projectId === proj.projectId)!;
    // La creación no inventa una corrida.
    expect(before.lastRun ?? null).toBeNull();
    ws.emitActivity(
      {
        type: 'file_modified',
        projectId: proj.projectId,
        projectPath: proj.path,
        runId: 'run-fase27-abc',
        agentName: 'Chat Global',
        status: 'ok',
        message: 'Archivo modificado: app.ts',
      },
      owner
    );
    const after = ws.listProjectRecords(owner).find((p) => p.projectId === proj.projectId)!;
    expect(after.lastRun?.runId).toBe('run-fase27-abc');
    expect(after.lastRun?.agentName).toBe('Chat Global');
    expect(lastActivityLabel(after)).toContain('run-fase27-a');
  });

  it('tope visible: expulsiones contadas y favorito/activo no salen primero', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const base = tmp();
    const first = path.join(base, 'favorito');
    fs.mkdirSync(first);
    ws.authorizeProject(first, owner);
    const firstRec = ws.getProjectRecord(first, owner)!;
    ws.updateProjectMetadata(firstRec.projectId, { favorite: true }, owner);
    for (let i = 0; i < PROJECTS_MAX; i += 1) {
      const dir = path.join(base, `p-${i}`);
      fs.mkdirSync(dir);
      ws.authorizeProject(dir, owner);
    }
    const limits = ws.getProjectLimits(owner);
    expect(limits.count).toBe(PROJECTS_MAX);
    expect(limits.max).toBe(PROJECTS_MAX);
    expect(limits.evictedTotal).toBeGreaterThanOrEqual(1);
    expect(limits.lastEvicted?.name).toBeTruthy();
    const listed = ws.listProjectRecords(owner, { includeArchived: true, includeTrashed: true });
    expect(listed.some((p) => p.projectId === firstRec.projectId)).toBe(true);
    expect(listed[0].projectId).toBe(firstRec.projectId);
  });

  it('ruta lista proyectos con límites y export declara omisiones en cabeceras', async () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const proj = ws.createStructuredProject({ name: 'Ruta Export' }, owner);
    fs.writeFileSync(path.join(proj.path, '.env'), 'SECRETO=1');
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { minatoSession?: { uid: string; role: string } }).minatoSession = {
        uid: owner,
        role: 'workspace',
      };
      next();
    });
    app.use('/api', createWorkspaceRouter(ws));
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      const listRes = await fetch(`http://127.0.0.1:${port}/api/workspace/projects?includeArchived=true&includeTrashed=true`);
      const list = (await listRes.json()) as { limits?: { count: number; max: number }; deletedBackups?: unknown[] };
      expect(list.limits?.max).toBe(PROJECTS_MAX);
      expect(list.limits?.count).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(list.deletedBackups)).toBe(true);

      const expRes = await fetch(
        `http://127.0.0.1:${port}/api/workspace/projects/${encodeURIComponent(proj.projectId)}/export`
      );
      expect(expRes.status).toBe(200);
      expect(Number(expRes.headers.get('x-minato-export-skipped-sensitive'))).toBeGreaterThanOrEqual(1);
      expect(Number(expRes.headers.get('x-minato-export-files'))).toBeGreaterThanOrEqual(1);
      await expRes.arrayBuffer();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
