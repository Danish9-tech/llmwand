import { ChatCompletionRequest, ChatMessage } from './types.js';

export interface SwarmStageResult {
  stage: 'scout' | 'architect' | 'coder';
  provider: string;
  model: string;
  content: string;
  latencyMs: number;
}

export interface SwarmRunnerDeps {
  isPro: () => Promise<boolean>;
  runStage: (
    req: ChatCompletionRequest,
    agentHeader: string
  ) => Promise<{ status: number; headers: Record<string, string>; body: unknown }>;
}

export interface SwarmPipelineResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  stages: SwarmStageResult[];
}

function extractText(body: unknown): string {
  const obj = body as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = obj?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

function lastUserPrompt(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content;
    if (Array.isArray(m.content)) {
      return m.content
        .filter((p) => p.type === 'text' && p.text)
        .map((p) => p.text)
        .join('\n');
    }
  }
  return '';
}

/**
 * 3-stage Micro-Model Swarm Pipeline (Pro-gated):
 *   1. Scout (`auto:fastest`)     — extracts requirements & constraints
 *   2. Architect (`auto:smartest`) — designs concrete plan & structure
 *   3. Coder (`auto:coding`)       — synthesizes final polished response
 */
export async function runSwarmPipeline(
  rawReq: ChatCompletionRequest,
  agentHeader: string,
  deps: SwarmRunnerDeps
): Promise<SwarmPipelineResult> {
  const pro = await deps.isPro();
  if (!pro) {
    return {
      status: 403,
      headers: {},
      stages: [],
      body: {
        error: {
          message: 'Micro-Model Swarm Mode (auto:swarm) requires an active LLMWand Pro license.',
          type: 'llmwand_pro_required',
          requiresPro: true
        }
      }
    };
  }

  const startAll = Date.now();
  const promptText = lastUserPrompt(rawReq.messages || []);
  const stages: SwarmStageResult[] = [];

  // Stage 1: Scout (fast/local requirements extraction)
  const s1Start = Date.now();
  const scoutRes = await deps.runStage(
    {
      model: 'auto:fastest',
      stream: false,
      messages: [
        {
          role: 'system',
          content:
            'You are Scout. Extract the core requirements, inputs, outputs, and constraints from the user request in concise bullet points. Do not write full code.'
        },
        { role: 'user', content: promptText || 'Summarize the request.' }
      ],
      max_tokens: 450,
      temperature: 0.2
    },
    agentHeader
  );
  const scoutContent = scoutRes.status === 200 ? extractText(scoutRes.body) : '';
  stages.push({
    stage: 'scout',
    provider: scoutRes.headers['X-LLMWand-Provider'] || 'unavailable',
    model: scoutRes.headers['X-LLMWand-Model'] || 'auto:fastest',
    content: scoutContent,
    latencyMs: Date.now() - s1Start
  });

  // Stage 2: Architect (smartest high-context plan design)
  const s2Start = Date.now();
  const archRes = await deps.runStage(
    {
      model: 'auto:smartest',
      stream: false,
      messages: [
        {
          role: 'system',
          content:
            'You are Architect. Design a concise, concrete step-by-step plan and structure based on the requirements. Be brief and actionable.'
        },
        {
          role: 'user',
          content: scoutContent
            ? `User request:\n${promptText}\n\nScout requirements:\n${scoutContent}`
            : promptText
        }
      ],
      max_tokens: 700,
      temperature: 0.3
    },
    agentHeader
  );
  const archContent = archRes.status === 200 ? extractText(archRes.body) : '';
  stages.push({
    stage: 'architect',
    provider: archRes.headers['X-LLMWand-Provider'] || 'unavailable',
    model: archRes.headers['X-LLMWand-Model'] || 'auto:smartest',
    content: archContent,
    latencyMs: Date.now() - s2Start
  });

  // Stage 3: Coder / Synthesizer (final polished answer)
  const s3Start = Date.now();
  const synthesisNotes = [
    scoutContent ? `### Scout Notes\n${scoutContent}` : '',
    archContent ? `### Architect Plan\n${archContent}` : ''
  ]
    .filter(Boolean)
    .join('\n\n');

  const coderMessages: ChatMessage[] = synthesisNotes
    ? [
        ...rawReq.messages,
        {
          role: 'system',
          content:
            `Use these internal swarm planning notes to produce the single best, final polished response:\n\n${synthesisNotes}`
        }
      ]
    : [...rawReq.messages];

  const coderRes = await deps.runStage(
    {
      ...rawReq,
      model: 'auto:coding',
      stream: false,
      messages: coderMessages
    },
    agentHeader
  );

  stages.push({
    stage: 'coder',
    provider: coderRes.headers['X-LLMWand-Provider'] || 'unavailable',
    model: coderRes.headers['X-LLMWand-Model'] || 'auto:coding',
    content: coderRes.status === 200 ? extractText(coderRes.body) : '',
    latencyMs: Date.now() - s3Start
  });

  if (coderRes.status !== 200) {
    return {
      status: coderRes.status,
      headers: coderRes.headers,
      body: coderRes.body,
      stages
    };
  }

  const stagesHeader = stages.map((s) => `${s.stage}:${s.provider}/${s.model}`).join(',');
  return {
    status: 200,
    headers: {
      ...coderRes.headers,
      'X-LLMWand-Capability': 'swarm',
      'X-LLMWand-Swarm-Stages': stagesHeader,
      'X-LLMWand-Latency-Ms': String(Date.now() - startAll)
    },
    body: coderRes.body,
    stages
  };
}
