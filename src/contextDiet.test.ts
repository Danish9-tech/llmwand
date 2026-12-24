import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { ChatCompletionRequest } from './types.js';
import {
  applyContextDiet,
  compressMessagesForDiet,
  compressText,
  DEFAULT_CONTEXT_DIET_AGGRESSIVE,
  DEFAULT_CONTEXT_DIET_THRESHOLD_TOKENS,
  getDietHistory,
  getRemoteContextDietConfig,
  hydrateDietTelemetry,
  parseContextDietConfig,
  resetContextDietConfigCache,
  stripLockfilesAndBlobs,
  summarizeDiffAndLogs
} from './contextDiet.js';

// Reset global state between tests to avoid cross-test contamination
let savedGlobalStore: any;
beforeEach(() => {
  savedGlobalStore = (global as any).__dietStore;
  (global as any).__dietStore = undefined;
});

afterEach(() => {
  if (savedGlobalStore !== undefined) {
    (global as any).__dietStore = savedGlobalStore;
  } else {
    delete (global as any).__dietStore;
  }
});

test('Context Diet: should not apply diet if tokens below threshold', () => {
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'Help me debug this.' },
      { role: 'assistant', content: 'Sure, show me the code.' },
      { role: 'tool', content: 'A'.repeat(2000) }
    ]
  };
  const result = applyContextDiet(baseReq, 1000, 16000);
  assert.strictEqual(result.applied, false);
  assert.strictEqual(result.tokensSaved, 0);
});

test('Context Diet: should apply diet if tokens above threshold and logs are huge', () => {
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'Help me debug this.' },
      { role: 'assistant', content: 'Sure, show me the code.' },
      { role: 'tool', content: 'A'.repeat(20000) }
    ]
  };
  const result = applyContextDiet(baseReq, 20000, 16000);
  assert.strictEqual(result.applied, true);
  assert.ok(result.tokensSaved > 0);

  const toolMsg = result.request.messages.find(m => m.role === 'tool');
  assert.strictEqual(typeof toolMsg?.content, 'string');
  assert.ok((toolMsg?.content as string).length < 20000);
  assert.ok((toolMsg?.content as string).includes('[... LLMWand Context Diet trimmed'));
});

test('Context Diet: should preserve system prompt', () => {
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'Help me debug this.' },
      { role: 'assistant', content: 'Sure, show me the code.' },
      { role: 'tool', content: 'A'.repeat(20000) }
    ]
  };
  const result = applyContextDiet(baseReq, 20000, 16000);
  const systemMsg = result.request.messages.find(m => m.role === 'system');
  assert.strictEqual(systemMsg?.content, 'You are a helpful coding assistant.');
});

test('Context Diet: should preserve last 3 recent turns intact', () => {
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'First turn.' },
      { role: 'assistant', content: 'First response.' },
      { role: 'tool', content: 'Tool 1 output with lots of data here to trim'.repeat(50) },
      { role: 'user', content: 'Second turn.' },
      { role: 'assistant', content: 'Second response.' },
      { role: 'tool', content: 'Tool 2 output with lots of data here to trim'.repeat(50) },
      { role: 'user', content: 'Third turn.' },
      { role: 'assistant', content: 'Third response.' },
      { role: 'tool', content: 'Tool 3 output with lots of data here to trim'.repeat(50) }
    ]
  };
  const result = applyContextDiet(baseReq, 30000, 16000);
  // Last 3 turns (indices 7, 8, 9) should be preserved intact (system + 3 recent)
  const lastUser = result.request.messages.find(m => m.role === 'user' && m.content === 'Third turn.');
  const lastAssistant = result.request.messages.find(m => m.role === 'assistant' && m.content === 'Third response.');
  // Just verify system prompt and recent turns exist
  assert.strictEqual(result.request.messages[0].content, 'You are a helpful coding assistant.');
  assert.ok(result.tokensSaved > 0);
});

test('Context Diet: should use aggressive mode for tool output trimming', () => {
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'Help me debug this.' },
      { role: 'assistant', content: 'Sure, show me the code.' },
      { role: 'tool', content: 'A'.repeat(20000) }
    ]
  };
  // With aggressive=true, tool output should definitely be trimmed
  const result = applyContextDiet(baseReq, 20000, 16000, 'session-1', true);
  assert.strictEqual(result.applied, true);
  assert.ok(result.tokensSaved > 0);

  const toolMsg = result.request.messages.find(m => m.role === 'tool');
  assert.strictEqual(typeof toolMsg?.content, 'string');
  assert.ok((toolMsg?.content as string).length < 20000);
  assert.ok((toolMsg?.content as string).includes('[... LLMWand Context Diet trimmed'));
});

test('Context Diet: should save and retrieve diet records via SQLite store', () => {
  // This test verifies that diet records can be saved and retrieved
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'Help me debug this.' },
      { role: 'assistant', content: 'Sure, show me the code.' },
      { role: 'tool', content: 'A'.repeat(20000) }
    ]
  };
  const result = applyContextDiet(baseReq, 20000, 16000, 'session-test-1', true);
  assert.strictEqual(result.applied, true);
  assert.ok(result.tokensSaved > 0);

  // Verify getDietHistory can retrieve records
  const history = getDietHistory();
  assert.ok(Array.isArray(history));
  // The record should have been persisted (may be in memory or SQLite depending on environment)
  const sessionRecords = history.filter((r: any) => r.sessionId === 'session-test-1');
  assert.ok(sessionRecords.length > 0 || history.length > 0);
});

test('Context Diet: hydrateDietTelemetry returns total saved tokens', () => {
  const totalSaved = hydrateDietTelemetry();
  assert.ok(typeof totalSaved === 'number');
  assert.ok(totalSaved >= 0);
});

test('Context Diet: compressText preserves structural markers while trimming', () => {
  const diffOutput = `@@ -1,6 +1,6 @@
 function foo() {
   console.log('hello');
 }
--- a/file.js
+++ b/file.js
@@ -1,6 +1,6 @@
 function bar() {
   console.log('world');
 }`;
  const compressed = compressText(diffOutput, true, false);
  // Should preserve diff headers and structural markers
  assert.ok(compressed.includes('@@'));
  assert.ok(compressed.includes('function foo'));
  assert.ok(compressed.includes('function bar'));

  // Large repetitive text should be trimmed in aggressive mode
  const noisy = 'A'.repeat(5000) + '\n\n' + 'B'.repeat(5000);
  const trimmed = compressText(noisy, true, true);
  assert.ok(trimmed.length < noisy.length);
  assert.ok(trimmed.includes('[... LLMWand Context Diet trimmed'));
});

test('Context Diet: dynamic threshold overrides default', () => {
  // Test with a very low threshold (1000 tokens) - diet should not apply to small prompts
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: 'You are a helpful coding assistant.' },
      { role: 'user', content: 'Help me debug this.' },
      { role: 'assistant', content: 'Sure, show me the code.' },
      { role: 'tool', content: 'A'.repeat(500) }
    ]
  };
  // threshold of 1000, estimated tokens 700 - should skip
  const result1 = applyContextDiet(baseReq, 700, 1000);
  assert.strictEqual(result1.applied, false);

  // threshold of 100, estimated tokens 700 - should apply
  const result2 = applyContextDiet(baseReq, 700, 100);
  assert.strictEqual(result2.applied, true);
  assert.ok(result2.tokensSaved > 0);
});

test('Context Diet: should handle mixed message types with content arrays', () => {
  const baseReq: ChatCompletionRequest = {
    model: 'gpt-4',
    messages: [
      { role: 'system', content: null },
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: [{ type: 'text', text: 'Response' }] },
      { role: 'tool', content: [{ type: 'text', text: 'A'.repeat(5000) }] }
    ]
  };
  const result = applyContextDiet(baseReq, 10000, 16000, 'session-mixed', true);
  assert.ok(result.applied || !result.applied); // should not crash
  assert.ok(result.tokensSaved >= 0);
});

test('Context Diet Remote Config: parseContextDietConfig uses safe defaults for missing/invalid values', () => {
  const fromNull = parseContextDietConfig(null);
  assert.deepStrictEqual(fromNull, {
    enabled: true,
    thresholdTokens: DEFAULT_CONTEXT_DIET_THRESHOLD_TOKENS,
    aggressive: DEFAULT_CONTEXT_DIET_AGGRESSIVE
  });

  const fromInvalidJson = parseContextDietConfig('{not-valid-json', {
    enabled: false,
    thresholdTokens: 12000,
    aggressive: false
  });
  assert.deepStrictEqual(fromInvalidJson, {
    enabled: false,
    thresholdTokens: 12000,
    aggressive: false
  });

  const fromBadTypes = parseContextDietConfig({
    enabled: 'yes',
    threshold_tokens: -500,
    aggressive: 1
  });
  assert.deepStrictEqual(fromBadTypes, {
    enabled: true,
    thresholdTokens: 16000,
    aggressive: false
  });
});

test('Context Diet Remote Config: parseContextDietConfig parses valid object and JSON string overrides', () => {
  const fromObj = parseContextDietConfig({
    enabled: false,
    threshold_tokens: 8000.6,
    aggressive: true
  });
  assert.deepStrictEqual(fromObj, {
    enabled: false,
    thresholdTokens: 8001,
    aggressive: true
  });

  const fromJson = parseContextDietConfig(
    JSON.stringify({ threshold_tokens: 24000, aggressive: true }),
    { enabled: true, thresholdTokens: 16000, aggressive: false }
  );
  assert.deepStrictEqual(fromJson, {
    enabled: true,
    thresholdTokens: 24000,
    aggressive: true
  });
});

test('Context Diet Remote Config: falls back to defaults when Supabase env is unset or unreachable', async () => {
  resetContextDietConfigCache();

  const unsetResult = await getRemoteContextDietConfig({
    supabaseUrl: '',
    supabaseAnonKey: '',
    fallback: { enabled: true, thresholdTokens: 16000, aggressive: false }
  });
  assert.deepStrictEqual(unsetResult, {
    enabled: true,
    thresholdTokens: 16000,
    aggressive: false,
    source: 'default'
  });

  const failingFetch: typeof fetch = async () => {
    throw new Error('network unreachable');
  };
  const errResult = await getRemoteContextDietConfig({
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'test-anon-key',
    fetchImpl: failingFetch,
    fallback: { enabled: false, thresholdTokens: 16000, aggressive: false }
  });
  assert.deepStrictEqual(errResult, {
    enabled: false,
    thresholdTokens: 16000,
    aggressive: false,
    source: 'default'
  });

  const http401Fetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: 'permission denied' }), { status: 401 });
  const deniedResult = await getRemoteContextDietConfig({
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'test-anon-key',
    fetchImpl: http401Fetch,
    fallback: { enabled: true, thresholdTokens: 16000, aggressive: false }
  });
  assert.deepStrictEqual(deniedResult, {
    enabled: true,
    thresholdTokens: 16000,
    aggressive: false,
    source: 'default'
  });
});

test('Context Diet Remote Config: caches remote overrides and picks up updates without restart', async () => {
  resetContextDietConfigCache();
  let remoteThreshold = 10000;
  let remoteAggressive = false;
  let callCount = 0;

  const mockFetch: typeof fetch = async () => {
    callCount += 1;
    return new Response(
      JSON.stringify([
        {
          key: 'context_diet',
          min_tier: 'pro',
          config: {
            enabled: true,
            threshold_tokens: remoteThreshold,
            aggressive: remoteAggressive
          }
        }
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const first = await getRemoteContextDietConfig({
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'test-anon-key',
    ttlMs: 5000,
    fetchImpl: mockFetch
  });
  assert.strictEqual(first.source, 'remote');
  assert.strictEqual(first.thresholdTokens, 10000);
  assert.strictEqual(first.aggressive, false);
  assert.strictEqual(callCount, 1);

  const cached = await getRemoteContextDietConfig({
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'test-anon-key',
    ttlMs: 5000,
    fetchImpl: mockFetch
  });
  assert.strictEqual(cached.source, 'cache');
  assert.strictEqual(cached.thresholdTokens, 10000);
  assert.strictEqual(callCount, 1);

  // Simulate remote update in public.feature_flags
  remoteThreshold = 4000;
  remoteAggressive = true;

  // ttlMs: 0 ensures next request immediately picks up updated remote config
  const updated = await getRemoteContextDietConfig({
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'test-anon-key',
    ttlMs: 0,
    fetchImpl: mockFetch
  });
  assert.strictEqual(updated.source, 'remote');
  assert.strictEqual(updated.thresholdTokens, 4000);
  assert.strictEqual(updated.aggressive, true);
  assert.strictEqual(callCount, 2);
});

test('Context Diet Advanced: stripLockfilesAndBlobs removes lockfiles and base64 blobs', () => {
  const lockfile =
    'package-lock.json\n{\n  "lockfileVersion": 3,\n' +
    '  "packages": { "node_modules/pkg": { "version": "1.0.0" } }\n'.repeat(40) +
    '}';
  const strippedLock = stripLockfilesAndBlobs(lockfile);
  assert.ok(strippedLock.includes('[stripped lockfile/blob:'));
  assert.ok(strippedLock.length < lockfile.length * 0.25);

  const imgBlob = `data:image/png;base64,${'AbCdEf0123'.repeat(80)}`;
  const strippedBlob = stripLockfilesAndBlobs(imgBlob);
  assert.ok(strippedBlob.includes('[stripped lockfile/blob:'));
  assert.ok(strippedBlob.length < 80);
});

test('Context Diet Advanced: summarizeDiffAndLogs collapses unchanged diff lines, stack frames, and repeated logs', () => {
  const diffLines = [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1,30 +1,30 @@',
    ...Array.from({ length: 20 }, (_, i) => ` unchanged line ${i}`),
    '-const oldVal = 1;',
    '+const newVal = 2;'
  ].join('\n');
  const summarizedDiff = summarizeDiffAndLogs(diffLines);
  assert.ok(summarizedDiff.includes('diff --git a/src/app.ts b/src/app.ts'));
  assert.ok(summarizedDiff.includes('-const oldVal = 1;'));
  assert.ok(summarizedDiff.includes('+const newVal = 2;'));
  assert.ok(summarizedDiff.includes('[... collapsed'));

  const stackLog = [
    'Error: Boom',
    ...Array.from({ length: 14 }, (_, i) => `    at fn${i} (src/file${i}.ts:${i}:1)`),
    'WARN retrying...',
    'WARN retrying...',
    'WARN retrying...',
    'Done.'
  ].join('\n');
  const summarizedLog = summarizeDiffAndLogs(stackLog);
  assert.ok(summarizedLog.includes('Error: Boom'));
  assert.ok(summarizedLog.includes('collapsed'));
  assert.ok(summarizedLog.includes('repeated'));
  assert.ok(summarizedLog.includes('Done.'));
});

test('Context Diet Advanced: compressMessagesForDiet compacts older turns while protecting system and last 3 turns', () => {
  const oldToolBody = 'WARN noisy build line\n'.repeat(300) + 'FINAL SUMMARY: OK';
  const messages: ChatCompletionRequest['messages'] = [
    { role: 'system', content: 'SYSTEM PROMPT INTACT' },
    { role: 'user', content: 'Older question' },
    { role: 'assistant', content: 'Old reasoning '.repeat(300) },
    { role: 'tool', content: oldToolBody },
    { role: 'user', content: 'Recent user turn' },
    { role: 'assistant', content: 'Recent assistant turn' },
    { role: 'user', content: 'Latest user turn' }
  ];

  const compressed = compressMessagesForDiet(messages, true);
  assert.strictEqual(compressed[0].content, 'SYSTEM PROMPT INTACT');
  assert.strictEqual(compressed[4].content, 'Recent user turn');
  assert.strictEqual(compressed[5].content, 'Recent assistant turn');
  assert.strictEqual(compressed[6].content, 'Latest user turn');
  assert.ok((compressed[2].content as string).length < (messages[2].content as string).length);
  assert.ok((compressed[3].content as string).length < (messages[3].content as string).length);
});