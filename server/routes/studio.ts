import { Router } from 'express';
import { z } from 'zod';
import type { KnowledgeIndex } from '../capabilities/knowledgeIndex.ts';
import type { CommunityQuotaManager } from '../community/quotaManager.ts';
import { redactSecrets } from '../cryptoVault.ts';
import type { ExecutionHistoryStore } from '../executionHistory.ts';
import type { GlobalOrchestrator } from '../orchestrator.ts';
import type { ProviderRegistry } from '../providers.ts';
import {
  listProviderAdapters,
  type ProviderScorecardSummary,
} from '../providers/adapters.ts';
import { resolveOwnerUid } from '../security.ts';
import fs from 'node:fs';
import { generateMediaImage } from '../media.ts';
import { importGitHubRepository } from '../repos.ts';
import type { WorkspaceManager } from '../workspace.ts';
import {
  DOCUMENTS_MAX,
  DOCUMENT_VERSIONS_MAX,
  type StudioStore,
} from '../studioStore.ts';
import {
  KNOWLEDGE_MAX_CHUNKS,
  KNOWLEDGE_MAX_EMBEDDED_CHUNKS,
} from '../capabilities/knowledgeIndex.ts';
import { DEFAULT_VALIDATION_RULES } from '../defaultFileFormats.ts';
import type { StoredDocumentItem } from '../types.ts';
import type { MemoryScope, MemoryTier } from '../types.ts';
import {
  memoryCreateSchema,
  memoryUpdateSchema,
  parseWithSchema,
  studioSettingsUpdateSchema,
} from '../validation.ts';

const documentCreateSchema = z.object({
  filename: z.string().trim().min(1).max(180),
  format: z.enum(['md', 'txt', 'json']).default('md'),
  content: z.string().max(400_000),
  author: z.string().trim().max(120).optional(),
  authorType: z.enum(['user', 'agent', 'system']).optional(),
  projectPath: z.string().trim().max(500).optional(),
  summary: z.string().trim().max(240).optional(),
});

const documentUpdateSchema = z.object({
  filename: z.string().trim().min(1).max(180).optional(),
  content: z.string().max(400_000),
  author: z.string().trim().max(120).optional(),
  authorType: z.enum(['user', 'agent', 'system']).optional(),
  summary: z.string().trim().max(240).optional(),
});

const documentRestoreSchema = z.object({
  version: z.coerce.number().int().min(1),
  author: z.string().trim().max(120).optional(),
});

const taskReassignSchema = z.object({
  agentIds: z.array(z.string().trim().min(1).max(100)).min(1).max(40),
});

export function createStudioRouter(
  studioStore: StudioStore,
  orchestrator: GlobalOrchestrator,
  providers?: ProviderRegistry,
  communityQuota?: CommunityQuotaManager,
  knowledgeIndex?: KnowledgeIndex,
  executionHistory?: ExecutionHistoryStore,
  workspace?: WorkspaceManager
): Router {
  const router = Router();

  // Fase 21: reindexar RAG al crear/editar/restaurar; nunca responder con
  // la versión vieja. Sin texto, se retira del índice y se avisa.
  const reindexDocument = async (
    doc: StoredDocumentItem,
    ownerUid: string
  ): Promise<{
    indexedChunks: number;
    chunksTruncated: boolean;
    notice: string;
  } | null> => {
    if (!knowledgeIndex) return null;
    try {
      if (!doc.extractedText?.trim()) {
        knowledgeIndex.removeSource(`doc:${doc.id}`, ownerUid);
        return {
          indexedChunks: 0,
          chunksTruncated: false,
          notice: `«${doc.filename}» sin texto extraíble: no se puede buscar en RAG.`,
        };
      }
      const stats = await knowledgeIndex.indexSource({
        ownerUid,
        sourceId: `doc:${doc.id}`,
        sourceType: 'document',
        title: doc.filename,
        urlOrPath: doc.filename,
        text: doc.extractedText,
        providers,
      });
      return {
        indexedChunks: stats.indexedChunks,
        chunksTruncated: stats.chunksTruncated,
        notice: stats.chunksTruncated
          ? `Indexado en RAG: ${doc.filename} (${stats.indexedChunks} fragmentos, tope ${KNOWLEDGE_MAX_CHUNKS}: el resto del texto quedó fuera del índice).`
          : `Indexado en RAG: ${doc.filename} (${stats.indexedChunks} fragmentos).`,
      };
    } catch {
      return {
        indexedChunks: 0,
        chunksTruncated: false,
        notice: `No se pudo reindexar «${doc.filename}» en RAG; pulsa RAG para reintentar.`,
      };
    }
  };

  // Fase 21: expulsados por el tope de 180 salen también del RAG y se avisan.
  const collectEvicted = (ownerUid: string): string[] => {
    const evicted = studioStore.drainEvictedDocuments();
    for (const old of evicted) {
      knowledgeIndex?.removeSource(`doc:${old.id}`, old.ownerUid || ownerUid);
    }
    return evicted.map((d) => d.filename);
  };

  const documentLimits = (ownerUid: string) => ({
    maxDocuments: DOCUMENTS_MAX,
    totalDocuments: studioStore.listDocuments('', ownerUid).length,
    maxVersions: DOCUMENT_VERSIONS_MAX,
    maxTextChars: DEFAULT_VALIDATION_RULES.maxTextExtractChars,
    maxChunksPerDocument: KNOWLEDGE_MAX_CHUNKS,
    maxEmbeddedChunks: KNOWLEDGE_MAX_EMBEDDED_CHUNKS,
  });

  // --- Studio Settings ---
  router.get('/settings', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    res.json({ settings: studioStore.getSettings(ownerUid) });
  });

  router.patch('/settings', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(studioSettingsUpdateSchema, req.body || {});
      const settings = studioStore.updateSettings(parsed, ownerUid);
      res.json({ settings });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // --- Documents Library ---
  router.get('/documents', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({
      documents: studioStore.listDocuments(q, ownerUid),
      limits: documentLimits(ownerUid),
    });
  });

  router.post('/documents', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(documentCreateSchema, req.body || {});
      if (parsed.format === 'json') {
        JSON.parse(parsed.content || '{}');
      }
      const docItem = studioStore.createEditableDocument({
        ownerUid,
        ...parsed,
      });
      executionHistory?.record({
        ownerUid,
        source: 'documents',
        agentName: docItem.author || 'Usuario',
        operation: `Documento creado: ${docItem.filename} (v1)`,
        componentOrFile: docItem.filename,
        projectPath: docItem.projectPath,
        providerName: 'local',
        modelId: 'minato-doc-editor',
        status: 'completed',
        severity: 'info',
      });
      const evictedDocuments = collectEvicted(ownerUid);
      const rag = await reindexDocument(docItem, ownerUid);
      res.status(201).json({
        ok: true,
        document: docItem,
        documents: studioStore.listDocuments('', ownerUid),
        limits: documentLimits(ownerUid),
        evictedDocuments,
        rag,
        notice: [
          rag?.notice,
          evictedDocuments.length > 0
            ? `Tope de ${DOCUMENTS_MAX} documentos: salió de la biblioteca ${evictedDocuments.join(', ')} (también de RAG).`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.patch('/documents/:id', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(documentUpdateSchema, req.body || {});
      const existing = studioStore.getDocument(req.params.id, ownerUid);
      if (!existing) {
        res.status(404).json({ error: 'Documento no encontrado.' });
        return;
      }
      if (existing.editableFormat === 'json' || existing.filename.toLowerCase().endsWith('.json')) {
        JSON.parse(parsed.content || '{}');
      }
      const updated = studioStore.updateDocumentContent({
        id: existing.id,
        ownerUid,
        ...parsed,
      });
      if (!updated) {
        res.status(404).json({ error: 'Documento no encontrado.' });
        return;
      }
      executionHistory?.record({
        ownerUid,
        source: 'documents',
        agentName: updated.author || 'Usuario',
        operation: `Documento editado: ${updated.filename} (v${updated.version || 1})`,
        componentOrFile: updated.filename,
        projectPath: updated.projectPath,
        providerName: 'local',
        modelId: 'minato-doc-editor',
        status: 'completed',
        severity: 'info',
      });
      const rag = await reindexDocument(updated, ownerUid);
      res.json({
        ok: true,
        document: updated,
        documents: studioStore.listDocuments('', ownerUid),
        limits: documentLimits(ownerUid),
        rag,
        notice: rag?.notice || '',
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.get('/documents/:id/versions', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const docItem = studioStore.getDocument(req.params.id, ownerUid);
    if (!docItem) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    res.json({
      ok: true,
      id: docItem.id,
      filename: docItem.filename,
      currentVersion: docItem.version || 1,
      versions: docItem.versions || [],
    });
  });

  router.post('/documents/:id/restore', async (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(documentRestoreSchema, req.body || {});
      const updated = studioStore.restoreDocumentVersion({
        id: req.params.id,
        ownerUid,
        version: parsed.version,
        author: parsed.author,
      });
      if (!updated) {
        res.status(404).json({ error: 'Documento o versión no encontrada.' });
        return;
      }
      executionHistory?.record({
        ownerUid,
        source: 'documents',
        agentName: updated.author || 'Usuario',
        operation: `Versión restaurada: ${updated.filename} -> v${parsed.version} (nueva v${updated.version})`,
        componentOrFile: updated.filename,
        projectPath: updated.projectPath,
        providerName: 'local',
        modelId: 'minato-doc-editor',
        status: 'recovered',
        recovered: true,
        severity: 'info',
      });
      const rag = await reindexDocument(updated, ownerUid);
      res.json({
        ok: true,
        document: updated,
        documents: studioStore.listDocuments('', ownerUid),
        limits: documentLimits(ownerUid),
        rag,
        notice: rag?.notice || '',
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.get('/documents/:id/download', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const docItem = studioStore.getDocument(req.params.id, ownerUid);
    if (!docItem) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    const rawFormat = String(
      req.query.format || (docItem.original ? 'original' : docItem.editableFormat || 'txt')
    ).toLowerCase();
    // Fase 21: descargar el archivo original tal cual se subió.
    if (rawFormat === 'original') {
      const originalPath = studioStore.getDocumentOriginalPath(docItem);
      if (!docItem.original || !originalPath) {
        res.status(404).json({
          error:
            'Este documento no tiene original guardado (es anterior a la Fase 21 o se creó en el editor). Descarga el texto extraído en .txt/.md/.json.',
        });
        return;
      }
      const safeOriginal = docItem.original.filename.replace(/["\r\n]/g, '') || 'documento';
      res.setHeader(
        'Content-Type',
        docItem.original.mimeType || 'application/octet-stream'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeOriginal}"`
      );
      res.send(fs.readFileSync(originalPath));
      return;
    }
    const safeBase = docItem.filename.replace(/\.(md|txt|json)$/i, '').replace(/["\r\n]/g, '') || 'documento';
    if (rawFormat === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.json"`);
      res.send(
        docItem.filename.toLowerCase().endsWith('.json')
          ? docItem.extractedText
          : JSON.stringify(
              {
                filename: docItem.filename,
                version: docItem.version || 1,
                updatedAt: docItem.updatedAt || docItem.createdAt,
                author: docItem.author || 'Sistema',
                content: docItem.extractedText,
              },
              null,
              2
            )
      );
      return;
    }
    const ext = rawFormat === 'md' ? 'md' : 'txt';
    res.setHeader('Content-Type', ext === 'md' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.${ext}"`);
    res.send(docItem.extractedText || '');
  });

  router.delete('/documents/:id', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const existing = studioStore.getDocument(req.params.id, ownerUid);
    const ok = studioStore.deleteDocument(req.params.id, ownerUid);
    if (!ok) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    knowledgeIndex?.removeSource(`doc:${req.params.id}`, ownerUid);
    executionHistory?.record({
      ownerUid,
      source: 'documents',
      agentName: 'Usuario',
      operation: `Documento eliminado: ${existing?.filename || req.params.id}`,
      componentOrFile: existing?.filename,
      providerName: 'local',
      modelId: 'minato-doc-editor',
      status: 'completed',
      severity: 'warning',
    });
    res.json({ ok: true, documents: studioStore.listDocuments('', ownerUid) });
  });

  // --- Scoped Memory ---
  router.get('/memory', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const scope =
      typeof req.query.scope === 'string' && req.query.scope
        ? (req.query.scope as MemoryScope)
        : undefined;
    const tier =
      typeof req.query.tier === 'string' && req.query.tier
        ? (req.query.tier as MemoryTier)
        : undefined;
    const scopeId =
      typeof req.query.scopeId === 'string' ? req.query.scopeId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ items: studioStore.listMemory({ scope, scopeId, tier, q, ownerUid }) });
  });

  router.get('/memory/search', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const scope =
      typeof req.query.scope === 'string' && req.query.scope
        ? (req.query.scope as MemoryScope)
        : undefined;
    const tier =
      typeof req.query.tier === 'string' && req.query.tier
        ? (req.query.tier as MemoryTier)
        : undefined;
    const scopeId =
      typeof req.query.scopeId === 'string' ? req.query.scopeId : undefined;
    const results = studioStore.searchMemory(q, {
      scope,
      scopeId,
      tier,
      limit: 25,
      ownerUid,
    });
    res.json({ results });
  });

  router.post('/memory', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(memoryCreateSchema, req.body || {});
      const item = studioStore.addMemory({
        ownerUid,
        scope: parsed.scope,
        scopeId: parsed.scopeId || (parsed.scope === 'global' ? 'global' : ''),
        tier: parsed.tier,
        title: parsed.title,
        content: parsed.content,
        tags: parsed.tags,
        sourceAgentId: parsed.sourceAgentId,
        pinned: parsed.pinned,
      });
      res.json({ item });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.patch('/memory/:id', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(memoryUpdateSchema, req.body || {});
      const item = studioStore.updateMemory(req.params.id, parsed, ownerUid);
      if (!item) {
        res.status(404).json({ error: 'Elemento de memoria no encontrado.' });
        return;
      }
      res.json({ item });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/memory/:id', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const ok = studioStore.deleteMemory(req.params.id, ownerUid);
    if (!ok) {
      res.status(404).json({ error: 'Elemento de memoria no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Tasks Center ---
  // Fase 23: botones que cumplen. Pausar/reanudar/cancelar hablan con el
  // motor real (orchestrator); si no hay ejecución viva detrás, 409 claro
  // en vez de cambiar solo la etiqueta. Reintentar re-ejecuta de verdad
  // donde quedan datos (imagen con prompt, repo con URL) creando una
  // tarea nueva declarada; sin datos, 409 honesto, nada de cola zombi.
  router.get('/tasks', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const meta = studioStore.tasksMeta(ownerUid);
    res.json({ tasks: studioStore.listTasks(meta.max, ownerUid), ...meta });
  });

  const taskRunId = (task: { meta?: Record<string, unknown> }): string =>
    typeof task.meta?.runId === 'string' ? task.meta.runId : '';

  router.post('/tasks/:id/cancel', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const task = studioStore.getTask(req.params.id, ownerUid);
    if (!task) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    if (['completed', 'failed', 'cancelled'].includes(task.status)) {
      res.status(409).json({ error: `La tarea ya terminó (${task.status}); no hay nada que cancelar.` });
      return;
    }
    const runId = taskRunId(task);
    const stoppedLive = runId ? orchestrator.cancelRun(runId, undefined, true, ownerUid) : false;
    const updated = studioStore.upsertTask({
      ...task,
      ownerUid,
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      durationMs: Math.max(0, Date.now() - Date.parse(task.startedAt)),
      error: stoppedLive
        ? 'Cancelada desde el Centro de Tareas: la ejecución viva se detuvo.'
        : 'Cancelada desde el Centro de Tareas: no había ejecución viva detrás.',
    });
    executionHistory?.record({
      ownerUid,
      source: 'tasks',
      taskId: updated.id,
      agentName: 'Centro de Tareas',
      operation: `Tarea cancelada: ${updated.title}`,
      providerName: 'local',
      modelId: 'task-coordinator',
      status: 'cancelled',
      severity: 'warning',
    });
    res.json({ task: updated, stoppedLive });
  });

  router.post('/tasks/:id/pause', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const task = studioStore.getTask(req.params.id, ownerUid);
    if (!task) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    const runId = taskRunId(task);
    const pausedLive = runId ? orchestrator.pauseRun(runId, ownerUid) : false;
    if (!pausedLive) {
      res.status(409).json({
        error:
          'No se puede pausar: no hay una ejecución viva de Chat Global detrás de esta tarea. La etiqueta no se cambió.',
      });
      return;
    }
    const updated = studioStore.upsertTask({ ...task, ownerUid, status: 'paused' });
    executionHistory?.record({
      ownerUid,
      source: 'tasks',
      taskId: updated.id,
      agentName: 'Centro de Tareas',
      operation: `Tarea pausada (motor detenido): ${updated.title}`,
      providerName: 'local',
      modelId: 'task-coordinator',
      status: 'pending',
      severity: 'info',
    });
    res.json({ task: updated, pausedLive });
  });

  router.post('/tasks/:id/resume', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const task = studioStore.getTask(req.params.id, ownerUid);
    if (!task) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    const runId = taskRunId(task);
    const resumedLive = runId ? orchestrator.resumePausedRun(runId, ownerUid) : false;
    if (!resumedLive) {
      res.status(409).json({
        error:
          'No se puede reanudar: no hay una ejecución pausada viva detrás (pudo interrumpirse al reiniciar). En Chat Global usa «Terminar lo pendiente» si la sesión lo ofrece.',
      });
      return;
    }
    const updated = studioStore.upsertTask({
      ...task,
      ownerUid,
      status: 'running',
      error: undefined,
    });
    executionHistory?.record({
      ownerUid,
      source: 'tasks',
      taskId: updated.id,
      agentName: 'Centro de Tareas',
      operation: `Tarea reanudada (motor en marcha): ${updated.title}`,
      providerName: 'local',
      modelId: 'task-coordinator',
      status: 'running',
      severity: 'info',
    });
    res.json({ task: updated, resumedLive });
  });

  router.post('/tasks/:id/retry', async (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const task = studioStore.getTask(req.params.id, ownerUid);
    if (!task) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    if (!['failed', 'cancelled', 'needs_intervention'].includes(task.status)) {
      res.status(409).json({ error: `Solo se reintenta una tarea fallida, cancelada o interrumpida (esta está ${task.status}).` });
      return;
    }
    try {
      // Reintento = tarea NUEVA que re-ejecuta de verdad; la original
      // queda como historial. Se declara en la respuesta y en pantalla.
      if (task.type === 'image_gen' && typeof task.meta?.prompt === 'string' && task.meta.prompt) {
        if (!providers) {
          res.status(409).json({ error: 'Proveedores no disponibles para regenerar la imagen.' });
          return;
        }
        const allowPaid = Boolean((req.body as { confirmPaid?: unknown })?.confirmPaid);
        const result = await generateMediaImage(
          {
            prompt: task.meta.prompt,
            providerName: String(task.meta.providerName || 'Pollinations'),
            modelId: String(task.meta.modelId || 'flux'),
            aspectRatio: String(task.meta.aspectRatio || '1:1'),
            width: 0,
            height: 0,
            allowPaid,
            ownerUid,
          },
          providers,
          studioStore
        );
        res.json({
          task: result.task,
          retriedFrom: task.id,
          notice: 'Reintento ejecutado como tarea nueva de imagen; la original queda en el historial.',
        });
        return;
      }
      if (task.type === 'repo_import' && typeof task.meta?.url === 'string' && task.meta.url) {
        if (!workspace) {
          res.status(409).json({ error: 'Espacio de trabajo no disponible para reimportar.' });
          return;
        }
        const result = await importGitHubRepository(
          { url: task.meta.url, ownerUid, asNew: true },
          studioStore,
          workspace
        );
        res.json({
          task: result.task,
          retriedFrom: task.id,
          notice: 'Reintento ejecutado como tarea nueva: repo reimportado como proyecto nuevo, sin pisar el activo.',
        });
        return;
      }
      res.status(409).json({
        error:
          task.type === 'global_chat'
            ? 'Una corrida de Chat Global no se reintenta desde aquí: reanúdala en su sesión con «Terminar lo pendiente» o lanza la instrucción de nuevo en Chat Global.'
            : 'Esta tarea no guarda los datos para re-ejecutarse (prompt/URL); no se encola nada en falso.',
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  router.post('/tasks/:id/reassign', (req, res) => {
    try {
      const ownerUid = resolveOwnerUid(req);
      const parsed = parseWithSchema(taskReassignSchema, req.body || {});
      const task = studioStore.getTask(req.params.id, ownerUid);
      if (!task) {
        res.status(404).json({ error: 'Tarea no encontrada.' });
        return;
      }
      if (['completed', 'failed', 'cancelled'].includes(task.status)) {
        res.status(409).json({
          error: 'Reasignar agentes solo tiene efecto en una tarea viva; esta ya terminó.',
        });
        return;
      }
      const updated = studioStore.upsertTask({
        ...task,
        ownerUid,
        agentIds: Array.from(new Set(parsed.agentIds)),
      });
      executionHistory?.record({
        ownerUid,
        source: 'tasks',
        taskId: updated.id,
        agentName: 'Centro de Tareas',
        operation: `Agentes reasignados en: ${updated.title} (${updated.agentIds.join(', ')})`,
        providerName: 'local',
        modelId: 'task-coordinator',
        status: 'completed',
        severity: 'info',
      });
      res.json({ task: updated });
    } catch (err: unknown) {
      res.status(400).json({
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });

  // --- AI Consumption, Quotas & Operational Telemetry ---
  router.get('/studio/usage', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const publicProviders = providers ? providers.listPublic(ownerUid) : [];
    const summary = orchestrator.getUsageTracker().getSummarySnapshot(publicProviders, ownerUid);
    res.json(summary);
  });

  router.get('/studio/operational-stats', (_req, res) => {
    res.json({
      stats: orchestrator.getUsageTracker().getOperationalStats(),
    });
  });

  router.post('/studio/favorites', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const modelKey = typeof req.body?.modelKey === 'string' ? req.body.modelKey.trim() : '';
    if (!modelKey) {
      res.status(400).json({ error: 'modelKey es obligatorio.' });
      return;
    }
    const settings = studioStore.toggleFavoriteModel(modelKey, ownerUid);
    res.json({ favoriteModels: settings.favoriteModels || [], settings });
  });

  router.post('/studio/invalid-models', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const providerName = typeof req.body?.providerName === 'string' ? req.body.providerName.trim() : '';
    const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId.trim() : '';
    if (!providerName || !modelId) { res.status(400).json({ error: 'providerName y modelId son obligatorios.' }); return; }
    const tracker = orchestrator.getUsageTracker();
    if (req.body?.invalid) tracker.markPermanentGone(providerName, modelId, `Marcado INVÁLIDO por Josué: ${providerName}/${modelId} no funciona aunque el proveedor lo liste.`, 0, ownerUid);
    else tracker.clearPermanentGone(providerName, modelId, ownerUid);
    // Fase 31: la misma ruta sincroniza Gratis/Paga/Inválido al servidor
    // (sin ruta nueva) para que el reintento automático respete la clase.
    const pricingClass = req.body?.pricingClass;
    if (pricingClass === 'gratis' || pricingClass === 'paga' || pricingClass === 'invalido' || pricingClass === null) {
      tracker.setModelPricingClass(providerName, modelId, pricingClass, ownerUid);
    }
    res.json({ ok: true, providerName, modelId, invalid: Boolean(req.body?.invalid), pricingClass: tracker.getModelPricingClass(providerName, modelId, ownerUid) });
  });

  router.get('/studio/scorecards', (req, res) => {
    const ownerUid = resolveOwnerUid(req);
    const publicProviders = providers ? providers.listPublic(ownerUid) : [];
    const summary = orchestrator.getUsageTracker().getSummarySnapshot(publicProviders, ownerUid);
    const byProv = new Map(summary.byProvider.map((p) => [p.providerName, p]));
    const scorecards: ProviderScorecardSummary[] = publicProviders.map((p) => {
      const stat = byProv.get(p.name);
      const requests = stat?.requests || 0;
      const errors = stat?.errors || 0;
      const availabilityPct =
        requests > 0 ? Number((((requests - errors) / requests) * 100).toFixed(1)) : 100;
      const avgLatencyMs = stat?.avgLatencyMs || 0;
      const latencyPenalty = avgLatencyMs > 0 ? Math.min(25, avgLatencyMs / 250) : 0;
      const score = Number(Math.max(0, availabilityPct - latencyPenalty).toFixed(1));
      return {
        providerName: p.name,
        tier: p.accessTier || 'free',
        capabilities: p.capabilities || [],
        availabilityPct,
        avgLatencyMs,
        requests,
        errors,
        score,
      };
    });
    res.json({
      scorecards: scorecards.sort((a, b) => b.score - a.score || b.requests - a.requests),
      adapters: listProviderAdapters(),
    });
  });

  router.get('/studio/community-quota', (req, res) => {
    if (!providers || !communityQuota) {
      res.status(503).json({ error: 'Administrador de cuotas no disponible.' });
      return;
    }
    const actorKey = communityQuota.resolveActorKey(req);
    const snapshot = communityQuota.getStatusSnapshot(actorKey, providers);
    res.json({
      quota: snapshot,
      communityQuota: snapshot,
    });
  });

  return router;
}
