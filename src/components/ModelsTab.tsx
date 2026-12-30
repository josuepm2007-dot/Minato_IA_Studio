import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Gift,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import type {
  ModelCapability,
  ModelCatalogEntry,
  ProviderAccessTier,
  PublicProvider,
  StudioSettings,
} from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';
import { PRICING_META, PRICING_OVERRIDES_KEY, SPEED_OVERRIDES_KEY, classifyPricing, classifySpeed, isLocalProvider, speedBadge, readOverrides, writeOverride, modelKey, type ModelPricingClass, type ModelSpeedLabel } from '../utils/modelBadges';

interface ModelsTabProps {
  catalog: ModelCatalogEntry[];
  providers: PublicProvider[];
  settings: StudioSettings;
  onRefreshCatalog: (freeOnlyOverride?: boolean) => Promise<void>;
  onActivateModel: (providerName: string, modelId: string) => Promise<void>;
  onTestModelInChat: (providerName: string, modelId: string) => Promise<void>;
  onToggleFavorite?: (providerName: string, modelId: string) => Promise<void>;
  onAlert: (title: string, message: string) => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

const CAP_LABELS: Record<ModelCapability, string> = {
  chat: 'Chat',
  reasoning: 'Razonamiento',
  code: 'Código',
  vision: 'Visión',
  image_generation: 'Imágenes',
};

const TIER_META: Record<
  ProviderAccessTier,
  { label: string; colorClass: string }
> = {
  free_keyless: { label: 'Gratis sin key', colorClass: 'text-emerald-300' },
  free: { label: 'Gratuito', colorClass: 'text-emerald-400' },
  trial: { label: 'Prueba / Créditos', colorClass: 'text-sky-300' },
  paid: { label: 'De pago', colorClass: 'text-amber-400' },
};

export function ModelsTab({
  catalog,
  providers,
  settings,
  onRefreshCatalog,
  onActivateModel,
  onTestModelInChat,
  onToggleFavorite,
  onAlert,
  onStatusMessage,
}: ModelsTabProps) {
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [capFilter, setCapFilter] = useState<ModelCapability | 'all'>('all');
  const [tierFilter, setTierFilter] = useState<ProviderAccessTier | 'all'>(
    'all'
  );
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [showAllCatalog, setShowAllCatalog] = useState(!settings.freeModeOnly);
  const [discoverProvider, setDiscoverProvider] = useState(
    providers[0]?.name || 'Groq'
  );
  const [discovering, setDiscovering] = useState(false);
  const [pricingFilter, setPricingFilter] = useState<ModelPricingClass | 'all'>('all');
  const [speedFilter, setSpeedFilter] = useState<ModelSpeedLabel | 'all'>('all');
  const [modelLatency, setModelLatency] = useState<Record<string, { avgLatencyMs: number; lastLatencyMs?: number; samples: number }>>({});
  useEffect(() => { apiFetch('/api/studio/usage').then((r) => r.json()).then((d) => { const map: Record<string, { avgLatencyMs: number; lastLatencyMs?: number; samples: number }> = {}; for (const m of d?.byModel || []) map[modelKey(m.providerName, m.modelId)] = { avgLatencyMs: m.avgLatencyMs || 0, lastLatencyMs: m.lastLatencyMs || 0, samples: m.requests || 0 }; setModelLatency(map); }).catch(() => {}); }, []);
  const pricingOf = useCallback((e: ModelCatalogEntry) => {
    const rec = providers.find((p) => p.name === e.providerName);
    const local = isLocalProvider({ name: e.providerName, type: rec?.type, url: rec?.url, isLocal: rec?.isLocal });
    return classifyPricing({ modelId: e.id, tier: e.tier, freeModeAllowed: e.freeModeAllowed, isLocal: local, manualOverride: readOverrides<'gratis' | 'paga' | 'invalido'>(PRICING_OVERRIDES_KEY)[`${e.providerName}::${e.id}`] || null });
  }, [providers]);
  const speedOf = useCallback((e: ModelCatalogEntry) => classifySpeed({ avgLatencyMs: modelLatency[modelKey(e.providerName, e.id)]?.avgLatencyMs, lastLatencyMs: modelLatency[modelKey(e.providerName, e.id)]?.lastLatencyMs, samples: modelLatency[modelKey(e.providerName, e.id)]?.samples, manualOverride: readOverrides<ModelSpeedLabel>(SPEED_OVERRIDES_KEY)[modelKey(e.providerName, e.id)] || null }), [modelLatency]);

  const favoriteSet = useMemo(
    () => new Set(settings.favoriteModels || []),
    [settings.favoriteModels]
  );

  const uniqueProviders = useMemo(() => {
    const set = new Set<string>(catalog.map((m) => m.providerName));
    for (const p of providers) set.add(p.name);
    return Array.from(set).sort();
  }, [catalog, providers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((entry) => {
      if (!showAllCatalog && !entry.freeModeAllowed) return false;
      if (favoritesOnly && !favoriteSet.has(`${entry.providerName}::${entry.id}`)) {
        return false;
      }
      if (providerFilter !== 'all' && entry.providerName !== providerFilter) {
        return false;
      }
      if (capFilter !== 'all' && !entry.capabilities.includes(capFilter)) {
        return false;
      }
      if (pricingFilter !== 'all' && pricingOf(entry) !== pricingFilter) return false;
      if (speedFilter !== 'all' && speedOf(entry) !== speedFilter) return false;
      if (tierFilter !== 'all' && entry.tier !== tierFilter) {
        return false;
      }
      if (q) {
        const hay = `${entry.id} ${entry.displayName} ${entry.providerName} ${entry.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    catalog,
    showAllCatalog,
    favoritesOnly,
    favoriteSet,
    providerFilter,
    capFilter,
    tierFilter,
    pricingFilter,
    speedFilter,
    pricingOf,
    speedOf,
    search,
  ]);

  const handleDiscover = async () => {
    if (!discoverProvider) return;
    setDiscovering(true);
    onStatusMessage(`Consultando modelos en vivo de ${discoverProvider}...`);
    try {
      const res = await apiFetch('/api/providers/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: discoverProvider }),
      });
      const data = await readJsonResponse<{ models?: string[] }>(
        res,
        'No se pudieron descubrir modelos.'
      );
      await onRefreshCatalog(showAllCatalog ? false : true);
      onStatusMessage(
        `${data.models?.length || 0} modelo(s) descubiertos en ${discoverProvider}`
      );
    } catch (err: unknown) {
      await onAlert(
        'Descubrimiento de modelos',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setDiscovering(false);
    }
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Header Toolbar */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3">
        <div className="flex items-center gap-2.5">
          <Cpu size={16} className="text-sky-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Catálogo Unificado de Modelos
            </h2>
            <p className="text-[12px] text-slate-400">
              {filtered.length} modelo(s) visibles · 🩵 {catalog.filter((e) => pricingOf(e) === 'local').length} locales · 🟢 {catalog.filter((e) => pricingOf(e) === 'gratis').length} gratis · 🟠 {catalog.filter((e) => pricingOf(e) === 'desconocido').length} desconocido · 🔴 {catalog.filter((e) => pricingOf(e) === 'paga').length} de paga
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={discoverProvider}
            onChange={(e) => setDiscoverProvider(e.target.value)}
            aria-label="Proveedor a consultar"
            className="field-input py-1.5 text-[12px]"
          >
            {uniqueProviders.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={discovering}
            onClick={handleDiscover}
            className="btn-base py-1.5 text-[12px] text-sky-300"
          >
            <RefreshCw
              size={12}
              className={discovering ? 'animate-spin' : ''}
            />
            {discovering ? 'Consultando...' : 'Descubrir en vivo'}
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="surface-panel flex flex-wrap items-center gap-2.5 border-b px-6 py-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar modelo, proveedor o especialidad..."
            className="field-input w-full py-1.5 pl-8 text-[12.5px]"
          />
        </div>

        <select
          value={providerFilter}
          onChange={(e) => setProviderFilter(e.target.value)}
          aria-label="Filtrar por proveedor"
          className="field-input py-1.5 text-[12px]"
        >
          <option value="all">Todos los proveedores</option>
          {uniqueProviders.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          value={capFilter}
          onChange={(e) =>
            setCapFilter(e.target.value as ModelCapability | 'all')
          }
          aria-label="Filtrar por capacidad"
          className="field-input py-1.5 text-[12px]"
        >
          <option value="all">Todas las capacidades</option>
          <option value="chat">Chat</option>
          <option value="reasoning">Razonamiento</option>
          <option value="code">Código</option>
          <option value="vision">Visión</option>
          <option value="image_generation">Generación de imágenes</option>
        </select>

        <select
          value={tierFilter}
          onChange={(e) =>
            setTierFilter(e.target.value as ProviderAccessTier | 'all')
          }
          aria-label="Filtrar por nivel"
          className="field-input py-1.5 text-[12px]"
        >
          <option value="all">Todos los niveles</option>
          <option value="free_keyless">Gratis sin key</option>
          <option value="free">Gratuito</option>
          <option value="trial">Prueba / Créditos</option>
          <option value="paid">De pago</option>
        </select>

        <select value={pricingFilter} onChange={(e) => setPricingFilter(e.target.value as ModelPricingClass | 'all')} aria-label="Filtrar por clase" className="field-input py-1.5 text-[12px]">
          <option value="all">Locales / Gratis / Desconocido / De paga</option>
          <option value="local">🩵 Locales · gratis en tu máquina</option>
          <option value="gratis">🟢 Gratis</option>
          <option value="desconocido">🟠 Desconocido</option>
          <option value="paga">🔴 De paga</option>
          <option value="invalido">🟣 Inválido</option>
        </select>
        <select value={speedFilter} onChange={(e) => setSpeedFilter(e.target.value as ModelSpeedLabel | 'all')} aria-label="Filtrar por velocidad" className="field-input py-1.5 text-[12px]">
          <option value="all">Toda velocidad</option>
          <option value="rapido">Rápido</option>
          <option value="regular">Regular</option>
          <option value="lento">Lento</option>
          <option value="sin_medir">Sin medir</option>
        </select>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-slate-300">
          <input
            type="checkbox"
            checked={!showAllCatalog}
            onChange={(e) => {
              const onlyFree = e.target.checked;
              setShowAllCatalog(!onlyFree);
              onRefreshCatalog(onlyFree);
            }}
            className="h-3.5 w-3.5 accent-emerald-400"
          />
          Solo gratuitos
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-slate-300">
          <input
            type="checkbox"
            checked={favoritesOnly}
            onChange={(e) => setFavoritesOnly(e.target.checked)}
            className="h-3.5 w-3.5 accent-amber-400"
          />
          Solo favoritos ({favoriteSet.size})
        </label>
      </div>

      {/* Model Cards Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {filtered.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-xl border border-dashed border-slate-800 p-8 text-center text-[13px] text-slate-500">
            No hay modelos que coincidan con los filtros seleccionados. Prueba ampliar el filtro o usar "Descubrir en vivo".
          </div>
        ) : (
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((entry) => {
              const tierInfo = TIER_META[entry.tier] || TIER_META.free;
              const configuredProvider = providers.find(
                (p) => p.name === entry.providerName
              );
              const isActiveModel =
                configuredProvider?.model === entry.id &&
                configuredProvider?.enabled;
              const blockedByFreeMode =
                settings.freeModeOnly && !entry.freeModeAllowed;
              const isImageOnly =
                entry.capabilities.includes('image_generation') &&
                !entry.capabilities.includes('chat');

              return (
                <article
                  key={`${entry.providerName}::${entry.id}`}
                  className="surface-panel flex flex-col justify-between gap-3 rounded-xl border p-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-sky-400">
                          <span>{entry.providerName}</span>
                          <span className="text-slate-600">·</span>
                          <span className={tierInfo.colorClass}>
                            {tierInfo.label}
                          </span>
                        </div>
                        <h3 className="mt-0.5 truncate text-[13.5px] font-semibold text-slate-100">
                          {entry.displayName}
                        </h3>
                        <div className="truncate font-mono text-[11px] text-slate-400">
                          {entry.id}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {onToggleFavorite && (
                          <button
                            type="button"
                            onClick={() => onToggleFavorite(entry.providerName, entry.id)}
                            title={
                              favoriteSet.has(`${entry.providerName}::${entry.id}`)
                                ? 'Quitar de favoritos'
                                : 'Marcar como favorito'
                            }
                            aria-label="Alternar favorito"
                            className="btn-base btn-ghost p-1 text-slate-400 hover:text-amber-300"
                          >
                            <Star
                              size={13}
                              className={
                                favoriteSet.has(`${entry.providerName}::${entry.id}`)
                                  ? 'fill-amber-400 text-amber-400'
                                  : ''
                              }
                            />
                          </button>
                        )}
                        {isActiveModel ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-300">
                            <CheckCircle2 size={11} />
                            Activo
                          </span>
                        ) : entry.freeModeAllowed ? (
                          <Gift size={14} className="shrink-0 text-emerald-400" />
                        ) : (
                          <Lock size={14} className="shrink-0 text-amber-400" />
                        )}
                      </div>
                    </div>

                    {entry.description && (
                      <p className="line-clamp-2 text-[12px] text-slate-400">
                        {entry.description}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      {entry.capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="rounded border border-slate-700/70 bg-slate-800/70 px-1.5 py-0.5 text-[10.5px] text-slate-300"
                        >
                          {CAP_LABELS[cap]}
                        </span>
                      ))}
                      <span className={`rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${PRICING_META[pricingOf(entry)].badge}`}>{pricingOf(entry) === 'local' ? 'Local' : pricingOf(entry) === 'gratis' ? 'Gratis' : pricingOf(entry) === 'paga' ? 'De paga' : pricingOf(entry) === 'invalido' ? 'Inválido' : 'Desconocido'}</span>
                      {(() => { const lat = modelLatency[modelKey(entry.providerName, entry.id)]; const b = speedBadge({ avgLatencyMs: lat?.avgLatencyMs, lastLatencyMs: lat?.lastLatencyMs, samples: lat?.samples, manualOverride: readOverrides<ModelSpeedLabel>(SPEED_OVERRIDES_KEY)[modelKey(entry.providerName, entry.id)] || null }); return <span className={`rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${b.badge}`}>{b.label}</span>; })()}
                      {configuredProvider?.isolatedKind && <span className="rounded border border-rose-500/70 bg-rose-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-300">⛔ Aislado ({configuredProvider.isolatedKind === 'clave_invalida' ? 'clave inválida' : configuredProvider.isolatedKind})</span>}
                      {entry.contextWindow && (
                        <span className="tabular-nums rounded border border-slate-800 bg-[var(--bg-input)] px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400">
                          {Math.round(entry.contextWindow / 1000)}k ctx
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                    <button
                      type="button"
                      disabled={blockedByFreeMode || isImageOnly}
                      onClick={() =>
                        onActivateModel(entry.providerName, entry.id)
                      }
                      className="btn-base py-1 text-[11.5px] disabled:opacity-45"
                    >
                      <Sparkles size={12} />
                      {isActiveModel ? 'Seleccionado' : 'Activar modelo'}
                    </button>

                    <button type="button" className={`rounded border px-2 py-1 text-[11px] font-semibold ${PRICING_META.invalido.badge}`} onClick={() => { const nowInvalid = pricingOf(entry) !== 'invalido'; writeOverride(PRICING_OVERRIDES_KEY, entry.providerName, entry.id, nowInvalid ? 'invalido' : null); apiFetch('/api/studio/invalid-models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerName: entry.providerName, modelId: entry.id, invalid: nowInvalid, pricingClass: nowInvalid ? 'invalido' : null }) }).catch(() => {}); onStatusMessage(nowInvalid ? `${entry.id} marcado INVÁLIDO: fuera del automático` : `${entry.id} ya no está inválido`); }}>{pricingOf(entry) === 'invalido' ? 'Quitar inválido' : 'Marcar inválido'}</button>
                    <button
                      type="button"
                      disabled={blockedByFreeMode || isImageOnly}
                      onClick={() =>
                        onTestModelInChat(entry.providerName, entry.id)
                      }
                      className="btn-base btn-primary py-1 text-[11.5px] disabled:opacity-45"
                    >
                      <MessageSquare size={12} />
                      {isImageOnly ? 'Solo Imágenes' : 'Probar en Chat'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
