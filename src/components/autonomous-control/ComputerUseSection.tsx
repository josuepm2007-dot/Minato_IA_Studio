import type { Dispatch, SetStateAction } from 'react';
import { CheckCircle2, CircleSlash } from 'lucide-react';
import { statusPillClasses } from './helpers';
import type { DesktopProbe, LinuxWorkerStatus } from './types';

interface ComputerUseSectionProps {
  handleDesktopAction: (action: string, extra?: Record<string, unknown>) => Promise<void>;
  linuxWorker: LinuxWorkerStatus | null;
  handleConnectLinuxWorker: () => Promise<void>;
  loading: boolean;
  coordSpace: "logical" | "physical";
  setCoordSpace: Dispatch<SetStateAction<"logical" | "physical">>;
  verifyVisual: boolean;
  setVerifyVisual: Dispatch<SetStateAction<boolean>>;
  ptrX: string;
  setPtrX: Dispatch<SetStateAction<string>>;
  ptrY: string;
  setPtrY: Dispatch<SetStateAction<string>>;
  dragToX: string;
  setDragToX: Dispatch<SetStateAction<string>>;
  dragToY: string;
  setDragToY: Dispatch<SetStateAction<string>>;
  scrollDir: "up" | "down" | "left" | "right";
  setScrollDir: Dispatch<SetStateAction<"up" | "down" | "left" | "right">>;
  scrollAmount: string;
  setScrollAmount: Dispatch<SetStateAction<string>>;
  desktopProbe: DesktopProbe | null;
  desktopResult: string | null;
}

export function ComputerUseSection({
  handleDesktopAction,
  linuxWorker,
  handleConnectLinuxWorker,
  loading,
  coordSpace,
  setCoordSpace,
  verifyVisual,
  setVerifyVisual,
  ptrX,
  setPtrX,
  ptrY,
  setPtrY,
  dragToX,
  setDragToX,
  dragToY,
  setDragToY,
  scrollDir,
  setScrollDir,
  scrollAmount,
  setScrollAmount,
  desktopProbe,
  desktopResult,
}: ComputerUseSectionProps) {
  return (
    <div className="space-y-7">
      <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">
              Entorno Linux / Kubuntu KDE Plasma 6 Wayland
            </h2>
            <p className="mt-1.5 text-xs text-slate-400">
              Sondeo real del host — nunca simula clics ni utiliza xdotool como solución universal en Wayland.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => handleDesktopAction('probe')}
              className="rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25"
            >
              Resondear entorno
            </button>
            <button
              type="button"
              onClick={() => handleDesktopAction('list_windows')}
              className="rounded-xl border border-violet-400/40 bg-violet-500/15 px-3.5 py-2 text-xs font-medium text-violet-200 transition hover:bg-violet-500/25"
            >
              Listar ventanas
            </button>
            <button
              type="button"
              onClick={() => handleDesktopAction('atspi_tree')}
              className="rounded-xl border border-violet-400/30 bg-violet-500/10 px-3.5 py-2 text-xs font-medium text-violet-200 transition hover:bg-violet-500/20"
            >
              Árbol AT-SPI
            </button>
            <button
              type="button"
              onClick={() => handleDesktopAction('screenshot')}
              className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
            >
              Capturar pantalla
            </button>
          </div>
        </div>

        {/* Real computer-use-linux MCP Worker Status */}
        {linuxWorker && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/25 p-4 text-xs">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-white">Worker MCP computer-use-linux</span>
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusPillClasses(linuxWorker.verified ? 'VERIFIED' : linuxWorker.detected ? 'PARTIAL' : 'UNAVAILABLE')}`}
                >
                  {linuxWorker.stage}
                </span>
                {linuxWorker.protocolTestOnly && (
                  <span className="rounded border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                    Protocol test only
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                {linuxWorker.isRealBinaryVerified
                  ? `Binario real verificado (${linuxWorker.binaryPath || 'PATH'}) · ${linuxWorker.toolsCount} tool(s)`
                  : linuxWorker.lastError || 'Binario Rust externo no instalado en este host.'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleConnectLinuxWorker}
              disabled={loading}
              className="shrink-0 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
            >
              Probar conexión worker
            </button>
          </div>
        )}

        <div className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-white">
              Control de puntero (Wayland / ydotool — requiere aprobación)
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <select
                value={coordSpace}
                onChange={(e) => setCoordSpace(e.target.value as 'logical' | 'physical')}
                className="rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-[11px] text-white"
              >
                <option value="logical">Coordenadas lógicas</option>
                <option value="physical">Coordenadas físicas</option>
              </select>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={verifyVisual}
                  onChange={(e) => setVerifyVisual(e.target.checked)}
                  className="accent-cyan-400"
                />
                Verificar diff visual
              </label>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <input
              type="number"
              value={ptrX}
              onChange={(e) => setPtrX(e.target.value)}
              placeholder="X"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              value={ptrY}
              onChange={(e) => setPtrY(e.target.value)}
              placeholder="Y"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              value={dragToX}
              onChange={(e) => setDragToX(e.target.value)}
              placeholder="Destino X"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              value={dragToY}
              onChange={(e) => setDragToY(e.target.value)}
              placeholder="Destino Y"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <select
              value={scrollDir}
              onChange={(e) =>
                setScrollDir(e.target.value as 'up' | 'down' | 'left' | 'right')
              }
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            >
              <option value="down">Scroll abajo</option>
              <option value="up">Scroll arriba</option>
              <option value="left">Scroll izq.</option>
              <option value="right">Scroll der.</option>
            </select>
            <input
              type="number"
              value={scrollAmount}
              onChange={(e) => setScrollAmount(e.target.value)}
              min={1}
              max={20}
              placeholder="Pasos"
              className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              {
                label: 'Mover',
                fn: () => handleDesktopAction('mouse_move', { x: Number(ptrX), y: Number(ptrY) }),
              },
              {
                label: 'Clic izq.',
                fn: () => handleDesktopAction('click', { x: Number(ptrX), y: Number(ptrY) }),
              },
              {
                label: 'Doble clic',
                fn: () =>
                  handleDesktopAction('double_click', { x: Number(ptrX), y: Number(ptrY) }),
              },
              {
                label: 'Clic der.',
                fn: () =>
                  handleDesktopAction('right_click', { x: Number(ptrX), y: Number(ptrY) }),
              },
              {
                label: 'Scroll',
                fn: () =>
                  handleDesktopAction('scroll', {
                    direction: scrollDir,
                    amount: Number(scrollAmount) || 3,
                  }),
              },
              {
                label: 'Arrastrar',
                fn: () =>
                  handleDesktopAction('drag', {
                    from: { x: Number(ptrX), y: Number(ptrY) },
                    to: { x: Number(dragToX), y: Number(dragToY) },
                  }),
              },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                onClick={btn.fn}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-cyan-400/40 hover:bg-cyan-500/10"
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {desktopProbe?.displayGeometry && (
          <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/5 px-4 py-3 text-xs text-cyan-100">
            Geometría ({desktopProbe.displayGeometry.source}):{' '}
            {desktopProbe.displayGeometry.logicalWidth}×
            {desktopProbe.displayGeometry.logicalHeight} lógico ·{' '}
            {desktopProbe.displayGeometry.physicalWidth}×
            {desktopProbe.displayGeometry.physicalHeight} físico · escala{' '}
            {desktopProbe.displayGeometry.scaleFactor}x ·{' '}
            {desktopProbe.displayGeometry.monitors.length} monitor(es).
          </div>
        )}

        {desktopResult && (
          <pre className="max-h-56 overflow-auto rounded-xl border border-white/10 bg-black/40 p-4 font-mono text-[11px] text-cyan-200">
            {desktopResult}
          </pre>
        )}

        {desktopProbe && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-black/25 p-4">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Sesión</div>
                <div className="mt-1.5 text-sm font-semibold text-white">
                  {desktopProbe.sessionType}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/25 p-4">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Escritorio</div>
                <div className="mt-1.5 text-sm font-semibold text-white">
                  {desktopProbe.desktop}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/25 p-4">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Wayland</div>
                <div className="mt-1.5 text-sm font-semibold text-white">
                  {desktopProbe.isWayland ? 'Sí' : 'No'}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/25 p-4">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Display gráfico
                </div>
                <div className="mt-1.5 text-sm font-semibold text-white">
                  {desktopProbe.hasDisplaySession ? 'Disponible' : 'Headless'}
                </div>
              </div>
            </div>

            {desktopProbe.requirements.length > 0 && (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-100">
                <div className="font-semibold">Requisitos reales detectados:</div>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[11px] text-amber-200/90">
                  {desktopProbe.requirements.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {desktopProbe.tools.map((t) => (
                <div
                  key={t.name}
                  className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-white">{t.name}</div>
                    <div className="mt-1 text-[11px] text-slate-400">{t.purpose}</div>
                  </div>
                  {t.available ? (
                    <CheckCircle2 size={16} className="shrink-0 text-emerald-400" />
                  ) : (
                    <CircleSlash size={16} className="shrink-0 text-slate-500" />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
