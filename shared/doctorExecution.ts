// Fase 40 · Doctor y ejecución visible.
//
// Patrón inspirado en KiroCrew (Apache-2.0): autodiagnóstico en un clic,
// panel en vivo de qué hace cada agente y validación por paso estilo
// TaskRunner. Traducido a TypeScript propio, sin copiar código Python.
//
// Reglas honestas de esta fase:
// - El Doctor es determinista en código: NO llama a ningún modelo y NO
//   gasta cuota. Lo que no probó se declara «no probado», nunca «ok».
// - Cada chequeo declara qué revisó y qué no sabe.
// - El panel en vivo reutiliza el estado real del orquestador
//   (GlobalAgentExecution + toolLogs); el dato que no existe se declara
//   desconocido, no se inventa.
// - Un paso solo cuenta como verificado si su validación salió en verde
//   (veredicto «passed»). «failed», «skipped» y «not_configured» jamás
//   cuentan como verificado. Sin promesa de OK garantizado: al agotar
//   reintentos/límites declarados, el bloqueo honesto sigue mandando.

export type DoctorCheckStatus = 'ok' | 'warning' | 'error' | 'not_tested';

export interface DoctorCheck {
  id: string;
  area: 'providers' | 'vault' | 'preview' | 'local' | 'history' | 'general';
  title: string;
  status: DoctorCheckStatus;
  /** Resumen visible con la causa cuando no es ok. */
  detail: string;
  /** Qué se revisó de verdad en este chequeo. */
  checked: string[];
  /** Qué NO se sabe / no se probó en este chequeo. */
  notChecked: string[];
  /** Chequeo opcional declarado (p. ej. sonda en vivo omitida a propósito):
   *  su «not_tested» no degrada el semáforo general, pero sigue visible. */
  optional?: boolean;
}

export interface DoctorProviderInput {
  name: string;
  model?: string;
  /** Tipo/endpoint públicos (sin clave), para la prueba real opcional. */
  type?: string;
  url?: string;
  enabled?: boolean;
  configured?: boolean;
  hasKey?: boolean;
  credentialState?: string;
  configurationIssue?: string;
  isolatedKind?: string;
  isolatedReason?: string;
  isLocal?: boolean;
  tier?: string;
  accessTier?: string;
  /** Clase manual Gratis/Paga/Inválido sincronizada (Fases 19/31), si existe. */
  pricingClass?: 'gratis' | 'paga' | 'invalido' | null;
  backupKeysCount?: number;
}

export interface DoctorVaultInput {
  /** true si la sesión es de cuenta (ZK aplicable); false en sesión local. */
  zkApplicable?: boolean;
  zkUnlocked?: boolean;
  operational?: boolean;
  canSealNewCredentials?: boolean;
  configurationRequired?: boolean;
  configurationError?: string;
  persistent?: boolean;
  durableAcrossRestarts?: boolean;
  keySource?: string;
  /** Llaves de respaldo registradas en proveedores (conteo, sin secretos). */
  backupKeysCount?: number;
}

export interface DoctorPreviewInput {
  state: 'stopped' | 'starting' | 'running' | 'error' | 'blocked' | string;
  port?: number;
  entryFile?: string;
  error?: string;
  isolationMode?: string;
  missingSecretHints?: string[];
}

// Fase 55 · Doctor completo: Ollama local real + historial.
// La sonda Ollama (Fase 50) es GET /api/tags en loopback: cero cuota,
// cero claves. El historial es solo lectura de conteos del dueño.
export interface DoctorOllamaInput {
  state: 'listo' | 'sin_modelos' | 'apagado' | 'url_invalida' | string;
  reachable?: boolean;
  latencyMs?: number;
  modelNames?: string[];
  fallbackModel?: string | null;
  recommendedModel?: string;
  messageEs?: string;
  /** Proveedor Ollama configurado/activo en Proveedores. */
  configured?: boolean;
  enabled?: boolean;
}

export interface DoctorHistoryInput {
  total: number;
  success?: number;
  failed?: number;
  blocked?: number;
  cancelled?: number;
  active?: number;
  retentionCap?: number;
  retentionTotal?: number;
  evictedCount?: number;
  /** Fase 64: vigentes vs caducadas; ausentes = sin desglose (antes). */
  recentFailed?: number;
  recentBlocked?: number;
  expiredFailed?: number;
  expiredBlocked?: number;
  warningWindowDays?: number;
}

export interface DoctorInput {
  providers?: DoctorProviderInput[];
  availableProviders?: string[];
  vault?: DoctorVaultInput;
  preview?: DoctorPreviewInput | null;
  /** Causa declarada cuando no hay estado de preview que revisar. */
  previewNotTestedReason?: string;
  /** Fase 55: sonda Ollama real; ausente = no probado declarado. */
  ollama?: DoctorOllamaInput | null;
  /** Fase 55: conteos del historial del dueño; ausente = no probado. */
  history?: DoctorHistoryInput | null;
  generatedAt?: string;
}

export interface DoctorReport {
  generatedAt: string;
  overall: DoctorCheckStatus;
  counts: Record<DoctorCheckStatus, number>;
  checks: DoctorCheck[];
  declarations: string[];
}

const MAX_DETAIL_CHARS = 320;

export function redactDoctorText(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,})\b/g, '[redactado]')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS - 1)}…` : text;
}

function providerPricingLabel(p: DoctorProviderInput): 'local' | 'gratis' | 'paga' | 'invalido' | 'desconocido' {
  if (p.isLocal) return 'local';
  if (p.pricingClass) return p.pricingClass;
  if (p.tier === 'paid' || p.accessTier === 'paid') return 'paga';
  if (p.tier === 'free' || p.accessTier === 'free' || p.accessTier === 'free_keyless') return 'gratis';
  return 'desconocido';
}

export function buildDoctorReport(input: DoctorInput): DoctorReport {
  const checks: DoctorCheck[] = [];
  const providers = input.providers;
  const enabled = (providers ?? []).filter((p) => p.enabled !== false);
  const configured = enabled.filter((p) => p.configured);
  const isolated = enabled.filter((p) => p.isolatedKind);
  // Fase 62 · Sin clave puesta = neutro, no problema. Solo avisa el
  // proveedor que Josué intentó usar (clave puesta, respaldo, estado de
  // credencial distinto de «sin credenciales» o local) y está mal.
  const attempted = (p: DoctorProviderInput): boolean =>
    Boolean(p.configured) ||
    Boolean(p.hasKey) ||
    (p.backupKeysCount ?? 0) > 0 ||
    Boolean(p.isLocal) ||
    Boolean(p.credentialState && p.credentialState !== 'no_credentials');
  const withIssue = enabled.filter((p) => p.configurationIssue && attempted(p));
  const withoutKey = enabled.filter((p) => !p.configured && !attempted(p));

  // --- Proveedores: configurados -------------------------------------------
  if (!providers) {
    checks.push({
      id: 'providers.configured',
      area: 'providers',
      title: 'Proveedores configurados',
      status: 'not_tested',
      detail: 'No se recibió el registro de proveedores; no se puede afirmar nada.',
      checked: [],
      notChecked: ['registro de proveedores', 'claves guardadas', 'disponibilidad real'],
    });
  } else if (configured.length === 0) {
    checks.push({
      id: 'providers.configured',
      area: 'providers',
      title: 'Proveedores configurados',
      status: 'error',
      detail:
        enabled.length === 0
          ? 'Ningún proveedor habilitado: los agentes no tienen a quién llamar.'
          : `Ninguno de los ${enabled.length} proveedores habilitados está configurado (falta clave o configuración válida).`,
      checked: [`${providers.length} proveedor(es) en el registro`, `${enabled.length} habilitado(s)`],
      notChecked: ['respuesta real de cada proveedor (sin gastar cuota)'],
    });
  } else {
    checks.push({
      id: 'providers.configured',
      area: 'providers',
      title: 'Proveedores configurados',
      status: withIssue.length > 0 ? 'warning' : 'ok',
      detail:
        `${configured.length} de ${enabled.length} proveedor(es) habilitado(s) configurado(s)` +
        (input.availableProviders
          ? `; ${input.availableProviders.length} disponible(s) según el registro.`
          : '.') +
        (withIssue.length > 0
          ? ` Con problema de configuración: ${withIssue.map((p) => p.name).join(', ')}.`
          : '') +
        (withoutKey.length > 0
          ? ` ${withoutKey.length} sin clave puesta: estado neutro, no es un problema hasta que quieras usarlos.`
          : ''),
      checked: ['registro público de proveedores (sin secretos)', 'estado de credencial por proveedor'],
      notChecked: ['respuesta real de cada proveedor (sin gastar cuota)', 'saldo/cuota restante'],
    });
  }

  // --- Proveedores: clasificación ------------------------------------------
  if (!providers || enabled.length === 0) {
    checks.push({
      id: 'providers.classification',
      area: 'providers',
      title: 'Clasificación Gratis/Paga/Inválido',
      status: 'not_tested',
      detail: 'Sin proveedores habilitados no hay clasificación que revisar.',
      checked: [],
      notChecked: ['clase de cada modelo'],
    });
  } else {
    const counts = { local: 0, gratis: 0, paga: 0, invalido: 0, desconocido: 0 };
    // Fase 62: clasificar solo lo intentado/configurado; un proveedor sin
    // clave nunca usado no ensucia el semáforo como «desconocido».
    for (const p of enabled.filter(attempted)) counts[providerPricingLabel(p)] += 1;
    const status: DoctorCheckStatus =
      counts.invalido > 0 || counts.desconocido > 0 ? 'warning' : 'ok';
    checks.push({
      id: 'providers.classification',
      area: 'providers',
      title: 'Clasificación Gratis/Paga/Inválido',
      status,
      detail:
        `Modelo principal por proveedor: ${counts.gratis} gratis · ${counts.local} local(es) · ` +
        `${counts.paga} de paga · ${counts.invalido} inválido(s) · ${counts.desconocido} desconocido(s).` +
        (counts.desconocido > 0
          ? ' Desconocido se trata como de paga en automático (no entra solo).'
          : '') +
        (counts.invalido > 0 ? ' Inválido queda fuera de selección y fallbacks.' : ''),
      checked: ['clase manual sincronizada y tier del catálogo del modelo principal'],
      notChecked: [
        'clasificación del resto de modelos de cada proveedor (eso vive en Modelos)',
        'precio real vigente en el proveedor',
      ],
    });
  }

  // --- Proveedores: aislados -----------------------------------------------
  if (!providers) {
    checks.push({
      id: 'providers.isolated',
      area: 'providers',
      title: 'Modelos/proveedores aislados',
      status: 'not_tested',
      detail: 'Sin registro de proveedores no se sabe quién está aislado.',
      checked: [],
      notChecked: ['registro de aislamiento'],
    });
  } else if (isolated.length === 0) {
    checks.push({
      id: 'providers.isolated',
      area: 'providers',
      title: 'Modelos/proveedores aislados',
      status: 'ok',
      detail: 'Ningún proveedor habilitado está aislado ahora mismo.',
      checked: ['registro de aislamiento del modelo principal por proveedor'],
      notChecked: ['aislamiento de modelos secundarios no principales'],
    });
  } else {
    const allConfiguredIsolated =
      configured.length > 0 && configured.every((p) => p.isolatedKind);
    checks.push({
      id: 'providers.isolated',
      area: 'providers',
      title: 'Modelos/proveedores aislados',
      status: allConfiguredIsolated ? 'error' : 'warning',
      detail:
        `${isolated.length} aislado(s): ` +
        isolated
          .map((p) => `${p.name}${p.isolatedReason ? ` (${redactDoctorText(p.isolatedReason)})` : ''}`)
          .join('; ') +
        '. Un aislado no se usa jamás hasta reactivarlo a mano o revalidarlo explícitamente.',
      checked: ['registro de aislamiento del modelo principal por proveedor'],
      notChecked: ['si el proveedor ya volvió (eso exige revalidación explícita, con cuota)'],
    });
  }

  // --- Proveedores: sonda en vivo (omitida a propósito) ---------------------
  checks.push({
    id: 'providers.live_probe',
    area: 'providers',
    title: 'Sonda en vivo a modelos',
    status: 'not_tested',
    optional: true,
    detail:
      'No probado a propósito: el Doctor no hace llamadas reales a modelos ni gasta cuota. ' +
      'La prueba real opcional (Fase 44) solo corre con confirmación explícita, solo sobre ' +
      'Gratis confirmados y Locales; De paga y Desconocido quedan fuera. También sigue ' +
      '«Probar»/clasificación en Proveedores o Modelos.',
    checked: [],
    notChecked: ['latencia y respuesta real de cada modelo', 'saldo/cuota restante'],
  });

  // --- Bóveda ---------------------------------------------------------------
  const vault = input.vault;
  if (!vault) {
    checks.push({
      id: 'vault.session',
      area: 'vault',
      title: 'Bóveda de claves',
      status: 'not_tested',
      detail: 'No se recibió el estado de la bóveda.',
      checked: [],
      notChecked: ['bloqueo/desbloqueo', 'respaldo'],
    });
  } else if (vault.configurationRequired) {
    checks.push({
      id: 'vault.session',
      area: 'vault',
      title: 'Bóveda de claves',
      status: 'error',
      detail: redactDoctorText(
        vault.configurationError ||
          'La bóveda requiere configuración: no se pueden sellar claves nuevas.'
      ),
      checked: ['estado del sistema de credenciales (sin secretos)'],
      notChecked: ['contenido de las claves guardadas'],
    });
  } else if (vault.zkApplicable && !vault.zkUnlocked) {
    checks.push({
      id: 'vault.session',
      area: 'vault',
      title: 'Bóveda de claves',
      status: 'warning',
      detail:
        'Bóveda Zero-Knowledge bloqueada en esta sesión: las claves selladas con ella no se pueden ' +
        'leer hasta desbloquearla. El Doctor no la desbloquea ni pide la frase.',
      checked: ['estado de sesión ZK (bloqueada/desbloqueada)', 'sistema de credenciales operativo'],
      notChecked: ['contenido de las claves guardadas', 'frase de desbloqueo'],
    });
  } else {
    checks.push({
      id: 'vault.session',
      area: 'vault',
      title: 'Bóveda de claves',
      status: vault.operational === false ? 'error' : 'ok',
      detail:
        (vault.zkApplicable
          ? 'Bóveda Zero-Knowledge desbloqueada en esta sesión. '
          : 'Sesión local: la bóveda Zero-Knowledge no aplica; manda el sistema de credenciales local. ') +
        `Fuente de clave: ${vault.keySource || 'sin declarar'}; ` +
        `${vault.durableAcrossRestarts ? 'durable entre reinicios' : 'NO durable entre reinicios (revisar respaldo)'}.`,
      checked: ['estado de sesión ZK (bloqueada/desbloqueada)', 'sistema de credenciales operativo'],
      notChecked: ['contenido de las claves guardadas'],
    });
  }

  if (!vault || typeof vault.backupKeysCount !== 'number') {
    checks.push({
      id: 'vault.backup',
      area: 'vault',
      title: 'Respaldo de claves',
      status: 'not_tested',
      detail: 'No consta cuántas llaves de respaldo hay registradas.',
      checked: [],
      notChecked: ['llaves de respaldo por proveedor', 'código de recuperación ZK'],
    });
  } else {
    checks.push({
      id: 'vault.backup',
      area: 'vault',
      title: 'Respaldo de claves',
      status: vault.backupKeysCount > 0 ? 'ok' : 'warning',
      detail:
        vault.backupKeysCount > 0
          ? `${vault.backupKeysCount} llave(s) de respaldo registrada(s) entre los proveedores.`
          : 'Sin llaves de respaldo registradas en proveedores: si una clave cae, no hay relevo automático.',
      checked: ['conteo de llaves de respaldo registradas (sin ver su valor)'],
      notChecked: [
        'que cada respaldo siga vigente en su proveedor (exige llamada real)',
        'código de recuperación ZK guardado por el usuario',
      ],
    });
  }

  // --- Preview / Live Studio -------------------------------------------------
  const preview = input.preview;
  if (!preview) {
    checks.push({
      id: 'preview.backend',
      area: 'preview',
      title: 'Preview / backend aislado',
      status: 'not_tested',
      detail: redactDoctorText(
        input.previewNotTestedReason ||
          'No hay proyecto activo que revisar; el Doctor no arranca backends.'
      ),
      checked: [],
      notChecked: ['backend aislado del proyecto', 'puertos de preview'],
    });
  } else if (preview.state === 'running' && preview.port) {
    checks.push({
      id: 'preview.backend',
      area: 'preview',
      title: 'Preview / backend aislado',
      status: 'ok',
      detail:
        `Backend aislado corriendo y escuchando en 127.0.0.1:${preview.port}` +
        `${preview.entryFile ? ` (${preview.entryFile})` : ''}; aislamiento ${preview.isolationMode || 'sandboxed-loopback'}.`,
      checked: ['estado registrado del backend aislado', 'puerto loopback asignado'],
      notChecked: ['respuesta HTTP de cada ruta del proyecto (eso lo prueba la preview al abrirla)'],
    });
  } else if (preview.state === 'starting') {
    checks.push({
      id: 'preview.backend',
      area: 'preview',
      title: 'Preview / backend aislado',
      status: 'warning',
      detail: 'Backend aislado arrancando: aún no consta que el puerto escuche.',
      checked: ['estado registrado del backend aislado'],
      notChecked: ['puerto escuchando', 'respuesta HTTP del proyecto'],
    });
  } else if (preview.state === 'error' || preview.state === 'blocked') {
    checks.push({
      id: 'preview.backend',
      area: 'preview',
      title: 'Preview / backend aislado',
      status: 'error',
      detail: redactDoctorText(
        (preview.error ||
          `Backend aislado en estado «${preview.state}» sin causa registrada.`) +
          ' La preview reintentará arrancarlo sola al llamar a su API.'
      ),
      checked: ['estado registrado del backend aislado', 'última causa registrada'],
      notChecked: ['si arrancaría ahora (el Doctor no arranca backends)'],
    });
  } else {
    // Fase 63: detenido ya no es un problema: la primera llamada a la API
    // (o al WebSocket) de la preview lo arranca solo, sin refrescar. El
    // Doctor sigue sin arrancarlo en esta pasada.
    checks.push({
      id: 'preview.backend',
      area: 'preview',
      title: 'Preview / backend aislado',
      status: 'ok',
      detail:
        'Backend aislado detenido, sin problema: arranca solo cuando la preview llame a su API, ' +
        'sin refrescar ni arrancarlo a mano. El Doctor no lo arranca en esta pasada.',
      checked: ['estado registrado del backend aislado'],
      notChecked: ['si arrancaría bien ahora', 'puerto que usaría (se asigna al arrancar)'],
    });
  }

  // --- Fase 55 · Ollama local real (sonda /api/tags, cero cuota) ----------
  const ollama = input.ollama;
  if (!ollama) {
    checks.push({
      id: 'local.ollama',
      area: 'local',
      title: 'Ollama local',
      status: 'not_tested',
      optional: true,
      detail: 'No se sondó Ollama en esta pasada; no se afirma que esté encendido ni apagado.',
      checked: [],
      notChecked: ['respuesta de Ollama en loopback', 'modelos instalados'],
    });
  } else if (ollama.state === 'listo') {
    const secs = ((ollama.latencyMs ?? 0) / 1000).toFixed(1);
    const models = (ollama.modelNames ?? []).filter(Boolean);
    const notEnabled = ollama.configured === false || ollama.enabled === false;
    checks.push({
      id: 'local.ollama',
      area: 'local',
      title: 'Ollama local',
      status: notEnabled ? 'warning' : 'ok',
      detail: redactDoctorText(
        `Ollama responde en tu máquina (${secs}s) con ${models.length} modelo(s)` +
          `${models.length ? `: ${models.slice(0, 4).join(', ')}` : ''}` +
          `${ollama.fallbackModel ? `; respaldo ${ollama.fallbackModel} sin gastar claves` : ''}.` +
          (notEnabled
            ? ' Pero el proveedor Ollama no está configurado/activo en Proveedores, así que el rescate local no entrará hasta activarlo.'
            : '')
      ),
      checked: ['sonda real GET /api/tags en loopback con latencia', 'modelos instalados'],
      notChecked: ['calidad de generación del modelo (eso lo mide el uso real con sus segundos)'],
    });
  } else if (ollama.state === 'sin_modelos') {
    checks.push({
      id: 'local.ollama',
      area: 'local',
      title: 'Ollama local',
      status: 'warning',
      detail: redactDoctorText(
        ollama.messageEs ||
          `Ollama está encendido pero sin modelos instalados; el ligero sugerido es ${ollama.recommendedModel || 'qwen2.5-coder:3b'}. MINATO no lo descarga solo.`
      ),
      checked: ['sonda real GET /api/tags en loopback con latencia'],
      notChecked: ['generación local (sin modelo no hay rescate local)'],
    });
  } else if (ollama.state === 'url_invalida') {
    checks.push({
      id: 'local.ollama',
      area: 'local',
      title: 'Ollama local',
      status: 'error',
      detail: redactDoctorText(
        ollama.messageEs || 'La URL de Ollama no es loopback válida; no se sondó fuera de tu máquina.'
      ),
      checked: ['validación loopback de la URL configurada'],
      notChecked: ['respuesta de Ollama (URL rechazada antes de sondar)'],
    });
  } else {
    checks.push({
      id: 'local.ollama',
      area: 'local',
      title: 'Ollama local',
      status: 'warning',
      detail: redactDoctorText(
        ollama.messageEs ||
          'Ollama no responde: apagado o no instalado. No es problema de clave ni de saldo; el rescate local no estará disponible hasta encenderlo.'
      ),
      checked: ['sonda real GET /api/tags en loopback con latencia'],
      notChecked: ['modelos instalados (sin respuesta no constan)'],
    });
  }

  // --- Fase 55 · Historial de ejecuciones (solo conteos del dueño) --------
  const history = input.history;
  if (!history) {
    checks.push({
      id: 'history.execution',
      area: 'history',
      title: 'Historial de ejecuciones',
      status: 'not_tested',
      optional: true,
      detail: 'No se leyó el historial en esta pasada; no se afirma su estado.',
      checked: [],
      notChecked: ['conteos de ejecuciones', 'retención por dueño'],
    });
  } else {
    const failed = history.failed ?? 0;
    const blocked = history.blocked ?? 0;
    const cap = history.retentionCap ?? 0;
    const retained = history.retentionTotal ?? history.total;
    const nearCap = cap > 0 && retained >= Math.floor(cap * 0.9);
    const evicted = history.evictedCount ?? 0;
    // Fase 64 · Avisos que caducan: solo avisa lo vigente (últimos
    // warningWindowDays días); lo caducado se declara neutro. Sin
    // desglose por fecha se comporta como antes (compatibilidad).
    const hasBreakdown =
      typeof history.recentFailed === 'number' || typeof history.recentBlocked === 'number';
    const windowDays = history.warningWindowDays ?? 7;
    const recentFailed = hasBreakdown ? (history.recentFailed ?? 0) : failed;
    const recentBlocked = hasBreakdown ? (history.recentBlocked ?? 0) : blocked;
    const expiredFailed = history.expiredFailed ?? 0;
    const expiredBlocked = history.expiredBlocked ?? 0;
    const expiredNote =
      expiredFailed + expiredBlocked > 0
        ? ` Caducadas (más de ${windowDays} días, ya no son aviso): ` +
          [
            expiredFailed > 0 ? `${expiredFailed} fallida(s) caducada(s)` : '',
            expiredBlocked > 0 ? `${expiredBlocked} bloqueada(s) caducada(s)` : '',
          ]
            .filter(Boolean)
            .join('; ') +
          '. Siguen en Historial; nada se borró.'
        : '';
    const problems: string[] = [];
    if (history.total === 0) problems.push('historial vacío: aún no hay ejecuciones registradas');
    if (recentBlocked > 0)
      problems.push(
        hasBreakdown
          ? `${recentBlocked} bloqueada(s) en los últimos ${windowDays} días`
          : `${recentBlocked} bloqueada(s) en el historial`
      );
    if (recentFailed > 0)
      problems.push(
        hasBreakdown
          ? `${recentFailed} fallida(s) en los últimos ${windowDays} días`
          : `${recentFailed} fallida(s) en el historial`
      );
    if (nearCap) problems.push(`retención ${retained}/${cap}: cerca del tope, lo más viejo saldrá`);
    checks.push({
      id: 'history.execution',
      area: 'history',
      title: 'Historial de ejecuciones',
      status: problems.length > 0 ? 'warning' : 'ok',
      detail: redactDoctorText(
        `${history.total} ejecución(es) registrada(s)` +
          `${cap > 0 ? `, retención ${retained}/${cap}` : ''}` +
          `${evicted > 0 ? `, ${evicted} expulsada(s) por retención` : ''}.` +
          (problems.length > 0
            ? ` Aviso: ${problems.join('; ')}. Son registros pasados, no un fallo actual del Doctor.`
            : ' Sin bloqueos ni fallos vigentes.') +
          expiredNote
      ),
      checked: ['conteos del historial del dueño', 'retención y expulsiones declaradas'],
      notChecked: ['causa de cada bloqueo pasado (eso se ve en Historial, vista por corrida)'],
    });
  }

  const counts: Record<DoctorCheckStatus, number> = {
    ok: 0,
    warning: 0,
    error: 0,
    not_tested: 0,
  };
  for (const check of checks) counts[check.status] += 1;
  const core = checks.filter((c) => !c.optional);
  const overall: DoctorCheckStatus = core.some((c) => c.status === 'error')
    ? 'error'
    : core.some((c) => c.status === 'warning')
      ? 'warning'
      : core.some((c) => c.status === 'not_tested')
        ? 'not_tested'
        : 'ok';

  return {
    generatedAt: input.generatedAt || new Date().toISOString(),
    overall,
    counts,
    checks,
    declarations: [
      'Doctor determinista en código: cero llamadas a modelos, cero cuota gastada.',
      'Ningún secreto sale en este informe: solo estados, conteos y causas redactadas.',
      '«No probado» significa exactamente eso; nunca se disfraza de ok.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Fase 44 · Doctor con prueba real opcional (plan sin gastar cuota)
// ---------------------------------------------------------------------------
//
// El Doctor determinista sigue sin llamar a modelos. Esta capa solo
// PLANIFICA la sonda real opcional: qué modelo principal por proveedor
// se probaría si Josué confirma explícitamente. Reglas duras:
// - Solo Gratis CONFIRMADO (clase sincronizada 'gratis', Fases 19/31) y
//   Local configurado (Fase 26.1, sin cuota). El tier del catálogo NO
//   confirma gratis: sin clase guardada es Desconocido y queda fuera.
// - De paga y Desconocido jamás entran en esta fase (sin opt-in de paga).
// - Aislado (410/404/temporal) queda fuera: no se reactiva desde aquí.
// - Construir el plan no prueba nada ni gasta cuota; la confirmación
//   explícita del usuario es la única puerta a la llamada real.

export type DoctorRealProbeKind = 'gratis' | 'local';

export interface DoctorRealProbeTarget {
  provider: string;
  model: string;
  type?: string;
  url?: string;
  kind: DoctorRealProbeKind;
  /** true solo en Gratis de nube: cada prueba consume cuota. */
  consumesQuota: boolean;
}

export type DoctorRealProbeExcludeReason =
  | 'paga'
  | 'desconocido'
  | 'invalido'
  | 'aislado'
  | 'deshabilitado'
  | 'sin_configurar'
  | 'sin_modelo';

export interface DoctorRealProbeExcluded {
  provider: string;
  model?: string;
  reason: DoctorRealProbeExcludeReason;
  detail: string;
}

export interface DoctorRealProbePlan {
  generatedAt: string;
  targets: DoctorRealProbeTarget[];
  excluded: DoctorRealProbeExcluded[];
  counts: {
    total: number;
    gratis: number;
    local: number;
    /** Pruebas que consumirían cuota de proveedor si se confirma. */
    quotaTargets: number;
    excluded: number;
  };
  /** Aviso visible ANTES de gastar: cuota, conteo y exclusiones. */
  warning: string;
  declarations: string[];
}

const EXCLUDE_DETAIL: Record<DoctorRealProbeExcludeReason, string> = {
  paga: 'De paga: nunca se prueba desde el Doctor en esta fase.',
  desconocido:
    'Desconocido (sin clase Gratis confirmada): se trata como de paga y queda fuera; clasifícalo antes en Proveedores/Modelos.',
  invalido: 'Inválido: fuera de selección y fallbacks; no se prueba.',
  aislado: 'Aislado: no se usa ni se reactiva desde el Doctor; revalidación explícita aparte.',
  deshabilitado: 'Proveedor deshabilitado.',
  sin_configurar: 'Sin configurar (falta clave o configuración válida).',
  sin_modelo: 'Sin modelo principal declarado.',
};

export function buildDoctorRealProbePlan(
  providers: DoctorProviderInput[] | undefined,
  generatedAt?: string
): DoctorRealProbePlan {
  const targets: DoctorRealProbeTarget[] = [];
  const excluded: DoctorRealProbeExcluded[] = [];
  const exclude = (p: DoctorProviderInput, reason: DoctorRealProbeExcludeReason) => {
    excluded.push({
      provider: p.name,
      model: p.model || undefined,
      reason,
      detail:
        reason === 'aislado' && p.isolatedReason
          ? `${EXCLUDE_DETAIL.aislado} Causa: ${redactDoctorText(p.isolatedReason)}`
          : EXCLUDE_DETAIL[reason],
    });
  };

  for (const p of providers ?? []) {
    if (p.enabled === false) exclude(p, 'deshabilitado');
    else if (!p.model?.trim()) exclude(p, 'sin_modelo');
    else if (p.isolatedKind) exclude(p, 'aislado');
    else if (p.pricingClass === 'invalido') exclude(p, 'invalido');
    else if (!p.configured) exclude(p, 'sin_configurar');
    else if (p.isLocal) {
      targets.push({
        provider: p.name,
        model: p.model.trim(),
        type: p.type,
        url: p.url,
        kind: 'local',
        consumesQuota: false,
      });
    } else if (p.pricingClass === 'gratis') {
      targets.push({
        provider: p.name,
        model: p.model.trim(),
        type: p.type,
        url: p.url,
        kind: 'gratis',
        consumesQuota: true,
      });
    } else if (p.pricingClass === 'paga') exclude(p, 'paga');
    else exclude(p, 'desconocido');
  }

  const gratis = targets.filter((t) => t.kind === 'gratis').length;
  const local = targets.filter((t) => t.kind === 'local').length;
  return {
    generatedAt: generatedAt || new Date().toISOString(),
    targets,
    excluded,
    counts: {
      total: targets.length,
      gratis,
      local,
      quotaTargets: gratis,
      excluded: excluded.length,
    },
    warning:
      targets.length === 0
        ? 'No hay modelos Gratis confirmados ni Locales configurados que probar: no se gastará cuota. ' +
          'De paga y Desconocido no se prueban desde el Doctor.'
        : `Esto consumirá cuota de proveedores: se probará(n) ${gratis} modelo(s) Gratis confirmado(s), ` +
          `una llamada real corta por modelo` +
          (local > 0 ? `, más ${local} local(es) sin cuota` : '') +
          `. De paga y Desconocido quedan fuera siempre en esta fase. ` +
          `Sin tu confirmación explícita no se prueba nada ni se gasta cuota.`,
    declarations: [
      'Plan sin cuota: construirlo no llama a ningún modelo.',
      'Solo el modelo principal de cada proveedor; el resto de modelos se clasifica en Proveedores/Modelos.',
      'Gratis confirmado = clase guardada «gratis»; el tier del catálogo solo no confirma nada.',
      'En esta fase no hay opt-in para De paga ni Desconocido.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Validación por paso estilo TaskRunner
// ---------------------------------------------------------------------------

export type StepValidationVerdict = 'passed' | 'failed' | 'skipped' | 'not_configured';

export interface StepValidation {
  stepId: string;
  label: string;
  command?: string;
  verdict: StepValidationVerdict;
  /** Solo «passed» verifica el paso. */
  verified: boolean;
  detail: string;
  exitCode?: number | null;
}

export interface StepValidationInput {
  stepId: string;
  label: string;
  command?: string;
  /** false = no hay comando/configuración para este paso. */
  configured?: boolean;
  executed?: boolean;
  exitCode?: number | null;
  passed?: boolean | null;
  skippedReason?: string;
}

export function evaluateStepValidation(input: StepValidationInput): StepValidation {
  const base = { stepId: input.stepId, label: input.label, command: input.command };
  if (input.configured === false || (!input.command && input.executed !== true && input.passed == null && !input.skippedReason)) {
    return {
      ...base,
      verdict: 'not_configured',
      verified: false,
      detail: 'Sin comando de validación configurado para este paso: no cuenta como verificado.',
      exitCode: input.exitCode ?? null,
    };
  }
  if (input.skippedReason || input.executed === false) {
    return {
      ...base,
      verdict: 'skipped',
      verified: false,
      detail: redactDoctorText(
        input.skippedReason || 'La validación no se ejecutó: no cuenta como verificado.'
      ),
      exitCode: input.exitCode ?? null,
    };
  }
  if (input.passed === true || input.exitCode === 0) {
    return {
      ...base,
      verdict: 'passed',
      verified: true,
      detail: 'Comando de validación en verde: paso verificado.',
      exitCode: input.exitCode ?? 0,
    };
  }
  return {
    ...base,
    verdict: 'failed',
    verified: false,
    detail:
      input.passed === false || (typeof input.exitCode === 'number' && input.exitCode !== 0)
        ? `Validación en rojo${typeof input.exitCode === 'number' ? ` (exit ${input.exitCode})` : ''}: paso NO verificado.`
        : 'Se ejecutó sin evidencia en verde: paso NO verificado hasta que el comando salga verde.',
    exitCode: input.exitCode ?? null,
  };
}

export interface ValidationSummaryLike {
  ok?: boolean;
  crossModuleOk?: boolean;
  crossModuleIssues?: number;
  webglOk?: boolean;
  webglCheckedFiles?: number;
  testsExecuted?: boolean;
  testsPassed?: boolean | null;
  typecheckExecuted?: boolean;
  typecheckPassed?: boolean | null;
  lintExecuted?: boolean;
  lintPassed?: boolean | null;
  buildExecuted?: boolean;
  buildPassed?: boolean | null;
  esbuildOk?: boolean | null;
  esbuildError?: string;
}

/** Deriva los veredictos por paso de la validación existente de la corrida,
 *  sin debilitarla: lo no ejecutado es skipped/not_configured, jamás passed. */
export function deriveValidationStepVerdicts(
  summary: ValidationSummaryLike | null | undefined
): StepValidation[] {
  if (!summary) {
    return [
      evaluateStepValidation({
        stepId: 'validation.final',
        label: 'Validación final de la corrida',
        configured: false,
      }),
    ];
  }
  const fromExecuted = (
    stepId: string,
    label: string,
    command: string,
    executed: boolean | undefined,
    passed: boolean | null | undefined
  ): StepValidation =>
    executed === undefined
      ? evaluateStepValidation({ stepId, label, command, configured: false })
      : evaluateStepValidation({
          stepId,
          label,
          command,
          configured: true,
          executed,
          passed: passed ?? null,
          skippedReason: executed
            ? undefined
            : 'No consta ejecución de este comando en la corrida.',
        });
  return [
    fromExecuted('validation.typecheck', 'Typecheck', 'typecheck del proyecto', summary.typecheckExecuted, summary.typecheckPassed),
    fromExecuted('validation.lint', 'Lint', 'lint del proyecto', summary.lintExecuted, summary.lintPassed),
    fromExecuted('validation.tests', 'Tests', 'suite de tests del proyecto', summary.testsExecuted, summary.testsPassed),
    fromExecuted('validation.build', 'Build', 'build del proyecto', summary.buildExecuted, summary.buildPassed),
    summary.esbuildOk === undefined
      ? evaluateStepValidation({ stepId: 'validation.esbuild', label: 'esbuild', command: 'transformación esbuild', configured: false })
      : evaluateStepValidation({
          stepId: 'validation.esbuild',
          label: 'esbuild',
          command: 'transformación esbuild',
          configured: true,
          executed: summary.esbuildOk !== null,
          passed: summary.esbuildOk,
          skippedReason:
            summary.esbuildOk === null
              ? 'esbuild no aplicó o no se ejecutó en esta corrida.'
              : undefined,
        }),
    evaluateStepValidation({
      stepId: 'validation.cross_module',
      label: 'Integridad cross-module',
      command: 'inventario de integridad cross-module',
      configured: true,
      executed: typeof summary.crossModuleOk === 'boolean',
      passed: summary.crossModuleOk ?? null,
      skippedReason:
        typeof summary.crossModuleOk === 'boolean'
          ? undefined
          : 'No consta chequeo cross-module en esta corrida.',
    }),
  ];
}

export interface StepVerdictSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  notConfigured: number;
  /** true solo si TODOS los pasos están en verde. */
  allVerified: boolean;
}

export function summarizeStepVerdicts(steps: StepValidation[]): StepVerdictSummary {
  const summary: StepVerdictSummary = {
    total: steps.length,
    passed: 0,
    failed: 0,
    skipped: 0,
    notConfigured: 0,
    allVerified: false,
  };
  for (const step of steps) {
    if (step.verdict === 'passed') summary.passed += 1;
    else if (step.verdict === 'failed') summary.failed += 1;
    else if (step.verdict === 'skipped') summary.skipped += 1;
    else summary.notConfigured += 1;
  }
  summary.allVerified = summary.total > 0 && summary.passed === summary.total;
  return summary;
}

// ---------------------------------------------------------------------------
// Panel en vivo de ejecución visible
// ---------------------------------------------------------------------------

export interface LiveExecutionLike {
  agentId: string;
  agentName: string;
  status: string;
  waveIndex?: number;
  round?: number;
  providerName?: string;
  modelId?: string;
  progress?: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  task?: string;
  error?: string;
  touchedFiles?: string[];
  toolLogs?: Array<{
    timestamp?: string;
    tool?: string;
    target?: string;
    status?: string;
    summary?: string;
  }>;
}

export interface LiveExecutionRow {
  agentId: string;
  agentName: string;
  status: string;
  /** Ola 1-based para mostrar; null si el orquestador no la declaró. */
  wave: number | null;
  round: number | null;
  providerName: string | null;
  modelId: string | null;
  progress: number | null;
  /** Archivo en el que trabaja ahora; null = sin dato, no inventado. */
  currentFile: string | null;
  currentFileSource: 'tool_target' | 'touched_files' | 'unknown';
  lastFile: string | null;
  lastAction: string;
  lastActionAt: string | null;
  elapsedMs: number | null;
  unknownFields: string[];
}

export interface LiveExecutionPanel {
  generatedAt: string;
  rows: LiveExecutionRow[];
  countsByStatus: Record<string, number>;
  activeCount: number;
  stepVerdicts: StepValidation[];
  stepSummary: StepVerdictSummary;
  declarations: string[];
}

const ACTIVE_STATUSES = new Set(['working', 'connecting', 'repairing', 'verifying', 'waiting']);

function looksLikeFilePath(target: string): boolean {
  return /[/\\]/.test(target) || /\.[A-Za-z0-9]{1,8}$/.test(target.trim());
}

export function buildLiveExecutionPanel(
  executions: LiveExecutionLike[],
  options: { now?: string | number; validationSummary?: ValidationSummaryLike | null; stepVerdicts?: StepValidation[] } = {}
): LiveExecutionPanel {
  const nowMs =
    typeof options.now === 'number'
      ? options.now
      : options.now
        ? Date.parse(options.now)
        : Date.now();
  const rows: LiveExecutionRow[] = (executions ?? []).map((ex) => {
    const active = ACTIVE_STATUSES.has(ex.status);
    const logs = ex.toolLogs ?? [];
    const lastLog = logs.length > 0 ? logs[logs.length - 1] : undefined;
    const unknownFields: string[] = [];

    let currentFile: string | null = null;
    let currentFileSource: LiveExecutionRow['currentFileSource'] = 'unknown';
    if (active && lastLog?.target && looksLikeFilePath(lastLog.target)) {
      currentFile = lastLog.target;
      currentFileSource = 'tool_target';
    } else if (active && ex.touchedFiles && ex.touchedFiles.length > 0) {
      currentFile = ex.touchedFiles[ex.touchedFiles.length - 1];
      currentFileSource = 'touched_files';
    }
    if (active && !currentFile) unknownFields.push('archivo actual');
    const lastFile =
      ex.touchedFiles && ex.touchedFiles.length > 0
        ? ex.touchedFiles[ex.touchedFiles.length - 1]
        : lastLog?.target && looksLikeFilePath(lastLog.target)
          ? lastLog.target
          : null;

    const lastAction = lastLog
      ? redactDoctorText(
          `${lastLog.tool || 'herramienta'}${lastLog.target ? ` → ${lastLog.target}` : ''}` +
            `${lastLog.summary ? `: ${lastLog.summary}` : ''}` +
            `${lastLog.status ? ` [${lastLog.status}]` : ''}`
        )
      : ex.error
        ? redactDoctorText(`Error: ${ex.error}`)
        : ex.task
          ? redactDoctorText(`Tarea asignada: ${ex.task}`)
          : 'Sin acción registrada todavía.';
    if (!lastLog && !ex.error) unknownFields.push('última acción de herramienta');

    let elapsedMs: number | null = null;
    if (typeof ex.durationMs === 'number' && ex.durationMs >= 0) {
      elapsedMs = ex.durationMs;
    } else if (ex.startedAt) {
      const started = Date.parse(ex.startedAt);
      const end = ex.finishedAt ? Date.parse(ex.finishedAt) : nowMs;
      if (!Number.isNaN(started) && !Number.isNaN(end) && end >= started) {
        elapsedMs = end - started;
      }
    }
    if (elapsedMs === null) unknownFields.push('tiempo transcurrido');
    if (typeof ex.waveIndex !== 'number') unknownFields.push('ola');
    if (!ex.providerName || !ex.modelId) unknownFields.push('modelo/proveedor');

    return {
      agentId: ex.agentId,
      agentName: ex.agentName,
      status: ex.status,
      wave: typeof ex.waveIndex === 'number' ? ex.waveIndex + 1 : null,
      round: typeof ex.round === 'number' ? ex.round : null,
      providerName: ex.providerName || null,
      modelId: ex.modelId || null,
      progress: typeof ex.progress === 'number' ? ex.progress : null,
      currentFile,
      currentFileSource,
      lastFile,
      lastAction,
      lastActionAt: lastLog?.timestamp || ex.finishedAt || ex.startedAt || null,
      elapsedMs,
      unknownFields,
    };
  });

  rows.sort((a, b) => {
    const waveA = a.wave ?? Number.MAX_SAFE_INTEGER;
    const waveB = b.wave ?? Number.MAX_SAFE_INTEGER;
    if (waveA !== waveB) return waveA - waveB;
    const activeA = ACTIVE_STATUSES.has(a.status) ? 0 : 1;
    const activeB = ACTIVE_STATUSES.has(b.status) ? 0 : 1;
    if (activeA !== activeB) return activeA - activeB;
    return a.agentName.localeCompare(b.agentName);
  });

  const countsByStatus: Record<string, number> = {};
  for (const row of rows) countsByStatus[row.status] = (countsByStatus[row.status] ?? 0) + 1;
  const stepVerdicts = options.stepVerdicts ?? deriveValidationStepVerdicts(options.validationSummary);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    rows,
    countsByStatus,
    activeCount: rows.filter((r) => ACTIVE_STATUSES.has(r.status)).length,
    stepVerdicts,
    stepSummary: summarizeStepVerdicts(stepVerdicts),
    declarations: [
      'Panel derivado del estado real del orquestador (ejecuciones + toolLogs); sin dato = «sin dato», nunca inventado.',
      'Solo un paso con validación en verde («passed») cuenta como verificado.',
    ],
  };
}

export function formatElapsedMs(elapsedMs: number | null): string {
  if (elapsedMs === null || !Number.isFinite(elapsedMs)) return 'sin dato';
  const seconds = Math.round(elapsedMs / 100) / 10;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return `${minutes}m ${rest}s`;
}
