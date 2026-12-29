// Fase 19.8 (añadido) — Señal de precio real del proveedor.
// Si alguien tiene saldo, un modelo de paga responde OK y la prueba
// sola lo marcaría Gratis. Algunos proveedores exponen el precio en
// su API de modelos (OpenRouter: data[].pricing con prompt/completion
// por token, ":free" = 0; Pollinations: paid_only). Precio conocido
// >0 manda De paga aunque responda; precio 0 confirma Gratis cuando
// responde él mismo. Sin datos de precio no se inventa nada: manda la
// prueba (402→Paga, OK→Gratis), con esa limitación declarada.
//
// Fase 19.9 — El precio no se hereda ni se cree a cualquiera:
// - Dentro de `pricing` solo cuentan prompt/completion/input/output;
//   otros subcampos numéricos (request, image, web_search, descuentos)
//   no son precio por token y no marcan De paga.
// - La señal solo se confía en proveedores que cobran de saldo
//   (OpenRouter, Pollinations). En tiers gratis con precio de lista
//   (Groq y similares) se ignora y manda la prueba: un modelo gratis
//   de Groq no es De paga porque OpenRouter cobre por el mismo id.

export type ModelPriceSignal = 'gratis' | 'paga';

function numericValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * ¿Este proveedor cobra de saldo y su precio expuesto es de fiar?
 * Solo OpenRouter (pricing por token contra créditos) y Pollinations
 * (paid_only). Se decide por el host del endpoint; el nombre es
 * respaldo si la URL no se puede leer. En el resto la señal se ignora
 * y manda la prueba (402→Paga, OK→Gratis).
 */
export function trustsModelPriceSignal(name: string, url: string): boolean {
  let host = '';
  try {
    host = new URL(String(url || '')).hostname.toLowerCase();
  } catch {
    host = '';
  }
  if (host === 'openrouter.ai' || host.endsWith('.openrouter.ai')) return true;
  if (host === 'pollinations.ai' || host.endsWith('.pollinations.ai')) return true;
  if (host) return false; // host conocido y no es de saldo: no confiar
  const normalized = String(name || '').toLowerCase();
  return normalized.includes('openrouter') || normalized.includes('pollinations');
}

/**
 * Extrae la señal de precio de una entrada de la API de modelos.
 * Devuelve null si el proveedor no expone precio utilizable.
 * Precios negativos (OpenRouter usa -1 para precio variable) cuentan
 * como desconocido, nunca como gratis.
 */
export function extractModelPriceSignal(entry: unknown): ModelPriceSignal | null {
  if (!entry || typeof entry !== 'object') return null;
  const record = entry as Record<string, unknown>;

  if (record.paid_only === true) return 'paga';

  const values: number[] = [];
  const pricing = record.pricing;
  if (pricing && typeof pricing === 'object') {
    // Lista blanca: solo precio por token de entrada/salida.
    for (const key of ['prompt', 'completion', 'input', 'output']) {
      const numeric = numericValue((pricing as Record<string, unknown>)[key]);
      if (numeric !== null) values.push(numeric);
    }
  }
  for (const key of ['price', 'input_price', 'output_price', 'prompt_price', 'completion_price', 'cost_per_token']) {
    const numeric = numericValue(record[key]);
    if (numeric !== null) values.push(numeric);
  }

  if (values.length === 0) return null;
  if (values.some((v) => v > 0)) return 'paga';
  if (values.every((v) => v === 0)) return 'gratis';
  return null; // solo negativos/variables: desconocido
}
