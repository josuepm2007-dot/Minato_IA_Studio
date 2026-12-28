// Fase 14.1 — Guardián de archivos de corrida.
//
// Causa raíz del borrado de TasksView.tsx (prueba real 2026-12-28): el
// checkpoint de reparación progresiva solo capturaba los archivos objetivo
// del diagnóstico. Al registrar los archivos tocados tras reparar, todo
// archivo fuera de ese conjunto se asumía «creado en la reparación»
// (existed: false), así que el rollback por validación fallida lo borraba
// aunque existía antes de la corrida.
//
// Este módulo aporta las dos redes que faltaban:
// 1. Inventario completo del proyecto al empezar (qué existía y su contenido).
// 2. Verificación final: ningún archivo preexistente puede desaparecer sin
//    una acción de borrado explícita aprobada; si desaparece, se restaura
//    desde el inventario y la entrega se bloquea.
import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'coverage',
  '.vitest',
  '.next',
  '.cache',
]);

export interface RunFileInventory {
  /** relPath -> contenido al empezar la corrida. */
  files: Map<string, string>;
  /** true si el inventario se truncó por límites (no cubre todo el proyecto). */
  truncated: boolean;
}

export function captureRunFileInventory(
  root: string,
  options: { maxFiles?: number; maxFileBytes?: number; maxTotalBytes?: number } = {}
): RunFileInventory {
  const maxFiles = options.maxFiles ?? 2000;
  const maxFileBytes = options.maxFileBytes ?? 512_000;
  const maxTotalBytes = options.maxTotalBytes ?? 32 * 1024 * 1024;
  const files = new Map<string, string>();
  let truncated = false;
  let totalBytes = 0;
  const cleanRoot = path.resolve(root);
  if (!fs.existsSync(cleanRoot)) return { files, truncated };

  const walk = (dir: string): void => {
    if (truncated) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (truncated) return;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.minato')) continue;
        walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const abs = path.join(dir, entry.name);
      let size: number;
      try {
        size = fs.statSync(abs).size;
      } catch {
        continue;
      }
      if (size > maxFileBytes) continue;
      if (files.size >= maxFiles || totalBytes + size > maxTotalBytes) {
        truncated = true;
        return;
      }
      try {
        const content = fs.readFileSync(abs, 'utf-8');
        const rel = path.relative(cleanRoot, abs).split(path.sep).join('/');
        files.set(rel, content);
        totalBytes += size;
      } catch {
        // Archivo ilegible/binario: fuera del inventario de texto.
      }
    }
  };
  walk(cleanRoot);
  return { files, truncated };
}

export interface MissingFileGuardResult {
  /** Archivos preexistentes que desaparecieron sin borrado aprobado. */
  missing: string[];
  /** Restaurados desde el inventario. */
  restored: string[];
  /** No se pudieron restaurar. */
  failed: string[];
}

/**
 * Verifica que ningún archivo del inventario haya desaparecido sin estar en
 * `approvedDeletes`. Los desaparecidos se restauran con `restore`.
 */
export function verifyAndRestoreMissingFiles(input: {
  root: string;
  inventory: RunFileInventory;
  approvedDeletes: Iterable<string>;
  restore: (relPath: string, content: string) => void;
}): MissingFileGuardResult {
  const approved = new Set(
    Array.from(input.approvedDeletes, (p) =>
      p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')
    )
  );
  const missing: string[] = [];
  const restored: string[] = [];
  const failed: string[] = [];
  const cleanRoot = path.resolve(input.root);
  for (const [rel, content] of input.inventory.files) {
    if (approved.has(rel)) continue;
    const abs = path.resolve(cleanRoot, ...rel.split('/'));
    if (abs !== cleanRoot && !abs.startsWith(cleanRoot + path.sep)) continue;
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) continue;
    missing.push(rel);
    try {
      input.restore(rel, content);
      if (fs.existsSync(abs)) restored.push(rel);
      else failed.push(rel);
    } catch {
      failed.push(rel);
    }
  }
  return { missing, restored, failed };
}

/**
 * Fase 14.1 · Leer antes de reescribir: contenido actual completo de los
 * archivos en propiedad/autorizados del agente, con límite por archivo y
 * aviso explícito si se trunca. Sin esto, un agente reescribía un archivo
 * que nunca vio (duplicó `filteredTasks` en TasksView.tsx).
 */
export function buildOwnedFilesContext(input: {
  root: string;
  /** Rutas concretas (sin comodines) que el agente puede reescribir. */
  concretePaths: string[];
  readFile: (relPath: string) => string;
  maxCharsPerFile?: number;
  maxTotalChars?: number;
  maxFiles?: number;
}): { text: string; includedPaths: string[]; truncatedPaths: string[] } {
  const maxCharsPerFile = input.maxCharsPerFile ?? 24_000;
  const maxTotalChars = input.maxTotalChars ?? 64_000;
  const maxFiles = input.maxFiles ?? 8;
  const includedPaths: string[] = [];
  const truncatedPaths: string[] = [];
  const sections: string[] = [];
  let total = 0;
  const seen = new Set<string>();
  for (const raw of input.concretePaths) {
    const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
    if (!rel || rel.includes('*') || seen.has(rel)) continue;
    seen.add(rel);
    if (includedPaths.length >= maxFiles || total >= maxTotalChars) {
      truncatedPaths.push(rel);
      continue;
    }
    let content: string;
    try {
      content = input.readFile(rel);
    } catch {
      continue; // No existe todavía: nada que leer antes de crear.
    }
    const budget = Math.min(maxCharsPerFile, maxTotalChars - total);
    if (content.length > budget) {
      const head = Math.floor(budget * 0.75);
      const tail = Math.max(0, budget - head);
      sections.push(
        `--- ${rel} (${content.length} chars, TRUNCADO: se muestran inicio y final; NO reescribas el archivo completo sin conservar lo omitido, usa edits) ---\n` +
          `${content.slice(0, head)}\n/* ... (${content.length - budget} chars omitidos en medio) ... */\n${tail > 0 ? content.slice(-tail) : ''}`
      );
      truncatedPaths.push(rel);
      total += budget;
    } else {
      sections.push(`--- ${rel} (${content.length} chars, contenido actual completo) ---\n${content}`);
      total += content.length;
    }
    includedPaths.push(rel);
  }
  if (sections.length === 0) return { text: '', includedPaths, truncatedPaths };
  return {
    text:
      'CONTENIDO ACTUAL DE TUS ARCHIVOS (léelo antes de reescribir; no dupliques símbolos que ya existen):\n' +
      sections.join('\n\n'),
    includedPaths,
    truncatedPaths,
  };
}
