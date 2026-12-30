import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ErrorIntelligenceVault, MAX_VAULT_RECORDS } from '../server/errorIntelligenceVault.ts';
import { syncVaultForOwner, syncVaultFromIncident } from '../server/incidentVaultSync.ts';
import {
  buildDiagnosisEvidence,
  IntelligenceLogCenter,
  MAX_INCIDENTS,
} from '../server/intelligenceLogs.ts';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase24-'));
}

function incidentInput(over: Record<string, unknown> = {}) {
  return {
    ownerUid: 'u-fase24',
    agentName: 'Backend',
    operation: 'run',
    componentOrFile: 'server/api.ts',
    errorType: 'runtime_error',
    originalTechnicalMessage: 'Boom 123 en el handler',
    severity: 'error' as const,
    ...over,
  };
}

describe('Fase 24 · System Intelligence', () => {
  it('contador de repeticiones con primera/última vez y orden por impacto', () => {
    const logs = new IntelligenceLogCenter(tmpDir());
    const a = logs.recordIncident(incidentInput());
    logs.recordIncident(incidentInput({ originalTechnicalMessage: 'Boom 456 en el handler' }));
    const third = logs.recordIncident(
      incidentInput({ originalTechnicalMessage: 'Boom 789 en el handler' })
    );
    expect(third.id).toBe(a.id);
    expect(third.occurrenceCount).toBe(3);
    expect(third.timestamp).toBe(a.timestamp);
    expect(Date.parse(third.lastSeenAt!)).toBeGreaterThanOrEqual(Date.parse(a.timestamp));

    logs.recordIncident(
      incidentInput({
        componentOrFile: 'server/otro.ts',
        originalTechnicalMessage: 'Fallo distinto',
        severity: 'critical',
      })
    );
    logs.recordIncident(
      incidentInput({
        componentOrFile: 'server/info.ts',
        errorType: 'info_event',
        originalTechnicalMessage: 'Todo bien',
        severity: 'info',
        finalStatus: 'resolved',
      })
    );
    const list = logs.listIncidents({ ownerUid: 'u-fase24' });
    // Sin resolver primero; crítico antes que error repetido; resuelto al final.
    expect(list[0].severity).toBe('critical');
    expect(list[1].occurrenceCount).toBe(3);
    expect(list[list.length - 1].finalStatus).toBe('resolved');
    expect(logs.countIncidents({ ownerUid: 'u-fase24' })).toBe(3);
    expect(logs.getStatsSummary('u-fase24').totalOccurrences).toBe(5);
  });

  it('tope de incidentes visible: expulsión contada, resueltos salen primero', () => {
    const dir = tmpDir();
    // Semilla directa: 600 guardados (5 resueltos viejos) sin 600 escrituras.
    const seed = Array.from({ length: MAX_INCIDENTS }, (_, i) => ({
      id: `inc-seed-${i}`,
      timestamp: new Date(Date.now() - (MAX_INCIDENTS - i) * 1000).toISOString(),
      updatedAt: new Date().toISOString(),
      ownerUid: 'u-fase24',
      agentName: 'Backend',
      providerName: '-',
      modelId: '-',
      operation: 'run',
      componentOrFile: `server/f${i}.ts`,
      errorType: 'runtime_error',
      originalTechnicalMessage: `Fallo semilla ${i}`,
      probableCause: '',
      diagnosis: '',
      proposedSolution: '',
      consultedModels: [],
      executedChanges: [],
      testResults: null,
      finalStatus: i < 5 ? 'resolved' : 'pending',
      durationMs: 0,
      severity: 'error',
      origin: 'system',
      retryCount: 0,
      maxRetries: 3,
      occurrenceCount: 1,
    }));
    fs.writeFileSync(path.join(dir, 'intelligence-logs.json'), JSON.stringify(seed));
    const logs = new IntelligenceLogCenter(dir);
    for (let i = 0; i < 3; i += 1) {
      logs.recordIncident(
        incidentInput({
          componentOrFile: `server/nuevo${i}.ts`,
          originalTechnicalMessage: `Fallo nuevo ${i}`,
        })
      );
    }
    const retention = logs.getRetention();
    expect(retention.stored).toBe(MAX_INCIDENTS);
    expect(retention.cap).toBe(MAX_INCIDENTS);
    expect(retention.evictedCount).toBe(3);
    expect(retention.lastEvictedAt).toBeTruthy();
    // Los 3 expulsados fueron resueltos viejos, no pendientes.
    expect(logs.countIncidents({ ownerUid: 'u-fase24', finalStatus: 'pending' })).toBe(
      MAX_INCIDENTS - 2
    );
    const reloaded = new IntelligenceLogCenter(dir);
    expect(reloaded.getRetention().evictedCount).toBe(3);
  });

  it('un solo estado: el Vault enlazado sigue al incidente', () => {
    const dir = tmpDir();
    const logs = new IntelligenceLogCenter(dir);
    const vault = new ErrorIntelligenceVault(dir);
    const inc = logs.recordIncident(incidentInput());
    logs.recordIncident(incidentInput());
    const entry = vault.recordError({
      ownerUid: 'u-fase24',
      sourceIncidentId: inc.id,
      agent: 'Backend',
      errorType: 'runtime_error',
      affectedFileOrComponent: 'server/api.ts',
      technicalMessage: 'Boom 123 en el handler',
      status: 'pending',
    })!;
    expect(entry.occurrenceCount).toBe(1);

    const resolved = logs.updateIncident(inc.id, { finalStatus: 'resolved' })!;
    expect(syncVaultFromIncident(vault, resolved)).toBe(true);
    const after = vault.findBySourceIncidentId(inc.id, 'u-fase24')!;
    expect(after.status).toBe('resolved');
    expect(after.occurrenceCount).toBe(2);
    expect(after.lastSeenAt).toBe(resolved.lastSeenAt);
    // Idempotente: segunda sincronización no cambia nada.
    expect(syncVaultForOwner(logs, vault, 'u-fase24')).toBe(0);
  });

  it('Vault sin enlace: misma avería suma repetición, no duplica', () => {
    const vault = new ErrorIntelligenceVault(tmpDir());
    const base = {
      ownerUid: 'u-fase24',
      agent: 'Backend',
      errorType: 'runtime_error',
      affectedFileOrComponent: 'server/api.ts',
      technicalMessage: 'Boom 123 en el handler',
    };
    const e1 = vault.recordError(base)!;
    const e2 = vault.recordError({
      ...base,
      technicalMessage: 'Boom 999 en el handler',
    })!;
    expect(e2.id).toBe(e1.id);
    expect(e2.occurrenceCount).toBe(2);
    expect(vault.listPaged({ ownerUid: 'u-fase24' }).totalCount).toBe(1);
    expect(vault.getRetention().cap).toBe(MAX_VAULT_RECORDS);
  });

  it('diagnóstico honesto: reglas sin modelos ni pruebas se declara', () => {
    const logs = new IntelligenceLogCenter(tmpDir());
    const inc = logs.recordIncident(
      incidentInput({ probableCause: 'Pendiente de análisis causal', diagnosis: '' })
    );
    const ev = buildDiagnosisEvidence(inc);
    expect(ev.basis).toBe('reglas');
    expect(ev.consultedModels).toBe(0);
    expect(ev.unknowns.join(' ')).toContain('ningún modelo consultado');
    expect(ev.unknowns.join(' ')).toContain('sin cambios ejecutados');
    expect(ev.unknowns.join(' ')).toContain('sin pruebas ejecutadas');

    const withModels = buildDiagnosisEvidence({
      ...inc,
      consultedModels: [
        {
          providerName: 'groq',
          modelId: 'm',
          role: 'diagnosis',
          ok: true,
          riskScore: 2,
          summary: 'causa',
          proposedActions: [],
        } as never,
      ],
      executedChanges: [{ path: 'a.ts', action: 'modify', summary: 'fix' }],
      testResults: {
        passed: true,
        staticChecksOk: true,
        testsExecuted: true,
        testsOk: true,
        details: 'ok',
        regressionsDetected: false,
        rolledBack: false,
      },
      diagnosis: 'Causa confirmada',
      probableCause: 'Import roto',
    });
    expect(withModels.basis).toBe('modelos');
    expect(withModels.unknowns).toHaveLength(0);
    expect(withModels.checked.length).toBe(3);
  });

  it('pantallas muestran contador, topes y evidencia; diagnosticar no resuelve', () => {
    const root = path.resolve(__dirname, '..');
    const tab = fs.readFileSync(
      path.join(root, 'src/components/SystemIntelligenceTab.tsx'),
      'utf-8'
    );
    expect(tab).toContain('occurrenceCount');
    expect(tab).toContain('retention.cap');
    expect(tab).toContain('diagnosisEvidence');
    expect(tab).toContain('mostrando {shownCount} de {matchingCount}');
    const vaultUi = fs.readFileSync(
      path.join(root, 'src/components/ErrorIntelligenceVault.tsx'),
      'utf-8'
    );
    expect(vaultUi).toContain('retention.cap');
    expect(vaultUi).toContain('occurrenceCount');
    const supervisor = fs.readFileSync(path.join(root, 'server/supervisor.ts'), 'utf-8');
    expect(supervisor).toContain('diagnosticar no resuelve');
    expect(supervisor).not.toContain("incident.origin === 'provider' ||");
  });
});
