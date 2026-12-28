# Auditoría de activos públicos — `public/assets/aistudio/` y `public/downloads/`

> Registro 2026-12-27 (Fase 2). Esta auditoría fue la comprobación previa
> que pidió Josué. **Decisión ejecutada el 2026-12-27** con su aprobación
> («Retira ZIP e imágenes y mueve los documentos a `docs/reports/`»): ver la
> sección final «Decisión ejecutada». Las listas siguientes se conservan como
> registro de la comprobación.

## Método de comprobación

Para cada uno de los 27 archivos se buscó, en todo el repo
(excluyendo `.git/`, `node_modules/` y `dist/`):

1. **Referencia estática exacta**: nombre de archivo completo.
2. **Ruta completa y parcial**: `public/assets/aistudio`, `public/downloads`,
   `/assets/…`, `/downloads/…` y tallos parciales (`imagen_`, `Paste_December`,
   `hazloquedice`, `Captura_de_pantalla`, `NINE_REPOSITORIES`, `EVOLVED`,
   `AUDIT_REPORTS`, `yin_`).
3. **Referencias dinámicas**: construcción de rutas en runtime, globs,
   listados de directorio (`readdir` sobre `public/`), `express.static`,
   `sendFile`, enlaces de descarga en UI y endpoints de descarga.
4. **Enlaces en documentación** (README, CHANGELOG, CONTRIBUTING,
   `security_spec.md` e informes) y **dependencias en pruebas**.

## Hallazgos generales

- **Ningún archivo es dependencia de runtime**: ningún nombre aparece en
  `src/`, `server/`, `shared/`, `index.html` ni `vite.config.ts`.
- Las únicas referencias a la carpeta en código son **exclusiones de
  escáneres**: `server/autonomous/workspaceInspector.ts:91` y
  `server/capabilities/specializedAnalyzers.ts:224` excluyen el subárbol
  `public/assets/aistudio` para que los activos ruidosos no tapen el código.
  Si la carpeta se retira, esas exclusiones quedan **inofensivas** (excluir
  una ruta inexistente no rompe nada) y podrían limpiarse en una fase
  posterior; no es imprescindible tocar código.
- La prueba `tests/autonomousFullRepair460.test.ts:50,164,168` **simula**
  260 activos en esa ruta dentro de un sandbox temporal y verifica que el
  escáner la reporta como omitida; no depende de los archivos reales.
- `src/components/MediaTab.tsx:254` construye rutas en
  `public/assets/generated/` (activos generados por la app), carpeta
  distinta y no auditada aquí. `public/minato-icon.svg` sí se usa
  (`index.html:18`, `src/App.tsx`, `src/components/ChatTab.tsx`) y **debe
  conservarse**; está fuera del alcance de esta auditoría.
- Todos los archivos aparecen en los manifiestos históricos de
  `.minato-audit-baseline/`: son inventarios de su época, no dependencias;
  retirarlos no invalida esos manifiestos como registro histórico.
- Como están bajo `public/`, Vite los copia a `dist/` y se sirven
  públicamente al desplegar, aunque la app no los enlace.

## Lista A — Pueden retirarse (27 archivos, 3171374 bytes)

| Archivo | Bytes | Clasificación | Evidencia |
|---|---:|---|---|
| `public/assets/aistudio/Captura_de_pantalla_20261222_134401_bcd69411.png` | 74270 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/MINATO_NINE_REPOSITORIES_MASTER_AUDIT_77166539.html` | 81107 | Puede retirarse | Mención histórica en `docs/reports/MINATO_4.4.0_MASTER_REPORT.md`; sin uso en código/UI. |
| `public/assets/aistudio/Paste_December_19__2026_-_10_11PM_dfb25ac2` | 30094 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/Paste_December_19__2026_-_9_29AM_d40aa43d` | 25832 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/Paste_December_20__2026_-_8_20AM_d0d3bdae` | 30744 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/Paste_December_21__2026_-_6_57AM_e675a7a7` | 39054 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/Paste_December_22__2026_-_1_40PM_112e2927` | 37502 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/hazloquediceenestetext_0fb90d14.txt` | 32476 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/hazloquediceenestetext_3b3a4672.txt` | 28430 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/hazloquediceenestetext_7d1d7a0e.txt` | 53813 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/hazloquediceenestetext_e69331b3.txt` | 26704 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/imagen_3aff47c6.png` | 149570 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/imagen_4f2c4e9c.png` | 85112 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/imagen_5af70df5.png` | 99984 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/imagen_753d832e.png` | 137444 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/imagen_7f38a94c.png` | 4933 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/imagen_ccb7a2c3.png` | 10725 | Puede retirarse | Referencia negativa en `tests/optimizationIntegrity.test.ts:135` (verifica que ChatTab ya no lo usa; usa `/minato-icon.svg`). Retirarlo no afecta la prueba. |
| `public/assets/aistudio/imagen_e353fbce.png` | 262058 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/assets/aistudio/yin_0373a977.txt` | 31782 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/downloads/M001_AUDIT_REPORTS.zip` | 24133 | Puede retirarse | Mención histórica en informes M001 (`docs/reports/M001_FINAL_UNBLOCK_REPORT.md:36`, `M001_RECOVERY_AND_MULTITENANT_REPORT.md:21`); sin enlace de descarga en UI/servidor. |
| `public/downloads/MINATO_AI_STUDIO_4.8.0_EVOLVED.zip` | 1838044 | Puede retirarse | Mención histórica en informes M001 (mismas líneas que el ZIP anterior y `M001_PENDING_VERIFICATIONS_REPORT.md`); sin enlace de descarga en UI/servidor. |
| `public/downloads/m001/M001_EXECUTION_CONTEXT_MAP.md` | 16297 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/downloads/m001/M001_EXECUTIVE_SUMMARY.md` | 4717 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/downloads/m001/M001_IMPLEMENTATION_DESIGN.md` | 10042 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/downloads/m001/M001_PROJECT_ISOLATION_AUDIT.md` | 21524 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/downloads/m001/M001_SECURITY_FINDINGS.md` | 8508 | Puede retirarse | Solo aparece en manifiestos históricos de `.minato-audit-baseline/` (inventario de archivos de su época, no dependencia). |
| `public/downloads/m001/M001_TEST_PLAN.md` | 6475 | Puede retirarse | Referenciado solo desde otro documento del mismo paquete (`public/downloads/m001/M001_EXECUTIVE_SUMMARY.md`); si se retira el paquete, se retira junto. |

Nota de valor documental: los 6 Markdown de `public/downloads/m001/` y el
HTML de auditoría tienen valor como registro histórico. Técnicamente pueden
retirarse de `public/`; si Josué quiere conservar su contenido en el repo,
la alternativa es moverlos a `docs/reports/` en vez de retirarlos. Los ZIP,
imágenes y archivos «Paste…»/«hazloquediceenestetext» no tienen referencias
ni valor documental identificado fuera del respaldo y del historial Git.

## Lista B — Deben conservarse

Ninguno de los 27 archivos auditados debe conservarse por dependencia
técnica. Fuera del alcance auditado, `public/minato-icon.svg` debe
conservarse porque la app lo sirve como icono oficial.

## Decisión ejecutada (2026-12-27, local, sin publicar)

Josué aprobó: «Retira ZIP e imágenes y mueve los documentos a
`docs/reports/`». Interpretación conservadora aplicada (preservar todo
documento), 27 archivos = 10 retirados + 17 movidos:

**Retirados del repo (10)** — preservados en el respaldo
`~/workspace/backups/minato-ia-stude/2026-12-27-fase2/` y en el historial Git:

- `public/downloads/M001_AUDIT_REPORTS.zip`
- `public/downloads/MINATO_AI_STUDIO_4.8.0_EVOLVED.zip`
- `public/assets/aistudio/Captura_de_pantalla_20261222_134401_bcd69411.png`
- `public/assets/aistudio/imagen_3aff47c6.png`
- `public/assets/aistudio/imagen_4f2c4e9c.png`
- `public/assets/aistudio/imagen_5af70df5.png`
- `public/assets/aistudio/imagen_753d832e.png`
- `public/assets/aistudio/imagen_7f38a94c.png`
- `public/assets/aistudio/imagen_ccb7a2c3.png`
- `public/assets/aistudio/imagen_e353fbce.png`

**Movidos con contenido íntegro verificado por SHA-256 antes/después (17):**

- Los 6 Markdown de `public/downloads/m001/` → `docs/reports/m001/`
  (`M001_EXECUTION_CONTEXT_MAP.md`, `M001_EXECUTIVE_SUMMARY.md`,
  `M001_IMPLEMENTATION_DESIGN.md`, `M001_PROJECT_ISOLATION_AUDIT.md`,
  `M001_SECURITY_FINDINGS.md`, `M001_TEST_PLAN.md`).
- El HTML de auditoría y los 10 textos de `public/assets/aistudio/` →
  `docs/reports/aistudio-archive/`
  (`MINATO_NINE_REPOSITORIES_MASTER_AUDIT_77166539.html`, los 5
  `Paste_December_*`, los 4 `hazloquediceenestetext_*.txt` y
  `yin_0373a977.txt`).

Tras la ejecución, `public/` contiene solo `minato-icon.svg`. Las exclusiones
de escáneres sobre `public/assets/aistudio` quedan inofensivas y no se tocó
código.
