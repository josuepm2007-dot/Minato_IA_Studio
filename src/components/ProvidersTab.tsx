import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Gauge,
  Gift,
  KeyRound,
  Lock,
  MessageSquare,
  PlugZap,
  Plus,
  RefreshCw,
  Save,
  Shield,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  fetchUserZkVaultEnvelope,
  type ProviderListDiagnostics,
  type ServerVaultStatus,
} from '../services/firestoreStore';
import type {
  ProviderAvailabilityObservabilitySnapshot,
  ProviderPreset,
  ProviderType,
  PublicProvider,
  ResilienceBudgetConfig,
  ResilienceOverviewSnapshot,
} from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';
import { runClassifyAll, classifyProgressLabel, runRevalidate, revalidateSummaryLabel, type ClassifyProgress, type RevalidateProgress } from '../utils/classifyAll';
import { PRICING_META, PRICING_OVERRIDES_KEY, SPEED_META, SPEED_OVERRIDES_KEY, classifyPricing, isLocalProvider, speedBadge, readOverrides, writeOverride, modelKey, type ModelSpeedLabel } from '../utils/modelBadges';
import {
  detectKeyMismatch,
  findEndpointUrlIssue,
  isKeyOptionalProviderUrl,
  sanitizeClientApiKey,
} from '../utils/providerStorage';
import { BackupKeysSection } from './providers/BackupKeysSection';
import { LiveCatalogSection } from './providers/LiveCatalogSection';
import { LocalLmBridgePanel } from './providers/LocalLmBridgePanel';
import { ProviderIntelligenceDashboard } from './providers/ProviderIntelligenceDashboard';
import { ZkVaultSection } from './ZkVaultSection';

interface ProvidersTabProps {
  providers: PublicProvider[];
  presets: Record<string, ProviderPreset>;
  cloudActive: boolean;
  cloudUserUid?: string | null;
  cloudUserEmail?: string | null;
  localOnlyCloudKeys: boolean;
  onToggleLocalOnlyCloudKeys: (localOnly: boolean) => Promise<void> | void;
  providerDiagnostics?: ProviderListDiagnostics | null;
  vaultStatus?: ServerVaultStatus | null;
  onVaultStatusChange?: (status: ServerVaultStatus) => void;
  selectedProvider: string;
  onSelectProvider: (providerName: string) => Promise<void> | void;
  onUseInChat: (providerName: string) => Promise<void> | void;
  onPersistProvider: (input: {
    name: string;
    oldName?: string;
    type: ProviderType;
    url: string;
    model: string;
    key?: string;
    keepExistingKey?: boolean;
    enabled: boolean;
    priority: number;
  }) => Promise<void>;
  onDeletePersistedProvider: (name: string) => Promise<void>;
  onRotateKey: (input: {
    name: string;
    newKey?: string;
    backupIndex?: number;
    label?: string;
    archiveOldKey?: boolean;
    markOldExhausted?: boolean;
    reactivateBackupIndex?: number;
    deleteBackupIndex?: number;
    fallbackMeta?: {
      type: ProviderType;
      url: string;
      model: string;
      enabled: boolean;
      priority: number;
    };
  }) => Promise<void>;
  onRefresh: () => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onAlert: (title: string, message: string) => Promise<void>;
  freeModeOnly?: boolean;
  onToggleFreeMode?: (freeOnly: boolean) => Promise<void>;
  onOpenModelsCatalog?: () => void;
  resilience?: ResilienceOverviewSnapshot | null;
  onRefreshResilience?: () => Promise<void>;
  onAddPoolKeys?: (
    providerName: string,
    keys: Array<{
      label?: string;
      key: string;
      enabled?: boolean;
      priority?: number;
      weight?: number;
    }>
  ) => Promise<{ addedCount: number; skippedCount: number } | void>;
  onUpdatePoolKey?: (
    providerName: string,
    keyId: string,
    patch: {
      label?: string;
      key?: string;
      enabled?: boolean;
      exhausted?: boolean;
      priority?: number;
      weight?: number;
      reactivate?: boolean;
    },
    metaHint?: { keyPreview?: string; slot?: 'primary' | 'backup'; backupIndex?: number }
  ) => Promise<void>;
  onDeletePoolKey?: (
    providerName: string,
    keyId: string,
    metaHint?: { keyPreview?: string; slot?: 'primary' | 'backup'; backupIndex?: number }
  ) => Promise<void>;
  onTestPoolKey?: (providerName: string, keyId: string) => Promise<{ ok: boolean; message: string }>;
  onUpdateResilienceBudget?: (patch: Partial<ResilienceBudgetConfig>) => Promise<void>;
  providerAvailability?: ProviderAvailabilityObservabilitySnapshot | null;
  onProbeProvider?: (providerId: string) => Promise<void>;
}

export function ProvidersTab({
  providers,
  presets,
  cloudActive,
  cloudUserUid = null,
  cloudUserEmail = null,
  localOnlyCloudKeys,
  onToggleLocalOnlyCloudKeys,
  providerDiagnostics = null,
  vaultStatus = null,
  onVaultStatusChange,
  selectedProvider,
  onSelectProvider,
  onUseInChat,
  onPersistProvider,
  onDeletePersistedProvider,
  onRotateKey,
  onRefresh,
  onConfirm,
  onAlert,
  freeModeOnly = true,
  onToggleFreeMode,
  onOpenModelsCatalog,
  resilience = null,
  onRefreshResilience,
  onAddPoolKeys,
  onUpdatePoolKey,
  onDeletePoolKey,
  onTestPoolKey,
  onUpdateResilienceBudget,
  providerAvailability = null,
  onProbeProvider,
}: ProvidersTabProps) {
  const presetEntries = useMemo(() => Object.entries(presets), [presets]);
  const freePresets = useMemo(
    () => presetEntries.filter(([, p]) => p.tier === 'free'),
    [presetEntries]
  );
  const paidPresets = useMemo(
    () => presetEntries.filter(([, p]) => p.tier === 'paid'),
    [presetEntries]
  );
  const presetNames = useMemo(
    () => presetEntries.map(([k]) => k),
    [presetEntries]
  );

  const [viewMode, setViewMode] = useState<'config' | 'intelligence' | 'directory'>('config');
  const [loadingResilience, setLoadingResilience] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState(
    presetNames[0] || 'Groq'
  );
  const [currentName, setCurrentName] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [ptype, setPtype] = useState<ProviderType>('auto');
  const [keyInput, setKeyInput] = useState('');
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [url, setUrl] = useState('');
  const [model, setModel] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [priority, setPriority] = useState(100);
  const [status, setStatus] = useState(
    cloudActive
      ? localOnlyCloudKeys
        ? 'Claves en memoria del servidor de MINATO; en Firestore solo metadatos, sin claves'
        : 'Claves en memoria del servidor y respaldadas cifradas en tu Firestore privado'
      : 'Claves en memoria del servidor de MINATO: sin cuenta se pierden al reiniciar'
  );
  const [testing, setTesting] = useState(false);
  const [testingSeconds, setTestingSeconds] = useState(0);
  useEffect(() => {
    if (!testing) { setTestingSeconds(0); return; }
    const started = Date.now();
    const timer = setInterval(() => setTestingSeconds((Date.now() - started) / 1000), 100);
    return () => clearInterval(timer);
  }, [testing]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  // Fase 19.8: precio real por modelo si la API lo expone (OpenRouter).
  // Fase 19.9: claveado por proveedor::modelo y se limpia al cambiar
  // de proveedor; el precio de OpenRouter no se hereda en Groq.
  const [modelPricing, setModelPricing] = useState<Record<string, 'gratis' | 'paga'>>({});
  const [modelSearch, setModelSearch] = useState('');
  const [classifyProgress, setClassifyProgress] = useState<ClassifyProgress | null>(null);
  const [revalidateProgress, setRevalidateProgress] = useState<RevalidateProgress | null>(null);
  const classifyStopRef = useRef(false);
  const [modelLatency, setModelLatency] = useState<Record<string, { avgLatencyMs: number; lastLatencyMs?: number; samples: number }>>({});
  const [lastTestFailed, setLastTestFailed] = useState<Record<string, number>>({});
  const loadModelLatency = useCallback(async () => { try { const r = await apiFetch('/api/studio/usage'); const d = await r.json(); const map: Record<string, { avgLatencyMs: number; lastLatencyMs?: number; samples: number }> = {}; for (const m of d?.byModel || []) map[modelKey(m.providerName, m.modelId)] = { avgLatencyMs: m.avgLatencyMs || 0, lastLatencyMs: m.lastLatencyMs || 0, samples: m.requests || 0 }; setModelLatency((prev) => ({ ...prev, ...map })); } catch { /* sin medición visible */ } }, []);
  useEffect(() => { void loadModelLatency(); }, [loadModelLatency]);
  const [showKey, setShowKey] = useState(false);
  // Fase 50: estado real de Ollama (sonda del servidor, con segundos).
  const [ollamaStatus, setOllamaStatus] = useState<{ state: string; latencyMs: number; messageEs: string; fallbackModel: string | null } | null>(null);
  useEffect(() => { let alive = true; apiFetch('/api/providers/local-status').then((r) => r.json()).then((d) => { if (alive && d?.ollama) setOllamaStatus(d.ollama); }).catch(() => {}); return () => { alive = false; }; }, []);
  const [backupLabel, setBackupLabel] = useState('');
  const [backupKeyInput, setBackupKeyInput] = useState('');
  const [showBackupKey, setShowBackupKey] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [hasRemoteZkEnvelope, setHasRemoteZkEnvelope] = useState(false);

  const isCreatingNewRef = useRef(false);

  useEffect(() => {
    if (!cloudActive || !cloudUserUid) {
      setHasRemoteZkEnvelope(false);
      return;
    }
    let cancelled = false;
    void fetchUserZkVaultEnvelope(cloudUserUid)
      .then((env) => {
        if (!cancelled) setHasRemoteZkEnvelope(Boolean(env));
      })
      .catch(() => {
        // Non-blocking read-only check
      });
    return () => {
      cancelled = true;
    };
  }, [cloudActive, cloudUserUid, vaultStatus?.zkVaultUnlocked]);

  const loadProvider = (p: PublicProvider) => {
    isCreatingNewRef.current = false;
    setCurrentName(p.name);
    setName(p.name);
    setPtype(p.type);
    setKeyInput('');
    setShowKey(false);
    setHasStoredKey(p.hasKey);
    setUrl(p.url);
    setModel(p.model);
    setEnabled(p.enabled);
    setPriority(p.priority);
    setAvailableModels([]);
    setModelPricing({});
  };

  useEffect(() => {
    if (
      !isCreatingNewRef.current &&
      !currentName &&
      providers.length > 0 &&
      !name &&
      !url.trim() &&
      !model.trim() &&
      !keyInput.trim()
    ) {
      const activeTarget =
        providers.find((p) => p.name === selectedProvider) || providers[0];
      loadProvider(activeTarget);
    }
  }, [providers, selectedProvider]);

  useEffect(() => {
    if (!currentName) return;
    const found = providers.find((p) => p.name === currentName);
    if (found) {
      setHasStoredKey(found.hasKey);
    }
  }, [providers, currentName]);

  useEffect(() => {
    if (!presets[selectedPreset] && presetNames.length > 0) {
      setSelectedPreset(presetNames[0]);
    }
  }, [presets, presetNames, selectedPreset]);

  const applyPresetByName = (presetKey: string) => {
    const preset = presets[presetKey];
    if (!preset) return;
    isCreatingNewRef.current = false;
    const existing = providers.find((p) => p.name === presetKey);
    setCurrentName(existing ? existing.name : null);
    setName(presetKey);
    setPtype(preset.type || 'auto');
    setUrl(preset.url || '');
    setModel(preset.model || '');
    setKeyInput('');
    setHasStoredKey(existing ? existing.hasKey : false);
    setEnabled(true);
    setPriority(
      existing ? existing.priority : preset.tier === 'free' ? 20 : 80
    );
    setAvailableModels([]);
    setModelPricing({});
    setStatus(`Plantilla cargada: ${presetKey}`);
    setViewMode('config');
  };

  const handleApplyPreset = () => {
    applyPresetByName(selectedPreset);
  };

  const handleNew = () => {
    isCreatingNewRef.current = true;
    setCurrentName(null);
    setName('');
    setPtype('auto');
    setKeyInput('');
    setHasStoredKey(false);
    setUrl('');
    setModel('');
    setEnabled(true);
    setPriority(100);
    setModelPricing({});
    setStatus('Editando nuevo proveedor');
    setViewMode('config');
  };

  // Fase 26.1: local = Ollama/LM Studio/loopback/LAN. Pollinations
  // sin clave es nube gratuita, no local (isKeyOptional lo incluye).
  const isLocalEndpoint = (endpointUrl: string, providerType: ProviderType) =>
    isLocalProvider({ name, type: providerType, url: endpointUrl });
  const currentIsLocal = isLocalEndpoint(url, ptype);
  // Sin clave usable: local o Pollinations (nube gratuita).
  const isKeylessEndpoint = (endpointUrl: string, providerType: ProviderType) =>
    isLocalEndpoint(endpointUrl, providerType) || isKeyOptionalProviderUrl(endpointUrl);

  const persistCurrentProvider = async (
    cleanKey: string,
    keepKey: boolean,
    modelOverride?: string,
    activateInChat = false
  ) => {
    const cleanName = name.trim();
    const resolvedModel = (modelOverride ?? model).trim();
    const payload = {
      name: cleanName,
      oldName: currentName || undefined,
      type: ptype,
      url: url.trim(),
      model: resolvedModel,
      key: cleanKey,
      keepExistingKey: keepKey,
      enabled,
      priority,
    };
    const res = await apiFetch('/api/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    await readJsonResponse(res, 'Error guardando proveedor.');
    await onPersistProvider(payload);
    isCreatingNewRef.current = false;
    setCurrentName(cleanName);
    if (modelOverride) setModel(resolvedModel);
    const hasUsableKey =
      Boolean(cleanKey) || keepKey || isKeylessEndpoint(url, ptype);
    setHasStoredKey(Boolean(cleanKey) || keepKey);
    setKeyInput('');
    setShowKey(false);
    await onRefresh();
    if (activateInChat && enabled && hasUsableKey) {
      await onSelectProvider(cleanName);
      setStatus(
        `Guardado y activo en Chat IA: ${cleanName} (${resolvedModel})`
      );
    } else {
      setStatus(
        cloudActive && !localOnlyCloudKeys
          ? `Guardado en navegador y Firestore: ${cleanName}`
          : `Guardado en navegador: ${cleanName}`
      );
    }
    return cleanName;
  };

  const getEndpointOrigin = (raw: string): string => {
    try {
      return new URL(String(raw || '').trim()).origin.toLowerCase();
    } catch {
      return '';
    }
  };

  const activeProviderRecordForCheck = providers.find(
    (p) => p.name === (currentName || name.trim())
  );
  const endpointOriginChanged = Boolean(
    activeProviderRecordForCheck &&
      getEndpointOrigin(activeProviderRecordForCheck.url) &&
      getEndpointOrigin(url) &&
      getEndpointOrigin(url) !== getEndpointOrigin(activeProviderRecordForCheck.url)
  );
  const effectiveHasStoredKey = hasStoredKey && !endpointOriginChanged;

  const handleSave = async () => {
    if (!name.trim() || !url.trim() || !model.trim()) {
      await onAlert('MINATO Beta', 'Nombre, endpoint y modelo son obligatorios.');
      return;
    }
    const urlIssue = findEndpointUrlIssue(url);
    if (urlIssue) {
      await onAlert('MINATO Beta', urlIssue);
      return;
    }
    const cleanKey = sanitizeClientApiKey(keyInput);
    if (endpointOriginChanged && !cleanKey && !isKeylessEndpoint(url, ptype)) {
      await onAlert(
        'MINATO Beta',
        'Cambiaste el dominio del endpoint. Por seguridad, la API Key anterior no se reutiliza entre dominios: pega la nueva API Key para este dominio.'
      );
      return;
    }
    try {
      const keepKey = effectiveHasStoredKey && !cleanKey;
      await persistCurrentProvider(cleanKey, keepKey, undefined, true);
    } catch (err: unknown) {
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleDelete = async () => {
    if (!currentName) return;
    const ok = await onConfirm(
      'Eliminar proveedor',
      `¿Eliminar ${currentName} y su configuración?`,
      'danger'
    );
    if (!ok) return;

    try {
      const deletedName = currentName;
      const res = await apiFetch(
        `/api/providers/${encodeURIComponent(deletedName)}`,
        { method: 'DELETE' }
      );
      await readJsonResponse(res, 'Error eliminando proveedor.');
      await onDeletePersistedProvider(deletedName);
      setCurrentName(null);
      handleNew();
      setStatus('Proveedor eliminado');
      await onRefresh();
    } catch (err: unknown) {
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleTest = async () => {
    if (!url.trim() || !model.trim()) {
      await onAlert('MINATO Beta', 'Completa endpoint y modelo.');
      return;
    }
    const urlIssue = findEndpointUrlIssue(url);
    if (urlIssue) {
      await onAlert('MINATO Beta', urlIssue);
      return;
    }
    const cleanKey = sanitizeClientApiKey(keyInput);
    if (endpointOriginChanged && !cleanKey && !isKeylessEndpoint(url, ptype)) {
      await onAlert(
        'MINATO Beta',
        'El dominio del endpoint cambió. Ingresa una nueva API Key antes de probar la conexión.'
      );
      return;
    }
    setTesting(true);
    setStatus('Probando conexión...');
    try {
      const res = await apiFetch('/api/providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || 'custom',
          type: ptype,
          url: url.trim(),
          model: model.trim(),
          key: cleanKey,
          useStoredKey: effectiveHasStoredKey && !cleanKey,
        }),
      });
      const data = await readJsonResponse<{
        message?: string;
        resolvedModel?: string;
        requestedModel?: string;
        substituteCause?: { requestedModel: string; kind: string; labelEs: string; recommendationEs: string; markInvalid: boolean };
        latencyMs?: number;
        speedLabel?: string;
      }>(res, 'Error de conexión.');
      if (typeof data.latencyMs === 'number') {
        // Fase 19.5: la latencia es solo del modelo que respondió;
        // nunca del pedido que falló y cayó a sustituto.
        const providerKey = name.trim() || 'custom';
        const measured = [data.resolvedModel || model.trim()].filter(Boolean) as string[];
        setModelLatency((prev) => {
          const next = { ...prev };
          for (const measuredModel of new Set(measured)) {
            const key = modelKey(providerKey, measuredModel);
            const old = next[key];
            const samples = (old?.samples || 0) + 1;
            next[key] = { avgLatencyMs: old?.avgLatencyMs || data.latencyMs!, lastLatencyMs: data.latencyMs!, samples }; // Fase 19.4: última medición manda al instante
          }
          return next;
        });
        setLastTestFailed((prev) => { const next = { ...prev }; for (const m of measured) delete next[modelKey(providerKey, m)]; return next; });
        // Fase 19.3: la medición manda; se limpia el manual viejo.
        for (const m of measured) writeOverride(SPEED_OVERRIDES_KEY, providerKey, m, null);
      }
      void loadModelLatency();
      let nextModel =
        data.resolvedModel && data.resolvedModel !== model.trim()
          ? data.resolvedModel
          : undefined;
      if (nextModel) {
        // Fase 18: modelo sustituto nunca se guarda en silencio.
        // Fase 19.5: con nombre, causa en simple y recomendación.
        const cause = data.substituteCause;
        const ok = await onConfirm('MINATO Beta', cause
          ? `"${cause.requestedModel}" falló por ${cause.labelEs} y se usó el sustituto "${nextModel}". ${cause.recommendationEs} ¿Guardarlo como modelo del proveedor?`
          : `El modelo pedido no respondió y se usó el sustituto "${nextModel}". ¿Guardarlo como modelo del proveedor?`);
        if (ok) setModel(nextModel); else nextModel = undefined;
      }
      let extraMsg = '';
      const hasUsableStored = effectiveHasStoredKey || isKeylessEndpoint(url, ptype);
      if (cleanKey && name.trim()) {
        await persistCurrentProvider(cleanKey, false, nextModel, true);
        extraMsg = '\n\nClave y modelo guardados y activados para Chat IA.';
      } else if (name.trim() && hasUsableStored && (isDirty || nextModel)) {
        await persistCurrentProvider('', effectiveHasStoredKey, nextModel, true);
        extraMsg = nextModel
          ? `\n\nSe actualizó y activó el modelo "${nextModel}".`
          : '\n\nCambios guardados y activados para Chat IA.';
      } else {
        setStatus('Conexión verificada correctamente');
      }
      // Fase 19.4: defensa backend viejo sin reiniciar (no trae latencyMs).
      const oldBackendMsg = typeof data.latencyMs !== 'number'
        ? '\n\n⚠️ El servidor parece de una versión anterior (no midió la velocidad); reinicia MINATO (Ctrl+C y npm run dev) y prueba otra vez.'
        : '';
      await onAlert(
        'MINATO Beta',
        `${data.message || 'Conexión verificada.'}${extraMsg}${oldBackendMsg}`
      );
    } catch (err: unknown) {
      setStatus('Error de conexión con el proveedor');
      const data = (err as { data?: { latencyMs?: number; testedModel?: string } })?.data;
      if (typeof data?.latencyMs === 'number') {
        const providerKey = name.trim() || 'custom';
        setLastTestFailed((prev) => ({ ...prev, [modelKey(providerKey, model)]: data.latencyMs!, ...(data.testedModel ? { [modelKey(providerKey, data.testedModel)]: data.latencyMs! } : {}) }));
      }
      void loadModelLatency();
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setTesting(false);
    }
  };

  // Fase 19.7: clasificar todos solo. Prueba los Desconocido uno por
  // uno con pausa; lo clasificado se guarda al instante (reanudable).
  const handleClassifyAll = async () => {
    const overrides = readOverrides<'gratis' | 'paga' | 'invalido'>(PRICING_OVERRIDES_KEY);
    // Fase 26.1: en un local se prueban todos para medir segundos;
    // quedan Local, nunca De paga ni Desconocido, y no consumen cuota.
    const pending = currentIsLocal
      ? availableModels.filter((m) => overrides[modelKey(name, m)] !== 'invalido')
      : availableModels.filter((m) => classifyPricing({ modelId: m, manualOverride: overrides[modelKey(name, m)] || null }) === 'desconocido');
    if (pending.length === 0) { await onAlert('MINATO Beta', 'No quedan modelos sin clasificar en este proveedor.'); return; }
    const ok = await onConfirm('MINATO Beta', currentIsLocal
      ? `Se probarán ${pending.length} modelo(s) locales, uno por uno con pausa, para medir su tiempo. No consumen cuota ni saldo: quedan en el apartado Locales. Si el programa local no está abierto, quedan pendientes con el aviso claro. ¿Empezar?`
      : `Se probarán ${pending.length} modelo(s) sin clasificar, uno por uno con pausa. Cada prueba consume cuota del proveedor. OK = Gratis, saldo/pago (402) = De paga, ya no existe = Inválido; cuota/saturado/timeout quedan pendientes sin tocar. Puedes detener cuando quieras y lo hecho queda guardado. ¿Empezar?`);
    if (!ok) return;
    classifyStopRef.current = false;
    const providerKey = name.trim() || 'custom';
    const cleanKey = sanitizeClientApiKey(keyInput);
    const result = await runClassifyAll({
      models: pending,
      pauseMs: 1500,
      shouldStop: () => classifyStopRef.current,
      onProgress: (prog) => { setClassifyProgress(prog); setModelSearch((v) => v); },
      testOne: async (m) => {
        try {
          const res = await apiFetch('/api/providers/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: providerKey, type: ptype, url: url.trim(), model: m, key: cleanKey, useStoredKey: effectiveHasStoredKey && !cleanKey }) });
          const data = await readJsonResponse<{ resolvedModel?: string; substituteCause?: { kind: string; detail?: string }; latencyMs?: number }>(res, 'Error de conexión.');
          return { ok: true, resolvedModel: data.resolvedModel || m, substituteKind: data.substituteCause?.kind, errorMessage: data.substituteCause?.detail, latencyMs: data.latencyMs, priceSignal: modelPricing[modelKey(providerKey, m)] || null, isLocal: currentIsLocal };
        } catch (err) {
          const d = (err as { data?: { latencyMs?: number } })?.data;
          return { ok: false, errorMessage: err instanceof Error ? err.message : String(err), latencyMs: d?.latencyMs, priceSignal: modelPricing[modelKey(providerKey, m)] || null, isLocal: currentIsLocal };
        }
      },
      apply: (m, cls, outcome) => {
        // Fase 26.1: Local no se guarda como clase manual; manda el endpoint.
        writeOverride(PRICING_OVERRIDES_KEY, providerKey, m, cls === 'local' ? null : cls);
        void apiFetch('/api/studio/invalid-models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerName: providerKey, modelId: m, invalid: cls === 'invalido', pricingClass: cls === 'local' ? null : cls }) }).catch(() => {});
        if (typeof outcome.latencyMs === 'number') {
          if (outcome.ok && !outcome.substituteKind) setLastTestFailed((prev) => { const next = { ...prev }; delete next[modelKey(providerKey, m)]; return next; });
          else setLastTestFailed((prev) => ({ ...prev, [modelKey(providerKey, m)]: outcome.latencyMs! }));
        }
        if ((cls === 'gratis' || cls === 'local') && typeof outcome.latencyMs === 'number') {
          setModelLatency((prev) => ({ ...prev, [modelKey(providerKey, m)]: { avgLatencyMs: outcome.latencyMs!, lastLatencyMs: outcome.latencyMs!, samples: (prev[modelKey(providerKey, m)]?.samples || 0) + 1 } }));
          writeOverride(SPEED_OVERRIDES_KEY, providerKey, m, null);
        }
      },
    });
    void loadModelLatency();
    await onAlert('MINATO Beta', `${result.stopped ? 'Clasificación detenida.' : 'Clasificación terminada.'}\n${classifyProgressLabel(result)}${result.pendientes > 0 ? '\nLos pendientes fueron temporales (cuota/saturado/timeout): pulsa «Clasificar todos» otra vez para reintentarlos.' : ''}`);
    setClassifyProgress(null);
  };

  // Fase 19.8: revalidar clasificados. Un Gratis puede volverse de
  // paga o morir en semanas; se vuelven a probar con la misma lógica.
  // Temporal deja la clase anterior intacta; un Inválido solo sale del
  // aislamiento del servidor si en esta revalidación explícita resulta
  // Gratis (responde él mismo) o De paga (existe, pero cobra).
  const handleRevalidate = async () => {
    const overrides = readOverrides<'gratis' | 'paga' | 'invalido'>(PRICING_OVERRIDES_KEY);
    const entries = availableModels
      .map((m) => ({ model: m, previous: classifyPricing({ modelId: m, isLocal: currentIsLocal, manualOverride: overrides[modelKey(name, m)] || null }) }))
      .filter((e): e is { model: string; previous: 'local' | 'gratis' | 'paga' | 'invalido' } => e.previous !== 'desconocido');
    if (entries.length === 0) { await onAlert('MINATO Beta', 'No hay modelos clasificados para revalidar en este proveedor.'); return; }
    const ok = await onConfirm('MINATO Beta', currentIsLocal
      ? `Se volverán a probar ${entries.length} modelo(s) locales para medir su tiempo. No consumen cuota: siguen en Locales y nunca pasan a De paga. Si el programa local no está abierto, conservan su clase y sale el aviso claro. ¿Empezar?`
      : `Se volverán a probar ${entries.length} modelo(s) ya clasificados, uno por uno con pausa. Cada prueba consume cuota del proveedor. Si cambió: Gratis→402 pasa a De paga, Gratis→404/410 pasa a Inválido, y Paga/Inválido que ahora responde él mismo pasa a Gratis. Cuota/saturado/timeout deja la clase anterior intacta. Puedes detener cuando quieras. ¿Empezar?`);
    if (!ok) return;
    classifyStopRef.current = false;
    const providerKey = name.trim() || 'custom';
    const cleanKey = sanitizeClientApiKey(keyInput);
    const result = await runRevalidate({
      entries,
      pauseMs: 1500,
      shouldStop: () => classifyStopRef.current,
      onProgress: (prog) => { setRevalidateProgress(prog); setModelSearch((v) => v); },
      testOne: async (m) => {
        try {
          const res = await apiFetch('/api/providers/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: providerKey, type: ptype, url: url.trim(), model: m, key: cleanKey, useStoredKey: effectiveHasStoredKey && !cleanKey }) });
          const data = await readJsonResponse<{ resolvedModel?: string; substituteCause?: { kind: string; detail?: string }; latencyMs?: number }>(res, 'Error de conexión.');
          return { ok: true, resolvedModel: data.resolvedModel || m, substituteKind: data.substituteCause?.kind, errorMessage: data.substituteCause?.detail, latencyMs: data.latencyMs, priceSignal: modelPricing[modelKey(providerKey, m)] || null, isLocal: currentIsLocal };
        } catch (err) {
          const d = (err as { data?: { latencyMs?: number } })?.data;
          return { ok: false, errorMessage: err instanceof Error ? err.message : String(err), latencyMs: d?.latencyMs, priceSignal: modelPricing[modelKey(providerKey, m)] || null, isLocal: currentIsLocal };
        }
      },
      apply: (m, cls, outcome) => {
        // Fase 26.1: Local no se guarda como clase manual; manda el endpoint.
        writeOverride(PRICING_OVERRIDES_KEY, providerKey, m, cls === 'local' ? null : cls);
        void apiFetch('/api/studio/invalid-models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerName: providerKey, modelId: m, invalid: cls === 'invalido', pricingClass: cls === 'local' ? null : cls }) }).catch(() => {});
        if (typeof outcome.latencyMs === 'number') {
          if (outcome.ok && !outcome.substituteKind) setLastTestFailed((prev) => { const next = { ...prev }; delete next[modelKey(providerKey, m)]; return next; });
          else setLastTestFailed((prev) => ({ ...prev, [modelKey(providerKey, m)]: outcome.latencyMs! }));
        }
        if ((cls === 'gratis' || cls === 'local') && typeof outcome.latencyMs === 'number') {
          setModelLatency((prev) => ({ ...prev, [modelKey(providerKey, m)]: { avgLatencyMs: outcome.latencyMs!, lastLatencyMs: outcome.latencyMs!, samples: (prev[modelKey(providerKey, m)]?.samples || 0) + 1 } }));
          writeOverride(SPEED_OVERRIDES_KEY, providerKey, m, null);
        }
      },
    });
    void loadModelLatency();
    await onAlert('MINATO Beta', `${result.stopped ? 'Revalidación detenida.' : 'Revalidación terminada.'}\n${revalidateSummaryLabel(result)}${result.pendientes > 0 ? '\nLos pendientes temporales conservan su clase anterior.' : ''}`);
    setRevalidateProgress(null);
  };

  const handleFetchModels = async () => {
    if (!url.trim()) {
      await onAlert('MINATO Beta', 'Completa el endpoint primero.');
      return;
    }
    const urlIssue = findEndpointUrlIssue(url);
    if (urlIssue) {
      await onAlert('MINATO Beta', urlIssue);
      return;
    }
    const cleanKey = sanitizeClientApiKey(keyInput);
    if (endpointOriginChanged && !cleanKey && !isKeylessEndpoint(url, ptype)) {
      await onAlert(
        'MINATO Beta',
        'Cambiaste el dominio del endpoint. Ingresa la API Key del nuevo dominio antes de consultar modelos.'
      );
      return;
    }
    setLoadingModels(true);
    setStatus('Consultando modelos activos del proveedor...');
    try {
      const res = await apiFetch('/api/providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || 'custom',
          type: ptype,
          url: url.trim(),
          key: cleanKey,
          useStoredKey: effectiveHasStoredKey && !cleanKey,
        }),
      });
      const data = await readJsonResponse<{ models?: string[]; pricing?: Record<string, 'gratis' | 'paga'> }>(
        res,
        'No se pudieron obtener los modelos.'
      );
      const list: string[] = Array.isArray(data.models) ? data.models : [];
      setAvailableModels(list);
      // Fase 19.9: el precio queda atado a este proveedor, no al id suelto.
      const pricingProviderKey = name.trim() || 'custom';
      setModelPricing(
        data.pricing && typeof data.pricing === 'object'
          ? Object.fromEntries(Object.entries(data.pricing).map(([id, signal]) => [modelKey(pricingProviderKey, id), signal]))
          : {}
      );
      if (list.length === 0) {
        setStatus('El proveedor no devolvió modelos disponibles');
      } else {
        setStatus(`${list.length} modelo(s) activo(s) encontrados`);
        if (!list.includes(model.trim())) {
          setModel(list[0]);
        }
      }
    } catch (err: unknown) {
      setStatus('Error al consultar modelos');
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setLoadingModels(false);
    }
  };

  const keyMismatchWarning = detectKeyMismatch(name, url, keyInput);
  const endpointUrlWarning = findEndpointUrlIssue(url);

  const matchedPreset =
    presets[name.trim()] || (currentName ? presets[currentName] : undefined);
  const activeProviderRecord = providers.find(
    (p) => p.name === (currentName || name.trim())
  );
  const savedBackups = activeProviderRecord?.backupKeys || [];
  const cleanPendingKey = sanitizeClientApiKey(keyInput);
  const canUseFormInChat = Boolean(
    name.trim() &&
      url.trim() &&
      model.trim() &&
      enabled &&
      (isKeylessEndpoint(url, ptype) ||
        Boolean(cleanPendingKey) ||
        (effectiveHasStoredKey &&
          !activeProviderRecord?.vaultLocked &&
          activeProviderRecord?.credentialState !== 'zk_vault_locked' &&
          !activeProviderRecord?.decryptionError &&
          !activeProviderRecord?.legacyPendingRecovery &&
          activeProviderRecord?.credentialState !== 'legacy_pending_recovery'))
  );
  const isDirty = useMemo(() => {
    if (!currentName) {
      return Boolean(
        name.trim() || url.trim() || model.trim() || sanitizeClientApiKey(keyInput)
      );
    }
    const rec = providers.find((p) => p.name === currentName);
    if (!rec) return true;
    return (
      name.trim() !== rec.name ||
      ptype !== rec.type ||
      url.trim() !== rec.url ||
      model.trim() !== rec.model ||
      enabled !== rec.enabled ||
      priority !== rec.priority ||
      Boolean(sanitizeClientApiKey(keyInput))
    );
  }, [currentName, providers, name, ptype, url, model, enabled, priority, keyInput]);

  const handleUseInChatClick = async () => {
    if (!name.trim() || !url.trim() || !model.trim()) {
      await onAlert('MINATO Beta', 'Nombre, endpoint y modelo son obligatorios.');
      return;
    }
    const urlIssue = findEndpointUrlIssue(url);
    if (urlIssue) {
      await onAlert('MINATO Beta', urlIssue);
      return;
    }
    const cleanKey = sanitizeClientApiKey(keyInput);
    if (endpointOriginChanged && !cleanKey && !isKeylessEndpoint(url, ptype)) {
      await onAlert(
        'MINATO Beta',
        'El dominio del endpoint cambió. Ingresa una nueva API Key para este dominio antes de activarlo.'
      );
      return;
    }
    try {
      const keepKey = effectiveHasStoredKey && !cleanKey;
      let targetName = activeProviderRecord?.name || name.trim();
      if (isDirty || !activeProviderRecord || currentName !== name.trim()) {
        targetName = await persistCurrentProvider(cleanKey, keepKey, undefined, true);
      }
      await onUseInChat(targetName);
    } catch (err: unknown) {
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleAddPoolKeysAction = async (
    targetProvName: string,
    keys: Array<{
      label?: string;
      key: string;
      enabled?: boolean;
      priority?: number;
      weight?: number;
    }>
  ): Promise<boolean> => {
    const cleanTarget = (targetProvName || currentName || name).trim();
    if (!cleanTarget || !url.trim() || !model.trim()) {
      await onAlert('MINATO Beta', 'Guarda o completa el proveedor primero.');
      return false;
    }
    setRotatingKey(true);
    try {
      const pendingPrimary = sanitizeClientApiKey(keyInput);
      if (!activeProviderRecord || pendingPrimary) {
        await persistCurrentProvider(pendingPrimary, Boolean(activeProviderRecord?.hasKey && !pendingPrimary));
      }
      if (onAddPoolKeys) {
        const result = await onAddPoolKeys(cleanTarget, keys);
        const added = typeof result?.addedCount === 'number' ? result.addedCount : keys.length;
        const skipped = typeof result?.skippedCount === 'number' ? result.skippedCount : 0;
        if (added === 0 && skipped > 0) {
          setStatus(`La clave ya existía en el pool de ${cleanTarget} (duplicada omitida).`);
          await onAlert(
            'Clave duplicada',
            `La clave que intentaste agregar ya está registrada en el pool de ${cleanTarget}. Ingresa una clave diferente.`
          );
          return false;
        }
        if (skipped > 0) {
          setStatus(
            `${added} clave(s) agregada(s) al pool de ${cleanTarget} (${skipped} duplicada(s) omitida(s)).`
          );
        } else {
          setStatus(`${added} clave(s) agregada(s) al pool de ${cleanTarget}`);
        }
      }
      return true;
    } catch (err: unknown) {
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
      return false;
    } finally {
      setRotatingKey(false);
    }
  };

  const handleUpdatePoolKeyAction = async (
    targetProvName: string,
    keyId: string,
    patch: {
      label?: string;
      key?: string;
      enabled?: boolean;
      exhausted?: boolean;
      priority?: number;
      weight?: number;
      reactivate?: boolean;
    },
    metaHint?: { keyPreview?: string; slot?: 'primary' | 'backup'; backupIndex?: number }
  ) => {
    try {
      if (onUpdatePoolKey) {
        await onUpdatePoolKey(targetProvName, keyId, patch, metaHint);
      }
      setStatus(`Clave actualizada en ${targetProvName}`);
    } catch (err: unknown) {
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleDeletePoolKeyAction = async (
    targetProvName: string,
    keyId: string,
    metaHint?: { keyPreview?: string; slot?: 'primary' | 'backup'; backupIndex?: number }
  ) => {
    const ok = await onConfirm(
      'Eliminar API Key',
      `¿Eliminar la clave ${metaHint?.keyPreview || keyId} del pool de ${targetProvName}?`,
      'danger'
    );
    if (!ok) return;
    try {
      if (onDeletePoolKey) {
        await onDeletePoolKey(targetProvName, keyId, metaHint);
      }
      setStatus(`Clave eliminada del pool de ${targetProvName}`);
    } catch (err: unknown) {
      await onAlert(
        'MINATO Beta',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleTestPoolKeyAction = async (
    targetProvName: string,
    keyId: string
  ) => {
    try {
      if (onTestPoolKey) {
        const res = await onTestPoolKey(targetProvName, keyId);
        setStatus(res.message);
        await onAlert('Prueba de API Key', res.message);
      }
    } catch (err: unknown) {
      await onAlert(
        'Prueba de API Key',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleRefreshResilienceClick = async () => {
    if (!onRefreshResilience) return;
    setLoadingResilience(true);
    try {
      await onRefreshResilience();
    } finally {
      setLoadingResilience(false);
    }
  };

  const renderPresetRow = (presetName: string, preset: ProviderPreset) => {
    const existing = providers.find((p) => p.name === presetName);
    const isFree = preset.tier === 'free';
    return (
      <div
        key={presetName}
        className="surface-panel flex flex-col justify-between gap-3 rounded-lg border p-4 sm:flex-row sm:items-center"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] font-semibold text-slate-100">
              {presetName}
            </span>
            {(preset.type === 'lm_studio' || preset.type === 'ollama') && (
              <span className="rounded border border-cyan-500/35 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
                LOCAL
              </span>
            )}
            <span
              className={`font-mono text-[11px] ${
                isFree ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {isFree ? 'Gratuito / Sin pago' : 'De pago / Tarjeta'}
            </span>
            {preset.deprecated && (
              <span className="font-mono text-[11px] text-rose-400">
                Retirado (jul 2026)
              </span>
            )}
            {existing?.hasKey && (
              <span className="inline-flex items-center gap-1 text-[12px] text-sky-400">
                <CheckCircle2 size={12} />
                Key configurada
              </span>
            )}
          </div>
          <p className="text-[12px] text-slate-300">{preset.billingNote}</p>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] text-slate-400">
            <span>
              Modelo sugerido: {preset.model} · {preset.url}
            </span>
            {preset.capabilities && preset.capabilities.length > 0 && (
              <span className="text-sky-400/90">
                [{preset.capabilities.join(', ')}]
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <a
            href={preset.keyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-base py-1.5 text-[12px] text-sky-300"
          >
            <ExternalLink size={12} />
            {preset.keyLabel}
          </a>
          <button
            type="button"
            onClick={() => applyPresetByName(presetName)}
            className="btn-base btn-primary py-1.5 text-[12px]"
          >
            Configurar
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Top Toolbar */}
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Proveedores de IA
            </h2>
            <p className="text-[12px] text-slate-400">{status}</p>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('config')}
              className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                viewMode === 'config'
                  ? 'bg-indigo-500/20 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Configurar
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('intelligence');
                void handleRefreshResilienceClick();
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                viewMode === 'intelligence'
                  ? 'bg-indigo-500/20 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Gauge size={12} className="text-sky-400" />
              Resumen general
            </button>
            <button
              type="button"
              onClick={() => setViewMode('directory')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                viewMode === 'directory'
                  ? 'bg-indigo-500/20 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <KeyRound size={12} className="text-emerald-400" />
              Directorio Gratis vs Pago
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-slate-400">Plantilla:</span>
          <select
            value={selectedPreset}
            onChange={(e) => setSelectedPreset(e.target.value)}
            className="field-input py-1.5 text-[12px]"
          >
            <optgroup label="100% Gratuitos / Sin pago">
              {freePresets.map(([p]) => (
                <option key={p} value={p}>
                  {p} (Gratis)
                </option>
              ))}
            </optgroup>
            <optgroup label="De pago / Requieren tarjeta">
              {paidPresets.map(([p]) => (
                <option key={p} value={p}>
                  {p} (Pago)
                </option>
              ))}
            </optgroup>
          </select>
          <button
            type="button"
            onClick={handleApplyPreset}
            className="btn-base py-1.5 text-[12px]"
          >
            Cargar plantilla
          </button>
          {onOpenModelsCatalog && (
            <button
              type="button"
              onClick={onOpenModelsCatalog}
              className="btn-base py-1.5 text-[12px] text-sky-300"
            >
              Catálogo de Modelos
            </button>
          )}
        </div>
      </div>

      {onToggleFreeMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-input)] px-6 py-2 text-[12px]">
          <div className="flex items-center gap-2">
            <Gift
              size={14}
              className={freeModeOnly ? 'text-emerald-400' : 'text-amber-400'}
            />
            <span className="text-slate-200">
              {freeModeOnly
                ? 'Modo 100% Gratuito / Comunidad activo: los modelos de pago quedan bloqueados por seguridad.'
                : 'Modo Mixto activo: puedes usar tanto modelos gratuitos como APIs de pago configuradas.'}
            </span>
          </div>
          <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-200">
            <input
              type="checkbox"
              checked={freeModeOnly}
              onChange={(e) => onToggleFreeMode(e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-400"
            />
            Restringir solo a gratuitos
            <span className="font-normal text-slate-400">
              (mismo ajuste que en Dashboard y Configuración)
            </span>
          </label>
        </div>
      )}

      {(() => {
        const lockedZkProviders = providers.filter(
          (p) => p.vaultLocked || p.credentialState === 'zk_vault_locked'
        );
        const requiredZkKeyIds = Array.from(
          new Set(
            lockedZkProviders
              .map((p) => p.vaultRequiredKeyId || '')
              .filter(Boolean)
          )
        );
        const zkLockedWithFallbackKey = Boolean(
          cloudActive &&
            (lockedZkProviders.length > 0 ||
              (hasRemoteZkEnvelope && !vaultStatus?.zkVaultUnlocked))
        );
        const needsVaultBanner = Boolean(
          vaultStatus?.canSealNewCredentials === false ||
            vaultStatus?.keySource === 'unconfigured' ||
            zkLockedWithFallbackKey
        );
        const showTopBanner = Boolean(
          providerDiagnostics?.permissionDenied ||
            providerDiagnostics?.firebaseUnavailable ||
            needsVaultBanner
        );
        if (!showTopBanner) return null;
        return (
          <div className="space-y-2 border-b border-[var(--border-hairline)] bg-slate-950/60 px-6 py-3 text-[12px]">
            {needsVaultBanner && (
              <div className="space-y-2.5">
                <div className="flex items-start gap-2.5 rounded-md border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-indigo-100">
                  <Lock size={15} className="mt-0.5 shrink-0 text-cyan-300" />
                  <div>
                    <div className="font-semibold">
                      {lockedZkProviders.length > 0
                        ? `Bóveda Zero-Knowledge bloqueada${requiredZkKeyIds.length > 0 ? ` (${requiredZkKeyIds.join(', ')})` : ''}`
                        : 'Bóveda de credenciales ($0) bloqueada o no configurada'}
                    </div>
                    <p className="text-indigo-100/85">
                      {lockedZkProviders.length > 0
                        ? `Tus credenciales enc:v3 están intactas (${lockedZkProviders.map((p) => p.name).join(', ')}). Desbloquea tu bóveda con tu passphrase o Recovery Code para recuperar el acceso. No están dañadas ni necesitas reemplazar tus API Keys.`
                        : zkLockedWithFallbackKey
                          ? 'Tu bóveda Zero-Knowledge existe en Firestore pero está bloqueada en la memoria del backend. Desbloquéala abajo para acceder a tus credenciales personales cifradas.'
                          : vaultStatus?.configurationError ||
                            'Crea o desbloquea tu bóveda (conocimiento cero en reposo en Firestore con passphrase + Recovery Code, sin KMS ni facturación) para sellar nuevas API Keys en enc:v3. Tus proveedores existentes permanecen intactos.'}
                    </p>
                  </div>
                </div>
                {cloudActive && (
                  <ZkVaultSection
                    compact
                    cloudUserUid={cloudUserUid ?? null}
                    cloudUserEmail={cloudUserEmail ?? null}
                    requiredKeyId={requiredZkKeyIds[0] || null}
                    onVaultStatusChange={onVaultStatusChange}
                    onProvidersMigrated={onRefresh}
                  />
                )}
              </div>
            )}
          {providerDiagnostics?.permissionDenied && (
            <div className="flex items-start gap-2.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-200">
              <ShieldAlert size={15} className="mt-0.5 shrink-0 text-rose-400" />
              <div>
                <div className="font-semibold">ERROR DE PERMISOS en Firebase Firestore</div>
                <p className="text-rose-200/90">
                  Firestore rechazó la lectura de la colección privada de proveedores ({providerDiagnostics.errorMessage || 'Missing or insufficient permissions'}). Publica las reglas actualizadas de <code className="font-mono">firestore.rules</code> y vuelve a sincronizar.
                </p>
              </div>
            </div>
          )}
          {providerDiagnostics?.firebaseUnavailable && (
            <div className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-200">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-400" />
              <div>
                <div className="font-semibold">ERROR DE FIREBASE (Sin conexión / No disponible)</div>
                <p className="text-amber-200/90">
                  No se pudo conectar con Firestore ({providerDiagnostics.errorMessage || 'unavailable'}). Se mantiene la caché de sesión sin sobrescribir configuraciones remotas.
                </p>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {viewMode === 'config' ? <LiveCatalogSection /> : null}

      {viewMode === 'intelligence' ? (
        <ProviderIntelligenceDashboard
          resilience={resilience}
          loading={loadingResilience}
          onRefreshResilience={handleRefreshResilienceClick}
          providerAvailability={providerAvailability}
          onProbeProvider={onProbeProvider}
          onUpdateBudget={async (patch) => {
            if (onUpdateResilienceBudget) {
              await onUpdateResilienceBudget(patch);
              setStatus('Políticas de resiliencia y presupuesto actualizadas');
            }
          }}
          onInspectProvider={(provName) => {
            const target = providers.find((p) => p.name === provName);
            if (target) loadProvider(target);
            setViewMode('config');
          }}
          onTestKey={handleTestPoolKeyAction}
          onReactivateKey={async (provName, keyId) => {
            await handleUpdatePoolKeyAction(provName, keyId, {
              reactivate: true,
              exhausted: false,
            });
          }}
        />
      ) : viewMode === 'directory' ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-4xl space-y-8">
            <section className="space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-2.5">
                <Gift size={16} className="text-emerald-400" />
                <div>
                  <h3 className="text-[14px] font-semibold text-slate-100">
                    Proveedores 100% Gratuitos / Comunidad ({freePresets.length})
                  </h3>
                  <p className="text-[12px] text-slate-400">
                    Planes gratuitos oficiales sin tarjeta de crédito (sujetos a límites por minuto/día), Pollinations con opción sin key, y ejecución local con Ollama o LM Studio.
                  </p>
                </div>
              </div>
              <div className="space-y-2.5">
                {freePresets.map(([pName, preset]) =>
                  renderPresetRow(pName, preset)
                )}
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-2.5">
                <CreditCard size={16} className="text-amber-400" />
                <div>
                  <h3 className="text-[14px] font-semibold text-slate-100">
                    Proveedores de Pago / Con verificación ({paidPresets.length})
                  </h3>
                  <p className="text-[12px] text-slate-400">
                    Opcionales si ya cuentas con créditos o método de pago verificado en estas plataformas.
                  </p>
                </div>
              </div>
              <div className="space-y-2.5">
                {paidPresets.map(([pName, preset]) =>
                  renderPresetRow(pName, preset)
                )}
              </div>
            </section>
          </div>
        </div>
      ) : (
        /* Main Split */
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Provider List */}
          <aside className="surface-panel flex w-full shrink-0 flex-col border-b lg:w-72 lg:border-r lg:border-b-0">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5">
              <span className="tabular-nums text-[12px] font-semibold text-slate-300">
                Configurados ({providers.length})
              </span>
              <button
                type="button"
                onClick={handleNew}
                className="btn-base btn-ghost px-2 py-1 text-[12px] text-sky-400 hover:text-sky-300"
              >
                <Plus size={13} />
                Nuevo
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2">
              {providers.length === 0 ? (
                <p className="px-3 py-4 text-[12px] text-slate-400">
                  No hay proveedores registrados todavía.
                </p>
              ) : (
                (() => {
                  const isPaidProvider = (p: PublicProvider): boolean => {
                    const pm = presets[p.name];
                    if (pm) return pm.tier === 'paid';
                    return p.tier === 'paid' || p.accessTier === 'paid';
                  };
                  // Fase 26.1: tres apartados, locales primero y aparte.
                  const isLocalRow = (p: PublicProvider) => isLocalProvider({ name: p.name, type: p.type, url: p.url, isLocal: p.isLocal });
                  const localConfigured = providers.filter((p) => isLocalRow(p));
                  const freeConfigured = providers.filter((p) => !isLocalRow(p) && !isPaidProvider(p));
                  const paidConfigured = providers.filter((p) => !isLocalRow(p) && isPaidProvider(p));

                  const renderProviderRow = (p: PublicProvider) => {
                    const selected = currentName === p.name;
                    const presetMeta = presets[p.name];
                    const paid = isPaidProvider(p);
                    return (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => loadProvider(p)}
                        className={`w-full rounded-md px-3 py-2 text-left transition-colors ${
                          selected
                            ? 'bg-indigo-500/15 text-slate-100'
                            : 'text-slate-300 hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
                            <span className="truncate">{p.name}</span>
                            {(p.isLocal || p.type === 'lm_studio' || p.type === 'ollama') && (
                              <span className="shrink-0 rounded border border-cyan-500/35 bg-cyan-500/15 px-1 py-0.2 font-mono text-[11px] font-semibold text-cyan-300">
                                LOCAL
                              </span>
                            )}
                          </span>
                          <span className="tabular-nums shrink-0 font-mono text-[11px] text-slate-400">
                            P{p.priority}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                          {p.model}
                        </div>
                        {p.isolatedKind && (
                          <div
                            className="mt-0.5 text-[11px] text-red-300"
                            title={p.isolatedReason || ''}
                          >
                            ⛔ Aislado {p.isolatedKind === 'permanente' ? 'permanente (modelo retirado)' : p.isolatedKind === 'clave_invalida' ? '(clave inválida, reemplázala)' : 'temporal (no responde)'}
                            {p.isolatedUntil
                              ? ` hasta ${new Date(p.isolatedUntil).toLocaleTimeString()}`
                              : ''}
                            {' — no se usa en automático'}
                          </div>
                        )}
                        <div className="mt-0.5 truncate text-[12px] text-slate-400">
                          {(() => {
                            const isKeyless =
                              p.type === 'ollama' ||
                              p.type === 'lm_studio' ||
                              Boolean(p.isLocal) ||
                              isKeyOptionalProviderUrl(p.url);
                            const isZkLocked = Boolean(
                              p.vaultLocked || p.credentialState === 'zk_vault_locked'
                            );
                            const isLegacyPending =
                              !isZkLocked &&
                              Boolean(
                                p.credentialState === 'legacy_pending_recovery' ||
                                  p.legacyPendingRecovery ||
                                  p.decryptionError ||
                                  p.keyFormat === 'encrypted_unreadable'
                              );
                            const derivedState = isZkLocked
                              ? 'zk_vault_locked'
                              : p.credentialState ||
                                (isLegacyPending
                                  ? 'legacy_pending_recovery'
                                  : p.primaryKeyStatus === 'invalid_key'
                                    ? 'invalid'
                                    : p.primaryKeyStatus === 'insufficient_permissions'
                                      ? 'auth_error'
                                      : p.primaryKeyStatus === 'rate_limited' ||
                                          p.primaryKeyStatus === 'quota_exhausted' ||
                                          p.primaryKeyStatus === 'service_unavailable'
                                        ? 'temporarily_unavailable'
                                        : p.hasKey || isKeyless
                                          ? 'active'
                                          : 'no_credentials');

                            let stateLabel = 'Sin credenciales';
                            let stateColor = 'text-slate-400';
                            let keyBadgeLabel = isKeyless ? 'Local / Sin key' : 'Sin API Key';
                            let keyBadgeColor = isKeyless ? 'text-slate-400' : 'text-amber-300';

                            switch (derivedState) {
                              case 'zk_vault_locked':
                                stateLabel = 'Bóveda bloqueada';
                                stateColor = 'text-cyan-300';
                                keyBadgeLabel = p.vaultRequiredKeyId
                                  ? `Requiere ${p.vaultRequiredKeyId}`
                                  : 'Desbloqueo requerido';
                                keyBadgeColor = 'text-indigo-300';
                                break;
                              case 'legacy_pending_recovery':
                                stateLabel = 'Legada pendiente';
                                stateColor = 'text-amber-400';
                                keyBadgeLabel = 'Recuperación pendiente';
                                keyBadgeColor = 'text-amber-300';
                                break;
                              case 'invalid':
                                stateLabel = 'Inválida';
                                stateColor = 'text-rose-400';
                                keyBadgeLabel = 'Clave inválida (401)';
                                keyBadgeColor = 'text-rose-400';
                                break;
                              case 'auth_error':
                                stateLabel = 'Error auth';
                                stateColor = 'text-rose-400';
                                keyBadgeLabel = 'Permisos / Auth (403)';
                                keyBadgeColor = 'text-rose-400';
                                break;
                              case 'temporarily_unavailable':
                                stateLabel = 'En pausa temporal';
                                stateColor = 'text-amber-400';
                                keyBadgeLabel = 'Cooldown / 429';
                                keyBadgeColor = 'text-amber-300';
                                break;
                              case 'active': {
                                const verifiedOperational =
                                  p.primaryKeyStatus === 'available' ||
                                  p.primaryKeyStatus === 'in_use';
                                stateLabel = p.enabled ? 'Habilitado' : 'Deshabilitado';
                                stateColor = p.enabled ? 'text-emerald-400' : 'text-slate-400';
                                keyBadgeLabel = p.hasKey
                                  ? verifiedOperational
                                    ? 'Operativo'
                                    : 'Configurado (sin verificar)'
                                  : isKeyless
                                    ? 'Local / Sin key'
                                    : 'Sin credenciales';
                                keyBadgeColor = p.hasKey
                                  ? verifiedOperational
                                    ? 'text-emerald-300'
                                    : 'text-sky-400'
                                  : 'text-slate-400';
                                break;
                              }
                              case 'no_credentials':
                              default:
                                stateLabel = 'Sin credenciales';
                                stateColor = 'text-amber-400';
                                keyBadgeLabel = isKeyless ? 'Local / Sin key' : 'Sin API Key';
                                keyBadgeColor = isKeyless ? 'text-slate-400' : 'text-rose-300/90';
                                break;
                            }

                            return (
                              <>
                                <span className={stateColor}>{stateLabel}</span>
                                {' · '}
                                <span className={keyBadgeColor}>{keyBadgeLabel}</span>
                              </>
                            );
                          })()}
                          {selectedProvider === p.name &&
                            !p.incompleteConfig &&
                            !p.vaultLocked &&
                            p.credentialState !== 'zk_vault_locked' &&
                            !p.decryptionError &&
                            !p.legacyPendingRecovery &&
                            p.credentialState !== 'legacy_pending_recovery' && (
                              <>
                                {' · '}
                                <span className="font-medium text-indigo-300">
                                  En uso
                                </span>
                              </>
                            )}
                          {(presetMeta || p.tier) && (
                            <>
                              {' · '}
                              <span
                                className={
                                  presetMeta?.deprecated
                                    ? 'text-rose-400'
                                    : paid
                                      ? 'text-amber-400'
                                      : 'text-emerald-400'
                                }
                              >
                                {presetMeta?.deprecated
                                  ? 'Retirado'
                                  : isLocalProvider({ name: p.name, type: p.type, url: p.url, isLocal: p.isLocal })
                                    ? 'Local'
                                    : paid
                                      ? 'Pago'
                                      : 'Gratis'}
                              </span>
                            </>
                          )}
                        </div>
                        {p.configurationIssue && (
                          <div
                            className="mt-0.5 truncate text-[11px] text-amber-300/90"
                            title={p.configurationIssue}
                          >
                            {p.configurationIssue}
                          </div>
                        )}
                      </button>
                    );
                  };

                  return (
                    <>
                      {localConfigured.length > 0 && (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-teal-200 uppercase">
                            <span>Locales · gratis en tu máquina ({localConfigured.length})</span>
                          </div>
                          {ollamaStatus && (
                            <div className={`px-2.5 pb-1 text-[11px] ${ollamaStatus.state === 'listo' ? 'text-emerald-300' : 'text-amber-300'}`} title={ollamaStatus.messageEs}>
                              Ollama: {ollamaStatus.state === 'listo' ? `listo · ${(ollamaStatus.latencyMs / 1000).toFixed(1)}s · respaldo ${ollamaStatus.fallbackModel}` : ollamaStatus.messageEs}
                            </div>
                          )}
                          {localConfigured.map(renderProviderRow)}
                        </div>
                      )}
                      {freeConfigured.length > 0 && (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-emerald-400 uppercase">
                            <Gift size={11} />
                            <span>Gratis ({freeConfigured.length})</span>
                          </div>
                          {freeConfigured.map(renderProviderRow)}
                        </div>
                      )}
                      {paidConfigured.length > 0 && (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-amber-400 uppercase">
                            <CreditCard size={11} />
                            <span>De Pago / Saldo ({paidConfigured.length})</span>
                          </div>
                          {paidConfigured.map(renderProviderRow)}
                        </div>
                      )}
                    </>
                  );
                })()
              )}
            </div>
          </aside>

          {/* Configuration Form */}
          <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6">
            <div className="mx-auto max-w-2xl space-y-6">
              {matchedPreset && (
                <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-[12px]">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-semibold ${
                          matchedPreset.tier === 'free'
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {matchedPreset.tier === 'free'
                          ? 'Proveedor Gratuito'
                          : 'Proveedor de Pago'}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-300">
                        {matchedPreset.billingNote}
                      </span>
                    </div>
                  </div>
                  <a
                    href={matchedPreset.keyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-base py-1 text-[12px] text-sky-300"
                  >
                    <ExternalLink size={12} />
                    {matchedPreset.keyLabel}
                  </a>
                </div>
              )}

              <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-[12px]">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Shield size={14} className="shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-200">
                      Privacidad de API Keys
                    </div>
                    <p className="text-[12px] text-slate-400">
                      {localOnlyCloudKeys
                        ? 'Las claves viven en la memoria del servidor de MINATO (no en localStorage); Firestore recibe solo nombre y modelo. Al reiniciar sin sincronización se pierden.'
                        : 'Sincronización completa activa: las claves viven en memoria del servidor y se respaldan cifradas en tu colección privada de Firestore.'}
                    </p>
                  </div>
                </div>
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[12px] text-slate-200">
                  <input
                    type="checkbox"
                    checked={localOnlyCloudKeys}
                    onChange={async (e) => {
                      if (e.target.checked) {
                        const ok = await onConfirm('MINATO Beta', 'Activar «Solo en navegador» borra las claves respaldadas en Firestore. ¿Continuar?');
                        if (!ok) return;
                      }
                      onToggleLocalOnlyCloudKeys(e.target.checked);
                    }}
                    className="h-4 w-4 accent-sky-400"
                  />
                  Solo en navegador
                </label>
              </div>

              <div className="grid grid-cols-1 items-center gap-x-4 gap-y-4 text-[13px] sm:grid-cols-[130px_1fr]">
                <label className="font-medium text-slate-300">Nombre</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Groq, Gemini, SambaNova, Pollinations, Ollama"
                  className="field-input"
                />

                <label className="font-medium text-slate-300">Adaptador</label>
                <select
                  value={ptype}
                  onChange={(e) => setPtype(e.target.value as ProviderType)}
                  className="field-input"
                >
                  <option value="auto">auto</option>
                  <option value="openai_compatible">openai_compatible</option>
                  <option value="lm_studio">lm_studio (LOCAL)</option>
                  <option value="gemini">gemini</option>
                  <option value="anthropic">anthropic</option>
                  <option value="ollama">ollama (LOCAL)</option>
                </select>

                <label className="font-medium text-slate-300">API Key</label>
                <div className="space-y-1.5">
                  {activeProviderRecord?.keyPreview && !endpointOriginChanged && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-[12px]">
                      <span className="inline-flex items-center gap-1.5 text-emerald-300">
                        <CheckCircle2 size={13} />
                        Clave guardada activa:{' '}
                        <code className="font-mono text-emerald-200">
                          {activeProviderRecord.keyPreview}
                        </code>
                      </span>
                      <span className="text-[11px] text-emerald-200/80">
                        {cloudActive && !localOnlyCloudKeys
                          ? 'Guardada en navegador + Firestore'
                          : 'Guardada solo en navegador'}
                      </span>
                    </div>
                  )}
                  {!activeProviderRecord?.keyPreview &&
                    activeProviderRecord?.hasKey &&
                    (activeProviderRecord?.vaultLocked ||
                      activeProviderRecord?.credentialState === 'zk_vault_locked') &&
                    !endpointOriginChanged && (
                      <div className="space-y-1 rounded-md border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-[12px] text-indigo-100">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            <Lock size={13} className="text-cyan-300" />
                            Credencial enc:v3 protegida por bóveda Zero-Knowledge ({activeProviderRecord.vaultRequiredKeyId || 'zk*'})
                          </span>
                          <span className="font-mono text-[11px] text-cyan-300">
                            INTACTA · BLOQUEADA
                          </span>
                        </div>
                        <p className="text-[12px] text-indigo-100/90">
                          {activeProviderRecord.configurationIssue ||
                            `Desbloquea tu bóveda Zero-Knowledge (${activeProviderRecord.vaultRequiredKeyId || 'original'}) arriba con tu passphrase o Recovery Code para recuperar el acceso. Esta credencial no está dañada; no reemplaces tu API Key.`}
                        </p>
                      </div>
                    )}
                  {!activeProviderRecord?.keyPreview &&
                    activeProviderRecord?.hasKey &&
                    !activeProviderRecord?.vaultLocked &&
                    activeProviderRecord?.credentialState !== 'zk_vault_locked' &&
                    (activeProviderRecord?.legacyPendingRecovery ||
                      activeProviderRecord?.credentialState === 'legacy_pending_recovery' ||
                      activeProviderRecord?.decryptionError ||
                      activeProviderRecord?.keyFormat === 'encrypted_unreadable') &&
                    !endpointOriginChanged && (
                      <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <div className="flex items-center justify-between gap-2 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            <Lock size={13} className="text-amber-300" />
                            Credencial legada pendiente de recuperación ({activeProviderRecord.rawKeyFormat || 'enc_v2'})
                          </span>
                          <span className="font-mono text-[11px] text-amber-300">
                            INTACTA · NO BLOQUEANTE
                          </span>
                        </div>
                        <p className="text-[12px] text-amber-100/90">
                          La credencial cifrada permanece guardada intacta en Firestore y no bloquea otros proveedores. Configura <code className="font-mono">MINATO_LEGACY_VAULT_SECRET</code> en el backend para migrarla a <code className="font-mono">enc:v3</code> o pega una nueva API Key abajo para reemplazar solo este proveedor.
                        </p>
                      </div>
                    )}
                  {activeProviderRecord?.configurationIssue &&
                    !activeProviderRecord?.vaultLocked &&
                    activeProviderRecord?.credentialState !== 'zk_vault_locked' &&
                    !endpointOriginChanged && (
                      <p className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-200">
                        {activeProviderRecord.configurationIssue}
                      </p>
                    )}
                  {endpointOriginChanged && (
                    <p className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-200">
                      El dominio del endpoint cambió respecto al guardado anteriormente. Por seguridad no se reutilizan credenciales entre dominios: debes ingresar una nueva API Key para este endpoint.
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                      placeholder={
                        effectiveHasStoredKey
                          ? 'Pega otra clave aquí solo si quieres reemplazar la actual'
                          : 'Pega aquí tu API Key (opcional en Pollinations, Ollama y LM Studio)'
                      }
                      className="field-input min-w-0 flex-1 font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="btn-base px-2.5 py-2 text-[12px]"
                      title={showKey ? 'Ocultar clave' : 'Mostrar clave'}
                      aria-label={showKey ? 'Ocultar clave' : 'Mostrar clave'}
                    >
                      {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                  {keyMismatchWarning && (
                    <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-200">
                      {keyMismatchWarning}
                    </p>
                  )}
                </div>

                <label className="font-medium text-slate-300">Endpoint</label>
                <div className="space-y-1.5">
                  <input
                    type="text"
                    spellCheck={false}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="Endpoint HTTPS, Ollama (11434) o LM Studio (1234)"
                    className="field-input w-full font-mono text-[12px]"
                  />
                  {endpointUrlWarning && (
                    <p className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-200">
                      {endpointUrlWarning}
                    </p>
                  )}
                  {(ptype === 'lm_studio' ||
                    name.toLowerCase().includes('lm studio') ||
                    name.toLowerCase().includes('lmstudio')) && (
                    <LocalLmBridgePanel
                      endpointUrl={url}
                      onSelectModel={(m) => setModel(m)}
                    />
                  )}
                </div>

                <label className="font-medium text-slate-300">Modelo</label>
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      spellCheck={false}
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="Identificador exacto del modelo"
                      className="field-input min-w-0 flex-1 font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      disabled={loadingModels}
                      onClick={handleFetchModels}
                      className="btn-base py-1.5 text-[12px]"
                      title="Consultar los modelos activos directamente desde el proveedor"
                    >
                      <RefreshCw
                        size={12}
                        className={loadingModels ? 'animate-spin' : ''}
                      />
                      {loadingModels ? 'Cargando...' : 'Ver modelos'}
                    </button>
                  </div>

                  {availableModels.length > 0 && (() => {
                    const overrides = readOverrides<'gratis' | 'paga' | 'invalido'>(PRICING_OVERRIDES_KEY);
                    const speedOverrides = readOverrides<ModelSpeedLabel>(SPEED_OVERRIDES_KEY);
                    const latency = (m: string) => modelLatency[modelKey(name, m)];
                    const cls = (m: string) => classifyPricing({ modelId: m, isLocal: currentIsLocal, manualOverride: overrides[modelKey(name, m)] || null });
                    const q = modelSearch.trim().toLowerCase();
                    const shown = availableModels.filter((m) => !q || m.toLowerCase().includes(q));
                    const groups = (['local', 'gratis', 'desconocido', 'paga', 'invalido'] as const).map((g) => ({ g, items: shown.filter((m) => cls(m) === g).sort((a, b) => ((latency(a)?.lastLatencyMs || latency(a)?.avgLatencyMs) ?? Number.MAX_SAFE_INTEGER) - ((latency(b)?.lastLatencyMs || latency(b)?.avgLatencyMs) ?? Number.MAX_SAFE_INTEGER)) }));
                    const counts = groups.map(({ g }) => `${g}: ${availableModels.filter((m) => cls(m) === g).length}`).join(' · ');
                    return (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <input value={modelSearch} onChange={(e) => setModelSearch(e.target.value)} placeholder={`Buscar entre ${availableModels.length} modelos (${counts})`} className="field-input min-w-0 flex-1 text-[12px]" />
                          {!classifyProgress && !revalidateProgress ? (
                            <>
                              <button type="button" className="btn-base py-1.5 text-[12px]" onClick={() => void handleClassifyAll()} title="Prueba los modelos sin clasificar uno por uno y los clasifica solo: Gratis, De paga o Inválido">Clasificar todos</button>
                              <button type="button" className="btn-base py-1.5 text-[12px]" onClick={() => void handleRevalidate()} title="Vuelve a probar los ya clasificados por si cambiaron: un Gratis puede volverse de paga o morir">Revalidar clasificados</button>
                            </>
                          ) : (
                            <button type="button" className="btn-base py-1.5 text-[12px]" onClick={() => { classifyStopRef.current = true; }}>Detener</button>
                          )}
                        </div>
                        {classifyProgress && (
                          <p className="rounded-md border border-sky-400/40 bg-sky-400/10 px-3 py-1.5 text-[12px] text-sky-100" aria-live="polite">
                            Clasificando solo: {classifyProgressLabel(classifyProgress)}{classifyProgress.current ? ` · probando «${classifyProgress.current}»` : ''}
                          </p>
                        )}
                        {revalidateProgress && (
                          <p className="rounded-md border border-sky-400/40 bg-sky-400/10 px-3 py-1.5 text-[12px] text-sky-100" aria-live="polite">
                            Revalidando: {revalidateProgress.done}/{revalidateProgress.total} · {revalidateProgress.cambiaron} cambiaron · {revalidateProgress.sinCambio} sin cambio · {revalidateProgress.pendientes} pendientes{typeof revalidateProgress.lastLatencyMs === 'number' ? ` · último ${revalidateProgress.lastModel || ''} ${(revalidateProgress.lastLatencyMs / 1000).toFixed(1)}s` : ''}{revalidateProgress.current ? ` · probando «${revalidateProgress.current}»` : ''}
                          </p>
                        )}
                        <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-slate-700/70 bg-slate-950/60 p-2" role="listbox" aria-label="Seleccionar modelo">
                          {groups.map(({ g, items }) => items.length > 0 && (
                            <div key={g}>
                              <div className={`px-1 pb-1 text-[11px] font-bold tracking-wide uppercase ${PRICING_META[g].header}`}>{PRICING_META[g].label} · {items.length}</div>
                              <div className="space-y-1">
                                {items.slice(0, 200).map((m) => (
                                  <button key={m} type="button" role="option" aria-selected={model === m} onClick={() => setModel(m)} className={`flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left font-mono text-[12px] ${model === m ? 'border-sky-400/80 bg-sky-400/15 text-slate-50' : 'border-slate-800 bg-slate-900/60 text-slate-200 hover:border-slate-600'}`}>
                                    <span className={`h-2 w-2 shrink-0 rounded-full ${PRICING_META[g].dot}`} />
                                    <span className="min-w-0 flex-1 truncate">{m}</span>
                                    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${PRICING_META[g].badge}`}>{g === 'local' ? 'Local' : g === 'gratis' ? 'Gratis' : g === 'paga' ? 'De paga' : g === 'invalido' ? 'Inválido' : 'Desconocido'}</span>
                                    {(() => { const b = speedBadge({ avgLatencyMs: latency(m)?.avgLatencyMs, lastLatencyMs: latency(m)?.lastLatencyMs, samples: latency(m)?.samples, manualOverride: speedOverrides[modelKey(name, m)] || null, lastTestFailedMs: lastTestFailed[modelKey(name, m)] ?? null }); return <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${b.badge}`}>{b.label}</span>; })()}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                        {model && (
                          <div className="space-y-2 rounded-lg border border-slate-700/70 bg-slate-950/60 p-2.5 text-[11px]" aria-label="Clasificación y velocidad del modelo">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-300">Clasificación manual «{model}»:</span>
                              {currentIsLocal && <span className="rounded border border-teal-300/70 bg-teal-400/15 px-2 py-0.5 font-semibold text-teal-200">Local · gratis en tu máquina</span>}
                              {(currentIsLocal ? (['invalido'] as const) : (['gratis', 'paga', 'invalido'] as const)).map((g) => <button key={g} type="button" className={`rounded border px-2 py-0.5 font-semibold ${PRICING_META[g].badge}`} onClick={() => { writeOverride(PRICING_OVERRIDES_KEY, name, model, g); apiFetch('/api/studio/invalid-models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerName: name, modelId: model, invalid: g === 'invalido', pricingClass: g }) }).catch(() => {}); setModelSearch((v) => v); }}>{g === 'invalido' ? 'Inválido' : g === 'gratis' ? 'Gratis' : 'Paga'}</button>)}
                            </div>
                            <hr className="border-slate-700/80" />
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-300">Velocidad automática (1-4s rápido · &gt;4-8s regular · &gt;8s lento):</span>
                              {(() => { const b = speedBadge({ avgLatencyMs: latency(model)?.avgLatencyMs, lastLatencyMs: latency(model)?.lastLatencyMs, samples: latency(model)?.samples, manualOverride: speedOverrides[modelKey(name, model)] || null, lastTestFailedMs: lastTestFailed[modelKey(name, model)] ?? null }); return <span className={`rounded border px-2 py-0.5 font-semibold ${b.badge}`}>{b.label}</span>; })()}
                              <span className="text-slate-400">se mide sola al probar conexión y con el uso real; o fíjala:</span>
                              {(['rapido', 'regular', 'lento'] as const).map((g) => <button key={g} type="button" className={`rounded border px-2 py-0.5 font-semibold ${SPEED_META[g].badge}`} onClick={() => { writeOverride(SPEED_OVERRIDES_KEY, name, model, g); setModelSearch((v) => v); }}>{SPEED_META[g].label}</button>)}
                              <button type="button" className="rounded border border-slate-500/70 bg-slate-800/70 px-2 py-0.5 font-semibold text-slate-200" onClick={() => { writeOverride(SPEED_OVERRIDES_KEY, name, model, null); setModelSearch((v) => v); }}>Automática</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {url.toLowerCase().includes('groq.com') &&
                    (model.trim() === 'llama-3.3-70b-versatile' ||
                      model.trim() === 'llama-3.1-8b-instant' ||
                      /orpheus|whisper|llama-guard|prompt-guard|playai/i.test(
                        model.trim()
                      )) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          {model.trim() === 'llama-3.3-70b-versatile' ||
                          model.trim() === 'llama-3.1-8b-instant'
                            ? 'Groq retiró o rotó este modelo legado en su catálogo gratuito actual.'
                            : 'Este modelo es de audio/TTS o requiere aceptar términos aparte y no sirve para chat.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('openai/gpt-oss-120b')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar openai/gpt-oss-120b
                        </button>
                      </div>
                    )}

                  {url.toLowerCase().includes('cohere.ai') &&
                    (model.trim() === 'command-r' ||
                      model.trim() === 'command-r-plus') && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          Cohere retiró los alias antiguos {model.trim()}; usa Command A.
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('command-a-03-2025')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar command-a-03-2025
                        </button>
                      </div>
                    )}

                  {url.toLowerCase().includes('deepseek.com') &&
                    (model.trim() === 'deepseek-chat' ||
                      model.trim() === 'deepseek-reasoner') && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          DeepSeek retiró {model.trim()} en favor de la generación V4.1/V4.
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('deepseek-flash')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar deepseek-flash
                        </button>
                      </div>
                    )}

                  {url.toLowerCase().includes('cerebras.ai') &&
                    model.trim() === 'llama-3.3-70b' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          Cerebras actualizó su catálogo activo a gpt-oss-120b y qwen-3.8-27b.
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('gpt-oss-120b')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar gpt-oss-120b
                        </button>
                      </div>
                    )}

                  {url.toLowerCase().includes('openai.com') &&
                    /^(gpt-4o|gpt-4o-mini|gpt-3\.5-turbo)$/i.test(
                      model.trim()
                    ) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          Modelo legado de OpenAI; la línea actual en producción es GPT-6 (gpt-6.2-sol / gpt-6-luna).
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('gpt-6.2-sol')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar gpt-6.2-sol
                        </button>
                      </div>
                    )}

                  {(url.toLowerCase().includes('anthropic.com') ||
                    ptype === 'anthropic') &&
                    /^claude-3-/i.test(model.trim()) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          Modelo legado de Claude 3; la familia actual recomendada es Claude 5.5.
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('claude-sonnet-5-5')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar claude-sonnet-5-5
                        </button>
                      </div>
                    )}

                  {url.toLowerCase().includes('mistral.ai') &&
                    /ocr|voxtral|moderation|embed|realtime/i.test(
                      model.trim()
                    ) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          Este modelo es especializado (OCR, audio o moderación) y no funciona en el endpoint de chat.
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('mistral-small-latest')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar mistral-small-latest
                        </button>
                      </div>
                    )}

                  {(url.toLowerCase().includes('generativelanguage.googleapis.com') ||
                    ptype === 'gemini') &&
                    (/deep-research|antigravity|gemini-omni|^aqa$|-pro\b|nano-banana|gemini-4-(neon|carbon|argon)/i.test(
                      model.trim()
                    ) ||
                      model.trim() === 'gemini-2.5-flash') && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
                        <span>
                          {model.trim() === 'gemini-2.5-flash' ||
                          model.trim() === 'gemini-2.5-pro' ||
                          model.trim() === 'gemini-4-argon'
                            ? `Google retiró ${model.trim()} para cuentas nuevas; usa gemini-3.5-flash-lite.`
                            : /nano-banana/i.test(model.trim())
                              ? 'Los modelos Nano Banana son para generación de imágenes y tienen límite 0 en el plan gratuito. Usa gemini-3.5-flash-lite para chat gratis.'
                              : /-pro\b|gemini-4-(neon|carbon|argon)/i.test(
                                    model.trim()
                                  )
                                ? 'Los modelos Pro/Neon/Carbon suelen tener límite 0 en el plan gratuito (requieren facturación). Usa gemini-3.5-flash-lite para el plan gratis.'
                                : 'Este modelo es especializado / Interactions API y puede fallar en chat estándar o requerir plan de pago.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setModel('gemini-3.5-flash-lite')}
                          className="btn-base py-1 text-[12px] text-amber-100"
                        >
                          Usar gemini-3.5-flash-lite
                        </button>
                      </div>
                    )}
                </div>

                <label className="font-medium text-slate-300">Estado</label>
                <label className="flex cursor-pointer items-center gap-2.5 text-slate-200">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                  Proveedor activo para fallback automático
                </label>

                <label className="font-medium text-slate-300">Prioridad</label>
                <div className="flex items-center gap-3">
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={priority}
                    onChange={(e) => setPriority(Number(e.target.value) || 100)}
                    className="field-input tabular-nums w-28"
                  />
                  <span className="text-[12px] text-slate-400">
                    Menor número equivale a mayor prioridad
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-5">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleSave}
                    className="btn-base btn-primary"
                  >
                    <Save size={13} />
                    Guardar cambios
                  </button>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTest}
                    className="btn-base"
                  >
                    <PlugZap size={13} />
                    {testing ? `Probando... ${testingSeconds.toFixed(1)}s` : 'Probar conexión (llamada real, consume cuota)'}
                  </button>
                  {canUseFormInChat && (
                    <button
                      type="button"
                      onClick={handleUseInChatClick}
                      className={`btn-base ${
                        selectedProvider === name.trim() && !isDirty
                          ? 'text-emerald-300'
                          : 'text-sky-300'
                      }`}
                    >
                      <MessageSquare size={13} />
                      {selectedProvider === name.trim() && !isDirty
                        ? 'Activo en Chat IA'
                        : isDirty
                          ? 'Guardar y usar en Chat IA'
                          : 'Usar en Chat IA'}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!currentName}
                  onClick={handleDelete}
                  className="btn-base btn-danger"
                >
                  <Trash2 size={13} />
                  Eliminar
                </button>
              </div>

              {/* Multi-Key Pool & Resilience Engine */}
              {name.trim() && (
                <BackupKeysSection
                  providerName={(currentName || name).trim()}
                  providerRecord={activeProviderRecord}
                  providerResilience={resilience?.providers.find(
                    (p) => p.providerName === (currentName || name).trim()
                  )}
                  savedBackups={savedBackups}
                  rotatingKey={rotatingKey}
                  backupLabel={backupLabel}
                  onBackupLabelChange={setBackupLabel}
                  backupKeyInput={backupKeyInput}
                  onBackupKeyInputChange={setBackupKeyInput}
                  showBackupKey={showBackupKey}
                  onToggleShowBackupKey={() => setShowBackupKey((v) => !v)}
                  onRotateKey={onRotateKey}
                  onAddPoolKeys={handleAddPoolKeysAction}
                  onUpdatePoolKey={handleUpdatePoolKeyAction}
                  onDeletePoolKey={handleDeletePoolKeyAction}
                  onTestPoolKey={handleTestPoolKeyAction}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
