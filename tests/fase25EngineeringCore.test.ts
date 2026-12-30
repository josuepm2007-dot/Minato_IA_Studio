import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { QualityGateRunner, QUALITY_REPORTS_MAX } from '../server/engineering/quality/gates.ts';
import {
  SecurityAuditEngine,
  SECURITY_AUDIT_MAX_FILES,
  stableFindingId,
} from '../server/engineering/security/audit.ts';
import { VersionedPersistenceManager } from '../server/engineering/persistence.ts';
import { WorkspaceManager } from '../server/workspace.ts';
import {
  QUALITY_REPORTS_MAX as UI_QUALITY_MAX,
  SECURITY_AUDIT_MAX_FILES as UI_SECURITY_MAX,
  summarizeQualityChecks,
} from '../src/utils/engineeringLimits.ts';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase25-'));
}

function project(files: Record<string, string>): { dir: string; ws: WorkspaceManager } {
  const dir = path.join(tmpDir(), 'proj');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  const ws = new WorkspaceManager();
  ws.authorizeProject(dir);
  return { dir, ws };
}

const CLEAN_PKG = JSON.stringify({
  name: 'limpio',
  scripts: { test: 'node -e "process.exit(0)"', build: 'node -e "process.exit(0)"', lint: 'node -e "process.exit(0)"' },
  dependencies: { react: '^19.0.0' },
});

describe('Fase 25 · Engineering Core', () => {
  it('paridad de topes servidor/UI y conteo único de checks', () => {
    expect(UI_SECURITY_MAX).toBe(SECURITY_AUDIT_MAX_FILES);
    expect(UI_QUALITY_MAX).toBe(QUALITY_REPORTS_MAX);
    const counts = summarizeQualityChecks([
      { status: 'PASS', executed: true },
      { status: 'FAIL', executed: true },
      { status: 'SKIPPED', executed: false },
      { status: 'NOT_AVAILABLE', executed: false },
      { status: 'WARNING', executed: true },
    ]);
    expect(counts).toEqual({
      passCount: 1, failCount: 1, warningCount: 1, skippedCount: 1,
      notAvailableCount: 1, executedCount: 3, totalChecks: 5,
    });
  });

  it('auditoría declara cobertura: truncada no es ok ni limpia', () => {
    const files: Record<string, string> = { 'package.json': CLEAN_PKG };
    for (let i = 0; i < 12; i++) files[`src/f${i}.ts`] = `export const x${i} = ${i};\n`;
    const { dir, ws } = project(files);
    const audit = new SecurityAuditEngine().runAudit({ workspace: ws, projectPath: dir, maxFiles: 5 });
    expect(audit.totalFiles).toBe(13);
    expect(audit.scannedFiles).toBeLessThanOrEqual(5);
    expect(audit.truncated).toBe(true);
    expect(audit.complete).toBe(false);
    expect(audit.ok).toBe(false);
    expect(audit.coveragePct).toBeLessThan(100);
    expect(audit.limitations.join(' ')).toContain('Cobertura parcial');
  });

  it('hallazgo corregido se cierra al re-analizar; el que sigue, sigue presente', () => {
    const { dir, ws } = project({
      'package.json': CLEAN_PKG,
      'src/a.ts': 'export const run = (code: string) => eval(code);\n',
      'src/b.ts': 'export const html = (el: HTMLElement) => { el.innerHTML = "x"; };\n',
    });
    const engine = new SecurityAuditEngine();
    const first = engine.runAudit({ workspace: ws, projectPath: dir });
    expect(first.complete).toBe(true);
    expect(first.findings.length).toBeGreaterThanOrEqual(2);
    expect(first.findings.every((f) => f.state === 'new')).toBe(true);
    const evalFinding = first.findings.find((f) => f.file === 'src/a.ts')!;
    expect(evalFinding.id).toBe(stableFindingId(['sec-eval-dynamic', 'src/a.ts']));

    fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const run = () => 1;\n');
    const second = engine.runAudit({ workspace: ws, projectPath: dir });
    expect(second.previousAuditAt).toBe(first.timestamp);
    expect(second.resolvedFindings?.map((f) => f.id)).toContain(evalFinding.id);
    expect(second.findings.find((f) => f.file === 'src/b.ts')?.state).toBe('still_present');
  });

  it('con cobertura parcial no se declara resuelto lo que no se vio', () => {
    const { dir, ws } = project({
      'package.json': CLEAN_PKG,
      'src/a.ts': 'export const run = (code: string) => eval(code);\n',
    });
    const engine = new SecurityAuditEngine();
    engine.runAudit({ workspace: ws, projectPath: dir });
    fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const run = () => 1;\n');
    const partial = engine.runAudit({ workspace: ws, projectPath: dir, maxFiles: 1 });
    expect(partial.complete).toBe(false);
    expect(partial.resolvedFindings).toEqual([]);
  });

  it('quality gates en modo ligero: parcial WARNING, nunca PASS sin ejecutar', async () => {
    const { dir, ws } = project({ 'package.json': CLEAN_PKG, 'src/a.ts': 'export const x = 1;\n' });
    const report = await new QualityGateRunner().runAll({
      workspace: ws, projectPath: dir, runSubprocessChecks: false,
      codeReviewNotes: ['revisado'],
    });
    expect(report.partial).toBe(true);
    expect(report.overallStatus).toBe('WARNING');
    expect(report.notExecutedLabels).toContain('Unit Tests');
    expect(report.executedCount).toBeLessThan(report.totalChecks!);
    const counts = summarizeQualityChecks(report.checks);
    expect(counts.passCount).toBe(report.passCount);
    expect(counts.skippedCount).toBe(report.skippedCount);
    expect(counts.executedCount).toBe(report.executedCount);
  });

  it('check que fallaba y ahora pasa queda resuelto entre análisis', async () => {
    const { dir, ws } = project({
      'package.json': CLEAN_PKG,
      'src/a.ts': 'export const run = (code: string) => eval(code);\n',
    });
    const gates = new QualityGateRunner();
    const first = await gates.runAll({ workspace: ws, projectPath: dir, runSubprocessChecks: false });
    expect(first.checks.find((c) => c.key === 'security_checks')?.status).toBe('FAIL');
    fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const run = () => 1;\n');
    const second = await gates.runAll({ workspace: ws, projectPath: dir, runSubprocessChecks: false });
    expect(second.previousReportAt).toBe(first.timestamp);
    expect(second.resolvedChecks).toContain('Security Checks');
    expect(second.stillFailingChecks).not.toContain('Security Checks');
  });

  it('tope de análisis guardados visible y expulsiones contadas y persistidas', async () => {
    const dataDir = tmpDir();
    const { dir, ws } = project({ 'package.json': CLEAN_PKG, 'src/a.ts': 'export const x = 1;\n' });
    const gates = new QualityGateRunner(new VersionedPersistenceManager(dataDir));
    // Sembrar el almacén cerca del tope sin correr 60 análisis completos.
    const seed = Array.from({ length: QUALITY_REPORTS_MAX }, (_, i) => ({
      id: `qg-seed-${i}`, projectPath: '/otro', timestamp: new Date().toISOString(),
      ecosystemsDetected: [], overallStatus: 'WARNING' as const, checks: [],
      passCount: 0, failCount: 0, warningCount: 0, skippedCount: 0, notAvailableCount: 0,
    }));
    (gates as unknown as { reports: unknown[] }).reports = seed;
    const report = await gates.runAll({ workspace: ws, projectPath: dir, runSubprocessChecks: false });
    expect(report.storedReports).toBe(QUALITY_REPORTS_MAX);
    expect(report.evictedReports).toBe(1);
    const reloaded = new QualityGateRunner(new VersionedPersistenceManager(dataDir));
    expect(reloaded.storageInfo()).toEqual({
      storedReports: QUALITY_REPORTS_MAX, maxReports: QUALITY_REPORTS_MAX, evictedReports: 1,
    });
  });

  it('pantallas muestran fecha, cobertura y resueltos', () => {
    const quality = fs.readFileSync('src/components/engineering/QualitySection.tsx', 'utf-8');
    const security = fs.readFileSync('src/components/engineering/SecuritySection.tsx', 'utf-8');
    const dashboard = fs.readFileSync('src/components/DashboardTab.tsx', 'utf-8');
    expect(quality).toContain('verificación parcial');
    expect(quality).toContain('Resueltos desde el análisis anterior');
    expect(quality).toContain('summarizeQualityChecks');
    expect(security).toContain('Cobertura parcial');
    expect(security).toContain('Resueltos desde la auditoría anterior');
    expect(dashboard).toContain('latestQualityGate.skippedCount');
  });
});
