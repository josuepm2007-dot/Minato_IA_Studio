import http from 'node:http';

/**
 * Fase 41 · Preview que no muere.
 *
 * Antes: un solo intento contra el puerto que el backend aislado tenía en
 * ese instante, con timeout de 15 s. Si el backend se reiniciaba y cambiaba
 * de puerto (pasó en vivo con MINATO FINANCE AI: tres puertos en 5 minutos),
 * la petición colgaba los 15 s, salía 504 y el error quedaba pegado en la
 * vista previa hasta refrescar a mano.
 *
 * Ahora el proxy de MINATO (no cada proyecto generado) se reconecta solo:
 * - Si el backend está arrancando, espera a que haya puerto en vez de
 *   responder 503 al instante (la petición aún no se envió: seguro para
 *   cualquier método).
 * - Cada intento re-resuelve el puerto actual: si cambió, el siguiente
 *   intento va al puerto nuevo.
 * - Aborto corto por intento en lecturas (GET/HEAD/OPTIONS) y reintento con
 *   pausa breve hasta agotar el presupuesto total declarado.
 * - ECONNREFUSED (nadie escuchaba: la petición no se procesó) se reintenta
 *   con cualquier método; ECONNRESET/timeout solo en lecturas, para no
 *   duplicar un POST que quizá sí se procesó.
 * - Si aun así falla, la respuesta declara `retryable: true`, cabecera
 *   `X-Minato-Preview-Retryable: 1` y `Retry-After`, para que el puente de
 *   preview reintente la lectura sin refrescar la página.
 */

export const PREVIEW_PROXY_TOTAL_BUDGET_MS = 30_000;
export const PREVIEW_PROXY_IDEMPOTENT_ATTEMPT_TIMEOUT_MS = 8_000;
export const PREVIEW_PROXY_WRITE_ATTEMPT_TIMEOUT_MS = 15_000;
export const PREVIEW_PROXY_MAX_ATTEMPTS = 5;
export const PREVIEW_PROXY_RETRY_DELAY_MS = 700;
export const PREVIEW_PROXY_PORT_POLL_MS = 250;
export const PREVIEW_PROXY_MAX_BUFFERED_BODY_BYTES = 10 * 1024 * 1024;

const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isPreviewIdempotentMethod(method: string): boolean {
  return IDEMPOTENT_METHODS.has(String(method || 'GET').toUpperCase());
}

/** ¿Este fallo de conexión se puede reintentar sin duplicar efectos? */
export function previewProxyFailureIsRetryable(
  method: string,
  code: string,
  timedOut: boolean
): boolean {
  if (code === 'ECONNREFUSED') return true; // nadie escuchaba: no se procesó
  if (!isPreviewIdempotentMethod(method)) return false;
  return timedOut || code === 'ECONNRESET' || code === 'EPIPE' || code === 'ECONNABORTED';
}

export interface PreviewProxyDeps {
  /** Puerto actual del backend aislado, o null si no está corriendo. */
  getPort: () => number | null;
  /** Estado del backend: starting | running | stopped | error | blocked. */
  getState: () => string;
  /** Causa útil de la última caída, si los logs la traen. */
  getCause: () => string | null;
  /**
   * Fase 63: arranca el backend aislado si está detenido o en error.
   * Se llama como máximo una vez por petición; sin esta dependencia el
   * proxy conserva el 503 honesto de la Fase 41.
   */
  ensureStarted?: () => Promise<{
    state: string;
    port?: number;
    error?: string;
  }>;
}

export interface PreviewProxyOptions {
  totalBudgetMs?: number;
  idempotentAttemptTimeoutMs?: number;
  writeAttemptTimeoutMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  portPollMs?: number;
  maxBufferedBodyBytes?: number;
}

export interface PreviewProxyRequest {
  method: string;
  upstreamPath: string;
  headers: http.OutgoingHttpHeaders;
  /** Cuerpo entrante; se bufferiza (con tope) para poder reenviarlo. */
  body: AsyncIterable<Buffer | string>;
  /** Cabeceras extra para la respuesta (p. ej. CORS de origen opaco). */
  extraResponseHeaders?: Record<string, string>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): void {
  if (res.headersSent || res.writableEnded) return;
  const text = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(text);
}

type AttemptOutcome =
  | { kind: 'responded' }
  | { kind: 'failed'; code: string; timedOut: boolean; message: string };

function attemptOnce(args: {
  port: number;
  method: string;
  upstreamPath: string;
  headers: http.OutgoingHttpHeaders;
  bufferedBody: Buffer | null;
  bodyStream: AsyncIterable<Buffer | string> | null;
  timeoutMs: number;
  res: http.ServerResponse;
  extraResponseHeaders: Record<string, string>;
}): Promise<AttemptOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: AttemptOutcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    const headers = { ...args.headers, host: `127.0.0.1:${args.port}` };
    if (args.bufferedBody) {
      headers['content-length'] = String(args.bufferedBody.length);
      delete headers['transfer-encoding'];
    }
    const proxyReq = http.request(
      {
        host: '127.0.0.1',
        port: args.port,
        method: args.method,
        path: args.upstreamPath,
        headers,
        timeout: args.timeoutMs,
      },
      (proxyRes) => {
        if (!args.res.headersSent && !args.res.writableEnded) {
          args.res.statusCode = proxyRes.statusCode || 502;
          for (const [rk, rv] of Object.entries(proxyRes.headers)) {
            if (!rv) continue;
            const low = rk.toLowerCase();
            if (low === 'set-cookie' || low === 'transfer-encoding') continue;
            args.res.setHeader(rk, rv);
          }
          for (const [k, v] of Object.entries(args.extraResponseHeaders)) {
            args.res.setHeader(k, v);
          }
          proxyRes.pipe(args.res);
          proxyRes.on('end', () => finish({ kind: 'responded' }));
          proxyRes.on('error', () => finish({ kind: 'responded' }));
        } else {
          proxyRes.resume();
          finish({ kind: 'responded' });
        }
      }
    );
    proxyReq.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code || '';
      finish({ kind: 'failed', code, timedOut: false, message: err.message });
    });
    proxyReq.on('timeout', () => {
      // Aborto corto: no esperamos los 15 s pegados si el puerto ya no es.
      proxyReq.destroy();
      finish({
        kind: 'failed',
        code: 'ETIMEDOUT',
        timedOut: true,
        message: 'Tiempo de espera agotado conectando con el backend aislado.',
      });
    });
    if (args.bufferedBody) {
      proxyReq.end(args.bufferedBody.length ? args.bufferedBody : undefined);
    } else if (args.bodyStream) {
      const bodyStream = args.bodyStream;
      (async () => {
        try {
          for await (const chunk of bodyStream) {
            proxyReq.write(chunk);
          }
          proxyReq.end();
        } catch {
          proxyReq.destroy();
        }
      })();
    } else {
      proxyReq.end();
    }
  });
}

/**
 * Reenvía la petición al backend aislado reconectando solo si el backend
 * cambia de puerto o se reinicia. Nunca lanza: responde siempre.
 */
export async function forwardPreviewApiRequest(
  request: PreviewProxyRequest,
  res: http.ServerResponse,
  deps: PreviewProxyDeps,
  options: PreviewProxyOptions = {}
): Promise<{ attempts: number; status: number }> {
  const method = String(request.method || 'GET').toUpperCase();
  const totalBudgetMs = options.totalBudgetMs ?? PREVIEW_PROXY_TOTAL_BUDGET_MS;
  const maxAttempts = options.maxAttempts ?? PREVIEW_PROXY_MAX_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? PREVIEW_PROXY_RETRY_DELAY_MS;
  const portPollMs = options.portPollMs ?? PREVIEW_PROXY_PORT_POLL_MS;
  const maxBuffered = options.maxBufferedBodyBytes ?? PREVIEW_PROXY_MAX_BUFFERED_BODY_BYTES;
  const attemptTimeoutMs = isPreviewIdempotentMethod(method)
    ? options.idempotentAttemptTimeoutMs ?? PREVIEW_PROXY_IDEMPOTENT_ATTEMPT_TIMEOUT_MS
    : options.writeAttemptTimeoutMs ?? PREVIEW_PROXY_WRITE_ATTEMPT_TIMEOUT_MS;
  const extra = request.extraResponseHeaders || {};
  const deadline = Date.now() + totalBudgetMs;

  // Bufferizar el cuerpo para poder reenviarlo en un reintento. Si supera el
  // tope, se cae al comportamiento anterior: un solo intento en streaming.
  let bufferedBody: Buffer | null = Buffer.alloc(0);
  let bodyStream: AsyncIterable<Buffer | string> | null = null;
  {
    const chunks: Buffer[] = [];
    let total = 0;
    const iterator = request.body[Symbol.asyncIterator]();
    let overflowFirst: Buffer | null = null;
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      const buf = Buffer.isBuffer(next.value) ? next.value : Buffer.from(String(next.value));
      total += buf.length;
      if (total > maxBuffered) {
        overflowFirst = buf;
        break;
      }
      chunks.push(buf);
    }
    if (overflowFirst) {
      const head = Buffer.concat([...chunks, overflowFirst]);
      bufferedBody = null;
      bodyStream = (async function* () {
        yield head;
        for (;;) {
          const next = await iterator.next();
          if (next.done) break;
          yield next.value;
        }
      })();
    } else {
      bufferedBody = Buffer.concat(chunks);
    }
  }
  const canRetryBody = bufferedBody !== null;

  let attempts = 0;
  let lastFailure: { code: string; timedOut: boolean; message: string } | null = null;
  // Fase 63: un solo autoarranque por petición, nunca en bucle.
  let ensureUsed = false;
  const tryEnsureStarted = async (): Promise<{
    state: string;
    port?: number;
    error?: string;
  } | null> => {
    if (!deps.ensureStarted || ensureUsed) return null;
    ensureUsed = true;
    try {
      return await deps.ensureStarted();
    } catch (err) {
      return {
        state: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  for (;;) {
    // Esperar puerto si está arrancando/reiniciando (aún no se envió nada).
    let port = deps.getPort();
    while (!port && deps.getState() === 'starting' && Date.now() < deadline) {
      await sleep(Math.min(portPollMs, Math.max(1, deadline - Date.now())));
      port = deps.getPort();
    }
    // Fase 63: detenido o en error ya no es 503 a secas: la primera llamada
    // a la API de la preview arranca el backend solo y sigue con la misma
    // petición, sin refrescar. Si no puede, 503 honesto con la causa.
    if (!port && deps.ensureStarted && !ensureUsed && Date.now() < deadline) {
      const stateBefore = deps.getState();
      if (stateBefore === 'stopped' || stateBefore === 'error') {
        const ensured = await tryEnsureStarted();
        port =
          deps.getPort() ??
          (ensured?.state === 'running' && ensured.port ? ensured.port : null);
        if (!port && ensured) {
          const blocked = ensured.state === 'blocked';
          const cause = ensured.error || deps.getCause();
          sendJson(
            res,
            503,
            {
              error: cause
                ? `El backend aislado no pudo arrancar solo: ${cause}`
                : 'El backend aislado no pudo arrancar solo.',
              category: blocked ? 'backend_blocked' : 'backend_connection_error',
              retryable: !blocked,
              suggestion: blocked
                ? 'Revisa el proyecto en Live Studio: el autoarranque está bloqueado por la causa indicada.'
                : 'La preview lo reintentará sola; si sigue cayendo, revisa el error en Live Studio.',
            },
            {
              ...extra,
              ...(!blocked
                ? { 'Retry-After': '5', 'X-Minato-Preview-Retryable': '1' }
                : {}),
            }
          );
          return { attempts, status: 503 };
        }
      }
    }
    if (!port) {
      const starting = deps.getState() === 'starting';
      const status = 503;
      sendJson(
        res,
        status,
        {
          error: starting
            ? 'El backend aislado todavía está arrancando; reintenta en unos segundos o refresca la preview.'
            : 'Backend detenido en vista previa.',
          category: starting ? 'backend_starting' : 'backend_connection_error',
          retryable: starting,
          suggestion: starting
            ? 'Espera a que diga «Backend activo» y refresca la preview.'
            : 'Inicia el backend aislado del proyecto desde Live Studio.',
        },
        {
          ...extra,
          ...(starting
            ? { 'Retry-After': '2', 'X-Minato-Preview-Retryable': '1' }
            : {}),
        }
      );
      return { attempts, status };
    }

    attempts += 1;
    const remaining = deadline - Date.now();
    const outcome = await attemptOnce({
      port,
      method,
      upstreamPath: request.upstreamPath,
      headers: request.headers,
      bufferedBody,
      bodyStream,
      timeoutMs: Math.max(250, Math.min(attemptTimeoutMs, remaining)),
      res,
      extraResponseHeaders: extra,
    });
    if (outcome.kind === 'responded') {
      return { attempts, status: res.statusCode || 200 };
    }
    lastFailure = outcome;

    const mayRetry =
      canRetryBody &&
      attempts < maxAttempts &&
      Date.now() < deadline &&
      previewProxyFailureIsRetryable(method, outcome.code, outcome.timedOut);
    if (!mayRetry) break;
    // Fase 63: si nadie escuchaba (ECONNREFUSED: la petición no se procesó)
    // y el backend quedó detenido/en error, se autoarranca una vez antes de
    // reenviar. Tras reset/timeout de un POST jamás se llega aquí.
    if (outcome.code === 'ECONNREFUSED' && deps.ensureStarted && !ensureUsed) {
      const stateNow = deps.getState();
      if (stateNow === 'stopped' || stateNow === 'error' || stateNow === 'running') {
        await tryEnsureStarted();
      }
    }
    // Pausa breve y re-resolver puerto en la siguiente vuelta: si el backend
    // cambió de puerto, el reintento va al nuevo sin refrescar la preview.
    await sleep(Math.min(retryDelayMs, Math.max(1, deadline - Date.now())));
  }

  const failure = lastFailure || { code: '', timedOut: false, message: 'Sin respuesta.' };
  const state = deps.getState();
  if (
    (failure.code === 'ECONNREFUSED' || failure.code === 'ECONNRESET') &&
    (state === 'starting' || state === 'running')
  ) {
    sendJson(
      res,
      503,
      {
        error:
          'El backend aislado todavía está arrancando; reintenta en unos segundos o refresca la preview.',
        category: 'backend_starting',
        retryable: true,
      },
      { ...extra, 'Retry-After': '2', 'X-Minato-Preview-Retryable': '1' }
    );
    return { attempts, status: 503 };
  }
  if (failure.timedOut) {
    sendJson(
      res,
      504,
      {
        error: 'Tiempo de espera agotado conectando con el backend aislado.',
        category: 'backend_connection_error',
        retryable: isPreviewIdempotentMethod(method),
      },
      {
        ...extra,
        'Retry-After': '2',
        ...(isPreviewIdempotentMethod(method)
          ? { 'X-Minato-Preview-Retryable': '1' }
          : {}),
      }
    );
    return { attempts, status: 504 };
  }
  const cause = deps.getCause();
  sendJson(
    res,
    502,
    {
      error: cause
        ? `El backend aislado se cayó al pedir ${request.upstreamPath}: ${cause}`
        : `No se pudo conectar con el backend aislado al pedir ${request.upstreamPath}: ${failure.message}`,
      category: 'backend_connection_error',
      retryable: isPreviewIdempotentMethod(method),
    },
    {
      ...extra,
      ...(isPreviewIdempotentMethod(method)
        ? { 'Retry-After': '2', 'X-Minato-Preview-Retryable': '1' }
        : {}),
    }
  );
  return { attempts, status: 502 };
}
