import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  Download,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2
} from 'lucide-react';
import {
  api,
  DiscoveredModel,
  LicenseStatus,
  MaskedProviderKey,
  ProviderItem,
  VirtualKeyItem
} from '../lib/api';
import { AddKeyModal } from './AddKeyModal';
import { ModelScopeModal } from './ModelScopeModal';

interface Props {
  providers: ProviderItem[];
  stats?: { totalProviders: number; configuredProviders: number; totalKeys: number };
  virtualKeys: VirtualKeyItem[];
  license: LicenseStatus | null;
  disabledModels?: string[];
  onOpenProModal: () => void;
  onRefresh: () => Promise<void>;
}

type StatusFilter = 'all' | 'healthy' | 'issues' | 'disabled';

function isTrialCreditProvider(p: ProviderItem): boolean {
  if (p.tierType === 'trial') return true;
  if (p.tierType === 'permanent_free') return false;
  const text = `${p.name} ${(p.byokSteps || []).join(' ')}`.toLowerCase();
  return /\b(trial credit|trial credits|free trial|one-time credit|initial credit|expiring credit|expires after|credit expires|\$\d+\s*(free\s*)?credit)/i.test(
    text
  );
}

export const ByokTab: React.FC<Props> = ({
  providers,
  stats,
  virtualKeys,
  license,
  disabledModels = [],
  onOpenProModal,
  onRefresh
}) => {
  const [togglingModelKey, setTogglingModelKey] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const toggleKeysExpanded = (providerId: string) =>
    setExpandedKeys((prev) => ({ ...prev, [providerId]: !prev[providerId] }));
  const isModelOff = (providerId: string, modelId: string) =>
    disabledModels.includes(`${providerId}:${modelId}`);
  const handleToggleModel = async (providerId: string, modelId: string) => {
    const key = `${providerId}:${modelId}`;
    setTogglingModelKey(key);
    try {
      await api.toggleModel(providerId, modelId, isModelOff(providerId, modelId));
      await onRefresh();
    } finally {
      setTogglingModelKey(null);
    }
  };
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [checkingAll, setCheckingAll] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const handleSyncCatalog = async () => {
    setSyncingCatalog(true);
    try {
      const res = await api.syncCatalog();
      setBanner(
        res.ok
          ? `Global catalog synchronized successfully! Added ${res.providersAdded || 0} providers and ${res.modelsAdded || 0} models.`
          : `Sync completed: ${res.message || 'Catalog updated.'}`
      );
      await onRefresh();
    } catch (err) {
      setBanner('Failed to synchronize global catalog.');
    } finally {
      setSyncingCatalog(false);
    }
  };

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [addInitialProvider, setAddInitialProvider] = useState<string | undefined>(undefined);
  const [scopeTarget, setScopeTarget] = useState<{
    providerName: string;
    keyIds: string[];
    models: DiscoveredModel[];
    initialAllowed: string[] | null;
  } | null>(null);

  // Virtual keys state
  const isPro = Boolean(license?.tier && license.tier !== 'free');
  const [newVkName, setNewVkName] = useState('');
  const [createdVk, setCreatedVk] = useState<string | null>(null);
  const [vkError, setVkError] = useState<string | null>(null);

  const filteredProviders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return providers.filter((p) => {
      if (statusFilter === 'healthy' && (!p.configured || p.hasIssue || !p.enabled)) return false;
      if (statusFilter === 'issues' && !p.hasIssue) return false;
      if (statusFilter === 'disabled' && p.enabled && p.keys.every((k) => k.enabled)) return false;

      if (!q) return true;
      const nameMatch = p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
      const modelMatch = p.models.some(
        (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
      );
      const keyMatch = p.keys.some((k) => (k.label || '').toLowerCase().includes(q));
      return nameMatch || modelMatch || keyMatch;
    });
  }, [providers, query, statusFilter]);

  const handleCheckAll = async () => {
    setCheckingAll(true);
    const res = await api.checkAllKeys();
    setBanner(`Checked ${res.checked} saved key(s) across all providers.`);
    await onRefresh();
    setCheckingAll(false);
  };

  const handleExport = async () => {
    const data = await api.exportKeys();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `llmwand-keys-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openScopeForExistingKey = (p: ProviderItem, key: MaskedProviderKey) => {
    setScopeTarget({
      providerName: `${p.name} (${key.label || key.keyPreview})`,
      keyIds: [key.id],
      models: p.models.map((m) => ({
        id: m.id,
        name: m.name,
        contextWindow: m.contextWindow,
        maxOutput: m.maxOutput,
        sizeLabel: m.sizeLabel || 'Model',
        capabilities: m.capabilities,
        intelligence: m.intelligence,
        speed: m.speed
      })),
      initialAllowed: key.allowedModels
    });
  };

  const handleCreateVk = async () => {
    if (!isPro) {
      onOpenProModal();
      return;
    }
    if (!newVkName.trim()) return;
    setVkError(null);
    try {
      const res = await api.createVirtualKey(newVkName.trim());
      setCreatedVk(res.key);
      setNewVkName('');
      await onRefresh();
    } catch (err: any) {
      if (err?.requiresPro) onOpenProModal();
      setVkError(err?.message || 'Could not create virtual key.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Header (Matching user reference screenshot: Check all | Export | + Add key) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-violet-400" /> Keys & With-Key Providers (BYOK)
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Add any free API key — LLMWand verifies it, auto-fetches its live models, and lets you choose which models it serves.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCheckAll}
            disabled={checkingAll}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingAll ? 'animate-spin' : ''}`} />
            {checkingAll ? 'Checking...' : 'Check all'}
          </button>
          <button
            onClick={handleSyncCatalog}
            disabled={syncingCatalog}
            className="px-3.5 py-2 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/35 text-xs font-medium text-violet-300 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCatalog ? 'animate-spin' : ''}`} />
            {syncingCatalog ? 'Syncing...' : 'Sync Global Catalog'}
          </button>
          <button
            onClick={handleExport}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </button>
          <button
            onClick={() => {
              setAddInitialProvider(undefined);
              setAddOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-obsidian font-bold text-xs flex items-center gap-1.5 shadow-[0_0_20px_rgba(34,211,238,0.25)]"
          >
            <Plus className="w-4 h-4" /> Add key
          </button>
        </div>
      </div>

      {/* Unified Search + Filter Pills Toolbar */}
      <div className="glass-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search providers, models (e.g. nemotron, gemma, qwen), or key labels..."
              className="w-full bg-black/50 border border-white/15 focus:border-cyan-400 rounded-xl pl-10 pr-4 py-2 text-xs text-white outline-none"
            />
          </div>

          <div className="inline-flex p-1 rounded-xl bg-black/50 border border-white/10 gap-1 self-start">
            {(['all', 'healthy', 'issues', 'disabled'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setStatusFilter(f)}
                className={`px-3 py-1 rounded-lg text-xs font-medium capitalize transition-colors ${
                  statusFilter === f
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/35'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="text-xs font-mono text-slate-400">
          {stats?.configuredProviders ?? 0} of {stats?.totalProviders ?? providers.length} providers ·{' '}
          <span className="text-cyan-300">{stats?.totalKeys ?? 0} keys</span>
        </div>
      </div>

      {banner && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between">
          <span>{banner}</span>
          <button onClick={() => setBanner(null)} className="text-emerald-200 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Provider Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredProviders.map((p) => (
          <div
            key={p.id}
            className={`glass-card glass-card-hover rounded-2xl p-5 border ${
              p.configured ? 'border-emerald-500/35' : 'border-white/10'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-white text-base">{p.name}</span>
                  {p.isCustom && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-400/30">
                      Custom
                    </span>
                  )}
                  {!p.isCustom && (
                    isTrialCreditProvider(p) ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/35 font-medium">
                        Trial Credits
                      </span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/35 font-medium">
                        Permanent Free
                      </span>
                    )
                  )}
                  {!p.requiresCard && !p.isCustom && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                      No Card
                    </span>
                  )}
                  {p.trainsOnData && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30 flex items-center gap-1">
                      <AlertTriangle className="w-2.5 h-2.5" /> Trains on Free Data
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-400 mt-1 font-mono">
                  {p.limits.rpm} RPM · {p.limits.rpd} RPD · {p.models.length} models
                </div>
              </div>

              <div className="flex items-center gap-2">
                <a
                  href={p.apiKeyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-cyan-400 hover:underline flex items-center gap-1"
                  title="Open provider key signup page"
                >
                  Get Key <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  onClick={() => {
                    setAddInitialProvider(p.id);
                    setAddOpen(true);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-400/35 text-xs font-semibold"
                >
                  + Add Key
                </button>
              </div>
            </div>

            {/* Collapsible Attached Keys List (with Model Scope Picker per Key!) */}
            {p.keys.length > 0 ? (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => toggleKeysExpanded(p.id)}
                  className="w-full bg-black/45 hover:bg-black/60 border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs transition"
                >
                  <span className="flex items-center gap-2 text-slate-200 font-medium">
                    {expandedKeys[p.id] ? (
                      <ChevronDown className="w-4 h-4 text-cyan-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-cyan-400 shrink-0" />
                    )}
                    <span>
                      {p.keys.length} {p.keys.length === 1 ? 'key' : 'keys'} attached
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-400/25">
                      {p.keys.filter((k) => k.enabled && !k.usage?.onCooldown && k.lastCheckStatus !== 'error').length} healthy
                    </span>
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {expandedKeys[p.id] ? 'Hide keys' : 'Show keys'}
                  </span>
                </button>

                {expandedKeys[p.id] && (
                  <div className="mt-2 space-y-2">
                {p.keys.map((k) => {
                  const scopeText =
                    k.allowedModels === null
                      ? `All ${p.models.length} models`
                      : `${k.allowedModels.length} of ${p.models.length} models`;
                  return (
                    <div
                      key={k.id}
                      className="bg-black/45 border border-white/10 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            k.lastCheckStatus === 'error'
                              ? 'text-rose-400'
                              : k.enabled
                                ? 'text-emerald-400'
                                : 'text-slate-500'
                          }`}
                        />
                        <span className="font-semibold text-white truncate">
                          {k.label || 'Key'}
                        </span>
                        <span className="font-mono text-slate-400">{k.keyPreview}</span>
                        {k.usage?.onCooldown ? (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30">
                            Cooldown ({Math.max(1, Math.round((k.usage.cooldownUntil - Date.now()) / 1000))}s)
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-400/25">
                            Healthy
                          </span>
                        )}
                        {k.usage && (k.usage.rpdUsed > 0 || k.usage.tpdUsed > 0) && (
                          <span className="text-[10px] font-mono text-slate-400">
                            {k.usage.rpdUsed} req · {(k.usage.tpdUsed / 1000).toFixed(1)}K tok
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => openScopeForExistingKey(p, k)}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-cyan-300 flex items-center gap-1"
                          title="Choose which models this key serves"
                        >
                          <SlidersHorizontal className="w-3 h-3" /> {scopeText}
                        </button>
                        <button
                          onClick={async () => {
                            await api.toggleKey(k.id);
                            await onRefresh();
                          }}
                          className={`px-2 py-1 rounded-lg text-[10px] font-semibold ${
                            k.enabled
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-slate-700/60 text-slate-400'
                          }`}
                        >
                          {k.enabled ? 'On' : 'Paused'}
                        </button>
                        <button
                          onClick={async () => {
                            await api.deleteKeyById(k.id);
                            await onRefresh();
                          }}
                          className="p-1 text-rose-400 hover:text-rose-200"
                          title="Delete key"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-3 text-xs text-slate-400 bg-black/30 border border-white/5 rounded-xl p-3">
                <span className="text-slate-300 font-medium">Quick step:</span> {p.byokSteps[0]}
              </div>
            )}

            {/* Model Rows with Per-Model On/Off Toggle */}
            <div className="flex flex-wrap gap-1.5 mt-3">
              {p.models.slice(0, 8).map((m) => {
                const off = isModelOff(p.id, m.id);
                const busy = togglingModelKey === `${p.id}:${m.id}`;
                return (
                  <button
                    key={m.id}
                    disabled={busy}
                    onClick={() => handleToggleModel(p.id, m.id)}
                    title={off ? 'Click to enable model' : 'Click to disable model'}
                    className={`text-[10px] font-mono px-2 py-1 rounded-md border flex items-center gap-1.5 transition-all disabled:opacity-50 ${
                      off
                        ? 'bg-black/25 border-white/10 text-slate-500 opacity-50 line-through'
                        : 'bg-black/40 border-white/15 text-slate-200 hover:border-cyan-400/50'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${off ? 'bg-slate-600' : 'bg-emerald-400'}`}
                    />
                    {m.name} ({Math.round(m.contextWindow / 1000)}K)
                  </button>
                );
              })}
              {p.models.length > 8 && (
                <span className="text-[10px] font-mono px-2 py-1 rounded-md bg-cyan-500/10 text-cyan-300">
                  +{p.models.length - 8} more
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Scoped Virtual Keys Issuer */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <h3 className="font-semibold text-white text-base flex items-center gap-2">
            Unified Virtual Keys (For Your Coding Agents & Apps)
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono flex items-center gap-0.5">
              <Crown className="w-2.5 h-2.5" /> PRO
            </span>
          </h3>
          {!isPro && (
            <button
              onClick={onOpenProModal}
              className="px-3 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 text-xs font-semibold flex items-center gap-1"
            >
              <Lock className="w-3 h-3" /> Unlock Team Keys
            </button>
          )}
        </div>
        <p className="text-xs text-slate-400 mb-4">
          Default Master Virtual Key is free for everyone. Mint additional scoped <span className="font-mono text-cyan-300">sk-lw-...</span> keys with daily quota caps on Pro.
        </p>

        <div className="flex gap-2 mb-4">
          <input
            type="text"
            disabled={!isPro}
            placeholder={isPro ? 'Key label (e.g., Claude Code, Cline, Teammate)...' : 'Upgrade to Pro to create additional virtual keys...'}
            value={newVkName}
            onChange={(e) => setNewVkName(e.target.value)}
            className="flex-1 bg-black/50 border border-white/15 focus:border-cyan-400 disabled:opacity-50 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
          />
          <button
            onClick={handleCreateVk}
            className={`px-4 py-2 rounded-xl font-semibold text-xs flex items-center gap-1.5 ${
              isPro
                ? 'bg-violet-500 hover:bg-violet-400 text-white'
                : 'bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300'
            }`}
          >
            {isPro ? <Plus className="w-4 h-4" /> : <Lock className="w-3.5 h-3.5" />}
            {isPro ? 'Generate Key' : 'Unlock Pro'}
          </button>
        </div>

        {vkError && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-xs text-rose-300">
            {vkError}
          </div>
        )}

        {createdVk && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-mono text-emerald-300 break-all">
            New Key Created (copy now): <span className="text-white select-all">{createdVk}</span>
          </div>
        )}

        <div className="space-y-2">
          {virtualKeys.map((vk) => (
            <div
              key={vk.id}
              className="flex items-center justify-between bg-black/40 border border-white/10 rounded-xl px-4 py-2.5 text-xs"
            >
              <div>
                <span className="font-semibold text-white">{vk.name}</span>
                <span className="ml-3 font-mono text-slate-400">{vk.keyPreview}</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] ${
                    vk.active ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {vk.active ? 'Active' : 'Revoked'}
                </span>
                {vk.id !== 'default' && vk.active && (
                  <button
                    onClick={async () => {
                      await api.revokeVirtualKey(vk.id);
                      await onRefresh();
                    }}
                    className="text-rose-400 hover:text-rose-200 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Modals */}
      <AddKeyModal
        open={addOpen}
        providers={providers}
        license={license}
        initialProviderId={addInitialProvider}
        onClose={() => setAddOpen(false)}
        onOpenProModal={onOpenProModal}
        onKeyAddedWithModels={(payload) => {
          setAddOpen(false);
          onRefresh();
          if (payload.models.length > 0 && payload.keyIds.length > 0) {
            setScopeTarget({ ...payload, initialAllowed: null });
          }
        }}
        onImported={onRefresh}
      />

      {scopeTarget && (
        <ModelScopeModal
          open={true}
          providerName={scopeTarget.providerName}
          keyIds={scopeTarget.keyIds}
          models={scopeTarget.models}
          initialAllowed={scopeTarget.initialAllowed}
          onClose={() => setScopeTarget(null)}
          onSaved={onRefresh}
        />
      )}
    </div>
  );
};
