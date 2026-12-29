// Fase 21 · Documentos (módulo 9 de 17): original guardado, RAG al día,
// topes visibles y PDF sin texto avisado.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DOCUMENTS_MAX,
  StudioStore,
  documentTextStatus,
} from '../server/studioStore';
import {
  KNOWLEDGE_MAX_CHUNKS,
  KnowledgeIndex,
  knowledgeChunkStats,
} from '../server/capabilities/knowledgeIndex';
import { DEFAULT_VALIDATION_RULES } from '../server/defaultFileFormats';
import {
  DOCUMENTS_MAX as UI_DOCUMENTS_MAX,
  DOCUMENT_TEXT_MAX_CHARS,
  KNOWLEDGE_MAX_CHUNKS as UI_MAX_CHUNKS,
  documentTextStatus as uiTextStatus,
} from '../src/utils/documentLimits';
import type { StoredDocumentItem } from '../server/types';

function tmpStore(): StudioStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase21-'));
  return new StudioStore(dir);
}

function doc(partial: Partial<StoredDocumentItem>): StoredDocumentItem {
  return {
    id: 'doc-x',
    filename: 'informe.pdf',
    size: 10,
    mimeType: 'application/pdf',
    formatId: 'pdf',
    formatName: 'PDF',
    category: 'documents',
    categoryName: 'Documentos',
    detectionMethod: 'signature',
    supportedLevel: 'full',
    validationStatus: 'valid',
    warnings: [],
    errors: [],
    metadata: {},
    sha256: 'a'.repeat(64),
    extractedPreview: 'hola',
    extractedLength: 4,
    hasInlineImage: false,
    extractedText: 'hola mundo',
    truncated: false,
    createdAt: new Date().toISOString(),
    ...partial,
  } as StoredDocumentItem;
}

describe('Fase 21 · Documentos honestos', () => {
  it('guarda el original en disco y lo devuelve tal cual (PDF es PDF)', () => {
    const store = tmpStore();
    const pdf = Buffer.from('%PDF-1.4 contenido binario \x00\x01\x02');
    const saved = store.saveDocument(doc({ id: 'doc-pdf' }), pdf);
    expect(saved.original?.filename).toBe('informe.pdf');
    expect(saved.original?.size).toBe(pdf.length);
    const originalPath = store.getDocumentOriginalPath(saved);
    expect(originalPath).toBeTruthy();
    expect(fs.readFileSync(originalPath as string).equals(pdf)).toBe(true);
    // Al borrar el documento, el original también sale del disco.
    expect(store.deleteDocument('doc-pdf', 'local')).toBe(true);
    expect(fs.existsSync(originalPath as string)).toBe(false);
  });

  it('documento viejo sin original lo dice: no hay ruta que inventar', () => {
    const store = tmpStore();
    const saved = store.saveDocument(doc({ id: 'doc-viejo' }));
    expect(saved.original).toBeUndefined();
    expect(store.getDocumentOriginalPath(saved)).toBeNull();
  });

  it('tope 180 visible: expulsar borra el original y avisa por drain', () => {
    const store = tmpStore();
    const first = store.saveDocument(
      doc({ id: 'doc-0', filename: 'viejo.pdf', sha256: '0'.repeat(64) }),
      Buffer.from('%PDF viejo')
    );
    const firstPath = store.getDocumentOriginalPath(first) as string;
    for (let i = 1; i <= DOCUMENTS_MAX; i += 1) {
      store.saveDocument(
        doc({
          id: `doc-${i}`,
          filename: `doc-${i}.txt`,
          sha256: String(i).padStart(64, '0'),
        })
      );
    }
    expect(store.listDocuments('', 'local')).toHaveLength(DOCUMENTS_MAX);
    const evicted = store.drainEvictedDocuments();
    expect(evicted.map((d) => d.filename)).toContain('viejo.pdf');
    expect(fs.existsSync(firstPath)).toBe(false);
    expect(store.drainEvictedDocuments()).toHaveLength(0);
  });

  it('sin texto y truncado se declaran, no se esconden', () => {
    expect(documentTextStatus({ extractedText: '  ', truncated: false })).toBe(
      'sin-texto'
    );
    expect(documentTextStatus({ extractedText: 'x', truncated: true })).toBe(
      'truncado'
    );
    expect(documentTextStatus({ extractedText: 'x', truncated: false })).toBe('ok');
    const store = tmpStore();
    const scanned = store.saveDocument(
      doc({ id: 'doc-scan', extractedText: '', extractedPreview: '' }),
      Buffer.from('%PDF escaneado')
    );
    expect(scanned.textStatus).toBe('sin-texto');
    expect(uiTextStatus(scanned)).toBe('sin-texto');
  });

  it('RAG: editar reemplaza los fragmentos, no responde con la versión vieja', async () => {
    const index = new KnowledgeIndex();
    await index.indexSource({
      ownerUid: 'local',
      sourceId: 'doc:1',
      sourceType: 'document',
      title: 'nota.txt',
      urlOrPath: 'nota.txt',
      text: 'El zorro marrón salta sobre el perro perezoso en el campo.',
    });
    await index.indexSource({
      ownerUid: 'local',
      sourceId: 'doc:1',
      sourceType: 'document',
      title: 'nota.txt',
      urlOrPath: 'nota.txt',
      text: 'La ballena azul nada en el océano Pacífico profundo.',
    });
    const oldHits = await index.search('zorro marrón perro perezoso', {
      ownerUid: 'local',
    });
    expect(oldHits).toHaveLength(0);
    const newHits = await index.search('ballena azul océano', {
      ownerUid: 'local',
    });
    expect(newHits.length).toBeGreaterThan(0);
    // Sin texto: sale del índice.
    index.removeSource('doc:1', 'local');
    expect(index.listSources('local')).toHaveLength(0);
  });

  it('tope de fragmentos declarado cuando el texto no cabe', () => {
    const long = 'palabra '.repeat(6000); // ~48.000 caracteres
    const stats = knowledgeChunkStats(long);
    expect(stats.chunks).toBe(KNOWLEDGE_MAX_CHUNKS);
    expect(stats.truncated).toBe(true);
    expect(stats.totalChars).toBeGreaterThan(stats.indexedChars);
    const short = knowledgeChunkStats('texto corto');
    expect(short.truncated).toBe(false);
  });

  it('topes de la UI coinciden con el servidor', () => {
    expect(UI_DOCUMENTS_MAX).toBe(DOCUMENTS_MAX);
    expect(UI_MAX_CHUNKS).toBe(KNOWLEDGE_MAX_CHUNKS);
    expect(DOCUMENT_TEXT_MAX_CHARS).toBe(
      DEFAULT_VALIDATION_RULES.maxTextExtractChars
    );
  });

  it('cableado: subir desde Documentos guarda, Chat Global adjunta de verdad', () => {
    const root = path.resolve(__dirname, '..');
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');
    const documentsTab = read('src/components/DocumentsTab.tsx');
    expect(documentsTab).toContain("formData.append('saveToDocuments', 'true')");
    expect(documentsTab).toContain('handleDownloadOriginal');
    expect(documentsTab).toContain('Sin original guardado (solo texto)');
    const app = read('src/App.tsx');
    expect(app).toContain('setPendingGlobalChatDoc');
    expect(app).not.toContain('Selecciona "${doc.filename}" en Biblioteca');
    const globalTab = read('src/components/GlobalChatTab.tsx');
    expect(globalTab).toContain('pendingDocumentAttach');
    expect(globalTab).toContain('setSelectedDocumentIds');
    const runHandlers = read('src/components/global-chat/runHandlers.ts');
    expect(runHandlers).toContain("formData.append('saveToDocuments', 'false')");
    const studioRoutes = read('server/routes/studio.ts');
    expect(studioRoutes).toContain('reindexDocument');
    expect(studioRoutes).toContain("rawFormat === 'original'");
    expect(studioRoutes).toContain('no tiene original guardado');
    const chatRoutes = read('server/routes/chat.ts');
    expect(chatRoutes).toContain('files[i]?.buffer');
    expect(chatRoutes).toContain('Sin texto extraíble');
  });
});
