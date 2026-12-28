#!/usr/bin/env node
// Fase 6 (2026-12-27): typecheck de las pruebas con línea base histórica.
//
// tsconfig.json excluía tests/, así que los errores de tipos en pruebas
// eran invisibles (321 al medir por primera vez). Corregirlos todos de
// golpe exigiría tocar decenas de archivos y arriesgar aserciones; en su
// lugar esta línea base (scripts/typecheck-tests-baseline.json) registra
// el conteo por archivo y SOLO puede reducirse: el comando falla si un
// archivo nuevo introduce errores o si un archivo conocido aumenta su
// conteo. Al corregir errores, actualiza la línea base a la baja con
// `node scripts/typecheck-tests.mjs --update` (nunca al alza: --update
// también se niega a subir conteos).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(root, 'scripts', 'typecheck-tests-baseline.json');
const update = process.argv.includes('--update');

let output = '';
try {
  output = execFileSync(
    process.execPath,
    [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', 'tsconfig.tests.json'],
    { cwd: root, encoding: 'utf-8' }
  );
} catch (error) {
  output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
}

const counts = {};
for (const match of output.matchAll(/^(.+?)\(\d+,\d+\): error TS\d+:/gm)) {
  const file = match[1].replaceAll('\\', '/');
  counts[file] = (counts[file] ?? 0) + 1;
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);

const baseline = fs.existsSync(baselinePath)
  ? JSON.parse(fs.readFileSync(baselinePath, 'utf-8'))
  : { total: 0, files: {} };

if (update) {
  const regressions = Object.entries(counts).filter(
    ([file, count]) => count > (baseline.files[file] ?? 0)
  );
  if (regressions.length > 0) {
    console.error('La línea base no puede crecer. Archivos con más errores que la línea base:');
    for (const [file, count] of regressions) {
      console.error(`  ${file}: ${baseline.files[file] ?? 0} -> ${count}`);
    }
    process.exit(1);
  }
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(baselinePath, `${JSON.stringify({ total, files: sorted }, null, 2)}\n`);
  console.log(`Línea base actualizada a la baja: ${total} errores en ${Object.keys(counts).length} archivos.`);
  process.exit(0);
}

const regressions = Object.entries(counts).filter(
  ([file, count]) => count > (baseline.files[file] ?? 0)
);
if (regressions.length > 0) {
  console.error('Typecheck de pruebas: errores nuevos o crecientes respecto a la línea base:');
  for (const [file, count] of regressions) {
    console.error(`  ${file}: línea base ${baseline.files[file] ?? 0}, ahora ${count}`);
  }
  console.error('Corrige los errores; la línea base solo puede reducirse.');
  process.exit(1);
}
console.log(
  `Typecheck de pruebas OK contra línea base: ${total} errores históricos en ` +
    `${Object.keys(counts).length} archivos (línea base ${baseline.total}); sin errores nuevos.`
);
if (total < baseline.total) {
  console.log('Hay menos errores que la línea base: actualízala a la baja con `node scripts/typecheck-tests.mjs --update`.');
}
