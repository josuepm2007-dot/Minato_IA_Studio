import type { StudioSettings } from '../types';
import type { NavGroup } from './appTypes';

export const NAV_GROUPS: NavGroup[] = [
  'Estudio',
  'Inteligencia IA',
  'Ingeniería',
  'Sistema',
];

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  freeModeOnly: true,
  defaultMaxRounds: 2,
  defaultMaxConcurrentAgents: 6,
  defaultAgentTimeoutSec: 90,
  maxCallsPerRun: 24,
  favoriteModels: [],
};
