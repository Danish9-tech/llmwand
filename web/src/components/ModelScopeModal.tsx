import React, { useMemo, useState } from 'react';
import { Check, Search, Sparkles, X } from 'lucide-react';
import { api, DiscoveredModel } from '../lib/api';

interface Props {
  open: boolean;
  providerName: string;
  keyIds: string[];
  models: DiscoveredModel[];
  initialAllowed: string[] | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const ModelScopeModal: React.FC<Props> = ({
  open,
  providerName,
  keyIds,
  models,
  initialAllowed,
  onClose,
  onSaved
}) => {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => {
    if (initialAllowed === null) {
      return new Set(models.map((m) => m.id));
    }
    return new Set(initialAllowed);
  });
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
    );
  }, [models, query]);

  if (!open) return null;

  const allSelected = models.length > 0 && selected.size === models.length;

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(models.map((m) => m.id)));
  };

  const toggleOne = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const handleSave = async () => {
    setSaving(true);
    // null means "serve all models including future catalog additions"
    const payload = allSelected ? null : Array.from(selected);
    for (const id of keyIds) {
      await api.updateKeyModels(id, payload);
    }
    await onSaved();
    setSaving(false);
    onClose();
  };

  const fmtCtx = (ctx: number) =>
    ctx >= 1_000_000 ? `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M ctx` : `${Math.round(ctx / 1000)}K ctx`;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card rounded-2xl w-full max-w-xl border border-cyan-500/30 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="p-5 border-b border-white/10 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" /> Which models should this key serve?
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Your <span className="text-white font-medium">{providerName}</span> key was verified and auto-fetched {models.length} model(s). Untick any you want the Middle Bridge to skip.
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto flex-1">
          {/* Search + Select All bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <button
              onClick={toggleAll}
              className="flex items-center gap-2 text-xs font-semibold text-white hover:text-cyan-300"
            >
              <span
                className={`w-4 h-4 rounded flex items-center justify-center border ${
                  allSelected
                    ? 'bg-cyan-400 border-cyan-400 text-obsidian'
                    : 'bg-black/40 border-white/25'
                }`}
              >
                {allSelected && <Check className="w-3 h-3 stroke-[3]" />}
              </span>
              Select all
              <span className="text-slate-400 font-mono font-normal">
                ({selected.size} of {models.length} selected)
              </span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search fetched models..."
                className="bg-black/50 border border-white/15 focus:border-cyan-400 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white outline-none w-full sm:w-52"
              />
            </div>
          </div>

          {/* Model Checklist */}
          <div className="border border-white/10 rounded-xl divide-y divide-white/10 bg-black/35 max-h-[340px] overflow-y-auto">
            {filtered.map((m) => {
              const checked = selected.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleOne(m.id)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.04] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-4 h-4 shrink-0 rounded flex items-center justify-center border ${
                        checked
                          ? 'bg-cyan-400 border-cyan-400 text-obsidian'
                          : 'bg-black/50 border-white/25'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{m.name}</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">{m.id}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                    <span className="px-2 py-0.5 rounded-full bg-white/5 text-slate-300 border border-white/10">
                      {m.sizeLabel || 'Model'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-400/25">
                      {fmtCtx(m.contextWindow)}
                    </span>
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="p-4 text-xs text-slate-400 text-center">
                No models match &ldquo;{query}&rdquo;.
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-400">
            {allSelected
              ? 'Everything selected — future free models added to this provider will also work automatically.'
              : `Restricted mode — this key will ONLY be hired for the ${selected.size} selected model(s).`}
          </p>
        </div>

        <div className="p-4 border-t border-white/10 flex items-center justify-end gap-2 bg-black/30">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300 border border-white/10"
          >
            Not now
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-obsidian font-semibold text-xs"
          >
            {saving ? 'Saving...' : 'Save Scope'}
          </button>
        </div>
      </div>
    </div>
  );
};
