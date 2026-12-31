import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw } from 'lucide-react';
import type {
  SelfUpdateApplyResult,
  SelfUpdateStatus,
} from '../../shared/selfUpdate';
import { apiFetch, readJsonResponse } from '../utils/http';

// Fase 45 · Actualizador en un clic del propio MINATO, junto al Doctor.
// «Buscar actualizaciones» solo declara estado (git fetch de referencias
// remotas; no toca rama ni archivos). «Actualizar ahora» exige una
// confirmación explícita que declara qué pasará, y el servidor re-comprueba
// fresco: con cambios locales sin guardar o divergencia bloquea listando
// la causa, jamás descarta trabajo. Solo fast-forward. El reinicio del
// servidor es manual y se declara paso a paso, sin fingirlo automático.
export function SelfUpdatePanel() {
  const [status, setStatus] = useState<SelfUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<SelfUpdateApplyResult | null>(null);
  const [error, setError] = useState('');

  const checkUpdates = async () => {
    setChecking(true);
    setError('');
    setConfirming(false);
    setResult(null);
    try {
      const res = await apiFetch('/api/intelligence/update/status');
      const data = await readJsonResponse<{ status: SelfUpdateStatus }>(
        res,
        'No se pudo consultar si hay actualizaciones.'
      );
      setStatus(data.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const applyUpdate = async () => {
    setApplying(true);
    setError('');
    try {
      const res = await apiFetch('/api/intelligence/update/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Este clic, tras el aviso de qué pasará, ES la confirmación.
        body: JSON.stringify({ confirm: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: SelfUpdateApplyResult;
        error?: string;
      };
      if (data.result) {
        setResult(data.result);
        setStatus(data.result.status);
        setConfirming(false);
      } else {
        setError(data.error || 'La actualización no se pudo aplicar.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const dirtyKindLabel = (kind: string): string =>
    ({
      modified: 'modificado',
      untracked: 'sin seguimiento',
      added: 'nuevo en índice',
      deleted: 'borrado',
      renamed: 'renombrado',
      conflicted: 'en conflicto',
      other: 'cambiado',
    })[kind] || kind;

  return (
    <section className="surface-panel space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-slate-100">
            <Download size={15} className="text-sky-400" />
            Actualizar MINATO en un clic
          </h3>
          <p className="text-[12px] text-slate-400">
            Solo el propio MINATO, nunca tus proyectos. Buscar no toca nada; actualizar es solo
            fast-forward y jamás descarta tus cambios locales.
          </p>
        </div>
        <button
          type="button"
          disabled={checking || applying}
          onClick={() => void checkUpdates()}
          className="btn-base btn-primary py-1.5 text-[12px]"
        >
          {checking ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          Buscar actualizaciones
        </button>
      </div>

      {error && <div className="text-[12px] text-rose-300">{error}</div>}

      {status && (
        <div className="space-y-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[12px]">
          <p className="text-slate-200">
            {status.isGitRepo ? (
              <>
                Rama <strong>{status.branch ?? '— (HEAD desacoplado)'}</strong> · commit local{' '}
                <strong>{status.headShort ?? 'sin commit'}</strong>
                {status.upstream ? (
                  <>
                    {' '}· sigue a <strong>{status.upstream}</strong>
                  </>
                ) : null}
                {status.behind !== null && status.ahead !== null ? (
                  <>
                    {' '}· <strong>{status.behind}</strong> commit(s) por bajar,{' '}
                    <strong>{status.ahead}</strong> local(es) sin publicar
                  </>
                ) : (
                  <> · no se pudo saber cuántos commits faltan</>
                )}
              </>
            ) : (
              'Esta copia de MINATO no es un clon git actualizable.'
            )}
          </p>
          {status.remoteUrlRedacted && (
            <p className="text-slate-400">Remoto origin: {status.remoteUrlRedacted}</p>
          )}
          {status.fetch.attempted && !status.fetch.ok && (
            <p className="flex items-start gap-1 text-amber-300">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              No se pudo consultar el remoto (¿sin red?): {status.fetch.error}
            </p>
          )}
          {status.dirty.count > 0 && (
            <div className="space-y-1">
              <p className="font-semibold text-amber-200">
                ⚠️ {status.dirty.count} cambio(s) local(es) sin guardar — la actualización está
                bloqueada hasta que los guardes, muevas o borres tú:
              </p>
              <ul className="list-inside list-disc text-slate-300">
                {status.dirty.files.map((f) => (
                  <li key={`${f.code}-${f.path}`}>
                    {f.path} ({dirtyKindLabel(f.kind)})
                  </li>
                ))}
              </ul>
              {status.dirty.truncated && (
                <p className="text-slate-400">
                  …y más (lista acotada a {status.dirty.files.length} de {status.dirty.count}).
                </p>
              )}
            </div>
          )}
          {status.blockers
            .filter((b) => b.code !== 'dirty_worktree')
            .map((b) => (
              <p key={b.code} className="text-slate-300">
                {b.code === 'up_to_date' || b.code === 'ahead_only' ? (
                  <CheckCircle2 size={13} className="mr-1 inline text-emerald-400" />
                ) : (
                  <AlertTriangle size={13} className="mr-1 inline text-amber-400" />
                )}
                {b.detail}
              </p>
            ))}
          <p className="text-[11px] text-slate-400">{status.declarations.join(' ')}</p>

          {status.canUpdate && !confirming && !applying && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="btn-base btn-primary py-1.5 text-[12px]"
            >
              <Download size={12} />
              Actualizar ahora ({status.behind} commit(s))
            </button>
          )}

          {status.canUpdate && confirming && (
            <div className="space-y-2 rounded border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="font-semibold text-amber-200">⚠️ Confirmar actualización</p>
              <p className="text-slate-200">
                Pasará esto: MINATO bajará {status.behind} commit(s) de {status.upstream} con{' '}
                <code>git pull --ff-only</code> sobre la rama {status.branch} (de{' '}
                {status.headShort} en adelante). No se descarta ningún cambio local —si aparece
                alguno, se bloquea— y si la rama hubiera divergido, también se bloquea. El código
                nuevo no correrá hasta que reinicies el servidor a mano (Ctrl+C +{' '}
                <code>npm run dev</code>) y recargues esta página, que puede tardar unos segundos
                en responder.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void applyUpdate()}
                  className="btn-base btn-primary py-1.5 text-[12px]"
                >
                  {applying ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                  Sí, actualizar MINATO ahora
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setConfirming(false)}
                  className="btn-base py-1.5 text-[12px]"
                >
                  Cancelar (no tocar nada)
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {result && (
        <div
          className={`space-y-2 rounded border p-3 text-[12px] ${
            result.ok
              ? 'border-emerald-500/35 bg-emerald-500/10'
              : 'border-rose-500/40 bg-rose-500/10'
          }`}
        >
          <p className="text-slate-100">{result.detail}</p>
          {result.updated && result.changedFiles.length > 0 && (
            <p className="text-slate-300">
              Archivos cambiados ({result.changedFiles.length}
              {result.changedFilesTruncated ? '+, lista acotada' : ''}):{' '}
              {result.changedFiles.join(', ')}
            </p>
          )}
          {result.updated && (
            <div className="space-y-1 text-slate-200">
              <p className="font-semibold">Reinicio manual (no automático):</p>
              <ol className="list-inside list-decimal">
                {result.restart.manualSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className="text-[11px] text-slate-400">{result.restart.note}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
