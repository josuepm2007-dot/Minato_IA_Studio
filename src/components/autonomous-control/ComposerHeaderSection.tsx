import type { Dispatch, SetStateAction } from 'react';
import { FolderKanban, Loader2, Play, Sparkles } from 'lucide-react';
import type { DashboardSnapshot, IntentPreviewAnalysis } from './types';

interface ComposerHeaderSectionProps {
  snapshot: DashboardSnapshot;
  universalInstruction: string;
  setUniversalInstruction: Dispatch<SetStateAction<string>>;
  executing: boolean;
  handleUniversalExecute: () => Promise<void>;
  hasActiveProject: boolean;
  activeProjectId: string | undefined;
  activeProjectPath: string | undefined;
  intentPreview: IntentPreviewAnalysis | null;
  universalWriteReport: boolean;
  setUniversalWriteReport: Dispatch<SetStateAction<boolean>>;
}

export function ComposerHeaderSection({
  snapshot,
  universalInstruction,
  setUniversalInstruction,
  executing,
  handleUniversalExecute,
  hasActiveProject,
  activeProjectId,
  activeProjectPath,
  intentPreview,
  universalWriteReport,
  setUniversalWriteReport,
}: ComposerHeaderSectionProps) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Sparkles size={16} className="shrink-0 text-cyan-300" />
            Ejecutar instrucción autónoma (Planificación y selección automática)
          </h2>
          <p className="mt-1.5 text-xs text-slate-400">
            Escribe el objetivo: el backend selecciona automáticamente agentes (32), Skills (14) y herramientas READY con aprobación automática para operaciones sensibles.
          </p>
        </div>
        {snapshot.engines.workflow.recoveredOverdueCount > 0 && (
          <span className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-200">
            {snapshot.engines.workflow.recoveredOverdueCount} flujo(s) atrasado(s) recuperado(s)
          </span>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          type="text"
          value={universalInstruction}
          onChange={(e) => setUniversalInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !executing && universalInstruction.trim()) {
              void handleUniversalExecute();
            }
          }}
          placeholder="Ej: Inspecciona el workspace, verifica estado git, abre https://example.com y genera resumen"
          className="field-input flex-1 rounded-xl px-4 py-2.5 text-xs text-white placeholder:text-slate-400"
        />
        <button
          type="button"
          onClick={handleUniversalExecute}
          disabled={executing || !universalInstruction.trim()}
          className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-cyan-400/45 bg-gradient-to-r from-violet-500/25 to-cyan-500/25 px-5 py-2.5 text-xs font-semibold text-white transition hover:from-violet-500/35 hover:to-cyan-500/35 disabled:opacity-50"
        >
          {executing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
          {executing ? 'Ejecutando...' : 'Ejecutar automáticamente'}
        </button>
      </div>

      <div
        className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[11px] ${
          hasActiveProject
            ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
            : 'border-amber-400/30 bg-amber-500/10 text-amber-200'
        }`}
      >
        <FolderKanban size={13} className="shrink-0" />
        {hasActiveProject ? (
          <span>
            Contexto aislado: <strong>{activeProjectId}</strong> ({activeProjectPath})
          </span>
        ) : (
          <span>
            Sin proyecto activo verificado: solo lectura (consultas y planificación permitidas; escritura bloqueada).
          </span>
        )}
      </div>

      <label
        className={`inline-flex items-center gap-2.5 text-xs ${
          !hasActiveProject || intentPreview?.explicitWriteForbidden
            ? 'cursor-not-allowed text-slate-400'
            : 'cursor-pointer text-slate-300'
        }`}
      >
        <input
          type="checkbox"
          checked={
            !hasActiveProject || intentPreview?.explicitWriteForbidden
              ? false
              : universalWriteReport
          }
          disabled={!hasActiveProject || Boolean(intentPreview?.explicitWriteForbidden)}
          onChange={(e) => setUniversalWriteReport(e.target.checked)}
          className="accent-cyan-400"
        />
        <span>
          Guardar reporte Markdown verificado en workspace
          {!hasActiveProject ? (
            <span className="ml-2 text-[11px] text-amber-300/80">
              (bloqueado: selecciona un proyecto activo)
            </span>
          ) : intentPreview?.explicitWriteForbidden ? (
            <span className="ml-2 text-[11px] text-cyan-300/80">
              (deshabilitado: la instrucción prohíbe escribir archivos)
            </span>
          ) : null}
        </span>
      </label>
    </>
  );
}
