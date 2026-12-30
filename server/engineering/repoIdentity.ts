// Fase 43 · Identidad de repo real.
// El repo_scope de lecciones/skills ya no depende solo de la ruta local:
// si el proyecto es un clon Git, su identidad canónica es el remote
// `origin` normalizado (`git:host/owner/repo`), igual en cualquier clon,
// máquina o carpeta. Sin remote (o sin .git) se conserva la ruta como
// identidad, como antes. Nunca se ejecuta git: se lee `.git/config` en
// solo lectura y las credenciales incrustadas en la URL se descartan.
import fs from 'node:fs';
import path from 'node:path';
import { normalizeRepoId } from './provenance.ts';
import type { RepoScope } from './types.ts';

/**
 * Normaliza una URL de remote Git a identidad canónica
 * `git:host/ruta/al/repo` en minúsculas, sin esquema, sin credenciales,
 * sin puerto por defecto y sin sufijo `.git`. Acepta https, ssh://,
 * git:// y la forma scp `git@host:owner/repo`. null si no es usable
 * (ruta local, file://, vacío): esos no identifican un repo compartido.
 */
export function normalizeGitRemote(raw?: string | null): string | null {
  const value = String(raw || '').trim();
  if (!value) return null;
  let host = '';
  let repoPath = '';
  const scp = value.match(/^(?:[^@/]+@)?([^/:]+):(.+)$/);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (url.protocol === 'file:') return null;
    host = url.hostname;
    repoPath = url.pathname;
  } else if (scp && !value.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(value)) {
    host = scp[1];
    repoPath = scp[2];
  } else {
    return null;
  }
  const cleanPath = repoPath
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase();
  const cleanHost = host.trim().toLowerCase();
  if (!cleanHost || !cleanPath || !cleanPath.includes('/')) return null;
  return `git:${cleanHost}/${cleanPath}`;
}

export function isGitRepoId(repoId?: string | null): boolean {
  return Boolean(repoId && repoId.startsWith('git:'));
}

/** Lee el remote origin de `.git/config` sin ejecutar git. */
export function readGitOriginUrl(projectPath: string): string | null {
  try {
    let gitDir = path.join(projectPath, '.git');
    const stat = fs.statSync(gitDir);
    if (stat.isFile()) {
      // Worktree/submódulo: `.git` es un archivo `gitdir: <ruta>`.
      const pointer = fs.readFileSync(gitDir, 'utf8').match(/^gitdir:\s*(.+)$/m);
      if (!pointer) return null;
      gitDir = path.resolve(projectPath, pointer[1].trim());
      // En worktrees el config vive en el gitdir común.
      const common = path.join(gitDir, 'commondir');
      if (fs.existsSync(common)) {
        gitDir = path.resolve(gitDir, fs.readFileSync(common, 'utf8').trim());
      }
    }
    const config = fs.readFileSync(path.join(gitDir, 'config'), 'utf8');
    let inOrigin = false;
    for (const line of config.split(/\r?\n/)) {
      const section = line.match(/^\s*\[([^\]]+)\]/);
      if (section) {
        inOrigin = /^remote\s+"origin"$/.test(section[1].trim());
        continue;
      }
      if (inOrigin) {
        const url = line.match(/^\s*url\s*=\s*(.+?)\s*$/);
        if (url) return url[1];
      }
    }
    return null;
  } catch {
    return null;
  }
}

export interface RepoIdentity {
  /** Identidad canónica para guardar en repo_scope nuevos. */
  canonicalId?: string;
  /** Todas las identidades que representan este proyecto (canónica + ruta). */
  aliases: string[];
}

/**
 * Identidad de un proyecto: remote origin normalizado si existe; si no,
 * la ruta. Los alias incluyen siempre la ruta para que alcances viejos
 * guardados por ruta sigan aplicando en este clon.
 */
export function resolveRepoIdentity(projectPath?: string | null): RepoIdentity {
  const pathId = normalizeRepoId(projectPath);
  if (!pathId) return { aliases: [] };
  const gitId = normalizeGitRemote(readGitOriginUrl(pathId));
  if (!gitId) return { canonicalId: pathId, aliases: [pathId] };
  return { canonicalId: gitId, aliases: [gitId, pathId] };
}

/** repo_scope nuevo para un proyecto: identidad Git si hay remote. */
export function repoScopeForProject(projectPath?: string | null): RepoScope {
  const identity = resolveRepoIdentity(projectPath);
  return identity.canonicalId
    ? { kind: 'repo', repoId: identity.canonicalId }
    : { kind: 'global' };
}

/**
 * Migración de un alcance guardado por ruta: si esa ruta hoy es un clon
 * con remote, el alcance pasa a la identidad Git (compartida entre
 * clones). Si la ruta ya no existe o no tiene remote, se conserva tal
 * cual: nunca se pierde ni se promueve a global.
 */
export function migrateRepoScope(scope: RepoScope | undefined | null): RepoScope | null {
  if (!scope) return null;
  if (scope.kind === 'global' || isGitRepoId(scope.repoId)) return scope;
  const identity = resolveRepoIdentity(scope.repoId);
  if (identity.canonicalId && isGitRepoId(identity.canonicalId)) {
    return { kind: 'repo', repoId: identity.canonicalId };
  }
  return scope;
}
