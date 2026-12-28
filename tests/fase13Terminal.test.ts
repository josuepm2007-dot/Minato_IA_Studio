import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentTools, buildSafeChildEnv } from '../server/agent.ts';
import {
  hashPayload,
  issueApprovalToken,
  verifyApprovalToken,
} from '../server/security.ts';

const tmpDirs: string[] = [];
function makeProject(scripts: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase131-'));
  tmpDirs.push(dir);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'fixture', private: true, scripts }),
    'utf-8'
  );
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Fase 13.1 · Terminal funcional (npm con aprobación)', () => {
  it('acepta las formas npm aprobadas', () => {
    const tools = new AgentTools(makeProject({ build: 'echo ok', dev: 'echo dev' }));
    expect(tools.validateNpmCommand('npm install')).toEqual(['npm', 'install']);
    expect(tools.validateNpmCommand('npm ci')).toEqual(['npm', 'ci']);
    expect(tools.validateNpmCommand('npm test')).toEqual(['npm', 'test']);
    expect(tools.validateNpmCommand('npm run build')).toEqual(['npm', 'run', 'build']);
    expect(tools.validateNpmCommand('npm install -D tsx')).toEqual([
      'npm',
      'install',
      '-D',
      'tsx',
    ]);
    expect(tools.validateNpmCommand('npm install @types/node@20')).toEqual([
      'npm',
      'install',
      '@types/node@20',
    ]);
  });

  it('bloquea publish, exec, npx, globales, prefix, registro y metacaracteres', () => {
    const tools = new AgentTools(makeProject({ build: 'echo ok' }));
    for (const cmd of [
      'npm publish',
      'npm exec tsc',
      'npx tsc',
      'npm install -g typescript',
      'npm install --global typescript',
      'npm install --prefix /tmp/evil',
      'npm install --registry https://evil.example',
      'npm install --script-shell /bin/sh',
      'npm install && rm -rf /',
      'npm install; id',
      'npm install | cat',
      'npm install $(id)',
      'npm install git+https://github.com/x/y',
      'npm install file:../fuera',
      'npm run build -- --watch',
      'npm test extra',
      'npm ci express',
    ]) {
      expect(() => tools.validateNpmCommand(cmd), cmd).toThrow();
    }
  });

  it('npm run exige script existente en package.json', () => {
    const tools = new AgentTools(makeProject({ build: 'echo ok' }));
    expect(tools.validateNpmCommand('npm run build')).toEqual(['npm', 'run', 'build']);
    expect(() => tools.validateNpmCommand('npm run inexistente')).toThrow(
      /no existe/
    );
  });

  it('los agentes no ganan npm: runCommand/validateCommand sigue bloqueándolo', () => {
    const tools = new AgentTools(makeProject({ build: 'echo ok' }));
    expect(() => tools.validateCommand('npm install')).toThrow(/no permitido/);
    expect(() => tools.validateCommand('npm run build')).toThrow(/no permitido/);
  });

  it('comandos seguros actuales siguen pasando sin aprobación npm', () => {
    const tools = new AgentTools(makeProject());
    expect(tools.validateCommand('git status')).toEqual(['git', 'status']);
    expect(tools.validateCommand('ls -la')).toEqual(['ls', '-la']);
  });

  it('aprobación live_studio_npm: un solo uso, ligada a comando y proyecto', () => {
    const projectA = '/tmp/proyecto-a';
    const projectB = '/tmp/proyecto-b';
    const digest = hashPayload({ command: 'npm install', projectPath: projectA });
    const token = issueApprovalToken('live_studio_npm', digest);
    // Otro proyecto u otro comando: rechazado sin consumir
    expect(
      verifyApprovalToken(
        token,
        'live_studio_npm',
        hashPayload({ command: 'npm install', projectPath: projectB })
      )
    ).toBe(false);
    expect(
      verifyApprovalToken(
        token,
        'live_studio_npm',
        hashPayload({ command: 'npm ci', projectPath: projectA })
      )
    ).toBe(false);
    // Scope equivocado: rechazado
    expect(verifyApprovalToken(token, 'agent_command', digest)).toBe(false);
    // Uso correcto una vez; reutilización rechazada
    expect(verifyApprovalToken(token, 'live_studio_npm', digest)).toBe(true);
    expect(verifyApprovalToken(token, 'live_studio_npm', digest)).toBe(false);
  });

  it('el entorno del proceso hijo no contiene secretos de MINATO', () => {
    process.env.MINATO_TEST_SECRET_PROBE = 'no-debe-pasar';
    try {
      const env = buildSafeChildEnv();
      expect(env.MINATO_TEST_SECRET_PROBE).toBeUndefined();
      expect(Object.keys(env).some((k) => /KEY|TOKEN|SECRET/i.test(k))).toBe(false);
    } finally {
      delete process.env.MINATO_TEST_SECRET_PROBE;
    }
  });

  it('código de salida de fallo se reporta como fallo, éxito como éxito', async () => {
    const tools = new AgentTools(
      makeProject({
        ok: 'node -e "process.exit(0)"',
        fail: 'node -e "process.exit(3)"',
      })
    );
    const ok = await tools.runNpmCommand('npm run ok', 60_000);
    expect(ok.ok).toBe(true);
    expect(ok.returncode).toBe(0);
    const fail = await tools.runNpmCommand('npm run fail', 60_000);
    expect(fail.ok).toBe(false);
    expect(fail.returncode).toBe(3);
  }, 90_000);
});
