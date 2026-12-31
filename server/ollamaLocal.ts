// Fase 50 · Ollama local de verdad.
//
// Hueco real: el local solo entraba como respaldo (Fase 31) si ya había
// respondido antes («verificado»), así que un Ollama recién encendido
// nunca se verificaba y nunca entraba: círculo cerrado. Aquí vive la
// sonda real: GET /api/tags en loopback validado, con latencia medida y
// modelos instalados. Sin claves, sin cuota, sin instalar nada: si no
// responde se declara apagado/no instalado y se sugiere el modelo
// ligero para equipos con poca RAM (7,5 GiB -> qwen2.5-coder:3b).

import { validateLocalProviderUrl } from './localProviderPolicy.ts';

export const RECOMMENDED_OLLAMA_MODEL = 'qwen2.5-coder:3b';
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434/api/chat';
export const OLLAMA_PROBE_CACHE_TTL_MS = 10_000;

export type OllamaLocalState = 'listo' | 'sin_modelos' | 'apagado' | 'url_invalida';

export interface OllamaInstalledModel {
  name: string;
  sizeBytes?: number;
}

export interface OllamaLocalStatus {
  state: OllamaLocalState;
  reachable: boolean;
  /** Tiempo real de la sonda, siempre presente. */
  latencyMs: number;
  models: OllamaInstalledModel[];
  /** Modelo que MINATO usaría como respaldo, si hay alguno instalado. */
  fallbackModel: string | null;
  recommendedModel: string;
  messageEs: string;
  checkedAt: number;
  cached?: boolean;
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; signal: AbortSignal }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const cache = new Map<string, OllamaLocalStatus>();

export function clearOllamaProbeCache(): void {
  cache.clear();
}

/**
 * Modelo de respaldo: el configurado si está instalado; si no, el
 * recomendado ligero si está; si no, el más pequeño instalado (cuida
 * la RAM). Nunca inventa un modelo que no esté en /api/tags.
 */
export function pickOllamaFallbackModel(
  models: OllamaInstalledModel[],
  configuredModel?: string
): string | null {
  const names = (models || []).map((m) => m.name).filter(Boolean);
  if (names.length === 0) return null;
  const configured = String(configuredModel || '').trim();
  if (configured && names.includes(configured)) return configured;
  if (names.includes(RECOMMENDED_OLLAMA_MODEL)) return RECOMMENDED_OLLAMA_MODEL;
  const bySize = [...models]
    .filter((m) => m.name)
    .sort((a, b) => (a.sizeBytes ?? Number.MAX_SAFE_INTEGER) - (b.sizeBytes ?? Number.MAX_SAFE_INTEGER));
  return bySize[0]?.name || names[0];
}

export async function probeOllamaLocal(
  rawUrl: string = DEFAULT_OLLAMA_URL,
  options: {
    configuredModel?: string;
    timeoutMs?: number;
    fetchFn?: FetchFn;
    now?: () => number;
  } = {}
): Promise<OllamaLocalStatus> {
  const now = options.now || Date.now;
  const started = now();
  let tagsUrl: string;
  try {
    const validated = validateLocalProviderUrl(rawUrl || DEFAULT_OLLAMA_URL, 'ollama');
    tagsUrl = `${new URL(validated).origin}/api/tags`;
  } catch (err: unknown) {
    return {
      state: 'url_invalida',
      reachable: false,
      latencyMs: Math.max(0, now() - started),
      models: [],
      fallbackModel: null,
      recommendedModel: RECOMMENDED_OLLAMA_MODEL,
      messageEs: `URL de Ollama no válida: ${err instanceof Error ? err.message : String(err)}`,
      checkedAt: now(),
    };
  }

  const cacheKey = `${tagsUrl}::${String(options.configuredModel || '').trim()}`;
  const hit = cache.get(cacheKey);
  if (!options.fetchFn && hit && now() - hit.checkedAt < OLLAMA_PROBE_CACHE_TTL_MS) {
    return { ...hit, cached: true };
  }

  const fetchFn: FetchFn =
    options.fetchFn || ((url, init) => fetch(url, init) as ReturnType<FetchFn>);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 1_500);
  let status: OllamaLocalStatus;
  try {
    const res = await fetchFn(tagsUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, now() - started);
    if (!res.ok) {
      status = {
        state: 'apagado',
        reachable: false,
        latencyMs,
        models: [],
        fallbackModel: null,
        recommendedModel: RECOMMENDED_OLLAMA_MODEL,
        messageEs: `Ollama respondió HTTP ${res.status} en ${(latencyMs / 1000).toFixed(1)}s: no se usa como respaldo hasta que responda bien.`,
        checkedAt: now(),
      };
    } else {
      const body = (await res.json().catch(() => ({}))) as {
        models?: Array<{ name?: unknown; size?: unknown }>;
      };
      const models: OllamaInstalledModel[] = (Array.isArray(body.models) ? body.models : [])
        .map((m) => ({
          name: String(m?.name || '').trim(),
          ...(typeof m?.size === 'number' && Number.isFinite(m.size) ? { sizeBytes: m.size } : {}),
        }))
        .filter((m) => m.name);
      const fallbackModel = pickOllamaFallbackModel(models, options.configuredModel);
      status =
        models.length === 0
          ? {
              state: 'sin_modelos',
              reachable: true,
              latencyMs,
              models,
              fallbackModel: null,
              recommendedModel: RECOMMENDED_OLLAMA_MODEL,
              messageEs: `Ollama está encendido (${(latencyMs / 1000).toFixed(1)}s) pero sin modelos instalados. Para tu equipo (7,5 GiB de RAM) el ligero sugerido es ${RECOMMENDED_OLLAMA_MODEL}; MINATO no lo descarga solo.`,
              checkedAt: now(),
            }
          : {
              state: 'listo',
              reachable: true,
              latencyMs,
              models,
              fallbackModel,
              recommendedModel: RECOMMENDED_OLLAMA_MODEL,
              messageEs: `Ollama listo en tu máquina (${(latencyMs / 1000).toFixed(1)}s): ${models.length} modelo(s) instalado(s), respaldo ${fallbackModel} sin gastar claves.`,
              checkedAt: now(),
            };
    }
  } catch {
    const latencyMs = Math.max(0, now() - started);
    status = {
      state: 'apagado',
      reachable: false,
      latencyMs,
      models: [],
      fallbackModel: null,
      recommendedModel: RECOMMENDED_OLLAMA_MODEL,
      messageEs: `Ollama no está encendido o no está instalado en tu máquina (sin respuesta tras ${(latencyMs / 1000).toFixed(1)}s). No es un problema de clave ni de saldo; MINATO no lo instala solo. Si lo instalas, el modelo ligero sugerido para 7,5 GiB de RAM es ${RECOMMENDED_OLLAMA_MODEL}.`,
      checkedAt: now(),
    };
  } finally {
    clearTimeout(timer);
  }
  if (!options.fetchFn) cache.set(cacheKey, status);
  return status;
}
