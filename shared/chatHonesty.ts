// Fase 15 · Chat IA honesto: decisiones puras compartidas cliente/servidor.

export type ChatResearchMode = 'auto' | 'off' | 'web' | 'deep' | 'repos';

export interface ChatSwitches {
  webEnabled: boolean;
  useGoogleSearch: boolean;
  useUrlContext: boolean;
  memoryScopes: Array<'global' | 'project'>;
  ragEnabled: boolean;
  geminiToolNames: string[];
}

export function resolveChatSwitches(input: {
  researchMode?: ChatResearchMode;
  useMemory?: boolean;
  hasProjectPath?: boolean;
  useKnowledgeRag?: boolean;
  useGoogleSearch?: boolean;
  useUrlContext?: boolean;
  hasResearchHub?: boolean;
  hasKnowledgeIndex?: boolean;
  hasMcp?: boolean;
}): ChatSwitches {
  const webEnabled = input.researchMode !== 'off';
  const ragEnabled = input.useKnowledgeRag !== false;
  const tools: string[] = [];
  if (webEnabled && input.hasResearchHub) tools.push('web_search', 'fetch_url');
  if (webEnabled) tools.push('search_repos', 'inspect_repo');
  if (ragEnabled && input.hasKnowledgeIndex) tools.push('knowledge_search');
  if (input.hasMcp) tools.push('mcp_read_resource');
  return {
    webEnabled,
    useGoogleSearch: webEnabled && Boolean(input.useGoogleSearch),
    useUrlContext: webEnabled && Boolean(input.useUrlContext),
    memoryScopes:
      input.useMemory === false
        ? []
        : input.hasProjectPath
          ? ['global', 'project']
          : ['global'],
    ragEnabled,
    geminiToolNames: tools,
  };
}

export function isPublicKeylessProvider(
  name: string,
  cfg?: { key?: string; url?: string } | null
): boolean {
  const n = name.toLowerCase();
  const url = (cfg?.url || '').toLowerCase();
  const isPollinations = n.includes('pollinations') || url.includes('pollinations.ai');
  return isPollinations && !cfg?.key?.trim();
}

export function providerDestinationNotice(input: {
  providerName: string;
  publicKeyless: boolean;
  sendsMemory: boolean;
  sendsDocuments: boolean;
}): string {
  const parts = ['tu historial'];
  if (input.sendsMemory) parts.push('tu memoria');
  if (input.sendsDocuments) parts.push('tus documentos');
  const base = `Este mensaje enviará ${parts.join(', ')} a ${input.providerName}.`;
  return input.publicKeyless
    ? `${base} Es un proveedor público sin clave propia: no envíes contexto sensible salvo que lo permitas explícitamente.`
    : base;
}

export function shouldStripSensitiveContext(input: {
  publicKeyless: boolean;
  allowSensitiveContext?: boolean;
}): boolean {
  return input.publicKeyless && input.allowSensitiveContext !== true;
}

export function fallbackCandidates(
  available: string[],
  preferred: string | undefined,
  coolingDown: string[] = []
): string[] {
  const cool = new Set(coolingDown);
  const ordered = preferred
    ? [preferred, ...available.filter((p) => p !== preferred)]
    : [...available];
  return ordered.filter((p, i) => i === 0 || !cool.has(p));
}

export function shouldSaveAttachmentToDocuments(consent?: boolean): boolean {
  return consent === true;
}

export interface RagSourceSummary {
  title: string;
  sourceId: string;
  snippet: string;
  score: number;
}

export function summarizeRagSources(
  hits: Array<{ title: string; sourceId: string; snippet: string; score: number }>
): RagSourceSummary[] {
  return hits.map((h) => ({
    title: h.title,
    sourceId: h.sourceId,
    snippet: h.snippet.slice(0, 240),
    score: h.score,
  }));
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface ContextMeter {
  totalTokens: number;
  maxTokens: number;
  percent: number;
  estimated: true;
  breakdown: Array<{ label: string; tokens: number; percent: number }>;
}

export function buildContextMeter(input: {
  historyChars: number;
  memoryChars: number;
  documentsChars: number;
  maxTokens?: number;
}): ContextMeter {
  const maxTokens = input.maxTokens && input.maxTokens > 0 ? input.maxTokens : 128_000;
  const raw = [
    { label: 'Historial', tokens: Math.ceil(input.historyChars / 4) },
    { label: 'Memoria', tokens: Math.ceil(input.memoryChars / 4) },
    { label: 'Documentos/RAG', tokens: Math.ceil(input.documentsChars / 4) },
  ];
  const totalTokens = raw.reduce((a, b) => a + b.tokens, 0);
  return {
    totalTokens,
    maxTokens,
    percent: Math.min(100, Math.round((totalTokens / maxTokens) * 100)),
    estimated: true,
    breakdown: raw.map((r) => ({
      ...r,
      percent: totalTokens > 0 ? Math.round((r.tokens / totalTokens) * 100) : 0,
    })),
  };
}

export const LOCAL_CONVERSATION_LIMIT = 40;
export const LOCAL_MESSAGE_LIMIT = 100;

export function localLimitsWarning(input: {
  conversationCount: number;
  messageCount: number;
}): string | null {
  const warnings: string[] = [];
  if (input.conversationCount >= LOCAL_CONVERSATION_LIMIT - 2) {
    warnings.push(
      `Tienes ${input.conversationCount}/${LOCAL_CONVERSATION_LIMIT} conversaciones locales: al superar el tope, la más antigua dejará de guardarse en este navegador. Exporta lo importante.`
    );
  }
  if (input.messageCount >= LOCAL_MESSAGE_LIMIT - 5) {
    warnings.push(
      `Esta conversación tiene ${input.messageCount}/${LOCAL_MESSAGE_LIMIT} mensajes locales: al superar el tope, los más antiguos dejarán de guardarse en este navegador. Exporta la conversación.`
    );
  }
  return warnings.length > 0 ? warnings.join(' ') : null;
}

export function exportConversationMarkdown(
  title: string,
  messages: Array<{ role: string; content: string; provider?: string; model?: string }>
): string {
  return [
    `# ${title || 'Conversación MINATO'}`,
    '',
    ...messages.map(
      (m) =>
        `## ${m.role === 'user' ? 'Usuario' : `MINATO (${m.provider || 'IA'}${m.model ? ` / ${m.model}` : ''})`}\n\n${m.content}\n`
    ),
  ].join('\n');
}

export function replaceLastAssistant<T extends { role: string }>(
  messages: T[],
  replacement: T
): T[] {
  const idx = [...messages].reverse().findIndex((m) => m.role === 'assistant');
  if (idx < 0) return [...messages, replacement];
  const real = messages.length - 1 - idx;
  return messages.map((m, i) => (i === real ? replacement : m));
}

export function interruptedPartial(partial: string): string | null {
  const text = partial.trim();
  return text ? `${text}\n\n_(Respuesta interrumpida por el usuario.)_` : null;
}

export function formatUsage(input?: {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimated?: boolean;
  costUsd?: number;
}): string | null {
  if (!input || (!input.totalTokens && !input.inputTokens && !input.outputTokens)) {
    return null;
  }
  const total =
    input.totalTokens ?? (input.inputTokens || 0) + (input.outputTokens || 0);
  const cost =
    typeof input.costUsd === 'number' ? ` · $${input.costUsd.toFixed(4)} est.` : '';
  return `${total.toLocaleString('es')} tokens${input.estimated ? ' (estimado)' : ''}${cost}`;
}
