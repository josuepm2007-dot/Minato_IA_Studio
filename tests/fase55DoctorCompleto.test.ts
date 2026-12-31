// Fase 55 · Doctor completo: Ollama local real + historial en el
// semáforo, sin gastar cuota ni claves. Apagado/sin modelos avisa
// (no es error de clave), URL no loopback es error, historial con
// bloqueos pasados avisa sin fingir fallo actual, y lo no sondado
// se declara «no probado» sin degradar el general.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildDoctorReport, type DoctorInput } from '../shared/doctorExecution.ts';

const NOW = '2026-12-30T23:20:00.000Z';

function base(over: Partial<DoctorInput> = {}): DoctorInput {
  return {
    generatedAt: NOW,
    providers: [
      {
        name: 'Groq',
        model: 'llama-3.3-70b',
        enabled: true,
        configured: true,
        hasKey: true,
        credentialState: 'active',
        pricingClass: 'gratis',
        backupKeysCount: 1,
      },
    ],
    availableProviders: ['Groq'],
    vault: {
      zkApplicable: true,
      zkUnlocked: true,
      operational: true,
      canSealNewCredentials: true,
      durableAcrossRestarts: true,
      keySource: 'zk_vault',
      backupKeysCount: 1,
    },
    preview: { state: 'running', port: 43123, entryFile: 'server/index.ts' },
    ...over,
  };
}

const check = (r: ReturnType<typeof buildDoctorReport>, id: string) =>
  r.checks.find((c) => c.id === id)!;

describe('Fase 55 · Doctor completo', () => {
  it('Ollama listo y activo = ok con segundos, modelo y respaldo', () => {
    const r = buildDoctorReport(
      base({
        ollama: {
          state: 'listo',
          reachable: true,
          latencyMs: 42,
          modelNames: ['qwen2.5-coder:3b'],
          fallbackModel: 'qwen2.5-coder:3b',
          configured: true,
          enabled: true,
        },
        history: { total: 12, success: 12, failed: 0, blocked: 0, retentionCap: 1500, retentionTotal: 12 },
      })
    );
    const ollama = check(r, 'local.ollama');
    expect(ollama.status).toBe('ok');
    expect(ollama.detail).toContain('0.0s');
    expect(ollama.detail).toContain('qwen2.5-coder:3b');
    expect(check(r, 'history.execution').status).toBe('ok');
    expect(r.overall).toBe('ok');
  });

  it('Ollama responde pero no está activo = aviso, no ok fingido', () => {
    const r = buildDoctorReport(
      base({
        ollama: {
          state: 'listo',
          latencyMs: 30,
          modelNames: ['qwen2.5-coder:3b'],
          fallbackModel: 'qwen2.5-coder:3b',
          configured: true,
          enabled: false,
        },
      })
    );
    const ollama = check(r, 'local.ollama');
    expect(ollama.status).toBe('warning');
    expect(ollama.detail).toContain('no está configurado/activo');
  });

  it('Ollama apagado o sin modelos = aviso honesto, nunca error de clave', () => {
    const off = check(
      buildDoctorReport(base({ ollama: { state: 'apagado', latencyMs: 1500 } })),
      'local.ollama'
    );
    expect(off.status).toBe('warning');
    expect(off.detail).toContain('No es problema de clave');
    const empty = check(
      buildDoctorReport(
        base({ ollama: { state: 'sin_modelos', latencyMs: 20, recommendedModel: 'qwen2.5-coder:3b' } })
      ),
      'local.ollama'
    );
    expect(empty.status).toBe('warning');
    expect(empty.detail).toContain('qwen2.5-coder:3b');
  });

  it('URL de Ollama no loopback = error y no se sondó fuera', () => {
    const c = check(
      buildDoctorReport(base({ ollama: { state: 'url_invalida', latencyMs: 1 } })),
      'local.ollama'
    );
    expect(c.status).toBe('error');
    expect(c.detail).toContain('no se sondó fuera');
  });

  it('historial con bloqueos pasados y cerca del tope = aviso declarado', () => {
    const c = check(
      buildDoctorReport(
        base({
          history: {
            total: 1400,
            success: 1300,
            failed: 60,
            blocked: 40,
            retentionCap: 1500,
            retentionTotal: 1400,
            evictedCount: 25,
          },
        })
      ),
      'history.execution'
    );
    expect(c.status).toBe('warning');
    expect(c.detail).toContain('40 bloqueada(s)');
    expect(c.detail).toContain('1400/1500');
    expect(c.detail).toContain('25 expulsada(s)');
    expect(c.detail).toContain('no un fallo actual');
  });

  it('sin sonda ni historial = no probado declarado sin degradar el general', () => {
    const r = buildDoctorReport(base());
    expect(check(r, 'local.ollama').status).toBe('not_tested');
    expect(check(r, 'history.execution').status).toBe('not_tested');
    expect(r.overall).toBe('ok');
  });

  it('la ruta del Doctor sonda Ollama y lee el historial sin claves', () => {
    const route = fs.readFileSync(
      path.join(process.cwd(), 'server/routes/intelligence.ts'),
      'utf8'
    );
    expect(route).toContain('probeOllamaLocal');
    expect(route).toContain('executionHistory.getSummary(ownerUid)');
    const panel = fs.readFileSync(
      path.join(process.cwd(), 'src/components/DoctorPanel.tsx'),
      'utf8'
    );
    expect(panel).toContain('Ollama local, historial');
  });
});
