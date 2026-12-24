import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(MODULE_DIR, '..', 'data');
const LOGS_FILE = path.join(DATA_DIR, 'analytics.json');

export type ProviderHealthState = {
  providerId: string;
  modelId: string;
  consecutiveFailures: number;
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
  avgLatencyMs: number;
  cooldownUntil: number; // epoch ms
  quarantined: boolean;
  lastError?: string;
  lastErrorAt?: number;
};

export type ProviderCooldown = {
  providerId: string;
  until: number;
  reason: string;
};

export type KeyUsageState = {
  keyId: string;
  minuteWindowStart: number;
  dayWindowStart: number;
  rpmUsed: number;
  rpdUsed: number;
  tpmUsed: number;
  tpdUsed: number;
  cooldownUntil: number;
  consecutive429s: number;
  lastUsedAt?: number;
  lastError?: string;
};

export type RequestLog = {
  id: string;
  timestamp: string;
  agent: string;
  requestedModel: string;
  routedProvider: string;
  routedModel: string;
  capability: import('./types.js').Capability;
  inputTokens: number;
  outputTokens: number;
  tokensSavedByDiet?: number;
  latencyMs: number;
  status: 'success' | 'error' | 'handoff_success';
  handoffs: number;
  error?: string;
  estimatedSavedUsd: number;
};

export class TelemetryEngine {
  private health = new Map<string, ProviderHealthState>();
  private providerCooldowns = new Map<string, ProviderCooldown>();
  private keyUsage = new Map<string, KeyUsageState>();
  private logs: RequestLog[] = [];
  public quarantineThreshold = 5;
  public providerBackoffSec = 15;
  private hydratedDietTokensSaved = 0;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(LOGS_FILE)) {
      try {
        this.logs = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      } catch {
        this.logs = [];
      }
    }
  }

  setHydratedDietTokens(total: number): void {
    if (Number.isFinite(total) && total > 0) {
      this.hydratedDietTokensSaved = Math.round(total);
    }
  }

  private key(providerId: string, modelId: string): string {
    return `${providerId}::${modelId}`;
  }

  getHealth(providerId: string, modelId: string): ProviderHealthState {
    const k = this.key(providerId, modelId);
    let state = this.health.get(k);
    if (!state) {
      state = {
        providerId,
        modelId,
        consecutiveFailures: 0,
        totalRequests: 0,
        totalSuccesses: 0,
        totalFailures: 0,
        avgLatencyMs: 0,
        cooldownUntil: 0,
        quarantined: false
      };
      this.health.set(k, state);
    }
    return state;
  }

  isProviderOnCooldown(providerId: string): boolean {
    const cd = this.providerCooldowns.get(providerId);
    if (!cd) return false;
    if (cd.until <= Date.now()) {
      this.providerCooldowns.delete(providerId);
      return false;
    }
    return true;
  }

  isAvailable(providerId: string, modelId: string): boolean {
    if (this.isProviderOnCooldown(providerId)) return false;
    const s = this.getHealth(providerId, modelId);
    if (s.quarantined) return false;
    if (s.cooldownUntil > Date.now()) return false;
    return true;
  }

  recordSuccess(providerId: string, modelId: string, latencyMs: number): void {
    this.providerCooldowns.delete(providerId);
    const s = this.getHealth(providerId, modelId);
    s.totalRequests += 1;
    s.totalSuccesses += 1;
    s.consecutiveFailures = 0;
    s.quarantined = false;
    s.cooldownUntil = 0;
    s.avgLatencyMs =
      s.avgLatencyMs === 0 ? latencyMs : Math.round(s.avgLatencyMs * 0.7 + latencyMs * 0.3);
  }

  getKeyUsage(keyId: string): KeyUsageState {
    const now = Date.now();
    let state = this.keyUsage.get(keyId);
    if (!state) {
      state = {
        keyId,
        minuteWindowStart: now,
        dayWindowStart: now,
        rpmUsed: 0,
        rpdUsed: 0,
        tpmUsed: 0,
        tpdUsed: 0,
        cooldownUntil: 0,
        consecutive429s: 0
      };
      this.keyUsage.set(keyId, state);
      return state;
    }
    if (now - state.minuteWindowStart >= 60_000) {
      state.minuteWindowStart = now;
      state.rpmUsed = 0;
      state.tpmUsed = 0;
    }
    if (now - state.dayWindowStart >= 86_400_000) {
      state.dayWindowStart = now;
      state.rpdUsed = 0;
      state.tpdUsed = 0;
    }
    if (state.cooldownUntil > 0 && state.cooldownUntil <= now) {
      state.cooldownUntil = 0;
    }
    return state;
  }

  isKeyAvailable(
    keyId: string,
    limits?: { rpm?: number; rpd?: number; tpm?: number; tpd?: number }
  ): boolean {
    const u = this.getKeyUsage(keyId);
    if (u.cooldownUntil > Date.now()) return false;
    if (limits) {
      if (limits.rpm && limits.rpm > 0 && u.rpmUsed >= limits.rpm) return false;
      if (limits.rpd && limits.rpd > 0 && u.rpdUsed >= limits.rpd) return false;
      if (limits.tpm && limits.tpm > 0 && u.tpmUsed >= limits.tpm * 0.95) return false;
      if (limits.tpd && limits.tpd > 0 && u.tpdUsed >= limits.tpd * 0.95) return false;
    }
    return true;
  }

  recordKeySuccess(keyId: string, totalTokens: number): void {
    const u = this.getKeyUsage(keyId);
    const safeTokens = Math.max(0, Math.round(totalTokens || 0));
    u.rpmUsed += 1;
    u.rpdUsed += 1;
    u.tpmUsed += safeTokens;
    u.tpdUsed += safeTokens;
    u.consecutive429s = 0;
    u.cooldownUntil = 0;
    u.lastUsedAt = Date.now();
  }

  recordKeyRateLimit(keyId: string, statusCode: number, reason: string): void {
    const u = this.getKeyUsage(keyId);
    u.lastError = reason.slice(0, 240);
    u.lastUsedAt = Date.now();
    if (statusCode === 429) {
      u.consecutive429s += 1;
      const cooldownSec = Math.min(30 * Math.pow(2, u.consecutive429s - 1), 1800);
      u.cooldownUntil = Date.now() + cooldownSec * 1000;
    } else if (statusCode === 401 || statusCode === 402 || statusCode === 403) {
      u.cooldownUntil = Date.now() + 300 * 1000;
    } else if (statusCode === 503 || statusCode >= 500) {
      u.cooldownUntil = Date.now() + 45 * 1000;
    }
  }

  getAllKeyUsage(): Record<string, KeyUsageState & { onCooldown: boolean }> {
    const now = Date.now();
    const out: Record<string, KeyUsageState & { onCooldown: boolean }> = {};
    for (const [id] of this.keyUsage.entries()) {
      const u = this.getKeyUsage(id);
      out[id] = { ...u, onCooldown: u.cooldownUntil > now };
    }
    return out;
  }

  recordFailure(
    providerId: string,
    modelId: string,
    statusCode: number,
    errorMessage: string,
    skipProviderCooldown = false
  ): void {
    const s = this.getHealth(providerId, modelId);
    s.totalRequests += 1;
    s.totalFailures += 1;
    s.consecutiveFailures += 1;
    s.lastError = errorMessage.slice(0, 300);
    s.lastErrorAt = Date.now();

    let cooldownSec = 45;
    if (statusCode === 429) {
      cooldownSec = Math.min(60 * Math.pow(2, s.consecutiveFailures - 1), 3600);
      if (!skipProviderCooldown) {
        this.providerCooldowns.set(providerId, {
          providerId,
          until: Date.now() + this.providerBackoffSec * 1000,
          reason: `429 Rate Limit (${modelId}) — ${this.providerBackoffSec}s provider backoff`
        });
      }
    } else if (statusCode === 402 || statusCode === 401 || statusCode === 403) {
      cooldownSec = 1800;
      if (!skipProviderCooldown) {
        this.providerCooldowns.set(providerId, {
          providerId,
          until: Date.now() + 300 * 1000,
          reason: `HTTP ${statusCode} auth/billing error — 5m provider pause`
        });
      }
    } else if (statusCode === 503 || statusCode >= 500) {
      cooldownSec = 90;
    }

    if (!skipProviderCooldown) {
      s.cooldownUntil = Date.now() + cooldownSec * 1000;
    }

    if (s.consecutiveFailures >= this.quarantineThreshold && !skipProviderCooldown) {
      s.quarantined = true;
    }
  }

  clearAllPressure(): number {
    let cleared = this.providerCooldowns.size;
    this.providerCooldowns.clear();
    for (const u of this.keyUsage.values()) {
      if (u.cooldownUntil > 0 || u.consecutive429s > 0) {
        u.cooldownUntil = 0;
        u.consecutive429s = 0;
        cleared += 1;
      }
    }
    for (const s of this.health.values()) {
      if (s.cooldownUntil > 0 || s.quarantined || s.consecutiveFailures > 0) {
        s.cooldownUntil = 0;
        s.quarantined = false;
        s.consecutiveFailures = 0;
        cleared += 1;
      }
    }
    return cleared;
  }

  getReliabilityScore(providerId: string, modelId: string): number {
    const s = this.getHealth(providerId, modelId);
    if (s.totalRequests === 0) return 75;
    return Math.round((s.totalSuccesses / s.totalRequests) * 100);
  }

  logRequest(entry: Omit<RequestLog, 'id' | 'timestamp' | 'estimatedSavedUsd'>): RequestLog {
    const saved =
      (entry.inputTokens / 1_000_000) * 3.0 + (entry.outputTokens / 1_000_000) * 15.0;

    const full: RequestLog = {
      ...entry,
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      estimatedSavedUsd: Number(saved.toFixed(5))
    };

    this.logs.unshift(full);
    if (this.logs.length > 2000) {
      this.logs = this.logs.slice(0, 2000);
    }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(LOGS_FILE, JSON.stringify(this.logs, null, 2));
    } catch {
      // non-fatal
    }
    return full;
  }

  getPressureList(): ProviderHealthState[] {
    const now = Date.now();
    return Array.from(this.health.values()).filter(
      (s) => s.quarantined || s.cooldownUntil > now || s.consecutiveFailures > 0
    );
  }

  getActiveProviderCooldowns(): ProviderCooldown[] {
    const now = Date.now();
    const active: ProviderCooldown[] = [];
    for (const [k, v] of this.providerCooldowns.entries()) {
      if (v.until > now) active.push(v);
      else this.providerCooldowns.delete(k);
    }
    return active;
  }

  getSummary() {
    const total = this.logs.length;
    const successes = this.logs.filter((l) => l.status !== 'error').length;
    const handoffs = this.logs.filter((l) => l.status === 'handoff_success').length;
    const totalInput = this.logs.reduce((acc, l) => acc + l.inputTokens, 0);
    const totalOutput = this.logs.reduce((acc, l) => acc + l.outputTokens, 0);
    const logDietTokensSaved = this.logs.reduce((acc, l) => acc + (l.tokensSavedByDiet || 0), 0);
    const totalDietTokensSaved = Math.max(this.hydratedDietTokensSaved, logDietTokensSaved);
    const totalSavedUsd = Number(
      this.logs.reduce((acc, l) => acc + l.estimatedSavedUsd, 0).toFixed(2)
    );
    const avgLatencyMs =
      total > 0 ? Math.round(this.logs.reduce((a, l) => a + l.latencyMs, 0) / total) : 0;

    // Per-provider breakdown
    const providerMap = new Map<
      string,
      {
        provider: string;
        requests: number;
        successes: number;
        errors: number;
        totalLatency: number;
        inputTokens: number;
        outputTokens: number;
        savedUsd: number;
      }
    >();

    for (const l of this.logs) {
      const p = l.routedProvider || 'none';
      const cur = providerMap.get(p) || {
        provider: p,
        requests: 0,
        successes: 0,
        errors: 0,
        totalLatency: 0,
        inputTokens: 0,
        outputTokens: 0,
        savedUsd: 0
      };
      cur.requests += 1;
      if (l.status === 'error') cur.errors += 1;
      else cur.successes += 1;
      cur.totalLatency += l.latencyMs;
      cur.inputTokens += l.inputTokens;
      cur.outputTokens += l.outputTokens;
      cur.savedUsd += l.estimatedSavedUsd;
      providerMap.set(p, cur);
    }

    const perProvider = Array.from(providerMap.values()).map((p) => ({
      provider: p.provider,
      requests: p.requests,
      successRate: p.requests > 0 ? Number(((p.successes / p.requests) * 100).toFixed(1)) : 0,
      errors: p.errors,
      avgLatencyMs: p.requests > 0 ? Math.round(p.totalLatency / p.requests) : 0,
      inputTokens: p.inputTokens,
      outputTokens: p.outputTokens,
      savedUsd: Number(p.savedUsd.toFixed(4))
    }));

    return {
      totalRequests: total,
      successRate: total > 0 ? Number(((successes / total) * 100).toFixed(1)) : 100,
      seamlessHandoffs: handoffs,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalDietTokensSaved,
      estimatedSavedUsd: totalSavedUsd,
      avgLatencyMs,
      activePressure: this.getPressureList(),
      providerCooldowns: this.getActiveProviderCooldowns(),
      perProvider,
      recentLogs: this.logs.slice(0, 60)
    };
  }
}