// Fase 61 · Doctor a la vista: botón propio «Doctor» en System
// Intelligence y resumen del semáforo visible al entrar, en un clic.
// Antes el Doctor vivía escondido tras «Multilenguaje y Arquitecto DB»
// y Josué no lo encontraba («boton doctor??», 2027-01-01).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

const si = () => read('src/components/SystemIntelligenceTab.tsx');
const panel = () => read('src/components/DoctorPanel.tsx');

describe('Fase 61 · Doctor a la vista', () => {
  it('System Intelligence tiene subvista y botón propio «Doctor»', () => {
    const src = si();
    expect(src).toContain("'doctor'");
    expect(src).toContain("setSubView('doctor')");
    // El botón se llama Doctor, no se esconde tras otro nombre.
    expect(src).toMatch(/<Stethoscope[^>]*\/>\s*Doctor/);
  });

  it('el resumen del semáforo se ve al entrar, sin buscar', () => {
    const src = si();
    expect(src).toContain('DoctorSummaryBar');
    // La barra va fuera de cualquier subvista: visible al entrar.
    const barAt = src.indexOf('<DoctorSummaryBar');
    const firstSubView = src.indexOf("{subView === 'logs'");
    expect(barAt).toBeGreaterThan(-1);
    expect(barAt).toBeLessThan(firstSubView);
  });

  it('la barra consulta el Doctor sola al montar, sin gastar cuota', () => {
    const src = panel();
    expect(src).toContain('export function DoctorSummaryBar');
    const bar = src.slice(src.indexOf('export function DoctorSummaryBar'));
    expect(bar).toContain('useEffect');
    expect(bar).toContain('fetchDoctorReport');
    expect(src).toContain('/api/intelligence/doctor');
    // Solo el semáforo determinista: nada de prueba real con cuota.
    expect(bar).not.toContain('real-probe');
    expect(bar).not.toContain('/api/providers/test');
  });

  it('la barra declara estados honestos: revisando, error y conteos', () => {
    const src = panel();
    const bar = src.slice(src.indexOf('export function DoctorSummaryBar'));
    expect(bar).toContain('Revisando');
    expect(bar).toContain('counts.ok');
    expect(bar).toContain('counts.warning');
    expect(bar).toContain('counts.error');
    expect(bar).toContain('Abrir Doctor');
  });

  it('el panel completo corre solo al abrir la vista Doctor', () => {
    const src = si();
    expect(src).toMatch(/subView === 'doctor'[\s\S]*?<DoctorPanel[^>]*autoRun/);
    const p = panel();
    expect(p).toContain('autoRun');
  });

  it('el Doctor ya no vive dentro de Multilenguaje', () => {
    const src = si();
    const diag = src.slice(src.indexOf("{subView === 'diagnostics'"));
    expect(diag).not.toContain('<DoctorPanel');
  });
});

import os from 'node:os';
import { IntelligenceLogCenter } from '../server/intelligenceLogs.ts';

describe('Fase 61 · Limpiar registros viejos', () => {
  const NOW = Date.parse('2027-01-01T12:00:00.000Z');
  const day = 24 * 60 * 60 * 1000;

  function seeded() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase61-'));
    const center = new IntelligenceLogCenter(dir);
    const mk = (msg: string, ownerUid = 'local') =>
      center.recordIncident({
        agentName: 'QA',
        operation: 'test',
        componentOrFile: 'x.ts',
        errorType: 'E',
        originalTechnicalMessage: msg,
        ownerUid,
      });
    const hoy = mk('de hoy');
    const reciente = mk('de ayer');
    const viejo = mk('viejo de hace 30 dias');
    const viejoAjeno = mk('viejo de otro dueño', 'otro-uid');
    // Envejecer vía updateIncident no toca timestamp; se reescribe el
    // archivo y se recarga, como haría el paso real del tiempo.
    const file = path.join(dir, 'intelligence-logs.json');
    const records = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const r of records) {
      if (r.id === reciente.id) r.lastSeenAt = new Date(NOW - day).toISOString();
      if (r.id === viejo.id || r.id === viejoAjeno.id)
        r.lastSeenAt = new Date(NOW - 30 * day).toISOString();
      if (r.id === hoy.id) r.lastSeenAt = new Date(NOW).toISOString();
    }
    fs.writeFileSync(file, JSON.stringify(records));
    return { dir, center: new IntelligenceLogCenter(dir), hoy, reciente, viejo, viejoAjeno };
  }

  it('preview cuenta exacto solo viejos del dueño y declara criterio', () => {
    const { center } = seeded();
    const preview = center.oldIncidentsPreview('local', NOW);
    expect(preview.oldCount).toBe(1);
    expect(preview.total).toBe(3);
    expect(preview.kept).toBe(2);
    expect(preview.criterion).toContain('7 días');
  });

  it('limpiar respalda antes, borra solo viejos y no toca hoy/recientes ni ajenos', () => {
    const { dir, center, hoy, reciente, viejo, viejoAjeno } = seeded();
    const result = center.clearOldIncidents('local', NOW);
    expect(result.deleted).toBe(1);
    expect(result.backupFile).toBeTruthy();
    const backup = JSON.parse(
      fs.readFileSync(path.join(dir, 'backups', result.backupFile!), 'utf8')
    );
    expect(backup.records.map((r: { id: string }) => r.id)).toEqual([viejo.id]);
    const left = center.listIncidents({ ownerUid: '*', limit: 500 }).map((r) => r.id);
    expect(left).toContain(hoy.id);
    expect(left).toContain(reciente.id);
    expect(left).toContain(viejoAjeno.id);
    expect(left).not.toContain(viejo.id);
  });

  it('sin viejos no borra ni respalda', () => {
    const { center } = seeded();
    center.clearOldIncidents('local', NOW);
    const again = center.clearOldIncidents('local', NOW);
    expect(again.deleted).toBe(0);
    expect(again.backupFile).toBeNull();
  });

  it('rutas exigen confirmación y la UI muestra conteo, criterio y filtros', () => {
    const routes = read('server/routes/intelligence.ts');
    expect(routes).toContain("'/logs/clear-preview'");
    expect(routes).toContain("'/logs/clear-old'");
    expect(routes).toContain('confirm !== true');
    const src = si();
    expect(src).toContain('Limpiar registros viejos');
    expect(src).toContain('Sin filtros activos');
    expect(src).toContain('filtro(s) activo(s)');
  });
});
