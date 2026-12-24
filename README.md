# LLMWand (v0.1 — Middle Bridge Scaffold)

> **One key. Every free LLM. Zero limits.**

LLMWand connects **keyless** (local Ollama, LM Studio, Kilo, Pollinations, OVH, LLM7) and **BYOK free-tier** providers (Groq, Google AI Studio, OpenRouter, Mistral, NVIDIA NIM, Cloudflare, Cohere, CLōD) behind one unified OpenAI & Anthropic-compatible API—with pre-flight token filtering, capability-based routing, auto-quarantine, and **seamless mid-stream handoff**.

---

## Quick Start (Windows PowerShell)

```powershell
# 1. Install dependencies (zero native build tools required)
npm install

# 2. Copy environment template (optional — keys can also be added via /api/keys)
Copy-Item .env.example .env

# 3. Start the Middle Bridge server
npm run dev
```

On first launch, LLMWand automatically generates your encrypted local vault (`data/vault.enc`) and prints your **Master Virtual Key** (`sk-lw-...`) in the terminal.

---

## Test Your Middle Bridge

```powershell
$Key = "PASTE_YOUR_SK_LW_MASTER_KEY"

Invoke-RestMethod -Uri "http://127.0.0.1:4100/v1/chat/completions" `
  -Method Post `
  -Headers @{ Authorization = "Bearer $Key"; "Content-Type" = "application/json" } `
  -Body (@{
    model = "auto:coding"
    messages = @(@{ role = "user"; content = "Write a clean PostgreSQL RLS policy for a user-owned projects table." })
  } | ConvertTo-Json -Depth 5)
```

---

## Connect Claude Code to LLMWand

```powershell
$env:ANTHROPIC_BASE_URL = "http://127.0.0.1:4100"
$env:ANTHROPIC_AUTH_TOKEN = "PASTE_YOUR_SK_LW_MASTER_KEY"
$env:ANTHROPIC_API_KEY = ""
claude
```

---

## Add a Free BYOK Key via API

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:4100/api/keys" `
  -Method Post `
  -ContentType "application/json" `
  -Body (@{
    providerId = "groq"
    apiKey = "gsk_your_free_groq_key"
  } | ConvertTo-Json)
```

---

## Routing Aliases

Pass any of these as `model`:
- `auto` — Balanced (reliability + speed + intelligence)
- `auto:coding` — Prioritizes coding/tool-capable models
- `auto:sql` — Prioritizes SQL/PostgreSQL/Supabase-capable models
- `auto:smartest` — Highest intelligence score available
- `auto:fastest` — Fastest LPU/inference speed
- `auto:keyless` — Strictly zero-signup keyless + local models only

---

## Project Structure

- `catalog.json` — Master registry of Keyless & BYOK providers with 3-step onboarding instructions
- `src/classifier.ts` — Zero-token pre-flight token estimator & task classifier
- `src/bridge.ts` — Capability router, failover engine & seamless Mid-Stream Handoff
- `src/vault.ts` — AES-256-GCM encrypted local key vault & virtual key issuer
- `src/telemetry.ts` — Cooldowns, Auto-Quarantine (benches dead endpoints), and savings tracker
- `src/localDiscovery.ts` — Auto-detects local Ollama and LM Studio models
- `src/server.ts` — OpenAI (`/v1/chat/completions`), Anthropic (`/v1/messages`), and GUI API (`/api/*`)
- `supabase/schema.sql` — Ready-to-deploy Owner Admin Dashboard & licensing schema
