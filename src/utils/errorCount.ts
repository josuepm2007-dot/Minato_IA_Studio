// Fase 30: un solo contador de errores para Live Studio y Chat Global.
export function totalErrorCount(parts: { diagnostics?: number; previewErrors?: number; unresolvedSyncErrors?: number }): number {
  return (parts.diagnostics || 0) + (parts.previewErrors || 0) + (parts.unresolvedSyncErrors || 0);
}
