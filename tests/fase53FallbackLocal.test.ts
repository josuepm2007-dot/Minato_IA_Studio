// Fase 53 · Corrida real con fallback local: si los proveedores gratis
// fallan (429/503), Ollama local verificado rescata sin gastar claves;
// apagado/sin modelos no rescata ni finge y un modelo no instalado
// nunca se inventa. Todo con servidores de prueba locales/mock:
// el Ollama es un servidor HTTP real en loopback (GET /api/tags +
// POST /api/chat con 404 si el modelo no está instalado, como el real)
// y los gratis de nube fallan en el doble del registro, sin claves.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderRetryManager } from '../server/autonomous/providerRetryManager.ts';
import { selectFreeRetryCandidates } from '../server/freeRetryPolicy.ts';
import { clearOllamaProbeCache, probeOllamaLocal } from '../server/ollamaLocal.ts';
import { ProviderExecutionBridge } from '../server/providerExecutionBridge.ts';
import { ProviderRegistry } from '../server/providers.ts';
import type { ChatMessageInput } from '../server/types.ts';

interface MockOllama {
  server: http.Server;
  baseUrl: string;
  chatModels: string[];
  chatAuth: Array<string | undefined>;
  tagsHits: () => number;
}

function startMockOllama(models: Array<{ name: string; size: number }>): Promise<MockOllama> {
  const chatModels: string[] = [];
  const chatAuth: Array<string | undefined> = [];
  let tags = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/tags' && req.method === 'GET') {
      tags += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models }));
      return;
    }
    if (req.url === '/api/chat' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}') as { model?: string; stream?: boolean };
        chatModels.push(String(parsed.model || ''));
        chatAuth.push(req.headers.authorization);
        // Como el Ollama real: modelo no instalado = 404, no se inventa.
        if (!models.some((m) => m.name === parsed.model)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `model '${parsed.model}' not found, try pulling it first` }));
          return;
        }
        if (parsed.stream) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write(`${JSON.stringify({ message: { content: `rescate local ${parsed.model}` }, done: false })}\n`);
          res.write(`${JSON.stringify({ message: { content: '' }, done: true, prompt_eval_count: 3, eval_count: 4 })}\n`);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          message: { role: 'assistant', content: `rescate local ${parsed.model}` },
          prompt_eval_count: 3,
          eval_count: 4,
        }));
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        chatModels,
        chatAuth,
        tagsHits: () => tags,
      });
    });
  });
}

const httpError = (status: number, message: string) => {
  const err = new Error(`HTTP ${status} ${message}`) as Error & { status: number };
  err.status = status;
  return err;
};

describe('Fase 53 · corrida real con fallback local', () => {
  const prevEnv = process.env.MINATO_RUNTIME_ENV;
  let tmpDir: string;
  let servers: http.Server[] = [];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-f53-'));
    process.env.MINATO_RUNTIME_ENV = 'local_machine';
    clearOllamaProbeCache();
  });

  afterEach(async () => {
    if (prevEnv === undefined) delete process.env.MINATO_RUNTIME_ENV;
    else process.env.MINATO_RUNTIME_ENV = prevEnv;
    for (const s of servers) await new Promise<void>((r) => s.close(() => r()));
    servers = [];
    clearOllamaProbeCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /**
   * Puente real + reintento real + registro real para Ollama.
   * Groq (principal) y Gemini (gratis rápido) fallan en el doble;
   * Ollama se delega al ProviderRegistry real contra el mock local.
   */
  function bridgeWithFailingFree(ollamaUrl: string, configuredModel: string) {
    const real = new ProviderRegistry(undefined, tmpDir);
    real.upsert('Ollama', {
      type: 'ollama', url: ollamaUrl, model: configuredModel, key: '', enabled: true, priority: 30,
    }, 'u1');
    const calls: string[] = [];
    const cloudCfg = (model: string) => ({
      type: 'openai_compatible', url: 'https://example.invalid/v1/chat/completions',
      model, key: 'clave-falsa-de-prueba', enabled: true,
    });
    const registryDouble = {
      get: (name: string) =>
        name === 'Groq' ? cloudCfg('llama-gratis')
        : name === 'Gemini' ? cloudCfg('gemini-gratis')
        : real.get(name, 'u1'),
      availableProviders: () => ['Groq', 'Gemini', 'Ollama'],
      checkFreeModeCompliance: () => undefined,
      hasHealthyKey: () => false,
      ask: async (messages: ChatMessageInput[], provider: string, _signal: unknown, opts?: { modelOverride?: string }) => {
        calls.push(provider);
        if (provider === 'Groq') throw httpError(429, 'rate limit: cuota agotada');
        if (provider === 'Gemini') throw httpError(503, 'service unavailable overloaded');
        return real.ask(messages, 'Ollama', {
          ownerUid: 'u1', modelOverride: opts?.modelOverride,
          allowProviderFallback: false, freeModeOnly: true,
        });
      },
    };
    const bridge = new ProviderExecutionBridge(
      registryDouble as unknown as ProviderRegistry,
      { retryManager: new ProviderRetryManager({ sleepFn: async () => undefined, randomFn: () => 0.5 }) }
    );
    const run = (ollamaHintVerified = false) => bridge.askManaged(
      [{ role: 'user', content: 'Hola, responde corto' }],
      'Groq',
      {
        freeModeOnly: true,
        allowProviderFallback: true,
        candidateOrder: [
          { providerName: 'Gemini', modelId: 'gemini-gratis', pricingClass: 'gratis', speedClass: 'fast' },
          // Local en probatoria (sin historial de velocidad), como sale del router.
          { providerName: 'Ollama', modelId: configuredModel, pricingClass: 'local', speedClass: 'probation', isLocal: true, localVerified: ollamaHintVerified },
        ],
        scope: {
          ownerUid: 'u1', projectId: 'p1', sessionId: 's1', runId: 'r1',
          agentId: 'a1', agentName: 'Agente', taskType: 'code',
        },
      }
    );
    return { run, calls };
  }

  it('gratis caen (429/503) y Ollama verificado rescata con modelo instalado, sin clave', async () => {
    const mock = await startMockOllama([
      { name: 'llama3.1:8b', size: 4_700_000_000 },
      { name: 'qwen2.5-coder:3b', size: 1_900_000_000 },
    ]);
    servers.push(mock.server);
    // Configurado NO instalado: nunca se inventa; manda el ligero instalado.
    const { run, calls } = bridgeWithFailingFree(`${mock.baseUrl}/api/chat`, 'no-instalado:7b');
    const out = await run();
    expect(calls).toEqual(['Groq', 'Gemini', 'Ollama']);
    expect(out.provider).toBe('Ollama');
    expect(out.model).toBe('qwen2.5-coder:3b');
    expect(out.response).toContain('rescate local qwen2.5-coder:3b');
    expect(out.managedMeta?.providerSwitched).toBe(true);
    expect(out.managedMeta?.switchedFrom?.providerId).toBe('Groq');
    // Evidencia del servidor local: sonda real, chat solo con modelo
    // instalado y sin cabecera de clave (no gasta claves).
    expect(mock.tagsHits()).toBeGreaterThan(0);
    expect(mock.chatModels).toEqual(['qwen2.5-coder:3b']);
    expect(mock.chatAuth).toEqual([undefined]);
  });

  it('Ollama apagado no rescata ni finge, aunque viniera «verificado» de antes', async () => {
    // Puerto reservado y cerrado = Ollama apagado/no instalado.
    const probe = await startMockOllama([]);
    const deadUrl = `${probe.baseUrl}/api/chat`;
    await new Promise<void>((r) => probe.server.close(() => r()));
    const st = await probeOllamaLocal(deadUrl);
    expect(st.state).toBe('apagado');
    expect(st.fallbackModel).toBeNull();
    const { run, calls } = bridgeWithFailingFree(deadUrl, 'qwen2.5-coder:3b');
    // Hint viejo localVerified=true: la sonda de ahora manda, no el pasado.
    await expect(run(true)).rejects.toThrow(/Reintento automático Fase 31/);
    expect(calls).toEqual(['Groq', 'Gemini']);
  });

  it('Ollama encendido sin modelos no rescata ni inventa un modelo', async () => {
    const mock = await startMockOllama([]);
    servers.push(mock.server);
    const st = await probeOllamaLocal(`${mock.baseUrl}/api/chat`);
    expect(st.state).toBe('sin_modelos');
    expect(st.fallbackModel).toBeNull();
    const { run, calls } = bridgeWithFailingFree(`${mock.baseUrl}/api/chat`, 'qwen2.5-coder:3b');
    await expect(run(true)).rejects.toThrow(/Reintento automático Fase 31/);
    expect(calls).toEqual(['Groq', 'Gemini']);
    expect(mock.chatModels).toEqual([]);
  });

  it('camino directo (ask/askStream): modelo configurado no instalado usa el instalado real', async () => {
    const mock = await startMockOllama([{ name: 'qwen2.5-coder:3b', size: 1_900_000_000 }]);
    servers.push(mock.server);
    const registry = new ProviderRegistry(undefined, tmpDir);
    registry.upsert('Ollama', {
      type: 'ollama', url: `${mock.baseUrl}/api/chat`, model: 'no-instalado:7b',
      key: '', enabled: true, priority: 30,
    }, 'u1');
    const out = await registry.ask([{ role: 'user', content: 'Hola' }], 'Ollama', {
      ownerUid: 'u1', allowProviderFallback: false, freeModeOnly: true,
    });
    expect(out.provider).toBe('Ollama');
    expect(out.model).toBe('qwen2.5-coder:3b');
    expect(out.response).toContain('rescate local qwen2.5-coder:3b');
    const chunks: string[] = [];
    for await (const ev of registry.askStream([{ role: 'user', content: 'Hola stream' }], 'Ollama', {
      ownerUid: 'u1', allowProviderFallback: false, freeModeOnly: true,
    })) {
      if (ev.event === 'chunk' && ev.delta) chunks.push(ev.delta);
    }
    expect(chunks.join('')).toContain('rescate local qwen2.5-coder:3b');
    // Jamás se pidió el modelo no instalado al servidor.
    expect(mock.chatModels).toEqual(['qwen2.5-coder:3b', 'qwen2.5-coder:3b']);
    expect(mock.chatAuth).toEqual([undefined, undefined]);
  });

  it('camino directo sin modelos: error honesto y cero chats inventados', async () => {
    const mock = await startMockOllama([]);
    servers.push(mock.server);
    const registry = new ProviderRegistry(undefined, tmpDir);
    registry.upsert('Ollama', {
      type: 'ollama', url: `${mock.baseUrl}/api/chat`, model: 'qwen2.5-coder:3b',
      key: '', enabled: true, priority: 30,
    }, 'u1');
    await expect(registry.ask([{ role: 'user', content: 'Hola' }], 'Ollama', {
      ownerUid: 'u1', allowProviderFallback: false, freeModeOnly: true,
    })).rejects.toThrow(/sin modelos instalados/);
    expect(mock.chatModels).toEqual([]);
  });

  it('política: local verificado llena el hueco tras rápidos; paga/inválido local nunca', () => {
    const out = selectFreeRetryCandidates(
      [
        { providerName: 'Rapido', modelId: 'a', pricingClass: 'gratis', speedClass: 'fast' },
        { providerName: 'Probatorio', modelId: 'b', pricingClass: 'gratis', speedClass: 'probation', score: 99 },
        { providerName: 'Ollama', modelId: 'qwen2.5-coder:3b', pricingClass: 'local', speedClass: 'probation', isLocal: true, localVerified: true },
        { providerName: 'LocalPaga', modelId: 'c', pricingClass: 'paga', speedClass: 'fast', isLocal: true, localVerified: true },
        { providerName: 'LocalInvalido', modelId: 'd', pricingClass: 'invalido', speedClass: 'fast', isLocal: true, localVerified: true },
      ],
      { failedProvider: 'Caido' }
    );
    // Rápido primero, rescate local después; probatorio de nube sigue
    // fuera si hay rápido (Fase 31) y paga/inválido jamás entran.
    expect(out.map((c) => c.providerName)).toEqual(['Rapido', 'Ollama']);
  });
});
