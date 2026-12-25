import fs from 'node:fs';
import { RuntimeSettings } from './types.js';

export interface StartupKeyConfig {
  providerId: string;
  apiKey: string;
  accountId?: string;
  label?: string;
  allowedModels?: string[] | null;
}

export interface StartupConfig {
  keys?: StartupKeyConfig[];
  routing?: Partial<
    Pick<
      RuntimeSettings,
      | 'strategy'
      | 'privacyShield'
      | 'contextDietEnabled'
      | 'lanBindingEnabled'
      | 'healthRadarEnabled'
    >
  >;
  disabledModels?: string[];
}

export interface StartupConfigSummary {
  applied: boolean;
  keysApplied: number;
  keysSkipped: number;
  routingUpdated: boolean;
  disabledModelsCount: number;
  warnings: string[];
}

export interface StartupConfigDeps {
  knownProviderIds: Set<string>;
  addProviderKey: (input: {
    providerId: string;
    apiKey: string;
    accountId?: string;
    label?: string;
    allowedModels?: string[] | null;
  }) => unknown;
  updateSettings: (patch: Partial<RuntimeSettings>) => RuntimeSettings;
}

const VALID_STRATEGIES = new Set([
  'balanced',
  'smartest',
  'fastest',
  'reliable',
  'keyless-only'
]);

/**
 * Loads declarative startup config from LLMWAND_CONFIG_PATH or LLMWAND_CONFIG_JSON.
 * Never logs raw API keys.
 */
export function loadStartupConfig(env: NodeJS.ProcessEnv = process.env): StartupConfig | null {
  const rawInline = env.LLMWAND_CONFIG_JSON?.trim();
  const configPath = env.LLMWAND_CONFIG_PATH?.trim();

  if (!rawInline && !configPath) return null;

  let rawText = rawInline || '';
  if (!rawText && configPath) {
    if (!fs.existsSync(configPath)) {
      throw new Error(`LLMWAND_CONFIG_PATH file not found: ${configPath}`);
    }
    rawText = fs.readFileSync(configPath, 'utf8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Declarative startup config is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Declarative startup config must be a JSON object.');
  }

  return parsed as StartupConfig;
}

/**
 * Applies a parsed declarative startup config idempotently.
 * Unknown providers or invalid entries are skipped with warnings instead of crashing boot.
 */
export function applyStartupConfig(
  config: StartupConfig | null,
  deps: StartupConfigDeps
): StartupConfigSummary {
  const summary: StartupConfigSummary = {
    applied: false,
    keysApplied: 0,
    keysSkipped: 0,
    routingUpdated: false,
    disabledModelsCount: 0,
    warnings: []
  };

  if (!config) return summary;
  summary.applied = true;

  // 1. Apply BYOK provider keys (idempotent via LocalVault.addProviderKey)
  if (Array.isArray(config.keys)) {
    for (const item of config.keys) {
      if (!item || typeof item !== 'object') {
        summary.keysSkipped++;
        summary.warnings.push('[config] Skipped invalid key entry (not an object).');
        continue;
      }
      const providerId = String(item.providerId || '').trim();
      const apiKey = String(item.apiKey || '').trim();
      if (!providerId || !apiKey) {
        summary.keysSkipped++;
        summary.warnings.push(
          `[config] Skipped key entry with missing providerId or apiKey (provider: ${providerId || 'unknown'}).`
        );
        continue;
      }
      if (!deps.knownProviderIds.has(providerId)) {
        summary.keysSkipped++;
        summary.warnings.push(`[config] Skipped unknown providerId: ${providerId}`);
        continue;
      }
      deps.addProviderKey({
        providerId,
        apiKey,
        accountId: typeof item.accountId === 'string' ? item.accountId : undefined,
        label: typeof item.label === 'string' ? item.label : undefined,
        allowedModels:
          item.allowedModels === null || Array.isArray(item.allowedModels)
            ? item.allowedModels
            : undefined
      });
      summary.keysApplied++;
    }
  }

  // 2. Apply routing settings patch
  const patch: Partial<RuntimeSettings> = {};
  if (config.routing && typeof config.routing === 'object') {
    if (typeof config.routing.strategy === 'string') {
      if (VALID_STRATEGIES.has(config.routing.strategy)) {
        patch.strategy = config.routing.strategy as RuntimeSettings['strategy'];
      } else {
        summary.warnings.push(`[config] Ignored invalid routing.strategy: ${config.routing.strategy}`);
      }
    }
    if (typeof config.routing.privacyShield === 'boolean') {
      patch.privacyShield = config.routing.privacyShield;
    }
    if (typeof config.routing.contextDietEnabled === 'boolean') {
      patch.contextDietEnabled = config.routing.contextDietEnabled;
    }
    if (typeof config.routing.lanBindingEnabled === 'boolean') {
      patch.lanBindingEnabled = config.routing.lanBindingEnabled;
    }
    if (typeof config.routing.healthRadarEnabled === 'boolean') {
      patch.healthRadarEnabled = config.routing.healthRadarEnabled;
    }
  }

  // 3. Apply disabledModels list
  if (Array.isArray(config.disabledModels)) {
    const cleaned = config.disabledModels
      .filter((m): m is string => typeof m === 'string' && m.includes(':'))
      .map((m) => m.trim());
    patch.disabledModels = Array.from(new Set(cleaned));
    summary.disabledModelsCount = patch.disabledModels.length;
  }

  if (Object.keys(patch).length > 0) {
    deps.updateSettings(patch);
    summary.routingUpdated = true;
  }

  return summary;
}
