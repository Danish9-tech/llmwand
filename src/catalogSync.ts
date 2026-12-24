import fs from 'node:fs';
import path from 'node:path';
import { Capability, Catalog, ModelSpec, ProviderLimits, ProviderSpec } from './types.js';

export const UPSTREAM_CATALOG_URL =
  process.env.LLMWAND_CATALOG_FEED_URL?.trim() ||
  'https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/data.json';

export interface CatalogSyncResult {
  ok: boolean;
  sourceUrl: string;
  upstreamLastUpdated?: string;
  providersAdded: number;
  providersUpdated: number;
  modelsAdded: number;
  totalProviders: number;
  totalModels: number;
  syncedAt: string;
  error?: string;
}

// Known OpenAI-compatible base URL overrides where upstream lists a native endpoint first
const OPENAI_BASE_OVERRIDES: Record<string, { id: string; baseUrl: string; envKey?: string }> = {
  'google ai studio': {
    id: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey: 'GEMINI_API_KEY'
  },
  'google gemini': {
    id: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey: 'GEMINI_API_KEY'
  },
  cohere: {
    id: 'cohere',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    envKey: 'COHERE_API_KEY'
  },
  cloudflare: {
    id: 'cloudflare',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1',
    envKey: 'CLOUDFLARE_API_KEY'
  },
  'cloudflare workers ai': {
    id: 'cloudflare',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1',
    envKey: 'CLOUDFLARE_API_KEY'
  },
  groq: {
    id: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKey: 'GROQ_API_KEY'
  },
  openrouter: {
    id: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    envKey: 'OPENROUTER_API_KEY'
  },
  mistral: {
    id: 'mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    envKey: 'MISTRAL_API_KEY'
  },
  'mistral ai': {
    id: 'mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    envKey: 'MISTRAL_API_KEY'
  },
  'nvidia nim': {
    id: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    envKey: 'NVIDIA_API_KEY'
  },
  nvidia: {
    id: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    envKey: 'NVIDIA_API_KEY'
  },
  'clōd': {
    id: 'clod',
    baseUrl: 'https://api.clod.io/v1',
    envKey: 'CLOD_API_KEY'
  },
  clod: {
    id: 'clod',
    baseUrl: 'https://api.clod.io/v1',
    envKey: 'CLOD_API_KEY'
  }
};

function slugifyProvider(name: string): string {
  const lower = name.trim().toLowerCase();
  if (OPENAI_BASE_OVERRIDES[lower]) return OPENAI_BASE_OVERRIDES[lower].id;
  return lower
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseTokenSize(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[,~\s]/g, '').toUpperCase();
  const match = cleaned.match(/(\d+(?:\.\d+)?)([KMB])?/);
  if (!match) return fallback;
  const num = parseFloat(match[1]);
  const unit = match[2];
  if (unit === 'M') return Math.round(num * 1_000_000);
  if (unit === 'K') return Math.round(num * 1_000);
  if (unit === 'B') return Math.round(num * 1_000_000_000);
  return num > 500 ? Math.round(num) : fallback;
}

function parseLimits(text: string): ProviderLimits {
  const defaults: ProviderLimits = { rpm: 20, rpd: 500, tpm: 100_000, tpd: 1_000_000 };
  if (!text) return defaults;

  const rpm = text.match(/(\d[\d,.]*\s*[KM]?)\s*RPM/i);
  const rpd = text.match(/(\d[\d,.]*\s*[KM]?)\s*(?:RPD|requests?\s*(?:\/|per)\s*day|calls?\s*(?:\/|per)\s*day)/i);
  const tpm = text.match(/(\d[\d,.]*\s*[KM]?)\s*TPM/i);
  const tpd = text.match(/(\d[\d,.]*\s*[KM]?)\s*(?:TPD|tokens?\s*(?:\/|per)\s*day)/i);

  return {
    rpm: rpm ? Math.max(1, parseTokenSize(rpm[1], defaults.rpm)) : defaults.rpm,
    rpd: rpd ? Math.max(10, parseTokenSize(rpd[1], defaults.rpd)) : defaults.rpd,
    tpm: tpm ? Math.max(4000, parseTokenSize(tpm[1], defaults.tpm)) : defaults.tpm,
    tpd: tpd ? Math.max(20000, parseTokenSize(tpd[1], defaults.tpd)) : defaults.tpd
  };
}

function inferCapabilities(id: string, modality = ''): Capability[] {
  const combined = `${id} ${modality}`.toLowerCase();
  const caps: Capability[] = ['chat'];
  if (/code|coder|codestral|devstral|qwen|deepseek|nemotron|gemini|gemma|gpt-oss|llama|mistral|glm|kimi|flint/i.test(combined)) {
    caps.push('coding', 'sql');
  }
  if (/reason|r1|think|omni|deepseek-v4|glm-5|intellect|qwen3/i.test(combined)) {
    caps.push('reasoning');
  }
  if (/vision|image|multimodal|vl|omni|gemini|gemma-4|pixtral/i.test(combined)) {
    caps.push('vision');
  }
  if (!/embed|bge|rerank|whisper|tts/i.test(combined)) {
    caps.push('tools');
  }
  return Array.from(new Set(caps));
}

function inferSizeLabel(id: string): string {
  const m = id.match(/(\d+(?:\.\d+)?[bB])(?:[-_]?[aA]\d+[bB])?/);
  if (m) return m[0].toUpperCase();
  if (/ultra|large|405b|120b|70b/i.test(id)) return 'Large';
  if (/mini|lite|nano|flash|small|8b|7b|3b/i.test(id)) return 'Fast';
  return 'Medium';
}

function inferScores(id: string, providerId: string): { intelligence: number; speed: number } {
  let intelligence = 76;
  let speed = 72;
  if (/120b|70b|405b|550b|ultra|large|deepseek-v4|glm-5|qwen3\.8|qwen.*32b|2\.5-flash|3\.8-flash/i.test(id)) {
    intelligence = 86;
  } else if (/30b|31b|26b|27b|24b|20b|codestral|lightning/i.test(id)) {
    intelligence = 80;
  } else if (/1\.7b|3b|4b/i.test(id)) {
    intelligence = 56;
    speed = 90;
  }
  if (providerId === 'groq' || providerId === 'cerebras') speed = 96;
  if (/flash|lightning|fast|mini|lite/i.test(id)) speed = Math.max(speed, 84);
  return { intelligence, speed };
}

function resolveOpenAIBaseUrl(rawProvider: any, providerId: string): string | null {
  const nameKey = String(rawProvider.name || '').trim().toLowerCase();
  if (OPENAI_BASE_OVERRIDES[nameKey]) {
    return OPENAI_BASE_OVERRIDES[nameKey].baseUrl;
  }
  const candidate =
    rawProvider.openaiCompatibleBaseUrl ||
    rawProvider.openaiBaseUrl ||
    rawProvider.baseUrl ||
    rawProvider.base_url ||
    '';

  if (typeof candidate !== 'string' || !candidate.startsWith('http')) {
    return null;
  }
  return candidate.replace(/\{account_id\}/gi, '{accountId}').replace(/\/$/, '');
}

function buildByokSteps(rawProvider: any, baseUrl: string): string[] {
  const url = rawProvider.url || baseUrl;
  const desc = String(rawProvider.description || '').trim();
  const steps = [
    `Open ${url} and create a free account.`,
    `Generate an API key from your ${rawProvider.name} dashboard and copy it.`,
    desc
      ? `Paste it into LLMWand (+ Add Key). Free tier details: ${desc}`
      : 'Paste it into LLMWand (+ Add Key) to auto-fetch live models.'
  ];
  return steps;
}

/**
 * Pulls the latest CC0-1.0 global permanent-free LLM provider catalog from GitHub,
 * normalizes it into LLMWand ProviderSpec records, and merges cleanly into catalog.json
 * while preserving all local/keyless providers and admin enabled/disabled toggles.
 */
export async function syncGlobalCatalog(
  catalog: Catalog,
  catalogPath: string
): Promise<CatalogSyncResult> {
  const syncedAt = new Date().toISOString();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(UPSTREAM_CATALOG_URL, {
      headers: {
        'User-Agent': 'LLMWand-CatalogSync/0.4',
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Upstream feed returned HTTP ${res.status}`);
    }

    const upstream = (await res.json()) as { lastUpdated?: string; providers?: any[] };
    const rawProviders = Array.isArray(upstream.providers) ? upstream.providers : [];

    let providersAdded = 0;
    let providersUpdated = 0;
    let modelsAdded = 0;

    for (const raw of rawProviders) {
      if (!raw?.name) continue;
      const id = slugifyProvider(raw.name);
      const baseUrl = resolveOpenAIBaseUrl(raw, id);
      if (!baseUrl) continue;

      const desc = String(raw.description || '');
      const requiresCard =
        /credit card|payment card|card check|card verification/i.test(desc) &&
        !/no credit card|without a? credit card/i.test(desc);
      const trainsOnData =
        /may be used.*improve|train.*on.*data|opt[- ]?in.*train|used to train/i.test(desc);

      const rawModels: any[] = Array.isArray(raw.models) ? raw.models : [];
      const limitHintText = [desc, ...rawModels.map((m) => String(m.rateLimit || m.limits || ''))].join(' ');
      const parsedLimits = parseLimits(limitHintText);

      const normalizedModels: ModelSpec[] = [];
      for (const rm of rawModels) {
        const modelId = String(rm.id || rm.modelId || rm.name || '').trim();
        if (!modelId) continue;
        // Skip pure embedding / audio / image-only / placeholder rows
        if (/^\+\d+\s+more|embed|bge-m3|whisper|tts|rerank/i.test(modelId)) continue;
        const modality = String(rm.modality || '');
        if (/^embedding$/i.test(modality.trim())) continue;

        const scores = inferScores(modelId, id);
        normalizedModels.push({
          id: modelId,
          name: rm.displayName || rm.name || modelId,
          contextWindow: parseTokenSize(rm.context || rm.contextWindow, 131072),
          maxOutput: parseTokenSize(rm.maxOutput || rm.max_output, 8192),
          sizeLabel: inferSizeLabel(modelId),
          capabilities: inferCapabilities(modelId, modality),
          intelligence: scores.intelligence,
          speed: scores.speed
        });
      }

      const existing = catalog.providers.find((p) => p.id === id);
      if (existing) {
        // Preserve admin toggle, keyless/local category, and existing custom tweaks
        if (existing.authType === 'bearer') {
          existing.apiKeyUrl = raw.url || existing.apiKeyUrl;
          existing.requiresCard = requiresCard;
          existing.trainsOnData = trainsOnData;
          if (desc) existing.byokSteps = buildByokSteps(raw, baseUrl);
        }

        const existingIds = new Set(existing.models.map((m) => m.id));
        let addedHere = 0;
        for (const nm of normalizedModels) {
          if (!existingIds.has(nm.id)) {
            existing.models.push(nm);
            existingIds.add(nm.id);
            modelsAdded += 1;
            addedHere += 1;
          }
        }
        if (addedHere > 0) providersUpdated += 1;
      } else {
        const nameKey = String(raw.name).trim().toLowerCase();
        const envKey =
          OPENAI_BASE_OVERRIDES[nameKey]?.envKey ||
          `${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;

        const created: ProviderSpec = {
          id,
          name: raw.flag ? `${raw.name} ${raw.flag}` : raw.name,
          category: 'cloud_byok',
          authType: 'bearer',
          envKey,
          baseUrl,
          apiKeyUrl: raw.url || baseUrl,
          requiresCard,
          trainsOnData,
          byokSteps: buildByokSteps(raw, baseUrl),
          limits: parsedLimits,
          models: normalizedModels,
          enabled: true
        };
        catalog.providers.push(created);
        providersAdded += 1;
        modelsAdded += normalizedModels.length;
      }
    }

    catalog.version = upstream.lastUpdated
      ? `2026.sync.${upstream.lastUpdated}`
      : new Date().toISOString().slice(0, 10);
    catalog.updatedAt = syncedAt;

    fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2));

    const totalModels = catalog.providers.reduce((sum, p) => sum + p.models.length, 0);
    console.log(
      `[CatalogSync] Synced from global feed: +${providersAdded} providers, ${providersUpdated} updated, +${modelsAdded} models (Total: ${catalog.providers.length} providers / ${totalModels} models).`
    );

    return {
      ok: true,
      sourceUrl: UPSTREAM_CATALOG_URL,
      upstreamLastUpdated: upstream.lastUpdated,
      providersAdded,
      providersUpdated,
      modelsAdded,
      totalProviders: catalog.providers.length,
      totalModels,
      syncedAt
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[CatalogSync] Sync skipped/failed: ${msg}`);
    return {
      ok: false,
      sourceUrl: UPSTREAM_CATALOG_URL,
      providersAdded: 0,
      providersUpdated: 0,
      modelsAdded: 0,
      totalProviders: catalog.providers.length,
      totalModels: catalog.providers.reduce((sum, p) => sum + p.models.length, 0),
      syncedAt,
      error: msg
    };
  }
}

/**
 * Throttled startup sync: runs at most once every 24h when LLMWAND_AUTO_SYNC_CATALOG=true
 */
export async function maybeAutoSyncOnStartup(
  catalog: Catalog,
  catalogPath: string
): Promise<void> {
  if (process.env.LLMWAND_AUTO_SYNC_CATALOG !== 'true') return;
  const lastUpdatedMs = Date.parse(catalog.updatedAt || '');
  const ageHours = Number.isFinite(lastUpdatedMs)
    ? (Date.now() - lastUpdatedMs) / (1000 * 60 * 60)
    : 999;

  if (ageHours < 24) {
    console.log(`[CatalogSync] Local catalog is fresh (${ageHours.toFixed(1)}h old). Skipping startup sync.`);
    return;
  }
  await syncGlobalCatalog(catalog, catalogPath);
}
