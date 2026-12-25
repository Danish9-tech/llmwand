# Install & Deploy LLMWand

[← Back to README](README.md) · [Landing Page](https://danitechs.me) · [GitHub](https://github.com/Danish9-tech/llmwand)

Everything you need to install, run, update, secure, and uninstall **LLMWand** on Windows, macOS, Linux, and Docker.

## Table of Contents
- [Quick Start (One-Liner)](#quick-start-one-liner)
- [Desktop App (Windows, macOS, Linux)](#desktop-app-windows-macos-linux)
- [One-Click Launcher Scripts](#one-click-launcher-scripts)
- [Docker Compose](#docker-compose)
- [Local Development](#local-development)
- [Production Build (Without Docker)](#production-build-without-docker)
- [Connecting Coding Agents](#connecting-coding-agents)
- [LAN / Tailscale Access](#lan--tailscale-access)
- [Where Your Data Lives](#where-your-data-lives)
- [Updating, Logs & Troubleshooting](#updating-logs--troubleshooting)
- [Uninstall](#uninstall)

---

## Quick Start (One-Liner)

On **macOS / Linux / WSL** (Docker required):

```bash
curl -fsSL https://raw.githubusercontent.com/Danish9-tech/llmwand/main/scripts/install.sh | bash
```

Prefer to inspect before running? Read [scripts/install.sh](scripts/install.sh). Re-running it is safe — your existing `.env` and `data/` directory are preserved.

Override defaults with environment variables:

```bash
LLMWAND_DIR=~/my-llmwand PORT=4100 HOST_BIND=127.0.0.1 \
  curl -fsSL https://raw.githubusercontent.com/Danish9-tech/llmwand/main/scripts/install.sh | bash
```

Open **`http://127.0.0.1:4100`**, grab your **Master Virtual Key (`sk-lw-...`)** from **Overview**, and you are ready to go.

---

## Desktop App (Windows, macOS, Linux)

LLMWand includes a lightweight **Electron system-tray desktop app** (`desktop/`) that bundles the local bridge and dashboard into a single native app — no separate Node.js install required in packaged builds.

### Features
- **System Tray Icon** with:
  - **Open Dashboard** (`http://127.0.0.1:4100`)
  - **Copy Master Key** (`sk-lw-...`) straight to clipboard
  - **Open Data Folder**
  - **Start at Login** toggle
  - **Quit LLMWand** (cleanly stops the local bridge)
- Closing the window hides it to the tray while keeping your local `/v1` endpoint alive for coding agents.

### Option A: Download Pre-Built Installers (Recommended)
1. Open **[GitHub Releases](https://github.com/Danish9-tech/llmwand/releases/latest)** (or **GitHub → Actions → Build Desktop Release**).
2. Download the file for your OS:
   - **Windows:** `LLMWand-Setup-<version>.exe` (installer) or portable `.zip`
   - **macOS:** `LLMWand-<version>.dmg` or `.zip`
   - **Linux:** `LLMWand-<version>.AppImage`
3. Install and launch — LLMWand starts in your system tray automatically.
   - *Note for unsigned builds:* On Windows SmartScreen, click **More info → Run anyway**.

### Option B: Build from Source
```bash
git clone https://github.com/Danish9-tech/llmwand.git
cd llmwand
npm run install:all
npm run build
npm --prefix desktop install

# Run locally in desktop mode
npm run desktop:dev

# Or package installers (output saved to desktop/dist-electron/)
npm run desktop:dist:win          # Windows (.exe + .zip)
npm run desktop:dist:mac          # macOS (.dmg + .zip)
npm --prefix desktop run dist:linux  # Linux (.AppImage)
```

### Option C: Trigger Cloud Build (Maintainers)
```bash
git tag v0.3.0
git push origin v0.3.0
```
GitHub Actions (`.github/workflows/desktop-release.yml`) automatically builds Windows, macOS, and Linux installers in the cloud.

---

## One-Click Launcher Scripts

After cloning the repo and running `npm run install:all && npm run build`:

- **Windows:** Double-click `scripts\start-llmwand.bat` (waits briefly for the bridge to bind, then opens `http://127.0.0.1:4100`).
- **macOS / Linux:** Run `./scripts/start-llmwand.sh`.

---

## Docker Compose

Runs the API bridge and built React dashboard together on port `4100` with persistent storage in `/app/data`.

### macOS / Linux (Bash)
```bash
git clone https://github.com/Danish9-tech/llmwand.git
cd llmwand
ENCRYPTION_KEY="$(openssl rand -hex 32)"
printf "ENCRYPTION_KEY=%s\nPORT=4100\n" "$ENCRYPTION_KEY" > .env
docker compose up -d
```

### Windows (PowerShell)
```powershell
git clone https://github.com/Danish9-tech/llmwand.git
cd llmwand
$Bytes = New-Object Byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
$ENCRYPTION_KEY = -join ($Bytes | ForEach-Object { "{0:x2}" -f $_ })
"ENCRYPTION_KEY=$ENCRYPTION_KEY`nPORT=4100" | Out-File -Encoding utf8 .env
docker compose up -d
```

### Pre-Built Multi-Arch Image (GHCR)
Once published by GitHub Actions (`.github/workflows/docker-publish.yml`), you can pull the multi-arch image (`linux/amd64` + `linux/arm64`, including Raspberry Pi):

```bash
docker pull ghcr.io/danish9-tech/llmwand:latest
```

### Declarative Startup Config (Optional)
For repeatable Docker / server deployments, set `LLMWAND_CONFIG_PATH=/path/to/llmwand.config.json` or inline `LLMWAND_CONFIG_JSON`:

```json
{
  "keys": [
    { "providerId": "groq", "apiKey": "gsk_...", "label": "Ops Key" }
  ],
  "routing": {
    "strategy": "balanced",
    "privacyShield": true,
    "healthRadarEnabled": true
  },
  "disabledModels": ["groq:deprecated-model"]
}
```

Protect this file just like `.env` because it contains plaintext provider keys. Applied idempotently on every boot without logging raw keys.

### Reaching Providers Inside Docker
- **Host proxy (Clash / v2rayN / sing-box):** `127.0.0.1` inside a container is the container itself, not your PC. Point to `http://host.docker.internal:<port>` or `socks5h://host.docker.internal:<port>` instead.
- **Local Ollama / LM Studio on the host:** Use `http://host.docker.internal:11434/v1` (Ollama) or `http://host.docker.internal:1234/v1` (LM Studio).

---

## Local Development

**Prerequisites:** Node.js `20+`, npm `10+`.

```bash
git clone https://github.com/Danish9-tech/llmwand.git
cd llmwand
npm run install:all
cp .env.example .env
npm run dev
```

- Dashboard UI: **`http://127.0.0.1:5173`** (Vite dev proxy forwards API/SSE to `:4100`)
- Bridge API: **`http://127.0.0.1:4100/v1`**
- Run tests: `npm test`
- Typecheck: `npm run typecheck`

---

## Production Build (Without Docker)

```bash
npm run build
node dist/server.js
```

Both the OpenAI/Anthropic bridge and the built React dashboard are served together on **`http://127.0.0.1:4100`**.

---

## Connecting Coding Agents

Point any OpenAI- or Anthropic-compatible agent to your local Master Virtual Key (`sk-lw-...`):

- **Claude Code:** `ANTHROPIC_BASE_URL=http://127.0.0.1:4100`, `ANTHROPIC_AUTH_TOKEN=sk-lw-...`
- **Cursor / Cline / Continue / Aider / OpenCode:** Base URL `http://127.0.0.1:4100/v1`, API Key `sk-lw-...`, Model `auto:coding`
- **Pro Tip:** Open **Coding Agents** in the dashboard for copyable snippets and **1-Click Auto-Inject (PRO)** (which backs up existing configs to `.bak`).

---

## LAN / Tailscale Access

By default, LLMWand binds strictly to **`127.0.0.1`** (localhost only).

- **From the Dashboard:** Toggle **LAN / Tailscale** on the **Overview** tab and restart the bridge to expose `0.0.0.0:4100`.
- **With Docker:** Start with `HOST_BIND=0.0.0.0 docker compose up -d`.

> Only enable `0.0.0.0` on trusted Wi-Fi or Tailscale networks.

---

## Where Your Data Lives

All secrets, settings, and telemetry stay strictly on your machine inside the `data/` folder (or `/app/data` volume in Docker):

| File | Purpose |
| :--- | :--- |
| `data/vault.enc` | AES-256-GCM encrypted BYOK provider keys & Master Virtual Key |
| `data/diet.sqlite` | Persistent Context Diet savings ledger |
| `data/settings.json` | Routing strategy, disabled models, custom rules, LAN & Radar toggles |
| `data/analytics.json` | Local request counts, latencies & estimated `$` saved |
| `.env` | Encryption key & optional Supabase catalog sync settings |

> **Backup Tip:** Back up `data/` and `.env` together. Keep the same encryption key when migrating machines so encrypted BYOK keys continue to decrypt.

---

## Updating, Logs & Troubleshooting

### Updating
- **Docker:** `git pull && docker compose up -d --build`
- **From source:** `git pull && npm run install:all && npm run build`
- **In-app:** Open **Premium → Check for updates** to check the latest release and catalog snapshot.

### Logs
- **Docker Compose:** `docker compose logs -f llmwand`
- **Source / Launcher:** Printed directly in the terminal window running LLMWand.

### Common Issues
- **Port `4100` already in use:** Stop the old Node process or set `PORT=4101` in `.env`.
- **Ollama / LM Studio shows `Offline (Auto-Skipped)`:** Start Ollama (`ollama serve`) or LM Studio (Developer → Start Server on `:1234`), then click **Re-Scan Local Ollama / LM Studio** on **Keyless Models**.
- **License key check says bridge disconnected:** Make sure `node dist/server.js` (or `npm run dev`) is running on `127.0.0.1:4100`.

---

## Uninstall

### Docker
```bash
docker compose down -v   # remove -v if you want to keep your saved data volume
rm -rf ~/llmwand
```

### From Source
1. Stop the LLMWand server (`Ctrl+C`).
2. Back up `data/` and `.env` if you plan to reinstall later.
3. Delete the `llmwand` folder.
