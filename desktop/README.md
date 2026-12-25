# LLMWand Desktop App

Lightweight Electron system-tray wrapper for **LLMWand** (Windows, macOS, and Linux).

## Features
- Starts the local LLMWand bridge automatically (no separate Node.js install needed in packaged builds).
- System tray icon with **Open Dashboard**, **Copy Master Key**, **Open Data Folder**, **Start at Login**, and **Quit**.
- Dark `#09090B` native window — closing the window hides to the tray while keeping your local `/v1` endpoint alive for coding agents.

## Run Locally
```bash
npm run build
npm --prefix desktop install
npm run desktop:dev
```

## Build Installers
```bash
# Windows (.exe installer + portable .zip)
npm run desktop:dist:win

# macOS (.dmg + .zip)
npm run desktop:dist:mac

# Linux (.AppImage)
npm --prefix desktop run dist:linux
```

Packaged installers are saved to `desktop/dist-electron/`.
