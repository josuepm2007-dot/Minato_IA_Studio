import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentBudgetManager } from '../server/autonomous/agentBudgetManager.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { UploadAnalyzerStore } from '../server/fileAnalyzer.ts';
import { GlobalOrchestrator } from '../server/orchestrator.ts';
import {
  assignCentralizedFileOwnership,
  selectAutonomousTeam,
} from '../server/orchestrator/autonomousDirector.ts';
import {
  applyCodeQualityFloor,
  buildHonestSynthesisHeader,
  buildSharedRunPlan,
  canCertifyDelivery,
  checkFileOwnership,
  evaluateCompletionEvidence,
  formatSharedRunPlanForAgent,
  recordOwnershipBlock,
  sha256OfContent,
  updateSharedPlanTask,
} from '../server/orchestrator/sharedRunPlan.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AutonomousTeamMemberPlan } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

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
  };
}

const backend = member({
  agentId: 'be',
  agentName: 'Backend',
  specializedRole: 'backend_developer',
  ownedPathPatterns: ['backend/**', 'server/**'],
});
const frontend = member({
  agentId: 'fe',
  agentName: 'Frontend',
  specializedRole: 'frontend_developer',
  ownedPathPatterns: ['frontend/**', 'src/**', 'index.html'],
  dependsOnAgentIds: ['be'],
});

describe('Fase 14 · Chat Global — plan compartido y propiedad', () => {
  it('crea el plan antes de escribir con contratos, dueños y estado pendiente', () => {
    const plan = buildSharedRunPlan({
      runId: 'run-1',
      objective: 'App fullstack',
      members: [backend, frontend],
    });
    expect(plan.tasks).toHaveLength(2);
    expect(plan.tasks.every((t) => t.status === 'pendiente')).toBe(true);
    expect(plan.tasks.find((t) => t.agentId === 'be')?.ownedPaths).toContain('backend/**');
    expect(plan.contracts.some((c) => c.fromAgentId === 'be' && c.toAgentId === 'fe')).toBe(true);
    // package.json con un solo dueño
    expect(plan.sharedFileOwners['package.json']).toBeDefined();
    const owners = new Set(Object.values(plan.sharedFileOwners));
    expect(owners.size).toBeGreaterThan(0);
  });

  it('cada agente recibe el plan completo, con lo suyo y lo ajeno', () => {
    const plan = buildSharedRunPlan({
      runId: 'run-1',
      objective: 'App fullstack',
      members: [backend, frontend],
    });
    const text = formatSharedRunPlanForAgent(plan, 'fe');
    expect(text).toContain('PLAN COMPARTIDO');
    expect(text).toContain('backend/**');
    expect(text).toContain('frontend/**');
    expect(text).toContain('← TÚ');
    expect(text).toContain('CONTRATOS ENTRE AGENTES');
    expect(text).not.toContain('…');
  });

  it('bloquea escribir en archivo ajeno, incluida backend/**, y lo registra', () => {
    const plan = buildSharedRunPlan({
      runId: 'run-1',
      objective: 'App',
      members: [backend, frontend],
    });
    const decision = checkFileOwnership(plan, 'fe', 'backend/src/index.ts');
    expect(decision.allowed).toBe(false);
    expect(decision.ownerName).toBe('Backend');
    recordOwnershipBlock(plan, {
      agentId: 'fe',
      agentName: 'Frontend',
      path: 'backend/src/index.ts',
      ownerName: decision.ownerName,
      reason: decision.reason || '',
    });
    expect(plan.ownershipBlocks).toHaveLength(1);
    expect(plan.tasks.find((t) => t.agentId === 'fe')?.evidence.join(' ')).toContain(
      'bloqueado por propiedad'
    );
    // El dueño sí puede; el compartido: dueño directo, resto solo propuesta.
    expect(checkFileOwnership(plan, 'be', 'backend/src/index.ts').allowed).toBe(true);
    const pkgOwner = plan.sharedFileOwners['package.json'];
    const other = pkgOwner === 'be' ? 'fe' : 'be';
    const proposal = checkFileOwnership(plan, other, 'package.json');
    expect(proposal.allowed).toBe(true);
    expect(proposal.viaProposal).toBe(true);
    expect(proposal.ownerAgentId).toBe(pkgOwner);
    const direct = checkFileOwnership(plan, pkgOwner, 'package.json');
    expect(direct.allowed).toBe(true);
    expect(direct.viaProposal).toBeFalsy();
  });

  it('los patrones de dominio cubren backend/** y frontend/**', () => {
    const agents = createInitialEngineeringAgents();
    const be = agents.find((a) => a.specializedRole === 'backend_developer')!;
    const fe = agents.find((a) => a.specializedRole === 'frontend_developer')!;
    const plans = assignCentralizedFileOwnership(
      [
        member({ agentId: be.id, agentName: be.name, specializedRole: 'backend_developer' }),
        member({ agentId: fe.id, agentName: fe.name, specializedRole: 'frontend_developer' }),
      ],
      [be, fe],
      { allowWorkspaceWrite: true }
    );
    expect(plans.find((p) => p.agentId === be.id)?.ownedPathPatterns).toContain('backend/**');
    expect(plans.find((p) => p.agentId === fe.id)?.ownedPathPatterns).toContain('frontend/**');
  });

  it('el plan se actualiza con avance y evidencia', () => {
    const plan = buildSharedRunPlan({ runId: 'r', objective: 'x', members: [backend, frontend] });
    updateSharedPlanTask(plan, 'be', { status: 'en_curso' });
    updateSharedPlanTask(plan, 'be', {
      status: 'completada',
      evidence: 'Archivo escrito: backend/src/index.ts',
    });
    const task = plan.tasks.find((t) => t.agentId === 'be')!;
    expect(task.status).toBe('completada');
    expect(task.evidence).toHaveLength(1);
  });
});

describe('Fase 14 — completado con evidencia y síntesis honesta', () => {
  it('escritor sin archivos ni solo-análisis no se marca completado', () => {
    const v = evaluateCompletionEvidence({
      canWrite: true,
      writeExpected: true,
      touchedFiles: [],
      blockedWrites: ['backend/src/index.ts'],
      analysisOnlyDeclared: false,
      output: 'Ya quedó todo listo y funcionando.',
    });
    expect(v.evidenced).toBe(false);
    expect(v.status).toBe('blocked');
  });

  it('con archivos escritos y hash sí, y la evidencia lo dice', () => {
    const v = evaluateCompletionEvidence({
      canWrite: true,
      writeExpected: true,
      touchedFiles: ['backend/src/index.ts'],
      writtenHashes: { 'backend/src/index.ts': sha256OfContent('x') },
      blockedWrites: [],
      analysisOnlyDeclared: false,
      output: 'Hecho',
    });
    expect(v.evidenced).toBe(true);
    expect(v.evidence.join(' ')).toContain('sha256');
  });

  it('validación fallida impide completado aunque haya escrito', () => {
    const v = evaluateCompletionEvidence({
      canWrite: true,
      writeExpected: true,
      touchedFiles: ['src/App.tsx'],
      blockedWrites: [],
      validation: { ran: true, ok: false },
      analysisOnlyDeclared: false,
      output: 'Hecho',
    });
    expect(v.evidenced).toBe(false);
  });

  it('solo-análisis declarado completa sin escribir', () => {
    const v = evaluateCompletionEvidence({
      canWrite: false,
      writeExpected: false,
      touchedFiles: [],
      blockedWrites: [],
      analysisOnlyDeclared: true,
      output: 'Análisis…',
    });
    expect(v.evidenced).toBe(true);
  });

  it('síntesis con entrega bloqueada lo pone arriba y no certifica', () => {
    const header = buildHonestSynthesisHeader({
      blockedWrites: ['package.json'],
      validation: { ran: true, ok: false },
      certified: true,
      verifiedFacts: ['Archivo escrito: src/App.tsx'],
      agentClaims: ['Backend: estado blocked'],
    });
    expect(header.startsWith('⛔ ENTREGA BLOQUEADA')).toBe(true);
    expect(header).toContain('Hechos verificados');
    expect(header).toContain('Afirmaciones de agentes');
    expect(
      canCertifyDelivery({ blockedWrites: ['package.json'], validation: { ran: true, ok: true } })
    ).toBe(false);
    expect(
      canCertifyDelivery({ blockedWrites: [], validation: { ran: false, ok: null, pending: true } })
    ).toBe(false);
    expect(
      canCertifyDelivery({ blockedWrites: [], validation: { ran: true, ok: true } })
    ).toBe(true);
  });
});

describe('Fase 14 — guardas anti-bucle cableadas y UNLIMITED', () => {
  it('la guarda se activa con pasos reales sin progreso de una corrida simulada', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fase14-budget-'));
    try {
      const mgr = new AgentBudgetManager({ dataDir: dir });
      const identity = { ownerUid: 'u1', executionId: 'run-loop', runId: 'run-loop' };
      let last: ReturnType<typeof mgr.checkExecutionGuard> = { allowed: true };
      for (let i = 0; i < 8 && last.allowed; i++) {
        last = mgr.checkExecutionGuard({
          identity,
          callSignature: `agent-step:be:r1:${i}`,
          outputSignature: 'misma-salida',
          progressMade: false,
          modeOverride: 'BALANCED',
        });
      }
      expect(last.allowed).toBe(false);
      if (!last.allowed) expect(last.reason).toMatch(/progreso|repetitivo/i);
      // Y la siguiente llamada de agente queda detenida con el mismo motivo.
      const next = mgr.checkExecutionGuard({
        identity,
        callSignature: 'agent-call:fe:r1',
        modeOverride: 'BALANCED',
      });
      expect(next.allowed).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('UNLIMITED sigue sin tope de tokens aunque haya consumo enorme', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fase14-unlimited-'));
    try {
      const mgr = new AgentBudgetManager({ dataDir: dir });
      const identity = { ownerUid: 'u1', executionId: 'run-unlim', runId: 'run-unlim' };
      mgr.settleUsage({
        identity,
        estimatedInputTokens: 5_000_000,
        estimatedOutputTokens: 5_000_000,
        progressProduced: true,
        modeOverride: 'UNLIMITED',
      });
      const guard = mgr.checkExecutionGuard({
        identity,
        callSignature: 'agent-call:be:r2',
        outputSignature: 'avance',
        progressMade: true,
        modeOverride: 'UNLIMITED',
      });
      expect(guard.allowed).toBe(true);
      const limits = mgr.getEffectiveLimits('u1', undefined, 'UNLIMITED');
      expect(limits.unlimitedTokens).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Fase 14 — piso de calidad y reclutamiento intacto', () => {
  it('la diversidad no empuja un modelo sin capacidad code en tarea de código', () => {
    const weakDiverse = {
      providerName: 'Otro',
      modelId: 'chat-mini',
      score: 90,
      capabilities: ['chat'],
      reasons: [],
    };
    const strongRepeat = {
      providerName: 'Bueno',
      modelId: 'coder-70b',
      score: 80,
      capabilities: ['chat', 'code'],
      reasons: [],
    };
    const res = applyCodeQualityFloor({
      scored: [weakDiverse, strongRepeat],
      requiredCapabilities: ['code', 'chat'],
      usedProviders: new Map([['Bueno', 1]]),
    });
    expect(res.floorApplied).toBe(true);
    expect(res.chosen?.modelId).toBe('coder-70b');
    expect(res.reason).toContain('piso de calidad');
  });

  it('diversidad entre modelos aptos se respeta', () => {
    const diverse = {
      providerName: 'Otro',
      modelId: 'coder-x',
      score: 90,
      capabilities: ['chat', 'code'],
      reasons: [],
    };
    const repeat = {
      providerName: 'Bueno',
      modelId: 'coder-70b',
      score: 88,
      capabilities: ['chat', 'code'],
      reasons: [],
    };
    const res = applyCodeQualityFloor({
      scored: [diverse, repeat],
      requiredCapabilities: ['code'],
      usedProviders: new Map([['Bueno', 1]]),
    });
    expect(res.floorApplied).toBe(false);
    expect(res.chosen?.modelId).toBe('coder-x');
  });

  it('reclutamiento Fase 11 intacto: tarea acotada recluta 1 agente', () => {
    const selection = selectAutonomousTeam({
      allAgents: createInitialEngineeringAgents(),
      instruction:
        'Crea backend/src/middlewares/auth.ts con los exports que importa backend/src/routes/tasks.ts; no toques otros archivos',
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'catalog',
      incrementalMode: true,
      incrementalScope: 'single_file',
      affectedFiles: ['backend/src/middlewares/auth.ts'],
    } as Parameters<typeof selectAutonomousTeam>[0]);
    expect(selection.selectedAgents).toHaveLength(1);
  });
});

describe('Fase 14 — diff antes de aplicar', () => {
  it('sin revisión no aplica; rechazo por archivo y borrado con confirmación separada', () => {
    const studioData = fs.mkdtempSync(path.join(os.tmpdir(), 'fase14-studio-'));
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fase14-ws-'));
    const prevData = process.env.MINATO_DATA_DIR;
    process.env.MINATO_DATA_DIR = studioData;
    try {
      fs.writeFileSync(path.join(wsDir, 'keep.txt'), 'original\n');
      fs.writeFileSync(path.join(wsDir, 'gone.txt'), 'borrar\n');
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
      );
      const output = [
        '```minato-actions',
        JSON.stringify({
          files: [
            { path: 'nuevo.txt', action: 'create', content: 'hola\n' },
            { path: 'keep.txt', action: 'modify', content: 'cambiado\n' },
            { path: 'gone.txt', action: 'delete', content: '' },
          ],
        }),
        '```',
      ].join('\n');
      studioStore.upsertGlobalSession({
        id: 'sess-fase14',
        title: 'Fase 14',
        projectPath: wsDir,
        runs: [
          {
            id: 'run-fase14',
            sessionId: 'sess-fase14',
            instruction: 'Aplica cambios',
            mode: 'parallel',
            coordinationMode: 'auto',
            allowWorkspaceWrite: false,
            maxRounds: 1,
            freeModeOnly: true,
            orchestratorProvider: 'Groq',
            orchestratorModel: 'x',
            status: 'completed',
            createdAt: new Date().toISOString(),
            finalSynthesis: 'Propuesta.',
            liveNotes: [],
            touchedFiles: [],
            rounds: [
              {
                roundNumber: 1,
                orchestratorPlan: 'Plan',
                contradictions: [],
                synthesis: '',
                executions: [
                  {
                    agentId: 'agent-developer',
                    agentName: 'Programador',
                    role: 'developer',
                    specialty: 'Frontend',
                    providerName: 'Groq',
                    modelId: 'x',
                    status: 'completed',
                    task: 'Implementar',
                    round: 1,
                    progress: 100,
                    output,
                  },
                ],
              },
            ],
          },
        ],
      } as Parameters<typeof studioStore.upsertGlobalSession>[0]);

      // Aplicar a ciegas: imposible.
      expect(() =>
        orchestrator.applyRunCodeToWorkspace({
          sessionId: 'sess-fase14',
          runId: 'run-fase14',
          projectPath: wsDir,
        })
      ).toThrow(/revisar el diff/);
      expect(fs.existsSync(path.join(wsDir, 'nuevo.txt'))).toBe(false);

      const preview = orchestrator.previewRunCodeToWorkspace({
        sessionId: 'sess-fase14',
        runId: 'run-fase14',
        projectPath: wsDir,
      });
      expect(preview.files.map((f) => f.path).sort()).toEqual([
        'gone.txt',
        'keep.txt',
        'nuevo.txt',
      ]);
      expect(preview.files.find((f) => f.path === 'keep.txt')?.diff).toContain('cambiado');

      // Acepta nuevo.txt, rechaza keep.txt, borrado sin confirmación separada.
      const byPath = new Map(preview.files.map((f) => [f.path, f]));
      const applied = orchestrator.applyRunCodeToWorkspace({
        sessionId: 'sess-fase14',
        runId: 'run-fase14',
        projectPath: wsDir,
        acceptedFiles: [
          { path: 'nuevo.txt', contentHash: byPath.get('nuevo.txt')!.contentHash },
          { path: 'gone.txt', contentHash: byPath.get('gone.txt')!.contentHash },
        ],
      });
      expect(applied.appliedFiles).toEqual(['nuevo.txt']);
      expect(fs.readFileSync(path.join(wsDir, 'keep.txt'), 'utf-8')).toBe('original\n');
      expect(fs.existsSync(path.join(wsDir, 'gone.txt'))).toBe(true);
      expect(
        applied.skippedFiles.some((f) => f.path === 'gone.txt' && /confirmación separada/.test(f.reason))
      ).toBe(true);
      expect(applied.skippedFiles.some((f) => f.path === 'keep.txt')).toBe(true);

      // Con confirmación separada el borrado sí aplica.
      const applied2 = orchestrator.applyRunCodeToWorkspace({
        sessionId: 'sess-fase14',
        runId: 'run-fase14',
        projectPath: wsDir,
        acceptedFiles: [
          {
            path: 'gone.txt',
            contentHash: byPath.get('gone.txt')!.contentHash,
            deleteConfirmed: true,
          },
        ],
      });
      expect(applied2.appliedFiles).toEqual(['gone.txt']);
      expect(fs.existsSync(path.join(wsDir, 'gone.txt'))).toBe(false);

      // Hash distinto al revisado: no aplica.
      const applied3 = orchestrator.applyRunCodeToWorkspace({
        sessionId: 'sess-fase14',
        runId: 'run-fase14',
        projectPath: wsDir,
        acceptedFiles: [{ path: 'keep.txt', contentHash: 'f'.repeat(64) }],
      });
      expect(applied3.appliedFiles).toEqual([]);
      expect(fs.readFileSync(path.join(wsDir, 'keep.txt'), 'utf-8')).toBe('original\n');
    } finally {
      if (prevData === undefined) delete process.env.MINATO_DATA_DIR;
      else process.env.MINATO_DATA_DIR = prevData;
      fs.rmSync(studioData, { recursive: true, force: true });
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  }, 60_000);
});
