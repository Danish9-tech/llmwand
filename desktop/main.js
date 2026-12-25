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

function getAppRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app');
  }
  return path.resolve(__dirname, '..');
}

function getDataDir() {
  return path.join(app.getPath('userData'), 'data');
}

function createTrayIcon() {
  // Minimal 16x16 Signal Coral circle PNG (base64) so tray works without external asset files
  const coralSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#09090B"/>
    <circle cx="16" cy="16" r="8" fill="#FF6B3D"/>
    <circle cx="16" cy="16" r="3" fill="#09090B"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(coralSvg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
}

function startBridge() {
  const rootDir = getAppRoot();
  const serverEntry = path.join(rootDir, 'dist', 'server.js');
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  if (!fs.existsSync(serverEntry)) {
    console.error('[Desktop] Missing compiled bridge:', serverEntry);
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
      LLMWAND_DATA_DIR: dataDir
    },
    stdio: 'pipe'
  });

  bridgeProcess.stdout?.on('data', (chunk) => process.stdout.write(`[Bridge] ${chunk}`));
  bridgeProcess.stderr?.on('data', (chunk) => process.stderr.write(`[Bridge] ${chunk}`));
  bridgeProcess.on('exit', (code) => {
    console.log(`[Desktop] Bridge exited with code ${code}`);
    bridgeProcess = null;
  });
}

function stopBridge() {
  if (bridgeProcess && !bridgeProcess.killed) {
    bridgeProcess.kill();
    bridgeProcess = null;
  }
}

async function waitForBridge(timeoutMs = 15000) {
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

function createWindow() {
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

  mainWindow.loadURL(BASE_URL);

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function showWindow() {
  if (!mainWindow) {
    createWindow();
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
  await waitForBridge();

  tray = new Tray(createTrayIcon());
  tray.setToolTip(`LLMWand (${BASE_URL})`);
  tray.on('double-click', () => showWindow());
  buildTrayMenu();

  createWindow();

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
