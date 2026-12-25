import React, { useMemo, useState } from 'react';
import { Cpu, Globe, RefreshCw, Search, Sparkles, Terminal } from 'lucide-react';
import { api, ProviderItem } from '../lib/api';

interface Props {
  providers: ProviderItem[];
  disabledModels?: string[];
  onRefresh: () => Promise<void>;
}

export const KeylessTab: React.FC<Props> = ({ providers, disabledModels = [], onRefresh }) => {
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState('');
  const [capFilter, setCapFilter] = useState<string>('all');
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  const isDisabled = (providerId: string, modelId: string) =>
    disabledModels.includes(`${providerId}:${modelId}`);

  const handleToggleModel = async (providerId: string, modelId: string) => {
    const key = `${providerId}:${modelId}`;
    setTogglingKey(key);
    try {
      await api.toggleModel(providerId, modelId, isDisabled(providerId, modelId));
      await onRefresh();
    } finally {
      setTogglingKey(null);
    }
  };

  const handleScan = async () => {
    setScanning(true);
    await api.refreshDiscovery();
    await onRefresh();
    setScanning(false);
  };

  const filterModels = (p: ProviderItem) => {
    const q = query.trim().toLowerCase();
    return p.models.filter((m) => {
      if (capFilter !== 'all' && !m.capabilities.includes(capFilter)) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q)
      );
    });
  };

  const localProviders = useMemo(() => providers.filter((p) => p.category === 'local'), [providers]);
  const cloudKeyless = useMemo(() => providers.filter((p) => p.category !== 'local'), [providers]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-cyan-400" /> Keyless & Local Models (Zero Signup)
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Active immediately out of the box—no API keys, no credit card, zero account friction.
          </p>
        </div>

        <button
          onClick={handleScan}
          disabled={scanning}
          className="px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-300 text-xs font-semibold flex items-center gap-2 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scanning Localhost...' : 'Re-Scan Local Ollama / LM Studio'}
        </button>
      </div>

      {/* Search & Capability Filter Bar */}
      <div className="glass-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search keyless models or providers..."
            className="w-full bg-black/50 border border-white/15 focus:border-cyan-400 rounded-xl pl-10 pr-4 py-2 text-xs text-white outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {['all', 'coding', 'sql', 'reasoning', 'tools', 'vision'].map((cap) => (
            <button
              key={cap}
              onClick={() => setCapFilter(cap)}
              className={`px-3 py-1 rounded-lg text-xs font-medium capitalize ${
                capFilter === cap
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/35'
                  : 'bg-white/5 text-slate-400 hover:text-white'
              }`}
            >
              {cap}
            </button>
          ))}
        </div>
      </div>

      {/* Local Runtimes */}
      <div>
        <h3 className="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3 flex items-center gap-2">
          <Cpu className="w-4 h-4 text-emerald-400" /> Unlimited Offline Local Runtimes
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {localProviders.map((p) => {
            const models = filterModels(p);
            return (
              <div key={p.id} className="glass-card glass-card-hover rounded-2xl p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-white text-base">{p.name}</div>
                    <div className="text-xs font-mono text-slate-400 mt-0.5">{p.baseUrl}</div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                      p.localOnline
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/40'
                        : 'bg-slate-700/40 text-slate-400 border border-white/10'
                    }`}
                  >
                    {p.localOnline ? `Online (${p.models.length} models)` : 'Offline (Auto-Skipped)'}
                  </span>
                </div>

                {models.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {models.map((m) => {
                      const off = isDisabled(p.id, m.id);
                      const busy = togglingKey === `${p.id}:${m.id}`;
                      return (
                        <div
                          key={m.id}
                          className={`bg-black/40 border border-white/10 rounded-xl p-3 flex items-center justify-between text-xs transition-opacity ${
                            off ? 'opacity-45' : ''
                          }`}
                        >
                          <div>
                            <div className="font-mono text-cyan-300 font-medium">{m.id}</div>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {m.capabilities.map((c) => (
                                <span
                                  key={c}
                                  className="px-1.5 py-0.5 rounded bg-white/5 text-slate-300 text-[10px]"
                                >
                                  {c}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-emerald-400 font-mono">∞ quota</span>
                            <button
                              disabled={busy}
                              onClick={() => handleToggleModel(p.id, m.id)}
                              className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center disabled:opacity-50 ${
                                off ? 'bg-slate-600 justify-start' : 'bg-emerald-400 justify-end'
                              }`}
                              title={off ? 'Enable model' : 'Disable model'}
                            >
                              <span className="w-4 h-4 rounded-full bg-obsidian" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!p.localOnline && p.byokSteps.length > 0 && (
                  <div className="mt-4 bg-black/40 border border-white/10 rounded-xl p-3.5 text-xs text-slate-400 space-y-1.5">
                    <div className="text-slate-300 font-medium flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-cyan-400" /> Quick Setup:
                    </div>
                    {p.byokSteps.map((step, i) => (
                      <div key={i} className="leading-relaxed">
                        {i + 1}. {step}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Anonymous Cloud Endpoints */}
      <div>
        <h3 className="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3 flex items-center gap-2">
          <Globe className="w-4 h-4 text-cyan-400" /> Keyless Cloud Gateways (Instant Access)
        </h3>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {cloudKeyless.map((p) => {
            const models = filterModels(p);
            if (query && models.length === 0 && !p.name.toLowerCase().includes(query.toLowerCase())) {
              return null;
            }
            return (
              <div key={p.id} className="glass-card glass-card-hover rounded-2xl p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-white text-base">{p.name}</div>
                    <div className="text-xs font-mono text-slate-400 mt-0.5">{p.baseUrl}</div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                    {p.enabled ? 'Active · No Key' : 'Paused by Admin'}
                  </span>
                </div>

                <div className="mt-3 text-xs text-slate-400">
                  Limits: <span className="font-mono text-slate-200">{p.limits.rpm} RPM</span> ·{' '}
                  <span className="font-mono text-slate-200">{p.limits.rpd} RPD</span>
                </div>

                <div className="mt-4 space-y-2">
                  {models.map((m) => {
                    const off = isDisabled(p.id, m.id);
                    const busy = togglingKey === `${p.id}:${m.id}`;
                    return (
                      <div
                        key={m.id}
                        className={`bg-black/40 border border-white/10 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs transition-opacity ${
                          off ? 'opacity-45' : ''
                        }`}
                      >
                        <div>
                          <div className="font-medium text-white">{m.name}</div>
                          <div className="font-mono text-[11px] text-slate-400">{m.id}</div>
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-300 text-[10px] font-mono">
                              {Math.round(m.contextWindow / 1000)}K ctx
                            </span>
                            {m.capabilities.map((c) => (
                              <span
                                key={c}
                                className="px-1.5 py-0.5 rounded bg-white/5 text-slate-300 text-[10px]"
                              >
                                {c}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px]">
                          <div className="text-right">
                            <div className="text-slate-400">IQ / Spd</div>
                            <div className="text-white">
                              {m.intelligence} / {m.speed}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-slate-400">Rel</div>
                            <div className="text-emerald-400">{m.reliability}%</div>
                          </div>
                          <button
                            disabled={busy}
                            onClick={() => handleToggleModel(p.id, m.id)}
                            className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 disabled:opacity-50 ${
                              off ? 'bg-slate-600 justify-start' : 'bg-cyan-400 justify-end'
                            }`}
                            title={off ? 'Enable model' : 'Disable model'}
                          >
                            <span className="w-4 h-4 rounded-full bg-obsidian" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
