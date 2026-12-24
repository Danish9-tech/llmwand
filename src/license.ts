import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AnnouncementItem,
  FeatureFlagConfig,
  FeatureFlagKey,
  LicenseRecord,
  LicenseStatus,
  LicenseTier
} from './types.js';
import { LocalVault } from './vault.js';

interface AdminStorePayload {
  licenses: LicenseRecord[];
  featureFlags: FeatureFlagConfig[];
  announcements: AnnouncementItem[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const ADMIN_STORE_FILE = path.join(DATA_DIR, 'admin-control.json');

const TIER_RANK: Record<LicenseTier, number> = {
  free: 0,
  pro: 1,
  team: 2
};

const DEFAULT_FLAGS: FeatureFlagConfig[] = [
  {
    key: 'multi_key_pool',
    label: 'Multi-Key Rotation Pools',
    description: 'Attach multiple free keys per provider ("Paste several") for automatic round-robin failover.',
    minTier: 'pro'
  },
  {
    key: 'context_diet',
    label: 'Context Diet Prompt Compressor',
    description: 'Auto-trims bloated 40K+ coding-agent tool outputs by up to 70% to fit fast free models.',
    minTier: 'pro'
  },
  {
    key: 'custom_endpoints',
    label: 'Custom OpenAI Endpoints',
    description: 'Add unlimited private/custom OpenAI-compatible base URLs into the Middle Bridge.',
    minTier: 'pro'
  },
  {
    key: 'bulk_import_export',
    label: 'Bulk .env / JSON Key Import & Export',
    description: 'Import keys from .env/.json files and export backups in one click.',
    minTier: 'free'
  },
  {
    key: 'privacy_shield_rules',
    label: 'Strict Privacy Shield Mode',
    description: 'Block any free-tier provider that trains on user prompts globally.',
    minTier: 'free'
  }
];

export class LicenseManager {
  private store: AdminStorePayload;

  constructor(private vault: LocalVault) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    this.store = this.loadStore();
  }

  private loadStore(): AdminStorePayload {
    if (fs.existsSync(ADMIN_STORE_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(ADMIN_STORE_FILE, 'utf8'));
        return {
          licenses: Array.isArray(parsed.licenses) ? parsed.licenses : [],
          featureFlags: Array.isArray(parsed.featureFlags) && parsed.featureFlags.length > 0
            ? parsed.featureFlags
            : DEFAULT_FLAGS,
          announcements: Array.isArray(parsed.announcements) ? parsed.announcements : []
        };
      } catch {
        // fall through
      }
    }
    const fresh: AdminStorePayload = {
      licenses: [
        {
          id: 'owner-demo-pro',
          licenseKey: 'LW-PRO-OWNER-2026',
          email: 'owner@llmwand.dev',
          tier: 'pro',
          active: true,
          maxDevices: 5,
          createdAt: new Date().toISOString(),
          expiresAt: null
        }
      ],
      featureFlags: DEFAULT_FLAGS,
      announcements: [
        {
          id: 'welcome-v03',
          title: 'LLMWand v0.3 Live Model Auto-Fetch is Active',
          message: 'Paste any OpenRouter, Groq, or Google AI Studio key in With-Key (BYOK) to automatically fetch every accessible free model and pick which ones your key serves.',
          severity: 'release',
          active: true,
          createdAt: new Date().toISOString()
        }
      ]
    };
    this.save(fresh);
    return fresh;
  }

  private save(payload: AdminStorePayload = this.store): void {
    fs.writeFileSync(ADMIN_STORE_FILE, JSON.stringify(payload, null, 2));
  }

  private computeEntitlements(tier: LicenseTier): Record<FeatureFlagKey, boolean> {
    const rank = TIER_RANK[tier];
    const result = {} as Record<FeatureFlagKey, boolean>;
    for (const flag of this.store.featureFlags) {
      result[flag.key] = rank >= TIER_RANK[flag.minTier];
    }
    return result;
  }

  async verifyKeyOnlineOrLocal(rawKey: string): Promise<LicenseRecord | null> {
    const clean = rawKey.trim();
    if (!clean) return null;

    // 1. Check Supabase RPC if configured
    const sbUrl = process.env.SUPABASE_URL?.trim();
    const sbAnon = process.env.SUPABASE_ANON_KEY?.trim();
    if (sbUrl && sbAnon) {
      try {
        const res = await fetch(`${sbUrl.replace(/\/$/, '')}/rest/v1/rpc/verify_llmwand_license`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: sbAnon,
            Authorization: `Bearer ${sbAnon}`
          },
          body: JSON.stringify({ p_license_key: clean })
        });
        if (res.ok) {
          const rows = (await res.json()) as any[];
          const row = Array.isArray(rows) ? rows[0] : rows;
          if (row && row.active) {
            return {
              id: row.id || 'sb-license',
              licenseKey: clean,
              email: row.email || 'pro-user',
              tier: (row.tier as LicenseTier) || 'pro',
              active: true,
              maxDevices: Number(row.max_devices || 3),
              createdAt: row.created_at || new Date().toISOString(),
              expiresAt: row.expires_at || null
            };
          }
        }
      } catch {
        // fall back to local admin store
      }
    }

    // 2. Local Owner Admin Store check
    const found = this.store.licenses.find((l) => l.licenseKey === clean);
    if (!found || !found.active) return null;
    if (found.expiresAt && new Date(found.expiresAt).getTime() < Date.now()) return null;
    return found;
  }

  async getCurrentStatus(): Promise<LicenseStatus> {
    const activeKey = this.vault.getActiveLicenseKey();
    if (activeKey) {
      const rec = await this.verifyKeyOnlineOrLocal(activeKey);
      if (rec) {
        return {
          active: true,
          tier: rec.tier,
          email: rec.email,
          licenseKeyPreview: `${rec.licenseKey.slice(0, 10)}...${rec.licenseKey.slice(-4)}`,
          expiresAt: rec.expiresAt,
          entitlements: this.computeEntitlements(rec.tier)
        };
      }
    }
    return {
      active: false,
      tier: 'free',
      entitlements: this.computeEntitlements('free')
    };
  }

  async activateLicense(rawKey: string): Promise<{ ok: boolean; status?: LicenseStatus; error?: string }> {
    const rec = await this.verifyKeyOnlineOrLocal(rawKey);
    if (!rec) {
      return { ok: false, error: 'Invalid, revoked, or expired LLMWand License Key.' };
    }
    this.vault.setActiveLicenseKey(rec.licenseKey);
    const status = await this.getCurrentStatus();
    return { ok: true, status };
  }

  deactivateLicense(): void {
    this.vault.setActiveLicenseKey(undefined);
  }

  async hasFeature(flag: FeatureFlagKey): Promise<boolean> {
    const status = await this.getCurrentStatus();
    return Boolean(status.entitlements[flag]);
  }

  // ==================== ADMIN MANAGEMENT METHODS ====================

  listLicenses(): LicenseRecord[] {
    return this.store.licenses;
  }

  issueLicense(input: { email: string; tier: LicenseTier; maxDevices?: number; expiresAt?: string | null }): LicenseRecord {
    const prefix = input.tier === 'team' ? 'LW-TEAM' : input.tier === 'pro' ? 'LW-PRO' : 'LW-FREE';
    const token = crypto.randomBytes(6).toString('hex').toUpperCase();
    const rec: LicenseRecord = {
      id: crypto.randomUUID(),
      licenseKey: `${prefix}-${token.slice(0, 4)}-${token.slice(4, 8)}-${token.slice(8, 12)}`,
      email: input.email.trim(),
      tier: input.tier,
      active: true,
      maxDevices: input.maxDevices || (input.tier === 'team' ? 10 : 3),
      createdAt: new Date().toISOString(),
      expiresAt: input.expiresAt || null
    };
    this.store.licenses.unshift(rec);
    this.save();
    return rec;
  }

  updateLicense(id: string, patch: Partial<Pick<LicenseRecord, 'active' | 'tier' | 'maxDevices' | 'expiresAt'>>): LicenseRecord | null {
    const found = this.store.licenses.find((l) => l.id === id);
    if (!found) return null;
    if (patch.active !== undefined) found.active = patch.active;
    if (patch.tier !== undefined) found.tier = patch.tier;
    if (patch.maxDevices !== undefined) found.maxDevices = patch.maxDevices;
    if (patch.expiresAt !== undefined) found.expiresAt = patch.expiresAt;
    this.save();
    return found;
  }

  deleteLicense(id: string): boolean {
    const before = this.store.licenses.length;
    this.store.licenses = this.store.licenses.filter((l) => l.id !== id);
    if (this.store.licenses.length === before) return false;
    this.save();
    return true;
  }

  getFeatureFlags(): FeatureFlagConfig[] {
    return this.store.featureFlags;
  }

  updateFeatureFlag(key: FeatureFlagKey, minTier: LicenseTier): FeatureFlagConfig | null {
    const found = this.store.featureFlags.find((f) => f.key === key);
    if (!found) return null;
    found.minTier = minTier;
    this.save();
    return found;
  }

  getAnnouncements(onlyActive = true): AnnouncementItem[] {
    return onlyActive ? this.store.announcements.filter((a) => a.active) : this.store.announcements;
  }

  addAnnouncement(input: { title: string; message: string; severity: 'info' | 'warning' | 'release' }): AnnouncementItem {
    const item: AnnouncementItem = {
      id: crypto.randomUUID(),
      title: input.title.trim(),
      message: input.message.trim(),
      severity: input.severity || 'info',
      active: true,
      createdAt: new Date().toISOString()
    };
    this.store.announcements.unshift(item);
    this.save();
    return item;
  }

  toggleAnnouncement(id: string): AnnouncementItem | null {
    const found = this.store.announcements.find((a) => a.id === id);
    if (!found) return null;
    found.active = !found.active;
    this.save();
    return found;
  }

  deleteAnnouncement(id: string): boolean {
    const before = this.store.announcements.length;
    this.store.announcements = this.store.announcements.filter((a) => a.id !== id);
    if (this.store.announcements.length === before) return false;
    this.save();
    return true;
  }

  replaceFeatureFlags(flags: FeatureFlagConfig[]): void {
    if (Array.isArray(flags) && flags.length > 0) {
      this.store.featureFlags = flags;
      this.save();
    }
  }

  replaceAnnouncements(items: AnnouncementItem[]): void {
    if (Array.isArray(items)) {
      this.store.announcements = items;
      this.save();
    }
  }
}
