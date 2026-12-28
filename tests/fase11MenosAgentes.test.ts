import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentBudgetManager } from '../server/autonomous/agentBudgetManager.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import {
  agentClusterKey,
  evaluateMidRunAdaptation,
  parseExplicitAgentCountRequest,
  selectAutonomousTeam,
} from '../server/orchestrator/autonomousDirector.ts';
import { planUniversalRouting } from '../server/orchestrator/intelligentRoutingCoordinator.ts';
import type { AgentProfile, GlobalAgentExecution } from '../server/types.ts';

const allAgents = createInitialEngineeringAgents();

function select(instruction: string, options: Record<string, unknown> = {}) {
  return selectAutonomousTeam({
    allAgents,
    instruction,
    allowWorkspaceWrite: true,
    coordinationMode: 'auto',
    selectionScope: 'catalog',
    ...options,
  } as Parameters<typeof selectAutonomousTeam>[0]);
}

function roles(selection: ReturnType<typeof select>): string[] {
  return selection.selectedAgents.map((a) => a.specializedRole || a.role);
}

function clusters(selection: ReturnType<typeof select>): string[] {
  return selection.selectedAgents.map((a) => agentClusterKey(a));
}

function expectNoAutomaticDuplicates(selection: ReturnType<typeof select>): void {
  const selectedRoles = roles(selection);
  const hasFullstack = selectedRoles.includes('fullstack_developer');
  const hasLayerSpecialist = selectedRoles.some((r) =>
    ['backend_developer', 'frontend_developer', 'api_developer', 'database_engineer'].includes(r)
  );
  expect(hasFullstack && hasLayerSpecialist).toBe(false);
  const architecture = selection.selectedAgents.filter(
    (a) => agentClusterKey(a) === 'architecture'
  );
  expect(architecture.length).toBeLessThanOrEqual(1);
  const quality = selection.selectedAgents.filter((a) => agentClusterKey(a) === 'quality');
  expect(quality.length).toBeLessThanOrEqual(1);
}

describe('Fase 11 — menos agentes, sin pisos', () => {
  it('TaskFlow: crear dos middlewares recluta 1–2 agentes con constructor backend', () => {
    const selection = select(
      'Crea backend/src/middlewares/auth.ts y validation.ts con los exports que importa backend/src/routes/tasks.ts; no toques otros archivos',
      {
        incrementalMode: true,
        incrementalScope: 'multi_file',
        affectedFiles: [
          'backend/src/middlewares/auth.ts',
          'backend/src/middlewares/validation.ts',
          'backend/src/routes/tasks.ts',
        ],
        hasExistingProject: true,
      }
    );
    expect(selection.selectedAgents.length).toBeGreaterThanOrEqual(1);
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(2);
    expect(roles(selection)).toContain('backend_developer');
    expectNoAutomaticDuplicates(selection);
  });

  it('reparación de un archivo recluta exactamente 1', () => {
    const selection = select('Corrige el redondeo en src/utils/price.ts', {
      incrementalMode: true,
      incrementalScope: 'single_file',
      affectedFiles: ['src/utils/price.ts'],
      hasExistingProject: true,
    });
    expect(selection.selectedAgents).toHaveLength(1);
  });

  it('mencionar login y dashboard en un arreglo no lo vuelve fullstack', () => {
    const selection = select('Corrige el login y el dashboard en src/App.tsx', {
      incrementalMode: true,
      incrementalScope: 'single_file',
      affectedFiles: ['src/App.tsx'],
      hasExistingProject: true,
    });
    expect(selection.analysis.requestKind).toBe('bugfix_build');
    expect(selection.selectedAgents).toHaveLength(1);
  });

  it('landing responsive recluta 2–3 sin backend, BD ni auditores', () => {
    const selection = select('Crea una landing page responsive para una cafetería');
    expect(selection.selectedAgents.length).toBeGreaterThanOrEqual(2);
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(3);
    expect(roles(selection)).toContain('frontend_developer');
    expect(clusters(selection)).not.toContain('backend_api');
    expect(clusters(selection)).not.toContain('database');
    expect(clusters(selection)).not.toContain('security');
    expectNoAutomaticDuplicates(selection);
  });

  it('fullstack con login recluta 4–5, uno por capa más verificador', () => {
    const selection = select('Crea una app fullstack con React, Express, SQLite y login');
    expect(selection.selectedAgents.length).toBeGreaterThanOrEqual(4);
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(5);
    expect(clusters(selection)).toContain('frontend_design');
    expect(clusters(selection)).toContain('backend_api');
    expect(clusters(selection)).toContain('database');
    expect(clusters(selection)).toContain('quality');
    expectNoAutomaticDuplicates(selection);
  });

  it('auditoría OWASP recluta 2–4 y mencionar auth en reparación no recluta auditores', () => {
    const audit = select('Audita la seguridad OWASP de estas rutas Express', {
      allowWorkspaceWrite: false,
    });
    expect(audit.analysis.requestKind).toBe('security_audit');
    expect(audit.selectedAgents.length).toBeGreaterThanOrEqual(2);
    expect(audit.selectedAgents.length).toBeLessThanOrEqual(4);
    expect(clusters(audit)).toContain('security');
    expectNoAutomaticDuplicates(audit);

    const repair = select('Corrige el auth en backend/src/middlewares/auth.ts', {
      incrementalMode: true,
      incrementalScope: 'single_file',
      affectedFiles: ['backend/src/middlewares/auth.ts'],
      hasExistingProject: true,
    });
    expect(repair.selectedAgents).toHaveLength(1);
    expect(clusters(repair)).not.toContain('security');
  });

  it('escena 3D recluta 3–4 con frontend, dirección visual y verificador/rendimiento', () => {
    const selection = select('Crea una escena 3D interactiva con Three.js');
    expect(selection.selectedAgents.length).toBeGreaterThanOrEqual(3);
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(4);
    expect(roles(selection)).toContain('frontend_developer');
    expect(
      selection.selectedAgents.some(
        (a) => a.id === 'agent-designer' || a.specializedRole === 'creative'
      )
    ).toBe(true);
    expect(clusters(selection)).toContain('quality');
    expectNoAutomaticDuplicates(selection);
  });

  it('enterprise amplio recluta 6–8 sin equipo completo', () => {
    const selection = select(
      'Crea una plataforma empresarial multi-tenant con microservicios, observabilidad, CI/CD y E2E'
    );
    expect(selection.analysis.requestKind).toBe('enterprise_platform');
    expect(selection.selectedAgents.length).toBeGreaterThanOrEqual(6);
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(8);
    expect(clusters(selection)).toContain('architecture');
    expect(clusters(selection)).toContain('backend_api');
    expect(clusters(selection)).toContain('devops');
    expect(clusters(selection)).toContain('observability');
    expectNoAutomaticDuplicates(selection);
  });

  it('número exacto, todos y negación se respetan', () => {
    const ten = select('Crea una app fullstack con React y Express usando 10 agentes');
    expect(ten.selectedAgents).toHaveLength(10);

    const all = select('Crea una app usando todos los agentes');
    expect(all.selectedAgents).toHaveLength(allAgents.filter((a) => a.enabled).length);

    const negated = select('Crea una landing page, no actives los 40 agentes');
    expect(negated.selectedAgents.length).toBeLessThanOrEqual(3);

    const maxThree = select(
      'Crea una app fullstack con React, Express, SQLite y login, máximo 3 agentes'
    );
    expect(maxThree.selectedAgents).toHaveLength(3);

    expect(parseExplicitAgentCountRequest('no actives los 40 agentes').all).toBe(false);
    expect(parseExplicitAgentCountRequest('usa 10 agentes').exact).toBe(10);
    expect(parseExplicitAgentCountRequest('máximo 3 agentes').max).toBe(3);
  });

  it('personalizado fuerte entra dentro del techo reemplazando a su equivalente', () => {
    const backend = allAgents.find((a) => a.id === 'agent-backend-dev')!;
    const custom: AgentProfile = {
      ...backend,
      id: 'agent-custom-zorblax',
      name: 'Especialista Zorblax',
      specialty: 'Backend zorblax quimera',
      description: 'Especialista zorblax quimera para servicios backend',
      systemInstructions: 'Resuelve servicios zorblax quimera con validación estricta.',
    };
    const selection = selectAutonomousTeam({
      allAgents: [...allAgents, custom],
      instruction:
        'Crea una app fullstack con React, Express, SQLite, login y servicios zorblax quimera',
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'catalog',
    });
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(5);
    expect(selection.selectedAgents.map((a) => a.id)).toContain('agent-custom-zorblax');
    expect(
      selection.selectedAgents.filter((a) => agentClusterKey(a) === 'backend_api')
    ).toHaveLength(1);
  });

  it('personalizado nombrado explícitamente entra', () => {
    const backend = allAgents.find((a) => a.id === 'agent-backend-dev')!;
    const custom: AgentProfile = {
      ...backend,
      id: 'agent-custom-zorblax',
      name: 'Especialista Zorblax',
      specialty: 'Backend zorblax',
      systemInstructions: 'Resuelve backend zorblax.',
    };
    const selection = selectAutonomousTeam({
      allAgents: [...allAgents, custom],
      instruction: 'Crea una landing page para una cafetería y usa a Especialista Zorblax',
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'catalog',
    });
    expect(selection.selectedAgents.map((a) => a.id)).toContain('agent-custom-zorblax');
    expect(selection.selectedAgents.length).toBeLessThanOrEqual(4);
  });

  it('selección manual respeta exactamente el pool pedido', () => {
    const pool = allAgents.slice(0, 4);
    const selection = selectAutonomousTeam({
      allAgents,
      instruction: 'Crea una app fullstack con React y Express',
      allowWorkspaceWrite: true,
      coordinationMode: 'manual',
      selectionScope: 'selected',
      explicitPool: pool,
    });
    expect(selection.selectedAgents.map((a) => a.id)).toEqual(pool.map((a) => a.id));
  });

  it('ECONOMY recorta conservando capas distintas y menos que QUALITY', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase11-'));
    try {
      const budgets = new AgentBudgetManager({ dataDir: tmpDir });
      const instruction =
        'Construye plataforma full-stack enterprise con frontend React, backend API, base de datos SQL, seguridad OWASP y testing E2E.';
      budgets.setMode('user-eco', 'ECONOMY', undefined, 'proj-eco');
      const eco = planUniversalRouting({
        ownerUid: 'user-eco',
        projectId: 'proj-eco',
        instruction,
        allAgents,
        allowWorkspaceWrite: true,
        coordinationMode: 'auto',
        budgetManager: budgets,
      });
      budgets.setMode('user-qual', 'QUALITY', undefined, 'proj-qual');
      const qual = planUniversalRouting({
        ownerUid: 'user-qual',
        projectId: 'proj-qual',
        instruction,
        allAgents,
        allowWorkspaceWrite: true,
        coordinationMode: 'auto',
        budgetManager: budgets,
      });
      expect(eco.ok).toBe(true);
      expect(qual.ok).toBe(true);
      expect(eco.selection.selectedAgents.length).toBeLessThan(
        qual.selection.selectedAgents.length
      );
      const ecoClusters = eco.selection.selectedAgents.map((a) => agentClusterKey(a));
      expect(new Set(ecoClusters).size).toBe(ecoClusters.length);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('adaptación: evidencia real recluta máximo 1 por ola y respeta techo de corrida', () => {
    const devExec: GlobalAgentExecution = {
      agentId: 'agent-developer',
      agentName: 'Programador',
      role: 'developer',
      specialty: 'Fullstack',
      providerName: 'test',
      modelId: 'test',
      status: 'completed',
      task: 'Implementar',
      round: 1,
      waveIndex: 0,
      progress: 100,
      output: 'Syntax error: no compila. Vulnerabilidad crítica XSS. Las pruebas fallaron.',
      toolLogs: [
        {
          id: 'log-1',
          timestamp: new Date().toISOString(),
          agentId: 'agent-developer',
          agentName: 'Programador',
          tool: 'build_check',
          status: 'error',
          summary: 'TypeScript error TS2304',
        },
      ],
    };
    const adaptation = evaluateMidRunAdaptation({
      allAgents,
      activeAgentIds: new Set(['agent-developer']),
      completedExecutions: [devExec],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: true,
      contradictions: [],
      allowWorkspaceWrite: true,
      alreadyRecruitedCount: 0,
      maxRecruitmentsThisRun: 2,
    });
    expect(adaptation.recruit).toHaveLength(1);
    expect(adaptation.recruit[0].agent.id).toBe('agent-build-fixer');

    const exhausted = evaluateMidRunAdaptation({
      allAgents,
      activeAgentIds: new Set(['agent-developer']),
      completedExecutions: [devExec],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 1,
      hadAuditorErrors: true,
      contradictions: [],
      allowWorkspaceWrite: true,
      alreadyRecruitedCount: 2,
      maxRecruitmentsThisRun: 2,
    });
    expect(exhausted.recruit).toHaveLength(0);
  });

  it('adaptación: mencionar "error" no recluta y mismo clúster pendiente bloquea otro', () => {
    const mentionOnly: GlobalAgentExecution = {
      agentId: 'agent-developer',
      agentName: 'Programador',
      role: 'developer',
      specialty: 'Fullstack',
      providerName: 'test',
      modelId: 'test',
      status: 'completed',
      task: 'Implementar',
      round: 1,
      waveIndex: 0,
      progress: 100,
      output: 'Manejo de error implementado y mensajes de error claros para el usuario.',
      toolLogs: [],
    };
    const noRecruit = evaluateMidRunAdaptation({
      allAgents,
      activeAgentIds: new Set(['agent-developer']),
      completedExecutions: [mentionOnly],
      pendingAgents: [],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: true,
    });
    expect(noRecruit.recruit).toHaveLength(0);

    const securityExec: GlobalAgentExecution = {
      ...mentionOnly,
      output: 'Vulnerabilidad crítica XSS confirmada en el formulario.',
    };
    const appsec = allAgents.find((a) => a.id === 'agent-appsec-auditor')!;
    const blockedByCluster = evaluateMidRunAdaptation({
      allAgents,
      activeAgentIds: new Set(['agent-developer']),
      completedExecutions: [securityExec],
      pendingAgents: [appsec],
      liveNotes: [],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: true,
    });
    expect(blockedByCluster.recruit).toHaveLength(0);
  });

  it('adaptación por nota en vivo: máximo 1 por corrida salvo ampliación explícita', () => {
    const devExec: GlobalAgentExecution = {
      agentId: 'agent-developer',
      agentName: 'Programador',
      role: 'developer',
      specialty: 'Fullstack',
      providerName: 'test',
      modelId: 'test',
      status: 'completed',
      task: 'Implementar endpoints',
      round: 1,
      waveIndex: 0,
      progress: 100,
      output: 'Implementado.',
      toolLogs: [],
    };
    const base = {
      allAgents,
      activeAgentIds: new Set(['agent-developer']),
      completedExecutions: [devExec],
      pendingAgents: [],
      liveNotes: [
        {
          id: 'note-1',
          role: 'user' as const,
          content: 'Por favor agrega validación de seguridad OWASP y auditoría de secretos',
          createdAt: new Date().toISOString(),
        },
      ],
      roundNumber: 1,
      currentWaveIndex: 0,
      hadAuditorErrors: false,
      contradictions: [],
      allowWorkspaceWrite: false,
    };
    const first = evaluateMidRunAdaptation({ ...base, liveNoteRecruitedCount: 0 });
    expect(first.recruit).toHaveLength(1);
    expect(first.recruit[0].source).toBe('live_note');

    const second = evaluateMidRunAdaptation({ ...base, liveNoteRecruitedCount: 1 });
    expect(second.recruit).toHaveLength(0);

    const expanded = evaluateMidRunAdaptation({
      ...base,
      liveNoteRecruitedCount: 1,
      explicitScopeExpansion: true,
    });
    expect(expanded.recruit).toHaveLength(1);
  });
});
