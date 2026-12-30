import type { GlobalSession, AgentProfile, ModelCatalogEntry, StoredDocumentItem, ProjectRecord, StudioSettings, LiveStudioSyncStatus, LiveStudioCompileState, LiveStudioExecutionState, LiveStudioPreviewState, LiveStudioSyncErrorRecord, LiveStudioRollbackSummary, LiveStudioSyncConflict, AgentRunStatus, TeamAdaptationEvent } from '../../types';
import type { SavedProviderRecord } from '../../utils/providerStorage';

export interface GlobalChatTabProps {
  ownerUid?: string;
  sessions: GlobalSession[];
  agents: AgentProfile[];
  availableProviders: string[];
  modelCatalog?: ModelCatalogEntry[];
  documents: StoredDocumentItem[];
  activeProjectPath: string;
  activeProjectId?: string;
  projectRecords?: ProjectRecord[];
  settings: StudioSettings;
  getSavedProvidersForSync: () => SavedProviderRecord[];
  onRefreshSessions: () => Promise<void>;
  onRefreshTasks: () => Promise<void>;
  onRefreshWorkspace?: () => Promise<void>;
  onSyncProjectUpsert?: (project: ProjectRecord) => Promise<unknown>;
  onOpenMemoryManager: (targetProjectPath?: string) => void;
  onOpenLiveStudio?: (projectPath?: string) => void | Promise<void>;
  onOpenInProjects?: (projectId: string, projectPath: string) => void | Promise<void>;
  onOpenIntelligence?: () => void;
  onSendSynthesisToCodingAgent: (synthesisPrompt: string) => void;
  onAlert: (title: string, message: string) => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onPrompt: (
    title: string,
    message: string,
    defaultValue?: string
  ) => Promise<string | null>;
  onStatusMessage: (msg: string) => void;
  onBusyChange: (busy: boolean) => void;
  externalRepairDraft?: {
    id: string;
    prompt: string;
    projectPath?: string;
    projectId?: string;
  } | null;
  onConsumeExternalRepairDraft?: () => void;
  /** Fase 21: documento adjuntado desde Documentos, de verdad. */
  pendingDocumentAttach?: { id: string; docId: string; filename: string } | null;
  onConsumePendingDocumentAttach?: () => void;
}

export interface LiveStudioChatSyncContextView {
  ownerUid: string;
  projectId: string;
  projectPath: string;
  projectName: string;
  syncStatus: LiveStudioSyncStatus;
  compileState: LiveStudioCompileState;
  executionState: LiveStudioExecutionState;
  previewState: LiveStudioPreviewState;
  lastSequence: number;
  unresolvedErrors: LiveStudioSyncErrorRecord[];
  lastRollback?: LiveStudioRollbackSummary;
  unresolvedConflicts: LiveStudioSyncConflict[];
  promptSummary: string;
  updatedAt: string;
}

export const STATUS_BADGE: Record<
  AgentRunStatus,
  { label: string; colorClass: string }
> = {
  disconnected: { label: 'Desconectado', colorClass: 'text-slate-400' },
  connecting: { label: 'Conectando...', colorClass: 'text-sky-400' },
  available: { label: 'Disponible', colorClass: 'text-slate-300' },
  working: { label: 'Trabajando...', colorClass: 'text-indigo-300' },
  waiting: { label: 'Esperando', colorClass: 'text-amber-300' },
  blocked: { label: 'Bloqueado', colorClass: 'text-rose-300' },
  warning: { label: 'Advertencia', colorClass: 'text-amber-300' },
  repairing: { label: 'Reparando...', colorClass: 'text-amber-300' },
  verifying: { label: 'Verificando...', colorClass: 'text-cyan-300' },
  completed: { label: 'Completado', colorClass: 'text-emerald-400' },
  error: { label: 'Error', colorClass: 'text-rose-400' },
  cancelled: { label: 'Cancelado', colorClass: 'text-amber-400' },
};

export function dedupeTeamAdaptations(items: TeamAdaptationEvent[]): TeamAdaptationEvent[] {
  const seen = new Set<string>();
  const out: TeamAdaptationEvent[] = [];
  for (const item of items) {
    if (!item) continue;
    const dedupeKey =
      item.id && item.id.trim()
        ? item.id.trim()
        : `${item.agentId}:${item.action}:${item.waveIndex}:${item.roundNumber ?? 0}:${item.timestamp ?? ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(item);
  }
  return out;
}

