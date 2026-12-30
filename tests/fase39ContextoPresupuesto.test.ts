// Fase 39 · Contexto con presupuesto: ensamblado por agente, índice de
// skills con tope y conteo «N de M», decaimiento por edad y compactación
// automática por umbral sin perder plan ni contratos.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  assembleAgentContext,
  buildSkillIndex,
  compactContextIfOverThreshold,
  decayHistory,
  SKILL_INDEX_MAX_CHARS,
} from '../shared/contextBudget.ts';

const NOW = '2026-12-30T12:00:00.000Z';
const daysAgo = (days: number) =>
  new Date(Date.parse(NOW) - days * 86_400_000).toISOString();

describe('Fase 39 · índice de skills con tope y conteo N de M', () => {
  it('respeta el tope duro de caracteres y declara cuántas entraron', () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({
      id: `skill-${i}`,
      name: `Skill número ${i} con nombre largo`,
      description: 'Descripción de la skill que ocupa espacio en el índice compartido.',
    }));
    const index = buildSkillIndex(entries);
    expect(index.chars).toBeLessThanOrEqual(SKILL_INDEX_MAX_CHARS);
    expect(index.text.length).toBe(index.chars);
    expect(index.includedCount).toBeGreaterThan(0);
    expect(index.includedCount).toBeLessThan(40);
    expect(index.omittedCount).toBe(40 - index.includedCount);
    expect(index.label).toBe(`${index.includedCount} de 40`);
    expect(index.text).toContain(`${index.includedCount} de 40`);
  });

  it('con pocas skills entran todas y el conteo es M de M', () => {
    const index = buildSkillIndex([
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B', description: 'corta' },
    ]);
    expect(index.includedCount).toBe(2);
    expect(index.label).toBe('2 de 2');
    expect(index.omittedCount).toBe(0);
  });

  it('totalCount mayor que las entradas se refleja en el conteo (N de M de la corrida)', () => {
    const index = buildSkillIndex([{ id: 'a', name: 'A' }], { totalCount: 25 });
    expect(index.label).toBe('1 de 25');
    expect(index.text).toContain('1 de 25');
  });
});

describe('Fase 39 · decaimiento por edad', () => {
  it('reciente completo, intermedio resumido, viejo fuera, todo declarado', () => {
    const long = 'x'.repeat(900);
    const decayed = decayHistory(
      [
        { id: 'reciente', text: `RECIENTE ${long}`, createdAt: daysAgo(1) },
        { id: 'intermedio', text: `INTERMEDIO ${long}`, createdAt: daysAgo(15) },
        { id: 'viejo', text: `VIEJO ${long}`, createdAt: daysAgo(90) },
      ],
      { now: NOW }
    );
    expect(decayed.fullIds).toEqual(['reciente']);
    expect(decayed.summarizedIds).toEqual(['intermedio']);
    expect(decayed.omittedIds).toEqual(['viejo']);
    expect(decayed.text).toContain(`RECIENTE ${long}`);
    expect(decayed.text).toContain('[resumido por edad] INTERMEDIO');
    expect(decayed.text).not.toContain('VIEJO');
    expect(decayed.declaration).toContain('resumida');
    expect(decayed.declaration).toContain('omitida');
    expect(decayed.text).toContain('Decaimiento por edad');
  });

  it('lo fijado va completo aunque sea viejo; sin fecha se resume, no se da por reciente', () => {
    const decayed = decayHistory(
      [
        { id: 'fijado', text: 'FIJADO '.repeat(100), createdAt: daysAgo(200), pinned: true },
        { id: 'sin-fecha', text: 'SINFECHA '.repeat(100) },
      ],
      { now: NOW }
    );
    expect(decayed.fullIds).toEqual(['fijado']);
    expect(decayed.summarizedIds).toEqual(['sin-fecha']);
    expect(decayed.omittedIds).toEqual([]);
  });
});

describe('Fase 39 · ensamblado por agente sin contaminación', () => {
  it('excluye secciones de otros agentes y lo cuenta', () => {
    const assembled = assembleAgentContext({
      agentId: 'agent-a',
      budgetChars: 5000,
      sections: [
        { id: 'tarea', kind: 'task', text: 'TU TAREA' },
        { id: 'mis-archivos', kind: 'own-files', ownerAgentId: 'agent-a', text: 'src/a.ts' },
        { id: 'archivos-ajenos', kind: 'own-files', ownerAgentId: 'agent-b', text: 'src/secreto-b.ts' },
      ],
    });
    expect(assembled.text).toContain('src/a.ts');
    expect(assembled.text).not.toContain('secreto-b');
    expect(assembled.foreignExcludedIds).toEqual(['archivos-ajenos']);
    expect(assembled.declaration).toContain('otros agentes');
  });

  it('por prioridad: lo importante entra, lo demás se resume u omite declarado', () => {
    const assembled = assembleAgentContext({
      agentId: 'agent-a',
      budgetChars: 1200,
      sections: [
        { id: 'instruccion', kind: 'instruction', text: 'INSTRUCCIÓN' },
        { id: 'baja', kind: 'shared', priority: 1, text: 'B'.repeat(800) },
        { id: 'alta', kind: 'shared', priority: 90, text: 'A'.repeat(800) },
      ],
    });
    expect(assembled.includedIds).toContain('alta');
    expect(assembled.chars).toBeLessThanOrEqual(1200);
    expect(
      assembled.summarizedIds.includes('baja') || assembled.omittedIds.includes('baja')
    ).toBe(true);
    expect(assembled.declaration).toContain('baja');
  });
});

describe('Fase 39 · compactación automática por umbral', () => {
  it('bajo el umbral no compacta ni toca nada', () => {
    const result = compactContextIfOverThreshold({
      agentId: 'agent-a',
      thresholdChars: 5000,
      sections: [
        { id: 'plan', kind: 'plan', text: 'PLAN COMPLETO' },
        { id: 'hist', kind: 'history', text: 'historial corto' },
      ],
    });
    expect(result.compacted).toBe(false);
    expect(result.text).toContain('PLAN COMPLETO');
    expect(result.text).toContain('historial corto');
  });

  it('sobre el umbral compacta antes de llamar, sin perder plan ni contratos', () => {
    const plan = `PLAN ${'p'.repeat(500)}`;
    const contract = `CONTRATO ${'c'.repeat(500)}`;
    const result = compactContextIfOverThreshold({
      agentId: 'agent-a',
      thresholdChars: 1600,
      sections: [
        { id: 'plan', kind: 'plan', text: plan },
        { id: 'contrato', kind: 'contract', text: contract },
        { id: 'instruccion', kind: 'instruction', text: 'Haz la tarea' },
        { id: 'historial', kind: 'history', priority: 10, text: 'h'.repeat(3000) },
        { id: 'bus', kind: 'shared', priority: 5, text: 'b'.repeat(3000) },
      ],
    });
    expect(result.compacted).toBe(true);
    expect(result.charsBefore).toBeGreaterThan(1600);
    expect(result.text).toContain(plan);
    expect(result.text).toContain(contract);
    expect(result.text).toContain('Haz la tarea');
    expect(result.chars).toBeLessThanOrEqual(1600);
    expect(result.declaration).toContain('Contexto con presupuesto');
    expect(result.declaration).toContain('no es tope de gasto');
  });

  it('si lo protegido solo supera el umbral, va intacto y se declara (no se recorta)', () => {
    const plan = `PLAN ${'p'.repeat(2000)}`;
    const result = compactContextIfOverThreshold({
      agentId: 'agent-a',
      thresholdChars: 1000,
      sections: [
        { id: 'plan', kind: 'plan', text: plan },
        { id: 'historial', kind: 'history', text: 'h'.repeat(500) },
      ],
    });
    expect(result.protectedOverBudget).toBe(true);
    expect(result.text).toContain(plan);
    expect(result.omittedIds).toContain('historial');
    expect(result.declaration).toContain('no se recortan');
  });
});

describe('Fase 39 · integración en Chat Global y UI', () => {
  const root = path.resolve(__dirname, '..');
  const orchestrator = fs.readFileSync(
    path.join(root, 'server/orchestrator/globalOrchestratorRunStream.ts'),
    'utf8'
  );
  const engineeringTab = fs.readFileSync(
    path.join(root, 'src/components/EngineeringTab.tsx'),
    'utf8'
  );

  it('el orquestador ensambla por agente, decae historial e indexa skills', () => {
    expect(orchestrator).toContain('compactContextIfOverThreshold');
    expect(orchestrator).toContain('decayHistory');
    expect(orchestrator).toContain('buildSkillIndex');
    expect(orchestrator).toContain('TUS ARCHIVOS PROPIOS');
    expect(orchestrator).toContain('SKILLS APLICABLES (${skillIndex.label})');
    // Compactación declarada en la corrida antes de llamar al modelo.
    expect(orchestrator).toContain('compactado por umbral');
    expect(orchestrator).toContain('plan y contratos intactos');
  });

  it('la UI de Skills muestra el conteo N de M con el tope', () => {
    expect(engineeringTab).toContain('Índice de skills para el contexto de cada agente');
    expect(engineeringTab).toContain('skillIndex.includedCount} de {skillIndex.totalCount');
    expect(engineeringTab).toContain('SKILL_INDEX_MAX_CHARS');
  });
});
