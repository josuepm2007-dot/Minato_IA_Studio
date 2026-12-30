import type { ErrorIntelligenceVault } from './errorIntelligenceVault.ts';
import type { IntelligenceLogCenter } from './intelligenceLogs.ts';
import type { ErrorVaultStatus, IntelligenceIncidentRecord } from './types.ts';

/**
 * Fase 24: un solo estado por avería.
 * El incidente de System Intelligence es la fuente cuando la entrada del
 * Error Intelligence Vault está enlazada por sourceIncidentId: estado,
 * repeticiones y última vez se copian del incidente al Vault. Si el estado
 * se cambia a mano en el Vault, la ruta PATCH lo refleja en el incidente.
 */
export function syncVaultFromIncident(
  vault: ErrorIntelligenceVault,
  incident: IntelligenceIncidentRecord
): boolean {
  const ownerUid = (incident.ownerUid || '').trim();
  if (!ownerUid) return false;
  const entry = vault.findBySourceIncidentId(incident.id, ownerUid);
  if (!entry) return false;
  const status = incident.finalStatus as ErrorVaultStatus;
  const occurrenceCount = incident.occurrenceCount ?? 1;
  if (
    entry.status === status &&
    (entry.occurrenceCount ?? 1) >= occurrenceCount &&
    entry.lastSeenAt === (incident.lastSeenAt || incident.timestamp)
  ) {
    return false;
  }
  vault.update(entry.id, ownerUid, {
    status,
    occurrenceCount,
    lastSeenAt: incident.lastSeenAt || incident.timestamp,
    diagnosis: incident.diagnosis || entry.diagnosis,
    solutionAppliedOrProposed:
      incident.proposedSolution || entry.solutionAppliedOrProposed,
  });
  return true;
}

export function syncVaultForOwner(
  logs: IntelligenceLogCenter,
  vault: ErrorIntelligenceVault,
  ownerUid: string
): number {
  let synced = 0;
  for (const incident of logs.listIncidents({ ownerUid, limit: 500 })) {
    if (syncVaultFromIncident(vault, incident)) synced += 1;
  }
  return synced;
}
