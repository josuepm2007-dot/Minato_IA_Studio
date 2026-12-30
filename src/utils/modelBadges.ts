// Fase 19 · Una sola verdad visual de modelos, compartida por Proveedores
// y Modelos: clase paga/gratis/desconocido (Fase 18) + velocidad real
// (Fase 14.9) con colores neón pedidos por Josué. Sin dato = honesto:
// desconocido se trata como paga; velocidad sin medir no se inventa.

export type ModelPricingClass = 'local' | 'gratis' | 'paga' | 'desconocido' | 'invalido';
export type ModelSpeedLabel = 'rapido' | 'regular' | 'lento' | 'sin_medir';

export const PRICING_OVERRIDES_KEY = 'minato-model-pricing-overrides';
export const SPEED_OVERRIDES_KEY = 'minato-model-speed-overrides';

/**
 * Fase 26.1 · ¿Es un proveedor local? Ollama, LM Studio o cualquier
 * endpoint loopback/LAN (192.168.x, 10.x, 172.16-31.x, *.local).
 * Pollinations sin clave NO es local: es nube gratuita.
 */
export function isLocalProvider(input: {
  name?: string;
  type?: string;
  url?: string;
  isLocal?: boolean;
}): boolean {
  if (input.isLocal) return true;
  const type = String(input.type || '').trim().toLowerCase();
  if (type === 'ollama' || type === 'lm_studio') return true;
  const name = String(input.name || '').trim().toLowerCase();
  if (/pollinations/.test(name)) return false;
  if (/^ollama\b/.test(name) || /lm[\s_-]?studio/.test(name)) return true;
  try {
    const host = new URL(String(input.url || '').trim()).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) return true;
    const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || a === 127;
    }
  } catch { /* sin URL valida: no es local por endpoint */ }
  return false;
}

export function classifyPricing(input: {
  modelId?: string;
  tier?: string;
  freeModeAllowed?: boolean;
  manualOverride?: 'gratis' | 'paga' | 'invalido' | 'local' | null;
  /** Fase 26.1: local manda sobre precio/clave; nunca paga ni desconocido. */
  isLocal?: boolean;
}): ModelPricingClass {
  // Un local solo sale de su apartado si Josue lo marca Invalido a mano.
  if (input.isLocal) return input.manualOverride === 'invalido' ? 'invalido' : 'local';
  if (input.manualOverride && input.manualOverride !== 'local') return input.manualOverride;
  const id = String(input.modelId || '').toLowerCase();
  if (id.endsWith(':free') || id.endsWith('/free') || id.includes(':free-')) return 'gratis';
  if (id.endsWith('.paid') || id.endsWith(':paid') || id.includes('-paid')) return 'paga';
  if (input.tier === 'paid') return 'paga';
  if (input.tier === 'free' || input.tier === 'free_keyless' || input.freeModeAllowed) return 'gratis';
  return 'desconocido';
}

/** Fase 19.1 · Umbrales de Josué: 1-4s Rápido, >4 hasta 8s Regular,
 * >8s Lento. Solo etiqueta visible; el router 14.9 conserva 15/30s. */
export const SPEED_FAST_MAX_MS = 4_000;
export const SPEED_REGULAR_MAX_MS = 8_000;
export function classifySpeed(input: {
  avgLatencyMs?: number;
  /** Fase 19.4: última medición buena; manda sobre el promedio. */
  lastLatencyMs?: number;
  samples?: number;
  manualOverride?: ModelSpeedLabel | null;
}): ModelSpeedLabel {
  // Fase 19.3/19.4: la medición real manda (la última, no el promedio);
  // el manual solo aplica sin medición.
  const last = Number(input.lastLatencyMs || 0);
  const avg = last > 0 ? last : Number(input.avgLatencyMs || 0);
  const samples = last > 0 ? Math.max(1, Number(input.samples || 0)) : Number(input.samples || 0);
  if (!avg || samples <= 0) {
    return input.manualOverride && input.manualOverride !== 'sin_medir' ? input.manualOverride : 'sin_medir';
  }
  if (avg <= SPEED_FAST_MAX_MS) return 'rapido';
  if (avg <= SPEED_REGULAR_MAX_MS) return 'regular';
  return 'lento';
}

export const PRICING_META: Record<ModelPricingClass, { label: string; badge: string; dot: string; header: string }> = {
  local: {
    label: 'Locales · gratis en tu máquina',
    badge: 'border-teal-300/70 bg-teal-400/15 text-teal-200 shadow-[0_0_8px_rgba(45,212,191,0.45)]',
    dot: 'bg-teal-300 shadow-[0_0_8px_rgba(45,212,191,0.9)]',
    header: 'text-teal-200',
  },
  gratis: {
    label: 'Gratis',
    badge: 'border-emerald-400/70 bg-emerald-400/15 text-emerald-300 shadow-[0_0_8px_rgba(52,255,160,0.45)]',
    dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,255,160,0.9)]',
    header: 'text-emerald-300',
  },
  desconocido: {
    label: 'Desconocido (se trata como de paga)',
    badge: 'border-orange-400/70 bg-orange-400/15 text-orange-300 shadow-[0_0_8px_rgba(255,150,40,0.45)]',
    dot: 'bg-orange-400 shadow-[0_0_8px_rgba(255,150,40,0.9)]',
    header: 'text-orange-300',
  },
  invalido: {
    label: 'Inválido (fuera del automático)',
    badge: 'border-purple-400/70 bg-purple-500/20 text-purple-200 line-through shadow-[0_0_8px_rgba(192,132,252,0.5)]',
    dot: 'bg-purple-400 shadow-[0_0_8px_rgba(192,132,252,0.9)]',
    header: 'text-purple-300',
  },
  paga: {
    label: 'De paga (no se usa en automático sin tu autorización)',
    badge: 'border-rose-500/70 bg-rose-500/15 text-rose-300 shadow-[0_0_8px_rgba(255,45,85,0.45)]',
    dot: 'bg-rose-500 shadow-[0_0_8px_rgba(255,45,85,0.9)]',
    header: 'text-rose-300',
  },
};

/** Velocidad: 3 colores distintos entre sí y de los de clase. */
export const SPEED_META: Record<ModelSpeedLabel, { label: string; badge: string }> = {
  rapido: { label: 'Rápido', badge: 'border-cyan-400/70 bg-cyan-400/15 text-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.45)]' },
  regular: { label: 'Regular', badge: 'border-violet-400/70 bg-violet-400/15 text-violet-300 shadow-[0_0_8px_rgba(167,139,250,0.45)]' },
  lento: { label: 'Lento', badge: 'border-fuchsia-500/70 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_8px_rgba(217,70,239,0.45)]' },
  sin_medir: { label: 'Sin medir', badge: 'border-slate-600 bg-slate-800/70 text-slate-400' },
};

export function readOverrides<T extends string>(key: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}');
  } catch {
    return {};
  }
}

/** Fase 19.3: clave única proveedor::modelo, siempre con trim. */
export function modelKey(provider: string, model: string): string {
  return `${String(provider || '').trim()}::${String(model || '').trim()}`;
}

export function writeOverride(key: string, provider: string, model: string, value: string | null): void {
  const all = readOverrides(key);
  const k = modelKey(provider, model);
  if (value) all[k] = value;
  else delete all[k];
  localStorage.setItem(key, JSON.stringify(all));
}

/** Fase 19.2 · Nunca etiqueta sin segundos: con medición siempre
 * «Rápido · X.Xs»; override sin medición «Rápido (manual)»; fallo del
 * último intento «Falló · X.Xs»; sin nada «Sin medir». */
export function speedBadge(input: {
  avgLatencyMs?: number;
  lastLatencyMs?: number;
  samples?: number;
  manualOverride?: ModelSpeedLabel | null;
  lastTestFailedMs?: number | null;
}): { label: string; badge: string } {
  const last = Number(input.lastLatencyMs || 0);
  const avg = last > 0 ? last : Number(input.avgLatencyMs || 0);
  const samples = last > 0 ? Math.max(1, Number(input.samples || 0)) : Number(input.samples || 0);
  const measured = avg > 0 && samples > 0;
  if (input.lastTestFailedMs != null && input.lastTestFailedMs >= 0) {
    return {
      label: `Falló · ${(input.lastTestFailedMs / 1000).toFixed(1)}s`,
      badge: 'border-rose-500/70 bg-rose-500/15 text-rose-300 shadow-[0_0_8px_rgba(255,45,85,0.45)]',
    };
  }
  // Fase 19.3: con medición manda la medición, sin «(manual)».
  if (!measured) {
    const manual = input.manualOverride && input.manualOverride !== 'sin_medir' ? input.manualOverride : null;
    if (manual) return { label: `${SPEED_META[manual].label} (manual)`, badge: SPEED_META[manual].badge };
    return { label: 'Sin medir', badge: SPEED_META.sin_medir.badge };
  }
  const label = classifySpeed({ avgLatencyMs: input.avgLatencyMs, lastLatencyMs: input.lastLatencyMs, samples });
  return { label: `${SPEED_META[label].label} · ${(avg / 1000).toFixed(1)}s`, badge: SPEED_META[label].badge };
}
