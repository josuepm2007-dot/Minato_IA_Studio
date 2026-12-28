import type { Dispatch, SetStateAction } from 'react';
import { Activity, CheckCircle2, FileCheck2, Loader2, XCircle } from 'lucide-react';
import { statusPillClasses } from './helpers';
import type {
  DashboardSnapshot,
  ExternalRepoAuditEntry,
  LiveSseEventItem,
  ProviderStatusInfo,
  SubTab,
  TaskRecord,
} from './types';

interface DashboardTelemetrySectionProps {
  v46Stats: {
    dispatchesCount: number;
    toolsReadyCount: number;
    toolsUnavailableCount: number;
    multiAgentRunsCount: number;
    simulatedRunsCount: number;
    skillRunsCount: number;
    skillsVerifiedCount: number;
    workerStage: string;
    workerDetected: boolean;
    workerRealBinaryVerified: boolean;
  } | null;
  providerStatus: ProviderStatusInfo | null;
  snapshot: DashboardSnapshot;
  liveEvents: LiveSseEventItem[];
  tasks: TaskRecord[];
  setSubTab: Dispatch<SetStateAction<SubTab>>;
  handleOpenReceipt: (taskId: string) => Promise<void>;
  receiptLoadingId: string | null;
  repoAudit: ExternalRepoAuditEntry[];
}

export function DashboardTelemetrySection({
  v46Stats,
  providerStatus,
  snapshot,
  liveEvents,
  tasks,
  setSubTab,
  handleOpenReceipt,
  receiptLoadingId,
  repoAudit,
}: DashboardTelemetrySectionProps) {
  return (
    <>
      {/* MINATO 4.6.0 Real Execution Telemetry */}
      {v46Stats && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-white">
              Ejecución Real & Telemetría (MINATO 4.6.0)
            </span>
            <span className="text-xs text-slate-400">
              Readiness y evidencias verificables directamente del backend
            </span>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5 sm:gap-5">
            <div className="flex h-full flex-col justify-between rounded-xl border border-white/10 bg-black/25 p-4">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Dispatcher 3.0
              </div>
              <div className="mt-2 font-display text-xl font-semibold text-cyan-300">
                {v46Stats.toolsReadyCount} READY
              </div>
              <div className="mt-1.5 text-[11px] text-slate-400">
                {v46Stats.toolsUnavailableCount} no disp. · {v46Stats.dispatchesCount} ejecuciones
              </div>
            </div>
            <div className="flex h-full flex-col justify-between rounded-xl border border-white/10 bg-black/25 p-4">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Multi-Agent 3.0
              </div>
              <div className="mt-2 font-display text-xl font-semibold text-violet-300">
                {v46Stats.multiAgentRunsCount}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-400">
                {v46Stats.simulatedRunsCount > 0
                  ? `${v46Stats.simulatedRunsCount} simulada(s)`
                  : 'ejecuciones DAG auditadas'}
              </div>
            </div>
            <div className="flex h-full flex-col justify-between rounded-xl border border-white/10 bg-black/25 p-4">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Skill Engine 3.0
              </div>
              <div className="mt-2 font-display text-xl font-semibold text-emerald-300">
                {v46Stats.skillsVerifiedCount} verif.
              </div>
              <div className="mt-1.5 text-[11px] text-slate-400">
                {v46Stats.skillRunsCount} ciclos de vida auditados
              </div>
            </div>
            <div className="flex h-full flex-col justify-between rounded-xl border border-white/10 bg-black/25 p-4">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                ProviderRegistry
              </div>
              <div className="mt-2 font-display text-xl font-semibold text-slate-100">
                {providerStatus ? providerStatus.availableProviders.length : '—'} activos
              </div>
              <div className="mt-1.5 truncate text-[11px] text-slate-400">
                {providerStatus
                  ? providerStatus.availableProviders.length > 0
                    ? providerStatus.availableProviders.join(', ')
                    : 'solo herramientas locales'
                  : 'consultando /api/status'}
              </div>
            </div>
            <div className="flex h-full flex-col justify-between rounded-xl border border-white/10 bg-black/25 p-4">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                computer-use-linux
              </div>
              <div className="mt-2 text-sm font-semibold text-slate-100">
                {v46Stats.workerStage}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-400">
                {v46Stats.workerRealBinaryVerified
                  ? 'binario Rust verificado'
                  : v46Stats.workerDetected
                    ? 'binario detectado (no verificado)'
                    : 'worker externo ausente'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Two-column layout: Live Activity / SSE + Execution History with Receipt 3.0 */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-white">
              <Activity size={16} className="text-cyan-300" /> Actividad reciente & Stream
            </span>
            <span className="text-[11px] text-slate-400">
              Perfil: {snapshot.limits.description}
            </span>
          </div>

          {liveEvents.length > 0 && (
            <div className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-500/5 p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-200">
                Últimos eventos SSE en tiempo real
              </div>
              {liveEvents.slice(0, 4).map((ev) => (
                <div
                  key={ev.eventId}
                  className="flex items-center justify-between gap-2 text-[11px] text-emerald-100/90"
                >
                  <span className="min-w-0 truncate">{ev.summary}</span>
                  <span className="shrink-0 font-mono text-[10px] text-emerald-300/75">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 flex-1 space-y-2.5">
            {snapshot.recentActivity.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                Sin actividad autónoma registrada aún.
              </div>
            ) : (
              snapshot.recentActivity.slice(0, 7).map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div>
                      <span className="font-semibold text-violet-200">{a.engine}</span>
                      <span className="mx-1.5 text-slate-500">·</span>
                      <span className="text-slate-200">{a.action}</span>
                    </div>
                    <div className="mt-1 truncate text-[11px] text-slate-400">{a.detail}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(a.status)}`}
                  >
                    {a.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileCheck2 size={16} className="text-violet-300" /> Historial & Evidencias ({tasks.length})
            </span>
            <button
              type="button"
              onClick={() => setSubTab('logs')}
              className="text-[11px] font-medium text-cyan-300 transition hover:text-cyan-200"
            >
              Ver todo →
            </button>
          </div>

          <div className="mt-4 flex-1 space-y-2.5">
            {tasks.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No hay ejecuciones verificables registradas todavía.
              </div>
            ) : (
              tasks.slice(0, 6).map((t) => (
                <div
                  key={t.id}
                  className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-black/25 p-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="break-words font-semibold text-white">{t.goal}</div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {t.agentName} · {t.engine} · {t.durationMs} ms · {t.evidences.length} ev
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(t.status)}`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      {t.verified ? (
                        <CheckCircle2 size={12} className="text-emerald-400" />
                      ) : (
                        <XCircle size={12} className="text-amber-400" />
                      )}
                      {t.verified ? 'Verificado' : 'Sin verificación completa'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleOpenReceipt(t.id)}
                      disabled={receiptLoadingId === t.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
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
              ))
            )}
          </div>
        </div>
      </div>

      {/* External Repository Audit Matrix */}
      {repoAudit.length > 0 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-white">
              Auditoría de repositorios externos ({repoAudit.length})
            </span>
            <span className="text-xs text-slate-400">Estado real en workspace</span>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 sm:gap-5">
            {repoAudit.map((repo) => (
              <div
                key={repo.name}
                className="flex h-full flex-col space-y-2 rounded-xl border border-white/10 bg-black/25 p-4 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{repo.name}</span>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusPillClasses(repo.auditStatus === 'AUDITED' ? 'COMPLETED' : repo.status === 'NOT_PRESENT' ? 'PENDING' : 'COMPLETED')}`}
                  >
                    {repo.auditStatus === 'AUDITED' ? 'AUDITED' : repo.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Licencia: {repo.license}
                  {typeof repo.fileCount === 'number'
                    ? ` · ${repo.fileCount.toLocaleString()} archivos`
                    : ''}
                  {` · ${repo.hardwareFit}`}
                </div>
                {repo.stack && (
                  <div className="text-[11px] text-cyan-200/85">{repo.stack}</div>
                )}
                <div className="flex-1 text-[11px] leading-relaxed text-slate-300">
                  {repo.decision}
                </div>
                {repo.integrationProposal && (
                  <div className="text-[10px] text-slate-400">{repo.integrationProposal}</div>
                )}
                {repo.url && /^https?:\/\//i.test(repo.url) && (
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block break-all text-[10px] text-cyan-300 underline decoration-cyan-500/40 hover:text-cyan-200"
                  >
                    {repo.url}
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
