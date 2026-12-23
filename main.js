// main.js
// Hardened Electron entrypoint with app://local protocol, sandboxed renderer, and strict IPC.

const { app, BrowserWindow, protocol, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createStorage, atomicWriteJson } = require('./src/main/storage');
const { createSecretsStore } = require('./src/main/secrets');
const { createAiProxy } = require('./src/main/ai');
const { createBackupManager } = require('./src/main/backup');
const { createSyncManager } = require('./src/main/sync');
const { createFontsManager } = require('./src/main/fonts');
const { createUpdater } = require('./src/main/updater');
const { registerIpcHandlers, TRUSTED_ORIGIN } = require('./src/main/ipc');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2'
};

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src https://www.photopea.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);

const RENDERER_ROOT = path.resolve(__dirname, 'src', 'renderer');
const SHARED_ROOT = path.resolve(__dirname, 'src', 'shared');

function resolveAppFile(requestUrl) {
  const url = new URL(requestUrl);
  if (url.hostname !== 'local') return null;
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!rel || rel === '/') rel = 'index.html';

  const isShared = rel.startsWith('shared/');
  const base = isShared ? SHARED_ROOT : RENDERER_ROOT;
  const subPath = isShared ? rel.slice('shared/'.length) : rel;
  const resolved = path.resolve(base, subPath);
  if (!resolved.startsWith(base + path.sep)) return null;
  const ext = path.extname(resolved).toLowerCase();
  if (!MIME_TYPES[ext]) return null;
  return { resolved, mime: MIME_TYPES[ext] };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 860,
    minHeight: 600,
    title: 'WriteStudio',
    backgroundColor: '#0f0f11',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0f0f11',
      symbolColor: '#ededf0',
      height: 42
    },
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(TRUSTED_ORIGIN)) {
      event.preventDefault();
    }
  });
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || win.isDestroyed()) return;
    const isToggleFocus = (input.control || input.meta) && input.shift && input.key.toLowerCase() === 'f';
    if (isToggleFocus) {
      event.preventDefault();
      win.webContents.send('focus:key', 'toggle-focus');
    } else if (input.key === 'Escape') {
      win.webContents.send('focus:key', 'escape-focus');
    }
  });

  win.loadURL(`${TRUSTED_ORIGIN}index.html`);
  return win;
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_, __, callback) => callback(false));

  const defaultUserData = app.getPath('userData');
  const bootstrapPath = path.join(defaultUserData, 'bootstrap.json');
  let dataDir = defaultUserData;
  try {
    const boot = JSON.parse(await fs.readFile(bootstrapPath, 'utf8'));
    if (boot && typeof boot.dataDir === 'string' && path.isAbsolute(boot.dataDir)) {
      const st = await fs.stat(boot.dataDir);
      if (st.isDirectory()) dataDir = boot.dataDir;
    }
  } catch {
    // Fall back to default Electron userData directory.
  }

  const { safeStorage } = require('electron');
  const secrets = createSecretsStore(defaultUserData, safeStorage);
  const storage = await createStorage(dataDir, {
    onLegacyKeys: (keys) => secrets.importLegacyKeys(keys)
  });
  const backupManager = createBackupManager(dataDir);
  const syncManager = createSyncManager(secrets);
  const fontsManager = createFontsManager(dataDir);
  const aiProxy = createAiProxy(secrets);
  const updater = createUpdater({ app, shell: require('electron').shell });

  protocol.handle('app', async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response('Not found', { status: 404 });
    }
    if (url.hostname === 'local' && url.pathname.startsWith('/fonts/')) {
      let filename = '';
      try {
        filename = decodeURIComponent(url.pathname.slice('/fonts/'.length));
      } catch {
        return new Response('Not found', { status: 404 });
      }
      const ext = path.extname(filename).toLowerCase();
      if (!MIME_TYPES[ext]) return new Response('Not found', { status: 404 });
      try {
        const data = await fontsManager.readFontFile(filename);
        return new Response(data, {
          status: 200,
          headers: {
            'Content-Type': MIME_TYPES[ext],
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'public, max-age=31536000, immutable'
          }
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    }
    let target = null;
    try {
      target = resolveAppFile(request.url);
    } catch {
      return new Response('Not found', { status: 404 });
    }
    if (!target) return new Response('Not found', { status: 404 });
    try {
      const data = await fs.readFile(target.resolved);
      const headers = { 'Content-Type': target.mime, 'X-Content-Type-Options': 'nosniff' };
      if (target.mime.startsWith('text/html')) headers['Content-Security-Policy'] = CSP_HEADER;
      return new Response(data, { status: 200, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  void storage.getSettings().then(s => backupManager.maybeAutoBackup(s, storage.listProjects)).catch(() => {});

  registerIpcHandlers({
    storage,
    secrets,
    aiProxy,
    backupManager,
    syncManager,
    fontsManager,
    updater,
    userData: dataDir,
    setDataDir: async (nextDir) => {
      await fs.mkdir(nextDir, { recursive: true });
      await atomicWriteJson(bootstrapPath, { dataDir: nextDir });
      return { ok: true, restartRequired: true, dataDir: nextDir };
    }
  });
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
