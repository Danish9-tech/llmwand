import { Capability, ModelSpec, ProviderSpec } from './types.js';

export interface DiscoveredModel {
  id: string;
  name: string;
  contextWindow: number;
  maxOutput: number;
  sizeLabel: string;
  capabilities: Capability[];
  intelligence: number;
  speed: number;
  isFree?: boolean;
}

export interface DiscoveryResponse {
  ok: boolean;
  latencyMs: number;
  models: DiscoveredModel[];
  source: 'live_api' | 'catalog_fallback';
  message: string;
  error?: string;
}

function inferSizeLabel(id: string): string {
  const m = id.match(/(\d+(?:\.\d+)?[bB])(?:[-_]?[aA]\d+[bB])?/);
  if (m) return m[0].toUpperCase();
  if (/ultra|large|pro|405b|120b|70b/i.test(id)) return 'Large';
  if (/mini|lite|nano|flash|small|8b|7b|3b|1\.7b/i.test(id)) return 'Fast';
  return 'Medium';
}

function inferCapabilities(id: string, supportsTools = true, supportsVision = false): Capability[] {
  const caps: Capability[] = ['chat'];
  if (/code|coder|codestral|devstral|qwen|deepseek|nemotron|gemini|claude|gpt|llama|mistral|gemma/i.test(id)) {
    caps.push('coding', 'sql');
  }
  if (/reason|r1|think|o1|o3|omni|deep|intellect|glm-5/i.test(id)) {
    caps.push('reasoning');
  }
  if (supportsVision || /vl|vision|omni|gemini|gemma-4|pixtral|multimodal/i.test(id)) {
    caps.push('vision');
  }
  if (supportsTools) {
    caps.push('tools');
  }
  return Array.from(new Set(caps));
}

function inferScores(id: string, providerId: string): { intelligence: number; speed: number } {
  let intelligence = 74;
  let speed = 72;
  if (/120b|70b|405b|550b|ultra|large|2\.5-flash|3\.5-flash|3\.8-flash|deepseek-v4|glm-5|intellect-4|qwen.*32b|qwen.*27b/i.test(id)) {
    intelligence = 86;
  } else if (/30b|31b|26b|24b|20b|codestral|lightning|flint/i.test(id)) {
    intelligence = 79;
  } else if (/1\.7b|3b|4b/i.test(id)) {
    intelligence = 55;
    speed = 92;
  }
  if (providerId === 'groq' || providerId === 'cerebras') speed = 96;
  if (/flash-lite|lightning|fast|mini/i.test(id)) speed = Math.max(speed, 86);
  return { intelligence, speed };
}

function catalogModelsAsDiscovered(provider: ProviderSpec): DiscoveredModel[] {
  return provider.models.map((m) => ({
    id: m.id,
    name: m.name,
    contextWindow: m.contextWindow,
    maxOutput: m.maxOutput,
    sizeLabel: m.sizeLabel || inferSizeLabel(m.id),
    capabilities: m.capabilities,
    intelligence: m.intelligence,
    speed: m.speed,
    isFree: true
  }));
}

/**
 * Tests a provider key and automatically fetches live models available to that key.
 * Supports OpenRouter (/api/v1/models/user), Google AI Studio (/v1beta/models),
 * and standard OpenAI-compatible GET {baseUrl}/models endpoints.
 */
export async function discoverModelsForKey(
  provider: ProviderSpec,
  apiKey: string,
  accountId?: string
): Promise<DiscoveryResponse> {
  const cleanKey = apiKey.trim();
  const start = Date.now();
  let resolvedBase = provider.baseUrl;
  if (resolvedBase.includes('{accountId}')) {
    if (!accountId?.trim()) {
      return {
        ok: false,
        latencyMs: 0,
        models: [],
        source: 'catalog_fallback',
        message: '',
        error: 'Account ID is required for this provider.'
      };
    }
    resolvedBase = resolvedBase.replace('{accountId}', accountId.trim());
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);

    // 1. OpenRouter specialized live discovery (zero-priced :free models accessible by this key)
    if (provider.id === 'openrouter') {
      const res = await fetch('https://openrouter.ai/api/v1/models/user', {
        headers: { Authorization: `Bearer ${cleanKey}` },
        signal: controller.signal
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - start;

      if (!res.ok) {
        const txt = await res.text();
        return {
          ok: false,
          latencyMs,
          models: [],
          source: 'catalog_fallback',
          message: '',
          error: `OpenRouter rejected key (HTTP ${res.status}): ${txt.slice(0, 140)}`
        };
      }

      const json = (await res.json()) as { data?: any[] };
      const all = json.data || [];
      const freeOnly = all.filter((m) => {
        const pPrompt = Number(m?.pricing?.prompt ?? 1);
        const pComp = Number(m?.pricing?.completion ?? 1);
        return m.id?.endsWith(':free') || m.id === 'openrouter/free' || (pPrompt === 0 && pComp === 0);
      });

      const list = (freeOnly.length > 0 ? freeOnly : all.slice(0, 25)).slice(0, 40);
      const discovered: DiscoveredModel[] = list.map((m) => {
        const scores = inferScores(m.id, 'openrouter');
        const suppParams: string[] = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
        const inMods: string[] = Array.isArray(m?.architecture?.input_modalities)
          ? m.architecture.input_modalities
          : [];
        return {
          id: m.id,
          name: m.name || m.id,
          contextWindow: Number(m.context_length || 131072),
          maxOutput: Number(m?.top_provider?.max_completion_tokens || 8192),
          sizeLabel: inferSizeLabel(m.id),
          capabilities: inferCapabilities(
            m.id,
            suppParams.length === 0 || suppParams.includes('tools'),
            inMods.includes('image')
          ),
          intelligence: scores.intelligence,
          speed: scores.speed,
          isFree: true
        };
      });

      return {
        ok: true,
        latencyMs,
        models: discovered.length > 0 ? discovered : catalogModelsAsDiscovered(provider),
        source: discovered.length > 0 ? 'live_api' : 'catalog_fallback',
        message: `Verified OpenRouter key & auto-fetched ${discovered.length} free model(s) in ${latencyMs}ms.`
      };
    }

    // 2. Google AI Studio live discovery (/v1beta/models)
    if (provider.id === 'google') {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      const latencyMs = Date.now() - start;

      if (!res.ok) {
        const txt = await res.text();
        return {
          ok: false,
          latencyMs,
          models: [],
          source: 'catalog_fallback',
          message: '',
          error: `Google AI Studio rejected key (HTTP ${res.status}): ${txt.slice(0, 140)}`
        };
      }

      const json = (await res.json()) as { models?: any[] };
      const rawModels = (json.models || []).filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          !/embedding|imagen|veo|aqa|tts/i.test(m.name || '')
      );

      const discovered: DiscoveredModel[] = rawModels.slice(0, 35).map((m) => {
        const shortId = String(m.name || '').replace(/^models\//, '');
        const scores = inferScores(shortId, 'google');
        return {
          id: shortId,
          name: m.displayName || shortId,
          contextWindow: Number(m.inputTokenLimit || 1048576),
          maxOutput: Number(m.outputTokenLimit || 8192),
          sizeLabel: inferSizeLabel(shortId),
          capabilities: inferCapabilities(shortId, !/gemma/i.test(shortId), true),
          intelligence: scores.intelligence,
          speed: scores.speed,
          isFree: true
        };
      });

      return {
        ok: true,
        latencyMs,
        models: discovered.length > 0 ? discovered : catalogModelsAsDiscovered(provider),
        source: discovered.length > 0 ? 'live_api' : 'catalog_fallback',
        message: `Verified Google AI Studio key & auto-fetched ${discovered.length} model(s) in ${latencyMs}ms.`
      };
    }

    // 3. Standard OpenAI-Compatible GET {baseUrl}/models (Groq, Mistral, NVIDIA NIM, Cohere, Custom, etc.)
    const modelsUrl = `${resolvedBase.replace(/\/$/, '')}/models`;
    const res = await fetch(modelsUrl, {
      headers: { Authorization: `Bearer ${cleanKey}` },
      signal: controller.signal
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - start;

    if (res.status === 401 || res.status === 403) {
      const txt = await res.text();
      return {
        ok: false,
        latencyMs,
        models: [],
        source: 'catalog_fallback',
        message: '',
        error: `${provider.name} rejected API key (HTTP ${res.status}): ${txt.slice(0, 140)}`
      };
    }

    if (!res.ok) {
      // Some OpenAI-compat providers don't expose /models -> fall back to catalog list
      const fallback = catalogModelsAsDiscovered(provider);
      return {
        ok: true,
        latencyMs,
        models: fallback,
        source: 'catalog_fallback',
        message: `Saved ${provider.name} key (loaded ${fallback.length} catalog models; upstream /models returned ${res.status}).`
      };
    }

    const json = (await res.json()) as { data?: any[]; models?: any[] };
    const items = (Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [])
      .filter((m) => {
        const id = String(m.id || m.name || '');
        return id && !/whisper|embed|tts|moderation|audio|diffusion|flux|sdxl|rerank/i.test(id);
      })
      .slice(0, 40);

    const discovered: DiscoveredModel[] = items.map((m) => {
      const id = String(m.id || m.name);
      const scores = inferScores(id, provider.id);
      return {
        id,
        name: m.display_name || m.name || id,
        contextWindow: Number(m.context_window || m.max_context_length || m.context_length || 131072),
        maxOutput: Number(m.max_output_tokens || 8192),
        sizeLabel: inferSizeLabel(id),
        capabilities: inferCapabilities(id, true, /vl|vision|omni|pixtral|gemma-4/i.test(id)),
        intelligence: scores.intelligence,
        speed: scores.speed,
        isFree: true
      };
    });

    return {
      ok: true,
      latencyMs,
      models: discovered.length > 0 ? discovered : catalogModelsAsDiscovered(provider),
      source: discovered.length > 0 ? 'live_api' : 'catalog_fallback',
      message: `Verified ${provider.name} key & auto-fetched ${discovered.length} model(s) in ${latencyMs}ms.`
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      latencyMs: Date.now() - start,
      models: [],
      source: 'catalog_fallback',
      message: '',
      error: `Connection failed: ${msg}`
    };
  }
}

export function mergeDiscoveredIntoProvider(provider: ProviderSpec, discovered: DiscoveredModel[]): void {
  const existingIds = new Set(provider.models.map((m) => m.id));
  for (const d of discovered) {
    if (!existingIds.has(d.id)) {
      const spec: ModelSpec = {
        id: d.id,
        name: d.name,
        contextWindow: d.contextWindow,
        maxOutput: d.maxOutput,
        sizeLabel: d.sizeLabel,
        capabilities: d.capabilities,
        intelligence: d.intelligence,
        speed: d.speed
      };
      provider.models.push(spec);
      existingIds.add(d.id);
    }
  }
}
