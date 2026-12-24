# AGENTS.md — LLMWand AI Coding Agent Operating Manual & Skills

> **CRITICAL INSTRUCTION FOR ALL AI AGENTS (Claude Code, Cline, OpenCode, Cursor, Aider):**  
> Before writing or modifying any code in this repository, you MUST read:
> 1. `docs/PRD.md` (What we are building & Free vs. Pro boundaries)
> 2. `docs/ARCHITECTURE.md` (How the Middle Bridge, SQLite, and Supabase fit together)
> 3. `docs/DESIGN_SYSTEM.md` (Exact UI/UX colors, tabs, and screen rules)
> 4. `docs/ROADMAP.md` (Current milestone—do NOT build v2/v3 features during v0.1 unless explicitly asked)

---

## 1. Non-Negotiable Engineering Rules

1. **Security First (Zero Key Leaks):**
   * NEVER log raw upstream API keys or Master Virtual Keys to `console.log`, error messages, or analytics tables.
   * NEVER commit `.env` files, real API keys, or Supabase service-role keys.
   * Always encrypt BYOK keys using AES-256-GCM before storing in SQLite.
2. **Preserve Streaming Integrity:**
   * All `/v1/chat/completions` and `/v1/messages` routes must support Server-Sent Events (SSE) streaming cleanly without buffering the entire response unnecessarily (except for the lightweight handoff buffer).
3. **Zero-Token Routing Overhead:**
   * The Middle Bridge's Pre-Flight Token Counter and Capability Classifier MUST run locally in TypeScript with `< 25ms` latency. NEVER make an extra external LLM call just to decide which model to route to.
4. **Type Safety & Verification:**
   * Strict TypeScript (`"strict": true`) across `bridge`, `gui`, and `admin`.
   * Before finishing any task, run type-checking (`npm run typecheck`) and relevant tests, and show a clean `git diff`.
5. **Small, Focused Changes:**
   * Do not refactor unrelated files. Follow the exact folder structure defined in `docs/ARCHITECTURE.md`.

---

## 2. Modular Agent Skills

When the user asks you to work on a specific area, activate the corresponding **Skill** below:

### Skill 1: `bridge-routing` (Middle Bridge & Failover Engineer)
* **Scope:** `packages/bridge/src/router/`, `packages/bridge/src/providers/`, `packages/bridge/src/routes/`
* **Checklist:**
  * Always run `preflight.ts` to estimate input tokens and required capabilities (`vision`, `tools`) before selecting candidates.
  * Filter out any provider whose `context_window < estimated_tokens` or whose `status === 'quarantined'` or `cooldown_until > now`.
  * On `429`, `402`, `503`, or network timeout: record the error in `request_logs`, increment `consecutive_failures`, apply exponential cooldown, and immediately fall back to the next candidate.
  * Maintain 100% OpenAI and Anthropic response schema compatibility so Claude Code and Cline never crash.

### Skill 2: `gui-ux` (Frontend & Design System Engineer)
* **Scope:** `packages/gui/src/`
* **Checklist:**
  * Strictly follow `docs/DESIGN_SYSTEM.md` (Obsidian `#09090B` background, `#111114` cards, Cyan `#06B6D4` primary accent, Violet `#8B5CF6` Pro accent).
  * Keep **Keyless** and **With-Key (BYOK)** models in clearly separated tabs.
  * Every BYOK provider card MUST include its 3-step key acquisition guide, privacy/capability badges, and a working **"Test & Save"** flow.
  * Never expose decrypted API keys in the frontend state after saving—show only masked prefixes (e.g., `gsk_...9f2a`).

### Skill 3: `admin-supabase` (Control Plane & Licensing Engineer)
* **Scope:** `packages/admin/src/`, Supabase migrations & RLS policies
* **Checklist:**
  * Enforce strict Row Level Security (RLS) on all Supabase tables: public users can only `SELECT` active `catalog_providers`, `catalog_models`, and `broadcasts`; only authenticated Admins can `INSERT/UPDATE/DELETE`.
  * Never expose the Supabase `service_role` key in client-side code.
  * Catalog updates must be versioned so local LLMWand instances can sync incrementally.

### Skill 4: `catalog-research` (Provider & Model Maintainer)
* **Scope:** `packages/bridge/src/catalog/`
* **Checklist:**
  * Separate **Keyless Local**, **Keyless Cloud**, **Permanent Free BYOK**, and **Expiring Trial** providers clearly.
  * Always flag `trains_on_data: true` for free tiers that use prompts for model training (e.g., Google AI Studio free tier outside EEA/UK/CH, Mistral default opt-in).
  * Verify exact upstream model IDs and OpenAI-compatible base URLs before adding them to the catalog.

---

## 3. Standard Task Execution Workflow

When given a task by the user:
1. **Inspect:** Read the relevant doc section and inspect existing files first.
2. **Plan:** State which files will be created or modified (keep it concise).
3. **Implement:** Write clean, typed, modular code following the active Skill.
4. **Verify:** Run build/typecheck/tests and confirm zero regressions.
5. **Report:** Summarize what changed and what the next logical milestone is from `docs/ROADMAP.md`.