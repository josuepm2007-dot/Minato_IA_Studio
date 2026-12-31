# MINATO Beta 5.3.0 — borrador de notas de release (sin publicar)

> **Propuesta preparada el 2026-12-31 (Fase 60). Sin publicar, sin tag
> y sin fecha.** La versión propuesta es **5.3.0** porque desde el tag
> `v5.2.0` entraron funciones nuevas de producto (Fases 8–59), no solo
> arreglos; sigue siendo **beta**. La versión en `package.json` sigue
> en 5.2.0 hasta que Josué apruebe la release: este documento no la
> cambia ni la publica.

MINATO es un entorno web multi-agente de IA auto-hospedado: corre en tu
máquina, orquesta agentes con tus proveedores, crea y repara proyectos
con verificación real y dice honestamente cuando algo quedó bloqueado.

## Qué cambió desde 5.2.0

- **17 módulos mejorados uno por uno** (Fases 12–29): Dashboard, Live
  Studio, Chat Global, Chat IA, Agentes IA, Proveedores, Modelos,
  Imágenes, Documentos, Repositorios, Centro de tareas, System
  Intelligence, Engineering Core, Autonomous Control, Proyectos,
  Historial y Configuración, cada uno con su criterio de salida.
- **Modelos clasificados con evidencia** (Fases 18–19, 25, 26.1, 49):
  Gratis / De paga / Desconocido / Inválido con neón, velocidad
  automática con segundos siempre visibles (1–4 s rápido, 4–8 s
  regular, más de 8 s lento, manda la última medición buena),
  «Clasificar todos» y «Revalidar clasificados» por reglas, retirados
  410/404 fuera para siempre y apartado propio de Locales.
- **Rescate sin gastar claves** (Fases 31, 50, 53): si un gratis cae por
  cuota, saturación o timeout, salta solo a otro gratis confirmado o a
  Ollama local verificado con el modelo instalado real
  (`qwen2.5-coder:3b` sugerido para equipos modestos).
- **Agentes estrictos y honestos** (Fases 32, 35–37, 54, 59): reglas de
  cada agente en su prompt, un archivo un dueño, contrato congelado
  entre capas, barrera de calidad antes de entregar, síntesis que dice
  primero lo bloqueado y no narra éxito, y carga simulada sin
  duplicados ni pisadas entre corridas.
- **Doctor y actualizador** (Fases 40, 44, 45, 55): semáforo de
  proveedores, Ollama, historial, bóveda y preview sin gastar cuota;
  prueba real opcional solo con confirmación; actualización en un clic
  con `git pull --ff-only` que bloquea si hay cambios sin guardar.
- **Credenciales y seguridad** (Fases 42, 57): proveedores cifrados en
  disco (AES-256-GCM), token API separado del admin, logout acotado a
  tu sesión, secretos de runtime fuera del repo y límite en login.
- **Historial útil** (Fases 48, 51): métricas por corrida (tiempo por
  agente, modelo usado, dónde se bloqueó) y limpieza por rango con
  conteo y confirmación.
- **Instalación para otros** (Fase 58): guía honesta en
  [`INSTALACION.md`](INSTALACION.md), verificada con clon limpio.

## Limitaciones conocidas (honestas)

- Es una **beta auto-hospedada**: corres tu instancia con tus claves;
  no hay servicio hospedado ni soporte comprometido. Puede fallar.
- «Gratis» significa que el modelo respondió con tu clave sin error de
  saldo y, donde el proveedor expone precio confiable, precio cero; un
  proveedor sin precio expuesto y con saldo podría clasificar de paga
  como gratis hasta revalidar.
- La pasarela de respaldo de proyectos viene por defecto hacia la
  infraestructura del autor; la guía de instalación explica cómo
  apuntarla a la tuya con `MINATO_GITHUB_BACKUP_*`.
- Los agentes reintentan la parte fallida hasta un límite declarado;
  si todos los modelos elegibles caen, la entrega bloquea diciendo por
  qué. Nadie promete que nunca saldrá error o bloqueo.
- Ollama/LM Studio no se instalan solos: MINATO los detecta y declara
  si están apagados o sin modelos.

## Requisitos e instalación

Node.js 20 o superior, Git o el ZIP del repo y un navegador. Guía
completa: [`INSTALACION.md`](INSTALACION.md).

```bash
git clone https://github.com/josuepm2007-dot/Minato_IA_Studio.git
cd Minato_IA_Studio
npm ci
npm run dev   # http://127.0.0.1:3000
```

Verificación: `npm run verify` (lint, tipado, rutas, secretos, suite,
build y bundle).

## Antes de publicar (para Josué)

Ver la sección 5.3.0 de [`RELEASE-CHECKLIST.md`](RELEASE-CHECKLIST.md):
aprobar la versión 5.3.0, subir la versión en el commit de release,
CI en verde de ese commit, tag `v5.3.0` y release con estas notas,
solo con su aprobación explícita.
