/**
 * Fase 29 · Configuración (módulo 17 de 17): ajustes ÚNICOS compartidos
 * por servidor, pantalla y pruebas. Antes los valores por defecto
 * divergían (concurrencia 12 en servidor vs 6 en cliente, timeout
 * 110 vs 90, llamadas 120 vs 24) y varios ajustes se guardaban sin que
 * nadie los consultara. Aquí vive la única fuente de verdad:
 *
 * - Valores por defecto y rangos de cada ajuste.
 * - Límite de llamadas HONESTO: no es un techo duro de tokens (nunca lo
 *   fue); el efectivo es max(configurado, agentes × rondas + 16) y cada
 *   agente reclutado o de reparación suma +2. En modo UNLIMITED no hay
 *   límite de llamadas (Infinity): UNLIMITED manda, sin tope interno.
 * - Exportar/importar ajustes SIN secretos: lista blanca de campos;
 *   cualquier clave/token/contraseña en el archivo se omite y se declara.
 * - Tema, idioma y notificaciones reales (aplicados, no decorativos).
 */

export type StudioTheme = 'oscuro' | 'neon' | 'contraste';
export type StudioLanguage = 'es' | 'en';
export type ResearchModeDefault = 'auto' | 'off' | 'web' | 'deep' | 'repos';

export interface StudioSettingsCore {
  freeModeOnly: boolean;
  defaultMaxRounds: number;
  defaultMaxConcurrentAgents: number;
  defaultAgentTimeoutSec: number;
  maxCallsPerRun: number;
  favoriteModels?: string[];
  researchModeDefault?: ResearchModeDefault;
  autoSaveEnabled?: boolean;
  autoSaveDelayMs?: number;
  theme?: StudioTheme;
  language?: StudioLanguage;
  notificationsEnabled?: boolean;
  lastActiveProjectId?: string;
  lastActiveProjectPath?: string;
}

/** Concurrencia prudente para cuotas gratis (antes 12 en servidor). */
export const PRUDENT_CONCURRENT_AGENTS = 4;

export const DEFAULT_STUDIO_SETTINGS_CORE: Required<
  Omit<StudioSettingsCore, 'lastActiveProjectId' | 'lastActiveProjectPath'>
> = {
  freeModeOnly: true,
  defaultMaxRounds: 2,
  defaultMaxConcurrentAgents: PRUDENT_CONCURRENT_AGENTS,
  defaultAgentTimeoutSec: 110,
  maxCallsPerRun: 120,
  favoriteModels: [],
  researchModeDefault: 'auto',
  autoSaveEnabled: true,
  autoSaveDelayMs: 1200,
  theme: 'oscuro',
  language: 'es',
  notificationsEnabled: false,
};

/** Rangos [min, max] de los ajustes numéricos; una sola fuente. */
export const STUDIO_SETTINGS_RANGES = {
  defaultMaxRounds: [1, 5],
  defaultMaxConcurrentAgents: [1, 32],
  defaultAgentTimeoutSec: [15, 180],
  maxCallsPerRun: [2, 250],
  autoSaveDelayMs: [1000, 30000],
} as const;

export const STUDIO_THEMES: StudioTheme[] = ['oscuro', 'neon', 'contraste'];
export const STUDIO_LANGUAGES: StudioLanguage[] = ['es', 'en'];
export const RESEARCH_MODES: ResearchModeDefault[] = [
  'auto',
  'off',
  'web',
  'deep',
  'repos',
];

function clampNum(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Math.max(min, Math.min(max, Math.round(Number.isFinite(n) ? n : fallback)));
}

/** Normaliza ajustes crudos a valores válidos dentro de rango. */
export function clampStudioSettings<T extends StudioSettingsCore>(raw: T): T {
  const d = DEFAULT_STUDIO_SETTINGS_CORE;
  const r = STUDIO_SETTINGS_RANGES;
  return {
    ...raw,
    freeModeOnly:
      typeof raw.freeModeOnly === 'boolean' ? raw.freeModeOnly : d.freeModeOnly,
    defaultMaxRounds: clampNum(
      raw.defaultMaxRounds,
      d.defaultMaxRounds,
      r.defaultMaxRounds[0],
      r.defaultMaxRounds[1]
    ),
    defaultMaxConcurrentAgents: clampNum(
      raw.defaultMaxConcurrentAgents,
      d.defaultMaxConcurrentAgents,
      r.defaultMaxConcurrentAgents[0],
      r.defaultMaxConcurrentAgents[1]
    ),
    defaultAgentTimeoutSec: clampNum(
      raw.defaultAgentTimeoutSec,
      d.defaultAgentTimeoutSec,
      r.defaultAgentTimeoutSec[0],
      r.defaultAgentTimeoutSec[1]
    ),
    maxCallsPerRun: clampNum(
      raw.maxCallsPerRun,
      d.maxCallsPerRun,
      r.maxCallsPerRun[0],
      r.maxCallsPerRun[1]
    ),
    autoSaveEnabled:
      typeof raw.autoSaveEnabled === 'boolean' ? raw.autoSaveEnabled : d.autoSaveEnabled,
    autoSaveDelayMs: clampNum(
      raw.autoSaveDelayMs,
      d.autoSaveDelayMs,
      r.autoSaveDelayMs[0],
      r.autoSaveDelayMs[1]
    ),
    researchModeDefault: RESEARCH_MODES.includes(
      raw.researchModeDefault as ResearchModeDefault
    )
      ? raw.researchModeDefault
      : d.researchModeDefault,
    theme: STUDIO_THEMES.includes(raw.theme as StudioTheme) ? raw.theme : d.theme,
    language: STUDIO_LANGUAGES.includes(raw.language as StudioLanguage)
      ? raw.language
      : d.language,
    notificationsEnabled:
      typeof raw.notificationsEnabled === 'boolean'
        ? raw.notificationsEnabled
        : d.notificationsEnabled,
    favoriteModels: Array.isArray(raw.favoriteModels)
      ? Array.from(
          new Set(raw.favoriteModels.map((m) => String(m).trim()).filter(Boolean))
        ).slice(0, 100)
      : [],
  };
}

/**
 * Llamadas efectivas de una corrida. NO es un techo de tokens: es el
 * presupuesto de llamadas al modelo. Fórmula real del orquestador:
 * max(configurado, agentes × rondas + 16); cada reclutado/reparación
 * suma +2 durante la corrida (ver `recruitedCallBonus`). En UNLIMITED
 * no hay límite: devuelve Infinity y la pantalla lo declara.
 */
export function effectiveMaxCalls(input: {
  configured: number;
  agents: number;
  rounds: number;
  unlimited?: boolean;
}): number {
  if (input.unlimited) return Number.POSITIVE_INFINITY;
  const configured = clampNum(
    input.configured,
    DEFAULT_STUDIO_SETTINGS_CORE.maxCallsPerRun,
    STUDIO_SETTINGS_RANGES.maxCallsPerRun[0],
    STUDIO_SETTINGS_RANGES.maxCallsPerRun[1]
  );
  const agents = Math.max(0, Math.round(input.agents) || 0);
  const rounds = Math.max(1, Math.round(input.rounds) || 1);
  return Math.max(configured, agents * rounds + 16);
}

/** Cada agente reclutado o de reparación suma +2 llamadas al efectivo. */
export const RECRUITED_CALL_BONUS = 2;

export function effectiveMaxCallsLabel(input: {
  configured: number;
  agents: number;
  rounds: number;
  unlimited?: boolean;
}): string {
  if (input.unlimited) {
    return 'UNLIMITED: sin límite de llamadas ni de tokens (solo anti-bucle y cuotas reales del proveedor).';
  }
  const effective = effectiveMaxCalls(input);
  return (
    `Efectivo con ${input.agents} agente(s) × ${input.rounds} ronda(s): ${effective} llamadas ` +
    `(máx. entre lo configurado (${input.configured}) y agentes × rondas + 16; ` +
    `cada agente reclutado o de reparación suma +${RECRUITED_CALL_BONUS}). ` +
    'No es un techo de tokens.'
  );
}

/** Campos exportables: lista blanca. Nada de claves ni tokens, jamás. */
export const EXPORTABLE_SETTINGS_KEYS = [
  'freeModeOnly',
  'defaultMaxRounds',
  'defaultMaxConcurrentAgents',
  'defaultAgentTimeoutSec',
  'maxCallsPerRun',
  'favoriteModels',
  'researchModeDefault',
  'autoSaveEnabled',
  'autoSaveDelayMs',
  'theme',
  'language',
  'notificationsEnabled',
] as const;

export type ExportableSettingsKey = (typeof EXPORTABLE_SETTINGS_KEYS)[number];

const SECRET_KEY_PATTERN =
  /key|token|secret|password|passwd|credential|authorization|api[_-]?key/i;

export interface SettingsExport {
  app: 'minato-ia-studio';
  kind: 'studio-settings';
  version: 1;
  exportedAt: string;
  settings: Partial<Record<ExportableSettingsKey, unknown>>;
  note: string;
}

/** Exporta solo la lista blanca; nunca claves, tokens ni rutas locales. */
export function buildSettingsExport(
  settings: StudioSettingsCore,
  exportedAt = new Date().toISOString()
): SettingsExport {
  const clean = clampStudioSettings({ ...settings });
  const out: Partial<Record<ExportableSettingsKey, unknown>> = {};
  for (const key of EXPORTABLE_SETTINGS_KEYS) {
    out[key] = clean[key];
  }
  return {
    app: 'minato-ia-studio',
    kind: 'studio-settings',
    version: 1,
    exportedAt,
    settings: out,
    note: 'Sin claves, tokens ni contraseñas: solo ajustes. Impórtalo en Configuración.',
  };
}

export interface SettingsImportResult {
  ok: boolean;
  error?: string;
  /** Parche listo para aplicar (ya validado y dentro de rango). */
  patch: Partial<StudioSettingsCore>;
  applied: string[];
  omitted: string[];
}

/**
 * Valida un archivo de ajustes importado. Aplica solo la lista blanca
 * con tipos correctos; todo lo demás (secretos, campos desconocidos,
 * tipos inválidos) se omite y se declara por nombre, sin mostrar valores.
 */
export function parseSettingsImport(raw: unknown): SettingsImportResult {
  const empty: SettingsImportResult = { ok: false, patch: {}, applied: [], omitted: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...empty, error: 'El archivo no es un JSON de ajustes válido.' };
  }
  const record = raw as Record<string, unknown>;
  const source =
    record.settings && typeof record.settings === 'object' && !Array.isArray(record.settings)
      ? (record.settings as Record<string, unknown>)
      : record;
  if (record.kind !== undefined && record.kind !== 'studio-settings') {
    return { ...empty, error: 'Este archivo no es una exportación de ajustes de MINATO.' };
  }

  const patch: Partial<StudioSettingsCore> = {};
  const applied: string[] = [];
  const omitted: string[] = [];
  const boolKeys = ['freeModeOnly', 'autoSaveEnabled', 'notificationsEnabled'] as const;
  const numKeys = Object.keys(STUDIO_SETTINGS_RANGES) as Array<
    keyof typeof STUDIO_SETTINGS_RANGES
  >;

  for (const [key, value] of Object.entries(source)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      omitted.push(`${key} (secreto, nunca se importa)`);
      continue;
    }
    if (!(EXPORTABLE_SETTINGS_KEYS as readonly string[]).includes(key)) {
      omitted.push(`${key} (campo desconocido)`);
      continue;
    }
    if ((boolKeys as readonly string[]).includes(key)) {
      if (typeof value === 'boolean') {
        (patch as Record<string, unknown>)[key] = value;
        applied.push(key);
      } else {
        omitted.push(`${key} (debe ser sí/no)`);
      }
      continue;
    }
    if ((numKeys as string[]).includes(key)) {
      const [min, max] = STUDIO_SETTINGS_RANGES[key as keyof typeof STUDIO_SETTINGS_RANGES];
      if (typeof value === 'number' && Number.isFinite(value)) {
        const clamped = clampNum(value, min, min, max);
        (patch as Record<string, unknown>)[key] = clamped;
        applied.push(clamped !== Math.round(value) ? `${key} (ajustado a ${clamped})` : key);
      } else {
        omitted.push(`${key} (debe ser un número)`);
      }
      continue;
    }
    if (key === 'favoriteModels') {
      if (Array.isArray(value)) {
        patch.favoriteModels = Array.from(
          new Set(value.map((m) => String(m).trim()).filter(Boolean))
        ).slice(0, 100);
        applied.push(key);
      } else {
        omitted.push(`${key} (debe ser una lista)`);
      }
      continue;
    }
    if (key === 'researchModeDefault') {
      if (RESEARCH_MODES.includes(value as ResearchModeDefault)) {
        patch.researchModeDefault = value as ResearchModeDefault;
        applied.push(key);
      } else {
        omitted.push(`${key} (valor no válido)`);
      }
      continue;
    }
    if (key === 'theme') {
      if (STUDIO_THEMES.includes(value as StudioTheme)) {
        patch.theme = value as StudioTheme;
        applied.push(key);
      } else {
        omitted.push(`${key} (valor no válido)`);
      }
      continue;
    }
    if (key === 'language') {
      if (STUDIO_LANGUAGES.includes(value as StudioLanguage)) {
        patch.language = value as StudioLanguage;
        applied.push(key);
      } else {
        omitted.push(`${key} (valor no válido)`);
      }
      continue;
    }
    omitted.push(`${key} (no importable)`);
  }

  if (applied.length === 0) {
    return {
      ok: false,
      error: 'No se encontró ningún ajuste válido para importar.',
      patch: {},
      applied,
      omitted,
    };
  }
  return { ok: true, patch, applied, omitted };
}

/**
 * Parche de restablecimiento: valores por defecto SIN tocar favoritos
 * ni proyecto activo (se declara en pantalla antes de confirmar).
 */
export function resetSettingsPatch(): Partial<StudioSettingsCore> {
  const d = DEFAULT_STUDIO_SETTINGS_CORE;
  return {
    freeModeOnly: d.freeModeOnly,
    defaultMaxRounds: d.defaultMaxRounds,
    defaultMaxConcurrentAgents: d.defaultMaxConcurrentAgents,
    defaultAgentTimeoutSec: d.defaultAgentTimeoutSec,
    maxCallsPerRun: d.maxCallsPerRun,
    researchModeDefault: d.researchModeDefault,
    autoSaveEnabled: d.autoSaveEnabled,
    autoSaveDelayMs: d.autoSaveDelayMs,
    theme: d.theme,
    language: d.language,
    notificationsEnabled: d.notificationsEnabled,
  };
}

/** Textos clave de Configuración en el idioma elegido. */
export const SETTINGS_TEXTS = {
  es: {
    title: 'Configuración de MINATO Beta',
    save: 'Guardar ajustes',
    saving: 'Guardando...',
    appearance: 'Apariencia, idioma y notificaciones',
    exportImport: 'Exportar, importar y restablecer ajustes',
  },
  en: {
    title: 'MINATO Beta Settings',
    save: 'Save settings',
    saving: 'Saving...',
    appearance: 'Appearance, language and notifications',
    exportImport: 'Export, import and reset settings',
  },
} as const;

export function settingsTexts(language: StudioLanguage | undefined) {
  return SETTINGS_TEXTS[language === 'en' ? 'en' : 'es'];
}

/** ¿Toca notificar? Solo si está activado, hay permiso y la pestaña no se ve. */
export function shouldNotify(input: {
  enabled: boolean | undefined;
  permission: string | undefined;
  documentHidden: boolean;
}): boolean {
  return Boolean(input.enabled) && input.permission === 'granted' && input.documentHidden;
}
