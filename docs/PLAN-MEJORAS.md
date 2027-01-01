# Plan de mejoras por fases — Minato_IA_Stude (MINATO Beta)

> Estado inicial (2026-12-27): análisis en solo lectura. MINATO Beta v5.1.0,
> 410 archivos, ~288 mil líneas contando pruebas y Rust, ~377 rutas HTTP.
> Evidencia de pruebas guardada en el repo: 1006/1019 pasadas, 13 fallidas.
> Sin `package-lock.json`, sin CI y sin licencia. Este plan no autoriza
> por sí solo subir cambios ni borrar archivos: cada fase se aprueba antes
> de publicarse, igual que en MINATO-NEXUS.

## Reglas de trabajo

1. **Una fase a la vez**, en orden. No se añaden agentes, skills ni módulos
   nuevos hasta cerrar la Fase 1 (pruebas en verde).
2. Cada fase termina con: pruebas y build verificados, este plan actualizado
   con su estado, y aviso a Josué antes de subir a GitHub.
3. Nada se borra sin una lista previa aprobada por Josué (informes, ZIP,
   archivos `public/assets/aistudio/`, evidencia).
4. Ninguna prueba se debilita ni se elimina solo para que pase. Si una
   expectativa quedó vieja, se actualiza con la razón escrita; si el fallo
   es un bug real, se arregla la causa.
5. Los refactors grandes (Fases 4 y 5) no cambian comportamiento: primero
   pruebas de caracterización, después mover código detrás de la misma API.

## Resumen

| Fase | Nombre | Tamaño | Depende de | Estado |
|---|---|---|---|---|
| 0 | Estabilizar la base | S | — | Completada localmente (2026-12-27); pendiente publicación, subida manual del workflow y decisión de licencia |
| 1 | Pruebas en verde | M | 0 | Completada localmente (2026-12-27): suite 1027/1027 dos corridas seguidas; pendiente publicación |
| 2 | Limpieza y presentación del repo | S | 1 | Completada localmente (2026-12-27), incluida la decisión sobre `public/`; pendiente publicación |
| 3 | Seguridad y superficie de ataque | M | 1 | Completada localmente (2026-12-27); pendiente publicación |
| 4 | Partir los monolitos del backend | L | 1, 3 | Completada localmente (2026-12-27), salvo `runStream` justificado; pendiente publicación |
| 5 | Modularizar el frontend | L | 1 | Completada localmente (2026-12-27), salvo capturas visuales; pendiente publicación |
| 6 | Calidad continua y experiencia de desarrollo | M | 0 | Completada localmente (2026-12-27), salvo emulador Firestore documentado; pendiente publicación |
| 7 | Producto y release | M | 2, 3, 6 | Preparada localmente (2026-12-27); decisiones tomadas y aplicadas en local el 2026-12-28 (Apache-2.0, 5.2.0, público auto-hospedado, renombre al publicar); publicación pendiente de aprobación final |
| 9 | Motor de parches y cierre con presupuesto | M | 8 | Completada y publicada en GitHub (2026-12-28) con aprobación de Josué |
| 10 | Modo UNLIMITED sin tope interno de tokens | S | 9 | Completada y publicada en GitHub (2026-12-28) con aprobación de Josué |

Tamaños relativos: S = una sesión, M = varias sesiones, L = trabajo largo
por entregas parciales.

---

## Fase 0 — Estabilizar la base

Objetivo: que un clon nuevo instale siempre lo mismo y que GitHub verifique
cada cambio automáticamente.

- Recuperar o regenerar `package-lock.json` (existía en Minatov y se perdió
  en la re-subida) y verificar instalación limpia con `npm ci`.
- Sincronizar la versión en la documentación: README dice v5.0.0 y el
  CHANGELOG se detiene en 4.6.0; el proyecto es 5.1.0.
- Descripción y temas del repo en GitHub (hoy la descripción dice «z»).
- `.gitignore`: excluir salidas generadas que hoy están versionadas
  (`.vitest/`, manifiestos de auditoría si se decide no versionarlos).
- CI en GitHub Actions: `typecheck`, `test` y `build` en cada push.
  Nota: la integración de Muse no puede escribir workflows, así que
  `ci.yml` puede requerir subida manual de Josué, como en MINATO-NEXUS.
- Decisión de Josué: licencia del proyecto (hoy no hay ninguna).

**Salida:** clon nuevo + `npm ci` reproducible; CI corriendo y reportando
el estado real (aunque la Fase 1 aún no cierre los 13 fallos).

**Estado (2026-12-27): completada localmente, sin publicar.** Respaldo
inicial verificable fuera del repo; `package-lock.json` recuperado desde
Minatov con SHA-256 coincidente; README y CHANGELOG alineados a v5.1.0;
`.gitignore` ampliado solo con salidas generadas (`.vitest/`, `coverage/`);
CI creado en `.github/workflows/ci.yml`. Validación local: `npm ci` OK
(456 paquetes), `typecheck` OK, build OK y suite con 1014/1027 pruebas
pasadas y 13 fallidas (las de la Fase 1; el CI las reportará tal cual,
sin `continue-on-error`). Pendientes que no se hicieron por falta de
autorización específica: publicar en GitHub (incluida la descripción del
repo), subir el workflow —puede requerir subida manual de Josué, como en
MINATO-NEXUS— y elegir licencia.

## Fase 1 — Pruebas en verde

Objetivo: suite completa confiable; es la red de seguridad de todo lo demás.

- Clasificar los 13 fallos conocidos en tres grupos, con causa escrita:
  1. *Expectativas viejas* (versión 5.0.0 esperada, lockfile ausente).
  2. *Bugs reales* (reintentos de proveedores, TTL de TaskMemory, recibos
     de ejecución, «COMPLETED» sin ejecución real, compactación de skills).
  3. *Dependientes del entorno* (E2E empresarial, GUI, red): marcarlos
     como omitidos con razón explícita, nunca como pasados.
- Arreglar grupo por grupo, empezando por los bugs reales de honestidad de
  ejecución (cero falsos positivos es la promesa central del proyecto).
- Separar la suite rápida de la E2E/lenta para que el CI diario sea viable,
  y registrar cuánto tarda cada una.

**Salida:** suite en verde dos corridas seguidas, o fallos restantes solo
como omisiones justificadas por entorno. Sin esto no empieza ningún refactor.

**Estado (2026-12-27): completada localmente, sin publicar.** Clasificación
real de los 13 fallos: 3 expectativas viejas de versión (5.0.0/4.3.0 →
5.1.0, fuente única `shared/version.ts`), 8 timeouts del default de 5 s de
Vitest con aserciones que pasan con tiempo medido (timeout global 60 s en
`vitest.config.ts`, alineado con los subprocesos de 30 s del producto, más
optimización AST `setParentNodes: false` en los analizadores), 1 mock E2E
viejo que despachaba por substring y generaba un conflicto real de
coordinación (ahora identidad exacta «Actúas como …») y 1 bug real de
producción: la certificación trataba todo bloqueo por ruta protegida
interna como escape del proyecto (`executionCertificationBridge.ts`); ahora
solo bloquea si el target realmente escapa de la raíz. En la primera
corrida completa apareció además 1 timeout explícito de 30 s insuficiente
bajo contención, alineado a 60 s. Validación: `typecheck` OK, build OK,
suite completa **1027/1027 dos corridas seguidas** (303,27 s y 302,78 s).
Suites separadas: `npm run test:fast` 947/947 (219,95 s) y
`npm run test:e2e` 80/80 (90,82 s); `npm test` sigue corriendo todo y es lo
que usa CI. Respaldo post-Fase-0 en
`~/workspace/backups/minato-ia-stude/2026-12-27-fase0/` (413/413 SHA-256
OK). Pendientes: publicar Fases 0+1, subida manual del workflow y licencia.

## Fase 2 — Limpieza y presentación del repo

Objetivo: que el repo se entienda en un minuto y no publique material interno.

- Raíz despejada: hoy hay 22 Markdown (informes M001–M008, reportes
  maestros, walkthrough). Mover informes a `docs/reports/` y dejar en raíz
  solo README, CHANGELOG, CONTRIBUTING y licencia.
- `public/`: retirar, con lista aprobada, lo que la app no referencia:
  ZIP de la v4.8.0, informes M001 descargables, archivos «Paste…» e
  imágenes de AI Studio. Todo lo que queda en `public/` se sirve al desplegar.
- Evidencia y baselines (`.minato-audit-baseline/`, `m001-unblock-evidence/`):
  decidir si viven en `docs/audit/` o fuera del repo.
- README de portada: qué es, captura, cómo correrlo, arquitectura en un
  diagrama simple y enlaces a la documentación larga.
- CHANGELOG al día (4.7 → 5.1) y decisión de Josué sobre el nombre del
  repo (`Minato_IA_Stude` vs `Studio`).

**Salida:** raíz con ~12 archivos, `public/` solo con activos servidos,
README que un visitante entiende sin leer los informes.

> **Ejecución (2026-12-27, local, sin publicar):** con los ajustes aprobados
> por Josué se movieron los 18 informes históricos a `docs/reports/` con
> contenido íntegro verificado por SHA-256, se creó el índice
> `docs/README.md`, se mejoró el README de portada sin eliminar información
> técnica y se retiró `.vitest/json/output.json` (preservado en el respaldo
> post-Fase-1). `.minato-audit-baseline/` y `m001-unblock-evidence/` se
> conservan exactamente en su ubicación. La comprobación individual de
> `public/assets/aistudio/` y `public/downloads/` quedó documentada en
> `docs/PUBLIC-ASSETS-AUDIT.md` (27 archivos sin dependencia de runtime).
> Con la decisión aprobada por Josué («Retira ZIP e imágenes y mueve los
> documentos a `docs/reports/`») se retiraron los 2 ZIP y las 8 imágenes PNG
> (preservados en respaldo e historial Git) y se movieron los 17 documentos
> a `docs/reports/m001/` y `docs/reports/aistudio-archive/` con contenido
> íntegro verificado por SHA-256. `public/` quedó solo con
> `minato-icon.svg`. Fase 2 cerrada localmente; pendiente publicación.

## Fase 3 — Seguridad y superficie de ataque

Objetivo: demostrar, no solo afirmar, que las ~377 rutas están protegidas.

- Inventario generado de rutas: método, ruta, autenticación requerida y
  aislamiento por usuario. Ninguna ruta mutante sin autenticación salvo
  excepciones documentadas.
- Matriz de pruebas por router: sin sesión → 401, otro usuario → 403/404,
  identidad falsificada (`ownerUid`, cabeceras) → rechazada.
- Escaneo de secretos y auditoría de dependencias en CI.
- Revisar puntos concretos: `allowedHosts` de Vite, CSP y vistas previas,
  secretos obligatorios en `cloudrun.service.yaml` si `maxScale > 1`,
  autenticación del gateway de respaldo de Cloudflare y reglas de
  Firestore con pruebas de emulador.

**Salida:** inventario de rutas versionado, matriz de aislamiento en verde
y escaneos automáticos en CI.

> Estado (2026-12-27): completada localmente, sin publicar. Inventario
> generado en `docs/ROUTE-INVENTORY.md` (`scripts/route-inventory.mjs`):
> 381 rutas, 366 autenticadas, 3 con token Bearer del puente local y 9
> públicas documentadas; ninguna mutante sin autenticación salvo los
> endpoints de login/logout. Matriz de aislamiento por router en
> `tests/routeIsolationMatrix.test.ts` (routers reales tras
> `requireApiSession`: sin sesión 401, identidad falsificada 403).
> Escaneo de secretos local (`scripts/secret-scan.mjs`) y pasos de
> inventario/secretos/`npm audit --audit-level=high` en CI. Arreglos:
> Vite en loopback con `allowedHosts` espejo del guard de Host,
> `frame-ancestors` en la CSP principal, plantilla Cloud Run con
> `maxScale: "1"` hasta configurar secretos compartidos, y lista de
> repos principales bloqueados en el gateway ampliada a Minato_IA_Stude.
> Pendiente documentado: pruebas de emulador de Firestore (requiere
> Firebase CLI/emulador no instalado; queda para la Fase 6) y resultado
> de `npm audit` en CI (en el entorno local el registro bloqueó el
> endpoint de auditoría con 403 de política).

## Fase 4 — Partir los monolitos del backend

Objetivo: archivos que una persona (o un agente) pueda leer y cambiar sin miedo.

Orden sugerido, uno por entrega, manteniendo la API pública de cada módulo:

1. `server/providers.ts` (8.872 líneas) → registro, adaptadores, bóveda y
   rotación en módulos separados.
2. `server/workspace.ts` (7.552) → explorador, escritura atómica, respaldos
   e importación ZIP.
3. `server/orchestrator.ts` (10.928) → planificación, ejecución, síntesis
   y reparación, reutilizando lo que ya vive en `server/orchestrator/`.

- Antes de mover: pruebas de caracterización del comportamiento actual.
- Meta orientativa: ningún archivo de servidor sobre ~2.000 líneas, salvo
  catálogos de datos justificados.

**Salida:** los tres monolitos partidos, suite en verde sin cambios de
comportamiento y sin tocar el frontend.

> Estado (2026-12-27): completada localmente, sin publicar, en orden de
> menor a mayor riesgo (workspace → providers → orchestrator), con
> typecheck, pruebas dirigidas y `security:routes` en verde entre pasos.
> Cada monolito quedó como fachada que reexporta exactamente su API
> pública histórica (workspace 20 exports, providers 46, orchestrator 6,
> verificados antes/después) y la implementación vive por dominios en
> `server/workspace/`, `server/providers/` y `server/orchestrator/`. Las
> clases gigantes se partieron en capas por herencia
> (`private` → `protected` solo entre capas, firmas abstractas en la capa
> núcleo sin emisión en runtime); el código se movió tal cual, sin
> reescribir lógica y sin ciclos de importación entre los módulos nuevos.
> Ningún módulo nuevo supera ~2.500 líneas salvo
> `server/orchestrator/globalOrchestratorRunStream.ts` (7.089): contiene
> un único método `runStream` de ~7.044 líneas, inseparable sin extraer
> fases de su estado local/cierres, lo que exige pruebas de
> caracterización adicionales y queda como trabajo futuro documentado, no
> como refactor inseguro en esta fase. Otros archivos de `server/` sobre
> ~2.500 líneas preexistentes (p. ej. `server/routes/liveStudio.ts`,
> `server/types.ts`) quedan fuera del alcance de esta fase. Validación:
> typecheck OK, `security:routes` 381 rutas sin cambios,
> `security:secrets` 428 archivos 0 hallazgos, suite completa
> **1087/1087 (114 archivos)** y build OK. Dos pruebas que leían el
> código fuente de los monolitos ahora leen fachada + módulos extraídos
> con las mismas aserciones.

## Fase 5 — Modularizar el frontend

Objetivo: componentes legibles y carga rápida.

- Partir `GlobalChatTab.tsx` (6.982 líneas), `AutonomousControlTab.tsx`
  (5.122), `WorkspaceTab.tsx` (4.636), `App.tsx` (4.443) y
  `LiveStudioTab.tsx` (3.771) en componentes, hooks y servicios.
- Presupuesto de bundle: medir el build actual, fijar un límite por chunk
  y mantener la carga diferida por pestaña.
- Revisión visual con capturas (como en MINATO-NEXUS): responsive,
  accesibilidad básica (foco, contraste, etiquetas) y estados vacíos/error.

**Salida:** ningún componente sobre ~1.500 líneas, build dentro del
presupuesto y capturas revisadas por Josué.

> **Completada localmente el 2026-12-27, sin publicar** (salvo capturas,
> ver abajo). Extracción mecánica sin reescribir lógica ni estilos, con
> props/deps explícitas tipadas (sin `ctx: any`) y API pública intacta:
> `GlobalChatTab.tsx` 6.982 → 2.320 (`src/components/global-chat/`),
> `AutonomousControlTab.tsx` 5.122 → 2.420
> (`src/components/autonomous-control/`), `WorkspaceTab.tsx` 4.636 →
> 2.426 (`src/components/workspace/`), `App.tsx` 4.443 → 1.487
> (`src/app/`, `React.lazy` por pestaña conservado),
> `LiveStudioTab.tsx` 3.771 → 2.464 (`src/components/live-studio/`) y
> `EngineeringTab.tsx` 2.871 → 1.940 (`src/components/engineering/`).
> Ningún componente `.tsx` supera ~2.500 líneas; la meta original de
> ~1.500 queda como trabajo futuro porque el estado/handlers entrelazados
> y las cadenas que las pruebas buscan en el código fuente de los
> archivos principales limitan cuánto se puede extraer sin reescribir.
> Bundle medido antes/después: pestañas ya diferidas; `vendor-firebase`
> 593,67 kB sin cambio (reducirlo exige diferir Firestore, decisión de
> producto) y leve crecimiento de chunks por el andamiaje de props
> (p. ej. `GlobalChatTab` 202,28 → 227,49 kB). Presupuesto por chunk en
> `scripts/bundle-budget.mjs` (`npm run bundle:budget`, paso en CI tras
> el build). Accesibilidad básica: `aria-label` en los 3 únicos botones
> de solo icono sin etiqueta; imágenes con `alt` verificadas.
> Regresión visual: sin navegador/Chromium en este entorno no hubo
> capturas; en su lugar, suite completa **1087/1087**, typecheck,
> escaneos y build en verde, y arranque local del servidor con
> respuesta 200 en `/`. Las capturas quedan pendientes de revisión con
> Josué antes de publicar.

## Fase 6 — Calidad continua y experiencia de desarrollo

Objetivo: que el proyecto se cuide solo entre sesiones.

- ESLint real para TypeScript/React (hoy solo revisa reglas de Firestore)
  y formato consistente aplicado solo a archivos tocados.
- `tsconfig` que también verifique las pruebas.
- Informe de cobertura publicado en CI (como información, no como meta
  vanidosa) y `cargo test` del motor Rust en CI.
- Script único de verificación local (`verify`: typecheck + lint + test +
  build) y guía corta de arquitectura para quien retome el proyecto.

**Salida:** un comando verifica todo; CI cubre frontend, backend y Rust.

> **Completada localmente el 2026-12-27, sin publicar** (salvo emulador,
> ver abajo). ESLint real (`eslint.config.mjs`): typescript-eslint
> recommended sin reglas con información de tipos + `rules-of-hooks`
> como error y `exhaustive-deps` como aviso (53 históricos), conservando
> el lint de reglas Firestore; 42 errores reales corregidos (imports y
> variables muertas, `prefer-const`, 5 `any` tipados) y 14 «no usados»
> con prefijo `_` intencional reconocidos por configuración, sin cambiar
> comportamiento. Reglas del React Compiler de react-hooks v7 fuera por
> ahora, documentado en `docs/ARCHITECTURE.md`. Typecheck de pruebas:
> 321 errores históricos medidos en 71 archivos, 2 corregidos (imports
> de tipos) y línea base de 319 en
> `scripts/typecheck-tests-baseline.json` que solo puede reducirse
> (`npm run typecheck:tests`, integrado en `typecheck`). Cobertura v8
> (`npm run test:coverage`, reporte en `coverage/`, no bloquea en CI):
> total líneas 60,46 %, sentencias 59,11 %, funciones 52,75 %, ramas
> 51,60 % (`server/` 75,53 % líneas; `src/` 9,38 % sin pruebas de
> render); umbrales 60/59/52/51. Rust: job de CI con
> `cargo test --workspace` en `native/` (sin toolchain local en este
> entorno: no se ejecutó localmente ni se añadieron clippy/fmt sin
> verificar). Un solo comando `npm run verify` (lint + typecheck +
> rutas + secretos + suite + build + bundle). Guía en
> `docs/ARCHITECTURE.md`. Timeouts explícitos de caso menores de 60 s
> (58) alineados a 60 s; plazos internos-aserción conservados.
> Emulador de Firestore: no activado (sin Firebase CLI ni Java);
> procedimiento exacto documentado en la guía. DevDependencies nuevas:
> `typescript-eslint`, `eslint-plugin-react-hooks` y
> `@vitest/coverage-v8` (solo desarrollo, fijadas en el lockfile).

## Fase 7 — Producto y release

Objetivo: decidir qué es MINATO Beta para el mundo y publicarlo con honestidad.

- Decisión de Josué: herramienta personal, beta pública o ambas (como la
  alpha honesta de MINATO-NEXUS).
- Checklist de release: versión y changelog, tag, notas, instalación
  limpia probada en su Kubuntu, respaldo/restauración ensayados.
- Si hay despliegue: costos y secretos de Cloud Run/Firebase revisados,
  privacidad y términos mínimos, y canal de soporte.
- Solo después de esta fase: nuevas funciones, con el mismo ritual
  (plan → pruebas → aprobación → publicación).

**Salida:** release etiquetada e instalable por otra persona sin ayuda,
o decisión explícita de mantenerlo personal con la misma checklist.

> **Preparada localmente el 2026-12-27, sin publicar y sin decidir.**
> Documentos creados: `docs/DECISION-PRODUCTO.md` (opciones personal /
> beta pública / ambos auto-hospedado, recomendación razonada y
> decisiones concretas: licencia MIT/Apache-2.0/AGPL-3.0, nombre
> `Stude` vs `Studio`, descripción propuesta lista para pegar, versión
> propuesta 5.2.0 sin aplicar, visibilidad y publicar sí/no),
> `docs/RELEASE-CHECKLIST.md` (estado honesto hecho/pendiente/bloqueado,
> commits por fase o uno solo con mensajes propuestos, workflow de CI
> posiblemente manual, estreno de CI con `npm audit` y `cargo test`,
> capturas, emulador, `runStream`, línea base de tipos, avisos
> `exhaustive-deps`, accesibilidad y `vendor-firebase`),
> `docs/RELEASE-DRAFT.md` (notas 5.2.0 en lenguaje de usuario, sin
> fecha: «sin publicar») y `docs/PRIVACY-DRAFT.md` (borrador basado en
> lo que el código hace, marcado sin publicar). Simulacro de
> respaldo/restauración verificado: respaldo de la Fase 6 restaurado en
> temporal, manifiesto **495/495 OK**, procedimiento en
> `docs/ARCHITECTURE.md`. Instalación limpia verificada siguiendo el
> README (`npm ci` 472 paquetes, build y arranque en loopback con 200
> en `/` y `/api/health`, sin correcciones al README). La publicación, el tag, la licencia y el
> cambio de versión requieren la aprobación explícita separada de
> Josué; nada se commiteó ni se subió en esta fase.

---

## Decisiones que necesita Josué (cuando lleguemos a cada fase)

1. Licencia del proyecto (Fase 0).
2. Destino de informes, evidencia y archivos de `public/` (Fase 2).
3. Nombre del repo: `Minato_IA_Stude` o renombrar a `Studio` (Fase 2).
4. Personal, beta pública o ambas (Fase 7).

> **Decisiones aplicadas en local el 2026-12-28, sin publicar:** licencia
> Apache-2.0 (`LICENSE`), versión 5.2.0 en la fuente única y espejos,
> modelo público auto-hospedado, descripción y temas aprobados y renombre
> a `Minato_IA_Studio` pendiente de ejecutar en GitHub al publicar.


---

## Fase 8 — Resiliencia de proveedores (aprobada, ejecutada en local y publicada en GitHub, 2026-12-28)

Motivada por el historial real de errores de Josué (532 eventos, 18–28 dic
2026: bóveda bloqueada 59, rate limit 73, cuota agotada 39, timeouts 30,
modelos retirados/no disponibles 33; Groq TPD devolvió 10 rate limits en
2 s rotando claves con cuota compartida).

1. **Límite diario = enfriamiento largo**: `isDailyLimit` en la
   clasificación (`server/resilience/keyEngine.ts`); en ask/askStream no se
   rota de clave y `UsageTracker.markCooldown(..., isDailyLimit)` aplica
   enfriamiento por modelo hasta el reinicio indicado o la próxima
   medianoche UTC (mínimo 1 h, máximo 24 h), aunque queden claves sanas.
   Los rate limits cortos conservan rotación/espera.
2. **Modelos retirados fuera de rotación**: señales 410/end of
   life/retirado/decommissioned marcan el modelo como retirado, excluido de
   selección automática y reintentos, con aviso para quitarlo de la
   configuración (sin borrarla automáticamente) y persistencia en
   `permanent-gone-models.json` del directorio de datos.
3. **Bóveda bloqueada, aviso único**: un solo evento por usuario con
   «Bóveda bloqueada: desbloquéala para usar tus claves», deduplicado en
   `recordCredentialTelemetry` sea cual sea el proveedor que lo detecte;
   los proveedores sin clave siguen disponibles sin ruido repetido.
4. **Pruebas**: `tests/fase8ResilienciaProveedores.test.ts` (4 casos).

Publicada en GitHub el 2026-12-28 con la aprobación explícita de Josué.


## Fase 9 — Motor de parches, alcance con aprobación, reserva de cierre y errores sin ruido (aprobada, ejecutada en local y publicada, 2026-12-28)

Motivada por evidencia real del 2026-12-28: bloques `search` no encontrados,
`scope_authorization_guard` bloqueando `backend/...` en silencio, presupuesto
M-004 (56.650 > 48.000 tokens, 195 s > 150 s) deteniendo agentes a mitad y el
mismo error de preview registrado decenas de veces como `database_error`
CRITICAL.

1. **Parches tolerantes**: `applyIncrementalEditsToText` añade fallback con
   normalización de espacios (tabs vs espacios, runs internos de whitespace y
   líneas en blanco extra) con unicidad obligatoria; ambiguo sigue siendo
   error explícito con causa. Si el parche no calza y el agente propuso
   contenido completo sustancial y distinto, se aplica como reescritura
   registrada `patch_fallback_full_rewrite` (sujeta a las guardas de alcance
   y reconstrucción); sin contenido sustancial, `patch_apply_error` con la
   causa clara y sin escribir nada.
2. **Alcance con aprobación visible**: el orquestador global recibe el
   `AutonomousPermissionManager` real del hub (`setAutonomousControls` +
   `server.ts`). Una escritura fuera de `authorizedPaths` crea una aprobación
   pendiente visible en Autonomous Control y el log dice «esperando
   aprobación» con su id; sin aprobación no se escribe. Si Josué aprueba y
   re-ejecuta, la aprobación de un solo uso para esa ruta exacta permite la
   escritura (también frente al staged patch manager). Parcial honesto: la
   aprobación no reanuda automáticamente la corrida detenida; requiere
   re-ejecutar la tarea.
3. **Reserva de cierre M-004**: el último 15 % de tokens y de duración de la
   ejecución queda reservado para la entrega/resumen final
   (`CLOSING_RESERVE_FRACTION`, `purpose: 'closing'`). Las llamadas normales
   de agentes se detienen al entrar en la zona de reserva (salvo la primera
   llamada de la ejecución, para no bloquear presupuestos pequeños) sin registrar un
   stop permanente, la síntesis final (`global_synthesis`) puede usar la
   reserva vía bridge/retry manager, y si ni la síntesis puede generarse se
   entrega un resumen determinista de lo verificado y lo pendiente en vez de
   un error seco.
4. **Errores de preview sin ruido**: «Error al conectar con la API REST de
   SQLite: Error al obtener tareas» y fallos equivalentes se clasifican como
   `preview_connection_error` (origen `project`, severidad `error`, no
   crítico) antes de la regla `database_error`, que sigue aplicando a fallos
   DB reales. `IntelligenceLogCenter.recordIncident` deduplica por
   (ownerUid, errorType, componentOrFile, mensaje normalizado) en ventana de
   10 min incrementando `occurrenceCount`/`lastSeenAt` en vez de crear
   decenas de registros.
5. **Pruebas**: `tests/fase9MotorParches.test.ts` (8 casos) cubriendo los
   cuatro frentes, incluida integración de reescritura de respaldo y de
   aprobación de alcance (pendiente → aprobada → escritura de un solo uso).

Respaldos verificables en `~/workspace/backups/minato-ia-stude/`
(`2026-12-28-fase9-pre/` y `2026-12-28-fase9/`). Versión sigue 5.2.0.
Publicada en GitHub el 2026-12-28 con la aprobación explícita de Josué.


## Fase 10 — Modo UNLIMITED sin tope interno de tokens (aprobada, ejecutada y publicada en GitHub, 2026-12-28)

Motivada por la prueba real de la Fase 9 en la laptop de Josué: la corrida
reclutó 7 agentes y la reserva M-004 de BALANCED detuvo nuevas llamadas en
41.712/40.800 tokens normales. Josué tiene 10 llaves en 9 proveedores y pidió
que un límite interno de tokens no detenga a los agentes.

1. **Modo UNLIMITED opt-in**: nuevo `BudgetMode` seleccionable en Autonomous
   Control («Presupuestos de Agentes») y persistente por usuario en
   `agent-budgets.json`. La API `PUT /api/autonomous/budgets/config` lo acepta
   y la UI lo muestra como «Sin límite ∞», sin exponer el centinela numérico
   interno (`UNLIMITED_TOKEN_LIMIT`, finito y seguro para JSON; la aplicación
   del límite mira la bandera `unlimitedTokens`, no el centinela).
2. **Sin tope de tokens**: en UNLIMITED no hay límite interno de tokens por
   agente, ejecución, tarea, workflow, sesión ni proyecto; tampoco reserva
   de cierre por tokens ni detención por consumo de tokens sin progreso. La
   contabilidad confirmado/estimado/desconocido sigue registrándose igual.
   Overrides custom/de proyecto no reimponen topes en este modo y
   `modeOverride: 'UNLIMITED'` funciona aunque la config guardada sea
   BALANCED. ECONOMY/BALANCED/QUALITY/CUSTOM quedan como estaban: CUSTOM no
   puede pedir `unlimitedTokens` ni saltar los techos de seguridad.
3. **Lo que sigue protegiendo**: duración máxima 600 s —incluida la reserva
   de cierre por duración del último 15 % para la entrega final, que se
   mantiene a propósito—, límites de llamadas en los techos actuales
   (80/160/250/400/800/2.500), llamadas repetidas, pasos sin progreso,
   ciclos de reparación sin progreso, profundidad/conteo de delegación y
   las cuotas, rate limits y enfriamientos reales de cada proveedor. No se
   tocan límites de contexto del modelo ni max output del proveedor.
4. **Otros topes auditados**: la recomendación dinámica devuelve sin límite
   en UNLIMITED; el presupuesto de tokens por agente del catálogo de
   ingeniería ya no marca/bloquea corridas UNLIMITED en Global Chat; y el
   presupuesto de contexto de skills del coordinador multi-agente ya no se
   encoge por la contabilidad de 48k de la corrida en este modo.
5. **Pruebas**: `tests/fase10SinLimiteTokens.test.ts` (7 casos):
   persistencia/carga, límites efectivos, overrides que no reimponen topes,
   reservas de 600k en todos los alcances sin reserva de cierre por tokens,
   burn sin progreso que no detiene, duración/llamadas/anti-bucle que sí
   detienen, BALANCED intacto y ruta API.

Respaldos verificables en `~/workspace/backups/minato-ia-stude/`
(`2026-12-28-fase10-pre/` y `2026-12-28-fase10/`). Versión sigue 5.2.0.
Publicada en GitHub el 2026-12-28 con la aprobación explícita de Josué.

## Fase 11 — Menos agentes, sin pisos (publicada en GitHub el 2026-12-28)

Motivada por la auditoría de coordinación del 2026-12-28: el reclutamiento
por plantilla con pisos mínimos metía generalistas solapados (7 agentes para
crear dos middlewares) y los agentes no se ponían de acuerdo porque cada uno
interpretaba la tarea completa sin un acuerdo compartido. Esta fase ataca el
tamaño y la composición del equipo; el plan compartido/contratos, la
propiedad real de archivos, la validación temprana, el arbitraje, el piso de
calidad de modelos y las guardas anti-bucle quedan para las Fases 12–16.

1. **Sin pisos de relleno**: el reclutamiento automático es por ranuras de
   trabajo real con evidencia directa y umbral relativo por ranura. Techos:
   pregunta simple 1; consulta técnica 1–2; análisis focalizado 1–3;
   reparación simple/un archivo 1; incremental varios archivos 1–3; bugfix
   moderado 1–3; página web/herramienta 2–3; app 3D 3–4; auditoría de
   seguridad explícita 2–4; fullstack 3–5; enterprise amplio sin pedir equipo
   grande 6–8. Número exacto pedido se respeta; «todos los agentes» recluta
   todos los habilitados; la negación («no actives los 40») gana.
2. **Clasificación estricta**: escritura habilitada no convierte un ajuste en
   `web_page`; login/dashboard en un arreglo chico no es fullstack; una
   instrucción larga no escala sola a enterprise (hacen falta señales de
   plataforma amplia o enumerar muchas capas reales); auditoría de seguridad
   exige pedir auditoría/revisión, mencionar `auth` en una reparación no
   recluta auditores.
3. **Un agente por clúster solapado**: arquitectura máximo uno (dos solo con
   investigación externa explícita); Programador fullstack o especialistas
   por capa, no ambos; Backend/API uno (API aparte solo con
   contrato/integración como entregable); Frontend o Diseñador/Creative
   (ambos solo con diseño visual como trabajo separado); un verificador de
   calidad; un auditor de seguridad principal (secretos/dependencias/
   permisos solo con su superficie); meta-agentes fuera del automático salvo
   tarea sobre ellos; capas ops/datos/integración/móvil solo si se piden.
4. **Obligatorios/personalizados dentro del techo**: sin lista fija
   obligatoria fullstack/enterprise; mencionar memoria/truncamiento/skills
   no añade agentes salvo tema central; personalizado fuerte compite por su
   ranura y reemplaza al equivalente débil; personalizado nombrado entra;
   selección manual/pool explícito se respeta exacto.
5. **Adaptación con evidencia**: máximo 1 reclutamiento por ola, 2 por
   corrida normal y 3 en enterprise/equipo grande explícito; Build Fixer
   por error real de compilación/validación, no por mencionar «error»;
   AppSec/Secrets por hallazgo concreto; Testing por pruebas fallidas o
   hueco demostrado; nota en vivo máximo 1 por corrida salvo ampliación
   explícita; mismo clúster activo/pendiente bloquea otro; Pollinations sin
   clave sigue sin adaptación adicional (máximo 3, o 2 en reparación).
6. **Standby y rondas**: reemplazo 1 por 1, máximo 2 por corrida, mismo
   clúster/capa. Rondas automáticas: reparación/pregunta/ajuste 1;
   construcción normal máximo 2; enterprise amplio máximo 3; petición
   explícita hasta 5 se respeta. La segunda ronda solo repite responsables
   de errores/contradicciones/criterios pendientes más un verificador si hace
   falta. ECONOMY recorta conservando capas distintas; UNLIMITED no cambia.
7. **Pruebas**: `tests/fase11MenosAgentes.test.ts` (16 casos) cubre los
   criterios de aceptación (TaskFlow 1–2, un archivo 1, landing 2–3,
   fullstack 4–5, OWASP 2–4, 3D 3–4, enterprise 6–8, exacto/todos/negación/
   máximo, personalizado fuerte y nombrado, manual exacto, ECONOMY por
   capas y adaptación con evidencia/límites/clúster/nota en vivo). Pruebas
   existentes que fijaban equipos grandes se ajustaron a techo nuevo + capas
   requeridas + sin duplicados.

Respaldos verificables en `~/workspace/backups/minato-ia-stude/`
(`2026-12-28-fase11-pre/` y `2026-12-28-fase11/`). Versión sigue 5.2.0.
Ejecutada en local el 2026-12-28 y publicada en GitHub el 2026-12-28 con
la aprobación explícita de Josué.
## Fase 12 · Dashboard — módulo 1 de 17 (local, sin publicar, 2026-12-28)

Josué eligió arreglar los 17 módulos uno por uno en orden del menú
(Dashboard, Live Studio, Chat Global, Chat IA, Agentes IA, Proveedores,
Modelos, Multimedia, Documentos, Repositorios, Centro de tareas, System
Intelligence, Engineering Core, Autonomous Control, Proyectos, Historial,
Configuración), una fase por módulo en local con publicación aparte.

Dashboard dejó de fingir tiempo real: refresca uso/Engineering/cuota al
volver a la pestaña con hora visible y errores por fuente, KPI clicables
con definición y ventana, tareas activas alineadas con Centro de tareas,
aritmética de éxito de runs consistente, equipo solo habilitado, textos
sin cifras de marketing falsas y confirmación al permitir modelos de pago.
Definiciones puras en `src/components/dashboard/dashboardMetrics.ts`,
pruebas en `tests/fase12Dashboard.test.ts`. Queda fuera, por alcance: abrir
la corrida concreta desde «Últimas ejecuciones» (no hay cableado de
selección de sesión en App/Chat Global; se atiende en Chat Global) y el
punto ciego de tareas autónomas (Centro de tareas/Autonomous Control).

## Fase 13 · Live Studio — módulo 2 de 17 (local, sin publicar, 2026-12-28)

Live Studio dejó de fingir que un fullstack funciona: detector de backend
para `frontend/` + `backend/` (`backend/src/index.ts` y equivalentes, con
oferta de levantar la API en la UI), preview que reescribe
`http://localhost:PUERTO/api/...` y `XMLHttpRequest` al proxy aislado e
inyecta `VITE_*` del proyecto sin filtrar secretos no-VITE, Build honesto
con evidencia (`html-entry-only` ≠ compilado; API/base de datos/login no
probados se dicen), builtins de Node sin falso positivo en
`vite.config.*`/imports, confirmación al cerrar pestaña sin guardar y fin
de la autocura silenciosa de `package.json` (reparación confirmable con
aprobación `live_studio_package_repair`, ruta nueva en el inventario: 382).
Pruebas en `tests/fase13LiveStudio.test.ts`. Queda fuera, por alcance: la
pantalla aceptar/rechazar diffs de agentes antes de aplicar (Chat Global).

## Fase 13.1 · Terminal funcional (local, sin publicar, 2026-12-28)

La terminal controlada de Live Studio ya no obliga a salir a la terminal del
sistema para instalar dependencias: `npm install`, `npm ci`, `npm test` y
`npm run <script existente>` se permiten solo con diálogo de aprobación
visible y aprobación de servidor de un solo uso (`live_studio_npm`, ligada al
comando exacto y al proyecto activo), sin shell, cwd confinado al proyecto,
entorno saneado sin secretos, tiempo límite de 300 s y código de salida real.
Bloqueados siempre: `npm publish`, `npm exec`/`npx`, instalaciones globales,
`--prefix`, registros alternos, flags de ejecución, URLs/git/rutas locales
como paquetes y metacaracteres de shell. Botón «Instalar dependencias» junto
al estado del backend cuando hay `package.json` y el backend está
bloqueado/detenido/con error. Cada comando npm queda en el historial de
operaciones (comando, proyecto, duración, resultado). Los agentes no ganan
esta capacidad: `runCommand` sigue bloqueando npm. Pruebas en
`tests/fase13Terminal.test.ts`. Fuera de alcance: salida en streaming en vivo
y botón de detener (la arquitectura actual es petición/respuesta; se muestra
«Ejecutando…» y el resultado con su código real al completar).

## Fase 14 · Chat Global — módulo 3 de 17 (local, sin publicar, 2026-12-28)

El equipo trabaja con un plan común: `server/orchestrator/sharedRunPlan.ts`
construye antes de escribir el plan compartido (tareas por agente, contratos
produce/espera, dueño por ruta y por archivo compartido, estado con
evidencia), reutilizando el plan estructurado, el DAG y los patrones de
propiedad existentes en vez de un sistema paralelo. El plan completo va a
cada agente fuera del recorte por presupuesto y se ve en la sección del plan
del orquestador. La propiedad se hace cumplir en la escritura real
(`file_ownership_guard`, con registro de pisadas bloqueadas) y los patrones
de dominio ya cubren `backend/**`, `frontend/**`, `client/**` y `web/**`.
Aplicar código manualmente exige revisar el diff por archivo
(`POST /api/global-chat/apply-run/preview`, 383 rutas): aceptación ligada por
hash, rechazo respetado, borrado con confirmación separada y guardas fuertes
(protegidas, placeholder, JSON) con motivos de omisión. «Completado» exige
evidencia verificable; la síntesis abre con «ENTREGA BLOQUEADA» cuando hay
escrituras bloqueadas o validación fallida/pendiente, separa hechos de
afirmaciones y degrada cualquier CERTIFIED en ese estado. Las guardas
anti-bucle/delegación/duración de Fase 10 se evalúan antes y después de cada
agente con datos reales; UNLIMITED sigue sin tope interno de tokens. El
router aplica piso de calidad para código sobre la penalización por
diversidad. Pruebas en `tests/fase14ChatGlobal.test.ts`.

## Fase 14.1 · Arreglo de lo que la prueba reveló (local, sin publicar, 2026-12-28)

La prueba real con TaskFlow reveló tres fallos: tarea front+back con un solo
Backend que también escribió el frontend duplicando `filteredTasks`, agente
que reescribió `TasksView.tsx` sin haberlo leído y archivo que terminó
borrado tras la reparación. Causa raíz del borrado: el checkpoint de
reparación progresiva solo capturaba los archivos objetivo del diagnóstico;
`recordPostRepairFileStates` asumía «creado en la reparación»
(`existed: false`) todo archivo tocado fuera de ese conjunto y el rollback
por validación fallida lo eliminaba. Arreglos: inventario preexistente en
el checkpoint (el rollback restaura el original), «create» sobre existente
como modificación completa con respaldo y escritura atómica con registro
visible, guardián de corrida (`server/orchestrator/runFileGuard.ts`) con
inventario de inicio y verificación final que restaura desaparecidos sin
borrado aprobado y bloquea la entrega, reclutamiento front+back explícito
con un constructor por capa y dueños separados (sin pisos; una capa sigue
con 1; `backend/src/...` ya no se asigna al frontend) y contexto con el
contenido actual completo de los archivos en propiedad/autorizados antes de
reescribir (límite por archivo y aviso de truncado). Pruebas en
`tests/fase14Arreglo.test.ts`. Sin rutas nuevas (inventario sigue en 383).

## Fase 14.2 · Reclutamiento en reparación y validación HTTP real (local, sin publicar, 2026-12-28)

La segunda prueba real repitió la tarea del buscador con la frase «Conecta el
buscador de TaskFlow con el backend: el frontend debe pedir las tareas usando
el parámetro ?search= del endpoint de tareas… y el backend debe verificar…».
Se clasificó «Diagnóstico y reparación técnica» y reclutó 1 solo Backend
Developer, dueño también de `TasksView.tsx`. Causa raíz: la señal
`crossLayerFeature` de la Fase 14.1 exigía `buildIntent` (verbos de
construcción: crea/implementa/añade/arregla…) y la frase usa verbos de
conexión («conecta», «debe pedir», «debe verificar») que no estaban en esa
lista; con alcance simple el techo era 1. Arreglo en la raíz de la decisión:
acción cruzada = buildIntent o verbos de conexión/verificación, solo con
trabajo real sobre el proyecto (modo incremental, escritura habilitada o
buildIntent), y ranuras Backend + Frontend con dueños separados también
fuera de `bugfix_build` (sin relleno amplio posterior). Una capa sigue con
1 agente y una pregunta de cómo se conecta algo no recluta constructores.

Validación HTTP: la etapa I ya levantaba un backend efímero aislado, pero
extraía rutas sin prefijo de montaje (`router.get('/')` en
`backend/src/routes/tasks.ts` se probaba como `GET /` → 404 → entrega
bloqueada) y la preview integrada de Chat Global nunca levantaba el backend
(error de red falso). Ahora `extractStaticGetRoutes` resuelve imports y
montajes `app.use('/api/tasks', router)` (incl. anidados), añade las
llamadas `/api/...` del frontend, sin rutas detectadas un 404 en `/` solo
prueba servidor vivo, y el backend que no arranca bloquea con el error
exacto (módulo/`tsx` faltante) y acción sugerida («Instalar dependencias»).
La preview integrada arranca el mismo backend aislado de Live Studio
(`/api/live-studio/backend/start`) cuando el proyecto tiene backend, o
muestra el error exacto. El proceso de validación se apaga siempre
(finally), también si la validación falla. Pruebas en
`tests/fase14Arreglo2.test.ts`. Sin rutas nuevas (inventario sigue en 383).

## Fase 14.3 · Alcance mínimo y síntesis sin inventos (local, sin publicar, 2026-12-28)

Pruebas reales: (a) front+back reclutó Backend+Frontend y el Frontend
(Cohere) entregó placeholder «...», bloqueado por evidencia sin reintento;
(b) «Solo frontend: … No toques archivos del backend…» reclutó igualmente
Backend+Frontend, el Backend reescribió 5 archivos no pedidos
(`taskService.ts`, `routes/tasks.ts`, `middlewares/auth.ts`,
`db/database.js`, `models/Task.ts`) dejando el backend sin arrancar, el
Frontend usó `apiFetch`/`setTasks`/`Spinner` inexistentes y la síntesis
mostró contenido inventado de archivos no escritos con token de ejemplo
(`MINATO_DEMO_TOKEN`) y «listo para producción» pese a ENTREGA BLOQUEADA.
Causas raíz: la restricción de capa no existía como señal (mencionar
«backend» activaba la señal cruzada), reescribir completo era el camino por
defecto, nadie verificaba símbolos nuevos antes de escribir y la síntesis
LLM recibía salidas completas sin saneado posterior.

Arreglos en `server/orchestrator/minimalScopeGuards.ts` (puro, con
fixtures) cableados en reclutamiento/propiedad
(`autonomousDirector.ts`), escritura
(`globalOrchestratorWorkspaceActions.ts`), plan compartido y corrida
(`globalOrchestratorRunStream.ts`): limitación explícita de capa manda
sobre la señal cruzada (1 constructor de esa capa, propiedad acotada,
`layer_scope_guard` bloquea la capa prohibida con motivo; compartidos los
gobiernan las guardas existentes); edit antes que reescritura en
incremental (existente ≥40 líneas y ≤50% de líneas cambiadas por LCS ⇒
reescritura rechazada con motivo y umbral; mayoritaria o justificada con
«reescritura completa justificada: …» pasa registrada); símbolos que
existen (solo símbolos nuevos frente al original: import relativo sin
resolver, named export inexistente, paquete no declarado si se conoce
`package.json`, llamada/JSX no definido ⇒ `unknown_symbol_guard` con
nombre exacto; builtins/declarados/creados en la corrida/deuda previa no
se marcan); síntesis saneada antes del encabezado honesto (fuera bloques
de archivos no escritos, tokens de ejemplo y producción-lista con entrega
bloqueada, con nota de lo retirado) más prohibición en el prompt de
síntesis; placeholder de escritor ⇒ reintento único con otro
modelo/proveedor candidato (`placeholder_retry`, registrado, con guarda
anti-bucle y sin tope de tokens nuevo en UNLIMITED), y solo bloquea por
evidencia si el reintento también falla. Pruebas en
`tests/fase14Alcance.test.ts`. Sin rutas nuevas (inventario sigue en 383).
Siguiente módulo en orden de menú: Chat IA (4 de 17).

## Fase 14.4 · La guarda convierte, no mata (local, sin publicar, 2026-12-28)

Pruebas reales: el backend de TaskFlow no arrancaba por
`ReferenceError: __dirname is not defined in ES module scope` en
`backend/src/services/taskService.ts:5`. Dos corridas «Solo backend»
reclutaron 1 Backend Developer con el arreglo correcto como reescritura
completa; `minimal_scope_rewrite_guard` (14.3) la rechazó pidiendo edits
(`database.js` 48% y luego 17% de líneas, `taskService.ts` 4%), el agente
ignoró el formato incluso pedido explícito, no escribió nada y quedó
Bloqueado por evidencia. El aviso de preview mostraba la cola del stack
(`onImport.tracePromise`, `asyncRunEntryPointWithESMLoader`,
`Node.js v22.24.0`) y sugería instalar dependencias, cuando la causa era
`__dirname` en ESM. Causas raíz: la guarda rechazaba sin convertir ni
reintentar, y el error de backend se formateaba con las últimas líneas del
log más una sugerencia genérica.

Arreglos: conversión automática a edits en
`server/orchestrator/minimalScopeGuards.ts`
(`convertRewriteToEdits`: diff por líneas LCS, hunks con contexto único
expandido hasta desambiguar, tope de edits y de tamaño de search,
verificación de resultado idéntico al propuesto; ambiguo o no convertible
devuelve motivo exacto) cableada en
`globalOrchestratorWorkspaceActions.ts` (la conversión sigue por propiedad,
alcance, símbolos, reconstrucción, staging y escritura con respaldo
automático; registrada como `minimal_scope_rewrite_converted` con
porcentaje y número de edits; el fallo de conversión viaja en
`rewriteConversionFailures`). Reintento único con el motivo exacto en
`globalOrchestratorRunStream.ts` (`rewrite_conversion_retry`, otro modelo
si hay candidato, guarda anti-bucle, cancelación y UNLIMITED sin tope
nuevo; solo bloquea por evidencia si también falla). Error de backend con
causa en `server/capabilities/backendErrorCause.ts`
(`formatBackendStartError`: primera línea útil con archivo:línea, sin cola
de stack; acción según causa — módulo/`tsx` faltante → instalar
dependencias, `__dirname`/`require` en ESM → import/`fileURLToPath`,
`EADDRINUSE` → cerrar el proceso, sintaxis → corregir archivo:línea,
genérico solo si no se reconoce) usado por `previewBackendRunner.ts` y la
validación HTTP de `stageValidators.ts`; la preview integrada
(`livePreview.ts`) ya no añade la sugerencia genérica de instalar.
Pruebas en `tests/fase14Convierte.test.ts`. Sin rutas nuevas (inventario
sigue en 383). Siguiente módulo en orden de menú: Chat IA (4 de 17).

## Fase 15 · Chat IA honesto (local, sin publicar, 2026-12-28)

Módulo 4 de 17 en orden de menú. Decisiones puras compartidas en
`shared/chatHonesty.ts` (interruptores, proveedor público sin clave,
fallback, consentimiento de adjuntos, fuentes RAG, medidor de contexto,
límites locales, exportar, reemplazar al regenerar, parcial interrumpida,
formato de usage) cableadas en servidor (`server/routes/chat.ts`,
`server/validation.ts`) y cliente (`ChatTab`, `useChatAttempt`,
`catalogChatHandlers`, `firestoreStore.updateUserMessage`).

Arreglos: sin web = sin herramientas de búsqueda ni Google Search/URL
context también con Gemini; Memoria apagada excluye global y proyecto;
RAG visible en la respuesta (`ragSources`) y apagable por conversación;
Pollinations sin clave no recibe memoria/documentos/RAG/adjuntos sin
permiso explícito y la UI avisa el destino del contexto antes de enviar;
fallback entre proveedores también con preferido elegido, respetando
enfriamientos de Fase 8 y avisando el salto; adjuntar no guarda ni
indexa sin consentimiento explícito (casilla + aviso de lo guardado);
tokens por mensaje visibles (estimación marcada); detener guarda la
parcial interrumpida; regenerar reemplaza en local y en nube sin
duplicar; aviso previo a topes locales 40/100 con exportación Markdown;
medidor de contexto estimado con desglose. Pruebas en
`tests/fase15ChatIA.test.ts`. Sin rutas nuevas (inventario sigue en 383).
Siguiente módulo en orden de menú: Agentes IA (5 de 17).

## Fase 14.5 · Modos explícitos y greenfield (local, sin publicar, 2026-12-28)

Correctiva tras la Fase 15, por la prueba real de MINATO INVENTORY PRO:
proyecto vacío clasificado «simple»/«reparación front+back» con 2 agentes
editando metadatos, y modal «Nuevo proyecto aislado» congelado en
«Creando…» esperando el respaldo. Decisiones puras compartidas en
`shared/runModes.ts` (detección greenfield, alcance por módulos/capas,
resolución de modo, redirección por solo-metadatos) cableadas en UI
(botones Crear desde cero / Arreglar / Corregir / Continuar / Ampliar /
Auto con detección visible antes de ejecutar, modo persistido en la
sesión), validación (`runMode` en corrida y sesión), orquestador
(clasificación y reclutamiento según modo; Auto+vacío = crear, nunca
reparación; complejidad por módulos) y escritura
(`metadata_only_guard`).

Scaffold primero en `server/orchestrator/greenfieldScaffold.ts`: esqueleto
determinista según stack pedido (package.json, Vite/React/TS, Express,
Prisma/proveedor, dependencias declaradas), sin instalar ni red, nunca
sobrescribe; los agentes construyen módulos encima con dueños por capa.
Solo metadatos no cuenta como completado (evidencia) y se redirige una
vez (`metadata_only_retry`, anti-bucle y UNLIMITED sin tope nuevo).
Crear proyecto sin congelarse: paso visible en el modal, timeout de
respaldo 15 s servidor / 45 s cliente
(`server/persistence/backupTimeout.ts`), proyecto local entregado igual
con error visible y reintento
(`POST /api/global-chat/projects/:projectId/backup-retry`; inventario
384 rutas). Pruebas en `tests/fase14Modos.test.ts`. Siguiente módulo en
orden de menú: Agentes IA (5 de 17).

Nota Fase 14.5: en Auto el modo solo manda sobre la clasificación histórica si es explícito o el alcance greenfield es complejo/varios módulos/fullstack con BD; una pregunta o creación simple conserva el flujo anterior. La validación trata el scaffold sin instalar con honestidad: dependencias declaradas sin `node_modules` no son error de typecheck, el build no es exigible sin instalar y H/I quedan no aplicables hasta `npm install`.

## Fase 14.6 · Scaffold completo y reintento de formato (local, sin publicar, 2026-12-28)

Correctiva tras la prueba real de minato-inventory: scaffold sin declarar
todo lo que su backend usa, diff mal formado sin reintento, `apiFetch`
inventado en un diff y respaldo bloqueado por `.env.example`. El scaffold
(`server/orchestrator/greenfieldScaffold.ts`) declara siempre en backend
Express `express`/`cors`/`helmet`/`zod`/`tsx` con tipos, genera Prisma por
defecto en backend con base de datos (salvo SQL crudo pedido) y una red de
seguridad (`findUndeclaredScaffoldImports`) declara todo import externo
conocido del esqueleto. Los parches que no aplican viajan como
`patchApplyFailures` y se reintentan una vez (`patch_format_retry`,
decisión pura `decidePatchFormatRetry` en `minimalScopeGuards.ts`) con el
motivo exacto y edits search/replace de contexto único, anti-bucle y
UNLIMITED sin tope nuevo. `unknown_symbol_guard` cubre diffs/edits también
fuera del modo incremental. `.env.example`/`.sample`/`.template` dejan de
ser sensibles en `server/workspace/foundation.ts`; `.env` real sigue
protegido. Pruebas en `tests/fase14Scaffold.test.ts`. Sin rutas nuevas
(inventario sigue en 384). Siguiente módulo en orden de menú: Agentes IA
(5 de 17).

## Fase 14.9 · Equipo correcto y modelos que se organizan solos (local, sin publicar, 2026-12-28)

Correctiva tras MINATO BIBLIOTECA: la tarea nombraba al Database
Engineer y `prisma/schema.prisma` pero reclutó Frontend + Backend; el
Backend reescribió archivos no pedidos y la guarda de símbolos bloqueó
imports `.js` válidos. Pedido de Josué: modelos rápidos primero, lentos
aislados, de paga intocables, reparto entre proveedores y sistema
preparado para crecer sin hardcodear sus 9 proveedores actuales. Ahora
el reclutamiento trae al dueño de las rutas nombradas y al agente
nombrado (mandan máximo/exacto del usuario, restricción de capa 14.3 y
modos 14.5); un bloqueo por propiedad de archivo nombrado pasa la
tarea al dueño una vez en la misma corrida (`ownership_handoff`). La
clasificación viva (`server/modelClassification.ts`) lee el catálogo
configurado/descubierto de cada corrida y aprende de la latencia real
registrada: rápido / probatorio (sin historial) / lento aislado (solo
si no hay rápidos) / de paga intocable sin autorización explícita. El
reparto de carga penaliza repetir proveedor de forma creciente y
reparte si uno ya lleva 2+ agentes habiendo otro libre comparable, con
piso de calidad Fase 14 y resiliencia Fase 8 intactos. Guardas:
imports `.js`→`.ts` válidos y, en modo Arreglar con archivos nombrados,
solo lo nombrado o necesario (`fix_scope_guard`). Pruebas en
`tests/fase14EquipoModelos.test.ts`. Sin rutas nuevas (inventario
384). Siguiente módulo en orden de menú: Agentes IA (5 de 17).

## Fase 14.8 · Base de datos que arranca, errores que no tumban y completado verificado (local, sin publicar, 2026-12-28)

Correctiva tras MINATO ACADEMY: Prisma postgresql sin DATABASE_URL
tumbó el backend aislado, /api/profile y /api/evaluations no existían
(404 HTML) y una corrida de arreglo completó con un edit trivial
mientras la síntesis inventaba SQLite/.env/profile. Ahora el scaffold
con base de datos sin servidor nombrado genera SQLite local con .env
listo (PostgreSQL/MySQL solo explícitos, con aviso de lo que falta),
el backend del scaffold trae asyncHandler + 404 JSON /api + errores
500 JSON sin tumbar el proceso, la preview muestra la causa real
(missing_env / route_not_found) en vez de «socket hang up», lo pedido
comprobable (ruta, provider Prisma, archivo) se verifica en disco
antes de «completado» con reintento único `requested_check_retry`, y
la síntesis no afirma archivos no escritos. Pruebas en
`tests/fase14DbVerificado.test.ts`. Sin rutas nuevas de MINATO
(inventario 384).

## Fase 14.7 · UNLIMITED manda de verdad (local, sin publicar, 2026-12-28)

Correctiva tras la captura de Josué: UNLIMITED seleccionado con aviso
rojo «Presupuesto de ejecución agotado» y tarjetas «presupuesto M-004
restringido». Causa raíz: las paradas persistidas de ejecuciones
anteriores se recogían como halt actual en `getSummarySnapshot` sin
filtrar por ámbito, con mensaje genérico de presupuesto agotado, y
cambiar a UNLIMITED no limpiaba el estado por tokens pegado. Ahora una
parada solo es actual si su ámbito coincide con la identidad pedida,
cambiar a UNLIMITED limpia paradas/halt por tokens (llamadas, duración
y anti-bucle se conservan), el aviso nombra la causa real y la tarjeta
del router muestra el modo real (`budgetLabel`, «Sin límite ∞» en
UNLIMITED). Pruebas en `tests/fase14Unlimited.test.ts`. Sin rutas
nuevas (inventario sigue en 384). Siguiente módulo en orden de menú:
Agentes IA (5 de 17).

## Fase 16 · Catálogo vivo de proveedores gratuitos (local, sin publicar, 2026-12-28)

Fuentes públicas mnfst/awesome-free-llm-apis (CC0, permanentes) y
surendranb/free-inference (MIT, solo APIs con clave), snapshot local con
fecha/atribución y fallback sin red. En Proveedores, «Nuevos en el
catálogo» propone lo no configurado (permanente primero, trial/promo
marcados, trampas visibles: tarjeta, identidad, entrena con prompts,
solo prototipos, facturación automática). Nada se activa solo: aprobar
crea el proveedor deshabilitado sin clave, la clave entra por la bóveda,
la prueba mínima es la de Proveedores y el modelo entra a la
clasificación viva 14.9 como probatorio. Aprobado que desaparece del
catálogo queda fuera de automático sin borrar clave ni historial.
Rutas nuevas: `GET /api/providers/live-catalog`,
`POST /api/providers/live-catalog/approve`,
`POST /api/providers/live-catalog/dismiss` (inventario 387). Pruebas en
`tests/fase16CatalogoVivo.test.ts` (7). Siguiente en cola: coordinación
física; luego Agentes IA (5 de 17).

## Fase 17 · Agentes IA (5 de 17) + coordinación física (local, sin publicar, 2026-12-29)

Pausa manda en Chat Global (también manual) y Autonomous Control (perfiles
reales, no catálogo fresco); integrado eliminado con tumba persistente no
reaparece; personalizados reclutables por especialidad; proveedor/modelo
del perfil validado al guardar; Agente Programador usa el perfil elegido
en Perfiles. Coordinación física: plan revisado antes de ejecutar
(solapes corregidos, ciclos rotos), fundación primero con topología
visible (directo/único/paralelo/fases) mandando en las olas, fusión
validada desde staging (otro dueño/base cambiada/duplicada no se fusiona),
heartbeat con reinicio único en otro modelo clasificado y bloqueo honesto
si repite, checklist de entrega determinista y checkpoint con hashes de
lo aplicado para reanudar sin duplicar. Sin rutas nuevas (387). Pruebas
en `tests/fase17AgentesCoordinacion.test.ts` (12). Playbook de reparación en prompts de escritores (error exacto, contrato real, arreglo mínimo, evidencia, valor por defecto). Siguiente módulo en
orden de menú: Proveedores (6 de 17).

## Fase 18 · Proveedores (6 de 17) (local, sin publicar, 2026-12-29)

Verdad sobre dónde viven las claves + confirmación al borrar respaldo Firestore, clave inválida aislada del automático, rotación de respaldo en NVIDIA NIM, límite diario que se recupera solo tras el reset, probar conexión honesto (cuota + sustituto con confirmación) y ventana de uso explícita. Pruebas: `tests/fase18Proveedores.test.ts` (9).

## Fase 18.1 · Corrección de propiedad (local, sin publicar, 2026-12-29)

Pase al dueño con la propuesta conservada, reemplazo si el dueño cayó,
ronda final única con un solo dueño de lo pendiente, botón «Terminar lo
pendiente» en síntesis bloqueada y proxy de preview con CORS por headers
pedidos + 502 transitorio reintentable / «Backend activo» solo escuchando.
Pruebas: `tests/fase181Propiedad.test.ts` (7). Siguiente módulo en orden
de menú: Modelos (7 de 17).

## Fase 19 · Modelos (7 de 17) (local, sin publicar, 2026-12-29)

- Colores neón por clase (gratis verde, desconocido naranja, paga rojo) y velocidad Rápido/Regular/Lento/Sin medir desde latencia real, compartidos entre selector de Proveedores (panel visual con buscador/conteos) y módulo Modelos (insignias + filtros + aislamiento visible). Override manual de clase/velocidad persistente. Pruebas `tests/fase19Modelos.test.ts` (6).

## Fase 19.1 · Velocidad automática (local, sin publicar, 2026-12-29)

- Apartado único en Proveedores: clasificación manual Gratis/Paga/Inválido, separador, velocidad automática. Umbrales visibles 1-4s rápido, >4-8s regular, >8s lento; router 14.9 intacto (15/30s). Probar conexión mide, guarda y clasifica. Pruebas `tests/fase191Velocidad.test.ts` (4). Siguiente módulo: Multimedia (8 de 17).

## Fase 19.2 · Segundos siempre en velocidad (local, sin publicar, 2026-12-29)

Fallo de probar conexión con segundos, insignia nunca sin segundos («Sin medir» / «(manual)» / «Falló · X.Xs»), latencia en modelo elegido y resuelto, re-consulta de uso tras cada prueba. Pruebas `tests/fase192Segundos.test.ts`.

## Fase 19.3 · La medición manda (local, sin publicar, 2026-12-29)

Override manual de velocidad deja de mandar para siempre: con medición real gana la medición con segundos; probar conexión con éxito limpia el override; botón «Automática» lo borra sin probar; contador de segundos en vivo al probar; todo fallo (también validación temprana) lleva segundos; clave proveedor::modelo con trim. Pruebas `tests/fase193Medicion.test.ts` (4). Siguiente módulo: Multimedia (8 de 17).

## Fase 19.4 · Última medición manda (local, sin publicar, 2026-12-29)

Velocidad visible por última medición buena, no promedio acumulado (`lastLatencyMs` en `byModel`); fallo no pisa la última buena; aviso si el backend no trae `latencyMs` (versión anterior sin reiniciar). Pruebas `tests/fase194Ultima.test.ts` (3). Siguiente módulo: Multimedia (8 de 17).

## Fase 19.5 · El sustituto dice por qué (local, sin publicar, 2026-12-29)

Sustituto en probar conexión con nombre del pedido, causa clasificada en simple (cuota 429 / no existe 404 / retirado 410 / modelo inválido / saturación 503 / timeout) y recomendación de marcar Inválido solo en 404/410/inválido, en todos los proveedores. Fallo del pedido registrado en uso/historial (`ok:false`) alimentando el auto-Inválido; latencia solo del que respondió. Pruebas `tests/fase195Sustituto.test.ts` (4). Siguiente módulo: Multimedia (8 de 17).

## Fase 19.6 · Desempate de última medición (local, sin publicar, 2026-12-29)

Arreglo del CI en rojo (corrida 52573754300): dos mediciones en el mismo milisegundo dejaban que la vieja pisara a la nueva por el `>=` en `server/usageTracker.ts` al recorrer de nuevo a viejo. Desempate estricto (`>`): en empate gana la última registrada; fallo no pisa la última buena. Caso fijado con reloj fijo. Pruebas `tests/fase196Desempate.test.ts` (3). Siguiente módulo: Multimedia (8 de 17).

## Fase 19.7 · Clasificar todos solo (local, sin publicar, 2026-12-29)

- Botón «Clasificar todos» en Proveedores: prueba los Desconocido uno por uno con pausa 1.5s, salta clasificados, guarda al instante (reanudable). OK=Gratis+velocidad, 402=De paga, 404/410=Inválido, 429/503/timeout/clave=pendiente sin tocar. Sustituto: manda la causa del pedido, nunca Gratis. Confirmación de cuota, progreso en vivo, Detener y resumen. Pruebas `tests/fase197Clasificar.test.ts` (5).

## Fase 19.8 · Revalidar clasificados (local, sin publicar, 2026-12-29)

- Botón «Revalidar clasificados» junto a «Clasificar todos»: vuelve a probar los ya clasificados (Gratis/Paga/Inválido) con la misma lógica 19.7, pausa 1.5s, confirmación de cuota, progreso en vivo y Detener. Gratis→402 = De paga; Gratis→404/410 = Inválido aislado; Paga/Inválido que responde él mismo = Gratis + velocidad (Inválido sale del aislamiento del servidor solo con esta revalidación explícita); temporal 429/503/timeout/clave = clase anterior intacta. Precio real manda: API de modelos con pricing (OpenRouter/Pollinations paid_only) >0 = De paga aunque responda con saldo, 0 = Gratis; sin precio, 402/OK como hasta ahora (limitación declarada). Resumen «N revalidados · X cambiaron (lista corta) · Y sin cambio · Z pendientes temporales». Pruebas `tests/fase198Revalidar.test.ts` (8). Siguiente módulo: Multimedia (8 de 17).

## Fase 19.9 · El precio no se hereda (local, sin publicar, 2026-12-29)

- Bug: al revalidar en Groq, modelos gratis (qwen/qwen3.8-27b, openai/gpt-oss-20b/120b) quedaron De paga por el precio de OpenRouter heredado en memoria (`modelPricing` por id suelto, sin limpiar al cambiar de proveedor). Arreglo: limpiar en loadProvider/applyPresetByName/handleNew, clavear por proveedor::modelo, lista blanca en pricing (prompt/completion/input/output) y confiar la señal solo en proveedores de saldo (OpenRouter/Pollinations por host); en Groq manda la prueba 402/OK. Pruebas `tests/fase199Precio.test.ts` (5). Siguiente módulo: Multimedia (8 de 17).

## Fase 20 · Multimedia / Imágenes, módulo 8 de 17 (local, sin publicar, 2026-12-29)

- Nombre honesto Imágenes (sin prometer video/audio/3D). Una sola fuente de modelos de imagen: catálogo servidor (con turbo y gemini-3-pro-image añadidos), etiqueta Gratis/De paga desde freeModeAllowed (solo Pollinations gratis; Gemini Image/OpenAI de paga). Desmarcar restricción y generar de pago confirman antes; costLabel por asset con uso si el proveedor lo da y «coste sin dato» si no. Aviso semilla (solo Pollinations) / referencia (solo Gemini), semilla usada guardada, dimensiones reales PNG/JPEG/WebP. Galería tope 150 visible con aviso y confirmación; expulsar borra el archivo (sin huérfanos). Origen visible Imágenes vs Chat Global. Pruebas `tests/fase20Multimedia.test.ts` (7). Siguiente módulo: Documentos (9 de 17).

## Fase 21 · Documentos, módulo 9 de 17 (local, sin publicar, 2026-12-29)

- Original subido guardado en disco y descargable tal cual (PDF→PDF); sin original se declara. Crear/editar/restaurar reindexa RAG solo; sin texto sale del índice. Topes visibles 180 documentos (expulsión con aviso, fuera de RAG y original borrado), 80.000 caracteres con insignia de truncado, 30 fragmentos RAG con aviso de resto fuera. PDF escaneado: «Sin texto · no se puede buscar en RAG». Subir desde Documentos guarda con original (antes no guardaba tras Fase 15); adjunto en Chat Global no guarda/indexa y lo avisa; botón Chat Global adjunta de verdad. Pruebas `tests/fase21Documentos.test.ts` (8). Siguiente módulo: Repositorios (10 de 17).

## Fase 22 · Repositorios, módulo 10 de 17 (local, sin publicar, 2026-12-29)

- Token temporal solo a su proveedor y host exacto; sensibles sin importar mayúsculas (.ENV, ID_RSA, .npmrc, service-account.json). Reimportar con respaldo completo previo y limpieza; importar declara foto sin historial Git ni pull. Seguridad honesta: clean solo si OSV respondió, diagnóstico revisados/total, rate limit como error claro. Extra: comparar antes de importar, aviso de licencia en simple, importar como proyecto nuevo sin pisar el activo, traer solo un archivo con aprobación/respaldo, favoritos e historial local. Rutas 390. Pruebas `tests/fase22Repositorios.test.ts` (11). Siguiente módulo: Centro de tareas (11 de 17).

## Fase 23 · Centro de tareas, módulo 11 de 17 (local, sin publicar, 2026-12-29)

Botones contra el motor real (pausar/reanudar/cancelar con corrida viva o 409 sin tocar la etiqueta), reintento que re-ejecuta como tarea nueva declarada donde hay datos (imagen con prompt, repo con URL) y 409 honesto en Chat Global/sin datos, interrumpidas al reiniciar persistidas, contadores únicos con parcial aparte y tope 200 visible con expulsiones contadas. Pruebas `tests/fase23Tareas.test.ts` (7). Siguiente módulo: System Intelligence (12 de 17).

## Fase 23.1 · Prueba de rendimiento endurecida (local, sin publicar, 2026-12-30)

CI de la Fase 22 en rojo por `parallelismFactor` 1.42 contra umbral 1.5 en `tests/performanceOptimization.test.ts`: con demora simulada de 120 ms/agente el overhead fijo de la corrida mandaba en el cociente bajo contención de CI (local 2.88). Demora a 500 ms/agente (factor local 3.57) y aserción de solape real de llamadas en vuelo (serie 1, paralelo ≥2, medido 4); umbrales factor > 1.5 y speedup > 25 % intactos, sin cambios de producto. Siguiente módulo: System Intelligence (12 de 17).

## Fase 26.1 · Apartado Locales en Proveedores (local, sin publicar, 2026-12-30)

- **Fase 26.1 (local, sin publicar; versión 5.2.0)**: Josué pidió clasificar bien los proveedores en un apartado de locales. Nueva clase **Local** (`src/utils/modelBadges.ts`: `isLocalProvider` detecta Ollama, LM Studio y cualquier endpoint loopback/LAN; Pollinations sin clave sigue siendo nube gratuita, no local) con apartado **«Locales · gratis en tu máquina»** separado de Gratis en la lista de Proveedores, en el selector de modelos (grupo primero) y en Modelos (filtro, insignia y conteo). Un modelo local **nunca es De paga ni Desconocido** por falta de clave/precio/manual paga; solo sale si Josué lo marca Inválido a mano. **Clasificar todos/Revalidar** en un local prueban para medir segundos sin consumir cuota y jamás lo marcan paga: si no responde queda pendiente. **Local caído claro**: probar conexión dice «Ollama/LM Studio no está abierto o no está instalado en tu máquina» con sus segundos (`localProviderDownMessage`). **Automático honesto**: un local solo entra verificado (AVAILABLE); configurado sin verificar o caído (UNAVAILABLE) no se promete, ni al expirar el circuito. Pruebas `tests/fase261Locales.test.ts` (6). Siguiente módulo: Proyectos (15 de 17).

## Fase 26 · Autonomous Control, módulo 14 de 17 (local, sin publicar, 2026-12-30)

- **Fase 26 (local, sin publicar; versión 5.2.0)**: nuevo **gobernador del trabajo autónomo** (`server/autonomous/autonomousGovernor.ts`, persistido en `autonomous-governor.json`): **pausar manda de verdad** (no entran rondas nuevas y la corrida viva se aborta), **botón de pánico** de un clic (pausa + aborta vivas + cancela la cola + apaga los horarios programados), **horario permitido configurable** (fuera de horario no trabaja solo; los workflows programados tampoco corren ni consumen su slot), **cola de encargos en orden, uno por uno**, **resumen al volver** («mientras no estabas: N terminadas, M fallidas») y **cada ronda dice qué hizo, qué falló y qué sigue** (`roundReport`). Tras reiniciar, lo que corría queda **interrumpido** declarado y la cola **retenida** hasta reanudar, sin seguir gastando cuota. **Reparto entre proveedores**: el proveedor/modelo del perfil de Agentes IA manda si está disponible; si no, reparto estable por agente (antes todo caía en el primer proveedor disponible). **Orden de corregir código honesta**: «arregla/fix» ya clasifica como mutación y, si no hay escritura real de código verificada, la ronda se declara **bloqueada** («no se modificó ningún archivo»), nunca completada; el texto del modelo es evidencia **sin verificar**, no subtarea verificada. **Topes visibles**: cola `N/50` y rondas `N/100` con expulsiones contadas (`src/utils/autonomousLimits.ts`, paridad servidor/pantalla). Rutas nuevas `/api/autonomous/governor*` (8, 398 rutas). Sin límite interno de tokens: UNLIMITED manda; anti-bucle y cuotas reales intactos. Pruebas `tests/fase26AutonomousControl.test.ts` (9). Siguiente módulo: Proyectos (15 de 17).

## Fase 25.2 · Tiempo de ejecución siempre (local, sin publicar, 2026-12-30)

- **Fase 25.2 (local, sin publicar; versión 5.2.0)**: Josué pidió que en todos los proveedores y modelos se ejecute/muestre el tiempo de ejecución, porque algunos lo omitían. Auditoría de caminos: Probar conexión ya medía éxito y fallo (19.2), pero **Clasificar todos/Revalidar perdían los segundos del fallo** (la pantalla descartaba `latencyMs` del error y la insignia nunca decía «Falló · X.Xs»), **probar una clave** no decía segundos al fallar ni en fallos tempranos, la ruta `/api/providers/test` podía responder sin `latencyMs` si fallaba antes de probar, **health-check omitía en silencio** proveedores desactivados/con problema y el probe autónomo registraba 0 fingido si el proveedor no existía. Arreglo: los runners miden aunque `testOne` omita, progreso y resumen dicen «último modelo X.Xs», la insignia marca Falló con segundos en ambas corridas (la última medición buena sigue mandando y el fallo no clasifica velocidad), probar clave y `/test` siempre devuelven segundos, health-check declara «sin probar, 0.0s». Pruebas `tests/fase252TiemposSiempre.test.ts` (6). Siguiente módulo: Autonomous Control (14 de 17).

## Fase 25.1 · Pollinations saldo = De paga (local, sin publicar, 2026-12-30)

- **Fase 25.1 (local, sin publicar; versión 5.2.0)**: subfase chica por lo visto en vivo por Josué — «Saldo de Pollinations insuficiente para este modelo (requiere créditos Pollen en enter.pollinations.ai)» y el automático de Proveedores lo dejaba **Desconocido**, no De paga. Causa exacta: sin sustituto ya clasificaba De paga por la palabra «saldo» en el texto de error (Fase 19.7), pero la **causa de sustituto** (Fase 19.5) solo reconocía pago por HTTP 402/more credits; si un sustituto salvaba la prueba, el kind salía «otro» y Clasificar todos/Revalidar no tocaban la clase. Arreglo: la causa de sustituto reconoce **saldo/Pollen/more than your balance** como `pago`, el clasificador por texto suma `pollen`, y la pantalla pasa el detalle de la causa en ambas corridas (defensa ante servidor viejo). Temporales intactos: 429/503/timeout siguen pendientes sin tocar. Pruebas `tests/fase251PollinationsPaga.test.ts` (5). Siguiente módulo: Autonomous Control (14 de 17).

## Fase 25 · Engineering Core, módulo 13 de 17 (local, sin publicar, 2026-12-30)

- **Fase 25 (local, sin publicar; versión 5.2.0)**: **nota honesta según lo revisado** — la auditoría de seguridad declara cobertura real (`revisados/total`, %, truncado, grandes/ilegibles omitidos; antes escaneaba máximo 250 archivos en silencio y un proyecto grande se veía auditado entero) y `ok` exige cobertura completa; quality gates en modo ligero ya no dan **PASS global sin ejecutar** tests/lint/build: quedan en WARNING **parcial** nombrando lo no ejecutado (antes con notas de revisión podía salir PASS sin correr la suite). **Hallazgos que se cierran**: ids estables por avería (regla+archivo), cada hallazgo dice nuevo/sigue presente y al re-analizar tras corregir aparece en «Resueltos desde la auditoría anterior» —solo si la pasada fue completa, con cobertura parcial no se declara resuelto lo no visto—; igual en quality gates (checks resueltos/siguen fallando contra el análisis anterior del mismo proyecto, con fecha visible y sin mostrar el análisis de otro proyecto como actual). **Contadores únicos**: `src/utils/engineeringLimits.ts` (`summarizeQualityChecks`) compartido por Engineering Core y Dashboard, que ahora muestra también omitidos, fecha y parcial. **Topes visibles**: análisis guardados `N/60` con expulsiones contadas y persistidas (`quality-gates-meta.json`), auditoría con tope de escaneo 250 declarado. Una sola instancia de auditoría compartida entre core y gates. Pruebas `tests/fase25EngineeringCore.test.ts` (8). Siguiente módulo: Autonomous Control (14 de 17).

## Fase 24 · System Intelligence, módulo 12 de 17 (local, sin publicar, 2026-12-30)

- **Fase 24 (local, sin publicar; versión 5.2.0)**: **repeticiones visibles** — cada incidente muestra ×N veces con primera y última vez (el contador de deduplicación de la Fase 9 existía y la pantalla no lo enseñaba), total de repeticiones en el KPI y **orden por impacto real** (sin resolver, severidad, repeticiones, recencia) con «mostrando N de M». **Un solo estado por avería**: la entrada del Error Intelligence Vault enlazada por `sourceIncidentId` sigue al incidente (`server/incidentVaultSync.ts`: estado, repeticiones y última vez se sincronizan al leer y tras reparar; el cambio manual en el Vault se refleja en el incidente); sin enlace, la misma avería sin resolver dentro de 10 min suma repetición en el Vault en vez de duplicarse. **Diagnóstico honesto**: bloque «Qué se revisó y qué no se sabe» por incidente (base modelos/reglas, modelos que respondieron, cambios, pruebas; y lo desconocido declarado) y **diagnosticar ya no marca resuelto**: resuelto exige cambios ejecutados y verificación en verde (antes un incidente de proveedor o sin errores de base quedaba resuelto sin tocar un archivo). El botón Diagnosticar avisa que puede consultar hasta 3 modelos y consume cuota. **Topes visibles**: incidentes `N/600` y Vault `N/1200`, expulsiones contadas y persistidas (`intelligence-logs-meta.json`, `error-intelligence-vault-meta.json`), saliendo primero resueltos/info más viejos; nada desaparece en silencio. Pruebas `tests/fase24SystemIntelligence.test.ts` (6); actualizada la prueba de concurrencia del Vault a fallos realmente distintos (los mensajes que solo diferían en el número ahora deduplican, como ya hacía el incidente). Siguiente módulo: Engineering Core (13 de 17).


## Fase 27 · Proyectos, módulo 15 de 17 (local, sin publicar, 2026-12-30)

Borrado definitivo con confirmación nombre/tamaño/archivos y respaldo previo recuperable (`deleted-projects/`, SHA-256, sin sensibles, últimos 20, restaurable desde papelera; si el respaldo falla no se borra). Activo evidente en lista/barra/administrar. Tamaño y fecha reales de disco (sin node_modules/.git). Tope 500 visible con aviso desde 490 y expulsiones contadas (favorito/activo protegidos). Fantasma declarado «Carpeta ausente» y duplicar fantasma rechazado. Buscar/filtrar nombre/tipo/estado/fecha, favoritos arriba persistidos, duplicar con nombre único sin cambiar activo, exportar ZIP declarando omisiones y sin sensibles reforzados, última corrida real o «Sin registro de corrida». Editor de Proyectos guarda con proyecto+SHA base (409 en conflicto). Rutas 400. Pruebas `tests/fase27Proyectos.test.ts` (11). Siguiente módulo: Historial (16 de 17).

## Fase 28 · Historial, módulo 16 de 17 (local, sin publicar, 2026-12-30)

Retención 1500 por dueño (antes global silencioso) con expulsiones contadas/persistidas (`execution-history-meta.json`), `N/1500` visible con aviso desde 1400 y exportación MD/JSON que declara retención/expulsadas. Línea de tiempo 25 con eventos omitidos contados en el registro y visibles en detalle/exportación. Vistas por agente/corrida declaran «mostrando X de Y coincidentes (tope de carga 120)». Pestaña Chat Global: buscar texto, filtrar resultado/proyecto, contadores que suman el total y detalle expandible por corrida (estado, duración, rondas, agentes, archivos tocados, orquestador, interrupción). Conversaciones: buscar por título. Utilidad `src/utils/historyLimits.ts`. Rutas 400. Pruebas `tests/fase28Historial.test.ts` (12). Siguiente módulo: el 17 de 17.

## Fase 29 · Configuración, módulo 17 de 17 (local, sin publicar, 2026-12-30)

Una sola fuente de ajustes (`shared/studioSettings.ts`): valores por defecto y rangos únicos servidor/pantalla (antes concurrencia 12 vs 6, timeout 110 vs 90, llamadas 120 vs 24), concurrencia prudente 4 configurable. Guardado automático consultado de verdad (apagado = pendientes visibles + sincronizar a mano). Límite de llamadas con fórmula efectiva declarada en pantalla (máx(configurado, agentes × rondas + 16), +2 por reclutado/reparación; no es techo de tokens; UNLIMITED sin límite). Tema oscuro/neón/contraste aplicado vía CSS, idioma es/en en textos clave (resto en español, declarado), notificaciones del navegador con permiso y pestaña oculta. Exportar/importar ajustes sin secretos (lista blanca, validación con aplicado/omitido declarado) y restablecer con confirmación + respaldo previo descargado. Confirmaciones al eliminar memoria y al sincronizar/recuperar respaldo remoto. Duplicados declarados como fuente única (modo gratuito, presupuestos Autonomous, privacidad de claves). Rutas 400. Pruebas `tests/fase29Configuracion.test.ts` (16). Módulos 17 de 17 completados en local.

## Fase 30 · Confianza (local, sin publicar, 2026-12-30)

Blocked aplicable con diff, limpiar ERROR en Live Studio, deduplicación, contador único y progreso honesto. Rutas 401.

## Fase 32 · Agentes estrictos (local, sin publicar, 2026-12-30)

- Contrato de ficha (deliverable/doNotDo/whenToIntervene/escalateTo) inyectado en el prompt real + reglas duras por specializedRole (Frontend/Backend/Testing/Arquitecto con fallos reales).
- Árbitro de reservas antes de escribir: conflicto = solo-propuesta al dueño, avisado en el prompt.
- Salida minato-actions validada con Zod; rechazo con reintento y error exacto.
- Temperatura por rol (0-0.1 ejecutores/analistas, 0 auditoría/QA, 0.4 diseño).
- Reintento estricto de solo su parte hasta OK o límite declarado de 2, con otro modelo gratis (Fase 31).
- Aviso claro de techo en modo manual antes de arrancar.
- Pruebas `tests/fase32Estricta.test.ts` (11). Rutas 401.

## Fase 31 · Reintento automático con otro modelo gratis (local, sin publicar, 2026-12-30)

Cuota 429/saturación 503/timeout/proveedor caído saltan ya a otro modelo gratis confirmado y rápido de otro proveedor (`server/freeRetryPolicy.ts`, máx. 3 candidatos alternativos por llamada, anti-bucle declarado; UNLIMITED sin tope de tokens). Nunca paga/desconocido/inválido/aislado; locales solo verificados; probatorios solo sin rápido confirmado y lentos nunca. Clasificación manual Gratis/Paga/Inválido persistida en servidor por la ruta existente (sin rutas nuevas, 401). Solo bloquea si todos fallan, con reporte de probados y causas en tarjeta/síntesis. Pruebas `tests/fase31ReintentoGratis.test.ts` (9).

## Fase 33 · Visual (local, sin publicar, 2026-12-30)

Tokens únicos (acento violeta, semánticos, foco violeta), grises AA 4.5:1, tipografía entera 11/12/14/18/26 sin decimales, tres radios md/lg/xl y progreso en violeta con rojo solo para error. Sin tocar lógica. Pruebas `tests/fase33Visual.test.ts`.
## Fase 34 · Estados de proyecto (local, sin publicar, 2026-12-30)

- Estado manual por proyecto con selector e insignia de color: Iniciado (azul), Semi terminado (cian), Falta (ámbar), Con errores (rojo), Terminado (verde), Por mejorar (violeta), Sin estado (neutro).
- Filtro «Mi estado» con conteos; persistencia en servidor por proyecto (sobrevive reinicio), aparte del status del sistema.
- Fuente única `shared/projectManualState.ts`; rutas 401 sin rutas nuevas. Pruebas `tests/fase34Estados.test.ts` (7).
## Fase 35 · Un archivo, un dueño de verdad (local, sin publicar, 2026-12-30)

- Revisión del plan resuelve solapes entre patrones: más específico gana, amplio conserva el resto con recorte solo-propuesta, idénticos para el primero.
- Patrones diferenciados por rol (`ROLE_OWNED_PATTERNS`): API contratos/rutas, Backend servicios, Testing vs E2E, DevOps vs Build Fixer, carpeta propia para Mobile/Data/Integration/Reliability/Observability/Performance/Release; fuera `src/modules/**`.
- Reserva de creación: rutas nuevas declaradas se reservan antes de escribir; primer agente dueño, segundo propuesta (conflicto en el plan compartido).
- Guarda: coincidir tu patrón no basta si otro es dueño más específico.
- Propuesta al dueño espera de verdad (no escribe directo): la integra el dueño (fusión determinista al escribir), al cerrar su ola o la ronda final; carrera de creación con base inexistente no sobrescribe al primero.
- Pruebas `tests/fase35Dueno.test.ts` (12). Limitación: archivo nuevo no declarado sin reserva previa (guarda al escribir); propuesta puede costar ronda final.

## Fase 37 · Barrera de calidad y árbitro (local, sin publicar, 2026-12-30)

- QA/Testing/E2E/seguridad dependen de **todos** los escritores de su capa (también con dependencias explícitas); seguridad en la misma ola que QA tras implementación.
- Hallazgo crítico → ronda final de reparación (un dueño por archivo) → re-auditoría solo de lo afectado por quien reportó; sin reparación + re-auditoría limpia no se certifica (BLOCKED + checklist).
- Supervisor: árbitro determinista en código al inicio (`qualityBarrier.ts`, `arbiterIssues` en el plan) y agente al cierre. Orden dentro de la ola por ruta crítica.
- Pruebas `tests/fase37Barrera.test.ts` (8). Limitación: detección de hallazgo crítico por texto explícito del agente de calidad; sin archivo nombrado no hay reparación automática y la puerta lo declara.

## Fase 36 · Contrato congelado antes de escribir (local, sin publicar, 2026-12-30)

- Olas: 0 fundación/contexto/arquitectura (DevOps en ola 0), 1 sub-ola de contrato (API firma) + diseño (tokens/estilos cerrados antes de Frontend), 2 implementación contra el contrato, 3 revisión/QA, 4 auditoría, 5 documentación.
- Artefacto único `contracts/minato-contract.json` validado con Zod (`server/orchestrator/frozenContract.ts`): endpoints+método, DTO entrada/salida declarados, errores status+código, props compartidas y tipos compartidos; duplicados/DTO sin declarar rechazados con error exacto.
- Firma Arquitecto/API (API primero) con bloque `minato-contract`; sin bloque válido, reintento estricto de su parte con el error exacto; el sistema materializa el artefacto validado en disco.
- Frontend/Backend/Mobile/Integration dependen del firmante (crítico en DAG y plan; Frontend también del Diseñador) y reciben el contrato completo inyectado con versión/hash.
- Cambio = propuesta registrada validada + revalidación y nueva firma del firmante; nunca edición libre, fusión automática ni borrado. Sin firmante en el equipo: `sin_firmante` declarado.
- Pruebas `tests/fase36Contrato.test.ts` (15). Limitación: modo paralelo explícito no impone la dependencia de ola; firmante que no firma tras reintentos deja el contrato pendiente visible sin bloquear en código a los consumidores; tokens del Diseñador sin artefacto validado.

## Fase 38 · Lecciones y skills con procedencia (local, sin publicar, 2026-12-30)

- Patrón inspirado en KiroCrew (Apache-2.0), TypeScript propio: lecciones del Learning Agent con `repoScope` global/repo fail-closed y procedencia (fuente, autor/agente, run/incidente, fechas, aprobación, reúsos).
- Aprobadas en alcance inyectadas al prompt de cada agente de Chat Global: máx. 8 / 2400 caracteres, orden repo → prioridad → confianza×frecuencia → recencia; propuesta staged (Candidate) nunca se inyecta sin aprobación de Josué. Edición en Engineering Core (`PATCH /api/engineering/learnings/:id`).
- 25 skills con triggers negativos (incl. sintaxis `!test`), `repoScope` fail-closed (también explícita/dependencia), procedencia con `reuseCount`/`refinedAt`; heredadas sin alcance = global con procedencia legacy.
- Síntesis de skills solo staged (`POST /api/engineering/skills/proposals` + approve/reject-proposal); importar entra staged; con scripts, aprobación siempre requerida y declarada. Rutas 405.
- Pruebas `tests/fase38LeccionesSkills.test.ts` (10). Limitación: identidad de repo = ruta del proyecto (clones en otra ruta no comparten alcance de repo); inyección en Chat Global, no en llamadas sueltas de proveedor.

## Fase 39 · Contexto con presupuesto (local, sin publicar, 2026-12-30)

- Patrón inspirado en KiroCrew (Apache-2.0), TypeScript propio en `shared/contextBudget.ts` (servidor + UI + pruebas, una sola fuente de verdad).
- Ensamblado por agente con presupuesto de caracteres por llamada (no tope de gasto; UNLIMITED intacto, gratis confirmados primero): rol/contrato, archivos propios, lecciones y skills aplicables (Fase 38); secciones de otros agentes excluidas y contadas.
- Decaimiento por edad del historial de sesión: ≤7 días completo, ≤30 días o sin fecha resumido, >30 días fuera; fijado completo; todo declarado en el bloque.
- Índice de skills con tope (1200 caracteres UI / 900 en prompt dentro de 3600) y conteo visible «N de M» en Engineering Core → Skills y en `SKILLS APLICABLES (N de M)`.
- Compactación automática por umbral antes de llamar al modelo, declarada en prompt, evento `context_optimized` y notas de la corrida; plan completo fuera del recorte y contratos/instrucción/subtarea protegidos intactos.
- Sin rutas nuevas (405). Pruebas `tests/fase39ContextoPresupuesto.test.ts` (12). Limitación: presupuesto en caracteres estimados (tokens exactos siguen en `contextBudgetManager` como segunda red); decaimiento solo en historial de sesión de Chat Global, no en memoria persistente.

## Fase 40 · Doctor y ejecución visible (local, sin publicar, 2026-12-30)

- Patrón inspirado en KiroCrew (Apache-2.0), TypeScript propio en `shared/doctorExecution.ts` (servidor + UI + pruebas).
- Doctor en un clic (`GET /api/intelligence/doctor`, System Intelligence → diagnóstico): determinista, cero llamadas a modelos/cuota; proveedores (configurados, clasificación del modelo principal, aislados), bóveda (ZK bloqueada/desbloqueada, respaldo contado sin secretos) y preview (backend aislado/puerto del proyecto activo, sin arrancarlo), semáforo ok/aviso/error/no probado con qué revisó y qué no sabe por chequeo.
- Panel en vivo en Chat Global desde `GlobalAgentExecution` + `toolLogs`: estado, ola, modelo/proveedor, archivo actual, última acción y tiempo por agente; sin dato = «sin dato» declarado.
- Validación por paso estilo TaskRunner: `passed`/`failed`/`skipped`/`not_configured` visibles y en `validationSummary.stepVerdicts`; solo `passed` verifica, guardas y certificación sin debilitar, sin promesa de OK garantizado.
- Ruta nueva: 406. Pruebas `tests/fase40Doctor.test.ts` (9). Limitación: sin sonda en vivo a modelos ni saldo; clasificación solo del modelo principal; preview solo del proyecto activo y sin arranque automático.

## Fase 41 · Preview que no muere (local, sin publicar, 2026-12-30)

- Proxy de preview (`server/capabilities/previewApiProxy.ts`) que se reconecta solo si el backend aislado cambia de puerto o se reinicia: espera puerto si está arrancando, re-resuelve el puerto en cada intento, aborto corto en lecturas (8 s), hasta 5 intentos / 30 s; ECONNREFUSED reintenta cualquier método con cuerpo bufferizado (tope 10 MB), reset/timeout solo lecturas.
- Fallo final declarado reintentable (`X-Minato-Preview-Retryable`, `Retry-After`) y puente de preview que reintenta fetch GET/HEAD hasta 8 veces sin refrescar; POST nunca se repite en el puente.
- Sin rutas nuevas (406), sin tocar agentes. Pruebas `tests/fase41Preview.test.ts` (9). Limitación: lectura legítima >8 s por intento puede salir 504 reintentable; XHR no reintenta; cuerpo >10 MB en un solo intento.

## Fase 43 · Identidad de repo real (local, sin publicar, 2026-12-30)

Remote `origin` normalizado como identidad canónica del `repo_scope` de lecciones/skills (compartida entre clones), alias con la ruta y migración de alcances por ruta al cargar. Detalle en CHANGELOG.

## Fase 42 · Seguridad de credenciales (local, sin publicar, 2026-12-30)

- `MINATO_API_TOKEN` separado del admin: rol `api`, alcance mínimo `api:workspace` (workspace local, sin UID); no pasa operaciones admin ni como cabecera, no acuña sesión admin, no reclama UID ajeno. Única credencial admin: `MINATO_ADMIN_SECRET`.
- Proveedores del servidor persistidos cifrados en disco (`server/providers/providerStore.ts`): `providers.enc.json` AES-256-GCM + HKDF-SHA256, clave local `.providers-master.key` 0600 (o `MINATO_PROVIDER_STORE_KEY`), directorio 0700, escritura atómica; claves dentro siguen `enc:v3`. Arranque sin depender de navegador/Firestore; guardado por alcance en cada mutación; presets intactos se resiembran y claves de entorno no se copian a disco.
- Migración segura: `providers.json` en claro se importa y solo se retira tras round-trip cifrado verificado; sync navegador/Firestore persiste; claves en claro se re-sellan a `enc:v3` si se puede. Fallo de descifrado honesto: archivo conservado, escrituras bloqueadas, sin borrar.
- Redacción extendida (token/admin/cabeceras) en logs/errores/exports; estado de persistencia con conteos en `GET /api/providers`. Sin rutas nuevas (406).
- Pruebas `tests/fase42Credenciales.test.ts` (12). Limitación: FS efímero sin volumen no sobrevive reinicio de instancia (`durable: false`); perder la clave local hace el almacén indescifrable por diseño.

## Fase 44 · Doctor con prueba real opcional (local, sin publicar, 2026-12-30)

- Botón «Probar modelos reales (opcional)» en el Doctor: plan sin cuota (`GET /api/intelligence/doctor/real-probe-plan`, 407 rutas) con aviso de cuota, conteo y exclusiones declaradas antes de gastar; sin confirmación explícita no se prueba nada.
- Solo Gratis confirmados (clase guardada) + Locales configurados, modelo principal por proveedor. De paga y Desconocido nunca en esta fase (sin opt-in), ni Inválido/aislados/deshabilitados/sin configurar; puerta defensiva también en la corrida.
- Reuso sin duplicar: `POST /api/providers/test` + `decideAutoClass` + sincronización `invalid-models` (Fases 19.x/25.1/25.2/26.1/31). Segundos siempre en éxito/fallo, velocidad solo si respondió él mismo, temporal sin tocar clase ni velocidad, sustituto declarado, Detener entre modelos.
- Pruebas `tests/fase44DoctorReal.test.ts` (8). Limitación: solo modelo principal; sin señal de precio del catálogo en esta corrida; detener no cancela la llamada en curso.

## Fase 45 · Actualizador en un clic (local, sin publicar, 2026-12-30)

- Panel «Actualizar MINATO en un clic» junto al Doctor (System Intelligence → Diagnóstico). «Buscar actualizaciones» declara rama, commit corto, remote redactado, seguimiento, detrás/delante y cambios locales (conteo + lista acotada a 50) sin tocar rama ni archivos (solo `git fetch` de refs). Rutas admin nuevas `GET /api/intelligence/update/status` + `POST /api/intelligence/update/apply` (409 rutas; sesión + `requireAdminAccess`, token API fuera).
- «Actualizar ahora» solo con confirmación explícita que declara qué pasará (`confirm: true`) y re-comprobación fresca en el servidor. Con cambios locales sin guardar bloquea listándolos (nunca pull encima ni reset/checkout/stash automático); solo `git pull --ff-only`, divergencia bloquea; sin git/clon/remote/upstream/red, estado honesto sin fingir.
- Solo la raíz detectada de MINATO (package.json + toplevel git), nunca proyectos del usuario ni rutas del cliente; `execFile` sin shell, argumentos fijos, timeouts. Tras el ff declara commits/archivos/dependencias y el reinicio manual exacto (Ctrl+C + `npm run dev` + recargar); no se finge reinicio automático.
- Pruebas `tests/fase45Actualizador.test.ts` (12, repos git temporales reales). Limitación: solo `origin` y rama actual; untracked bloquea aunque el pull no lo tocara; credenciales interactivas del remoto se resuelven en terminal; el código nuevo corre tras el reinicio manual.

## Fase 46 · Puente, proyectos y warnings (local, sin publicar, 2026-12-30)

- Puente preview sin perder JSON, re-escaneo de Proyectos al listar, warnings conocidos como aviso. Pruebas 4.

## Fase 47 · Presupuesto de archivos (local, sin publicar, 2026-12-30)

- Techo de archivos/carpetas nuevos por complejidad y tipo, declarado en el plan antes de escribir; guarda avisa/bloquea dispersión; editar existentes y fundación/contrato/pruebas exentos; escala grande explícita amplía el techo declarado. Pruebas 6.

## Fase 48 · Limpiar historial (local, sin publicar, 2026-12-30)

- Botón «Limpiar historial» por rango (hora/24 h/semana/todo) con conteo previo y confirmación; borrado real solo del dueño, persistido; excedente sobre el tope de 1500 declarado en pantalla. Pruebas 5.

## Fase 49 · Retirados fuera para siempre (local, sin publicar, 2026-12-30)

- 410/404: Inválido persistente en servidor; reemplazar clave/guardar proveedor ya no revive retirados; solo reactivación manual o revalidación explícita respondiendo él mismo.
- Contexto demasiado grande: reintento recortado bajo el límite TPM declarado. Saturación 503 enfría el modelo aunque haya claves sanas; salto a otro gratis Fase 31. Clave inválida (frase Pollinations incluida) aísla persistente hasta reemplazo. Pruebas 5.

## Fase 50 · Ollama local de verdad (local, sin publicar, 2026-12-30)

- Sonda real `/api/tags` (loopback validado, latencia, modelos instalados) antes de elegir respaldos Fase 31: Ollama encendido entra verificado sin gastar claves; apagado/no instalado/sin modelos se declara honesto y MINATO no instala nada.
- Ruta `GET /api/providers/local-status` (412 rutas), estado con segundos en Proveedores → Locales, preset/catálogo ligeros `qwen2.5-coder:3b` para ~7,5 GiB de RAM. Pruebas 6.

## Fase 51 · Métricas por corrida (local, sin publicar, 2026-12-30)

- Historial → vista por corrida: duración total (reloj de pared o suma de agentes declarada), agente más lento y bloqueados en la cabecera; al abrir, tabla por agente con modelo/proveedor, tiempo, estado y dónde se bloqueó con causa corta. Nuevo `shared/runMetrics.ts`, solo lectura del historial ya guardado; no toca lógica de agentes. Pruebas 6.

## Fase 52 · CI verde 43 a 50 (local, sin publicar, 2026-12-30)

- Verificación documentada, sin cambios de código ni de workflow: los runs de GitHub Actions (workflow `CI`) de los commits publicados de las Fases 43 a 50 están todos en verde (`completed`/`success`, intento 1): 43 `40fb85d` run 62, 44 `537f897` run 63, 45 `9bff5dd` run 64, 46 `def20da` run 65, 47 `335aca9` run 66, 48 `c607502` run 67, 49 `877c4dd` run 68, 50 `00f05e1` run 69. Revisado contra la API pública de Actions el 2026-12-30 (noche America/Guayaquil); sin re-ejecutar runs ni revisar logs de runs verdes.

## Fase 55 · Doctor completo (local, sin publicar, 2026-12-30)

- [x] Un clic revisa proveedores, Ollama local real (sonda loopback con segundos/modelos, cero cuota), historial (conteos/retención del dueño), bóveda y preview con semáforo honesto; apagado/sin modelos avisa, URL no loopback es error, bloqueos pasados se declaran sin fingir fallo actual. Pruebas 7/7.

## Fase 54 · Síntesis que no miente (local, sin publicar, 2026-12-30)

- [x] Problemas primero: agente en error/bloqueado, veredicto BLOCKED/PENDING_VALIDATION y barrera de calidad bloquean el encabezado honesto; hechos verificados separados de afirmaciones; éxito narrado retirado con entrega bloqueada. Pruebas 5/5.

## Fase 53 · Corrida real con fallback local (local, sin publicar, 2026-12-30)

- Corrida controlada con servidor Ollama mock real en loopback y gratis que caen 429/503: el local verificado rescata sin claves; apagado/sin modelos no rescata ni finge; modelo no instalado nunca se inventa.
- Huecos reales arreglados mínimo en el archivo dueño: local verificado llena los huecos tras los rápidos gratis hasta el tope de 3 y paga/desconocido/inválido local jamás entra (`server/freeRetryPolicy.ts`); la sonda Ollama manda siempre en el puente, sin fiarse de un «verificado» viejo ni pisar clase manual paga/inválido (`server/providerExecutionBridge.ts`); el camino directo `ask`/`askStream` usa el modelo instalado real según `/api/tags` y declara apagado/sin modelos (`server/providers/registryAsk.ts`). Pruebas 6 (`tests/fase53FallbackLocal.test.ts`), sin rutas nuevas (412), versión 5.2.0. Limitación: sin Ollama real en la laptop de Josué ni claves reales.

## Fase 56 · CI verde 51 a 55 (local, sin publicar, 2026-12-31)

- Verificación documentada, sin cambios de código ni de workflow: los runs de GitHub Actions (workflow `CI`) de los commits publicados de las Fases 51 a 55 están todos en verde (`completed`/`success`, evento `push` a `main`): 51 `21b0aa8` run 70, 52 `52c9989` run 71, 53 `82e12bd` run 72, 54 `a69040c` run 73, 55 `2f29c8b` run 74. Revisado contra la API pública de Actions el 2026-12-31 (America/Guayaquil), sin depender de la laptop de Josué; sin re-ejecutar runs ni revisar logs de runs verdes.

## Fase 57 · Auditoría de seguridad (local, sin publicar, 2026-12-31)

- [x] Secretos: escaneo propio 0 hallazgos, sin claves duras en código, `.env.example` sin valores y `firebase-applet-config.json` clasificado como config pública de cliente Firebase (protección: reglas Firestore default deny), sin borrarlo.
- [x] Rutas: inventario de 412 sin mutantes públicas fuera de las 3 de auth documentadas (398 autenticadas, 2 admin, 3 token del puente local, 9 públicas documentadas); CSRF/origen/host y aislamiento por UID revisados.
- [x] Arreglos mínimos: logout público ya no limpia tokens Firebase de todos ni proveedores locales sin sesión válida (`resolveLogoutCleanup` en `server/security.ts`, uso en `server.ts`); archivos de credenciales/sesión en `.gitignore` y detectados por presencia en `scripts/secret-scan.mjs`; límite propio de 30/min solo para POST de login. Pruebas 9 (`tests/fase57Seguridad.test.ts`), sin rutas nuevas (412).
- [ ] Dependencias: `npm audit` bloqueado en este entorno (403 `policy_denied` del registro); el CI corre `npm audit --audit-level=high` y la Fase 56 consta en verde. Revisar majors desactualizados cuando la auditoría esté disponible; no actualizar a ciegas.
- [ ] Pendientes sin forzar: `requireAdminAccess` pasa la sesión local sin `MINATO_ADMIN_SECRET` (diseño local; configurar secreto en externo/cloud), `approvals/confirm` acuña para sesión autenticada del mismo origen (no barrera contra sesión comprometida), rutas del servidor en `GET /api/status` para autenticados (UI de Ajustes las usa), preflight OPTIONS de `/live-preview` con ACAO `*` sin credenciales (la petición real exige token).

## Fase 58 · Documentación de instalación (local, sin publicar, 2026-12-31)

- [x] Nueva `docs/INSTALACION.md` para que otra persona instale MINATO sin Josué: requisitos (Node.js ≥ 20, Git/ZIP, navegador), clon, `npm ci`, arranque `npm run dev` en `127.0.0.1:3000`, primer uso en sesión local, proveedores por las tres vías (clave gratis, clave de pago que no se gasta en automático, Ollama/LM Studio local con `qwen2.5-coder:3b`), clasificación Gratis/De paga/Inválido, datos en `~/.minato`, actualización, `npm run verify` opcional, problemas comunes y advertencia de exposición externa. Honesta sobre la beta (auto-hospedada, sin servicio ni soporte comprometidos, puede fallar).
- [x] Enlazada desde README («Cómo correrlo» y «Documentación») y desde el índice `docs/README.md`, sin duplicar docs existentes. Solo documentación: ningún código ni test existente tocado. Pruebas 6 (`tests/fase58Instalacion.test.ts`), sin rutas nuevas (412), versión 5.2.0.

## Fase 59 · Pruebas de carga simuladas (local, sin publicar, 2026-12-31)

- [x] Carga con modelos mock en memoria (latencia, 429/503/timeout), sin claves/cuotas reales ni laptop de Josué: 24 agentes caen a la vez y el respaldo sano rescata a todos; si todo falla, bloqueo honesto con los 3 probados y causas (Fase 31).
- [x] Huecos reales arreglados mínimo en el archivo dueño: cupos de reintento concurrente con fila FIFO en vez de bloqueo al instante, cancelación en la fila sin invocar respaldo (`server/autonomous/providerRetryManager.ts`); lock de ruta exclusiva canónico con cruce carpeta/archivo (`server/autonomous/multiAgentCoordinator.ts`); reserva de archivo reutilizable solo dentro de la misma corrida, no por agente entre corridas concurrentes (`server/engineering/coordination/integration.ts`).
- [x] Sin hueco: propiedad Fase 35 con escrituras en desorden sin pisadas ni duplicados, un solo dueño entre 20 agentes disputando un archivo, historial 60 registros concurrentes de dos dueños íntegro en disco, cola autónoma con tres procesadores ejecutando cada encargo una vez. Pruebas 9 (`tests/fase59Carga.test.ts`), sin rutas nuevas (412), versión 5.2.0. Limitación: mock ≠ proveedores reales; sin probar en la laptop de Josué.

## Fase 60 · Preparar release nueva (local, sin publicar, 2026-12-31)

- [x] Notas `docs/RELEASE-5.3.0-DRAFT.md`: versión propuesta 5.3.0 (funciones nuevas desde `v5.2.0`, Fases 8–59; sigue beta), cambios en lenguaje de usuario y limitaciones honestas. `package.json` sigue en 5.2.0: preparar no es publicar.
- [x] Checklist 5.3.0 en `docs/RELEASE-CHECKLIST.md` y enlace en `docs/README.md`. Pruebas 4 (`tests/fase60Release.test.ts`), sin rutas nuevas (412).
- [x] Josué aprobó publicar la release 5.3.0 el 2026-12-31: commit de
  release con la versión subida a 5.3.0 en todo el repo, tag `v5.3.0` y
  release con las notas honestas. Pendiente solo el anuncio con
  capturas reales y texto aprobado.

## Fase 61 · Doctor a la vista (local, sin publicar, 2027-01-01)

- [x] Botón propio «Doctor» en System Intelligence y barra resumen del
  semáforo visible al entrar (consulta determinista al montar, sin
  cuota); vista Doctor propia con panel en `autoRun`. Fuera de
  «Multilenguaje y Arquitecto DB». Suma del mismo día: «Limpiar
  registros viejos» (conteo exacto, confirmación, respaldo previo;
  viejo = sin verse hace más de 7 días) y señal de filtros activos.
  Pruebas 10 (`tests/fase61DoctorVista.test.ts`), rutas 412 → 414.
- [ ] Publicar con aprobación aparte de Josué. Cola 62–65 sin ejecutar:
  proveedores sin clave no son un problema; preview que arranca sola;
  avisos viejos que caducan; cierre verificable de la 5.3.0.

## Fase 62 · Proveedores sin clave no son un problema (local, sin publicar, 2027-01-01)

- [x] Doctor: sin clave puesta = neutro declarado, sin aviso ni listado
  como problema; con clave pero mal = aviso nombrando el proveedor.
  Clasificación solo sobre intentado/configurado. Ninguno configurado
  sigue siendo error. Pruebas 4
  (`tests/fase62ProveedoresSinClave.test.ts`), rutas 414 sin cambio.
- [ ] Publicar con aprobación aparte de Josué. Cola 63–65 sin ejecutar:
  preview que arranca sola; avisos viejos que caducan; cierre
  verificable de la 5.3.0.

## Fase 63 · Preview que arranca sola (local, sin publicar, 2027-01-01)

- [x] Backend aislado detenido/en error arranca solo con la primera
  llamada a la API o al WebSocket de la preview, sin refrescar; un solo
  arranque compartido, muerte silenciosa detectada por TCP, 503 honesto
  con causa si no puede, enfriamiento de 15 s tras fallo (manual lo
  salta) y Doctor sin aviso por detenido. Pruebas 7
  (`tests/fase63PreviewAutoarranque.test.ts`), rutas 414 sin cambio.
- [ ] Publicar con aprobación aparte de Josué. Cola 64–65 sin ejecutar:
  avisos viejos que caducan; cierre verificable de la 5.3.0.

## Fase 64 · Avisos viejos que caducan (local, sin publicar, 2027-01-01)

- [x] Doctor: solo avisa fallidas/bloqueadas vigentes (últimos 7 días,
  mismo criterio de «viejo» que la Fase 61); caducadas declaradas como
  conteo neutro sin aviso, sin borrar nada. Resumen del historial separa
  vigentes/caducadas por dueño. Pruebas 5
  (`tests/fase64AvisosCaducan.test.ts`), rutas 414 sin cambio.
- [ ] Publicar con aprobación aparte de Josué. Cola 65 sin ejecutar:
  cierre verificable de la 5.3.0.

## Fase 65 · Cierre verificable de la 5.3.0 (local, sin publicar, 2027-01-01)

- Verificación documentada, sin cambios de código ni de workflow: los
  runs de GitHub Actions (workflow `CI`) del commit de release 5.3.0 y
  de los commits publicados de las Fases 56 a 64 están todos en verde
  (`completed`/`success`, evento `push` a `main`): 56 `fd10576` run
  75, 57 `bb6b97d` run 76, 58 `ff0bb2c` run 77, 59 `c30121d` run 78,
  60 `0c6ea74` run 79, release 5.3.0 `0d7c38a` run 80, 61 `179c0f5`
  run 81, 62 `972f592` run 82, 63 `1751d02` run 83, 64 `7d9f58e` run
  84. Revisado contra la API pública de Actions el 2027-01-01
  (America/Guayaquil); sin re-ejecutar runs ni revisar logs de runs
  verdes. Plan 61–65 cerrado.
- [ ] Publicar con aprobación aparte de Josué.
