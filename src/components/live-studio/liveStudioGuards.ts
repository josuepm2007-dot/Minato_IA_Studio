/**
 * Fase 13 · Live Studio: guardas puras de la UI (testeables sin React).
 */

export interface GuardTab {
  path: string;
  content: string;
  savedContent: string;
}

export function isTabDirty(tab: GuardTab): boolean {
  return tab.content !== tab.savedContent;
}

/** Mensaje de confirmación al cerrar una pestaña sin guardar; null si está limpia. */
export function dirtyTabCloseMessage(tab: GuardTab): string | null {
  if (!isTabDirty(tab)) return null;
  return `"${tab.path}" tiene cambios sin guardar. Si cierras la pestaña se pierde esa edición. ¿Cerrar de todos modos?`;
}
