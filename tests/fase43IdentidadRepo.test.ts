// Fase 43 · Identidad de repo real: remote Git normalizado comparte
// repo_scope entre clones; migración de alcances por ruta.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  migrateRepoScope,
  normalizeGitRemote,
  repoScopeForProject,
  resolveRepoIdentity,
} from '../server/engineering/repoIdentity.ts';
import { repoScopeMatches } from '../server/engineering/provenance.ts';

function makeClone(remoteUrl?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase43-'));
  if (remoteUrl) {
    fs.mkdirSync(path.join(dir, '.git'));
    fs.writeFileSync(
      path.join(dir, '.git', 'config'),
      `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${remoteUrl}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`
    );
  }
  return dir;
}

describe('Fase 43 · identidad de repo real', () => {
  it('normaliza https, ssh y scp a la misma identidad', () => {
    const expected = 'git:github.com/josuepm2007-dot/minato_ia_studio';
    expect(normalizeGitRemote('https://github.com/josuepm2007-dot/Minato_IA_Studio.git')).toBe(expected);
    expect(normalizeGitRemote('git@github.com:josuepm2007-dot/Minato_IA_Studio.git')).toBe(expected);
    expect(normalizeGitRemote('ssh://git@github.com/josuepm2007-dot/Minato_IA_Studio')).toBe(expected);
    expect(normalizeGitRemote('https://usuario:secreto@github.com/josuepm2007-dot/Minato_IA_Studio.git')).toBe(expected);
  });

  it('rutas locales y file:// no son identidad compartida', () => {
    expect(normalizeGitRemote('/home/josue/proyecto')).toBeNull();
    expect(normalizeGitRemote('file:///home/josue/proyecto')).toBeNull();
    expect(normalizeGitRemote('')).toBeNull();
  });

  it('dos clones del mismo repo comparten alcance; otro repo no', () => {
    const cloneA = makeClone('https://github.com/josuepm2007-dot/Minato_IA_Studio.git');
    const cloneB = makeClone('git@github.com:josuepm2007-dot/Minato_IA_Studio.git');
    const other = makeClone('https://github.com/josuepm2007-dot/Otro_Repo.git');
    const scope = repoScopeForProject(cloneA);
    expect(scope).toEqual({ kind: 'repo', repoId: 'git:github.com/josuepm2007-dot/minato_ia_studio' });
    expect(repoScopeMatches(scope, resolveRepoIdentity(cloneB).aliases)).toBe(true);
    expect(repoScopeMatches(scope, resolveRepoIdentity(other).aliases)).toBe(false);
    expect(repoScopeMatches(scope, null)).toBe(false);
  });

  it('alcance viejo por ruta sigue aplicando en su clon y migra a identidad Git', () => {
    const clone = makeClone('https://github.com/josuepm2007-dot/Minato_IA_Studio.git');
    const legacy = { kind: 'repo' as const, repoId: clone };
    expect(repoScopeMatches(legacy, resolveRepoIdentity(clone).aliases)).toBe(true);
    expect(migrateRepoScope(legacy)).toEqual({
      kind: 'repo',
      repoId: 'git:github.com/josuepm2007-dot/minato_ia_studio',
    });
  });

  it('sin remote se conserva la ruta; ruta inexistente no se promueve', () => {
    const plain = makeClone();
    expect(repoScopeForProject(plain)).toEqual({ kind: 'repo', repoId: plain });
    const gone = { kind: 'repo' as const, repoId: '/no/existe/este/clon' };
    expect(migrateRepoScope(gone)).toEqual(gone);
    expect(migrateRepoScope({ kind: 'global' })).toEqual({ kind: 'global' });
  });
});
