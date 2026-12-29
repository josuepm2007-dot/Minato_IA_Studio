// GlobalOrchestrator (capa toolchains): contexto de workspace y toolchains por agente.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import { AgentTools, CodingAgent } from '../agent.ts';
import path from 'node:path';
import type { AgentProfile, AgentToolExecutionLog, AnalyzedUploadRecord, StoredDocumentItem } from '../types.ts';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import crypto from 'node:crypto';
import { runTypeScriptCheckStage } from '../engineering/coordination/stageValidators.ts';
import { generateMediaImage } from '../media.ts';
import { SecurityAuditEngine } from '../engineering/security/audit.ts';
import { extractResearchUrls, searchDocumentRecords, webFetchForResearch, type WebResearchFetchResult } from '../capabilities/webResearch.ts';
import { classifyResearchNeed } from '../capabilities/researchHub.ts';
import { GlobalOrchestratorCoreLayer } from './globalOrchestratorCore.ts';
import { RunInspectionCache } from './runSupport.ts';
import { compactTextForBudget, selectDynamicImageProvider } from './actions.ts';
import { matchesDomainPathPattern } from './autonomousDirector.ts';
import { buildOwnedFilesContext } from './runFileGuard.ts';

export abstract class GlobalOrchestratorToolchainsLayer extends GlobalOrchestratorCoreLayer {
  protected buildWorkspaceContext(instruction: string, projectPath: string, ownerUid = 'local'): string {
    // Hard isolation rule (§2): NEVER silently fall back to getActivePath() when projectPath is empty.
    const targetRoot = (projectPath || '').trim();
    if (!targetRoot) return '';
    try {
      const authorizedRoot = this.workspace.activeRoot(targetRoot, ownerUid);
      const entries = this.workspace.listFiles('', authorizedRoot, 120, ownerUid);
      if (entries.length === 0) return '';
      const codingAgent = new CodingAgent(this.workspace, this.providers, ownerUid, authorizedRoot);
      const relevant = codingAgent.selectRelevantFiles(instruction, 10);
      return JSON.stringify(
        {
          project: authorizedRoot,
          tree: entries.map((e) => e.path),
          files: relevant.map((f) => ({
            path: f.path,
            content: f.content.slice(0, 6000),
          })),
        },
        null,
        2
      );
    } catch {
      return '';
    }
  }

  protected async runAuditorToolchain(
    projectPath: string,
    agent: AgentProfile,
    allowExecTests: boolean,
    inspectionCache?: RunInspectionCache,
    ownerUid = 'local'
  ): Promise<{ contextReport: string; logs: AgentToolExecutionLog[]; hasErrors: boolean }> {
    const logs: AgentToolExecutionLog[] = [];
    if (!projectPath || !fs.existsSync(projectPath)) {
      return {
        contextReport:
          'No hay un proyecto activo en el workspace para inspección directa; audita únicamente la coherencia lógica, seguridad y requisitos del plan.',
        logs,
        hasErrors: false,
      };
    }

    const tools = new AgentTools(projectPath, ownerUid || 'system');
    let hasErrors = false;
    const sections: string[] = [];

    if (agent.allowedTools.includes('code_diagnostics')) {
      const tStartIso = new Date().toISOString();
      const tStartMono = performance.now();
      const diagRes = inspectionCache
        ? await inspectionCache.analyzeCode(tools, this.workspace, projectPath, ownerUid)
        : { data: await tools.analyzeCode(this.workspace, ownerUid), cacheHit: false };
      const diag = diagRes.data;
      const tDur = Math.round(performance.now() - tStartMono);
      const errCount = diag.issues.filter((i) => i.severity !== 'warning').length;
      if (errCount > 0) hasErrors = true;
      const log: AgentToolExecutionLog = {
        id: `tool-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        startedAt: tStartIso,
        finishedAt: new Date().toISOString(),
        durationMs: tDur,
        cacheHit: diagRes.cacheHit,
        agentId: agent.id,
        agentName: agent.name,
        tool: 'code_diagnostics',
        target: path.basename(projectPath),
        status: errCount > 0 ? 'error' : 'ok',
        summary: `Analizados ${diag.checked_files} archivo(s): ${errCount} error(es), ${diag.issues.length - errCount} advertencia(s)${diagRes.cacheHit ? ' [caché]' : ''}.`,
      };
      logs.push(log);
      if (!diagRes.cacheHit) {
        this.workspace.emitActivity({
          type: 'diagnostics',
          agentId: agent.id,
          agentName: agent.name,
          status: errCount > 0 ? 'error' : 'ok',
          message: log.summary,
        }, ownerUid);
      }
      sections.push(
        `DIAGNÓSTICO ESTÁTICO REAL (${diag.checked_files} archivos revisados):\n${
          diag.issues.length === 0
            ? 'Sin errores de sintaxis ni patrones críticos detectados.'
            : diag.issues
                .slice(0, 30)
                .map(
                  (i) =>
                    `- [${(i.severity || 'error').toUpperCase()}] ${i.file}:${i.line} — ${i.message}`
                )
                .join('\n')
        }`
      );

      if (fs.existsSync(path.join(projectPath, 'tsconfig.json'))) {
        const tcStartIso = new Date().toISOString();
        const tcStartMono = performance.now();
        try {
          const tcStage = await runTypeScriptCheckStage({
            projectPath,
            runId: `audit-${crypto.randomUUID().slice(0, 8)}`,
          });
          if (tcStage.executed) {
            const tcIssuesCount = tcStage.issues?.length || (tcStage.ok === false ? 1 : 0);
            if (tcStage.ok === false) hasErrors = true;
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              startedAt: tcStartIso,
              finishedAt: new Date().toISOString(),
              durationMs: tcStage.durationMs ?? Math.round(performance.now() - tcStartMono),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'typecheck',
              target: 'tsconfig.json',
              status: tcStage.ok ? 'ok' : 'error',
              summary: tcStage.ok
                ? `Escaneo TypeScript (tsc --noEmit): 0 hallazgo(s).`
                : `Escaneo TypeScript (tsc --noEmit): ${tcIssuesCount} hallazgo(s) detectado(s).`,
            });
            sections.push(
              `DIAGNÓSTICO TYPESCRIPT REAL (tsc --noEmit · ${tcStage.mode}):\n${
                tcStage.ok
                  ? 'Sin errores de tipos reportados por TypeScript.'
                  : (tcStage.issues && tcStage.issues.length > 0
                      ? tcStage.issues.slice(0, 20).join('\n')
                      : tcStage.summary)
              }`
            );
          }
        } catch {
          // non-blocking standalone tsc audit inspection
        }
      }
    }

    if (allowExecTests) {
      const hasPkg = fs.existsSync(path.join(projectPath, 'package.json'));
      const hasTestsDir = fs.existsSync(path.join(projectPath, 'tests'));
      const tasks: Promise<void>[] = [];

      if (hasTestsDir || hasPkg) {
        tasks.push((async () => {
          const tStartIso = new Date().toISOString();
          const tStartMono = performance.now();
          try {
            const wrapped = inspectionCache
              ? await inspectionCache.runTests(tools, projectPath)
              : { data: await tools.runControlledAction('tests', true), cacheHit: false };
            const testRes = wrapped.data;
            const tDur = Math.round(performance.now() - tStartMono);
            if (!testRes.ok) hasErrors = true;
            const tLog: AgentToolExecutionLog = {
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              startedAt: tStartIso,
              finishedAt: new Date().toISOString(),
              durationMs: wrapped.cacheHit ? tDur : testRes.duration_ms || tDur,
              cacheHit: wrapped.cacheHit,
              agentId: agent.id,
              agentName: agent.name,
              tool: 'run_tests',
              target: testRes.command,
              status: testRes.ok ? 'ok' : 'error',
              summary: `${testRes.command} -> código ${testRes.returncode} (${testRes.duration_ms}ms${wrapped.cacheHit ? ' · caché' : ''})`,
            };
            logs.push(tLog);
            if (!wrapped.cacheHit) {
              this.workspace.emitActivity(
                {
                  type: 'tests',
                  agentId: agent.id,
                  agentName: agent.name,
                  status: testRes.ok ? 'ok' : 'error',
                  message: tLog.summary,
                },
                ownerUid
              );
            }
            sections.push(
              `EJECUCIÓN REAL DE PRUEBAS (${testRes.command}, exit=${testRes.returncode}):\n${compactTextForBudget(
                `${testRes.stdout}\n${testRes.stderr}`,
                2400
              )}`
            );
          } catch (err: unknown) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              startedAt: tStartIso,
              finishedAt: new Date().toISOString(),
              durationMs: Math.round(performance.now() - tStartMono),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'run_tests',
              status: 'error',
              summary: err instanceof Error ? err.message : String(err),
            });
          }
        })());
      }

      if (hasPkg) {
        tasks.push((async () => {
          const tStartIso = new Date().toISOString();
          const tStartMono = performance.now();
          try {
            const wrapped = inspectionCache
              ? await inspectionCache.runBuild(tools, projectPath)
              : { data: await tools.runControlledAction('build', true), cacheHit: false };
            const buildRes = wrapped.data;
            const tDur = Math.round(performance.now() - tStartMono);
            if (!buildRes.ok) hasErrors = true;
            const bLog: AgentToolExecutionLog = {
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              startedAt: tStartIso,
              finishedAt: new Date().toISOString(),
              durationMs: wrapped.cacheHit ? tDur : buildRes.duration_ms || tDur,
              cacheHit: wrapped.cacheHit,
              agentId: agent.id,
              agentName: agent.name,
              tool: 'build_check',
              target: buildRes.command,
              status: buildRes.ok ? 'ok' : 'error',
              summary: `${buildRes.command} -> código ${buildRes.returncode} (${buildRes.duration_ms}ms${wrapped.cacheHit ? ' · caché' : ''})`,
            };
            logs.push(bLog);
            if (!wrapped.cacheHit) {
              this.workspace.emitActivity(
                {
                  type: 'build',
                  agentId: agent.id,
                  agentName: agent.name,
                  status: buildRes.ok ? 'ok' : 'error',
                  message: bLog.summary,
                },
                ownerUid
              );
            }
            sections.push(
              `VERIFICACIÓN DE BUILD (${buildRes.command}, exit=${buildRes.returncode}):\n${compactTextForBudget(
                `${buildRes.stdout}\n${buildRes.stderr}`,
                1800
              )}`
            );
          } catch {
            // ignore if no build script
          }
        })());
      }

      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    }

    return {
      contextReport: sections.join('\n\n'),
      logs,
      hasErrors,
    };
  }

  protected async runDesignerToolchain(
    instruction: string,
    projectPath: string,
    agent: AgentProfile,
    freeModeOnly: boolean,
    allowPaid: boolean,
    inspectionCache?: RunInspectionCache,
    ownerUid = 'local'
  ): Promise<{ contextReport: string; logs: AgentToolExecutionLog[]; assetUrls: string[] }> {
    const logs: AgentToolExecutionLog[] = [];
    const assetUrls: string[] = [];
    const lower = instruction.toLowerCase();
    const isCodeProjectRequest =
      /\b(html|css|typescript|tsx|jsx|react|vite|componente|p[áa]gina|landing|web|dashboard|calculadora|aplicaci[óo]n|app|c[óo]digo|script|archivo)\b/i.test(
        lower
      );
    const explicitMandatoryImage =
      agent.allowedTools.includes('image_gen') &&
      (/\b(genera(?:r)?|crea(?:r)?|dibuja(?:r)?|renderiza(?:r)?|produce)\s+(?:una?\s+|un[oa]s?\s+|el\s+|la\s+|los\s+|las\s+)?(im[áa]gen(?:es)?|ilustraci[óo]n(?:es)?|sprite|favicon|artwork|render\s+gr[áa]fico|asset\s+visual)/i.test(
        lower
      ) ||
        /\b(image_gen|imagen\s+obligatoria|solo\s+imagen)\b/i.test(lower)) &&
      !isCodeProjectRequest;
    const wantsOptionalVisualAsset =
      agent.allowedTools.includes('image_gen') &&
      !explicitMandatoryImage &&
      /(imagen|ilustraci[óo]n|ilustracion|logo|banner|mockup|concepto visual|asset visual)/i.test(
        lower
      );
    const visualAssetMode: 'none' | 'optional' | 'mandatory' = explicitMandatoryImage
      ? 'mandatory'
      : wantsOptionalVisualAsset
        ? 'optional'
        : 'none';
    let optionalImageWarning = '';

    if (visualAssetMode !== 'none') {
      const imgStartIso = new Date().toISOString();
      const imgStartMono = performance.now();
      try {
        const selectedImg = selectDynamicImageProvider(this.providers, {
          freeModeOnly,
          allowPaid,
          ownerUid,
        });
        if (!selectedImg) {
          throw new Error(
            freeModeOnly && !allowPaid
              ? 'No hay ningún proveedor gratuito saludable con capacidad image_generation disponible.'
              : 'No hay ningún proveedor saludable configurado con capacidad image_generation.'
          );
        }
        const imageProvider = selectedImg.providerName;
        const imageModel = selectedImg.modelId;
        const { asset } = await generateMediaImage(
          {
            prompt: `Modern UI design visual asset, clean composition: ${instruction.slice(0, 320)}`,
            providerName: imageProvider,
            modelId: imageModel,
            aspectRatio: '16:9',
            width: 1024,
            height: 576,
            allowPaid,
            projectPath,
            ownerUid,
            origin: 'chat_global',
          },
          this.providers,
          this.studioStore
        );
        assetUrls.push(asset.fileUrl);
        const log: AgentToolExecutionLog = {
          id: `tool-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          startedAt: imgStartIso,
          finishedAt: new Date().toISOString(),
          durationMs: Math.round(performance.now() - imgStartMono),
          agentId: agent.id,
          agentName: agent.name,
          tool: 'image_gen',
          target: asset.filename,
          status: 'ok',
          auxiliary: visualAssetMode === 'optional',
          nonBlocking: visualAssetMode === 'optional',
          summary: `Recurso visual generado: ${asset.fileUrl} (${asset.providerName}/${asset.modelId})`,
        };
        logs.push(log);
      } catch (err: unknown) {
        const errText = err instanceof Error ? err.message : String(err);
        if (visualAssetMode === 'optional') {
          optionalImageWarning = `[AVISO AUXILIAR NO BLOQUEANTE - image_gen] El servicio externo de generación de imágenes no está disponible (${errText}). Continúa construyendo el código/UI usando CSS/SVG inline limpios sin bloquear el proyecto ni la entrega.`;
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            startedAt: imgStartIso,
            finishedAt: new Date().toISOString(),
            durationMs: Math.round(performance.now() - imgStartMono),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'image_gen',
            status: 'ok',
            auxiliary: true,
            nonBlocking: true,
            degraded: true,
            summary: `Servicio auxiliar image_gen degradado (no bloqueante): ${errText}`,
          });
        } else {
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            startedAt: imgStartIso,
            finishedAt: new Date().toISOString(),
            durationMs: Math.round(performance.now() - imgStartMono),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'image_gen',
            status: 'error',
            auxiliary: false,
            nonBlocking: false,
            summary: `No se pudo generar el recurso visual obligatorio: ${errText}`,
          });
        }
      }
    }

    let uiFilesSummary = '';
    if (optionalImageWarning) {
      uiFilesSummary = optionalImageWarning;
    }
    if (projectPath && fs.existsSync(projectPath)) {
      const readStartIso = new Date().toISOString();
      const readStartMono = performance.now();
      const filesRes = inspectionCache
        ? inspectionCache.listFiles(this.workspace, projectPath, 200, ownerUid)
        : { data: this.workspace.listFiles('', projectPath, 200, ownerUid), cacheHit: false };
      const uiFiles = filesRes.data
        .filter((f) => /\.(html|css|scss|tsx|jsx|svg)$/i.test(f.path))
        .slice(0, 6);
      if (uiFiles.length > 0) {
        uiFilesSummary = compactTextForBudget(
          uiFiles
            .map((f) => {
              try {
                const content = this.workspace.readFile(f.path, projectPath, ownerUid);
                return `--- UI FILE ${f.path} ---\n${content.slice(0, 1400)}`;
              } catch {
                return '';
              }
            })
            .filter(Boolean)
            .join('\n\n'),
          6000
        );
        logs.push({
          id: `tool-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          startedAt: readStartIso,
          finishedAt: new Date().toISOString(),
          durationMs: Math.round(performance.now() - readStartMono),
          cacheHit: filesRes.cacheHit,
          agentId: agent.id,
          agentName: agent.name,
          tool: 'workspace_read',
          target: `${uiFiles.length} archivo(s) UI`,
          status: 'ok',
          summary: `Inspeccionados archivos visuales: ${uiFiles.map((f) => f.path).join(', ')}`,
        });
      }
    }

    const parts: string[] = [];
    if (assetUrls.length > 0) {
      parts.push(`RECURSOS VISUALES GENERADOS POR HERRAMIENTA:\n${assetUrls.join('\n')}`);
    }
    if (uiFilesSummary) {
      parts.push(`ARCHIVOS DE INTERFAZ EN EL PROYECTO:\n${uiFilesSummary}`);
    }
    return { contextReport: parts.join('\n\n'), logs, assetUrls };
  }

  protected async runSpecializedToolchainForAgent(options: {
    agent: AgentProfile;
    instruction: string;
    projectPath: string;
    allowExecTests: boolean;
    freeModeOnly: boolean;
    allowPaid: boolean;
    uploadedRecords: AnalyzedUploadRecord[];
    docRecords: StoredDocumentItem[];
    inspectionCache?: RunInspectionCache;
    ownerUid?: string;
    incrementalTargets?: string[];
    /** Fase 14.1: archivos en propiedad/autorizados para leer antes de reescribir. */
    ownedPathPatterns?: string[];
    authorizedPaths?: string[];
  }): Promise<{
    contextReport: string;
    logs: AgentToolExecutionLog[];
    assetUrls: string[];
    hasErrors: boolean;
  }> {
    const { agent, projectPath, inspectionCache } = options;
    const ownerUid = options.ownerUid || 'local';
    const specRole = String(agent.specializedRole || agent.role || '').toLowerCase();
    const logs: AgentToolExecutionLog[] = [];
    const assetUrls: string[] = [];
    const sections: string[] = [];
    let hasErrors = false;

    const isQualityOrSecurityRole =
      agent.role === 'auditor' ||
      /(code_reviewer|qa_engineer|testing_specialist|build_fixer|security_engineer|appsec_auditor|secrets_auditor|dependency_auditor|permission_auditor|evaluation_agent)/.test(
        specRole
      );

    if (isQualityOrSecurityRole) {
      const shouldRunExec =
        options.allowExecTests &&
        (agent.role === 'auditor' ||
          /(qa_engineer|testing_specialist|build_fixer)/.test(specRole));
      const auditRes = await this.runAuditorToolchain(
        projectPath,
        agent,
        shouldRunExec,
        inspectionCache,
        ownerUid
      );
      if (auditRes.hasErrors) hasErrors = true;
      logs.push(...auditRes.logs);
      if (auditRes.contextReport) sections.push(auditRes.contextReport);

      if (
        projectPath &&
        fs.existsSync(projectPath) &&
        /(security_engineer|appsec_auditor|secrets_auditor|dependency_auditor|permission_auditor)/.test(
          specRole
        )
      ) {
        const secStartIso = new Date().toISOString();
        const secStartMono = performance.now();
        try {
          const secEngine = this.engineering?.securityAudit || new SecurityAuditEngine();
          const secWrapped = inspectionCache
            ? inspectionCache.runSecurityAudit(
                secEngine,
                this.workspace,
                projectPath,
                this.studioStore.listAgents(ownerUid)
              )
            : {
                data: secEngine.runAudit({
                  workspace: this.workspace,
                  projectPath,
                  agents: this.studioStore.listAgents(ownerUid),
                  maxFiles: 120,
                }),
                cacheHit: false,
              };
          const secReport = secWrapped.data;
          const relevantFindings =
            specRole === 'secrets_auditor'
              ? secReport.findings.filter((f) => f.category === 'secrets_and_env')
              : specRole === 'dependency_auditor'
                ? secReport.findings.filter(
                    (f) =>
                      f.category === 'tools_and_scripts' ||
                      f.category === 'insecure_config' ||
                      f.category === 'mcp_and_integrations'
                  )
                : specRole === 'permission_auditor'
                  ? secReport.findings.filter((f) => f.category === 'permissions')
                  : secReport.findings;
          if (relevantFindings.some((f) => f.severity === 'critical' || f.severity === 'high')) {
            hasErrors = true;
          }
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            startedAt: secStartIso,
            finishedAt: new Date().toISOString(),
            durationMs: Math.round(performance.now() - secStartMono),
            cacheHit: secWrapped.cacheHit,
            agentId: agent.id,
            agentName: agent.name,
            tool: 'security_scan',
            target: path.basename(projectPath),
            status: relevantFindings.some((f) => f.severity === 'critical' || f.severity === 'high')
              ? 'error'
              : 'ok',
            summary: `Escaneo de seguridad (${specRole}): ${relevantFindings.length} hallazgo(s) en ${secReport.scannedFiles} archivo(s) (riesgo ${secReport.riskScore}/100)${secWrapped.cacheHit ? ' [caché]' : ''}.`,
          });
          if (relevantFindings.length > 0) {
            sections.push(
              `AUDITORÍA DE SEGURIDAD ESPECIALIZADA (${specRole}):\n${relevantFindings
                .slice(0, 12)
                .map((f) => `- [${f.severity.toUpperCase()}] ${f.file || 'policy'}:${f.line || 0} ${f.title} -> ${f.recommendation}`)
                .join('\n')}`
            );
          }
        } catch {
          // non-blocking security scan fallback
        }
      }
    } else if (agent.role === 'designer' || (agent.role === 'creative' && agent.allowedTools.includes('image_gen'))) {
      const designRes = await this.runDesignerToolchain(
        options.instruction,
        projectPath,
        agent,
        options.freeModeOnly,
        options.allowPaid,
        inspectionCache,
        ownerUid
      );
      logs.push(...designRes.logs);
      assetUrls.push(...designRes.assetUrls);
      if (designRes.contextReport) sections.push(designRes.contextReport);
    }

    // Domain-targeted workspace_read + dependency graph for non-auditor/non-designer specialists
    if (
      projectPath &&
      fs.existsSync(projectPath) &&
      agent.allowedTools.includes('workspace_read') &&
      agent.role !== 'designer'
    ) {
      try {
        const filesRes = inspectionCache
          ? inspectionCache.listFiles(this.workspace, projectPath, 160, ownerUid)
          : { data: this.workspace.listFiles('', projectPath, 160, ownerUid), cacheHit: false };
        const allWsFiles = filesRes.data;
        if (allWsFiles.length > 0) {
          // Fase 14.1 · Leer antes de reescribir: contenido actual completo
          // de los archivos en propiedad/autorizados de este agente. Antes
          // solo recibía recortes de 1200 chars por patrón de dominio y
          // reescribió TasksView.tsx sin haberlo visto.
          const ownedPatterns = options.ownedPathPatterns || [];
          const concreteOwned = Array.from(
            new Set([
              ...(options.authorizedPaths || []).filter((p) => !p.includes('*')),
              ...ownedPatterns.filter((p) => !p.includes('*')),
              ...allWsFiles
                .map((f) => f.path)
                .filter((p) =>
                  ownedPatterns.some((pat) => matchesDomainPathPattern(p, pat))
                ),
              ...(options.incrementalTargets || []),
            ])
          );
          if (concreteOwned.length > 0 && agent.role !== 'auditor') {
            const ownedCtx = buildOwnedFilesContext({
              root: projectPath,
              concretePaths: concreteOwned,
              readFile: (rel) => this.workspace.readFile(rel, projectPath, ownerUid),
            });
            if (ownedCtx.text) {
              sections.push(ownedCtx.text);
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'workspace_read',
                target: `${ownedCtx.includedPaths.length} archivo(s) en propiedad`,
                status: 'ok',
                summary:
                  `Contenido actual completo leído antes de reescribir: ${ownedCtx.includedPaths.join(', ')}` +
                  (ownedCtx.truncatedPaths.length > 0
                    ? ` (truncados con aviso: ${ownedCtx.truncatedPaths.join(', ')})`
                    : ''),
              });
            }
          }
          let pattern: RegExp = /\.(ts|tsx|js|jsx|html|css|json|py|sql)$/i;
          if (specRole === 'database_engineer') {
            pattern = /(schema|drizzle|prisma|migration|seed|db|sql)/i;
          } else if (specRole === 'backend_developer' || specRole === 'api_developer') {
            pattern = /(server|routes|api|controller|service|middleware|validation|auth)/i;
          } else if (specRole === 'frontend_developer' || specRole === 'mobile_developer') {
            pattern = /\.(tsx|jsx|html|css|scss|svg)$/i;
          } else if (specRole === 'devops_engineer' || specRole === 'dependency_auditor') {
            pattern = /(package\.json|tsconfig|vite\.config|docker|\.env\.example|eslint|vitest)/i;
          } else if (specRole === 'testing_specialist' || specRole === 'qa_engineer') {
            pattern = /(test|spec|vitest|pytest)/i;
          }
          const targeted =
            options.incrementalTargets && options.incrementalTargets.length > 0
              ? allWsFiles
                  .filter((f) => options.incrementalTargets!.includes(f.path))
                  .slice(0, 5)
              : allWsFiles.filter((f) => pattern.test(f.path)).slice(0, 5);
          if (targeted.length > 0 && agent.role !== 'auditor') {
            const readStartIso = new Date().toISOString();
            const readStartMono = performance.now();
            const snippets = targeted
              .map((f) => {
                try {
                  return `--- ${f.path} ---\n${this.workspace.readFile(f.path, projectPath, ownerUid).slice(0, 1200)}`;
                } catch {
                  return '';
                }
              })
              .filter(Boolean)
              .join('\n\n');
            if (snippets) {
              sections.push(`INSPECCIÓN DE ARCHIVOS DE ESPECIALIDAD (${specRole}):\n${snippets}`);
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                startedAt: readStartIso,
                finishedAt: new Date().toISOString(),
                durationMs: Math.round(performance.now() - readStartMono),
                cacheHit: filesRes.cacheHit,
                agentId: agent.id,
                agentName: agent.name,
                tool: 'workspace_read',
                target: `${targeted.length} archivo(s)`,
                status: 'ok',
                summary: `Leídos archivos relevantes para ${specRole}: ${targeted.map((t) => t.path).join(', ')}`,
              });
            }
          }

          if (
            /(software_architect|system_architect|principal_engineer|context_manager|refactoring_specialist|performance_analyst)/.test(
              specRole
            )
          ) {
            const graphStartIso = new Date().toISOString();
            const graphStartMono = performance.now();
            try {
              const codingAgent = new CodingAgent(this.workspace, this.providers, ownerUid, projectPath);
              const depGraphWrapped = inspectionCache
                ? inspectionCache.getDependencyGraph(codingAgent, projectPath, 90)
                : { data: codingAgent.getDependencyGraph(90), cacheHit: false };
              const depGraph = depGraphWrapped.data;
              const nodeNames = Object.keys(depGraph.nodes || {});
              const edgesCount = Array.isArray(depGraph.edges) ? depGraph.edges.length : 0;
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                startedAt: graphStartIso,
                finishedAt: new Date().toISOString(),
                durationMs: Math.round(performance.now() - graphStartMono),
                cacheHit: depGraphWrapped.cacheHit,
                agentId: agent.id,
                agentName: agent.name,
                tool: 'code_graph',
                target: `${nodeNames.length} nodo(s)`,
                status: 'ok',
                summary: `Grafo de dependencias: ${nodeNames.length} archivo(s), ${edgesCount} relación(es)${depGraphWrapped.cacheHit ? ' [caché]' : ''}.`,
              });
              sections.push(
                `GRAFO DE DEPENDENCIAS (${nodeNames.length} archivos, ${edgesCount} aristas): ${nodeNames.slice(0, 15).join(', ')}`
              );
            } catch {
              // ignore graph errors on non-code sandboxes
            }
          }
        }
      } catch {
        // non-blocking
      }
    }

    // Real doc_search across uploaded attachments & documents
    if (
      agent.allowedTools.includes('doc_search') &&
      (options.uploadedRecords.length > 0 || options.docRecords.length > 0)
    ) {
      const docStartIso = new Date().toISOString();
      const docStartMono = performance.now();
      const searchResult = searchDocumentRecords(
        options.instruction,
        options.uploadedRecords,
        options.docRecords,
        { maxHits: 6, maxSnippetChars: 650 }
      );
      if (searchResult.hits.length > 0) {
        sections.push(
          `EVIDENCIA DIRECTA EN DOCUMENTOS (${searchResult.hits.length} fragmento(s) relevantes de ${searchResult.searchedDocs} documento(s) — distinguir hecho extraído de inferencia):\n${searchResult.hits
            .map(
              (h) =>
                `- [${h.filename} · líneas ${h.lineStart}-${h.lineEnd} · score=${h.score}]\n${h.snippet}`
            )
            .join('\n\n')}`
        );
      }
      const docTitles = [
        ...options.uploadedRecords.map((u) => u.filename),
        ...options.docRecords.map((d) => d.filename),
      ];
      logs.push({
        id: `tool-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        startedAt: docStartIso,
        finishedAt: new Date().toISOString(),
        durationMs: Math.round(performance.now() - docStartMono),
        agentId: agent.id,
        agentName: agent.name,
        tool: 'doc_search',
        target: `${docTitles.length} documento(s)`,
        status: 'ok',
        summary: `Búsqueda real en ${docTitles.length} documento(s): ${searchResult.hits.length} extracto(s) relevantes (${docTitles.slice(0, 4).join(', ')}).`,
      });
    }

    // Safe read-only web & repo research + Knowledge RAG + MCP read-only context
    const isResearchRole =
      agent.role === 'researcher' ||
      agent.role === 'analyst' ||
      specRole === 'research_agent';
    if (isResearchRole && agent.allowedTools.includes('doc_search')) {
      const explicitUrls = extractResearchUrls(options.instruction, 2);
      const needsHubResearch =
        this.researchHub && classifyResearchNeed(options.instruction, 'auto', explicitUrls) !== 'none';

      if (this.researchHub && needsHubResearch) {
        const rStartIso = new Date().toISOString();
        const rStartMono = performance.now();
        try {
          const bundle = await this.researchHub.runResearch({
            query: options.instruction,
            mode: 'auto',
            urls: explicitUrls,
            projectPath,
          });
          if (bundle.citations.length > 0) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              startedAt: rStartIso,
              finishedAt: new Date().toISOString(),
              durationMs: Math.round(performance.now() - rStartMono),
              cacheHit: bundle.cacheHits > 0,
              agentId: agent.id,
              agentName: agent.name,
              tool: 'research_hub',
              target: bundle.plan,
              status: 'ok',
              summary: `Investigación (${bundle.plan}): ${bundle.citations.length} fuente(s) en [${bundle.enginesUsed.join(', ')}].`,
            });
            if (bundle.findingsMarkdown) sections.push(bundle.findingsMarkdown);
            if (bundle.untrustedContextBlock) sections.push(bundle.untrustedContextBlock);
          }
        } catch {
          // non-blocking research hub fallback
        }
      } else if (explicitUrls.length > 0) {
        const webResults: Array<{ res: WebResearchFetchResult; cacheHit: boolean }> = [];
        for (const targetUrl of explicitUrls) {
          const wStartIso = new Date().toISOString();
          const wStartMono = performance.now();
          const wrapped = inspectionCache
            ? await inspectionCache.fetchResearchUrl(targetUrl)
            : { data: await webFetchForResearch(targetUrl), cacheHit: false };
          webResults.push({ res: wrapped.data, cacheHit: wrapped.cacheHit });
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            startedAt: wStartIso,
            finishedAt: new Date().toISOString(),
            durationMs: Math.round(performance.now() - wStartMono),
            cacheHit: wrapped.cacheHit,
            agentId: agent.id,
            agentName: agent.name,
            tool: 'web_fetch',
            target: targetUrl,
            status: wrapped.data.ok ? 'ok' : 'error',
            summary: wrapped.data.ok
              ? `Consulta web SSRF-safe OK (${wrapped.data.status}) en ${targetUrl}${wrapped.cacheHit ? ' [caché]' : ''}`
              : `No se pudo leer ${targetUrl}: ${wrapped.data.error || 'error de red'}`,
          });
        }
        const okWeb = webResults.filter((w) => w.res.ok && w.res.excerpt);
        if (okWeb.length > 0) {
          sections.push(
            `EVIDENCIA WEB EXTRAÍDA (SSRF-SAFE, SOLO LECTURA — cita URL exacta, no confundas hechos observados con inferencias):\n${okWeb
              .map(
                (w) =>
                  `- URL: ${w.res.url}${w.res.title ? ` (${w.res.title})` : ''} · obtenido ${w.res.fetchedAt}\n${w.res.excerpt}`
              )
              .join('\n\n')}`
          );
        }
      }
    }

    if (this.knowledgeIndex && agent.allowedTools.includes('doc_search')) {
      try {
        const ragHits = await this.knowledgeIndex.search(options.instruction, {
          ownerUid: options.ownerUid || 'local',
          limit: 4,
          providers: this.providers,
        });
        if (ragHits.length > 0) {
          sections.push(
            `BASE DE CONOCIMIENTO INDEXADA (RAG):\n${ragHits
              .map(
                (h) =>
                  `- [${h.sourceType}] ${h.title} (${h.urlOrPath}) · score ${h.score}: ${h.snippet.slice(0, 500)}`
              )
              .join('\n')}`
          );
        }
      } catch {
        // non-blocking RAG lookup
      }
    }

    if (this.mcpManager) {
      const connectedMcp = this.mcpManager
        .listServers(options.ownerUid || 'local')
        .filter((s) => s.status === 'connected');
      if (connectedMcp.length > 0) {
        sections.push(
          `CONECTORES MCP CONECTADOS (SOLO LECTURA):\n${connectedMcp
            .map(
              (s) =>
                `- ${s.name} (${s.endpointUrl}): ${s.tools.length} herramienta(s), ${s.resources.length} recurso(s)`
            )
            .join('\n')}`
        );
      }
    }

    return {
      contextReport: sections.join('\n\n'),
      logs,
      assetUrls,
      hasErrors,
    };
  }
}
