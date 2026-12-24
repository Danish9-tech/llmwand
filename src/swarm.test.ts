import test from 'node:test';
import assert from 'node:assert';
import { runSwarmPipeline } from './swarm.js';
import { ChatCompletionRequest } from './types.js';

test('Swarm Mode: blocks Free tier with 403 and requiresPro: true', async () => {
  let stageCalls = 0;
  const req: ChatCompletionRequest = {
    model: 'auto:swarm',
    messages: [{ role: 'user', content: 'Build a rate limiter.' }]
  };

  const res = await runSwarmPipeline(req, 'test-agent', {
    isPro: async () => false,
    runStage: async () => {
      stageCalls += 1;
      return { status: 200, headers: {}, body: {} };
    }
  });

  assert.strictEqual(res.status, 403);
  assert.strictEqual(stageCalls, 0);
  const err = (res.body as any)?.error;
  assert.strictEqual(err?.requiresPro, true);
});

test('Swarm Mode: runs 3-stage Scout -> Architect -> Coder pipeline and sets X-LLMWand-Swarm-Stages', async () => {
  const seenModels: string[] = [];
  const req: ChatCompletionRequest = {
    model: 'auto:swarm',
    messages: [{ role: 'user', content: 'Write a debounce function in TypeScript.' }]
  };

  const res = await runSwarmPipeline(req, 'test-agent', {
    isPro: async () => true,
    runStage: async (stageReq) => {
      seenModels.push(stageReq.model || '');
      if (stageReq.model === 'auto:fastest') {
        return {
          status: 200,
          headers: { 'X-LLMWand-Provider': 'groq', 'X-LLMWand-Model': 'scout-fast' },
          body: { choices: [{ message: { content: '- Needs generic typing\n- Needs timer reset' } }] }
        };
      }
      if (stageReq.model === 'auto:smartest') {
        return {
          status: 200,
          headers: { 'X-LLMWand-Provider': 'google', 'X-LLMWand-Model': 'arch-pro' },
          body: { choices: [{ message: { content: '1. Wrap callback 2. Clear timeout' } }] }
        };
      }
      return {
        status: 200,
        headers: { 'X-LLMWand-Provider': 'openrouter', 'X-LLMWand-Model': 'coder-v1' },
        body: { choices: [{ message: { content: 'export function debounce() {}' } }] }
      };
    }
  });

  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(seenModels, ['auto:fastest', 'auto:smartest', 'auto:coding']);
  assert.strictEqual(res.stages.length, 3);
  assert.strictEqual(
    res.headers['X-LLMWand-Swarm-Stages'],
    'scout:groq/scout-fast,architect:google/arch-pro,coder:openrouter/coder-v1'
  );
  assert.strictEqual(res.headers['X-LLMWand-Capability'], 'swarm');
});
