// Workspace: contratos, rutas raíz, constantes y helpers puros.
// Extraído de server/workspace.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import path from 'node:path';
import type { FileChangeAttribution, LiveStudioActivityEvent, LiveStudioSyncSource, OperationRecord, ProjectErrorCode, ProjectRecord, ProjectType } from '../types.ts';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';

export interface ZipImportProgress {
  phase: 'scanning' | 'extracting' | 'finalizing' | 'completed' | 'failed' | 'cancelled';
  processed: number;
  total: number;
  extractedFiles: number;
  extractedBytes: number;
  batchIndex: number;
  totalBatches: number;
  currentFile?: string;
  warningsCount: number;
  errorsCount: number;
}

export interface ZipImportDuplicateInfo {
  originalPath: string;
  savedAs: string;
  action: 'deduplicated_identical' | 'preserved_renamed' | 'case_collision_preserved';
  sha256?: string;
}

export interface ZipImportReport {
  totalEntriesInZip: number;
  extractedFiles: number;
  totalExtractedBytes: number;
  maxDepth: number;
  batchesProcessed: number;
  batchSize: number;
  strippedRootPrefix: string;
  durationMs: number;
  duplicates: ZipImportDuplicateInfo[];
  corruptedEntries: Array<{ path: string; error: string }>;
  unsafePaths: Array<{ path: string; reason: string }>;
  skippedIgnoredCount: number;
  skippedIgnoredSamples: string[];
  skippedSensitiveCount: number;
  skippedSensitiveSamples: string[];
  skippedOversizedFiles: Array<{ path: string; size: number; limitBytes: number }>;
  snapshotCreated: boolean;
  snapshotNote?: string;
  warnings: string[];
  limitsApplied: {
    maxFiles: number;
    maxUncompressedBytes: number;
    maxSingleFileBytes: number;
    maxCompressionRatio: number;
  };
}

export interface ZipImportOptions {
  description?: string;
  projectType?: ProjectType;
  techStack?: string[];
  /** If true, skips dangerous paths and records them in report instead of rejecting the archive. Default false (strict security reject). */
  skipUnsafeEntries?: boolean;
  /** If true, includes node_modules/.git/etc. instead of filtering ignored build directories. Default false. */
  includeIgnoredDirs?: boolean;
  /** If true, preserves the single top-level wrapper folder instead of stripping it. Default false. */
  preserveRootFolder?: boolean;
  /** Optional batch size override (5–500). */
  batchSize?: number;
  /** Optional AbortSignal for graceful cancellation & cleanup. */
  signal?: AbortSignal;
  /** Optional progress callback invoked per batch. */
  onProgress?: (progress: ZipImportProgress) => void;
}

export class WorkspaceProjectError extends Error {
  readonly code: ProjectErrorCode;
  readonly statusCode: number;

  constructor(code: ProjectErrorCode, message: string, statusCode = 400) {
    super(message);
    this.name = 'WorkspaceProjectError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeBufferCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isStrictlyInsideRoot(candidate: string, allowedRoot: string): boolean {
  if (!candidate || !allowedRoot) return false;
  if (!fs.existsSync(candidate) || !fs.existsSync(allowedRoot)) return false;
  try {
    const lstat = fs.lstatSync(candidate);
    if (lstat.isSymbolicLink()) return false;
    const realCandidate = fs.realpathSync(candidate);
    const realRoot = fs.realpathSync(allowedRoot);
    return realCandidate !== realRoot && realCandidate.startsWith(`${realRoot}${path.sep}`);
  } catch {
    return false;
  }
}

export function resolveDataRoot(): string {
  const envDir = process.env.MINATO_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  const home = os.homedir();
  if (home && home !== '/' && fs.existsSync(home)) {
    const candidate = path.join(home, '.minato');
    try {
      fs.mkdirSync(candidate, { recursive: true });
      return candidate;
    } catch {
      // Fallback to /tmp if home directory is read-only
    }
  }
  return '/tmp';
}

export const DATA_ROOT = resolveDataRoot();
export const IS_EPHEMERAL_TMP_STORAGE = DATA_ROOT === '/tmp';
export const IS_EPHEMERAL_CONTAINER =
  IS_EPHEMERAL_TMP_STORAGE || Boolean(process.env.K_SERVICE && !process.env.MINATO_DATA_DIR?.trim());
export const SANDBOX_ROOT = path.resolve(DATA_ROOT, 'minato-workspaces');
export const BACKUPS_ROOT = path.resolve(DATA_ROOT, 'minato-backups');
export const VERSIONS_ROOT = path.resolve(DATA_ROOT, 'minato-versions');
export const EXPORTS_ROOT = path.resolve(DATA_ROOT, 'minato-exports');
export const ARTIFACTS_ROOT = path.resolve(DATA_ROOT, 'minato-artifacts');
export const WORKSPACE_STATE_FILE = path.resolve(DATA_ROOT, 'workspace-state.json');
export const SHOULD_PERSIST_WORKSPACE_STATE =
  process.env.NODE_ENV !== 'test' && !process.env.VITEST;

export interface BackupManifest {
  id: string;
  relative_path: string;
  timestamp: string;
  size: number;
  sha256: string;
  project_path: string;
}

export const MAX_WORKSPACE_PROJECTS = 500;
// Fase 27: paridad con src/utils/projectLibrary.ts (pantalla N/tope).
export const PROJECTS_WARN_AT = 490;
export const DELETED_PROJECT_BACKUPS_MAX = 20;

export interface OwnerWorkspaceState {
  ownerUid: string;
  userSandboxRoot: string;
  stateFile: string;
  activePath: string;
  projects: ProjectRecord[];
  operations: OperationRecord[];
  fileAttributions: Map<string, FileChangeAttribution>;
  activityLog: LiveStudioActivityEvent[];
  demoSeedDismissed?: boolean;
  lastPersistenceError?: string | null;
  /** Fase 27: expulsiones por tope contadas y persistidas, nunca silenciosas. */
  projectsEvictedTotal?: number;
  lastEvictedProject?: { name: string; projectId: string; at: string } | null;
}

export function normalizeOwnerUid(ownerUid?: string): string {
  const clean = ownerUid?.trim();
  return clean && clean !== 'local' ? clean : 'local';
}

export function safeOwnerSlug(ownerUid: string): string {
  if (ownerUid === 'local') return 'local';
  const digest = crypto.createHash('sha256').update(ownerUid).digest('hex').slice(0, 12);
  const prefix = ownerUid.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 18) || 'user';
  return `u-${prefix}-${digest}`;
}

export function computeFileSha256(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function computeBufferSha256(bytes: Buffer | string): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function writeBackupManifest(backupPath: string, manifest: BackupManifest): void {
  const manifestPath = `${backupPath}.manifest.json`;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
}

export function stableProjectId(ownerUid: string, resolvedPath: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${ownerUid}::${resolvedPath}`)
    .digest('hex')
    .slice(0, 16);
  return `proj-${hash}`;
}

export const IGNORED_DIRS = new Set([
  '.git',
  '.venv',
  '__pycache__',
  'node_modules',
  'dist',
  'build',
  '.pytest_cache',
  '.mypy_cache',
]);

export function buildForbiddenSystemPaths(): string[] {
  const base = [
    '/',
    '/bin',
    '/boot',
    '/dev',
    '/etc',
    '/lib',
    '/lib64',
    '/proc',
    '/root',
    '/run',
    '/sbin',
    '/sys',
    '/usr',
    '/var',
  ];
  const home = os.homedir();
  if (home && home !== '/') {
    base.push(
      path.join(home, '.ssh'),
      path.join(home, '.aws'),
      path.join(home, '.gnupg'),
      path.join(home, '.config'),
      path.join(home, '.kube'),
      path.join(home, '.docker')
    );
  }
  return Array.from(new Set(base.map((p) => path.resolve(p))));
}

export const FORBIDDEN_SYSTEM_PATHS: string[] = buildForbiddenSystemPaths();

export function isForbiddenSystemPath(resolvedPath: string): boolean {
  const normalized = path.resolve(resolvedPath);
  if (normalized.startsWith(`${SANDBOX_ROOT}${path.sep}`)) {
    return false;
  }
  return FORBIDDEN_SYSTEM_PATHS.some((forbidden) => {
    if (forbidden === '/') {
      return normalized === '/';
    }
    return normalized === forbidden || normalized.startsWith(`${forbidden}${path.sep}`);
  });
}

export const SENSITIVE_FILENAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  'providers.json',
  'secrets.json',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  '.npmrc',
  '.pypirc',
  '.netrc',
  'service-account.json',
  'service_account.json',
]);

export const SENSITIVE_SUFFIXES = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore'];

// Fase 14.6: las plantillas .env.example/.sample/.template son seguras
// (solo placeholders, sin secretos) y no bloquean respaldo ni lectura;
// .env y variantes reales (.env.local, .env.production…) siguen protegidos.
export const SAFE_ENV_TEMPLATE_FILENAMES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
]);

export function isSensitiveFilename(filename: string): boolean {
  // Fase 22: sin importar mayúsculas (.ENV, ID_RSA, .NPMRC…).
  // Fase 27: también .envrc, claves SSH id_* (la .pub es pública y pasa),
  // credenciales JSON con prefijo y certificados .p12/.pfx/.jks/.keystore.
  const lower = filename.toLowerCase();
  if (SAFE_ENV_TEMPLATE_FILENAMES.has(lower)) return false;
  if (lower.endsWith('.pub')) return false;
  return (
    SENSITIVE_FILENAMES.has(lower) ||
    lower === '.envrc' ||
    lower.startsWith('.env.') ||
    lower.startsWith('id_rsa') ||
    lower.startsWith('id_ed25519') ||
    lower.startsWith('id_ecdsa') ||
    lower.startsWith('id_dsa') ||
    (lower.includes('service-account') && lower.endsWith('.json')) ||
    (lower.includes('service_account') && lower.endsWith('.json')) ||
    (lower.startsWith('firebase-adminsdk') && lower.endsWith('.json')) ||
    (lower.includes('credentials') && lower.endsWith('.json')) ||
    (lower.includes('secrets') && lower.endsWith('.json')) ||
    SENSITIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
  );
}

export function formatTimestamp(): string {
  const now = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const micro = String(now.getMilliseconds() * 1000).padStart(6, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}_${micro}`;
}

export interface WorkspaceActor {
  agentId?: string;
  agentName?: string;
  summary?: string;
  projectId?: string;
  sessionId?: string;
  runId?: string;
  executionId?: string;
  taskId?: string;
  source?: LiveStudioSyncSource;
  versionNumber?: number;
  skipSync?: boolean;
}
