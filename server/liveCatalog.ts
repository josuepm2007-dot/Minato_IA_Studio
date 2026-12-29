// Fase 16 · Catálogo vivo de proveedores gratuitos.
//
// Fuentes públicas (solo lectura GET, sin claves ni código saliente):
//   - mnfst/awesome-free-llm-apis (CC0): niveles gratuitos permanentes.
//   - surendranb/free-inference (MIT): complemento, solo APIs con clave.
// Regla de Josué: el catálogo PROPONE, nunca activa. Aprobar crea el
// proveedor deshabilitado y sin clave; la clave entra por la bóveda
// existente, la prueba mínima es la de Proveedores y el modelo entra a la
// clasificación viva de la Fase 14.9 como probatorio. Si un proveedor
// aprobado desaparece del catálogo o deja de ser gratuito, se marca fuera
// de automático sin borrar su clave ni su historial.
import fs from 'node:fs';
import path from 'node:path';

export const LIVE_CATALOG_SOURCES = [
  {
    id: 'mnfst',
    label: 'mnfst/awesome-free-llm-apis (CC0)',
    url: 'https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/data.json',
  },
  {
    id: 'surendranb',
    label: 'surendranb/free-inference (MIT)',
    url: 'https://raw.githubusercontent.com/surendranb/free-inference/main/data/providers.json',
  },
] as const;

export type LiveCatalogFreeKind = 'permanent' | 'rate_limited' | 'trial' | 'promo';

export interface LiveCatalogProposal {
  id: string;
  name: string;
  source: string;
  baseUrl: string;
  signupUrl: string;
  models: string[];
  freeKind: LiveCatalogFreeKind;
  /** Trampas visibles: tarjeta, teléfono, entrena con prompts, etc. */
  warnings: string[];
  notes: string;
  limits: string;
}

export interface LiveCatalogSnapshot {
  fetchedAt: string;
  attribution: string[];
  proposals: LiveCatalogProposal[];
  approved: Array<{ id: string; name: string; baseUrl: string; approvedAt: string }>;
  dismissed: string[];
}

const WARNING_PATTERNS: Array<[RegExp, string]> = [
  [/payment card|credit card|card required|verifying a .*card/i, 'Pide verificar tarjeta (aunque no cobre)'],
  [/phone|identity verification|verify your identity/i, 'Pide verificación de teléfono o identidad'],
  [/train(s|ing)? on (your )?(prompts|data)|used to train/i, 'Puede entrenar con tus prompts'],
  [/prototyping only|non-commercial|not for production/i, 'Solo prototipos / no comercial'],
  [/trial|credits? (expire|valid)|limited time|promo/i, 'Gratuito temporal: prueba o promo que vence'],
  [/pay-as-you-go|billing (is )?enabled|auto-?charge/i, 'Facturación automática tras agotar lo gratis'],
];

export function liveCatalogWarnings(text: string, extra: string[] = []): string[] {
  const found = [...extra];
  for (const [pattern, label] of WARNING_PATTERNS) {
    if (pattern.test(text) && !found.includes(label)) found.push(label);
  }
  return found;
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

type Rec = Record<string, unknown>;
function asRec(value: unknown): Rec {
  return value && typeof value === 'object' ? (value as Rec) : {};
}
function asList(value: unknown): Rec[] {
  return Array.isArray(value) ? value.map(asRec) : [];
}

function httpsUrl(value: unknown): string {
  const url = String(value || '').trim();
  return url.startsWith('https://') ? url : '';
}

/** mnfst: solo niveles permanentes; todos son API con clave. */
export function parseMnfstCatalog(data: unknown): LiveCatalogProposal[] {
  const providers = asList(asRec(data).providers);
  const out: LiveCatalogProposal[] = [];
  for (const p of providers) {
    const name = String(p.name || '').trim();
    const baseUrl = httpsUrl(p.baseUrl);
    if (!name || !baseUrl) continue;
    const models = asList(p.models)
      .map((m) => String(m.id || m.name || '').trim())
      .filter(Boolean)
      .slice(0, 12);
    const limits = asList(p.models)
      .map((m) => String(m.rateLimit || '').trim())
      .find(Boolean) || '';
    out.push({
      id: `mnfst:${slug(name)}`,
      name,
      source: 'mnfst',
      baseUrl,
      signupUrl: httpsUrl(p.url),
      models,
      freeKind: 'permanent',
      warnings: liveCatalogWarnings(String(p.description || '')),
      notes: String(p.description || '').slice(0, 400),
      limits,
    });
  }
  return out;
}

/** surendranb: solo access_method=api_key con base_url https y no muerto. */
export function parseSurendranbCatalog(data: unknown): LiveCatalogProposal[] {
  const providers = asList(asRec(data).providers);
  const out: LiveCatalogProposal[] = [];
  for (const p of providers) {
    const name = String(p.name || '').trim();
    const baseUrl = httpsUrl(p.base_url);
    if (!name || !baseUrl) continue;
    if (String(p.access_method || '') !== 'api_key') continue;
    if (p.dead === true || String(p.status || '') === 'dead') continue;
    const freeType = String(p.free_type || '');
    const freeKind: LiveCatalogFreeKind = /promo/i.test(freeType)
      ? 'promo'
      : /trial/i.test(freeType)
        ? 'trial'
        : 'rate_limited';
    const models = asList(p.models)
      .map((m) => String(m.name || m.id || '').trim())
      .filter(Boolean)
      .slice(0, 12);
    const extra = p.card_required === true ? ['Pide verificar tarjeta (aunque no cobre)'] : [];
    out.push({
      id: `surendranb:${slug(name)}`,
      name,
      source: 'surendranb',
      baseUrl,
      signupUrl: httpsUrl(p.docs_url) || httpsUrl(p.url),
      models,
      freeKind,
      warnings: liveCatalogWarnings(`${freeType} ${String(p.notes || '')}`, extra),
      notes: String(p.notes || '').slice(0, 400),
      limits: '',
    });
  }
  return out;
}

export interface LiveCatalogView {
  fetchedAt: string;
  attribution: string[];
  fromSnapshot: boolean;
  /** Propuestas nuevas: no configuradas, no aprobadas, no descartadas. */
  proposals: LiveCatalogProposal[];
  /** Aprobados que siguen en el catálogo. */
  approvedActive: string[];
  /** Aprobados que desaparecieron o dejaron de ser gratuitos: fuera de automático. */
  approvedGone: string[];
}

/**
 * Vista pura: propone solo lo no configurado; nada se activa aquí.
 * `configuredNames` = proveedores ya presentes en MINATO (presets o propios).
 */
export function buildLiveCatalogView(
  snapshot: LiveCatalogSnapshot,
  configuredNames: string[],
  fromSnapshot: boolean
): LiveCatalogView {
  const configured = new Set(configuredNames.map((n) => slug(n)));
  const approvedIds = new Set(snapshot.approved.map((a) => a.id));
  const dismissed = new Set(snapshot.dismissed);
  const inCatalog = new Set(snapshot.proposals.map((p) => p.id));
  const proposals = snapshot.proposals.filter(
    (p) =>
      !configured.has(slug(p.name)) && !approvedIds.has(p.id) && !dismissed.has(p.id)
  );
  // Permanente primero; trial/promo al final y marcados aparte en la UI.
  const rank: Record<LiveCatalogFreeKind, number> = {
    permanent: 0,
    rate_limited: 1,
    trial: 2,
    promo: 3,
  };
  proposals.sort((a, b) => rank[a.freeKind] - rank[b.freeKind] || a.name.localeCompare(b.name));
  return {
    fetchedAt: snapshot.fetchedAt,
    attribution: snapshot.attribution,
    fromSnapshot,
    proposals,
    approvedActive: snapshot.approved.filter((a) => inCatalog.has(a.id)).map((a) => a.name),
    approvedGone: snapshot.approved.filter((a) => !inCatalog.has(a.id)).map((a) => a.name),
  };
}

export class LiveCatalogStore {
  private snapshot: LiveCatalogSnapshot | null = null;

  constructor(
    private readonly filePath: string,
    private readonly fetchFn: typeof fetch = fetch
  ) {}

  private load(): LiveCatalogSnapshot | null {
    if (this.snapshot) return this.snapshot;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.proposals)) {
        this.snapshot = {
          fetchedAt: String(parsed.fetchedAt || ''),
          attribution: Array.isArray(parsed.attribution) ? parsed.attribution : [],
          proposals: parsed.proposals,
          approved: Array.isArray(parsed.approved) ? parsed.approved : [],
          dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed : [],
        };
        return this.snapshot;
      }
    } catch {
      /* sin snapshot todavía */
    }
    return null;
  }

  private save(): void {
    if (!this.snapshot) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.snapshot, null, 2));
  }

  /** Refresca desde las fuentes; si la red falla, usa la última copia. */
  async refresh(): Promise<{ snapshot: LiveCatalogSnapshot; fromSnapshot: boolean }> {
    const previous = this.load();
    const proposals: LiveCatalogProposal[] = [];
    let anyOk = false;
    for (const source of LIVE_CATALOG_SOURCES) {
      try {
        const res = await this.fetchFn(source.url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) continue;
        const data = await res.json();
        proposals.push(
          ...(source.id === 'mnfst' ? parseMnfstCatalog(data) : parseSurendranbCatalog(data))
        );
        anyOk = true;
      } catch {
        /* fuente caída: se sigue con la otra o con el snapshot */
      }
    }
    if (!anyOk) {
      if (previous) return { snapshot: previous, fromSnapshot: true };
      const empty: LiveCatalogSnapshot = {
        fetchedAt: '',
        attribution: LIVE_CATALOG_SOURCES.map((s) => s.label),
        proposals: [],
        approved: [],
        dismissed: [],
      };
      return { snapshot: empty, fromSnapshot: true };
    }
    // Dedupe por nombre: mnfst (permanente) gana sobre el complemento.
    const byName = new Map<string, LiveCatalogProposal>();
    for (const p of proposals) {
      const key = slug(p.name);
      if (!byName.has(key)) byName.set(key, p);
    }
    this.snapshot = {
      fetchedAt: new Date().toISOString(),
      attribution: LIVE_CATALOG_SOURCES.map((s) => s.label),
      proposals: [...byName.values()],
      approved: previous?.approved ?? [],
      dismissed: previous?.dismissed ?? [],
    };
    this.save();
    return { snapshot: this.snapshot, fromSnapshot: false };
  }

  async view(configuredNames: string[], forceRefresh = false): Promise<LiveCatalogView> {
    const cached = this.load();
    if (cached && !forceRefresh) return buildLiveCatalogView(cached, configuredNames, true);
    const { snapshot, fromSnapshot } = await this.refresh();
    return buildLiveCatalogView(snapshot, configuredNames, fromSnapshot);
  }

  /** Aprueba una propuesta: la registra; NO crea clave ni activa nada. */
  approve(id: string): LiveCatalogProposal | null {
    const snapshot = this.load();
    const proposal = snapshot?.proposals.find((p) => p.id === id);
    if (!snapshot || !proposal) return null;
    if (!snapshot.approved.some((a) => a.id === id)) {
      snapshot.approved.push({
        id: proposal.id,
        name: proposal.name,
        baseUrl: proposal.baseUrl,
        approvedAt: new Date().toISOString(),
      });
      this.save();
    }
    return proposal;
  }

  dismiss(id: string): boolean {
    const snapshot = this.load();
    if (!snapshot) return false;
    if (!snapshot.dismissed.includes(id)) {
      snapshot.dismissed.push(id);
      this.save();
    }
    return true;
  }

  /** Nombres aprobados que ya no están en el catálogo: fuera de automático. */
  goneApprovedNames(): string[] {
    const snapshot = this.load();
    if (!snapshot) return [];
    const inCatalog = new Set(snapshot.proposals.map((p) => p.id));
    return snapshot.approved.filter((a) => !inCatalog.has(a.id)).map((a) => a.name);
  }
}

export function liveCatalogFilePath(): string {
  const dataDir = process.env.MINATO_DATA_DIR?.trim();
  const base = dataDir ? path.resolve(dataDir) : path.join(process.cwd(), '.minato-data');
  return path.join(base, 'live-catalog.json');
}
