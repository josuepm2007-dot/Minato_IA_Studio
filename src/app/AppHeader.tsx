import type { Dispatch, SetStateAction } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Gift,
  Menu,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import type { SyncStatusSnapshot } from '../types';

export interface AppHeaderProps {
  setMobileNavOpen: Dispatch<SetStateAction<boolean>>;
  activeNavLabel: string | undefined;
  projectName: string;
  statusMessage: string;
  syncSnapshot: SyncStatusSnapshot;
  freeModeOnly: boolean;
  availableProviders: string[];
  effectiveSelectedProvider: string;
  effectiveSelectedModel: string;
  busy: boolean;
}

export function AppHeader({
  setMobileNavOpen,
  activeNavLabel,
  projectName,
  statusMessage,
  syncSnapshot,
  freeModeOnly,
  availableProviders,
  effectiveSelectedProvider,
  effectiveSelectedModel,
  busy,
}: AppHeaderProps) {
  const syncBadge = (() => {
    switch (syncSnapshot.status) {
      case 'saving':
        return {
          label: 'Guardando...',
          cls: 'border-[#00BFFF]/35 bg-[#00BFFF]/10 text-[#7DD3FC]',
          icon: <RefreshCw size={11} className="animate-spin" />,
        };
      case 'offline':
        return {
          label:
            syncSnapshot.pendingCount > 0
              ? `Sin conexión (${syncSnapshot.pendingCount})`
              : 'Sin conexión',
          cls: 'border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#FCD34D]',
          icon: <CloudOff size={11} />,
        };
      case 'pending':
        return {
          label: `Pendiente (${syncSnapshot.pendingCount || 1})`,
          cls: 'border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#FCD34D]',
          icon: <RefreshCw size={11} />,
        };
      case 'error':
        return {
          label: 'Error al guardar',
          cls: 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]',
          icon: <AlertTriangle size={11} />,
        };
      default:
        return {
          label: 'Guardado',
          cls: 'border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]',
          icon: <CheckCircle2 size={11} />,
        };
    }
  })();

  return (
    <>
        <header className="tahoe-topbar flex h-14 shrink-0 items-center justify-between gap-3 border-b px-3.5 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Abrir navegación"
              className="btn-base btn-ghost shrink-0 p-1.5 text-[#CBD5E1] lg:hidden"
            >
              <Menu size={17} />
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-display shrink-0 text-[15px] font-semibold tracking-tight text-[#F1F5FF] whitespace-nowrap">
                {activeNavLabel}
              </span>
              {projectName && (
                <span className="hidden shrink-0 rounded-md border border-[var(--border-hairline)] bg-[rgba(19,26,48,0.75)] px-2 py-0.5 font-mono text-[10.5px] text-[#A78BFA] sm:inline-flex">
                  {projectName}
                </span>
              )}
              <span className="hidden text-[#64759B] xl:inline" aria-hidden="true">
                ·
              </span>
              <span className="hidden min-w-0 truncate text-[12px] text-[#98A8CA] xl:inline">
                {statusMessage}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 text-[11.5px]">
            <button
              type="button"
              onClick={() => {
                void persistenceSyncManager.flushOfflineQueue();
              }}
              title={
                syncSnapshot.lastError ||
                (syncSnapshot.lastSyncedAt
                  ? `Última confirmación: ${new Date(syncSnapshot.lastSyncedAt).toLocaleTimeString()}`
                  : 'Estado real de sincronización')
              }
              className={`tahoe-chip border transition-colors ${syncBadge.cls}`}
            >
              {syncBadge.icon}
              <span className="hidden sm:inline">{syncBadge.label}</span>
            </button>

            <span
              className={`tahoe-chip hidden border sm:inline-flex ${
                freeModeOnly
                  ? 'border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]'
                  : 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#FCD34D]'
              }`}
            >
              {freeModeOnly ? (
                <>
                  <Gift size={11} />
                  <span>Modo Gratis</span>
                </>
              ) : (
                <>
                  <ShieldCheck size={11} />
                  <span>Modo Mixto</span>
                </>
              )}
            </span>

            {availableProviders.length > 0 && (
              <span
                className="hidden max-w-[230px] shrink-0 truncate whitespace-nowrap rounded-lg border border-[var(--border-hairline)] bg-[rgba(19,26,48,0.68)] px-2.5 py-1 font-mono text-[11px] text-[#E2E8F0] md:inline-block"
                title={
                  effectiveSelectedModel
                    ? `${effectiveSelectedProvider} · ${effectiveSelectedModel}`
                    : effectiveSelectedProvider
                }
              >
                <span>{effectiveSelectedProvider}</span>
                {effectiveSelectedModel ? (
                  <span className="text-[#64759B]">
                    {` · ${effectiveSelectedModel}`}
                  </span>
                ) : null}
              </span>
            )}
          </div>
        </header>

        <div className="h-[2px] w-full shrink-0 overflow-hidden bg-transparent">
          {busy && (
            <div className="minato-progress-bar h-full w-1/3 bg-gradient-to-r from-[#8B5CF6] via-[#00BFFF] to-[#EC4899]" />
          )}
        </div>
    </>
  );
}
