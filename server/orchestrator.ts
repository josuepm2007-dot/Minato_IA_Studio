// Fachada pública de orchestrator.ts (Fase 4).
// La implementación vive en server/orchestrator/ por dominios; esta fachada
// reexporta exactamente la API pública histórica para que ningún
// importador cambie.
export type { GlobalChatEvent, GlobalChatRunInput } from './orchestrator/contracts.ts';
export { extractMinatoActions, selectDynamicImageProvider } from './orchestrator/actions.ts';
export type { SelectedImageProvider } from './orchestrator/actions.ts';
export { GlobalOrchestrator } from './orchestrator/globalOrchestratorCompletion.ts';
