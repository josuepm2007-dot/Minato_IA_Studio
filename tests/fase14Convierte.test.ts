import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutonomousPermissionManager } from '../server/autonomous/permissionManager.ts';
import { formatBackendStartError } from '../server/capabilities/backendErrorCause.ts';
import { applyIncrementalEditsToText } from '../server/engineering/incrementalRepair.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import {
  assessFullRewrite,
  convertRewriteToEdits,
  decideRewriteConversionRetry,
} from '../server/orchestrator/minimalScopeGuards.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AgentProfile, AgentToolExecutionLog } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

const tmpDirs: string[] = [];
function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.restoreAllMocks();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const agent: AgentProfile = {
  id: 'agent-backend-dev',
  name: 'Backend Developer',
  role: 'developer',
  specialty: 'Backend',
  providerName: 'Gemini',
  modelId: 'gemini-3.5-flash-lite',
  systemInstructions: '',
  allowedTools: ['workspace_read', 'diff_propose'],
  canWriteFiles: true,
  color: '#38bdf8',
  enabled: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

type ApplyResult = {
  touched: string[];
  logs: AgentToolExecutionLog[];
  rewriteConversionFailures: Array<{ path: string; reason: string }>;
};
type ApplyFn = (
  a: AgentProfile,
  outputText: string,
  projectPath: string,
  allowWorkspaceWrite: boolean,
  override: undefined,
  ownerUid: string,
  patchManager: undefined,
  taskId: string,
  incrementalOpts: {
    incrementalMode: boolean;
    authorizedPaths?: string[];
    instruction: string;
    runId?: string;
    sessionId?: string;
    taskId?: string;
    projectId?: string;
  }
) => ApplyResult;

function makeApply() {
  const dataDir = tmp('minato-fase144-data-');
  const providers = new ProviderRegistry(new UsageTracker(dataDir));
  const orchestrator = new GlobalOrchestrator(
    providers,
    new StudioStore(dataDir),
    new WorkspaceManager(),
    new UploadAnalyzerStore()
  );
  orchestrator.setAutonomousControls({
    permissionManager: new AutonomousPermissionManager({
      dataDir: tmp('minato-fase144-perm-'),
    }),
  });
  return (
    orchestrator as unknown as { applyWorkspaceActionsForAgent: ApplyFn }
  ).applyWorkspaceActionsForAgent.bind(orchestrator);
}

function actionsText(files: unknown[]): string {
  return ['```minato-actions', JSON.stringify({ files }), '```'].join('\n');
}

/** Archivo tipo taskService.ts de la prueba real: 76 líneas, cambio del 4%. */
function taskServiceOriginal(): string {
  const lines = [
    "import Database from 'better-sqlite3';",
    "import path from 'path';",
    "import { Task } from '../models/Task';",
    '',
    "const dbPath = path.resolve(__dirname, '../../taskflow.db');",
    'const db: Database.Database = new Database(dbPath);',
    '',
  ];
  for (let i = 0; i < 69; i++) lines.push(`export const relleno${i} = ${i};`);
  return lines.join('\n');
}

describe('Fase 14.4 · conversión automática a edits', () => {
  it('reescritura con cambio del 4% (taskService.ts) se convierte y el resultado es idéntico al propuesto', () => {
    const original = taskServiceOriginal();
    expect(original.split('\n')).toHaveLength(76);
    const proposed = original
      .replace(
        "import Database from 'better-sqlite3';\nimport path from 'path';\nimport { Task } from '../models/Task';",
        "import { Task } from '../models/Task';\nimport db from '../db/database';"
      )
      .replace(
        "const dbPath = path.resolve(__dirname, '../../taskflow.db');\nconst db: Database.Database = new Database(dbPath);",
        ''
      );
    const decision = assessFullRewrite({
      relPath: 'backend/src/services/taskService.ts',
      existed: true,
      usedPatchMode: false,
      originalContent: original,
      newContent: proposed,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.changedRatio).toBeLessThan(0.1);
    const conversion = convertRewriteToEdits(original, proposed);
    expect(conversion.ok).toBe(true);
    expect(conversion.edits.length).toBeGreaterThan(0);
    expect(applyIncrementalEditsToText(original, conversion.edits)).toBe(proposed);
  });

  it('caso database.js 17% convierte a edits idénticos', () => {
    const originalLines = [
      "const Database = require('better-sqlite3');",
      "const path = require('path');",
      '',
      "const dbPath = path.resolve(__dirname, '../../taskflow.db');",
      'const db = new Database(dbPath);',
      '',
    ];
    for (let i = 0; i < 52; i++) originalLines.push(`// esquema linea ${i}`);
    originalLines.push('module.exports = db;');
    const original = originalLines.join('\n');
    expect(originalLines).toHaveLength(59);
    const proposed = original
      .replace(
        "const Database = require('better-sqlite3');\nconst path = require('path');",
        "import Database from 'better-sqlite3';\nimport path from 'path';\nimport { fileURLToPath } from 'url';\n\nconst __filename = fileURLToPath(import.meta.url);\nconst __dirname = path.dirname(__filename);"
      )
      .replace('module.exports = db;', 'export default db;');
    const conversion = convertRewriteToEdits(original, proposed);
    expect(conversion.ok).toBe(true);
    expect(conversion.changedRatio).toBeLessThan(0.5);
    expect(applyIncrementalEditsToText(original, conversion.edits)).toBe(proposed);
  });

  it('conversión ambigua no se aplica en silencio: motivo exacto y reintento único', () => {
    const original = Array.from({ length: 60 }, () => 'const x = 1;').join('\n');
    const proposedLines = original.split('\n');
    proposedLines[30] = 'const x = 2;';
    const proposed = proposedLines.join('\n');
    const conversion = convertRewriteToEdits(original, proposed);
    expect(conversion.ok).toBe(false);
    expect(conversion.reason).toContain('ambiguo');
    const decision = decideRewriteConversionRetry({
      failures: [{ path: 'backend/src/db/database.js', reason: conversion.reason! }],
      alreadyRetried: false,
      currentProvider: 'Gemini',
      currentModel: 'gemini-3.5-flash-lite',
      fallbackCandidates: [
        { providerName: 'Gemini', modelId: 'gemini-3.5-flash-lite' },
        { providerName: 'Groq', modelId: 'otro-modelo' },
      ],
    });
    expect(decision.shouldRetry).toBe(true);
    expect(decision.candidate?.providerName).toBe('Groq');
    const second = decideRewriteConversionRetry({
      failures: [{ path: 'backend/src/db/database.js', reason: conversion.reason! }],
      alreadyRetried: true,
      currentProvider: 'Groq',
      currentModel: 'otro-modelo',
      fallbackCandidates: [{ providerName: 'Cohere', modelId: 'otro' }],
    });
    expect(second.shouldRetry).toBe(false);
    expect(second.reason).toContain('ya se reintentó');
  });

  it('reescritura mayoritaria sigue pasando registrada (14.3 intacta)', () => {
    const original = taskServiceOriginal();
    const majority = Array.from(
      { length: 76 },
      (_, i) => `export const nueva${i} = ${i * 3};`
    ).join('\n');
    const decision = assessFullRewrite({
      relPath: 'backend/src/services/taskService.ts',
      existed: true,
      usedPatchMode: false,
      originalContent: original,
      newContent: majority,
    });
    expect(decision.allowed).toBe(true);
    expect(decision.registeredRewrite).toBe(true);
  });

  it('integración: la reescritura rechazada se convierte, se escribe idéntica y queda registrada con respaldo', () => {
    const apply = makeApply();
    const projectDir = tmp('minato-fase144-proj-');
    const rel = 'backend/src/services/taskService.ts';
    fs.mkdirSync(path.join(projectDir, 'backend/src/services'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'backend/src/db'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'backend/src/models'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({
        name: 'taskflow',
        type: 'module',
        dependencies: { 'better-sqlite3': '^11.0.0', express: '^4.0.0' },
      })
    );
    fs.writeFileSync(
      path.join(projectDir, 'backend/src/db/database.js'),
      'export default { prepare: () => ({ all: () => [], run: () => {} }) };\n'
    );
    fs.writeFileSync(
      path.join(projectDir, 'backend/src/models/Task.ts'),
      'export interface Task { id: string; title: string }\n'
    );
    const original = taskServiceOriginal();
    fs.writeFileSync(path.join(projectDir, rel), original);
    const proposed = original
      .replace(
        "import Database from 'better-sqlite3';\nimport path from 'path';\nimport { Task } from '../models/Task';",
        "import { Task } from '../models/Task';\nimport db from '../db/database';"
      )
      .replace(
        "const dbPath = path.resolve(__dirname, '../../taskflow.db');\nconst db: Database.Database = new Database(dbPath);",
        ''
      );
    const result = apply(
      agent,
      actionsText([{ path: rel, action: 'modify', content: proposed }]),
      projectDir,
      true,
      undefined,
      'local',
      undefined,
      'task-144',
      {
        incrementalMode: true,
        authorizedPaths: [rel],
        instruction:
          'Solo backend: arregla el error "__dirname is not defined in ES module scope" en backend/src/services/taskService.ts. No toques el frontend.',
        runId: 'run-144',
        sessionId: 'session-144',
        taskId: 'task-144',
        projectId: 'proj-144',
      }
    );
    expect(result.touched).toContain(rel);
    expect(fs.readFileSync(path.join(projectDir, rel), 'utf-8')).toBe(proposed);
    const converted = result.logs.find(
      (l) => l.tool === 'minimal_scope_rewrite_converted'
    );
    expect(converted?.status).toBe('ok');
    expect(converted?.summary).toContain('edit(s) puntual(es)');
    expect(converted?.summary).toContain('%');
    const save = result.logs.find((l) => l.tool === 'save_file');
    expect(save?.summary).toContain('respaldo automático');
    expect(result.rewriteConversionFailures).toEqual([]);
  });

  it('integración: símbolo inventado en el contenido convertido sigue bloqueando', () => {
    const apply = makeApply();
    const projectDir = tmp('minato-fase144-sym-');
    const rel = 'backend/src/services/taskService.ts';
    fs.mkdirSync(path.join(projectDir, 'backend/src/services'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'backend/src/models'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({
        name: 'taskflow',
        type: 'module',
        dependencies: { 'better-sqlite3': '^11.0.0' },
      })
    );
    fs.writeFileSync(
      path.join(projectDir, 'backend/src/models/Task.ts'),
      'export interface Task { id: string; title: string }\n'
    );
    const original = taskServiceOriginal();
    fs.writeFileSync(path.join(projectDir, rel), original);
    const proposed = original.replace(
      'export const relleno10 = 10;',
      "export const relleno10 = apiFetch('/api/tasks');"
    );
    const result = apply(
      agent,
      actionsText([{ path: rel, action: 'modify', content: proposed }]),
      projectDir,
      true,
      undefined,
      'local',
      undefined,
      'task-144-sym',
      {
        incrementalMode: true,
        authorizedPaths: [rel],
        instruction: 'Solo backend: ajusta taskService.ts. No toques el frontend.',
        runId: 'run-144-sym',
        sessionId: 'session-144-sym',
        taskId: 'task-144-sym',
        projectId: 'proj-144-sym',
      }
    );
    expect(result.touched).not.toContain(rel);
    expect(fs.readFileSync(path.join(projectDir, rel), 'utf-8')).toBe(original);
    const blocked = result.logs.find((l) => l.tool === 'unknown_symbol_guard');
    expect(blocked?.status).toBe('blocked');
    expect(blocked?.summary).toContain('apiFetch');
  });

  it('integración: conversión ambigua bloquea, no escribe y deja el fallo para el reintento', () => {
    const apply = makeApply();
    const projectDir = tmp('minato-fase144-amb-');
    const rel = 'backend/src/db/database.js';
    fs.mkdirSync(path.join(projectDir, 'backend/src/db'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ name: 'taskflow', type: 'module', dependencies: {} })
    );
    const original = Array.from({ length: 60 }, () => 'const x = 1;').join('\n');
    fs.writeFileSync(path.join(projectDir, rel), original);
    const proposedLines = original.split('\n');
    proposedLines[30] = 'const x = 2;';
    const result = apply(
      agent,
      actionsText([
        { path: rel, action: 'modify', content: proposedLines.join('\n') },
      ]),
      projectDir,
      true,
      undefined,
      'local',
      undefined,
      'task-144-amb',
      {
        incrementalMode: true,
        authorizedPaths: [rel],
        instruction: 'Solo backend: ajusta database.js. No toques el frontend.',
        runId: 'run-144-amb',
        sessionId: 'session-144-amb',
        taskId: 'task-144-amb',
        projectId: 'proj-144-amb',
      }
    );
    expect(result.touched).not.toContain(rel);
    expect(fs.readFileSync(path.join(projectDir, rel), 'utf-8')).toBe(original);
    expect(result.rewriteConversionFailures).toHaveLength(1);
    expect(result.rewriteConversionFailures[0].path).toBe(rel);
    expect(result.rewriteConversionFailures[0].reason).toContain('ambiguo');
    const blocked = result.logs.find(
      (l) => l.tool === 'minimal_scope_rewrite_guard' && l.status === 'blocked'
    );
    expect(blocked?.summary).toContain('Conversión automática a edits no segura');
  });
});

describe('Fase 14.4 · error de backend con causa', () => {
  // Salida real de la terminal de Josué (2026-12-28), recortada.
  const dirnameError = [
    '/home/jos_prrls/.minato/minato-workspaces/u-x/taskflow-inteligente-gestion/backend/src/services/taskService.ts:5',
    "const dbPath = path.resolve(__dirname, '../../taskflow.db');",
    '                            ^',
    '',
    'ReferenceError: __dirname is not defined in ES module scope',
    '    at <anonymous> (/home/jos_prrls/.minato/minato-workspaces/u-x/taskflow-inteligente-gestion/backend/src/services/taskService.ts:5:29)',
    '    at ModuleJob.run (node:internal/modules/esm/module_job:343:25)',
    '    at async onImport.tracePromise.__proto__ (node:internal/modules/esm/loader:681:26)',
    '    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:117:5)',
    '',
    'Node.js v22.24.0',
  ].join('\n');

  it('__dirname en ESM: causa con archivo:línea y acción ESM, sin cola de stack ni instalar dependencias', () => {
    const result = formatBackendStartError(dirnameError, {
      projectRoot:
        '/home/jos_prrls/.minato/minato-workspaces/u-x/taskflow-inteligente-gestion',
    });
    expect(result.kind).toBe('esm_cjs_mismatch');
    expect(result.message).toContain(
      'ReferenceError: __dirname is not defined in ES module scope'
    );
    expect(result.message).toContain('(backend/src/services/taskService.ts:5)');
    expect(result.message).toContain('fileURLToPath');
    expect(result.message).not.toContain('onImport.tracePromise');
    expect(result.message).not.toContain('asyncRunEntryPointWithESMLoader');
    expect(result.message).not.toContain('Node.js v22');
    expect(result.suggestedAction).not.toContain('Instalar dependencias');
  });

  it('módulo faltante sugiere instalar dependencias y nombra el módulo', () => {
    const result = formatBackendStartError(
      [
        "Error: Cannot find module 'better-sqlite3'",
        '    at Module._resolveFilename (node:internal/modules/cjs/loader:1207:15)',
        '  code: \'MODULE_NOT_FOUND\'',
        'Node.js v22.24.0',
      ].join('\n')
    );
    expect(result.kind).toBe('missing_module');
    expect(result.message).toContain('better-sqlite3');
    expect(result.message).toContain('Instalar dependencias');
    expect(result.message).not.toContain('node:internal');
  });

  it('puerto en uso sugiere cerrar el proceso, no instalar', () => {
    const result = formatBackendStartError(
      'Error: listen EADDRINUSE: address already in use 127.0.0.1:39397'
    );
    expect(result.kind).toBe('port_in_use');
    expect(result.message).toContain('39397');
    expect(result.suggestedAction).toContain('cierra el proceso');
    expect(result.suggestedAction).not.toContain('Instalar dependencias');
  });

  it('la preview integrada ya no añade la sugerencia genérica de instalar', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/components/global-chat/livePreview.ts'),
      'utf-8'
    );
    expect(source).toContain('Backend no disponible para la vista previa');
    expect(source).not.toContain(
      'Acción sugerida: instala las dependencias del proyecto (botón «Instalar dependencias» en Live Studio) y recarga la vista previa.'
    );
  });
});
