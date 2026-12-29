import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, Gift, RefreshCw, X } from 'lucide-react';
import { apiFetch, readJsonResponse } from '../../utils/http';

// Fase 16 · Catálogo vivo: propone proveedores gratuitos nuevos.
// Nada se activa solo: aprobar crea el proveedor deshabilitado y sin
// clave; la clave entra por la bóveda y la prueba es la de Proveedores.

interface LiveCatalogProposal {
  id: string;
  name: string;
  source: string;
  baseUrl: string;
  signupUrl: string;
  models: string[];
  freeKind: 'permanent' | 'rate_limited' | 'trial' | 'promo';
  warnings: string[];
  notes: string;
  limits: string;
}

interface LiveCatalogView {
  fetchedAt: string;
  attribution: string[];
  fromSnapshot: boolean;
  proposals: LiveCatalogProposal[];
  approvedActive: string[];
  approvedGone: string[];
}

const KIND_LABEL: Record<LiveCatalogProposal['freeKind'], string> = {
  permanent: 'Gratis permanente',
  rate_limited: 'Gratis con límites',
  trial: 'Prueba temporal',
  promo: 'Promo temporal',
};

export function LiveCatalogSection({ onApproved }: { onApproved?: () => void }) {
  const [view, setView] = useState<LiveCatalogView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (refresh: boolean) => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch(
        `/api/providers/live-catalog${refresh ? '?refresh=1' : ''}`
      );
      setView(await readJsonResponse<LiveCatalogView>(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const act = async (path: string, id: string) => {
    setBusy(true);
    try {
      const res = await apiFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await readJsonResponse<{ view: LiveCatalogView }>(res);
      setView(data.view);
      if (path.endsWith('/approve')) onApproved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!view && !error) return null;

  return (
    <section className="border-b border-[var(--border-hairline)] px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-100">
          <Gift size={14} className="text-emerald-400" />
          Nuevos en el catálogo
          {view ? (
            <span className="text-[11px] font-normal text-slate-400">
              {view.proposals.length} propuesta(s)
              {view.fromSnapshot && view.fetchedAt
                ? ` · copia local del ${new Date(view.fetchedAt).toLocaleDateString()}`
                : ''}
            </span>
          ) : null}
        </h3>
        <button
          type="button"
          disabled={busy}
          onClick={() => void load(true)}
          className="btn-base inline-flex items-center gap-1.5 text-[12px]"
        >
          <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />
          Revisar catálogo
        </button>
      </div>
      <p className="mt-1 text-[12px] text-slate-400">
        Proveedores gratuitos que MINATO no tiene todavía. Nada se activa solo:
        si apruebas uno, nace deshabilitado y sin clave; tú pegas tu clave en
        la bóveda y lo pruebas. Fuentes:{' '}
        {view?.attribution.join(' · ') || 'mnfst (CC0) · surendranb (MIT)'}.
      </p>
      {error ? <p className="mt-2 text-[12px] text-red-300">{error}</p> : null}
      {view && view.approvedGone.length > 0 ? (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-amber-300">
          <AlertTriangle size={12} />
          Fuera de automático (ya no están en el catálogo gratuito):{' '}
          {view.approvedGone.join(', ')}. Su clave e historial se conservan.
        </p>
      ) : null}
      <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {view?.proposals.slice(0, 12).map((p) => (
          <article
            key={p.id}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-[13px] font-semibold text-slate-100">{p.name}</h4>
                <span
                  className={`text-[11px] ${
                    p.freeKind === 'trial' || p.freeKind === 'promo'
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                  }`}
                >
                  {KIND_LABEL[p.freeKind]}
                  {p.limits ? ` · ${p.limits}` : ''}
                </span>
              </div>
              {p.signupUrl ? (
                <a
                  href={p.signupUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-sky-200"
                >
                  Obtener clave <ExternalLink size={11} />
                </a>
              ) : null}
            </div>
            {p.models.length > 0 ? (
              <p className="mt-1 truncate text-[11px] text-slate-400" title={p.models.join(', ')}>
                {p.models.slice(0, 3).join(' · ')}
              </p>
            ) : null}
            {p.warnings.map((w) => (
              <p key={w} className="mt-1 inline-flex items-center gap-1 text-[11px] text-amber-300">
                <AlertTriangle size={11} /> {w}
              </p>
            ))}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void act('/api/providers/live-catalog/approve', p.id)}
                className="btn-base inline-flex items-center gap-1 text-[12px]"
              >
                <Check size={12} /> Aprobar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void act('/api/providers/live-catalog/dismiss', p.id)}
                className="btn-base inline-flex items-center gap-1 text-[12px]"
              >
                <X size={12} /> Descartar
              </button>
            </div>
          </article>
        ))}
      </div>
      {view && view.proposals.length === 0 ? (
        <p className="mt-2 text-[12px] text-slate-400">
          Sin propuestas nuevas: ya tienes todo lo del catálogo o lo descartaste.
        </p>
      ) : null}
    </section>
  );
}
