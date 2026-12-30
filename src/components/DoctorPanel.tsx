import React, { useState } from 'react';
import { Loader2, Stethoscope } from 'lucide-react';
import type { DoctorCheckStatus, DoctorReport } from '../../shared/doctorExecution';
import { apiFetch, readJsonResponse } from '../utils/http';

// Fase 40 · Doctor en un clic: autodiagnóstico determinista sin gastar
// cuota. Solo corre cuando Josué pulsa el botón; lo no probado se declara.
const STATUS_LABEL: Record<DoctorCheckStatus, string> = {
  ok: 'OK',
  warning: 'Aviso',
  error: 'Error',
  not_tested: 'No probado',
};

const STATUS_CLASS: Record<DoctorCheckStatus, string> = {
  ok: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  warning: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  error: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  not_tested: 'border-slate-500/35 bg-slate-500/10 text-slate-300',
};

export function DoctorPanel({ activeProjectPath }: { activeProjectPath: string }) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const runDoctor = async () => {
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (activeProjectPath) params.set('projectPath', activeProjectPath);
      const res = await apiFetch(`/api/intelligence/doctor?${params.toString()}`);
      const data = await readJsonResponse<{ doctor: DoctorReport }>(
        res,
        'El Doctor no pudo completar el autodiagnóstico.'
      );
      setReport(data.doctor);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-panel space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-slate-100">
            <Stethoscope size={15} className="text-emerald-400" />
            Doctor · autodiagnóstico en un clic
          </h3>
          <p className="text-[12px] text-slate-400">
            Proveedores, bóveda y preview sin gastar cuota: cero llamadas a modelos. Lo que no
            prueba, lo declara «no probado».
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runDoctor()}
          className="btn-base btn-primary py-1.5 text-[12px]"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Stethoscope size={12} />}
          Pasar el Doctor
        </button>
      </div>

      {error && <div className="text-[12px] text-rose-300">{error}</div>}

      {report && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span
              className={`rounded border px-2 py-0.5 font-semibold ${STATUS_CLASS[report.overall]}`}
            >
              General: {STATUS_LABEL[report.overall]}
            </span>
            <span className="text-slate-400">
              {report.counts.ok} ok · {report.counts.warning} aviso(s) · {report.counts.error}{' '}
              error(es) · {report.counts.not_tested} no probado(s)
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
            {report.checks.map((check) => (
              <article
                key={check.id}
                className="rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 text-[12px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">{check.title}</span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_CLASS[check.status]}`}
                  >
                    {STATUS_LABEL[check.status]}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">{check.detail}</p>
                {check.checked.length > 0 && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    Revisó: {check.checked.join('; ')}.
                  </p>
                )}
                {check.notChecked.length > 0 && (
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    No sabe / no probó: {check.notChecked.join('; ')}.
                  </p>
                )}
              </article>
            ))}
          </div>
          <p className="text-[11px] text-slate-400">{report.declarations.join(' ')}</p>
        </div>
      )}
    </section>
  );
}
