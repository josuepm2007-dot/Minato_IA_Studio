import { getPipelineStateClasses, normalizePipelineState } from '../../utils/pipelineSemantics';
import type { ApprovalDetailRecord } from '../AutonomousApprovalPanel';
import type { PlanContextBinding } from '../../utils/autonomousPlanState';

export function sanitizeControlSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'unscoped';
}

export function extractApprovalIdentity(
  apr: ApprovalDetailRecord
): PlanContextBinding & { instruction?: string } {
  const payload = apr.payloadSummary || {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return {
    ownerUid: str(apr.ownerUid) ?? str(payload.ownerUid),
    projectId: str(apr.projectId) ?? str(payload.projectId),
    projectPath: str(apr.projectPath) ?? str(payload.projectPath),
    canonicalProjectRoot: str(apr.canonicalProjectRoot) ?? str(payload.canonicalProjectRoot),
    sessionId: str(apr.sessionId) ?? str(payload.sessionId),
    runId: str(apr.runId) ?? str(payload.runId),
    executionId: str(apr.executionId) ?? str(payload.executionId),
    instruction: str(payload.instruction),
  };
}

export function statusPillClasses(status: string): string {
  const s = String(status || '').trim().toUpperCase();
  // Preserve UI-specific connectivity/availability tokens that are not execution states
  if (s === 'CONNECTED') return getPipelineStateClasses('SUCCEEDED');
  if (s === 'PARTIAL' || s === 'INJECTED' || s === 'SKIPPED') {
    return 'bg-amber-500/15 text-amber-200 border-amber-400/35';
  }
  const unified = normalizePipelineState(s, {
    verified: s === 'COMPLETED' || s === 'VERIFIED' || s === 'SUCCEEDED' || s === 'APPROVED',
  });
  return getPipelineStateClasses(unified, { withBorder: true });
}

export function summarizeSsePayload(type: string, payload: Record<string, unknown> | undefined): string {
  if (!payload) return type;
  const parts: string[] = [];
  if (typeof payload.engine === 'string') parts.push(payload.engine);
  if (typeof payload.action === 'string') parts.push(payload.action);
  if (typeof payload.status === 'string') parts.push(payload.status);
  if (typeof payload.detail === 'string') parts.push(payload.detail);
  if (typeof payload.goal === 'string') parts.push(payload.goal);
  if (typeof payload.title === 'string') parts.push(payload.title);
  return parts.length > 0 ? parts.join(' · ').slice(0, 140) : type;
}

