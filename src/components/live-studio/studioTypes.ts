import type { LiveStudioSyncConflict } from '../../types';

export type StudioViewMode = 'split' | 'preview' | 'code';
export type ViewportSize = 'desktop' | 'tablet' | 'mobile';
export type ConsoleTabId = 'activity' | 'errors' | 'build' | 'tests' | 'terminal';

export interface OpenEditorTab {
  path: string;
  projectPath?: string;
  content: string;
  savedContent: string;
  savedSha256?: string;
  conflict?: LiveStudioSyncConflict;
  loading?: boolean;
}

export interface DiagnosticIssue {
  file: string;
  line: number;
  message: string;
  severity?: 'error' | 'warning';
}

export interface PreviewRuntimeMessage {
  id: string;
  kind: 'error' | 'warn';
  category?: string;
  message: string;
  detail?: string;
  timestamp: string;
}

export interface PreviewArchitectureSummary {
  kind: 'frontend' | 'backend' | 'fullstack' | 'unknown';
  stack: string[];
  hasFrontendEntry: boolean;
  hasBackendEntry: boolean;
  backendCandidate?: {
    entryFile: string;
    runtime: 'node' | 'tsx';
    usesWebSocket: boolean;
    requiresSecrets: boolean;
    missingSecretHints: string[];
    safeToSpawn: boolean;
    reason?: string;
  };
  apiRoutesDetected: string[];
  firebase: {
    status: 'not-used' | 'configured' | 'incomplete' | 'duplicate-init';
    projectId?: string;
    warnings: string[];
  };
}

export interface PreviewBackendSummary {
  state: 'stopped' | 'starting' | 'running' | 'error' | 'blocked';
  projectPath: string;
  entryFile?: string;
  runtime?: 'node' | 'tsx';
  port?: number;
  error?: string;
  usesWebSocket: boolean;
  requiresSecrets: boolean;
  missingSecretHints: string[];
  logCount: number;
}

