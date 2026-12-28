// Fase 14.5 · Crear proyecto sin congelarse.
//
// El respaldo privado en GitHub nunca puede dejar el modal en
// «Creando…» eterno: se espera con timeout razonable y, si vence o
// falla, el proyecto local ya creado se entrega igual con el error
// visible y opción de reintentar el respaldo.

export const PROJECT_BACKUP_TIMEOUT_MS = 15_000;

export interface BackupFlushOutcome {
  ok: boolean;
  timedOut: boolean;
  queuedInOutbox: boolean;
  error?: string;
  result?: { processed: number; succeeded: number; failed: number };
}

export async function flushBackupWithTimeout(
  flush: () => Promise<{ processed: number; succeeded: number; failed: number }>,
  timeoutMs: number = PROJECT_BACKUP_TIMEOUT_MS
): Promise<BackupFlushOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      flush(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `El respaldo en GitHub no respondió en ${Math.round(timeoutMs / 1000)}s. El proyecto local quedó creado; el respaldo sigue en cola y puedes reintentarlo.`
              )
            ),
          timeoutMs
        );
      }),
    ]);
    return {
      ok: result.failed === 0,
      timedOut: false,
      queuedInOutbox: result.failed > 0,
      ...(result.failed > 0
        ? { error: `El respaldo terminó con ${result.failed} fallo(s); quedó en cola para reintento.` }
        : {}),
      result,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      timedOut: /no respondió en/.test(message),
      queuedInOutbox: true,
      error: message,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
