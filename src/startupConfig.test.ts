import assert from 'node:assert/strict';
import test from 'node:test';
import { applyStartupConfig, loadStartupConfig } from './startupConfig.js';
import { RuntimeSettings } from './types.js';

test('loadStartupConfig returns null when env vars are unset', () => {
  assert.equal(loadStartupConfig({}), null);
});

test('loadStartupConfig throws on malformed JSON', () => {
  assert.throws(
    () => loadStartupConfig({ LLMWAND_CONFIG_JSON: '{bad json' }),
    /not valid JSON/
  );
});

test('applyStartupConfig seeds known keys, skips unknown providers, and updates settings', () => {
  const savedKeys: Array<{ providerId: string; label?: string }> = [];
  let savedPatch: Partial<RuntimeSettings> = {};

  const summary = applyStartupConfig(
    {
      keys: [
        { providerId: 'groq', apiKey: 'gsk_test_123', label: 'Ops Key' },
        { providerId: 'unknown-cloud', apiKey: 'sk_skip' },
        { providerId: 'openrouter', apiKey: '' }
      ],
      routing: {
        strategy: 'fastest',
        privacyShield: true,
        healthRadarEnabled: false
      },
      disabledModels: ['groq:old-model', 'groq:old-model', 'invalid-no-colon']
    },
    {
      knownProviderIds: new Set(['groq', 'openrouter']),
      addProviderKey: (input) => savedKeys.push({ providerId: input.providerId, label: input.label }),
      updateSettings: (patch) => {
        savedPatch = patch;
        return patch as RuntimeSettings;
      }
    }
  );

  assert.equal(summary.applied, true);
  assert.equal(summary.keysApplied, 1);
  assert.equal(summary.keysSkipped, 2);
  assert.equal(summary.routingUpdated, true);
  assert.equal(summary.disabledModelsCount, 1);
  assert.equal(summary.warnings.length, 2);
  assert.deepEqual(savedKeys, [{ providerId: 'groq', label: 'Ops Key' }]);
  assert.equal(savedPatch.strategy, 'fastest');
  assert.equal(savedPatch.privacyShield, true);
  assert.equal(savedPatch.healthRadarEnabled, false);
  assert.deepEqual(savedPatch.disabledModels, ['groq:old-model']);
});
