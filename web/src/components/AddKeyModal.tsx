import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crown, ExternalLink, FileUp, Globe, KeyRound, Loader2, Upload, X } from 'lucide-react';
import { api, DiscoveredModel, LicenseStatus, ProviderItem } from '../lib/api';

interface Props {
  open: boolean;
  providers: ProviderItem[];
  license: LicenseStatus | null;
  initialProviderId?: string;
  onClose: () => void;
  onOpenProModal: () => void;
  onKeyAddedWithModels: (payload: {
    providerName: string;
    keyIds: string[];
    models: DiscoveredModel[];
  }) => void;
  onImported: () => Promise<void>;
}

type ModalMode = 'provider' | 'import' | 'custom';

export const AddKeyModal: React.FC<Props> = ({
  open,
  providers,
  license,
  initialProviderId,
  onClose,
  onOpenProModal,
  onKeyAddedWithModels,
  onImported
}) => {
  const [mode, setMode] = useState<ModalMode>('provider');
  const [providerId, setProviderId] = useState(initialProviderId || providers[0]?.id || 'groq');
  const [pasteSeveral, setPasteSeveral] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [accountId, setAccountId] = useState('');
  const [label, setLabel] = useState('');

  // Import file tab
  const [importContent, setImportContent] = useState('');
  const [importFormat, setImportFormat] = useState<'env' | 'json'>('env');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const firstProviderIdRef = useRef(providers[0]?.id || 'groq');
  firstProviderIdRef.current = providers[0]?.id || 'groq';

  // Custom endpoint tab
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customKey, setCustomKey] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requiresPro, setRequiresPro] = useState(false);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === providerId) || providers[0],
    [providers, providerId]
  );

  useEffect(() => {
    if (!open) return;
    setProviderId(initialProviderId || firstProviderIdRef.current);
    setMode('provider');
    setUploadedFileName('');
    setError('');
    setRequiresPro(false);
  }, [open, initialProviderId]);

  if (!open) return null;

  const resetMessages = () => {
    setError('');
    setRequiresPro(false);
  };

  const handleAddProviderKey = async () => {
    if (!selectedProvider || !apiKeyInput.trim()) return;
    resetMessages();
    setBusy(true);

    const keys = pasteSeveral
      ? apiKeyInput
          .split(/\r?\n|,/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [apiKeyInput.trim()];

    const res = await api.discoverAndSaveKey({
      providerId: selectedProvider.id,
      apiKeys: keys,
      accountId: accountId.trim() || undefined,
      label: label.trim() || undefined
    });

    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Could not verify key.');
      if (res.requiresPro) setRequiresPro(true);
      return;
    }

    setApiKeyInput('');
    setLabel('');
    onKeyAddedWithModels({
      providerName: res.providerName || selectedProvider.name,
      keyIds: (res.savedKeys || []).map((k) => k.id),
      models: res.models || []
    });
  };

  const handleImport = async () => {
    if (!importContent.trim()) return;
    resetMessages();
    setBusy(true);
    const res = await api.importKeys(importContent, importFormat);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Import failed.');
      return;
    }
    setImportContent('');
    setUploadedFileName('');
    await onImported();
    onClose();
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    resetMessages();
    try {
      const text = await file.text();
      setImportContent(text);
      setUploadedFileName(file.name);
      if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
        setImportFormat('json');
      } else {
        setImportFormat('env');
      }
    } catch {
      setError('Could not read the selected file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleAddCustom = async () => {
    if (!customName.trim() || !customUrl.trim()) return;
    resetMessages();
    setBusy(true);
    const res = await api.addCustomEndpoint({
      name: customName.trim(),
      baseUrl: customUrl.trim(),
      apiKey: customKey.trim() || undefined,
      label: customName.trim()
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Failed to connect custom endpoint.');
      if (res.requiresPro) setRequiresPro(true);
      return;
    }
    setCustomName('');
    setCustomUrl('');
    setCustomKey('');
    onKeyAddedWithModels({
      providerName: res.providerName || customName.trim(),
      keyIds: (res.savedKeys || []).map((k) => k.id),
      models: res.models || []
    });
  };

  const needsAccount = selectedProvider?.baseUrl.includes('{accountId}');

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card rounded-2xl w-full max-w-2xl border border-white/15 shadow-2xl overflow-hidden">
        <div className="p-5 border-b border-white/10 flex items-center justify-between">
          <h3 className="text-lg font-bold text-white">
            {initialProviderId && selectedProvider
              ? `Add ${selectedProvider.name} Key`
              : 'Add Key & Auto-Fetch Models'}
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Mode Tabs (hidden when opened from a specific provider card) */}
          {!initialProviderId && (
          <div className="inline-flex p-1 rounded-xl bg-black/50 border border-white/10 gap-1">
            <button
              onClick={() => {
                setMode('provider');
                resetMessages();
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                mode === 'provider'
                  ? 'bg-cyan-500 text-obsidian'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> Provider key
            </button>
            <button
              onClick={() => {
                setMode('import');
                resetMessages();
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                mode === 'import'
                  ? 'bg-cyan-500 text-obsidian'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <FileUp className="w-3.5 h-3.5" /> Import file
            </button>
            <button
              onClick={() => {
                setMode('custom');
                resetMessages();
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                mode === 'custom'
                  ? 'bg-cyan-500 text-obsidian'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5" /> Custom endpoint
              {!license?.entitlements.custom_endpoints && (
                <Crown className="w-3 h-3 text-amber-400" />
              )}
            </button>
          </div>
          )}

          {/* MODE 1: PROVIDER KEY */}
          {mode === 'provider' && (
            <div className="space-y-4">
              <div className={`grid grid-cols-1 ${initialProviderId ? '' : 'sm:grid-cols-2'} gap-3`}>
                {!initialProviderId && (
                <div>
                  <label className="text-xs text-slate-400 block mb-1.5">Platform</label>
                  <select
                    value={providerId}
                    onChange={(e) => setProviderId(e.target.value)}
                    className="w-full bg-black/60 border border-white/15 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.models.length} models)
                      </option>
                    ))}
                  </select>
                </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs text-slate-400">
                      {pasteSeveral ? 'API Keys (one per line)' : 'API Key'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setPasteSeveral(!pasteSeveral)}
                      className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1"
                    >
                      {pasteSeveral ? 'Single key' : 'Paste several'}
                      {!license?.entitlements.multi_key_pool && (
                        <Crown className="w-3 h-3 text-amber-400" />
                      )}
                    </button>
                  </div>
                  {pasteSeveral ? (
                    <textarea
                      rows={3}
                      placeholder="Paste multiple keys (one per line) for round-robin rotation..."
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      className="w-full bg-black/60 border border-white/15 focus:border-cyan-400 rounded-xl px-3.5 py-2 text-xs font-mono text-white outline-none"
                    />
                  ) : (
                    <input
                      type="password"
                      placeholder="Paste key here..."
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      className="w-full bg-black/60 border border-white/15 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400 block mb-1.5">Label (optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Personal Gmail #1"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    className="w-full bg-black/60 border border-white/15 focus:border-cyan-400 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                  />
                </div>
                {needsAccount && (
                  <div>
                    <label className="text-xs text-slate-400 block mb-1.5">Account ID</label>
                    <input
                      type="text"
                      placeholder="Cloudflare Account ID..."
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      className="w-full bg-black/60 border border-white/15 focus:border-cyan-400 rounded-xl px-3.5 py-2 text-xs font-mono text-white outline-none"
                    />
                  </div>
                )}
              </div>

              {/* Inline 3-Step BYOK Guide for Selected Provider */}
              {selectedProvider && (
                <div className="bg-black/45 border border-white/10 rounded-xl p-3.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-cyan-300">
                      How to get a free {selectedProvider.name} key
                    </span>
                    <a
                      href={selectedProvider.apiKeyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-400 hover:underline flex items-center gap-1"
                    >
                      Get Free Key <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  {selectedProvider.byokSteps.map((s, i) => (
                    <div key={i} className="text-slate-300">
                      <span className="text-cyan-400 font-mono mr-1.5">{i + 1}.</span>
                      {s}
                    </div>
                  ))}
                  <div className="pt-2 mt-2 border-t border-white/10 text-[11px] text-amber-300/90 leading-relaxed space-y-1">
                    <div>
                      <span className="font-semibold text-amber-300">Bonus Tip:</span> Sign up with
                      multiple separate email accounts (e.g., personal, work, or team/project
                      emails) to generate separate API keys.
                    </div>
                    <div className="text-slate-300">
                      <span className="text-cyan-300 font-medium">Example:</span> If you have{' '}
                      <span className="text-white font-semibold">5 emails</span>, generate 1 key per
                      account (5 keys total) and add them{' '}
                      <span className="text-cyan-300 font-medium">one by one</span> with{' '}
                      <span className="text-white font-medium">+ Add Key</span> (or use{' '}
                      <span className="text-cyan-300 font-medium">Paste several</span> for bulk).
                      LLMWand automatically rotates them and fails over on rate limits.{' '}
                      <span className="text-slate-400">
                        Always follow each provider&rsquo;s terms of service.
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  onClick={handleAddProviderKey}
                  disabled={busy || !apiKeyInput.trim()}
                  className="px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-2"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {busy ? 'Verifying & Auto-Fetching Models...' : 'Add Key & Auto-Fetch Models'}
                </button>
              </div>
            </div>
          )}

          {/* MODE 2: IMPORT FILE (.env or .json) */}
          {mode === 'import' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-300">
                  Upload or paste your <span className="font-mono text-cyan-300">.env</span> or
                  LLMWand backup <span className="font-mono text-cyan-300">.json</span>:
                </span>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".env,.txt,.json,text/plain,application/json"
                    onChange={handleFileSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-cyan-300 inline-flex items-center gap-1.5 transition"
                  >
                    <Upload className="w-3.5 h-3.5" /> Upload File
                  </button>
                  <select
                    value={importFormat}
                    onChange={(e) => setImportFormat(e.target.value as 'env' | 'json')}
                    className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="env">.env Format</option>
                    <option value="json">JSON Format</option>
                  </select>
                </div>
              </div>
              {uploadedFileName && (
                <div className="text-[11px] text-emerald-300 font-mono">
                  Loaded file: {uploadedFileName}
                </div>
              )}
              <textarea
                rows={6}
                placeholder={`GROQ_API_KEY=gsk_...
OPENROUTER_API_KEY=sk-or-v1-...
GEMINI_API_KEY=AIza...`}
                value={importContent}
                onChange={(e) => setImportContent(e.target.value)}
                className="w-full bg-black/60 border border-white/15 focus:border-cyan-400 rounded-xl p-3 text-xs font-mono text-white outline-none"
              />
              <div className="flex justify-end">
                <button
                  onClick={handleImport}
                  disabled={busy || !importContent.trim()}
                  className="px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-obsidian font-semibold text-xs"
                >
                  {busy ? 'Importing...' : 'Import Keys'}
                </button>
              </div>
            </div>
          )}

          {/* MODE 3: CUSTOM ENDPOINT */}
          {mode === 'custom' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Connect any third-party or self-hosted OpenAI-compatible server (vLLM, LAN Ollama, new free gateways). LLMWand will auto-fetch its <span className="font-mono">/models</span> list.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  placeholder="Endpoint Name (e.g. My LAN vLLM)"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="bg-black/60 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
                />
                <input
                  placeholder="Base URL (e.g. https://api.example.com/v1)"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  className="bg-black/60 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none"
                />
              </div>
              <input
                type="password"
                placeholder="API Key (optional for keyless endpoints)"
                value={customKey}
                onChange={(e) => setCustomKey(e.target.value)}
                className="w-full bg-black/60 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none"
              />
              <div className="flex justify-end">
                <button
                  onClick={handleAddCustom}
                  disabled={busy || !customName.trim() || !customUrl.trim()}
                  className="px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-2"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {busy ? 'Discovering Models...' : 'Connect & Auto-Fetch Models'}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-3">
              <span>{error}</span>
              {requiresPro && (
                <button
                  onClick={() => {
                    onClose();
                    onOpenProModal();
                  }}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500 text-obsidian font-semibold text-xs flex items-center gap-1"
                >
                  <Crown className="w-3.5 h-3.5" /> Activate Pro
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
