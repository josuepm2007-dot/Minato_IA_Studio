import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../cryptoVault.ts';

// Fase 26 · Autonomous Control (módulo 14 de 17): gobernador del trabajo
// autónomo. Horario permitido, pausa que manda, cola de encargos en orden
// (uno por uno), rondas con qué hizo / qué falló / qué sigue y resumen al
// volver. Sin límite interno de tokens: esto gobierna CUÁNDO trabaja solo,
// no cuánto piensa. Anti-bucle y cuotas reales viven en sus motores.

// Mismos números que src/utils/autonomousLimits.ts (test fija paridad).
export const AUTONOMOUS_QUEUE_MAX = 50;
export const AUTONOMOUS_ROUNDS_MAX = 100;

export interface AutonomousWindow {
  enabled: boolean;
  /** Minutos desde medianoche, hora local del servidor. */
  startMinutes: number;
  endMinutes: number;
}

export interface AutonomousGovernorSettings {
  paused: boolean;
  window: AutonomousWindow;
  /** Última vez que el usuario vio el resumen (ISO). */
  lastSeenAt?: string;
  updatedAt: string;
}

export type AutonomousQueueStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface AutonomousRoundReport {
  /** Qué hizo, con evidencia cuando la hay. */
  did: string[];
  /** Qué falló o quedó bloqueado, dicho claro. */
  failed: string[];
  /** Qué sigue (siguiente encargo o acción del usuario). */
  next: string;
}

export interface AutonomousQueueItem {
  id: string;
  ownerUid: string;
  instruction: string;
  projectId?: string;
  projectPath?: string;
  sessionId?: string;
  status: AutonomousQueueStatus;
  enqueuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  taskId?: string;
  resultSummary?: string;
  error?: string;
  round?: AutonomousRoundReport;
}

export interface AutonomousGovernorState {
  settings: AutonomousGovernorSettings;
  queue: AutonomousQueueItem[];
  /** Rondas terminadas (done/failed/interrupted), más reciente primero. */
  rounds: AutonomousQueueItem[];
  limits: { queueMax: number; roundsMax: number };
  counts: { queued: number; running: number; rounds: number };
  evicted: { queue: number; rounds: number; lastEvictedInstruction?: string };
  /** true si la cola quedó retenida tras un reinicio hasta reanudar. */
  heldAfterRestart: boolean;
  withinWindow: boolean;
  canWorkNow: boolean;
  blockedReason?: string;
}

export interface AutonomousAwaySummary {
  since?: string;
  done: number;
  failed: number;
  interrupted: number;
  items: Array<{
    id: string;
    instruction: string;
    status: AutonomousQueueStatus;
    finishedAt?: string;
    resultSummary?: string;
    error?: string;
  }>;
}

interface OwnerRecord {
  settings: AutonomousGovernorSettings;
  queue: AutonomousQueueItem[];
  rounds: AutonomousQueueItem[];
  evictedQueue: number;
  evictedRounds: number;
  lastEvictedInstruction?: string;
  heldAfterRestart: boolean;
}

function defaultSettings(): AutonomousGovernorSettings {
  return {
    paused: false,
    window: { enabled: false, startMinutes: 0, endMinutes: 0 },
    updatedAt: new Date().toISOString(),
  };
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomUUID().slice(0, 6)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

/** Misma regla que src/utils/autonomousLimits.ts (test fija paridad). */
export function isWithinAllowedWindow(
  minutesOfDay: number,
  startMinutes: number,
  endMinutes: number
): boolean {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  const start = ((startMinutes % 1440) + 1440) % 1440;
  const end = ((endMinutes % 1440) + 1440) % 1440;
  if (start === end) return true;
  if (start < end) return m >= start && m < end;
  return m >= start || m < end;
}

export class AutonomousGovernor {
  private readonly persistPath?: string;
  private owners = new Map<string, OwnerRecord>();
  private processing = new Set<string>();

  constructor(options?: { dataDir?: string }) {
    if (options?.dataDir) {
      this.persistPath = path.join(options.dataDir, 'autonomous-governor.json');
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf-8')) as {
        owners?: Record<string, OwnerRecord>;
      };
      for (const [ownerUid, rec] of Object.entries(raw.owners || {})) {
        if (!rec || typeof rec !== 'object') continue;
        const queue = Array.isArray(rec.queue) ? rec.queue : [];
        const rounds = Array.isArray(rec.rounds) ? rec.rounds : [];
        // Tras reiniciar nadie sigue gastando cuota: lo que corría queda
        // interrumpido y la cola queda retenida hasta reanudar a mano.
        let held = false;
        for (const item of queue) {
          if (item.status === 'running') {
            item.status = 'interrupted';
            item.finishedAt = new Date().toISOString();
            item.error = 'Interrumpido al reiniciar MINATO; no siguió gastando cuota.';
            item.round = {
              did: item.round?.did || [],
              failed: [...(item.round?.failed || []), 'Interrumpido al reiniciar MINATO.'],
              next: 'Reanuda la cola o vuelve a encargar la tarea.',
            };
            rounds.unshift(item);
          } else if (item.status === 'queued') {
            held = true;
          }
        }
        this.owners.set(ownerUid, {
          settings: { ...defaultSettings(), ...(rec.settings || {}) },
          queue: queue.filter((i) => i.status === 'queued'),
          rounds: rounds.slice(0, AUTONOMOUS_ROUNDS_MAX),
          evictedQueue: Number(rec.evictedQueue) || 0,
          evictedRounds: Number(rec.evictedRounds) || 0,
          lastEvictedInstruction: rec.lastEvictedInstruction,
          heldAfterRestart: held,
        });
      }
    } catch {
      // Archivo corrupto: se arranca limpio, sin inventar estado.
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      writeJsonAtomic(this.persistPath, { owners: Object.fromEntries(this.owners) });
    } catch {
      // No fatal: el estado en memoria sigue mandando en esta sesión.
    }
  }

  private record(ownerUid: string): OwnerRecord {
    let rec = this.owners.get(ownerUid);
    if (!rec) {
      rec = {
        settings: defaultSettings(),
        queue: [],
        rounds: [],
        evictedQueue: 0,
        evictedRounds: 0,
        heldAfterRestart: false,
      };
      this.owners.set(ownerUid, rec);
    }
    return rec;
  }

  /** ¿Puede trabajar solo ahora mismo? Pausa y horario mandan. */
  canWorkNow(
    ownerUid: string,
    now = new Date()
  ): { ok: boolean; withinWindow: boolean; reason?: string } {
    const rec = this.record(ownerUid);
    const { paused, window } = rec.settings;
    const minutes = now.getHours() * 60 + now.getMinutes();
    const withinWindow =
      !window.enabled || isWithinAllowedWindow(minutes, window.startMinutes, window.endMinutes);
    if (paused) {
      return { ok: false, withinWindow, reason: 'Trabajo autónomo en pausa (lo pausaste tú).' };
    }
    if (rec.heldAfterRestart) {
      return {
        ok: false,
        withinWindow,
        reason: 'Cola retenida tras el reinicio: reanúdala para que siga.',
      };
    }
    if (!withinWindow) {
      return {
        ok: false,
        withinWindow,
        reason: 'Fuera del horario permitido: MINATO no trabaja solo ahora.',
      };
    }
    return { ok: true, withinWindow };
  }

  getState(ownerUid: string, now = new Date()): AutonomousGovernorState {
    const rec = this.record(ownerUid);
    const gate = this.canWorkNow(ownerUid, now);
    return {
      settings: rec.settings,
      queue: [...rec.queue],
      rounds: [...rec.rounds],
      limits: { queueMax: AUTONOMOUS_QUEUE_MAX, roundsMax: AUTONOMOUS_ROUNDS_MAX },
      counts: {
        queued: rec.queue.filter((i) => i.status === 'queued').length,
        running: rec.queue.filter((i) => i.status === 'running').length,
        rounds: rec.rounds.length,
      },
      evicted: {
        queue: rec.evictedQueue,
        rounds: rec.evictedRounds,
        lastEvictedInstruction: rec.lastEvictedInstruction,
      },
      heldAfterRestart: rec.heldAfterRestart,
      withinWindow: gate.withinWindow,
      canWorkNow: gate.ok,
      blockedReason: gate.reason,
    };
  }

  updateSettings(
    ownerUid: string,
    patch: { paused?: boolean; window?: Partial<AutonomousWindow> }
  ): AutonomousGovernorState {
    const rec = this.record(ownerUid);
    if (typeof patch.paused === 'boolean') rec.settings.paused = patch.paused;
    if (patch.window) {
      const clamp = (v: unknown, fallback: number) =>
        typeof v === 'number' && Number.isFinite(v)
          ? Math.max(0, Math.min(1439, Math.round(v)))
          : fallback;
      rec.settings.window = {
        enabled:
          typeof patch.window.enabled === 'boolean'
            ? patch.window.enabled
            : rec.settings.window.enabled,
        startMinutes: clamp(patch.window.startMinutes, rec.settings.window.startMinutes),
        endMinutes: clamp(patch.window.endMinutes, rec.settings.window.endMinutes),
      };
    }
    rec.settings.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return this.getState(ownerUid);
  }

  /** Reanudar tras pausa/reinicio: la cola vuelve a poder avanzar. */
  resume(ownerUid: string): AutonomousGovernorState {
    const rec = this.record(ownerUid);
    rec.settings.paused = false;
    rec.heldAfterRestart = false;
    rec.settings.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return this.getState(ownerUid);
  }

  enqueue(
    ownerUid: string,
    input: {
      instruction: string;
      projectId?: string;
      projectPath?: string;
      sessionId?: string;
    }
  ): { item: AutonomousQueueItem; evicted?: AutonomousQueueItem } {
    const rec = this.record(ownerUid);
    const item: AutonomousQueueItem = {
      id: `autoq-${crypto.randomUUID().slice(0, 10)}`,
      ownerUid,
      instruction: redactSecrets(String(input.instruction || '')).slice(0, 4000),
      projectId: input.projectId,
      projectPath: input.projectPath,
      sessionId: input.sessionId,
      status: 'queued',
      enqueuedAt: new Date().toISOString(),
    };
    rec.queue.push(item);
    let evicted: AutonomousQueueItem | undefined;
    // Tope visible: si la cola se llena sale el encargo en espera más viejo
    // (nunca el que corre) y queda contado, no desaparece en silencio.
    while (rec.queue.filter((i) => i.status === 'queued').length > AUTONOMOUS_QUEUE_MAX) {
      const idx = rec.queue.findIndex((i) => i.status === 'queued' && i.id !== item.id);
      if (idx < 0) break;
      evicted = rec.queue.splice(idx, 1)[0];
      rec.evictedQueue += 1;
      rec.lastEvictedInstruction = evicted.instruction.slice(0, 120);
    }
    this.saveToDisk();
    return { item, evicted };
  }

  cancelQueued(ownerUid: string, itemId: string): boolean {
    const rec = this.record(ownerUid);
    const idx = rec.queue.findIndex((i) => i.id === itemId && i.status === 'queued');
    if (idx < 0) return false;
    const [item] = rec.queue.splice(idx, 1);
    item.status = 'cancelled';
    item.finishedAt = new Date().toISOString();
    item.round = { did: [], failed: ['Cancelado antes de empezar.'], next: 'Nada: encargo cancelado.' };
    this.pushRound(rec, item);
    this.saveToDisk();
    return true;
  }

  private pushRound(rec: OwnerRecord, item: AutonomousQueueItem): void {
    rec.rounds.unshift(item);
    while (rec.rounds.length > AUTONOMOUS_ROUNDS_MAX) {
      const evicted = rec.rounds.pop()!;
      rec.evictedRounds += 1;
      rec.lastEvictedInstruction = evicted.instruction.slice(0, 120);
    }
  }

  /**
   * Botón de pánico (parte del gobernador): pausa, cancela la cola en
   * espera y devuelve cuántos encargos se cancelaron. Detener la corrida
   * viva lo hace el hub abortando los controladores reales.
   */
  panic(ownerUid: string): { cancelledQueued: number; state: AutonomousGovernorState } {
    const rec = this.record(ownerUid);
    rec.settings.paused = true;
    rec.heldAfterRestart = false;
    let cancelledQueued = 0;
    for (const item of [...rec.queue]) {
      if (item.status !== 'queued') continue;
      item.status = 'cancelled';
      item.finishedAt = new Date().toISOString();
      item.round = {
        did: [],
        failed: ['Cancelado por el botón de pánico antes de empezar.'],
        next: 'Reanuda el trabajo autónomo cuando quieras.',
      };
      this.pushRound(rec, item);
      cancelledQueued += 1;
    }
    rec.queue = rec.queue.filter((i) => i.status === 'running');
    rec.settings.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return { cancelledQueued, state: this.getState(ownerUid) };
  }

  /** Resumen al volver: rondas terminadas desde la última vez que miró. */
  awaySummary(ownerUid: string): AutonomousAwaySummary {
    const rec = this.record(ownerUid);
    const since = rec.settings.lastSeenAt;
    const items = rec.rounds.filter(
      (r) => r.finishedAt && (!since || r.finishedAt > since)
    );
    return {
      since,
      done: items.filter((i) => i.status === 'done').length,
      failed: items.filter((i) => i.status === 'failed' || i.status === 'cancelled').length,
      interrupted: items.filter((i) => i.status === 'interrupted').length,
      items: items.slice(0, 20).map((i) => ({
        id: i.id,
        instruction: i.instruction.slice(0, 160),
        status: i.status,
        finishedAt: i.finishedAt,
        resultSummary: i.resultSummary,
        error: i.error,
      })),
    };
  }

  markSeen(ownerUid: string): AutonomousAwaySummary {
    const summary = this.awaySummary(ownerUid);
    const rec = this.record(ownerUid);
    rec.settings.lastSeenAt = new Date().toISOString();
    this.saveToDisk();
    return summary;
  }

  /**
   * Procesa la cola en orden, uno por uno. Antes de cada encargo vuelve a
   * mirar pausa y horario: si se pausó o salió del horario, se detiene y
   * lo que queda sigue en cola, declarado.
   */
  async processQueue(
    ownerUid: string,
    executor: (item: AutonomousQueueItem) => Promise<{
      ok: boolean;
      status: string;
      taskId?: string;
      summary: string;
      round: AutonomousRoundReport;
    }>,
    now: () => Date = () => new Date()
  ): Promise<{ processed: number; blockedReason?: string }> {
    if (this.processing.has(ownerUid)) {
      return { processed: 0, blockedReason: 'La cola ya se está procesando.' };
    }
    this.processing.add(ownerUid);
    let processed = 0;
    try {
      for (;;) {
        const rec = this.record(ownerUid);
        const next = rec.queue.find((i) => i.status === 'queued');
        if (!next) break;
        const gate = this.canWorkNow(ownerUid, now());
        if (!gate.ok) return { processed, blockedReason: gate.reason };
        next.status = 'running';
        next.startedAt = new Date().toISOString();
        this.saveToDisk();
        try {
          const result = await executor(next);
          next.taskId = result.taskId;
          next.resultSummary = redactSecrets(result.summary).slice(0, 600);
          next.round = result.round;
          next.status = result.ok ? 'done' : 'failed';
          if (!result.ok) next.error = result.round.failed[0] || result.summary;
        } catch (err) {
          next.status = 'failed';
          next.error = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 400);
          next.round = {
            did: [],
            failed: [next.error],
            next: 'Revisa el error y vuelve a encargar si hace falta.',
          };
        }
        next.finishedAt = new Date().toISOString();
        rec.queue = rec.queue.filter((i) => i.id !== next.id);
        this.pushRound(rec, next);
        processed += 1;
        this.saveToDisk();
      }
      return { processed };
    } finally {
      this.processing.delete(ownerUid);
    }
  }
}
