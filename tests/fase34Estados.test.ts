// Fase 34 · Estados de proyecto: estado manual por proyecto con color,
// selector e insignia en la tarjeta, filtro con conteos y persistencia
// en el servidor (sobrevive reinicio). Aparte del status del sistema.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WorkspaceManager } from '../server/workspace.ts';
import { projectUpdateSchema } from '../server/validation.ts';
import {
  PROJECT_MANUAL_STATE_INFO,
  PROJECT_MANUAL_STATES,
  countProjectManualStates,
  normalizeProjectManualState,
} from '../shared/projectManualState.ts';
import { filterProjects } from '../src/utils/projectLibrary.ts';
import type { ProjectRecord } from '../src/types.ts';

let uidSeq = 0;
function uid(): string {
  uidSeq += 1;
  return `uid-fase34-${uidSeq}-${Date.now()}`;
}

function record(over: Partial<ProjectRecord>): ProjectRecord {
  const now = '2026-12-30T13:46:00.000Z';
  return {
    projectId: 'proj-x',
    ownerUid: 'local',
    name: 'X',
    path: '/tmp/x',
    description: '',
    goal: '',
    projectType: 'web',
    techStack: [],
    customInstructions: '',
    status: 'En desarrollo',
    archived: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now,
    lastSavedAt: now,
    versionCount: 0,
    errorCount: 0,
    ...over,
  } as ProjectRecord;
}

describe('Fase 34 estados de proyecto', () => {
  it('seis estados con etiqueta y color distintos', () => {
    expect(PROJECT_MANUAL_STATES).toEqual([
      'iniciado',
      'semi_terminado',
      'falta',
      'con_errores',
      'terminado',
      'por_mejorar',
    ]);
    expect(PROJECT_MANUAL_STATE_INFO.map((i) => i.label)).toEqual([
      'Iniciado',
      'Semi terminado',
      'Falta',
      'Con errores',
      'Terminado',
      'Por mejorar',
    ]);
    expect(new Set(PROJECT_MANUAL_STATE_INFO.map((i) => i.colorName)).size).toBe(6);
    expect(new Set(PROJECT_MANUAL_STATE_INFO.map((i) => i.badgeClassName)).size).toBe(6);
  });

  it('normaliza: valor inválido o ausente es Sin estado', () => {
    expect(normalizeProjectManualState('terminado')).toBe('terminado');
    expect(normalizeProjectManualState('inventado')).toBeNull();
    expect(normalizeProjectManualState(undefined)).toBeNull();
    expect(normalizeProjectManualState(null)).toBeNull();
  });

  it('conteos por estado suman el total, incluido Sin estado', () => {
    const counts = countProjectManualStates([
      { manualState: 'iniciado' },
      { manualState: 'terminado' },
      { manualState: 'terminado' },
      { manualState: null },
      {},
      { manualState: 'basura' },
    ]);
    expect(counts.iniciado).toBe(1);
    expect(counts.terminado).toBe(2);
    expect(counts.sin_estado).toBe(3);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(6);
  });

  it('filtro por estado manual y por Sin estado', () => {
    const projects = [
      record({ projectId: 'a', manualState: 'con_errores' }),
      record({ projectId: 'b', manualState: 'terminado' }),
      record({ projectId: 'c', manualState: null }),
    ];
    expect(
      filterProjects(projects, { scope: 'active', manualState: 'con_errores' }).map(
        (p) => p.projectId
      )
    ).toEqual(['a']);
    expect(
      filterProjects(projects, { scope: 'active', manualState: 'sin_estado' }).map(
        (p) => p.projectId
      )
    ).toEqual(['c']);
    expect(filterProjects(projects, { scope: 'active', manualState: 'all' })).toHaveLength(3);
  });

  it('el esquema PATCH acepta los seis y null, rechaza inventados', () => {
    for (const state of PROJECT_MANUAL_STATES) {
      expect(projectUpdateSchema.parse({ manualState: state }).manualState).toBe(state);
    }
    expect(projectUpdateSchema.parse({ manualState: null }).manualState).toBeNull();
    expect(() => projectUpdateSchema.parse({ manualState: 'casi' })).toThrow();
  });

  it('persistencia en servidor: marcar, listar, limpiar y no pisar el status', () => {
    const ws = new WorkspaceManager();
    const owner = uid();
    const proj = ws.createStructuredProject({ name: 'Con estado' }, owner);
    expect(proj.manualState ?? null).toBeNull();

    const marked = ws.updateProjectMetadata(proj.projectId, { manualState: 'por_mejorar' }, owner);
    expect(marked.manualState).toBe('por_mejorar');
    expect(marked.manualStateAt).toBeTruthy();
    expect(marked.status).toBe(proj.status);

    const listed = ws
      .listProjectRecords(owner, { includeArchived: true })
      .find((p) => p.projectId === proj.projectId)!;
    expect(listed.manualState).toBe('por_mejorar');

    // Sobrevive reinicio: el registro se guarda entero en el archivo de
    // estado (mismo camino que favorito) y al restaurar pasa por
    // toProjectRecord, que conserva manualState. En entorno de pruebas la
    // persistencia a disco está apagada, así que se verifica el viaje
    // JSON + normalización que hace esa restauración.
    const roundTrip = JSON.parse(JSON.stringify(listed)) as ProjectRecord;
    expect(normalizeProjectManualState(roundTrip.manualState)).toBe('por_mejorar');

    const cleared = ws.updateProjectMetadata(proj.projectId, { manualState: null }, owner);
    expect(cleared.manualState).toBeNull();
    expect(cleared.manualStateAt).toBeUndefined();
  });

  it('la tarjeta muestra insignia con color y selector; el filtro lleva conteos', () => {
    const hub = fs.readFileSync(
      new URL('../src/components/workspace/WorkspaceHubView.tsx', import.meta.url),
      'utf8'
    );
    expect(hub).toContain('projectManualStateInfo(proj.manualState)');
    expect(hub).toContain('handleSetManualState');
    expect(hub).toContain('manualStateCounts[info.value]');
    expect(hub).toContain('PROJECT_MANUAL_STATE_NONE_LABEL');
  });
});
