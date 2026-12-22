// src/shared/shortcuts.mjs
// Configurable shortcut definitions, normalization, matching, and conflict detection.

export const DEFAULT_SHORTCUTS = Object.freeze([
  { id: 'save', scope: 'global', combo: 'Ctrl+S' },
  { id: 'newDoc', scope: 'global', combo: 'Ctrl+N' },
  { id: 'palette', scope: 'global', combo: 'Ctrl+K' },
  { id: 'searchDocs', scope: 'global', combo: 'Ctrl+P' },
  { id: 'focusMode', scope: 'global', combo: 'Ctrl+Shift+F' },
  { id: 'undo', scope: 'global', combo: 'Ctrl+Z' },
  { id: 'redo', scope: 'global', combo: 'Ctrl+Y' },
  { id: 'find', scope: 'editor', combo: 'Ctrl+F' },
  { id: 'sidebarDelete', scope: 'sidebar', combo: 'Delete' },
  { id: 'sidebarDeleteInstant', scope: 'sidebar', combo: 'Shift+Delete' },
  { id: 'sidebarRename', scope: 'sidebar', combo: 'F2' },
  { id: 'sidebarPrev', scope: 'sidebar', combo: 'ArrowUp' },
  { id: 'sidebarNext', scope: 'sidebar', combo: 'ArrowDown' },
  { id: 'mmChild', scope: 'mindmap', combo: 'Tab' },
  { id: 'mmSibling', scope: 'mindmap', combo: 'Enter' },
  { id: 'mmDelete', scope: 'mindmap', combo: 'Delete' }
]);

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift'];

export function normalizeCombo(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('+').map(p => p.trim()).filter(Boolean);
  const mods = new Set();
  let key = '';
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta' || low === 'mod') mods.add('Ctrl');
    else if (low === 'alt' || low === 'option') mods.add('Alt');
    else if (low === 'shift') mods.add('Shift');
    else if (low === 'del' || low === 'delete') key = 'Delete';
    else if (low === 'esc' || low === 'escape') key = 'Escape';
    else if (low === 'arrowup') key = 'ArrowUp';
    else if (low === 'arrowdown') key = 'ArrowDown';
    else if (low === 'arrowleft') key = 'ArrowLeft';
    else if (low === 'arrowright') key = 'ArrowRight';
    else if (low === 'enter' || low === 'return') key = 'Enter';
    else if (low === 'tab') key = 'Tab';
    else if (low === 'backspace') key = 'Backspace';
    else if (low === ' ') key = 'Space';
    else if (/^f([1-9]|1[0-2])$/i.test(part)) key = part.toUpperCase();
    else if (part.length === 1) key = part.toUpperCase();
    else key = part.slice(0, 20);
  }
  if (!key) return '';
  const orderedMods = MOD_ORDER.filter(m => mods.has(m));
  return [...orderedMods, key].join('+');
}

export function eventToCombo(e) {
  if (!e || ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return '';
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  let key = e.key;
  if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  return normalizeCombo([...mods, key].join('+'));
}

export function matchesShortcut(e, combo) {
  const target = normalizeCombo(combo);
  if (!target) return false;
  return eventToCombo(e) === target;
}

export function normalizeShortcutMap(raw) {
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const def of DEFAULT_SHORTCUTS) {
    if (Object.prototype.hasOwnProperty.call(src, def.id)) {
      out[def.id] = src[def.id] === '' ? '' : (normalizeCombo(src[def.id]) || def.combo);
    } else {
      out[def.id] = def.combo;
    }
  }
  return out;
}

export function findShortcutConflicts(map) {
  const conflicts = new Map();
  const buckets = new Map();
  for (const def of DEFAULT_SHORTCUTS) {
    const combo = normalizeCombo(map?.[def.id] ?? def.combo);
    if (!combo) continue;
    const keys = def.scope === 'global'
      ? [`global:${combo}`, `editor:${combo}`, `sidebar:${combo}`, `mindmap:${combo}`]
      : [`${def.scope}:${combo}`, `global:${combo}`];
    const hit = keys.find(k => buckets.has(k));
    if (hit) {
      const other = buckets.get(hit);
      conflicts.set(def.id, other);
      conflicts.set(other, def.id);
    } else {
      buckets.set(`${def.scope}:${combo}`, def.id);
    }
  }
  return conflicts;
}
