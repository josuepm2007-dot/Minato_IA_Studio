import { describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { selectAutonomousTeam } from '../server/orchestrator/autonomousDirector.ts';
import {
  assessFullRewrite,
  changedLineRatio,
  checkLayerRestrictionWrite,
  decidePlaceholderRetry,
  detectLayerRestriction,
  findUnknownSymbols,
  isPlaceholderFileContent,
  sanitizeSynthesis,
} from '../server/orchestrator/minimalScopeGuards.ts';
import { buildSharedRunPlan } from '../server/orchestrator/sharedRunPlan.ts';

const workspaceFiles = [
  'backend/src/index.ts',
  'backend/src/routes/tasks.ts',
  'backend/src/services/taskService.ts',
  'src/App.tsx',
  'src/components/TasksView.tsx',
  'package.json',
];

function select(instruction: string, extra: Record<string, unknown> = {}) {
  return selectAutonomousTeam({
    allAgents: createInitialEngineeringAgents(),
    instruction,
    allowWorkspaceWrite: true,
    coordinationMode: 'auto',
    selectionScope: 'catalog',
    incrementalMode: true,
    incrementalScope: 'single_file',
    affectedFiles: [],
    workspaceFiles,
    hasExistingProject: true,
    ...extra,
  } as Parameters<typeof selectAutonomousTeam>[0]);
}

describe('Fase 14.3 · solo frontend significa solo frontend', () => {
  // Frase exacta que Josué pegó en la prueba real del 2026-12-28.
  const fraseExacta =
    'Solo frontend: en TaskFlow, cuando el usuario escribe en el buscador, el frontend debe pedir las tareas al backend usando el parámetro ?search= del endpoint de tareas y mostrar el resultado. Conecta la prop onSearchChange en el componente padre si hace falta. No toques archivos del backend, no añadas dependencias nuevas y entrega el contenido completo de cada archivo que modifiques, sin placeholders.';

  it('la frase exacta recluta solo Frontend y ningún backend entra en propiedad', () => {
    const selection = select(fraseExacta, {
      affectedFiles: ['src/components/TasksView.tsx', 'backend/src/routes/tasks.ts'],
    });
    expect(selection.analysis.layerRestriction?.onlyLayer).toBe('frontend');
    expect(selection.analysis.crossLayerFeature).toBe(false);
    expect(selection.selectedAgents).toHaveLength(1);
    expect(selection.selectedAgents[0].specializedRole).toBe('frontend_developer');
    const plan = buildSharedRunPlan({
      runId: 'run-143',
      objective: fraseExacta,
      members: selection.memberPlans,
    });
    const owned = plan.tasks.flatMap((t) => t.ownedPaths);
    expect(owned.some((p) => p.startsWith('backend/'))).toBe(false);
    expect(
      selection.memberPlans.flatMap((m) => m.authorizedPaths || [])
    ).not.toContain('backend/src/routes/tasks.ts');
  });

  it('escribir un archivo backend con «solo frontend» se bloquea con motivo', () => {
    const restriction = detectLayerRestriction(fraseExacta);
    const decision = checkLayerRestrictionWrite(
      restriction,
      'backend/src/middlewares/auth.ts'
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('solo frontend');
    expect(
      checkLayerRestrictionWrite(restriction, 'src/components/TasksView.tsx')
        .allowed
    ).toBe(true);
    // Compartidos no son de ninguna capa: los gobiernan otras guardas.
    expect(checkLayerRestrictionWrite(restriction, 'package.json').allowed).toBe(
      true
    );
  });

  it('solo backend simétrico: recluta solo Backend y bloquea frontend', () => {
    const instruction =
      'Solo backend: corrige el endpoint de tareas para filtrar por título con ?search=. No toques archivos del frontend.';
    const selection = select(instruction, {
      affectedFiles: ['backend/src/routes/tasks.ts', 'src/components/TasksView.tsx'],
    });
    expect(selection.analysis.layerRestriction?.onlyLayer).toBe('backend');
    expect(selection.selectedAgents).toHaveLength(1);
    expect(selection.selectedAgents[0].specializedRole).toBe('backend_developer');
    const restriction = detectLayerRestriction(instruction);
    expect(
      checkLayerRestrictionWrite(restriction, 'src/components/TasksView.tsx')
        .allowed
    ).toBe(false);
    expect(
      checkLayerRestrictionWrite(restriction, 'backend/src/routes/tasks.ts')
        .allowed
    ).toBe(true);
  });

  it('mencionar la otra capa como contexto no es restricción (14.2 intacta)', () => {
    const restriction = detectLayerRestriction(
      'Conecta el buscador con el backend: el frontend debe pedir las tareas y el backend debe verificar el filtro.'
    );
    expect(restriction.onlyLayer).toBeUndefined();
    expect(restriction.forbiddenLayers).toHaveLength(0);
  });
});

describe('Fase 14.3 · edit antes que reescritura', () => {
  const bigFile = Array.from(
    { length: 100 },
    (_, i) => `export const linea${i} = ${i};`
  ).join('\n');

  it('reescritura completa de archivo grande con cambio pequeño se rechaza con motivo y umbral', () => {
    const smallChange = bigFile.replace('linea50 = 50', 'linea50 = 500');
    const decision = assessFullRewrite({
      relPath: 'backend/src/middlewares/auth.ts',
      existed: true,
      usedPatchMode: false,
      originalContent: bigFile,
      newContent: smallChange,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.changedRatio).toBeLessThan(0.1);
    expect(decision.reason).toContain('edits puntuales');
    expect(decision.reason).toContain('50%');
  });

  it('edit puntual (patch mode) pasa siempre', () => {
    const decision = assessFullRewrite({
      relPath: 'backend/src/middlewares/auth.ts',
      existed: true,
      usedPatchMode: true,
      originalContent: bigFile,
      newContent: bigFile.replace('linea50 = 50', 'linea50 = 500'),
    });
    expect(decision.allowed).toBe(true);
  });

  it('reescritura mayoritaria pasa y queda registrada; archivo nuevo pasa', () => {
    const majority = Array.from(
      { length: 100 },
      (_, i) => `export const nueva${i} = ${i * 2};`
    ).join('\n');
    const decision = assessFullRewrite({
      relPath: 'src/components/TasksView.tsx',
      existed: true,
      usedPatchMode: false,
      originalContent: bigFile,
      newContent: majority,
    });
    expect(decision.allowed).toBe(true);
    expect(decision.registeredRewrite).toBe(true);
    expect(changedLineRatio(bigFile, majority)).toBeGreaterThan(0.5);
    expect(
      assessFullRewrite({
        relPath: 'src/components/Nuevo.tsx',
        existed: false,
        usedPatchMode: false,
        newContent: majority,
      }).allowed
    ).toBe(true);
  });

  it('reescritura justificada explícitamente pasa y queda registrada', () => {
    const decision = assessFullRewrite({
      relPath: 'backend/src/db/database.js',
      existed: true,
      usedPatchMode: false,
      originalContent: bigFile,
      newContent: bigFile.replace('linea1 = 1', 'linea1 = 10'),
      justification: 'el archivo mezclaba CommonJS y ESM y no arrancaba',
    });
    expect(decision.allowed).toBe(true);
    expect(decision.registeredRewrite).toBe(true);
    expect(decision.reason).toContain('justificación registrada');
  });
});

describe('Fase 14.3 · símbolos que existen', () => {
  const original = [
    "import React, { useState } from 'react';",
    'export function TasksView() {',
    "  const [search, setSearch] = useState('');",
    '  return null;',
    '}',
  ].join('\n');

  it('apiFetch, setTasks y Spinner inexistentes bloquean con nombre exacto', () => {
    const content = [
      "import React, { useState } from 'react';",
      'export function TasksView() {',
      "  const [search, setSearch] = useState('');",
      '  const load = async () => {',
      '    const data = await apiFetch(`/api/tasks?search=${search}`);',
      '    setTasks(data);',
      '  };',
      '  return <div>{search}<Spinner /></div>;',
      '}',
    ].join('\n');
    const unknown = findUnknownSymbols({
      relPath: 'src/components/TasksView.tsx',
      content,
      originalContent: original,
      existingFiles: workspaceFiles,
      declaredDependencies: ['react', 'react-dom'],
    });
    const symbols = unknown.map((u) => u.symbol);
    expect(symbols).toContain('apiFetch');
    expect(symbols).toContain('setTasks');
    expect(symbols).toContain('Spinner');
  });

  it('símbolo existente, creado en la corrida y paquete declarado pasan', () => {
    const content = [
      "import React, { useState } from 'react';",
      "import { apiFetch } from '../utils/apiFetch';",
      "import { Spinner } from './Spinner';",
      'export function TasksView() {',
      "  const [search, setSearch] = useState('');",
      '  const load = async () => apiFetch(`/api/tasks?search=${search}`);',
      '  return <div>{search}<Spinner /></div>;',
      '}',
    ].join('\n');
    const unknown = findUnknownSymbols({
      relPath: 'src/components/TasksView.tsx',
      content,
      originalContent: original,
      existingFiles: [
        ...workspaceFiles,
        'src/utils/apiFetch.ts',
        'src/components/Spinner.tsx',
      ],
      fileContents: {
        'src/utils/apiFetch.ts': 'export async function apiFetch(url: string) { return fetch(url); }',
        'src/components/Spinner.tsx': 'export function Spinner() { return null; }',
      },
      declaredDependencies: ['react', 'react-dom'],
    });
    expect(unknown).toEqual([]);
  });

  it('import relativo que no resuelve y named export inexistente bloquean; builtin pasa', () => {
    const content = [
      "import path from 'node:path';",
      "import test from 'node:test';",
      "import { noExiste } from './helpers';",
      "import { tampoco } from './fantasma';",
      'export const x = path.join("a", "b");',
    ].join('\n');
    const unknown = findUnknownSymbols({
      relPath: 'src/App.tsx',
      content,
      existingFiles: [...workspaceFiles, 'src/helpers.ts'],
      fileContents: { 'src/helpers.ts': 'export const siExiste = 1;' },
      declaredDependencies: ['react'],
    });
    const symbols = unknown.map((u) => u.symbol);
    expect(symbols).toContain('noExiste');
    expect(symbols).toContain('tampoco');
    expect(symbols).not.toContain('path');
    expect(symbols).not.toContain('test');
  });

  it('deuda preexistente no se marca: solo símbolos nuevos', () => {
    const content = `${original}\nconst y = apiFetch('/api/tasks');`;
    const unknown = findUnknownSymbols({
      relPath: 'src/components/TasksView.tsx',
      content,
      originalContent: `${original}\nconst z = apiFetch('/api/tasks');`,
      existingFiles: workspaceFiles,
      declaredDependencies: ['react'],
    });
    expect(unknown.map((u) => u.symbol)).not.toContain('apiFetch');
  });
});

describe('Fase 14.3 · síntesis sin inventos y reintento placeholder', () => {
  it('la síntesis no incluye contenido de archivo no escrito ni token de ejemplo', () => {
    const synthesis = [
      'Backend actualizado.',
      '',
      'backend/src/middlewares/auth.ts',
      '```ts',
      "const DEMO_TOKEN = 'MINATO_DEMO_TOKEN';",
      'export const authenticate = () => true;',
      '```',
      '',
      'src/components/TasksView.tsx',
      '```tsx',
      'export function TasksView() { return null; }',
      '```',
      '',
      '¡El buscador está listo para producción! 🚀',
    ].join('\n');
    const result = sanitizeSynthesis({
      text: synthesis,
      writtenFiles: ['src/components/TasksView.tsx'],
      deliveryBlocked: true,
    });
    expect(result.text).not.toContain('MINATO_DEMO_TOKEN');
    expect(result.text).not.toContain('authenticate');
    expect(result.text).not.toContain('listo para producción');
    // El archivo sí escrito conserva su bloque.
    expect(result.text).toContain('export function TasksView');
    expect(result.removed.length).toBeGreaterThan(0);
    expect(result.text).toContain('Nota de honestidad (Fase 14.3)');
  });

  it('placeholder dispara un reintento con otro modelo; solo bloquea si el reintento también falla', () => {
    expect(isPlaceholderFileContent('...')).toBe(true);
    expect(isPlaceholderFileContent('')).toBe(true);
    expect(isPlaceholderFileContent('export const a = 1;')).toBe(false);
    const decision = decidePlaceholderRetry({
      placeholderPaths: ['src/components/TasksView.tsx'],
      alreadyRetried: false,
      currentProvider: 'Cohere',
      currentModel: 'command-a-03-2025',
      fallbackCandidates: [
        { providerName: 'Cohere', modelId: 'command-a-03-2025' },
        { providerName: 'Gemini', modelId: 'gemini-3.5-flash-lite' },
      ],
    });
    expect(decision.shouldRetry).toBe(true);
    expect(decision.candidate?.providerName).toBe('Gemini');
    const second = decidePlaceholderRetry({
      placeholderPaths: ['src/components/TasksView.tsx'],
      alreadyRetried: true,
      currentProvider: 'Gemini',
      currentModel: 'gemini-3.5-flash-lite',
      fallbackCandidates: [{ providerName: 'Groq', modelId: 'otro' }],
    });
    expect(second.shouldRetry).toBe(false);
  });
});
