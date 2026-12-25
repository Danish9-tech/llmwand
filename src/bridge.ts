import fs from 'node:fs';
import path from 'node:path';
import { Response } from 'express';
import { analyzePrompt } from './classifier.js';
import { fetchGlobalHealthRadar, reportHealthPing } from './cloudSync.js';
import { runSwarmPipeline } from './swarm.js';
import {
  applyContextDiet,
  DEFAULT_CONTEXT_DIET_THRESHOLD_TOKENS,
  getRemoteContextDietConfig,
  parseContextDietConfig
} from './contextDiet.js';
import { LicenseManager } from './license.js';
import { TelemetryEngine } from './telemetry.js';
import {
  CandidateRoute,
  Catalog,
  ChatCompletionRequest,
  ChatMessage,
  CustomRoutingRule,
  GlobalHealthRadarSummary,
  MeshNode,
  PromptAnalysis,
  ProviderSpec,
  RequestLog,
  RoutingStrategy,
  RuntimeSettings
} from './types.js';
import { LocalVault } from './vault.js';

const SETTINGS_FILE = path.resolve(process.cwd(), 'data', 'settings.json');

export class MiddleBridge {
  public settings: RuntimeSettings;
  private latestRadar: GlobalHealthRadarSummary | null = null;

  constructor(
    private catalog: Catalog,
    private vault: LocalVault,
    private telemetry: TelemetryEngine,
    private licenseManager: LicenseManager
  ) {
    let persistedRules: CustomRoutingRule[] = [];
    let persistedMeshNodes: MeshNode[] = [];
    let persistedDisabledModels: string[] = [];
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
        if (Array.isArray(parsed?.customRules)) {
          persistedRules = parsed.customRules;
        }
        if (Array.isArray(parsed?.meshNodes)) {
          persistedMeshNodes = parsed.meshNodes;
        }
        if (Array.isArray(parsed?.disabledModels)) {
          persistedDisabledModels = parsed.disabledModels.filter(
            (v: unknown): v is string => typeof v === 'string' && v.includes(':')
          );
        }
      }
    } catch {
      persistedRules = [];
      persistedMeshNodes = [];
      persistedDisabledModels = [];
    }

    // Seed mesh nodes from LLMWAND_MESH_NODES env (comma-separated URLs) if unset
    const envMesh = process.env.LLMWAND_MESH_NODES?.trim();
    if (envMesh && persistedMeshNodes.length === 0) {
      persistedMeshNodes = envMesh
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean)
        .map((baseUrl, i) => ({
          id: `env-${i + 1}`,
          name: `Mesh Node ${i + 1}`,
          baseUrl: baseUrl.replace(/\/$/, ''),
          enabled: true
        }));
    }

    this.settings = {
      strategy: (process.env.LLMWAND_DEFAULT_STRATEGY as RoutingStrategy) || 'balanced',
      privacyShield: process.env.LLMWAND_PRIVACY_SHIELD === 'true',
      contextDietEnabled: process.env.LLMWAND_CONTEXT_DIET === 'true',
      contextDietAggressive: process.env.LLMWAND_CONTEXT_DIET_AGGRESSIVE === 'true',
      autoQuarantineThreshold: 5,
      providerBackoffSec: 15,
      lanBindingEnabled:
        process.env.HOST === '0.0.0.0' || process.env.LLMWAND_LAN_BINDING === 'true',
      healthRadarEnabled: process.env.LLMWAND_HEALTH_RADAR !== 'false',
      customRules: persistedRules,
      meshNodes: persistedMeshNodes,
      disabledModels: persistedDisabledModels
    };
  }

  setGlobalHealthRadar(radar: GlobalHealthRadarSummary | null): void {
    this.latestRadar = radar;
  }

  private persistSettings(): void {
    try {
      fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
      fs.writeFileSync(
        SETTINGS_FILE,
        JSON.stringify(
          {
            customRules: this.settings.customRules,
            meshNodes: this.settings.meshNodes,
            disabledModels: this.settings.disabledModels
          },
          null,
          2
        )
      );
    } catch {
      // non-fatal
    }
  }

  isModelDisabled(providerId: string, modelId: string): boolean {
    return this.settings.disabledModels.includes(`${providerId}:${modelId}`);
  }

  setModelEnabled(providerId: string, modelId: string, enabled: boolean): string[] {
    const key = `${providerId}:${modelId}`;
    const set = new Set(this.settings.disabledModels);
    if (enabled) set.delete(key);
    else set.add(key);
    this.settings.disabledModels = Array.from(set);
    this.persistSettings();
    return this.settings.disabledModels;
  }

  getAllProviders(): ProviderSpec[] {
    return [...this.catalog.providers, ...this.vault.getCustomProviders()];
  }

  updateSettings(patch: Partial<RuntimeSettings>): RuntimeSettings {
    this.settings = { ...this.settings, ...patch };
    this.telemetry.quarantineThreshold = this.settings.autoQuarantineThreshold;
    this.telemetry.providerBackoffSec = this.settings.providerBackoffSec;
    if (patch.customRules !== undefined || patch.meshNodes !== undefined || patch.disabledModels !== undefined) {
      this.persistSettings();
    }
    return this.settings;
  }

  setCustomRules(rules: CustomRoutingRule[]): CustomRoutingRule[] {
    this.settings.customRules = rules;
    this.persistSettings();
    return this.settings.customRules;
  }

  setMeshNodes(nodes: MeshNode[]): MeshNode[] {
    this.settings.meshNodes = nodes;
    this.persistSettings();
    return this.settings.meshNodes;
  }

  private applyCustomRules(
    candidates: CandidateRoute[],
    analysis: PromptAnalysis,
    isPro: boolean
  ): CandidateRoute[] {
    if (!isPro || !Array.isArray(this.settings.customRules) || this.settings.customRules.length === 0) {
      return candidates;
    }

    const matchingRules = this.settings.customRules.filter((r) => {
      if (!r.enabled) return false;
      switch (r.matchTask) {
        case 'all':
          return true;
        case 'coding':
          return analysis.primaryCapability === 'coding' || analysis.primaryCapability === 'sql';
        case 'reasoning':
          return analysis.primaryCapability === 'reasoning';
        case 'vision':
          return analysis.requiresVision || analysis.primaryCapability === 'vision';
        case 'fast':
          return analysis.strategy === 'fastest' || analysis.estimatedInputTokens < 1500;
        default:
          return false;
      }
    });

    if (matchingRules.length === 0) return candidates;

    const promoted: CandidateRoute[] = [];
    const seen = new Set<string>();
    for (const rule of matchingRules) {
      for (const c of candidates) {
        const key = `${c.provider.id}::${c.model.id}`;
        if (seen.has(key)) continue;
        if (
          c.provider.id === rule.targetProviderId &&
          (!rule.targetModelId || c.model.id === rule.targetModelId)
        ) {
          promoted.push(c);
          seen.add(key);
        }
      }
    }

    if (promoted.length === 0) return candidates;
    const remainder = candidates.filter((c) => !seen.has(`${c.provider.id}::${c.model.id}`));
    return [...promoted, ...remainder];
  }

  analyze(req: ChatCompletionRequest): PromptAnalysis {
    return analyzePrompt(req, this.settings.strategy);
  }

  recordSuccess(providerId: string, modelId: string, latencyMs: number): void {
    this.telemetry.recordSuccess(providerId, modelId, latencyMs);
  }

  recordFailure(providerId: string, modelId: string, status: number, err: string): void {
    this.telemetry.recordFailure(providerId, modelId, status, err);
  }

  logCompleted(entry: Omit<RequestLog, 'id' | 'timestamp' | 'estimatedSavedUsd'>): void {
    this.telemetry.logRequest(entry);
  }

  private getWeights(strategy: RoutingStrategy) {
    switch (strategy) {
      case 'smartest':
        return { reliability: 0.2, speed: 0.1, intelligence: 0.7 };
      case 'fastest':
        return { reliability: 0.25, speed: 0.65, intelligence: 0.1 };
      case 'reliable':
        return { reliability: 0.7, speed: 0.15, intelligence: 0.15 };
      case 'keyless_first':
        return { reliability: 0.4, speed: 0.3, intelligence: 0.3 };
      case 'balanced':
      default:
        return { reliability: 0.35, speed: 0.3, intelligence: 0.35 };
    }
  }

  selectCandidates(req: ChatCompletionRequest, analysis: PromptAnalysis): CandidateRoute[] {
    const weights = this.getWeights(analysis.strategy);
    const requestedModel = (req.model || 'auto').trim();
    const isExplicitModel = !requestedModel.startsWith('auto') && requestedModel !== '';

    const candidates: CandidateRoute[] = [];

    for (const provider of this.getAllProviders()) {
      if (provider.enabled === false) continue;
      if (this.settings.privacyShield && provider.trainsOnData) continue;
      if (analysis.strategy === 'keyless_first' && provider.authType !== 'keyless') continue;
      if (this.telemetry.isProviderOnCooldown(provider.id)) continue;

      if (analysis.estimatedInputTokens > provider.limits.tpm * 0.92) {
        continue;
      }

      for (const model of provider.models) {
        if (
          isExplicitModel &&
          model.id !== requestedModel &&
          `${provider.id}/${model.id}` !== requestedModel
        ) {
          continue;
        }

        if (this.isModelDisabled(provider.id, model.id)) continue;
        if (!this.telemetry.isAvailable(provider.id, model.id)) continue;
        if (analysis.estimatedInputTokens + 512 > model.contextWindow) continue;
        if (analysis.requiresVision && !model.capabilities.includes('vision')) continue;
        if (analysis.requiresTools && !model.capabilities.includes('tools')) continue;

        let keyId: string | undefined;
        let apiKey: string | undefined;
        let accountId: string | undefined;

        if (provider.authType === 'bearer') {
          // Multi-key rotation + per-key allowedModels + per-key quota/cooldown check!
          const pickedKey = this.vault.pickKeyForModel(provider.id, model.id, (kid) =>
            this.telemetry.isKeyAvailable(kid, provider.limits)
          );
          if (!pickedKey) continue;
          keyId = pickedKey.id;
          apiKey = pickedKey.apiKey;
          accountId = pickedKey.accountId;
        }

        let resolvedBaseUrl = provider.baseUrl;
        if (resolvedBaseUrl.includes('{accountId}')) {
          if (!accountId) continue;
          resolvedBaseUrl = resolvedBaseUrl.replace('{accountId}', accountId);
        }

        const reliability = this.telemetry.getReliabilityScore(provider.id, model.id);
        const capabilityBonus = model.capabilities.includes(analysis.primaryCapability) ? 12 : 0;
        const localBonus =
          provider.category === 'local' && analysis.estimatedInputTokens < 2000 ? 15 : 0;
        const radarPenalty =
          this.settings.healthRadarEnabled &&
          this.latestRadar?.providers[provider.id]?.degraded
            ? -40
            : 0;

        const score =
          reliability * weights.reliability +
          model.speed * weights.speed +
          model.intelligence * weights.intelligence +
          capabilityBonus +
          localBonus +
          radarPenalty;

        candidates.push({
          provider,
          model,
          score: Number(score.toFixed(2)),
          keyId,
          apiKey,
          accountId,
          resolvedBaseUrl
        });
      }
    }

    return candidates.sort((a, b) => b.score - a.score);
  }

  private async maybeApplyDiet(req: ChatCompletionRequest, analysis: PromptAnalysis) {
    const localFlag = this.licenseManager.getFeatureFlags().find((f) => f.key === 'context_diet');
    const baseDefaults = parseContextDietConfig(localFlag?.config, {
      enabled: this.settings.contextDietEnabled,
      thresholdTokens: DEFAULT_CONTEXT_DIET_THRESHOLD_TOKENS,
      aggressive: this.settings.contextDietAggressive === true
    });

    const remoteConfig = await getRemoteContextDietConfig({
      fallback: baseDefaults
    });

    if (!remoteConfig.enabled) {
      return { req, analysis, tokensSaved: 0 };
    }
    const allowed = await this.licenseManager.hasFeature('context_diet');
    if (!allowed) {
      return { req, analysis, tokensSaved: 0 };
    }
    // Use sessionId from request or generate a temporary one
    const sessionId = req.sessionId || `session-${Date.now()}`;
    const diet = applyContextDiet(
      req,
      analysis.estimatedInputTokens,
      remoteConfig.thresholdTokens,
      sessionId,
      remoteConfig.aggressive
    );
    if (!diet.applied) {
      return { req, analysis, tokensSaved: 0 };
    }
    return {
      req: diet.request,
      analysis: { ...analysis, estimatedInputTokens: diet.compressedEstTokens },
      tokensSaved: diet.tokensSaved,
      sessionId: diet.sessionId
    };
  }

  private async enforceTierStrategy(analysis: PromptAnalysis): Promise<PromptAnalysis> {
    if (analysis.strategy !== 'smartest') {
      return analysis;
    }
    const status = await this.licenseManager.getCurrentStatus();
    if (status.tier === 'free') {
      return { ...analysis, strategy: 'balanced' };
    }
    return analysis;
  }

  async handleChatCompletion(
    rawReq: ChatCompletionRequest,
    agentHeader: string
  ): Promise<{ status: number; body: unknown; headers: Record<string, string> }> {
    if ((rawReq.model || '').trim() === 'auto:swarm') {
      const swarmRes = await runSwarmPipeline(rawReq, agentHeader, {
        isPro: async () => (await this.licenseManager.getCurrentStatus()).tier !== 'free',
        runStage: (stageReq, agent) => this.handleChatCompletion(stageReq, agent)
      });
      return {
        status: swarmRes.status,
        headers: swarmRes.headers,
        body: swarmRes.body
      };
    }

    if (this.settings.healthRadarEnabled) {
      void fetchGlobalHealthRadar().then((r) => {
        if (r) this.latestRadar = r;
      });
    }
    const isPro = (await this.licenseManager.getCurrentStatus()).tier !== 'free';
    const rawAnalysis = await this.enforceTierStrategy(this.analyze(rawReq));
    const { req, analysis, tokensSaved } = await this.maybeApplyDiet(rawReq, rawAnalysis);
    const candidates = this.applyCustomRules(this.selectCandidates(req, analysis), analysis, isPro);

    if (candidates.length === 0) {
      return {
        status: 503,
        headers: {},
        body: {
          error: {
            message:
              'No healthy free models available for this prompt size/capability. Add a BYOK key or clear cooldowns in the dashboard.',
            type: 'llmwand_no_candidates',
            analysis
          }
        }
      };
    }

    let lastError = 'All candidates failed';
    let attempts = 0;
    const orderedCandidates = this.diversifyCandidates(candidates, 16);

    for (const candidate of orderedCandidates) {
      if (this.telemetry.isProviderOnCooldown(candidate.provider.id)) continue;

      attempts += 1;
      const start = Date.now();
      const url = `${candidate.resolvedBaseUrl.replace(/\/$/, '')}/chat/completions`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (candidate.apiKey) headers['Authorization'] = `Bearer ${candidate.apiKey}`;
      if (candidate.provider.id === 'openrouter') {
        headers['HTTP-Referer'] = 'https://github.com/Danish9-tech/llmwand';
        headers['X-Title'] = 'LLMWand';
      }

      const payload = { ...req, model: candidate.model.id, stream: false };

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 25000);
        const upstream = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        clearTimeout(timeout);

        const latencyMs = Date.now() - start;

        if (!upstream.ok) {
          const errText = await upstream.text();
          lastError = `${candidate.provider.id} (${upstream.status}): ${errText.slice(0, 200)}`;
          let skipProviderCooldown = false;
          if (candidate.keyId) {
            this.telemetry.recordKeyRateLimit(candidate.keyId, upstream.status, lastError);
            skipProviderCooldown = this.vault.hasOtherEligibleKey(
              candidate.provider.id,
              candidate.keyId,
              candidate.model.id,
              (kid) => this.telemetry.isKeyAvailable(kid, candidate.provider.limits)
            );
          }
          this.telemetry.recordFailure(
            candidate.provider.id,
            candidate.model.id,
            upstream.status,
            lastError,
            skipProviderCooldown
          );
          reportHealthPing(
            candidate.provider.id,
            upstream.status,
            latencyMs,
            0,
            this.settings.healthRadarEnabled
          );
          continue;
        }

        const data = (await upstream.json()) as {
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };

        const totalTokens =
          (data.usage?.prompt_tokens || analysis.estimatedInputTokens) +
          (data.usage?.completion_tokens || 0);
        if (candidate.keyId) {
          this.telemetry.recordKeySuccess(candidate.keyId, totalTokens);
        }
        reportHealthPing(
          candidate.provider.id,
          200,
          latencyMs,
          tokensSaved,
          this.settings.healthRadarEnabled
        );
        this.telemetry.recordSuccess(candidate.provider.id, candidate.model.id, latencyMs);
        this.telemetry.logRequest({
          agent: agentHeader,
          requestedModel: req.model || 'auto',
          routedProvider: candidate.provider.id,
          routedModel: candidate.model.id,
          capability: analysis.primaryCapability,
          inputTokens: data.usage?.prompt_tokens || analysis.estimatedInputTokens,
          outputTokens: data.usage?.completion_tokens || 0,
          tokensSavedByDiet: tokensSaved,
          latencyMs,
          status: attempts > 1 ? 'handoff_success' : 'success',
          handoffs: attempts - 1
        });

        return {
          status: 200,
          headers: {
            'X-LLMWand-Provider': candidate.provider.id,
            'X-LLMWand-Model': candidate.model.id,
            'X-LLMWand-Capability': analysis.primaryCapability,
            'X-LLMWand-Handoffs': String(attempts - 1),
            'X-LLMWand-Latency-Ms': String(latencyMs),
            'X-LLMWand-Diet-Saved': String(tokensSaved)
          },
          body: data
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = `${candidate.provider.id} network error: ${msg}`;
        this.telemetry.recordFailure(candidate.provider.id, candidate.model.id, 503, lastError);
      }
    }

    this.telemetry.logRequest({
      agent: agentHeader,
      requestedModel: req.model || 'auto',
      routedProvider: 'none',
      routedModel: 'none',
      capability: analysis.primaryCapability,
      inputTokens: analysis.estimatedInputTokens,
      outputTokens: 0,
      latencyMs: 0,
      status: 'error',
      handoffs: attempts,
      error: lastError
    });

    return {
      status: 502,
      headers: {},
      body: { error: { message: lastError, type: 'llmwand_all_candidates_failed' } }
    };
  }

  /**
   * Orders candidates so the top model from every distinct provider is tried first
   * before retrying backup models on a provider that just failed or hit a rate limit.
   */
  private diversifyCandidates<T extends { provider: { id: string } }>(
    candidates: T[],
    limit = 16
  ): T[] {
    const primary: T[] = [];
    const secondary: T[] = [];
    const seenProviders = new Set<string>();

    for (const c of candidates) {
      if (!seenProviders.has(c.provider.id)) {
        seenProviders.add(c.provider.id);
        primary.push(c);
      } else {
        secondary.push(c);
      }
    }

    return [...primary, ...secondary].slice(0, limit);
  }

  async handleStreamingCompletion(
    rawReq: ChatCompletionRequest,
    res: Response,
    agentHeader: string
  ): Promise<void> {
    if ((rawReq.model || '').trim() === 'auto:swarm') {
      const swarmRes = await runSwarmPipeline(rawReq, agentHeader, {
        isPro: async () => (await this.licenseManager.getCurrentStatus()).tier !== 'free',
        runStage: (stageReq, agent) => this.handleChatCompletion(stageReq, agent)
      });
      if (swarmRes.status !== 200) {
        res.status(swarmRes.status).json(swarmRes.body);
        return;
      }
      const content =
        (swarmRes.body as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]
          ?.message?.content || '';
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-LLMWand-Provider, X-LLMWand-Model, X-LLMWand-Capability, X-LLMWand-Handoffs, X-LLMWand-Diet-Saved, X-LLMWand-Swarm-Stages'
      );
      for (const [k, v] of Object.entries(swarmRes.headers)) {
        res.setHeader(k, v);
      }
      const chunk = {
        id: `swarm-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: 'auto:swarm',
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }]
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (this.settings.healthRadarEnabled) {
      void fetchGlobalHealthRadar().then((r) => {
        if (r) this.latestRadar = r;
      });
    }
    const isPro = (await this.licenseManager.getCurrentStatus()).tier !== 'free';
    const rawAnalysis = await this.enforceTierStrategy(this.analyze(rawReq));
    const { req, analysis, tokensSaved } = await this.maybeApplyDiet(rawReq, rawAnalysis);
    const candidates = this.applyCustomRules(this.selectCandidates(req, analysis), analysis, isPro);

    if (candidates.length === 0) {
      res.status(503).json({
        error: { message: 'No healthy free models available for this prompt.', analysis }
      });
      return;
    }

    let headersSent = false;
    let accumulatedText = '';
    let handoffs = 0;
    const overallStart = Date.now();
    let activeMessages: ChatMessage[] = [...req.messages];
    const orderedCandidates = this.diversifyCandidates(candidates, 16);

    for (const candidate of orderedCandidates) {
      if (this.telemetry.isProviderOnCooldown(candidate.provider.id)) continue;

      const attemptStart = Date.now();
      const url = `${candidate.resolvedBaseUrl.replace(/\/$/, '')}/chat/completions`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (candidate.apiKey) headers['Authorization'] = `Bearer ${candidate.apiKey}`;
      if (candidate.provider.id === 'openrouter') {
        headers['HTTP-Referer'] = 'https://github.com/Danish9-tech/llmwand';
        headers['X-Title'] = 'LLMWand';
      }

      if (accumulatedText.length > 0) {
        activeMessages = [
          ...req.messages,
          { role: 'assistant', content: accumulatedText },
          {
            role: 'user',
            content:
              'Continue seamlessly from the exact last character above without repeating any prior text or adding commentary.'
          }
        ];
      }

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60000);
        const upstream = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...req, messages: activeMessages, model: candidate.model.id, stream: true }),
          signal: controller.signal
        });
        clearTimeout(timeout);

        if (!upstream.ok || !upstream.body) {
          const errText = await upstream.text().catch(() => 'Stream unavailable');
          let skipProviderCooldown = false;
          if (candidate.keyId) {
            this.telemetry.recordKeyRateLimit(candidate.keyId, upstream.status, errText);
            skipProviderCooldown = this.vault.hasOtherEligibleKey(
              candidate.provider.id,
              candidate.keyId,
              candidate.model.id,
              (kid) => this.telemetry.isKeyAvailable(kid, candidate.provider.limits)
            );
          }
          this.telemetry.recordFailure(
            candidate.provider.id,
            candidate.model.id,
            upstream.status,
            errText,
            skipProviderCooldown
          );
          handoffs += 1;
          continue;
        }

        if (!headersSent) {
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
          res.setHeader(
            'Access-Control-Expose-Headers',
            'X-LLMWand-Provider, X-LLMWand-Model, X-LLMWand-Capability, X-LLMWand-Handoffs, X-LLMWand-Diet-Saved'
          );
          res.setHeader('X-LLMWand-Provider', candidate.provider.id);
          res.setHeader('X-LLMWand-Model', candidate.model.id);
          res.setHeader('X-LLMWand-Capability', analysis.primaryCapability);
          res.setHeader('X-LLMWand-Handoffs', String(handoffs));
          res.setHeader('X-LLMWand-Diet-Saved', String(tokensSaved));
          headersSent = true;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finishedCleanly = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payloadStr = trimmed.slice(5).trim();
            if (payloadStr === '[DONE]') {
              finishedCleanly = true;
              continue;
            }
            try {
              const chunk = JSON.parse(payloadStr);
              const delta = chunk?.choices?.[0]?.delta?.content;
              const finishReason = chunk?.choices?.[0]?.finish_reason;
              if (typeof delta === 'string') accumulatedText += delta;
              if (finishReason === 'stop' || finishReason === 'tool_calls') {
                finishedCleanly = true;
              }
              res.write(`data: ${payloadStr}\n\n`);
            } catch {
              // ignore keepalives
            }
          }
        }

        if (finishedCleanly) {
          const latencyMs = Date.now() - attemptStart;
          const outTokens = Math.ceil(accumulatedText.length / 4);
          if (candidate.keyId) {
            this.telemetry.recordKeySuccess(
              candidate.keyId,
              analysis.estimatedInputTokens + outTokens
            );
          }
          reportHealthPing(
            candidate.provider.id,
            200,
            latencyMs,
            tokensSaved,
            this.settings.healthRadarEnabled
          );
          this.telemetry.recordSuccess(candidate.provider.id, candidate.model.id, latencyMs);
          this.telemetry.logRequest({
            agent: agentHeader,
            requestedModel: req.model || 'auto',
            routedProvider: candidate.provider.id,
            routedModel: candidate.model.id,
            capability: analysis.primaryCapability,
            inputTokens: analysis.estimatedInputTokens,
            outputTokens: Math.ceil(accumulatedText.length / 4),
            tokensSavedByDiet: tokensSaved,
            latencyMs: Date.now() - overallStart,
            status: handoffs > 0 ? 'handoff_success' : 'success',
            handoffs
          });
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        } else {
          this.telemetry.recordFailure(
            candidate.provider.id,
            candidate.model.id,
            502,
            'Upstream stream truncated before [DONE]; handing off mid-stream'
          );
          handoffs += 1;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.telemetry.recordFailure(candidate.provider.id, candidate.model.id, 503, msg);
        handoffs += 1;
      }
    }

    if (!headersSent) {
      res.status(502).json({ error: { message: 'All streaming candidates failed.' } });
    } else {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  }
}
