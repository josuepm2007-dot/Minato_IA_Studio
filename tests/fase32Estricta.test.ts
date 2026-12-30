// Fase 32 · Agentes estrictos: contrato en el prompt, árbitro de reservas,
// salida Zod con reintento, temperatura por rol, reintento hasta OK o
// límite declarado y aviso de techo en manual.
import { describe, expect, it } from 'vitest';
import {
  buildAgentContractPrompt,
  buildStrictRetryPrompt,
  decideStrictAgentRetry,
  manualCeilingWarning,
  MAX_STRICT_AGENT_RETRIES,
  specializedRoleHardRules,
  temperatureForAgent,
  validateAgentOutputContract,
  writerClaimsCompletion,
} from '../server/orchestrator/agentStrictContract.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { selectAutonomousTeam } from '../server/orchestrator/autonomousDirector.ts';

describe('Fase 32 · contrato de ficha en el prompt', () => {
  it('las 40 fichas inyectan deliverable/doNotDo/escalateTo reales', () => {
    const agents = createInitialEngineeringAgents();
    expect(agents.length).toBeGreaterThanOrEqual(40);
    for (const agent of agents) {
      const prompt = buildAgentContractPrompt(agent);
      expect(prompt).toContain('CONTRATO ESTRICTO');
      if (agent.deliverable) expect(prompt).toContain(agent.deliverable);
      for (const banned of agent.doNotDo || []) {
        expect(prompt).toContain(banned);
      }
      if (agent.escalateTo) expect(prompt).toContain(agent.escalateTo);
    }
  });

  it('reglas duras por specializedRole, no genéricas de otro rol', () => {
    const front = specializedRoleHardRules({
      role: 'developer',
      specializedRole: 'frontend_developer',
    }).join('\n');
    expect(front).toContain('props');
    expect(front).toContain('package.json');
    const back = specializedRoleHardRules({
      role: 'developer',
      specializedRole: 'backend_developer',
    }).join('\n');
    expect(back).toContain('tsx');
    const qa = specializedRoleHardRules({
      role: 'qa',
      specializedRole: 'qa_engineer',
      name: 'Testing Specialist',
    }).join('\n');
    expect(qa).toContain('archivos de test reales');
    const arch = specializedRoleHardRules({
      role: 'architect',
      specializedRole: 'software_architect',
    }).join('\n');
    expect(arch).toContain('un dueño por archivo');
  });

  it('temperatura 0-0.1 en ejecutores/analistas, diseño más suelto', () => {
    expect(temperatureForAgent({ role: 'developer', specializedRole: 'frontend_developer' })).toBe(0.1);
    expect(temperatureForAgent({ role: 'auditor', specializedRole: 'appsec_auditor' })).toBe(0);
    expect(temperatureForAgent({ role: 'qa', specializedRole: 'qa_engineer' })).toBe(0);
    expect(temperatureForAgent({ role: 'designer', specializedRole: 'ui_designer' })).toBe(0.4);
  });
});

describe('Fase 32 · contrato de salida Zod', () => {
  it('acepta un bloque válido', () => {
    const out =
      'Listo.\n```minato-actions\n{"files":[{"path":"src/App.tsx","action":"create","content":"export default function App(){return null}"}]}\n```';
    expect(validateAgentOutputContract(out)).toEqual({
      ok: true,
      hasActionsBlock: true,
      errors: [],
    });
  });

  it('sin bloque no rechaza (decide la guarda de evidencia)', () => {
    expect(validateAgentOutputContract('Solo análisis.').ok).toBe(true);
  });

  it('rechaza JSON inválido, path con .., archivo sin contenido y placeholder', () => {
    expect(validateAgentOutputContract('```minato-actions\n{no json}\n```').ok).toBe(false);
    const traversal = validateAgentOutputContract(
      '```minato-actions\n{"files":[{"path":"../evil.ts","action":"create","content":"x"}]}\n```'
    );
    expect(traversal.ok).toBe(false);
    expect(traversal.errors.join(' ')).toContain('relativo');
    const empty = validateAgentOutputContract(
      '```minato-actions\n{"files":[{"path":"src/a.ts","action":"create"}]}\n```'
    );
    expect(empty.ok).toBe(false);
    const placeholder = validateAgentOutputContract(
      '```minato-actions\n{"files":[{"path":"src/a.ts","action":"create","content":"// ... resto del código"}]}\n```'
    );
    expect(placeholder.ok).toBe(false);
    expect(placeholder.errors.join(' ')).toContain('placeholder');
  });
});

describe('Fase 32 · reintento estricto hasta OK o límite declarado', () => {
  it('reintenta por contrato rechazado y por escritor que no tocó nada', () => {
    expect(
      decideStrictAgentRetry({
        contractErrors: ['files vacío'],
        writerTouchedNothing: false,
        strictAttemptsDone: 0,
        cancelled: false,
      }).shouldRetry
    ).toBe(true);
    expect(
      decideStrictAgentRetry({
        contractErrors: [],
        writerTouchedNothing: true,
        strictAttemptsDone: 1,
        cancelled: false,
      }).shouldRetry
    ).toBe(true);
  });

  it('OK no reintenta; cancelado no reintenta; límite declara causa', () => {
    expect(
      decideStrictAgentRetry({
        contractErrors: [],
        writerTouchedNothing: false,
        strictAttemptsDone: 0,
        cancelled: false,
      }).shouldRetry
    ).toBe(false);
    expect(
      decideStrictAgentRetry({
        contractErrors: ['x'],
        writerTouchedNothing: false,
        strictAttemptsDone: 0,
        cancelled: true,
      }).shouldRetry
    ).toBe(false);
    const exhausted = decideStrictAgentRetry({
      contractErrors: ['x'],
      writerTouchedNothing: false,
      strictAttemptsDone: MAX_STRICT_AGENT_RETRIES,
      cancelled: false,
    });
    expect(exhausted.shouldRetry).toBe(false);
    expect(exhausted.reason).toContain('límite estricto');
  });

  it('diagnóstico honesto no se reintenta aquí; fingir terminado sí', () => {
    expect(writerClaimsCompletion('Diagnóstico: error TS2322 en línea 2.')).toBe(false);
    expect(writerClaimsCompletion('Listo, archivo creado.')).toBe(true);
    expect(writerClaimsCompletion('')).toBe(true);
  });

  it('el prompt de reintento lleva el error exacto', () => {
    const prompt = buildStrictRetryPrompt({
      contractErrors: ['files.0.path — path debe ser relativo'],
      writerTouchedNothing: false,
      attempt: 1,
    });
    expect(prompt).toContain('path debe ser relativo');
    expect(prompt).toContain(`1/${MAX_STRICT_AGENT_RETRIES}`);
  });
});

describe('Fase 32 · techo también en manual (aviso claro)', () => {
  it('avisa solo cuando supera el techo', () => {
    expect(
      manualCeilingWarning({ selectedCount: 40, ceiling: 5, requestKind: 'fullstack_app' })
    ).toContain('40 agentes');
    expect(
      manualCeilingWarning({ selectedCount: 3, ceiling: 5, requestKind: 'fullstack_app' })
    ).toBeNull();
  });

  it('manual con todo el catálogo respeta la selección pero avisa', () => {
    const agents = createInitialEngineeringAgents();
    const selection = selectAutonomousTeam({
      allAgents: agents,
      instruction: 'Crea una app de notas con frontend y backend',
      explicitPool: agents,
      selectionScope: 'selected',
      coordinationMode: 'manual',
      allowWorkspaceWrite: true,
    });
    expect(selection.selectedAgents.length).toBe(agents.filter((a) => a.enabled !== false).length);
    expect(selection.selectionWarnings?.length).toBe(1);
    expect(selection.selectionWarnings?.[0]).toContain('techo recomendado');
  });
});
