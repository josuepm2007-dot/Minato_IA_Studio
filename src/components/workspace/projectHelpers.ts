import type { ProjectRecord, ProjectStatus, ProjectType, WorkspaceFile } from '../../types';

export interface TreeNode {
  name: string;
  path: string;
  isFile: boolean;
  children: TreeNode[];
}

export interface VersionDiffItem {
  path: string;
  status: 'added' | 'modified' | 'removed';
  beforeSize?: number;
  afterSize?: number;
}

export const PROJECT_TYPES: Array<{ value: ProjectType; label: string }> = [
  { value: 'web', label: 'Web App / SPA' },
  { value: 'fullstack', label: 'Full-Stack' },
  { value: 'api', label: 'API / Servicio' },
  { value: 'backend', label: 'Backend' },
  { value: 'script', label: 'Script / CLI' },
  { value: 'agent', label: 'Agente IA' },
  { value: 'library', label: 'Librería / SDK' },
  { value: 'other', label: 'Otro' },
];

export const PROJECT_STATUSES: ProjectStatus[] = [
  'Nuevo',
  'En desarrollo',
  'En ejecución',
  'Pendiente',
  'Completado',
  'Con errores',
  'Archivado',
];

export function buildTree(files: WorkspaceFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirMap = new Map<string, TreeNode>();

  for (const file of files) {
    const parts = file.path.split('/');
    let parentChildren = root;
    let prefix = '';

    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      let dirNode = dirMap.get(prefix);
      if (!dirNode) {
        dirNode = {
          name: parts[i],
          path: prefix,
          isFile: false,
          children: [],
        };
        dirMap.set(prefix, dirNode);
        parentChildren.push(dirNode);
      }
      parentChildren = dirNode.children;
    }

    parentChildren.push({
      name: parts[parts.length - 1],
      path: file.path,
      isFile: true,
      children: [],
    });
  }
  return root;
}

export function isRemoteOnlyProject(proj: ProjectRecord): boolean {
  return proj.localExists === false || (proj.syncSource === 'firestore' && proj.localExists !== true);
}

export function getSyncBadgeInfo(proj: ProjectRecord): { label: string; className: string } {
  const st = proj.syncStatus;
  if (st === 'conflict') {
    return {
      label: 'Conflicto',
      className: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
    };
  }
  if (st === 'error') {
    return {
      label: 'Error sync',
      className: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
    };
  }
  if (st === 'pending') {
    return {
      label: 'Pendiente',
      className: 'border-amber-400/40 bg-amber-500/15 text-amber-300',
    };
  }
  if (st === 'remote_only' || proj.syncSource === 'firestore') {
    return {
      label: 'Solo Firebase',
      className: 'border-violet-400/40 bg-violet-500/15 text-violet-300',
    };
  }
  if (st === 'synced' || proj.syncSource === 'synced') {
    return {
      label: 'Sincronizado',
      className: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
    };
  }
  return {
    label: 'Solo local',
    className: 'border-slate-700 bg-slate-800/80 text-slate-300',
  };
}

export function getStorageLabel(proj: ProjectRecord): { label: string; isCloud: boolean; isLocal: boolean } {
  const loc = proj.storageLocation;
  if (loc === 'local_and_firebase' || (proj.localExists && proj.remoteExists)) {
    return { label: 'Local + Firebase', isCloud: true, isLocal: true };
  }
  if (loc === 'firebase' || (proj.remoteExists && proj.localExists === false)) {
    return { label: 'Firebase (metadatos)', isCloud: true, isLocal: false };
  }
  return { label: 'Local', isCloud: false, isLocal: true };
}

export function getRecoveryOutcomeBadge(
  proj: ProjectRecord
): { label: string; className: string; needsSourceImport: boolean } | null {
  const outcome = proj.recoveryOutcome;
  if (outcome === 'full') {
    return {
      label: 'Recuperación completa',
      className: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
      needsSourceImport: false,
    };
  }
  if (outcome === 'partial') {
    return {
      label: 'Recuperación parcial',
      className: 'border-amber-400/40 bg-amber-500/15 text-amber-200',
      needsSourceImport: true,
    };
  }
  if (outcome === 'metadata_only') {
    return {
      label: 'Solo metadatos',
      className: 'border-violet-400/40 bg-violet-500/15 text-violet-200',
      needsSourceImport: true,
    };
  }
  if (outcome === 'pending_source_import') {
    return {
      label: 'Pendiente de importar código fuente',
      className: 'border-rose-400/40 bg-rose-500/15 text-rose-200',
      needsSourceImport: true,
    };
  }
  if (outcome === 'integrity_failed') {
    return {
      label: 'Integridad SHA-256 fallida',
      className: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
      needsSourceImport: true,
    };
  }
  return null;
}

export function getPersistenceStatusBadge(
  proj: ProjectRecord
): { label: string; className: string; title: string } | null {
  const st = proj.persistenceStatus;
  if (!st) return null;
  const hashNote = proj.treeHash ? ` · SHA-256 ${proj.treeHash.slice(0, 10)}` : '';
  const remoteVerNote = proj.lastRemoteVersionId ? ` · Versión remota: ${proj.lastRemoteVersionId}` : '';
  const remoteDateNote = proj.lastRemoteBackupAt
    ? ` · Último respaldo: ${formatDateShort(proj.lastRemoteBackupAt)}`
    : '';
  const errNote = proj.lastBackupError ? ` · Error: ${proj.lastBackupError}` : '';
  switch (st) {
    case 'BACKED_UP_VERIFIED':
      return {
        label: 'Respaldado y verificado',
        className: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
        title: `Código respaldado remotamente en GitHub y verificado por SHA-256${remoteVerNote}${remoteDateNote}${hashNote}`,
      };
    case 'RECOVERED_VERIFIED':
      return {
        label: 'Recuperado y verificado',
        className: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
        title: `Código fuente restaurado y verificado por SHA-256${hashNote}`,
      };
    case 'LOCAL_ONLY':
      return {
        label: 'Guardando localmente',
        className: 'border-sky-400/35 bg-sky-500/12 text-sky-200',
        title: `Snapshot SHA-256 almacenado en CAS local${hashNote}`,
      };
    case 'BACKUP_PENDING':
      return {
        label: 'Pendiente de sincronización',
        className: 'border-amber-400/40 bg-amber-500/15 text-amber-200',
        title: `En cola para respaldo remoto automático${hashNote}`,
      };
    case 'UPLOADING':
      return {
        label: 'Sincronizando',
        className: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
        title: 'Subiendo blobs y manifiesto al repositorio GitHub privado',
      };
    case 'SYNC_FAILED':
      return {
        label: 'Error de respaldo',
        className: 'border-rose-400/45 bg-rose-500/15 text-rose-200',
        title: `Fallo al respaldar el proyecto (reintentando desde CAS)${errNote}`,
      };
    case 'METADATA_ONLY':
      return {
        label: 'Solo metadatos',
        className: 'border-violet-400/40 bg-violet-500/15 text-violet-200',
        title: 'Solo existen metadatos de Firebase; no contiene el código fuente original.',
      };
    case 'SOURCE_MISSING':
      return {
        label: 'Código faltante',
        className: 'border-rose-400/45 bg-rose-500/15 text-rose-200',
        title: 'La carpeta local del proyecto no existe.',
      };
    case 'INTEGRITY_FAILED':
      return {
        label: 'Integridad fallida',
        className: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
        title: `Verificación SHA-256 fallida${errNote}`,
      };
    case 'RECOVERING':
      return {
        label: 'Recuperando...',
        className: 'border-amber-400/35 bg-amber-500/12 text-amber-200',
        title: 'Restauración en curso',
      };
    default:
      return null;
  }
}

export function getIntegrityBadge(
  proj: ProjectRecord
): { label: string; className: string; title: string } | null {
  const status = proj.integrityStatus;
  if (!status) return null;
  const backupNote = proj.lastBackupAt
    ? ` · Último respaldo: ${formatDateShort(proj.lastBackupAt)}`
    : '';
  if (status === 'verified') {
    return {
      label: 'SHA-256 verificado',
      className: 'border-emerald-400/35 bg-emerald-500/12 text-emerald-300',
      title: `Manifiesto SHA-256 verificado${proj.treeHash ? ` (${proj.treeHash.slice(0, 12)})` : ''}${backupNote}`,
    };
  }
  if (status === 'unverified') {
    return {
      label: 'Sin verificar SHA-256',
      className: 'border-slate-500/40 bg-slate-500/12 text-slate-300',
      title: `Archivos locales presentes pero aún sin manifiesto SHA-256 verificado${backupNote}`,
    };
  }
  if (status === 'corrupted') {
    return {
      label: 'Integridad comprometida',
      className: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
      title: `Uno o más archivos no coinciden con el hash SHA-256 esperado${backupNote}`,
    };
  }
  if (status === 'partial') {
    return {
      label: 'Integridad parcial',
      className: 'border-amber-400/35 bg-amber-500/12 text-amber-200',
      title: `Recuperación o sincronización parcial${backupNote}`,
    };
  }
  if (status === 'metadata_only') {
    return {
      label: 'Solo metadatos',
      className: 'border-[#A78BFA]/35 bg-[#A78BFA]/12 text-[#DDD6FE]',
      title: `No se encontraron archivos fuente locales${backupNote}`,
    };
  }
  return {
    label: 'Sin archivos locales',
    className: 'border-rose-400/35 bg-rose-500/12 text-rose-200',
    title: `La carpeta del proyecto no existe en el backend local${backupNote}`,
  };
}

export interface ZipImportReportClient {
  totalEntriesInZip?: number;
  extractedFiles: number;
  totalExtractedBytes?: number;
  maxDepth?: number;
  batchesProcessed?: number;
  duplicates?: Array<{ originalPath: string; savedAs: string; action: string }>;
  corruptedEntries?: Array<{ path: string; error: string }>;
  unsafePaths?: Array<{ path: string; reason: string }>;
  skippedIgnoredCount?: number;
  skippedSensitiveCount?: number;
  skippedOversizedFiles?: Array<{ path: string; size: number; limitBytes: number }>;
  snapshotCreated?: boolean;
  snapshotNote?: string;
  warnings?: string[];
}

export interface ZipImportUiProgress {
  fileName: string;
  phase: 'preparing' | 'uploading' | 'assembling' | 'extracting' | 'finalizing';
  uploadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
  extractedFiles: number;
  totalFiles: number;
  batchIndex: number;
  totalBatches: number;
  uploadId?: string;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatZipImportSummary(
  projectName: string,
  report: ZipImportReportClient | undefined,
  syncSuffix: string
): { statusText: string; detailModal?: string } {
  if (!report) {
    return { statusText: `Proyecto importado desde ZIP: ${projectName}${syncSuffix}` };
  }
  const depthPart = report.maxDepth ? `, profundidad ${report.maxDepth}` : '';
  const batchPart =
    report.batchesProcessed && report.batchesProcessed > 1
      ? `, ${report.batchesProcessed} lotes`
      : '';
  const statusText = `ZIP importado: ${projectName} (${report.extractedFiles} archivo(s)${depthPart}${batchPart})${syncSuffix}`;

  const notes: string[] = [];
  if (report.duplicates && report.duplicates.length > 0) {
    notes.push(`${report.duplicates.length} colisión(es)/duplicado(s) preservados o deduplicados.`);
  }
  if (report.corruptedEntries && report.corruptedEntries.length > 0) {
    notes.push(`${report.corruptedEntries.length} entrada(s) dañada(s) aisladas sin detener la importación.`);
  }
  if (report.unsafePaths && report.unsafePaths.length > 0) {
    notes.push(`${report.unsafePaths.length} ruta(s) insegura(s) omitida(s).`);
  }
  if (report.skippedOversizedFiles && report.skippedOversizedFiles.length > 0) {
    notes.push(`${report.skippedOversizedFiles.length} archivo(s) excedieron el límite individual.`);
  }
  if (report.skippedIgnoredCount && report.skippedIgnoredCount > 0) {
    notes.push(`${report.skippedIgnoredCount} archivo(s) en carpetas ignoradas omitidos.`);
  }
  if (report.skippedSensitiveCount && report.skippedSensitiveCount > 0) {
    notes.push(`${report.skippedSensitiveCount} archivo(s) sensible(s) protegidos omitidos.`);
  }
  if (report.snapshotNote) {
    notes.push(report.snapshotNote);
  }

  return {
    statusText,
    detailModal:
      notes.length > 0
        ? `Se importaron ${report.extractedFiles} archivo(s) en "${projectName}"${depthPart}.\n\nAvisos:\n- ${notes.join('\n- ')}`
        : undefined,
  };
}

export function formatDateShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

