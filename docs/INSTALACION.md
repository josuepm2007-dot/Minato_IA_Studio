# Instalar MINATO en tu computadora

Guía para instalar y arrancar MINATO (Beta v5.2.0) sin ayuda de nadie.
Está pensada para una persona que nunca lo ha usado: sigues los pasos en
orden y al final deberías ver MINATO abierto en tu navegador.

## Antes de empezar: qué es y qué no es

- MINATO es un entorno web multi-agente de IA que se **auto-hospeda**:
  corre en tu propia computadora, no en un servidor de otra persona.
  No hay cuenta de MINATO que crear ni suscripción que pagar para usarlo.
- Es una **beta que se está arreglando y mejorando**: puede fallar,
  algún módulo puede dar error y las cosas pueden cambiar entre
  versiones. No hay servicio ni soporte comprometidos.
- Los agentes necesitan un modelo de IA para responder. Eso lo pones tú:
  una clave gratuita de un proveedor, una clave de pago tuya, o un
  modelo local con Ollama/LM Studio (ver «Conectar un modelo» abajo).
  Sin ninguna de las tres cosas, MINATO abre pero los agentes no pueden
  responder.
- Por seguridad, MINATO escucha solo en tu computadora
  (`127.0.0.1`). No lo expongas a internet sin leer antes la sección
  «Si quieres entrar desde otra red».

## Requisitos

1. **Node.js 20 o más nuevo** (incluye `npm`). Comprueba tu versión:

   ```bash
   node --version
   npm --version
   ```

   Si `node` no existe o es menor que `v20`, instala Node.js desde
   <https://nodejs.org/> (versión LTS) y vuelve a comprobar.
2. **Git**, para descargar el código. Comprueba con `git --version`.
   Si no lo tienes, descárgalo de <https://git-scm.com/>.
   (Alternativa sin Git: en la página del repositorio, botón **Code →
   Download ZIP**, y descomprime el ZIP. Funciona igual, pero actualizar
   después es más incómodo.)
3. **Un navegador** actual (Chrome, Firefox, Edge…).
4. **Conexión a internet** para descargar el código, las dependencias
   (`npm ci`) y, si usas proveedores en la nube, para que los agentes
   hablen con ellos. Con Ollama local, después de descargar el modelo,
   los agentes pueden trabajar sin internet.
5. Espacio en disco para el código y las dependencias (varios cientos
   de MB con `node_modules`). Para modelos locales, suma el tamaño del
   modelo que descargues.

MINATO está probado en equipos modestos; no necesitas tarjeta gráfica
para usarlo con proveedores en la nube. Un modelo local sí depende de
tu RAM/CPU: el modelo ligero sugerido es `qwen2.5-coder:3b`.

## Paso 1 · Descargar el código

```bash
git clone https://github.com/josuepm2007-dot/Minato_IA_Studio.git
cd Minato_IA_Studio
```

Deberías quedar dentro de la carpeta `Minato_IA_Studio`, con archivos
como `package.json`, `README.md` y `server.ts`. Todos los comandos
siguientes se ejecutan desde esa carpeta.

## Paso 2 · Instalar dependencias

```bash
npm ci
```

`npm ci` instala exactamente las versiones fijadas en
`package-lock.json`: es la forma reproducible y recomendada. Tarda un
rato la primera vez y necesita internet. Al terminar no debe mostrar
errores (`npm ERR!`); los avisos `warn` son normales.

No uses `npm install` salvo que `npm ci` falle por un lockfile
desactualizado: `npm install` puede cambiar versiones y el
`package-lock.json`.

## Paso 3 · Arrancar MINATO

```bash
npm run dev
```

Deberías ver una línea parecida a:

```text
MINATO Beta (v5.2.0) server running on http://127.0.0.1:3000
```

Abre en tu navegador <http://127.0.0.1:3000>. Deja esa terminal
abierta mientras usas MINATO; para detenerlo pulsa `Ctrl+C` en la
terminal.

Notas:

- `npm start` arranca el mismo servidor. `npm run dev` es el comando
  habitual en local.
- Si el puerto 3000 está ocupado, arranca en otro puerto:
  `MINATO_PORT=3001 npm run dev` (en Windows PowerShell:
  `$env:MINATO_PORT=3001; npm run dev`) y abre
  `http://127.0.0.1:3001`.
- El archivo `.env` es **opcional**. Solo lo necesitas si quieres
  cambiar variables (puerto, directorio de datos, secretos…). La
  plantilla es `.env.example` (`cp .env.example .env`) y las variables
  relevantes están explicadas en el [README](../README.md). Nunca
  subas tu `.env` a GitHub ni compartas su contenido: ahí van secretos.
- Para compilar el frontend de producción: `npm run build` (genera
  `dist/`). No es necesario para usar MINATO en local.

## Paso 4 · Primer uso

Al abrir MINATO entras en **sesión local**: no necesitas registrarte
para empezar. (El inicio de sesión con Google existe para la
persistencia en la nube con Firebase; en local puedes trabajar sin él.)

Lo primero que debes hacer es conectar un modelo, porque sin proveedor
los agentes no responden. Ve al módulo **Proveedores**: ahí están los
proveedores conocidos con un botón/enlace para obtener la clave de cada
uno, y el apartado **Locales** para Ollama/LM Studio.

Después, en **Chat Global** puedes pedir tu primer proyecto o tarea.
Si algo sale bloqueado o en error, MINATO lo dice tal cual en vez de
fingir que salió bien: lee el motivo, suele decir qué proveedor falló
o qué falta.

## Conectar un modelo: gratis, de pago o local

Tienes tres caminos; puedes combinarlos. Las claves se pegan en el
módulo **Proveedores** de la propia app (se guardan cifradas en tu
máquina) y nunca debes compartirlas con nadie.

### Opción A · Clave gratuita en la nube

Varios proveedores dan clave gratis sin tarjeta, con límites de uso.
En Proveedores, cada preset indica si es gratis y trae el enlace
«Obtener key gratis». Ejemplos que la app ya conoce: Groq, Gemini
(Google AI Studio), OpenRouter (modelos `:free`), NVIDIA NIM, Cohere
(trial) y Pollinations. Los límites y condiciones los pone cada
proveedor y pueden cambiar: si una clave gratis deja de responder,
prueba otra o usa «Clasificar todos» (abajo).

Consejo práctico: consigue **dos o tres claves gratis de proveedores
distintos**. Si un proveedor se satura o agota su cuota diaria, MINATO
puede saltar a otro gratis confirmado en vez de quedarse bloqueado.

### Opción B · Clave de pago tuya

Si ya pagas un proveedor (OpenAI, Anthropic, DeepSeek, Mistral…),
pega tu clave en Proveedores igual que una gratis. MINATO clasifica
los modelos como **Gratis**, **De paga** o **Inválido** y en modo
automático solo usa gratis confirmados: un modelo de paga no se gasta
solo sin que tú lo elijas.

### Opción C · Modelo local con Ollama (sin claves)

1. Instala Ollama desde <https://ollama.com/download>.
2. Descarga el modelo ligero sugerido:

   ```bash
   ollama pull qwen2.5-coder:3b
   ```

3. Deja Ollama corriendo (escucha en `http://127.0.0.1:11434`) y en
   MINATO ve a **Proveedores → Locales**: ahí se ve si Ollama responde,
   con qué modelos y cuánto tarda. MINATO **no instala ni descarga
   nada solo**: si Ollama está apagado o sin modelos, lo declara y te
   sugiere el modelo, pero no lo baja por ti.

LM Studio también funciona como local (servidor en el puerto 1234):
cárgale un modelo, arranca su servidor local y míralo en el mismo
apartado Locales.

Un modelo local pequeño es más lento y menos capaz que uno grande en
la nube; a cambio no gasta claves ni cuota y sirve de respaldo cuando
los gratis fallan.

### Clasificar modelos (Gratis / De paga / Inválido)

En Proveedores, **«Clasificar todos»** prueba los modelos uno por uno
y los clasifica con reglas: precio real del proveedor mayor que cero o
respuesta de «sin saldo» (402) manda **De paga** aunque responda;
404/410 manda **Inválido** (retirado, no se vuelve a usar); un fallo
temporal no cambia la clase. **«Revalidar clasificados»** repite la
prueba por si un gratis se volvió de paga o murió. Cada prueba muestra
su tiempo en segundos. Clasificar consume peticiones de tus claves:
con claves gratis, cuenta contra su cuota.

## Aviso honesto: respaldo de proyectos por defecto

Al arrancar verás en la terminal una línea `[MINATO Backup] Cloudflare
Gateway configurado hacia josuepm2007-dot/MINATO-PROJECT-BACKUPS@main`:
la pasarela de respaldo de proyectos viene configurada por defecto
hacia la infraestructura del autor. Si vas a guardar proyectos tuyos y
no quieres usar ese respaldo, configura antes tus propias variables
`MINATO_GITHUB_BACKUP_GATEWAY_URL` / `MINATO_GITHUB_BACKUP_REPO` (y
`MINATO_GITHUB_BACKUP_TOKEN` si usas tu propio repositorio) en tu
`.env`. Es una limitación conocida de la beta para quien lo instala
desde cero.

## Dónde guarda tus datos

Por defecto, los datos locales (credenciales cifradas, sesión,
configuración) viven en `~/.minato` en tu carpeta de usuario; puedes
cambiarlo con la variable `MINATO_DATA_DIR`. Los proyectos que generas
quedan en el workspace de MINATO. Haz copia de seguridad de esa carpeta
si te importa conservar claves y proyectos: si la borras, tendrás que
volver a pegar tus claves.

## Actualizar MINATO

```bash
git pull
npm ci
npm run dev
```

`git pull` trae la última versión publicada en `main` y `npm ci`
ajusta las dependencias si cambiaron. La versión sigue siendo la
5.2.0 (beta): los avances llegan como fases publicadas en `main`, sin
nueva etiqueta de versión por ahora.

## Verificar que tu copia está sana (opcional)

```bash
npm run verify
```

Corre lint, tipos, inventario de rutas, escaneo de secretos, la suite
completa de pruebas, el build y el presupuesto de bundle. Tarda
varios minutos. Si termina sin errores, tu copia pasa las mismas
comprobaciones que el CI del proyecto. No es necesario para usar
MINATO; sirve si algo raro pasa y quieres saber si tu copia está bien.

## Problemas comunes

- **`node: command not found` o versión menor que 20** — instala
  Node.js LTS desde <https://nodejs.org/>, cierra y abre la terminal,
  y comprueba `node --version`.
- **`npm ci` falla por red o registro** — revisa tu conexión y vuelve
  a intentarlo; `npm ci` necesita descargar paquetes. Si tu red usa
  proxy, configúralo en npm (`npm config set proxy ...`) según tu red.
- **`EADDRINUSE` / el puerto 3000 está ocupado** — ya hay algo
  escuchando ahí (¿otro MINATO abierto?). Cierra ese proceso o arranca
  con `MINATO_PORT=3001 npm run dev`.
- **La página no carga** — confirma que la terminal sigue corriendo
  `npm run dev` sin errores y que abres `http://127.0.0.1:3000` (no
  `https://`). Si cambiaste el puerto, usa ese puerto.
- **`HOST=... bloqueado por defecto`** — pusiste un `HOST` distinto de
  `127.0.0.1`. Por seguridad MINATO no se expone solo: quita el `HOST`
  o lee la sección siguiente antes de exponerlo.
- **Los agentes no responden / todo bloqueado** — casi siempre es el
  proveedor: sin clave, clave inválida, cuota gratis agotada o modelo
  retirado. Ve a Proveedores, prueba la conexión de cada uno, usa
  «Clasificar todos»/«Revalidar clasificados» y añade otro proveedor
  gratis o enciende Ollama como respaldo.
- **Un modelo que antes era gratis ahora pide pago** — los proveedores
  cambian precios y retiran modelos. «Revalidar clasificados» lo
  detecta y lo mueve a De paga/Inválido para que no se use en
  automático.
- **Ollama no aparece como listo** — comprueba que Ollama está
  instalado y corriendo y que descargaste un modelo
  (`ollama list`). MINATO solo lo sonda en `127.0.0.1:11434`; no lo
  instala ni descarga modelos por ti.
- **Respuestas muy lentas** — puede ser un modelo gratis saturado
  (los tiempos en segundos se ven en Proveedores) o un modelo local
  grande para tu RAM. Prueba otro proveedor o un modelo local más
  ligero como `qwen2.5-coder:3b`.
- **Perdí mis claves/proyectos** — revisa si borraste o moviste
  `~/.minato` (o tu `MINATO_DATA_DIR`). Sin copia de esa carpeta, las
  claves hay que volver a pegarlas.

## Si quieres entrar desde otra red

No lo hagas a la ligera: MINATO ejecuta agentes que escriben código y
archivos. La exposición externa está bloqueada por defecto y exige
activación explícita (`MINATO_ALLOW_EXTERNAL=true`) junto con un
secreto (`MINATO_API_TOKEN` de alcance limitado o
`MINATO_ADMIN_SECRET`); en despliegue externo configura siempre
`MINATO_ADMIN_SECRET`. Para uso personal, lo seguro es mantenerlo en
`127.0.0.1` y, si necesitas entrar desde tus otros dispositivos, usar
una red privada tuya (por ejemplo una VPN tipo Tailscale) en vez de
abrir el puerto a internet.

## Ayuda y límites honestos

- Es beta: puede haber errores, módulos a medias y cambios sin aviso.
  Si algo falla, el mensaje de error y el módulo **System
  Intelligence** (Doctor) suelen decir qué parte está mal.
- Los límites «gratis» dependen de cada proveedor, no de MINATO.
- La documentación completa está en el [README](../README.md) y en el
  [índice de documentación](README.md). La licencia es Apache-2.0
  ([`LICENSE`](../LICENSE)): puedes usarlo y modificarlo según esa
  licencia.
