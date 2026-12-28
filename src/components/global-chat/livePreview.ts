import { apiFetch, readJsonResponse } from '../../utils/http';
import React from 'react';
import type { EngineeringRunExtension } from '../../types';

export interface LoadInlineLivePreviewDeps {
  resolvedRunProjectPath: string;
  setInlinePreviewOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setInlinePreviewLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setInlinePreviewError: React.Dispatch<React.SetStateAction<string>>;
  setInlinePreviewRuntimeErrors: React.Dispatch<React.SetStateAction<{ id: string; kind: "error" | "warn"; message: string; detail?: string | undefined; }[]>>;
  effectiveEngineering: EngineeringRunExtension | null;
  setInlinePreviewUrl: React.Dispatch<React.SetStateAction<string>>;
  inlinePreviewNonceRef: React.RefObject<string>;
}

export function createLoadInlineLivePreview(deps: LoadInlineLivePreviewDeps) {
  const { resolvedRunProjectPath, setInlinePreviewOpen, setInlinePreviewLoading, setInlinePreviewError, setInlinePreviewRuntimeErrors, effectiveEngineering, setInlinePreviewUrl, inlinePreviewNonceRef } = deps;
  const loadInlineLivePreview =
    async (
      explicitProjectPath?: string,
      explicitEntry?: string,
      openDrawer = true
    ) => {
      const targetProj = explicitProjectPath || resolvedRunProjectPath;
      if (!targetProj) return;
      if (openDrawer) setInlinePreviewOpen(true);
      setInlinePreviewLoading(true);
      setInlinePreviewError('');
      setInlinePreviewRuntimeErrors([]);
      try {
        const valRes = await apiFetch('/api/live-studio/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectPath: targetProj }),
        });
        const valData = await readJsonResponse<{
          ok?: boolean;
          runtime?: { hasIndexHtml?: boolean; previewEntry?: string; projectType?: string };
          esbuildBundleOk?: boolean | null;
          esbuildBundleError?: string;
        }>(valRes, 'No se pudo validar el proyecto para vista previa.');
        const entryToUse =
          explicitEntry ||
          valData.runtime?.previewEntry ||
          effectiveEngineering?.validationSummary?.previewEntry ||
          '';
        if (!entryToUse) {
          setInlinePreviewUrl('');
          if (openDrawer) {
            setInlinePreviewError(
              valData.runtime?.projectType === 'node' || valData.runtime?.projectType === 'python'
                ? 'Proyecto backend/CLI validado sin entrypoint HTML visual.'
                : 'No se encontró index.html en el proyecto generado.'
            );
          }
          return;
        }
        if (valData.esbuildBundleOk === false && valData.esbuildBundleError) {
          setInlinePreviewError(valData.esbuildBundleError);
        }
        // Fase 14.2: la preview integrada usa el mismo backend aislado de
        // Live Studio. Antes solo pedía el token y el frontend mostraba
        // «Error al conectar con la API REST» porque nadie lo levantaba.
        // Si el proyecto tiene backend, se arranca (o se reutiliza el que
        // ya corre) antes de cargar la preview; si no arranca, se muestra
        // el error exacto en vez de un error de red falso.
        try {
          const archRes = await apiFetch(
            `/api/live-studio/architecture?projectPath=${encodeURIComponent(targetProj)}`
          );
          const archData = await readJsonResponse<{
            architecture?: { hasBackendEntry?: boolean; backendCandidate?: unknown };
            backend?: { state?: string; error?: string };
          }>(archRes, 'No se pudo analizar la arquitectura del proyecto.');
          if (archData.architecture?.hasBackendEntry && archData.backend?.state !== 'running') {
            const startRes = await apiFetch('/api/live-studio/backend/start', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ projectPath: targetProj }),
            });
            const startData = (await startRes.json().catch(() => ({}))) as {
              backend?: { state?: string; error?: string };
              error?: string;
            };
            if (startData.backend?.state !== 'running') {
              const exact =
                startData.backend?.error ||
                startData.error ||
                'El backend del proyecto no arrancó.';
              // Fase 14.4: el servidor ya devuelve la causa útil con
              // archivo:línea y la acción según la causa (módulo faltante,
              // __dirname en ESM, puerto en uso…). No se añade una
              // sugerencia genérica de instalar dependencias.
              setInlinePreviewError(
                `Backend no disponible para la vista previa: ${exact}`
              );
            }
          }
        } catch {
          // Sin análisis de arquitectura se sigue con la preview frontend;
          // el token y el puente siguen siendo la ruta de siempre.
        }
        const tokRes = await apiFetch('/api/live-studio/preview-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectPath: targetProj, entry: entryToUse }),
        });
        const tokData = await readJsonResponse<{
          previewUrl?: string;
          bridgeNonce?: string;
        }>(tokRes, 'No se pudo generar token de vista previa.');
        if (tokData.previewUrl) {
          inlinePreviewNonceRef.current = tokData.bridgeNonce || '';
          const sep = tokData.previewUrl.includes('?') ? '&' : '?';
          setInlinePreviewUrl(`${tokData.previewUrl}${sep}v=${Date.now()}`);
          setInlinePreviewOpen(true);
        }
      } catch (err: unknown) {
        setInlinePreviewError(err instanceof Error ? err.message : String(err));
      } finally {
        setInlinePreviewLoading(false);
      }
    };
  return loadInlineLivePreview;
}
