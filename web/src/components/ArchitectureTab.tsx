import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Cpu,
  KeyRound,
  Play,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Zap
} from 'lucide-react';
import { AnalyticsResponse, CatalogResponse, LicenseStatus, MasterKeyInfo } from '../lib/api';

interface Props {
  master: MasterKeyInfo | null;
  analytics: AnalyticsResponse | null;
  catalog: CatalogResponse | null;
  license: LicenseStatus | null;
  onRefresh?: () => Promise<void>;
}

type FlowMode = 'auto' | 'coding' | 'failover' | 'swarm';

type NodeId =
  | 'agent'
  | 'master'
  | 'diet'
  | 'router'
  | 'vault'
  | 'keyless'
  | 'byok'
  | 'local'
  | 'response';

interface TraceStep {
  node: NodeId;
  edgeKey: string;
  timeMs: string;
  title: string;
  detail: string;
  status: 'active' | 'warn' | 'ok' | 'gold';
}

const MODE_META: Record<
  FlowMode,
  { label: string; badge: string; samplePrompt: string; accent: string }
> = {
  auto: {
    label: 'Auto Route',
    badge: 'model: "auto"',
    samplePrompt: 'Summarize this API spec and suggest 3 edge cases to test.',
    accent: 'text-[#FF6B3D] border-[#FF6B3D]/40 bg-[#FF6B3D]/15'
  },
  coding: {
    label: 'Coding + Diet',
    badge: '60–80% compression',
    samplePrompt: 'Fix the TypeScript build error in server.ts given these 42KB logs...',
    accent: 'text-sky-300 border-sky-400/40 bg-sky-500/15'
  },
  failover: {
    label: '429 Failover',
    badge: 'Zero downtime',
    samplePrompt: 'Refactor my SQL query and explain index performance.',
    accent: 'text-amber-300 border-amber-400/40 bg-amber-500/15'
  },
  swarm: {
    label: 'Swarm Robots',
    badge: 'auto:swarm (PRO)',
    samplePrompt: 'Design and implement a rate-limited WebSocket queue in Node.js.',
    accent: 'text-[#F5B742] border-[#F5B742]/45 bg-[#F5B742]/15'
  }
};

function MiniBotIcon({
  x,
  y,
  color,
  active,
  size = 22
}: {
  x: number;
  y: number;
  color: string;
  active?: boolean;
  size?: number;
}) {
  const half = size / 2;
  return (
    <g transform={`translate(${x - half}, ${y - half})`}>
      {/* Antenna */}
      <line x1={half} y1={-5} x2={half} y2={1} stroke={color} strokeWidth={1.6} />
      <circle cx={half} cy={-6} r={2.2} fill={active ? color : '#26262B'}>
        {active && (
          <animate attributeName="r" values="2;3.6;2" dur="0.9s" repeatCount="indefinite" />
        )}
      </circle>
      {/* Head */}
      <rect
        x={0}
        y={1}
        width={size}
        height={size - 6}
        rx={5}
        fill="#101012"
        stroke={color}
        strokeWidth={active ? 2 : 1.3}
      />
      {/* Eyes */}
      <circle cx={half - 4.5} cy={size / 2 - 2.5} r={2} fill={color}>
        {active && (
          <animate attributeName="opacity" values="1;0.3;1" dur="0.8s" repeatCount="indefinite" />
        )}
      </circle>
      <circle cx={half + 4.5} cy={size / 2 - 2.5} r={2} fill={color}>
        {active && (
          <animate attributeName="opacity" values="0.3;1;0.3" dur="0.8s" repeatCount="indefinite" />
        )}
      </circle>
      {/* Smile bar */}
      <line
        x1={half - 4}
        y1={size - 8.5}
        x2={half + 4}
        y2={size - 8.5}
        stroke={color}
        strokeWidth={1.3}
        strokeLinecap="round"
        opacity={0.75}
      />
    </g>
  );
}

function EdgePath({
  d,
  active,
  color = '#FF6B3D',
  warn,
  ambient,
  dur = '1.2s'
}: {
  d: string;
  active?: boolean;
  color?: string;
  warn?: boolean;
  ambient?: boolean;
  dur?: string;
}) {
  const strokeColor = warn ? '#F59E0B' : active ? color : '#26262B';
  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke={strokeColor}
        strokeWidth={active ? 2.6 : 1.5}
        strokeDasharray={active ? undefined : '4 6'}
        opacity={active ? 0.95 : 0.7}
      />
      {(active || ambient) && (
        <>
          <circle r={active ? 5 : 2.6} fill={active ? strokeColor : color} opacity={active ? 1 : 0.55}>
            <animateMotion dur={active ? '0.95s' : dur} repeatCount="indefinite" path={d} />
          </circle>
          {active && (
            <circle r={9} fill={strokeColor} opacity={0.22}>
              <animateMotion dur="0.95s" repeatCount="indefinite" path={d} />
            </circle>
          )}
        </>
      )}
    </g>
  );
}

export const ArchitectureTab: React.FC<Props> = ({
  master,
  analytics,
  catalog,
  license,
  onRefresh
}) => {
  const [mode, setMode] = useState<FlowMode>('auto');
  const [prompt, setPrompt] = useState(MODE_META.auto.samplePrompt);
  const [ambient, setAmbient] = useState(true);
  const [running, setRunning] = useState(false);
  const [liveRunning, setLiveRunning] = useState(false);
  const [liveReply, setLiveReply] = useState<string>('');
  const [activeNodes, setActiveNodes] = useState<Record<string, 'active' | 'warn' | 'ok' | 'gold'>>({});
  const [activeEdges, setActiveEdges] = useState<Record<string, boolean>>({});
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const timersRef = useRef<number[]>([]);

  const stats = useMemo(() => {
    const keylessCount = catalog?.keylessTab?.length || 0;
    const byokKeys = catalog?.stats?.totalKeys || 0;
    const localOnline =
      catalog?.keylessTab?.filter((p) => p.authType === 'keyless' && p.localOnline).length || 0;
    const totalRequests = analytics?.totalRequests || 0;
    const dietSaved = analytics?.totalDietTokensSaved || 0;
    const previewKey = master?.masterKey
      ? `${master.masterKey.slice(0, 6)}...${master.masterKey.slice(-4)}`
      : 'sk-lw-...master';
    return { keylessCount, byokKeys, localOnline, totalRequests, dietSaved, previewKey };
  }, [master, analytics, catalog]);

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => () => clearTimers(), []);

  const buildSteps = (selected: FlowMode, promptText: string): TraceStep[] => {
    const shortPrompt = promptText.trim().slice(0, 56) || 'Hello world';
    if (selected === 'failover') {
      return [
        {
          node: 'agent',
          edgeKey: 'agent-master',
          timeMs: '0ms',
          title: 'Coding Agent Sent Prompt',
          detail: `"${shortPrompt}" → POST http://127.0.0.1:4100/v1/chat/completions`,
          status: 'active'
        },
        {
          node: 'master',
          edgeKey: 'master-diet',
          timeMs: '3ms',
          title: 'Master Virtual Key Verified',
          detail: `Authenticated locally with ${stats.previewKey} (zero cloud key exposure).`,
          status: 'ok'
        },
        {
          node: 'diet',
          edgeKey: 'diet-router',
          timeMs: '11ms',
          title: 'Context Diet Neuron',
          detail: 'Inspected token count & stripped redundant whitespace locally.',
          status: 'active'
        },
        {
          node: 'router',
          edgeKey: 'router-byok',
          timeMs: '18ms',
          title: 'Smart Router Dispatched Primary Worker',
          detail: 'Selected BYOK Worker #1 (highest coding score + healthy radar).',
          status: 'active'
        },
        {
          node: 'byok',
          edgeKey: 'router-byok',
          timeMs: '410ms',
          title: 'Worker #1 Returned 429 Rate Limit',
          detail: 'Key placed on per-key cooldown; zero error leaked to your editor.',
          status: 'warn'
        },
        {
          node: 'vault',
          edgeKey: 'router-keyless',
          timeMs: '416ms',
          title: 'AES-256 Vault Triggered Instant Failover',
          detail: 'Rotated to next healthy Keyless / backup worker seamlessly.',
          status: 'gold'
        },
        {
          node: 'keyless',
          edgeKey: 'keyless-resp',
          timeMs: '1080ms',
          title: 'Backup Worker Streamed 200 OK',
          detail: 'Response streamed back via SSE to your agent with zero interruption.',
          status: 'ok'
        },
        {
          node: 'response',
          edgeKey: 'resp-agent',
          timeMs: '1120ms',
          title: 'Complete · Logged Locally',
          detail: 'Saved latency & token metrics to local analytics store.',
          status: 'ok'
        }
      ];
    }

    if (selected === 'swarm') {
      return [
        {
          node: 'agent',
          edgeKey: 'agent-master',
          timeMs: '0ms',
          title: 'Swarm Request Triggered (auto:swarm)',
          detail: `"${shortPrompt}" entered 3-robot orchestration pipeline.`,
          status: 'gold'
        },
        {
          node: 'master',
          edgeKey: 'master-diet',
          timeMs: '2ms',
          title: 'Master Key & Pro Gate Verified',
          detail: `${stats.previewKey} authenticated · ${license?.active ? 'PRO Active' : 'Demo preview'}.`,
          status: 'gold'
        },
        {
          node: 'diet',
          edgeKey: 'diet-router',
          timeMs: '12ms',
          title: 'Context Diet Compacted Input',
          detail: 'Shrank bloated logs/lockfiles so every robot works faster & cheaper.',
          status: 'active'
        },
        {
          node: 'keyless',
          edgeKey: 'router-keyless',
          timeMs: '340ms',
          title: 'Robot 1 · Scout (Fast Route)',
          detail: 'Extracted core requirements, constraints, and edge cases concisely.',
          status: 'gold'
        },
        {
          node: 'byok',
          edgeKey: 'router-byok',
          timeMs: '980ms',
          title: 'Robot 2 · Architect (High-Context Route)',
          detail: 'Designed concrete module architecture, types, and failure paths.',
          status: 'gold'
        },
        {
          node: 'local',
          edgeKey: 'router-local',
          timeMs: '1890ms',
          title: 'Robot 3 · Coder (Synthesis Route)',
          detail: 'Synthesized final polished code and attached X-LLMWand-Swarm-Stages.',
          status: 'ok'
        },
        {
          node: 'response',
          edgeKey: 'resp-agent',
          timeMs: '1930ms',
          title: 'Swarm Completed & Streamed Back',
          detail: 'All 3 mini-robots collaborated behind one single OpenAI endpoint.',
          status: 'ok'
        }
      ];
    }

    if (selected === 'coding') {
      return [
        {
          node: 'agent',
          edgeKey: 'agent-master',
          timeMs: '0ms',
          title: 'Coding Agent Prompt',
          detail: `"${shortPrompt}" (≈ 48,200 raw tokens with build logs)`,
          status: 'active'
        },
        {
          node: 'master',
          edgeKey: 'master-diet',
          timeMs: '2ms',
          title: 'Master Virtual Key Verified',
          detail: `Validated ${stats.previewKey} locally on 127.0.0.1:4100.`,
          status: 'ok'
        },
        {
          node: 'diet',
          edgeKey: 'diet-router',
          timeMs: '16ms',
          title: 'Context Diet Stripped 72% Bloat',
          detail: '48.2K → 13.5K tokens (removed lockfiles, base64 blobs & repeated frames).',
          status: 'gold'
        },
        {
          node: 'router',
          edgeKey: 'router-byok',
          timeMs: '21ms',
          title: 'Smart Router Classified Task: CODING',
          detail: 'Picked best coding model with contextWindow ≥ 13.5K (0 external tokens used).',
          status: 'active'
        },
        {
          node: 'vault',
          edgeKey: 'vault-byok',
          timeMs: '24ms',
          title: 'AES-256 Vault Decrypted Key In-Memory',
          detail: 'Key decrypted only for outbound HTTPS request — never logged or exposed.',
          status: 'ok'
        },
        {
          node: 'byok',
          edgeKey: 'byok-resp',
          timeMs: '860ms',
          title: 'Coder Robot Streamed Fix (200 OK)',
          detail: 'Answered in < 1s with clean SSE token streaming.',
          status: 'ok'
        },
        {
          node: 'response',
          edgeKey: 'resp-agent',
          timeMs: '890ms',
          title: 'Saved 34.7K Tokens Locally',
          detail: 'Updated Context Diet SQLite savings ledger automatically.',
          status: 'ok'
        }
      ];
    }

    // auto
    return [
      {
        node: 'agent',
        edgeKey: 'agent-master',
        timeMs: '0ms',
        title: 'Prompt Entered Local Gateway',
        detail: `"${shortPrompt}" → http://127.0.0.1:4100/v1`,
        status: 'active'
      },
      {
        node: 'master',
        edgeKey: 'master-diet',
        timeMs: '2ms',
        title: 'Master Key Gatekeeper',
        detail: `Matched ${stats.previewKey} — one key for all 49+ providers.`,
        status: 'ok'
      },
      {
        node: 'diet',
        edgeKey: 'diet-router',
        timeMs: '9ms',
        title: 'Pre-Flight Token Counter (<25ms)',
        detail: 'Measured tokens & detected capabilities (chat / vision / tools) locally.',
        status: 'active'
      },
      {
        node: 'router',
        edgeKey: 'router-keyless',
        timeMs: '14ms',
        title: 'Smart Router + Health Radar',
        detail: 'Skipped cooled-down / degraded providers and selected fastest healthy neuron.',
        status: 'active'
      },
      {
        node: 'keyless',
        edgeKey: 'keyless-resp',
        timeMs: '620ms',
        title: 'Worker Robot Responded (200 OK)',
        detail: 'Streamed OpenAI-compatible SSE chunks back to your app.',
        status: 'ok'
      },
      {
        node: 'response',
        edgeKey: 'resp-agent',
        timeMs: '645ms',
        title: 'Delivered & Recorded',
        detail: 'Zero API keys exposed to client; telemetry updated locally.',
        status: 'ok'
      }
    ];
  };

  const runLiveRequest = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || !master?.masterKey) return;
    clearTimers();
    setLiveRunning(true);
    setLiveReply('');
    setTrace([]);
    setActiveNodes({ agent: 'active', master: 'ok', diet: 'active', router: 'active' });
    setActiveEdges({ 'agent-master': true, 'master-diet': true, 'diet-router': true });

    const startedAt = performance.now();
    const targetModel = mode === 'swarm' ? 'auto:swarm' : 'auto';
    const initialSteps: TraceStep[] = [
      {
        node: 'agent',
        edgeKey: 'agent-master',
        timeMs: '0ms',
        title: 'LIVE · Sent Real Prompt to Bridge',
        detail: `"${cleanPrompt.slice(0, 60)}" → POST /v1/chat/completions (model: "${targetModel}")`,
        status: 'active'
      },
      {
        node: 'master',
        edgeKey: 'master-diet',
        timeMs: '1ms',
        title: 'LIVE · Authenticated Master Key',
        detail: `Bearer ${stats.previewKey} (never exposed to browser logs).`,
        status: 'ok'
      }
    ];
    setTrace(initialSteps);

    try {
      const res = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${master.masterKey}`
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [{ role: 'user', content: cleanPrompt }],
          stream: false
        })
      });

      const elapsed = Math.round(performance.now() - startedAt);
      const providerId = res.headers.get('X-LLMWand-Provider') || 'auto';
      const modelId = res.headers.get('X-LLMWand-Model') || targetModel;
      const capability = res.headers.get('X-LLMWand-Capability') || 'chat';
      const handoffs = Number(res.headers.get('X-LLMWand-Handoffs') || '0');
      const dietSaved = Number(res.headers.get('X-LLMWand-Diet-Saved') || '0');
      const serverLatency = Number(res.headers.get('X-LLMWand-Latency-Ms') || elapsed);
      const swarmStages = res.headers.get('X-LLMWand-Swarm-Stages') || '';

      if (!res.ok) {
        const errText = await res.text();
        setActiveNodes((prev) => ({ ...prev, byok: 'warn', router: 'warn' }));
        setTrace((prev) => [
          ...prev,
          {
            node: 'router',
            edgeKey: 'router-byok',
            timeMs: `${elapsed}ms`,
            title: `LIVE · Request Failed (HTTP ${res.status})`,
            detail: errText.slice(0, 180) || 'No healthy provider available.',
            status: 'warn'
          }
        ]);
        return;
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data?.choices?.[0]?.message?.content || '(empty response)';

      const isLocal = ['ollama', 'lmstudio', 'llamacpp'].includes(providerId.toLowerCase());
      const isKeyless = Boolean(catalog?.keylessTab?.some((p) => p.id === providerId));
      const workerNode: NodeId = isLocal ? 'local' : isKeyless ? 'keyless' : 'byok';
      const workerEdge =
        workerNode === 'local'
          ? 'router-local'
          : workerNode === 'keyless'
            ? 'router-keyless'
            : 'router-byok';
      const respEdge =
        workerNode === 'local'
          ? 'local-resp'
          : workerNode === 'keyless'
            ? 'keyless-resp'
            : 'byok-resp';

      setActiveNodes({
        agent: 'ok',
        master: 'ok',
        diet: 'gold',
        router: handoffs > 0 ? 'gold' : 'ok',
        vault: workerNode === 'byok' || handoffs > 0 ? 'ok' : 'active',
        [workerNode]: 'ok',
        response: 'ok'
      });
      setActiveEdges({
        'agent-master': true,
        'master-diet': true,
        'diet-router': true,
        'vault-byok': workerNode === 'byok',
        [workerEdge]: true,
        [respEdge]: true,
        'resp-agent': true
      });

      const realSteps: TraceStep[] = [
        ...initialSteps,
        {
          node: 'router',
          edgeKey: workerEdge,
          timeMs: `${Math.min(25, Math.max(4, Math.round(elapsed * 0.05)))}ms`,
          title: `LIVE · Routed as "${capability}"${handoffs > 0 ? ` (${handoffs} failover${handoffs > 1 ? 's' : ''})` : ''}`,
          detail: swarmStages
            ? `Swarm stages: ${swarmStages}`
            : `Selected ${providerId} → ${modelId}`,
          status: handoffs > 0 ? 'gold' : 'active'
        },
        {
          node: workerNode,
          edgeKey: respEdge,
          timeMs: `${serverLatency || elapsed}ms`,
          title: `LIVE · ${providerId} Answered (200 OK)`,
          detail: `Model: ${modelId} · Latency: ${serverLatency || elapsed}ms${
            dietSaved > 0
              ? ` · Diet saved ${dietSaved} tok`
              : mode === 'coding'
                ? ' · Diet: 0 tok (short prompt, Pro required, or toggle off)'
                : ''
          }`,
          status: 'ok'
        },
        {
          node: 'response',
          edgeKey: 'resp-agent',
          timeMs: `${elapsed}ms`,
          title: 'LIVE · Delivered & Telemetry Updated',
          detail: `Received ${content.length.toLocaleString()} chars from real backend response.`,
          status: 'ok'
        }
      ];
      setTrace(realSteps);
      setLiveReply(content);
      if (onRefresh) await onRefresh();
    } catch (err) {
      const elapsed = Math.round(performance.now() - startedAt);
      setActiveNodes((prev) => ({ ...prev, router: 'warn' }));
      setTrace((prev) => [
        ...prev,
        {
          node: 'router',
          edgeKey: 'diet-router',
          timeMs: `${elapsed}ms`,
          title: 'LIVE · Network Error',
          detail: err instanceof Error ? err.message : 'Could not reach local bridge.',
          status: 'warn'
        }
      ]);
    } finally {
      setLiveRunning(false);
    }
  };

  const runSimulation = (overrideMode?: FlowMode) => {
    const selected = overrideMode || mode;
    const nextPrompt = overrideMode ? MODE_META[overrideMode].samplePrompt : prompt;
    if (overrideMode) {
      setMode(overrideMode);
      setPrompt(nextPrompt);
    }
    clearTimers();
    setRunning(true);
    setActiveNodes({});
    setActiveEdges({});
    setTrace([]);

    const steps = buildSteps(selected, nextPrompt);
    steps.forEach((step, idx) => {
      const id = window.setTimeout(() => {
        setActiveNodes((prev) => ({ ...prev, [step.node]: step.status }));
        setActiveEdges((prev) => ({ ...prev, [step.edgeKey]: true }));
        setTrace((prev) => [...prev, step]);
        if (idx === steps.length - 1) {
          const doneId = window.setTimeout(() => setRunning(false), 700);
          timersRef.current.push(doneId);
        }
      }, idx * 620);
      timersRef.current.push(id);
    });
  };

  const nodeStroke = (id: NodeId, fallback = '#26262B') => {
    const st = activeNodes[id];
    if (st === 'gold') return '#F5B742';
    if (st === 'warn') return '#F59E0B';
    if (st === 'ok') return '#34D399';
    if (st === 'active') return '#FF6B3D';
    return fallback;
  };

  const isActive = (id: NodeId) => Boolean(activeNodes[id]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Cpu className="w-6 h-6 text-[#FF6B3D]" />
            Neural Architecture Visualizer
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/35">
              Live + Simulator
            </span>
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Watch how your prompt passes through the Master Key, Context Diet, Smart Router, and
            mini-robot worker pools in real time.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAmbient((v) => !v)}
          className={`self-start lg:self-auto px-3.5 py-2 rounded-xl text-xs font-medium border flex items-center gap-2 transition ${
            ambient
              ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
              : 'bg-white/5 border-white/10 text-slate-400'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          Ambient Pulses: {ambient ? 'ON' : 'OFF'}
        </button>
      </div>

      {/* Live Telemetry Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#FF6B3D]" /> Routed Requests
          </div>
          <div className="text-xl font-bold font-mono text-white mt-1">
            {stats.totalRequests.toLocaleString()}
          </div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Scissors className="w-3.5 h-3.5 text-[#F5B742]" /> Diet Tokens Saved
          </div>
          <div className="text-xl font-bold font-mono text-[#F5B742] mt-1">
            {stats.dietSaved.toLocaleString()}
          </div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-emerald-400" /> BYOK Vault Keys
          </div>
          <div className="text-xl font-bold font-mono text-emerald-300 mt-1">
            {stats.byokKeys}
          </div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-sky-400" /> Local Bots Online
          </div>
          <div className="text-xl font-bold font-mono text-sky-300 mt-1">
            {stats.localOnline} · <span className="text-xs text-slate-400">{stats.keylessCount} keyless</span>
          </div>
        </div>
      </div>

      {/* Mode Selector + Prompt Bar */}
      <div className="glass-card rounded-2xl p-4 space-y-3 border border-[#26262B]">
        <div className="flex flex-wrap items-center gap-2">
          {(Object.keys(MODE_META) as FlowMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => runSimulation(m)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 ${
                mode === m
                  ? MODE_META[m].accent
                  : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <span>{MODE_META[m].label}</span>
              <span className="text-[10px] font-mono opacity-75">{MODE_META[m].badge}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && runSimulation()}
            placeholder="Type any prompt to watch it flow through LLMWand..."
            className="flex-1 bg-black/55 border border-white/15 focus:border-[#FF6B3D] rounded-xl px-4 py-2.5 text-xs text-white outline-none font-mono"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runSimulation()}
              disabled={running || liveRunning}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 disabled:opacity-60 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition"
            >
              {running ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Simulating...
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" /> Simulate
                </>
              )}
            </button>
            <button
              type="button"
              onClick={runLiveRequest}
              disabled={liveRunning || running || !prompt.trim() || !master?.masterKey}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF6B3D] to-[#FF3D00] hover:brightness-110 disabled:opacity-60 text-[#09090B] font-bold text-xs inline-flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(255,82,27,0.3)] transition"
            >
              {liveRunning ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Calling Bridge...
                </>
              ) : (
                <>
                  <Zap className="w-3.5 h-3.5 fill-current" /> Run Live Request
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Neural & Mini-Robot Canvas */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 border border-[#26262B] bg-[#09090B] overflow-x-auto">
        <svg
          viewBox="0 0 1000 420"
          className="w-full min-w-[780px] h-auto select-none"
          role="img"
          aria-label="LLMWand live neural architecture diagram"
        >
          <defs>
            <pattern id="neuralGrid" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#26262B" opacity="0.65" />
            </pattern>
            <radialGradient id="coreGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FF521B" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#09090B" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="goldGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#F5B742" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#09090B" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Background neural dots + glow halos */}
          <rect x="0" y="0" width="1000" height="420" rx="18" fill="url(#neuralGrid)" />
          <circle cx="510" cy="200" r="170" fill="url(#coreGlow)" />
          <circle cx="770" cy="200" r="140" fill="url(#goldGlow)" />

          {/* Synapses (Connections) */}
          <EdgePath d="M 155 190 C 195 190, 195 190, 235 190" active={activeEdges['agent-master']} ambient={ambient} color="#FF6B3D" dur="2.6s" />
          <EdgePath d="M 365 190 C 405 190, 400 100, 440 100" active={activeEdges['master-diet']} ambient={ambient} color="#F5B742" dur="3.1s" />
          <EdgePath d="M 510 140 L 510 164" active={activeEdges['diet-router']} ambient={ambient} color="#FF6B3D" dur="2.0s" />
          <EdgePath d="M 510 246 L 510 272" active={activeEdges['vault-byok']} ambient={ambient} color="#34D399" dur="2.8s" />

          {/* Router → Worker Bots */}
          <EdgePath
            d="M 585 195 C 635 195, 635 90, 690 90"
            active={activeEdges['router-keyless']}
            ambient={ambient}
            color="#38BDF8"
            dur="2.7s"
          />
          <EdgePath
            d="M 585 205 C 635 205, 635 205, 690 205"
            active={activeEdges['router-byok']}
            warn={activeNodes.byok === 'warn'}
            ambient={ambient}
            color="#FF6B3D"
            dur="2.3s"
          />
          <EdgePath
            d="M 585 215 C 635 215, 635 320, 690 320"
            active={activeEdges['router-local']}
            ambient={ambient}
            color="#34D399"
            dur="3.4s"
          />

          {/* Workers → Response Orb */}
          <EdgePath
            d="M 835 90 C 875 90, 875 190, 900 190"
            active={activeEdges['keyless-resp']}
            ambient={ambient}
            color="#34D399"
            dur="2.9s"
          />
          <EdgePath
            d="M 835 205 L 900 205"
            active={activeEdges['byok-resp']}
            ambient={ambient}
            color="#34D399"
            dur="2.5s"
          />
          <EdgePath
            d="M 835 320 C 875 320, 875 220, 900 220"
            active={activeEdges['local-resp']}
            ambient={ambient}
            color="#34D399"
            dur="3.2s"
          />

          {/* Return Arc back to Agent */}
          <EdgePath
            d="M 935 250 C 935 395, 90 395, 90 245"
            active={activeEdges['resp-agent']}
            ambient={ambient}
            color="#34D399"
            dur="4.8s"
          />

          {/* Column Labels */}
          <text x="90" y="34" textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
            1. AGENT
          </text>
          <text x="300" y="34" textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
            2. MASTER KEY
          </text>
          <text x="510" y="34" textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
            3. LOCAL BRAIN
          </text>
          <text x="762" y="34" textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
            4. WORKER BOTS
          </text>
          <text x="935" y="34" textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
            5. STREAM
          </text>

          {/* Node 1: Agent */}
          <g>
            <rect x="25" y="140" width="130" height="100" rx="16" fill="#16161A" stroke={nodeStroke('agent', '#334155')} strokeWidth={isActive('agent') ? 2.4 : 1.4} />
            <MiniBotIcon x={90} y={175} color={nodeStroke('agent', '#FF6B3D')} active={isActive('agent')} />
            <text x="90" y="207" textAnchor="middle" fill="#F8FAFC" fontSize="12" fontWeight="700">Coding Agents</text>
            <text x="90" y="224" textAnchor="middle" fill="#94A3B8" fontSize="8.2" fontFamily="JetBrains Mono, monospace">Claude·Cursor·Cline</text>
          </g>

          {/* Node 2: Master Key */}
          <g>
            <rect x="235" y="140" width="130" height="100" rx="16" fill="#16161A" stroke={nodeStroke('master', '#FF521B')} strokeWidth={isActive('master') ? 2.4 : 1.4} />
            <MiniBotIcon x={300} y={175} color={nodeStroke('master', '#F5B742')} active={isActive('master')} />
            <text x="300" y="207" textAnchor="middle" fill="#F8FAFC" fontSize="12" fontWeight="700">Master Key</text>
            <text x="300" y="224" textAnchor="middle" fill="#FF6B3D" fontSize="9.5" fontFamily="JetBrains Mono, monospace">{stats.previewKey}</text>
          </g>

          {/* Node 3A: Context Diet */}
          <g>
            <rect x="435" y="60" width="150" height="78" rx="14" fill="#16161A" stroke={nodeStroke('diet', '#3B2F14')} strokeWidth={isActive('diet') ? 2.4 : 1.4} />
            <text x="510" y="90" textAnchor="middle" fill="#F5B742" fontSize="11.5" fontWeight="700">✂ Context Diet</text>
            <text x="510" y="108" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Strips logs &amp; blobs</text>
            <text x="510" y="123" textAnchor="middle" fill="#94A3B8" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Saved: {stats.dietSaved.toLocaleString()} tok</text>
          </g>

          {/* Node 3B: Smart Router */}
          <g>
            <rect x="435" y="164" width="150" height="82" rx="16" fill="#16161A" stroke={nodeStroke('router', '#FF6B3D')} strokeWidth={isActive('router') ? 2.6 : 1.6} />
            <MiniBotIcon x={510} y={192} color={nodeStroke('router', '#FF6B3D')} active={isActive('router')} size={20} />
            <text x="510" y="220" textAnchor="middle" fill="#FFFFFF" fontSize="12" fontWeight="700">Smart Router</text>
            <text x="510" y="235" textAnchor="middle" fill="#FF6B3D" fontSize="8.2" fontFamily="JetBrains Mono, monospace">&lt;25ms · Health Radar</text>
          </g>

          {/* Node 3C: AES-256 Vault */}
          <g>
            <rect x="435" y="272" width="150" height="74" rx="14" fill="#16161A" stroke={nodeStroke('vault', '#1E3A2F')} strokeWidth={isActive('vault') ? 2.4 : 1.4} />
            <text x="510" y="301" textAnchor="middle" fill="#34D399" fontSize="11.5" fontWeight="700">🔐 AES-256 Vault</text>
            <text x="510" y="319" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Key Pool &amp; Failover</text>
            <text x="510" y="334" textAnchor="middle" fill="#94A3B8" fontSize="8.5" fontFamily="JetBrains Mono, monospace">{stats.byokKeys} keys encrypted</text>
          </g>

          {/* Node 4A: Keyless Cloud Bot */}
          <g>
            <rect x="690" y="50" width="145" height="80" rx="14" fill="#16161A" stroke={nodeStroke('keyless', '#1E3A4C')} strokeWidth={isActive('keyless') ? 2.4 : 1.4} />
            <MiniBotIcon x={762} y={78} color={nodeStroke('keyless', '#38BDF8')} active={isActive('keyless')} size={20} />
            <text x="762" y="106" textAnchor="middle" fill="#F8FAFC" fontSize="11.5" fontWeight="700">Keyless Bot</text>
            <text x="762" y="121" textAnchor="middle" fill="#38BDF8" fontSize="9" fontFamily="JetBrains Mono, monospace">
              {mode === 'swarm' ? 'Scout Stage' : `${stats.keylessCount} cloud endpoints`}
            </text>
          </g>

          {/* Node 4B: BYOK Bot */}
          <g>
            <rect x="690" y="165" width="145" height="80" rx="14" fill="#16161A" stroke={nodeStroke('byok', '#3F281E')} strokeWidth={isActive('byok') ? 2.4 : 1.4} />
            <MiniBotIcon x={762} y={193} color={nodeStroke('byok', '#FF6B3D')} active={isActive('byok')} size={20} />
            <text x="762" y="221" textAnchor="middle" fill="#F8FAFC" fontSize="11.5" fontWeight="700">BYOK Vault Bot</text>
            <text x="762" y="236" textAnchor="middle" fill={activeNodes.byok === 'warn' ? '#F59E0B' : '#FF6B3D'} fontSize="9" fontFamily="JetBrains Mono, monospace">
              {activeNodes.byok === 'warn'
                ? '429 → Rotating!'
                : mode === 'swarm'
                  ? 'Architect Stage'
                  : `${stats.byokKeys} pooled keys`}
            </text>
          </g>

          {/* Node 4C: Local Runtime Bot */}
          <g>
            <rect x="690" y="280" width="145" height="80" rx="14" fill="#16161A" stroke={nodeStroke('local', '#1E3A2F')} strokeWidth={isActive('local') ? 2.4 : 1.4} />
            <MiniBotIcon x={762} y={308} color={nodeStroke('local', '#34D399')} active={isActive('local')} size={20} />
            <text x="762" y="336" textAnchor="middle" fill="#F8FAFC" fontSize="11.5" fontWeight="700">Local GPU Bot</text>
            <text x="762" y="351" textAnchor="middle" fill="#34D399" fontSize="9" fontFamily="JetBrains Mono, monospace">
              {mode === 'swarm'
                ? 'Coder Stage'
                : stats.localOnline > 0
                  ? `${stats.localOnline} runtime(s) live`
                  : 'Ollama / LM Studio'}
            </text>
          </g>

          {/* Node 5: Response Stream */}
          <g>
            <circle cx="935" cy="205" r="40" fill="#16161A" stroke={nodeStroke('response', '#34D399')} strokeWidth={isActive('response') ? 2.8 : 1.6} />
            <text x="935" y="201" textAnchor="middle" fill="#34D399" fontSize="11" fontWeight="700">SSE</text>
            <text x="935" y="216" textAnchor="middle" fill="#CBD5E1" fontSize="9" fontFamily="JetBrains Mono, monospace">200 OK</text>
          </g>

          <text x="500" y="399" textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
            ◀─── Streamed OpenAI / Anthropic tokens return directly to your editor (100% local, zero prompts stored) ───
          </text>
        </svg>
      </div>

      {/* Live Execution Trace */}
      <div className="glass-card rounded-2xl p-5 border border-[#26262B] space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#FF6B3D]" />
            Backend Execution Trace
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {trace.length === 0 ? 'Click "Simulate Prompt Flow" to animate' : `${trace.length} step(s)`}
          </span>
        </div>

        {trace.length === 0 ? (
          <div className="p-4 rounded-xl bg-black/35 border border-white/5 text-xs text-slate-400 flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            Everything in this visualizer runs locally in your browser using your live bridge stats.
            Try switching between <strong className="text-white">Auto Route</strong>,{' '}
            <strong className="text-sky-300">Coding + Diet</strong>,{' '}
            <strong className="text-amber-300">429 Failover</strong>, and{' '}
            <strong className="text-[#F5B742]">Swarm Robots</strong>.
          </div>
        ) : (
          <div className="space-y-2">
            {trace.map((step, i) => {
              const badgeColor =
                step.status === 'warn'
                  ? 'border-amber-400/40 bg-amber-500/10 text-amber-300'
                  : step.status === 'gold'
                    ? 'border-[#F5B742]/45 bg-[#F5B742]/10 text-[#F5B742]'
                    : step.status === 'ok'
                      ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
                      : 'border-[#FF6B3D]/40 bg-[#FF6B3D]/10 text-[#FF6B3D]';
              return (
                <div
                  key={`${step.node}-${i}`}
                  className="p-3 rounded-xl bg-black/45 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <span className={`font-mono text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${badgeColor}`}>
                      {step.timeMs}
                    </span>
                    <div>
                      <div className="font-semibold text-white">{step.title}</div>
                      <div className="text-slate-400 font-mono text-[11px] mt-0.5">{step.detail}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {liveReply && (
          <div className="mt-3 p-4 rounded-xl bg-emerald-500/5 border border-emerald-400/25 space-y-1.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-300 font-semibold">
              Live Model Reply
            </div>
            <div className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
              {liveReply}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
