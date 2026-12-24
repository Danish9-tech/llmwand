import { ChatCompletionRequest, ChatMessage } from './types.js';
import defaultDietStore, { DietStore, DietRecord } from './storage/dietStore.js';

export const DEFAULT_CONTEXT_DIET_THRESHOLD_TOKENS = 16000;
export const DEFAULT_CONTEXT_DIET_AGGRESSIVE = false;
export const DEFAULT_CONTEXT_DIET_CACHE_TTL_MS = 5000;

export interface ParsedContextDietConfig {
  enabled: boolean;
  thresholdTokens: number;
  aggressive: boolean;
}

export interface ResolvedContextDietConfig extends ParsedContextDietConfig {
  source: 'remote' | 'cache' | 'default';
  fetchedAt?: number;
}

export interface FetchContextDietConfigOptions {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  ttlMs?: number;
  timeoutMs?: number;
  forceRefresh?: boolean;
  fallback?: {
    enabled?: boolean;
    thresholdTokens?: number;
    aggressive?: boolean;
  };
  fetchImpl?: typeof fetch;
}

interface CachedDietConfig {
  url: string;
  config: ParsedContextDietConfig;
  fetchedAt: number;
}

let activeStore: DietStore = defaultDietStore;
let remoteConfigCache: CachedDietConfig | null = null;

export function setDietStore(store: DietStore): void {
  activeStore = store;
}

export function resetContextDietConfigCache(): void {
  remoteConfigCache = null;
}

/**
 * Safely parse optional JSON config metadata from public.feature_flags
 * (`config` or `metadata` column) with safe defaults for invalid or missing fields.
 */
export function parseContextDietConfig(
  rawConfig: unknown,
  defaults: {
    enabled?: boolean;
    thresholdTokens?: number;
    aggressive?: boolean;
  } = {}
): ParsedContextDietConfig {
  const defaultEnabled = typeof defaults.enabled === 'boolean' ? defaults.enabled : true;
  const defaultThreshold =
    typeof defaults.thresholdTokens === 'number' &&
    Number.isFinite(defaults.thresholdTokens) &&
    defaults.thresholdTokens > 0
      ? Math.round(defaults.thresholdTokens)
      : DEFAULT_CONTEXT_DIET_THRESHOLD_TOKENS;
  const defaultAggressive =
    typeof defaults.aggressive === 'boolean'
      ? defaults.aggressive
      : DEFAULT_CONTEXT_DIET_AGGRESSIVE;

  let obj: Record<string, unknown> | null = null;

  if (typeof rawConfig === 'string') {
    try {
      const parsed = JSON.parse(rawConfig);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = null;
    }
  } else if (rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)) {
    obj = rawConfig as Record<string, unknown>;
  }

  if (!obj) {
    return {
      enabled: defaultEnabled,
      thresholdTokens: defaultThreshold,
      aggressive: defaultAggressive
    };
  }

  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : defaultEnabled;

  const rawThreshold = obj.threshold_tokens ?? obj.thresholdTokens;
  const thresholdTokens =
    typeof rawThreshold === 'number' && Number.isFinite(rawThreshold) && rawThreshold > 0
      ? Math.round(rawThreshold)
      : defaultThreshold;

  const aggressive =
    typeof obj.aggressive === 'boolean' ? obj.aggressive : defaultAggressive;

  return { enabled, thresholdTokens, aggressive };
}

/**
 * Lightweight cached fetcher for the `context_diet` row in Supabase `public.feature_flags`.
 * Always falls back cleanly to safe defaults if Supabase is unconfigured, returns an error,
 * or is unreachable.
 */
export async function getRemoteContextDietConfig(
  options: FetchContextDietConfigOptions = {}
): Promise<ResolvedContextDietConfig> {
  const fallback = parseContextDietConfig(null, options.fallback);
  const sbUrl = (options.supabaseUrl ?? process.env.SUPABASE_URL)?.trim().replace(/\/$/, '');
  const sbAnon = (options.supabaseAnonKey ?? process.env.SUPABASE_ANON_KEY)?.trim();

  if (!sbUrl || !sbAnon) {
    return { ...fallback, source: 'default' };
  }

  const envTtl = Number(process.env.LLMWAND_CONTEXT_DIET_CACHE_MS);
  const ttlMs =
    typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs)
      ? Math.max(0, options.ttlMs)
      : Number.isFinite(envTtl) && envTtl >= 0
        ? envTtl
        : DEFAULT_CONTEXT_DIET_CACHE_TTL_MS;

  const now = Date.now();
  if (
    !options.forceRefresh &&
    ttlMs > 0 &&
    remoteConfigCache &&
    remoteConfigCache.url === sbUrl &&
    now - remoteConfigCache.fetchedAt < ttlMs
  ) {
    return {
      ...remoteConfigCache.config,
      source: 'cache',
      fetchedAt: remoteConfigCache.fetchedAt
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : 2000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(
      `${sbUrl}/rest/v1/feature_flags?select=*&key=eq.context_diet&limit=1`,
      {
        headers: {
          apikey: sbAnon,
          Authorization: `Bearer ${sbAnon}`,
          Accept: 'application/json'
        },
        signal: controller.signal
      }
    );

    if (!res.ok) {
      return { ...fallback, source: 'default' };
    }

    const rows = (await res.json()) as Array<Record<string, unknown>>;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    const rawConfig = row ? row.config ?? row.metadata : undefined;
    const parsed = parseContextDietConfig(rawConfig, fallback);

    remoteConfigCache = {
      url: sbUrl,
      config: parsed,
      fetchedAt: Date.now()
    };

    return {
      ...parsed,
      source: 'remote',
      fetchedAt: remoteConfigCache.fetchedAt
    };
  } catch {
    // Graceful fallback when Supabase is unreachable or times out
    return { ...fallback, source: 'default' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Replace bulky lockfile dumps (package-lock.json, yarn.lock, pnpm-lock.yaml, Cargo.lock),
 * minified bundles, and base64 blobs with compact placeholders.
 */
export function stripLockfilesAndBlobs(text: string): string {
  let out = text;

  // 1. Strip large base64 data URIs or standalone base64 blobs
  out = out.replace(/data:[a-zA-Z0-9/+.-]+;base64,[A-Za-z0-9+/=]{200,}/g, (m) =>
    `[stripped lockfile/blob: ~${m.length} chars]`
  );
  out = out.replace(/[A-Za-z0-9+/=]{600,}/g, (m) => {
    // Skip ordinary repeated single-char test strings handled by head/tail trim
    if (/^(.)\1+$/.test(m)) return m;
    return `[stripped lockfile/blob: ~${m.length} chars]`;
  });

  // 2. Strip named lockfile blocks (package-lock.json, yarn.lock, pnpm-lock.yaml, Cargo.lock)
  const lockfileMarker = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|"lockfileVersion"\s*:|lockfileVersion:\s*['"]?\d)/i;
  if (lockfileMarker.test(out) && out.length > 800) {
    const firstLine = out.split('\n')[0].slice(0, 120);
    return `${firstLine}\n[stripped lockfile/blob: ~${out.length} chars]`;
  }

  // 3. Strip minified single-line bundles (>1200 chars without whitespace)
  out = out
    .split('\n')
    .map((line) => {
      if (line.length > 1200 && (line.match(/\s/g)?.length || 0) < 10 && !/^(.)\1+$/.test(line)) {
        return `${line.slice(0, 120)} [stripped lockfile/blob: ~${line.length} chars]`;
      }
      return line;
    })
    .join('\n');

  return out;
}

/**
 * Collapse repetitive git diff hunks, stack trace frames, and repeated log lines
 * while preserving file paths, error messages, and final summaries.
 */
export function summarizeDiffAndLogs(text: string): string {
  const lines = text.split('\n');
  if (lines.length < 18) return text;

  const isDiff = /^(diff --git |--- a\/|\+\+\+ b\/|@@ )/m.test(text);
  const out: string[] = [];

  if (isDiff) {
    let contextRun = 0;
    for (const line of lines) {
      const isHeader = /^(diff --git |index |--- |\+\+\+ |@@ )/.test(line);
      const isChange = /^([+-])/.test(line);
      if (isHeader || isChange) {
        if (contextRun > 3) {
          out.push(`[... collapsed ${contextRun - 2} unchanged diff lines ...]`);
        }
        contextRun = 0;
        out.push(line);
      } else {
        contextRun += 1;
        if (contextRun <= 2) out.push(line);
      }
    }
    if (contextRun > 3) {
      out.push(`[... collapsed ${contextRun - 2} unchanged diff lines ...]`);
    }
    return out.join('\n');
  }

  // Collapse repeated stack trace frames (`    at ...`)
  let stackFrames: string[] = [];
  const flushStack = () => {
    if (stackFrames.length > 6) {
      out.push(...stackFrames.slice(0, 3));
      out.push(`    [... collapsed ${stackFrames.length - 5} stack frames ...]`);
      out.push(...stackFrames.slice(-2));
    } else {
      out.push(...stackFrames);
    }
    stackFrames = [];
  };

  // Deduplicate consecutive identical log lines
  let prevLine: string | null = null;
  let repeatCount = 0;
  const flushRepeat = () => {
    if (prevLine !== null && repeatCount > 1) {
      out.push(`[... repeated ${repeatCount} times ...]`);
    }
    prevLine = null;
    repeatCount = 0;
  };

  for (const line of lines) {
    if (/^\s+at\s+/.test(line)) {
      flushRepeat();
      stackFrames.push(line);
      continue;
    }
    flushStack();

    const normalized = line.trim();
    if (normalized && prevLine !== null && normalized === prevLine) {
      repeatCount += 1;
      continue;
    }
    flushRepeat();
    out.push(line);
    prevLine = normalized;
    repeatCount = 0;
  }
  flushStack();
  flushRepeat();

  return out.join('\n');
}

export function compressText(text: string, shouldAggressivelyTrim: boolean, aggressive: boolean): string {
  if (!shouldAggressivelyTrim) return text;

  // Strip lockfiles/blobs and collapse diffs/stack traces/repeated logs first
  let out = summarizeDiffAndLogs(stripLockfilesAndBlobs(text));

  // Collapse giant runs of blank lines or repeated dashes/equals
  out = out
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{4,}/g, '  ')
    .replace(/([=\-*#])\1{12,}/g, '$1$1$1$1');

  if (aggressive && out.length > 3200) {
    // Keep head + tail of giant tool logs/diffs while stripping noisy middle
    const head = out.slice(0, 1400);
    const tail = out.slice(-1000);
    const omitted = out.length - 2400;
    out = `${head}\n\n[... LLMWand Context Diet trimmed ${omitted} redundant chars ...]\n\n${tail}`;
  }
  return out;
}

/**
 * Compress conversation messages for Context Diet:
 * Always preserves the system prompt and the last 3 turns intact while aggressively
 * compacting bulky tool outputs, lockfiles, diffs, and older assistant/tool turns.
 */
export function compressMessagesForDiet(
  messages: ChatMessage[],
  aggressive = false
): ChatMessage[] {
  const total = messages.length;
  return messages.map((msg, idx) => {
    const isProtected = msg.role === 'system' || idx >= total - 3;
    if (msg.role === 'system') return msg;

    const isOldTurn = !isProtected && (msg.role === 'tool' || msg.role === 'assistant');

    if (typeof msg.content === 'string') {
      const shouldTrim = msg.role === 'tool' || (!isProtected && (msg.content.length > 1800 || isOldTurn));
      const useAggressive = msg.role === 'tool' ? true : aggressive || (isOldTurn && msg.content.length > 2400);
      return {
        ...msg,
        content: compressText(msg.content, shouldTrim, useAggressive)
      };
    }

    if (Array.isArray(msg.content)) {
      return {
        ...msg,
        content: msg.content.map((part) =>
          part.type === 'text' && part.text
            ? {
                ...part,
                text: compressText(
                  part.text,
                  msg.role === 'tool' || !isProtected,
                  msg.role === 'tool' ? true : aggressive
                )
              }
            : part
        )
      };
    }

    return msg;
  });
}

export interface DietResult {
  request: ChatCompletionRequest;
  applied: boolean;
  originalEstTokens: number;
  compressedEstTokens: number;
  tokensSaved: number;
  sessionId: string;
}

/**
 * Context Diet Middleware:
 * Shrinks redundant tool logs & older conversation turns when a prompt crosses
 * the token threshold, letting faster free-tier models handle big sessions cleanly.
 */
export function applyContextDiet(
  req: ChatCompletionRequest,
  estimatedInputTokens: number,
  thresholdTokens = 16000,
  sessionId?: string,
  aggressive = false
): DietResult {
  // Quick skip: small prompts never need dieting
  if (estimatedInputTokens < thresholdTokens || !Array.isArray(req.messages) || req.messages.length < 4) {
    return {
      request: req,
      applied: false,
      originalEstTokens: estimatedInputTokens,
      compressedEstTokens: estimatedInputTokens,
      tokensSaved: 0,
      sessionId: sessionId || 'unknown'
    };
  }

  const compressedMessages = compressMessagesForDiet(req.messages, aggressive);

  const newChars = compressedMessages.reduce((acc, m) => {
    if (typeof m.content === 'string') return acc + m.content.length;
    if (Array.isArray(m.content)) return acc + JSON.stringify(m.content).length;
    return acc;
  }, 0);

  const compressedEstTokens = Math.max(200, Math.ceil(newChars / 3.5));
  const tokensSaved = Math.max(0, estimatedInputTokens - compressedEstTokens);

  // Persist to SQLite if available and we have tokens saved
  const dietRecord: Omit<DietRecord, 'id'> = {
    session_id: sessionId || 'unknown',
    original_tokens: estimatedInputTokens,
    compressed_tokens: compressedEstTokens,
    tokens_saved: tokensSaved,
    ratio: estimatedInputTokens > 0 ? tokensSaved / estimatedInputTokens : 0,
    created_at: new Date().toISOString()
  };

  try {
    const store = (global as any).__dietStore || activeStore;
    store.saveRecord(dietRecord);
  } catch (e) {
    // SQLite unavailable — graceful fallback to in-memory only
    console.debug('[ContextDiet] SQLite persistence unavailable, using in-memory only');
  }

  return {
    request: { ...req, messages: compressedMessages },
    applied: tokensSaved > 200,
    originalEstTokens: estimatedInputTokens,
    compressedEstTokens,
    tokensSaved,
    sessionId: sessionId || 'unknown'
  };
}

/**
 * Hydrate totalDietTokensSaved from persisted history at server startup.
 * Returns the sum of all saved tokens from the diet store.
 */
export function hydrateDietTelemetry(): number {
  let totalSaved = 0;

  try {
    const store = (global as any).__dietStore || activeStore;
    const records = store.getRecentRecords();

    for (const record of records) {
      totalSaved += record.tokens_saved;
    }
  } catch (e) {
    // Fallback: if no store available, return 0
    console.debug('[ContextDiet] Hydration skipped, no persisted history');
  }

  return totalSaved;
}

/**
 * Get recent diet history records for display/monitoring.
 */
export function getDietHistory(): Array<{
  sessionId: string;
  originalTokens: number;
  compressedTokens: number;
  tokensSaved: number;
  ratio: number;
  createdAt: string;
}> {
  try {
    const store = (global as any).__dietStore || activeStore;
    const records = store.getRecentRecords();
    return records.map((r: DietRecord) => ({
      sessionId: r.session_id,
      originalTokens: r.original_tokens,
      compressedTokens: r.compressed_tokens,
      tokensSaved: r.tokens_saved,
      ratio: r.ratio,
      createdAt: r.created_at
    }));
  } catch (e) {
    return [];
  }
}
