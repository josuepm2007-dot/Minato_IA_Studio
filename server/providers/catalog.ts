// Proveedores: catálogo curado de modelos y modo gratuito.
// Extraído de server/providers.ts en la Fase 4 (refactor sin cambio de
// comportamiento): el código se movió tal cual; solo cambiaron imports,
// exports y visibilidad entre capas (private -> protected).
import type { ModelCapability, ModelCatalogEntry, ProviderAccessTier, ProviderConfig } from '../types.ts';
import { isAuthorizedLocalProvider } from '../localProviderPolicy.ts';
import { PROVIDER_PRESETS, resolveProviderType } from './presets.ts';
import { isRetiredGitHubModelsUrl, migrateDeprecatedProviderModel } from './transport.ts';

export const CURATED_CATALOG_MODELS: Array<{
  id: string;
  providerName: string;
  displayName: string;
  capabilities: ModelCapability[];
  tier: ProviderAccessTier;
  contextWindow?: number;
  description: string;
  deprecated?: boolean;
}> = [
  {
    id: 'openai/gpt-oss-120b',
    providerName: 'Groq',
    displayName: 'GPT-OSS 120B (Groq)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Modelo abierto de alta capacidad y razonamiento veloz gratuito en Groq.',
  },
  {
    id: 'openai/gpt-oss-20b',
    providerName: 'Groq',
    displayName: 'GPT-OSS 20B (Groq)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Modelo ultra rápido gratuito en Groq para tareas ágiles.',
  },
  {
    id: 'llama-3.1-8b-instant',
    providerName: 'Groq',
    displayName: 'Llama 3.1 8B Instant',
    capabilities: ['chat', 'code'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Respuestas instantáneas y bajo consumo de cuota en Groq.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    providerName: 'Gemini',
    displayName: 'Gemini 3.5 Flash Lite',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'free',
    contextWindow: 1000000,
    description: 'Modelo multimodal gratuito y rápido de Google AI Studio.',
  },
  {
    id: 'gemini-4-hydrogen',
    providerName: 'Gemini',
    displayName: 'Gemini 4 Hydrogen',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'free',
    contextWindow: 1000000,
    description: 'Modelo ligero de nueva generación apto para nivel gratuito.',
  },
  {
    id: 'gemini-4-carbon',
    providerName: 'Gemini',
    displayName: 'Gemini 4 Carbon (Pro)',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'paid',
    contextWindow: 2000000,
    description: 'Modelo avanzado de pago para análisis profundo y código complejo.',
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    providerName: 'Gemini',
    displayName: 'Gemini 3.1 Flash Lite Image',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Generación y edición de imágenes con Gemini (requiere facturación activa).',
  },
  {
    id: 'gemini-nano-banana-3',
    providerName: 'Gemini',
    displayName: 'Gemini Nano Banana 3',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Modelo de generación visual Nano Banana de alta fidelidad (de pago).',
  },
  {
    id: 'gemini-3-pro-image',
    providerName: 'Gemini',
    displayName: 'Gemini 3 Pro Image',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Generación de imágenes Gemini Pro (de pago, requiere facturación activa).',
  },
  {
    id: 'openrouter/free',
    providerName: 'OpenRouter',
    displayName: 'OpenRouter Free Router',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 128000,
    description: 'Enrutador automático entre modelos :free sin coste.',
  },
  {
    id: 'nvidia/llama-3.3-nemotron-super-49b-v1.5',
    providerName: 'NVIDIA NIM',
    displayName: 'Llama 3.3 Nemotron Super 49B v1.5 (NVIDIA)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 128000,
    description:
      'Inferencia gratuita activa en NVIDIA Build (sustituto vigente tras retiro HTTP 410 de meta/llama-3.3-70b-instruct y nvidia/llama-3.1-nemotron-70b-instruct).',
  },
  {
    id: 'qwen/qwen2.5-coder-32b-instruct',
    providerName: 'NVIDIA NIM',
    displayName: 'Qwen 2.5 Coder 32B (NVIDIA)',
    capabilities: ['chat', 'code'],
    tier: 'free',
    contextWindow: 32768,
    description: 'Especialista de código gratuito en NVIDIA Build (~40 RPM).',
  },
  {
    id: 'command-a-03-2025',
    providerName: 'Cohere',
    displayName: 'Command A (03-2025)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'trial',
    contextWindow: 256000,
    description: 'Modelo empresarial de 256K contexto con clave Trial gratuita.',
  },
  {
    id: 'GLM-5.3',
    providerName: 'SambaNova',
    displayName: 'GLM-5.3 (SambaNova)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Modelo rápido en SambaNova Cloud (requiere método de pago o saldo activo).',
  },
  {
    id: 'Qwen/Qwen3-8B',
    providerName: 'SiliconFlow',
    displayName: 'Qwen3 8B (SiliconFlow)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Modelo Qwen3 en SiliconFlow (requiere saldo o créditos activos).',
  },
  {
    id: 'llama-3.3-70b-instruct',
    providerName: 'Scaleway',
    displayName: 'Llama 3.3 70B (Scaleway)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Inferencia en Europa en Scaleway Generative APIs (requiere facturación o saldo activo).',
  },
  {
    id: 'openai',
    providerName: 'Pollinations',
    displayName: 'Pollinations Chat (Público)',
    capabilities: ['chat', 'code'],
    tier: 'free_keyless',
    description: 'Chat gratuito sin necesidad obligatoria de API Key.',
  },
  {
    id: 'flux',
    providerName: 'Pollinations',
    displayName: 'Pollinations FLUX (Imagen)',
    capabilities: ['image_generation'],
    tier: 'free_keyless',
    description: 'Generación gratuita de imágenes con modelo FLUX.',
  },
  {
    id: 'kontext',
    providerName: 'Pollinations',
    displayName: 'Pollinations Kontext (Edición/Imagen)',
    capabilities: ['image_generation'],
    tier: 'free_keyless',
    description: 'Generación y variación visual gratuita.',
  },
  {
    id: 'turbo',
    providerName: 'Pollinations',
    displayName: 'Pollinations Turbo (Imagen)',
    capabilities: ['image_generation'],
    tier: 'free_keyless',
    description: 'Generación gratuita y rápida de imágenes con modelo Turbo.',
  },
  {
    id: 'qwen2.5-coder:3b',
    providerName: 'Ollama',
    displayName: 'Qwen 2.5 Coder 3B (Local ligero)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free_keyless',
    description: 'Ejecución 100% local sin costes ni límites; ligero para equipos con ~7,5 GiB de RAM.',
  },
  {
    id: 'local-model',
    providerName: 'LM Studio',
    displayName: 'LM Studio Local Server',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free_keyless',
    description: 'Servidor local OpenAI-compatible en puerto 1234.',
  },
  {
    id: 'gpt-6.2-sol',
    providerName: 'OpenAI',
    displayName: 'GPT-6.2 Sol',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'paid',
    description: 'Modelo insignia de pago en OpenAI.',
  },
  {
    id: 'gpt-image-1',
    providerName: 'OpenAI',
    displayName: 'GPT Image 1',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Generación de imágenes de alta precisión en OpenAI (de pago).',
  },
  {
    id: 'claude-sonnet-5-5',
    providerName: 'Anthropic',
    displayName: 'Claude Sonnet 5.5',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'paid',
    description: 'Modelo avanzado de programación y revisión en Anthropic (de pago).',
  },
  {
    id: 'deepseek-flash',
    providerName: 'DeepSeek',
    displayName: 'DeepSeek V4.1 Flash',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    description: 'Modelo veloz y económico de razonamiento (requiere saldo).',
  },
  {
    id: 'mistral-small-latest',
    providerName: 'Mistral',
    displayName: 'Mistral Small Latest',
    capabilities: ['chat', 'code', 'vision'],
    tier: 'paid',
    description: 'Modelo compacto europeo en Mistral AI (requiere presupuesto API).',
  },
  {
    id: 'gpt-oss-120b',
    providerName: 'Cerebras',
    displayName: 'GPT-OSS 120B (Cerebras)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    description: 'Inferencia ultrarrápida (~3,000 tok/s, prueba con método de pago).',
  },
  {
    id: 'Qwen/Qwen3-8B:fastest',
    providerName: 'Hugging Face',
    displayName: 'Qwen3 8B (HF Inference Router)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    description: 'Router de Hugging Face (requiere créditos o suscripción PRO).',
  },
  {
    id: 'openai/gpt-4o-mini',
    providerName: 'GitHub Models',
    displayName: 'GPT-4o Mini (GitHub Models · Retirado)',
    capabilities: ['chat', 'code', 'vision'],
    tier: 'free',
    contextWindow: 128000,
    description: 'Servicio retirado por GitHub el 30 de julio de 2026. Migra a Azure AI Foundry, Groq u OpenRouter.',
    deprecated: true,
  },
  {
    id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    providerName: 'Together AI',
    displayName: 'Llama 3.3 70B Turbo (Together AI)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'trial',
    contextWindow: 131072,
    description: 'Inferencia rápida en Together AI (créditos de prueba o pago).',
  },
  {
    id: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    providerName: 'Fireworks AI',
    displayName: 'Llama 3.3 70B (Fireworks AI)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'trial',
    contextWindow: 131072,
    description: 'Inferencia de baja latencia en Fireworks AI.',
  },
  {
    id: 'meta-llama/Llama-3.3-70B-Instruct',
    providerName: 'DeepInfra',
    displayName: 'Llama 3.3 70B (DeepInfra)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 131072,
    description: 'Endpoint OpenAI-compatible de pago por uso en DeepInfra.',
  },
  {
    id: 'Qwen/Qwen2.5-72B-Instruct',
    providerName: 'Hyperbolic',
    displayName: 'Qwen 2.5 72B (Hyperbolic)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'trial',
    contextWindow: 131072,
    description: 'Inferencia abierta en Hyperbolic Cloud.',
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct',
    providerName: 'Novita AI',
    displayName: 'Llama 3.3 70B (Novita AI)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 131072,
    description: 'Inferencia serverless en Novita AI.',
  },
  {
    id: 'meta-llama/Llama-3.3-70B-Instruct',
    providerName: 'Nebius AI',
    displayName: 'Llama 3.3 70B (Nebius AI Studio)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'trial',
    contextWindow: 131072,
    description: 'Inferencia europea en Nebius AI Studio.',
  },
  {
    id: 'grok-3-mini',
    providerName: 'xAI',
    displayName: 'Grok 3 Mini (xAI)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 131072,
    description: 'Modelo rápido de razonamiento de xAI (de pago).',
  },
  {
    id: 'sonar',
    providerName: 'Perplexity',
    displayName: 'Sonar (Perplexity)',
    capabilities: ['chat', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Modelo Sonar con búsqueda web integrada (de pago).',
  },
  {
    id: 'qwen-plus',
    providerName: 'Alibaba Qwen',
    displayName: 'Qwen Plus (DashScope)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 131072,
    description: 'Alibaba Model Studio compatible OpenAI (de pago).',
  },
  {
    id: 'kimi-k2-0711-preview',
    providerName: 'Moonshot Kimi',
    displayName: 'Kimi K2 (Moonshot)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 131072,
    description: 'Modelo Kimi K2 de Moonshot AI (de pago).',
  },
];

export function isGeminiPaidModel(modelId: string): boolean {
  const lower = String(modelId || '').replace(/^models\//, '').trim().toLowerCase();
  if (!lower) return false;
  if (lower === 'gemini-3.5-flash-lite' || lower === 'gemini-4-hydrogen' || lower.startsWith('gemma-')) {
    return false;
  }
  return (
    lower.includes('-pro') ||
    lower.includes('neon') ||
    lower.includes('carbon') ||
    lower.includes('argon') ||
    lower.includes('nano-banana') ||
    lower.includes('-image') ||
    lower.includes('imagen') ||
    lower.includes('veo') ||
    lower.includes('deep-research') ||
    lower.includes('antigravity') ||
    lower.includes('omni')
  );
}

export function isModelFreeModeAllowed(
  providerName: string,
  modelId: string,
  cfg?: Pick<ProviderConfig, 'type' | 'url'>
): boolean {
  const url = String(cfg?.url || PROVIDER_PRESETS[providerName]?.url || '').trim();
  const ptype = resolveProviderType(providerName, {
    type: cfg?.type || PROVIDER_PRESETS[providerName]?.type || 'auto',
    url,
  });
  if (ptype === 'ollama' || ptype === 'lm_studio' || isAuthorizedLocalProvider(providerName, ptype, url)) {
    return true;
  }
  const preset = PROVIDER_PRESETS[providerName];
  if (preset && preset.tier === 'paid') {
    return false;
  }
  const lowerProvider = providerName.toLowerCase();
  const lowerUrl = url.toLowerCase();
  const lowerModel = String(modelId || '').trim().toLowerCase();

  if (lowerProvider.includes('openrouter') || lowerUrl.includes('openrouter.ai')) {
    return lowerModel === 'openrouter/free' || lowerModel.endsWith(':free');
  }
  if (ptype === 'gemini' || lowerProvider.includes('gemini')) {
    return !isGeminiPaidModel(lowerModel);
  }
  if (preset && preset.tier === 'free') {
    return true;
  }
  // Custom providers without preset: allow only if explicitly local or keyless, or treat unknown HTTPS custom as user-configured
  return (
    !lowerUrl.includes('api.openai.com') &&
    !lowerUrl.includes('api.anthropic.com') &&
    !lowerUrl.includes('router.huggingface.co') &&
    !lowerUrl.includes('api.sambanova.ai') &&
    !lowerUrl.includes('api.siliconflow.') &&
    !lowerUrl.includes('api.scaleway.ai') &&
    !lowerUrl.includes('api.together.xyz') &&
    !lowerUrl.includes('api.fireworks.ai') &&
    !lowerUrl.includes('api.deepinfra.com') &&
    !lowerUrl.includes('api.hyperbolic.xyz') &&
    !lowerUrl.includes('api.novita.ai') &&
    !lowerUrl.includes('api.studio.nebius.com') &&
    !lowerUrl.includes('api.x.ai') &&
    !lowerUrl.includes('api.perplexity.ai') &&
    !lowerUrl.includes('dashscope-intl.aliyuncs.com') &&
    !lowerUrl.includes('api.moonshot.ai')
  );
}

export function inferModelMetadata(
  providerName: string,
  modelId: string,
  cfg?: Pick<ProviderConfig, 'type' | 'url'>,
  source: 'preset' | 'discovered' | 'custom' = 'discovered'
): ModelCatalogEntry {
  const curated = CURATED_CATALOG_MODELS.find(
    (m) => m.providerName === providerName && m.id === modelId
  );
  if (curated) {
    return {
      ...curated,
      freeModeAllowed: isModelFreeModeAllowed(providerName, modelId, cfg),
      source,
    };
  }
  const lower = modelId.toLowerCase();
  const capabilities: ModelCapability[] = [];
  const isImageGen =
    lower.includes('flux') ||
    lower.includes('kontext') ||
    lower.includes('dall-e') ||
    lower.includes('gpt-image') ||
    lower.includes('imagen') ||
    lower.includes('nano-banana') ||
    lower.endsWith('-image');
  const isNonChatUtility =
    /(^|[-_/])(parse|rerank|embed|embedding|whisper|tts|ocr|transcribe|moderation|guard)([-_/.0-9]|$)/i.test(
      lower
    );
  if (isImageGen) {
    capabilities.push('image_generation');
  } else if (!isNonChatUtility) {
    capabilities.push('chat');
    if (/coder|code|devstral|codestral|sonnet|gpt-6|gpt-oss|qwen|llama/i.test(lower)) {
      capabilities.push('code');
    }
    if (/reason|r1|qwq|thinking|gpt-oss|pro|opus|sonnet|command-a/i.test(lower)) {
      capabilities.push('reasoning');
    }
    if (/vision|vl|gemini|gpt-6|claude|mistral/i.test(lower)) {
      capabilities.push('vision');
    }
  }
  const freeAllowed = isModelFreeModeAllowed(providerName, modelId, cfg);
  const preset = PROVIDER_PRESETS[providerName];
  const tier: ProviderAccessTier = freeAllowed
    ? preset?.accessTier || 'free'
    : 'paid';

  const isDeprecated =
    Boolean(preset?.deprecated) ||
    isRetiredGitHubModelsUrl(cfg?.url || preset?.url || '') ||
    migrateDeprecatedProviderModel(providerName, cfg?.url || preset?.url || '', modelId) !== modelId;

  return {
    id: modelId,
    providerName,
    displayName: modelId,
    capabilities,
    tier,
    freeModeAllowed: freeAllowed,
    source,
    ...(isDeprecated ? { deprecated: true } : {}),
  };
}
