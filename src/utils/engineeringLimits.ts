// Fase 25: topes y definiciones únicas de Engineering Core.
// El servidor usa los mismos números (tests/fase25EngineeringCore.test.ts
// fija la paridad); Dashboard y Engineering Core cuentan igual.
export const SECURITY_AUDIT_MAX_FILES = 250;
export const SECURITY_AUDIT_COUNT_CAP = 10_000;
export const QUALITY_REPORTS_MAX = 60;
export const QUALITY_REPORTS_LISTED = 30;
export const EVALUATION_RUNS_MAX = 300;
export const WORKFLOW_RUNS_MAX = 200;
export const LEARNINGS_MAX = 400;

export interface QualityGateCounts {
  passCount: number;
  failCount: number;
  warningCount: number;
  skippedCount: number;
  notAvailableCount: number;
  executedCount: number;
  totalChecks: number;
}

/** Única definición de conteo: Dashboard y Engineering Core la comparten. */
export function summarizeQualityChecks(
  checks: { status: string; executed: boolean }[]
): QualityGateCounts {
  const count = (status: string) =>
    checks.filter((c) => c.status === status).length;
  return {
    passCount: count('PASS'),
    failCount: count('FAIL'),
    warningCount: count('WARNING'),
    skippedCount: count('SKIPPED'),
    notAvailableCount: count('NOT_AVAILABLE'),
    executedCount: checks.filter((c) => c.executed).length,
    totalChecks: checks.length,
  };
}
