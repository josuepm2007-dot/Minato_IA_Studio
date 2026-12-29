import React, { useEffect, useState } from 'react';
import {
  Download,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Loader2,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { MediaAsset, ModelCatalogEntry, PublicProvider, StudioSettings } from '../types';
import {
  apiFetch,
  fetchAuthenticatedBlobUrl,
  readJsonResponse,
  requestServerApproval,
} from '../utils/http';
import type { SavedProviderRecord } from '../utils/providerStorage';
import {
  MEDIA_GALLERY_MAX,
  imageChoicesFromCatalog,
  originLabel,
  referenceSupported,
  seedSupported,
  type ImageModelChoice,
} from '../utils/imageModels';

interface MediaTabProps {
  assets: MediaAsset[];
  catalog?: ModelCatalogEntry[];
  providers: PublicProvider[];
  activeProjectPath: string;
  settings: StudioSettings;
  getSavedProvidersForSync: () => SavedProviderRecord[];
  onRefreshMedia: () => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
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
  onAlert: (title: string, message: string) => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

function AuthMediaImage({
  asset,
  className = '',
}: {
  asset: MediaAsset;
  className?: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl = '';
    setError(false);
    fetchAuthenticatedBlobUrl(asset.fileUrl)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch(() => {
        if (active) setError(true);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [asset.fileUrl]);

  if (error) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-900 text-[12px] text-rose-300 ${className}`}
      >
        No se pudo cargar vista previa
      </div>
    );
  }
  if (!blobUrl) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-900 text-[12px] text-slate-500 ${className}`}
      >
        <Loader2 size={16} className="animate-spin text-sky-400" />
      </div>
    );
  }
  return (
    <img
      src={blobUrl}
      alt={asset.prompt}
      className={className}
    />
  );
}

export function MediaTab({
  assets,
  catalog = [],
  providers,
  activeProjectPath,
  settings,
  getSavedProvidersForSync,
  onRefreshMedia,
  onRefreshWorkspace,
  onConfirm,
  onPrompt,
  onAlert,
  onStatusMessage,
}: MediaTabProps) {
  const [selectedChoiceIdx, setSelectedChoiceIdx] = useState(0);
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:2'>('1:1');
  const [seedInput, setSeedInput] = useState('');
  const [referenceAssetId, setReferenceAssetId] = useState('');
  const [allowPaid, setAllowPaid] = useState(!settings.freeModeOnly);
  const [generating, setGenerating] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');

  // Fase 20: una sola fuente, el catálogo del servidor (el mismo de
  // Modelos). Se pide sin filtro de gratuitos para que la etiqueta
  // Gratis/De paga sea la del servidor y desmarcar la restricción muestre
  // los de pago con su aviso, no una lista fija desincronizada.
  const [fetchedCatalog, setFetchedCatalog] = useState<ModelCatalogEntry[]>([]);
  useEffect(() => {
    let active = true;
    apiFetch('/api/providers/catalog?freeOnly=false')
      .then((res) =>
        readJsonResponse<{ models?: ModelCatalogEntry[] }>(res, 'Sin catálogo')
      )
      .then((data) => {
        if (active && data.models?.length) setFetchedCatalog(data.models);
      })
      .catch(() => {
        // Sin catálogo en vivo se usa el que ya cargó la app.
      });
    return () => {
      active = false;
    };
  }, []);
  const allChoices: ImageModelChoice[] = imageChoicesFromCatalog(
    fetchedCatalog.length ? fetchedCatalog : catalog
  );
  const availableChoices = allChoices.filter((m) => allowPaid || m.free);
  const activeChoice = availableChoices[selectedChoiceIdx] || availableChoices[0];

  const selectedAsset =
    assets.find((a) => a.id === selectedAssetId) || assets[0] || null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      await onAlert('Generación de imágenes', 'Escribe un prompt descriptivo.');
      return;
    }
    if (!activeChoice) {
      await onAlert(
        'Generación de imágenes',
        'No hay modelos de imagen en el catálogo. Revisa Proveedores/Modelos.'
      );
      return;
    }
    // Fase 20: pago y expulsión de galería se avisan antes, no después.
    const warnings: string[] = [];
    if (!activeChoice.free) {
      warnings.push(
        `«${activeChoice.label}» es de pago: se cobrará a tu clave/cuenta del proveedor. MINATO no conoce el coste exacto antes de generar (quedará «coste sin dato» si el proveedor no lo devuelve).`
      );
    }
    if (assets.length >= MEDIA_GALLERY_MAX) {
      warnings.push(
        `La galería está llena (${assets.length}/${MEDIA_GALLERY_MAX}): al generar, la imagen más vieja saldrá de la lista y su archivo se borrará del disco.`
      );
    }
    if (warnings.length) {
      const ok = await onConfirm(
        'Antes de generar',
        warnings.join('\n\n'),
        'warning'
      );
      if (!ok) return;
    }
    setGenerating(true);
    onStatusMessage(
      `Generando imagen con ${activeChoice.provider} (${activeChoice.modelId})...`
    );
    try {
      const savedList = getSavedProvidersForSync();
      const matchingProvider = savedList.find(
        (p) => p.name === activeChoice.provider
      );
      const parsedSeed = seedInput.trim() ? Number(seedInput.trim()) : undefined;
      const res = await apiFetch('/api/media/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          providerName: activeChoice.provider,
          modelId: activeChoice.modelId,
          aspectRatio,
          seed: Number.isFinite(parsedSeed) ? parsedSeed : undefined,
          referenceAssetId: referenceAssetId || undefined,
          allowPaid,
          projectPath: activeProjectPath || undefined,
          providerConfig: matchingProvider,
        }),
      });
      const data = await readJsonResponse<{
        asset: MediaAsset;
        evictedCount?: number;
      }>(res, 'No se pudo generar la imagen.');
      await onRefreshMedia();
      setSelectedAssetId(data.asset.id);
      onStatusMessage(
        `Imagen generada con ${data.asset.providerName} · ${data.asset.costLabel || 'coste sin dato'}${
          data.evictedCount
            ? ` · salieron ${data.evictedCount} de la galería (tope ${MEDIA_GALLERY_MAX})`
            : ''
        }`
      );
    } catch (err: unknown) {
      await onAlert(
        'Generación de imágenes',
        err instanceof Error ? err.message : String(err)
      );
      onStatusMessage('Error generando imagen');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (asset: MediaAsset) => {
    try {
      const blobUrl = await fetchAuthenticatedBlobUrl(asset.fileUrl);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = asset.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    } catch (err: unknown) {
      await onAlert('Descarga', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveToProject = async (asset: MediaAsset) => {
    if (!activeProjectPath) {
      await onAlert(
        'Proyecto requerido',
        'Activa primero un proyecto en Proyectos (Workspace) para guardar la imagen dentro.'
      );
      return;
    }
    const defaultRel = `public/assets/generated/${asset.filename}`;
    const relPath = await onPrompt(
      'Guardar imagen en proyecto',
      'Ruta relativa dentro del proyecto activo:',
      defaultRel
    );
    if (!relPath || !relPath.trim()) return;
    const cleanPath = relPath.trim();
    const ok = await onConfirm(
      'Confirmar escritura',
      `¿Guardar la imagen en "${cleanPath}" dentro del proyecto activo?`,
      'info'
    );
    if (!ok) return;

    try {
      const approvalToken = await requestServerApproval('media_save_to_project', {
        assetId: asset.id,
        relativePath: cleanPath,
      });
      const res = await apiFetch('/api/media/save-to-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: asset.id,
          relativePath: cleanPath,
          approvalToken,
        }),
      });
      await readJsonResponse(res, 'No se pudo guardar en el proyecto.');
      await onRefreshMedia();
      await onRefreshWorkspace();
      onStatusMessage(`Imagen guardada en ${cleanPath}`);
    } catch (err: unknown) {
      await onAlert('Guardar en proyecto', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteAsset = async (asset: MediaAsset) => {
    const ok = await onConfirm(
      'Eliminar imagen',
      '¿Eliminar esta imagen de la galería de estudio?',
      'danger'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(`/api/media/${encodeURIComponent(asset.id)}`, {
        method: 'DELETE',
      });
      await readJsonResponse(res, 'No se pudo eliminar.');
      if (referenceAssetId === asset.id) setReferenceAssetId('');
      await onRefreshMedia();
    } catch (err: unknown) {
      await onAlert('Eliminar', err instanceof Error ? err.message : String(err));
    }
  };

  const hasGeminiKey = providers.some(
    (p) => (p.type === 'gemini' || p.name === 'Gemini') && p.hasKey
  );

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col lg:flex-row">
      {/* Left Studio Controls */}
      <aside className="surface-panel flex w-full shrink-0 flex-col overflow-y-auto border-b p-5 lg:w-96 lg:border-r lg:border-b-0">
        <div className="mb-4 flex items-center gap-2.5">
          <ImageIcon size={17} className="text-emerald-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Estudio de generación de imágenes
            </h2>
            <p className="text-[12px] text-slate-400">
              Solo imágenes: no genera video, audio ni 3D. Crea ilustraciones, UI, recursos o edita desde una referencia
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerate} className="space-y-4">
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-slate-300">
              Motor y modelo visual
            </label>
            <select
              value={activeChoice ? availableChoices.indexOf(activeChoice) : -1}
              onChange={(e) => setSelectedChoiceIdx(Number(e.target.value))}
              className="field-input w-full text-[12.5px]"
            >
              {availableChoices.map((c, idx) => (
                <option key={`${c.provider}-${c.modelId}`} value={idx}>
                  {c.label}
                </option>
              ))}
            </select>
            {!activeChoice && (
              <p className="text-[11.5px] text-amber-300">
                Sin modelos de imagen en el catálogo
                {allowPaid ? '' : ' gratuitos'}: revisa Proveedores/Modelos
                {allowPaid ? '.' : ' o permite los de pago.'}
              </p>
            )}
            {activeChoice?.provider === 'Gemini' && !hasGeminiKey && (
              <p className="text-[11.5px] text-amber-300">
                Requiere API Key de Gemini configurada en Proveedores. Pollinations funciona sin clave.
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-[12px] font-medium text-slate-300">
              Prompt visual
            </label>
            <textarea
              rows={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe composición, iluminación, estilo artístico, paleta de colores y detalles técnicos..."
              className="field-input w-full resize-none bg-[#070a11] p-3 text-[13px] leading-relaxed"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-slate-300">
                Relación de aspecto
              </label>
              <select
                value={aspectRatio}
                onChange={(e) =>
                  setAspectRatio(
                    e.target.value as '1:1' | '16:9' | '9:16' | '4:3' | '3:2'
                  )
                }
                className="field-input w-full text-[12.5px]"
              >
                <option value="1:1">1:1 (Cuadrado)</option>
                <option value="16:9">16:9 (Panorámico)</option>
                <option value="9:16">9:16 (Vertical)</option>
                <option value="4:3">4:3 (Clásico)</option>
                <option value="3:2">3:2 (Fotografía)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[12px] font-medium text-slate-300">
                Semilla (opcional)
              </label>
              <input
                type="number"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                placeholder="Aleatoria"
                className="field-input tabular-nums w-full text-[12.5px]"
              />
            </div>
          </div>

          {assets.length > 0 && (
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-slate-300">
                Imagen de referencia para edición (opcional)
              </label>
              <select
                value={referenceAssetId}
                onChange={(e) => setReferenceAssetId(e.target.value)}
                className="field-input w-full text-[12px]"
              >
                <option value="">Generar desde cero</option>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    Editar: {a.prompt.slice(0, 42)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeChoice && seedInput.trim() && !seedSupported(activeChoice.provider) && (
            <p className="text-[11.5px] text-amber-300">
              La semilla solo la usa Pollinations: con {activeChoice.provider} se
              ignorará.
            </p>
          )}
          {activeChoice && referenceAssetId && !referenceSupported(activeChoice.provider) && (
            <p className="text-[11.5px] text-amber-300">
              La imagen de referencia solo la usa Gemini: con {activeChoice.provider}{' '}
              se ignorará y se generará desde cero.
            </p>
          )}
          {activeChoice && !activeChoice.free && (
            <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11.5px] text-rose-300">
              Modelo de pago: se cobrará a tu clave/cuenta. El coste exacto no se
              conoce antes de generar.
            </p>
          )}

          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-slate-300">
            <input
              type="checkbox"
              checked={!allowPaid}
              onChange={async (e) => {
                if (!e.target.checked) {
                  // Fase 20: desmarcar autoriza pago; se avisa antes.
                  const ok = await onConfirm(
                    'Permitir modelos de pago',
                    'Al desmarcar, podrás generar con modelos de pago (Gemini Image, OpenAI). Cada generación se cobrará a tu clave/cuenta del proveedor y MINATO no conoce el coste exacto antes de generar. ¿Continuar?',
                    'warning'
                  );
                  if (!ok) return;
                }
                setAllowPaid(!e.target.checked);
                setSelectedChoiceIdx(0);
              }}
              className="h-3.5 w-3.5 accent-emerald-400"
            />
            Restringir a motores gratuitos (Pollinations)
          </label>

          <button
            type="submit"
            disabled={generating || !prompt.trim() || !activeChoice}
            className="btn-base btn-primary w-full justify-center py-2 text-[13px]"
          >
            {generating ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                Generando imagen...
              </>
            ) : (
              <>
                <Wand2 size={14} />
                {referenceAssetId ? 'Editar con referencia' : 'Generar imagen'}
              </>
            )}
          </button>
        </form>
      </aside>

      {/* Right Stage + Gallery */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
        <div className="mx-auto w-full max-w-5xl space-y-6">
          {selectedAsset ? (
            <section className="surface-panel overflow-hidden rounded-xl border">
              <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr]">
                <div className="flex min-h-[300px] items-center justify-center bg-[#060910] p-4">
                  <AuthMediaImage
                    asset={selectedAsset}
                    className="max-h-[460px] w-auto rounded-lg object-contain shadow-xl"
                  />
                </div>

                <div className="flex flex-col justify-between border-t border-[var(--border-hairline)] p-5 lg:border-t-0 lg:border-l">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-[12px] text-sky-400">
                      <Sparkles size={14} />
                      <span className="font-semibold">
                        {selectedAsset.providerName} · {selectedAsset.modelId}
                      </span>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Prompt
                      </div>
                      <p className="mt-1 text-[13px] leading-relaxed text-slate-200">
                        {selectedAsset.prompt}
                      </p>
                    </div>
                    {selectedAsset.revisedPrompt && (
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Nota del modelo
                        </div>
                        <p className="mt-1 text-[12px] text-slate-400">
                          {selectedAsset.revisedPrompt}
                        </p>
                      </div>
                    )}
                    <div className="tabular-nums font-mono text-[11.5px] text-slate-400">
                      {selectedAsset.aspectRatio} · {selectedAsset.width}×
                      {selectedAsset.height} px
                      {selectedAsset.dimensionsReal === false
                        ? ' (pedidas; el archivo no declaró tamaño)'
                        : selectedAsset.requestedWidth &&
                            (selectedAsset.requestedWidth !== selectedAsset.width ||
                              selectedAsset.requestedHeight !== selectedAsset.height)
                          ? ` reales (pedidas ${selectedAsset.requestedWidth}×${selectedAsset.requestedHeight})`
                          : ' reales'}
                      {typeof selectedAsset.seedUsed === 'number'
                        ? ` · semilla ${selectedAsset.seedUsed}`
                        : ''}
                    </div>
                    <div className="text-[11.5px] text-slate-400">
                      Origen: {originLabel(selectedAsset.origin)} ·{' '}
                      {selectedAsset.costLabel || 'Coste sin dato (generación anterior)'}
                    </div>
                    {selectedAsset.savedToWorkspacePath && (
                      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 font-mono text-[11.5px] text-emerald-300">
                        Guardada en: {selectedAsset.savedToWorkspacePath}
                      </div>
                    )}
                  </div>

                  <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--border-hairline)] pt-4">
                    <button
                      type="button"
                      onClick={() => handleDownload(selectedAsset)}
                      className="btn-base py-1.5 text-[12px]"
                    >
                      <Download size={13} />
                      Descargar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReferenceAssetId(selectedAsset.id);
                        setPrompt(`Edita esta imagen: `);
                      }}
                      className="btn-base py-1.5 text-[12px]"
                    >
                      <Layers size={13} />
                      Usar como base
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveToProject(selectedAsset)}
                      className="btn-base btn-primary py-1.5 text-[12px]"
                    >
                      <FolderPlus size={13} />
                      Guardar en proyecto
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset(selectedAsset)}
                      className="btn-base btn-danger py-1.5 text-[12px]"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            </section>
          ) : (
            <section className="surface-panel flex flex-col items-center justify-center rounded-xl border border-dashed p-12 text-center">
              <ImageIcon size={28} className="mb-3 text-slate-600" />
              <h3 className="text-[15px] font-semibold text-slate-200">
                Galería de imágenes lista
              </h3>
              <p className="mt-1.5 max-w-md text-[13px] text-slate-400">
                Escribe un prompt en el panel izquierdo y genera ilustraciones o prototipos visuales con Pollinations gratuito, Gemini Image o OpenAI.
              </p>
            </section>
          )}

          {assets.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-[13px] font-semibold text-slate-300">
                Historial generado ({assets.length}/{MEDIA_GALLERY_MAX})
              </h3>
              {assets.length >= MEDIA_GALLERY_MAX - 10 && (
                <p className="text-[11.5px] text-amber-300">
                  Galería casi llena: al llegar a {MEDIA_GALLERY_MAX}, cada imagen
                  nueva expulsa la más vieja y borra su archivo del disco. Descarga
                  o guarda en proyecto las que quieras conservar.
                </p>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {assets.map((asset) => {
                  const active = selectedAsset?.id === asset.id;
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => setSelectedAssetId(asset.id)}
                      className={`group overflow-hidden rounded-lg border text-left transition-colors ${
                        active
                          ? 'border-sky-400 ring-1 ring-sky-400/50'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-slate-600'
                      }`}
                    >
                      <div className="aspect-square w-full overflow-hidden bg-slate-950">
                        <AuthMediaImage
                          asset={asset}
                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                        />
                      </div>
                      <div className="p-2">
                        <div className="truncate text-[11.5px] font-medium text-slate-200">
                          {asset.prompt}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-slate-500">
                          {asset.providerName} · {asset.modelId} ·{' '}
                          {originLabel(asset.origin)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
