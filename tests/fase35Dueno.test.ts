// Fase 35 · Un archivo, un dueño de verdad: la revisión del plan resuelve
// solapes entre patrones (el más específico gana, el otro solo-propuesta),
// patrones diferenciados por rol, reserva de creación para rutas nuevas
// declaradas, guarda que no deja pasar solo porque tu patrón coincida y
// propuesta al dueño que espera de verdad sin escribir directo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { StagedPatchManager } from '../server/engineering/coordination/integration.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import {
  assignCentralizedFileOwnership,
  ownerPatternsForRole,
  ROLE_OWNED_PATTERNS,
} from '../server/orchestrator/autonomousDirector.ts';
import {
  decideStagedMerge,
  hashContent,
  ownershipPatternsOverlap,
  ownershipPatternSpecificity,
  reviewAndOrderPlan,
} from '../server/orchestrator/coordinationPhysical.ts';
import { collectPendingOwnershipWork } from '../server/orchestrator/ownershipRecovery.ts';
import {
  buildSharedRunPlan,
  checkFileOwnership,
} from '../server/orchestrator/sharedRunPlan.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AutonomousTeamMemberPlan, SharedRunPlan } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function member(
  partial: Partial<AutonomousTeamMemberPlan> & { agentId: string }
): AutonomousTeamMemberPlan {
  return {
    agentName: partial.agentId,
    role: 'developer',
    specialty: 'x',
    score: 1,
    matchedCapabilities: ['code'],
    reason: 'test',
    waveIndex: 0,
    dependsOnAgentIds: [],
    responsibility: `Tarea de ${partial.agentId}`,
    ...partial,
  } as AutonomousTeamMemberPlan;
}

describe('Fase 35 · solape entre patrones', () => {
  it('detecta solapes con * y distingue los que no se cruzan', () => {
    expect(ownershipPatternsOverlap('backend/**', 'backend/src/routes/**')).toBe(true);
    expect(ownershipPatternsOverlap('src/modules/**', 'src/modules/**')).toBe(true);
    expect(ownershipPatternsOverlap('tests/**', 'tests/e2e/**')).toBe(true);
    expect(ownershipPatternsOverlap('backend/**', 'frontend/**')).toBe(false);
    expect(ownershipPatternsOverlap('*.test.*', 'tests/**')).toBe(false);
    // a.test.spec.ts calza con ambos: sí se cruzan.
    expect(ownershipPatternsOverlap('*.test.*', '*.spec.*')).toBe(true);
    expect(ownershipPatternsOverlap('*.test.ts', '*.spec.ts')).toBe(false);
    expect(ownershipPatternsOverlap('src/App.tsx', 'src/**')).toBe(true);
    expect(ownershipPatternsOverlap('package.json', 'backend/**')).toBe(false);
    expect(ownershipPatternSpecificity('backend/src/routes/**')).toBeGreaterThan(
      ownershipPatternSpecificity('backend/**')
    );
    expect(ownershipPatternSpecificity('src/App.tsx')).toBeGreaterThan(
      ownershipPatternSpecificity('src/**')
    );
  });

  it('patrones idénticos: el primero conserva, el segundo pasa a solo-propuesta', () => {
    const reviewed = reviewAndOrderPlan({
      tasks: [
        { agentId: 'a', agentName: 'A', waveIndex: 0, ownedPaths: ['src/modules/**'], proposalOnlyPaths: [], dependsOnAgentIds: [] },
        { agentId: 'b', agentName: 'B', waveIndex: 0, ownedPaths: ['src/modules/**'], proposalOnlyPaths: [], dependsOnAgentIds: [] },
      ],
    });
    const a = reviewed.tasks.find((t) => t.agentId === 'a')!;
    const b = reviewed.tasks.find((t) => t.agentId === 'b')!;
    expect(a.ownedPaths).toContain('src/modules/**');
    expect(b.ownedPaths).not.toContain('src/modules/**');
    expect(b.proposalOnlyPaths).toContain('src/modules/**');
    expect(reviewed.issues.some((i) => i.kind === 'solape_propiedad')).toBe(true);
  });

  it('específico gana: el amplio conserva el resto y la zona específica queda solo-propuesta', () => {
    const reviewed = reviewAndOrderPlan({
      tasks: [
        { agentId: 'be', agentName: 'Backend', waveIndex: 0, ownedPaths: ['backend/**'], proposalOnlyPaths: [], dependsOnAgentIds: [] },
        { agentId: 'api', agentName: 'API', waveIndex: 0, ownedPaths: ['backend/src/routes/**'], proposalOnlyPaths: [], dependsOnAgentIds: [] },
      ],
    });
    const be = reviewed.tasks.find((t) => t.agentId === 'be')!;
    const api = reviewed.tasks.find((t) => t.agentId === 'api')!;
    expect(api.ownedPaths).toContain('backend/src/routes/**');
    // Backend no pierde todo backend/**: solo la zona de rutas.
    expect(be.ownedPaths).toContain('backend/**');
    expect(be.proposalOnlyPaths).toContain('backend/src/routes/**');
    expect(reviewed.issues.some((i) => i.kind === 'solape_propiedad')).toBe(true);
  });
});

describe('Fase 35 · patrones diferenciados por rol', () => {
  it('ningún par de roles comparte el mismo juego de patrones ni la carpeta genérica', () => {
    const sets = Object.entries(ROLE_OWNED_PATTERNS)
      .filter(([, patterns]) => patterns.length > 0)
      .map(([role, patterns]) => [role, [...patterns].sort().join('|')] as const);
    const seen = new Map<string, string>();
    for (const [role, key] of sets) {
      expect(seen.has(key), `${role} comparte patrones con ${seen.get(key)}`).toBe(false);
      seen.set(key, role);
    }
    for (const patterns of Object.values(ROLE_OWNED_PATTERNS)) {
      expect(patterns).not.toContain('src/modules/**');
    }
    // API dueño de contratos/rutas, Backend de servicios.
    expect(ownerPatternsForRole('api_developer')).toContain('routes/**');
    expect(ownerPatternsForRole('backend_developer')).not.toContain('routes/**');
    expect(ownerPatternsForRole('backend_developer')).toContain('backend/**');
    expect(ownerPatternsForRole('api_developer')).not.toContain('backend/**');
    // Testing unitario vs E2E; DevOps despliegue vs Build Fixer tooling.
    expect(ownerPatternsForRole('testing_specialist')).not.toContain('tests/e2e/**');
    expect(ownerPatternsForRole('e2e_automation_engineer')).toContain('tests/e2e/**');
    expect(ownerPatternsForRole('devops_engineer')).not.toContain('package.json');
    expect(ownerPatternsForRole('build_fixer')).toContain('package.json');
    expect(ownerPatternsForRole('build_fixer')).not.toContain('Dockerfile');
    // Programador sin carpeta genérica compartida.
    expect(ownerPatternsForRole('fullstack_developer')).not.toContain('src/modules/**');
    expect(ownerPatternsForRole('refactoring_specialist')).toEqual([]);
  });

  it('la asignación centralizada diferencia según el equipo presente', () => {
    const agents = createInitialEngineeringAgents();
    const bySpec = (spec: string) => agents.find((a) => a.specializedRole === spec)!;
    const specs = [
      'backend_developer',
      'api_developer',
      'devops_engineer',
      'build_fixer',
      'testing_specialist',
      'e2e_automation_engineer',
      'mobile_developer',
      'refactoring_specialist',
      'data_engineer',
      'integration_specialist',
      'reliability_engineer',
      'performance_optimizer',
      'release_manager',
    ];
    const team = specs.map(bySpec);
    const plans = assignCentralizedFileOwnership(
      team.map((a) =>
        member({ agentId: a.id, agentName: a.name, specializedRole: a.specializedRole })
      ),
      team,
      { allowWorkspaceWrite: true }
    );
    const ownedOf = (spec: string) =>
      plans.find((p) => p.specializedRole === spec)?.ownedPathPatterns || [];
    expect(ownedOf('backend_developer')).toContain('backend/**');
    expect(ownedOf('backend_developer')).not.toContain('routes/**');
    expect(ownedOf('api_developer')).toContain('routes/**');
    expect(ownedOf('api_developer')).not.toContain('backend/**');
    expect(ownedOf('devops_engineer')).not.toContain('package.json');
    expect(ownedOf('build_fixer')).toContain('package.json');
    expect(ownedOf('testing_specialist')).not.toContain('tests/e2e/**');
    expect(ownedOf('e2e_automation_engineer')).not.toContain('*.test.*');
    expect(ownedOf('mobile_developer')).toContain('mobile/**');
    expect(ownedOf('refactoring_specialist')).toEqual([]);
    for (const plan of plans) {
      expect(plan.ownedPathPatterns || []).not.toContain('src/modules/**');
    }
    // Sin contraparte, el presente hereda la zona (nadie sin dueño).
    const soloApi = assignCentralizedFileOwnership(
      [
        member({ agentId: bySpec('api_developer').id, specializedRole: 'api_developer' }),
        member({ agentId: bySpec('frontend_developer').id, specializedRole: 'frontend_developer' }),
      ],
      [bySpec('api_developer'), bySpec('frontend_developer')],
      { allowWorkspaceWrite: true }
    );
    expect(
      soloApi.find((p) => p.specializedRole === 'api_developer')?.ownedPathPatterns
    ).toContain('backend/**');
  });
});

describe('Fase 35 · guarda con otro dueño', () => {
  it('no deja pasar solo porque tu patrón coincida si otro es dueño más específico', () => {
    // Plan sin pasar por la revisión: la guarda igual resuelve.
    const plan = {
      runId: 'r',
      objective: 'x',
      createdAt: new Date().toISOString(),
      tasks: [
        {
          agentId: 'be', agentName: 'Backend', waveIndex: 0, responsibility: 'x',
          ownedPaths: ['backend/**'], proposalOnlyPaths: [], dependsOnAgentIds: [],
          produces: '', expects: '', status: 'pendiente', evidence: [],
        },
        {
          agentId: 'api', agentName: 'API', waveIndex: 0, responsibility: 'x',
          ownedPaths: ['backend/src/routes/**'], proposalOnlyPaths: [], dependsOnAgentIds: [],
          produces: '', expects: '', status: 'pendiente', evidence: [],
        },
      ],
      contracts: [],
      sharedFileOwners: {},
      ownershipBlocks: [],
    } as SharedRunPlan;
    const blocked = checkFileOwnership(plan, 'be', 'backend/src/routes/tasks.ts');
    expect(blocked.allowed).toBe(false);
    expect(blocked.ownerAgentId).toBe('api');
    expect(checkFileOwnership(plan, 'api', 'backend/src/routes/tasks.ts').allowed).toBe(true);
    // El amplio sigue dueño fuera de la zona específica.
    expect(checkFileOwnership(plan, 'be', 'backend/src/services/tasks.ts').allowed).toBe(true);
  });

  it('con el plan revisado, el amplio propone en la zona del específico', () => {
    const plan = buildSharedRunPlan({
      runId: 'r',
      objective: 'x',
      members: [
        member({ agentId: 'be', agentName: 'Backend', specializedRole: 'backend_developer', ownedPathPatterns: ownerPatternsForRole('backend_developer') }),
        member({ agentId: 'api', agentName: 'API', specializedRole: 'api_developer', ownedPathPatterns: ownerPatternsForRole('api_developer') }),
      ],
    });
    const decision = checkFileOwnership(plan, 'be', 'backend/src/routes/tasks.ts');
    expect(decision.viaProposal).toBe(true);
    expect(decision.ownerAgentId).toBe('api');
    const direct = checkFileOwnership(plan, 'api', 'backend/src/routes/tasks.ts');
    expect(direct.allowed).toBe(true);
    expect(direct.viaProposal).toBeFalsy();
  });

  it('un solo-propuesta amplio no bloquea al dueño más específico ni al heredado', () => {
    const plan = buildSharedRunPlan({
      runId: 'r',
      objective: 'x',
      members: [
        member({
          agentId: 'db', agentName: 'Database', specializedRole: 'database_engineer',
          ownedPathPatterns: ownerPatternsForRole('database_engineer'),
          proposalOnlyPaths: ['backend/**', 'server/**'],
        }),
        member({
          agentId: 'be', agentName: 'Backend', specializedRole: 'backend_developer',
          ownedPathPatterns: ownerPatternsForRole('backend_developer'),
        }),
      ],
    });
    // Database propone en backend/** en general, pero backend/db/** es suyo.
    const own = checkFileOwnership(plan, 'db', 'backend/db/schema.ts');
    expect(own.allowed).toBe(true);
    expect(own.viaProposal).toBeFalsy();
    // Fuera de su zona específica sí propone al dueño Backend.
    expect(checkFileOwnership(plan, 'db', 'backend/src/services/x.ts').viaProposal).toBe(true);
  });
});

describe('Fase 35 · creación simultánea y reserva de creación', () => {
  it('base inexistente contra archivo ya creado por otro: no fusiona', () => {
    const write = {
      agentId: 'b',
      path: 'src/modules/nuevo.ts',
      contentHash: hashContent('versión de B'),
      baseHash: null,
    };
    // Otro ya lo creó: el primero gana.
    expect(decideStagedMerge({ write, currentHash: hashContent('versión de A') }).merge).toBe(false);
    // Nadie lo creó todavía: crea.
    expect(decideStagedMerge({ write, currentHash: null }).merge).toBe(true);
    // Mismo contenido: no es pisada.
    expect(decideStagedMerge({ write, currentHash: write.contentHash }).merge).toBe(true);
    // Sin snapshot (undefined) no se inventa una carrera.
    expect(
      decideStagedMerge({
        write: { ...write, baseHash: undefined },
        currentHash: hashContent('existente'),
      }).merge
    ).toBe(true);
  });

  it('la reserva cubre rutas nuevas declaradas: primer agente gana, segundo conflicto', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase35-reserva-'));
    tmpDirs.push(dir);
    const pm = new StagedPatchManager({ rootPath: dir });
    const first = pm.reserveFile({
      runId: 'run-35',
      agentId: 'a',
      taskId: 'run-35:a',
      rootPath: dir,
      filePath: 'backend/src/routes/nuevo.ts',
      baseSha256: null,
      allowSameAgentReuse: true,
    });
    expect(first.acquired).toBe(true);
    expect(fs.existsSync(path.join(dir, 'backend/src/routes/nuevo.ts'))).toBe(false);
    const second = pm.reserveFile({
      runId: 'run-35',
      agentId: 'b',
      taskId: 'run-35:b',
      rootPath: dir,
      filePath: 'backend/src/routes/nuevo.ts',
      baseSha256: null,
      allowSameAgentReuse: true,
    });
    expect(second.acquired).toBe(false);
    expect(second.conflictOwner?.agentId).toBe('a');
    // Cableado real: la corrida reserva declaradas y sincroniza el plan.
    const runStream = fs.readFileSync(
      path.join(process.cwd(), 'server/orchestrator/globalOrchestratorRunStream.ts'),
      'utf8'
    );
    expect(runStream).toContain('declaredExactPaths');
    expect(runStream).toContain('reserva de creación');
    expect(runStream).toContain('selfTask.proposalOnlyPaths.push(resPath)');
  });
});

describe('Fase 35 · propuesta que espera de verdad (flujo real)', () => {
  function harness() {
    const studioData = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase35-data-'));
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase35-ws-'));
    tmpDirs.push(studioData, wsDir);
    const prevData = process.env.MINATO_DATA_DIR;
    process.env.MINATO_DATA_DIR = studioData;
    const tracker = new UsageTracker(studioData);
    const providers = new ProviderRegistry(tracker);
    const studioStore = new StudioStore(studioData);
    const ws = new WorkspaceManager();
    ws.authorizeProject(wsDir);
    const orchestrator = new GlobalOrchestrator(
      providers,
      studioStore,
      ws,
      new UploadAnalyzerStore(),
      tracker
    ) as unknown as {
      applyWorkspaceActionsForAgent: (
        agent: unknown,
        output: string,
        projectPath: string,
        allowWrite: boolean,
        override: undefined,
        ownerUid: string,
        patchManager: StagedPatchManager,
        taskId: string,
        opts: Record<string, unknown>
      ) => { touched: string[]; logs: Array<{ tool: string; status: string }> };
    };
    return {
      wsDir,
      orchestrator,
      restore: () => {
        if (prevData === undefined) delete process.env.MINATO_DATA_DIR;
        else process.env.MINATO_DATA_DIR = prevData;
      },
    };
  }

  const actions = (files: Array<{ path: string; action: string; content: string }>) =>
    ['```minato-actions', JSON.stringify({ files }), '```'].join('\n');

  it('la propuesta al dueño no escribe directo aunque la base no haya cambiado', () => {
    const { wsDir, orchestrator, restore } = harness();
    try {
      const agents = createInitialEngineeringAgents();
      const backend = agents.find((a) => a.specializedRole === 'backend_developer')!;
      const api = agents.find((a) => a.specializedRole === 'api_developer')!;
      const plan = buildSharedRunPlan({
        runId: 'run-35',
        objective: 'Tareas',
        members: [
          member({ agentId: backend.id, agentName: backend.name, specializedRole: 'backend_developer', ownedPathPatterns: ownerPatternsForRole('backend_developer') }),
          member({ agentId: api.id, agentName: api.name, specializedRole: 'api_developer', ownedPathPatterns: ownerPatternsForRole('api_developer') }),
        ],
      });
      const pm = new StagedPatchManager({ rootPath: wsDir });
      // Backend escribe lo suyo y propone en la zona de API (rutas).
      const res = orchestrator.applyWorkspaceActionsForAgent(
        backend,
        actions([
          { path: 'backend/src/services/tasks.ts', action: 'create', content: 'export const service = 1;\n' },
          { path: 'backend/src/routes/tasks.ts', action: 'create', content: 'export const routeFromBackend = 1;\n' },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-be',
        { incrementalMode: false, instruction: 'Tareas', sharedPlan: plan }
      );
      expect(res.touched).toContain('backend/src/services/tasks.ts');
      expect(res.touched).not.toContain('backend/src/routes/tasks.ts');
      // No escribió directo en el archivo del dueño.
      expect(fs.existsSync(path.join(wsDir, 'backend/src/routes/tasks.ts'))).toBe(false);
      expect(res.logs.some((l) => l.tool === 'file_ownership_proposal')).toBe(true);
      // La propuesta quedó registrada con contenido para el dueño.
      const block = plan.ownershipBlocks.find((b) => b.path === 'backend/src/routes/tasks.ts');
      expect(block?.proposalOnly).toBe(true);
      expect(block?.ownerAgentId).toBe(api.id);
      expect(block?.proposedContent).toContain('routeFromBackend');
      // Pendiente para dueño/ronda final.
      const pending = collectPendingOwnershipWork({
        plan,
        touchedFiles: res.touched,
      });
      expect(pending.map((w) => w.path)).toContain('backend/src/routes/tasks.ts');

      // El dueño integra escribiendo su archivo; la propuesta deja de
      // estar pendiente porque se escribió después de registrarse.
      const resApi = orchestrator.applyWorkspaceActionsForAgent(
        api,
        actions([
          { path: 'backend/src/routes/tasks.ts', action: 'create', content: 'export const route = 2;\n' },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-api',
        { incrementalMode: false, instruction: 'Tareas', sharedPlan: plan }
      );
      expect(resApi.touched).toContain('backend/src/routes/tasks.ts');
      const routesText = fs.readFileSync(
        path.join(wsDir, 'backend/src/routes/tasks.ts'),
        'utf8'
      );
      expect(routesText).toContain('route = 2');
      // Integración determinista: la propuesta en espera se fusionó en
      // la escritura del dueño aunque su contenido la ignoraba.
      expect(routesText).toContain('routeFromBackend');
      expect(
        resApi.logs.some((l) => l.tool === 'file_ownership_proposal_merged')
      ).toBe(true);
      const pendingAfter = collectPendingOwnershipWork({
        plan,
        touchedFiles: [...res.touched, ...resApi.touched],
      });
      expect(pendingAfter.map((w) => w.path)).not.toContain(
        'backend/src/routes/tasks.ts'
      );
    } finally {
      restore();
    }
  });

  it('dos agentes crean el mismo archivo nuevo: el primero gana, el segundo propone', () => {
    const { wsDir, orchestrator, restore } = harness();
    try {
      const agents = createInitialEngineeringAgents();
      const backend = agents.find((a) => a.specializedRole === 'backend_developer')!;
      const frontend = agents.find((a) => a.specializedRole === 'frontend_developer')!;
      const plan = buildSharedRunPlan({
        runId: 'run-35b',
        objective: 'Compartido',
        members: [
          member({ agentId: backend.id, agentName: backend.name, specializedRole: 'backend_developer', ownedPathPatterns: ownerPatternsForRole('backend_developer') }),
          member({ agentId: frontend.id, agentName: frontend.name, specializedRole: 'frontend_developer', ownedPathPatterns: ['frontend/**', 'src/**', 'index.html'] }),
        ],
      });
      const pm = new StagedPatchManager({ rootPath: wsDir });
      const absent = new Map([
        ['shared/nuevo.ts', { sha256: null, content: null }],
      ]);
      const first = orchestrator.applyWorkspaceActionsForAgent(
        backend,
        actions([
          { path: 'shared/nuevo.ts', action: 'create', content: 'export const quien = "backend";\n' },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-be',
        {
          incrementalMode: false,
          instruction: 'Compartido',
          sharedPlan: plan,
          agentBaseSnapshots: absent,
        }
      );
      expect(first.touched).toContain('shared/nuevo.ts');
      const second = orchestrator.applyWorkspaceActionsForAgent(
        frontend,
        actions([
          { path: 'shared/nuevo.ts', action: 'create', content: 'export const quien = "frontend";\n' },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-fe',
        {
          incrementalMode: false,
          instruction: 'Compartido',
          sharedPlan: plan,
          agentBaseSnapshots: absent,
        }
      );
      expect(second.touched).not.toContain('shared/nuevo.ts');
      // El contenido del primero sigue intacto: no hubo sobrescritura.
      expect(fs.readFileSync(path.join(wsDir, 'shared/nuevo.ts'), 'utf8')).toContain(
        '"backend"'
      );
      const block = plan.ownershipBlocks.find((b) => b.path === 'shared/nuevo.ts');
      expect(block?.proposalOnly).toBe(true);
      expect(block?.ownerAgentId).toBe(backend.id);
      expect(block?.proposedContent).toContain('"frontend"');
      // Aunque el archivo ya estaba tocado (por el primero, antes de la
      // propuesta), la propuesta sigue pendiente para la ronda final.
      const pending = collectPendingOwnershipWork({
        plan,
        touchedFiles: [...first.touched, ...second.touched],
      });
      expect(pending.map((w) => w.path)).toContain('shared/nuevo.ts');
    } finally {
      restore();
    }
  });
});
