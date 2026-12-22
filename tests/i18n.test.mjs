import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALES, setLocale, getLocale, t } from '../src/renderer/js/i18n.mjs';

test('de and en locales define identical keys', () => {
  const deKeys = Object.keys(LOCALES.de).sort();
  const enKeys = Object.keys(LOCALES.en).sort();
  assert.deepEqual(enKeys, deKeys);
});

test('t interpolates placeholders and switches languages cleanly', () => {
  setLocale('de');
  assert.equal(getLocale(), 'de');
  assert.equal(t('ai.appliedMindmap', { count: 4 }), '4 Knoten zur Mindmap hinzugefügt.');
  setLocale('en');
  assert.equal(t('menu.file'), 'File');
  assert.equal(t('ai.appliedMindmap', { count: 4 }), 'Added 4 node(s) to mindmap.');
  setLocale('de');
});
