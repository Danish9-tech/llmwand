export interface ModelHealth {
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

export interface ModelItem {
  id: string;
  name: string;
  contextWindow: number;
  maxOutput: number;
  sizeLabel?: string;
  capabilities: string[];
  intelligence: number;
  speed: number;
  reliability: number;
  health: ModelHealth;
}

export interface MaskedProviderKey {
  id: string;
  providerId: string;
  configured: boolean;
  enabled: boolean;
  keyPreview: string;
  accountId?: string;
  label?: string;
  addedAt: string;
  allowedModels: string[] | null;
  lastCheckedAt?: string;
  lastCheckStatus?: 'healthy' | 'error' | 'unknown';
  lastCheckMessage?: string;
  usage?: {
    keyId: string;
    rpmUsed: number;
    rpdUsed: number;
    tpmUsed: number;
    tpdUsed: number;
    cooldownUntil: number;
    onCooldown: boolean;
  };
}

export interface ProviderItem {
  id: string;
  name: string;
  category: 'local' | 'cloud_keyless' | 'cloud_byok' | 'custom';
  authType: 'keyless' | 'bearer';
  baseUrl: string;
  apiKeyUrl: string;
  requiresCard: boolean;
  trainsOnData: boolean;
  byokSteps: string[];
  limits: { rpm: number; rpd: number; tpm: number; tpd: number };
  models: ModelItem[];
  enabled: boolean;
  configured: boolean;
  isCustom?: boolean;
  localOnline?: boolean;
  tierType?: 'permanent_free' | 'trial';
  keyCount: number;
  activeKeyCount: number;
  keys: MaskedProviderKey[];
  keyPreview?: string;
  hasIssue?: boolean;
  providerOnCooldown?: boolean;
}

export interface CatalogResponse {
  version: string;
  updatedAt: string;
  stats: {
    totalProviders: number;
    configuredProviders: number;
    totalKeys: number;
  };
  keylessTab: ProviderItem[];
  byokTab: ProviderItem[];
}

export interface DiscoveredModel {
  id: string;
  name: string;
  contextWindow: number;
  maxOutput: number;
  sizeLabel: string;
  capabilities: string[];
  intelligence: number;
  speed: number;
}

export interface DiscoverKeyResponse {
  ok: boolean;
  requiresPro?: boolean;
  latencyMs?: number;
  providerId?: string;
  providerName?: string;
  models?: DiscoveredModel[];
  savedKeys?: Array<{ id: string; providerId: string; label?: string; keyPreview?: string }>;
  source?: 'live_api' | 'catalog_fallback';
  message?: string;
  error?: string;
}

export interface RequestLogItem {
  id: string;
  timestamp: string;
  agent: string;
  requestedModel: string;
  routedProvider: string;
  routedModel: string;
  capability: string;
  inputTokens: number;
  outputTokens: number;
  tokensSavedByDiet?: number;
  latencyMs: number;
  status: 'success' | 'error' | 'handoff_success';
  handoffs: number;
  error?: string;
  estimatedSavedUsd: number;
}

export interface AnalyticsResponse {
  totalRequests: number;
  successRate: number;
  seamlessHandoffs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalDietTokensSaved?: number;
  estimatedSavedUsd: number;
  globalRadar?: {
    degradedProviders: string[];
    successRate24h: number | null;
    dietTokensSaved24h: number | null;
  } | null;
  avgLatencyMs: number;
  activePressure: ModelHealth[];
  providerCooldowns: Array<{ providerId: string; until: number; reason: string }>;
  perProvider: Array<{
    provider: string;
    requests: number;
    successRate: number;
    errors: number;
    avgLatencyMs: number;
    inputTokens: number;
    outputTokens: number;
    savedUsd: number;
  }>;
  recentLogs: RequestLogItem[];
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

export interface RuntimeSettings {
  strategy: 'balanced' | 'smartest' | 'fastest' | 'reliable' | 'keyless_first';
  privacyShield: boolean;
  contextDietEnabled: boolean;
  autoQuarantineThreshold: number;
  providerBackoffSec: number;
  lanBindingEnabled?: boolean;
  healthRadarEnabled?: boolean;
  activeHost?: string;
  lanUrls?: string[];
  restartRequired?: boolean;
  customRules?: CustomRoutingRule[];
  disabledModels?: string[];
}

export interface MasterKeyInfo {
  masterKey: string;
  openaiBaseUrl: string;
  anthropicBaseUrl: string;
}

export interface VirtualKeyItem {
  id: string;
  name: string;
  createdAt: string;
  active: boolean;
  keyPreview: string;
}

export interface LicenseStatus {
  active: boolean;
  tier: 'free' | 'pro' | 'team';
  email?: string;
  licenseKeyPreview?: string;
  expiresAt?: string | null;
  entitlements: {
    multi_key_pool: boolean;
    context_diet: boolean;
    custom_endpoints: boolean;
    bulk_import_export: boolean;
    privacy_shield_rules: boolean;
  };
}

export interface FeatureFlagConfig {
  key: string;
  label: string;
  description: string;
  minTier: 'free' | 'pro' | 'team';
}

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'release';
  createdAt: string;
}

export interface UpdateCheckResponse {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseNotes: string;
  downloadUrl: string;
  catalogVersion: string;
  lastChecked: string;
  isPro: boolean;
}

const LICENSE_TIMEOUT_MS = 5000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = LICENSE_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonSafe(res: Response): Promise<Record<string, any> | null> {
  const raw = await res.text();
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw) as Record<string, any>;
  } catch {
    return null;
  }
}

async function verifyLicenseViaSupabase(licenseKey: string): Promise<{
  ok: boolean;
  status?: LicenseStatus;
  error?: string;
} | null> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const sbUrl = env?.VITE_SUPABASE_URL?.trim().replace(/\/$/, '');
  const sbAnon = env?.VITE_SUPABASE_ANON_KEY?.trim();
  if (!sbUrl || !sbAnon) return null;

  try {
    const res = await fetchWithTimeout(`${sbUrl}/rest/v1/rpc/verify_llmwand_license`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: sbAnon,
        Authorization: `Bearer ${sbAnon}`
      },
      body: JSON.stringify({ p_license_key: licenseKey.trim() })
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: data?.message || `Supabase validation failed (HTTP ${res.status}).`
      };
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.active) {
      const tier = (row.tier as LicenseStatus['tier']) || 'pro';
      const isProOrTeam = tier === 'pro' || tier === 'team';
      return {
        ok: true,
        status: {
          active: true,
          tier,
          email: row.email || 'pro-user',
          licenseKeyPreview: `${licenseKey.slice(0, 10)}...${licenseKey.slice(-4)}`,
          expiresAt: row.expires_at || null,
          entitlements: {
            multi_key_pool: isProOrTeam,
            context_diet: isProOrTeam,
            custom_endpoints: isProOrTeam,
            bulk_import_export: true,
            privacy_shield_rules: true
          }
        }
      };
    }
    return { ok: false, error: 'Invalid, revoked, or expired LLMWand License Key.' };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Supabase validation timed out.'
        : err instanceof Error
          ? err.message
          : String(err);
    return { ok: false, error: msg };
  }
}

export const api = {
  getMasterKey: (): Promise<MasterKeyInfo> => fetch('/api/master-key').then((r) => r.json()),
  getCatalog: (): Promise<CatalogResponse> => fetch('/api/catalog').then((r) => r.json()),
  getAnalytics: (): Promise<AnalyticsResponse> => fetch('/api/analytics').then((r) => r.json()),
  getSettings: (): Promise<RuntimeSettings> => fetch('/api/settings').then((r) => r.json()),
  getAnnouncements: (): Promise<{ announcements: AnnouncementItem[] }> =>
    fetch('/api/announcements').then((r) => r.json()),
  getLicense: (): Promise<{ status: LicenseStatus; featureFlags: FeatureFlagConfig[] }> =>
    fetch('/api/license').then((r) => r.json()),
  activateLicense: async (
    licenseKey: string
  ): Promise<{ ok: boolean; status?: LicenseStatus; error?: string }> => {
    try {
      const res = await fetchWithTimeout('/api/license/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey })
      });
      const data = await parseJsonSafe(res);
      if (data && typeof data.ok === 'boolean') {
        return data as { ok: boolean; status?: LicenseStatus; error?: string };
      }
      if (!res.ok) {
        const sbFallback = await verifyLicenseViaSupabase(licenseKey);
        if (sbFallback) return sbFallback;
        return {
          ok: false,
          error:
            data?.error ||
            `Local bridge returned HTTP ${res.status}. Ensure the bridge is running on 127.0.0.1:4100.`
        };
      }
      return { ok: false, error: 'Invalid response from local bridge.' };
    } catch (err) {
      const sbFallback = await verifyLicenseViaSupabase(licenseKey);
      if (sbFallback) return sbFallback;
      const timedOut = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        error: timedOut
          ? 'Local bridge timed out after 5s. Ensure the bridge is running and try again.'
          : 'Could not reach the local bridge (disconnected). Start the bridge and try again.'
      };
    }
  },
  deactivateLicense: async () => {
    const res = await fetchWithTimeout('/api/license', { method: 'DELETE' });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      throw new Error(data?.error || `Failed to deactivate license (HTTP ${res.status}).`);
    }
    return data;
  },
  updateSettings: async (patch: Partial<RuntimeSettings>) => {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not update settings');
    return data as RuntimeSettings;
  },
  clearPressure: () => fetch('/api/pressure/clear', { method: 'POST' }).then((r) => r.json()),
  refreshDiscovery: () => fetch('/api/discovery/refresh', { method: 'POST' }).then((r) => r.json()),
  discoverAndSaveKey: (payload: {
    providerId: string;
    apiKey?: string;
    apiKeys?: string[];
    accountId?: string;
    label?: string;
  }): Promise<DiscoverKeyResponse> =>
    fetch('/api/keys/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => r.json()),
  addCustomEndpoint: (payload: {
    name: string;
    baseUrl: string;
    apiKey?: string;
    label?: string;
  }): Promise<DiscoverKeyResponse> =>
    fetch('/api/keys/custom-endpoint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => r.json()),
  updateKeyModels: (keyId: string, allowedModels: string[] | null) =>
    fetch(`/api/keys/${keyId}/models`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowedModels })
    }).then((r) => r.json()),
  toggleKey: (keyId: string) =>
    fetch(`/api/keys/${keyId}/toggle`, { method: 'PATCH' }).then((r) => r.json()),
  deleteKeyById: (keyId: string) =>
    fetch(`/api/keys/id/${keyId}`, { method: 'DELETE' }).then((r) => r.json()),
  deleteProviderKeys: (providerId: string) =>
    fetch(`/api/keys/${providerId}`, { method: 'DELETE' }).then((r) => r.json()),
  checkAllKeys: () => fetch('/api/keys/check-all', { method: 'POST' }).then((r) => r.json()),
  importKeys: (content: string, format: 'env' | 'json') =>
    fetch('/api/keys/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, format })
    }).then((r) => r.json()),
  exportKeys: () => fetch('/api/keys/export').then((r) => r.json()),
  listVirtualKeys: (): Promise<{ keys: VirtualKeyItem[] }> =>
    fetch('/api/virtual-keys').then((r) => r.json()),
  createVirtualKey: async (name: string) => {
    const res = await fetch('/api/virtual-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    if (!res.ok) {
      throw Object.assign(new Error(data.error || 'Could not create virtual key'), {
        requiresPro: Boolean(data.requiresPro)
      });
    }
    return data;
  },
  revokeVirtualKey: (id: string) =>
    fetch(`/api/virtual-keys/${id}`, { method: 'DELETE' }).then((r) => r.json()),
  toggleModel: async (providerId: string, modelId: string, enabled: boolean) => {
    const res = await fetch('/api/models/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId, modelId, enabled })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not toggle model');
    return data as { ok: boolean; disabledModels: string[] };
  },
  syncCatalog: () => fetch('/api/catalog/sync', { method: 'POST' }).then((r) => r.json()),
  checkUpdates: (): Promise<UpdateCheckResponse> =>
    fetch('/api/updates/check').then((r) => r.json()),
  refreshUpdates: (): Promise<UpdateCheckResponse> =>
    fetch('/api/updates/refresh', { method: 'POST' }).then((r) => r.json()),
  previewContextDiet: async (input: string) => {
    const res = await fetch('/api/diet/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not preview Context Diet savings');
    return data as {
      originalTokens: number;
      compressedTokens: number;
      savedTokens: number;
      savedPercent: number;
      previewText: string;
    };
  },
  getRules: (): Promise<{ rules: CustomRoutingRule[]; isPro: boolean }> =>
    fetch('/api/rules').then((r) => r.json()),
  createRule: async (payload: {
    name: string;
    matchTask: CustomRuleTask;
    targetProviderId: string;
    targetModelId?: string;
    enabled?: boolean;
  }) => {
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || 'Could not create rule'), { requiresPro: data.requiresPro });
    return data as { ok: boolean; rule: CustomRoutingRule; rules: CustomRoutingRule[] };
  },
  updateRule: async (id: string, patch: Partial<CustomRoutingRule>) => {
    const res = await fetch(`/api/rules/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || 'Could not update rule'), { requiresPro: data.requiresPro });
    return data as { ok: boolean; rule: CustomRoutingRule; rules: CustomRoutingRule[] };
  },
  deleteRule: async (id: string) => {
    const res = await fetch(`/api/rules/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not delete rule');
    return data as { ok: boolean; rules: CustomRoutingRule[] };
  },
  injectAgent: async (agent: 'claude-code' | 'continue' | 'aider') => {
    const res = await fetch('/api/agents/inject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent })
    });
    const data = await res.json();
    if (!res.ok) {
      throw Object.assign(new Error(data.error || 'Auto-inject failed'), {
        requiresPro: data.requiresPro
      });
    }
    return data as { ok: boolean; agent: string; path: string; backupPath: string | null };
  }
};
