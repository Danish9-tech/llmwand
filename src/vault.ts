import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ProviderSpec, StoredProviderKey } from './types.js';

export interface VirtualKey {
  id: string;
  key: string;
  name: string;
  createdAt: string;
  active: boolean;
  dailyRequestLimit?: number;
  dailyTokenLimit?: number;
  requestsToday?: number;
  tokensToday?: number;
  quotaDate?: string;
}

interface VaultPayload {
  version: number;
  masterKey: string;
  providerKeys: StoredProviderKey[];
  customProviders: ProviderSpec[];
  virtualKeys: VirtualKey[];
  activeLicenseKey?: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_FILE = path.join(DATA_DIR, 'vault.enc');
const SECRET_FILE = path.join(DATA_DIR, '.secret');

export class LocalVault {
  private secretKey: Buffer;
  private data: VaultPayload;
  private rrCursor = new Map<string, number>();

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    this.secretKey = this.loadOrCreateSecret();
    this.data = this.loadVault();
    this.syncEnvKeys();
  }

  private loadOrCreateSecret(): Buffer {
    const envSecret = process.env.LLMWAND_VAULT_SECRET?.trim();
    if (envSecret && envSecret.length >= 16) {
      return crypto.createHash('sha256').update(envSecret).digest();
    }
    if (fs.existsSync(SECRET_FILE)) {
      const hex = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      return Buffer.from(hex, 'hex');
    }
    const raw = crypto.randomBytes(32);
    fs.writeFileSync(SECRET_FILE, raw.toString('hex'), { mode: 0o600 });
    return raw;
  }

  private encrypt(payload: VaultPayload): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.secretKey, iv);
    const plaintext = JSON.stringify(payload);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64')
    });
  }

  private decrypt(blob: string): unknown {
    const { iv, tag, data } = JSON.parse(blob);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.secretKey,
      Buffer.from(iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(data, 'base64')),
      decipher.final()
    ]);
    return JSON.parse(decrypted.toString('utf8'));
  }

  private migrateIfNeeded(raw: any): VaultPayload {
    let providerKeys: StoredProviderKey[] = [];
    if (Array.isArray(raw.providerKeys)) {
      providerKeys = raw.providerKeys.map((k: any) => ({
        id: k.id || crypto.randomUUID(),
        providerId: k.providerId,
        apiKey: k.apiKey,
        accountId: k.accountId,
        label: k.label,
        addedAt: k.addedAt || new Date().toISOString(),
        enabled: k.enabled !== false,
        allowedModels: Array.isArray(k.allowedModels) ? k.allowedModels : null,
        lastCheckedAt: k.lastCheckedAt,
        lastCheckStatus: k.lastCheckStatus || 'unknown',
        lastCheckMessage: k.lastCheckMessage
      }));
    } else if (raw.providerKeys && typeof raw.providerKeys === 'object') {
      // Auto-migrate v0.1/v0.2 Record<string, StoredProviderKey> -> StoredProviderKey[]
      for (const entry of Object.values(raw.providerKeys) as any[]) {
        if (!entry?.apiKey) continue;
        providerKeys.push({
          id: crypto.randomUUID(),
          providerId: entry.providerId,
          apiKey: entry.apiKey,
          accountId: entry.accountId,
          label: entry.label || 'Primary Key',
          addedAt: entry.addedAt || new Date().toISOString(),
          enabled: true,
          allowedModels: null,
          lastCheckStatus: 'healthy'
        });
      }
    }

    const migrated: VaultPayload = {
      version: 3,
      masterKey: raw.masterKey || `sk-lw-${crypto.randomBytes(20).toString('hex')}`,
      providerKeys,
      customProviders: Array.isArray(raw.customProviders) ? raw.customProviders : [],
      virtualKeys: Array.isArray(raw.virtualKeys)
        ? raw.virtualKeys
        : [
            {
              id: 'default',
              key: raw.masterKey,
              name: 'Master Key (Default)',
              createdAt: new Date().toISOString(),
              active: true
            }
          ],
      activeLicenseKey: raw.activeLicenseKey
    };

    if (raw.version !== 3) {
      this.save(migrated);
    }
    return migrated;
  }

  private loadVault(): VaultPayload {
    if (fs.existsSync(VAULT_FILE)) {
      try {
        const raw = this.decrypt(fs.readFileSync(VAULT_FILE, 'utf8'));
        return this.migrateIfNeeded(raw);
      } catch {
        console.warn('[Vault] Could not decrypt existing vault. Creating fresh vault.');
      }
    }
    const envMaster = process.env.LLMWAND_MASTER_KEY?.trim();
    const masterKey = envMaster || `sk-lw-${crypto.randomBytes(20).toString('hex')}`;
    const fresh: VaultPayload = {
      version: 3,
      masterKey,
      providerKeys: [],
      customProviders: [],
      virtualKeys: [
        {
          id: 'default',
          key: masterKey,
          name: 'Master Key (Default)',
          createdAt: new Date().toISOString(),
          active: true
        }
      ]
    };
    this.save(fresh);
    return fresh;
  }

  private save(payload: VaultPayload = this.data): void {
    fs.writeFileSync(VAULT_FILE, this.encrypt(payload), { mode: 0o600 });
  }

  private syncEnvKeys(): void {
    const envMap: Array<{ providerId: string; env: string; accountEnv?: string }> = [
      { providerId: 'groq', env: 'GROQ_API_KEY' },
      { providerId: 'openrouter', env: 'OPENROUTER_API_KEY' },
      { providerId: 'google', env: 'GEMINI_API_KEY' },
      { providerId: 'mistral', env: 'MISTRAL_API_KEY' },
      { providerId: 'nvidia', env: 'NVIDIA_API_KEY' },
      { providerId: 'cohere', env: 'COHERE_API_KEY' },
      { providerId: 'clod', env: 'CLOD_API_KEY' },
      { providerId: 'cloudflare', env: 'CLOUDFLARE_API_KEY', accountEnv: 'CLOUDFLARE_ACCOUNT_ID' }
    ];
    let dirty = false;
    for (const item of envMap) {
      const val = process.env[item.env]?.trim();
      if (val && !this.data.providerKeys.some((k) => k.providerId === item.providerId && k.apiKey === val)) {
        this.data.providerKeys.push({
          id: crypto.randomUUID(),
          providerId: item.providerId,
          apiKey: val,
          accountId: item.accountEnv ? process.env[item.accountEnv]?.trim() : undefined,
          label: 'Loaded from .env',
          addedAt: new Date().toISOString(),
          enabled: true,
          allowedModels: null,
          lastCheckStatus: 'unknown'
        });
        dirty = true;
      }
    }
    if (dirty) this.save();
  }

  getMasterKey(): string {
    return this.data.masterKey;
  }

  verifyClientKey(token?: string): boolean {
    if (!token) return false;
    const clean = token.replace(/^Bearer\s+/i, '').trim();
    if (clean === this.data.masterKey) return true;
    return this.data.virtualKeys.some((k) => k.active && k.key === clean);
  }

  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private resetVirtualKeyQuotaIfNeeded(vk: VirtualKey): void {
    const today = this.todayIso();
    if (vk.quotaDate !== today) {
      vk.quotaDate = today;
      vk.requestsToday = 0;
      vk.tokensToday = 0;
    }
  }

  checkAndConsumeVirtualKeyQuota(
    token?: string,
    estimatedTokens = 0
  ): { ok: boolean; error?: string; keyId?: string } {
    if (!token) return { ok: false, error: 'Missing API key.' };
    const clean = token.replace(/^Bearer\s+/i, '').trim();
    if (clean === this.data.masterKey) return { ok: true, keyId: 'default' };
    const vk = this.data.virtualKeys.find((k) => k.active && k.key === clean);
    if (!vk) return { ok: false, error: 'Invalid API key.' };

    this.resetVirtualKeyQuotaIfNeeded(vk);
    const reqs = vk.requestsToday || 0;
    const toks = vk.tokensToday || 0;

    if (vk.dailyRequestLimit && vk.dailyRequestLimit > 0 && reqs >= vk.dailyRequestLimit) {
      return {
        ok: false,
        error: `Daily request quota exceeded for key '${vk.name}' (${reqs}/${vk.dailyRequestLimit}). Resets at 00:00 UTC.`
      };
    }
    if (vk.dailyTokenLimit && vk.dailyTokenLimit > 0 && toks + estimatedTokens > vk.dailyTokenLimit) {
      return {
        ok: false,
        error: `Daily token quota exceeded for key '${vk.name}' (${toks}/${vk.dailyTokenLimit}). Resets at 00:00 UTC.`
      };
    }

    vk.requestsToday = reqs + 1;
    if (estimatedTokens > 0) {
      vk.tokensToday = toks + Math.round(estimatedTokens);
    }
    this.save();
    return { ok: true, keyId: vk.id };
  }

  createVirtualKey(
    name: string,
    options?: { dailyRequestLimit?: number; dailyTokenLimit?: number }
  ): VirtualKey {
    const vk: VirtualKey = {
      id: crypto.randomUUID(),
      key: `sk-lw-${crypto.randomBytes(18).toString('hex')}`,
      name: name || 'Unnamed Key',
      createdAt: new Date().toISOString(),
      active: true,
      ...(options?.dailyRequestLimit && options.dailyRequestLimit > 0
        ? { dailyRequestLimit: Math.round(options.dailyRequestLimit) }
        : {}),
      ...(options?.dailyTokenLimit && options.dailyTokenLimit > 0
        ? { dailyTokenLimit: Math.round(options.dailyTokenLimit) }
        : {}),
      requestsToday: 0,
      tokensToday: 0,
      quotaDate: this.todayIso()
    };
    this.data.virtualKeys.push(vk);
    this.save();
    return vk;
  }

  listVirtualKeys(): Array<Omit<VirtualKey, 'key'> & { keyPreview: string }> {
    return this.data.virtualKeys.map((k) => {
      this.resetVirtualKeyQuotaIfNeeded(k);
      return {
        id: k.id,
        name: k.name,
        createdAt: k.createdAt,
        active: k.active,
        dailyRequestLimit: k.dailyRequestLimit,
        dailyTokenLimit: k.dailyTokenLimit,
        requestsToday: k.requestsToday || 0,
        tokensToday: k.tokensToday || 0,
        quotaDate: k.quotaDate,
        keyPreview: `${k.key.slice(0, 10)}...${k.key.slice(-4)}`
      };
    });
  }

  revokeVirtualKey(id: string): boolean {
    if (id === 'default') return false;
    const found = this.data.virtualKeys.find((k) => k.id === id);
    if (!found) return false;
    found.active = false;
    this.save();
    return true;
  }

  // ==================== MULTI-KEY POOL & ALLOWED MODELS ====================

  addProviderKey(input: {
    providerId: string;
    apiKey: string;
    accountId?: string;
    label?: string;
    allowedModels?: string[] | null;
    lastCheckStatus?: 'healthy' | 'error' | 'unknown';
    lastCheckMessage?: string;
  }): StoredProviderKey {
    const cleanKey = input.apiKey.trim();
    const existing = this.data.providerKeys.find(
      (k) => k.providerId === input.providerId && k.apiKey === cleanKey
    );
    if (existing) {
      existing.accountId = input.accountId?.trim() || existing.accountId;
      existing.label = input.label?.trim() || existing.label;
      if (input.allowedModels !== undefined) existing.allowedModels = input.allowedModels;
      if (input.lastCheckStatus) existing.lastCheckStatus = input.lastCheckStatus;
      if (input.lastCheckMessage) existing.lastCheckMessage = input.lastCheckMessage;
      existing.lastCheckedAt = new Date().toISOString();
      existing.enabled = true;
      this.save();
      return existing;
    }

    const entry: StoredProviderKey = {
      id: crypto.randomUUID(),
      providerId: input.providerId,
      apiKey: cleanKey,
      accountId: input.accountId?.trim(),
      label: input.label?.trim() || `Key #${this.getKeysForProvider(input.providerId).length + 1}`,
      addedAt: new Date().toISOString(),
      enabled: true,
      allowedModels: input.allowedModels ?? null,
      lastCheckedAt: new Date().toISOString(),
      lastCheckStatus: input.lastCheckStatus || 'unknown',
      lastCheckMessage: input.lastCheckMessage
    };
    this.data.providerKeys.push(entry);
    this.save();
    return entry;
  }

  getKeysForProvider(providerId: string): StoredProviderKey[] {
    return this.data.providerKeys.filter((k) => k.providerId === providerId);
  }

  getAllProviderKeysRaw(): StoredProviderKey[] {
    return this.data.providerKeys;
  }

  /**
   * Selects an active key for providerId that is allowed to serve modelId (round-robin rotation),
   * optionally filtering out keys currently on cooldown or exhausted via `isKeyEligible`.
   */
  pickKeyForModel(
    providerId: string,
    modelId: string,
    isKeyEligible?: (keyId: string) => boolean
  ): StoredProviderKey | undefined {
    const eligible = this.data.providerKeys.filter(
      (k) =>
        k.providerId === providerId &&
        k.enabled &&
        (k.allowedModels === null || k.allowedModels.includes(modelId)) &&
        (!isKeyEligible || isKeyEligible(k.id))
    );
    if (eligible.length === 0) return undefined;
    const cursor = this.rrCursor.get(providerId) || 0;
    const picked = eligible[cursor % eligible.length];
    this.rrCursor.set(providerId, (cursor + 1) % eligible.length);
    return picked;
  }

  hasOtherEligibleKey(
    providerId: string,
    excludeKeyId: string,
    modelId: string,
    isKeyEligible?: (keyId: string) => boolean
  ): boolean {
    return this.data.providerKeys.some(
      (k) =>
        k.providerId === providerId &&
        k.id !== excludeKeyId &&
        k.enabled &&
        (k.allowedModels === null || k.allowedModels.includes(modelId)) &&
        (!isKeyEligible || isKeyEligible(k.id))
    );
  }

  updateKeyAllowedModels(keyId: string, allowedModels: string[] | null): StoredProviderKey | null {
    const found = this.data.providerKeys.find((k) => k.id === keyId);
    if (!found) return null;
    found.allowedModels = allowedModels;
    this.save();
    return found;
  }

  toggleProviderKey(keyId: string): StoredProviderKey | null {
    const found = this.data.providerKeys.find((k) => k.id === keyId);
    if (!found) return null;
    found.enabled = !found.enabled;
    this.save();
    return found;
  }

  updateKeyHealth(keyId: string, status: 'healthy' | 'error', message: string): void {
    const found = this.data.providerKeys.find((k) => k.id === keyId);
    if (!found) return;
    found.lastCheckedAt = new Date().toISOString();
    found.lastCheckStatus = status;
    found.lastCheckMessage = message;
    this.save();
  }

  deleteKeyById(keyId: string): boolean {
    const idx = this.data.providerKeys.findIndex((k) => k.id === keyId);
    if (idx === -1) return false;
    this.data.providerKeys.splice(idx, 1);
    this.save();
    return true;
  }

  deleteKeysByProvider(providerId: string): boolean {
    const before = this.data.providerKeys.length;
    this.data.providerKeys = this.data.providerKeys.filter((k) => k.providerId !== providerId);
    if (this.data.providerKeys.length === before) return false;
    this.save();
    return true;
  }

  listMaskedProviderKeys() {
    return this.data.providerKeys.map((entry) => ({
      id: entry.id,
      providerId: entry.providerId,
      configured: true,
      enabled: entry.enabled,
      keyPreview:
        entry.apiKey.length > 10
          ? `${entry.apiKey.slice(0, 6)}...${entry.apiKey.slice(-4)}`
          : '***',
      accountId: entry.accountId,
      label: entry.label,
      addedAt: entry.addedAt,
      allowedModels: entry.allowedModels,
      lastCheckedAt: entry.lastCheckedAt,
      lastCheckStatus: entry.lastCheckStatus || 'unknown',
      lastCheckMessage: entry.lastCheckMessage
    }));
  }

  exportConfig(includeSecrets = false) {
    return {
      exportedAt: new Date().toISOString(),
      version: '0.3.0',
      customProviders: this.data.customProviders,
      keys: this.data.providerKeys.map((k) => ({
        providerId: k.providerId,
        label: k.label,
        accountId: k.accountId,
        enabled: k.enabled,
        allowedModels: k.allowedModels,
        apiKey: includeSecrets
          ? k.apiKey
          : `${k.apiKey.slice(0, 6)}...${k.apiKey.slice(-4)}`
      }))
    };
  }

  // ==================== CUSTOM ENDPOINTS ====================

  getCustomProviders(): ProviderSpec[] {
    return this.data.customProviders;
  }

  addCustomProvider(provider: ProviderSpec): ProviderSpec {
    const idx = this.data.customProviders.findIndex((p) => p.id === provider.id);
    if (idx !== -1) this.data.customProviders[idx] = provider;
    else this.data.customProviders.push(provider);
    this.save();
    return provider;
  }

  deleteCustomProvider(providerId: string): boolean {
    const before = this.data.customProviders.length;
    this.data.customProviders = this.data.customProviders.filter((p) => p.id !== providerId);
    this.data.providerKeys = this.data.providerKeys.filter((k) => k.providerId !== providerId);
    if (this.data.customProviders.length === before) return false;
    this.save();
    return true;
  }

  // ==================== LICENSE STORAGE ====================

  getActiveLicenseKey(): string | undefined {
    return this.data.activeLicenseKey;
  }

  setActiveLicenseKey(key?: string): void {
    this.data.activeLicenseKey = key?.trim() || undefined;
    this.save();
  }
}
