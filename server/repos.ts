import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { getZipImportLimits } from './zipImportConfig.ts';
import { assertSafeOutboundUrl, safeFetch } from './netGuard.ts';
import type { StudioStore } from './studioStore.ts';
import type { RepoSource, TaskRecord } from './types.ts';
import {
  IGNORED_DIRS,
  isSensitiveFilename,
  SANDBOX_ROOT,
  type WorkspaceManager,
} from './workspace.ts';
import { licenseNotice } from './capabilities/repoResearch.ts';

export interface RepoImportComparison {
  destExists: boolean;
  destPath: string;
  totalIncoming: number;
  added: string[];
  changed: string[];
  unchangedCount: number;
  removedIfReimport: string[];
  sensitiveSkipped: string[];
  truncatedLists: boolean;
}

function zipRelPath(entryName: string): string | null {
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.includes('\0') || /^([A-Za-z]:|[\\/])/.test(normalized)) return null;
  const parts = normalized.split('/').filter(Boolean);
  const relParts = parts.length > 1 ? parts.slice(1) : parts;
  if (relParts.length === 0) return null;
  if (relParts.some((part) => part === '..' || part === '.git' || IGNORED_DIRS.has(part))) return null;
  return relParts.join('/');
}

function listDirFiles(root: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!fs.existsSync(root)) return out;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name) || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(root, full).split(path.sep).join('/');
        out.set(rel, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
      }
    }
  };
  walk(root);
  return out;
}

/** Fase 22: comparar el ZIP entrante contra una carpeta, sin escribir nada. */
export async function compareRepoZipWithDir(
  buf: Buffer,
  destRoot: string
): Promise<RepoImportComparison> {
  const zip = await JSZip.loadAsync(buf, { checkCRC32: true });
  const existing = listDirFiles(destRoot);
  const added: string[] = [];
  const changed: string[] = [];
  const sensitiveSkipped: string[] = [];
  const incoming = new Set<string>();
  let unchangedCount = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const rel = zipRelPath(entry.name);
    if (!rel) continue;
    const base = rel.split('/').pop() || rel;
    if (isSensitiveFilename(base)) { sensitiveSkipped.push(rel); continue; }
    incoming.add(rel);
    const content = await entry.async('nodebuffer');
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    const prev = existing.get(rel);
    if (prev === undefined) added.push(rel);
    else if (prev !== hash) changed.push(rel);
    else unchangedCount += 1;
  }
  const removedIfReimport = [...existing.keys()].filter((rel) => !incoming.has(rel));
  const cap = (list: string[]) => list.sort().slice(0, 100);
  return {
    destExists: fs.existsSync(destRoot),
    destPath: destRoot,
    totalIncoming: incoming.size,
    added: cap(added),
    changed: cap(changed),
    unchangedCount,
    removedIfReimport: cap(removedIfReimport),
    sensitiveSkipped: cap(sensitiveSkipped),
    truncatedLists: added.length > 100 || changed.length > 100 || removedIfReimport.length > 100,
  };
}

/**
 * Fase 22: prepara el destino de importación.
 * - asNew: slug único (-2, -3…) sin pisar el proyecto existente/activo.
 * - reimportar sobre carpeta con archivos: respaldo completo al lado
 *   (`<slug>.bak-<fecha>`) y limpieza para que sea foto fiel, sin mezcla.
 */
export function prepareImportDest(
  sandboxBase: string,
  slug: string,
  asNew: boolean
): { destRoot: string; finalSlug: string; backupPath?: string; overwrittenCount: number } {
  let finalSlug = slug;
  let destRoot = path.join(sandboxBase, finalSlug);
  if (asNew) {
    let n = 2;
    while (fs.existsSync(destRoot) && fs.readdirSync(destRoot).length > 0) {
      finalSlug = `${slug}-${n}`;
      destRoot = path.join(sandboxBase, finalSlug);
      n += 1;
    }
    fs.mkdirSync(destRoot, { recursive: true });
    return { destRoot, finalSlug, overwrittenCount: 0 };
  }
  const existingFiles = listDirFiles(destRoot);
  let backupPath: string | undefined;
  if (existingFiles.size > 0) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = path.join(sandboxBase, `${slug}.bak-${stamp}`);
    fs.cpSync(destRoot, backupPath, {
      recursive: true,
      filter: (src) => !IGNORED_DIRS.has(path.basename(src)) && path.basename(src) !== '.git',
    });
    for (const entry of fs.readdirSync(destRoot)) {
      fs.rmSync(path.join(destRoot, entry), { recursive: true, force: true });
    }
  }
  fs.mkdirSync(destRoot, { recursive: true });
  return { destRoot, finalSlug, backupPath, overwrittenCount: existingFiles.size };
}

async function downloadRepoZip(owner: string, repo: string, branch: string): Promise<Buffer> {
  const zipUrl = await assertSafeOutboundUrl(
    `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${encodeURIComponent(branch)}`,
    false
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  let zipRes: Response;
  try {
    zipRes = await safeFetch(
      zipUrl,
      { headers: { 'User-Agent': 'Minato-AI-Studio-3' }, signal: controller.signal },
      { allowLocal: false, allowRedirects: true, maxRedirects: 3 }
    );
  } finally {
    clearTimeout(timer);
  }
  if (!zipRes.ok) {
    throw new Error(
      `No se pudo descargar el repositorio (${owner}/${repo} rama "${branch}", HTTP ${zipRes.status}). Verifica que sea público y la rama exista.`
    );
  }
  return Buffer.from(await zipRes.arrayBuffer());
}

async function fetchRepoMeta(owner: string, repo: string): Promise<{ defaultBranch?: string; license?: string }> {
  try {
    const apiMetaUrl = await assertSafeOutboundUrl(`https://api.github.com/repos/${owner}/${repo}`, false);
    const metaRes = await safeFetch(
      apiMetaUrl,
      { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Minato-AI-Studio-3' } },
      { allowLocal: false, allowRedirects: true, maxRedirects: 2 }
    );
    if (!metaRes.ok) return {};
    const meta = (await metaRes.json()) as { default_branch?: string; license?: { spdx_id?: string } };
    return { defaultBranch: meta.default_branch, license: meta.license?.spdx_id || undefined };
  } catch {
    return {};
  }
}

/** Fase 22: comparar antes de importar, sin escribir nada. */
export async function compareGitHubRepository(
  options: { url: string; branch?: string; name?: string; ownerUid?: string; asNew?: boolean },
  workspace: WorkspaceManager
): Promise<RepoImportComparison & { branch: string; license?: string; licenseNotice: ReturnType<typeof licenseNotice>; snapshotNote: string }> {
  const ownerUid = options.ownerUid?.trim() || 'local';
  const { owner, repo } = parseGitHubRepoUrl(options.url);
  const meta = await fetchRepoMeta(owner, repo);
  const branch = options.branch?.trim() || meta.defaultBranch || 'main';
  const buf = await downloadRepoZip(owner, repo, branch);
  const cleanSlug = (options.name?.trim() || `${owner}-${repo}`).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
  const sandboxBase = workspace.getSandboxRoot ? workspace.getSandboxRoot(ownerUid) : SANDBOX_ROOT;
  const destRoot = path.join(sandboxBase, cleanSlug);
  const comparison = await compareRepoZipWithDir(buf, destRoot);
  return {
    ...comparison,
    branch,
    license: meta.license,
    licenseNotice: licenseNotice(meta.license),
    snapshotNote: 'Importar guarda una foto de la rama: sin historial Git y sin pull. Para actualizar, reimporta (con respaldo previo).',
  };
}

export function parseGitHubRepoUrl(rawUrl: string): {
  owner: string;
  repo: string;
  canonicalUrl: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('La URL del repositorio es inválida.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten repositorios mediante HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw new Error(
      'Por seguridad, la importación directa está limitada a repositorios públicos de github.com.'
    );
  }
  const segments = parsed.pathname
    .replace(/\.git$/i, '')
    .split('/')
    .filter(Boolean);
  if (segments.length < 2) {
    throw new Error('Formato esperado: https://github.com/usuario/repositorio');
  }
  const owner = segments[0];
  const repo = segments[1];
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error('El propietario o nombre del repositorio contiene caracteres no válidos.');
  }
  return {
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

export async function importGitHubRepository(
  options: { url: string; branch?: string; name?: string; ownerUid?: string; asNew?: boolean },
  studioStore: StudioStore,
  workspace: WorkspaceManager
): Promise<{
  repo: RepoSource;
  task: TaskRecord;
  backupPath?: string;
  overwrittenCount: number;
  sensitiveSkipped: string[];
  license?: string;
  licenseNotice: ReturnType<typeof licenseNotice>;
  snapshotNote: string;
}> {
  const ownerUid = options.ownerUid?.trim() || 'local';
  const { owner, repo, canonicalUrl } = parseGitHubRepoUrl(options.url);
  const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const task: TaskRecord = {
    id: taskId,
    ownerUid,
    type: 'repo_import',
    title: `Importar repositorio: ${owner}/${repo}`,
    status: 'running',
    progress: 15,
    agentIds: [],
    dependsOn: [],
    startedAt,
    meta: { url: canonicalUrl },
  };
  studioStore.upsertTask(task);

  try {
    const meta = await fetchRepoMeta(owner, repo);
    const targetBranch = options.branch?.trim() || meta.defaultBranch || 'main';
    const buf = await downloadRepoZip(owner, repo, targetBranch);

    const limits = getZipImportLimits();
    if (limits.maxUploadBytes > 0 && buf.length > limits.maxUploadBytes) {
      throw new Error(
        `El archivo comprimido del repositorio supera el límite configurado de ${limits.maxUploadMb} MB.`
      );
    }

    const zip = await JSZip.loadAsync(buf, { checkCRC32: true });
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    if (entries.length === 0) {
      throw new Error('El repositorio descargado no contiene archivos.');
    }
    if (limits.maxFiles > 0 && entries.length > limits.maxFiles) {
      throw new Error(
        `El repositorio contiene ${entries.length} archivos (límite configurado: ${limits.maxFiles}; ajustable con MINATO_ZIP_MAX_FILES=0).`
      );
    }

    const requestedSlug = (options.name?.trim() || `${owner}-${repo}`)
      .replace(/[^A-Za-z0-9._-]/g, '-')
      .slice(0, 80);
    const sandboxBase = workspace.getSandboxRoot
      ? workspace.getSandboxRoot(ownerUid)
      : SANDBOX_ROOT;
    const previousActive = workspace.getActivePath ? workspace.getActivePath(ownerUid) : '';
    const prepared = prepareImportDest(sandboxBase, requestedSlug, Boolean(options.asNew));
    const destRoot = prepared.destRoot;
    const cleanSlug = prepared.finalSlug;

    let extractedBytes = 0;
    let writtenCount = 0;
    const sensitiveSkipped: string[] = [];
    const maxExtractedBytes = limits.maxUncompressedBytes;

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const normalized = entry.name.replace(/\\/g, '/');
      if (normalized.includes('\0') || /^([A-Za-z]:|[\\/])/.test(normalized)) {
        continue;
      }
      const parts = normalized.split('/').filter(Boolean);
      // Strip GitHub's outer "<repo>-<branch>/" prefix if present
      const relParts = parts.length > 1 ? parts.slice(1) : parts;
      if (relParts.length === 0) continue;
      if (
        relParts.some(
          (p) => p === '..' || p === '.git' || IGNORED_DIRS.has(p)
        )
      ) {
        continue;
      }
      const base = relParts[relParts.length - 1];
      if (isSensitiveFilename(base)) { sensitiveSkipped.push(relParts.join('/')); continue; }

      let contentBuf: Buffer;
      try {
        contentBuf = await entry.async('nodebuffer');
      } catch {
        continue;
      }
      if (limits.maxSingleFileBytes > 0 && contentBuf.length > limits.maxSingleFileBytes) {
        continue;
      }
      extractedBytes += contentBuf.length;
      if (maxExtractedBytes > 0 && extractedBytes > maxExtractedBytes) {
        throw new Error(
          `El tamaño descomprimido del repositorio excede el límite configurado de ${limits.maxUncompressedMb} MB.`
        );
      }

      const relPath = relParts.join('/');
      const outPath = workspace.safePath(relPath, destRoot, false, ownerUid);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, contentBuf);
      writtenCount += 1;

      if ((i + 1) % limits.batchSize === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    const authorizedPath = workspace.authorizeProject(destRoot, ownerUid);
    if (options.asNew && previousActive && previousActive !== authorizedPath) {
      // Importar como nuevo no pisa el proyecto activo de Josué.
      try { workspace.switchProject(previousActive, ownerUid); } catch { /* queda el nuevo */ }
    }
    workspace.recordOperation(
      'repo_import',
      cleanSlug,
      `Importado desde ${canonicalUrl} (${targetBranch}) · ${writtenCount} archivos`,
      'ok',
      authorizedPath,
      ownerUid
    );

    const repoRecord: RepoSource = {
      id: `repo-${crypto.randomUUID().slice(0, 8)}`,
      ownerUid,
      name: cleanSlug,
      sourceType: 'github_https',
      remoteUrl: canonicalUrl,
      branch: targetBranch,
      localPath: authorizedPath,
      lastSyncedAt: new Date().toISOString(),
      fileCount: writtenCount,
      summary: `Foto de ${owner}/${repo} (rama ${targetBranch}) sin historial Git ni pull, sin ejecución automática de scripts.${prepared.backupPath ? ` Respaldo previo en ${path.basename(prepared.backupPath)}.` : ''}`,
    };
    studioStore.upsertRepo(repoRecord);

    const completedTask = studioStore.upsertTask({
      ...task,
      status: 'completed',
      progress: 100,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - Date.parse(startedAt),
      resultSummary: `${writtenCount} archivos importados en ${cleanSlug}.`,
    });

    return {
      repo: repoRecord,
      task: completedTask,
      backupPath: prepared.backupPath,
      overwrittenCount: prepared.overwrittenCount,
      sensitiveSkipped: sensitiveSkipped.slice(0, 50),
      license: meta.license,
      licenseNotice: licenseNotice(meta.license),
      snapshotNote: 'Foto de la rama sin historial Git ni pull.',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    studioStore.upsertTask({
      ...task,
      status: 'failed',
      progress: 100,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - Date.parse(startedAt),
      error: msg,
    });
    throw err;
  }
}
