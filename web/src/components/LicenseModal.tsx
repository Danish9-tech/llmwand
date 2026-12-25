import React, { useState } from 'react';
import { CheckCircle2, Crown, Lock, Sparkles, X } from 'lucide-react';
import { api, FeatureFlagConfig, LicenseStatus } from '../lib/api';

interface Props {
  open: boolean;
  license: LicenseStatus | null;
  featureFlags: FeatureFlagConfig[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export const LicenseModal: React.FC<Props> = ({
  open,
  license,
  featureFlags,
  onClose,
  onRefresh
}) => {
  const [keyInput, setKeyInput] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleActivate = async () => {
    if (!keyInput.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.activateLicense(keyInput.trim());
      if (res.ok) {
        setMsg({ ok: true, text: `Activated LLMWand ${res.status?.tier?.toUpperCase()} license!` });
        setKeyInput('');
        try {
          await onRefresh();
        } catch {
          // License succeeded even if background status refresh failed (e.g., bridge offline)
        }
      } else {
        setMsg({ ok: false, text: res.error || 'Invalid license key.' });
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Could not reach the local bridge. Please ensure it is running and try again.';
      setMsg({ ok: false, text: message });
    } finally {
      setBusy(false);
    }
  };

  const handleDeactivate = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.deactivateLicense();
      setMsg({ ok: true, text: 'Reverted to Free tier.' });
      await onRefresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not reach the local bridge to deactivate.';
      setMsg({ ok: false, text: message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="glass-card rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col border border-amber-400/35 shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between shrink-0">
          <h3 className="text-lg font-bold text-amber-300 flex items-center gap-2">
            <Crown className="w-5 h-5" /> LLMWand Pro License
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto flex-1">
          <div className="bg-black/45 border border-white/10 rounded-xl p-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-slate-400">Current Plan</div>
              <div className="text-base font-bold text-white uppercase mt-0.5 flex items-center gap-2">
                {license?.tier || 'free'}
                {license?.active && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                    Active
                  </span>
                )}
              </div>
              {license?.email && (
                <div className="text-xs text-slate-400 mt-0.5">
                  {license.email} · {license.licenseKeyPreview}
                </div>
              )}
            </div>
            {license?.active && (
              <button
                onClick={handleDeactivate}
                className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs"
              >
                Deactivate
              </button>
            )}
          </div>

          {/* Feature Entitlements */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-300">Feature Access</div>
            {featureFlags.map((f) => {
              const unlocked = Boolean(
                license?.entitlements[f.key as keyof LicenseStatus['entitlements']]
              );
              return (
                <div
                  key={f.key}
                  className="flex items-start justify-between gap-3 bg-black/30 border border-white/10 rounded-xl p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-white flex items-center gap-1.5">
                      {unlocked ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      {f.label}
                    </div>
                    <div className="text-slate-400 mt-0.5 text-[11px]">{f.description}</div>
                  </div>
                  <span className="shrink-0 text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/5 text-slate-300">
                    {f.minTier}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Activation Box */}
          <div className="space-y-2 pt-2 border-t border-white/10">
            <label className="text-xs text-slate-400 block">
              Paste License Key
              {!(import.meta as { env?: { PROD?: boolean } }).env?.PROD && (
                <>
                  {' '}(Owner demo key: <span className="font-mono text-amber-300">LW-PRO-OWNER-2026</span>)
                </>
              )}
            </label>
            <div className="flex gap-2">
              <input
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleActivate()}
                placeholder="LW-PRO-XXXX-XXXX-XXXX"
                className="flex-1 bg-black/60 border border-white/15 focus:border-amber-400 rounded-xl px-3.5 py-2 text-xs font-mono text-white outline-none"
              />
              <button
                onClick={handleActivate}
                disabled={busy || !keyInput.trim()}
                className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" /> {busy ? 'Checking...' : 'Activate'}
              </button>
            </div>
            {msg && (
              <div
                className={`text-xs rounded-xl px-3 py-2 border ${
                  msg.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {msg.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
