import type { Dispatch, SetStateAction } from 'react';
import { FileCheck2, ShieldAlert } from 'lucide-react';
import type { ExecutionReceiptView } from '../AutonomousReceiptPanel';
import { statusPillClasses } from './helpers';
import type { UniversalExecutionResult } from './types';

interface UniversalResultSectionProps {
  universalResult: UniversalExecutionResult;
  setActiveReceipt: Dispatch<SetStateAction<ExecutionReceiptView | null>>;
  handleOpenReceipt: (taskId: string) => Promise<void>;
}

export function UniversalResultSection({
  universalResult,
  setActiveReceipt,
  handleOpenReceipt,
}: UniversalResultSectionProps) {
  return (
    <div className="rounded-xl border border-cyan-400/25 bg-black/35 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-white">
              {universalResult.summary}
            </span>
            {universalResult.executionMode && (
              <span className="rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                {universalResult.executionMode}
              </span>
            )}
            {universalResult.simulated && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/45 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-100">
                <ShieldAlert size={11} /> SIMULADO
              </span>
            )}
          </div>
          <div className="mt-2 text-xs text-slate-400">
            Agentes: {universalResult.selectedAgents.map((a) => a.name).join(', ') || 'ninguno'} · Skills:{' '}
            {universalResult.selectedSkills.map((s) => s.name).join(', ') || 'ninguna'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-md border px-2.5 py-1 text-[10px] font-semibold ${statusPillClasses(universalResult.status)}`}
          >
            {universalResult.status} · {universalResult.durationMs} ms
          </span>
          <button
            type="button"
            onClick={() =>
              universalResult.receipt
                ? setActiveReceipt(universalResult.receipt)
                : void handleOpenReceipt(universalResult.taskId)
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
          >
            <FileCheck2 size={12} />
            Ver Receipt 3.0
          </button>
        </div>
      </div>

      {universalResult.pendingApprovalId && (
        <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100">
          Pausada esperando aprobación humana:{' '}
          <span className="font-mono">{universalResult.pendingApprovalId}</span>. Revisa el bloque de aprobaciones pendientes abajo.
        </div>
      )}

      {universalResult.artifactsCreated.length > 0 && (
        <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200 break-words">
          Artefactos creados: {universalResult.artifactsCreated.join(', ')}
        </div>
      )}

      {universalResult.blockedTools && universalResult.blockedTools.length > 0 && (
        <div className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-300">
            Herramientas bloqueadas en ejecución ({universalResult.blockedTools.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {universalResult.blockedTools.map((bt) => (
              <span
                key={bt.id}
                title={bt.reason}
                className="rounded border border-rose-400/30 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] text-rose-100"
              >
                {bt.id} ({bt.riskLevel})
              </span>
            ))}
          </div>
        </div>
      )}

      {universalResult.browserVerificationStages &&
        universalResult.browserVerificationStages.length > 0 && (
          <div className="space-y-1.5 text-xs">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Etapas de verificación web
            </div>
            <div className="flex flex-wrap gap-2">
              {universalResult.browserVerificationStages.map((bv, idx) => (
                <span
                  key={`${bv.url}-${idx}`}
                  className="rounded-md border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200"
                >
                  {bv.stage}: {bv.url}
                </span>
              ))}
            </div>
          </div>
        )}

      <div className="space-y-2">
        {universalResult.steps.map((st) => (
          <div
            key={st.stepId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs"
          >
            <div className="min-w-0 flex-1 break-words text-slate-200">
              <span className="font-semibold text-violet-200">{st.engine}</span>
              <span className="mx-1.5 text-slate-400">·</span>
              <span>{st.action}</span>
              {(st.output || st.error) && (
                <div className="mt-1 text-[11px] text-slate-400">
                  {st.output || st.error}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="tabular-nums text-[10px] text-slate-400">
                {st.evidenceCount} ev · {st.durationMs} ms
              </span>
              <span
                className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(st.status)}`}
              >
                {st.status}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Skill Engine 3.0 evidence */}
      {universalResult.skillExecutions && universalResult.skillExecutions.length > 0 && (
        <div className="space-y-2 border-t border-white/10 pt-3">
          <div className="text-[10px] uppercase tracking-wider text-emerald-200">
            Ciclo de vida real de Skills ({universalResult.skillExecutions.length})
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {universalResult.skillExecutions.map((sk) => (
              <div
                key={sk.executionId}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{sk.name}</span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusPillClasses(sk.state)}`}
                  >
                    {sk.state}
                  </span>
                </div>
                <div className="mt-1.5 text-slate-400">
                  Verificada: {sk.verifiedUsed ? 'Sí' : 'No'} · Evidencias:{' '}
                  {sk.evidences?.length || 0}
                </div>
                {sk.blockedReason && (
                  <div className="mt-1 text-rose-300">{sk.blockedReason}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Agent DAG 3.0 summary */}
      {universalResult.multiAgentReport && (
        <div className="space-y-2 border-t border-white/10 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="uppercase tracking-wider text-violet-200">
              Multi-Agent DAG 3.0 · {universalResult.multiAgentReport.wavesCount} ola(s) ·{' '}
              {universalResult.multiAgentReport.completedSubtasks}/
              {universalResult.multiAgentReport.totalSubtasks} OK
            </span>
            {universalResult.multiAgentReport.blockedSubtasks ? (
              <span className="text-amber-200">
                {universalResult.multiAgentReport.blockedSubtasks} bloqueada(s)
              </span>
            ) : null}
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {universalResult.multiAgentReport.subtaskResults.map((sr) => (
              <div
                key={sr.subtaskId}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold text-white">
                    {sr.agentName}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusPillClasses(sr.status)}`}
                  >
                    {sr.status}
                  </span>
                </div>
                <div className="mt-1.5 text-slate-400">
                  ola {sr.waveIndex} · {sr.executionMode || 'n/a'} · {sr.durationMs} ms
                  {sr.providerUsed ? ` · ${sr.providerUsed}` : ''}
                </div>
                {sr.toolUsed && (
                  <div className="mt-1 font-mono text-[10px] text-cyan-200/85">
                    Tool: {sr.toolUsed}
                  </div>
                )}
                {sr.phaseTrace && sr.phaseTrace.length > 0 && (
                  <div className="mt-1.5 break-words text-[10px] text-slate-400">
                    Fases: {sr.phaseTrace.map((p) => p.phase).join(' → ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
