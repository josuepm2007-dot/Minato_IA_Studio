// Fase 38 · Lecciones y skills con procedencia (patrón inspirado en
// KiroCrew, Apache-2.0, traducido a TypeScript propio):
// - lección de un repo no se inyecta en otro; la global sí;
// - inyección acotada (tope caracteres/conteo) y orden de prioridad;
// - trigger negativo excluye; repo_scope de skill falla cerrado;
// - propuesta staged (lección o skill) no actúa hasta aprobarla;
// - procedencia registrada (fuente/autor/fecha/refinado/aprobación).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ContinuousLearningEngine } from '../server/engineering/learning/engine.ts';
import { VersionedPersistenceManager } from '../server/engineering/persistence.ts';
import {
  buildLessonPromptBlock,
  matchTriggers,
  repoScopeMatches,
} from '../server/engineering/provenance.ts';
import { SkillRegistry } from '../server/engineering/skills/registry.ts';
import type { EngineeringSkill } from '../server/engineering/types.ts';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase38-'));
afterAll(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

let seq = 0;
const freshLearning = () =>
  new ContinuousLearningEngine(
    new VersionedPersistenceManager(path.join(tmpRoot, `learn-${seq++}`))
  );
const freshSkills = () =>
  new SkillRegistry(new VersionedPersistenceManager(path.join(tmpRoot, `skills-${seq++}`)));

const REPO_A = '/home/josue/Desktop/ProyectoA';
const REPO_B = '/home/josue/Desktop/ProyectoB';

function recordApproved(
  learning: ContinuousLearningEngine,
  input: {
    title: string;
    projectPath?: string;
    repoScope?: { kind: 'global' } | { kind: 'repo'; repoId: string };
    priority?: number;
    confidence?: number;
    scope?: 'private' | 'shared';
    ownerUid?: string;
  }
) {
  const entry = learning.recordCandidate({
    title: input.title,
    pattern: `Patrón ${input.title} ${input.title.replace(/\s+/g, '-').toLowerCase()} detalle propio inconfundible`,
    trigger: `señal-${input.title.replace(/\s+/g, '-').toLowerCase()}`,
    context: input.projectPath || 'global',
    recommendedAction: `Corrección específica ${input.title}: revisar ese módulo concreto y verificar`,
    evidence: ['run:run-fase38', 'server/ejemplo.ts:10'],
    confidence: input.confidence ?? 0.9,
    origin: 'repair_engine',
    ownerUid: input.ownerUid ?? 'josue',
    scope: input.scope ?? 'private',
    projectPath: input.projectPath,
    repoScope: input.repoScope,
    priority: input.priority,
    agentId: 'agent-backend',
  });
  return learning.approveAndPromote(entry.id, {
    scope: input.repoScope?.kind === 'global' ? 'global' : 'project',
    ownerUid: input.ownerUid ?? 'josue',
    isAdmin: input.repoScope?.kind === 'global',
    projectPath: input.projectPath,
  });
}

const skillInput = (partial: Partial<EngineeringSkill> = {}) => ({
  name: 'Skill de prueba Fase 38',
  category: 'testing' as const,
  version: '1.0.0',
  description: 'Skill sintética para probar alcance y triggers.',
  instructions: 'Instrucciones suficientemente largas para la skill de prueba.',
  triggers: ['vitest', 'prueba'],
  dependencies: [],
  recommendedTools: ['workspace_read' as const],
  languages: ['TypeScript'],
  restrictions: [],
  examples: [],
  status: 'active' as const,
  ...partial,
});

describe('Fase 38 · lecciones con repo_scope y procedencia', () => {
  it('lección de un repo no se inyecta en otro; la global sí', () => {
    const learning = freshLearning();
    recordApproved(learning, { title: 'Solo repo A', projectPath: REPO_A });
    recordApproved(learning, {
      title: 'Global de Josué',
      repoScope: { kind: 'global' },
    });

    const enA = learning.buildPromptBlock({ ownerUid: 'josue', repoId: REPO_A });
    expect(enA.text).toContain('Solo repo A');
    expect(enA.text).toContain('Global de Josué');

    const enB = learning.buildPromptBlock({ ownerUid: 'josue', repoId: REPO_B });
    expect(enB.text).not.toContain('Solo repo A');
    expect(enB.text).toContain('Global de Josué');

    const sinRepo = learning.buildPromptBlock({ ownerUid: 'josue', repoId: null });
    expect(sinRepo.text).not.toContain('Solo repo A');
    expect(sinRepo.text).toContain('Global de Josué');

    // La privada de Josué no se inyecta a otro dueño.
    const otro = learning.buildPromptBlock({ ownerUid: 'otra-persona', repoId: REPO_A });
    expect(otro.text).not.toContain('Solo repo A');
  });

  it('propuesta staged (Candidate) no se inyecta hasta aprobarla', () => {
    const learning = freshLearning();
    const candidate = learning.recordCandidate({
      title: 'Lección propuesta sin aprobar',
      pattern: 'Patrón propuesto por síntesis automática',
      trigger: 'fallo repetido',
      context: REPO_A,
      recommendedAction: 'Hacer la corrección propuesta y verificar',
      evidence: ['incident:inc-38'],
      confidence: 0.95,
      origin: 'orchestrator',
      ownerUid: 'josue',
      scope: 'private',
      projectPath: REPO_A,
    });
    expect(candidate.state).toBe('Candidate');
    const antes = learning.buildPromptBlock({ ownerUid: 'josue', repoId: REPO_A });
    expect(antes.text).not.toContain('Lección propuesta sin aprobar');
    expect(antes.includedIds).toHaveLength(0);

    learning.approveAndPromote(candidate.id, {
      scope: 'project',
      ownerUid: 'josue',
      projectPath: REPO_A,
    });
    const despues = learning.buildPromptBlock({ ownerUid: 'josue', repoId: REPO_A });
    expect(despues.text).toContain('Lección propuesta sin aprobar');
  });

  it('orden: repo antes que global, luego prioridad; tope de conteo y caracteres', () => {
    const learning = freshLearning();
    recordApproved(learning, {
      title: 'Global prioritaria',
      repoScope: { kind: 'global' },
      priority: 10,
    });
    recordApproved(learning, { title: 'Repo normal', projectPath: REPO_A, priority: 1 });
    recordApproved(learning, { title: 'Repo prioritaria', projectPath: REPO_A, priority: 5 });
    recordApproved(learning, { title: 'Repo extra uno', projectPath: REPO_A });
    recordApproved(learning, { title: 'Repo extra dos', projectPath: REPO_A });

    const capped = learning.buildPromptBlock({
      ownerUid: 'josue',
      repoId: REPO_A,
      maxCount: 3,
      maxChars: 2400,
      recordReuse: false,
    });
    expect(capped.includedIds).toHaveLength(3);
    expect(capped.omittedCount).toBe(2);
    const block = learning.buildPromptBlock({
      ownerUid: 'josue',
      repoId: REPO_A,
      maxCount: 5,
      maxChars: 2400,
      recordReuse: false,
    });
    const order = ['Repo prioritaria', 'Repo normal', 'Global prioritaria'].map((t) =>
      block.text.indexOf(t)
    );
    // Repo (por prioridad) antes que global, aunque la global tenga priority 10.
    expect(order[0]).toBeGreaterThanOrEqual(0);
    expect(order[0]).toBeLessThan(order[1]);
    expect(order[1]).toBeLessThan(order[2]);

    const corto = buildLessonPromptBlock(learning.list({ ownerUid: 'josue', isAdmin: true }), {
      ownerUid: 'josue',
      repoId: REPO_A,
      maxChars: 420,
      maxCount: 8,
    });
    expect(corto.text.length).toBeLessThanOrEqual(420);
    expect(corto.omittedCount).toBeGreaterThan(0);
  });

  it('procedencia registrada: fuente, autor/agente, fechas, aprobación y reuso', () => {
    const learning = freshLearning();
    const approved = recordApproved(learning, {
      title: 'Con procedencia',
      projectPath: REPO_A,
    });
    expect(approved.repoScope).toEqual({ kind: 'repo', repoId: REPO_A });
    expect(approved.provenance?.source).toBe('run:run-fase38');
    expect(approved.provenance?.sourceKind).toBe('failure');
    expect(approved.provenance?.agentId).toBe('agent-backend');
    expect(approved.provenance?.runId).toBe('run-fase38');
    expect(approved.provenance?.createdAt).toBeTruthy();
    expect(approved.provenance?.approvedBy).toBe('josue');
    expect(approved.provenance?.approvedAt).toBeTruthy();

    const block = learning.buildPromptBlock({ ownerUid: 'josue', repoId: REPO_A });
    expect(block.text).toContain('fuente run:run-fase38');
    const after = learning.get(approved.id, 'josue', { projectPath: REPO_A });
    expect(after?.reuseCount).toBe(1);
    expect(after?.lastUsedAt).toBeTruthy();
  });

  it('editar alcance a global exige privilegio; a otro repo mueve la lección', () => {
    const learning = freshLearning();
    const approved = recordApproved(learning, {
      title: 'Editable',
      projectPath: REPO_A,
    });
    expect(() =>
      learning.updateLesson(approved.id, { repoScope: { kind: 'global' } }, 'josue', {
        projectPath: REPO_A,
      })
    ).toThrow(/global/);
    const moved = learning.updateLesson(
      approved.id,
      { repoScope: { kind: 'repo', repoId: REPO_B }, priority: 3 },
      'josue',
      { projectPath: REPO_A }
    );
    expect(moved.repoScope).toEqual({ kind: 'repo', repoId: REPO_B });
    expect(moved.priority).toBe(3);
    expect(moved.provenance?.refinedAt).toBeTruthy();
    const enA = learning.buildPromptBlock({ ownerUid: 'josue', repoId: REPO_A });
    expect(enA.text).not.toContain('Editable');
  });
});

describe('Fase 38 · skills con triggers, alcance y procedencia', () => {
  it('las 25 base tienen negativos, alcance global y procedencia seed', () => {
    const registry = freshSkills();
    const base = registry.list().filter((s) => s.provenance?.sourceKind === 'seed');
    expect(base).toHaveLength(25);
    for (const skill of base) {
      expect(skill.repoScope).toEqual({ kind: 'global' });
      expect((skill.negativeTriggers || []).length).toBeGreaterThan(0);
      expect(skill.provenance?.source).toBe('seed:minato-baseline-25');
      expect(skill.reuseCount).toBe(0);
    }
  });

  it('trigger negativo excluye aunque coincida el positivo (incluye sintaxis !test)', () => {
    expect(matchTriggers('corre los test con vitest', ['vitest', '!test']).excludedBy).toEqual([
      'test',
    ]);
    const registry = freshSkills();
    registry.upsert(
      skillInput({ id: 'skill-fase38-neg', negativeTriggers: ['sin pruebas'] })
    );
    const sinNegativo = registry.selectSkillsForTask({
      instruction: 'escribe una prueba con vitest',
      repoId: REPO_A,
    });
    expect(sinNegativo.some((s) => s.id === 'skill-fase38-neg')).toBe(true);
    const conNegativo = registry.selectSkillsForTask({
      instruction: 'escribe una prueba con vitest pero sin pruebas de integración',
      repoId: REPO_A,
    });
    expect(conNegativo.some((s) => s.id === 'skill-fase38-neg')).toBe(false);
  });

  it('repo_scope de skill falla cerrado fuera de su repo y sin repo', () => {
    const registry = freshSkills();
    registry.upsert(
      skillInput({
        id: 'skill-fase38-repo',
        repoScope: { kind: 'repo', repoId: REPO_A },
      })
    );
    const enA = registry.selectSkillsForTask({
      instruction: 'prueba con vitest',
      repoId: REPO_A,
    });
    expect(enA.some((s) => s.id === 'skill-fase38-repo')).toBe(true);
    for (const repoId of [REPO_B, null, undefined]) {
      const fuera = registry.selectSkillsForTask({
        instruction: 'prueba con vitest',
        repoId,
      });
      expect(fuera.some((s) => s.id === 'skill-fase38-repo')).toBe(false);
    }
    expect(repoScopeMatches({ kind: 'repo', repoId: REPO_A }, REPO_B)).toBe(false);
    expect(repoScopeMatches({ kind: 'global' }, null)).toBe(true);
    expect(repoScopeMatches(undefined, REPO_A)).toBe(false);
  });

  it('propuesta staged no se selecciona ni se activa por interruptor; aprobar la activa', () => {
    const registry = freshSkills();
    const proposal = registry.proposeSkill(
      skillInput({ id: 'skill-fase38-propuesta', scripts: ['scripts/check.sh'] }),
    );
    // proposeSkill ignora el id? No: upsert lo conserva; staged manda.
    expect(proposal.status).toBe('staged');
    expect(proposal.requiresApproval).toBe(true);
    expect(proposal.scripts).toEqual(['scripts/check.sh']);
    expect(proposal.provenance?.sourceKind).toBe('synthesis');

    const selected = registry.selectSkillsForTask({
      instruction: 'prueba con vitest',
      repoId: REPO_A,
    });
    expect(selected.some((s) => s.id === proposal.id)).toBe(false);
    expect(registry.setStatus(proposal.id, 'active')).toBeNull();
    expect(registry.get(proposal.id)?.status).toBe('staged');

    const approved = registry.approveProposal(proposal.id, 'josue');
    expect(approved?.status).toBe('active');
    expect(approved?.provenance?.approvedBy).toBe('josue');
    expect(approved?.provenance?.approvedAt).toBeTruthy();
    const after = registry.selectSkillsForTask({
      instruction: 'prueba con vitest',
      repoId: REPO_A,
    });
    expect(after.some((s) => s.id === proposal.id)).toBe(true);

    registry.recordUsage(proposal.id, true);
    expect(registry.get(proposal.id)?.reuseCount).toBe(1);
    expect(registry.get(proposal.id)?.lastUsedAt).toBeTruthy();
  });

  it('importar skills entra staged (no auto-activa) y conserva procedencia', () => {
    const registry = freshSkills();
    const summary = registry.importJson([
      {
        ...skillInput({ id: 'skill-fase38-importada' }),
        status: 'active',
        usageCount: 0,
        successRate: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    expect(summary.imported).toBe(1);
    const imported = registry.get('skill-fase38-importada');
    expect(imported?.status).toBe('staged');
    expect(imported?.provenance?.source).toBe('import:skills-json');
    expect(imported?.repoScope).toEqual({ kind: 'global' });
  });
});
