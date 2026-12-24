import React, { useState } from 'react';
import { Check, Copy, Crown, Terminal, Zap } from 'lucide-react';
import { api, LicenseStatus, MasterKeyInfo } from '../lib/api';

interface Props {
  master: MasterKeyInfo | null;
  license?: LicenseStatus | null;
  onOpenProModal?: () => void;
}

const INJECTABLE_AGENTS = new Set(['claude-code', 'continue', 'aider']);

export const AgentsTab: React.FC<Props> = ({ master, license, onOpenProModal }) => {
  const [copied, setCopied] = useState<string | null>(null);
  const [injectBusy, setInjectBusy] = useState<string | null>(null);
  const [injectStatus, setInjectStatus] = useState<Record<string, { ok: boolean; text: string }>>({});
  const key = master?.masterKey || 'sk-lw-YOUR_MASTER_KEY';
  const oai = master?.openaiBaseUrl || 'http://127.0.0.1:4100/v1';
  const anth = master?.anthropicBaseUrl || 'http://127.0.0.1:4100';
  const isPro = Boolean(license?.tier && license.tier !== 'free');

  const copy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 1600);
  };

  const handleInject = async (id: string) => {
    if (!isPro) {
      onOpenProModal?.();
      return;
    }
    setInjectBusy(id);
    try {
      const res = await api.injectAgent(id as 'claude-code' | 'continue' | 'aider');
      setInjectStatus((prev) => ({
        ...prev,
        [id]: {
          ok: true,
          text: `Updated ${res.path}${res.backupPath ? ' (backup saved as .bak)' : ''}`
        }
      }));
    } catch (err: any) {
      if (err?.requiresPro) {
        onOpenProModal?.();
      }
      setInjectStatus((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          text: err?.message || 'Auto-inject failed.'
        }
      }));
    } finally {
      setInjectBusy(null);
    }
  };

  const agents = [
    {
      id: 'claude-code',
      name: 'Claude Code (Native Anthropic SSE + Tools)',
      badge: 'Full Native Support',
      desc: 'Run Claude Code directly against LLMWand with full streaming and file/bash tool execution.',
      snippet: `$env:ANTHROPIC_BASE_URL = "${anth}"
$env:ANTHROPIC_AUTH_TOKEN = "${key}"
$env:ANTHROPIC_API_KEY = ""
claude`
    },
    {
      id: 'cline',
      name: 'Cline / Roo Code / Kilo Code (VS Code)',
      badge: 'OpenAI Compatible',
      desc: 'Open Extension Settings -> API Provider: OpenAI Compatible and paste these exact values:',
      snippet: `API Provider: OpenAI Compatible
Base URL:     ${oai}
API Key:      ${key}
Model ID:     auto:coding`
    },
    {
      id: 'opencode',
      name: 'OpenCode CLI / Desktop',
      badge: 'opencode.json',
      desc: 'Set $env:LLMWAND_API_KEY in PowerShell, then save this opencode.json in your project root:',
      snippet: `{
  "$schema": "https://opencode.ai/config.json",
  "model": "llmwand/auto:coding",
  "provider": {
    "llmwand": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "LLMWand",
      "options": {
        "baseURL": "${oai}",
        "apiKey": "${key}"
      },
      "models": {
        "auto:coding": { "name": "LLMWand Auto Coding" },
        "auto:sql": { "name": "LLMWand Auto SQL" },
        "auto:keyless": { "name": "LLMWand Keyless" }
      }
    }
  }
}`
    },
    {
      id: 'aider',
      name: 'Aider (Git Pair Programmer)',
      badge: 'PowerShell',
      desc: 'Launch Aider with auto-routing across all your keyless and BYOK models:',
      snippet: `$env:OPENAI_API_BASE = "${oai}"
$env:OPENAI_API_KEY = "${key}"
aider --model openai/auto:coding`
    },
    {
      id: 'continue',
      name: 'Continue (VS Code / JetBrains)',
      badge: 'config.yaml',
      desc: 'Add LLMWand to your Continue config.yaml:',
      snippet: `models:
  - name: LLMWand Auto Coding
    provider: openai
    apiBase: ${oai}
    apiKey: ${key}
    model: auto:coding`
    },
    {
      id: 'cursor',
      name: 'Cursor IDE',
      badge: 'OpenAI Override',
      desc: 'Open Settings -> Models -> OpenAI API Key, enable Override OpenAI Base URL, and add custom model auto:coding:',
      snippet: `OpenAI API Key:             ${key}
Override OpenAI Base URL:   ${oai}
Custom Model Name:          auto:coding`
    }
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Terminal className="w-5 h-5 text-cyan-400" /> 1-Click Coding Agent Connect
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Every snippet below is pre-filled with your live local Master Virtual Key and gateway URL.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {agents.map((a) => (
          <div key={a.id} className="glass-card glass-card-hover rounded-2xl p-5 flex flex-col">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div>
                <div className="font-semibold text-white">{a.name}</div>
                <div className="text-xs text-slate-400 mt-0.5">{a.desc}</div>
              </div>
              <span className="shrink-0 text-[10px] font-semibold px-2.5 py-1 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                {a.badge}
              </span>
            </div>

            <pre className="mt-3 flex-1 bg-black/60 border border-white/10 rounded-xl p-3.5 text-xs font-mono text-cyan-200 overflow-x-auto">
              {a.snippet}
            </pre>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => copy(a.id, a.snippet)}
                className="flex-1 py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
              >
                {copied === a.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied to Clipboard
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-cyan-400" /> Copy Setup Snippet
                  </>
                )}
              </button>

              {INJECTABLE_AGENTS.has(a.id) && (
                <button
                  disabled={injectBusy === a.id}
                  onClick={() => handleInject(a.id)}
                  className="py-2 px-3.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-50 border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {isPro ? <Zap className="w-3.5 h-3.5" /> : <Crown className="w-3.5 h-3.5" />}
                  {injectBusy === a.id ? 'Injecting...' : '1-Click Auto-Inject (PRO)'}
                </button>
              )}
            </div>

            {injectStatus[a.id] && (
              <div
                className={`mt-2 text-[11px] font-mono rounded-lg px-3 py-2 border break-all ${
                  injectStatus[a.id].ok
                    ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-400/30 text-rose-300'
                }`}
              >
                {injectStatus[a.id].text}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
