// Fase 22 · Repositorios: favoritos e historial local + aviso de licencia.
export interface RepoLibraryEntry {
  platform: string;
  fullName: string;
  url: string;
  license?: string;
  at: string;
}

const FAVORITES_KEY = 'minato-repo-favorites';
const HISTORY_KEY = 'minato-repo-history';
export const REPO_HISTORY_MAX = 30;

function readList(key: string): RepoLibraryEntry[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as RepoLibraryEntry[]) : [];
    return Array.isArray(parsed) ? parsed.filter((e) => e && e.fullName) : [];
  } catch {
    return [];
  }
}

function writeList(key: string, list: RepoLibraryEntry[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* almacenamiento no disponible */
  }
}

export function listRepoFavorites(): RepoLibraryEntry[] {
  return readList(FAVORITES_KEY);
}

export function listRepoHistory(): RepoLibraryEntry[] {
  return readList(HISTORY_KEY);
}

export function isRepoFavorite(platform: string, fullName: string): boolean {
  return listRepoFavorites().some(
    (e) => e.platform === platform && e.fullName === fullName
  );
}

export function toggleRepoFavorite(entry: Omit<RepoLibraryEntry, 'at'>): RepoLibraryEntry[] {
  const current = listRepoFavorites();
  const exists = current.some(
    (e) => e.platform === entry.platform && e.fullName === entry.fullName
  );
  const next = exists
    ? current.filter((e) => !(e.platform === entry.platform && e.fullName === entry.fullName))
    : [{ ...entry, at: new Date().toISOString() }, ...current].slice(0, REPO_HISTORY_MAX);
  writeList(FAVORITES_KEY, next);
  return next;
}

export function recordRepoHistory(entry: Omit<RepoLibraryEntry, 'at'>): RepoLibraryEntry[] {
  const next = [
    { ...entry, at: new Date().toISOString() },
    ...listRepoHistory().filter(
      (e) => !(e.platform === entry.platform && e.fullName === entry.fullName)
    ),
  ].slice(0, REPO_HISTORY_MAX);
  writeList(HISTORY_KEY, next);
  return next;
}

/** Mismo criterio que el servidor (licenseNotice en repoResearch). */
export function licenseNoticeText(license?: string | null): string {
  const lic = String(license || '').trim();
  if (!lic || /^(noassertion|none|no especificada|n\/d)$/i.test(lic)) {
    return 'Sin licencia declarada: no copies su código; solo puedes mirarlo.';
  }
  if (/agpl|gpl|lgpl|mpl|epl|copyleft/i.test(lic)) {
    return `Licencia copyleft (${lic}): si usas su código, tu proyecto puede tener que abrirse con la misma licencia. Revísala antes de importar.`;
  }
  if (/mit|apache|bsd|isc|unlicense|cc0|zlib/i.test(lic)) {
    return `Licencia permisiva (${lic}): puedes usarlo conservando el aviso de copyright.`;
  }
  return `Licencia ${lic}: revísala antes de copiar código.`;
}
