// preload.js
// Minimal contextBridge contract with explicit IPC methods only.

const { contextBridge, ipcRenderer } = require('electron');

function onChannel(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const handler = (_, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('wsAPI', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProject: (id, doc) => ipcRenderer.invoke('projects:save', id, doc),
  deleteProject: (id) => ipcRenderer.invoke('projects:delete', id),

  getChat: () => ipcRenderer.invoke('chat:get'),
  saveChat: (messages) => ipcRenderer.invoke('chat:save', messages),

  getKeyStatus: () => ipcRenderer.invoke('secrets:status'),
  setApiKey: (provider, value) => ipcRenderer.invoke('secrets:set', provider, value),

  streamAi: (payload) => ipcRenderer.invoke('ai:stream', payload),
  abortAi: (requestId) => ipcRenderer.invoke('ai:abort', requestId),
  listAiModels: (provider, ollamaUrl) => ipcRenderer.invoke('ai:models', provider, ollamaUrl),
  onAiChunk: (cb) => onChannel('ai:chunk', cb),
  onAiDone: (cb) => onChannel('ai:done', cb),
  onAiError: (cb) => onChannel('ai:error', cb),

  saveTextFile: (opts) => ipcRenderer.invoke('export:save-text', opts),
  savePngFile: (opts) => ipcRenderer.invoke('export:save-png', opts),
  savePdfFile: (opts) => ipcRenderer.invoke('export:save-pdf', opts),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openDataDir: () => ipcRenderer.invoke('shell:open-data-dir'),
  getStorageInfo: () => ipcRenderer.invoke('storage:info'),
  changeDataDir: () => ipcRenderer.invoke('storage:change-dir'),
  archiveLegacyFiles: () => ipcRenderer.invoke('storage:archive-legacy'),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  createBackup: (maxKeep) => ipcRenderer.invoke('backup:create', maxKeep),
  readBackup: (name) => ipcRenderer.invoke('backup:read', name),
  testSync: (provider, config) => ipcRenderer.invoke('sync:test', provider, config),
  pushSync: (provider, config) => ipcRenderer.invoke('sync:push', provider, config),
  importFont: () => ipcRenderer.invoke('fonts:import'),
  deleteFont: (filename) => ipcRenderer.invoke('fonts:delete', filename),
  setWindowTheme: (theme) => ipcRenderer.invoke('window:set-theme', theme),
  onGlobalFocusKey: (cb) => onChannel('focus:key', cb),

  getUpdateInfo: () => ipcRenderer.invoke('update:info'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openReleasesPage: () => ipcRenderer.invoke('update:open-releases')
});
