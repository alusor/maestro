const { app, BrowserWindow } = require('electron');
const path = require('path');
const net = require('net');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');

const isDev = process.env.ELECTRON_DEV === '1';

let serverProcess = null;
let mainWindow = null;

// --- load .env.local at repo root (only meaningful unpackaged/dev) ---
function loadEnvLocal() {
  try {
    const p = path.join(__dirname, '..', '.env.local');
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('=');
      if (i < 0) continue;
      const k = t.slice(0, i).trim();
      let v = t.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[k] === undefined) process.env[k] = v;
    }
  } catch (e) {
    console.error('env load failed', e);
  }
}

// --- free port via net server on port 0 (OS-assigned ephemeral, loopback only) ---
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// --- resolve server.js path depending on packaging ---
function getServerPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'standalone', 'server.js')
    : path.join(__dirname, '..', '.next', 'standalone', 'server.js');
}

// --- spawn standalone next server ---
function startServer(port) {
  const serverPath = getServerPath();
  const serverDir = path.dirname(serverPath);
  serverProcess = spawn(process.execPath, [serverPath], {
    cwd: serverDir,
    env: {
      ...process.env,
      // process.execPath is the Electron binary; this makes it behave as plain Node.
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      NODE_ENV: 'production',
    },
    stdio: 'inherit',
  });
  serverProcess.on('exit', (code) => {
    serverProcess = null;
    if (code && code !== 0 && !app.isQuitting) {
      console.error('server exited', code);
    }
  });
}

// --- poll URL until it answers with any HTTP response ---
function waitForServer(url, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const req = http.get(url, (res) => {
        res.destroy();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) return reject(new Error('server timeout'));
        setTimeout(tick, 300);
      });
    };
    tick();
  });
}

// --- create the secure window ---
function createWindow(targetUrl) {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  mainWindow.loadURL(targetUrl);
  if (isDev) mainWindow.webContents.openDevTools();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app
  .whenReady()
  .then(async () => {
    loadEnvLocal();
    let targetUrl;
    if (isDev) {
      // dev: next dev is already serving on :3000 (launched by the electron:dev script).
      targetUrl = 'http://localhost:3000';
    } else {
      const port = await getFreePort();
      targetUrl = `http://127.0.0.1:${port}`;
      startServer(port);
      await waitForServer(targetUrl);
    }
    createWindow(targetUrl);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(targetUrl);
    });
  })
  .catch((err) => {
    console.error(err);
    app.quit();
  });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (serverProcess) {
    try {
      serverProcess.kill();
    } catch (e) {
      // ignore
    }
    serverProcess = null;
  }
});
