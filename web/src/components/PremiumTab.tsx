import React, { useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Crown,
  Database,
  ExternalLink,
  KeyRound,
  Network,
  RefreshCw,
  Scissors,
  Sparkles,
  Users,
  Zap
} from 'lucide-react';
import { api, LicenseStatus, UpdateCheckResponse } from '../lib/api';

interface Props {
  license: LicenseStatus | null;
  updateInfo: UpdateCheckResponse | null;
  onRefresh: () => Promise<void>;
  onUpdateInfo: (info: UpdateCheckResponse) => void;
}

const PRO_FEATURES = [
  {
    icon: Scissors,
    title: 'Context Diet',
    desc: 'Shrinks 40K–150K+ agent logs, lockfiles, and diffs by 60–80%.'
  },
  {
    icon: Zap,
    title: 'Custom Routing Rules',
    desc: 'Pin coding, reasoning, vision, or fast tasks to preferred providers.'
  },
  {
    icon: Sparkles,
    title: '1-Click Auto-Injector',
    desc: 'Safely writes LLMWand configs into Claude Code, Continue & Aider.'
  },
  {
    icon: Crown,
    title: 'Swarm Mode (auto:swarm)',
    desc: '3-stage Scout → Architect → Coder pipeline for complex tasks.'
  },
  {
    icon: Network,
    title: 'LAN Compute Mesh',
    desc: 'Pool Ollama / llama.cpp nodes across Wi-Fi & Tailscale machines.'
  },
  {
    icon: Users,
    title: 'Team Virtual Keys',
    desc: 'Issue scoped sk-lw-... keys with daily request & token quota caps.'
  }
];

const POLAR_CHECKOUT_URL =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_POLAR_CHECKOUT_URL ||
  'https://landing-zeta-brown-47.vercel.app/#pricing';

const LANDING_PRICING_URL =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_LANDING_URL ||
  'https://landing-zeta-brown-47.vercel.app/#pricing';

export const PremiumTab: React.FC<Props> = ({
  license,
  updateInfo,
  onRefresh,
  onUpdateInfo
}) => {
  const isPro = Boolean(license?.tier && license.tier !== 'free');
  const [checking, setChecking] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [busyKey, setBusyKey] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      const info = await api.refreshUpdates();
      onUpdateInfo(info);
      await onRefresh();
    } finally {
      setChecking(false);
    }
  };

  const handleActivate = async () => {
    if (!keyInput.trim()) return;
    setBusyKey(true);
    setKeyMsg(null);
    try {
      const res = await api.activateLicense(keyInput.trim());
      if (res.ok) {
        setKeyMsg({
          ok: true,
          text: `Activated LLMWand ${res.status?.tier?.toUpperCase() || 'PRO'} license!`
        });
        setKeyInput('');
        await onRefresh();
      } else {
        setKeyMsg({ ok: false, text: res.error || 'Invalid license key.' });
      }
    } catch (err) {
      setKeyMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not reach the local bridge.'
      });
    } finally {
      setBusyKey(false);
    }
  };

  const handleDeactivate = async () => {
    setBusyKey(true);
    setKeyMsg(null);
    try {
      await api.deactivateLicense();
      setKeyMsg({ ok: true, text: 'Reverted to Free tier.' });
      await onRefresh();
    } catch (err) {
      setKeyMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to deactivate license.'
      });
    } finally {
      setBusyKey(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header + Check for Updates */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Crown className="w-5 h-5 text-amber-400" /> LLMWand Premium & Updates
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Manage your Pro license, provider catalog feed, and app updates.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {updateInfo && (
            <span
              className={`px-3 py-1 rounded-full text-[11px] font-mono font-semibold border ${
                updateInfo.updateAvailable
                  ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
              }`}
            >
              {updateInfo.updateAvailable
                ? `Update available (v${updateInfo.latestVersion})`
                : 'Up to date'}
            </span>
          )}
          <button
            disabled={checking}
            onClick={handleCheckUpdates}
            className="px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 border border-cyan-400/40 text-cyan-300 text-xs font-semibold flex items-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking...' : 'Check for updates'}
          </button>
        </div>
      </div>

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
            href={LANDING_PRICING_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-200 text-[#0a0a0a] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
          >
            Go Pro <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {/* 1. Catalog Feed & Version Card */}
      <div className="glass-card rounded-2xl p-5 border border-cyan-500/20">
        <div className="flex items-center gap-2 text-sm font-semibold text-white mb-4">
          <Database className="w-4 h-4 text-cyan-400" /> Catalog Feed & Version
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="bg-black/40 border border-white/10 rounded-xl p-3.5">
            <div className="text-slate-400">App Version</div>
            <div className="font-mono text-base font-bold text-white mt-1">
              v{updateInfo?.currentVersion || '0.3.0'}
            </div>
          </div>
          <div className="bg-black/40 border border-white/10 rounded-xl p-3.5">
            <div className="text-slate-400">Catalog Snapshot</div>
            <div className="font-mono text-sm font-bold text-cyan-300 mt-1.5 truncate">
              {updateInfo?.catalogVersion || '2026.12.21'}
            </div>
          </div>
          <div className="bg-black/40 border border-white/10 rounded-xl p-3.5">
            <div className="text-slate-400">Last Checked</div>
            <div className="font-mono text-xs text-slate-200 mt-1.5">
              {updateInfo?.lastChecked
                ? new Date(updateInfo.lastChecked).toLocaleString()
                : 'Not checked yet'}
            </div>
          </div>
          <div className="bg-black/40 border border-white/10 rounded-xl p-3.5">
            <div className="text-slate-400">Feed Tier</div>
            <div className={`font-mono text-sm font-bold mt-1.5 ${isPro ? 'text-amber-300' : 'text-slate-200'}`}>
              {isPro ? 'Pro (Live + Radar)' : 'Free (Standard)'}
            </div>
          </div>
        </div>
      </div>

      {/* 2. License Key Card */}
      <div className="glass-card rounded-2xl p-5 border border-amber-400/25 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <KeyRound className="w-4 h-4 text-amber-400" /> License Key
              {isPro && (
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                  {license?.tier} Active
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Your key is in your Polar.sh purchase email and post-checkout page.
            </p>
          </div>
          {license?.active && (
            <button
              disabled={busyKey}
              onClick={handleDeactivate}
              className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs"
            >
              Deactivate
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleActivate()}
            placeholder="LLMWAND-PRO-XXXX-XXXX-XXXX"
            className="flex-1 bg-black/55 border border-white/15 focus:border-amber-400 rounded-xl px-4 py-2.5 text-xs font-mono text-white outline-none"
          />
          <button
            disabled={busyKey || !keyInput.trim()}
            onClick={handleActivate}
            className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {busyKey ? 'Checking...' : 'Activate'}
          </button>
        </div>

        {keyMsg && (
          <div
            className={`text-xs rounded-xl px-3.5 py-2.5 border ${
              keyMsg.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {keyMsg.text}
          </div>
        )}
      </div>

      {/* 3. Upgrade to Pro Card */}
      <div className="glass-card rounded-2xl p-6 border border-violet-500/25 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Crown className="w-5 h-5 text-amber-400" />
              {isPro ? 'Your Pro Features are Unlocked' : 'Upgrade to LLMWand Pro'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Unlock unlimited BYOK providers, multi-key rotation, and pro orchestration tools.
            </p>
          </div>
          {!isPro && (
            <a
              href={POLAR_CHECKOUT_URL}
              target="_blank"
              rel="noreferrer"
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 hover:brightness-110 text-obsidian font-bold text-xs flex items-center gap-1.5 self-start shadow-[0_0_20px_rgba(251,191,36,0.25)]"
            >
              Go Pro <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {PRO_FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="bg-black/40 border border-white/10 rounded-xl p-4 flex items-start gap-3"
              >
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-amber-300" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                    {feat.title}
                    {isPro && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 leading-snug">{feat.desc}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
