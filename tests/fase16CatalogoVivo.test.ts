// Fase 16 · Catálogo vivo: parseo con fixtures (sin red), filtro api_key,
// trial marcado aparte, propuesta no activa nada, desaparecido fuera de
// automático y fallback a snapshot sin red.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildLiveCatalogView,
  LiveCatalogStore,
  parseMnfstCatalog,
  parseSurendranbCatalog,
  type LiveCatalogSnapshot,
} from '../server/liveCatalog.ts';

const MNFST = {
  lastUpdated: '2026-11-15',
  providers: [
    {
      name: 'Aion Labs',
      category: 'provider_api',
      url: 'https://www.aionlabs.ai/app/api-keys/',
      baseUrl: 'https://api.aionlabs.ai/v1',
      description:
        'Permanent free tier. API access requires verifying a payment card, which is never charged. 15 RPM.',
      models: [{ id: 'aion-labs/aion-2.0', rateLimit: '15 RPM, 20K TPD' }],
    },
    {
      name: 'Groq',
      category: 'inference_provider',
      url: 'https://console.groq.com/keys',
      baseUrl: 'https://api.groq.com/openai/v1',
      description: 'Permanent free tier.',
      models: [{ id: 'llama-3.1-8b-instant', rateLimit: '30 RPM' }],
    },
    { name: 'Sin Base', url: 'https://example.com', models: [] },
  ],
};

const SURENDRANB = {
  verified: '2026-12-28',
  providers: [
    {
      name: 'AIHubMix',
      url: 'https://aihubmix.com',
      free_type: 'Promo free (limited time)',
      notes: 'Promotional zero-cost endpoints without credit cards.',
      access_method: 'api_key',
      base_url: 'https://api.aihubmix.com/v1',
      card_required: false,
      status: 'active',
      models: [{ name: 'coding-glm-5-turbo-free' }],
    },
    {
      name: 'TrialCorp',
      free_type: 'Trial credits',
      notes: 'Credits valid for 30 days; pay-as-you-go billing enabled by default.',
      access_method: 'api_key',
      base_url: 'https://api.trialcorp.example/v1',
      card_required: true,
      status: 'active',
      models: [{ name: 'trial-model' }],
    },
    {
      name: 'CliTool',
      free_type: 'Rate-limited free',
      notes: 'CLI login only.',
      access_method: 'cli_login',
      base_url: 'https://api.clitool.example/v1',
      status: 'active',
      models: [{ name: 'cli-model' }],
    },
    {
      name: 'DeadCorp',
      free_type: 'Rate-limited free',
      notes: '',
      access_method: 'api_key',
      base_url: 'https://api.dead.example/v1',
      status: 'dead',
      models: [],
    },
  ],
};

function snapshot(proposals = [...parseMnfstCatalog(MNFST), ...parseSurendranbCatalog(SURENDRANB)]): LiveCatalogSnapshot {
  return {
    fetchedAt: '2026-12-28T00:00:00.000Z',
    attribution: ['mnfst (CC0)', 'surendranb (MIT)'],
    proposals,
    approved: [],
    dismissed: [],
  };
}

describe('Fase 16 · Catálogo vivo', () => {
  it('parsea mnfst: permanente, trampa de tarjeta visible y sin baseUrl fuera', () => {
    const parsed = parseMnfstCatalog(MNFST);
    expect(parsed.map((p) => p.name)).toEqual(['Aion Labs', 'Groq']);
    expect(parsed[0].freeKind).toBe('permanent');
    expect(parsed[0].warnings.join(' ')).toMatch(/tarjeta/);
    expect(parsed[0].limits).toContain('15 RPM');
  });

  it('parsea surendranb: solo api_key vivo, trial y promo marcados aparte', () => {
    const parsed = parseSurendranbCatalog(SURENDRANB);
    expect(parsed.map((p) => p.name)).toEqual(['AIHubMix', 'TrialCorp']);
    expect(parsed[0].freeKind).toBe('promo');
    expect(parsed[1].freeKind).toBe('trial');
    expect(parsed[1].warnings.join(' ')).toMatch(/tarjeta/);
    expect(parsed[1].warnings.join(' ')).toMatch(/Facturación automática/);
  });

  it('propone solo lo no configurado y permanente primero; nada se activa', () => {
    const view = buildLiveCatalogView(snapshot(), ['Groq', 'Gemini'], false);
    expect(view.proposals.map((p) => p.name)).toEqual([
      'Aion Labs',
      'TrialCorp',
      'AIHubMix',
    ]);
    expect(view.approvedActive).toEqual([]);
    expect(view.approvedGone).toEqual([]);
  });

  it('aprobado que desaparece del catálogo queda fuera de automático', () => {
    const snap = snapshot();
    snap.approved.push({
      id: 'mnfst:aion-labs',
      name: 'Aion Labs',
      baseUrl: 'https://api.aionlabs.ai/v1',
      approvedAt: '2026-12-28T00:00:00.000Z',
    });
    snap.proposals = snap.proposals.filter((p) => p.id !== 'mnfst:aion-labs');
    const view = buildLiveCatalogView(snap, [], false);
    expect(view.approvedGone).toEqual(['Aion Labs']);
    expect(view.proposals.map((p) => p.name)).not.toContain('Aion Labs');
  });

  it('descartado no vuelve a proponerse', () => {
    const snap = snapshot();
    snap.dismissed.push('surendranb:aihubmix');
    const view = buildLiveCatalogView(snap, [], false);
    expect(view.proposals.map((p) => p.name)).not.toContain('AIHubMix');
  });

  it('sin red usa la última copia (snapshot fallback) y lo dice', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-live-catalog-'));
    const file = path.join(dir, 'live-catalog.json');
    fs.writeFileSync(file, JSON.stringify(snapshot()));
    const store = new LiveCatalogStore(file, (async () => {
      throw new Error('sin red');
    }) as typeof fetch);
    const { snapshot: loaded, fromSnapshot } = await store.refresh();
    expect(fromSnapshot).toBe(true);
    expect(loaded.proposals.length).toBeGreaterThan(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('aprobar registra la propuesta sin crear clave ni activar nada', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-live-catalog-'));
    const file = path.join(dir, 'live-catalog.json');
    fs.writeFileSync(file, JSON.stringify(snapshot()));
    const store = new LiveCatalogStore(file, (async () => {
      throw new Error('sin red');
    }) as typeof fetch);
    const proposal = store.approve('mnfst:aion-labs');
    expect(proposal?.name).toBe('Aion Labs');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved.approved).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toMatch(/apiKey|secret/i);
    expect(store.goneApprovedNames()).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
