import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  Bot,
  Code2,
  Cpu,
  FileText,
  FolderGit2,
  FolderTree,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Network,
  Plug,
  Settings,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { DashboardTab } from './components/DashboardTab';
import type { KeySwitchRequest } from './components/KeySwitchModal';
import type { ModalRequest } from './components/ModalDialog';
import { auth } from './firebase';

const GlobalChatTab = lazy(() =>
  import('./components/GlobalChatTab').then((m) => ({ default: m.GlobalChatTab }))
);
const AgentsTab = lazy(() =>
  import('./components/AgentsTab').then((m) => ({ default: m.AgentsTab }))
);
const ChatTab = lazy(() =>
  import('./components/ChatTab').then((m) => ({ default: m.ChatTab }))
);
const DocumentsTab = lazy(() =>
  import('./components/DocumentsTab').then((m) => ({ default: m.DocumentsTab }))
);
const EngineeringTab = lazy(() =>
  import('./components/EngineeringTab').then((m) => ({ default: m.EngineeringTab }))
);
const AutonomousControlTab = lazy(() =>
  import('./components/AutonomousControlTab').then((m) => ({
    default: m.AutonomousControlTab,
  }))
);
const HistoryTab = lazy(() =>
  import('./components/HistoryTab').then((m) => ({ default: m.HistoryTab }))
);
const LiveStudioTab = lazy(() =>
  import('./components/LiveStudioTab').then((m) => ({ default: m.LiveStudioTab }))
);
const MediaTab = lazy(() =>
  import('./components/MediaTab').then((m) => ({ default: m.MediaTab }))
);
const ModelsTab = lazy(() =>
  import('./components/ModelsTab').then((m) => ({ default: m.ModelsTab }))
);
const ProvidersTab = lazy(() =>
  import('./components/ProvidersTab').then((m) => ({ default: m.ProvidersTab }))
);
const ReposTab = lazy(() =>
  import('./components/ReposTab').then((m) => ({ default: m.ReposTab }))
);
const SettingsTab = lazy(() =>
  import('./components/SettingsTab').then((m) => ({ default: m.SettingsTab }))
);
const SystemIntelligenceTab = lazy(() =>
  import('./components/SystemIntelligenceTab').then((m) => ({
    default: m.SystemIntelligenceTab,
  }))
);
const TasksTab = lazy(() =>
  import('./components/TasksTab').then((m) => ({ default: m.TasksTab }))
);
const WorkspaceTab = lazy(() =>
  import('./components/WorkspaceTab').then((m) => ({ default: m.WorkspaceTab }))
);
import {
  ensureUserWorkspaceInitialized,
  extractEncV3KeyId,
  fetchServerVaultStatus,
  listUserProvidersDetailed,
  type ProviderListDiagnostics,
  saveUserProvider,
  sealSecretsViaServerVault,
  type ServerVaultStatus,
} from './services/firestoreStore';
import { persistenceSyncManager } from './services/persistenceSyncManager';
import type {
  AgentProfile,
  BackupEntry,
  ChatMessage,
  ContextOptimizationNotice,
  ContextOverflowAlert,
  Conversation,
  GlobalSession,
  MediaAsset,
  MemoryScope,
  ModelCatalogEntry,
  OperationLog,
  ProjectRecord,
  ProviderAvailabilityObservabilitySnapshot,
  ProviderPreset,
  PublicProvider,
  RepoSource,
  ResearchUserMode,
  ResilienceOverviewSnapshot,
  StoredDocumentItem,
  StudioSettings,
  SyncStatusSnapshot,
  SystemStatus,
  TabId,
  TaskRecord,
  WorkspaceFile,
  WorkspaceProject,
} from './types';
import { loadSelectedProviderLocal, saveSelectedProviderLocal } from './utils/conversationStorage';
import {
  apiFetch,
  clearFirebaseSession,
  exchangeFirebaseIdToken,
  notifyZkVaultRefresh,
  readJsonResponse,
  registerFirebaseTokenProvider,
  resetBootSyncState,
  setClientOwnerUid,
} from './utils/http';
import {
  clearLocalProviders,
  findEndpointUrlIssue,
  loadLocalOnlyCloudKeysPref,
  loadLocalProviders,
  mergeProviderLists,
  stripSecretsForRequest,
  type SavedProviderRecord,
} from './utils/providerStorage';
import type {
  NavItem,
  PendingAttempt,
  PendingLiveStudioRepairDraft,
  PendingOverflowRetry,
  PendingRetry,
} from './app/appTypes';
import { DEFAULT_STUDIO_SETTINGS } from './app/constants';
import { useModalHelpers } from './app/useModalHelpers';
import { useRefreshCoreHandlers } from './app/useRefreshCoreHandlers';
import { useSyncRefreshHandlers } from './app/useSyncRefreshHandlers';
import { useAppEffects } from './app/useAppEffects';
import { createAuthConversationHandlers } from './app/authConversationHandlers';
import { useProviderHandlers } from './app/useProviderHandlers';
import { useChatAttempt } from './app/useChatAttempt';
import { createCatalogChatHandlers } from './app/catalogChatHandlers';
import { AppNavigation } from './app/AppNavigation';
import { AppHeader } from './app/AppHeader';
import { AppModals } from './app/AppModals';

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'Estudio', icon: LayoutDashboard, accent: '#38bdf8' },
  { id: 'live-studio', label: 'Live Studio', group: 'Estudio', icon: Code2, accent: '#f59e0b' },
  { id: 'global-chat', label: 'Chat Global', group: 'Estudio', icon: Network, accent: '#00BFFF' },
  { id: 'chat', label: 'Chat IA', group: 'Estudio', icon: MessageSquare, accent: '#a78bfa' },
  { id: 'agents', label: 'Agentes IA', group: 'Inteligencia IA', icon: Bot, accent: '#10b981' },
  { id: 'providers', label: 'Proveedores', group: 'Inteligencia IA', icon: Plug, accent: '#6366f1' },
  { id: 'models', label: 'Modelos', group: 'Inteligencia IA', icon: Cpu, accent: '#818cf8' },
  { id: 'media', label: 'Imágenes', group: 'Inteligencia IA', icon: ImageIcon, accent: '#e879f9' },
  { id: 'documents', label: 'Documentos', group: 'Ingeniería', icon: FileText, accent: '#14b8a6' },
  { id: 'repos', label: 'Repositorios', group: 'Ingeniería', icon: FolderGit2, accent: '#22d3ee' },
  { id: 'tasks', label: 'Centro de tareas', group: 'Ingeniería', icon: Activity, accent: '#f97316' },
  { id: 'intelligence', label: 'System Intelligence', group: 'Ingeniería', icon: ShieldAlert, accent: '#fb7185' },
  { id: 'engineering', label: 'Engineering Core', group: 'Ingeniería', icon: ShieldCheck, accent: '#a855f7' },
  { id: 'autonomous-control', label: 'Autonomous Control', group: 'Ingeniería', icon: Cpu, accent: '#34d399' },
  { id: 'workspace', label: 'Proyectos', group: 'Sistema', icon: FolderTree, accent: '#06b6d4' },
  { id: 'history', label: 'Historial', group: 'Sistema', icon: History, accent: '#f43f5e' },
  { id: 'settings', label: 'Configuración', group: 'Sistema', icon: Settings, accent: '#cbd5e1' },
];

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('minato.sidebar.collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('minato.sidebar.collapsed', next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);
  const [visitedTabs, setVisitedTabs] = useState<Set<TabId>>(
    () => new Set<TabId>(['dashboard'])
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Listo');
  const [busy, setBusy] = useState(false);
  const [syncSnapshot, setSyncSnapshot] = useState<SyncStatusSnapshot>(() =>
    persistenceSyncManager.getSnapshot()
  );

  // Firebase Auth & Cloud sync
  const [authReady, setAuthReady] = useState(false);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Providers & status
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [availableProviders, setAvailableProviders] = useState<string[]>([]);
  const [resilienceOverview, setResilienceOverview] =
    useState<ResilienceOverviewSnapshot | null>(null);
  const [providerAvailability, setProviderAvailability] =
    useState<ProviderAvailabilityObservabilitySnapshot | null>(null);
  const [presets, setPresets] = useState<Record<string, ProviderPreset>>({});
  const [selectedProvider, setSelectedProvider] = useState(() =>
    loadSelectedProviderLocal()
  );
  const [localOnlyCloudKeys, setLocalOnlyCloudKeys] = useState(() =>
    loadLocalOnlyCloudKeysPref()
  );
  const localOnlyCloudKeysRef = useRef(localOnlyCloudKeys);
  const [providerDiagnostics, setProviderDiagnostics] =
    useState<ProviderListDiagnostics | null>(null);
  const [vaultStatus, setVaultStatus] = useState<ServerVaultStatus | null>(null);

  // Minato operational state
  const [studioSettings, setStudioSettings] = useState<StudioSettings>(
    DEFAULT_STUDIO_SETTINGS
  );
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [globalSessions, setGlobalSessions] = useState<GlobalSession[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [tasksMeta, setTasksMeta] = useState<import('./types').TasksMeta | null>(null);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [documents, setDocuments] = useState<StoredDocumentItem[]>([]);
  const [repos, setRepos] = useState<RepoSource[]>([]);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalogEntry[]>([]);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [memoryInitialScope, setMemoryInitialScope] = useState<
    MemoryScope | 'all'
  >('all');
  const [memoryInitialScopeId, setMemoryInitialScopeId] = useState('');
  const [agentsSubTab, setAgentsSubTab] = useState<'profiles' | 'coder'>(
    'profiles'
  );
  const [coderHandoffTask, setCoderHandoffTask] = useState('');

  // Conversations & Chat
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [chatModelOverride, setChatModelOverride] = useState('');
  const [chatUseProjectMemory, setChatUseProjectMemory] = useState(true);
  const [chatResearchMode, setChatResearchMode] =
    useState<ResearchUserMode>('auto');
  const [chatBypassCache, setChatBypassCache] = useState(false);
  const [chatUseKnowledgeRag, setChatUseKnowledgeRag] = useState(true);
  const [chatSelectedDocIds, setChatSelectedDocIds] = useState<string[]>([]);
  const [chatContextNotice, setChatContextNotice] =
    useState<ContextOptimizationNotice | null>(null);
  const [chatContextOverflow, setChatContextOverflow] =
    useState<ContextOverflowAlert | null>(null);

  // Workspace & Proyectos Hub
  const [activeProjectPath, setActiveProjectPath] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [projectRecords, setProjectRecords] = useState<ProjectRecord[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFile[]>([]);
  const [operations, setOperations] = useState<OperationLog[]>([]);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [pendingGlobalChatDoc, setPendingGlobalChatDoc] = useState<{
    id: string;
    docId: string;
    filename: string;
  } | null>(null);
  const [pendingLiveStudioRepairDraft, setPendingLiveStudioRepairDraft] =
    useState<PendingLiveStudioRepairDraft | null>(null);

  // Modal & Key Switch state
  const [modal, setModal] = useState<ModalRequest | null>(null);
  const [keySwitchModal, setKeySwitchModal] =
    useState<KeySwitchRequest | null>(null);

  // Authoritative client-side cache of saved providers (user-scoped localStorage + Firestore)
  const cloudUserRef = useRef<User | null>(null);
  const activeOwnerUidRef = useRef<string>('local');
  const authInitResolveRef = useRef<(() => void) | null>(null);
  const authInitPromiseRef = useRef<Promise<void>>(
    new Promise((resolve) => {
      authInitResolveRef.current = resolve;
    })
  );
  const savedProvidersRef = useRef<SavedProviderRecord[]>(loadLocalProviders('local'));
  const providersSyncedRef = useRef(false);
  const lastSyncedSignatureRef = useRef<string>('');
  const syncPromiseRef = useRef<
    Promise<{ providers?: PublicProvider[]; available?: string[] } | null> | null
  >(null);
  const syncInFlightSigRef = useRef<string>('');
  const chatAbortRef = useRef<AbortController | null>(null);
  const activeStreamTextRef = useRef('');
  const interactionIdsRef = useRef<Record<string, string>>({});
  const progressiveSummaryByConvRef = useRef<Record<string, string>>({});
  const pendingOverflowRetryRef = useRef<PendingOverflowRetry | null>(null);
  const pendingAttemptRef = useRef<PendingAttempt | null>(null);

  // Global frontend error & unhandled rejection observer -> MINATO Intelligence Log Center
  useEffect(() => {
    const seen = new Set<string>();
    const reportUiError = (component: string, message: string, stack?: string) => {
      const cleanMsg = String(message || '').trim();
      if (!cleanMsg || seen.has(cleanMsg)) return;
      if (seen.size > 40) seen.clear();
      seen.add(cleanMsg);
      apiFetch('/api/intelligence/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          component,
          operation: 'window_observer',
          message: cleanMsg.slice(0, 1500),
          stack: stack ? stack.slice(0, 2000) : undefined,
          url: window.location.pathname,
        }),
      }).catch(() => {});
    };

    const onWinError = (ev: ErrorEvent) => {
      reportUiError(
        `ui:${ev.filename ? ev.filename.split('/').pop() : 'window'}`,
        ev.message || 'Unhandled window error',
        ev.error instanceof Error ? ev.error.stack : undefined
      );
    };
    const onUnhandled = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason;
      const msg = reason instanceof Error ? reason.message : String(reason || 'Unhandled rejection');
      reportUiError(
        'ui:promise',
        msg,
        reason instanceof Error ? reason.stack : undefined
      );
    };
    window.addEventListener('error', onWinError);
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => {
      window.removeEventListener('error', onWinError);
      window.removeEventListener('unhandledrejection', onUnhandled);
    };
  }, []);
  const pendingRetryRef = useRef<PendingRetry | null>(null);


  const {
    showAlert, showConfirm, showPrompt,
    showSelect,
  } = useModalHelpers({
    setModal,
  });

  const {
    refreshStatus, refreshAgents, refreshGlobalSessions,
    refreshTasks, refreshMedia, refreshDocuments,
    refreshRepos, refreshCatalog, pushProvidersToServer,
  } = useRefreshCoreHandlers({
    setSystemStatus, setStudioSettings, setAgents,
    setGlobalSessions, setTasks, setTasksMeta, setMediaAssets,
    setDocuments, setRepos, setModelCatalog,
    activeOwnerUidRef, providersSyncedRef, lastSyncedSignatureRef,
    syncPromiseRef, syncInFlightSigRef,
  });

  const refreshProviders = useCallback(async (): Promise<string[]> => {
    const res = await apiFetch('/api/providers');
    if (!res.ok) return [];
    let data = await readJsonResponse<{
      providers?: PublicProvider[];
      available?: string[];
      presets?: Record<string, ProviderPreset>;
      vaultStatus?: ServerVaultStatus;
      credentialStatus?: ServerVaultStatus;
    }>(res, 'Error cargando proveedores.');
    const resolvedCredStatus = data.credentialStatus || data.vaultStatus;
    if (resolvedCredStatus) {
      setVaultStatus(resolvedCredStatus);
    }

    const saved = savedProvidersRef.current.filter(
      (p) => !findEndpointUrlIssue(p.url)
    );
    const serverList = data.providers || [];
    if (
      serverList.some(
        (sp) => sp.vaultLocked || sp.credentialState === 'zk_vault_locked'
      )
    ) {
      notifyZkVaultRefresh('provider_vault_locked');
    }
    const serverNeedsResync = saved.some((s) => {
      const isLocal =
        s.type === 'ollama' ||
        s.url.includes('127.0.0.1') ||
        s.url.includes('localhost');
      const hasCreds =
        Boolean(s.key || s.sealedKey || s.hasKey) ||
        s.backupKeys.length > 0 ||
        isLocal;
      const match = serverList.find((sp) => sp.name === s.name);
      if (!match) {
        return hasCreds;
      }
      if (
        match.hasKey &&
        (match.decryptionError ||
          match.vaultLocked ||
          match.credentialState === 'zk_vault_locked') &&
        !s.key
      ) {
        return false;
      }
      return (
        (!match.hasKey && Boolean(s.key || s.sealedKey)) ||
        match.model !== s.model ||
        match.url !== s.url ||
        match.type !== s.type ||
        match.enabled !== s.enabled ||
        match.priority !== s.priority ||
        (match.backupKeys?.length ?? 0) !== s.backupKeys.length
      );
    });

    if (serverNeedsResync && saved.length > 0) {
      const synced = await pushProvidersToServer(saved);
      if (synced) {
        data = {
          ...data,
          providers: synced.providers || data.providers,
          available: synced.available || data.available,
        };
      }
    } else {
      providersSyncedRef.current = true;
    }

    setProviders(data.providers || []);
    const avail: string[] = data.available || [];
    setAvailableProviders(avail);
    if (data.presets) setPresets(data.presets);
    setSelectedProvider((prev) => {
      const candidate = prev || loadSelectedProviderLocal();
      const next = candidate && avail.includes(candidate) ? candidate : avail[0] || '';
      saveSelectedProviderLocal(next);
      return next;
    });
    apiFetch('/api/providers/resilience')
      .then((r) =>
        r.ok
          ? (r.json() as Promise<ResilienceOverviewSnapshot>)
          : Promise.resolve(null)
      )
      .then((snap) => {
        if (snap) setResilienceOverview(snap);
      })
      .catch(() => {});
    apiFetch('/api/autonomous/providers/availability')
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ ok?: boolean; availability?: ProviderAvailabilityObservabilitySnapshot }>)
          : Promise.resolve(null)
      )
      .then((payload) => {
        if (payload?.availability) setProviderAvailability(payload.availability);
      })
      .catch(() => {});
    await refreshStatus();
    return avail;
  }, [pushProvidersToServer, refreshStatus]);

  const {
    refreshResilience, handleProbeProviderAvailability, refreshWorkspace,
    handleSyncProjectUpsert, handleSyncProjectDelete, handleSyncProjectVersion,
    handleSyncProjectResearchDelete, refreshBackups, loadConversationMessages,
    refreshConversations,
  } = useSyncRefreshHandlers({
    cloudUser, setResilienceOverview, setProviderAvailability,
    setConversations, activeConversationId, setActiveConversationId,
    setMessages, setChatContextNotice, setChatContextOverflow,
    setActiveProjectPath, activeProjectId, setActiveProjectId,
    setProjects, setProjectRecords, setWorkspaceFiles,
    setOperations, setBackups, cloudUserRef,
    pendingOverflowRetryRef, refreshStatus,
  });

  // Fase 29: tema, idioma y guardado automático mandan de verdad.
  useEffect(() => {
    document.documentElement.dataset.minatoTheme = studioSettings.theme || 'oscuro';
    document.documentElement.lang = studioSettings.language === 'en' ? 'en' : 'es';
    persistenceSyncManager.setAutoSaveEnabled(studioSettings.autoSaveEnabled ?? true);
  }, [studioSettings.theme, studioSettings.language, studioSettings.autoSaveEnabled]);

  useAppEffects({
    activeTab, setVisitedTabs, setSyncSnapshot,
    setProviders, setAvailableProviders, setProviderDiagnostics,
    setVaultStatus, cloudUserRef, authInitPromiseRef,
    savedProvidersRef, refreshAgents, refreshGlobalSessions,
    refreshTasks, refreshMedia, refreshDocuments,
    refreshRepos, refreshCatalog, pushProvidersToServer,
    refreshWorkspace, refreshBackups,
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      cloudUserRef.current = user;
      setCloudUser(user);
      setAuthReady(true);
      if (user) {
        const prevOwner = activeOwnerUidRef.current;
        const switchedAccount =
          prevOwner !== 'local' && prevOwner !== user.uid;
        if (switchedAccount) {
          savedProvidersRef.current = [];
          resetBootSyncState();
          lastSyncedSignatureRef.current = '';
          setProjectRecords([]);
          setActiveProjectId('');
          setActiveProjectPath('');
          setGlobalSessions([]);
        }
        activeOwnerUidRef.current = user.uid;
        setClientOwnerUid(user.uid);
        persistenceSyncManager.setOwnerUid(user.uid);
        registerFirebaseTokenProvider((forceRefresh) =>
          user.getIdToken(Boolean(forceRefresh))
        );
        try {
          setStatusMessage('Iniciando espacio privado en MINATO Beta...');
          const idToken = await user.getIdToken();
          await exchangeFirebaseIdToken(idToken);
          const profile = await ensureUserWorkspaceInitialized(user);
          if (profile.settings?.researchModeDefault) {
            setChatResearchMode(profile.settings.researchModeDefault);
          }

          const [{ providers: cloudProviders, diagnostics }, currentVaultStatus] =
            await Promise.all([
              listUserProvidersDetailed(user.uid),
              fetchServerVaultStatus().catch(() => null),
            ]);
          setProviderDiagnostics(diagnostics);
          if (currentVaultStatus) {
            setVaultStatus(currentVaultStatus);
          }

          const activeKeyId = currentVaultStatus?.activeKeyId?.trim() || '';
          const canSealToV3 = Boolean(
            currentVaultStatus &&
              !currentVaultStatus.locked &&
              currentVaultStatus.canSealNewCredentials !== false &&
              currentVaultStatus.keySource !== 'unconfigured'
          );
          const isLegacyServerCipher = (raw?: string) => {
            const trimmed = String(raw || '').trim();
            return trimmed.startsWith('enc:v2:') || trimmed.startsWith('enc:v1:');
          };
          const isZkEncV3 = (raw?: string) => {
            const kid = extractEncV3KeyId(raw);
            return Boolean(kid && /^zk[0-9a-f]{6}$/i.test(kid));
          };
          const isOutdatedEncV3 = (raw?: string) => {
            const kid = extractEncV3KeyId(raw);
            // Never auto-migrate Zero-Knowledge vault credentials (zk*) during login.
            // They must only be decrypted/re-sealed by explicit user action after unlocking their ZK vault.
            if (!kid || isZkEncV3(raw)) return false;
            return Boolean(
              activeKeyId &&
                activeKeyId !== 'unconfigured' &&
                kid !== activeKeyId
            );
          };
          const needsBackendReseal = (raw?: string) =>
            isLegacyServerCipher(raw) || isOutdatedEncV3(raw);
          const migrationCandidates = cloudProviders.filter(
            (cp) =>
              (cp.needsMigrationToV2 &&
                !cp.decryptionError &&
                (Boolean(cp.key) || cp.backupKeys.some((b) => Boolean(b.key)))) ||
              ((cp.needsLegacyUpgrade ||
                isOutdatedEncV3(cp.sealedKey) ||
                cp.backupKeys.some((b) => isOutdatedEncV3(b.sealedKey))) &&
                (needsBackendReseal(cp.sealedKey) ||
                  cp.backupKeys.some((b) => needsBackendReseal(b.sealedKey))))
          );
          if (migrationCandidates.length > 0 && !localOnlyCloudKeysRef.current && canSealToV3) {
            for (const cp of migrationCandidates) {
              const primarySource =
                cp.key || (needsBackendReseal(cp.sealedKey) ? cp.sealedKey || '' : '');
              const upgradeBackups = cp.backupKeys.filter(
                (b) => Boolean(b.key) || (!b.key && needsBackendReseal(b.sealedKey))
              );
              const trySealSlots = async (
                usePlainOnly: boolean
              ): Promise<boolean> => {
                const pSrc = usePlainOnly ? cp.key || '' : primarySource;
                const bSrcList = usePlainOnly
                  ? cp.backupKeys.filter((b) => Boolean(b.key))
                  : upgradeBackups;
                if (!pSrc && bSrcList.length === 0) return false;
                const sealedRes = await sealSecretsViaServerVault({
                  providerName: cp.name,
                  ...(pSrc ? { secret: pSrc } : {}),
                  ...(bSrcList.length > 0
                    ? {
                        backupSecrets: bSrcList.map(
                          (b) => b.key || b.sealedKey || ''
                        ),
                      }
                    : {}),
                });
                if (!sealedRes.verified || sealedRes.format !== 'enc_v3') {
                  return false;
                }
                let bIdx = 0;
                const migratedBackups = cp.backupKeys.map((b) => {
                  const shouldSeal = usePlainOnly
                    ? Boolean(b.key)
                    : Boolean(b.key) || (!b.key && needsBackendReseal(b.sealedKey));
                  if (!shouldSeal) return b;
                  const sealedBackup = sealedRes.sealedBackups?.[bIdx++] || '';
                  if (!sealedBackup.startsWith('enc:v3:')) return b;
                  return {
                    ...b,
                    key: '',
                    sealedKey: sealedBackup,
                  };
                });
                const migratedPrimarySealed = pSrc
                  ? sealedRes.sealed || cp.sealedKey
                  : cp.sealedKey;
                if (pSrc && !migratedPrimarySealed?.startsWith('enc:v3:')) {
                  return false;
                }
                await saveUserProvider(user.uid, {
                  name: cp.name,
                  type: cp.type,
                  url: cp.url,
                  model: cp.model,
                  key: '',
                  ...(migratedPrimarySealed
                    ? { sealedKey: migratedPrimarySealed }
                    : {}),
                  backupKeys: migratedBackups,
                  enabled: cp.enabled,
                  priority: cp.priority,
                });
                cp.key = '';
                cp.sealedKey = migratedPrimarySealed;
                cp.hasKey = Boolean(migratedPrimarySealed || cp.hasKey);
                cp.backupKeys = migratedBackups;
                cp.needsMigrationToV2 = false;
                cp.needsLegacyUpgrade = migratedBackups.some((b) =>
                  isLegacyServerCipher(b.sealedKey)
                );
                cp.legacyPendingRecovery = false;
                return true;
              };

              try {
                await trySealSlots(false);
              } catch {
                // Case B or partial mixed doc: seal any plaintext slots if present,
                // while preserving unreadable legacy enc:v2/enc:v1 intact in Firestore.
                let partialOk = false;
                if (cp.needsMigrationToV2) {
                  try {
                    partialOk = await trySealSlots(true);
                  } catch {
                    partialOk = false;
                  }
                }
                if (!partialOk && cp.needsLegacyUpgrade) {
                  cp.legacyPendingRecovery = true;
                }
              }
            }
          }

          const localProviders = loadLocalProviders(user.uid);
          const { merged, toUploadToCloud } = mergeProviderLists(
            cloudProviders.map((cp) => ({
              name: cp.name,
              type: cp.type,
              url: cp.url,
              model: cp.model,
              key: cp.key,
              sealedKey: cp.sealedKey,
              hasKey: cp.hasKey,
              backupKeys: cp.backupKeys || [],
              enabled: cp.enabled,
              priority: cp.priority,
              decryptionError: cp.decryptionError,
              configurationIssue: cp.configurationIssue,
              needsMigrationToV2: cp.needsMigrationToV2,
              needsLegacyUpgrade: cp.needsLegacyUpgrade,
              legacyPendingRecovery: cp.legacyPendingRecovery,
              recoveredVia: cp.recoveredVia,
              legacyFormat: cp.legacyFormat,
              recoveryStatus: cp.recoveryStatus,
            })),
            localProviders,
            user.uid
          );
          savedProvidersRef.current = merged;

          for (const item of toUploadToCloud) {
            try {
              const cloudPayload = localOnlyCloudKeysRef.current
                ? { ...item, key: '', sealedKey: undefined, clearKey: true, backupKeys: [] }
                : item;
              await saveUserProvider(user.uid, cloudPayload);
            } catch {
              // non-blocking upload of local pre-login metadata/keys
            }
          }

          if (merged.length > 0 || switchedAccount) {
            await pushProvidersToServer(merged, {
              ownerUid: user.uid,
              clearSession: switchedAccount,
              force: true,
            });
          }

          if (profile.lastActiveProjectId || profile.lastActiveProjectPath) {
            await apiFetch('/api/workspace/projects/active', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                projectId: profile.lastActiveProjectId || undefined,
                folderPath: profile.lastActiveProjectPath || undefined,
              }),
            }).catch(() => {});
          }

          const [avail] = await Promise.all([
            refreshProviders(),
            refreshWorkspace(),
            refreshConversations(undefined, user),
          ]);
          if (
            profile.selectedProvider &&
            avail.includes(profile.selectedProvider)
          ) {
            saveSelectedProviderLocal(profile.selectedProvider);
            setSelectedProvider(profile.selectedProvider);
          }
          await persistenceSyncManager.flushOfflineQueue();
          const pendingRecoveryNames = cloudProviders
            .filter((cp) => cp.decryptionError || cp.legacyPendingRecovery)
            .map((cp) => cp.name);
          setStatusMessage(
            diagnostics.permissionDenied
              ? 'Error de permisos en Firestore al recuperar proveedores'
              : diagnostics.firebaseUnavailable
                ? 'Sin conexión con Firebase Firestore al recuperar proveedores'
                : pendingRecoveryNames.length > 0
                  ? `MINATO Beta listo (${user.email || 'Google'}) · Credenciales legadas pendientes de recuperación: ${pendingRecoveryNames.join(', ')}`
                  : `MINATO Beta listo (${user.email || 'Google'})`
          );
        } catch (err: unknown) {
          setStatusMessage('Error al sincronizar con Firestore');
          await showAlert(
            'Error de sincronización',
            err instanceof Error ? err.message : String(err)
          );
        } finally {
          authInitResolveRef.current?.();
          authInitResolveRef.current = null;
        }
      } else {
        const prevOwner = activeOwnerUidRef.current;
        const wasCloudUser = prevOwner !== 'local';
        if (wasCloudUser) {
          clearLocalProviders(prevOwner);
          resetBootSyncState();
          lastSyncedSignatureRef.current = '';
          setProviderDiagnostics(null);
        }
        registerFirebaseTokenProvider(null);
        if (wasCloudUser) {
          await clearFirebaseSession();
        }
        activeOwnerUidRef.current = 'local';
        setClientOwnerUid(null);
        persistenceSyncManager.setOwnerUid('local');
        const localProviders = loadLocalProviders('local');
        savedProvidersRef.current = localProviders;
        if (localProviders.length > 0 || wasCloudUser) {
          await pushProvidersToServer(localProviders, {
            ownerUid: 'local',
            clearSession: wasCloudUser,
            force: wasCloudUser,
          });
        }
        if (wasCloudUser) {
          setProjectRecords([]);
          setActiveProjectId('');
          setActiveProjectPath('');
        }
        await refreshProviders();
        await refreshWorkspace();
        await refreshConversations(undefined, null);
        setStatusMessage('Sesión local lista');
        authInitResolveRef.current?.();
        authInitResolveRef.current = null;
      }
    });
    return unsubscribe;
  }, []);

  const {
    handleGoogleSignIn, handleGoogleSignOut, handleCreateConversation,
    handleRenameConversation, handleDeleteConversation, handleArchiveConversation,
    handleTrashConversation, handleRestoreConversation, handleLinkConversationProject,
  } = createAuthConversationHandlers({
    cloudUser, setAuthBusy, conversations,
    setConversations, activeConversationId, setActiveConversationId,
    setMessages, activeProjectId, showAlert,
    showConfirm, showPrompt, refreshConversations,
  });

  const {
    handlePersistProvider, handleToggleLocalOnlyCloudKeys, handleDeletePersistedProvider,
    handleRotateProviderKey, handleAddPoolKeys, handleUpdatePoolKey,
    handleDeletePoolKey, handleTestPoolKey, handleUpdateResilienceBudget,
    handleUpdateStudioSettings, handleUpdateConversationInstructions, handleSaveResearchToProject,
  } = useProviderHandlers({
    setStatusMessage, cloudUser, providers,
    setProviders, setAvailableProviders, setResilienceOverview,
    setLocalOnlyCloudKeys, localOnlyCloudKeysRef, studioSettings,
    setStudioSettings, setConversations, messages,
    setChatResearchMode, activeProjectId, cloudUserRef,
    activeOwnerUidRef, savedProvidersRef, showAlert,
    refreshStatus, refreshCatalog, pushProvidersToServer,
    refreshProviders,
  });

  const {
    sendChatAttempt, handleStopGeneration,
  } = useChatAttempt({
    setStatusMessage, setBusy, cloudUser,
    availableProviders, selectedProvider, localOnlyCloudKeysRef,
    studioSettings, conversations, setConversations,
    activeConversationId, messages, setMessages,
    chatModelOverride, chatUseProjectMemory, chatResearchMode,
    chatBypassCache, chatUseKnowledgeRag, chatSelectedDocIds,
    setChatSelectedDocIds, setChatContextNotice, setChatContextOverflow,
    activeProjectPath, setKeySwitchModal, activeOwnerUidRef,
    savedProvidersRef, providersSyncedRef, chatAbortRef,
    activeStreamTextRef, interactionIdsRef, progressiveSummaryByConvRef,
    pendingOverflowRetryRef, pendingAttemptRef, pendingRetryRef,
    showAlert, pushProvidersToServer, refreshProviders,
    refreshConversations,
  });

  const {
    handleSelectProvider, handleSendMessage, handleRegenerateLast,
    handleRetryReducedContext, handleSendSelectionToChat, handleActivateCatalogModel,
    handleTestCatalogModelInChat, handleToggleFavoriteModel, openMemoryManager,
  } = createCatalogChatHandlers({
    setActiveTab, setStatusMessage, cloudUser,
    presets, setSelectedProvider, setStudioSettings,
    setMemoryModalOpen, setMemoryInitialScope, setMemoryInitialScopeId,
    messages, setChatDraft, setChatModelOverride,
    setChatContextOverflow, savedProvidersRef, chatAbortRef,
    activeStreamTextRef, pendingOverflowRetryRef, pendingAttemptRef,
    showAlert, refreshProviders, handlePersistProvider,
    sendChatAttempt,
  });

  const projectName = activeProjectPath
    ? activeProjectPath.split('/').pop() || activeProjectPath
    : '';
  const activeNavItem = NAV_ITEMS.find((n) => n.id === activeTab);
  const effectiveSelectedProvider = availableProviders.includes(selectedProvider)
    ? selectedProvider
    : availableProviders[0] || '';
  const effectiveSelectedModel =
    chatModelOverride ||
    providers.find((p) => p.name === effectiveSelectedProvider)?.model ||
    '';

  return (
    <div className="surface-canvas flex h-screen max-w-[100vw] overflow-hidden text-[#F1F5FF]">
      <AppNavigation
        navItems={NAV_ITEMS} activeTab={activeTab} setActiveTab={setActiveTab}
        sidebarCollapsed={sidebarCollapsed} mobileNavOpen={mobileNavOpen}
        setMobileNavOpen={setMobileNavOpen} authReady={authReady} cloudUser={cloudUser}
        authBusy={authBusy} handleGoogleSignIn={handleGoogleSignIn}
        handleGoogleSignOut={handleGoogleSignOut} projectName={projectName}
        availableProviders={availableProviders}
        toggleSidebarCollapsed={toggleSidebarCollapsed}
      />

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <AppHeader
          setMobileNavOpen={setMobileNavOpen} activeNavLabel={activeNavItem?.label}
          projectName={projectName} statusMessage={statusMessage}
          syncSnapshot={syncSnapshot} freeModeOnly={studioSettings.freeModeOnly}
          availableProviders={availableProviders}
          effectiveSelectedProvider={effectiveSelectedProvider}
          effectiveSelectedModel={effectiveSelectedModel} busy={busy}
        />

        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <Suspense
            fallback={
              <div className="flex h-full min-h-0 flex-col gap-4 bg-transparent p-6">
                <div className="flex items-center gap-2.5 text-[13px] text-[#98A8CA]">
                  <Loader2 size={15} className="animate-spin text-[#00BFFF]" />
                  <span>Cargando módulo...</span>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="tahoe-kpi h-24 rounded-2xl" />
                  <div className="tahoe-kpi h-24 rounded-2xl" />
                  <div className="tahoe-kpi h-24 rounded-2xl" />
                </div>
                <div className="glass-card min-h-[220px] flex-1 rounded-2xl" />
              </div>
            }
          >
          {visitedTabs.has('dashboard') && (
            <div className={activeTab === 'dashboard' ? 'h-full min-h-0' : 'hidden'}>
              <DashboardTab
                activeProjectPath={activeProjectPath}
                providers={providers}
                availableProviders={availableProviders}
                agents={agents}
                globalSessions={globalSessions}
                tasks={tasks}
                mediaAssets={mediaAssets}
                documents={documents}
                repos={repos}
                settings={studioSettings}
                isActive={activeTab === 'dashboard'}
                onNavigate={(tab) => setActiveTab(tab)}
                onToggleFreeMode={(freeOnly) =>
                  handleUpdateStudioSettings({ freeModeOnly: freeOnly })
                }
                onOpenMemoryManager={() => openMemoryManager('all', '')}
              />
            </div>
          )}

          {visitedTabs.has('live-studio') && (
            <div className={activeTab === 'live-studio' ? 'h-full min-h-0' : 'hidden'}>
              <LiveStudioTab
                activeProjectPath={activeProjectPath}
                activeProjectId={activeProjectId}
                getSavedProvidersForSync={() =>
                  stripSecretsForRequest(
                    savedProvidersRef.current.filter(
                      (p) => !findEndpointUrlIssue(p.url)
                    )
                  )
                }
                onRefreshWorkspace={() => refreshWorkspace()}
                onRefreshBackups={refreshBackups}
                onNavigateToGlobalChat={() => setActiveTab('global-chat')}
                onSendDiagnosticsToGlobalChat={(prompt, projectPath, projectId) => {
                  setPendingLiveStudioRepairDraft({
                    id: `ls-repair-${Date.now()}`,
                    prompt,
                    projectPath,
                    projectId,
                  });
                  setActiveTab('global-chat');
                }}
                onAlert={showAlert}
                onConfirm={showConfirm}
                onPrompt={showPrompt}
                onStatusMessage={setStatusMessage}
              />
            </div>
          )}

          {visitedTabs.has('global-chat') && (
            <div className={activeTab === 'global-chat' ? 'h-full min-h-0' : 'hidden'}>
              <GlobalChatTab
                ownerUid={cloudUser?.uid || 'local'}
                sessions={globalSessions}
                agents={agents}
                availableProviders={availableProviders}
                modelCatalog={modelCatalog}
                documents={documents}
                activeProjectPath={activeProjectPath}
                activeProjectId={activeProjectId}
                projectRecords={projectRecords}
                settings={studioSettings}
                getSavedProvidersForSync={() =>
                  stripSecretsForRequest(
                    savedProvidersRef.current.filter(
                      (p) => !findEndpointUrlIssue(p.url)
                    )
                  )
                }
                onRefreshSessions={refreshGlobalSessions}
                onRefreshTasks={refreshTasks}
                onRefreshWorkspace={() => refreshWorkspace()}
                onSyncProjectUpsert={handleSyncProjectUpsert}
                onOpenMemoryManager={(targetProjectPath?: string) =>
                  openMemoryManager(
                    targetProjectPath ? 'project' : 'global',
                    targetProjectPath || 'global'
                  )
                }
                onOpenLiveStudio={async (targetProjectPath?: string) => {
                  if (targetProjectPath && targetProjectPath !== activeProjectPath) {
                    try {
                      const res = await apiFetch('/api/workspace/projects/authorize', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ folderPath: targetProjectPath }),
                      });
                      if (res.ok) {
                        await refreshWorkspace();
                      }
                    } catch {
                      // keep current active workspace if authorization fails
                    }
                  }
                  setActiveTab('live-studio');
                }}
                onOpenInProjects={async (targetProjectId: string, targetProjectPath: string) => {
                  if (targetProjectPath && targetProjectPath !== activeProjectPath) {
                    try {
                      const res = await apiFetch('/api/workspace/projects/authorize', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          folderPath: targetProjectPath,
                          ...(targetProjectId ? { projectId: targetProjectId } : {}),
                        }),
                      });
                      if (res.ok) {
                        await refreshWorkspace();
                      }
                    } catch {
                      // fallback to opening Proyectos tab even if authorize throws
                    }
                  } else {
                    await refreshWorkspace();
                  }
                  setActiveTab('workspace');
                }}
                onOpenIntelligence={() => setActiveTab('intelligence')}
                onSendSynthesisToCodingAgent={(synthesisPrompt) => {
                  setCoderHandoffTask(synthesisPrompt);
                  setAgentsSubTab('coder');
                  setActiveTab('agents');
                }}
                onAlert={showAlert}
                onConfirm={showConfirm}
                onPrompt={showPrompt}
                onStatusMessage={setStatusMessage}
                onBusyChange={setBusy}
                externalRepairDraft={pendingLiveStudioRepairDraft}
                onConsumeExternalRepairDraft={() => setPendingLiveStudioRepairDraft(null)}
                pendingDocumentAttach={pendingGlobalChatDoc}
                onConsumePendingDocumentAttach={() => setPendingGlobalChatDoc(null)}
              />
            </div>
          )}

          {visitedTabs.has('chat') && (
            <div className={activeTab === 'chat' ? 'h-full min-h-0' : 'hidden'}>
              <ChatTab
                conversations={conversations}
                activeConversationId={activeConversationId}
                messages={messages}
                availableProviders={availableProviders}
                selectedProvider={effectiveSelectedProvider}
                activeProviderModel={effectiveSelectedModel}
                onSelectProvider={handleSelectProvider}
                onSelectConversation={(id) => loadConversationMessages(id)}
                onCreateConversation={() => handleCreateConversation()}
                onRenameConversation={() => handleRenameConversation()}
                onDeleteConversation={() => handleDeleteConversation()}
                onArchiveConversation={handleArchiveConversation}
                onTrashConversation={handleTrashConversation}
                onRestoreConversation={handleRestoreConversation}
                onLinkConversationProject={handleLinkConversationProject}
                onSaveResearchToProject={handleSaveResearchToProject}
                projects={projectRecords}
                activeProjectId={activeProjectId}
                bypassCache={chatBypassCache}
                onToggleBypassCache={setChatBypassCache}
                onSendMessage={handleSendMessage}
                onStopGeneration={handleStopGeneration}
                workspaceFiles={workspaceFiles}
                activeProjectPath={activeProjectPath}
                draftInput={chatDraft}
                setDraftInput={setChatDraft}
                onShowAlert={showAlert}
                onSelectItem={showSelect}
                onStatusMessage={setStatusMessage}
                onOpenProviders={() => setActiveTab('providers')}
                onOpenKeySwitch={(providerName) =>
                  setKeySwitchModal({
                    providerName,
                    exhaustedMode: false,
                    hasRetry: false,
                  })
                }
                busy={busy}
                modelOverride={chatModelOverride}
                onChangeModelOverride={setChatModelOverride}
                modelCatalog={modelCatalog}
                useProjectMemory={chatUseProjectMemory}
                onToggleProjectMemory={setChatUseProjectMemory}
                researchMode={chatResearchMode}
                onChangeResearchMode={setChatResearchMode}
                useKnowledgeRag={chatUseKnowledgeRag}
                onToggleKnowledgeRag={setChatUseKnowledgeRag}
                onUpdateConversationInstructions={
                  handleUpdateConversationInstructions
                }
                onRegenerateLast={handleRegenerateLast}
                contextNotice={chatContextNotice}
                contextOverflow={chatContextOverflow}
                onRetryReducedContext={handleRetryReducedContext}
                onDismissContextOverflow={() => setChatContextOverflow(null)}
                libraryDocuments={documents}
                selectedDocIds={chatSelectedDocIds}
                onToggleDocId={(docId) =>
                  setChatSelectedDocIds((prev) =>
                    prev.includes(docId)
                      ? prev.filter((id) => id !== docId)
                      : [...prev, docId]
                  )
                }
              />
            </div>
          )}

          {activeTab === 'agents' && (
            <AgentsTab
              agents={agents}
              availableProviders={availableProviders}
              modelCatalog={modelCatalog}
              onRefreshAgents={refreshAgents}
              onOpenMemoryForAgent={(agentId) =>
                openMemoryManager('agent', agentId)
              }
              activeProjectPath={activeProjectPath}
              selectedProvider={effectiveSelectedProvider}
              activeProviderModel={effectiveSelectedModel}
              onSelectProvider={handleSelectProvider}
              getProviderConfig={(name) =>
                savedProvidersRef.current.find((p) => p.name === name)
              }
              backups={backups}
              onRefreshWorkspace={() => refreshWorkspace()}
              onRefreshBackups={refreshBackups}
              onConfirm={showConfirm}
              onAlert={showAlert}
              onBusyChange={setBusy}
              onKeyError={(providerName, reason) =>
                setKeySwitchModal({
                  providerName,
                  reason,
                  exhaustedMode: true,
                  hasRetry: false,
                })
              }
              initialSubTab={agentsSubTab}
              initialCoderTask={coderHandoffTask}
            />
          )}

          {visitedTabs.has('workspace') && (
            <div className={activeTab === 'workspace' ? 'h-full min-h-0' : 'hidden'}>
              <WorkspaceTab
                activePath={activeProjectPath}
                activeProjectId={activeProjectId}
                projects={projects}
                projectRecords={projectRecords}
                conversations={conversations}
                files={workspaceFiles}
                operations={operations}
                syncSnapshot={syncSnapshot}
                cloudUid={cloudUser?.uid || null}
                onSyncProjectUpsert={handleSyncProjectUpsert}
                onSyncProjectDelete={handleSyncProjectDelete}
                onSyncProjectVersion={handleSyncProjectVersion}
                onSyncProjectResearchDelete={handleSyncProjectResearchDelete}
                onRefresh={refreshWorkspace}
                onRefreshBackups={refreshBackups}
                onSendSelectionToChat={handleSendSelectionToChat}
                onOpenConversation={async (conversationId) => {
                  await loadConversationMessages(conversationId);
                  setActiveTab('chat');
                }}
                onCreateConversationForProject={async (pid) => {
                  await handleCreateConversation(pid);
                  setActiveTab('chat');
                }}
                onOpenInGlobalChat={async (projectPath, projectId) => {
                  if (projectPath && (projectPath !== activeProjectPath || (projectId && projectId !== activeProjectId))) {
                    await apiFetch('/api/workspace/projects/active', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        projectId: projectId || undefined,
                        folderPath: projectPath,
                      }),
                    }).catch(() => {});
                    await refreshWorkspace();
                  }
                  setActiveTab('global-chat');
                }}
                onOpenInLiveStudio={async (projectPath, projectId) => {
                  if (projectPath && (projectPath !== activeProjectPath || (projectId && projectId !== activeProjectId))) {
                    try {
                      const res = await apiFetch('/api/workspace/projects/active', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          projectId: projectId || undefined,
                          folderPath: projectPath,
                        }),
                      });
                      if (!res.ok) {
                        const errData = (await res.json().catch(() => ({}))) as { error?: string };
                        setStatusMessage(
                          errData.error || 'No se pudo activar el proyecto; intentando recuperar en Live Studio...'
                        );
                      } else {
                        await refreshWorkspace();
                      }
                    } catch (err: unknown) {
                      setStatusMessage(
                        err instanceof Error
                          ? `Aviso al abrir proyecto: ${err.message}`
                          : 'Error temporal activando proyecto en Live Studio.'
                      );
                    }
                  }
                  if (projectPath) setActiveProjectPath(projectPath);
                  if (projectId) setActiveProjectId(projectId);
                  setActiveTab('live-studio');
                }}
                onConfirm={showConfirm}
                onPrompt={showPrompt}
                onAlert={showAlert}
                onStatusMessage={setStatusMessage}
                onOpenProjectMemory={() =>
                  openMemoryManager(
                    activeProjectPath ? 'project' : 'global',
                    activeProjectPath || 'global'
                  )
                }
                onOpenRepos={() => setActiveTab('repos')}
              />
            </div>
          )}

          {activeTab === 'providers' && (
            <ProvidersTab
              providers={providers}
              presets={presets}
              cloudActive={Boolean(cloudUser)}
              cloudUserUid={cloudUser?.uid || null}
              cloudUserEmail={cloudUser?.email || null}
              localOnlyCloudKeys={localOnlyCloudKeys}
              onToggleLocalOnlyCloudKeys={handleToggleLocalOnlyCloudKeys}
              providerDiagnostics={providerDiagnostics}
              vaultStatus={vaultStatus}
              onVaultStatusChange={setVaultStatus}
              selectedProvider={effectiveSelectedProvider}
              onSelectProvider={handleSelectProvider}
              onUseInChat={async (providerName) => {
                await handleSelectProvider(providerName);
                setActiveTab('chat');
              }}
              onPersistProvider={handlePersistProvider}
              onDeletePersistedProvider={handleDeletePersistedProvider}
              onRotateKey={handleRotateProviderKey}
              onRefresh={async () => {
                await refreshProviders();
                await refreshCatalog();
              }}
              onConfirm={showConfirm}
              onAlert={showAlert}
              freeModeOnly={studioSettings.freeModeOnly}
              onToggleFreeMode={(freeOnly) =>
                handleUpdateStudioSettings({ freeModeOnly: freeOnly })
              }
              onOpenModelsCatalog={() => setActiveTab('models')}
              resilience={resilienceOverview}
              onRefreshResilience={refreshResilience}
              providerAvailability={providerAvailability}
              onProbeProvider={handleProbeProviderAvailability}
              onAddPoolKeys={handleAddPoolKeys}
              onUpdatePoolKey={handleUpdatePoolKey}
              onDeletePoolKey={handleDeletePoolKey}
              onTestPoolKey={handleTestPoolKey}
              onUpdateResilienceBudget={handleUpdateResilienceBudget}
            />
          )}

          {activeTab === 'models' && (
            <ModelsTab
              catalog={modelCatalog}
              providers={providers}
              settings={studioSettings}
              onRefreshCatalog={refreshCatalog}
              onActivateModel={handleActivateCatalogModel}
              onTestModelInChat={handleTestCatalogModelInChat}
              onToggleFavorite={handleToggleFavoriteModel}
              onAlert={showAlert}
              onStatusMessage={setStatusMessage}
            />
          )}

          {activeTab === 'media' && (
            <MediaTab
              assets={mediaAssets}
              catalog={modelCatalog}
              providers={providers}
              activeProjectPath={activeProjectPath}
              settings={studioSettings}
              getSavedProvidersForSync={() =>
                stripSecretsForRequest(
                  savedProvidersRef.current.filter(
                    (p) => !findEndpointUrlIssue(p.url)
                  )
                )
              }
              onRefreshMedia={refreshMedia}
              onRefreshWorkspace={() => refreshWorkspace()}
              onConfirm={showConfirm}
              onPrompt={showPrompt}
              onAlert={showAlert}
              onStatusMessage={setStatusMessage}
            />
          )}

          {activeTab === 'documents' && (
            <DocumentsTab
              documents={documents}
              onRefreshDocuments={refreshDocuments}
              onSendToChat={(doc) => {
                setChatSelectedDocIds((prev) =>
                  prev.includes(doc.id) ? prev : [...prev, doc.id]
                );
                setActiveTab('chat');
                setStatusMessage(`Documento adjunto a Chat IA: ${doc.filename}`);
              }}
              onSendToGlobalChat={(doc) => {
                // Fase 21: adjunta de verdad, no solo cambia de pestaña.
                setPendingGlobalChatDoc({
                  id: `${doc.id}-${Date.now()}`,
                  docId: doc.id,
                  filename: doc.filename,
                });
                setActiveTab('global-chat');
                setStatusMessage(`Documento adjunto a Chat Global: ${doc.filename}`);
              }}
              onAlert={showAlert}
              onConfirm={showConfirm}
              onStatusMessage={setStatusMessage}
            />
          )}

          {activeTab === 'repos' && (
            <ReposTab
              repos={repos}
              activeProjectPath={activeProjectPath}
              onRefreshRepos={refreshRepos}
              onRefreshWorkspace={() => refreshWorkspace()}
              onOpenInWorkspace={() => setActiveTab('workspace')}
              onAnalyzeInGlobalChat={(_repo, promptText) => {
                setActiveTab('global-chat');
                setStatusMessage(
                  `Pega o ejecuta análisis del repositorio: ${promptText.slice(0, 60)}...`
                );
              }}
              onConfirm={showConfirm}
              onAlert={showAlert}
              onStatusMessage={setStatusMessage}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksTab
              tasks={tasks}
              tasksMeta={tasksMeta}
              onRefreshTasks={refreshTasks}
              onAlert={showAlert}
            />
          )}

          {activeTab === 'intelligence' && (
            <SystemIntelligenceTab
              activeProjectPath={activeProjectPath}
              allowPaid={!studioSettings.freeModeOnly}
              getSavedProvidersForSync={() =>
                stripSecretsForRequest(
                  savedProvidersRef.current.filter(
                    (p) => !findEndpointUrlIssue(p.url)
                  )
                )
              }
              onRefreshWorkspace={() => refreshWorkspace()}
              onAlert={showAlert}
              onConfirm={showConfirm}
              onStatusMessage={setStatusMessage}
            />
          )}

          {activeTab === 'engineering' && (
            <EngineeringTab
              activeProjectPath={activeProjectPath}
              onAlert={showAlert}
              onConfirm={showConfirm}
              onStatusMessage={setStatusMessage}
            />
          )}

          {activeTab === 'autonomous-control' && (
            <div className="h-full min-h-0 w-full">
              <AutonomousControlTab
                ownerUid={cloudUser?.uid || 'local'}
                activeProjectId={activeProjectId}
                activeProjectPath={activeProjectPath}
                onStatusMessage={setStatusMessage}
              />
            </div>
          )}

          {activeTab === 'history' && (
            <HistoryTab
              globalSessions={globalSessions}
              conversations={conversations}
              backups={backups}
              onRefreshBackups={refreshBackups}
              onRefreshWorkspace={() => refreshWorkspace()}
              onOpenConversation={async (conversationId) => {
                await loadConversationMessages(conversationId);
                setActiveTab('chat');
              }}
              onOpenGlobalChat={() => setActiveTab('global-chat')}
              onConfirm={showConfirm}
              onAlert={showAlert}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              status={systemStatus}
              cloudUserUid={cloudUser?.uid || null}
              cloudUserEmail={cloudUser?.email || null}
              localOnlyCloudKeys={localOnlyCloudKeys}
              studioSettings={studioSettings}
              syncSnapshot={syncSnapshot}
              onUpdateStudioSettings={handleUpdateStudioSettings}
              onVaultStatusChange={setVaultStatus}
              onOpenMemoryManager={() => openMemoryManager('all', '')}
              onRefreshWorkspace={() => refreshWorkspace()}
              onRefreshProviders={async () => {
                await refreshProviders();
                await refreshCatalog();
              }}
              onRefreshBackups={refreshBackups}
            />
          )}
          </Suspense>
        </main>
      </div>

      <AppModals
        memoryModalOpen={memoryModalOpen} setMemoryModalOpen={setMemoryModalOpen}
        activeProjectPath={activeProjectPath} agents={agents}
        memoryInitialScope={memoryInitialScope}
        memoryInitialScopeId={memoryInitialScopeId} modal={modal} setModal={setModal}
        keySwitchModal={keySwitchModal} setKeySwitchModal={setKeySwitchModal}
        providers={providers} availableProviders={availableProviders} presets={presets}
        handleRotateProviderKey={handleRotateProviderKey}
        setStatusMessage={setStatusMessage} pendingRetryRef={pendingRetryRef}
        sendChatAttempt={sendChatAttempt} handleSelectProvider={handleSelectProvider}
        setActiveTab={setActiveTab}
      />
    </div>
  );
}

export default App;
