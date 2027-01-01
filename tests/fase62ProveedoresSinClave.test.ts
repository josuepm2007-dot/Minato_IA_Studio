// Fase 62 · Proveedores sin clave no son un problema.
// El Doctor separaba mal: un proveedor al que Josué nunca le puso clave
// salía listado como «problema de configuración» (11 de 30 en su laptop).
// Sin clave puesta = estado neutro, no aviso. Con clave pero mal = aviso.
import { describe, expect, it } from 'vitest';
import { buildDoctorReport, type DoctorInput } from '../shared/doctorExecution.ts';

const NOW = '2027-01-01T19:00:00.000Z';

function base(providers: DoctorInput['providers']): DoctorInput {
  return {
    generatedAt: NOW,
    providers,
    availableProviders: (providers ?? []).filter((p) => p.configured).map((p) => p.name),
    vault: { zkApplicable: false, operational: true, backupKeysCount: 0 },
    preview: { state: 'running', port: 43123 },
  };
}

const sinClave = (name: string) => ({
  name,
  model: 'modelo-x',
  enabled: true,
  configured: false,
  hasKey: false,
  credentialState: 'no_credentials',
  configurationIssue: 'Sin API Key configurada para este proveedor remoto.',
  backupKeysCount: 0,
});

describe('Fase 62 · sin clave = neutro, con clave mal = aviso', () => {
  it('11 configurados + 19 sin clave: ok, sin listar sin-clave como problema', () => {
    const providers = [
      ...Array.from({ length: 11 }, (_, i) => ({
        name: `ConClave${i}`,
        model: 'm',
        enabled: true,
        configured: true,
        hasKey: true,
        credentialState: 'active',
        pricingClass: 'gratis' as const,
      })),
      ...Array.from({ length: 19 }, (_, i) => sinClave(`SinClave${i}`)),
    ];
    const report = buildDoctorReport(base(providers));
    const check = report.checks.find((c) => c.id === 'providers.configured');
    expect(check?.status).toBe('ok');
    expect(check?.detail).toContain('11 de 30');
    expect(check?.detail).toContain('19 sin clave');
    expect(check?.detail).not.toContain('Con problema de configuración');
    expect(check?.detail).not.toContain('SinClave0');
  });

  it('con clave pero mal configurado: aviso de verdad y lo nombra', () => {
    const report = buildDoctorReport(
      base([
        {
          name: 'Groq',
          model: 'm',
          enabled: true,
          configured: true,
          hasKey: true,
          credentialState: 'active',
          pricingClass: 'gratis',
        },
        {
          name: 'Roto',
          model: 'm',
          enabled: true,
          configured: false,
          hasKey: true,
          credentialState: 'invalid',
          configurationIssue: 'Error de descifrado AES-GCM: la API Key está cifrada.',
        },
        sinClave('NuncaUsado'),
      ])
    );
    const check = report.checks.find((c) => c.id === 'providers.configured');
    expect(check?.status).toBe('warning');
    expect(check?.detail).toContain('Roto');
    expect(check?.detail).not.toContain('NuncaUsado');
  });

  it('sin clave y desconocido no ensucia la clasificación', () => {
    const report = buildDoctorReport(
      base([
        {
          name: 'Groq',
          model: 'm',
          enabled: true,
          configured: true,
          hasKey: true,
          credentialState: 'active',
          pricingClass: 'gratis',
        },
        { ...sinClave('DesconocidoSinClave'), pricingClass: undefined },
      ])
    );
    const check = report.checks.find((c) => c.id === 'providers.classification');
    expect(check?.status).toBe('ok');
    expect(check?.detail).toContain('0 desconocido');
  });

  it('todos sin clave sigue siendo error: nadie a quién llamar', () => {
    const report = buildDoctorReport(base([sinClave('A'), sinClave('B')]));
    const check = report.checks.find((c) => c.id === 'providers.configured');
    expect(check?.status).toBe('error');
  });
});
