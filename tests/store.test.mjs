import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/renderer/js/store.mjs';

function makeMemoryApi(initialDocs = [], initialSettings = {}) {
  const savedDocs = new Map(initialDocs.map(d => [d.id, structuredClone(d)]));
  const calls = { saveProject: [], saveSettings: 0, deleteProject: [], saveChat: 0 };
  return {
    calls,
    savedDocs,
    async getSettings() { return structuredClone(initialSettings); },
    async saveSettings(s) { calls.saveSettings++; Object.assign(initialSettings, s); return true; },
    async listProjects() { return [...savedDocs.values()].map(d => structuredClone(d)); },
    async saveProject(id, doc) { calls.saveProject.push(id); savedDocs.set(id, structuredClone(doc)); return { ok: true }; },
    async deleteProject(id) { calls.deleteProject.push(id); savedDocs.delete(id); return true; },
    async getChat() { return []; },
    async saveChat() { calls.saveChat++; return true; },
    async getKeyStatus() { return {}; }
  };
}

test('store flushes only dirty documents instead of saving all docs', async () => {
  const api = makeMemoryApi();
  const store = createStore(api, { debounceMs: 5 });
  await store.load();
  const a = store.createDoc('text', 'A');
  const b = store.createDoc('text', 'B');
  await store.flush();
  api.calls.saveProject.length = 0;

  store.updateDocData(a.id, d => { d.data.html = '<p>Neu</p>'; });
  await store.flush();
  assert.deepEqual(api.calls.saveProject, [a.id]);
  assert.equal(api.savedDocs.get(b.id).name, 'B');
});

test('store manages tabs, active doc, and folder deletion safely', async () => {
  const api = makeMemoryApi();
  const store = createStore(api, { debounceMs: 5 });
  await store.load();
  const folder = store.createFolder('Buch');
  const doc = store.createDoc('text', 'Kapitel 1');
  store.moveDocToFolder(doc.id, folder.id);
  assert.equal(store.getDoc(doc.id).folderId, folder.id);

  store.deleteFolder(folder.id);
  assert.equal(store.getDoc(doc.id).folderId, null);

  await store.deleteDoc(doc.id);
  assert.equal(store.state.docs.length, 0);
  assert.equal(store.state.activeDocId, null);
  assert.deepEqual(store.state.openTabIds, []);
  assert.deepEqual(api.calls.deleteProject, [doc.id]);
});

test('store searches documents by name and plain text content', async () => {
  const api = makeMemoryApi();
  const store = createStore(api, { debounceMs: 5 });
  await store.load();
  const a = store.createDoc('text', 'Raumschiff');
  store.updateDocData(a.id, d => { d.data.html = '<p>Der <strong>Warp</strong> startet.</p>'; });
  store.createDoc('notes', 'Einkauf');
  const hits = store.searchDocs('warp');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, a.id);
});

test('store replaceDocs validates backup payload and rejects garbage', async () => {
  const api = makeMemoryApi();
  const store = createStore(api, { debounceMs: 5 });
  await store.load();
  store.createDoc('text', 'Safe');
  assert.throws(() => store.importBackupDocs({ nope: true }));
  assert.equal(store.state.docs.length, 1);
  const count = store.importBackupDocs([{ id: 'imp1', type: 'notes', name: 'Neu', notes: [{ title: 'T', body: 'B' }] }]);
  assert.equal(count, 1);
  assert.equal(store.state.docs.some(d => d.id === 'imp1'), true);
});

test('store duplicates, restores deleted docs, and reorders/closes tabs', async () => {
  const api = makeMemoryApi();
  const store = createStore(api, { debounceMs: 5 });
  await store.load();
  const a = store.createDoc('text', 'A');
  const b = store.createDoc('text', 'B');
  const copy = store.duplicateDoc(a.id);
  assert.match(copy.name, /Kopie/);
  assert.notEqual(copy.id, a.id);

  store.reorderTabs(copy.id, a.id);
  assert.equal(store.state.openTabIds[0], copy.id);

  const snap = structuredClone(b);
  await store.deleteDoc(b.id);
  assert.equal(store.getDoc(b.id), null);
  store.restoreDoc(snap, 1);
  assert.equal(store.getDoc(b.id).name, 'B');

  store.closeTabsToRight(copy.id);
  assert.deepEqual(store.state.openTabIds, [copy.id]);
});

test('store deleteDoc waits for an in-flight save before deleting', async () => {
  const savedDocs = new Map();
  let markStarted;
  let releaseSave;
  const saveStarted = new Promise(resolve => { markStarted = resolve; });
  const api = {
    async getSettings() { return {}; },
    async saveSettings() { return true; },
    async listProjects() { return [...savedDocs.values()]; },
    async saveProject(id, doc) {
      markStarted();
      await new Promise(resolve => { releaseSave = resolve; });
      savedDocs.set(id, structuredClone(doc));
      return { ok: true };
    },
    async deleteProject(id) {
      savedDocs.delete(id);
      return true;
    },
    async getChat() { return []; },
    async saveChat() { return true; },
    async getKeyStatus() { return {}; }
  };
  const store = createStore(api, { debounceMs: 5000 });
  await store.load();
  const doc = store.createDoc('text', 'Race');
  const flushPromise = store.flush();
  await saveStarted;

  const deletePromise = store.deleteDoc(doc.id);
  await Promise.resolve();
  releaseSave();
  await Promise.all([flushPromise, deletePromise]);

  assert.equal(savedDocs.has(doc.id), false);
  assert.equal(store.getDoc(doc.id), null);
});
