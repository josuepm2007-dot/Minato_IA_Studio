import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { Plus, Plug, RefreshCw, Trash2 } from 'lucide-react';
import type {
  ExtensionRecord,
  McpActivityLogEntry,
  McpServerPublic,
  McpToolDescriptor,
} from '../../types';

interface ExtensionsSectionProps {
  mcpServers: McpServerPublic[];
  loadMcp: () => Promise<void>;
  setShowNewMcpForm: Dispatch<SetStateAction<boolean>>;
  showNewMcpForm: boolean;
  handleSaveMcpServer: (e: FormEvent) => Promise<void>;
  mcpName: string;
  setMcpName: Dispatch<SetStateAction<string>>;
  mcpEndpointUrl: string;
  setMcpEndpointUrl: Dispatch<SetStateAction<string>>;
  mcpTransport: "streamable_http" | "sse_http";
  setMcpTransport: Dispatch<SetStateAction<"streamable_http" | "sse_http">>;
  mcpBearerToken: string;
  setMcpBearerToken: Dispatch<SetStateAction<string>>;
  busyAction: boolean;
  mcpToolArgsJson: string;
  setMcpToolArgsJson: Dispatch<SetStateAction<string>>;
  handleDisconnectMcp: (srv: McpServerPublic) => Promise<void>;
  handleConnectMcp: (srv: McpServerPublic) => Promise<void>;
  handleDeleteMcp: (srv: McpServerPublic) => Promise<void>;
  handleCallMcpTool: (srv: McpServerPublic, tool: McpToolDescriptor) => Promise<void>;
  handleReadMcpResource: (srv: McpServerPublic, uri: string) => Promise<void>;
  mcpOutput: string;
  mcpActivity: McpActivityLogEntry[];
  extensions: ExtensionRecord[];
  loadExtensions: () => Promise<void>;
  setShowNewExtForm: Dispatch<SetStateAction<boolean>>;
  showNewExtForm: boolean;
  extManifestJson: string;
  setExtManifestJson: Dispatch<SetStateAction<string>>;
  handleRegisterExtension: () => Promise<void>;
  handleToggleExtension: (ext: ExtensionRecord) => Promise<void>;
  handleRemoveExtension: (ext: ExtensionRecord) => Promise<void>;
}

export function ExtensionsSection({
  mcpServers,
  loadMcp,
  setShowNewMcpForm,
  showNewMcpForm,
  handleSaveMcpServer,
  mcpName,
  setMcpName,
  mcpEndpointUrl,
  setMcpEndpointUrl,
  mcpTransport,
  setMcpTransport,
  mcpBearerToken,
  setMcpBearerToken,
  busyAction,
  mcpToolArgsJson,
  setMcpToolArgsJson,
  handleDisconnectMcp,
  handleConnectMcp,
  handleDeleteMcp,
  handleCallMcpTool,
  handleReadMcpResource,
  mcpOutput,
  mcpActivity,
  extensions,
  loadExtensions,
  setShowNewExtForm,
  showNewExtForm,
  extManifestJson,
  setExtManifestJson,
  handleRegisterExtension,
  handleToggleExtension,
  handleRemoveExtension,
}: ExtensionsSectionProps) {
  return (
    <div className="space-y-4">
      {/* Real JSON-RPC 2.0 MCP Client Panel */}
      <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-100">
              <Plug size={14} className="text-cyan-400" />
              Conectores MCP Reales (JSON-RPC 2.0 · {mcpServers.length})
            </h3>
            <p className="mt-0.5 text-[11.5px] text-slate-400">
              Conexión real HTTP/SSE con descubrimiento de tools y resources, credenciales cifradas AES-256-GCM y aprobación explícita para tools mutantes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadMcp}
              className="btn-base px-2.5 py-1.5 text-[11.5px]"
            >
              <RefreshCw size={12} />
              Actualizar
            </button>
            <button
              type="button"
              onClick={() => setShowNewMcpForm((v) => !v)}
              className="btn-base btn-primary text-[11.5px]"
            >
              <Plus size={12} />
              Añadir servidor MCP
            </button>
          </div>
        </div>

        {showNewMcpForm && (
          <form
            onSubmit={handleSaveMcpServer}
            className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 md:grid-cols-2"
          >
            <input
              type="text"
              value={mcpName}
              onChange={(e) => setMcpName(e.target.value)}
              placeholder="Nombre (ej. GitHub MCP / Docs MCP)"
              className="field-input text-[12px]"
            />
            <input
              type="url"
              value={mcpEndpointUrl}
              onChange={(e) => setMcpEndpointUrl(e.target.value)}
              placeholder="https://mcp.ejemplo.com/rpc"
              className="field-input font-mono text-[12px]"
            />
            <select
              value={mcpTransport}
              onChange={(e) =>
                setMcpTransport(
                  e.target.value as 'streamable_http' | 'sse_http'
                )
              }
              className="field-input text-[12px]"
            >
              <option value="streamable_http">Streamable HTTP</option>
              <option value="sse_http">SSE + HTTP</option>
            </select>
            <input
              type="password"
              value={mcpBearerToken}
              onChange={(e) => setMcpBearerToken(e.target.value)}
              placeholder="Bearer token (opcional, cifrado en servidor)"
              autoComplete="off"
              className="field-input font-mono text-[12px]"
            />
            <div className="flex justify-end gap-2 md:col-span-2">
              <button
                type="button"
                onClick={() => setShowNewMcpForm(false)}
                className="btn-base px-3 py-1 text-[11.5px]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  busyAction || !mcpName.trim() || !mcpEndpointUrl.trim()
                }
                className="btn-base btn-primary text-[11.5px]"
              >
                Guardar servidor MCP
              </button>
            </div>
          </form>
        )}

        {mcpServers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-[11.5px] text-slate-500">
            No hay servidores MCP registrados todavía para esta cuenta.
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400">
                Argumentos JSON para invocación de tool:
              </span>
              <input
                type="text"
                value={mcpToolArgsJson}
                onChange={(e) => setMcpToolArgsJson(e.target.value)}
                className="field-input min-w-[240px] flex-1 py-1 font-mono text-[11px]"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {mcpServers.map((srv) => (
                <div
                  key={srv.id}
                  className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100">
                        {srv.name}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-slate-400">
                        {srv.endpointUrl}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded border px-2 py-0.5 text-[10px] ${
                        srv.status === 'connected'
                          ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                          : srv.status === 'error'
                            ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                            : 'border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      {srv.status}
                    </span>
                  </div>

                  {srv.lastError && (
                    <div className="text-[11px] text-rose-300">
                      {srv.lastError}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {srv.status === 'connected' ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleDisconnectMcp(srv)}
                        className="btn-base px-2 py-1 text-[11px]"
                      >
                        Desconectar
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleConnectMcp(srv)}
                        className="btn-base btn-primary px-2 py-1 text-[11px]"
                      >
                        Conectar
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleDeleteMcp(srv)}
                      className="btn-base btn-danger px-2 py-1 text-[11px]"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>

                  {srv.tools.length > 0 && (
                    <div className="space-y-1 border-t border-slate-800 pt-2">
                      <div className="text-[10.5px] font-semibold text-slate-300">
                        Tools ({srv.tools.length}):
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {srv.tools.map((t) => (
                          <button
                            key={t.name}
                            type="button"
                            disabled={busyAction || srv.status !== 'connected'}
                            onClick={() => handleCallMcpTool(srv, t)}
                            title={t.description || t.name}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                              t.readOnly
                                ? 'border-sky-500/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
                                : 'border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                            }`}
                          >
                            {t.name} ({t.readOnly ? 'RO' : 'RW'})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {srv.resources.length > 0 && (
                    <div className="space-y-1 border-t border-slate-800 pt-2">
                      <div className="text-[10.5px] font-semibold text-slate-300">
                        Resources ({srv.resources.length}):
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {srv.resources.map((r) => (
                          <button
                            key={r.uri}
                            type="button"
                            disabled={busyAction || srv.status !== 'connected'}
                            onClick={() => handleReadMcpResource(srv, r.uri)}
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300 hover:border-cyan-500/40"
                          >
                            {r.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {mcpOutput && (
          <pre className="max-h-56 overflow-y-auto rounded border border-slate-800 bg-[var(--bg-input)] p-2.5 font-mono text-[11px] text-slate-200 whitespace-pre-wrap">
            {mcpOutput}
          </pre>
        )}

        {mcpActivity.length > 0 && (
          <details className="rounded border border-slate-800 p-2">
            <summary className="cursor-pointer text-[11px] font-semibold text-slate-300">
              Actividad MCP reciente ({mcpActivity.length})
            </summary>
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto font-mono text-[10.5px]">
              {mcpActivity.slice(0, 15).map((act) => (
                <div key={act.id} className="text-slate-400">
                  [{act.ok ? 'OK' : 'ERR'}] {act.serverName} · {act.action} ·{' '}
                  {act.detail} ({act.durationMs}ms)
                </div>
              ))}
            </div>
          </details>
        )}
      </section>

      <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-[12px]">
        <div>
          <h3 className="text-[13.5px] font-semibold text-slate-100">
            Registro Formal de Extensiones y Conectores ({extensions.length})
          </h3>
          <p className="mt-0.5 text-[11.5px] text-slate-400">
            Manifiestos declarativos validados con versión semver, permisos explícitos y almacenamiento SHA-256 sin acceso cruzado entre usuarios.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadExtensions}
            className="btn-base px-2.5 py-1.5 text-[11.5px]"
          >
            <RefreshCw size={12} />
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => setShowNewExtForm((v) => !v)}
            className="btn-base btn-primary text-[11.5px]"
          >
            <Plus size={12} />
            Registrar manifiesto
          </button>
        </div>
      </section>

      {showNewExtForm && (
        <section className="surface-panel space-y-3 rounded-xl border p-4 text-[12px]">
          <div className="font-semibold text-slate-200">
            Registrar Manifiesto de Extensión (JSON validado)
          </div>
          <textarea
            value={extManifestJson}
            onChange={(e) => setExtManifestJson(e.target.value)}
            rows={11}
            className="field-input w-full font-mono text-[11.5px]"
            spellCheck={false}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewExtForm(false)}
              className="btn-base px-3 py-1.5 text-[11.5px]"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={handleRegisterExtension}
              className="btn-base btn-primary text-[11.5px]"
            >
              Validar y registrar
            </button>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {extensions.map((ext) => (
          <article
            key={ext.manifest.id}
            className="surface-panel flex flex-col justify-between gap-3 rounded-xl border p-4 text-[12px]"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="text-[13px] font-semibold text-slate-100">
                      {ext.manifest.name}
                    </h4>
                    <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      v{ext.manifest.version}
                    </span>
                    {ext.builtin ? (
                      <span className="rounded border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                        Integrada
                      </span>
                    ) : (
                      <span className="rounded border border-teal-500/35 bg-teal-500/15 px-1.5 py-0.5 text-[10px] text-teal-300">
                        Comunidad
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-slate-400">
                    {ext.manifest.id} · {ext.manifest.category} · {ext.manifest.entryType}
                  </div>
                </div>

                <span
                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-medium ${
                    ext.enabled
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  {ext.enabled ? 'Activa' : 'Pausada'}
                </span>
              </div>

              <p className="text-[11.5px] leading-relaxed text-slate-300">
                {ext.manifest.description}
              </p>

              <div className="flex flex-wrap gap-1">
                {ext.manifest.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                  >
                    perm:{perm}
                  </span>
                ))}
                {ext.manifest.capabilities.map((cap) => (
                  <span
                    key={cap}
                    className="rounded border border-slate-700/80 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                  >
                    {cap}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
              <span className="text-[10.5px] text-slate-400">
                {ext.compatibilityNote}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => handleToggleExtension(ext)}
                  className="btn-base px-2.5 py-1 text-[11px]"
                >
                  {ext.enabled ? 'Deshabilitar' : 'Habilitar'}
                </button>
                {!ext.builtin && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleRemoveExtension(ext)}
                    className="btn-base btn-danger px-2 py-1 text-[11px]"
                    title="Eliminar extensión personalizada"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
