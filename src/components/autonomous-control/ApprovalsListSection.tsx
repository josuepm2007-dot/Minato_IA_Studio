import type { Dispatch, SetStateAction } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import type { ApprovalDetailRecord } from '../AutonomousApprovalPanel';
import { statusPillClasses } from './helpers';

interface ApprovalsListSectionProps {
  pendingApprovalsCount: number;
  loadDashboard: () => Promise<void>;
  loading: boolean;
  pendingApprovals: ApprovalDetailRecord[];
  approvals: ApprovalDetailRecord[];
  setApprovalFilter: Dispatch<SetStateAction<"pending" | "approved" | "rejected" | "expired" | "all">>;
  approvalFilter: "pending" | "approved" | "rejected" | "expired" | "all";
  approvalError: string | null;
  filteredApprovals: ApprovalDetailRecord[];
  selectedApproval: ApprovalDetailRecord | null;
  handleOpenApprovalDetail: (id: string, switchToTab?: boolean) => Promise<void>;
  approvalLoadingId: string | null;
  resolvingApprovalId: string | null;
  getApprovalMismatchMessage: (apr: ApprovalDetailRecord) => string | null;
  handleResolveApproval: (id: string, decision: "approved" | "rejected") => Promise<void>;
}

export function ApprovalsListSection({
  pendingApprovalsCount,
  loadDashboard,
  loading,
  pendingApprovals,
  approvals,
  setApprovalFilter,
  approvalFilter,
  approvalError,
  filteredApprovals,
  selectedApproval,
  handleOpenApprovalDetail,
  approvalLoadingId,
  resolvingApprovalId,
  getApprovalMismatchMessage,
  handleResolveApproval,
}: ApprovalsListSectionProps) {
  return (
    <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldAlert size={16} className="text-amber-300" />
            Centro de Aprobaciones ({pendingApprovalsCount} pendiente(s))
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Inspecciona agente, herramientas, riesgo, recursos afectados y tarea vinculada antes de autorizar o rechazar. Ninguna operación sensible se ejecuta automáticamente.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          Actualizar solicitudes
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'pending', label: `Pendientes (${pendingApprovals.length})` },
            { id: 'approved', label: 'Aprobadas' },
            { id: 'rejected', label: 'Rechazadas' },
            { id: 'expired', label: 'Expiradas' },
            { id: 'all', label: `Todas (${approvals.length})` },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setApprovalFilter(f.id)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              approvalFilter === f.id
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {approvalError && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
          {approvalError}
        </div>
      )}

      {filteredApprovals.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400">
          No hay solicitudes en el filtro seleccionado ({approvalFilter}).
        </div>
      ) : (
        <div className="space-y-3">
          {filteredApprovals.map((apr) => {
            const isSelected = selectedApproval?.id === apr.id;
            return (
              <div
                key={apr.id}
                role="button"
                tabIndex={0}
                onClick={() => void handleOpenApprovalDetail(apr.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void handleOpenApprovalDetail(apr.id);
                  }
                }}
                className={`flex cursor-pointer flex-col gap-3 rounded-xl border p-4 transition sm:flex-row sm:items-center sm:justify-between ${
                  isSelected
                    ? 'border-amber-400/60 bg-amber-500/10'
                    : 'border-white/10 bg-black/25 hover:border-amber-400/35 hover:bg-white/[0.04]'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-white">{apr.title}</span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${statusPillClasses(apr.status)}`}>
                      {apr.status}
                    </span>
                    <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-200">
                      {apr.riskLevel}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">{apr.id}</span>
                  </div>
                  <div className="break-words text-[11px] text-slate-300">
                    {apr.description}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Categoría: <span className="font-mono text-violet-200">{apr.category}</span> · Recurso:{' '}
                    <span className="font-mono text-cyan-200">{apr.target}</span> ·{' '}
                    {new Date(apr.createdAt).toLocaleString()}
                  </div>
                </div>
                <div
                  className="flex shrink-0 flex-wrap gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenApprovalDetail(apr.id)}
                    className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                  >
                    {approvalLoadingId === apr.id ? 'Cargando...' : 'Ver detalle'}
                  </button>
                  {apr.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        disabled={
                          resolvingApprovalId === apr.id ||
                          Boolean(getApprovalMismatchMessage(apr))
                        }
                        title={getApprovalMismatchMessage(apr) || undefined}
                        onClick={() => void handleResolveApproval(apr.id, 'approved')}
                        className="rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
                      >
                        Aprobar
                      </button>
                      <button
                        type="button"
                        disabled={
                          resolvingApprovalId === apr.id ||
                          Boolean(getApprovalMismatchMessage(apr))
                        }
                        title={getApprovalMismatchMessage(apr) || undefined}
                        onClick={() => void handleResolveApproval(apr.id, 'rejected')}
                        className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/30 disabled:opacity-50"
                      >
                        Rechazar
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
