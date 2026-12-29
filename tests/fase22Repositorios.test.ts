// Fase 22 · Repositorios (módulo 10 de 17): token solo a su proveedor/host,
// sensibles sin importar mayúsculas, reimportar con respaldo, comparar,
// licencia clara, importar como nuevo, traer un archivo, favoritos/historial.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

const fetchCalls: Array<{ url: string; headers: Record<string, string> }> = [];
let fetchResponder: (url: string) => Response = () =>
  new Response(JSON.stringify({ items: [] }), { status: 200 });

vi.mock('../server/netGuard.ts', () => ({
  assertSafeOutboundUrl: async (url: string) => url,
  safeFetch: async (url: string, init?: { headers?: Record<string, string> }) => {
    fetchCalls.push({ url, headers: init?.headers || {} });
    return fetchResponder(url);
  },
}));

import {
  isRateLimitResponse,
  licenseNotice,
  parseRepoReference,
  searchGitHubRepos,
  searchGitLabProjects,
  tokenForPlatform,
} from '../server/capabilities/repoResearch';
import { isSensitiveFilename } from '../server/workspace/foundation';
import { compareRepoZipWithDir, prepareImportDest } from '../server/repos';
import {
  licenseNoticeText,
  listRepoFavorites,
  listRepoHistory,
  recordRepoHistory,
  toggleRepoFavorite,
} from '../src/utils/repoLibrary';

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => { storage.set(k, v); },
  removeItem: (k: string) => { storage.delete(k); },
  clear: () => storage.clear(),
});

beforeEach(() => {
  fetchCalls.length = 0;
  fetchResponder = () => new Response(JSON.stringify({ items: [] }), { status: 200 });
  localStorage.clear();
});

describe('Fase 22 · token solo a su proveedor y host exacto', () => {
  it('tokenForPlatform no cruza proveedores ni hosts', () => {
    const gh = { token: 'tok', platform: 'github' as const };
    expect(tokenForPlatform(gh, 'github')).toBe('tok');
    expect(tokenForPlatform(gh, 'gitlab', 'gitlab.com')).toBeUndefined();
    const gl = { token: 'tok', platform: 'gitlab' as const, host: 'gitlab.example.com' };
    expect(tokenForPlatform(gl, 'gitlab', 'gitlab.example.com')).toBe('tok');
    expect(tokenForPlatform(gl, 'gitlab', 'gitlab.com')).toBeUndefined();
    expect(tokenForPlatform(gl, 'github')).toBeUndefined();
    expect(tokenForPlatform({ token: 'tok' }, 'github')).toBeUndefined();
  });

  it('buscar en todas no manda el token de GitHub a GitLab', async () => {
    fetchResponder = (url) =>
      url.includes('gitlab')
        ? new Response(JSON.stringify([]), { status: 200 })
        : new Response(JSON.stringify({ items: [] }), { status: 200 });
    const auth = { token: 'secreto-gh', platform: 'github' as const };
    await searchGitHubRepos('vite', { auth });
    await searchGitLabProjects('vite', { auth });
    const ghCall = fetchCalls.find((c) => c.url.includes('api.github.com'));
    const glCall = fetchCalls.find((c) => c.url.includes('gitlab.com'));
    expect(ghCall?.headers.Authorization).toBe('Bearer secreto-gh');
    expect(glCall?.headers.Authorization).toBeUndefined();
  });

  it('host que solo contiene gitlab no se acepta como GitLab', () => {
    expect(parseRepoReference('https://evilgitlab.com/a/b')).toBeNull();
    expect(parseRepoReference('https://gitlab.com/a/b')?.platform).toBe('gitlab');
    expect(parseRepoReference('https://gitlab.example.com/a/b')?.host).toBe('gitlab.example.com');
  });

  it('rate limit se distingue de no encontrado', async () => {
    expect(isRateLimitResponse(429)).toBe(true);
    expect(isRateLimitResponse(403, 'API rate limit exceeded')).toBe(true);
    expect(isRateLimitResponse(403, 'forbidden')).toBe(false);
    expect(isRateLimitResponse(404, 'not found')).toBe(false);
    fetchResponder = () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403 });
    await expect(
      searchGitHubRepos('vite', { throwOnRateLimit: true })
    ).rejects.toThrow(/rate limit/i);
    await expect(searchGitHubRepos('vite')).resolves.toEqual([]);
  });
});

describe('Fase 22 · sensibles y licencia', () => {
  it('sensibles sin importar mayúsculas', () => {
    for (const name of ['.ENV', '.Env.Local', 'ID_RSA', 'Id_Ed25519', '.NPMRC', '.npmrc', 'service-account.json', 'Service-Account-prod.json', 'CLAVE.PEM', '.netrc']) {
      expect(isSensitiveFilename(name), name).toBe(true);
    }
    expect(isSensitiveFilename('.env.example')).toBe(false);
    expect(isSensitiveFilename('index.ts')).toBe(false);
  });

  it('aviso de licencia en simple', () => {
    expect(licenseNotice('MIT').kind).toBe('permissive');
    expect(licenseNotice('Apache-2.0').message).toMatch(/puedes usarlo/i);
    expect(licenseNotice('GPL-3.0').kind).toBe('copyleft');
    expect(licenseNotice('').kind).toBe('none');
    expect(licenseNotice('NOASSERTION').message).toMatch(/no copies/i);
    expect(licenseNoticeText('MIT')).toBe(licenseNotice('MIT').message);
  });
});

describe('Fase 22 · comparar, respaldo e importar como nuevo', () => {
  async function makeZip(files: Record<string, string>): Promise<Buffer> {
    const zip = new JSZip();
    for (const [name, content] of Object.entries(files)) {
      zip.file(`repo-main/${name}`, content);
    }
    return zip.generateAsync({ type: 'nodebuffer' });
  }

  it('comparar lista nuevos, cambiados, iguales, que salen y sensibles', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase22-'));
    fs.writeFileSync(path.join(dir, 'igual.ts'), 'mismo');
    fs.writeFileSync(path.join(dir, 'cambia.ts'), 'viejo');
    fs.writeFileSync(path.join(dir, 'sale.ts'), 'se va');
    const buf = await makeZip({
      'igual.ts': 'mismo',
      'cambia.ts': 'nuevo',
      'nuevo.ts': 'hola',
      '.ENV': 'SECRETO=1',
    });
    const cmp = await compareRepoZipWithDir(buf, dir);
    expect(cmp.destExists).toBe(true);
    expect(cmp.added).toEqual(['nuevo.ts']);
    expect(cmp.changed).toEqual(['cambia.ts']);
    expect(cmp.unchangedCount).toBe(1);
    expect(cmp.removedIfReimport).toEqual(['sale.ts']);
    expect(cmp.sensitiveSkipped).toEqual(['.ENV']);
  });

  it('reimportar respalda completo y limpia la mezcla', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase22-'));
    const dest = path.join(base, 'mi-repo');
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'viejo.ts'), 'viejo');
    const prepared = prepareImportDest(base, 'mi-repo', false);
    expect(prepared.overwrittenCount).toBe(1);
    expect(prepared.backupPath).toBeTruthy();
    expect(fs.readFileSync(path.join(prepared.backupPath!, 'viejo.ts'), 'utf-8')).toBe('viejo');
    expect(fs.readdirSync(prepared.destRoot)).toEqual([]);
  });

  it('importar como nuevo usa slug único sin pisar', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase22-'));
    const dest = path.join(base, 'mi-repo');
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'activo.ts'), 'no tocar');
    const prepared = prepareImportDest(base, 'mi-repo', true);
    expect(prepared.finalSlug).toBe('mi-repo-2');
    expect(fs.readFileSync(path.join(dest, 'activo.ts'), 'utf-8')).toBe('no tocar');
  });
});

describe('Fase 22 · favoritos e historial', () => {
  it('favorito alterna y el historial no duplica', () => {
    const entry = { platform: 'github', fullName: 'a/b', url: 'https://github.com/a/b', license: 'MIT' };
    toggleRepoFavorite(entry);
    expect(listRepoFavorites()).toHaveLength(1);
    toggleRepoFavorite(entry);
    expect(listRepoFavorites()).toHaveLength(0);
    recordRepoHistory(entry);
    recordRepoHistory(entry);
    expect(listRepoHistory()).toHaveLength(1);
  });

  it('UI: comparar, como nuevo, traer archivo, token por proveedor y seguridad honesta', () => {
    const ui = fs.readFileSync(path.join(process.cwd(), 'src/components/ReposTab.tsx'), 'utf-8');
    for (const marker of [
      'Comparar antes de importar',
      'Importar como proyecto nuevo',
      'Traer al proyecto',
      'Token de GitHub',
      'Favoritos',
      'Revisados hace poco',
      'sin historial Git ni pull',
      'seguridad no verificada',
    ]) {
      expect(ui, marker).toContain(marker);
    }
    const routes = fs.readFileSync(path.join(process.cwd(), 'server/routes/repos.ts'), 'utf-8');
    expect(routes).toContain("router.post('/compare'");
    expect(routes).toContain("router.post('/fetch-file'");
    expect(routes).toContain('repo_fetch_file');
  });
});
