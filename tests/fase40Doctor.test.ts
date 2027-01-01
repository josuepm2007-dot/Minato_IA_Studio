// Fase 40 · Doctor y ejecución visible: semáforo honesto
// ok/aviso/error/no probado, panel en vivo desde estado real y
// veredictos por paso donde solo «passed» verifica.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDoctorReport,
  buildLiveExecutionPanel,
  deriveValidationStepVerdicts,
  evaluateStepValidation,
  summarizeStepVerdicts,
  type DoctorInput,
} from '../shared/doctorExecution.ts';

const NOW = '2026-12-30T21:00:00.000Z';

function healthyInput(): DoctorInput {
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
      {
        name: 'Ollama',
        model: 'qwen2.5-coder:3b',
        enabled: true,
        configured: true,
        isLocal: true,
      },
    ],
    availableProviders: ['Groq', 'Ollama'],
    vault: {
      zkApplicable: true,
      zkUnlocked: true,
      operational: true,
      canSealNewCredentials: true,
      durableAcrossRestarts: true,
      keySource: 'zk_vault',
      backupKeysCount: 1,
    },
    preview: {
      state: 'running',
      port: 43123,
      entryFile: 'server/index.ts',
      isolationMode: 'sandboxed-loopback',
    },
  };
}

describe('Fase 40 · Doctor semáforo honesto', () => {
  it('todo sano = ok general, pero la sonda en vivo queda «no probado» declarado', () => {
    const report = buildDoctorReport(healthyInput());
    expect(report.overall).toBe('ok');
    const probe = report.checks.find((c) => c.id === 'providers.live_probe');
    expect(probe?.status).toBe('not_tested');
    expect(probe?.detail).toContain('ni gasta cuota');
    for (const check of report.checks) {
      expect(check.notChecked.length).toBeGreaterThan(0);
    }
    expect(report.declarations.join(' ')).toContain('cero cuota');
  });

  it('aislado + desconocido + bóveda bloqueada + preview detenido = avisos con causa', () => {
    const input = healthyInput();
    input.providers = [
      {
        name: 'Muerto',
        model: 'modelo-410',
        enabled: true,
        configured: true,
        isolatedKind: 'permanente',
        isolatedReason: '410 Gone',
        pricingClass: 'invalido',
      },
      { name: 'Nuevo', model: 'x', enabled: true, configured: true },
    ];
    input.vault = { ...input.vault, zkUnlocked: false, backupKeysCount: 0 };
    input.preview = { state: 'stopped' };
    const report = buildDoctorReport(input);
    expect(report.overall).toBe('warning');
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId['providers.isolated'].status).toBe('warning');
    expect(byId['providers.isolated'].detail).toContain('410 Gone');
    expect(byId['providers.classification'].status).toBe('warning');
    expect(byId['providers.classification'].detail).toContain('desconocido');
    expect(byId['vault.session'].status).toBe('warning');
    expect(byId['vault.session'].detail).toContain('bloqueada');
    expect(byId['vault.backup'].status).toBe('warning');
    // Fase 63: detenido ya no avisa; arranca solo al llamar la API.
    expect(byId['preview.backend'].status).toBe('ok');
    expect(byId['preview.backend'].detail).toContain('arranca solo');
  });

  it('sin proveedores configurados y preview en error = error general', () => {
    const report = buildDoctorReport({
      generatedAt: NOW,
      providers: [{ name: 'SinClave', enabled: true, configured: false }],
      vault: { zkApplicable: false, operational: true, backupKeysCount: 0 },
      preview: { state: 'error', error: 'El backend cayó al arrancar (exit 1).' },
    });
    expect(report.overall).toBe('error');
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId['providers.configured'].status).toBe('error');
    expect(byId['preview.backend'].status).toBe('error');
    expect(byId['preview.backend'].detail).toContain('exit 1');
  });

  it('sin datos = no probado, nunca ok inventado; secretos redactados', () => {
    const report = buildDoctorReport({
      generatedAt: NOW,
      previewNotTestedReason: 'No hay proyecto activo.',
    });
    expect(report.overall).toBe('not_tested');
    expect(report.checks.every((c) => c.status !== 'ok')).toBe(true);

    const leaky = buildDoctorReport({
      ...healthyInput(),
      preview: { state: 'error', error: 'fallo con sk-1234567890abcdef en el log' },
    });
    const preview = leaky.checks.find((c) => c.id === 'preview.backend');
    expect(preview?.detail).not.toContain('sk-1234567890abcdef');
    expect(preview?.detail).toContain('[redactado]');
  });
});

describe('Fase 40 · validación por paso estilo TaskRunner', () => {
  it('solo passed verifica: failed/skipped/not_configured jamás', () => {
    const steps = [
      evaluateStepValidation({ stepId: 'a', label: 'A', command: 'npm test', executed: true, exitCode: 0 }),
      evaluateStepValidation({ stepId: 'b', label: 'B', command: 'npm run build', executed: true, exitCode: 1 }),
      evaluateStepValidation({ stepId: 'c', label: 'C', command: 'lint', executed: false }),
      evaluateStepValidation({ stepId: 'd', label: 'D', configured: false }),
      evaluateStepValidation({ stepId: 'e', label: 'E', command: 'typecheck', executed: true }),
    ];
    expect(steps.map((s) => s.verdict)).toEqual([
      'passed',
      'failed',
      'skipped',
      'not_configured',
      'failed',
    ]);
    expect(steps.map((s) => s.verified)).toEqual([true, false, false, false, false]);
    const summary = summarizeStepVerdicts(steps);
    expect(summary.allVerified).toBe(false);
    expect(summary.passed).toBe(1);
  });

  it('deriva veredictos de la validación existente sin disfrazar lo no ejecutado', () => {
    const verdicts = deriveValidationStepVerdicts({
      ok: false,
      typecheckExecuted: true,
      typecheckPassed: true,
      testsExecuted: false,
      testsPassed: null,
      buildExecuted: true,
      buildPassed: false,
      esbuildOk: null,
      crossModuleOk: true,
    });
    const byId = Object.fromEntries(verdicts.map((v) => [v.stepId, v]));
    expect(byId['validation.typecheck'].verdict).toBe('passed');
    expect(byId['validation.tests'].verdict).toBe('skipped');
    expect(byId['validation.tests'].verified).toBe(false);
    expect(byId['validation.build'].verdict).toBe('failed');
    expect(byId['validation.lint'].verdict).toBe('not_configured');
    expect(byId['validation.esbuild'].verdict).toBe('skipped');
    expect(byId['validation.cross_module'].verdict).toBe('passed');
    expect(summarizeStepVerdicts(verdicts).allVerified).toBe(false);

    const none = deriveValidationStepVerdicts(null);
    expect(none).toHaveLength(1);
    expect(none[0].verdict).toBe('not_configured');
    expect(none[0].verified).toBe(false);
  });

  it('todos en verde = allVerified; uno skipped lo rompe', () => {
    const green = deriveValidationStepVerdicts({
      ok: true,
      typecheckExecuted: true,
      typecheckPassed: true,
      lintExecuted: true,
      lintPassed: true,
      testsExecuted: true,
      testsPassed: true,
      buildExecuted: true,
      buildPassed: true,
      esbuildOk: true,
      crossModuleOk: true,
    });
    expect(summarizeStepVerdicts(green).allVerified).toBe(true);
  });
});

describe('Fase 40 · panel en vivo de ejecución visible', () => {
  it('muestra estado, ola, modelo, archivo actual, última acción y tiempo reales', () => {
    const panel = buildLiveExecutionPanel(
      [
        {
          agentId: 'frontend',
          agentName: 'Frontend',
          status: 'working',
          waveIndex: 1,
          round: 1,
          providerName: 'Groq',
          modelId: 'llama-3.3-70b',
          progress: 40,
          startedAt: '2026-12-30T20:59:30.000Z',
          task: 'Crear la vista',
          touchedFiles: ['src/App.tsx'],
          toolLogs: [
            {
              timestamp: '2026-12-30T20:59:50.000Z',
              tool: 'write_file',
              target: 'src/components/Lista.tsx',
              status: 'ok',
              summary: 'archivo escrito',
            },
          ],
        },
        {
          agentId: 'qa',
          agentName: 'QA',
          status: 'waiting',
          task: 'Esperar ola anterior',
        },
      ],
      { now: NOW, validationSummary: null }
    );
    const front = panel.rows.find((r) => r.agentId === 'frontend');
    expect(front?.wave).toBe(2);
    expect(front?.providerName).toBe('Groq');
    expect(front?.currentFile).toBe('src/components/Lista.tsx');
    expect(front?.currentFileSource).toBe('tool_target');
    expect(front?.lastAction).toContain('write_file');
    expect(front?.elapsedMs).toBe(30_000);
    expect(panel.activeCount).toBe(2);

    const qa = panel.rows.find((r) => r.agentId === 'qa');
    expect(qa?.wave).toBeNull();
    expect(qa?.currentFile).toBeNull();
    expect(qa?.unknownFields).toContain('archivo actual');
    expect(qa?.unknownFields).toContain('ola');
    expect(panel.stepVerdicts[0].verdict).toBe('not_configured');
  });

  it('la ruta Doctor y los paneles están conectados en servidor y UI', () => {
    const root = path.resolve(__dirname, '..');
    const intelligence = fs.readFileSync(
      path.join(root, 'server/routes/intelligence.ts'),
      'utf8'
    );
    expect(intelligence).toContain("router.get('/doctor'");
    expect(intelligence).toContain('buildDoctorReport');
    const inventory = fs.readFileSync(path.join(root, 'docs/ROUTE-INVENTORY.md'), 'utf8');
    expect(inventory).toContain('/api/intelligence/doctor');
    const sysTab = fs.readFileSync(
      path.join(root, 'src/components/SystemIntelligenceTab.tsx'),
      'utf8'
    );
    expect(sysTab).toContain('DoctorPanel');
    const inspection = fs.readFileSync(
      path.join(root, 'src/components/global-chat/InspectionSections.tsx'),
      'utf8'
    );
    expect(inspection).toContain('LiveExecutionPanel');
    const runStream = fs.readFileSync(
      path.join(root, 'server/orchestrator/globalOrchestratorRunStream.ts'),
      'utf8'
    );
    expect(runStream).toContain('deriveValidationStepVerdicts');
  });
});
