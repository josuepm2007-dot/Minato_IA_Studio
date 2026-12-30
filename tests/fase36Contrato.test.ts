// Fase 36 · Contrato congelado antes de escribir: artefacto único
// validado con Zod firmado por Arquitecto/API en sub-ola previa,
// Diseñador antes que Frontend, DevOps/fundación en ola 0, consumidores
// dependientes del firmante y cambio solo por propuesta + revalidación.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { StagedPatchManager } from '../server/engineering/coordination/integration.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import {
  buildMultiWaveExecutionDag,
  getBaseWaveTier,
  ownerPatternsForRole,
} from '../server/orchestrator/autonomousDirector.ts';
import {
  CONTRACT_ARTIFACT_PATH,
  contractSignerRank,
  isContractConsumer,
  isDesignerAgent,
  parseFrozenContract,
  parseFrozenContractBlock,
} from '../server/orchestrator/frozenContract.ts';
import {
  buildSharedRunPlan,
  captureFrozenContractFromOutput,
  checkFileOwnership,
  formatSharedRunPlanForAgent,
  freezeSharedPlanContract,
  frozenContractOutputErrors,
  proposeSharedPlanContractChange,
} from '../server/orchestrator/sharedRunPlan.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AutonomousTeamMemberPlan } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const VALID_CONTRACT = {
  version: 1,
  endpoints: [
    {
      method: 'GET',
      path: '/api/tasks',
      responseDto: 'TaskList',
      errors: [{ status: 401, code: 'unauthorized' }],
    },
    {
      method: 'POST',
      path: '/api/tasks',
      requestDto: 'CreateTask',
      responseDto: 'Task',
      errors: [{ status: 400, code: 'validation_error' }],
    },
  ],
  sharedTypes: [
    {
      name: 'Task',
      fields: [
        { name: 'id', type: 'string' },
        { name: 'title', type: 'string' },
      ],
    },
    { name: 'TaskList', fields: [{ name: 'items', type: 'Task[]' }] },
    { name: 'CreateTask', fields: [{ name: 'title', type: 'string' }] },
  ],
  componentProps: [
    {
      component: 'TaskForm',
      props: [{ name: 'onSubmit', type: '(input: CreateTask) => void' }],
    },
  ],
};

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

function teamMembers() {
  return [
    member({ agentId: 'arch', agentName: 'Arquitecto', role: 'architect', specializedRole: 'software_architect' }),
    member({ agentId: 'api', agentName: 'API', specializedRole: 'api_developer', ownedPathPatterns: ownerPatternsForRole('api_developer') }),
    member({ agentId: 'designer', agentName: 'Diseñador', role: 'designer', specializedRole: 'frontend_developer', ownedPathPatterns: ['src/styles/**'] }),
    member({ agentId: 'be', agentName: 'Backend', specializedRole: 'backend_developer', ownedPathPatterns: ownerPatternsForRole('backend_developer') }),
    member({ agentId: 'fe', agentName: 'Frontend', specializedRole: 'frontend_developer', ownedPathPatterns: ['src/**'] }),
    member({ agentId: 'mob', agentName: 'Mobile', specializedRole: 'mobile_developer', ownedPathPatterns: ownerPatternsForRole('mobile_developer') }),
    member({ agentId: 'int', agentName: 'Integration', specializedRole: 'integration_specialist', ownedPathPatterns: ownerPatternsForRole('integration_specialist') }),
  ];
}

describe('Fase 36 · esquema Zod del contrato', () => {
  it('acepta un contrato completo y produce contenido canónico con hash', () => {
    const verdict = parseFrozenContract(JSON.stringify(VALID_CONTRACT));
    expect(verdict.ok).toBe(true);
    expect(verdict.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(verdict.canonicalContent).toContain('"responseDto": "TaskList"');
    // Secciones ausentes quedan como listas vacías, no undefined.
    const minimal = parseFrozenContract({
      version: 1,
      sharedTypes: [{ name: 'Task', fields: [{ name: 'id', type: 'string' }] }],
    });
    expect(minimal.ok).toBe(true);
    expect(minimal.contract?.endpoints).toEqual([]);
  });

  it('rechaza DTO no declarado, duplicados, POST sin entrada y errores inválidos', () => {
    const cases: Array<[unknown, RegExp]> = [
      [
        { ...VALID_CONTRACT, endpoints: [{ method: 'GET', path: '/x', responseDto: 'Nope', errors: [{ status: 500, code: 'e' }] }] },
        /no está declarado en sharedTypes/,
      ],
      [
        { ...VALID_CONTRACT, endpoints: [...VALID_CONTRACT.endpoints, VALID_CONTRACT.endpoints[0]] },
        /endpoint duplicado/,
      ],
      [
        { ...VALID_CONTRACT, endpoints: [{ method: 'POST', path: '/x', responseDto: 'Task', errors: [{ status: 400, code: 'e' }] }] },
        /necesita requestDto/,
      ],
      [
        { ...VALID_CONTRACT, endpoints: [{ method: 'GET', path: '/x', responseDto: 'Task', errors: [] }] },
        /al menos un error/,
      ],
      [
        { ...VALID_CONTRACT, endpoints: [{ method: 'GET', path: '/x', responseDto: 'Task', errors: [{ status: 200, code: 'ok' }] }] },
        /status/,
      ],
      [{ version: 1 }, /contrato vacío/],
      [
        { ...VALID_CONTRACT, sharedTypes: [...VALID_CONTRACT.sharedTypes, VALID_CONTRACT.sharedTypes[0]] },
        /tipo compartido duplicado/,
      ],
    ];
    for (const [input, pattern] of cases) {
      const verdict = parseFrozenContract(input);
      expect(verdict.ok).toBe(false);
      expect(verdict.errors.join(' ')).toMatch(pattern);
    }
    expect(parseFrozenContract('{no json').ok).toBe(false);
  });

  it('extrae y valida el bloque minato-contract de la salida', () => {
    const output = `Listo.\n\`\`\`minato-contract\n${JSON.stringify(VALID_CONTRACT)}\n\`\`\``;
    const parsed = parseFrozenContractBlock(output);
    expect(parsed.found).toBe(true);
    expect(parsed.ok).toBe(true);
    expect(parseFrozenContractBlock('sin bloque').found).toBe(false);
  });

  it('clasifica firmante, diseñador y consumidores', () => {
    expect(contractSignerRank({ specializedRole: 'api_developer' })).toBe(0);
    expect(contractSignerRank({ role: 'architect', specializedRole: 'software_architect' })).toBe(1);
    expect(contractSignerRank({ specializedRole: 'backend_developer' })).toBeNull();
    // El Diseñador tiene specializedRole frontend_developer pero NO consume.
    expect(isDesignerAgent({ role: 'designer', specializedRole: 'frontend_developer' })).toBe(true);
    expect(isContractConsumer({ role: 'designer', specializedRole: 'frontend_developer' })).toBe(false);
    for (const spec of ['frontend_developer', 'backend_developer', 'mobile_developer', 'integration_specialist']) {
      expect(isContractConsumer({ role: 'developer', specializedRole: spec })).toBe(true);
    }
  });
});

describe('Fase 36 · olas: fundación 0, contrato/diseño, implementación', () => {
  it('DevOps y Arquitectura en ola 0; API y Diseñador antes que las capas', () => {
    const agents = createInitialEngineeringAgents();
    const bySpec = (spec: string) => agents.find((a) => a.specializedRole === spec)!;
    const designer = agents.find((a) => a.role === 'designer')!;
    expect(getBaseWaveTier(bySpec('devops_engineer'))).toBe(0);
    expect(getBaseWaveTier(bySpec('software_architect'))).toBe(0);
    expect(getBaseWaveTier(bySpec('api_developer'))).toBe(1);
    expect(getBaseWaveTier(designer)).toBe(1);
    for (const spec of ['backend_developer', 'frontend_developer', 'mobile_developer', 'integration_specialist']) {
      expect(getBaseWaveTier(bySpec(spec))).toBe(2);
    }
    expect(getBaseWaveTier(bySpec('testing_specialist'))).toBe(3);
  });

  it('el DAG hace depender a los consumidores del firmante y a Frontend del Diseñador', () => {
    const agents = createInitialEngineeringAgents();
    const pick = (spec: string) => agents.find((a) => a.specializedRole === spec)!;
    const designer = agents.find((a) => a.role === 'designer')!;
    const team = [
      pick('software_architect'),
      pick('devops_engineer'),
      pick('api_developer'),
      designer,
      pick('backend_developer'),
      pick('frontend_developer'),
      pick('mobile_developer'),
      pick('integration_specialist'),
      pick('testing_specialist'),
    ];
    const dag = buildMultiWaveExecutionDag(team, {}, { allowWorkspaceWrite: true });
    const wave = (id: string) => dag.waveByAgentId.get(id)!;
    const api = pick('api_developer');
    const fe = pick('frontend_developer');
    // Fundación/arquitectura primero, contrato/diseño después, capas al final.
    expect(wave(pick('devops_engineer').id)).toBe(wave(pick('software_architect').id));
    expect(wave(api.id)).toBeGreaterThan(wave(pick('software_architect').id));
    expect(wave(designer.id)).toBe(wave(api.id));
    for (const spec of ['backend_developer', 'frontend_developer', 'mobile_developer', 'integration_specialist']) {
      expect(wave(pick(spec).id)).toBeGreaterThan(wave(api.id));
      expect(dag.dependencies[pick(spec).id]).toContain(api.id);
      // Dependencia crítica: si el firmante cae, el consumidor no escribe.
      expect(dag.criticalDependencies[pick(spec).id]).toContain(api.id);
    }
    expect(dag.dependencies[fe.id]).toContain(designer.id);
    expect(dag.criticalDependencies[fe.id]).toContain(designer.id);
    expect(wave(pick('testing_specialist').id)).toBeGreaterThan(wave(fe.id));
    const contractWave = dag.waves.find((w) => w.agentIds.includes(api.id))!;
    expect(contractWave.focus).toContain('Contrato congelado');
  });

  it('sin API firma el Arquitecto y los consumidores dependen de él', () => {
    const agents = createInitialEngineeringAgents();
    const pick = (spec: string) => agents.find((a) => a.specializedRole === spec)!;
    const dag = buildMultiWaveExecutionDag(
      [pick('software_architect'), pick('backend_developer'), pick('frontend_developer')],
      {},
      { allowWorkspaceWrite: true }
    );
    expect(dag.dependencies[pick('backend_developer').id]).toContain(pick('software_architect').id);
    expect(dag.dependencies[pick('frontend_developer').id]).toContain(pick('software_architect').id);
  });
});

describe('Fase 36 · plan compartido: firma, inyección y propuesta', () => {
  it('designa firmante API, dueño único del artefacto y dependencias', () => {
    const plan = buildSharedRunPlan({ runId: 'r36', objective: 'Tareas', members: teamMembers() });
    expect(plan.frozenContract?.status).toBe('pendiente');
    expect(plan.frozenContract?.signerAgentId).toBe('api');
    expect(plan.frozenContract?.consumerAgentIds).toEqual(
      expect.arrayContaining(['be', 'fe', 'mob', 'int'])
    );
    expect(plan.frozenContract?.consumerAgentIds).not.toContain('designer');
    expect(plan.sharedFileOwners[CONTRACT_ARTIFACT_PATH]).toBe('api');
    const fe = plan.tasks.find((t) => t.agentId === 'fe')!;
    expect(fe.dependsOnAgentIds).toContain('api');
    expect(fe.dependsOnAgentIds).toContain('designer');
    expect(fe.proposalOnlyPaths).toContain(CONTRACT_ARTIFACT_PATH);
    const api = plan.tasks.find((t) => t.agentId === 'api')!;
    expect(api.ownedPaths).toContain(CONTRACT_ARTIFACT_PATH);
    // Prompt del firmante: exige el bloque; el del consumidor: no inventar.
    expect(formatSharedRunPlanForAgent(plan, 'api')).toContain('minato-contract');
    expect(formatSharedRunPlanForAgent(plan, 'api')).toContain('TÚ FIRMAS');
    expect(formatSharedRunPlanForAgent(plan, 'fe')).toContain('NO inventes endpoints/DTO/props');
  });

  it('congela solo el firmante, inyecta el artefacto y versiona la revalidación', () => {
    const plan = buildSharedRunPlan({ runId: 'r36', objective: 'Tareas', members: teamMembers() });
    // Otra capa no firma: propuesta.
    const denied = freezeSharedPlanContract(plan, {
      agentId: 'fe',
      content: JSON.stringify(VALID_CONTRACT),
    });
    expect(denied.ok).toBe(false);
    expect(plan.frozenContract?.status).toBe('pendiente');
    // El firmante congela v1.
    const frozen = freezeSharedPlanContract(plan, {
      agentId: 'api',
      content: JSON.stringify(VALID_CONTRACT),
    });
    expect(frozen.ok).toBe(true);
    expect(plan.frozenContract?.version).toBe(1);
    const fePrompt = formatSharedRunPlanForAgent(plan, 'fe');
    expect(fePrompt).toContain('versión 1');
    expect(fePrompt).toContain('"/api/tasks"');
    expect(fePrompt).toContain('Implementa EXACTO contra este contrato');
    // Propuesta de cambio: no sustituye la versión vigente.
    const changed = {
      ...VALID_CONTRACT,
      endpoints: [
        ...VALID_CONTRACT.endpoints,
        { method: 'DELETE', path: '/api/tasks/:id', responseDto: 'Task', errors: [{ status: 404, code: 'not_found' }] },
      ],
    };
    const proposal = proposeSharedPlanContractChange(plan, {
      agentId: 'be',
      agentName: 'Backend',
      content: JSON.stringify(changed),
    });
    expect(proposal.ok).toBe(true);
    expect(plan.frozenContract?.version).toBe(1);
    expect(plan.frozenContract?.pendingProposal?.byAgentId).toBe('be');
    expect(formatSharedRunPlanForAgent(plan, 'api')).toContain('esperando tu revalidación');
    // Revalidación del firmante: v2 y propuesta resuelta.
    const refrozen = freezeSharedPlanContract(plan, {
      agentId: 'api',
      content: JSON.stringify(changed),
    });
    expect(refrozen.ok).toBe(true);
    expect(plan.frozenContract?.version).toBe(2);
    expect(plan.frozenContract?.pendingProposal).toBeUndefined();
    // Re-firmar lo mismo no infla la versión.
    freezeSharedPlanContract(plan, { agentId: 'api', content: JSON.stringify(changed) });
    expect(plan.frozenContract?.version).toBe(2);
  });

  it('sin Arquitecto/API queda sin_firmante declarado y nadie escribe el artefacto', () => {
    const plan = buildSharedRunPlan({
      runId: 'r36',
      objective: 'Tareas',
      members: [
        member({ agentId: 'be', specializedRole: 'backend_developer' }),
        member({ agentId: 'fe', specializedRole: 'frontend_developer' }),
      ],
    });
    expect(plan.frozenContract?.status).toBe('sin_firmante');
    expect(plan.planReviewIssues?.some((i) => i.kind === 'contrato_sin_firmante')).toBe(true);
    expect(formatSharedRunPlanForAgent(plan, 'fe')).toContain('SIN FIRMANTE');
    const decision = checkFileOwnership(plan, 'fe', CONTRACT_ARTIFACT_PATH);
    expect(decision.allowed).toBe(false);
  });

  it('la guarda de propiedad manda el artefacto a propuesta para no firmantes', () => {
    const plan = buildSharedRunPlan({ runId: 'r36', objective: 'Tareas', members: teamMembers() });
    const consumer = checkFileOwnership(plan, 'be', CONTRACT_ARTIFACT_PATH);
    expect(consumer.allowed).toBe(true);
    expect(consumer.viaProposal).toBe(true);
    expect(consumer.ownerAgentId).toBe('api');
    const signer = checkFileOwnership(plan, 'api', CONTRACT_ARTIFACT_PATH);
    expect(signer.allowed).toBe(true);
    expect(signer.viaProposal).toBeUndefined();
  });

  it('reintento estricto: el firmante sin bloque válido recibe el error exacto', () => {
    const plan = buildSharedRunPlan({ runId: 'r36', objective: 'Tareas', members: teamMembers() });
    expect(frozenContractOutputErrors(plan, 'api', 'ya terminé')).toHaveLength(1);
    expect(frozenContractOutputErrors(plan, 'api', 'ya terminé')[0]).toContain('minato-contract');
    expect(
      frozenContractOutputErrors(plan, 'api', '```minato-contract\n{"version":1}\n```')[0]
    ).toContain('rechazado');
    expect(
      frozenContractOutputErrors(
        plan,
        'api',
        `\`\`\`minato-contract\n${JSON.stringify(VALID_CONTRACT)}\n\`\`\``
      )
    ).toEqual([]);
    // Los consumidores no firman: sin error de contrato para ellos.
    expect(frozenContractOutputErrors(plan, 'fe', 'listo')).toEqual([]);
    // Ya congelado: el firmante no debe re-firmar en cada ronda.
    freezeSharedPlanContract(plan, { agentId: 'api', content: JSON.stringify(VALID_CONTRACT) });
    expect(frozenContractOutputErrors(plan, 'api', 'ronda 2 sin bloque')).toEqual([]);
  });

  it('captura de salida: firma del firmante, propuesta de otra capa, rechazo inválido', () => {
    const plan = buildSharedRunPlan({ runId: 'r36', objective: 'Tareas', members: teamMembers() });
    const block = `\`\`\`minato-contract\n${JSON.stringify(VALID_CONTRACT)}\n\`\`\``;
    const signed = captureFrozenContractFromOutput(plan, {
      agentId: 'api',
      agentName: 'API',
      output: block,
    });
    expect(signed.action).toBe('congelado');
    expect(plan.frozenContract?.status).toBe('congelado');
    const proposed = captureFrozenContractFromOutput(plan, {
      agentId: 'fe',
      agentName: 'Frontend',
      output: block,
    });
    expect(proposed.action).toBe('propuesta');
    expect(plan.frozenContract?.pendingProposal?.byAgentId).toBe('fe');
    const invalid = captureFrozenContractFromOutput(plan, {
      agentId: 'api',
      agentName: 'API',
      output: '```minato-contract\n{"version":1,"endpoints":[]}\n```',
    });
    expect(invalid.action).toBe('invalido');
    expect(plan.frozenContract?.version).toBe(1);
  });
});

describe('Fase 36 · guarda de escritura del artefacto (flujo real)', () => {
  function harness() {
    const studioData = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase36-data-'));
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase36-ws-'));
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
      ) => {
        touched: string[];
        logs: Array<{ tool: string; status: string; summary: string }>;
      };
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

  it('consumidor propone, firmante inválido se bloquea y válido congela en disco y plan', () => {
    const { wsDir, orchestrator, restore } = harness();
    try {
      const agents = createInitialEngineeringAgents();
      const backend = agents.find((a) => a.specializedRole === 'backend_developer')!;
      const api = agents.find((a) => a.specializedRole === 'api_developer')!;
      const frontend = agents.find(
        (a) => a.specializedRole === 'frontend_developer' && a.role === 'developer'
      )!;
      const plan = buildSharedRunPlan({
        runId: 'run-36',
        objective: 'Tareas',
        members: [
          member({ agentId: api.id, agentName: api.name, specializedRole: 'api_developer', ownedPathPatterns: ownerPatternsForRole('api_developer') }),
          member({ agentId: backend.id, agentName: backend.name, specializedRole: 'backend_developer', ownedPathPatterns: ownerPatternsForRole('backend_developer') }),
          member({ agentId: frontend.id, agentName: frontend.name, specializedRole: 'frontend_developer', ownedPathPatterns: ['src/**'] }),
        ],
      });
      const pm = new StagedPatchManager({ rootPath: wsDir });
      const opts = { incrementalMode: false, instruction: 'Tareas', sharedPlan: plan };

      // Backend intenta escribir el contrato: propuesta, no disco.
      const proposed = orchestrator.applyWorkspaceActionsForAgent(
        backend,
        actions([
          { path: CONTRACT_ARTIFACT_PATH, action: 'create', content: JSON.stringify(VALID_CONTRACT) },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-be',
        opts
      );
      expect(proposed.touched).not.toContain(CONTRACT_ARTIFACT_PATH);
      expect(fs.existsSync(path.join(wsDir, CONTRACT_ARTIFACT_PATH))).toBe(false);
      expect(plan.frozenContract?.pendingProposal?.byAgentId).toBe(backend.id);
      expect(plan.frozenContract?.status).toBe('pendiente');

      // El firmante con contrato inválido: bloqueado con error exacto.
      const invalid = orchestrator.applyWorkspaceActionsForAgent(
        api,
        actions([
          { path: CONTRACT_ARTIFACT_PATH, action: 'create', content: '{"version":1,"endpoints":[]}' },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-api',
        opts
      );
      expect(invalid.touched).not.toContain(CONTRACT_ARTIFACT_PATH);
      expect(invalid.logs.some((l) => l.tool === 'frozen_contract_guard' && l.status === 'blocked')).toBe(true);
      expect(fs.existsSync(path.join(wsDir, CONTRACT_ARTIFACT_PATH))).toBe(false);
      expect(plan.frozenContract?.status).toBe('pendiente');

      // El firmante válido escribe y congela; la propuesta de Backend no
      // se fusiona sola en el artefacto.
      const signed = orchestrator.applyWorkspaceActionsForAgent(
        api,
        actions([
          { path: CONTRACT_ARTIFACT_PATH, action: 'create', content: JSON.stringify(VALID_CONTRACT) },
        ]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-api-2',
        opts
      );
      expect(signed.touched).toContain(CONTRACT_ARTIFACT_PATH);
      const onDisk = fs.readFileSync(path.join(wsDir, CONTRACT_ARTIFACT_PATH), 'utf8');
      expect(parseFrozenContract(onDisk).ok).toBe(true);
      expect(plan.frozenContract?.status).toBe('congelado');
      expect(plan.frozenContract?.version).toBe(1);
      expect(plan.frozenContract?.content).toBe(onDisk);

      // Borrar el contrato está bloqueado para cualquiera.
      const deleted = orchestrator.applyWorkspaceActionsForAgent(
        frontend,
        actions([{ path: CONTRACT_ARTIFACT_PATH, action: 'delete', content: '' }]),
        wsDir,
        true,
        undefined,
        'local',
        pm,
        'task-fe',
        opts
      );
      expect(deleted.logs.some((l) => l.tool === 'frozen_contract_guard')).toBe(true);
      expect(fs.existsSync(path.join(wsDir, CONTRACT_ARTIFACT_PATH))).toBe(true);
    } finally {
      restore();
    }
  });

  it('cableado real en la corrida: captura, reintento estricto y no-fusión', () => {
    const runStream = fs.readFileSync(
      path.join(process.cwd(), 'server/orchestrator/globalOrchestratorRunStream.ts'),
      'utf8'
    );
    expect(runStream).toContain('captureFrozenContractFromOutput');
    expect(runStream).toContain('frozenContractOutputErrors');
    expect(runStream).toContain('frozen_contract_signed');
    expect(runStream).toContain('work.path === CONTRACT_ARTIFACT_PATH');
  });
});
