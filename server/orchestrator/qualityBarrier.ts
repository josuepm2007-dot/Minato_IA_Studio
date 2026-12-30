// Fase 37 · Barrera de calidad y árbitro.
//
// Reglas deterministas (código, no un modelo gastando cuota):
// 1. QA/Testing/E2E/seguridad dependen de TODOS los escritores de su
//    capa: nadie audita código a medias porque terminaron 4 de 14.
// 2. Seguridad corre en la misma ola que QA, tras implementación.
// 3. Hallazgo crítico de calidad/seguridad → ronda de reparación con
//    un solo dueño por archivo → re-auditoría solo de lo afectado.
//    Sin reparación + re-auditoría limpia no se certifica.
// 4. Supervisor en dos papeles: árbitro determinista al inicio (este
//    módulo valida plan/dependencias/techo) y agente al cierre.
// 5. Orden dentro de la ola por ruta crítica: fundación y contrato
//    primero, luego escritores, luego calidad, cierre al final.

import type { AgentProfile, GlobalAgentExecution } from '../types.ts';

const spec = (a: { specializedRole?: string; role?: string }) =>
  String(a.specializedRole || a.role || '').toLowerCase();

export const QUALITY_BARRIER_SPECS = new Set([
  'qa_engineer',
  'testing_specialist',
  'e2e_automation_engineer',
  'code_reviewer',
  'build_fixer',
  'appsec_auditor',
  'security_engineer',
  'secrets_auditor',
  'dependency_auditor',
  'permission_auditor',
  'accessibility_auditor',
]);

export function isQualityBarrierAgent(agent: AgentProfile): boolean {
  return QUALITY_BARRIER_SPECS.has(spec(agent));
}

export function isSecurityAgent(agent: AgentProfile): boolean {
  return [
    'appsec_auditor',
    'security_engineer',
    'secrets_auditor',
    'dependency_auditor',
    'permission_auditor',
  ].includes(spec(agent));
}

/** Escritores cuya salida audita la barrera (no calidad ni cierre). */
export function isBarrierWriter(agent: AgentProfile): boolean {
  if (isQualityBarrierAgent(agent)) return false;
  const s = spec(agent);
  if (s === 'agent_supervisor' || s === 'documentation_agent') return false;
  return (
    agent.role === 'developer' ||
    agent.role === 'designer' ||
    [
      'api_developer',
      'database_engineer',
      'devops_engineer',
      'backend_developer',
      'frontend_developer',
      'mobile_developer',
      'fullstack_developer',
      'integration_specialist',
      'refactoring_specialist',
      'data_engineer',
      'reliability_engineer',
      'performance_optimizer',
      'release_manager',
    ].includes(s)
  );
}

/** Ruta crítica dentro de la ola: menor = despacha antes. */
export function criticalPathRank(agent: AgentProfile): number {
  const s = spec(agent);
  if (
    ['devops_engineer', 'software_architect', 'system_architect', 'principal_engineer', 'technical_planner', 'context_manager'].includes(s) ||
    agent.role === 'architect'
  ) {
    return 0; // fundación
  }
  if (s === 'api_developer' || agent.role === 'designer') return 1; // contrato/diseño
  if (isBarrierWriter(agent)) return 2; // escritores
  if (isQualityBarrierAgent(agent)) return 3; // barrera de calidad
  return 4; // documentación/evaluación/supervisor: cierre
}

export function compareByCriticalPath(
  a: { agent: AgentProfile; waveIndex: number },
  b: { agent: AgentProfile; waveIndex: number }
): number {
  return (
    a.waveIndex - b.waveIndex ||
    criticalPathRank(a.agent) - criticalPathRank(b.agent) ||
    a.agent.id.localeCompare(b.agent.id)
  );
}

export interface ArbiterIssue {
  code: string;
  detail: string;
}

/**
 * Árbitro determinista al inicio (papel Supervisor en código): valida
 * que la barrera dependa de todos los escritores, que el Supervisor
 * agente quede al cierre y que no haya ciclos. No gasta modelo.
 */
export function arbitratePlanAtStart(input: {
  agents: AgentProfile[];
  dependencies: Record<string, string[]>;
  waveByAgentId: Map<string, number>;
}): ArbiterIssue[] {
  const issues: ArbiterIssue[] = [];
  const writers = input.agents.filter(isBarrierWriter);
  for (const agent of input.agents) {
    if (isQualityBarrierAgent(agent) && writers.length > 0) {
      const deps = new Set(input.dependencies[agent.id] || []);
      const missing = writers.filter(
        (w) => w.id !== agent.id && !deps.has(w.id)
      );
      if (missing.length > 0) {
        issues.push({
          code: 'barrera_incompleta',
          detail: `${agent.name} no depende de ${missing.map((m) => m.name).join(', ')}: auditaría código a medias.`,
        });
      }
    }
    if (spec(agent) === 'agent_supervisor') {
      const myWave = input.waveByAgentId.get(agent.id) ?? 0;
      const later = input.agents.filter(
        (o) => (input.waveByAgentId.get(o.id) ?? 0) > myWave
      );
      if (later.length > 0) {
        issues.push({
          code: 'supervisor_no_cierra',
          detail: `Agent Supervisor debe cerrar; quedan agentes en olas posteriores: ${later.map((l) => l.name).join(', ')}.`,
        });
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Hallazgos críticos → reparación → re-auditoría de lo afectado
// ---------------------------------------------------------------------------

export interface CriticalQualityFinding {
  agentId: string;
  agentName: string;
  specializedRole?: string;
  paths: string[];
  excerpt: string;
}

const CRITICAL_RE =
  /\b(cr[ií]tic[oa]s?|critical|severidad\s+(alta|cr[ií]tica)|high\s+severity|vulnerabilidad\s+(cr[ií]tica|alta)|bloqueante|must[-\s]?fix)\b/i;
const NEGATED_RE =
  /\b(sin|ning[uú]n|ninguna|no\s+hay|no\s+se\s+(encontr|detect)|0)\b[^.\n]{0,40}\b(cr[ií]tic|vulnerabilidad|hallazgo)/i;
const PATH_RE =
  /(?:^|[\s`'"(])((?:src|backend|server|tests?|prisma|public|shared)\/[\w./-]+\.[a-z]{1,5})\b/g;

export function extractFindingPaths(text: string): string[] {
  const paths = new Set<string>();
  for (const m of String(text || '').matchAll(PATH_RE)) paths.add(m[1]);
  return Array.from(paths).slice(0, 20);
}

export function detectCriticalQualityFindings(
  executions: GlobalAgentExecution[]
): CriticalQualityFinding[] {
  const findings: CriticalQualityFinding[] = [];
  for (const e of executions) {
    const agentLike = {
      specializedRole: e.specializedRole,
      role: e.role,
    } as AgentProfile;
    if (!isQualityBarrierAgent(agentLike)) continue;
    const text = `${e.output || ''}\n${e.error || ''}\n${e.completionBlockReason || ''}`;
    // Solo hallazgo crítico explícito: que QA caiga por proveedor no
    // es un hallazgo ni debe disparar reparación sobre archivos que
    // solo mencionó (eso ya lo cubren Fase 31/32 y la validación).
    if (!CRITICAL_RE.test(text) || NEGATED_RE.test(text)) continue;
    findings.push({
      agentId: e.agentId,
      agentName: e.agentName,
      specializedRole: e.specializedRole,
      paths: extractFindingPaths(text),
      excerpt: text.replace(/\s+/g, ' ').trim().slice(0, 240),
    });
  }
  return findings;
}

export interface QualityRepairPlan {
  /** Un solo dueño por archivo afectado. */
  ownerByPath: Record<string, string>;
  affectedPaths: string[];
  /** Solo quienes reportaron re-auditan, y solo lo afectado. */
  reauditAgentIds: string[];
}

export function buildQualityRepairPlan(
  findings: CriticalQualityFinding[],
  ownerByPath: Record<string, string>,
  fallbackOwnerId: string
): QualityRepairPlan {
  const affected = Array.from(new Set(findings.flatMap((f) => f.paths)));
  const owners: Record<string, string> = {};
  for (const p of affected) owners[p] = ownerByPath[p] || fallbackOwnerId;
  return {
    ownerByPath: owners,
    affectedPaths: affected,
    reauditAgentIds: Array.from(new Set(findings.map((f) => f.agentId))),
  };
}

export function buildReauditInstruction(
  plan: QualityRepairPlan,
  objective: string
): string {
  return [
    `Re-auditoría Fase 37 (solo lo afectado): revisa únicamente ${plan.affectedPaths.join(', ') || 'los hallazgos críticos reportados'}.`,
    'No repitas la auditoría completa ni pidas cambios fuera de esos archivos.',
    'Si el hallazgo crítico quedó resuelto, dilo explícito: «sin hallazgos críticos en lo re-auditado».',
    'Si sigue presente, repórtalo como crítico con el archivo exacto.',
    `Objetivo original: ${objective}`,
  ].join('\n');
}

export interface QualityGateVerdict {
  canCertify: boolean;
  reasons: string[];
}

/**
 * Sin reparación + re-auditoría limpia de lo afectado, no certifica.
 * Re-auditoría limpia = quien reportó volvió a correr y ya no detecta
 * hallazgo crítico.
 */
export function qualityGateVerdict(input: {
  findings: CriticalQualityFinding[];
  repairedPaths: string[];
  reauditExecutions: GlobalAgentExecution[];
}): QualityGateVerdict {
  if (input.findings.length === 0) return { canCertify: true, reasons: [] };
  const reasons: string[] = [];
  const affected = Array.from(
    new Set(input.findings.flatMap((f) => f.paths))
  );
  const unrepaired = affected.filter((p) => !input.repairedPaths.includes(p));
  if (unrepaired.length > 0) {
    reasons.push(
      `Fase 37: hallazgo crítico sin reparar en ${unrepaired.join(', ')}; no se certifica.`
    );
  }
  const reporters = Array.from(new Set(input.findings.map((f) => f.agentId)));
  const reauditByReporter = new Map(
    input.reauditExecutions.map((e) => [e.agentId, e])
  );
  const missingReaudit = reporters.filter((id) => !reauditByReporter.has(id));
  if (missingReaudit.length > 0) {
    reasons.push(
      'Fase 37: falta re-auditoría de lo afectado por quien reportó el hallazgo crítico; no se certifica.'
    );
  } else {
    const stillCritical = detectCriticalQualityFindings(
      input.reauditExecutions
    );
    if (stillCritical.length > 0) {
      reasons.push(
        `Fase 37: la re-auditoría sigue detectando hallazgo crítico (${stillCritical.map((f) => f.agentName).join(', ')}); no se certifica.`
      );
    }
  }
  return { canCertify: reasons.length === 0, reasons };
}
