import React, { useMemo, useState } from 'react';

export interface ApplyDiffFile {
  path: string;
  action: 'create' | 'modify' | 'delete';
  exists: boolean;
  diff: string;
  contentHash: string;
  blockedReason?: string;
}

export interface AcceptedApplyFile {
  path: string;
  contentHash: string;
  deleteConfirmed?: boolean;
}

/**
 * Fase 14: revisión de diff por archivo antes de aplicar código de Chat
 * Global. Aceptar/rechazar individual; el borrado exige confirmación
 * separada; los bloqueados por guardas no se pueden aceptar.
 */
export function ApplyDiffReviewModal({
  files,
  onCancel,
  onConfirm,
}: {
  files: ApplyDiffFile[];
  onCancel: () => void;
  onConfirm: (accepted: AcceptedApplyFile[]) => void;
}) {
  const [accepted, setAccepted] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      files.map((f) => [f.path, !f.blockedReason && f.action !== 'delete'])
    )
  );
  const [deleteConfirmed, setDeleteConfirmed] = useState<Record<string, boolean>>({});
  const [openPath, setOpenPath] = useState<string>(files[0]?.path || '');

  const acceptedList = useMemo<AcceptedApplyFile[]>(
    () =>
      files
        .filter((f) => accepted[f.path] && !f.blockedReason)
        .filter((f) => f.action !== 'delete' || deleteConfirmed[f.path])
        .map((f) => ({
          path: f.path,
          contentHash: f.contentHash,
          deleteConfirmed: f.action === 'delete' ? true : undefined,
        })),
    [files, accepted, deleteConfirmed]
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="surface-panel flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border p-4">
        <div className="mb-1 text-sm font-semibold text-slate-100">
          Revisar cambios antes de aplicar
        </div>
        <p className="mb-3 text-[12px] text-slate-400">
          Nada se aplica sin tu aceptación por archivo. La aceptación queda ligada al
          contenido exacto que ves (hash). El borrado pide confirmación separada.
        </p>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {files.map((f) => (
            <div
              key={f.path}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5"
            >
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <label className="flex items-center gap-1.5 font-mono text-slate-200">
                  <input
                    type="checkbox"
                    disabled={Boolean(f.blockedReason)}
                    checked={Boolean(accepted[f.path]) && !f.blockedReason}
                    onChange={(e) =>
                      setAccepted((prev) => ({ ...prev, [f.path]: e.target.checked }))
                    }
                  />
                  {f.path}
                </label>
                <span className="rounded border border-slate-700 px-1.5 py-0.5 text-[10.5px] text-slate-300">
                  {f.action === 'delete'
                    ? 'eliminar'
                    : f.exists
                      ? 'modificar'
                      : 'crear'}
                </span>
                {f.blockedReason && (
                  <span className="text-[11px] text-rose-300">Bloqueado: {f.blockedReason}</span>
                )}
                <button
                  type="button"
                  className="ml-auto text-[11px] text-sky-400 hover:text-sky-300"
                  onClick={() => setOpenPath(openPath === f.path ? '' : f.path)}
                >
                  {openPath === f.path ? 'Ocultar diff' : 'Ver diff'}
                </button>
              </div>
              {f.action === 'delete' && !f.blockedReason && (
                <label className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-amber-300">
                  <input
                    type="checkbox"
                    checked={Boolean(deleteConfirmed[f.path])}
                    onChange={(e) =>
                      setDeleteConfirmed((prev) => ({
                        ...prev,
                        [f.path]: e.target.checked,
                      }))
                    }
                  />
                  Confirmo por separado eliminar este archivo
                </label>
              )}
              {openPath === f.path && (
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-black/40 p-2 font-mono text-[11px] leading-relaxed text-slate-300">
                  {f.diff || '(sin diferencias)'}
                </pre>
              )}
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-[12px] text-slate-400">
            {acceptedList.length} de {files.length} archivo(s) aceptado(s)
          </span>
          <div className="flex gap-2">
            <button type="button" className="btn-base px-3 py-1.5 text-[12px]" onClick={onCancel}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-base px-3 py-1.5 text-[12px]"
              disabled={acceptedList.length === 0}
              onClick={() => onConfirm(acceptedList)}
            >
              Aplicar aceptados
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
