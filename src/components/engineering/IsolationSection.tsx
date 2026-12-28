import type { Dispatch, SetStateAction } from 'react';
import {
  Archive,
  FileCode2,
  FolderGit2,
  GitMerge,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { PersistenceHealthReport, WorktreeSession } from '../../types';

interface IsolationSectionProps {
  loadWorktreesAndHealth: () => Promise<void>;
  worktreeAvailability: { available: boolean; mode: "git_worktree" | "unavailable_no_git"; reason: string } | null;
  worktreeTaskLabel: string;
  setWorktreeTaskLabel: Dispatch<SetStateAction<string>>;
  busyAction: boolean;
  handleCreateWorktree: () => Promise<void>;
  worktrees: WorktreeSession[];
  handleDiffWorktree: (wt: WorktreeSession) => Promise<void>;
  handleMergeWorktree: (wt: WorktreeSession) => Promise<void>;
  handleCleanupWorktree: (wtPath: string) => Promise<void>;
  worktreeDiff: {
    branchName: string;
    worktreePath: string;
    diff: string;
    hasChanges: boolean;
    aheadCommits: number;
    changedFiles: string[];
  } | null;
  setWorktreeDiff: Dispatch<SetStateAction<{
    branchName: string;
    worktreePath: string;
    diff: string;
    hasChanges: boolean;
    aheadCommits: number;
    changedFiles: string[];
  } | null>>;
  persistenceHealth: PersistenceHealthReport | null;
  handleCreateBackup: (storeName: string) => Promise<void>;
  handleRollbackBackup: (backupId: string) => Promise<void>;
}

export function IsolationSection({
  loadWorktreesAndHealth,
  worktreeAvailability,
  worktreeTaskLabel,
  setWorktreeTaskLabel,
  busyAction,
  handleCreateWorktree,
  worktrees,
  handleDiffWorktree,
  handleMergeWorktree,
  handleCleanupWorktree,
  worktreeDiff,
  setWorktreeDiff,
  persistenceHealth,
  handleCreateBackup,
  handleRollbackBackup,
}: IsolationSectionProps) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {/* Git Worktree Isolation */}
      <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderGit2 size={15} className="text-sky-400" />
            <h3 className="text-[13.5px] font-semibold text-slate-100">
              Aislamiento de Workspace (Git Worktree)
            </h3>
          </div>
          <button
            type="button"
            onClick={loadWorktreesAndHealth}
            aria-label="Actualizar aislamiento de workspace"
            className="btn-base px-2 py-1 text-[11px]"
          >
            <RefreshCw size={11} />
          </button>
        </div>

        {worktreeAvailability && (
          <div
            className={`rounded-lg border p-3 ${
              worktreeAvailability.available
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            }`}
          >
            <div className="font-mono text-[11px] font-semibold">
              Modo: {worktreeAvailability.mode}
            </div>
            <div className="mt-1 text-[11.5px]">
              {worktreeAvailability.reason}
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <input
            type="text"
            value={worktreeTaskLabel}
            onChange={(e) => setWorktreeTaskLabel(e.target.value)}
            placeholder="Etiqueta de rama aislada..."
            className="field-input flex-1"
          />
          <button
            type="button"
            disabled={busyAction || !worktreeAvailability?.available}
            onClick={handleCreateWorktree}
            className="btn-base btn-primary"
          >
            Crear Worktree
          </button>
        </div>

        {worktrees.length > 0 && (
          <div className="space-y-2">
            {worktrees.map((wt) => (
              <div
                key={wt.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11.5px] text-sky-300">
                    <span className="truncate">{wt.branchName || wt.worktreePath}</span>
                    {wt.isMain && (
                      <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9.5px] text-slate-300">
                        main
                      </span>
                    )}
                    {wt.dirty && (
                      <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] text-amber-300">
                        dirty
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">
                    {wt.worktreePath} · {wt.status}
                    {wt.head ? ` · ${wt.head.slice(0, 7)}` : ''}
                  </div>
                </div>
                {wt.status === 'active' && !wt.isMain && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleDiffWorktree(wt)}
                      className="btn-base px-2 py-1 text-[11px] text-sky-300"
                    >
                      <FileCode2 size={11} />
                      Diff
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleMergeWorktree(wt)}
                      className="btn-base px-2 py-1 text-[11px] text-emerald-300"
                    >
                      <GitMerge size={11} />
                      Merge
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleCleanupWorktree(wt.worktreePath)}
                      className="btn-base btn-danger px-2 py-1 text-[11px]"
                    >
                      Limpiar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {worktreeDiff && (
          <div className="rounded-lg border border-sky-500/30 bg-slate-950/70 p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[11.5px] font-semibold text-sky-300">
                Diff Worktree: {worktreeDiff.branchName} · Commits ahead:{' '}
                {worktreeDiff.aheadCommits} · Archivos:{' '}
                {worktreeDiff.changedFiles.length}
              </span>
              <button
                type="button"
                onClick={() => setWorktreeDiff(null)}
                className="text-[11px] text-slate-400 hover:text-slate-200"
              >
                Cerrar
              </button>
            </div>
            <pre className="max-h-52 overflow-auto font-mono text-[10.5px] text-slate-300">
              {worktreeDiff.diff || 'Sin cambios respecto a la rama base.'}
            </pre>
          </div>
        )}
      </section>

      {/* Versioned Persistence & Rollback */}
      <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Archive size={15} className="text-indigo-400" />
            <h3 className="text-[13.5px] font-semibold text-slate-100">
              Persistencia Versionada, Checksums y Rollback
            </h3>
          </div>
          {persistenceHealth && (
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                persistenceHealth.healthy
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
              }`}
            >
              {persistenceHealth.healthy ? 'Integridad OK' : 'Corrupción detectada'}
            </span>
          )}
        </div>

        {persistenceHealth && (
          <>
            <div className="space-y-1.5">
              {persistenceHealth.stores.map((s) => (
                <div
                  key={s.storeName}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2"
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-200">
                      {s.storeName}.v{s.schemaVersion}.json
                    </span>
                    <span className="ml-2 text-[11px] text-slate-400">
                      ({s.exists ? 'activo' : 'pendiente'} · v{s.expectedVersion})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono text-[10.5px] ${
                        s.checksumValid ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      SHA-256: {s.checksumValid ? 'válido' : 'inválido'}
                    </span>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleCreateBackup(s.storeName)}
                      className="btn-base px-2 py-0.5 text-[11px]"
                    >
                      Checkpoint
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[var(--border-hairline)] pt-3">
              <h4 className="mb-2 text-[12px] font-semibold text-slate-300">
                Backups automáticos y manuales ({persistenceHealth.backups.length})
              </h4>
              {persistenceHealth.backups.length === 0 ? (
                <div className="text-[11.5px] text-slate-500">
                  Aún no hay backups creados. Usa "Checkpoint" arriba para crear uno verificable.
                </div>
              ) : (
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {persistenceHealth.backups.slice(0, 12).map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[11px] text-slate-200">
                          {b.id}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {b.storeName} · v{b.schemaVersion} · {b.sizeBytes}B ·{' '}
                          {new Date(b.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleRollbackBackup(b.id)}
                        className="btn-base px-2 py-0.5 text-[11px] text-amber-300"
                      >
                        <RotateCcw size={11} />
                        Restaurar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
