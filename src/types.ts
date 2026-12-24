export type AuthType = 'keyless' | 'bearer';
export type ProviderCategory = 'local' | 'cloud_keyless' | 'cloud_byok' | 'custom';
export type Capability = 'chat' | 'coding' | 'sql' | 'reasoning' | 'vision' | 'tools';
export type RoutingStrategy = 'balanced' | 'smartest' | 'fastest' | 'reliable' | 'keyless_first';
export type LicenseTier = 'free' | 'pro' | 'team';

export type FeatureFlagKey =
  | 'multi_key_pool'
  | 'context_diet'
  | 'custom_endpoints'
  | 'bulk_import_export'
  | 'privacy_shield_rules';

export interface ProviderLimits {
  rpm: number;
  rpd: number;
  tpm: number;
  tpd: number;
}

export interface ModelSpec {
  id: string;
  name: string;
  contextWindow: number;
  maxOutput: number;
  sizeLabel?: string;
  capabilities: Capability[];
  intelligence: number;
  speed: number;
}

export interface ProviderSpec {
  id: string;
  name: string;
  category: ProviderCategory;
  authType: AuthType;
  envKey?: string;
  baseUrl: string;
  apiKeyUrl: string;
  requiresCard: boolean;
  trainsOnData: boolean;
  byokSteps: string[];
  limits: ProviderLimits;
  models: ModelSpec[];
  enabled?: boolean;
  localOnline?: boolean;
  isCustom?: boolean;
  tierType?: 'permanent_free' | 'trial';
}

export interface Catalog {
  version: string;
  updatedAt: string;
  providers: ProviderSpec[];
}

export interface StoredProviderKey {
  id: string;
  providerId: string;
  apiKey: string;
  accountId?: string;
  label?: string;
  addedAt: string;
  enabled: boolean;
  /** null = serve ALL models for this provider (including future ones); string[] = explicit allowlist */
  allowedModels: string[] | null;
  lastCheckedAt?: string;
  lastCheckStatus?: 'healthy' | 'error' | 'unknown';
  lastCheckMessage?: string;
}

export interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  name?: string;
  tool_call_id?: string;
  tool_calls?: OpenAIToolCall[];
}

export interface ChatCompletionRequest {
  model?: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stop?: string | string[];
  tools?: unknown[];
  tool_choice?: unknown;
  sessionId?: string;
}

export interface PromptAnalysis {
  estimatedInputTokens: number;
  primaryCapability: Capability;
  requiresVision: boolean;
  requiresTools: boolean;
  strategy: RoutingStrategy;
}

export interface CandidateRoute {
  provider: ProviderSpec;
  model: ModelSpec;
  score: number;
  keyId?: string;
  apiKey?: string;
  accountId?: string;
  resolvedBaseUrl: string;
}

export interface ProviderHealthState {
  providerId: string;
  modelId: string;
  consecutiveFailures: number;
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
  avgLatencyMs: number;
  cooldownUntil: number;
  quarantined: boolean;
  lastError?: string;
  lastErrorAt?: number;
}

export interface ProviderCooldown {
  providerId: string;
  until: number;
  reason: string;
}

export interface RequestLog {
  id: string;
  timestamp: string;
  agent: string;
  requestedModel: string;
  routedProvider: string;
  routedModel: string;
  capability: Capability;
  inputTokens: number;
  outputTokens: number;
  tokensSavedByDiet?: number;
  latencyMs: number;
  status: 'success' | 'error' | 'handoff_success';
  handoffs: number;
  error?: string;
  estimatedSavedUsd: number;
}

export type CustomRuleTask = 'all' | 'coding' | 'reasoning' | 'fast' | 'vision';

export interface CustomRoutingRule {
  id: string;
  name: string;
  matchTask: CustomRuleTask;
  targetProviderId: string;
  targetModelId?: string;
  enabled: boolean;
}

export interface GlobalRadarEntry {
  providerId: string;
  failureRate15m: number;
  rate429_15m: number;
  avgLatencyMs: number;
  sampleCount: number;
  degraded: boolean;
}

export interface GlobalHealthRadarSummary {
  providers: Record<string, GlobalRadarEntry>;
  successRate24h: number | null;
  dietTokensSaved24h: number | null;
  fetchedAt: number;
}

export interface MeshNode {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
}

export interface RuntimeSettings {
  strategy: RoutingStrategy;
  privacyShield: boolean;
  contextDietEnabled: boolean;
  contextDietAggressive: boolean;
  autoQuarantineThreshold: number;
  providerBackoffSec: number;
  lanBindingEnabled: boolean;
  healthRadarEnabled: boolean;
  customRules: CustomRoutingRule[];
  meshNodes: MeshNode[];
  disabledModels: string[];
}

export interface ContextDietConfig {
  enabled?: boolean;
  threshold_tokens?: number;
  aggressive?: boolean;
}

export interface FeatureFlagConfig {
  key: FeatureFlagKey;
  label: string;
  description: string;
  minTier: LicenseTier;
  config?: ContextDietConfig | Record<string, unknown> | null;
}

export interface LicenseRecord {
  id: string;
  licenseKey: string;
  email: string;
  tier: LicenseTier;
  active: boolean;
  maxDevices: number;
  createdAt: string;
  expiresAt?: string | null;
}

export interface LicenseStatus {
  active: boolean;
  tier: LicenseTier;
  email?: string;
  licenseKeyPreview?: string;
  expiresAt?: string | null;
  entitlements: Record<FeatureFlagKey, boolean>;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'release';
  active: boolean;
  createdAt: string;
}
