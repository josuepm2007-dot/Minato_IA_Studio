import type { Dispatch, SetStateAction } from 'react';
import { CheckCircle2, FlaskConical, Loader2 } from 'lucide-react';
import type { EvaluationRunRecord, QualityGateReport } from '../../types';
import { GATE_BADGE } from './types';
import {
  QUALITY_REPORTS_MAX,
  summarizeQualityChecks,
} from '../../utils/engineeringLimits';

interface QualitySectionProps {
  gateSubprocessChecks: boolean;
  setGateSubprocessChecks: Dispatch<SetStateAction<boolean>>;
  runningGates: boolean;
  handleRunQualityGates: () => Promise<void>;
  qualityReport: QualityGateReport | null;
  runningEvals: boolean;
  handleRunEvalSuite: () => Promise<void>;
  evalComparison: {
    subjectId: string;
    subjectType: string;
    runs: number;
    avgScore: number;
    latestScore: number;
    passRatePct: number;
    regressionCount: number;
  }[];
  evalRuns: EvaluationRunRecord[];
}

export function QualitySection({
  gateSubprocessChecks,
  setGateSubprocessChecks,
  runningGates,
  handleRunQualityGates,
  qualityReport,
  runningEvals,
  handleRunEvalSuite,
  evalComparison,
  evalRuns,
}: QualitySectionProps) {
  return (
    <div className="space-y-5">
      {/* Quality Gates 10-check runner */}
      <section className="surface-panel rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-slate-100">
              Quality Gates (10 verificaciones reales del proyecto)
            </h3>
            <p className="text-[11.5px] text-slate-400">
              Nunca se marcan checks como aprobados sin herramienta real: lo no configurado aparece como NOT_AVAILABLE o SKIPPED.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-slate-300">
              <input
                type="checkbox"
                checked={gateSubprocessChecks}
                onChange={(e) => setGateSubprocessChecks(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-400"
              />
              Ejecutar lint/tsc/tests/build reales
            </label>
            <button
              type="button"
              disabled={runningGates}
              onClick={handleRunQualityGates}
              className="btn-base btn-primary py-1.5 text-[12px]"
            >
              {runningGates ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <CheckCircle2 size={13} />
              )}
              {runningGates ? 'Verificando...' : 'Ejecutar Quality Gates'}
            </button>
          </div>
        </div>

        {qualityReport && (
          <div className="mt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-mono text-slate-400">
                Reporte: {qualityReport.id} · {qualityReport.projectPath} ·{' '}
                {new Date(qualityReport.timestamp).toLocaleString()}
              </span>
              <span
                className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  qualityReport.overallStatus === 'PASS'
                    ? GATE_BADGE.PASS
                    : qualityReport.overallStatus === 'FAIL'
                      ? GATE_BADGE.FAIL
                      : GATE_BADGE.WARNING
                }`}
              >
                Estado global: {qualityReport.overallStatus}
              </span>
            </div>
            {(() => {
              const counts = summarizeQualityChecks(qualityReport.checks);
              return (
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[11.5px] text-slate-300">
                  Ejecutados {counts.executedCount}/{counts.totalChecks} ·
                  PASS {counts.passCount} · FAIL {counts.failCount} · WARN{' '}
                  {counts.warningCount} · Omitidos {counts.skippedCount} · No
                  disponibles {counts.notAvailableCount}
                  {qualityReport.partial && (
                    <span className="text-amber-300">
                      {' '}
                      — verificación parcial: no se ejecutó{' '}
                      {(qualityReport.notExecutedLabels || []).join(', ')}; sin
                      PASS global hasta ejecutarlo.
                    </span>
                  )}
                  {(qualityReport.resolvedChecks?.length || 0) > 0 && (
                    <div className="mt-1 text-emerald-300">
                      Resueltos desde el análisis anterior:{' '}
                      {qualityReport.resolvedChecks!.join(', ')}
                    </div>
                  )}
                  {(qualityReport.stillFailingChecks?.length || 0) > 0 && (
                    <div className="mt-1 text-rose-300">
                      Siguen fallando: {qualityReport.stillFailingChecks!.join(', ')}
                    </div>
                  )}
                  <div className="mt-1 text-slate-500">
                    Análisis guardados: {qualityReport.storedReports ?? '—'}/
                    {QUALITY_REPORTS_MAX}
                    {(qualityReport.evictedReports || 0) > 0 &&
                      ` · ${qualityReport.evictedReports} expulsado(s) por tope`}
                  </div>
                </div>
              );
            })()}
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {qualityReport.checks.map((chk) => (
                <div
                  key={chk.key}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {chk.label}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${GATE_BADGE[chk.status]}`}
                    >
                      {chk.status}
                    </span>
                  </div>
                  <div className="mt-1 text-[11.5px] text-slate-300">
                    {chk.summary}
                  </div>
                  <div className="mt-1 font-mono text-[10.5px] text-slate-500">
                    {chk.toolUsed}
                    {chk.command ? ` (${chk.command})` : ''} · {chk.durationMs}ms
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Evaluation Harness & Benchmarks */}
      <section className="surface-panel rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-slate-100">
              Evaluation & Benchmark Harness
            </h3>
            <p className="text-[11.5px] text-slate-400">
              Benchmarks deterministas con detección de regresiones contra baseline histórico y reporte honesto de tokens/costo.
            </p>
          </div>
          <button
            type="button"
            disabled={runningEvals}
            onClick={handleRunEvalSuite}
            className="btn-base btn-primary py-1.5 text-[12px]"
          >
            {runningEvals ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <FlaskConical size={13} />
            )}
            {runningEvals ? 'Evaluando...' : 'Ejecutar Suite Integrada'}
          </button>
        </div>

        {evalComparison.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[11px] text-slate-400">
                  <th className="py-2 pr-3">Sujeto</th>
                  <th className="py-2 pr-3">Tipo</th>
                  <th className="py-2 pr-3">Ejecuciones</th>
                  <th className="py-2 pr-3">Score Promedio</th>
                  <th className="py-2 pr-3">Último Score</th>
                  <th className="py-2 pr-3">Pass Rate</th>
                  <th className="py-2">Regresiones</th>
                </tr>
              </thead>
              <tbody>
                {evalComparison.map((row) => (
                  <tr
                    key={`${row.subjectType}-${row.subjectId}`}
                    className="border-b border-slate-800/70 font-mono text-[11.5px]"
                  >
                    <td className="py-2 pr-3 font-sans font-semibold text-slate-200">
                      {row.subjectId}
                    </td>
                    <td className="py-2 pr-3 text-slate-400">
                      {row.subjectType}
                    </td>
                    <td className="py-2 pr-3">{row.runs}</td>
                    <td className="py-2 pr-3 text-sky-300">
                      {(row.avgScore * 100).toFixed(0)}%
                    </td>
                    <td className="py-2 pr-3">
                      {(row.latestScore * 100).toFixed(0)}%
                    </td>
                    <td className="py-2 pr-3 text-emerald-300">
                      {row.passRatePct}%
                    </td>
                    <td className="py-2">
                      <span
                        className={
                          row.regressionCount > 0
                            ? 'text-rose-400'
                            : 'text-slate-500'
                        }
                      >
                        {row.regressionCount}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {evalRuns.length > 0 && (
          <div className="mt-4 space-y-2">
            {evalRuns.slice(0, 6).map((er) => (
              <div
                key={er.id}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[12px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">
                    {er.benchmarkName} ({er.subjectId})
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span
                      className={
                        er.passed ? 'text-emerald-400' : 'text-rose-400'
                      }
                    >
                      {(er.overallScore * 100).toFixed(1)}% ·{' '}
                      {er.passed ? 'PASS' : 'FAIL'}
                    </span>
                    {er.regressionDetected && (
                      <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                        Regresión vs baseline
                      </span>
                    )}
                    <span className="text-slate-500">
                      Costo: {er.costBasis}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
