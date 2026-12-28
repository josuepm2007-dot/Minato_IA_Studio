# Arquitectura de MINATO Beta (v5.1.0)

Guía corta para retomar el proyecto sin leer los informes históricos.
Estado: Fases 0–6 del [plan de mejoras](PLAN-MEJORAS.md) completadas
localmente (2026-12-27), sin publicar. La especificación de seguridad
completa vive en [`security_spec.md`](../security_spec.md) y el inventario
de rutas generado en [`ROUTE-INVENTORY.md`](ROUTE-INVENTORY.md).

## Mapa de módulos

```text
server.ts                  Entrada Express: loopback por defecto, helmet/CSP,
                           guard de exposición externa, /live-preview, SPA.
server/
  routes/                  Routers HTTP por dominio (chat, globalChat,
                           workspace, providers, liveStudio, engineering,
                           autonomous, agent, studio, …). Todos tras
                           requireApiSession salvo excepciones documentadas
                           en el inventario de rutas.
  orchestrator.ts          Fachada (Fase 4) → server/orchestrator/
  providers.ts             Fachada (Fase 4) → server/providers/
  workspace.ts             Fachada (Fase 4) → server/workspace/
  autonomous/              Hub autónomo, dispatcher, presupuestos, reintentos,
                           M-008 (intelligentProviderManager).
  engineering/             Coordinación, validación, skills, workflows.
  capabilities/            Analizadores, research, tool registry.
  persistence/             Gateway de respaldo (Cloudflare) y artefactos.
  resilience/              KeyPoolManager y rotación de claves.
  security.ts              Sesiones HMAC, CSP, tokens de preview, guard Host.
  netGuard.ts              Guardia SSRF/DNS-rebinding para salidas de red.
  credentialService.ts     Bóveda de credenciales (AES-256-GCM, redacción).
  nativeEngine.ts          Puente IPC al motor Rust con fallback TypeScript.
src/
  App.tsx + app/           Shell, navegación y hooks (Fase 5); pestañas con
                           React.lazy.
  components/              Pestañas; las grandes viven partidas por dominio
                           (global-chat/, autonomous-control/, workspace/,
                           live-studio/, engineering/, providers/).
  services/                Firestore y sincronización del cliente.
  firebase.ts              Configuración pública de cliente Firebase.
shared/                    Versión única (version.ts) y diagnósticos.
native/                    Workspace Rust: 6 crates sin dependencias externas,
                           #![forbid(unsafe_code)], IPC JSON-lines.
cloudflare/                Gateway de respaldo (worker; no tocar sin
                           autorización explícita).
scripts/                   Inventario de rutas, escaneo de secretos,
                           presupuesto de bundle, línea base de tipos.
tests/                     Suite Vitest (114 archivos, 1087 pruebas).
```

Regla de las fachadas (Fase 4): `server/orchestrator.ts`,
`server/providers.ts` y `server/workspace.ts` reexportan exactamente su
API pública histórica; la implementación vive en la subcarpeta homónima.
Importa desde la fachada salvo que trabajes dentro del dominio.

## Flujo de una petición y de un chat

1. El navegador carga la SPA (Vite en desarrollo, `dist/` en producción)
   servida por Express en `127.0.0.1:3000` por defecto.
2. Login: Firebase Auth en el cliente; el ID token se intercambia en
   `POST /api/auth/firebase` por una sesión HMAC vinculada al UID
   (`server/security.ts`). Sin sesión, las rutas `/api/*` responden 401;
   identidad falsificada (`X-Minato-Uid`, `ownerUid`) responde 403
   (matriz en `tests/routeIsolationMatrix.test.ts`).
3. Chat Global: `src/components/GlobalChatTab.tsx` →
   `server/routes/globalChat.ts` → `GlobalOrchestrator.runStream`
   (SSE con replay `Last-Event-ID`). El orquestador planifica agentes,
   pide respuestas a `ProviderRegistry` (rotación de claves, cuotas,
   failover en `server/providers/`), ejecuta herramientas con aprobaciones
   de un solo uso y certifica la ejecución antes de marcarla completada:
   cero falsos positivos es la promesa central.
4. Proyectos: `WorkspaceManager` (`server/workspace/`) confina rutas al
   proyecto del propietario, escribe atómicamente, versiona y respalda;
   Live Studio previsualiza con token firmado aislado por proyecto.

## Límites de seguridad (no romper)

- Loopback por defecto; exposición externa solo con secreto explícito.
- Ninguna ruta mutante sin autenticación salvo login/logout documentados;
  `npm run security:routes` regenera y verifica el inventario (381 rutas).
- Firestore: reglas deny-by-default con aislamiento por propietario
  (`firestore.rules`); la configuración de cliente es pública por diseño.
- Secretos nunca en logs ni respuestas: redacción en
  `credentialService.ts`; `npm run security:secrets` escanea el repo.
- Salidas de red solo vía guardias SSRF (`netGuard.ts`); aprobaciones de
  un solo uso contra replay; rutas confinadas con `realpath`.
- Vite en loopback con `allowedHosts` restringido; CSP con
  `frame-ancestors` (Fase 3). No revertir al «arreglar» un preview.

## Cómo añadir cosas

- **Ruta nueva:** en el router de su dominio en `server/routes/`, tras
  `requireApiSession`; regenera el inventario
  (`node scripts/route-inventory.mjs`) y añade cobertura de aislamiento
  si el router es nuevo. Una mutante pública nueva debe documentarse en
  el inventario con su razón o `security:routes` fallará.
- **Módulo backend:** dentro de la subcarpeta del dominio; si forma parte
  de la API pública de una fachada, reexpórtalo desde ella. Sin ciclos de
  importación.
- **Pestaña frontend:** componente en `src/components/`, registro en la
  navegación de `src/app/` y carga diferida con `React.lazy` como las
  demás; vigila el presupuesto de bundle.
- **Prueba nueva:** en `tests/`, con timeout de 60 s por defecto (no
  pongas timeouts explícitos menores: la contención de la suite completa
  los rompe, Fases 1 y 6). No debilites aserciones para pasar en verde.

## Verificación

Un solo comando, falla al primer error:

```bash
npm run verify   # lint + typecheck + rutas + secretos + suite + build + bundle
```

Piezas sueltas: `npm run lint` (ESLint TypeScript/React + reglas
Firestore; avisos `exhaustive-deps` históricos no bloquean),
`npm run typecheck` (incluye la línea base de tipos de pruebas),
`npm run typecheck:tests`, `npm test`, `npm run test:fast`,
`npm run test:e2e`, `npm run test:coverage` (reporte en `coverage/`,
no bloquea en CI), `npm run security:routes`,
`npm run security:secrets`, `npm run build`, `npm run bundle:budget`.
Rust: `cargo test --workspace` dentro de `native/` (job propio en CI).

### Cobertura (línea base Fase 6)

Medida el 2026-12-27 con `npm run test:coverage` (proveedor v8 sobre
`src/`, `server/`, `shared/` y `server.ts`; suite 1087/1087):

| Área | Líneas | Sentencias | Funciones | Ramas |
|---|---:|---:|---:|---:|
| Total | 60,46 % | 59,11 % | 52,75 % | 51,60 % |
| `server/` | 75,53 % | 73,91 % | 78,95 % | 64,71 % |
| `shared/` | 87,67 % | 82,72 % | 91,67 % | 79,02 % |
| `src/` | 9,38 % | 9,05 % | 5,49 % | 9,48 % |

El frontend apenas se ejecuta en la suite (sin pruebas de render de
componentes), de ahí el total. Umbrales en `vitest.config.ts`: líneas 60,
sentencias 59, funciones 52, ramas 51 (medición redondeada a la baja;
solo pueden subir). La cobertura no bloquea en CI porque duplica el
tiempo de suite sin beneficio diario; se mide al cerrar cada fase.

### Typecheck de pruebas (línea base)

`tsconfig.json` excluía `tests/`; al medir en la Fase 6 había 321
errores históricos de tipos en 71 archivos de prueba (la suite pasa:
Vitest transpila sin verificar tipos). Se corrigieron los claros
(imports de tipos) y el resto quedó en
`scripts/typecheck-tests-baseline.json` (319 errores), que solo puede
reducirse: `npm run typecheck:tests` falla si un archivo nuevo introduce
errores o uno conocido crece. Al corregir, baja la línea base con
`node scripts/typecheck-tests.mjs --update`.

### Respaldo y restauración (simulacro verificado en la Fase 7)

Cada fase dejó fuera del repo un respaldo verificable en
`~/workspace/backups/minato-ia-stude/<fecha-fase>/`: un `tar.gz` del
árbol (sin `.git`, `node_modules`, `dist` ni `coverage`) y un
`MANIFEST.sha256` con el SHA-256 de cada archivo. El simulacro del
2026-12-27 restauró el respaldo de la Fase 6 en un temporal y verificó
**495/495 archivos íntegros**, sin faltantes ni extra, idénticos al
árbol de trabajo de ese momento. Procedimiento reproducible:

```bash
BACKUP=~/workspace/backups/minato-ia-stude/2026-12-27-fase6
TAR="$BACKUP/minato-ia-stude-2026-12-27-fase6.tar.gz"
MAN="$BACKUP/MANIFEST.sha256"

# 1) Verificar el hash del tar.gz ANTES de extraer (debe decir OK)
echo "86d304440208ab0bdd069e556f248af3ba85967a9602bbfe8506631428667679  $TAR" | sha256sum -c -

# 2) El tar no trae carpeta envolvente (raíz ./): extraer solo en un
#    directorio vacío, nunca encima del repo
TMP="$(mktemp -d /tmp/minato-restore-test.XXXXXX)"
tar -xzf "$TAR" -C "$TMP"

# 3) Verificar el manifiesto completo contra lo restaurado
(cd "$TMP" && sha256sum -c "$MAN") | grep -c ': OK$'   # esperado: 495
(cd "$TMP" && sha256sum -c "$MAN") | grep -v ': OK$'   # esperado: sin salida

# 4) Limpiar el temporal
rm -rf "$TMP"
```

Si el paso 1 no dice `OK`, no extraigas: el archivo está corrupto o no
es el respaldo esperado. Si el paso 3 da menos de 495, la restauración
no es íntegra y no debe usarse para recuperar el proyecto. Para otro
respaldo, cambia `BACKUP`, el nombre del tar y el hash esperado por los
de esa fase.

## Decisiones y salvedades conocidas

- **`runStream` gigante:** `server/orchestrator/globalOrchestratorRunStream.ts`
  (~7.089 líneas) contiene un único método de ~7.044 líneas, inseparable
  sin extraer fases de su estado local con pruebas de caracterización
  adicionales (Fase 4). Trabajo futuro, no refactor mecánico.
- **Bundle `vendor-firebase` (593,67 kB):** reducirlo exige diferir la
  carga de Firestore, decisión de producto pendiente (Fase 5).
  Presupuesto por chunk en `scripts/bundle-budget.mjs`.
- **Timeouts:** global de 60 s en `vitest.config.ts` y casos explícitos
  alineados a 60 s (Fase 6); los plazos internos que son aserción
  (p. ej. `waitForCondition` de 6 s) se conservan a propósito.
- **ESLint:** sin reglas que exijan información de tipos y sin las reglas
  del React Compiler de `eslint-plugin-react-hooks` v7
  (`set-state-in-effect`, `refs`, `immutability`,
  `preserve-manual-memoization`): señalan patrones históricos extendidos
  y activarlas exige una pasada de diseño por componente.
  `exhaustive-deps` queda como aviso (53 históricos).
- **Emulador de Firestore:** pendiente; procedimiento abajo.
- **Capturas visuales:** pendientes de revisión con Josué (sin navegador
  en el entorno de trabajo de las Fases 5–6).

## Emulador de Firestore (pendiente, procedimiento exacto)

No se activó en la Fase 6 porque no hay Firebase CLI ni Java en el
entorno y no se instalan servicios sin autorización. Para activarlo en
una sesión futura, sin tocar el Firebase real:

1. Añadir devDependencies: `firebase-tools` y
   `@firebase/rules-unit-testing` (fijadas en el lockfile).
2. Requiere Java (JRE 11+) para el emulador de Firestore.
3. `firebase.json` ya existe; añadir sección `emulators` con puerto
   local (p. ej. 8080) y `ui.enabled: false`.
4. Escribir `tests/firestoreRulesEmulator.test.ts` con
   `initializeTestEnvironment({ projectId: 'demo-minato', firestore:
   { rules: fs.readFileSync('firestore.rules', 'utf-8') } })`, cubriendo:
   sin auth denegado, propietario lee/escribe lo suyo, otro usuario
   denegado, `affectedKeys` estrictos y campos inmutables.
5. Script `test:rules` con
   `firebase emulators:exec --only firestore --project demo-minato "vitest run tests/firestoreRulesEmulator.test.ts"`,
   excluido de la suite por defecto hasta que CI tenga Java, y job de CI
   con `actions/setup-java` cuando se active.
