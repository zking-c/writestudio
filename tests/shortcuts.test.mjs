import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCombo,
  eventToCombo,
  matchesShortcut,
  findShortcutConflicts
} from '../src/shared/shortcuts.mjs';

test('normalizeCombo orders modifiers and normalizes key names', () => {
  assert.equal(normalizeCombo('shift+ctrl+f'), 'Ctrl+Shift+F');
  assert.equal(normalizeCombo('del'), 'Delete');
  assert.equal(normalizeCombo('cmd+s'), 'Ctrl+S');
  assert.equal(normalizeCombo(''), '');
});

test('eventToCombo and matchesShortcut match keyboard events accurately', () => {
  const evt = { ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, key: 's' };
  assert.equal(eventToCombo(evt), 'Ctrl+S');
  assert.equal(matchesShortcut(evt, 'Ctrl+S'), true);
  assert.equal(matchesShortcut(evt, 'Ctrl+Shift+S'), false);
});

test('findShortcutConflicts allows scoped reuse but flags same-scope and global clashes', () => {
  const okConflicts = findShortcutConflicts({ sidebarDelete: 'Delete', mmDelete: 'Delete' });
  assert.equal(okConflicts.size, 0);
  const badConflicts = findShortcutConflicts({ save: 'Ctrl+K', palette: 'Ctrl+K' });
  assert.equal(badConflicts.get('save'), 'palette');
  assert.equal(badConflicts.get('palette'), 'save');
});
