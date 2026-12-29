import type { StoredDocumentItem } from '../types';

// Fase 21: topes visibles de Documentos. Deben coincidir con el servidor
// (DOCUMENTS_MAX en server/studioStore.ts, maxTextExtractChars en
// server/defaultFileFormats.ts, KNOWLEDGE_MAX_CHUNKS en
// server/capabilities/knowledgeIndex.ts); una prueba verifica la paridad.
export const DOCUMENTS_MAX = 180;
export const DOCUMENT_TEXT_MAX_CHARS = 80_000;
export const KNOWLEDGE_MAX_CHUNKS = 30;
export const DOCUMENTS_WARN_AT = 170;

export type DocumentTextStatus = 'ok' | 'sin-texto' | 'truncado';

export function documentTextStatus(
  doc: Pick<StoredDocumentItem, 'extractedText' | 'truncated' | 'textStatus'>
): DocumentTextStatus {
  if (doc.textStatus) return doc.textStatus;
  if (!doc.extractedText?.trim()) return 'sin-texto';
  if (doc.truncated) return 'truncado';
  return 'ok';
}

export function documentTextStatusLabel(status: DocumentTextStatus): string {
  if (status === 'sin-texto') return 'Sin texto · no se puede buscar en RAG';
  if (status === 'truncado')
    return `Texto truncado a ${DOCUMENT_TEXT_MAX_CHARS.toLocaleString('es')} caracteres`;
  return 'Texto completo';
}
