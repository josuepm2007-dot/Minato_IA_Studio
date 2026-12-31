# Checklist de release — MINATO AI STUDIO

> Estado real a 2026-12-28. Josué aprobó publicar en GitHub el
> 2026-12-28; este documento se incluye en el commit de publicación de
> las Fases 0–7 (v5.2.0). Cada punto dice hecho / pendiente /
> bloqueado y por quién. Nada se marca hecho sin evidencia.

## Decisiones de Josué (bloquean la publicación)

- [x] **Licencia Apache-2.0** — decidida por Josué el 2026-12-28 y
  aplicada en local (`LICENSE` + campo `license` en `package.json`).
- [ ] **Renombrar el repo a `Minato_IA_Studio`** — decidido el
  2026-12-28; pendiente de ejecutar en GitHub al publicar.
- [ ] **Descripción y temas del repo** — texto y temas aprobados el
  2026-12-28 (ver `DECISION-PRODUCTO.md`); pendiente de aplicar en
  GitHub al publicar (hoy dice «z»).
- [x] **Versión 5.2.0** — decidida y aplicada en local el 2026-12-28.
- [x] **Visibilidad y modelo** — público auto-hospedado, decidido el
  2026-12-28.
- [x] **Publicar sí/no y cómo** — Josué aprobó publicar en GitHub el
  2026-12-28.

## Hecho y verificado en local

- [x] Fases 0–6 completadas localmente con respaldo SHA-256 por fase
  fuera del repo y suite en verde (1087/1087).
- [x] `npm run verify` en verde (lint 0 errores, tipado + línea base,
  381 rutas, secretos 0, suite, build, presupuesto de bundle).
- [x] Inventario de rutas y matriz de aislamiento (Fase 3).
- [x] Escaneo de secretos en verde; ningún secreto real en el repo.
- [x] Documentación: índice, arquitectura, plan por fases, auditoría de
  `public/`, decisión de producto, borrador de release y borrador de
  privacidad (esta fase).
- [x] Simulacro de respaldo/restauración: respaldo de la Fase 6
  restaurado en temporal y verificado **495/495** por manifiesto
  SHA-256, sin faltantes ni extra; procedimiento en
  [`ARCHITECTURE.md`](ARCHITECTURE.md).
- [x] Instalación limpia desde copia sin `.git`/`node_modules`/`dist`/
  `coverage` siguiendo el README: `npm ci` (472 paquetes, 23,97 s),
  `cp .env.example .env`, `npm run build` (11,94 s) y arranque en
  `127.0.0.1:3000` con 200 en `/` y en `/api/health` (versión 5.1.0).
  El README funcionó tal cual, sin correcciones; temporal borrado.

## Publicación

- [x] **Commit de las Fases 0–7** — publicado el 2026-12-28 con la
  aprobación explícita de Josué, como un solo commit honesto
  (`Fases 0–7: estabilización, seguridad, modularización y calidad
  (v5.2.0)`), porque la herramienta de publicación disponible crea
  commits snapshot sin historial local y los borrados van en commits
  separados. El detalle por fase vive en
  [`PLAN-MEJORAS.md`](PLAN-MEJORAS.md) y en el `CHANGELOG.md`.
- [ ] **Workflow de CI** (`.github/workflows/ci.yml`): la integración
  puede no poder escribir workflows (pasó en MINATO-NEXUS); si el push
  lo rechaza, Josué debe subirlo manualmente desde la web de GitHub.
  Bloqueado por: publicación + posible subida manual de Josué.
- [ ] **Estreno de CI**: primer run real con `npm audit
  --audit-level=high` (localmente el registro bloqueó el endpoint de
  auditoría) y `cargo test --workspace` (sin toolchain Rust local).
  Pueden salir hallazgos que hoy no se conocen; hay que mirarlos antes
  de anunciar la release. Bloqueado por: publicación.
- [ ] **Tag y release en GitHub** con las notas de
  [`RELEASE-DRAFT.md`](RELEASE-DRAFT.md), solo tras CI en verde y con
  la versión decidida aplicada en el mismo commit.
- [ ] **Descripción y temas del repo** actualizados en GitHub.

## Pendientes técnicos conocidos (no bloquean una beta honesta)

- [ ] **Capturas visuales** de regresión (Fase 5): sin navegador en el
  entorno de trabajo; pendientes de revisión con Josué antes de
  anunciar. Bloqueado por: entorno/Josué.
- [ ] **Emulador de Firestore**: procedimiento exacto en
  `ARCHITECTURE.md`; requiere Firebase CLI + Java. Bloqueado por:
  entorno.
- [ ] **`runStream`** (~7.044 líneas en un método): extracción por
  fases con caracterización adicional. Trabajo futuro documentado.
- [ ] **Línea base de tipos de pruebas**: 319 errores históricos en 71
  archivos; solo puede reducirse.
- [ ] **53 avisos `exhaustive-deps`** históricos de React Hooks.
- [ ] **Accesibilidad**: etiquetas asociadas en inputs y pasada de
  foco/contraste con revisión visual.
- [ ] **`vendor-firebase` 593,67 kB**: diferir Firestore es decisión de
  producto, no aplicada.
- [ ] Cobertura de frontend baja (9,38 % líneas en `src/`, sin pruebas
  de render).

## Si se hace público: privacidad y soporte

- [ ] Revisar y aprobar [`PRIVACY-DRAFT.md`](PRIVACY-DRAFT.md) contra el
  despliegue real; hoy es borrador sin publicar y sin contactos.
- [ ] Decidir canal de soporte y de reporte de seguridad (p. ej. issues
  de GitHub) y declararlo en el README; hoy no hay ninguno declarado.
- [ ] Si se hospeda una instancia para terceros (no recomendado por
  ahora): costes Cloud Run/Firebase, secretos compartidos para
  `maxScale > 1`, abuso de claves comunitarias, borrado de datos y
  política de privacidad real, antes de abrirla.

## Registro de verificación de esta fase

- Respaldo previo Fase 6: hash del tar.gz verificado íntegro antes de
  tocar nada.
- Instalación limpia (2026-12-27): copia de 498 archivos a temporal
  fuera del repo; `npm ci` 472 paquetes en 23,97 s; build en 11,94 s
  (1719 módulos, `dist/` 2,3 MB); arranque en loopback en 7,27 s hasta
  `/api/health` 200; `/` 200 con título «MINATO Beta». Sin discrepancias
  con el README. Nota de entorno: el primer intento en `/tmp` (tmpfs de
  512 MB) falló por espacio (`node_modules` ocupa 492 MB) y se repitió
  en disco; se fijó `MINATO_DATA_DIR` en el temporal para no escribir en
  `~/.minato`. Temporal borrado y repo intacto.
- `npm run verify` final y respaldo de la Fase 7: se ejecutan al cierre
  de la fase y se registran en el informe a Josué.

## Release 5.3.0 (Fase 60, 2026-12-31)

> Notas en [`RELEASE-5.3.0-DRAFT.md`](RELEASE-5.3.0-DRAFT.md).
> Josué aprobó publicar la release 5.3.0 el 2026-12-31.

- [x] Notas de release 5.3.0 redactadas desde el CHANGELOG
  (Fases 8–59), con limitaciones honestas de beta.
- [x] Versión propuesta 5.3.0 (funciones nuevas desde el tag
  `v5.2.0`); `package.json` sigue en 5.2.0 a propósito.
- [x] Josué aprueba la versión 5.3.0 y el texto de las notas
  (2026-12-31, por WhatsApp).
- [x] Commit de release que sube la versión a 5.3.0 en
  `package.json`, `package-lock.json`, `shared/version.ts`,
  `metadata.json`, `index.html`, README y CHANGELOG.
- [ ] CI en verde del commit de release (incluye `npm audit`).
- [ ] Tag `v5.3.0` y release en GitHub con las notas aprobadas.
- [ ] Anuncio (Instagram/LinkedIn) solo con capturas reales y texto
  aprobado por Josué, sin exagerar: beta en mejora.
