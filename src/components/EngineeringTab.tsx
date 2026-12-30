import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cpu,
  Download,
  FlaskConical,
  GitBranch,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import { MINATO_VERSION } from '../../shared/version';
import { buildSkillIndex, SKILL_INDEX_MAX_CHARS } from '../../shared/contextBudget';
import type {
  EngineeringSkill,
  EvaluationRunRecord,
  ExtensionRecord,
  LearningEntry,
  LearningState,
  McpActivityLogEntry,
  McpServerPublic,
  McpToolDescriptor,
  PersistenceHealthReport,
  QualityGateReport,
  SecurityAuditReport,
  SkillCategory,
  WorkflowDefinition,
  WorkflowId,
  WorkflowRunRecord,
  WorktreeSession,
} from '../types';
import { apiFetch, readJsonResponse, requestServerApproval } from '../utils/http';
import {
  LEARNING_BADGE,
  type EngineeringSection,
  type EngineeringTabProps,
} from './engineering/types';
import { ExtensionsSection } from './engineering/ExtensionsSection';
import { IsolationSection } from './engineering/IsolationSection';
import { QualitySection } from './engineering/QualitySection';
import { SecuritySection } from './engineering/SecuritySection';


export function EngineeringTab({
  activeProjectPath,
  onAlert,
  onConfirm,
  onStatusMessage,
}: EngineeringTabProps) {
  const [section, setSection] = useState<EngineeringSection>('workflows');

  // Workflows
  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunRecord[]>([]);
  const [workflowObjective, setWorkflowObjective] = useState('');
  const [wfSubprocessChecks, setWfSubprocessChecks] = useState(false);
  const [wfAllowWrite, setWfAllowWrite] = useState(false);
  const [wfUseWorktree, setWfUseWorktree] = useState(false);
  const [runningWorkflowId, setRunningWorkflowId] = useState<WorkflowId | ''>('');

  // Skills
  const [categories, setCategories] = useState<SkillCategory[]>([]);
  const [skills, setSkills] = useState<EngineeringSkill[]>([]);
  const [skillCategoryFilter, setSkillCategoryFilter] = useState<string>('all');
  const [skillSearch, setSkillSearch] = useState('');
  const [showNewSkillForm, setShowNewSkillForm] = useState(false);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillCategory, setNewSkillCategory] =
    useState<SkillCategory>('architecture');
  const [newSkillDescription, setNewSkillDescription] = useState('');
  const [newSkillInstructions, setNewSkillInstructions] = useState('');
  const [newSkillTriggers, setNewSkillTriggers] = useState('');

  // Continuous Learning
  const [learnings, setLearnings] = useState<LearningEntry[]>([]);
  const [learningFilter, setLearningFilter] = useState<LearningState | 'all'>('all');
  const [showNewLearningForm, setShowNewLearningForm] = useState(false);
  const [newLearningTitle, setNewLearningTitle] = useState('');
  const [newLearningPattern, setNewLearningPattern] = useState('');
  const [newLearningTrigger, setNewLearningTrigger] = useState('');
  const [newLearningAction, setNewLearningAction] = useState('');
  const [newLearningEvidence, setNewLearningEvidence] = useState('');

  // Evaluations & Quality Gates
  const [evalRuns, setEvalRuns] = useState<EvaluationRunRecord[]>([]);
  const [evalComparison, setEvalComparison] = useState<
    Array<{
      subjectId: string;
      subjectType: string;
      runs: number;
      avgScore: number;
      latestScore: number;
      passRatePct: number;
      regressionCount: number;
    }>
  >([]);
  const [qualityReport, setQualityReport] = useState<QualityGateReport | null>(null);
  const [gateSubprocessChecks, setGateSubprocessChecks] = useState(false);
  const [runningEvals, setRunningEvals] = useState(false);
  const [runningGates, setRunningGates] = useState(false);

  // Security Audit
  const [securityReport, setSecurityReport] = useState<SecurityAuditReport | null>(
    null
  );
  const [runningAudit, setRunningAudit] = useState(false);

  // Worktrees & Persistence
  const [worktreeAvailability, setWorktreeAvailability] = useState<{
    available: boolean;
    mode: 'git_worktree' | 'unavailable_no_git';
    reason: string;
  } | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeSession[]>([]);
  const [worktreeTaskLabel, setWorktreeTaskLabel] = useState('feature-audit');
  const [worktreeDiff, setWorktreeDiff] = useState<{
    branchName: string;
    worktreePath: string;
    diff: string;
    hasChanges: boolean;
    aheadCommits: number;
    changedFiles: string[];
  } | null>(null);
  const [persistenceHealth, setPersistenceHealth] =
    useState<PersistenceHealthReport | null>(null);
  const [extensions, setExtensions] = useState<ExtensionRecord[]>([]);
  const [showNewExtForm, setShowNewExtForm] = useState(false);
  const [extManifestJson, setExtManifestJson] = useState(
    JSON.stringify(
      {
        id: 'community.custom-connector',
        name: 'Custom Community Connector',
        version: '1.0.0',
        category: 'mcp_connector',
        description: 'Conector declarativo comunitario con acceso de solo lectura.',
        entryType: 'mcp_manifest',
        permissions: ['workspace_read'],
        capabilities: ['read_summary'],
        minStudioVersion: MINATO_VERSION,
      },
      null,
      2
    )
  );
  const [busyAction, setBusyAction] = useState(false);

  // Real MCP JSON-RPC Client state
  const [mcpServers, setMcpServers] = useState<McpServerPublic[]>([]);
  const [mcpActivity, setMcpActivity] = useState<McpActivityLogEntry[]>([]);
  const [showNewMcpForm, setShowNewMcpForm] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpEndpointUrl, setMcpEndpointUrl] = useState('');
  const [mcpTransport, setMcpTransport] = useState<
    'streamable_http' | 'sse_http'
  >('streamable_http');
  const [mcpBearerToken, setMcpBearerToken] = useState('');
  const [mcpToolArgsJson, setMcpToolArgsJson] = useState('{}');
  const [mcpOutput, setMcpOutput] = useState<string>('');

  const loadWorkflows = useCallback(async () => {
    const res = await apiFetch('/api/engineering/workflows');
    if (!res.ok) return;
    const data = await readJsonResponse<{
      workflows?: WorkflowDefinition[];
      runs?: WorkflowRunRecord[];
    }>(res);
    setWorkflows(data.workflows || []);
    setWorkflowRuns(data.runs || []);
  }, []);

  const loadSkills = useCallback(async () => {
    const res = await apiFetch('/api/engineering/skills');
    if (!res.ok) return;
    const data = await readJsonResponse<{
      categories?: SkillCategory[];
      skills?: EngineeringSkill[];
    }>(res);
    setCategories(data.categories || []);
    setSkills(data.skills || []);
  }, []);

  const loadLearnings = useCallback(async () => {
    const res = await apiFetch('/api/engineering/learnings');
    if (!res.ok) return;
    const data = await readJsonResponse<{ learnings?: LearningEntry[] }>(res);
    setLearnings(data.learnings || []);
  }, []);

  const loadEvaluations = useCallback(async () => {
    const res = await apiFetch('/api/engineering/evaluations');
    if (!res.ok) return;
    const data = await readJsonResponse<{
      runs?: EvaluationRunRecord[];
      comparison?: typeof evalComparison;
    }>(res);
    setEvalRuns(data.runs || []);
    setEvalComparison(data.comparison || []);
  }, []);

  const loadWorktreesAndHealth = useCallback(async () => {
    const qs = activeProjectPath
      ? `?projectPath=${encodeURIComponent(activeProjectPath)}`
      : '';
    const [wtRes, healthRes] = await Promise.all([
      apiFetch(`/api/engineering/worktrees${qs}`),
      apiFetch('/api/engineering/persistence/health'),
    ]);
    if (wtRes.ok) {
      const wtData = await readJsonResponse<{
        availability?: typeof worktreeAvailability;
        worktrees?: WorktreeSession[];
      }>(wtRes);
      if (wtData.availability) setWorktreeAvailability(wtData.availability);
      setWorktrees(wtData.worktrees || []);
    }
    if (healthRes.ok) {
      const hData = await readJsonResponse<{ health?: PersistenceHealthReport }>(
        healthRes
      );
      if (hData.health) setPersistenceHealth(hData.health);
    }
  }, [activeProjectPath]);

  const loadQualityGates = useCallback(async () => {
    const res = await apiFetch('/api/engineering/quality-gates');
    if (!res.ok) return;
    const data = await readJsonResponse<{ reports?: QualityGateReport[] }>(res);
    if (data.reports && data.reports.length > 0) {
      // Fase 25: no presentar el análisis de otro proyecto como el actual.
      const mine = activeProjectPath
        ? data.reports.find((r) => r.projectPath === activeProjectPath)
        : data.reports[0];
      if (mine) setQualityReport((prev) => prev || mine);
    }
  }, [activeProjectPath]);

  const loadExtensions = useCallback(async () => {
    const res = await apiFetch('/api/engineering/extensions');
    if (!res.ok) return;
    const data = await readJsonResponse<{ extensions?: ExtensionRecord[] }>(res);
    setExtensions(data.extensions || []);
  }, []);

  const loadMcp = useCallback(async () => {
    const [srvRes, actRes] = await Promise.all([
      apiFetch('/api/mcp/servers'),
      apiFetch('/api/mcp/activity'),
    ]);
    if (srvRes.ok) {
      const sData = await readJsonResponse<{ servers?: McpServerPublic[] }>(
        srvRes
      );
      setMcpServers(sData.servers || []);
    }
    if (actRes.ok) {
      const aData = await readJsonResponse<{ activity?: McpActivityLogEntry[] }>(
        actRes
      );
      setMcpActivity(aData.activity || []);
    }
  }, []);

  useEffect(() => {
    loadWorkflows();
    loadSkills();
    loadLearnings();
    loadEvaluations();
    loadQualityGates();
    loadWorktreesAndHealth();
    loadExtensions();
    loadMcp();
  }, [
    loadWorkflows,
    loadSkills,
    loadLearnings,
    loadEvaluations,
    loadQualityGates,
    loadWorktreesAndHealth,
    loadExtensions,
    loadMcp,
  ]);

  const handleSaveMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpEndpointUrl.trim()) return;
    setBusyAction(true);
    try {
      const res = await apiFetch('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: mcpName.trim(),
          endpointUrl: mcpEndpointUrl.trim(),
          transport: mcpTransport,
          bearerToken: mcpBearerToken.trim() || undefined,
        }),
      });
      const data = await readJsonResponse<{ servers?: McpServerPublic[] }>(
        res,
        'No se pudo registrar el servidor MCP.'
      );
      if (data.servers) setMcpServers(data.servers);
      setMcpName('');
      setMcpEndpointUrl('');
      setMcpBearerToken('');
      setShowNewMcpForm(false);
      onStatusMessage('Servidor MCP registrado con credenciales cifradas');
    } catch (err: unknown) {
      await onAlert('MCP', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleConnectMcp = async (srv: McpServerPublic) => {
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(srv.id)}/connect`,
        { method: 'POST' }
      );
      const data = await readJsonResponse<{ servers?: McpServerPublic[] }>(
        res,
        'Error conectando al servidor MCP.'
      );
      if (data.servers) setMcpServers(data.servers);
      await loadMcp();
      onStatusMessage(`MCP conectado: ${srv.name}`);
    } catch (err: unknown) {
      await onAlert('MCP', err instanceof Error ? err.message : String(err));
      await loadMcp();
    } finally {
      setBusyAction(false);
    }
  };

  const handleDisconnectMcp = async (srv: McpServerPublic) => {
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(srv.id)}/disconnect`,
        { method: 'POST' }
      );
      const data = await readJsonResponse<{ servers?: McpServerPublic[] }>(res);
      if (data.servers) setMcpServers(data.servers);
      await loadMcp();
    } catch (err: unknown) {
      await onAlert('MCP', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteMcp = async (srv: McpServerPublic) => {
    const ok = await onConfirm(
      'Eliminar servidor MCP',
      `¿Eliminar "${srv.name}" y sus credenciales cifradas?`,
      'danger'
    );
    if (!ok) return;
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(srv.id)}`,
        { method: 'DELETE' }
      );
      const data = await readJsonResponse<{ servers?: McpServerPublic[] }>(res);
      if (data.servers) setMcpServers(data.servers);
      await loadMcp();
    } catch (err: unknown) {
      await onAlert('MCP', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleReadMcpResource = async (srv: McpServerPublic, uri: string) => {
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(srv.id)}/resources/read`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uri }),
        }
      );
      const data = await readJsonResponse<Record<string, unknown>>(
        res,
        'No se pudo leer recurso MCP.'
      );
      setMcpOutput(JSON.stringify(data, null, 2));
      await loadMcp();
    } catch (err: unknown) {
      await onAlert('MCP Recurso', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCallMcpTool = async (
    srv: McpServerPublic,
    tool: McpToolDescriptor
  ) => {
    let parsedArgs: Record<string, unknown> = {};
    try {
      const raw = mcpToolArgsJson.trim();
      parsedArgs = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      await onAlert('MCP Tool', 'Los argumentos deben ser un objeto JSON válido.');
      return;
    }
    let approvalToken: string | undefined;
    if (!tool.readOnly) {
      const ok = await onConfirm(
        `Autorizar herramienta MCP (${tool.name})`,
        `Esta herramienta en "${srv.name}" puede modificar estado o ejecutar acciones externas.\n\nArgumentos:\n${JSON.stringify(parsedArgs, null, 2)}`,
        'warning'
      );
      if (!ok) return;
      approvalToken = await requestServerApproval('mcp_tool_exec', {
        serverId: srv.id,
        toolName: tool.name,
        arguments: parsedArgs,
      });
    }
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(srv.id)}/tools/call`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toolName: tool.name,
            arguments: parsedArgs,
            approvalToken,
          }),
        }
      );
      const data = await readJsonResponse<Record<string, unknown>>(
        res,
        `Error ejecutando herramienta MCP "${tool.name}".`
      );
      setMcpOutput(JSON.stringify(data, null, 2));
      await loadMcp();
    } catch (err: unknown) {
      await onAlert('MCP Tool', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRunWorkflow = async (workflowId: WorkflowId) => {
    const wfDef = workflows.find((w) => w.id === workflowId);
    const wantsWrite = Boolean(wfAllowWrite && wfDef?.mutatesFiles);
    const effectiveObjective =
      workflowObjective.trim() ||
      `Ejecución de workflow ${workflowId} sobre proyecto activo`;

    if (wantsWrite && !activeProjectPath) {
      await onAlert(
        'Proyecto requerido',
        'Selecciona un proyecto activo en Workspace / Live Studio antes de autorizar escritura controlada de archivos en un workflow.'
      );
      return;
    }

    if (wantsWrite) {
      const confirmed = await onConfirm(
        `Autorizar escritura controlada (/${workflowId})`,
        `Este workflow preparará diffs SHA-256, creará backups${wfUseWorktree ? ' en Git Worktree aislado' : ''}, aplicará modificaciones reales en "${activeProjectPath}" y revertirá automáticamente si detecta regresiones en Quality Gates. ¿Continuar?`,
        'warning'
      );
      if (!confirmed) return;
    }

    setRunningWorkflowId(workflowId);
    try {
      let approvalToken: string | undefined;
      if (wantsWrite) {
        approvalToken = await requestServerApproval('engineering_workflow_exec', {
          workflowId,
          projectPath: activeProjectPath,
          objective: effectiveObjective,
        });
      }

      const res = await apiFetch('/api/engineering/workflows/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId,
          objective: effectiveObjective,
          projectPath: activeProjectPath || undefined,
          runSubprocessChecks: wfSubprocessChecks,
          allowWorkspaceWrite: wantsWrite,
          useWorktree: wantsWrite ? wfUseWorktree : false,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ run: WorkflowRunRecord }>(
        res,
        'No se pudo ejecutar el workflow.'
      );
      await Promise.all([
        loadWorkflows(),
        loadLearnings(),
        loadWorktreesAndHealth(),
      ]);
      onStatusMessage(
        `Workflow "${workflowId}" finalizado (${data.run.status}${
          data.run.touchedFiles?.length
            ? ` · ${data.run.touchedFiles.length} archivo(s)`
            : ''
        })`
      );
    } catch (err: unknown) {
      await onAlert('Workflows', err instanceof Error ? err.message : String(err));
    } finally {
      setRunningWorkflowId('');
    }
  };

  const handleWorkflowControl = async (
    runId: string,
    action: 'pause' | 'resume' | 'cancel'
  ) => {
    try {
      const res = await apiFetch(
        `/api/engineering/workflows/runs/${encodeURIComponent(runId)}/${action}`,
        { method: 'POST' }
      );
      await readJsonResponse(res, 'No se pudo actualizar el workflow.');
      await loadWorkflows();
    } catch (err: unknown) {
      await onAlert('Workflows', err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleSkillStatus = async (
    skill: EngineeringSkill,
    nextStatus: 'active' | 'inactive' | 'deprecated'
  ) => {
    try {
      const res = await apiFetch(
        `/api/engineering/skills/${encodeURIComponent(skill.id)}/status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      await readJsonResponse(res, 'No se pudo cambiar estado de la skill.');
      await loadSkills();
      onStatusMessage(`Skill "${skill.name}" → ${nextStatus}`);
    } catch (err: unknown) {
      await onAlert('Skills', err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestSkill = async (skill: EngineeringSkill) => {
    try {
      const res = await apiFetch(
        `/api/engineering/skills/${encodeURIComponent(skill.id)}/test`,
        { method: 'POST' }
      );
      const data = await readJsonResponse<{
        result: { passed: boolean; checkedAt: string; details: string };
      }>(res, 'No se pudo probar la skill.');
      await loadSkills();
      await onAlert(
        `Self-Test: ${skill.name}`,
        `Resultado: ${data.result.passed ? 'PASS' : 'FAIL'}\nFecha: ${data.result.checkedAt}\n\n${data.result.details}`
      );
    } catch (err: unknown) {
      await onAlert('Skills', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSkillProposal = async (
    skill: EngineeringSkill,
    action: 'approve-proposal' | 'reject-proposal'
  ) => {
    try {
      const res = await apiFetch(
        `/api/engineering/skills/${encodeURIComponent(skill.id)}/${action}`,
        { method: 'POST' }
      );
      await readJsonResponse(res, 'No se pudo resolver la propuesta de skill.');
      await loadSkills();
      onStatusMessage(
        action === 'approve-proposal'
          ? `Skill propuesta aprobada y activa: ${skill.name}`
          : `Skill propuesta rechazada: ${skill.name}`
      );
    } catch (err: unknown) {
      await onAlert('Skills', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const triggers = newSkillTriggers
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await apiFetch('/api/engineering/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newSkillName.trim(),
          category: newSkillCategory,
          description: newSkillDescription.trim(),
          instructions: newSkillInstructions.trim(),
          triggers: triggers.length > 0 ? triggers : [newSkillCategory],
        }),
      });
      await readJsonResponse(res, 'No se pudo guardar la skill.');
      setShowNewSkillForm(false);
      setNewSkillName('');
      setNewSkillDescription('');
      setNewSkillInstructions('');
      setNewSkillTriggers('');
      await loadSkills();
      onStatusMessage('Skill registrada en el catálogo');
    } catch (err: unknown) {
      await onAlert('Skills', err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportSkills = async () => {
    try {
      const res = await apiFetch('/api/engineering/skills/export');
      const data = await readJsonResponse<Record<string, unknown>>(
        res,
        'Error exportando skills.'
      );
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `minato-skills-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      await onAlert('Exportar Skills', err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportSkillsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as { skills?: unknown[] } | unknown[];
      const skillList = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.skills)
          ? parsed.skills
          : [];
      const res = await apiFetch('/api/engineering/skills/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skills: skillList }),
      });
      const data = await readJsonResponse<{ imported: number; skipped: number }>(
        res,
        'Error importando skills.'
      );
      await loadSkills();
      onStatusMessage(
        `Skills importadas como propuestas staged, pendientes de tu aprobación: ${data.imported} (omitidas: ${data.skipped})`
      );
    } catch (err: unknown) {
      await onAlert('Importar Skills', err instanceof Error ? err.message : String(err));
    } finally {
      e.target.value = '';
    }
  };

  const handleRecordLearning = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/engineering/learnings/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newLearningTitle.trim(),
          pattern: newLearningPattern.trim(),
          trigger: newLearningTrigger.trim(),
          context: activeProjectPath || 'global',
          recommendedAction: newLearningAction.trim(),
          evidence: newLearningEvidence
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean),
          projectPath: activeProjectPath || undefined,
        }),
      });
      await readJsonResponse(res, 'Error registrando aprendizaje.');
      setShowNewLearningForm(false);
      setNewLearningTitle('');
      setNewLearningPattern('');
      setNewLearningTrigger('');
      setNewLearningAction('');
      setNewLearningEvidence('');
      await loadLearnings();
    } catch (err: unknown) {
      await onAlert('Learning', err instanceof Error ? err.message : String(err));
    }
  };

  const handleLearningAction = async (
    entry: LearningEntry,
    action: 'evaluate' | 'approve' | 'reject' | 'revert',
    scope: 'project' | 'global' = 'project'
  ) => {
    try {
      const res = await apiFetch(
        `/api/engineering/learnings/${encodeURIComponent(entry.id)}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope,
            reason: action === 'reject' ? 'Rechazado tras revisión humana' : undefined,
          }),
        }
      );
      await readJsonResponse(res, 'Error actualizando aprendizaje.');
      await loadLearnings();
      onStatusMessage(`Aprendizaje "${entry.title}" → ${action}`);
    } catch (err: unknown) {
      await onAlert('Learning', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunEvalSuite = async () => {
    setRunningEvals(true);
    try {
      const res = await apiFetch('/api/engineering/evaluations/run-suite', {
        method: 'POST',
      });
      const data = await readJsonResponse<{
        executed: EvaluationRunRecord[];
        runs: EvaluationRunRecord[];
        comparison: typeof evalComparison;
      }>(res, 'Error ejecutando suite de evaluación.');
      setEvalRuns(data.runs || []);
      setEvalComparison(data.comparison || []);
      onStatusMessage(
        `Suite de evaluación completada (${data.executed?.length || 0} benchmarks)`
      );
    } catch (err: unknown) {
      await onAlert('Evaluaciones', err instanceof Error ? err.message : String(err));
    } finally {
      setRunningEvals(false);
    }
  };

  const handleRunQualityGates = async () => {
    setRunningGates(true);
    try {
      const res = await apiFetch('/api/engineering/quality-gates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: activeProjectPath || undefined,
          runSubprocessChecks: gateSubprocessChecks,
        }),
      });
      const data = await readJsonResponse<{ report: QualityGateReport }>(
        res,
        'Error ejecutando Quality Gates.'
      );
      setQualityReport(data.report);
      onStatusMessage(`Quality Gates: ${data.report.overallStatus}`);
    } catch (err: unknown) {
      await onAlert('Quality Gates', err instanceof Error ? err.message : String(err));
    } finally {
      setRunningGates(false);
    }
  };

  const handleRunSecurityAudit = async () => {
    setRunningAudit(true);
    try {
      const res = await apiFetch('/api/engineering/security-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: activeProjectPath || undefined,
        }),
      });
      const data = await readJsonResponse<{ report: SecurityAuditReport }>(
        res,
        'Error ejecutando auditoría de seguridad.'
      );
      setSecurityReport(data.report);
      onStatusMessage(
        `Auditoría de seguridad completada (risk score ${data.report.riskScore}/100)`
      );
    } catch (err: unknown) {
      await onAlert('Security Engine', err instanceof Error ? err.message : String(err));
    } finally {
      setRunningAudit(false);
    }
  };

  const handleCreateWorktree = async () => {
    setBusyAction(true);
    try {
      const res = await apiFetch('/api/engineering/worktrees/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: activeProjectPath || undefined,
          taskLabel: worktreeTaskLabel.trim() || 'task',
        }),
      });
      const data = await readJsonResponse<{ session: WorktreeSession }>(
        res,
        'Error creando worktree.'
      );
      await loadWorktreesAndHealth();
      onStatusMessage(data.session.note);
    } catch (err: unknown) {
      await onAlert('Git Worktree', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleDiffWorktree = async (wt: WorktreeSession) => {
    setBusyAction(true);
    try {
      const res = await apiFetch('/api/engineering/worktrees/diff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: activeProjectPath || undefined,
          worktreePath: wt.worktreePath,
        }),
      });
      const data = await readJsonResponse<{
        branchName: string;
        diff: string;
        hasChanges: boolean;
        aheadCommits: number;
        changedFiles: string[];
      }>(res, 'Error calculando diff del worktree.');
      setWorktreeDiff({
        branchName: data.branchName || wt.branchName,
        worktreePath: wt.worktreePath,
        diff: data.diff || '',
        hasChanges: Boolean(data.hasChanges),
        aheadCommits: data.aheadCommits || 0,
        changedFiles: data.changedFiles || [],
      });
    } catch (err: unknown) {
      await onAlert('Git Worktree Diff', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleMergeWorktree = async (wt: WorktreeSession) => {
    if (!activeProjectPath) {
      await onAlert('Git Worktree Merge', 'Selecciona un proyecto activo primero.');
      return;
    }
    const ok = await onConfirm(
      'Fusionar Worktree en Rama Base',
      `¿Fusionar los commits de "${wt.branchName}" en el proyecto principal? MINATO bloqueará el merge si la rama base tiene cambios sin confirmar.`,
      'warning'
    );
    if (!ok) return;
    setBusyAction(true);
    try {
      const approvalToken = await requestServerApproval(
        'engineering_worktree_merge',
        {
          projectPath: activeProjectPath,
          worktreePath: wt.worktreePath,
        }
      );
      const res = await apiFetch('/api/engineering/worktrees/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: activeProjectPath,
          worktreePath: wt.worktreePath,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{
        merged: boolean;
        targetBranch: string;
        message: string;
      }>(res, 'No se pudo fusionar el worktree.');
      await loadWorktreesAndHealth();
      setWorktreeDiff(null);
      onStatusMessage(data.message || `Worktree fusionado en ${data.targetBranch}`);
    } catch (err: unknown) {
      await onAlert('Git Worktree Merge', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCleanupWorktree = async (wtPath: string) => {
    setBusyAction(true);
    try {
      const res = await apiFetch('/api/engineering/worktrees/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: activeProjectPath || undefined,
          worktreePath: wtPath,
        }),
      });
      await readJsonResponse(res, 'Error limpiando worktree.');
      if (worktreeDiff?.worktreePath === wtPath) {
        setWorktreeDiff(null);
      }
      await loadWorktreesAndHealth();
      onStatusMessage('Worktree limpiado correctamente');
    } catch (err: unknown) {
      await onAlert('Git Worktree', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateBackup = async (storeName: string) => {
    setBusyAction(true);
    try {
      const res = await apiFetch('/api/engineering/persistence/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeName }),
      });
      await readJsonResponse(res, 'Error creando backup.');
      await loadWorktreesAndHealth();
      onStatusMessage(`Checkpoint creado para store "${storeName}"`);
    } catch (err: unknown) {
      await onAlert('Persistencia', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRollbackBackup = async (backupId: string) => {
    const ok = await onConfirm(
      'Restaurar respaldo versionado',
      `¿Restaurar el store al respaldo "${backupId}"? Se verificará primero el SHA-256 del archivo.`,
      'warning'
    );
    if (!ok) return;
    setBusyAction(true);
    try {
      const approvalToken = await requestServerApproval('engineering_migration', {
        backupId,
      });
      const res = await apiFetch('/api/engineering/persistence/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId, approvalToken }),
      });
      const data = await readJsonResponse<{ ok: boolean; error?: string }>(
        res,
        'Error ejecutando rollback.'
      );
      if (!data.ok) {
        throw new Error(data.error || 'Rollback rechazado por integridad.');
      }
      await Promise.all([
        loadWorktreesAndHealth(),
        loadSkills(),
        loadLearnings(),
        loadWorkflows(),
      ]);
      onStatusMessage(`Rollback verificado completado (${backupId})`);
    } catch (err: unknown) {
      await onAlert('Rollback', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRegisterExtension = async () => {
    setBusyAction(true);
    try {
      const parsedManifest = JSON.parse(extManifestJson);
      const res = await apiFetch('/api/engineering/extensions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest: parsedManifest }),
      });
      const data = await readJsonResponse<{ extensions?: ExtensionRecord[] }>(
        res,
        'Manifiesto de extensión inválido.'
      );
      if (data.extensions) setExtensions(data.extensions);
      setShowNewExtForm(false);
      await loadWorktreesAndHealth();
      onStatusMessage('Extensión registrada y validada correctamente');
    } catch (err: unknown) {
      await onAlert('Extensiones', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleExtension = async (ext: ExtensionRecord) => {
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/engineering/extensions/${encodeURIComponent(ext.manifest.id)}/toggle`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: !ext.enabled }),
        }
      );
      const data = await readJsonResponse<{ extensions?: ExtensionRecord[] }>(
        res,
        'No se pudo actualizar el estado de la extensión.'
      );
      if (data.extensions) setExtensions(data.extensions);
      onStatusMessage(
        `${ext.manifest.name}: ${!ext.enabled ? 'habilitada' : 'deshabilitada'}`
      );
    } catch (err: unknown) {
      await onAlert('Extensiones', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemoveExtension = async (ext: ExtensionRecord) => {
    const ok = await onConfirm(
      'Eliminar extensión personalizada',
      `¿Eliminar "${ext.manifest.name}" (${ext.manifest.id}) del registro de extensiones?`,
      'warning'
    );
    if (!ok) return;
    setBusyAction(true);
    try {
      const res = await apiFetch(
        `/api/engineering/extensions/${encodeURIComponent(ext.manifest.id)}`,
        { method: 'DELETE' }
      );
      const data = await readJsonResponse<{ extensions?: ExtensionRecord[] }>(
        res,
        'No se pudo eliminar la extensión.'
      );
      if (data.extensions) setExtensions(data.extensions);
      onStatusMessage(`Extensión "${ext.manifest.id}" eliminada`);
    } catch (err: unknown) {
      await onAlert('Extensiones', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    return skills.filter((s) => {
      if (skillCategoryFilter !== 'all' && s.category !== skillCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.triggers.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [skills, skillCategoryFilter, skillSearch]);

  // Fase 39: índice de skills con tope de caracteres y conteo «N de M»
  // (mismo cálculo compartido que usa el servidor al inyectarlas).
  const skillIndex = useMemo(
    () =>
      buildSkillIndex(
        skills
          .filter((s) => s.status === 'active')
          .map((s) => ({ id: s.id, name: s.name, description: s.description }))
      ),
    [skills]
  );

  const filteredLearnings = useMemo(() => {
    if (learningFilter === 'all') return learnings;
    return learnings.filter((l) => l.state === learningFilter);
  }, [learnings, learningFilter]);

  const navItems: Array<{
    id: EngineeringSection;
    label: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    badge?: string;
  }> = [
    {
      id: 'workflows',
      label: 'Workflows (15)',
      icon: Layers,
      badge: String(workflows.length),
    },
    {
      id: 'skills',
      label: 'Skills (24 cat.)',
      icon: Sparkles,
      badge: `${skills.filter((s) => s.status === 'active').length}/${skills.length}`,
    },
    {
      id: 'learning',
      label: 'Continuous Learning',
      icon: Cpu,
      badge: String(learnings.length),
    },
    {
      id: 'quality',
      label: 'Evaluación & Gates',
      icon: FlaskConical,
      badge: qualityReport ? qualityReport.overallStatus : undefined,
    },
    {
      id: 'security',
      label: 'Security Engine',
      icon: ShieldAlert,
      badge: securityReport ? `${securityReport.findings.length}` : undefined,
    },
    {
      id: 'isolation',
      label: 'Worktrees & Persistencia',
      icon: GitBranch,
      badge: persistenceHealth
        ? persistenceHealth.healthy
          ? 'OK'
          : 'WARN'
        : undefined,
    },
    {
      id: 'extensions',
      label: 'Extensiones',
      icon: Puzzle,
      badge: `${extensions.filter((e) => e.enabled).length}/${extensions.length}`,
    },
  ];

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Header Bar */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-2.5">
        <div className="flex items-center gap-2.5">
          <ShieldCheck size={17} className="text-sky-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              MINATO ENGINEERING CORE
            </h2>
            <p className="text-[11px] text-slate-400">
              Proyecto activo:{' '}
              <span className="font-mono text-slate-300">
                {activeProjectPath || 'Sin proyecto seleccionado'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  active
                    ? 'bg-indigo-500/25 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon size={13} />
                <span>{item.label}</span>
                {item.badge && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-sky-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-7xl space-y-5">
          {/* 1. WORKFLOWS */}
          {section === 'workflows' && (
            <div className="space-y-4">
              <section className="surface-panel rounded-xl border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-[260px] flex-1">
                    <label className="text-[12px] font-medium text-slate-300">
                      Objetivo del workflow de ingeniería
                    </label>
                    <input
                      type="text"
                      value={workflowObjective}
                      onChange={(e) => setWorkflowObjective(e.target.value)}
                      placeholder="Ej. Auditar seguridad, validar TypeScript/tests o planificar refactor de módulos..."
                      className="field-input mt-1 w-full text-[12px]"
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1.5 text-[12px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={wfSubprocessChecks}
                        onChange={(e) => setWfSubprocessChecks(e.target.checked)}
                        className="h-3.5 w-3.5 accent-sky-400"
                      />
                      Subprocesos reales (lint / tsc / test / build)
                    </label>
                    <label
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-[12px] ${
                        wfAllowWrite
                          ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={wfAllowWrite}
                        onChange={(e) => setWfAllowWrite(e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-400"
                      />
                      Autorizar modificación controlada
                    </label>
                    {wfAllowWrite && (
                      <label className="flex cursor-pointer items-center gap-2 rounded-md border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-[12px] text-indigo-200">
                        <input
                          type="checkbox"
                          checked={wfUseWorktree}
                          onChange={(e) => setWfUseWorktree(e.target.checked)}
                          className="h-3.5 w-3.5 accent-indigo-400"
                        />
                        Aislar en Git Worktree
                      </label>
                    )}
                  </div>
                </div>
              </section>

              <section className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {workflows.map((wf) => {
                  const isRunning = runningWorkflowId === wf.id;
                  return (
                    <div
                      key={wf.id}
                      className="surface-panel flex flex-col justify-between rounded-xl border p-4"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold uppercase text-sky-300">
                            /{wf.id}
                          </span>
                          <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                            {wf.recommendedRoutingProfile}
                          </span>
                        </div>
                        <h3 className="mt-1 text-[14px] font-semibold text-slate-100">
                          {wf.name}
                        </h3>
                        <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                          {wf.description}
                        </p>
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          {wf.phases.map((p) => (
                            <span
                              key={p}
                              className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5">
                        <span className="text-[11px] text-slate-400">
                          {wf.steps.length} paso(s) ·{' '}
                          {wf.mutatesFiles
                            ? wfAllowWrite
                              ? 'Escritura autorizada'
                              : 'Propuesta / Aprobación'
                            : 'Lectura/Análisis'}
                        </span>
                        <button
                          type="button"
                          disabled={Boolean(runningWorkflowId)}
                          onClick={() => handleRunWorkflow(wf.id)}
                          className="btn-base btn-primary py-1 text-[12px]"
                        >
                          {isRunning ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Play size={12} />
                          )}
                          {isRunning ? 'Ejecutando...' : 'Ejecutar'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>

              {workflowRuns.length > 0 && (
                <section className="surface-panel rounded-xl border p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-[14px] font-semibold text-slate-100">
                      Historial reciente de Workflows ({workflowRuns.length})
                    </h3>
                    <button
                      type="button"
                      onClick={loadWorkflows}
                      className="btn-base py-1 text-[12px]"
                    >
                      <RefreshCw size={12} />
                      Actualizar
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {workflowRuns.slice(0, 10).map((run) => (
                      <div
                        key={run.id}
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-[12px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-sky-300">
                              /{run.workflowId}
                            </span>
                            <span className="text-slate-200">{run.objective}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            {run.status === 'running' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleWorkflowControl(run.id, 'pause')}
                                  className="btn-base px-2 py-0.5 text-[11px]"
                                >
                                  <Pause size={11} />
                                  Pausar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleWorkflowControl(run.id, 'cancel')}
                                  className="btn-base btn-danger px-2 py-0.5 text-[11px]"
                                >
                                  <Square size={11} />
                                  Cancelar
                                </button>
                              </>
                            )}
                            {run.status === 'paused' && (
                              <button
                                type="button"
                                onClick={() => handleWorkflowControl(run.id, 'resume')}
                                className="btn-base px-2 py-0.5 text-[11px] text-emerald-300"
                              >
                                <Play size={11} />
                                Reanudar
                              </button>
                            )}
                            <span
                              className={`font-mono text-[11px] ${
                                run.status === 'completed'
                                  ? 'text-emerald-400'
                                  : run.status === 'failed'
                                    ? 'text-rose-400'
                                    : 'text-amber-300'
                              }`}
                            >
                              {run.status}
                            </span>
                          </div>
                        </div>
                        {run.artifactSummary && (
                          <div className="mt-1 text-[12px] text-slate-300">
                            {run.artifactSummary}
                          </div>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                          <span>Fase: {run.currentPhase}</span>
                          {run.approvalState && (
                            <span>· Aprobación: {run.approvalState}</span>
                          )}
                          {run.qualityGateReportId && (
                            <span className="text-sky-300">
                              · Gate: {run.qualityGateReportId}
                            </span>
                          )}
                          {run.touchedFiles && run.touchedFiles.length > 0 && (
                            <span className="text-emerald-300">
                              · Tocados ({run.touchedFiles.length}): {run.touchedFiles.join(', ')}
                            </span>
                          )}
                        </div>
                        {run.steps.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {run.steps.map((st) => (
                              <span
                                key={st.stepId}
                                title={st.summary}
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                  st.status === 'completed'
                                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                    : st.status === 'failed'
                                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                                      : 'border-slate-700 bg-slate-900 text-slate-400'
                                }`}
                              >
                                {st.title}: {st.status}
                              </span>
                            ))}
                          </div>
                        )}
                        {run.preparedChanges && run.preparedChanges.length > 0 && (
                          <div className="mt-2 space-y-1 border-t border-slate-800 pt-1.5">
                            <div className="text-[11px] font-medium text-sky-300">
                              Cambios preparados / parche SHA-256 ({run.preparedChanges.length})
                            </div>
                            {run.preparedChanges.slice(0, 3).map((pc, idx) => (
                              <details
                                key={`${pc.path}-${idx}`}
                                className="rounded border border-slate-800 bg-slate-950/70 px-2 py-1"
                              >
                                <summary className="cursor-pointer font-mono text-[11px] text-slate-200">
                                  [{pc.action}] {pc.path} ·{' '}
                                  <span
                                    className={
                                      pc.applied ? 'text-emerald-300' : 'text-amber-300'
                                    }
                                  >
                                    {pc.applied ? 'aplicado' : 'staged'}
                                  </span>
                                  {pc.patchHash ? ` · ${pc.patchHash.slice(0, 10)}` : ''}
                                </summary>
                                <pre className="mt-1 max-h-36 overflow-auto font-mono text-[10px] text-slate-400">
                                  {pc.diff}
                                </pre>
                              </details>
                            ))}
                          </div>
                        )}
                        {run.logs.length > 0 && (
                          <div className="mt-2 max-h-28 space-y-0.5 overflow-y-auto border-t border-slate-800 pt-1.5 font-mono text-[11px] text-slate-400">
                            {run.logs.map((l, idx) => (
                              <div key={idx}>{l}</div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* 2. SKILLS */}
          {section === 'skills' && (
            <div className="space-y-4">
              <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={skillSearch}
                    onChange={(e) => setSkillSearch(e.target.value)}
                    placeholder="Buscar skill por nombre o trigger..."
                    className="field-input w-64 text-[12px]"
                  />
                  <select
                    value={skillCategoryFilter}
                    onChange={(e) => setSkillCategoryFilter(e.target.value)}
                    className="field-input text-[12px]"
                  >
                    <option value="all">Todas las categorías ({categories.length})</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewSkillForm((v) => !v)}
                    className="btn-base btn-primary py-1.5 text-[12px]"
                  >
                    <Plus size={13} />
                    Nueva Skill
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSkills}
                    className="btn-base py-1.5 text-[12px]"
                  >
                    <Download size={13} />
                    Exportar JSON
                  </button>
                  <label className="btn-base cursor-pointer py-1.5 text-[12px]">
                    <Upload size={13} />
                    Importar JSON
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={handleImportSkillsFile}
                    />
                  </label>
                </div>
              </section>

              <p className="text-[12px] text-slate-400">
                Índice de skills para el contexto de cada agente:{' '}
                <span className="font-semibold text-slate-200">
                  {skillIndex.includedCount} de {skillIndex.totalCount}
                </span>{' '}
                activas dentro del tope de {SKILL_INDEX_MAX_CHARS} caracteres
                ({skillIndex.chars} usados
                {skillIndex.omittedCount > 0
                  ? `; ${skillIndex.omittedCount} quedan fuera del índice por el tope`
                  : ''}
                ). Cada agente recibe solo las skills que le aplican.
              </p>

              {showNewSkillForm && (
                <form
                  onSubmit={handleCreateSkill}
                  className="surface-panel space-y-3 rounded-xl border border-sky-500/35 p-4 text-[12px]"
                >
                  <h3 className="text-[14px] font-semibold text-slate-100">
                    Registrar Skill de Ingeniería
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      required
                      type="text"
                      value={newSkillName}
                      onChange={(e) => setNewSkillName(e.target.value)}
                      placeholder="Nombre (ej. OWASP API Hardening)"
                      className="field-input"
                    />
                    <select
                      value={newSkillCategory}
                      onChange={(e) =>
                        setNewSkillCategory(e.target.value as SkillCategory)
                      }
                      className="field-input"
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    required
                    type="text"
                    value={newSkillDescription}
                    onChange={(e) => setNewSkillDescription(e.target.value)}
                    placeholder="Descripción corta..."
                    className="field-input w-full"
                  />
                  <input
                    type="text"
                    value={newSkillTriggers}
                    onChange={(e) => setNewSkillTriggers(e.target.value)}
                    placeholder="Triggers separados por coma (ej. auth, jwt, rate limit)"
                    className="field-input w-full"
                  />
                  <textarea
                    required
                    rows={3}
                    value={newSkillInstructions}
                    onChange={(e) => setNewSkillInstructions(e.target.value)}
                    placeholder="Instrucciones técnicas accionables que se inyectarán selectivamente..."
                    className="field-input w-full"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewSkillForm(false)}
                      className="btn-base"
                    >
                      Cancelar
                    </button>
                    <button type="submit" className="btn-base btn-primary">
                      Guardar Skill
                    </button>
                  </div>
                </form>
              )}

              <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredSkills.map((sk) => (
                  <div
                    key={sk.id}
                    className="surface-panel flex flex-col justify-between rounded-xl border p-4 text-[12px]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-100">
                              {sk.name}
                            </span>
                            <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                              {sk.category}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              v{sk.version}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-400">{sk.description}</p>
                        </div>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            sk.status === 'active'
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                              : sk.status === 'inactive'
                                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                                : 'border-slate-700 bg-slate-900 text-slate-400'
                          }`}
                        >
                          {sk.status}
                        </span>
                      </div>

                      <div className="mt-1.5 text-[11px] text-slate-400">
                        Alcance:{' '}
                        {sk.repoScope?.kind === 'repo'
                          ? `solo repo ${sk.repoScope.repoId}`
                          : 'global'}
                        {' · '}Reúsos: {sk.reuseCount ?? sk.usageCount}
                        {sk.provenance
                          ? ` · Procedencia: ${sk.provenance.source} (${sk.provenance.sourceKind})${sk.provenance.author ? ` · ${sk.provenance.author}` : ''} · refinada ${sk.provenance.refinedAt.slice(0, 10)}`
                          : ''}
                        {sk.scripts && sk.scripts.length > 0
                          ? ` · Scripts declarados: ${sk.scripts.join(', ')} (aprobación requerida)`
                          : ''}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {sk.triggers.slice(0, 6).map((t) => (
                          <span
                            key={t}
                            className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                          >
                            #{t}
                          </span>
                        ))}
                        {(sk.negativeTriggers || []).slice(0, 4).map((t) => (
                          <span
                            key={`neg-${t}`}
                            className="rounded bg-rose-950 px-1.5 py-0.5 font-mono text-[10px] text-rose-300"
                          >
                            !{t}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11px]">
                      <div className="font-mono text-slate-400">
                        Usos: {sk.usageCount}
                        {sk.lastTestResult && (
                          <span
                            className={`ml-2 ${
                              sk.lastTestResult.passed ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            · Self-test: {sk.lastTestResult.passed ? 'PASS' : 'FAIL'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTestSkill(sk)}
                          className="btn-base px-2 py-0.5 text-[11px]"
                        >
                          Self-Test
                        </button>
                        {sk.status === 'staged' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSkillProposal(sk, 'approve-proposal')}
                              className="btn-base px-2 py-0.5 text-[11px] text-emerald-300"
                            >
                              Aprobar propuesta
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSkillProposal(sk, 'reject-proposal')}
                              className="btn-base btn-danger px-2 py-0.5 text-[11px]"
                            >
                              Rechazar
                            </button>
                          </>
                        )}
                        <select
                          value={sk.status}
                          onChange={(e) =>
                            handleToggleSkillStatus(
                              sk,
                              e.target.value as 'active' | 'inactive' | 'deprecated'
                            )
                          }
                          aria-label={`Estado de ${sk.name}`}
                          className="field-input py-0.5 text-[11px]"
                        >
                          {sk.status === 'staged' && (
                            <option value="staged">Propuesta (staged)</option>
                          )}
                          <option value="active">Activa</option>
                          <option value="inactive">Inactiva</option>
                          <option value="deprecated">Deprecada</option>
                        </select>
                      </div>
                    </div>
                  </div>
                ))}
              </section>
            </div>
          )}

          {/* 3. CONTINUOUS LEARNING */}
          {section === 'learning' && (
            <div className="space-y-4">
              <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    ['all', 'Candidate', 'Evaluating', 'Approved', 'Rejected', 'Deprecated'] as const
                  ).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setLearningFilter(st)}
                      className={`rounded-md border px-2.5 py-1 text-[12px] font-medium ${
                        learningFilter === st
                          ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-slate-400'
                      }`}
                    >
                      {st === 'all' ? 'Todos' : st}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewLearningForm((v) => !v)}
                  className="btn-base btn-primary py-1.5 text-[12px]"
                >
                  <Plus size={13} />
                  Registrar candidato
                </button>
              </section>

              {showNewLearningForm && (
                <form
                  onSubmit={handleRecordLearning}
                  className="surface-panel space-y-3 rounded-xl border border-sky-500/35 p-4 text-[12px]"
                >
                  <h3 className="text-[14px] font-semibold text-slate-100">
                    Nuevo Aprendizaje Candidato (flujo obligatorio de evaluación)
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      required
                      type="text"
                      value={newLearningTitle}
                      onChange={(e) => setNewLearningTitle(e.target.value)}
                      placeholder="Título breve del patrón..."
                      className="field-input"
                    />
                    <input
                      required
                      type="text"
                      value={newLearningTrigger}
                      onChange={(e) => setNewLearningTrigger(e.target.value)}
                      placeholder="Trigger / señal de error o contexto..."
                      className="field-input"
                    />
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={newLearningPattern}
                    onChange={(e) => setNewLearningPattern(e.target.value)}
                    placeholder="Patrón recurrente observado..."
                    className="field-input w-full"
                  />
                  <textarea
                    required
                    rows={2}
                    value={newLearningAction}
                    onChange={(e) => setNewLearningAction(e.target.value)}
                    placeholder="Acción recomendada verificada..."
                    className="field-input w-full"
                  />
                  <textarea
                    required
                    rows={2}
                    value={newLearningEvidence}
                    onChange={(e) => setNewLearningEvidence(e.target.value)}
                    placeholder="Evidencia observada (una línea por referencia)..."
                    className="field-input w-full"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewLearningForm(false)}
                      className="btn-base"
                    >
                      Cancelar
                    </button>
                    <button type="submit" className="btn-base btn-primary">
                      Guardar candidato
                    </button>
                  </div>
                </form>
              )}

              {filteredLearnings.length === 0 ? (
                <div className="surface-panel rounded-xl border border-dashed p-8 text-center text-[12px] text-slate-400">
                  No hay aprendizajes registrados en este estado. Se capturan automáticamente al finalizar ejecuciones o reparaciones del supervisor, o manualmente arriba.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredLearnings.map((l) => (
                    <div
                      key={l.id}
                      className="surface-panel rounded-xl border p-4 text-[12px]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-100">
                              {l.title}
                            </span>
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${LEARNING_BADGE[l.state]}`}
                            >
                              {l.state}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              Confianza: {(l.confidence * 100).toFixed(0)}% · Frecuencia: {l.frequency}x
                            </span>
                          </div>
                          <p className="mt-1 text-slate-300">{l.pattern}</p>
                          <p className="mt-1 text-sky-300">
                            Acción recomendada: {l.recommendedAction}
                          </p>
                          <div className="mt-1.5 text-[11px] text-slate-400">
                            Evidencia: {l.evidence.join(' | ')}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-400">
                            Alcance:{' '}
                            {l.repoScope?.kind === 'repo'
                              ? `solo repo ${l.repoScope.repoId}`
                              : l.repoScope?.kind === 'global'
                                ? 'global'
                                : 'sin alcance declarado (no se inyecta)'}
                            {' · '}Reúsos: {l.reuseCount ?? 0}
                            {l.provenance
                              ? ` · Procedencia: ${l.provenance.source} (${l.provenance.sourceKind})${l.provenance.author ? ` · ${l.provenance.author}` : ''} · ${l.provenance.createdAt.slice(0, 10)}`
                              : ''}
                            {l.state !== 'Approved'
                              ? ' · Propuesta pendiente: no se inyecta hasta aprobarla.'
                              : ''}
                          </div>
                          {l.evaluationNotes && (
                            <div className="mt-1 text-[11px] text-amber-300">
                              Evaluación: {l.evaluationNotes}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {(l.state === 'Candidate' || l.state === 'Evaluating') && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleLearningAction(l, 'evaluate')}
                                className="btn-base px-2 py-1 text-[11px]"
                              >
                                Evaluar
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleLearningAction(l, 'approve', 'project')
                                }
                                className="btn-base px-2 py-1 text-[11px] text-emerald-300"
                              >
                                Promover a Proyecto
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleLearningAction(l, 'approve', 'global')
                                }
                                className="btn-base px-2 py-1 text-[11px] text-sky-300"
                              >
                                Promover a Global
                              </button>
                              <button
                                type="button"
                                onClick={() => handleLearningAction(l, 'reject')}
                                className="btn-base btn-danger px-2 py-1 text-[11px]"
                              >
                                Rechazar
                              </button>
                            </>
                          )}
                          {l.state === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => handleLearningAction(l, 'revert')}
                              className="btn-base btn-danger px-2 py-1 text-[11px]"
                            >
                              <RotateCcw size={11} />
                              Revertir promoción
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 4. EVALUATIONS & QUALITY GATES */}
          {section === 'quality' && (
            <QualitySection
              gateSubprocessChecks={gateSubprocessChecks}
              setGateSubprocessChecks={setGateSubprocessChecks}
              runningGates={runningGates}
              handleRunQualityGates={handleRunQualityGates}
              qualityReport={qualityReport}
              runningEvals={runningEvals}
              handleRunEvalSuite={handleRunEvalSuite}
              evalComparison={evalComparison}
              evalRuns={evalRuns}
            />
          )}

          {/* 5. SECURITY ENGINE */}
          {section === 'security' && (
            <SecuritySection
              runningAudit={runningAudit}
              handleRunSecurityAudit={handleRunSecurityAudit}
              securityReport={securityReport}
            />
          )}

          {/* 6. WORKTREES & VERSIONED PERSISTENCE */}
          {section === 'isolation' && (
            <IsolationSection
              loadWorktreesAndHealth={loadWorktreesAndHealth}
              worktreeAvailability={worktreeAvailability}
              worktreeTaskLabel={worktreeTaskLabel}
              setWorktreeTaskLabel={setWorktreeTaskLabel}
              busyAction={busyAction}
              handleCreateWorktree={handleCreateWorktree}
              worktrees={worktrees}
              handleDiffWorktree={handleDiffWorktree}
              handleMergeWorktree={handleMergeWorktree}
              handleCleanupWorktree={handleCleanupWorktree}
              worktreeDiff={worktreeDiff}
              setWorktreeDiff={setWorktreeDiff}
              persistenceHealth={persistenceHealth}
              handleCreateBackup={handleCreateBackup}
              handleRollbackBackup={handleRollbackBackup}
            />
          )}

          {/* 7. FORMAL EXTENSION & REAL MCP CONNECTORS */}
          {section === 'extensions' && (
            <ExtensionsSection
              mcpServers={mcpServers}
              loadMcp={loadMcp}
              setShowNewMcpForm={setShowNewMcpForm}
              showNewMcpForm={showNewMcpForm}
              handleSaveMcpServer={handleSaveMcpServer}
              mcpName={mcpName}
              setMcpName={setMcpName}
              mcpEndpointUrl={mcpEndpointUrl}
              setMcpEndpointUrl={setMcpEndpointUrl}
              mcpTransport={mcpTransport}
              setMcpTransport={setMcpTransport}
              mcpBearerToken={mcpBearerToken}
              setMcpBearerToken={setMcpBearerToken}
              busyAction={busyAction}
              mcpToolArgsJson={mcpToolArgsJson}
              setMcpToolArgsJson={setMcpToolArgsJson}
              handleDisconnectMcp={handleDisconnectMcp}
              handleConnectMcp={handleConnectMcp}
              handleDeleteMcp={handleDeleteMcp}
              handleCallMcpTool={handleCallMcpTool}
              handleReadMcpResource={handleReadMcpResource}
              mcpOutput={mcpOutput}
              mcpActivity={mcpActivity}
              extensions={extensions}
              loadExtensions={loadExtensions}
              setShowNewExtForm={setShowNewExtForm}
              showNewExtForm={showNewExtForm}
              extManifestJson={extManifestJson}
              setExtManifestJson={setExtManifestJson}
              handleRegisterExtension={handleRegisterExtension}
              handleToggleExtension={handleToggleExtension}
              handleRemoveExtension={handleRemoveExtension}
            />
          )}
        </div>
      </div>
    </div>
  );
}

