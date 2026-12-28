import type { Dispatch, SetStateAction } from 'react';
import { Globe, Monitor, Wrench } from 'lucide-react';
import type { ProviderAvailabilityObservabilitySnapshot } from '../../types';
import { apiFetch, readJsonResponse } from '../../utils/http';
import { statusPillClasses } from './helpers';
import type { DashboardSnapshot } from './types';

interface DashboardEnginesSectionProps {
  snapshot: DashboardSnapshot;
  setSnapshot: Dispatch<SetStateAction<DashboardSnapshot | null>>;
}

export function DashboardEnginesSection({
  snapshot,
  setSnapshot,
}: DashboardEnginesSectionProps) {
  return (
    <>
      {/* Engine Status Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 sm:gap-5">
        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-white">
              <Monitor size={16} className="shrink-0 text-violet-300" /> Computer Use
            </span>
            <span
              className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClasses(snapshot.engines.computerUse.status)}`}
            >
              {snapshot.engines.computerUse.status}
            </span>
          </div>
          <p className="mt-3 flex-1 text-xs leading-relaxed text-slate-300">
            {snapshot.engines.computerUse.summary}
          </p>
          <div className="mt-3 text-[11px] text-slate-400">
            Sesión: {snapshot.engines.computerUse.sessionType} · Wayland:{' '}
            {snapshot.engines.computerUse.isWayland ? 'Sí' : 'No'}
          </div>
        </div>

        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-white">
              <Globe size={16} className="shrink-0 text-cyan-300" /> Browser Automation
            </span>
            <span className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClasses('ready')}`}>
              {snapshot.engines.browser.cdpConnected || snapshot.engines.browser.firefoxWebDriverConnected
                ? 'live'
                : 'http-dom'}
            </span>
          </div>
          <p className="mt-3 flex-1 text-xs leading-relaxed text-slate-300">
            {snapshot.engines.browser.localBrowsersCount} navegador(es) local(es) ·{' '}
            {snapshot.engines.browser.activeTabs} pestaña(s) activa(s).
          </p>
          <div className="mt-3 text-[11px] text-slate-400">
            CDP: {snapshot.engines.browser.cdpConnected ? 'ON' : 'OFF'} · WebDriver:{' '}
            {snapshot.engines.browser.firefoxWebDriverConnected ? 'ON' : 'OFF'}
          </div>
        </div>

        <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-white">
              <Wrench size={16} className="shrink-0 text-violet-300" /> MCP + ACP + Skills
            </span>
            <span className="rounded-lg border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
              {snapshot.engines.acp.agentsBridged} ag · {snapshot.engines.skills.availableCount} sk
            </span>
          </div>
          <p className="mt-3 flex-1 text-xs leading-relaxed text-slate-300">
            {snapshot.engines.mcp.serversConnected}/{snapshot.engines.mcp.serversTotal} servidores MCP ({snapshot.engines.mcp.toolsDiscovered} tools) · Memoria verificada: {snapshot.engines.memory.verifiedSolutions}.
          </p>
          <div className="mt-3 text-[11px] text-slate-400">
            ACP: {snapshot.engines.acp.standardAcpCompliant ? 'estándar' : 'puente interno'}
          </div>
        </div>
      </div>

      {snapshot.budgetSnapshot && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Presupuestos de Agentes ({snapshot.budgetSnapshot.mode})
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Confirmados: {snapshot.budgetSnapshot.totals.confirmedTokens.toLocaleString()} · Estimados: {snapshot.budgetSnapshot.totals.estimatedTokens.toLocaleString()} · Reservados: {snapshot.budgetSnapshot.totals.reservedTokens.toLocaleString()}
                {snapshot.budgetSnapshot.totals.unknownCalls > 0
                  ? ` · Llamadas sin usage: ${snapshot.budgetSnapshot.totals.unknownCalls}`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ECONOMY', 'BALANCED', 'QUALITY', 'CUSTOM', 'UNLIMITED'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await apiFetch('/api/autonomous/budgets/config', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mode: m }),
                      });
                      const data = await readJsonResponse<{ ok?: boolean; budget?: DashboardSnapshot['budgetSnapshot'] }>(res);
                      if (res.ok && data.budget) {
                        setSnapshot((prev) => (prev ? { ...prev, budgetSnapshot: data.budget } : prev));
                      }
                    } catch {
                      // Keep current snapshot on transient error
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[10px] font-semibold ${
                    snapshot.budgetSnapshot?.mode === m
                      ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-slate-300">
            <span>
              Límite ejecución:{' '}
              <strong className="text-white">
                {snapshot.budgetSnapshot.mode === 'UNLIMITED'
                  ? 'Sin límite ∞'
                  : `${snapshot.budgetSnapshot.limits.maxExecutionTokens.toLocaleString()} tok`}
              </strong>
            </span>
            <span>
              Límite agente:{' '}
              <strong className="text-white">
                {snapshot.budgetSnapshot.mode === 'UNLIMITED'
                  ? 'Sin límite ∞'
                  : `${snapshot.budgetSnapshot.limits.maxAgentTokens.toLocaleString()} tok`}
              </strong>
            </span>
            <span>
              Restante proyecto:{' '}
              <strong className="text-white">
                {snapshot.budgetSnapshot.mode === 'UNLIMITED'
                  ? 'Sin límite ∞'
                  : `${Math.max(0, snapshot.budgetSnapshot.limits.maxProjectTokens - snapshot.budgetSnapshot.totals.accountedTokens - snapshot.budgetSnapshot.totals.reservedTokens).toLocaleString()} tok`}
              </strong>
            </span>
            <span>
              Agentes activos: <strong className="text-white">{snapshot.budgetSnapshot.activeAgents.length}</strong>
            </span>
            {snapshot.budgetSnapshot.stoppedAgents.length > 0 && (
              <span className="text-rose-300">
                Detenidos: {snapshot.budgetSnapshot.stoppedAgents.length}
              </span>
            )}
          </div>
          {snapshot.budgetSnapshot.haltReason && (
            <div className="mt-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              {snapshot.budgetSnapshot.userMessage || snapshot.budgetSnapshot.haltReason}
            </div>
          )}
        </div>
      )}

      {(snapshot.providerRecoverySnapshot || snapshot.providerAvailabilitySnapshot) && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Salud, Disponibilidad Inteligente y Recuperación de Proveedores
              </h3>
              {snapshot.providerRecoverySnapshot && (
                <p className="mt-1 text-xs text-slate-400">
                  Saludables: {snapshot.providerRecoverySnapshot.providers.healthy.length} · Degradados: {snapshot.providerRecoverySnapshot.providers.degraded.length} · No disponibles: {snapshot.providerRecoverySnapshot.providers.unavailable.length} · Rate limit: {snapshot.providerRecoverySnapshot.providers.rateLimited.length} · Cuota agotada: {snapshot.providerRecoverySnapshot.providers.quotaExhausted.length} · Auth fallida: {snapshot.providerRecoverySnapshot.providers.authFailed.length} · Modelos no disp.: {snapshot.providerRecoverySnapshot.providers.modelUnavailable.length}
                </p>
              )}
              {snapshot.providerAvailabilitySnapshot && (
                <p className="mt-1 text-[11px] text-slate-400">
                  Estados M-008: AVAILABLE {snapshot.providerAvailabilitySnapshot.totals.available} · RECOVERING {snapshot.providerAvailabilitySnapshot.totals.recovering} · CONFIGURED {snapshot.providerAvailabilitySnapshot.totals.configured} · REGISTERED {snapshot.providerAvailabilitySnapshot.totals.registered} · RATE_LIMITED {snapshot.providerAvailabilitySnapshot.totals.rateLimited} · AUTH_REQUIRED {snapshot.providerAvailabilitySnapshot.totals.authRequired} · QUOTA_EXHAUSTED {snapshot.providerAvailabilitySnapshot.totals.quotaExhausted} · CIRCUIT_OPEN {snapshot.providerAvailabilitySnapshot.totals.circuitOpen} · UNAVAILABLE {snapshot.providerAvailabilitySnapshot.totals.unavailable} · DISABLED {snapshot.providerAvailabilitySnapshot.totals.disabled}
                </p>
              )}
            </div>
            {snapshot.providerRecoverySnapshot && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                <span>
                  Circuit breakers abiertos: <strong className={snapshot.providerRecoverySnapshot.circuitBreakers.open.length > 0 ? 'text-amber-300' : 'text-emerald-300'}>{snapshot.providerRecoverySnapshot.circuitBreakers.open.length}</strong>
                </span>
                <span>
                  Reintentos: <strong className="text-white">{snapshot.providerRecoverySnapshot.totals.retriesRecorded}</strong>
                </span>
                <span>
                  Cambios: <strong className="text-white">{snapshot.providerAvailabilitySnapshot?.totals.providerSwitches ?? snapshot.providerRecoverySnapshot.totals.providerSwitches}</strong>
                </span>
              </div>
            )}
          </div>

          {snapshot.providerAvailabilitySnapshot && snapshot.providerAvailabilitySnapshot.providers.length > 0 && (
            <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
              {snapshot.providerAvailabilitySnapshot.providers.slice(0, 8).map((prov) => (
                <div
                  key={prov.providerId}
                  className="flex flex-col gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{prov.displayName}</span>
                      <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                        {prov.state}
                      </span>
                      {prov.isLocal && (
                        <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          Local
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-slate-400">
                      <span>{prov.availableModels.filter((m) => !m.deprecated).length} modelos</span>
                      <span>{prov.avgLatencyMs !== null ? `${prov.avgLatencyMs}ms` : 'sin latencia'}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await apiFetch('/api/autonomous/providers/availability/probe', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ providerId: prov.providerId }),
                            });
                            const data = await readJsonResponse<{ ok?: boolean; availability?: ProviderAvailabilityObservabilitySnapshot }>(res);
                            if (res.ok && data.availability) {
                              setSnapshot((prev) =>
                                prev ? { ...prev, providerAvailabilitySnapshot: data.availability } : prev
                              );
                            }
                          } catch {
                            // Keep current snapshot on transient probe failure
                          }
                        }}
                        className="rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/25"
                      >
                        Probar
                      </button>
                    </div>
                  </div>
                  {prov.cooldownUntil && (
                    <div className="text-[10.5px] text-amber-300">
                      Cooldown activo hasta {new Date(prov.cooldownUntil).toLocaleTimeString()} ({prov.cooldownReason || 'límite temporal'})
                    </div>
                  )}
                  {prov.recentErrors.length > 0 && (
                    <div className="truncate text-[10.5px] text-rose-300">
                      Último error ({prov.recentErrors[0].errorType}): {prov.recentErrors[0].message}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {snapshot.providerAvailabilitySnapshot && snapshot.providerAvailabilitySnapshot.recentSwitches.length > 0 && (
            <div className="mt-3 space-y-1 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-300">
              <div className="font-semibold text-slate-200">Cambios automáticos recientes</div>
              {snapshot.providerAvailabilitySnapshot.recentSwitches.slice(0, 4).map((sw) => (
                <div key={sw.id} className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400">
                  <span>
                    {sw.fromProvider}/{sw.fromModel} → {sw.toProvider}/{sw.toModel} · {sw.reason}
                  </span>
                  <span className="font-mono">{new Date(sw.timestamp).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          )}

          {snapshot.providerRecoverySnapshot && snapshot.providerRecoverySnapshot.circuitBreakers.open.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {snapshot.providerRecoverySnapshot.circuitBreakers.open.map((cb) => (
                <div
                  key={`${cb.providerId}::${cb.modelId}`}
                  className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200"
                >
                  <span>
                    {cb.providerId}/{cb.modelId} ({cb.lastErrorType || 'OPEN'})
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await apiFetch('/api/autonomous/providers/recovery/circuit-reset', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ providerId: cb.providerId, modelId: cb.modelId }),
                        });
                        const data = await readJsonResponse<{ ok?: boolean; recovery?: DashboardSnapshot['providerRecoverySnapshot'] }>(res);
                        if (res.ok && data.recovery) {
                          setSnapshot((prev) => (prev ? { ...prev, providerRecoverySnapshot: data.recovery } : prev));
                        }
                      } catch {
                        // Keep current state on transient error
                      }
                    }}
                    className="rounded border border-amber-400/40 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-amber-500/30"
                  >
                    Restablecer
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
