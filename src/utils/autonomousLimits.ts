// Fase 26: topes y horario únicos de Autonomous Control.
// El servidor usa los mismos números (tests/fase26AutonomousControl.test.ts
// fija la paridad); la pantalla muestra N/tope con estos valores.
export const AUTONOMOUS_QUEUE_MAX = 50;
export const AUTONOMOUS_ROUNDS_MAX = 100;
export const AUTONOMOUS_TASKS_MAX = 300;
export const AUTONOMOUS_ACTIVITY_MAX = 300;
export const AUTONOMOUS_AUDIT_MAX = 400;

/**
 * ¿La hora local (minutos desde medianoche) cae en la ventana permitida?
 * Ventana que cruza medianoche (22:00–06:00) también vale. Inicio == fin
 * significa todo el día.
 */
export function isWithinAllowedWindow(
  minutesOfDay: number,
  startMinutes: number,
  endMinutes: number
): boolean {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  const start = ((startMinutes % 1440) + 1440) % 1440;
  const end = ((endMinutes % 1440) + 1440) % 1440;
  if (start === end) return true;
  if (start < end) return m >= start && m < end;
  return m >= start || m < end;
}

export function formatMinutesOfDay(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
