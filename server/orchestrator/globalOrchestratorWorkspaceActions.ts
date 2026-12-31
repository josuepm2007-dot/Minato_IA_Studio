// GlobalOrchestrator (capa acciones): aplicación de acciones al workspace con guardas de escritura.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { AgentProfile, AgentToolExecutionLog, GlobalAgentExecution, ManualAgentOverride } from '../types.ts';
import { mergeCodeOrTextDocuments, sha256Text, StagedPatchManager } from '../engineering/coordination/integration.ts';
import path from 'node:path';
import { type FileCompletenessReport, inspectFileCompleteness } from '../engineering/incrementalBuilder.ts';
import { validateAgentActionPermission } from '../engineering/agents/catalog.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { isBogusIdentifierFilename } from '../engineering/coordination/integrityInventory.ts';
import { applyIncrementalEditsToText, checkIncrementalReconstructionGuard, checkProtectedRepairPath, isAdditiveFeatureCreationAllowed, resolvePatchFallbackContent } from '../engineering/incrementalRepair.ts';
import { detectPlaceholderOrStubContent, isStandaloneEllipsisPlaceholder, normalizeBrokenMainRouterProvider, normalizeReactDomForFile, validateJsonContent } from '../engineering/codeIntegrity.ts';
import { detectRoundContradictions as detectStackContradictions } from './contradictions.ts';
import { GlobalOrchestratorToolchainsLayer } from './globalOrchestratorToolchains.ts';
import { extractMinatoActions } from './actions.ts';
import {
  checkFileOwnership,
  freezeSharedPlanContract,
  proposeSharedPlanContractChange,
  recordOwnershipBlock,
} from './sharedRunPlan.ts';
import { CONTRACT_ARTIFACT_PATH, parseFrozenContract } from './frozenContract.ts';
import { isMetadataOnlyPath } from '../../shared/runModes.ts';
import {
  assessFullRewrite,
  checkLayerRestrictionWrite,
  convertRewriteToEdits,
  decideFixScopeWrite,
  detectLayerRestriction,
  extractRewriteJustification,
  findUnknownSymbols,
  hasLayerRestriction,
  parseImports,
} from './minimalScopeGuards.ts';
import { extractNamedInstructionPaths } from './autonomousDirector.ts';
import { decideStagedMerge, hashContent } from './coordinationPhysical.ts';
import { evaluateNewFileAgainstBudget } from './fileBudget.ts';

export abstract class GlobalOrchestratorWorkspaceActionsLayer extends GlobalOrchestratorToolchainsLayer {
  protected applyWorkspaceActionsForAgent(
    agent: AgentProfile,
    outputText: string,
    projectPath: string,
    allowWorkspaceWrite: boolean,
    override?: ManualAgentOverride,
    ownerUid = 'local',
    patchManager?: StagedPatchManager,
    taskIdForPatch?: string,
    incrementalOpts?: {
      incrementalMode: boolean;
      authorizedPaths?: string[];
      instruction: string;
      runId?: string;
      sessionId?: string;
      executionId?: string;
      taskId?: string;
      projectId?: string;
      agentBaseSnapshots?: Map<string, { sha256: string | null; content: string | null }>;
      /** Fase 14: plan compartido para hacer cumplir la propiedad de archivos. */
      sharedPlan?: import('../types.ts').SharedRunPlan;
      /** Fase 14.5: modo efectivo de la corrida y si el workspace era greenfield. */
      runMode?: 'create' | 'fix' | 'continue';
      greenfield?: boolean;
      /** Fase 17: hashes ya aplicados (checkpoint) para no duplicar. */
      alreadyAppliedFileHashes?: Record<string, string>;
    }
  ): {
    touched: string[];
    logs: AgentToolExecutionLog[];
    incompleteFiles: Array<{ path: string; report: FileCompletenessReport; content: string }>;
    /** Fase 14.4: reescrituras rechazadas cuya conversión a edits no fue segura. */
    rewriteConversionFailures: Array<{ path: string; reason: string }>;
    /** Fase 14.5: intentos de solo metadatos bloqueados en greenfield. */
    metadataOnlyPaths: string[];
    /** Fase 14.6: parches que no aplicaron (diff mal formado/search ambiguo). */
    patchApplyFailures: Array<{ path: string; reason: string }>;
  } {
    const touched: string[] = [];
    const logs: AgentToolExecutionLog[] = [];
    const incompleteFiles: Array<{
      path: string;
      report: FileCompletenessReport;
      content: string;
    }> = [];
    const rewriteConversionFailures: Array<{ path: string; reason: string }> = [];
    const metadataOnlyPaths: string[] = [];
    const patchApplyFailures: Array<{ path: string; reason: string }> = [];
    const permCheck = validateAgentActionPermission(agent, 'write_workspace');
    const canWrite =
      allowWorkspaceWrite &&
      permCheck.allowed &&
      Boolean(
        override?.canWriteFiles ??
          (agent.canWriteFiles ||
            agent.role === 'developer' ||
            agent.role === 'designer' ||
            agent.role === 'architect')
      );
    const actions = extractMinatoActions(
      outputText,
      canWrite && !incrementalOpts?.incrementalMode
    );
    if (!actions) return { touched, logs, incompleteFiles, rewriteConversionFailures, metadataOnlyPaths, patchApplyFailures };

    if (actions.memory && agent.allowedTools.includes('memory_rw')) {
      this.studioStore.addMemory({
        ownerUid,
        scope: projectPath ? 'project' : 'agent',
        scopeId: projectPath || agent.id,
        title: actions.memory.title,
        content: actions.memory.content,
        tags: actions.memory.tags || [agent.role, 'auto-memory'],
        sourceAgentId: agent.id,
        pinned: false,
      });
      logs.push({
        id: `tool-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        agentId: agent.id,
        agentName: agent.name,
        tool: 'memory_rw',
        target: actions.memory.title,
        status: 'ok',
        summary: `Memoria guardada: ${actions.memory.title}`,
      });
    }

    if ((actions.folders.length > 0 || actions.files.length > 0) && !canWrite) {
      logs.push({
        id: `tool-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        agentId: agent.id,
        agentName: agent.name,
        tool: 'workspace_write',
        status: 'blocked',
        summary:
          'Escritura directa deshabilitada para esta ejecución/agente; los cambios quedaron solo como propuesta.',
      });
      return { touched, logs, incompleteFiles, rewriteConversionFailures, metadataOnlyPaths, patchApplyFailures };
    }

    if (!projectPath) return { touched, logs, incompleteFiles, rewriteConversionFailures, metadataOnlyPaths, patchApplyFailures };

    for (const folder of actions.folders) {
      try {
        this.workspace.safePath(folder, projectPath, false, ownerUid);
        const full = path.resolve(projectPath, ...folder.split(/[\\/]+/).filter(Boolean));
        if (!fs.existsSync(full)) {
          this.workspace.createFolder(folder, true, projectPath, {
            agentId: agent.id,
            agentName: agent.name,
            summary: `Carpeta creada por ${agent.name}: ${folder}`,
            projectId: incrementalOpts?.projectId,
            sessionId: incrementalOpts?.sessionId,
            runId: incrementalOpts?.runId,
            executionId: incrementalOpts?.executionId || incrementalOpts?.runId,
            taskId: incrementalOpts?.taskId || taskIdForPatch,
            source: 'orchestrator',
          }, ownerUid);
        }
      } catch (err: unknown) {
        logs.push({
          id: `tool-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          agentId: agent.id,
          agentName: agent.name,
          tool: 'create_folder',
          target: folder,
          status: 'error',
          summary: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const isSafeDuplicateOrStrayDelete = (normRel: string): boolean => {
      if (isBogusIdentifierFilename(normRel)) return true;
      const hasRootIndexHtml = fs.existsSync(path.join(projectPath, 'index.html'));
      if (hasRootIndexHtml && /^(?:src|app|pages|public)\/index\.html?$/i.test(normRel)) {
        return true;
      }
      if (/^src\/(?:index|main)\.[jt]sx?$/i.test(normRel)) {
        const srcEntries = ['src/main.tsx', 'src/main.ts', 'src/main.jsx', 'src/main.js', 'src/index.tsx', 'src/index.ts', 'src/index.jsx', 'src/index.js']
          .filter((cand) => fs.existsSync(path.join(projectPath, cand)));
        if (srcEntries.length > 1) return true;
      }
      if (/^(?:tailwind|postcss|vite)\.config\.(?:js|cjs|mjs|ts)$/i.test(normRel)) {
        const stem = path.posix.basename(normRel).split('.').slice(0, -1).join('.');
        const matches = ['js', 'cjs', 'mjs', 'ts'].filter((ext) =>
          fs.existsSync(path.join(projectPath, `${stem}.${ext}`))
        );
        if (matches.length > 1) return true;
      }
      const parsed = path.posix.parse(normRel);
      if (/^\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(parsed.ext)) {
        const siblingExts = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
        const existingSiblings = siblingExts.filter((ext) =>
          fs.existsSync(path.join(projectPath, parsed.dir ? `${parsed.dir}/${parsed.name}${ext}` : `${parsed.name}${ext}`))
        );
        if (existingSiblings.length > 1) return true;
      }
      if (patchManager && patchManager.getPatches().some((p) => p.filePath === normRel)) {
        return true;
      }
      return false;
    };

    // Fase 14.3: restricción de capa de la tarea e índice del proyecto para
    // verificar símbolos. Los archivos del mismo lote cuentan como creados
    // en la corrida por su dueño.
    const layerRestriction = detectLayerRestriction(incrementalOpts?.instruction || '');
    let projectIndexCache:
      | { files: string[]; contents: Record<string, string>; deps?: string[] }
      | undefined;
    const getProjectIndex = () => {
      if (projectIndexCache) return projectIndexCache;
      const files: string[] = [];
      const contents: Record<string, string> = {};
      const skipDirs = new Set(['node_modules', '.git', 'dist', 'coverage', '.minato']);
      const walk = (dir: string, rel: string) => {
        if (files.length >= 2000) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
          if (files.length >= 2000) return;
          const childRel = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name), childRel);
          } else if (entry.isFile()) {
            files.push(childRel);
            if (/\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/i.test(entry.name)) {
              try {
                const abs = path.join(dir, entry.name);
                if (fs.statSync(abs).size <= 512 * 1024) {
                  contents[childRel] = fs.readFileSync(abs, 'utf-8');
                }
              } catch { /* contenido no legible: exports no verificables */ }
            }
          }
        }
      };
      walk(projectPath, '');
      for (const item of actions.files) {
        const rel = item.path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
        if (item.action !== 'delete' && !files.includes(rel)) files.push(rel);
        if (item.action !== 'delete' && item.content) contents[rel] = item.content;
      }
      let deps: string[] | undefined;
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(projectPath, 'package.json'), 'utf-8')) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          peerDependencies?: Record<string, string>;
        };
        deps = [
          ...Object.keys(pkg.dependencies || {}),
          ...Object.keys(pkg.devDependencies || {}),
          ...Object.keys(pkg.peerDependencies || {}),
        ];
      } catch { deps = undefined; }
      projectIndexCache = { files, contents, deps };
      return projectIndexCache;
    };

    for (const fileItem of actions.files) {
      try {
        // Reject bogus JS identifier filenames on create/modify
        if (fileItem.action !== 'delete' && isBogusIdentifierFilename(fileItem.path)) {
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'invalid_filename_guard',
            target: fileItem.path,
            status: 'blocked',
            summary: `Nombre de archivo inválido o identificador JS rechazado: ${fileItem.path}`,
          });
          continue;
        }

        // Enforce protected path policy before any disk mutation
        const protectedCheck = checkProtectedRepairPath(fileItem.path, projectPath);
        if (protectedCheck.blocked) {
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'protected_path_guard',
            target: fileItem.path,
            status: 'blocked',
            summary: protectedCheck.reason || `Ruta protegida bloqueada: ${fileItem.path}`,
          });
          continue;
        }

        const normItemPath = fileItem.path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
        // Fase 14.5: en «Crear desde cero» project.json queda fuera del
        // alcance de los agentes constructores y README no cuenta como
        // avance en greenfield: gastar la corrida en metadatos fue el
        // fallo de MINATO INVENTORY PRO. Se bloquea con motivo y el
        // orquestador redirige una vez a archivos de código reales.
        if (
          incrementalOpts?.runMode === 'create' &&
          fileItem.action !== 'delete' &&
          isMetadataOnlyPath(normItemPath)
        ) {
          metadataOnlyPaths.push(normItemPath);
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'metadata_only_guard',
            target: fileItem.path,
            status: 'blocked',
            summary: `«${normItemPath}» son metadatos del proyecto, no código: en modo Crear desde cero no cuenta como avance. Escribe archivos reales de tu capa (frontend/backend/base de datos).`,
          });
          continue;
        }
        // Fase 14.3: «solo frontend» significa solo frontend. Escribir en la
        // capa prohibida se bloquea con motivo visible, nunca en silencio.
        if (hasLayerRestriction(layerRestriction) && fileItem.action !== 'delete') {
          const layerDecision = checkLayerRestrictionWrite(layerRestriction, normItemPath);
          if (!layerDecision.allowed) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'layer_scope_guard',
              target: fileItem.path,
              status: 'blocked',
              summary: layerDecision.reason || `Capa prohibida para "${normItemPath}".`,
            });
            continue;
          }
        }
        // Fase 36: el contrato congelado no se borra en plena corrida;
        // cambiarlo es propuesta + revalidación del firmante.
        if (
          incrementalOpts?.sharedPlan?.frozenContract &&
          normItemPath === CONTRACT_ARTIFACT_PATH &&
          fileItem.action === 'delete'
        ) {
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'frozen_contract_guard',
            target: fileItem.path,
            status: 'blocked',
            summary: `«${normItemPath}» es el contrato congelado de la corrida: no se borra; propón el cambio al firmante para su revalidación.`,
          });
          continue;
        }
        // Fase 14: propiedad real de archivos según el plan compartido.
        // Escribir en el archivo de otro dueño se bloquea y queda registrado.
        if (incrementalOpts?.sharedPlan) {
          const ownership = checkFileOwnership(
            incrementalOpts.sharedPlan,
            agent.id,
            normItemPath
          );
          // Fase 35: la propuesta al dueño ESPERA de verdad. Antes
          // viaProposal dejaba pasar y el proponente escribía directo
          // (merge coordinado) aunque hubiera otro dueño; ahora queda
          // registrada con su contenido y la integra el dueño en su
          // turno o la ronda final de reparación. No se toca disco.
          if (ownership.allowed && ownership.viaProposal) {
            // Fase 36: propuesta sobre el contrato congelado = propuesta
            // de cambio validada contra el esquema, esperando la
            // revalidación del firmante; la versión vigente no cambia.
            if (
              normItemPath === CONTRACT_ARTIFACT_PATH &&
              incrementalOpts.sharedPlan.frozenContract &&
              fileItem.content
            ) {
              proposeSharedPlanContractChange(incrementalOpts.sharedPlan, {
                agentId: agent.id,
                agentName: agent.name,
                content: fileItem.content,
              });
            }
            recordOwnershipBlock(incrementalOpts.sharedPlan, {
              agentId: agent.id,
              agentName: agent.name,
              path: normItemPath,
              ownerName: ownership.ownerName,
              ownerAgentId: ownership.ownerAgentId,
              reason:
                ownership.reason ||
                `"${normItemPath}" es de otro dueño; propuesta registrada sin escritura directa.`,
              proposedContent: fileItem.content || undefined,
              proposedEdits: fileItem.edits?.length ? fileItem.edits : undefined,
              action: fileItem.action,
              proposalOnly: true,
            });
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'file_ownership_proposal',
              target: fileItem.path,
              status: 'ok',
              summary:
                ownership.reason ||
                `Propuesta sobre "${normItemPath}" registrada para su dueño; no se escribió directo.`,
            });
            continue;
          }
          if (!ownership.allowed) {
            recordOwnershipBlock(incrementalOpts.sharedPlan, {
              agentId: agent.id,
              agentName: agent.name,
              path: normItemPath,
              ownerName: ownership.ownerName,
              ownerAgentId: ownership.ownerAgentId,
              reason: ownership.reason || 'Archivo de otro dueño.',
              // Fase 18.1: la propuesta no se pierde; va al dueño.
              proposedContent: fileItem.content || undefined,
              proposedEdits: fileItem.edits?.length ? fileItem.edits : undefined,
              action: fileItem.action,
            });
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'file_ownership_guard',
              target: fileItem.path,
              status: 'blocked',
              summary: ownership.reason || `Archivo de otro dueño bloqueado: ${normItemPath}`,
            });
            continue;
          }
        }
        // Fase 47: presupuesto de archivos. Crear archivos nuevos más
        // allá del techo duro se bloquea con motivo (fusionar en un
        // archivo existente comentado); editar existentes nunca cuenta
        // y un proyecto grande explícito ya trae el techo ampliado.
        if (incrementalOpts?.sharedPlan?.fileBudget && fileItem.action !== 'delete') {
          const budget = incrementalOpts.sharedPlan.fileBudget;
          const isExisting = fs.existsSync(path.join(projectPath, ...normItemPath.split('/')));
          const decision = evaluateNewFileAgainstBudget({
            budget,
            candidatePath: normItemPath,
            isExisting,
          });
          if (decision.decision === 'block') {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'file_budget_guard',
              target: fileItem.path,
              status: 'blocked',
              summary: decision.reason,
            });
            continue;
          }
          if (!isExisting && !budget.reservedNewFiles.includes(normItemPath)) {
            budget.reservedNewFiles.push(normItemPath);
          }
          if (decision.decision === 'warn') {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'file_budget_guard',
              target: fileItem.path,
              status: 'ok',
              summary: decision.reason,
            });
          }
        }
        // Fase 14.9: en modo Arreglar con archivos nombrados, nada de
        // reescribir archivos que la tarea no nombra ni son necesarios
        // (imports directos de los nombrados cuentan como necesarios).
        if (incrementalOpts?.runMode === 'fix' && fileItem.action !== 'delete') {
          const namedPaths = extractNamedInstructionPaths(incrementalOpts.instruction || '');
          if (namedPaths.length > 0) {
            const index = getProjectIndex();
            const necessaryPaths: string[] = [];
            for (const named of namedPaths) {
              const content = index.contents[named];
              if (!content) continue;
              const fromDir = named.split('/').slice(0, -1);
              for (const ref of parseImports(content)) {
                if (!ref.spec.startsWith('.')) continue;
                const parts = [...fromDir];
                for (const seg of ref.spec.split('/')) {
                  if (seg === '.' || seg === '') continue;
                  if (seg === '..') parts.pop();
                  else parts.push(seg);
                }
                const base = parts.join('/');
                for (const cand of [
                  base,
                  `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`,
                  base.replace(/\.(?:js|mjs|cjs)$/i, '.ts'),
                  base.replace(/\.(?:js|mjs|cjs)$/i, '.tsx'),
                  `${base}/index.ts`, `${base}/index.tsx`,
                ]) {
                  if (index.files.includes(cand)) necessaryPaths.push(cand);
                }
              }
            }
            const fixScope = decideFixScopeWrite({
              runMode: 'fix',
              namedPaths,
              necessaryPaths,
              instruction: incrementalOpts.instruction,
              relPath: normItemPath,
            });
            if (!fixScope.allowed) {
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'fix_scope_guard',
                target: fileItem.path,
                status: 'blocked',
                summary: fixScope.reason || `Fuera del alcance nombrado: ${normItemPath}`,
              });
              continue;
            }
          }
        }
        const preTarget = this.workspace.safePath(fileItem.path, projectPath, false, ownerUid);
        const preExists = fs.existsSync(preTarget) && fs.statSync(preTarget).isFile();
        // Fase 14.1: «create» sobre un archivo existente se trata como
        // modificación completa con respaldo previo y escritura atómica
        // (saveFile abajo), nunca como borrado ni creación que pise sin red.
        if (fileItem.action === 'create' && preExists) {
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'create_on_existing_guard',
            target: fileItem.path,
            status: 'ok',
            summary: `"${normItemPath}" ya existía: el create se trató como modificación completa con respaldo automático previo.`,
          });
        }

        let resolvedFileContent = fileItem.content;
        let usedPatchMode = false;
        let convertedEdits: Array<{ search: string; replace: string }> | undefined;
        if (
          fileItem.action !== 'delete' &&
          ((fileItem.edits && fileItem.edits.length > 0) || Boolean(fileItem.diff))
        ) {
          if (!preExists) {
            const reason = `No se puede aplicar parche incremental porque "${normItemPath}" no existe en disco.`;
            patchApplyFailures.push({ path: normItemPath, reason });
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'patch_apply_error',
              target: fileItem.path,
              status: 'error',
              summary: reason,
            });
            continue;
          }
          const origDiskContent = this.workspace.readFile(fileItem.path, projectPath, ownerUid);
          try {
            resolvedFileContent = applyIncrementalEditsToText(
              origDiskContent,
              fileItem.edits,
              fileItem.diff
            );
            usedPatchMode = true;
          } catch (patchErr: unknown) {
            const patchCause =
              patchErr instanceof Error
                ? patchErr.message
                : `No se pudo aplicar edición incremental sobre "${fileItem.path}".`;
            // Fase 9: full-rewrite fallback when the agent also proposed
            // complete, substantial content. The reconstruction/scope
            // guards below still apply to the rewritten content.
            const fallbackContent = resolvePatchFallbackContent(
              origDiskContent,
              fileItem.content
            );
            if (fallbackContent !== null) {
              resolvedFileContent = fallbackContent;
              usedPatchMode = false;
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'patch_fallback_full_rewrite',
                target: fileItem.path,
                status: 'ok',
                summary: `Parche no aplicó (${patchCause}) Se usó el contenido completo propuesto por el agente como reescritura de "${fileItem.path}", sujeto a las guardas de alcance/reconstrucción.`,
              });
            } else {
              // Fase 14.6: el fallo de formato viaja al orquestador para
              // reintentar UNA vez con el motivo exacto en vez de
              // bloquear al agente sin segunda oportunidad.
              const reason = `${patchCause} Sin contenido completo sustancial propuesto, no hubo reescritura de respaldo; no se escribió nada en "${normItemPath}".`;
              patchApplyFailures.push({ path: normItemPath, reason });
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'patch_apply_error',
                target: fileItem.path,
                status: 'error',
                summary: reason,
              });
              continue;
            }
          }
        }

        // Fase 14.3: edit antes que reescritura + símbolos que existen.
        // Solo en modo incremental (proyecto existente); en greenfield la
        // creación completa es el trabajo pedido.
        if (incrementalOpts?.incrementalMode && fileItem.action !== 'delete') {
          const originalForGuards = preExists
            ? this.workspace.readFile(fileItem.path, projectPath, ownerUid)
            : '';
          const rewriteDecision = assessFullRewrite({
            relPath: normItemPath,
            existed: preExists,
            usedPatchMode,
            originalContent: originalForGuards,
            newContent: resolvedFileContent,
            justification: extractRewriteJustification(outputText),
          });
          if (!rewriteDecision.allowed) {
            // Fase 14.4: la guarda convierte, no mata. La reescritura
            // rechazada por cambio chico se convierte en edits puntuales
            // equivalentes y sigue por el mismo camino seguro (propiedad,
            // alcance y símbolos se verifican sobre el resultado; la
            // escritura usa respaldo automático y es atómica). Solo si la
            // conversión no es segura se bloquea y el agente reintenta una
            // vez con el motivo exacto (globalOrchestratorRunStream).
            const conversion = convertRewriteToEdits(
              originalForGuards,
              resolvedFileContent
            );
            let convertedOk = false;
            if (conversion.ok && conversion.edits.length > 0) {
              try {
                const appliedConverted = applyIncrementalEditsToText(
                  originalForGuards,
                  conversion.edits
                );
                convertedOk = appliedConverted === resolvedFileContent;
              } catch {
                convertedOk = false;
              }
            }
            if (convertedOk) {
              convertedEdits = conversion.edits;
              usedPatchMode = true;
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'minimal_scope_rewrite_converted',
                target: fileItem.path,
                status: 'ok',
                summary:
                  `Reescritura completa de "${normItemPath}" convertida automáticamente a ` +
                  `${conversion.edits.length} edit(s) puntual(es) (Fase 14.4): el cambio era solo ` +
                  `${Math.round(rewriteDecision.changedRatio * 100)}% de líneas y el resultado es ` +
                  `idéntico al contenido propuesto. Se aplica como parche incremental con respaldo automático.`,
              });
            } else {
              const failureReason =
                `${rewriteDecision.reason || `Reescritura completa rechazada para "${normItemPath}".`} ` +
                `Conversión automática a edits no segura: ${conversion.reason || 'los edits convertidos no reproducen el contenido propuesto'}. ` +
                `No se escribió nada en "${normItemPath}".`;
              rewriteConversionFailures.push({
                path: normItemPath,
                reason: failureReason,
              });
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'minimal_scope_rewrite_guard',
                target: fileItem.path,
                status: 'blocked',
                summary: failureReason,
              });
              continue;
            }
          }
          if (rewriteDecision.registeredRewrite && rewriteDecision.reason) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'minimal_scope_rewrite_guard',
              target: fileItem.path,
              status: 'ok',
              summary: rewriteDecision.reason,
            });
          }
          if (/\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/i.test(normItemPath)) {
            const index = getProjectIndex();
            const unknownSymbols = findUnknownSymbols({
              relPath: normItemPath,
              content: resolvedFileContent,
              originalContent: preExists ? originalForGuards : undefined,
              existingFiles: index.files,
              fileContents: index.contents,
              declaredDependencies: index.deps,
            });
            if (unknownSymbols.length > 0) {
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'unknown_symbol_guard',
                target: fileItem.path,
                status: 'blocked',
                summary:
                  `Escritura bloqueada en "${normItemPath}": símbolos que no existen en el proyecto: ` +
                  unknownSymbols.map((u) => `${u.symbol} (${u.detail})`).join('; ') +
                  `. Corrige usando lo que sí existe o crea el símbolo en su archivo dueño en esta corrida. No se escribió nada.`,
              });
              continue;
            }
          }
        }

        // Fase 14.6: la guarda de símbolos también cubre diffs/edits
        // sobre archivos existentes fuera del modo incremental
        // (Continuar/Crear sobre scaffold): un diff que introduce
        // apiFetch u otro símbolo inexistente bloquea sin escribir.
        if (
          !incrementalOpts?.incrementalMode &&
          usedPatchMode &&
          preExists &&
          fileItem.action !== 'delete' &&
          /\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/i.test(normItemPath)
        ) {
          const index = getProjectIndex();
          const unknownSymbols = findUnknownSymbols({
            relPath: normItemPath,
            content: resolvedFileContent,
            originalContent: this.workspace.readFile(fileItem.path, projectPath, ownerUid),
            existingFiles: index.files,
            fileContents: index.contents,
            declaredDependencies: index.deps,
          });
          if (unknownSymbols.length > 0) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'unknown_symbol_guard',
              target: fileItem.path,
              status: 'blocked',
              summary:
                `Escritura bloqueada en "${normItemPath}": símbolos que no existen en el proyecto: ` +
                unknownSymbols.map((u) => `${u.symbol} (${u.detail})`).join('; ') +
                `. Corrige usando lo que sí existe o crea el símbolo en su archivo dueño en esta corrida. No se escribió nada.`,
            });
            continue;
          }
        }

        let scopeApprovalGranted = false;
        if (incrementalOpts?.incrementalMode) {
          const existingText = preExists
            ? this.workspace.readFile(fileItem.path, projectPath, ownerUid)
            : '';
          const guard = checkIncrementalReconstructionGuard({
            incrementalMode: true,
            projectPath,
            relPath: normItemPath,
            action: fileItem.action,
            usedPatchMode,
            originalContent: existingText,
            newContent: resolvedFileContent,
            existed: preExists,
            authorizedPaths: incrementalOpts.authorizedPaths,
            instruction: incrementalOpts.instruction,
          });
          if (!guard.allowed && guard.code === 'scope_authorization_guard') {
            // Fase 9: out-of-scope writes are no longer a silent block.
            // A previously approved, single-use approval for this exact
            // target lets the write proceed; otherwise a visible pending
            // approval is created for Autonomous Control and nothing is
            // written while waiting.
            const approvalCategory = fileItem.action === 'delete' ? 'file_delete' : 'file_write';
            let scopeApproved = false;
            if (this.permissionManager) {
              const approved = this.permissionManager
                .listApprovals(ownerUid, 'approved')
                .find(
                  (a) =>
                    a.category === approvalCategory &&
                    a.target === normItemPath &&
                    a.payloadSummary?.scopeAuthorization === true &&
                    !a.consumedAt
                );
              if (approved) {
                scopeApproved = this.permissionManager.consumeApprovedRequest(
                  approved.id,
                  ownerUid,
                  approvalCategory,
                  {
                    singleUse: true,
                    expectedTarget: normItemPath,
                    expectedProjectId: incrementalOpts.projectId,
                    expectedSessionId: incrementalOpts.sessionId,
                  }
                );
                if (scopeApproved) {
                  scopeApprovalGranted = true;
                  logs.push({
                    id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                    timestamp: new Date().toISOString(),
                    agentId: agent.id,
                    agentName: agent.name,
                    tool: 'scope_authorization_approved',
                    target: fileItem.path,
                    status: 'ok',
                    summary: `Escritura fuera de alcance autorizada por aprobación ${approved.id} (un solo uso) para "${normItemPath}".`,
                  });
                }
              }
            }
            if (!scopeApproved) {
              let approvalNote =
                'esperando aprobación: revisa Autonomous Control y vuelve a ejecutar; sin aprobación no se escribió nada';
              if (this.permissionManager) {
                try {
                  const apr = this.permissionManager.requestApproval({
                    ownerUid,
                    taskId: incrementalOpts.taskId || taskIdForPatch,
                    projectId: incrementalOpts.projectId,
                    projectPath,
                    canonicalProjectRoot: projectPath,
                    sessionId: incrementalOpts.sessionId,
                    operationIntent: 'scope_authorization',
                    category: approvalCategory,
                    title: `Autorizar escritura fuera de alcance: ${normItemPath}`,
                    description:
                      `${agent.name} propuso ${fileItem.action} en "${normItemPath}", fuera de las rutas autorizadas ` +
                      `[${(incrementalOpts.authorizedPaths || []).join(', ')}]. ${guard.reason || ''} ` +
                      'Si apruebas, vuelve a ejecutar la tarea: la aprobación es de un solo uso para esta ruta exacta.',
                    target: normItemPath,
                    payloadSummary: {
                      scopeAuthorization: true,
                      agentId: agent.id,
                      action: fileItem.action,
                      authorizedPaths: incrementalOpts.authorizedPaths || [],
                      runId: incrementalOpts.runId,
                      waitingApproval: true,
                    },
                  });
                  approvalNote = `esperando aprobación ${apr.id} en Autonomous Control; sin aprobación no se escribió nada. Si apruebas, vuelve a ejecutar la tarea (aprobación de un solo uso para esta ruta)`;
                } catch (aprErr: unknown) {
                  approvalNote = `esperando aprobación (no se pudo registrar la solicitud: ${aprErr instanceof Error ? aprErr.message : String(aprErr)}); sin aprobación no se escribió nada`;
                }
              }
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'scope_authorization_guard',
                target: fileItem.path,
                status: 'blocked',
                summary: `${guard.reason || `Archivo "${normItemPath}" fuera de alcance.`} Estado: ${approvalNote}.`,
              });
              continue;
            }
          } else if (!guard.allowed) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: guard.code || 'incremental_reconstruction_guard',
              target: fileItem.path,
              status: 'blocked',
              summary:
                guard.reason ||
                `Edición incremental bloqueada para proteger el proyecto existente (${fileItem.path}).`,
            });
            continue;
          }
        }

        // Fase 35 · reserva de creación en el momento de escribir: si
        // otro agente ya creó este archivo en la corrida y tú partías de
        // que no existía (o lo entregas como create), el primer escritor
        // gana y tu versión queda como propuesta al dueño/ronda final.
        // Editar secuencialmente lo que ya leíste (base = contenido
        // actual, action modify) sigue permitido por el merge coordinado.
        if (patchManager && fileItem.action !== 'delete' && preExists) {
          const firstWriterPatch = patchManager
            .getPatches()
            .find(
              (p) =>
                p.filePath === normItemPath &&
                p.agentId !== agent.id &&
                p.action !== 'delete' &&
                p.proposedContent !== resolvedFileContent
            );
          const snapForRace = incrementalOpts?.agentBaseSnapshots?.get(normItemPath);
          const startedFromAbsent = snapForRace !== undefined && snapForRace.sha256 === null;
          const selfIsPlanOwner =
            incrementalOpts?.sharedPlan &&
            checkFileOwnership(incrementalOpts.sharedPlan, agent.id, normItemPath)
              .ownerAgentId === agent.id;
          if (
            firstWriterPatch &&
            (startedFromAbsent || fileItem.action === 'create') &&
            !selfIsPlanOwner
          ) {
            const reason =
              `"${normItemPath}" ya lo creó ${firstWriterPatch.agentId} en esta corrida; ` +
              `el primer escritor gana y la versión de ${agent.name} queda como propuesta, sin sobrescribir.`;
            if (incrementalOpts?.sharedPlan) {
              recordOwnershipBlock(incrementalOpts.sharedPlan, {
                agentId: agent.id,
                agentName: agent.name,
                path: normItemPath,
                ownerName: firstWriterPatch.agentId,
                ownerAgentId: firstWriterPatch.agentId,
                reason,
                proposedContent: resolvedFileContent || undefined,
                proposedEdits: fileItem.edits?.length ? fileItem.edits : undefined,
                action: fileItem.action,
                proposalOnly: true,
              });
            }
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'file_ownership_proposal',
              target: fileItem.path,
              status: incrementalOpts?.sharedPlan ? 'ok' : 'blocked',
              summary: reason,
            });
            continue;
          }
        }

        // Track staged patch & coordinate multi-agent proposals cleanly without silent overwrite or spurious blocks
        if (patchManager) {
          const identicalExisting = patchManager
            .getPatches()
            .find(
              (p) =>
                p.filePath === normItemPath &&
                p.action === fileItem.action &&
                p.proposedContent === resolvedFileContent
            );
          if (identicalExisting) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'patch_idempotent_skip',
              target: fileItem.path,
              status: 'ok',
              summary: `Archivo idéntico ya registrado por ${identicalExisting.agentId}; sin conflicto de contenido.`,
            });
            continue;
          }
          const snapInfo = incrementalOpts?.agentBaseSnapshots?.get(normItemPath);
          const expectedBaseSha =
            usedPatchMode && preExists
              ? sha256Text(this.workspace.readFile(fileItem.path, projectPath, ownerUid))
              : snapInfo
                ? snapInfo.sha256
                : undefined;
          const baseContentForMerge =
            usedPatchMode && preExists
              ? this.workspace.readFile(fileItem.path, projectPath, ownerUid)
              : snapInfo?.content ?? undefined;

          const stageRes = patchManager.stagePatch({
            runId: incrementalOpts?.runId,
            taskId: taskIdForPatch || `${agent.id}-task`,
            agentId: agent.id,
            rootPath: projectPath,
            filePath: fileItem.path,
            action: fileItem.action,
            proposedContent: resolvedFileContent,
            authorizedPaths:
              !scopeApprovalGranted &&
              incrementalOpts?.incrementalMode &&
              incrementalOpts.authorizedPaths?.length &&
              !isAdditiveFeatureCreationAllowed({
                existed: preExists,
                action: fileItem.action,
                instruction: incrementalOpts.instruction,
              })
                ? incrementalOpts.authorizedPaths
                : undefined,
            expectedBaseSha256: expectedBaseSha,
            baseContent: baseContentForMerge ?? undefined,
            edits: convertedEdits ?? fileItem.edits,
            diff: convertedEdits ? undefined : fileItem.diff,
            authorityRootPath: projectPath,
            coordinateProposals: true,
          });
          if (!stageRes.accepted) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'patch_conflict_guard',
              target: fileItem.path,
              status: 'blocked',
              summary: stageRes.reason || `Parche rechazado (${stageRes.code}).`,
            });
            continue;
          }
          if (stageRes.mergedProposal && stageRes.mergedContent !== undefined) {
            resolvedFileContent = stageRes.mergedContent;
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'patch_proposal_merged',
              target: fileItem.path,
              status: 'ok',
              summary:
                stageRes.reason ||
                `Propuesta de ${agent.name} integrada limpiamente sobre "${fileItem.path}" sin sobrescritura destructiva.`,
            });
          }
        }

        const target = this.workspace.safePath(fileItem.path, projectPath, false, ownerUid);
        const exists = fs.existsSync(target) && fs.statSync(target).isFile();

        if (fileItem.action === 'delete') {
          if (!exists) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'delete_file',
              target: fileItem.path,
              status: 'ok',
              summary: `Archivo duplicado o inválido "${fileItem.path}" ya no existía en disco.`,
            });
            continue;
          }
          if (!isSafeDuplicateOrStrayDelete(normItemPath)) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'delete_guard',
              target: fileItem.path,
              status: 'blocked',
              summary: `Eliminación automática bloqueada para "${fileItem.path}" porque no corresponde a un duplicado ni archivo inválido.`,
            });
            continue;
          }
          this.workspace.deleteEntry(
            fileItem.path,
            true,
            projectPath,
            {
              agentId: agent.id,
              agentName: agent.name,
              summary: `${agent.name} eliminó archivo duplicado o inválido ${fileItem.path}`,
              projectId: incrementalOpts?.projectId,
              sessionId: incrementalOpts?.sessionId,
              runId: incrementalOpts?.runId,
              executionId: incrementalOpts?.executionId || incrementalOpts?.runId,
              taskId: incrementalOpts?.taskId || taskIdForPatch,
              source: 'orchestrator',
            },
            ownerUid
          );
          touched.push(fileItem.path);
          if (incrementalOpts?.sharedPlan) {
            const plan = incrementalOpts.sharedPlan;
            plan.ownershipSeq = (plan.ownershipSeq || 0) + 1;
            plan.touchedFileAt = {
              ...(plan.touchedFileAt || {}),
              [normItemPath]: new Date().toISOString(),
            };
            plan.touchedFileSeq = {
              ...(plan.touchedFileSeq || {}),
              [normItemPath]: plan.ownershipSeq,
            };
          }
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'delete_file',
            target: fileItem.path,
            status: 'ok',
            summary: `Eliminado archivo duplicado o inválido ${fileItem.path} (con respaldo previo).`,
          });
          continue;
        }

        // Permanently normalize React 18/19 createRoot/hydrateRoot imports from 'react-dom' -> 'react-dom/client'
        const reactDomNorm = normalizeReactDomForFile(fileItem.path, resolvedFileContent);
        if (reactDomNorm.rewrittenCount > 0) {
          resolvedFileContent = reactDomNorm.code;
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'react_dom_client_guard',
            target: fileItem.path,
            status: 'ok',
            summary: `Normalizado ${reactDomNorm.rewrittenCount} import(s) de createRoot/hydrateRoot desde "react-dom" hacia "react-dom/client".`,
          });
        }

        // Prevent <RouterProvider router={window.__ROUTER__} /> crash when window.__ROUTER__ is never defined
        if (/\.(?:jsx?|mjs|tsx?|mts)$/i.test(fileItem.path)) {
          const routerFix = normalizeBrokenMainRouterProvider(resolvedFileContent);
          if (routerFix.rewritten) {
            resolvedFileContent = routerFix.code;
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'router_provider_guard',
              target: fileItem.path,
              status: 'ok',
              summary: 'Se reemplazó <RouterProvider router={window.__ROUTER__} /> sin inicializar por <App />.',
            });
          }
        }

        const completeness = inspectFileCompleteness(fileItem.path, resolvedFileContent);
        if (!completeness.complete) {
          incompleteFiles.push({
            path: fileItem.path,
            report: completeness,
            content: resolvedFileContent,
          });
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'completeness_guard',
            target: fileItem.path,
            status: 'error',
            summary: `Archivo incompleto/truncado detectado (${completeness.lineCount} líneas): ${completeness.issues.slice(0, 2).join('; ')}`,
          });
        }

        // Case-insensitive & extension-stem collision guard (e.g. prevent creating both Task.ts and task.ts)
        let resolvedTargetPath = fileItem.path;
        let resolvedExists = exists;
        if (!resolvedExists) {
          const targetDir = path.dirname(target);
          const targetBase = path.basename(target);
          const targetBaseLower = targetBase.toLowerCase();
          const isScriptFile = /\.(?:tsx|ts|jsx|js|mjs|cjs)$/i.test(targetBaseLower);
          const targetStemLower = targetBaseLower.replace(/\.(?:tsx|ts|jsx|js|mjs|cjs)$/i, '');
          if (fs.existsSync(targetDir)) {
            const siblings = fs.readdirSync(targetDir);
            const caseSibling = siblings.find(
              (entry) =>
                entry.toLowerCase() === targetBaseLower &&
                entry !== targetBase &&
                fs.statSync(path.join(targetDir, entry)).isFile()
            );
            const stemSibling =
              !caseSibling && isScriptFile
                ? siblings.find((entry) => {
                    const el = entry.toLowerCase();
                    return (
                      /\.(?:tsx|ts|jsx|js|mjs|cjs)$/i.test(el) &&
                      el.replace(/\.(?:tsx|ts|jsx|js|mjs|cjs)$/i, '') === targetStemLower &&
                      entry !== targetBase &&
                      fs.statSync(path.join(targetDir, entry)).isFile()
                    );
                  })
                : undefined;
            const collisionName = caseSibling || stemSibling;
            if (collisionName) {
              const relDir = path.posix.dirname(normItemPath);
              resolvedTargetPath = relDir === '.' ? collisionName : `${relDir}/${collisionName}`;
              resolvedExists = true;
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'case_collision_guard',
                target: fileItem.path,
                status: 'ok',
                summary: `Colisión de nombre evitada: "${fileItem.path}" consolidado en "${resolvedTargetPath}" existente.`,
              });
              if (!completeness.complete) {
                logs.push({
                  id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                  timestamp: new Date().toISOString(),
                  agentId: agent.id,
                  agentName: agent.name,
                  tool: 'completeness_guard',
                  target: resolvedTargetPath,
                  status: 'error',
                  summary: `Se omitió sobrescribir "${resolvedTargetPath}" con una variante incompleta (${fileItem.path}).`,
                });
                continue;
              }
            }
          }
        }

        // Fase 14.5: si un agente reemplaza el package.json del scaffold
        // greenfield, las dependencias declaradas del esqueleto no se
        // pierden (los archivos del scaffold las importan): unión de
        // dependencies/devDependencies, el agente manda en versiones.
        if (
          incrementalOpts?.greenfield &&
          incrementalOpts?.runMode === 'create' &&
          /(^|\/)package\.json$/i.test(resolvedTargetPath) &&
          resolvedExists &&
          !usedPatchMode
        ) {
          try {
            const existingPkg = JSON.parse(
              this.workspace.readFile(resolvedTargetPath, projectPath, ownerUid)
            );
            const proposedPkg = JSON.parse(resolvedFileContent);
            let mergedAny = false;
            for (const key of ['dependencies', 'devDependencies'] as const) {
              const existingDeps = existingPkg?.[key];
              if (existingDeps && typeof existingDeps === 'object') {
                const proposedDeps =
                  proposedPkg[key] && typeof proposedPkg[key] === 'object'
                    ? proposedPkg[key]
                    : {};
                for (const [dep, version] of Object.entries(existingDeps)) {
                  if (!(dep in proposedDeps)) {
                    proposedDeps[dep] = version;
                    mergedAny = true;
                  }
                }
                proposedPkg[key] = proposedDeps;
              }
            }
            if (existingPkg?.minatoScaffold === true && proposedPkg.minatoScaffold !== true) {
              proposedPkg.minatoScaffold = true;
              mergedAny = true;
            }
            if (mergedAny) {
              resolvedFileContent = JSON.stringify(proposedPkg, null, 2) + '\n';
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'scaffold_package_merge',
                target: resolvedTargetPath,
                status: 'ok',
                summary:
                  'package.json del scaffold greenfield fusionado: se conservaron las dependencias declaradas del esqueleto que el agente no incluyó.',
              });
            }
          } catch { /* JSON inválido: lo maneja json_integrity_guard */ }
        }

        // Fase 35 · integración determinista de propuestas en espera:
        // cuando el DUEÑO (o la ronda final, que hereda la propiedad)
        // escribe el archivo, las propuestas registradas de otros
        // agentes se fusionan en su contenido con la fusión coordinada
        // existente. La propuesta esperó; no dependemos de que el modelo
        // dueño la copie a mano ni se pierde si la ignora. Si la fusión
        // no es limpia, manda el contenido del dueño y queda registrado.
        if (incrementalOpts?.sharedPlan) {
          const plan = incrementalOpts.sharedPlan;
          const normalizedForProposals = resolvedTargetPath.replace(/\\/g, '/');
          const isOwnerWriter =
            // Fase 36: el contrato congelado nunca se fusiona solo; una
            // propuesta entra únicamente si el firmante la revalida y
            // vuelve a firmar el artefacto completo.
            normalizedForProposals !== CONTRACT_ARTIFACT_PATH &&
            (plan.sharedFileOwners[normalizedForProposals] === agent.id ||
            checkFileOwnership(plan, agent.id, normalizedForProposals)
              .ownerAgentId === agent.id ||
            plan.tasks
              .find((t) => t.agentId === agent.id)
              ?.ownedPaths.includes(normalizedForProposals));
          if (isOwnerWriter) {
            for (const block of plan.ownershipBlocks) {
              if (
                block.path !== normalizedForProposals ||
                block.agentId === agent.id ||
                !block.proposalOnly ||
                block.integrated ||
                (!block.proposedContent && !block.proposedEdits?.length)
              ) {
                continue;
              }
              let mergedOk = false;
              let mergeReason = '';
              if (block.proposedEdits?.length) {
                try {
                  resolvedFileContent = applyIncrementalEditsToText(
                    resolvedFileContent,
                    block.proposedEdits
                  );
                  mergedOk = true;
                  mergeReason = 'edits de la propuesta aplicados sobre el contenido del dueño';
                } catch (editErr: unknown) {
                  mergeReason =
                    editErr instanceof Error ? editErr.message : String(editErr);
                }
              } else if (block.proposedContent) {
                const mergeAttempt = mergeCodeOrTextDocuments(
                  null,
                  resolvedFileContent,
                  block.proposedContent,
                  normalizedForProposals
                );
                if (mergeAttempt.ok && mergeAttempt.merged !== undefined) {
                  resolvedFileContent = mergeAttempt.merged;
                  mergedOk = true;
                }
                mergeReason = mergeAttempt.reason;
              }
              block.integrated = true;
              logs.push({
                id: `tool-${crypto.randomUUID().slice(0, 8)}`,
                timestamp: new Date().toISOString(),
                agentId: agent.id,
                agentName: agent.name,
                tool: 'file_ownership_proposal_merged',
                target: resolvedTargetPath,
                status: 'ok',
                summary: mergedOk
                  ? `Propuesta de ${block.agentName} sobre "${normalizedForProposals}" integrada por el dueño ${agent.name}: ${mergeReason}`
                  : `Propuesta de ${block.agentName} sobre "${normalizedForProposals}" no fusionable (${mergeReason}); manda el contenido del dueño ${agent.name}.`,
              });
            }
          }
        }

        // Fase 36: el firmante solo escribe el artefacto si el contenido
        // final (con edits aplicados) pasa el esquema del contrato; si
        // no, se bloquea con el error exacto y la versión vigente manda.
        if (
          incrementalOpts?.sharedPlan?.frozenContract &&
          resolvedTargetPath.replace(/\\/g, '/') === CONTRACT_ARTIFACT_PATH
        ) {
          // Solo validar aquí; el congelado en el plan ocurre tras la
          // escritura real (abajo), no antes.
          const verdict = parseFrozenContract(resolvedFileContent);
          if (!verdict.ok) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'frozen_contract_guard',
              target: fileItem.path,
              status: 'blocked',
              summary: `Contrato congelado rechazado, no se escribió «${CONTRACT_ARTIFACT_PATH}»: ${verdict.errors.join('; ')}`,
            });
            continue;
          }
          // Contenido canónico validado: eso es lo que queda en disco.
          if (verdict.canonicalContent) {
            resolvedFileContent = verdict.canonicalContent;
          }
        }

        // Never write standalone ellipsis or comment/prose placeholder stubs to disk
        const stubCheck = detectPlaceholderOrStubContent(resolvedTargetPath, resolvedFileContent);
        if (isStandaloneEllipsisPlaceholder(resolvedFileContent) || stubCheck.isPlaceholder) {
          if (!incompleteFiles.some((f) => f.path === resolvedTargetPath)) {
            incompleteFiles.push({
              path: resolvedTargetPath,
              report: completeness,
              content: resolvedFileContent,
            });
          }
          logs.push({
            id: `tool-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            agentId: agent.id,
            agentName: agent.name,
            tool: 'json_integrity_guard',
            target: resolvedTargetPath,
            status: 'error',
            summary: `Se bloqueó escribir "${resolvedTargetPath}": ${stubCheck.reason || 'placeholder vacío/truncado ("...")'}.`,
          });
          continue;
        }

        // Guard ALL JSON files (package.json, tsconfig.json, etc.) — new OR existing —
        // against corrupt, truncated, or placeholder overwrites/creations
        if (/\.json$/i.test(resolvedTargetPath)) {
          const jsonCheck = validateJsonContent(resolvedTargetPath, resolvedFileContent);
          if (!jsonCheck.valid) {
            if (!incompleteFiles.some((f) => f.path === resolvedTargetPath)) {
              incompleteFiles.push({
                path: resolvedTargetPath,
                report: completeness,
                content: resolvedFileContent,
              });
            }
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'json_integrity_guard',
              target: resolvedTargetPath,
              status: 'error',
              summary: resolvedExists
                ? `Se protegió "${resolvedTargetPath}" contra sobrescritura JSON inválida/truncada (${jsonCheck.error || 'JSON inválido'}).`
                : `Se bloqueó crear "${resolvedTargetPath}" con JSON inválido/truncado (${jsonCheck.error || 'JSON inválido'}).`,
            });
            continue;
          }
        }

        // Fase 17: fusión validada desde staging. Lo que no pasa
        // propiedad/base/checkpoint NO se fusiona: bloqueado honesto.
        {
          const normalized = resolvedTargetPath.replace(/\\/g, '/');
          const currentHash = resolvedExists && fs.existsSync(target)
            ? hashContent(fs.readFileSync(target, 'utf8'))
            : null;
          const merge = decideStagedMerge({
            write: {
              agentId: agent.id,
              path: normalized,
              contentHash: hashContent(resolvedFileContent),
              // Fase 35: sin snapshot = undefined (no se sabe); snapshot
              // con sha null = no existía al empezar (carrera de
              // creación si ahora existe con otro contenido).
              baseHash: incrementalOpts?.agentBaseSnapshots?.has(normalized)
                ? incrementalOpts.agentBaseSnapshots.get(normalized)!.sha256
                : undefined,
            },
            // La propuesta al dueño ya no llega aquí: espera registrada
            // (Fase 35). Esto queda como red si el dueño compartido es otro.
            ownerAgentId:
              incrementalOpts?.sharedPlan?.sharedFileOwners?.[normalized] &&
              incrementalOpts.sharedPlan.sharedFileOwners[normalized] !== agent.id
                ? incrementalOpts.sharedPlan.sharedFileOwners[normalized]
                : undefined,
            currentHash,
            alreadyAppliedHashes: incrementalOpts?.alreadyAppliedFileHashes,
          });
          if (!merge.merge) {
            logs.push({
              id: `tool-${crypto.randomUUID().slice(0, 8)}`,
              timestamp: new Date().toISOString(),
              agentId: agent.id,
              agentName: agent.name,
              tool: 'staging_merge_guard',
              target: resolvedTargetPath,
              status: merge.reason.includes('ya se aplicó') ? 'ok' : 'blocked',
              summary: `Fusión desde staging rechazada para "${resolvedTargetPath}": ${merge.reason}.`,
            });
            continue;
          }
        }

        if (resolvedExists) {
          this.workspace.saveFile(resolvedTargetPath, resolvedFileContent, true, projectPath, {
            agentId: agent.id,
            agentName: agent.name,
            summary: `${agent.name} actualizó ${resolvedTargetPath}${usedPatchMode ? ' (parche incremental)' : ''}`,
            projectId: incrementalOpts?.projectId,
            sessionId: incrementalOpts?.sessionId,
            runId: incrementalOpts?.runId,
            executionId: incrementalOpts?.executionId || incrementalOpts?.runId,
            taskId: incrementalOpts?.taskId || taskIdForPatch,
            source: 'orchestrator',
          }, ownerUid);
        } else {
          this.workspace.createFile(resolvedTargetPath, resolvedFileContent, true, projectPath, {
            agentId: agent.id,
            agentName: agent.name,
            summary: `${agent.name} creó ${resolvedTargetPath}`,
            projectId: incrementalOpts?.projectId,
            sessionId: incrementalOpts?.sessionId,
            runId: incrementalOpts?.runId,
            executionId: incrementalOpts?.executionId || incrementalOpts?.runId,
            taskId: incrementalOpts?.taskId || taskIdForPatch,
            source: 'orchestrator',
          }, ownerUid);
        }
        touched.push(resolvedTargetPath);
        if (incrementalOpts?.sharedPlan) {
          const plan = incrementalOpts.sharedPlan;
          const stampedPath = resolvedTargetPath.replace(/\\/g, '/');
          plan.ownershipSeq = (plan.ownershipSeq || 0) + 1;
          plan.touchedFileAt = {
            ...(plan.touchedFileAt || {}),
            [stampedPath]: new Date().toISOString(),
          };
          plan.touchedFileSeq = {
            ...(plan.touchedFileSeq || {}),
            [stampedPath]: plan.ownershipSeq,
          };
          // Fase 36: artefacto escrito por el firmante = contrato
          // congelado en el plan (versión + hash para los consumidores).
          if (stampedPath === CONTRACT_ARTIFACT_PATH && plan.frozenContract) {
            freezeSharedPlanContract(plan, {
              agentId: agent.id,
              content: resolvedFileContent,
            });
          }
        }
        logs.push({
          id: `tool-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          agentId: agent.id,
          agentName: agent.name,
          tool: resolvedExists ? 'save_file' : 'create_file',
          target: resolvedTargetPath,
          status: completeness.complete ? 'ok' : 'error',
          summary: `${resolvedExists ? 'Actualizado' : 'Creado'} ${resolvedTargetPath} con respaldo automático${completeness.complete ? '' : ' (requiere continuación)'}.`,
        });
      } catch (err: unknown) {
        logs.push({
          id: `tool-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          agentId: agent.id,
          agentName: agent.name,
          tool: 'workspace_write',
          target: fileItem.path,
          status: 'error',
          summary: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return { touched, logs, incompleteFiles, rewriteConversionFailures, metadataOnlyPaths, patchApplyFailures };
  }

  protected async withFileWriteLock<T>(
    fileKey: string,
    fn: () => Promise<T> | T
  ): Promise<T> {
    const prev = this.fileWriteLocks.get(fileKey) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => gate, () => gate);
    this.fileWriteLocks.set(fileKey, chained);
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.fileWriteLocks.get(fileKey) === chained) {
        this.fileWriteLocks.delete(fileKey);
      }
    }
  }

  protected async applyWorkspaceActionsForAgentLocked(
    agent: AgentProfile,
    outputText: string,
    projectPath: string,
    allowWorkspaceWrite: boolean,
    override?: ManualAgentOverride,
    ownerUid = 'local',
    patchManager?: StagedPatchManager,
    taskIdForPatch?: string,
    incrementalOpts?: {
      incrementalMode: boolean;
      authorizedPaths?: string[];
      instruction: string;
      runId?: string;
      sessionId?: string;
      executionId?: string;
      taskId?: string;
      projectId?: string;
      agentBaseSnapshots?: Map<string, { sha256: string | null; content: string | null }>;
      /** Fase 14: plan compartido para hacer cumplir la propiedad de archivos. */
      sharedPlan?: import('../types.ts').SharedRunPlan;
      /** Fase 14.5: modo efectivo de la corrida y si el workspace era greenfield. */
      runMode?: 'create' | 'fix' | 'continue';
      greenfield?: boolean;
      /** Fase 17: hashes ya aplicados (checkpoint) para no duplicar. */
      alreadyAppliedFileHashes?: Record<string, string>;
    }
  ): Promise<{
    touched: string[];
    logs: AgentToolExecutionLog[];
    incompleteFiles: Array<{ path: string; report: FileCompletenessReport; content: string }>;
    rewriteConversionFailures: Array<{ path: string; reason: string }>;
    /** Fase 14.5: intentos de solo metadatos bloqueados en greenfield. */
    metadataOnlyPaths: string[];
    /** Fase 14.6: parches que no aplicaron (diff mal formado/search ambiguo). */
    patchApplyFailures: Array<{ path: string; reason: string }>;
  }> {
    const permCheck = validateAgentActionPermission(agent, 'write_workspace');
    const canWrite =
      allowWorkspaceWrite &&
      permCheck.allowed &&
      Boolean(
        override?.canWriteFiles ??
          (agent.canWriteFiles ||
            agent.role === 'developer' ||
            agent.role === 'designer' ||
            agent.role === 'architect')
      );
    const previewActions = extractMinatoActions(
      outputText,
      canWrite && !incrementalOpts?.incrementalMode
    );
    const rawFileKeys = previewActions?.files?.map((f) =>
      `${projectPath || 'default'}::${path.normalize(f.path).replace(/\\/g, '/')}`
    ) || [];
    const sortedKeys = Array.from(new Set(rawFileKeys)).sort();

    const run = () =>
      this.applyWorkspaceActionsForAgent(
        agent,
        outputText,
        projectPath,
        allowWorkspaceWrite,
        override,
        ownerUid,
        patchManager,
        taskIdForPatch,
        incrementalOpts
      );

    if (sortedKeys.length === 0) {
      return run();
    }
    const acquireAll = async (idx: number): Promise<ReturnType<typeof run>> => {
      if (idx >= sortedKeys.length) return run();
      return this.withFileWriteLock(sortedKeys[idx], () => acquireAll(idx + 1));
    };
    return acquireAll(0);
  }

  protected detectRoundContradictions(
    executions: GlobalAgentExecution[],
    auditorHasErrors: boolean
  ): string[] {
    const contradictions: string[] = [...detectStackContradictions(executions)];
    const failed = executions.filter(
      (e) => e.status === 'error' || e.status === 'blocked'
    );
    if (failed.length > 0) {
      contradictions.push(
        `${failed.length} agente(s) no completaron su parte (${failed.map((f) => f.agentName).join(', ')}).`
      );
    }
    const auditorExec = executions.find((e) => e.role === 'auditor');
    const devExec = executions.find((e) => e.role === 'developer');
    if (auditorHasErrors && devExec && devExec.status === 'completed') {
      contradictions.push(
        'El Auditor detectó errores técnicos o fallos en pruebas/compilación tras los cambios del Programador; requiere corrección.'
      );
    }
    if (
      auditorExec &&
      auditorExec.status === 'completed' &&
      /(vulnerabilidad|error crítico|bloqueante|falla|rechaz|incompleto|no compila)/i.test(
        auditorExec.output
      )
    ) {
      contradictions.push(
        'El Auditor reportó hallazgos críticos o bloqueantes pendientes de resolución antes de dar el resultado por cerrado.'
      );
    }
    return Array.from(new Set(contradictions));
  }
}
