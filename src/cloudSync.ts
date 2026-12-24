import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  AnnouncementItem,
  Catalog,
  FeatureFlagConfig,
  FeatureFlagKey,
  GlobalHealthRadarSummary,
  GlobalRadarEntry,
  LicenseTier,
  ProviderSpec
} from './types.js';

export interface CloudSyncSummary {
  configured: boolean;
  ok: boolean;
  providersSynced: number;
  featureFlagsSynced: number;
  announcementsSynced: number;
  syncedAt: string;
  error?: string;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_ANON_KEY?.trim());
}

/**
 * Pulls live Owner-managed Remote Providers, Feature Flags, and Broadcast Announcements
 * from Supabase using only the public anon key (strict read-only RLS).
 * Gracefully no-ops when SUPABASE_URL is unset so offline/local installs work identically.
 */
let cachedAnnouncements: { url: string; items: AnnouncementItem[]; fetchedAt: number } | null = null;
const ANNOUNCEMENTS_CACHE_TTL_MS = 15_000;

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseNotes: string;
  downloadUrl: string;
  catalogVersion: string;
  lastChecked: string;
  isPro: boolean;
}

let cachedUpdateInfo: { info: AppUpdateInfo; fetchedAt: number } | null = null;
const UPDATE_CHECK_CACHE_TTL_MS = 60 * 60 * 1000;

function isNewerVersion(latest: string, current: string): boolean {
  const clean = (v: string) => v.trim().replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const a = clean(latest);
  const b = clean(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

/**
 * Checks latest app release info from Supabase `feature_flags` (`key = 'app_release'`)
 * with optional fallback to GitHub Releases API.
 */
export async function checkForAppUpdates(
  currentVersion: string,
  catalogVersion: string,
  isPro: boolean,
  force = false
): Promise<AppUpdateInfo> {
  const now = Date.now();
  if (!force && cachedUpdateInfo && now - cachedUpdateInfo.fetchedAt < UPDATE_CHECK_CACHE_TTL_MS) {
    return {
      ...cachedUpdateInfo.info,
      catalogVersion,
      isPro
    };
  }

  let latestVersion = currentVersion;
  let releaseNotes = '';
  let downloadUrl = `https://github.com/${process.env.LLMWAND_GITHUB_REPO || 'Danish9-tech/llmwand'}/releases/latest`;

  // 1. Check Supabase feature_flags key='app_release'
  const sbUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();
  let resolvedFromSupabase = false;
  if (sbUrl && sbAnon) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(
        `${sbUrl}/rest/v1/feature_flags?select=*&key=eq.app_release&limit=1`,
        {
          headers: {
            apikey: sbAnon,
            Authorization: `Bearer ${sbAnon}`,
            Accept: 'application/json'
          },
          signal: controller.signal
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, any>>;
        const row = Array.isArray(rows) ? rows[0] : undefined;
        const cfg = row?.config ?? row?.metadata;
        const parsed =
          typeof cfg === 'string'
            ? (() => {
                try {
                  return JSON.parse(cfg);
                } catch {
                  return null;
                }
              })()
            : cfg;
        if (parsed && typeof parsed === 'object' && typeof parsed.latest_version === 'string') {
          latestVersion = parsed.latest_version.trim();
          releaseNotes = typeof parsed.release_notes === 'string' ? parsed.release_notes : '';
          if (typeof parsed.download_url === 'string' && parsed.download_url.trim()) {
            downloadUrl = parsed.download_url.trim();
          }
          resolvedFromSupabase = true;
        }
      }
    } catch {
      // fall through to GitHub Releases fallback
    } finally {
      clearTimeout(timer);
    }
  }

  // 2. Fallback to GitHub Releases API if configured / not resolved
  const ghRepo = process.env.LLMWAND_GITHUB_REPO?.trim() || 'Danish9-tech/llmwand';
  if (!resolvedFromSupabase && ghRepo) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`https://api.github.com/repos/${ghRepo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'LLMWand-UpdateChecker'
        },
        signal: controller.signal
      });
      if (res.ok) {
        const rel = (await res.json()) as {
          tag_name?: string;
          body?: string;
          html_url?: string;
        };
        if (rel.tag_name) {
          latestVersion = rel.tag_name.replace(/^v/i, '').trim();
          releaseNotes = (rel.body || '').slice(0, 280);
          if (rel.html_url) downloadUrl = rel.html_url;
        }
      }
    } catch {
      // Offline / rate-limited — gracefully report current version
    } finally {
      clearTimeout(timer);
    }
  }

  const info: AppUpdateInfo = {
    currentVersion,
    latestVersion,
    updateAvailable: isNewerVersion(latestVersion, currentVersion),
    releaseNotes,
    downloadUrl,
    catalogVersion,
    lastChecked: new Date().toISOString(),
    isPro
  };
  cachedUpdateInfo = { info, fetchedAt: now };
  return info;
}

interface HealthPingPayload {
  provider_id: string;
  status: number;
  latency_ms: number;
  diet_tokens_saved: number;
}

const healthPingQueue: HealthPingPayload[] = [];
let healthPingTimer: NodeJS.Timeout | null = null;
let cachedRadar: { url: string; summary: GlobalHealthRadarSummary; fetchedAt: number } | null = null;
const RADAR_CACHE_TTL_MS = 60_000;

async function flushHealthPingQueue(): Promise<void> {
  healthPingTimer = null;
  if (healthPingQueue.length === 0) return;

  const sbUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();
  if (!sbUrl || !sbAnon) {
    healthPingQueue.length = 0;
    return;
  }

  const batch = healthPingQueue.splice(0, 25);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    await fetch(`${sbUrl}/rest/v1/provider_health_pings`, {
      method: 'POST',
      headers: {
        apikey: sbAnon,
        Authorization: `Bearer ${sbAnon}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify(batch),
      signal: controller.signal
    });
  } catch {
    // Fire-and-forget: never impact routing on telemetry failure
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Anonymous, fire-and-forget batched ping for Waze for Free AI Global Health Radar.
 * Contains NO API keys, NO prompts, NO user IDs.
 */
export function reportHealthPing(
  providerId: string,
  status: number,
  latencyMs: number,
  dietTokensSaved = 0,
  enabled = true
): void {
  if (!enabled || !providerId || providerId === 'none') return;
  const sbUrl = process.env.SUPABASE_URL?.trim();
  const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();
  if (!sbUrl || !sbAnon) return;

  healthPingQueue.push({
    provider_id: providerId,
    status: Math.round(status || 0),
    latency_ms: Math.max(0, Math.round(latencyMs || 0)),
    diet_tokens_saved: Math.max(0, Math.round(dietTokensSaved || 0))
  });

  if (healthPingQueue.length >= 10) {
    if (healthPingTimer) {
      clearTimeout(healthPingTimer);
      healthPingTimer = null;
    }
    void flushHealthPingQueue();
    return;
  }

  if (!healthPingTimer) {
    healthPingTimer = setTimeout(() => {
      void flushHealthPingQueue();
    }, 10_000);
    if (typeof healthPingTimer.unref === 'function') {
      healthPingTimer.unref();
    }
  }
}

/**
 * Calls POST /rest/v1/rpc/get_global_health_radar with a 60s TTL cache.
 * Returns null if Supabase is unconfigured, unreachable, or returns an error.
 */
export async function fetchGlobalHealthRadar(
  ttlMs = RADAR_CACHE_TTL_MS
): Promise<GlobalHealthRadarSummary | null> {
  const sbUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();
  if (!sbUrl || !sbAnon) return null;

  const now = Date.now();
  if (
    ttlMs > 0 &&
    cachedRadar &&
    cachedRadar.url === sbUrl &&
    now - cachedRadar.fetchedAt < ttlMs
  ) {
    return cachedRadar.summary;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${sbUrl}/rest/v1/rpc/get_global_health_radar`, {
      method: 'POST',
      headers: {
        apikey: sbAnon,
        Authorization: `Bearer ${sbAnon}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: '{}',
      signal: controller.signal
    });
    if (!res.ok) return null;

    const raw = (await res.json()) as any;
    const providers: Record<string, GlobalRadarEntry> = {};
    let successRate24h: number | null = null;
    let dietTokensSaved24h: number | null = null;

    const rows: any[] = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.providers)
        ? raw.providers
        : [];

    if (!Array.isArray(raw) && raw && typeof raw === 'object') {
      if (typeof raw.success_rate_24h === 'number' && Number.isFinite(raw.success_rate_24h)) {
        successRate24h = Number(raw.success_rate_24h.toFixed(1));
      }
      if (typeof raw.diet_tokens_saved_24h === 'number' && Number.isFinite(raw.diet_tokens_saved_24h)) {
        dietTokensSaved24h = Math.round(raw.diet_tokens_saved_24h);
      }
    }

    for (const r of rows) {
      if (!r) continue;
      if (
        successRate24h === null &&
        typeof r.success_rate_24h === 'number' &&
        Number.isFinite(r.success_rate_24h)
      ) {
        successRate24h = Number(r.success_rate_24h.toFixed(1));
      }
      if (
        dietTokensSaved24h === null &&
        typeof r.diet_tokens_saved_24h === 'number' &&
        Number.isFinite(r.diet_tokens_saved_24h)
      ) {
        dietTokensSaved24h = Math.round(r.diet_tokens_saved_24h);
      }
      const pid = String(r.provider_id || r.providerId || '').trim();
      if (!pid) continue;
      const failureRate15m = Number(r.failure_rate_15m ?? r.failureRate15m ?? 0) || 0;
      const rate429_15m = Number(r.rate_429_15m ?? r.rate429_15m ?? 0) || 0;
      providers[pid] = {
        providerId: pid,
        failureRate15m,
        rate429_15m,
        avgLatencyMs: Math.round(Number(r.avg_latency_ms ?? r.avgLatencyMs ?? 0) || 0),
        sampleCount: Math.round(Number(r.sample_count ?? r.sampleCount ?? 0) || 0),
        degraded: failureRate15m > 0.5 || rate429_15m > 0.5
      };
    }

    const summary: GlobalHealthRadarSummary = {
      providers,
      successRate24h,
      dietTokensSaved24h,
      fetchedAt: now
    };
    cachedRadar = { url: sbUrl, summary, fetchedAt: now };
    return summary;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lightweight cached fetch of active rows from Supabase `public.announcements`.
 * Returns `null` when Supabase is unconfigured, returns an error, or is unreachable.
 */
export async function fetchActiveAnnouncementsFromSupabase(
  ttlMs = ANNOUNCEMENTS_CACHE_TTL_MS
): Promise<AnnouncementItem[] | null> {
  const sbUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();
  if (!sbUrl || !sbAnon) return null;

  const now = Date.now();
  if (
    ttlMs > 0 &&
    cachedAnnouncements &&
    cachedAnnouncements.url === sbUrl &&
    now - cachedAnnouncements.fetchedAt < ttlMs
  ) {
    return cachedAnnouncements.items;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(
      `${sbUrl}/rest/v1/announcements?select=*&active=eq.true&order=created_at.desc`,
      {
        headers: {
          apikey: sbAnon,
          Authorization: `Bearer ${sbAnon}`,
          Accept: 'application/json'
        },
        signal: controller.signal
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as any[];
    if (!Array.isArray(rows)) return null;
    const syncedAt = new Date().toISOString();
    const mapped: AnnouncementItem[] = rows.map((a) => ({
      id: a.id,
      title: a.title,
      message: a.message,
      severity: a.severity || 'info',
      active: Boolean(a.active),
      createdAt: a.created_at || syncedAt
    }));
    cachedAnnouncements = { url: sbUrl, items: mapped, fetchedAt: now };
    return mapped;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function syncFromSupabaseCloud(
  catalog: Catalog,
  catalogPath: string,
  callbacks: {
    applyFeatureFlags?: (flags: FeatureFlagConfig[]) => void;
    applyAnnouncements?: (items: AnnouncementItem[]) => void;
  } = {}
): Promise<CloudSyncSummary> {
  const syncedAt = new Date().toISOString();
  const sbUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();

  if (!sbUrl || !sbAnon) {
    return {
      configured: false,
      ok: true,
      providersSynced: 0,
      featureFlagsSynced: 0,
      announcementsSynced: 0,
      syncedAt
    };
  }

  const headers = {
    apikey: sbAnon,
    Authorization: `Bearer ${sbAnon}`,
    Accept: 'application/json'
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    const [provRes, flagRes, annRes] = await Promise.all([
      fetch(`${sbUrl}/rest/v1/remote_providers?select=*`, { headers, signal: controller.signal }),
      fetch(`${sbUrl}/rest/v1/feature_flags?select=*`, { headers, signal: controller.signal }),
      fetch(`${sbUrl}/rest/v1/announcements?select=*&active=eq.true&order=created_at.desc`, {
        headers,
        signal: controller.signal
      })
    ]);
    clearTimeout(timer);

    let providersSynced = 0;
    let featureFlagsSynced = 0;
    let announcementsSynced = 0;

    if (provRes.ok) {
      const rows = (await provRes.json()) as any[];
      for (const r of rows) {
        if (!r?.id || !r?.base_url) continue;
        const spec: ProviderSpec = {
          id: r.id,
          name: r.name,
          category: r.category,
          authType: r.auth_type,
          baseUrl: r.base_url,
          apiKeyUrl: r.api_key_url || r.base_url,
          requiresCard: Boolean(r.requires_card),
          trainsOnData: Boolean(r.trains_on_data),
          byokSteps: Array.isArray(r.byok_steps) ? r.byok_steps : [],
          limits: r.limits || { rpm: 20, rpd: 500, tpm: 100000, tpd: 1000000 },
          models: Array.isArray(r.models) ? r.models : [],
          enabled: r.globally_enabled !== false
        };
        const idx = catalog.providers.findIndex((p) => p.id === spec.id);
        if (idx !== -1) catalog.providers[idx] = { ...catalog.providers[idx], ...spec };
        else catalog.providers.push(spec);
        providersSynced += 1;
      }
      if (providersSynced > 0) {
        catalog.updatedAt = syncedAt;
        fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2));
      }
    }

    if (flagRes.ok && callbacks.applyFeatureFlags) {
      const rows = (await flagRes.json()) as any[];
      if (rows.length > 0) {
        const mapped: FeatureFlagConfig[] = rows.map((f) => ({
          key: f.key as FeatureFlagKey,
          label: f.label,
          description: f.description,
          minTier: (f.min_tier as LicenseTier) || 'pro',
          ...(f.config && typeof f.config === 'object' ? { config: f.config } : {})
        }));
        callbacks.applyFeatureFlags(mapped);
        featureFlagsSynced = mapped.length;
      }
    }

    if (annRes.ok && callbacks.applyAnnouncements) {
      const rows = (await annRes.json()) as any[];
      const mapped: AnnouncementItem[] = rows.map((a) => ({
        id: a.id,
        title: a.title,
        message: a.message,
        severity: a.severity || 'info',
        active: Boolean(a.active),
        createdAt: a.created_at || syncedAt
      }));
      callbacks.applyAnnouncements(mapped);
      announcementsSynced = mapped.length;
    }

    console.log(
      `[CloudSync] Synced from Supabase: ${providersSynced} providers, ${featureFlagsSynced} feature flags, ${announcementsSynced} broadcasts.`
    );

    return {
      configured: true,
      ok: true,
      providersSynced,
      featureFlagsSynced,
      announcementsSynced,
      syncedAt
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[CloudSync] Supabase sync skipped: ${msg}`);
    return {
      configured: true,
      ok: false,
      providersSynced: 0,
      featureFlagsSynced: 0,
      announcementsSynced: 0,
      syncedAt,
      error: msg
    };
  }
}

/**
 * Local Node.js verifier for Polar.sh Standard Webhooks (useful for local CLI testing via
 * `polar webhook listen http://127.0.0.1:4100/api/webhooks/polar`).
 */
export function verifyPolarWebhookNode(
  rawBody: Buffer | string,
  webhookId: string,
  webhookTimestamp: string,
  webhookSignature: string,
  secret: string
): boolean {
  const ts = Number(webhookTimestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) return false;

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const signedContent = `${webhookId}.${webhookTimestamp}.${bodyStr}`;

  const keys: Buffer[] = [];
  if (secret.startsWith('whsec_')) {
    keys.push(Buffer.from(secret.slice('whsec_'.length), 'base64'));
  }
  keys.push(Buffer.from(secret, 'utf8'));

  const sigs = webhookSignature
    .split(' ')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('v1,'))
    .map((s) => s.slice(3));

  for (const key of keys) {
    const expected = crypto.createHmac('sha256', key).update(signedContent).digest('base64');
    for (const sig of sigs) {
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    }
  }
  return false;
}
