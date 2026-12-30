// Fase 30 · Confianza: código de agentes blocked aplicable con diff,
// Live Studio sin ERROR perpetuo ni errores duplicados, un solo contador
// y progreso honesto sin 100% falso.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { totalErrorCount } from '../src/utils/errorCount.ts';

const read = (p: string) => fs.readFileSync(p, 'utf-8');

describe('Fase 30 · Confianza', () => {
  it('agentes blocked entran al diff/aprobación, completed manda', () => {
    const src = read('server/orchestrator/globalOrchestratorCompletion.ts');
    expect(src).toContain("e.status === 'completed' || e.status === 'blocked'");
    expect(src).toContain('previewRunCodeToWorkspace');
  });
  it('errores de corrida se deduplican y se pueden limpiar', () => {
    const src = read('server/liveStudioSync.ts');
    expect(src).toContain('uniquePending');
    expect(src).toContain('clearProjectErrors');
    expect(read('server/routes/liveStudio.ts')).toContain('/sync/clear-errors');
    expect(read('src/components/live-studio/StudioConsole.tsx')).toContain('Limpiar errores');
  });
  it('un solo contador suma las tres fuentes', () => {
    expect(totalErrorCount({ diagnostics: 2, previewErrors: 1, unresolvedSyncErrors: 4 })).toBe(7);
    expect(read('src/components/live-studio/StudioConsole.tsx')).toContain('unresolvedSyncErrors.length})');
    expect(read('src/components/LiveStudioTab.tsx')).not.toContain('const totalErrorCount = Math.max');
  });
  it('progreso honesto: sin Math.max monotónico, 100 solo al completar', () => {
    const src = read('server/orchestrator/globalOrchestratorRunStream.ts');
    expect(src).not.toContain('Math.max(projectLifecycle.progressPct');
    expect(src).toContain("stage === 'COMPLETADO' ? 100 : Math.min(99");
  });
});
