import { describe, expect, it } from 'vitest';
import {
  buildContextMeter,
  exportConversationMarkdown,
  fallbackCandidates,
  formatUsage,
  interruptedPartial,
  isPublicKeylessProvider,
  localLimitsWarning,
  providerDestinationNotice,
  replaceLastAssistant,
  resolveChatSwitches,
  shouldSaveAttachmentToDocuments,
  shouldStripSensitiveContext,
  summarizeRagSources,
} from '../shared/chatHonesty.ts';

describe('Fase 15 · Chat IA honesto', () => {
  it('sin web no incluye herramientas de búsqueda ni Google Search, tampoco con Gemini', () => {
    const sw = resolveChatSwitches({
      researchMode: 'off',
      useGoogleSearch: true,
      useUrlContext: true,
      hasResearchHub: true,
      hasKnowledgeIndex: true,
    });
    expect(sw.webEnabled).toBe(false);
    expect(sw.useGoogleSearch).toBe(false);
    expect(sw.useUrlContext).toBe(false);
    expect(sw.geminiToolNames).not.toContain('web_search');
    expect(sw.geminiToolNames).not.toContain('fetch_url');
    expect(sw.geminiToolNames).not.toContain('search_repos');
  });

  it('memoria apagada excluye global y proyecto; encendida incluye ambas con proyecto', () => {
    expect(resolveChatSwitches({ useMemory: false, hasProjectPath: true }).memoryScopes).toEqual([]);
    expect(resolveChatSwitches({ useMemory: true, hasProjectPath: true }).memoryScopes).toEqual([
      'global',
      'project',
    ]);
    expect(resolveChatSwitches({ useMemory: true }).memoryScopes).toEqual(['global']);
  });

  it('RAG apagado no ofrece knowledge_search y encendido reporta fuentes', () => {
    const off = resolveChatSwitches({ useKnowledgeRag: false, hasKnowledgeIndex: true });
    expect(off.ragEnabled).toBe(false);
    expect(off.geminiToolNames).not.toContain('knowledge_search');
    const sources = summarizeRagSources([
      { title: 'Guía', sourceId: 'doc:1', snippet: 'x'.repeat(300), score: 0.9 },
    ]);
    expect(sources[0].title).toBe('Guía');
    expect(sources[0].snippet.length).toBe(240);
  });

  it('sin claves Pollinations es público y no recibe contexto sensible sin permiso', () => {
    expect(isPublicKeylessProvider('Pollinations', { key: '', url: 'https://text.pollinations.ai/openai' })).toBe(true);
    expect(isPublicKeylessProvider('Pollinations', { key: 'sk-x' })).toBe(false);
    expect(shouldStripSensitiveContext({ publicKeyless: true })).toBe(true);
    expect(shouldStripSensitiveContext({ publicKeyless: true, allowSensitiveContext: true })).toBe(false);
    const notice = providerDestinationNotice({
      providerName: 'Pollinations',
      publicKeyless: true,
      sendsMemory: false,
      sendsDocuments: false,
    });
    expect(notice).toContain('proveedor público sin clave');
    expect(notice).toContain('Pollinations');
  });

  it('fallback salta del preferido agotado a otro sano sin bucle', () => {
    expect(fallbackCandidates(['Groq', 'Gemini', 'Cohere'], 'Groq', ['Gemini'])).toEqual([
      'Groq',
      'Cohere',
    ]);
    expect(fallbackCandidates(['Groq', 'Gemini'], undefined)).toEqual(['Groq', 'Gemini']);
  });

  it('adjuntar sin consentimiento no guarda ni indexa; con consentimiento sí', () => {
    expect(shouldSaveAttachmentToDocuments()).toBe(false);
    expect(shouldSaveAttachmentToDocuments(false)).toBe(false);
    expect(shouldSaveAttachmentToDocuments(true)).toBe(true);
  });

  it('detener guarda parcial marcada como interrumpida', () => {
    expect(interruptedPartial('  media respuesta ')).toContain('interrumpida');
    expect(interruptedPartial('   ')).toBeNull();
  });

  it('regenerar reemplaza la última respuesta sin duplicar', () => {
    const msgs = [
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: 'vieja' },
    ];
    const next = replaceLastAssistant(msgs, { role: 'assistant', content: 'nueva' });
    expect(next).toHaveLength(2);
    expect(next[1].content).toBe('nueva');
  });

  it('avisa al acercarse a topes locales y exportar produce la conversación', () => {
    expect(localLimitsWarning({ conversationCount: 10, messageCount: 10 })).toBeNull();
    expect(localLimitsWarning({ conversationCount: 39, messageCount: 10 })).toContain('40');
    expect(localLimitsWarning({ conversationCount: 1, messageCount: 97 })).toContain('100');
    const md = exportConversationMarkdown('Prueba', [
      { role: 'user', content: 'pregunta' },
      { role: 'assistant', content: 'respuesta', provider: 'Gemini' },
    ]);
    expect(md).toContain('# Prueba');
    expect(md).toContain('pregunta');
    expect(md).toContain('respuesta');
  });

  it('medidor calcula desglose estimado y usage se formatea', () => {
    const meter = buildContextMeter({
      historyChars: 4000,
      memoryChars: 400,
      documentsChars: 800,
      maxTokens: 10000,
    });
    expect(meter.totalTokens).toBe(1300);
    expect(meter.percent).toBe(13);
    expect(meter.breakdown.map((b) => b.label)).toEqual([
      'Historial',
      'Memoria',
      'Documentos/RAG',
    ]);
    expect(formatUsage({ totalTokens: 1234, estimated: true })).toContain('estimado');
    expect(formatUsage(undefined)).toBeNull();
  });
});
