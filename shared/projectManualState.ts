// Fase 34 · Estados de proyecto: estado manual que marca Josué por proyecto,
// aparte del status del sistema (que mueve el orquestador). Fuente única
// para servidor, pantalla y pruebas: valores, etiquetas y colores.
export const PROJECT_MANUAL_STATES = [
  'iniciado',
  'semi_terminado',
  'falta',
  'con_errores',
  'terminado',
  'por_mejorar',
] as const;

export type ProjectManualState = (typeof PROJECT_MANUAL_STATES)[number];

export interface ProjectManualStateInfo {
  value: ProjectManualState;
  label: string;
  colorName: string;
  badgeClassName: string;
  dotClassName: string;
}

export const PROJECT_MANUAL_STATE_INFO: ProjectManualStateInfo[] = [
  {
    value: 'iniciado',
    label: 'Iniciado',
    colorName: 'azul',
    badgeClassName: 'border-blue-400/50 bg-blue-500/15 text-blue-200',
    dotClassName: 'bg-blue-400',
  },
  {
    value: 'semi_terminado',
    label: 'Semi terminado',
    colorName: 'cian',
    badgeClassName: 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200',
    dotClassName: 'bg-cyan-400',
  },
  {
    value: 'falta',
    label: 'Falta',
    colorName: 'ámbar',
    badgeClassName: 'border-amber-400/50 bg-amber-500/15 text-amber-200',
    dotClassName: 'bg-amber-400',
  },
  {
    value: 'con_errores',
    label: 'Con errores',
    colorName: 'rojo',
    badgeClassName: 'border-rose-400/50 bg-rose-500/15 text-rose-200',
    dotClassName: 'bg-rose-400',
  },
  {
    value: 'terminado',
    label: 'Terminado',
    colorName: 'verde',
    badgeClassName: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200',
    dotClassName: 'bg-emerald-400',
  },
  {
    value: 'por_mejorar',
    label: 'Por mejorar',
    colorName: 'violeta',
    badgeClassName: 'border-violet-400/50 bg-violet-500/15 text-violet-200',
    dotClassName: 'bg-violet-400',
  },
];

export const PROJECT_MANUAL_STATE_NONE_LABEL = 'Sin estado';
export const PROJECT_MANUAL_STATE_NONE_BADGE_CLASS =
  'border-slate-400/40 bg-slate-500/10 text-slate-300';

/** Solo acepta los seis valores; cualquier otra cosa es «sin estado» (null). */
export function normalizeProjectManualState(
  value: unknown
): ProjectManualState | null {
  return (PROJECT_MANUAL_STATES as readonly string[]).includes(value as string)
    ? (value as ProjectManualState)
    : null;
}

export function projectManualStateInfo(
  value: unknown
): ProjectManualStateInfo | null {
  const normalized = normalizeProjectManualState(value);
  if (!normalized) return null;
  return PROJECT_MANUAL_STATE_INFO.find((info) => info.value === normalized) ?? null;
}

/** Conteos por estado manual, incluido «sin estado»; suman el total. */
export function countProjectManualStates(
  projects: Array<{ manualState?: unknown }>
): Record<ProjectManualState | 'sin_estado', number> {
  const counts: Record<ProjectManualState | 'sin_estado', number> = {
    iniciado: 0,
    semi_terminado: 0,
    falta: 0,
    con_errores: 0,
    terminado: 0,
    por_mejorar: 0,
    sin_estado: 0,
  };
  for (const project of projects) {
    const state = normalizeProjectManualState(project.manualState);
    counts[state ?? 'sin_estado'] += 1;
  }
  return counts;
}
