const { app, BrowserWindow, clipboard, Menu, nativeImage, shell, Tray } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const PORT = Number(process.env.PORT || 4100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

let mainWindow = null;
let tray = null;
let bridgeProcess = null;
let isQuitting = false;
let logBuffer = [];

function getAppRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app');
  }
  return path.resolve(__dirname, '..');
}

function getDataDir() {
  return path.join(app.getPath('userData'), 'data');
}

function getLogFile() {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'bridge.log');
}

function appendLog(text) {
  const line = String(text);
  logBuffer.push(line);
  if (logBuffer.length > 80) logBuffer.shift();
  try {
    fs.appendFileSync(getLogFile(), line);
  } catch {
    // ignore file logging errors
  }
}

function createTrayIcon() {
  const coralSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#09090B"/>
    <circle cx="16" cy="16" r="8" fill="#FF6B3D"/>
    <circle cx="16" cy="16" r="3" fill="#09090B"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(coralSvg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
}

function loadBundledCloudConfig() {
  try {
    const cfgPath = path.join(__dirname, 'cloud-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    // ignore missing or invalid cloud config
  }
  return {};
}

function startBridge() {
  const rootDir = getAppRoot();
  const serverEntry = path.join(rootDir, 'dist', 'server.js');
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const cloudCfg = loadBundledCloudConfig();

  appendLog(`\n--- LLMWand Desktop boot ${new Date().toISOString()} ---\n`);
  appendLog(`appRoot=${rootDir}\nserverEntry=${serverEntry}\n`);

  if (!fs.existsSync(serverEntry)) {
    appendLog(`[Desktop] ERROR: Missing compiled bridge: ${serverEntry}\n`);
    return;
  }

  bridgeProcess = spawn(process.execPath, [serverEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(PORT),
      HOST: '127.0.0.1',
      LLMWAND_DATA_DIR: dataDir,
      SUPABASE_URL: process.env.SUPABASE_URL || cloudCfg.supabaseUrl || '',
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || cloudCfg.supabaseAnonKey || ''
    },
    stdio: 'pipe'
  });

  bridgeProcess.stdout?.on('data', (chunk) => appendLog(`[Bridge] ${chunk}`));
  bridgeProcess.stderr?.on('data', (chunk) => appendLog(`[Bridge ERR] ${chunk}`));
  bridgeProcess.on('error', (err) => appendLog(`[Desktop] Spawn error: ${err.message}\n`));
  bridgeProcess.on('exit', (code) => {
    appendLog(`[Desktop] Bridge exited with code ${code}\n`);
    bridgeProcess = null;
  });
}

function stopBridge() {
  if (bridgeProcess && !bridgeProcess.killed) {
    bridgeProcess.kill();
    bridgeProcess = null;
  }
}

async function waitForBridge(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/master-key`);
      if (res.ok) return true;
    } catch {
      // bridge still booting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function copyMasterKeyToClipboard() {
  try {
    const res = await fetch(`${BASE_URL}/api/master-key`);
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.masterKey) {
      clipboard.writeText(data.masterKey);
    }
  } catch {
    // ignore if bridge not ready
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildErrorDataUrl() {
  const snippet = escapeHtml(logBuffer.join('').slice(-2500) || 'No bridge output captured.');
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>LLMWand</title>
<style>
  body { margin:0; padding:32px; background:#09090B; color:#f1f5f9; font-family:system-ui,sans-serif; }
  .card { max-width:760px; margin:40px auto; background:#16161A; border:1px solid #26262B; border-radius:16px; padding:24px; }
  h1 { margin:0 0 8px; font-size:20px; color:#FF6B3D; }
  p { margin:0 0 16px; font-size:13px; color:#94a3b8; }
  pre { background:#09090B; border:1px solid #26262B; border-radius:10px; padding:14px; font-size:11px; color:#cbd5e1; overflow:auto; max-height:360px; white-space:pre-wrap; }
</style></head>
<body><div class="card">
  <h1>LLMWand Bridge Failed to Start</h1>
  <p>Check the log below (saved at ${escapeHtml(getLogFile())}):</p>
  <pre>${snippet}</pre>
</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function createWindow(bridgeReady) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#09090B',
    title: 'LLMWand',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      if (!url.startsWith(BASE_URL)) {
        shell.openExternal(url);
        return { action: 'deny' };
      }
    }
    return { action: 'allow' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if ((url.startsWith('http://') || url.startsWith('https://')) && !url.startsWith(BASE_URL)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  if (bridgeReady) {
    mainWindow.loadURL(BASE_URL);
  } else {
    mainWindow.loadURL(buildErrorDataUrl());
  }

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function showWindow() {
  if (!mainWindow) {
    createWindow(true);
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

function buildTrayMenu() {
  const loginItem = app.getLoginItemSettings();
  const menu = Menu.buildFromTemplate([
    { label: 'LLMWand · Local Gateway', enabled: false },
    { type: 'separator' },
    { label: 'Open Dashboard', click: () => showWindow() },
    { label: 'Copy Master Key', click: () => copyMasterKeyToClipboard() },
    { label: 'Open Data Folder', click: () => shell.openPath(getDataDir()) },
    { label: 'Open Logs Folder', click: () => shell.openPath(path.dirname(getLogFile())) },
    { type: 'separator' },
    {
      label: 'Start at Login',
      type: 'checkbox',
      checked: Boolean(loginItem.openAtLogin),
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
      }
    },
    { type: 'separator' },
    {
      label: 'Quit LLMWand',
      click: () => {
        isQuitting = true;
        stopBridge();
        app.quit();
      }
    }
  ]);
  tray?.setContextMenu(menu);
}

app.whenReady().then(async () => {
  startBridge();
  const ready = await waitForBridge();

  tray = new Tray(createTrayIcon());
  tray.setToolTip(`LLMWand (${BASE_URL})`);
  tray.on('double-click', () => showWindow());
  buildTrayMenu();

  createWindow(ready);

  app.on('activate', () => {
    showWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopBridge();
});

app.on('window-all-closed', () => {
  // Keep running in system tray until Quit LLMWand is clicked
});
