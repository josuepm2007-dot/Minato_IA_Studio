#!/usr/bin/env node
/**
 * Presupuesto de bundle (Fase 5, 2026-12-27).
 *
 * Lee dist/assets tras `npm run build` y falla si algún chunk JS supera
 * su presupuesto. Las pestañas ya se cargan con React.lazy desde
 * src/App.tsx; este guardián evita que un chunk crezca sin decisión
 * consciente. Presupuestos fijados sobre la medición de la Fase 5 con
 * margen de crecimiento razonable:
 *   vendor-firebase 593,67 kB -> 650 kB (auth+firestore de cliente;
 *     reducirlo exige carga diferida de Firestore, decisión de producto)
 *   vendor-react    221,84 kB -> 260 kB
 *   resto (index y pestañas, máx. GlobalChatTab 202,28 kB) -> 260 kB
 * Uso: npm run build && npm run bundle:budget
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const assetsDir = join(process.cwd(), 'dist', 'assets');
const BUDGETS = [
  { pattern: /^vendor-firebase-.*\.js$/, limitKb: 650 },
  { pattern: /^vendor-react-.*\.js$/, limitKb: 260 },
  { pattern: /\.js$/, limitKb: 260 },
];

let files;
try {
  files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
} catch {
  console.error('Presupuesto de bundle: no existe dist/assets; ejecuta antes npm run build.');
  process.exit(1);
}

let failed = false;
const rows = files
  .map((file) => ({ file, kb: statSync(join(assetsDir, file)).size / 1000 }))
  .sort((a, b) => b.kb - a.kb);

for (const { file, kb } of rows) {
  const { limitKb } = BUDGETS.find((b) => b.pattern.test(file));
  const ok = kb <= limitKb;
  if (!ok) failed = true;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${file} ${kb.toFixed(2)} kB / ${limitKb} kB`);
}

if (failed) {
  console.error('Presupuesto de bundle superado: divide el chunk o ajusta el presupuesto con justificación en este script.');
  process.exit(1);
}
console.log(`Presupuesto de bundle OK: ${rows.length} chunks dentro de su límite.`);
