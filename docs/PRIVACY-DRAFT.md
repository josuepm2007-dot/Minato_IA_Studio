# Privacidad — BORRADOR sin publicar

> **BORRADOR preparado el 2026-12-27 a partir de lo que el código hace
> hoy. No es una política publicada ni asesoría legal.** Antes de
> publicarlo, Josué debe revisar cada afirmación contra su despliegue
> real (auto-hospedado o hospedado), decidir responsable y contacto, y
> adaptarlo a la normativa que le aplique. No inventa contactos ni
> compromisos.

## Modelo de uso que describe este borrador

MINATO Beta es software auto-hospedado: cada persona corre su propia
instancia, por defecto solo en su máquina (`127.0.0.1`). Quien publica
el código no opera un servicio para terceros ni recibe datos de las
instancias de otros, salvo que decida hospedar una instancia propia
para terceros, caso que este borrador **no** cubre y que exigiría una
política distinta.

## Qué datos trata la instancia local

- **Datos locales del servidor:** proyectos, conversaciones, memoria,
  historial de ejecución y respaldos se guardan en el directorio de
  datos local (`MINATO_DATA_DIR` o, por defecto,
  `~/.minato/minato-studio-3`). No se envían a ningún servidor del
  proyecto por el hecho de usar la app.
- **Datos en el navegador:** preferencias de interfaz y colas de
  sincronización en `localStorage`. Las claves de proveedores que el
  usuario guarda desde la interfaz se conservan en el navegador; a
  Firestore solo viajan nombre y modelo, sin claves, según el propio
  texto de la interfaz.
- **Credenciales y bóveda:** las claves de proveedores configuradas en
  el servidor se almacenan cifradas (AES-256-GCM) en la bóveda local y
  se redactan en registros, recibos y exportaciones. El escaneo de
  secretos del repo (`npm run security:secrets`) verifica que el
  código publicado no contiene secretos reales.
- **Firebase del propio usuario:** si se configura inicio de sesión con
  Google y sincronización, la autenticación y los datos sincronizados
  viven en el proyecto Firebase de quien opera la instancia, aislados
  por usuario con reglas de denegación por defecto. La configuración
  de cliente de Firebase es pública por diseño; la protección real son
  las reglas de Firestore.
- **Proveedores de IA:** los prompts y el contexto que el usuario envía
  a un proveedor (Gemini, OpenAI, etc.) o a un modelo local se rigen
  por las condiciones de ese proveedor y por la clave que el usuario
  haya configurado. MINATO no intermedia esos datos hacia ningún
  tercero adicional.
- **Gateway de respaldo opcional:** si el usuario configura el gateway
  de respaldo a GitHub (Cloudflare Worker propio), los respaldos viajan
  a su repositorio de respaldos con autenticación verificada y
  confinamiento por namespace. Sin esa configuración, no se usa.
- **Telemetría:** el código no incluye analítica de terceros
  (sin PostHog/Sentry/Google Analytics en la app); la «telemetría» que
  menciona la interfaz es observabilidad local de proveedores y
  ejecuciones, dentro de la propia instancia.

## Qué debe revisar Josué antes de publicar algo así

1. Confirmar el modelo: auto-hospedado sin servicio para terceros, o
   hospedado (entonces hacen falta responsable, finalidad, plazos,
   derechos de los usuarios y canal de contacto reales).
2. Revisar que cada afirmación sigue siendo cierta en el código que se
   publique (datos locales, claves en navegador, bóveda, gateway).
3. Decidir canal de soporte y de reporte de seguridad (issues de
   GitHub u otro) y escribirlo aquí sin inventar correos.
4. Si se ofrece una instancia pública, revisar costes y abuso de
   claves comunitarias, secretos compartidos de Cloud Run y borrado de
   cuentas/datos antes de abrirla.
5. Valorar asesoría legal si hay usuarios terceros o datos personales
   tratados por cuenta propia.
