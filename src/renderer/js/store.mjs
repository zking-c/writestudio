// src/renderer/js/store.mjs
// Single reactive state store with dirty-document persistence batching.

import {
  createDocument,
  createFolder as makeFolder,
  genId,
  getLocaleDefaults,
  normalizeChatMessage,
  normalizeDocument,
  normalizeSettings
} from '../../shared/schema.mjs';
import { htmlToText } from '../../shared/converters.mjs';

export function createStore(api, { debounceMs = 450 } = {}) {
  const listeners = new Set();
  const dirtyDocs = new Set();
  let saveDelay = debounceMs;
  let docTimer = null;
  let settingsTimer = null;
  let chatTimer = null;
  let settingsDirty = false;
  let chatDirty = false;
  let activeFlush = null;

  const state = {
    settings: normalizeSettings({}),
    docs: [],
    chat: [],
    keyStatus: {},
    activeDocId: null,
    openTabIds: [],
    saveState: 'idle', // 'idle' | 'pending' | 'saving' | 'saved' | 'error'
    lastSavedAt: null
  };

  function emit(reason = 'change') {
    for (const fn of listeners) fn(state, reason);
  }

  function scheduleFlush(kind) {
    state.saveState = 'pending';
    if (kind === 'doc') {
      clearTimeout(docTimer);
      docTimer = setTimeout(() => { flush().catch(() => {}); }, saveDelay);
    } else if (kind === 'settings') {
      settingsDirty = true;
      clearTimeout(settingsTimer);
      settingsTimer = setTimeout(() => { flush().catch(() => {}); }, saveDelay);
    } else if (kind === 'chat') {
      chatDirty = true;
      clearTimeout(chatTimer);
      chatTimer = setTimeout(() => { flush().catch(() => {}); }, saveDelay);
    }
    emit('save-state');
  }

  function syncSettingsTabs() {
    state.settings.openTabIds = [...state.openTabIds];
    state.settings.activeDocId = state.activeDocId;
  }

  async function load() {
    const [rawSettings, rawDocs, rawChat, keyStatus] = await Promise.all([
      api.getSettings(),
      api.listProjects(),
      api.getChat(),
      api.getKeyStatus()
    ]);
    state.settings = normalizeSettings(rawSettings);
    saveDelay = state.settings.autoSaveMs || debounceMs;
    state.docs = (Array.isArray(rawDocs) ? rawDocs : []).map(normalizeDocument)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    state.chat = (Array.isArray(rawChat) ? rawChat : []).map(normalizeChatMessage).filter(Boolean);
    state.keyStatus = keyStatus && typeof keyStatus === 'object' ? { ...keyStatus } : {};

    const docIds = new Set(state.docs.map(d => d.id));
    state.openTabIds = state.settings.openTabIds.filter(id => docIds.has(id));
    state.activeDocId = docIds.has(state.settings.activeDocId)
      ? state.settings.activeDocId
      : (state.openTabIds[0] ?? state.docs[0]?.id ?? null);

    if (state.activeDocId && !state.openTabIds.includes(state.activeDocId)) {
      state.openTabIds.push(state.activeDocId);
    }
    syncSettingsTabs();
    emit('load');
  }

  async function flush() {
    clearTimeout(docTimer);
    clearTimeout(settingsTimer);
    clearTimeout(chatTimer);
    docTimer = settingsTimer = chatTimer = null;

    if (!dirtyDocs.size && !settingsDirty && !chatDirty) return true;
    state.saveState = 'saving';
    emit('save-state');

    const idsToSave = [...dirtyDocs];
    dirtyDocs.clear();
    const saveSettingsNow = settingsDirty;
    const saveChatNow = chatDirty;
    settingsDirty = false;
    chatDirty = false;

    const run = (async () => {
      try {
        const tasks = [];
        for (const id of idsToSave) {
          const doc = state.docs.find(d => d.id === id);
          if (doc) tasks.push(api.saveProject(id, doc));
        }
        if (saveSettingsNow) {
          syncSettingsTabs();
          tasks.push(api.saveSettings(state.settings));
        }
        if (saveChatNow) {
          tasks.push(api.saveChat(state.chat));
        }
        await Promise.all(tasks);
        state.saveState = 'saved';
        state.lastSavedAt = Date.now();
        emit('save-state');
        return true;
      } catch (err) {
        for (const id of idsToSave) dirtyDocs.add(id);
        if (saveSettingsNow) settingsDirty = true;
        if (saveChatNow) chatDirty = true;
        state.saveState = 'error';
        emit('save-state');
        throw err;
      }
    })();
    activeFlush = run.finally(() => { if (activeFlush === run) activeFlush = null; });
    return run;
  }

  function getDoc(id) {
    return state.docs.find(d => d.id === id) ?? null;
  }

  function getActiveDoc() {
    return getDoc(state.activeDocId);
  }

  function createDoc(type = 'text', name, template = 'none') {
    const loc = state.settings.locale || 'de';
    const d = getLocaleDefaults(loc);
    const doc = createDocument(type, name || `${d.untitled} ${state.docs.length + 1}`, template, loc);
    state.docs.unshift(doc);
    dirtyDocs.add(doc.id);
    if (!state.openTabIds.includes(doc.id)) state.openTabIds.push(doc.id);
    state.activeDocId = doc.id;
    syncSettingsTabs();
    scheduleFlush('doc');
    scheduleFlush('settings');
    emit('docs');
    return doc;
  }

  function importDoc(rawDoc) {
    const doc = normalizeDocument({ ...rawDoc, id: genId('doc'), updatedAt: Date.now() });
    state.docs.unshift(doc);
    dirtyDocs.add(doc.id);
    if (!state.openTabIds.includes(doc.id)) state.openTabIds.push(doc.id);
    state.activeDocId = doc.id;
    syncSettingsTabs();
    scheduleFlush('doc');
    scheduleFlush('settings');
    emit('docs');
    return doc;
  }

  function openDoc(id) {
    if (!getDoc(id)) return;
    if (!state.openTabIds.includes(id)) state.openTabIds.push(id);
    state.activeDocId = id;
    syncSettingsTabs();
    scheduleFlush('settings');
    emit('nav');
  }

  function closeTab(id) {
    const idx = state.openTabIds.indexOf(id);
    if (idx < 0) return;
    state.openTabIds.splice(idx, 1);
    if (state.activeDocId === id) {
      state.activeDocId = state.openTabIds[Math.min(idx, state.openTabIds.length - 1)] ?? null;
    }
    syncSettingsTabs();
    scheduleFlush('settings');
    emit('nav');
  }

  function updateDocData(id, mutator, { notifyViews = false } = {}) {
    const doc = getDoc(id);
    if (!doc) return null;
    mutator(doc);
    doc.updatedAt = Date.now();
    dirtyDocs.add(id);
    scheduleFlush('doc');
    if (notifyViews) emit('doc-data');
    return doc;
  }

  function renameDoc(id, name) {
    const trimmed = String(name ?? '').trim().slice(0, 120);
    if (!trimmed) return;
    updateDocData(id, d => { d.name = trimmed; });
    emit('docs');
  }

  function moveDocToFolder(docId, folderId) {
    const doc = getDoc(docId);
    if (!doc) return;
    const validFolder = folderId && state.settings.folders.some(f => f.id === folderId) ? folderId : null;
    updateDocData(docId, d => { d.folderId = validFolder; });
    emit('docs');
  }

  async function deleteDoc(id) {
    const idx = state.docs.findIndex(d => d.id === id);
    if (idx < 0) return;
    state.docs.splice(idx, 1);
    dirtyDocs.delete(id);
    const tabIdx = state.openTabIds.indexOf(id);
    if (tabIdx >= 0) state.openTabIds.splice(tabIdx, 1);
    if (state.activeDocId === id) {
      state.activeDocId = state.openTabIds[Math.min(tabIdx, state.openTabIds.length - 1)] ?? null;
    }
    syncSettingsTabs();
    scheduleFlush('settings');
    if (activeFlush) await activeFlush.catch(() => {});
    await api.deleteProject(id);
    emit('docs');
  }

  function duplicateDoc(id) {
    const src = getDoc(id);
    if (!src) return null;
    const now = Date.now();
    const d = getLocaleDefaults(state.settings.locale || 'de');
    const copy = normalizeDocument({
      ...structuredClone(src),
      id: genId('doc'),
      name: `${src.name} (${d.copySuffix})`.slice(0, 120),
      createdAt: now,
      updatedAt: now
    });
    const idx = state.docs.findIndex(d => d.id === id);
    state.docs.splice(Math.max(0, idx + 1), 0, copy);
    dirtyDocs.add(copy.id);
    if (!state.openTabIds.includes(copy.id)) state.openTabIds.push(copy.id);
    state.activeDocId = copy.id;
    syncSettingsTabs();
    scheduleFlush('doc');
    scheduleFlush('settings');
    emit('docs');
    return copy;
  }

  function restoreDoc(snapshot, insertTabIndex = -1) {
    if (!snapshot) return null;
    const doc = normalizeDocument(structuredClone(snapshot));
    if (getDoc(doc.id)) return doc;
    state.docs.unshift(doc);
    dirtyDocs.add(doc.id);
    if (!state.openTabIds.includes(doc.id)) {
      if (insertTabIndex >= 0 && insertTabIndex <= state.openTabIds.length) {
        state.openTabIds.splice(insertTabIndex, 0, doc.id);
      } else {
        state.openTabIds.push(doc.id);
      }
    }
    state.activeDocId = doc.id;
    syncSettingsTabs();
    scheduleFlush('doc');
    scheduleFlush('settings');
    emit('docs');
    return doc;
  }

  function reorderTabs(fromId, toId) {
    const fromIdx = state.openTabIds.indexOf(fromId);
    const toIdx = state.openTabIds.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = state.openTabIds.splice(fromIdx, 1);
    state.openTabIds.splice(toIdx, 0, moved);
    syncSettingsTabs();
    scheduleFlush('settings');
    emit('nav');
  }

  function closeOtherTabs(keepId) {
    if (!state.openTabIds.includes(keepId)) return;
    state.openTabIds = [keepId];
    state.activeDocId = keepId;
    syncSettingsTabs();
    scheduleFlush('settings');
    emit('nav');
  }

  function closeTabsToRight(fromId) {
    const idx = state.openTabIds.indexOf(fromId);
    if (idx < 0) return;
    state.openTabIds = state.openTabIds.slice(0, idx + 1);
    if (!state.openTabIds.includes(state.activeDocId)) {
      state.activeDocId = fromId;
    }
    syncSettingsTabs();
    scheduleFlush('settings');
    emit('nav');
  }

  function createFolder(name) {
    const folder = makeFolder(name, state.settings.folders.length, state.settings.locale || 'de');
    state.settings.folders.push(folder);
    scheduleFlush('settings');
    emit('folders');
    return folder;
  }

  function renameFolder(id, name) {
    const f = state.settings.folders.find(x => x.id === id);
    const trimmed = String(name ?? '').trim().slice(0, 80);
    if (!f || !trimmed) return;
    f.name = trimmed;
    scheduleFlush('settings');
    emit('folders');
  }

  function toggleFolder(id) {
    const f = state.settings.folders.find(x => x.id === id);
    if (!f) return;
    f.collapsed = !f.collapsed;
    scheduleFlush('settings');
    emit('folders');
  }

  function deleteFolder(id) {
    state.settings.folders = state.settings.folders.filter(f => f.id !== id);
    for (const doc of state.docs) {
      if (doc.folderId === id) {
        doc.folderId = null;
        doc.updatedAt = Date.now();
        dirtyDocs.add(doc.id);
      }
    }
    if (dirtyDocs.size) scheduleFlush('doc');
    scheduleFlush('settings');
    emit('folders');
  }

  function updateSettings(patch) {
    state.settings = normalizeSettings({ ...state.settings, ...patch });
    saveDelay = state.settings.autoSaveMs || debounceMs;
    syncSettingsTabs();
    scheduleFlush('settings');
    emit('settings');
  }

  function addChatMessage(role, content) {
    const msg = normalizeChatMessage({ role, content });
    if (!msg) return null;
    state.chat.push(msg);
    if (state.chat.length > 200) state.chat = state.chat.slice(-200);
    scheduleFlush('chat');
    emit('chat');
    return msg;
  }

  function clearChat() {
    state.chat = [];
    scheduleFlush('chat');
    emit('chat');
  }

  function setKeyStatus(statusMap) {
    state.keyStatus = { ...(statusMap || {}) };
    emit('keys');
  }

  function searchDocs(query) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return state.docs.slice(0, 20);
    return state.docs.filter(d => {
      if (d.name.toLowerCase().includes(q)) return true;
      if (d.type === 'text') return htmlToText(d.data.html).toLowerCase().includes(q);
      if (d.type === 'notes') return d.data.items.some(n => (n.title + ' ' + n.body).toLowerCase().includes(q));
      if (d.type === 'storyboard') return d.data.nodes.some(n => (n.title + ' ' + n.desc + ' ' + n.location).toLowerCase().includes(q));
      if (d.type === 'kanban') return d.data.columns.some(c => c.cards.some(k => (k.title + ' ' + k.desc).toLowerCase().includes(q)));
      if (d.type === 'mindmap') return d.data.nodes.some(n => (n.text + ' ' + n.notes).toLowerCase().includes(q));
      if (d.type === 'table') return d.data.headers.some(h => h.toLowerCase().includes(q)) || d.data.rows.some(r => r.some(c => String(c).toLowerCase().includes(q)));
      return false;
    }).slice(0, 20);
  }

  function importBackupDocs(rawArray) {
    if (!Array.isArray(rawArray)) {
      throw new TypeError('Backup muss ein JSON-Array von Dokumenten sein.');
    }
    const existingIds = new Set(state.docs.map(d => d.id));
    let imported = 0;
    for (const raw of rawArray) {
      if (!raw || typeof raw !== 'object') continue;
      const normalized = normalizeDocument(raw);
      if (existingIds.has(normalized.id)) {
        normalized.id = genId('doc');
      }
      existingIds.add(normalized.id);
      state.docs.unshift(normalized);
      dirtyDocs.add(normalized.id);
      imported++;
    }
    if (imported > 0) {
      state.activeDocId = state.docs[0].id;
      if (!state.openTabIds.includes(state.activeDocId)) state.openTabIds.push(state.activeDocId);
      syncSettingsTabs();
      scheduleFlush('doc');
      scheduleFlush('settings');
      emit('docs');
    }
    return imported;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    state,
    load,
    flush,
    subscribe,
    getDoc,
    getActiveDoc,
    createDoc,
    importDoc,
    openDoc,
    closeTab,
    updateDocData,
    renameDoc,
    moveDocToFolder,
    deleteDoc,
    duplicateDoc,
    restoreDoc,
    reorderTabs,
    closeOtherTabs,
    closeTabsToRight,
    createFolder,
    renameFolder,
    toggleFolder,
    deleteFolder,
    updateSettings,
    addChatMessage,
    clearChat,
    setKeyStatus,
    searchDocs,
    importBackupDocs
  };
}
