// src/main/ipc.js
// Validated IPC surface with sender origin enforcement.

const { ipcMain, BrowserWindow, shell, nativeTheme, dialog } = require('electron');
const { saveTextFile, saveDataUrlPng, exportPdfFromHtml } = require('./export');

const TRUSTED_ORIGIN = 'app://local/';

function assertTrustedSender(event) {
  const url = event?.senderFrame?.url || '';
  if (!url.startsWith(TRUSTED_ORIGIN)) {
    throw new Error('Untrusted IPC sender');
  }
}

function registerIpcHandlers({ storage, secrets, aiProxy, backupManager, syncManager, fontsManager, updater, userData, setDataDir }) {
  const handle = (channel, fn) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args) => {
      assertTrustedSender(event);
      return fn(event, ...args);
    });
  };

  handle('settings:get', () => storage.getSettings());
  handle('settings:save', (_, settings) => storage.saveSettings(settings));

  handle('projects:list', () => storage.listProjects());
  handle('projects:save', (_, id, doc) => storage.saveProject(id, doc));
  handle('projects:delete', (_, id) => storage.deleteProject(id));

  handle('chat:get', () => storage.getChat());
  handle('chat:save', (_, messages) => storage.saveChat(messages));

  handle('secrets:status', () => secrets.getStatus());
  handle('secrets:set', (_, provider, value) => secrets.setKey(provider, value));

  handle('ai:stream', (event, payload) => {
    // Run streaming asynchronously so invoke resolves immediately.
    void aiProxy.stream(event.sender, payload);
    return true;
  });
  handle('ai:abort', (_, requestId) => aiProxy.abort(requestId));
  handle('ai:models', (_, provider, ollamaUrl) => aiProxy.listModels(provider, ollamaUrl));

  handle('export:save-text', (event, opts) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return saveTextFile(win, opts);
  });
  handle('export:save-png', (event, opts) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return saveDataUrlPng(win, opts);
  });
  handle('export:save-pdf', async (event, opts) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const html = String(opts?.html || '');
    const ids = new Set();
    for (const m of html.matchAll(/ws-(fnt_[a-f0-9]{12})/gi)) ids.add(m[1].toLowerCase());
    if (Array.isArray(opts?.fontIds)) {
      for (const fid of opts.fontIds) {
        if (/^fnt_[a-f0-9]{12}$/i.test(String(fid || ''))) ids.add(String(fid).toLowerCase());
      }
    }
    let embeddedFontCss = '';
    if (ids.size && fontsManager?.buildEmbeddedCss) {
      const settings = await storage.getSettings();
      embeddedFontCss = await fontsManager.buildEmbeddedCss(settings?.customFonts || [], [...ids]);
    }
    return exportPdfFromHtml(win, { ...opts, html, embeddedFontCss });
  });

  handle('shell:open-external', (_, rawUrl) => {
    try {
      const parsed = new URL(String(rawUrl || ''));
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore invalid URLs.
    }
    return false;
  });

  handle('window:set-theme', (event, theme) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const resolved = theme === 'system'
      ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')
      : (theme === 'light' ? 'light' : 'dark');
    if (win && typeof win.setTitleBarOverlay === 'function') {
      const isLight = resolved === 'light';
      win.setTitleBarOverlay({
        color: isLight ? '#f4f4f6' : '#0f0f11',
        symbolColor: isLight ? '#18181b' : '#ededf0',
        height: 42
      });
    }
    return resolved;
  });

  handle('shell:open-data-dir', () => {
    if (!userData) return false;
    return shell.openPath(userData);
  });

  handle('storage:info', () => backupManager.getStorageStats());
  handle('storage:change-dir', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory']
    });
    if (canceled || !filePaths?.[0]) return { canceled: true };
    return setDataDir(filePaths[0]);
  });
  handle('storage:archive-legacy', () => backupManager.archiveLegacyFiles());

  handle('backup:list', () => backupManager.listBackups());
  handle('backup:create', async (_, maxKeep) => {
    const docs = await storage.listProjects();
    return backupManager.createSnapshot(docs, maxKeep);
  });
  handle('backup:read', (_, name) => backupManager.readSnapshot(name));

  handle('sync:test', (_, provider, config) => syncManager.testConnection(provider, config));
  handle('sync:push', async (_, provider, config) => {
    const docs = await storage.listProjects();
    const payload = JSON.stringify({ schemaVersion: 2, syncedAt: Date.now(), docs }, null, 2);
    return syncManager.pushSnapshot(provider, config, payload);
  });

  handle('fonts:import', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'Schriftarten', extensions: ['ttf', 'otf', 'woff2'] }]
    });
    if (canceled || !filePaths?.[0]) return { canceled: true };
    const font = await fontsManager.importFromPath(filePaths[0]);
    return { canceled: false, font };
  });
  handle('fonts:delete', (_, filename) => fontsManager.removeFontFile(filename));

  handle('update:info', () => updater.getInfo());
  handle('update:check', () => updater.checkForUpdates());
  handle('update:install', () => updater.downloadAndInstall());
  handle('update:open-releases', () => updater.openReleasesPage());
}

module.exports = { registerIpcHandlers, TRUSTED_ORIGIN };
