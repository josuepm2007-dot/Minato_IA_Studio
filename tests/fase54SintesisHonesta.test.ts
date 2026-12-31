import { describe, expect, it } from 'vitest';
import { sanitizeSynthesis } from '../server/orchestrator/minimalScopeGuards.ts';
import { buildHonestSynthesisHeader } from '../server/orchestrator/sharedRunPlan.ts';

describe('Fase 54 · síntesis que no miente', () => {
  it('agente en error va primero aunque no haya escrituras bloqueadas', () => {
    const h = buildHonestSynthesisHeader({
      blockedWrites: [],
      validation: { ran: true, ok: true },
      certified: true,
      verifiedFacts: ['Archivos escritos en workspace: src/App.tsx'],
      agentClaims: ['El agente dice que todo funciona'],
      failedAgents: ['Backend Developer: estado error — proveedor caído'],
    });
    expect(h.startsWith('⛔ ENTREGA BLOQUEADA')).toBe(true);
    expect(h).not.toContain('✅ Entrega verificada');
    expect(h.indexOf('Problemas')).toBeLessThan(h.indexOf('Hechos verificados'));
    expect(h.indexOf('Hechos verificados')).toBeLessThan(
      h.indexOf('Afirmaciones de agentes')
    );
  });

  it('veredicto BLOCKED y barrera de calidad bloquean el relato', () => {
    const h = buildHonestSynthesisHeader({
      blockedWrites: [],
      certified: false,
      verifiedFacts: [],
      agentClaims: [],
      certificationVerdict: 'BLOCKED',
      qualityGateReasons: ['Hallazgo crítico sin re-auditar.'],
    });
    expect(h).toContain('⛔ ENTREGA BLOQUEADA');
    expect(h).toContain('Veredicto de certificación: BLOCKED');
    expect(h).toContain('Barrera de calidad: Hallazgo crítico sin re-auditar.');
  });

  it('sin problemas, certificado sigue diciendo verificado', () => {
    const h = buildHonestSynthesisHeader({
      blockedWrites: [],
      validation: { ran: true, ok: true },
      certified: true,
      verifiedFacts: ['Archivos escritos en workspace: src/App.tsx'],
      agentClaims: [],
      failedAgents: [],
      certificationVerdict: 'CERTIFIED',
      qualityGateReasons: [],
    });
    expect(h).toContain('✅ Entrega verificada');
  });

  it('sanitize retira éxito narrado con entrega bloqueada y conserva lo honesto', () => {
    const r = sanitizeSynthesis({
      text: [
        '✅ Todo completado correctamente.',
        'El proyecto quedó listo y funciona correctamente.',
        'Resuelto: src/App.tsx.',
        'Backend quedó bloqueado por propiedad; no se escribió.',
        'Se escribió src/App.tsx.',
      ].join('\n'),
      writtenFiles: ['src/App.tsx'],
      deliveryBlocked: true,
    });
    expect(r.text).not.toContain('Todo completado');
    expect(r.text).not.toContain('funciona correctamente');
    expect(r.text).not.toContain('Resuelto');
    expect(r.text).toContain('quedó bloqueado');
    expect(r.removed.join(' ')).toContain('éxito con entrega bloqueada');
  });

  it('sin bloqueo, el éxito narrado no se toca', () => {
    const r = sanitizeSynthesis({
      text: '✅ Todo completado correctamente.',
      writtenFiles: [],
      deliveryBlocked: false,
    });
    expect(r.text).toContain('Todo completado correctamente');
    expect(r.removed).toHaveLength(0);
  });
});
