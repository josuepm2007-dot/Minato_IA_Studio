import { Loader2, ShieldAlert } from 'lucide-react';
import type { SecurityAuditReport } from '../../types';
import { SEVERITY_BADGE } from './types';

interface SecuritySectionProps {
  runningAudit: boolean;
  handleRunSecurityAudit: () => Promise<void>;
  securityReport: SecurityAuditReport | null;
}

export function SecuritySection({
  runningAudit,
  handleRunSecurityAudit,
  securityReport,
}: SecuritySectionProps) {
  return (
    <div className="space-y-4">
      <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div>
          <h3 className="text-[14px] font-semibold text-slate-100">
            Security Engine (AgentShield Architecture)
          </h3>
          <p className="text-[11.5px] text-slate-400">
            Escanea código fuente, configuración de agentes, permisos, scripts de package.json y secretos expuestos sin modificar archivos.
          </p>
        </div>
        <button
          type="button"
          disabled={runningAudit}
          onClick={handleRunSecurityAudit}
          className="btn-base btn-primary py-1.5 text-[12px]"
        >
          {runningAudit ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <ShieldAlert size={13} />
          )}
          {runningAudit ? 'Auditando...' : 'Ejecutar Auditoría de Seguridad'}
        </button>
      </section>

      {securityReport && (
        <>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div className="surface-panel rounded-lg border p-3">
              <div className="text-[11px] text-slate-400">Risk Score</div>
              <div className="mt-1 font-mono text-[20px] font-bold text-slate-100">
                {securityReport.riskScore}/100
              </div>
            </div>
            <div className="surface-panel rounded-lg border p-3">
              <div className="text-[11px] text-slate-400">
                Archivos revisados / total
              </div>
              <div className="mt-1 font-mono text-[16px] font-bold text-slate-200">
                {securityReport.scannedFiles}/
                {securityReport.totalFiles ?? securityReport.scannedFiles}
                {securityReport.coveragePct !== undefined &&
                  ` (${securityReport.coveragePct}%)`}
              </div>
              <div className="text-[10.5px] text-slate-500">
                Agentes: {securityReport.scannedAgents} ·{' '}
                {new Date(securityReport.timestamp).toLocaleString()}
              </div>
            </div>
            {(['critical', 'high', 'medium', 'low'] as const).map((sev) => (
              <div key={sev} className="surface-panel rounded-lg border p-3">
                <div className="text-[11px] uppercase text-slate-400">
                  {sev}
                </div>
                <div className="mt-1 font-mono text-[20px] font-bold text-slate-100">
                  {securityReport.countsBySeverity[sev]}
                </div>
              </div>
            ))}
          </section>

          <section className="surface-panel space-y-2.5 rounded-xl border p-4">
            <h4 className="text-[13px] font-semibold text-slate-200">
              Hallazgos detectados ({securityReport.findings.length})
            </h4>
            {securityReport.complete === false && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[12px] text-amber-200">
                Cobertura parcial: se revisaron {securityReport.scannedFiles} de{' '}
                {securityReport.totalFiles} archivos
                {(securityReport.skippedTooLarge || 0) > 0 &&
                  ` · ${securityReport.skippedTooLarge} demasiado grande(s)`}
                {(securityReport.skippedUnreadable || 0) > 0 &&
                  ` · ${securityReport.skippedUnreadable} ilegible(s)`}
                . Lo no revisado no está declarado limpio.
              </div>
            )}
            {(securityReport.resolvedFindings?.length || 0) > 0 && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-[12px] text-emerald-200">
                Resueltos desde la auditoría anterior:{' '}
                {securityReport.resolvedFindings!.map((f) => `${f.title} (${f.file})`).join(' · ')}
              </div>
            )}
            {securityReport.findings.length === 0 ? (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-[12.5px] text-emerald-200">
                {securityReport.complete === false
                  ? 'Sin hallazgos en lo revisado; el resto del proyecto no se revisó.'
                  : 'No se detectaron hallazgos de riesgo estático en los archivos analizados.'}
              </div>
            ) : (
              securityReport.findings.map((f) => (
                <div
                  key={f.id}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${SEVERITY_BADGE[f.severity]}`}
                      >
                        {f.severity}
                      </span>
                      <span className="font-semibold text-slate-100">
                        {f.title}
                      </span>
                      {f.state && (
                        <span className="rounded border border-slate-500/40 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          {f.state === 'new' ? 'nuevo' : 'sigue presente'}
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-sky-300">
                        {f.file}:{f.line}
                      </span>
                    </div>
                    <span className="font-mono text-[10.5px] text-slate-400">
                      {f.category} · conf: {f.confidence}
                    </span>
                  </div>
                  <div className="mt-1.5 rounded bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
                    {f.evidence}
                  </div>
                  <div className="mt-1.5 text-[11.5px] text-slate-400">
                    <strong>Impacto:</strong> {f.impact}
                  </div>
                  <div className="mt-1 text-[11.5px] text-emerald-300">
                    <strong>Recomendación:</strong> {f.recommendation}
                  </div>
                </div>
              ))
            )}

            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-[11.5px] text-amber-200">
              <div className="mb-1 font-semibold">Limitaciones honestas del análisis:</div>
              <ul className="list-inside list-disc space-y-0.5 text-amber-200/90">
                {securityReport.limitations.map((lim, i) => (
                  <li key={i}>{lim}</li>
                ))}
              </ul>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
