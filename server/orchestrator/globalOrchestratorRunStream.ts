// GlobalOrchestrator (capa runStream): método único de ejecución del chat global. Supera el objetivo de ~2.500 líneas porque es un solo método inseparable sin reescribir su lógica de cierres/estado local; partirlo exige extracción de fases con pruebas de caracterización adicionales (documentado en el plan).
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { AgentProfile, AiErrorCategory, AutonomousTeamMemberPlan, CoordinationMode, ExecutionProviderSwitch, GlobalAgentExecution, GlobalChatRound, GlobalChatRun, OrchestratorStageId, ProjectContinuityCheckpointSummary, RecoveryEvent, TaskCheckpointRecord, TaskRecord, TeamAdaptationEvent, TokenUsageBreakdown } from '../types.ts';
import crypto from 'node:crypto';
import path from 'node:path';
import { buildBlueprintFromWorkspace, classifyGlobalChatIntent, compactTraceForRun } from '../engineering/coordination/globalChatBridge.ts';
import { resolveExecutionContext } from '../engineering/coordination/contextIsolation.ts';
import { inferProjectBlueprint, PROJECT_LIFECYCLE_LABELS, type ProjectLifecycleSnapshot, type ProjectLifecycleStageId } from './projectBlueprint.ts';
import { formatAttachmentsForPrompt } from '../fileAnalyzer.ts';
import fs from 'node:fs';
import { mergeCodeOrTextDocuments, normalizeRelPath, sha256Text, StagedPatchManager } from '../engineering/coordination/integration.ts';
import { redactSecrets } from '../cryptoVault.ts';
import { diagnoseRuntimeError, formatDiagnosticPromptBlock, validateReactAndRouterHealth, type RuntimeErrorDiagnosis } from '../diagnostics/runtimeErrorEngine.ts';
import { applyIncrementalEditsToText, detectIncrementalRepairMode, localizeAffectedFiles, type IncrementalRepairModeDecision, type WorkspaceLocalizationResult } from '../engineering/incrementalRepair.ts';
import { SkillExecutionEngine } from '../autonomous/skillExecutionEngine.ts';
import { type AgentRouteBinding, findCompatibleStandbyReassignment, planUniversalRouting, recordOrchestratorSkillEvidence, summarizeSkillExecutionsForRun } from './intelligentRoutingCoordinator.ts';
import type { SkillExecutionRecord } from '../autonomous/types.ts';
import { performance } from 'node:perf_hooks';
import { inspectProjectDependencies } from '../capabilities/dependencyInspector.ts';
import { buildContinuationPrompt, inspectFileCompleteness, mergeContinuedContent, type ProjectBuildManifest, verifyCrossModuleCompatibility } from '../engineering/incrementalBuilder.ts';
import type { ConsensusProposalInput, EngineeringPhase, EvidenceClassificationKind, RoutingProfile } from '../engineering/types.ts';
import { RunChronometer, stageLabelFor } from '../telemetry/chronometry.ts';
import { buildMultiWaveExecutionDag, buildStructuredExecutionPlan, evaluateMidRunAdaptation, extractNamedInstructionPaths, formatStructuredPlanSummary, matchesDomainPathPattern, ownerPatternsForRole, parseExplicitAgentCountRequest } from './autonomousDirector.ts';
import { checkAgentBudgetExceeded, validateAgentActionPermission } from '../engineering/agents/catalog.ts';
import { repoScopeForProject } from '../engineering/repoIdentity.ts';
import { compactMessagesForBudget, resolveModelContextSpec } from '../contextBudgetManager.ts';
import { classifyAiError, UsageTracker } from '../usageTracker.ts';
import { isManagedHaltedError } from '../providerExecutionBridge.ts';
import { buildClosingReserveSummary } from '../autonomous/agentBudgetManager.ts';
import { runLayeredValidation, runProjectIntegrityInventory, type LayeredValidationReport } from '../engineering/coordination/integrityInventory.ts';
import { healCorruptPackageJsonOnDisk } from '../engineering/codeIntegrity.ts';
import { validateThreeJsProjectStatic } from '../capabilities/toolRegistry.ts';
import { AgentTools } from '../agent.ts';
import { runFunctionalModulesStage, runHttpTestsStage, runIntegrationTestsStage, runTypeScriptCheckStage, type TypeScriptStageResult } from '../engineering/coordination/stageValidators.ts';
import { extractEsbuildPreviewErrorFiles, validatePreviewBundleInWorkspace } from '../capabilities/livePreviewValidator.ts';
import { type ProgressiveRepairEvent } from './progressiveRepairEngine.ts';
import type { StructuredDebateProposal } from '../engineering/consensus/engine.ts';
import { computeHonestLifecycleState } from './projectContinuityMemory.ts';
import { GlobalOrchestratorWorkspaceActionsLayer } from './globalOrchestratorWorkspaceActions.ts';
import type { GlobalChatEvent, GlobalChatRunInput } from './contracts.ts';
import { compactTextForBudget, extractMinatoActions, isPayloadOrRateLimitError, roundContradictionsCount } from './actions.ts';
import { buildSkillIndex, compactContextIfOverThreshold, decayHistory, type CompactionResult } from '../../shared/contextBudget.ts';
import { deriveValidationStepVerdicts } from '../../shared/doctorExecution.ts';
import { ActiveRunControl, RunInspectionCache, stripThinkAndExtractJson, tryParseRelaxedJson } from './runSupport.ts';
import {
  buildHonestSynthesisHeader,
  buildSharedRunPlan,
  canCertifyDelivery,
  captureFrozenContractFromOutput,
  evaluateCompletionEvidence,
  formatSharedRunPlanForAgent,
  frozenContractOutputErrors,
  sha256OfContent,
  updateSharedPlanTask,
} from './sharedRunPlan.ts';
import { CONTRACT_ARTIFACT_PATH } from './frozenContract.ts';
import {
  buildQualityRepairPlan,
  buildReauditInstruction,
  compareByCriticalPath,
  detectCriticalQualityFindings,
  qualityGateVerdict,
  type CriticalQualityFinding,
  type QualityRepairPlan,
} from './qualityBarrier.ts';
import { buildDeliveryChecklist, decideHeartbeat, hashContent, REPAIR_PLAYBOOK } from './coordinationPhysical.ts';
import { buildAgentContractPrompt, buildStrictRetryPrompt, decideStrictAgentRetry, MAX_STRICT_AGENT_RETRIES, temperatureForAgent, validateAgentOutputContract, writerClaimsCompletion } from './agentStrictContract.ts';
import {
  buildFinalRepairInstruction,
  collectPendingOwnershipWork,
  decideOwnerReplacement,
  OWNER_DOWN_STATUSES,
} from './ownershipRecovery.ts';
import {
  decidePatchFormatRetry,
  decidePlaceholderRetry,
  decideRequestedCheckRetry,
  decideRewriteConversionRetry,
  extractRequestedChecks,
  isPlaceholderFileContent,
  sanitizeSynthesis,
  verifyRequestedChecks,
} from './minimalScopeGuards.ts';
import {
  decideMetadataOnlyRetry,
  resolveRunMode,
  shouldOverrideClassification,
} from '../../shared/runModes.ts';
import {
  RECRUITED_CALL_BONUS,
  effectiveMaxCalls,
} from '../../shared/studioSettings.ts';
import { buildGreenfieldScaffold, writeGreenfieldScaffold } from './greenfieldScaffold.ts';
import {
  captureRunFileInventory,
  verifyAndRestoreMissingFiles,
  type RunFileInventory,
} from './runFileGuard.ts';

export abstract class GlobalOrchestratorRunStreamLayer extends GlobalOrchestratorWorkspaceActionsLayer {
  async *runStream(
    input: GlobalChatRunInput,
    externalSignal?: AbortSignal
  ): AsyncGenerator<GlobalChatEvent> {
    const ownerUid = input.ownerUid?.trim() || 'local';
    const settings = this.studioStore.getSettings(ownerUid);
    const freeModeOnly = settings.freeModeOnly;
    const allowPaid = Boolean(input.allowPaid);
    const coordinationMode: CoordinationMode = input.coordinationMode || 'auto';
    const isBuildInstruction =
      /\b(crea|construye|desarrolla|implementa|genera|dise[ñn]a(?:\s+e\s+implementa)?|programa|escribe\s+(?:un|una|el|la|c[oó]digo)|build|create|develop|implement|design|cli|backend|frontend|full[\s-]?stack|api|three\.?js|webgl|3d|simulador(?:\s+educativo)?|plataforma\s+acad[eé]mica|sistema\s+administrativo|base\s+de\s+datos|esquema\s+sql|videojuego|aplicaci[oó]n|app|dashboard|panel\s+administrativo|lms|campus\s+virtual)\b/i.test(
        input.instruction
      );
    const isRepairInstruction =
      /\b(arregla|corrige|repara|soluciona|fix|bug|debug|error|falla|no\s+compila|no\s+carga|no\s+funciona|is\s+null|typeerror|referenceerror|syntaxerror|usecontext|invalid\s+hook|failed\s+to\s+resolve\s+import|ts\d{4})\b/i.test(
        input.instruction
      ) &&
      !/\b(desde\s+cero|from\s+scratch)\b/i.test(input.instruction);
    const isNewStandaloneCreation =
      !isRepairInstruction &&
      /\b(?:(?:crea|construye|desarrolla|genera|implementa|dise[ñn]a(?:\s+e\s+implementa)?|build|create|develop|design)(?:\s+desde\s+cero|\s+from\s+scratch)?\s+(?:un|una|el|la|nuevo|nueva|a|an)\s+(?:aplicaci[oó]n|app|sistema|plataforma|proyecto|web|p[aá]gina|sitio|landing|portafolio|tienda|e[\s-]?commerce|marketplace|videojuego|juego|simulador|base\s+de\s+datos|esquema\s+sql|herramienta|cli|backend|api|servicio|dashboard|crm|erp|saas|automatizaci[oó]n|librer[ií]a|sdk|experiencia|lms)|desde\s+cero\s+(?:un|una)\s+(?:aplicaci[oó]n|app|sistema|plataforma|proyecto|web|p[aá]gina|tienda|api|base\s+de\s+datos|simulador))\b/i.test(
        input.instruction
      ) &&
      !/\b(proyecto\s+activo|este\s+proyecto|proyecto\s+actual|current\s+project|en\s+el\s+workspace\s+actual)\b/i.test(
        input.instruction
      );
    const sessionId = input.sessionId?.trim() || `gsess-${crypto.randomUUID().slice(0, 8)}`;
    const existingSession = this.studioStore.getGlobalSession(sessionId, ownerUid);
    const inputProjectId = input.projectId?.trim() || '';
    const inputProjectPath = input.projectPath?.trim() || '';
    const operationIntent = input.operationIntent;

    if (
      existingSession?.projectId &&
      inputProjectId &&
      existingSession.projectId !== inputProjectId
    ) {
      throw new Error(
        `Conflicto de aislamiento: la sesión "${sessionId}" está vinculada a "${existingSession.projectName || existingSession.projectId}" (${existingSession.projectId}) y no puede operar sobre "${inputProjectId}". Usa «Nuevo proyecto» o «Reiniciar Chat Global».`
      );
    }

    if (
      operationIntent === 'new_project' &&
      existingSession?.projectId &&
      existingSession.projectBindingMode === 'update_project'
    ) {
      throw new Error(
        `Conflicto de aislamiento: esta sesión está vinculada a la actualización de "${existingSession.projectName || existingSession.projectId}". Usa «Nuevo proyecto» para abrir una sesión limpia e independiente.`
      );
    }

    let verifiedProjectId = '';
    let verifiedProjectPath = '';
    if (operationIntent === 'update_project') {
      const targetKey =
        inputProjectId ||
        inputProjectPath ||
        existingSession?.projectId ||
        existingSession?.projectPath ||
        '';
      if (!targetKey) {
        throw new Error(
          'Debes seleccionar explícitamente un proyecto existente mediante «Actualizar proyecto» antes de modificarlo.'
        );
      }
      const verifiedRec =
        typeof this.workspace.verifyProjectIdentity === 'function'
          ? this.workspace.verifyProjectIdentity(
              targetKey,
              inputProjectPath || existingSession?.projectPath || undefined,
              ownerUid
            )
          : undefined;
      verifiedProjectId = verifiedRec?.projectId || inputProjectId || existingSession?.projectId || '';
      verifiedProjectPath = verifiedRec?.path || inputProjectPath || existingSession?.projectPath || '';
    } else if (operationIntent === 'new_project') {
      if (existingSession?.projectBindingMode === 'new_project' && existingSession.projectId) {
        const verifiedRec =
          typeof this.workspace.verifyProjectIdentity === 'function'
            ? this.workspace.verifyProjectIdentity(
                existingSession.projectId,
                inputProjectPath || existingSession.projectPath || undefined,
                ownerUid
              )
            : undefined;
        verifiedProjectId = verifiedRec?.projectId || existingSession.projectId;
        verifiedProjectPath = verifiedRec?.path || existingSession.projectPath;
      } else {
        verifiedProjectId = '';
        verifiedProjectPath = '';
      }
    } else if (operationIntent === 'unselected') {
      verifiedProjectId = '';
      verifiedProjectPath = '';
    } else {
      verifiedProjectId = inputProjectId || '';
      verifiedProjectPath = inputProjectPath || '';
      if (verifiedProjectId && typeof this.workspace.verifyProjectIdentity === 'function') {
        const verifiedRec = this.workspace.verifyProjectIdentity(
          verifiedProjectId,
          verifiedProjectPath || undefined,
          ownerUid
        );
        verifiedProjectId = verifiedRec.projectId;
        verifiedProjectPath = verifiedRec.path;
      }
    }

    const hasActiveProjectForIntent =
      operationIntent === 'unselected' || operationIntent === 'new_project'
        ? Boolean(verifiedProjectPath)
        : Boolean(verifiedProjectPath || this.workspace.getActivePath(ownerUid));

    const intent = classifyGlobalChatIntent(input.instruction, {
      hasAttachments: Boolean(input.attachmentIds && input.attachmentIds.length > 0),
      hasDocuments: Boolean(input.documentIds && input.documentIds.length > 0),
      hasActiveProject: hasActiveProjectForIntent,
      explicitAllowWrite: input.allowWorkspaceWrite,
    });
    const rawAllowWrite =
      input.allowWorkspaceWrite !== undefined
        ? Boolean(input.allowWorkspaceWrite)
        : isBuildInstruction || intent.allowsWorkspaceWriteByDefault;
    // Block automatic writes when instruction targets protected files, destructive ops, or remote deployment
    let allowWorkspaceWrite = intent.requiresApproval ? false : rawAllowWrite;
    const runId = `grun-${crypto.randomUUID().slice(0, 10)}`;
    const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;

    const allCatalogAgents = this.studioStore.listAgents(ownerUid);
    const requestedAgents = input.agentIds
      .map((id) => this.studioStore.getAgent(id, ownerUid))
      .filter((a): a is AgentProfile => Boolean(a));

    const selectionScope: 'catalog' | 'selected' =
      input.selectionScope ||
      (input.agentIds.length === 0 || (coordinationMode === 'auto' && input.agentIds.length >= 4)
        ? 'catalog'
        : 'selected');

    if (selectionScope === 'selected' && coordinationMode === 'manual' && requestedAgents.length === 0) {
      throw new Error('En modo manual selecciona al menos un agente válido.');
    }

    const explicitProjectInput = verifiedProjectPath;
    const executionContext = resolveExecutionContext({
      instruction: input.instruction,
      ownerUid,
      explicitProjectPath: explicitProjectInput || undefined,
      explicitProjectId: verifiedProjectId || undefined,
      operationIntent,
      intentKind: intent.kind,
      isNewStandaloneCreation:
        operationIntent === 'new_project' ? true : isNewStandaloneCreation,
      allowWorkspaceWrite,
      authorizeProject: (candidatePath, uid) =>
        this.workspace.activeRoot(candidatePath, uid),
      getActiveProjectPath: (uid) => this.workspace.getActivePath(uid) || '',
      requestedMemoryScopes: input.memoryScopes,
    });
    let projectPath = executionContext.projectPath;
    if (!executionContext.authorizedWrite) {
      allowWorkspaceWrite = false;
    }
    if (executionContext.mode === 'EXPLICIT_PATH_CONTEXT' && projectPath) {
      this.workspace.authorizeProject(projectPath, ownerUid);
      if (allowWorkspaceWrite && typeof this.workspace.verifyProjectIdentity === 'function' && verifiedProjectId) {
        this.workspace.verifyProjectIdentity(verifiedProjectId, projectPath, ownerUid, {
          requireWritable: true,
        });
      }
    }
    if (executionContext.requiresProjectClarification) {
      throw new Error(
        operationIntent === 'unselected'
          ? 'No hay ningún proyecto seleccionado en Chat Global. Elige «Nuevo proyecto» para crear uno independiente o «Actualizar proyecto» para seleccionar uno existente.'
          : 'No hay un proyecto activo seleccionado. Indica explícitamente qué proyecto deseas abrir o la ruta del proyecto antes de continuar.'
      );
    }
    const activeBase = projectPath ? path.basename(projectPath) : '';
    const shouldCreateIsolatedSandbox =
      operationIntent !== 'update_project' &&
      allowWorkspaceWrite &&
      executionContext.mode === 'NEW_PROJECT_CONTEXT' &&
      (!projectPath ||
        activeBase === 'minato-demo-api' ||
        activeBase.startsWith('minato-'));

    let projectLifecycle: ProjectLifecycleSnapshot | undefined;
    const syncLifecycle = (
      stage: ProjectLifecycleStageId,
      progressPct: number,
      extra?: Partial<ProjectLifecycleSnapshot>
    ): ProjectLifecycleSnapshot | undefined => {
      if (!projectLifecycle) return undefined;
      const completedSet = new Set(projectLifecycle.completedStages);
      if (projectLifecycle.stage !== stage && projectLifecycle.stage !== 'CON_ERRORES') {
        completedSet.add(projectLifecycle.stage);
      }
      if (stage === 'COMPLETADO') completedSet.add('COMPLETADO');
      projectLifecycle = {
        ...projectLifecycle,
        ...extra,
        stage,
        stageLabel: PROJECT_LIFECYCLE_LABELS[stage],
        completedStages: Array.from(completedSet),
        // Fase 30: progreso honesto, puede bajar; 100 solo al completar.
        progressPct: stage === 'COMPLETADO' ? 100 : Math.min(99, Math.max(0, Math.round(progressPct))),
      };
      return projectLifecycle;
    };

    if (shouldCreateIsolatedSandbox) {
      let existingProjectNames: string[] = [];
      try {
        if (typeof this.workspace.listProjectRecords === 'function') {
          existingProjectNames = this.workspace
            .listProjectRecords(ownerUid, { includeArchived: true, includeTrashed: true })
            .map((p) => p.name);
        }
      } catch {
        existingProjectNames = [];
      }
      const blueprint = inferProjectBlueprint(input.instruction, {
        existingProjectNames,
        hasExplicitProjectPath: Boolean(explicitProjectInput),
        isNewStandaloneCreation: true,
        isRepairInstruction: false,
      });
      const resolvedNewName = input.projectName?.trim() || blueprint.name;

      if (typeof this.workspace.createStructuredProject === 'function') {
        const createdRecord = this.workspace.createStructuredProject(
          {
            name: resolvedNewName,
            description: blueprint.description,
            goal: blueprint.goal,
            projectType: blueprint.projectType,
            techStack: blueprint.techStack,
            customInstructions: blueprint.customInstructions,
          },
          ownerUid
        );
        projectPath = createdRecord.path;
        verifiedProjectId = createdRecord.projectId;
        projectLifecycle = {
          projectId: createdRecord.projectId,
          name: createdRecord.name,
          path: createdRecord.path,
          projectType: createdRecord.projectType,
          displayType: blueprint.displayType,
          templateId: blueprint.templateId,
          templateLabel: blueprint.templateLabel,
          description: createdRecord.description,
          goal: createdRecord.goal,
          techStack: createdRecord.techStack,
          customInstructions: createdRecord.customInstructions,
          status: 'En desarrollo',
          creationMode: blueprint.creationMode,
          stage: 'CREANDO_PROYECTO',
          stageLabel: PROJECT_LIFECYCLE_LABELS.CREANDO_PROYECTO,
          completedStages: ['CREANDO_PROYECTO'],
          progressPct: 12,
          createdAt: createdRecord.createdAt,
          autoCreated: true,
          filesGeneratedCount: 0,
          activeAgentsCount: 0,
        };
        this.studioStore.upsertGlobalSession({
          id: sessionId,
          ownerUid,
          title: `${createdRecord.name} · Chat Global`,
          projectId: createdRecord.projectId,
          projectName: createdRecord.name,
          projectPath: createdRecord.path,
          projectBindingMode: 'new_project',
          mode: input.mode,
          maxRounds: input.maxRounds,
          freeModeOnly,
        });
        if (typeof this.workspace.flushArtifactOutbox === 'function') {
          void this.workspace.flushArtifactOutbox({
            ownerUid,
            projectId: createdRecord.projectId,
          });
        }
        try {
          if (typeof this.workspace.updateProjectMetadata === 'function') {
            this.workspace.updateProjectMetadata(
              createdRecord.projectId,
              {
                status: 'En desarrollo',
                lastAgentAction: 'Creado automáticamente en sesión aislada de Chat Global',
              },
              ownerUid
            );
          }
        } catch {
          // non-fatal status transition safeguard
        }
      } else {
        const suffix = runId.slice(-4);
        const sandboxSlug = `minato-${blueprint.slug || 'project'}-${suffix}`;
        projectPath = this.workspace.createSandboxProject(sandboxSlug, ownerUid, {
          description: blueprint.description,
          type: blueprint.projectType,
          purpose: blueprint.goal,
          language: blueprint.language,
          framework: blueprint.framework,
          packageManager: blueprint.packageManager,
          architecture: 'coordinated-multi-agent',
          status: 'En desarrollo',
        });
        verifiedProjectId = path.basename(projectPath);
        projectLifecycle = {
          projectId: verifiedProjectId,
          name: resolvedNewName,
          path: projectPath,
          projectType: blueprint.projectType,
          displayType: blueprint.displayType,
          templateId: blueprint.templateId,
          templateLabel: blueprint.templateLabel,
          description: blueprint.description,
          goal: blueprint.goal,
          techStack: blueprint.techStack,
          customInstructions: blueprint.customInstructions,
          status: 'En desarrollo',
          creationMode: blueprint.creationMode,
          stage: 'CREANDO_PROYECTO',
          stageLabel: PROJECT_LIFECYCLE_LABELS.CREANDO_PROYECTO,
          completedStages: ['CREANDO_PROYECTO'],
          progressPct: 12,
          createdAt: new Date().toISOString(),
          autoCreated: true,
          filesGeneratedCount: 0,
          activeAgentsCount: 0,
        };
      }
    } else if (projectPath) {
      // Link existing project record if one matches projectPath or verifiedProjectId
      try {
        if (typeof this.workspace.listProjectRecords === 'function') {
          const matched = this.workspace
            .listProjectRecords(ownerUid, { includeArchived: true })
            .find(
              (p) =>
                (verifiedProjectId && p.projectId === verifiedProjectId) ||
                p.path === projectPath ||
                p.projectId === projectPath
            );
          if (matched) {
            verifiedProjectId = matched.projectId;
            const blueprint = inferProjectBlueprint(input.instruction, {
              hasExplicitProjectPath: true,
              isNewStandaloneCreation: false,
              isRepairInstruction,
            });
            projectLifecycle = {
              projectId: matched.projectId,
              name: matched.name,
              path: matched.path,
              projectType: matched.projectType,
              displayType: blueprint.displayType,
              templateId: blueprint.templateId,
              templateLabel: blueprint.templateLabel,
              description: matched.description || blueprint.description,
              goal: matched.goal || blueprint.goal,
              techStack: matched.techStack?.length ? matched.techStack : blueprint.techStack,
              customInstructions: matched.customInstructions || input.instruction,
              status: matched.status,
              creationMode: isRepairInstruction ? 'repair_project' : 'continue_project',
              stage: 'CONFIGURANDO_WORKSPACE',
              stageLabel: PROJECT_LIFECYCLE_LABELS.CONFIGURANDO_WORKSPACE,
              completedStages: [],
              progressPct: 10,
              createdAt: matched.createdAt,
              autoCreated: false,
              filesGeneratedCount: 0,
              activeAgentsCount: 0,
            };
          }
        }
      } catch {
        // non-fatal lookup safeguard
      }
    }
    const uploadedRecords = this.uploadStore.getMany(input.attachmentIds || []);
    const { contextText: uploadsContext, images: inlineImages } =
      formatAttachmentsForPrompt(uploadedRecords);

    const workspaceFilesList =
      projectPath && fs.existsSync(projectPath)
        ? this.workspace.listFiles('', projectPath, 160, ownerUid).map((f) => f.path)
        : [];

    // Fase 14.1: inventario de archivos que existen al empezar la corrida.
    // Al cerrar, ninguno puede haber desaparecido sin borrado explícito
    // aprobado; si falta, se restaura y la entrega se bloquea.
    const runStartInventory: RunFileInventory =
      projectPath && fs.existsSync(projectPath)
        ? captureRunFileInventory(projectPath)
        : { files: new Map(), truncated: false };

    const runAuthority = buildBlueprintFromWorkspace({
      projectPath: projectPath || process.cwd(),
      instruction: input.instruction,
      workspaceFiles: workspaceFilesList,
    });
    if (shouldCreateIsolatedSandbox && projectPath && fs.existsSync(projectPath)) {
      const bp = runAuthority.getBlueprint();
      this.workspace.writeProjectMetadataFile(projectPath, {
        id: projectLifecycle?.projectId || path.basename(projectPath),
        name: projectLifecycle?.name || path.basename(projectPath),
        description: projectLifecycle?.description || input.instruction.slice(0, 280),
        type: projectLifecycle?.projectType || intent.kind,
        purpose: projectLifecycle?.goal || input.instruction.slice(0, 400),
        ownerUid,
        framework: bp.frameworks.map((f) => f.name).join(' + ') || 'modular',
        language: bp.language,
        packageManager: bp.packageManager,
        architecture: 'coordinated-multi-agent',
        dependencies: Object.keys(bp.authorizedDependencies || {}),
        status: 'En desarrollo',
      });
      syncLifecycle('CONFIGURANDO_WORKSPACE', 20);
      if (projectLifecycle) {
        try {
          this.continuityMemory.initializeProject({
            ownerUid,
            projectId: projectLifecycle.projectId,
            projectPath,
            canonicalProjectRoot: projectPath,
            name: projectLifecycle.name,
            projectType: projectLifecycle.projectType,
            displayType: projectLifecycle.displayType,
            templateId: projectLifecycle.templateId,
            templateLabel: projectLifecycle.templateLabel,
            description: projectLifecycle.description,
            goal: projectLifecycle.goal,
            techStack: projectLifecycle.techStack,
            filePaths: workspaceFilesList,
            honestLifecycleState: 'Proyecto creado',
            historyEvent: {
              kind: 'project_created',
              summary: `Proyecto "${projectLifecycle.name}" (${projectLifecycle.displayType}) creado desde Chat Global.`,
              runId,
              sessionId,
              outcome: 'ok',
            },
          });
        } catch {
          // non-fatal continuity init safeguard
        }
      }
    }
    const runPatchManager = new StagedPatchManager({
      rootPath: projectPath || process.cwd(),
    });

    const latestSessionSnapshot = this.studioStore.getGlobalSession(sessionId, ownerUid);
    const resetCutoffMs = latestSessionSnapshot?.contextResetAt
      ? Date.parse(latestSessionSnapshot.contextResetAt)
      : 0;
    const effectiveRunProjectId = verifiedProjectId || projectLifecycle?.projectId || '';
    const canonicalRunPath = projectPath ? path.resolve(projectPath) : '';
    const priorSessionRuns =
      executionContext.mode === 'NEW_PROJECT_CONTEXT'
        ? []
        : (latestSessionSnapshot?.runs || [])
            .filter((r) => {
              if (r.status === 'cancelled') return false;
              if (!r.instruction?.trim() && !r.finalSynthesis?.trim()) return false;
              if (resetCutoffMs && Date.parse(r.createdAt) < resetCutoffMs) return false;
              if (effectiveRunProjectId) {
                const prevPid = r.projectId || r.projectMeta?.projectId || '';
                if (prevPid && prevPid !== effectiveRunProjectId) return false;
                if (!prevPid && r.projectPath && canonicalRunPath && path.resolve(r.projectPath) !== canonicalRunPath) {
                  return false;
                }
              }
              return true;
            })
            .slice(0, 6)
            .reverse();

    const formatPriorRunsHistory = (maxChars: number, replyBudget: number): string => {
      if (priorSessionRuns.length === 0) return '';
      const turnBlocks = priorSessionRuns.map((prev, idx) => {
        const prevSynth = prev.finalSynthesis?.trim();
        const fallbackExecs =
          !prevSynth && prev.rounds?.length
            ? prev.rounds[prev.rounds.length - 1].executions
                .filter((e) => e.status === 'completed' && e.output?.trim())
                .map(
                  (e) =>
                    `${e.agentName} (${e.providerName}): ${compactTextForBudget(e.output, 350)}`
                )
                .join('\n')
            : '';
        const responseBody = prevSynth || fallbackExecs || '(sin respuesta final)';
        const touchedNote =
          prev.touchedFiles && prev.touchedFiles.length > 0
            ? `\nArchivos modificados en ese turno: ${prev.touchedFiles.slice(0, 8).join(', ')}`
            : '';
        const pendingErrNote =
          prev.pendingErrors && prev.pendingErrors.length > 0
            ? `\nErrores pendientes en ese turno: ${prev.pendingErrors.slice(0, 4).join(' | ')}`
            : '';
        return [
          `[Turno previo ${idx + 1} · Proveedor orquestador: ${prev.orchestratorProvider || 'auto'}]`,
          `Usuario: ${compactTextForBudget(prev.instruction || '', 600)}`,
          `Respuesta consolidada: ${compactTextForBudget(responseBody, replyBudget)}${touchedNote}${pendingErrNote}`,
        ].join('\n');
      });
      // Fase 39: decaimiento por edad — reciente completo, intermedio
      // resumido, viejo fuera, declarado en el propio bloque.
      const decayed = decayHistory(
        priorSessionRuns.map((prev, idx) => ({
          id: prev.id || `turno-previo-${idx + 1}`,
          text: turnBlocks[idx],
          createdAt: prev.createdAt,
        })),
        { summaryChars: Math.max(240, replyBudget) }
      );
      return redactSecrets(compactTextForBudget(decayed.text, maxChars));
    };

    const sessionHistoryContext = formatPriorRunsHistory(4_500, 900);
    const compactSessionHistoryContext = formatPriorRunsHistory(1_800, 420);
    const priorPendingErrorsText = priorSessionRuns
      .flatMap((r) => r.pendingErrors || [])
      .slice(-6)
      .join('\n');
    const recentPriorTouchedFiles = Array.from(
      new Set(priorSessionRuns.flatMap((r) => r.touchedFiles || []))
    ).slice(-8);

    const hasExistingWorkspaceFiles =
      workspaceFilesList.length > 0 && !shouldCreateIsolatedSandbox;
    const runtimeDiagnosis: RuntimeErrorDiagnosis = diagnoseRuntimeError(
      [input.instruction, priorPendingErrorsText].filter(Boolean).join('\n'),
      {
        projectPath: projectPath || undefined,
        projectId: projectLifecycle?.projectId || verifiedProjectId || undefined,
      }
    );
    const runtimeDiagnosisBlock = runtimeDiagnosis.detected
      ? formatDiagnosticPromptBlock(runtimeDiagnosis)
      : '';
    // Fase 14.5: modo explícito o detección Auto sobre el workspace real.
    // Un proyecto vacío es greenfield y nunca reparación, aunque esté
    // seleccionado como «actualizar» y el prompt mencione errores/capas.
    const runModeResolution = resolveRunMode({
      requested: input.runMode || existingSession?.runMode,
      instruction: input.instruction,
      workspaceFiles: projectPath ? workspaceFilesList : undefined,
    });
    const rawIncrementalDecision: IncrementalRepairModeDecision =
      detectIncrementalRepairMode({
        instruction: input.instruction,
        operationIntent,
        hasExistingWorkspaceFiles,
        workspaceFileCount: workspaceFilesList.length,
        workspaceFiles: workspaceFilesList,
        allowWorkspaceWrite,
      });
    const incrementalDecision: IncrementalRepairModeDecision =
      runModeResolution.effective === 'fix' &&
      (runModeResolution.requested === 'fix' || rawIncrementalDecision.enabled)
        ? {
            ...rawIncrementalDecision,
            enabled: hasExistingWorkspaceFiles,
            reason: `Modo Arreglar / Corregir (Fase 14.5): ${runModeResolution.detectionLabel}`,
          }
        : (runModeResolution.effective === 'create' || runModeResolution.effective === 'continue') &&
            shouldOverrideClassification(runModeResolution)
          ? {
              ...rawIncrementalDecision,
              enabled: false,
              scope: 'architectural' as const,
              reason: `Modo ${runModeResolution.effective === 'create' ? 'Crear desde cero' : 'Continuar / Ampliar'} (Fase 14.5): ${runModeResolution.detectionLabel}`,
            }
          : rawIncrementalDecision;
    // Fase 14.5: scaffold primero. En greenfield con escritura, MINATO
    // levanta el esqueleto real (sin instalar nada) antes de reclutar;
    // los agentes construyen módulos encima. Nunca sobrescribe.
    let scaffoldCreatedFiles: string[] = [];
    let scaffoldSummary = '';
    // Fase 14.8: contenidos en disco para verificar lo pedido (ruta,
    // provider Prisma, .env). Solo lectura, acotado.
    const collectProjectFilesForChecks = (): Record<string, string> => {
      const out: Record<string, string> = {};
      if (!projectPath || !fs.existsSync(projectPath)) return out;
      const candidates = new Set<string>([
        ...workspaceFilesList,
        'prisma/schema.prisma',
        '.env',
        'backend/src/index.ts',
        'backend/src/index.js',
      ]);
      const walk = (dir: string, depth: number) => {
        if (depth > 4 || Object.keys(out).length > 400) return;
        let entries: fs.Dirent[] = [];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name.startsWith('.git')) continue;
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) walk(abs, depth + 1);
          else if (/\.(?:[tj]sx?|prisma)$/.test(e.name) || e.name === '.env') {
            candidates.add(path.relative(projectPath, abs).replace(/\\/g, '/'));
          }
        }
      };
      walk(path.join(projectPath, 'backend'), 0);
      walk(path.join(projectPath, 'prisma'), 0);
      for (const rel of candidates) {
        if (!/\.(?:[tj]sx?|prisma|json)$/.test(rel) && rel !== '.env') continue;
        try {
          const abs = path.join(projectPath, rel);
          if (fs.statSync(abs).size > 262_144) continue;
          out[rel.replace(/\\/g, '/')] = fs.readFileSync(abs, 'utf-8');
        } catch {
          /* no existe: la verificación lo reportará si fue pedido */
        }
      }
      return out;
    };
    const requestedChecks = extractRequestedChecks(input.instruction);
    const scaffoldWarranted =
      runModeResolution.requested === 'create' ||
      runModeResolution.scope.complexity === 'complex' ||
      runModeResolution.scope.moduleCount >= 3 ||
      (runModeResolution.scope.hasFrontend &&
        runModeResolution.scope.hasBackend &&
        runModeResolution.scope.hasDatabase);
    if (
      runModeResolution.effective === 'create' &&
      runModeResolution.greenfield &&
      runModeResolution.construction &&
      scaffoldWarranted &&
      allowWorkspaceWrite &&
      projectPath &&
      fs.existsSync(projectPath)
    ) {
      const scaffoldPlan = buildGreenfieldScaffold({
        instruction: input.instruction,
        projectName: projectLifecycle?.name || input.projectName || path.basename(projectPath),
      });
      scaffoldCreatedFiles = writeGreenfieldScaffold(projectPath, scaffoldPlan);
      scaffoldSummary = scaffoldPlan.summary;
      for (const f of scaffoldCreatedFiles) {
        if (!workspaceFilesList.includes(f)) workspaceFilesList.push(f);
      }
    }
    // Persistir el modo elegido en la sesión (sin migración externa).
    if (input.runMode && existingSession && existingSession.runMode !== input.runMode) {
      try {
        this.studioStore.upsertGlobalSession({
          id: sessionId,
          ownerUid,
          runMode: input.runMode,
        });
      } catch { /* persistencia del modo no bloquea la corrida */ }
    }
    const effectiveIncrementalScope =
      runtimeDiagnosis.detected &&
      incrementalDecision.enabled &&
      incrementalDecision.scope !== 'architectural'
        ? runtimeDiagnosis.recommendedScope
        : incrementalDecision.scope;

    let localization: WorkspaceLocalizationResult | null = null;
    if (incrementalDecision.enabled && projectPath && fs.existsSync(projectPath)) {
      const diagHintText = runtimeDiagnosis.detected
        ? [
            priorPendingErrorsText,
            runtimeDiagnosis.responsibleFiles.join(' '),
            runtimeDiagnosis.entryPoints.join(' '),
          ]
            .filter(Boolean)
            .join('\n')
        : priorPendingErrorsText || undefined;
      localization = localizeAffectedFiles(projectPath, input.instruction, {
        errorOutput: diagHintText || undefined,
        maxTargetFiles: effectiveIncrementalScope === 'single_file' ? 4 : 6,
        maxTotalFiles: effectiveIncrementalScope === 'single_file' ? 6 : 8,
      });
      if (
        allowWorkspaceWrite &&
        projectLifecycle?.projectId &&
        typeof this.workspace.createProjectVersionSnapshot === 'function'
      ) {
        try {
          this.workspace.createProjectVersionSnapshot(
            projectLifecycle.projectId,
            {
              label: 'Snapshot previo (reparación incremental)',
              summary: `Backup automático previo a edición incremental: ${input.instruction.slice(0, 140)}`,
              actorName: 'Chat Global',
              trigger: 'agent',
            },
            ownerUid
          );
        } catch {
          // Non-blocking safeguard snapshot
        }
      }
    }

    const explicitPathMatches =
      input.instruction.match(
        /\b(?:src|server|app|lib|components?|services?|utils?|hooks?|pages?|routes?|api|styles?|tests?|public)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+\b|\b[A-Za-z0-9_-]+\.(?:tsx|ts|jsx|js|css|scss|html|json)\b/g
      ) || [];
    const explicitInstructionPaths = Array.from(
      new Set(
        explicitPathMatches
          .map((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
          .filter(Boolean)
      )
    );
    const affectedPathsForTeam = Array.from(
      new Set([
        ...explicitInstructionPaths,
        ...(runtimeDiagnosis.detected ? runtimeDiagnosis.responsibleFiles : []),
        ...(localization?.hits.map((h) => h.path) || []),
        ...recentPriorTouchedFiles.filter((p) => workspaceFilesList.includes(p)),
      ])
    ).slice(0, 14);

    const effectiveSkillEngine =
      this.skillEngine ||
      (this.engineering?.skills
        ? new SkillExecutionEngine({ skillRegistry: this.engineering.skills })
        : undefined);
    const routingPlan = planUniversalRouting({
      ownerUid,
      projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || undefined,
      canonicalProjectRoot: projectPath || undefined,
      sessionId,
      runId,
      executionId: runId,
      instruction: input.instruction,
      allAgents: allCatalogAgents,
      workspaceFiles: workspaceFilesList,
      allowWorkspaceWrite,
      hasAttachments: uploadedRecords.length > 0,
      hasDocuments: (input.documentIds?.length || 0) > 0,
      explicitPool: requestedAgents.length > 0 ? requestedAgents : undefined,
      selectionScope,
      coordinationMode: input.autoSelectAgents === false ? 'manual' : coordinationMode,
      mode: input.mode,
      incrementalMode: incrementalDecision.enabled,
      incrementalScope: effectiveIncrementalScope,
      affectedFiles: affectedPathsForTeam,
      hasExistingProject: hasExistingWorkspaceFiles && operationIntent !== 'new_project',
      runMode:
        shouldOverrideClassification(runModeResolution)
          ? runModeResolution.effective
          : 'auto',
      budgetManager: this.getAutonomousControls().budgetManager,
      skillEngine: effectiveSkillEngine,
      skillRegistry: this.engineering?.skills,
      dispatcher: this.dispatcher,
    });
    if (!routingPlan.ok) {
      throw new Error(
        routingPlan.errorMessage ||
          'No se encontraron agentes compatibles o presupuesto suficiente para ejecutar la solicitud.'
      );
    }
    const autonomousSelection = routingPlan.selection;
    const routeBindings: Record<string, AgentRouteBinding> = routingPlan.routeBindings;
    const skillRecords: SkillExecutionRecord[] = routingPlan.skillRecords;
    const skillAssignmentsByAgent: Record<string, string[]> = {
      ...routingPlan.skillAssignmentsByAgent,
    };

    if (incrementalDecision.enabled && explicitInstructionPaths.length > 0 && autonomousSelection.memberPlans.length > 0) {
      const assignedSet = new Set(
        autonomousSelection.memberPlans.flatMap((m) => m.authorizedPaths || [])
      );
      const unassignedExplicit = explicitInstructionPaths.filter((p) => !assignedSet.has(p));
      if (unassignedExplicit.length > 0) {
        const primaryPlan =
          autonomousSelection.memberPlans.find((m) =>
            autonomousSelection.selectedAgents.find((a) => a.id === m.agentId)?.canWriteFiles
          ) || autonomousSelection.memberPlans[0];
        primaryPlan.authorizedPaths = Array.from(
          new Set([...(primaryPlan.authorizedPaths || []), ...unassignedExplicit])
        );
      }
    }

    const availableProvidersList = this.providers.availableProviders(ownerUid);
    const isTestRuntime =
      process.env.NODE_ENV === 'test' ||
      process.env.VITEST === 'true' ||
      Boolean(process.env.VITEST_WORKER_ID);
    const pollinationsCfg = this.providers.get('Pollinations', ownerUid);
    const isKeylessPollinationsOnly =
      !isTestRuntime &&
      availableProvidersList.length === 1 &&
      availableProvidersList[0] === 'Pollinations' &&
      !pollinationsCfg?.key &&
      !(pollinationsCfg?.backupKeys || []).some(
        (b) => b.enabled !== false && !b.exhausted && Boolean(b.key)
      );

    if (
      isKeylessPollinationsOnly &&
      coordinationMode === 'auto' &&
      autonomousSelection.selectedAgents.length > (isRepairInstruction && incrementalDecision.enabled ? 2 : 3)
    ) {
      const pool = autonomousSelection.selectedAgents;
      const picked: AgentProfile[] = [];
      const addPick = (candidate: AgentProfile | undefined) => {
        if (candidate && !picked.some((p) => p.id === candidate.id)) {
          picked.push(candidate);
        }
      };
      if (isRepairInstruction && incrementalDecision.enabled) {
        addPick(
          pool.find((a) => a.id === 'agent-build-fixer') ||
            pool.find(
              (a) =>
                a.canWriteFiles &&
                (a.specializedRole === 'build_fixer' ||
                  a.specializedRole === 'fullstack_developer' ||
                  a.specializedRole === 'backend_developer' ||
                  a.specializedRole === 'frontend_developer' ||
                  a.role === 'developer')
            ) ||
            pool.find((a) => a.role === 'developer')
        );
        addPick(
          pool.find(
            (a) =>
              !picked.some((p) => p.id === a.id) &&
              (a.role === 'auditor' ||
                a.specializedRole === 'testing_specialist' ||
                a.specializedRole === 'qa_engineer' ||
                a.specializedRole === 'code_reviewer')
          )
        );
        for (const a of pool) {
          if (picked.length >= 2) break;
          addPick(a);
        }
      } else {
        addPick(
          pool.find(
            (a) =>
              a.canWriteFiles &&
              (a.specializedRole === 'fullstack_developer' ||
                a.specializedRole === 'backend_developer' ||
                a.specializedRole === 'frontend_developer' ||
                a.role === 'developer')
          ) || pool.find((a) => a.role === 'developer')
        );
        addPick(
          pool.find(
            (a) =>
              !picked.some((p) => p.id === a.id) &&
              (a.specializedRole === 'frontend_developer' ||
                a.role === 'designer' ||
                a.role === 'architect' ||
                a.canWriteFiles)
          )
        );
        addPick(
          pool.find(
            (a) =>
              !picked.some((p) => p.id === a.id) &&
              (a.role === 'auditor' ||
                a.specializedRole === 'testing_specialist' ||
                a.specializedRole === 'qa_engineer' ||
                a.specializedRole === 'code_reviewer')
          )
        );
        for (const a of pool) {
          if (picked.length >= 3) break;
          addPick(a);
        }
      }
      const keptIds = new Set(picked.map((a) => a.id));
      autonomousSelection.selectedAgents = picked;
      autonomousSelection.memberPlans = autonomousSelection.memberPlans
        .filter((m) => keptIds.has(m.agentId))
        .map((m) => ({
          ...m,
          dependsOnAgentIds: m.dependsOnAgentIds.filter((d) => keptIds.has(d)),
        }));
    }

    const selectedAgents = [...autonomousSelection.selectedAgents];
    if (selectedAgents.length === 0) {
      throw new Error('No se encontraron agentes válidos para la sesión.');
    }

    const complexity = {
      level: autonomousSelection.analysis.complexityLevel,
      recommendedRoles: Array.from(new Set(selectedAgents.map((a) => a.role))),
      rationale: `${runModeResolution.detectionLabel}.${scaffoldCreatedFiles.length ? ` Scaffold primero: ${scaffoldCreatedFiles.join(', ')}. ${scaffoldSummary}` : ''} ${autonomousSelection.analysis.rationale}`,
    };

    const orchestratorTarget = this.resolveOrchestratorTarget(
      input.orchestratorProvider,
      input.orchestratorModel,
      freeModeOnly,
      allowPaid,
      ownerUid
    );

    // Fase 11: rondas automáticas según alcance. Reparación/pregunta/ajuste
    // 1, construcción normal máximo 2, enterprise máximo 3. Una petición
    // explícita de rondas (en la instrucción o maxRounds >= 3) se respeta
    // hasta 5.
    const reviewRounds = Math.max(1, Math.min(input.maxRounds ?? 2, 5));
    const explicitRoundsMatch = input.instruction.match(/\b([1-5])\s+rondas?\b/i);
    const automaticRoundCap =
      input.mode === 'parallel'
        ? 1
        : input.mode === 'review'
          ? 2
          : autonomousSelection.analysis.requestKind === 'enterprise_platform'
            ? 3
            : ['web_page', 'software_tool', 'app_3d', 'fullstack_app'].includes(
                  autonomousSelection.analysis.requestKind
                )
              ? 2
              : 1;
    const requestedRounds = input.maxRounds ?? settings.defaultMaxRounds;
    const rawEffectiveRounds =
      input.mode === 'parallel'
        ? 1
        : explicitRoundsMatch
          ? Math.max(1, Math.min(Number(explicitRoundsMatch[1]), 5))
          : requestedRounds >= 3
            ? Math.max(1, Math.min(requestedRounds, 5))
            : input.mode === 'review'
              ? Math.min(reviewRounds, automaticRoundCap)
              : Math.max(1, Math.min(requestedRounds, automaticRoundCap));
    const effectiveRounds =
      incrementalDecision.enabled &&
      incrementalDecision.scope === 'single_file' &&
      coordinationMode === 'auto'
        ? 1
        : isKeylessPollinationsOnly
          ? Math.min(rawEffectiveRounds, input.mode === 'review' ? 2 : 1)
          : rawEffectiveRounds;

    const masterAbort = new AbortController();
    if (externalSignal) {
      if (externalSignal.aborted) {
        masterAbort.abort();
      } else {
        externalSignal.addEventListener('abort', () => masterAbort.abort(), {
          once: true,
        });
      }
    }

    const inspectionCache = new RunInspectionCache();
    const workspaceContext =
      executionContext.authorizedRead || shouldCreateIsolatedSandbox
        ? incrementalDecision.enabled && localization && localization.hits.length > 0
          ? JSON.stringify(
              {
                project: projectPath,
                incrementalRepairMode: true,
                scope: incrementalDecision.scope,
                tree: workspaceFilesList,
                ...(priorPendingErrorsText
                  ? { pendingErrors: priorPendingErrorsText }
                  : {}),
                localizedTargets: localization.hits.map((h) => ({
                  path: h.path,
                  score: h.score,
                  reasons: h.reasons,
                  lineCount: h.lineCount,
                  snippet: h.snippet,
                })),
              },
              null,
              2
            )
          : this.buildWorkspaceContext(input.instruction, projectPath, ownerUid)
        : '';
    const docRecords = this.studioStore.getDocumentsByIds(input.documentIds || [], ownerUid);
    const docsContext =
      docRecords.length > 0
        ? docRecords
            .map(
              (d) =>
                `--- DOCUMENTO ${d.filename} (${d.formatName}) ---\n${d.extractedText.slice(0, 12_000)}`
            )
            .join('\n\n')
        : '';
    const sharedMemory = this.studioStore.buildScopedMemoryContext({
      scopes: executionContext.memoryScopes,
      projectPath:
        executionContext.mode === 'PROJECT_CONTEXT' ||
        executionContext.mode === 'EXPLICIT_PATH_CONTEXT'
          ? projectPath
          : '',
      conversationId:
        executionContext.mode === 'INDEPENDENT_CONTEXT' ? sessionId : undefined,
      query: input.instruction,
      ownerUid,
    });

    const usedCapabilityIds = new Set<string>();
    let depPreflightNote = '';
    if (projectPath && fs.existsSync(projectPath)) {
      const depT0 = performance.now();
      try {
        const depPreflight = inspectProjectDependencies(projectPath);
        const depDur = Math.round(performance.now() - depT0);
        if (this.engineering) {
          this.engineering.capabilities.recordUsage(
            'dependency_preflight',
            !depPreflight.requiresInstallApproval,
            depDur
          );
          usedCapabilityIds.add('dependency_preflight');
        }
        if (effectiveSkillEngine && skillRecords.length > 0) {
          recordOrchestratorSkillEvidence({
            skillEngine: effectiveSkillEngine,
            skillRecords,
            toolId: 'cap:dependency_preflight',
            operation: 'dependency_preflight',
            detail: depPreflight.summary,
            verified: !depPreflight.requiresInstallApproval,
            errorReason: depPreflight.requiresInstallApproval
              ? `Paquetes faltantes: ${depPreflight.missingPackages.join(', ')}`
              : undefined,
          });
        }
        const installedNames = depPreflight.items
          .filter((i) => i.status === 'installed')
          .map((i) => i.name);
        const esmNames = depPreflight.esmFallbackPackages;
        const missingNames = depPreflight.missingPackages;
        const depParts = [depPreflight.summary];
        if (installedNames.length > 0) {
          depParts.push(`Paquetes instalados en node_modules: ${installedNames.slice(0, 20).join(', ')}`);
        }
        if (esmNames.length > 0) {
          depParts.push(`Disponibles vía ESM Import Map en Live Studio: ${esmNames.join(', ')}`);
        }
        if (missingNames.length > 0) {
          depParts.push(`Paquetes faltantes: ${missingNames.join(', ')}`);
          if (this.engineering) {
            const capPlan = this.engineering.capabilities.resolveMissingCapability(
              `Paquetes faltantes en proyecto: ${missingNames.join(', ')}`,
              projectPath
            );
            if (capPlan.resolvedCapabilityId) {
              usedCapabilityIds.add(capPlan.resolvedCapabilityId);
            }
            depParts.push(`Estrategia de resolución (${capPlan.selectedStrategy}): ${capPlan.steps.join(' | ')}`);
          }
        }
        depPreflightNote = depParts.join('\n');
      } catch {
        // non-blocking dependency preflight
      }
    }

    let buildManifest: ProjectBuildManifest | null =
      this.engineering && (allowWorkspaceWrite || Boolean(projectPath))
        ? this.engineering.incrementalBuilder.createManifest({
            runId,
            projectPath: projectPath || process.cwd(),
            modules: [],
          })
        : null;

    const liveStudioSyncCtx =
      projectPath && this.syncCoordinator
        ? this.syncCoordinator.getChatGlobalSyncContext({
            ownerUid,
            projectPath,
            projectId: effectiveRunProjectId || undefined,
          })
        : null;

    let continuityResumeContext = '';
    if (effectiveRunProjectId && projectPath && executionContext.mode !== 'NEW_PROJECT_CONTEXT') {
      try {
        const integrityCheck = this.continuityMemory.verifyIntegrity({
          ownerUid,
          projectId: effectiveRunProjectId,
          projectPath,
          canonicalProjectRoot: projectPath,
        });
        if (integrityCheck.exists && !integrityCheck.ok) {
          if (integrityCheck.tampered) {
            throw new Error(
              `Bloqueo de integridad M-007: ${integrityCheck.reason}`
            );
          }
        } else if (integrityCheck.ok) {
          continuityResumeContext = this.continuityMemory.buildResumeContext({
            ownerUid,
            projectId: effectiveRunProjectId,
            projectPath,
            canonicalProjectRoot: projectPath,
          });
        }
      } catch (contErr) {
        if (
          contErr instanceof Error &&
          /Bloqueo de integridad|Integridad comprometida|Conflicto de aislamiento/i.test(contErr.message)
        ) {
          throw contErr;
        }
      }
    }

    const baseContextBlocks: string[] = [];
    if (liveStudioSyncCtx?.promptSummary) {
      baseContextBlocks.push(liveStudioSyncCtx.promptSummary);
    }
    if (continuityResumeContext) {
      baseContextBlocks.push(continuityResumeContext);
    }
    if (runtimeDiagnosisBlock) baseContextBlocks.push(runtimeDiagnosisBlock);
    if (sharedMemory) baseContextBlocks.push(`MEMORIA COMPARTIDA:\n${sharedMemory}`);
    if (depPreflightNote) baseContextBlocks.push(`PREFLIGHT DE DEPENDENCIAS DEL PROYECTO:\n${depPreflightNote}`);
    if (workspaceContext) baseContextBlocks.push(`PROYECTO ACTIVO:\n${workspaceContext}`);
    if (uploadsContext) baseContextBlocks.push(`ARCHIVOS SUBIDOS:\n${uploadsContext}`);
    if (docsContext) baseContextBlocks.push(`DOCUMENTOS:\n${docsContext}`);
    // Fase 38: lecciones aprobadas en alcance (repo actual o globales del
    // dueño/compartidas), acotadas y con procedencia. Se calculan una vez
    // por corrida y van al prompt de cada agente fuera del recorte del
    // contexto compartido, para que el tope propio sea el que manda.
    const lessonsBlock = this.engineering
      ? this.engineering.learning.buildPromptBlock({
          ownerUid,
          repoId: projectPath || null,
        })
      : null;
    const lessonsGuidance = lessonsBlock?.text || '';
    const sharedContextBudgetChars = input.reducedContext ? 6_500 : 13_500;
    const sharedContextText = compactTextForBudget(baseContextBlocks.join('\n\n'), sharedContextBudgetChars);

    const routingProfile: RoutingProfile =
      input.routingProfile || (freeModeOnly ? 'free_only' : 'balanced');

    const contextResult =
      this.engineering && projectPath
        ? this.engineering.context.buildProjectContext({
            workspace: this.workspace,
            studioStore: this.studioStore,
            projectPath,
            instruction: input.instruction,
            maxTokenBudget: 4_500,
          })
        : null;

    // Smart Model Router assignments
    const routingAssignments = this.smartRouter.assignModelsForRun({
      agents: selectedAgents,
      coordinationMode,
      instruction: input.instruction,
      estimatedContextChars:
        sharedContextText.length +
        sessionHistoryContext.length +
        input.instruction.length +
        2500,
      hasImages: inlineImages.length > 0,
      freeModeOnly,
      allowPaid,
      fallbackProvider: orchestratorTarget.provider,
      manualOverrides: input.manualOverrides,
      routingProfile,
      preferFreeProviders: routingPlan.preferFreeProviders,
      budgetMode: routingPlan.budgetMode,
      ownerUid,
    });
    const assignmentByAgent = new Map(routingAssignments.map((r) => [r.agentId, r]));
    const overrideByAgent = new Map(
      (input.manualOverrides || []).map((o) => [o.agentId, o])
    );

    const chronometer = new RunChronometer({
      runId,
      sessionId,
      projectName: projectPath ? path.basename(projectPath) : 'Proyecto Global',
      instruction: input.instruction,
      mode: input.mode,
      complexityLevel: complexity.level,
    });

    const resolvedRunProjectId = projectLifecycle?.projectId || verifiedProjectId || undefined;
    const run: GlobalChatRun = {
      id: runId,
      sessionId,
      instruction: input.instruction,
      mode: input.mode,
      coordinationMode,
      selectionScope,
      totalCatalogAgents: allCatalogAgents.length,
      allowWorkspaceWrite,
      maxRounds: effectiveRounds,
      freeModeOnly,
      orchestratorProvider: orchestratorTarget.provider,
      orchestratorModel: orchestratorTarget.model,
      status: 'running',
      createdAt: new Date().toISOString(),
      rounds: [],
      finalSynthesis: '',
      liveNotes: [],
      attachmentIds: input.attachmentIds,
      memoryScopesUsed: input.memoryScopes || ['global', 'project'],
      routingAssignments,
      teamAdaptations: [],
      complexityLevel: complexity.level,
      recoveryLog: [],
      touchedFiles: [...scaffoldCreatedFiles],
      projectId: resolvedRunProjectId,
      projectPath: projectPath || undefined,
      operationIntent,
      runMode: runModeResolution.effective,
      runModeDetection: runModeResolution.detectionLabel,
      incrementalMode: incrementalDecision.enabled,
      incrementalScope: incrementalDecision.scope,
      projectMeta: projectLifecycle,
      engineering: {
        phasesCompleted: ['PLAN'],
        currentPhase: 'PLAN',
        paused: false,
        routingProfile,
        appliedSkillIds: [],
        usedCapabilityIds: Array.from(usedCapabilityIds),
        contextSnapshot: contextResult?.snapshot,
        contextBudget: contextResult?.snapshot,
        approvalState: intent.requiresApproval
          ? 'pending'
          : allowWorkspaceWrite
            ? 'approved'
            : 'not_required',
        activeMode: input.mode,
        coordination: coordinationMode,
        intent: {
          kind: intent.kind,
          uiLabel: intent.uiLabel,
          activatesEngineeringPipeline: intent.activatesEngineeringPipeline,
          requiresApproval: intent.requiresApproval,
          approvalReason: intent.approvalReason,
          rationale: intent.rationale,
        },
        blueprintVersion: runAuthority.getBlueprint().version,
        routeAssignments: Object.values(routeBindings).map((rb) => ({
          agentId: rb.agentId,
          routeToolId: rb.routeToolId,
          routeFocus: rb.routeFocus,
          routeTier: rb.routeTier,
          routeSource: rb.routeSource,
          toolReady: rb.toolReady,
          assignedSkillIds: [...rb.assignedSkillIds],
        })),
        routingCatalogStats: {
          totalAgents: routingPlan.catalogInventory.totalAgents,
          totalRoutes: routingPlan.catalogInventory.totalRoutes,
          totalSkills: routingPlan.catalogInventory.totalSkills,
        },
        skillExecutions: summarizeSkillExecutionsForRun(skillRecords),
      },
      telemetry: chronometer.snapshot(),
    };

    const ctrl: ActiveRunControl = {
      run,
      ownerUid,
      taskId,
      masterAbort,
      agentAborts: new Map(),
      userCancelledRun: false,
      userCancelledAgents: new Set<string>(),
      timedOutAgents: new Set<string>(),
      paused: false,
      resumeWaiters: [],
      callCount: 0,
      // Fase 29: fórmula honesta y única (shared/studioSettings). No es un
      // techo de tokens; en UNLIMITED no hay límite de llamadas.
      maxCalls: effectiveMaxCalls({
        configured: settings.maxCallsPerRun,
        agents: selectedAgents.length,
        rounds: effectiveRounds,
        unlimited: routingPlan.budgetMode === 'UNLIMITED',
      }),
      chronometer,
      inspectionCache,
      patchManager: runPatchManager,
    };
    this.activeRuns.set(runId, ctrl);
    const runPreWriteSnapshots = new Map<string, string | null>();
    const deletedFilesInRun = new Set<string>();
    const orchExecId = `exec-${runId}-orchestrator`;
    this.executionHistory?.record({
      id: orchExecId,
      ownerUid,
      source: 'global_chat',
      runId,
      sessionId,
      taskId,
      agentId: 'orchestrator',
      agentName: 'Orquestador Central',
      operation: 'global_chat_run',
      stage: 'orchestration_init',
      projectPath: projectPath || undefined,
      componentOrFile: `session:${sessionId}`,
      providerName: run.orchestratorProvider,
      modelId: run.orchestratorModel,
      status: 'running',
      durationMs: 0,
    });

    const taskRecord: TaskRecord = {
      id: taskId,
      ownerUid,
      type: 'global_chat',
      title: `Chat Global (${coordinationMode === 'manual' ? 'Manual' : 'Auto'} · ${selectedAgents.length}/${allCatalogAgents.length} agentes): ${input.instruction.slice(0, 50)}`,
      status: 'running',
      progress: 5,
      agentIds: selectedAgents.map((a) => a.id),
      dependsOn: [],
      startedAt: run.createdAt,
      meta: {
        sessionId,
        runId,
        ...(resolvedRunProjectId ? { projectId: resolvedRunProjectId } : {}),
        ...(projectPath ? { projectPath } : {}),
        mode: input.mode,
        coordinationMode,
        selectionScope,
        rounds: effectiveRounds,
      },
    };
    this.studioStore.upsertTask(taskRecord);

    if (this.continuity && !input.allowDuplicate) {
      const dup = this.continuity.findDuplicateActiveTask(
        sessionId,
        input.instruction,
        projectPath,
        ownerUid
      );
      if (dup && dup.runId !== runId && this.supervisor) {
        const dupObs = this.supervisor.observeIncident({
          ownerUid: input.ownerUid?.trim() || 'system',
          agentName: 'Orquestador Central',
          operation: 'duplicate_task_check',
          componentOrFile: 'GlobalOrchestrator',
          rawError: `Tarea duplicada detectada mientras checkpoint ${dup.id} (${dup.runId}) sigue activo.`,
          runId,
          taskId,
          sessionId,
          resolved: true,
        });
        yield {
          event: 'supervisor_event',
          runId,
          incident: dupObs.record,
          message: `Advertencia: ya existe una ejecución activa equivalente (${dup.runId}).`,
        };
      }
    }

    const buildCompletedFiles = (): string[] =>
      Array.from(new Set([...(input.alreadyCompletedFiles || []), ...(run.touchedFiles || [])]));
    // Fase 17: hash de lo ya aplicado, leído de disco, para el checkpoint.
    const buildAppliedFileHashes = (): Record<string, string> => {
      const hashes: Record<string, string> = { ...(input.alreadyAppliedFileHashes || {}) };
      for (const rel of buildCompletedFiles()) {
        try {
          const abs = path.join(projectPath, rel);
          if (fs.existsSync(abs)) hashes[rel.replace(/\\/g, '/')] = hashContent(fs.readFileSync(abs, 'utf8'));
        } catch { /* sin hash: la guarda de checkpoint no lo salta */ }
      }
      return hashes;
    };

    if (this.continuity) {
      const initialCp = this.continuity.saveCheckpoint({
        ownerUid,
        projectId: resolvedRunProjectId,
        canonicalProjectRoot: projectPath || undefined,
        taskId,
        run,
        currentRound: 1,
        projectPath,
        status: 'active',
        completedAgentIds: [],
        failedAgentIds: [],
        completedFiles: buildCompletedFiles(),
            appliedFileHashes: buildAppliedFileHashes(),
        cancelledByUser: false,
      });
      yield {
        event: 'checkpoint_saved',
        runId,
        checkpointId: initialCp.id,
        currentRound: 1,
        status: initialCp.status,
      };
    }

    if (projectLifecycle) {
      yield { event: 'project_lifecycle', runId, lifecycle: projectLifecycle };
    }
    if (projectPath) {
      yield {
        event: 'workspace_ready',
        runId,
        projectPath,
        projectName: projectLifecycle?.name || path.basename(projectPath) || projectPath,
      };
    }
    if (projectPath) {
      this.syncCoordinator?.recordRunStarted({
        ownerUid,
        projectPath,
        projectId: resolvedRunProjectId,
        sessionId,
        runId,
        executionId: runId,
        taskId,
        instructionSummary: input.instruction,
      });
    }
    yield { event: 'run_started', run, taskId };
    yield {
      event: 'stage_change',
      runId,
      stageId: 'analysis',
      label: stageLabelFor('analysis'),
    };
    yield {
      event: 'telemetry_update',
      runId,
      telemetry: chronometer.snapshot(),
    };
    yield {
      event: 'routing_assignments',
      runId,
      assignments: routingAssignments,
      complexityLevel: complexity.level,
      rationale: complexity.rationale,
      totalCatalogAgents: allCatalogAgents.length,
      selectionScope,
      routeBindings,
      preparedSkills: skillRecords.map((s) => ({
        skillId: s.skillId,
        name: s.name,
        state: s.state,
        specializedToolsAllowed: [...(s.specializedToolsAllowed || [])],
      })),
      routingCatalogStats: {
        totalAgents: routingPlan.catalogInventory.totalAgents,
        totalRoutes: routingPlan.catalogInventory.totalRoutes,
        totalSkills: routingPlan.catalogInventory.totalSkills,
      },
    };

    const runUsageList: TokenUsageBreakdown[] = [];

    try {
      // Stage 2: Planificación y arquitectura
      const planningLife = syncLifecycle('PLANIFICANDO', 30, {
        activeAgentsCount: selectedAgents.length,
      });
      if (planningLife) {
        run.projectMeta = planningLife;
        yield { event: 'project_lifecycle', runId, lifecycle: planningLife };
      }
      chronometer.enterStage('planning', 'Diseñando arquitectura, responsabilidades y grafo DAG.');
      yield {
        event: 'stage_change',
        runId,
        stageId: 'planning',
        label: stageLabelFor('planning'),
      };

      const taskAssignments: Record<string, string> = {};
      const dependencyMap: Record<string, string[]> = {};
      const criticalDependencyMap: Record<string, string[]> = {};
      const optionalDependencyMap: Record<string, string[]> = {};
      const memberPlanById = new Map(
        autonomousSelection.memberPlans.map((m) => [m.agentId, m])
      );
      let planSummary = `${complexity.rationale} Coordinando ${selectedAgents.length} de ${allCatalogAgents.length} agentes en modo ${input.mode.toUpperCase()} (${coordinationMode === 'manual' ? 'MODO MANUAL' : 'MODO AUTOMÁTICO'}).`;

      for (const a of selectedAgents) {
        const override = overrideByAgent.get(a.id);
        if (override?.assignedTask?.trim()) {
          taskAssignments[a.id] = override.assignedTask.trim();
        }
      }

      const shouldInvokeLlmPlanner =
        !incrementalDecision.enabled &&
        routingProfile === 'deep_reasoning' &&
        selectedAgents.length >= 2 &&
        input.mode !== 'parallel';

      if (shouldInvokeLlmPlanner && ctrl.callCount < ctrl.maxCalls && !masterAbort.signal.aborted) {
        ctrl.callCount += 1;
        try {
          const agentListDesc = selectedAgents
            .map((a) => {
              const override = overrideByAgent.get(a.id);
              const spec = override?.specialty?.trim() || a.specialty;
              return `- id: "${a.id}", nombre: "${a.name}", rol: "${a.role}", especialidad_especifica: "${a.specializedRole || a.role}", dominio: "${a.domain || 'general'}", especialidad: "${spec}"`;
            })
            .join('\n');
          const planRes = await this.executionBridge.askManaged(
            [
              {
                role: 'system',
                content:
                  'Eres MINATO ORQUESTADOR CENTRAL. Tu función es distribuir una instrucción global entre los agentes disponibles según su especialidad real y dependencias técnicas. ' +
                  'Cuando haya Programador/Diseñador y Auditor/Revisor/QA/AppSec y se cree/modifique código, haz que revisión, QA y auditorías dependan de la implementación para verificar cambios reales. ' +
                  'Devuelve SOLO JSON válido con esta estructura: {"plan":"resumen de estrategia","tasks":{"agentId":"subtarea concreta y accionable"},"dependencies":{"agentId":["id_previo_opcional"]}}.',
              },
              {
                role: 'user',
                content: `INSTRUCCIÓN GLOBAL:\n${input.instruction}${
                  compactSessionHistoryContext
                    ? `\n\nHISTORIAL PREVIO DE ESTA SESIÓN DE CHAT GLOBAL:\n${compactSessionHistoryContext}`
                    : ''
                }\n\nESCRITURA EN PROYECTO: ${allowWorkspaceWrite ? 'HABILITADA' : 'SOLO LECTURA'}\nDOMINIOS DETECTADOS: ${autonomousSelection.analysis.detectedDomains.join(', ') || 'consulta general'}\n\nAGENTES PARTICIPANTES (${selectedAgents.length}/${allCatalogAgents.length}):\n${agentListDesc}`,
              },
            ],
            orchestratorTarget.provider,
            {
              modelOverride: orchestratorTarget.model,
              freeModeOnly,
              allowPaid,
              allowProviderFallback: true,
              signal: masterAbort.signal,
              scope: {
                ownerUid,
                projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                sessionId,
                runId,
                executionId: runId,
                taskId,
                agentId: 'orchestrator',
                agentName: 'Orquestador Central',
                taskType: 'global_plan',
                budgetMode: routingPlan.budgetMode,
                requestId: `${runId}:plan`,
              },
            }
          );
          if (planRes.usage) runUsageList.push(planRes.usage);
          const parsedPlan = stripThinkAndExtractJson(planRes.response);
          if (parsedPlan) {
            if (typeof parsedPlan.plan === 'string' && parsedPlan.plan.trim()) {
              planSummary = parsedPlan.plan.trim();
            }
            if (parsedPlan.tasks && typeof parsedPlan.tasks === 'object') {
              for (const [aid, t] of Object.entries(
                parsedPlan.tasks as Record<string, unknown>
              )) {
                if (typeof t === 'string' && t.trim() && !taskAssignments[aid]) {
                  taskAssignments[aid] = t.trim();
                }
              }
            }
            if (
              parsedPlan.dependencies &&
              typeof parsedPlan.dependencies === 'object'
            ) {
              for (const [aid, deps] of Object.entries(
                parsedPlan.dependencies as Record<string, unknown>
              )) {
                if (Array.isArray(deps)) {
                  dependencyMap[aid] = deps.map(String).filter(Boolean);
                }
              }
            }
          }
        } catch {
          // Fallback cleanly to autonomous director tailored responsibilities
        }
      }

      for (const agent of selectedAgents) {
        const override = overrideByAgent.get(agent.id);
        const effSpec = override?.specialty?.trim() || agent.specialty;
        const mPlan = memberPlanById.get(agent.id);
        if (!taskAssignments[agent.id]) {
          taskAssignments[agent.id] =
            mPlan?.responsibility ||
            `Desde tu especialidad (${effSpec}), aborda: ${input.instruction}`;
        }
        if (
          (!dependencyMap[agent.id] || dependencyMap[agent.id].length === 0) &&
          mPlan &&
          mPlan.dependsOnAgentIds.length > 0 &&
          input.mode !== 'parallel'
        ) {
          dependencyMap[agent.id] = [...mPlan.dependsOnAgentIds];
        }
      }

      const finalDag = buildMultiWaveExecutionDag(selectedAgents, dependencyMap, {
        parallelMode: input.mode === 'parallel',
        allowWorkspaceWrite,
      });
      for (const agent of selectedAgents) {
        dependencyMap[agent.id] = finalDag.dependencies[agent.id] || [];
        criticalDependencyMap[agent.id] = finalDag.criticalDependencies[agent.id] || [];
        optionalDependencyMap[agent.id] = finalDag.optionalDependencies[agent.id] || [];
      }

      const structuredPlan = buildStructuredExecutionPlan({
        instruction: input.instruction,
        selection: autonomousSelection,
        planSummary,
        taskOverrides: taskAssignments,
        dependencyOverrides: dependencyMap,
      });
      structuredPlan.waves = finalDag.waves;
      structuredPlan.dependencies = finalDag.dependencies;
      structuredPlan.criticalDependencies = finalDag.criticalDependencies;
      structuredPlan.optionalDependencies = finalDag.optionalDependencies;
      structuredPlan.dagValidated = finalDag.dagValidated;
      structuredPlan.dagCycleWarnings = finalDag.dagCycleWarnings;
      // Fase 37: árbitro determinista al inicio (Supervisor en código).
      structuredPlan.arbiterIssues = finalDag.arbiterIssues;
      structuredPlan.participatingAgents = structuredPlan.participatingAgents.map((m) => {
        const updatedWave = finalDag.waveByAgentId.get(m.agentId) ?? m.waveIndex;
        const updated = {
          ...m,
          waveIndex: updatedWave,
          dependsOnAgentIds: finalDag.dependencies[m.agentId] || m.dependsOnAgentIds,
          criticalDependencies: finalDag.criticalDependencies[m.agentId] || m.criticalDependencies || [],
          optionalDependencies: finalDag.optionalDependencies[m.agentId] || m.optionalDependencies || [],
          responsibility: taskAssignments[m.agentId] || m.responsibility,
        };
        memberPlanById.set(m.agentId, updated);
        return updated;
      });
      run.structuredPlan = structuredPlan;

      // Fase 14: plan compartido vivo creado ANTES de que ningún agente
      // escriba; el mismo plan completo va a cada agente y a la UI.
      const sharedPlan = buildSharedRunPlan({
        runId,
        objective: input.instruction,
        members: structuredPlan.participatingAgents,
        complexity: structuredPlan.complexityLevel,
        requestKind: structuredPlan.requestKind,
      });
      structuredPlan.sharedPlan = sharedPlan;
      // Fase 35 · integración determinista de la ronda final: las
      // propuestas que esperaron al dueño y siguen pendientes se
      // fusionan/crean aquí con la fusión coordinada existente, sin
      // depender de que el modelo de reparación las copie a mano. Solo
      // propuestas (proposalOnly); un bloqueo por propiedad sin vía de
      // propuesta sigue necesitando agente/ronda final. Si la fusión no
      // es limpia, la propuesta queda pendiente y honesta.
      const integratePendingProposalsDeterministically = (
        ownerTerminalIds?: Set<string>
      ): string[] => {
        if (!allowWorkspaceWrite || !projectPath) return [];
        const integratedPaths: string[] = [];
        const pending = collectPendingOwnershipWork({
          plan: sharedPlan,
          touchedFiles: run.touchedFiles || [],
        });
        for (const work of pending) {
          // Fase 36: el contrato congelado no se fusiona solo; una
          // propuesta entra solo si el firmante la revalida y re-firma.
          if (work.path === CONTRACT_ARTIFACT_PATH) continue;
          const blocks = sharedPlan.ownershipBlocks.filter(
            (b) =>
              b.path === work.path &&
              b.proposalOnly &&
              !b.integrated &&
              (b.proposedContent || b.proposedEdits?.length) &&
              // Entre olas solo se integra si el dueño ya terminó su
              // turno; si sigue pendiente, la propuesta espera su
              // escritura (se fusiona ahí). Sin filtro = ronda final.
              (!ownerTerminalIds ||
                !b.ownerAgentId ||
                ownerTerminalIds.has(b.ownerAgentId))
          );
          if (blocks.length === 0) continue;
          const abs = path.join(projectPath, ...work.path.split('/'));
          const exists = fs.existsSync(abs) && fs.statSync(abs).isFile();
          let content = exists ? fs.readFileSync(abs, 'utf8') : null;
          let ok = true;
          for (const block of blocks) {
            if (block.proposedEdits?.length) {
              if (content === null) {
                ok = false;
                break;
              }
              try {
                content = applyIncrementalEditsToText(content, block.proposedEdits);
              } catch {
                ok = false;
                break;
              }
            } else if (block.proposedContent) {
              if (content === null) {
                content = block.proposedContent;
              } else if (
                work.path === 'package.json' &&
                content.includes('"minatoScaffold"')
              ) {
                // El scaffold no es un agente dueño: su package.json es
                // plantilla. La propuesta completa manda (scripts/nombre)
                // y solo se conservan las dependencias declaradas del
                // esqueleto, igual que la escritura greenfield directa.
                try {
                  const scaffoldPkg = JSON.parse(content) as Record<string, unknown>;
                  const proposedPkg = JSON.parse(block.proposedContent) as Record<
                    string,
                    unknown
                  >;
                  if (scaffoldPkg.minatoScaffold === true) {
                    for (const key of ['dependencies', 'devDependencies'] as const) {
                      const scaffoldDeps =
                        scaffoldPkg[key] && typeof scaffoldPkg[key] === 'object'
                          ? (scaffoldPkg[key] as Record<string, unknown>)
                          : {};
                      const proposedDeps =
                        proposedPkg[key] && typeof proposedPkg[key] === 'object'
                          ? (proposedPkg[key] as Record<string, unknown>)
                          : {};
                      proposedPkg[key] = { ...scaffoldDeps, ...proposedDeps };
                    }
                    proposedPkg.minatoScaffold = true;
                    content = `${JSON.stringify(proposedPkg, null, 2)}\n`;
                  } else {
                    const mergeAttempt = mergeCodeOrTextDocuments(
                      null,
                      content,
                      block.proposedContent,
                      work.path
                    );
                    if (!mergeAttempt.ok || mergeAttempt.merged === undefined) {
                      ok = false;
                      break;
                    }
                    content = mergeAttempt.merged;
                  }
                } catch {
                  ok = false;
                  break;
                }
              } else {
                const mergeAttempt = mergeCodeOrTextDocuments(
                  null,
                  content,
                  block.proposedContent,
                  work.path
                );
                if (!mergeAttempt.ok || mergeAttempt.merged === undefined) {
                  ok = false;
                  break;
                }
                content = mergeAttempt.merged;
              }
            }
          }
          if (!ok || content === null) continue;
          const meta = {
            agentId: work.ownerAgentId || 'ronda-final',
            agentName: 'Ronda final (integración de propuestas)',
            summary: `Propuesta(s) en espera integradas en ${work.path} por la ronda final (Fase 35)`,
            projectId: resolvedRunProjectId,
            sessionId,
            runId,
            executionId: runId,
            source: 'orchestrator' as const,
          };
          if (exists) {
            this.workspace.saveFile(work.path, content, true, projectPath, meta, ownerUid);
          } else {
            this.workspace.createFile(work.path, content, true, projectPath, meta, ownerUid);
          }
          for (const block of blocks) block.integrated = true;
          sharedPlan.ownershipSeq = (sharedPlan.ownershipSeq || 0) + 1;
          sharedPlan.touchedFileAt = {
            ...(sharedPlan.touchedFileAt || {}),
            [work.path]: new Date().toISOString(),
          };
          sharedPlan.touchedFileSeq = {
            ...(sharedPlan.touchedFileSeq || {}),
            [work.path]: sharedPlan.ownershipSeq,
          };
          if (!run.touchedFiles) run.touchedFiles = [];
          if (!run.touchedFiles.includes(work.path)) run.touchedFiles.push(work.path);
          integratedPaths.push(work.path);
        }
        return integratedPaths;
      };

      // Fase 17: la revisión del plan manda en la ejecución real: olas y
      // dependencias del DAG se sincronizan con fundación primero y con
      // los solapes/ciclos corregidos antes de que nadie escriba.
      for (const task of sharedPlan.tasks) {
        const m = memberPlanById.get(task.agentId);
        if (m) {
          m.waveIndex = task.waveIndex;
          m.dependsOnAgentIds = [...task.dependsOnAgentIds];
        }
        dependencyMap[task.agentId] = [...task.dependsOnAgentIds];
        // Fase 36: depender del firmante/diseñador es crítico (si el
        // firmante cae, el consumidor no escribe contra un contrato
        // inventado), aunque el DAG de entrada no lo trajera.
        const fcGate = sharedPlan.frozenContract;
        if (fcGate) {
          const crit = new Set(criticalDependencyMap[task.agentId] || []);
          if (
            fcGate.signerAgentId &&
            task.dependsOnAgentIds.includes(fcGate.signerAgentId)
          ) {
            crit.add(fcGate.signerAgentId);
          }
          if (
            fcGate.designerAgentId &&
            task.dependsOnAgentIds.includes(fcGate.designerAgentId)
          ) {
            crit.add(fcGate.designerAgentId);
          }
          criticalDependencyMap[task.agentId] = Array.from(crit);
        }
        finalDag.dependencies[task.agentId] = [...task.dependsOnAgentIds];
        finalDag.waveByAgentId.set(task.agentId, task.waveIndex);
      }
      {
        const byWave = new Map<number, string[]>();
        for (const task of sharedPlan.tasks) {
          const list = byWave.get(task.waveIndex) || [];
          list.push(task.agentId);
          byWave.set(task.waveIndex, list);
        }
        finalDag.waves = Array.from(byWave.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([waveIndex, agentIds]) => ({
            waveIndex,
            focus:
              waveIndex === Math.min(...byWave.keys()) &&
              (sharedPlan.foundationAgentIds?.length || 0) > 0
                ? 'Fundación (archivos compartidos primero)'
                : `Ola ${waveIndex + 1}`,
            agentIds,
          }));
        structuredPlan.waves = finalDag.waves;
        structuredPlan.dependencies = finalDag.dependencies;
        structuredPlan.participatingAgents = structuredPlan.participatingAgents.map((m) => {
          const task = sharedPlan.tasks.find((t) => t.agentId === m.agentId);
          return task
            ? { ...m, waveIndex: task.waveIndex, dependsOnAgentIds: [...task.dependsOnAgentIds] }
            : m;
        });
      }

      const structuredSummaryText = formatStructuredPlanSummary(structuredPlan);
      this.messageBus.publish({
        runId,
        round: 0,
        fromAgentId: 'orchestrator',
        fromAgentName: 'Orquestador Central',
        toAgentId: 'broadcast',
        type: 'plan',
        summary: compactTextForBudget(structuredSummaryText, 500),
        referencedFiles: [],
      });
      if (this.engineering) {
        this.engineering.bus.publish({
          runId,
          ownerUid,
          taskId,
          round: 0,
          phase: 'PLAN',
          fromAgentId: 'orchestrator',
          fromAgentName: 'Orquestador Central',
          fromRole: 'orchestrator',
          toAgentId: 'all',
          type: 'plan',
          content: structuredSummaryText,
          summary: compactTextForBudget(planSummary, 300),
        });
        run.engineering!.currentPhase = 'RESEARCH';
        if (!run.engineering!.phasesCompleted.includes('RESEARCH')) {
          run.engineering!.phasesCompleted.push('RESEARCH');
        }
        yield { event: 'phase_change', runId, phase: 'RESEARCH' };
      }

      yield {
        event: 'orchestrator_plan',
        runId,
        // Fase 32: aviso de techo en manual, visible antes de arrancar.
        plan:
          (autonomousSelection.selectionWarnings || []).length > 0
            ? `${(autonomousSelection.selectionWarnings || []).map((w) => `⚠️ ${w}`).join('\n')}\n\n${planSummary}`
            : planSummary,
        tasks: taskAssignments,
        structuredPlan,
        assignments: structuredPlan.participatingAgents.map((m) => ({
          agentId: m.agentId,
          task: m.responsibility,
          waveIndex: m.waveIndex,
          dependsOnAgentIds: m.dependsOnAgentIds,
          selectionReason: m.reason,
        })),
      };

      // Stage 3: Distribución de tareas
      const devLife = syncLifecycle('DESARROLLANDO', 48, {
        activeAgentsCount: selectedAgents.length,
      });
      if (devLife) {
        run.projectMeta = devLife;
        yield { event: 'project_lifecycle', runId, lifecycle: devLife };
      }
      chronometer.enterStage('distribution', `Distribuyendo ${selectedAgents.length} tareas en ${finalDag.waves.length} ola(s) DAG.`);
      yield {
        event: 'stage_change',
        runId,
        stageId: 'distribution',
        label: stageLabelFor('distribution'),
      };
      yield {
        event: 'telemetry_update',
        runId,
        telemetry: chronometer.snapshot(),
      };

      // Step 2: Execute rounds across true dependency-aware multi-wave DAGs + shared tool cache + real chronometry
      let previousRoundExecutions: GlobalAgentExecution[] = [];
      let lastRoundAuditorErrors = false;
      // Fase 11: presupuesto de adaptación de la corrida.
      let adaptationRecruitedCount = 0;
      let liveNoteAdaptationCount = 0;
      // Fase 14.9: pase al dueño, máximo una vez por corrida.
      let ownershipHandoffCount = 0;
      const explicitAgentCount = parseExplicitAgentCountRequest(input.instruction);
      // Reparación simple de un archivo: 1 agente, sin reclutar adaptación.
      const maxAdaptationsThisRun =
        isKeylessPollinationsOnly ||
        (incrementalDecision.enabled && effectiveIncrementalScope === 'single_file')
        ? 0
        : autonomousSelection.analysis.requestKind === 'enterprise_platform' ||
            explicitAgentCount.all ||
            (explicitAgentCount.exact ?? 0) >= 9
          ? 3
          : 2;

      // Fase 18.1: una ronda final extra, acotada, solo si quedan
      // archivos pendientes por propiedad tras las rondas normales.
      let finalRepairDone = false;
      let finalRepairAgentId = '';
      // Fase 37: hallazgo crítico → reparación (ronda +1) → re-auditoría
      // solo de lo afectado (ronda +2). Sin eso no se certifica.
      let qualityFindings: CriticalQualityFinding[] = [];
      let qualityRepairPlan: QualityRepairPlan | null = null;
      let reauditExecutions: GlobalAgentExecution[] = [];
      let touchedSeqBeforeQualityRepair: Record<string, number> = {};
      for (let roundNum = 1; roundNum <= effectiveRounds + 2; roundNum++) {
        await this.waitIfPaused(ctrl);
        if (masterAbort.signal.aborted) break;
        const isFinalRepairRound = roundNum === effectiveRounds + 1;
        const isReauditRound = roundNum === effectiveRounds + 2;
        if (isReauditRound) {
          if (
            !qualityRepairPlan ||
            qualityRepairPlan.reauditAgentIds.length === 0 ||
            ctrl.userCancelledRun
          ) {
            break;
          }
          for (const agentId of qualityRepairPlan.reauditAgentIds) {
            taskAssignments[agentId] = buildReauditInstruction(
              qualityRepairPlan,
              input.instruction
            );
            dependencyMap[agentId] = [];
          }
          yield {
            event: 'stage_change',
            runId,
            stageId: 'fixing',
            label: `Re-auditoría Fase 37: solo lo afectado (${qualityRepairPlan.affectedPaths.join(', ') || 'hallazgos críticos'})`,
          };
        }
        if (isFinalRepairRound) {
          let pendingWork = collectPendingOwnershipWork({
            plan: sharedPlan,
            touchedFiles: run.touchedFiles || [],
          });
          if (
            !allowWorkspaceWrite ||
            finalRepairDone ||
            ctrl.userCancelledRun
          ) {
            break;
          }
          // Fase 35: primero la integración determinista de propuestas
          // en espera; si todo se resuelve, no hace falta agente.
          integratePendingProposalsDeterministically();
          pendingWork = collectPendingOwnershipWork({
            plan: sharedPlan,
            touchedFiles: run.touchedFiles || [],
          });
          // Fase 37: los archivos con hallazgo crítico de calidad/
          // seguridad entran a la misma ronda, un solo dueño por archivo.
          qualityFindings = detectCriticalQualityFindings(
            previousRoundExecutions
          );
          if (qualityFindings.length > 0) {
            qualityRepairPlan = buildQualityRepairPlan(
              qualityFindings,
              sharedPlan.sharedFileOwners || {},
              ''
            );
            touchedSeqBeforeQualityRepair = {
              ...(sharedPlan.touchedFileSeq || {}),
            };
            for (const finding of qualityFindings) {
              for (const path of finding.paths) {
                if (!pendingWork.some((w) => w.path === path)) {
                  pendingWork.push({
                    path,
                    ownerAgentId: sharedPlan.sharedFileOwners?.[path],
                    proposedByAgentId: finding.agentId,
                    proposedByName: finding.agentName,
                    reason: `Hallazgo crítico Fase 37 (${finding.agentName}): ${finding.excerpt}`,
                  });
                }
              }
            }
          }
          if (pendingWork.length === 0) {
            finalRepairDone = true;
            break;
          }
          finalRepairDone = true;
          const statusByAgentId: Record<string, string | undefined> = {};
          for (const e of previousRoundExecutions) statusByAgentId[e.agentId] = e.status;
          const replacement = decideOwnerReplacement({
            pending: pendingWork,
            statusByAgentId,
            teamAgentIds: selectedAgents.map((a) => a.id),
          });
          // Un solo agente dueño de todo lo pendiente: preferir un
          // escritor que ya completó en esta corrida; si no, Build Fixer
          // o Fullstack del catálogo (clasificación/paga los manda el
          // router al asignar modelo, como en la adaptación).
          const completedWriter = previousRoundExecutions.find(
            (e) => e.status === 'completed' && (e.touchedFiles?.length || 0) > 0
          );
          const repairAgent =
            selectedAgents.find((a) => a.id === completedWriter?.agentId) ||
            allCatalogAgents.find(
              (a) => a.enabled && a.id === 'agent-build-fixer'
            ) ||
            allCatalogAgents.find(
              (a) =>
                a.enabled &&
                String(a.specializedRole || '').toLowerCase() === 'fullstack_developer'
            ) ||
            selectedAgents[0];
          if (!repairAgent) break;
          if (!selectedAgents.some((a) => a.id === repairAgent.id)) {
            selectedAgents.push(repairAgent);
            const [assignment] = this.smartRouter.assignModelsForRun({
              agents: [repairAgent],
              coordinationMode,
              instruction: input.instruction,
              estimatedContextChars: input.instruction.length + 4000,
              hasImages: inlineImages.length > 0,
              freeModeOnly,
              allowPaid,
              fallbackProvider: orchestratorTarget.provider,
              manualOverrides: input.manualOverrides,
              routingProfile,
              ownerUid,
            });
            if (assignment) {
              assignmentByAgent.set(repairAgent.id, assignment);
              routingAssignments.push(assignment);
            }
            ctrl.maxCalls += RECRUITED_CALL_BONUS;
          }
          finalRepairAgentId = repairAgent.id;
          const pendingPaths = pendingWork.map((w) => w.path);
          taskAssignments[repairAgent.id] = buildFinalRepairInstruction({
            objective: input.instruction,
            pending: pendingWork,
          });
          dependencyMap[repairAgent.id] = [];
          const existingMember = memberPlanById.get(repairAgent.id);
          memberPlanById.set(repairAgent.id, {
            agentId: repairAgent.id,
            agentName: repairAgent.name,
            role: repairAgent.role,
            specializedRole: repairAgent.specializedRole,
            domain: repairAgent.domain,
            specialty: repairAgent.specialty,
            score: existingMember?.score ?? 95,
            matchedCapabilities: existingMember?.matchedCapabilities || [],
            reason: `Ronda final de reparación Fase 18.1: ${replacement.reason}`,
            waveIndex: 0,
            dependsOnAgentIds: [],
            responsibility: taskAssignments[repairAgent.id],
            dynamicallyAdded: existingMember?.dynamicallyAdded ?? true,
            ownedPathPatterns: pendingPaths,
            authorizedPaths: pendingPaths,
          });
          // Transferencia real de propiedad en el plan compartido.
          for (const p of pendingPaths) sharedPlan.sharedFileOwners[p] = repairAgent.id;
          let repairTask = sharedPlan.tasks.find((t) => t.agentId === repairAgent.id);
          if (!repairTask) {
            repairTask = {
              agentId: repairAgent.id,
              agentName: repairAgent.name,
              specializedRole: repairAgent.specializedRole,
              waveIndex: 0,
              responsibility: taskAssignments[repairAgent.id],
              ownedPaths: [],
              proposalOnlyPaths: [],
              dependsOnAgentIds: [],
              produces: 'Ronda final Fase 18.1: archivos pendientes por propiedad.',
              expects: 'Sin dependencias: entra al final con las propuestas ya escritas.',
              status: 'pendiente',
              evidence: [],
            };
            sharedPlan.tasks.push(repairTask);
          }
          repairTask.ownedPaths = Array.from(
            new Set([...repairTask.ownedPaths, ...pendingPaths])
          );
          repairTask.proposalOnlyPaths = repairTask.proposalOnlyPaths.filter(
            (p) => !pendingPaths.includes(p)
          );
          repairTask.status = 'pendiente';
          updateSharedPlanTask(sharedPlan, repairAgent.id, {
            evidence: `Ronda final Fase 18.1: hereda ${pendingPaths.join(', ')}. ${replacement.reason}`,
          });
          yield {
            event: 'stage_change',
            runId,
            stageId: 'fixing',
            label: `Ronda final de reparación: ${pendingPaths.length} archivo(s) pendiente(s) con un solo dueño`,
          };
        }

        // Smart early-convergence in multi-round mode: skip redundant Round 2+ when Round 1 converged with 0 errors/contradictions
        if (
          !isFinalRepairRound &&
          !isReauditRound &&
          roundNum > 1 &&
          input.mode === 'rounds' &&
          previousRoundExecutions.length > 0 &&
          !lastRoundAuditorErrors &&
          !previousRoundExecutions.some((e) => e.status === 'error') &&
          (run.rounds[run.rounds.length - 1]?.contradictions.length || 0) === 0
        ) {
          break;
        }

        const roundPhase: EngineeringPhase =
          roundNum === 1 ? (allowWorkspaceWrite ? 'IMPLEMENT' : 'DESIGN') : 'REVIEW';
        if (run.engineering) {
          run.engineering.currentPhase = roundPhase;
          if (!run.engineering.phasesCompleted.includes(roundPhase)) {
            run.engineering.phasesCompleted.push(roundPhase);
          }
          yield { event: 'phase_change', runId, phase: roundPhase, paused: ctrl.paused };
        }
        yield { event: 'round_start', runId, roundNumber: roundNum };

        const executions = new Map<string, GlobalAgentExecution>();
        const queue: GlobalChatEvent[] = [];
        const queueWaiter: { resolve: (() => void) | null } = { resolve: null };
        const wakeQueue = () => {
          const fn = queueWaiter.resolve;
          if (fn) {
            queueWaiter.resolve = null;
            fn();
          }
        };
        const pushEvent = (ev: GlobalChatEvent) => {
          queue.push(ev);
          wakeQueue();
        };

        let lastTrackedStage: OrchestratorStageId = chronometer.snapshot().currentStageId;
        const transitionStage = (stageId: OrchestratorStageId, note?: string) => {
          if (lastTrackedStage === stageId) return;
          lastTrackedStage = stageId;
          chronometer.enterStage(stageId, note);
          pushEvent({
            event: 'stage_change',
            runId,
            stageId,
            label: stageLabelFor(stageId),
          });
        };

        const completedPeers = previousRoundExecutions.filter(
          (e) => e.status === 'completed' && e.output.trim()
        );
        const perPeerBudget = Math.max(
          700,
          Math.floor(7500 / Math.max(1, completedPeers.length))
        );
        const peerSummary =
          completedPeers.length > 0
            ? completedPeers
                .map(
                  (e) =>
                    `### ${e.agentName} (${e.specializedRole || e.role} · ${e.providerName}/${e.modelId}):\n${compactTextForBudget(e.output, perPeerBudget)}`
                )
                .join('\n\n')
            : '';

        const liveNotesText =
          run.liveNotes.length > 0
            ? run.liveNotes
                .map((n) => `- [${n.role.toUpperCase()}]: ${n.content}`)
                .join('\n')
            : '';

        const waveQueue = isReauditRound
          ? [
              {
                waveIndex: 0,
                focus: 'Re-auditoría Fase 37: solo lo afectado, solo quien reportó',
                agentIds: (qualityRepairPlan?.reauditAgentIds || []).filter(
                  (id) => selectedAgents.some((a) => a.id === id)
                ),
              },
            ]
          : isFinalRepairRound
          ? [
              {
                waveIndex: 0,
                focus: 'Ronda final de reparación (Fase 18.1/37): un solo dueño de lo pendiente',
                agentIds: [finalRepairAgentId],
              },
            ]
          : finalDag.waves.map((w) => ({
              waveIndex: w.waveIndex,
              focus: w.focus,
              agentIds: [...w.agentIds],
            }));
        if (!isFinalRepairRound && !isReauditRound && roundNum > 1 && coordinationMode === 'auto') {
          // Fase 11: la segunda ronda no repite todo el equipo. Solo los
          // responsables de errores/contradicciones/criterios pendientes y
          // un verificador si hace falta.
          const responsibleIds = new Set(
            previousRoundExecutions
              .filter(
                (e) =>
                  e.status === 'error' ||
                  e.status === 'blocked' ||
                  e.status === 'disconnected' ||
                  (e.toolLogs || []).some(
                    (tl) => tl.status === 'error' && !tl.nonBlocking && !tl.degraded
                  )
              )
              .map((e) => e.agentId)
          );
          const verifierRoles = new Set([
            'testing_specialist',
            'qa_engineer',
            'code_reviewer',
            'build_fixer',
            'appsec_auditor',
            'security_engineer',
          ]);
          let verifierKept = false;
          for (const wave of waveQueue) {
            wave.agentIds = wave.agentIds.filter((agentId) => {
              if (responsibleIds.has(agentId)) return true;
              const agent = selectedAgents.find((a) => a.id === agentId);
              const isVerifier = verifierRoles.has(String(agent?.specializedRole || ''));
              if (isVerifier && !verifierKept) {
                verifierKept = true;
                return true;
              }
              return false;
            });
          }
        }

        let roundAuditorErrors = false;
        const activeWaitByAgent = new Map<string, string>();
        const wantsExecForProject =
          allowWorkspaceWrite ||
          /bugfix_build|fullstack_app|enterprise_platform/.test(
            autonomousSelection.analysis.requestKind
          ) ||
          /\b(test|vitest|jest|pytest|build|compila|tsc)\b/i.test(input.instruction);

        const executeAgent = async (agent: AgentProfile, waveIndex: number) => {
          const waitId = activeWaitByAgent.get(agent.id);
          if (waitId) {
            chronometer.releaseWait(waitId);
            activeWaitByAgent.delete(agent.id);
          }

          if (roundNum > 1) {
            transitionStage('integration', `Integración y revisión cruzada (Ronda ${roundNum}).`);
          } else if (
            agent.role === 'auditor' ||
            /(qa_engineer|testing_specialist|code_reviewer)/.test(String(agent.specializedRole || ''))
          ) {
            transitionStage('testing', 'Ejecutando pruebas, revisión estática y auditoría.');
          } else if (String(agent.specializedRole || '') === 'build_fixer') {
            transitionStage('fixing', 'Corrigiendo errores detectados en build/diagnóstico.');
          } else if (
            agent.role === 'developer' ||
            agent.role === 'designer' ||
            agent.role === 'custom' ||
            waveIndex >= 1
          ) {
            transitionStage('development', 'Implementación paralela por especialistas.');
          }

          const assignment = assignmentByAgent.get(agent.id);
          const override = overrideByAgent.get(agent.id);
          const memberPlan = memberPlanById.get(agent.id);
          const effSpecialty = override?.specialty?.trim() || agent.specialty;
          const assignedProvider = assignment?.providerName || orchestratorTarget.provider;
          const assignedModel = assignment?.modelId || orchestratorTarget.model;

          const assignedTask =
            isFinalRepairRound && agent.id === finalRepairAgentId
              ? taskAssignments[agent.id]
              : roundNum === 1
                ? taskAssignments[agent.id]
              : input.mode === 'review'
                ? `Revisa críticamente las propuestas y cambios de tus compañeros (ronda ${roundNum - 1}), detecta errores/omisiones/contradicciones y entrega tu versión verificada.`
                : `Ronda de colaboración ${roundNum}: integra los aportes útiles del equipo, corrige fallos señalados por Auditor/Diseñador y refina la solución.`;

          const cfg = this.providers.get(assignedProvider, ownerUid);
          const available = this.providers.availableProviders(ownerUid);
          if (!cfg || !available.includes(assignedProvider)) {
            const failedExec: GlobalAgentExecution = {
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specializedRole: agent.specializedRole,
              domain: agent.domain,
              specialty: effSpecialty,
              providerName: assignedProvider,
              modelId: assignedModel || '-',
              status: 'disconnected',
              task: assignedTask,
              round: roundNum,
              waveIndex,
              progress: 0,
              output: '',
              error: !cfg
                ? `Proveedor "${assignedProvider}" no configurado.`
                : `Proveedor "${assignedProvider}" sin API Key activa o deshabilitado.`,
              errorCategory: 'invalid_key',
              dependsOnAgentIds: dependencyMap[agent.id] || [],
              routingReason: assignment?.reason,
              selectionReason: memberPlan?.reason,
              dynamicallyAdded: memberPlan?.dynamicallyAdded,
            };
            executions.set(agent.id, failedExec);
            if (this.supervisor) {
              const discObs = this.supervisor.observeIncident({
                ownerUid: input.ownerUid?.trim() || 'system',
                agentName: agent.name,
                providerName: assignedProvider,
                modelId: assignedModel || '-',
                operation: `global_chat_round_${roundNum}`,
                componentOrFile: `agent:${agent.id}`,
                rawError: failedExec.error || 'Proveedor desconectado',
                runId,
                taskId,
                sessionId,
              });
              pushEvent({
                event: 'supervisor_event',
                runId,
                incident: discObs.record,
                message: `${agent.name}: ${discObs.diagnosis.probableCause}`,
              });
            }
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specializedRole: agent.specializedRole,
              specialty: effSpecialty,
              waveIndex,
              dependsOnAgentIds: dependencyMap[agent.id] || [],
              selectionReason: memberPlan?.reason,
              dynamicallyAdded: memberPlan?.dynamicallyAdded,
              status: 'disconnected',
              progress: 0,
              providerName: failedExec.providerName,
              modelId: failedExec.modelId,
              task: assignedTask,
              error: failedExec.error,
              routingReason: assignment?.reason,
            });
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: failedExec,
            });
            return;
          }

          if (ctrl.callCount >= ctrl.maxCalls) {
            const limitExec: GlobalAgentExecution = {
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specializedRole: agent.specializedRole,
              domain: agent.domain,
              specialty: effSpecialty,
              providerName: assignedProvider,
              modelId: assignedModel,
              status: 'cancelled',
              task: assignedTask,
              round: roundNum,
              waveIndex,
              progress: 0,
              output: '',
              error: `Límite máximo de llamadas por ejecución (${ctrl.maxCalls}) alcanzado.`,
            };
            executions.set(agent.id, limitExec);
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: limitExec,
            });
            return;
          }
          ctrl.callCount += 1;

          const agentAbort = new AbortController();
          ctrl.agentAborts.set(agent.id, agentAbort);
          const onMasterAbort = () => agentAbort.abort();
          masterAbort.signal.addEventListener('abort', onMasterAbort, { once: true });
          const attemptTimeoutMs = isKeylessPollinationsOnly
            ? Math.max(settings.defaultAgentTimeoutSec * 1000, 180_000)
            : settings.defaultAgentTimeoutSec * 1000;
          let activeTimeoutTimer: ReturnType<typeof setTimeout> | undefined;

          const startedTiming = chronometer.startAgentExecution({
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            specializedRole: agent.specializedRole,
            round: roundNum,
            waveIndex,
          });
          const startedAt = startedTiming.startedAt || new Date().toISOString();
          const execObj: GlobalAgentExecution = {
            executionId: startedTiming.executionId,
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            specializedRole: agent.specializedRole,
            domain: agent.domain,
            specialty: effSpecialty,
            providerName: assignedProvider,
            modelId: assignedModel,
            status: 'connecting',
            task: assignedTask,
            round: roundNum,
            waveIndex,
            progress: 10,
            startedAt,
            waitMs: startedTiming.waitMs,
            output: '',
            dependsOnAgentIds: dependencyMap[agent.id] || [],
            dependsOnNames: (dependencyMap[agent.id] || []).map(
              (depId) =>
                selectedAgents.find((a) => a.id === depId)?.name || depId
            ),
            routingReason: assignment?.reason,
            selectionReason: memberPlan?.reason,
            dynamicallyAdded: memberPlan?.dynamicallyAdded,
            diversityApplied: assignment?.diversityApplied,
            toolLogs: [],
            recoveryEvents: [],
            touchedFiles: [],
            generatedAssetUrls: [],
          };
          executions.set(agent.id, execObj);
          pushEvent({
            event: 'agent_status',
            runId,
            roundNumber: roundNum,
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            specializedRole: agent.specializedRole,
            specialty: effSpecialty,
            waveIndex,
            dependsOnAgentIds: dependencyMap[agent.id] || [],
            selectionReason: memberPlan?.reason,
            dynamicallyAdded: memberPlan?.dynamicallyAdded,
            status: 'connecting',
            progress: 10,
            providerName: assignedProvider,
            modelId: assignedModel,
            task: assignedTask,
            routingReason: assignment?.reason,
            diversityApplied: assignment?.diversityApplied,
          });

          let activeErrorId: string | null = null;
          let agentRetries = 0;
          let agentKeyRotations = 0;
          const agentSwitches: ExecutionProviderSwitch[] = [];
          let agentOriginalError: string | undefined;
          let agentOriginalErrorCategory: AiErrorCategory | undefined;
          const agentExecId = `exec-${runId}-${agent.id}-r${roundNum}`;
          try {
            const toolTask = chronometer.startTask({
              agentId: agent.id,
              agentName: agent.name,
              round: roundNum,
              name: 'Inspección técnica y herramientas',
              category: 'toolchain',
            });
            // Execute real specialized toolchains before LLM reasoning across all 32+ roles (coalesced via RunInspectionCache)
            const toolRes = await this.runSpecializedToolchainForAgent({
              agent,
              instruction: input.instruction,
              projectPath,
              allowExecTests: wantsExecForProject && (allowWorkspaceWrite || roundNum > 1 || Boolean(projectPath)),
              freeModeOnly,
              allowPaid,
              uploadedRecords,
              docRecords,
              inspectionCache,
              ownerUid,
              incrementalTargets: incrementalDecision.enabled
                ? memberPlan?.authorizedPaths?.length
                  ? memberPlan.authorizedPaths
                  : affectedPathsForTeam
                : undefined,
              ownedPathPatterns: memberPlan?.ownedPathPatterns,
              authorizedPaths: memberPlan?.authorizedPaths,
            });
            chronometer.finishTask(toolTask.id, 'completed', {
              cacheHit: toolRes.logs.some((l) => Boolean(l.cacheHit)),
              detail: `${toolRes.logs.length} herramienta(s)`,
            });
            pushEvent({ event: 'task_timing', runId, task: { ...toolTask } });

            if (toolRes.hasErrors) roundAuditorErrors = true;
            for (const log of toolRes.logs) {
              execObj.toolLogs!.push(log);
              if (typeof log.durationMs === 'number') {
                chronometer.recordInstantTask({
                  agentId: agent.id,
                  agentName: agent.name,
                  round: roundNum,
                  name: `Tool: ${log.tool}`,
                  category: 'toolchain',
                  durationMs: log.durationMs,
                  status: log.status === 'error' ? 'failed' : 'completed',
                  cacheHit: log.cacheHit,
                  detail: log.target,
                });
              }
              if (effectiveSkillEngine && skillRecords.length > 0 && log.status !== 'blocked') {
                const mappedToolId =
                  log.tool === 'security_scan'
                    ? 'cap:quality_classification_gate'
                    : log.tool === 'cross_module'
                      ? 'cap:cross_module_verifier'
                      : log.tool === 'tests'
                        ? 'native:workspace.test_runner'
                        : log.tool === 'typecheck'
                          ? 'tsc'
                          : log.tool === 'webgl'
                            ? 'cap:webgl_three_validator'
                            : log.tool.startsWith('cap:') || log.tool.startsWith('native:')
                              ? log.tool
                              : undefined;
                if (mappedToolId) {
                  recordOrchestratorSkillEvidence({
                    skillEngine: effectiveSkillEngine,
                    skillRecords,
                    toolId: mappedToolId,
                    agentId: agent.id,
                    operation: `toolchain:${log.tool}`,
                    detail: log.summary,
                    verified: log.status === 'ok',
                    errorReason: log.status === 'error' ? log.summary : undefined,
                  });
                }
              }
              pushEvent({
                event: 'agent_tool',
                runId,
                roundNumber: roundNum,
                agentId: agent.id,
                log,
              });
            }
            if (toolRes.assetUrls.length > 0) {
              execObj.generatedAssetUrls = toolRes.assetUrls;
            }
            const toolContext = toolRes.contextReport;

            const agentMemory = this.studioStore.buildScopedMemoryContext({
              scopes: ['agent'],
              agentId: agent.id,
              maxChars: 2000,
              ownerUid,
            });

            const rawWaveDeps = (dependencyMap[agent.id] || [])
              .map((depId) => executions.get(depId))
              .filter((d): d is GlobalAgentExecution => Boolean(d && d.output.trim()));
            const perDepBudget = Math.max(
              700,
              Math.floor(5500 / Math.max(1, rawWaveDeps.length))
            );
            const waveDeps = rawWaveDeps
              .map(
                (d) =>
                  `--- RESULTADO DE DEPENDENCIA (${d.agentName}) ---\n${compactTextForBudget(d.output, perDepBudget)}`
              )
              .join('\n\n');

            const canAgentWrite =
              allowWorkspaceWrite &&
              validateAgentActionPermission(agent, 'write_workspace').allowed &&
              Boolean(
                override?.canWriteFiles ??
                  (agent.canWriteFiles ||
                    agent.role === 'developer' ||
                    agent.role === 'designer' ||
                    agent.role === 'architect')
              );

            const agentBaseSnapshots = new Map<
              string,
              { sha256: string | null; content: string | null }
            >();
            if (canAgentWrite && projectPath && fs.existsSync(projectPath)) {
              const candidateRelPaths = new Set<string>([
                ...(this.workspace.listFiles('', projectPath, 80, ownerUid).map((f) => normalizeRelPath(f.path, projectPath))),
                ...(memberPlan?.authorizedPaths || []).map((p) => normalizeRelPath(p, projectPath)),
                // Fase 35: rutas exactas declaradas en propiedad, existan
                // o no todavía: su snapshot base null detecta la carrera
                // de creación si otro agente las crea primero.
                ...(memberPlan?.ownedPathPatterns || [])
                  .filter((p) => !p.includes('*'))
                  .map((p) => normalizeRelPath(p, projectPath)),
                ...extractNamedInstructionPaths(input.instruction).map((p) =>
                  normalizeRelPath(p, projectPath)
                ),
                'package.json',
                'tsconfig.json',
                'vite.config.ts',
                'tailwind.config.cjs',
                'index.html',
                'src/types/index.ts',
              ]);
              for (const rel of candidateRelPaths) {
                if (!rel || rel.startsWith('..')) continue;
                try {
                  const abs = this.workspace.safePath(rel, projectPath, false, ownerUid);
                  if (fs.existsSync(abs) && fs.statSync(abs).isFile() && fs.statSync(abs).size <= 512_000) {
                    const text = fs.readFileSync(abs, 'utf-8');
                    agentBaseSnapshots.set(rel, { sha256: sha256Text(text), content: text });
                    if (!runPreWriteSnapshots.has(rel)) {
                      runPreWriteSnapshots.set(rel, text);
                    }
                  } else {
                    agentBaseSnapshots.set(rel, { sha256: null, content: null });
                    if (!runPreWriteSnapshots.has(rel)) {
                      runPreWriteSnapshots.set(rel, null);
                    }
                  }
                } catch {
                  // skip inaccessible snapshot path
                }
              }
            }

            const agentAuthorizedPaths =
              memberPlan?.authorizedPaths && memberPlan.authorizedPaths.length > 0
                ? memberPlan.authorizedPaths
                : affectedPathsForTeam;
            const ownedPatterns = memberPlan?.ownedPathPatterns || [];
            const proposalOnlyPatterns = [...(memberPlan?.proposalOnlyPaths || [])];
            const reservationConflicts: Array<{ path: string; ownerAgentId: string; reason: string }> = [];

            if (canAgentWrite && projectPath) {
              const matchedWorkspaceOwned =
                ownedPatterns.length > 0
                  ? Array.from(agentBaseSnapshots.entries())
                      .filter(([, snap]) => snap.sha256 !== null)
                      .map(([rel]) => rel)
                      .filter((rel) => ownedPatterns.some((pat) => matchesDomainPathPattern(rel, pat)))
                  : [];
              // Fase 35 · reserva de creación: el plan reserva también
              // las rutas NUEVAS declaradas (autorizadas exactas, exactas
              // en propiedad, exactas del plan compartido y nombradas en
              // la instrucción dentro de tu propiedad), no solo archivos
              // existentes. El primer agente que reserva un archivo nuevo
              // es su dueño; el segundo entrega propuesta.
              const declaredExactPaths = [
                ...(memberPlan?.authorizedPaths || []),
                ...ownedPatterns.filter((p) => !p.includes('*')),
                ...(sharedPlan.tasks
                  .find((t) => t.agentId === agent.id)
                  ?.ownedPaths.filter((p) => !p.includes('*')) || []),
                ...extractNamedInstructionPaths(input.instruction).filter((p) =>
                  ownedPatterns.some((pat) => matchesDomainPathPattern(p, pat))
                ),
              ].filter((p) => p && !p.includes('*'));
              const reserveTargets = Array.from(
                new Set(
                  (incrementalDecision.enabled && agentAuthorizedPaths.length > 0
                    ? [...agentAuthorizedPaths, ...declaredExactPaths]
                    : [...declaredExactPaths, ...matchedWorkspaceOwned]
                  ).map((p) => normalizeRelPath(p, projectPath))
                )
              );
              // Fase 32: árbitro ANTES de escribir. El resultado de la
              // reserva ya no se descarta: si otro agente es dueño, la
              // ruta pasa a solo-propuesta para este agente y se le dice
              // en el prompt; no sobrescribe el trabajo del dueño.
              for (const resPath of reserveTargets) {
                if (!resPath || resPath.startsWith('..')) continue;
                const snap = agentBaseSnapshots.get(resPath);
                const patchReserve = runPatchManager.reserveFile({
                  runId,
                  agentId: agent.id,
                  taskId: `${runId}:${agent.id}:r${roundNum}`,
                  rootPath: projectPath,
                  filePath: resPath,
                  baseSha256: snap ? snap.sha256 : undefined,
                  allowSameAgentReuse: true,
                });
                const leaseReserve = this.leaseRegistry.reserveFile({
                  runId,
                  agentId: agent.id,
                  taskId: `${runId}:${agent.id}:r${roundNum}`,
                  rootPath: projectPath,
                  filePath: resPath,
                  baseSha256: snap ? snap.sha256 : undefined,
                  allowSameAgentReuse: true,
                });
                const conflict = !patchReserve.acquired
                  ? patchReserve
                  : !leaseReserve.acquired
                    ? leaseReserve
                    : null;
                if (conflict) {
                  reservationConflicts.push({
                    path: resPath,
                    ownerAgentId: conflict.conflictOwner?.agentId || 'otro agente',
                    reason: conflict.reason || 'reservado por otro agente',
                  });
                  if (!proposalOnlyPatterns.includes(resPath)) {
                    proposalOnlyPatterns.push(resPath);
                  }
                  // Fase 35: el conflicto también vive en el plan
                  // compartido, para que la guarda de escritura lo haga
                  // cumplir (propuesta que espera), no solo el prompt.
                  const selfTask = sharedPlan.tasks.find(
                    (t) => t.agentId === agent.id
                  );
                  if (selfTask && !selfTask.proposalOnlyPaths.includes(resPath)) {
                    selfTask.proposalOnlyPaths.push(resPath);
                  }
                }
              }
            }

            const ownershipHint =
              canAgentWrite && (ownedPatterns.length > 0 || proposalOnlyPatterns.length > 0 || reservationConflicts.length > 0 || (run.touchedFiles?.length || 0) > 0 || (input.alreadyCompletedFiles?.length || 0) > 0)
                ? `\n\nCOORDINACIÓN DE PROPIEDAD DE ARCHIVOS (OBLIGATORIO PARA CERO CONFLICTOS):
${ownedPatterns.length > 0 ? `- TUS ARCHIVOS EN PROPIEDAD EXCLUSIVA: ${ownedPatterns.join(', ')}. Eres el escritor principal de estas rutas.` : ''}
${proposalOnlyPatterns.length > 0 ? `- ARCHIVOS COMPARTIDOS (SOLO PROPUESTA / MERGE COORDINADO): ${proposalOnlyPatterns.join(', ')}. Si requieres agregar dependencias en package.json, etiquetas en index.html o tipos compartidos, usa "action": "modify" con "edits" o entrega solo los bloques necesarios para integrar sin sobrescribir el trabajo de otros especialistas.` : ''}
${(input.alreadyCompletedFiles?.length || 0) > 0 ? `- ARCHIVOS COMPLETADOS EN CHECKPOINT PREVIO (NO DUPLICAR NI RECREAR): ${input.alreadyCompletedFiles!.slice(0, 20).join(', ')}.` : ''}
${reservationConflicts.length > 0 ? `- ÁRBITRO DE RESERVAS (Fase 32): estos archivos ya tienen dueño en esta corrida y para ti son SOLO PROPUESTA, no los sobrescribas: ${reservationConflicts.map((c) => `${c.path} (dueño: ${c.ownerAgentId})`).join(', ')}. Entrega tu propuesta en edits para que el dueño la integre.` : ''}
${(run.touchedFiles?.length || 0) > 0 ? `- ARCHIVOS YA ESCRITOS EN ESTA EJECUCIÓN: ${run.touchedFiles!.slice(0, 20).join(', ')}. No los regeneres ni los sobrescribas por completo si ya existen y cumplen su contrato.` : ''}`
                : '';

            const incrementalWriteHint =
              canAgentWrite && incrementalDecision.enabled
                ? `\n\nINCREMENTAL_REPAIR_MODE ACTIVO (ALCANCE: ${incrementalDecision.scope.toUpperCase()}):
- projectId: ${resolvedRunProjectId || 'local'} · workspace: "${path.basename(projectPath) || 'workspace'}"
- Archivos autorizados prioritarios: ${agentAuthorizedPaths.length > 0 ? agentAuthorizedPaths.join(', ') : '(solo archivos directamente relacionados)'}
- PROHIBIDO regenerar proyectos, App.tsx, package.json, index.html o crear archivos/componentes duplicados.
- Para archivos EXISTENTES usa "action": "modify" con "edits": [{ "search": "bloque exacto existente", "replace": "bloque corregido" }] (o "diff": "--- a/ruta\\n+++ b/ruta\\n@@ ... @@") conservando intacto el resto del archivo.
- Solo crea un archivo nuevo si es estrictamente imprescindible y comprobaste en PROYECTO ACTIVO que no existe ya una implementación equivalente.`
                : '';

            const writeProtocol = canAgentWrite
              ? `${ownershipHint}${incrementalWriteHint}\n\nPROTOCOLO DE ESCRITURA EN PROYECTO Y LIVE STUDIO (OBLIGATORIO CUANDO CREES O MODIFIQUES CÓDIGO):
Para que tus archivos aparezcan automáticamente en el explorador, editor y vista previa de Live Studio (proyecto "${path.basename(projectPath) || 'workspace'}"), incluye AL FINAL de tu respuesta un bloque JSON exacto:
\`\`\`minato-actions
{
  "folders": ["src"],
  "files": [
    { "path": "index.html", "action": "create", "content": "<!DOCTYPE html>..." }
  ]
}
\`\`\`
REGLAS: Usa rutas relativas válidas (sin '..'), entrega el código completo y funcional sin TODOs, sin "..." ni truncamientos. Si generas un proyecto extenso (>1500 líneas), divídelo en módulos pequeños cohesivos y entrega archivos completos.
- RAÍZ Y ARQUITECTURA ÚNICA (OBLIGATORIO): Escribe los archivos directamente en la raíz del proyecto activo (\`index.html\`, \`package.json\`, \`src/...\`). NO crees subcarpetas duplicadas ni archivos duplicados: usa UN SOLO \`index.html\` en la raíz (NUNCA \`src/index.html\`), UN SOLO archivo de arranque (\`src/main.tsx\` o \`src/index.tsx\`, nunca ambos), UN SOLO archivo de configuración (\`tailwind.config.js\` o \`.ts\`, nunca \`.js\` + \`.cjs\`), y UN SOLO archivo por módulo en cada carpeta (nunca \`taskService.ts\` + \`taskService.tsx\`). Nunca uses identificadores de JS como nombre de archivo (ej. \`React.lazy\`).
- ACTIVOS HTML Y MÓDULOS ESM (OBLIGATORIO): Todo \`<script src="...">\` o \`<link rel="stylesheet" href="...">\` local referenciado desde cualquier archivo \`.html\` DEBE existir en la ruta exacta indicada (inclúyelo en el mismo bloque \`minato-actions\`). Todo \`<script src="...">\` que apunte a \`.ts\`, \`.tsx\`, \`.jsx\`, \`.mts\` o \`.mjs\` DEBE incluir \`type="module"\`.
- CONTRATO DE EXPORTS/IMPORTS Y MÉTODOS (OBLIGATORIO): Antes de importar \`{ X }\`, un default export o invocar \`objeto.metodo()\`, verifica el nombre, forma y firma EXACTA en el archivo proveedor. Si \`storageService\` exporta \`{ get, set, remove }\`, los consumidores SOLO pueden invocar \`.get()\`, \`.set()\`, \`.remove()\` — NUNCA inventes métodos inexistentes como \`storageService.getTasks()\`. Si un módulo exporta un objeto agrupado, expón también los exports nombrados requeridos.
- COMPATIBILIDAD ESM / CJS EN NAVEGADOR Y LIVE PREVIEW (OBLIGATORIO): Prefiere APIs nativas del navegador cuando basten (ej. \`Blob\` + \`URL.createObjectURL\` + \`<a download>\` en lugar de \`file-saver\`; \`crypto.randomUUID()\` en lugar de \`uuid\`; \`Intl.DateTimeFormat\` para fechas simples; \`crypto.subtle\` en lugar de \`crypto-js\`). En librerías externas CJS/UMD (como \`file-saver\`, \`jszip\`, \`papaparse\`, \`dompurify\`, \`js-cookie\`, \`crypto-js\`, \`moment\`, \`lodash\`), NO asumas exports nombrados en ESM nativo/\`esm.sh\`: usa \`import defaultExport from 'paquete'\` o verifica el contrato ESM real del paquete.
- DEPENDENCIAS EN package.json (OBLIGATORIO): Todo paquete npm externo importado en cualquier archivo (p. ej. \`framer-motion\`, \`lucide-react\`, \`react-icons\`, \`react-scroll\`, \`zod\`, \`recharts\`, etc.) DEBE declararse en \`package.json\` (\`dependencies\` para runtime, \`devDependencies\` para build/testing). No importes paquetes que no estén declarados en \`package.json\`.`
              : `\n\nMODO SOLO LECTURA ACTIVO:
NO tienes permiso para escribir archivos en disco en esta ejecución.
REGLA DE HONESTIDAD: NUNCA afirmes que "los archivos fueron creados" o "guardados en el proyecto". Presenta el código completo como propuesta dentro de bloques markdown claramente etiquetados con el nombre de cada archivo (ejemplo: ### \`index.html\` seguido de \`\`\`html) para que el usuario pueda revisarlo o aplicarlo a Live Studio con un clic.`;

            // Fase 32: el contrato completo de la ficha (deliverable,
            // doNotDo, whenToIntervene, escalateTo, restrictions) y las
            // reglas duras por specializedRole entran al prompt real.
            const roleStrictRules = buildAgentContractPrompt(agent);

            const legacyBusContext = this.messageBus.buildContextForAgent(runId, agent.id, 8);
            const engBusContext = this.engineering
              ? this.engineering.bus.selectContextForAgent(runId, agent.id, agent.role, 6)
              : '';
            const busContext = [legacyBusContext, engBusContext].filter(Boolean).join('\n\n');

            // Fase 39: ensamblado por agente con presupuesto. Cada agente
            // recibe solo su parte (rol en el system prompt, sus archivos
            // propios, lecciones/skills aplicables) y la compactación
            // automática por umbral se declara sin perder plan (va fuera,
            // completo) ni contratos/instrucción/subtarea (protegidos).
            let lastContextCompaction: CompactionResult | null = null;
            const buildUserPrompt = (compactMode: boolean) => {
              const effectiveCompact = compactMode || Boolean(input.reducedContext);
              const targetSpec = resolveModelContextSpec(assignedProvider, assignedModel);
              const modelCharCap = Math.min(
                effectiveCompact ? 7_500 : 18_500,
                Math.max(4_000, Math.floor(targetSpec.effectiveRequestWindow * (effectiveCompact ? 1.4 : 2.6)))
              );
              const authorityBriefing = runAuthority.buildAgentBriefing(agent.id).summaryText;
              const ownFiles = Array.from(
                new Set([...agentAuthorizedPaths, ...ownedPatterns])
              ).slice(0, 40);
              const sections = [
                {
                  id: 'instruccion',
                  kind: 'instruction' as const,
                  text: `INSTRUCCIÓN GLOBAL DEL USUARIO:\n${effectiveCompact ? compactTextForBudget(input.instruction, 1200) : compactTextForBudget(input.instruction, 3500)}`,
                },
                { id: 'contrato-autoridad', kind: 'contract' as const, text: authorityBriefing },
                {
                  id: 'subtarea',
                  kind: 'task' as const,
                  text: `TU SUBTAREA ASIGNADA (Ronda ${roundNum}):\n${assignedTask}`,
                },
                ...(ownFiles.length > 0
                  ? [
                      {
                        id: 'archivos-propios',
                        kind: 'own-files' as const,
                        ownerAgentId: agent.id,
                        priority: 90,
                        text: `TUS ARCHIVOS PROPIOS (solo tu parte; lo de otros agentes no va en tu contexto):\n${ownFiles.join('\n')}`,
                      },
                    ]
                  : []),
                ...(liveNotesText
                  ? [
                      {
                        id: 'intervenciones-en-vivo',
                        kind: 'instruction' as const,
                        text: `INTERVENCIONES EN VIVO DEL USUARIO:\n${liveNotesText}`,
                      },
                    ]
                  : []),
                ...(waveDeps
                  ? [
                      {
                        id: 'dependencias',
                        kind: 'shared' as const,
                        priority: 80,
                        text: effectiveCompact
                          ? compactTextForBudget(waveDeps, 1200)
                          : compactTextForBudget(waveDeps, 4500),
                      },
                    ]
                  : []),
                ...(toolContext
                  ? [
                      {
                        id: 'herramientas',
                        kind: 'shared' as const,
                        priority: 70,
                        text: effectiveCompact
                          ? compactTextForBudget(toolContext, 1600)
                          : compactTextForBudget(toolContext, 5500),
                      },
                    ]
                  : []),
                ...(sharedContextText
                  ? [
                      {
                        id: 'contexto-compartido',
                        kind: 'shared' as const,
                        priority: 60,
                        text: effectiveCompact
                          ? compactTextForBudget(sharedContextText, 2000)
                          : compactTextForBudget(sharedContextText, 8500),
                      },
                    ]
                  : []),
                ...(sessionHistoryContext
                  ? [
                      {
                        id: 'historial-sesion',
                        kind: 'history' as const,
                        priority: 50,
                        text: `HISTORIAL PREVIO DE ESTA SESIÓN DE CHAT GLOBAL (conserva el contexto aunque haya cambiado el proveedor o modelo):\n${
                          effectiveCompact ? compactSessionHistoryContext : sessionHistoryContext
                        }`,
                      },
                    ]
                  : []),
                ...(peerSummary
                  ? [
                      {
                        id: 'resultados-previos',
                        kind: 'shared' as const,
                        priority: 40,
                        text: `RESULTADOS DE OTROS AGENTES DE LA RONDA ANTERIOR:\n${
                          effectiveCompact ? compactTextForBudget(peerSummary, 1500) : compactTextForBudget(peerSummary, 4500)
                        }`,
                      },
                    ]
                  : []),
                ...(busContext
                  ? [
                      {
                        id: 'bus-inter-agente',
                        kind: 'shared' as const,
                        priority: 30,
                        text: `BUS INTER-AGENTE (mensajes recientes):\n${effectiveCompact ? compactTextForBudget(busContext, 800) : compactTextForBudget(busContext, 2000)}`,
                      },
                    ]
                  : []),
              ];
              const assembled = compactContextIfOverThreshold({
                agentId: agent.id,
                thresholdChars: modelCharCap,
                sections,
              });
              lastContextCompaction = assembled;
              // Fase 14: el plan compartido va COMPLETO, fuera del recorte
              // por presupuesto; el resto del contexto sí se compacta.
              return `${formatSharedRunPlanForAgent(sharedPlan, agent.id)}\n\n${assembled.text}`;
            };

            const assignedSkillIdsForAgent = skillAssignmentsByAgent[agent.id] || [];
            let agentSkillRecords =
              assignedSkillIdsForAgent.length > 0
                ? skillRecords.filter((sr) => assignedSkillIdsForAgent.includes(sr.skillId))
                : [];
            if (agentSkillRecords.length === 0 && skillRecords.length > 0 && memberPlan?.dynamicallyAdded && effectiveSkillEngine) {
              const dynamicMap = effectiveSkillEngine.assignPertinentSkillsToAgents(skillRecords, [
                {
                  id: agent.id,
                  name: agent.name,
                  domain: agent.domain,
                  baseRole: agent.role,
                  specializedRole: agent.specializedRole,
                  specialty: agent.specialty,
                  allowedTools: agent.allowedTools,
                },
              ]);
              const dynIds = dynamicMap.get(agent.id) || [];
              skillAssignmentsByAgent[agent.id] = dynIds;
              agentSkillRecords = skillRecords.filter((sr) => dynIds.includes(sr.skillId));
            }
            // Fase 39: índice de skills con tope y conteo «N de M» (las de
            // este agente de las seleccionadas en la corrida); las
            // instrucciones ocupan el resto del presupuesto de skills.
            const skillIndex = buildSkillIndex(
              agentSkillRecords
                .filter((sr) => sr.state !== 'BLOCKED' && sr.state !== 'FAILED')
                .map((sr) => ({ id: sr.skillId, name: sr.name })),
              { maxChars: 900, totalCount: skillRecords.length }
            );
            const injectedSkillsText =
              effectiveSkillEngine && agentSkillRecords.length > 0
                ? effectiveSkillEngine.buildInjectedContext(agentSkillRecords, [agent.id], {
                    maxChars: Math.max(600, 3600 - skillIndex.chars),
                  })
                : '';
            if (run.engineering && agentSkillRecords.length > 0) {
              const set = new Set(run.engineering.appliedSkillIds || []);
              for (const sr of agentSkillRecords) {
                if (sr.state !== 'BLOCKED' && sr.state !== 'FAILED') set.add(sr.skillId);
              }
              run.engineering.appliedSkillIds = Array.from(set);
            }
            const skillsGuidance = injectedSkillsText
              ? compactTextForBudget(
                  `SKILLS APLICABLES (${skillIndex.label}):\n${skillIndex.text}\n${injectedSkillsText}`,
                  3600
                )
              : '';

            const updateProjectStrictRule =
              (operationIntent === 'update_project' || incrementalDecision.enabled) && projectPath
                ? `MODO ACTUALIZACIÓN DE PROYECTO EXISTENTE — INCREMENTAL_REPAIR_MODE (OBLIGATORIO): Estás operando sobre "${projectLifecycle?.name || path.basename(projectPath)}" (projectId: ${resolvedRunProjectId || 'local'}, workspace: "${projectPath}"). Debes respetar estrictamente los archivos existentes en PROYECTO ACTIVO. NO reconstruyas la aplicación, NO regeneres App.tsx ni package.json salvo necesidad directa verificada, NO dupliques carpetas ni componentes y aplica cambios incrementales por bloques ("edits" / "diff") preservando el código funcional y las versiones previas.${
                    incrementalDecision.enabled && agentAuthorizedPaths.length > 0
                      ? ` Archivos objetivo asignados: ${agentAuthorizedPaths.join(', ')}.`
                      : ''
                  }`
                : '';

            const sysPrompt = [
              `Eres el agente "${agent.name}" (rol: ${agent.role}) en MINATO ENGINEERING CORE.`,
              `Especialidad: ${effSpecialty}.`,
              agent.systemInstructions,
              roleStrictRules,
              updateProjectStrictRule,
              lessonsGuidance,
              skillsGuidance,
              writeProtocol,
              canAgentWrite ? REPAIR_PLAYBOOK : '',
              agentMemory ? `Tu memoria persistente:\n${agentMemory}` : '',
              'Responde en español con claridad técnica, estructura directa y sin relleno innecesario.',
            ]
              .filter(Boolean)
              .join('\n\n');

            execObj.status = 'working';
            execObj.progress = 25;
            this.executionHistory?.record({
              id: agentExecId,
              ownerUid,
              source: 'global_chat',
              runId,
              sessionId,
              taskId,
              agentId: agent.id,
              agentName: agent.name,
              operation: `global_chat_round_${roundNum}`,
              stage: 'agent_execution',
              projectPath: projectPath || undefined,
              componentOrFile: `agent:${agent.id}`,
              providerName: assignedProvider,
              modelId: assignedModel,
              initialProviderName: assignedProvider,
              initialModelId: assignedModel,
              status: 'running',
              durationMs: 0,
            });
            // Fase 14: plan en curso + guarda anti-bucle antes de llamar.
            // Si la corrida ya fue detenida (bucle/duración/delegación), el
            // motivo queda visible y no se hace otra llamada.
            updateSharedPlanTask(sharedPlan, agent.id, { status: 'en_curso' });
            const loopGuardBefore = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
              identity: {
                ownerUid,
                projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                sessionId,
                runId,
                executionId: runId,
                taskId,
                agentId: agent.id,
              },
              callSignature: `agent-call:${agent.id}:r${roundNum}:${sha256OfContent(assignedTask).slice(0, 12)}`,
              modeOverride: routingPlan.budgetMode,
            });
            if (loopGuardBefore && !loopGuardBefore.allowed) {
              throw new Error(loopGuardBefore.reason);
            }
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              status: 'working',
              progress: 25,
              providerName: assignedProvider,
              modelId: assignedModel,
            });

            const allowFallback =
              coordinationMode === 'manual' ? Boolean(override?.allowFallback) : true;
            const chunks: string[] = [];
            const failedTargets = new Set<string>();

            const runAgentAttempt = async (
              compactMode: boolean,
              forceFallback = false,
              continuationPrefix = '',
              preferLargerContext = false
            ) => {
              let userContent = buildUserPrompt(compactMode);
              // Fase 39: compactación automática declarada en la corrida
              // antes de llamar al modelo (plan/contratos intactos).
              if (lastContextCompaction?.compacted) {
                pushEvent({
                  event: 'context_optimized',
                  runId,
                  agentId: agent.id,
                  estimatedTokensBefore: Math.ceil(lastContextCompaction.charsBefore / 4),
                  estimatedTokensAfter: Math.ceil(lastContextCompaction.chars / 4),
                  maxInputTokens: Math.ceil(lastContextCompaction.thresholdChars / 4),
                  compactedComponents: [
                    ...lastContextCompaction.summarizedIds,
                    ...lastContextCompaction.omittedIds,
                  ],
                });
                run.liveNotes.push({
                  id: `fase39-compactacion-${agent.id}-${Date.now()}`,
                  role: 'orchestrator',
                  content: `Fase 39 · Contexto de ${agent.name} compactado por umbral (${lastContextCompaction.charsBefore} → ${lastContextCompaction.chars} caracteres, umbral ${lastContextCompaction.thresholdChars}); plan y contratos intactos. ${lastContextCompaction.declaration}`,
                  createdAt: new Date().toISOString(),
                });
              }
              if (continuationPrefix.trim()) {
                userContent += `\n\nCONTINUACIÓN OBLIGATORIA (el intento anterior se interrumpió tras generar una respuesta parcial; NO repitas el bloque ya generado, continúa exactamente desde el corte hasta completar):\n--- AVANCE PARCIAL YA GENERADO ---\n${compactTextForBudget(continuationPrefix, 3500)}\n--- FIN DE AVANCE PARCIAL ---`;
              }
              const useVisionImages =
                inlineImages.length > 0 &&
                (assignment?.matchedCapabilities.includes('vision') ||
                  agent.role === 'designer' ||
                  agent.role === 'researcher');

              const attemptAbort = new AbortController();
              const onParentAbort = () => attemptAbort.abort(agentAbort.signal.reason);
              if (agentAbort.signal.aborted) {
                attemptAbort.abort(agentAbort.signal.reason);
              } else {
                agentAbort.signal.addEventListener('abort', onParentAbort, { once: true });
              }
              const attemptStartedAt = Date.now();
              const hardCapMs = Math.min(Math.max(attemptTimeoutMs * 2, 120_000), 210_000);
              const timeoutSecLabel = Math.round(attemptTimeoutMs / 1000);
              const scheduleTimeout = (budgetMs: number) => {
                if (activeTimeoutTimer) clearTimeout(activeTimeoutTimer);
                const remaining = hardCapMs - (Date.now() - attemptStartedAt);
                if (remaining <= 0) {
                  ctrl.timedOutAgents.add(agent.id);
                  attemptAbort.abort(
                    new Error(
                      `Tiempo de espera agotado (${Math.round(hardCapMs / 1000)}s límite total) sin respuesta completa del proveedor.`
                    )
                  );
                  return;
                }
                const delay = Math.min(budgetMs, remaining);
                activeTimeoutTimer = setTimeout(() => {
                  ctrl.timedOutAgents.add(agent.id);
                  attemptAbort.abort(
                    new Error(
                      `Tiempo de espera agotado (${timeoutSecLabel}s) sin respuesta completa del proveedor.`
                    )
                  );
                }, delay);
              };
              scheduleTimeout(attemptTimeoutMs);

              const budgetedAgentMsgs = compactMessagesForBudget(
                [
                  { role: 'system', content: sysPrompt },
                  {
                    role: 'user',
                    content: userContent,
                    ...(useVisionImages ? { images: inlineImages.slice(0, 3) } : {}),
                  },
                ],
                { providerName: assignedProvider, modelId: assignedModel },
                { level: compactMode || input.reducedContext ? 'compact' : 'normal' }
              );
              if (budgetedAgentMsgs.optimized) {
                pushEvent({
                  event: 'context_optimized',
                  runId,
                  agentId: agent.id,
                  estimatedTokensBefore: budgetedAgentMsgs.estimatedInputTokensBefore,
                  estimatedTokensAfter: budgetedAgentMsgs.estimatedInputTokensAfter,
                  maxInputTokens: budgetedAgentMsgs.maxInputTokens,
                  compactedComponents: budgetedAgentMsgs.compactedComponents,
                });
              }

              let orderedFallbacks = assignment?.fallbackCandidates
                ? [...assignment.fallbackCandidates]
                : undefined;
              if (orderedFallbacks && failedTargets.size > 0) {
                const healthyCandidates = orderedFallbacks.filter(
                  (c) => !failedTargets.has(`${c.providerName}::${c.modelId}`.toLowerCase())
                );
                if (healthyCandidates.length > 0) {
                  orderedFallbacks = healthyCandidates;
                }
              }
              if (preferLargerContext && orderedFallbacks && orderedFallbacks.length > 1) {
                orderedFallbacks.sort((a, b) => {
                  const ctxA = resolveModelContextSpec(a.providerName, a.modelId).effectiveRequestWindow;
                  const ctxB = resolveModelContextSpec(b.providerName, b.modelId).effectiveRequestWindow;
                  return ctxB - ctxA;
                });
              }
              const attemptProvider =
                forceFallback && orderedFallbacks && orderedFallbacks.length > 0
                  ? orderedFallbacks[0].providerName
                  : assignedProvider;
              const attemptModel =
                forceFallback && orderedFallbacks && orderedFallbacks.length > 0
                  ? orderedFallbacks[0].modelId
                  : assignedModel;

              const baseOutputBeforeAttempt = execObj.output;
              const needSep =
                Boolean(continuationPrefix.trim()) &&
                baseOutputBeforeAttempt.length > 0 &&
                !baseOutputBeforeAttempt.endsWith('\n');
              let attemptOutput = '';
              let checkedPrefixOverlap = !continuationPrefix.trim();

              try {
                for await (const ev of this.executionBridge.askStreamManaged(
                  budgetedAgentMsgs.messages,
                  attemptProvider,
                  {
                    modelOverride: attemptModel,
                    temperature: temperatureForAgent(agent),
                    freeModeOnly,
                    allowPaid,
                    allowProviderFallback: allowFallback || forceFallback,
                    candidateOrder: orderedFallbacks,
                    signal: attemptAbort.signal,
                    scope: {
                      ownerUid,
                      projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                      sessionId,
                      runId,
                      executionId: runId,
                      taskId,
                      agentId: agent.id,
                      agentName: agent.name,
                      taskType: `global_${agent.role}`,
                      budgetMode: routingPlan.budgetMode,
                      role: agent.role,
                      requestId: `${runId}:${agent.id}:r${roundNum}:${continuationPrefix.trim() ? 'cont' : compactMode ? 'cmp' : forceFallback ? 'fb' : 'init'}`,
                    },
                  }
                )) {
                  if (ev.event === 'start') {
                    execObj.providerName = typeof ev.provider === 'string' && ev.provider ? ev.provider : execObj.providerName;
                    execObj.modelId = typeof ev.model === 'string' && ev.model ? ev.model : execObj.modelId;
                  } else if (ev.event === 'context_optimized') {
                    pushEvent({
                      event: 'context_optimized',
                      runId,
                      agentId: agent.id,
                      estimatedTokensBefore: ev.estimatedTokensBefore,
                      estimatedTokensAfter: ev.estimatedTokensAfter,
                      maxInputTokens: ev.maxInputTokens,
                      compactedComponents: ev.compactedComponents,
                      retryPass: ev.retryPass,
                    });
                  } else if (ev.event === 'key_rotated') {
                    scheduleTimeout(attemptTimeoutMs);
                    agentKeyRotations += 1;
                    agentRetries += 1;
                    if (!agentOriginalError) {
                      agentOriginalError = `Rotación automática de API Key en ${ev.provider || execObj.providerName} (respaldo #${ev.backupIndex})`;
                      agentOriginalErrorCategory = 'rate_limit';
                    }
                    pushEvent({
                      event: 'agent_status',
                      runId,
                      roundNumber: roundNum,
                      agentId: agent.id,
                      status: execObj.status,
                      progress: execObj.progress,
                      providerName: ev.provider || execObj.providerName,
                      modelId: ev.model || execObj.modelId,
                      error: `Rotación de clave en ${ev.provider || execObj.providerName} → ${ev.newKeyPreview || 'respaldo'}`,
                    });
                  } else if (ev.event === 'provider_fallback') {
                    scheduleTimeout(attemptTimeoutMs);
                    agentRetries += 1;
                    if (!agentOriginalError) {
                      agentOriginalError = ev.reason;
                      agentOriginalErrorCategory = ev.errorCategory;
                    }
                    agentSwitches.push({
                      timestamp: new Date().toISOString(),
                      fromProvider: ev.fromProvider,
                      fromModel: ev.fromModel,
                      toProvider: ev.toProvider,
                      toModel: ev.toModel,
                      reason: ev.reason,
                      errorCategory: ev.errorCategory,
                    });
                    const rec: RecoveryEvent = {
                      id: `rec-${crypto.randomUUID().slice(0, 8)}`,
                      timestamp: new Date().toISOString(),
                      agentId: agent.id,
                      agentName: agent.name,
                      fromProvider: ev.fromProvider,
                      fromModel: ev.fromModel,
                      toProvider: ev.toProvider,
                      toModel: ev.toModel,
                      errorCategory: ev.errorCategory,
                      reason: redactSecrets(ev.reason),
                      attempt: ev.attempt,
                    };
                    execObj.recoveryEvents!.push(rec);
                    run.recoveryLog!.push(rec);
                    const errRec = chronometer.recordError({
                      agentId: agent.id,
                      agentName: agent.name,
                      relatedTask: assignedTask.slice(0, 100),
                      errorType: ev.errorCategory,
                      originalMessage: ev.reason,
                      attempts: ev.attempt,
                    });
                    activeErrorId = errRec.errorId;
                    pushEvent({
                      event: 'error_recorded',
                      runId,
                      errorRecord: errRec,
                    });
                    pushEvent({
                      event: 'recovery_event',
                      runId,
                      roundNumber: roundNum,
                      agentId: agent.id,
                      recovery: rec,
                    });
                    this.executionHistory?.record({
                      id: agentExecId,
                      ownerUid,
                      source: 'global_chat',
                      runId,
                      sessionId,
                      taskId,
                      agentId: agent.id,
                      agentName: agent.name,
                      operation: `global_chat_round_${roundNum}`,
                      stage: 'provider_fallback',
                      projectPath: projectPath || undefined,
                      componentOrFile: `agent:${agent.id}`,
                      providerName: ev.toProvider || execObj.providerName,
                      modelId: ev.toModel || execObj.modelId,
                      initialProviderName: assignedProvider,
                      initialModelId: assignedModel,
                      status: 'recovering',
                      durationMs: Math.max(0, Date.now() - attemptStartedAt),
                      retries: agentRetries,
                      keyRotations: agentKeyRotations,
                      providerSwitches: agentSwitches,
                      originalError: agentOriginalError,
                      originalErrorCategory: agentOriginalErrorCategory,
                    });
                  } else if (ev.event === 'chunk' && ev.delta) {
                    scheduleTimeout(Math.min(attemptTimeoutMs, 75_000));
                    let chunkDelta = ev.delta;
                    if (!checkedPrefixOverlap && attemptOutput.length + chunkDelta.length >= 24) {
                      checkedPrefixOverlap = true;
                      const tail = baseOutputBeforeAttempt.slice(-120).trim();
                      const combinedStart = `${attemptOutput}${chunkDelta}`;
                      if (tail.length >= 24 && combinedStart.startsWith(tail)) {
                        const trimmed = combinedStart.slice(tail.length);
                        attemptOutput = '';
                        chunkDelta = trimmed;
                      }
                    }
                    if (chunkDelta) {
                      const emitDelta =
                        chunks.length > 0 && attemptChunksIsFirstOfAttempt(attemptOutput, needSep)
                          ? `\n${chunkDelta}`
                          : chunkDelta;
                      chunks.push(emitDelta);
                      attemptOutput += chunkDelta;
                      execObj.output = baseOutputBeforeAttempt
                        ? `${baseOutputBeforeAttempt}${needSep && !attemptOutput.startsWith('\n') ? '\n' : ''}${attemptOutput}`
                        : attemptOutput;
                      execObj.providerName = typeof ev.provider === 'string' && ev.provider ? ev.provider : execObj.providerName;
                      execObj.modelId = typeof ev.model === 'string' && ev.model ? ev.model : assignedModel;
                      execObj.progress = Math.min(92, 25 + Math.floor(chunks.length / 2));
                      pushEvent({
                        event: 'agent_delta',
                        runId,
                        roundNumber: roundNum,
                        agentId: agent.id,
                        delta: emitDelta,
                      });
                    }
                  } else if (ev.event === 'done') {
                    const resolvedAttempt = ev.response || attemptOutput;
                    if (baseOutputBeforeAttempt && resolvedAttempt) {
                      const tail = baseOutputBeforeAttempt.slice(-120).trim();
                      const deduped =
                        tail.length >= 24 && resolvedAttempt.startsWith(tail)
                          ? resolvedAttempt.slice(tail.length)
                          : resolvedAttempt;
                      const joiner =
                        !baseOutputBeforeAttempt.endsWith('\n') && !deduped.startsWith('\n')
                          ? '\n'
                          : '';
                      execObj.output = `${baseOutputBeforeAttempt}${joiner}${deduped}`;
                    } else {
                      execObj.output = resolvedAttempt || baseOutputBeforeAttempt || execObj.output;
                    }
                    execObj.providerName = typeof ev.provider === 'string' && ev.provider ? ev.provider : execObj.providerName;
                    execObj.modelId = typeof ev.model === 'string' && ev.model ? ev.model : execObj.modelId;
                    if (ev.usage) {
                      execObj.usage = ev.usage;
                      runUsageList.push(ev.usage);
                    }
                  }
                }
              } finally {
                if (activeTimeoutTimer) clearTimeout(activeTimeoutTimer);
                agentAbort.signal.removeEventListener('abort', onParentAbort);
              }
            };

            const attemptChunksIsFirstOfAttempt = (currentAttemptOut: string, needsJoiner: boolean) =>
              needsJoiner && currentAttemptOut.length === 0;

            const modelTask = chronometer.startTask({
              agentId: agent.id,
              agentName: agent.name,
              round: roundNum,
              name: `Llamada a modelo (${assignedProvider}/${assignedModel})`,
              category: 'model',
            });
            try {
              await runAgentAttempt(false, false);
              chronometer.finishTask(modelTask.id, 'completed');
              pushEvent({ event: 'task_timing', runId, task: { ...modelTask } });
              if (activeErrorId) {
                const resolvedErr = chronometer.updateErrorResolution(
                  activeErrorId,
                  'RESUELTO',
                  execObj.recoveryEvents?.length || 1
                );
                if (resolvedErr) {
                  pushEvent({ event: 'error_resolved', runId, errorRecord: resolvedErr });
                }
                activeErrorId = null;
              }
            } catch (firstErr: unknown) {
              chronometer.finishTask(modelTask.id, 'failed');
              pushEvent({ event: 'task_timing', runId, task: { ...modelTask } });
              const firstMsg =
                firstErr instanceof Error ? firstErr.message : String(firstErr);
              const firstCategory = classifyAiError(firstMsg);
              const userStopped =
                ctrl.userCancelledRun ||
                ctrl.userCancelledAgents.has(agent.id) ||
                agentAbort.signal.aborted;
              const wasTimeout = ctrl.timedOutAgents.has(agent.id) || firstCategory === 'timeout';
              const normalizedFirstMsg =
                wasTimeout && /cancelada por el usuario/i.test(firstMsg)
                  ? `Tiempo de espera agotado (${settings.defaultAgentTimeoutSec}s) sin respuesta completa del proveedor.`
                  : firstMsg;
              if (
                wasTimeout ||
                firstCategory === 'rate_limit' ||
                firstCategory === 'model_unavailable' ||
                firstCategory === 'connection_error' ||
                firstCategory === 'empty_or_malformed'
              ) {
                failedTargets.add(`${execObj.providerName}::${execObj.modelId}`.toLowerCase());
              }
              const hasPartialOutput = chunks.length > 0 && execObj.output.trim().length > 0;
              const managedBlockedRetry =
                isManagedHaltedError(firstErr) &&
                (firstErr.haltedByBudget ||
                  firstErr.haltedByCancellation ||
                  firstErr.haltedByIdempotency ||
                  (firstErr.nonRecoverable && !hasPartialOutput));
              // Fase 31: si ya probó el inicial + máx. 3 candidatos gratis
              // de otro proveedor y todos cayeron, no se quema otra ronda
              // (anti-bucle); solo continuación parcial/contexto reintenta.
              const freeRetryExhausted = /Reintento automático Fase 31/.test(firstMsg);
              const shouldRetryCompactOrSwitch =
                !userStopped &&
                !managedBlockedRetry &&
                !(freeRetryExhausted && !hasPartialOutput && firstCategory !== 'context_too_large') &&
                (hasPartialOutput ||
                  (firstCategory === 'context_too_large' && !isManagedHaltedError(firstErr)) ||
                  (!isManagedHaltedError(firstErr) &&
                    (isPayloadOrRateLimitError(normalizedFirstMsg) ||
                      firstCategory === 'connection_error' ||
                      firstCategory === 'rate_limit' ||
                      firstCategory === 'model_unavailable' ||
                      firstCategory === 'quota_exhausted' ||
                      wasTimeout ||
                      firstCategory === 'empty_or_malformed'))) &&
                (allowFallback ||
                  hasPartialOutput ||
                  firstCategory === 'context_too_large' ||
                  isPayloadOrRateLimitError(normalizedFirstMsg));

              if (shouldRetryCompactOrSwitch) {
                agentRetries += 1;
                if (!agentOriginalError) {
                  agentOriginalError = normalizedFirstMsg;
                  agentOriginalErrorCategory = wasTimeout ? 'timeout' : firstCategory;
                }
                transitionStage(
                  'fixing',
                  hasPartialOutput
                    ? `Continuando respuesta parcial en ${agent.name} (${wasTimeout ? 'timeout' : firstCategory}).`
                    : `Recuperando error en ${agent.name} (${wasTimeout ? 'timeout' : firstCategory}).`
                );
                if (!activeErrorId) {
                  const errRec = chronometer.recordError({
                    agentId: agent.id,
                    agentName: agent.name,
                    relatedTask: assignedTask.slice(0, 100),
                    errorType: wasTimeout ? 'timeout' : firstCategory,
                    originalMessage: normalizedFirstMsg,
                    attempts: 1,
                  });
                  activeErrorId = errRec.errorId;
                  pushEvent({ event: 'error_recorded', runId, errorRecord: errRec });
                }

                execObj.status = 'repairing';
                execObj.progress = Math.max(42, execObj.progress);
                pushEvent({
                  event: 'agent_status',
                  runId,
                  roundNumber: roundNum,
                  agentId: agent.id,
                  status: 'repairing',
                  progress: execObj.progress,
                  providerName: execObj.providerName,
                  modelId: execObj.modelId,
                  error: hasPartialOutput
                    ? `Stream interrumpido (${wasTimeout ? 'timeout' : firstCategory}); continuando desde avance parcial...`
                    : `Reintentando automáticamente (${wasTimeout ? 'timeout' : firstCategory})...`,
                });
                if (this.supervisor) {
                  const retryObs = this.supervisor.observeIncident({
                    ownerUid: input.ownerUid?.trim() || 'system',
                    agentName: agent.name,
                    providerName: execObj.providerName,
                    modelId: execObj.modelId,
                    operation: `global_chat_round_${roundNum}_attempt_1`,
                    componentOrFile: `agent:${agent.id}`,
                    rawError: normalizedFirstMsg,
                    timeoutTriggered: wasTimeout,
                    runId,
                    taskId,
                    sessionId,
                    retryCount: 1,
                    resolved: false,
                  });
                  pushEvent({
                    event: 'supervisor_event',
                    runId,
                    incident: retryObs.record,
                    message: `${agent.name}: recuperando ante ${retryObs.diagnosis.errorType} (${hasPartialOutput ? 'continuación parcial' : 'compactación/fallback'}).`,
                  });
                }
                const retryTask = chronometer.startTask({
                  agentId: agent.id,
                  agentName: agent.name,
                  round: roundNum,
                  stageId: 'fixing',
                  name: hasPartialOutput
                    ? `Continuación tras corte (${wasTimeout ? 'timeout' : firstCategory})`
                    : `Reintento y recuperación (${wasTimeout ? 'timeout' : firstCategory})`,
                  category: 'retry',
                });
                const delayMs = process.env.NODE_ENV === 'test' ? 20 : 450;
                await new Promise((r) => setTimeout(r, delayMs));
                ctrl.timedOutAgents.delete(agent.id);
                try {
                  await runAgentAttempt(
                    true,
                    allowFallback,
                    hasPartialOutput ? execObj.output : '',
                    firstCategory === 'context_too_large'
                  );
                  chronometer.finishTask(retryTask.id, 'completed');
                  pushEvent({ event: 'task_timing', runId, task: { ...retryTask } });
                  if (activeErrorId) {
                    const resolvedErr = chronometer.updateErrorResolution(activeErrorId, 'RESUELTO', 2);
                    if (resolvedErr) {
                      pushEvent({ event: 'error_resolved', runId, errorRecord: resolvedErr });
                    }
                    activeErrorId = null;
                  }
                } catch (retryErr: unknown) {
                  chronometer.finishTask(retryTask.id, 'failed');
                  pushEvent({ event: 'task_timing', runId, task: { ...retryTask } });
                  if (activeErrorId) {
                    const failedErr = chronometer.updateErrorResolution(activeErrorId, 'FALLIDO', 2);
                    if (failedErr) {
                      pushEvent({ event: 'error_resolved', runId, errorRecord: failedErr });
                    }
                    activeErrorId = null;
                  }
                  throw retryErr;
                }
              } else {
                throw firstErr;
              }
            }

            // Apply authorized workspace file/memory actions if emitted
            const writeTask = chronometer.startTask({
              agentId: agent.id,
              agentName: agent.name,
              round: roundNum,
              name: 'Aplicación de cambios en workspace',
              category: 'write',
            });
            const agentIncrementalOpts = {
              incrementalMode: incrementalDecision.enabled,
              authorizedPaths:
                incrementalDecision.enabled && agentAuthorizedPaths.length > 0
                  ? agentAuthorizedPaths
                  : undefined,
              instruction: input.instruction,
              runId,
              sessionId,
              executionId: runId,
              taskId,
              projectId: verifiedProjectId || projectLifecycle?.projectId || undefined,
              agentBaseSnapshots,
              sharedPlan,
              runMode: runModeResolution.effective,
              greenfield: runModeResolution.greenfield,
              alreadyAppliedFileHashes: input.alreadyAppliedFileHashes,
            };
            let applied = await this.applyWorkspaceActionsForAgentLocked(
              agent,
              execObj.output,
              projectPath,
              allowWorkspaceWrite,
              override,
              ownerUid,
              runPatchManager,
              `${runId}:${agent.id}:r${roundNum}`,
              agentIncrementalOpts
            );

            // Automatic anti-truncation continuation when generated files are incomplete
            if (
              allowWorkspaceWrite &&
              applied.incompleteFiles.length > 0 &&
              !ctrl.userCancelledRun &&
              !masterAbort.signal.aborted
            ) {
              for (const targetInc of applied.incompleteFiles.slice(0, 8)) {
                if (ctrl.userCancelledRun || masterAbort.signal.aborted) break;
                const contPrompt = buildContinuationPrompt(targetInc.report);
                let contOutput = '';
                try {
                  for await (const cev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      { role: 'user', content: contPrompt },
                    ],
                    execObj.providerName || assignedProvider,
                    {
                      modelOverride: execObj.modelId || assignedModel,
                      freeModeOnly,
                      allowPaid,
                      allowProviderFallback: allowFallback,
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'anti_truncation_continuation',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:cont:${sha256Text(targetInc.path).slice(0, 8)}`,
                      },
                    }
                  )) {
                    if (cev.event === 'chunk' && cev.delta) contOutput += cev.delta;
                    else if (cev.event === 'done' && cev.response) contOutput = cev.response;
                  }
                  const extractedCont = extractMinatoActions(contOutput, true);
                  const matchedFile = extractedCont?.files.find(
                    (f) => f.path === targetInc.path
                  );
                  if (matchedFile) {
                    const merged = mergeContinuedContent(
                      targetInc.content,
                      matchedFile.content
                    );
                    const mergedBlock = `\`\`\`minato-actions\n${JSON.stringify({
                      files: [{ path: targetInc.path, action: 'modify', content: merged }],
                    })}\n\`\`\``;
                    const reApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      mergedBlock,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(new Set([...applied.touched, ...reApplied.touched])),
                      logs: [...applied.logs, ...reApplied.logs],
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(reApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(reApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(reApplied.patchApplyFailures || []),
                      ],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) =>
                          item.path !== targetInc.path ||
                          reApplied.incompleteFiles.some((ri) => ri.path === item.path)
                      ),
                    };
                    execObj.output += `\n\n[Continuación anti-truncamiento aplicada a ${targetInc.path}]`;
                  }
                } catch {
                  // Keep initial incomplete log if continuation call fails
                }
              }
            }

            // Fase 32 estricta: contrato de salida Zod + nadie termina en
            // error/bloqueado sin reintentar SOLO su parte (con otro modelo
            // gratis según Fase 31) hasta OK o límite declarado con causa.
            {
              let strictAttemptsDone = 0;
              // Solo se valida la ÚLTIMA salida: el bloque rechazado queda
              // en el historial y no debe condenar el reintento bueno.
              let lastContractErrors = [
                ...validateAgentOutputContract(execObj.output || '').errors,
                // Fase 36: sin bloque minato-contract válido del
                // firmante, su parte se reintenta con el error exacto.
                ...(allowWorkspaceWrite
                  ? frozenContractOutputErrors(
                      sharedPlan,
                      agent.id,
                      execObj.output || ''
                    )
                  : []),
              ];
              for (;;) {
                const contractVerdict = { errors: lastContractErrors };
                const writerTouchedNothing = Boolean(
                  canAgentWrite &&
                    allowWorkspaceWrite &&
                    (memberPlan?.authorizedPaths?.length || 0) > 0 &&
                    applied.touched.length === 0 &&
                    writerClaimsCompletion(execObj.output || '') &&
                    !/solo an[aá]lisis|sin escribir archivos|no escrib[ií] archivos|propuesta sin aplicar/i.test(
                      execObj.output || ''
                    )
                );
                const strictDecision = decideStrictAgentRetry({
                  contractErrors: contractVerdict.errors,
                  writerTouchedNothing,
                  strictAttemptsDone,
                  cancelled: Boolean(
                    ctrl.userCancelledRun || masterAbort.signal.aborted
                  ),
                });
                if (!strictDecision.shouldRetry) {
                  if (
                    (contractVerdict.errors.length > 0 || writerTouchedNothing) &&
                    strictAttemptsDone > 0
                  ) {
                    applied.logs.push({
                      id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                      timestamp: new Date().toISOString(),
                      agentId: agent.id,
                      agentName: agent.name,
                      tool: 'strict_agent_retry',
                      status: 'blocked',
                      summary: `Reintento estricto agotado (${MAX_STRICT_AGENT_RETRIES}): ${strictDecision.reason}. Causa final: ${contractVerdict.errors.join('; ') || 'no tocó archivos de su parte'}.`,
                    });
                  }
                  break;
                }
                strictAttemptsDone += 1;
                const strictCandidate =
                  (assignment?.fallbackCandidates || []).find(
                    (c) =>
                      c.providerName !== (execObj.providerName || assignedProvider)
                  ) || assignment?.fallbackCandidates?.[0];
                const strictProvider =
                  strictCandidate?.providerName || execObj.providerName || assignedProvider;
                const strictModel =
                  strictCandidate?.modelId || execObj.modelId || assignedModel;
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'strict_agent_retry',
                  status: 'ok',
                  summary: `Reintento estricto ${strictAttemptsDone}/${MAX_STRICT_AGENT_RETRIES} con ${strictProvider}/${strictModel}: ${strictDecision.reason}`,
                });
                let strictOutput = '';
                try {
                  for await (const sev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content: `${buildUserPrompt(true)}\n\n${buildStrictRetryPrompt({
                          contractErrors: contractVerdict.errors,
                          writerTouchedNothing,
                          attempt: strictAttemptsDone,
                        })}`,
                      },
                    ],
                    strictProvider,
                    {
                      modelOverride: strictModel,
                      temperature: temperatureForAgent(agent),
                      freeModeOnly,
                      allowPaid,
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates,
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'strict_agent_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:strict-retry-${strictAttemptsDone}`,
                      },
                    }
                  )) {
                    if (sev.event === 'chunk' && sev.delta) strictOutput += sev.delta;
                    else if (sev.event === 'done' && sev.response) strictOutput = sev.response;
                    if (
                      (sev.event === 'start' || sev.event === 'chunk' || sev.event === 'done') &&
                      sev.provider
                    ) {
                      if (typeof sev.provider === 'string' && sev.provider) execObj.providerName = sev.provider;
                    }
                    if (
                      (sev.event === 'start' || sev.event === 'chunk' || sev.event === 'done') &&
                      sev.model
                    ) {
                      if (typeof sev.model === 'string' && sev.model) execObj.modelId = sev.model;
                    }
                  }
                } catch (strictErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'strict_agent_retry',
                    status: 'error',
                    summary: `Reintento estricto ${strictAttemptsDone} falló: ${strictErr instanceof Error ? strictErr.message : String(strictErr)}`,
                  });
                  continue;
                }
                if (!strictOutput.trim()) continue;
                lastContractErrors = [
                  ...validateAgentOutputContract(strictOutput).errors,
                  ...(allowWorkspaceWrite
                    ? frozenContractOutputErrors(
                        sharedPlan,
                        agent.id,
                        `${execObj.output || ''}\n${strictOutput}`
                      )
                    : []),
                ];
                execObj.output += `\n\n[Reintento estricto ${strictAttemptsDone} con ${strictProvider}/${strictModel}]\n${strictOutput}`;
                const strictApplied = await this.applyWorkspaceActionsForAgentLocked(
                  agent,
                  strictOutput,
                  projectPath,
                  allowWorkspaceWrite,
                  override,
                  ownerUid,
                  runPatchManager,
                  `${runId}:${agent.id}:r${roundNum}`,
                  agentIncrementalOpts
                );
                applied = {
                  touched: Array.from(new Set([...applied.touched, ...strictApplied.touched])),
                  logs: [...applied.logs, ...strictApplied.logs],
                  rewriteConversionFailures: [
                    ...(applied.rewriteConversionFailures || []),
                    ...(strictApplied.rewriteConversionFailures || []),
                  ],
                  metadataOnlyPaths: [
                    ...(applied.metadataOnlyPaths || []),
                    ...(strictApplied.metadataOnlyPaths || []),
                  ],
                  patchApplyFailures: [
                    ...(applied.patchApplyFailures || []),
                    ...(strictApplied.patchApplyFailures || []),
                  ],
                  incompleteFiles: applied.incompleteFiles.filter(
                    (item) => !strictApplied.touched.includes(item.path)
                  ),
                };
              }
            }

            // Fase 14.3: placeholder («...») de un agente escritor se
            // reintenta UNA vez con otro modelo/proveedor antes de
            // bloquearlo. Respeta cancelación y guarda anti-bucle; UNLIMITED
            // no añade tope de tokens.
            const placeholderPaths = applied.incompleteFiles
              .filter(
                (item) =>
                  isPlaceholderFileContent(item.content) &&
                  !applied.touched.includes(item.path)
              )
              .map((item) => item.path);
            const placeholderDecision = decidePlaceholderRetry({
              placeholderPaths,
              alreadyRetried: (execObj.toolLogs || []).some(
                (l) => l.tool === 'placeholder_retry'
              ),
              currentProvider: execObj.providerName || assignedProvider,
              currentModel: execObj.modelId || assignedModel,
              fallbackCandidates: assignment?.fallbackCandidates,
              cancelled: Boolean(
                ctrl.userCancelledRun || masterAbort.signal.aborted || !allowWorkspaceWrite
              ),
            });
            if (placeholderDecision.shouldRetry && placeholderDecision.candidate) {
              const loopGuardRetry = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
                identity: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: agent.id,
                },
                callSignature: `placeholder-retry:${agent.id}:r${roundNum}:${placeholderPaths.join(',')}`,
                modeOverride: routingPlan.budgetMode,
              });
              if (!loopGuardRetry || loopGuardRetry.allowed) {
                const retryLog = {
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'placeholder_retry',
                  target: placeholderPaths.join(', '),
                  status: 'ok' as const,
                  summary: `Reintento único por placeholder (Fase 14.3): ${placeholderDecision.reason}`,
                };
                applied.logs.push(retryLog);
                let retryOutput = '';
                try {
                  for await (const rev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content:
                          `${buildUserPrompt(true)}\n\nREINTENTO POR PLACEHOLDER: el modelo anterior entregó contenido placeholder («...») para ` +
                          `${placeholderPaths.join(', ')} y no se escribió nada. Entrega ahora el contenido COMPLETO y real de cada archivo ` +
                          `que modifiques, sin placeholders, sin símbolos inventados y con edits puntuales si el cambio es pequeño.`,
                      },
                    ],
                    placeholderDecision.candidate.providerName,
                    {
                      modelOverride: placeholderDecision.candidate.modelId,
                      freeModeOnly,
                      allowPaid,
                      // Fase 31: si este candidato cae por cuota/saturación/
                      // timeout, salta a otro gratis de otro proveedor.
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates ?? [placeholderDecision.candidate],
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'placeholder_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:placeholder-retry`,
                      },
                    }
                  )) {
                    if (rev.event === 'chunk' && rev.delta) retryOutput += rev.delta;
                    else if (rev.event === 'done' && rev.response) retryOutput = rev.response;
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.provider
                    ) {
                      if (typeof rev.provider === 'string' && rev.provider) execObj.providerName = rev.provider;
                    }
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.model
                    ) {
                      if (typeof rev.model === 'string' && rev.model) execObj.modelId = rev.model;
                    }
                  }
                  if (retryOutput.trim()) {
                    execObj.output += `\n\n[Reintento por placeholder con ${placeholderDecision.candidate.providerName}/${placeholderDecision.candidate.modelId}]\n${retryOutput}`;
                    const retryApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      retryOutput,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(new Set([...applied.touched, ...retryApplied.touched])),
                      logs: [...applied.logs, ...retryApplied.logs],
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(retryApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(retryApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(retryApplied.patchApplyFailures || []),
                      ],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) =>
                          !retryApplied.touched.includes(item.path) &&
                          retryApplied.incompleteFiles.some((ri) => ri.path === item.path) === false
                            ? !placeholderPaths.includes(item.path)
                            : true
                      ),
                    };
                    // Si el reintento escribió el archivo, ya no es incompleto.
                    applied.incompleteFiles = applied.incompleteFiles.filter(
                      (item) => !applied.touched.includes(item.path)
                    );
                  }
                } catch (retryErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'placeholder_retry',
                    target: placeholderPaths.join(', '),
                    status: 'error',
                    summary: `El reintento por placeholder con ${placeholderDecision.candidate.providerName}/${placeholderDecision.candidate.modelId} falló: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}. El agente queda bloqueado por evidencia si no escribió.`,
                  });
                }
              } else {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'placeholder_retry',
                  target: placeholderPaths.join(', '),
                  status: 'blocked',
                  summary: `Reintento por placeholder detenido por guarda anti-bucle: ${loopGuardRetry.reason}`,
                });
              }
            }

            // Fase 14.4: si la conversión de una reescritura rechazada a
            // edits no fue segura, el agente recibe el motivo exacto y
            // reintenta UNA vez, como el reintento de placeholder. Respeta
            // cancelación y guarda anti-bucle; UNLIMITED sin tope nuevo.
            // Solo bloquea por evidencia si el reintento también falla.
            const rewriteFailures = (applied.rewriteConversionFailures || []).filter(
              (f) => !applied.touched.includes(f.path)
            );
            const rewriteDecision = decideRewriteConversionRetry({
              failures: rewriteFailures,
              alreadyRetried: (execObj.toolLogs || []).some(
                (l) => l.tool === 'rewrite_conversion_retry'
              ),
              currentProvider: execObj.providerName || assignedProvider,
              currentModel: execObj.modelId || assignedModel,
              fallbackCandidates: assignment?.fallbackCandidates,
              cancelled: Boolean(
                ctrl.userCancelledRun || masterAbort.signal.aborted || !allowWorkspaceWrite
              ),
            });
            if (rewriteDecision.shouldRetry && rewriteDecision.candidate) {
              const loopGuardRewrite = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
                identity: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: agent.id,
                },
                callSignature: `rewrite-conversion-retry:${agent.id}:r${roundNum}:${rewriteFailures.map((f) => f.path).join(',')}`,
                modeOverride: routingPlan.budgetMode,
              });
              if (!loopGuardRewrite || loopGuardRewrite.allowed) {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'rewrite_conversion_retry',
                  target: rewriteFailures.map((f) => f.path).join(', '),
                  status: 'ok' as const,
                  summary: `Reintento único por conversión a edits no segura (Fase 14.4): ${rewriteDecision.reason}`,
                });
                let rewriteRetryOutput = '';
                try {
                  for await (const rev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content:
                          `${buildUserPrompt(true)}\n\nREINTENTO POR CONVERSIÓN A EDITS NO SEGURA: ` +
                          `tu reescritura completa fue rechazada y no pudo convertirse automáticamente a edits. Motivo exacto:\n` +
                          rewriteFailures.map((f) => `- ${f.path}: ${f.reason}`).join('\n') +
                          `\nEntrega ahora el cambio como edits puntuales search/replace con contexto único ` +
                          `(campo "edits" por archivo, sin "content" completo), sin símbolos inventados y sin tocar archivos fuera de tu propiedad.`,
                      },
                    ],
                    rewriteDecision.candidate.providerName,
                    {
                      modelOverride: rewriteDecision.candidate.modelId,
                      freeModeOnly,
                      allowPaid,
                      // Fase 31: si este candidato cae por cuota/saturación/
                      // timeout, salta a otro gratis de otro proveedor.
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates ?? [rewriteDecision.candidate],
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'rewrite_conversion_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:rewrite-conversion-retry`,
                      },
                    }
                  )) {
                    if (rev.event === 'chunk' && rev.delta) rewriteRetryOutput += rev.delta;
                    else if (rev.event === 'done' && rev.response) rewriteRetryOutput = rev.response;
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.provider
                    ) {
                      if (typeof rev.provider === 'string' && rev.provider) execObj.providerName = rev.provider;
                    }
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.model
                    ) {
                      if (typeof rev.model === 'string' && rev.model) execObj.modelId = rev.model;
                    }
                  }
                  if (rewriteRetryOutput.trim()) {
                    execObj.output += `\n\n[Reintento por conversión a edits con ${rewriteDecision.candidate.providerName}/${rewriteDecision.candidate.modelId}]\n${rewriteRetryOutput}`;
                    const rewriteRetryApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      rewriteRetryOutput,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(
                        new Set([...applied.touched, ...rewriteRetryApplied.touched])
                      ),
                      logs: [...applied.logs, ...rewriteRetryApplied.logs],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) => !rewriteRetryApplied.touched.includes(item.path)
                      ),
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(rewriteRetryApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(rewriteRetryApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(rewriteRetryApplied.patchApplyFailures || []),
                      ],
                    };
                  }
                } catch (retryErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'rewrite_conversion_retry',
                    target: rewriteFailures.map((f) => f.path).join(', '),
                    status: 'error',
                    summary: `El reintento por conversión a edits con ${rewriteDecision.candidate.providerName}/${rewriteDecision.candidate.modelId} falló: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}. El agente queda bloqueado por evidencia si no escribió.`,
                  });
                }
              } else {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'rewrite_conversion_retry',
                  target: rewriteFailures.map((f) => f.path).join(', '),
                  status: 'blocked',
                  summary: `Reintento por conversión a edits detenido por guarda anti-bucle: ${loopGuardRewrite.reason}`,
                });
              }
            }

            // Fase 14.5: en greenfield, solo metadatos no es avance. Se
            // redirige UNA vez pidiendo archivos de código reales, con
            // guarda anti-bucle y sin tope nuevo en UNLIMITED.
            const metadataDecision = decideMetadataOnlyRetry({
              metadataOnlyPaths: applied.metadataOnlyPaths || [],
              touchedFiles: applied.touched,
              alreadyRetried: (execObj.toolLogs || []).some(
                (l) => l.tool === 'metadata_only_retry'
              ),
              cancelled: Boolean(
                ctrl.userCancelledRun || masterAbort.signal.aborted || !allowWorkspaceWrite
              ),
            });
            if (metadataDecision.shouldRetry) {
              const loopGuardMeta = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
                identity: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: agent.id,
                },
                callSignature: `metadata-only-retry:${agent.id}:r${roundNum}`,
                modeOverride: routingPlan.budgetMode,
              });
              if (!loopGuardMeta || loopGuardMeta.allowed) {
                const metaCandidate =
                  assignment?.fallbackCandidates?.find(
                    (c) => c.providerName !== (execObj.providerName || assignedProvider) || c.modelId !== (execObj.modelId || assignedModel)
                  ) || assignment?.fallbackCandidates?.[0];
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'metadata_only_retry',
                  target: (applied.metadataOnlyPaths || []).join(', '),
                  status: 'ok' as const,
                  summary: `Redirección única por solo-metadatos (Fase 14.5): ${metadataDecision.reason}`,
                });
                let metaRetryOutput = '';
                try {
                  for await (const rev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content:
                          `${buildUserPrompt(true)}\n\nREDIRECCIÓN POR SOLO-METADATOS: el proyecto está vacío y tu entrega solo tocaba ` +
                          `${(applied.metadataOnlyPaths || []).join(', ')}, que son metadatos fuera de tu alcance y no cuentan como avance. ` +
                          `El esqueleto ya existe. Entrega ahora archivos de CÓDIGO reales de tu capa en propiedad ` +
                          `(componentes, rutas, servicios, modelos), sin tocar project.json ni README, sin placeholders y sin símbolos inventados.`,
                      },
                    ],
                    metaCandidate?.providerName || execObj.providerName || assignedProvider,
                    {
                      modelOverride: metaCandidate?.modelId || execObj.modelId || assignedModel,
                      freeModeOnly,
                      allowPaid,
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates ?? (metaCandidate ? [metaCandidate] : undefined),
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'metadata_only_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:metadata-only-retry`,
                      },
                    }
                  )) {
                    if (rev.event === 'chunk' && rev.delta) metaRetryOutput += rev.delta;
                    else if (rev.event === 'done' && rev.response) metaRetryOutput = rev.response;
                  }
                  if (metaRetryOutput.trim()) {
                    execObj.output += `\n\n[Redirección por solo-metadatos]\n${metaRetryOutput}`;
                    const metaRetryApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      metaRetryOutput,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(new Set([...applied.touched, ...metaRetryApplied.touched])),
                      logs: [...applied.logs, ...metaRetryApplied.logs],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) => !metaRetryApplied.touched.includes(item.path)
                      ),
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(metaRetryApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(metaRetryApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(metaRetryApplied.patchApplyFailures || []),
                      ],
                    };
                  }
                } catch (metaErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'metadata_only_retry',
                    target: (applied.metadataOnlyPaths || []).join(', '),
                    status: 'error',
                    summary: `La redirección por solo-metadatos falló: ${metaErr instanceof Error ? metaErr.message : String(metaErr)}. El agente queda bloqueado por evidencia si no escribió código.`,
                  });
                }
              } else {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'metadata_only_retry',
                  target: (applied.metadataOnlyPaths || []).join(', '),
                  status: 'blocked',
                  summary: `Redirección por solo-metadatos detenida por guarda anti-bucle: ${loopGuardMeta.reason}`,
                });
              }
            }

            // Fase 14.6: diff mal formado o search ambiguo/no encontrado
            // se reintenta UNA vez con el motivo exacto pidiendo edits
            // search/replace con contexto único, como placeholder y
            // conversión. Respeta cancelación y anti-bucle; UNLIMITED
            // sin tope nuevo. Solo bloquea por evidencia si también falla.
            const patchFailures = (applied.patchApplyFailures || []).filter(
              (f) => !applied.touched.includes(f.path)
            );
            const patchDecision = decidePatchFormatRetry({
              failures: patchFailures,
              alreadyRetried: (execObj.toolLogs || []).some(
                (l) => l.tool === 'patch_format_retry'
              ),
              currentProvider: execObj.providerName || assignedProvider,
              currentModel: execObj.modelId || assignedModel,
              fallbackCandidates: assignment?.fallbackCandidates,
              cancelled: Boolean(
                ctrl.userCancelledRun || masterAbort.signal.aborted || !allowWorkspaceWrite
              ),
            });
            if (patchDecision.shouldRetry && patchDecision.candidate) {
              const loopGuardPatch = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
                identity: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: agent.id,
                },
                callSignature: `patch-format-retry:${agent.id}:r${roundNum}:${patchFailures.map((f) => f.path).join(',')}`,
                modeOverride: routingPlan.budgetMode,
              });
              if (!loopGuardPatch || loopGuardPatch.allowed) {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'patch_format_retry',
                  target: patchFailures.map((f) => f.path).join(', '),
                  status: 'ok' as const,
                  summary: `Reintento único por parche que no aplicó (Fase 14.6): ${patchDecision.reason}`,
                });
                let patchRetryOutput = '';
                try {
                  for await (const rev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content:
                          `${buildUserPrompt(true)}\n\nREINTENTO POR PARCHE QUE NO APLICÓ: ` +
                          `tu diff/edits no se pudo aplicar y no se escribió nada. Motivo exacto:\n` +
                          patchFailures.map((f) => `- ${f.path}: ${f.reason}`).join('\n') +
                          `\nEntrega ahora el cambio como edits puntuales search/replace con contexto ÚNICO ` +
                          `(campo "edits" por archivo, sin diff unificado y sin "content" completo), ` +
                          `copiando el texto buscado tal cual existe en el archivo, sin símbolos inventados ` +
                          `y sin tocar archivos fuera de tu propiedad.`,
                      },
                    ],
                    patchDecision.candidate.providerName,
                    {
                      modelOverride: patchDecision.candidate.modelId,
                      freeModeOnly,
                      allowPaid,
                      // Fase 31: si este candidato cae por cuota/saturación/
                      // timeout, salta a otro gratis de otro proveedor.
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates ?? [patchDecision.candidate],
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'patch_format_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:patch-format-retry`,
                      },
                    }
                  )) {
                    if (rev.event === 'chunk' && rev.delta) patchRetryOutput += rev.delta;
                    else if (rev.event === 'done' && rev.response) patchRetryOutput = rev.response;
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.provider
                    ) {
                      if (typeof rev.provider === 'string' && rev.provider) execObj.providerName = rev.provider;
                    }
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.model
                    ) {
                      if (typeof rev.model === 'string' && rev.model) execObj.modelId = rev.model;
                    }
                  }
                  if (patchRetryOutput.trim()) {
                    execObj.output += `\n\n[Reintento por parche que no aplicó con ${patchDecision.candidate.providerName}/${patchDecision.candidate.modelId}]\n${patchRetryOutput}`;
                    const patchRetryApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      patchRetryOutput,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(
                        new Set([...applied.touched, ...patchRetryApplied.touched])
                      ),
                      logs: [...applied.logs, ...patchRetryApplied.logs],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) => !patchRetryApplied.touched.includes(item.path)
                      ),
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(patchRetryApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(patchRetryApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(patchRetryApplied.patchApplyFailures || []),
                      ],
                    };
                  }
                } catch (retryErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'patch_format_retry',
                    target: patchFailures.map((f) => f.path).join(', '),
                    status: 'error',
                    summary: `El reintento por parche que no aplicó con ${patchDecision.candidate.providerName}/${patchDecision.candidate.modelId} falló: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}. El agente queda bloqueado por evidencia si no escribió.`,
                  });
                }
              } else {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'patch_format_retry',
                  target: patchFailures.map((f) => f.path).join(', '),
                  status: 'blocked',
                  summary: `Reintento por parche que no aplicó detenido por guarda anti-bucle: ${loopGuardPatch.reason}`,
                });
              }
            }


            // Fase 14.8: lo pedido comprobable (ruta, provider Prisma,
            // archivo) se verifica en disco. Un edit trivial sin relación
            // no completa la tarea: reintento único con el motivo exacto
            // y, si persiste, la guarda de evidencia bloquea abajo.
            const isBackendishAgent =
              /backend|database|fullstack|api/i.test(
                `${agent.role || ''} ${agent.specializedRole || ''} ${agent.id}`
              ) ||
              (memberPlan?.authorizedPaths || []).some((fp) =>
                /^(backend|prisma)\//.test(fp)
              );
            const requestedFailures =
              canAgentWrite && isBackendishAgent && requestedChecks.length > 0
                ? verifyRequestedChecks(
                    requestedChecks,
                    collectProjectFilesForChecks()
                  )
                : [];
            const requestedDecision = decideRequestedCheckRetry({
              failures: requestedFailures,
              alreadyRetried: (execObj.toolLogs || []).some(
                (l) => l.tool === 'requested_check_retry'
              ),
              currentProvider: execObj.providerName || assignedProvider,
              currentModel: execObj.modelId || assignedModel,
              fallbackCandidates: assignment?.fallbackCandidates,
              cancelled: Boolean(
                ctrl.userCancelledRun || masterAbort.signal.aborted || !allowWorkspaceWrite
              ),
            });
            if (requestedDecision.shouldRetry && requestedDecision.candidate) {
              const loopGuardReq = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
                identity: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: agent.id,
                },
                callSignature: `requested-check-retry:${agent.id}:r${roundNum}`,
                modeOverride: routingPlan.budgetMode,
              });
              if (!loopGuardReq || loopGuardReq.allowed) {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'requested_check_retry',
                  target: requestedFailures.map((f) => f.check.label).join(', '),
                  status: 'ok' as const,
                  summary: `Reintento único por pedido no verificado en disco (Fase 14.8): ${requestedDecision.reason}`,
                });
                let reqRetryOutput = '';
                try {
                  for await (const rev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content:
                          `${buildUserPrompt(true)}\n\nREINTENTO POR PEDIDO NO VERIFICADO: ` +
                          `tu entrega no cumplió lo pedido y se comprobó en disco. Motivo exacto:\n` +
                          requestedFailures.map((f) => `- ${f.reason}`).join('\n') +
                          `\nEntrega ahora SOLO lo que falta (la ruta registrada con app.use/router, ` +
                          `el provider en prisma/schema.prisma o el archivo pedido), con edits ` +
                          `search/replace o archivos completos de tu propiedad, sin placeholders ` +
                          `y sin símbolos inventados. No afirmes haberlo hecho: se volverá a verificar en disco.`,
                      },
                    ],
                    requestedDecision.candidate.providerName,
                    {
                      modelOverride: requestedDecision.candidate.modelId,
                      freeModeOnly,
                      allowPaid,
                      // Fase 31: si este candidato cae por cuota/saturación/
                      // timeout, salta a otro gratis de otro proveedor.
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates ?? [requestedDecision.candidate],
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'requested_check_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:requested-check-retry`,
                      },
                    }
                  )) {
                    if (rev.event === 'chunk' && rev.delta) reqRetryOutput += rev.delta;
                    else if (rev.event === 'done' && rev.response) reqRetryOutput = rev.response;
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.provider
                    ) {
                      if (typeof rev.provider === 'string' && rev.provider) execObj.providerName = rev.provider;
                    }
                    if (
                      (rev.event === 'start' || rev.event === 'chunk' || rev.event === 'done') &&
                      rev.model
                    ) {
                      if (typeof rev.model === 'string' && rev.model) execObj.modelId = rev.model;
                    }
                  }
                  if (reqRetryOutput.trim()) {
                    execObj.output += `\n\n[Reintento por pedido no verificado con ${requestedDecision.candidate.providerName}/${requestedDecision.candidate.modelId}]\n${reqRetryOutput}`;
                    const reqRetryApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      reqRetryOutput,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(
                        new Set([...applied.touched, ...reqRetryApplied.touched])
                      ),
                      logs: [...applied.logs, ...reqRetryApplied.logs],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) => !reqRetryApplied.touched.includes(item.path)
                      ),
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(reqRetryApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(reqRetryApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(reqRetryApplied.patchApplyFailures || []),
                      ],
                    };
                  }
                } catch (reqErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'requested_check_retry',
                    target: requestedFailures.map((f) => f.check.label).join(', '),
                    status: 'error',
                    summary: `El reintento por pedido no verificado falló: ${reqErr instanceof Error ? reqErr.message : String(reqErr)}. El agente queda bloqueado por evidencia si lo pedido sigue sin existir.`,
                  });
                }
              } else {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'requested_check_retry',
                  target: requestedFailures.map((f) => f.check.label).join(', '),
                  status: 'blocked',
                  summary: `Reintento por pedido no verificado detenido por guarda anti-bucle: ${loopGuardReq.reason}`,
                });
              }
            }

            // Fase 17 heartbeat: escritor sin progreso se reinicia UNA vez
            // con otro modelo clasificado (14.9); si repite, bloqueado.
            const heartbeat = decideHeartbeat({
              canWrite: canAgentWrite,
              writeExpected: Boolean(
                allowWorkspaceWrite &&
                  sharedPlan.tasks.length > 1 &&
                  (memberPlan?.authorizedPaths || []).some((p) => !p.includes('*'))
              ),
              touchedFiles: applied.touched,
              output: execObj.output || '',
              alreadyRetried: (execObj.toolLogs || []).some((l) => l.tool === 'heartbeat_retry'),
              currentProvider: execObj.providerName || assignedProvider,
              currentModel: execObj.modelId || assignedModel,
              fallbackCandidates: assignment?.fallbackCandidates,
              cancelled: Boolean(ctrl.userCancelledRun || masterAbort.signal.aborted),
            });
            if (heartbeat.action === 'retry_once' && heartbeat.candidate) {
              const loopGuardHb = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
                identity: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: agent.id,
                },
                callSignature: `heartbeat-retry:${agent.id}:r${roundNum}`,
                modeOverride: routingPlan.budgetMode,
              });
              if (!loopGuardHb || loopGuardHb.allowed) {
                applied.logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'heartbeat_retry',
                  target: agent.name,
                  status: 'ok' as const,
                  summary: heartbeat.reason,
                });
                let hbOutput = '';
                try {
                  for await (const hev of this.executionBridge.askStreamManaged(
                    [
                      { role: 'system', content: sysPrompt },
                      {
                        role: 'user',
                        content:
                          `${buildUserPrompt(true)}\n\nHEARTBEAT: no escribiste ningún archivo en tu turno. ` +
                          `Entrega AHORA solo tus archivos de propiedad con edits search/replace o archivos completos, ` +
                          `sin placeholders ni símbolos inventados. Si de verdad no debes escribir, dilo: "solo análisis, sin escribir archivos" y por qué.`,
                      },
                    ],
                    heartbeat.candidate.providerName,
                    {
                      modelOverride: heartbeat.candidate.modelId,
                      freeModeOnly,
                      allowPaid,
                      // Fase 31: si este candidato cae por cuota/saturación/
                      // timeout, salta a otro gratis de otro proveedor.
                      allowProviderFallback: allowFallback,
                      candidateOrder: assignment?.fallbackCandidates ?? [heartbeat.candidate],
                      signal: agentAbort.signal,
                      scope: {
                        ownerUid,
                        projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                        sessionId,
                        runId,
                        executionId: runId,
                        taskId,
                        agentId: agent.id,
                        agentName: agent.name,
                        taskType: 'heartbeat_retry',
                        budgetMode: routingPlan.budgetMode,
                        role: agent.role,
                        requestId: `${runId}:${agent.id}:r${roundNum}:heartbeat-retry`,
                      },
                    }
                  )) {
                    if (hev.event === 'chunk' && hev.delta) hbOutput += hev.delta;
                    else if (hev.event === 'done' && hev.response) hbOutput = hev.response;
                    if ('provider' in hev && typeof hev.provider === 'string' && hev.provider) execObj.providerName = hev.provider;
                    if ('model' in hev && typeof hev.model === 'string' && hev.model) execObj.modelId = hev.model;
                  }
                  if (hbOutput.trim()) {
                    execObj.output += `\n\n[Heartbeat: reinicio con ${heartbeat.candidate.providerName}/${heartbeat.candidate.modelId}]\n${hbOutput}`;
                    const hbApplied = await this.applyWorkspaceActionsForAgentLocked(
                      agent,
                      hbOutput,
                      projectPath,
                      allowWorkspaceWrite,
                      override,
                      ownerUid,
                      runPatchManager,
                      `${runId}:${agent.id}:r${roundNum}`,
                      agentIncrementalOpts
                    );
                    applied = {
                      touched: Array.from(new Set([...applied.touched, ...hbApplied.touched])),
                      logs: [...applied.logs, ...hbApplied.logs],
                      incompleteFiles: applied.incompleteFiles.filter(
                        (item) => !hbApplied.touched.includes(item.path)
                      ),
                      rewriteConversionFailures: [
                        ...(applied.rewriteConversionFailures || []),
                        ...(hbApplied.rewriteConversionFailures || []),
                      ],
                      metadataOnlyPaths: [
                        ...(applied.metadataOnlyPaths || []),
                        ...(hbApplied.metadataOnlyPaths || []),
                      ],
                      patchApplyFailures: [
                        ...(applied.patchApplyFailures || []),
                        ...(hbApplied.patchApplyFailures || []),
                      ],
                    };
                    if (hbApplied.touched.length === 0) {
                      applied.logs.push({
                        id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                        timestamp: new Date().toISOString(),
                        agentId: agent.id,
                        agentName: agent.name,
                        tool: 'heartbeat_retry',
                        target: agent.name,
                        status: 'blocked' as const,
                        summary:
                          'Heartbeat: tras el reinicio con otro modelo tampoco escribió nada; queda bloqueado honesto por evidencia, sin seguir gastando cuota.',
                      });
                    }
                  }
                } catch (hbErr: unknown) {
                  applied.logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'heartbeat_retry',
                    target: agent.name,
                    status: 'error' as const,
                    summary: `El reinicio heartbeat falló: ${hbErr instanceof Error ? hbErr.message : String(hbErr)}. Queda bloqueado por evidencia.`,
                  });
                }
              }
            } else if (heartbeat.action === 'blocked' && canAgentWrite && applied.touched.length === 0) {
              applied.logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'heartbeat_retry',
                target: agent.name,
                status: 'blocked' as const,
                summary: heartbeat.reason,
              });
            }

            chronometer.finishTask(
              writeTask.id,
              applied.logs.some((l) => l.status === 'error') ? 'failed' : 'completed',
              { detail: `${applied.touched.length} archivo(s)` }
            );
            for (const log of applied.logs) {
              execObj.toolLogs!.push(log);
              if (log.tool === 'delete_file' && log.status === 'ok' && log.target) {
                deletedFilesInRun.add(log.target);
              }
              pushEvent({
                event: 'agent_tool',
                runId,
                roundNumber: roundNum,
                agentId: agent.id,
                log,
              });
            }
            if (applied.touched.length > 0) {
              inspectionCache.invalidate();
              execObj.touchedFiles!.push(...applied.touched);
              for (const f of applied.touched) {
                if (!run.touchedFiles!.includes(f)) run.touchedFiles!.push(f);
                if (this.engineering && buildManifest && projectPath) {
                  try {
                    const tMod = performance.now();
                    const fileContent = this.workspace.readFile(f, projectPath, ownerUid);
                    const tracked = this.engineering.incrementalBuilder.recordModuleResult(
                      buildManifest,
                      f,
                      fileContent
                    );
                    buildManifest = tracked.manifest;
                    const modDur = Math.round(performance.now() - tMod);
                    this.engineering.capabilities.recordUsage(
                      'incremental_module_builder',
                      tracked.report.complete,
                      modDur
                    );
                    this.engineering.capabilities.recordUsage(
                      'truncation_detector',
                      tracked.report.complete,
                      modDur
                    );
                    usedCapabilityIds.add('incremental_module_builder');
                    usedCapabilityIds.add('truncation_detector');
                    if (effectiveSkillEngine && skillRecords.length > 0) {
                      recordOrchestratorSkillEvidence({
                        skillEngine: effectiveSkillEngine,
                        skillRecords,
                        toolId: 'native:workspace.write',
                        agentId: agent.id,
                        operation: `workspace.write:${f}`,
                        detail: `Archivo verificado tras escritura: ${f} (${fileContent.length} bytes)`,
                        verified: true,
                      });
                      recordOrchestratorSkillEvidence({
                        skillEngine: effectiveSkillEngine,
                        skillRecords,
                        toolId: 'cap:truncation_detector',
                        agentId: agent.id,
                        operation: `truncation_detector:${f}`,
                        detail: tracked.report.complete
                          ? `Completitud verificada en ${f}`
                          : `Incompleto en ${f}: ${tracked.report.issues.join('; ')}`,
                        verified: tracked.report.complete,
                        errorReason: tracked.report.complete
                          ? undefined
                          : tracked.report.issues.join('; '),
                      });
                    }
                  } catch {
                    // ignore non-readable touched file
                  }
                }
              }
            }

            // Fase 36 · captura del contrato congelado: el bloque
            // minato-contract del firmante se valida con Zod y se
            // congela en el plan (los consumidores lo reciben inyectado
            // completo en su prompt); el de otra capa queda como
            // propuesta para revalidación. El artefacto validado se
            // materializa en disco aunque el firmante sea Arquitecto
            // (sin permiso de escritura): lo escribe el sistema, no el
            // modelo por libre.
            {
              const capture = captureFrozenContractFromOutput(sharedPlan, {
                agentId: agent.id,
                agentName: agent.name,
                output: execObj.output || '',
              });
              if (capture.action === 'congelado' && capture.canonicalContent) {
                if (allowWorkspaceWrite && projectPath) {
                  try {
                    const artifactAbs = path.join(
                      projectPath,
                      ...CONTRACT_ARTIFACT_PATH.split('/')
                    );
                    fs.mkdirSync(path.dirname(artifactAbs), { recursive: true });
                    fs.writeFileSync(artifactAbs, capture.canonicalContent, 'utf-8');
                    if (!execObj.touchedFiles) execObj.touchedFiles = [];
                    if (!execObj.touchedFiles.includes(CONTRACT_ARTIFACT_PATH)) {
                      execObj.touchedFiles.push(CONTRACT_ARTIFACT_PATH);
                    }
                    if (!run.touchedFiles) run.touchedFiles = [];
                    if (!run.touchedFiles.includes(CONTRACT_ARTIFACT_PATH)) {
                      run.touchedFiles.push(CONTRACT_ARTIFACT_PATH);
                    }
                  } catch {
                    // El contrato queda congelado en el plan aunque el
                    // artefacto no se pudiera materializar en disco.
                  }
                }
                execObj.toolLogs?.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'frozen_contract_signed',
                  target: CONTRACT_ARTIFACT_PATH,
                  status: 'ok',
                  summary: `Contrato congelado firmado por ${agent.name}: ${CONTRACT_ARTIFACT_PATH} v${capture.version} (sha256 ${capture.hash?.slice(0, 12)}…). Las capas consumidoras implementan contra este artefacto exacto.`,
                });
              } else if (capture.action === 'propuesta') {
                execObj.toolLogs?.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'frozen_contract_proposal',
                  target: CONTRACT_ARTIFACT_PATH,
                  status: 'ok',
                  summary: `Propuesta de cambio de contrato de ${agent.name} registrada para revalidación del firmante; la versión vigente no cambió.`,
                });
              } else if (capture.action === 'invalido') {
                execObj.toolLogs?.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'frozen_contract_guard',
                  target: CONTRACT_ARTIFACT_PATH,
                  status: 'blocked',
                  summary: `Bloque minato-contract rechazado por el esquema: ${capture.errors.join('; ')}`,
                });
              } else if (
                allowWorkspaceWrite &&
                sharedPlan.frozenContract?.status === 'pendiente' &&
                sharedPlan.frozenContract.signerAgentId === agent.id
              ) {
                // Limitación honesta: tras los reintentos estrictos el
                // firmante no entregó contrato válido; queda pendiente
                // y visible, y a los consumidores se les ordena no
                // inventar el contrato (no se les bloquea en código).
                execObj.toolLogs?.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'frozen_contract_guard',
                  target: CONTRACT_ARTIFACT_PATH,
                  status: 'blocked',
                  summary: `El firmante ${agent.name} no entregó un bloque minato-contract válido: el contrato queda PENDIENTE y las capas consumidoras no deben inventar endpoints/DTO/props.`,
                });
              }
            }

            // Fase 14: «completado» exige evidencia verificable.
            const blockedWriteTargets = (execObj.toolLogs || [])
              .filter((l) => l.status === 'blocked' && l.target)
              .map((l) => l.target as string);
            const writtenHashes: Record<string, string> = {};
            if (projectPath) {
              for (const f of execObj.touchedFiles || []) {
                try {
                  writtenHashes[f] = sha256OfContent(
                    this.workspace.readFile(f, projectPath, ownerUid)
                  );
                } catch { /* hash no disponible; la escritura consta en toolLogs */ }
              }
            }
            const evidenceVerdict = evaluateCompletionEvidence({
              canWrite: canAgentWrite,
              // Escritura esperada = rutas concretas asignadas o intento
              // de escritura bloqueado; un patrón genérico sin archivo
              // concreto no convierte un análisis en incumplimiento.
              writeExpected: Boolean(
                canAgentWrite &&
                  ((memberPlan?.authorizedPaths?.length || 0) > 0 ||
                    blockedWriteTargets.length > 0)
              ),
              touchedFiles: execObj.touchedFiles || [],
              writtenHashes,
              blockedWrites: blockedWriteTargets,
              analysisOnlyDeclared:
                /solo an[aá]lisis|sin escribir archivos|no escrib[ií] archivos|propuesta sin aplicar/i.test(
                  execObj.output || ''
                ),
              greenfieldCreate:
                runModeResolution.effective === 'create' && runModeResolution.greenfield,
              output: execObj.output || '',
            });
            // Fase 14.8: aunque haya escrito algo, si lo pedido
            // comprobable sigue sin existir en disco no está completado.
            const finalRequestedFailures =
              canAgentWrite && isBackendishAgent && requestedChecks.length > 0
                ? verifyRequestedChecks(
                    requestedChecks,
                    collectProjectFilesForChecks()
                  )
                : [];
            if (finalRequestedFailures.length > 0 && evidenceVerdict.evidenced) {
              evidenceVerdict.evidenced = false;
              evidenceVerdict.status = 'blocked';
              evidenceVerdict.reason =
                `Lo pedido no se verificó en disco: ` +
                finalRequestedFailures.map((f) => f.reason).join('; ') +
                `. Un edit sin relación con lo pedido no cuenta como completado.`;
            } else if (requestedChecks.length > 0 && isBackendishAgent) {
              evidenceVerdict.evidence.push(
                `Pedido verificado en disco: ${requestedChecks.map((c) => c.label).join(', ')}`
              );
            }
            execObj.completionEvidence = evidenceVerdict.evidence;
            if (!evidenceVerdict.evidenced) {
              execObj.completionBlockReason = evidenceVerdict.reason;
              execObj.toolLogs?.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'completion_evidence_guard',
                status: 'blocked',
                summary: evidenceVerdict.reason || 'Sin evidencia de finalización.',
              });
            }
            execObj.status = evidenceVerdict.status;
            execObj.progress = evidenceVerdict.evidenced ? 100 : execObj.progress;
            updateSharedPlanTask(sharedPlan, agent.id, {
              status: evidenceVerdict.evidenced ? 'completada' : 'bloqueada',
              evidence:
                evidenceVerdict.evidence.join(' | ') ||
                evidenceVerdict.reason ||
                'Sin evidencia',
            });
            // Fase 14: guardas anti-bucle con datos reales del paso (salida y
            // progreso verificable). UNLIMITED no añade tope de tokens.
            const loopGuardAfter = this.getAutonomousControls().budgetManager?.checkExecutionGuard({
              identity: {
                ownerUid,
                projectId: verifiedProjectId || inputProjectId || existingSession?.projectId,
                sessionId,
                runId,
                executionId: runId,
                taskId,
                agentId: agent.id,
              },
              callSignature: `agent-step:${agent.id}:r${roundNum}:${sha256OfContent(assignedTask).slice(0, 12)}`,
              outputSignature: sha256OfContent(execObj.output || ''),
              // Progreso verificable = evidencia aceptada (archivos con
              // hash o análisis declarado); un agente bloqueado no progresa.
              progressMade:
                evidenceVerdict.evidenced &&
                ((execObj.touchedFiles?.length || 0) > 0 ||
                  Boolean((execObj.output || '').trim())),
              isDelegation: Boolean(memberPlan?.dynamicallyAdded),
              delegationDepth: memberPlan?.dynamicallyAdded ? 1 : 0,
              modeOverride: routingPlan.budgetMode,
            });
            if (loopGuardAfter && !loopGuardAfter.allowed) {
              execObj.toolLogs?.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'anti_loop_guard',
                status: 'blocked',
                summary: loopGuardAfter.reason,
              });
              updateSharedPlanTask(sharedPlan, agent.id, {
                evidence: `Guarda anti-bucle: ${loopGuardAfter.reason}`,
              });
              pushEvent({
                event: 'agent_tool',
                runId,
                roundNumber: roundNum,
                agentId: agent.id,
                log: {
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'anti_loop_guard',
                  status: 'blocked',
                  summary: loopGuardAfter.reason,
                },
              });
            }
            const agentDoneTiming = chronometer.finishAgentExecution({
              agentId: agent.id,
              round: roundNum,
              status: evidenceVerdict.evidenced ? 'completed' : 'blocked',
            });
            execObj.finishedAt = agentDoneTiming?.finishedAt || new Date().toISOString();
            execObj.durationMs = agentDoneTiming?.durationMs ?? 0;
            execObj.waitMs = agentDoneTiming?.waitMs ?? execObj.waitMs ?? 0;
            execObj.processingMs = agentDoneTiming?.processingMs ?? execObj.durationMs;
            execObj.modelCallMs = agentDoneTiming?.modelCallMs ?? 0;
            execObj.retryMs = agentDoneTiming?.retryMs ?? 0;
            execObj.toolchainMs = agentDoneTiming?.toolchainMs ?? 0;

            const budgetStatus = checkAgentBudgetExceeded(
              agent,
              execObj.usage?.totalTokens || 0,
              execObj.durationMs,
              { unlimitedTokens: routingPlan.budgetMode === 'UNLIMITED' }
            );
            if (budgetStatus.exceeded && budgetStatus.reason) {
              execObj.toolLogs?.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'budget_guard',
                status: 'blocked',
                summary: budgetStatus.reason,
              });
            }
            this.studioStore.recordAgentExecutionMetric(agent.id, {
              ok: true,
              durationMs: execObj.durationMs,
              tokensUsed: execObj.usage?.totalTokens || 0,
              taskSummary: assignedTask,
            });
            this.messageBus.publish({
              runId,
              round: roundNum,
              fromAgentId: agent.id,
              fromAgentName: agent.name,
              toAgentId: 'broadcast',
              type: agent.role === 'auditor' ? 'critique' : 'proposal',
              summary: compactTextForBudget(execObj.output, 350),
              referencedFiles: [...(execObj.touchedFiles || [])],
            });
            if (this.engineering) {
              this.engineering.bus.publish({
                runId,
                ownerUid,
                taskId,
                round: roundNum,
                phase: run.engineering?.currentPhase,
                fromAgentId: agent.id,
                fromAgentName: agent.name,
                fromRole: agent.role,
                toAgentId: 'all',
                type: agent.role === 'auditor' ? 'critique' : 'proposal',
                content: execObj.output,
                summary: compactTextForBudget(execObj.output, 320),
                references: (execObj.touchedFiles || []).map((f) => ({
                  kind: 'file',
                  target: f,
                })),
                evidence: (execObj.toolLogs || []).map((t) => `${t.tool}: ${t.summary}`).slice(0, 4),
              });
            }
            if (this.supervisor && (execObj.recoveryEvents?.length || 0) > 0) {
              this.supervisor.logInfo({
                agentName: agent.name,
                providerName: execObj.providerName,
                modelId: execObj.modelId,
                operation: `global_chat_round_${roundNum}_recovered`,
                componentOrFile: `agent:${agent.id}`,
                message: `${agent.name} completó tras recuperación automática (${execObj.recoveryEvents!.length} salto(s)).`,
                durationMs: execObj.durationMs,
                runId,
                taskId,
                sessionId,
              });
            }
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specializedRole: agent.specializedRole,
              specialty: effSpecialty,
              waveIndex,
              dependsOnAgentIds: dependencyMap[agent.id] || [],
              selectionReason: memberPlan?.reason,
              dynamicallyAdded: memberPlan?.dynamicallyAdded,
              status: execObj.status,
              progress: execObj.progress,
              providerName: execObj.providerName,
              modelId: execObj.modelId,
            });
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: { ...execObj },
            });
            const hadRecovery =
              Boolean(agentOriginalError) ||
              agentRetries > 0 ||
              agentKeyRotations > 0 ||
              agentSwitches.length > 0 ||
              (execObj.recoveryEvents?.length || 0) > 0;
            this.executionHistory?.record({
              id: agentExecId,
              ownerUid,
              source: 'global_chat',
              runId,
              sessionId,
              taskId,
              agentId: agent.id,
              agentName: agent.name,
              operation: `global_chat_round_${roundNum}`,
              stage: 'agent_completed',
              projectPath: projectPath || undefined,
              componentOrFile: execObj.touchedFiles?.[0] || `agent:${agent.id}`,
              providerName: execObj.providerName,
              modelId: execObj.modelId,
              initialProviderName: assignedProvider,
              initialModelId: assignedModel,
              status: hadRecovery ? 'recovered' : 'success',
              recovered: hadRecovery,
              durationMs: execObj.durationMs ?? 0,
              retries: agentRetries,
              keyRotations: agentKeyRotations,
              providerSwitches: agentSwitches,
              originalError: agentOriginalError,
              originalErrorCategory: agentOriginalErrorCategory,
            });
          } catch (err: unknown) {
            const isUserCancelled =
              ctrl.userCancelledRun || ctrl.userCancelledAgents.has(agent.id);
            const isTimedOut = ctrl.timedOutAgents.has(agent.id);
            const isInternalAbort =
              !isUserCancelled &&
              !isTimedOut &&
              (agentAbort.signal.aborted || masterAbort.signal.aborted);
            const errMsg = err instanceof Error ? err.message : String(err);
            const category: AiErrorCategory = isUserCancelled
              ? 'user_cancelled'
              : isTimedOut
                ? 'timeout'
                : isInternalAbort
                  ? 'internal_abort'
                  : classifyAiError(errMsg);
            execObj.status = isUserCancelled || isInternalAbort ? 'cancelled' : 'error';
            updateSharedPlanTask(sharedPlan, agent.id, {
              status: 'bloqueada',
              evidence: `Error: ${errMsg.slice(0, 200)}`,
            });
            execObj.progress = 100;
            const errAgentTiming = chronometer.finishAgentExecution({
              agentId: agent.id,
              round: roundNum,
              status: execObj.status,
            });
            execObj.finishedAt = errAgentTiming?.finishedAt || new Date().toISOString();
            execObj.durationMs = errAgentTiming?.durationMs ?? 0;
            execObj.waitMs = errAgentTiming?.waitMs ?? execObj.waitMs ?? 0;
            execObj.processingMs = errAgentTiming?.processingMs ?? execObj.durationMs;
            execObj.modelCallMs = errAgentTiming?.modelCallMs ?? 0;
            execObj.retryMs = errAgentTiming?.retryMs ?? 0;
            execObj.toolchainMs = errAgentTiming?.toolchainMs ?? 0;
            execObj.errorCategory = category;
            execObj.error = isUserCancelled
              ? 'Cancelado manualmente por el usuario.'
              : isTimedOut
                ? `Tiempo de espera agotado (${settings.defaultAgentTimeoutSec}s) sin respuesta completa del proveedor.`
                : isInternalAbort
                  ? 'Canal interrumpido internamente antes de completar.'
                  : coordinationMode === 'manual' && !override?.allowFallback
                    ? `[Modo Manual · ${category}] ${redactSecrets(errMsg)}`
                    : redactSecrets(errMsg);

            if (!activeErrorId) {
              const recErr = chronometer.recordError({
                agentId: agent.id,
                agentName: agent.name,
                relatedTask: assignedTask.slice(0, 100),
                errorType: category,
                originalMessage: execObj.error,
                attempts: 1,
              });
              const resolvedFail = chronometer.updateErrorResolution(recErr.errorId, 'FALLIDO', 1);
              pushEvent({
                event: 'error_recorded',
                runId,
                errorRecord: resolvedFail || recErr,
              });
            } else {
              const resolvedFail = chronometer.updateErrorResolution(activeErrorId, 'FALLIDO');
              if (resolvedFail) {
                pushEvent({ event: 'error_resolved', runId, errorRecord: resolvedFail });
              }
            }

            if (this.supervisor) {
              const obs = this.supervisor.observeIncident({
                ownerUid: input.ownerUid?.trim() || 'system',
                agentName: agent.name,
                providerName: execObj.providerName,
                modelId: execObj.modelId,
                operation: `global_chat_round_${roundNum}`,
                componentOrFile: `agent:${agent.id}`,
                rawError: execObj.error,
                durationMs: execObj.durationMs,
                runId,
                taskId,
                sessionId,
                cancelledByUser: isUserCancelled,
                timeoutTriggered: isTimedOut,
                internalAbort: isInternalAbort,
              });
              pushEvent({
                event: 'supervisor_event',
                runId,
                incident: obs.record,
                message: `${agent.name}: ${obs.diagnosis.probableCause}`,
              });
            }

            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specializedRole: agent.specializedRole,
              specialty: effSpecialty,
              waveIndex,
              dependsOnAgentIds: dependencyMap[agent.id] || [],
              status: execObj.status,
              progress: 100,
              providerName: execObj.providerName,
              modelId: execObj.modelId,
              error: execObj.error,
            });
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: { ...execObj },
            });
            this.executionHistory?.record({
              id: agentExecId,
              ownerUid,
              source: 'global_chat',
              runId,
              sessionId,
              taskId,
              agentId: agent.id,
              agentName: agent.name,
              operation: `global_chat_round_${roundNum}`,
              stage: 'agent_execution',
              projectPath: projectPath || undefined,
              componentOrFile: execObj.touchedFiles?.[0] || `agent:${agent.id}`,
              providerName: execObj.providerName,
              modelId: execObj.modelId,
              initialProviderName: assignedProvider,
              initialModelId: assignedModel,
              status: execObj.status === 'cancelled' ? 'cancelled' : 'failed',
              durationMs: execObj.durationMs ?? 0,
              retries: agentRetries,
              keyRotations: agentKeyRotations,
              providerSwitches: agentSwitches,
              originalError: agentOriginalError || execObj.error,
              originalErrorCategory: agentOriginalErrorCategory || category,
              finalError: execObj.error,
            });
          } finally {
            if (activeTimeoutTimer) clearTimeout(activeTimeoutTimer);
            masterAbort.signal.removeEventListener('abort', onMasterAbort);
            ctrl.agentAborts.delete(agent.id);
            const releaseReason =
              execObj.status === 'error'
                ? 'agent_error'
                : execObj.status === 'cancelled'
                  ? 'agent_cancelled'
                  : execObj.status === 'disconnected'
                    ? 'agent_disconnected'
                    : 'agent_finished';
            runPatchManager.releaseAgentReservations(agent.id, releaseReason, runId);
            this.leaseRegistry.releaseAgentReservations(agent.id, releaseReason, runId);
          }
        };

        for (const w of waveQueue) {
          for (const agId of w.agentIds) {
            const wAgent = selectedAgents.find((a) => a.id === agId);
            if (!wAgent) continue;
            const deps = dependencyMap[wAgent.id] || [];
            if (w.waveIndex > 0 || deps.length > 0) {
              const waitId = chronometer.startWait({
                agentId: wAgent.id,
                agentName: wAgent.name,
                round: roundNum,
                waitingOnAgentIds: deps,
                reason: deps.length > 0
                  ? `Esperando resultados previos (${deps.length} dependencia(s))`
                  : `Cola en ola #${w.waveIndex + 1}`,
                necessary: deps.length > 0,
              });
              activeWaitByAgent.set(wAgent.id, waitId);
            }
            if (w.waveIndex === 0) continue;
            const assignment = assignmentByAgent.get(wAgent.id);
            const mPlan = memberPlanById.get(wAgent.id);
            yield {
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: wAgent.id,
              agentName: wAgent.name,
              role: wAgent.role,
              specializedRole: wAgent.specializedRole,
              specialty: wAgent.specialty,
              waveIndex: w.waveIndex,
              dependsOnAgentIds: deps,
              selectionReason: mPlan?.reason,
              status: 'waiting',
              progress: 5,
              providerName: assignment?.providerName || orchestratorTarget.provider,
              modelId: assignment?.modelId || '-',
              task: taskAssignments[wAgent.id],
              routingReason: assignment?.reason,
            };
          }
        }

        let finished = false;
        const activeAgentIds = new Set(selectedAgents.map((a) => a.id));
        const retiredIds = new Set<string>();

        const runnerPromise = (async () => {
          try {
            // True dependency-aware DAG scheduler: dispatches any agent the exact millisecond its dependsOnAgentIds finish
            // (eliminates artificial wave-barrier stalls while preserving wave-level mid-run adaptation checkpoints).
            const nodeMap = new Map<string, { agent: AgentProfile; waveIndex: number }>();
            for (const w of waveQueue) {
              for (const agId of w.agentIds) {
                const ag = selectedAgents.find((a) => a.id === agId);
                if (!ag) continue;
                if (
                  roundNum > 1 &&
                  input.mode === 'rounds' &&
                  ['learning_agent', 'evaluation_agent', 'model_routing_specialist'].includes(
                    String(ag.specializedRole || '')
                  )
                ) {
                  continue;
                }
                nodeMap.set(ag.id, { agent: ag, waveIndex: w.waveIndex });
              }
            }

            const dispatchedIds = new Set<string>();
            const terminalIds = new Set<string>();
            const adaptedWaves = new Set<number>();
            const inFlight = new Set<Promise<void>>();
            const concurrencyLimit = isKeylessPollinationsOnly
              ? 1
              : Math.max(1, settings.defaultMaxConcurrentAgents);

            const evaluateAdaptationForCompletedWaves = () => {
              if (
                roundNum !== 1 ||
                coordinationMode !== 'auto' ||
                selectionScope !== 'catalog' ||
                masterAbort.signal.aborted
              ) {
                return;
              }
              for (const w of waveQueue) {
                if (adaptedWaves.has(w.waveIndex)) continue;
                const activeInWave = w.agentIds.filter(
                  (id) => !retiredIds.has(id) && nodeMap.has(id)
                );
                if (activeInWave.length === 0 || !activeInWave.every((id) => terminalIds.has(id))) {
                  continue;
                }
                adaptedWaves.add(w.waveIndex);

                const pendingAgents = Array.from(nodeMap.values())
                  .filter((n) => !dispatchedIds.has(n.agent.id) && !retiredIds.has(n.agent.id))
                  .map((n) => n.agent);
                const completedNow = Array.from(executions.values()).filter(
                  (e) => e.status === 'completed' || e.status === 'error'
                );
                const interimContradictions = this.detectRoundContradictions(
                  completedNow,
                  roundAuditorErrors
                );
                const adaptation = evaluateMidRunAdaptation({
                  allAgents: this.studioStore.listAgents(ownerUid),
                  activeAgentIds,
                  completedExecutions: completedNow,
                  pendingAgents,
                  liveNotes: run.liveNotes,
                  roundNumber: roundNum,
                  currentWaveIndex: w.waveIndex,
                  hadAuditorErrors: roundAuditorErrors,
                  contradictions: interimContradictions,
                  allowWorkspaceWrite,
                  incrementalMode: incrementalDecision.enabled,
                  alreadyRecruitedCount: adaptationRecruitedCount,
                  liveNoteRecruitedCount: liveNoteAdaptationCount,
                  maxRecruitmentsThisRun: maxAdaptationsThisRun,
                  explicitScopeExpansion: run.liveNotes.some((n) =>
                    /(ampl[ií]a|ampliar|a[nñ]ade tambi[eé]n|agrega tambi[eé]n|adem[aá]s incluye|nuevo alcance)/i.test(
                      n.content
                    )
                  ),
                  // Fase 14.9/18.1: pase al dueño / reemplazo si el
                  // dueño cayó o no está en el equipo.
                  ownershipBlocks: [
                    ...(structuredPlan?.sharedPlan?.ownershipBlocks || [])
                      .filter((b) => !b.integrated)
                      .map((b) => ({
                      path: b.path,
                      agentId: b.agentId,
                      ownerAgentId: b.ownerAgentId,
                      ownerDown: Boolean(
                        b.ownerAgentId &&
                          executions.get(b.ownerAgentId) &&
                          OWNER_DOWN_STATUSES.has(executions.get(b.ownerAgentId)!.status)
                      ),
                    })),
                    ...completedNow.flatMap((e) =>
                      (e.toolLogs || [])
                        .filter((tl) => tl.tool === 'file_ownership_guard' && tl.status === 'blocked' && tl.target)
                        .map((tl) => ({ path: tl.target!, agentId: e.agentId }))
                    ),
                  ],
                  instructionNamedPaths: extractNamedInstructionPaths(input.instruction),
                  alreadyOwnershipHandoffs: ownershipHandoffCount,
                });
                adaptationRecruitedCount += adaptation.recruit.length;
                liveNoteAdaptationCount += adaptation.recruit.filter(
                  (r) => r.source === 'live_note'
                ).length;
                ownershipHandoffCount += adaptation.recruit.filter(
                  (r) => r.source === 'ownership_handoff'
                ).length;

                for (const ret of adaptation.retireAgentIds) {
                  if (dispatchedIds.has(ret.agentId) || retiredIds.has(ret.agentId)) continue;
                  retiredIds.add(ret.agentId);
                  terminalIds.add(ret.agentId);
                  const wId = activeWaitByAgent.get(ret.agentId);
                  if (wId) {
                    chronometer.releaseWait(wId);
                    activeWaitByAgent.delete(ret.agentId);
                  }
                  const ag = nodeMap.get(ret.agentId)?.agent;
                  if (ag) {
                    const retiredExec: GlobalAgentExecution = {
                      agentId: ag.id,
                      agentName: ag.name,
                      role: ag.role,
                      specializedRole: ag.specializedRole,
                      domain: ag.domain,
                      specialty: ag.specialty,
                      providerName:
                        assignmentByAgent.get(ag.id)?.providerName ||
                        orchestratorTarget.provider,
                      modelId: assignmentByAgent.get(ag.id)?.modelId || '-',
                      status: 'cancelled',
                      task: taskAssignments[ag.id] || '',
                      round: roundNum,
                      waveIndex: w.waveIndex + 1,
                      progress: 100,
                      output: '',
                      error: ret.reason,
                      retired: true,
                      selectionReason: ret.reason,
                    };
                    executions.set(ag.id, retiredExec);
                    pushEvent({
                      event: 'agent_done',
                      runId,
                      roundNumber: roundNum,
                      execution: retiredExec,
                    });
                  }
                }

                if (adaptation.recruit.length > 0 && !isKeylessPollinationsOnly) {
                  transitionStage('fixing', 'Adaptación dinámica: reclutando especialistas para validación/reparación.');
                  const newlyRecruitedAgents = adaptation.recruit.map((r) => r.agent);
                  const newAssignments = this.smartRouter.assignModelsForRun({
                    agents: newlyRecruitedAgents,
                    coordinationMode,
                    instruction: input.instruction,
                    estimatedContextChars:
                      sharedContextText.length + input.instruction.length + 2500,
                    hasImages: inlineImages.length > 0,
                    freeModeOnly,
                    allowPaid,
                    fallbackProvider: orchestratorTarget.provider,
                    manualOverrides: input.manualOverrides,
                    routingProfile,
                    ownerUid,
                  });
                  for (const na of newAssignments) {
                    assignmentByAgent.set(na.agentId, na);
                    routingAssignments.push(na);
                  }
                  const targetWaveIdx = w.waveIndex + 1;
                  let targetWave = waveQueue.find((wq) => wq.waveIndex === targetWaveIdx);
                  if (!targetWave) {
                    targetWave = {
                      waveIndex: targetWaveIdx,
                      focus:
                        'Adaptación dinámica en vivo (reparación / seguridad / especialistas emergentes)',
                      agentIds: [],
                    };
                    waveQueue.push(targetWave);
                  }
                  const priorCompletedIds = completedNow
                    .filter((e) => e.status === 'completed')
                    .map((e) => e.agentId)
                    .slice(0, 6);

                  for (const item of adaptation.recruit) {
                    const newAg = item.agent;
                    activeAgentIds.add(newAg.id);
                    selectedAgents.push(newAg);
                    ctrl.maxCalls += RECRUITED_CALL_BONUS;
                    taskAssignments[newAg.id] =
                      `[Reclutamiento dinámico en ejecución] ${item.reason} Enfócate en diagnosticar, validar o aportar desde tu especialidad (${newAg.specialty}) para: ${input.instruction}`;
                    dependencyMap[newAg.id] = priorCompletedIds;
                    memberPlanById.set(newAg.id, {
                      agentId: newAg.id,
                      agentName: newAg.name,
                      role: newAg.role,
                      specializedRole: newAg.specializedRole,
                      domain: newAg.domain,
                      specialty: newAg.specialty,
                      score: 95,
                      matchedCapabilities: [String(newAg.specializedRole || newAg.role)],
                      reason: item.reason,
                      waveIndex: targetWaveIdx,
                      dependsOnAgentIds: priorCompletedIds,
                      responsibility: taskAssignments[newAg.id],
                      dynamicallyAdded: true,
                      // Fase 14.9: el dueño reclutado por pase entra con
                      // su propiedad, para que la guarda no lo bloquee a él.
                      ...(item.source === 'ownership_handoff'
                        ? {
                            ownedPathPatterns: ownerPatternsForRole(
                              String(newAg.specializedRole || '')
                            ),
                            authorizedPaths: item.handoffPath ? [item.handoffPath] : [],
                          }
                        : {}),
                    });
                    if (
                      item.source === 'ownership_handoff' &&
                      structuredPlan?.sharedPlan &&
                      !structuredPlan.sharedPlan.tasks.some((t) => t.agentId === newAg.id)
                    ) {
                      structuredPlan.sharedPlan.tasks.push({
                        agentId: newAg.id,
                        agentName: newAg.name,
                        specializedRole: newAg.specializedRole,
                        waveIndex: targetWaveIdx,
                        responsibility: taskAssignments[newAg.id],
                        ownedPaths: [
                          ...ownerPatternsForRole(String(newAg.specializedRole || '')),
                          ...(item.handoffPath ? [item.handoffPath] : []),
                        ],
                        proposalOnlyPaths: [],
                        dependsOnAgentIds: priorCompletedIds,
                        produces: `Pase al dueño (Fase 14.9): ${item.handoffPath || 'archivo nombrado'} queda en su propiedad.`,
                        expects: 'Sin dependencias previas: puede empezar en su ola.',
                        status: 'pendiente',
                        evidence: [item.reason],
                      });
                    }
                    targetWave.agentIds.push(newAg.id);
                    nodeMap.set(newAg.id, { agent: newAg, waveIndex: targetWaveIdx });
                    const na = assignmentByAgent.get(newAg.id);
                    pushEvent({
                      event: 'agent_status',
                      runId,
                      roundNumber: roundNum,
                      agentId: newAg.id,
                      agentName: newAg.name,
                      role: newAg.role,
                      specializedRole: newAg.specializedRole,
                      specialty: newAg.specialty,
                      waveIndex: targetWaveIdx,
                      dependsOnAgentIds: priorCompletedIds,
                      dynamicallyAdded: true,
                      selectionReason: item.reason,
                      status: 'waiting',
                      progress: 5,
                      providerName: na?.providerName || orchestratorTarget.provider,
                      modelId: na?.modelId || '-',
                      task: taskAssignments[newAg.id],
                      routingReason: na?.reason,
                    });
                  }
                }

                for (const adaptEv of adaptation.events) {
                  run.teamAdaptations = run.teamAdaptations || [];
                  if (run.teamAdaptations.some((existing) => existing.id === adaptEv.id)) {
                    continue;
                  }
                  run.teamAdaptations.push(adaptEv);
                  pushEvent({
                    event: 'team_adapted',
                    runId,
                    roundNumber: roundNum,
                    adaptation: adaptEv,
                    totalSelected: selectedAgents.filter((a) => !retiredIds.has(a.id)).length,
                  });
                }
              }
            };

            const failedDepIds = new Set<string>();
            const reassignedOriginalIds = new Set<string>();
            const markBlockedNode = (
              node: { agent: AgentProfile; waveIndex: number },
              failedDeps: string[]
            ) => {
              const bAgent = node.agent;
              dispatchedIds.add(bAgent.id);
              terminalIds.add(bAgent.id);
              failedDepIds.add(bAgent.id);
              const waitId = activeWaitByAgent.get(bAgent.id);
              if (waitId) {
                chronometer.releaseWait(waitId);
                activeWaitByAgent.delete(bAgent.id);
              }
              const allDeps = dependencyMap[bAgent.id] || [];
              const blockedByNames = failedDeps.map(
                (depId) =>
                  executions.get(depId)?.agentName ||
                  selectedAgents.find((a) => a.id === depId)?.name ||
                  depId
              );
              const dependsOnNames = allDeps.map(
                (depId) =>
                  executions.get(depId)?.agentName ||
                  selectedAgents.find((a) => a.id === depId)?.name ||
                  depId
              );
              const blockerReason = `Bloqueado porque fallaron o no completaron dependencias previas: ${blockedByNames.join(', ')}`;
              const assignment = assignmentByAgent.get(bAgent.id);
              const mPlan = memberPlanById.get(bAgent.id);
              const blockedExec: GlobalAgentExecution = {
                agentId: bAgent.id,
                agentName: bAgent.name,
                role: bAgent.role,
                specializedRole: bAgent.specializedRole,
                domain: bAgent.domain,
                specialty: bAgent.specialty,
                providerName: assignment?.providerName || orchestratorTarget.provider,
                modelId: assignment?.modelId || '-',
                status: 'blocked',
                task: taskAssignments[bAgent.id] || 'Bloqueado por dependencia fallida',
                round: roundNum,
                waveIndex: node.waveIndex,
                progress: 0,
                output: '',
                error: blockerReason,
                errorCategory: 'internal_abort',
                dependsOnAgentIds: allDeps,
                dependsOnNames,
                blockedByAgentIds: failedDeps,
                blockedByNames,
                blockerReason,
                routingReason: assignment?.reason,
                selectionReason: mPlan?.reason,
                dynamicallyAdded: mPlan?.dynamicallyAdded,
                toolLogs: [],
                recoveryEvents: [],
              };
              executions.set(bAgent.id, blockedExec);
              pushEvent({
                event: 'agent_status',
                runId,
                roundNumber: roundNum,
                agentId: bAgent.id,
                agentName: bAgent.name,
                role: bAgent.role,
                specializedRole: bAgent.specializedRole,
                specialty: bAgent.specialty,
                waveIndex: node.waveIndex,
                dependsOnAgentIds: allDeps,
                dependsOnNames,
                blockedByAgentIds: failedDeps,
                blockedByNames,
                blockerReason,
                selectionReason: mPlan?.reason,
                dynamicallyAdded: mPlan?.dynamicallyAdded,
                status: 'blocked',
                progress: 0,
                providerName: blockedExec.providerName,
                modelId: blockedExec.modelId,
                task: blockedExec.task,
                error: blockerReason,
                routingReason: assignment?.reason,
              });
              pushEvent({
                event: 'agent_done',
                runId,
                roundNumber: roundNum,
                execution: blockedExec,
              });
              this.executionHistory?.record({
                id: `exec-${runId}-${bAgent.id}-r${roundNum}`,
                ownerUid,
                source: 'global_chat',
                runId,
                sessionId,
                taskId,
                agentId: bAgent.id,
                agentName: bAgent.name,
                operation: `global_chat_round_${roundNum}`,
                stage: 'dag_dependency_gate',
                projectPath: projectPath || undefined,
                componentOrFile: `agent:${bAgent.id}`,
                providerName: blockedExec.providerName,
                modelId: blockedExec.modelId,
                status: 'blocked',
                durationMs: 0,
                originalError: blockerReason,
                originalErrorCategory: 'internal_abort',
                finalError: blockerReason,
              });
            };

            while (!masterAbort.signal.aborted) {
              await this.waitIfPaused(ctrl);
              if (masterAbort.signal.aborted) break;

              // Fase 35: propuestas cuyo dueño ya terminó se integran
              // antes de despachar a los siguientes agentes (que no
              // corran herramientas contra un scaffold a medio integrar).
              if (
                sharedPlan.ownershipBlocks.some(
                  (b) => b.proposalOnly && !b.integrated
                )
              ) {
                integratePendingProposalsDeterministically(terminalIds);
              }

              evaluateAdaptationForCompletedWaves();

              // Cascade blocked status cleanly ONLY when a CRITICAL upstream dependency failed/cancelled/blocked
              // Optional/informative dependencies (e.g. Performance Analyst, Evaluation, Learning) allow independent tasks to continue
              let blockedChanged = true;
              while (blockedChanged) {
                blockedChanged = false;
                for (const node of nodeMap.values()) {
                  if (dispatchedIds.has(node.agent.id) || retiredIds.has(node.agent.id)) {
                    continue;
                  }
                  const deps = dependencyMap[node.agent.id] || [];
                  const critDeps = criticalDependencyMap[node.agent.id] ?? deps;
                  const failedCritDeps = critDeps.filter((depId) => failedDepIds.has(depId));
                  if (failedCritDeps.length > 0 && deps.every((d) => !nodeMap.has(d) || terminalIds.has(d))) {
                    markBlockedNode(node, failedCritDeps);
                    blockedChanged = true;
                  }
                }
              }

              const readyNodes = Array.from(nodeMap.values())
                .filter((node) => {
                  if (dispatchedIds.has(node.agent.id) || retiredIds.has(node.agent.id)) {
                    return false;
                  }
                  const deps = dependencyMap[node.agent.id] || [];
                  return deps.every(
                    (depId) => !nodeMap.has(depId) || terminalIds.has(depId)
                  );
                })
                .sort(compareByCriticalPath); // Fase 37: ruta crítica

              const attemptStandbyReassignment = (
                failedNode: { agent: AgentProfile; waveIndex: number },
                doneExec?: GlobalAgentExecution
              ): boolean => {
                if (
                  roundNum !== 1 ||
                  coordinationMode !== 'auto' ||
                  reassignedOriginalIds.has(failedNode.agent.id) ||
                  reassignedOriginalIds.size >= 2 ||
                  ctrl.userCancelledRun ||
                  ctrl.userCancelledAgents.has(failedNode.agent.id) ||
                  masterAbort.signal.aborted
                ) {
                  return false;
                }
                if (
                  doneExec?.error &&
                  /presupuesto|budget|agotado|bucle/i.test(doneExec.error)
                ) {
                  return false;
                }
                const hasDependents = Array.from(nodeMap.values()).some(
                  (n) =>
                    !dispatchedIds.has(n.agent.id) &&
                    !retiredIds.has(n.agent.id) &&
                    (dependencyMap[n.agent.id] || []).includes(failedNode.agent.id)
                );
                const failedPlan = memberPlanById.get(failedNode.agent.id);
                const isCriticalWriter = Boolean(
                  failedNode.agent.canWriteFiles ||
                    (failedPlan?.authorizedPaths && failedPlan.authorizedPaths.length > 0)
                );
                if (!hasDependents && !isCriticalWriter) {
                  return false;
                }
                const excluded = new Set<string>([
                  ...selectedAgents.map((a) => a.id),
                  ...Array.from(retiredIds),
                  ...Array.from(failedDepIds),
                ]);
                const standby = findCompatibleStandbyReassignment({
                  failedAgent: failedNode.agent,
                  failedPlan,
                  allAgents: this.studioStore.listAgents(ownerUid),
                  excludedAgentIds: excluded,
                  allowWorkspaceWrite,
                  ownerUid,
                  projectId: resolvedRunProjectId,
                  canonicalProjectRoot: projectPath || undefined,
                  sessionId,
                  runId,
                  executionId: runId,
                  instruction: input.instruction,
                  estimatedContextChars:
                    sharedContextText.length + input.instruction.length + 2500,
                  hasImages: inlineImages.length > 0,
                  freeModeOnly,
                  allowPaid,
                  fallbackProvider: orchestratorTarget.provider,
                  routingProfile,
                  smartRouter: this.smartRouter,
                  budgetManager: this.getAutonomousControls().budgetManager,
                  dispatcher: this.dispatcher,
                });
                if (!standby) return false;

                reassignedOriginalIds.add(failedNode.agent.id);
                const rep = standby.replacementAgent;
                activeAgentIds.add(rep.id);
                selectedAgents.push(rep);
                ctrl.maxCalls += RECRUITED_CALL_BONUS;
                assignmentByAgent.set(rep.id, standby.routingAssignment);
                routingAssignments.push(standby.routingAssignment);
                routeBindings[rep.id] = standby.routeBinding;
                skillAssignmentsByAgent[rep.id] = standby.routeBinding.assignedSkillIds;

                const origTask =
                  taskAssignments[failedNode.agent.id] ||
                  failedPlan?.responsibility ||
                  input.instruction;
                taskAssignments[rep.id] = `[Reasignación automática por fallo de ${failedNode.agent.name}] ${origTask}`;
                const origDeps = (dependencyMap[failedNode.agent.id] || []).filter(
                  (d) => d !== failedNode.agent.id
                );
                dependencyMap[rep.id] = origDeps;
                criticalDependencyMap[rep.id] = origDeps;

                const repPlan: AutonomousTeamMemberPlan = {
                  agentId: rep.id,
                  agentName: rep.name,
                  role: rep.role,
                  specializedRole: rep.specializedRole,
                  domain: rep.domain,
                  specialty: rep.specialty,
                  score: standby.score,
                  matchedCapabilities: [String(rep.specializedRole || rep.role)],
                  reason: standby.reason,
                  waveIndex: failedNode.waveIndex,
                  dependsOnAgentIds: origDeps,
                  criticalDependencies: origDeps,
                  assignedSkillIds: standby.routeBinding.assignedSkillIds,
                  responsibility: taskAssignments[rep.id],
                  authorizedPaths: failedPlan?.authorizedPaths,
                  ownedPathPatterns: failedPlan?.ownedPathPatterns,
                  proposalOnlyPaths: failedPlan?.proposalOnlyPaths,
                  dynamicallyAdded: true,
                };
                memberPlanById.set(rep.id, repPlan);
                nodeMap.set(rep.id, { agent: rep, waveIndex: failedNode.waveIndex });

                let targetWave = waveQueue.find((wq) => wq.waveIndex === failedNode.waveIndex);
                if (!targetWave) {
                  targetWave = {
                    waveIndex: failedNode.waveIndex,
                    focus: 'Reasignación automática de nodo fallido',
                    agentIds: [],
                  };
                  waveQueue.push(targetWave);
                }
                if (!targetWave.agentIds.includes(rep.id)) {
                  targetWave.agentIds.push(rep.id);
                }

                // Remap downstream pending dependencies from failed agent -> replacement agent
                for (const downstream of nodeMap.values()) {
                  if (dispatchedIds.has(downstream.agent.id) || downstream.agent.id === rep.id) continue;
                  const deps = dependencyMap[downstream.agent.id];
                  if (deps && deps.includes(failedNode.agent.id)) {
                    dependencyMap[downstream.agent.id] = deps.map((d) =>
                      d === failedNode.agent.id ? rep.id : d
                    );
                  }
                  const cDeps = criticalDependencyMap[downstream.agent.id];
                  if (cDeps && cDeps.includes(failedNode.agent.id)) {
                    criticalDependencyMap[downstream.agent.id] = cDeps.map((d) =>
                      d === failedNode.agent.id ? rep.id : d
                    );
                  }
                }

                const adaptEv: TeamAdaptationEvent = {
                  id: `adapt-reassign-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  action: 'reassigned',
                  agentId: rep.id,
                  agentName: rep.name,
                  replacedAgentId: failedNode.agent.id,
                  role: rep.role,
                  specializedRole: rep.specializedRole,
                  reason: standby.reason,
                  waveIndex: failedNode.waveIndex,
                  roundNumber: roundNum,
                };
                run.teamAdaptations = run.teamAdaptations || [];
                run.teamAdaptations.push(adaptEv);
                pushEvent({
                  event: 'team_adapted',
                  runId,
                  roundNumber: roundNum,
                  adaptation: adaptEv,
                  totalSelected: selectedAgents.filter((a) => !retiredIds.has(a.id)).length,
                });
                pushEvent({
                  event: 'agent_status',
                  runId,
                  roundNumber: roundNum,
                  agentId: rep.id,
                  agentName: rep.name,
                  role: rep.role,
                  specializedRole: rep.specializedRole,
                  specialty: rep.specialty,
                  waveIndex: failedNode.waveIndex,
                  dependsOnAgentIds: origDeps,
                  dynamicallyAdded: true,
                  selectionReason: standby.reason,
                  status: 'waiting',
                  progress: 5,
                  providerName: standby.routingAssignment.providerName,
                  modelId: standby.routingAssignment.modelId,
                  task: taskAssignments[rep.id],
                  routingReason: standby.routingAssignment.reason,
                });
                return true;
              };

              while (readyNodes.length > 0 && inFlight.size < concurrencyLimit) {
                const nextNode = readyNodes.shift()!;
                dispatchedIds.add(nextNode.agent.id);
                const p = executeAgent(nextNode.agent, nextNode.waveIndex)
                  .finally(() => {
                    const doneExec = executions.get(nextNode.agent.id);
                    if (!doneExec || doneExec.status !== 'completed') {
                      const reassigned =
                        doneExec && (doneExec.status === 'error' || doneExec.status === 'disconnected')
                          ? attemptStandbyReassignment(nextNode, doneExec)
                          : false;
                      if (!reassigned) {
                        failedDepIds.add(nextNode.agent.id);
                      }
                    }
                    terminalIds.add(nextNode.agent.id);
                    inFlight.delete(p);
                  });
                inFlight.add(p);
              }

              const pendingCount = Array.from(nodeMap.keys()).filter(
                (id) => !retiredIds.has(id) && !terminalIds.has(id)
              ).length;
              if (pendingCount === 0 && inFlight.size === 0) {
                break;
              }

              if (inFlight.size > 0) {
                await Promise.race(inFlight);
              } else {
                // Deadlock safety break: release any remaining nodes whose dependencies were skipped/missing
                const remaining = Array.from(nodeMap.values()).filter(
                  (n) => !dispatchedIds.has(n.agent.id) && !retiredIds.has(n.agent.id)
                );
                if (remaining.length === 0) break;
                const fallbackNode = remaining[0];
                const fbCritDeps = criticalDependencyMap[fallbackNode.agent.id] ?? (dependencyMap[fallbackNode.agent.id] || []);
                const fbFailedDeps = fbCritDeps.filter((depId) => failedDepIds.has(depId));
                if (fbFailedDeps.length > 0) {
                  markBlockedNode(fallbackNode, fbFailedDeps);
                  continue;
                }
                dispatchedIds.add(fallbackNode.agent.id);
                const p = executeAgent(fallbackNode.agent, fallbackNode.waveIndex).finally(() => {
                  const doneExec = executions.get(fallbackNode.agent.id);
                  if (!doneExec || doneExec.status !== 'completed') {
                    const reassigned =
                      doneExec && (doneExec.status === 'error' || doneExec.status === 'disconnected')
                        ? attemptStandbyReassignment(fallbackNode, doneExec)
                        : false;
                    if (!reassigned) {
                      failedDepIds.add(fallbackNode.agent.id);
                    }
                  }
                  terminalIds.add(fallbackNode.agent.id);
                  inFlight.delete(p);
                });
                inFlight.add(p);
              }
            }

            if (inFlight.size > 0) {
              await Promise.allSettled(inFlight);
            }
          } finally {
            finished = true;
            wakeQueue();
          }
        })();

        let lastTelemetryMono = performance.now();
        while (!finished || queue.length > 0) {
          if (queue.length > 0) {
            yield queue.shift()!;
            const nowMono = performance.now();
            if (nowMono - lastTelemetryMono >= 450) {
              lastTelemetryMono = nowMono;
              yield {
                event: 'telemetry_update',
                runId,
                telemetry: chronometer.snapshot(),
              };
            }
          } else if (!finished) {
            let wokeByTimer = false;
            await new Promise<void>((resolve) => {
              const hb = setTimeout(() => {
                wokeByTimer = true;
                queueWaiter.resolve = null;
                resolve();
              }, 10_000);
              queueWaiter.resolve = () => {
                clearTimeout(hb);
                resolve();
              };
            });
            if (wokeByTimer && !finished && queue.length === 0) {
              lastTelemetryMono = performance.now();
              yield {
                event: 'telemetry_update',
                runId,
                telemetry: chronometer.snapshot(),
              };
            }
          }
        }
        await runnerPromise;
        lastRoundAuditorErrors = roundAuditorErrors;

        const roundExecutions = selectedAgents
          .map((a) => executions.get(a.id))
          .filter((e): e is GlobalAgentExecution => Boolean(e));

        // Fase 18.1: la ronda final no borra la evidencia del equipo.
        if (isReauditRound) {
          // La re-auditoría no borra la evidencia original del hallazgo.
          reauditExecutions = roundExecutions;
        } else {
          previousRoundExecutions = isFinalRepairRound
            ? [
                ...previousRoundExecutions.filter((e) => e.agentId !== finalRepairAgentId),
                ...roundExecutions.filter((e) => e.agentId === finalRepairAgentId),
              ]
            : roundExecutions;
        }
        const contradictions = this.detectRoundContradictions(
          roundExecutions,
          roundAuditorErrors
        );
        if (contradictions.length > 0) {
          yield {
            event: 'contradictions',
            runId,
            roundNumber: roundNum,
            items: contradictions,
          };
        }

        const roundRecord: GlobalChatRound = {
          roundNumber: roundNum,
          orchestratorPlan: roundNum === 1 ? planSummary : `Ronda de colaboración #${roundNum}`,
          executions: roundExecutions,
          contradictions,
          synthesis: '',
        };
        run.rounds.push(roundRecord);

        const taskProg = Math.min(85, 20 + Math.round((roundNum / effectiveRounds) * 60));
        this.studioStore.upsertTask({
          ...taskRecord,
          agentIds: selectedAgents.map((a) => a.id),
          progress: taskProg,
        });

        if (this.continuity) {
          const completedIds = roundExecutions
            .filter((e) => e.status === 'completed')
            .map((e) => e.agentId);
          const failedExecs = roundExecutions.filter((e) => e.status !== 'completed');
          const failedIds = failedExecs.map((e) => e.agentId);
          const providerFailureExecs = failedExecs.filter(
            (e) =>
              !ctrl.userCancelledRun &&
              (e.status === 'disconnected' ||
                e.errorCategory === 'rate_limit' ||
                e.errorCategory === 'quota_exhausted' ||
                e.errorCategory === 'invalid_key' ||
                e.errorCategory === 'model_unavailable' ||
                e.errorCategory === 'connection_error' ||
                e.errorCategory === 'timeout' ||
                /(?:401|402|429|503|auth_required|quota_exhausted|circuit_open|rate_limited|no disponible|sin proveedor)/i.test(
                  e.error || ''
                ))
          );
          const interruptedByProvider =
            !ctrl.userCancelledRun && providerFailureExecs.length > 0 && failedIds.length > 0;
          const missingProviders = Array.from(
            new Set(providerFailureExecs.map((e) => e.providerName).filter(Boolean))
          );
          const missingCaps = Array.from(
            new Set(
              providerFailureExecs.flatMap(
                (e) => assignmentByAgent.get(e.agentId)?.requiredCapabilities || ['chat']
              )
            )
          );
          const interruptionReason = interruptedByProvider
            ? providerFailureExecs
                .map((e) => `${e.agentName} (${e.providerName}): ${e.error || e.errorCategory || 'proveedor no disponible'}`)
                .join(' | ')
                .slice(0, 400)
            : undefined;
          const cpStatus: TaskCheckpointRecord['status'] = ctrl.userCancelledRun
            ? 'user_cancelled'
            : interruptedByProvider
              ? 'interrupted'
              : 'active';
          const cp = this.continuity.saveCheckpoint({
            ownerUid,
            projectId: resolvedRunProjectId,
            canonicalProjectRoot: projectPath || undefined,
            taskId,
            run,
            currentRound: roundNum,
            projectPath,
            status: cpStatus,
            completedAgentIds: completedIds,
            failedAgentIds: failedIds,
            cancelledByUser: ctrl.userCancelledRun,
            interruptionReason,
            missingRequirements: interruptedByProvider
              ? {
                  capabilities: missingCaps,
                  providers: missingProviders,
                  reason: interruptionReason,
                }
              : undefined,
            completedFiles: buildCompletedFiles(),
            appliedFileHashes: buildAppliedFileHashes(),
            pendingAgentIds: failedIds,
            resumedFromCheckpointId: input.resumedFromCheckpointId,
            resumeCount: input.resumeCount,
          });
          if (interruptedByProvider) {
            run.interruption = {
              interrupted: true,
              checkpointId: cp.id,
              reason: interruptionReason || 'Proveedores incompatibles o no disponibles durante la ejecución.',
              missingCapabilities: missingCaps,
              unavailableProviders: missingProviders,
              canResume: true,
            };
            yield {
              event: 'task_interrupted',
              runId,
              checkpointId: cp.id,
              reason: run.interruption.reason,
              missingCapabilities: missingCaps,
              unavailableProviders: missingProviders,
              completedFiles: cp.completedFiles || [],
              pendingAgentIds: failedIds,
            };
          }
          yield {
            event: 'checkpoint_saved',
            runId,
            checkpointId: cp.id,
            currentRound: roundNum,
            status: cp.status,
          };
        }
      }

      // Fase 35: propuestas nacidas en la propia ronda final también se
      // integran deterministamente antes de validar.
      integratePendingProposalsDeterministically();

      // Step 2.5: Post-wave validation & autonomous repair loop on real workspace files
      let validationSummary: NonNullable<NonNullable<GlobalChatRun['engineering']>['validationSummary']> | undefined;
      let latestLayeredValidation: LayeredValidationReport | undefined;
      let repairAttempts = 0;

      const runWorkspaceValidationPass = async (): Promise<{
        ok: boolean;
        errorLines: string[];
        diagnosticCount: number;
        failingFiles: string[];
        summary: NonNullable<NonNullable<GlobalChatRun['engineering']>['validationSummary']>;
      }> => {
        const wsFiles =
          projectPath && fs.existsSync(projectPath)
            ? this.workspace.listFiles('', projectPath, 240, ownerUid).map((f) => f.path)
            : [];
        const codeFiles = wsFiles.filter((f) =>
          /\.(ts|tsx|js|jsx|mjs|cjs|json|html|css)$/i.test(f)
        );
        const filesToCheck = Array.from(
          new Set([...(run.touchedFiles || []), ...codeFiles])
        );

        const errorLines: string[] = [];
        let extraDiagnosticCount = 0;
        const failingFiles = new Set<string>();
        const priorityFailingFiles = new Set<string>();

        // 0b. Deterministic auto-recovery if an existing workspace package.json was corrupt/placeholder (e.g. "...")
        if (projectPath && fs.existsSync(path.join(projectPath, 'package.json'))) {
          try {
            const healRes = healCorruptPackageJsonOnDisk(projectPath, {
              saveContent: (repairedJson) => {
                this.workspace.saveFile(
                  'package.json',
                  repairedJson,
                  true,
                  projectPath,
                  {
                    agentId: 'integrity-recovery',
                    agentName: 'Integridad de Código',
                    summary: 'Auto-reparación de package.json corrupto/placeholder ("...") desde imports reales del proyecto',
                    projectId: run.projectId || run.projectMeta?.projectId || input.projectId,
                    sessionId,
                    runId,
                    executionId: runId,
                    source: 'orchestrator',
                  },
                  ownerUid
                );
              },
            });
            if (healRes.healed) {
              if (!run.touchedFiles) run.touchedFiles = [];
              if (!run.touchedFiles.includes('package.json')) {
                run.touchedFiles.push('package.json');
              }
            }
          } catch {
            // fall through to normal validation if read-only/unrecoverable
          }
        }

        // 1. Completeness & IncrementalBuildTracker update
        const tComp = performance.now();
        let completenessOk = true;
        for (const rel of filesToCheck.slice(0, 60)) {
          try {
            const content = this.workspace.readFile(rel, projectPath, ownerUid);
            if (this.engineering && buildManifest && (run.touchedFiles || []).includes(rel)) {
              const tracked = this.engineering.incrementalBuilder.recordModuleResult(
                buildManifest,
                rel,
                content
              );
              buildManifest = tracked.manifest;
              if (!tracked.report.complete) {
                completenessOk = false;
                failingFiles.add(rel);
                errorLines.push(
                  `[Completitud] ${rel}: ${tracked.report.issues.slice(0, 3).join('; ')}`
                );
              }
            } else {
              const rep = inspectFileCompleteness(rel, content);
              if (!rep.complete) {
                completenessOk = false;
                failingFiles.add(rel);
                errorLines.push(`[Completitud] ${rel}: ${rep.issues.slice(0, 3).join('; ')}`);
              }
            }
          } catch {
            // ignore unreadable
          }
        }
        if (this.engineering) {
          this.engineering.capabilities.recordUsage(
            'truncation_detector',
            completenessOk,
            Math.round(performance.now() - tComp)
          );
          usedCapabilityIds.add('truncation_detector');
          if (buildManifest && buildManifest.modules.length > 0) {
            usedCapabilityIds.add('incremental_module_builder');
          }
        }
        if (effectiveSkillEngine && skillRecords.length > 0 && filesToCheck.length > 0) {
          recordOrchestratorSkillEvidence({
            skillEngine: effectiveSkillEngine,
            skillRecords,
            toolId: 'cap:truncation_detector',
            operation: 'validation:truncation_detector',
            detail: completenessOk
              ? `Sin truncamientos en ${filesToCheck.length} archivo(s)`
              : `Completitud falló: ${errorLines.slice(0, 2).join('; ')}`,
            verified: completenessOk,
            errorReason: completenessOk ? undefined : errorLines.slice(0, 2).join('; '),
          });
        }

        // 2. Cross-module imports/exports + full-project integrity inventory (aliases, built-ins, deps, single architecture)
        const tCross = performance.now();
        const integrityInv = fs.existsSync(projectPath)
          ? runProjectIntegrityInventory(projectPath)
          : null;
        const crossCheck = verifyCrossModuleCompatibility(projectPath, filesToCheck);
        if (this.engineering) {
          this.engineering.capabilities.recordUsage(
            'cross_module_verifier',
            crossCheck.ok && (!integrityInv || integrityInv.ok),
            Math.round(performance.now() - tCross)
          );
          usedCapabilityIds.add('cross_module_verifier');
        }
        if (effectiveSkillEngine && skillRecords.length > 0 && filesToCheck.length > 0) {
          const crossOk = crossCheck.ok && (!integrityInv || integrityInv.ok);
          recordOrchestratorSkillEvidence({
            skillEngine: effectiveSkillEngine,
            skillRecords,
            toolId: 'cap:cross_module_verifier',
            operation: 'validation:cross_module_verifier',
            detail: crossOk
              ? `Compatibilidad cruzada OK (${filesToCheck.length} archivos)`
              : `Incompatibilidad cruzada (${crossCheck.issues.length} issue(s))`,
            verified: crossOk,
            errorReason: crossOk ? undefined : crossCheck.issues[0]?.reason,
          });
        }
        if (!crossCheck.ok) {
          for (const issue of crossCheck.issues.slice(0, 8)) {
            failingFiles.add(issue.fromFile);
            errorLines.push(`[Import cruzado] ${issue.fromFile}: ${issue.reason}`);
          }
        }
        if (integrityInv && !integrityInv.ok) {
          for (const iss of integrityInv.issues.filter((i) => i.severity === 'critical').slice(0, 12)) {
            failingFiles.add(iss.file);
            if (iss.targetFile) {
              priorityFailingFiles.add(iss.targetFile);
            }
            if (
              iss.code === 'UNDECLARED_DEPENDENCY' ||
              iss.code === 'WRONG_DEPENDENCY_SECTION' ||
              iss.code === 'INVALID_PACKAGE_JSON'
            ) {
              priorityFailingFiles.add('package.json');
            }
            errorLines.push(`[Integridad:${iss.code}] ${iss.file}: ${iss.message}`);
          }
        }

        // 3. Three.js / WebGL static validation
        const tWebgl = performance.now();
        const webglCheck = validateThreeJsProjectStatic(projectPath);
        if (this.engineering && webglCheck.checkedFiles > 0) {
          this.engineering.capabilities.recordUsage(
            'webgl_three_validator',
            webglCheck.ok,
            Math.round(performance.now() - tWebgl)
          );
          usedCapabilityIds.add('webgl_three_validator');
        }
        if (effectiveSkillEngine && skillRecords.length > 0 && webglCheck.checkedFiles > 0) {
          recordOrchestratorSkillEvidence({
            skillEngine: effectiveSkillEngine,
            skillRecords,
            toolId: 'cap:webgl_three_validator',
            operation: 'validation:webgl_three_validator',
            detail: webglCheck.ok
              ? `WebGL/Three.js OK (${webglCheck.checkedFiles} archivo(s))`
              : `WebGL/Three.js con errores (${webglCheck.findings.length})`,
            verified: webglCheck.ok,
            errorReason: webglCheck.ok ? undefined : webglCheck.findings[0]?.message,
          });
        }
        if (!webglCheck.ok) {
          for (const f of webglCheck.findings.filter((x) => x.severity === 'error')) {
            failingFiles.add(f.file);
            errorLines.push(`[WebGL/Three.js] ${f.file}: ${f.message}`);
          }
        }

        // 3b. React / React Router / Context / Import-Export structural validation
        const reactRouterHealth = validateReactAndRouterHealth(projectPath);
        if (!reactRouterHealth.ok) {
          for (const errMsg of reactRouterHealth.errors) {
            errorLines.push(errMsg);
            const fileMatch = errMsg.match(/(?:^|\s)((?:src|app|pages|components|routes|hooks|lib|utils)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+|package\.json)/);
            if (fileMatch?.[1]) {
              priorityFailingFiles.add(fileMatch[1]);
              failingFiles.add(fileMatch[1]);
            }
          }
        }

        // 4. Dependency preflight
        const depPreflight = inspectProjectDependencies(projectPath);
        if (depPreflight.hasPackageJson && !depPreflight.packageJsonValid) {
          failingFiles.add('package.json');
          errorLines.push(`[Dependencias] package.json inválido: ${depPreflight.packageJsonError || 'JSON corrupto'}`);
        }
        if (depPreflight.undeclaredPackages.length > 0) {
          priorityFailingFiles.add('package.json');
          errorLines.push(`[Dependencias] Paquetes no declarados en package.json: ${depPreflight.undeclaredPackages.join(', ')}`);
        }
        const dependencyStatus: 'ok' | 'esm_ready' | 'missing_packages' =
          depPreflight.requiresInstallApproval
            ? 'missing_packages'
            : depPreflight.esmFallbackPackages.length > 0
              ? 'esm_ready'
              : 'ok';

        // 5. Controlled tests, typecheck, build & AST/static code analysis
        let testsExecuted = false;
        let testsPassed: boolean | null = null;
        let typecheckExecuted = false;
        let typecheckPassed: boolean | null = null;
        let lintExecuted = false;
        let lintPassed: boolean | null = null;
        let buildExecuted = false;
        let buildPassed: boolean | null = null;
        const hasPkg = fs.existsSync(path.join(projectPath, 'package.json'));
        const hasTestsDir = fs.existsSync(path.join(projectPath, 'tests'));
        const hasEslintConfig = ['eslint.config.mjs', 'eslint.config.js', 'eslint.config.cjs', '.eslintrc', '.eslintrc.json', '.eslintrc.js', '.eslintrc.cjs'].some((cfg) =>
          fs.existsSync(path.join(projectPath, cfg))
        );
        let hasBuildScript = false;
        let hasTestScript = false;
        let hasTypecheckScript = false;
        let hasLintScript = false;
        if (hasPkg) {
          try {
            const pkg = JSON.parse(
              fs.readFileSync(path.join(projectPath, 'package.json'), 'utf-8')
            ) as { scripts?: Record<string, string> };
            hasBuildScript = Boolean(pkg.scripts?.build);
            hasTypecheckScript = Boolean(pkg.scripts?.typecheck);
            hasTestScript = Boolean(pkg.scripts?.test);
            hasLintScript = Boolean(pkg.scripts?.lint || pkg.scripts?.['lint:eslint']);
          } catch {
            // ignore malformed package.json
          }
        }

        const tools = new AgentTools(projectPath, ownerUid || 'system');
        try {
          const analysis = await tools.analyzeCode(this.workspace, ownerUid);
          for (const iss of analysis.issues.filter((i) => i.severity === 'error').slice(0, 8)) {
            failingFiles.add(iss.file);
            errorLines.push(`[Análisis estático] ${iss.file}:${iss.line} ${iss.message}`);
          }
        } catch {
          // non-blocking code analysis
        }

        if (hasTestsDir || hasTestScript) {
          try {
            const testRes = await tools.runControlledAction('tests', true);
            testsExecuted = true;
            testsPassed = testRes.ok;
            if (effectiveSkillEngine && skillRecords.length > 0) {
              recordOrchestratorSkillEvidence({
                skillEngine: effectiveSkillEngine,
                skillRecords,
                toolId: 'native:workspace.test_runner',
                operation: 'validation:test_runner',
                detail: testRes.ok ? 'Suite de pruebas ejecutada y aprobada' : `Tests fallaron (exit=${testRes.returncode})`,
                verified: testRes.ok,
                errorReason: testRes.ok ? undefined : `exit=${testRes.returncode}`,
              });
            }
            if (!testRes.ok) {
              errorLines.push(
                `[Tests exit=${testRes.returncode}] ${compactTextForBudget(`${testRes.stdout}\n${testRes.stderr}`, 900)}`
              );
            }
          } catch {
            // ignore unsupported test runner
          }
        }

        let typecheckStageResult: TypeScriptStageResult | null = null;
        const hasWorkspaceNodeModules = fs.existsSync(path.join(projectPath, 'node_modules'));
        if (hasTypecheckScript && hasWorkspaceNodeModules) {
          try {
            const tcRes = await tools.runControlledAction('typecheck', true);
            typecheckExecuted = true;
            typecheckPassed = tcRes.ok;
            if (effectiveSkillEngine && skillRecords.length > 0) {
              recordOrchestratorSkillEvidence({
                skillEngine: effectiveSkillEngine,
                skillRecords,
                toolId: 'tsc',
                operation: 'validation:tsc',
                detail: tcRes.ok ? 'Typecheck tsc sin errores' : `Typecheck falló (exit=${tcRes.returncode})`,
                verified: tcRes.ok,
                errorReason: tcRes.ok ? undefined : `exit=${tcRes.returncode}`,
              });
            }
            if (!tcRes.ok) {
              errorLines.push(
                `[Typecheck exit=${tcRes.returncode}] ${compactTextForBudget(`${tcRes.stdout}\n${tcRes.stderr}`, 900)}`
              );
            }
          } catch {
            // Fall through to real standalone TypeScript validator
          }
        }
        if (!typecheckExecuted) {
          try {
            typecheckStageResult = await runTypeScriptCheckStage({
              projectPath,
              inventory: integrityInv || undefined,
              runId,
            });
            typecheckExecuted = typecheckStageResult.executed;
            typecheckPassed = typecheckStageResult.ok ?? null;
            if (effectiveSkillEngine && skillRecords.length > 0 && typecheckStageResult.executed) {
              recordOrchestratorSkillEvidence({
                skillEngine: effectiveSkillEngine,
                skillRecords,
                toolId: 'tsc',
                operation: 'validation:tsc_stage',
                detail: typecheckStageResult.summary,
                verified: typecheckStageResult.ok === true,
                errorReason: typecheckStageResult.ok === false ? typecheckStageResult.summary : undefined,
              });
            }
            if (typecheckStageResult.executed && typecheckStageResult.ok === false) {
              for (const f of typecheckStageResult.failingFiles.slice(0, 10)) {
                if (f && f !== 'tsconfig.json') failingFiles.add(f);
              }
              const diagSummary = (typecheckStageResult.issues ?? []).slice(0, 12).join('\n');
              extraDiagnosticCount += Math.max(
                0,
                (typecheckStageResult.diagnostics?.length || typecheckStageResult.issues?.length || 1) - 1
              );
              errorLines.push(
                `[TypeScript ${typecheckStageResult.mode} exit=${typecheckStageResult.exitCode ?? 'null'}] ${compactTextForBudget(
                  diagSummary || typecheckStageResult.summary,
                  1000
                )}`
              );
            }
          } catch (tcErr: unknown) {
            const msg = tcErr instanceof Error ? tcErr.message : String(tcErr);
            typecheckExecuted = false;
            typecheckPassed = null;
            errorLines.push(`[TypeScript] Error ejecutando el motor de validación TypeScript: ${msg}`);
          }
        }

        if ((hasEslintConfig || hasLintScript) && hasWorkspaceNodeModules) {
          try {
            const lintRes = await tools.runControlledAction('lint', true);
            lintExecuted = true;
            lintPassed = lintRes.ok;
            if (!lintRes.ok) {
              errorLines.push(
                `[ESLint exit=${lintRes.returncode}] ${compactTextForBudget(`${lintRes.stdout}\n${lintRes.stderr}`, 900)}`
              );
            }
          } catch {
            // ignore unsupported eslint runner
          }
        }

        if (hasBuildScript) {
          try {
            const buildRes = await tools.runControlledAction('build', true);
            buildExecuted = true;
            buildPassed = buildRes.ok;
            if (!buildRes.ok) {
              errorLines.push(
                `[Build exit=${buildRes.returncode}] ${compactTextForBudget(`${buildRes.stdout}\n${buildRes.stderr}`, 900)}`
              );
            }
          } catch {
            // ignore unsupported build runner
          }
        }

        // 6. Live Studio preview bundle validation (esbuild dry-run for browser projects)
        const previewVal = await validatePreviewBundleInWorkspace(this.workspace, projectPath);
        if (previewVal.esbuildBundleOk === false && previewVal.esbuildBundleError) {
          const parsedEsbuild = extractEsbuildPreviewErrorFiles(previewVal.esbuildBundleError, projectPath);
          for (const pf of parsedEsbuild.priorityTargetFiles) {
            priorityFailingFiles.add(pf);
          }
          for (const f of parsedEsbuild.files) {
            failingFiles.add(f);
          }
          if (previewVal.scriptEntryRel) failingFiles.add(previewVal.scriptEntryRel);
          errorLines.push(`[Live Studio esbuild] ${previewVal.esbuildBundleError}`);
        }
        if (previewVal.missingLocalStylesheets?.length) {
          if (previewVal.runtime.previewEntry) {
            priorityFailingFiles.add(previewVal.runtime.previewEntry);
          }
          errorLines.push(
            `[Live Studio HTML] Hojas de estilo locales no encontradas en "${previewVal.runtime.previewEntry}": ${previewVal.missingLocalStylesheets.join(', ')}`
          );
        }
        if (previewVal.secondaryHtmlIssues?.length) {
          for (const sec of previewVal.secondaryHtmlIssues.slice(0, 6)) {
            priorityFailingFiles.add(sec.htmlFile);
            if (sec.missingScripts.length > 0) {
              errorLines.push(
                `[Live Studio HTML] Script local no encontrado en "${sec.htmlFile}": ${sec.missingScripts.join(', ')}`
              );
            }
            if (sec.missingStylesheets.length > 0) {
              errorLines.push(
                `[Live Studio HTML] Hoja de estilos local no encontrada en "${sec.htmlFile}": ${sec.missingStylesheets.join(', ')}`
              );
            }
          }
        }

        const hasHtmlEntry = previewVal.runtime.hasIndexHtml || wsFiles.some((p) => /\.html?$/i.test(p));
        const hasFrontendFiles = wsFiles.some((p) => /\.(?:tsx|jsx|css|scss|html?)$/i.test(p));
        const hasFrontendDeps = Boolean(
          integrityInv?.dependencies.some((d) =>
            /^(?:react|react-dom|vue|svelte|@angular\/core|vite|next|three|pixi\.js|phaser|solid-js|preact|astro)$/.test(
              d.packageName
            )
          )
        );
        const hasBundleablePreviewTarget =
          Boolean(previewVal.scriptEntryRel) ||
          previewVal.esbuildBundleOk !== null ||
          (previewVal.missingLocalStylesheets?.length || 0) > 0 ||
          Boolean(previewVal.secondaryHtmlIssues?.length);
        const requiresFrontendPreview = incrementalDecision.enabled
          ? hasBundleablePreviewTarget
          : hasHtmlEntry || hasFrontendFiles || hasFrontendDeps;

        // 7. Execute real H_INTEGRATION_TESTS, I_HTTP_TESTS, and K_FUNCTIONAL_MODULES stages
        const [integrationRes, httpRes, functionalRes] = await Promise.all([
          runIntegrationTestsStage({
            projectPath,
            inventory: integrityInv || undefined,
            runId,
          }),
          runHttpTestsStage({
            projectPath,
            inventory: integrityInv || undefined,
            runId,
          }),
          runFunctionalModulesStage({
            projectPath,
            inventory: integrityInv || undefined,
            runId,
          }),
        ]);

        if (integrationRes.executed && integrationRes.ok === false) {
          for (const f of integrationRes.detectedFiles.slice(0, 5)) failingFiles.add(f);
          errorLines.push(
            `[Integración exit=${integrationRes.exitCode ?? 'null'}] ${compactTextForBudget(
              integrationRes.summary + '\n' + (integrationRes.stderr || integrationRes.stdout),
              700
            )}`
          );
        }
        if (httpRes.executed && httpRes.ok === false) {
          if (httpRes.entryFile) failingFiles.add(httpRes.entryFile);
          errorLines.push(
            `[HTTP Tests] ${compactTextForBudget(
              httpRes.summary + ' ' + (httpRes.issues || []).slice(0, 4).join('; '),
              700
            )}`
          );
        }
        if (functionalRes.executed && functionalRes.ok === false) {
          for (const mod of functionalRes.failedModules.slice(0, 8)) failingFiles.add(mod);
          errorLines.push(
            `[Módulos funcionales] ${compactTextForBudget(
              functionalRes.summary + ' ' + (functionalRes.issues || []).slice(0, 6).join('; '),
              700
            )}`
          );
        }

        latestLayeredValidation = runLayeredValidation({
          projectPath,
          inventory: integrityInv || undefined,
          typecheck: typecheckStageResult
            ? {
                executed: typecheckStageResult.executed,
                ok: typecheckStageResult.ok,
                warning: typecheckStageResult.warning,
                notApplicable: typecheckStageResult.notApplicable,
                summary: typecheckStageResult.summary,
                issues: typecheckStageResult.issues,
                durationMs: typecheckStageResult.durationMs,
              }
            : {
                executed: typecheckExecuted,
                ok: typecheckPassed,
                summary: typecheckExecuted
                  ? typecheckPassed
                    ? 'TypeScript sin errores.'
                    : 'TypeScript reportó errores.'
                  : 'TypeScript no ejecutado.',
              },
          build: {
            executed: buildExecuted,
            ok: buildPassed,
            summary: buildExecuted
              ? buildPassed
                ? 'Build de producción exitoso.'
                : 'El build de producción falló.'
              : hasBuildScript
                ? 'Build disponible pero no ejecutado.'
                : 'Sin script de build configurado.',
          },
          unitTests: {
            executed: testsExecuted,
            ok: testsPassed,
            summary: testsExecuted
              ? testsPassed
                ? 'Pruebas unitarias aprobadas.'
                : 'Pruebas unitarias fallaron.'
              : hasTestScript || hasTestsDir
                ? 'Pruebas disponibles pero no ejecutadas.'
                : 'Sin suite de pruebas configurada.',
          },
          // Fase 14.5: sin node_modules no se puede levantar el backend
          // del scaffold (dependencias declaradas, sin instalar): H/I
          // quedan no aplicables hasta npm install, no «pendientes» que
          // bloqueen una entrega por lo demás verificada. Si la etapa
          // sí se ejecutó y falló, el fallo se conserva.
          integrationTests:
            !hasWorkspaceNodeModules && !(integrationRes.executed && integrationRes.ok === false)
              ? {
                  executed: false,
                  ok: null,
                  notApplicable: true,
                  summary:
                    'No aplicable hasta instalar dependencias (sin node_modules): la integración frontend↔backend no puede ejecutarse todavía.',
                  issues: integrationRes.issues,
                  durationMs: integrationRes.durationMs,
                }
              : {
                  executed: integrationRes.executed,
                  ok: integrationRes.ok,
                  warning: integrationRes.warning,
                  notApplicable: integrationRes.notApplicable,
                  summary: integrationRes.summary,
                  issues: integrationRes.issues,
                  durationMs: integrationRes.durationMs,
                },
          httpTests:
            !hasWorkspaceNodeModules && !(httpRes.executed && httpRes.ok === false)
              ? {
                  executed: false,
                  ok: null,
                  notApplicable: true,
                  summary:
                    'No aplicable hasta instalar dependencias (sin node_modules): el servidor HTTP no puede levantarse todavía.',
                  issues: httpRes.issues,
                  durationMs: httpRes.durationMs,
                }
              : {
                  executed: httpRes.executed,
                  ok: httpRes.ok,
                  warning: httpRes.warning,
                  notApplicable: httpRes.notApplicable,
                  summary: httpRes.summary,
                  issues: httpRes.issues,
                  durationMs: httpRes.durationMs,
                },
          livePreview: !requiresFrontendPreview
            ? {
                executed: false,
                notApplicable: true,
                summary: 'Proyecto backend/librería sin entrada HTML ni stack frontend.',
              }
            : previewVal.esbuildBundleOk === null &&
                previewVal.runtime.hasIndexHtml &&
                previewVal.runtime.projectType === 'web-static' &&
                !hasBundleablePreviewTarget &&
                (previewVal.missingLocalScripts?.length || 0) === 0
              ? {
                  executed: true,
                  ok: true,
                  summary: `Entrada HTML estática (${previewVal.runtime.previewEntry}) validada sin scripts locales ni enlaces rotos.`,
                }
              : previewVal.esbuildBundleOk === null &&
                  ((previewVal.missingLocalStylesheets?.length || 0) > 0 ||
                    (previewVal.secondaryHtmlIssues?.length || 0) > 0)
                ? {
                    executed: true,
                    ok: false,
                    summary: 'Validación Live Preview detectó hojas de estilo o HTML secundarios rotos.',
                  }
                : {
                    executed: previewVal.esbuildBundleOk !== null,
                    ok: previewVal.esbuildBundleOk,
                    summary:
                      previewVal.esbuildBundleOk === true
                        ? 'Bundle Live Preview compilado sin errores.'
                        : previewVal.esbuildBundleOk === false
                          ? previewVal.esbuildBundleError || 'Fallo compilando bundle Live Preview.'
                          : !hasHtmlEntry
                            ? 'Proyecto frontend sin archivo index.html ni validación de Live Preview ejecutada.'
                            : 'Live Preview no ejecutado.',
                  },
          functionalModules: {
            executed: functionalRes.executed,
            ok: functionalRes.ok,
            warning: functionalRes.warning,
            notApplicable: functionalRes.notApplicable,
            summary: functionalRes.summary,
            issues: functionalRes.issues,
            durationMs: functionalRes.durationMs,
          },
          // Fase 14.5: sin node_modules (scaffold sin instalar) el build
          // no es exigible; falta npm install, no es fallo de código.
          requireBuildWhenApplicable: hasBuildScript && hasWorkspaceNodeModules,
          requireTestsWhenApplicable: hasTestScript,
          requireLivePreviewWhenApplicable: requiresFrontendPreview,
        });

        const ok =
          completenessOk &&
          crossCheck.ok &&
          (!integrityInv || integrityInv.ok) &&
          depPreflight.packageJsonValid &&
          depPreflight.undeclaredPackages.length === 0 &&
          webglCheck.ok &&
          reactRouterHealth.ok &&
          previewVal.esbuildBundleOk !== false &&
          (testsPassed === null || testsPassed) &&
          (typecheckPassed === null || typecheckPassed) &&
          (lintPassed === null || lintPassed) &&
          (buildPassed === null || buildPassed) &&
          latestLayeredValidation.canDeclareCompleted &&
          errorLines.length === 0;

        return {
          ok,
          errorLines,
          diagnosticCount: errorLines.length + extraDiagnosticCount,
          failingFiles: Array.from(new Set([...priorityFailingFiles, ...failingFiles])),
          summary: {
            ok,
            dependencyStatus,
            missingPackages: depPreflight.missingPackages,
            crossModuleOk: crossCheck.ok && (!integrityInv || integrityInv.ok),
            crossModuleIssues:
              crossCheck.issues.length +
              (integrityInv ? integrityInv.issues.filter((i) => i.severity === 'critical').length : 0),
            webglOk: webglCheck.ok,
            webglCheckedFiles: webglCheck.checkedFiles,
            testsExecuted,
            testsPassed,
            typecheckExecuted,
            typecheckPassed,
            lintExecuted,
            lintPassed,
            buildExecuted,
            buildPassed,
            esbuildOk: previewVal.esbuildBundleOk,
            esbuildError: previewVal.esbuildBundleError,
            previewEntry: previewVal.runtime.previewEntry || undefined,
            projectPath,
            repairAttempts,
            liveStudioReady: ok && hasHtmlEntry && previewVal.esbuildBundleOk === true,
          },
        };
      };

      if (
        allowWorkspaceWrite &&
        projectPath &&
        fs.existsSync(projectPath) &&
        ((run.touchedFiles?.length || 0) > 0 || (isRepairInstruction && workspaceFilesList.length > 0)) &&
        !masterAbort.signal.aborted
      ) {
        const valLife = syncLifecycle('VALIDANDO', 78, {
          filesGeneratedCount: run.touchedFiles?.length || 0,
        });
        if (valLife) {
          run.projectMeta = valLife;
          yield { event: 'project_lifecycle', runId, lifecycle: valLife };
        }
        chronometer.enterStage('testing', 'Validando integridad modular, WebGL, tests y build en workspace.');
        yield {
          event: 'stage_change',
          runId,
          stageId: 'testing',
          label: stageLabelFor('testing'),
        };

        let validation = await runWorkspaceValidationPass();

        if (
          !validation.ok &&
          (validation.errorLines.length > 0 || validation.failingFiles.length > 0) &&
          !masterAbort.signal.aborted &&
          ctrl.callCount < ctrl.maxCalls
        ) {
          chronometer.enterStage('fixing', 'Ejecutando ciclo progresivo de diagnóstico, checkpoint y autorreparación verificada.');
          yield {
            event: 'stage_change',
            runId,
            stageId: 'fixing',
            label: stageLabelFor('fixing'),
          };
          const collectedRepairEvents: ProgressiveRepairEvent[] = [];
          const projectScopeId =
            verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat';
          let cachedFirstPass = true;

          const repairReport = await this.progressiveRepairEngine.runProgressiveRepairLoop({
            ownerUid,
            projectId: projectScopeId,
            projectPath,
            sessionId,
            runId,
            executionId: runId,
            allAgents: allCatalogAgents,
            limits: {
              ...(input.repairLimits || {}),
              maxDurationMs: input.repairLimits?.maxDurationMs ?? 300_000,
              maxRepairsPerRun:
                input.repairLimits?.maxRepairsPerRun ??
                Math.max(4, Math.min(8, ctrl.maxCalls - ctrl.callCount)),
            },
            dependencyMap,
            signal: masterAbort.signal,
            budgetManager: this.getAutonomousControls().budgetManager,
            skillRegistry: this.engineering?.skills,
            skillEngine: effectiveSkillEngine,
            skillRecords,
            onEvent: (ev) => {
              collectedRepairEvents.push(ev);
              this.syncCoordinator?.recordProgressiveRepairEvent({
                ownerUid,
                projectPath,
                projectId: projectScopeId,
                sessionId,
                runId,
                executionId: runId,
                event: ev,
              });
            },
            validateWorkspace: async () => {
              if (cachedFirstPass) {
                cachedFirstPass = false;
              } else {
                validation = await runWorkspaceValidationPass();
              }
              return {
                ok: validation.ok,
                errorLines: validation.errorLines,
                failingFiles: validation.failingFiles,
                integrityOk:
                  validation.summary.crossModuleOk &&
                  validation.summary.dependencyStatus !== 'missing_packages',
                testsPassed: validation.summary.testsPassed,
                typecheckPassed: validation.summary.typecheckPassed,
                buildPassed: validation.summary.buildPassed,
                esbuildOk: validation.summary.esbuildOk,
                criticalTaskStatus: validation.ok ? 'ok' : 'degraded',
              };
            },
            executeRepair: async (ctx) => {
              const repairBudgetCheck = this.executionBridge.checkRepairBudget({
                attemptNumber: ctx.cycleNumber,
                scope: {
                  ownerUid,
                  projectId: projectScopeId,
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: ctx.agent.id,
                  agentName: ctx.agent.name,
                  taskType: 'post_validation_repair',
                  budgetMode: routingPlan.budgetMode,
                },
              });
              if (!repairBudgetCheck.allowed) {
                throw new Error(
                  `[Presupuesto M-004 agotado] ${repairBudgetCheck.reason || 'límite alcanzado'}`
                );
              }

              ctrl.callCount += 1;
              const fixerProvider =
                assignmentByAgent.get(ctx.agent.id)?.providerName || orchestratorTarget.provider;
              const fixerModel =
                assignmentByAgent.get(ctx.agent.id)?.modelId || orchestratorTarget.model;

              const snippetEntries = Object.entries(ctx.fileSnippets)
                .map(([rel, content]) => {
                  const snippet =
                    content.length <= 16_000
                      ? content
                      : `${content.slice(0, 12_000)}\n/* ... (${content.length - 15_500} chars omitidos en medio) ... */\n${content.slice(-3_500)}`;
                  return `--- ${rel} (${content.length} chars) ---\n${snippet}`;
                })
                .join('\n\n');

              const exampleTargetFile =
                ctx.diagnosis.affectedFile && ctx.diagnosis.affectedFile !== 'unknown'
                  ? ctx.diagnosis.affectedFile
                  : 'src/archivo.ts';

              const repairPrompt = [
                `REPARACIÓN AUTÓNOMA PROGRESIVA · REPARACIÓN AUTÓNOMA OBLIGATORIA (Ciclo #${ctx.cycleNumber} · Estrategia: ${ctx.strategy})`,
                `Flujo: DETECT → CLASSIFY → DIAGNOSE → PLAN → CHECKPOINT → REPAIR → VALIDATE → COMPARE → ACCEPT/ROLLBACK`,
                `Objetivo original: ${compactTextForBudget(input.instruction, 800)}`,
                `Diagnóstico estructurado (${ctx.diagnosis.category} · ${ctx.diagnosis.severity} · causa ${ctx.diagnosis.causeStatus}):\n- Archivo afectado: ${ctx.diagnosis.affectedFile}\n- Problema: ${ctx.diagnosis.originalMessage}\n- Causa probable: ${ctx.diagnosis.probableCause}${ctx.diagnosis.confirmedCause ? `\n- Causa confirmada: ${ctx.diagnosis.confirmedCause}` : ''}\n- Skills asignadas: ${ctx.selectedSkillIds.join(', ') || 'ninguna'}`,
                ctx.replanReason ? `Replanificación: ${ctx.replanReason}` : '',
                runtimeDiagnosisBlock,
                `Todos los hallazgos actuales:\n${validation.errorLines.join('\n')}`,
                snippetEntries ? `Archivos afectados:\n${snippetEntries}` : '',
                'INSTRUCCIONES ESPECÍFICAS DE REPARACIÓN:\n- Actúa de forma quirúrgica sobre los archivos afectados y evita tocar archivos fuera de alcance, conservar funciones ya existentes que funcionan y nunca eliminar pruebas existentes.\n- Si hay errores de React Router / `useContext(...) is null` / `REACT_ROUTER_CONTEXT` / `DUPLICATE_ROUTER`: reutiliza el Router existente.\n- Si hay MISSING_EXPORT o TS2339: alinea exports/tipos entre proveedor y consumidores.\n- Si hay DUPLICATE_FILE_CONFLICT: consolida y elimina el duplicado.\n- Si hay paquetes no declarados en package.json: agrégalos sin eliminar dependencias existentes.',
                'FORMATO DE RESPUESTA OBLIGATORIO (JSON válido dentro de ```minato-actions):\n' +
                  '```minato-actions\n' +
                  JSON.stringify(
                    {
                      files: [
                        {
                          path: exampleTargetFile,
                          action: 'modify',
                          edits: [
                            {
                              search: 'línea o bloque exacto actual en el archivo',
                              replace: 'línea o bloque corregido exacto',
                            },
                          ],
                        },
                      ],
                    },
                    null,
                    2
                  ) +
                  '\n```\n' +
                  'Si prefieres entregar el archivo completo corregido (solo el archivo afectado), usa `"action": "modify", "content": "..."` dentro del mismo objeto `"files"`. NO reconstruyas el proyecto ni trunques código útil.',
              ]
                .filter(Boolean)
                .join('\n\n');

              const repairTask = chronometer.startTask({
                agentId: ctx.agent.id,
                agentName: ctx.agent.name,
                round: Math.max(1, run.rounds.length),
                stageId: 'fixing',
                name: `Reparación progresiva #${ctx.cycleNumber} (${ctx.diagnosis.category})`,
                category: 'retry',
              });

              let repairOutput = '';
              let providerRecoveryCount = 0;
              const repairAttemptAbort = new AbortController();
              const onMasterAbort = () => repairAttemptAbort.abort(masterAbort.signal.reason);
              if (masterAbort.signal.aborted) {
                repairAttemptAbort.abort(masterAbort.signal.reason);
              } else {
                masterAbort.signal.addEventListener('abort', onMasterAbort, { once: true });
              }
              const repairTimeoutMs = Math.max((settings.defaultAgentTimeoutSec || 120) * 1000, 120_000);
              const repairTimer = setTimeout(() => {
                repairAttemptAbort.abort(
                  new Error(`Tiempo límite de intento de reparación (${Math.round(repairTimeoutMs / 1000)}s) agotado.`)
                );
              }, repairTimeoutMs);

              try {
                for await (const ev of this.executionBridge.askStreamManaged(
                  [
                    {
                      role: 'system',
                      content: `Eres ${ctx.agent.name} (${ctx.agent.role}). Especialidad: ${ctx.agent.specialty}. Skills activas: ${ctx.selectedSkillIds.join(', ')}. Corrige de raíz sin placeholders ni truncamientos.`,
                    },
                    { role: 'user', content: repairPrompt },
                  ],
                  fixerProvider,
                  {
                    modelOverride: fixerModel,
                    freeModeOnly,
                    allowPaid,
                    allowProviderFallback: true,
                    signal: repairAttemptAbort.signal,
                    scope: {
                      ownerUid,
                      projectId: projectScopeId,
                      sessionId,
                      runId,
                      executionId: runId,
                      taskId,
                      agentId: ctx.agent.id,
                      agentName: ctx.agent.name,
                      taskType: 'post_validation_repair',
                      budgetMode: routingPlan.budgetMode,
                      role: ctx.agent.role,
                      requestId: `${runId}:repair:${ctx.cycleNumber}`,
                    },
                  }
                )) {
                  if (ev.event === 'chunk' && ev.delta) repairOutput += ev.delta;
                  else if (ev.event === 'provider_fallback' || ev.event === 'key_rotated') {
                    providerRecoveryCount += 1;
                    if (ev.event === 'provider_fallback') {
                      run.recoveryLog!.push({
                        id: `rec-${crypto.randomUUID().slice(0, 8)}`,
                        timestamp: new Date().toISOString(),
                        agentId: ctx.agent.id,
                        agentName: ctx.agent.name,
                        fromProvider: ev.fromProvider,
                        fromModel: ev.fromModel,
                        toProvider: ev.toProvider,
                        toModel: ev.toModel,
                        errorCategory: ev.errorCategory,
                        reason: ev.reason,
                        attempt: ev.attempt,
                      });
                    }
                  } else if (ev.event === 'done') {
                    if (ev.response) repairOutput = ev.response;
                    if (ev.usage) runUsageList.push(ev.usage);
                  }
                }

                const repairAuthorizedPaths = Array.from(
                  new Set([
                    ctx.diagnosis.affectedFile,
                    ...ctx.diagnosis.affectedDependencies,
                    ...validation.failingFiles,
                    ...affectedPathsForTeam,
                  ].filter((f) => f && f !== 'unknown'))
                );
                const repairPatchManager = new StagedPatchManager({
                  rootPath: projectPath || process.cwd(),
                });
                const repairIncrementalOpts = incrementalDecision.enabled
                  ? {
                      incrementalMode: true,
                      authorizedPaths:
                        repairAuthorizedPaths.length > 0 ? repairAuthorizedPaths : undefined,
                      instruction: input.instruction,
                    }
                  : undefined;

                let repairApplied = await this.applyWorkspaceActionsForAgentLocked(
                  ctx.agent,
                  repairOutput,
                  projectPath,
                  true,
                  { agentId: ctx.agent.id, canWriteFiles: true },
                  ownerUid,
                  repairPatchManager,
                  `${runId}:repair:${ctx.cycleNumber}`,
                  repairIncrementalOpts
                );

                // Safe single-file code fence recovery when model returned pure corrected code
                // directly for ctx.diagnosis.affectedFile without a ```minato-actions wrapper
                if (
                  repairApplied.touched.length === 0 &&
                  ctx.diagnosis.affectedFile &&
                  ctx.diagnosis.affectedFile !== 'unknown'
                ) {
                  const targetExt = path.posix.extname(ctx.diagnosis.affectedFile).toLowerCase().replace(/^\./, '');
                  const validLangs = new Set(
                    targetExt === 'ts'
                      ? ['ts', 'typescript']
                      : targetExt === 'tsx'
                        ? ['tsx', 'ts', 'typescript']
                        : targetExt === 'js' || targetExt === 'mjs' || targetExt === 'cjs'
                          ? ['js', 'javascript', 'mjs', 'cjs']
                          : targetExt === 'jsx'
                            ? ['jsx', 'js', 'javascript']
                            : targetExt
                              ? [targetExt]
                              : []
                  );
                  if (validLangs.size > 0) {
                    const codeFences = Array.from(
                      repairOutput.matchAll(/```([^\r\n`]*)\r?\n([\s\S]*?)\r?\n```/g)
                    )
                      .map((m) => ({
                        meta: (m[1] || '').trim(),
                        lang: ((m[1] || '').trim().split(/[\s:]/)[0] || '').toLowerCase(),
                        body: m[2] || '',
                      }))
                      .filter(
                        (f) =>
                          validLangs.has(f.lang) &&
                          f.body.trim().length >= 20 &&
                          !tryParseRelaxedJson(f.body.trim()) &&
                          (!f.meta.includes('.') || f.meta.includes(path.posix.basename(ctx.diagnosis.affectedFile)))
                      );
                    if (codeFences.length === 1) {
                      const wrappedAction = `\`\`\`minato-actions\n${JSON.stringify({
                        files: [
                          {
                            path: ctx.diagnosis.affectedFile,
                            action: 'modify',
                            content: codeFences[0].body,
                          },
                        ],
                      })}\n\`\`\``;
                      const fallbackApplied = await this.applyWorkspaceActionsForAgentLocked(
                        ctx.agent,
                        wrappedAction,
                        projectPath,
                        true,
                        { agentId: ctx.agent.id, canWriteFiles: true },
                        ownerUid,
                        repairPatchManager,
                        `${runId}:repair:${ctx.cycleNumber}:fence`,
                        repairIncrementalOpts
                      );
                      if (fallbackApplied.touched.length > 0 || fallbackApplied.logs.length > 0) {
                        repairApplied = {
                          touched: fallbackApplied.touched,
                          logs: [...repairApplied.logs, ...fallbackApplied.logs],
                          incompleteFiles: fallbackApplied.incompleteFiles,
                          rewriteConversionFailures: [
                            ...(repairApplied.rewriteConversionFailures || []),
                            ...(fallbackApplied.rewriteConversionFailures || []),
                          ],
                          metadataOnlyPaths: [
                            ...(repairApplied.metadataOnlyPaths || []),
                            ...(fallbackApplied.metadataOnlyPaths || []),
                          ],
                          patchApplyFailures: [
                            ...(repairApplied.patchApplyFailures || []),
                            ...(fallbackApplied.patchApplyFailures || []),
                          ],
                        };
                      }
                    }
                  }
                }

                // Fase 14.1: borrado explícito de reparación = aprobado
                // para el guardián final; una desaparición sin este log, no.
                for (const log of repairApplied.logs) {
                  if (log.tool === 'delete_file' && log.status === 'ok' && log.target) {
                    deletedFilesInRun.add(log.target);
                  }
                }
                for (const f of repairApplied.touched) {
                  const existsAfter = fs.existsSync(path.join(projectPath, f));
                  if (!existsAfter) {
                    run.touchedFiles = (run.touchedFiles || []).filter((t) => t !== f);
                    continue;
                  }
                  if (!run.touchedFiles!.includes(f)) run.touchedFiles!.push(f);
                  if (this.engineering && buildManifest) {
                    try {
                      const content = this.workspace.readFile(f, projectPath, ownerUid);
                      buildManifest = this.engineering.incrementalBuilder.recordModuleResult(
                        buildManifest,
                        f,
                        content
                      ).manifest;
                    } catch {
                      // ignore manifest update error on single file
                    }
                  }
                }

                chronometer.finishTask(
                  repairTask.id,
                  repairApplied.touched.length > 0 ? 'completed' : 'failed',
                  { detail: `${repairApplied.touched.length} archivo(s) reparados` }
                );

                const blocked = repairApplied.logs
                  .filter((l) => l.status === 'blocked' && l.target)
                  .map((l) => ({ path: l.target!, reason: l.summary }));
                const repairNotes = repairApplied.logs
                  .filter((l) => l.status === 'error' || l.status === 'blocked')
                  .map((l) => l.summary)
                  .slice(0, 4);
                if (repairApplied.touched.length === 0 && repairNotes.length === 0) {
                  repairNotes.push(
                    'El modelo no devolvió un bloque ```minato-actions válido con "files": [{"path": "...", "action": "modify", "edits": [...]}]; usa "search" exacto o "content" completo.'
                  );
                }

                return {
                  touchedFiles: repairApplied.touched,
                  blockedFiles: blocked,
                  providerRecoveryCount,
                  notes: repairNotes,
                };
              } catch (repairErr: unknown) {
                const errMsg = repairErr instanceof Error ? repairErr.message : String(repairErr);
                chronometer.finishTask(repairTask.id, 'failed', { detail: errMsg.slice(0, 200) });
                throw repairErr;
              } finally {
                clearTimeout(repairTimer);
                masterAbort.signal.removeEventListener('abort', onMasterAbort);
              }
            },
          });

          if (this.supervisor && repairReport.cyclesAttempted > 0) {
            const firstTarget = repairReport.cycles[0]?.diagnosesTargeted[0];
            this.supervisor.observeIncident({
              ownerUid,
              agentName: repairReport.cycles[0]?.agentName || 'ProgressiveRepairEngine',
              operation: 'progressive_repair_loop',
              componentOrFile: firstTarget?.affectedFile || projectPath,
              rawError:
                firstTarget?.originalMessage ||
                `Reparación progresiva (${repairReport.initialDiagnosticsCount} hallazgos)`,
              runId,
              taskId,
              sessionId,
              resolved: repairReport.resolved,
            });
          }

          const lastCycle = repairReport.cycles[repairReport.cycles.length - 1];
          if (
            lastCycle &&
            (lastCycle.outcome === 'rolled_back' || lastCycle.outcome === 'halted_concurrent_edit')
          ) {
            validation = await runWorkspaceValidationPass();
          }

          repairAttempts = repairReport.cyclesAttempted;
          if (repairAttempts > 0) {
            const repLife = syncLifecycle('REPARANDO', 86, {
              filesGeneratedCount: run.touchedFiles?.length || 0,
              validationSummary: `Reparación progresiva (${repairReport.acceptedCycles} aceptada(s), ${repairReport.rolledBackCycles} revertida(s), estado=${repairReport.stopReason})`,
            });
            if (repLife) {
              run.projectMeta = repLife;
              yield { event: 'project_lifecycle', runId, lifecycle: repLife };
            }
          }

          for (const repEv of collectedRepairEvents) {
            yield { event: 'progressive_repair_event', runId, repairEvent: repEv };
            if (repEv.type === 'repair_checkpoint_created') {
              yield {
                event: 'checkpoint_saved',
                runId,
                checkpointId: repEv.checkpointId,
                currentRound: Math.max(1, run.rounds.length),
                status: 'active',
              };
            }
          }
          yield { event: 'progressive_repair_report', runId, report: repairReport };

          // Fase 14: si la autorreparación progresiva resolvió y escribió,
          // esa es la evidencia verificable del agente cuyo diagnóstico la
          // disparó; deja de estar bloqueado por falta de evidencia.
          if (repairReport.resolved) {
            const repairTouched = Array.from(
              new Set(repairReport.cycles.flatMap((c) => c.touchedFiles || []))
            );
            for (const round of run.rounds) {
              for (const exec of round.executions) {
                if (
                  exec.status === 'blocked' &&
                  exec.completionBlockReason &&
                  (exec.toolLogs || []).some((l) => l.tool === 'completion_evidence_guard')
                ) {
                  exec.status = 'completed';
                  exec.progress = 100;
                  exec.completionEvidence = [
                    ...(exec.completionEvidence || []),
                    `Autorreparación progresiva resuelta (${repairReport.acceptedCycles} ciclo(s) aceptado(s)); archivos: ${repairTouched.join(', ') || 'sin archivos'}.`,
                  ];
                  exec.completionBlockReason = undefined;
                  if (structuredPlan?.sharedPlan) {
                    updateSharedPlanTask(structuredPlan.sharedPlan, exec.agentId, {
                      status: 'completada',
                      evidence: `Autorreparación resuelta; archivos: ${repairTouched.join(', ')}`,
                    });
                  }
                }
              }
            }
          }

          if (run.engineering) {
            run.engineering.progressiveRepair = {
              reportId: repairReport.reportId,
              cyclesAttempted: repairReport.cyclesAttempted,
              acceptedCycles: repairReport.acceptedCycles,
              rolledBackCycles: repairReport.rolledBackCycles,
              checkpointsCreated: repairReport.checkpointsCreated,
              duplicateRepairsBlocked: repairReport.duplicateRepairsBlocked,
              replanCount: repairReport.replanCount,
              initialDiagnosticsCount: repairReport.initialDiagnosticsCount,
              remainingDiagnosticsCount: repairReport.remainingDiagnosticsCount,
              resolvedDiagnosticsCount: repairReport.resolvedDiagnosticsCount,
              stopReason: repairReport.stopReason,
              resolved: repairReport.resolved,
              durationMs: repairReport.durationMs,
              cycles: repairReport.cycles.map((c) => ({
                cycleNumber: c.cycleNumber,
                agentId: c.agentId,
                agentName: c.agentName,
                strategy: c.strategy,
                outcome: c.outcome,
                checkpointId: c.checkpointId,
                touchedFiles: c.touchedFiles,
                selectedSkillIds: c.selectedSkillIds,
                replanFromCycle: c.replanFromCycle,
                notes: c.notes,
              })),
              remainingDiagnoses: repairReport.remainingDiagnoses.map((d) => ({
                problemId: d.problemId,
                category: d.category,
                affectedFile: d.affectedFile,
                severity: d.severity,
                causeStatus: d.causeStatus,
                probableCause: d.probableCause,
                confirmedCause: d.confirmedCause,
              })),
            };
          }
        }

        validationSummary = {
          ...validation.summary,
          repairAttempts,
        };
        if (!validation.ok && validation.errorLines.length > 0) {
          run.pendingErrors = validation.errorLines.slice(0, 12);
        } else {
          run.pendingErrors = [];
        }
      }

      // Step 3: Final Orchestrator Synthesis (Etapa 8: Entrega final)
      await this.waitIfPaused(ctrl);
      const integrateLife = syncLifecycle('INTEGRANDO', 90, {
        filesGeneratedCount: run.touchedFiles?.length || 0,
        validationSummary: typeof validationSummary === 'string' && validationSummary ? validationSummary : undefined,
      });
      if (integrateLife) {
        run.projectMeta = integrateLife;
        yield { event: 'project_lifecycle', runId, lifecycle: integrateLife };
      }
      chronometer.enterStage('delivery', 'Sintetizando resultados, consenso, gates y entrega final.');
      yield {
        event: 'stage_change',
        runId,
        stageId: 'delivery',
        label: stageLabelFor('delivery'),
      };
      const completedOutputs = previousRoundExecutions.filter(
        (e) => e.status === 'completed' && e.output.trim()
      );
      const singleIncrementalBypass =
        incrementalDecision.enabled &&
        completedOutputs.length === 1 &&
        !previousRoundExecutions.some((e) => e.status === 'error') &&
        (run.touchedFiles?.length || 0) > 0 &&
        !(run.rounds[run.rounds.length - 1]?.contradictions?.length) &&
        (!validationSummary || validationSummary.ok);

      if (!masterAbort.signal.aborted && singleIncrementalBypass) {
        const onlyExec = completedOutputs[0];
        const synthTask = chronometer.startTask({
          agentId: 'orchestrator',
          agentName: 'Orquestador Central',
          round: Math.max(1, run.rounds.length),
          stageId: 'delivery',
          name: 'Síntesis incremental directa',
          category: 'model',
        });
        yield {
          event: 'synthesis_start',
          runId,
          provider: orchestratorTarget.provider,
          model: orchestratorTarget.model,
        };
        const cleanNarrative = onlyExec.output
          .replace(/```minato-actions[\s\S]*?```/gi, '')
          .trim();
        const directSynth = [
          cleanNarrative
            ? compactTextForBudget(cleanNarrative, 2400)
            : `Reparación incremental aplicada por ${onlyExec.agentName}.`,
          `Archivos modificados (${run.touchedFiles!.length}): ${run.touchedFiles!.join(', ')}`,
          validationSummary
            ? `Validación automática: ${validationSummary.ok ? 'APROBADA' : 'CON ERRORES'} (typecheck=${validationSummary.typecheckPassed === null ? 'N/A' : validationSummary.typecheckPassed ? 'OK' : 'FAIL'}, lint=${validationSummary.lintPassed === null || validationSummary.lintPassed === undefined ? 'N/A' : validationSummary.lintPassed ? 'OK' : 'FAIL'}, tests=${validationSummary.testsPassed === null ? 'N/A' : validationSummary.testsPassed ? 'OK' : 'FAIL'}).`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');
        run.finalSynthesis = directSynth;
        if (run.rounds.length > 0) {
          run.rounds[run.rounds.length - 1].synthesis = directSynth;
        }
        yield { event: 'synthesis_delta', runId, delta: directSynth };
        chronometer.finishTask(synthTask.id, 'completed', {
          detail: 'Síntesis incremental directa (sin llamada LLM adicional)',
        });
      } else if (!masterAbort.signal.aborted && completedOutputs.length > 0) {
        const buildSynthesisPrompt = (totalReportBudgetChars: number, instructionLimit: number) => {
          const perAgentBudget = Math.max(
            420,
            Math.floor(totalReportBudgetChars / Math.max(1, completedOutputs.length))
          );
          const blocks = previousRoundExecutions.map((e) => {
            if (e.status !== 'completed') {
              return `### ${e.agentName} (${e.specializedRole || e.role}) — ESTADO: ${e.status.toUpperCase()}\nError/Motivo: ${compactTextForBudget(e.error || 'Sin respuesta', 700)}`;
            }
            const toolSummary =
              e.toolLogs && e.toolLogs.length > 0
                ? `\n[Herramientas ejecutadas: ${e.toolLogs.map((t) => `${t.tool}=${t.status}`).join(', ')}]`
                : '';
            return `### ${e.agentName} (${e.specializedRole || e.role} · ${e.providerName}/${e.modelId})${toolSummary}\n${compactTextForBudget(e.output, perAgentBudget)}`;
          });
          const liveNotesSummary =
            run.liveNotes.length > 0
              ? `\n\nNOTAS EN VIVO DEL USUARIO:\n${compactTextForBudget(
                  run.liveNotes.map((n) => `- ${n.content}`).join('\n'),
                  900
                )}`
              : '';
          const adaptationsSummary =
            run.teamAdaptations && run.teamAdaptations.length > 0
              ? `\n\nADAPTACIONES DINÁMICAS DEL EQUIPO DURANTE LA EJECUCIÓN:\n${run.teamAdaptations
                  .map((a) => `- [${a.action.toUpperCase()}] ${a.agentName}: ${a.reason}`)
                  .join('\n')}`
              : '';
          const lastRoundContradictions =
            run.rounds[run.rounds.length - 1]?.contradictions || [];
          const contradictionsSummary =
            lastRoundContradictions.length > 0
              ? `\n\nCONTRADICCIONES O CONFLICTOS DETECTADOS PARA ARBITRAJE:\n${lastRoundContradictions.join('\n')}`
              : '';
          const touchedSummary =
            run.touchedFiles && run.touchedFiles.length > 0
              ? `\n\nARCHIVOS MODIFICADOS/CREADOS EN WORKSPACE:\n${run.touchedFiles.join(', ')}`
              : '';
          const priorHistorySummary = sessionHistoryContext
            ? `\n\nHISTORIAL PREVIO DE ESTA SESIÓN DE CHAT GLOBAL (conserva contexto continuo aunque haya cambiado el proveedor):\n${compactTextForBudget(
                sessionHistoryContext,
                Math.min(3_200, Math.max(1_200, Math.floor(totalReportBudgetChars * 0.35)))
              )}`
            : '';
          return `INSTRUCCIÓN ORIGINAL:\n${compactTextForBudget(input.instruction, instructionLimit)}${priorHistorySummary}${liveNotesSummary}${adaptationsSummary}${contradictionsSummary}${touchedSummary}\n\nRESULTADOS POR AGENTE (${completedOutputs.length}/${previousRoundExecutions.length} completados · catálogo total: ${allCatalogAgents.length}):\n${blocks.join('\n\n')}`;
        };

        const synthesisSystemPrompt =
          'Eres MINATO ORQUESTADOR CENTRAL en MINATO Beta. ' +
          (sessionHistoryContext
            ? 'REGLA DE CONTINUIDAD ENTRE PROVEEDORES: Considera el HISTORIAL PREVIO DE ESTA SESIÓN DE CHAT GLOBAL como contexto vivo y válido de la conversación aunque haya cambiado el proveedor o modelo entre turnos. '
            : '') +
          'Sintetiza los resultados reales producidos por todos los agentes participantes. ' +
          'Incluye obligatoriamente: 1) Síntesis ejecutiva unificada y solución final accionable; 2) Contradicciones, errores detectados por Auditor/herramientas o riesgos pendientes; 3) Transparencia total sobre qué agentes completaron, qué falló (si hubo fallos o recuperaciones) y qué archivos reales se crearon o modificaron. ' +
          'REGLA DE HONESTIDAD (Fase 14.3): nunca muestres contenido de archivos que no estén en ARCHIVOS MODIFICADOS/CREADOS EN WORKSPACE, nunca inventes credenciales ni tokens de ejemplo, y nunca afirmes «listo para producción» si algún agente quedó bloqueado o la validación falló. ' +
          (allowWorkspaceWrite
            ? 'Si ARCHIVOS MODIFICADOS/CREADOS EN WORKSPACE está vacío y hay código completo, incluye los bloques de código completos o un bloque ```minato-actions al final.'
            : 'IMPORTANTE: La escritura directa en workspace estuvo DESACTIVADA (solo lectura). NUNCA afirmes que los archivos fueron creados o escritos en el proyecto; indica claramente que el código quedó como propuesta lista para aplicar a Live Studio.');

        const synthesisPasses = [
          { reportBudget: 12_000, instructionLimit: 1_800 },
          { reportBudget: 5_200, instructionLimit: 900 },
        ];

        let lastSynthError = '';
        let synthesisSucceeded = false;
        const synthTask = chronometer.startTask({
          agentId: 'orchestrator',
          agentName: 'Orquestador Central',
          round: Math.max(1, run.rounds.length),
          stageId: 'delivery',
          name: 'Síntesis ejecutiva central',
          category: 'model',
        });
        let synthErrorRecId: string | undefined;

        for (let passIdx = 0; passIdx < synthesisPasses.length; passIdx++) {
          if (masterAbort.signal.aborted) break;
          const pass = synthesisPasses[passIdx];
          run.finalSynthesis = '';
          yield {
            event: 'synthesis_start',
            runId,
            provider: orchestratorTarget.provider,
            model: orchestratorTarget.model,
          };

          let streamedChunks = 0;
          try {
            const synthBudgeted = compactMessagesForBudget(
              [
                { role: 'system', content: synthesisSystemPrompt },
                {
                  role: 'user',
                  content: buildSynthesisPrompt(pass.reportBudget, pass.instructionLimit),
                },
              ],
              { providerName: orchestratorTarget.provider, modelId: orchestratorTarget.model },
              { level: passIdx > 0 || input.reducedContext ? 'compact' : 'normal' }
            );
            for await (const ev of this.executionBridge.askStreamManaged(
              synthBudgeted.messages,
              orchestratorTarget.provider,
              {
                modelOverride: orchestratorTarget.model,
                freeModeOnly,
                allowPaid,
                allowProviderFallback: true,
                signal: masterAbort.signal,
                scope: {
                  ownerUid,
                  projectId: verifiedProjectId || inputProjectId || existingSession?.projectId || 'global-chat',
                  sessionId,
                  runId,
                  executionId: runId,
                  taskId,
                  agentId: 'orchestrator',
                  agentName: 'Orquestador Central',
                  taskType: 'global_synthesis',
                  budgetMode: routingPlan.budgetMode,
                  requestId: `${runId}:synth:p${passIdx}`,
                },
              }
            )) {
              if (ev.event === 'start') {
                run.orchestratorProvider = ev.provider || run.orchestratorProvider;
                run.orchestratorModel = ev.model || run.orchestratorModel;
              } else if (ev.event === 'context_optimized') {
                yield {
                  event: 'context_optimized',
                  runId,
                  estimatedTokensBefore: ev.estimatedTokensBefore,
                  estimatedTokensAfter: ev.estimatedTokensAfter,
                  maxInputTokens: ev.maxInputTokens,
                  compactedComponents: ev.compactedComponents,
                  retryPass: ev.retryPass,
                };
              } else if (ev.event === 'chunk' && ev.delta) {
                streamedChunks += 1;
                run.finalSynthesis += ev.delta;
                run.orchestratorProvider = ev.provider || run.orchestratorProvider;
                run.orchestratorModel = ev.model || run.orchestratorModel;
                yield { event: 'synthesis_delta', runId, delta: ev.delta };
              } else if (ev.event === 'done') {
                if (ev.response) run.finalSynthesis = ev.response;
                run.orchestratorProvider = ev.provider || run.orchestratorProvider;
                run.orchestratorModel = ev.model || run.orchestratorModel;
                if (ev.usage) runUsageList.push(ev.usage);
              }
            }
            if (run.finalSynthesis.trim()) {
              synthesisSucceeded = true;
              if (synthErrorRecId) {
                const resolvedErr = chronometer.updateErrorResolution(
                  synthErrorRecId,
                  'RESUELTO',
                  passIdx + 1
                );
                if (resolvedErr) {
                  yield { event: 'error_resolved', runId, errorRecord: resolvedErr };
                }
              }
              if (run.rounds.length > 0) {
                run.rounds[run.rounds.length - 1].synthesis = run.finalSynthesis;
              }
              break;
            }
          } catch (synthErr: unknown) {
            lastSynthError =
              synthErr instanceof Error ? synthErr.message : String(synthErr);
            if (!synthErrorRecId && !masterAbort.signal.aborted) {
              const recErr = chronometer.recordError({
                agentId: 'orchestrator',
                agentName: 'Orquestador Central',
                relatedTask: 'Síntesis ejecutiva central',
                errorType: 'synthesis_error',
                originalMessage: lastSynthError,
                stageId: 'delivery',
                attempts: passIdx + 1,
              });
              synthErrorRecId = recErr.errorId;
              yield { event: 'error_recorded', runId, errorRecord: recErr };
            }
            if (
              streamedChunks > 0 ||
              masterAbort.signal.aborted ||
              (isManagedHaltedError(synthErr) &&
                (synthErr.haltedByBudget ||
                  synthErr.haltedByCancellation ||
                  synthErr.haltedByIdempotency ||
                  synthErr.nonRecoverable)) ||
              !isPayloadOrRateLimitError(lastSynthError)
            ) {
              break;
            }
          }
        }

        if (synthErrorRecId && !synthesisSucceeded) {
          const failedErr = chronometer.updateErrorResolution(
            synthErrorRecId,
            'FALLIDO',
            synthesisPasses.length
          );
          if (failedErr) {
            yield { event: 'error_resolved', runId, errorRecord: failedErr };
          }
        }
        chronometer.finishTask(
          synthTask.id,
          synthesisSucceeded ? 'completed' : 'failed',
          { detail: synthesisSucceeded ? 'Síntesis generada' : lastSynthError }
        );

        if (!synthesisSucceeded && !run.finalSynthesis.trim()) {
          // Fase 9: never a dry budget error — deliver a deterministic
          // closing summary of verified vs pending work.
          run.finalSynthesis = buildClosingReserveSummary({
            reason: lastSynthError || 'sin respuesta del sintetizador',
            verified: [
              ...completedOutputs.map((e) => `${e.agentName} completó su parte`),
              ...((run.touchedFiles || []).length
                ? [`archivos modificados: ${(run.touchedFiles || []).join(', ')}`]
                : []),
              ...(validationSummary
                ? [`validación automática ${validationSummary.ok ? 'aprobada' : 'con errores'}`]
                : []),
            ],
            pending: [
              ...previousRoundExecutions
                .filter((e) => e.status !== 'completed')
                .map((e) => `${e.agentName}: ${e.status}${e.error ? ` (${compactTextForBudget(e.error, 160)})` : ''}`),
              ...((run.pendingErrors || []).slice(0, 5)),
            ],
          });
        }
      } else if (masterAbort.signal.aborted) {
        run.finalSynthesis = 'Ejecución cancelada por el usuario.';
      } else {
        const budgetStopped = previousRoundExecutions.some((e) =>
          /reserva de cierre|presupuesto|budget/i.test(e.error || '')
        );
        run.finalSynthesis = budgetStopped
          ? buildClosingReserveSummary({
              reason: previousRoundExecutions.find((e) => e.error)?.error,
              verified: (run.touchedFiles || []).length
                ? [`archivos modificados: ${(run.touchedFiles || []).join(', ')}`]
                : [],
              pending: previousRoundExecutions.map(
                (e) => `${e.agentName}: ${e.status}${e.error ? ` (${compactTextForBudget(e.error, 160)})` : ''}`
              ),
            })
          : 'Ningún agente pudo completar la tarea en esta ejecución. Revisa el estado de conexión/API Key, las cuotas o el Modo Gratis en cada tarjeta.';
      }

      if (
        allowWorkspaceWrite &&
        !masterAbort.signal.aborted &&
        (run.touchedFiles?.length || 0) === 0 &&
        projectPath &&
        run.finalSynthesis.trim()
      ) {
        const synthActions = extractMinatoActions(run.finalSynthesis, true);
        if (synthActions && (synthActions.files.length > 0 || synthActions.folders.length > 0)) {
          const appliedSynth = await this.applyWorkspaceActionsForAgentLocked(
            {
              id: 'agent-developer',
              name: 'Orquestador Central',
              role: 'developer',
              specialty: 'Síntesis e implementación',
              providerName: run.orchestratorProvider,
              modelId: run.orchestratorModel,
              systemInstructions: '',
              allowedTools: ['workspace_read', 'diff_propose'],
              canWriteFiles: true,
              color: '#38bdf8',
              enabled: true,
              createdAt: run.createdAt,
              updatedAt: run.createdAt,
            },
            run.finalSynthesis,
            projectPath,
            true,
            { agentId: 'orchestrator', canWriteFiles: true },
            ownerUid,
            runPatchManager,
            `${runId}:synth`,
            {
              incrementalMode: false,
              instruction: input.instruction,
              runId,
              sessionId,
              executionId: runId,
              taskId,
              projectId: resolvedRunProjectId,
            }
          );
          if (appliedSynth.touched.length > 0) {
            for (const f of appliedSynth.touched) {
              if (!run.touchedFiles!.includes(f)) run.touchedFiles!.push(f);
              if (this.engineering && buildManifest) {
                try {
                  const content = this.workspace.readFile(f, projectPath, ownerUid);
                  buildManifest = this.engineering.incrementalBuilder.recordModuleResult(
                    buildManifest,
                    f,
                    content
                  ).manifest;
                } catch {
                  // ignore
                }
              }
            }
            if (!validationSummary && fs.existsSync(projectPath)) {
              const postSynthVal = await runWorkspaceValidationPass();
              validationSummary = postSynthVal.summary;
            }
          }
        }
      }

      if (runUsageList.length > 0) {
        run.usageTotals = UsageTracker.mergeBreakdowns(runUsageList);
        yield { event: 'usage_update', runId, usageTotals: run.usageTotals };
      }

      const anyFailed = previousRoundExecutions.some((e) => e.status === 'error');
      const validationFailed = Boolean(
        allowWorkspaceWrite &&
          ((validationSummary && !validationSummary.ok) ||
            (latestLayeredValidation && !latestLayeredValidation.canDeclareCompleted))
      );
      if (validationFailed && (!run.pendingErrors || run.pendingErrors.length === 0)) {
        run.pendingErrors = [
          ...(latestLayeredValidation?.blockingStages.map((s) => `Etapa bloqueante: ${s}`) || []),
          ...(validationSummary?.esbuildError ? [validationSummary.esbuildError] : []),
        ].slice(0, 10);
      }
      run.status = masterAbort.signal.aborted
        ? 'cancelled'
        : completedOutputs.length > 0 && !validationFailed
          ? 'completed'
          : 'error';
      run.finishedAt = new Date().toISOString();

      // Engineering Core: Consensus evaluation, Quality Gates VERIFY & Learning Candidate extraction
      if (this.engineering && previousRoundExecutions.length > 0) {
        const readToolSet = new Set([
          'workspace_read',
          'workspace_inspect',
          'workspace_list',
          'code_diagnostics',
          'code_graph',
          'doc_search',
          'research_hub',
          'web_fetch',
          'security_scan',
          'cross_module',
          'webgl',
          'dependency_preflight',
        ]);
        const execToolSet = new Set(['run_tests', 'tests', 'build_check', 'typecheck', 'lint']);
        const validationEntries: string[] = [];
        if (validationSummary) {
          if (validationSummary.typecheckExecuted) {
            validationEntries.push(`typecheck=${validationSummary.typecheckPassed ? 'PASS' : 'FAIL'}`);
          }
          if (validationSummary.testsExecuted) {
            validationEntries.push(`tests=${validationSummary.testsPassed ? 'PASS' : 'FAIL'}`);
          }
          if (validationSummary.buildExecuted) {
            validationEntries.push(`build=${validationSummary.buildPassed ? 'PASS' : 'FAIL'}`);
          }
          if (validationSummary.lintExecuted) {
            validationEntries.push(`lint=${validationSummary.lintPassed ? 'PASS' : 'FAIL'}`);
          }
          if (validationSummary.esbuildOk !== null && validationSummary.esbuildOk !== undefined) {
            validationEntries.push(`esbuild=${validationSummary.esbuildOk ? 'PASS' : 'FAIL'}`);
          }
        }
        const proposals: ConsensusProposalInput[] = previousRoundExecutions
          .filter((e) => e.status === 'completed' && e.output.trim())
          .map((e) => {
            const logs = e.toolLogs || [];
            const toolEv = logs
              .filter(
                (t) =>
                  readToolSet.has(t.tool) ||
                  (!allowWorkspaceWrite &&
                    t.tool === 'typecheck' &&
                    /Escaneo TypeScript|hallazgo\(s\)/i.test(t.summary || ''))
              )
              .map((t) => `${t.tool}: ${t.summary}`);
            const execEv = logs
              .filter((t) => execToolSet.has(t.tool))
              .map((t) => `${t.tool} (${t.status}): ${t.summary}`);
            const fileEv = (e.touchedFiles || []).map((f) => `Modificado en disco: ${f}`);
            const aiEv = [`AI_ANALYSIS (${e.providerName}/${e.modelId}, ${e.output.trim().length} chars)`];
            const inspectedFiles = Array.from(
              new Set([
                ...(localization?.hits.map((h) => h.path) || []),
                ...logs
                  .filter((t) => readToolSet.has(t.tool) && t.target && !t.target.includes(' '))
                  .map((t) => t.target!),
              ])
            );
            const classifications: Partial<Record<EvidenceClassificationKind, string[]>> = {
              AI_ANALYSIS: aiEv,
              ...(toolEv.length > 0 ? { TOOL_EVIDENCE: toolEv } : {}),
              ...(fileEv.length > 0 ? { FILE_MODIFICATION: fileEv } : {}),
              ...(execEv.length > 0 ? { EXECUTION_EVIDENCE: execEv } : {}),
              ...(validationEntries.length > 0 ? { VALIDATION_EVIDENCE: validationEntries } : {}),
            };
            const requiredTestsList = [
              ...(validationSummary?.testsExecuted ? ['tests'] : []),
              ...(validationSummary?.typecheckExecuted ? ['typecheck'] : []),
            ];
            return {
              agentId: e.agentId,
              agentName: e.agentName,
              role: e.role,
              providerName: e.providerName,
              modelId: e.modelId,
              diagnosis: compactTextForBudget(e.output, 260),
              rootCause: compactTextForBudget(e.output, 160),
              proposedActions:
                (e.touchedFiles?.length || 0) > 0
                  ? (e.touchedFiles || []).map((f) => `Editar ${f}`)
                  : inspectedFiles.length > 0 && !allowWorkspaceWrite
                    ? inspectedFiles.slice(0, 5).map((f) => `Analizar ${f}`)
                    : [],
              affectedFiles: e.touchedFiles || [],
              requiredTests: requiredTestsList,
              evidence: [...toolEv, ...execEv, ...fileEv, ...validationEntries],
              evidenceClassifications: classifications,
              readOnlyAnalysis: !allowWorkspaceWrite,
              aiAnalysisPresent: true,
              inspectedFiles,
              testVerified: validationSummary
                ? validationSummary.ok
                : logs.some((t) => execToolSet.has(t.tool) && t.status === 'ok')
                  ? true
                  : undefined,
              riskScore: e.role === 'auditor' && roundContradictionsCount(run) > 0 ? 6 : 2,
              confidence: 0.78,
            };
          });
        const structuredProposals: StructuredDebateProposal[] = proposals.map((p, idx) => ({
          ...p,
          id: `prop-${idx + 1}`,
          problem: input.instruction.slice(0, 180),
          solution: p.diagnosis,
          verificationTests: p.requiredTests,
        }));
        const debateDecision = this.engineering.consensus.evaluateStructuredDebate(
          structuredProposals,
          { runId, blueprint: runAuthority.getBlueprint() }
        );
        const consensus = debateDecision.evaluation;
        this.engineering.bus.publish({
          runId,
          ownerUid,
          taskId,
          round: Math.max(1, run.rounds.length),
          phase: 'REVIEW',
          fromAgentId: 'consensus-engine',
          fromAgentName: 'Consensus Engine',
          fromRole: 'orchestrator',
          toAgentId: 'all',
          type: 'decision',
          content: `${debateDecision.status}: ${debateDecision.decisionRationale}`,
          summary: `Consenso=${debateDecision.status} (${Math.round(consensus.agreementScore * 100)}%)`,
          evidence: Array.from(new Set([...consensus.contradictions, ...debateDecision.incompatibilities])),
        });

        if (run.engineering) {
          run.engineering.consensus = consensus;
          for (const ph of ['TEST', 'REVIEW', 'VERIFY', 'DOCUMENT'] as EngineeringPhase[]) {
            if (!run.engineering.phasesCompleted.includes(ph)) {
              run.engineering.phasesCompleted.push(ph);
            }
          }
          run.engineering.currentPhase = 'VERIFY';
          yield {
            event: 'phase_change',
            runId,
            phase: 'VERIFY',
          };

          if (projectPath && !masterAbort.signal.aborted) {
            const qgTask = chronometer.startTask({
              agentId: 'orchestrator',
              agentName: 'Orquestador Central',
              round: Math.max(1, run.rounds.length),
              stageId: 'delivery',
              name: 'Quality Gates finales',
              category: 'validation',
            });
            try {
              const tQg = performance.now();
              const qg = await this.engineering.qualityGates.runAll({
                workspace: this.workspace,
                projectPath,
                agents: selectedAgents,
                runSubprocessChecks: false,
                codeReviewNotes: previousRoundExecutions
                  .filter((e) => e.role === 'auditor' && e.output.trim())
                  .map((e) => compactTextForBudget(e.output, 200)),
              });
              run.engineering.qualityGateReportId = qg.id;
              this.engineering.capabilities.recordUsage(
                'quality_classification_gate',
                qg.overallStatus !== 'FAIL',
                Math.round(performance.now() - tQg)
              );
              usedCapabilityIds.add('quality_classification_gate');
              if (effectiveSkillEngine && skillRecords.length > 0) {
                recordOrchestratorSkillEvidence({
                  skillEngine: effectiveSkillEngine,
                  skillRecords,
                  toolId: 'cap:quality_classification_gate',
                  operation: 'validation:quality_gates',
                  detail: `Quality Gates: ${qg.overallStatus}`,
                  verified: qg.overallStatus !== 'FAIL',
                  errorReason: qg.overallStatus === 'FAIL' ? 'Quality Gate FAIL' : undefined,
                });
              }

              const depPreflight = inspectProjectDependencies(projectPath);
              const webglCheck = validateThreeJsProjectStatic(projectPath);
              const allProjectCodeFiles = this.workspace
                .listFiles('', projectPath, 240, ownerUid)
                .map((f) => f.path)
                .filter((p) => /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(p));
              const filesForCross = Array.from(
                new Set([...(run.touchedFiles || []), ...allProjectCodeFiles])
              );
              const fullInventory = fs.existsSync(projectPath)
                ? runProjectIntegrityInventory(projectPath)
                : null;
              const crossCheck =
                filesForCross.length > 0
                  ? verifyCrossModuleCompatibility(projectPath, filesForCross)
                  : { ok: true, checkedLinks: 0, issues: [] };
              if (!latestLayeredValidation && fs.existsSync(projectPath) && fullInventory) {
                latestLayeredValidation = runLayeredValidation({
                  projectPath,
                  inventory: fullInventory,
                });
              }

              if (webglCheck.checkedFiles > 0) {
                usedCapabilityIds.add('webgl_three_validator');
              }
              if (filesForCross.length > 0) {
                usedCapabilityIds.add('cross_module_verifier');
              }

              if (!validationSummary) {
                const wsFiles = this.workspace.listFiles('', projectPath, 160, ownerUid).map((f) => f.path);
                const previewCheck = await validatePreviewBundleInWorkspace(this.workspace, projectPath);
                validationSummary = {
                  ok:
                    crossCheck.ok &&
                    webglCheck.ok &&
                    !depPreflight.requiresInstallApproval &&
                    previewCheck.esbuildBundleOk !== false,
                  dependencyStatus: depPreflight.requiresInstallApproval
                    ? 'missing_packages'
                    : depPreflight.esmFallbackPackages.length > 0
                      ? 'esm_ready'
                      : 'ok',
                  missingPackages: depPreflight.missingPackages,
                  crossModuleOk: crossCheck.ok,
                  crossModuleIssues: crossCheck.issues.length,
                  webglOk: webglCheck.ok,
                  webglCheckedFiles: webglCheck.checkedFiles,
                  testsExecuted: false,
                  testsPassed: null,
                  typecheckExecuted: false,
                  typecheckPassed: null,
                  buildExecuted: false,
                  buildPassed: null,
                  esbuildOk: previewCheck.esbuildBundleOk,
                  esbuildError: previewCheck.esbuildBundleError,
                  previewEntry: previewCheck.runtime.previewEntry || undefined,
                  projectPath,
                  repairAttempts,
                  liveStudioReady:
                    crossCheck.ok &&
                    webglCheck.ok &&
                    previewCheck.esbuildBundleOk !== false &&
                    (previewCheck.runtime.hasIndexHtml ||
                      wsFiles.some((p) => /\.html?$/i.test(p) || p === 'package.json')),
                };
              }

              if (!crossCheck.ok || !webglCheck.ok || depPreflight.requiresInstallApproval) {
                const extraWarnings = [
                  ...crossCheck.issues.slice(0, 4).map((i) => `- [Import cruzado] ${i.fromFile}: ${i.reason}`),
                  ...webglCheck.findings.filter((f) => f.severity === 'error').map((f) => `- [WebGL] ${f.file}: ${f.message}`),
                  ...(depPreflight.requiresInstallApproval
                    ? [`- [Dependencias] Faltan paquetes: ${depPreflight.missingPackages.join(', ')}`]
                    : []),
                ];
                if (extraWarnings.length > 0 && run.finalSynthesis) {
                  run.finalSynthesis += `\n\n### Verificación técnica cruzada\n${extraWarnings.join('\n')}`;
                }
              }

              if ((run.touchedFiles?.length || 0) > 0) {
                this.workspace.emitActivity({
                  type: 'preview',
                  agentId: 'orchestrator',
                  agentName: 'Chat Global',
                  status: validationSummary.ok ? 'ok' : 'warning',
                  message: `Validación final (${run.touchedFiles!.length} archivo(s)): cross-module=${validationSummary.crossModuleOk ? 'OK' : 'ERR'}, WebGL=${validationSummary.webglOk ? 'OK' : 'ERR'}, reparaciones=${repairAttempts}.`,
                }, ownerUid);
              }

              chronometer.finishTask(qgTask.id, 'completed');
            } catch (qgErr: unknown) {
              const qgMsg = qgErr instanceof Error ? qgErr.message : String(qgErr);
              chronometer.finishTask(qgTask.id, 'failed', { detail: qgMsg.slice(0, 200) });
              if (validationSummary) {
                validationSummary.ok = false;
              }
              this.workspace.emitActivity({
                type: 'preview',
                agentId: 'orchestrator',
                agentName: 'Chat Global',
                status: 'warning',
                message: `Excepción en verificación de calidad final: ${qgMsg.slice(0, 220)}`,
              }, ownerUid);
            }
          }

          run.engineering.usedCapabilityIds = Array.from(usedCapabilityIds);
          if (buildManifest && buildManifest.modules.length > 0) {
            run.engineering.buildManifestSummary = {
              id: buildManifest.id,
              status: buildManifest.status,
              totalModules: buildManifest.modules.length,
              verifiedCount: buildManifest.verifiedCount,
              incompleteCount: buildManifest.incompleteCount,
              failedCount: buildManifest.failedCount,
              totalLines: buildManifest.totalLines,
              modules: buildManifest.modules.map((m) => ({
                path: m.path,
                status: m.status,
                lineCount: m.lineCount,
                issues: m.issues,
              })),
            };
          }
          if (validationSummary) {
            // Fase 40: veredictos por paso visibles junto a la validación
            // existente, sin cambiar guardas ni certificación: solo
            // «passed» cuenta como verificado.
            run.engineering.validationSummary = {
              ...validationSummary,
              stepVerdicts: deriveValidationStepVerdicts(validationSummary),
            };
          }

          // Execute the 14-stage CoordinatedEngineeringPipeline trace when the intent activates engineering
          if (intent.activatesEngineeringPipeline || intent.requiresApproval) {
            const hasProtectedBlock =
              intent.requiresApproval ||
              previousRoundExecutions.some((e) =>
                (e.toolLogs || []).some((t) => t.tool === 'protected_path_guard' && t.status === 'blocked')
              );
            const patchConflicts = runPatchManager.getConflicts();
            const isCodeWriteRun = allowWorkspaceWrite && Boolean(projectPath) && (run.touchedFiles?.length || 0) > 0;
            const isCodeDeliveryIntent =
              allowWorkspaceWrite &&
              ['programming', 'app_creation', 'project_modification', 'debugging'].includes(
                String(intent.kind || '').toLowerCase()
              );
            const trace = await this.engineering.coordinatorPipeline.run({
              runId,
              projectPath: projectPath || process.cwd(),
              ownerUid,
              goal: input.instruction,
              authority: runAuthority,
              proposals: structuredProposals,
              layeredValidation: latestLayeredValidation,
              tasks: previousRoundExecutions.map((e) => {
                const isCodeImplAgent =
                  allowWorkspaceWrite &&
                  ['developer', 'backend_developer', 'frontend_developer', 'api_developer', 'fullstack_developer', 'integration_specialist', 'build_fixer'].includes(
                    String(e.specializedRole || e.role || '').toLowerCase()
                  );
                const mustDeliverArtifacts = Boolean(
                  isCodeImplAgent &&
                  (isCodeWriteRun
                    ? (e.touchedFiles?.length || 0) > 0
                    : isCodeDeliveryIntent && !intent.requiresApproval)
                );
                return {
                  taskId: `${runId}:${e.agentId}:r${Math.max(1, run.rounds.length)}`,
                  agentId: e.agentId,
                  agentRole: e.specializedRole || e.role,
                  authorizedPaths: e.touchedFiles || [],
                  expectsCodeArtifacts: mustDeliverArtifacts,
                  agentReportedComplete: e.status === 'completed',
                  deliveredFiles: e.touchedFiles || [],
                  rootPath: projectPath || process.cwd(),
                };
              }),
              // Already written safely via runPatchManager during agent waves; validate full disk inventory & conflicts
              stagedPatches: [],
              patchManager: runPatchManager,
              buildCheck: () => {
                if (!validationSummary) {
                  return {
                    ok: !isCodeWriteRun,
                    summary: isCodeWriteRun
                      ? 'Validación de build NOT_RUN: no se puede aprobar la entrega sin verificación.'
                      : 'Solo lectura: build no requerido.',
                    errors: isCodeWriteRun ? ['Validación de build no ejecutada.'] : [],
                  };
                }
                const hasBuildFailure =
                  validationSummary.buildPassed === false ||
                  validationSummary.typecheckPassed === false ||
                  validationSummary.esbuildOk === false ||
                  validationSummary.crossModuleOk === false ||
                  validationSummary.webglOk === false ||
                  validationSummary.ok === false;
                const layeredBuildBlocking = Boolean(
                  latestLayeredValidation?.blockingStages.some((s) =>
                    ['E_TYPESCRIPT', 'F_BUILD', 'J_LIVE_PREVIEW'].includes(s)
                  )
                );
                if (hasBuildFailure || layeredBuildBlocking) {
                  return {
                    ok: false,
                    summary: 'Se detectaron errores reales de compilación, typecheck, módulos cruzados, WebGL o bundle (o una etapa requerida quedó NOT_RUN).',
                    errors: [validationSummary.esbuildError || 'Error o etapa requerida de build/typecheck pendiente.'],
                  };
                }
                const allBuildChecksNotRun =
                  validationSummary.buildPassed === null &&
                  validationSummary.esbuildOk === null &&
                  validationSummary.typecheckPassed === null;
                if (
                  isCodeWriteRun &&
                  allBuildChecksNotRun &&
                  !validationSummary.testsExecuted &&
                  !latestLayeredValidation?.canDeclareCompleted
                ) {
                  return {
                    ok: false,
                    summary: 'Build/Typecheck/LiveStudio NOT_RUN sin evidencia de verificación.',
                    errors: ['No se ejecutó ninguna verificación de compilación o prueba sobre los archivos generados.'],
                  };
                }
                return {
                  ok: true,
                  summary: allBuildChecksNotRun
                    ? 'Sin script de build, tsconfig ni bundle navegador configurado (NOT_RUN honesto).'
                    : 'Build/Typecheck/LiveStudio sin errores detectados.',
                  errors: [],
                };
              },
              testCheck: () => {
                if (!validationSummary) {
                  return {
                    ok: !isCodeWriteRun,
                    summary: isCodeWriteRun
                      ? 'Tests NOT_RUN: no se puede aprobar la entrega.'
                      : 'Solo lectura: tests no requeridos.',
                    errors: isCodeWriteRun ? ['Pruebas no ejecutadas.'] : [],
                  };
                }
                if (validationSummary.testsPassed === false) {
                  return {
                    ok: false,
                    summary: 'Al menos una prueba automatizada falló.',
                    errors: ['Fallo detectado en pruebas automatizadas.'],
                  };
                }
                if (isCodeWriteRun && latestLayeredValidation?.notRunStages.includes('G_UNIT_TESTS') && latestLayeredValidation.overallStatus === 'INCOMPLETE') {
                  return {
                    ok: false,
                    summary: 'Suite de pruebas declarada en package.json pero NOT_RUN.',
                    errors: ['Pruebas requeridas no ejecutadas.'],
                  };
                }
                return {
                  ok: true,
                  summary: validationSummary.testsExecuted
                    ? 'Pruebas automatizadas aprobadas.'
                    : 'Sin suite de pruebas configurada en este workspace (NOT_RUN).',
                  errors: [],
                };
              },
              securityCheck: () => {
                const blockedValidRun =
                  intent.requiresApproval || (hasProtectedBlock && !isCodeWriteRun);
                return {
                  ok: !blockedValidRun,
                  summary: intent.requiresApproval
                    ? intent.approvalReason || 'Operación protegida bloqueada esperando autorización explícita.'
                    : hasProtectedBlock && !isCodeWriteRun
                      ? 'La operación solicitó únicamente escritura sobre rutas protegidas bloqueadas.'
                      : hasProtectedBlock
                        ? 'Política de rutas protegidas aplicada: se bloquearon escrituras no autorizadas y los cambios válidos se aplicaron de forma segura.'
                        : 'Política de rutas protegidas respetada (sin modificaciones sensibles).',
                  errors: blockedValidRun
                    ? [
                        intent.approvalReason ||
                          'Ruta protegida bloqueada por política de seguridad.',
                      ]
                    : [],
                };
              },
              independentValidationCheck: () => {
                const ok =
                  patchConflicts.length === 0 &&
                  (!latestLayeredValidation || latestLayeredValidation.canDeclareCompleted) &&
                  (!validationSummary ||
                    (validationSummary.crossModuleOk && validationSummary.webglOk && validationSummary.ok));
                return {
                  ok,
                  summary: ok
                    ? 'Validación cruzada completada sin conflictos ni imports rotos.'
                    : `Validación bloqueada: ${patchConflicts.length} conflicto(s) o error(es) de integridad.`,
                  errors: ok
                    ? []
                    : [
                        ...patchConflicts.map((c) => c.reason),
                        ...(validationSummary && !validationSummary.crossModuleOk
                          ? [`${validationSummary.crossModuleIssues} problema(s) de imports cruzados o integridad.`]
                          : []),
                        ...(latestLayeredValidation && !latestLayeredValidation.canDeclareCompleted
                          ? [latestLayeredValidation.summary]
                          : []),
                      ],
                };
              },
            });

            const compactTrace = compactTraceForRun(trace);
            // Fase 14: los bloqueos de propiedad son conflictos reales de
            // la corrida y deben verse en la traza coordinada.
            for (const block of structuredPlan?.sharedPlan?.ownershipBlocks || []) {
              const label = `${block.path}: ${block.reason}`;
              if (!compactTrace.conflicts.includes(label)) compactTrace.conflicts.push(label);
            }
            run.engineering.coordinatedTrace = compactTrace;
            run.engineering.lifecycleStates = { ...compactTrace.lifecycleStates };
            run.engineering.blueprintVersion = compactTrace.blueprintVersion;
            yield {
              event: 'pipeline_trace',
              runId,
              trace: compactTrace,
            };

            // Honest status propagation: NEVER mark a write-enabled engineering run as completed
            // if critical integration, dependency, import, build, test, security, or layered validation failed!
            const realStageFailures = compactTrace.stages.filter(
              (s) =>
                (s.status === 'FAILED' || s.status === 'BLOCKED') &&
                [
                  'IMPLEMENTATION',
                  'INTEGRATION',
                  'BUILD',
                  'TEST',
                  'SECURITY_REVIEW',
                  'INDEPENDENT_VALIDATION',
                ].includes(s.stage)
            );
            const debateOnlyBlock =
              trace.finalStatus === 'BLOCKED' &&
              realStageFailures.length === 0 &&
              compactTrace.stages.some((s) => s.stage === 'DEBATE' && s.status === 'BLOCKED') &&
              validationSummary?.ok === true &&
              (!latestLayeredValidation || latestLayeredValidation.canDeclareCompleted);
            const hasRealEngineeringBlock =
              validationSummary?.ok === false ||
              Boolean(latestLayeredValidation && !latestLayeredValidation.canDeclareCompleted) ||
              realStageFailures.length > 0 ||
              (trace.finalStatus !== 'DELIVERY_APPROVED' && !debateOnlyBlock);
            if (
              (isCodeWriteRun && hasRealEngineeringBlock) ||
              (allowWorkspaceWrite && validationSummary?.ok === false)
            ) {
              if (!masterAbort.signal.aborted) {
                run.status = 'error';
              }
              const blockNotice = `\n\n> **Entrega bloqueada (${trace.finalStatus}):** ${trace.finalReason}`;
              run.finalSynthesis = run.finalSynthesis
                ? `${run.finalSynthesis}${blockNotice}`
                : blockNotice.trim();
            }
            if (intent.requiresApproval) {
              run.engineering.approvalState = 'pending';
              if (run.finalSynthesis) {
                run.finalSynthesis += `\n\n> **Autorización requerida:** ${intent.approvalReason}`;
              } else {
                run.finalSynthesis = `> **Autorización requerida:** ${intent.approvalReason}`;
              }
            }
          }

          if (run.status === 'completed' && completedOutputs.length > 0) {
            for (const ph of ['LEARN', 'IMPROVE'] as EngineeringPhase[]) {
              if (!run.engineering.phasesCompleted.includes(ph)) {
                run.engineering.phasesCompleted.push(ph);
              }
            }
            const candidate = this.engineering.learning.recordCandidate({
              title: `Patrón de ejecución: ${input.instruction.slice(0, 60)}`,
              pattern: compactTextForBudget(run.finalSynthesis || input.instruction, 240),
              trigger: input.instruction.split(/\s+/).slice(0, 5).join(' '),
              context: `Proyecto ${projectPath || 'global'} · Consenso: ${consensus.status}`,
              recommendedAction:
                consensus.agreedActions[0] ||
                'Validar cambios multi-agente con Quality Gates antes de aprobar.',
              evidence: [
                `run:${runId}`,
                `consensus:${consensus.status}`,
                ...(run.touchedFiles || []).slice(0, 4),
              ],
              confidence: consensus.agreementScore || 0.6,
              origin: 'orchestrator',
              ownerUid,
              scope: ownerUid && ownerUid !== 'system' ? 'private' : 'shared',
              projectPath,
              repoScope: repoScopeForProject(projectPath),
              provenance: {
                source: `run:${runId}`,
                sourceKind: 'run',
                author: 'orchestrator',
                runId,
              },
            });
            run.engineering.extractedLearningIds = [candidate.id];
            run.engineering.learningCandidatesExtracted = 1;
          }
        }
      }

      let finalizedSkillsForCert: SkillExecutionRecord[] = skillRecords;
      if (effectiveSkillEngine && skillRecords.length > 0) {
        const finalizedSkills = effectiveSkillEngine.finalizeSkills(ownerUid, skillRecords, {
          executed: run.rounds.length > 0,
          failed: run.status === 'error',
          errorReason: run.status === 'error' ? run.finalSynthesis?.slice(0, 200) : undefined,
        });
        finalizedSkillsForCert = finalizedSkills;
        if (run.engineering) {
          run.engineering.skillExecutions = summarizeSkillExecutionsForRun(finalizedSkills);
          run.engineering.appliedSkillIds = finalizedSkills
            .filter((s) => s.state !== 'BLOCKED')
            .map((s) => s.skillId);
        }
      }

      // Fase 14.1: ningún archivo preexistente puede desaparecer sin
      // borrado explícito aprobado. Si desapareció (rollback, merge,
      // limpieza), se restaura desde el inventario de inicio, se registra
      // y la entrega queda bloqueada, nunca certificada en silencio.
      const fase141MissingRestored: string[] = [];
      // Borrados explícitos de cualquier agente/reparación (logs delete_file
      // ok) cuentan como aprobados; el resto de desapariciones, no.
      for (const exec of previousRoundExecutions) {
        for (const log of exec.toolLogs || []) {
          if (log.tool === 'delete_file' && log.status === 'ok' && log.target) {
            deletedFilesInRun.add(log.target);
          }
        }
      }
      if (allowWorkspaceWrite && projectPath && runStartInventory.files.size > 0) {
        const guard = verifyAndRestoreMissingFiles({
          root: projectPath,
          inventory: runStartInventory,
          approvedDeletes: deletedFilesInRun,
          restore: (rel, content) => {
            const abs = path.resolve(projectPath, ...rel.split('/'));
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            const tmp = `${abs}.minato-restore-${crypto.randomUUID().slice(0, 8)}`;
            fs.writeFileSync(tmp, content, 'utf-8');
            fs.renameSync(tmp, abs);
          },
        });
        if (guard.missing.length > 0) {
          fase141MissingRestored.push(...guard.missing);
          run.recoveryLog!.push({
            id: `rec-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: 'run-file-guard',
            agentName: 'Guardián de corrida',
            fromProvider: '',
            fromModel: '',
            toProvider: '',
            toModel: '',
            errorCategory: 'unknown',
            reason: `Archivos desaparecidos sin borrado aprobado: ${guard.missing.join(', ')}. Restaurados desde el inventario de inicio: ${guard.restored.join(', ') || 'ninguno'}.`,
            attempt: 1,
          });
          if (guard.restored.length > 0) {
            run.touchedFiles = Array.from(
              new Set([...(run.touchedFiles || []), ...guard.restored])
            );
          }
        }
      }

      // M-007 Bloque 3: Real execution certification via ExecutionVerifier (M-002) & pipelineSemantics (M-003)
      const selectedToolsByAgent: Record<string, string[]> = {};
      for (const [aid, rb] of Object.entries(routeBindings)) {
        if (rb.routeToolId) selectedToolsByAgent[aid] = [rb.routeToolId];
      }
      const certResult = this.certificationBridge.certifyRun({
        ownerUid,
        projectId: resolvedRunProjectId,
        projectPath: projectPath || undefined,
        canonicalProjectRoot: projectPath || undefined,
        sessionId,
        runId,
        executionId: runId,
        instruction: input.instruction,
        allowWorkspaceWrite,
        cancelled: Boolean(ctrl.userCancelledRun || masterAbort.signal.aborted),
        executions: previousRoundExecutions,
        touchedFiles: run.touchedFiles || [],
        deletedFiles: Array.from(deletedFilesInRun),
        preWriteSnapshots: runPreWriteSnapshots,
        selectedToolsByAgent,
        dependencyMap,
        criticalDependencyMap,
        teamAdaptations: run.teamAdaptations,
        recoveryLog: run.recoveryLog,
        validationSummary,
        layeredValidation: latestLayeredValidation,
        skillRecords: finalizedSkillsForCert,
        budgetManager: this.getAutonomousControls().budgetManager,
        requireExecutionForSuccess: allowWorkspaceWrite,
        orchestratorCapabilitiesUsed: Array.from(usedCapabilityIds),
      });

      // Fase 14: síntesis honesta arriba y nada CERTIFIED con escrituras
      // bloqueadas o validación fallida/pendiente.
      // Fase 18.1: un archivo bloqueado que la ronda final (o el dueño)
      // terminó escribiendo ya no es pendiente ni bloquea la entrega.
      const pendingOwnershipWork = collectPendingOwnershipWork({
        plan: sharedPlan,
        touchedFiles: run.touchedFiles || [],
      });
      sharedPlan.pendingOwnershipPaths = pendingOwnershipWork.map((w) => w.path);
      const resolvedOwnershipPaths = new Set(
        sharedPlan.ownershipBlocks
          .map((b) => b.path)
          .filter((p) => !sharedPlan.pendingOwnershipPaths!.includes(p))
      );
      const fase14BlockedWrites = Array.from(
        new Set([
          ...previousRoundExecutions.flatMap((e) =>
            (e.toolLogs || [])
              .filter((l) => l.status === 'blocked' && l.target)
              .map((l) => l.target as string)
          ),
          ...pendingOwnershipWork.map((w) => w.path),
          ...fase141MissingRestored,
        ])
      ).filter((p) => !resolvedOwnershipPaths.has(p));
      const fase14Validation = {
        ran: Boolean(validationSummary),
        ok: validationSummary ? validationSummary.ok : null,
        pending: Boolean(
          allowWorkspaceWrite &&
            (run.touchedFiles?.length || 0) > 0 &&
            !validationSummary
        ),
      };
      if (
        certResult.certification.verdict === 'CERTIFIED' &&
        !canCertifyDelivery({ blockedWrites: fase14BlockedWrites, validation: fase14Validation })
      ) {
        certResult.certification.verdict =
          fase14BlockedWrites.length > 0 ? 'BLOCKED' : 'PENDING_VALIDATION';
        certResult.certification.reasons = [
          ...(certResult.certification.reasons || []),
          fase14BlockedWrites.length > 0
            ? `Fase 14: escrituras bloqueadas (${fase14BlockedWrites.join(', ')}); no se certifica.`
            : 'Fase 14: validación pendiente/fallida; no se certifica.',
        ];
        // El veredicto se degrada (nada CERTIFIED con bloqueos); el estado
        // de la corrida lo sigue decidiendo la certificación existente,
        // porque un bloqueo correcto (ruta protegida) no invalida el resto.
      }
      // Fase 37: hallazgo crítico sin reparar + re-auditoría limpia de
      // lo afectado no certifica, aunque el resto salga verde.
      const fase37Findings =
        qualityFindings.length > 0
          ? qualityFindings
          : detectCriticalQualityFindings(previousRoundExecutions);
      const fase37RepairedPaths = (qualityRepairPlan?.affectedPaths || []).filter(
        (path) =>
          (sharedPlan.touchedFileSeq?.[path] ?? -1) >
          (touchedSeqBeforeQualityRepair[path] ?? -1)
      );
      const fase37Gate = qualityGateVerdict({
        findings: fase37Findings,
        repairedPaths: fase37RepairedPaths,
        reauditExecutions,
      });
      if (
        certResult.certification.verdict === 'CERTIFIED' &&
        !fase37Gate.canCertify
      ) {
        certResult.certification.verdict = 'BLOCKED';
        certResult.certification.reasons = [
          ...(certResult.certification.reasons || []),
          ...fase37Gate.reasons,
        ];
      }
      const fase54FailedAgents = previousRoundExecutions
        .filter((e) => e.status !== 'completed' || e.completionBlockReason)
        .map(
          (e) =>
            `${e.agentName}: estado ${e.status}${e.completionBlockReason ? ` — ${e.completionBlockReason}` : ''}`
        );
      const honestHeader = buildHonestSynthesisHeader({
        blockedWrites: fase14BlockedWrites,
        validation: fase14Validation,
        certified: certResult.certification.verdict === 'CERTIFIED',
        failedAgents: fase54FailedAgents,
        certificationVerdict: certResult.certification.verdict,
        qualityGateReasons: fase37Gate.canCertify ? [] : fase37Gate.reasons,
        verifiedFacts: [
          ...(run.touchedFiles?.length
            ? [`Archivos escritos en workspace: ${run.touchedFiles.join(', ')}`]
            : []),
          ...previousRoundExecutions.flatMap((e) => e.completionEvidence || []),
        ].slice(0, 12),
        // Fase 54: los agentes caídos son problemas verificados, no
        // «afirmaciones»; las afirmaciones quedan separadas de los hechos.
        agentClaims: [],
      });
      // Fase 14.3: la síntesis no puede mostrar archivos no escritos ni
      // tokens de ejemplo; lo retirado queda registrado en la nota final.
      if (run.finalSynthesis) {
        const sanitized = sanitizeSynthesis({
          text: run.finalSynthesis,
          writtenFiles: run.touchedFiles || [],
          deliveryBlocked:
            fase14BlockedWrites.length > 0 ||
            fase54FailedAgents.length > 0 ||
            certResult.certification.verdict === 'BLOCKED' ||
            certResult.certification.verdict === 'PENDING_VALIDATION' ||
            !fase37Gate.canCertify ||
            (fase14Validation.ran && fase14Validation.ok === false) ||
            Boolean(fase14Validation.pending),
        });
        run.finalSynthesis = sanitized.text;
      }
      // Fase 17: checklist determinista de entrega (no la narra un modelo).
      sharedPlan.deliveryChecklist = buildDeliveryChecklist({
        tasks: sharedPlan.tasks.map((t) => ({
          agentId: t.agentId,
          agentName: t.agentName,
          status: t.status,
          evidence: t.evidence,
        })),
        // Fase 18.1: cuentan los bloqueos que siguen pendientes, no los
        // que el dueño o la ronda final ya resolvieron escribiendo.
        ownershipBlocks: pendingOwnershipWork.length,
        planIssues: (sharedPlan.planReviewIssues || []).map((i) => ({
          kind: i.kind as never,
          detail: i.detail,
          agentIds: i.agentIds,
          path: i.path,
        })),
        touchedFiles: run.touchedFiles || [],
        validationOk: fase14Validation.ok,
        qualityGate: {
          ok: fase37Gate.canCertify,
          detail:
            fase37Findings.length === 0
              ? 'Sin hallazgos críticos de calidad/seguridad.'
              : fase37Gate.canCertify
                ? 'Hallazgo crítico reparado y re-auditado limpio en lo afectado.'
                : fase37Gate.reasons.join(' '),
        },
      });
      const checklistText =
        '\n\nCHECKLIST DE ENTREGA (Fase 17, determinista):\n' +
        sharedPlan.deliveryChecklist
          .map((i) => `- ${i.ok ? '✅' : '⛔'} ${i.label}: ${i.detail}`)
          .join('\n');
      if (!run.finalSynthesis) run.finalSynthesis = honestHeader;
      if (run.finalSynthesis && !run.finalSynthesis.includes('CHECKLIST DE ENTREGA')) {
        run.finalSynthesis = `${run.finalSynthesis}${checklistText}`;
      }
      if (run.finalSynthesis && !run.finalSynthesis.startsWith(honestHeader.slice(0, 40))) {
        run.finalSynthesis = `${honestHeader}\n\n---\n\n${run.finalSynthesis}`;
        if (run.rounds.length > 0) {
          run.rounds[run.rounds.length - 1].synthesis = run.finalSynthesis;
        }
      }

      if (run.engineering) {
        run.engineering.executionTaskId = certResult.taskRecord.id;
        run.engineering.receiptHash = certResult.receipt.receiptHash;
        run.engineering.executionReceipt = certResult.receipt;
        run.engineering.certification = certResult.certification;
        run.engineering.unifiedPipelineState = certResult.certification.unifiedState;
      }

      if (masterAbort.signal.aborted || ctrl.userCancelledRun) {
        run.status = 'cancelled';
      } else if (certResult.recommendedRunStatus === 'error' || run.status === 'error') {
        run.status = 'error';
        if (
          certResult.certification.reasons.length > 0 &&
          (!run.pendingErrors || run.pendingErrors.length === 0)
        ) {
          run.pendingErrors = certResult.certification.reasons.slice(0, 10);
        }
      }

      yield {
        event: 'execution_certified',
        runId,
        certification: certResult.certification,
        receipt: certResult.receipt,
        pipelineState: certResult.certification.unifiedState,
      };

      const finalTelemetry = chronometer.finishRun(run.status);
      run.telemetry = finalTelemetry;
      run.durationMs = finalTelemetry.project.durationMs;
      this.chronometryStore.saveSnapshot(finalTelemetry);
      yield { event: 'telemetry_update', runId, telemetry: finalTelemetry };

      this.studioStore.saveGlobalSessionRun(sessionId, run, ownerUid);
      this.studioStore.upsertTask({
        ...taskRecord,
        status:
          run.status === 'cancelled'
            ? 'cancelled'
            : run.status === 'error'
              ? 'failed'
              : 'completed',
        progress: 100,
        finishedAt: run.finishedAt,
        durationMs: finalTelemetry.project.durationMs,
        resultSummary: `${anyFailed ? '[Parcial] ' : ''}${run.finalSynthesis.slice(0, 220)}`,
        // Fase 23: parcial declarado en meta, sin insignia verde plena.
        meta: { ...(taskRecord.meta || {}), partial: anyFailed },
      });

      if (run.status === 'completed' && run.finalSynthesis.trim()) {
        this.studioStore.addMemory({
          ownerUid,
          scope: 'task_history',
          scopeId: projectPath || 'global',
          title: `Chat Global (${coordinationMode}): ${input.instruction.slice(0, 65)}`,
          content: run.finalSynthesis.slice(0, 1200),
          tags: ['chat-global', input.mode, coordinationMode],
          pinned: false,
        });
      }

      if (this.continuity) {
        const lastRoundExecs = run.rounds[run.rounds.length - 1]?.executions || [];
        const completedIds = lastRoundExecs
          .filter((e) => e.status === 'completed')
          .map((e) => e.agentId);
        const failedIds = lastRoundExecs
          .filter((e) => e.status !== 'completed')
          .map((e) => e.agentId);
        const wasInterruptedByProvider = Boolean(run.interruption?.interrupted) && run.status !== 'completed';
        const cpStatus: TaskCheckpointRecord['status'] = ctrl.userCancelledRun
          ? 'user_cancelled'
          : run.status === 'cancelled' || wasInterruptedByProvider
            ? 'interrupted'
            : run.status === 'error'
              ? 'failed'
              : 'completed';
        const finalCp = this.continuity.saveCheckpoint({
          ownerUid,
          projectId: resolvedRunProjectId,
          canonicalProjectRoot: projectPath || undefined,
          taskId,
          run,
          currentRound: Math.max(1, run.rounds.length),
          projectPath,
          status: cpStatus,
          completedAgentIds: completedIds,
          failedAgentIds: failedIds,
          cancelledByUser: ctrl.userCancelledRun,
          interruptionReason: run.interruption?.reason,
          missingRequirements: run.interruption
            ? {
                capabilities: run.interruption.missingCapabilities,
                providers: run.interruption.unavailableProviders,
                reason: run.interruption.reason,
              }
            : undefined,
          completedFiles: buildCompletedFiles(),
            appliedFileHashes: buildAppliedFileHashes(),
          pendingAgentIds: failedIds,
          resumedFromCheckpointId: input.resumedFromCheckpointId,
          resumeCount: input.resumeCount,
        });
        yield {
          event: 'checkpoint_saved',
          runId,
          checkpointId: finalCp.id,
          currentRound: finalCp.currentRound,
          status: finalCp.status,
        };
      }

      if (this.supervisor) {
        this.supervisor.logInfo({
          agentName: 'Orquestador Central',
          providerName: run.orchestratorProvider,
          modelId: run.orchestratorModel,
          operation: 'global_chat_run_finished',
          componentOrFile: `session:${sessionId}`,
          message: `Ejecución ${runId} finalizada con estado "${run.status}". ${completedOutputs.length} agente(s) completado(s). Duración real: ${finalTelemetry.project.durationMs} ms (paralelismo ${finalTelemetry.project.parallelismFactor}x).`,
          durationMs: finalTelemetry.project.durationMs,
          runId,
          taskId,
          sessionId,
        });
      }

      const runRecoveryCount = run.recoveryLog?.length || 0;
      const runFirstRec = run.recoveryLog?.[0];
      this.executionHistory?.record({
        id: orchExecId,
        ownerUid,
        source: 'global_chat',
        runId,
        sessionId,
        taskId,
        agentId: 'orchestrator',
        agentName: 'Orquestador Central',
        operation: 'global_chat_run',
        stage: 'synthesis_completed',
        projectPath: projectPath || undefined,
        componentOrFile: run.touchedFiles?.[0] || `session:${sessionId}`,
        providerName: run.orchestratorProvider,
        modelId: run.orchestratorModel,
        status:
          run.status === 'cancelled'
            ? 'cancelled'
            : run.status === 'error'
              ? 'failed'
              : runRecoveryCount > 0 || anyFailed
                ? 'recovered'
                : 'success',
        recovered: run.status === 'completed' && (runRecoveryCount > 0 || anyFailed),
        durationMs: finalTelemetry.project.durationMs,
        retries: runRecoveryCount,
        providerSwitches: (run.recoveryLog || []).map((r) => ({
          timestamp: r.timestamp,
          fromProvider: r.fromProvider,
          fromModel: r.fromModel,
          toProvider: r.toProvider,
          toModel: r.toModel,
          reason: r.reason,
          errorCategory: r.errorCategory,
        })),
        originalError: runFirstRec?.reason,
        originalErrorCategory: runFirstRec?.errorCategory,
        finalError:
          run.status === 'error' || run.status === 'cancelled'
            ? run.finalSynthesis?.slice(0, 500)
            : undefined,
      });

      // Record real execution summary into Unified Operational Memory (strictly scoped by ownerUid)
      try {
        const executedAgents = Array.from(
          new Set(
            run.rounds.flatMap((rd) => rd.executions.map((ex) => ex.agentId))
          )
        );
        const failedExecs = run.rounds.flatMap((rd) =>
          rd.executions.filter((ex) => ex.status === 'error')
        );
        this.operationalMemory?.record({
          ownerUid,
          category: 'execution',
          projectPath: projectPath || undefined,
          projectId: resolvedRunProjectId,
          canonicalProjectRoot: projectPath || undefined,
          sessionId,
          scope: resolvedRunProjectId || projectPath ? 'project' : 'user',
          runId,
          title: run.instruction.slice(0, 140),
          summary: `${run.status} · ${executedAgents.length} agente(s) · ${(run.touchedFiles || []).length} archivo(s) modificado(s). ${(run.finalSynthesis || '').slice(0, 420)}`,
          tags: [
            run.status,
            run.structuredPlan?.requestKind || 'general',
            run.coordinationMode || 'auto',
          ],
          agentsUsed: executedAgents,
          filesModified: run.touchedFiles || [],
          pendingTasks:
            run.status === 'error'
              ? ['Revisar errores de la última ejecución y reintentar de forma incremental.']
              : [],
        });
        for (const fex of failedExecs.slice(0, 5)) {
          this.operationalMemory?.record({
            ownerUid,
            category: 'error_history',
            projectPath: projectPath || undefined,
            projectId: resolvedRunProjectId,
            canonicalProjectRoot: projectPath || undefined,
            sessionId,
            scope: resolvedRunProjectId || projectPath ? 'project' : 'user',
            runId,
            title: `Fallo de agente: ${fex.agentName}`,
            summary: fex.error || 'Error durante ejecución de agente.',
            tags: ['agent_error', fex.agentId],
            agentsUsed: [fex.agentId],
            errorSignature: fex.error || `agent_error:${fex.agentId}`,
          });
        }
      } catch {
        // non-fatal memory persistence safeguard
      }

      const validationOkFlag: boolean | null =
        allowWorkspaceWrite && validationSummary
          ? validationSummary.ok &&
            (!latestLayeredValidation || latestLayeredValidation.canDeclareCompleted)
          : null;

      const liveStudioSnapshot = projectPath
        ? this.syncCoordinator?.recordRunCompleted({
            ownerUid,
            projectPath,
            projectId: resolvedRunProjectId,
            sessionId,
            runId,
            executionId: runId,
            taskId,
            status:
              run.status === 'cancelled'
                ? 'cancelled'
                : run.status === 'error'
                  ? 'error'
                  : 'completed',
            touchedFiles: run.touchedFiles,
            pendingErrors: run.pendingErrors,
            validationOk: validationOkFlag === null ? undefined : validationOkFlag,
            summary: run.finalSynthesis?.slice(0, 260),
          })
        : null;

      const certVerdict = certResult.certification.verdict;
      const pendingValidationsList = Array.from(
        new Set([
          ...(latestLayeredValidation?.notRunStages || []).map((st) => `Pendiente: ${st}`),
          ...(latestLayeredValidation?.blockingStages || []).map((st) => `Bloqueante: ${st}`),
          ...(certVerdict === 'PENDING_VALIDATION' || certVerdict === 'PARTIAL'
            ? certResult.certification.reasons.slice(0, 3)
            : []),
        ])
      ).slice(0, 8);

      const postProjectFiles =
        projectPath && fs.existsSync(projectPath)
          ? this.workspace.listFiles('', projectPath, 160, ownerUid).map((f) => f.path)
          : run.touchedFiles || [];

      const honestState = computeHonestLifecycleState({
        filesCount: Math.max(postProjectFiles.length, run.touchedFiles?.length || 0),
        hasRunExecuted: true,
        runStatus: run.status,
        certificationVerdict: certVerdict,
        validationOk: validationOkFlag,
        pendingValidations: pendingValidationsList,
        unresolvedErrorsCount:
          (run.pendingErrors?.length || 0) +
          (run.engineering?.progressiveRepair?.remainingDiagnosticsCount || 0),
        buildExecuted: Boolean(
          validationSummary?.buildExecuted || validationSummary?.esbuildOk !== null
        ),
        testsExecuted: Boolean(validationSummary?.testsExecuted),
      });

      if (projectLifecycle) {
        let persistenceSnapshotOk = true;
        let persistenceError: string | undefined;
        let snapshotTreeHash: string | undefined;
        const touchedCount = run.touchedFiles?.length || 0;
        if (run.status === 'completed' || touchedCount > 0) {
          try {
            if (typeof this.workspace.createProjectVersionSnapshot === 'function') {
              const snap = this.workspace.createProjectVersionSnapshot(
                projectLifecycle.projectId,
                {
                  label: `Chat Global · ${honestState}`,
                  summary: `${touchedCount} archivo(s) tocados en Chat Global (run ${runId}, cert=${certVerdict})`,
                  actorName: 'Chat Global',
                  trigger: 'agent',
                },
                ownerUid
              );
              snapshotTreeHash = snap.treeHash;
              if (typeof this.workspace.flushArtifactOutbox === 'function') {
                void this.workspace.flushArtifactOutbox({
                  ownerUid,
                  projectId: projectLifecycle.projectId,
                });
              }
            }
          } catch (snapErr) {
            persistenceSnapshotOk = false;
            persistenceError = snapErr instanceof Error ? snapErr.message : String(snapErr);
            if (process.env.NODE_ENV !== 'test') {
              console.error(`[Minato Orchestrator] Error creando snapshot post-run para ${projectLifecycle.projectId}: ${persistenceError}`);
            }
          }
        }

        const effectiveHonestState = !persistenceSnapshotOk ? 'Con errores' : honestState;
        const finalStage: ProjectLifecycleStageId =
          !persistenceSnapshotOk ||
          run.status === 'error' ||
          run.status === 'cancelled' ||
          effectiveHonestState === 'Con errores'
            ? 'CON_ERRORES'
            : effectiveHonestState === 'Proyecto completado' ||
                effectiveHonestState === 'Ejecución verificada'
              ? 'COMPLETADO'
              : 'VALIDANDO';
        const finalProjectStatus =
          finalStage === 'CON_ERRORES'
            ? 'Con errores'
            : finalStage === 'COMPLETADO'
              ? 'Completado'
              : 'En desarrollo';
        const validationTextSummary = persistenceError
          ? `Error al verificar respaldo del proyecto: ${persistenceError}`
          : validationSummary
            ? `Validación=${validationSummary.ok ? 'OK' : 'CON ERRORES'} · Cert=${certVerdict} · ${effectiveHonestState}`
            : `Certificación=${certVerdict} · ${effectiveHonestState}`;
        const doneLife = syncLifecycle(finalStage, finalStage === 'VALIDANDO' ? 88 : 100, {
          status: finalProjectStatus,
          filesGeneratedCount: Math.max(touchedCount, postProjectFiles.length),
          validationSummary: validationTextSummary,
          honestState: effectiveHonestState,
          certificationVerdict: certVerdict,
          pendingValidations: pendingValidationsList,
          liveStudioSynced: liveStudioSnapshot ? liveStudioSnapshot.syncStatus === 'SINCRONIZADO' : undefined,
        });
        if (doneLife) {
          run.projectMeta = doneLife;
          yield { event: 'project_lifecycle', runId, lifecycle: doneLife };
        }
        try {
          if (typeof this.workspace.updateProjectMetadata === 'function') {
            this.workspace.updateProjectMetadata(
              projectLifecycle.projectId,
              {
                status: finalProjectStatus,
                ...(snapshotTreeHash ? { treeHash: snapshotTreeHash } : {}),
                ...(persistenceError ? { lastError: persistenceError.slice(0, 300), lastBackupError: persistenceError.slice(0, 300) } : {}),
                lastAgentAction:
                  !persistenceSnapshotOk
                    ? `Respaldo falló tras Chat Global (${persistenceError?.slice(0, 120)})`
                    : `${effectiveHonestState} en Chat Global (${touchedCount} archivo(s), cert=${certVerdict})`,
              },
              ownerUid
            );
          }
        } catch (metaErr) {
          if (process.env.NODE_ENV !== 'test') {
            console.error(
              `[Minato Orchestrator] Error actualizando metadatos de ${projectLifecycle.projectId}:`,
              metaErr instanceof Error ? metaErr.message : String(metaErr)
            );
          }
        }
        this.studioStore.saveGlobalSessionRun(sessionId, run, ownerUid);
      }

      const continuityTargetId =
        resolvedRunProjectId || projectLifecycle?.projectId || '';
      if (continuityTargetId && projectPath) {
        try {
          const allAgentsUsed = Array.from(
            new Set(run.rounds.flatMap((rd) => rd.executions.map((ex) => ex.agentId)))
          );
          const progressiveCycles = run.engineering?.progressiveRepair?.cycles || [];
          const knownErrorsInput = [
            ...(run.pendingErrors || []).map((errMsg) => ({
              signature: errMsg.slice(0, 160),
              message: errMsg,
              severity: 'error' as const,
              status: 'open' as const,
            })),
            ...(run.pendingErrors?.length === 0 && progressiveCycles.some((c) => c.outcome === 'accepted')
              ? [
                  {
                    signature: 'progressive_repair_resolved',
                    message: 'Diagnósticos detectados resueltos por ciclo de reparación progresiva.',
                    severity: 'warning' as const,
                    status: 'resolved' as const,
                  },
                ]
              : []),
          ];
          const repairsInput = progressiveCycles.map((c) => ({
            summary: `Ciclo ${c.cycleNumber} (${c.agentName}): ${c.notes[0] || c.strategy}`,
            strategy: c.strategy,
            modifiedFiles: c.touchedFiles,
            outcome:
              c.outcome === 'accepted'
                ? ('resolved' as const)
                : c.outcome === 'rolled_back'
                  ? ('rolled_back' as const)
                  : ('failed' as const),
            runId,
          }));
          const testsInput = validationSummary?.testsExecuted
            ? [
                {
                  name: 'Suite de pruebas del proyecto',
                  suite: projectLifecycle?.name || path.basename(projectPath),
                  passed: validationSummary.testsPassed ?? null,
                  summary:
                    validationSummary.testsPassed === true
                      ? 'Pruebas aprobadas tras construcción/reparación.'
                      : 'Pruebas reportaron fallos.',
                  runId,
                },
              ]
            : [];
          const checkpointsForProject: ProjectContinuityCheckpointSummary[] = this.continuity
            ? this.continuity
                .listCheckpoints(20, ownerUid, {
                  projectId: continuityTargetId,
                  canonicalProjectRoot: projectPath,
                })
                .map((cpRec) => ({
                  checkpointId: cpRec.id,
                  runId: cpRec.runId,
                  taskId: cpRec.taskId,
                  status:
                    cpRec.status === 'interrupted'
                      ? 'paused'
                      : cpRec.status === 'user_cancelled'
                        ? 'failed'
                        : 'active',
                  currentRound: cpRec.currentRound,
                  maxRounds: cpRec.snapshotRun?.maxRounds || input.maxRounds,
                  updatedAt: cpRec.updatedAt,
                }))
            : [];

          const updatedContinuity = this.continuityMemory.recordRunOutcome({
            ownerUid,
            projectId: continuityTargetId,
            projectPath,
            canonicalProjectRoot: projectPath,
            name: projectLifecycle?.name || path.basename(projectPath),
            projectType: projectLifecycle?.projectType || 'web',
            displayType: projectLifecycle?.displayType || intent.uiLabel,
            templateId: projectLifecycle?.templateId,
            templateLabel: projectLifecycle?.templateLabel,
            description: projectLifecycle?.description,
            goal: projectLifecycle?.goal || input.instruction,
            techStack: projectLifecycle?.techStack,
            sessionId,
            runId,
            executionId: run.engineering?.executionTaskId || runId,
            instruction: input.instruction,
            runStatus: run.status,
            finalSynthesis: run.finalSynthesis,
            agentsUsed: allAgentsUsed,
            touchedFiles: run.touchedFiles || [],
            allProjectFiles: postProjectFiles,
            implementedFeatures:
              run.status === 'completed' && (run.touchedFiles?.length || 0) > 0
                ? [input.instruction.slice(0, 180)]
                : [],
            pendingFeatures:
              run.status !== 'completed' || pendingValidationsList.length > 0
                ? [
                    ...(pendingValidationsList.length > 0
                      ? pendingValidationsList
                      : ['Completar o verificar flujo pendiente en siguiente sesión']),
                  ]
                : [],
            technicalDecisions: run.engineering?.coordinatedTrace?.decisionRationale
              ? [
                  {
                    topic: 'Arquitectura y coordinación',
                    decision:
                      run.engineering.coordinatedTrace.decisionStatus ||
                      'Decisión técnica coordinada',
                    rationale: run.engineering.coordinatedTrace.decisionRationale,
                    agentName:
                      run.engineering.coordinatedTrace.decisionWinnerAgentId ||
                      'Orquestador Central',
                  },
                ]
              : [],
            knownErrors: knownErrorsInput,
            repairsPerformed: repairsInput,
            testsExecuted: testsInput,
            validationResults: {
              status:
                validationOkFlag === true
                  ? 'PASS'
                  : validationOkFlag === false
                    ? 'FAIL'
                    : validationSummary
                      ? 'PARTIAL'
                      : 'NOT_RUN',
              typecheck:
                validationSummary?.typecheckPassed === true
                  ? 'PASS'
                  : validationSummary?.typecheckPassed === false
                    ? 'FAIL'
                    : 'NOT_RUN',
              build:
                validationSummary?.buildPassed === true
                  ? 'PASS'
                  : validationSummary?.buildPassed === false
                    ? 'FAIL'
                    : 'NOT_RUN',
              tests:
                validationSummary?.testsPassed === true
                  ? 'PASS'
                  : validationSummary?.testsPassed === false
                    ? 'FAIL'
                    : 'NOT_RUN',
              lint:
                validationSummary?.lintPassed === true
                  ? 'PASS'
                  : validationSummary?.lintPassed === false
                    ? 'FAIL'
                    : 'NOT_RUN',
              esbuild:
                validationSummary?.esbuildOk === true
                  ? 'PASS'
                  : validationSummary?.esbuildOk === false
                    ? 'FAIL'
                    : 'NOT_RUN',
              pendingValidations: pendingValidationsList,
              summary:
                run.projectMeta?.validationSummary ||
                `Cert=${certVerdict} · Estado=${honestState}`,
            },
            certificationVerdict: certVerdict,
            unifiedPipelineState: certResult.certification.unifiedState,
            receiptHash: certResult.receipt.receiptHash,
            liveStudioContext: liveStudioSnapshot || undefined,
            checkpoints: checkpointsForProject,
            honestLifecycleState: run.projectMeta?.honestState || honestState,
          });
          yield {
            event: 'continuity_updated',
            runId,
            projectId: continuityTargetId,
            continuity: updatedContinuity,
          };
        } catch {
          // non-fatal continuity memory safeguard
        }
      }

      yield { event: 'run_done', run };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      run.status = masterAbort.signal.aborted ? 'cancelled' : 'error';
      run.finishedAt = new Date().toISOString();
      run.finalSynthesis = msg;
      if (projectLifecycle) {
        const errLife = syncLifecycle('CON_ERRORES', 100, {
          status: 'Con errores',
          validationSummary: msg.slice(0, 220),
          honestState: 'Con errores',
        });
        if (errLife) run.projectMeta = errLife;
        try {
          if (typeof this.workspace.updateProjectMetadata === 'function') {
            this.workspace.updateProjectMetadata(
              projectLifecycle.projectId,
              {
                status: 'Con errores',
                lastError: msg.slice(0, 300),
                lastAgentAction: 'Error durante ejecución en Chat Global',
              },
              ownerUid
            );
          }
        } catch {
          // non-fatal project metadata sync
        }
      }
      if (!ctrl.userCancelledRun && !masterAbort.signal.aborted) {
        const crashErr = chronometer.recordError({
          agentId: 'orchestrator',
          agentName: 'Orquestador Central',
          relatedTask: 'global_orchestration',
          errorType: 'orchestrator_crash',
          originalMessage: msg,
        });
        chronometer.updateErrorResolution(crashErr.errorId, 'FALLIDO', 1);
      }
      if (effectiveSkillEngine && skillRecords.length > 0) {
        const finalizedErrSkills = effectiveSkillEngine.finalizeSkills(ownerUid, skillRecords, {
          executed: run.rounds.length > 0,
          failed: true,
          errorReason: msg.slice(0, 200),
        });
        if (run.engineering) {
          run.engineering.skillExecutions = summarizeSkillExecutionsForRun(finalizedErrSkills);
        }
      }
      const errTelemetry = chronometer.finishRun(
        run.status === 'cancelled' ? 'cancelled' : 'error'
      );
      run.telemetry = errTelemetry;
      run.durationMs = errTelemetry.project.durationMs;
      this.chronometryStore.saveSnapshot(errTelemetry);
      this.studioStore.saveGlobalSessionRun(sessionId, run, ownerUid);
      let errSyncState = null;
      if (projectPath) {
        errSyncState = this.syncCoordinator?.recordRunCompleted({
          ownerUid,
          projectPath,
          projectId: resolvedRunProjectId,
          sessionId,
          runId,
          executionId: runId,
          taskId,
          status: run.status === 'cancelled' ? 'cancelled' : 'error',
          touchedFiles: run.touchedFiles,
          pendingErrors: [msg],
          validationOk: false,
          summary: msg.slice(0, 260),
        }) || null;
      }
      const errContId = resolvedRunProjectId || projectLifecycle?.projectId || '';
      if (errContId && projectPath) {
        try {
          this.continuityMemory.recordRunOutcome({
            ownerUid,
            projectId: errContId,
            projectPath,
            canonicalProjectRoot: projectPath,
            name: projectLifecycle?.name || path.basename(projectPath),
            projectType: projectLifecycle?.projectType || 'web',
            displayType: projectLifecycle?.displayType,
            sessionId,
            runId,
            executionId: runId,
            instruction: input.instruction,
            runStatus: run.status,
            finalSynthesis: msg,
            touchedFiles: run.touchedFiles || [],
            knownErrors: [
              {
                signature: `crash:${msg.slice(0, 120)}`,
                message: msg.slice(0, 300),
                severity: 'critical',
                status: 'open',
              },
            ],
            pendingFeatures: ['Resolver error de ejecución y revalidar proyecto'],
            validationResults: {
              status: 'FAIL',
              pendingValidations: ['Reejecutar validación tras resolver error'],
              summary: msg.slice(0, 240),
            },
            liveStudioContext: errSyncState,
            honestLifecycleState: 'Con errores',
          });
        } catch {
          // non-fatal continuity error logging safeguard
        }
      }
      this.studioStore.upsertTask({
        ...taskRecord,
        status: run.status === 'cancelled' ? 'cancelled' : 'failed',
        progress: 100,
        finishedAt: run.finishedAt,
        durationMs: errTelemetry.project.durationMs,
        error: msg,
      });
      if (this.continuity) {
        this.continuity.saveCheckpoint({
          ownerUid,
          projectId: resolvedRunProjectId,
          canonicalProjectRoot: projectPath || undefined,
          taskId,
          run,
          currentRound: Math.max(1, run.rounds.length),
          projectPath,
          status: ctrl.userCancelledRun ? 'user_cancelled' : 'failed',
          completedAgentIds: [],
          failedAgentIds: selectedAgents.map((a) => a.id),
          completedFiles: buildCompletedFiles(),
            appliedFileHashes: buildAppliedFileHashes(),
          cancelledByUser: ctrl.userCancelledRun,
        });
      }
      if (this.supervisor) {
        this.supervisor.observeIncident({
          ownerUid: input.ownerUid?.trim() || 'system',
          agentName: 'Orquestador Central',
          providerName: run.orchestratorProvider,
          modelId: run.orchestratorModel,
          operation: 'global_chat_run_crash',
          componentOrFile: 'GlobalOrchestrator',
          rawError: msg,
          durationMs: errTelemetry.project.durationMs,
          runId,
          taskId,
          sessionId,
          cancelledByUser: ctrl.userCancelledRun,
          internalAbort: !ctrl.userCancelledRun && masterAbort.signal.aborted,
        });
      }
      this.executionHistory?.record({
        id: orchExecId,
        ownerUid,
        source: 'global_chat',
        runId,
        sessionId,
        taskId,
        agentId: 'orchestrator',
        agentName: 'Orquestador Central',
        operation: 'global_chat_run',
        stage: 'orchestration_crash',
        projectPath: projectPath || undefined,
        componentOrFile: `session:${sessionId}`,
        providerName: run.orchestratorProvider,
        modelId: run.orchestratorModel,
        status: ctrl.userCancelledRun ? 'cancelled' : 'failed',
        durationMs: errTelemetry.project.durationMs,
        originalError: msg,
        originalErrorCategory: ctrl.userCancelledRun
          ? 'user_cancelled'
          : (classifyAiError(msg) as AiErrorCategory),
        finalError: msg,
      });
      throw err;
    } finally {
      const finalReleaseReason = masterAbort.signal.aborted ? 'run_aborted' : 'run_finished';
      runPatchManager.releaseRunReservations(runId, finalReleaseReason);
      this.leaseRegistry.releaseRunReservations(runId, finalReleaseReason);
      this.activeRuns.delete(runId);
    }
  }
}
