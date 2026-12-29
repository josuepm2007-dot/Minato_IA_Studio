// Fase 17 combinada · Agentes IA (módulo 5) + coordinación física.
// Bloque A: pausa manda en Chat Global y Autonomous, integrado eliminado
// no reaparece, personalizado por especialidad, proveedor del perfil
// validado, Agente Programador con perfil (servidor rechaza pausado).
// Bloque B: fundación primero + topología, solape detectado antes de
// escribir, fusión staging validada, heartbeat una vez y luego bloquea,
// checklist determinista y checkpoint sin duplicar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AutonomousControlHub } from '../server/autonomous/autonomousControlHub.ts';
import { createInitialEngineeringAgents } from '../server/engineering/agents/catalog.ts';
import { McpClientManager } from '../server/mcp/client.ts';
import { selectAutonomousTeam } from '../server/orchestrator/autonomousDirector.ts';
import {
  buildCheckpointState,
  buildDeliveryChecklist,
  decideHeartbeat,
  decideStagedMerge,
  filterAlreadyAppliedWrites,
  hashContent,
  REPAIR_PLAYBOOK,
  reviewAndOrderPlan,
  usableAgents,
  validateAgentProfileProvider,
} from '../server/orchestrator/coordinationPhysical.ts';
import { buildSharedRunPlan } from '../server/orchestrator/sharedRunPlan.ts';
import { StudioStore } from '../server/studioStore.ts';
import type { AgentProfile, AutonomousTeamMemberPlan } from '../server/types.ts';
import { UsageTracker } from '../server/usageTracker.ts';
import { WorkspaceManager } from '../server/workspace.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase17-'));
  tmpDirs.push(dir);
  return dir;
}

function customAgent(over: Partial<AgentProfile> = {}): AgentProfile {
  const base = createInitialEngineeringAgents()[0];
  return {
    ...base,
    id: 'custom-recetas',
    name: 'Chef de Recetas',
    specialty: 'cocina recetas saludables menús semanales',
    systemInstructions: 'Eres el chef del proyecto.',
    enabled: true,
    ...over,
  };
}

describe('Fase 17 Bloque A · quiénes son los agentes', () => {
  it('pausado fuera de Chat Global también en selección manual/explícita', () => {
    const agents = createInitialEngineeringAgents().map((a) =>
      a.id === 'agent-backend-dev' ? { ...a, enabled: false } : a
    );
    const backend = agents.find((a) => a.id === 'agent-backend-dev')!;
    const selection = selectAutonomousTeam({
      allAgents: agents,
      instruction: 'Arregla el backend de la API de tareas',
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'selected',
      explicitPool: [backend],
    } as Parameters<typeof selectAutonomousTeam>[0]);
    expect(selection.selectedAgents.map((a) => a.id)).not.toContain('agent-backend-dev');
    expect(usableAgents(agents).map((a) => a.id)).not.toContain('agent-backend-dev');
  });

  it('pausado y personalizado mandan en Autonomous Control', () => {
    const dataDir = tmp();
    const profiles = createInitialEngineeringAgents().map((a) =>
      a.id === 'agent-backend-dev' ? { ...a, enabled: false } : a
    );
    profiles.push(customAgent());
    const hub = new AutonomousControlHub({
      dataDir,
      workspace: new WorkspaceManager(),
      mcpManager: new McpClientManager({ dataDir }),
      agentProfilesProvider: () => profiles,
    });
    try {
      const intent = hub.analyzeAutonomousIntent(
        'Crea una app de recetas saludables con menús semanales y backend API'
      );
      expect(intent.selectedAgentIds).not.toContain('agent-backend-dev');
    } finally {
      hub.shutdown();
    }
  });

  it('integrado eliminado no reaparece al reiniciar', () => {
    const dataDir = tmp();
    const store = new StudioStore(dataDir);
    const target = store.listAgents('local')[0];
    expect(store.deleteAgent(target.id, 'local')).toBe(true);
    expect(store.listAgents('local').map((a) => a.id)).not.toContain(target.id);
    const restarted = new StudioStore(dataDir);
    expect(restarted.listAgents('local').map((a) => a.id)).not.toContain(target.id);
  });

  it('personalizado reclutado por especialidad, sin nombrarlo', () => {
    const agents = [...createInitialEngineeringAgents(), customAgent()];
    const selection = selectAutonomousTeam({
      allAgents: agents,
      instruction:
        'Crea una app de cocina con recetas saludables y menús semanales para la familia',
      allowWorkspaceWrite: true,
      coordinationMode: 'auto',
      selectionScope: 'catalog',
    } as Parameters<typeof selectAutonomousTeam>[0]);
    expect(selection.selectedAgents.map((a) => a.id)).toContain('custom-recetas');
  });

  it('guardar perfil con proveedor/modelo inexistente se rechaza', () => {
    const known = [{ name: 'Gemini', model: 'gemini-2.5-flash' }];
    const models = [{ providerName: 'Gemini', modelId: 'gemini-2.5-flash' }];
    expect(
      validateAgentProfileProvider({ providerName: 'NoExiste', knownProviders: known, knownModels: models }).ok
    ).toBe(false);
    expect(
      validateAgentProfileProvider({
        providerName: 'Gemini',
        modelId: 'modelo-inventado',
        knownProviders: known,
        knownModels: models,
      }).ok
    ).toBe(false);
    expect(validateAgentProfileProvider({ providerName: '', knownProviders: known }).ok).toBe(true);
    expect(
      validateAgentProfileProvider({
        providerName: 'Gemini',
        modelId: 'gemini-2.5-flash',
        knownProviders: known,
        knownModels: models,
      }).ok
    ).toBe(true);
  });
});

describe('Fase 17 Bloque B · cómo trabajan', () => {
  const member = (over: Partial<AutonomousTeamMemberPlan>): AutonomousTeamMemberPlan =>
    ({
      agentId: 'a1',
      agentName: 'A1',
      waveIndex: 0,
      responsibility: 'x',
      ownedPathPatterns: [],
      authorizedPaths: [],
      dependsOnAgentIds: [],
      ...over,
    }) as AutonomousTeamMemberPlan;

  it('fundación antes que paralelo, con topología visible en el plan', () => {
    const plan = buildSharedRunPlan({
      runId: 'run-f17',
      objective: 'app completa',
      members: [
        member({ agentId: 'front', agentName: 'Frontend', authorizedPaths: ['src/App.tsx'] }),
        member({ agentId: 'back', agentName: 'Backend', authorizedPaths: ['backend/src/index.ts', 'package.json'] }),
      ],
    });
    expect(plan.topology).toBeTruthy();
    const back = plan.tasks.find((t) => t.agentId === 'back')!;
    const front = plan.tasks.find((t) => t.agentId === 'front')!;
    expect(back.waveIndex).toBeLessThan(front.waveIndex);
    expect(plan.foundationAgentIds).toContain('back');
  });

  it('solape de propiedad detectado y corregido antes de ejecutar', () => {
    const reviewed = reviewAndOrderPlan({
      tasks: [
        { agentId: 'a', agentName: 'A', waveIndex: 0, ownedPaths: ['src/App.tsx'], proposalOnlyPaths: [], dependsOnAgentIds: [] },
        { agentId: 'b', agentName: 'B', waveIndex: 0, ownedPaths: ['src/App.tsx'], proposalOnlyPaths: [], dependsOnAgentIds: [] },
      ],
      sharedFileOwners: { 'src/App.tsx': 'a' },
    });
    expect(reviewed.issues.some((i) => i.kind === 'solape_propiedad')).toBe(true);
    const b = reviewed.tasks.find((t) => t.agentId === 'b')!;
    expect(b.ownedPaths).not.toContain('src/App.tsx');
    expect(b.proposalOnlyPaths).toContain('src/App.tsx');
  });

  it('staging no fusiona escritura ajena, base cambiada ni duplicada', () => {
    const write = { agentId: 'b', path: 'src/App.tsx', contentHash: hashContent('nuevo'), baseHash: hashContent('viejo') };
    expect(decideStagedMerge({ write, ownerAgentId: 'a', currentHash: hashContent('viejo') }).merge).toBe(false);
    expect(
      decideStagedMerge({ write, ownerAgentId: 'b', currentHash: hashContent('otro lo cambió') }).merge
    ).toBe(false);
    expect(
      decideStagedMerge({
        write,
        ownerAgentId: 'b',
        currentHash: hashContent('viejo'),
        alreadyAppliedHashes: { 'src/App.tsx': write.contentHash },
      }).merge
    ).toBe(false);
    expect(decideStagedMerge({ write, ownerAgentId: 'b', currentHash: hashContent('viejo') }).merge).toBe(true);
  });

  it('heartbeat reinicia una vez con otro modelo y luego bloquea', () => {
    const base = {
      canWrite: true,
      writeExpected: true,
      touchedFiles: [],
      output: 'listo, todo hecho',
      currentProvider: 'Gemini',
      currentModel: 'flash',
      fallbackCandidates: [
        { providerName: 'Gemini', modelId: 'flash' },
        { providerName: 'Groq', modelId: 'llama' },
      ],
    };
    const first = decideHeartbeat({ ...base, alreadyRetried: false });
    expect(first.action).toBe('retry_once');
    expect(first.candidate?.providerName).toBe('Groq');
    expect(decideHeartbeat({ ...base, alreadyRetried: true }).action).toBe('blocked');
    expect(
      decideHeartbeat({ ...base, alreadyRetried: false, fallbackCandidates: [] }).action
    ).toBe('blocked');
    expect(
      decideHeartbeat({ ...base, alreadyRetried: false, touchedFiles: ['src/a.ts'] }).action
    ).toBe('ok');
  });

  it('checkpoint retoma sin duplicar y checklist es determinista', () => {
    const checkpoint = buildCheckpointState({
      runId: 'run-f17',
      completedAgentIds: ['a'],
      appliedFileHashes: { 'src/App.tsx': hashContent('aplicado') },
      topology: 'fases',
    });
    const { pending, skipped } = filterAlreadyAppliedWrites(
      [
        { agentId: 'a', path: 'src/App.tsx', contentHash: hashContent('aplicado'), baseHash: null },
        { agentId: 'a', path: 'src/App.tsx', contentHash: hashContent('distinto'), baseHash: null },
        { agentId: 'b', path: 'src/b.ts', contentHash: hashContent('b'), baseHash: null },
      ],
      checkpoint
    );
    expect(skipped).toHaveLength(1);
    expect(pending).toHaveLength(2);
    const checklist = buildDeliveryChecklist({
      tasks: [{ agentId: 'a', agentName: 'A', status: 'completada', evidence: ['sha256'] }],
      ownershipBlocks: 0,
      planIssues: [],
      touchedFiles: ['src/App.tsx'],
      validationOk: true,
    });
    expect(checklist.every((i) => i.ok)).toBe(true);
  });

  it('playbook de reparación en prompts de agentes escritores', () => {
    for (const fragment of [
      'error exacto',
      'contrato real en disco',
      'Arreglo mínimo en el archivo dueño',
      'reporta evidencia',
      'valor por defecto',
    ]) {
      expect(REPAIR_PLAYBOOK).toContain(fragment);
    }
    const runStream = fs.readFileSync(
      path.join(process.cwd(), 'server/orchestrator/globalOrchestratorRunStream.ts'),
      'utf8'
    );
    expect(runStream).toContain('canAgentWrite ? REPAIR_PLAYBOOK');
    const coder = fs.readFileSync(path.join(process.cwd(), 'server/agent.ts'), 'utf8');
    expect(coder.match(/REPAIR_PLAYBOOK/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('410 aísla permanente y persiste; sin respuesta aísla temporal espaciado', () => {
    const dataDir = tmp();
    const tracker = new UsageTracker(dataDir);
    tracker.markPermanentGone('NVIDIA', 'meta/llama-retirado', 'HTTP 410 Gone', 410, 'local');
    expect(tracker.getIsolation('NVIDIA', 'meta/llama-retirado', 'local')?.kind).toBe('permanente');
    const restarted = new UsageTracker(dataDir);
    expect(restarted.getIsolation('NVIDIA', 'meta/llama-retirado', 'local')?.kind).toBe('permanente');
    expect(restarted.listIsolated('local').some((i) => i.modelId === 'meta/llama-retirado')).toBe(true);
    // Solo vuelve si Josué lo reactiva a mano.
    restarted.clearPermanentGone('NVIDIA', 'meta/llama-retirado', 'local');
    expect(restarted.getIsolation('NVIDIA', 'meta/llama-retirado', 'local')).toBeNull();

    tracker.markCooldown('Ollama', 'llama3', 'connection_error', 'ECONNREFUSED 127.0.0.1:11434', 'local');
    const first = tracker.getIsolation('Ollama', 'llama3', 'local');
    expect(first?.kind).toBe('temporal');
    tracker.markCooldown('Ollama', 'llama3', 'connection_error', 'ECONNREFUSED', 'local');
    const second = tracker.getIsolation('Ollama', 'llama3', 'local');
    expect((second?.until || 0) - Date.now()).toBeGreaterThan(240_000);
    expect(tracker.listIsolated('local').some((i) => i.providerName === 'Ollama')).toBe(true);
  });
});
