import { Cpu, Radio, RefreshCw, Square } from 'lucide-react';
import type { DashboardSnapshot, ProviderStatusInfo, ResourceProfile } from './types';

interface HeroSectionProps {
  sseConnected: boolean;
  sseEventsCount: number;
  providerStatus: ProviderStatusInfo | null;
  snapshot: DashboardSnapshot | null;
  handleSetProfile: (profile: ResourceProfile) => Promise<void>;
  handleStopAll: () => Promise<void>;
  refreshActiveTab: () => Promise<void>;
  loading: boolean;
  executing: boolean;
}

export function HeroSection({
  sseConnected,
  sseEventsCount,
  providerStatus,
  snapshot,
  handleSetProfile,
  handleStopAll,
  refreshActiveTab,
  loading,
  executing,
}: HeroSectionProps) {
  // Hero Banner — Dark Neon Glass
  return (
    <div className="tahoe-hero rounded-2xl p-5 sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium uppercase tracking-wider text-cyan-300/90">
            <Cpu size={14} className="shrink-0" />
            <span>Infraestructura Autónoma · MINATO 4.6.0</span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold normal-case ${
                sseConnected
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-500/35 bg-slate-500/10 text-slate-300'
              }`}
            >
              <Radio size={11} className={sseConnected ? 'animate-pulse' : ''} />
              {sseConnected
                ? `SSE en vivo (${sseEventsCount})`
                : 'SSE reconectando (sync 15s)'}
            </span>
            {providerStatus && (
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold normal-case ${
                  providerStatus.availableProviders.length > 0
                    ? 'border-violet-400/35 bg-violet-500/15 text-violet-200'
                    : 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                }`}
              >
                Providers: {providerStatus.availableProviders.length}
                {providerStatus.freeModeOnly ? ' · Free Mode' : ''}
              </span>
            )}
          </div>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-white">
            AUTONOMOUS CONTROL
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300/90">
            Orquestación automática conectada a Multi-Agent Engine 3.0 (40 agentes), Skill Engine 3.1 (25 Skills verificables), Universal Dispatcher 3.0, ProviderRegistry y Receipts 3.0 con control verificable Wayland/KDE Plasma y automatización web.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {(['LIGHT', 'BALANCED', 'ADVANCED'] as ResourceProfile[]).map((prof) => {
            const active = snapshot?.resourceProfile === prof;
            return (
              <button
                key={prof}
                type="button"
                onClick={() => handleSetProfile(prof)}
                className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200 shadow-[0_0_20px_rgba(0,191,255,0.2)]'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:border-violet-400/40 hover:bg-white/10'
                }`}
              >
                {prof}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleStopAll}
            className="flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
          >
            <Square size={12} />
            Detener
          </button>
          <button
            type="button"
            onClick={() => refreshActiveTab()}
            className="flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/15 px-3.5 py-2 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25"
          >
            <RefreshCw size={12} className={loading || executing ? 'animate-spin' : ''} />
            Actualizar
          </button>
        </div>
      </div>
    </div>
  );
}
