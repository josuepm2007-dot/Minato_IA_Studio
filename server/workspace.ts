// Fachada pública de workspace.ts (Fase 4).
// La implementación vive en server/workspace/ por dominios; esta fachada
// reexporta exactamente la API pública histórica para que ningún
// importador cambie.
export {
  ARTIFACTS_ROOT,
  BACKUPS_ROOT,
  EXPORTS_ROOT,
  FORBIDDEN_SYSTEM_PATHS,
  IGNORED_DIRS,
  IS_EPHEMERAL_CONTAINER,
  IS_EPHEMERAL_TMP_STORAGE,
  SANDBOX_ROOT,
  SENSITIVE_FILENAMES,
  SENSITIVE_SUFFIXES,
  VERSIONS_ROOT,
  WorkspaceProjectError,
  isForbiddenSystemPath,
  isSensitiveFilename,
} from './workspace/foundation.ts';
export type {
  WorkspaceActor,
  ZipImportDuplicateInfo,
  ZipImportOptions,
  ZipImportProgress,
  ZipImportReport,
} from './workspace/foundation.ts';
export { WorkspaceManager } from './workspace/managerFiles.ts';
