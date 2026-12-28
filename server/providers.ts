// Fachada pública de providers.ts (Fase 4).
// La implementación vive en server/providers/ por dominios; esta fachada
// reexporta exactamente la API pública histórica para que ningún
// importador cambie.
export { assertSafeOutboundUrl, isLocalLoopbackUrl, isPrivateOrReservedIp, normalizeProviderOrigin, validateEndpointUrl } from './netGuard.ts';
export { getAdapterDescriptor, inferAdapterId, listProviderAdapters } from './providers/adapters.ts';
export { PROVIDER_PRESETS, isKeyOptionalRemoteUrl, resolveProviderType, sanitizeApiKey } from './providers/presets.ts';
export type { ProviderPresetInfo } from './providers/presets.ts';
export { HttpProviderError, clearLocalProviderProbeCache, computeRateLimitWaitMs, formatAuthError, formatOpenAICompatibleHttpError, isQuotaOrKeyError, isSharedUpstreamFreePoolError, isUpstreamServiceOverloadedError, maskApiKey, probeLocalProviderReachable, resolveOpenAICompatibleChatUrl, resolveOpenAICompatibleModelsUrl, sanitizeUpstreamErrorDetail, setLocalProviderProbeForTests, sortFallbackTargetsForOverflow } from './providers/errors.ts';
export type { RecoveryAttemptTrace } from './providers/errors.ts';
export { assertProviderEndpointActive, detectProviderConfigIssue, findProviderUrlPlaceholderIssue, isRetiredGitHubModelsUrl, migrateDeprecatedProviderModel, migrateDeprecatedProviderUrl } from './providers/transport.ts';
export { buildGeminiInteractionPayload, buildGeminiInteractionTools, extractGeminiInteractionOutcome } from './providers/gemini.ts';
export type { GeminiFunctionToolSpec, GeminiInteractionsCitation, GeminiInteractionsOptions } from './providers/gemini.ts';
export { getSameProviderFallbackModel } from './providers/providerChat.ts';
export { inferModelMetadata, isGeminiPaidModel, isModelFreeModeAllowed } from './providers/catalog.ts';
export { ProviderRegistry } from './providers/registryAsk.ts';
