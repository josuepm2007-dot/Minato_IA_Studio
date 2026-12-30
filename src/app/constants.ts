import type { StudioSettings } from '../types';
import { DEFAULT_STUDIO_SETTINGS_CORE } from '../../shared/studioSettings';
import type { NavGroup } from './appTypes';

export const NAV_GROUPS: NavGroup[] = [
  'Estudio',
  'Inteligencia IA',
  'Ingeniería',
  'Sistema',
];

// Fase 29: una sola fuente de valores por defecto (shared/studioSettings),
// la misma que usa el servidor. Antes divergían (concurrencia 6 vs 12,
// timeout 90 vs 110, llamadas 24 vs 120).
export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  ...DEFAULT_STUDIO_SETTINGS_CORE,
  favoriteModels: [],
};
