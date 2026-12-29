// Fase 20 · Multimedia (imágenes) honesta.
// Una sola fuente de modelos de imagen: el catálogo del servidor
// (CURATED_CATALOG_MODELS + descubiertos), el mismo que muestra Modelos.
// Antes MediaTab tenía su lista fija de 7 duplicada y desincronizada, con
// dos Gemini etiquetados «Gratis con key» que el servidor trata como pago.
import type { ModelCatalogEntry } from '../types';

// Debe coincidir con MEDIA_GALLERY_MAX en server/studioStore.ts (test lo fija).
export const MEDIA_GALLERY_MAX = 150;

export interface ImageModelChoice {
  provider: string;
  modelId: string;
  label: string;
  free: boolean;
}

// Solo proveedores con adaptador real de imagen en server/media.ts.
export function hasImageAdapter(providerName: string): boolean {
  const lower = providerName.toLowerCase();
  return (
    lower.includes('pollinations') ||
    lower.includes('gemini') ||
    lower.includes('openai')
  );
}

export function imageChoicesFromCatalog(
  catalog: ModelCatalogEntry[]
): ImageModelChoice[] {
  return catalog
    .filter(
      (entry) =>
        entry.capabilities.includes('image_generation') &&
        !entry.deprecated &&
        hasImageAdapter(entry.providerName)
    )
    .map((entry) => ({
      provider: entry.providerName,
      modelId: entry.id,
      // La etiqueta dice lo mismo que decide el servidor (freeModeAllowed).
      label: `${entry.providerName} · ${entry.displayName} (${
        entry.freeModeAllowed ? 'Gratis' : 'De paga'
      })`,
      free: entry.freeModeAllowed,
    }))
    .sort(
      (a, b) =>
        Number(b.free) - Number(a.free) ||
        a.provider.localeCompare(b.provider) ||
        a.modelId.localeCompare(b.modelId)
    );
}

// Qué respeta de verdad cada adaptador (server/media.ts).
export function seedSupported(providerName: string): boolean {
  return providerName.toLowerCase().includes('pollinations');
}

export function referenceSupported(providerName: string): boolean {
  return providerName.toLowerCase().includes('gemini');
}

export function originLabel(origin?: string): string {
  if (origin === 'chat_global') return 'Chat Global · Diseñador/Creativo';
  if (origin === 'multimedia') return 'Imágenes';
  return 'Origen sin registrar';
}
