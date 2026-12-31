// Proveedores: presets conocidos y resolución de tipo de proveedor.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { ModelCapability, ProviderAccessTier, ProviderConfig, ProviderType } from '../types.ts';
import { isExplicitRemoteProviderName, isLmStudioProvider } from '../localProviderPolicy.ts';
import { isLocalLoopbackUrl } from '../netGuard.ts';

export interface ProviderPresetInfo {
  type: ProviderType;
  url: string;
  model: string;
  envVar?: string;
  tier: 'free' | 'paid';
  accessTier: ProviderAccessTier;
  capabilities: ModelCapability[];
  billingNote: string;
  keyUrl: string;
  keyLabel: string;
  deprecated?: boolean;
}

export const PROVIDER_PRESETS: Record<string, ProviderPresetInfo> = {
  Groq: {
    type: 'openai_compatible',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
    envVar: 'GROQ_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Gratis sin tarjeta · límites gratuitos (~10 RPM, 100 req/día y 200K tokens/día)',
    keyUrl: 'https://console.groq.com/keys',
    keyLabel: 'Obtener key gratis en Groq',
  },
  Gemini: {
    type: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite',
    envVar: 'GEMINI_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning', 'vision', 'image_generation'],
    billingNote: 'Gratis sin tarjeta en Google AI Studio (soporta gemini-3.5-flash-lite y gemini-4-hydrogen; modelos Pro/Imagen requieren clave de pago)',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyLabel: 'Obtener key gratis en AI Studio',
  },
  'Gemini AI Studio': {
    type: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite',
    envVar: 'GEMINI_AI_STUDIO_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning', 'vision', 'image_generation'],
    billingNote: 'Perfil independiente de Google AI Studio en MINATO (aislado de Gemini para separar cuotas y credenciales)',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyLabel: 'Obtener key gratis en AI Studio',
  },
  OpenRouter: {
    type: 'openai_compatible',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'openrouter/free',
    envVar: 'OPENROUTER_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'Gratis sin tarjeta usando modelos ":free" o "openrouter/free" (~50 req/día sin saldo)',
    keyUrl: 'https://openrouter.ai/keys',
    keyLabel: 'Obtener key gratis en OpenRouter',
  },
  'NVIDIA NIM': {
    type: 'openai_compatible',
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    model: 'nvidia/llama-3.3-nemotron-super-49b-v1.5',
    envVar: 'NVIDIA_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote:
      'Gratis sin tarjeta para prototipado (~40 RPM) en build.nvidia.com. Nota: meta/llama-3.3-70b-instruct y nvidia/llama-3.1-nemotron-70b-instruct devolvieron HTTP 410 (retirados); se prioriza nvidia/llama-3.3-nemotron-super-49b-v1.5.',
    keyUrl: 'https://build.nvidia.com/explore/discover',
    keyLabel: 'Obtener key gratis en NVIDIA',
  },
  Cohere: {
    type: 'openai_compatible',
    url: 'https://api.cohere.ai/compatibility/v1/chat/completions',
    model: 'command-a-03-2025',
    envVar: 'COHERE_API_KEY',
    tier: 'free',
    accessTier: 'trial',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Clave Trial gratis sin tarjeta (~1,000 llamadas/mes) · Command A (256K contexto)',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    keyLabel: 'Obtener key Trial en Cohere',
  },
  SambaNova: {
    type: 'openai_compatible',
    url: 'https://api.sambanova.ai/v1/chat/completions',
    model: 'GLM-5.3',
    envVar: 'SAMBANOVA_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere método de pago o créditos activos en cloud.sambanova.ai/plans/billing (cuentas sin saldo devuelven HTTP 402 PAYMENT_METHOD_REQUIRED)',
    keyUrl: 'https://cloud.sambanova.ai/apis',
    keyLabel: 'Ir a SambaNova Cloud',
  },
  SiliconFlow: {
    type: 'openai_compatible',
    url: 'https://api.siliconflow.com/v1/chat/completions',
    model: 'Qwen/Qwen3-8B',
    envVar: 'SILICONFLOW_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere saldo o créditos activos en cloud.siliconflow.com (cuentas sin saldo devuelven HTTP 402 código 30001)',
    keyUrl: 'https://cloud.siliconflow.com/account/ak',
    keyLabel: 'Ir a SiliconFlow Cloud',
  },
  Scaleway: {
    type: 'openai_compatible',
    url: 'https://api.scaleway.ai/v1/chat/completions',
    model: 'llama-3.3-70b-instruct',
    envVar: 'SCALEWAY_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere facturación o créditos activos en console.scaleway.com (sin saldo devuelve HTTP 423 model_locked)',
    keyUrl: 'https://console.scaleway.com/iam/api-keys',
    keyLabel: 'Ir a Scaleway Console',
  },
  Pollinations: {
    type: 'openai_compatible',
    url: 'https://gen.pollinations.ai/v1/chat/completions',
    model: 'openai',
    envVar: 'POLLINATIONS_API_KEY',
    tier: 'free',
    accessTier: 'free_keyless',
    capabilities: ['chat', 'code', 'image_generation'],
    billingNote: 'Endpoint principal (gen.pollinations.ai/v1/chat/completions) requiere API Key de enter.pollinations.ai/keys (sin key devuelve HTTP 401; algunos modelos comunitarios exigen créditos Pollen y devuelven HTTP 402). El endpoint legacy text.pollinations.ai/openai es independiente y tiene límites públicos estrictos.',
    keyUrl: 'https://enter.pollinations.ai/keys',
    keyLabel: 'Obtener key gratis en Pollinations',
  },
  Ollama: {
    type: 'ollama',
    url: 'http://127.0.0.1:11434/api/chat',
    model: 'qwen2.5-coder:3b',
    tier: 'free',
    accessTier: 'free_keyless',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: '100% gratis y local en tu PC · sin API Key ni límites de red · modelo ligero sugerido qwen2.5-coder:3b para equipos con ~7,5 GiB de RAM',
    keyUrl: 'https://ollama.com/download',
    keyLabel: 'Descargar Ollama gratis',
  },
  'LM Studio': {
    type: 'lm_studio',
    url: 'http://127.0.0.1:1234/v1/chat/completions',
    model: 'local-model',
    tier: 'free',
    accessTier: 'free_keyless',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'LOCAL · 100% gratis en tu PC (servidor OpenAI-compatible en puerto 1234) · API Key opcional. En Cloud Run requiere puente local autenticado.',
    keyUrl: 'https://lmstudio.ai/',
    keyLabel: 'Descargar LM Studio gratis',
  },
  Mistral: {
    type: 'openai_compatible',
    url: 'https://api.mistral.ai/v1/chat/completions',
    model: 'mistral-small-latest',
    envVar: 'MISTRAL_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'Requiere activar plan o créditos en admin.mistral.ai (modo Free puede devolver HTTP 402 en API)',
    keyUrl: 'https://console.mistral.ai/api-keys',
    keyLabel: 'Ir a Mistral Studio',
  },
  OpenAI: {
    type: 'openai_compatible',
    url: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-6.2-sol',
    envVar: 'OPENAI_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision', 'image_generation'],
    billingNote: 'De pago · requiere añadir saldo o tarjeta en OpenAI (familia GPT-6)',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyLabel: 'Ir a OpenAI API Keys',
  },
  DeepSeek: {
    type: 'openai_compatible',
    url: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-flash',
    envVar: 'DEEPSEEK_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere recarga de saldo en DeepSeek (V4.1 Flash / V4 Pro)',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyLabel: 'Ir a DeepSeek Platform',
  },
  Anthropic: {
    type: 'anthropic',
    url: 'https://api.anthropic.com/v1/messages',
    model: 'claude-sonnet-5-5',
    envVar: 'ANTHROPIC_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'De pago · requiere créditos prepago en Anthropic (Claude 5.5)',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyLabel: 'Ir a Anthropic Console',
  },
  Cerebras: {
    type: 'openai_compatible',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    model: 'gpt-oss-120b',
    envVar: 'CEREBRAS_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Prueba de $5 por 30 días al verificar método de pago (~3,000 tok/s)',
    keyUrl: 'https://cloud.cerebras.ai/',
    keyLabel: 'Ir a Cerebras Cloud',
  },
  'Hugging Face': {
    type: 'openai_compatible',
    url: 'https://router.huggingface.co/v1/chat/completions',
    model: 'Qwen/Qwen3-8B:fastest',
    envVar: 'HF_TOKEN',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Router oficial de Hugging Face Inference Providers · requiere créditos prepago o plan PRO (o clave BYOK en cuenta HF; cuentas gratuitas sin saldo devuelven HTTP 402)',
    keyUrl: 'https://huggingface.co/settings/tokens',
    keyLabel: 'Token de Hugging Face',
  },
  'GitHub Models': {
    type: 'openai_compatible',
    url: 'https://models.github.ai/inference/chat/completions',
    model: 'openai/gpt-4o-mini',
    envVar: 'GITHUB_MODELS_TOKEN',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote:
      'Servicio retirado por GitHub el 30 de julio de 2026 (models.inference.ai.azure.com y models.github.ai ya no operan inferencia). Usa Groq, Google Gemini, OpenRouter o Azure AI Foundry.',
    keyUrl: 'https://ai.azure.com/',
    keyLabel: 'Migrar a Azure AI Foundry',
    deprecated: true,
  },
  'Together AI': {
    type: 'openai_compatible',
    url: 'https://api.together.xyz/v1/chat/completions',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    envVar: 'TOGETHER_API_KEY',
    tier: 'paid',
    accessTier: 'trial',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'Créditos de prueba iniciales o saldo prepago en Together AI (sin saldo activo devuelve HTTP 402/429)',
    keyUrl: 'https://api.together.xyz/settings/api-keys',
    keyLabel: 'Ir a Together AI Keys',
  },
  'Fireworks AI': {
    type: 'openai_compatible',
    url: 'https://api.fireworks.ai/inference/v1/chat/completions',
    model: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    envVar: 'FIREWORKS_API_KEY',
    tier: 'paid',
    accessTier: 'trial',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Inferencia rápida en Fireworks AI con créditos de prueba o facturación activa',
    keyUrl: 'https://fireworks.ai/account/api-keys',
    keyLabel: 'Ir a Fireworks AI',
  },
  DeepInfra: {
    type: 'openai_compatible',
    url: 'https://api.deepinfra.com/v1/openai/chat/completions',
    model: 'meta-llama/Llama-3.3-70B-Instruct',
    envVar: 'DEEPINFRA_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago por uso · requiere saldo o método de pago activo en DeepInfra',
    keyUrl: 'https://deepinfra.com/dash/api_keys',
    keyLabel: 'Ir a DeepInfra Dashboard',
  },
  Hyperbolic: {
    type: 'openai_compatible',
    url: 'https://api.hyperbolic.xyz/v1/chat/completions',
    model: 'Qwen/Qwen2.5-72B-Instruct',
    envVar: 'HYPERBOLIC_API_KEY',
    tier: 'paid',
    accessTier: 'trial',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Inferencia OpenAI-compatible en Hyperbolic (créditos promocionales iniciales o saldo prepago)',
    keyUrl: 'https://app.hyperbolic.xyz/settings',
    keyLabel: 'Ir a Hyperbolic',
  },
  'Novita AI': {
    type: 'openai_compatible',
    url: 'https://api.novita.ai/v3/openai/chat/completions',
    model: 'meta-llama/llama-3.3-70b-instruct',
    envVar: 'NOVITA_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago por uso · requiere créditos activos en Novita AI',
    keyUrl: 'https://novita.ai/settings/key-management',
    keyLabel: 'Ir a Novita AI',
  },
  'Nebius AI': {
    type: 'openai_compatible',
    url: 'https://api.studio.nebius.com/v1/chat/completions',
    model: 'meta-llama/Llama-3.3-70B-Instruct',
    envVar: 'NEBIUS_API_KEY',
    tier: 'paid',
    accessTier: 'trial',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Nebius AI Studio · requiere créditos de prueba o facturación activa',
    keyUrl: 'https://studio.nebius.com/settings/api-keys',
    keyLabel: 'Ir a Nebius AI Studio',
  },
  xAI: {
    type: 'openai_compatible',
    url: 'https://api.x.ai/v1/chat/completions',
    model: 'grok-3-mini',
    envVar: 'XAI_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'De pago · requiere créditos API activos en console.x.ai (familia Grok)',
    keyUrl: 'https://console.x.ai/',
    keyLabel: 'Ir a xAI Console',
  },
  Perplexity: {
    type: 'openai_compatible',
    url: 'https://api.perplexity.ai/chat/completions',
    model: 'sonar',
    envVar: 'PERPLEXITY_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'reasoning'],
    billingNote: 'De pago · API Sonar con búsqueda integrada (requiere saldo/créditos API en Perplexity)',
    keyUrl: 'https://www.perplexity.ai/settings/api',
    keyLabel: 'Ir a Perplexity API',
  },
  'Alibaba Qwen': {
    type: 'openai_compatible',
    url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen-plus',
    envVar: 'DASHSCOPE_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'Alibaba Cloud Model Studio (DashScope compatible OpenAI; requiere cuota gratuita inicial o saldo activo)',
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    keyLabel: 'Ir a Alibaba Model Studio',
  },
  'Moonshot Kimi': {
    type: 'openai_compatible',
    url: 'https://api.moonshot.ai/v1/chat/completions',
    model: 'kimi-k2-0711-preview',
    envVar: 'MOONSHOT_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Moonshot AI Platform · requiere saldo o créditos API activos',
    keyUrl: 'https://platform.moonshot.ai/console/api-keys',
    keyLabel: 'Ir a Moonshot Platform',
  },
};

export function isKeyOptionalRemoteUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url || '').trim());
    const host = parsed.hostname.toLowerCase();
    return host === 'gen.pollinations.ai' || host === 'text.pollinations.ai';
  } catch {
    return false;
  }
}

export function resolveProviderType(
  name: string,
  config: Pick<ProviderConfig, 'type' | 'url'>
): Exclude<ProviderType, 'auto'> {
  const explicit = String(config.type || '').trim().toLowerCase();
  if (
    explicit === 'openai_compatible' ||
    explicit === 'gemini' ||
    explicit === 'anthropic' ||
    explicit === 'ollama' ||
    explicit === 'lm_studio'
  ) {
    // Prevent remote provider presets from spoofing local adapter types
    if ((explicit === 'lm_studio' || explicit === 'ollama') && isExplicitRemoteProviderName(name)) {
      return 'openai_compatible';
    }
    return explicit;
  }
  const lowered = String(name || '').trim().toLowerCase();
  const urlLower = String(config.url || '').trim().toLowerCase();
  if (
    lowered.includes('gemini') ||
    urlLower.includes('generativelanguage.googleapis.com')
  ) {
    return 'gemini';
  }
  if (
    lowered.includes('anthropic') ||
    lowered.includes('claude') ||
    urlLower.includes('api.anthropic.com')
  ) {
    return 'anthropic';
  }
  if (
    !isExplicitRemoteProviderName(name) &&
    (lowered.includes('ollama') ||
      (urlLower.includes('/api/chat') && isLocalLoopbackUrl(urlLower)))
  ) {
    return 'ollama';
  }
  if (isLmStudioProvider(name, explicit, config.url)) {
    return 'lm_studio';
  }
  return 'openai_compatible';
}

export function sanitizeApiKey(raw: unknown): string {
  let k = String(raw || '').trim();
  if (
    (k.startsWith('"') && k.endsWith('"')) ||
    (k.startsWith("'") && k.endsWith("'"))
  ) {
    k = k.slice(1, -1).trim();
  }
  if (/^bearer\s+/i.test(k)) {
    k = k.replace(/^bearer\s+/i, '').trim();
  }
  return k.replace(/[\r\n\t\s]+/g, '').trim();
}
