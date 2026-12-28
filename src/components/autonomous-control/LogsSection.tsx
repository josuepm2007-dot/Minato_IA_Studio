import type { Dispatch, RefObject, SetStateAction } from 'react';
import { CheckCircle2, FileCheck2, Loader2, XCircle } from 'lucide-react';
import {
  AutonomousReceiptPanel,
  type ExecutionReceiptView,
} from '../AutonomousReceiptPanel';
import { statusPillClasses } from './helpers';
import type { ActivityEntry, TaskRecord } from './types';

interface LogsSectionProps {
  activityLogs: ActivityEntry[];
  logEngineFilter: string;
  setLogEngineFilter: Dispatch<SetStateAction<string>>;
  logStatusFilter: string;
  setLogStatusFilter: Dispatch<SetStateAction<string>>;
  logQueryFilter: string;
  setLogQueryFilter: Dispatch<SetStateAction<string>>;
  loadTasks: (opts?: { engine?: string; status?: string; q?: string }) => Promise<void>;
  activeReceipt: ExecutionReceiptView | null;
  receiptSectionRef: RefObject<HTMLDivElement | null>;
  setActiveReceipt: Dispatch<SetStateAction<ExecutionReceiptView | null>>;
  taskHistorySectionRef: RefObject<HTMLDivElement | null>;
  filteredTasks: TaskRecord[];
  taskStatusFilter: "all" | "active" | "completed" | "partial" | "failed" | "cancelled";
  tasks: TaskRecord[];
  taskCounts: { all: number; active: number; completed: number; partial: number; failed: number; cancelled: number };
  setTaskStatusFilter: Dispatch<SetStateAction<"all" | "active" | "completed" | "partial" | "failed" | "cancelled">>;
  handleOpenReceipt: (taskId: string) => Promise<void>;
  receiptLoadingId: string | null;
}

export function LogsSection({
  activityLogs,
  logEngineFilter,
  setLogEngineFilter,
  logStatusFilter,
  setLogStatusFilter,
  logQueryFilter,
  setLogQueryFilter,
  loadTasks,
  activeReceipt,
  receiptSectionRef,
  setActiveReceipt,
  taskHistorySectionRef,
  filteredTasks,
  taskStatusFilter,
  tasks,
  taskCounts,
  setTaskStatusFilter,
  handleOpenReceipt,
  receiptLoadingId,
}: LogsSectionProps) {
  return (
    <div className="space-y-7">
      <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">
            Eventos de actividad ({activityLogs.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            <select
              value={logEngineFilter}
              onChange={(e) => setLogEngineFilter(e.target.value)}
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white"
            >
              <option value="">Todos los motores</option>
              <option value="computer_use">computer_use</option>
              <option value="browser">browser</option>
              <option value="workflow">workflow</option>
              <option value="mcp">mcp</option>
              <option value="acp">acp</option>
              <option value="permission">permission</option>
              <option value="recovery">recovery</option>
            </select>
            <select
              value={logStatusFilter}
              onChange={(e) => setLogStatusFilter(e.target.value)}
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white"
            >
              <option value="">Todos los estados</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="WAITING_APPROVAL">WAITING_APPROVAL</option>
              <option value="PARTIALLY_COMPLETED">PARTIALLY_COMPLETED</option>
              <option value="FAILED">FAILED</option>
            </select>
            <input
              type="text"
              value={logQueryFilter}
              onChange={(e) => setLogQueryFilter(e.target.value)}
              placeholder="Filtrar texto..."
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white"
            />
            <button
              type="button"
              onClick={() => loadTasks()}
              className="rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
            >
              Aplicar
            </button>
          </div>
        </div>
        {activityLogs.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            Sin eventos que coincidan con el filtro.
          </div>
        ) : (
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {activityLogs.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div>
                    <span className="font-semibold text-violet-200">{a.engine}</span>
                    <span className="mx-1.5 text-slate-500">·</span>
                    <span className="text-slate-200">{a.action}</span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-slate-400">
                    {a.agentName} — {a.detail}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(a.status)}`}
                >
                  {a.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {activeReceipt && (
        <div ref={receiptSectionRef}>
          <AutonomousReceiptPanel
            receipt={activeReceipt}
            onClose={() => setActiveReceipt(null)}
          />
        </div>
      )}

      <div ref={taskHistorySectionRef} className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">
            Historial verificable de tareas ({filteredTasks.length}
            {taskStatusFilter !== 'all' ? ` de ${tasks.length}` : ''})
          </h3>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'all', label: `Todas (${taskCounts.all})` },
                { id: 'active', label: `Activas (${taskCounts.active})` },
                { id: 'completed', label: `Completadas (${taskCounts.completed})` },
                { id: 'partial', label: `Parciales (${taskCounts.partial})` },
                { id: 'failed', label: `Fallidas (${taskCounts.failed})` },
                { id: 'cancelled', label: `Canceladas (${taskCounts.cancelled})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTaskStatusFilter(f.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  taskStatusFilter === f.id
                    ? f.id === 'completed'
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                      : f.id === 'failed'
                        ? 'border-rose-400/50 bg-rose-500/20 text-rose-100'
                        : f.id === 'active'
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                          : 'border-violet-400/50 bg-violet-500/20 text-violet-100'
                    : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          {filteredTasks.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 space-y-2">
              <div>
                {tasks.length === 0
                  ? 'No hay ejecuciones verificables registradas todavía.'
                  : 'No hay tareas en el filtro seleccionado.'}
              </div>
              {taskStatusFilter !== 'all' && tasks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTaskStatusFilter('all')}
                  className="rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-1 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/25"
                >
                  Ver todas ({tasks.length})
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTasks.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-white/10 bg-black/25 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="break-words font-semibold text-white">{t.goal}</div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {t.agentName} · {t.engine} · {t.durationMs} ms · {t.evidences.length}{' '}
                        evidencia(s)
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {t.verified ? (
                        <CheckCircle2 size={14} className="text-emerald-400" />
                      ) : (
                        <XCircle size={14} className="text-amber-400" />
                      )}
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(t.status)}`}
                      >
                        {t.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenReceipt(t.id)}
                        disabled={receiptLoadingId === t.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        {receiptLoadingId === t.id ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <FileCheck2 size={11} />
                        )}
                        Receipt 3.0
                      </button>
                    </div>
                  </div>
                  {t.resultSummary && (
                    <div className="mt-2 break-words text-[11px] leading-relaxed text-slate-300">
                      {t.resultSummary}
                    </div>
                  )}
                  {t.errors.length > 0 && (
                    <div className="mt-1.5 break-words text-[11px] text-rose-300">
                      {t.errors.join(' | ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
