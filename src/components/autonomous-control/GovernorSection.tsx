import { useCallback, useEffect, useState } from 'react';
import { apiFetch, readJsonResponse } from '../../utils/http';
import {
  AUTONOMOUS_QUEUE_MAX,
  AUTONOMOUS_ROUNDS_MAX,
  formatMinutesOfDay,
} from '../../utils/autonomousLimits';

// Fase 26: gobernador del trabajo autónomo — horario permitido, pausa que
// manda, botón de pánico, cola de encargos en orden y resumen al volver.

interface QueueItem {
  id: string;
  instruction: string;
  status: string;
  enqueuedAt: string;
  finishedAt?: string;
  resultSummary?: string;
  error?: string;
  round?: { did: string[]; failed: string[]; next: string };
}

interface GovernorState {
  settings: {
    paused: boolean;
    window: { enabled: boolean; startMinutes: number; endMinutes: number };
  };
  queue: QueueItem[];
  rounds: QueueItem[];
  counts: { queued: number; running: number; rounds: number };
  evicted: { queue: number; rounds: number; lastEvictedInstruction?: string };
  heldAfterRestart: boolean;
  withinWindow: boolean;
  canWorkNow: boolean;
  blockedReason?: string;
}

interface AwaySummary {
  done: number;
  failed: number;
  interrupted: number;
  items: Array<{ id: string; instruction: string; status: string; resultSummary?: string; error?: string }>;
}

function minutesToTime(minutes: number): string {
  return formatMinutesOfDay(minutes);
}

function timeToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function GovernorSection({
  projectId,
  projectPath,
  onStatusMessage,
}: {
  projectId?: string;
  projectPath?: string;
  onStatusMessage?: (msg: string) => void;
}) {
  const [governor, setGovernor] = useState<GovernorState | null>(null);
  const [away, setAway] = useState<AwaySummary | null>(null);
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/autonomous/governor');
      const json = await readJsonResponse<{ governor: GovernorState; awaySummary: AwaySummary }>(res);
      setGovernor(json.governor);
      setAway(json.awaySummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (path: string, init?: RequestInit, message?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        ...init,
      });
      const json = await readJsonResponse<Record<string, unknown>>(res);
      if (json.governor) setGovernor(json.governor as GovernorState);
      if (json.awaySummary) setAway(json.awaySummary as AwaySummary);
      if (message) onStatusMessage?.(message);
      await load();
      return json;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveWindow = async (window: GovernorState['settings']['window']) => {
    await act(
      '/api/autonomous/governor/settings',
      { method: 'PUT', body: JSON.stringify({ window }) },
      window.enabled
        ? `Horario autónomo: ${minutesToTime(window.startMinutes)}–${minutesToTime(window.endMinutes)}.`
        : 'Horario autónomo desactivado: puede trabajar solo a cualquier hora.'
    );
  };

  const enqueue = async () => {
    const text = instruction.trim();
    if (!text) return;
    const json = await act(
      '/api/autonomous/governor/queue',
      { body: JSON.stringify({ instruction: text, projectId, projectPath }) },
      'Encargo agregado a la cola autónoma.'
    );
    if (json) {
      setInstruction('');
      if (typeof json.blockedReason === 'string') {
        onStatusMessage?.(`En cola, pero no corre todavía: ${json.blockedReason}`);
      }
      if (json.evicted) {
        onStatusMessage?.('La cola estaba llena: salió el encargo en espera más viejo (contado abajo).');
      }
    }
  };

  if (!governor) {
    return (
      <div className="glass-card rounded-2xl p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-white">Trabajo autónomo</h3>
        <p className="mt-2 text-xs text-slate-400">{error || 'Cargando gobernador…'}</p>
      </div>
    );
  }

  const { settings, counts, evicted } = governor;
  const awayTotal = away ? away.done + away.failed + away.interrupted : 0;

  return (
    <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-white">
          Trabajo autónomo · cola {counts.queued + counts.running}/{AUTONOMOUS_QUEUE_MAX} · rondas{' '}
          {counts.rounds}/{AUTONOMOUS_ROUNDS_MAX}
        </h3>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
            governor.canWorkNow
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-amber-500/15 text-amber-300'
          }`}
        >
          {governor.canWorkNow ? 'Puede trabajar solo' : governor.blockedReason || 'Detenido'}
        </span>
      </div>

      {error && <p className="text-xs text-rose-300">{error}</p>}
      {governor.heldAfterRestart && (
        <p className="text-xs text-amber-300">
          La cola quedó retenida tras el reinicio para no gastar cuota sin tu sí. Pulsa Reanudar para
          que siga.
        </p>
      )}
      {(evicted.queue > 0 || evicted.rounds > 0) && (
        <p className="text-xs text-slate-400">
          Expulsados por tope: {evicted.queue} encargo(s), {evicted.rounds} ronda(s)
          {evicted.lastEvictedInstruction ? ` · último: «${evicted.lastEvictedInstruction}»` : ''}
        </p>
      )}

      {away && awayTotal > 0 && (
        <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/[0.06] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-cyan-200">
              Mientras no estabas: {away.done} terminada(s), {away.failed} fallida(s)
              {away.interrupted > 0 ? `, ${away.interrupted} interrumpida(s)` : ''}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act('/api/autonomous/governor/seen')}
              className="rounded-lg border border-cyan-400/40 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-50"
            >
              Ya lo vi
            </button>
          </div>
          <ul className="space-y-1 text-xs text-slate-300">
            {away.items.map((item) => (
              <li key={item.id}>
                [{item.status}] {item.instruction}
                {item.resultSummary ? ` — ${item.resultSummary}` : ''}
                {item.error ? ` — ${item.error}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {settings.paused || governor.heldAfterRestart ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act('/api/autonomous/governor/resume', undefined, 'Trabajo autónomo reanudado.')}
            className="rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
          >
            Reanudar
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act('/api/autonomous/governor/pause', undefined, 'Trabajo autónomo en pausa.')
            }
            className="rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
          >
            Pausar todo
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                'Botón de pánico: detiene la corrida viva, cancela la cola y apaga los horarios programados. ¿Seguir?'
              )
            ) {
              void act('/api/autonomous/governor/panic', undefined, 'Pánico ejecutado: todo lo autónomo detenido.');
            }
          }}
          className="rounded-lg bg-rose-500/25 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/40 disabled:opacity-50"
        >
          ⛔ Botón de pánico
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.window.enabled}
            disabled={busy}
            onChange={(e) => void saveWindow({ ...settings.window, enabled: e.target.checked })}
          />
          Solo trabajar solo entre
        </label>
        <input
          type="time"
          value={minutesToTime(settings.window.startMinutes)}
          disabled={busy || !settings.window.enabled}
          onChange={(e) =>
            void saveWindow({ ...settings.window, startMinutes: timeToMinutes(e.target.value) })
          }
          className="rounded-lg border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white disabled:opacity-50"
        />
        <span>y</span>
        <input
          type="time"
          value={minutesToTime(settings.window.endMinutes)}
          disabled={busy || !settings.window.enabled}
          onChange={(e) =>
            void saveWindow({ ...settings.window, endMinutes: timeToMinutes(e.target.value) })
          }
          className="rounded-lg border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white disabled:opacity-50"
        />
        <span className="text-slate-400">
          {settings.window.enabled
            ? governor.withinWindow
              ? '(ahora dentro del horario)'
              : '(ahora fuera del horario)'
            : '(sin horario: cualquier hora)'}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void enqueue();
          }}
          placeholder="Encargo para la cola autónoma (se hacen en orden, uno por uno)"
          className="min-w-[240px] flex-1 rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500"
        />
        <button
          type="button"
          disabled={busy || !instruction.trim()}
          onClick={() => void enqueue()}
          className="rounded-lg bg-violet-500/25 px-3 py-2 text-xs font-medium text-violet-100 hover:bg-violet-500/40 disabled:opacity-50"
        >
          Agregar a la cola
        </button>
      </div>

      {governor.queue.length > 0 && (
        <ul className="space-y-1.5 text-xs text-slate-300">
          {governor.queue.map((item, idx) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {idx + 1}. [{item.status === 'running' ? 'corriendo' : 'en cola'}] {item.instruction}
              </span>
              {item.status === 'queued' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(`/api/autonomous/governor/queue/${item.id}`, { method: 'DELETE', body: undefined })
                  }
                  className="rounded border border-slate-600 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700/50 disabled:opacity-50"
                >
                  Cancelar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {governor.rounds.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-300">Últimas rondas</p>
          {governor.rounds.slice(0, 5).map((round) => (
            <div key={round.id} className="rounded-xl border border-slate-700/70 p-3 text-xs text-slate-300 space-y-1">
              <p>
                [{round.status}] {round.instruction}
                {round.resultSummary ? ` — ${round.resultSummary}` : ''}
              </p>
              {round.round?.did.map((line, i) => (
                <p key={`d-${i}`} className="text-emerald-300/90">✓ {line}</p>
              ))}
              {round.round?.failed.map((line, i) => (
                <p key={`f-${i}`} className="text-rose-300/90">✗ {line}</p>
              ))}
              {round.round?.next && <p className="text-slate-400">Sigue: {round.round.next}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
