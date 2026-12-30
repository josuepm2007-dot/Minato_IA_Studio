// Fase 19.5 — El sustituto dice por qué.
// Cuando el modelo pedido falla y otro del mismo proveedor salva la
// llamada, la causa original ya no se pierde: se clasifica en simple
// para que Josué sepa si marcar Inválido (404/410/modelo inválido) o
// si fue temporal (cuota/saturación/timeout).

export type SubstituteCauseKind =
  | 'cuota'
  | 'no_existe'
  | 'retirado'
  | 'modelo_invalido'
  | 'saturacion'
  | 'timeout'
  | 'pago'
  | 'otro';

export interface SubstituteCause {
  requestedModel: string;
  kind: SubstituteCauseKind;
  httpStatus?: number;
  /** Detalle original recortado, sin claves. */
  detail: string;
  /** Causa en simple, ej. «cuota agotada (429, temporal)». */
  labelEs: string;
  /** Qué hacer: marcar Inválido o no. */
  recommendationEs: string;
  markInvalid: boolean;
}

/** Ref compartido entre callProviderChat y quien lo llama. */
export interface ResolvedModelRef {
  model: string;
  requestedModel?: string;
  substituteCause?: SubstituteCause;
}

function cleanDetail(raw: string): string {
  return raw
    .replace(/(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|Bearer\s+\S+|api[_-]?key["'\s:=]+\S+)/gi, '[redactado]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function parseStatus(detail: string, explicit?: number): number | undefined {
  if (typeof explicit === 'number' && explicit >= 400 && explicit <= 599) return explicit;
  const m = detail.match(/\bHTTP\s+(\d{3})\b|\((\d{3})\)|\bstatus\s*:?\s*(\d{3})\b/i);
  const code = Number(m?.[1] || m?.[2] || m?.[3]);
  return code >= 400 && code <= 599 ? code : undefined;
}

export function classifySubstituteCause(
  requestedModel: string,
  errOrDetail: unknown,
  explicitStatus?: number
): SubstituteCause {
  const raw =
    errOrDetail instanceof Error ? errOrDetail.message : String(errOrDetail || '');
  const detail = cleanDetail(raw);
  const lower = detail.toLowerCase();
  const httpStatus = parseStatus(detail, explicitStatus);

  let kind: SubstituteCauseKind = 'otro';
  if (
    httpStatus === 402 ||
    lower.includes('more credits') ||
    lower.includes('payment required') ||
    lower.includes('insufficient balance') ||
    lower.includes('insufficient credits') ||
    lower.includes('sin créditos') ||
    lower.includes('sin creditos') ||
    // Fase 25.1: Pollinations no siempre trae HTTP 402 en el texto que
    // llega aquí; su saldo se anuncia como créditos Pollen.
    lower.includes('saldo') ||
    lower.includes('pollen') ||
    lower.includes('more than your balance')
  ) {
    kind = 'pago';
  } else if (
    httpStatus === 410 ||
    lower.includes('decommissioned') ||
    lower.includes('model retired') ||
    lower.includes('modelo retirado') ||
    lower.includes('endpoint retired') ||
    lower.includes('reached its end of life') ||
    lower.includes('no longer available') ||
    /\bgone\b/.test(lower)
  ) {
    kind = 'retirado';
  } else if (
    httpStatus === 404 ||
    lower.includes('model_not_found') ||
    lower.includes('model not found') ||
    lower.includes('does not exist') ||
    lower.includes('is not found') ||
    lower.includes('no existe') ||
    lower.includes('requested model is not available')
  ) {
    kind = 'no_existe';
  } else if (
    lower.includes('invalid_model') ||
    lower.includes('invalid model') ||
    lower.includes('modelo inválido') ||
    lower.includes('modelo invalido') ||
    lower.includes('is not compatible with this api') ||
    lower.includes('not supported for generatecontent')
  ) {
    kind = 'modelo_invalido';
  } else if (
    httpStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('cuota') ||
    lower.includes('too many requests')
  ) {
    kind = 'cuota';
  } else if (
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    httpStatus === 529 ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('saturad')
  ) {
    kind = 'saturacion';
  } else if (
    lower.includes('timeout') ||
    lower.includes('tiempo de espera') ||
    lower.includes('timed out') ||
    lower.includes('deadline')
  ) {
    kind = 'timeout';
  }

  const statusTxt = httpStatus ? ` (${httpStatus})` : '';
  const markInvalid = kind === 'no_existe' || kind === 'retirado' || kind === 'modelo_invalido';
  const labelEs =
    kind === 'pago'
      ? `de paga, sin saldo${statusTxt}`
      : kind === 'cuota'
      ? `cuota agotada${statusTxt}, temporal`
      : kind === 'no_existe'
        ? `ya no existe${statusTxt}`
        : kind === 'retirado'
          ? `retirado por el proveedor${statusTxt}`
          : kind === 'modelo_invalido'
            ? `modelo inválido para esta API${statusTxt}`
            : kind === 'saturacion'
              ? `proveedor saturado${statusTxt}, temporal`
              : kind === 'timeout'
                ? 'no respondió a tiempo (timeout), temporal'
                : `error${statusTxt}`;
  const recommendationEs = markInvalid
    ? 'Márcalo Inválido: ya no vale.'
    : kind === 'pago'
      ? 'Es de paga: márcalo De paga, no Inválido.'
      : kind === 'otro'
      ? 'No lo marques Inválido todavía; prueba otra vez.'
      : 'Es temporal: no lo marques Inválido.';

  return { requestedModel, kind, httpStatus, detail, labelEs, recommendationEs, markInvalid };
}

/**
 * Registra la primera sustitución (la del modelo pedido). Si luego
 * también cae un sustituto, manda la causa original.
 */
export function noteSubstitute(
  ref: ResolvedModelRef | undefined,
  failedModel: string,
  errOrDetail: unknown,
  httpStatus?: number
): void {
  if (!ref || ref.substituteCause) return;
  ref.requestedModel = ref.requestedModel || failedModel;
  ref.substituteCause = classifySubstituteCause(failedModel, errOrDetail, httpStatus);
}
