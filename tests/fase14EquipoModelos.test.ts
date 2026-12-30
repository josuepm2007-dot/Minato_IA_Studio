// Fase 14.9 · Equipo correcto y modelos que se organizan solos.
// Prueba real 2026-12-28 (MINATO BIBLIOTECA): «Tarea de base de datos para
// el Database Engineer: corrige prisma/schema.prisma…» reclutó Frontend +
// Backend y nadie dueño del schema; el Backend reescribió archivos que
// nadie pidió y la guarda de símbolos bloqueó imports .js válidos.
// Pedido de Josué: modelos rápidos primero, lentos aislados, de paga
// intocables, reparto entre sus proveedores y sistema preparado para
// crecer (proveedores/modelos nuevos entran solos, nada hardcodeado).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { classifyModelSpeed } from '../server/modelClassification.ts';
import {
  evaluateMidRunAdaptation,
  extractNamedInstructionPaths,
  findNamedCatalogAgents,
  ownerRolesForPath,
  selectAutonomousTeam,
} from '../server/orchestrator/autonomousDirector.ts';
import {
  decideFixScopeWrite,
  findUnknownSymbols,
} from '../server/orchestrator/minimalScopeGuards.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { SmartModelRouter } from '../server/router.ts';
import type { AgentProfile, ModelCatalogEntry } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const workspaceFiles = [
  'backend/src/index.ts',
  'backend/src/repositories/booksRepository.ts',
  'prisma/schema.prisma',
  'src/App.tsx',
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
    runMode: 'fix',
    ...extra,
  } as Parameters<typeof selectAutonomousTeam>[0]);
}

const FRASE_BIBLIOTECA =
  'Tarea de base de datos para el Database Engineer: corrige prisma/schema.prisma eliminando los 3 bloques index { ... } sueltos del final y poniendo @@index([title]) y @@index([isbn]) dentro del modelo Book y @@index([dueAt]) dentro del modelo Loan. Muestra el contenido final completo del archivo.';

describe('Fase 14.9 · reclutamiento por dueño y agente nombrado', () => {
  it('aceptación: la frase exacta de BIBLIOTECA recluta Database Engineer y no Frontend', () => {
    const selection = select(FRASE_BIBLIOTECA);
    const roles = selection.selectedAgents.map((a) => a.specializedRole);
    expect(roles).toContain('database_engineer');
    expect(roles).not.toContain('frontend_developer');
    expect(roles).not.toContain('backend_developer');
    const dbPlan = selection.memberPlans.find(
      (m) => m.specializedRole === 'database_engineer'
    );
    expect(dbPlan?.reason).toContain('Fase 14.9');
  });

  it('ruta nombrada sin agente nombrado trae a su dueño', () => {
    expect(extractNamedInstructionPaths('corrige prisma/schema.prisma por favor')).toEqual([
      'prisma/schema.prisma',
    ]);
    expect(ownerRolesForPath('prisma/schema.prisma')).toEqual(['database_engineer']);
    // Fase 35: rutas/contratos son del API Developer; Backend conserva
    // servicios. Antes ambos compartían backend/** y mandaba Backend.
    expect(ownerRolesForPath('backend/src/routes/books.ts')[0]).toBe('api_developer');
    expect(ownerRolesForPath('backend/src/services/books.ts')[0]).toBe('backend_developer');
    expect(ownerRolesForPath('src/components/TasksView.tsx')).toEqual(['frontend_developer']);
    const selection = select('Corrige los índices sueltos de prisma/schema.prisma');
    expect(selection.selectedAgents.map((a) => a.specializedRole)).toContain(
      'database_engineer'
    );
  });

  it('agente nombrado entra aunque la tarea no nombre archivos', () => {
    const named = findNamedCatalogAgents(
      'Que el Database Engineer revise los índices y migraciones',
      createInitialEngineeringAgents()
    );
    expect(named.map((a) => a.specializedRole)).toContain('database_engineer');
    // Mención genérica en minúscula no recluta al Arquitecto.
    const generic = findNamedCatalogAgents(
      'el arquitecto de la casa revisó los planos del edificio',
      createInitialEngineeringAgents()
    );
    expect(generic.map((a) => a.specializedRole)).not.toContain('software_architect');
  });

  it('máximo explícito del usuario manda sobre los obligatorios', () => {
    const selection = select(`${FRASE_BIBLIOTECA} Usa máximo 1 agentes.`);
    expect(selection.selectedAgents).toHaveLength(1);
    expect(selection.selectedAgents[0].specializedRole).toBe('database_engineer');
  });

  it('restricción de capa 14.3 manda: solo frontend no recluta al dueño de prisma', () => {
    const selection = select(
      'Solo frontend: ajusta el título en src/App.tsx, no toques prisma/schema.prisma ni el backend'
    );
    const roles = selection.selectedAgents.map((a) => a.specializedRole);
    expect(roles).toEqual(['frontend_developer']);
  });
});

describe('Fase 14.9 · pase al dueño en la misma corrida', () => {
  it('bloqueo por propiedad de archivo nombrado recluta al dueño una vez', () => {
    const agents = createInitialEngineeringAgents();
    const frontend = agents.find((a) => a.specializedRole === 'frontend_developer')!;
    const adaptation = evaluateMidRunAdaptation({
      allAgents: agents,
      activeAgentIds: new Set([frontend.id]),
      completedExecutions: [],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: true,
      incrementalMode: true,
      ownershipBlocks: [{ path: 'prisma/schema.prisma', agentId: frontend.id }],
      instructionNamedPaths: ['prisma/schema.prisma'],
      alreadyOwnershipHandoffs: 0,
    });
    expect(adaptation.recruit).toHaveLength(1);
    expect(adaptation.recruit[0].agent.specializedRole).toBe('database_engineer');
    expect(adaptation.recruit[0].source).toBe('ownership_handoff');
    expect(adaptation.recruit[0].handoffPath).toBe('prisma/schema.prisma');

    const second = evaluateMidRunAdaptation({
      allAgents: agents,
      activeAgentIds: new Set([frontend.id]),
      completedExecutions: [],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 1,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: true,
      incrementalMode: true,
      ownershipBlocks: [{ path: 'prisma/schema.prisma', agentId: frontend.id }],
      instructionNamedPaths: ['prisma/schema.prisma'],
      alreadyOwnershipHandoffs: 1,
    });
    expect(second.recruit).toHaveLength(0);
  });

  it('sin archivo nombrado no hay pase: el bloqueo sigue siendo bloqueo', () => {
    const agents = createInitialEngineeringAgents();
    const frontend = agents.find((a) => a.specializedRole === 'frontend_developer')!;
    const adaptation = evaluateMidRunAdaptation({
      allAgents: agents,
      activeAgentIds: new Set([frontend.id]),
      completedExecutions: [],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: true,
      incrementalMode: true,
      ownershipBlocks: [{ path: 'backend/src/index.ts', agentId: frontend.id }],
      instructionNamedPaths: [],
      alreadyOwnershipHandoffs: 0,
    });
    expect(adaptation.recruit).toHaveLength(0);
  });
});

describe('Fase 14.9 · clasificación viva de modelos', () => {
  it('rápido, lento aislado, probatorio y de paga intocable', () => {
    expect(
      classifyModelSpeed({ tier: 'free', freeModeAllowed: true, avgLatencyMs: 4_000, samples: 5 })
    ).toBe('fast');
    expect(
      classifyModelSpeed({ tier: 'free', freeModeAllowed: true, avgLatencyMs: 46_000, samples: 3 })
    ).toBe('isolated_slow');
    // Una sola llamada lenta no condena.
    expect(
      classifyModelSpeed({ tier: 'free', freeModeAllowed: true, avgLatencyMs: 46_000, samples: 1 })
    ).toBe('probation');
    // Nuevo sin historial: probatorio, ni lento ni rápido confirmado.
    expect(classifyModelSpeed({ tier: 'free', freeModeAllowed: true })).toBe('probation');
    // De paga intocable sin autorización; con autorización compite.
    expect(
      classifyModelSpeed({ tier: 'paid', freeModeAllowed: false, avgLatencyMs: 2_000, samples: 9 })
    ).toBe('paid_untouchable');
    expect(
      classifyModelSpeed({
        tier: 'paid',
        freeModeAllowed: false,
        allowPaid: true,
        avgLatencyMs: 2_000,
        samples: 9,
      })
    ).toBe('fast');
    // Lento que vuelve a responder rápido sale de aislados solo.
    expect(
      classifyModelSpeed({ tier: 'free', freeModeAllowed: true, avgLatencyMs: 9_000, samples: 6 })
    ).toBe('fast');
  });

  function routerFixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-f149-'));
    tmpDirs.push(dir);
    const usage = new UsageTracker(path.join(dir, 'usage'));
    const registry = new ProviderRegistry(usage);
    return { usage, registry, router: new SmartModelRouter(registry, usage) };
  }

  const entry = (over: Partial<ModelCatalogEntry>): ModelCatalogEntry => ({
    id: 'modelo-x',
    providerName: 'ProveedorNuevo',
    displayName: 'Modelo X',
    capabilities: ['chat', 'code'],
    tier: 'free',
    freeModeAllowed: true,
    contextWindow: 128_000,
    source: 'discovered',
    ...over,
  });

  it('router: de paga fuera sin autorización y lento aislado al final', () => {
    const { usage, router } = routerFixture();
    // Historial real: lento con 3 muestras, rápido con 3.
    for (let i = 0; i < 3; i++) {
      usage.recordOperationalOutcome('developer', 'LentoProv', 'modelo-lento', true, 45_000);
      usage.recordOperationalOutcome('developer', 'RapidoProv', 'modelo-rapido', true, 3_000);
    }
    const ranked = router.rankCandidatesForTask({
      candidates: [
        entry({ id: 'modelo-lento', providerName: 'LentoProv' }),
        entry({ id: 'modelo-paga', providerName: 'PagaProv', tier: 'paid', freeModeAllowed: false }),
        entry({ id: 'modelo-rapido', providerName: 'RapidoProv' }),
        entry({ id: 'modelo-nuevo', providerName: 'NuevoProv' }),
      ],
      role: 'developer',
      requiredCapabilities: ['chat', 'code'],
      estimatedContextChars: 4_000,
      allowPaid: false,
    });
    expect(ranked.map((r) => r.modelId)).not.toContain('modelo-paga');
    expect(ranked[ranked.length - 1].modelId).toBe('modelo-lento');
    expect(ranked.find((r) => r.modelId === 'modelo-rapido')?.speedClass).toBe('fast');
    expect(ranked.find((r) => r.modelId === 'modelo-nuevo')?.speedClass).toBe('probation');
    expect(ranked.find((r) => r.modelId === 'modelo-lento')?.speedClass).toBe('isolated_slow');

    // Con autorización explícita, el de paga entra a competir.
    const withPaid = router.rankCandidatesForTask({
      candidates: [
        entry({ id: 'modelo-paga', providerName: 'PagaProv', tier: 'paid', freeModeAllowed: false }),
      ],
      role: 'developer',
      requiredCapabilities: ['chat', 'code'],
      estimatedContextChars: 4_000,
      allowPaid: true,
    });
    expect(withPaid.map((r) => r.modelId)).toContain('modelo-paga');
  });

  it('router: reparte agentes entre proveedores en vez de sobrecargar uno', () => {
    const { registry, router } = routerFixture();
    for (const name of ['ProvA', 'ProvB', 'ProvC']) {
      registry.upsert(name, {
        oldName: name,
        type: 'openai_compatible',
        url: `https://${name.toLowerCase()}.example.com/v1/chat/completions`,
        model: `qwen-coder-${name.toLowerCase()}`,
        key: `sk_test_${name}_1234567890`,
        enabled: true,
        priority: 1,
      } as Parameters<ProviderRegistry['upsert']>[1]);
    }
    const agents = createInitialEngineeringAgents().slice(0, 6) as AgentProfile[];
    const assignments = router.assignModelsForRun({
      agents,
      instruction: 'Implementa el módulo de préstamos con backend y frontend',
      coordinationMode: 'auto',
      estimatedContextChars: 4_000,
      freeModeOnly: false,
      allowPaid: false,
      fallbackProvider: 'ProvA',
    });
    const perProvider = new Map<string, number>();
    for (const a of assignments) {
      perProvider.set(a.providerName, (perProvider.get(a.providerName) || 0) + 1);
    }
    // Ningún proveedor se lleva todos habiendo otros disponibles.
    expect(Math.max(...perProvider.values())).toBeLessThan(assignments.length);
    expect(perProvider.size).toBeGreaterThanOrEqual(2);
  });
});

describe('Fase 14.9 · guardas justas', () => {
  it('import .js que resuelve a .ts existente no es símbolo inventado', () => {
    const unknown = findUnknownSymbols({
      relPath: 'backend/src/repositories/loansRepository.ts',
      content:
        "import { prisma } from '../db/prisma.js';\nimport { LoanDTO } from '../types/index.js';\nexport async function getLoans(): Promise<LoanDTO[]> { return prisma.loan.findMany(); }",
      originalContent: '',
      existingFiles: [
        'backend/src/db/prisma.ts',
        'backend/src/types/index.ts',
        'backend/src/repositories/loansRepository.ts',
      ],
      fileContents: {
        'backend/src/db/prisma.ts': 'export const prisma = {} as any;',
        'backend/src/types/index.ts': 'export type LoanDTO = { id: number };',
      },
      declaredDependencies: [],
    });
    expect(unknown).toEqual([]);
  });

  it('import .js a archivo inexistente sigue bloqueando', () => {
    const unknown = findUnknownSymbols({
      relPath: 'backend/src/services/loansService.ts',
      content: "import { x } from '../repositories/noExiste.js';\nexport const y = x;",
      originalContent: '',
      existingFiles: ['backend/src/services/loansService.ts'],
      fileContents: {},
      declaredDependencies: [],
    });
    expect(unknown.length).toBeGreaterThan(0);
  });

  it('modo Arreglar: solo lo nombrado o necesario; sin nombrados no actúa', () => {
    const base = {
      runMode: 'fix' as const,
      namedPaths: ['prisma/schema.prisma'],
      instruction: FRASE_BIBLIOTECA,
    };
    expect(decideFixScopeWrite({ ...base, relPath: 'prisma/schema.prisma' }).allowed).toBe(true);
    const blocked = decideFixScopeWrite({
      ...base,
      relPath: 'backend/src/services/loansService.ts',
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('Fase 14.9');
    // Necesario declarado (import directo) y hermano del nombrado pasan.
    expect(
      decideFixScopeWrite({
        ...base,
        necessaryPaths: ['backend/src/services/loansService.ts'],
        relPath: 'backend/src/services/loansService.ts',
      }).allowed
    ).toBe(true);
    expect(
      decideFixScopeWrite({
        runMode: 'fix',
        namedPaths: ['backend/src/repositories/booksRepository.ts'],
        relPath: 'backend/src/repositories/loansRepository.ts',
      }).allowed
    ).toBe(true);
    // Sin archivos nombrados, reparación multi-archivo legítima intacta.
    expect(
      decideFixScopeWrite({
        runMode: 'fix',
        namedPaths: [],
        relPath: 'backend/src/services/loansService.ts',
      }).allowed
    ).toBe(true);
    // Fuera de modo Arreglar no actúa.
    expect(
      decideFixScopeWrite({
        runMode: 'continue',
        namedPaths: ['prisma/schema.prisma'],
        relPath: 'backend/src/services/loansService.ts',
      }).allowed
    ).toBe(true);
  });
});
