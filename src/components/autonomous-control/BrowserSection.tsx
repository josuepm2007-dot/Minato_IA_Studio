import type { Dispatch, SetStateAction } from 'react';
import { ExternalLink, Loader2, Search, Trash2 } from 'lucide-react';
import type { BrowserStatus, BrowserTab } from './types';

interface BrowserSectionProps {
  browserUrl: string;
  setBrowserUrl: Dispatch<SetStateAction<string>>;
  handleOpenUrl: () => Promise<void>;
  loading: boolean;
  researchQuery: string;
  setResearchQuery: Dispatch<SetStateAction<string>>;
  handleResearch: () => Promise<void>;
  browserStatus: BrowserStatus | null;
  cdpEndpointInput: string;
  setCdpEndpointInput: Dispatch<SetStateAction<string>>;
  wdEndpointInput: string;
  setWdEndpointInput: Dispatch<SetStateAction<string>>;
  handleConfigureBrowserEndpoints: () => Promise<void>;
  selectedTabId: string;
  setSelectedTabId: Dispatch<SetStateAction<string>>;
  browserTabs: BrowserTab[];
  actionSelector: string;
  setActionSelector: Dispatch<SetStateAction<string>>;
  actionText: string;
  setActionText: Dispatch<SetStateAction<string>>;
  handleBrowserAction: (action: string, extra?: Record<string, unknown>) => Promise<void>;
  browserActionResult: string | null;
  researchReport: string | null;
  handleCloseTab: (tabId: string) => Promise<void>;
}

export function BrowserSection({
  browserUrl,
  setBrowserUrl,
  handleOpenUrl,
  loading,
  researchQuery,
  setResearchQuery,
  handleResearch,
  browserStatus,
  cdpEndpointInput,
  setCdpEndpointInput,
  wdEndpointInput,
  setWdEndpointInput,
  handleConfigureBrowserEndpoints,
  selectedTabId,
  setSelectedTabId,
  browserTabs,
  actionSelector,
  setActionSelector,
  actionText,
  setActionText,
  handleBrowserAction,
  browserActionResult,
  researchReport,
  handleCloseTab,
}: BrowserSectionProps) {
  return (
    <div className="space-y-7">
      <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="url"
            value={browserUrl}
            onChange={(e) => setBrowserUrl(e.target.value)}
            placeholder="https://..."
            className="field-input flex-1 rounded-xl px-4 py-2.5 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={handleOpenUrl}
            disabled={loading}
            className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-500/20 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/30 disabled:opacity-50"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={13} />}
            Abrir y extraer
          </button>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={researchQuery}
            onChange={(e) => setResearchQuery(e.target.value)}
            placeholder="Ej: 5 cursos gratuitos de Python para principiantes"
            className="field-input flex-1 rounded-xl px-4 py-2.5 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={handleResearch}
            disabled={loading}
            className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-violet-400/40 bg-violet-500/20 px-4 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/30 disabled:opacity-50"
          >
            <Search size={13} />
            Investigar y comparar
          </button>
        </div>

        <div className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-white">
              Endpoints locales loopback (CDP / Firefox WebDriver)
            </span>
            {browserStatus && (
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                <span
                  className={`rounded border px-2 py-0.5 font-semibold ${browserStatus.cdpEndpoint.connected ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200' : 'border-white/10 text-slate-400'}`}
                >
                  CDP {browserStatus.cdpEndpoint.connected ? 'ON' : 'OFF'}
                </span>
                <span
                  className={`rounded border px-2 py-0.5 font-semibold ${browserStatus.firefoxWebDriver.connected ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200' : 'border-white/10 text-slate-400'}`}
                >
                  WebDriver {browserStatus.firefoxWebDriver.connected ? 'ON' : 'OFF'}
                </span>
                <span className="rounded border border-white/10 px-2 py-0.5 text-slate-300">
                  Sesión real:{' '}
                  {browserStatus.interactiveCapabilities.realBrowserSession ? 'Sí' : 'No (HTTP/DOM)'}
                </span>
              </div>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              type="url"
              value={cdpEndpointInput}
              onChange={(e) => setCdpEndpointInput(e.target.value)}
              placeholder="http://127.0.0.1:9222"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <input
              type="url"
              value={wdEndpointInput}
              onChange={(e) => setWdEndpointInput(e.target.value)}
              placeholder="http://127.0.0.1:4444"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <button
              type="button"
              onClick={handleConfigureBrowserEndpoints}
              disabled={loading}
              className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
            >
              Guardar y sondear
            </button>
          </div>
        </div>

        {browserStatus && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {browserStatus.localBrowsers.map((b) => (
              <div
                key={b.binary}
                className="rounded-xl border border-white/10 bg-black/25 p-4 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{b.name}</span>
                  <span
                    className={`text-[10px] font-semibold ${b.available ? 'text-emerald-300' : 'text-slate-500'}`}
                  >
                    {b.available ? 'Instalado' : 'No detectado'}
                  </span>
                </div>
                <div className="mt-2 text-[11px] leading-relaxed text-slate-400">{b.note}</div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
          <div className="text-xs font-semibold text-white">
            Acciones interactivas sobre pestaña seleccionada
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={selectedTabId}
              onChange={(e) => setSelectedTabId(e.target.value)}
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            >
              <option value="">(Auto / sin pestaña)</option>
              {browserTabs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title || t.url}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={actionSelector}
              onChange={(e) => setActionSelector(e.target.value)}
              placeholder="Selector CSS o texto de enlace"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              value={actionText}
              onChange={(e) => setActionText(e.target.value)}
              placeholder="Texto para escribir (type)"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { label: 'Atrás', action: 'back', extra: {} },
              { label: 'Adelante', action: 'forward', extra: {} },
              { label: 'Recargar', action: 'reload', extra: {} },
              { label: 'Scroll ↓', action: 'scroll', extra: { direction: 'down', amount: 400 } },
              { label: 'Scroll ↑', action: 'scroll', extra: { direction: 'up', amount: 400 } },
              { label: 'Clic', action: 'click', extra: { selector: actionSelector.trim() } },
              {
                label: 'Escribir',
                action: 'type',
                extra: { selector: actionSelector.trim(), text: actionText },
              },
              {
                label: 'Esperar',
                action: 'wait',
                extra: { selector: actionSelector.trim(), timeoutMs: 2500 },
              },
              { label: 'DOM', action: 'get_dom', extra: {} },
              { label: 'Captura', action: 'screenshot', extra: {} },
              {
                label: 'Enviar form',
                action: 'submit_form',
                extra: { selector: actionSelector.trim() },
              },
            ].map((btn) => (
              <button
                key={btn.action + btn.label}
                type="button"
                onClick={() => handleBrowserAction(btn.action, btn.extra)}
                disabled={loading}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-cyan-400/40 hover:bg-cyan-500/10 disabled:opacity-50"
              >
                {btn.label}
              </button>
            ))}
          </div>
          {browserActionResult && (
            <pre className="max-h-40 overflow-auto rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-[11px] text-cyan-200">
              {browserActionResult}
            </pre>
          )}
        </div>

        {researchReport && (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-violet-400/30 bg-black/45 p-4 font-mono text-[11px] text-slate-200">
            {researchReport}
          </pre>
        )}
      </div>

      <div className="glass-card rounded-2xl p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-white">
          Pestañas activas ({browserTabs.length})
        </h3>
        <div className="mt-4">
          {browserTabs.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              Sin pestañas abiertas. Abre una URL arriba para inspeccionar su DOM.
            </div>
          ) : (
            <div className="space-y-3">
              {browserTabs.map((tab) => (
                <div
                  key={tab.id}
                  onClick={() => setSelectedTabId(tab.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${selectedTabId === tab.id ? 'border-cyan-400/50 bg-cyan-500/10' : 'border-white/10 bg-black/25 hover:border-white/25'}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">
                        {tab.title}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-cyan-300/80">
                        {tab.url}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCloseTab(tab.id);
                      }}
                      aria-label="Cerrar pestaña"
                      className="rounded-lg border border-white/10 p-1.5 text-slate-400 transition hover:text-rose-300"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="mt-2.5 text-[11px] text-slate-300">
                    [{tab.engine}] · {tab.linksCount} enlaces · {tab.formsCount} formularios ·{' '}
                    {tab.tablesCount} tablas · {tab.headings.length} encabezados
                    {typeof tab.scrollOffset === 'number'
                      ? ` · scroll ${tab.scrollOffset}px`
                      : ''}
                  </div>
                  {tab.summary && (
                    <p className="mt-1.5 text-[11px] text-slate-400">{tab.summary}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
