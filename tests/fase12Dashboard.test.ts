import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_TASK_STATUSES,
  DASHBOARD_WINDOWS,
  countActiveTasks,
  requiresPaidModeConfirmation,
  selectDashboardTeam,
  summarizeRunSuccess,
} from '../src/components/dashboard/dashboardMetrics.ts';

const dashboardSource = fs.readFileSync(
  path.join(process.cwd(), 'src/components/DashboardTab.tsx'),
  'utf8'
);
const appSource = fs.readFileSync(
  path.join(process.cwd(), 'src/App.tsx'),
  'utf8'
);

describe('Fase 12 · Dashboard honesto', () => {
  it('tareas activas usa la misma definición que Centro de tareas', () => {
    expect([...ACTIVE_TASK_STATUSES]).toEqual([
      'running',
      'queued',
      'pending',
      'planned',
    ]);
    const tasks = [
      { status: 'running' },
      { status: 'queued' },
      { status: 'pending' },
      { status: 'planned' },
      { status: 'paused' },
      { status: 'completed' },
      { status: 'failed' },
      { status: 'cancelled' },
    ];
    expect(countActiveTasks(tasks)).toBe(4);
    expect(countActiveTasks([])).toBe(0);
  });

  it('éxito de runs: porcentaje y texto cuentan lo mismo', () => {
    // Caso del hallazgo: antes 89% con texto 8/10.
    const summary = summarizeRunSuccess({
      completedRuns: 8,
      failedRuns: 1,
      cancelledRuns: 1,
    });
    expect(summary.pct).toBe(89);
    expect(summary.finished).toBe(9);
    expect(summary.label).toContain('8/9 finalizadas ok');
    expect(summary.label).toContain('1 cancelada(s) aparte');
    expect(summary.label).not.toContain('8/10');
  });

  it('éxito de runs sin finalizadas no inventa porcentaje', () => {
    const summary = summarizeRunSuccess({
      completedRuns: 0,
      failedRuns: 0,
      cancelledRuns: 2,
    });
    expect(summary.pct).toBeNull();
    expect(summary.label).toContain('0/0 finalizadas ok');
  });

  it('equipo mostrado solo incluye agentes habilitados', () => {
    const agents = [
      { id: 'a', enabled: false },
      { id: 'b', enabled: true },
      { id: 'c', enabled: false },
      { id: 'd', enabled: true },
    ];
    expect(selectDashboardTeam(agents).map((a) => a.id)).toEqual(['b', 'd']);
    expect(selectDashboardTeam(agents, 1).map((a) => a.id)).toEqual(['b']);
  });

  it('permitir pago exige confirmación; volver a gratuito no', () => {
    expect(requiresPaidModeConfirmation(true, false)).toBe(true);
    expect(requiresPaidModeConfirmation(false, true)).toBe(false);
    expect(requiresPaidModeConfirmation(true, true)).toBe(false);
    expect(requiresPaidModeConfirmation(false, false)).toBe(false);
    expect(dashboardSource).toContain('window.confirm');
    expect(dashboardSource).toContain('modelos de pago');
  });

  it('refresco al volver a la pestaña, con hora y errores visibles', () => {
    expect(appSource).toContain("isActive={activeTab === 'dashboard'}");
    expect(dashboardSource).toContain('if (isActive) void refreshDashboard()');
    expect(dashboardSource).toContain('Actualizado a las');
    expect(dashboardSource).toContain('sourceErrors.usage');
    expect(dashboardSource).toContain('sourceErrors.engineering');
    expect(dashboardSource).toContain('sourceErrors.quota');
    // Ya no se traga los fallos en silencio.
    expect(dashboardSource).not.toContain('.catch(() => {})');
    expect(dashboardSource).not.toContain('Observabilidad en Tiempo Real');
  });

  it('KPI clicables con definición y ventana escritas', () => {
    for (const tab of [
      'providers',
      'agents',
      'tasks',
      'documents',
      'media',
      'repos',
    ]) {
      expect(dashboardSource).toContain(`tab: '${tab}'`);
    }
    expect(dashboardSource).toContain('onClick={() => onNavigate(card.tab)}');
    expect(dashboardSource).toContain('Proveedores utilizables');
    expect(dashboardSource).toContain('no prueba conexión ni cuota');
    expect(DASHBOARD_WINDOWS.usageCalls).toBe(600);
    expect(DASHBOARD_WINDOWS.documentsRetainedMax).toBe(180);
    expect(DASHBOARD_WINDOWS.mediaRetainedMax).toBe(150);
    expect(DASHBOARD_WINDOWS.reposRetainedMax).toBe(60);
  });

  it('textos sin cifras falsas de marketing', () => {
    expect(dashboardSource).not.toContain('4, 8 o más IAs');
    expect(dashboardSource).not.toContain('24 categorías de skills');
    expect(dashboardSource).toContain('1–5 agentes en lo normal');
    expect(dashboardSource).toContain('engOverview.workflows.catalogCount');
  });
});
