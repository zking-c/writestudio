import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  DOC_TYPES,
  DEFAULT_ACCENT,
  isValidId,
  isDefaultUntitledName,
  createDocument,
  createFolder,
  normalizeDocument,
  normalizeSettings,
  normalizeChatMessage,
  migrateV1Document,
  migrateV1Config
} from '../src/shared/schema.mjs';

test('isValidId allows safe identifiers and rejects traversal', () => {
  assert.equal(isValidId('doc_123-abc'), true);
  assert.equal(isValidId('../secret'), false);
  assert.equal(isValidId('a/b'), false);
  assert.equal(isValidId('a\\b'), false);
  assert.equal(isValidId(''), false);
  assert.equal(isValidId('x'.repeat(65)), false);
  assert.equal(isValidId('doc.wsproj'), false);
});

test('createDocument creates normalized envelopes for every doc type', () => {
  for (const type of DOC_TYPES) {
    const doc = createDocument(type, `Test ${type}`);
    assert.equal(doc.schemaVersion, SCHEMA_VERSION);
    assert.equal(isValidId(doc.id), true);
    assert.equal(doc.type, type);
    assert.equal(doc.name, `Test ${type}`);
    assert.equal(doc.folderId, null);
    assert.ok(typeof doc.createdAt === 'number');
    assert.ok(typeof doc.updatedAt === 'number');
    assert.ok(doc.data && typeof doc.data === 'object');
  }
});

test('createDocument applies text templates', () => {
  const novel = createDocument('text', 'Kapitel 1', 'roman');
  assert.match(novel.data.html, /<h1>/);
  const blog = createDocument('text', 'Post', 'blog');
  assert.match(blog.data.html, /Fazit/);
  const charDoc = createDocument('text', 'Held', 'char');
  assert.match(charDoc.data.html, /Charakter/);
});

test('normalizeDocument keeps table rows aligned to header width', () => {
  const doc = normalizeDocument({
    id: 'tbl1',
    type: 'table',
    name: 'Plan',
    data: {
      headers: ['A', 'B', 'C'],
      rows: [['1'], ['x', 'y', 'z', 'extra']]
    }
  });
  assert.deepEqual(doc.data.rows, [['1', '', ''], ['x', 'y', 'z']]);
});

test('migrateV1Document converts legacy flat fields into schema v2', () => {
  const legacyStoryboard = {
    id: 'sb1',
    type: 'storyboard',
    name: 'Film',
    storyboard: [
      { id: 'c2', title: 'Zweite', x: 300 },
      { id: 'c1', title: 'Erste', x: 50 }
    ],
    created: 1000,
    modified: 2000
  };
  const migrated = migrateV1Document(legacyStoryboard);
  assert.equal(migrated.schemaVersion, SCHEMA_VERSION);
  assert.equal(migrated.createdAt, 1000);
  assert.equal(migrated.updatedAt, 2000);
  assert.deepEqual(migrated.data.nodes.map(n => n.title), ['Erste', 'Zweite']);
  assert.equal('storyboard' in migrated, false);
});

test('migrateV1Config strips plaintext api keys from settings', () => {
  const v1 = {
    theme: 'light',
    aiProvider: 'openai',
    aiModel: 'gpt-4o-mini',
    aiKeys: { openai: 'sk-secret' },
    folders: [{ id: 'f1', name: 'Buch' }]
  };
  const { settings, extractedKeys } = migrateV1Config(v1);
  assert.equal('aiKeys' in settings, false);
  assert.equal(settings.theme, 'light');
  assert.deepEqual(extractedKeys, { openai: 'sk-secret' });
  assert.equal(settings.folders[0].name, 'Buch');
});

test('normalizeSettings rejects invalid theme/provider and caps values', () => {
  const s = normalizeSettings({
    theme: 'neon',
    bgPattern: 'evil',
    accentColor: 'url(javascript:alert(1))',
    writeMode: 'invalid',
    wordGoal: -50,
    aiProvider: 'unknown'
  });
  assert.equal(s.theme, 'dark');
  assert.equal(s.bgPattern, 'grid-none');
  assert.equal(s.accentColor, DEFAULT_ACCENT);
  assert.equal(s.writeMode, 'modern');
  assert.equal(s.wordGoal, 0);
  assert.equal(s.aiProvider, 'gemini');
});

test('normalizeDocument caps versions list and strips invalid folderId', () => {
  const versions = Array.from({ length: 40 }, (_, i) => ({
    id: `v${i}`, createdAt: i, label: `V${i}`, content: `<p>${i}</p>`
  }));
  const doc = normalizeDocument({ id: 't1', type: 'text', folderId: '../bad', versions });
  assert.equal(doc.folderId, null);
  assert.equal(doc.versions.length, 30);
  assert.equal(doc.versions[0].id, 'v10');
});

test('createFolder and normalizeChatMessage produce clean structures', () => {
  const f = createFolder('  Roman  ');
  assert.equal(isValidId(f.id), true);
  assert.equal(f.name, 'Roman');
  assert.equal(f.collapsed, false);
  assert.equal(normalizeChatMessage({ role: 'system', content: 'x' }), null);
  const m = normalizeChatMessage({ role: 'user', content: 'Hallo' });
  assert.equal(m.role, 'user');
  assert.equal(m.content, 'Hallo');
});

test('normalizeSettings clamps panel widths, editor metrics, and supports system theme', () => {
  const s = normalizeSettings({
    theme: 'system',
    startupBehavior: 'new',
    autoSaveMs: 50,
    editorFontSize: 99,
    editorLineHeight: 0.5,
    editorMaxWidth: 2500,
    sidebarWidth: 100,
    aiWidth: 999,
    animationsEnabled: false
  });
  assert.equal(s.theme, 'system');
  assert.equal(s.startupBehavior, 'new');
  assert.equal(s.autoSaveMs, 250);
  assert.equal(s.editorFontSize, 28);
  assert.equal(s.editorLineHeight, 1.3);
  assert.equal(s.editorMaxWidth, 1100);
  assert.equal(s.sidebarWidth, 180);
  assert.equal(s.aiWidth, 560);
  assert.equal(s.animationsEnabled, false);
});

test('createDocument and createFolder respect English locale defaults', () => {
  const doc = createDocument('text', undefined, 'blog', 'en');
  assert.equal(doc.name, 'New document');
  assert.match(doc.data.html, /Takeaway/);
  const tbl = createDocument('table', undefined, 'none', 'en');
  assert.deepEqual(tbl.data.headers, ['Column A', 'Column B', 'Column C']);
  const kb = createDocument('kanban', undefined, 'none', 'en');
  assert.deepEqual(kb.data.columns.map(c => c.title), ['Ideas', 'In Progress', 'Done']);
  const mm = createDocument('mindmap', undefined, 'none', 'en');
  assert.equal(mm.data.nodes[0].text, 'Central topic');
  const fld = createFolder('', 0, 'en');
  assert.equal(fld.name, 'New folder');
  assert.equal(isDefaultUntitledName('Untitled'), true);
  assert.equal(isDefaultUntitledName('Ohne Titel'), true);
  assert.equal(isDefaultUntitledName('My Chapter'), false);
});

test('normalizeDocument preserves explicit empty storyboard, kanban, and mindmap collections', () => {
  const sb = normalizeDocument({ id: 'sb_empty', type: 'storyboard', data: { nodes: [] } });
  assert.deepEqual(sb.data.nodes, []);
  const kb = normalizeDocument({ id: 'kb_empty', type: 'kanban', data: { columns: [] } });
  assert.deepEqual(kb.data.columns, []);
  const mm = normalizeDocument({ id: 'mm_empty', type: 'mindmap', data: { nodes: [], edges: [] } });
  assert.deepEqual(mm.data.nodes, []);

  // Missing arrays still fall back to defaults
  const sbDefault = normalizeDocument({ id: 'sb_def', type: 'storyboard', data: {} });
  assert.equal(sbDefault.data.nodes.length, 1);
  const kbDefault = normalizeDocument({ id: 'kb_def', type: 'kanban', data: {} });
  assert.equal(kbDefault.data.columns.length, 3);
  const mmDefault = normalizeDocument({ id: 'mm_def', type: 'mindmap', data: {} });
  assert.equal(mmDefault.data.nodes.length, 1);
});
