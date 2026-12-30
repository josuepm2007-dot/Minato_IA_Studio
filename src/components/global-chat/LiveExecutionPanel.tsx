import React, { useEffect, useMemo, useState } from 'react';
import {
  buildLiveExecutionPanel,
  formatElapsedMs,
  type StepValidationVerdict,
} from '../../../shared/doctorExecution';
import type { EngineeringRunExtension, GlobalAgentExecution } from '../../types';

// Fase 40 · Ejecución visible: qué hace cada agente ahora (estado, ola,
// modelo/proveedor, archivo actual, última acción, tiempo) desde el estado
// real del orquestador, más los veredictos de validación por paso.
// Solo «passed» cuenta como verificado; el dato ausente se declara.
const VERDICT_LABEL: Record<StepValidationVerdict, string> = {
  passed: 'passed · verificado',
  failed: 'failed · NO verificado',
  skipped: 'skipped · NO verificado',
  not_configured: 'not_configured · NO verificado',
};

const VERDICT_CLASS: Record<StepValidationVerdict, string> = {
  passed: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  failed: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  skipped: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  not_configured: 'border-slate-500/35 bg-slate-500/10 text-slate-300',
};

export function LiveExecutionPanel({
  executions,
  validationSummary,
  running,
}: {
  executions: GlobalAgentExecution[];
  validationSummary?: EngineeringRunExtension['validationSummary'];
  running: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const panel = useMemo(
    () =>
      buildLiveExecutionPanel(executions, {
        now,
        validationSummary: validationSummary ?? null,
        stepVerdicts: validationSummary?.stepVerdicts,
      }),
    [executions, now, validationSummary]
  );

  if (panel.rows.length === 0) return null;

  return (
    <section className="surface-panel space-y-2 rounded-xl border p-3 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[13px] font-semibold text-slate-100">
          Ejecución visible · {panel.activeCount} activo(s) de {panel.rows.length}
        </h4>
        <span className="text-[11px] text-slate-400">
          {Object.entries(panel.countsByStatus)
            .map(([status, count]) => `${status}: ${count}`)
            .join(' · ')}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-[11px]">
          <thead>
            <tr className="text-slate-400">
              <th className="py-1 pr-2 font-medium">Agente</th>
              <th className="py-1 pr-2 font-medium">Estado</th>
              <th className="py-1 pr-2 font-medium">Ola</th>
              <th className="py-1 pr-2 font-medium">Modelo / proveedor</th>
              <th className="py-1 pr-2 font-medium">Archivo actual</th>
              <th className="py-1 pr-2 font-medium">Última acción</th>
              <th className="py-1 font-medium">Tiempo</th>
            </tr>
          </thead>
          <tbody>
            {panel.rows.map((row) => (
              <tr key={row.agentId} className="border-t border-[var(--border-hairline)] align-top">
                <td className="py-1.5 pr-2 font-semibold text-slate-100">{row.agentName}</td>
                <td className="py-1.5 pr-2 text-slate-300">
                  {row.status}
                  {typeof row.progress === 'number' ? ` · ${row.progress}%` : ''}
                </td>
                <td className="py-1.5 pr-2 text-slate-300">
                  {row.wave === null ? 'sin dato' : `Ola ${row.wave}`}
                </td>
                <td className="py-1.5 pr-2 font-mono text-slate-300">
                  {[row.providerName, row.modelId].filter(Boolean).join(' · ') || 'sin dato'}
                </td>
                <td className="py-1.5 pr-2 font-mono text-sky-300">
                  {row.currentFile || (row.lastFile ? `último: ${row.lastFile}` : 'sin dato')}
                </td>
                <td className="max-w-[320px] py-1.5 pr-2 text-slate-300">{row.lastAction}</td>
                <td className="py-1.5 tabular-nums text-slate-300">
                  {formatElapsedMs(row.elapsedMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="border-t border-[var(--border-hairline)] pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-200">Validación por paso</span>
          <span className="text-[11px] text-slate-400">
            {panel.stepSummary.passed}/{panel.stepSummary.total} en verde
            {panel.stepSummary.allVerified
              ? ' · todos los pasos verificados'
              : ' · NO todo verificado (solo «passed» verifica)'}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {panel.stepVerdicts.map((step) => (
            <span
              key={step.stepId}
              title={step.detail}
              className={`rounded border px-1.5 py-0.5 text-[11px] ${VERDICT_CLASS[step.verdict]}`}
            >
              {step.label}: {VERDICT_LABEL[step.verdict]}
            </span>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-slate-400">{panel.declarations.join(' ')}</p>
    </section>
  );
}
