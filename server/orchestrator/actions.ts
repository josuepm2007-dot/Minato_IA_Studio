// Orquestador: extracción de acciones Minato y selección de proveedor de imagen.
// Extraído de server/orchestrator.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import path from 'node:path';
import { type IncrementalEditBlock } from '../engineering/incrementalRepair.ts';
import { isBogusIdentifierFilename } from '../engineering/coordination/integrityInventory.ts';
import { isContextOverflowError } from '../contextBudgetManager.ts';
import type { ProviderRegistry } from '../providers.ts';
import type { GlobalChatRun } from '../types.ts';
import { inferPathFromCodeBlockContext, isLikelyRelativeFilePath, tryParseRelaxedJson } from './runSupport.ts';

export function extractMinatoActions(
  raw: string,
  allowMarkdownFallback = false
): {
  folders: string[];
  files: Array<{
    path: string;
    action: 'create' | 'modify' | 'delete';
    content: string;
    edits?: IncrementalEditBlock[];
    diff?: string;
  }>;
  memory?: { title: string; content: string; tags?: string[] };
} | null {
  const folderSet = new Set<string>();
  const fileMap = new Map<
    string,
    {
      path: string;
      action: 'create' | 'modify' | 'delete';
      content: string;
      edits?: IncrementalEditBlock[];
      diff?: string;
    }
  >();
  let memory: { title: string; content: string; tags?: string[] } | undefined;

  const isJsonPayloadText = (text: string): boolean => {
    const trimmed = String(text || '').trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
    return tryParseRelaxedJson(trimmed) !== null;
  };

  const isActionEnvelopeJson = (parsed: Record<string, unknown> | null): boolean => {
    if (!parsed) return false;
    return (
      Array.isArray(parsed.files) ||
      Array.isArray(parsed.folders) ||
      Array.isArray(parsed.actions) ||
      Array.isArray(parsed.changes) ||
      Array.isArray(parsed.patches)
    );
  };

  const isUnifiedDiffText = (text: string): boolean => {
    const trimmed = String(text || '').trim();
    return /^---\s+a\//m.test(trimmed) && /^\+\+\+\s+b\//m.test(trimmed) && /^@@\s+-\d+/m.test(trimmed);
  };

  const isLikelyExplanatoryProseOrWrapper = (
    targetPath: string,
    lang: string,
    codeBody: string
  ): boolean => {
    const cleanTarget = targetPath.toLowerCase();
    const isCodeTarget = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py|rs|go|css|scss|html|htm|vue|svelte)$/i.test(cleanTarget);
    const isDocTarget = /\.(?:md|txt|log)$/i.test(cleanTarget);
    const cleanLang = lang.toLowerCase();

    if (
      !isDocTarget &&
      ['text', 'txt', 'plain', 'plaintext', 'markdown', 'md', 'log', 'output', 'diff', 'patch'].includes(cleanLang)
    ) {
      return true;
    }

    if (isCodeTarget && isUnifiedDiffText(codeBody)) {
      return true;
    }

    if (isCodeTarget) {
      const parsedJson = tryParseRelaxedJson(codeBody.trim());
      if (parsedJson) {
        return true;
      }
      const trimmed = codeBody.trim();
      const hasCodeSyntax = /[{};=()]|\b(?:import|export|function|const|let|var|class|interface|type|return|def|fn|pub)\b|<[a-zA-Z!/]/.test(trimmed);
      if (!hasCodeSyntax && trimmed.split(/\s+/).length >= 6) {
        return true;
      }
    }

    return false;
  };

  const consumeActionObject = (obj: Record<string, unknown>) => {
    if (Array.isArray(obj.folders)) {
      for (const f of obj.folders) {
        const cleanFolder = String(f || '').trim().replace(/^\/+/, '');
        if (cleanFolder) folderSet.add(cleanFolder);
      }
    }
    const rawItems = Array.isArray(obj.files)
      ? obj.files
      : Array.isArray(obj.actions)
        ? obj.actions
        : Array.isArray(obj.changes)
          ? obj.changes
          : Array.isArray(obj.patches)
            ? obj.patches
            : null;
    if (rawItems) {
      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;
        const fObj = item as Record<string, unknown>;
        const rel = String(fObj.path || fObj.file || '').trim().replace(/^\.\//, '');
        const content = typeof fObj.content === 'string' ? fObj.content : '';
        const edits = Array.isArray(fObj.edits)
          ? fObj.edits
              .filter(
                (e): e is IncrementalEditBlock =>
                  Boolean(e) &&
                  typeof e === 'object' &&
                  typeof (e as Record<string, unknown>).search === 'string' &&
                  typeof (e as Record<string, unknown>).replace === 'string'
              )
              .map((e) => ({ search: e.search, replace: e.replace }))
          : undefined;
        const diffStr =
          typeof fObj.diff === 'string' && fObj.diff.trim() ? fObj.diff : undefined;
        const rawAction = String(fObj.action || fObj.type || (edits?.length || diffStr ? 'modify' : 'modify'))
          .trim()
          .toLowerCase();
        const action: 'create' | 'modify' | 'delete' =
          rawAction === 'create'
            ? 'create'
            : rawAction === 'delete' || rawAction === 'remove'
              ? 'delete'
              : 'modify';
        const hasValidPayload =
          action === 'delete' ||
          content.length > 0 ||
          Boolean(edits && edits.length > 0) ||
          Boolean(diffStr);
        if (!hasValidPayload) continue;
        if (
          action !== 'delete' &&
          !edits?.length &&
          !diffStr &&
          /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|css|html|htm)$/i.test(rel) &&
          isActionEnvelopeJson(tryParseRelaxedJson(content))
        ) {
          continue;
        }
        if (rel && (action === 'delete' || !isBogusIdentifierFilename(rel))) {
          fileMap.set(rel, {
            path: rel,
            action,
            content,
            ...(edits && edits.length > 0 ? { edits } : {}),
            ...(diffStr ? { diff: diffStr } : {}),
          });
        }
      }
    }
    const memRaw =
      obj.memory && typeof obj.memory === 'object'
        ? (obj.memory as Record<string, unknown>)
        : null;
    if (
      memRaw &&
      typeof memRaw.title === 'string' &&
      typeof memRaw.content === 'string'
    ) {
      memory = {
        title: memRaw.title.trim(),
        content: memRaw.content.trim(),
        tags: Array.isArray(memRaw.tags) ? memRaw.tags.map(String) : undefined,
      };
    }
  };

  // 1. Parse all ```minato-actions blocks
  const actionRegex = /```minato-actions\s*([\s\S]*?)\s*```/gi;
  for (const match of raw.matchAll(actionRegex)) {
    const parsed = tryParseRelaxedJson(match[1]);
    if (parsed) consumeActionObject(parsed);
  }

  // 2. Also inspect ```json blocks that explicitly look like minato action payloads
  if (fileMap.size === 0) {
    const jsonRegex = /```json\s*([\s\S]*?)\s*```/gi;
    for (const match of raw.matchAll(jsonRegex)) {
      const parsed = tryParseRelaxedJson(match[1]);
      if (isActionEnvelopeJson(parsed)) {
        consumeActionObject(parsed!);
      }
    }
  }

  // 3. Fallback: extract named fenced code blocks when LLM omitted minato-actions wrapper
  if (allowMarkdownFallback && fileMap.size === 0) {
    const fenceRegex = /(?:^|\r?\n)```([^\r\n`]*)\r?\n([\s\S]*?)\r?\n```(?=\r?\n|$)/g;
    const unnamedCandidates: Array<{ lang: string; body: string }> = [];
    let lastFenceEnd = 0;
    for (const match of raw.matchAll(fenceRegex)) {
      const matchStart = match.index || 0;
      const beforeStart = Math.max(lastFenceEnd, matchStart - 450);
      const beforeText = raw.slice(beforeStart, matchStart);
      lastFenceEnd = matchStart + match[0].length;

      const fenceMeta = (match[1] || '').trim();
      const lang = fenceMeta.split(/[\s:]/)[0]?.toLowerCase() || '';
      if (
        lang === 'minato-actions' ||
        lang === 'bash' ||
        lang === 'sh' ||
        lang === 'shell' ||
        lang === 'console' ||
        lang === 'diff' ||
        lang === 'patch'
      ) {
        continue;
      }
      const codeBody = match[2] || '';
      if (!codeBody.trim()) continue;
      if (lang === 'json') {
        const parsedJson = tryParseRelaxedJson(codeBody);
        if (isActionEnvelopeJson(parsedJson)) continue;
        const explicitMetaJson = fenceMeta
          .split(/[\s:]+/)
          .slice(1)
          .some((p) => /\.json$/i.test(p.trim()));
        if (!explicitMetaJson) continue;
      }
      const inferredPath = inferPathFromCodeBlockContext(
        beforeText,
        fenceMeta,
        codeBody
      );
      if (inferredPath) {
        if (isLikelyExplanatoryProseOrWrapper(inferredPath, lang, codeBody)) {
          continue;
        }
        if (!/\.json$/i.test(inferredPath) && isJsonPayloadText(codeBody)) {
          continue;
        }
        fileMap.set(inferredPath, {
          path: inferredPath,
          action: 'create',
          content: codeBody,
        });
      } else {
        unnamedCandidates.push({ lang, body: codeBody });
      }
    }

    // Secondary inference for unnamed html/css/js fences when generating a web app
    const hasHtmlAlready = Array.from(fileMap.keys()).some((p) =>
      /\.html?$/i.test(p)
    );
    if (!hasHtmlAlready) {
      const htmlCand = unnamedCandidates.find(
        (c) =>
          (c.lang === 'html' || c.lang === 'htm') &&
          (/<!doctype\s+html/i.test(c.body) || /<html[\s>]/i.test(c.body))
      );
      if (htmlCand) {
        fileMap.set('index.html', {
          path: 'index.html',
          action: 'create',
          content: htmlCand.body,
        });
      }
    }

    const htmlEntry = Array.from(fileMap.values()).find((f) =>
      /\.html?$/i.test(f.path)
    );
    let expectedCssPath = 'styles.css';
    let expectedJsPath = 'app.js';
    if (htmlEntry) {
      const htmlDir = path.posix.dirname(htmlEntry.path);
      const prefixDir = htmlDir && htmlDir !== '.' ? `${htmlDir}/` : '';
      const cssRef = htmlEntry.content.match(
        /<link[^>]+href=["'](?:\.\/)?([^"'?#>]+\.css)["']/i
      );
      if (cssRef?.[1]) {
        const cleanCss = isLikelyRelativeFilePath(
          cssRef[1].startsWith('/') ? cssRef[1].slice(1) : `${prefixDir}${cssRef[1]}`
        );
        if (cleanCss) expectedCssPath = cleanCss;
      } else if (prefixDir) {
        expectedCssPath = `${prefixDir}styles.css`;
      }

      const jsRef = htmlEntry.content.match(
        /<script[^>]+src=["'](?:\.\/)?([^"'?#>]+\.js)["']/i
      );
      if (jsRef?.[1]) {
        const cleanJs = isLikelyRelativeFilePath(
          jsRef[1].startsWith('/') ? jsRef[1].slice(1) : `${prefixDir}${jsRef[1]}`
        );
        if (cleanJs) expectedJsPath = cleanJs;
      } else if (prefixDir) {
        expectedJsPath = `${prefixDir}app.js`;
      }
    }

    if (!Array.from(fileMap.keys()).some((p) => /\.css$/i.test(p))) {
      const cssCand = unnamedCandidates.find(
        (c) => c.lang === 'css' && c.body.includes('{') && c.body.includes('}')
      );
      if (cssCand) {
        fileMap.set(expectedCssPath, {
          path: expectedCssPath,
          action: 'create',
          content: cssCand.body,
        });
      }
    }

    if (!Array.from(fileMap.keys()).some((p) => /\.(m?js|ts)$/i.test(p))) {
      const jsCand = unnamedCandidates.find(
        (c) =>
          (c.lang === 'js' || c.lang === 'javascript') &&
          c.body.trim().length > 20
      );
      if (jsCand) {
        fileMap.set(expectedJsPath, {
          path: expectedJsPath,
          action: 'create',
          content: jsCand.body,
        });
      }
    }
  }

  if (folderSet.size === 0 && fileMap.size === 0 && !memory) {
    return null;
  }
  return {
    folders: Array.from(folderSet),
    files: Array.from(fileMap.values()),
    memory,
  };
}

export function compactTextForBudget(text: string, maxChars: number): string {
  const clean = String(text || '').trim();
  if (!clean || clean.length <= maxChars) return clean;
  if (maxChars <= 200) return clean.slice(0, Math.max(0, maxChars));
  const headLen = Math.floor(maxChars * 0.68);
  const tailLen = Math.max(80, maxChars - headLen - 64);
  return `${clean.slice(0, headLen)}\n\n... [resumido por límite de tokens] ...\n\n${clean.slice(-tailLen)}`;
}

export function isPayloadOrRateLimitError(msg: string): boolean {
  if (isContextOverflowError(msg)) return true;
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('tpm') ||
    lower.includes('tokens per minute') ||
    lower.includes('rate_limit')
  );
}

export interface SelectedImageProvider {
  providerName: string;
  modelId: string;
  tier: string;
  reason: string;
}

export function selectDynamicImageProvider(
  providers: ProviderRegistry,
  options: { freeModeOnly: boolean; allowPaid: boolean; ownerUid?: string }
): SelectedImageProvider | null {
  const ownerUid = options.ownerUid || 'local';
  const restrictToFree = Boolean(options.freeModeOnly && !options.allowPaid);
  const publicProviders = providers.listPublic(ownerUid);
  const byName = new Map(publicProviders.map((p) => [p.name, p]));
  const catalog = providers.listModelCatalog(restrictToFree, ownerUid);

  const candidates: Array<SelectedImageProvider & { rank: number }> = [];

  for (const entry of catalog) {
    if (!entry.capabilities.includes('image_generation')) continue;
    const prov = byName.get(entry.providerName);
    if (!prov || !prov.enabled) continue;
    const lowerProv = prov.name.toLowerCase();
    // Only select providers with real image generation adapters in server/media.ts
    const supportedAdapter =
      lowerProv.includes('pollinations') ||
      lowerProv.includes('gemini') ||
      lowerProv.includes('openai');
    if (!supportedAdapter) continue;

    if (restrictToFree && !entry.freeModeAllowed) continue;

    const isKeyless =
      prov.accessTier === 'free_keyless' || lowerProv.includes('pollinations');
    const hasUsableBackup = (prov.backupKeys || []).some(
      (b) =>
        b.enabled !== false &&
        !b.exhausted &&
        b.status !== 'invalid_key' &&
        b.status !== 'disabled'
    );
    if (!prov.hasKey && !hasUsableBackup && !isKeyless) continue;
    if (!providers.hasHealthyKey(prov.name, ownerUid)) continue;

    let rank = 10;
    if (lowerProv.includes('gemini') && prov.hasKey) rank = restrictToFree ? 25 : 40;
    else if (lowerProv.includes('openai') && prov.hasKey) rank = restrictToFree ? 0 : 35;
    else if (lowerProv.includes('pollinations')) rank = prov.hasKey ? 30 : 20;

    if (entry.id.toLowerCase().includes('flux')) rank += 4;
    if (entry.id.toLowerCase().includes('image')) rank += 3;

    candidates.push({
      providerName: prov.name,
      modelId: entry.id,
      tier: entry.tier,
      rank,
      reason: `Seleccionado dinámicamente (${prov.name}/${entry.id}, tier=${entry.tier}${restrictToFree ? ', modo gratuito' : ''}).`,
    });
  }

  candidates.sort((a, b) => b.rank - a.rank);
  if (candidates.length > 0) {
    const best = candidates[0];
    return {
      providerName: best.providerName,
      modelId: best.modelId,
      tier: best.tier,
      reason: best.reason,
    };
  }
  return null;
}

export function roundContradictionsCount(run: GlobalChatRun): number {
  return (run.rounds || []).reduce((acc, r) => acc + (r.contradictions?.length || 0), 0);
}
