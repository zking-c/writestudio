// src/shared/schema.mjs
// Normalized WriteStudio schema v2, validators, defaults, and v1 migration.

import { sanitizeColor, sanitizeHtml, sanitizeImageSrc } from './sanitize.mjs';
import { normalizeShortcutMap } from './shortcuts.mjs';

export const SCHEMA_VERSION = 2;
export const MAX_VERSIONS = 30;
export const MAX_CHAT_MESSAGES = 200;

export const DOC_TYPES = Object.freeze([
  'text', 'table', 'storyboard', 'notes', 'kanban', 'mindmap', 'whiteboard', 'aichat'
]);

export const DOCUMENT_FONTS = Object.freeze([
  { id: 'serif', label: 'Serif (Editorial)', css: "'New York', 'Iowan Old Style', 'Palatino Linotype', 'Georgia', serif" },
  { id: 'sans', label: 'System / Sans', css: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif" },
  { id: 'mono', label: 'Monospace', css: "'SF Mono', 'Cascadia Code', 'JetBrains Mono', ui-monospace, Consolas, monospace" },
  { id: 'georgia', label: 'Georgia', css: "Georgia, 'Times New Roman', serif" },
  { id: 'palatino', label: 'Palatino', css: "'Palatino Linotype', Palatino, Georgia, serif" },
  { id: 'cambria', label: 'Cambria', css: "Cambria, Georgia, serif" },
  { id: 'calibri', label: 'Calibri', css: "Calibri, 'Segoe UI', system-ui, sans-serif" },
  { id: 'consolas', label: 'Consolas', css: "Consolas, 'Cascadia Code', ui-monospace, monospace" }
]);

const DOC_FONT_IDS = new Set(DOCUMENT_FONTS.map(f => f.id));

// Updated late-2026 model catalog prioritizing Free-Tier and local options.
export const AI_PROVIDERS = Object.freeze([
  {
    id: 'gemini',
    label: 'Google AI Studio (Gemini)',
    defaultModel: 'gemini-3.8-flash',
    requiresKey: true,
    models: [
      { id: 'gemini-3.8-flash', free: true },
      { id: 'gemini-3.6-flash', free: true },
      { id: 'gemini-3.5-flash-lite', free: true },
      { id: 'gemini-3.1-flash-lite', free: true },
      { id: 'gemini-3.1-pro-preview', free: false }
    ]
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (Free Router)',
    defaultModel: 'openrouter/free',
    requiresKey: true,
    models: [
      { id: 'openrouter/free', free: true },
      { id: 'nvidia/nemotron-3.5-super-vl:free', free: true },
      { id: 'google/gemma-4-27b-it:free', free: true }
    ]
  },
  {
    id: 'groq',
    label: 'Groq (Fast / Free Tier)',
    defaultModel: 'openai/gpt-oss-20b',
    requiresKey: true,
    models: [
      { id: 'openai/gpt-oss-20b', free: true },
      { id: 'openai/gpt-oss-120b', free: true },
      { id: 'qwen/qwen3.8-27b', free: true },
      { id: 'llama-3.3-70b-versatile', free: false }
    ]
  },
  {
    id: 'zai',
    label: 'z.ai (GLM)',
    defaultModel: 'glm-4.6v-flash',
    requiresKey: true,
    models: [
      { id: 'glm-4.6v-flash', free: true },
      { id: 'glm-4-flash', free: true },
      { id: 'glm-4-air', free: false },
      { id: 'glm-4-plus', free: false }
    ]
  },
  {
    id: 'ollama',
    label: 'Ollama (Lokal / Offline)',
    defaultModel: 'llama3.2',
    requiresKey: false,
    models: [
      { id: 'llama3.2', free: true },
      { id: 'qwen3', free: true },
      { id: 'gemma3', free: true }
    ]
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    models: [
      { id: 'deepseek-chat', free: false },
      { id: 'deepseek-reasoner', free: false }
    ]
  },
  {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4.1-mini',
    requiresKey: true,
    models: [
      { id: 'gpt-4.1-mini', free: false },
      { id: 'gpt-4.1', free: false },
      { id: 'gpt-4o-mini', free: false },
      { id: 'gpt-4o', free: false }
    ]
  },
  {
    id: 'claude',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresKey: true,
    models: [
      { id: 'claude-sonnet-4-20250514', free: false },
      { id: 'claude-3-5-sonnet-20241022', free: false },
      { id: 'claude-3-5-haiku-20241022', free: false }
    ]
  }
]);

const PROVIDER_IDS = new Set(AI_PROVIDERS.map(p => p.id));
const BG_PATTERNS = new Set(['grid-none', 'grid-dots', 'grid-lines', 'grid-cross', 'grid-hex']);
const WRITE_MODES = new Set(['modern', 'novel', 'typewriter']);
const NOTE_COLORS = new Set(['yellow', 'blue', 'green', 'pink', 'purple']);
const CARD_TYPES = new Set(['szene', 'action', 'dialogue']);
const PRIORITIES = new Set(['low', 'med', 'high']);
const MM_STATUSES = new Set(['', 'done', 'important']);

export const DEFAULT_ACCENT = '#f5f5f7';
export const DEFAULT_ACCENT_LIGHT = '#141416';
export const DEFAULT_UI_FONT = "'Segoe UI Variable Text', 'Inter', system-ui, sans-serif";

export const LOCALE_DEFAULTS = Object.freeze({
  de: {
    newDoc: 'Neues Dokument',
    untitled: 'Unbenannt',
    docUntitled: 'Ohne Titel',
    copySuffix: 'Kopie',
    newFolder: 'Neuer Ordner',
    tableHeaders: ['Spalte A', 'Spalte B', 'Spalte C'],
    scene1: 'Szene 1',
    kanbanCols: ['Ideen', 'In Arbeit', 'Fertig'],
    mainTopic: 'Hauptthema',
    templates: {
      none: '',
      roman: '<h1>Kapitel 1</h1><p><em>Ort, Zeit</em></p><p>Beginne die Szene mit einer konkreten Handlung.</p>',
      blog: '<h1>Titel des Beitrags</h1><p>Kurzer Einstieg mit dem Kernproblem.</p><h2>Hintergrund</h2><p></p><h2>Kernpunkte</h2><ul><li>Punkt 1</li><li>Punkt 2</li></ul><h2>Fazit</h2><p></p>',
      char: '<h1>Charakter-Steckbrief</h1><table><thead><tr><th>Merkmal</th><th>Details</th></tr></thead><tbody><tr><td>Name</td><td></td></tr><tr><td>Alter / Beruf</td><td></td></tr><tr><td>Ziel</td><td></td></tr><tr><td>Konflikt</td><td></td></tr><tr><td>Besonderheit</td><td></td></tr></tbody></table>'
    }
  },
  en: {
    newDoc: 'New document',
    untitled: 'Untitled',
    docUntitled: 'Untitled',
    copySuffix: 'Copy',
    newFolder: 'New folder',
    tableHeaders: ['Column A', 'Column B', 'Column C'],
    scene1: 'Scene 1',
    kanbanCols: ['Ideas', 'In Progress', 'Done'],
    mainTopic: 'Central topic',
    templates: {
      none: '',
      roman: '<h1>Chapter 1</h1><p><em>Place, time</em></p><p>Open the scene with a concrete action.</p>',
      blog: '<h1>Post title</h1><p>Brief intro framing the core problem.</p><h2>Background</h2><p></p><h2>Key points</h2><ul><li>Point 1</li><li>Point 2</li></ul><h2>Takeaway</h2><p></p>',
      char: '<h1>Character sheet</h1><table><thead><tr><th>Trait</th><th>Details</th></tr></thead><tbody><tr><td>Name</td><td></td></tr><tr><td>Age / Role</td><td></td></tr><tr><td>Goal</td><td></td></tr><tr><td>Conflict</td><td></td></tr><tr><td>Distinctive trait</td><td></td></tr></tbody></table>'
    }
  }
});

export function getLocaleDefaults(locale = 'de') {
  return locale === 'en' ? LOCALE_DEFAULTS.en : LOCALE_DEFAULTS.de;
}

export function isDefaultUntitledName(name) {
  const n = String(name ?? '').trim();
  return n === 'Ohne Titel' || n === 'Untitled';
}

export function isValidId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

export function genId(prefix = 'id') {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
  const safePrefix = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'id';
  return `${safePrefix}_${rand}`;
}

export function defaultDataForType(type, template = 'none', locale = 'de') {
  const d = getLocaleDefaults(locale);
  switch (type) {
    case 'text':
      return { html: d.templates[template] ?? '' };
    case 'table':
      return { headers: [...d.tableHeaders], rows: [['', '', '']] };
    case 'storyboard':
      return {
        nodes: [{
          id: genId('sc'),
          sceneId: '1',
          title: d.scene1,
          desc: '',
          type: 'szene',
          location: '',
          time: '',
          duration: '',
          visual: '',
          bg: '#232830',
          img: ''
        }]
      };
    case 'notes':
      return { items: [] };
    case 'kanban':
      return {
        columns: [
          { id: genId('col'), title: d.kanbanCols[0], color: '#4b84b8', cards: [] },
          { id: genId('col'), title: d.kanbanCols[1], color: '#d4a359', cards: [] },
          { id: genId('col'), title: d.kanbanCols[2], color: '#3f9e68', cards: [] }
        ]
      };
    case 'mindmap':
      return {
        nodes: [{ id: genId('mm'), x: 400, y: 260, text: d.mainTopic, color: '#f5f5f7', status: '', tags: [], notes: '', collapsed: false, img: '' }],
        edges: [],
        viewport: { zoom: 1, panX: 0, panY: 0 }
      };
    case 'whiteboard':
      return { items: [], viewport: { zoom: 1, panX: 0, panY: 0 } };
    case 'aichat':
      return { messages: [] };
    default:
      return { html: '' };
  }
}

export function createDocument(type = 'text', name, template = 'none', locale = 'de') {
  const d = getLocaleDefaults(locale);
  const safeType = DOC_TYPES.includes(type) ? type : 'text';
  const now = Date.now();
  return normalizeDocument({
    schemaVersion: SCHEMA_VERSION,
    id: genId('doc'),
    type: safeType,
    name: String(name || d.newDoc).trim().slice(0, 120) || d.newDoc,
    folderId: null,
    createdAt: now,
    updatedAt: now,
    data: defaultDataForType(safeType, template, locale),
    versions: safeType === 'text' ? [] : undefined
  });
}

export function createFolder(name, order = 0, locale = 'de') {
  const d = getLocaleDefaults(locale);
  return {
    id: genId('fld'),
    name: String(name || d.newFolder).trim().slice(0, 80) || d.newFolder,
    order: Number.isFinite(order) ? order : 0,
    collapsed: false
  };
}

function normalizeTableData(raw) {
  const headers = Array.isArray(raw?.headers) && raw.headers.length > 0
    ? raw.headers.map((h, i) => String(h ?? `Spalte ${i + 1}`).slice(0, 200))
    : ['Spalte A', 'Spalte B', 'Spalte C'];
  const rawRows = Array.isArray(raw?.rows) && raw.rows.length > 0 ? raw.rows : [Array(headers.length).fill('')];
  const rows = rawRows.map(row => {
    const arr = Array.isArray(row) ? row : [];
    const next = [];
    for (let i = 0; i < headers.length; i++) next.push(String(arr[i] ?? ''));
    return next;
  });
  return { headers, rows };
}

function normalizeStoryboardData(raw) {
  let list = [];
  let hasExplicitNodes = false;
  if (Array.isArray(raw)) {
    list = [...raw].sort((a, b) => (Number(a?.x) || 0) - (Number(b?.x) || 0));
    hasExplicitNodes = true;
  } else if (Array.isArray(raw?.nodes)) {
    list = raw.nodes;
    hasExplicitNodes = true;
  }
  const nodes = list.map((n, i) => ({
    id: isValidId(n?.id) ? n.id : genId('sc'),
    sceneId: String(n?.sceneId ?? (i + 1)).slice(0, 24),
    title: String(n?.title ?? '').slice(0, 200),
    desc: String(n?.desc ?? '').slice(0, 4000),
    type: CARD_TYPES.has(n?.type) ? n.type : 'szene',
    location: String(n?.location ?? '').slice(0, 120),
    time: String(n?.time ?? '').slice(0, 80),
    duration: String(n?.duration ?? '').slice(0, 40),
    visual: String(n?.visual ?? '').slice(0, 8),
    bg: sanitizeColor(n?.bg) || '#232830',
    img: sanitizeImageSrc(n?.img)
  }));
  return { nodes: hasExplicitNodes ? nodes : defaultDataForType('storyboard').nodes };
}

function normalizeNotesData(raw) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.items) ? raw.items : []);
  return {
    items: list.map(n => ({
      id: isValidId(n?.id) ? n.id : genId('nt'),
      title: String(n?.title ?? '').slice(0, 200),
      body: String(n?.body ?? '').slice(0, 10000),
      color: NOTE_COLORS.has(n?.color) ? n.color : 'yellow',
      pinned: Boolean(n?.pinned)
    }))
  };
}

function normalizeKanbanData(raw) {
  const cols = Array.isArray(raw?.columns)
    ? raw.columns
    : defaultDataForType('kanban').columns;
  return {
    columns: cols.map(c => ({
      id: isValidId(c?.id) ? c.id : genId('col'),
      title: String(c?.title ?? 'Spalte').slice(0, 80),
      color: sanitizeColor(c?.color) || '#4b84b8',
      cards: (Array.isArray(c?.cards) ? c.cards : []).map(card => ({
        id: isValidId(card?.id) ? card.id : genId('crd'),
        title: String(card?.title ?? '').slice(0, 200),
        desc: String(card?.desc ?? '').slice(0, 4000),
        priority: PRIORITIES.has(card?.priority) ? card.priority : 'low',
        color: sanitizeColor(card?.color) || null
      }))
    }))
  };
}

function normalizeViewport(raw) {
  const zoom = Number(raw?.zoom);
  const panX = Number(raw?.panX);
  const panY = Number(raw?.panY);
  return {
    zoom: Number.isFinite(zoom) ? Math.min(8, Math.max(0.15, zoom)) : 1,
    panX: Number.isFinite(panX) ? panX : 0,
    panY: Number.isFinite(panY) ? panY : 0
  };
}

function normalizeMindmapData(raw, legacyState) {
  const nodesRaw = Array.isArray(raw?.nodes)
    ? raw.nodes
    : defaultDataForType('mindmap').nodes;
  const nodes = nodesRaw.map(n => {
    const w = Number(n?.w);
    const h = Number(n?.h);
    return {
      id: isValidId(n?.id) ? n.id : genId('mm'),
      x: Number.isFinite(Number(n?.x)) ? Number(n.x) : 400,
      y: Number.isFinite(Number(n?.y)) ? Number(n.y) : 260,
      w: Number.isFinite(w) && w >= 60 ? Math.min(280, Math.round(w)) : undefined,
      h: Number.isFinite(h) && h >= 20 ? Math.min(160, Math.round(h)) : undefined,
      text: String(n?.text ?? 'Thema').slice(0, 120),
      color: sanitizeColor(n?.color) || '#5b8def',
      status: MM_STATUSES.has(n?.status) ? n.status : '',
      tags: Array.isArray(n?.tags) ? n.tags.map(t => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [],
      notes: String(n?.notes ?? '').slice(0, 10000),
      collapsed: Boolean(n?.collapsed),
      img: sanitizeImageSrc(n?.img)
    };
  });
  const idSet = new Set(nodes.map(n => n.id));
  const edges = (Array.isArray(raw?.edges) ? raw.edges : [])
    .filter(e => idSet.has(e?.from) && idSet.has(e?.to) && e.from !== e.to)
    .map(e => ({ from: e.from, to: e.to }));
  return { nodes, edges, viewport: normalizeViewport(raw?.viewport ?? legacyState) };
}

function normalizeWhiteboardItem(item) {
  if (!item || typeof item !== 'object') return null;
  const color = sanitizeColor(item.color) || DEFAULT_ACCENT;
  const size = Math.min(60, Math.max(1, Number(item.size) || 4));
  if (item.type === 'draw' && Array.isArray(item.points)) {
    const points = item.points
      .filter(p => Number.isFinite(Number(p?.x)) && Number.isFinite(Number(p?.y)))
      .slice(0, 10000)
      .map(p => ({ x: Number(p.x), y: Number(p.y) }));
    return points.length ? { type: 'draw', color, size, points } : null;
  }
  if (item.type === 'rect' || item.type === 'circle' || item.type === 'sticky') {
    const out = {
      type: item.type,
      color,
      size,
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      w: Number(item.w) || (item.type === 'sticky' ? 150 : 0),
      h: Number(item.h) || (item.type === 'sticky' ? 150 : 0)
    };
    if (item.type === 'sticky') out.text = String(item.text ?? '').slice(0, 2000);
    return out;
  }
  if (item.type === 'text') {
    return {
      type: 'text',
      color,
      size: Math.min(120, Math.max(10, Number(item.size) || 24)),
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      text: String(item.text ?? '').slice(0, 500)
    };
  }
  return null;
}

function normalizeWhiteboardData(raw, legacyState) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.items) ? raw.items : []);
  return {
    items: list.map(normalizeWhiteboardItem).filter(Boolean),
    viewport: normalizeViewport(raw?.viewport ?? legacyState)
  };
}

export function normalizeChatMessage(raw) {
  if (!raw || (raw.role !== 'user' && raw.role !== 'assistant')) return null;
  const content = String(raw.content ?? '').slice(0, 100000);
  if (!content) return null;
  return {
    id: isValidId(raw.id) ? raw.id : genId('msg'),
    role: raw.role,
    content,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now()
  };
}

export function normalizeDocument(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError('Invalid document object');
  }
  const type = DOC_TYPES.includes(raw.type) ? raw.type : 'text';
  const id = isValidId(raw.id) ? raw.id : genId('doc');
  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : (Number(raw.created) || now);
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : (Number(raw.modified) || createdAt);
  const rawData = raw.data ?? {};

  let data;
  switch (type) {
    case 'text': {
      const rawFont = typeof rawData.font === 'string' ? rawData.font.trim() : '';
      const validFont = DOC_FONT_IDS.has(rawFont) || /^fnt_[a-f0-9]{12}$/i.test(rawFont);
      data = {
        html: sanitizeHtml(rawData.html ?? raw.content ?? ''),
        font: validFont ? rawFont : null
      };
      break;
    }
    case 'table':
      data = normalizeTableData(raw.data ?? raw.table);
      break;
    case 'storyboard':
      data = normalizeStoryboardData(raw.data ?? raw.storyboard);
      break;
    case 'notes':
      data = normalizeNotesData(raw.data ?? raw.notes);
      break;
    case 'kanban':
      data = normalizeKanbanData(raw.data ?? raw.kanban);
      break;
    case 'mindmap':
      data = normalizeMindmapData(raw.data ?? raw.mindmap, raw.mmState);
      break;
    case 'whiteboard':
      data = normalizeWhiteboardData(raw.data ?? raw.whiteboard, raw.wbState);
      break;
    case 'aichat': {
      const msgs = Array.isArray(rawData.messages) ? rawData.messages : (Array.isArray(raw.aichat?.messages) ? raw.aichat.messages : []);
      data = { messages: msgs.map(normalizeChatMessage).filter(Boolean).slice(-MAX_CHAT_MESSAGES) };
      break;
    }
  }

  const doc = {
    schemaVersion: SCHEMA_VERSION,
    id,
    type,
    name: String(raw.name || 'Unbenannt').trim().slice(0, 120) || 'Unbenannt',
    folderId: isValidId(raw.folderId) ? raw.folderId : null,
    createdAt,
    updatedAt,
    data
  };

  if (type === 'text') {
    const rawVersions = Array.isArray(raw.versions) ? raw.versions : [];
    doc.versions = rawVersions
      .filter(v => v && typeof v === 'object')
      .map(v => ({
        id: isValidId(v.id) ? v.id : genId('ver'),
        createdAt: Number.isFinite(Number(v.createdAt ?? v.ts)) ? Number(v.createdAt ?? v.ts) : now,
        label: String(v.label ?? '').slice(0, 80) || new Date(v.ts || now).toLocaleString('de-DE'),
        content: sanitizeHtml(v.content ?? '')
      }))
      .slice(-MAX_VERSIONS);
  }

  return doc;
}

export function migrateV1Document(legacy) {
  return normalizeDocument(legacy);
}

export function normalizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const folders = Array.isArray(input.folders)
    ? input.folders
      .filter(f => f && typeof f === 'object' && String(f.name || '').trim())
      .map((f, i) => ({
        id: isValidId(f.id) ? f.id : genId('fld'),
        name: String(f.name).trim().slice(0, 80),
        order: Number.isFinite(Number(f.order)) ? Number(f.order) : i,
        collapsed: Boolean(f.collapsed)
      }))
    : [];
  const aiProvider = PROVIDER_IDS.has(input.aiProvider) ? input.aiProvider : 'gemini';
  const providerMeta = AI_PROVIDERS.find(p => p.id === aiProvider);
  const autoBackup = ['off', 'daily', 'weekly'].includes(input.autoBackup) ? input.autoBackup : 'off';
  const syncProvider = ['none', 'gdrive', 'webdav', 's3'].includes(input.syncProvider) ? input.syncProvider : 'none';
  const ollamaUrlRaw = String(input.ollamaUrl ?? 'http://127.0.0.1:11434').trim();
  const ollamaUrl = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/i.test(ollamaUrlRaw)
    ? ollamaUrlRaw.replace(/\/$/, '')
    : 'http://127.0.0.1:11434';
  const rawSync = input.syncConfig && typeof input.syncConfig === 'object' ? input.syncConfig : {};
  const syncConfig = {
    webdavUrl: String(rawSync.webdavUrl ?? '').trim().slice(0, 300),
    webdavUser: String(rawSync.webdavUser ?? '').trim().slice(0, 120),
    webdavPath: String(rawSync.webdavPath ?? '/writestudio-backup.json').trim().slice(0, 200) || '/writestudio-backup.json',
    s3Endpoint: String(rawSync.s3Endpoint ?? '').trim().slice(0, 300),
    s3Region: String(rawSync.s3Region ?? 'auto').trim().slice(0, 60) || 'auto',
    s3Bucket: String(rawSync.s3Bucket ?? '').trim().slice(0, 120),
    s3AccessKey: String(rawSync.s3AccessKey ?? '').trim().slice(0, 160),
    s3ObjectKey: String(rawSync.s3ObjectKey ?? 'writestudio-backup.json').trim().slice(0, 200) || 'writestudio-backup.json',
    gdriveFolderId: String(rawSync.gdriveFolderId ?? '').trim().slice(0, 120)
  };
  const lastSyncAt = Number.isFinite(Number(input.lastSyncAt)) ? Number(input.lastSyncAt) : null;
  const wordGoal = Number(input.wordGoal);
  const openTabIds = Array.isArray(input.openTabIds)
    ? [...new Set(input.openTabIds.filter(isValidId))]
    : [];
  const activeDocId = isValidId(input.activeDocId) ? input.activeDocId : null;
  const uiFont = String(input.uiFont || DEFAULT_UI_FONT).slice(0, 140).replace(/[;{}]/g, '');

  const clamp = (val, min, max, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const theme = ['dark', 'light', 'system'].includes(input.theme) ? input.theme : 'dark';
  const startupBehavior = ['last', 'empty', 'new'].includes(input.startupBehavior) ? input.startupBehavior : 'last';
  const defaultDocType = DOC_TYPES.includes(input.defaultDocType) ? input.defaultDocType : 'text';
  const editorFontRaw = typeof input.editorFont === 'string' ? input.editorFont.trim() : 'serif';
  const editorFont = (['serif', 'sans', 'mono'].includes(editorFontRaw) || DOC_FONT_IDS.has(editorFontRaw) || /^fnt_[a-f0-9]{12}$/i.test(editorFontRaw))
    ? editorFontRaw
    : 'serif';
  const customFonts = Array.isArray(input.customFonts)
    ? input.customFonts
      .filter(f => f && /^fnt_[a-f0-9]{12}$/i.test(String(f.id || '')) && /^fnt_[a-f0-9]{12}\.(ttf|otf|woff2)$/i.test(String(f.file || '')))
      .slice(0, 40)
      .map(f => ({
        id: String(f.id),
        name: String(f.name || f.id).replace(/[;{}()'"\\<>\r\n\t]+/g, ' ').trim().slice(0, 60) || String(f.id),
        file: String(f.file),
        format: ['truetype', 'opentype', 'woff2'].includes(f.format) ? f.format : 'truetype'
      }))
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    locale: input.locale === 'en' ? 'en' : 'de',
    theme,
    bgPattern: BG_PATTERNS.has(input.bgPattern) ? input.bgPattern : 'grid-none',
    accentColor: sanitizeColor(input.accentColor) || DEFAULT_ACCENT,
    uiFont: uiFont || DEFAULT_UI_FONT,
    writeMode: WRITE_MODES.has(input.writeMode) ? input.writeMode : 'modern',
    wordGoal: Number.isFinite(wordGoal) && wordGoal > 0 ? Math.min(1_000_000, Math.floor(wordGoal)) : 0,
    startupBehavior,
    autoSaveMs: Math.round(clamp(input.autoSaveMs, 250, 10000, 450)),
    defaultDocType,
    editorFont,
    customFonts,
    editorFontSize: Math.round(clamp(input.editorFontSize, 12, 28, 16)),
    editorLineHeight: Number(clamp(input.editorLineHeight, 1.3, 2.3, 1.78).toFixed(2)),
    editorMaxWidth: Math.round(clamp(input.editorMaxWidth, 560, 1100, 740)),
    animationsEnabled: input.animationsEnabled !== false,
    sidebarWidth: Math.round(clamp(input.sidebarWidth, 180, 420, 244)),
    aiWidth: Math.round(clamp(input.aiWidth, 260, 560, 344)),
    splitWidth: Math.round(clamp(input.splitWidth, 240, 640, 380)),
    outlineWidth: Math.round(clamp(input.outlineWidth, 160, 380, 224)),
    aiProvider,
    aiModel: String(input.aiModel || providerMeta.defaultModel).trim().slice(0, 120) || providerMeta.defaultModel,
    ollamaUrl,
    aiSystemPrompt: String(input.aiSystemPrompt ?? '').slice(0, 4000),
    shortcuts: normalizeShortcutMap(input.shortcuts),
    autoBackup,
    maxBackups: Math.round(clamp(input.maxBackups, 1, 30, 10)),
    syncProvider,
    syncConfig,
    lastSyncAt,
    projectContext: String(input.projectContext ?? '').slice(0, 16000),
    sidebarOpen: input.sidebarOpen !== false,
    openTabIds,
    activeDocId,
    folders
  };
}

export function migrateV1Config(legacy) {
  const input = legacy && typeof legacy === 'object' ? legacy : {};
  const extractedKeys = {};
  if (input.aiKeys && typeof input.aiKeys === 'object') {
    for (const [k, v] of Object.entries(input.aiKeys)) {
      if (PROVIDER_IDS.has(k) && typeof v === 'string' && v.trim()) {
        extractedKeys[k] = v.trim();
      }
    }
  }
  const rest = { ...input };
  delete rest.aiKeys;
  delete rest.aiKey;
  return {
    settings: normalizeSettings(rest),
    extractedKeys
  };
}
