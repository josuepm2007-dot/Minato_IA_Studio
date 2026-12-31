// Fase 47 · Presupuesto de archivos: pocos archivos sólidos y comentados.
// Cubre el techo por complejidad/tipo, la ampliación explícita para
// proyectos grandes legítimos, la guarda (allow/warn/block) y que el
// plan compartido lo declara antes de escribir.
import { describe, expect, it } from 'vitest';
import {
  computeFileBudget,
  evaluateNewFileAgainstBudget,
  formatFileBudgetSection,
  isBudgetExemptPath,
} from '../server/orchestrator/fileBudget.ts';
import {
  buildSharedRunPlan,
  formatSharedRunPlanForAgent,
} from '../server/orchestrator/sharedRunPlan.ts';

describe('Fase 47 · techo según complejidad y tipo', () => {
  it('una página/3D tiene techo bajo; un fullstack, más alto', () => {
    const page = computeFileBudget({ objective: 'landing', complexity: 'moderate', requestKind: 'web_page' });
    const solar = computeFileBudget({ objective: 'sistema solar 3d', complexity: 'moderate', requestKind: 'app_3d' });
    const full = computeFileBudget({ objective: 'app completa', complexity: 'moderate', requestKind: 'fullstack_app' });
    expect(page.maxNewFiles).toBeLessThanOrEqual(10);
    expect(solar.maxNewFiles).toBeLessThanOrEqual(8);
    expect(full.maxNewFiles).toBeGreaterThan(page.maxNewFiles);
    expect(full.hardMaxNewFiles).toBeGreaterThan(full.maxNewFiles);
  });

  it('proyecto grande explícito amplía el techo y queda declarado', () => {
    const normal = computeFileBudget({ objective: 'crea una tienda', complexity: 'complex', requestKind: 'fullstack_app' });
    const large = computeFileBudget({
      objective: 'crea una plataforma completa con todos los módulos, proyecto grande',
      complexity: 'complex',
      requestKind: 'fullstack_app',
    });
    const counted = computeFileBudget({ objective: 'crea la app en 60 archivos', complexity: 'moderate', requestKind: 'fullstack_app' });
    expect(large.explicitLarge).toBe(true);
    expect(large.maxNewFiles).toBeGreaterThan(normal.maxNewFiles);
    expect(counted.maxNewFiles).toBeGreaterThanOrEqual(60);
    expect(large.rationale).toContain('ampliado');
  });
});

describe('Fase 47 · guarda de dispersión', () => {
  it('editar existente y fundación/pruebas nunca se bloquean', () => {
    const budget = computeFileBudget({ objective: 'x', complexity: 'simple', requestKind: 'web_page' });
    budget.reservedNewFiles = Array.from({ length: 30 }, (_, i) => `src/f${i}.tsx`);
    expect(evaluateNewFileAgainstBudget({ budget, candidatePath: 'src/App.tsx', isExisting: true }).decision).toBe('allow');
    expect(evaluateNewFileAgainstBudget({ budget, candidatePath: 'package.json', isExisting: false }).decision).toBe('allow');
    expect(evaluateNewFileAgainstBudget({ budget, candidatePath: 'tests/app.test.ts', isExisting: false }).decision).toBe('allow');
    expect(isBudgetExemptPath('contracts/minato-contract.json')).toBe(true);
  });

  it('sobre el blando avisa y sobre el duro bloquea pidiendo fusionar', () => {
    const budget = computeFileBudget({ objective: 'x', complexity: 'simple', requestKind: 'app_3d' });
    budget.reservedNewFiles = Array.from({ length: budget.maxNewFiles }, (_, i) => `src/f${i}.tsx`);
    const warn = evaluateNewFileAgainstBudget({ budget, candidatePath: 'src/extra.tsx', isExisting: false });
    expect(warn.decision).toBe('warn');
    budget.reservedNewFiles = Array.from({ length: budget.hardMaxNewFiles }, (_, i) => `src/f${i}.tsx`);
    const block = evaluateNewFileAgainstBudget({ budget, candidatePath: 'src/otro.tsx', isExisting: false });
    expect(block.decision).toBe('block');
    expect(block.reason).toContain('fusiona');
  });

  it('carpetas nuevas con presupuesto superado bloquean la dispersión', () => {
    const budget = computeFileBudget({ objective: 'x', complexity: 'simple', requestKind: 'web_page' });
    budget.reservedNewFiles = [
      ...Array.from({ length: budget.maxNewFiles }, (_, i) => `src/a/f${i}.tsx`),
    ];
    // Ya hay 1 carpeta; forzar techo de carpetas alcanzado:
    budget.maxNewFolders = 1;
    const decision = evaluateNewFileAgainstBudget({
      budget,
      candidatePath: 'src/nueva-carpeta/Componente.tsx',
      isExisting: false,
    });
    expect(decision.decision).toBe('block');
    expect(decision.reason).toContain('carpetas');
  });
});

describe('Fase 47 · el plan lo declara antes de escribir', () => {
  it('buildSharedRunPlan incluye presupuesto y el prompt lo muestra', () => {
    const plan = buildSharedRunPlan({
      runId: 'run-47',
      objective: 'Crea una landing de restaurante',
      complexity: 'moderate',
      requestKind: 'web_page',
      members: [
        {
          agentId: 'frontend',
          agentName: 'Frontend Developer',
          specializedRole: 'frontend',
          waveIndex: 0,
          responsibility: 'Landing',
          ownedPathPatterns: ['src/**'],
          authorizedPaths: ['src/App.tsx'],
        } as never,
      ],
    });
    expect(plan.fileBudget?.maxNewFiles).toBeLessThanOrEqual(10);
    const text = formatSharedRunPlanForAgent(plan, 'frontend');
    expect(text).toContain('PRESUPUESTO DE ARCHIVOS (Fase 47)');
    expect(text).toContain('comentario de cabecera');
    expect(text).toContain('src/App.tsx');
    expect(formatFileBudgetSection(plan.fileBudget!, []).join('\n')).toContain('pocos archivos');
  });
});
