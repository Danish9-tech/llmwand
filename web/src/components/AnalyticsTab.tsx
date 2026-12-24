import React, { useMemo, useState } from 'react';
import { BarChart3, Check, Download, Share2, Sparkles } from 'lucide-react';
import { AnalyticsResponse, CatalogResponse } from '../lib/api';

interface Props {
  analytics: AnalyticsResponse | null;
  catalog?: CatalogResponse | null;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function parseProviderTpd(limits: unknown): number {
  if (!limits) return 0;
  let obj: Record<string, unknown> | null = null;
  if (typeof limits === 'string') {
    try {
      const parsed = JSON.parse(limits);
      if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
    } catch {
      return 0;
    }
  } else if (typeof limits === 'object') {
    obj = limits as Record<string, unknown>;
  }
  const tpd = Number(obj?.tpd || 0);
  if (!Number.isFinite(tpd) || tpd <= 0) return 0;
  // Cap local "unlimited" sentinels so cloud budget readout stays meaningful
  return Math.min(tpd, 20_000_000);
}

export const AnalyticsTab: React.FC<Props> = ({ analytics, catalog }) => {
  const [filter, setFilter] = useState<'all' | 'success' | 'handoff_success' | 'error'>('all');
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const logs = (analytics?.recentLogs || []).filter((l) =>
    filter === 'all' ? true : l.status === filter
  );

  const budget = useMemo(() => {
    const activeProviders = [
      ...(catalog?.keylessTab || []).filter((p) => p.enabled !== false && p.category !== 'local'),
      ...(catalog?.byokTab || []).filter((p) => p.enabled !== false && p.configured)
    ];
    const sumTpd = activeProviders.reduce((acc, p) => acc + parseProviderTpd(p.limits), 0);
    const dailyTotal = sumTpd > 0 ? sumTpd : 10_000_000;
    const monthlyTotal = dailyTotal * 30;
    const usedTotal = (analytics?.totalInputTokens || 0) + (analytics?.totalOutputTokens || 0);
    const dailyPct = Math.min(100, Number(((usedTotal / dailyTotal) * 100).toFixed(1)));
    const monthlyPct = Math.min(100, Number(((usedTotal / monthlyTotal) * 100).toFixed(1)));
    return {
      activeCount: activeProviders.length,
      dailyTotal,
      dailyRemaining: Math.max(0, dailyTotal - usedTotal),
      dailyPct,
      monthlyTotal,
      monthlyRemaining: Math.max(0, monthlyTotal - usedTotal),
      monthlyPct,
      usedTotal
    };
  }, [catalog, analytics]);

  const copyReceipt = () => {
    const text = `LLMWand Savings Receipt\n• Saved: $${(analytics?.estimatedSavedUsd || 0).toFixed(2)}\n• Requests Routed: ${analytics?.totalRequests || 0} (${analytics?.successRate || 100}% success)\n• Context Diet Saved: ${formatTokens(analytics?.totalDietTokensSaved || 0)} tokens\n• Tasks Rescued Mid-Flight: ${analytics?.seamlessHandoffs || 0}\nOne key. Every free LLM. Zero limits.`;
    navigator.clipboard.writeText(text);
    setCopiedReceipt(true);
    setTimeout(() => setCopiedReceipt(false), 1800);
  };

  const downloadSavingsCard = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 630;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Tech-Noir obsidian background
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle radial glow accents
    const glowCyan = ctx.createRadialGradient(180, 120, 20, 180, 120, 420);
    glowCyan.addColorStop(0, 'rgba(0, 229, 255, 0.16)');
    glowCyan.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = glowCyan;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const glowViolet = ctx.createRadialGradient(1040, 520, 20, 1040, 520, 420);
    glowViolet.addColorStop(0, 'rgba(139, 92, 246, 0.18)');
    glowViolet.addColorStop(1, 'rgba(139, 92, 246, 0)');
    ctx.fillStyle = glowViolet;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Outer gradient border
    const borderGrad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    borderGrad.addColorStop(0, '#00e5ff');
    borderGrad.addColorStop(0.5, '#8b5cf6');
    borderGrad.addColorStop(1, '#fbbf24');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = 4;
    ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

    // Branding
    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('LLMWAND', 76, 102);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '20px system-ui, -apple-system, sans-serif';
    ctx.fillText('One key. Every free LLM. Zero limits.', 76, 138);

    // Hero Saved Amount
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('ESTIMATED API COST SAVED', 76, 224);

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 92px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`$${(analytics?.estimatedSavedUsd || 0).toFixed(2)}`, 76, 316);

    // Stat cards row
    const stats = [
      { label: 'ROUTED CALLS', value: String(analytics?.totalRequests || 0), color: '#f8fafc' },
      { label: 'TOKENS PROCESSED', value: formatTokens(budget.usedTotal), color: '#00e5ff' },
      { label: 'DIET TOKENS SAVED', value: formatTokens(analytics?.totalDietTokensSaved || 0), color: '#34d399' },
      { label: 'SUCCESS RATE', value: `${analytics?.successRate ?? 100}%`, color: '#c4b5fd' }
    ];

    const cardW = 242;
    const cardH = 128;
    const gap = 22;
    const startX = 76;
    const cardY = 398;

    stats.forEach((s, idx) => {
      const x = startX + idx * (cardW + gap);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, cardY, cardW, cardH);
      ctx.strokeRect(x, cardY, cardW, cardH);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(s.label, x + 22, cardY + 42);

      ctx.fillStyle = s.color;
      ctx.font = 'bold 38px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(s.value, x + 22, cardY + 94);
    });

    // Footer timestamp
    ctx.fillStyle = '#64748b';
    ctx.font = '15px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`Generated ${new Date().toISOString().slice(0, 10)} · github.com/Danish9-tech/llmwand`, 76, 574);

    const link = document.createElement('a');
    link.download = `llmwand-savings-card-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-cyan-400" /> Live Telemetry & Savings Analytics
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Track per-provider reliability, free token budget, latency, and estimated API cost avoided.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 self-start">
          <button
            onClick={downloadSavingsCard}
            className="px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-300 text-xs font-semibold flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            Download Savings Card (PNG)
          </button>
          <button
            onClick={copyReceipt}
            className="px-4 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center gap-2"
          >
            {copiedReceipt ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
            {copiedReceipt ? 'Copied Savings Receipt!' : 'Copy Text Receipt'}
          </button>
        </div>
      </div>

      {/* Estimated Free Token Budget */}
      <div className="glass-card rounded-2xl p-5 border border-cyan-500/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <h3 className="font-semibold text-white text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" /> Estimated Free Token Budget
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            {budget.activeCount} active cloud provider{budget.activeCount === 1 ? '' : 's'} · {formatTokens(budget.usedTotal)} tracked
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-black/40 border border-white/10 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-slate-300 font-medium">Daily Free Pool</span>
              <span className="font-mono text-cyan-300">
                {formatTokens(budget.dailyRemaining)} left / {formatTokens(budget.dailyTotal)}
              </span>
            </div>
            <div className="w-full h-2.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 rounded-full transition-all"
                style={{ width: `${Math.max(2, budget.dailyPct)}%` }}
              />
            </div>
            <div className="text-[10px] font-mono text-slate-500 mt-1.5">
              {budget.dailyPct}% of estimated daily capacity used
            </div>
          </div>

          <div className="bg-black/40 border border-white/10 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-slate-300 font-medium">Monthly Free Pool (30d est.)</span>
              <span className="font-mono text-violet-300">
                {formatTokens(budget.monthlyRemaining)} left / {formatTokens(budget.monthlyTotal)}
              </span>
            </div>
            <div className="w-full h-2.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-violet-400 to-cyan-400 rounded-full transition-all"
                style={{ width: `${Math.max(2, budget.monthlyPct)}%` }}
              />
            </div>
            <div className="text-[10px] font-mono text-slate-500 mt-1.5">
              {budget.monthlyPct}% of estimated monthly capacity used
            </div>
          </div>
        </div>
      </div>

      {/* Per-Provider Breakdown */}
      <div className="glass-card rounded-2xl p-5">
        <h3 className="font-semibold text-white text-sm mb-3">Per-Provider Breakdown</h3>
        {!analytics?.perProvider?.length ? (
          <div className="text-xs text-slate-400 py-4">No provider data recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="pb-2">Provider</th>
                  <th className="pb-2">Requests</th>
                  <th className="pb-2">Success %</th>
                  <th className="pb-2">Errors</th>
                  <th className="pb-2">Avg Latency</th>
                  <th className="pb-2">Tokens In/Out</th>
                  <th className="pb-2">Est. Saved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {analytics.perProvider.map((p) => (
                  <tr key={p.provider}>
                    <td className="py-2.5 text-cyan-300 font-semibold">{p.provider}</td>
                    <td className="py-2.5 text-white">{p.requests}</td>
                    <td className="py-2.5">
                      <span
                        className={
                          p.successRate >= 80
                            ? 'text-emerald-400'
                            : p.successRate >= 40
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }
                      >
                        {p.successRate}%
                      </span>
                    </td>
                    <td className="py-2.5 text-rose-300">{p.errors}</td>
                    <td className="py-2.5 text-slate-300">{p.avgLatencyMs} ms</td>
                    <td className="py-2.5 text-slate-300">
                      {p.inputTokens} / {p.outputTokens}
                    </td>
                    <td className="py-2.5 text-amber-300">${p.savedUsd.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Filterable Call Log */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="font-semibold text-white text-sm">Recent Calls Log</h3>
          <div className="flex gap-1.5">
            {(['all', 'success', 'handoff_success', 'error'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-3 py-1 rounded-lg text-xs font-medium ${
                  filter === f
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                    : 'bg-white/5 text-slate-400 hover:text-white'
                }`}
              >
                {f === 'handoff_success' ? 'Rescued' : f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead>
              <tr className="text-slate-400 border-b border-white/10">
                <th className="pb-2">Timestamp</th>
                <th className="pb-2">Requested</th>
                <th className="pb-2">Routed To</th>
                <th className="pb-2">Tokens</th>
                <th className="pb-2">Latency</th>
                <th className="pb-2">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 text-slate-400">{new Date(l.timestamp).toLocaleTimeString()}</td>
                  <td className="py-2 text-slate-300">{l.requestedModel}</td>
                  <td className="py-2 text-white">
                    <span className="text-cyan-400">{l.routedProvider}</span>/{l.routedModel}
                  </td>
                  <td className="py-2 text-slate-300">
                    {l.inputTokens} → {l.outputTokens}
                  </td>
                  <td className="py-2 text-slate-300">{l.latencyMs}ms</td>
                  <td className="py-2">
                    {l.status === 'success' && <span className="text-emerald-400">OK</span>}
                    {l.status === 'handoff_success' && (
                      <span className="text-cyan-400">Handoff ({l.handoffs})</span>
                    )}
                    {l.status === 'error' && (
                      <span className="text-rose-400" title={l.error}>
                        Error
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
