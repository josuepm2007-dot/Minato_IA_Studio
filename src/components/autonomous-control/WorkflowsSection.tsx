import type { Dispatch, SetStateAction } from 'react';
import { FolderKanban, Play, Plus } from 'lucide-react';
import type { PlanContextBinding } from '../../utils/autonomousPlanState';
import { statusPillClasses } from './helpers';
import type { OrganizeProposal, SchedulerStatus, WorkflowDef, WorkflowRun } from './types';

interface WorkflowsSectionProps {
  recording: { recording: boolean; name?: string; stepCount: number };
  newWfName: string;
  setNewWfName: Dispatch<SetStateAction<string>>;
  newWfUrl: string;
  setNewWfUrl: Dispatch<SetStateAction<string>>;
  handleCreateWorkflow: () => Promise<void>;
  orgPath: string;
  setOrgPath: Dispatch<SetStateAction<string>>;
  handleProposeOrganize: () => Promise<void>;
  orgProposal: { proposal: OrganizeProposal; approvalId: string; context: PlanContextBinding } | null;
  handleExecuteOrganize: () => Promise<void>;
  schedulerStatus: SchedulerStatus | null;
  workflows: WorkflowDef[];
  handleRunWorkflow: (id: string) => Promise<void>;
  workflowRuns: WorkflowRun[];
  handleResumeRun: (runId: string, approvalId?: string) => Promise<void>;
}

export function WorkflowsSection({
  recording,
  newWfName,
  setNewWfName,
  newWfUrl,
  setNewWfUrl,
  handleCreateWorkflow,
  orgPath,
  setOrgPath,
  handleProposeOrganize,
  orgProposal,
  handleExecuteOrganize,
  schedulerStatus,
  workflows,
  handleRunWorkflow,
  workflowRuns,
  handleResumeRun,
}: WorkflowsSectionProps) {
  return (
    <div className="space-y-7">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Crear flujo reutilizable</h3>
            {recording.recording && (
              <span className="text-[11px] text-rose-300">
                Grabando ({recording.stepCount})
              </span>
            )}
          </div>
          <input
            type="text"
            value={newWfName}
            onChange={(e) => setNewWfName(e.target.value)}
            placeholder="Nombre del procedimiento..."
            className="field-input w-full rounded-xl px-4 py-2.5 text-xs text-white placeholder:text-slate-500"
          />
          <input
            type="url"
            value={newWfUrl}
            onChange={(e) => setNewWfUrl(e.target.value)}
            placeholder="URL inicial del paso browser_open"
            className="field-input w-full rounded-xl px-4 py-2.5 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={handleCreateWorkflow}
            className="mt-auto inline-flex w-fit items-center gap-2 rounded-xl border border-violet-400/40 bg-violet-500/20 px-4 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/30"
          >
            <Plus size={13} /> Guardar flujo
          </button>
        </div>

        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6 space-y-3.5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <FolderKanban size={15} className="text-cyan-300" /> Organizar archivos por categoría (Sandbox)
          </h3>
          <p className="text-xs leading-relaxed text-slate-400">
            Analiza nombres y extensiones sin mover nada hasta recibir aprobación explícita y verifica SHA-256 tras cada movimiento.
          </p>
          <div className="flex gap-2.5">
            <input
              type="text"
              value={orgPath}
              onChange={(e) => setOrgPath(e.target.value)}
              placeholder="Ruta relativa en workspace (ej: .)"
              className="field-input flex-1 rounded-xl px-4 py-2.5 text-xs text-white"
            />
            <button
              type="button"
              onClick={handleProposeOrganize}
              className="shrink-0 rounded-xl border border-cyan-400/40 bg-cyan-500/20 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/30"
            >
              Analizar
            </button>
          </div>
          {orgProposal && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs space-y-2.5">
              <div className="font-semibold text-amber-200">
                Propuesta: {orgProposal.proposal.totalFilesScanned} archivo(s) en{' '}
                {Object.keys(orgProposal.proposal.categories).length} categoría(s)
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-200">
                {Object.entries(orgProposal.proposal.categories).map(([cat, count]) => (
                  <span
                    key={cat}
                    className="rounded-md border border-white/15 bg-black/30 px-2.5 py-0.5"
                  >
                    {cat}: {count}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={handleExecuteOrganize}
                className="rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30"
              >
                Aprobar y ejecutar
              </button>
            </div>
          )}
        </div>
      </div>

      {schedulerStatus && (
        <div className="glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5 sm:p-6 text-xs">
          <div>
            <div className="font-semibold text-white">
              Planificador persistente (recuperación tras reinicio)
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {schedulerStatus.scheduledActive} flujo(s) programado(s) activo(s) ·{' '}
              {schedulerStatus.recoveredOverdueCount} atrasado(s) recuperado(s)
            </div>
          </div>
          {schedulerStatus.schedules.length > 0 && (
            <div className="flex flex-wrap gap-2 text-[10px]">
              {schedulerStatus.schedules.map((s) => (
                <span
                  key={s.id}
                  className={`rounded-md border px-2.5 py-1 ${
                    s.overdue
                      ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                      : 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200'
                  }`}
                >
                  {s.name}: {s.nextRunAt ? new Date(s.nextRunAt).toLocaleTimeString() : 'sin fecha'}
                  {s.overdue ? ' (atrasado)' : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="glass-card rounded-2xl p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-white">
          Flujos guardados ({workflows.length})
        </h3>
        <div className="mt-4">
          {workflows.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              No hay flujos guardados todavía.
            </div>
          ) : (
            <div className="space-y-3">
              {workflows.map((wf) => (
                <div
                  key={wf.id}
                  className="flex flex-col gap-3 rounded-xl border border-white/10 bg-black/25 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white">{wf.name}</div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      {wf.steps.length} paso(s) · {wf.runCount} ejecución(es) · Último estado:{' '}
                      {wf.lastStatus || 'N/A'}
                      {wf.nextRunAt ? ` · Próx: ${new Date(wf.nextRunAt).toLocaleString()}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRunWorkflow(wf.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/30"
                  >
                    <Play size={12} /> Ejecutar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {workflowRuns.length > 0 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-white">Ejecuciones recientes</h3>
          <div className="mt-4 space-y-3">
            {workflowRuns.slice(0, 8).map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">{r.workflowName}</span>
                  <div className="flex items-center gap-2">
                    {(r.status === 'WAITING_APPROVAL' ||
                      r.status === 'PARTIALLY_COMPLETED' ||
                      r.status === 'FAILED') &&
                      r.checkpoint && (
                        <button
                          type="button"
                          onClick={() => handleResumeRun(r.id, r.pendingApprovalId)}
                          className="rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-[10px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                        >
                          Reanudar desde checkpoint
                        </button>
                      )}
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(r.status)}`}
                    >
                      {r.status}
                    </span>
                  </div>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  {r.stepResults.length} paso(s) · {r.durationMs} ms
                  {r.checkpoint ? ` · checkpoint paso ${r.checkpoint.nextStepIndex + 1}` : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
