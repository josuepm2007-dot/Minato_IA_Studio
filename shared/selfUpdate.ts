// Fase 45 · Actualizador en un clic (tipos y utilidades puras).
//
// Reglas duras de esta fase:
// - El actualizador solo actúa sobre el propio repo de MINATO (la raíz
//   detectada del servidor), nunca sobre proyectos del usuario.
// - Con cambios locales sin guardar NO se hace pull encima ni se descarta
//   nada: se bloquea listándolos. Nunca git reset/checkout/stash automático.
// - Solo fast-forward (`git pull --ff-only`); si la rama divergió, bloquea.
// - Sin git, sin remote o sin red: estado honesto declarado, sin fingir.
// - La URL del remote se muestra sin credenciales (userinfo redactado) y
//   no se exponen rutas absolutas del disco.

export type SelfUpdateBlockerCode =
  | 'git_unavailable'
  | 'not_git_repo'
  | 'not_repo_root'
  | 'detached_head'
  | 'no_head_commit'
  | 'no_remote'
  | 'no_upstream'
  | 'fetch_failed'
  | 'dirty_worktree'
  | 'diverged'
  | 'ahead_only'
  | 'up_to_date'
  | 'confirmation_required'
  | 'update_in_progress'
  | 'pull_failed';

export interface SelfUpdateBlocker {
  code: SelfUpdateBlockerCode;
  detail: string;
}

export interface SelfUpdateDirtyFile {
  /** Código porcelain XY de git (p. ej. " M", "??", "A "). */
  code: string;
  path: string;
  kind: 'modified' | 'untracked' | 'added' | 'deleted' | 'renamed' | 'conflicted' | 'other';
}

export interface SelfUpdateStatus {
  checkedAt: string;
  /** true si `git` responde en esta máquina. */
  gitAvailable: boolean;
  /** true si la raíz de MINATO es un clon git (tiene .git propio). */
  isGitRepo: boolean;
  /** Rama actual; null en HEAD desacoplado o sin repo. */
  branch: string | null;
  detachedHead: boolean;
  /** Commit local corto (7-12 hex); null si no se pudo leer. */
  headShort: string | null;
  /** Nombre del remote usado (siempre «origin» en esta fase). */
  remoteName: string | null;
  /** URL del remote sin credenciales; null si no hay remote. */
  remoteUrlRedacted: string | null;
  /** Rama remota de seguimiento, p. ej. «origin/main». */
  upstream: string | null;
  dirty: {
    count: number;
    /** Lista acotada (máx. 50); `truncated` declara si faltan. */
    files: SelfUpdateDirtyFile[];
    truncated: boolean;
  };
  fetch: {
    attempted: boolean;
    ok: boolean;
    /** Causa redactada si el fetch falló (sin red, auth, etc.). */
    error?: string;
  };
  /** Commits que faltan por bajar; null si no se pudo saber. */
  behind: number | null;
  /** Commits locales no publicados; null si no se pudo saber. */
  ahead: number | null;
  /** true solo si «Actualizar ahora» puede hacer fast-forward limpio. */
  canUpdate: boolean;
  blockers: SelfUpdateBlocker[];
  declarations: string[];
}

export interface SelfUpdateApplyResult {
  ok: boolean;
  /** true si el pull aplicó commits nuevos. */
  updated: boolean;
  /** Estado fresco re-comprobado justo antes de actuar. */
  status: SelfUpdateStatus;
  previousHeadShort: string | null;
  newHeadShort: string | null;
  commitsApplied: number;
  /** Archivos cambiados por la actualización (acotado a 50). */
  changedFiles: string[];
  changedFilesTruncated: boolean;
  /** true si cambiaron package.json/package-lock.json (hace falta npm install). */
  dependenciesChanged: boolean;
  restart: {
    /** El reinicio automático no se finge: siempre manual en esta fase. */
    automatic: false;
    manualSteps: string[];
    note: string;
  };
  detail: string;
}

/**
 * Redacta credenciales (userinfo) de una URL de remote y de cualquier
 * texto que las contenga (p. ej. stderr de git). `git@host:owner/repo`
 * (scp-like) no lleva secreto y se conserva tal cual.
 */
export function redactRemoteCredentials(text: string): string {
  return text.replace(
    /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@\s]+@/g,
    '$1***@'
  );
}

const DIRTY_KIND = (code: string): SelfUpdateDirtyFile['kind'] => {
  if (code === '??') return 'untracked';
  if (code.includes('U') || code === 'AA' || code === 'DD') return 'conflicted';
  if (code.includes('R') || code.includes('C')) return 'renamed';
  if (code.includes('D')) return 'deleted';
  if (code.includes('A')) return 'added';
  if (code.includes('M') || code.includes('T')) return 'modified';
  return 'other';
};

/**
 * Parsea la salida de `git status --porcelain=v1 -z`. Con `-z` las rutas
 * van sin comillas y un rename/copia trae la ruta origen como siguiente
 * token NUL. Función pura para poder probarla sin repo.
 */
export function parsePorcelainStatusZ(output: string): SelfUpdateDirtyFile[] {
  const tokens = output.split('\0');
  const files: SelfUpdateDirtyFile[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const filePath = entry.slice(3);
    const kind = DIRTY_KIND(code);
    files.push({ code, path: filePath, kind });
    // Rename/copia: el siguiente token es la ruta origen; se consume.
    if ((code.includes('R') || code.includes('C')) && i + 1 < tokens.length) {
      i += 1;
    }
  }
  return files;
}

export const SELF_UPDATE_DIRTY_LIST_LIMIT = 50;

export const SELF_UPDATE_RESTART_STEPS: string[] = [
  'En la terminal donde corre MINATO pulsa Ctrl+C para detener el servidor.',
  'Si la actualización cambió dependencias (se declara arriba), ejecuta: npm install',
  'Vuelve a arrancar con: npm run dev',
  'Recarga esta página en el navegador (puede tardar unos segundos en responder).',
];
