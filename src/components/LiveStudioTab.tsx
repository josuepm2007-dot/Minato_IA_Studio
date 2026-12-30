import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Globe,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  Wrench,
} from 'lucide-react';
import type {
  BackupEntry,
  FileChangeAttribution,
  LiveStudioActivityEvent,
  LiveStudioFileSyncRecord,
  LiveStudioProjectSyncState,
  LiveStudioRollbackSummary,
  LiveStudioStateSnapshot,
  LiveStudioSyncConflict,
  LiveStudioSyncErrorRecord,
  LiveStudioSyncStatus,
  WorkspaceSearchMatch,
} from '../types';
import { apiFetch, readJsonResponse, requestServerApproval } from '../utils/http';
import type { SavedProviderRecord } from '../utils/providerStorage';
import {
  buildFileTree,
  detectLanguageLabel,
  DiffBackupModal,
  highlightLineTokens,
} from './live-studio/codeUtils';
import type { ConsoleTabId, DiagnosticIssue, OpenEditorTab, PreviewArchitectureSummary, PreviewBackendSummary, PreviewRuntimeMessage, StudioViewMode, ViewportSize } from './live-studio/studioTypes';
import { StudioHeader } from './live-studio/StudioHeader';
import { StudioExplorer } from './live-studio/StudioExplorer';
import { StudioEditorPane } from './live-studio/StudioEditorPane';
import { StudioConsole } from './live-studio/StudioConsole';

interface LiveStudioTabProps {
  activeProjectPath: string;
  activeProjectId?: string;
  getSavedProvidersForSync?: () => SavedProviderRecord[];
  onRefreshWorkspace: () => Promise<void>;
  onRefreshBackups: () => Promise<void>;
  onNavigateToGlobalChat: () => void;
  onSendDiagnosticsToGlobalChat?: (
    prompt: string,
    projectPath?: string,
    projectId?: string
  ) => void;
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
}


export function LiveStudioTab({
  activeProjectPath,
  activeProjectId,
  getSavedProvidersForSync,
  onRefreshWorkspace,
  onRefreshBackups,
  onNavigateToGlobalChat,
  onSendDiagnosticsToGlobalChat,
  onAlert,
  onConfirm,
  onPrompt,
  onStatusMessage,
}: LiveStudioTabProps) {
  const [snapshot, setSnapshot] = useState<LiveStudioStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<StudioViewMode>('split');
  const [viewport, setViewport] = useState<ViewportSize>('desktop');
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [consoleTab, setConsoleTab] = useState<ConsoleTabId>('activity');
  const [consoleHeight, setConsoleHeight] = useState(172);
  const [explorerWidth, setExplorerWidth] = useState(228);
  const [splitRatio, setSplitRatio] = useState(0.56);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);

  // Explorer & search
  const [fileFilter, setFileFilter] = useState('');
  const [searchMode, setSearchMode] = useState<'files' | 'code'>('files');
  const [codeMatches, setCodeMatches] = useState<WorkspaceSearchMatch[]>([]);
  const [searchingCode, setSearchingCode] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});

  // Code Editor tabs & find
  const [openTabs, setOpenTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState('');
  const [savingPath, setSavingPath] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1 });

  // Diff / Backup compare modal
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [diffBackupId, setDiffBackupId] = useState('');
  const [diffPatch, setDiffPatch] = useState('');
  const [diffLoading, setDiffLoading] = useState(false);

  // Console execution outputs
  const [buildOutput, setBuildOutput] = useState('');
  const [buildOk, setBuildOk] = useState<boolean | null>(null);
  const [testsOutput, setTestsOutput] = useState('');
  const [testsOk, setTestsOk] = useState<boolean | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticIssue[]>([]);
  const [previewErrors, setPreviewErrors] = useState<PreviewRuntimeMessage[]>([]);
  const [runningAction, setRunningAction] = useState<string>('');
  const [repairingStudio, setRepairingStudio] = useState(false);
  const [terminalCmd, setTerminalCmd] = useState('git status');
  const [terminalOutput, setTerminalOutput] = useState('');
  const [runningTerminal, setRunningTerminal] = useState(false);

  // Full-stack architecture & isolated backend state
  const [architecture, setArchitecture] = useState<PreviewArchitectureSummary | null>(null);
  const [backendStatus, setBackendStatus] = useState<PreviewBackendSummary | null>(null);
  const [backendBusy, setBackendBusy] = useState(false);
  const [recoveringWorkspace, setRecoveringWorkspace] = useState(false);
  const recoverZipInputRef = useRef<HTMLInputElement | null>(null);
  const [recoveryInfo, setRecoveryInfo] = useState<{
    needed: boolean;
    requestedProjectId?: string;
    requestedProjectPath?: string;
    error?: string;
    outcome?: 'full' | 'partial' | 'metadata_only' | 'pending_source_import';
    sourceKind?: string;
    message?: string;
  }>({ needed: false });

  // Real-time bidirectional sync state & SSE sequence tracking
  const [syncState, setSyncState] = useState<LiveStudioProjectSyncState | null>(null);
  const [sseStatus, setSseStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [resolvingConflictId, setResolvingConflictId] = useState('');
  const lastSequenceRef = useRef<number>(0);
  const seenRuntimeErrorRef = useRef<Map<string, number>>(new Map());

  // Preview iframe reload, isolated token & entry selection
  const [previewVersion, setPreviewVersion] = useState(1);
  const [selectedPreviewEntry, setSelectedPreviewEntry] = useState('');
  const [previewIframeSrc, setPreviewIframeSrc] = useState('');
  const [previewLoadError, setPreviewLoadError] = useState('');
  const previewBridgeNonceRef = useRef<string>('');
  const packageRepairOfferedRef = useRef<Set<string>>(new Set());
  const previewRenewTimerRef = useRef<number | null>(null);
  const lastSyncedProjectPathRef = useRef<string>('');
  const reloadTimerRef = useRef<number | null>(null);
  const stateRefreshTimerRef = useRef<number | null>(null);
  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const codeHighlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const schedulePreviewReload = useCallback(() => {
    if (reloadTimerRef.current) {
      window.clearTimeout(reloadTimerRef.current);
    }
    reloadTimerRef.current = window.setTimeout(() => {
      reloadTimerRef.current = null;
      setPreviewErrors([]);
      setPreviewVersion((v) => v + 1);
    }, 350);
  }, []);

  useEffect(() => {
    return () => {
      if (reloadTimerRef.current) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
      if (stateRefreshTimerRef.current) {
        window.clearTimeout(stateRefreshTimerRef.current);
        stateRefreshTimerRef.current = null;
      }
      if (previewRenewTimerRef.current) {
        window.clearTimeout(previewRenewTimerRef.current);
        previewRenewTimerRef.current = null;
      }
    };
  }, []);

  const refreshState = useCallback(async () => {
    const params = new URLSearchParams();
    if (activeProjectPath) params.set('projectPath', activeProjectPath);
    if (activeProjectId) params.set('projectId', activeProjectId);
    const qs = params.toString();
    const url = qs ? `/api/live-studio/state?${qs}` : '/api/live-studio/state';
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await apiFetch(url);
        const data = await readJsonResponse<
          LiveStudioStateSnapshot & {
            activeProjectId?: string;
            syncState?: LiveStudioProjectSyncState | null;
            recoveryOutcome?: 'full' | 'partial' | 'metadata_only' | 'pending_source_import';
            recoverySourceKind?: string;
            recoveryMessage?: string;
            recoveryNeeded?: boolean;
            requestedProjectId?: string;
            requestedProjectPath?: string;
            recoveryError?: string;
          }
        >(res, 'Error cargando estado de Live Studio.');
        setSnapshot(data);
        if (data.syncState) {
          setSyncState(data.syncState);
          lastSequenceRef.current = Math.max(
            lastSequenceRef.current,
            data.syncState.lastSequence || 0
          );
          const serverConflicts = (data.syncState.conflicts || []).filter((c) => !c.resolved);
          if (serverConflicts.length > 0) {
            setOpenTabs((prev) =>
              prev.map((tab) => {
                const match = serverConflicts.find((c) => c.filePath === tab.path);
                return match ? { ...tab, conflict: match } : tab;
              })
            );
          }
        }
        setRecoveryInfo({
          needed: Boolean(data.recoveryNeeded),
          requestedProjectId: data.requestedProjectId || data.activeProjectId,
          requestedProjectPath: data.requestedProjectPath || data.activePath,
          error: data.recoveryError,
          outcome: data.recoveryOutcome,
          sourceKind: data.recoverySourceKind,
          message: data.recoveryMessage,
        });
        setPreviewLoadError('');
        setLoading(false);
        return;
      } catch (err: unknown) {
        lastErr = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
    }
    setPreviewLoadError(
      lastErr instanceof Error ? lastErr.message : 'Error cargando estado de Live Studio.'
    );
    setLoading(false);
  }, [activeProjectPath, activeProjectId]);

  const scheduleStateRefresh = useCallback(() => {
    if (stateRefreshTimerRef.current) {
      window.clearTimeout(stateRefreshTimerRef.current);
    }
    stateRefreshTimerRef.current = window.setTimeout(() => {
      stateRefreshTimerRef.current = null;
      refreshState().catch(() => {});
    }, 250);
  }, [refreshState]);

  useEffect(() => {
    refreshState();
  }, [refreshState, activeProjectPath, activeProjectId]);

  const handleRecoverRequestedProject = useCallback(async () => {
    const pid = recoveryInfo.requestedProjectId || activeProjectId || '';
    if (!pid || recoveringWorkspace) return;
    setRecoveringWorkspace(true);
    try {
      const res = await apiFetch('/api/workspace/projects/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: pid,
          name:
            recoveryInfo.requestedProjectPath?.split('/').pop() ||
            pid,
          description: 'Workspace recuperado directamente desde Live Studio.',
          projectType: 'web',
          techStack: [],
        }),
      });
      const data = await readJsonResponse<{
        project?: { name?: string; path?: string; projectId?: string };
        recoveryReport?: {
          outcome?: 'full' | 'partial' | 'metadata_only' | 'pending_source_import';
          sourceKind?: string;
          message?: string;
        };
      }>(res, 'No se pudo recuperar el workspace del proyecto.');
      const report = data.recoveryReport;
      setRecoveryInfo({
        needed: false,
        requestedProjectId: data.project?.projectId || pid,
        requestedProjectPath: data.project?.path,
        outcome: report?.outcome,
        sourceKind: report?.sourceKind,
        message: report?.message,
      });
      onStatusMessage(
        report?.message ||
          `Workspace "${data.project?.name || pid}" recuperado en Live Studio.`
      );
      await onRefreshWorkspace();
      await refreshState();
    } catch (err: unknown) {
      await onAlert(
        'Recuperar workspace',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRecoveringWorkspace(false);
    }
  }, [
    recoveryInfo,
    activeProjectId,
    recoveringWorkspace,
    onRefreshWorkspace,
    refreshState,
    onStatusMessage,
    onAlert,
  ]);

  const handleRecoverProjectFromZip = useCallback(
    async (file: File) => {
      const pid = recoveryInfo.requestedProjectId || activeProjectId || '';
      if (!pid || recoveringWorkspace) return;
      setRecoveringWorkspace(true);
      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await apiFetch(
          `/api/workspace/projects/${encodeURIComponent(pid)}/recover-from-zip`,
          { method: 'POST', body: formData }
        );
        const data = await readJsonResponse<{
          project?: { name?: string; path?: string; projectId?: string };
          recoveryReport?: {
            outcome?: 'full' | 'partial' | 'metadata_only' | 'pending_source_import';
            sourceKind?: string;
            message?: string;
          };
        }>(res, 'No se pudo restaurar el código fuente desde el ZIP.');
        setRecoveryInfo({
          needed: false,
          requestedProjectId: data.project?.projectId || pid,
          requestedProjectPath: data.project?.path,
          outcome: data.recoveryReport?.outcome,
          sourceKind: data.recoveryReport?.sourceKind,
          message: data.recoveryReport?.message,
        });
        onStatusMessage(
          data.recoveryReport?.message ||
            `Código fuente restaurado desde ${file.name} en Live Studio.`
        );
        await onRefreshWorkspace();
        await refreshState();
      } catch (err: unknown) {
        await onAlert(
          'Importar ZIP original',
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        setRecoveringWorkspace(false);
        if (recoverZipInputRef.current) recoverZipInputRef.current.value = '';
      }
    },
    [
      recoveryInfo.requestedProjectId,
      activeProjectId,
      recoveringWorkspace,
      onRefreshWorkspace,
      refreshState,
      onStatusMessage,
      onAlert,
    ]
  );

  const refreshArchitecture = useCallback(async () => {
    try {
      const targetPath = snapshot?.activePath || activeProjectPath;
      const params = new URLSearchParams();
      if (targetPath) params.set('projectPath', targetPath);
      if (activeProjectId) params.set('projectId', activeProjectId);
      const qs = params.toString();
      const res = await apiFetch(
        qs ? `/api/live-studio/architecture?${qs}` : '/api/live-studio/architecture'
      );
      if (!res.ok) {
        setArchitecture(null);
        setBackendStatus(null);
        return;
      }
      const data = await readJsonResponse<{
        architecture?: PreviewArchitectureSummary;
        backend?: PreviewBackendSummary;
      }>(res, 'Error leyendo arquitectura del proyecto.');
      setArchitecture(data.architecture || null);
      setBackendStatus(data.backend || null);
    } catch {
      setArchitecture(null);
      setBackendStatus(null);
    }
  }, [snapshot?.activePath, activeProjectPath, activeProjectId]);

  useEffect(() => {
    if (!snapshot?.activePath) {
      setArchitecture(null);
      setBackendStatus(null);
      return;
    }
    void refreshArchitecture();
  }, [snapshot?.activePath, refreshArchitecture]);

  const handleBackendAction = useCallback(
    async (action: 'start' | 'stop' | 'restart') => {
      if (backendBusy) return;
      setBackendBusy(true);
      try {
        const res = await apiFetch(`/api/live-studio/backend/${action}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectPath: snapshot?.activePath || activeProjectPath || undefined,
            projectId: activeProjectId || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          backend?: PreviewBackendSummary;
          error?: string;
        };
        if (data.backend) {
          setBackendStatus(data.backend);
          if (data.backend.state === 'running') {
            onStatusMessage(
              `Backend aislado activo en puerto interno ${data.backend.port ?? ''}.`
            );
            setPreviewVersion((v) => v + 1);
          } else if (data.backend.state === 'stopped') {
            onStatusMessage('Backend aislado detenido.');
          } else if (data.backend.error) {
            setPreviewErrors((prev) => [
              {
                id: `be_${Date.now()}`,
                kind: 'error',
                category:
                  data.backend?.state === 'blocked'
                    ? 'sandbox_error'
                    : 'backend_start_error',
                message: data.backend?.error || 'Error iniciando backend aislado.',
                timestamp: new Date().toISOString(),
              },
              ...prev.slice(0, 50),
            ]);
          }
        } else if (data.error) {
          setPreviewErrors((prev) => [
            {
              id: `be_${Date.now()}`,
              kind: 'error',
              category: 'backend_start_error',
              message: data.error || 'Error gestionando backend aislado.',
              timestamp: new Date().toISOString(),
            },
            ...prev.slice(0, 50),
          ]);
        }
      } catch (err: unknown) {
        setPreviewErrors((prev) => [
          {
            id: `be_${Date.now()}`,
            kind: 'error',
            category: 'backend_connection_error',
            message: err instanceof Error ? err.message : String(err),
            timestamp: new Date().toISOString(),
          },
          ...prev.slice(0, 50),
        ]);
      } finally {
        setBackendBusy(false);
      }
    },
    [backendBusy, onStatusMessage]
  );

  // Real-time SSE sync feed with sequence tracking, reconnect & dirty-tab conflict protection
  useEffect(() => {
    let controller: AbortController | null = null;
    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let backoffTimer: number | null = null;
    let resolveBackoff: (() => void) | null = null;
    let cancelled = false;
    let reconnectAttempt = 0;

    const syncOpenFileFromDisk = (relPath: string, expectedProjectPath: string, modifiedBy: string) => {
      const p = new URLSearchParams({ path: relPath });
      if (expectedProjectPath) p.set('projectPath', expectedProjectPath);
      apiFetch(`/api/workspace/file?${p.toString()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { content?: string; sha256?: string } | null) => {
          if (cancelled || !data || typeof data.content !== 'string') return;
          if (
            expectedProjectPath &&
            lastSyncedProjectPathRef.current &&
            lastSyncedProjectPathRef.current !== expectedProjectPath
          ) {
            return;
          }
          const diskContent = data.content;
          const diskSha256 = data.sha256 || '';
          setOpenTabs((prev) =>
            prev.map((t) => {
              if (t.path !== relPath) return t;
              if (t.projectPath && expectedProjectPath && t.projectPath !== expectedProjectPath) {
                return t;
              }
              const tabIsDirty = t.content !== t.savedContent;
              if (!tabIsDirty) {
                return {
                  ...t,
                  content: diskContent,
                  savedContent: diskContent,
                  savedSha256: diskSha256 || t.savedSha256,
                  conflict: undefined,
                };
              }
              if (diskContent === t.content) {
                return {
                  ...t,
                  savedContent: diskContent,
                  savedSha256: diskSha256 || t.savedSha256,
                  conflict: undefined,
                };
              }
              // Dirty buffer diverged from external write: preserve unsaved user edits and raise inline conflict
              const conflict: LiveStudioSyncConflict = {
                id: `local-${Date.now()}`,
                ownerUid: syncState?.ownerUid || 'local',
                projectId: syncState?.projectId || activeProjectId,
                projectPath: expectedProjectPath || '',
                filePath: relPath,
                clientContent: t.content,
                clientSha256: t.savedSha256 || '',
                diskContent,
                diskSha256,
                modifiedBy,
                detectedAt: new Date().toISOString(),
                resolved: false,
              };
              onStatusMessage(`Conflicto detectado en ${relPath}: archivo editado externamente (${modifiedBy}).`);
              return { ...t, conflict };
            })
          );
        })
        .catch(() => {});
    };

    const connectSse = async () => {
      while (!cancelled) {
        controller = new AbortController();
        setSseStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
        try {
          const sseParams = new URLSearchParams();
          const scopedPath = snapshot?.activePath || activeProjectPath || '';
          const scopedId = snapshot?.activeProjectId || activeProjectId || '';
          if (scopedPath) sseParams.set('projectPath', scopedPath);
          if (scopedId) sseParams.set('projectId', scopedId);
          if (lastSequenceRef.current > 0) {
            sseParams.set('afterSequence', String(lastSequenceRef.current));
          }
          const sseQs = sseParams.toString();
          const res = await apiFetch(
            sseQs ? `/api/live-studio/events?${sseQs}` : '/api/live-studio/events',
            { signal: controller.signal }
          );
          if (!res.ok || !res.body) {
            throw new Error(`SSE status ${res.status}`);
          }
          reconnectAttempt = 0;
          setSseStatus('connected');
          const reader = res.body.getReader();
          activeReader = reader;
          const decoder = new TextDecoder('utf-8');
          let buffer = '';
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              let frameSeq = 0;
              for (const rawLine of frame.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (line.startsWith('id:')) {
                  const parsedId = Number(line.slice(3).trim());
                  if (Number.isFinite(parsedId) && parsedId > 0) {
                    frameSeq = parsedId;
                    lastSequenceRef.current = Math.max(lastSequenceRef.current, parsedId);
                  }
                  continue;
                }
                if (!line.startsWith('data:')) continue;
                const jsonStr = line.slice(5).trim();
                if (!jsonStr) continue;
                try {
                  const payload = JSON.parse(jsonStr) as {
                    event?: string;
                    sequence?: number;
                    projectPath?: string;
                    projectId?: string;
                    syncState?: LiveStudioProjectSyncState;
                    fileRecord?: LiveStudioFileSyncRecord;
                    errorRecord?: LiveStudioSyncErrorRecord;
                    conflict?: LiveStudioSyncConflict;
                    rollback?: LiveStudioRollbackSummary;
                    activity?: LiveStudioActivityEvent;
                  };
                  const seqNum = payload.sequence || frameSeq || payload.syncState?.lastSequence || 0;
                  if (seqNum > 0) {
                    lastSequenceRef.current = Math.max(lastSequenceRef.current, seqNum);
                  }
                  const targetProj = snapshot?.activePath || activeProjectPath || '';
                  const payloadMatchesProject =
                    !payload.projectPath ||
                    !targetProj ||
                    payload.projectPath === targetProj;

                  if (payload.syncState && payloadMatchesProject) {
                    setSyncState(payload.syncState);
                  }

                  if (payload.event === 'file_sync' && payloadMatchesProject) {
                    scheduleStateRefresh();
                    if (payload.fileRecord?.path) {
                      syncOpenFileFromDisk(
                        payload.fileRecord.path,
                        payload.projectPath || targetProj,
                        payload.fileRecord.agentName || payload.fileRecord.source || 'agent'
                      );
                    }
                    if (payload.syncState?.previewState === 'stale') {
                      schedulePreviewReload();
                    }
                  } else if (payload.event === 'preview_status' && payloadMatchesProject) {
                    if (payload.syncState?.previewState === 'current') {
                      schedulePreviewReload();
                    }
                  } else if (payload.event === 'rollback' && payloadMatchesProject) {
                    scheduleStateRefresh();
                    schedulePreviewReload();
                    if (payload.rollback) {
                      onStatusMessage(
                        `Rollback en Live Studio (${payload.rollback.restoredFiles} archivo(s)): ${payload.rollback.reason || payload.rollback.label || 'restaurado'}`
                      );
                    }
                  } else if (payload.event === 'sync_conflict' && payloadMatchesProject && payload.conflict) {
                    const srvConflict = payload.conflict;
                    setOpenTabs((prev) =>
                      prev.map((t) =>
                        t.path === srvConflict.filePath ? { ...t, conflict: srvConflict } : t
                      )
                    );
                  } else if (payload.event === 'repair_progress' && payloadMatchesProject) {
                    scheduleStateRefresh();
                  } else if (payload.event === 'sync_error' && payloadMatchesProject) {
                    scheduleStateRefresh();
                  } else if (payload.event === 'activity' && payload.activity && payloadMatchesProject) {
                    const act = payload.activity;
                    setSnapshot((prev) =>
                      prev
                        ? {
                            ...prev,
                            activityLog: [act, ...prev.activityLog].slice(0, 80),
                          }
                        : prev
                    );
                    if (
                      act.type === 'file_created' ||
                      act.type === 'file_modified' ||
                      act.type === 'folder_created' ||
                      act.type === 'path_renamed' ||
                      act.type === 'path_deleted' ||
                      act.type === 'backup_restored' ||
                      act.type === 'build' ||
                      act.type === 'preview'
                    ) {
                      scheduleStateRefresh();
                      schedulePreviewReload();
                      if (
                        (act.type === 'file_modified' || act.type === 'backup_restored') &&
                        act.path
                      ) {
                        syncOpenFileFromDisk(
                          act.path,
                          act.projectPath || targetProj,
                          act.agentName || act.source || 'workspace'
                        );
                      }
                    }
                  }
                } catch {
                  // ignore malformed frame
                }
              }
            }
          }
        } catch {
          // reconnect below unless cancelled
        } finally {
          if (activeReader) {
            activeReader.cancel().catch(() => {});
            activeReader = null;
          }
        }
        if (cancelled) break;
        setSseStatus('reconnecting');
        reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
        const backoffMs = Math.min(10_000, 1000 * Math.pow(1.6, reconnectAttempt - 1));
        await new Promise<void>((resolve) => {
          resolveBackoff = resolve;
          backoffTimer = window.setTimeout(() => {
            backoffTimer = null;
            resolveBackoff = null;
            resolve();
          }, backoffMs);
        });
      }
    };

    void connectSse();
    return () => {
      cancelled = true;
      controller?.abort();
      if (activeReader) {
        activeReader.cancel().catch(() => {});
        activeReader = null;
      }
      if (backoffTimer !== null) {
        window.clearTimeout(backoffTimer);
        backoffTimer = null;
      }
      if (resolveBackoff) {
        const done = resolveBackoff;
        resolveBackoff = null;
        done();
      }
    };
  }, [
    activeProjectPath,
    activeProjectId,
    snapshot?.activePath,
    snapshot?.activeProjectId,
    onStatusMessage,
    schedulePreviewReload,
    scheduleStateRefresh,
  ]);

  // Listen to preview iframe postMessage runtime errors/warnings (verified by bridgeNonce from opaque sandbox origin)
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== 'null' && ev.origin !== window.location.origin) return;
      const data = ev.data as {
        type?: string;
        nonce?: string;
        kind?: 'error' | 'warn';
        category?: string;
        message?: string;
        detail?: string;
        timestamp?: string;
      };
      if (!data || data.type !== 'minato-preview-event') return;
      if (
        !previewBridgeNonceRef.current ||
        data.nonce !== previewBridgeNonceRef.current
      ) {
        return;
      }
      const msgText = String(data.message || 'Error en vista previa');
      if (
        data.kind === 'warn' &&
        (/cdn\.tailwindcss\.com\s+should\s+not\s+be\s+used\s+in\s+production/i.test(
          msgText
        ) ||
          /React\s+Router\s+Future\s+Flag\s+Warning/i.test(msgText))
      ) {
        return;
      }
      setPreviewErrors((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: data.kind === 'warn' ? 'warn' : 'error',
          category: typeof data.category === 'string' ? data.category : undefined,
          message: msgText,
          detail: data.detail,
          timestamp: data.timestamp || new Date().toISOString(),
        },
        ...prev.slice(0, 50),
      ]);

      // Report genuine preview runtime errors to backend sync coordinator (deduplicated per 4s)
      if (data.kind !== 'warn') {
        const targetProj = snapshot?.activePath || activeProjectPath || '';
        const targetId = snapshot?.activeProjectId || activeProjectId || '';
        if (targetProj || targetId) {
          const dedupKey = `${targetProj}:${data.category || 'runtime'}:${msgText}`;
          const now = Date.now();
          const lastSeen = seenRuntimeErrorRef.current.get(dedupKey) || 0;
          if (now - lastSeen > 4000) {
            seenRuntimeErrorRef.current.set(dedupKey, now);
            if (seenRuntimeErrorRef.current.size > 40) {
              seenRuntimeErrorRef.current.clear();
              seenRuntimeErrorRef.current.set(dedupKey, now);
            }
            apiFetch('/api/live-studio/sync/runtime-error', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                projectPath: targetProj || undefined,
                projectId: targetId || undefined,
                source: 'runtime',
                category: typeof data.category === 'string' ? data.category : 'preview_runtime',
                severity: 'error',
                message: msgText.slice(0, 1900),
                detail: data.detail ? String(data.detail).slice(0, 3800) : undefined,
              }),
            }).catch(() => {});
          }
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [snapshot?.activePath, snapshot?.activeProjectId, activeProjectPath, activeProjectId]);

  const openFileInEditor = useCallback(
    async (relPath: string, expectedProjectPath?: string) => {
      const targetProj = expectedProjectPath || snapshot?.activePath || activeProjectPath;
      const existing = openTabs.find(
        (t) => t.path === relPath && (!t.projectPath || t.projectPath === targetProj)
      );
      if (existing && lastSyncedProjectPathRef.current === targetProj) {
        setActiveTabPath(relPath);
        return;
      }
      setOpenTabs((prev) =>
        prev.some((t) => t.path === relPath && t.projectPath === targetProj)
          ? prev
          : [
              ...prev.filter((t) => !t.projectPath || t.projectPath === targetProj),
              { path: relPath, projectPath: targetProj, content: '', savedContent: '', loading: true },
            ]
      );
      setActiveTabPath(relPath);
      try {
        const fileParams = new URLSearchParams({ path: relPath });
        if (targetProj) {
          fileParams.set('projectPath', targetProj);
        }
        const res = await apiFetch(`/api/workspace/file?${fileParams.toString()}`);
        const data = await readJsonResponse<{ content?: string; sha256?: string }>(
          res,
          'No se pudo leer el archivo.'
        );
        // Ignore stale responses if the user switched projects while reading the file
        if (
          targetProj &&
          lastSyncedProjectPathRef.current &&
          lastSyncedProjectPathRef.current !== targetProj
        ) {
          return;
        }
        const content = data.content || '';
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.path === relPath
              ? {
                  ...t,
                  content,
                  savedContent: content,
                  savedSha256: data.sha256 || t.savedSha256,
                  conflict: undefined,
                  loading: false,
                }
              : t
          )
        );
      } catch (err: unknown) {
        if (
          targetProj &&
          lastSyncedProjectPathRef.current &&
          lastSyncedProjectPathRef.current !== targetProj
        ) {
          return;
        }
        setOpenTabs((prev) => prev.filter((t) => t.path !== relPath));
        await onAlert('Editor', err instanceof Error ? err.message : String(err));
      }
    },
    [onAlert, openTabs, snapshot?.activePath, activeProjectPath]
  );

  // Reset all project-scoped editor & preview state whenever activePath switches externally
  useEffect(() => {
    const currentPath = snapshot?.activePath || '';
    if (!currentPath) return;
    if (lastSyncedProjectPathRef.current && lastSyncedProjectPathRef.current !== currentPath) {
      setOpenTabs([]);
      setActiveTabPath('');
      setSelectedPreviewEntry('');
      setPreviewErrors([]);
      setDiagnostics([]);
      setBuildOutput('');
      setBuildOk(null);
      setTestsOutput('');
      setTestsOk(null);
      setPreviewIframeSrc('');
      setPreviewLoadError('');
      setCodeMatches([]);
      setExpandedDirs({});
      setSyncState(null);
      lastSequenceRef.current = 0;
    }
    lastSyncedProjectPathRef.current = currentPath;
  }, [snapshot?.activePath]);

  // Auto-open entry file when project switches or has no open tabs for THIS project
  useEffect(() => {
    if (!snapshot || snapshot.files.length === 0) return;
    if (
      lastSyncedProjectPathRef.current &&
      lastSyncedProjectPathRef.current !== snapshot.activePath
    ) {
      return;
    }
    const projectTabs = openTabs.filter(
      (t) => !t.projectPath || t.projectPath === snapshot.activePath
    );
    const stillValid = projectTabs.some((t) =>
      snapshot.files.some((f) => f.path === t.path)
    );
    if (projectTabs.length === 0 || !stillValid) {
      const preferred =
        (snapshot.previewEntry &&
          snapshot.files.find((f) => f.path === snapshot.previewEntry)) ||
        snapshot.files.find((f) => f.path === 'index.html') ||
        snapshot.files.find((f) => /(?:^|\/)index\.html?$/i.test(f.path)) ||
        snapshot.files.find((f) => /src\/(App|main)\.(tsx|ts|jsx|js)$/.test(f.path)) ||
        snapshot.files[0];
      if (preferred) {
        openFileInEditor(preferred.path, snapshot.activePath);
      }
    }
  }, [snapshot, openTabs, openFileInEditor]);

  const activePreviewEntry = useMemo(() => {
    if (!snapshot) return '';
    if (
      selectedPreviewEntry &&
      snapshot.htmlEntries?.includes(selectedPreviewEntry)
    ) {
      return selectedPreviewEntry;
    }
    return snapshot.previewEntry || '';
  }, [snapshot, selectedPreviewEntry]);

  useEffect(() => {
    if (previewRenewTimerRef.current) {
      window.clearTimeout(previewRenewTimerRef.current);
      previewRenewTimerRef.current = null;
    }
    if (!snapshot?.activePath || !snapshot.hasIndexHtml) {
      setPreviewIframeSrc('');
      return;
    }
    let cancelled = false;
    setPreviewLoadError('');
    const targetProjectPath = snapshot.activePath || activeProjectPath;

    const issueAndSchedule = async (attempt = 0) => {
      try {
        const res = await apiFetch('/api/live-studio/preview-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entry: activePreviewEntry,
            projectPath: targetProjectPath || undefined,
            projectId: activeProjectId || undefined,
          }),
        });
        const data = await readJsonResponse<{
          previewUrl?: string;
          bridgeNonce?: string;
          expiresAt?: number;
          packageJsonRepair?: { needed?: boolean; error?: string };
          projectPath?: string;
        }>(res, 'No se pudo autenticar la vista previa.');
        if (data.packageJsonRepair?.needed) {
          void offerPackageJsonRepair(
            data.projectPath || targetProjectPath || '',
            data.packageJsonRepair
          );
        }
        if (!cancelled && data.previewUrl) {
          previewBridgeNonceRef.current = data.bridgeNonce || '';
          const sep = data.previewUrl.includes('?') ? '&' : '?';
          setPreviewIframeSrc(`${data.previewUrl}${sep}v=${previewVersion}`);
          setPreviewLoadError('');
          // Automatically renew preview token 2 minutes before expiry (min 30s)
          if (typeof data.expiresAt === 'number' && data.expiresAt > Date.now()) {
            const leadMs = Math.max(30_000, data.expiresAt - Date.now() - 120_000);
            previewRenewTimerRef.current = window.setTimeout(() => {
              previewRenewTimerRef.current = null;
              if (!cancelled) {
                void issueAndSchedule(0);
              }
            }, Math.min(leadMs, 24 * 60 * 60 * 1000));
          }
        }
      } catch (err: unknown) {
        if (cancelled) return;
        if (attempt < 2) {
          previewRenewTimerRef.current = window.setTimeout(() => {
            previewRenewTimerRef.current = null;
            if (!cancelled) {
              void issueAndSchedule(attempt + 1);
            }
          }, (attempt + 1) * 700);
          return;
        }
        setPreviewIframeSrc('');
        setPreviewLoadError(
          err instanceof Error ? err.message : 'No se pudo cargar la vista previa.'
        );
      }
    };

    void issueAndSchedule(0);
    return () => {
      cancelled = true;
      if (previewRenewTimerRef.current) {
        window.clearTimeout(previewRenewTimerRef.current);
        previewRenewTimerRef.current = null;
      }
    };
  }, [
    snapshot?.activePath,
    snapshot?.hasIndexHtml,
    activeProjectPath,
    activeProjectId,
    activePreviewEntry,
    previewVersion,
  ]);

  const activeTab = useMemo(
    () =>
      openTabs.find(
        (t) =>
          t.path === activeTabPath &&
          (!t.projectPath || !snapshot?.activePath || t.projectPath === snapshot.activePath)
      ) || null,
    [openTabs, activeTabPath, snapshot?.activePath]
  );

  const isDirty = Boolean(activeTab && activeTab.content !== activeTab.savedContent);

  const handleSaveActiveFile = useCallback(async () => {
    if (!activeTab || activeTab.loading) return;
    setSavingPath(activeTab.path);
    const targetProj = activeTab.projectPath || snapshot?.activePath || activeProjectPath || '';
    const targetProjId = snapshot?.activeProjectId || activeProjectId || '';
    try {
      const approvalToken = await requestServerApproval('workspace_file_save', {
        path: activeTab.path,
        content: activeTab.content,
      });
      const res = await apiFetch('/api/workspace/file/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: activeTab.path,
          content: activeTab.content,
          baseSha256: activeTab.savedSha256 || undefined,
          projectPath: targetProj || undefined,
          projectId: targetProjId || undefined,
          approvalToken,
        }),
      });
      if (res.status === 409) {
        const conflictBody = (await res.json().catch(() => ({}))) as {
          error?: string;
          conflict?: LiveStudioSyncConflict;
          syncState?: LiveStudioProjectSyncState;
        };
        if (conflictBody.syncState) {
          setSyncState(conflictBody.syncState);
        }
        if (conflictBody.conflict) {
          setOpenTabs((prev) =>
            prev.map((t) =>
              t.path === activeTab.path ? { ...t, conflict: conflictBody.conflict } : t
            )
          );
        }
        onStatusMessage(
          conflictBody.error ||
            `Conflicto de sincronización en ${activeTab.path}: decide qué versión conservar.`
        );
        return;
      }
      const saveData = await readJsonResponse<{
        sha256?: string;
        syncState?: LiveStudioProjectSyncState;
      }>(res, 'Error guardando archivo.');
      if (saveData.syncState) {
        setSyncState(saveData.syncState);
      }
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.path === activeTab.path
            ? {
                ...t,
                savedContent: t.content,
                savedSha256: saveData.sha256 || t.savedSha256,
                conflict: undefined,
              }
            : t
        )
      );
      await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Guardado: ${activeTab.path}`);
    } catch (err: unknown) {
      await onAlert('Guardar archivo', err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPath('');
    }
  }, [
    activeProjectId,
    activeProjectPath,
    activeTab,
    onAlert,
    onRefreshBackups,
    onRefreshWorkspace,
    onStatusMessage,
    refreshState,
    schedulePreviewReload,
    snapshot?.activePath,
    snapshot?.activeProjectId,
  ]);

  const handleResolveConflict = useCallback(
    async (
      tab: OpenEditorTab,
      conflict: LiveStudioSyncConflict,
      resolution: 'keep_disk' | 'keep_local'
    ) => {
      setResolvingConflictId(conflict.id);
      const targetProj = tab.projectPath || snapshot?.activePath || activeProjectPath || '';
      const targetProjId = snapshot?.activeProjectId || activeProjectId || '';
      try {
        if (conflict.id.startsWith('local-')) {
          if (resolution === 'keep_disk') {
            setOpenTabs((prev) =>
              prev.map((t) =>
                t.path === tab.path
                  ? {
                      ...t,
                      content: conflict.diskContent,
                      savedContent: conflict.diskContent,
                      savedSha256: conflict.diskSha256 || t.savedSha256,
                      conflict: undefined,
                    }
                  : t
              )
            );
            onStatusMessage(`Versión en disco restaurada en ${tab.path}`);
          } else {
            const approvalToken = await requestServerApproval('workspace_file_save', {
              path: tab.path,
              content: tab.content,
            });
            const res = await apiFetch('/api/workspace/file/save', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                path: tab.path,
                content: tab.content,
                forceOverwrite: true,
                projectPath: targetProj || undefined,
                projectId: targetProjId || undefined,
                approvalToken,
              }),
            });
            const saveData = await readJsonResponse<{
              sha256?: string;
              syncState?: LiveStudioProjectSyncState;
            }>(res, 'No se pudo sobrescribir el archivo.');
            if (saveData.syncState) setSyncState(saveData.syncState);
            setOpenTabs((prev) =>
              prev.map((t) =>
                t.path === tab.path
                  ? {
                      ...t,
                      savedContent: t.content,
                      savedSha256: saveData.sha256 || t.savedSha256,
                      conflict: undefined,
                    }
                  : t
              )
            );
            await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
            schedulePreviewReload();
            onStatusMessage(`Cambios locales aplicados sobre ${tab.path}`);
          }
          return;
        }

        let approvalToken: string | undefined;
        if (resolution === 'keep_local') {
          approvalToken = await requestServerApproval('workspace_file_save', {
            path: conflict.filePath,
            content: conflict.clientContent,
          });
        }
        const res = await apiFetch('/api/live-studio/sync/resolve-conflict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectPath: targetProj || undefined,
            projectId: targetProjId || undefined,
            conflictId: conflict.id,
            resolution,
            approvalToken,
          }),
        });
        const data = await readJsonResponse<{
          syncState?: LiveStudioProjectSyncState;
          conflict?: LiveStudioSyncConflict;
        }>(res, 'No se pudo resolver el conflicto.');
        if (data.syncState) setSyncState(data.syncState);
        const nextContent =
          resolution === 'keep_disk' ? conflict.diskContent : conflict.clientContent;
        const nextSha =
          resolution === 'keep_disk' ? conflict.diskSha256 : conflict.clientSha256;
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.path === tab.path
              ? {
                  ...t,
                  content: nextContent,
                  savedContent: nextContent,
                  savedSha256: nextSha || t.savedSha256,
                  conflict: undefined,
                }
              : t
          )
        );
        await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
        schedulePreviewReload();
        onStatusMessage(
          resolution === 'keep_disk'
            ? `Conflicto resuelto: versión en disco aplicada (${tab.path})`
            : `Conflicto resuelto: versión local guardada (${tab.path})`
        );
      } catch (err: unknown) {
        await onAlert('Conflicto de edición', err instanceof Error ? err.message : String(err));
      } finally {
        setResolvingConflictId('');
      }
    },
    [
      activeProjectId,
      activeProjectPath,
      onAlert,
      onRefreshBackups,
      onRefreshWorkspace,
      onStatusMessage,
      refreshState,
      schedulePreviewReload,
      snapshot?.activePath,
      snapshot?.activeProjectId,
    ]
  );

  // Global keyboard shortcuts inside Live Studio (Ctrl+S, Ctrl+F)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        if (activeTab) {
          ev.preventDefault();
          handleSaveActiveFile();
        }
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        if (viewMode !== 'preview' && activeTab) {
          ev.preventDefault();
          setFindOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleSaveActiveFile, viewMode]);

  const handleSwitchProject = async (folderPath: string) => {
    if (!folderPath) return;
    try {
      const res = await apiFetch('/api/workspace/projects/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath }),
      });
      await readJsonResponse(res, 'No se pudo cambiar de proyecto.');
      setOpenTabs([]);
      setActiveTabPath('');
      setSelectedPreviewEntry('');
      setPreviewErrors([]);
      await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Proyecto activo: ${folderPath.split('/').pop()}`);
    } catch (err: unknown) {
      await onAlert('Proyecto', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateWebTemplate = async () => {
    const name = await onPrompt(
      'Nuevo proyecto web en vivo',
      'Nombre de la carpeta sandbox (se creará index.html, styles.css y app.js):',
      `minato-web-${Date.now().toString().slice(-4)}`
    );
    if (!name || !name.trim()) return;
    try {
      const res = await apiFetch('/api/live-studio/template/web', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sandboxName: name.trim() }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'No se pudo crear la plantilla web.'
      );
      setSnapshot(data);
      setOpenTabs([]);
      setActiveTabPath('');
      setSelectedPreviewEntry('');
      setPreviewErrors([]);
      await Promise.all([onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Proyecto web "${name.trim()}" listo en Live Studio`);
    } catch (err: unknown) {
      await onAlert('Plantilla Web', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFile = async () => {
    const rel = await onPrompt(
      'Crear archivo',
      'Ruta relativa del nuevo archivo (ej: src/utils.ts):',
      'src/nuevo.ts'
    );
    if (!rel || !rel.trim()) return;
    const cleanRel = rel.trim();
    try {
      const approvalToken = await requestServerApproval('workspace_file_create', {
        path: cleanRel,
        content: '',
      });
      const res = await apiFetch('/api/workspace/file/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: cleanRel, content: '', approvalToken }),
      });
      await readJsonResponse(res, 'Error creando archivo.');
      await Promise.all([refreshState(), onRefreshWorkspace()]);
      await openFileInEditor(cleanRel);
    } catch (err: unknown) {
      await onAlert('Crear archivo', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFolder = async () => {
    const rel = await onPrompt(
      'Crear carpeta',
      'Ruta de la nueva carpeta (ej: src/components):',
      'src/components'
    );
    if (!rel || !rel.trim()) return;
    const cleanRel = rel.trim();
    try {
      const approvalToken = await requestServerApproval('workspace_folder_create', {
        path: cleanRel,
      });
      const res = await apiFetch('/api/live-studio/folder/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: cleanRel, approvalToken }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error creando carpeta.'
      );
      setSnapshot(data);
      setExpandedDirs((prev) => ({ ...prev, [cleanRel]: true }));
      await onRefreshWorkspace();
    } catch (err: unknown) {
      await onAlert('Crear carpeta', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRenamePath = async (oldPath: string) => {
    const newPath = await onPrompt(
      'Renombrar o mover',
      `Nueva ruta para "${oldPath}":`,
      oldPath
    );
    if (!newPath || !newPath.trim() || newPath.trim() === oldPath) return;
    const cleanNew = newPath.trim();
    try {
      const approvalToken = await requestServerApproval('workspace_rename', {
        oldPath,
        newPath: cleanNew,
      });
      const res = await apiFetch('/api/live-studio/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath, newPath: cleanNew, approvalToken }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error renombrando ruta.'
      );
      setSnapshot(data);
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === oldPath ? { ...t, path: cleanNew } : t))
      );
      if (activeTabPath === oldPath) setActiveTabPath(cleanNew);
      await onRefreshWorkspace();
      schedulePreviewReload();
    } catch (err: unknown) {
      await onAlert('Renombrar', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeletePath = async (targetPath: string) => {
    const ok = await onConfirm(
      'Eliminar del proyecto',
      `¿Eliminar "${targetPath}"? (Si es un archivo se creará un backup automático antes de eliminarlo).`,
      'danger'
    );
    if (!ok) return;
    try {
      const approvalToken = await requestServerApproval('workspace_delete', {
        path: targetPath,
      });
      const res = await apiFetch('/api/live-studio/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath, approvalToken }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error eliminando elemento.'
      );
      setSnapshot(data);
      setOpenTabs((prev) => prev.filter((t) => t.path !== targetPath));
      if (activeTabPath === targetPath) setActiveTabPath('');
      await Promise.all([onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
    } catch (err: unknown) {
      await onAlert('Eliminar', err instanceof Error ? err.message : String(err));
    }
  };


  // Fase 13: package.json corrupto se reporta y la reparación es una
  // acción confirmable explícita (nunca autocura silenciosa al validar).
  const offerPackageJsonRepair = async (
    projectPath: string,
    info?: { needed?: boolean; error?: string } | null
  ) => {
    if (!info?.needed || !projectPath) return;
    if (packageRepairOfferedRef.current.has(projectPath)) return;
    packageRepairOfferedRef.current.add(projectPath);
    const ok = await onConfirm(
      'package.json corrupto',
      `El package.json del proyecto está corrupto${info.error ? ` (${info.error})` : ''}. MINATO no lo ha modificado. ¿Repararlo ahora? Se reconstruirá desde el código del proyecto.`,
      'warning'
    );
    if (!ok) {
      onStatusMessage('package.json corrupto sin reparar (decisión tuya).');
      return;
    }
    try {
      const approvalToken = await requestServerApproval('live_studio_package_repair', {
        action: 'package_json_repair',
        projectPath,
      });
      const res = await apiFetch('/api/live-studio/package-json/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath,
          projectId: activeProjectId || undefined,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ ok: boolean; repaired: boolean }>(
        res,
        'No se pudo reparar package.json.'
      );
      onStatusMessage(
        data.repaired
          ? 'package.json reparado con tu confirmación.'
          : 'package.json ya era válido; no se modificó nada.'
      );
      packageRepairOfferedRef.current.delete(projectPath);
      schedulePreviewReload();
    } catch (err: unknown) {
      await onAlert('Reparar package.json', err instanceof Error ? err.message : String(err));
    }
  };

  const handleControlledAction = async (
    action: 'build' | 'tests' | 'diagnostics' | 'typecheck'
  ) => {
    setRunningAction(action);
    setConsoleOpen(true);
    if (action === 'build' || action === 'typecheck') setConsoleTab('build');
    else if (action === 'tests') setConsoleTab('tests');
    else setConsoleTab('errors');

    try {
      const approvalToken = await requestServerApproval('live_studio_exec', {
        action,
        target: '',
      });
      const res = await apiFetch('/api/live-studio/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, target: '', approvalToken }),
      });
      const data = await readJsonResponse<{
        ok: boolean;
        command: string;
        stdout: string;
        stderr: string;
        returncode: number;
        issues?: DiagnosticIssue[];
        snapshot?: LiveStudioStateSnapshot;
        buildEvidence?: { level: string; summary: string };
      }>(res, `Error ejecutando ${action}.`);

      if (data.snapshot) setSnapshot(data.snapshot);
      const formatted = `$ ${data.command}\n${data.stdout || ''}${data.stderr ? `\n${data.stderr}` : ''}${data.buildEvidence && !(data.stdout || '').includes(data.buildEvidence.summary) ? `\n${data.buildEvidence.summary}` : ''}\n[exit ${data.returncode}]`;

      if (action === 'build' || action === 'typecheck') {
        setBuildOutput(formatted);
        setBuildOk(data.ok);
        if (data.ok) schedulePreviewReload();
      } else if (action === 'tests') {
        setTestsOutput(formatted);
        setTestsOk(data.ok);
      } else if (action === 'diagnostics') {
        const mergedIssues: DiagnosticIssue[] = [...(data.issues || [])];
        try {
          const valRes = await apiFetch('/api/live-studio/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          if (valRes.ok) {
            const valData = (await valRes.json()) as {
              completenessIssues?: Array<{ file: string; issues: string[] }>;
              crossModule?: { issues: Array<{ fromFile: string; reason: string }> };
              webgl?: { findings: Array<{ file: string; severity: 'error' | 'warning'; message: string }> };
              dependencies?: { requiresInstallApproval: boolean; missingPackages: string[] };
              esbuildBundleOk?: boolean | null;
              esbuildBundleError?: string;
              buildEvidence?: { level: string; summary: string };
              packageJsonRepair?: { needed?: boolean; error?: string };
              projectPath?: string;
            };
            for (const c of valData.completenessIssues || []) {
              mergedIssues.push({
                file: c.file,
                line: 1,
                severity: 'error',
                message: `Incompleto/truncado: ${c.issues.join('; ')}`,
              });
            }
            for (const x of valData.crossModule?.issues || []) {
              mergedIssues.push({
                file: x.fromFile,
                line: 1,
                severity: 'error',
                message: `Import cruzado: ${x.reason}`,
              });
            }
            for (const w of valData.webgl?.findings || []) {
              mergedIssues.push({
                file: w.file,
                line: 1,
                severity: w.severity,
                message: `WebGL/Three.js: ${w.message}`,
              });
            }
            if (valData.dependencies?.requiresInstallApproval) {
              mergedIssues.push({
                file: 'package.json',
                line: 1,
                severity: 'warning',
                message: `Dependencias faltantes localmente: ${valData.dependencies.missingPackages.join(', ')}`,
              });
            }
            if (valData.buildEvidence?.level === 'html-entry-only') {
              mergedIssues.push({
                file: 'index.html',
                line: 1,
                severity: 'warning',
                message: valData.buildEvidence.summary,
              });
            }
            if (valData.packageJsonRepair?.needed) {
              mergedIssues.push({
                file: 'package.json',
                line: 1,
                severity: 'error',
                message: `package.json corrupto${valData.packageJsonRepair.error ? `: ${valData.packageJsonRepair.error}` : ''}. No se modificó; la reparación requiere tu confirmación.`,
              });
              void offerPackageJsonRepair(
                valData.projectPath || snapshot?.activePath || activeProjectPath || '',
                valData.packageJsonRepair
              );
            }
            if (valData.esbuildBundleOk === false && valData.esbuildBundleError) {
              mergedIssues.push({
                file: 'index.html',
                line: 1,
                severity: 'error',
                message: `Bundler ESM: ${valData.esbuildBundleError}`,
              });
            }
          }
        } catch {
          // keep baseline diagnostics
        }
        setDiagnostics(mergedIssues);
      }
      onStatusMessage(
        action === 'build' && data.buildEvidence
          ? `BUILD: ${data.buildEvidence.summary}`
          : `${action.toUpperCase()}: ${data.ok ? 'completado sin errores' : `con incidencias (exit ${data.returncode})`}`
      );
    } catch (err: unknown) {
      await onAlert(
        'Ejecución Live Studio',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRunningAction('');
    }
  };

  const handleRepairStudioErrors = async () => {
    const projectPath = snapshot?.activePath || activeProjectPath || '';
    if (!projectPath) {
      await onAlert('Autorreparación', 'No hay proyecto activo seleccionado en Live Studio.');
      return;
    }

    const orderedPreview = [
      ...previewErrors.filter((e) => e.kind === 'error'),
      ...previewErrors.filter((e) => e.kind !== 'error'),
    ];
    const previewSummary = orderedPreview
      .slice(0, 6)
      .map((e) => `[Preview ${e.kind}] ${e.message}${e.detail ? ` (${e.detail})` : ''}`);
    const diagSummary = diagnostics
      .slice(0, 8)
      .map((d) => `${d.file}:${d.line} [${d.severity || 'error'}] ${d.message}`);
    const combinedErrors = [...previewSummary, ...diagSummary];
    const errorDescription =
      combinedErrors.length > 0
        ? combinedErrors.join('\n')
        : 'Revisar y reparar errores de compilación, sintaxis o vista previa en el proyecto activo.';

    setRepairingStudio(true);
    setConsoleOpen(true);
    setConsoleTab('errors');
    try {
      const providerConfigs = getSavedProvidersForSync
        ? getSavedProvidersForSync()
        : undefined;

      // 1. Reportar incidente al supervisor
      const errRes = await apiFetch('/api/intelligence/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          component: 'LiveStudio',
          operation: 'live_studio_preview_repair',
          message: errorDescription.slice(0, 1500),
          url: activePreviewEntry || '/live-studio',
        }),
      });
      const errData = await readJsonResponse<{
        incident?: { id: string };
      }>(errRes, 'No se pudo registrar el incidente para autorreparación.');
      const incidentId = errData.incident?.id || '';

      // 2. Generar staging preview sin mutar archivos
      const prevRes = await apiFetch('/api/intelligence/repair/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentId,
          projectPath,
          taskDescription: errorDescription,
          providerConfigs,
        }),
      });
      const prevData = await readJsonResponse<{
        incidentId?: string;
        diagnosis?: string;
        staged?: {
          patchHash: string;
          summary: string;
          files: Array<{ path: string; action: string }>;
        } | null;
      }>(prevRes, 'No se pudo generar el plan de reparación.');

      if (!prevData.staged || prevData.staged.files.length === 0) {
        await onAlert(
          'Diagnóstico de Autorreparación',
          prevData.diagnosis ||
            'No se generó un parche aplicable automáticamente. Revisa los modelos activos o la consola de errores.'
        );
        return;
      }

      const filesLabel = prevData.staged.files
        .map((f) => `${f.action === 'create' ? '[+]' : '[~]'} ${f.path}`)
        .join('\n');
      const confirmed = await onConfirm(
        'Confirmar autorreparación en Live Studio',
        `${prevData.staged.summary}\n\nArchivos afectados:\n${filesLabel}\n\n¿Aplicar reparación con respaldo y rollback automático ante regresiones?`,
        'warning'
      );
      if (!confirmed) return;

      // 3. Solicitar aprobación de servidor ligada al payload exacto
      const resolvedIncidentId = prevData.incidentId || incidentId;
      const approvalToken = await requestServerApproval('intelligence_repair', {
        incidentId: resolvedIncidentId,
        projectPath,
        approvedWrite: true,
        approvedExec: false,
      });

      // 4. Aplicar ciclo completo de reparación
      const repairRes = await apiFetch('/api/intelligence/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentId: resolvedIncidentId,
          projectPath,
          taskDescription: errorDescription,
          approvedWrite: true,
          approvedExec: false,
          expectedPatchHash: prevData.staged.patchHash,
          approvalToken,
          providerConfigs,
        }),
      });
      const repairData = await readJsonResponse<{
        rolledBack?: boolean;
        appliedFiles?: string[];
        incident?: { diagnosis?: string; proposedSolution?: string };
      }>(repairRes, 'Error aplicando la autorreparación.');

      const applied = repairData.appliedFiles || [];
      if (repairData.rolledBack) {
        await onAlert(
          'Rollback Automático',
          'Se detectó una regresión tras aplicar el parche y el sistema restauró los archivos automáticamente.'
        );
      } else if (applied.length > 0) {
        const repairProjPath = snapshot?.activePath || activeProjectPath;
        for (const relPath of applied) {
          if (openTabs.some((t) => t.path === relPath)) {
            const p = new URLSearchParams({ path: relPath });
            if (repairProjPath) p.set('projectPath', repairProjPath);
            apiFetch(`/api/workspace/file?${p.toString()}`)
              .then((r) => (r.ok ? r.json() : null))
              .then((d: { content?: string } | null) => {
                if (!d || typeof d.content !== 'string') return;
                if (repairProjPath && lastSyncedProjectPathRef.current !== repairProjPath) return;
                setOpenTabs((prev) =>
                  prev.map((t) =>
                    t.path === relPath
                      ? { ...t, content: d.content!, savedContent: d.content! }
                      : t
                  )
                );
              })
              .catch(() => {});
          }
        }
        setPreviewErrors([]);
        setDiagnostics([]);
        await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
        schedulePreviewReload();
        onStatusMessage(`Autorreparación aplicada (${applied.length} archivo(s))`);
      } else {
        await onAlert(
          'Autorreparación',
          repairData.incident?.diagnosis || 'La reparación finalizó sin cambios en disco.'
        );
      }
    } catch (err: unknown) {
      await onAlert(
        'Autorreparación Live Studio',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRepairingStudio(false);
    }
  };

  const handleRunTerminal = async (cmdOverride?: string) => {
    const cmd = (cmdOverride ?? terminalCmd).trim();
    if (!cmd) return;
    const firstToken = cmd.split(/\s+/)[0] || '';
    const isNpmCommand = firstToken === 'npm' || firstToken === 'npx';
    if (isNpmCommand) {
      const projectLabel =
        snapshot?.projectName || activeProjectPath || 'proyecto activo';
      const confirmed = await onConfirm(
        'Ejecutar comando npm',
        `Comando: ${cmd}\nProyecto: ${projectLabel}\n\nInstalar dependencias puede descargar paquetes y ejecutar scripts de paquetes de terceros dentro de este proyecto. La aprobación es de un solo uso y solo para este comando exacto. ¿Continuar?`,
        'warning'
      );
      if (!confirmed) return;
    }
    setRunningTerminal(true);
    setConsoleOpen(true);
    setConsoleTab('terminal');
    if (isNpmCommand) {
      setTerminalOutput(
        (prev) => `${prev ? `${prev}\n\n` : ''}$ ${cmd}\nEjecutando… puede tardar.`
      );
    }
    try {
      const approvalToken = isNpmCommand
        ? await requestServerApproval('live_studio_npm', {
            command: cmd,
            projectPath: snapshot?.activePath || activeProjectPath || '',
          })
        : await requestServerApproval('agent_command', {
            command: cmd,
          });
      const res = await apiFetch('/api/agent/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, approvalToken }),
      });
      const data = await readJsonResponse<{
        command: string;
        stdout: string;
        stderr: string;
        returncode: number;
      }>(res, 'Error ejecutando comando.');
      setTerminalOutput(
        (prev) =>
          `${prev ? `${prev}\n\n` : ''}$ ${data.command}\n${data.stdout || ''}${data.stderr ? `\n${data.stderr}` : ''}\n[exit ${data.returncode}]`
      );
    } catch (err: unknown) {
      setTerminalOutput(
        (prev) =>
          `${prev ? `${prev}\n\n` : ''}$ ${cmd}\nError: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setRunningTerminal(false);
    }
  };

  const handleGlobalSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = fileFilter.trim();
    if (!q) {
      setCodeMatches([]);
      return;
    }
    setSearchingCode(true);
    try {
      const searchParams = new URLSearchParams({ q });
      if (snapshot?.activePath || activeProjectPath) {
        searchParams.set('projectPath', snapshot?.activePath || activeProjectPath);
      }
      const res = await apiFetch(`/api/live-studio/search?${searchParams.toString()}`);
      const data = await readJsonResponse<{ matches?: WorkspaceSearchMatch[] }>(
        res,
        'Error buscando en código.'
      );
      setCodeMatches(data.matches || []);
    } catch (err: unknown) {
      await onAlert('Búsqueda', err instanceof Error ? err.message : String(err));
    } finally {
      setSearchingCode(false);
    }
  };

  const activeFileBackups = useMemo<BackupEntry[]>(() => {
    if (!snapshot || !activeTab) return [];
    return snapshot.backups.filter((b) => b.relative_path === activeTab.path);
  }, [snapshot, activeTab]);

  const loadBackupDiff = async (backupId: string) => {
    if (!activeTab || !backupId) return;
    setDiffBackupId(backupId);
    setDiffLoading(true);
    try {
      const diffParams = new URLSearchParams({ path: activeTab.path, backupId });
      if (snapshot?.activePath || activeProjectPath) {
        diffParams.set('projectPath', snapshot?.activePath || activeProjectPath);
      }
      const res = await apiFetch(`/api/live-studio/diff?${diffParams.toString()}`);
      const data = await readJsonResponse<{ patch: string }>(
        res,
        'No se pudo comparar el backup.'
      );
      setDiffPatch(data.patch);
    } catch (err: unknown) {
      await onAlert('Comparar Backup', err instanceof Error ? err.message : String(err));
    } finally {
      setDiffLoading(false);
    }
  };

  const handleRestoreBackupFromDiff = async () => {
    if (!diffBackupId || !activeTab) return;
    const ok = await onConfirm(
      'Restaurar versión anterior',
      `¿Restaurar "${activeTab.path}" a la versión ${diffBackupId.split('/')[0]}? Se guardará un respaldo de seguridad del estado actual.`,
      'warning'
    );
    if (!ok) return;
    try {
      const approvalToken = await requestServerApproval('backup_restore', {
        backupId: diffBackupId,
      });
      const res = await apiFetch('/api/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId: diffBackupId, approvalToken }),
      });
      await readJsonResponse(res, 'Error restaurando backup.');
      const reloadParams = new URLSearchParams({ path: activeTab.path });
      if (snapshot?.activePath || activeProjectPath) {
        reloadParams.set('projectPath', snapshot?.activePath || activeProjectPath);
      }
      const reloadedRes = await apiFetch(`/api/workspace/file?${reloadParams.toString()}`);
      const reloaded = await readJsonResponse<{ content: string }>(reloadedRes);
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.path === activeTab.path
            ? { ...t, content: reloaded.content, savedContent: reloaded.content }
            : t
        )
      );
      setDiffModalOpen(false);
      await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Versión restaurada: ${activeTab.path}`);
    } catch (err: unknown) {
      await onAlert('Restaurar', err instanceof Error ? err.message : String(err));
    }
  };

  const attributionByPath = useMemo(() => {
    const map = new Map<string, FileChangeAttribution>();
    for (const att of snapshot?.attributions || []) {
      map.set(att.path, att);
    }
    return map;
  }, [snapshot?.attributions]);

  const diagnosticCountByPath = useMemo(() => {
    const map = new Map<string, { errors: number; warnings: number }>();
    for (const d of diagnostics) {
      const key = String(d.file || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!key) continue;
      const cur = map.get(key) || { errors: 0, warnings: 0 };
      if (d.severity === 'warning') cur.warnings += 1;
      else cur.errors += 1;
      map.set(key, cur);
    }
    return map;
  }, [diagnostics]);

  const filteredFiles = useMemo(() => {
    const list = snapshot?.files || [];
    if (searchMode !== 'files' || !fileFilter.trim()) return list;
    const needle = fileFilter.trim().toLowerCase();
    return list.filter((f) => f.path.toLowerCase().includes(needle));
  }, [snapshot?.files, searchMode, fileFilter]);

  const fileTree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const findMatchCount = useMemo(() => {
    if (!findQuery || !activeTab) return 0;
    const lower = activeTab.content.toLowerCase();
    const needle = findQuery.toLowerCase();
    let count = 0;
    let idx = 0;
    while ((idx = lower.indexOf(needle, idx)) !== -1) {
      count += 1;
      idx += needle.length;
    }
    return count;
  }, [activeTab, findQuery]);

  const activeLanguage = activeTab ? detectLanguageLabel(activeTab.path) : 'Texto';
  const activeContent = activeTab?.content ?? '';
  const activeLines = useMemo(
    () => (activeTab ? activeContent.split('\n') : []),
    [activeTab, activeContent]
  );
  const highlightedLineNodes = useMemo(
    () =>
      activeLines.map((line, idx) => (
        <div key={idx}>{highlightLineTokens(line, activeLanguage)}</div>
      )),
    [activeLines, activeLanguage]
  );

  const unresolvedSyncErrors = useMemo(
    () => (syncState?.detectedErrors || []).filter((e) => !e.resolved),
    [syncState?.detectedErrors]
  );
  const effectiveSyncStatus: LiveStudioSyncStatus = useMemo(() => {
    if (sseStatus === 'reconnecting') return 'RECONEXIÓN';
    if (syncState?.syncStatus) return syncState.syncStatus;
    return diagnostics.filter((d) => d.severity !== 'warning').length +
      previewErrors.filter((e) => e.kind === 'error').length >
      0
      ? 'ERROR'
      : 'SINCRONIZADO';
  }, [sseStatus, syncState?.syncStatus, diagnostics, previewErrors]);

  const totalErrorCount =
    diagnostics.filter((d) => d.severity !== 'warning').length +
    previewErrors.filter((e) => e.kind === 'error').length +
    unresolvedSyncErrors.filter((e) => e.severity !== 'warning').length;

  const syncEditorScroll = () => {
    const ta = codeTextareaRef.current;
    if (!ta) return;
    if (codeHighlightRef.current) {
      codeHighlightRef.current.scrollTop = ta.scrollTop;
      codeHighlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const updateCursorFromEvent = (ta: HTMLTextAreaElement) => {
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos);
    const lines = before.split('\n');
    setCursorInfo({
      line: lines.length,
      col: (lines[lines.length - 1]?.length || 0) + 1,
    });
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <StudioHeader
        setViewMode={setViewMode}
        viewMode={viewMode}
        snapshot={snapshot}
        handleSwitchProject={handleSwitchProject}
        handleCreateWebTemplate={handleCreateWebTemplate}
        setExplorerOpen={setExplorerOpen}
        explorerOpen={explorerOpen}
        setViewport={setViewport}
        viewport={viewport}
        setPreviewErrors={setPreviewErrors}
        setPreviewVersion={setPreviewVersion}
        setPreviewFullscreen={setPreviewFullscreen}
        previewFullscreen={previewFullscreen}
        runningAction={runningAction}
        handleControlledAction={handleControlledAction}
        onNavigateToGlobalChat={onNavigateToGlobalChat}
        totalErrorCount={totalErrorCount}
        setConsoleOpen={setConsoleOpen}
        setConsoleTab={setConsoleTab}
        effectiveSyncStatus={effectiveSyncStatus}
        syncState={syncState}
        recoverZipInputRef={recoverZipInputRef}
        handleRecoverProjectFromZip={handleRecoverProjectFromZip}
        recoveryInfo={recoveryInfo}
        activeProjectId={activeProjectId}
        recoveringWorkspace={recoveringWorkspace}
        handleRecoverRequestedProject={handleRecoverRequestedProject}
      />
      {/* Main Studio Body (Explorer + Editor/Preview + Collapsible Console) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={splitContainerRef}
          className="flex min-h-0 flex-1 overflow-hidden"
        >
          <StudioExplorer
            explorerOpen={explorerOpen}
            previewFullscreen={previewFullscreen}
            viewMode={viewMode}
            explorerWidth={explorerWidth}
            handleCreateFile={handleCreateFile}
            handleCreateFolder={handleCreateFolder}
            refreshState={refreshState}
            setSearchMode={setSearchMode}
            searchMode={searchMode}
            handleGlobalSearch={handleGlobalSearch}
            fileFilter={fileFilter}
            setFileFilter={setFileFilter}
            loading={loading}
            searchingCode={searchingCode}
            codeMatches={codeMatches}
            openFileInEditor={openFileInEditor}
            fileTree={fileTree}
            snapshot={snapshot}
            setExplorerWidth={setExplorerWidth}
            expandedDirs={expandedDirs}
            setExpandedDirs={setExpandedDirs}
            handleRenamePath={handleRenamePath}
            handleDeletePath={handleDeletePath}
            activeTabPath={activeTabPath}
            attributionByPath={attributionByPath}
            openTabs={openTabs}
            diagnosticCountByPath={diagnosticCountByPath}
          />
          <StudioEditorPane
            previewFullscreen={previewFullscreen}
            viewMode={viewMode}
            splitRatio={splitRatio}
            openTabs={openTabs}
            activeTabPath={activeTabPath}
            diagnosticCountByPath={diagnosticCountByPath}
            setActiveTabPath={setActiveTabPath}
            setOpenTabs={setOpenTabs}
            activeTab={activeTab}
            setFindOpen={setFindOpen}
            activeFileBackups={activeFileBackups}
            setDiffModalOpen={setDiffModalOpen}
            loadBackupDiff={loadBackupDiff}
            isDirty={isDirty}
            savingPath={savingPath}
            handleSaveActiveFile={handleSaveActiveFile}
            findOpen={findOpen}
            findQuery={findQuery}
            setFindQuery={setFindQuery}
            findMatchCount={findMatchCount}
            resolvingConflictId={resolvingConflictId}
            handleResolveConflict={handleResolveConflict}
            gutterRef={gutterRef}
            activeLines={activeLines}
            codeHighlightRef={codeHighlightRef}
            highlightedLineNodes={highlightedLineNodes}
            codeTextareaRef={codeTextareaRef}
            syncEditorScroll={syncEditorScroll}
            updateCursorFromEvent={updateCursorFromEvent}
            cursorInfo={cursorInfo}
            activeLanguage={activeLanguage}
            splitContainerRef={splitContainerRef}
            explorerOpen={explorerOpen}
            explorerWidth={explorerWidth}
            setSplitRatio={setSplitRatio}
            onConfirm={onConfirm}
          />
          {/* Right Live Preview Pane */}
          {(viewMode === 'preview' || viewMode === 'split' || previewFullscreen) && (
            <section
              className="flex min-w-0 flex-1 flex-col bg-[#06080f]"
              style={
                !previewFullscreen && viewMode === 'split'
                  ? {
                      flexBasis: `${Math.round((1 - splitRatio) * 100)}%`,
                      flexGrow: 1 - splitRatio,
                    }
                  : undefined
              }
            >
              <div className="surface-panel flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                      syncState?.previewState === 'error' ||
                      previewErrors.some((e) => e.kind === 'error')
                        ? 'bg-rose-400'
                        : syncState?.previewState === 'stale' ||
                            syncState?.previewState === 'updating' ||
                            previewErrors.length > 0
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                    }`}
                  />
                  <span className="shrink-0 font-semibold text-slate-200">
                    {syncState?.previewState === 'stale'
                      ? 'Vista previa desactualizada'
                      : syncState?.previewState === 'error'
                        ? 'Vista previa con errores'
                        : syncState?.previewState === 'updating'
                          ? 'Actualizando vista previa'
                          : 'Vista previa en vivo'}
                  </span>
                  {architecture && (
                    <span
                      className="shrink-0 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-300"
                      title={`Stack: ${architecture.stack.join(', ') || 'desconocido'}`}
                    >
                      {architecture.kind === 'fullstack'
                        ? 'Full Stack'
                        : architecture.kind === 'backend'
                          ? 'Backend'
                          : architecture.kind === 'frontend'
                            ? 'Frontend'
                            : 'Proyecto'}
                    </span>
                  )}
                  {architecture && architecture.firebase.status !== 'not-used' && (
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                        architecture.firebase.status === 'configured'
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                      }`}
                      title={
                        architecture.firebase.warnings.length > 0
                          ? architecture.firebase.warnings.join(' | ')
                          : `Firebase (${architecture.firebase.projectId || 'configurado'})`
                      }
                    >
                      {architecture.firebase.status === 'configured'
                        ? 'Firebase OK'
                        : architecture.firebase.status === 'duplicate-init'
                          ? 'Firebase dup'
                          : 'Firebase cfg'}
                    </span>
                  )}
                  {snapshot?.htmlEntries && snapshot.htmlEntries.length > 1 ? (
                    <select
                      value={activePreviewEntry}
                      onChange={(e) => {
                        setSelectedPreviewEntry(e.target.value);
                        setPreviewErrors([]);
                        setPreviewVersion((v) => v + 1);
                      }}
                      aria-label="Punto de entrada HTML en vista previa"
                      className="field-input max-w-[200px] py-0.5 font-mono text-[11px]"
                    >
                      {snapshot.htmlEntries.map((entry) => (
                        <option key={entry} value={entry}>
                          /{entry}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="truncate font-mono text-[11px] text-slate-500">
                      /live-preview/{activePreviewEntry} · {snapshot?.projectType || 'empty'}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {architecture?.hasBackendEntry && (
                    <div className="flex items-center gap-1 rounded border border-slate-700/70 bg-slate-900/70 px-1.5 py-0.5 text-[10.5px]">
                      <Server
                        size={11}
                        className={
                          backendStatus?.state === 'running'
                            ? 'text-emerald-400'
                            : backendStatus?.state === 'error'
                              ? 'text-rose-400'
                              : backendStatus?.state === 'blocked'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                        }
                      />
                      <span
                        className={
                          backendStatus?.state === 'running'
                            ? 'text-emerald-300'
                            : backendStatus?.state === 'error'
                              ? 'text-rose-300'
                              : backendStatus?.state === 'blocked'
                                ? 'text-amber-300'
                                : 'text-slate-300'
                        }
                        title={
                          backendStatus?.error ||
                          architecture.backendCandidate?.reason ||
                          architecture.backendCandidate?.entryFile ||
                          ''
                        }
                      >
                        {backendStatus?.state === 'running'
                          ? `Backend activo`
                          : backendStatus?.state === 'starting'
                            ? 'Iniciando...'
                            : backendStatus?.state === 'error'
                              ? 'Error backend'
                              : backendStatus?.state === 'blocked'
                                ? 'Bloqueado'
                                : 'Backend detenido'}
                      </span>
                      {backendStatus?.state !== 'running' &&
                        backendStatus?.state !== 'starting' &&
                        snapshot?.files?.some((f) => f.path === 'package.json') && (
                          <button
                            type="button"
                            disabled={runningTerminal}
                            onClick={() => void handleRunTerminal('npm install')}
                            title="Instalar dependencias del proyecto (pide aprobación)"
                            className="rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10.5px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                          >
                            {runningTerminal ? 'Instalando…' : 'Instalar dependencias'}
                          </button>
                        )}
                      {backendStatus?.state === 'running' ? (
                        <>
                          <button
                            type="button"
                            disabled={backendBusy}
                            onClick={() => void handleBackendAction('restart')}
                            title="Reiniciar backend aislado"
                            className="rounded p-0.5 text-slate-300 hover:bg-slate-700/70 hover:text-sky-300 disabled:opacity-50"
                          >
                            <RotateCw size={11} />
                          </button>
                          <button
                            type="button"
                            disabled={backendBusy}
                            onClick={() => void handleBackendAction('stop')}
                            title="Detener backend aislado"
                            className="rounded p-0.5 text-slate-300 hover:bg-slate-700/70 hover:text-rose-300 disabled:opacity-50"
                          >
                            <Square size={10} />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={backendBusy}
                          onClick={() => void handleBackendAction('start')}
                          title="Iniciar backend aislado en loopback"
                          className="rounded p-0.5 text-slate-300 hover:bg-slate-700/70 hover:text-emerald-300 disabled:opacity-50"
                        >
                          <Play size={11} />
                        </button>
                      )}
                    </div>
                  )}
                  <span className="text-[11px] text-slate-400">
                    {viewport === 'desktop'
                      ? 'Desktop 100%'
                      : viewport === 'tablet'
                        ? 'Tablet 768px'
                        : 'Mobile 390px'}
                  </span>
                </div>
              </div>

              {previewErrors.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11.5px] text-amber-200">
                  <span className="min-w-0 flex-1 truncate font-mono">
                    [{previewErrors[0].kind.toUpperCase()}
                    {previewErrors[0].category ? ` · ${previewErrors[0].category}` : ''}]{' '}
                    {previewErrors[0].message}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={repairingStudio}
                      onClick={() => void handleRepairStudioErrors()}
                      className="btn-base border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-200 hover:bg-sky-500/25"
                    >
                      <Wrench size={11} />
                      {repairingStudio ? 'Reparando...' : 'Autorreparar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConsoleOpen(true);
                        setConsoleTab('errors');
                      }}
                      className="btn-base px-2 py-0.5 text-[11px] text-amber-100"
                    >
                      Ver consola ({previewErrors.length})
                    </button>
                  </div>
                </div>
              )}

              <div className="flex min-h-0 flex-1 items-stretch justify-center overflow-auto bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.06),transparent_60%)] p-3">
                {snapshot?.hasIndexHtml ? (
                  <div
                    className={`flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-700/60 bg-[#090d16] shadow-2xl transition-all duration-200 ${
                      viewport === 'desktop' ? 'w-full' : ''
                    }`}
                    style={
                      viewport === 'tablet'
                        ? { width: '768px', maxWidth: '100%' }
                        : viewport === 'mobile'
                          ? { width: '390px', maxWidth: '100%' }
                          : undefined
                    }
                  >
                    {previewIframeSrc ? (
                      <iframe
                        key={`${snapshot.activePath}_${activePreviewEntry}_${previewVersion}`}
                        src={previewIframeSrc}
                        title="MINATO Live Preview"
                        sandbox="allow-scripts allow-forms allow-modals"
                        referrerPolicy="no-referrer"
                        className="h-full min-h-[280px] w-full flex-1 border-0 bg-[#090d16]"
                      />
                    ) : previewLoadError ? (
                      <div className="flex h-full min-h-[280px] w-full flex-1 flex-col items-center justify-center gap-3 bg-slate-950 p-4 text-center text-xs text-rose-300">
                        <p>{previewLoadError}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewLoadError('');
                            setPreviewVersion((v) => v + 1);
                            refreshState();
                          }}
                          className="btn-base py-1 text-[11.5px]"
                        >
                          <RefreshCw size={12} />
                          Reintentar
                        </button>
                      </div>
                    ) : (
                      <div className="flex h-full min-h-[280px] w-full flex-1 items-center justify-center bg-slate-950 text-xs text-slate-400">
                        Preparando entorno aislado de vista previa...
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex max-w-lg flex-col items-center justify-center self-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center shadow-xl">
                    <Globe size={34} className="mb-3 text-sky-400" />
                    <h3 className="text-[15px] font-semibold text-slate-100">
                      Proyecto {snapshot?.projectType === 'python' ? 'Python / Backend' : 'Node / CLI'}:{' '}
                      {snapshot?.projectName || 'Sin proyecto'}
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">
                      Este proyecto no contiene un punto de entrada <code className="text-sky-300">index.html</code> para renderizar en navegador. Puedes ejecutar sus pruebas o crear una aplicación web interactiva.
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleControlledAction('tests')}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <Play size={12} />
                        Ejecutar Pruebas
                      </button>
                      <button
                        type="button"
                        onClick={() => handleControlledAction('diagnostics')}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <AlertTriangle size={12} />
                        Diagnóstico estático
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateWebTemplate}
                        className="btn-base btn-primary py-1.5 text-[12px]"
                      >
                        <Globe size={12} />
                        Crear Web App Demo
                      </button>
                      <button
                        type="button"
                        onClick={onNavigateToGlobalChat}
                        className="btn-base py-1.5 text-[12px] text-sky-300"
                      >
                        <Network size={12} />
                        Aplicar desde Chat Global
                      </button>
                    </div>
                    {snapshot &&
                      snapshot.projects.filter((p) => p.path !== snapshot.activePath)
                        .length > 0 && (
                        <div className="mt-4 w-full border-t border-[var(--border-hairline)] pt-3">
                          <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
                            Otros proyectos detectados en el sandbox:
                          </div>
                          <div className="flex flex-wrap justify-center gap-1.5">
                            {snapshot.projects
                              .filter((p) => p.path !== snapshot.activePath)
                              .map((p) => (
                                <button
                                  key={p.path}
                                  type="button"
                                  onClick={() => handleSwitchProject(p.path)}
                                  className="rounded border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 font-mono text-[11.5px] text-sky-200 hover:bg-sky-500/20"
                                >
                                  Abrir {p.name}
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    {testsOutput && (
                      <pre className="mt-4 max-h-40 w-full overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[#060911] p-3 text-left font-mono text-[11px] text-slate-300">
                        {testsOutput}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        <StudioConsole
          consoleOpen={consoleOpen}
          previewFullscreen={previewFullscreen}
          consoleHeight={consoleHeight}
          setConsoleHeight={setConsoleHeight}
          setConsoleTab={setConsoleTab}
          setConsoleOpen={setConsoleOpen}
          consoleTab={consoleTab}
          snapshot={snapshot}
          diagnostics={diagnostics}
          previewErrors={previewErrors}
          openFileInEditor={openFileInEditor}
          unresolvedSyncErrors={unresolvedSyncErrors}
          onSendDiagnosticsToGlobalChat={onSendDiagnosticsToGlobalChat}
          activeProjectPath={activeProjectPath}
          activeProjectId={activeProjectId}
          repairingStudio={repairingStudio}
          handleRepairStudioErrors={handleRepairStudioErrors}
          onClearSyncErrors={async () => { const r = await apiFetch('/api/live-studio/sync/clear-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectPath: activeProjectPath, projectId: activeProjectId }) }); if (r.ok) { const d = await r.json(); if (d.syncState) setSyncState(d.syncState); setPreviewErrors([]); } }}
          buildOutput={buildOutput}
          buildOk={buildOk}
          testsOutput={testsOutput}
          testsOk={testsOk}
          runningTerminal={runningTerminal}
          setTerminalCmd={setTerminalCmd}
          handleRunTerminal={handleRunTerminal}
          terminalCmd={terminalCmd}
          terminalOutput={terminalOutput}
        />
      </div>

      {/* Backup Diff & Restore Modal */}
      {activeTab && (
        <DiffBackupModal
          open={diffModalOpen}
          filePath={activeTab.path}
          backups={activeFileBackups}
          selectedBackupId={diffBackupId}
          diffLoading={diffLoading}
          diffPatch={diffPatch}
          onSelectBackup={loadBackupDiff}
          onRestoreBackup={handleRestoreBackupFromDiff}
          onClose={() => setDiffModalOpen(false)}
        />
      )}
    </div>
  );
}
