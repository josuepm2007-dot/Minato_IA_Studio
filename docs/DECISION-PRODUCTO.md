# Decisión de producto — MINATO AI STUDIO (decisiones tomadas el 2026-12-28)

> Estado: **preparado el 2026-12-27; decisiones tomadas por Josué el
> 2026-12-28, aplicadas en local y sin publicar.** Licencia Apache-2.0,
> renombre a `Minato_IA_Studio` al publicar, descripción y temas
> aprobados, versión 5.2.0 y modelo público auto-hospedado. La
> publicación sigue requiriendo su aprobación final explícita.

Contexto honesto: MINATO Beta v5.1.0 es hoy un repositorio público en
GitHub (`josuepm2007-dot/Minato_IA_Stude`, descripción «z», sin licencia)
con las Fases 0–6 de mejora completadas **solo en local** (suite
1087/1087, `npm run verify` en verde, inventario de 381 rutas, escaneo de
secretos en verde). Lo que está en GitHub todavía es la versión anterior
a esas fases. La Fase 7 prepara la decisión; no publica nada.

## Opciones reales

### A. Herramienta personal

MINATO es tu entorno de trabajo: lo corres en tu máquina (loopback por
defecto), con tus claves de proveedores y tu Firebase.

- **Licencia:** opcional si el repo pasa a privado; si sigue público sin
  licencia, legalmente nadie puede reutilizar el código (todos los
  derechos reservados por defecto), aunque cualquiera puede leerlo.
- **Despliegue:** ninguno que mantener para otros; Cloud Run/Firebase
  solo si tú los usas, con tus costes.
- **Soporte:** ninguno. Nadie espera respuestas ni compatibilidad.
- **Privacidad:** tus datos, tus claves, tu responsabilidad. Sin
  usuarios terceros no hay obligaciones hacia ellos.
- **Costes de proveedores:** solo los tuyos (tus claves BYOK o modelos
  locales).
- **Precio a pagar:** el proyecto no sirve como portafolio público
  pulido ni recibe contribuciones; el trabajo de las Fases 0–6 queda
  invisible fuera de tu máquina si no se publica.

### B. Producto para otros (beta pública)

MINATO se ofrece a otras personas: repo presentable, release etiquetada,
instalación que funciona sin tu ayuda.

- **Licencia:** imprescindible elegir una (ver opciones abajo) o nadie
  puede usarlo legalmente aunque el repo sea público.
- **Despliegue:** si cada quien lo auto-hospeda, tu coste es cero pero
  necesitas instalación limpia probada y documentación honesta; si tú
  hospedas una instancia (Cloud Run + Firebase), pagas cómputo,
  Firestore y, sobre todo, el riesgo de abuso de claves comunitarias
  (ya hay cuotas y límites, pero operarlo es un compromiso continuo).
- **Soporte:** issues, preguntas, expectativas de respuesta. Aunque
  declares «sin soporte», en la práctica llega.
- **Privacidad:** si hospedas, tratas datos de terceros (cuentas Google,
  proyectos, claves que te confíen): necesitas política de privacidad
  real, borrado de datos y cuidado legal. Si es auto-hospedado, la
  responsabilidad se reduce mucho, pero igual conviene declarar qué
  hace el software con los datos (ver `PRIVACY-DRAFT.md`).
- **Costes de proveedores:** con BYOK paga cada usuario; con claves
  comunitarias compartidas pagas tú y necesitas límites duros.
- **Precio a pagar:** tiempo de mantenimiento y superficie de ataque
  pública (la Fase 3 la redujo y documentó, no la elimina).

### C. Ambos (personal + beta pública auto-hospedada)

Lo usas tú a diario y, a la vez, el repo público es una beta honesta que
otros pueden clonar y correr en su máquina con sus propias claves, sin
que tú hospedes nada para terceros.

- **Licencia:** se elige una permisiva o copyleft según cuánto quieras
  permitir (abajo).
- **Despliegue:** ninguno tuyo para terceros; la plantilla de Cloud Run
  queda como opción documentada, no como servicio operado.
- **Soporte:** «best effort» declarado: issues bienvenidos, sin
  compromiso de respuesta ni de compatibilidad entre versiones beta.
- **Privacidad:** cada quien usa su Firebase y sus claves; tú no tratas
  datos de nadie. El borrador de privacidad describe qué hace el
  software localmente.
- **Costes:** solo los tuyos.
- **Precio a pagar:** mantener README/release honestos y aceptar que
  otros verán las limitaciones conocidas (están listadas en
  `RELEASE-DRAFT.md`).

## Recomendación razonada

**Opción C (ambos, auto-hospedado), con licencia MIT si tu prioridad es
portafolio y adopción, o AGPL-3.0 si tu prioridad es que nadie lo cierre
como producto propietario sin devolver cambios.** Razones:

1. El código ya está endurecido para correr en local (loopback, sesión,
   aislamiento, escaneos en CI) y la instalación limpia está verificada;
   eso es exactamente lo que una beta auto-hospedada necesita.
2. Hospedar para terceros (B completa) añade costes, privacidad de
   terceros y soporte continuo que hoy no compensan: eres estudiante y
   el proyecto aún tiene deuda conocida (`runStream`, línea base de
   tipos, emulador de Firestore, capturas visuales).
3. Mantenerlo solo personal (A) desperdicia el valor de portafolio de
   las Fases 0–6 y deja el repo público actual («z», sin licencia,
   versión vieja) como tu carta de presentación, que es peor que una
   beta honesta.
4. C es reversible: puedes pasar a privado o a producto hospedado
   después; publicar con licencia permisiva no lo es del todo (lo
   publicado bajo MIT sigue siendo MIT para quien lo clonó).

Josué adoptó esta recomendación el 2026-12-28, con licencia Apache-2.0.

## Decisiones concretas que debe tomar Josué

### 1. Licencia — **decidida: Apache-2.0 (2026-12-28, aplicada en local)**

| Opción | Qué permite | Qué implica para ti |
|---|---|---|
| **MIT** | Uso, copia, modificación y venta, incluso en productos cerrados, conservando el aviso de copyright. | Máxima adopción y valor de portafolio; una empresa podría vender MINATO sin devolverte nada. Sin garantías. |
| **Apache-2.0** | Como MIT, más concesión explícita de patentes y obligación de marcar cambios. | Similar adopción, algo más de protección legal para ti y para usuarios; archivo de licencia más largo. |
| **AGPL-3.0** | Uso y modificación libres, pero quien lo ofrezca como servicio en red debe publicar su código fuente modificado. | Protege contra cierre propietario como SaaS; reduce adopción comercial y puede asustar a contribuidores. Ojo: el proyecto ya excluyó código AGPL ajeno del núcleo (Skyvern), señal de que conoces el efecto. |
| **Sin licencia (actual)** | Nadie puede reutilizar legalmente el código aunque sea público. | Solo tiene sentido si el repo pasa a privado o si aún no quieres decidir; como beta pública es incoherente. |

### 2. Nombre del repo — **decidido: renombrar a `Minato_IA_Studio` al publicar**

- Mantener `Minato_IA_Stude`: cero fricción, enlaces actuales intactos,
  pero «Stude» parece una errata de «Studio» en tu portafolio.
- Renombrar a p. ej. `Minato_IA_Studio`: GitHub redirige el nombre
  antiguo automáticamente; hay que actualizar referencias locales
  (gateway de respaldo ya bloquea ambos nombres y `minatov`). Es un
  cambio de un minuto en GitHub, pero debe hacerlo Josué o autorizarlo
  expresamente.

### 3. Descripción del repo — **aprobada el 2026-12-28, pendiente de aplicar en GitHub**

Texto propuesto, listo para pegar en GitHub (About → Description):

> MINATO Beta — entorno web multi-agente de IA (TypeScript, React, Express y Rust opcional) para orquestar equipos de agentes con aislamiento multiusuario y verificación real. Beta auto-hospedada: corre en tu máquina con tus propias claves.

Temas sugeridos: `ai-agents`, `multi-agent`, `typescript`, `react`,
`express`, `rust`, `llm`, `self-hosted`.

### 4. Versión de la próxima release — **decidida y aplicada en local: 5.2.0**

**5.2.0** (minor): las Fases 0–6 no añaden funciones de producto nuevas,
pero sí cambian la base de forma visible para quien instala (lockfile,
CI, seguridad, módulos, lint, verificación) sin romper la API ni el
formato de datos conocidos; eso es un minor honesto, no un parche
(5.1.1 lo infravalora) ni un major (6.0.0 prometería una madurez que la
deuda conocida no respalda). La versión actual en el código sigue siendo
5.1.0; el 2026-12-28 se aplicó 5.2.0 en local en `shared/version.ts`,
`package.json`, `metadata.json`, `index.html` y las pruebas de
consistencia.

### 5. Visibilidad — **decidida: pública auto-hospedada**

- **Pública** (actual): coherente con B/C; exige licencia y descripción
  decentes antes de anunciar nada.
- **Privada**: coherente con A; pierdes portafolio y el CI de GitHub
  sigue funcionando, pero nadie ve el trabajo.

### 6. Publicar las Fases 0–7: sí/no y cómo

El detalle operativo está en `RELEASE-CHECKLIST.md` (commits por fase o
uno solo, workflow de CI posiblemente manual, estreno de CI con
`npm audit` y `cargo test`). Publicar requiere tu aprobación explícita
separada; esta fase solo lo prepara.

## Lo que no decide este documento

Precios, marca, dominio, hospedar una instancia pública, aceptar
contribuciones con CLA, ni ninguna fecha. Si eliges B con hospedaje
propio, hace falta una revisión aparte de costes (Cloud Run/Firebase),
secretos compartidos (`maxScale > 1` exige los secretos documentados en
`cloudrun.service.yaml`) y privacidad de terceros antes de abrirlo.
