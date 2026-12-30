// Fase 37 · Barrera de calidad y árbitro: QA/Testing/E2E/seguridad
// dependen de todos los escritores, seguridad junto a QA, hallazgo
// crítico → reparación un dueño → re-auditoría solo de lo afectado,
// sin eso no certifica; Supervisor árbitro en código al inicio y
// agente al cierre; orden dentro de la ola por ruta crítica.
import { describe, expect, it } from 'vitest';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import {
  buildMultiWaveExecutionDag,
  getBaseWaveTier,
} from '../server/orchestrator/autonomousDirector.ts';
import {
  arbitratePlanAtStart,
  buildQualityRepairPlan,
  compareByCriticalPath,
  criticalPathRank,
  detectCriticalQualityFindings,
  isBarrierWriter,
  qualityGateVerdict,
} from '../server/orchestrator/qualityBarrier.ts';
import type { GlobalAgentExecution } from '../server/types.ts';

const catalog = createInitialEngineeringAgents();
const bySpec = (spec: string) => {
  const agent = catalog.find((a) => a.specializedRole === spec);
  if (!agent) throw new Error(`sin agente ${spec}`);
  return agent;
};

const exec = (
  partial: Partial<GlobalAgentExecution>
): GlobalAgentExecution =>
  ({
    agentId: 'qa',
    agentName: 'QA Engineer',
    role: 'auditor',
    specializedRole: 'qa_engineer',
    specialty: 'qa',
    providerName: 'test',
    modelId: 'test',
    status: 'completed',
    task: 'auditar',
    round: 1,
    progress: 100,
    output: '',
    ...partial,
  }) as GlobalAgentExecution;

describe('Fase 37 · barrera de calidad y árbitro', () => {
  it('seguridad corre en la misma ola que QA, tras implementación', () => {
    expect(getBaseWaveTier(bySpec('qa_engineer'))).toBe(3);
    expect(getBaseWaveTier(bySpec('testing_specialist'))).toBe(3);
    expect(getBaseWaveTier(bySpec('appsec_auditor'))).toBe(3);
    expect(getBaseWaveTier(bySpec('secrets_auditor'))).toBe(3);
    expect(getBaseWaveTier(bySpec('accessibility_auditor'))).toBe(3);
    expect(getBaseWaveTier(bySpec('frontend_developer'))).toBe(2);
    expect(getBaseWaveTier(bySpec('agent_supervisor'))).toBe(5);
  });

  it('QA y seguridad dependen de TODOS los escritores, no de 4', () => {
    const writers = [
      'frontend_developer',
      'backend_developer',
      'database_engineer',
      'integration_specialist',
      'mobile_developer',
      'refactoring_specialist',
    ].map(bySpec);
    const qa = bySpec('qa_engineer');
    const appsec = bySpec('appsec_auditor');
    const dag = buildMultiWaveExecutionDag([...writers, qa, appsec], {}, {
      allowWorkspaceWrite: true,
    });
    for (const quality of [qa, appsec]) {
      for (const writer of writers) {
        expect(dag.dependencies[quality.id]).toContain(writer.id);
      }
    }
    expect(dag.arbiterIssues).toEqual([]);
  });

  it('la barrera se impone también con dependencias explícitas', () => {
    const fe = bySpec('frontend_developer');
    const be = bySpec('backend_developer');
    const qa = bySpec('qa_engineer');
    const dag = buildMultiWaveExecutionDag(
      [fe, be, qa],
      { [qa.id]: [fe.id] },
      { allowWorkspaceWrite: true }
    );
    expect(dag.dependencies[qa.id]).toContain(fe.id);
    expect(dag.dependencies[qa.id]).toContain(be.id);
  });

  it('árbitro determinista detecta barrera incompleta y supervisor que no cierra', () => {
    const fe = bySpec('frontend_developer');
    const qa = bySpec('qa_engineer');
    const supervisor = bySpec('agent_supervisor');
    const issues = arbitratePlanAtStart({
      agents: [fe, qa, supervisor],
      dependencies: { [qa.id]: [] },
      waveByAgentId: new Map([
        [fe.id, 2],
        [qa.id, 3],
        [supervisor.id, 1],
      ]),
    });
    expect(issues.map((i) => i.code)).toContain('barrera_incompleta');
    expect(issues.map((i) => i.code)).toContain('supervisor_no_cierra');
  });

  it('orden dentro de la ola por ruta crítica', () => {
    const devops = bySpec('devops_engineer');
    const api = bySpec('api_developer');
    const fe = bySpec('frontend_developer');
    const qa = bySpec('qa_engineer');
    const supervisor = bySpec('agent_supervisor');
    expect(criticalPathRank(devops)).toBeLessThan(criticalPathRank(api));
    expect(criticalPathRank(api)).toBeLessThan(criticalPathRank(fe));
    expect(criticalPathRank(fe)).toBeLessThan(criticalPathRank(qa));
    expect(criticalPathRank(qa)).toBeLessThan(criticalPathRank(supervisor));
    const sorted = [qa, fe, devops, api]
      .map((agent) => ({ agent, waveIndex: 0 }))
      .sort(compareByCriticalPath)
      .map((n) => n.agent.specializedRole);
    expect(sorted).toEqual([
      'devops_engineer',
      'api_developer',
      'frontend_developer',
      'qa_engineer',
    ]);
    expect(isBarrierWriter(fe)).toBe(true);
    expect(isBarrierWriter(qa)).toBe(false);
  });

  it('detecta hallazgo crítico con archivo y respeta la negación', () => {
    const findings = detectCriticalQualityFindings([
      exec({
        output:
          'Hallazgo crítico: inyección en backend/src/routes/products.ts sin validar.',
      }),
      exec({
        agentId: 'sec',
        agentName: 'AppSec Auditor',
        specializedRole: 'appsec_auditor',
        output: 'Sin hallazgos críticos en lo revisado.',
      }),
      exec({
        agentId: 'fe',
        agentName: 'Frontend',
        role: 'developer',
        specializedRole: 'frontend_developer',
        output: 'Esto es crítico en src/App.tsx',
      }),
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0].paths).toEqual(['backend/src/routes/products.ts']);
  });

  it('plan de reparación: un dueño por archivo y re-auditoría solo del que reportó', () => {
    const plan = buildQualityRepairPlan(
      [
        {
          agentId: 'qa',
          agentName: 'QA',
          paths: ['src/App.tsx', 'backend/src/routes/products.ts'],
          excerpt: 'crítico',
        },
        {
          agentId: 'sec',
          agentName: 'AppSec',
          paths: ['src/App.tsx'],
          excerpt: 'crítico',
        },
      ],
      { 'src/App.tsx': 'fe' },
      'fixer'
    );
    expect(plan.affectedPaths).toHaveLength(2);
    expect(plan.ownerByPath['src/App.tsx']).toBe('fe');
    expect(plan.ownerByPath['backend/src/routes/products.ts']).toBe('fixer');
    expect(plan.reauditAgentIds).toEqual(['qa', 'sec']);
  });

  it('sin reparación + re-auditoría limpia no certifica; con ambas sí', () => {
    const findings = detectCriticalQualityFindings([
      exec({ output: 'Crítico en src/App.tsx: llaves desbalanceadas.' }),
    ]);
    expect(
      qualityGateVerdict({
        findings,
        repairedPaths: [],
        reauditExecutions: [],
      }).canCertify
    ).toBe(false);
    expect(
      qualityGateVerdict({
        findings,
        repairedPaths: ['src/App.tsx'],
        reauditExecutions: [],
      }).canCertify
    ).toBe(false);
    expect(
      qualityGateVerdict({
        findings,
        repairedPaths: ['src/App.tsx'],
        reauditExecutions: [
          exec({ output: 'Sigue crítico en src/App.tsx.' }),
        ],
      }).canCertify
    ).toBe(false);
    expect(
      qualityGateVerdict({
        findings,
        repairedPaths: ['src/App.tsx'],
        reauditExecutions: [
          exec({ output: 'Sin hallazgos críticos en lo re-auditado.' }),
        ],
      }).canCertify
    ).toBe(true);
    expect(
      qualityGateVerdict({
        findings: [],
        repairedPaths: [],
        reauditExecutions: [],
      }).canCertify
    ).toBe(true);
  });
});
