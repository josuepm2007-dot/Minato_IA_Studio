/**
 * Fase 29 · Notificaciones del navegador: solo si Josué las activó en
 * Configuración, el navegador dio permiso y la pestaña está oculta
 * (si la está mirando, no hace falta avisarle). Nunca pide permiso sola:
 * el permiso se pide desde el interruptor en Configuración.
 */
import { shouldNotify } from '../../shared/studioSettings';

export function notifyIfEnabled(
  enabled: boolean | undefined,
  title: string,
  body: string
): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (
    !shouldNotify({ enabled, permission: Notification.permission, documentHidden: hidden })
  ) {
    return false;
  }
  try {
    new Notification(title, { body });
    return true;
  } catch {
    return false;
  }
}

export async function requestNotificationPermission(): Promise<string> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function notificationPermission(): string {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}
