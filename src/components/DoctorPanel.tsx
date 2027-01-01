import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Stethoscope } from 'lucide-react';
import type {
  DoctorCheckStatus,
  DoctorRealProbePlan,
  DoctorReport,
} from '../../shared/doctorExecution';
import { apiFetch, readJsonResponse } from '../utils/http';
import {
  doctorRealProbeSummaryLabel,
  runDoctorRealProbe,
  type DoctorRealProbeResult,
} from '../utils/doctorRealProbe';
import {
  PRICING_OVERRIDES_KEY,
  SPEED_OVERRIDES_KEY,
  writeOverride,
} from '../utils/modelBadges';

// Fase 61 · Doctor a la vista: botón propio y resumen del semáforo
// visible al entrar en System Intelligence (antes escondido tras
// «Multilenguaje y Arquitecto DB»). La barra consulta solo el
// semáforo determinista al montar: cero cuota, cero claves.
// Fase 55 · Doctor completo: suma Ollama local real e historial al
// semáforo de la Fase 40, sin gastar cuota ni claves.
// Fase 40 · Doctor en un clic: autodiagnóstico determinista sin gastar
// cuota. Solo corre cuando Josué pulsa el botón; lo no probado se declara.
// Fase 44 · Prueba real opcional: botón aparte que primero muestra el
// plan (sin cuota) con el aviso y el conteo, y solo tras confirmación
// explícita prueba Gratis confirmados + Locales reutilizando
// POST /api/providers/test y decideAutoClass. De paga y Desconocido
// nunca entran; cancelable entre modelos como Clasificar todos.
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

async function fetchDoctorReport(activeProjectPath: string): Promise<DoctorReport> {
  const params = new URLSearchParams();
  if (activeProjectPath) params.set('projectPath', activeProjectPath);
  const res = await apiFetch(`/api/intelligence/doctor?${params.toString()}`);
  const data = await readJsonResponse<{ doctor: DoctorReport }>(
    res,
    'El Doctor no pudo completar el autodiagnóstico.'
  );
  return data.doctor;
}

export function DoctorPanel({
  activeProjectPath,
  autoRun = false,
}: {
  activeProjectPath: string;
  autoRun?: boolean;
}) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<DoctorRealProbePlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeCurrent, setProbeCurrent] = useState('');
  const [probeResults, setProbeResults] = useState<DoctorRealProbeResult[]>([]);
  const [probeSummary, setProbeSummary] = useState('');
  const probeStopRef = useRef(false);

  const runDoctor = async () => {
    setBusy(true);
    setError('');
    try {
      setReport(await fetchDoctorReport(activeProjectPath));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // Fase 61: al abrir la vista Doctor corre solo, sin segundo clic.
  const autoRanRef = useRef(false);
  useEffect(() => {
    if (!autoRun || autoRanRef.current) return;
    autoRanRef.current = true;
    void runDoctor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun]);

  // Fase 44: pedir el plan no gasta cuota; solo cuenta y avisa.
  const loadRealProbePlan = async () => {
    setPlanBusy(true);
    setError('');
    setProbeSummary('');
    setProbeResults([]);
    try {
      const res = await apiFetch('/api/intelligence/doctor/real-probe-plan');
      const data = await readJsonResponse<{ plan: DoctorRealProbePlan }>(
        res,
        'No se pudo preparar el plan de prueba real.'
      );
      setPlan(data.plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPlanBusy(false);
    }
  };

  const runRealProbe = async () => {
    if (!plan || plan.targets.length === 0) return;
    probeStopRef.current = false;
    setProbeBusy(true);
    setProbeSummary('');
    setProbeResults([]);
    setError('');
    try {
      const run = await runDoctorRealProbe({
        // Este clic ES la confirmación explícita tras el aviso.
        confirmed: true,
        targets: plan.targets,
        pauseMs: 1500,
        shouldStop: () => probeStopRef.current,
        onProgress: (results, current) => {
          setProbeResults(results);
          setProbeCurrent(current);
        },
        testOne: async (target) => {
          try {
            const res = await apiFetch('/api/providers/test', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: target.provider,
                type: target.type || 'auto',
                url: target.url || '',
                model: target.model,
                useStoredKey: true,
              }),
            });
            const data = await readJsonResponse<{
              resolvedModel?: string;
              substituteCause?: { kind: string; detail?: string };
              latencyMs?: number;
            }>(res, 'Error de conexión.');
            return {
              ok: true,
              resolvedModel: data.resolvedModel || target.model,
              substituteKind: data.substituteCause?.kind,
              errorMessage: data.substituteCause?.detail,
              latencyMs: data.latencyMs,
              isLocal: target.kind === 'local',
            };
          } catch (err) {
            const data = (err as { data?: { latencyMs?: number } })?.data;
            return {
              ok: false,
              errorMessage: err instanceof Error ? err.message : String(err),
              latencyMs: data?.latencyMs,
              isLocal: target.kind === 'local',
            };
          }
        },
        apply: (target, cls, _outcome, result) => {
          // Mismo mecanismo que Clasificar todos/Revalidar (Fase 31):
          // override local + sincronización al servidor. Local no se
          // guarda como clase manual; manda el endpoint (Fase 26.1).
          writeOverride(
            PRICING_OVERRIDES_KEY,
            target.provider,
            target.model,
            cls === 'local' ? null : cls
          );
          void apiFetch('/api/studio/invalid-models', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              providerName: target.provider,
              modelId: target.model,
              invalid: cls === 'invalido',
              pricingClass: cls === 'local' ? null : cls,
            }),
          }).catch(() => {});
          // La medición real manda: se limpia el manual de velocidad
          // solo si respondió él mismo (la latencia ya quedó en uso).
          if (result.status === 'ok') {
            writeOverride(SPEED_OVERRIDES_KEY, target.provider, target.model, null);
          }
        },
      });
      setProbeResults(run.results);
      setProbeSummary(doctorRealProbeSummaryLabel(run));
      setPlan(null);
      // Refresca el semáforo determinista (sin cuota) con lo nuevo.
      void runDoctor();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbeBusy(false);
      setProbeCurrent('');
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
            Proveedores, Ollama local, historial, bóveda y preview sin gastar cuota: cero llamadas a modelos. Lo que no
            prueba, lo declara «no probado».
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || probeBusy}
            onClick={() => void runDoctor()}
            className="btn-base btn-primary py-1.5 text-[12px]"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Stethoscope size={12} />}
            Pasar el Doctor
          </button>
          <button
            type="button"
            disabled={planBusy || probeBusy}
            onClick={() => void loadRealProbePlan()}
            className="btn-base py-1.5 text-[12px]"
          >
            {planBusy ? <Loader2 size={12} className="animate-spin" /> : null}
            Probar modelos reales (opcional)
          </button>
        </div>
      </div>

      {error && <div className="text-[12px] text-rose-300">{error}</div>}

      {plan && !probeBusy && (
        <div className="space-y-2 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-[12px]">
          <p className="font-semibold text-amber-200">⚠️ Prueba real opcional — gasta cuota</p>
          <p className="text-slate-200">{plan.warning}</p>
          {plan.targets.length > 0 && (
            <p className="text-slate-300">
              Se probará: {plan.targets.map((t) => `${t.provider}/${t.model} (${t.kind === 'local' ? 'Local, sin cuota' : 'Gratis'})`).join('; ')}.
            </p>
          )}
          {plan.excluded.length > 0 && (
            <p className="text-slate-400">
              Quedan fuera ({plan.counts.excluded}):{' '}
              {plan.excluded.map((e) => `${e.provider}${e.model ? `/${e.model}` : ''} — ${e.detail}`).join(' ')}
            </p>
          )}
          <p className="text-[11px] text-slate-400">{plan.declarations.join(' ')}</p>
          <div className="flex flex-wrap gap-2">
            {plan.targets.length > 0 && (
              <button
                type="button"
                onClick={() => void runRealProbe()}
                className="btn-base btn-primary py-1.5 text-[12px]"
              >
                Sí, probar {plan.counts.total} modelo(s) y gastar cuota
              </button>
            )}
            <button
              type="button"
              onClick={() => setPlan(null)}
              className="btn-base py-1.5 text-[12px]"
            >
              Cancelar (no gastar)
            </button>
          </div>
        </div>
      )}

      {(probeBusy || probeResults.length > 0 || probeSummary) && (
        <div className="space-y-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">
              Prueba real {probeBusy ? `en curso${probeCurrent ? `: ${probeCurrent}` : ''}…` : ''}
            </span>
            {probeBusy && (
              <button
                type="button"
                onClick={() => {
                  probeStopRef.current = true;
                }}
                className="btn-base py-1 text-[12px]"
              >
                Detener
              </button>
            )}
          </div>
          {probeResults.map((r) => (
            <p key={`${r.provider}::${r.model}`} className="text-slate-300">
              <span
                className={
                  r.status === 'ok'
                    ? 'font-semibold text-emerald-300'
                    : r.status === 'substitute'
                      ? 'font-semibold text-amber-300'
                      : 'font-semibold text-rose-300'
                }
              >
                {r.secondsLabel}
                {r.speedLabel ? ` · ${r.speedLabel}` : ''}
              </span>{' '}
              {r.provider}/{r.model} ({r.kind === 'local' ? 'Local' : 'Gratis'}) — {r.detail}
            </p>
          ))}
          {probeSummary && <p className="text-slate-400">{probeSummary}</p>}
        </div>
      )}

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

// Fase 61: resumen del semáforo visible al entrar en System
// Intelligence. Consulta el Doctor determinista al montar (sin cuota
// ni claves) y declara revisando/error sin fingir un estado.
export function DoctorSummaryBar({
  activeProjectPath,
  onOpen,
}: {
  activeProjectPath: string;
  onOpen: () => void;
}) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setError('');
    fetchDoctorReport(activeProjectPath)
      .then((doctor) => {
        if (alive) setReport(doctor);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [activeProjectPath]);

  return (
    <section className="surface-panel flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-[12px]">
      <span className="flex items-center gap-1.5 font-semibold text-slate-100">
        <Stethoscope size={14} className="text-emerald-400" />
        Doctor
      </span>
      {report ? (
        <>
          <span
            className={`rounded border px-2 py-0.5 font-semibold ${STATUS_CLASS[report.overall]}`}
          >
            General: {STATUS_LABEL[report.overall]}
          </span>
          <span className="text-slate-400">
            {report.counts.ok} ok · {report.counts.warning} aviso(s) · {report.counts.error}{' '}
            error(es) · {report.counts.not_tested} no probado(s)
          </span>
        </>
      ) : error ? (
        <span className="text-rose-300">No se pudo revisar: {error}</span>
      ) : (
        <span className="flex items-center gap-1.5 text-slate-400">
          <Loader2 size={12} className="animate-spin" />
          Revisando proveedores, Ollama, historial, bóveda y preview…
        </span>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="btn-base btn-primary ml-auto py-1.5 text-[12px]"
      >
        <Stethoscope size={12} />
        Abrir Doctor
      </button>
    </section>
  );
}
