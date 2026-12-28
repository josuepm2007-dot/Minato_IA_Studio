import { Bot, Cpu, Sliders, CheckCircle2 } from 'lucide-react';
import type { ManualAgentOverride, AgentProfile, CoordinationMode, RoutingAssignment, ModelCatalogEntry, StudioSettings } from '../../types';
import React from 'react';

export interface AgentSelectorPanelProps {
  effectiveSelectionScope: "catalog" | "selected";
  enabledAgents: AgentProfile[];
  agents: AgentProfile[];
  selectedAgentIds: string[];
  running: boolean;
  previewingRouting: boolean;
  handlePreviewRouting: () => Promise<void>;
  setSelectedAgentIds: React.Dispatch<React.SetStateAction<string[]>>;
  coordinationMode: CoordinationMode;
  setSelectionScope: React.Dispatch<React.SetStateAction<"catalog" | "selected">>;
  selectionScope: "catalog" | "selected";
  agentSearchFilter: string;
  setAgentSearchFilter: React.Dispatch<React.SetStateAction<string>>;
  filteredRosterAgents: AgentProfile[];
  manualOverrides: Record<string, ManualAgentOverride>;
  liveRoutingAssignments: RoutingAssignment[];
  unlockedProviders: string[];
  availableProviders: string[];
  toggleAgentSelection: (id: string) => void;
  setEditingManualAgentId: React.Dispatch<React.SetStateAction<string>>;
  editingManualAgentId: string;
  modelCatalog: ModelCatalogEntry[];
  allowPaid: boolean;
  setManualOverrides: React.Dispatch<React.SetStateAction<Record<string, ManualAgentOverride>>>;
  settings: StudioSettings;
}

export function AgentSelectorPanel({ effectiveSelectionScope, enabledAgents, agents, selectedAgentIds, running, previewingRouting, handlePreviewRouting, setSelectedAgentIds, coordinationMode, setSelectionScope, selectionScope, agentSearchFilter, setAgentSearchFilter, filteredRosterAgents, manualOverrides, liveRoutingAssignments, unlockedProviders, availableProviders, toggleAgentSelection, setEditingManualAgentId, editingManualAgentId, modelCatalog, allowPaid, setManualOverrides, settings }: AgentSelectorPanelProps) {
  return (
    <div className="flex flex-col justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-200">
          <Bot size={14} className="text-indigo-400" />
          <span>
            {effectiveSelectionScope === 'catalog'
              ? `Catálogo completo (${enabledAgents.length}/${agents.length} activos)`
              : `Agentes seleccionados (${selectedAgentIds.length}/${agents.length})`}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            disabled={
              running ||
              previewingRouting ||
              (effectiveSelectionScope === 'selected' &&
                selectedAgentIds.length === 0)
            }
            onClick={handlePreviewRouting}
            className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-sky-300 hover:bg-sky-500/20 disabled:opacity-45"
          >
            <Cpu size={11} />
            <span>{previewingRouting ? 'Calculando...' : 'Ver Smart Router'}</span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() =>
              setSelectedAgentIds(enabledAgents.map((a) => a.id))
            }
            className="text-sky-400 hover:text-sky-300"
          >
            Todos
          </button>
          <span className="text-slate-600">·</span>
          <button
            type="button"
            disabled={running}
            onClick={() => setSelectedAgentIds([])}
            className="text-slate-400 hover:text-slate-200"
          >
            Ninguno
          </button>
        </div>
      </div>

      {coordinationMode === 'auto' && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={running}
              onClick={() => setSelectionScope('catalog')}
              className={`rounded px-2 py-0.5 font-medium ${
                selectionScope === 'catalog'
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/35'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Catálogo autónomo ({enabledAgents.length})
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => setSelectionScope('selected')}
              className={`rounded px-2 py-0.5 font-medium ${
                selectionScope === 'selected'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/35'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Solo marcados ({selectedAgentIds.length})
            </button>
          </div>
          <input
            type="text"
            value={agentSearchFilter}
            onChange={(e) => setAgentSearchFilter(e.target.value)}
            placeholder="Filtrar 32+ agentes..."
            className="field-input w-full py-1 text-[11.5px] sm:w-48"
          />
        </div>
      )}

      <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
        {filteredRosterAgents.map((ag) => {
          const checked = selectedAgentIds.includes(ag.id);
          const ov = manualOverrides[ag.id];
          const routeAssign = liveRoutingAssignments.find(
            (r) => r.agentId === ag.id
          );
          const isRoutedInCatalog =
            effectiveSelectionScope === 'catalog' && Boolean(routeAssign);
          const provDisplay =
            (coordinationMode === 'manual' ? ov?.providerName : routeAssign?.providerName) ||
            ag.providerName ||
            unlockedProviders[0] ||
            availableProviders[0] ||
            'Auto';
          const modelDisplay =
            (coordinationMode === 'manual' ? ov?.modelId : routeAssign?.modelId) ||
            ag.modelId ||
            '';

          return (
            <div
              key={ag.id}
              className={`flex items-center justify-between gap-1.5 rounded-md border px-2.5 py-1.5 transition-colors ${
                isRoutedInCatalog || checked
                  ? 'border-sky-500/45 bg-indigo-500/15 text-slate-100'
                  : 'border-slate-800 bg-[var(--bg-surface)] text-slate-400 hover:text-slate-200'
              } ${!ag.enabled ? 'opacity-55' : ''}`}
            >
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  if (coordinationMode === 'auto' && selectionScope === 'catalog') {
                    setSelectionScope('selected');
                  }
                  toggleAgentSelection(ag.id);
                }}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: ag.color || '#38bdf8' }}
                  />
                  <span className="truncate text-[12px] font-semibold">
                    {ag.name}
                  </span>
                  {!ag.enabled && (
                    <span className="shrink-0 text-[9.5px] text-slate-500">
                      (inactivo)
                    </span>
                  )}
                </div>
                <div className="truncate font-mono text-[10.5px] text-slate-400">
                  {provDisplay}
                  {modelDisplay ? ` · ${modelDisplay}` : ''}
                </div>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {coordinationMode === 'manual' && checked && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={() =>
                      setEditingManualAgentId((cur) =>
                        cur === ag.id ? '' : ag.id
                      )
                    }
                    title="Configurar proveedor, modelo y permisos en Modo Manual"
                    className={`rounded p-1 ${
                      editingManualAgentId === ag.id
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-amber-300'
                    }`}
                  >
                    <Sliders size={12} />
                  </button>
                )}
                {(isRoutedInCatalog || checked) && (
                  <CheckCircle2
                    size={13}
                    className="shrink-0 text-sky-400"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Manual Mode Inline Configurator for selected agent */}
      {coordinationMode === 'manual' && editingManualAgentId && (() => {
        const ag = agents.find((a) => a.id === editingManualAgentId);
        if (!ag) return null;
        const ov = manualOverrides[ag.id] || { agentId: ag.id };
        const chosenProv = ov.providerName || ag.providerName || availableProviders[0] || '';
        const provModels = modelCatalog.filter(
          (m) => m.providerName === chosenProv && (allowPaid || m.freeModeAllowed)
        );
        const updateOv = (patch: Partial<ManualAgentOverride>) => {
          setManualOverrides((prev) => ({
            ...prev,
            [ag.id]: { ...ov, ...patch, agentId: ag.id },
          }));
        };
        return (
          <div className="mt-2.5 space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/5 p-2.5 text-[11.5px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-amber-200">
                Configuración Manual: {ag.name}
              </span>
              <button
                type="button"
                onClick={() => setEditingManualAgentId('')}
                className="text-slate-400 hover:text-slate-200"
              >
                Cerrar
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={chosenProv}
                onChange={(e) => updateOv({ providerName: e.target.value })}
                className="field-input py-1 text-[11.5px]"
              >
                {availableProviders.map((p) => (
                  <option key={p} value={p}>
                    Proveedor: {p}
                  </option>
                ))}
              </select>
              <input
                type="text"
                list={`manual-models-${ag.id}`}
                value={ov.modelId ?? ag.modelId ?? ''}
                onChange={(e) => updateOv({ modelId: e.target.value })}
                placeholder="ID de modelo exacto..."
                className="field-input py-1 font-mono text-[11.5px]"
              />
              <datalist id={`manual-models-${ag.id}`}>
                {provModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </datalist>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={ov.specialty ?? ag.specialty}
                onChange={(e) => updateOv({ specialty: e.target.value })}
                placeholder="Especialidad personalizada..."
                className="field-input py-1 text-[11.5px]"
              />
              <input
                type="text"
                value={ov.assignedTask ?? ''}
                onChange={(e) => updateOv({ assignedTask: e.target.value })}
                placeholder="Tarea directa (opcional)..."
                className="field-input py-1 text-[11.5px]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={ov.canWriteFiles ?? ag.canWriteFiles}
                  onChange={(e) => updateOv({ canWriteFiles: e.target.checked })}
                  className="accent-sky-400"
                />
                Puede escribir archivos
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={ov.allowFallback !== false}
                  onChange={(e) => updateOv({ allowFallback: e.target.checked })}
                  className="accent-amber-400"
                />
                Permitir respaldo automático si falla
              </label>
            </div>
          </div>
        );
      })()}

      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
        <span>
          {coordinationMode === 'auto'
            ? 'Smart Router activo (diversidad + cuotas)'
            : 'Modo Manual estricto activo'}
        </span>
        <span>
          Concurrencia: máx {settings.defaultMaxConcurrentAgents} a la vez
        </span>
      </div>
    </div>
  );
}
