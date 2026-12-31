// Fase 45 · Actualizador en un clic del propio MINATO.
//
// Seguridad:
// - Solo actúa sobre la raíz detectada de MINATO (carpeta padre de
//   server/), verificada contra package.json y contra el toplevel de
//   git. Nunca acepta una ruta del cliente ni toca proyectos del usuario.
// - Comandos fijos con execFile, sin shell, cwd = raíz del repo y
//   timeouts. GIT_TERMINAL_PROMPT=0: sin red o sin credenciales falla
//   honesto en vez de colgar esperando un prompt invisible.
// - Con cambios locales sin guardar bloquea y los lista; jamás hace
//   reset/checkout/stash automático ni descarta trabajo.
// - Solo `git pull --ff-only`: si la rama divergió, bloquea.
// - La URL del remote y los errores de git salen con credenciales
//   redactadas; no se exponen rutas absolutas.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  parsePorcelainStatusZ,
  redactRemoteCredentials,
  SELF_UPDATE_DIRTY_LIST_LIMIT,
  SELF_UPDATE_RESTART_STEPS,
  type SelfUpdateApplyResult,
  type SelfUpdateBlocker,
  type SelfUpdateStatus,
} from '../shared/selfUpdate.ts';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 15_000;
const GIT_FETCH_TIMEOUT_MS = 30_000;
const GIT_PULL_TIMEOUT_MS = 120_000;
const MAX_BUFFER = 4 * 1024 * 1024;

export interface SelfUpdateOptions {
  /**
   * Raíz del repo. Solo para pruebas con repos temporales: las rutas
   * HTTP nunca pasan una ruta del cliente, usan la raíz detectada.
   */
  root?: string;
  /** Consultar el remoto con `git fetch origin` (por defecto sí). */
  fetchRemote?: boolean;
  /** Binario git (solo para probar el caso «sin git»). */
  gitBinary?: string;
}

/** Raíz de MINATO: la carpeta que contiene server/ y package.json. */
export function detectMinatoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  /** true si el binario git no existe en esta máquina. */
  missingBinary: boolean;
  timedOut: boolean;
}

async function runGit(
  root: string,
  gitBinary: string,
  args: string[],
  timeoutMs: number
): Promise<GitResult> {
  try {
    const { stdout, stderr } = await execFileAsync(gitBinary, args, {
      cwd: root,
      timeout: timeoutMs,
      maxBuffer: MAX_BUFFER,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
        SSH_ASKPASS: '',
        LC_ALL: 'C',
      },
    });
    return { ok: true, stdout, stderr, missingBinary: false, timedOut: false };
  } catch (err) {
    const e = err as {
      code?: string | number;
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      signal?: string;
    };
    return {
      ok: false,
      stdout: typeof e.stdout === 'string' ? e.stdout : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : '',
      missingBinary: e.code === 'ENOENT',
      timedOut: Boolean(e.killed && e.signal),
    };
  }
}

function firstLinesRedacted(text: string, maxChars = 400): string {
  const clean = redactRemoteCredentials(text).trim().replace(/\s+/g, ' ');
  return clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean;
}

function isSafeBranchName(branch: string): boolean {
  return (
    branch.length > 0 &&
    branch.length <= 200 &&
    !branch.startsWith('-') &&
    !branch.includes('..') &&
    /^[A-Za-z0-9._/-]+$/.test(branch)
  );
}

function emptyStatus(): SelfUpdateStatus {
  return {
    checkedAt: new Date().toISOString(),
    gitAvailable: false,
    isGitRepo: false,
    branch: null,
    detachedHead: false,
    headShort: null,
    remoteName: null,
    remoteUrlRedacted: null,
    upstream: null,
    dirty: { count: 0, files: [], truncated: false },
    fetch: { attempted: false, ok: false },
    behind: null,
    ahead: null,
    canUpdate: false,
    blockers: [],
    declarations: [
      'El actualizador solo actúa sobre el propio repo de MINATO, nunca sobre tus proyectos.',
      'Nunca descarta cambios locales: sin reset, checkout ni stash automático.',
      'Solo fast-forward (git pull --ff-only); si la rama divergió, bloquea y lo declara.',
    ],
  };
}

export async function getSelfUpdateStatus(
  options: SelfUpdateOptions = {}
): Promise<SelfUpdateStatus> {
  const status = emptyStatus();
  const usingDetectedRoot = !options.root;
  const root = options.root ? path.resolve(options.root) : detectMinatoRoot();
  const gitBinary = options.gitBinary || 'git';
  const block = (code: SelfUpdateBlocker['code'], detail: string) =>
    status.blockers.push({ code, detail });

  // La raíz detectada debe ser MINATO de verdad, no cualquier carpeta.
  if (usingDetectedRoot) {
    try {
      const pkg = JSON.parse(
        fs.readFileSync(path.join(root, 'package.json'), 'utf8')
      ) as { name?: string };
      if (pkg.name !== 'minato-ai-studio') {
        block(
          'not_git_repo',
          'La carpeta del servidor no se reconoce como MINATO (package.json distinto); no se actualiza nada.'
        );
        return status;
      }
    } catch {
      block(
        'not_git_repo',
        'No se pudo verificar package.json de MINATO en la raíz del servidor; no se actualiza nada.'
      );
      return status;
    }
  }

  const version = await runGit(root, gitBinary, ['--version'], GIT_TIMEOUT_MS);
  if (!version.ok) {
    block(
      'git_unavailable',
      version.missingBinary
        ? 'Git no está instalado o no está en el PATH de esta máquina; sin git no se puede buscar ni aplicar actualizaciones.'
        : `Git no respondió (${firstLinesRedacted(version.stderr) || 'sin detalle'}); no se puede buscar actualizaciones.`
    );
    return status;
  }
  status.gitAvailable = true;

  // .git propio en la raíz: si MINATO vive dentro de otro repo, ese repo
  // ajeno jamás se toca.
  if (!fs.existsSync(path.join(root, '.git'))) {
    block(
      'not_git_repo',
      'Esta copia de MINATO no es un clon git (no tiene .git propio), así que no hay de dónde actualizar. Descarga/clona MINATO con git para usar el actualizador.'
    );
    return status;
  }
  const toplevel = await runGit(
    root,
    gitBinary,
    ['rev-parse', '--show-toplevel'],
    GIT_TIMEOUT_MS
  );
  if (!toplevel.ok) {
    block(
      'not_git_repo',
      `Git no reconoce esta carpeta como repo (${firstLinesRedacted(toplevel.stderr) || 'sin detalle'}); no se actualiza nada.`
    );
    return status;
  }
  let sameRoot = false;
  try {
    sameRoot =
      fs.realpathSync(toplevel.stdout.trim()) === fs.realpathSync(root);
  } catch {
    sameRoot = false;
  }
  if (!sameRoot) {
    block(
      'not_repo_root',
      'La raíz de MINATO no coincide con la raíz del repo git; por seguridad no se actualiza un repo que no sea exactamente MINATO.'
    );
    return status;
  }
  status.isGitRepo = true;

  const branchRes = await runGit(
    root,
    gitBinary,
    ['symbolic-ref', '--short', '-q', 'HEAD'],
    GIT_TIMEOUT_MS
  );
  if (branchRes.ok && branchRes.stdout.trim()) {
    status.branch = branchRes.stdout.trim();
  } else {
    status.detachedHead = true;
    block(
      'detached_head',
      'HEAD está desacoplado (no estás en una rama); el actualizador no actualiza fuera de una rama. Vuelve a tu rama (p. ej. git checkout main) y reintenta.'
    );
  }

  const headRes = await runGit(
    root,
    gitBinary,
    ['rev-parse', '--short=7', 'HEAD'],
    GIT_TIMEOUT_MS
  );
  if (headRes.ok && /^[0-9a-f]{4,40}$/i.test(headRes.stdout.trim())) {
    status.headShort = headRes.stdout.trim();
  } else if (!status.detachedHead) {
    block(
      'no_head_commit',
      'Este repo aún no tiene ningún commit local; no hay versión que actualizar.'
    );
  }

  const dirtyRes = await runGit(
    root,
    gitBinary,
    ['status', '--porcelain=v1', '-z', '--untracked-files=normal'],
    GIT_TIMEOUT_MS
  );
  if (dirtyRes.ok) {
    const files = parsePorcelainStatusZ(dirtyRes.stdout);
    status.dirty = {
      count: files.length,
      files: files.slice(0, SELF_UPDATE_DIRTY_LIST_LIMIT),
      truncated: files.length > SELF_UPDATE_DIRTY_LIST_LIMIT,
    };
    if (files.length > 0) {
      block(
        'dirty_worktree',
        `Hay ${files.length} cambio(s) local(es) sin guardar. El actualizador no hace pull encima ni los descarta: guárdalos (commit), muévelos o bórralos tú y vuelve a buscar.`
      );
    }
  }

  const remoteRes = await runGit(
    root,
    gitBinary,
    ['remote', 'get-url', 'origin'],
    GIT_TIMEOUT_MS
  );
  if (remoteRes.ok && remoteRes.stdout.trim()) {
    status.remoteName = 'origin';
    status.remoteUrlRedacted = redactRemoteCredentials(remoteRes.stdout.trim());
  } else {
    block(
      'no_remote',
      'Este clon no tiene remote «origin»; sin remoto no hay actualizaciones que buscar.'
    );
  }

  // Buscar = git fetch (solo actualiza referencias remotas; no toca tu
  // rama ni tus archivos). Sin red/credenciales falla honesto.
  if (status.remoteName && options.fetchRemote !== false) {
    status.fetch.attempted = true;
    const fetchRes = await runGit(
      root,
      gitBinary,
      ['fetch', 'origin'],
      GIT_FETCH_TIMEOUT_MS
    );
    status.fetch.ok = fetchRes.ok;
    if (!fetchRes.ok) {
      status.fetch.error = fetchRes.timedOut
        ? `La consulta al remoto tardó más de ${GIT_FETCH_TIMEOUT_MS / 1000} s y se canceló (¿sin red?).`
        : firstLinesRedacted(fetchRes.stderr) ||
          'git fetch falló sin detalle (¿sin red o sin credenciales?).';
      block(
        'fetch_failed',
        `No se pudo consultar el remoto: ${status.fetch.error} Los conteos, si aparecen, son de la última consulta conocida y no se actualizará hasta poder consultar de verdad.`
      );
    }
  } else if (status.remoteName) {
    status.declarations.push(
      'Esta consulta no hizo git fetch: los conteos son de la última referencia remota conocida.'
    );
  }

  // Upstream: el configurado o, en su defecto, origin/<rama> si existe.
  if (status.branch && isSafeBranchName(status.branch)) {
    const upstreamRes = await runGit(
      root,
      gitBinary,
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
      GIT_TIMEOUT_MS
    );
    if (upstreamRes.ok && upstreamRes.stdout.trim()) {
      status.upstream = upstreamRes.stdout.trim();
    } else if (status.remoteName) {
      const candidate = `origin/${status.branch}`;
      const verify = await runGit(
        root,
        gitBinary,
        ['rev-parse', '--verify', '-q', `refs/remotes/${candidate}`],
        GIT_TIMEOUT_MS
      );
      if (verify.ok) status.upstream = candidate;
    }
    if (!status.upstream && status.remoteName) {
      block(
        'no_upstream',
        `La rama «${status.branch}» no tiene rama remota de seguimiento (ni origin/${status.branch}); no se sabe contra qué actualizar.`
      );
    }
  }

  if (status.upstream && status.headShort) {
    const counts = await runGit(
      root,
      gitBinary,
      ['rev-list', '--left-right', '--count', `HEAD...${status.upstream}`],
      GIT_TIMEOUT_MS
    );
    if (counts.ok) {
      const [aheadRaw, behindRaw] = counts.stdout.trim().split(/\s+/);
      const ahead = Number.parseInt(aheadRaw, 10);
      const behind = Number.parseInt(behindRaw, 10);
      if (Number.isFinite(ahead) && Number.isFinite(behind)) {
        status.ahead = ahead;
        status.behind = behind;
      }
    }
  }

  if (status.ahead !== null && status.behind !== null) {
    if (status.ahead > 0 && status.behind > 0) {
      block(
        'diverged',
        `Tu rama divergió del remoto (${status.ahead} commit(s) locales no publicados y ${status.behind} por bajar). Solo se permite fast-forward: resuélvelo a mano (rebase/merge) y reintenta; el actualizador no fusiona por ti.`
      );
    } else if (status.ahead > 0) {
      block(
        'ahead_only',
        `Estás ${status.ahead} commit(s) por delante del remoto y no falta nada por bajar: no hay actualización que aplicar.`
      );
    } else if (status.behind === 0) {
      block(
        'up_to_date',
        'Ya estás en la última versión conocida del remoto: no hay nada que actualizar.'
      );
    }
  }

  status.canUpdate =
    status.isGitRepo &&
    status.branch !== null &&
    status.remoteName !== null &&
    status.upstream !== null &&
    status.dirty.count === 0 &&
    status.behind !== null &&
    status.behind > 0 &&
    status.ahead === 0 &&
    status.blockers.length === 0;

  if (status.canUpdate) {
    status.declarations.push(
      `Hay ${status.behind} commit(s) nuevos en ${status.upstream}. «Actualizar ahora» hará solo git pull --ff-only tras tu confirmación; después habrá que reiniciar el servidor a mano (Ctrl+C + npm run dev).`
    );
  }
  return status;
}

let updateInProgress = false;

export async function applySelfUpdate(
  options: SelfUpdateOptions & { confirmed: boolean }
): Promise<SelfUpdateApplyResult> {
  const restart = {
    automatic: false as const,
    manualSteps: [...SELF_UPDATE_RESTART_STEPS],
    note: 'El reinicio no es automático: MINATO no se mata ni se relanza solo (podría dejarte sin servidor). Tras actualizar, reinicia a mano y recarga la página; puede tardar unos segundos en responder.',
  };

  if (!options.confirmed) {
    const status = await getSelfUpdateStatus({ ...options, fetchRemote: false });
    return {
      ok: false,
      updated: false,
      status,
      previousHeadShort: status.headShort,
      newHeadShort: status.headShort,
      commitsApplied: 0,
      changedFiles: [],
      changedFilesTruncated: false,
      dependenciesChanged: false,
      restart,
      detail:
        'Falta tu confirmación explícita: no se tocó nada. Revisa el estado y confirma «Actualizar ahora» si quieres aplicar el fast-forward.',
    };
  }

  if (updateInProgress) {
    const status = await getSelfUpdateStatus({ ...options, fetchRemote: false });
    return {
      ok: false,
      updated: false,
      status,
      previousHeadShort: status.headShort,
      newHeadShort: status.headShort,
      commitsApplied: 0,
      changedFiles: [],
      changedFilesTruncated: false,
      dependenciesChanged: false,
      restart,
      detail: 'Ya hay una actualización en curso; espera a que termine.',
    };
  }

  updateInProgress = true;
  try {
    const root = options.root ? path.resolve(options.root) : detectMinatoRoot();
    const gitBinary = options.gitBinary || 'git';
    // Re-comprobación fresca justo antes de tocar nada: el estado que
    // vio la UI pudo cambiar (archivos editados, red caída, divergencia).
    const status = await getSelfUpdateStatus({ ...options, fetchRemote: true });

    const onlyUpToDate =
      status.blockers.length > 0 &&
      status.blockers.every(
        (b) => b.code === 'up_to_date' || b.code === 'ahead_only'
      );
    if (!status.canUpdate) {
      return {
        ok: onlyUpToDate,
        updated: false,
        status,
        previousHeadShort: status.headShort,
        newHeadShort: status.headShort,
        commitsApplied: 0,
        changedFiles: [],
        changedFilesTruncated: false,
        dependenciesChanged: false,
        restart,
        detail: onlyUpToDate
          ? 'No se aplicó nada: ya estás al día (o por delante) del remoto.'
          : `Actualización bloqueada, no se tocó nada. ${status.blockers.map((b) => b.detail).join(' ')}`,
      };
    }

    const beforeFull = (
      await runGit(root, gitBinary, ['rev-parse', 'HEAD'], GIT_TIMEOUT_MS)
    ).stdout.trim();

    // Con upstream configurado basta `git pull --ff-only`; si el
    // seguimiento era solo origin/<rama> detectado, se nombra explícito
    // (rama ya validada, argumentos fijos, sin shell).
    const configuredUpstream = await runGit(
      root,
      gitBinary,
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
      GIT_TIMEOUT_MS
    );
    const pullArgs =
      configuredUpstream.ok && configuredUpstream.stdout.trim()
        ? ['pull', '--ff-only']
        : ['pull', '--ff-only', 'origin', status.branch as string];
    const pull = await runGit(root, gitBinary, pullArgs, GIT_PULL_TIMEOUT_MS);
    if (!pull.ok) {
      const fresh = await getSelfUpdateStatus({ ...options, fetchRemote: false });
      return {
        ok: false,
        updated: false,
        status: fresh,
        previousHeadShort: status.headShort,
        newHeadShort: fresh.headShort,
        commitsApplied: 0,
        changedFiles: [],
        changedFilesTruncated: false,
        dependenciesChanged: false,
        restart,
        detail: `git pull --ff-only falló y no se forzó nada: ${
          pull.timedOut
            ? `tardó más de ${GIT_PULL_TIMEOUT_MS / 1000} s y se canceló.`
            : firstLinesRedacted(pull.stderr) || 'sin detalle de git.'
        } Revisa el estado y reintenta; tus cambios locales no se descartaron.`,
      };
    }

    const afterFull = (
      await runGit(root, gitBinary, ['rev-parse', 'HEAD'], GIT_TIMEOUT_MS)
    ).stdout.trim();
    const afterShort = (
      await runGit(root, gitBinary, ['rev-parse', '--short=7', 'HEAD'], GIT_TIMEOUT_MS)
    ).stdout.trim();

    let changedFiles: string[] = [];
    let changedFilesTruncated = false;
    if (beforeFull && afterFull && beforeFull !== afterFull) {
      const diff = await runGit(
        root,
        gitBinary,
        ['diff', '--name-only', `${beforeFull}..${afterFull}`],
        GIT_TIMEOUT_MS
      );
      if (diff.ok) {
        const all = diff.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
        changedFiles = all.slice(0, SELF_UPDATE_DIRTY_LIST_LIMIT);
        changedFilesTruncated = all.length > SELF_UPDATE_DIRTY_LIST_LIMIT;
      }
    }
    const dependenciesChanged = changedFiles.some(
      (f) => f === 'package.json' || f === 'package-lock.json'
    );

    const fresh = await getSelfUpdateStatus({ ...options, fetchRemote: false });
    return {
      ok: true,
      updated: beforeFull !== afterFull,
      status: fresh,
      previousHeadShort: status.headShort,
      newHeadShort: afterShort || fresh.headShort,
      commitsApplied: status.behind ?? 0,
      changedFiles,
      changedFilesTruncated,
      dependenciesChanged,
      restart,
      detail:
        `Actualizado por fast-forward: ${status.headShort} → ${afterShort || fresh.headShort} ` +
        `(${status.behind ?? 0} commit(s)). ` +
        (dependenciesChanged
          ? 'Cambiaron las dependencias: ejecuta npm install antes de rearrancar. '
          : '') +
        'Ahora reinicia el servidor a mano (Ctrl+C + npm run dev) y recarga la página; el código nuevo no corre hasta reiniciar.',
    };
  } finally {
    updateInProgress = false;
  }
}
