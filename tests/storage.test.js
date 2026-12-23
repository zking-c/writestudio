const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createStorage } = require('../src/main/storage');

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'ws-storage-test-'));
}

test('storage saves, reads, updates, and deletes documents atomically', async () => {
  const dir = await makeTempDir();
  try {
    const storage = await createStorage(dir);
    const saved = await storage.saveProject('doc_1', {
      id: 'doc_1',
      type: 'text',
      name: 'Entwurf',
      data: { html: '<p>Hi</p>' }
    });
    assert.equal(saved.ok, true);
    const list = await storage.listProjects();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Entwurf');
    assert.equal(list[0].data.html, '<p>Hi</p>');

    await storage.deleteProject('doc_1');
    assert.deepEqual(await storage.listProjects(), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('storage blocks path traversal ids on save and delete', async () => {
  const dir = await makeTempDir();
  try {
    const storage = await createStorage(dir);
    await assert.rejects(() => storage.saveProject('../evil', { id: '../evil', type: 'text', name: 'x' }), /Invalid/i);
    await assert.rejects(() => storage.deleteProject('..\\evil'), /Invalid/i);
    await assert.rejects(() => storage.saveProject('a/b', { id: 'a/b', type: 'text', name: 'x' }), /Invalid/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('storage migrates legacy v1 ws-config.json and .wsproj files without deleting originals', async () => {
  const dir = await makeTempDir();
  try {
    const projectsDir = path.join(dir, 'projects');
    await fs.mkdir(projectsDir, { recursive: true });
    await fs.writeFile(path.join(dir, 'ws-config.json'), JSON.stringify({
      theme: 'light',
      aiProvider: 'gemini',
      aiKeys: { gemini: 'legacy-key' },
      folders: [{ id: 'f1', name: 'Alte Notizen' }]
    }));
    await fs.writeFile(path.join(projectsDir, 'old1.wsproj'), JSON.stringify({
      id: 'old1',
      type: 'text',
      name: 'Alt',
      content: '<p>Legacy</p>',
      created: 10,
      modified: 20
    }));

    const secretsCaptured = {};
    const storage = await createStorage(dir, {
      onLegacyKeys: async (keys) => Object.assign(secretsCaptured, keys)
    });
    const settings = await storage.getSettings();
    assert.equal(settings.theme, 'light');
    assert.equal('aiKeys' in settings, false);
    assert.equal(secretsCaptured.gemini, 'legacy-key');

    const docs = await storage.listProjects();
    assert.equal(docs.length, 1);
    assert.equal(docs[0].schemaVersion, 2);
    assert.equal(docs[0].data.html, '<p>Legacy</p>');

    // Originals stay intact for safety
    const oldExists = await fs.access(path.join(projectsDir, 'old1.wsproj')).then(() => true, () => false);
    assert.equal(oldExists, true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('storage skips corrupted project files instead of crashing', async () => {
  const dir = await makeTempDir();
  try {
    const projectsDir = path.join(dir, 'projects');
    await fs.mkdir(projectsDir, { recursive: true });
    await fs.writeFile(path.join(projectsDir, 'broken.json'), '{not-json');
    await fs.writeFile(path.join(projectsDir, 'good1.json'), JSON.stringify({
      schemaVersion: 2, id: 'good1', type: 'text', name: 'Ok', data: { html: '' }
    }));
    const storage = await createStorage(dir);
    const docs = await storage.listProjects();
    assert.equal(docs.length, 1);
    assert.equal(docs[0].id, 'good1');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('storage persists settings and chat history separately', async () => {
  const dir = await makeTempDir();
  try {
    const storage = await createStorage(dir);
    await storage.saveSettings({ theme: 'light', wordGoal: 500, aiKeys: { openai: 'must-strip' } });
    const loaded = await storage.getSettings();
    assert.equal(loaded.theme, 'light');
    assert.equal(loaded.wordGoal, 500);
    assert.equal('aiKeys' in loaded, false);

    await storage.saveChat([{ role: 'user', content: 'Test' }]);
    const chat = await storage.getChat();
    assert.equal(chat.length, 1);
    assert.equal(chat[0].content, 'Test');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('storage does not resurrect deleted migrated .wsproj documents on reopen', async () => {
  const dir = await makeTempDir();
  try {
    const projectsDir = path.join(dir, 'projects');
    await fs.mkdir(projectsDir, { recursive: true });
    await fs.writeFile(path.join(projectsDir, 'old1.wsproj'), JSON.stringify({
      id: 'old1',
      type: 'text',
      name: 'Alt',
      content: '<p>Legacy</p>'
    }));

    const first = await createStorage(dir);
    assert.equal((await first.listProjects()).length, 1);

    await first.deleteProject('old1');
    assert.equal((await first.listProjects()).length, 0);

    // Original .wsproj stays intact for safety
    const oldExists = await fs.access(path.join(projectsDir, 'old1.wsproj')).then(() => true, () => false);
    assert.equal(oldExists, true);

    const reopened = await createStorage(dir);
    assert.deepEqual(await reopened.listProjects(), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('storage does not resurrect previously deleted .wsproj files when v2 settings already exist', async () => {
  const dir = await makeTempDir();
  try {
    const projectsDir = path.join(dir, 'projects');
    await fs.mkdir(projectsDir, { recursive: true });
    await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify({ schemaVersion: 2, theme: 'dark' }));
    await fs.writeFile(path.join(projectsDir, 'deleted_old.wsproj'), JSON.stringify({
      id: 'deleted_old',
      type: 'text',
      name: 'Weg',
      content: '<p>Should stay gone</p>'
    }));

    const storage = await createStorage(dir);
    assert.deepEqual(await storage.listProjects(), []);

    // A brand-new .wsproj added later is migrated once and stays gone after deletion
    await fs.writeFile(path.join(projectsDir, 'later_old.wsproj'), JSON.stringify({
      id: 'later_old',
      type: 'text',
      name: 'Neu',
      content: '<p>Once</p>'
    }));
    const second = await createStorage(dir);
    assert.deepEqual((await second.listProjects()).map(d => d.id), ['later_old']);
    await second.deleteProject('later_old');
    const third = await createStorage(dir);
    assert.deepEqual(await third.listProjects(), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
