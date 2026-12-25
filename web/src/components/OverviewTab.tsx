import React, { useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Lock,
  Megaphone,
  Network,
  Plus,
  RefreshCw,
  Scissors,
  Shield,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react';
import {
  api,
  AnalyticsResponse,
  AnnouncementItem,
  CustomRuleTask,
  LicenseStatus,
  MasterKeyInfo,
  ProviderItem,
  RuntimeSettings
} from '../lib/api';

interface Props {
  master: MasterKeyInfo | null;
  analytics: AnalyticsResponse | null;
  settings: RuntimeSettings | null;
  license: LicenseStatus | null;
  announcements: AnnouncementItem[];
  providers?: ProviderItem[];
  onOpenProModal: () => void;
  onUpdateSettings: (patch: Partial<RuntimeSettings>) => Promise<void>;
  onClearPressure: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

const STRATEGIES: Array<{ id: RuntimeSettings['strategy']; label: string; desc: string }> = [
  { id: 'balanced', label: 'Balanced', desc: 'Reliability 35% · Speed 30% · Intelligence 35%' },
  { id: 'smartest', label: 'Smartest', desc: 'Prioritizes highest IQ for SQL & complex code' },
  { id: 'fastest', label: 'Fastest', desc: 'Prioritizes LPU & sub-second inference' },
  { id: 'reliable', label: 'Most Reliable', desc: 'Prioritizes proven 95%+ uptime endpoints' },
  { id: 'keyless_first', label: 'Keyless Only', desc: 'Strictly local + zero-signup cloud models' }
];

export const OverviewTab: React.FC<Props> = ({
  master,
  analytics,
  settings,
  license,
  announcements,
  providers = [],
  onOpenProModal,
  onUpdateSettings,
  onClearPressure,
  onRefreshAll
}) => {
  const [revealKey, setRevealKey] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  // Custom Routing Rules state
  const isPro = Boolean(license?.tier && license.tier !== 'free');
  const [ruleName, setRuleName] = useState('');
  const [ruleTask, setRuleTask] = useState<CustomRuleTask>('coding');
  const [ruleProvider, setRuleProvider] = useState('');
  const [ruleModel, setRuleModel] = useState('');
  const [ruleMsg, setRuleMsg] = useState<string | null>(null);
  const [ruleBusy, setRuleBusy] = useState(false);

  // Context Diet Live Preview state
  const [dietInput, setDietInput] = useState('');
  const [dietPreviewBusy, setDietPreviewBusy] = useState(false);
  const [dietPreviewErr, setDietPreviewErr] = useState<string | null>(null);
  const [dietPreview, setDietPreview] = useState<{
    originalTokens: number;
    compressedTokens: number;
    savedTokens: number;
    savedPercent: number;
    previewText: string;
  } | null>(null);

  const handlePreviewDiet = async () => {
    if (!dietInput.trim()) return;
    setDietPreviewBusy(true);
    setDietPreviewErr(null);
    try {
      const res = await api.previewContextDiet(dietInput);
      setDietPreview(res);
    } catch (err: any) {
      setDietPreviewErr(err?.message || 'Preview failed.');
    } finally {
      setDietPreviewBusy(false);
    }
  };

  const handleAddRule = async () => {
    if (!isPro) {
      onOpenProModal();
      return;
    }
    if (!ruleName.trim() || !ruleProvider.trim()) {
      setRuleMsg('Rule name and target provider are required.');
      return;
    }
    setRuleBusy(true);
    setRuleMsg(null);
    try {
      await api.createRule({
        name: ruleName.trim(),
        matchTask: ruleTask,
        targetProviderId: ruleProvider.trim(),
        targetModelId: ruleModel.trim() || undefined,
        enabled: true
      });
      setRuleName('');
      setRuleModel('');
      await onRefreshAll();
    } catch (err: any) {
      if (err?.requiresPro) onOpenProModal();
      setRuleMsg(err?.message || 'Failed to add rule.');
    } finally {
      setRuleBusy(false);
    }
  };

  const handleToggleRule = async (id: string, enabled: boolean) => {
    if (!isPro && !enabled) {
      onOpenProModal();
      return;
    }
    setRuleMsg(null);
    try {
      await api.updateRule(id, { enabled: !enabled });
      await onRefreshAll();
    } catch (err: any) {
      if (err?.requiresPro) onOpenProModal();
      setRuleMsg(err?.message || 'Failed to update rule.');
    }
  };

  const handleDeleteRule = async (id: string) => {
    setRuleMsg(null);
    try {
      await api.deleteRule(id);
      await onRefreshAll();
    } catch (err: any) {
      setRuleMsg(err?.message || 'Failed to delete rule.');
    }
  };

  const copyText = (val: string, tag: string) => {
    navigator.clipboard.writeText(val);
    setCopied(tag);
    setTimeout(() => setCopied(null), 1600);
  };

  const handleClear = async () => {
    setClearing(true);
    await onClearPressure();
    setClearing(false);
  };

  const handleToggleDiet = async () => {
    if (!license?.entitlements.context_diet) {
      onOpenProModal();
      return;
    }
    await onUpdateSettings({ contextDietEnabled: !settings?.contextDietEnabled });
  };

  const pressureCount =
    (analytics?.activePressure.length || 0) + (analytics?.providerCooldowns.length || 0);

  return (
    <div className="space-y-6">
      {/* Live Admin Broadcast Banner */}
      {announcements.length > 0 && (() => {
        const banner = announcements[0];
        const tone =
          banner.severity === 'warning'
            ? 'border-amber-400/40 bg-amber-500/10'
            : banner.severity === 'info'
              ? 'border-cyan-400/35 bg-cyan-500/10'
              : 'border-violet-500/35 bg-violet-500/10';
        const iconTone =
          banner.severity === 'warning'
            ? 'text-amber-300'
            : banner.severity === 'info'
              ? 'text-cyan-300'
              : 'text-violet-300';
        return (
          <div className={`glass-card rounded-2xl px-5 py-3.5 flex items-start gap-3 ${tone}`}>
            <Megaphone className={`w-4 h-4 shrink-0 mt-0.5 ${iconTone}`} />
            <div className="text-xs">
              <span className="font-bold text-white">{banner.title}:</span>{' '}
              <span className="text-slate-300">{banner.message}</span>
            </div>
          </div>
        );
      })()}

      {/* Horizontal Go Pro Redirect Strip */}
      {!isPro && (
        <div className="glass-card rounded-2xl px-5 py-4 border border-white/15 bg-gradient-to-r from-[#0b0f1a] via-[#101420] to-[#0b0f1a] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">Go Pro for $19 a year</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Unlock Context Diet, Swarm Mode, Auto-Injector, Custom Routing, LAN Mesh &amp; Team Keys. One key, every device. Cancel anytime; the router stays free forever.
              </div>
            </div>
          </div>
          <a
            href={
              (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_LANDING_URL ||
              'https://landing-zeta-brown-47.vercel.app/#pricing'
            }
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-200 text-[#0a0a0a] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
          >
            Go Pro <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {/* Master Virtual Key Bar */}
      <div className="glass-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-cyan-500/20">
        <div>
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-cyan-400 font-semibold">
            <Sparkles className="w-3.5 h-3.5" /> Unified Master Virtual Key
          </div>
          <p className="text-sm text-slate-400 mt-1">
            Plug this single key into Claude Code, Cline, OpenCode, Aider, or any OpenAI SDK.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 font-mono text-sm">
            <span className="text-cyan-300">
              {master
                ? revealKey
                  ? master.masterKey
                  : `${master.masterKey.slice(0, 12)}••••••••••••••••${master.masterKey.slice(-4)}`
                : 'Loading...'}
            </span>
            <button
              onClick={() => setRevealKey(!revealKey)}
              className="text-slate-400 hover:text-white p-1"
            >
              {revealKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
            <button
              onClick={() => master && copyText(master.masterKey, 'key')}
              className="text-cyan-400 hover:text-cyan-200 p-1"
            >
              {copied === 'key' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>

          <button
            onClick={() => master && copyText(master.openaiBaseUrl, 'url')}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono text-slate-200 flex items-center gap-1.5"
          >
            {copied === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {master?.openaiBaseUrl || 'http://127.0.0.1:4100/v1'}
          </button>

          <button
            onClick={onRefreshAll}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Est. Money Saved</div>
          <div className="text-2xl font-bold text-amber-400 mt-1 font-mono">
            ${(analytics?.estimatedSavedUsd ?? 0).toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">vs paid frontier APIs</div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Total Routed Calls</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">
            {analytics?.totalRequests ?? 0}
          </div>
          <div className="text-[11px] text-emerald-400 mt-1">
            {analytics?.successRate ?? 100}% success rate
          </div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Seamless Handoffs</div>
          <div className="text-2xl font-bold text-cyan-400 mt-1 font-mono">
            {analytics?.seamlessHandoffs ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">tasks rescued from 429/503</div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Tokens Processed</div>
          <div className="text-2xl font-bold text-violet-400 mt-1 font-mono">
            {(((analytics?.totalInputTokens || 0) + (analytics?.totalOutputTokens || 0)) / 1000).toFixed(1)}K
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            In: {((analytics?.totalInputTokens || 0) / 1000).toFixed(1)}K · Out: {((analytics?.totalOutputTokens || 0) / 1000).toFixed(1)}K
          </div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">Avg Latency</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">
            {analytics?.avgLatencyMs ?? 0} ms
          </div>
          <div className="text-[11px] text-slate-500 mt-1">across healthy routes</div>
        </div>
      </div>

      {/* Routing Strategy + Privacy Shield & Context Diet */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 glass-card rounded-2xl p-5">
          <h3 className="font-semibold text-white flex items-center gap-2 mb-1">
            <Zap className="w-4 h-4 text-cyan-400" /> Middle Bridge Routing Strategy
          </h3>
          <p className="text-xs text-slate-400 mb-4">
            Pre-flight token filtering and capability hiring run locally at 0 token cost.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {STRATEGIES.map((st) => {
              const active = settings?.strategy === st.id;
              return (
                <button
                  key={st.id}
                  onClick={() => onUpdateSettings({ strategy: st.id })}
                  className={`text-left p-3 rounded-xl border transition-all ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400/60 shadow-[0_0_20px_rgba(34,211,238,0.12)]'
                      : 'bg-white/[0.02] border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="text-sm font-semibold text-white">{st.label}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{st.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          {/* Privacy Shield */}
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white text-sm flex items-center gap-2">
                <Shield className="w-4 h-4 text-violet-400" /> Privacy Shield
              </h3>
              <button
                onClick={() => onUpdateSettings({ privacyShield: !settings?.privacyShield })}
                className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                  settings?.privacyShield ? 'bg-emerald-400 justify-end' : 'bg-slate-600 justify-start'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-obsidian" />
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Auto-skips free providers flagged as training on prompts.
            </p>
          </div>

          {/* Pro Context Diet */}
          <div className="glass-card rounded-2xl p-4 border-amber-400/20">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white text-sm flex items-center gap-2">
                <Scissors className="w-4 h-4 text-amber-400" /> Context Diet
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono flex items-center gap-0.5">
                  <Crown className="w-2.5 h-2.5" /> PRO
                </span>
              </h3>
              <button
                onClick={handleToggleDiet}
                className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                  settings?.contextDietEnabled ? 'bg-amber-400 justify-end' : 'bg-slate-600 justify-start'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-obsidian" />
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Trims bloated 40K+ agent tool outputs so fast free models never choke on large repos.
            </p>
          </div>

          {/* Opt-in LAN / Tailscale Binding */}
          <div className="glass-card rounded-2xl p-4 border-cyan-500/20">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white text-sm flex items-center gap-2">
                <Network className="w-4 h-4 text-cyan-400" /> LAN / Tailscale
              </h3>
              <button
                onClick={() => onUpdateSettings({ lanBindingEnabled: !settings?.lanBindingEnabled })}
                className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                  settings?.lanBindingEnabled ? 'bg-cyan-400 justify-end' : 'bg-slate-600 justify-start'
                }`}
                title="Opt-in bind to 0.0.0.0 for LAN / Tailscale access"
              >
                <span className="w-4 h-4 rounded-full bg-obsidian" />
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Default host is <span className="font-mono text-slate-200">{settings?.activeHost || '127.0.0.1'}</span>. Enable to bind <span className="font-mono text-cyan-300">0.0.0.0</span>.
            </p>
            {settings?.lanUrls && settings.lanUrls.length > 0 && (
              <div className="mt-2 font-mono text-[10px] text-cyan-300 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 truncate">
                {settings.lanUrls[0]}
              </div>
            )}
            {settings?.restartRequired && (
              <div className="mt-2 text-[10px] text-amber-300 bg-amber-500/10 border border-amber-400/30 rounded-lg px-2.5 py-1.5">
                Restart bridge with{' '}
                <span className="font-mono">
                  {settings.lanBindingEnabled ? 'HOST=0.0.0.0' : 'HOST=127.0.0.1'}
                </span>{' '}
                to apply.
              </div>
            )}
          </div>

          {/* Global Health Radar (Waze for Free AI) */}
          <div className="glass-card rounded-2xl p-4 border-emerald-500/20">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white text-sm flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" /> Global Health Radar
              </h3>
              <button
                onClick={() =>
                  onUpdateSettings({ healthRadarEnabled: !(settings?.healthRadarEnabled !== false) })
                }
                className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                  settings?.healthRadarEnabled !== false
                    ? 'bg-emerald-400 justify-end'
                    : 'bg-slate-600 justify-start'
                }`}
                title="Opt-in anonymous community outage routing (no keys or prompts)"
              >
                <span className="w-4 h-4 rounded-full bg-obsidian" />
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Anonymous outage radar routes around globally degraded providers automatically.
            </p>
            {analytics?.globalRadar?.degradedProviders &&
              analytics.globalRadar.degradedProviders.length > 0 && (
                <div className="mt-2 text-[10px] font-mono text-amber-300 bg-amber-500/10 border border-amber-400/30 rounded-lg px-2.5 py-1.5">
                  Degraded globally: {analytics.globalRadar.degradedProviders.join(', ')}
                </div>
              )}
          </div>
        </div>
      </div>

      {/* Router Pressure Panel */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="font-semibold text-white flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-400" /> Router Pressure & Auto-Quarantine
              <span className="ml-1 text-xs font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                {pressureCount} active
              </span>
            </h3>
          </div>
          {pressureCount > 0 && (
            <button
              onClick={handleClear}
              disabled={clearing}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/30 text-xs font-medium"
            >
              {clearing ? 'Clearing...' : 'Clear All Pressure'}
            </button>
          )}
        </div>

        {pressureCount === 0 ? (
          <div className="text-xs text-emerald-400/90 bg-emerald-500/5 border border-emerald-500/20 rounded-xl px-4 py-3">
            All configured routes are healthy. Zero active cooldowns or quarantined models.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {analytics?.providerCooldowns.map((cd) => (
              <div
                key={`pcd-${cd.providerId}`}
                className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs"
              >
                <div className="flex items-center justify-between font-semibold text-amber-300">
                  <span>Provider Backoff: {cd.providerId}</span>
                  <span className="font-mono">
                    {Math.max(1, Math.round((cd.until - Date.now()) / 1000))}s left
                  </span>
                </div>
                <div className="text-slate-300 mt-1">{cd.reason}</div>
              </div>
            ))}
            {analytics?.activePressure.map((p) => (
              <div
                key={`${p.providerId}-${p.modelId}`}
                className="bg-rose-500/5 border border-rose-500/25 rounded-xl p-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-white">
                    {p.providerId} / {p.modelId}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-amber-500/20 text-amber-300">
                    {p.quarantined ? 'Quarantined' : `Cooldown (${p.consecutiveFailures})`}
                  </span>
                </div>
                {p.lastError && (
                  <p className="text-slate-400 mt-1.5 font-mono text-[11px] line-clamp-2">
                    {p.lastError}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Custom Routing Rules (Pro) */}
      <div className="glass-card rounded-2xl p-5 border-amber-400/20">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="font-semibold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" /> Custom Routing Rules
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono flex items-center gap-0.5">
                <Crown className="w-2.5 h-2.5" /> PRO
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Override default strategy scoring by pinning task types to a preferred provider or model.
            </p>
          </div>
          {!isPro && (
            <button
              onClick={onOpenProModal}
              className="px-3 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 text-xs font-semibold flex items-center gap-1.5"
            >
              <Lock className="w-3 h-3" /> Unlock with Pro
            </button>
          )}
        </div>

        {isPro && (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 mb-3">
            <input
              placeholder="Rule name (e.g. Fast Coding)"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              className="bg-black/50 border border-white/15 focus:border-amber-400 rounded-xl px-3 py-2 text-xs text-white outline-none"
            />
            <select
              value={ruleTask}
              onChange={(e) => setRuleTask(e.target.value as CustomRuleTask)}
              className="bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              <option value="all">all tasks</option>
              <option value="coding">coding / sql</option>
              <option value="reasoning">reasoning</option>
              <option value="fast">fast / short</option>
              <option value="vision">vision</option>
            </select>
            <select
              value={ruleProvider}
              onChange={(e) => setRuleProvider(e.target.value)}
              className="bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              <option value="">Target provider...</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </select>
            <input
              placeholder="Model ID (optional)"
              value={ruleModel}
              onChange={(e) => setRuleModel(e.target.value)}
              className="bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
            />
            <button
              disabled={ruleBusy}
              onClick={handleAddRule}
              className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-obsidian font-semibold text-xs flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Rule
            </button>
          </div>
        )}

        {ruleMsg && (
          <div className="mb-3 text-xs text-rose-300 bg-rose-500/10 border border-rose-400/30 rounded-xl px-3 py-2">
            {ruleMsg}
          </div>
        )}

        {(settings?.customRules?.length || 0) === 0 ? (
          <div className="text-xs text-slate-400 bg-black/30 border border-white/5 rounded-xl px-4 py-3">
            {isPro
              ? 'No custom routing rules yet. Add one above to pin tasks to your favorite provider.'
              : 'Upgrade to LLMWand Pro to pin coding, reasoning, vision, or fast tasks to specific providers.'}
          </div>
        ) : (
          <div className="space-y-2">
            {(settings?.customRules || []).map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-white">{r.name}</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 uppercase">
                    {r.matchTask}
                  </span>
                  <span className="text-slate-400">→</span>
                  <span className="font-mono text-cyan-300">
                    {r.targetProviderId}
                    {r.targetModelId ? `/${r.targetModelId}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleRule(r.id, r.enabled)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold ${
                      r.enabled
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-700/60 text-slate-400'
                    }`}
                  >
                    {r.enabled ? 'On' : 'Paused'}
                  </button>
                  <button
                    onClick={() => handleDeleteRule(r.id)}
                    className="p-1 text-rose-400 hover:text-rose-200"
                    title="Delete rule"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Context Diet Live Preview */}
      <div className="glass-card rounded-2xl p-5 border-cyan-500/20">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="font-semibold text-white flex items-center gap-2">
              <Scissors className="w-4 h-4 text-cyan-400" /> Context Diet Live Preview
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Paste a bulky tool log, git diff, lockfile, or messages JSON array to test local compression savings (0 API tokens).
            </p>
          </div>
          {!isPro && (
            <button
              onClick={onOpenProModal}
              className="px-3 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 text-xs font-semibold flex items-center gap-1.5"
            >
              <Crown className="w-3 h-3" /> Unlock Context Diet (PRO)
            </button>
          )}
        </div>

        <div className="space-y-2.5">
          <textarea
            rows={4}
            value={dietInput}
            onChange={(e) => setDietInput(e.target.value)}
            placeholder="Paste a large terminal log, diff, package-lock.json snippet, or JSON messages array..."
            className="w-full bg-black/50 border border-white/15 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              disabled={dietPreviewBusy || !dietInput.trim()}
              onClick={handlePreviewDiet}
              className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {dietPreviewBusy ? 'Calculating...' : 'Preview Savings'}
            </button>

            {dietPreview && (
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="text-slate-400">
                  {dietPreview.originalTokens.toLocaleString()} → {dietPreview.compressedTokens.toLocaleString()} tok
                </span>
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 font-semibold">
                  Saved {dietPreview.savedTokens.toLocaleString()} tok ({dietPreview.savedPercent}%)
                </span>
              </div>
            )}
          </div>

          {dietPreviewErr && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/30 rounded-xl px-3 py-2">
              {dietPreviewErr}
            </div>
          )}

          {dietPreview && (
            <pre className="max-h-48 overflow-auto bg-black/55 border border-white/10 rounded-xl p-3 text-[11px] font-mono text-cyan-200 whitespace-pre-wrap">
              {dietPreview.previewText}
            </pre>
          )}
        </div>
      </div>

      {/* Recent Routing Feed */}
      <div className="glass-card rounded-2xl p-5">
        <h3 className="font-semibold text-white flex items-center gap-2 mb-3">
          <Activity className="w-4 h-4 text-cyan-400" /> Recent Routing Activity
        </h3>
        {!analytics?.recentLogs.length ? (
          <div className="text-xs text-slate-400 py-6 text-center">
            No requests logged yet. Send a message in Playground or connect Claude Code.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="pb-2 font-medium">Time</th>
                  <th className="pb-2 font-medium">Capability</th>
                  <th className="pb-2 font-medium">Routed Model</th>
                  <th className="pb-2 font-medium">Tokens</th>
                  <th className="pb-2 font-medium">Latency</th>
                  <th className="pb-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {analytics.recentLogs.slice(0, 12).map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 text-slate-400">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5">
                      <span className="px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-300 border border-violet-500/30">
                        {log.capability}
                      </span>
                    </td>
                    <td className="py-2.5 text-white">
                      <span className="text-cyan-400">{log.routedProvider}</span>/{log.routedModel}
                    </td>
                    <td className="py-2.5 text-slate-300">
                      {log.inputTokens} → {log.outputTokens}
                    </td>
                    <td className="py-2.5 text-slate-300">{log.latencyMs}ms</td>
                    <td className="py-2.5">
                      {log.status === 'success' && <span className="text-emerald-400">OK</span>}
                      {log.status === 'handoff_success' && (
                        <span className="text-cyan-400">Rescued ({log.handoffs} hop)</span>
                      )}
                      {log.status === 'error' && <span className="text-rose-400">Failed</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
