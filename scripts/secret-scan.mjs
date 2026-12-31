#!/usr/bin/env node
/**
 * Escaneo local de secretos (Fase 3, 2026-12-27). Sin dependencias nuevas.
 *
 * Busca patrones de credenciales conocidas en todo el repo (fuera de
 * .git/node_modules/dist/coverage/.minato-backups) y reporta solo
 * archivo:línea y tipo de patrón. NUNCA imprime el valor encontrado.
 *
 * Exclusiones justificadas (documentadas, no silenciosas):
 * - firebase-applet-config.json: configuración pública de cliente Firebase
 *   (apiKey web); la protección real son las reglas de Firestore.
 * - tests/**: fixtures con claves falsas para probar redacción/aislamiento
 *   (incluidos encabezados PEM de ejemplo sin material de clave real,
 *   verificados en autonomousRepair460Full e historyExportDiagnostics).
 *   Solo se excluyen «sk-», «AIza» y encabezados PEM en pruebas; tokens de
 *   GitHub/AWS/Slack/Stripe se buscan también ahí.
 * - native/crates/minato-security y minato-engine: detector de secretos y
 *   sus fixtures de redacción (patrón «sk-» de ejemplo).
 * - docs/reports/** y .minato-audit-baseline/**: informes/manifiestos
 *   históricos con hashes e inventarios, no credenciales; se siguen
 *   escaneando para claves privadas y tokens de proveedores.
 * - Este propio script: contiene los patrones como texto.
 *
 * Fase 57: además de patrones, se marca la PRESENCIA en el repo de
 * archivos de credenciales/sesión en tiempo de ejecución
 * (.providers-master.key, providers.enc.json, providers.json legado
 * en claro, .minato-signing-key, revoked-sessions.json). Viven en el
 * directorio de datos, nunca en el repo; si MINATO_DATA_DIR apuntara
 * dentro del repo, el escaneo falla para moverlo antes de commitear.
 * Fuera de tests/**, docs/reports/** y .minato-audit-baseline/**.
 *
 * Uso: node scripts/secret-scan.mjs   (exit 1 si hay hallazgos)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.minato-backups']);
const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.zip', '.gz', '.pdf',
  '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.wasm',
]);

const PATTERNS = [
  {
    type: 'clave-privada',
    re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
    exclude: [/^tests\//],
  },
  { type: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { type: 'github-token', re: /\bghp_[A-Za-z0-9]{36,}\b/ },
  { type: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { type: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { type: 'stripe-live-key', re: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { type: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/, exclude: [/^firebase-applet-config\.json$/, /^tests\//] },
  {
    type: 'openai-style-key',
    re: /\bsk-[A-Za-z0-9_-]{20,}\b/,
    exclude: [/^tests\//, /^native\/crates\/minato-(security|engine)\//, /^scripts\/secret-scan\.mjs$/],
  },
];

// Fase 57: nombres de archivo que jamás deben vivir en el repo.
const FORBIDDEN_FILENAMES = new Set([
  '.providers-master.key',
  'providers.enc.json',
  'providers.json',
  '.minato-signing-key',
  'revoked-sessions.json',
]);
const FORBIDDEN_EXCLUDE = [/^tests\//, /^docs\/reports\//, /^\.minato-audit-baseline\//];

const findings = [];
let scanned = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      continue;
    }
    if (!entry.isFile()) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (
      FORBIDDEN_FILENAMES.has(entry.name) &&
      !FORBIDDEN_EXCLUDE.some((x) => x.test(rel))
    ) {
      findings.push({ rel, line: 0, type: 'archivo-de-credenciales-en-repo' });
    }
    if (BINARY_EXT.has(path.extname(entry.name).toLowerCase())) continue;
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\0')) continue;
    scanned += 1;
    const lines = text.split('\n');
    for (const { type, re, exclude } of PATTERNS) {
      if (rel === 'scripts/secret-scan.mjs') continue;
      if (exclude?.some((x) => x.test(rel))) continue;
      lines.forEach((line, i) => {
        if (re.test(line)) findings.push({ rel, line: i + 1, type });
      });
    }
  }
}

walk(root);

if (findings.length) {
  console.error(`Escaneo de secretos: ${findings.length} hallazgo(s) en ${scanned} archivos escaneados.`);
  for (const f of findings) console.error(`  ${f.rel}:${f.line} [${f.type}] (valor no mostrado)`);
  console.error('Clasifica cada hallazgo antes de actuar; no borres sin verificar si es real.');
  process.exit(1);
}
console.log(
  `Escaneo de secretos OK: ${scanned} archivos, 0 hallazgos ` +
    '(exclusiones justificadas en la cabecera del script).'
);
