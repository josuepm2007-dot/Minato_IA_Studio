import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Globe,
  Loader2,
  Network,
  Package,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  History,
  Download,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import type {
  OpenSourceEvaluationReport,
  PackageRegistryReport,
  RepoInspectionReport,
  RepoPlatform,
  RepoSearchResult,
  RepoSource,
} from '../types';
import {
  apiFetch,
  readJsonResponse,
  requestServerApproval,
} from '../utils/http';
import { MarkdownView } from './MarkdownView';
import {
  isRepoFavorite,
  licenseNoticeText,
  listRepoFavorites,
  listRepoHistory,
  recordRepoHistory,
  toggleRepoFavorite,
  type RepoLibraryEntry,
} from '../utils/repoLibrary';

interface RepoComparison {
  destExists: boolean;
  totalIncoming: number;
  added: string[];
  changed: string[];
  unchangedCount: number;
  removedIfReimport: string[];
  sensitiveSkipped: string[];
  truncatedLists: boolean;
  branch: string;
  license?: string;
  licenseNotice: { kind: string; message: string };
  snapshotNote: string;
}

function safeExternalUrl(raw?: string): string {
  return raw && /^https?:\/\//i.test(raw.trim()) ? raw.trim() : '';
}

interface ReposTabProps {
  repos: RepoSource[];
  activeProjectPath: string;
  onRefreshRepos: () => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onOpenInWorkspace: () => void;
  onAnalyzeInGlobalChat: (repo: RepoSource, summaryText: string) => void;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onAlert: (title: string, message: string) => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

export function ReposTab({
  repos,
  activeProjectPath,
  onRefreshRepos,
  onRefreshWorkspace,
  onOpenInWorkspace,
  onAnalyzeInGlobalChat,
  onConfirm,
  onAlert,
  onStatusMessage,
}: ReposTabProps) {
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [name, setName] = useState('');
  const [importing, setImporting] = useState(false);
  const [diagnosingPath, setDiagnosingPath] = useState('');
  const [diagnosisOutput, setDiagnosisOutput] = useState<{
    repoName: string;
    report: string;
  } | null>(null);
  const [asNew, setAsNew] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [comparison, setComparison] = useState<RepoComparison | null>(null);
  const [tokenPlatform, setTokenPlatform] = useState<'github' | 'gitlab'>('github');
  const [favorites, setFavorites] = useState<RepoLibraryEntry[]>(() => listRepoFavorites());
  const [history, setHistory] = useState<RepoLibraryEntry[]>(() => listRepoHistory());
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);
  const authPayload = () => ({
    authToken: transientToken.trim() || undefined,
    tokenPlatform: transientToken.trim() ? tokenPlatform : undefined,
  });

  // Universal Repo & Ecosystem Research state
  const [ecoQuery, setEcoQuery] = useState('');
  const [ecoPlatform, setEcoPlatform] = useState<
    'all' | 'github' | 'gitlab' | 'sourcegraph' | 'npm' | 'pypi'
  >('all');
  const [transientToken, setTransientToken] = useState('');
  const [ecoSearching, setEcoSearching] = useState(false);
  const [ecoResults, setEcoResults] = useState<RepoSearchResult[]>([]);
  const [ecoPackages, setEcoPackages] = useState<PackageRegistryReport[]>([]);
  const [ecoCodeMatches, setEcoCodeMatches] = useState<
    Array<{ repository: string; filePath: string; url: string; preview: string }>
  >([]);
  const [inspectTarget, setInspectTarget] = useState('');
  const [inspectingEco, setInspectingEco] = useState(false);
  const [inspectedRepo, setInspectedRepo] =
    useState<RepoInspectionReport | null>(null);
  const [inspectedPkg, setInspectedPkg] =
    useState<PackageRegistryReport | null>(null);
  const [remoteFilePath, setRemoteFilePath] = useState('package.json');
  const [readingRemoteFile, setReadingRemoteFile] = useState(false);
  const [remoteFileOutput, setRemoteFileOutput] = useState<{
    path: string;
    content: string;
  } | null>(null);
  const [evaluatingEco, setEvaluatingEco] = useState(false);
  const [evaluationReport, setEvaluationReport] =
    useState<OpenSourceEvaluationReport | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      await onAlert('Repositorios', 'Ingresa la URL HTTPS del repositorio en GitHub.');
      return;
    }
    const ok = await onConfirm(
      'Importar repositorio desde GitHub',
      `Se descargará la foto ZIP de:\n${cleanUrl}\n\nEs una foto de la rama: sin historial Git y sin pull. No se ejecutará ningún script automático (postinstall/build).${
        comparison?.destExists && !asNew
          ? `\n\nLa carpeta destino ya existe: se hará respaldo completo antes y se sobrescribirán ${comparison.changed.length} archivo(s) cambiados; ${comparison.removedIfReimport.length} dejarían de estar.`
          : ''
      }${comparison ? `\n\n${comparison.licenseNotice.message}` : ''}\n\n¿Continuar?`,
      comparison?.destExists && !asNew ? 'warning' : 'info'
    );
    if (!ok) return;

    setImporting(true);
    onStatusMessage('Descargando e inspeccionando repositorio en sandbox...');
    try {
      const approvalToken = await requestServerApproval('repo_import', {
        url: cleanUrl,
        branch: branch.trim(),
      });
      const res = await apiFetch('/api/repos/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cleanUrl,
          branch: branch.trim() || undefined,
          name: name.trim() || undefined,
          asNew,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ repo: RepoSource; backupPath?: string; sensitiveSkipped?: string[] }>(
        res,
        'No se pudo importar el repositorio.'
      );
      setUrl('');
      setBranch('');
      setName('');
      await onRefreshRepos();
      await onRefreshWorkspace();
      onStatusMessage(
        `Repositorio importado${asNew ? ' como proyecto nuevo (el activo no cambió)' : ' y activado'}: ${data.repo.name} (${data.repo.fileCount} archivos)${data.backupPath ? ' · respaldo previo guardado' : ''}${data.sensitiveSkipped?.length ? ` · ${data.sensitiveSkipped.length} sensible(s) omitido(s)` : ''}`
      );
      setComparison(null);
    } catch (err: unknown) {
      await onAlert(
        'Importar repositorio',
        err instanceof Error ? err.message : String(err)
      );
      onStatusMessage('Error importando repositorio');
    } finally {
      setImporting(false);
    }
  };

  const handleActivate = async (repo: RepoSource) => {
    try {
      const res = await apiFetch('/api/repos/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: repo.localPath }),
      });
      await readJsonResponse(res, 'No se pudo activar el proyecto.');
      await onRefreshWorkspace();
      await onRefreshRepos();
      onStatusMessage(`Proyecto activo: ${repo.name}`);
      onOpenInWorkspace();
    } catch (err: unknown) {
      await onAlert('Repositorios', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDiagnose = async (repo: RepoSource) => {
    setDiagnosingPath(repo.localPath);
    try {
      const res = await apiFetch('/api/repos/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: repo.localPath }),
      });
      const data = await readJsonResponse<{
        report: { checked_files: number; issues: Array<{ file: string; line: number; message: string }> };
        securityNote?: string;
      }>(res, 'Error ejecutando diagnóstico estático.');
      const issues = data.report?.issues || [];
      setDiagnosisOutput({
        repoName: repo.name,
        report: [
          data.securityNote || '',
          issues.length === 0
            ? 'Sin hallazgos en los archivos revisados (no significa limpio en todo el proyecto).'
            : issues.map((i) => `${i.file}:${i.line} ${i.message}`).join('\n'),
        ].filter(Boolean).join('\n\n'),
      });
    } catch (err: unknown) {
      await onAlert('Diagnóstico', err instanceof Error ? err.message : String(err));
    } finally {
      setDiagnosingPath('');
    }
  };

  const handleDeleteRecord = async (repo: RepoSource) => {
    if (repo.sourceType === 'local') return;
    const ok = await onConfirm(
      'Quitar registro de repositorio',
      `¿Quitar "${repo.name}" de la lista de repositorios importados? (Los archivos en el sandbox se conservan).`,
      'warning'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(`/api/repos/${encodeURIComponent(repo.id)}`, {
        method: 'DELETE',
      });
      await readJsonResponse(res, 'No se pudo quitar el registro.');
      await onRefreshRepos();
    } catch (err: unknown) {
      await onAlert('Repositorios', err instanceof Error ? err.message : String(err));
    }
  };

  const handleEcoSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = ecoQuery.trim();
    if (!q) return;
    setEcoSearching(true);
    onStatusMessage(`Investigando "${q}" en ${ecoPlatform}...`);
    try {
      const res = await apiFetch('/api/repos/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          platform: ecoPlatform,
          ...authPayload(),
        }),
      });
      const data = await readJsonResponse<{
        results?: RepoSearchResult[];
        warnings?: string[];
        packages?: PackageRegistryReport[];
        codeMatches?: Array<{
          repository: string;
          filePath: string;
          url: string;
          preview: string;
        }>;
      }>(res, 'Error buscando en repositorios.');
      setSearchWarnings(data.warnings || []);
      setEcoResults(data.results || []);
      setEcoPackages(data.packages || []);
      setEcoCodeMatches(data.codeMatches || []);
      onStatusMessage(
        `${(data.results || []).length} repos, ${(data.packages || []).length} paquetes encontrados`
      );
    } catch (err: unknown) {
      await onAlert(
        'Investigación de repositorios',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setEcoSearching(false);
    }
  };

  const handleEcoInspect = async (
    targetValue: string,
    platformHint?: RepoPlatform
  ) => {
    const clean = targetValue.trim();
    if (!clean) return;
    setInspectTarget(clean);
    setInspectingEco(true);
    setRemoteFileOutput(null);
    onStatusMessage(`Inspeccionando "${clean}"...`);
    try {
      const res = await apiFetch('/api/repos/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: clean,
          platform:
            platformHint === 'sourcegraph' ? 'github' : platformHint,
          ...authPayload(),
        }),
      });
      const data = await readJsonResponse<{
        kind?: 'repo' | 'package';
        report?: RepoInspectionReport;
        package?: PackageRegistryReport;
      }>(res, 'No se pudo inspeccionar el objetivo.');
      if (data.kind === 'package' && data.package) {
        setInspectedPkg(data.package);
        setInspectedRepo(null);
      } else if (data.report) {
        setInspectedRepo(data.report);
        setInspectedPkg(null);
        setHistory(recordRepoHistory({
          platform: data.report.platform,
          fullName: data.report.fullName,
          url: data.report.url,
          license: data.report.license,
        }));
      }
      onStatusMessage(`Inspección completada: ${clean}`);
    } catch (err: unknown) {
      await onAlert(
        'Inspección remota',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setInspectingEco(false);
    }
  };

  const handleReadRemoteFile = async () => {
    const target = inspectedRepo?.fullName || inspectTarget.trim();
    const filePath = remoteFilePath.trim();
    if (!target || !filePath) return;
    setReadingRemoteFile(true);
    try {
      const res = await apiFetch('/api/repos/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          filePath,
          platform: inspectedRepo?.platform === 'gitlab' ? 'gitlab' : 'github',
          ...authPayload(),
        }),
      });
      const data = await readJsonResponse<{ path?: string; content?: string }>(
        res,
        'No se pudo leer el archivo remoto.'
      );
      setRemoteFileOutput({
        path: data.path || filePath,
        content: data.content || '',
      });
    } catch (err: unknown) {
      await onAlert(
        'Lectura de archivo remoto',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setReadingRemoteFile(false);
    }
  };

  const handleEvaluateTarget = async (targetValue: string) => {
    const clean = targetValue.trim();
    if (!clean) return;
    setEvaluatingEco(true);
    onStatusMessage(`Evaluando compatibilidad e integración de "${clean}"...`);
    try {
      const res = await apiFetch('/api/repos/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: clean,
          projectPath: activeProjectPath || undefined,
          ...authPayload(),
        }),
      });
      const data = await readJsonResponse<{
        evaluation?: OpenSourceEvaluationReport;
      }>(res, 'No se pudo evaluar el paquete o repositorio.');
      if (data.evaluation) {
        setEvaluationReport(data.evaluation);
        onStatusMessage(`Evaluación lista: ${clean}`);
      }
    } catch (err: unknown) {
      await onAlert(
        'Evaluación open-source',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setEvaluatingEco(false);
    }
  };

  const handleCompare = async () => {
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      await onAlert('Repositorios', 'Ingresa la URL HTTPS del repositorio en GitHub.');
      return;
    }
    setComparing(true);
    try {
      const res = await apiFetch('/api/repos/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl, branch: branch.trim() || undefined, name: name.trim() || undefined }),
      });
      const data = await readJsonResponse<{ comparison: RepoComparison }>(res, 'No se pudo comparar.');
      setComparison(data.comparison);
    } catch (err: unknown) {
      await onAlert('Comparar antes de importar', err instanceof Error ? err.message : String(err));
    } finally {
      setComparing(false);
    }
  };

  const handleFetchFileToProject = async () => {
    const target = inspectedRepo?.fullName || inspectTarget.trim();
    const filePath = remoteFilePath.trim();
    if (!target || !filePath) return;
    const ok = await onConfirm(
      'Traer archivo al proyecto activo',
      `Se traerá solo «${filePath}» de ${target} al proyecto activo, sin importar todo el repositorio. Si ya existe, se guarda respaldo antes de sobrescribir.`,
      'info'
    );
    if (!ok) return;
    try {
      const approvalToken = await requestServerApproval('repo_fetch_file', { target, filePath, destPath: filePath });
      const res = await apiFetch('/api/repos/fetch-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          filePath,
          destPath: filePath,
          platform: inspectedRepo?.platform === 'gitlab' ? 'gitlab' : 'github',
          ...authPayload(),
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ destPath: string; backup?: string }>(res, 'No se pudo traer el archivo.');
      await onRefreshWorkspace();
      onStatusMessage(`Archivo traído al proyecto: ${data.destPath}${data.backup ? ' (respaldo del anterior guardado)' : ''}`);
    } catch (err: unknown) {
      await onAlert('Traer archivo', err instanceof Error ? err.message : String(err));
    }
  };

  const toggleFavorite = (entry: Omit<RepoLibraryEntry, 'at'>) => {
    setFavorites(toggleRepoFavorite(entry));
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3">
        <div className="flex items-center gap-2.5">
          <FolderGit2 size={16} className="text-amber-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Gestión de Repositorios y Código Fuente
            </h2>
            <p className="text-[12px] text-slate-400">
              Importación estática desde GitHub HTTPS sin ejecución automática de scripts
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11.5px] text-emerald-300">
          <ShieldCheck size={13} />
          Sandbox aislado · Sin scripts automáticos
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Universal Software & Repository Research */}
          <section className="surface-panel space-y-4 rounded-xl border p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-100">
                <Globe size={15} className="text-cyan-400" />
                Investigación Universal de Repositorios, Releases, Código y Paquetes
              </div>
              <span className="text-[11px] text-slate-400">
                GitHub · GitLab · Sourcegraph · npm · PyPI · OSV CVEs
              </span>
            </div>

            <form
              onSubmit={handleEcoSearch}
              className="grid grid-cols-1 gap-2.5 md:grid-cols-[2fr_1fr_1fr_1fr_auto]"
            >
              <input
                type="text"
                value={ecoQuery}
                onChange={(e) => setEcoQuery(e.target.value)}
                placeholder="Buscar repo, paquete o símbolo (ej. vite, react-router, owner/repo)"
                className="field-input text-[12.5px]"
              />
              <select
                value={ecoPlatform}
                onChange={(e) =>
                  setEcoPlatform(
                    e.target.value as
                      | 'all'
                      | 'github'
                      | 'gitlab'
                      | 'sourcegraph'
                      | 'npm'
                      | 'pypi'
                  )
                }
                className="field-input text-[12.5px]"
              >
                <option value="all">Todas las plataformas</option>
                <option value="github">GitHub</option>
                <option value="gitlab">GitLab</option>
                <option value="sourcegraph">Sourcegraph (código)</option>
                <option value="npm">npm</option>
                <option value="pypi">PyPI</option>
              </select>
              <select
                value={tokenPlatform}
                onChange={(e) => setTokenPlatform(e.target.value as 'github' | 'gitlab')}
                className="field-input text-[12px]"
                title="El token solo se manda a este proveedor"
              >
                <option value="github">Token de GitHub</option>
                <option value="gitlab">Token de GitLab</option>
              </select>
              <input
                type="password"
                value={transientToken}
                onChange={(e) => setTransientToken(e.target.value)}
                placeholder="Token temporal (solo viaja a su proveedor)"
                autoComplete="off"
                className="field-input font-mono text-[12px]"
                title="Solo permanece en memoria durante esta pestaña; nunca se guarda en disco ni logs."
              />
              <button
                type="submit"
                disabled={ecoSearching || !ecoQuery.trim()}
                className="btn-base btn-primary text-[12.5px]"
              >
                {ecoSearching ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Search size={13} />
                )}
                Investigar
              </button>
            </form>

            {searchWarnings.length > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11.5px] text-amber-200">
                {searchWarnings.map((w, i) => <div key={i}>⚠️ {w}</div>)}
              </div>
            )}

            {(favorites.length > 0 || history.length > 0) && (
              <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--border-hairline)] pt-3 md:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-300">
                    <Star size={12} className="text-amber-300" /> Favoritos ({favorites.length})
                  </div>
                  {favorites.slice(0, 6).map((f) => (
                    <button key={`${f.platform}-${f.fullName}`} type="button"
                      onClick={() => handleEcoInspect(f.fullName, f.platform as RepoPlatform)}
                      className="block truncate font-mono text-[11px] text-sky-300 hover:text-sky-200">
                      {f.platform}: {f.fullName}{f.license ? ` · ${f.license}` : ''}
                    </button>
                  ))}
                  {favorites.length === 0 && <div className="text-[11px] text-slate-500">Sin favoritos todavía.</div>}
                </div>
                <div>
                  <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-300">
                    <History size={12} className="text-cyan-300" /> Revisados hace poco ({history.length})
                  </div>
                  {history.slice(0, 6).map((h) => (
                    <button key={`${h.platform}-${h.fullName}`} type="button"
                      onClick={() => handleEcoInspect(h.fullName, h.platform as RepoPlatform)}
                      className="block truncate font-mono text-[11px] text-slate-300 hover:text-sky-200">
                      {h.platform}: {h.fullName} · {h.at.slice(0, 10)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-3">
              <input
                type="text"
                value={inspectTarget}
                onChange={(e) => setInspectTarget(e.target.value)}
                placeholder="Inspección directa: owner/repo, URL GitHub/GitLab o nombre de paquete"
                className="field-input min-w-[260px] flex-1 font-mono text-[12px]"
              />
              <button
                type="button"
                disabled={inspectingEco || !inspectTarget.trim()}
                onClick={() => handleEcoInspect(inspectTarget)}
                className="btn-base text-[12px] text-sky-300"
              >
                {inspectingEco ? 'Inspeccionando...' : 'Inspeccionar'}
              </button>
              <button
                type="button"
                disabled={evaluatingEco || !inspectTarget.trim()}
                onClick={() => handleEvaluateTarget(inspectTarget)}
                className="btn-base text-[12px] text-emerald-300"
              >
                {evaluatingEco ? 'Evaluando...' : 'Evaluar para proyecto'}
              </button>
            </div>

            {(ecoResults.length > 0 ||
              ecoPackages.length > 0 ||
              ecoCodeMatches.length > 0) && (
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
                {ecoResults.length > 0 && (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {ecoResults.map((item) => {
                      const safeHref = safeExternalUrl(item.url);
                      return (
                        <div
                          key={`${item.platform}-${item.fullName}`}
                          className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[12px]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                                  {item.platform}
                                </span>
                                {safeHref ? (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 truncate font-mono font-semibold text-slate-100 hover:text-sky-300"
                                  >
                                    <span className="truncate">
                                      {item.fullName}
                                    </span>
                                    <ExternalLink size={11} />
                                  </a>
                                ) : (
                                  <span className="truncate font-mono font-semibold text-slate-100">
                                    {item.fullName}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 line-clamp-2 text-[11.5px] text-slate-400">
                                {item.description || 'Sin descripción.'}
                              </p>
                              <p className="mt-1 text-[10.5px] text-slate-400">{licenseNoticeText(item.license)}</p>
                              <div className="mt-1 flex flex-wrap gap-2 font-mono text-[10.5px] text-slate-500">
                                {typeof item.stars === 'number' && (
                                  <span>★ {item.stars}</span>
                                )}
                                {item.language && <span>{item.language}</span>}
                                {item.license && <span>{item.license}</span>}
                                {item.updatedAt && (
                                  <span>{item.updatedAt.slice(0, 10)}</span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleEcoInspect(item.fullName, item.platform)
                              }
                              className="btn-base px-2 py-1 text-[11px] text-sky-300"
                            >
                              Inspeccionar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEvaluateTarget(item.fullName)}
                              className="btn-base px-2 py-1 text-[11px] text-emerald-300"
                            >
                              Evaluar integración
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleFavorite({ platform: item.platform, fullName: item.fullName, url: item.url, license: item.license })}
                              className="btn-base px-2 py-1 text-[11px] text-amber-300"
                            >
                              <Star size={11} /> {isRepoFavorite(item.platform, item.fullName) ? 'Favorito ✓' : 'Favorito'}
                            </button>
                            {item.platform === 'github' && safeHref && (
                              <button
                                type="button"
                                onClick={() => setUrl(safeHref)}
                                className="btn-base px-2 py-1 text-[11px]"
                              >
                                Usar en Importar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {ecoPackages.length > 0 && (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {ecoPackages.map((pkg) => (
                      <div
                        key={`${pkg.registry}-${pkg.name}`}
                        className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[12px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-100">
                            <Package size={13} className="text-amber-300" />
                            {pkg.registry}: {pkg.name}@{pkg.latestVersion}
                          </span>
                          <span className="font-mono text-[10.5px] text-slate-400">
                            {pkg.license || 'Licencia n/d'}
                          </span>
                        </div>
                        {pkg.description && (
                          <p className="mt-1 line-clamp-2 text-[11.5px] text-slate-400">
                            {pkg.description}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              handleEcoInspect(pkg.name, pkg.registry)
                            }
                            className="btn-base px-2 py-1 text-[11px] text-sky-300"
                          >
                            Ver detalles
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEvaluateTarget(pkg.name)}
                            className="btn-base px-2 py-1 text-[11px] text-emerald-300"
                          >
                            Evaluar CVEs y proyecto
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {ecoCodeMatches.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-semibold text-slate-300">
                      Coincidencias de código (Sourcegraph):
                    </div>
                    {ecoCodeMatches.map((m, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2 font-mono text-[11px]"
                      >
                        <div className="text-sky-300">
                          {m.repository} · {m.filePath}
                        </div>
                        {m.preview && (
                          <div className="mt-0.5 truncate text-slate-400">
                            {m.preview}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {inspectedPkg && (
              <div className="space-y-2 rounded-lg border border-amber-500/35 bg-slate-950/70 p-4 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-mono text-[13px] font-semibold text-amber-200">
                    {inspectedPkg.registry}: {inspectedPkg.name}@
                    {inspectedPkg.latestVersion}
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedPkg(null)}
                    className="text-[11.5px] text-slate-400 hover:text-slate-200"
                  >
                    Cerrar
                  </button>
                </div>
                {inspectedPkg.description && (
                  <p className="text-slate-300">{inspectedPkg.description}</p>
                )}
                <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-400">
                  <span>Licencia: {inspectedPkg.license || 'n/d'}</span>
                  {inspectedPkg.publishedAt && (
                    <span>Publicado: {inspectedPkg.publishedAt.slice(0, 10)}</span>
                  )}
                  <span>
                    CVEs OSV: {inspectedPkg.vulnerabilities?.length || 0}
                  </span>
                </div>
              </div>
            )}

            {inspectedRepo && (
              <div className="space-y-3 rounded-lg border border-sky-500/35 bg-slate-950/70 p-4 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-mono text-[13.5px] font-semibold text-sky-200">
                      {inspectedRepo.platform}: {inspectedRepo.fullName}
                    </h4>
                    <div className="mt-0.5 flex flex-wrap gap-3 font-mono text-[11px] text-slate-400">
                      {typeof inspectedRepo.stars === 'number' && (
                        <span>★ {inspectedRepo.stars}</span>
                      )}
                      {inspectedRepo.language && (
                        <span>{inspectedRepo.language}</span>
                      )}
                      {inspectedRepo.license && (
                        <span>Licencia: {inspectedRepo.license}</span>
                      )}
                      {inspectedRepo.defaultBranch && (
                        <span>Rama: {inspectedRepo.defaultBranch}</span>
                      )}
                      {inspectedRepo.archived && (
                        <span className="text-amber-300">ARCHIVADO</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedRepo(null)}
                    className="text-[11.5px] text-slate-400 hover:text-slate-200"
                  >
                    Cerrar
                  </button>
                </div>

                {inspectedRepo.description && (
                  <p className="text-slate-300">{inspectedRepo.description}</p>
                )}
                <p className="text-[11.5px] text-slate-400">{licenseNoticeText(inspectedRepo.license)}</p>
                <button
                  type="button"
                  onClick={() => toggleFavorite({ platform: inspectedRepo.platform, fullName: inspectedRepo.fullName, url: inspectedRepo.url, license: inspectedRepo.license })}
                  className="btn-base px-2 py-1 text-[11px] text-amber-300"
                >
                  <Star size={11} /> {isRepoFavorite(inspectedRepo.platform, inspectedRepo.fullName) ? 'Favorito ✓' : 'Marcar favorito'}
                </button>

                {inspectedRepo.vulnerabilities &&
                  inspectedRepo.vulnerabilities.length > 0 && (
                    <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11.5px] text-rose-200">
                      <div className="mb-1 flex items-center gap-1.5 font-semibold">
                        <ShieldAlert size={13} />
                        Vulnerabilidades conocidas (OSV):
                      </div>
                      {inspectedRepo.vulnerabilities.slice(0, 5).map((v) => (
                        <div key={v.id}>
                          · {v.id}: {v.summary}
                        </div>
                      ))}
                    </div>
                  )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {inspectedRepo.releases && inspectedRepo.releases.length > 0 && (
                    <div className="rounded border border-slate-800 p-2.5">
                      <div className="mb-1 font-semibold text-slate-200">
                        Últimos releases ({inspectedRepo.releases.length})
                      </div>
                      {inspectedRepo.releases.slice(0, 4).map((r) => (
                        <div
                          key={r.tag}
                          className="truncate font-mono text-[11px] text-slate-300"
                        >
                          · {r.tag} {r.publishedAt ? `(${r.publishedAt.slice(0, 10)})` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                  {inspectedRepo.commits && inspectedRepo.commits.length > 0 && (
                    <div className="rounded border border-slate-800 p-2.5">
                      <div className="mb-1 font-semibold text-slate-200">
                        Commits recientes ({inspectedRepo.commits.length})
                      </div>
                      {inspectedRepo.commits.slice(0, 4).map((c) => (
                        <div
                          key={c.sha}
                          className="truncate font-mono text-[11px] text-slate-300"
                        >
                          · {c.sha.slice(0, 7)} {c.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2.5">
                  <FileCode2 size={14} className="text-sky-400" />
                  <input
                    type="text"
                    value={remoteFilePath}
                    onChange={(e) => setRemoteFilePath(e.target.value)}
                    placeholder="Ruta archivo (ej. package.json, src/index.ts)"
                    className="field-input flex-1 font-mono text-[11.5px]"
                  />
                  <button
                    type="button"
                    disabled={readingRemoteFile || !remoteFilePath.trim()}
                    onClick={handleReadRemoteFile}
                    className="btn-base px-2.5 py-1 text-[11.5px] text-sky-300"
                  >
                    {readingRemoteFile ? 'Leyendo...' : 'Leer archivo'}
                  </button>
                  <button
                    type="button"
                    disabled={!remoteFilePath.trim()}
                    onClick={handleFetchFileToProject}
                    className="btn-base px-2.5 py-1 text-[11.5px] text-emerald-300"
                    title="Traer solo este archivo al proyecto activo"
                  >
                    <Download size={12} /> Traer al proyecto
                  </button>
                </div>

                {remoteFileOutput && (
                  <pre className="max-h-56 overflow-y-auto rounded border border-slate-800 bg-[var(--bg-input)] p-2.5 font-mono text-[11px] text-slate-200 whitespace-pre-wrap">
                    {`// ${remoteFileOutput.path}\n${remoteFileOutput.content}`}
                  </pre>
                )}

                {inspectedRepo.readmeExcerpt && (
                  <details className="rounded border border-slate-800 p-2.5">
                    <summary className="cursor-pointer font-semibold text-slate-300">
                      Extracto del README
                    </summary>
                    <pre className="mt-2 max-h-56 overflow-y-auto font-mono text-[11px] text-slate-400 whitespace-pre-wrap">
                      {inspectedRepo.readmeExcerpt}
                    </pre>
                  </details>
                )}
              </div>
            )}

            {evaluationReport && (
              <div className="space-y-2 rounded-lg border border-emerald-500/35 bg-slate-950/70 p-4 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-emerald-300">
                    {evaluationReport.securityStatus ===
                    'vulnerabilities_found' ? (
                      <AlertTriangle size={14} className="text-amber-400" />
                    ) : (
                      <CheckCircle2 size={14} />
                    )}
                    Evaluación Open Source: {evaluationReport.target} (
                    {evaluationReport.maintenanceStatus} ·{' '}
                    {evaluationReport.securityStatus === 'clean'
                      ? 'sin vulnerabilidades conocidas en OSV'
                      : evaluationReport.securityStatus === 'vulnerabilities_found'
                        ? 'vulnerabilidades encontradas'
                        : 'seguridad no verificada'})
                  </div>
                  <button
                    type="button"
                    onClick={() => setEvaluationReport(null)}
                    className="text-[11.5px] text-slate-400 hover:text-slate-200"
                  >
                    Cerrar
                  </button>
                </div>
                {evaluationReport.securityNote && (
                  <p className="text-[11.5px] text-slate-400">{evaluationReport.securityNote}</p>
                )}
                {evaluationReport.licenseNotice && (
                  <p className="text-[11.5px] text-slate-400">{evaluationReport.licenseNotice.message}</p>
                )}
                <div className="max-h-64 overflow-y-auto rounded border border-slate-800 bg-[var(--bg-input)] p-3">
                  <MarkdownView content={evaluationReport.summaryMarkdown} />
                </div>
              </div>
            )}
          </section>

          {/* Import Form */}
          <form
            onSubmit={handleImport}
            className="surface-panel space-y-4 rounded-xl border p-5"
          >
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-100">
              <GitBranch size={15} className="text-sky-400" />
              Importar repositorio público desde GitHub
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr_1fr]">
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://github.com/usuario/repositorio"
                className="field-input font-mono text-[12.5px]"
              />
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="Rama (opcional: main)"
                className="field-input font-mono text-[12.5px]"
              />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nombre local (opcional)"
                className="field-input text-[12.5px]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[12px] text-slate-400">
                Foto de la rama sin historial Git ni pull. Descarga protegida contra zip-bombs, traversal y archivos secretos (.env, claves, sin importar mayúsculas). Reimportar hace respaldo completo antes de sobrescribir.
              </span>
              <label className="flex items-center gap-1.5 text-[12px] text-slate-300">
                <input type="checkbox" checked={asNew} onChange={(e) => setAsNew(e.target.checked)} />
                Importar como proyecto nuevo (no pisa el activo)
              </label>
              <button
                type="button"
                disabled={comparing || !url.trim()}
                onClick={handleCompare}
                className="btn-base text-[12.5px] text-sky-300"
              >
                {comparing ? 'Comparando...' : 'Comparar antes de importar'}
              </button>
              <button
                type="submit"
                disabled={importing}
                className="btn-base btn-primary text-[12.5px]"
              >
                {importing ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    Importando...
                  </>
                ) : (
                  <>
                    <FolderGit2 size={13} />
                    Importar al Workspace
                  </>
                )}
              </button>
            </div>
            {comparison && (
              <div className="space-y-1.5 rounded-lg border border-sky-500/35 bg-slate-950/70 p-3 text-[12px] text-slate-300">
                <div className="font-semibold text-sky-200">
                  Comparación (rama {comparison.branch}): {comparison.totalIncoming} archivos entrantes
                  {comparison.destExists ? ' sobre la carpeta destino existente' : ' en carpeta nueva'}
                </div>
                <div>Nuevos: {comparison.added.length} · Cambian: {comparison.changed.length} · Iguales: {comparison.unchangedCount} · Dejarían de estar al reimportar: {comparison.removedIfReimport.length} · Sensibles omitidos: {comparison.sensitiveSkipped.length}{comparison.truncatedLists ? ' (listas recortadas a 100)' : ''}</div>
                {comparison.changed.slice(0, 8).map((f) => <div key={f} className="truncate font-mono text-[11px] text-amber-200">~ {f}</div>)}
                {comparison.added.slice(0, 8).map((f) => <div key={f} className="truncate font-mono text-[11px] text-emerald-200">+ {f}</div>)}
                {comparison.removedIfReimport.slice(0, 8).map((f) => <div key={f} className="truncate font-mono text-[11px] text-rose-200">- {f}</div>)}
                <p className="text-slate-400">{comparison.licenseNotice.message}</p>
                <p className="text-slate-400">{comparison.snapshotNote}</p>
              </div>
            )}
          </form>

          {/* Diagnosis Report Panel */}
          {diagnosisOutput && (
            <section className="surface-panel rounded-xl border border-sky-500/35 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-sky-300">
                  Diagnóstico estático: {diagnosisOutput.repoName}
                </h3>
                <button
                  type="button"
                  onClick={() => setDiagnosisOutput(null)}
                  className="text-[12px] text-slate-400 hover:text-slate-200"
                >
                  Cerrar
                </button>
              </div>
              <pre className="max-h-60 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 font-mono text-[11.5px] leading-relaxed text-slate-300 whitespace-pre-wrap">
                {diagnosisOutput.report}
              </pre>
            </section>
          )}

          {/* Repositories List */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold text-slate-200">
              Proyectos y repositorios disponibles ({repos.length})
            </h3>
            {repos.length === 0 ? (
              <div className="surface-panel rounded-xl border border-dashed p-8 text-center text-[13px] text-slate-500">
                No hay repositorios todavía. Importa uno desde GitHub arriba o crea un proyecto en Proyectos (Workspace).
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {repos.map((repo) => {
                  const isActive = repo.localPath === activeProjectPath;
                  return (
                    <article
                      key={repo.id}
                      className={`surface-panel flex flex-col justify-between gap-3 rounded-xl border p-4 ${
                        isActive ? 'border-sky-500/45' : ''
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h4 className="truncate text-[14px] font-semibold text-slate-100">
                                {repo.name}
                              </h4>
                              {isActive && (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] text-emerald-300">
                                  <CheckCircle2 size={11} />
                                  Activo
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                              {repo.remoteUrl || repo.localPath}
                            </div>
                          </div>

                          {repo.sourceType === 'github_https' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord(repo)}
                              title="Quitar de lista"
                              className="btn-base btn-ghost p-1 text-slate-400 hover:text-rose-400"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>

                        <div className="tabular-nums text-[12px] text-slate-300">
                          {repo.fileCount} archivo(s) ·{' '}
                          {repo.branch ? `Rama: ${repo.branch}` : 'Local sandbox'}
                        </div>
                        {repo.summary && (
                          <p className="text-[12px] text-slate-400">
                            {repo.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                        <button
                          type="button"
                          onClick={() => handleActivate(repo)}
                          className="btn-base py-1 text-[11.5px]"
                        >
                          <FolderOpen size={12} />
                          Abrir en Proyectos
                        </button>
                        <button
                          type="button"
                          disabled={diagnosingPath === repo.localPath}
                          onClick={() => handleDiagnose(repo)}
                          className="btn-base py-1 text-[11.5px] text-sky-300"
                        >
                          <Stethoscope size={12} />
                          {diagnosingPath === repo.localPath
                            ? 'Analizando...'
                            : 'Diagnosticar'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAnalyzeInGlobalChat(
                              repo,
                              `Analiza en profundidad el repositorio "${repo.name}" (${repo.fileCount} archivos, ruta ${repo.localPath}). Propón arquitectura, detección de riesgos y mejoras prioritarias.`
                            )
                          }
                          className="btn-base btn-primary py-1 text-[11.5px]"
                        >
                          <Network size={12} />
                          Analizar en Chat Global
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
