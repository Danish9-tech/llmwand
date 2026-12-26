import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import helmet from 'helmet';
import os from 'node:os';
import path from 'node:path';
import { anthropicToOpenAI, AnthropicMessagesRequest, handleAnthropicMessages } from './anthropic.js';
import { MiddleBridge } from './bridge.js';
import {
  checkForAppUpdates,
  fetchActiveAnnouncementsFromSupabase,
  fetchGlobalHealthRadar,
  syncFromSupabaseCloud,
  verifyPolarWebhookNode
} from './cloudSync.js';
import { syncGlobalCatalog, maybeAutoSyncOnStartup } from './catalogSync.js';
import {
  compressMessagesForDiet,
  hydrateDietTelemetry,
  setDietStore
} from './contextDiet.js';
import { discoverModelsForKey, mergeDiscoveredIntoProvider } from './discovery.js';
import { LicenseManager } from './license.js';
import { discoverLocalModels, discoverMeshNodes } from './localDiscovery.js';
import { createPersistentDietStore } from './storage/dietStore.js';
import { applyStartupConfig, loadStartupConfig } from './startupConfig.js';
import { TelemetryEngine } from './telemetry.js';
import {
  Catalog,
  ChatCompletionRequest,
  CustomRoutingRule,
  CustomRuleTask,
  FeatureFlagKey,
  LicenseTier,
  MeshNode,
  ProviderSpec,
  RuntimeSettings
} from './types.js';
import { LocalVault } from './vault.js';

const PORT = Number(process.env.PORT || 4100);
const HOST =
  process.env.HOST ||
  (process.env.LLMWAND_LAN_BINDING === 'true' ? '0.0.0.0' : '127.0.0.1');
const ADMIN_PIN = (process.env.LLMWAND_ADMIN_PIN || 'llmwand-admin').trim();

function detectLanUrls(port: number): string[] {
  const ifaces = os.networkInterfaces();
  const tailscale: string[] = [];
  const lan: string[] = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const url = `http://${info.address}:${port}/v1`;
      if (info.address.startsWith('100.')) tailscale.push(url);
      else lan.push(url);
    }
  }
  return [...tailscale, ...lan];
}

function buildSettingsResponse() {
  const lanUrls = detectLanUrls(PORT);
  const desiredHost = bridge.settings.lanBindingEnabled ? '0.0.0.0' : '127.0.0.1';
  const restartRequired = desiredHost !== HOST;
  return {
    ...bridge.settings,
    activeHost: HOST,
    lanUrls,
    restartRequired
  };
}

const catalogPath = path.resolve(process.cwd(), 'catalog.json');
const catalog: Catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

let APP_VERSION = '0.3.0';
try {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
  if (typeof pkg.version === 'string' && pkg.version.trim()) {
    APP_VERSION = pkg.version.trim();
  }
} catch {
  // keep fallback version
}

function saveCatalogToDisk(): void {
  catalog.updatedAt = new Date().toISOString();
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2));
}

const FREE_TIER_MAX_ACTIVE_BYOK_PROVIDERS = 5;

const vault = new LocalVault();
const telemetry = new TelemetryEngine();
const licenseManager = new LicenseManager(vault);
const bridge = new MiddleBridge(catalog, vault, telemetry, licenseManager);

// Declarative startup config (LLMWAND_CONFIG_PATH or LLMWAND_CONFIG_JSON)
const startupCfg = loadStartupConfig();
if (startupCfg) {
  const cfgSummary = applyStartupConfig(startupCfg, {
    knownProviderIds: new Set(catalog.providers.map((p) => p.id)),
    addProviderKey: (input) => vault.addProviderKey(input),
    updateSettings: (patch) => bridge.updateSettings(patch)
  });
  for (const w of cfgSummary.warnings) console.warn(w);
  console.log(
    `[config] Applied startup config (${cfgSummary.keysApplied} key(s), ${cfgSummary.keysSkipped} skipped, routingUpdated=${cfgSummary.routingUpdated}).`
  );
}

// Persistent SQLite store for Context Diet history
const persistentDietStore = createPersistentDietStore();
setDietStore(persistentDietStore);
const initialDietTokensSaved = hydrateDietTelemetry();
telemetry.setHydratedDietTokens(initialDietTokensSaved);

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  cors({
    exposedHeaders: [
      'X-LLMWand-Provider',
      'X-LLMWand-Model',
      'X-LLMWand-Capability',
      'X-LLMWand-Handoffs',
      'X-LLMWand-Latency-Ms',
      'X-LLMWand-Diet-Saved',
      'X-LLMWand-Swarm-Stages'
    ]
  })
);

// Raw body parser for Polar Webhooks (must be before express.json)
app.post(
  '/api/webhooks/polar',
  express.raw({ type: 'application/json' }),
  async (req: express.Request, res: express.Response): Promise<void> => {
    const secret = process.env.POLAR_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({ error: 'POLAR_WEBHOOK_SECRET not configured on server' });
      return;
    }

    const webhookId = req.headers['webhook-id'] as string;
    const webhookTimestamp = req.headers['webhook-timestamp'] as string;
    const webhookSignature = req.headers['webhook-signature'] as string;

    if (!webhookId || !webhookTimestamp || !webhookSignature) {
      res.status(403).json({ error: 'Missing Polar webhook headers' });
      return;
    }

    const rawBody = req.body; // Buffer from express.raw
    const isValid = verifyPolarWebhookNode(
      rawBody,
      webhookId,
      webhookTimestamp,
      webhookSignature,
      secret
    );

    if (!isValid) {
      res.status(403).json({ error: 'Invalid Polar webhook signature' });
      return;
    }

    try {
      const event = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody);
      const eventType = event?.type;
      const data = event?.data;

      console.log(`[PolarWebhook] Received verified event: ${eventType}`);

      if (eventType === 'order.paid' || eventType === 'subscription.active') {
        const email = data?.customer?.email || data?.email;
        const productId = data?.product_id || data?.productId;
        const proProductId = process.env.POLAR_PRO_PRODUCT_ID?.trim();
        const teamProductId = process.env.POLAR_TEAM_PRODUCT_ID?.trim();

        const tier: LicenseTier = productId === teamProductId ? 'team' : 'pro';
        const maxDevices = tier === 'team' ? 10 : 3;

        if (email) {
          // Check if license exists for email, otherwise issue
          const existing = licenseManager.listLicenses().find((l) => l.email.toLowerCase() === email.toLowerCase());
          if (existing) {
            licenseManager.updateLicense(existing.id, { active: true, tier, maxDevices });
            console.log(`[PolarWebhook] Updated license for ${email} to tier ${tier}`);
          } else {
            const issued = licenseManager.issueLicense({ email, tier, maxDevices });
            console.log(`[PolarWebhook] Issued new license ${issued.licenseKey} for ${email} (${tier})`);
            // TODO: send email via Resend if RESEND_API_KEY is configured
          }
        }
      } else if (eventType === 'subscription.revoked' || eventType === 'order.refunded') {
        const email = data?.customer?.email || data?.email;
        if (email) {
          const existing = licenseManager.listLicenses().find((l) => l.email.toLowerCase() === email.toLowerCase());
          if (existing) {
            licenseManager.updateLicense(existing.id, { active: false });
            console.log(`[PolarWebhook] Revoked license for ${email}`);
          }
        }
      }

      res.status(202).json({ received: true });
    } catch (err) {
      console.error('[PolarWebhook] Failed to process event:', err);
      res.status(400).json({ error: 'Invalid payload' });
    }
  }
);

app.use(express.json({ limit: '25mb' }));

function requireVirtualKey(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const auth =
    (req.headers['authorization'] as string) ||
    (req.headers['x-api-key'] as string) ||
    '';
  if (!vault.verifyClientKey(auth)) {
    res.status(401).json({
      error: {
        message: 'Invalid LLMWand Virtual API Key. Check your key in the LLMWand dashboard.',
        type: 'authentication_error'
      }
    });
    return;
  }
  const quota = vault.checkAndConsumeVirtualKeyQuota(auth);
  if (!quota.ok) {
    res.status(429).json({
      error: {
        message: quota.error || 'Daily virtual key quota exceeded.',
        type: 'rate_limit_error'
      }
    });
    return;
  }
  next();
}

function requireAdminPin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const pin = (req.headers['x-admin-pin'] as string) || '';
  if (pin !== ADMIN_PIN) {
    res.status(403).json({ error: 'Invalid Owner Admin PIN.' });
    return;
  }
  next();
}

// ==================== OPENAI-COMPATIBLE GATEWAY ====================

app.get('/v1/models', requireVirtualKey, (_req, res) => {
  const virtualAliases = [
    { id: 'auto', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:coding', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:sql', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:reasoning', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:smartest', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:fastest', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:reliable', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:keyless', object: 'model', owned_by: 'llmwand' },
    { id: 'auto:swarm', object: 'model', owned_by: 'llmwand' }
  ];

  const concreteModels = bridge
    .getAllProviders()
    .filter((p) => p.enabled !== false)
    .flatMap((p) =>
      p.models
        .filter((m) => !bridge.isModelDisabled(p.id, m.id))
        .map((m) => ({
          id: `${p.id}/${m.id}`,
          object: 'model',
          owned_by: p.id
        }))
    );

  res.json({ object: 'list', data: [...virtualAliases, ...concreteModels] });
});

app.post('/v1/chat/completions', requireVirtualKey, async (req, res) => {
  const payload = req.body as ChatCompletionRequest;
  const agent = (req.headers['user-agent'] as string) || 'unknown';

  if (payload.stream) {
    await bridge.handleStreamingCompletion(payload, res, agent);
    return;
  }

  const result = await bridge.handleChatCompletion(payload, agent);
  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  res.status(result.status).json(result.body);
});

// ==================== MULTI-MODAL ROUTING ====================

function pickMultiModalCandidates(preferredIds: string[]) {
  const all = bridge.getAllProviders().filter((p) => p.enabled !== false);
  const scored: Array<{
    provider: ProviderSpec;
    apiKey?: string;
    resolvedBaseUrl: string;
    rank: number;
  }> = [];

  for (const p of all) {
    const rank = preferredIds.indexOf(p.id);
    if (rank === -1 && p.category !== 'custom') continue;

    let apiKey: string | undefined;
    let accountId: string | undefined;
    if (p.authType === 'bearer') {
      const keys = vault.getKeysForProvider(p.id).filter((k) => k.enabled);
      if (keys.length === 0) continue;
      apiKey = keys[0].apiKey;
      accountId = keys[0].accountId;
    }

    let resolvedBaseUrl = p.baseUrl;
    if (resolvedBaseUrl.includes('{accountId}')) {
      if (!accountId) continue;
      resolvedBaseUrl = resolvedBaseUrl.replace('{accountId}', accountId);
    }

    scored.push({
      provider: p,
      apiKey,
      resolvedBaseUrl: resolvedBaseUrl.replace(/\/$/, ''),
      rank: rank === -1 ? preferredIds.length + 1 : rank
    });
  }

  return scored.sort((a, b) => a.rank - b.rank);
}

function normalizeEmbeddingFamily(modelId: string): string {
  return modelId
    .trim()
    .toLowerCase()
    .replace(/^[^/]+\//, '')
    .replace(/:(free|latest)$/, '');
}

function providerSupportsEmbeddingModel(provider: ProviderSpec, requestedModel: string): boolean {
  const targetRaw = requestedModel.trim().toLowerCase();
  const targetFamily = normalizeEmbeddingFamily(requestedModel);
  if (!Array.isArray(provider.models) || provider.models.length === 0) {
    return false;
  }
  return provider.models.some((m) => {
    const idLower = m.id.toLowerCase();
    const scopedLower = `${provider.id}/${m.id}`.toLowerCase();
    return (
      idLower === targetRaw ||
      scopedLower === targetRaw ||
      normalizeEmbeddingFamily(m.id) === targetFamily
    );
  });
}

app.post('/v1/embeddings', requireVirtualKey, async (req, res) => {
  const body = req.body as { input?: unknown; model?: string; [k: string]: unknown };
  if (body.input === undefined) {
    res.status(400).json({ error: { message: 'Missing required field: input' } });
    return;
  }

  let candidates = pickMultiModalCandidates([
    'openrouter',
    'google',
    'cloudflare',
    'ollama',
    'lmstudio',
    'llamacpp',
    'mistral',
    'cohere'
  ]);

  const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
  const isSpecificModel = requestedModel !== '' && requestedModel.toLowerCase() !== 'auto';

  if (isSpecificModel) {
    candidates = candidates.filter((c) => providerSupportsEmbeddingModel(c.provider, requestedModel));
    if (candidates.length === 0) {
      res.status(404).json({
        error: {
          message: `No configured provider supports embedding model '${requestedModel}' (or its compatible vector family).`,
          type: 'invalid_request_error',
          code: 'model_not_found'
        }
      });
      return;
    }
  } else if (candidates.length === 0) {
    res.status(503).json({
      error: { message: 'No embedding-capable providers configured. Add a key or start Ollama/LM Studio.' }
    });
    return;
  }

  const DEFAULT_EMBEDDING_MODELS: Record<string, string> = {
    google: 'gemini-embedding-001',
    openrouter: 'openai/text-embedding-3-small',
    cloudflare: '@cf/baai/bge-base-en-v1.5',
    mistral: 'mistral-embed',
    cohere: 'embed-english-v3.0'
  };

  let lastError = 'All embedding providers failed';
  for (const c of candidates) {
    const isLocal = ['ollama', 'lmstudio', 'llamacpp'].includes(c.provider.id);
    if (isLocal && !c.provider.localOnline) continue;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (c.apiKey) headers['Authorization'] = `Bearer ${c.apiKey}`;
    const outboundBody = isSpecificModel
      ? body
      : { ...body, model: DEFAULT_EMBEDDING_MODELS[c.provider.id] || body.model || 'text-embedding-3-small' };

    try {
      const upstream = await fetch(`${c.resolvedBaseUrl}/embeddings`, {
        method: 'POST',
        headers,
        body: JSON.stringify(outboundBody)
      });
      if (!upstream.ok) {
        lastError = `${c.provider.id} (${upstream.status}): ${(await upstream.text()).slice(0, 200)}`;
        continue;
      }
      const data = await upstream.json();
      res.setHeader('X-LLMWand-Provider', c.provider.id);
      res.json(data);
      return;
    } catch (err) {
      lastError = `${c.provider.id}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  res.status(502).json({ error: { message: lastError, type: 'llmwand_embeddings_failed' } });
});

app.post('/v1/images/generations', requireVirtualKey, async (req, res) => {
  const body = req.body as { prompt?: string; model?: string; n?: number; size?: string; [k: string]: unknown };
  if (!body.prompt?.trim()) {
    res.status(400).json({ error: { message: 'Missing required field: prompt' } });
    return;
  }

  const candidates = pickMultiModalCandidates([
    'openrouter',
    'cloudflare',
    'nvidia',
    'pollinations'
  ]);

  if (candidates.length === 0) {
    res.status(503).json({
      error: { message: 'No image-capable providers configured.' }
    });
    return;
  }

  let lastError = 'All image providers failed';
  for (const c of candidates) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (c.apiKey) headers['Authorization'] = `Bearer ${c.apiKey}`;
    const payload = { ...body };
    if ((!payload.model || payload.model === 'auto') && c.provider.id === 'cloudflare') {
      payload.model = '@cf/black-forest-labs/flux-1-schnell';
    }
    try {
      const upstream = await fetch(`${c.resolvedBaseUrl}/images/generations`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      if (!upstream.ok) {
        lastError = `${c.provider.id} (${upstream.status}): ${(await upstream.text()).slice(0, 200)}`;
        continue;
      }
      const raw = (await upstream.json()) as { created?: number; data?: Array<{ url?: string; b64_json?: string }> };
      res.setHeader('X-LLMWand-Provider', c.provider.id);
      res.json({
        created: raw.created ?? Math.floor(Date.now() / 1000),
        data: Array.isArray(raw.data) ? raw.data : []
      });
      return;
    } catch (err) {
      lastError = `${c.provider.id}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  res.status(502).json({ error: { message: lastError, type: 'llmwand_images_failed' } });
});

app.post('/v1/audio/speech', requireVirtualKey, async (req, res) => {
  const body = req.body as {
    input?: string;
    model?: string;
    voice?: string;
    response_format?: string;
    [k: string]: unknown;
  };
  if (!body.input?.trim()) {
    res.status(400).json({ error: { message: 'Missing required field: input' } });
    return;
  }

  const candidates = pickMultiModalCandidates([
    'ovhcloud',
    'cloudflare',
    'free-ai',
    'groq'
  ]);
  if (candidates.length === 0) {
    res.status(503).json({
      error: { message: 'No TTS-capable providers configured (ovhcloud, cloudflare, free-ai, groq, or custom).' }
    });
    return;
  }

  const defaultModels: Record<string, string> = {
    ovhcloud: 'nvr-tts-en-us',
    cloudflare: '@cf/deepgram/aura-1',
    'free-ai': 'kokoro',
    groq: 'playai-tts'
  };

  let lastError = 'All TTS providers failed';
  for (const c of candidates) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (c.apiKey) headers['Authorization'] = `Bearer ${c.apiKey}`;
    const payload = {
      ...body,
      model:
        body.model && body.model !== 'auto'
          ? body.model
          : defaultModels[c.provider.id] || 'tts-1',
      voice: body.voice || 'alloy'
    };

    try {
      const upstream = await fetch(`${c.resolvedBaseUrl}/audio/speech`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      if (!upstream.ok) {
        lastError = `${c.provider.id} (${upstream.status}): ${(await upstream.text()).slice(0, 200)}`;
        continue;
      }
      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      const audioBuf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('X-LLMWand-Provider', c.provider.id);
      res.setHeader('Content-Type', contentType.includes('audio/') ? contentType : 'audio/mpeg');
      res.send(audioBuf);
      return;
    } catch (err) {
      lastError = `${c.provider.id}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  res.status(502).json({ error: { message: lastError, type: 'llmwand_tts_failed' } });
});

app.post(
  '/v1/audio/transcriptions',
  requireVirtualKey,
  express.raw({ type: 'multipart/form-data', limit: '25mb' }),
  async (req, res) => {
    const candidates = pickMultiModalCandidates(['groq', 'ovhcloud', 'cloudflare', 'openrouter']);
    if (candidates.length === 0) {
      res.status(503).json({
        error: { message: 'No audio transcription providers configured (groq, ovhcloud, cloudflare, or custom).' }
      });
      return;
    }

    const contentType = req.headers['content-type'] || 'multipart/form-data';
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
    let lastError = 'All transcription providers failed';

    for (const c of candidates) {
      const headers: Record<string, string> = { 'Content-Type': contentType };
      if (c.apiKey) headers['Authorization'] = `Bearer ${c.apiKey}`;
      try {
        const upstream = await fetch(`${c.resolvedBaseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers,
          body: new Uint8Array(rawBody)
        });
        if (!upstream.ok) {
          lastError = `${c.provider.id} (${upstream.status}): ${(await upstream.text()).slice(0, 200)}`;
          continue;
        }
        const data = await upstream.json();
        res.setHeader('X-LLMWand-Provider', c.provider.id);
        res.json(data);
        return;
      } catch (err) {
        lastError = `${c.provider.id}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    res.status(502).json({ error: { message: lastError, type: 'llmwand_audio_failed' } });
  }
);

app.post('/v1/search', requireVirtualKey, async (req, res) => {
  const { query, max_results = 5 } = req.body as { query?: string; max_results?: number };
  const cleanQuery = query?.trim();
  if (!cleanQuery) {
    res.status(400).json({ error: { message: 'Missing required field: query' } });
    return;
  }
  const limit = Math.max(1, Math.min(20, Number(max_results) || 5));

  try {
    const serperKey = process.env.SERPER_API_KEY?.trim();
    if (serperKey) {
      const r = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: cleanQuery, num: limit })
      });
      if (r.ok) {
        const json = (await r.json()) as { organic?: Array<{ title?: string; link?: string; snippet?: string }> };
        const results = (json.organic || []).slice(0, limit).map((item) => ({
          title: item.title || '',
          url: item.link || '',
          snippet: item.snippet || ''
        }));
        res.json({ query: cleanQuery, provider: 'serper', results });
        return;
      }
    }

    const tavilyKey = process.env.TAVILY_API_KEY?.trim();
    if (tavilyKey) {
      const r = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: tavilyKey, query: cleanQuery, max_results: limit })
      });
      if (r.ok) {
        const json = (await r.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
        const results = (json.results || []).slice(0, limit).map((item) => ({
          title: item.title || '',
          url: item.url || '',
          snippet: item.content || ''
        }));
        res.json({ query: cleanQuery, provider: 'tavily', results });
        return;
      }
    }

    // Keyless DuckDuckGo Instant Answer API fallback
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
    const ddgRes = await fetch(ddgUrl);
    const results: Array<{ title: string; url: string; snippet: string }> = [];
    if (ddgRes.ok) {
      const data = (await ddgRes.json()) as {
        AbstractText?: string;
        AbstractURL?: string;
        Heading?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
      };
      if (data.AbstractURL && data.AbstractText) {
        results.push({
          title: data.Heading || cleanQuery,
          url: data.AbstractURL,
          snippet: data.AbstractText
        });
      }
      for (const topic of data.RelatedTopics || []) {
        if (results.length >= limit) break;
        if (topic.FirstURL && topic.Text) {
          results.push({
            title: topic.Text.split(' - ')[0] || cleanQuery,
            url: topic.FirstURL,
            snippet: topic.Text
          });
        } else if (Array.isArray(topic.Topics)) {
          for (const sub of topic.Topics) {
            if (results.length >= limit) break;
            if (sub.FirstURL && sub.Text) {
              results.push({
                title: sub.Text.split(' - ')[0] || cleanQuery,
                url: sub.FirstURL,
                snippet: sub.Text
              });
            }
          }
        }
      }
    }

    res.json({ query: cleanQuery, provider: 'duckduckgo', results: results.slice(0, limit) });
  } catch (err) {
    res.status(502).json({
      error: { message: err instanceof Error ? err.message : String(err), type: 'llmwand_search_failed' }
    });
  }
});

// ==================== NATIVE ANTHROPIC GATEWAY (CLAUDE CODE) ====================

app.post('/v1/messages', requireVirtualKey, async (req, res) => {
  const body = req.body as AnthropicMessagesRequest;
  const agent = (req.headers['user-agent'] as string) || 'claude-code';
  await handleAnthropicMessages(body, res, bridge, agent);
});

app.post('/v1/messages/count_tokens', requireVirtualKey, (req, res) => {
  const body = req.body as AnthropicMessagesRequest;
  const oai = anthropicToOpenAI(body);
  const analysis = bridge.analyze(oai);
  res.json({ input_tokens: analysis.estimatedInputTokens });
});

// ==================== USER GUI CONTROL API ====================

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'LLMWand Middle Bridge', version: APP_VERSION });
});

app.get('/api/updates/check', async (_req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  const info = await checkForAppUpdates(APP_VERSION, catalog.version, isPro, false);
  res.json(info);
});

app.post('/api/updates/refresh', async (_req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  await syncGlobalCatalog(catalog, catalogPath);
  const info = await checkForAppUpdates(APP_VERSION, catalog.version, isPro, true);
  res.json(info);
});

app.get('/api/master-key', (_req, res) => {
  res.json({
    masterKey: vault.getMasterKey(),
    openaiBaseUrl: `http://${HOST}:${PORT}/v1`,
    anthropicBaseUrl: `http://${HOST}:${PORT}`
  });
});

app.post('/api/models/toggle', (req, res) => {
  const { providerId, modelId, enabled } = req.body as {
    providerId?: string;
    modelId?: string;
    enabled?: boolean;
  };
  if (!providerId?.trim() || !modelId?.trim() || typeof enabled !== 'boolean') {
    res.status(400).json({ ok: false, error: 'providerId, modelId, and enabled (boolean) are required.' });
    return;
  }
  const disabledModels = bridge.setModelEnabled(providerId.trim(), modelId.trim(), enabled);
  res.json({ ok: true, disabledModels });
});

app.get('/api/settings', (_req, res) => {
  res.json(buildSettingsResponse());
});

app.patch('/api/settings', async (req, res) => {
  const patch = req.body as Partial<RuntimeSettings>;
  if (patch.contextDietEnabled === true) {
    const allowed = await licenseManager.hasFeature('context_diet');
    if (!allowed) {
      res.status(403).json({
        error: 'Context Diet Prompt Compressor requires an active LLMWand Pro license.'
      });
      return;
    }
  }
  if (patch.strategy === 'smartest') {
    const status = await licenseManager.getCurrentStatus();
    if (status.tier === 'free') {
      res.status(403).json({
        requiresPro: true,
        error: 'Smartest / Smart Capability Hiring routing requires an active LLMWand Pro license.'
      });
      return;
    }
  }
  bridge.updateSettings(patch);
  res.json(buildSettingsResponse());
});

app.post('/api/diet/preview', (req, res) => {
  const { input } = req.body as { input?: string };
  const raw = typeof input === 'string' ? input : '';
  if (!raw.trim()) {
    res.status(400).json({ error: 'Paste a sample prompt, log, or messages JSON array to preview.' });
    return;
  }

  let isMessagesArray = false;
  let originalMessages = [] as import('./types.js').ChatMessage[];

  if (raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((m) => m && typeof m.role === 'string')) {
        isMessagesArray = true;
        originalMessages = parsed as import('./types.js').ChatMessage[];
      }
    } catch {
      isMessagesArray = false;
    }
  }

  const messagesToCompress: import('./types.js').ChatMessage[] = isMessagesArray
    ? originalMessages
    : [
        { role: 'system', content: '' },
        { role: 'tool', content: raw },
        { role: 'user', content: '' },
        { role: 'assistant', content: '' },
        { role: 'user', content: '' }
      ];

  const compressed = compressMessagesForDiet(messagesToCompress, true);

  const originalChars = isMessagesArray
    ? JSON.stringify(originalMessages).length
    : raw.length;
  const previewText = isMessagesArray
    ? JSON.stringify(compressed, null, 2)
    : typeof compressed[1]?.content === 'string'
      ? compressed[1].content
      : raw;
  const compressedChars = previewText.length;

  const originalTokens = Math.max(1, Math.ceil(originalChars / 3.5));
  const compressedTokens = Math.max(1, Math.ceil(compressedChars / 3.5));
  const savedTokens = Math.max(0, originalTokens - compressedTokens);
  const savedPercent =
    originalTokens > 0 ? Number(((savedTokens / originalTokens) * 100).toFixed(1)) : 0;

  res.json({
    originalTokens,
    compressedTokens,
    savedTokens,
    savedPercent,
    previewText: previewText.slice(0, 4000)
  });
});

app.get('/api/announcements', async (_req, res) => {
  const remote = await fetchActiveAnnouncementsFromSupabase();
  if (remote !== null) {
    licenseManager.replaceAnnouncements(remote);
    res.json({ announcements: remote, source: 'supabase' });
    return;
  }
  res.json({ announcements: licenseManager.getAnnouncements(true), source: 'local' });
});

// ==================== CUSTOM ROUTING RULES (PRO-GATED) ====================

const VALID_RULE_TASKS = new Set<CustomRuleTask>(['all', 'coding', 'reasoning', 'fast', 'vision']);

app.get('/api/rules', async (_req, res) => {
  const status = await licenseManager.getCurrentStatus();
  res.json({
    rules: bridge.settings.customRules,
    isPro: status.tier !== 'free'
  });
});

app.post('/api/rules', async (req, res) => {
  const status = await licenseManager.getCurrentStatus();
  if (status.tier === 'free') {
    res.status(403).json({
      ok: false,
      requiresPro: true,
      error: 'Custom Routing Rules require an active LLMWand Pro license.'
    });
    return;
  }

  const { name, matchTask, targetProviderId, targetModelId, enabled } = req.body as Partial<CustomRoutingRule>;
  if (!name?.trim() || !targetProviderId?.trim()) {
    res.status(400).json({ ok: false, error: 'Rule name and targetProviderId are required.' });
    return;
  }
  const task: CustomRuleTask =
    matchTask && VALID_RULE_TASKS.has(matchTask) ? matchTask : 'all';

  const rule: CustomRoutingRule = {
    id: randomUUID(),
    name: name.trim(),
    matchTask: task,
    targetProviderId: targetProviderId.trim(),
    ...(targetModelId?.trim() ? { targetModelId: targetModelId.trim() } : {}),
    enabled: enabled !== false
  };

  bridge.setCustomRules([...bridge.settings.customRules, rule]);
  res.status(201).json({ ok: true, rule, rules: bridge.settings.customRules });
});

app.patch('/api/rules/:id', async (req, res) => {
  const patch = req.body as Partial<CustomRoutingRule>;
  const existing = bridge.settings.customRules.find((r) => r.id === req.params.id);
  if (!existing) {
    res.status(404).json({ ok: false, error: 'Rule not found.' });
    return;
  }

  if (patch.enabled === true || patch.matchTask || patch.targetProviderId || patch.targetModelId !== undefined || patch.name) {
    const status = await licenseManager.getCurrentStatus();
    if (status.tier === 'free') {
      res.status(403).json({
        ok: false,
        requiresPro: true,
        error: 'Custom Routing Rules require an active LLMWand Pro license.'
      });
      return;
    }
  }

  const updated: CustomRoutingRule = {
    ...existing,
    ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
    ...(patch.matchTask && VALID_RULE_TASKS.has(patch.matchTask) ? { matchTask: patch.matchTask } : {}),
    ...(patch.targetProviderId?.trim() ? { targetProviderId: patch.targetProviderId.trim() } : {}),
    ...(patch.targetModelId !== undefined
      ? patch.targetModelId.trim()
        ? { targetModelId: patch.targetModelId.trim() }
        : { targetModelId: undefined }
      : {}),
    ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {})
  };

  const next = bridge.settings.customRules.map((r) => (r.id === updated.id ? updated : r));
  bridge.setCustomRules(next);
  res.json({ ok: true, rule: updated, rules: next });
});

app.delete('/api/rules/:id', (req, res) => {
  const before = bridge.settings.customRules.length;
  const next = bridge.settings.customRules.filter((r) => r.id !== req.params.id);
  if (next.length === before) {
    res.status(404).json({ ok: false, error: 'Rule not found.' });
    return;
  }
  bridge.setCustomRules(next);
  res.json({ ok: true, rules: next });
});

// ==================== 1-CLICK AGENT AUTO-INJECTOR (PRO-GATED) ====================

function backupIfExists(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const backupPath = `${filePath}.bak`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

app.post('/api/agents/inject', async (req, res) => {
  const status = await licenseManager.getCurrentStatus();
  if (status.tier === 'free') {
    res.status(403).json({
      ok: false,
      requiresPro: true,
      error: '1-Click Agent Auto-Injector requires an active LLMWand Pro license.'
    });
    return;
  }

  const { agent } = req.body as { agent?: string };
  const home = os.homedir();
  const baseHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  const openaiBaseUrl = `http://${baseHost}:${PORT}/v1`;
  const anthropicBaseUrl = `http://${baseHost}:${PORT}`;
  const masterKey = vault.getMasterKey();

  try {
    if (agent === 'claude-code') {
      const targetPath = path.join(home, '.claude', 'settings.json');
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const backupPath = backupIfExists(targetPath);

      let current: Record<string, any> = {};
      if (fs.existsSync(targetPath)) {
        const raw = fs.readFileSync(targetPath, 'utf8').trim();
        if (raw) current = JSON.parse(raw);
      }
      current.env = {
        ...(current.env && typeof current.env === 'object' ? current.env : {}),
        ANTHROPIC_BASE_URL: anthropicBaseUrl,
        ANTHROPIC_AUTH_TOKEN: masterKey,
        ANTHROPIC_API_KEY: ''
      };
      fs.writeFileSync(targetPath, JSON.stringify(current, null, 2));
      res.json({ ok: true, agent, path: targetPath, backupPath });
      return;
    }

    if (agent === 'continue') {
      const targetPath = path.join(home, '.continue', 'config.json');
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const backupPath = backupIfExists(targetPath);

      let current: Record<string, any> = {};
      if (fs.existsSync(targetPath)) {
        const raw = fs.readFileSync(targetPath, 'utf8').trim();
        if (raw) current = JSON.parse(raw);
      }
      const existingModels = Array.isArray(current.models) ? current.models : [];
      const entry = {
        title: 'LLMWand Auto Coding',
        provider: 'openai',
        model: 'auto:coding',
        apiBase: openaiBaseUrl,
        apiKey: masterKey
      };
      const idx = existingModels.findIndex((m: any) => m?.title === 'LLMWand Auto Coding');
      if (idx !== -1) existingModels[idx] = entry;
      else existingModels.unshift(entry);
      current.models = existingModels;

      fs.writeFileSync(targetPath, JSON.stringify(current, null, 2));
      res.json({ ok: true, agent, path: targetPath, backupPath });
      return;
    }

    if (agent === 'aider') {
      const targetPath = path.join(home, '.aider.conf.yml');
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const backupPath = backupIfExists(targetPath);

      const startMarker = '# BEGIN LLMWAND';
      const endMarker = '# END LLMWAND';
      const block = [
        startMarker,
        `openai-api-base: ${openaiBaseUrl}`,
        `openai-api-key: ${masterKey}`,
        'model: openai/auto:coding',
        endMarker
      ].join('\n');

      let existing = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : '';
      const markerRegex = new RegExp(`${startMarker}[\\s\\S]*?${endMarker}\\n?`, 'g');
      existing = existing.replace(markerRegex, '').trimEnd();
      const next = existing ? `${existing}\n\n${block}\n` : `${block}\n`;
      fs.writeFileSync(targetPath, next);
      res.json({ ok: true, agent, path: targetPath, backupPath });
      return;
    }

    res.status(400).json({
      ok: false,
      error: `Auto-inject is supported for: claude-code, continue, aider.`
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: `Failed to inject config: ${msg}` });
  }
});

app.post('/api/discovery/refresh', async (_req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  await discoverLocalModels(catalog.providers, isPro ? bridge.settings.meshNodes : []);
  res.json({ refreshed: true });
});

// ==================== LAN COMPUTE MESH (PRO-GATED) ====================

app.get('/api/mesh', async (_req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  if (!isPro) {
    res.json({ nodes: [], isPro: false });
    return;
  }
  const statuses = await discoverMeshNodes(catalog.providers, bridge.settings.meshNodes);
  res.json({ nodes: statuses, isPro: true });
});

app.post('/api/mesh', async (req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  if (!isPro) {
    res.status(403).json({
      ok: false,
      error: 'LAN Compute Mesh requires LLMWand Pro.',
      requiresPro: true
    });
    return;
  }
  const { name, baseUrl, enabled } = req.body as Partial<MeshNode>;
  if (!name?.trim() || !baseUrl?.trim()) {
    res.status(400).json({ ok: false, error: 'Mesh node name and baseUrl are required.' });
    return;
  }
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || randomUUID().slice(0, 8);
  const node: MeshNode = {
    id: slug,
    name: name.trim(),
    baseUrl: baseUrl.trim().replace(/\/$/, ''),
    enabled: enabled !== false
  };
  const next = bridge.settings.meshNodes.filter((n) => n.id !== node.id);
  next.push(node);
  bridge.setMeshNodes(next);
  const statuses = await discoverMeshNodes(catalog.providers, next);
  res.status(201).json({ ok: true, node, nodes: statuses });
});

app.delete('/api/mesh/:id', async (req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  if (!isPro) {
    res.status(403).json({
      ok: false,
      error: 'LAN Compute Mesh requires LLMWand Pro.',
      requiresPro: true
    });
    return;
  }
  const before = bridge.settings.meshNodes.length;
  const next = bridge.settings.meshNodes.filter((n) => n.id !== req.params.id);
  if (next.length === before) {
    res.status(404).json({ ok: false, error: 'Mesh node not found.' });
    return;
  }
  bridge.setMeshNodes(next);
  const idx = catalog.providers.findIndex((p) => p.id === `mesh-${req.params.id}`);
  if (idx !== -1) catalog.providers.splice(idx, 1);
  res.json({ ok: true, nodes: next });
});

app.get('/api/catalog', (_req, res) => {
  const keyUsageMap = telemetry.getAllKeyUsage();
  const allMasked = vault.listMaskedProviderKeys().map((k) => ({
    ...k,
    usage: keyUsageMap[k.id] || {
      keyId: k.id,
      rpmUsed: 0,
      rpdUsed: 0,
      tpmUsed: 0,
      tpdUsed: 0,
      cooldownUntil: 0,
      onCooldown: false
    }
  }));
  const keysByProvider = new Map<string, typeof allMasked>();
  for (const k of allMasked) {
    const arr = keysByProvider.get(k.providerId) || [];
    arr.push(k);
    keysByProvider.set(k.providerId, arr);
  }

  const allProviders = bridge.getAllProviders();

  const enrich = (p: ProviderSpec) => {
    const pKeys = keysByProvider.get(p.id) || [];
    const activeKeys = pKeys.filter((k) => k.enabled);
    const hasIssue = pKeys.some((k) => k.lastCheckStatus === 'error') || telemetry.isProviderOnCooldown(p.id);
    return {
      ...p,
      enabled: p.enabled !== false,
      configured: p.authType === 'keyless' || pKeys.length > 0,
      keyCount: pKeys.length,
      activeKeyCount: activeKeys.length,
      keys: pKeys,
      keyPreview: pKeys[0]?.keyPreview,
      hasIssue,
      providerOnCooldown: telemetry.isProviderOnCooldown(p.id),
      models: p.models.map((m) => ({
        ...m,
        health: telemetry.getHealth(p.id, m.id),
        reliability: telemetry.getReliabilityScore(p.id, m.id)
      }))
    };
  };

  const keylessTab = allProviders.filter((p) => p.authType === 'keyless').map(enrich);
  const byokTab = allProviders.filter((p) => p.authType === 'bearer').map(enrich);

  res.json({
    version: catalog.version,
    updatedAt: catalog.updatedAt,
    stats: {
      totalProviders: allProviders.length,
      configuredProviders: byokTab.filter((p) => p.configured).length + keylessTab.length,
      totalKeys: allMasked.length
    },
    keylessTab,
    byokTab
  });
});

// ==================== SMART +ADD KEY & LIVE AUTO-FETCH ====================

app.post('/api/keys/discover', async (req, res) => {
  const { providerId, apiKey, apiKeys, accountId, label, saveImmediately } = req.body as {
    providerId?: string;
    apiKey?: string;
    apiKeys?: string[];
    accountId?: string;
    label?: string;
    saveImmediately?: boolean;
  };

  const keyList = (Array.isArray(apiKeys) && apiKeys.length > 0 ? apiKeys : apiKey ? [apiKey] : [])
    .map((k) => k.trim())
    .filter(Boolean);

  if (!providerId || keyList.length === 0) {
    res.status(400).json({ ok: false, error: 'Select a provider and paste at least one API key.' });
    return;
  }

  const provider = bridge.getAllProviders().find((p) => p.id === providerId);
  if (!provider) {
    res.status(404).json({ ok: false, error: `Provider '${providerId}' not found.` });
    return;
  }

  // Enforce Free-tier cap of 5 active BYOK providers
  const activeByokProviders = new Set(
    vault
      .getAllProviderKeysRaw()
      .filter((k) => k.enabled)
      .map((k) => k.providerId)
  );
  if (
    provider.authType === 'bearer' &&
    !activeByokProviders.has(providerId) &&
    activeByokProviders.size >= FREE_TIER_MAX_ACTIVE_BYOK_PROVIDERS
  ) {
    const licStatus = await licenseManager.getCurrentStatus();
    if (licStatus.tier === 'free') {
      res.status(403).json({
        ok: false,
        requiresPro: true,
        error: `Free tier supports up to ${FREE_TIER_MAX_ACTIVE_BYOK_PROVIDERS} active BYOK providers. Upgrade to LLMWand Pro for unlimited providers.`
      });
      return;
    }
  }

  // Enforce Pro multi-key pool gate if adding > 1 key to a provider
  const existingCount = vault.getKeysForProvider(providerId).length;
  if (keyList.length > 1 || existingCount >= 1) {
    const canMulti = await licenseManager.hasFeature('multi_key_pool');
    if (!canMulti && (keyList.length > 1 || (existingCount >= 1 && !vault.getKeysForProvider(providerId).some((k) => k.apiKey === keyList[0])))) {
      res.status(403).json({
        ok: false,
        requiresPro: true,
        error: 'Adding multiple rotating keys per provider requires LLMWand Pro. Activate a license key to unlock Multi-Key Pools.'
      });
      return;
    }
  }

  // Verify and auto-fetch live models using the first pasted key
  const discovery = await discoverModelsForKey(provider, keyList[0], accountId);
  if (!discovery.ok) {
    res.status(400).json(discovery);
    return;
  }

  // Merge newly discovered models into provider catalog
  mergeDiscoveredIntoProvider(provider, discovery.models);
  if (!provider.isCustom) {
    saveCatalogToDisk();
  } else {
    vault.addCustomProvider(provider);
  }

  const savedKeys = [];
  if (saveImmediately !== false) {
    for (let i = 0; i < keyList.length; i++) {
      const k = vault.addProviderKey({
        providerId,
        apiKey: keyList[i],
        accountId,
        label: keyList.length > 1 ? `${label || provider.name} #${i + 1}` : label,
        allowedModels: null,
        lastCheckStatus: 'healthy',
        lastCheckMessage: discovery.message
      });
      savedKeys.push({
        id: k.id,
        providerId: k.providerId,
        label: k.label,
        keyPreview: `${k.apiKey.slice(0, 6)}...${k.apiKey.slice(-4)}`
      });
    }
  }

  res.json({
    ...discovery,
    providerId: provider.id,
    providerName: provider.name,
    savedKeys
  });
});

// Add custom OpenAI-compatible endpoint + auto-fetch its models
app.post('/api/keys/custom-endpoint', async (req, res) => {
  const canCustom = await licenseManager.hasFeature('custom_endpoints');
  if (!canCustom) {
    res.status(403).json({
      ok: false,
      requiresPro: true,
      error: 'Custom OpenAI-compatible endpoints require an active LLMWand Pro license.'
    });
    return;
  }

  const { name, baseUrl, apiKey, label } = req.body as {
    name?: string;
    baseUrl?: string;
    apiKey?: string;
    label?: string;
  };
  if (!name?.trim() || !baseUrl?.trim()) {
    res.status(400).json({ ok: false, error: 'Endpoint name and Base URL are required.' });
    return;
  }

  const slug = `custom-${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`;

  const customProvider: ProviderSpec = {
    id: slug,
    name: name.trim(),
    category: 'custom',
    authType: apiKey?.trim() ? 'bearer' : 'keyless',
    baseUrl: baseUrl.trim().replace(/\/$/, ''),
    apiKeyUrl: baseUrl.trim(),
    requiresCard: false,
    trainsOnData: false,
    byokSteps: ['Custom OpenAI-compatible endpoint configured by user.'],
    limits: { rpm: 60, rpd: 5000, tpm: 250000, tpd: 10000000 },
    models: [],
    enabled: true,
    isCustom: true
  };

  const discovery = await discoverModelsForKey(customProvider, apiKey || '', undefined);
  if (!discovery.ok && apiKey?.trim()) {
    res.status(400).json(discovery);
    return;
  }

  mergeDiscoveredIntoProvider(customProvider, discovery.models);
  vault.addCustomProvider(customProvider);

  const savedKeys = [];
  if (apiKey?.trim()) {
    const saved = vault.addProviderKey({
      providerId: customProvider.id,
      apiKey: apiKey.trim(),
      label: label || customProvider.name,
      allowedModels: null,
      lastCheckStatus: 'healthy',
      lastCheckMessage: discovery.message
    });
    savedKeys.push({ id: saved.id, providerId: saved.providerId, label: saved.label });
  }

  res.status(201).json({
    ok: true,
    providerId: customProvider.id,
    providerName: customProvider.name,
    models: discovery.models,
    savedKeys,
    message: `Custom endpoint '${customProvider.name}' connected (${discovery.models.length} models fetched).`
  });
});

// Update "Which models should this key serve?" allowlist
app.patch('/api/keys/:keyId/models', (req, res) => {
  const { allowedModels } = req.body as { allowedModels: string[] | null };
  const updated = vault.updateKeyAllowedModels(req.params.keyId, allowedModels);
  if (!updated) {
    res.status(404).json({ error: 'Key not found.' });
    return;
  }
  res.json({
    ok: true,
    id: updated.id,
    allowedModels: updated.allowedModels
  });
});

app.patch('/api/keys/:keyId/toggle', async (req, res) => {
  const existing = vault.getAllProviderKeysRaw().find((k) => k.id === req.params.keyId);
  if (!existing) {
    res.status(404).json({ error: 'Key not found.' });
    return;
  }
  if (!existing.enabled) {
    const activeByokProviders = new Set(
      vault
        .getAllProviderKeysRaw()
        .filter((k) => k.enabled)
        .map((k) => k.providerId)
    );
    if (
      !activeByokProviders.has(existing.providerId) &&
      activeByokProviders.size >= FREE_TIER_MAX_ACTIVE_BYOK_PROVIDERS
    ) {
      const licStatus = await licenseManager.getCurrentStatus();
      if (licStatus.tier === 'free') {
        res.status(403).json({
          ok: false,
          requiresPro: true,
          error: `Free tier supports up to ${FREE_TIER_MAX_ACTIVE_BYOK_PROVIDERS} active BYOK providers. Upgrade to LLMWand Pro for unlimited providers.`
        });
        return;
      }
    }
  }
  const updated = vault.toggleProviderKey(req.params.keyId);
  if (!updated) {
    res.status(404).json({ error: 'Key not found.' });
    return;
  }
  res.json({ ok: true, id: updated.id, enabled: updated.enabled });
});

app.delete('/api/keys/id/:keyId', (req, res) => {
  res.json({ removed: vault.deleteKeyById(req.params.keyId) });
});

app.delete('/api/keys/:providerId', (req, res) => {
  const isCustom = vault.getCustomProviders().some((p) => p.id === req.params.providerId);
  if (isCustom) {
    res.json({ removed: vault.deleteCustomProvider(req.params.providerId) });
    return;
  }
  res.json({ removed: vault.deleteKeysByProvider(req.params.providerId) });
});

// Parallel health ping of all saved keys ("Check all")
app.post('/api/keys/check-all', async (_req, res) => {
  const rawKeys = vault.getAllProviderKeysRaw();
  const providers = bridge.getAllProviders();

  const results = await Promise.all(
    rawKeys.map(async (k) => {
      const provider = providers.find((p) => p.id === k.providerId);
      if (!provider) return { id: k.id, providerId: k.providerId, ok: false, message: 'Provider missing' };
      const check = await discoverModelsForKey(provider, k.apiKey, k.accountId);
      vault.updateKeyHealth(k.id, check.ok ? 'healthy' : 'error', check.ok ? check.message : check.error || 'Failed');
      if (check.ok && check.models.length > 0) {
        mergeDiscoveredIntoProvider(provider, check.models);
      }
      return {
        id: k.id,
        providerId: k.providerId,
        ok: check.ok,
        latencyMs: check.latencyMs,
        message: check.ok ? check.message : check.error
      };
    })
  );
  saveCatalogToDisk();
  res.json({ checked: results.length, results });
});

// Bulk import (.env or .json)
app.post('/api/keys/import', async (req, res) => {
  const { content, format } = req.body as { content?: string; format?: 'env' | 'json' };
  if (!content?.trim()) {
    res.status(400).json({ error: 'Paste file contents to import.' });
    return;
  }

  let imported = 0;
  const matchedProviders: string[] = [];

  if (format === 'json' || content.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(content);
      const list = Array.isArray(parsed.keys) ? parsed.keys : Array.isArray(parsed) ? parsed : [];
      for (const item of list) {
        if (item.providerId && item.apiKey && !String(item.apiKey).includes('...')) {
          vault.addProviderKey({
            providerId: item.providerId,
            apiKey: item.apiKey,
            accountId: item.accountId,
            label: item.label || 'Imported Key',
            allowedModels: Array.isArray(item.allowedModels) ? item.allowedModels : null
          });
          imported += 1;
          matchedProviders.push(item.providerId);
        }
      }
    } catch {
      res.status(400).json({ error: 'Invalid JSON file format.' });
      return;
    }
  } else {
    // Parse .env KEY=VALUE pairs
    const envLookup: Record<string, string> = {
      GROQ_API_KEY: 'groq',
      OPENROUTER_API_KEY: 'openrouter',
      GEMINI_API_KEY: 'google',
      GOOGLE_API_KEY: 'google',
      MISTRAL_API_KEY: 'mistral',
      NVIDIA_API_KEY: 'nvidia',
      COHERE_API_KEY: 'cohere',
      CLOUDFLARE_API_KEY: 'cloudflare',
      CLOD_API_KEY: 'clod'
    };
    const lines = content.split(/\r?\n/);
    let cfAccount = '';
    for (const line of lines) {
      const m = line.match(/^\s*CLOUDFLARE_ACCOUNT_ID\s*=\s*["']?([^"'#\s]+)["']?/);
      if (m) cfAccount = m[1];
    }
    for (const line of lines) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*["']?([^"'#\s]+)["']?/);
      if (!m) continue;
      const [, envKey, val] = m;
      const providerId = envLookup[envKey];
      if (providerId && val) {
        vault.addProviderKey({
          providerId,
          apiKey: val,
          accountId: providerId === 'cloudflare' ? cfAccount || undefined : undefined,
          label: `Imported (${envKey})`,
          allowedModels: null
        });
        imported += 1;
        matchedProviders.push(providerId);
      }
    }
  }

  res.json({ ok: true, imported, providers: Array.from(new Set(matchedProviders)) });
});

app.get('/api/keys/export', (req, res) => {
  const includeSecrets = req.query.secrets === 'true';
  res.json(vault.exportConfig(includeSecrets));
});

app.get('/api/keys', (_req, res) => {
  const keyUsageMap = telemetry.getAllKeyUsage();
  const keys = vault.listMaskedProviderKeys().map((k) => ({
    ...k,
    usage: keyUsageMap[k.id] || {
      keyId: k.id,
      rpmUsed: 0,
      rpdUsed: 0,
      tpmUsed: 0,
      tpdUsed: 0,
      cooldownUntil: 0,
      onCooldown: false
    }
  }));
  res.json({ keys });
});

// ==================== VIRTUAL KEYS & ANALYTICS ====================

app.get('/api/virtual-keys', (_req, res) => {
  res.json({ keys: vault.listVirtualKeys() });
});

app.post('/api/virtual-keys', async (req, res) => {
  const isPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  if (!isPro) {
    res.status(403).json({
      ok: false,
      error: 'Team Virtual Keys and daily quota caps require LLMWand Pro.',
      requiresPro: true
    });
    return;
  }
  const { name, dailyRequestLimit, dailyTokenLimit } = req.body as {
    name?: string;
    dailyRequestLimit?: number;
    dailyTokenLimit?: number;
  };
  res.status(201).json(
    vault.createVirtualKey(name || 'Client App Key', {
      dailyRequestLimit,
      dailyTokenLimit
    })
  );
});

app.delete('/api/virtual-keys/:id', (req, res) => {
  res.json({ revoked: vault.revokeVirtualKey(req.params.id) });
});

app.get('/api/analytics', async (_req, res) => {
  const summary = telemetry.getSummary();
  const radar = bridge.settings.healthRadarEnabled ? await fetchGlobalHealthRadar() : null;
  if (radar) bridge.setGlobalHealthRadar(radar);
  const degradedProviders = radar
    ? Object.values(radar.providers)
        .filter((p) => p.degraded)
        .map((p) => p.providerId)
    : [];
  res.json({
    ...summary,
    globalRadar: radar
      ? {
          degradedProviders,
          successRate24h: radar.successRate24h,
          dietTokensSaved24h: radar.dietTokensSaved24h
        }
      : null
  });
});

app.post('/api/pressure/clear', (_req, res) => {
  res.json({ cleared: telemetry.clearAllPressure() });
});

// ==================== USER LICENSE ENDPOINTS ====================

app.get('/api/license', async (_req, res) => {
  const status = await licenseManager.getCurrentStatus();
  const flags = licenseManager.getFeatureFlags();
  res.json({ status, featureFlags: flags });
});

app.post('/api/license/activate', async (req, res) => {
  const { licenseKey } = req.body as { licenseKey?: string };
  if (!licenseKey?.trim()) {
    res.status(400).json({ ok: false, error: 'Enter a valid LLMWand License Key.' });
    return;
  }
  const result = await licenseManager.activateLicense(licenseKey);
  res.status(result.ok ? 200 : 400).json(result);
});

app.delete('/api/license', async (_req, res) => {
  licenseManager.deactivateLicense();
  res.json({ ok: true, status: await licenseManager.getCurrentStatus() });
});

// ==================== SEPARATE OWNER ADMIN PORTAL API ====================

app.post('/api/admin/verify', requireAdminPin, (_req, res) => {
  res.json({ ok: true, role: 'owner' });
});

app.get('/api/admin/overview', requireAdminPin, (_req, res) => {
  const licenses = licenseManager.listLicenses();
  const analytics = telemetry.getSummary();
  res.json({
    totalProviders: catalog.providers.length,
    enabledProviders: catalog.providers.filter((p) => p.enabled !== false).length,
    totalLicenses: licenses.length,
    activeProLicenses: licenses.filter((l) => l.active && l.tier !== 'free').length,
    totalRequests: analytics.totalRequests,
    successRate: analytics.successRate,
    activePressureCount: analytics.activePressure.length,
    announcementsActive: licenseManager.getAnnouncements(true).length
  });
});

app.get('/api/admin/providers', requireAdminPin, (_req, res) => {
  res.json({ version: catalog.version, providers: catalog.providers });
});

app.patch('/api/admin/providers/:id/toggle', requireAdminPin, (req, res) => {
  const provider = catalog.providers.find((p) => p.id === req.params.id);
  if (!provider) {
    res.status(404).json({ error: 'Provider not found' });
    return;
  }
  provider.enabled = provider.enabled === false ? true : false;
  saveCatalogToDisk();
  res.json({ id: provider.id, enabled: provider.enabled });
});

app.post('/api/admin/providers', requireAdminPin, (req, res) => {
  const incoming = req.body as Partial<ProviderSpec>;
  if (!incoming.id || !incoming.name || !incoming.baseUrl) {
    res.status(400).json({ error: 'id, name, and baseUrl are required.' });
    return;
  }
  if (catalog.providers.some((p) => p.id === incoming.id)) {
    res.status(409).json({ error: `Provider '${incoming.id}' already exists.` });
    return;
  }
  const created: ProviderSpec = {
    id: incoming.id.toLowerCase().replace(/[^a-z0-9-_]/g, ''),
    name: incoming.name,
    category: incoming.category || (incoming.authType === 'keyless' ? 'cloud_keyless' : 'cloud_byok'),
    authType: incoming.authType || 'bearer',
    baseUrl: incoming.baseUrl,
    apiKeyUrl: incoming.apiKeyUrl || incoming.baseUrl,
    requiresCard: Boolean(incoming.requiresCard),
    trainsOnData: Boolean(incoming.trainsOnData),
    byokSteps: incoming.byokSteps?.length ? incoming.byokSteps : ['Create an API key and paste it here.'],
    limits: incoming.limits || { rpm: 20, rpd: 500, tpm: 100000, tpd: 2000000 },
    models: incoming.models || [],
    enabled: true
  };
  catalog.providers.push(created);
  saveCatalogToDisk();
  res.status(201).json(created);
});

app.delete('/api/admin/providers/:id', requireAdminPin, (req, res) => {
  const idx = catalog.providers.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Provider not found' });
    return;
  }
  catalog.providers.splice(idx, 1);
  saveCatalogToDisk();
  res.json({ deleted: true });
});

// Admin Licenses CRUD
app.get('/api/admin/licenses', requireAdminPin, (_req, res) => {
  res.json({ licenses: licenseManager.listLicenses() });
});

app.post('/api/admin/licenses', requireAdminPin, (req, res) => {
  const { email, tier, maxDevices, expiresAt } = req.body as {
    email?: string;
    tier?: LicenseTier;
    maxDevices?: number;
    expiresAt?: string | null;
  };
  if (!email?.trim()) {
    res.status(400).json({ error: 'User email is required.' });
    return;
  }
  const created = licenseManager.issueLicense({
    email,
    tier: tier || 'pro',
    maxDevices,
    expiresAt
  });
  res.status(201).json(created);
});

app.patch('/api/admin/licenses/:id', requireAdminPin, (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const updated = licenseManager.updateLicense(id, req.body);
  if (!updated) {
    res.status(404).json({ error: 'License not found' });
    return;
  }
  res.json(updated);
});

app.delete('/api/admin/licenses/:id', requireAdminPin, (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  res.json({ deleted: licenseManager.deleteLicense(id) });
});

// Admin Feature Entitlements Matrix
app.get('/api/admin/features', requireAdminPin, (_req, res) => {
  res.json({ features: licenseManager.getFeatureFlags() });
});

app.patch('/api/admin/features/:key', requireAdminPin, (req, res) => {
  const { minTier } = req.body as { minTier: LicenseTier };
  const updated = licenseManager.updateFeatureFlag(req.params.key as FeatureFlagKey, minTier);
  if (!updated) {
    res.status(404).json({ error: 'Feature flag not found' });
    return;
  }
  res.json(updated);
});

// Admin Announcements CRUD
app.get('/api/admin/announcements', requireAdminPin, (_req, res) => {
  res.json({ announcements: licenseManager.getAnnouncements(false) });
});

app.post('/api/admin/announcements', requireAdminPin, (req, res) => {
  const { title, message, severity } = req.body as {
    title?: string;
    message?: string;
    severity?: 'info' | 'warning' | 'release';
  };
  if (!title?.trim() || !message?.trim()) {
    res.status(400).json({ error: 'title and message are required.' });
    return;
  }
  res.status(201).json(licenseManager.addAnnouncement({ title, message, severity: severity || 'info' }));
});

app.patch('/api/admin/announcements/:id/toggle', requireAdminPin, (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const updated = licenseManager.toggleAnnouncement(id);
  if (!updated) {
    res.status(404).json({ error: 'Announcement not found' });
    return;
  }
  res.json(updated);
});

app.delete('/api/admin/announcements/:id', requireAdminPin, (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  res.json({ deleted: licenseManager.deleteAnnouncement(id) });
});

// ==================== CATALOG & CLOUD SYNC ENDPOINTS ====================

app.post('/api/catalog/sync', requireVirtualKey, async (_req, res) => {
  const result = await syncGlobalCatalog(catalog, catalogPath);
  res.json(result);
});

app.post('/api/admin/catalog/sync', requireAdminPin, async (_req, res) => {
  const result = await syncGlobalCatalog(catalog, catalogPath);
  res.json(result);
});

app.post('/api/cloud/catalog/sync', requireAdminPin, async (_req, res) => {
  // Step 1: Sync local catalog.json from the upstream CC0 global feed
  const syncResult = await syncGlobalCatalog(catalog, catalogPath);

  // Step 2: Upsert local catalog providers into public.remote_providers
  // so the Cloud Admin Global Providers tab renders rows from Supabase
  const providers = catalog.providers;
  const payload = providers.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    auth_type: p.authType,
    base_url: p.baseUrl,
    api_key_url: p.apiKeyUrl || p.baseUrl,
    requires_card: p.requiresCard,
    trains_on_data: p.trainsOnData,
    byok_steps: p.byokSteps || [],
    limits: p.limits || {},
    models: p.models || [],
    globally_enabled: true,
    updated_at: new Date().toISOString()
  }));

  // Note: The seed SQL script (seed-providers.sql) can be run in Supabase SQL Editor
  // to populate remote_providers. The /api/cloud/catalog/sync endpoint acknowledges
  // the sync but the actual DB upsert requires the service_role key or running
  // seed-providers.sql manually. For now, we return the sync result.
  res.json({ ok: true, sync: syncResult, note: 'Run seed-providers.sql in Supabase to populate remote_providers' });
});

app.post('/api/cloud/sync', requireAdminPin, async (_req, res) => {
  const result = await syncFromSupabaseCloud(catalog, catalogPath, {
    applyFeatureFlags: (f) => licenseManager.replaceFeatureFlags(f),
    applyAnnouncements: (a) => licenseManager.replaceAnnouncements(a)
  });
  res.json(result);
});

// ==================== SERVE BUILT USER GUI ONLY (NEVER ADMIN) ====================

const webDist = path.resolve(process.cwd(), 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/v1')) return next();
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

// ==================== BOOT ====================

async function start() {
  await maybeAutoSyncOnStartup(catalog, catalogPath);
  await syncFromSupabaseCloud(catalog, catalogPath, {
    applyFeatureFlags: (f) => licenseManager.replaceFeatureFlags(f),
    applyAnnouncements: (a) => licenseManager.replaceAnnouncements(a)
  });
  const bootIsPro = (await licenseManager.getCurrentStatus()).tier !== 'free';
  await discoverLocalModels(catalog.providers, bootIsPro ? bridge.settings.meshNodes : []);
  const hydratedTokens = hydrateDietTelemetry();
  telemetry.setHydratedDietTokens(hydratedTokens);
  void checkForAppUpdates(APP_VERSION, catalog.version, bootIsPro, false);
  if (hydratedTokens > 0) {
    console.log(`[ContextDiet] Hydrated ${hydratedTokens} saved tokens from persistent SQLite store.`);
  }
  app.listen(PORT, HOST, () => {
    console.log('\n======================================================');
    console.log('  LLMWand v0.3 — Middle Bridge + Live Auto-Discovery');
    console.log('======================================================');
    console.log(`  OpenAI Base URL:    http://${HOST}:${PORT}/v1`);
    console.log(`  Anthropic Base URL: http://${HOST}:${PORT}`);
    console.log(`  Master Virtual Key: ${vault.getMasterKey()}`);
    console.log(`  User GUI (dev):     http://127.0.0.1:5173`);
    console.log(`  Owner Admin (dev):  http://127.0.0.1:5174  (npm run dev:admin)`);
    console.log(`  Owner Admin PIN:    ${ADMIN_PIN}`);
    console.log('======================================================\n');
  });
}

start();
