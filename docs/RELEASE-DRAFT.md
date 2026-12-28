# MINATO Beta 5.2.0 — borrador de notas de release (sin publicar)

> **Borrador preparado el 2026-12-27; decisiones aplicadas en local el
> 2026-12-28. Sin publicar, sin fecha de release y sin tag.**
> La versión 5.2.0 y la licencia Apache-2.0 fueron decididas por Josué
> (ver [`DECISION-PRODUCTO.md`](DECISION-PRODUCTO.md)). Estas notas describen el
> trabajo local de las Fases 0–6 del
> [plan de mejoras](PLAN-MEJORAS.md).

MINATO es un entorno web multi-agente de IA que corre en tu máquina:
orquesta equipos de agentes con varios proveedores, gestiona proyectos
persistentes, edita y previsualiza código en Live Studio y ejecuta
tareas autónomas con verificación real y cero falsos positivos. Esta
release no añade funciones nuevas de producto: hace que la base sea
reproducible, segura, legible y verificable con un solo comando.

## Qué cambió

- **Instalación reproducible.** `package-lock.json` recuperado:
  `npm ci` instala siempre lo mismo. Documentación y changelog
  alineados a la versión real.
- **Pruebas en verde y honestas.** Suite completa 1087/1087. Se
  corrigió un bug real de certificación (bloqueos internos tratados
  como escape del proyecto) y un mock E2E viejo; ningún test se
  debilitó para pasar.
- **Repo limpio.** 18 informes históricos en `docs/reports/` con índice,
  `public/` reducido al icono de la app: fuera ZIP e imágenes que se
  servían sin estar referenciados.
- **Seguridad demostrada, no solo afirmada.** Inventario generado de
  las 381 rutas HTTP con su autenticación (ninguna ruta que modifica
  datos sin sesión, salvo login/logout), matriz de aislamiento entre
  usuarios por router, escaneo de secretos y auditoría de
  dependencias en CI, Vite en loopback con hosts restringidos,
  `frame-ancestors` en la CSP y plantilla de Cloud Run segura por
  defecto.
- **Código legible.** Los tres monolitos del backend (workspace,
  providers, orchestrator; 7.552–10.928 líneas) y los seis componentes
  grandes del frontend (hasta 6.982 líneas) están partidos por
  dominios detrás de la misma API, sin cambio de comportamiento ni de
  interfaz.
- **Calidad continua.** ESLint real de TypeScript/React, tipado de
  pruebas con línea base que solo puede reducirse, cobertura medida
  (60,46 % de líneas; backend 75,53 %), pruebas de Rust en CI y
  presupuesto de bundle por chunk. Todo se verifica con
  `npm run verify`.

## Limitaciones conocidas (honestas)

- Es una **beta auto-hospedada**: corres tu propia instancia con tus
  claves de proveedores y tu Firebase. No hay servicio hospedado ni
  soporte comprometido.
- El método `runStream` del orquestador sigue siendo un bloque único de
  ~7.000 líneas; partirlo exige extracción por fases con pruebas de
  caracterización adicionales.
- El frontend apenas tiene pruebas de render (cobertura de `src/`
  9,38 %); la regresión visual con capturas está pendiente.
- Quedan 319 errores históricos de tipos en archivos de prueba, en una
  línea base que impide que crezcan pero aún no los elimina, y 53
  avisos de dependencias de efectos de React por revisar.
- Las reglas de Firestore están probadas estáticamente; las pruebas con
  emulador están documentadas pero no activadas.
- El chunk `vendor-firebase` pesa 593,67 kB; reducirlo exige diferir la
  carga de Firestore.
- Accesibilidad: botones de icono etiquetados, pero faltan etiquetas
  asociadas en muchos inputs y una pasada completa de foco/contraste.
- `npm audit` y `cargo test` se estrenan en CI al publicar; localmente
  el registro bloqueó la auditoría y no había toolchain de Rust.

## Requisitos

- Node.js ≥ 20 y npm.
- Claves de al menos un proveedor de IA (o un modelo local compatible),
  configuradas en la propia app o en `.env`.
- Opcional: proyecto Firebase propio para inicio de sesión con Google y
  sincronización; sin él, el modo local sigue funcionando según la
  configuración.

## Cómo ejecutar

```bash
npm ci                 # Instalación reproducible desde package-lock.json
cp .env.example .env   # opcional; rellena solo lo que uses
npm run dev            # Express + Vite en http://127.0.0.1:3000
```

El servidor escucha en `127.0.0.1` por defecto; la exposición externa
está bloqueada salvo activación explícita con secreto. Salud del
servidor: `GET /api/health`.

## Cómo verificar

```bash
npm run verify   # lint + tipado + rutas + secretos + suite + build + bundle
```

Piezas sueltas: `npm run lint`, `npm run typecheck`, `npm test`,
`npm run test:fast`, `npm run test:e2e`, `npm run test:coverage`,
`npm run security:routes`, `npm run security:secrets`,
`npm run bundle:budget` y `npm run build`.

## Antes de publicar (para Josué)

Ver [`RELEASE-CHECKLIST.md`](RELEASE-CHECKLIST.md): renombre a
`Minato_IA_Studio`, descripción y temas en GitHub, subida del workflow
de CI, estreno de CI, capturas y aprobación final de publicación
siguen pendientes.
