import type { Dispatch, SetStateAction } from 'react';
import { Bot, Loader2, RefreshCw, Search, ShieldCheck, Terminal } from 'lucide-react';
import { statusPillClasses } from './helpers';
import type {
  AcpCompatibilityReport,
  SelectedToolResult,
  SkillExecutionView,
  ToolReadinessEntry,
} from './types';

interface ToolsSectionProps {
  toolReadiness: ToolReadinessEntry[];
  loadTools: () => Promise<void>;
  loading: boolean;
  toolSelectQuery: string;
  setToolSelectQuery: Dispatch<SetStateAction<string>>;
  handleContextualToolSelect: () => Promise<void>;
  toolSelectLoading: boolean;
  toolSelectResults: SelectedToolResult[];
  toolsData: {
    mcpServers: {
      id: string;
      name: string;
      endpointUrl: string;
      status: string;
      tools: { name: string; description?: string; readOnly: boolean }[];
    }[];
    capabilities: {
      id: string;
      name: string;
      category: string;
      origin: string;
      verified: boolean;
      description: string;
    }[];
    acpAgents: {
      id: string;
      name: string;
      role: string;
      domain: string;
      autonomousEngines: string[];
    }[];
    acpCompatibility?: AcpCompatibilityReport;
    skills?: { id: string; name: string; category?: string; description: string }[];
  } | null;
  customToolName: string;
  setCustomToolName: Dispatch<SetStateAction<string>>;
  customToolDesc: string;
  setCustomToolDesc: Dispatch<SetStateAction<string>>;
  handleAddCustomTool: () => Promise<void>;
  latestSkillStateMap: Map<string, SkillExecutionView>;
}

export function ToolsSection({
  toolReadiness,
  loadTools,
  loading,
  toolSelectQuery,
  setToolSelectQuery,
  handleContextualToolSelect,
  toolSelectLoading,
  toolSelectResults,
  toolsData,
  customToolName,
  setCustomToolName,
  customToolDesc,
  setCustomToolDesc,
  handleAddCustomTool,
  latestSkillStateMap,
}: ToolsSectionProps) {
  return (
    <div className="space-y-7">
      {/* Real Dispatcher 3.0 Tool Readiness */}
      <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Readiness en vivo — Universal Dispatcher 3.0 ({toolReadiness.length})
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Sondeo real desde <span className="font-mono text-cyan-200">/api/autonomous/tools/readiness</span>. No reporta READY solo por estar registrada en catálogo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadTools()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            Re-sondear readiness
          </button>
        </div>
        {toolReadiness.length === 0 ? (
          <div className="py-5 text-center text-xs text-slate-400">
            Cargando matriz real de disponibilidad de herramientas...
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {toolReadiness.map((tr) => (
              <div
                key={tr.id}
                className="flex h-full flex-col rounded-xl border border-white/10 bg-black/25 p-4 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-all font-mono font-semibold text-white">
                    {tr.id}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(tr.readinessState)}`}
                  >
                    {tr.readinessState}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-slate-400">
                  {tr.costTier && <span>costo: {tr.costTier}</span>}
                  {typeof tr.successRate === 'number' && (
                    <span>éxito: {Math.round(tr.successRate * 100)}%</span>
                  )}
                </div>
                {tr.reason && (
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
                    {tr.reason}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Contextual Tool Selector */}
      <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Probar selección contextual (Dispatcher 3.0)
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Consulta <span className="font-mono text-cyan-200">/api/autonomous/tools/select</span> para comprobar qué herramientas elige el backend según tu objetivo.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={toolSelectQuery}
            onChange={(e) => setToolSelectQuery(e.target.value)}
            placeholder="Ej: inspeccionar archivos git y ejecutar pruebas"
            className="field-input flex-1 rounded-xl px-4 py-2.5 text-xs text-white"
          />
          <button
            type="button"
            onClick={handleContextualToolSelect}
            disabled={toolSelectLoading}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-violet-400/40 bg-violet-500/20 px-4 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/30 disabled:opacity-50"
          >
            {toolSelectLoading ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
            Evaluar selección
          </button>
        </div>
        {toolSelectResults.length > 0 && (
          <div className="space-y-2">
            {toolSelectResults.map((res) => (
              <div
                key={res.tool.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="break-all font-mono font-semibold text-white">
                    {res.tool.id}
                  </div>
                  <div className="mt-1 break-words text-[11px] text-slate-400">
                    {res.reasons.join(' · ')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-[11px] text-cyan-200">
                    score {res.score}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(res.tool.readinessState || 'AVAILABLE')}`}
                  >
                    {res.tool.readinessState || 'AVAILABLE'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {toolsData && (
        <>
          <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
            <h3 className="text-sm font-semibold text-white">
              Registrar herramienta personalizada
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={customToolName}
                onChange={(e) => setCustomToolName(e.target.value)}
                placeholder="Nombre de la herramienta"
                className="field-input rounded-xl px-4 py-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={customToolDesc}
                onChange={(e) => setCustomToolDesc(e.target.value)}
                placeholder="Descripción de la capacidad"
                className="field-input rounded-xl px-4 py-2.5 text-xs text-white"
              />
              <button
                type="button"
                onClick={handleAddCustomTool}
                className="rounded-xl border border-violet-400/40 bg-violet-500/20 px-4 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/30"
              >
                Registrar en catálogo
              </button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Terminal size={15} className="text-cyan-300" /> Servidores MCP (
                {toolsData.mcpServers.length})
              </h3>
              <div className="mt-4 flex-1">
                {toolsData.mcpServers.length === 0 ? (
                  <div className="py-4 text-xs text-slate-400">
                    Sin servidores MCP registrados todavía.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {toolsData.mcpServers.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-xl border border-white/10 bg-black/25 p-4 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">{s.name}</span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(s.status)}`}
                          >
                            {s.status}
                          </span>
                        </div>
                        <div className="mt-1.5 truncate text-[11px] text-slate-400">
                          {s.endpointUrl} · {s.tools.length} tool(s)
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="glass-card flex h-full flex-col rounded-2xl p-5 sm:p-6">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Bot size={15} className="text-violet-300" /> Puente ACP ·{' '}
                {toolsData.acpAgents.length} agentes
              </h3>
              {toolsData.acpCompatibility && (
                <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3.5 text-[11px] text-amber-100">
                  <div className="font-semibold">
                    {toolsData.acpCompatibility.protocolId} ·{' '}
                    {toolsData.acpCompatibility.standardAcpCompliant
                      ? 'ACP estándar'
                      : 'Puente interno (no daemon ACP externo)'}
                  </div>
                  <div className="mt-1 text-amber-200/85">
                    {toolsData.acpCompatibility.note}
                  </div>
                </div>
              )}
              <div className="mt-4 max-h-72 space-y-2 overflow-y-auto pr-1">
                {toolsData.acpAgents.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-slate-200">{a.name}</span>
                    <span className="text-[10px] text-cyan-300/80">
                      {a.autonomousEngines.join(', ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {toolsData.skills && toolsData.skills.length > 0 && (
            <div className="glass-card rounded-2xl p-5 sm:p-6">
              <h3 className="text-sm font-semibold text-white">
                Skills integradas — Estado Skill Engine 3.0 ({toolsData.skills.length})
              </h3>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {toolsData.skills.map((sk) => {
                  const lastRun = latestSkillStateMap.get(sk.id);
                  return (
                    <div
                      key={sk.id}
                      className="flex h-full flex-col rounded-xl border border-violet-400/20 bg-violet-500/[0.06] p-4 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-white">{sk.name}</span>
                        {lastRun && (
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusPillClasses(lastRun.state)}`}
                          >
                            {lastRun.state}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 flex-1 text-[11px] leading-relaxed text-slate-400">
                        {sk.description}
                      </p>
                      {lastRun && (
                        <div className="mt-2.5 text-[10px] text-slate-400">
                          Última verificación: {lastRun.verifiedUsed ? 'Sí' : 'No'} ·{' '}
                          {lastRun.evidences?.length || 0} ev
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="glass-card rounded-2xl p-5 sm:p-6">
            <h3 className="text-sm font-semibold text-white">
              Capacidades registradas ({toolsData.capabilities.length})
            </h3>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {toolsData.capabilities.map((c) => (
                <div
                  key={c.id}
                  className="flex h-full flex-col rounded-xl border border-white/10 bg-black/25 p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{c.name}</span>
                    <ShieldCheck
                      size={15}
                      className={c.verified ? 'shrink-0 text-emerald-400' : 'shrink-0 text-slate-500'}
                    />
                  </div>
                  <p className="mt-2 flex-1 text-[11px] leading-relaxed text-slate-400">
                    {c.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
