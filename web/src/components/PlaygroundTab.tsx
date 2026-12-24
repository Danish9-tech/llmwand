import React, { useState } from 'react';
import { Bot, Crown, Send, Sparkles, Trash2, User } from 'lucide-react';
import { LicenseStatus, MasterKeyInfo } from '../lib/api';

interface Props {
  master: MasterKeyInfo | null;
  license?: LicenseStatus | null;
  onOpenProModal?: () => void;
  onRefreshAnalytics: () => Promise<void>;
}

interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  meta?: {
    provider: string;
    model: string;
    capability: string;
    handoffs: string;
    latencyMs: number;
    swarmStages?: string;
  };
}

const ROUTES = [
  { id: 'auto', label: 'Auto (Balanced Middle Bridge)' },
  { id: 'auto:coding', label: 'Auto: Coding Specialist' },
  { id: 'auto:sql', label: 'Auto: Supabase / SQL Specialist' },
  { id: 'auto:smartest', label: 'Auto: Smartest Available' },
  { id: 'auto:fastest', label: 'Auto: Fastest Inference' },
  { id: 'auto:keyless', label: 'Auto: Keyless / Local Only' },
  { id: 'auto:swarm', label: 'auto:swarm (Pro)' }
];

export const PlaygroundTab: React.FC<Props> = ({
  master,
  license,
  onOpenProModal,
  onRefreshAnalytics
}) => {
  const isPro = Boolean(license?.tier && license.tier !== 'free');
  const [route, setRoute] = useState('auto');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loading, setLoading] = useState(false);

  const sendMessage = async () => {
    if (!input.trim() || !master || loading) return;
    const userMsg: ChatMsg = { role: 'user', content: input.trim() };
    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, { role: 'assistant', content: '' }]);
    setInput('');
    setLoading(true);

    const payloadMessages = [
      ...(systemPrompt.trim() ? [{ role: 'system', content: systemPrompt.trim() }] : []),
      ...nextHistory.map((m) => ({ role: m.role, content: m.content }))
    ];

    const start = Date.now();
    try {
      const res = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${master.masterKey}`
        },
        body: JSON.stringify({
          model: route,
          messages: payloadMessages,
          stream: true
        })
      });

      if (!res.ok || !res.body) {
        const errText = await res.text();
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = {
            role: 'assistant',
            content: `Error (${res.status}): ${errText}`
          };
          return copy;
        });
        setLoading(false);
        return;
      }

      const provider = res.headers.get('X-LLMWand-Provider') || 'auto';
      const model = res.headers.get('X-LLMWand-Model') || route;
      const capability = res.headers.get('X-LLMWand-Capability') || 'chat';
      const handoffs = res.headers.get('X-LLMWand-Handoffs') || '0';
      const swarmStages = res.headers.get('X-LLMWand-Swarm-Stages') || undefined;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string') {
              fullText += delta;
              setMessages((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = {
                  role: 'assistant',
                  content: fullText,
                  meta: {
                    provider,
                    model,
                    capability,
                    handoffs,
                    latencyMs: Date.now() - start,
                    swarmStages
                  }
                };
                return copy;
              });
            }
          } catch {
            // skip
          }
        }
      }
      await onRefreshAnalytics();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { role: 'assistant', content: `Network error: ${msg}` };
        return copy;
      });
    }
    setLoading(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 h-[calc(100vh-140px)] min-h-[540px]">
      {/* Chat Window */}
      <div className="lg:col-span-3 glass-card rounded-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Sparkles className="w-4 h-4 text-cyan-400" /> Live Middle Bridge Playground
          </div>
          <button
            onClick={() => setMessages([])}
            className="text-xs text-slate-400 hover:text-white flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear Chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 space-y-2">
              <Sparkles className="w-8 h-8 text-cyan-400/70" />
              <div className="text-sm font-medium text-white">Test Live Streaming & Auto-Handoff</div>
              <div className="text-xs max-w-md">
                Ask a SQL, React, or general question. LLMWand will classify your prompt locally,
                hire the best healthy free model, and display exactly which model answered below.
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {m.role === 'assistant' && (
                <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4 text-cyan-300" />
                </div>
              )}
              <div
                className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-cyan-500/20 border border-cyan-400/30 text-white'
                    : 'bg-black/45 border border-white/10 text-slate-200'
                }`}
              >
                {m.content || (loading && i === messages.length - 1 ? 'Routing & streaming...' : '')}
                {m.meta && (
                  <div className="mt-2.5 pt-2 border-t border-white/10 flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
                    <span className="text-emerald-400">● {m.meta.provider}/{m.meta.model}</span>
                    <span>· {m.meta.capability}</span>
                    <span>· {m.meta.latencyMs}ms</span>
                    {Number(m.meta.handoffs) > 0 && (
                      <span className="text-cyan-400">· {m.meta.handoffs} handoff(s)</span>
                    )}
                    {m.meta.swarmStages && (
                      <span className="text-amber-300">· {m.meta.swarmStages}</span>
                    )}
                  </div>
                )}
              </div>
              {m.role === 'user' && (
                <div className="w-8 h-8 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-violet-300" />
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="p-4 border-t border-white/10 flex gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            }}
            placeholder="Ask anything... (Enter to send, Shift+Enter for newline)"
            className="flex-1 bg-black/50 border border-white/15 focus:border-cyan-400 rounded-xl px-4 py-2.5 text-sm text-white outline-none resize-none"
          />
          <button
            onClick={sendMessage}
            disabled={loading || !input.trim()}
            className="px-5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-obsidian font-semibold flex items-center gap-1.5 text-sm"
          >
            <Send className="w-4 h-4" /> Send
          </button>
        </div>
      </div>

      {/* Right Settings Rail */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="text-sm font-semibold text-white">Playground Settings</div>
        <div>
          <label className="text-xs text-slate-400 block mb-1.5">Routing Alias</label>
          <select
            value={route}
            onChange={(e) => setRoute(e.target.value)}
            className="w-full bg-black/60 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
          >
            {ROUTES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          {route === 'auto:swarm' && !isPro && (
            <button
              onClick={() => onOpenProModal?.()}
              className="mt-2 w-full px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[11px] font-medium flex items-center justify-center gap-1.5"
            >
              <Crown className="w-3 h-3" /> Pro Required — Unlock Swarm Mode
            </button>
          )}
        </div>

        <div>
          <label className="text-xs text-slate-400 block mb-1.5">System Prompt (Optional)</label>
          <textarea
            rows={5}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="e.g. Act as a senior PostgreSQL & Supabase RLS engineer..."
            className="w-full bg-black/60 border border-white/15 rounded-xl p-3 text-xs text-white outline-none resize-none"
          />
        </div>

        <div className="text-[11px] text-slate-400 bg-white/[0.03] border border-white/10 rounded-xl p-3 leading-relaxed">
          Mid-Stream Handoff is active. If an upstream provider drops mid-answer, LLMWand stitches the remaining tokens from the next healthy candidate.
        </div>
      </div>
    </div>
  );
};
