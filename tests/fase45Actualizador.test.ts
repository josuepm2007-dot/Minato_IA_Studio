// Fase 45 · Actualizador en un clic: repos git temporales reales.
// Reglas probadas: estado limpio/detrás, cambios locales bloquean sin
// descartar, divergencia bloquea (solo ff), sin git/sin remote/sin red
// honesto, confirmación obligatoria y credenciales del remote redactadas.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parsePorcelainStatusZ,
  redactRemoteCredentials,
} from '../shared/selfUpdate.ts';
import {
  applySelfUpdate,
  getSelfUpdateStatus,
} from '../server/selfUpdate.ts';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function commitFile(dir: string, name: string, content: string, message: string) {
  fs.writeFileSync(path.join(dir, name), content);
  git(dir, ['add', name]);
  git(dir, ['commit', '-q', '-m', message]);
}

/** Origen bare + clon «minato» + clon «otro» que publica commits. */
function makeWorld() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase45-'));
  const origin = path.join(base, 'origin.git');
  const seed = path.join(base, 'seed');
  fs.mkdirSync(seed);
  git(seed, ['init', '-q', '-b', 'main']);
  git(seed, ['config', 'user.email', 'fase45@test.local']);
  git(seed, ['config', 'user.name', 'Fase 45']);
  commitFile(seed, 'app.txt', 'v1\n', 'v1');
  git(base, ['clone', '-q', '--bare', seed, origin]);
  const work = path.join(base, 'minato');
  git(base, ['clone', '-q', origin, work]);
  git(work, ['config', 'user.email', 'fase45@test.local']);
  git(work, ['config', 'user.name', 'Fase 45']);
  const other = path.join(base, 'otro');
  git(base, ['clone', '-q', origin, other]);
  git(other, ['config', 'user.email', 'fase45@test.local']);
  git(other, ['config', 'user.name', 'Fase 45']);
  return { base, origin, work, other };
}

describe('Fase 45 · estado: limpio, detrás y actualización ff', () => {
  it('al día declara up_to_date; detrás declara canUpdate y aplica ff con reinicio manual', async () => {
    const { work, other } = makeWorld();
    const clean = await getSelfUpdateStatus({ root: work });
    expect(clean.isGitRepo).toBe(true);
    expect(clean.branch).toBe('main');
    expect(clean.headShort).toMatch(/^[0-9a-f]{7}$/);
    expect(clean.dirty.count).toBe(0);
    expect(clean.behind).toBe(0);
    expect(clean.ahead).toBe(0);
    expect(clean.canUpdate).toBe(false);
    expect(clean.blockers.map((b) => b.code)).toContain('up_to_date');

    commitFile(other, 'app.txt', 'v2\n', 'v2');
    commitFile(other, 'package.json', '{"name":"minato-ai-studio","version":"5.2.0"}\n', 'deps');
    git(other, ['push', '-q', 'origin', 'main']);

    const behind = await getSelfUpdateStatus({ root: work });
    expect(behind.behind).toBe(2);
    expect(behind.ahead).toBe(0);
    expect(behind.canUpdate).toBe(true);
    expect(behind.blockers).toHaveLength(0);
    // Buscar no tocó el árbol: sigue en v1.
    expect(fs.readFileSync(path.join(work, 'app.txt'), 'utf8')).toBe('v1\n');

    const result = await applySelfUpdate({ root: work, confirmed: true });
    expect(result.ok).toBe(true);
    expect(result.updated).toBe(true);
    expect(result.commitsApplied).toBe(2);
    expect(result.previousHeadShort).toBe(clean.headShort);
    expect(result.newHeadShort).not.toBe(clean.headShort);
    expect(fs.readFileSync(path.join(work, 'app.txt'), 'utf8')).toBe('v2\n');
    expect(result.changedFiles).toContain('app.txt');
    expect(result.dependenciesChanged).toBe(true);
    expect(result.restart.automatic).toBe(false);
    expect(result.restart.manualSteps.join(' ')).toContain('Ctrl+C');
    expect(result.restart.manualSteps.join(' ')).toContain('npm run dev');
    expect(result.restart.manualSteps.join(' ')).toContain('npm install');
  });

  it('sin confirmación no se toca nada aunque haya actualización', async () => {
    const { work, other } = makeWorld();
    commitFile(other, 'app.txt', 'v2\n', 'v2');
    git(other, ['push', '-q', 'origin', 'main']);
    const before = git(work, ['rev-parse', 'HEAD']);
    const result = await applySelfUpdate({ root: work, confirmed: false });
    expect(result.ok).toBe(false);
    expect(result.updated).toBe(false);
    expect(result.detail).toContain('confirmación explícita');
    expect(git(work, ['rev-parse', 'HEAD'])).toBe(before);
    expect(fs.readFileSync(path.join(work, 'app.txt'), 'utf8')).toBe('v1\n');
  });
});

describe('Fase 45 · bloqueos que protegen el trabajo local', () => {
  it('cambios locales (modificado + sin seguimiento) bloquean y no se descartan', async () => {
    const { work, other } = makeWorld();
    commitFile(other, 'app.txt', 'v2\n', 'v2');
    git(other, ['push', '-q', 'origin', 'main']);
    fs.writeFileSync(path.join(work, 'app.txt'), 'mi cambio local\n');
    fs.writeFileSync(path.join(work, 'nuevo.txt'), 'sin seguimiento\n');

    const status = await getSelfUpdateStatus({ root: work });
    expect(status.behind).toBe(1);
    expect(status.dirty.count).toBe(2);
    expect(status.dirty.files.map((f) => f.path).sort()).toEqual(['app.txt', 'nuevo.txt']);
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('dirty_worktree');

    const before = git(work, ['rev-parse', 'HEAD']);
    const result = await applySelfUpdate({ root: work, confirmed: true });
    expect(result.ok).toBe(false);
    expect(result.updated).toBe(false);
    expect(result.detail).toContain('bloqueada');
    // Nada se descartó ni se hizo pull encima.
    expect(git(work, ['rev-parse', 'HEAD'])).toBe(before);
    expect(fs.readFileSync(path.join(work, 'app.txt'), 'utf8')).toBe('mi cambio local\n');
    expect(fs.readFileSync(path.join(work, 'nuevo.txt'), 'utf8')).toBe('sin seguimiento\n');
  });

  it('divergencia bloquea: solo fast-forward, sin merge automático', async () => {
    const { work, other } = makeWorld();
    commitFile(work, 'local.txt', 'local\n', 'commit local');
    commitFile(other, 'remoto.txt', 'remoto\n', 'commit remoto');
    git(other, ['push', '-q', 'origin', 'main']);

    const status = await getSelfUpdateStatus({ root: work });
    expect(status.ahead).toBe(1);
    expect(status.behind).toBe(1);
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('diverged');

    const before = git(work, ['rev-parse', 'HEAD']);
    const result = await applySelfUpdate({ root: work, confirmed: true });
    expect(result.ok).toBe(false);
    expect(git(work, ['rev-parse', 'HEAD'])).toBe(before);
    expect(fs.existsSync(path.join(work, 'remoto.txt'))).toBe(false);
  });

  it('solo por delante: ahead_only, nada que aplicar', async () => {
    const { work } = makeWorld();
    commitFile(work, 'local.txt', 'local\n', 'commit local');
    const status = await getSelfUpdateStatus({ root: work });
    expect(status.ahead).toBe(1);
    expect(status.behind).toBe(0);
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('ahead_only');
  });
});

describe('Fase 45 · estados honestos sin git / sin remote / sin red', () => {
  it('carpeta que no es clon git: not_git_repo', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase45-nogit-'));
    const status = await getSelfUpdateStatus({ root: dir });
    expect(status.gitAvailable).toBe(true);
    expect(status.isGitRepo).toBe(false);
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('not_git_repo');
  });

  it('sin binario git: git_unavailable', async () => {
    const { work } = makeWorld();
    const status = await getSelfUpdateStatus({
      root: work,
      gitBinary: 'git-que-no-existe-fase45',
    });
    expect(status.gitAvailable).toBe(false);
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('git_unavailable');
  });

  it('repo sin remote origin: no_remote', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase45-noremote-'));
    git(dir, ['init', '-q', '-b', 'main']);
    git(dir, ['config', 'user.email', 'fase45@test.local']);
    git(dir, ['config', 'user.name', 'Fase 45']);
    commitFile(dir, 'app.txt', 'v1\n', 'v1');
    const status = await getSelfUpdateStatus({ root: dir });
    expect(status.isGitRepo).toBe(true);
    expect(status.remoteName).toBeNull();
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('no_remote');
  });

  it('remote inalcanzable: fetch_failed honesto y no actualiza', async () => {
    const { work } = makeWorld();
    git(work, ['remote', 'set-url', 'origin', '/no/existe/fase45-origin.git']);
    const status = await getSelfUpdateStatus({ root: work });
    expect(status.fetch.attempted).toBe(true);
    expect(status.fetch.ok).toBe(false);
    expect(status.canUpdate).toBe(false);
    expect(status.blockers.map((b) => b.code)).toContain('fetch_failed');
  });

  it('credenciales del remote jamás se exponen', async () => {
    const { work } = makeWorld();
    git(work, [
      'remote',
      'set-url',
      'origin',
      'https://josue:secreto-fase45@github.com/owner/Minato_IA_Studio.git',
    ]);
    const status = await getSelfUpdateStatus({ root: work, fetchRemote: false });
    expect(status.remoteUrlRedacted).toBe(
      'https://***@github.com/owner/Minato_IA_Studio.git'
    );
    expect(JSON.stringify(status)).not.toContain('secreto-fase45');
    expect(redactRemoteCredentials('fatal: https://u:p@host/x.git')).toBe(
      'fatal: https://***@host/x.git'
    );
    expect(redactRemoteCredentials('git@github.com:owner/repo.git')).toBe(
      'git@github.com:owner/repo.git'
    );
  });

  it('parseo porcelain -z con rename consume la ruta origen', () => {
    const files = parsePorcelainStatusZ(' M app.txt\0?? nuevo.txt\0R  destino.txt\0origen.txt\0');
    expect(files.map((f) => `${f.kind}:${f.path}`)).toEqual([
      'modified:app.txt',
      'untracked:nuevo.txt',
      'renamed:destino.txt',
    ]);
  });
});

describe('Fase 45 · conexión servidor/UI', () => {
  it('rutas autenticadas+admin, confirmación en el cuerpo, ff-only sin comandos destructivos', () => {
    const root = path.resolve(__dirname, '..');
    const intelligence = fs.readFileSync(
      path.join(root, 'server/routes/intelligence.ts'),
      'utf8'
    );
    expect(intelligence).toContain("router.get('/update/status', requireAdminAccess");
    expect(intelligence).toContain("router.post('/update/apply', requireAdminAccess");
    expect(intelligence).toContain('confirm');

    const inventory = fs.readFileSync(path.join(root, 'docs/ROUTE-INVENTORY.md'), 'utf8');
    expect(inventory).toContain('/api/intelligence/update/status');
    expect(inventory).toContain('/api/intelligence/update/apply');
    expect(inventory).toContain('409');

    const engine = fs.readFileSync(path.join(root, 'server/selfUpdate.ts'), 'utf8');
    expect(engine).toContain("'pull', '--ff-only'");
    expect(engine).toContain('execFile');
    // Ningún comando destructivo como argumento de git.
    expect(engine).not.toContain("'reset'");
    expect(engine).not.toContain("'stash'");
    expect(engine).not.toContain("'checkout'");
    expect(engine).not.toContain('shell:');

    const panel = fs.readFileSync(
      path.join(root, 'src/components/SelfUpdatePanel.tsx'),
      'utf8'
    );
    expect(panel).toContain('Buscar actualizaciones');
    expect(panel).toContain('Actualizar ahora');
    expect(panel).toContain('Sí, actualizar MINATO ahora');
    expect(panel).toContain('Cancelar (no tocar nada)');
    expect(panel).toContain('git pull --ff-only');
    expect(panel).toContain('/api/intelligence/update/status');
    expect(panel).toContain('/api/intelligence/update/apply');

    const tab = fs.readFileSync(
      path.join(root, 'src/components/SystemIntelligenceTab.tsx'),
      'utf8'
    );
    expect(tab).toContain('<SelfUpdatePanel />');
  });
});
