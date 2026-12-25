<div align="center">
  <img src="assets/hero-banner.svg" alt="LLMWand — One Free AI Gateway. Every Coding Agent. Zero Limits." width="100%" />

  <p>
    <strong>One local gateway that pools 49+ free &amp; keyless AI providers, local models, and 60–80% Context Diet compression behind a single API key.</strong><br />
    Drop it into Claude Code, Cursor, Cline, Aider, Continue, or OpenCode in under 60 seconds.
  </p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-00e5ff?style=for-the-badge" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/Node-20%2B-34d399?style=for-the-badge&logo=node.js&logoColor=white" alt="Node 20+" />
    <img src="https://img.shields.io/badge/Docker-Ready-38bdf8?style=for-the-badge&logo=docker&logoColor=white" alt="Docker" />
    <img src="https://img.shields.io/badge/Providers-49%2B-a855f7?style=for-the-badge" alt="49+ Providers" />
    <a href="https://danitechs.me/#pricing"><img src="https://img.shields.io/badge/Go_Pro-%2419%2Fyr_·_%2439_Lifetime-f59e0b?style=for-the-badge" alt="Go Pro" /></a>
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#supported-providers--local-discovery">Providers</a> ·
    <a href="#works-with-every-coding-agent">Agents</a> ·
    <a href="#how-llmwand-compares">Comparison</a> ·
    <a href="#llmwand-pro">Pro</a> ·
    <a href="#using-the-api">API</a> ·
    <a href="#faq-limitations--disclaimer">FAQ</a>
  </p>
</div>

---

## Table of Contents

- [Why LLMWand Exists](#why-llmwand-exists)
- [Supported Providers & Local Discovery](#supported-providers--local-discovery)
- [Works With Every Coding Agent](#works-with-every-coding-agent)
- [How LLMWand Compares](#how-llmwand-compares)
- [Quick Start](#quick-start)
- [LLMWand Pro](#llmwand-pro)
- [Using the API](#using-the-api)
- [Screenshots](#screenshots)
- [How It Works](#how-it-works)
- [FAQ, Limitations & Disclaimer](#faq-limitations--disclaimer)

---

## Why LLMWand Exists

Free LLM tiers are fragmented and fragile:
- One provider hits `429 Rate Limit` halfway through editing a file.
- Another rejects giant 150K-token coding-agent sessions with low TPM caps.
- Switching keys and base URLs across Claude Code, Cursor, Cline, and Aider wastes time.

**LLMWand** sits locally on `http://127.0.0.1:4100/v1` and fixes all three problems:
1. **One Unified Key (`sk-lw-...`)** — Exposes both OpenAI (`/v1/chat/completions`) and native Anthropic (`/v1/messages`) endpoints.
2. **Automatic Failover & Mid-Stream Handoff** — Detects `429` / `402` / `503` / timeouts, cools down only the failing key or model, and seamlessly continues on the next healthy candidate.
3. **60–80% Context Diet Compression** — Locally strips lockfiles, base64 blobs, repetitive diffs, and noisy tool logs before routing so big coding sessions fit fast free-tier models.
4. **Zero-Token Routing Overhead** — Pre-flight token estimation and task classification run locally in TypeScript (`< 25ms`), never burning an extra API call.

---

## Supported Providers & Local Discovery

LLMWand ships with **49+ pre-configured providers** (Dec 2026 snapshot) and auto-syncs upstream updates:

| Category | Examples | Auth / Limits |
| :--- | :--- | :--- |
| **Keyless Zero-Setup** | `OVHcloud AI Endpoints` (12 RPM anon), `Kilo Code` (Auto Free), `OpenCode Zen` (`big-pickle`, `grok-code`, `gpt-5-nano`, `minimax-m2.5-free`, `kimi-k2.5-free`, `glm-5-free`), `Pollinations`, `LLM7` | **No API key required** — works out of the box |
| **BYOK Permanent Free** | `Groq`, `Google AI Studio` (Gemini 3.x Flash / Flash-Lite*), `OpenRouter` (`:free`), `Mistral`, `NVIDIA NIM`, `Cloudflare Workers AI`, `Cohere`, `OrcaRouter`, `BazaarLink`, `Requesty`, `AnyAPI`, `Free AI`, `Aion Labs`, `Agnes AI`, `Nscale`, `Z AI`, `SiliconFlow`, `ModelScope`, `BFL`, `Bytez` ($1/4wk), `IBM watsonx.ai Lite` (300K tok/mo) | Free API key stored in local **AES-256-GCM** encrypted vault |
| **BYOK Trial Credits** | `Cerebras`, `SambaNova`, `Nebius`, `AI21`, `Vercel AI Gateway`, `LongCat`, `DeepSeek`, `Alibaba Bailian`, `LemonData` | Tagged clearly as `Trial Credits` in the UI |
| **Local Auto-Discovery** | **Ollama** (`:11434`), **LM Studio** (`:1234`), **llama.cpp** (`:8080`) + optional LAN/Tailscale Mesh nodes | Unlimited offline inference |
| **Multi-Modal Endpoints** | `/v1/images/generations` (Cloudflare Flux, Pollinations, OpenRouter), `/v1/embeddings` (family-only failover guard), `/v1/audio/transcriptions` (Groq / OVHcloud / Cloudflare Whisper), `/v1/audio/speech` (OVHcloud Riva, Cloudflare Aura, Free AI Kokoro, Groq TTS), `/v1/search` | Unified behind your single Master Virtual Key |

> *\*Gemini 2.0 Flash was shut down June 1, 2026; Google AI Studio entries now target Gemini 3.x Flash / Flash-Lite.*

---

## Works With Every Coding Agent

<p align="center">
  <img src="assets/agents-banner.svg" alt="Supported coding agents routing into LLMWand" width="100%" />
</p>

Point any agent to `http://127.0.0.1:4100` (Anthropic) or `http://127.0.0.1:4100/v1` (OpenAI) using your Master Virtual Key (`sk-lw-...`):

```powershell
# Claude Code (PowerShell — native /v1/messages SSE + tools)
$env:ANTHROPIC_BASE_URL="http://127.0.0.1:4100"; $env:ANTHROPIC_AUTH_TOKEN="sk-lw-YOUR_KEY"; $env:ANTHROPIC_API_KEY=""; claude
```

```text
# Cursor (Settings -> Models -> OpenAI API Key + Override OpenAI Base URL)
Base URL: http://127.0.0.1:4100/v1   |   API Key: sk-lw-YOUR_KEY   |   Model: auto:coding
```

```text
# Cline / Roo Code (API Provider: OpenAI Compatible)
Base URL: http://127.0.0.1:4100/v1   |   API Key: sk-lw-YOUR_KEY   |   Model: auto:coding
```

```bash
# Aider
OPENAI_API_BASE="http://127.0.0.1:4100/v1" OPENAI_API_KEY="sk-lw-YOUR_KEY" aider --model openai/auto:coding
```

---

## Normal Direct Key vs. LLMWand

> *"Instead of pasting one fragile key into every editor and crashing on rate limits, LLMWand puts a local Smart Brain (`Context Diet + Router + AES-256 Vault`) in front of all your free, BYOK, and local AI models behind one single Master Key."*

<p align="center">
  <img src="assets/architecture.svg" alt="LLMWand 5-Stage Local Neural Architecture" width="100%" />
</p>

| What Happens | Normal Direct API Key | With LLMWand |
| :--- | :--- | :--- |
| **Setup** | Paste separate key &amp; URL into every editor | Paste **one Master Key** (`sk-lw-...`) once |
| **Key Safety** | Real API key sits in plain text in editor configs | Encrypted locally in **AES-256-GCM Vault** |
| **Prompt Size** | Sends raw logs, lockfiles &amp; diffs | **Context Diet** strips bloat (**60–80% smaller**, Pro) |
| **Model Selection** | Locked to 1 hardcoded model | **Smart Router** (`<25ms`) picks best healthy bot |
| **On `429` Rate Limit** | Error &amp; coding stops | **Auto-Failover** to next key or backup bot |
| **Local GPU Models** | Separate config &amp; manual switching | Auto-joined as **Local GPU Bot** (Ollama / LM Studio) |
| **Visibility** | Scattered across 5–10 dashboards | Live **Flow Visualizer** + local **Analytics** |

### The 5-Stage Request Flow
1. **AGENT** — Your editor (Claude Code, Cursor, Cline, Aider) sends requests to `http://127.0.0.1:4100/v1`.
2. **MASTER KEY** — Validates `sk-lw-...` locally without exposing real provider API keys.
3. **LOCAL BRAIN** — **Context Diet** compresses bloated inputs, **Smart Router** (`<25ms`) scores healthy providers, and **AES-256 Vault** manages key rotation &amp; cooldowns.
4. **WORKER BOTS** — Dispatches to the best available pool: **Keyless Bot**, **BYOK Vault Bot**, or **Local GPU Bot**.
5. **STREAM (`SSE · 200 OK`)** — Streams tokens directly back to your editor with zero prompt storage.

---

## How LLMWand Compares

| Feature | LLMWand | OpenRouter | LiteLLM | Direct Free Tiers |
| :--- | :---: | :---: | :---: | :---: |
| **Zero-Setup Keyless Pool** | **Yes** | No | No | No |
| **Local Auto-Discovery** (Ollama / LM Studio / llama.cpp) | **Yes** | No | Manual | Manual |
| **Context Diet** (60–80% log/lockfile compression) | **Yes (Pro)** | No | No | No |
| **Micro-Model Swarm** (`auto:swarm`) | **Yes (Pro)** | No | No | No |
| **AES-256-GCM Local Encrypted Vault** | **Yes** | Cloud-stored | Env / DB | Manual `.env` |
| **Per-Model On/Off Toggles + GUI** | **Yes** | Web only | Config YAML | No |
| **Auto-Failover & Mid-Stream Handoff** | **Yes** | Paid fallback | Manual config | No |
| **1-Click Coding Agent Setup** | **Yes** | Copy-paste | Manual | Manual |

---

## Quick Start

### Option 1: `npx` (Fastest)
```bash
npx llmwand
```

### Option 2: Docker Compose (Self-Hosted / Team)
```bash
docker compose up -d
```

### Option 3: One-Click Launcher Scripts
- **Windows:** Double-click `scripts/start-llmwand.bat`
- **macOS / Linux:** Run `./scripts/start-llmwand.sh`

On first run, LLMWand creates your encrypted local vault (`data/vault.enc`), prints your **Master Virtual Key (`sk-lw-...`)**, and opens the dashboard at **`http://127.0.0.1:4100`**.

For full Docker, Windows/macOS/Linux, LAN/Tailscale, backup, log, and uninstall instructions, see **[INSTALL.md](INSTALL.md)**.

---

## LLMWand Pro

The core local router stays **free and MIT open-source forever**. Upgrade when you want maximum throughput and automation:

| Tier | Price | What's Included |
| :--- | :--- | :--- |
| **Free (Forever)** | **$0** | Core Middle Bridge router, **49+ providers**, keyless pool, up to **5 active BYOK providers**, local Ollama / LM Studio / llama.cpp discovery, **per-model On/Off toggles**, **Context Diet Live Preview**, Privacy Shield, Multi-Modal routes, Playground & Analytics |
| **Pro Annual** | **$19 / year** | All 6 Pro features below, unlimited BYOK providers, multi-key rotation pools, continuous updates |
| **Pro Lifetime** | **$39 once** *(launch offer, regular $59)* | One-time payment, all 6 Pro features unlocked forever on all your devices |

**The 6 Pro Power Features:**
1. **Context Diet** — Automated 60–80% compression of lockfiles, diffs, base64 blobs, and bloated agent logs.
2. **Micro-Model Swarm (`auto:swarm`)** — 3-stage `Scout → Architect → Coder` orchestration pipeline.
3. **1-Click Agent Auto-Injector** — Safely backs up (`.bak`) and configures Claude Code, Continue, and Aider.
4. **Custom Routing Rules** — Pin coding, reasoning, vision, or fast prompts to specific providers/models.
5. **LAN Compute Mesh** — Pool Ollama / llama.cpp nodes across Wi-Fi and Tailscale machines.
6. **Team Virtual Keys** — Mint scoped `sk-lw-...` keys with per-key daily request and token quota caps.

Checkout is handled securely via **Polar.sh** — your license key arrives instantly in your purchase email and post-checkout page. **[Go Pro →](https://danitechs.me/#pricing)**

---

## Using the API

### Python (`openai` SDK)
```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:4100/v1",
    api_key="sk-lw-YOUR_MASTER_KEY",
)

# Balanced auto-routing with automatic failover
resp = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Write a Postgres RLS policy for user-owned rows."}],
)
print(resp.choices[0].message.content)

# Pro: 3-stage Scout -> Architect -> Coder swarm pipeline
swarm = client.chat.completions.create(
    model="auto:swarm",
    messages=[{"role": "user", "content": "Design and implement a token-bucket rate limiter in TypeScript."}],
)
print(swarm.choices[0].message.content)
```

### `curl`
```bash
# Standard auto-routing
curl http://127.0.0.1:4100/v1/chat/completions \
  -H "Authorization: Bearer sk-lw-YOUR_MASTER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"auto","messages":[{"role":"user","content":"Hello from LLMWand!"}]}'

# Micro-Model Swarm Mode (Pro)
curl -i http://127.0.0.1:4100/v1/chat/completions \
  -H "Authorization: Bearer sk-lw-YOUR_MASTER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"auto:swarm","messages":[{"role":"user","content":"Build a debounced React search hook."}]}'
```

---

## Screenshots

| Overview & Live Controls | Live Flow Visualizer |
| :---: | :---: |
| ![LLMWand Overview Dashboard](assets/screenshot-overview.jpg) | ![LLMWand Live Flow Visualizer](assets/screenshot-live-flow.jpg) |
| *Master Key bar, Routing Strategy, Context Diet Live Preview & Health Radar* | *Real-time neural & mini-robot routing trace with live provider attribution* |

| Keyless & Local Models | 1-Click Coding Agents |
| :---: | :---: |
| ![LLMWand Keyless & Local Models](assets/screenshot-models.jpg) | ![LLMWand Coding Agents](assets/screenshot-agents.jpg) |
| *Offline Ollama/LM Studio setup guides, keyless gateways & per-model toggles* | *Pre-filled Claude Code, Cursor, Cline, Aider, Continue & OpenCode snippets* |

| Analytics & Savings Card | Premium & Updates |
| :---: | :---: |
| ![LLMWand Analytics](assets/screenshot-analytics.jpg) | ![LLMWand Premium & Updates](assets/screenshot-premium.jpg) |
| *Free token budget tracker, provider breakdown & downloadable PNG Savings Card* | *Live catalog feed status, license activation & Pro feature checklist* |

---

## How It Works

<p align="center">
  <img src="assets/architecture.svg" alt="LLMWand Architecture Flow" width="100%" />
</p>

Core modules inside `src/`:
- **`src/bridge.ts`** — `MiddleBridge` router, capability scoring, custom routing rules, per-model disable filtering, failover loop, mid-stream SSE handoff stitching, and Global Health Radar penalty.
- **`src/contextDiet.ts`** — Local Context Diet compressor (`stripLockfilesAndBlobs`, `summarizeDiffAndLogs`, `compressMessagesForDiet`), persistent SQLite telemetry (`src/storage/dietStore.ts`), and remote orchestration config hook.
- **`src/swarm.ts`** — Pro-gated 3-stage `runSwarmPipeline()` (`Scout → Architect → Coder`) returning `X-LLMWand-Swarm-Stages`.
- **`src/vault.ts`** — AES-256-GCM encrypted local key vault, round-robin multi-key rotation, and team virtual-key daily quota enforcement.
- **`src/localDiscovery.ts`** — Non-blocking probes for local `Ollama` (`:11434`), `LM Studio` (`:1234`), `llama.cpp` (`:8080`), and Pro LAN Compute Mesh nodes.

---

## FAQ, Limitations & Disclaimer

**Does LLMWand send my API keys or prompts to any external server?**  
No. Your BYOK keys are encrypted at rest with AES-256-GCM inside `data/vault.enc` and sent only to the upstream LLM provider you chose. The optional Global Health Radar sends strictly anonymous status/latency pings (`provider_id`, HTTP status, latency, tokens saved) — never prompts, keys, or user IDs — and can be toggled off anytime.

**Why do I still see occasional rate limits?**  
Free tiers enforce provider-side RPM/RPD/TPM quotas and occasionally change terms. LLMWand mitigates this with pre-flight token filtering, per-key cooldowns, multi-key rotation, and instant failover across 49+ providers, but cannot guarantee unlimited throughput from any single free provider.

**What about free-tier data training?**  
Providers flagged as training on free-tier prompts (e.g., Google AI Studio outside EEA/UK/CH, Mistral free tier) carry a visible `Trains on Free Data` warning badge. Toggle **Privacy Shield** on the Overview tab to skip them globally.

**Disclaimer:** LLMWand is an independent open-source tool and is not affiliated with Anthropic, OpenAI, Google, Groq, OpenRouter, or any listed provider. Respect each upstream provider's Terms of Service and rate limits.

---

<p align="center">
  Made with care for developers who want zero-friction AI coding.<br />
  <a href="https://github.com/Danish9-tech/llmwand">Star on GitHub</a> · <a href="https://landing-zeta-brown-47.vercel.app/#pricing">LLMWand Pro</a>
</p>
